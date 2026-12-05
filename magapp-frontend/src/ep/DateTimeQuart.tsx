import { useEffect, useState } from 'react';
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
  // Saisie en cours : le navigateur envoie l'année chiffre par chiffre (0002, 0020, 0202, 2026).
  // On la garde localement et on ne la transmet qu'une fois complète : la réécrire en direct
  // (0002 → 2002) faisait repartir la saisie et seul le dernier chiffre changeait.
  const [draft, setDraft] = useState(date);
  useEffect(() => { setDraft(date); }, [date]); // date choisie ailleurs (créneaux libres…)
  const current = time || pending;
  // un rendez-vous déjà enregistré hors de cette grille reste affiché tel quel
  const options = TIMES.includes(current) ? TIMES : [...TIMES, current].sort();
  // Taper « 08/12/26 » dans le champ date donne l'année 0026 : on la replace au XXIe siècle,
  // à la sortie du champ seulement
  const fixYear = (v: string) => v.replace(/^(\d{4})/, y => (Number(y) < 100 ? String(2000 + Number(y)).padStart(4, '0') : y));
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <input style={{ ...input, flex: 1, minWidth: 200, fontSize: 18, fontWeight: 700, padding: '10px 12px' }} type="date" aria-label="Date" min={DATE_MIN_RDV} max="2100-12-31" value={draft}
        onChange={e => {
          const v = e.target.value;
          setDraft(v);
          if (!v) onChange('');
          else if (Number(v.slice(0, 4)) >= 1000) onChange(`${v}T${current}`);
        }}
        onBlur={() => {
          if (!draft || Number(draft.slice(0, 4)) >= 1000) return;
          const fixed = fixYear(draft);
          setDraft(fixed);
          if (Number(fixed.slice(0, 4)) >= 1000) onChange(`${fixed}T${current}`);
        }} />
      <select style={{ ...input, width: 'auto', fontSize: 18, fontWeight: 700 }} aria-label="Heure" value={current}
        onChange={e => { setPending(e.target.value); if (date) onChange(`${date}T${e.target.value}`); }}>
        {options.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
    </div>
  );
}
