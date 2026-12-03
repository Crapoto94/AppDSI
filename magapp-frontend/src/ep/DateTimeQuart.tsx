import { useState } from 'react';
import { input } from './ui';

// Premier jour où un rendez-vous d'entretien peut être fixé (contrôlé aussi côté serveur)
export const DATE_MIN_RDV = '2026-10-01';

// Heures proposées au quart d'heure, de 7 h à 20 h 45
const TIMES = Array.from({ length: 14 * 4 }, (_, i) => `${String(7 + Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);

/** Date et heure de rendez-vous (« AAAA-MM-JJTHH:mm »), minutes limitées à 00, 15, 30 et 45. */
export default function DateTimeQuart({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const date = (value || '').slice(0, 10);
  const time = (value || '').slice(11, 16);
  const [pending, setPending] = useState('09:00'); // heure choisie avant la date
  const current = time || pending;
  // un rendez-vous déjà enregistré hors de cette grille reste affiché tel quel
  const options = TIMES.includes(current) ? TIMES : [...TIMES, current].sort();
  // Taper « 08/12/26 » dans le champ date donne l'année 0026 : on la replace au XXIe siècle
  const fixYear = (v: string) => v.replace(/^(\d{4})/, y => (Number(y) < 100 ? String(2000 + Number(y)).padStart(4, '0') : y));
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <input style={{ ...input, flex: 1, minWidth: 200, fontSize: 18, fontWeight: 700, padding: '10px 12px' }} type="date" aria-label="Date" min={DATE_MIN_RDV} max="2100-12-31" value={date}
        onChange={e => onChange(e.target.value ? `${fixYear(e.target.value)}T${current}` : '')} />
      <select style={{ ...input, width: 'auto', fontSize: 18, fontWeight: 700 }} aria-label="Heure" value={current}
        onChange={e => { setPending(e.target.value); if (date) onChange(`${date}T${e.target.value}`); }}>
        {options.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
    </div>
  );
}
