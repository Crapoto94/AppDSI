/**
 * Prise en main à distance via Studio IRS, intégrée au DSIHub (« Prise en main IRS intégrée »).
 *
 * Le DSIHub utilise une clé API IRS dédiée, saisie dans le paramétrage du module tickets (onglet « ⚙️ Paramètres ») :
 * hub_tickets.module_config, clés `irs_remote_api_key` (jamais renvoyée au navigateur) et `irs_remote_url`
 * (adresse de la plateforme ; vide = URL de la carte « Studio IRS » d'Admin → API externes).
 * La clé est créée dans IRS › Administration › Clés API, rattachée au tenant des postes, avec les portées
 * `hosts:read` et `remotecontrol:write`.
 *
 * Déroulé (guide d'intégration IRS) :
 *   1. GET  /api/external/v1/hosts?q=<nom>                              → id du poste (Windows, en ligne)
 *   2. POST /api/external/v1/remote-control/hosts/{id}/session          → viewer_url (60 s, usage unique)
 *      corps { operator: <nom de l'agent connecté au DSIHub>, control }
 *   3. le navigateur de l'agent affiche https://<plateforme> + viewer_url dans un cadre (iframe) et suit son
 *      état par postMessage ; retirer le cadre termine la session.
 * Seul ce serveur parle à l'API avec la clé : le navigateur ne reçoit que le lien à usage unique.
 * Le consentement de l'utilisateur du poste, le bandeau et le journal restent assurés par IRS ; le DSIHub
 * conserve de son côté qui a demandé quelle session (hub.remote_control_log).
 */
const axios = require('axios');
const https = require('https');
const { pgDb, pool } = require('./database');
const studioIrs = require('./studio_irs');

const API = '/api/external/v1';
const agentInterne = new https.Agent({ rejectUnauthorized: false, keepAlive: true }); // certificat auto-signé (cf. studio_irs.js)
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const getCfgValue = async (key) => (await pgDb.get('SELECT value FROM hub_tickets.module_config WHERE key = $1', [key]))?.value || '';

/** URL de la carte « Studio IRS » (Admin → API externes), adresse par défaut de la plateforme. */
async function urlCarte() {
    const row = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']);
    return String(studioIrs.withEnv(row || {}).base_url || '').replace(/\/+$/, '');
}

/** Paramétrage lisible par le navigateur : jamais la clé, seulement sa présence et ses 4 derniers caractères. */
async function lireParametres() {
    const [url, key, defaut] = await Promise.all([getCfgValue('irs_remote_url'), getCfgValue('irs_remote_api_key'), urlCarte()]);
    return { url, defaultUrl: defaut, hasKey: !!key, keyHint: key ? `…${key.slice(-4)}` : '' };
}

/** Enregistre l'adresse et, si elle est fournie, la clé (`clearKey` l'efface). */
async function enregistrerParametres({ url, apiKey, clearKey } = {}) {
    const set = (k, v) => pgDb.run(
        `INSERT INTO hub_tickets.module_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2`, [k, v]);
    if (url !== undefined) {
        const u = String(url || '').trim().replace(/\/+$/, '');
        if (u && !/^https?:\/\/[^\s/]+$/i.test(u)) throw Object.assign(new Error('Adresse de la plateforme invalide : forme https://hôte[:port], sans chemin'), { status: 400 });
        await set('irs_remote_url', u);
    }
    if (clearKey) await set('irs_remote_api_key', '');
    else if (apiKey && String(apiKey).trim()) await set('irs_remote_api_key', String(apiKey).trim());
    return lireParametres();
}

async function config() {
    const [url, key] = await Promise.all([getCfgValue('irs_remote_url'), getCfgValue('irs_remote_api_key')]);
    const base = (url || await urlCarte()).replace(/\/+$/, '');
    if (!key) throw Object.assign(new Error('Prise en main non configurée : saisir la clé API IRS dans Tickets → Administration → ⚙️ Paramètres'), { status: 503 });
    if (!base) throw Object.assign(new Error('Adresse de la plateforme IRS non renseignée (Tickets → Administration → ⚙️ Paramètres)'), { status: 503 });
    return { base, key };
}

/** Appel de l'API externe IRS avec la clé de prise en main. Les redirections sont refusées (la clé ne part pas ailleurs). */
async function call(cfg, method, path, data) {
    return axios({
        method, url: cfg.base + API + path, data,
        headers: { 'X-API-Key': cfg.key, ...(data ? { 'Content-Type': 'application/json' } : {}) },
        httpsAgent: agentInterne, timeout: 15000, maxRedirects: 0, validateStatus: () => true,
    }).catch((e) => { throw Object.assign(new Error(`Plateforme IRS injoignable (${e.code || e.message})`), { status: 502 }); });
}

const MESSAGES = {
    401: 'Clé API IRS absente, inconnue, expirée ou révoquée : vérifier la clé dans le paramétrage des tickets',
    403: "Clé API IRS sans la portée « remotecontrol:write », ou non rattachée à un tenant : la faire corriger par l'administrateur IRS",
    404: 'Poste inconnu d’IRS, hors du tenant de la clé, ou sans agent',
    429: 'Trop de demandes envoyées à IRS : réessayez dans une minute',
};
const erreurIrs = (r) => Object.assign(new Error(MESSAGES[r.status] || r.data?.error || r.data?.message || `IRS a répondu HTTP ${r.status}`),
    { status: [400, 401, 403, 404, 429].includes(r.status) ? r.status : 502 });

/** Étape 1 : recherche de postes Windows par nom (ou FQDN, IP, dernier utilisateur, n° de série…). */
async function chercherPostes(q, limit = 20) {
    const cfg = await config();
    const r = await call(cfg, 'get', `/hosts?q=${encodeURIComponent(String(q || '').trim().slice(0, 100))}&limit=${Math.min(100, Math.max(1, limit))}`);
    if (r.status !== 200) throw erreurIrs(r);
    const liste = Array.isArray(r.data) ? r.data : (r.data?.items || r.data?.data || []);
    return liste
        .filter((h) => !h.os_family || String(h.os_family).toLowerCase() === 'windows')
        .map((h) => ({
            id: h.id,
            name: h.display_name || h.hostname,
            fqdn: h.fqdn || h.hostname,
            os: [h.os_name, h.os_version].filter(Boolean).join(' ') || h.os_family || '',
            status: h.status,
            lastSeenAt: h.last_seen_at || null,
        }));
}

/** Test depuis le paramétrage : la clé lit-elle les hôtes, et a-t-elle la portée de prise en main ? */
async function testConnection() {
    const cfg = await config();
    const r = await call(cfg, 'get', '/hosts?limit=1');
    if (r.status !== 200) throw erreurIrs(r);
    const total = Number(r.headers?.['x-total-count']);
    // Session demandée sur un poste qui n'existe pas : 404 = portée présente, 403 = portée absente. Rien n'est ouvert.
    const s = await call(cfg, 'post', '/remote-control/hosts/00000000-0000-0000-0000-000000000000/session', { operator: 'Test DSIHub', control: false });
    if (s.status === 401 || s.status === 403) throw erreurIrs(s);
    return {
        hosts: Number.isFinite(total) ? total : null,
        message: `Connexion OK — la clé lit les postes${Number.isFinite(total) ? ` (${total} visibles)` : ''} et peut demander une prise en main.`,
    };
}

// ── Registre des prises en main (hub.remote_control_log, créé dans pg_db.js) ─────────────────────────────────
// Une ligne par demande : qui (agent DSIHub), quel poste, quand, motif, mode, réponse de l'utilisateur, durée.
// Statuts : demandee → en_attente (consentement demandé) → en_cours (image reçue) → terminee ;
// ou refusee / expiree (réponse de l'utilisateur), interrompue (cadre fermé avant l'image), echec (erreur).
async function journal(sql, params) {
    try { return (await pool.query(sql, params)).rows[0] || null; } catch (e) { console.error('[PRISE EN MAIN] registre :', e.message); return null; }
}
const majRegistre = (id, champs) => {
    if (!id) return null;
    const cles = Object.keys(champs);
    return journal(`UPDATE hub.remote_control_log SET ${cles.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${cles.length + 1}`, [...cles.map((k) => champs[k]), id]);
};

/** Dernières entrées du registre (filtre facultatif sur le poste ou l'agent). */
async function registre({ q = '', limit = 200 } = {}) {
    const n = Math.min(500, Math.max(1, parseInt(limit, 10) || 200));
    const f = String(q || '').trim().slice(0, 100);
    return (await pool.query(
        `SELECT id, started_at, displayed_at, ended_at, operator_username, operator_name, host_id, host_name, control, reason,
                studio_session_id, consent, status, error, client_ip, ticket_id,
                EXTRACT(EPOCH FROM (ended_at - COALESCE(displayed_at, started_at)))::int AS duree_s
           FROM hub.remote_control_log
          WHERE $1 = '' OR host_name ILIKE '%' || $1 || '%' OR operator_username ILIKE '%' || $1 || '%' OR operator_name ILIKE '%' || $1 || '%'
          ORDER BY started_at DESC LIMIT ${n}`, [f])).rows;
}

/** Agent connecté au DSIHub : nom transmis à IRS (« operator », 2 à 80 caractères, affiché sur le poste) et e-mail. */
async function agent(user) {
    const login = String(user.username || '').trim();
    let row = null;
    if (login) row = await pgDb.get('SELECT displayname, email FROM hub.users WHERE LOWER(username) = LOWER($1)', [login]).catch(() => null);
    let nom = String(row?.displayname || '').trim();
    nom = (nom || [user.prenom || user.first_name, user.nom || user.last_name].filter(Boolean).join(' ') || user.name || user.displayName || login || user.email || 'Agent DSI')
        .replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (nom.length < 2) nom = `Agent ${nom}`.trim();
    return { nom: nom.slice(0, 80), email: row?.email || user.email || '' };
}

/**
 * Étape 2 : ouvre la session côté IRS au nom de l'agent connecté et l'inscrit au registre.
 * `ticketId` (facultatif) : ticket depuis lequel la prise en main est lancée ; un commentaire interne y est posté
 * à la fin de la session, avec sa durée.
 * Renvoie l'URL complète de la visionneuse (à placer dans un cadre dans les 60 s) et l'origine à vérifier.
 */
async function startSession(user, hostId, { control = true, reason = '', hostName = '', clientIp = null, ticketId = null } = {}) {
    if (!UUID.test(String(hostId))) throw Object.assign(new Error('Poste invalide'), { status: 400 });
    const qui = user.username || user.email || 'agent DSI';
    const { nom: operator, email } = await agent(user);
    const motif = String(reason || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 400);
    let ticket = parseInt(ticketId, 10) || null;
    if (ticket && !(await pgDb.get('SELECT glpi_id FROM hub_tickets.tickets WHERE glpi_id = $1', [ticket]).catch(() => null))) ticket = null;
    const ligne = await journal(
        `INSERT INTO hub.remote_control_log (operator_username, operator_name, operator_email, host_id, host_name, control, reason, status, client_ip, ticket_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'demandee', $8, $9) RETURNING id`,
        [qui, operator, email || null, hostId, String(hostName || '').slice(0, 200) || null, !!control, motif || null, clientIp, ticket]);
    const logId = ligne?.id || null;
    try {
        const cfg = await config();
        const r = await call(cfg, 'post', `/remote-control/hosts/${hostId}/session`, { operator, control: !!control });
        if (r.status !== 201 || !r.data?.viewer_url) throw erreurIrs(r);
        const viewer = String(r.data.viewer_url);
        if (!viewer.startsWith('/')) throw new Error('Lien de visionneuse inattendu renvoyé par IRS');
        majRegistre(logId, { studio_session_id: r.data.session_id || null });
        console.log(`[PRISE EN MAIN] ${qui} (${operator}) → ${hostName || hostId} (${control ? 'contrôle' : 'observation'})${ticket ? `, ticket ${ticket}` : ''}, session IRS ${r.data.session_id}`);
        return { logId, sessionId: r.data.session_id || null, viewerUrl: cfg.base + viewer, origin: new URL(cfg.base).origin, expiresIn: r.data.expires_in || 60 };
    } catch (e) {
        majRegistre(logId, { status: 'echec', error: String(e.message).slice(0, 500), ended_at: new Date() });
        throw e;
    }
}

const dureeTexte = (s) => {
    const n = Math.max(0, Math.round(s));
    if (n < 60) return `${n} s`;
    const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), sec = n % 60;
    return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min ${String(sec).padStart(2, '0')} s`;
};
const echapper = (t) => String(t || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Commentaire interne posté dans le ticket à la fin d'une prise en main (durée, mode, réponse de l'utilisateur). */
async function commenterTicket(row) {
    if (!row?.ticket_id || row.comment_id) return;
    const poste = echapper(row.host_name || row.host_id);
    const mode = row.control ? 'contrôle' : 'observation';
    let texte;
    if (row.status === 'terminee') {
        const duree = (new Date(row.ended_at) - new Date(row.displayed_at || row.started_at)) / 1000;
        texte = `🖥️ <b>Prise en main à distance</b> du poste <b>${poste}</b> (${mode}) — durée : <b>${dureeTexte(duree)}</b>`
            + ` (de ${new Date(row.displayed_at || row.started_at).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })}`
            + ` à ${new Date(row.ended_at).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })}).`;
    } else if (row.status === 'refusee') {
        texte = `🖥️ <b>Prise en main à distance</b> du poste <b>${poste}</b> refusée par l'utilisateur du poste.`;
    } else if (row.status === 'expiree') {
        texte = `🖥️ <b>Prise en main à distance</b> du poste <b>${poste}</b> : l'utilisateur n'a pas répondu à la demande.`;
    } else return; // non ouverte, interrompue avant l'image, échec : rien à tracer dans le ticket
    if (row.reason) texte += `<br>Motif : ${echapper(row.reason)}`;
    try {
        const commentRepo = require('../modules/tickets/repositories/comment.repository');
        const c = await commentRepo.create(row.ticket_id, { content: `<p>${texte}</p>`, is_private: true },
            { displayName: row.operator_name, username: row.operator_username, email: row.operator_email || '' });
        if (c?.id) await majRegistre(row.id, { comment_id: c.id });
    } catch (e) { console.error('[PRISE EN MAIN] commentaire du ticket :', e.message); }
}

/**
 * Étape 3 (suivi) : le navigateur de l'agent remonte l'état reçu de la visionneuse pour tenir le registre.
 * Seul l'agent qui a ouvert la session peut mettre à jour sa ligne, et une ligne close ne bouge plus.
 * À la clôture, un commentaire est posté dans le ticket lié (une seule fois).
 */
async function suivreSession(user, logId, { status, consent, error } = {}) {
    const id = parseInt(logId, 10);
    if (!id) throw Object.assign(new Error('Session inconnue'), { status: 404 });
    const row = await journal('SELECT id, operator_username, status, displayed_at, ended_at FROM hub.remote_control_log WHERE id = $1', [id]);
    if (!row || String(row.operator_username).toLowerCase() !== String(user.username || user.email || '').toLowerCase()) {
        throw Object.assign(new Error('Session inconnue'), { status: 404 });
    }
    if (row.ended_at) return { ok: true };
    const c = ['pending', 'granted', 'denied', 'expired', 'not_required'].includes(consent) ? consent : null;
    const champs = {};
    if (c) champs.consent = c;
    if (c === 'pending' && row.status === 'demandee') champs.status = 'en_attente';
    if (status === 'live' && !row.displayed_at) Object.assign(champs, { status: 'en_cours', displayed_at: new Date() });
    let fin = null;
    if (c === 'denied' || c === 'expired') fin = c === 'denied' ? 'refusee' : 'expiree';
    else if (status === 'error') fin = 'echec';
    else if (status === 'closed') fin = row.displayed_at || champs.displayed_at ? 'terminee' : 'interrompue';
    if (!fin) {
        if (Object.keys(champs).length) await majRegistre(id, champs);
        return { ok: true };
    }
    // Clôture atomique : un seul appel la fait (fermeture de fenêtre et message « closed » peuvent arriver ensemble).
    if (fin === 'echec') champs.error = String(error || 'Erreur de la visionneuse IRS').slice(0, 500);
    Object.assign(champs, { status: fin, ended_at: new Date() });
    const cles = Object.keys(champs);
    const close = await journal(
        `UPDATE hub.remote_control_log SET ${cles.map((k, i) => `${k} = $${i + 1}`).join(', ')}
          WHERE id = $${cles.length + 1} AND ended_at IS NULL RETURNING *`,
        [...cles.map((k) => champs[k]), id]);
    if (close) await commenterTicket(close);
    return { ok: true };
}

// ── État des postes pour l'icône de prise en main (/parc, /tickets) ─────────────────────────────────────────
// Pour chaque nom de PC : connu d'IRS (agent installé, dans le tenant de la clé) et en ligne ? Sinon, répond-il au ping ?
const { execFile } = require('child_process');
const cleNom = (n) => String(n || '').trim().toUpperCase().split('.')[0];
const recherches = new Map(); // nom → { at, poste|null }

// Sans clé de prise en main, l'état des postes vient de la carte « Studio IRS » (Admin → API externes) : l'icône
// reste juste, et le clic explique qu'il faut saisir la clé dans le paramétrage des tickets.
let carte = { at: 0, map: null, pending: null };
async function postesCarte() {
    if (carte.map && Date.now() - carte.at < 60_000) return carte.map;
    if (!carte.pending) {
        carte.pending = (async () => {
            const row = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']);
            if (!row || row.enabled === false) throw new Error('Studio IRS n’est pas activé');
            const map = new Map();
            for (const d of await studioIrs.listDesktops(row)) {
                for (const k of [cleNom(d.name), cleNom(d.fqdn)]) if (k && !map.has(k)) map.set(k, d);
            }
            carte = { at: Date.now(), map, pending: null };
            return map;
        })().catch((e) => { carte.pending = null; throw e; });
    }
    return carte.pending;
}

async function posteIrs(nom) {
    const k = cleNom(nom);
    if (!(await getCfgValue('irs_remote_api_key'))) return (await postesCarte()).get(k) || null;
    const c = recherches.get(k);
    if (c && Date.now() - c.at < 60_000) return c.poste;
    const liste = await chercherPostes(k, 20);
    const poste = liste.find((h) => cleNom(h.name) === k || cleNom(h.fqdn) === k) || null;
    recherches.set(k, { at: Date.now(), poste });
    if (recherches.size > 5000) recherches.clear();
    return poste;
}

// Ping ICMP (commande système, sans shell). Résultat mis en cache 2 min. null = ping impossible (commande absente).
const pings = new Map();
const NOM_PC = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}(\.[A-Za-z0-9-]{1,63})*$/;
function pingUne(host) {
    const win = process.platform === 'win32';
    const args = win ? ['-n', '1', '-w', '1500', host] : ['-c', '1', '-W', '2', host];
    return new Promise((resolve) => {
        execFile('ping', args, { timeout: 4000, windowsHide: true }, (err, stdout) => {
            if (err && err.code === 'ENOENT') return resolve(null);
            // Windows renvoie 0 même pour « Impossible de joindre l'hôte » : on exige un TTL dans la réponse.
            resolve(/ttl[=:]/i.test(String(stdout || '')));
        });
    });
}
async function ping(nom) {
    if (!NOM_PC.test(nom)) return false;
    const c = pings.get(nom);
    if (c && Date.now() - c.at < 120_000) return c.ok;
    let ok = await pingUne(nom);
    if (ok === false && !nom.includes('.')) ok = await pingUne(`${nom}.ivry.local`); // conteneur sans suffixe DNS
    pings.set(nom, { at: Date.now(), ok });
    if (pings.size > 5000) pings.clear();
    return ok;
}

/** État de prise en main pour une liste de noms de PC (50 max). */
async function etatPostes(noms) {
    const liste = [...new Set((Array.isArray(noms) ? noms : []).map((n) => String(n || '').trim()).filter(Boolean))].slice(0, 50);
    const out = {};
    await Promise.all(liste.map(async (nom) => {
        let d = null, studioErreur = null;
        try { d = await posteIrs(nom); } catch (e) { studioErreur = e.message; }
        if (d) out[nom] = { studio: true, online: d.status === 'online', hostId: d.id, name: d.name, os: d.os, lastSeenAt: d.lastSeenAt };
        else out[nom] = { studio: false, studioErreur, pingable: await ping(cleNom(nom)) };
    }));
    return out;
}

module.exports = { startSession, suivreSession, chercherPostes, testConnection, lireParametres, enregistrerParametres, registre, etatPostes };
