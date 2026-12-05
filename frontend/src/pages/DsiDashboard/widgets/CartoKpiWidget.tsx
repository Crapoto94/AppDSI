import { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

const parseNum = (v: any) => { const n = typeof v === 'string' ? parseFloat(v.replace(',', '.').replace(/[^\d.-]/g, '')) : Number(v); return isNaN(n) ? 0 : n; };

/** KPIs de la cartographie du SI (même source que la vue d'ensemble : GET /api/carto/stats). */
export default function CartoKpiWidget() {
  const { token } = useAuth();
  const [s, setS] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    axios.get('/api/carto/stats', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => setS(r.data)).catch((e) => setError(e.response?.data?.message || 'Erreur')).finally(() => setLoading(false));
  }, [token]);

  const kpis = s ? [
    { label: 'Applications', value: parseNum(s.apps_total), sub: `${parseNum(s.flows)} flux`, color: '#6d28d9' },
    { label: 'Complétude des fiches', value: `${parseNum(s.completeness_avg)} %`, sub: `${(s.apps_low || []).length} < 50 %`, color: parseNum(s.completeness_avg) >= 70 ? '#16a34a' : '#854d0e' },
    { label: 'Critiques (DICT 4)', value: parseNum(s.apps_critical), sub: `${parseNum(s.apps_no_dict)} non évaluées`, color: '#991b1b' },
    { label: 'Sans chef de projet', value: parseNum(s.apps_no_cdp), sub: 'applications', color: '#c2410c' },
    { label: 'Serveurs logiques', value: parseNum(s.servers_total), sub: `${(s.servers_obsolete || []).length} OS obsolètes`, color: '#10b981' },
  ] : [];
  return (
    <WidgetWrapper title="Cartographie du SI" loading={loading} error={error}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, alignContent: 'start', height: '100%' }}>
        {kpis.map((k) => (
          <a key={k.label} href="/cartographie" style={{ textDecoration: 'none', background: '#f8fafc', borderRadius: 8, padding: '8px 10px', borderLeft: `3px solid ${k.color}` }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: k.color }}>{k.value}</div>
            <div style={{ fontSize: 11, color: '#374151', marginTop: 2, fontWeight: 600 }}>{k.label}</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>{k.sub}</div>
          </a>
        ))}
      </div>
    </WidgetWrapper>
  );
}
