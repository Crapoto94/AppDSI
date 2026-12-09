/**
 * Enquête de satisfaction du mail de résolution — page publique (sans connexion).
 * Le lien du mail porte un jeton et la réponse pressentie (?r=oui|non) ; la réponse
 * n'est enregistrée qu'au clic sur « Envoyer » (les passerelles de sécurité de
 * messagerie ouvrent les liens pour les analyser : pas d'enregistrement à l'ouverture).
 */
import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';

export default function TicketSatisfactionPage() {
  const { token } = useParams();
  const [params] = useSearchParams();
  const initial = params.get('r') === 'oui' ? true : params.get('r') === 'non' ? false : null;
  const [info, setInfo] = useState<{ ticket_id: number; title: string; responded: boolean } | null>(null);
  const [error, setError] = useState('');
  const [satisfied, setSatisfied] = useState<boolean | null>(initial);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    axios.get(`/api/tickets-satisfaction/${token}`)
      .then(r => {
        setInfo(r.data);
        if (initial === null && typeof r.data.satisfied === 'boolean') setSatisfied(r.data.satisfied);
        if (r.data.comment) setComment(r.data.comment);
      })
      .catch(e => setError(e.response?.data?.message || 'Lien invalide ou expiré.'));
  }, [token]);

  async function send() {
    if (satisfied === null) return;
    setSending(true);
    try {
      await axios.post(`/api/tickets-satisfaction/${token}`, { satisfied, comment });
      setDone(true);
    } catch (e: any) { setError(e.response?.data?.message || 'Envoi impossible, réessayez plus tard.'); }
    finally { setSending(false); }
  }

  const choice = (value: boolean, label: string, color: string) => (
    <button type="button" onClick={() => setSatisfied(value)}
      style={{
        flex: 1, padding: '14px 10px', borderRadius: 10, fontSize: 15, fontWeight: 600, cursor: 'pointer',
        border: `2px solid ${satisfied === value ? color : '#e2e8f0'}`,
        background: satisfied === value ? `${color}14` : '#fff', color: satisfied === value ? color : '#475569',
      }}>{label}</button>
  );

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
            <h2 style={{ margin: '0 0 4px 0', fontSize: 20 }}>Êtes-vous satisfait du traitement de votre demande&nbsp;?</h2>
            <div style={{ color: '#64748b', fontSize: 13, marginBottom: 18 }}>Ticket n° {info.ticket_id}{info.title ? ` — ${info.title}` : ''}</div>
            {info.responded && <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10 }}>Vous avez déjà répondu ; vous pouvez modifier votre réponse.</div>}
            <div style={{ display: 'flex', gap: 10, marginBottom: 18 }}>
              {choice(true, '👍 Oui, satisfait', '#16a34a')}
              {choice(false, '👎 Non, pas satisfait', '#dc2626')}
            </div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>
              Un complément pour nous aider à nous améliorer&nbsp;? <span style={{ fontWeight: 400, color: '#94a3b8' }}>(facultatif)</span>
            </label>
            <textarea value={comment} onChange={e => setComment(e.target.value)} rows={4} maxLength={4000}
              style={{ width: '100%', boxSizing: 'border-box', padding: 10, border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', resize: 'vertical' }} />
            {error && <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{error}</div>}
            <button onClick={send} disabled={satisfied === null || sending}
              style={{ marginTop: 14, width: '100%', padding: '12px', border: 'none', borderRadius: 8, fontSize: 15, fontWeight: 700, color: '#fff',
                background: satisfied === null ? '#cbd5e1' : '#6366f1', cursor: satisfied === null ? 'default' : 'pointer' }}>
              {sending ? 'Envoi…' : 'Envoyer'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
