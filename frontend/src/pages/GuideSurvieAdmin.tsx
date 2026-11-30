import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ExternalLink, Upload } from 'lucide-react';

interface GuideInfo {
  available: boolean;
  file_name?: string;
  size?: number;
  updated_at?: string;
  updated_by?: string;
  votes?: number;
  average?: number | null;
}

/** /magapp/admin : dépôt et mise à jour du « Guide de survie du numérique » (PDF). */
const GuideSurvieAdmin: React.FC<{ token: string | null; onChanged?: () => void }> = ({ token, onChanged }) => {
  const [info, setInfo] = useState<GuideInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = () => fetch('/api/magapp/guide/info')
    .then(r => (r.ok ? r.json() : null))
    .then(d => d && setInfo(d))
    .catch(() => {});

  useEffect(() => { load(); }, []);

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const r = await fetch('/api/magapp/guide', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMsg({ ok: false, text: d.message || (r.status === 413 ? 'Fichier trop volumineux (10 Mo maximum)' : "Échec de l'envoi") });
        return;
      }
      setMsg({ ok: true, text: d.message });
      await load();
      onChanged?.();
    } catch {
      setMsg({ ok: false, text: "Échec de l'envoi" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: '12px 18px' }}>
      <BookOpen size={22} color="#0369a1" />
      <div style={{ flex: 1, minWidth: 220 }}>
        <div style={{ fontWeight: 700, color: '#0f172a' }}>Guide de survie du numérique</div>
        <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
          {info?.available
            ? `${info.file_name} · ${((info.size || 0) / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo · mis à jour le ${new Date(info.updated_at!).toLocaleDateString('fr-FR')}${info.updated_by ? ` par ${info.updated_by}` : ''}${info.votes ? ` · avis : ${info.average?.toLocaleString('fr-FR')} / 4 (${info.votes})` : ''}`
            : "Aucun guide déposé. Le premier envoi crée l'application dans « Pour toutes et tous »."}
        </div>
        {msg && <div style={{ fontSize: '0.82rem', fontWeight: 600, color: msg.ok ? '#16a34a' : '#dc2626' }}>{msg.text}</div>}
      </div>
      {info?.available && (
        <a href="/api/magapp/guide/viewer" target="_blank" rel="noreferrer"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 600, color: '#0369a1', textDecoration: 'none' }}>
          <ExternalLink size={14} /> Consulter
        </a>
      )}
      <input ref={input} type="file" accept="application/pdf,.pdf" onChange={upload} style={{ display: 'none' }} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 16px', border: 'none', borderRadius: 8, background: '#2563eb', color: '#fff', fontWeight: 600, cursor: 'pointer', opacity: busy ? 0.6 : 1 }}>
        <Upload size={15} /> {busy ? 'Envoi…' : info?.available ? 'Mettre à jour le guide' : 'Envoyer le guide'}
      </button>
    </div>
  );
};

export default GuideSurvieAdmin;
