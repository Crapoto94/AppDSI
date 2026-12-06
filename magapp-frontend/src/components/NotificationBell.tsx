import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';

// Cloche des notifications du MagApp (mêmes notifications que la cloche d'AppDSI : /api/notifications).
// Un lien « /?delivry=… » ouvre Del-Ivry sur place ; les autres liens sont suivis.
type N = { id: number; title: string; body: string; link: string; read_at: string | null; created_at: string };

export default function NotificationBell({ ouvrirLien }: { ouvrirLien: (lien: string) => boolean }) {
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<N[]>([]);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('token') || ''}` });

  const loadCount = useCallback(async () => {
    try {
      const r = await fetch('/api/notifications/unread-count', { headers: headers() });
      if (r.ok) setUnread((await r.json()).unread || 0);
    } catch { /* hors ligne */ }
  }, []);
  const loadList = async () => {
    try {
      const r = await fetch('/api/notifications', { headers: headers() });
      if (r.ok) { const d = await r.json(); setItems(d.items || []); setUnread(d.unread || 0); }
    } catch { /* hors ligne */ }
  };

  useEffect(() => { loadCount(); const t = setInterval(loadCount, 30000); return () => clearInterval(t); }, [loadCount]);
  useEffect(() => {
    if (!open) return;
    loadList();
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const openItem = async (n: N) => {
    if (!n.read_at) await fetch(`/api/notifications/${n.id}/read`, { method: 'POST', headers: headers() }).catch(() => {});
    setOpen(false);
    loadCount();
    if (n.link && !ouvrirLien(n.link)) window.location.assign(n.link);
  };
  const readAll = async () => {
    await fetch('/api/notifications/read-all', { method: 'POST', headers: headers() }).catch(() => {});
    loadList();
  };

  return (
    <div ref={box} style={{ position: 'relative', display: 'inline-flex' }}>
      <button onClick={() => setOpen((o) => !o)} title="Notifications" aria-label={`Notifications${unread ? ` : ${unread} non lue${unread > 1 ? 's' : ''}` : ''}`}
        style={{ background: '#fff', border: '1px solid #e2e8f0', padding: 10, borderRadius: 10, color: '#475569', cursor: 'pointer', position: 'relative', display: 'flex' }}>
        <Bell size={20} />
        {unread > 0 && (
          <span style={{ position: 'absolute', top: -6, right: -6, background: '#dc2626', color: '#fff', borderRadius: 10, fontSize: 10, fontWeight: 700, minWidth: 18, height: 18, lineHeight: '18px', textAlign: 'center', padding: '0 4px' }}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div style={{ position: 'absolute', right: 0, top: '115%', width: 360, maxHeight: 440, overflowY: 'auto', background: '#fff', color: '#0f172a', border: '1px solid #e2e8f0', borderRadius: 12, boxShadow: '0 10px 30px rgba(0,0,0,0.18)', zIndex: 2050, textAlign: 'left' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderBottom: '1px solid #f1f5f9' }}>
            <b style={{ fontSize: 13 }}>Notifications</b>
            {unread > 0 && <button onClick={readAll} style={{ background: 'none', border: 'none', color: '#0078a4', cursor: 'pointer', fontSize: 12 }}>Tout marquer comme lu</button>}
          </div>
          {items.length === 0 && <div style={{ padding: 20, textAlign: 'center', fontSize: 13, color: '#94a3b8' }}>Aucune notification</div>}
          {items.map((n) => (
            <div key={n.id} onClick={() => openItem(n)}
              style={{ padding: '10px 14px', cursor: 'pointer', borderBottom: '1px solid #f8fafc', background: n.read_at ? '#fff' : '#eff6ff' }}>
              <div style={{ fontSize: 13, fontWeight: n.read_at ? 500 : 700 }}>{n.title}</div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>{n.body}</div>
              <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>{new Date(n.created_at).toLocaleString('fr-FR')}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
