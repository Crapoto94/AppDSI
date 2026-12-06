import { createContext, useContext, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// Filtres de l'écran actif affichés dans le menu de gauche, sous l'action en cours (plus de place pour la carte et les listes).
// Chaque écran rend ses filtres dans <Filtres vue="…"> ; ils n'apparaissent que si cet écran est celui qui est affiché.
export const FiltresContexte = createContext<{ zone: HTMLElement | null; vue: string }>({ zone: null, vue: '' });

export function Filtres({ vue, children }: { vue: string; children: ReactNode }) {
  const { zone, vue: active } = useContext(FiltresContexte);
  if (!zone || active !== vue) return null;
  return createPortal(<div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>, zone);
}

/** Un réglage du menu : petit titre + contrôle. */
export function Reglage({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 700, color: '#64748b', marginBottom: 4 }}>{titre}</div>
      {children}
    </div>
  );
}

export const selectMenu: CSSProperties = { width: '100%', padding: '5px 6px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.78rem', background: '#fff' };

/** Choix exclusif en liste verticale (onglets d'un écran, modes). */
export function Choix<T extends string | number | boolean>({ valeur, options, onChange }: { valeur: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {options.map(([v, libelle]) => (
        <button key={String(v)} onClick={() => onChange(v)}
          style={{ display: 'flex', alignItems: 'center', gap: 6, textAlign: 'left', padding: '5px 8px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: '0.78rem',
            background: valeur === v ? '#0078a4' : 'transparent', color: valeur === v ? '#fff' : '#334155', fontWeight: valeur === v ? 700 : 500 }}>
          {libelle}
        </button>
      ))}
    </div>
  );
}
