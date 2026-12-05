import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Download, Plus } from 'lucide-react';
import { useCarto, card, input, btn, td, th, ObjLink, TypeIcon, downloadCsv, stripHtml, LevelBadge, maxDict } from './shared';
import NouvelObjet from './NouvelObjet';
import { INDISPONIBLE, IrsBadge, LegendeIrs, statutDe, useIrsStatuts } from './irsRendu';

/** Référentiel : liste de tous les objets d'un type, colonnes = champs du registre. */
export default function Referentiel() {
  const { meta, graph, token } = useCarto();
  const [type, setType] = useState('application');
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [apps, setApps] = useState<any[] | null>(null);
  const t = meta.types.find((x) => x.key === type)!;
  // Serveurs : vus ou non dans Studio IRS (badge + filtre)
  const estServeur = type === 'logical_server' || type === 'physical_server';
  const statuts = useIrsStatuts(token, estServeur);
  const [irs, setIrs] = useState('');
  const statutIrs = (o: any) => (o.archived ? 'archive' : statutDe(statuts, o)?.statut || 'inconnu');
  const irsOk = !!statuts && statuts !== INDISPONIBLE;

  // Pour les applications : complétude calculée côté serveur
  useEffect(() => {
    if (type !== 'application') return;
    axios.get(`/api/carto/objects?type=application${archived ? '&archived=1' : ''}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => setApps(r.data)).catch(() => setApps([]));
  }, [type, archived, graph]);

  const cols = t.fields.filter((f) => !['html', 'textarea'].includes(f.kind)).slice(0, 7);
  const rows = useMemo(() => {
    const base = type === 'application' && apps ? apps.map((a) => ({ ...a, cdp: a.project_manager_name })) : graph.of(type, archived);
    const s = q.trim().toLowerCase();
    return base.filter((o: any) => (!s || o.name.toLowerCase().includes(s) || JSON.stringify(o.attrs).toLowerCase().includes(s))
      && (!estServeur || !irs || !irsOk || statutIrs(o) === irs));
  }, [type, apps, graph, archived, q, estServeur, irs, statuts]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = () => downloadCsv(`${t.plural.toLowerCase().replace(/\W+/g, '-')}.csv`, [
    ['Nom', ...t.fields.map((f) => f.label), ...(type === 'application' ? ['Chef de projet', 'Complétude %'] : [])],
    ...rows.map((o: any) => [o.name, ...t.fields.map((f) => (f.kind === 'html' ? stripHtml(o.attrs[f.key]) : o.attrs[f.key])), ...(type === 'application' ? [o.cdp, o.completeness] : [])]),
  ]);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '230px minmax(0,1fr)', gap: 12 }}>
      <div style={{ ...card, padding: 8, alignSelf: 'start' }}>
        {meta.layers.map((l) => (
          <div key={l.key} style={{ marginBottom: 6 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, color: l.color, textTransform: 'uppercase', padding: '4px 6px' }}>{l.label}</div>
            {meta.types.filter((x) => x.layer === l.key).map((x) => (
              <button key={x.key} type="button" onClick={() => { setType(x.key); setQ(''); setIrs(''); }}
                style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', border: 'none', borderRadius: 6, padding: '4px 8px', cursor: 'pointer', fontSize: 12.5, textAlign: 'left', background: type === x.key ? `${x.color}18` : 'transparent', fontWeight: type === x.key ? 700 : 400, color: '#1e293b' }}>
                <TypeIcon name={x.icon} color={x.color} size={13} /><span style={{ flex: 1 }}>{x.plural}</span><span style={{ fontSize: 11, color: '#94a3b8' }}>{graph.of(x.key).length}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div style={{ ...card, overflow: 'hidden' }}>
        <div style={{ display: 'flex', gap: 8, padding: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}><TypeIcon name={t.icon} color={t.color} size={16} />{t.plural}</strong>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer (toutes colonnes)…" style={{ ...input, width: 240 }} />
          <label style={{ fontSize: 12 }}><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> inclure les archivés</label>
          {estServeur && (
            <select value={irs} onChange={(e) => setIrs(e.target.value)} style={input} title="Serveurs vus ou non dans Studio IRS">
              <option value="">Studio IRS : tous</option>
              <option value="vu">Vus dans Studio IRS{irsOk ? ` (${graph.of(type, archived).filter((o) => statutIrs(o) === 'vu').length})` : ''}</option>
              <option value="absent">Absents de Studio IRS{irsOk ? ` (${graph.of(type, archived).filter((o) => statutIrs(o) === 'absent').length})` : ''}</option>
              <option value="sans_agent">Sans agent{irsOk ? ` (${graph.of(type, archived).filter((o) => statutIrs(o) === 'sans_agent').length})` : ''}</option>
            </select>
          )}
          <span style={{ flex: 1, fontSize: 12, color: '#94a3b8' }}>{rows.length} élément(s)</span>
          <button type="button" style={btn()} onClick={exportCsv}><Download size={14} /> CSV</button>
          {(meta.me.admin || ['application', 'service', 'module', 'database'].includes(type)) && <button type="button" style={btn(true)} onClick={() => setCreating(true)}><Plus size={14} /> {t.label}</button>}
        </div>
        {estServeur && <LegendeIrs style={{ padding: '0 10px 8px' }} />}
        <div style={{ maxHeight: '70vh', overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <th style={th}>Nom</th>
              {estServeur && <th style={th}>Studio IRS</th>}
              {type === 'application' && <><th style={th}>Chef de projet</th><th style={th}>DICT</th><th style={th}>Complétude</th></>}
              {cols.map((f) => <th key={f.key} style={th}>{f.label}</th>)}
            </tr></thead>
            <tbody>{rows.map((o: any) => (
              <tr key={o.id}>
                <td style={td}><ObjLink o={o} showIcon={false} /></td>
                {estServeur && <td style={{ ...td, whiteSpace: 'nowrap' }}>{o.archived ? '' : <IrsBadge s={statuts ? statutDe(statuts, o) : undefined} court />}</td>}
                {type === 'application' && <>
                  <td style={td}>{o.cdp || <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                  <td style={td}><LevelBadge v={maxDict(o.attrs)} /></td>
                  <td style={td} title={(o.missing || []).join(', ')}>{o.completeness !== undefined && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 50, height: 6, background: '#f1f5f9', borderRadius: 3, display: 'inline-block' }}><span style={{ display: 'block', width: `${o.completeness}%`, height: 6, borderRadius: 3, background: o.completeness >= 75 ? '#16a34a' : o.completeness >= 50 ? '#f59e0b' : '#ef4444' }} /></span>{o.completeness}%</span>}</td>
                </>}
                {cols.map((f) => <td key={f.key} style={td}>{f.kind === 'bool' ? (o.attrs[f.key] ? 'oui' : '') : f.kind === 'level' ? <LevelBadge v={Number(o.attrs[f.key]) || 0} /> : f.kind === 'date' && o.attrs[f.key] ? new Date(o.attrs[f.key]).toLocaleDateString('fr-FR') : String(o.attrs[f.key] ?? '')}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </div>
      {creating && <NouvelObjet type={type} onClose={() => setCreating(false)} />}
    </div>
  );
}
