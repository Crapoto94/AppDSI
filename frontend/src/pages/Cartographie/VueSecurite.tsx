import { useMemo, useState } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import { useCarto, card, input, btn, td, th, ObjLink, LevelBadge, maxDict, fmtMinutes, hosting, downloadCsv, LEVEL_COLORS, LEVEL_FG, LEVEL_LABELS, fmtDate, pill } from './shared';
import type { Obj } from './shared';

const OBSOLETE_OS = /(2003|2008|2012|windows 7|xp|centos ?[4-7]|debian ?[5-9]\b|ubuntu ?(1[0-6])\.)/i;
const CRITERIA = [['c', 'Confidentialité'], ['i', 'Intégrité'], ['a', 'Disponibilité'], ['t', 'Traçabilité']] as const;

export default function VueSecurite() {
  const { graph } = useCarto();
  const [block, setBlock] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'crit' | 'name'>('crit');
  const apps = graph.of('application').filter((a) => (!block || graph.blockOf(a.id)?.id === Number(block)) && (!q || a.name.toLowerCase().includes(q.toLowerCase())));
  const sorted = [...apps].sort((a, b) => (sort === 'crit' ? maxDict(b.attrs) - maxDict(a.attrs) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name)));

  // Synthèse : nombre d'applications par niveau et par critère
  const summary = CRITERIA.map(([k, label]) => ({ label, counts: [0, 1, 2, 3, 4].map((v) => apps.filter((a) => (Number(a.attrs['security_need_' + k]) || 0) === v).length) }));

  // Points d'attention calculés à partir des liens
  const alerts = useMemo(() => {
    const out: { app: Obj; msg: string; level: 'high' | 'mid' }[] = [];
    for (const a of graph.of('application')) {
      const d = Number(a.attrs.security_need_a) || 0; const crit = maxDict(a.attrs);
      const servers = graph.targets(a.id, 'heberge_sur');
      const obs = servers.filter((s) => OBSOLETE_OS.test(s.attrs.operating_system || ''));
      if (obs.length && crit >= 3) out.push({ app: a, level: 'high', msg: `Criticité ${LEVEL_LABELS[crit].toLowerCase()} hébergée sur un système hors support (${obs.map((s) => s.name).join(', ')})` });
      if (d >= 3 && !a.attrs.rto) out.push({ app: a, level: 'mid', msg: 'Disponibilité forte mais RTO non défini' });
      if (crit >= 3 && !a.attrs.backup && servers.length) out.push({ app: a, level: 'mid', msg: 'Application critique sans modalité de sauvegarde renseignée' });
      if (/externe/i.test(a.attrs.external || '')) {
        const plain = [...(graph.out.get(a.id) || []), ...(graph.inc.get(a.id) || [])].filter((l) => l.kind === 'flux' && !l.attrs.crypted);
        if (plain.length) out.push({ app: a, level: 'mid', msg: `Exposée à l'extérieur avec ${plain.length} flux non déclaré(s) chiffré(s)` });
      }
      if (/premise/i.test(a.attrs.type || '') && !servers.length) out.push({ app: a, level: 'mid', msg: 'Hébergée sur site mais aucun serveur rattaché' });
    }
    return out.sort((x, y) => (x.level === y.level ? x.app.name.localeCompare(y.app.name) : x.level === 'high' ? -1 : 1));
  }, [graph]);

  const certs = graph.of('certificate').filter((c) => c.attrs.end_validity).sort((a, b) => a.attrs.end_validity.localeCompare(b.attrs.end_validity));

  const exportCsv = () => downloadCsv('dict-applications.csv', [['Application', 'Bloc', 'C', 'I', 'D', 'T', 'Authenticité', 'RTO', 'RPO', 'RGPD', 'Hébergement', 'Exposition'],
    ...sorted.map((a) => [a.name, graph.blockOf(a.id)?.name, a.attrs.security_need_c, a.attrs.security_need_i, a.attrs.security_need_a, a.attrs.security_need_t, a.attrs.security_need_auth, fmtMinutes(a.attrs.rto), fmtMinutes(a.attrs.rpo), a.attrs.personal_data ? 'oui' : '', hosting(a.attrs), a.attrs.external])]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.3fr)', gap: 12 }}>
        <div style={{ ...card, padding: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>Répartition des besoins de sécurité</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead><tr><th style={th} />{[0, 1, 2, 3, 4].map((v) => <th key={v} style={{ ...th, textAlign: 'center' }}>{v === 0 ? 'Non évalué' : LEVEL_LABELS[v]}</th>)}</tr></thead>
            <tbody>{summary.map((r) => (
              <tr key={r.label}><td style={{ ...td, fontWeight: 600 }}>{r.label}</td>
                {r.counts.map((n, v) => <td key={v} style={{ ...td, textAlign: 'center', fontWeight: 800, background: n ? LEVEL_COLORS[v] : undefined, color: LEVEL_FG[v] }}>{n || ''}</td>)}</tr>
            ))}</tbody>
          </table>
          <div style={{ fontWeight: 700, fontSize: 14, margin: '14px 0 6px' }}>Certificats</div>
          {certs.map((c) => { const exp = new Date(c.attrs.end_validity).getTime() < Date.now(); const soon = new Date(c.attrs.end_validity).getTime() - Date.now() < 60 * 864e5;
            return <div key={c.id} style={{ display: 'flex', gap: 8, fontSize: 12.5, padding: '2px 0' }}><span style={{ flex: 1 }}><ObjLink o={c} /></span><span style={pill(exp ? '#991b1b' : soon ? '#854d0e' : '#166534', exp ? '#fee2e2' : soon ? '#fef9c3' : '#dcfce7')}>{exp ? 'expiré' : 'fin'} {fmtDate(c.attrs.end_validity)}</span></div>; })}
        </div>
        <div style={{ ...card, padding: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>Points d'attention ({alerts.length})</div>
          <div style={{ maxHeight: 330, overflowY: 'auto' }}>
            {alerts.map((x, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'start', fontSize: 12.5, padding: '4px 0', borderBottom: '1px solid #f1f5f9' }}>
                <AlertTriangle size={14} color={x.level === 'high' ? '#991b1b' : '#d97706'} style={{ flexShrink: 0, marginTop: 2 }} />
                <span><ObjLink o={x.app} showIcon={false} /> — {x.msg}</span>
              </div>
            ))}
            {!alerts.length && <div style={{ color: '#16a34a', fontSize: 13 }}>Aucune incohérence détectée.</div>}
          </div>
        </div>
      </div>

      <div style={{ ...card, overflow: 'hidden' }}>
        <div style={{ display: 'flex', gap: 8, padding: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14 }}>Besoins DICT par application</strong>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer…" style={{ ...input, width: 200 }} />
          <select value={block} onChange={(e) => setBlock(e.target.value)} style={input}><option value="">Tous les blocs</option>{graph.of('block').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <select value={sort} onChange={(e) => setSort(e.target.value as any)} style={input}><option value="crit">Tri : criticité</option><option value="name">Tri : nom</option></select>
          <span style={{ flex: 1 }} />
          <button type="button" style={btn()} onClick={exportCsv}><Download size={14} /> CSV</button>
        </div>
        <div style={{ maxHeight: 600, overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>{['Application', 'Bloc', 'C', 'I', 'D', 'T', 'Auth.', 'RTO', 'RPO', 'RGPD', 'Hébergement', 'Exposition'].map((h) => <th key={h} style={{ ...th, textAlign: h.length <= 5 ? 'center' : 'left' }}>{h}</th>)}</tr></thead>
            <tbody>{sorted.map((a) => (
              <tr key={a.id}>
                <td style={td}><ObjLink o={a} showIcon={false} /></td>
                <td style={{ ...td, color: '#64748b', fontSize: 11.5 }}>{graph.blockOf(a.id)?.name}</td>
                {['c', 'i', 'a', 't', 'auth'].map((k) => <td key={k} style={{ ...td, textAlign: 'center' }}><LevelBadge v={Number(a.attrs['security_need_' + k]) || 0} /></td>)}
                <td style={{ ...td, textAlign: 'center' }}>{fmtMinutes(a.attrs.rto)}</td>
                <td style={{ ...td, textAlign: 'center' }}>{fmtMinutes(a.attrs.rpo)}</td>
                <td style={{ ...td, textAlign: 'center' }}>{a.attrs.personal_data ? '●' : ''}</td>
                <td style={td}>{hosting(a.attrs)}</td>
                <td style={td}>{a.attrs.external}</td>
              </tr>))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
