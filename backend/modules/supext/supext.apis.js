/**
 * Supervision externe — disponibilité des API définies dans le DSIHUB.
 *
 * Liste DYNAMIQUE, relue à chaque mesure :
 *   1. toutes les API de hub.infra_apis (Admin → API externes) actives : API Ville (APM),
 *      Studio IRS, Liens réseau, Analyse-mail, OnlyOffice, RH Studio… et toute API ajoutée ensuite ;
 *   2. les API configurées par variable d'environnement : Sedit Finances (API Nova),
 *      Sedit RH, InteractIvry (ignorées si non configurées) ;
 *   3. les applications vibecodées lues en HTTP par le hub (BACKLOG_APPS_HTTP, clé d'export).
 *
 * Chaque sonde est une LECTURE sans effet de bord. Une API sans sonde connue est seulement
 * testée en joignabilité (GET sur son URL de base, sans clé) : surtout pas son endpoint,
 * qui peut écrire (ex. rh_studio_onboarding : un GET sans paramètre crée des onboardings).
 *
 * Feu : vert = la sonde répond ; orange = serveur joignable mais clé refusée (401/403) ou
 * réponse inattendue ; rouge = injoignable, délai dépassé ou erreur 5xx.
 * Publiés : nom, feu, état, temps de réponse — jamais d'URL ni de clé.
 */
const https = require('https');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { pgDb } = require('../../shared/database');

const TIMEOUT_MS = 8000;
const CACHE_MS = 30 * 1000;
// Serveurs internes à certificat auto-signé (même choix que pour Studio IRS, GLPI, la GED…).
const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });
const sansSlash = (u) => String(u || '').replace(/\/+$/, '');

/** Variable d'environnement, ou à défaut le .env de la racine (le backend ne charge pas dotenv en local). */
function env(name) {
    if (process.env[name]) return process.env[name];
    try {
        const line = fs.readFileSync(path.join(__dirname, '..', '..', '..', '.env'), 'utf8')
            .split(/\r?\n/).find((l) => l.trim().startsWith(`${name}=`));
        return line ? line.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '') : '';
    } catch { return ''; }
}

/** GET tracé en temps ; ne lève jamais : { status, ms, data, erreur }. */
async function sonde(url, headers = {}) {
    const t0 = Date.now();
    try {
        const r = await axios.get(url, {
            headers: { Accept: 'application/json', ...headers }, timeout: TIMEOUT_MS, maxRedirects: 0,
            validateStatus: () => true, httpsAgent: agent,
        });
        return { status: r.status, ms: Date.now() - t0, data: r.data };
    } catch (e) {
        return { status: 0, ms: Date.now() - t0, erreur: e.code === 'ECONNABORTED' ? 'délai dépassé' : (e.code || e.message) };
    }
}

/** Joignabilité seule : toute réponse HTTP < 500 (même 401, 404, redirection) prouve que le serveur répond. */
async function joignable(url) {
    const r = await sonde(url);
    if (!r.status) return { feu: 'rouge', etat: 'injoignable', detail: r.erreur, ms: r.ms };
    if (r.status >= 500) return { feu: 'rouge', etat: 'erreur_serveur', detail: `HTTP ${r.status}`, ms: r.ms };
    return { feu: 'vert', etat: 'joignable', detail: 'joignabilité seule', ms: r.ms };
}

/** Lecture authentifiée : 2xx = OK, 401/403 = clé refusée, autre 4xx = réponse inattendue. */
async function lecture(url, headers, valide = () => true) {
    const r = await sonde(url, headers);
    if (!r.status) return { feu: 'rouge', etat: 'injoignable', detail: r.erreur, ms: r.ms };
    if (r.status >= 500) return { feu: 'rouge', etat: 'erreur_serveur', detail: `HTTP ${r.status}`, ms: r.ms };
    if (r.status === 401 || r.status === 403) return { feu: 'orange', etat: 'cle_refusee', detail: `HTTP ${r.status}`, ms: r.ms };
    if (r.status >= 300 || !valide(r.data)) return { feu: 'orange', etat: 'reponse_inattendue', detail: `HTTP ${r.status}`, ms: r.ms };
    return { feu: 'vert', etat: 'ok', ms: r.ms };
}

// Sondes connues des API de hub.infra_apis (clé = hub.infra_apis.key). Toutes en lecture seule.
const SONDES_INFRA = {
    apm_ai: (c) => lecture(`${sansSlash(c.base_url)}${c.endpoint || ''}/models`, { [c.header_name || 'X-API-KEY']: c.api_key || '' }),
    onlyoffice: (c) => lecture(`${sansSlash(c.base_url)}/healthcheck`, {}, (d) => String(d).trim() === 'true'),
    studio_irs: (c) => lecture(`${sansSlash(c.base_url || env('STUDIO_IRS_URL'))}/api/external/v1/network-checks`,
        { [c.header_name || 'X-API-Key']: c.api_key || env('STUDIO_IRS_KEY') }, Array.isArray),
    reseau_links: (c) => lecture(`${sansSlash(c.base_url)}/api/switches`, { [c.header_name || 'x-api-key']: c.api_key || '' }, Array.isArray),
    analyse_mail: (c) => lecture(`${sansSlash(c.base_url)}${c.endpoint || ''}`, { [c.header_name || 'X-API-Key']: c.api_key || '' }),
    rh_studio_presence: (c) => lecture(`${sansSlash(c.base_url)}${c.endpoint || ''}?q=supervision`, { [c.header_name || 'x-api-key']: c.api_key || '' }),
    // rh_studio_onboarding : pas de sonde dédiée (un GET sur l'endpoint crée des onboardings) → joignabilité.
};

async function listeCibles() {
    const cibles = [];
    // 0. Le DSIHUB lui-même (son API, lue en local : même conteneur).
    const port = process.env.PORT || 3001;
    cibles.push({ nom: 'API du DSIHUB', groupe: 'DSIHUB', mesurer: () => lecture(`http://127.0.0.1:${port}/api/health`, {}) });
    // 1. API externes déclarées dans le hub (dynamique).
    let infra = [];
    try { infra = await pgDb.all('SELECT * FROM hub.infra_apis WHERE enabled IS NOT FALSE ORDER BY label, key'); }
    catch (e) { console.warn('[supext] hub.infra_apis illisible :', e.message); }
    for (const c of infra) {
        const base = sansSlash(c.base_url || (c.key === 'studio_irs' ? env('STUDIO_IRS_URL') : ''));
        if (!base) continue;
        const s = SONDES_INFRA[c.key];
        cibles.push({ nom: c.label || c.key, groupe: c.key === 'apm_ai' ? 'API Ville' : 'API externes', mesurer: () => (s ? s({ ...c, base_url: base }) : joignable(base)) });
        // API Ville en haute disponibilité : chaque serveur de l'APM (principal, secours annoncés par l'APM), sans URL publiée.
        if (c.key === 'apm_ai') {
            const serveurs = await require('../../shared/apm_ha').serveurs(base).catch(() => []);
            for (const b of serveurs) {
                const nom = b.role === 'principal' ? 'API Ville — serveur principal' : `API Ville — serveur de secours${b.nom ? ` (${b.nom})` : ''}`;
                cibles.push({ nom: `${nom}${b.utilise ? ' — utilisé' : ''}`, groupe: 'API Ville (haute disponibilité)', mesurer: async () => {
                    const r = await sonde(`${b.url}/api/version`);
                    if (!r.status) return { feu: 'rouge', etat: 'injoignable', detail: r.erreur, ms: r.ms };
                    if (r.status >= 400) return { feu: 'rouge', etat: 'erreur_serveur', detail: `HTTP ${r.status}`, ms: r.ms };
                    return { feu: 'vert', etat: 'disponible', detail: r.data?.version ? `v${r.data.version}` : null, ms: r.ms };
                } });
            }
        }
    }
    // 2. API configurées par variable d'environnement.
    try {
        const sedit = await require('../finance/sedit-api.client').getConfig();
        if (sedit.url && sedit.key) cibles.push({ nom: 'API Sedit Finances (API Nova)', groupe: 'API métier', mesurer: () => joignable(sedit.url) });
    } catch { /* non configurée */ }
    const seditRh = sansSlash(env('SEDITRH_API_URL'));
    if (seditRh) cibles.push({ nom: 'API Sedit RH', groupe: 'API métier', mesurer: () => joignable(seditRh) });
    const interact = sansSlash(env('INTERACTIVRY_API_URL'));
    if (interact) cibles.push({ nom: 'API InteractIvry', groupe: 'API métier', mesurer: () => lecture(`${interact}/api/formats`, {}) });
    // 3. Applications vibecodées lues en HTTP par le hub (export du backlog, clé d'export).
    let http = {};
    try { http = JSON.parse(env('BACKLOG_APPS_HTTP') || '{}'); } catch { /* JSON invalide : ignoré */ }
    const { SOURCES } = require('../backlog-apps/backlog-apps.sources');
    for (const [code, cfg] of Object.entries(http)) {
        if (!cfg?.url) continue;
        const label = SOURCES.find((s) => s.code === code)?.label || code;
        cibles.push({ nom: label, groupe: 'Applications vibecodées', mesurer: () => lecture(cfg.url, { 'X-API-Key': cfg.cle || '' }) });
    }
    return cibles;
}

let cache = null;
let enCours = null;

/** Mesure toutes les cibles en parallèle ; résultat gardé 30 s. */
async function mesurerApis() {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
    if (!enCours) {
        enCours = (async () => {
            const cibles = await listeCibles();
            const mesures = await Promise.all(cibles.map(async (c) => {
                const m = await c.mesurer().catch((e) => ({ feu: 'rouge', etat: 'erreur', detail: e.message, ms: null }));
                return { nom: c.nom, groupe: c.groupe, feu: m.feu, etat: m.etat, temps_ms: m.ms, derniere_mesure: new Date().toISOString() };
            }));
            cache = { at: Date.now(), data: mesures };
            return mesures;
        })().finally(() => { enCours = null; });
    }
    return enCours;
}

module.exports = { mesurerApis };
