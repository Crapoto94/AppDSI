/** Victoires des jeux de pause (Tetris, Glouton), conservées pour le classement global. */
const { pool } = require('../../shared/database');

/** Le vainqueur est le premier aux points. Une partie en solo ne compte pas. */
async function recordWin(game, meetingId, players) {
    if (Number(meetingId) < 0) return; // parties de test (admins) : pas de classement
    const ranked = players.filter(p => p.username).sort((a, b) => b.score - a.score);
    if (new Set(ranked.map(p => p.username)).size < 2) return;
    const best = ranked[0];
    if (!best.score) return;
    try {
        // Ex æquo : chacun des premiers reçoit la victoire.
        for (const w of ranked.filter(p => p.score === best.score)) {
            await pool.query(
                `INSERT INTO reunions_service.game_wins (game, meeting_id, username, name, score, players_count)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [game, meetingId, w.username, w.name, w.score, ranked.length]
            );
        }
    } catch (e) {
        console.warn('[REUNIONS-SERVICE] victoire non enregistrée :', e.message);
    }
}

async function leaderboard() {
    const r = await pool.query(
        `SELECT username, (ARRAY_AGG(name ORDER BY won_at DESC))[1] AS name,
                COUNT(*)::int AS wins,
                COUNT(*) FILTER (WHERE game = 'tetris')::int AS tetris,
                COUNT(*) FILTER (WHERE game = 'pacman')::int AS pacman,
                COUNT(*) FILTER (WHERE game = 'pacman_classic')::int AS pacman_classic,
                MAX(score)::int AS best
         FROM reunions_service.game_wins
         GROUP BY username
         ORDER BY wins DESC, best DESC, username
         LIMIT 20`
    );
    return r.rows;
}

module.exports = { recordWin, leaderboard };
