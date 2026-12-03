/**
 * Contrôles avant résolution / clôture d'un ticket.
 *
 *  - une tâche d'arbitrage sans décision (positive ou négative) bloque la clôture ;
 *  - les autres tâches encore ouvertes sont proposées à l'agent, qui les valide,
 *    les conserve ou les abandonne avec un motif.
 *
 * Les tâches déjà terminées, abandonnées ou refusées ne bloquent pas la clôture.
 */
const { pool } = require('../../../shared/database');

const DONE_STATUTS = new Set([
    'terminé', 'terminee', 'terminée',
    'sans_objet',
    'refuse', 'refusee', 'refusée',
    'abandonnee', 'abandonnée',
]);

// Statut affiché d'une tâche d'équipe (une ligne par membre), aligné sur
// l'agrégation de tasks.controller : abandon > terminé > sans objet >
// en cours > refusé > à faire.
const STATUS_RANK = new Map([
    ['a_faire', 0],
    ['refuse', 1],
    ['refusee', 1],
    ['refusée', 1],
    ['en_cours', 2],
    ['sans_objet', 3],
    ['terminé', 4],
    ['terminee', 4],
    ['terminée', 4],
    ['abandonnee', 5],
    ['abandonnée', 5],
]);

const normalizedStatus = (statut) => statut || 'a_faire';
const mergeStatus = (current, next) => {
    const currentStatus = normalizedStatus(current);
    const nextStatus = normalizedStatus(next);
    return (STATUS_RANK.get(nextStatus) ?? 0) > (STATUS_RANK.get(currentStatus) ?? 0)
        ? nextStatus
        : currentStatus;
};

/** Une tâche d'équipe (une ligne par membre) ne compte qu'une fois. */
function groupTeamTasks(rows) {
    const byKey = new Map();
    for (const r of rows) {
        const key = r.team_group_id ? `team-${r.team_group_id}` : `id-${r.id}`;
        if (!byKey.has(key)) {
            byKey.set(key, {
                id: r.id,
                description: r.description,
                echeance: r.echeance,
                statut: normalizedStatus(r.statut),
                is_arbitrage: false,
                pending_arbitrage: false,
                team_group_name: r.team_group_name,
                assignees: [],
            });
        }
        const task = byKey.get(key);
        if (r.username) task.assignees.push(r.username);
        task.statut = mergeStatus(task.statut, r.statut);
        task.is_arbitrage = task.is_arbitrage || !!r.is_arbitrage;
        task.pending_arbitrage = task.pending_arbitrage || (!!r.is_arbitrage && !r.arbitrage_decision);
    }
    return [...byKey.values()];
}

async function getClosureCheck(ticketId) {
    const { rows } = await pool.query(
        `SELECT id, description, echeance, statut, username, team_group_id, team_group_name,
                is_arbitrage, arbitrage_decision
           FROM hub.user_tasks
          WHERE context_source = 'ticket' AND context_id = $1
          ORDER BY created_at, id`,
        [parseInt(ticketId, 10)]
    );
    const grouped = groupTeamTasks(rows);
    const pendingArbitrages = grouped.filter(
        t => t.is_arbitrage && t.pending_arbitrage && !DONE_STATUTS.has(t.statut)
    );
    const openTasks = grouped.filter(t => !t.is_arbitrage && !DONE_STATUTS.has(t.statut));
    return { pendingArbitrages, openTasks };
}

async function assertNoPendingArbitrage(ticketId) {
    const { pendingArbitrages } = await getClosureCheck(ticketId);
    if (!pendingArbitrages.length) return;
    const labels = pendingArbitrages.map(t => `« ${String(t.description || '').slice(0, 80)} »`).join(', ');
    throw new Error(`Impossible de clore le ticket #${ticketId} : arbitrage en attente de décision (favorable ou défavorable) — ${labels}`);
}

module.exports = { getClosureCheck, assertNoPendingArbitrage };
