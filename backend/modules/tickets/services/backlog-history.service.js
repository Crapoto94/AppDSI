/**
 * Évolution du backlog : tickets actifs jour par jour (Nouveau, En cours = attribué/planifié,
 * En attente), reconstruits par la même série que les KPI du tableau de bord
 * (DAILY_SERIES_SQL : chronologie des statuts, dernier segment recalé sur le statut courant).
 * Les tickets résolus (5) en attente de clôture ne font pas partie du backlog.
 *
 * Avant le début de l'historique des changements de statut (ticket_history), la répartition
 * par statut est approximative (tickets repris de GLPI sans chronologie) : le total reste
 * fiable, le détail moins. `historyStart` le signale au client.
 */
const { pool } = require('../../../shared/pg_db');
const { DAILY_SERIES_SQL } = require('../repositories/ticket.repository');

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_DAYS = 730;
const cache = new Map();

async function getBacklogHistory({ days } = {}) {
  const now = new Date();
  const sinceJan1 = Math.round((now - new Date(now.getFullYear(), 0, 1)) / 86400000);
  const n = Math.min(Math.max(Number(days) || sinceJan1, 7), MAX_DAYS);
  const hit = cache.get(n);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  const [series, first] = await Promise.all([
    pool.query(DAILY_SERIES_SQL, [n]),
    pool.query(`SELECT to_char(MIN(created_at AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD') AS d
                  FROM hub_tickets.ticket_history WHERE action = 'status_changed'`),
  ]);
  const rows = series.rows.map((r) => ({
    date: r.snapshot_date,
    new: r.new,
    in_progress: r.in_progress,
    waiting: r.waiting,
    total: r.new + r.in_progress + r.waiting,
    created: r.created_day,
    resolved: r.resolved_day,
  }));
  const value = { days: n, historyStart: first.rows[0]?.d || null, rows };
  cache.set(n, { at: Date.now(), value });
  return value;
}

module.exports = { getBacklogHistory };
