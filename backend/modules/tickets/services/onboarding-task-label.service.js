/**
 * Habille les descriptions des tâches créées automatiquement par un formulaire
 * de demande (arrivée d'agent, boîte mail partagée, ligne/téléphone, prêt…) :
 *
 *   « Création compte AD - DSI - DUPONT Jean »
 *
 * Les sources RH ne portent pas de sigle : RH Studio renvoie un libellé de
 * direction (direction_label/direction) et SEDIT RH un code de gestion. Le
 * sigle vient donc du référentiel partagé backend/shared/direction-sigles.js,
 * avec repli sur le libellé brut quand la direction n'y est pas encore.
 *
 * Best-effort : aucune erreur ici ne doit empêcher la création d'une tâche.
 */
const { pgDb } = require('../../../shared/database');
const rhStudio = require('../../../shared/rh_studio');
const { sigleForDirection } = require('../../../shared/direction-sigles');
const studioOnboarding = require('../../infra/studio-onboarding');

const CACHE_TTL_MS = 5 * 60 * 1000;
const suffixCache = new Map();

function norm(v) {
    return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function titleCase(v) {
    const s = String(v ?? '').trim();
    return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** « NOM Prénom » à partir des champs RH, ou du displayName « Prénom NOM ». */
function formatName(identity) {
    const nom = String(identity.nom || '').trim();
    const prenom = String(identity.prenom || '').trim();
    if (nom && prenom) return `${nom.toUpperCase()} ${titleCase(prenom)}`;
    if (nom) return nom.toUpperCase();
    if (prenom) return titleCase(prenom);

    const display = String(identity.displayName || '').trim().replace(/\s+/g, ' ');
    if (!display) return '';
    const parts = display.split(' ');
    if (parts.length === 1) return display.toUpperCase();
    // AD/RH Studio renvoient usuellement « Prénom NOM » ; on détecte le cas
    // « NOM Prénom » (premier token déjà en majuscules) pour ne pas l'inverser.
    if (/^[A-ZÀ-ÖØ-Þ-]+$/.test(parts[0]) && !/^[A-ZÀ-ÖØ-Þ-]+$/.test(parts[1])) {
        return `${parts[0]} ${titleCase(parts[1])}`;
    }
    const last = parts[parts.length - 1];
    return `${last.toUpperCase()} ${parts.slice(0, -1).map(titleCase).join(' ')}`.trim();
}

function directionOf(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const raw = obj.direction_label || obj.directionLabel || obj.direction || obj.direction_code || obj.directionCode;
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
    return null;
}

/** Identité de l'arrivant telle que renseignée dans les réponses du formulaire. */
function identityFromAnswers(answers) {
    if (!answers || typeof answers !== 'object') return null;
    const futurs = answers.futurs_agent;
    if (futurs && typeof futurs === 'object') {
        return {
            key: String(futurs.agent_id || `${futurs.nom || ''} ${futurs.prenom || ''}`),
            id: futurs.agent_id || null,
            nom: futurs.nom || null,
            prenom: futurs.prenom || null,
            displayName: null,
            direction: directionOf(futurs),
        };
    }
    const arrive = answers.agent_arrive;
    if (arrive && typeof arrive === 'object') {
        return {
            key: String(arrive.id || arrive.displayName || ''),
            id: arrive.id || null,
            nom: arrive.nom || null,
            prenom: arrive.prenom || null,
            displayName: arrive.displayName || null,
            direction: directionOf(arrive),
        };
    }
    return null;
}

/** Complète (best-effort) l'identité via l'API RH Studio si nom ou direction manque. */
async function enrichFromRhStudio(identity) {
    // Nom complet déjà exploitable (champs RH séparés ou displayName AD) et
    // direction connue : aucun appel réseau nécessaire.
    if (identity.direction && ((identity.nom && identity.prenom) || identity.displayName)) return identity;
    const q = [identity.prenom, identity.nom].filter(Boolean).join(' ') || identity.displayName || '';
    if (norm(q).length < 2) return identity;
    try {
        const result = await studioOnboarding.searchAgents(q);
        const list = Array.isArray(result && result.data) ? result.data : [];
        let hit = identity.id != null ? list.find((a) => String(a.id) === String(identity.id)) : null;
        if (!hit && norm(identity.nom)) {
            hit = list.find((a) => norm(`${a.prenom || ''} ${a.nom || ''}`) === norm(q))
                || list.find((a) => norm(a.nom || '') === norm(identity.nom));
        }
        if (!hit) return identity;
        return {
            ...identity,
            nom: identity.nom || hit.nom || null,
            prenom: identity.prenom || hit.prenom || null,
            direction: identity.direction || directionOf(hit),
        };
    } catch (e) {
        console.error('[onboarding-task-label] RH Studio lookup failed:', e.message);
        return identity;
    }
}

/** Direction d'un agent AD : champ du formulaire, puis référentiel RH Studio. */
async function directionForAgent(agent) {
    if (!agent || typeof agent !== 'object') return null;
    const direct = directionOf(agent);
    if (direct) return direct;
    const email = agent.email || (agent.username ? rhStudio.emailFromUsername(agent.username) : null);
    if (!email) return null;
    try {
        const hit = await rhStudio.findAgentByEmail(email);
        return (hit && typeof hit.direction === 'string' && hit.direction.trim()) ? hit.direction.trim() : null;
    } catch (e) {
        console.error('[form-task-label] RH Studio direction lookup failed:', e.message);
        return null;
    }
}

/** Récupère un agent dans les réponses : clés prioritaires, puis clés courantes. */
function agentFromAnswers(answers, preferKeys = []) {
    const keys = [...preferKeys, 'agent', 'admi', 'responsable', 'demandeur', 'agent_multi'];
    for (const key of keys) {
        const value = answers && answers[key];
        if (Array.isArray(value)) {
            const first = value.find((v) => v && typeof v === 'object');
            if (first) return first;
        } else if (value && typeof value === 'object') {
            return value;
        }
    }
    return null;
}

/** Construit le suffixe à partir d'une direction et d'un nom déjà connus. */
function suffixForAgent({ directionRaw = null, displayName = null, nom = null, prenom = null } = {}) {
    const name = formatName({ displayName, nom, prenom });
    const direction = directionRaw ? (sigleForDirection(directionRaw) || directionRaw) : null;
    const parts = [direction, name].filter(Boolean);
    return parts.length ? ` - ${parts.join(' - ')}` : '';
}

/**
 * Cas général des formulaires normalisés (hors onboarding) : direction_service,
 * puis agent choisi (username/email → RH Studio) et son displayName.
 */
async function suffixForGenericAnswers(answers, preferKeys = []) {
    if (!answers || typeof answers !== 'object') return '';
    const ds = answers.direction_service;
    const agent = agentFromAnswers(answers, preferKeys);
    const plain = (v) => (typeof v === 'string' && v.trim()) ? v.trim() : null;
    const directionRaw = plain(ds) || plain(answers.direction)
        || directionOf(ds) || directionOf(answers.direction) || await directionForAgent(agent);
    return suffixForAgent({ directionRaw, displayName: agent && agent.displayName, nom: agent && agent.nom, prenom: agent && agent.prenom });
}

/**
 * Retourne le suffixe à ajouter aux descriptions de tâches, par exemple
 * «  - DSI - DUPONT Jean ». Chaîne vide si l'agent ou sa direction est
 * inconnu(e) — on ne met jamais un placeholder « - - » dans une tâche.
 */
async function suffixForAnswers(answers, preferKeys = []) {
    let identity = identityFromAnswers(answers);
    if (!identity || !identity.key) return suffixForGenericAnswers(answers, preferKeys);
    const cached = suffixCache.get(identity.key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

    identity = await enrichFromRhStudio(identity);
    const name = formatName(identity);
    const rawDirection = identity.direction || directionOf(answers.direction_service);
    const direction = rawDirection ? (sigleForDirection(rawDirection) || rawDirection) : null;
    const parts = [direction, name].filter(Boolean);
    const value = parts.length ? ` - ${parts.join(' - ')}` : '';
    // Pas de cache tant que la direction manque : RH Studio peut connaître
    // l'agent un peu plus tard (futur arrivant saisi manuellement).
    if (direction) suffixCache.set(identity.key, { value, at: Date.now() });
    return value;
}

/** Variante pour une tâche poussée par RH Studio sur un ticket existant. */
async function suffixForTicket(ticketId, preferKeys = []) {
    if (!ticketId) return '';
    try {
        const row = await pgDb.get(
            `SELECT s.answers FROM hub.request_form_submissions s
              JOIN hub.request_forms f ON f.id = s.form_id
             WHERE s.ticket_id = ? AND f.special_action = 'onboarding_rhstudio'
             ORDER BY s.id DESC LIMIT 1`,
            [ticketId]
        );
        if (!row) return '';
        const answers = typeof row.answers === 'string' ? JSON.parse(row.answers) : row.answers;
        return await suffixForAnswers(answers, preferKeys);
    } catch (e) {
        console.error('[onboarding-task-label] suffixForTicket failed:', e.message);
        return '';
    }
}

/** Ajoute le suffixe une seule fois, même si la source renvoie déjà une description habillée. */
function appendSuffix(description, suffix) {
    const base = String(description ?? '').trim();
    if (!suffix) return base;
    return base.includes(suffix) ? base : `${base}${suffix}`;
}

module.exports = {
    suffixForAnswers, suffixForTicket, suffixForGenericAnswers, suffixForAgent,
    appendSuffix, formatName, sigleForDirection, directionForAgent,
};
