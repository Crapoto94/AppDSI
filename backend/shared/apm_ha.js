/**
 * API Ville (APM) en haute disponibilité — client commun à tous les appels du hub vers l'APM
 * (mails, IA, quarantaine Sophos, assistant finances, supervision).
 *
 * L'APM tourne sur deux backends répliqués : le principal (URL saisie dans Admin → API externes,
 * ex. https://api.ivry.local) et un ou plusieurs secours (ex. https://10.103.130.106:8002). Le hub
 * n'a RIEN à configurer pour les secours : l'APM les annonce
 *   - dans l'en-tête X-APM-Backends de chaque réponse /api/v1 (« url1,url2 ») ;
 *   - sur GET {APM}/api/cluster/endpoints (public) → { nodes: [{ name, public_url, priority, enabled }] }.
 * La liste apprise est mémorisée (SQLite app_settings `apm.backends`) pour basculer même si le
 * principal est déjà arrêté au démarrage du hub.
 *
 * Règles de bascule (aucun double envoi d'un mail ou d'une action Sophos) :
 *   - connexion impossible (refusée, DNS, hôte injoignable) → on essaie le backend suivant, quelle que soit la méthode ;
 *   - HTTP 502 / 503 (relais sans backend, APM en redémarrage) → backend suivant, quelle que soit la méthode ;
 *   - coupure en cours d'échange, HTTP 504 → backend suivant pour une LECTURE (GET/HEAD) seulement ;
 *   - délai du demandeur dépassé (AbortError) → pas de nouvel essai : le budget de temps est consommé.
 * Le backend qui a répondu reste le backend « actif » ; une sonde (GET /api/version toutes les 15 s)
 * met à jour l'état de chaque backend et revient au principal dès qu'il répond.
 *
 * Le hub désactive la vérification TLS globalement (server.js) : le certificat auto-signé du secours passe.
 */
const SONDE_MS = 15000;
const TIMEOUT_SONDE_MS = 5000;
const DECOUVERTE_MS = 5 * 60 * 1000;
const RESEAU_SUR = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT',
    'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID', 'SELF_SIGNED_CERT_IN_CHAIN']);

const norm = (u) => { try { const x = new URL(String(u || '').trim()); return `${x.protocol}//${x.host}`; } catch { return null; } };
const maintenant = () => new Date().toISOString();

// Un « groupe » par URL principale (en pratique un seul : l'APM de la Ville).
const groupes = new Map();

function groupe(base) {
    const prim = norm(base);
    if (!prim) throw new Error(`URL de l'API Ville invalide : ${base}`);
    let g = groupes.get(prim);
    if (!g) {
        g = { principal: prim, actif: prim, backends: [], evenements: [], decouvert_le: 0, charge: false };
        g.backends.push({ url: prim, nom: 'API Ville principale', role: 'principal', source: 'configuration', priorite: 1, ok: null });
        groupes.set(prim, g);
        charger(g).catch(() => {});
        demarrerSonde();
    }
    return g;
}

function evenement(g, type, message) {
    g.evenements.unshift({ date: maintenant(), type, message });
    g.evenements.length = Math.min(g.evenements.length, 30);
    console.log(`[APM] ${message}`);
}

function ajouter(g, url, { nom, priorite, source = 'annoncé' } = {}) {
    const u = norm(url);
    if (!u) return false;
    const ex = g.backends.find((b) => b.url === u);
    if (ex) {
        if (ex.role !== 'principal') { if (nom) ex.nom = nom; if (priorite != null) ex.priorite = priorite; }
        return false;
    }
    g.backends.push({ url: u, nom: nom || null, role: 'secours', source, priorite: priorite ?? 100 + g.backends.length, ok: null });
    g.backends.sort((a, b) => a.priorite - b.priorite);
    return true;
}

// ---------- mémorisation (SQLite app_settings) ----------
const CLE = (g) => `apm.backends:${g.principal}`;
async function sqlite() { try { return require('./database').getSqlite(); } catch { return null; } }
async function charger(g) {
    if (g.charge) return;
    g.charge = true;
    const db = await sqlite();
    const row = db && await db.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [CLE(g)]).catch(() => null);
    let liste = [];
    try { liste = JSON.parse(row?.setting_value || '[]'); } catch { /* valeur illisible : ignorée */ }
    for (const b of liste) ajouter(g, b.url, { nom: b.nom, priorite: b.priorite, source: 'mémorisé' });
}
async function enregistrer(g) {
    const db = await sqlite();
    if (!db) return;
    const v = JSON.stringify(g.backends.filter((b) => b.role !== 'principal').map(({ url, nom, priorite }) => ({ url, nom, priorite })));
    await db.run(`INSERT INTO app_settings (setting_key, setting_value, description) VALUES (?, ?, 'Serveurs de secours de l''API Ville appris (automatique)')
                  ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value`, [CLE(g), v]).catch(() => {});
}

/** Secours annoncés dans l'en-tête X-APM-Backends d'une réponse. */
function apprendre(g, resp) {
    const h = resp?.headers?.get?.('x-apm-backends');
    if (!h) return;
    let nouveau = false;
    for (const u of h.split(',')) nouveau = ajouter(g, u) || nouveau;
    if (nouveau) { evenement(g, 'decouverte', `Secours de l'API Ville annoncés par l'APM : ${g.backends.filter((b) => b.role === 'secours').map((b) => b.url).join(', ')}`); enregistrer(g); }
}

/** Liste officielle des nœuds (noms et priorités) : GET /api/cluster/endpoints sur le premier backend qui répond. */
async function decouvrir(g) {
    g.decouvert_le = Date.now();
    for (const b of ordre(g)) {
        try {
            const r = await fetch(`${b.url}/api/cluster/endpoints`, { signal: AbortSignal.timeout(TIMEOUT_SONDE_MS), headers: { Accept: 'application/json' } });
            if (!r.ok) continue;
            const d = await r.json();
            let nouveau = false;
            for (const n of d?.nodes || []) {
                if (n.enabled === false || !n.public_url) continue;
                const u = norm(n.public_url);
                if (u === g.principal) { const p = g.backends[0]; if (n.name) p.nom_apm = n.name; continue; }
                nouveau = ajouter(g, u, { nom: n.name, priorite: 1 + (Number(n.priority) || 50) }) || nouveau;
            }
            if (nouveau) evenement(g, 'decouverte', `Serveurs de l'API Ville : ${g.backends.map((x) => x.nom || x.url).join(', ')}`);
            enregistrer(g);
            return;
        } catch { /* backend suivant */ }
    }
}

/** Ordre d'essai : le backend actif d'abord, puis les autres par priorité. */
function ordre(g) {
    const actif = g.backends.find((b) => b.url === g.actif) || g.backends[0];
    return [actif, ...g.backends.filter((b) => b !== actif)];
}

function basculer(g, b, cause) {
    if (g.actif === b.url) return;
    const avant = g.backends.find((x) => x.url === g.actif);
    g.actif = b.url;
    if (b.role === 'principal') evenement(g, 'retour', `Retour sur l'API Ville principale (${b.url})`);
    else evenement(g, 'bascule', `Bascule de ${avant?.nom || avant?.url || '?'} vers ${b.nom || b.url} (${cause})`);
}

function marquer(b, ok, { ms, erreur, version } = {}) {
    if (!ok && b.ok !== false) b.depuis = maintenant();
    if (ok) b.depuis = null;
    b.ok = ok; b.verifie_le = maintenant();
    if (ms != null) b.ms = ms;
    b.erreur = ok ? null : erreur;
    if (version) b.version = version;
}

const codeErreur = (e) => e?.cause?.code || e?.cause?.errno || e?.code || null;
const decrire = (e) => {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return 'délai dépassé';
    const c = e?.cause;
    return c ? `${c.message || c}${c.code ? ` (${c.code})` : ''}` : (e?.message || String(e));
};

/**
 * fetch() vers l'APM avec bascule. `base` = URL principale configurée (seule l'origine compte) ;
 * `chemin` = chemin absolu (ex. /api/v1/mail/send). `opts.backend` force un backend (suivi d'une
 * génération IA démarrée sur ce backend) : pas de bascule.
 * Renvoie la Response, complétée de `apmBackend` (URL du backend qui a répondu).
 */
async function apmFetch(base, chemin, init = {}, opts = {}) {
    const g = groupe(base);
    await charger(g);
    if (Date.now() - g.decouvert_le > DECOUVERTE_MS) decouvrir(g).catch(() => {});
    const methode = String(init.method || 'GET').toUpperCase();
    const lecture = methode === 'GET' || methode === 'HEAD';
    const essais = opts.backend ? [g.backends.find((b) => b.url === norm(opts.backend)) || { url: norm(opts.backend), role: 'secours' }] : ordre(g);
    let derniere;
    for (let i = 0; i < essais.length; i++) {
        const b = essais[i];
        const dernier = i === essais.length - 1;
        const t0 = Date.now();
        let resp;
        try {
            resp = await fetch(`${b.url}${chemin}`, init);
        } catch (e) {
            derniere = e;
            if (e?.name === 'AbortError' || e?.name === 'TimeoutError' || init.signal?.aborted) throw e;
            const sur = RESEAU_SUR.has(codeErreur(e));
            marquer(b, false, { erreur: decrire(e) });
            if (dernier || opts.backend || !(sur || lecture)) throw e;
            continue;
        }
        apprendre(g, resp);
        const panne = resp.status === 502 || resp.status === 503 || (resp.status === 504 && lecture);
        if (panne && !dernier && !opts.backend) {
            marquer(b, false, { erreur: `HTTP ${resp.status}` });
            await resp.body?.cancel?.().catch(() => {});
            continue;
        }
        if (!panne) {
            marquer(b, true, { ms: Date.now() - t0 });
            if (!opts.backend) basculer(g, b, 'appel');
        }
        resp.apmBackend = b.url;
        return resp;
    }
    throw derniere || new Error("Aucun serveur de l'API Ville ne répond");
}

/** Sonde de tous les backends connus (GET /api/version, public) ; bascule / retour selon le résultat. */
async function sonder() {
    for (const g of groupes.values()) {
        if (Date.now() - g.decouvert_le > DECOUVERTE_MS) await decouvrir(g).catch(() => {});
        await Promise.all(g.backends.map(async (b) => {
            const t0 = Date.now();
            try {
                const r = await fetch(`${b.url}/api/version`, { signal: AbortSignal.timeout(TIMEOUT_SONDE_MS), headers: { Accept: 'application/json' } });
                const d = r.ok ? await r.json().catch(() => ({})) : null;
                marquer(b, r.ok, { ms: Date.now() - t0, erreur: `HTTP ${r.status}`, version: d?.version });
            } catch (e) { marquer(b, false, { ms: Date.now() - t0, erreur: decrire(e) }); }
        }));
        const prim = g.backends[0];
        const actif = g.backends.find((b) => b.url === g.actif);
        if (prim.ok && g.actif !== prim.url) basculer(g, prim, 'sonde');
        else if (actif && actif.ok === false) { const ok = g.backends.find((b) => b.ok); if (ok) basculer(g, ok, 'sonde'); }
    }
}

let minuterie = null;
function demarrerSonde() {
    if (minuterie || process.env.NODE_ENV === 'test') return;
    minuterie = setInterval(() => { sonder().catch(() => {}); }, SONDE_MS);
    minuterie.unref?.();
    setTimeout(() => { sonder().catch(() => {}); }, 1000).unref?.();
}
function arreter() { if (minuterie) clearInterval(minuterie); minuterie = null; }

/** État pour la supervision : un objet par groupe (en pratique un seul). */
function etat() {
    return [...groupes.values()].map((g) => ({
        principal: g.principal, actif: g.actif, en_secours: g.actif !== g.principal,
        backends: g.backends.map((b) => ({ ...b, utilise: b.url === g.actif })),
        evenements: g.evenements.slice(0, 15),
    }));
}

/** Serveurs connus pour une URL principale (chargés et découverts au besoin) — pour la supervision. */
async function serveurs(base) {
    const g = groupe(base);
    await charger(g);
    if (!g.decouvert_le) await decouvrir(g).catch(() => {});
    return g.backends.map((b) => ({ ...b, utilise: b.url === g.actif }));
}

module.exports = { apmFetch, sonder, etat, serveurs, arreter, groupe, _groupes: groupes };
