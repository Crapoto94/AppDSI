import { useEffect, useState } from 'react';
import axios from 'axios';
import { X } from 'lucide-react';
import { fmtDate } from './shared';

interface Release { version: string; date: string; groups: { nouveautes: string[]; ameliorations: string[]; corrections: string[] } }
interface Info { version: string; admin: boolean; releases: Release[] }

/** Numéro de version du module ; pour les administrateurs, un clic ouvre les « nouveautés ». */
export default function Version({ token }: { token: string | null }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!token) return;
    axios.get('/api/carto/version', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setInfo(r.data)).catch(() => setInfo(null));
  }, [token]);

  if (!info) return null;
  const badge: React.CSSProperties = { fontSize: 11, fontWeight: 800, color: '#64748b', background: '#f1f5f9', border: '1px solid #e2e8f0', borderRadius: 999, padding: '2px 9px', marginLeft: 8, verticalAlign: 'middle' };

  return (
    <>
      {info.admin
        ? <button type="button" onClick={() => setOpen(true)} title="Voir les nouveautés" style={{ ...badge, cursor: 'pointer', color: '#4338ca' }}>v{info.version}</button>
        : <span style={badge}>v{info.version}</span>}
      {open && (
        <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 3050, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, width: 'min(640px, 100%)', maxHeight: '85vh', overflowY: 'auto', padding: 20, fontSize: 13, fontWeight: 400, color: '#1e293b' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 16 }}>Nouveautés — Cartographie du SI</strong>
              <button type="button" onClick={() => setOpen(false)} aria-label="Fermer" style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={16} /></button>
            </div>
            {info.releases.map(r => (
              <div key={r.version} style={{ marginTop: 14 }}>
                <strong>v{r.version}</strong> <span style={{ color: '#94a3b8' }}>{fmtDate(r.date)}</span>
                {([['nouveautes', 'Nouveautés'], ['ameliorations', 'Améliorations'], ['corrections', 'Corrections']] as const).map(([k, label]) =>
                  r.groups[k].length ? (
                    <div key={k} style={{ marginTop: 6 }}>
                      <em>{label}</em>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{r.groups[k].map(n => <li key={n}>{n}</li>)}</ul>
                    </div>
                  ) : null)}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
