import { useEffect, useState } from 'react';
import axios from 'axios';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

/**
 * Hotline : appels reçus et tickets créés par téléphone, semaine par semaine sur l'année en cours,
 * avec la part des appels qui donnent un ticket (même endpoint que /tickets/stats).
 */
interface Week { week: number; received: number; phone_tickets: number; ticket_rate: number | null }

export default function TicketsHotlineTicketRateWidget() {
  const { token } = useAuth();
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    axios.get('/api/tickets/hotline/stats', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { setWeeks(Array.isArray(r.data?.weeks) ? r.data.weeks : []); if (r.data?.year) setYear(r.data.year); })
      .catch(e => setError(e.response?.data?.message || 'Erreur'))
      .finally(() => setLoading(false));
  }, [token]);

  const totalCalls = weeks.reduce((s, w) => s + (Number(w.received) || 0), 0);
  const totalTickets = weeks.reduce((s, w) => s + (Number(w.phone_tickets) || 0), 0);
  const series = weeks.map(w => ({ label: `S${w.week}`, received: w.received, tickets: w.phone_tickets, rate: w.ticket_rate }));
  return (
    <WidgetWrapper title={`Tickets téléphone / appels (${year})`} loading={loading} error={error}>
      {!weeks.length
        ? <div style={{ fontSize: 12, color: '#94a3b8' }}>Aucune donnée de téléphonie pour {year}.</div>
        : (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <div style={{ fontSize: 11, color: '#64748b', marginBottom: 4 }}>
              {totalTickets.toLocaleString('fr-FR')} tickets créés par téléphone pour {totalCalls.toLocaleString('fr-FR')} appels reçus ·{' '}
              <b style={{ color: '#b45309' }}>{totalCalls ? (Math.round((totalTickets / totalCalls) * 1000) / 10).toLocaleString('fr-FR') : '-'} %</b>
            </div>
            <div style={{ flex: 1, minHeight: 0 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} />
                  <YAxis yAxisId="left" tick={{ fontSize: 10, fill: '#64748b' }} width={30} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: '#b45309' }} width={34} tickFormatter={(v: number) => `${v} %`} />
                  <Tooltip formatter={(v: any, name: any) => [name === 'Tickets / appels' ? `${v ?? '-'} %` : Number(v).toLocaleString('fr-FR'), name]} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar yAxisId="left" dataKey="received" name="Appels reçus" fill="#c7d2fe" />
                  <Bar yAxisId="left" dataKey="tickets" name="Tickets téléphone" fill="#f59e0b" />
                  <Line yAxisId="right" type="monotone" dataKey="rate" name="Tickets / appels" stroke="#b45309" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
    </WidgetWrapper>
  );
}
