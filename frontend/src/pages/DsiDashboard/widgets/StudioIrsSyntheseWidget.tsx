import { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

const parseNum = (v: any) => { const n = typeof v === 'string' ? parseFloat(v.replace(',', '.').replace(/[^\d.-]/g, '')) : Number(v); return isNaN(n) ? 0 : n; };

/** Indicateurs clés de Studio IRS (même source que l'onglet Synthèse d'Admin → Studio IRS : GET dashboard/summary). */
export default function StudioIrsSyntheseWidget() {
  const { token } = useAuth();
  const [d, setD] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    axios.get('/api/infra/studio-irs/browse/dashboard/summary', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => setD(r.data)).catch((e) => setError(e.response?.data?.message || 'Erreur')).finally(() => setLoading(false));
  }, [token]);

  const v = (path: string) => parseNum(path.split('.').reduce((o: any, k) => o?.[k], d));
  const hosts = v('hosts.total');
  const kpis = d ? [
    { label: 'Hôtes en ligne', value: `${v('hosts.online')} / ${hosts}`, sub: `${v('hosts.offline')} hors ligne`, color: '#1e40af' },
    { label: 'Alertes critiques', value: v('alerts.critical'), sub: `${v('alerts.firing')} alertes en cours`, color: v('alerts.critical') ? '#991b1b' : '#16a34a' },
    { label: 'Vulnérabilités critiques', value: v('vuln.critical'), sub: `${v('vuln.high')} élevées`, color: v('vuln.critical') ? '#991b1b' : '#16a34a' },
    { label: 'Checks en panne', value: v('health_checks.down') + v('network_checks.down'), sub: `${v('health_checks.degraded')} dégradés`, color: v('health_checks.down') + v('network_checks.down') ? '#991b1b' : '#16a34a' },
    { label: 'Hôtes à mettre à jour', value: v('patches.hosts_with_updates'), sub: `${v('patches.total_updates')} mises à jour`, color: '#854d0e' },
    { label: 'Sauvegardes en échec', value: v('backups.failed_24h') + v('veeamone.jobs_failed'), sub: '24 h + Veeam ONE', color: v('backups.failed_24h') + v('veeamone.jobs_failed') ? '#991b1b' : '#16a34a' },
  ] : [];
  return (
    <WidgetWrapper title="Studio IRS — synthèse" loading={loading} error={error}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, alignContent: 'start', height: '100%' }}>
        {kpis.map((k) => (
          <a key={k.label} href="/admin/studio-irs" style={{ textDecoration: 'none', background: '#f8fafc', borderRadius: 8, padding: '8px 10px', borderLeft: `3px solid ${k.color}` }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: k.color }}>{k.value.toLocaleString('fr-FR')}</div>
            <div style={{ fontSize: 11, color: '#374151', marginTop: 2, fontWeight: 600 }}>{k.label}</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>{k.sub}</div>
          </a>
        ))}
      </div>
    </WidgetWrapper>
  );
}
