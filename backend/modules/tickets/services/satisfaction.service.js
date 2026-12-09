/**
 * Enquête de satisfaction jointe au mail de résolution d'un ticket.
 *
 * Le demandeur répond sans se connecter, par un lien porteur d'un jeton aléatoire
 * (un par mail de résolution) : « Êtes-vous satisfait ? » oui / non, puis un
 * commentaire facultatif pour nous aider à nous améliorer.
 *
 * Les liens du mail ouvrent une page qui demande une confirmation (bouton
 * « Envoyer ») : les passerelles de sécurité de messagerie ouvrent souvent les
 * liens d'un mail pour les analyser, une réponse enregistrée dès l'ouverture
 * serait donc faussée.
 */
const crypto = require('crypto');
const { pool } = require('../../../shared/database');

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
    schemaReady = true;
}

/** Crée l'enquête d'un envoi et renvoie le bloc HTML à ajouter au mail. */
async function createSurveyBlock(ticketId, requesterEmail, appUrl) {
    await ensureSchema();
    const token = crypto.randomBytes(24).toString('hex');
    await pool.query(`INSERT INTO hub_tickets.ticket_satisfaction (ticket_id, token, requester_email) VALUES ($1, $2, $3)`,
        [ticketId, token, requesterEmail || null]);
    const base = `${String(appUrl || '').replace(/\/+$/, '')}/satisfaction/${token}`;
    const btn = (href, label, bg) => `<a href="${href}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 18px;border-radius:6px;background:${bg};color:#fff;text-decoration:none;font-weight:600">${label}</a>`;
    return `
<div style="margin-top:24px;padding:16px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;font-family:Segoe UI,Arial,sans-serif">
  <p style="margin:0 0 12px 0;font-size:14px;color:#1e293b"><strong>Êtes-vous satisfait du traitement de votre demande&nbsp;?</strong></p>
  ${btn(`${base}?r=oui`, '👍 Oui, satisfait', '#16a34a')}${btn(`${base}?r=non`, '👎 Non, pas satisfait', '#dc2626')}
  <p style="margin:4px 0 0 0;font-size:12px;color:#64748b">Vous pourrez, si vous le souhaitez, ajouter un commentaire pour nous aider à nous améliorer.</p>
</div>`;
}

async function getByToken(token) {
    await ensureSchema();
    if (!/^[a-f0-9]{48}$/.test(String(token || ''))) return null;
    const { rows } = await pool.query(`
        SELECT s.ticket_id, s.satisfied, s.comment, s.responded_at, t.title
          FROM hub_tickets.ticket_satisfaction s
          LEFT JOIN hub_tickets.tickets t ON t.glpi_id = s.ticket_id
         WHERE s.token = $1`, [token]);
    return rows[0] || null;
}

/** Enregistre (ou corrige) la réponse ; renvoie false si le jeton est inconnu. */
async function respond(token, { satisfied, comment }) {
    await ensureSchema();
    if (!/^[a-f0-9]{48}$/.test(String(token || '')) || typeof satisfied !== 'boolean') return false;
    const text = String(comment || '').trim().slice(0, 4000) || null;
    const r = await pool.query(`UPDATE hub_tickets.ticket_satisfaction
        SET satisfied = $2, comment = $3, responded_at = NOW() WHERE token = $1`, [token, satisfied, text]);
    if (r.rowCount) {
        // Trace dans l'historique du ticket (visible par les techniciens).
        try {
            const { rows } = await pool.query(`SELECT ticket_id FROM hub_tickets.ticket_satisfaction WHERE token = $1`, [token]);
            await pool.query(`INSERT INTO hub_tickets.ticket_history (ticket_id, action, new_value)
                              VALUES ($1, 'satisfaction', $2)`,
                [rows[0].ticket_id, `${satisfied ? 'Satisfait' : 'Pas satisfait'}${text ? ` — ${text}` : ''}`]);
        } catch (e) { /* historique facultatif */ }
    }
    return r.rowCount > 0;
}

module.exports = { ensureSchema, createSurveyBlock, getByToken, respond };
