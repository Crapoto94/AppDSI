/**
 * Supervision externe AppDSI — DMZ (chat.ivry94.fr/supext)
 *
 * Fournit à un tableau de bord hébergé sur Internet des FEUX DE SANTÉ du SI
 * (vert / orange / rouge / gris), calculés par le DSIHUB (backend LAN,
 * route /api/supext). Ce service ne fait que relayer, mettre en cache et tracer.
 *
 * AUTHENTIFICATION (machine à machine, deux clés distinctes) :
 *   - le tableau de bord présente SA clé (X-API-Key ou Authorization: Bearer),
 *     vérifiée ici contre SUPEXT_CLIENT_KEYS (empreintes sha256 seulement) ;
 *   - ce service présente au backend SA PROPRE clé dsk_ de périmètre « supext »
 *     (SUPEXT_BACKEND_KEY), qui ne quitte jamais la DMZ.
 *   Option : liste d'IP sources autorisées (SUPEXT_ALLOWED_IPS).
 *
 * LECTURE SEULE : GET uniquement. Réponses en cache SUPEXT_CACHE_SECONDS (10 s)
 * pour qu'un tableau de bord qui rafraîchit souvent ne charge pas le backend.
 *
 * TRAÇAGE : flux entrants et sortants en JSONL (trace.js), clés masquées.
 *
 * Générer une clé client :  node server.js --nouvelle-cle <nom>
 */
import crypto from 'node:crypto';
import express from 'express';
import * as trace from './trace.js';

const sha256hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

if (process.argv[2] === '--nouvelle-cle') {
    const nom = (process.argv[3] || 'tableau-de-bord').replace(/[^A-Za-z0-9_-]/g, '');
    const cle = `spx_${crypto.randomBytes(32).toString('base64url')}`;
    console.log(`Clé à remettre au tableau de bord (affichée une seule fois) :\n  ${cle}\n`);
    console.log(`À ajouter dans SUPEXT_CLIENT_KEYS (.env du conteneur DMZ, séparateur virgule) :\n  ${nom}:${sha256hex(cle)}`);
    process.exit(0);
}

const BACKEND_URL = (process.env.BACKEND_URL || '').replace(/\/+$/, '');
const BACKEND_KEY = (process.env.SUPEXT_BACKEND_KEY || '').trim();
const PORT = parseInt(process.env.SUPEXT_PORT, 10) || 5177;
const HOST = process.env.SUPEXT_HOST || '127.0.0.1';
const CACHE_MS = (parseInt(process.env.SUPEXT_CACHE_SECONDS, 10) || 10) * 1000;
const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

// nom:empreinte_sha256 → Map(empreinte → nom)
const CLIENTS = new Map();
for (const item of list(process.env.SUPEXT_CLIENT_KEYS)) {
    const [nom, hash] = item.includes(':') ? item.split(':') : ['client', item];
    if (/^[0-9a-f]{64}$/i.test(hash)) CLIENTS.set(hash.toLowerCase(), nom);
    else console.error(`[supext] SUPEXT_CLIENT_KEYS : entrée ignorée (empreinte sha256 attendue) : ${nom}`);
}
const ALLOWED_IPS = new Set(list(process.env.SUPEXT_ALLOWED_IPS));
const CORS_ORIGINS = new Set(list(process.env.SUPEXT_CORS_ORIGINS));

// Ne démarre pas à moitié configuré : sinon le service tomberait seul et emporterait nginx.
// Un service désactivé (pas de clé) répond 503 et le reste du conteneur fonctionne.
const ENABLED = !!(BACKEND_URL && BACKEND_KEY && CLIENTS.size);
if (!ENABLED) {
    console.warn('[supext] désactivé : BACKEND_URL, SUPEXT_BACKEND_KEY et SUPEXT_CLIENT_KEYS doivent être définis');
}

const app = express();
app.disable('x-powered-by');
app.disable('etag');
app.set('trust proxy', false);

/**
 * IP du client Internet. Chaîne : client → reverse proxy DMZ (ajoute X-Forwarded-For)
 * → nginx du conteneur (ajoute l'IP du reverse proxy). On retient l'avant-dernière
 * entrée, celle écrite par le reverse proxy DMZ, que le client ne peut pas forger.
 */
const clientIp = (req) => {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (xff.length >= 2) return xff[xff.length - 2];
    return req.headers['x-real-ip'] || req.socket.remoteAddress;
};

// ── Traçage de tout flux entrant ────────────────────────────────────────────
app.use((req, res, next) => {
    const started = Date.now();
    req.trace = { id: crypto.randomUUID(), client: null };
    res.setHeader('X-Trace-Id', req.trace.id);
    const chunks = [];
    const end = res.end.bind(res);
    res.end = (c, enc, cb) => { if (c && typeof c !== 'function') chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c, typeof enc === 'string' ? enc : 'utf8')); return end(c, enc, cb); };
    res.on('finish', () => trace.write({
        flow: 'entrant', trace_id: req.trace.id, ip: clientIp(req), client: req.trace.client,
        method: req.method, url: trace.redactUrl(req.originalUrl), user_agent: req.headers['user-agent'],
        req_headers: trace.headers(req.headers), status: res.statusCode,
        res_body: trace.body(Buffer.concat(chunks)), duration_ms: Date.now() - started,
    }));
    next();
});

// ── CORS (seulement si le navigateur du tableau de bord appelle directement) ─
app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && CORS_ORIGINS.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, X-API-Key');
        res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.status(origin && CORS_ORIGINS.has(origin) ? 204 : 403).end();
    next();
});

// Vivacité (sans authentification, aucune information) : healthcheck Docker / supervision du reverse proxy.
app.get('/supext/healthz', (req, res) => res.json({ ok: true }));

// ── Authentification du tableau de bord ─────────────────────────────────────
function requireClient(req, res, next) {
    if (!ENABLED) return res.status(503).json({ error: 'Service non configuré' });
    if (ALLOWED_IPS.size && !ALLOWED_IPS.has(clientIp(req))) return res.status(403).json({ error: 'Adresse non autorisée' });
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1];
    const key = req.headers['x-api-key'] || bearer;
    if (!key) return res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Clé API requise (X-API-Key ou Authorization: Bearer)' });
    const h = sha256hex(key);
    // Comparaison à temps constant contre chaque empreinte connue.
    let nom = null;
    for (const [hash, n] of CLIENTS) {
        if (crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(h, 'hex'))) nom = n;
    }
    if (!nom) return res.status(401).set('WWW-Authenticate', 'Bearer error="invalid_token"').json({ error: 'Clé API invalide' });
    req.trace.client = nom;
    next();
}

// ── Appel backend (tracé) avec cache partagé ────────────────────────────────
const cache = new Map(); // chemin → { at, status, data }
const inflight = new Map();

async function backend(req, path) {
    const url = `${BACKEND_URL}/api/supext${path}`;
    const headers = { Accept: 'application/json', 'X-API-Key': BACKEND_KEY, 'X-Trace-Id': req.trace.id };
    const started = Date.now();
    let status = 0, text = '', error;
    try {
        const r = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
        status = r.status;
        text = await r.text();
    } catch (e) { error = e.message; }
    trace.write({
        flow: 'sortant', trace_id: req.trace.id, client: req.trace.client, method: 'GET', url,
        req_headers: trace.headers(headers), status, res_body: trace.body(text), error, duration_ms: Date.now() - started,
    });
    if (error) return { status: 502, data: { error: 'DSIHUB injoignable' } };
    try { return { status, data: JSON.parse(text) }; } catch { return { status: 502, data: { error: 'Réponse invalide du DSIHUB' } }; }
}

async function cached(req, path) {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit, cache: 'HIT' };
    if (!inflight.has(path)) {
        inflight.set(path, backend(req, path).then((r) => {
            // Seules les réponses valides sont mises en cache ; une erreur est retentée au prochain appel.
            if (r.status === 200) cache.set(path, { ...r, at: Date.now() });
            return { ...r, at: Date.now() };
        }).finally(() => inflight.delete(path)));
    }
    return { ...(await inflight.get(path)), cache: 'MISS' };
}

const relay = (path) => async (req, res) => {
    const r = await cached(req, path(req));
    res.set('Cache-Control', 'no-store').set('X-Cache', r.cache);
    if (r.status !== 200) {
        // Ne pas divulguer le détail des erreurs internes ; seuls 404 (indicateur inconnu) et 5xx génériques.
        if (r.status === 404) return res.status(404).json(r.data);
        console.error(`[supext] backend ${r.status} :`, r.data?.error);
        return res.status(502).json({ error: 'Indicateurs momentanément indisponibles', feu_global: 'gris' });
    }
    res.json(r.data);
};

app.get('/supext/v1/sante', requireClient, relay(() => '/sante'));
app.get('/supext/v1/sante/:id', requireClient, (req, res, next) => {
    if (!/^[a-z_-]{1,40}$/.test(req.params.id)) return res.status(404).json({ error: 'Indicateur inconnu' });
    next();
}, relay((req) => `/sante/${req.params.id}`));

app.get(['/supext', '/supext/', '/supext/v1'], requireClient, (req, res) => res.json({
    service: 'Supervision externe AppDSI',
    version: 1,
    routes: { '/supext/v1/sante': 'tous les indicateurs et le feu global', '/supext/v1/sante/{id}': 'un indicateur (reseau, internet, pare_feu, lan, applications, api, serveurs, postes, sauvegardes, virtualisation, bases_de_donnees, securite, tickets)' },
    feux: { vert: 'nominal', orange: 'dégradé', rouge: 'incident', gris: 'état inconnu (source indisponible)' },
    cache_secondes: CACHE_MS / 1000,
}));

// 404 explicite : un client qui cherche la bonne route trouve la liste sans documentation externe.
app.use((req, res) => res.status(404).json({
    error: 'Route inconnue',
    routes: ['GET /supext/v1/sante', 'GET /supext/v1/sante/{reseau|internet|pare_feu|lan|applications|api|serveurs|postes|sauvegardes|virtualisation|bases_de_donnees|securite|tickets}', 'GET /supext/v1', 'GET /supext/healthz'],
    authentification: 'en-tête X-API-Key: spx_… (ou Authorization: Bearer spx_…)',
}));

app.listen(PORT, HOST, () => {
    console.log(`[supext] écoute ${HOST}:${PORT}, backend ${BACKEND_URL || '(non défini)'}, ${CLIENTS.size} clé(s) client, ` +
        `${ALLOWED_IPS.size ? `${ALLOWED_IPS.size} IP autorisée(s)` : 'toutes IP'}, traces ${trace.traceDir} (${trace.traceMode})`);
});
