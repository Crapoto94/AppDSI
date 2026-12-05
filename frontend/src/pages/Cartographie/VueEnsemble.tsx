import { useEffect, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, BadgeCheck, CheckCircle2, ServerCrash, UserX } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, PieChart, Pie, Cell } from 'recharts';
import { useCarto, card, linkBtn, fmtDate, fmtDateTime, pill, TypeIcon } from './shared';

const PALETTE = ['#6d28d9', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#64748b', '#db2777', '#14b8a6'];

export default function VueEnsemble() {
  const { token, openObject, meta, typeOf } = useCarto();
  const [s, setS] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!token) return;
    axios.get('/api/carto/stats', { headers: { Authorization: `Bearer ${token}` } }).then((r) => setS(r.data)).catch((e) => setError(e.response?.data?.message || 'Erreur'));
  }, [token]);
  if (error) return <div style={{ color: '#991b1b' }}>{error}</div>;
  if (!s) return <div style={{ color: '#94a3b8' }}>Calcul des indicateurs…</div>;

  const c = s.counts || {};
  const kpis = [
    { label: 'Applications', value: s.apps_total, color: '#6d28d9' },
    { label: 'Complétude moyenne des fiches', value: `${s.completeness_avg} %`, color: s.completeness_avg >= 70 ? '#16a34a' : s.completeness_avg >= 40 ? '#854d0e' : '#991b1b' },
    { label: 'Flux applicatifs', value: s.flows, color: '#0ea5e9' },
    { label: 'Bases de données', value: c.database || 0, color: '#db2777' },
    { label: 'Serveurs logiques', value: s.servers_total, color: '#10b981' },
    { label: 'Applications critiques (DICT 4)', value: s.apps_critical, color: '#991b1b' },
    { label: 'Sans chef de projet', value: s.apps_no_cdp, color: '#c2410c' },
    { label: 'DICT non évalué', value: s.apps_no_dict, color: '#c2410c' },
    { label: 'Absentes de MagApp', value: s.apps_not_in_magapp, color: '#64748b' },
    { label: 'Serveurs à OS obsolète', value: s.servers_obsolete.length, color: '#991b1b' },
  ];
  const blocks = Object.entries(s.by_block as Record<string, number>).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
  const hostings = Object.entries(s.by_hosting as Record<string, number>).map(([name, value]) => ({ name, value }));
  const layerCounts = meta.layers.map((l) => ({ ...l, types: meta.types.filter((t) => t.layer === l.key).map((t) => ({ t, n: c[t.key] || 0 })) }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        {kpis.map((k) => (
          <div key={k.label} style={{ ...card, padding: '10px 14px', borderLeft: `4px solid ${k.color}` }}>
            <div style={{ fontSize: 22, fontWeight: 800, color: k.color }}>{k.value}</div>
            <div style={{ fontSize: 11.5, color: '#64748b' }}>{k.label}</div>
          </div>
        ))}
      </div>

      {/* Les 5 couches de la cartographie */}
      <div style={{ ...card, padding: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Les couches de la cartographie</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}>
          {layerCounts.map((l) => (
            <div key={l.key} style={{ borderRadius: 10, border: `1px solid ${l.color}40`, background: `${l.color}0d`, padding: 10 }}>
              <div style={{ fontWeight: 800, color: l.color, fontSize: 13, marginBottom: 6 }}>{l.label}</div>
              {l.types.map(({ t, n }) => (
                <div key={t.key} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: '#334155', padding: '2px 0' }}>
                  <TypeIcon name={t.icon} color={t.color} size={13} /><span style={{ flex: 1 }}>{t.plural}</span><strong>{n}</strong>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr)', gap: 14 }}>
        <div style={{ ...card, padding: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Applications par bloc fonctionnel</div>
          <div style={{ height: Math.max(220, blocks.length * 22) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={blocks} layout="vertical" margin={{ left: 20, right: 20, top: 10 }}>
                <XAxis type="number" hide /><YAxis type="category" dataKey="name" width={170} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip /><Bar dataKey="n" name="Applications" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div style={{ ...card, padding: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Mode d'hébergement</div>
          <div style={{ height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={hostings} dataKey="value" nameKey="name" innerRadius={50} outerRadius={85} label={(e: any) => `${e.name} (${e.value})`} labelLine={false} fontSize={11}>
                  {hostings.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
        <div style={{ ...card, padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 14, marginBottom: 8 }}><UserX size={16} color="#c2410c" /> Fiches à compléter en priorité (&lt; 50 %)</div>
          <div style={{ maxHeight: 320, overflowY: 'auto' }}>
            {s.apps_low.length === 0 && <div style={{ color: '#16a34a', fontSize: 13 }}><CheckCircle2 size={14} /> Toutes les fiches sont complètes à plus de 50 %.</div>}
            {s.apps_low.map((a: any) => (
              <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', borderBottom: '1px solid #f1f5f9', fontSize: 12.5 }}>
                <button type="button" style={{ ...linkBtn, flex: 1 }} onClick={() => openObject(a.id)}>{a.name}</button>
                <span style={{ color: '#94a3b8', fontSize: 11 }}>{a.cdp || 'sans CdP'}</span>
                <div style={{ width: 70, height: 6, background: '#f1f5f9', borderRadius: 3 }}><div style={{ width: `${a.completeness}%`, height: 6, borderRadius: 3, background: a.completeness < 25 ? '#ef4444' : '#f59e0b' }} /></div>
                <span style={{ width: 32, textAlign: 'right', fontWeight: 700 }}>{a.completeness}%</span>
              </div>
            ))}
          </div>
        </div>
        <div style={{ ...card, padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 14, marginBottom: 8 }}><ServerCrash size={16} color="#991b1b" /> Alertes techniques</div>
          {s.certs_expiring.map((x: any) => (
            <div key={'c' + x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, padding: '3px 0' }}>
              <BadgeCheck size={14} color={x.expired ? '#991b1b' : '#854d0e'} />
              <button type="button" style={{ ...linkBtn, flex: 1 }} onClick={() => openObject(x.id)}>{x.name}</button>
              <span style={pill(x.expired ? '#991b1b' : '#854d0e', x.expired ? '#fee2e2' : '#fef9c3')}>{x.expired ? 'expiré' : 'expire'} le {fmtDate(x.fin)}</span>
            </div>
          ))}
          <div style={{ fontSize: 12, color: '#64748b', margin: '8px 0 4px' }}>Systèmes d'exploitation hors support ({s.servers_obsolete.length})</div>
          <div style={{ maxHeight: 250, overflowY: 'auto' }}>
            {s.servers_obsolete.map((x: any) => (
              <div key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, padding: '2px 0' }}>
                <AlertTriangle size={13} color="#c2410c" />
                <button type="button" style={{ ...linkBtn, flex: 1 }} onClick={() => openObject(x.id)}>{x.name}</button>
                <span style={{ fontSize: 11, color: '#64748b' }}>{x.os}</span>
              </div>
            ))}
          </div>
        </div>
        <div style={{ ...card, padding: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>Dernières mises à jour</div>
          {s.recent.length === 0 && <div style={{ color: '#94a3b8', fontSize: 12.5 }}>Aucune modification depuis l'import{s.last_import ? ` du ${fmtDateTime(s.last_import.at)}` : ''}.</div>}
          {s.recent.map((j: any) => (
            <div key={j.id} style={{ fontSize: 12, padding: '4px 0', borderBottom: '1px solid #f1f5f9' }}>
              <span style={{ color: '#94a3b8' }}>{fmtDateTime(j.at)} · {j.username}</span><br />
              {j.object_id && <><TypeIcon name={typeOf(j.object_type)?.icon} size={11} color={typeOf(j.object_type)?.color} /> <button type="button" style={linkBtn} onClick={() => openObject(j.object_id)}>{j.object_name}</button> — </>}
              {j.message}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
