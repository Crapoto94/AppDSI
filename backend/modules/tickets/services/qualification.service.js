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
 *  - Le diagnostic se tient dans la « feuille de qualification » de l'écran ticket :
 *    PUT /:id/qualification/note le modifie sans toucher à l'état « qualifié », et chaque
 *    modification laisse une ligne dans le journal du ticket.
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

/** Texte simple d'un contenu riche : sert aux comparaisons et aux lignes de journal,
 *  que l'écran affiche en toutes lettres (jamais en HTML). */
function toPlainText(html) {
    return String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|ul|ol|h[1-6]|blockquote|tr)>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
        .replace(/\u00a0/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n\s*\n\s*/g, '\n')
        .trim();
}

/** Aperçu court et lisible pour le journal du ticket. */
function preview(html, max = 300) {
    const text = toPlainText(html);
    return text.length > max ? `${text.slice(0, max)}…` : text;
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

/**
 * Auteurs du diagnostic : quiconque a qualifié le ticket ou modifié la feuille de
 * qualification. On s'appuie sur le journal, pas sur un champ : c'est la seule trace des
 * mains qui ont touché le texte. « Retirer la qualification » ne l'effaçant plus, les
 * auteurs d'origine restent ceux du texte en cours, même après un aller-retour.
 */
async function getContributors(ticketId) {
    const rows = await pgDb.all(`
        SELECT h.username,
               COALESCE(MAX(u.displayName), MAX(h.username)) AS name,
               COUNT(*)          AS edits,
               MAX(h.created_at) AS last_edit
          FROM hub_tickets.ticket_history h
          LEFT JOIN hub.users u ON LOWER(u.username) = LOWER(h.username)
         WHERE h.ticket_id = $1
           AND h.action IN ('qualified', 'qualification_note')
           AND h.username IS NOT NULL
         GROUP BY h.username
         ORDER BY MAX(h.created_at) ASC`, [ticketId]);
    return rows.map(r => ({
        username: r.username,
        name: r.name || r.username,
        edits: Number(r.edits) || 0,
        lastEdit: r.last_edit,
    }));
}

/** État de qualification + droits de l'utilisateur, pour l'écran ticket. */
async function getStatus(ticketId, user) {
    const ticket = await loadTicket(ticketId);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const [isSsd, canForce, contributors] = await Promise.all([
        isSsdMember(user), hasPermission(user, 'ticket:escalate'), getContributors(ticketId),
    ]);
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
        contributors,
    };
}

async function qualify(ticketId, user, diagnostic, { expected } = {}) {
    const ticket = await loadTicket(ticketId);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const [isSsd, canForce] = await Promise.all([isSsdMember(user), hasPermission(user, 'ticket:escalate')]);
    if (!isSsd && !canForce) {
        throw new EscalationError('Seul un agent SSD (support) peut qualifier un ticket.', 403);
    }
    const missing = missingFields(ticket);
    if (missing.length) {
        throw new EscalationError(`Qualification impossible : renseignez d'abord ${missing.join(' et ')}.`, 400, { missing });
    }
    const note = String(diagnostic || '').trim();
    if (toPlainText(note).length < MIN_DIAGNOSTIC) {
        throw new EscalationError(`Le diagnostic est obligatoire (au moins ${MIN_DIAGNOSTIC} caractères).`, 400);
    }
    const hubId = await resolveHubUserId(user);
    const name = user?.displayName || user?.displayname || user?.username || null;
    if (expected === undefined) {
        // Modale de qualification : écriture inconditionnelle (comportement historique).
        await pgDb.run(`
            UPDATE hub_tickets.tickets
               SET qualified_at = CURRENT_TIMESTAMP, qualified_by = $2, qualified_by_name = $3, qualification_note = $4
             WHERE glpi_id = $1`, [ticketId, hubId, name, note]);
    } else {
        // Feuille de qualification : on n'écrase pas la saisie d'un collègue (voir updateNote).
        const base = String(expected ?? '').trim() === '' ? null : String(expected);
        const res = await pgDb.run(`
            UPDATE hub_tickets.tickets
               SET qualified_at = CURRENT_TIMESTAMP, qualified_by = $2, qualified_by_name = $3, qualification_note = $5
             WHERE glpi_id = $1 AND COALESCE(qualification_note, '') = COALESCE($4, '')`,
            [ticketId, hubId, name, base, note]);
        if (!res.changes) {
            const fresh = await loadTicket(ticketId);
            if (!fresh) throw new EscalationError('Ticket non trouvé', 404);
            throw new EscalationError(
                'Le diagnostic a été modifié pendant votre saisie : rechargez la feuille avant de valider la qualification.',
                409,
                { conflict: true, current_note: fresh.qualification_note || null },
            );
        }
    }
    try {
        await historyRepo.log(ticketId, hubId, 'qualified', 'qualified_at', '', 'oui', preview(note), user?.username || null);
    } catch (e) { console.error('[QUALIF] history log failed:', e.message); }
}

async function unqualify(ticketId, user) {
    const ticket = await loadTicket(ticketId);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const [isSsd, canForce] = await Promise.all([isSsdMember(user), hasPermission(user, 'ticket:escalate')]);
    if (!isSsd && !canForce) throw new EscalationError('Action réservée à un agent SSD ou à un superviseur.', 403);
    // Le diagnostic (feuille de qualification) est volontairement conservé : on retire
    // l'état « qualifié », pas le travail de rédaction déjà journalisé. L'agent qui
    // requalifie ensuite reprend le texte tel quel.
    await pgDb.run(`
        UPDATE hub_tickets.tickets
           SET qualified_at = NULL, qualified_by = NULL, qualified_by_name = NULL
         WHERE glpi_id = $1`, [ticketId]);
    const hubId = await resolveHubUserId(user);
    try {
        await historyRepo.log(ticketId, hubId, 'unqualified', 'qualified_at', 'oui', '', null, user?.username || null);
    } catch (e) { console.error('[QUALIF] history log failed:', e.message); }
}

/**
 * Met à jour seul le diagnostic — la « feuille de qualification » affichée sous la
 * description — sans toucher à l'état « qualifié » : le SSD peut rédiger son
 * diagnostic avant de qualifier. Le contenu est riche (même éditeur que la zone de
 * réponse), donc en HTML.
 *
 * L'ancienne et la nouvelle valeur sont journalisées (action « qualification_note ») :
 * le journal du ticket les affiche en texte simple. Le fil « Activité », lui, ne retient
 * que les statuts, assignations et appels — cette action n'y apparaît donc pas.
 *
 * Concurrence : l'écran renvoie la valeur sur laquelle sa saisie a été faite (`expected`).
 * L'écriture n'est acceptée que si cette base est toujours celle de la base — sinon elle
 * est refusée (409) plutôt que d'écraser en silence le texte d'un collègue ou de l'autre
 * onglet du même agent. `force: true` (bouton « Garder mon texte ») assume l'écrasement.
 */
async function updateNote(ticketId, user, note, { expected, force } = {}) {
    const ticket = await loadTicket(ticketId);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const [isSsd, canForce] = await Promise.all([isSsdMember(user), hasPermission(user, 'ticket:escalate')]);
    if (!isSsd && !canForce) {
        throw new EscalationError('Modifier le diagnostic est réservé à un agent SSD (support) ou à un superviseur.', 403);
    }
    const previous = ticket.qualification_note || '';
    const raw = String(note || '').trim();
    // Une feuille vidée par Quill vaut « <p></p> » : on stocke NULL, sinon le ticket
    // garderait un « diagnostic » fantôme que l'écran ne sait pas afficher.
    const next = toPlainText(raw) ? raw : '';
    // Aucun changement (à la mise en forme près) : rien à écrire ni à journaliser.
    if (toPlainText(previous) === toPlainText(next)) return;

    let writtenOver = previous;
    if (force || expected === undefined) {
        // Écrasement assumé (ou client qui n'envoie pas de base) : écriture inconditionnelle.
        await pgDb.run(
            `UPDATE hub_tickets.tickets SET qualification_note = $2 WHERE glpi_id = $1`,
            [ticketId, next || null]
        );
    } else {
        // Verrou optimiste : la colonne n'a pas bougé depuis la saisie. COALESCE met « vide »
        // et NULL sur le même pied — les tickets passés traînent des '' là où le code écrit
        // désormais NULL, et une feuille vidée par Quill vaut l'un ou l'autre. La base est
        // comparée telle que reçue (le client renvoie la valeur exacte du serveur) : le « vide »
        // est détecté en ignorant les espaces, mais non rogné, sinon rien ne correspondrait plus.
        const base = String(expected ?? '').trim() === '' ? null : String(expected);
        const res = await pgDb.run(
            `UPDATE hub_tickets.tickets SET qualification_note = $2
              WHERE glpi_id = $1 AND COALESCE(qualification_note, '') = COALESCE($3, '')`,
            [ticketId, next || null, base]
        );
        if (!res.changes) {
            const fresh = await loadTicket(ticketId);
            if (!fresh) throw new EscalationError('Ticket non trouvé', 404);
            throw new EscalationError(
                'Le diagnostic a été modifié pendant votre saisie : gardez votre texte ou chargez la version actuelle.',
                409,
                { conflict: true, current_note: fresh.qualification_note || null },
            );
        }
        // Le WHERE garantit que la valeur remplacée est bien la base envoyée : c'est elle
        // qui doit figurer dans le journal, pas celle lue en début de requête.
        writtenOver = base || '';
    }
    const hubId = await resolveHubUserId(user);
    try {
        await historyRepo.log(ticketId, hubId, 'qualification_note', 'qualification_note',
            toPlainText(writtenOver), toPlainText(next), preview(next), user?.username || null);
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
        `Escalade refusée : le ticket n'a pas encore été qualifié par SSD. Un agent du support doit d'abord le qualifier (catégorie, type, diagnostic).`,
        409,
        { target: targetLabel, missing: missingFields(ticket) }
    );
}

// ─── Traçage des appels à l'utilisateur (bouton « 📞 Appel ») ────────────
// Inscrits dans hub_tickets.ticket_history (action call_logged, champ « appel ») :
// new_value = résultat, comment = note libre, metadata = qui a été appelé et à quel
// numéro. La personne appelée n'est pas forcément le demandeur (on joint souvent un
// collègue, un N+1, un éditeur) et son numéro n'est pas celui du ticket : les deux sont
// donc saisis à la main, avec l'annuaire en aide.
const CALL_OUTCOMES = {
    joint: 'Utilisateur joint',
    non_joint: 'Non joint (pas de réponse)',
    message: 'Message laissé',
};

// Borné large : ce sont des traces, pas des clés. Un nom collé depuis l'annuaire ou un
// numéro international avec séparateurs dépasse allègrement une taille « élégante ».
const CLEAN_APPEL = {
    nom: (v) => String(v ?? '').trim().slice(0, 200) || null,
    numero: (v) => String(v ?? '').trim().slice(0, 50) || null,
};

async function logCall(ticketId, user, outcome, note, appele = {}) {
    if (!CALL_OUTCOMES[outcome]) {
        throw new EscalationError("Résultat d'appel invalide (joint, non_joint ou message).", 400);
    }
    const ticket = await pgDb.get('SELECT glpi_id FROM hub_tickets.tickets WHERE glpi_id = $1', [ticketId]);
    if (!ticket) throw new EscalationError('Ticket non trouvé', 404);
    const hubId = await resolveHubUserId(user);
    const text = String(note || '').trim().slice(0, 2000) || null;
    const metadata = {};
    const nom = CLEAN_APPEL.nom(appele?.name);
    const numero = CLEAN_APPEL.numero(appele?.number);
    if (nom) metadata.called_name = nom;
    if (numero) metadata.called_number = numero;
    await historyRepo.log(ticketId, hubId, 'call_logged', 'appel', '', outcome, text, user?.username || null, null, metadata);
}

// metadata est du JSONB (donc déjà un objet) — mais une écriture manuelle en base
// pourrait le liver en chaîne : on ne suppose rien.
function safeParse(v) {
    try { return JSON.parse(v); } catch { return null; }
}

async function listCalls(ticketId) {
    const rows = await pgDb.all(`
        SELECT h.id, h.new_value AS outcome, h.comment AS note, h.created_at, h.metadata,
               COALESCE(u.displayname, h.username) AS user_name
          FROM hub_tickets.ticket_history h
          LEFT JOIN hub.users u ON h.username IS NOT NULL AND LOWER(u.username) = LOWER(h.username)
         WHERE h.ticket_id = $1 AND h.action = 'call_logged'
         ORDER BY h.created_at DESC`, [ticketId]);
    return rows.map(({ metadata, ...reste }) => {
        const meta = (typeof metadata === 'string' ? safeParse(metadata) : metadata) || {};
        return {
            ...reste,
            called_name: meta.called_name || null,
            called_number: meta.called_number || null,
            outcome_label: CALL_OUTCOMES[reste.outcome] || reste.outcome,
        };
    });
}

module.exports = { logCall, listCalls, CALL_OUTCOMES, ensureSchema, getStatus, qualify, unqualify, updateNote, assertCanEscalate, EscalationError, isSsdMember };
