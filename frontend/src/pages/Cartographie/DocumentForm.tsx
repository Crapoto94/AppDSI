import { useState } from 'react';
import axios from 'axios';
import { Upload, X } from 'lucide-react';
import { useCarto, input, btn } from './shared';
import ObjectPicker from './ObjectPicker';
import { DOC_CATEGORIES, DOC_VIEWS } from './docTypes';

/** Ajout d'un document (fichier PDF/PowerPoint/image ou lien SharePoint) rattaché à un objet. */
export default function DocumentForm({ objectId, onClose, onSaved }: { objectId?: number; onClose: () => void; onSaved: () => void }) {
  const { token, meta } = useCarto();
  const [obj, setObj] = useState<number | null>(objectId ?? null);
  const [files, setFiles] = useState<File[]>([]);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('schema');
  const [view, setView] = useState('');
  const [docDate, setDocDate] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setError('');
    if (!files.length && !url.trim()) { setError('Choisissez un fichier ou indiquez un lien.'); return; }
    if (!obj && !meta.me.admin) { setError('Rattachez le document à une application.'); return; }
    setBusy(true);
    try {
      const send = async (file: File | null) => {
        const fd = new FormData();
        if (obj) fd.append('object_id', String(obj));
        if (file) fd.append('file', file);
        if (url.trim() && !file) fd.append('url', url.trim());
        fd.append('title', files.length > 1 ? '' : title);
        fd.append('category', category);
        if (view) fd.append('view', view);
        if (docDate) fd.append('doc_date', docDate);
        if (description) fd.append('description', description);
        await axios.post('/api/carto/documents', fd, { headers: { Authorization: `Bearer ${token}` } });
      };
      if (files.length) { for (const f of files) await send(f); } else await send(null);
      onSaved();
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible'); } finally { setBusy(false); }
  };

  const label: React.CSSProperties = { fontSize: 12, color: '#475569', display: 'flex', flexDirection: 'column', gap: 4 };
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.5)', zIndex: 3100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 20, width: 'min(560px, 95vw)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><strong>Ajouter un schéma / document</strong><button type="button" onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={16} /></button></div>
        {objectId === undefined && <label style={label}>Rattaché à<ObjectPicker value={obj} onChange={(o) => setObj(o?.id ?? null)} placeholder="Application, bloc, serveur, site…" /></label>}
        <label style={{ ...label, border: '2px dashed #cbd5e1', borderRadius: 10, padding: 14, alignItems: 'center', cursor: 'pointer', background: '#f8fafc' }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setFiles([...e.dataTransfer.files]); }}>
          <Upload size={20} color="#6d28d9" />
          <span>{files.length ? files.map((f) => f.name).join(', ') : 'Déposez des fichiers (PDF, PowerPoint, image, Visio…) ou cliquez'}</span>
          <input type="file" multiple style={{ display: 'none' }} onChange={(e) => setFiles([...(e.target.files || [])])} accept=".pdf,.ppt,.pptx,.odp,.png,.jpg,.jpeg,.svg,.vsdx,.drawio,.doc,.docx,.xlsx" />
        </label>
        {!files.length && <label style={label}>… ou lien SharePoint / externe<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://ivry94fr.sharepoint.com/…" style={input} /></label>}
        {files.length <= 1 && <label style={label}>Titre<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Par défaut : nom du fichier" style={input} /></label>}
        <div style={{ display: 'flex', gap: 10 }}>
          <label style={{ ...label, flex: 1 }}>Catégorie<select value={category} onChange={(e) => setCategory(e.target.value)} style={input}>{Object.entries(DOC_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label style={{ ...label, flex: 1 }}>Vue représentée<select value={view} onChange={(e) => setView(e.target.value)} style={input}><option value="">—</option>{Object.entries(DOC_VIEWS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label style={{ ...label, width: 140 }}>Date du document<input type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} style={input} /></label>
        </div>
        <label style={label}>Commentaire<textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} style={{ ...input, resize: 'vertical' }} /></label>
        {error && <div style={{ color: '#991b1b', fontSize: 12.5 }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={btn()} onClick={onClose}>Annuler</button>
          <button type="button" style={btn(true)} disabled={busy} onClick={save}>{busy ? 'Envoi…' : 'Enregistrer'}</button>
        </div>
      </div>
    </div>
  );
}
