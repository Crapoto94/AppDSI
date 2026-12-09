/**
 * Prise en main à distance via Studio IRS, pilotée depuis le DSIHub.
 *
 * L'API externe de Studio IRS (clé X-API-Key) ne sait pas ouvrir de session : seule son API interne le fait,
 * pour un compte Studio IRS ayant la permission « remote-control » en écriture. Le DSIHub s'y connecte donc
 * avec un compte de service (hub.infra_apis, key = 'studio_irs_operateur' : identifiant dans header_name,
 * mot de passe dans api_key, URL vide = celle de la carte « Studio IRS »).
 *
 * Déroulé (dépôt dgaultier/StudioIRS, server/api/rest/remote_control_agent.go) :
 *   1. POST /api/auth/login                                  → jeton d'accès du compte de service
 *   2. POST /api/remote-control/hosts/{hostId}/agent-view    → ticket de visualisation (60 s, usage unique)
 *   3. WS   /ws/remote-control/agent-view?view=…             → images (JPEG / « IRV1 ») et messages JSON,
 *      relayé tel quel vers le navigateur par le websocket du DSIHub (voir attach()).
 * Le consentement de l'utilisateur du poste, le bandeau de prise en main et le journal restent assurés par
 * Studio IRS et son agent ; le nom de l'agent DSI qui a pris la main est porté dans le motif (« reason »).
 */
const axios = require('axios');
const https = require('https');
const crypto = require('crypto');
const WebSocket = require('ws');
const { pgDb, pool } = require('./database');
const studioIrs = require('./studio_irs');

const WS_PATH = '/api/tickets/auto-actions/remote-ws';
const agentInterne = new https.Agent({ rejectUnauthorized: false, keepAlive: true }); // certificat auto-signé (cf. studio_irs.js)
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function config() {
    const op = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs_operateur']);
    if (!op || op.enabled === false) throw Object.assign(new Error('Prise en main non configurée : renseigner « Studio IRS — compte de prise en main » dans Admin → API externes'), { status: 503 });
    const main = studioIrs.withEnv((await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs'])) || {});
    const base = String(op.base_url || main.base_url || '').replace(/\/+$/, '');
    if (!base || !op.header_name || !op.api_key) throw Object.assign(new Error('Compte de prise en main Studio IRS incomplet (URL, identifiant ou mot de passe manquant)'), { status: 503 });
    return { base, login: op.header_name, password: op.api_key };
}

// Jeton du compte de service, réutilisé jusqu'à 1 min avant son expiration (le login Studio IRS est limité à 10/min/IP).
let jeton = null; // { key, token, exp }

async function token(cfg, force = false) {
    const key = `${cfg.base}|${cfg.login}|${crypto.createHash('sha256').update(cfg.password).digest('hex')}`;
    if (!force && jeton && jeton.key === key && jeton.exp > Date.now() + 60_000) return jeton.token;
    const r = await axios.post(`${cfg.base}/api/auth/login`, { login: cfg.login, password: cfg.password }, {
        httpsAgent: agentInterne, timeout: 15000, maxRedirects: 0, validateStatus: () => true,
    }).catch((e) => { throw new Error(`Studio IRS injoignable (${e.code || e.message})`); });
    if (r.status === 401) throw new Error('Studio IRS refuse le compte de prise en main (identifiant ou mot de passe)');
    if (r.status === 403) throw new Error("Studio IRS refuse la connexion depuis l'adresse du DSIHub (liste blanche IP du compte)");
    if (r.status === 429) throw new Error('Trop de connexions à Studio IRS, réessayez dans une minute');
    if (r.data?.mfa_required) throw new Error('Le compte de prise en main a la double authentification activée : la désactiver pour ce compte de service');
    if (r.status !== 200 || !r.data?.access_token) throw new Error(`Connexion à Studio IRS impossible (HTTP ${r.status})`);
    jeton = { key, token: r.data.access_token, exp: Date.now() + (Number(r.data.expires_in) || 300) * 1000 };
    return jeton.token;
}

/** Appel de l'API interne avec le jeton du compte de service (nouvelle connexion si le jeton a expiré). */
async function call(cfg, method, path, data) {
    for (const force of [false, true]) {
        const r = await axios({
            method, url: cfg.base + path, data,
            headers: { Authorization: `Bearer ${await token(cfg, force)}` },
            httpsAgent: agentInterne, timeout: 15000, maxRedirects: 0, validateStatus: () => true,
        }).catch((e) => { throw new Error(`Studio IRS injoignable (${e.code || e.message})`); });
        if (r.status === 401 && !force) continue;
        return r;
    }
}

/** Test depuis Admin → API externes : connexion du compte et lecture de sa politique de prise en main. */
async function testConnection() {
    const cfg = await config();
    jeton = null;
    const r = await call(cfg, 'get', '/api/remote-control/policy');
    if (r.status === 403) throw new Error("Compte reconnu, mais sans la permission « Prise en main à distance » dans Studio IRS");
    if (r.status !== 200) throw new Error(`Studio IRS a répondu HTTP ${r.status}`);
    return r.data;
}

// ── Registre des prises en main (hub.remote_control_log, créé dans pg_db.js) ─────────────────────────────────
// Une ligne par demande : qui (agent DSIHub), quel poste, quand, motif, mode, réponse de l'utilisateur, durée.
// Statuts : demandee → en_attente (consentement demandé) → en_cours (image reçue) → terminee ;
// ou refusee / expiree (réponse de l'utilisateur), non_ouverte (ticket jamais utilisé), echec (erreur).
async function journal(sql, params) {
    try { return (await pool.query(sql, params)).rows[0] || null; } catch (e) { console.error('[PRISE EN MAIN] registre :', e.message); return null; }
}
const majRegistre = (id, champs) => {
    if (!id) return;
    const cles = Object.keys(champs);
    return journal(`UPDATE hub.remote_control_log SET ${cles.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${cles.length + 1}`, [...cles.map((k) => champs[k]), id]);
};

/** Dernières entrées du registre (filtre facultatif sur le poste ou l'agent). */
async function registre({ q = '', limit = 200 } = {}) {
    const n = Math.min(500, Math.max(1, parseInt(limit, 10) || 200));
    const f = String(q || '').trim().slice(0, 100);
    return (await pool.query(
        `SELECT id, started_at, displayed_at, ended_at, operator_username, operator_name, host_id, host_name, control, reason,
                studio_session_id, consent, status, error, client_ip,
                EXTRACT(EPOCH FROM (ended_at - COALESCE(displayed_at, started_at)))::int AS duree_s
           FROM hub.remote_control_log
          WHERE $1 = '' OR host_name ILIKE '%' || $1 || '%' OR operator_username ILIKE '%' || $1 || '%' OR operator_name ILIKE '%' || $1 || '%'
          ORDER BY started_at DESC LIMIT ${n}`, [f])).rows;
}

// Sessions préparées : id DSIHub → ticket Studio IRS, à ouvrir dans la minute.
const prepared = new Map();
const TTL = 55_000;

function purger() {
    for (const [k, v] of prepared) {
        if (v.created < Date.now() - TTL) { prepared.delete(k); majRegistre(v.logId, { status: 'non_ouverte', ended_at: new Date() }); }
    }
}

/**
 * Ouvre une session côté Studio IRS (ticket de visualisation) pour l'utilisateur DSIHub `user`, et l'inscrit au registre.
 * Renvoie l'identifiant à passer au websocket du DSIHub.
 */
async function startSession(user, hostId, { control = true, reason = '', hostName = '', clientIp = null } = {}) {
    if (!UUID.test(String(hostId))) throw Object.assign(new Error('Poste invalide'), { status: 400 });
    const qui = user.username || user.email || 'agent DSI';
    const nom = [user.prenom || user.first_name, user.nom || user.last_name].filter(Boolean).join(' ') || user.name || user.displayName || null;
    const motifSaisi = String(reason || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 400);
    const ligne = await journal(
        `INSERT INTO hub.remote_control_log (operator_username, operator_name, host_id, host_name, control, reason, status, client_ip)
         VALUES ($1, $2, $3, $4, $5, $6, 'demandee', $7) RETURNING id`,
        [qui, nom, hostId, String(hostName || '').slice(0, 200) || null, !!control, motifSaisi || null, clientIp]);
    const logId = ligne?.id || null;
    try {
        const cfg = await config();
        const motif = `DSIHub — ${qui}${motifSaisi ? ` : ${motifSaisi}` : ''}`;
        const r = await call(cfg, 'post', `/api/remote-control/hosts/${hostId}/agent-view`, { control: !!control, reason: motif });
        if (r.status === 403) throw Object.assign(new Error(r.data?.error || 'Le compte de prise en main n’a pas la permission « Prise en main à distance » en écriture dans Studio IRS'), { status: 403 });
        if (r.status === 404) throw Object.assign(new Error('Poste ou agent Studio IRS introuvable'), { status: 404 });
        if (r.status !== 201 || !r.data?.view) throw new Error(r.data?.error || `Studio IRS a répondu HTTP ${r.status}`);

        purger();
        const id = crypto.randomBytes(24).toString('hex');
        prepared.set(id, { view: r.data.view, sessionId: r.data.session_id, control: !!control, created: Date.now(), cfg, logId });
        majRegistre(logId, { studio_session_id: r.data.session_id });
        console.log(`[PRISE EN MAIN] ${qui} → ${hostName || hostId} (${control ? 'contrôle' : 'observation'}), session Studio IRS ${r.data.session_id}`);
        return { id, sessionId: r.data.session_id };
    } catch (e) {
        majRegistre(logId, { status: 'echec', error: String(e.message).slice(0, 500), ended_at: new Date() });
        throw e;
    }
}

function refuse(socket, code, text) {
    socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
}

/** Websocket navigateur ↔ DSIHub ↔ Studio IRS, ouvert avec l'id de session préparée par startSession(). */
function attach(httpServer) {
    const wss = new WebSocket.WebSocketServer({ noServer: true, perMessageDeflate: false });

    httpServer.on('upgrade', (req, socket, head) => {
        let url;
        try { url = new URL(req.url, 'http://localhost'); } catch { return; }
        if (url.pathname !== WS_PATH) return; // les autres websockets (Socket.IO, jeu) gèrent leurs upgrades
        // L'id de session (48 hex aléatoires) a été remis par une route réservée aux administrateurs : il sert de
        // ticket à usage unique, valable 55 s — le JWT DSIHub n'a donc pas à passer dans l'URL.
        const id = url.searchParams.get('session') || '';
        const s = prepared.get(id);
        if (!s || s.created < Date.now() - TTL) return refuse(socket, 403, 'Forbidden');
        prepared.delete(id);
        wss.handleUpgrade(req, socket, head, (client) => relay(client, s));
    });
}

async function relay(client, s) {
    // Suivi pour le registre : réponse de l'utilisateur, première image, fin.
    let consent = null, affiche = false, erreur = null, fini = false;
    const terminer = () => {
        if (fini) return;
        fini = true;
        const status = consent === 'denied' ? 'refusee' : consent === 'expired' ? 'expiree' : affiche ? 'terminee' : erreur ? 'echec' : 'interrompue';
        majRegistre(s.logId, { status, ended_at: new Date(), ...(erreur ? { error: String(erreur).slice(0, 500) } : {}) });
    };
    const fermer = (msg) => {
        if (msg) erreur = erreur || msg;
        if (msg && client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ type: 'error', message: msg }));
        try { client.close(); } catch { /* déjà fermé */ }
        terminer();
    };
    let amont;
    try {
        const wsUrl = s.cfg.base.replace(/^http/, 'ws') + `/ws/remote-control/agent-view?view=${encodeURIComponent(s.view)}`;
        // Le serveur accepte l'en-tête Authorization sur les websockets ; sans en-tête Origin, il n'applique pas le contrôle d'origine.
        amont = new WebSocket(wsUrl, { headers: { Authorization: `Bearer ${await token(s.cfg)}` }, rejectUnauthorized: false, perMessageDeflate: false });
    } catch (e) { return fermer(e.message); }

    const attente = []; // entrées envoyées avant l'ouverture du flux amont
    amont.on('open', () => { for (const m of attente.splice(0)) amont.send(m); });
    amont.on('message', (data, isBinary) => {
        if (isBinary) {
            if (!affiche) { affiche = true; majRegistre(s.logId, { status: 'en_cours', displayed_at: new Date() }); }
        } else {
            try {
                const m = JSON.parse(String(data));
                if (m.type === 'consent' && m.state) {
                    consent = m.state;
                    majRegistre(s.logId, m.state === 'pending' ? { status: 'en_attente', consent: 'pending' } : { consent: m.state });
                } else if (m.type === 'error') erreur = erreur || m.message;
            } catch { /* message non JSON : relayé tel quel */ }
        }
        if (client.readyState !== WebSocket.OPEN) return;
        // Navigateur en retard : on abandonne les images (le visualiseur redemande une image complète).
        if (isBinary && client.bufferedAmount > 8 * 1024 * 1024) return;
        client.send(data, { binary: isBinary });
    });
    amont.on('unexpected-response', (_req, res) => fermer(res.statusCode === 403 ? 'Session refusée ou expirée par Studio IRS, relancez la prise en main' : `Studio IRS a refusé la session (HTTP ${res.statusCode})`));
    amont.on('error', (e) => fermer(`Liaison avec Studio IRS interrompue (${e.code || e.message})`));
    amont.on('close', () => fermer());

    client.on('message', (data, isBinary) => {
        if (isBinary) return;
        const m = String(data);
        if (m.length > 2000) return;
        // Observation : seuls le choix d'écran et la demande d'image complète passent, jamais clavier ni souris.
        if (!s.control) {
            let type = '';
            try { type = JSON.parse(m).type; } catch { return; }
            if (type !== 'keyframe' && type !== 'monitor') return;
        }
        if (amont.readyState === WebSocket.OPEN) amont.send(m); else if (amont.readyState === WebSocket.CONNECTING && attente.length < 50) attente.push(m);
    });
    const couper = () => { try { amont.close(); } catch { /* déjà fermé */ } terminer(); };
    client.on('close', couper);
    client.on('error', couper);
}

// ── État des postes pour l'icône de prise en main (/parc, /tickets) ─────────────────────────────────────────
// Pour chaque nom de PC : connu de Studio IRS (agent installé) et en ligne ? Sinon, répond-il au ping ?
const { execFile } = require('child_process');
let parc = { at: 0, map: null, pending: null };
const cleNom = (n) => String(n || '').trim().toUpperCase().split('.')[0];

async function postesStudio() {
    if (parc.map && Date.now() - parc.at < 60_000) return parc.map;
    if (!parc.pending) {
        parc.pending = (async () => {
            const row = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']);
            if (!row || row.enabled === false) throw new Error('Studio IRS n’est pas activé');
            const map = new Map();
            for (const d of await studioIrs.listDesktops(row)) {
                for (const k of [cleNom(d.name), cleNom(d.fqdn)]) if (k && !map.has(k)) map.set(k, d);
            }
            parc = { at: Date.now(), map, pending: null };
            return map;
        })().catch((e) => { parc.pending = null; throw e; });
    }
    return parc.pending;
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
    let map = null, studioErreur = null;
    try { map = await postesStudio(); } catch (e) { studioErreur = e.message; }
    const out = {};
    await Promise.all(liste.map(async (nom) => {
        const d = map?.get(cleNom(nom));
        if (d) {
            out[nom] = { studio: true, online: d.status === 'online', hostId: d.id, name: d.name, os: d.os, lastSeenAt: d.lastSeenAt };
        } else {
            out[nom] = { studio: false, studioErreur, pingable: await ping(cleNom(nom)) };
        }
    }));
    return out;
}

module.exports = { attach, startSession, testConnection, registre, etatPostes, WS_PATH };
