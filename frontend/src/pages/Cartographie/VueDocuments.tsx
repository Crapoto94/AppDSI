import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { ExternalLink, FileImage, FileText, Presentation, Plus, Trash2, Link2, File as FileIcon } from 'lucide-react';
import { openAttachmentViewer } from '../../components/AttachmentViewer';
import { useCarto, card, input, btn, fmtDate, ObjLink, Empty } from './shared';
import DocumentForm from './DocumentForm';
import { DOC_CATEGORIES, DOC_VIEWS } from './docTypes';
export { DOC_CATEGORIES, DOC_VIEWS };

export interface Doc { id: number; object_id: number | null; object_name?: string; object_type?: string; title: string; category: string; view: string | null; description: string | null; file_path: string | null; filename: string | null; mimetype: string | null; size: number | null; url: string | null; doc_date: string | null; created_at: string; created_by: string }

export function docIcon(d: Doc) {
  const n = (d.filename || '').toLowerCase(); const m = d.mimetype || '';
  if (!d.file_path) return { I: Link2, color: '#0369a1' };
  if (m.includes('pdf') || n.endsWith('.pdf')) return { I: FileText, color: '#dc2626' };
  if (/\.(pptx?|odp)$/.test(n) || m.includes('presentation')) return { I: Presentation, color: '#ea580c' };
  if (m.startsWith('image/') || /\.(png|jpe?g|svg|gif|webp)$/.test(n)) return { I: FileImage, color: '#16a34a' };
  return { I: FileIcon, color: '#64748b' };
}

export function openDoc(d: Doc, all?: Doc[]) {
  if (!d.file_path && d.url) { window.open(d.url, '_blank', 'noopener'); return; }
  const files = (all || [d]).filter((x) => x.file_path);
  openAttachmentViewer(files.map((x) => ({ url: `/api/carto/documents/${x.id}/file`, name: x.filename || x.title, mime: x.mimetype || undefined })), Math.max(0, files.findIndex((x) => x.id === d.id)));
}

export function DocCard({ d, all, onDelete }: { d: Doc; all: Doc[]; onDelete?: () => void }) {
  const { I, color } = docIcon(d);
  return (
    <div style={{ ...card, padding: 10, display: 'flex', flexDirection: 'column', gap: 6, position: 'relative' }}>
      <button type="button" onClick={() => openDoc(d, all)} style={{ border: 'none', background: `${color}10`, borderRadius: 8, height: 86, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
        <I size={38} color={color} />
      </button>
      <button type="button" onClick={() => openDoc(d, all)} style={{ border: 'none', background: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, color: '#0f172a' }}>
        {d.title} {!d.file_path && <ExternalLink size={11} />}
      </button>
      <div style={{ fontSize: 11, color: '#64748b' }}>{DOC_CATEGORIES[d.category] || d.category}{d.view ? ` · ${DOC_VIEWS[d.view] || d.view}` : ''}</div>
      {d.object_id && <div style={{ fontSize: 11.5 }}><ObjLink o={{ id: d.object_id, name: d.object_name || '', type: d.object_type || '', archived: false }} /></div>}
      {d.description && <div style={{ fontSize: 11, color: '#475569' }}>{d.description}</div>}
      <div style={{ fontSize: 10.5, color: '#94a3b8' }}>{d.doc_date ? `Daté du ${fmtDate(d.doc_date)} · ` : ''}ajouté le {fmtDate(d.created_at)} par {d.created_by}</div>
      {onDelete && <button type="button" title="Supprimer" onClick={onDelete} style={{ position: 'absolute', top: 6, right: 6, border: 'none', background: '#fff', borderRadius: 6, cursor: 'pointer', padding: 3 }}><Trash2 size={13} color="#94a3b8" /></button>}
    </div>
  );
}

export default function VueDocuments() {
  const { token, graph, meta } = useCarto();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [group, setGroup] = useState<'bloc' | 'vue' | 'categorie'>('bloc');
  const [q, setQ] = useState(''); const [view, setView] = useState(''); const [cat, setCat] = useState('');
  const [adding, setAdding] = useState(false);
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const load = () => axios.get('/api/carto/documents', auth).then((r) => setDocs(r.data)).catch(() => setDocs([]));
  useEffect(() => { load(); }, [token]);

  const del = async (d: Doc) => {
    if (!window.confirm(`Supprimer le document « ${d.title} » ?`)) return;
    try { await axios.delete(`/api/carto/documents/${d.id}`, auth); load(); } catch (e: any) { alert(e.response?.data?.message || 'Suppression impossible'); }
  };

  const filtered = (docs || []).filter((d) => (!view || d.view === view) && (!cat || d.category === cat) && (!q || `${d.title} ${d.object_name || ''} ${d.description || ''}`.toLowerCase().includes(q.toLowerCase())));
  const groups = useMemo(() => {
    const m = new Map<string, Doc[]>();
    for (const d of filtered) {
      let k = '';
      if (group === 'vue') k = d.view ? DOC_VIEWS[d.view] || d.view : 'Vue non précisée';
      else if (group === 'categorie') k = DOC_CATEGORIES[d.category] || d.category;
      else { const o = d.object_id ? graph.byId.get(d.object_id) : null; k = !o ? 'Documents généraux' : o.type === 'block' ? o.name : o.type === 'application' ? graph.blockOf(o.id)?.name || 'Sans bloc' : (meta.types.find((t) => t.key === o.type)?.plural || 'Autres'); }
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(d);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered, group, graph]);

  const canAdd = meta.me.admin || meta.me.cdp_apps.length > 0;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...card, padding: 12, background: '#faf5ff', borderColor: '#e9d5ff', fontSize: 12.5, color: '#4c1d95' }}>
        Les schémas existants (PDF, PowerPoint, images) se rattachent à une application, un bloc, un serveur ou un site. Ils s'ouvrent ici
        sans téléchargement et apparaissent dans la fiche de l'objet. Un lien SharePoint peut remplacer le fichier : le document reste alors à sa place d'origine.
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Titre, application…" style={{ ...input, width: 240 }} />
        <select value={view} onChange={(e) => setView(e.target.value)} style={input}><option value="">Toutes les vues</option>{Object.entries(DOC_VIEWS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={cat} onChange={(e) => setCat(e.target.value)} style={input}><option value="">Toutes les catégories</option>{Object.entries(DOC_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <span style={{ fontSize: 12, color: '#64748b' }}>Regrouper par</span>
        <select value={group} onChange={(e) => setGroup(e.target.value as any)} style={input}><option value="bloc">bloc applicatif / type</option><option value="vue">vue cartographique</option><option value="categorie">catégorie</option></select>
        <span style={{ flex: 1 }} />
        {canAdd && <button type="button" style={btn(true)} onClick={() => setAdding(true)}><Plus size={14} /> Ajouter un schéma</button>}
      </div>
      {!docs && <div style={{ color: '#94a3b8' }}>Chargement…</div>}
      {docs && !filtered.length && <div style={card}><Empty>Aucun document. Ajoutez les schémas d'architecture (PDF, PowerPoint) pour les retrouver ici et sur les fiches.</Empty></div>}
      {groups.map(([k, list]) => (
        <div key={k}>
          <div style={{ fontWeight: 800, fontSize: 13.5, color: '#4c1d95', margin: '6px 0' }}>{k} <span style={{ color: '#94a3b8', fontWeight: 500 }}>({list.length})</span></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10 }}>
            {list.map((d) => <DocCard key={d.id} d={d} all={list} onDelete={canAdd ? () => del(d) : undefined} />)}
          </div>
        </div>
      ))}
      {adding && <DocumentForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </div>
  );
}
