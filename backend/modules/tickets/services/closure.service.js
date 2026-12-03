/**
 * Contrôles avant résolution / clôture d'un ticket.
 *
 *  - une tâche d'arbitrage sans décision (positive ou négative) bloque la clôture ;
 *  - les autres tâches encore ouvertes sont proposées à l'agent, qui les valide,
 *    les conserve ou les déclare sans objet.
 */
const { pool } = require('../../../shared/database');

const DONE_STATUTS = ['terminé', 'terminee', 'terminée', 'sans_objet', 'refuse'];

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
                statut: r.statut || 'a_faire',
                is_arbitrage: !!r.is_arbitrage,
                team_group_name: r.team_group_name,
                assignees: [],
            });
        }
        const task = byKey.get(key);
        if (r.username) task.assignees.push(r.username);
        if (r.statut === 'en_cours') task.statut = 'en_cours';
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
    const pendingArbitrages = groupTeamTasks(rows.filter(r => r.is_arbitrage && !r.arbitrage_decision));
    const openTasks = groupTeamTasks(rows.filter(r => !r.is_arbitrage && !DONE_STATUTS.includes(r.statut)));
    return { pendingArbitrages, openTasks };
}

async function assertNoPendingArbitrage(ticketId) {
    const { pendingArbitrages } = await getClosureCheck(ticketId);
    if (!pendingArbitrages.length) return;
    const labels = pendingArbitrages.map(t => `« ${String(t.description || '').slice(0, 80)} »`).join(', ');
    throw new Error(`Impossible de clore le ticket #${ticketId} : arbitrage en attente de décision (favorable ou défavorable) — ${labels}`);
}

module.exports = { getClosureCheck, assertNoPendingArbitrage };
