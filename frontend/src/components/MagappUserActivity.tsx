import React, { useEffect, useMemo, useState } from 'react';
import { Search, MousePointerClick, Wrench, LayoutGrid, Loader2 } from 'lucide-react';
import AgentPresenceBadge from './AgentPresenceBadge';

/**
 * /admin/magapp → Stats : clics sur les applications et usage de « Mes outils DSI »
 * d'un agent. Les sessions ouvertes avec le mot de passe universel ne sont pas
 * enregistrées : ne figurent ici que les actions réelles de l'agent.
 */

interface ActivityUser { username: string; display_name: string | null; email: string | null; actions: number; last_at: string }
interface ActivityRow { kind: 'app' | 'tool' | 'tools_menu'; label: string; at: string; ip_address: string | null }

const KIND: Record<ActivityRow['kind'], { label: string; color: string; bg: string; icon: React.ReactNode }> = {
  app: { label: 'Application', color: '#0369a1', bg: '#e0f2fe', icon: <LayoutGrid size={14} /> },
  tools_menu: { label: 'Menu « Mes outils DSI »', color: '#475569', bg: '#f1f5f9', icon: <Wrench size={14} /> },
  tool: { label: 'Outil DSI', color: '#7c3aed', bg: '#ede9fe', icon: <MousePointerClick size={14} /> },
};

const fmt = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const authHeaders = (): Record<string, string> => {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

const MagappUserActivity: React.FC = () => {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<ActivityUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<ActivityUser | null>(null);
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<'all' | 'app' | 'tools'>('all');
  const [error, setError] = useState<string | null>(null);

  // Recherche d'agents (debounce 300 ms)
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setUsers([]); return; }
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await fetch(`/api/magapp/user-activity/users?q=${encodeURIComponent(q)}`, { headers: authHeaders() });
        setUsers(r.ok ? await r.json() : []);
      } catch { setUsers([]); } finally { setSearching(false); }
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const openUser = async (u: ActivityUser) => {
    setSelected(u); setUsers([]); setQuery(''); setLoading(true); setError(null); setRows([]);
    try {
      const r = await fetch(`/api/magapp/user-activity?username=${encodeURIComponent(u.username)}`, { headers: authHeaders() });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.message || `Erreur ${r.status}`);
      setRows(await r.json());
    } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  };

  const shown = useMemo(() => rows.filter(r => filter === 'all' || (filter === 'app' ? r.kind === 'app' : r.kind !== 'app')), [rows, filter]);

  // Synthèse : nombre d'utilisations par application / outil
  const summary = useMemo(() => {
    const m = new Map<string, { label: string; kind: ActivityRow['kind']; n: number; last: string }>();
    for (const r of shown) {
      const k = `${r.kind}|${r.label}`;
      const e = m.get(k);
      if (e) e.n++; else m.set(k, { label: r.label, kind: r.kind, n: 1, last: r.at });
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [shown]);

  const chip = (k: ActivityRow['kind'], text?: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 8px', borderRadius: 999, fontSize: '0.75rem', fontWeight: 600, color: KIND[k].color, background: KIND[k].bg, whiteSpace: 'nowrap' }}>
      {KIND[k].icon}{text ?? KIND[k].label}
    </span>
  );

  return (
    <section className="workspace-section" style={{ marginTop: 24 }}>
      <div className="section-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <h2>Activité d'un agent</h2>
          <div className="header-icon-v2"><MousePointerClick size={20} /></div>
        </div>
      </div>
      <p style={{ color: '#64748b', fontSize: '0.85rem', margin: '0 0 12px' }}>
        Applications ouvertes et outils de « Mes outils DSI » utilisés. Les connexions avec le mot de passe universel ne sont pas enregistrées.
      </p>

      <div style={{ position: 'relative', maxWidth: 480 }}>
        <Search size={16} color="#94a3b8" style={{ position: 'absolute', left: 12, top: 11 }} />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Rechercher un agent (login, nom, e-mail)…"
          style={{ width: '100%', padding: '9px 12px 9px 36px', border: '1px solid #cbd5e1', borderRadius: 10, fontSize: '0.9rem', boxSizing: 'border-box' }}
        />
        {searching && <Loader2 size={16} color="#94a3b8" style={{ position: 'absolute', right: 12, top: 11, animation: 'spin 1s linear infinite' }} />}
        {users.length > 0 && (
          <div style={{ position: 'absolute', zIndex: 20, top: 42, left: 0, right: 0, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, boxShadow: '0 10px 25px -10px rgba(0,0,0,0.2)', maxHeight: 320, overflowY: 'auto' }}>
            {users.map(u => (
              <button key={u.username} onClick={() => openUser(u)}
                style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 12, padding: '9px 12px', border: 'none', borderBottom: '1px solid #f1f5f9', background: 'transparent', cursor: 'pointer', textAlign: 'left' }}>
                <span>
                  <strong style={{ color: '#1e293b' }}>{u.display_name || u.username}</strong>
                  <span style={{ color: '#94a3b8', fontSize: '0.8rem', marginLeft: 6 }}>{u.username}</span>
                </span>
                <span style={{ color: '#64748b', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{u.actions} action(s) · {fmt(u.last_at)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {selected && (
        <div style={{ marginTop: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <strong style={{ fontSize: '1.05rem', color: '#1e293b' }}>{selected.display_name || selected.username}</strong>
            <AgentPresenceBadge email={selected.email || `${selected.username}@ivry94.fr`} name={selected.display_name || undefined} />
            <span style={{ color: '#94a3b8', fontSize: '0.85rem' }}>{selected.username}</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
              {([['all', 'Tout'], ['app', 'Applications'], ['tools', 'Mes outils DSI']] as const).map(([k, l]) => (
                <button key={k} className={`filter-btn-v2 ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>{l}</button>
              ))}
            </div>
          </div>

          {loading && <div style={{ color: '#64748b' }}>Chargement…</div>}
          {error && <div style={{ color: '#dc2626' }}>{error}</div>}
          {!loading && !error && shown.length === 0 && <div style={{ color: '#64748b' }}>Aucune action enregistrée.</div>}

          {!loading && shown.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 1fr) 2fr', gap: 16, alignItems: 'start' }}>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
                <div style={{ fontWeight: 700, color: '#334155', marginBottom: 8, fontSize: '0.9rem' }}>Synthèse ({shown.length} action(s))</div>
                {summary.map(s => (
                  <div key={`${s.kind}|${s.label}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                    {chip(s.kind, s.label)}
                    <span style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}><strong>{s.n}</strong> · dernier {fmt(s.last)}</span>
                  </div>
                ))}
              </div>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
                <div style={{ maxHeight: 520, overflowY: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', position: 'sticky', top: 0 }}>
                        <th style={{ textAlign: 'left', padding: '8px 12px', color: '#475569' }}>Date</th>
                        <th style={{ textAlign: 'left', padding: '8px 12px', color: '#475569' }}>Type</th>
                        <th style={{ textAlign: 'left', padding: '8px 12px', color: '#475569' }}>Application / outil</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r, i) => (
                        <tr key={i} style={{ borderTop: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '7px 12px', whiteSpace: 'nowrap', color: '#334155' }}>{fmt(r.at)}</td>
                          <td style={{ padding: '7px 12px' }}>{chip(r.kind)}</td>
                          <td style={{ padding: '7px 12px', color: '#1e293b' }}>{r.kind === 'tools_menu' ? '—' : r.label}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default MagappUserActivity;
