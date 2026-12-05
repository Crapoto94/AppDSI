import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Link2, Link2Off, RotateCcw, ServerOff } from 'lucide-react';
import { useCarto, btn, input, pill } from './shared';
import { IrsBadge, fixerStatut, oublierStatuts, statutDe, useIrsStatuts } from './irsRendu';
import type { IrsStatut } from './irsRendu';

// Onglet « Studio IRS » d'une fiche serveur : hôte supervisé rattaché (par nom ou à la main) et ses alertes en cours.
export type IrsHost = { id: string; hostname: string; fqdn?: string; os: string; status: string; last_seen_at?: string; agent_version?: string; tenant_name?: string | null };
type Data = {
  statut: IrsStatut | null; mode: 'auto' | 'manuel' | 'sans_agent'; host: IrsHost | null; orphelin: boolean; can_edit: boolean;
  alertes: { id: string; severity: string; rule_name: string; message: string; fired_at: string }[];
  propositions: IrsHost[];
  mesure: null | { measured_at: string; cpu_pct: number; ram_used_pct: number; ram_used: number; ram_total: number; swap_used_pct: number; disks: { mount_point: string; total: number; used: number; used_pct: number }[] };
  materiel: null | {
    collected_at: string | null; systeme: string | null; cpu: string | null;
    disques: { model: string; size_bytes: number; kind?: string; status?: string }[];
    cartes_reseau: { name: string; mac: string; speed_bps?: number }[];
    derniere_connexion: { username?: string; last_seen?: string } | null;
  };
};

const go = (o?: number) => (o ? (o >= 1e12 ? `${(o / 1e12).toFixed(1)} To` : `${(o / 1e9).toFixed(o >= 1e10 ? 0 : 1)} Go`) : '—');
/** Jauge de charge : rouge ≥ 90 %, ambre ≥ 75 %. */
function Jauge({ label, pct, detail }: { label: string; pct?: number | null; detail?: string }) {
  const v = typeof pct === 'number' ? pct : null;
  const c = v === null ? '#cbd5e1' : v >= 90 ? '#dc2626' : v >= 75 ? '#f59e0b' : '#16a34a';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, padding: '3px 0' }}>
      <span style={{ width: 110, color: '#64748b' }}>{label}</span>
      <div style={{ flex: 1, height: 8, background: '#f1f5f9', borderRadius: 4 }}><div style={{ width: `${Math.min(100, v || 0)}%`, height: 8, borderRadius: 4, background: c }} /></div>
      <span style={{ width: 44, textAlign: 'right', fontWeight: 700, color: c }}>{v === null ? '—' : `${Math.round(v)} %`}</span>
      <span style={{ width: 150, color: '#64748b' }}>{detail}</span>
    </div>
  );
}

// Rendu « déclaré / vu dans Studio IRS » : module partagé irsRendu.tsx (réexporté ici pour les écrans existants).
export { IrsBadge, ilYa, oublierStatuts, useIrsStatuts } from './irsRendu';
export type { IrsStatut } from './irsRendu';

/** Badge de l'en-tête d'une fiche serveur (cliquable : ouvre l'onglet Studio IRS). */
export function BadgeServeurIrs({ id, type }: { id: number; type: string }) {
  const { token } = useCarto();
  const statuts = useIrsStatuts(token);
  // undefined : chargement ; null : Studio IRS indisponible (jamais « absent » par défaut)
  return <IrsBadge s={statuts ? statutDe(statuts, { id, type }) : undefined} />;
}

export const statutPill = (s?: string) => s === 'online' ? pill('#166534', '#dcfce7') : pill('#991b1b', '#fee2e2');
export const statutLabel = (s?: string) => s === 'online' ? 'en ligne' : s === 'offline' ? 'hors ligne' : s || '—';
const sevPill = (s: string) => s === 'critical' ? pill('#991b1b', '#fee2e2') : s === 'warning' ? pill('#92400e', '#fef3c7') : pill('#1e40af', '#dbeafe');
const date = (v?: string) => (v ? new Date(v).toLocaleString('fr-FR') : '—');

export default function OngletStudioIrs({ o, refresh }: { o: { id: number; name: string }; refresh: () => void }) {
  const { token } = useCarto();
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [qs, setQs] = useState('');
  const [found, setFound] = useState<IrsHost[]>([]);
  const [changer, setChanger] = useState(false);

  const load = () => axios.get(`/api/carto/objects/${o.id}/irs`, auth).then((r) => { setD(r.data); setError(''); if (r.data?.statut) fixerStatut(o.id, r.data.statut); if (r.data?.os_maj) refresh(); }).catch((e) => setError(e.response?.data?.message || 'Studio IRS indisponible'));
  useEffect(() => { setD(null); load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [o.id]);
  useEffect(() => {
    if (qs.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => axios.get('/api/carto/irs/hosts', { ...auth, params: { q: qs } }).then((r) => setFound(r.data)).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [qs, auth]);

  const set = async (body: object) => {
    try { await axios.put(`/api/carto/objects/${o.id}/irs`, body, auth); oublierStatuts(); setQs(''); setChanger(false); await load(); refresh(); }
    catch (e: any) { alert(e.response?.data?.message || 'Rattachement impossible'); }
  };

  if (error) return <div style={{ color: '#991b1b' }}>{error}</div>;
  if (!d) return <div style={{ color: '#94a3b8' }}>Interrogation de Studio IRS…</div>;
  const h = d.host;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ fontSize: 12.5, color: '#64748b' }}>
        Studio IRS fait foi pour le système d'exploitation : celui de la fiche est repris de l'hôte rattaché.
        Le rattachement se fait par nom ; il se corrige ici quand le serveur a été renommé.
      </div>

      {h ? (
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 15 }}>{h.hostname}</strong>
            <span style={statutPill(h.status)}>{statutLabel(h.status)}</span>
            {h.tenant_name && <span style={pill('#0f766e', '#ccfbf1')}>{h.tenant_name}</span>}
            <span style={pill('#475569', '#f1f5f9')}>{d.mode === 'manuel' ? 'rattaché à la main' : 'rattaché par le nom'}</span>
            <span style={{ flex: 1 }} />
            {d.can_edit && d.mode === 'manuel' && <button type="button" style={btn()} onClick={() => set({})}><RotateCcw size={13} /> Rattachement par nom</button>}
            {d.can_edit && <button type="button" style={btn()} onClick={() => setChanger(!changer)}><Link2Off size={13} /> Changer d'hôte</button>}
          </div>
          <table style={{ marginTop: 10, fontSize: 13, borderCollapse: 'collapse' }}>
            <tbody>
              {[['Système', h.os], ['Nom complet', h.fqdn], ['Vu le', date(h.last_seen_at)], ['Agent', h.agent_version]].map(([k, v]) => (
                <tr key={k}><td style={{ color: '#64748b', padding: '3px 14px 3px 0' }}>{k}</td><td>{v || '—'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ border: '1px dashed #cbd5e1', borderRadius: 10, padding: 14, color: '#475569', fontSize: 13 }}>
          {d.mode === 'sans_agent'
            ? <><ServerOff size={14} style={{ verticalAlign: -2 }} /> Serveur indiqué « sans agent Studio IRS » (hyperviseur, appliance…). {d.can_edit && <button type="button" style={{ ...btn(), marginLeft: 8 }} onClick={() => set({})}><RotateCcw size={13} /> Rattachement par nom</button>}</>
            : d.orphelin ? "L'hôte rattaché à la main n'existe plus dans Studio IRS : rattacher un autre hôte."
              : `Aucun hôte Studio IRS ne porte le nom « ${o.name} ». Serveur décommissionné, renommé, ou sans agent ?`}
        </div>
      )}

      {(!h || changer) && d.can_edit && (
        <div style={{ display: 'grid', gap: 8 }}>
          {d.propositions.length > 0 && (
            <div>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>Hôtes au nom proche</div>
              {d.propositions.map((p) => <HostRow key={p.id} h={p} onLink={() => set({ host_id: p.id })} />)}
            </div>
          )}
          <input type="search" value={qs} onChange={(e) => setQs(e.target.value)} placeholder="Rechercher un hôte Studio IRS…" style={{ ...input, width: 320 }} />
          {found.map((p) => <HostRow key={p.id} h={p} onLink={() => set({ host_id: p.id })} />)}
          {d.mode !== 'sans_agent' && <div><button type="button" style={btn()} onClick={() => set({ sans_agent: true })}><ServerOff size={13} /> Pas d'agent attendu sur ce serveur</button></div>}
        </div>
      )}

      {h && d.mesure && (
        <div>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Charge <span style={{ fontWeight: 400, color: '#94a3b8', fontSize: 12 }}>mesurée le {date(d.mesure.measured_at)}</span></div>
          <Jauge label="Processeur" pct={d.mesure.cpu_pct} />
          <Jauge label="RAM" pct={d.mesure.ram_used_pct} detail={`${go(d.mesure.ram_used)} / ${go(d.mesure.ram_total)}`} />
          <Jauge label="Swap" pct={d.mesure.swap_used_pct} />
          {d.mesure.disks.map((x) => <Jauge key={x.mount_point} label={`Disque ${x.mount_point}`} pct={x.used_pct} detail={`${go(x.used)} / ${go(x.total)}`} />)}
        </div>
      )}

      {h && d.materiel && (
        <div>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Matériel <span style={{ fontWeight: 400, color: '#94a3b8', fontSize: 12 }}>inventaire du {date(d.materiel.collected_at || undefined)}</span></div>
          <table style={{ fontSize: 13, borderCollapse: 'collapse' }}>
            <tbody>
              {([
                ['Plateforme', d.materiel.systeme],
                ['Processeur', d.materiel.cpu],
                ['Disques', d.materiel.disques.map((x) => `${go(x.size_bytes)} ${x.kind || ''} (${x.model}${x.status && x.status !== 'OK' ? `, ${x.status}` : ''})`).join(' · ')],
                ['Cartes réseau', d.materiel.cartes_reseau.map((n) => `${n.mac}${n.speed_bps ? ` à ${n.speed_bps >= 1e9 ? `${n.speed_bps / 1e9} Gb/s` : `${n.speed_bps / 1e6} Mb/s`}` : ''}`).join(' · ')],
                ['Dernière connexion', d.materiel.derniere_connexion?.username ? `${d.materiel.derniere_connexion.username} le ${date(d.materiel.derniere_connexion.last_seen)}` : null],
              ] as [string, string | null][]).map(([k, v]) => (
                <tr key={k}><td style={{ color: '#64748b', padding: '3px 14px 3px 0', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{k}</td><td>{v || '—'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {h && (
        <div>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Alertes en cours ({d.alertes.length})</div>
          {d.alertes.length === 0 ? <div style={{ color: '#94a3b8', fontSize: 13 }}>Aucune alerte en cours.</div> : (
            <table style={{ width: '100%', fontSize: 12.5, borderCollapse: 'collapse' }}>
              <tbody>
                {d.alertes.map((a) => (
                  <tr key={a.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '5px 8px 5px 0', whiteSpace: 'nowrap', color: '#64748b' }}>{date(a.fired_at)}</td>
                    <td style={{ padding: '5px 8px' }}><span style={sevPill(a.severity)}>{a.severity}</span></td>
                    <td style={{ padding: '5px 8px', fontWeight: 600 }}>{a.rule_name}</td>
                    <td style={{ padding: '5px 0', color: '#475569', maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.message}>{a.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

export function HostRow({ h, onLink, label = 'Rattacher' }: { h: IrsHost; onLink?: () => void; label?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderTop: '1px solid #f1f5f9', fontSize: 13 }}>
      <strong>{h.hostname}</strong>
      <span style={statutPill(h.status)}>{statutLabel(h.status)}</span>
      {h.tenant_name && <span style={pill('#0f766e', '#ccfbf1')}>{h.tenant_name}</span>}
      <span style={{ color: '#64748b', flex: 1 }}>{h.os}</span>
      {onLink && <button type="button" style={btn()} onClick={onLink}><Link2 size={13} /> {label}</button>}
    </div>
  );
}
