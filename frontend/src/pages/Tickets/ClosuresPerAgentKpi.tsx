/**
 * KPI « tickets fermés par jour et par agent présent » — support N1 et autres agents.
 * Source : GET /api/tickets/stats/closures-per-agent (même endpoint pour /tickets/stats,
 * le widget /dsi-dashboard « tickets_closures_per_agent » et les Réunions de service).
 */
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { useClosuresPerAgent, type ClosuresPerAgentData, type GroupSeries, type WeekPoint } from './useClosuresPerAgent';

const SERIES = [
  { key: 'support' as const, color: '#2563eb', bg: '#eff6ff', short: 'Support N1' },
  { key: 'others' as const, color: '#d97706', bg: '#fffbeb', short: 'Autres agents' },
];

const ratio = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v))
  ? '—'
  : Number(v).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const dm = (s: string) => { const [, m, d] = String(s || '').split('-'); return d && m ? `${d}/${m}` : s; };

function KpiCard({ g, color, bg, compact }: { g: GroupSeries; color: string; bg: string; compact?: boolean }) {
  const Icon = g.trend === 'up' ? TrendingUp : g.trend === 'down' ? TrendingDown : Minus;
  const trendColor = g.trend === 'up' ? '#16a34a' : g.trend === 'down' ? '#dc2626' : '#64748b';
  const cur = g.currentWeek || ({} as WeekPoint);
  const prev = g.previousWeek || ({} as WeekPoint);
  return (
    <div
      style={{ background: bg, borderRadius: 10, padding: compact ? '8px 10px' : '12px 14px', borderLeft: `4px solid ${color}`, minWidth: 0 }}
      title={(g.members || []).map(m => m.nom).join(', ')}
    >
      <div style={{ fontSize: compact ? 11 : 12, fontWeight: 700, color: '#334155' }}>{g.label}</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 2 }}>
        <span style={{ fontSize: compact ? 22 : 28, fontWeight: 800, color }}>{ratio(cur.ratio)}</span>
        <span style={{ fontSize: 11, color: '#64748b' }}>cette semaine</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#475569', flexWrap: 'wrap' }}>
        <span>Sem. préc. : <b>{ratio(prev.ratio)}</b></span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, color: trendColor }}>
          <Icon size={14} />
          {g.delta == null ? '—' : `${g.delta > 0 ? '+' : ''}${ratio(g.delta)}`}
          {g.deltaPct != null && ` (${g.deltaPct > 0 ? '+' : ''}${g.deltaPct.toLocaleString('fr-FR')} %)`}
        </span>
      </div>
      {!compact && (
        <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
          {cur.closed ?? 0} fermés pour {ratio(cur.present)} agents·jours présents ({cur.days ?? 0} j ouvrés) · {(g.members || []).length} agents
        </div>
      )}
    </div>
  );
}

export function ClosuresPerAgentView({ data, compact }: { data: ClosuresPerAgentData; compact?: boolean }) {
  const supWeeks = Array.isArray(data.support?.weeks) ? data.support.weeks : [];
  const othWeeks = new Map((Array.isArray(data.others?.weeks) ? data.others.weeks : []).map(w => [w.week_start, w.ratio]));
  const series = supWeeks.map(w => ({ label: dm(w.week_start), week: w.week_start, support: w.ratio, others: othWeeks.get(w.week_start) ?? null }));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 8 : 14, height: '100%', minHeight: 0 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: compact ? 8 : 14 }}>
        {SERIES.map(s => data[s.key] && <KpiCard key={s.key} g={data[s.key]} color={s.color} bg={s.bg} compact={compact} />)}
      </div>
      <div style={{ flex: 1, minHeight: compact ? 120 : 240, height: compact ? undefined : 240 }}>
        {series.length === 0 ? (
          <div style={{ fontSize: 12, color: '#94a3b8' }}>Aucune donnée.</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} minTickGap={20} />
              <YAxis tick={{ fontSize: 10, fill: '#64748b' }} width={36} />
              <Tooltip
                contentStyle={{ fontSize: 12, borderRadius: 8 }}
                labelFormatter={(l) => `Semaine du ${l}`}
                formatter={(v) => ratio(v as number)}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {SERIES.map(s => (
                <Line key={s.key} type="monotone" dataKey={s.key} name={s.short} stroke={s.color} strokeWidth={2} dot={false} connectNulls={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
      {!compact && (
        <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>
          {data.definition} Support = groupe « {data.supportGroup} »{Array.isArray(data.excludedAgents) && data.excludedAgents.length > 0 ? ` sans ${data.excludedAgents.join(', ')} (exclus des deux séries)` : ''}. Valeur hebdomadaire = fermetures de la semaine ÷ agents·jours présents
          (week-ends et jours fériés exclus ; demi-journées et absences en heures déduites).
          {data.historyStart && ` Historique des fermetures disponible depuis le ${new Date(`${data.historyStart}T12:00:00`).toLocaleDateString('fr-FR')}.`}
        </div>
      )}
    </div>
  );
}

/** Carte pleine largeur pour la page /tickets/stats. */
export default function ClosuresPerAgentCard({ token }: { token: string | null | undefined }) {
  const { data, loading, error } = useClosuresPerAgent(token);
  return (
    <div className="stats-card" style={{ marginBottom: 20 }}>
      <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', marginBottom: 12 }}>
        Tickets fermés par jour et par agent présent
      </div>
      {loading ? (
        <div style={{ fontSize: 13, color: '#94a3b8' }}>Chargement…</div>
      ) : error ? (
        <div style={{ fontSize: 13, color: '#dc2626' }}>{error}</div>
      ) : data ? (
        <ClosuresPerAgentView data={data} />
      ) : (
        <div style={{ fontSize: 13, color: '#94a3b8' }}>Aucune donnée.</div>
      )}
    </div>
  );
}
