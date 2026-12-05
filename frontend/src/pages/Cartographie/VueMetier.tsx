import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { useCarto, card, input, btn, ObjLink, downloadCsv, maxDict, LEVEL_COLORS } from './shared';

/** Vue métier / écosystème : qui (directions, services, partenaires) utilise ou porte quelles applications. */
export default function VueMetier() {
  const { graph, openObject } = useCarto();
  const [mode, setMode] = useState<'cartes' | 'matrice'>('cartes');
  const [q, setQ] = useState('');
  const entities = graph.of('entity');
  const apps = graph.of('application');

  const rows = useMemo(() => entities.map((e) => ({
    e,
    parent: graph.targets(e.id, 'parent')[0] || null,
    uses: graph.sources(e.id, 'utilise_par').filter((a) => a.type === 'application' && !a.archived),
    owns: graph.sources(e.id, 'entite_resp').filter((a) => a.type === 'application' && !a.archived),
  })).filter((r) => !q || `${r.e.name} ${r.uses.map((a) => a.name).join(' ')}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (b.uses.length + b.owns.length) - (a.uses.length + a.owns.length)), [graph, q]);

  const matrixApps = useMemo(() => apps.filter((a) => graph.targets(a.id, 'utilise_par').length || graph.targets(a.id, 'entite_resp').length)
    .sort((a, b) => (graph.blockOf(a.id)?.name || '~').localeCompare(graph.blockOf(b.id)?.name || '~') || a.name.localeCompare(b.name)), [apps, graph]);
  const matrixEntities = rows.filter((r) => r.uses.length || r.owns.length);

  const exportCsv = () => downloadCsv('matrice-entites-applications.csv', [
    ['Application', 'Bloc', ...matrixEntities.map((r) => r.e.name)],
    ...matrixApps.map((a) => [a.name, graph.blockOf(a.id)?.name || '', ...matrixEntities.map((r) => (r.owns.some((x) => x.id === a.id) ? 'R' : r.uses.some((x) => x.id === a.id) ? 'U' : ''))]),
  ]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={btn(mode === 'cartes')} onClick={() => setMode('cartes')}>Par direction / entité</button>
        <button type="button" style={btn(mode === 'matrice')} onClick={() => setMode('matrice')}>Matrice entités × applications</button>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer une entité ou une application…" style={{ ...input, width: 280 }} />
        <span style={{ flex: 1, fontSize: 12, color: '#64748b' }}><b>R</b> = entité responsable · <b>U</b> = entité utilisatrice</span>
        <button type="button" style={btn()} onClick={exportCsv}><Download size={14} /> Matrice CSV</button>
      </div>

      {mode === 'cartes' && (
        <div style={{ columns: '360px', columnGap: 12 }}>
          {rows.map((r) => (
            <div key={r.e.id} style={{ ...card, padding: 12, marginBottom: 12, breakInside: 'avoid', borderTop: `3px solid ${r.e.attrs.is_external ? '#f59e0b' : '#0ea5e9'}` }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <ObjLink o={r.e} />
                {r.parent && <span style={{ fontSize: 11, color: '#94a3b8' }}>⊂ {r.parent.name}</span>}
                {r.e.attrs.is_external && <span style={{ fontSize: 10, color: '#b45309', fontWeight: 700 }}>EXTERNE</span>}
              </div>
              {r.owns.length > 0 && <div style={{ fontSize: 11, color: '#64748b', marginTop: 8 }}>Responsable de ({r.owns.length})</div>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 3 }}>
                {r.owns.map((a) => <button key={a.id} type="button" onClick={() => openObject(a.id)} style={{ border: '1px solid #7c3aed', background: '#ede9fe', borderRadius: 6, padding: '2px 7px', fontSize: 11.5, cursor: 'pointer', fontWeight: 600 }}>{a.name}</button>)}
              </div>
              {r.uses.length > 0 && <div style={{ fontSize: 11, color: '#64748b', marginTop: 8 }}>Utilise ({r.uses.length})</div>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 3 }}>
                {r.uses.map((a) => <button key={a.id} type="button" onClick={() => openObject(a.id)} style={{ border: '1px solid #e2e8f0', background: LEVEL_COLORS[maxDict(a.attrs)] + '80', borderRadius: 6, padding: '2px 7px', fontSize: 11.5, cursor: 'pointer' }}>{a.name}</button>)}
              </div>
              {!r.uses.length && !r.owns.length && <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 6 }}>Aucune application rattachée</div>}
            </div>
          ))}
        </div>
      )}

      {mode === 'matrice' && (
        <div style={{ ...card, overflow: 'auto', maxHeight: '75vh' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 11.5 }}>
            <thead>
              <tr>
                <th style={{ position: 'sticky', left: 0, top: 0, zIndex: 3, background: '#f8fafc', minWidth: 200, borderBottom: '1px solid #e2e8f0' }} />
                {matrixEntities.map((r) => (
                  <th key={r.e.id} style={{ position: 'sticky', top: 0, zIndex: 2, background: '#f8fafc', height: 150, verticalAlign: 'bottom', borderBottom: '1px solid #e2e8f0', padding: '4px 2px' }}>
                    <div style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', whiteSpace: 'nowrap', fontWeight: 600, color: '#334155', cursor: 'pointer' }} onClick={() => openObject(r.e.id)}>{r.e.name}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrixApps.map((a) => (
                <tr key={a.id}>
                  <td style={{ position: 'sticky', left: 0, background: '#fff', padding: '3px 8px', borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap', zIndex: 1 }}>
                    <ObjLink o={a} showIcon={false} /> <span style={{ color: '#cbd5e1', fontSize: 10 }}>{graph.blockOf(a.id)?.name}</span>
                  </td>
                  {matrixEntities.map((r) => {
                    const v = r.owns.some((x) => x.id === a.id) ? 'R' : r.uses.some((x) => x.id === a.id) ? 'U' : '';
                    return <td key={r.e.id} style={{ textAlign: 'center', borderBottom: '1px solid #f1f5f9', borderLeft: '1px solid #f8fafc', width: 24, fontWeight: 800, color: v === 'R' ? '#fff' : '#6d28d9', background: v === 'R' ? '#7c3aed' : v === 'U' ? '#ede9fe' : undefined }}>{v}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
