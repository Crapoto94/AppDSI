/** Données du KPI « tickets fermés par jour et par agent présent » (GET /api/tickets/stats/closures-per-agent). */
import { useEffect, useState } from 'react';
import axios from 'axios';

export interface WeekPoint { week_start: string; closed: number; present: number; days: number; ratio: number | null }
export interface GroupSeries {
  key: string;
  label: string;
  members: { username: string; nom: string }[];
  weeks: WeekPoint[];
  currentWeek: WeekPoint;
  previousWeek: WeekPoint;
  delta: number | null;
  deltaPct: number | null;
  trend: 'up' | 'down' | 'flat';
}
export interface ClosuresPerAgentData {
  from: string;
  to: string;
  historyStart: string | null;
  supportGroup: string;
  excludedAgents?: string[];
  definition: string;
  support: GroupSeries;
  others: GroupSeries;
}

/** Récupère les deux séries (hook partagé page / widget). */
export function useClosuresPerAgent(token: string | null | undefined) {
  const [data, setData] = useState<ClosuresPerAgentData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    axios.get('/api/tickets/stats/closures-per-agent', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { if (!cancelled) { setData(r.data && r.data.support ? r.data : null); setError(null); } })
      .catch(e => { if (!cancelled) setError(e.response?.data?.message || 'Erreur de chargement'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token]);
  return { data, loading, error };
}
