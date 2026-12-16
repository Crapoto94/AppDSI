import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';

// ---- Paramétrage de la connexion à la taxation OmniVista 8770 (base nmc5, lecture seule) ----------------
// Enregistrée dans le SQLite de l'instance (app_settings telephonie.db.*). Le mot de passe n'est jamais renvoyé :
// laissé vide, il conserve la valeur enregistrée.

interface Cfg { host: string; port: string; user: string; database: string; password_set: boolean }

export default function StatsTelephonieConfig({ token, onClose, onSaved }: { token: string | null; onClose: () => void; onSaved: () => void }) {
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [form, setForm] = useState({ host: '', port: '3306', user: '', password: '', database: 'nmc5' });
  const [busy, setBusy] = useState<'' | 'test' | 'save'>('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/telephonie/config', { headers: H })
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.message || d.error || `Erreur ${r.status}`); return d as Cfg; })
      .then(d => { setCfg(d); setForm({ host: d.host, port: d.port || '3306', user: d.user, password: '', database: d.database || 'nmc5' }); })
      .catch(e => setMsg({ ok: false, text: (e as Error).message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const call = async (kind: 'test' | 'save') => {
    setBusy(kind); setMsg(null);
    try {
      const r = await fetch(kind === 'test' ? '/api/telephonie/config/test' : '/api/telephonie/config', { method: kind === 'test' ? 'POST' : 'PUT', headers: H, body: JSON.stringify(form) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message || d.error || `Erreur ${r.status}`);
      if (kind === 'test') {
        setMsg({ ok: true, text: `Connexion réussie : ${Number(d.tickets_7j || 0).toLocaleString('fr-FR')} appels taxés sur 7 jours${d.dernier ? ` (dernier : ${new Date(d.dernier).toLocaleString('fr-FR')})` : ''}.` });
      } else {
        setCfg(d); setForm(f => ({ ...f, password: '' }));
        setMsg({ ok: true, text: 'Connexion enregistrée.' });
        onSaved();
      }
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(''); }
  };

  const field = (k: keyof typeof form, label: string, extra: Partial<{ type: string; placeholder: string; width: number }> = {}) => (
    <label style={{ ...S.lbl, ...(extra.width ? { flex: `0 0 ${extra.width}px` } : { flex: 1 }) }}>{label}
      <input style={S.input} type={extra.type || 'text'} value={form[k]} placeholder={extra.placeholder} autoComplete={k === 'password' ? 'new-password' : 'off'}
        onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
    </label>
  );

  return (
    <div style={S.overlay} onClick={onClose}>
      <div style={S.box} onClick={e => e.stopPropagation()} role="dialog" aria-label="Paramétrage de la connexion à la taxation">
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
          <strong style={{ fontSize: 16 }}>Connexion à la taxation OmniVista 8770</strong>
          <button style={{ ...S.ghost, marginLeft: 'auto' }} onClick={onClose} aria-label="Fermer">✕</button>
        </div>
        <div style={S.help}>
          Base MariaDB <code>nmc5</code> du serveur OmniVista, en <strong>lecture seule</strong>. Ces réglages sont enregistrés sur ce serveur DSI Hub
          (ils ne sont ni dans le code ni partagés entre le poste local et la production) ; le mot de passe n’est jamais réaffiché.
        </div>
        {cfg === null && !msg && <div style={S.help}>Chargement…</div>}
        <div style={S.row}>{field('host', 'Serveur (nom ou IP)', { placeholder: 'omnivista.ivry.local' })}{field('port', 'Port', { width: 90 })}</div>
        <div style={S.row}>{field('user', 'Compte')}{field('database', 'Base', { width: 120 })}</div>
        <div style={S.row}>{field('password', cfg?.password_set ? 'Mot de passe (laisser vide pour conserver l’actuel)' : 'Mot de passe', { type: 'password', placeholder: cfg?.password_set ? '••••••••  (enregistré)' : '' })}</div>
        {msg && <div style={{ ...S.msg, color: msg.ok ? '#166534' : '#b91c1c', background: msg.ok ? '#f0fdf4' : '#fef2f2', borderColor: msg.ok ? '#86efac' : '#fecaca' }}>{msg.text}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <button style={S.ghost} onClick={onClose}>Fermer</button>
          <button style={S.ghost} disabled={!!busy} onClick={() => call('test')}>{busy === 'test' ? 'Test…' : 'Tester la connexion'}</button>
          <button style={S.btn} disabled={!!busy} onClick={() => call('save')}>{busy === 'save' ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      </div>
    </div>
  );
}

const S: Record<string, CSSProperties> = {
  overlay: { position: 'fixed', inset: 0, background: 'rgba(15,23,42,.5)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 },
  box: { background: '#fff', borderRadius: 12, width: 'min(560px, 100%)', padding: 20, boxShadow: '0 20px 50px rgba(0,0,0,.25)' },
  help: { fontSize: 12.5, color: '#64748b', margin: '6px 0 12px', lineHeight: 1.5 },
  row: { display: 'flex', gap: 10, marginBottom: 10 },
  lbl: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#475569' },
  input: { border: '1px solid #cbd5e1', borderRadius: 8, padding: '7px 10px', fontSize: 13 },
  msg: { border: '1px solid', borderRadius: 8, padding: '8px 10px', fontSize: 12.5, marginTop: 4 },
  btn: { background: '#2563eb', color: '#fff', border: 0, borderRadius: 8, padding: '8px 14px', fontSize: 13, cursor: 'pointer' },
  ghost: { background: '#fff', color: '#334155', border: '1px solid #cbd5e1', borderRadius: 8, padding: '7px 12px', fontSize: 13, cursor: 'pointer' },
};
