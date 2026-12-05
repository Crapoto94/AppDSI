import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';
import { ClosuresPerAgentView } from '../../Tickets/ClosuresPerAgentKpi';
import { useClosuresPerAgent } from '../../Tickets/useClosuresPerAgent';

/** Tickets fermés / jour / agent présent : support N1 et autres agents (même endpoint que /tickets/stats). */
export default function TicketsClosuresPerAgentWidget() {
  const { token } = useAuth();
  const { data, loading, error } = useClosuresPerAgent(token);
  return (
    <WidgetWrapper title="Tickets fermés / jour / agent présent" loading={loading} error={error}>
      {data
        ? <ClosuresPerAgentView data={data} compact />
        : <div style={{ fontSize: 12, color: '#94a3b8' }}>Aucune donnée.</div>}
    </WidgetWrapper>
  );
}
