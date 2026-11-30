import { useEffect, useState } from 'react';
import axios from 'axios';
import { Bell, Loader2, X, AlertCircle } from 'lucide-react';
import { COLORS, card } from './ui';

export type ReminderKind = 'prep_agent' | 'valid_agent' | 'eval_digest';

const LABELS: Record<ReminderKind, { title: string; detail: string }> = {
  prep_agent: { title: 'Préparation à transmettre', detail: 'Mon entretien a lieu dans moins de 7 jours et ma préparation n’est pas transmise (tous les 3 jours).' },
  valid_agent: { title: 'Compte rendu à valider', detail: 'J’ai reçu mon compte rendu depuis plus de 3 jours sans le valider (tous les 3 jours, 4 fois au plus).' },
  eval_digest: { title: 'Mes entretiens en attente (évaluateur·rice)', detail: 'Récapitulatif hebdomadaire des entretiens à planifier, à finaliser ou dont le compte rendu est à envoyer.' },
};

const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('token') || ''}` });
/** La barre des évaluations et la fenêtre « Mes rappels » restent synchronisées. */
const CHANGED = 'ep-rappels-changed';

function Switch({ on, label, disabled, onClick }: { on: boolean; label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick}
      style={{ width: 42, height: 24, borderRadius: 999, border: 'none', padding: 3, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? .5 : 1, background: on ? COLORS.primary : '#cbd5e1', display: 'flex', justifyContent: on ? 'flex-end' : 'flex-start', flexShrink: 0 }}>
      <span style={{ width: 18, height: 18, borderRadius: '50%', background: '#fff' }} />
    </button>
  );
}

/** Interrupteur « Me rappeler » d’un type de rappel, à placer directement dans une barre d’outils. */
export function RappelToggle({ kind }: { kind: ReminderKind }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => axios.get('/api/entretiens/my-reminders', { headers: headers() })
      .then(r => { setOn(!!r.data.prefs[kind]); setError(''); })
      .catch(() => setError('Rappels indisponibles pour le moment.'));
    load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [kind]);

  const toggle = async () => {
    setBusy(true);
    try {
      await axios.put('/api/entretiens/my-reminders', { kind, enabled: !on }, { headers: headers() });
      window.dispatchEvent(new Event(CHANGED));
    } catch (e: any) { setError(e?.response?.data?.message || 'Enregistrement impossible.'); } finally { setBusy(false); }
  };

  return (
    <div title={error || LABELS[kind].detail} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
      <Bell size={14} color={on ? COLORS.primary : '#94a3b8'} />
      <span style={{ fontSize: 12.5, fontWeight: 700, color: '#475569' }}>Me rappeler</span>
      <Switch on={!!on} label={`Me rappeler : ${LABELS[kind].title}`} disabled={on === null || busy} onClick={toggle} />
      {error && <span style={{ fontSize: 11.5, color: COLORS.danger }}>{error}</span>}
    </div>
  );
}

/** Préférences « Me rappeler » de la personne connectée : un interrupteur par type de rappel qui la concerne. */
export default function RappelsDialog({ kinds, onClose }: { kinds: ReminderKind[]; onClose: () => void }) {
  const [prefs, setPrefs] = useState<Record<ReminderKind, boolean> | null>(null);
  const [busy, setBusy] = useState<ReminderKind | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    axios.get('/api/entretiens/my-reminders', { headers: headers() })
      .then(r => { setPrefs(r.data.prefs); if (!r.data.hasEmail) setError('Aucune adresse e-mail n’est connue pour votre compte : aucun rappel ne peut vous être envoyé.'); })
      .catch(e => setError(e?.response?.data?.message || 'Impossible de charger vos rappels.'));
  }, []);

  const toggle = async (kind: ReminderKind) => {
    if (!prefs) return;
    setBusy(kind); setError('');
    try {
      const r = await axios.put('/api/entretiens/my-reminders', { kind, enabled: !prefs[kind] }, { headers: headers() });
      setPrefs(r.data.prefs);
      window.dispatchEvent(new Event(CHANGED));
    } catch (e: any) { setError(e?.response?.data?.message || 'Enregistrement impossible.'); } finally { setBusy(null); }
  };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 2100, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div role="dialog" aria-label="Mes rappels par e-mail" onClick={e => e.stopPropagation()} style={{ ...card, background: '#fff', padding: 20, width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 800, color: COLORS.text }}><Bell size={17} color={COLORS.primary} /> Mes rappels par e-mail</div>
          <button onClick={onClose} aria-label="Fermer" style={{ border: 'none', background: '#f1f5f9', width: 30, height: 30, borderRadius: 8, cursor: 'pointer' }}><X size={16} /></button>
        </div>
        <div style={{ fontSize: 12.5, color: COLORS.muted, marginBottom: 8 }}>Choisissez les rappels que vous voulez recevoir. Les autres e-mails (convocation, compte rendu disponible…) ne sont pas concernés.</div>
        {!prefs && !error && <Loader2 size={18} className="spin" />}
        {prefs && kinds.map(kind => {
          const on = prefs[kind];
          return (
            <div key={kind} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', borderTop: `1px solid ${COLORS.border}`, padding: '12px 0' }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: COLORS.text }}>{LABELS[kind].title}</div>
                <div style={{ fontSize: 12, color: COLORS.muted, lineHeight: 1.5 }}>{LABELS[kind].detail}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Me rappeler</span>
                <Switch on={on} label={`Me rappeler : ${LABELS[kind].title}`} disabled={busy !== null} onClick={() => toggle(kind)} />
              </div>
            </div>
          );
        })}
        {error && <div style={{ display: 'flex', gap: 7, alignItems: 'center', marginTop: 8, fontSize: 12.5, fontWeight: 600, color: COLORS.danger }}><AlertCircle size={14} /> {error}</div>}
      </div>
    </div>
  );
}
