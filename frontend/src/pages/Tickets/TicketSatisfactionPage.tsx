/**
 * Enquête de satisfaction du mail de résolution — page publique (sans connexion).
 * Le lien du mail porte un jeton et la note cliquée (?note=1..5) ; la note
 * n'est enregistrée qu'au clic sur « Envoyer » (les passerelles de sécurité de
 * messagerie ouvrent les liens pour les analyser : pas d'enregistrement à l'ouverture).
 */
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';

const LABELS = ['', 'Très insatisfait', 'Insatisfait', 'Correct', 'Satisfait', 'Très satisfait'];

export default function TicketSatisfactionPage() {
  const { token } = useParams();
  const [params] = useSearchParams();
  const fromLink = Number(params.get('note'));
  const initial = Number.isInteger(fromLink) && fromLink >= 1 && fromLink <= 5 ? fromLink : 0;
  const [info, setInfo] = useState<{ ticket_id: number; title: string; responded: boolean } | null>(null);
  const [error, setError] = useState('');
  const [rating, setRating] = useState<number>(initial);
  const [hover, setHover] = useState(0);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    axios.get(`/api/tickets-satisfaction/${token}`)
      .then(r => {
        setInfo(r.data);
        if (!initial && r.data.rating) setRating(r.data.rating);
      })
      .catch(e => setError(e.response?.data?.message || 'Lien invalide ou expiré.'));
  }, [token]);

  async function send() {
    if (!rating) return;
    setSending(true);
    try {
      await axios.post(`/api/tickets-satisfaction/${token}`, { rating });
      setDone(true);
    } catch (e: any) { setError(e.response?.data?.message || 'Envoi impossible, réessayez plus tard.'); }
    finally { setSending(false); }
  }

  const shown = hover || rating;

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: 'Segoe UI, system-ui, sans-serif' }}>
      <div style={{ width: '100%', maxWidth: 520, background: '#fff', borderRadius: 14, border: '1px solid #e2e8f0', padding: 28 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#6366f1', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>DSI — Enquête de satisfaction</div>
        {error && !info && <div style={{ color: '#b91c1c', fontSize: 14 }}>{error}</div>}
        {info && done && (
          <div>
            <h2 style={{ margin: '0 0 8px 0', fontSize: 20 }}>Merci pour votre réponse&nbsp;!</h2>
            <p style={{ color: '#475569', fontSize: 14, margin: 0 }}>Elle nous aide à améliorer notre service. Vous pouvez fermer cette page.</p>
          </div>
        )}
        {info && !done && (
          <div>
            <h2 style={{ margin: '0 0 4px 0', fontSize: 20 }}>Comment nous en sommes-nous sortis&nbsp;?</h2>
            <div style={{ color: '#64748b', fontSize: 13, marginBottom: 18 }}>Ticket n° {info.ticket_id}{info.title ? ` — ${info.title}` : ''}</div>
            {info.responded && <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10 }}>Vous avez déjà répondu ; vous pouvez modifier votre note.</div>}
            <div style={{ display: 'flex', justifyContent: 'center', gap: 6 }} onMouseLeave={() => setHover(0)}>
              {[1, 2, 3, 4, 5].map(n => (
                <button key={n} type="button" aria-label={`${n} étoile${n > 1 ? 's' : ''} — ${LABELS[n]}`}
                  onClick={() => setRating(n)} onMouseEnter={() => setHover(n)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, fontSize: 44, lineHeight: 1,
                    color: n <= shown ? '#f59e0b' : '#cbd5e1', transition: 'color .1s' }}>★</button>
              ))}
            </div>
            <div style={{ textAlign: 'center', minHeight: 20, fontSize: 14, fontWeight: 600, color: shown ? '#b45309' : '#94a3b8', margin: '4px 0 14px' }}>
              {shown ? `${shown}/5 — ${LABELS[shown]}` : 'Choisissez une note'}
            </div>
            {error && <div style={{ color: '#b91c1c', fontSize: 13, marginBottom: 8 }}>{error}</div>}
            <button onClick={send} disabled={!rating || sending}
              style={{ width: '100%', padding: '12px', border: 'none', borderRadius: 8, fontSize: 15, fontWeight: 700, color: '#fff',
                background: !rating ? '#cbd5e1' : '#6366f1', cursor: !rating ? 'default' : 'pointer' }}>
              {sending ? 'Envoi…' : 'Envoyer'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
