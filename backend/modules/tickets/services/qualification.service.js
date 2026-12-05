/**
 * Qualification SSD et blocage de l'escalade.
 *
 * Règle : un ticket ne peut pas être escaladé (affecté à un groupe autre que le groupe
 * par défaut, ou à un technicien hors SSD) tant qu'un agent du SSD ne l'a pas marqué
 * « qualifié ».
 *
 *  - SSD = membres du groupe technicien par défaut (technician_groups.is_default)
 *          + « Équipe support » (escalade_config type support_agent).
 *  - Qualifier exige : catégorie, type et un diagnostic écrit (au moins 10 caractères).
 *    Qui peut qualifier : un agent SSD, ou un détenteur de la permission ticket:escalate.
 *  - Dérogation : la permission ticket:escalate (superviseur, admin, superadmin) permet de
 *    forcer une escalade non qualifiée, avec un motif obligatoire inscrit dans l'historique.
 *  - Exceptions : un technicien qui se prend lui-même le ticket, et les
 *    affectations automatiques (règles, formulaires) ne passent pas par ce contrôle.
 *
 * Colonnes ajoutées à hub_tickets.tickets à la volée (pas dans pg_db.js) :
 * qualified_at, qualified_by, qualified_by_name, qualification_note.
 */
const { pgDb } = require('../../../shared/database');
const historyRepo = require('../repositories/history.repository');
const { hasPermission } = require('../middleware/ticket-permissions');

const MIN_DIAGNOSTIC = 10;
let schemaReady = null;

function ensureSchema() {
    if (!schemaReady) {
        schemaReady = (async () => {
            await pgDb.run(`ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS qualified_at TIMESTAMP`);
            await pgDb.run(`ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS qualified_by INTEGER`);
            await pgDb.run(`ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS qualified_by_name TEXT`);
            await pgDb.run(`ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS qualification_note TEXT`);
        })().catch(e => { schemaReady = null; throw e; });
    }
    return schemaReady;
}

class EscalationError extends Error {
    constructor(message, status = 409, details = {}) {
        super(message);
        this.status = status;
        this.code = 'ESCALATION_NOT_QUALIFIED';
        this.details = details;
    }
}

/** Identifiant hub.users de l'utilisateur connecté (le JWT peut porter un autre id). */
async function resolveHubUserId(user) {
    if (!user) return null;
    if (user.username) {
        const u = await pgDb.get('SELECT id FROM hub.users WHERE LOWER(username) = LOWER($1)', [user.username]);
        if (u) return u.id;
    }
    if (user.id) {
        const u = await pgDb.get('SELECT id FROM hub.users WHERE id = $1', [user.id]);
        if (u) return u.id;
    }
    return null;
}

async function getSsdUserIds() {
    const rows = await pgDb.all(`
        SELECT m.user_id FROM hub_tickets.technician_group_members m
          JOIN hub_tickets.technician_groups g ON g.id = m.group_id
         WHERE g.is_default = true AND g.is_active = true
        UNION
        SELECT user_id FROM hub_tickets.escalade_config WHERE type = 'support_agent' AND user_id IS NOT NULL
    `);
    return new Set(rows.map(r => Number(r.user_id)));
}

async function isSsdMember(user) {
    const hubId = await resolveHubUserId(user);
    if (!hubId) return false;
    return (await getSsdUserIds()).has(Number(hubId));
}

/** Champs de qualification manquants sur le ticket. */
function missingFields(ticket) {
    const missing = [];
    if (!ticket?.category_id) missing.push('catégorie');
    if (!ticket?.type || !String(ticket.type).trim()) missing.push('type');
    return missing;
}

async function loadTicket(ticketId) {
    await ensureSchema();
    return pgDb.get(`
        SELECT glpi_id, category_id, type, status, qualified_at, qualified_by, qualified_by_name, qualification_note
          FROM hub_tickets.tickets WHERE glpi_id = $1`, [ticketId]);
}

/** État de qualification + droits de l'utilisateur, pour l'écran ticket. */
async function getStatus(ticketId, user) {
    const ticket = await loadTicket(ticketId);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const [isSsd, canForce] = await Promise.all([isSsdMember(user), hasPermission(user, 'ticket:escalate')]);
    return {
        qualified: !!ticket.qualified_at,
        qualified_at: ticket.qualified_at,
        qualified_by: ticket.qualified_by,
        qualified_by_name: ticket.qualified_by_name,
        qualification_note: ticket.qualification_note,
        missing: missingFields(ticket),
        can_qualify: isSsd || canForce,
        can_force: canForce,
        is_ssd: isSsd,
    };
}

async function qualify(ticketId, user, diagnostic) {
    const ticket = await loadTicket(ticketId);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const [isSsd, canForce] = await Promise.all([isSsdMember(user), hasPermission(user, 'ticket:escalate')]);
    if (!isSsd && !canForce) {
        throw new EscalationError('Seul un agent du SSD (support) peut qualifier un ticket.', 403);
    }
    const missing = missingFields(ticket);
    if (missing.length) {
        throw new EscalationError(`Qualification impossible : renseignez d'abord ${missing.join(' et ')}.`, 400, { missing });
    }
    const note = String(diagnostic || '').trim();
    if (note.length < MIN_DIAGNOSTIC) {
        throw new EscalationError(`Le diagnostic est obligatoire (au moins ${MIN_DIAGNOSTIC} caractères).`, 400);
    }
    const hubId = await resolveHubUserId(user);
    const name = user?.displayName || user?.displayname || user?.username || null;
    await pgDb.run(`
        UPDATE hub_tickets.tickets
           SET qualified_at = CURRENT_TIMESTAMP, qualified_by = $2, qualified_by_name = $3, qualification_note = $4
         WHERE glpi_id = $1`, [ticketId, hubId, name, note]);
    try {
        await historyRepo.log(ticketId, hubId, 'qualified', 'qualified_at', '', 'oui', note, user?.username || null);
    } catch (e) { console.error('[QUALIF] history log failed:', e.message); }
}

async function unqualify(ticketId, user) {
    const ticket = await loadTicket(ticketId);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const [isSsd, canForce] = await Promise.all([isSsdMember(user), hasPermission(user, 'ticket:escalate')]);
    if (!isSsd && !canForce) throw new EscalationError('Action réservée au SSD ou à un superviseur.', 403);
    await pgDb.run(`
        UPDATE hub_tickets.tickets
           SET qualified_at = NULL, qualified_by = NULL, qualified_by_name = NULL, qualification_note = NULL
         WHERE glpi_id = $1`, [ticketId]);
    const hubId = await resolveHubUserId(user);
    try {
        await historyRepo.log(ticketId, hubId, 'unqualified', 'qualified_at', 'oui', '', null, user?.username || null);
    } catch (e) { console.error('[QUALIF] history log failed:', e.message); }
}

/**
 * Contrôle à appeler AVANT une affectation demandée par un utilisateur.
 * Lève une EscalationError (409) si l'affectation est une escalade non qualifiée
 * et sans dérogation valable. Journalise la dérogation le cas échéant.
 *
 * @param {number} ticketId
 * @param {{ technician_id?: number, technician_username?: string, group_id?: number }} target
 * @param {object} user  req.user
 * @param {string} [forceReason]  motif de dérogation (permission ticket:escalate)
 */
async function assertCanEscalate(ticketId, target, user, forceReason) {
    const ticket = await loadTicket(ticketId);
    if (!ticket) return; // le service d'assignation renverra « Ticket non trouvé »
    if (ticket.qualified_at) return;

    // Cible : groupe ?
    let escalation = false;
    let targetLabel = '';
    if (target.group_id) {
        const g = await pgDb.get('SELECT name, is_default FROM hub_tickets.technician_groups WHERE id = $1', [target.group_id]);
        if (g && !g.is_default) { escalation = true; targetLabel = `groupe ${g.name}`; }
    }
    // Cible : technicien ?
    if (!escalation && (target.technician_id || target.technician_username)) {
        let tech = null;
        if (target.technician_username) {
            tech = await pgDb.get('SELECT id, displayName FROM hub.users WHERE LOWER(username) = LOWER($1)', [target.technician_username]);
        } else {
            tech = await pgDb.get('SELECT id, displayName FROM hub.users WHERE id = $1', [target.technician_id]);
        }
        if (tech) {
            const actorId = await resolveHubUserId(user);
            const selfAssign = actorId && Number(actorId) === Number(tech.id);
            const ssd = await getSsdUserIds();
            if (!selfAssign && !ssd.has(Number(tech.id))) {
                escalation = true;
                targetLabel = tech.displayname || tech.displayName || `technicien #${tech.id}`;
            }
        }
    }
    if (!escalation) return;

    const reason = String(forceReason || '').trim();
    if (reason) {
        if (!(await hasPermission(user, 'ticket:escalate'))) {
            throw new EscalationError("Dérogation refusée : seuls un superviseur ou un administrateur peuvent forcer l'escalade d'un ticket non qualifié.", 403);
        }
        const hubId = await resolveHubUserId(user);
        try {
            await historyRepo.log(ticketId, hubId, 'escalation_forced', 'qualified_at', '', targetLabel, reason, user?.username || null);
        } catch (e) { console.error('[QUALIF] history log failed:', e.message); }
        return;
    }
    throw new EscalationError(
        `Escalade refusée : le ticket n'a pas encore été qualifié par le SSD. Un agent du support doit d'abord le qualifier (catégorie, type, diagnostic).`,
        409,
        { target: targetLabel, missing: missingFields(ticket) }
    );
}

// ─── Traçage des appels à l'utilisateur (bouton « 📞 Appel ») ────────────
// Inscrits dans hub_tickets.ticket_history (action call_logged, champ « appel ») :
// new_value = résultat, comment = note libre.
const CALL_OUTCOMES = {
    joint: 'Utilisateur joint',
    non_joint: 'Non joint (pas de réponse)',
    message: 'Message laissé',
};

async function logCall(ticketId, user, outcome, note) {
    if (!CALL_OUTCOMES[outcome]) {
        throw new EscalationError("Résultat d'appel invalide (joint, non_joint ou message).", 400);
    }
    const ticket = await pgDb.get('SELECT glpi_id FROM hub_tickets.tickets WHERE glpi_id = $1', [ticketId]);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const hubId = await resolveHubUserId(user);
    const text = String(note || '').trim().slice(0, 2000) || null;
    await historyRepo.log(ticketId, hubId, 'call_logged', 'appel', '', outcome, text, user?.username || null);
}

async function listCalls(ticketId) {
    const rows = await pgDb.all(`
        SELECT h.id, h.new_value AS outcome, h.comment AS note, h.created_at,
               COALESCE(u.displayname, h.username) AS user_name
          FROM hub_tickets.ticket_history h
          LEFT JOIN hub.users u ON h.username IS NOT NULL AND LOWER(u.username) = LOWER(h.username)
         WHERE h.ticket_id = $1 AND h.action = 'call_logged'
         ORDER BY h.created_at DESC`, [ticketId]);
    return rows.map(r => ({ ...r, outcome_label: CALL_OUTCOMES[r.outcome] || r.outcome }));
}

module.exports = { logCall, listCalls, CALL_OUTCOMES, ensureSchema, getStatus, qualify, unqualify, assertCanEscalate, EscalationError, isSsdMember };
