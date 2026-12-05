import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Plus, RefreshCw } from 'lucide-react';
import { useCarto, btn, card, input, pill } from './shared';
import { HostRow, ilYa, oublierStatuts, statutLabel, statutPill } from './OngletStudioIrs';
import type { IrsHost } from './OngletStudioIrs';
import { LegendeIrs } from './irsRendu';

// Cohérence entre les serveurs de la cartographie (repris de Mercator) et les hôtes supervisés par Studio IRS.
type Serveur = { id: number; type: string; name: string; os: string | null; environment: string | null; nb_heberges: number; mode: string; host: IrsHost | null };
type Rapport = {
  os_maj: number; total_hotes: number; can_edit: boolean;
  rattaches: (Serveur & { os_ecart: boolean })[];
  sans_agent: Serveur[];
  sans_hote: (Serveur & { agent_attendu: boolean; propositions: IrsHost[] })[];
  hotes_sans_fiche: (IrsHost & { propositions: { id: number; name: string; type: string }[] })[];
};
type Onglet = 'sans_hote' | 'hotes_sans_fiche' | 'rattaches' | 'sans_agent';

const th: React.CSSProperties = { textAlign: 'left', padding: '7px 10px', fontSize: 11, textTransform: 'uppercase', color: '#64748b', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '7px 10px', borderBottom: '1px solid #f1f5f9', fontSize: 13, verticalAlign: 'top' };

export default function VueStudioIrs() {
  const { token, openObject, reload } = useCarto();
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const [r, setR] = useState<Rapport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [onglet, setOnglet] = useState<Onglet>('sans_hote');
  const [tenant, setTenant] = useState('');
  const [qs, setQs] = useState('');

  const load = () => {
    setLoading(true);
    oublierStatuts(); // les badges « Vu / Absent » des autres vues se relisent après une action ici
    axios.get('/api/carto/irs/coherence', auth).then((x) => { setR(x.data); setError(''); if (x.data.os_maj) reload(); })
      .catch((e) => setError(e.response?.data?.message || 'Studio IRS indisponible')).finally(() => setLoading(false));
  };
  useEffect(load, [auth]); // eslint-disable-line react-hooks/exhaustive-deps

  const lier = async (objectId: number, hostId: string) => {
    try { await axios.put(`/api/carto/objects/${objectId}/irs`, { host_id: hostId }, auth); load(); reload(); }
    catch (e: any) { alert(e.response?.data?.message || 'Rattachement impossible'); }
  };
  const sansAgent = async (objectId: number) => {
    try { await axios.put(`/api/carto/objects/${objectId}/irs`, { sans_agent: true }, auth); load(); }
    catch (e: any) { alert(e.response?.data?.message || 'Modification impossible'); }
  };
  const creer = async (h: IrsHost) => {
    if (!window.confirm(`Créer le serveur logique « ${h.hostname} » dans la cartographie, rattaché à son hôte Studio IRS ?`)) return;
    try { const x = await axios.post('/api/carto/irs/create', { host_id: h.id }, auth); load(); reload(); openObject(x.data.id); }
    catch (e: any) { alert(e.response?.data?.message || 'Création impossible'); }
  };

  if (error) return <div style={{ ...card, padding: 14, color: '#991b1b' }}>{error}</div>;
  if (!r) return <div style={{ padding: 20, color: '#94a3b8' }}>Interrogation de Studio IRS…</div>;

  const sansHoteAttendu = r.sans_hote.filter((s) => s.agent_attendu);
  // « Sans agent » : indiqués à la main + hyperviseurs / appliances qui ne peuvent pas porter l'agent
  const sansAgentListe: Serveur[] = [...r.sans_agent, ...r.sans_hote.filter((s) => !s.agent_attendu)];
  const onglets: [Onglet, string, number, string][] = [
    ['sans_hote', 'Absents de Studio IRS', sansHoteAttendu.length, 'Serveurs de la cartographie qu\'aucun hôte Studio IRS ne porte alors qu\'un agent est attendu : décommissionnés, renommés ou agent non installé.'],
    ['hotes_sans_fiche', 'Hôtes sans fiche carto', r.hotes_sans_fiche.length, 'Serveurs supervisés par Studio IRS absents de la cartographie.'],
    ['rattaches', 'Vus dans Studio IRS', r.rattaches.length, 'Serveurs de la cartographie rattachés à leur hôte Studio IRS.'],
    ['sans_agent', 'Sans agent', sansAgentListe.length, 'Serveurs qui ne portent pas d\'agent Studio IRS : indiqués à la main, ou hyperviseurs, VM système VMware et appliances.'],
  ];
  const courant = onglets.find((x) => x[0] === onglet)!;
  const q = qs.trim().toLowerCase();
  const filtre = (txt: string, t?: string | null) => (!q || txt.toLowerCase().includes(q)) && (!tenant || (t || '(sans tenant)') === tenant);
  const tenants = [...new Set(r.hotes_sans_fiche.map((h) => h.tenant_name || '(sans tenant)').concat(r.rattaches.map((s) => s.host?.tenant_name || '(sans tenant)')))].sort();
  const horsLigne = r.rattaches.filter((s) => s.host?.status !== 'online').length;
  const nbSansAgent = sansAgentListe.length;
  const total = r.rattaches.length + r.sans_hote.length + r.sans_agent.length;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <LegendeIrs />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {([
          ['Vus dans Studio IRS', r.rattaches.length, `${total ? Math.round((100 * r.rattaches.length) / total) : 0} % des ${total} serveurs carto · ${horsLigne} hors ligne`, '#166534', '#dcfce7', 'rattaches'],
          ['Absents de Studio IRS', sansHoteAttendu.length, 'serveurs carto où un agent est attendu', '#991b1b', '#fee2e2', 'sans_hote'],
          ['Sans agent', nbSansAgent, 'hyperviseurs, appliances…', '#475569', '#f1f5f9', 'sans_agent'],
          ['Hôtes sans fiche carto', r.hotes_sans_fiche.length, `serveurs Studio IRS (sur ${r.total_hotes} hôtes)`, '#92400e', '#fef3c7', 'hotes_sans_fiche'],
        ] as [string, number, string, string, string, Onglet][]).map(([l, v, sub, c, bg, k]) => (
          <button key={l} type="button" onClick={() => setOnglet(k)}
            style={{ ...card, padding: '10px 16px', minWidth: 190, textAlign: 'left', cursor: 'pointer', background: onglet === k ? bg : '#fff', borderLeft: `4px solid ${c}`, font: 'inherit' }}>
            <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 600 }}>{l}</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: c }}>{v}</div>
            <div style={{ fontSize: 11, color: '#94a3b8' }}>{sub}</div>
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <button type="button" style={{ ...btn(), alignSelf: 'center' }} onClick={load} disabled={loading}><RefreshCw size={13} /> Actualiser</button>
      </div>
      {r.os_maj > 0 && <div style={{ ...card, padding: 10, background: '#f0fdf4', color: '#166534', fontSize: 13 }}>{r.os_maj} système(s) d'exploitation mis à jour depuis Studio IRS (journal des fiches).</div>}

      <div style={card}>
        <nav style={{ display: 'flex', gap: 16, padding: '0 14px', borderBottom: '1px solid #e2e8f0', overflowX: 'auto' }}>
          {onglets.map(([k, l, n]) => (
            <button key={k} type="button" onClick={() => setOnglet(k)}
              style={{ border: 'none', background: 'none', padding: '10px 0', cursor: 'pointer', fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', color: onglet === k ? '#6d28d9' : '#64748b', borderBottom: `3px solid ${onglet === k ? '#6d28d9' : 'transparent'}` }}>
              {l} <span style={{ fontSize: 11, color: '#94a3b8' }}>{n}</span>
            </button>
          ))}
        </nav>
        <div style={{ padding: 14 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
            <span style={{ fontSize: 12.5, color: '#64748b', flex: 1 }}>{courant[3]}</span>
            {(onglet === 'hotes_sans_fiche' || onglet === 'rattaches') && (
              <select value={tenant} onChange={(e) => setTenant(e.target.value)} style={input}>
                <option value="">Tous les tenants</option>
                {tenants.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            )}
            <input type="search" value={qs} onChange={(e) => setQs(e.target.value)} placeholder="Filtrer…" style={{ ...input, width: 220 }} />
          </div>

          {onglet === 'sans_hote' && (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Serveur carto</th><th style={th}>Système (carto)</th><th style={th}>Héberge</th><th style={th}>Hôtes Studio IRS au nom proche</th>{r.can_edit && <th style={th} />}</tr></thead>
              <tbody>
                {sansHoteAttendu.filter((s) => filtre(`${s.name} ${s.os || ''}`)).map((s) => (
                  <tr key={s.id}>
                    <td style={td}><a href="#" onClick={(e) => { e.preventDefault(); openObject(s.id); }} style={{ fontWeight: 700, color: '#0f172a' }}>{s.name}</a>
                      {s.type === 'physical_server' && <span style={{ ...pill('#334155', '#f1f5f9'), marginLeft: 6 }}>physique</span>}
                      {!s.agent_attendu && <span style={{ ...pill('#475569', '#f1f5f9'), marginLeft: 6 }} title="Hyperviseur, VM système VMware ou appliance">pas d'agent attendu</span>}</td>
                    <td style={td}>{s.os || '—'}</td>
                    <td style={td}>{s.nb_heberges ? `${s.nb_heberges} appli/base` : '—'}</td>
                    <td style={td}>{s.propositions.length === 0 ? <span style={{ color: '#94a3b8' }}>—</span>
                      : s.propositions.map((p) => <HostRow key={p.id} h={p} onLink={r.can_edit ? () => lier(s.id, p.id) : undefined} />)}</td>
                    {r.can_edit && <td style={td}><button type="button" style={btn()} title="Ce serveur ne porte pas d'agent Studio IRS" onClick={() => sansAgent(s.id)}>Sans agent</button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {onglet === 'hotes_sans_fiche' && (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Hôte Studio IRS</th><th style={th}>Tenant</th><th style={th}>Système</th><th style={th}>Statut</th><th style={th}>Serveur carto au nom proche</th>{r.can_edit && <th style={th} />}</tr></thead>
              <tbody>
                {r.hotes_sans_fiche.filter((h) => filtre(`${h.hostname} ${h.os}`, h.tenant_name)).map((h) => (
                  <tr key={h.id}>
                    <td style={{ ...td, fontWeight: 700 }}>{h.hostname}</td>
                    <td style={td}>{h.tenant_name || '—'}</td>
                    <td style={td}>{h.os}</td>
                    <td style={td}><span style={statutPill(h.status)}>{statutLabel(h.status)}</span></td>
                    <td style={td}>{h.propositions.length === 0 ? <span style={{ color: '#94a3b8' }}>—</span> : h.propositions.map((p) => (
                      <div key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}>
                        <a href="#" onClick={(e) => { e.preventDefault(); openObject(p.id); }}>{p.name}</a>
                        {r.can_edit && <button type="button" style={btn()} onClick={() => lier(p.id, h.id)}>Rattacher</button>}
                      </div>
                    ))}</td>
                    {r.can_edit && <td style={td}><button type="button" style={btn()} onClick={() => creer(h)}><Plus size={13} /> Créer dans la carto</button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {(onglet === 'rattaches' || onglet === 'sans_agent') && (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Serveur carto</th><th style={th}>Hôte Studio IRS</th><th style={th}>Tenant</th><th style={th}>Statut</th><th style={th}>Système</th><th style={th}>Héberge</th></tr></thead>
              <tbody>
                {(onglet === 'rattaches' ? r.rattaches : sansAgentListe).filter((s) => filtre(`${s.name} ${s.host?.hostname || ''} ${s.os || ''}`, onglet === 'rattaches' ? s.host?.tenant_name : undefined)).map((s) => (
                  <tr key={s.id}>
                    <td style={td}><a href="#" onClick={(e) => { e.preventDefault(); openObject(s.id); }} style={{ fontWeight: 700, color: '#0f172a' }}>{s.name}</a>
                      {s.mode === 'manuel' && <span style={{ ...pill('#475569', '#f1f5f9'), marginLeft: 6 }}>à la main</span>}</td>
                    <td style={td}>{s.host?.hostname || '—'}</td>
                    <td style={td}>{s.host?.tenant_name || '—'}</td>
                    <td style={td}>{s.host ? <><span style={statutPill(s.host.status)}>{statutLabel(s.host.status)}</span> <span style={{ fontSize: 11.5, color: '#64748b' }} title={s.host.last_seen_at ? new Date(s.host.last_seen_at).toLocaleString('fr-FR') : ''}>{ilYa(s.host.last_seen_at)}</span></> : '—'}</td>
                    <td style={td}>{s.os || '—'}{(s as { os_ecart?: boolean }).os_ecart && s.host && <div style={{ fontSize: 11.5, color: '#b45309' }}>Studio IRS : {s.host.os}</div>}</td>
                    <td style={td}>{s.nb_heberges ? `${s.nb_heberges} appli/base` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
