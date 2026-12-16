import { useState, useEffect, useCallback } from 'react';
import type { CSSProperties } from 'react';
import { useAuth } from '../contexts/AuthContext';
import Header from '../components/Header';
import StatsTelephonieConfig from './StatsTelephonieConfig';

// ---- Statistiques téléphonie (taxation OmniVista 8770 / nmc5) -------------------------------------
// Plage de dates libre, répartition entrant/sortant/interne/CCD, détail par centre de contact,
// et recherche d'un numéro (ses sortants / entrants CCD / non pris). Entrants « classiques » non tracés.

const COLORS = { sortant: '#2563eb', renvoi: '#f59e0b', interne: '#10b981', ccd: '#a855f7' };

const yesterday = () => new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const nf = (v: unknown) => Number(v || 0).toLocaleString('fr-FR');
const eur = (v: unknown) => Number(v || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
function dur(s: unknown): string {
  const t = Math.round(Number(s || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')}` : m ? `${m} min ${String(x).padStart(2, '0')}` : `${x} s`;
}
const pct = (a: unknown, b: unknown) => { const B = Number(b || 0); return B ? Math.round((100 * Number(a || 0)) / B) + ' %' : '—'; };

type Serie = { k: string; sortant: number; renvoi: number; interne: number; entrantCCD: number };
type Stats = {
  from: string; to: string; jours: number; granularite: string;
  categories: Record<string, number>;
  serie: Serie[];
  sortant: Record<string, number>;
  renvoi: Record<string, number>;
  interne: Record<string, number>;
  parCCD: { pilote: string; nom: string; estCCD: boolean; recus: number; pris: number; nonPris: number; dureeMoy: number }[];
  topPostes: { poste: string; n: number; dureeTot: number; coutTTC: number }[];
  note: string;
};
type Appel = {
  TicketId: number; StartDateTime: string; CallType: number; CallingNumber: string | null; CalledNumber: string | null;
  InitialDialledNumber: string | null; ActingExtensionNumber: string | null; Duration: number; WaitingDuration: number;
  coutTTC: number | null; sens: string; nonPris: boolean;
};
type Recherche = { q: string; resume: Record<string, number>; appels: Appel[]; note: string };

const SENS_LABEL: Record<string, string> = { sortant: 'Sortant', entrant_ccd: 'Entrant CCD', interne: 'Interne', renvoi: 'Renvoi', autre: 'Autre' };
const SENS_COLOR: Record<string, string> = { sortant: COLORS.sortant, entrant_ccd: COLORS.ccd, interne: COLORS.interne, renvoi: COLORS.renvoi, autre: '#9ca3af' };

export default function StatsTelephonie() {
  const { token } = useAuth();
  const [from, setFrom] = useState(yesterday());
  const [to, setTo] = useState(yesterday());
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showCfg, setShowCfg] = useState(false);

  const [q, setQ] = useState('');
  const [reche, setReche] = useState<Recherche | null>(null);
  const [recLoading, setRecLoading] = useState(false);
  const [recError, setRecError] = useState('');

  const H = { Authorization: `Bearer ${token}` };

  const loadStats = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await fetch(`/api/telephonie/stats?from=${from}&to=${to}`, { headers: H });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
      setStats(d);
    } catch (e) { setError((e as Error).message); setStats(null); }
    finally { setLoading(false); }
  }, [from, to, token]);

  useEffect(() => { loadStats(); }, [loadStats]);

  const search = async () => {
    const num = q.replace(/[^0-9+]/g, '');
    if (num.length < 3) { setRecError('Numéro trop court (au moins 3 chiffres).'); return; }
    setRecLoading(true); setRecError('');
    try {
      const r = await fetch(`/api/telephonie/numero?q=${encodeURIComponent(num)}&from=${from}&to=${to}`, { headers: H });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
      setReche(d);
    } catch (e) { setRecError((e as Error).message); setReche(null); }
    finally { setRecLoading(false); }
  };

  const c = stats?.categories || {};
  const s = stats?.sortant || {};
  const rv = stats?.renvoi || {};
  const it = stats?.interne || {};

  return (
    <div>
      <Header />
      <div style={S.page}>
      <div style={S.header}>
        <div>
          <h1 style={S.h1}>📞 Statistiques téléphonie</h1>
          <div style={S.sub}>Ville d'Ivry — source&nbsp;: taxation OmniVista 8770 (données J‑1)</div>
        </div>
        <div style={S.controls}>
          <label style={S.lbl}>Du <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} style={S.input} /></label>
          <label style={S.lbl}>au <input type="date" value={to} min={from} max={yesterday()} onChange={(e) => setTo(e.target.value)} style={S.input} /></label>
          <button onClick={loadStats} style={S.btn}>Actualiser</button>
          <button onClick={() => setShowCfg(true)} style={S.ghostBtn} title="Connexion à la taxation OmniVista 8770">⚙ Paramétrage</button>
        </div>
      </div>

      {loading && <div style={S.muted}>Chargement…</div>}
      {error && <div style={S.err}>Erreur : {error}
        {/non configur|connexion|ECONNREFUSED|Access denied|timeout/i.test(error) && <button onClick={() => setShowCfg(true)} style={{ ...S.btn, marginLeft: 10 }}>Paramétrer la connexion</button>}
      </div>}
      {showCfg && <StatsTelephonieConfig token={token} onClose={() => setShowCfg(false)} onSaved={loadStats} />}

      {stats && !loading && (
        <>
          <div style={S.cards}>
            <Card label="Total appels" value={nf(c.total)} hint={`${stats.jours} jour(s)`} />
            <Card label="Sortant" value={nf(c.sortant)} color={COLORS.sortant} />
            <Card label="Renvois externes" value={nf(c.renvoi)} hint="souvent vers mobile" color={COLORS.renvoi} />
            <Card label="Interne" value={nf(c.interne)} color={COLORS.interne} />
            <Card label="Entrant CCD" value={nf(c.entrantCCD)} hint="centre de contact" color={COLORS.ccd} />
          </div>

          <div style={S.panel}>
            <h2 style={S.h2}>Répartition par {stats.granularite}</h2>
            <div style={S.legend}>
              <Leg c={COLORS.sortant} t="Sortant" /><Leg c={COLORS.renvoi} t="Renvois externes" />
              <Leg c={COLORS.interne} t="Interne" /><Leg c={COLORS.ccd} t="Entrant CCD" />
            </div>
            <Chart serie={stats.serie} granularite={stats.granularite} />
          </div>

          <div style={S.grid2}>
            <div style={S.panel}>
              <h2 style={S.h2}>Appels sortants — détail</h2>
              <Rows rows={[
                ['Total', nf(s.total)],
                ['Répondus / sans réponse', `${nf(s.repondus)} / ${nf(s.sansReponse)} (${pct(s.repondus, s.total)} aboutis)`],
                ['Vers mobile', nf(s.mobile)],
                ['Vers fixe national', nf(s.fixe)],
                ['Numéros spéciaux (08…)', nf(s.special)],
                ['International', nf(s.international)],
                ['Internes / courts', nf(s.interneCourt)],
                ['Durée moyenne (répondus)', dur(s.dureeMoy)],
                ['Durée cumulée', dur(s.dureeTot)],
                ['Coût TTC / HT', `${eur(s.coutTTC)} / ${eur(s.coutHT)}`],
              ]} />
            </div>
            <div style={S.panel}>
              <h2 style={S.h2}>Renvois vers l'externe</h2>
              <Rows rows={[
                ['Total', nf(rv.total)],
                ['Vers mobile', `${nf(rv.versMobile)} (${pct(rv.versMobile, rv.total)})`],
                ['Aboutis (décrochés)', `${nf(rv.aboutis)} (${pct(rv.aboutis, rv.total)})`],
                ['Durée cumulée', dur(rv.dureeTot)],
                ['Coût', 'non facturé par la taxation'],
              ]} />
            </div>
          </div>

          <div style={S.grid2}>
            <div style={S.panel}>
              <h2 style={S.h2}>Entrants par centre de contact (CCD)</h2>
              <table style={S.table}>
                <thead><tr><th style={S.th}>CCD / pilote</th><th style={S.thR}>Reçus</th><th style={S.thR}>Pris</th><th style={S.thR}>Non pris</th><th style={S.thR}>Durée moy.</th></tr></thead>
                <tbody>
                  {stats.parCCD.length === 0 && <tr><td colSpan={5} style={S.muted}>Aucun</td></tr>}
                  {stats.parCCD.map((r) => (
                    <tr key={r.pilote || 'null'}>
                      <td style={S.td}>{r.estCCD ? <strong>{r.nom}</strong> : r.nom} {r.pilote && <span style={S.dim}>({r.pilote})</span>}</td>
                      <td style={S.tdR}>{nf(r.recus)}</td>
                      <td style={S.tdR}>{nf(r.pris)}</td>
                      <td style={{ ...S.tdR, color: r.nonPris ? '#dc2626' : undefined }}>{nf(r.nonPris)}</td>
                      <td style={S.tdR}>{dur(r.dureeMoy)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={S.panel}>
              <h2 style={S.h2}>Top 15 postes émetteurs (sortant + renvois)</h2>
              <table style={S.table}>
                <thead><tr><th style={S.th}>Poste</th><th style={S.thR}>Appels</th><th style={S.thR}>Durée</th><th style={S.thR}>Coût TTC</th></tr></thead>
                <tbody>
                  {stats.topPostes.map((p) => (
                    <tr key={p.poste}><td style={S.td}>{p.poste}</td><td style={S.tdR}>{nf(p.n)}</td><td style={S.tdR}>{dur(p.dureeTot)}</td><td style={S.tdR}>{eur(p.coutTTC)}</td></tr>
                  ))}
                </tbody>
              </table>
              <Rows rows={[
                ['Appels internes', `${nf(it.total)} (répondus ${nf(it.repondus)} / sans réponse ${nf(it.sansReponse)})`],
              ]} />
            </div>
          </div>

          {/* ------- Recherche d'un numéro ------- */}
          <div style={S.panel}>
            <h2 style={S.h2}>Rechercher un numéro</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()}
                placeholder="ex. 0611695897, 2999, 6529…" style={{ ...S.input, minWidth: 240 }} />
              <button onClick={search} style={S.btn}>Rechercher</button>
              <span style={S.dim}>sur la plage sélectionnée</span>
            </div>
            {recError && <div style={S.err}>{recError}</div>}
            {recLoading && <div style={S.muted}>Recherche…</div>}
            {reche && !recLoading && (
              <div style={{ marginTop: 14 }}>
                <div style={{ ...S.legend, gap: 18 }}>
                  <b>{nf(reche.resume.total)} appel(s)</b>
                  <span>Sortant : {nf(reche.resume.sortant)}</span>
                  <span>Entrant CCD : {nf(reche.resume.entrantCCD)}</span>
                  <span>Interne : {nf(reche.resume.interne)}</span>
                  <span>Renvoi : {nf(reche.resume.renvoi)}</span>
                  <span style={{ color: '#dc2626' }}>Non pris : {nf(reche.resume.nonPris)}</span>
                </div>
                <div style={S.note}>ℹ️ {reche.note}</div>
                <div style={{ maxHeight: 420, overflow: 'auto', marginTop: 10 }}>
                  <table style={S.table}>
                    <thead><tr>
                      <th style={S.th}>Date</th><th style={S.th}>Sens</th><th style={S.th}>Appelant</th><th style={S.th}>Appelé</th>
                      <th style={S.th}>Composé</th><th style={S.th}>Poste</th><th style={S.thR}>Durée</th><th style={S.th}>État</th>
                    </tr></thead>
                    <tbody>
                      {reche.appels.length === 0 && <tr><td colSpan={8} style={S.muted}>Aucun appel sur cette plage.</td></tr>}
                      {reche.appels.map((a) => (
                        <tr key={a.TicketId}>
                          <td style={S.td}>{new Date(a.StartDateTime).toLocaleString('fr-FR')}</td>
                          <td style={S.td}><span style={{ ...S.badge, background: SENS_COLOR[a.sens] }}>{SENS_LABEL[a.sens] || a.sens}</span></td>
                          <td style={S.td}>{a.CallingNumber || <span style={S.dim}>—</span>}</td>
                          <td style={S.td}>{a.CalledNumber || <span style={S.dim}>—</span>}</td>
                          <td style={S.td}>{a.InitialDialledNumber || <span style={S.dim}>—</span>}</td>
                          <td style={S.td}>{a.ActingExtensionNumber || <span style={S.dim}>—</span>}</td>
                          <td style={S.tdR}>{dur(a.Duration)}</td>
                          <td style={S.td}>{a.nonPris ? <span style={{ color: '#dc2626' }}>Non pris</span> : 'Pris'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          <div style={S.note}>⚠️ {stats.note}</div>
        </>
      )}
      </div>
    </div>
  );
}

function Card({ label, value, hint, color }: { label: string; value: string; hint?: string; color?: string }) {
  return (
    <div style={S.card}>
      <div style={S.cardLbl}>{color && <span style={{ ...S.dot, background: color }} />}{label}</div>
      <div style={S.cardVal}>{value}</div>
      {hint && <div style={S.dim}>{hint}</div>}
    </div>
  );
}
function Leg({ c, t }: { c: string; t: string }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ ...S.dot, background: c }} />{t}</span>;
}
function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <div>
      {rows.map(([k, v], i) => (
        <div key={i} style={S.row}><span style={S.dim}>{k}</span><span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{v}</span></div>
      ))}
    </div>
  );
}

function Chart({ serie, granularite }: { serie: Serie[]; granularite: string }) {
  const keys = granularite === 'heure'
    ? Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'))
    : serie.map((x) => x.k);
  const byK = new Map(serie.map((x) => [x.k, x]));
  const data = keys.map((k) => {
    const r = byK.get(k) || ({} as Serie);
    return { k, sortant: +r.sortant || 0, renvoi: +r.renvoi || 0, interne: +r.interne || 0, ccd: +r.entrantCCD || 0 };
  });
  const max = Math.max(1, ...data.map((d) => d.sortant + d.renvoi + d.interne + d.ccd));
  const W = 1100, Ht = 260, padL = 36, padB = 24, padT = 8;
  const bw = (W - padL) / data.length, gap = Math.min(bw * 0.25, 6);
  const y = (v: number) => padT + (Ht - padT - padB) * (1 - v / max);
  const cols: [keyof typeof COLORS, string][] = [['sortant', COLORS.sortant], ['renvoi', COLORS.renvoi], ['interne', COLORS.interne], ['ccd', COLORS.ccd]];
  const everyLabel = granularite === 'heure' ? 2 : Math.ceil(data.length / 16);
  return (
    <svg viewBox={`0 0 ${W} ${Ht}`} style={{ width: '100%', height: 'auto' }} role="img">
      {[0, 1, 2, 3].map((i) => {
        const v = Math.round((max * i) / 3), yy = y(v);
        return <g key={i}><line x1={padL} y1={yy} x2={W} y2={yy} stroke="#e5e7eb" /><text x={padL - 6} y={yy + 3} textAnchor="end" fontSize="10" fill="#9ca3af">{v}</text></g>;
      })}
      {data.map((d, i) => {
        const x = padL + i * bw + gap / 2, w = bw - gap;
        let acc = 0;
        return (
          <g key={d.k}>
            {cols.map(([key, col]) => {
              const val = (d as unknown as Record<string, number>)[key as string];
              if (!val) return null;
              const hgt = (Ht - padT - padB) * val / max, yy = y(acc + val);
              acc += val;
              return <rect key={key} x={x} y={yy} width={w} height={hgt} fill={col}><title>{`${d.k} — ${key}: ${val}`}</title></rect>;
            })}
            {i % everyLabel === 0 && <text x={x + w / 2} y={Ht - 8} textAnchor="middle" fontSize="9" fill="#9ca3af">{granularite === 'heure' ? `${d.k}h` : d.k.slice(5)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

const S: Record<string, CSSProperties> = {
  page: { padding: '20px 26px 50px', maxWidth: 1240, margin: '0 auto', color: '#1f2937', fontSize: 14 },
  header: { display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', marginBottom: 18 },
  h1: { fontSize: 20, margin: 0, fontWeight: 650 },
  sub: { color: '#6b7280', fontSize: 12.5, marginTop: 3 },
  controls: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  lbl: { fontSize: 12.5, color: '#6b7280', display: 'inline-flex', alignItems: 'center', gap: 6 },
  input: { border: '1px solid #d1d5db', borderRadius: 8, padding: '7px 10px', fontSize: 13 },
  btn: { background: '#2563eb', color: '#fff', border: 0, borderRadius: 8, padding: '8px 14px', fontSize: 13, cursor: 'pointer' },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 13, marginBottom: 20 },
  card: { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, padding: '14px 16px', boxShadow: '0 1px 2px rgba(0,0,0,.04)' },
  cardLbl: { color: '#6b7280', fontSize: 11.5, textTransform: 'uppercase', letterSpacing: .4, display: 'flex', alignItems: 'center', gap: 7 },
  cardVal: { fontSize: 27, fontWeight: 700, marginTop: 5 },
  dot: { width: 10, height: 10, borderRadius: 3, display: 'inline-block' },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, alignItems: 'start' },
  panel: { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, padding: '16px 18px', marginBottom: 16, boxShadow: '0 1px 2px rgba(0,0,0,.04)' },
  h2: { fontSize: 14, margin: '0 0 12px', fontWeight: 600 },
  legend: { display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12.5, color: '#6b7280', marginBottom: 10 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'left', padding: '7px 8px', borderBottom: '1px solid #e5e7eb', color: '#6b7280', fontWeight: 500, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: .3 },
  thR: { textAlign: 'right', padding: '7px 8px', borderBottom: '1px solid #e5e7eb', color: '#6b7280', fontWeight: 500, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: .3 },
  td: { textAlign: 'left', padding: '7px 8px', borderBottom: '1px solid #f1f3f5' },
  tdR: { textAlign: 'right', padding: '7px 8px', borderBottom: '1px solid #f1f3f5', fontVariantNumeric: 'tabular-nums' },
  row: { display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f4' },
  dim: { color: '#9ca3af', fontSize: 12.5 },
  muted: { color: '#6b7280', padding: '8px 0' },
  err: { color: '#dc2626', padding: '8px 0' },
  ghostBtn: { background: '#fff', color: '#334155', border: '1px solid #cbd5e1', borderRadius: 8, padding: '7px 12px', fontSize: 13, cursor: 'pointer' },
  badge: { color: '#fff', borderRadius: 6, padding: '2px 7px', fontSize: 11.5, whiteSpace: 'nowrap' },
  note: { color: '#6b7280', fontSize: 12.5, background: '#fff8ec', border: '1px solid #fde8c4', borderLeft: '3px solid #f59e0b', borderRadius: 8, padding: '11px 14px', marginTop: 10 },
};
