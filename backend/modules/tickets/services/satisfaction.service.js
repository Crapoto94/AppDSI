/**
 * Enquête de satisfaction jointe au mail de résolution d'un ticket.
 *
 * Le demandeur répond sans se connecter, par un lien porteur d'un jeton aléatoire
 * (un par mail de résolution) : « Comment nous en sommes-nous sortis ? », note de
 * 1 à 5 étoiles (pas de commentaire pour le moment).
 *
 * Les liens du mail ouvrent une page qui demande une confirmation (bouton
 * « Envoyer ») : les passerelles de sécurité de messagerie ouvrent souvent les
 * liens d'un mail pour les analyser, une réponse enregistrée dès l'ouverture
 * serait donc faussée.
 *
 * `satisfied` reste renseigné (note >= 4) pour les statistiques existantes.
 */
const crypto = require('crypto');
const { pool } = require('../../../shared/database');

const RATING_LABELS = ['', 'Très insatisfait', 'Insatisfait', 'Correct', 'Satisfait', 'Très satisfait'];

let schemaReady = false;
async function ensureSchema() {
    if (schemaReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS hub_tickets.ticket_satisfaction (
            id SERIAL PRIMARY KEY,
            ticket_id INTEGER NOT NULL,
            token VARCHAR(64) NOT NULL UNIQUE,
            requester_email VARCHAR(255),
            sent_at TIMESTAMPTZ DEFAULT NOW(),
            satisfied BOOLEAN,
            comment TEXT,
            responded_at TIMESTAMPTZ
        )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_ticket_satisfaction_ticket ON hub_tickets.ticket_satisfaction(ticket_id)`);
    await pool.query(`ALTER TABLE hub_tickets.ticket_satisfaction ADD COLUMN IF NOT EXISTS rating SMALLINT`);
    schemaReady = true;
}

/** Bloc HTML « étoiles » du mail (une étoile = un lien vers la page de confirmation). */
function surveyBlockHtml(base) {
    const star = (n) => `<td align="center" style="padding:0 4px">
        <a href="${base}?note=${n}" title="${RATING_LABELS[n]}" style="text-decoration:none;color:#f59e0b;font-size:34px;line-height:40px">&#9733;</a>
        <div style="font-size:11px;line-height:14px;color:#64748b;white-space:nowrap">${n}</div>
      </td>`;
    return `
<div style="margin-top:28px;padding:20px 16px;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;text-align:center;font-family:'Segoe UI',Arial,sans-serif;word-break:normal">
  <p style="margin:0 0 4px 0;font-size:16px;line-height:1.4;color:#1e293b"><strong>Comment nous en sommes-nous sortis&nbsp;?</strong></p>
  <p style="margin:0 0 12px 0;font-size:13px;line-height:1.4;color:#64748b">Cliquez sur une étoile pour noter la réponse apportée à votre demande.</p>
  <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto"><tr>${[1, 2, 3, 4, 5].map(star).join('')}</tr></table>
  <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:6px auto 0 auto;width:260px"><tr>
    <td align="left" style="font-size:11px;color:#94a3b8">Pas du tout satisfait</td>
    <td align="right" style="font-size:11px;color:#94a3b8">Très satisfait</td>
  </tr></table>
</div>`;
}

/** Crée l'enquête d'un envoi et renvoie le bloc HTML à ajouter au mail. */
async function createSurveyBlock(ticketId, requesterEmail, appUrl) {
    await ensureSchema();
    const token = crypto.randomBytes(24).toString('hex');
    await pool.query(`INSERT INTO hub_tickets.ticket_satisfaction (ticket_id, token, requester_email) VALUES ($1, $2, $3)`,
        [ticketId, token, requesterEmail || null]);
    return surveyBlockHtml(`${String(appUrl || '').replace(/\/+$/, '')}/satisfaction/${token}`);
}

async function getByToken(token) {
    await ensureSchema();
    if (!/^[a-f0-9]{48}$/.test(String(token || ''))) return null;
    const { rows } = await pool.query(`
        SELECT s.ticket_id, s.satisfied, s.rating, s.responded_at, t.title
          FROM hub_tickets.ticket_satisfaction s
          LEFT JOIN hub_tickets.tickets t ON t.glpi_id = s.ticket_id
         WHERE s.token = $1`, [token]);
    return rows[0] || null;
}

/** Enregistre (ou corrige) la note ; renvoie false si le jeton ou la note est invalide. */
async function respond(token, { rating }) {
    await ensureSchema();
    const note = Number(rating);
    if (!/^[a-f0-9]{48}$/.test(String(token || '')) || !Number.isInteger(note) || note < 1 || note > 5) return false;
    const r = await pool.query(`UPDATE hub_tickets.ticket_satisfaction
        SET rating = $2, satisfied = $3, responded_at = NOW() WHERE token = $1
        RETURNING ticket_id`, [token, note, note >= 4]);
    if (r.rowCount) {
        // Trace dans l'historique du ticket (visible par les techniciens).
        try {
            await pool.query(`INSERT INTO hub_tickets.ticket_history (ticket_id, action, new_value)
                              VALUES ($1, 'satisfaction', $2)`,
                [r.rows[0].ticket_id, `${'★'.repeat(note)}${'☆'.repeat(5 - note)} (${note}/5 — ${RATING_LABELS[note]})`]);
        } catch (e) { /* historique facultatif */ }
    }
    return r.rowCount > 0;
}

module.exports = { ensureSchema, createSurveyBlock, surveyBlockHtml, getByToken, respond, RATING_LABELS };
