import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import OngletStudioIrs, { BadgeServeurIrs } from './OngletStudioIrs';
import { Archive, ArchiveRestore, Copy, Eye, EyeOff, ExternalLink, GitBranch, KeyRound, Lock, LockOpen, Pencil, Plus, Save, Trash2, X, Zap, AlertTriangle, Send } from 'lucide-react';
import { MiniRichEditor } from '../../components/MiniRichEditor';
import { useCarto, input, btn, pill, LevelBadge, LEVEL_LABELS, fmtMinutes, fmtDate, fmtDateTime, TypeIcon, ObjLink, linkBtn, Empty, stripHtml } from './shared';
import type { FieldDef, RelDef } from './shared';
import ObjectPicker from './ObjectPicker';
import DocumentForm from './DocumentForm';
import { DocCard } from './VueDocuments';

/** Assainit le HTML hérité de Mercator avant affichage (pas de script, pas d'attribut on*, pas de javascript:). */
function sanitize(html: string) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,form,link,meta').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => [...el.attributes].forEach((a) => {
    if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value) || a.name === 'style') el.removeAttribute(a.name);
  }));
  return doc.body.innerHTML;
}

const MINUTE_PRESETS = [[0, '—'], [60, '1 h'], [240, '4 h'], [480, '8 h'], [1440, '1 jour'], [2880, '2 jours'], [4320, '3 jours'], [10080, '1 semaine'], [43200, '1 mois']] as const;

function FieldValue({ f, v }: { f: FieldDef; v: any }) {
  if (v === undefined || v === null || v === '') return <span style={{ color: '#cbd5e1' }}>—</span>;
  switch (f.kind) {
    case 'level': return <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><LevelBadge v={Number(v)} /> {LEVEL_LABELS[Number(v)]}</span>;
    case 'bool': return <span>{v ? 'Oui' : 'Non'}</span>;
    case 'date': return <span>{fmtDate(v)}</span>;
    case 'minutes': return <span>{fmtMinutes(v)}</span>;
    case 'html': return <div className="carto-html" dangerouslySetInnerHTML={{ __html: sanitize(String(v)) }} />;
    case 'url': return /^https?:/.test(String(v)) ? <a href={v} target="_blank" rel="noreferrer">{String(v)} <ExternalLink size={11} /></a> : <span style={{ wordBreak: 'break-all' }}>{String(v)}</span>;
    case 'textarea': return <span style={{ whiteSpace: 'pre-wrap' }}>{String(v)}</span>;
    default: return <span>{String(v)}</span>;
  }
}

export function FieldInput({ f, v, onChange }: { f: FieldDef; v: any; onChange: (v: any) => void }) {
  const st = { ...input, width: '100%', boxSizing: 'border-box' as const };
  switch (f.kind) {
    case 'level': return <select value={v ?? 0} onChange={(e) => onChange(Number(e.target.value))} style={st}>{[0, 1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} — {n === 0 ? 'Non évalué' : LEVEL_LABELS[n]}</option>)}</select>;
    case 'bool': return <select value={v === true ? '1' : v === false ? '0' : ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === '1')} style={st}><option value="">—</option><option value="1">Oui</option><option value="0">Non</option></select>;
    case 'date': return <input type="date" value={v ? String(v).slice(0, 10) : ''} onChange={(e) => onChange(e.target.value)} style={st} />;
    case 'number': return <input type="number" value={v ?? ''} onChange={(e) => onChange(e.target.value)} style={st} />;
    case 'minutes': return (
      <div style={{ display: 'flex', gap: 6 }}>
        <select value={MINUTE_PRESETS.some(([m]) => m === Number(v || 0)) ? Number(v || 0) : 'x'} onChange={(e) => e.target.value !== 'x' && onChange(Number(e.target.value))} style={{ ...st, width: 130 }}>
          {MINUTE_PRESETS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}<option value="x">Autre…</option>
        </select>
        <input type="number" value={v ?? ''} onChange={(e) => onChange(e.target.value)} style={{ ...st, width: 110 }} title="En minutes" placeholder="minutes" />
      </div>);
    case 'select': return (
      <>
        <input list={`dl-${f.key}`} value={v ?? ''} onChange={(e) => onChange(e.target.value)} style={st} placeholder={f.allowFree ? 'Choisir ou saisir…' : 'Choisir…'} />
        <datalist id={`dl-${f.key}`}>{(f.options || []).map((o) => <option key={o} value={o} />)}</datalist>
      </>);
    case 'html': return <MiniRichEditor value={v || ''} onChange={onChange} minHeight={90} />;
    case 'textarea': return <textarea value={v ?? ''} onChange={(e) => onChange(e.target.value)} rows={3} style={{ ...st, resize: 'vertical' }} />;
    default: return <input value={v ?? ''} onChange={(e) => onChange(e.target.value)} style={st} />;
  }
}

type Tab = 'fiche' | 'relations' | 'flux' | 'documents' | 'contrats' | 'comptes' | 'studio-irs' | 'impact' | 'journal' | 'mercator';

export default function FicheObjet({ id, onClose }: { id: number; onClose: () => void }) {
  const { token, typeOf, meta, reload } = useCarto();
  const [o, setO] = useState<any>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('fiche');
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState<{ name: string; attrs: Record<string, any> }>({ name: '', attrs: {} });
  const [saving, setSaving] = useState(false);
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const load = useCallback(() => axios.get(`/api/carto/objects/${id}`, auth).then((r) => { setO(r.data); setError(''); }).catch((e) => setError(e.response?.data?.message || 'Fiche introuvable')), [id, auth]);
  useEffect(() => { setO(null); setEdit(false); setTab('fiche'); load(); }, [id]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !edit) onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [edit, onClose]);

  const t = o ? typeOf(o.type) : null;
  const refresh = () => { load(); reload(); };
  const startEdit = () => { setDraft({ name: o.name, attrs: { ...o.attrs } }); setEdit(true); setTab('fiche'); };
  const save = async () => {
    setSaving(true);
    try { await axios.put(`/api/carto/objects/${o.id}`, draft, auth); setEdit(false); refresh(); } catch (e: any) { alert(e.response?.data?.message || 'Enregistrement impossible'); } finally { setSaving(false); }
  };
  const toggleArchive = async () => {
    if (!o.archived && !window.confirm(`Archiver « ${o.name} » ? Il n'apparaîtra plus dans les vues (restauration possible).`)) return;
    await axios.post(`/api/carto/objects/${o.id}/archive`, { archived: !o.archived }, auth); refresh();
  };
  const destroy = async () => {
    if (!window.confirm(`Supprimer DÉFINITIVEMENT « ${o.name} », ses liens et ses documents ? Cette action est irréversible.`)) return;
    try { await axios.delete(`/api/carto/objects/${o.id}`, auth); reload(); onClose(); } catch (e: any) { alert(e.response?.data?.message || 'Suppression impossible'); }
  };

  const appLike = o && ['application', 'service', 'module', 'database'].includes(o.type);
  const tabs: [Tab, string, number?][] = o ? [
    ['fiche', 'Fiche'], ['relations', 'Relations', o.links.filter((l: any) => l.kind !== 'flux').length],
    ...(appLike ? [['flux', 'Flux', o.links.filter((l: any) => l.kind === 'flux').length] as [Tab, string, number]] : []),
    ['documents', 'Schémas & documents', o.documents.length],
    ...(o.type === 'application' ? [['contrats', 'Contrats'] as [Tab, string]] : []),
    ...(appLike && o.can_edit ? [['comptes', 'Comptes'] as [Tab, string]] : []),
    ...(['logical_server', 'physical_server'].includes(o.type) ? [['studio-irs', 'Studio IRS'] as [Tab, string]] : []),
    ['impact', 'Analyse d\'impact'], ['journal', 'Journal', o.journal.length],
    ...(o.mercator_raw ? [['mercator', 'Données Mercator'] as [Tab, string]] : []),
  ] : [];

  return (
    <div onClick={() => !edit && onClose()} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.35)', zIndex: 2500, display: 'flex', justifyContent: 'flex-end' }}>
      <style>{'.carto-html p{margin:0 0 4px} .carto-html ul{margin:2px 0;padding-left:18px}'}</style>
      <aside onClick={(e) => e.stopPropagation()} style={{ width: 'min(920px, 100vw)', height: '100%', background: '#fff', boxShadow: '-10px 0 30px rgba(15,23,42,.2)', display: 'flex', flexDirection: 'column' }}>
        {error && <div style={{ padding: 20, color: '#991b1b' }}>{error} <button type="button" style={btn()} onClick={onClose}>Fermer</button></div>}
        {!o && !error && <div style={{ padding: 30, color: '#94a3b8' }}>Chargement…</div>}
        {o && (
          <>
            <header style={{ padding: '14px 18px 0', borderBottom: '1px solid #e2e8f0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 38, height: 38, borderRadius: 10, background: `${t?.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><TypeIcon name={t?.icon} color={t?.color} size={20} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 11, color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>{t?.label}{o.archived && <span style={{ ...pill('#991b1b', '#fee2e2'), marginLeft: 6 }}>archivé</span>}{o.attrs?.vibecoded && <span title={o.attrs.repository || 'dépôt non renseigné'} style={{ ...pill('#6d28d9', '#ede9fe'), marginLeft: 6 }}>vibecodée</span>}
                    {['logical_server', 'physical_server'].includes(o.type) && <span style={{ marginLeft: 6, textTransform: 'none', cursor: 'pointer' }} onClick={() => setTab('studio-irs')}><BadgeServeurIrs id={o.id} type={o.type} /></span>}</div>
                  {edit ? <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} style={{ ...input, fontSize: 18, fontWeight: 800, width: '100%' }} />
                    : <div style={{ fontSize: 19, fontWeight: 800, color: '#0f172a' }}>{o.name}</div>}
                </div>
                {o.can_edit && !edit && <button type="button" style={btn(true)} onClick={startEdit}><Pencil size={14} /> Modifier</button>}
                {edit && <><button type="button" style={btn()} onClick={() => setEdit(false)}>Annuler</button><button type="button" style={btn(true)} disabled={saving} onClick={save}><Save size={14} /> Enregistrer</button></>}
                {o.can_edit && !edit && <button type="button" title={o.archived ? 'Restaurer' : 'Archiver'} style={btn()} onClick={toggleArchive}>{o.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}</button>}
                {meta.me.admin && o.archived && !edit && <button type="button" title="Supprimer définitivement" style={btn()} onClick={destroy}><Trash2 size={14} color="#991b1b" /></button>}
                <button type="button" onClick={onClose} aria-label="Fermer" style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 4 }}><X size={18} /></button>
              </div>
              {o.completeness && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 12 }}>
                  <span style={{ color: '#64748b' }}>Complétude</span>
                  <div style={{ width: 140, height: 7, background: '#f1f5f9', borderRadius: 4 }}><div style={{ width: `${o.completeness.score}%`, height: 7, borderRadius: 4, background: o.completeness.score >= 75 ? '#16a34a' : o.completeness.score >= 50 ? '#f59e0b' : '#ef4444' }} /></div>
                  <strong>{o.completeness.score} %</strong>
                  {o.completeness.missing.length > 0 && <span style={{ color: '#94a3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={o.completeness.missing.join(', ')}>— à renseigner : {o.completeness.missing.join(', ')}</span>}
                </div>
              )}
              <nav style={{ display: 'flex', gap: 14, marginTop: 10, overflowX: 'auto' }}>
                {tabs.map(([k, l, n]) => (
                  <button key={k} type="button" onClick={() => setTab(k)} disabled={edit && k !== 'fiche'}
                    style={{ border: 'none', background: 'none', padding: '6px 0', cursor: 'pointer', fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', color: tab === k ? t?.color : '#64748b', borderBottom: `3px solid ${tab === k ? t?.color : 'transparent'}`, opacity: edit && k !== 'fiche' ? 0.4 : 1 }}>
                    {l}{n ? <span style={{ fontSize: 11, color: '#94a3b8' }}> {n}</span> : null}
                  </button>
                ))}
              </nav>
            </header>
            <div style={{ flex: 1, overflowY: 'auto', padding: 18 }}>
              {tab === 'fiche' && <OngletFiche o={o} edit={edit} draft={draft} setDraft={setDraft} refresh={refresh} />}
              {tab === 'relations' && <OngletRelations o={o} refresh={refresh} />}
              {tab === 'flux' && <OngletFlux o={o} refresh={refresh} />}
              {tab === 'documents' && <OngletDocuments o={o} refresh={refresh} />}
              {tab === 'contrats' && <OngletContrats o={o} refresh={refresh} />}
              {tab === 'comptes' && <OngletComptes o={o} refresh={refresh} />}
              {tab === 'studio-irs' && <OngletStudioIrs o={o} refresh={refresh} />}
              {tab === 'impact' && <OngletImpact o={o} />}
              {tab === 'journal' && <OngletJournal o={o} refresh={refresh} />}
              {tab === 'mercator' && <OngletMercator o={o} />}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

// ── Fiche : champs groupés + bloc MagApp ───────────────────────────────────
function OngletFiche({ o, edit, draft, setDraft, refresh }: any) {
  const { typeOf, meta, token } = useCarto();
  const t = typeOf(o.type)!;
  const attrs = edit ? draft.attrs : o.attrs;
  const groups = useMemo(() => { const m = new Map<string, FieldDef[]>(); for (const f of t.fields) { const g = f.group || 'Informations'; if (!m.has(g)) m.set(g, []); m.get(g)!.push(f); } return [...m.entries()]; }, [t]);
  const known = new Set(t.fields.map((f) => f.key));
  const extra = Object.entries(o.attrs).filter(([k, v]) => !known.has(k) && v !== null && v !== '');
  const [mags, setMags] = useState<any[] | null>(null);
  const linkMagapp = async (mid: string) => {
    await axios.put(`/api/carto/objects/${o.id}`, { magapp_app_id: mid ? Number(mid) : null }, { headers: { Authorization: `Bearer ${token}` } }); refresh();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {o.type === 'application' && (
        <section style={{ border: '1px solid #e9d5ff', background: '#faf5ff', borderRadius: 10, padding: 12, fontSize: 12.5 }}>
          <div style={{ fontWeight: 800, color: '#6d28d9', fontSize: 12, textTransform: 'uppercase', marginBottom: 6 }}>Dans MagApp</div>
          {o.magapp ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 14px' }}>
              <span style={{ color: '#64748b' }}>Application</span><span><b>{o.magapp.name}</b>{o.magapp.category ? ` · ${o.magapp.category}` : ''}{o.magapp.dsi_only ? ' · réservée DSI' : ''}</span>
              <span style={{ color: '#64748b' }}>Chef de projet</span><span>{o.magapp.project_manager_name || <span style={{ color: '#c2410c' }}>non désigné</span>}</span>
              {o.magapp.url && <><span style={{ color: '#64748b' }}>Accès</span><a href={o.magapp.url} target="_blank" rel="noreferrer">{o.magapp.url} <ExternalLink size={11} /></a></>}
              {o.magapp.url_test && <><span style={{ color: '#64748b' }}>Recette</span><a href={o.magapp.url_test} target="_blank" rel="noreferrer">{o.magapp.url_test}</a></>}
              {o.magapp.clicks_90d !== undefined && <><span style={{ color: '#64748b' }}>Usage</span><span>{o.magapp.clicks_90d} ouverture(s) via MagApp sur 90 jours</span></>}
              {o.magapp.is_maintenance ? <><span style={{ color: '#64748b' }}>État</span><span style={{ color: '#c2410c' }}>en maintenance</span></> : null}
              <span /><a href="/admin/magapp" style={{ fontSize: 11.5 }}>Modifier dans l'administration MagApp →</a>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ color: '#854d0e' }}>Non rattachée à MagApp : pas de chef de projet, pas d'édition par un CdP.</span>
              {meta.me.admin && (mags === null
                ? <button type="button" style={btn()} onClick={() => axios.get('/api/carto/magapp-apps', { headers: { Authorization: `Bearer ${token}` } }).then((r) => setMags(r.data.filter((m: any) => !m.carto_id)))}>Rattacher…</button>
                : <select onChange={(e) => linkMagapp(e.target.value)} style={input} defaultValue=""><option value="">Choisir l'application MagApp…</option>{mags.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>)}
            </div>
          )}
        </section>
      )}

      {groups.map(([g, fields]) => (
        <section key={g}>
          <div style={{ fontWeight: 800, fontSize: 12, color: t.color, textTransform: 'uppercase', marginBottom: 8, borderBottom: `1px solid ${t.color}33`, paddingBottom: 4 }}>{g}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '10px 18px' }}>
            {fields.map((f) => {
              const wide = ['html', 'textarea'].includes(f.kind);
              return (
                <div key={f.key} style={{ gridColumn: wide ? '1 / -1' : undefined, fontSize: 13 }}>
                  <div style={{ fontSize: 11, color: '#64748b', marginBottom: 3 }}>{f.label}{f.help && edit ? <span style={{ color: '#94a3b8' }}> — {f.help}</span> : null}</div>
                  {edit ? <FieldInput f={f} v={attrs[f.key]} onChange={(v) => setDraft({ ...draft, attrs: { ...draft.attrs, [f.key]: v } })} /> : <FieldValue f={f} v={attrs[f.key]} />}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {extra.length > 0 && (
        <section>
          <div style={{ fontWeight: 800, fontSize: 12, color: '#64748b', textTransform: 'uppercase', marginBottom: 6 }}>Autres informations</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '3px 14px', fontSize: 12.5 }}>
            {extra.map(([k, v]) => <Fragment key={k}><span style={{ color: '#64748b' }}>{k}</span><span>{typeof v === 'object' ? JSON.stringify(v) : stripHtml(v)}</span></Fragment>)}
          </div>
        </section>
      )}
      <div style={{ fontSize: 11, color: '#94a3b8' }}>Créé le {fmtDateTime(o.created_at)} par {o.created_by || '—'} · modifié le {fmtDateTime(o.updated_at)} par {o.updated_by || '—'}{o.mercator_id ? ` · issu de Mercator (#${o.mercator_id})` : ''}</div>
    </div>
  );
}

// ── Relations (hors flux) ──────────────────────────────────────────────────
function OngletRelations({ o, refresh }: any) {
  const { meta, token } = useCarto();
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const outRels = meta.relations.filter((r) => !r.isFlow && r.from.includes(o.type));
  const inRels = meta.relations.filter((r) => !r.isFlow && r.to.includes(o.type));
  const add = async (rel: RelDef, other: number, dir: 'out' | 'in') => {
    try { await axios.post('/api/carto/links', dir === 'out' ? { kind: rel.kind, source_id: o.id, target_id: other } : { kind: rel.kind, source_id: other, target_id: o.id }, auth); refresh(); }
    catch (e: any) { alert(e.response?.data?.message || 'Ajout impossible'); }
  };
  const remove = async (l: any) => { if (window.confirm(`Retirer « ${l.other_name} » ?`)) { await axios.delete(`/api/carto/links/${l.id}`, auth).catch((e) => alert(e.response?.data?.message)); refresh(); } };

  const Block = ({ rel, dir }: { rel: RelDef; dir: 'out' | 'in' }) => {
    const items = o.links.filter((l: any) => l.kind === rel.kind && l.dir === dir);
    const [adding, setAdding] = useState(false);
    if (!items.length && !o.can_edit) return null;
    return (
      <div style={{ borderBottom: '1px solid #f1f5f9', padding: '8px 0' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: '#475569' }}>
          {dir === 'out' ? rel.label : rel.inverse} <span style={{ color: '#94a3b8', fontWeight: 400 }}>{items.length || ''}</span>
          {o.can_edit && !adding && <button type="button" onClick={() => setAdding(true)} style={{ ...linkBtn, fontSize: 11.5 }}><Plus size={12} /> ajouter</button>}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 5 }}>
          {items.map((l: any) => (
            <span key={l.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid #e2e8f0', borderRadius: 7, padding: '2px 4px 2px 8px', fontSize: 12.5, background: '#f8fafc' }}>
              <ObjLink o={{ id: l.other_id, name: l.other_name, type: l.other_type, archived: l.other_archived }} />
              {o.can_edit && <button type="button" title="Retirer" onClick={() => remove(l)} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 1 }}><X size={12} color="#94a3b8" /></button>}
            </span>
          ))}
        </div>
        {adding && (
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <ObjectPicker types={dir === 'out' ? rel.to : rel.from} value={null} exclude={[o.id, ...items.map((l: any) => l.other_id)]} onChange={(x) => { if (x) { setAdding(false); add(rel, x.id, dir); } }} placeholder={`Rechercher (${dir === 'out' ? rel.to.length : rel.from.length} type(s) possibles)…`} />
            <button type="button" style={btn()} onClick={() => setAdding(false)}>Annuler</button>
          </div>
        )}
      </div>
    );
  };
  return (
    <div>
      {outRels.map((r) => <Block key={'o' + r.kind} rel={r} dir="out" />)}
      {inRels.map((r) => <Block key={'i' + r.kind} rel={r} dir="in" />)}
      {!outRels.length && !inRels.length && <Empty>Aucune relation possible pour ce type d'objet.</Empty>}
    </div>
  );
}

// ── Flux ──────────────────────────────────────────────────────────────────
function OngletFlux({ o, refresh }: any) {
  const { relOf, token } = useCarto();
  const rel = relOf('flux')!;
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const [form, setForm] = useState<any>(null); // { id?, dir, other, attrs }
  const flows = o.links.filter((l: any) => l.kind === 'flux');
  const save = async () => {
    try {
      if (form.id) await axios.put(`/api/carto/links/${form.id}`, { attrs: form.attrs }, auth);
      else {
        if (!form.other) { alert('Choisissez l\'autre extrémité du flux'); return; }
        await axios.post('/api/carto/links', form.dir === 'out' ? { kind: 'flux', source_id: o.id, target_id: form.other, attrs: form.attrs } : { kind: 'flux', source_id: form.other, target_id: o.id, attrs: form.attrs }, auth);
      }
      setForm(null); refresh();
    } catch (e: any) { alert(e.response?.data?.message || 'Enregistrement impossible'); }
  };
  const del = async (l: any) => { if (window.confirm('Supprimer ce flux ?')) { await axios.delete(`/api/carto/links/${l.id}`, auth); refresh(); } };

  const Table = ({ dir }: { dir: 'out' | 'in' }) => {
    const list = flows.filter((l: any) => l.dir === dir);
    return (
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 12.5, color: '#0369a1', marginBottom: 6 }}>
          {dir === 'out' ? `Flux sortants — « ${o.name} » envoie vers` : `Flux entrants — « ${o.name} » reçoit de`} ({list.length})
          {o.can_edit && <button type="button" style={{ ...linkBtn, fontSize: 11.5 }} onClick={() => setForm({ dir, other: null, attrs: {} })}><Plus size={12} /> ajouter</button>}
        </div>
        {list.map((l: any) => (
          <div key={l.id} style={{ display: 'flex', gap: 10, alignItems: 'start', border: '1px solid #e2e8f0', borderRadius: 8, padding: '7px 10px', marginBottom: 6, fontSize: 12.5 }}>
            <GitBranch size={14} color="#0369a1" style={{ marginTop: 2 }} />
            <div style={{ flex: 1 }}>
              <div><ObjLink o={{ id: l.other_id, name: l.other_name, type: l.other_type, archived: l.other_archived }} /> {l.attrs.bidirectional && <span title="bidirectionnel">⇄</span>} <b style={{ marginLeft: 6 }}>{l.attrs.name}</b></div>
              {l.attrs.description && l.attrs.description !== l.attrs.name && <div style={{ color: '#475569' }}>{l.attrs.description}</div>}
              <div style={{ color: '#64748b', fontSize: 11.5 }}>{[l.attrs.nature, l.attrs.protocol, l.attrs.frequency].filter(Boolean).join(' · ')}</div>
            </div>
            {l.attrs.crypted ? <Lock size={13} color="#16a34a" /> : <LockOpen size={13} color="#cbd5e1" />}
            {o.can_edit && <><button type="button" style={{ border: 'none', background: 'none', cursor: 'pointer' }} onClick={() => setForm({ id: l.id, dir, other: l.other_id, attrs: { ...l.attrs } })}><Pencil size={13} /></button>
              <button type="button" style={{ border: 'none', background: 'none', cursor: 'pointer' }} onClick={() => del(l)}><Trash2 size={13} color="#94a3b8" /></button></>}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div>
      <Table dir="out" /><Table dir="in" />
      {form && (
        <div style={{ border: '2px solid #bae6fd', borderRadius: 10, padding: 12, background: '#f0f9ff', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <strong style={{ fontSize: 13 }}>{form.id ? 'Modifier le flux' : form.dir === 'out' ? 'Nouveau flux sortant' : 'Nouveau flux entrant'}</strong>
          {!form.id && <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>{form.dir === 'out' ? 'Vers' : 'Depuis'} <ObjectPicker types={rel.from} value={form.other} exclude={[o.id]} onChange={(x) => setForm({ ...form, other: x?.id ?? null })} /></div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 8 }}>
            {(rel.fields || []).map((f) => (
              <label key={f.key} style={{ fontSize: 11.5, color: '#475569', gridColumn: f.kind === 'textarea' ? '1 / -1' : undefined }}>{f.label}
                <FieldInput f={f} v={form.attrs[f.key]} onChange={(v) => setForm({ ...form, attrs: { ...form.attrs, [f.key]: v } })} />
              </label>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><button type="button" style={btn()} onClick={() => setForm(null)}>Annuler</button><button type="button" style={btn(true)} onClick={save}>Enregistrer</button></div>
        </div>
      )}
    </div>
  );
}

// ── Documents ──────────────────────────────────────────────────────────────
function OngletDocuments({ o, refresh }: any) {
  const { token } = useCarto();
  const [adding, setAdding] = useState(false);
  const del = async (d: any) => { if (window.confirm(`Supprimer « ${d.title} » ?`)) { await axios.delete(`/api/carto/documents/${d.id}`, { headers: { Authorization: `Bearer ${token}` } }); refresh(); } };
  const docs = o.documents.map((d: any) => ({ ...d, object_name: o.name, object_type: o.type }));
  return (
    <div>
      {o.can_edit && <button type="button" style={{ ...btn(true), marginBottom: 12 }} onClick={() => setAdding(true)}><Plus size={14} /> Ajouter un schéma / document</button>}
      {!docs.length && <Empty>Aucun schéma rattaché. Déposez ici les schémas d'architecture (PDF, PowerPoint) de cet élément.</Empty>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
        {docs.map((d: any) => <DocCard key={d.id} d={{ ...d, object_id: null }} all={docs} onDelete={o.can_edit ? () => del(d) : undefined} />)}
      </div>
      {adding && <DocumentForm objectId={o.id} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />}
    </div>
  );
}

// ── Analyse d'impact ───────────────────────────────────────────────────────
function OngletImpact({ o }: any) {
  const { token, typeOf } = useCarto();
  const [r, setR] = useState<any>(null);
  useEffect(() => { axios.get(`/api/carto/objects/${o.id}/impact`, { headers: { Authorization: `Bearer ${token}` } }).then((x) => setR(x.data)).catch(() => setR({ impacted: [], entities: [] })); }, [o.id]);
  if (!r) return <div style={{ color: '#94a3b8' }}>Calcul des dépendances…</div>;
  const apps = r.impacted.filter((x: any) => x.type === 'application');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12.5 }}>
      <div style={{ border: '1px solid #fed7aa', background: '#fff7ed', borderRadius: 10, padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, color: '#9a3412' }}><Zap size={15} /> Si « {o.name} » est indisponible…</div>
        <div style={{ marginTop: 6 }}>
          <b>{apps.length}</b> application(s) impactée(s), <b>{r.impacted.length - apps.length}</b> autre(s) composant(s), <b>{r.entities.length}</b> direction(s) / entité(s) touchée(s).
        </div>
        <div style={{ fontSize: 11.5, color: '#9a3412', marginTop: 4 }}>Calcul transitif sur l'hébergement, les bases de données, les clusters, la localisation et les flux (le destinataire d'un flux dépend de sa source).</div>
      </div>
      {r.entities.length > 0 && <div><div style={{ fontWeight: 700, marginBottom: 4 }}>Entités touchées</div><div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>{r.entities.map((e: any) => <ObjLink key={e.id + e.kind} o={{ ...e, type: 'entity', archived: false }} />)}</div></div>}
      {r.impacted.length === 0 ? <Empty>Aucun élément ne dépend de cet objet dans la cartographie.</Empty> : (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{['Élément impacté', 'Type', 'Niveau', 'Via', 'Disponibilité', 'RTO'].map((h) => <th key={h} style={{ textAlign: 'left', fontSize: 11, color: '#64748b', padding: 6, borderBottom: '1px solid #e2e8f0' }}>{h}</th>)}</tr></thead>
          <tbody>{r.impacted.map((x: any) => (
            <tr key={x.id}>
              <td style={{ padding: 6, borderBottom: '1px solid #f1f5f9' }}><ObjLink o={{ ...x, archived: false }} /></td>
              <td style={{ padding: 6, borderBottom: '1px solid #f1f5f9', color: '#64748b' }}>{typeOf(x.type)?.label}</td>
              <td style={{ padding: 6, borderBottom: '1px solid #f1f5f9' }}>{x.depth === 1 ? 'direct' : `indirect (${x.depth})`}</td>
              <td style={{ padding: 6, borderBottom: '1px solid #f1f5f9', color: '#64748b' }}>{x.via}</td>
              <td style={{ padding: 6, borderBottom: '1px solid #f1f5f9' }}>{x.type === 'application' ? <LevelBadge v={x.dict_a} /> : null}{x.dict_a >= 3 && <AlertTriangle size={12} color="#c2410c" style={{ marginLeft: 4 }} />}</td>
              <td style={{ padding: 6, borderBottom: '1px solid #f1f5f9' }}>{x.rto ? fmtMinutes(x.rto) : ''}</td>
            </tr>))}</tbody>
        </table>
      )}
    </div>
  );
}

// ── Journal : notes + historique des modifications ─────────────────────────
const ACTIONS: Record<string, string> = { create: 'Création', update: 'Modification', archive: 'Archivage', restore: 'Restauration', link: 'Lien ajouté', unlink: 'Lien retiré', note: 'Note', document: 'Document', import: 'Import' };
function OngletJournal({ o, refresh }: any) {
  const { token, meta } = useCarto();
  const [msg, setMsg] = useState('');
  const send = async () => { if (!msg.trim()) return; await axios.post(`/api/carto/objects/${o.id}/notes`, { message: msg }, { headers: { Authorization: `Bearer ${token}` } }); setMsg(''); refresh(); };
  const fieldLabel = (k: string) => meta.types.find((t) => t.key === o.type)?.fields.find((f) => f.key === k)?.label || k;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="Ajouter une note (montée de version, incident, décision…)" style={{ ...input, flex: 1 }} />
        <button type="button" style={btn(true)} onClick={send}><Send size={14} /></button>
      </div>
      {o.journal.map((j: any) => (
        <div key={j.id} style={{ borderLeft: `3px solid ${j.action === 'note' ? '#6d28d9' : '#e2e8f0'}`, paddingLeft: 10, fontSize: 12.5 }}>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>{fmtDateTime(j.at)} · {j.username} · {ACTIONS[j.action] || j.action}</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{j.message}</div>
          {j.diff && j.action === 'update' && (
            <div style={{ fontSize: 11.5, color: '#475569', marginTop: 2 }}>
              {Object.entries(j.diff).map(([k, v]: any) => <div key={k}><b>{fieldLabel(k)}</b> : <span style={{ textDecoration: 'line-through', color: '#94a3b8' }}>{stripHtml(v.avant ?? '∅').slice(0, 80)}</span> → {stripHtml(v.apres ?? '∅').slice(0, 120)}</div>)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Données brutes Mercator (traçabilité de la reprise) ─────────────────────
function OngletMercator({ o }: any) {
  return (
    <div>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>Ligne d'origine de la table Mercator <code>{o.mercator_table}</code> (n° {o.mercator_id}), conservée intégralement lors de la reprise.</div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <tbody>{Object.entries(o.mercator_raw || {}).map(([k, v]) => (
          <tr key={k}><td style={{ padding: '4px 8px', color: '#64748b', borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap', verticalAlign: 'top' }}>{k}</td>
            <td style={{ padding: '4px 8px', borderBottom: '1px solid #f1f5f9', wordBreak: 'break-word' }}>{v === null ? <span style={{ color: '#cbd5e1' }}>null</span> : stripHtml(typeof v === 'object' ? JSON.stringify(v) : v)}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// ── Comptes de l'application (mot de passe chiffré côté serveur, consultation tracée) ──
interface Compte { id: number; kind: string; login: string; has_secret: boolean; url?: string; notes?: string; updated_at: string; updated_by?: string }
function OngletComptes({ o, refresh }: any) {
  const { token } = useCarto();
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const [list, setList] = useState<Compte[] | null>(null);
  const [kinds, setKinds] = useState<string[]>([]);
  const [form, setForm] = useState<any>(null); // { id?, kind, login, password, url, notes, changePassword? }
  const [shown, setShown] = useState<Record<number, string>>({});
  const load = () => axios.get(`/api/carto/objects/${o.id}/accounts`, auth).then((r) => setList(r.data)).catch((e) => { setList([]); alert(e.response?.data?.message || 'Comptes indisponibles'); });
  useEffect(() => { load(); axios.get('/api/carto/account-kinds', auth).then((r) => setKinds(r.data)).catch(() => {}); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [o.id]);

  const hide = (id: number) => setShown((x) => { const y = { ...x }; delete y[id]; return y; });
  const reveal = async (c: Compte) => {
    if (shown[c.id] !== undefined) { hide(c.id); return; }
    try {
      const r = await axios.post(`/api/carto/accounts/${c.id}/reveal`, {}, auth);
      setShown((x) => ({ ...x, [c.id]: r.data.password }));
      setTimeout(() => hide(c.id), 30000); // masqué après 30 s
      refresh();
    } catch (e: any) { alert(e.response?.data?.message || 'Consultation impossible'); }
  };
  const copy = async (c: Compte) => {
    try {
      const pw = shown[c.id] ?? (await axios.post(`/api/carto/accounts/${c.id}/reveal`, {}, auth)).data.password;
      await navigator.clipboard.writeText(pw);
      if (shown[c.id] === undefined) refresh();
    } catch (e: any) { alert(e.response?.data?.message || 'Copie impossible'); }
  };
  const save = async () => {
    const body: any = { kind: form.kind, login: form.login, url: form.url, notes: form.notes };
    if (!form.id || form.changePassword) body.password = form.password || '';
    try {
      if (form.id) await axios.put(`/api/carto/accounts/${form.id}`, body, auth); else await axios.post(`/api/carto/objects/${o.id}/accounts`, body, auth);
      setForm(null); load(); refresh();
    } catch (e: any) { alert(e.response?.data?.message || 'Enregistrement impossible'); }
  };
  const remove = async (c: Compte) => {
    if (!window.confirm(`Supprimer le compte « ${c.login} » ? Le mot de passe enregistré sera perdu.`)) return;
    await axios.delete(`/api/carto/accounts/${c.id}`, auth); load(); refresh();
  };
  const st = { ...input, width: '100%', boxSizing: 'border-box' as const };
  const lbl = { fontSize: 11.5, color: '#475569' };
  const iconBtn = { border: 'none', background: 'none', cursor: 'pointer', padding: 0 };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <KeyRound size={16} color="#6d28d9" />
        <span style={{ flex: 1, color: '#64748b', fontSize: 12 }}>Mots de passe chiffrés, visibles seulement par les administrateurs de la cartographie et le chef de projet. Chaque consultation est inscrite au journal.</span>
        {!form && <button type="button" style={btn(true)} onClick={() => setForm({ kind: 'Administrateur', login: '', password: '', url: '', notes: '' })}><Plus size={14} /> Compte</button>}
      </div>
      {form && (
        <div style={{ border: '1px solid #ddd6fe', background: '#faf5ff', borderRadius: 8, padding: 10, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={lbl}>Type<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} style={st}>{kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label style={lbl}>Identifiant<input value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} style={st} autoComplete="off" /></label>
          <label style={lbl}>Mot de passe
            {form.id && !form.changePassword
              ? <div><button type="button" style={btn()} onClick={() => setForm({ ...form, changePassword: true, password: '' })}>Changer le mot de passe</button></div>
              : <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} style={st} autoComplete="new-password" placeholder={form.id ? 'vide = effacer' : ''} />}
          </label>
          <label style={lbl}>URL de connexion<input value={form.url || ''} onChange={(e) => setForm({ ...form, url: e.target.value })} style={st} /></label>
          <label style={{ ...lbl, gridColumn: '1 / -1' }}>Notes<textarea value={form.notes || ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} style={{ ...st, resize: 'vertical' }} /></label>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button type="button" style={btn()} onClick={() => setForm(null)}>Annuler</button>
            <button type="button" style={btn(true)} onClick={save}><Save size={14} /> Enregistrer</button>
          </div>
        </div>
      )}
      {!list ? <Empty>Chargement…</Empty> : !list.length ? <Empty>Aucun compte enregistré.</Empty> : (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{['Type', 'Identifiant', 'Mot de passe', 'Connexion', ''].map((h) => <th key={h} style={{ textAlign: 'left', fontSize: 11, color: '#64748b', padding: '4px 6px', borderBottom: '1px solid #e2e8f0' }}>{h}</th>)}</tr></thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} style={{ borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' }}>
                <td style={{ padding: 6 }}><span style={pill('#5b21b6', '#ede9fe')}>{c.kind}</span></td>
                <td style={{ padding: 6, fontFamily: 'monospace' }}>{c.login}{c.notes && <div style={{ fontFamily: 'Arial, sans-serif', fontSize: 11, color: '#94a3b8', whiteSpace: 'pre-wrap' }}>{c.notes}</div>}</td>
                <td style={{ padding: 6, fontFamily: 'monospace' }}>
                  {!c.has_secret ? <span style={{ color: '#cbd5e1' }}>—</span> : (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {shown[c.id] !== undefined ? shown[c.id] : '••••••••'}
                      <button type="button" title={shown[c.id] !== undefined ? 'Masquer' : 'Afficher 30 s (tracé au journal)'} onClick={() => reveal(c)} style={iconBtn}>{shown[c.id] !== undefined ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                      <button type="button" title="Copier (tracé au journal)" onClick={() => copy(c)} style={iconBtn}><Copy size={14} /></button>
                    </span>
                  )}
                </td>
                <td style={{ padding: 6, fontSize: 12, wordBreak: 'break-all' }}>{c.url ? (/^https?:/.test(c.url) ? <a href={c.url} target="_blank" rel="noreferrer">{c.url}</a> : c.url) : ''}</td>
                <td style={{ padding: 6, whiteSpace: 'nowrap' }}>
                  <button type="button" title="Modifier" onClick={() => setForm({ ...c, password: '' })} style={{ ...iconBtn, marginRight: 8 }}><Pencil size={14} /></button>
                  <button type="button" title="Supprimer" onClick={() => remove(c)} style={iconBtn}><Trash2 size={14} color="#991b1b" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ── Contrats (module /contrats) liés à l'application ──
interface Contrat { id: number; objet: string; raison_sociale: string; tiers?: string; type_contrat?: string; marche_contrat?: string; date_debut?: string; date_fin?: string; statut?: string; montant_2026?: number; prevision_2026?: number; source?: 'carto' | 'contrats' }
function OngletContrats({ o, refresh }: any) {
  const { token } = useCarto();
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const [data, setData] = useState<{ contracts: Contrat[]; suggestions: Contrat[] } | null>(null);
  const [qs, setQs] = useState('');
  const [found, setFound] = useState<Contrat[]>([]);
  const load = () => axios.get(`/api/carto/objects/${o.id}/contracts`, auth).then((r) => setData(r.data)).catch(() => setData({ contracts: [], suggestions: [] }));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [o.id]);
  useEffect(() => {
    if (qs.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => axios.get('/api/carto/contracts/search', { ...auth, params: { q: qs } }).then((r) => setFound(r.data)).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [qs, auth]);
  const link = async (c: Contrat) => { try { await axios.post(`/api/carto/objects/${o.id}/contracts`, { contrat_id: c.id }, auth); setQs(''); load(); refresh(); } catch (e: any) { alert(e.response?.data?.message || 'Liaison impossible'); } };
  const unlink = async (c: Contrat) => { if (!window.confirm(`Délier le contrat « ${c.objet} » ?`)) return; await axios.delete(`/api/carto/objects/${o.id}/contracts/${c.id}`, auth); load(); refresh(); };
  const eur = (v?: number) => (v || v === 0 ? Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }) : '');
  const Row = ({ c, action }: { c: Contrat; action?: React.ReactNode }) => {
    const expired = c.date_fin && new Date(c.date_fin) < new Date();
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>n° {c.id} — {c.objet || '(sans objet)'} <span style={{ fontWeight: 400, color: '#64748b' }}>· {c.raison_sociale || c.tiers}</span></div>
          <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
            {[c.type_contrat, c.marche_contrat, c.date_debut && `du ${fmtDate(c.date_debut)}`, c.date_fin && `au ${fmtDate(c.date_fin)}`, eur(c.montant_2026 ?? c.prevision_2026) && `2026 : ${eur(c.montant_2026 ?? c.prevision_2026)}`].filter(Boolean).join(' · ')}
            {c.statut && c.statut !== 'actif' && <span style={{ ...pill('#475569', '#f1f5f9'), marginLeft: 6 }}>{c.statut}</span>}
            {expired && <span style={{ ...pill('#991b1b', '#fee2e2'), marginLeft: 6 }}>échu</span>}
            {c.source === 'contrats' && <span style={{ ...pill('#1e40af', '#dbeafe'), marginLeft: 6 }} title="Lien posé dans le module Contrats (application MagApp)">via module Contrats</span>}
          </div>
        </div>
        {action}
      </div>
    );
  };
  if (!data) return <Empty>Chargement…</Empty>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1, color: '#64748b', fontSize: 12 }}>Contrats du module Contrats couvrant cette application (maintenance, licences, hébergement…). Une application « hors gestion DSI » n'a pas de contrat DSI.</span>
        <a href="/contrats" target="_blank" rel="noreferrer" style={{ ...btn(), textDecoration: 'none' }}><ExternalLink size={13} /> Module Contrats</a>
      </div>
      {data.contracts.length ? data.contracts.map((c) => <Row key={c.id} c={c} action={o.can_edit && c.source === 'carto' ? <button type="button" title="Délier" onClick={() => unlink(c)} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={14} color="#991b1b" /></button> : undefined} />)
        : <Empty>Aucun contrat lié.</Empty>}
      {o.can_edit && (
        <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <input value={qs} onChange={(e) => setQs(e.target.value)} placeholder="Rechercher un contrat (objet, titulaire, n°)…" style={{ ...input, width: '100%', boxSizing: 'border-box' }} />
          {found.map((c) => <Row key={c.id} c={c} action={<button type="button" style={btn()} onClick={() => link(c)}><Plus size={13} /> Lier</button>} />)}
          {!found.length && data.suggestions.length > 0 && (
            <>
              <div style={{ fontSize: 11.5, color: '#94a3b8' }}>Contrats qui semblent correspondre (nom ou éditeur de l'application)</div>
              {data.suggestions.map((c) => <Row key={c.id} c={c} action={<button type="button" style={btn()} onClick={() => link(c)}><Plus size={13} /> Lier</button>} />)}
            </>
          )}
        </div>
      )}
    </div>
  );
}
