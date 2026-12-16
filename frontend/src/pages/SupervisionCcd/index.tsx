import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { ChevronDown, Headphones, RefreshCw, ScrollText, Settings } from 'lucide-react';
import Header from '../../components/Header';
import { useAuth } from '../../contexts/AuthContext';
import Version from './Version';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const STYLE_ID = 'ccd-supervision-styles';
const CSS = `
.ccd { --card:#fff; --ink:#1d2430; --muted:#6b7585; --line:#e3e7ee; --libre:#1f9d55; --retrait:#d97706; --logoff:#9aa3b0;
  --connexion:#2563eb; --autre:#7c3aed; --ouvert:#1f9d55; --ferme:#c9a227; --bloque:#dc2626; color:var(--ink); font-size:14px; }
.ccd .dot { display:inline-block; width:9px; height:9px; border-radius:50%; background:var(--logoff); }
.ccd .dot.ok { background:#34d399; } .ccd .dot.ko { background:#f87171; } .ccd .dot.wait { background:#fbbf24; }
.ccd .tabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; }
.ccd .tab { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:9px 14px; cursor:pointer; text-align:left; font:inherit; color:inherit; min-width:190px; }
.ccd .tab:hover { border-color:#b9c3d3; } .ccd .tab.active { border-color:#16202e; box-shadow:0 0 0 1px #16202e inset; }
.ccd .t-name { font-weight:600; display:flex; align-items:center; gap:6px; }
.ccd .t-count { font-size:12px; color:var(--muted); margin-top:2px; }
.ccd .pill { display:inline-block; color:#fff; font-size:11px; font-weight:700; border-radius:999px; padding:1px 7px; }
.ccd .pulse { animation:ccdpulse 1.2s ease-in-out infinite; } @keyframes ccdpulse { 50% { opacity:.55; } }
.ccd .flash { animation:ccdflash 1s ease-in-out infinite; } @keyframes ccdflash { 50% { background:#fbbf24; color:#16202e; } }
.ccd .pilots { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; }
.ccd .pilot { display:flex; align-items:center; gap:8px; background:var(--card); border:1px solid var(--line); border-left:4px solid var(--logoff); border-radius:8px; padding:6px 10px; font-size:13px; }
.ccd .pilot.ouvert { border-left-color:var(--ouvert); } .ccd .pilot.ferme { border-left-color:var(--ferme); } .ccd .pilot.bloque { border-left-color:var(--bloque); }
.ccd .p-state { font-size:12px; color:var(--muted); }
.ccd .p-call { font-size:12px; color:var(--connexion); border-left:1px solid var(--line); padding-left:8px; } .ccd .p-call.ho { color:var(--retrait); font-weight:600; }
.ccd .summary { display:flex; gap:10px; margin-bottom:14px; flex-wrap:wrap; align-items:center; }
.ccd .kpi { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:8px 14px; min-width:110px; }
.ccd .kpi .v { font-size:22px; font-weight:600; font-variant-numeric:tabular-nums; } .ccd .kpi .l { font-size:12px; color:var(--muted); }
.ccd .kpi.attente.on { border-color:var(--bloque); background:#fef2f2; }
.ccd .kpi-group { display:flex; gap:10px; flex-wrap:wrap; align-items:stretch; padding:8px 10px 10px; border-radius:12px; }
.ccd .kpi-group.live { background:#eef6ff; border:1px solid #cfe3fb; } .ccd .kpi-group.jour { background:#f6f3ee; border:1px solid #e7dfd2; }
.ccd .kpi-title { width:100%; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.04em; color:#475569; display:flex; align-items:center; gap:6px; }
.ccd .kpi-title .live-dot { width:7px; height:7px; border-radius:50%; background:#ef4444; animation:ccdpulse 1.2s ease-in-out infinite; } .ccd .kpi.attente.on .v { color:var(--bloque); }
.ccd .agents { display:grid; grid-template-columns:repeat(auto-fill, minmax(210px, 1fr)); gap:10px; }
.ccd .agent { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px 12px; border-top:4px solid var(--logoff); }
.ccd .agent.libre { border-top-color:var(--libre); } .ccd .agent.retrait { border-top-color:var(--retrait); }
.ccd .agent.connexion, .ccd .agent.comm { border-top-color:var(--connexion); } .ccd .agent.autre { border-top-color:var(--autre); }
.ccd .agent.logoff { opacity:.62; }
.ccd .a-name { font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; } .ccd .a-poste { font-size:12px; color:var(--muted); }
.ccd .badge { display:inline-block; font-size:12px; font-weight:600; padding:2px 8px; border-radius:999px; color:#fff; background:var(--logoff); margin-top:6px; }
.ccd .badge.libre { background:var(--libre); } .ccd .badge.retrait { background:var(--retrait); } .ccd .badge.connexion, .ccd .badge.comm { background:var(--connexion); }
.ccd .badge.autre { background:var(--autre); } .ccd .badge.sonnerie { background:var(--connexion); animation:ccdpulse 1s ease-in-out infinite; }
.ccd .a-since { font-size:12px; color:var(--muted); margin-top:4px; font-variant-numeric:tabular-nums; } .ccd .a-other { font-size:11px; color:var(--autre); margin-top:2px; }
.ccd .box { background:var(--card); border:1px solid var(--line); border-radius:10px; }
.ccd .box h2 { font-size:14px; margin:0; padding:10px 12px; border-bottom:1px solid var(--line); }
.ccd .menu-wrap { position:relative; }
.ccd .journal { position:absolute; right:0; top:calc(100% + 6px); width:380px; max-width:90vw; z-index:50; box-shadow:0 10px 30px rgba(15,23,42,.18); }
.ccd .journal ul { list-style:none; margin:0; padding:4px 0; max-height:60vh; overflow:auto; }
.ccd .journal li { padding:5px 12px; font-size:13px; display:flex; gap:8px; } .ccd .j-t { color:var(--muted); font-variant-numeric:tabular-nums; flex:none; }
.ccd .appels { margin-top:16px; } .ccd .ap-head { display:flex; align-items:center; gap:16px; border-bottom:1px solid var(--line); flex-wrap:wrap; padding-right:12px; }
.ccd .ap-head h2 { border:none; margin-right:auto; } .ccd .ap-head label { font-size:13px; color:var(--muted); display:flex; gap:6px; align-items:center; cursor:pointer; }
.ccd table { width:100%; border-collapse:collapse; font-size:13px; }
.ccd th { text-align:left; font-weight:600; color:var(--muted); padding:7px 12px; border-bottom:1px solid var(--line); }
.ccd td { padding:7px 12px; border-bottom:1px solid var(--line); vertical-align:top; }
.ccd tr.new td { background:#fff7d6; }
.ccd .motif { display:inline-block; font-size:12px; font-weight:600; padding:2px 8px; border-radius:999px; color:#fff; background:var(--logoff); }
.ccd .motif.ferme { background:var(--ferme); } .ccd .motif.bloque, .ccd .motif.perdu_file { background:var(--bloque); } .ccd .motif.dissuasion { background:var(--retrait); }
.ccd .motif.non_distribue { background:var(--autre); } .ccd .motif.distribue { background:var(--libre); }
.ccd .empty { color:var(--muted); padding:30px; text-align:center; }
.ccd .note { font-size:12px; color:var(--muted); margin-top:18px; }
`;

const LABEL: Record<string, string> = { libre: 'Libre', retrait: 'Retrait', logoff: 'Log Off', connexion: 'Connexion', connecte: 'Connecté',
  ouvert: 'Ouvert', ferme: 'Fermé', bloque: 'Bloqué', disponible: 'Agents disponibles', indisponible: 'Aucun agent disponible' };
const ORDER: Record<string, number> = { libre: 0, connecte: 1, connexion: 2, retrait: 3, logoff: 9 };
const MOTIF: Record<string, string> = { perdu_file: 'Perdu en file', ferme: 'Service fermé', bloque: 'Pilote bloqué', dissuasion: 'Message de dissuasion', non_distribue: 'Non distribué', distribue: 'Distribué', inconnu: '?' };

const label = (e?: string) => (e ? LABEL[e] || e.replace('code_', 'Code ') : '—');
const cls = (e?: string) => (['libre', 'retrait', 'logoff', 'connexion'].includes(e || '') ? e : e === 'connecte' ? 'libre' : 'autre');
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[-\s.]+/g, '');
const enComm = (a: Any) => a.appel && a.appel.etat !== 'postappel';

export default function SupervisionCcd() {
  const { token } = useAuth();
  const [data, setData] = useState<Any>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(localStorage.getItem('ccd.groupe'));
  const [hideOff, setHideOff] = useState(localStorage.getItem('ccd.hideOff') === '1');
  const [apDistrib, setApDistrib] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [settings, setSettings] = useState<Any>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showJournal, setShowJournal] = useState(false);
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  useEffect(() => {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = CSS;
    document.head.appendChild(s);
  }, []);

  const load = useCallback(async () => {
    try {
      const r = await axios.get('/api/ccd/state', { headers });
      if (r.data.serverTime) setClockOffset(r.data.serverTime - Math.round(Date.now() / 1000));
      setData(r.data);
      setError(null);
    } catch (e: Any) {
      setError(e?.response?.status === 403 ? 'Accès réservé aux comptes auxquels la tuile « Supervision CCD » a été attribuée.' : 'Serveur injoignable');
    }
  }, [headers]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const poll = setInterval(load, 2000);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => { clearTimeout(first); clearInterval(poll); clearInterval(tick); };
  }, [load]);

  useEffect(() => {
    axios.get('/api/ccd/settings', { headers }).then(r => setSettings(r.data)).catch(() => setSettings(null));
  }, [headers]);

  const nowSrv = () => Math.round(nowMs / 1000) + clockOffset;
  const isNew = (x: Any) => nowMs - x.vuLe < 120000;
  const duree = (ts?: number | null) => {
    if (!ts) return '';
    const s = Math.max(0, nowSrv() - ts);
    const j = Math.floor(s / 86400); if (j >= 1) return `${j} jour${j > 1 ? 's' : ''}`;
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    if (h) return `${h} h ${String(m).padStart(2, '0')}`;
    if (m) return `${m} min ${String(ss).padStart(2, '0')}`;
    return `${ss} s`;
  };
  const heure = (ts?: number | null) => (ts ? new Date(ts * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
  const jourHeure = (ts?: number | null) => {
    if (!ts) return '';
    const d = new Date(ts * 1000), today = new Date(nowSrv() * 1000);
    return d.toDateString() === today.toDateString() ? heure(ts) : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  // Rattachement à un centre de contact (groupe de traitement) : par le nom des pilotes et des files
  const pilotsOf = (g: Any) => {
    const key = norm(g.name).replace(/^pole/, '').replace(/s$/, '');
    const pil = data.pilotes.filter((p: Any) => norm(p.name).includes(key) || (key.startsWith('hotline') && norm(p.name).includes('hl')));
    return pil.length ? pil : data.pilotes;
  };
  const filesOf = (g: Any) => {
    const key = norm(g.name).replace(/^pole/, '').replace(/s$/, '').replace(/\d+$/, '');
    return data.files.filter((f: Any) => norm(f.name).includes(key));
  };
  const attenteOf = (g: Any) => {
    const fa = filesOf(g).filter((f: Any) => f.attente);
    const depuis = fa.map((f: Any) => f.attenteDepuis).filter(Boolean);
    return { n: fa.reduce((s: number, f: Any) => s + f.attente, 0), depuis: depuis.length ? Math.min(...depuis) : null, files: fa };
  };
  // Les indicateurs d'appels s'entendent par centre de contact, jamais au global
  const appelsOf = (g: Any, pred: (c: Any) => boolean) => { const ids = new Set(pilotsOf(g).map((p: Any) => p.id)); return data.appels.filter((c: Any) => pred(c) && ids.has(c.pilote)); };
  const fmtAttente = (a: Any) => (!a ? 'non mesurée' : `${a.approx ? '≈ ' : ''}${a.secondes >= 60 ? Math.floor(a.secondes / 60) + ' min ' + String(a.secondes % 60).padStart(2, '0') : a.secondes + ' s'}`);

  const resync = () => axios.post('/api/ccd/resync', {}, { headers }).catch(e => alert(e?.response?.data?.message || 'Resynchronisation impossible'));

  const page = (body: React.ReactNode) => (
    <div style={{ minHeight: '100vh', background: '#f4f6f9' }}>
      <Header />
      <main className="ccd" style={{ maxWidth: 1400, margin: '0 auto', padding: '16px 20px 32px' }}>{body}</main>
    </div>
  );

  if (error && !data) return page(<div className="empty">{error}</div>);
  if (!data) return page(<div className="empty">Chargement…</div>);

  const c = data.connection || {};
  const col = data.collecteur || {};
  const fige = col.ageS != null && col.ageS > 30;
  const agentsById: Record<number, Any> = Object.fromEntries(data.agents.map((a: Any) => [a.id, a]));
  const groups = [...data.groupes].sort((a: Any, b: Any) => a.name.localeCompare(b.name, 'fr'));
  const sel = selected && groups.some((g: Any) => String(g.id) === selected) ? selected : groups[0] ? String(groups[0].id) : null;
  const g = groups.find((x: Any) => String(x.id) === sel);

  const head = (journal?: React.ReactNode) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
      <Headphones size={24} color="#16202e" />
      <h1 style={{ margin: 0, fontSize: 22, color: '#0f172a' }}>Supervision CCD<Version token={token} /></h1>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#475569' }}>
        <span className={`dot ${fige ? 'ko' : c.status === 'connecté' ? 'ok' : c.status === 'déconnecté' || c.status === 'refusé' ? 'ko' : 'wait'}`} />
        {fige ? `données figées depuis ${Math.round(col.ageS / 60)} min (collecte arrêtée ?)` : `${c.status || '—'}${c.host ? ' · ' + c.host : ''}${c.error && c.status !== 'connecté' ? ' · ' + c.error : ''}`}
      </span>
      <span style={{ flex: 1 }} />
      <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: 13, color: '#64748b' }} title="Horloge du PABX">{new Date(nowSrv() * 1000).toLocaleTimeString('fr-FR')}</span>
      {col.ici && <button type="button" onClick={resync} title="Rouvre la session de supervision pour recharger l'état complet" style={btn}><RefreshCw size={14} /> Resynchroniser</button>}
      {journal}
      {settings?.admin && <button type="button" onClick={() => setShowSettings(s => !s)} style={btn}><Settings size={14} /> Paramétrage</button>}
    </div>
  );

  const settingsPanel = showSettings && settings && <SettingsPanel settings={settings} headers={headers} onSaved={s => { setSettings(s); setShowSettings(false); }} instance={col.instance} />;

  if (!g) return page(<>{head()}{settingsPanel}<div className="empty">En attente des données du PABX…</div></>);

  const pil = pilotsOf(g);
  const att = attenteOf(g);
  const members = g.membres.map((id: number) => agentsById[id]).filter(Boolean);
  const count = (e: string) => members.filter((a: Any) => a.etat === e && !a.appel).length;
  const nComm = members.filter(enComm).length;
  const nPost = members.filter((a: Any) => a.appel && a.appel.etat === 'postappel').length;
  const perdus = appelsOf(g, x => x.motif === 'perdu_file');
  // Totaux du jour pour ce centre de contact
  const jour = appelsOf(g, () => true);
  const nonRepondus = jour.filter((x: Any) => x.motif !== 'distribue').length;
  const debordement = jour.filter((x: Any) => x.motif === 'bloque' || x.names.some((n: string) => /^d[ée]b\./i.test(n))).length;
  const durees = jour.map((x: Any) => x.dureeS).filter((d: Any) => d != null && d > 0);
  const dureeMoy = durees.length ? Math.round(durees.reduce((a: number, b: number) => a + b, 0) / durees.length) : null;
  const fmtS = (sec: number) => (sec >= 60 ? `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')}` : `${sec} s`);
  const hoList = appelsOf(g, x => apDistrib || x.horsOuverture);
  const rank = (a: Any) => (a.appel ? (a.appel.etat === 'postappel' ? 1.8 : 1.5) : ORDER[a.etat] ?? 5);
  const list = members.filter((a: Any) => !hideOff || a.etat !== 'logoff').sort((a: Any, b: Any) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'fr'));
  const gName = (id: number) => (data.groupes.find((x: Any) => x.id === id) || {}).name;
  const ids = new Set([g.id, ...g.membres, ...pil.map((p: Any) => p.id)]);
  const ev = data.events.filter((e: Any) => (e.ids || [e.id]).some((i: number) => ids.has(i))).slice(0, 60);

  // Journal du centre de contact : menu déroulant, fermé par défaut
  const journalMenu = (
    <div className="menu-wrap">
      <button type="button" onClick={() => setShowJournal(o => !o)} style={btn} aria-expanded={showJournal}><ScrollText size={14} /> Journal <ChevronDown size={14} /></button>
      {showJournal && (
        <div className="box journal"><h2>Journal — {g.name}</h2>
          <ul>{ev.length ? ev.map((e: Any, i: number) => (
            <li key={i}><span className="j-t">{heure(e.ts)}</span>
              {e.kind === 'appel' ? <span>📞 Appel sur {e.name}{e.detail ? <> → <b>{e.detail}</b></> : null}</span> : <span>{e.name} → <b>{label(e.etat)}</b></span>}
            </li>)) : <li className="empty">Aucun changement</li>}
          </ul>
        </div>
      )}
    </div>
  );

  return page(<>
    {head(journalMenu)}
    {settingsPanel}
    <div className="tabs">
      {groups.map((gr: Any) => {
        const m = gr.membres.map((id: number) => agentsById[id]).filter(Boolean);
        const libres = m.filter((a: Any) => a.etat === 'libre' && !a.appel && a.groupe === gr.id).length;
        const comm = m.filter(enComm).length;
        // un agent en retrait ne prend pas d'appels : il ne compte pas parmi les connectés
        const co = m.filter((a: Any) => a.etat !== 'logoff' && a.etat !== 'retrait').length;
        const ho = appelsOf(gr, x => x.horsOuverture);
        const np = appelsOf(gr, x => x.motif === 'perdu_file').length;
        const na = attenteOf(gr).n;
        return (
          <button type="button" key={gr.id} className={`tab ${String(gr.id) === sel ? 'active' : ''}`} onClick={() => { setSelected(String(gr.id)); localStorage.setItem('ccd.groupe', String(gr.id)); }}>
            <div className="t-name">
              <span className={`dot ${gr.etat === 'disponible' ? 'ok' : gr.etat === 'indisponible' ? 'ko' : ''}`} />{gr.name}
              <span style={{ flex: 1 }} />
              {na > 0 && <span className="pill pulse" style={{ background: 'var(--bloque)' }} title="Appels en file d'attente en ce moment">⏳ {na}</span>}
              {np > 0 && <span className="pill" style={{ background: '#7c2d12' }} title="Appels perdus en file aujourd'hui (l'appelant a raccroché en attendant)">📉 {np}</span>}
              {ho.length > 0 && <span className={`pill ${ho.some(isNew) ? 'flash' : ''}`} style={{ background: '#dc2626' }} title="Appels hors ouverture aujourd'hui pour ce centre de contact">📵 {ho.length}</span>}
            </div>
            <div className="t-count"><b style={{ color: 'var(--libre)' }}>{libres}</b> libre{libres > 1 ? 's' : ''} · {comm > 0 && <><b style={{ color: 'var(--connexion)' }}>{comm}</b> en comm. · </>}{co} connecté{co > 1 ? 's' : ''} / {m.length}</div>
          </button>
        );
      })}
    </div>

    <div className="pilots">
      {pil.map((p: Any) => {
        const dc = p.dernierAppel;
        const dest = dc && dc.names.length > 1 ? dc.names[dc.names.length - 1] : null;
        const issue = !dc ? '' : dc.motif === 'distribue' ? `distribué → ${dest || ''}`
          : dc.motif === 'dissuasion' ? `${dest || 'dissuasion'} (message de fermeture)`
          : `non décroché (${(MOTIF[dc.motif] || dc.motif).toLowerCase()})`;
        return (
          <div key={p.id} className={`pilot ${p.etat || ''}`} title={p.depuis ? 'Depuis ' + jourHeure(p.depuis) : 'Inchangé depuis minuit'}>
            <b>{p.name}</b><span className="p-state">{label(p.etat)}{p.depuis ? ' · ' + duree(p.depuis) : ''}</span>
            {p.enCours > 0 && <span className="pill pulse" style={{ background: 'var(--connexion)', fontSize: 12 }} title="Appels présents sur le pilote, pas encore en file">📞 {p.enCours} appel{p.enCours > 1 ? 's' : ''} {p.etat === 'bloque' ? 'en débordement' : p.etat === 'ferme' ? 'sur message de fermeture' : "à l'accueil"}</span>}
            {dc && <span className={`p-call ${dc.horsOuverture ? 'ho' : ''}`} title={dc.names.join(' → ')}>dernier appel {heure(dc.ts)} → {issue}</span>}
          </div>
        );
      })}
      {att.files.map((f: Any) => (
        <div key={f.id} className="pilot bloque"><b>{f.name}</b>
          <span className="pill pulse" style={{ background: 'var(--bloque)', fontSize: 12 }}>⏳ {f.attente} en attente{f.attenteDepuis ? ' · ' + duree(f.attenteDepuis) : ''}</span>
        </div>
      ))}
    </div>

    <div className="summary">
      <div className="kpi-group live">
      <div className="kpi-title"><span className="live-dot" /> En ce moment</div>
      <div className={`kpi attente ${att.n ? 'on' : ''}`} title="Appels en file d'attente en ce moment pour ce centre de contact"><div className={`v ${att.n ? 'pulse' : ''}`}>{att.n}</div><div className="l">En file d'attente{att.n && att.depuis ? ' · ' + duree(att.depuis) : ''}</div></div>
      <div className="kpi"><div className="v" style={{ color: 'var(--libre)' }}>{count('libre')}</div><div className="l">Libres</div></div>
      <div className="kpi"><div className="v" style={{ color: 'var(--connexion)' }}>{nComm}</div><div className="l">En communication</div></div>
      <div className="kpi"><div className="v" style={{ color: 'var(--retrait)' }}>{nPost}</div><div className="l">Post-appel</div></div>
      <div className="kpi"><div className="v" style={{ color: 'var(--retrait)' }}>{count('retrait')}</div><div className="l">En retrait</div></div>
      <div className="kpi"><div className="v" style={{ color: 'var(--logoff)' }}>{count('logoff')}</div><div className="l">Déconnectés</div></div>
      <div className="kpi"><div className="v">{members.length}</div><div className="l">Agents du groupe</div></div>
      </div>
      <div className="kpi-group jour">
      <div className="kpi-title">Aujourd'hui — {g.name}</div>
      <div className="kpi" title="Appels arrivés sur les pilotes de ce centre de contact depuis minuit"><div className="v">{jour.length}</div><div className="l">Appels</div></div>
      <div className="kpi" title={durees.length ? `Du décroché au raccroché, sur ${durees.length} appel(s) dont la durée a été mesurée en direct` : "Aucune durée mesurée : la collecte ne tournait pas pendant les appels"}><div className="v">{dureeMoy == null ? '—' : fmtS(dureeMoy)}</div><div className="l">Durée moyenne{durees.length ? ` (${durees.length})` : ''}</div></div>
      <div className="kpi" title="Appels pris par aucun agent : perdus en file, débordement, fermeture, dissuasion, raccrochés avant la file"><div className="v" style={{ color: 'var(--bloque)' }}>{nonRepondus}</div><div className="l">Non répondus</div></div>
      <div className="kpi" title="Appels arrivés quand le pilote était bloqué (plus d'agent disponible) ou passés par un pilote de débordement"><div className="v" style={{ color: 'var(--retrait)' }}>{debordement}</div><div className="l">En débordement</div></div>
      <div className="kpi" title="L'appelant a raccroché dans la file avant d'être pris"><div className="v" style={{ color: '#7c2d12' }}>{perdus.length}</div><div className="l">Perdus en file</div></div>
      </div>
      <label style={{ marginLeft: 'auto', fontSize: 13, color: '#6b7585', display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
        <input type="checkbox" checked={hideOff} onChange={e => { setHideOff(e.target.checked); localStorage.setItem('ccd.hideOff', e.target.checked ? '1' : '0'); }} /> Masquer les déconnectés
      </label>
    </div>

      <div className="agents">
        {list.length ? list.map((a: Any) => {
          const st = a.appel ? a.appel.etat : a.etat;
          const since = a.appel ? a.appel.depuis : a.depuis;
          const k = a.appel ? (st === 'postappel' ? 'retrait' : 'comm') : cls(a.etat);
          return (
            <div key={a.id} className={`agent ${k}`} title={`${a.name} — poste ${a.poste}${a.appel && a.appel.callId ? ' — appel n° ' + a.appel.callId : ''}`}>
              <div className="a-name">{a.name}</div>
              <div className="a-poste">Poste {a.poste || '—'}</div>
              <span className={`badge ${a.appel ? (st === 'sonnerie' ? 'sonnerie' : st === 'postappel' ? 'retrait' : 'comm') : k}`}>
                {a.appel ? (st === 'sonnerie' ? '🔔 Sonnerie' : st === 'postappel' ? '⏸ Post-appel' : '📞 En communication') : label(a.etat)}
              </span>
              <div className="a-since">{since ? <>depuis {duree(since)} <span title={jourHeure(since)}>({jourHeure(since)})</span></> : null}</div>
              {a.etat !== 'logoff' && a.groupe && a.groupe !== g.id && <div className="a-other">connecté sur {gName(a.groupe) || '#' + a.groupe}</div>}
            </div>
          );
        }) : <div className="empty">Aucun agent à afficher.</div>}
      </div>

    <section className="box appels">
      <div className="ap-head"><h2>📉 Appels perdus en file — {g.name} · {perdus.length} aujourd'hui</h2></div>
      <table><thead><tr><th>Heure</th><th>File d'attente</th><th>Attente avant de raccrocher</th><th>Appelant</th></tr></thead>
        <tbody>{perdus.length ? perdus.map((x: Any) => (
          <tr key={x.callId} className={isNew(x) ? 'new' : ''}>
            <td>{heure(x.ts)}</td><td>{x.names.slice(1).join(' → ') || '—'}</td>
            <td title={x.attente ? (x.attente.approx ? 'Plusieurs appels attendaient : durée du plus ancien' : 'Mesurée en direct') : "La supervision ne tournait pas pendant l'attente"}>{fmtAttente(x.attente)}</td>
            <td>{x.appelant || 'non transmis'}</td>
          </tr>)) : <tr><td colSpan={4} className="empty">Aucun appel perdu en file aujourd'hui</td></tr>}
        </tbody></table>
    </section>

    <section className="box appels">
      <div className="ap-head">
        <h2>📵 Appels hors ouverture — {g.name} · {hoList.length} aujourd'hui</h2>
        <label><input type="checkbox" checked={apDistrib} onChange={e => setApDistrib(e.target.checked)} /> Inclure les autres appels</label>
      </div>
      <table><thead><tr><th>Heure</th><th>Service appelé</th><th>Parcours</th><th>Motif</th><th>Appelant</th></tr></thead>
        <tbody>{hoList.length ? hoList.map((x: Any) => (
          <tr key={x.callId} className={isNew(x) ? 'new' : ''}>
            <td>{heure(x.ts)}</td><td><b>{x.piloteNom}</b></td><td>{x.names.slice(1).join(' → ') || '—'}</td>
            <td><span className={`motif ${x.motif}`}>{MOTIF[x.motif] || x.motif}</span></td><td>{x.appelant || 'non transmis'}</td>
          </tr>)) : <tr><td colSpan={5} className="empty">Aucun appel hors ouverture aujourd'hui</td></tr>}
        </tbody></table>
    </section>

    <div className="note">
      Lecture seule : supervision temps réel du PABX (port 2538), enregistrée dans la base pour les statistiques. Les heures sont celles du PABX.
      Le prédécroché n'est pas transmis par le PABX ; le numéro de l'appelant non plus.
      {col.instance && <> Collecte : {col.instance}.</>}
    </div>
  </>);
}

const btn: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, background: '#fff', border: '1px solid #cbd5e1', borderRadius: 8, padding: '6px 10px', cursor: 'pointer', fontSize: 13 };

function SettingsPanel({ settings, headers, onSaved, instance }: { settings: Any; headers: Any; onSaved: (s: Any) => void; instance?: string | null }) {
  const [form, setForm] = useState({ hosts: settings.hosts || '', port: settings.port || '2538', station: settings.station || '', actif: settings.actif !== '0' });
  const tousGroupes: { id: number; nom: string }[] = settings.groupes || [];
  const initVisibles = String(settings.groupes_visibles || '').split(',').map(Number).filter(n => n > 0);
  // aucun choix enregistré = tous les centres de contact visibles
  const [visibles, setVisibles] = useState<Set<number>>(new Set(initVisibles.length ? initVisibles : tousGroupes.map(g => g.id)));
  const toggle = (id: number) => setVisibles(v => { const n = new Set(v); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [saving, setSaving] = useState(false);
  const field = (k: 'hosts' | 'port' | 'station', lbl: string, help: string) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, flex: 1, minWidth: 200 }}>
      <b>{lbl}</b>
      <input value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} style={{ padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: 6, font: 'inherit' }} />
      <span style={{ color: '#64748b', fontSize: 12 }}>{help}</span>
    </label>
  );
  const save = async () => {
    setSaving(true);
    try {
      if (!visibles.size) { alert('Choisissez au moins un centre de contact.'); return; }
      const next: Record<string, string> = { hosts: form.hosts, port: form.port, station: form.station, actif: form.actif ? '1' : '0',
        groupes_visibles: visibles.size === tousGroupes.length ? '' : [...visibles].join(',') };
      // n'envoyer que ce qui change : modifier les CCD visibles ne coupe pas la session avec le PABX
      const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => String(settings[k] ?? (k === 'actif' ? '1' : '')) !== v));
      if (Object.keys(changed).length) await axios.put('/api/ccd/settings', changed, { headers });
      const r = await axios.get('/api/ccd/settings', { headers });
      onSaved(r.data);
    } catch (e: Any) { alert(e?.response?.data?.message || 'Enregistrement impossible'); } finally { setSaving(false); }
  };
  return (
    <div className="box" style={{ padding: 14, marginBottom: 14 }}>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        {field('hosts', 'PABX', 'Adresses séparées par des virgules (secours en second)')}
        {field('port', 'Port', 'Supervision CCD : 2538')}
        {field('station', 'Nom de poste', 'Seul le poste déclaré pour la supervision est accepté (PO25201). Coupe le CCS de ce poste.')}
      </div>
      <div style={{ marginTop: 12, fontSize: 13 }}>
        <b>Centres de contact visibles</b>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 6 }}>
          {tousGroupes.map(gr => (
            <label key={gr.id} style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={visibles.has(gr.id)} onChange={() => toggle(gr.id)} /> {gr.nom}
            </label>
          ))}
        </div>
        <span style={{ color: '#64748b', fontSize: 12 }}>Les centres décochés n'apparaissent plus dans la tuile, pour personne. Leurs données continuent d'être enregistrées.</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 12, flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={form.actif} onChange={e => setForm({ ...form, actif: e.target.checked })} /> Collecte active</label>
        <span style={{ color: '#64748b', fontSize: 12, flex: 1 }}>
          La collecte tourne sur l'instance lancée avec CCD_COLLECTEUR=1{instance ? ` (actuellement ${instance})` : ''}. Cette instance : {settings.instance}{settings.collecteurIci ? ' (collectrice)' : ''}.
        </span>
        <button type="button" disabled={saving} onClick={save} style={{ ...btn, background: '#16202e', color: '#fff', border: 'none' }}>Enregistrer</button>
      </div>
    </div>
  );
}
