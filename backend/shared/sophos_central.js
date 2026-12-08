/**
 * Sophos Central — quarantaine e-mail (relais SMTP Sophos en SaaS).
 *
 * Config : hub.infra_apis WHERE key='sophos_central' (Admin → API externes) :
 *   base_url    = https://api.central.sophos.com (API globale : whoami)
 *   header_name = Client ID, api_key = Client secret (identifiants d'API Sophos Central, rôle « Service Principal »
 *                 avec accès à Email Security).
 *
 * API (developer.sophos.com, « Email v1 ») :
 *   jeton  : POST https://id.sophos.com/api/v2/oauth2/token (client_credentials, scope=token)
 *   tenant : GET {base}/whoami/v1 → id (en-tête X-Tenant-ID) et apiHosts.dataRegion
 *   POST {dataRegion}/email/v1/quarantine/messages/search | release (50 max) | delete (50 max)
 * Le secret n'est jamais journalisé ni renvoyé au navigateur ; les messages ne sont pas stockés.
 */
const axios = require('axios');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { pgDb } = require('./database');

const TOKEN_URL = 'https://id.sophos.com/api/v2/oauth2/token';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Motifs de quarantaine (enum « reason » de l'API) → libellés affichés.
const REASONS = {
    spam: 'Spam', suspectedSpam: 'Spam probable', bulk: 'Envoi en masse', malware: 'Logiciel malveillant',
    maliciousUrl: 'Lien malveillant', impersonation: 'Usurpation', dataControl: 'Contrôle des données',
    dkim: 'DKIM', dmarc: 'DMARC', spf: 'SPF', headerAnomaly: "Anomalie d'en-tête", domainAnomaly: 'Anomalie de domaine',
    imageAnalysis: "Analyse d'image", intelixMalicious: 'Intelix : malveillant', intelixSuspicious: 'Intelix : suspect',
    intelixUnscannable: 'Intelix : non analysable', unscannable: 'Non analysable', 's/mime': 'S/MIME',
    countrySpam: 'Spam (pays)', languageSpam: 'Spam (langue)', batvSpam: 'Spam (BATV)', nrdSpam: 'Domaine récent',
};

function proxyOptions() {
    const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy || null;
    return proxyUrl ? { httpsAgent: new HttpsProxyAgent(proxyUrl), proxy: false } : {};
}

function httpError(e, quoi) {
    const st = e.response?.status;
    const detail = e.response?.data?.message || e.response?.data?.error || e.code || e.message;
    if (st === 401) return Object.assign(new Error(`Sophos Central refuse les identifiants d'API (${quoi})`), { status: 502 });
    if (st === 403) return Object.assign(new Error(`Les identifiants d'API Sophos n'ont pas accès à la quarantaine e-mail (${quoi})`), { status: 502 });
    return Object.assign(new Error(`Sophos Central : ${quoi} impossible (${st ? `HTTP ${st} — ` : ''}${detail})`), { status: 502 });
}

async function config() {
    const row = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['sophos_central']);
    if (!row || row.enabled === false) throw Object.assign(new Error('Sophos Central n’est pas activé (Admin → API externes → « Sophos Central — quarantaine e-mail »)'), { status: 503 });
    if (!row.header_name || !row.api_key) throw Object.assign(new Error('Identifiants d’API Sophos Central non renseignés (Client ID / Client secret)'), { status: 503 });
    return { base: String(row.base_url || 'https://api.central.sophos.com').replace(/\/+$/, ''), clientId: row.header_name, secret: row.api_key };
}

// Jeton + tenant mis en cache jusqu'à 2 min avant expiration du jeton (1 h chez Sophos).
let session = null; // { clientId, token, exp, tenantId, region }

async function connect(cfg, force = false) {
    if (!force && session && session.clientId === cfg.clientId && session.exp > Date.now() + 120_000) return session;
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: cfg.clientId, client_secret: cfg.secret, scope: 'token' });
    const t = await axios.post(TOKEN_URL, body.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000, ...proxyOptions(),
    }).catch((e) => { throw httpError(e, 'authentification'); });
    const token = t.data?.access_token;
    if (!token) throw new Error('Sophos Central n’a pas délivré de jeton');
    const w = await axios.get(`${cfg.base}/whoami/v1`, { headers: { Authorization: `Bearer ${token}` }, timeout: 15000, ...proxyOptions() })
        .catch((e) => { throw httpError(e, 'identification du tenant'); });
    if (w.data?.idType && w.data.idType !== 'tenant') throw new Error(`Les identifiants d'API sont de niveau « ${w.data.idType} » : utiliser des identifiants créés au niveau du tenant`);
    const region = String(w.data?.apiHosts?.dataRegion || '').replace(/\/+$/, '');
    if (!w.data?.id || !region) throw new Error('Réponse whoami inattendue de Sophos Central');
    session = { clientId: cfg.clientId, token, exp: Date.now() + (Number(t.data.expires_in) || 3600) * 1000, tenantId: w.data.id, region };
    return session;
}

async function post(path, data, quoi) {
    const cfg = await config();
    for (const force of [false, true]) {
        const s = await connect(cfg, force);
        try {
            const r = await axios.post(`${s.region}/email/v1${path}`, data, {
                headers: { Authorization: `Bearer ${s.token}`, 'X-Tenant-ID': s.tenantId, 'Content-Type': 'application/json' },
                timeout: 30000, ...proxyOptions(),
            });
            return r.data;
        } catch (e) {
            if (e.response?.status === 401 && !force) continue; // jeton révoqué : nouvelle authentification
            throw httpError(e, quoi);
        }
    }
}

const adresse = (a) => {
    if (!a) return '';
    if (typeof a === 'string') return a;
    const mail = a.localAddress && a.domainAddress ? `${a.localAddress}@${a.domainAddress}` : (a.address || '');
    return a.name ? `${a.name} <${mail}>` : mail;
};
const mailSeul = (a) => (typeof a === 'string' ? a : a?.localAddress && a?.domainAddress ? `${a.localAddress}@${a.domainAddress}` : a?.address || '');
const clean = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);

/**
 * Recherche dans la quarantaine. Paramètres : recipient, sender, subject (contient), days (1–30, défaut 7),
 * reason (un motif de REASONS), page (clé de page renvoyée par la recherche précédente).
 */
async function searchQuarantine(q = {}) {
    const days = Math.min(30, Math.max(1, parseInt(q.days, 10) || 7));
    const end = new Date();
    const begin = new Date(end.getTime() - days * 86400_000);
    const filter = {};
    if (clean(q.recipient)) filter.toContains = clean(q.recipient);
    if (clean(q.sender)) filter.fromContains = clean(q.sender);
    if (clean(q.subject)) filter.subjectContains = clean(q.subject);
    if (REASONS[q.reason]) filter.reason = [q.reason];
    const body = { beginDate: begin.toISOString(), endDate: end.toISOString(), pageSize: 100, sort: ['-quarantinedAt'], filter };
    if (q.page) body.pageFromKey = clean(q.page, 500);
    let data;
    try {
        data = await post('/quarantine/messages/search', body, 'recherche dans la quarantaine');
    } catch (e) {
        // Tri non accepté par l'API : relancer sans tri plutôt que d'échouer.
        if (!/HTTP 400/.test(e.message)) throw e;
        delete body.sort;
        data = await post('/quarantine/messages/search', body, 'recherche dans la quarantaine');
    }
    const items = (data?.items || []).map((m) => ({
        id: m.id,
        forRecipient: mailSeul(m.forRecipient),
        from: adresse(m.from) || adresse(m.envelopeSender),
        to: (m.to || []).map(adresse).join(', ') || (m.envelopeRecipients || []).map(adresse).join(', '),
        subject: m.subject || '',
        direction: m.direction,
        reason: m.reason,
        reasonLabel: REASONS[m.reason] || m.reason,
        reasonDetail: m.reasonDetail || '',
        quarantinedAt: m.quarantinedAt || m.receivedAt || null,
        sizeInBytes: Number(m.sizeInBytes) || null,
        attachments: (m.attachments?.items || []).map((a) => a.name).filter(Boolean),
        clientIp: m.clientIp || null,
    })).sort((a, b) => String(b.quarantinedAt || '').localeCompare(String(a.quarantinedAt || '')));
    return { items, nextPage: data?.pages?.nextKey ?? null, total: data?.pages?.total ?? null, reasons: REASONS };
}

/** Éléments à traiter : [{ id, forRecipient }] → format items de l'API (50 max). */
function itemsOf(list) {
    const items = (Array.isArray(list) ? list : []).filter((x) => UUID.test(String(x?.id))).slice(0, 50)
        .map((x) => (x.forRecipient ? { id: x.id, forRecipients: [clean(x.forRecipient, 320)] } : { id: x.id }));
    if (!items.length) throw Object.assign(new Error('Aucun message sélectionné'), { status: 400 });
    return items;
}

/** Délivre les messages au(x) destinataire(s) ; allowSender ajoute l'expéditeur aux expéditeurs autorisés. */
async function releaseMessages(user, { items, allowSender = false }) {
    const body = { items: itemsOf(items), allowSender: !!allowSender };
    const data = await post('/quarantine/messages/release', body, 'délivrance');
    console.log(`[SOPHOS] ${user?.username || '?'} délivre ${body.items.length} message(s) de la quarantaine${allowSender ? ' (expéditeur autorisé)' : ''}`);
    return { released: data?.items || [], errors: data?.errors || [] };
}

/** Supprime les messages de la quarantaine ; blockSender bloque l'expéditeur. */
async function deleteMessages(user, { items, blockSender = false }) {
    const body = { items: itemsOf(items), blockSender: !!blockSender };
    const data = await post('/quarantine/messages/delete', body, 'suppression');
    console.log(`[SOPHOS] ${user?.username || '?'} supprime ${body.items.length} message(s) de la quarantaine${blockSender ? ' (expéditeur bloqué)' : ''}`);
    return { deleted: data?.items || [], errors: data?.errors || [] };
}

/** Test depuis Admin → API externes : authentification + recherche des dernières 24 h. */
async function testConnection() {
    session = null;
    const r = await searchQuarantine({ days: 1 });
    return { count: r.items.length, region: session?.region, sample: r.items.slice(0, 3).map((m) => ({ reason: m.reasonLabel, quarantinedAt: m.quarantinedAt })) };
}

module.exports = { searchQuarantine, releaseMessages, deleteMessages, testConnection, REASONS };
