import WidgetWrapper from './WidgetWrapper';
import usePlanSecurisation from './usePlanSecurisation';
import { COUVERTURES, couverture } from '../../PlanSecurisation/shared';

export default function SecurisationCouvertureWidget() {
  const { data, loading, error } = usePlanSecurisation();

  return (
    <WidgetWrapper title="Couverture ReCyF (ANSSI, document de travail)" loading={loading} error={error}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {(data?.objectifs ?? []).map(o => {
          const c = COUVERTURES[couverture(o.numero, data?.chantiers ?? []).niveau];
          return (
            <span key={o.numero} title={`${o.numero}. ${o.titre} — ${c.label}`}
              style={{ width: 34, textAlign: 'center', borderRadius: 6, padding: '6px 0', fontSize: 12, fontWeight: 700, color: c.color, background: c.bg }}>{o.numero}</span>
          );
        })}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10, fontSize: 11 }}>
        {Object.values(COUVERTURES).map(c => <span key={c.label} style={{ color: c.color }}>■ {c.label}</span>)}
      </div>
    </WidgetWrapper>
  );
}
