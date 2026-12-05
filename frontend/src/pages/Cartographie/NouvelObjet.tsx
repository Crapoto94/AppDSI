import { useEffect, useState } from 'react';
import axios from 'axios';
import { X } from 'lucide-react';
import { useCarto, input, btn } from './shared';

/** Fenêtre de création d'un objet (nom + type ; les détails se saisissent ensuite dans la fiche). */
export default function NouvelObjet({ type: fixedType, onClose }: { type?: string; onClose: () => void }) {
  const { meta, token, openObject, reload } = useCarto();
  const allowed = meta.types.filter((t) => meta.me.admin || ['application', 'service', 'module', 'database'].includes(t.key));
  const [type, setType] = useState(fixedType || allowed[0]?.key || 'application');
  const [name, setName] = useState('');
  const [magapp, setMagapp] = useState('');
  const [mags, setMags] = useState<any[]>([]);
  const [error, setError] = useState('');
  const auth = { headers: { Authorization: `Bearer ${token}` } };

  useEffect(() => {
    if (type !== 'application') return;
    axios.get('/api/carto/magapp-apps', auth).then((r) => setMags(r.data.filter((m: any) => !m.carto_id && (meta.me.admin || meta.me.cdp_apps.includes(m.id))))).catch(() => setMags([]));
  }, [type]);

  const save = async () => {
    setError('');
    try {
      const r = await axios.post('/api/carto/objects', { type, name, magapp_app_id: magapp ? Number(magapp) : null }, auth);
      reload(); onClose(); openObject(r.data.id);
    } catch (e: any) { setError(e.response?.data?.message || 'Création impossible'); }
  };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.5)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 20, width: 'min(480px, 95vw)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><strong>Nouvel objet</strong><button type="button" onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={16} /></button></div>
        {!fixedType && (
          <label style={{ fontSize: 12, color: '#475569' }}>Type
            <select value={type} onChange={(e) => setType(e.target.value)} style={{ ...input, width: '100%', marginTop: 4 }}>
              {meta.layers.map((l) => <optgroup key={l.key} label={l.label}>{allowed.filter((t) => t.layer === l.key).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</optgroup>)}
            </select>
          </label>
        )}
        {type === 'application' && mags.length > 0 && (
          <label style={{ fontSize: 12, color: '#475569' }}>Application MagApp correspondante (recommandé)
            <select value={magapp} onChange={(e) => { setMagapp(e.target.value); const m = mags.find((x) => String(x.id) === e.target.value); if (m && !name) setName(m.name); }} style={{ ...input, width: '100%', marginTop: 4 }}>
              <option value="">— aucune —</option>
              {mags.map((m) => <option key={m.id} value={m.id}>{m.name}{m.category ? ` (${m.category})` : ''}</option>)}
            </select>
          </label>
        )}
        <label style={{ fontSize: 12, color: '#475569' }}>Nom
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && save()} style={{ ...input, width: '100%', marginTop: 4, boxSizing: 'border-box' }} />
        </label>
        {error && <div style={{ color: '#991b1b', fontSize: 12.5 }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={btn()} onClick={onClose}>Annuler</button>
          <button type="button" style={btn(true)} disabled={!name.trim()} onClick={save}>Créer et compléter la fiche</button>
        </div>
      </div>
    </div>
  );
}
