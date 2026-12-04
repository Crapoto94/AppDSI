import { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../contexts/AuthContext';
import type { PlanData } from '../../PlanSecurisation/shared';

/** Données du plan de sécurisation pour les widgets (réservées aux comptes ayant accès au module). */
export default function usePlanSecurisation() {
  const { token } = useAuth();
  const [data, setData] = useState<PlanData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    axios.get('/api/securisation', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setData(r.data))
      .catch(e => setError(e.response?.data?.message || e.response?.data?.error || 'Erreur'))
      .finally(() => setLoading(false));
  }, [token]);

  return { data, loading, error };
}
