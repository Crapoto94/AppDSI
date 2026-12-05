import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Search, Loader2, UserCheck, Users } from 'lucide-react';
import { useAuth } from './useAuth';
import { COLORS, card, input } from './ui';

interface Brief { matricule: string; nom: string; service?: string; poste?: string; email?: string; a_conserver?: boolean }
interface Found extends Brief { direction?: string; evaluateur: Brief | null; evalues: Brief[] }

/** Admins : recherche d'un agent (nom, matricule, e-mail, identifiant AD) -> son évaluateur et les agents qu'il évalue. */
export default function AgentLookup() {
  const { token } = useAuth();
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Found[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setItems([]); return; }
    let alive = true;
    setLoading(true);
    const t = window.setTimeout(() => {
      axios.get(`/api/ep-base/agent-lookup?q=${encodeURIComponent(term)}`, { headers })
        .then(r => { if (alive) setItems(Array.isArray(r.data?.agents) ? r.data.agents : []); })
        .catch(() => { if (alive) setItems([]); })
        .finally(() => { if (alive) setLoading(false); });
    }, 300);
    return () => { alive = false; window.clearTimeout(t); };
  }, [q, headers]);

  const line = (b: Brief) => `${b.nom}${b.service ? ' · ' + b.service : ''}${b.poste ? ' · ' + b.poste : ''}`;
  return (
    <div style={{ ...card, padding: 14, marginTop: 14 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 800, fontSize: 14, marginBottom: 8 }}><Search size={16} color={COLORS.primary} /> Rechercher un agent : son évaluateur et ses évalués</div>
      <input style={input} placeholder="Nom, matricule, e-mail ou identifiant AD…" value={q} onChange={e => setQ(e.target.value)} />
      {loading && <div style={{ fontSize: 12, color: COLORS.muted, marginTop: 6 }}><Loader2 size={12} className="spin" /> Recherche…</div>}
      {!loading && q.trim().length >= 2 && items.length === 0 && <div style={{ fontSize: 12.5, color: COLORS.muted, marginTop: 6 }}>Aucun agent trouvé.</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
        {items.map(a => (
          <div key={a.matricule} style={{ border: `1px solid ${COLORS.border}`, borderRadius: 8, padding: '9px 11px', opacity: a.a_conserver ? 1 : 0.7 }}>
            <div style={{ fontWeight: 800, fontSize: 13 }}>{a.nom} <span style={{ fontWeight: 500, color: COLORS.muted, fontSize: 12 }}>· {a.matricule}{a.service ? ' · ' + a.service : ''}{!a.a_conserver ? ' · hors liste des évalués' : ''}</span></div>
            <div style={{ fontSize: 12.5, marginTop: 5, display: 'flex', gap: 6, alignItems: 'center' }}>
              <UserCheck size={14} color={COLORS.primary} /> <b>Évaluateur :</b> {a.evaluateur ? line(a.evaluateur) : <span style={{ color: COLORS.muted }}>non défini</span>}
            </div>
            <div style={{ fontSize: 12.5, marginTop: 5 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Users size={14} color={COLORS.primary} /> <b>Évalue {a.evalues.length} agent·e{a.evalues.length > 1 ? 's' : ''}</b>{a.evalues.length === 0 && <span style={{ color: COLORS.muted }}> : aucun·e</span>}</div>
              {a.evalues.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: 36 }}>{a.evalues.map(e => <li key={e.matricule}>{line(e)}</li>)}</ul>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
