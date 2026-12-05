import { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

/** Fiches cartographiques les moins complètes (GET /api/carto/stats → apps_low). */
export default function CartoCompletudeWidget() {
  const { token } = useAuth();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    axios.get('/api/carto/stats', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => setRows(Array.isArray(r.data?.apps_low) ? r.data.apps_low : [])).catch((e) => setError(e.response?.data?.message || 'Erreur')).finally(() => setLoading(false));
  }, [token]);
  return (
    <WidgetWrapper title="Fiches applicatives à compléter" loading={loading} error={error}>
      {!rows.length && <div style={{ fontSize: 12, color: '#16a34a' }}>Toutes les fiches sont complètes à plus de 50 %.</div>}
      {rows.slice(0, 30).map((a) => (
        <a key={a.id} href={`/cartographie?objet=${a.id}`} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', borderBottom: '1px solid #f1f5f9', fontSize: 12, textDecoration: 'none', color: '#1e293b' }}>
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
          <span style={{ fontSize: 10.5, color: '#94a3b8' }}>{a.cdp || 'sans CdP'}</span>
          <span style={{ width: 46, height: 5, background: '#f1f5f9', borderRadius: 3 }}><span style={{ display: 'block', width: `${a.completeness}%`, height: 5, borderRadius: 3, background: a.completeness < 25 ? '#ef4444' : '#f59e0b' }} /></span>
          <b style={{ width: 30, textAlign: 'right' }}>{a.completeness}%</b>
        </a>
      ))}
    </WidgetWrapper>
  );
}
