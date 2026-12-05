import { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

/** Cohérence serveurs de la cartographie ↔ hôtes Studio IRS (même source que la vue « Serveurs ↔ Studio IRS »). */
export default function CartoStudioIrsWidget() {
  const { token } = useAuth();
  const [r, setR] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    axios.get('/api/carto/irs/coherence', { headers: { Authorization: `Bearer ${token}` }, params: { lecture: 1 } })
      .then((x) => setR(x.data)).catch((e) => setError(e.response?.data?.message || 'Erreur')).finally(() => setLoading(false));
  }, [token]);

  const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  const rattaches = len(r?.rattaches), sansHote = len(r?.sans_hote);
  const attendus = Array.isArray(r?.sans_hote) ? r.sans_hote.filter((s: any) => s.agent_attendu).length : 0;
  const taux = rattaches + sansHote ? Math.round((100 * rattaches) / (rattaches + sansHote)) : 0;
  const kpis = r ? [
    { label: 'Serveurs rattachés', value: `${taux} %`, sub: `${rattaches} serveurs carto`, color: taux >= 90 ? '#16a34a' : '#854d0e' },
    { label: 'Carto sans hôte', value: attendus, sub: `agent attendu (${sansHote - attendus} sans agent attendu)`, color: attendus ? '#991b1b' : '#16a34a' },
    { label: 'Hôtes sans fiche', value: len(r.hotes_sans_fiche), sub: 'serveurs Studio IRS absents de la carto', color: len(r.hotes_sans_fiche) ? '#991b1b' : '#16a34a' },
  ] : [];
  return (
    <WidgetWrapper title="Serveurs carto ↔ Studio IRS" loading={loading} error={error}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, alignContent: 'start', height: '100%' }}>
        {kpis.map((k) => (
          <a key={k.label} href="/cartographie?vue=studio-irs" style={{ textDecoration: 'none', background: '#f8fafc', borderRadius: 8, padding: '8px 10px', borderLeft: `3px solid ${k.color}` }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: k.color }}>{k.value}</div>
            <div style={{ fontSize: 11, color: '#374151', marginTop: 2, fontWeight: 600 }}>{k.label}</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>{k.sub}</div>
          </a>
        ))}
      </div>
    </WidgetWrapper>
  );
}
