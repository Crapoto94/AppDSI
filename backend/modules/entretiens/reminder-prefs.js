/**
 * Préférences « Me rappeler » : chaque personne choisit, par type de rappel, si elle reçoit les mails de relance.
 * Sans choix de sa part, le rappel est activé. La préférence est rattachée au destinataire du mail : adresse e-mail, ou
 * identifiant de connexion (certains évaluateurs sont enregistrés ainsi à la place de leur adresse).
 */
const { pgDb } = require('../../shared/database');

const KINDS = ['prep_agent', 'valid_agent', 'eval_digest'];
const norm = (v) => String(v || '').trim().toLowerCase();

/**
 * Adresses et identifiant de la personne elle-même. Volontairement sans les délégations (secrétaire de direction) :
 * couper ses rappels ne doit pas couper ceux de la personne dont on a les droits.
 */
async function ownRecipients(actor) {
    const emails = new Set();
    const add = (e) => { if (norm(e).includes('@')) emails.add(norm(e)); };
    add(actor.email);
    const username = norm(actor.username);
    if (username) {
        for (const sql of [
            'SELECT email FROM hub.users WHERE LOWER(username) = ?',
            'SELECT email FROM hub_calendrier.agents_dsi WHERE LOWER(username) = ?',
            'SELECT email FROM hub_entretiens.base_agents WHERE LOWER(ad_username) = ?',
        ]) {
            try { for (const r of await pgDb.all(sql, [username]) || []) add(r.email); } catch (e) { /* source indisponible */ }
        }
    }
    if (username) emails.add(username);
    return [...emails];
}

/** { kind: activé } pour la personne. */
async function getPrefs(actor) {
    const prefs = Object.fromEntries(KINDS.map(k => [k, true]));
    const emails = await ownRecipients(actor);
    if (!emails.length) return { prefs, hasEmail: false };
    const rows = await pgDb.all(
        `SELECT kind FROM hub_entretiens.reminder_optouts WHERE email IN (${emails.map(() => '?').join(',')})`, emails);
    for (const r of rows || []) if (r.kind in prefs) prefs[r.kind] = false;
    return { prefs, hasEmail: true };
}

/** Seuls les refus sont enregistrés. */
async function setPref(actor, kind, enabled) {
    if (!KINDS.includes(kind)) throw Object.assign(new Error('Type de rappel inconnu.'), { status: 400 });
    const emails = await ownRecipients(actor);
    if (!emails.length) throw Object.assign(new Error('Aucune adresse e-mail connue pour votre compte.'), { status: 409 });
    for (const email of emails) {
        if (enabled) await pgDb.run('DELETE FROM hub_entretiens.reminder_optouts WHERE email = ? AND kind = ?', [email, kind]);
        else await pgDb.run('INSERT INTO hub_entretiens.reminder_optouts (email, kind) VALUES (?, ?) ON CONFLICT (email, kind) DO NOTHING', [email, kind]);
    }
    return getPrefs(actor);
}

/** Ensemble « kind|email » des rappels refusés (tâche de relance). */
async function optedOut() {
    const rows = await pgDb.all('SELECT email, kind FROM hub_entretiens.reminder_optouts');
    return new Set((rows || []).map(r => `${r.kind}|${norm(r.email)}`));
}

module.exports = { KINDS, getPrefs, setPref, optedOut };
