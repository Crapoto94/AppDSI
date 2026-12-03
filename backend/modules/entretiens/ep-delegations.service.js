/**
 * Délégations d'actions entre pairs pour les entretiens professionnels.
 *
 * Un évaluateur (le « délégant ») autorise un agent (le « délégataire ») à agir à sa place sur SES entretiens,
 * avec un périmètre explicite : prendre/modifier le rendez-vous, saisir le compte rendu, l'imprimer rempli,
 * le valider. Chaque action faite sous délégation est journalisée « Délégataire pour Délégant ».
 */
const { pgDb } = require('../../shared/database');

const DROITS = ['rdv', 'cr_saisie', 'cr_impression', 'cr_validation'];
const DROITS_LABELS = {
    rdv: 'Prendre / modifier le RDV',
    cr_saisie: 'Saisir le compte rendu',
    cr_impression: 'Imprimer le compte rendu rempli',
    cr_validation: 'Valider le compte rendu',
};

const text = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const lower = (v) => text(v).toLowerCase();
const NONE = '#aucun#';
const fail = (status, message) => Object.assign(new Error(message), { status });

let ready = null;
async function ensureSchema() {
    if (!ready) {
        ready = (async () => {
            await pgDb.run(`CREATE TABLE IF NOT EXISTS hub_entretiens.ep_delegations (
                id SERIAL PRIMARY KEY,
                delegant_username TEXT NOT NULL DEFAULT '',
                delegant_email TEXT NOT NULL DEFAULT '',
                delegant_nom TEXT NOT NULL DEFAULT '',
                delegant_identities JSONB NOT NULL DEFAULT '{"usernames":[],"emails":[]}'::jsonb,
                delegataire_username TEXT NOT NULL DEFAULT '',
                delegataire_email TEXT NOT NULL DEFAULT '',
                delegataire_nom TEXT NOT NULL DEFAULT '',
                droits JSONB NOT NULL DEFAULT '{}'::jsonb,
                created_by TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                revoked_at TIMESTAMPTZ,
                revoked_by TEXT
            )`);
            await pgDb.run('CREATE INDEX IF NOT EXISTS idx_ep_deleg_delegant ON hub_entretiens.ep_delegations(LOWER(delegant_username), LOWER(delegant_email))');
            await pgDb.run('CREATE INDEX IF NOT EXISTS idx_ep_deleg_delegataire ON hub_entretiens.ep_delegations(LOWER(delegataire_username), LOWER(delegataire_email))');
        })().catch((e) => { ready = null; throw e; });
    }
    return ready;
}

const parseJson = (v) => (typeof v === 'string' ? (() => { try { return JSON.parse(v || '{}'); } catch { return {}; } })() : (v || {}));
const identitiesOf = (row) => {
    const id = parseJson(row?.delegant_identities);
    return {
        usernames: [...new Set((Array.isArray(id.usernames) ? id.usernames : []).map(lower).filter(Boolean))],
        emails: [...new Set((Array.isArray(id.emails) ? id.emails : []).map(lower).filter(Boolean))],
    };
};
const droitsOf = (row) => {
    const d = parseJson(row?.droits);
    const out = {};
    for (const k of DROITS) out[k] = d[k] === true;
    return out;
};
/** La délégation porte-t-elle sur l'entretien de ce délégant ? */
function matchesEntretien(row, entretien) {
    const id = identitiesOf(row);
    const email = lower(entretien?.evaluator_email);
    const username = lower(entretien?.evaluator_username);
    return !!((email && id.emails.includes(email)) || (username && id.usernames.includes(username)));
}

/** Délégations actives dont l'utilisateur est le délégataire. */
async function activeForDelegate(actor) {
    await ensureSchema();
    // Une identité vide ne doit correspondre à aucune ligne (les colonnes vides existent en base).
    const user = lower(actor?.username) || NONE;
    const mail = lower(actor?.email) || NONE;
    const rows = await pgDb.all(
        `SELECT * FROM hub_entretiens.ep_delegations
          WHERE revoked_at IS NULL AND (LOWER(delegataire_username) = ? OR LOWER(delegataire_email) = ?)
          ORDER BY id DESC`, [user, mail]
    );
    return (rows || []).map(r => ({ ...r, droits: droitsOf(r), identites: identitiesOf(r) }));
}

/** Délégation active qui autorise l'utilisateur à agir sur cet entretien (null sinon). */
async function matchFor(actor, entretien) {
    if (!actor || !entretien) return null;
    const rows = await activeForDelegate(actor);
    return rows.find(r => matchesEntretien(r, entretien)) || null;
}

/** Identités des délégants (pour lister leurs EP dans « EP que je réalise »). */
async function delegantIdentitySets(actor) {
    return (await activeForDelegate(actor)).map(r => r.identites).filter(i => i.usernames.length || i.emails.length);
}

function normalizeDroits(input) {
    const src = input && typeof input === 'object' ? input : {};
    const out = {};
    for (const k of DROITS) out[k] = src[k] === true || src[k] === 'true';
    if (!DROITS.some(k => out[k])) throw fail(400, 'Choisissez au moins un droit à déléguer.');
    return out;
}

/** Personne choisie dans la recherche : identifiant AD, e-mail et nom. */
async function resolvePerson(login) {
    const key = lower(login);
    if (!key) throw fail(400, 'Choisissez un agent à qui déléguer.');
    const base = await pgDb.get(
        `SELECT nom, prenom, nom_prenom, email, ad_username, matricule
           FROM hub_entretiens.base_agents
          WHERE LOWER(ad_username) = ? OR LOWER(email) = ? OR LOWER(matricule) = ? LIMIT 1`, [key, key, key]
    ).catch(() => null);
    const hub = await pgDb.get(
        'SELECT username, email, displayName AS "displayName" FROM hub.users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1',
        [key, key]
    ).catch(() => null);
    if (!base && !hub) throw fail(404, 'Agent inconnu (recherche AD).');
    const username = text(base?.ad_username) || text(hub?.username) || (key.includes('@') ? '' : key);
    const email = text(base?.email) || text(hub?.email) || (key.includes('@') ? key : '');
    const nom = text(base?.nom_prenom) || [text(base?.prenom), text(base?.nom)].filter(Boolean).join(' ') || text(hub?.displayName) || username || email;
    return { username, email, nom };
}

/** Délégations que j'ai consenties (y compris révoquées, pour la traçabilité). */
async function myDelegations(actor) {
    await ensureSchema();
    const user = lower(actor?.username) || NONE;
    const mail = lower(actor?.email) || NONE;
    const rows = await pgDb.all(
        `SELECT * FROM hub_entretiens.ep_delegations
          WHERE LOWER(delegant_username) = ? OR LOWER(delegant_email) = ?
          ORDER BY (revoked_at IS NOT NULL), id DESC`, [user, mail]
    );
    return (rows || []).map(r => ({
        id: r.id, delegataire: { username: r.delegataire_username, email: r.delegataire_email, nom: r.delegataire_nom },
        droits: droitsOf(r), created_at: r.created_at, revoked_at: r.revoked_at,
    }));
}

async function create(actor, { login, droits }) {
    await ensureSchema();
    const svc = require('./entretiens.service');
    const person = await resolvePerson(login);
    const isMe = (lower(person.username) && lower(person.username) === lower(actor.username))
        || (lower(person.email) && lower(person.email) === lower(actor.email));
    if (isMe) throw fail(400, 'Vous ne pouvez pas vous déléguer vos propres entretiens.');
    const outDroits = normalizeDroits(droits);
    const ident = await svc.evaluatorIdentity(actor);
    if (!ident.usernames.length && !ident.emails.length) throw fail(400, 'Aucune identité d’évaluateur à déléguer.');
    const existing = await pgDb.get(
        `SELECT id FROM hub_entretiens.ep_delegations
          WHERE revoked_at IS NULL
            AND ((LOWER(delegataire_username) <> '' AND LOWER(delegataire_username) = ?)
              OR (LOWER(delegataire_email) <> '' AND LOWER(delegataire_email) = ?))
            AND (LOWER(delegant_username) = ? OR LOWER(delegant_email) = ?)`,
        [lower(person.username) || NONE, lower(person.email) || NONE, lower(actor.username) || NONE, lower(actor.email) || NONE]
    );
    let id;
    if (existing) {
        id = existing.id;
        await pgDb.run('UPDATE hub_entretiens.ep_delegations SET droits = CAST(? AS jsonb), created_by = ?, created_at = NOW() WHERE id = ?',
            [JSON.stringify(outDroits), actor.username || actor.email || '', id]);
    } else {
        await pgDb.run(
            `INSERT INTO hub_entretiens.ep_delegations
                (delegant_username, delegant_email, delegant_nom, delegant_identities,
                 delegataire_username, delegataire_email, delegataire_nom, droits, created_by)
             VALUES (?, ?, ?, CAST(? AS jsonb), ?, ?, ?, CAST(? AS jsonb), ?)`,
            [text(actor.username), text(actor.email), text(actor.displayName) || text(actor.username) || text(actor.email),
                JSON.stringify({ usernames: ident.usernames, emails: ident.emails }),
                person.username, person.email, person.nom, JSON.stringify(outDroits),
                actor.username || actor.email || '']
        );
        const row = await pgDb.get(
            `SELECT id FROM hub_entretiens.ep_delegations
              WHERE (LOWER(delegataire_username) = ? OR LOWER(delegataire_email) = ?)
                AND (LOWER(delegant_username) = ? OR LOWER(delegant_email) = ?)
              ORDER BY id DESC LIMIT 1`,
            [lower(person.username) || NONE, lower(person.email) || NONE, lower(actor.username) || NONE, lower(actor.email) || NONE]
        );
        id = row?.id;
    }
    await svc.logAudit({ actor, action: 'delegation_donnee', details: { delegataire: person.nom, droits: outDroits } });
    return { id, delegataire: person, droits: outDroits };
}

async function revoke(actor, id) {
    await ensureSchema();
    const row = await pgDb.get('SELECT * FROM hub_entretiens.ep_delegations WHERE id = ?', [Number(id)]);
    if (!row) throw fail(404, 'Délégation introuvable.');
    const mine = (!!lower(actor.username) && lower(row.delegant_username) === lower(actor.username))
        || (!!lower(actor.email) && lower(row.delegant_email) === lower(actor.email));
    if (!mine && !(await require('./entretiens.service').isEpAdmin(actor))) throw fail(403, 'Seul le délégant peut retirer cette délégation.');
    await pgDb.run('UPDATE hub_entretiens.ep_delegations SET revoked_at = NOW(), revoked_by = ? WHERE id = ? AND revoked_at IS NULL', [actor.username || actor.email || '', Number(id)]);
    await require('./entretiens.service').logAudit({ actor, action: 'delegation_retiree', details: { delegataire: row.delegataire_nom } });
}

/** Recherche d'agents à qui déléguer (comptes et agents de la base, avec identifiant AD ou e-mail). */
async function search(actor, q) {
    const term = lower(q);
    if (term.length < 2) return [];
    const like = `%${term}%`;
    const users = new Map();
    const rows = await pgDb.all(
        `SELECT nom_prenom, email, ad_username, service, matricule
           FROM hub_entretiens.base_agents
          WHERE (COALESCE(ad_username, '') <> '' OR COALESCE(email, '') <> '')
            AND (LOWER(nom_prenom) LIKE ? OR LOWER(email) LIKE ? OR LOWER(ad_username) LIKE ? OR LOWER(matricule) LIKE ?)
          ORDER BY nom_prenom LIMIT 20`, [like, like, like, like]
    ).catch(() => []);
    for (const r of rows) {
        const login = text(r.ad_username) || lower(r.email) || text(r.matricule);
        if (login) users.set(lower(login), { login, nom: r.nom_prenom, detail: [r.service, r.matricule].filter(Boolean).join(' · ') });
    }
    const hubs = await pgDb.all(
        'SELECT username, email, displayName AS "displayName" FROM hub.users WHERE username ILIKE ? OR displayName ILIKE ? OR email ILIKE ? LIMIT 20',
        [like, like, like]
    ).catch(() => []);
    for (const u of hubs) {
        if (users.size >= 30) break;
        const login = text(u.username) || lower(u.email);
        if (login && !users.has(lower(login))) users.set(lower(login), { login, nom: u.displayName || u.username, detail: u.email || '' });
    }
    users.delete(lower(actor.username));
    users.delete(lower(actor.email));
    return [...users.values()];
}

const ACTION_LABELS = {
    rdv_planifie: (n) => `a pris ou déplacé le rendez-vous de ${n}`,
    crep_saisi: (n) => `a saisi le compte rendu de ${n}`,
    crep_imprime: (n) => `a imprimé le compte rendu de ${n}`,
    crep_formulaire_telecharge: (n) => `a téléchargé le formulaire de compte rendu de ${n}`,
    crep_valide: (n) => `a validé le compte rendu de ${n}`,
    crep_envoye_agent: (n) => `a transmis le compte rendu de ${n} à l’agent`,
    crep_cloture: (n) => `a clôturé l’entretien de ${n}`,
    impression_crep: (n) => `a imprimé le compte rendu de ${n}`,
    impression_crep_vierge: (n) => `a imprimé le compte rendu vierge de ${n}`,
    crep_formulaire_importe: (n) => `a importé le formulaire de compte rendu de ${n}`,
    crep_analyse_lancee: (n) => `a téléversé le compte rendu numérisé de ${n}`,
    crep_manuscrit: (n) => `a téléversé le compte rendu manuscrit de ${n}`,
    crep_mode: (n) => `a choisi le mode de saisie du compte rendu de ${n}`,
    crep_transmis_drh: (n) => `a signalé l’envoi à la DRH du compte rendu de ${n}`,
    crep_transmis_drh_annule: (n) => `a annulé le signalement d’envoi à la DRH pour ${n}`,
};

/**
 * Activité récente de mes délégataires, en grosses mailles : une ligne par action et par entretien
 * (la plus récente), sans les détails de saisie.
 */
async function activity(actor, { limit = 60 } = {}) {
    await ensureSchema();
    const user = lower(actor?.username) || NONE;
    const mail = lower(actor?.email) || NONE;
    const delegs = await pgDb.all(
        `SELECT id, delegataire_nom FROM hub_entretiens.ep_delegations WHERE LOWER(delegant_username) = ? OR LOWER(delegant_email) = ?`,
        [user, mail]
    ).catch(() => []);
    if (!delegs.length) return [];
    const ids = delegs.map(d => Number(d.id));
    const marks = ids.map(() => '?').join(',');
    const rows = await pgDb.all(
        `SELECT id, created_at, actor_username, action, agent_nom, entretien_id, details
           FROM hub_entretiens.audit_logs
          WHERE (details -> 'delegation' ->> 'id') IN (${marks})
          ORDER BY id DESC LIMIT 500`,
        ids.map(String)
    );
    const seen = new Set();
    const out = [];
    const byId = new Map(delegs.map(d => [Number(d.id), d.delegataire_nom]));
    for (const r of rows || []) {
        const det = parseJson(r.details);
        const delegation = det.delegation || {};
        const key = `${r.action}|${r.entretien_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const who = byId.get(Number(delegation.id)) || r.actor_username || '';
        const label = ACTION_LABELS[r.action];
        out.push({
            id: r.id, at: r.created_at, auteur: who, action: r.action,
            entretien_id: r.entretien_id, agent: r.agent_nom,
            label: label ? label(r.agent_nom || 'l’agent') : `a effectué « ${r.action} »`,
        });
        if (out.length >= limit) break;
    }
    return out;
}

module.exports = {
    DROITS, DROITS_LABELS, ensureSchema, activeForDelegate, matchFor, delegantIdentitySets,
    myDelegations, create, revoke, search, activity, resolvePerson, identitiesOf, droitsOf,
};
