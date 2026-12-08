import { useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';

// Action « Quarantaine mail Sophos » : recherche dans la quarantaine Sophos Central Email, puis délivre ou supprime
// les messages (API Email v1 relayée par l'APM, via backend/shared/sophos_central.js — config Admin → API externes).
interface QMessage {
  id: string;
  forRecipient: string;
  from: string;
  to: string;
  subject: string;
  direction: string;
  reason: string;
  reasonLabel: string;
  reasonDetail: string;
  quarantinedAt: string | null;
  sizeInBytes: number | null;
  attachments: string[];
}

// Motifs les plus courants (l'API en connaît d'autres, affichés tels quels dans la liste).
const REASONS: [string, string][] = [
  ['', 'Tous les motifs'], ['spam', 'Spam'], ['suspectedSpam', 'Spam probable'], ['bulk', 'Envoi en masse'],
  ['malware', 'Logiciel malveillant'], ['maliciousUrl', 'Lien malveillant'], ['impersonation', 'Usurpation'],
  ['dataControl', 'Contrôle des données'], ['dmarc', 'DMARC'], ['spf', 'SPF'], ['dkim', 'DKIM'], ['unscannable', 'Non analysable'],
];
// Motifs dangereux : délivrance déconseillée, confirmation renforcée.
const DANGER = new Set(['malware', 'maliciousUrl', 'intelixMalicious', 'impersonation']);

const auth = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
const errMsg = (e: unknown, def: string) => (axios.isAxiosError(e) && e.response?.data?.message) || def;
const taille = (n: number | null) => (n == null ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

export default function SophosQuarantineAction() {
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [sender, setSender] = useState('');
  const [subject, setSubject] = useState('');
  const [days, setDays] = useState(7);
  const [reason, setReason] = useState('');
  const [items, setItems] = useState<QMessage[]>([]);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [detail, setDetail] = useState<string | null>(null);

  const key = (m: QMessage) => `${m.id}|${m.forRecipient}`;

  const search = async (more = false) => {
    setLoading(true); setError(''); if (!more) { setSuccess(''); setSel(new Set()); }
    try {
      const params: Record<string, string | number> = { recipient: recipient.trim(), sender: sender.trim(), subject: subject.trim(), days, reason };
      if (more && nextPage) params.page = nextPage;
      const r = await axios.get('/api/tickets/auto-actions/sophos/quarantine', { ...auth(), params });
      setItems(prev => (more ? [...prev, ...(r.data.items || [])] : r.data.items || []));
      setNextPage(r.data.nextPage ?? null);
      setSearched(true);
    } catch (e) { setError(errMsg(e, 'Recherche impossible dans la quarantaine Sophos.')); }
    finally { setLoading(false); }
  };

  const selected = items.filter(m => sel.has(key(m)));

  const act = async (kind: 'release' | 'delete', extra: boolean) => {
    if (!selected.length) return;
    const dangereux = selected.filter(m => DANGER.has(m.reason));
    const n = selected.length;
    const texte = kind === 'release'
      ? `Délivrer ${n} message(s) à leur destinataire${extra ? ' ET autoriser définitivement l’expéditeur' : ''} ?`
      : `Supprimer définitivement ${n} message(s) de la quarantaine${extra ? ' ET bloquer l’expéditeur' : ''} ? Cette action est irréversible.`;
    const alerte = kind === 'release' && dangereux.length
      ? `\n\n⚠️ ${dangereux.length} message(s) ont été bloqués comme dangereux (${[...new Set(dangereux.map(m => m.reasonLabel))].join(', ')}). Ne les délivrer qu’après vérification.`
      : '';
    if (!window.confirm(texte + alerte)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const body = kind === 'release'
        ? { items: selected.map(m => ({ id: m.id, forRecipient: m.forRecipient })), allowSender: extra }
        : { items: selected.map(m => ({ id: m.id, forRecipient: m.forRecipient })), blockSender: extra };
      const r = await axios.post(`/api/tickets/auto-actions/sophos/quarantine/${kind}`, body, auth());
      const ok: { id: string }[] = (kind === 'release' ? r.data.released : r.data.deleted) || [];
      const ko: { id: string; recipient?: string; error?: string }[] = r.data.errors || [];
      const okIds = new Set(ok.map(x => x.id));
      setItems(prev => prev.filter(m => !(sel.has(key(m)) && okIds.has(m.id))));
      setSel(new Set());
      if (ok.length) setSuccess(`${ok.length} message(s) ${kind === 'release' ? 'délivré(s)' : 'supprimé(s)'}.`);
      if (ko.length) setError(`${ko.length} échec(s) : ${ko.map(x => `${x.recipient || x.id} — ${x.error || 'erreur'}`).join(' ; ')}`);
      if (!ok.length && !ko.length) setSuccess(kind === 'release' ? 'Demande de délivrance transmise à Sophos.' : 'Demande de suppression transmise à Sophos.');
    } catch (e) { setError(errMsg(e, 'Action impossible.')); }
    finally { setBusy(false); }
  };

  const toggle = (m: QMessage) => setSel(prev => { const n = new Set(prev); if (n.has(key(m))) n.delete(key(m)); else n.add(key(m)); return n; });
  const allSel = items.length > 0 && items.every(m => sel.has(key(m)));

  return (
    <>
      <button onClick={() => { setOpen(true); setError(''); setSuccess(''); }}
        style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', cursor: 'pointer', textAlign: 'left', width: '100%' }}
        onMouseEnter={e => (e.currentTarget.style.borderColor = '#fbbf24')}
        onMouseLeave={e => (e.currentTarget.style.borderColor = '#e2e8f0')}>
        <span style={{ fontSize: 28, lineHeight: 1 }}>📥</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>Quarantaine mail Sophos</div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Recherche un mail bloqué par Sophos, le délivre à son destinataire ou le supprime (autoriser / bloquer l'expéditeur).</div>
        </div>
      </button>

      {open && createPortal(
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 16, width: 860, maxWidth: '100%', maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '18px 22px', borderBottom: '1px solid #f1f5f9' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 16, color: '#0f172a' }}>📥 Quarantaine mail Sophos</div>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Sophos Central Email (via l'APM) — messages retenus par la passerelle</div>
              </div>
              <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, color: '#94a3b8' }}>✕</button>
            </div>

            <form onSubmit={e => { e.preventDefault(); void search(); }}
              style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, padding: '14px 22px', borderBottom: '1px solid #f1f5f9' }}>
              <input autoFocus value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="Destinataire (adresse ou partie)" style={inp} />
              <input value={sender} onChange={e => setSender(e.target.value)} placeholder="Expéditeur" style={inp} />
              <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="Objet contient…" style={inp} />
              <select value={reason} onChange={e => setReason(e.target.value)} style={inp}>
                {REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <select value={days} onChange={e => setDays(Number(e.target.value))} style={inp}>
                {[1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{d === 1 ? 'Dernières 24 h' : `${d} derniers jours`}</option>)}
              </select>
              <button type="submit" disabled={loading} style={{ ...btnDark, opacity: loading ? 0.6 : 1 }}>{loading ? 'Recherche…' : '🔍 Rechercher'}</button>
            </form>

            <div style={{ overflowY: 'auto', flex: 1, padding: '10px 22px' }}>
              {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 14px', color: '#dc2626', fontSize: 13, marginBottom: 10 }}>{error}</div>}
              {success && <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '10px 14px', color: '#166534', fontSize: 13, marginBottom: 10 }}>✅ {success}</div>}
              {!searched && !loading && <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8', fontSize: 13 }}>Indiquez au moins le destinataire concerné par le ticket, puis lancez la recherche.</div>}
              {searched && !loading && items.length === 0 && <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8', fontSize: 13 }}>Aucun message en quarantaine pour ces critères.</div>}

              {items.length > 0 && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#475569', margin: '4px 0 8px', cursor: 'pointer' }}>
                  <input type="checkbox" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(items.map(key)))} />
                  Tout sélectionner ({items.length} message{items.length > 1 ? 's' : ''})
                </label>
              )}
              {items.map(m => {
                const k = key(m);
                const danger = DANGER.has(m.reason);
                return (
                  <div key={k} style={{ border: `1px solid ${sel.has(k) ? '#fbbf24' : '#e2e8f0'}`, background: sel.has(k) ? '#fffbeb' : '#fff', borderRadius: 8, padding: '9px 12px', marginBottom: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                      <input type="checkbox" checked={sel.has(k)} onChange={() => toggle(m)} style={{ marginTop: 3 }} />
                      <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => setDetail(detail === k ? null : k)}>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <span style={{ fontWeight: 600, fontSize: 13, color: '#0f172a', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.subject || '(sans objet)'}</span>
                          <span title={m.reasonDetail} style={{ padding: '2px 7px', borderRadius: 4, fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap', background: danger ? '#fee2e2' : '#e0f2fe', color: danger ? '#991b1b' : '#075985' }}>
                            {danger ? '⚠️ ' : ''}{m.reasonLabel}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          De <strong>{m.from || '?'}</strong> → {m.forRecipient || m.to}
                          {m.quarantinedAt ? ` · ${new Date(m.quarantinedAt).toLocaleString('fr-FR')}` : ''}
                          {m.sizeInBytes ? ` · ${taille(m.sizeInBytes)}` : ''}
                          {m.attachments.length ? ` · 📎 ${m.attachments.length}` : ''}
                        </div>
                        {detail === k && (
                          <div style={{ fontSize: 12, color: '#334155', marginTop: 8, background: '#f8fafc', borderRadius: 6, padding: '8px 10px', lineHeight: 1.6 }}>
                            <div><strong>Expéditeur :</strong> {m.from}</div>
                            <div><strong>Destinataires :</strong> {m.to}</div>
                            <div><strong>Sens :</strong> {m.direction === 'inbound' ? 'entrant' : m.direction === 'outbound' ? 'sortant' : m.direction}</div>
                            <div><strong>Motif :</strong> {m.reasonLabel}{m.reasonDetail ? ` — ${m.reasonDetail}` : ''}</div>
                            {m.attachments.length > 0 && <div><strong>Pièces jointes :</strong> {m.attachments.join(', ')}</div>}
                            <div style={{ color: '#94a3b8', fontSize: 11 }}>Identifiant Sophos : {m.id}</div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {nextPage && !loading && (
                <button onClick={() => search(true)} style={{ ...btnLight, width: '100%', marginTop: 4 }}>Afficher plus de messages</button>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '12px 22px', borderTop: '1px solid #f1f5f9' }}>
              <span style={{ fontSize: 12, color: '#64748b', marginRight: 'auto' }}>{selected.length} sélectionné(s){selected.length > 50 ? ' — 50 au plus par action' : ''}</span>
              <button disabled={!selected.length || busy || selected.length > 50} onClick={() => act('release', false)} style={{ ...btnGreen, opacity: !selected.length || busy ? 0.5 : 1 }}>📤 Délivrer</button>
              <button disabled={!selected.length || busy || selected.length > 50} onClick={() => act('release', true)} style={{ ...btnLight, opacity: !selected.length || busy ? 0.5 : 1 }} title="Délivre et ajoute l'expéditeur aux expéditeurs autorisés">Délivrer + autoriser l'expéditeur</button>
              <button disabled={!selected.length || busy || selected.length > 50} onClick={() => act('delete', false)} style={{ ...btnRed, opacity: !selected.length || busy ? 0.5 : 1 }}>🗑️ Supprimer</button>
              <button disabled={!selected.length || busy || selected.length > 50} onClick={() => act('delete', true)} style={{ ...btnLight, color: '#b91c1c', opacity: !selected.length || busy ? 0.5 : 1 }} title="Supprime et bloque l'expéditeur">Supprimer + bloquer l'expéditeur</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, outline: 'none', background: '#fff' };
const btnBase: React.CSSProperties = { padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' };
const btnDark: React.CSSProperties = { ...btnBase, border: 'none', background: '#0f172a', color: '#fff' };
const btnGreen: React.CSSProperties = { ...btnBase, border: 'none', background: '#16a34a', color: '#fff' };
const btnRed: React.CSSProperties = { ...btnBase, border: 'none', background: '#dc2626', color: '#fff' };
const btnLight: React.CSSProperties = { ...btnBase, border: '1px solid #e2e8f0', background: '#fff', color: '#334155', fontWeight: 600 };
