import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import {
  X, Send, Loader2, Database, Plus, ExternalLink, Search, RefreshCw, BarChart3, LineChart as LineIcon, PieChart as PieIcon,
  Table2, List, Hash, Clock, MessageSquare, Link2, FileSpreadsheet, ShieldCheck, MapPin, AlertTriangle,
} from 'lucide-react';
import ModuleVersion from '../ep/ModuleVersion';
import { ResponsiveContainer, BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';

// Chatbot data.gouv (BETA) : questions en français sur l'open data de l'État (MCP data.gouv.fr), analysées par
// l'IA locale de la Ville. La liste des jeux vient du cache du serveur (rafraîchi chaque matin), sans appeler le MCP.
// La conversation garde son contexte (jeu, fichier, dernière requête) jusqu'à « Nouvelle conversation ».

type Kind = 'table' | 'list' | 'bar' | 'line' | 'pie' | 'number';
interface Freshness { age_days: number | null; level: string; frequency_label: string }
interface Dataset {
  id: string; title: string; url?: string; organization?: string; frequency?: string; last_modified?: string; resources_count?: number;
  resources_formats?: string; views?: number; description_short?: string; freshness?: Freshness;
}
interface Proposal { kind: Kind; label: string; reason: string }
interface Answer {
  kind: 'result' | 'ask_representation' | 'choose_dataset' | 'message';
  message?: string | null; title?: string; dataset?: Dataset; resource?: { id: string; title: string; format: string; url: string };
  resources?: { id: string; title: string; format: string }[]; freshness?: string; candidates?: Dataset[];
  representation?: Kind | null; proposals?: Proposal[]; columns?: { key: string; label: string; numeric: boolean }[];
  x?: string | null; y?: string[]; rows?: Record<string, unknown>[]; total?: number | null; query?: unknown; query_url?: string;
  models?: { fast?: string; best?: string }; timings?: Record<string, number>;
  territory?: string; territory_label?: string; territory_filter?: string | null; territory_warning?: string | null;
  dataset_note?: string | null;
}
interface Turn { id: number; question: string; answer?: Answer; error?: string; shown?: Kind | null; at: string }
interface Context { dataset_id?: string; dataset_title?: string; resource_id?: string; question?: string; query?: unknown }
type Territory = 'ivry' | '94' | 'idf' | null;
const TERRITORIES: { key: Exclude<Territory, null>; label: string; title: string }[] = [
  { key: 'ivry', label: 'Ivry', title: 'Seulement les jeux ayant des données pour Ivry-sur-Seine, et toutes les requêtes limitées à Ivry' },
  { key: '94', label: 'Val-de-Marne', title: 'Seulement les jeux ayant des données pour le Val-de-Marne, et toutes les requêtes limitées au 94' },
  { key: 'idf', label: 'Île-de-France', title: "Seulement les jeux ayant des données pour l'Île-de-France, et toutes les requêtes limitées à la région" },
];

/** Boutons de territoire (un seul actif à la fois ; un nouveau clic le désactive). */
function TerritoryButtons({ value, onChange, light }: { value: Territory; onChange: (t: Territory) => void; light?: boolean }) {
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <MapPin size={13} color={light ? '#fff' : '#475569'} />
      {TERRITORIES.map((t) => {
        const on = value === t.key;
        return (
          <button key={t.key} type="button" title={t.title} onClick={() => onChange(on ? null : t.key)}
            style={{ ...chip, padding: '3px 10px', ...(on ? { background: '#000091', color: '#fff', borderColor: '#000091' } : light ? { background: 'rgba(255,255,255,.15)', color: '#fff', borderColor: 'rgba(255,255,255,.4)' } : {}) }}>
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

interface CatalogStatus { datasets: number; last_refresh: { finished_at: string; source_date: string; datasets: number } | null; refreshing: boolean; coverage?: { analyzed: number; last: string | null } | null }

const API = '/api/datagouv';
const STORE = 'datagouv_chat_v1';
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token') || ''}` });
const COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#475569', '#0d9488', '#9333ea'];

const EXAMPLES = [
  'Taux de logements sociaux (SRU) des communes du Val-de-Marne',
  'Évolution du nombre de naissances à Ivry-sur-Seine',
  'Les 10 communes du 94 les plus peuplées, en histogramme',
  'Qualité de l’eau du robinet à Ivry-sur-Seine',
  'Répartition des établissements scolaires du Val-de-Marne par type',
];

const KIND_ICON: Record<Kind, React.ReactNode> = {
  bar: <BarChart3 size={14} />, line: <LineIcon size={14} />, pie: <PieIcon size={14} />, table: <Table2 size={14} />, list: <List size={14} />, number: <Hash size={14} />,
};
const FRESH_STYLE: Record<string, { label: string; bg: string; fg: string }> = {
  a_jour: { label: 'À jour', bg: '#dcfce7', fg: '#166534' },
  recente: { label: 'Récente', bg: '#dcfce7', fg: '#166534' },
  en_retard: { label: 'En retard', bg: '#fef9c3', fg: '#854d0e' },
  ancienne: { label: 'Ancienne', bg: '#fef9c3', fg: '#854d0e' },
  perimee: { label: 'Périmée ?', bg: '#fee2e2', fg: '#991b1b' },
  tres_ancienne: { label: 'Très ancienne', bg: '#fee2e2', fg: '#991b1b' },
  inconnue: { label: 'Inconnue', bg: '#f1f5f9', fg: '#475569' },
};

const toNumber = (v: unknown): number | null => {
  if (typeof v === 'number') return v;
  if (v == null || typeof v === 'boolean') return null;
  const s = String(v).replace(/[\s €%]/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};
const fmtCell = (v: unknown) => {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
  if (typeof v === 'number') return v.toLocaleString('fr-FR');
  return String(v);
};
const frDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString('fr-FR') : '—');
const ageLabel = (n: number | null | undefined) => (n == null ? '' : n < 1 ? "aujourd'hui" : n < 31 ? `il y a ${n} j` : n < 365 ? `il y a ${Math.round(n / 30)} mois` : `il y a ${(n / 365).toFixed(1).replace('.', ',')} ans`);

function FreshBadge({ f }: { f?: Freshness }) {
  const st = FRESH_STYLE[f?.level || 'inconnue'] || FRESH_STYLE.inconnue;
  return <span style={{ background: st.bg, color: st.fg, fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 10, whiteSpace: 'nowrap' }}>{st.label}</span>;
}

/** Rendu d'un résultat selon la représentation choisie (tracé à partir des données reçues, jamais de l'IA). */
function ResultView({ a, kind }: { a: Answer; kind: Kind }) {
  const rows = a.rows || [];
  const cols = a.columns || [];
  const x = a.x || cols.find((c) => !c.numeric)?.key || cols[0]?.key;
  const y = (a.y && a.y.length ? a.y : cols.filter((c) => c.numeric && c.key !== x).map((c) => c.key)).slice(0, 4);
  const label = (k: string) => cols.find((c) => c.key === k)?.label || k;
  const data = useMemo(() => rows.map((r) => {
    const o: Record<string, unknown> = { __x: fmtCell(x ? r[x] : '') };
    for (const k of y) o[k] = toNumber(r[k]);
    return o;
  }), [rows, x, y]);

  if (kind === 'number') {
    const k = y[0] || cols.find((c) => c.numeric)?.key;
    const v = k ? toNumber(rows[0]?.[k]) : null;
    return (
      <div style={{ padding: '14px 18px', background: '#eff6ff', borderRadius: 12, display: 'inline-block' }}>
        <div style={{ fontSize: 30, fontWeight: 800, color: '#1d4ed8' }}>{v == null ? fmtCell(rows[0]?.[k || '']) : v.toLocaleString('fr-FR')}</div>
        <div style={{ fontSize: 12, color: '#475569' }}>{k ? label(k) : ''}{x && rows[0]?.[x] != null ? ` · ${fmtCell(rows[0][x])}` : ''}</div>
      </div>
    );
  }
  if (kind === 'list') {
    return (
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6, maxHeight: 340, overflowY: 'auto' }}>
        {rows.map((r, i) => (
          <li key={i}>
            <b>{fmtCell(x ? r[x] : Object.values(r)[0])}</b>
            {cols.filter((c) => c.key !== x).slice(0, 4).map((c) => <span key={c.key} style={{ color: '#475569' }}> · {c.label} : {fmtCell(r[c.key])}</span>)}
          </li>
        ))}
      </ul>
    );
  }
  if (kind === 'table' || !y.length) {
    return (
      <div style={{ overflow: 'auto', maxHeight: 380, border: '1px solid #e2e8f0', borderRadius: 8 }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
          <thead>
            <tr>{cols.map((c) => <th key={c.key} style={{ position: 'sticky', top: 0, background: '#f1f5f9', textAlign: c.numeric ? 'right' : 'left', padding: '6px 8px', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} style={{ background: i % 2 ? '#f8fafc' : '#fff' }}>
                {cols.map((c) => <td key={c.key} style={{ padding: '5px 8px', textAlign: c.numeric ? 'right' : 'left', borderBottom: '1px solid #f1f5f9' }}>{fmtCell(r[c.key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (kind === 'pie') {
    const k = y[0];
    const slices = data.map((d) => ({ name: String(d.__x), value: Number(d[k]) || 0 })).filter((s) => s.value > 0).sort((p, q) => q.value - p.value);
    const head = slices.slice(0, 10);
    const rest = slices.slice(10).reduce((s, v) => s + v.value, 0);
    if (rest > 0) head.push({ name: `Autres (${slices.length - 10})`, value: rest });
    return (
      <ResponsiveContainer width="100%" height={320}>
        <PieChart>
          <Pie data={head} dataKey="value" nameKey="name" outerRadius={110} label={(e: { percent?: number }) => `${Math.round((e.percent || 0) * 100)} %`}>
            {head.map((_, i) => <Cell key={i} fill={i === 10 ? '#94a3b8' : COLORS[i % COLORS.length]} />)}
          </Pie>
          <Tooltip formatter={(v: unknown) => [Number(v).toLocaleString('fr-FR'), label(k)]} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
        </PieChart>
      </ResponsiveContainer>
    );
  }
  const Chart = kind === 'line' ? LineChart : BarChart;
  return (
    <ResponsiveContainer width="100%" height={320}>
      <Chart data={data} margin={{ left: 8, right: 8, bottom: data.length > 8 ? 50 : 10 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
        <XAxis dataKey="__x" tick={{ fontSize: 10, fill: '#475569' }} interval={0} angle={data.length > 8 ? -35 : 0} textAnchor={data.length > 8 ? 'end' : 'middle'} height={data.length > 8 ? 70 : 30} />
        <YAxis tick={{ fontSize: 10, fill: '#475569' }} tickFormatter={(v: number) => v.toLocaleString('fr-FR', { notation: 'compact' })} />
        <Tooltip formatter={(v: unknown, n: unknown) => [Number(v).toLocaleString('fr-FR'), label(String(n))]} />
        {y.length > 1 && <Legend formatter={(v: string) => label(v)} wrapperStyle={{ fontSize: 11 }} />}
        {y.map((k, i) => kind === 'line'
          ? <Line key={k} type="monotone" dataKey={k} stroke={COLORS[i]} strokeWidth={2.5} dot={{ r: 2 }} />
          : <Bar key={k} dataKey={k} fill={COLORS[i]} radius={[3, 3, 0, 0]} />)}
      </Chart>
    </ResponsiveContainer>
  );
}

/** Liste des jeux de données en cache, avec leur fraîcheur (aucun appel au MCP). */
function CatalogPanel({ onPick, onClose, territory, onTerritory }: { onPick: (d: Dataset) => void; onClose: () => void; territory: Territory; onTerritory: (t: Territory) => void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('relevance');
  const [fresh, setFresh] = useState(false);
  const [items, setItems] = useState<Dataset[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (offset: number) => {
    setLoading(true); setError('');
    try {
      const r = await axios.get(`${API}/catalog`, { headers: auth(), params: { q, sort, fresh: fresh ? '1' : '', territory: territory || '', limit: 40, offset } });
      setItems((prev) => (offset ? [...prev, ...r.data.items] : r.data.items));
      setTotal(r.data.total); setStatus(r.data.status);
    } catch (e: any) { setError(e.response?.data?.message || e.message); } finally { setLoading(false); }
  }, [q, sort, fresh, territory]);
  useEffect(() => { const t = setTimeout(() => load(0), 300); return () => clearTimeout(t); }, [load]);

  return (
    <div style={{ position: 'absolute', inset: 0, background: '#fff', zIndex: 5, display: 'flex', flexDirection: 'column' }}>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 10 }}>
        <Database size={18} color="#2563eb" />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, color: '#0f172a' }}>Jeux de données disponibles</div>
          <div style={{ fontSize: 11, color: '#64748b' }}>
            {status ? `${status.datasets.toLocaleString('fr-FR')} jeux en cache · liste du ${frDate(status.last_refresh?.source_date)}, mise en cache le ${frDate(status.last_refresh?.finished_at)}${status.refreshing ? ' · rafraîchissement en cours…' : ''} · rafraîchie chaque nuit${status.coverage?.analyzed ? ` · couverture territoriale analysée par l’IA pour ${status.coverage.analyzed.toLocaleString('fr-FR')} jeux` : ''}` : 'Catalogue data.gouv.fr en cache'}
          </div>
        </div>
        <button onClick={onClose} style={iconBtn} title="Fermer la liste"><X size={18} /></button>
      </div>
      <div style={{ padding: '10px 16px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid #f1f5f9' }}>
        <div style={{ flex: '1 1 240px', display: 'flex', alignItems: 'center', gap: 6, border: '1px solid #cbd5e1', borderRadius: 8, padding: '6px 10px' }}>
          <Search size={14} color="#64748b" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Thème, territoire, producteur…" style={{ border: 'none', outline: 'none', flex: 1, fontSize: 13 }} autoFocus />
        </div>
        <select value={sort} onChange={(e) => setSort(e.target.value)} style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}>
          <option value="relevance">Pertinence</option><option value="recent">Plus récents</option><option value="popular">Plus consultés</option>
        </select>
        <label style={{ fontSize: 12, color: '#334155', display: 'flex', alignItems: 'center', gap: 4 }}>
          <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} /> Mis à jour depuis moins d’un an
        </label>
        <TerritoryButtons value={territory} onChange={onTerritory} />
        <span style={{ fontSize: 12, color: '#64748b' }}>{total.toLocaleString('fr-FR')} résultat(s)</span>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 16px' }}>
        {error && <div style={{ color: '#b91c1c', fontSize: 13 }}>{error}</div>}
        {status && !status.datasets && !loading && <div style={{ color: '#64748b', fontSize: 13, padding: 16 }}>Le cache du catalogue est vide : il se remplit automatiquement (quelques minutes après le démarrage du serveur, puis chaque matin).</div>}
        {items.map((d) => (
          <div key={d.id} style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', marginBottom: 8 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{d.title}</div>
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                  {d.organization || 'Producteur inconnu'} · mis à jour le {frDate(d.last_modified)} ({ageLabel(d.freshness?.age_days)}) · fréquence {d.freshness?.frequency_label}
                  {d.resources_formats ? ` · ${d.resources_formats}` : ''}
                </div>
              </div>
              <FreshBadge f={d.freshness} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button onClick={() => onPick(d)} style={{ ...chip, background: '#2563eb', color: '#fff', borderColor: '#2563eb' }}><MessageSquare size={12} /> Interroger ce jeu</button>
              {d.url && <a href={d.url} target="_blank" rel="noreferrer" style={{ ...chip, textDecoration: 'none' }}><ExternalLink size={12} /> data.gouv.fr</a>}
            </div>
          </div>
        ))}
        {loading && <div style={{ textAlign: 'center', padding: 12 }}><Loader2 size={18} className="dg-spin" /></div>}
        {!loading && items.length < total && <button onClick={() => load(items.length)} style={{ ...chip, margin: '4px auto 16px', display: 'flex' }}>Afficher plus</button>}
      </div>
    </div>
  );
}

const iconBtn: React.CSSProperties = { background: 'none', border: 'none', cursor: 'pointer', color: '#475569', padding: 4, display: 'inline-flex' };
const chip: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 14, border: '1px solid #cbd5e1', background: '#fff', color: '#1e293b', fontSize: 12, fontWeight: 600, cursor: 'pointer' };

export default function DataGouvChat({ beta, onClose }: { beta?: boolean; onClose: () => void }) {
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch { return null; } }, []);
  const [turns, setTurns] = useState<Turn[]>(saved?.turns || []);
  const [context, setContext] = useState<Context>(saved?.context || {});
  const [territory, setTerritory] = useState<Territory>(saved?.territory ?? null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCatalog, setShowCatalog] = useState(false);
  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!document.getElementById('dg-spin-style')) {
      const st = document.createElement('style');
      st.id = 'dg-spin-style';
      st.textContent = '@keyframes dgspin{to{transform:rotate(360deg)}}.dg-spin{animation:dgspin 1s linear infinite}';
      document.head.appendChild(st);
    }
    axios.get(`${API}/status`, { headers: auth() }).then((r) => setStatus(r.data)).catch(() => {});
  }, []);
  // Conversation conservée (30 derniers échanges) jusqu'à « Nouvelle conversation ».
  useEffect(() => { localStorage.setItem(STORE, JSON.stringify({ turns: turns.slice(-30), context, territory })); }, [turns, context, territory]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [turns, busy]);

  const send = async (question: string, opts: { context?: Context; keep?: boolean } = {}) => {
    const q = question.trim();
    if (!q || busy) return;
    const ctx = opts.context ?? context;
    const id = Date.now();
    setTurns((t) => [...t, { id, question: q, at: new Date().toISOString() }]);
    setInput(''); setBusy(true);
    try {
      const history = turns.filter((t) => t.answer).slice(-4).map((t) => ({ question: t.question, dataset: t.answer?.dataset?.title }));
      const r = await axios.post<Answer>(`${API}/chat`, { question: q, history, context: ctx, keep_dataset: !!opts.keep, territory }, { headers: auth(), timeout: 180000 });
      const a = r.data;
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, answer: a, shown: a.representation || null } : x)));
      if (a.dataset && (a.kind === 'result' || a.kind === 'ask_representation')) {
        setContext({ dataset_id: a.dataset.id, dataset_title: a.dataset.title, resource_id: a.resource?.id, question: q, query: a.query });
      } else if (a.dataset) {
        setContext({ dataset_id: a.dataset.id, dataset_title: a.dataset.title });
      }
    } catch (e: any) {
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, error: e.response?.data?.message || e.message } : x)));
    } finally { setBusy(false); }
  };

  // Nouveau territoire : la requête précédente (filtrée sur l'ancien) n'est plus reprise ; le jeu reste en contexte.
  const changeTerritory = (t: Territory) => { setTerritory(t); setContext((c) => ({ dataset_id: c.dataset_id, dataset_title: c.dataset_title })); };
  const newConversation = () => { setTurns([]); setContext({}); setInput(''); };
  const pickDataset = (d: Dataset) => {
    setShowCatalog(false);
    const ctx = { dataset_id: d.id, dataset_title: d.title };
    setContext(ctx);
    setTurns((t) => [...t, { id: Date.now(), question: `Jeu choisi : ${d.title}`, at: new Date().toISOString(), answer: { kind: 'message', dataset: d, message: `Conversation centrée sur « ${d.title} ». Posez votre question sur ces données.`, freshness: `Mis à jour le ${frDate(d.last_modified)} (${ageLabel(d.freshness?.age_days)}), fréquence ${d.freshness?.frequency_label}.` } }]);
  };
  const setShown = (id: number, k: Kind) => setTurns((t) => t.map((x) => (x.id === id ? { ...x, shown: k } : x)));

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ position: 'relative', background: '#f8fafc', width: 'min(1100px, 100%)', height: 'min(860px, 100%)', borderRadius: 16, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,.25)' }}>
        {/* En-tête */}
        <div style={{ background: 'linear-gradient(90deg,#000091,#2563eb)', color: '#fff', padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <Database size={20} />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              Chatbot data.gouv
              {beta !== false && <span style={{ background: '#f59e0b', color: '#1e293b', fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 6 }}>BETA</span>}
            </div>
            <div style={{ fontSize: 11, opacity: 0.85, display: 'flex', alignItems: 'center', gap: 8 }}>Open data de l’État (data.gouv.fr) analysé par l’IA locale de la Ville <ModuleVersion url={`${API}/version`} title="Chatbot data.gouv" /></div>
          </div>
          <button onClick={() => setShowCatalog(true)} style={{ ...chip, background: 'rgba(255,255,255,.15)', color: '#fff', borderColor: 'rgba(255,255,255,.4)' }} title="Liste des jeux de données en cache et leur fraîcheur">
            <Database size={13} /> Jeux de données
          </button>
          <button onClick={newConversation} style={{ ...chip, background: 'rgba(255,255,255,.15)', color: '#fff', borderColor: 'rgba(255,255,255,.4)' }} title="Repartir d’un contexte vierge">
            <Plus size={13} /> Nouvelle conversation
          </button>
          <button onClick={onClose} style={{ ...iconBtn, color: '#fff' }} title="Fermer"><X size={20} /></button>
        </div>

        {/* Filtre de territoire : catalogue, liste et requêtes */}
        <div style={{ padding: '6px 16px', background: '#fff', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12, color: '#475569' }}>
          <span>Territoire :</span>
          <TerritoryButtons value={territory} onChange={changeTerritory} />
          <span style={{ color: '#94a3b8' }}>{territory ? 'jeux, liste et requêtes limités à ce territoire' : 'aucun filtre (toute la France)'}</span>
        </div>

        {/* Contexte courant */}
        {context.dataset_id && (
          <div style={{ padding: '6px 16px', background: '#eef2ff', borderBottom: '1px solid #e0e7ff', fontSize: 12, color: '#3730a3', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Link2 size={13} /> Contexte : <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{context.dataset_title}</b>
            <span style={{ color: '#6366f1' }}>— les questions suivantes portent sur ce jeu.</span>
            <button onClick={newConversation} style={{ ...iconBtn, color: '#4338ca', marginLeft: 'auto', fontSize: 12 }} title="Nouvelle conversation, nouveau contexte"><Plus size={13} /> Nouveau sujet</button>
          </div>
        )}

        {/* Fil */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
          {!turns.length && (
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, color: '#334155', fontSize: 14 }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>Posez votre question en langage naturel</div>
              <div style={{ fontSize: 13, marginBottom: 10 }}>
                Je cherche le jeu de données adapté parmi {status?.datasets ? status.datasets.toLocaleString('fr-FR') : 'les'} jeux publiés sur data.gouv.fr,
                j’interroge le fichier, puis je vous propose la meilleure représentation (liste, tableau, histogramme, courbe, camembert…).
                {status?.last_refresh && <> Liste des jeux mise en cache le {frDate(status.last_refresh.finished_at)}.</>}
                {' '}Vous pouvez aussi <a href="#" onClick={(e) => { e.preventDefault(); setShowCatalog(true); }}>parcourir les jeux et leur fraîcheur</a>.
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {EXAMPLES.map((ex) => <button key={ex} onClick={() => send(ex)} style={chip}>{ex}</button>)}
              </div>
            </div>
          )}

          {turns.map((t) => (
            <div key={t.id} style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <div style={{ background: '#2563eb', color: '#fff', padding: '8px 12px', borderRadius: '12px 12px 2px 12px', maxWidth: '75%', fontSize: 14 }}>{t.question}</div>
              </div>
              {t.error && <div style={{ marginTop: 8, color: '#b91c1c', background: '#fee2e2', padding: '8px 12px', borderRadius: 10, fontSize: 13 }}>{t.error}</div>}
              {t.answer && <AnswerCard t={t} onShow={(k) => setShown(t.id, k)} onAsk={send} onPick={pickDataset} context={context} />}
            </div>
          ))}
          {busy && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#475569', fontSize: 13 }}>
              <Loader2 size={16} className="dg-spin" /> Recherche du jeu, lecture des données et préparation de la réponse…
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Saisie */}
        <form onSubmit={(e) => { e.preventDefault(); send(input); }} style={{ padding: 12, borderTop: '1px solid #e2e8f0', background: '#fff', display: 'flex', gap: 8 }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} disabled={busy}
            placeholder={context.dataset_id ? `Question sur « ${context.dataset_title} » (ou un autre sujet)…` : 'Ex. : nombre de logements sociaux par commune du Val-de-Marne, en histogramme'}
            style={{ flex: 1, padding: '10px 12px', borderRadius: 10, border: '1px solid #cbd5e1', fontSize: 14, outline: 'none' }} />
          <button type="submit" disabled={busy || !input.trim()} style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: 10, padding: '0 16px', cursor: 'pointer', opacity: busy || !input.trim() ? 0.5 : 1, display: 'flex', alignItems: 'center', gap: 6 }}>
            {busy ? <Loader2 size={16} className="dg-spin" /> : <Send size={16} />} Envoyer
          </button>
        </form>

        {showCatalog && <CatalogPanel onPick={pickDataset} onClose={() => setShowCatalog(false)} territory={territory} onTerritory={changeTerritory} />}
      </div>
    </div>
  );
}

/** Export Excel : le serveur ré-exécute la requête sur data.gouv.fr (feuilles « Données » et « Source »). */
async function exportExcel(a: Answer) {
  const r = await axios.post(`${API}/export`, { dataset_id: a.dataset?.id, resource_id: a.resource?.id, query: a.query, title: a.title },
    { headers: auth(), responseType: 'blob', timeout: 120000 });
  const url = URL.createObjectURL(r.data as Blob);
  const link = document.createElement('a');
  const cd = String(r.headers['content-disposition'] || '');
  link.href = url;
  link.download = cd.match(/filename="([^"]+)"/)?.[1] || 'datagouv-export.xlsx';
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function AnswerCard({ t, onShow, onAsk, onPick, context }: { t: Turn; onShow: (k: Kind) => void; onAsk: (q: string, o?: { context?: Context; keep?: boolean }) => void; onPick: (d: Dataset) => void; context: Context }) {
  const a = t.answer!;
  const hasData = !!a.rows?.length;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  return (
    <div style={{ marginTop: 8, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, maxWidth: '100%' }}>
      {a.title && hasData && <div style={{ fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>{a.title}</div>}
      {a.message && <div style={{ fontSize: 14, color: '#1e293b', marginBottom: 8 }}>{a.message}</div>}
      {a.dataset_note && (
        <div style={{ fontSize: 12, color: '#0369a1', background: '#e0f2fe', borderRadius: 8, padding: '6px 10px', marginBottom: 8 }}>{a.dataset_note}</div>
      )}
      {a.territory_filter && (
        <div style={{ fontSize: 12, color: '#000091', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
          <MapPin size={12} /> Limité à {a.territory_label} : {a.territory_filter}
        </div>
      )}
      {a.territory_warning && (
        <div style={{ fontSize: 12, color: '#991b1b', background: '#fee2e2', borderRadius: 8, padding: '6px 10px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
          <AlertTriangle size={13} /> {a.territory_warning}
        </div>
      )}

      {/* Propositions de représentation */}
      {hasData && a.proposals && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {a.proposals.map((p) => (
            <button key={p.kind} onClick={() => onShow(p.kind)} title={p.reason}
              style={{ ...chip, ...(t.shown === p.kind ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}) }}>
              {KIND_ICON[p.kind]} {p.label}
            </button>
          ))}
        </div>
      )}
      {hasData && t.shown && <ResultView a={a} kind={t.shown} />}
      {hasData && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
          <button disabled={exporting} onClick={async () => { setExporting(true); setExportError(''); try { await exportExcel(a); } catch (e: any) { setExportError(e.message); } finally { setExporting(false); } }}
            style={{ ...chip, borderColor: '#16a34a', color: '#166534' }} title="Télécharger ces données au format Excel, avec leur source">
            {exporting ? <Loader2 size={13} className="dg-spin" /> : <FileSpreadsheet size={13} />} Exporter en Excel
          </button>
          <span style={{ fontSize: 11, color: '#166534', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <ShieldCheck size={12} /> Valeurs lues telles quelles dans data.gouv.fr : l’IA choisit le jeu et la requête, elle ne produit aucun chiffre.
          </span>
          {exportError && <span style={{ fontSize: 11, color: '#b91c1c' }}>{exportError}</span>}
        </div>
      )}

      {/* Choix d'un jeu */}
      {a.candidates && a.candidates.length > 0 && (
        <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
          {a.candidates.map((d) => (
            <div key={d.id} style={{ display: 'flex', gap: 8, alignItems: 'center', border: '1px solid #e2e8f0', borderRadius: 8, padding: '6px 10px' }}>
              <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                <div style={{ fontWeight: 600 }}>{d.title}</div>
                <div style={{ fontSize: 11, color: '#64748b' }}>{d.organization} · mis à jour le {frDate(d.last_modified)}</div>
              </div>
              <FreshBadge f={d.freshness} />
              <button onClick={() => onPick(d)} style={chip}>Utiliser</button>
            </div>
          ))}
        </div>
      )}

      {/* Autre fichier du même jeu */}
      {a.resources && a.resources.length > 1 && a.dataset && (
        <div style={{ marginTop: 10, fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          Fichier interrogé :
          <select value={a.resource?.id || ''} onChange={(e) => onAsk(t.question, { context: { ...context, dataset_id: a.dataset!.id, dataset_title: a.dataset!.title, resource_id: e.target.value, query: undefined, question: undefined }, keep: true })}
            style={{ fontSize: 12, padding: '3px 6px', borderRadius: 6, border: '1px solid #cbd5e1', maxWidth: 420 }}>
            {a.resources.map((r) => <option key={r.id} value={r.id}>{r.title} ({r.format})</option>)}
          </select>
        </div>
      )}

      {/* Fraîcheur et sources */}
      {a.freshness && (
        <div style={{ marginTop: 10, fontSize: 12, color: '#854d0e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '6px 10px', display: 'flex', gap: 6, alignItems: 'flex-start' }}>
          <Clock size={14} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            {a.freshness}
            {a.dataset?.url && <> · <a href={a.dataset.url} target="_blank" rel="noreferrer">voir sur data.gouv.fr</a></>}
            {a.query_url && <> · <a href={a.query_url} target="_blank" rel="noreferrer">requête</a></>}
          </span>
        </div>
      )}
      {(a.models?.best || a.models?.fast) && (
        <div style={{ marginTop: 6, fontSize: 10, color: '#94a3b8', display: 'flex', gap: 8, alignItems: 'center' }}>
          <RefreshCw size={10} /> IA locale : {[a.models?.fast && `choix du jeu ${a.models.fast}`, a.models?.best && `requête ${a.models.best}`].filter(Boolean).join(' · ')}
          {a.timings && Object.keys(a.timings).length > 0 && <> · {(Math.max(...Object.values(a.timings)) / 1000).toFixed(1).replace('.', ',')} s</>}
          {a.total != null && <> · {a.total.toLocaleString('fr-FR')} ligne(s) au total</>}
        </div>
      )}
    </div>
  );
}
