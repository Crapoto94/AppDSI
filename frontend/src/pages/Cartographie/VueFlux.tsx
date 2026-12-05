import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { ReactFlow, Background, Controls, MiniMap, MarkerType, useNodesState } from '@xyflow/react';
import type { Node, Edge, Connection } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Download, Lock, LockOpen, Move, Pencil, Plus, Trash2, Wand2, X } from 'lucide-react';
import { useCarto, card, input, btn, td, th, ObjLink, downloadCsv, TypeIcon } from './shared';
import type { Link } from './shared';
import { forceLayout } from './forceLayout';
import { FieldInput } from './FicheObjet';
import { LegendeIrs, MarqueIrs, infoBulle, statutDe, styleBoite, useIrsStatuts } from './irsRendu';
import ObjectPicker from './ObjectPicker';
import NouvelObjet from './NouvelObjet';

const FLOW_TYPES = ['application', 'service', 'module', 'database', 'entity', 'annuaire'];
const LAYOUT_KEY = 'flux';
type Pos = Record<string, { x: number; y: number }>;

/** Formulaire de création / modification d'un flux (attributs décrits par le registre). */
function FluxForm({ link, source, target, onClose, onSaved }: { link?: Link; source?: number | null; target?: number | null; onClose: () => void; onSaved: () => void }) {
  const { relOf, token, graph } = useCarto();
  const rel = relOf('flux');
  const [src, setSrc] = useState<number | null>(link?.source_id ?? source ?? null);
  const [dst, setDst] = useState<number | null>(link?.target_id ?? target ?? null);
  const [attrs, setAttrs] = useState<Record<string, any>>(link?.attrs || {});
  const [error, setError] = useState('');
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const save = async () => {
    setError('');
    try {
      if (link) await axios.put(`/api/carto/links/${link.id}`, { attrs }, auth);
      else await axios.post('/api/carto/links', { kind: 'flux', source_id: src, target_id: dst, attrs }, auth);
      onSaved();
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible'); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {link ? (
        <div style={{ fontSize: 12.5 }}><ObjLink o={graph.byId.get(link.source_id)} /> → <ObjLink o={graph.byId.get(link.target_id)} /></div>
      ) : (
        <>
          <label style={{ fontSize: 11.5, color: '#475569' }}>Source<ObjectPicker types={FLOW_TYPES} value={src} onChange={(o) => setSrc(o?.id ?? null)} /></label>
          <label style={{ fontSize: 11.5, color: '#475569' }}>Destination<ObjectPicker types={FLOW_TYPES} value={dst} onChange={(o) => setDst(o?.id ?? null)} exclude={src ? [src] : []} /></label>
        </>
      )}
      {(rel?.fields || []).map((f) => (
        <label key={f.key} style={{ fontSize: 11.5, color: '#475569' }}>{f.label}
          <FieldInput f={f} v={attrs[f.key]} onChange={(v) => setAttrs((a) => ({ ...a, [f.key]: v }))} />
        </label>
      ))}
      {error && <div style={{ color: '#991b1b', fontSize: 12 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
        <button type="button" style={btn()} onClick={onClose}>Annuler</button>
        <button type="button" style={btn(true)} disabled={!link && (!src || !dst)} onClick={save}>{link ? 'Enregistrer' : 'Créer le flux'}</button>
      </div>
    </div>
  );
}

export default function VueFlux() {
  const { graph, openObject, typeOf, relOf, meta, token, reload } = useCarto();
  const canEdit = meta.me.admin || meta.me.cdp_apps.length > 0;
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const statuts = useIrsStatuts(token);
  const [block, setBlock] = useState('');
  const [focus, setFocus] = useState('');
  const [depth, setDepth] = useState(1);
  const [withDb, setWithDb] = useState(true);
  const [withIsolated, setWithIsolated] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editing, setEditing] = useState<null | { link?: Link; source?: number | null; target?: number | null }>(null);
  const [creatingObj, setCreatingObj] = useState(false);
  const [movable, setMovable] = useState(true);
  const [saved, setSaved] = useState<Pos | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!token) return;
    axios.get(`/api/carto/layouts/${LAYOUT_KEY}`, auth).then((r) => setSaved(r.data.positions || {})).catch(() => setSaved({}));
  }, [token, auth]);

  const allFlows = graph.g.links.filter((l) => l.kind === 'flux');
  const dbLinks = withDb ? graph.g.links.filter((l) => l.kind === 'utilise_bdd') : [];
  const selected = selectedId ? graph.g.links.find((l) => l.id === selectedId) || null : null;

  const { baseNodes, edges, shownFlows } = useMemo(() => {
    let links = [...allFlows, ...dbLinks].filter((l) => !graph.byId.get(l.source_id)?.archived && !graph.byId.get(l.target_id)?.archived);
    let keep: Set<number> | null = null;
    if (focus) {
      keep = new Set([Number(focus)]);
      for (let d = 0; d < depth; d++) {
        for (const l of links) { if (keep.has(l.source_id) || keep.has(l.target_id)) { keep.add(l.source_id); keep.add(l.target_id); } }
      }
    } else if (block) {
      const apps = new Set(graph.sources(Number(block), 'bloc').map((a) => a.id));
      keep = new Set(apps);
      for (const l of links) if (apps.has(l.source_id) || apps.has(l.target_id)) { keep.add(l.source_id); keep.add(l.target_id); }
      if (!withIsolated) keep = new Set([...keep].filter((id) => links.some((l) => l.source_id === id || l.target_id === id)));
    }
    if (keep) links = links.filter((l) => keep!.has(l.source_id) && keep!.has(l.target_id));
    const ids = new Set<number>();
    for (const l of links) { ids.add(l.source_id); ids.add(l.target_id); }
    if (keep && (focus || withIsolated)) keep.forEach((id) => ids.add(id));
    if (!keep && withIsolated) graph.of('application').forEach((a) => ids.add(a.id));
    const idList = [...ids].map(String);
    // positions enregistrées en priorité ; placement automatique pour les nouveaux nœuds
    const missing = idList.filter((id) => !saved?.[id]);
    const groups: Record<string, string> = {};
    for (const id of ids) { const b = graph.blockOf(id); if (b) groups[String(id)] = String(b.id); }
    const auto = missing.length ? forceLayout(idList, links.map((l) => [String(l.source_id), String(l.target_id)]), { groups }) : {};
    const baseNodes: Node[] = idList.map((id) => {
      const o = graph.byId.get(Number(id))!; const t = typeOf(o.type);
      const isFocus = id === focus;
      const s = statutDe(statuts, o);
      return {
        id, position: saved?.[id] || auto[id],
        data: { label: <div title={infoBulle(s)} style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'center' }}><TypeIcon name={t?.icon} color={t?.color} size={12} /><span>{o.name}</span><MarqueIrs s={s} /></div> },
        style: { fontSize: 11.5, fontWeight: 600, padding: '6px 8px', width: 'auto', minWidth: 90, borderRadius: o.type === 'database' ? 16 : 8,
          border: `${isFocus ? 3 : 1.5}px solid ${t?.color || '#94a3b8'}`, background: isFocus ? '#ede9fe' : '#fff', color: '#0f172a',
          ...styleBoite(s, t?.color || '#94a3b8', isFocus ? 3 : 1.5) },
      };
    });
    const edges: Edge[] = links.map((l) => {
      const isFlow = l.kind === 'flux';
      const color = l.id === selectedId ? '#f59e0b' : !isFlow ? '#db2777' : l.attrs.crypted ? '#16a34a' : '#0369a1';
      return {
        id: String(l.id), source: String(l.source_id), target: String(l.target_id),
        label: isFlow ? (l.attrs.name && l.attrs.name.length < 40 ? l.attrs.name : undefined) : undefined,
        labelStyle: { fontSize: 9.5, fill: '#475569' }, labelBgStyle: { fill: '#f8fafc' },
        style: { stroke: color, strokeWidth: l.id === selectedId ? 3 : isFlow ? 1.8 : 1.2, strokeDasharray: isFlow ? undefined : '5 4', cursor: 'pointer' },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
        markerStart: isFlow && l.attrs.bidirectional ? { type: MarkerType.ArrowClosed, color, width: 16, height: 16 } : undefined,
        data: { link: l },
      };
    });
    return { baseNodes, edges, shownFlows: links.filter((l) => l.kind === 'flux') };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, block, focus, depth, withDb, withIsolated, saved, selectedId, statuts]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  useEffect(() => { setNodes(baseNodes); }, [baseNodes, setNodes]);

  const savePositions = useCallback((moved: Node[]) => {
    const positions: Pos = {};
    for (const n of moved) positions[n.id] = { x: n.position.x, y: n.position.y };
    setSaved((s) => ({ ...(s || {}), ...positions }));
    axios.put(`/api/carto/layouts/${LAYOUT_KEY}`, { positions }, auth)
      .then(() => { setMsg('Disposition enregistrée'); setTimeout(() => setMsg(''), 1500); })
      .catch((e) => setMsg(e.response?.data?.message || 'Enregistrement de la disposition impossible'));
  }, [auth]);

  const relayout = () => {
    if (!confirm('Replacer automatiquement les éléments affichés ? Les positions manuelles de ces éléments seront perdues.')) return;
    const pos = forceLayout(nodes.map((n) => n.id), edges.map((e) => [e.source, e.target]), {});
    savePositions(nodes.map((n) => ({ ...n, position: pos[n.id] })));
  };

  const onConnect = (c: Connection) => { if (c.source && c.target && c.source !== c.target) { setSelectedId(null); setEditing({ source: Number(c.source), target: Number(c.target) }); } };

  const removeFlow = async (l: Link) => {
    const s = graph.byId.get(l.source_id), d = graph.byId.get(l.target_id);
    if (!confirm(`Supprimer le ${l.kind === 'flux' ? 'flux' : 'lien'} « ${s?.name} » → « ${d?.name} » ?`)) return;
    try { await axios.delete(`/api/carto/links/${l.id}`, auth); setSelectedId(null); reload(); }
    catch (e: any) { alert(e.response?.data?.message || 'Suppression impossible'); }
  };

  const exportCsv = () => downloadCsv(`flux-${new Date().toISOString().slice(0, 10)}.csv`, [
    ['Source', 'Type source', 'Destination', 'Type destination', 'Intitulé', 'Description', 'Nature', 'Protocole', 'Fréquence', 'Chiffré', 'Bidirectionnel'],
    ...shownFlows.map((l) => { const s = graph.byId.get(l.source_id)!, d = graph.byId.get(l.target_id)!; return [s.name, typeOf(s.type)?.label, d.name, typeOf(d.type)?.label, l.attrs.name, l.attrs.description, l.attrs.nature, l.attrs.protocol, l.attrs.frequency, l.attrs.crypted ? 'oui' : 'non', l.attrs.bidirectional ? 'oui' : 'non']; }),
  ]);

  const flowEnds = graph.g.objects.filter((o) => FLOW_TYPES.includes(o.type) && !o.archived);
  const panel = editing || selected;
  const newFlow = () => { setSelectedId(null); setEditing({}); };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <select value={focus} onChange={(e) => { setFocus(e.target.value); setBlock(''); }} style={{ ...input, maxWidth: 280 }}>
          <option value="">Centrer sur… (toutes les applications)</option>
          {flowEnds.map((o) => <option key={o.id} value={o.id}>{o.name} — {typeOf(o.type)?.label}</option>)}
        </select>
        {focus && <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} style={input}><option value={1}>Voisins directs</option><option value={2}>2 niveaux</option><option value={3}>3 niveaux</option></select>}
        <select value={block} onChange={(e) => { setBlock(e.target.value); setFocus(''); }} style={input} disabled={!!focus}>
          <option value="">Tous les blocs</option>
          {graph.of('block').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <label style={{ fontSize: 12, color: '#475569' }}><input type="checkbox" checked={withDb} onChange={(e) => setWithDb(e.target.checked)} /> accès aux bases de données</label>
        <label style={{ fontSize: 12, color: '#475569' }}><input type="checkbox" checked={withIsolated} onChange={(e) => setWithIsolated(e.target.checked)} /> applications sans flux</label>
        <span style={{ flex: 1 }} />
        {canEdit && (
          <>
            <button type="button" style={btn(true)} onClick={newFlow}><Plus size={14} /> Flux</button>
            <button type="button" style={btn()} onClick={() => setCreatingObj(true)}><Plus size={14} /> Élément</button>
            <button type="button" style={{ ...btn(), background: movable ? '#ede9fe' : '#fff' }} onClick={() => setMovable((m) => !m)} title="Autoriser ou bloquer le déplacement des éléments"><Move size={14} /> {movable ? 'Déplacement actif' : 'Verrouillé'}</button>
            <button type="button" style={btn()} onClick={relayout} title="Replacer automatiquement les éléments affichés"><Wand2 size={14} /></button>
          </>
        )}
      </div>
      <div style={{ fontSize: 11.5, color: '#64748b', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <span><b style={{ color: '#16a34a' }}>━</b> flux chiffré</span><span><b style={{ color: '#0369a1' }}>━</b> flux non chiffré / non renseigné</span><span><b style={{ color: '#db2777' }}>╌</b> accès base</span><span>⇄ bidirectionnel</span>
        {canEdit && <span style={{ color: '#6d28d9' }}>Glissez un élément pour le déplacer (position partagée) · tirez d'une poignée d'un élément vers un autre pour créer un flux · cliquez un flux pour le modifier ou le supprimer · double-cliquez un élément pour ouvrir sa fiche</span>}
        {msg && <span style={{ color: '#16a34a', fontWeight: 600 }}>{msg}</span>}
      </div>
      {nodes.some((n) => ['logical_server', 'physical_server'].includes(graph.byId.get(Number(n.id))?.type || '')) && <LegendeIrs />}

      <div style={{ ...card, height: 640, position: 'relative', overflow: 'hidden' }}>
        {nodes.length === 0 ? <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Aucun flux pour cette sélection.{canEdit ? ' Utilisez « + Flux » pour en déclarer un.' : ''}</div> : (
          <ReactFlow nodes={nodes} edges={edges} fitView minZoom={0.1}
            onNodesChange={onNodesChange}
            nodesDraggable={canEdit && movable} nodesConnectable={canEdit}
            onNodeDragStop={(_, n, list) => savePositions(list && list.length ? list : [n])}
            onConnect={onConnect}
            onNodeDoubleClick={(_, n) => openObject(Number(n.id))}
            onNodeClick={(_, n) => { if (!canEdit || !movable) openObject(Number(n.id)); }}
            onEdgeClick={(_, e) => { setEditing(null); setSelectedId(Number(e.id)); }}
            onPaneClick={() => setSelectedId(null)}
            deleteKeyCode={null}>
            <Background gap={18} color="#f1f5f9" /><Controls /><MiniMap pannable zoomable nodeStrokeWidth={3} />
          </ReactFlow>
        )}
        {panel && (
          <div style={{ ...card, position: 'absolute', top: 10, right: 10, width: 340, maxHeight: 610, overflowY: 'auto', padding: 12, zIndex: 10, boxShadow: '0 8px 24px rgba(15,23,42,.15)', fontSize: 12.5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: 6 }}>
              <strong>{editing ? (editing.link ? 'Modifier le flux' : 'Nouveau flux') : selected!.kind === 'flux' ? (selected!.attrs.name || 'Flux') : relOf(selected!.kind)?.label}</strong>
              <button type="button" onClick={() => { setEditing(null); setSelectedId(null); }} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={14} /></button>
            </div>
            {editing ? (
              <FluxForm key={editing.link?.id ?? `${editing.source}-${editing.target}`} link={editing.link} source={editing.source} target={editing.target}
                onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
            ) : (() => {
              const l = selected!; const s = graph.byId.get(l.source_id), d = graph.byId.get(l.target_id);
              return (
                <>
                  <div style={{ margin: '6px 0' }}><ObjLink o={s} /> {l.attrs.bidirectional ? '⇄' : '→'} <ObjLink o={d} /></div>
                  {l.attrs.description && l.attrs.description !== l.attrs.name && <div style={{ color: '#475569', marginBottom: 6 }}>{l.attrs.description}</div>}
                  {[['Nature', l.attrs.nature], ['Protocole', l.attrs.protocol], ['Fréquence', l.attrs.frequency]].filter(([, v]) => v).map(([k, v]) => <div key={k}><span style={{ color: '#94a3b8' }}>{k} :</span> {v}</div>)}
                  {l.kind === 'flux' && <div style={{ marginTop: 4 }}>{l.attrs.crypted ? <><Lock size={12} color="#16a34a" /> chiffré</> : <><LockOpen size={12} color="#c2410c" /> chiffrement non renseigné</>}</div>}
                  {canEdit && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                      {l.kind === 'flux' && <button type="button" style={btn()} onClick={() => setEditing({ link: l })}><Pencil size={13} /> Modifier</button>}
                      <button type="button" style={{ ...btn(), color: '#991b1b' }} onClick={() => removeFlow(l)}><Trash2 size={13} /> Supprimer</button>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </div>

      <div style={{ ...card, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', gap: 8 }}>
          <strong style={{ flex: 1, fontSize: 14 }}>Matrice des flux ({shownFlows.length})</strong>
          {canEdit && <button type="button" style={btn()} onClick={newFlow}><Plus size={14} /> Flux</button>}
          <button type="button" style={btn()} onClick={exportCsv}><Download size={14} /> CSV</button>
        </div>
        <div style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Source</th><th style={th}>Destination</th><th style={th}>Intitulé</th><th style={th}>Protocole</th><th style={th}>Fréquence</th><th style={th}>Sécurité</th>{canEdit && <th style={th} />}</tr></thead>
            <tbody>
              {shownFlows.map((l) => (
                <tr key={l.id} onClick={() => { setEditing(null); setSelectedId(l.id); }} style={{ cursor: 'pointer', background: l.id === selectedId ? '#fef3c7' : undefined }}>
                  <td style={td}><ObjLink o={graph.byId.get(l.source_id)} /></td>
                  <td style={td}>{l.attrs.bidirectional ? '⇄ ' : '→ '}<ObjLink o={graph.byId.get(l.target_id)} /></td>
                  <td style={td}>{l.attrs.name}{l.attrs.nature ? <div style={{ fontSize: 11, color: '#94a3b8' }}>{l.attrs.nature}</div> : null}</td>
                  <td style={td}>{l.attrs.protocol || <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                  <td style={td}>{l.attrs.frequency || <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                  <td style={td}>{l.attrs.crypted ? <Lock size={13} color="#16a34a" /> : <LockOpen size={13} color="#cbd5e1" />}</td>
                  {canEdit && (
                    <td style={{ ...td, whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <button type="button" title="Modifier" style={{ border: 'none', background: 'none', cursor: 'pointer' }} onClick={() => { setSelectedId(l.id); setEditing({ link: l }); }}><Pencil size={13} color="#475569" /></button>
                      <button type="button" title="Supprimer" style={{ border: 'none', background: 'none', cursor: 'pointer' }} onClick={() => removeFlow(l)}><Trash2 size={13} color="#991b1b" /></button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {creatingObj && <NouvelObjet onClose={() => setCreatingObj(false)} />}
    </div>
  );
}
