import WidgetWrapper from './WidgetWrapper';
import usePlanSecurisation from './usePlanSecurisation';
import { stats, couverture } from '../../PlanSecurisation/shared';

export default function SecurisationKpiWidget() {
  const { data, loading, error } = usePlanSecurisation();
  const chantiers = data?.chantiers ?? [];
  const s = stats(chantiers);
  const nonCouverts = (data?.objectifs ?? []).filter(o => couverture(o.numero, chantiers).niveau === 'aucun').length;
  const kpis = data ? [
    { label: 'Avancement moyen', value: `${s.avancement} %`, color: '#4338ca' },
    { label: 'En cours', value: `${s.enCours} / ${s.total}`, color: '#854d0e' },
    { label: 'Terminés', value: s.termines, color: '#16a34a' },
    { label: 'Échéance dépassée', value: s.enRetard, color: '#991b1b' },
    { label: 'Avec blocage', value: s.bloques, color: '#c2410c' },
    { label: 'Objectifs ANSSI non couverts', value: nonCouverts, color: '#991b1b' },
  ] : [];

  return (
    <WidgetWrapper title="Plan de sécurisation" loading={loading} error={error}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, alignContent: 'start' }}>
        {kpis.map(k => (
          <div key={k.label} style={{ background: '#f8fafc', borderRadius: 8, padding: '8px 10px', borderLeft: `3px solid ${k.color}` }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: k.color }}>{k.value}</div>
            <div style={{ fontSize: 11, color: '#374151', fontWeight: 600 }}>{k.label}</div>
          </div>
        ))}
      </div>
    </WidgetWrapper>
  );
}
