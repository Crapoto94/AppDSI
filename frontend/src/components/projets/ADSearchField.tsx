import React, { useRef, useState } from 'react';

// Choix d'une personne dans l'annuaire
const ADSearchField: React.FC<{ label: string; username: string; display: string; token: string | null; onSelect: (username: string, displayName: string) => void; onClear: () => void }> = ({ label, username, display, token, onSelect, onClear }) => {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const search = (query: string) => {
    setQ(query);
    if (timerRef.current) clearTimeout(timerRef.current);
    if (query.length < 2) { setResults([]); return; }
    setSearching(true);
    timerRef.current = setTimeout(async () => {
      try {
        const r = await fetch(`/api/ad/search?q=${encodeURIComponent(query)}`, { headers: { Authorization: `Bearer ${token}` } });
        const d = await r.json();
        setResults(Array.isArray(d) ? d : []);
        if (!r.ok) { setError('AD indisponible'); }
        else setError('');
      } catch { setResults([]); setError('Erreur'); }
      finally { setSearching(false); }
    }, 400);
  };

  return (
    <div>
      <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', display: 'block', marginBottom: '3px' }}>{label}</label>
      {username ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '13px', background: '#f8fafc' }}>
          <span style={{ flex: 1 }}>{display || username}</span>
          <button onClick={onClear} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: '2px', fontSize: '14px' }}>✕</button>
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          <input value={q} onChange={e => search(e.target.value)} placeholder="Rechercher dans l'annuaire..." style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '13px' }} />
          {searching && <div style={{ fontSize: '11px', color: '#94a3b8', padding: '2px 0' }}>Recherche...</div>}
          {error && <div style={{ fontSize: '11px', color: '#d97706', padding: '2px 0' }}>{error}</div>}
          {results.length > 0 && (
            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: '6px', marginTop: '2px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 50, maxHeight: '150px', overflow: 'auto' }}>
              {results.map(u => (
                <div key={u.username} onClick={() => { onSelect(u.username, u.displayName); setQ(''); setResults([]); }}
                  style={{ padding: '6px 10px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9', fontSize: '12px' }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#f8fafc')} onMouseLeave={e => (e.currentTarget.style.background = 'white')}>
                  <div style={{ fontWeight: '600', color: '#1e293b' }}>{u.displayName}</div>
                  <div style={{ color: '#94a3b8', fontSize: '11px' }}>{u.email} {u.service ? `· ${u.service}` : ''}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ADSearchField;
