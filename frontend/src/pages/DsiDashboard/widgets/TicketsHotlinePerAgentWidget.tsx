import { useEffect, useState } from 'react';
import axios from 'axios';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

/**
 * Téléphonie de la hotline : appels reçus par agent présent et par agent de hotline,
 * semaine par semaine sur l'année en cours (même endpoint que /tickets/stats).
 */
interface Week { week_start: string; week: number; received: number; per_present: number | null; per_hotline: number | null }

const fmt = (n: number | null | undefined) => (n == null ? '-' : (Math.round(n * 10) / 10).toLocaleString('fr-FR'));

export default function TicketsHotlinePerAgentWidget() {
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

  const last = [...weeks].reverse().find(w => w.per_present != null);
  const series = weeks.map(w => ({ label: `S${w.week}`, per_present: w.per_present, per_hotline: w.per_hotline }));
  return (
    <WidgetWrapper title={`Appels hotline par agent (${year})`} loading={loading} error={error}>
      {!weeks.length
        ? <div style={{ fontSize: 12, color: '#94a3b8' }}>Aucune donnée de téléphonie pour {year}.</div>
        : (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            {last && (
              <div style={{ fontSize: 11, color: '#64748b', marginBottom: 4 }}>
                Semaine {last.week} : <b style={{ color: '#6366f1' }}>{fmt(last.per_present)}</b> appels/j par technicien SSD présent ·{' '}
                <b style={{ color: '#16a34a' }}>{fmt(last.per_hotline)}</b> par agent de hotline
              </div>
            )}
            <div style={{ flex: 1, minHeight: 0 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 10, fill: '#64748b' }} width={28} />
                  <Tooltip formatter={(v: any, name: any) => [fmt(Number(v)), name]} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="per_present" name="Par technicien SSD présent" stroke="#6366f1" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="per_hotline" name="Par agent de hotline" stroke="#16a34a" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
    </WidgetWrapper>
  );
}
