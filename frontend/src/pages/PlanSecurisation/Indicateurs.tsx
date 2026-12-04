import { fmtDate, STATUTS } from './shared';
import type { Chantier } from './shared';

const th: React.CSSProperties = { textAlign: 'left', padding: '9px 10px', fontSize: 11, textTransform: 'uppercase', color: '#64748b', borderBottom: '1px solid #e2e8f0' };
const td: React.CSSProperties = { padding: 10, fontSize: 12.5, borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' };

/** Tous les indicateurs de contrôle des chantiers retenus par les filtres. */
export default function Indicateurs({ chantiers, onOpen }: { chantiers: Chantier[]; onOpen: (c: Chantier) => void }) {
  const lignes = chantiers.flatMap(c => c.indicateurs.map((i, n) => ({ c, i, n })));
  const mesures = lignes.filter(l => l.i.valeur).length;
  return (
    <>
      <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 8 }}>{mesures} indicateur(s) renseigné(s) sur {lignes.length}. Cliquer sur un chantier pour saisir une valeur.</div>
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 900 }}>
          <thead><tr>{['Chantier', 'Indicateur', 'Méthode d’obtention', 'Cible', 'Fréquence', 'Dernière valeur'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>
            {lignes.map(({ c, i, n }) => (
              <tr key={`${c.id}-${n}`}>
                <td style={{ ...td, minWidth: 180 }}>
                  <button type="button" onClick={() => onOpen(c)} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: '#4338ca', fontWeight: 600, textAlign: 'left' }}>{c.titre}</button>
                  <div style={{ fontSize: 11, color: '#94a3b8' }}>{STATUTS[c.statut]?.label}</div>
                </td>
                <td style={{ ...td, fontWeight: 600 }}>{i.libelle}</td>
                <td style={{ ...td, minWidth: 260, color: '#475569' }}>{i.methode || '—'}</td>
                <td style={td}>{i.cible || '—'}</td>
                <td style={td}>{i.frequence || '—'}</td>
                <td style={td}>{i.valeur || <span style={{ color: '#94a3b8' }}>non mesuré</span>}{i.date_mesure && <div style={{ fontSize: 11, color: '#94a3b8' }}>{fmtDate(i.date_mesure)}</div>}</td>
              </tr>
            ))}
            {!lignes.length && <tr><td colSpan={6} style={{ ...td, textAlign: 'center', color: '#94a3b8' }}>Aucun indicateur.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
