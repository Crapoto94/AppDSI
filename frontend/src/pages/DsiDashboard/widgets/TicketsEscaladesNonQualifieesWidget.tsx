import { useEffect, useState } from 'react';
import axios from 'axios';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

const parseNum = (v: any) => { const n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : Number(v); return isNaN(n) ? 0 : n; };
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const monthLabel = (m: string) => { const [y, mo] = (m || '').split('-'); return mo ? `${MONTHS[parseInt(mo, 10) - 1] || mo} ${y.slice(2)}` : m; };

interface Data {
  from: string;
  totals: { escalated: number; escalated_by_ssd: number; qualified: number; called: number; without_qualif_nor_call: number; without_qualif_nor_call_by_ssd: number };
  by_month: { month: string; escalated: number; without_qualif_nor_call: number }[];
  by_agent: { agent: string; escalated: number; without_qualif_nor_call: number }[];
  method: string;
}

/** Tickets escaladés sans qualification SSD ni appel tracé (endpoint /api/tickets/stats/escalations-sans-qualification). */
export default function TicketsEscaladesNonQualifieesWidget() {
  const { token } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    axios.get('/api/tickets/stats/escalations-sans-qualification', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setData(r.data || null))
      .catch(e => setError(e.response?.data?.message || 'Erreur'))
      .finally(() => setLoading(false));
  }, [token]);

  const t = data?.totals;
  const esc = parseNum(t?.escalated);
  const bad = parseNum(t?.without_qualif_nor_call);
  const rate = esc > 0 ? Math.round((bad / esc) * 100) : 0;
  const series = Array.isArray(data?.by_month)
    ? data!.by_month.map(m => {
        const total = parseNum(m.escalated), nq = parseNum(m.without_qualif_nor_call);
        return { label: monthLabel(m.month), 'Sans qualif. ni appel': nq, 'Qualifiées ou appelées': Math.max(0, total - nq) };
      })
    : [];
  const agents = Array.isArray(data?.by_agent) ? data!.by_agent.slice(0, 4) : [];
  const fromLabel = data?.from ? new Date(data.from).toLocaleDateString('fr-FR') : '';

  return (
    <WidgetWrapper title="Escalades sans qualification SSD" loading={loading} error={error}>
      {!data ? <div style={{ fontSize: 12, color: '#94a3b8' }}>Aucune donnée.</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 6 }} title={data.method}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            <div style={{ background: '#fee2e2', borderRadius: 8, padding: '6px 8px', borderLeft: '3px solid #991b1b' }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: '#991b1b' }}>{bad}</div>
              <div style={{ fontSize: 10, color: '#374151', fontWeight: 600 }}>sans qualif. ni appel</div>
            </div>
            <div style={{ background: '#f8fafc', borderRadius: 8, padding: '6px 8px', borderLeft: '3px solid #6366f1' }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: '#6366f1' }}>{esc}</div>
              <div style={{ fontSize: 10, color: '#374151', fontWeight: 600 }}>escalades depuis le {fromLabel}</div>
            </div>
            <div style={{ background: '#fef9c3', borderRadius: 8, padding: '6px 8px', borderLeft: '3px solid #854d0e' }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: '#854d0e' }}>{rate} %</div>
              <div style={{ fontSize: 10, color: '#374151', fontWeight: 600 }}>des escalades</div>
            </div>
          </div>
          <div style={{ flex: 1, minHeight: 80 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 10 }} />
                <Bar dataKey="Sans qualif. ni appel" stackId="a" fill="#dc2626" />
                <Bar dataKey="Qualifiées ou appelées" stackId="a" fill="#cbd5e1" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {agents.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {agents.map(a => (
                <span key={a.agent} style={{ fontSize: 10, background: '#f1f5f9', color: '#334155', borderRadius: 10, padding: '2px 8px' }}>
                  {a.agent} : <b style={{ color: '#991b1b' }}>{parseNum(a.without_qualif_nor_call)}</b>/{parseNum(a.escalated)}
                </span>
              ))}
            </div>
          )}
          <div style={{ fontSize: 9, color: '#94a3b8' }}>Appel = bouton « 📞 Appel » ou suivi SSD qui mentionne un appel, avant l'escalade.</div>
        </div>
      )}
    </WidgetWrapper>
  );
}
