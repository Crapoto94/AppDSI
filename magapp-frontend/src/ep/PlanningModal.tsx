import { useState } from 'react';
import axios from 'axios';
import { X, Loader2, CalendarCheck, CheckCircle2, AlertCircle, Trash2 } from 'lucide-react';
import { useAuth } from './useAuth';
import type { Entretien } from './types';
import { nomComplet } from './types';
import FreeSlots from './FreeSlots';
import DateTimeQuart, { DATE_MIN_RDV } from './DateTimeQuart';
import { COLORS, Field, btnDanger, btnGhost, btnPrimary, card, input } from './ui';

/** L'évaluateur fixe lui-même le rendez-vous de l'entretien : créneaux libres communs, invitation Outlook et e-mail à l'agent. */
export default function PlanningModal({ entretien, onClose, onSaved }: {
  entretien: Entretien;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { token } = useAuth();
  const [date, setDate] = useState(entretien.date_entretien || '');
  const [duree, setDuree] = useState(entretien.date_entretien && [60, 90, 120, 150].includes(Number(entretien.duree_minutes)) ? Number(entretien.duree_minutes) : 90);
  const [lieu, setLieu] = useState(entretien.lieu || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    if (!date) { setError('Choisissez la date et l’heure de l’entretien.'); return; }
    if (date.slice(0, 10) < DATE_MIN_RDV) { setError('Aucun rendez-vous ne peut être fixé avant le 1er octobre 2026. Vérifiez l’année.'); return; }
    setSaving(true); setError(null);
    try {
      const r = await axios.put(`/api/entretiens/${entretien.id}/planning`, { date_entretien: date, duree_minutes: Number(duree), lieu },
        { headers: { Authorization: `Bearer ${token}` } });
      const o = r.data.outlook;
      setResult({
        ok: !o || o.ok !== false,
        text: o && o.ok === false ? `Entretien planifié, mais l’invitation Outlook a échoué : ${o.error}` : 'Entretien planifié : invitation Outlook envoyée et agent·e prévenu par e-mail.',
      });
      onSaved();
    } catch (e: any) {
      setError(e.response?.data?.message || 'Planification impossible');
    } finally { setSaving(false); }
  };

  const remove = async () => {
    if (!window.confirm('Supprimer la planification de cet entretien ? L’invitation Outlook sera annulée et l’entretien repassera « à planifier ».')) return;
    setSaving(true); setError(null);
    try {
      await axios.delete(`/api/entretiens/${entretien.id}/planning`, { headers: { Authorization: `Bearer ${token}` } });
      setResult({ ok: true, text: 'Planification supprimée : invitation Outlook annulée, entretien à planifier.' });
      onSaved();
    } catch (e: any) {
      setError(e.response?.data?.message || 'Suppression impossible');
    } finally { setSaving(false); }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 2100, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px 16px', overflowY: 'auto' }}>
      <div style={{ ...card, width: '100%', maxWidth: 640 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px', borderBottom: `1px solid ${COLORS.border}` }}>
          <div style={{ display: 'flex', gap: 9, alignItems: 'center', fontWeight: 800, fontSize: 15, color: COLORS.text }}>
            <CalendarCheck size={18} color={COLORS.primary} /> Planifier l’entretien de {nomComplet(entretien)}
          </div>
          <button onClick={onClose} style={{ border: 'none', background: '#f1f5f9', width: 32, height: 32, borderRadius: 8, cursor: 'pointer', color: '#475569' }}><X size={17} /></button>
        </div>
        <div style={{ padding: '18px 20px 20px' }}>
          {result ? (
            <div>
              <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start', borderRadius: 10, padding: '12px 14px', fontSize: 13, background: result.ok ? '#f0fdf4' : '#fffbeb', border: `1px solid ${result.ok ? '#bbf7d0' : '#fde68a'}`, color: result.ok ? '#166534' : '#92400e' }}>
                {result.ok ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />} <div>{result.text}</div>
              </div>
              <div style={{ marginTop: 16 }}><button style={btnPrimary} onClick={onClose}>Fermer</button></div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 14 }}>
                <div style={{ gridColumn: '1 / -1' }}>
                  <Field label="Date et heure" required>
                    <DateTimeQuart value={date} onChange={setDate} />
                  </Field>
                </div>
                {date && (new Date(date).getTime() - Date.now()) < 8 * 86400000 && (
                  <div style={{ gridColumn: '1 / -1', background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', borderRadius: 8, padding: '8px 11px', fontSize: 12.5 }}>
                    ⚠ Ce rendez-vous est à moins de 8 jours : le délai de prévenance de l’agent·e est court. Vous pouvez néanmoins le planifier.
                  </div>
                )}
                <Field label="Durée (minutes)">
                  <select style={input} value={duree} onChange={e => setDuree(Number(e.target.value))}>
                    {[60, 90, 120, 150].map(m => <option key={m} value={m}>{m} minutes</option>)}
                  </select>
                </Field>
                <Field label="Lieu (en présentiel)">
                  <input style={input} placeholder="Bureau, salle…" value={lieu} onChange={e => setLieu(e.target.value)} />
                </Field>
              </div>
              <FreeSlots
                participants={[
                  { email: entretien.agent_email || '', name: nomComplet(entretien) },
                  { email: entretien.evaluator_email || '', name: entretien.evaluator_nom || entretien.evaluator_email || '' },
                ]}
                dureeMinutes={Number(duree) || 90}
                value={date}
                onPick={setDate}
              />
              {error && <div style={{ background: '#fee2e2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: 8, padding: '9px 11px', fontSize: 12.5 }}>{error}</div>}
              <div style={{ display: 'flex', gap: 9, justifyContent: 'flex-end' }}>
                {entretien.date_entretien && <button style={{ ...btnDanger, marginRight: 'auto' }} disabled={saving} onClick={remove}><Trash2 size={14} /> Supprimer la planification</button>}
                <button style={btnGhost} disabled={saving} onClick={onClose}>Annuler</button>
                <button style={btnPrimary} disabled={saving} onClick={save}>
                  {saving ? <Loader2 size={15} /> : <CalendarCheck size={15} />} Planifier et inviter
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
