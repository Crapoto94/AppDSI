/**
 * Sophos Central — quarantaine e-mail (relais SMTP Sophos en SaaS), via l'APM.
 *
 * Le DSIHub n'appelle jamais Sophos directement : l'APM (dépôt C:\dev\APM, routes/sophos.js) détient les
 * identifiants Sophos Central et relaie l'API Email v1 telle quelle sous /api/v1/sophos/email/<chemin Sophos>,
 * avec une clé API APM (en-tête X-API-KEY) portant les permissions sophos_read (recherche) et
 * sophos_quarantine (délivrer, supprimer).
 *
 * Config : hub.infra_apis WHERE key='sophos_central' (Admin → API externes) :
 *   base_url = URL de l'APM (vide = celle de la carte « API IA Ville (APM) »)
 *   endpoint = /api/v1/sophos/email
 *   api_key  = clé APM dédiée (vide = clé de la carte APM, qui doit alors avoir les permissions sophos_*)
 * Le DSIHub ne stocke pas les messages ; les actions sont tracées dans la console du backend.
 * Haute disponibilité : appels par shared/apm_ha.js (bascule sur le secours de l'APM si le principal est injoignable ;
 * une action déjà reçue par le principal n'est jamais rejouée).
 */
const { pgDb } = require('./database');
const { apmFetch } = require('./apm_ha');

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Motifs de quarantaine (enum « reason » de l'API Sophos) → libellés affichés.
const REASONS = {
    spam: 'Spam', suspectedSpam: 'Spam probable', bulk: 'Envoi en masse', malware: 'Logiciel malveillant',
    maliciousUrl: 'Lien malveillant', impersonation: 'Usurpation', dataControl: 'Contrôle des données',
    dkim: 'DKIM', dmarc: 'DMARC', spf: 'SPF', headerAnomaly: "Anomalie d'en-tête", domainAnomaly: 'Anomalie de domaine',
    imageAnalysis: "Analyse d'image", intelixMalicious: 'Intelix : malveillant', intelixSuspicious: 'Intelix : suspect',
    intelixUnscannable: 'Intelix : non analysable', unscannable: 'Non analysable', 's/mime': 'S/MIME',
    countrySpam: 'Spam (pays)', languageSpam: 'Spam (langue)', batvSpam: 'Spam (BATV)', nrdSpam: 'Domaine récent',
};

async function config() {
    const row = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['sophos_central']);
    if (!row || row.enabled === false) throw Object.assign(new Error('Quarantaine Sophos non activée (Admin → API externes → « Sophos — quarantaine e-mail (via APM) »)'), { status: 503 });
    const apm = (await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['apm_ai'])) || {};
    const base = String(row.base_url || apm.base_url || '').replace(/\/+$/, '');
    const key = row.api_key || apm.api_key;
    if (!base || !key) throw Object.assign(new Error("URL ou clé de l'APM manquante pour la quarantaine Sophos (Admin → API externes)"), { status: 503 });
    return {
        url: base + String(row.endpoint || '/api/v1/sophos/email').replace(/\/+$/, ''),
        header: row.header_name || 'X-API-KEY',
        key,
    };
}

/** POST {APM}/api/v1/sophos/email{path} — l'APM transmet le corps tel quel à Sophos. */
async function post(path, data, quoi) {
    const cfg = await config();
    const u = new URL(cfg.url + path);
    const resp = await apmFetch(u.origin, u.pathname + u.search, {
        method: 'POST', headers: { [cfg.header]: cfg.key, 'Content-Type': 'application/json' },
        body: JSON.stringify(data ?? {}), redirect: 'manual', signal: AbortSignal.timeout(60000),
    }).catch((e) => { throw Object.assign(new Error(`APM injoignable (${e.cause?.code || e.code || e.message})`), { status: 502 }); });
    const texte = await resp.text().catch(() => '');
    let corps = texte;
    try { corps = texte ? JSON.parse(texte) : null; } catch { /* corps non JSON */ }
    const r = { status: resp.status, data: corps };
    if (r.status >= 200 && r.status < 300) return r.data;
    const detail = r.data?.error || r.data?.message || `HTTP ${r.status}`;
    if (r.status === 401) throw Object.assign(new Error(`L'APM refuse la clé API (${detail})`), { status: 502 });
    if (r.status === 403) throw Object.assign(new Error(`La clé APM n'a pas la permission requise (sophos_read pour chercher, sophos_quarantine pour délivrer ou supprimer) — ${detail}`), { status: 502 });
    if (r.status === 503) throw Object.assign(new Error(`Sophos non configuré ou désactivé dans l'APM (${detail})`), { status: 502 });
    throw Object.assign(new Error(`Sophos (via APM) : ${quoi} impossible — ${detail}`), { status: r.status === 400 ? 400 : 502 });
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
        if (e.status !== 400) throw e;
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

/** Test depuis Admin → API externes : recherche des dernières 24 h via l'APM. */
async function testConnection() {
    const r = await searchQuarantine({ days: 1 });
    return { count: r.items.length, total: r.total, sample: r.items.slice(0, 3).map((m) => ({ reason: m.reasonLabel, quarantinedAt: m.quarantinedAt })) };
}

module.exports = { searchQuarantine, releaseMessages, deleteMessages, testConnection, REASONS };
