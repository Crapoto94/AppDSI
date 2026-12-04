import WidgetWrapper from './WidgetWrapper';
import usePlanSecurisation from './usePlanSecurisation';
import { STATUTS, isLate } from '../../PlanSecurisation/shared';

export default function SecurisationChantiersWidget() {
  const { data, loading, error } = usePlanSecurisation();
  const chantiers = (data?.chantiers ?? []).filter(c => c.statut !== 'abandonne');

  return (
    <WidgetWrapper title="Chantiers de sécurisation" loading={loading} error={error}>
      {chantiers.map(c => (
        <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', borderBottom: '1px solid #f1f5f9', fontSize: 12 }}>
          <span style={{ flex: 1, color: isLate(c) ? '#991b1b' : '#1e293b' }}>{c.titre}</span>
          <span style={{ fontSize: 10, fontWeight: 700, borderRadius: 999, padding: '1px 7px', color: STATUTS[c.statut]?.color, background: STATUTS[c.statut]?.bg }}>{STATUTS[c.statut]?.label}</span>
          <span style={{ width: 36, textAlign: 'right', color: '#64748b' }}>{c.avancement} %</span>
        </div>
      ))}
    </WidgetWrapper>
  );
}
