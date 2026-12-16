import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import Header from '../../components/Header';
import LiveChatAnalysis from './LiveChatAnalysis';
import ClosuresPerAgentCard from './ClosuresPerAgentKpi';
import HotlineStatsCard from './HotlineStats';
import axios from 'axios';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  LineChart, Line, ResponsiveContainer, PieChart, Pie, Cell,
  AreaChart, Area, ComposedChart,
} from 'recharts';
import {
  AlertTriangle, TrendingUp, TrendingDown, Minus, Clock,
  Ticket, CheckCircle, XCircle, Users, AlertCircle,
  ArrowLeft, Calendar,
} from 'lucide-react';

const COLORS = {
  indigo: '#6366f1', indigoLight: '#a5b4fc', indigoBg: '#eef2ff',
  amber: '#f59e0b', amberLight: '#fcd34d', amberBg: '#fffbeb',
  green: '#22c55e', greenLight: '#86efac', greenBg: '#f0fdf4',
  red: '#ef4444', redLight: '#fca5a5', redBg: '#fef2f2',
  slate: '#64748b', slateLight: '#cbd5e1',
  blue: '#3b82f6', blueLight: '#93c5fd',
  teal: '#14b8a6',
  pink: '#ec4899',
  purple: '#a855f7',
};

const STATUS_COLORS: Record<string, string> = {
  'Nouveau': '#6366f1', 'Affecté': '#3b82f6', 'En cours': '#f59e0b',
  'En attente utilisateur': '#64748b', 'En attente fournisseur': '#94a3b8',
  'Résolu': '#22c55e', 'Fermé': '#16a34a', 'Rejeté': '#ef4444',
};

const PIE_COLORS = [COLORS.indigo, COLORS.amber, COLORS.green, COLORS.red, COLORS.blue, COLORS.teal, COLORS.pink, COLORS.purple];

function fmt(n: number | undefined | null): string {
  if (n == null) return '0';
  return n.toLocaleString('fr-FR');
}

function fmtPct(n: number | undefined | null): string {
  if (n == null) return '-';
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
}

function fmtHours(h: number | undefined | null): string {
  if (h == null || h === 0) return '-';
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 24) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} j`;
}

export default function TicketsStats() {
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const tok = token || localStorage.getItem('token');
  const headers = { Authorization: `Bearer ${tok}` };

  const [stats, setStats] = useState<any>(null);
  const [globalStats, setGlobalStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adSyncState, setAdSyncState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [adSyncMsg, setAdSyncMsg] = useState<string>('');

  const handleAdSync = useCallback(async () => {
    if (adSyncState === 'loading') return;
    setAdSyncState('loading');
    setAdSyncMsg('');
    try {
      const r = await axios.post('/api/tickets/admin/sync-org-from-ad', {}, { headers });
      setAdSyncMsg(r.data.message || 'Synchronisation terminée.');
      setAdSyncState('done');
    } catch (e: any) {
      setAdSyncMsg(e.response?.data?.message || e.message || 'Erreur');
      setAdSyncState('error');
    }
  }, [adSyncState, headers]);

  // ── Filtre groupe ───────────────────────────────────────────
  const [groups, setGroups] = useState<any[]>([]);
  const [fGroup, setFGroup] = useState<string>('');

  useEffect(() => {
    if (!tok) return;
    axios.get('/api/tickets/admin/groups', { headers })
      .then(r => setGroups(r.data || []))
      .catch(() => {});
  }, [tok]);

  // ── Filtres période (année / mois / glissante) ──────────────
  const _now = new Date();
  const [filterMode, setFilterMode] = useState<'all' | 'year' | 'month' | 'rolling'>('rolling');
  const [fYear, setFYear] = useState(_now.getFullYear());
  const [fMonth, setFMonth] = useState(_now.getMonth() + 1);
  const [fRolling, setFRolling] = useState<'today' | '7d' | '30d' | '90d'>('30d');

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const ymd = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const computeRange = useCallback((): { from: string | null; to: string | null } => {
    if (filterMode === 'year') return { from: `${fYear}-01-01`, to: `${fYear}-12-31` };
    if (filterMode === 'month') {
      const last = new Date(fYear, fMonth, 0).getDate();
      return { from: `${fYear}-${pad2(fMonth)}-01`, to: `${fYear}-${pad2(fMonth)}-${pad2(last)}` };
    }
    if (filterMode === 'rolling') {
      const days = { today: 0, '7d': 6, '30d': 29, '90d': 89 }[fRolling];
      const to = new Date();
      const from = new Date(); from.setDate(from.getDate() - days);
      return { from: ymd(from), to: ymd(to) };
    }
    return { from: null, to: null };
  }, [filterMode, fYear, fMonth, fRolling]);

  const fetchStats = useCallback(async () => {
    if (!tok) return;
    setLoading(true);
    setError(null);
    try {
      const { from, to } = computeRange();
      const params: any = (from && to) ? { from, to } : {};
      if (fGroup) params.group_id = fGroup;
      const hasScope = !!(from && to) || !!fGroup;
      // Période courante + (si un filtre est actif) référentiel global tous tickets, pour comparaison
      const [periodRes, globalRes] = await Promise.all([
        axios.get('/api/tickets/stats', { headers, params }),
        hasScope ? axios.get('/api/tickets/stats', { headers, params: {} }) : Promise.resolve(null),
      ]);
      setStats(periodRes.data);
      setGlobalStats(globalRes ? globalRes.data : null);
    } catch (e: any) {
      setError(e.response?.data?.message || e.message);
    } finally {
      setLoading(false);
    }
  }, [tok, computeRange, fGroup]);

  useEffect(() => { fetchStats(); }, [fetchStats]);

  if (loading && !stats) return (
    <div style={{ minHeight: '100vh', background: '#f8fafc' }}>
      <Header />
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: 400 }}>
        <div style={{ width: 40, height: 40, border: '4px solid #e2e8f0', borderTopColor: COLORS.indigo, borderRadius: '50%', animation: 'spin 0.8s linear infinite', marginRight: 16 }} />
        <span style={{ color: COLORS.slate }}>Chargement des statistiques…</span>
      </div>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );

  if (error || !stats) return (
    <div style={{ minHeight: '100vh', background: '#f8fafc' }}>
      <Header />
      <div style={{ textAlign: 'center', padding: 60, color: COLORS.red }}>
        <AlertCircle size={48} style={{ margin: '0 auto 16px' }} />
        <div style={{ fontSize: 18, fontWeight: 600 }}>Erreur</div>
        <div style={{ fontSize: 14, marginTop: 8 }}>{error || 'Impossible de charger les données'}</div>
      </div>
    </div>
  );

  const { overview, statusDistribution, typeDistribution, priorityDistribution,
    monthlyTrend, trend, weeklyCreated, categoryDistribution, groupDistribution, topRequesters,
    technicianAssignments, resolutionTimeTrend, backlogAging,
    slaOverview, hourlyDistribution, reopened30d,
    avgResolutionHours, avgClosureHours, weeklyComparison,
    topRequestersExtended, technicianPerformance, topSoftwares, vipByPriority,
    statusTrend, incidentVsRequestTrend, topObservers, categoryPerformance,
    byDirection, byServiceDirection } = stats;

  // Référentiel global (tous tickets) pour comparaison quand un filtre/période est actif
  const globalOverview = globalStats?.overview || null;

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc' }}>
      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        .stats-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 24px; }
        .stats-table { width: 100%; border-collapse: collapse; font-size: 13px; }
        .stats-table th { text-align: left; padding: 8px 12px; color: #64748b; font-weight: 600; font-size: 12px; border-bottom: 2px solid #e2e8f0; }
        .stats-table td { padding: 8px 12px; border-bottom: 1px solid #f1f5f9; }
        .stats-table tr:hover td { background: #f8fafc; }
      `}</style>
      <Header />

      <div style={{ maxWidth: 1600, margin: '0 auto', padding: '24px 32px' }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
          <div>
            <button onClick={() => navigate('/tickets')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: COLORS.slate, fontSize: 13, display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8 }}><ArrowLeft size={16} /> Retour aux tickets</button>
            <h1 style={{ fontSize: 24, fontWeight: 700, color: '#1e293b', margin: 0 }}>Statistiques du helpdesk</h1>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {/* Sélecteur de mode */}
            <div style={{ display: 'inline-flex', background: '#eef2ff', borderRadius: 8, padding: 3 }}>
              {([['all', 'Tout'], ['year', 'Année'], ['month', 'Mois'], ['rolling', 'Période']] as const).map(([m, lbl]) => (
                <button key={m} onClick={() => setFilterMode(m)}
                  style={{ padding: '6px 12px', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 600,
                    background: filterMode === m ? '#fff' : 'transparent', color: filterMode === m ? COLORS.indigo : COLORS.slate,
                    boxShadow: filterMode === m ? '0 1px 3px rgba(0,0,0,.08)' : 'none' }}>
                  {lbl}
                </button>
              ))}
            </div>
            {(filterMode === 'year' || filterMode === 'month') && (
              <select value={fYear} onChange={e => setFYear(Number(e.target.value))}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, background: '#fff' }}>
                {Array.from({ length: 8 }, (_, i) => _now.getFullYear() - i).map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            )}
            {filterMode === 'month' && (
              <select value={fMonth} onChange={e => setFMonth(Number(e.target.value))}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, background: '#fff' }}>
                {['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'].map((nm, i) => <option key={i} value={i + 1}>{nm}</option>)}
              </select>
            )}
            {filterMode === 'rolling' && (
              <select value={fRolling} onChange={e => setFRolling(e.target.value as any)}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, background: '#fff' }}>
                <option value="today">Aujourd'hui</option>
                <option value="7d">7 derniers jours</option>
                <option value="30d">30 derniers jours</option>
                <option value="90d">90 derniers jours</option>
              </select>
            )}
            <select value={fGroup} onChange={e => setFGroup(e.target.value)}
              title="Filtrer par groupe assigné"
              style={{ padding: '7px 10px', border: `1px solid ${fGroup ? COLORS.indigo : '#e2e8f0'}`, borderRadius: 8, fontSize: 13, background: fGroup ? COLORS.indigoBg : '#fff', color: fGroup ? COLORS.indigo : COLORS.slate, fontWeight: fGroup ? 600 : 400 }}>
              <option value="">👥 Tous les groupes</option>
              {groups.map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
            <button onClick={fetchStats} style={{ padding: '8px 16px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff', cursor: 'pointer', fontSize: 13, color: COLORS.slate }}>{loading ? '⏳' : '🔄'} Actualiser</button>
          </div>
        </div>

        {/* KPI Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14, marginBottom: 24 }}>
          <KpiCard label="Ouverts" value={overview?.open} compare={globalOverview?.open} sub={`${overview?.in_progress || 0} en cours`} color={COLORS.indigo} bg={COLORS.indigoBg} icon={<Ticket size={20} />} />
          <KpiCard label="Critiques" value={overview?.critical_open} compare={globalOverview?.critical_open} sub="Priorité 5" color={COLORS.red} bg={COLORS.redBg} icon={<AlertCircle size={20} />} />
          <KpiCard label="Résolus / jour (moy.)" value={stats?.resolvedAvgPerDay ?? 0} compare={globalStats?.resolvedAvgPerDay} sub="Moyenne quotidienne" color={COLORS.green} bg={COLORS.greenBg} icon={<CheckCircle size={20} />} />
          <KpiCard label="VIP ouverts" value={overview?.vip_open} compare={globalOverview?.vip_open} sub="Élus / directions" color={COLORS.amber} bg={COLORS.amberBg} icon={<Users size={20} />} />
          <KpiCard label="SLA violés" value={overview?.sla_breached} compare={globalOverview?.sla_breached} sub="Engagements" color={COLORS.red} bg={COLORS.redBg} icon={<AlertTriangle size={20} />} />
          <KpiCard label="Résolution moy." value={fmtHours(avgResolutionHours)} compare={globalStats ? fmtHours(globalStats.avgResolutionHours) : undefined} sub="" color={COLORS.teal} bg="#f0fdfa" icon={<Clock size={20} />} />
        </div>

        {/* Row 2 : cards */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Tendance adaptative : créés (histo/aire) + résolus du jour (vert) + comparaison (fond aplati) */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>
              Tendance {trend?.granularity === 'day' ? 'quotidienne' : 'mensuelle'}
            </div>
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={trend?.data || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: COLORS.slate }} interval="preserveStartEnd" minTickGap={16} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: COLORS.slate }} allowDecimals={false} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: COLORS.amber }} allowDecimals={false} />
                <Tooltip />
                <Legend />
                {/* Fond aplati : comparaison (créés 28j avant / mois précédent) */}
                {trend?.compare && (
                  <Area yAxisId="left" type="monotone" dataKey="compare" name={trend?.compareLabel || 'Comparaison'}
                    fill="#e2e8f0" stroke="#cbd5e1" fillOpacity={0.7} strokeWidth={1} />
                )}
                {/* Créés : histogramme si comparaison, sinon aire pleine (vue "Tout") */}
                {trend?.compare ? (
                  <Bar yAxisId="left" dataKey="created" name="Créés" fill={COLORS.indigo} radius={[3, 3, 0, 0]} />
                ) : (
                  <Area yAxisId="left" type="monotone" dataKey="created" name="Créés" fill={COLORS.indigoBg} stroke={COLORS.indigo} fillOpacity={0.85} strokeWidth={2} />
                )}
                {/* Résolus du jour/mois : ligne verte */}
                <Line yAxisId="left" type="monotone" dataKey="resolved" name={`Résolus (${trend?.granularity === 'day' ? 'jour' : 'mois'})`}
                  stroke={COLORS.green} strokeWidth={2.5} dot={{ r: 2 }} />
                {/* Backlog : tickets ouverts à chaque date (axe de droite) */}
                <Line yAxisId="right" type="monotone" dataKey="open" name="Ouverts (backlog)"
                  stroke={COLORS.amber} strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 11, color: COLORS.slate, marginTop: 6 }}>
              {trend?.compare
                ? `Histogramme : créés. Ligne verte : résolus ${trend?.granularity === 'day' ? 'le jour' : 'le mois'}. Ligne orange (axe droit) : tickets ouverts (backlog). Fond gris : ${trend?.compareLabel?.toLowerCase()}.`
                : 'Aire : créés. Ligne verte : résolus. Ligne orange (axe droit) : tickets ouverts (backlog).'}
            </div>
          </div>

          {/* Status distribution */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Répartition par statut</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
              <ResponsiveContainer width="50%" height={280}>
                <PieChart>
                  <Pie data={statusDistribution || []} cx="50%" cy="50%" innerRadius={50} outerRadius={100}
                    dataKey="value" nameKey="name" paddingAngle={2}>
                    {(statusDistribution || []).map((e: any, i: number) => (
                      <Cell key={i} fill={STATUS_COLORS[e.name] || PIE_COLORS[i % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              <div style={{ flex: 1 }}>
                {(statusDistribution || []).slice(0, 7).map((s: any, i: number) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, fontSize: 13 }}>
                    <div style={{ width: 10, height: 10, borderRadius: '50%', background: STATUS_COLORS[s.name] || PIE_COLORS[i % PIE_COLORS.length] }} />
                    <span style={{ flex: 1, color: '#374151' }}>{s.name}</span>
                    <span style={{ fontWeight: 600, color: '#1e293b' }}>{fmt(s.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Tickets fermés par jour et par agent présent (support N1 / autres agents) */}
        <ClosuresPerAgentCard token={tok} />

        {/* Évolution du backlog (tickets actifs) jour par jour, depuis le 1er janvier par défaut */}
        <BacklogEvolutionCard headers={headers} />

        {/* Évolution des modes de soumission (source), pleine largeur, 12 mois par défaut */}
        <SourcesEvolutionCard headers={headers} groupId={fGroup} />

        {/* Chats en direct : indicateurs, performance par technicien, détail de chaque échange */}
        <LiveChatAnalysis headers={headers} />

        {/* Téléphonie de la hotline : rapports Excel du CCSupervisor (CCD) importés chaque mois */}
        <HotlineStatsCard headers={headers} />

        {/* Row 3: three columns */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Type distribution */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Par type</div>
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={typeDistribution || []} cx="50%" cy="50%" innerRadius={45} outerRadius={85}
                  dataKey="value" nameKey="name" paddingAngle={2}>
                  {(typeDistribution || []).map((e: any, i: number) => (
                    <Cell key={i} fill={[COLORS.indigo, COLORS.blue, COLORS.amber, COLORS.slate][i % 4]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 12, color: COLORS.slate, textAlign: 'center' }}>
              {(typeDistribution || []).map((t: any) => `${t.name}: ${fmt(t.value)}`).join(' · ')}
            </div>
          </div>

          {/* Priority distribution */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Priorités (ouverts)</div>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={(priorityDistribution || []).slice().reverse()} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis type="number" tick={{ fontSize: 11, fill: COLORS.slate }} />
                <YAxis dataKey="priority" type="category"
                  tick={{ fontSize: 13, fill: COLORS.slate }}
                  tickFormatter={(v: number) => ['', '1-Très basse', '2-Basse', '3-Normale', '4-Haute', '5-Critique'][v] || `P${v}`} />
                <Tooltip />
                <Bar dataKey="value" name="Tickets" radius={[0, 6, 6, 0]}>
                  {(priorityDistribution || []).map((e: any) => (
                    <Cell key={e.priority} fill={e.priority >= 5 ? COLORS.red : e.priority >= 4 ? COLORS.amber : COLORS.indigo} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* SLA status */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Statut SLA</div>
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={slaOverview || []} cx="50%" cy="50%" innerRadius={45} outerRadius={85}
                  dataKey="value" nameKey="name" paddingAngle={2}>
                  {(slaOverview || []).map((e: any, i: number) => (
                    <Cell key={i} fill={e.name === 'OK' ? COLORS.green : e.name === 'Violé' ? COLORS.red : e.name === 'Avertissement' ? COLORS.amber : COLORS.slate} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 12, color: COLORS.slate, textAlign: 'center' }}>
              {(slaOverview || []).map((s: any) => `${s.name}: ${fmt(s.value)}`).join(' · ')}
            </div>
          </div>
        </div>

        {/* Row 4: two columns - categories + techs */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Top categories */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Catégories les plus sollicitées</div>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={(categoryDistribution || []).slice(0, 10)} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis type="number" tick={{ fontSize: 11, fill: COLORS.slate }} />
                <YAxis type="category" dataKey="name" width={180} tick={{ fontSize: 11, fill: COLORS.slate }} />
                <Tooltip />
                <Bar dataKey="count" name="Tickets" fill={COLORS.indigo} radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Technician workload */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Charge par technicien (ouverts)</div>
            <table className="stats-table">
              <thead>
                <tr>
                  <th>Technicien</th>
                  <th style={{ textAlign: 'center' }}>Tickets</th>
                  <th style={{ width: 100 }}>Charge</th>
                </tr>
              </thead>
              <tbody>
                {(technicianAssignments || []).slice(0, 10).map((t: any, i: number) => {
                  const maxCount = Math.max(...(technicianAssignments || []).map((x: any) => x.count), 1);
                  const pct = (t.count / maxCount) * 100;
                  return (
                    <tr key={i}>
                      <td style={{ fontWeight: 500 }}>{t.name || t.username}</td>
                      <td style={{ textAlign: 'center', fontWeight: 600 }}>{t.count}</td>
                      <td>
                        <div style={{ height: 8, background: '#f1f5f9', borderRadius: 4, overflow: 'hidden' }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: COLORS.indigo, borderRadius: 4 }} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {(!technicianAssignments || technicianAssignments.length === 0) && (
                  <tr><td colSpan={3} style={{ textAlign: 'center', color: COLORS.slate }}>Aucune affectation</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Répartition par groupe assigné */}
        <div className="stats-card" style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b' }}>Répartition par groupe assigné</div>
            <div style={{ fontSize: 12, color: COLORS.slate }}>{(groupDistribution || []).length} groupe(s)</div>
          </div>
          {(groupDistribution || []).length === 0 ? (
            <div style={{ fontSize: 13, color: COLORS.slate, fontStyle: 'italic', padding: '20px 0', textAlign: 'center' }}>Aucune affectation de groupe</div>
          ) : (
            <ResponsiveContainer width="100%" height={Math.max(220, (groupDistribution || []).length * 34)}>
              <BarChart data={groupDistribution || []} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis type="number" tick={{ fontSize: 11, fill: COLORS.slate }} />
                <YAxis type="category" dataKey="name" width={220} tick={{ fontSize: 11, fill: COLORS.slate }} />
                <Tooltip />
                <Bar dataKey="count" name="Tickets" radius={[0, 6, 6, 0]} cursor="pointer"
                  onClick={(d: any) => { if (d?.group_id) setFGroup(String(d.group_id)); }}>
                  {(groupDistribution || []).map((e: any, i: number) => (
                    <Cell key={e.group_id} fill={String(e.group_id) === fGroup ? COLORS.amber : PIE_COLORS[i % PIE_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
          <div style={{ fontSize: 11, color: COLORS.slate, marginTop: 6 }}>Cliquez sur une barre pour filtrer toutes les stats sur ce groupe.</div>
        </div>

        {/* Row 5: backlog aging + hourly + resolution time */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Backlog aging */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 4 }}>Âge du backlog</div>
            <div style={{ fontSize: 11, color: COLORS.slate, marginBottom: 10 }}>Indicateur global — tous les tickets ouverts, indépendant du filtre de période.</div>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={backlogAging || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="range" tick={{ fontSize: 10, fill: COLORS.slate }} />
                <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} />
                <Tooltip />
                <Bar dataKey="count" name="Tickets" radius={[4, 4, 0, 0]}>
                  {(backlogAging || []).map((e: any) => (
                    <Cell key={e.range} fill={e.range?.includes('+') || e.range?.includes('mois') ? COLORS.red : e.range?.includes('sem') ? COLORS.amber : COLORS.indigo} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Hourly distribution */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Création par heure</div>
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={hourlyDistribution || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="hour" tick={{ fontSize: 11, fill: COLORS.slate }} tickFormatter={(h: number) => `${h}h`} />
                <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} />
                <Tooltip />
                <Area type="monotone" dataKey="count" stroke={COLORS.indigo} fill={COLORS.indigoBg} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Resolution time trend */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Temps de résolution (30 derniers jours)</div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={resolutionTimeTrend || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="month" tick={{ fontSize: 10, fill: COLORS.slate }} interval="preserveStartEnd" minTickGap={16} />
                <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} tickFormatter={(v: number) => `${v}h`} />
                <Tooltip formatter={(v: any) => [`${v} h ouvré`, 'Moyenne (hors attente)']} labelFormatter={(l: any) => `Jour : ${l}`} />
                <Line type="monotone" dataKey="avg_hours" name="Temps ouvré moyen" stroke={COLORS.teal} strokeWidth={2} dot={{ r: 2 }} />
              </LineChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 12, color: COLORS.slate, marginTop: 8, textAlign: 'center' }}>
              Résolu : <strong>{fmtHours(avgResolutionHours)}</strong> · Clôture : <strong>{fmtHours(avgClosureHours)}</strong>
            </div>
          </div>
        </div>

        {/* Row 6: top requesters + weekly comparison + reopened */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Top requesters */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Top demandeurs</div>
            <table className="stats-table">
              <thead>
                <tr><th>Demandeur</th><th style={{ textAlign: 'center' }}>Tickets</th></tr>
              </thead>
              <tbody>
                {(topRequesters || []).slice(0, 8).map((r: any, i: number) => (
                  <tr key={i}>
                    <td style={{ fontSize: 12 }}>{r.name || r.email}</td>
                    <td style={{ textAlign: 'center', fontWeight: 600 }}>{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Weekly comparison + Reopened */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Activité hebdomadaire</div>
            <div style={{ display: 'flex', gap: 20, marginBottom: 20 }}>
              <div style={{ textAlign: 'center', flex: 1, padding: 16, background: '#f8fafc', borderRadius: 10 }}>
                <div style={{ fontSize: 11, color: COLORS.slate, marginBottom: 4 }}>Cette semaine</div>
                <div style={{ fontSize: 28, fontWeight: 700, color: '#1e293b' }}>{weeklyComparison?.this_week || 0}</div>
              </div>
              <div style={{ textAlign: 'center', flex: 1, padding: 16, background: '#f8fafc', borderRadius: 10 }}>
                <div style={{ fontSize: 11, color: COLORS.slate, marginBottom: 4 }}>Semaine dernière</div>
                <div style={{ fontSize: 28, fontWeight: 700, color: '#1e293b' }}>{weeklyComparison?.last_week || 0}</div>
              </div>
              <div style={{ textAlign: 'center', flex: 1, padding: 16, background: '#f8fafc', borderRadius: 10 }}>
                <div style={{ fontSize: 11, color: COLORS.slate, marginBottom: 4 }}>Variation</div>
                <div style={{ fontSize: 24, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                  color: (weeklyComparison?.change_pct || 0) > 0 ? COLORS.red : (weeklyComparison?.change_pct || 0) < 0 ? COLORS.green : COLORS.slate }}>
                  {(weeklyComparison?.change_pct || 0) > 0 ? <TrendingUp size={20} /> : (weeklyComparison?.change_pct || 0) < 0 ? <TrendingDown size={20} /> : <Minus size={20} />}
                  {fmtPct(weeklyComparison?.change_pct)}
                </div>
              </div>
            </div>

            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 16 }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 8 }}>Réouvertures (30 jours)</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: 28, fontWeight: 700, color: COLORS.amber }}>{fmt(reopened30d)}</span>
                <span style={{ fontSize: 13, color: COLORS.slate }}>tickets rouverts après résolution</span>
              </div>
            </div>
          </div>

          {/* Summary stats */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Vue d'ensemble</div>
            <table className="stats-table">
              <tbody>
                <tr><td>Total tickets</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(overview?.total)}</td></tr>
                <tr><td>Incidents</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(overview?.total_incidents)}</td></tr>
                <tr><td>Demandes</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(overview?.total_requests)}</td></tr>
                <tr><td>Problèmes ouverts</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(overview?.open_problems)}</td></tr>
                <tr><td>Résolus</td><td style={{ textAlign: 'right', fontWeight: 600, color: COLORS.green }}>{fmt(overview?.resolved)}</td></tr>
                <tr><td>Fermés</td><td style={{ textAlign: 'right', fontWeight: 600, color: COLORS.green }}>{fmt(overview?.closed)}</td></tr>
                <tr><td><span style={{ color: COLORS.red }}>SLA violés</span></td><td style={{ textAlign: 'right', fontWeight: 600, color: COLORS.red }}>{fmt(overview?.sla_breached)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Optional: weekly created sparklines */}
        {weeklyCreated && weeklyCreated.length > 0 && (
          <div className="stats-card" style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Créations hebdomadaires (90 jours)</div>
            <ResponsiveContainer width="100%" height={120}>
              <AreaChart data={weeklyCreated || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="week_start" tick={{ fontSize: 10, fill: COLORS.slate }} tickFormatter={(d: string) => { try { return new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }); } catch { return d; }}} />
                <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} />
                <Tooltip />
                <Area type="monotone" dataKey="count" stroke={COLORS.indigo} fill={COLORS.indigoBg} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Row 7: Advanced analytics */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Top demandeurs avec détails */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Top 15 demandeurs</div>
            <table className="stats-table">
              <thead>
                <tr>
                  <th>Demandeur</th>
                  <th style={{ textAlign: 'center' }}>Total</th>
                  <th style={{ textAlign: 'center' }}>Ouverts</th>
                  <th style={{ textAlign: 'right' }}>Résol. moy.</th>
                </tr>
              </thead>
              <tbody>
                {(topRequestersExtended || []).slice(0, 12).map((r: any, i: number) => (
                  <tr key={i}>
                    <td style={{ fontSize: 12 }}>{r.name || r.email}</td>
                    <td style={{ textAlign: 'center', fontWeight: 600 }}>{r.total_count}</td>
                    <td style={{ textAlign: 'center', color: r.open_count > 0 ? COLORS.red : COLORS.green, fontWeight: 500 }}>{r.open_count}</td>
                    <td style={{ textAlign: 'right', color: COLORS.slate, fontSize: 11 }}>{fmtHours(r.avg_resolution_hours)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Top logiciels */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Logiciels les plus demandés</div>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={(topSoftwares || []).slice(0, 12)} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis type="number" tick={{ fontSize: 11, fill: COLORS.slate }} />
                <YAxis type="category" dataKey="software" width={150} tick={{ fontSize: 11, fill: COLORS.slate }} />
                <Tooltip formatter={(v: any, name: any) => name === 'count' ? [v, 'Tickets'] : [`${v}h`, 'Résol. moy.']} />
                <Bar dataKey="count" name="Tickets" fill={COLORS.blue} radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Row 8: Performance & VIP */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Performance techniciens */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Performance des techniciens</div>
            <table className="stats-table">
              <thead>
                <tr>
                  <th>Technicien</th>
                  <th style={{ textAlign: 'center' }}>Tickets</th>
                  <th style={{ textAlign: 'center' }}>Résolus</th>
                  <th style={{ textAlign: 'right' }}>Temps moy.</th>
                  <th style={{ textAlign: 'center' }}>Taux</th>
                </tr>
              </thead>
              <tbody>
                {(technicianPerformance || []).slice(0, 10).map((t: any, i: number) => (
                  <tr key={i}>
                    <td style={{ fontSize: 12, fontWeight: 500 }}>{t.name || t.username}</td>
                    <td style={{ textAlign: 'center' }}>{t.tickets_count}</td>
                    <td style={{ textAlign: 'center', color: COLORS.green, fontWeight: 600 }}>{t.resolved_count}</td>
                    <td style={{ textAlign: 'right', color: COLORS.slate, fontSize: 11 }}>{fmtHours(t.avg_resolution_hours)}</td>
                    <td style={{ textAlign: 'center', fontWeight: 600, color: t.resolution_rate >= 80 ? COLORS.green : t.resolution_rate >= 60 ? COLORS.amber : COLORS.red }}>{t.resolution_rate.toFixed(0)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* VIP par priorité */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>VIP par priorité</div>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={(vipByPriority || []).slice().reverse()}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis type="number" tick={{ fontSize: 11, fill: COLORS.slate }} />
                <YAxis dataKey="priority" type="category" tickFormatter={(v: number) => `P${v}`} tick={{ fontSize: 12, fill: COLORS.slate }} />
                <Tooltip />
                <Bar dataKey="count" name="VIP" radius={[0, 6, 6, 0]}>
                  {(vipByPriority || []).map((e: any) => (
                    <Cell key={e.priority} fill={e.priority >= 4 ? COLORS.red : e.priority >= 3 ? COLORS.amber : COLORS.indigo} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Row 9: Trends & Observers */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Status trend 12 months */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Statuts (12 mois)</div>
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={statusTrend || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: COLORS.slate }} />
                <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} />
                <Tooltip />
                <Area type="monotone" dataKey="open" stackId="1" stroke={COLORS.indigo} fill={COLORS.indigoBg} />
                <Area type="monotone" dataKey="resolved" stackId="1" stroke={COLORS.green} fill={COLORS.greenBg} />
                <Area type="monotone" dataKey="rejected" stackId="1" stroke={COLORS.red} fill={COLORS.redBg} />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Incidents vs Requests */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Incidents vs Demandes</div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={incidentVsRequestTrend || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="week_start" tick={{ fontSize: 10, fill: COLORS.slate }} tickFormatter={(d: string) => { try { return new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }); } catch { return d; }}} />
                <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="incidents" name="Incidents" stroke={COLORS.red} strokeWidth={2} dot={{ r: 2 }} />
                <Line type="monotone" dataKey="requests" name="Demandes" stroke={COLORS.blue} strokeWidth={2} dot={{ r: 2 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Top observers */}
          <div className="stats-card">
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Top observateurs</div>
            <table className="stats-table">
              <thead>
                <tr><th>Observateur</th><th style={{ textAlign: 'center' }}>Tickets</th></tr>
              </thead>
              <tbody>
                {(topObservers || []).slice(0, 10).map((o: any, i: number) => (
                  <tr key={i}>
                    <td style={{ fontSize: 12 }}>{o.name || o.username}</td>
                    <td style={{ textAlign: 'center', fontWeight: 600 }}>{o.observed_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Row 10: Stats par direction et par service */}
        {['admin', 'superadmin'].includes(user?.role || '') && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
            <button
              onClick={handleAdSync}
              disabled={adSyncState === 'loading'}
              style={{
                padding: '7px 16px', borderRadius: 8, border: '1px solid #c7d2fe', fontSize: 13, fontWeight: 600,
                background: adSyncState === 'loading' ? '#e0e7ff' : '#eef2ff', color: '#4338ca', cursor: adSyncState === 'loading' ? 'not-allowed' : 'pointer',
              }}
            >
              {adSyncState === 'loading' ? 'Synchronisation AD…' : 'Synchro direction/service depuis l\'AD'}
            </button>
            {adSyncMsg && (
              <span style={{ fontSize: 13, color: adSyncState === 'error' ? '#dc2626' : '#16a34a', fontWeight: 500 }}>
                {adSyncMsg}
              </span>
            )}
          </div>
        )}
        {((byDirection || []).length > 0 || (byServiceDirection || []).length > 0) && (
          <OrgStatsSection
            byDirection={byDirection || []}
            byServiceDirection={byServiceDirection || []}
          />
        )}

        {/* Row 11: Category performance */}
        <div className="stats-card" style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 16 }}>Temps de résolution ouvré par catégorie (jours)</div>
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={(categoryPerformance || []).slice(0, 12)}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="category" tick={{ fontSize: 10, fill: COLORS.slate }} angle={-45} textAnchor="end" height={90} interval={0} />
              <YAxis yAxisId="left" tick={{ fontSize: 11, fill: COLORS.slate }} tickFormatter={(v: number) => `${v} j`} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: COLORS.slate }} allowDecimals={false} />
              <Tooltip
                formatter={(v: any, name: any) => name === 'avg_resolution_days'
                  ? [`${v} j ouvré`, 'Temps de résolution moyen (hors attente)']
                  : [`${v} ticket(s)`, 'Volume résolu']}
                labelFormatter={(l: any) => `Catégorie : ${l}`} />
              <Legend />
              <Bar yAxisId="right" dataKey="count" name="Volume résolu" fill={COLORS.slate} radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Line yAxisId="left" type="monotone" dataKey="avg_resolution_days" name="Temps ouvré moyen (j)" stroke={COLORS.teal} strokeWidth={2.5} dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
          <div style={{ fontSize: 11, color: COLORS.slate, marginTop: 6 }}>
            Temps ouvré = délai création → résolution <strong>hors périodes « en attente »</strong>, en jours. Barres grises = nombre de tickets résolus (axe droit) pour relativiser la moyenne.
          </div>
        </div>
      </div>
    </div>
  );
}

interface SourceCategory { key: string; label: string; color: string; total: number }
interface SourceEvolution { months: number; categories: SourceCategory[]; data: Array<Record<string, any>> }

/** Évolution mensuelle des modes de soumission des tickets (e-mail, téléphone, Hub, MagApp, chat…), en graphique empilable. */
type BacklogRow = { date: string; new: number; in_progress: number; waiting: number; total: number; created: number; resolved: number };
type BacklogHistory = { days: number; historyStart: string | null; rows: BacklogRow[] };

function BacklogEvolutionCard({ headers }: { headers: Record<string, string> }) {
  const [period, setPeriod] = useState<'year' | 365 | 730>('year');
  const [data, setData] = useState<BacklogHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const auth = headers.Authorization;

  useEffect(() => {
    if (!auth) return;
    let cancelled = false;
    setLoading(true); setError('');
    axios.get<BacklogHistory>('/api/tickets/stats/backlog-history', { headers: { Authorization: auth }, params: period === 'year' ? {} : { days: period } })
      .then(r => { if (!cancelled) setData(r.data); })
      .catch(e => { if (!cancelled) setError(e.response?.data?.message || e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [auth, period]);

  // « Nouveaux » et « Attribués / en cours » sont fusionnés : avant le début du suivi des statuts
  // (ticket_history), les tickets repris de GLPI restaient « Nouveau » jusqu'à leur résolution,
  // ce qui rendait leur distinction trompeuse.
  const hs = data?.historyStart || null;
  const rows = (data?.rows || []).map(r => ({
    ...r,
    todo: r.new + r.in_progress,
    label: `${r.date.slice(8, 10)}/${r.date.slice(5, 7)}${period === 'year' ? '' : `/${r.date.slice(2, 4)}`}`,
  }));
  const first = rows[0], last = rows[rows.length - 1];
  const peak = rows.reduce<BacklogRow | null>((m, r) => (!m || r.total > m.total ? r : m), null);
  const low = rows.reduce<BacklogRow | null>((m, r) => (!m || r.total < m.total ? r : m), null);
  const dmy = (d?: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
  const delta = first && last ? last.total - first.total : 0;
  const approx = !!(hs && first && first.date < hs);
  const pill = (active: boolean): React.CSSProperties => ({
    padding: '5px 12px', borderRadius: 8, border: `1px solid ${active ? COLORS.indigo : '#e2e8f0'}`, background: active ? COLORS.indigo : '#fff',
    color: active ? '#fff' : '#475569', fontSize: 12, fontWeight: 600, cursor: 'pointer',
  });
  const stat = (label: string, value: string, sub?: string) => (
    <div style={{ background: '#f8fafc', borderRadius: 8, padding: '8px 12px', minWidth: 120 }}>
      <div style={{ fontSize: 11, color: COLORS.slate }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: '#1e293b' }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: '#94a3b8' }}>{sub}</div>}
    </div>
  );

  return (
    <div className="stats-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b' }}>Évolution du backlog</div>
          <div style={{ fontSize: 12, color: COLORS.slate }}>
            Tickets actifs chaque jour (à traiter, en attente) · hors résolus et rejetés
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {([['year', 'Année en cours'], [365, '12 mois'], [730, '24 mois']] as const).map(([k, l]) => (
            <button key={k} type="button" style={pill(period === k)} onClick={() => setPeriod(k)}>{l}</button>
          ))}
        </div>
      </div>
      {loading && !data && <div style={{ height: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>Chargement…</div>}
      {error && <div style={{ color: COLORS.red, padding: 20 }}>{error}</div>}
      {data && !error && rows.length > 0 && (
        <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            {stat("Aujourd'hui", fmt(last.total))}
            {stat('Évolution sur la période', `${delta > 0 ? '+' : ''}${fmt(delta)}`, `depuis le ${dmy(first.date)} (${fmt(first.total)})`)}
            {peak && stat('Plus haut', fmt(peak.total), `le ${dmy(peak.date)}`)}
            {low && stat('Plus bas', fmt(low.total), `le ${dmy(low.date)}`)}
          </div>
          <ResponsiveContainer width="100%" height={340}>
            <ComposedChart data={rows}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: COLORS.slate }} interval="preserveStartEnd" minTickGap={24} />
              <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} allowDecimals={false} />
              <Tooltip labelFormatter={(_l: any, p: any) => (p && p[0] ? `${dmy(p[0].payload.date)} — créés ${p[0].payload.created}, résolus ${p[0].payload.resolved}` : '')} />
              <Legend />
              <Area type="monotone" dataKey="todo" name="À traiter (nouveaux + en cours)" stackId="b" stroke={COLORS.indigo} fill={COLORS.indigo} fillOpacity={0.25} />
              <Area type="monotone" dataKey="waiting" name="En attente" stackId="b" stroke={COLORS.slate} fill={COLORS.slate} fillOpacity={0.25} />
              <Line type="monotone" dataKey="total" name="Total" stroke="#1e293b" strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
          {approx && (
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
              Avant le {dmy(hs)}, les mises en attente n'étaient pas tracées (tickets repris de GLPI) : sur cette période, les tickets en attente sont comptés dans « À traiter ».
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SourcesEvolutionCard({ headers, groupId }: { headers: Record<string, string>; groupId?: string }) {
  const [months, setMonths] = useState(12);
  const [mode, setMode] = useState<'stack' | 'percent' | 'lines'>('stack');
  const [data, setData] = useState<SourceEvolution | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const auth = headers.Authorization;

  useEffect(() => {
    if (!auth) return;
    let cancelled = false;
    setLoading(true); setError('');
    axios.get<SourceEvolution>('/api/tickets/stats/sources', { headers: { Authorization: auth }, params: { months, ...(groupId ? { group_id: groupId } : {}) } })
      .then(r => { if (!cancelled) setData(r.data); })
      .catch(e => { if (!cancelled) setError(e.response?.data?.message || e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [auth, months, groupId]);

  const toggle = (key: string) => setHidden(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const cats = (data?.categories || []);
  const visible = cats.filter(c => !hidden.has(c.key));
  const total = cats.reduce((s, c) => s + c.total, 0);
  const pill = (active: boolean): React.CSSProperties => ({
    padding: '5px 12px', borderRadius: 8, border: `1px solid ${active ? COLORS.indigo : '#e2e8f0'}`, background: active ? COLORS.indigo : '#fff',
    color: active ? '#fff' : '#475569', fontSize: 12, fontWeight: 600, cursor: 'pointer',
  });

  return (
    <div className="stats-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b' }}>Évolution des modes de soumission des tickets</div>
          <div style={{ fontSize: 12, color: COLORS.slate }}>
            {months} derniers mois · {fmt(total)} ticket{total > 1 ? 's' : ''} créés{groupId ? ' (groupe filtré)' : ''} · cliquez sur la légende pour masquer un mode
          </div>
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 6 }}>
            {([['stack', 'Empilé'], ['percent', 'Empilé 100 %'], ['lines', 'Courbes']] as const).map(([k, l]) => (
              <button key={k} type="button" style={pill(mode === k)} onClick={() => setMode(k)}>{l}</button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {[6, 12, 24, 36].map(m => (
              <button key={m} type="button" style={pill(months === m)} onClick={() => setMonths(m)}>{m} mois</button>
            ))}
          </div>
        </div>
      </div>
      {loading && !data && <div style={{ height: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>Chargement…</div>}
      {error && <div style={{ color: COLORS.red, padding: 20 }}>{error}</div>}
      {data && !error && (
        <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
          <ResponsiveContainer width="100%" height={340}>
            {mode === 'lines' ? (
              <LineChart data={data.data}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: COLORS.slate }} interval="preserveStartEnd" minTickGap={14} />
                <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} allowDecimals={false} />
                <Tooltip />
                <Legend onClick={(e: any) => toggle(String(e.dataKey))} wrapperStyle={{ cursor: 'pointer' }} />
                {cats.map(c => (
                  <Line key={c.key} type="monotone" dataKey={c.key} name={c.label} stroke={c.color} strokeWidth={2.5} dot={{ r: 2 }} hide={hidden.has(c.key)} />
                ))}
              </LineChart>
            ) : (
              <BarChart data={data.data} stackOffset={mode === 'percent' ? 'expand' : 'none'}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: COLORS.slate }} interval="preserveStartEnd" minTickGap={14} />
                {/* 100 % : domaine forcé à [0 ; 1] (sinon l'axe se base sur les valeurs brutes et monte à 400 %) */}
                <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} allowDecimals={mode === 'percent'}
                  domain={mode === 'percent' ? [0, 1] : [0, 'auto']} ticks={mode === 'percent' ? [0, 0.25, 0.5, 0.75, 1] : undefined}
                  tickFormatter={mode === 'percent' ? (v: number) => `${Math.round(v * 100)} %` : undefined} />
                <Tooltip
                  formatter={(v: any, name: any, item: any) => {
                    const t = item?.payload?.total || 0;
                    return [mode === 'percent' && t ? `${v} (${Math.round((Number(v) / t) * 100)} %)` : v, name];
                  }}
                  labelFormatter={(l: any, p: any) => `${l} — ${fmt(p && p[0] ? p[0].payload.total : 0)} ticket(s)`}
                />
                <Legend onClick={(e: any) => toggle(String(e.dataKey))} wrapperStyle={{ cursor: 'pointer' }} />
                {cats.map((c, i) => (
                  <Bar key={c.key} dataKey={c.key} name={c.label} stackId="src" fill={c.color} hide={hidden.has(c.key)}
                    radius={i === cats.length - 1 ? [3, 3, 0, 0] : undefined} />
                ))}
              </BarChart>
            )}
          </ResponsiveContainer>
          {visible.length === 0 && <div style={{ textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>Tous les modes sont masqués.</div>}
        </div>
      )}
    </div>
  );
}

function OrgStatsTable({ rows, nameKey, nameLabel }: {
  rows: any[];
  nameKey: string;
  nameLabel: string;
}) {
  const max = Math.max(...rows.map(r => r.total), 1);
  return (
    <table className="stats-table">
      <thead>
        <tr>
          <th>{nameLabel}</th>
          <th style={{ textAlign: 'center' }}>Total</th>
          <th style={{ textAlign: 'center' }}>Incidents</th>
          <th style={{ textAlign: 'center' }}>Demandes</th>
          <th style={{ textAlign: 'center' }}>En cours</th>
          <th style={{ textAlign: 'center' }}>Résolus</th>
          <th style={{ textAlign: 'center', minWidth: 80 }}>% résolu</th>
          <th style={{ textAlign: 'center', minWidth: 70 }}>Volume</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row: any, i: number) => {
          const pct = row.total > 0 ? Math.round((row.resolus / row.total) * 100) : 0;
          const barW = Math.round((row.total / max) * 100);
          return (
            <tr key={i}>
              <td style={{ fontSize: 12, fontWeight: 500, maxWidth: 220 }}>
                {row[nameKey]}
                {nameKey === 'service' && row.service_code && row.service_code !== '—' && row.service_code !== row.service && (
                  <span style={{ marginLeft: 6, fontSize: 10, color: '#94a3b8', fontWeight: 400 }}>{row.service_code}</span>
                )}
              </td>
              <td style={{ textAlign: 'center', fontWeight: 700 }}>{row.total}</td>
              <td style={{ textAlign: 'center', color: COLORS.amber, fontWeight: 600 }}>{row.incidents}</td>
              <td style={{ textAlign: 'center', color: COLORS.indigo, fontWeight: 600 }}>{row.demandes}</td>
              <td style={{ textAlign: 'center', color: COLORS.blue }}>{row.en_cours}</td>
              <td style={{ textAlign: 'center', color: COLORS.green }}>{row.resolus}</td>
              <td style={{ textAlign: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'center' }}>
                  <div style={{ width: 44, height: 6, background: '#f1f5f9', borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: pct >= 80 ? COLORS.green : pct >= 50 ? COLORS.amber : COLORS.red, borderRadius: 3 }} />
                  </div>
                  <span style={{ fontSize: 11, color: COLORS.slate, minWidth: 28 }}>{pct}%</span>
                </div>
              </td>
              <td>
                <div style={{ width: '100%', height: 6, background: '#f1f5f9', borderRadius: 3, overflow: 'hidden' }}>
                  <div style={{ width: `${barW}%`, height: '100%', background: COLORS.indigoLight, borderRadius: 3 }} />
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function OrgStatsSection({ byDirection, byServiceDirection }: { byDirection: any[]; byServiceDirection: any[] }) {
  const [tab, setTab] = React.useState<'direction' | 'service'>('direction');
  const isDir = tab === 'direction';
  const rows = isDir ? byDirection : byServiceDirection;
  const nameKey = isDir ? 'direction' : 'service';
  const nameLabel = isDir ? 'Direction' : 'Service';
  const chartDataKey = nameKey;

  return (
    <div style={{ marginBottom: 20 }}>
      {/* Header + onglets */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#1e293b' }}>
          Tickets par organisation (demandeur)
        </h2>
        <div style={{ display: 'inline-flex', background: '#eef2ff', borderRadius: 8, padding: 3 }}>
          {([['direction', '🏢 Par direction'], ['service', '🗂️ Par service']] as const).map(([key, lbl]) => (
            <button key={key} onClick={() => setTab(key)}
              style={{
                padding: '5px 14px', border: 'none', borderRadius: 6, cursor: 'pointer',
                fontSize: 12, fontWeight: 600,
                background: tab === key ? '#fff' : 'transparent',
                color: tab === key ? COLORS.indigo : COLORS.slate,
                boxShadow: tab === key ? '0 1px 3px rgba(0,0,0,.08)' : 'none',
              }}>
              {lbl}
            </button>
          ))}
        </div>
        <span style={{ fontSize: 12, color: COLORS.slate }}>{rows.length} {isDir ? 'direction(s)' : 'service(s)'}</span>
      </div>

      {rows.length === 0 ? (
        <div className="stats-card" style={{ textAlign: 'center', padding: 32, color: COLORS.slate, fontSize: 13 }}>
          Aucune donnée organisationnelle disponible (emails demandeurs non reconnus dans l'annuaire).
        </div>
      ) : (
        <>
          {/* Graphique en barres empilées */}
          <div className="stats-card" style={{ marginBottom: 12 }}>
            <ResponsiveContainer width="100%" height={Math.max(180, Math.min(rows.length * (isDir ? 36 : 26), 440))}>
              <BarChart
                data={rows.slice(0, isDir ? 30 : 25)}
                layout="vertical"
                margin={{ top: 0, right: 60, left: isDir ? 120 : 160, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: COLORS.slate }} allowDecimals={false} />
                <YAxis type="category" dataKey={chartDataKey} width={isDir ? 115 : 155} tick={{ fontSize: 11, fill: '#374151' }} />
                <Tooltip
                  formatter={(v: any, name: any) => [
                    v,
                    name === 'incidents' ? 'Incidents' : name === 'demandes' ? 'Demandes' : name,
                  ]}
                  labelFormatter={(l: any) => `${nameLabel} : ${l}`}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="incidents" name="Incidents" stackId="a" fill={COLORS.amber} maxBarSize={22} />
                <Bar dataKey="demandes" name="Demandes" stackId="a" fill={COLORS.indigo} radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Tableau détaillé */}
          <div className="stats-card">
            <OrgStatsTable rows={rows} nameKey={nameKey} nameLabel={nameLabel} />
          </div>
        </>
      )}
    </div>
  );
}

function KpiCard({ label, value, sub, color, bg, icon, compare }: { label: string; value: any; sub: string; color: string; bg: string; icon: React.ReactNode; compare?: any }) {
  const showCompare = compare !== undefined && compare !== null && compare !== '';
  return (
    <div style={{ background: bg, borderRadius: 12, padding: '16px 18px', border: `1px solid ${color}20` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color, textTransform: 'uppercase', letterSpacing: '0.5px' }}>{label}</span>
        <span style={{ color }}>{icon}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 4 }}>
        <span style={{ fontSize: 28, fontWeight: 700, color: '#1e293b' }}>{value ?? '-'}</span>
        {showCompare && (
          <span style={{ fontSize: 14, fontWeight: 600, color: COLORS.slate }} title="Tous tickets (hors filtre période/groupe)">/ {compare}</span>
        )}
      </div>
      <div style={{ fontSize: 12, color: COLORS.slate }}>{showCompare ? (sub ? `${sub} · vs global` : 'vs global') : sub}</div>
    </div>
  );
}
