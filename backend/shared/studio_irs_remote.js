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
const { pgDb } = require('./database');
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

// Sessions préparées : id DSIHub → ticket Studio IRS, à ouvrir dans la minute par le même utilisateur.
const prepared = new Map();

/**
 * Ouvre une session côté Studio IRS (ticket de visualisation) pour l'utilisateur DSIHub `user`.
 * Renvoie l'identifiant à passer au websocket du DSIHub.
 */
async function startSession(user, hostId, { control = true, reason = '' } = {}) {
    if (!UUID.test(String(hostId))) throw Object.assign(new Error('Poste invalide'), { status: 400 });
    const cfg = await config();
    const qui = user.username || user.email || 'agent DSI';
    const motif = `DSIHub — ${qui}${reason ? ` : ${String(reason).slice(0, 400)}` : ''}`;
    const r = await call(cfg, 'post', `/api/remote-control/hosts/${hostId}/agent-view`, { control: !!control, reason: motif });
    if (r.status === 403) throw Object.assign(new Error(r.data?.error || 'Le compte de prise en main n’a pas la permission « Prise en main à distance » en écriture dans Studio IRS'), { status: 403 });
    if (r.status === 404) throw Object.assign(new Error('Poste ou agent Studio IRS introuvable'), { status: 404 });
    if (r.status !== 201 || !r.data?.view) throw new Error(r.data?.error || `Studio IRS a répondu HTTP ${r.status}`);

    for (const [k, v] of prepared) if (v.created < Date.now() - 55_000) prepared.delete(k);
    const id = crypto.randomBytes(24).toString('hex');
    prepared.set(id, { view: r.data.view, sessionId: r.data.session_id, username: String(user.username || ''), control: !!control, created: Date.now(), cfg });
    console.log(`[PRISE EN MAIN] ${qui} → poste ${hostId} (${control ? 'contrôle' : 'observation'}), session Studio IRS ${r.data.session_id}`);
    return { id, sessionId: r.data.session_id };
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
        // L'id de session (48 hex aléatoires) a été remis par une route authentifiée (JWT + accès tickets) : il sert de
        // ticket à usage unique, valable 55 s — le JWT DSIHub n'a donc pas à passer dans l'URL.
        const s = prepared.get(url.searchParams.get('session') || '');
        if (!s || s.created < Date.now() - 55_000) return refuse(socket, 403, 'Forbidden');
        prepared.delete(url.searchParams.get('session'));
        wss.handleUpgrade(req, socket, head, (client) => relay(client, s));
    });
}

async function relay(client, s) {
    const fermer = (msg) => {
        if (msg && client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ type: 'error', message: msg }));
        try { client.close(); } catch { /* déjà fermé */ }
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
    client.on('close', () => { try { amont.close(); } catch { /* déjà fermé */ } });
    client.on('error', () => { try { amont.close(); } catch { /* déjà fermé */ } });
}

module.exports = { attach, startSession, testConnection, WS_PATH };
