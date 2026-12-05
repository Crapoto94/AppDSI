import { useMemo, useState } from 'react';
import { ReactFlow, Background, Controls, MarkerType } from '@xyflow/react';
import type { Node, Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AlertTriangle, Download } from 'lucide-react';
import { useCarto, card, input, btn, td, th, ObjLink, downloadCsv, TypeIcon } from './shared';
import type { Obj } from './shared';
import { LegendeIrs, MarqueIrs, infoBulle, statutDe, styleBoite, useIrsStatuts } from './irsRendu';

const OBSOLETE_OS = /(2003|2008|2012|windows 7|xp|centos ?[4-7]|debian ?[5-9]\b|ubuntu ?(1[0-6])\.)/i;
const COLUMNS = [
  { key: 'app', label: 'Applications', types: ['application'] },
  { key: 'db', label: 'Bases de données', types: ['database'] },
  { key: 'ls', label: 'Serveurs logiques', types: ['logical_server'] },
  { key: 'cl', label: 'Clusters', types: ['cluster'] },
  { key: 'ps', label: 'Serveurs physiques', types: ['physical_server'] },
  { key: 'loc', label: 'Localisation', types: ['bay', 'building', 'site'] },
];

export default function VueTechnique() {
  const [tab, setTab] = useState<'chaine' | 'serveurs' | 'physiques'>('chaine');
  const t = (k: typeof tab, l: string) => <button type="button" onClick={() => setTab(k)} style={{ ...btn(tab === k), background: tab === k ? '#0f766e' : '#fff' }}>{l}</button>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8 }}>{t('chaine', 'Chaîne d\'hébergement')}{t('serveurs', 'Inventaire des serveurs logiques')}{t('physiques', 'Serveurs physiques & clusters')}</div>
      {tab === 'chaine' && <Chaine />}
      {tab === 'serveurs' && <Serveurs />}
      {tab === 'physiques' && <Physiques />}
    </div>
  );
}

function Chaine() {
  const { graph, openObject, typeOf, token } = useCarto();
  const statuts = useIrsStatuts(token);
  const [block, setBlock] = useState('');
  const [app, setApp] = useState('');
  const apps = graph.of('application');

  const { nodes, edges, count } = useMemo(() => {
    let roots: Obj[] = [];
    if (app) roots = [graph.byId.get(Number(app))!];
    else if (block) roots = graph.sources(Number(block), 'bloc').filter((a) => !a.archived);
    else return { nodes: [], edges: [], count: 0 };
    const col: Record<number, number> = {};
    const E: { s: number; t: number; kind: string }[] = [];
    const add = (o: Obj, c: number) => { if (col[o.id] === undefined) col[o.id] = c; };
    const colOf = (o: Obj) => COLUMNS.findIndex((c) => c.types.includes(o.type));
    roots.forEach((a) => add(a, 0));
    const walk = (o: Obj) => {
      const nexts: [Obj, string, boolean][] = [];
      if (o.type === 'application') { graph.targets(o.id, 'utilise_bdd').forEach((d) => nexts.push([d, 'utilise_bdd', false])); graph.targets(o.id, 'heberge_sur').forEach((s) => nexts.push([s, 'heberge_sur', false])); }
      if (o.type === 'database') graph.targets(o.id, 'heberge_sur').forEach((s) => nexts.push([s, 'heberge_sur', false]));
      if (o.type === 'logical_server') { graph.targets(o.id, 'membre_de').forEach((c) => nexts.push([c, 'membre_de', false])); graph.targets(o.id, 'virtualise').forEach((p) => nexts.push([p, 'virtualise', false])); }
      if (o.type === 'cluster') graph.sources(o.id, 'membre_de').filter((p) => p.type === 'physical_server').forEach((p) => nexts.push([p, 'membre_de', true]));
      if (['physical_server', 'bay', 'building'].includes(o.type)) graph.targets(o.id, 'localise').forEach((l) => nexts.push([l, 'localise', false]));
      for (const [n, kind, reversed] of nexts) {
        if (!n || n.archived) continue;
        const known = col[n.id] !== undefined;
        add(n, colOf(n));
        E.push(reversed ? { s: o.id, t: n.id, kind } : { s: o.id, t: n.id, kind });
        if (!known) walk(n);
      }
    };
    roots.forEach(walk);
    // Ordonnancement par barycentre pour limiter les croisements
    const byCol: number[][] = COLUMNS.map(() => []);
    Object.entries(col).forEach(([id, c]) => byCol[c].push(Number(id)));
    const y: Record<number, number> = {};
    byCol[0].sort((a, b) => graph.byId.get(a)!.name.localeCompare(graph.byId.get(b)!.name)).forEach((id, i) => { y[id] = i; });
    for (let c = 1; c < COLUMNS.length; c++) {
      const bary = (id: number) => { const p = E.filter((e) => e.t === id && y[e.s] !== undefined && col[e.s] < c).map((e) => y[e.s]); return p.length ? p.reduce((a, b) => a + b, 0) / p.length : 1e6; };
      byCol[c].sort((a, b) => bary(a) - bary(b)).forEach((id, i) => { y[id] = i; });
    }
    const maxRows = Math.max(...byCol.map((c) => c.length), 1);
    const nodes: Node[] = [];
    byCol.forEach((ids, c) => ids.forEach((id, i) => {
      const o = graph.byId.get(id)!; const t = typeOf(o.type);
      const spacing = 64; const offset = ((maxRows - ids.length) * spacing) / 2;
      const obs = o.type === 'logical_server' && OBSOLETE_OS.test(o.attrs.operating_system || '');
      const irs = statutDe(statuts, o); // serveur vu dans Studio IRS ou seulement déclaré
      nodes.push({
        id: String(id), position: { x: c * 250, y: offset + i * spacing },
        data: { label: <div style={{ textAlign: 'left' }} title={infoBulle(irs)}><div style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700 }}><MarqueIrs s={irs} /><TypeIcon name={t?.icon} color={t?.color} size={12} />{o.name}{obs && <AlertTriangle size={11} color="#c2410c" />}</div>
          <div style={{ fontSize: 9.5, color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.type === 'logical_server' ? `${o.attrs.operating_system || ''}` : o.type === 'database' ? o.attrs.type || '' : o.type === 'application' ? o.attrs.editor || '' : t?.label}</div></div> },
        style: { width: 200, fontSize: 11, padding: '5px 8px', borderRadius: 8, border: `1.5px solid ${obs ? '#f97316' : t?.color}`, background: '#fff', ...styleBoite(irs, obs ? '#f97316' : t?.color || '#10b981') },
        sourcePosition: 'right' as any, targetPosition: 'left' as any,
      });
    }));
    const edges: Edge[] = E.map((e, i) => ({
      id: `e${i}`, source: String(e.s), target: String(e.t), type: 'smoothstep',
      style: { stroke: e.kind === 'utilise_bdd' ? '#db2777' : e.kind === 'localise' ? '#94a3b8' : '#10b981', strokeWidth: 1.4 },
      markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: '#94a3b8' },
    }));
    return { nodes, edges, count: roots.length };
  }, [graph, block, app, statuts]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={app} onChange={(e) => { setApp(e.target.value); setBlock(''); }} style={{ ...input, maxWidth: 300 }}>
          <option value="">Choisir une application…</option>
          {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <span style={{ fontSize: 12, color: '#94a3b8' }}>ou</span>
        <select value={block} onChange={(e) => { setBlock(e.target.value); setApp(''); }} style={input}>
          <option value="">tout un bloc fonctionnel…</option>
          {graph.of('block').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <span style={{ fontSize: 11.5, color: '#64748b' }}>Cliquez un élément pour ouvrir sa fiche · <AlertTriangle size={11} color="#c2410c" /> OS hors support</span>
      </div>
      <LegendeIrs />
      <div style={{ display: 'flex', gap: 0, paddingLeft: 10 }}>{COLUMNS.map((c) => <div key={c.key} style={{ width: 250, fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>{c.label}</div>)}</div>
      <div style={{ ...card, height: Math.min(900, Math.max(420, nodes.length * 30)), overflow: 'hidden' }}>
        {count === 0 ? <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Sélectionnez une application ou un bloc pour afficher sa chaîne d'hébergement.</div> : (
          <ReactFlow nodes={nodes} edges={edges} fitView nodesConnectable={false} minZoom={0.1} onNodeClick={(_, n) => openObject(Number(n.id))}>
            <Background gap={18} color="#f1f5f9" /><Controls />
          </ReactFlow>
        )}
      </div>
    </>
  );
}

function Serveurs() {
  const { graph } = useCarto();
  const [q, setQ] = useState(''); const [env, setEnv] = useState(''); const [obs, setObs] = useState(false);
  const rows = graph.of('logical_server').map((s) => ({
    s, apps: graph.sources(s.id, 'heberge_sur').filter((o) => o.type === 'application' && !o.archived),
    dbs: graph.sources(s.id, 'heberge_sur').filter((o) => o.type === 'database'), clusters: graph.targets(s.id, 'membre_de'),
    obsolete: OBSOLETE_OS.test(s.attrs.operating_system || ''),
  })).filter((r) => (!env || r.s.attrs.environment === env) && (!obs || r.obsolete)
    && (!q || `${r.s.name} ${r.s.attrs.address_ip || ''} ${r.s.attrs.operating_system || ''} ${r.apps.map((a) => a.name).join(' ')}`.toLowerCase().includes(q.toLowerCase())));
  const envs = [...new Set(graph.of('logical_server').map((s) => s.attrs.environment).filter(Boolean))];
  const exportCsv = () => downloadCsv('serveurs-logiques.csv', [['Serveur', 'Environnement', 'OS', 'IP', 'vCPU', 'Mémoire', 'Disque (Go)', 'Cluster', 'Applications', 'Bases'],
    ...rows.map((r) => [r.s.name, r.s.attrs.environment, r.s.attrs.operating_system, r.s.attrs.address_ip, r.s.attrs.cpu, r.s.attrs.memory, r.s.attrs.disk, r.clusters.map((c) => c.name).join(', '), r.apps.map((a) => a.name).join(', '), r.dbs.map((d) => d.name).join(', ')])]);
  return (
    <div style={{ ...card, overflow: 'hidden' }}>
      <div style={{ display: 'flex', gap: 8, padding: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, IP, OS, application…" style={{ ...input, width: 260 }} />
        <select value={env} onChange={(e) => setEnv(e.target.value)} style={input}><option value="">Tous environnements</option>{envs.map((e) => <option key={e}>{e}</option>)}</select>
        <label style={{ fontSize: 12 }}><input type="checkbox" checked={obs} onChange={(e) => setObs(e.target.checked)} /> OS hors support uniquement</label>
        <span style={{ flex: 1, fontSize: 12, color: '#94a3b8' }}>{rows.length} serveur(s)</span>
        <button type="button" style={btn()} onClick={exportCsv}><Download size={14} /> CSV</button>
      </div>
      <LegendeIrs style={{ padding: '0 10px 8px' }} />
      <div style={{ maxHeight: 640, overflowY: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{['Serveur', 'Env.', 'Système', 'IP', 'CPU / RAM / disque', 'Cluster', 'Héberge'].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.s.id}>
              <td style={td}><ObjLink o={r.s} showIcon={false} /></td>
              <td style={td}>{r.s.attrs.environment}</td>
              <td style={{ ...td, color: r.obsolete ? '#c2410c' : undefined }}>{r.obsolete && <AlertTriangle size={11} />} {r.s.attrs.operating_system}</td>
              <td style={{ ...td, fontFamily: 'monospace', fontSize: 11 }}>{(r.s.attrs.address_ip || '').split(',').filter((x: string) => !x.includes('fe80')).join(', ')}</td>
              <td style={td}>{[r.s.attrs.cpu && `${r.s.attrs.cpu} vCPU`, r.s.attrs.memory, r.s.attrs.disk && `${r.s.attrs.disk} Go`].filter(Boolean).join(' · ')}</td>
              <td style={td}>{r.clusters.map((c) => <ObjLink key={c.id} o={c} showIcon={false} />)}</td>
              <td style={td}>{[...r.apps, ...r.dbs].map((a, i) => <span key={a.id}>{i > 0 && ', '}<ObjLink o={a} showIcon={false} /></span>)}</td>
            </tr>))}</tbody>
        </table>
      </div>
    </div>
  );
}

function Physiques() {
  const { graph } = useCarto();
  const loc = (o: Obj) => { const l = graph.targets(o.id, 'localise')[0]; return l ? <ObjLink o={l} /> : null; };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 12 }}>
      {graph.of('cluster').map((c) => (
        <div key={c.id} style={{ ...card, padding: 12 }}>
          <div style={{ fontWeight: 800 }}><ObjLink o={c} /> <span style={{ fontSize: 11, color: '#94a3b8' }}>{c.attrs.type}</span></div>
          <div style={{ fontSize: 12, marginTop: 6 }}><b>Hôtes physiques :</b> {graph.sources(c.id, 'membre_de').filter((x) => x.type === 'physical_server').map((p, i) => <span key={p.id}>{i > 0 && ', '}<ObjLink o={p} showIcon={false} /></span>)}</div>
          <div style={{ fontSize: 12, marginTop: 4 }}><b>{graph.sources(c.id, 'membre_de').filter((x) => x.type === 'logical_server').length} machines virtuelles</b></div>
        </div>
      ))}
      <div style={{ ...card, overflow: 'hidden', gridColumn: '1 / -1' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{['Serveur physique', 'Type', 'Constructeur / modèle', 'Système', 'IP', 'Localisation', 'Cluster'].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{graph.of('physical_server').map((p) => (
            <tr key={p.id}><td style={td}><ObjLink o={p} /></td><td style={td}>{p.attrs.type}</td><td style={td}>{[p.attrs.vendor, p.attrs.product].filter(Boolean).join(' ')}</td>
              <td style={td}>{p.attrs.operating_system}</td><td style={{ ...td, fontFamily: 'monospace', fontSize: 11 }}>{p.attrs.address_ip}</td><td style={td}>{loc(p)}</td>
              <td style={td}>{graph.targets(p.id, 'membre_de').map((c) => <ObjLink key={c.id} o={c} showIcon={false} />)}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}
