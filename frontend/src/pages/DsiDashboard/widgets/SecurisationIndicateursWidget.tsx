import WidgetWrapper from './WidgetWrapper';
import usePlanSecurisation from './usePlanSecurisation';
import { isPlanned } from '../../PlanSecurisation/shared';

export default function SecurisationIndicateursWidget() {
  const { data, loading, error } = usePlanSecurisation();
  const lignes = (data?.chantiers ?? []).filter(isPlanned).flatMap(c => c.indicateurs.map((i, n) => ({ c, i, n })));
  const mesures = lignes.filter(l => l.i.valeur);

  return (
    <WidgetWrapper title="Indicateurs de sécurisation" loading={loading} error={error}>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{mesures.length} renseigné(s) sur {lignes.length}</div>
      {mesures.map(({ c, i, n }) => (
        <div key={`${c.id}-${n}`} style={{ display: 'flex', gap: 8, padding: '4px 0', borderBottom: '1px solid #f1f5f9', fontSize: 12 }}>
          <span style={{ flex: 1 }}>{i.libelle}<span style={{ color: '#94a3b8' }}> — {c.titre}</span></span>
          <strong style={{ color: '#4338ca' }}>{i.valeur}</strong>
          <span style={{ color: '#94a3b8' }}>cible {i.cible || '—'}</span>
        </div>
      ))}
    </WidgetWrapper>
  );
}
