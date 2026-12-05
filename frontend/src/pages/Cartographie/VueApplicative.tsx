import { useMemo, useState } from 'react';
import { Download, FileText, GitBranch, Plus } from 'lucide-react';
import { useCarto, card, input, btn, maxDict, hosting, LEVEL_COLORS, LEVEL_FG, LEVEL_LABELS, downloadCsv, stripHtml, fmtMinutes } from './shared';
import type { Obj } from './shared';
import NouvelObjet from './NouvelObjet';

type Mode = 'dict' | 'hosting' | 'technology' | 'lifecycle' | 'external';
const MODES: { key: Mode; label: string }[] = [
  { key: 'dict', label: 'Criticité (DICT max.)' }, { key: 'hosting', label: 'Hébergement' }, { key: 'technology', label: 'Technologie' },
  { key: 'lifecycle', label: 'Cycle de vie' }, { key: 'external', label: 'Exposition' },
];
const CAT_COLORS = ['#8b5cf6', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#14b8a6', '#db2777', '#64748b', '#a3e635', '#f97316'];

export default function VueApplicative() {
  const { graph, openObject, meta } = useCarto();
  const [mode, setMode] = useState<Mode>('dict');
  const [q, setQ] = useState('');
  const [entity, setEntity] = useState('');
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);

  const apps = graph.of('application', archived);
  const entities = graph.of('entity');
  const usedBy = useMemo(() => (entity ? new Set(graph.sources(Number(entity), 'utilise_par').map((a) => a.id)) : null), [entity, graph]);

  const value = (a: Obj): string => {
    switch (mode) {
      case 'hosting': return hosting(a.attrs);
      case 'technology': return a.attrs.technology || 'Non renseigné';
      case 'lifecycle': return a.attrs.lifecycle || (a.archived ? 'Décommissionnée' : 'Non renseigné');
      case 'external': return a.attrs.external || 'Non renseigné';
      default: return String(maxDict(a.attrs));
    }
  };
  const categories = useMemo(() => [...new Set(apps.map(value))].sort(), [apps, mode]);
  const colorOf = (a: Obj) => {
    if (mode === 'dict') { const v = maxDict(a.attrs); return { bg: LEVEL_COLORS[v], fg: LEVEL_FG[v] }; }
    const v = value(a); if (v === 'Non renseigné') return { bg: '#f1f5f9', fg: '#64748b' };
    const c = CAT_COLORS[categories.indexOf(v) % CAT_COLORS.length]; return { bg: c + '22', fg: c };
  };

  const s = q.trim().toLowerCase();
  const visible = (a: Obj) => (!s || a.name.toLowerCase().includes(s) || (a.attrs.editor || '').toLowerCase().includes(s) || (a.cdp || '').toLowerCase().includes(s)) && (!usedBy || usedBy.has(a.id));

  const districts = useMemo(() => {
    const map = new Map<string, { block: Obj | null; apps: Obj[] }>();
    for (const b of graph.of('block')) map.set(String(b.id), { block: b, apps: [] });
    for (const a of apps) {
      const b = graph.blockOf(a.id);
      const k = b ? String(b.id) : 'none';
      if (!map.has(k)) map.set(k, { block: b, apps: [] });
      map.get(k)!.apps.push(a);
    }
    return [...map.values()].filter((d) => d.apps.length || d.block).sort((x, y) => (x.block ? x.block.name : '~').localeCompare(y.block ? y.block.name : '~'));
  }, [apps, graph]);

  const flowCount = (id: number) => (graph.out.get(id) || []).filter((l) => l.kind === 'flux').length + (graph.inc.get(id) || []).filter((l) => l.kind === 'flux').length;

  const exportCsv = () => {
    const rows: any[][] = [['Bloc', 'Application', 'Description', 'Éditeur', 'Hébergement', 'Technologie', 'Exposition', 'Utilisateurs', 'Responsable technique', 'Référent fonctionnel', 'Chef de projet (MagApp)',
      'C', 'I', 'D', 'T', 'RTO', 'RPO', 'Entité responsable', 'Entités utilisatrices', 'Bases de données', 'Serveurs', 'Flux', 'Cycle de vie']];
    for (const d of districts) for (const a of d.apps) {
      rows.push([d.block?.name || '', a.name, stripHtml(a.attrs.description), a.attrs.editor, hosting(a.attrs), a.attrs.technology, a.attrs.external, a.attrs.users, a.attrs.responsible, a.attrs.functional_referent, a.cdp,
        a.attrs.security_need_c, a.attrs.security_need_i, a.attrs.security_need_a, a.attrs.security_need_t, fmtMinutes(a.attrs.rto), fmtMinutes(a.attrs.rpo),
        graph.targets(a.id, 'entite_resp').map((x) => x.name).join(', '), graph.targets(a.id, 'utilise_par').map((x) => x.name).join(', '),
        graph.targets(a.id, 'utilise_bdd').map((x) => x.name).join(', '), graph.targets(a.id, 'heberge_sur').map((x) => x.name).join(', '), flowCount(a.id), a.attrs.lifecycle]);
    }
    downloadCsv(`applications-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  const legend = mode === 'dict'
    ? [0, 1, 2, 3, 4].map((v) => ({ label: LEVEL_LABELS[v] === '—' ? 'Non évalué' : LEVEL_LABELS[v], bg: LEVEL_COLORS[v], fg: LEVEL_FG[v] }))
    : categories.map((c) => ({ label: c, ...(c === 'Non renseigné' ? { bg: '#f1f5f9', fg: '#64748b' } : { bg: CAT_COLORS[categories.indexOf(c) % CAT_COLORS.length] + '22', fg: CAT_COLORS[categories.indexOf(c) % CAT_COLORS.length] }) }));

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer : application, éditeur, chef de projet…" style={{ ...input, width: 280 }} />
        <select value={entity} onChange={(e) => setEntity(e.target.value)} style={input}>
          <option value="">Toutes les directions / entités</option>
          {entities.map((e) => <option key={e.id} value={e.id}>Utilisées par : {e.name}</option>)}
        </select>
        <span style={{ fontSize: 12, color: '#64748b' }}>Couleur :</span>
        <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} style={input}>{MODES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select>
        <label style={{ fontSize: 12, color: '#475569' }}><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> applications décommissionnées</label>
        <span style={{ flex: 1 }} />
        <button type="button" style={btn()} onClick={exportCsv}><Download size={14} /> Inventaire CSV</button>
        {(meta.me.admin || meta.me.cdp_apps.length > 0) && <button type="button" style={btn(true)} onClick={() => setCreating(true)}><Plus size={14} /> Application</button>}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
        {legend.map((l) => <span key={l.label} style={{ fontSize: 11, fontWeight: 700, borderRadius: 6, padding: '2px 8px', background: l.bg, color: l.fg, border: `1px solid ${l.fg}33` }}>{l.label}</span>)}
      </div>

      <div style={{ columns: '340px', columnGap: 12 }}>
        {districts.map((d) => {
          const shown = d.apps.filter(visible);
          if (!shown.length && (s || usedBy)) return null;
          return (
            <div key={d.block?.id ?? 'none'} style={{ ...card, breakInside: 'avoid', marginBottom: 12, padding: 10, background: d.block ? '#fff' : '#fffbeb' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                {d.block ? <button type="button" onClick={() => openObject(d.block!.id)} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontWeight: 800, fontSize: 13.5, color: '#4c1d95' }}>{d.block.name}</button>
                  : <span style={{ fontWeight: 800, fontSize: 13.5, color: '#854d0e' }}>Sans bloc fonctionnel</span>}
                <span style={{ fontSize: 11, color: '#94a3b8' }}>{shown.length} app.</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {shown.map((a) => {
                  const c = colorOf(a); const nf = flowCount(a.id); const nd = graph.g.doc_counts[a.id] || 0;
                  return (
                    <button key={a.id} type="button" onClick={() => openObject(a.id)}
                      title={`${a.name}\n${a.attrs.editor ? 'Éditeur : ' + a.attrs.editor + '\n' : ''}${a.cdp ? 'Chef de projet : ' + a.cdp + '\n' : ''}${hosting(a.attrs)} · ${a.attrs.technology || ''}`}
                      style={{ border: `1px solid ${c.fg}55`, background: c.bg, color: '#0f172a', borderRadius: 8, padding: '5px 8px', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, textDecoration: a.archived ? 'line-through' : 'none', opacity: a.archived ? 0.6 : 1 }}>
                      {a.magapp_icon && /^(https?:|\/)/.test(a.magapp_icon) ? <img src={a.magapp_icon} alt="" style={{ width: 14, height: 14, objectFit: 'contain' }} /> : null}
                      {a.name}
                      {nf > 0 && <span title={`${nf} flux`} style={{ display: 'inline-flex', alignItems: 'center', fontSize: 10, color: '#0369a1' }}><GitBranch size={10} />{nf}</span>}
                      {nd > 0 && <span title={`${nd} document(s)`} style={{ display: 'inline-flex', alignItems: 'center', fontSize: 10, color: '#475569' }}><FileText size={10} />{nd}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {creating && <NouvelObjet type="application" onClose={() => setCreating(false)} />}
    </div>
  );
}
