/**
 * Mes congés (/api/mes-conges) : tuile « Mes congés » de « Mes outils DSI » du MagApp, servie par VibeCongés.
 *
 * L'écran lui-même est le widget de VibeCongés (<vibe-mes-conges>, script {api}/widget/mes-conges.js) : même code que
 * l'écran « Mes congés » de VibeCongés. Ce module ne fait que présenter l'agent connecté à VibeCongés, PAR L'APM (API Ville) :
 *  - GET /acces   : la tuile s'affiche-t-elle ? (publiée ou BETA, ET l'agent a une fiche de congés dans VibeCongés) ;
 *  - GET /session : jeton délégué d'une heure, limité par VibeCongés aux congés de CET agent (ni validation, ni équipe).
 * L'identité vient toujours du jeton du MagApp (req.user), jamais d'un paramètre.
 * Configuration : clé APM du hub (hub.infra_apis « apm_ai », /admin/infra), avec le droit « conges_agent » dans l'APM
 * (Clés API › groupe VibeCongés). L'adresse et la clé de VibeCongés sont dans l'APM (page VibeCongés), pas ici.
 */
'use strict';
const express = require('express');
const { authenticateJWT } = require('../../shared/middleware');
const { pgDb } = require('../../shared/database');
const { apmFetch } = require('../../shared/apm_ha');

const router = express.Router();
router.use(authenticateJWT);

// Clé APM du hub (celle de l'IA et des courriels) : il suffit de lui donner le droit conges_agent dans l'APM.
async function configuration() {
    let c = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['apm_conges']).catch(() => null);
    if (!c || !c.base_url || !c.api_key) c = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['apm_ai']).catch(() => null);
    if (!c || c.enabled === false || !c.base_url || !c.api_key) return null;
    return { base: new URL(c.base_url).origin, cle: c.api_key, entete: c.header_name || 'X-API-KEY' };
}

// Même règle que les autres outils BETA du MagApp : publié pour tous quand « Mes congés » est coché dans /admin/magapp ;
// sinon agents BETA, agents à qui la fonctionnalité est attribuée nommément, administrateurs et superviseurs DSI.
async function autorise(user) {
    if (['admin', 'superadmin', 'supervisor'].includes(user.role)) return true;
    const publie = await pgDb.get('SELECT show_mes_conges FROM magapp.settings WHERE id = 1').catch(() => null);
    if (publie?.show_mes_conges) return true;
    const ident = [user.email || '', user.username || ''];
    const qui = `(email IS NOT NULL AND email <> '' AND LOWER(email) = LOWER(?)) OR (username IS NOT NULL AND username <> '' AND LOWER(username) = LOWER(?))`;
    if (await pgDb.get(`SELECT 1 FROM magapp.beta_users WHERE ${qui} LIMIT 1`, ident).catch(() => null)) return true;
    return !!(await pgDb.get(`SELECT 1 FROM magapp.feature_users WHERE feature = 'mes_conges' AND (${qui}) LIMIT 1`, ident).catch(() => null));
}

async function appeler(cfg, route, username) {
    const ctrl = new AbortController();
    const minuterie = setTimeout(() => ctrl.abort(), 10000);
    try {
        const r = await apmFetch(cfg.base, `/api/v1/conges/${route}`, {
            method: 'POST', signal: ctrl.signal,
            headers: { [cfg.entete]: cfg.cle, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ username }),
        });
        const corps = await r.json().catch(() => ({}));
        if (!r.ok) { const e = new Error(corps.error || `L'APM a répondu ${r.status}`); e.status = r.status; throw e; }
        return corps;
    } finally { clearTimeout(minuterie); }
}

// Fiche ou non : gardé 10 minutes par agent (la tuile est vérifiée à chaque ouverture du MagApp).
const cacheAcces = new Map();
const DUREE_CACHE = 10 * 60 * 1000;

router.get('/acces', async (req, res) => {
    try {
        const cfg = await configuration();
        if (!cfg || !req.user?.username) return res.json({ allowed: false });
        if (!(await autorise(req.user))) return res.json({ allowed: false });
        const cle = req.user.username.toLowerCase();
        const vu = cacheAcces.get(cle);
        if (vu && Date.now() - vu.le < DUREE_CACHE) return res.json({ allowed: vu.fiche });
        const r = await appeler(cfg, 'acces', req.user.username);
        cacheAcces.set(cle, { le: Date.now(), fiche: !!r.fiche });
        res.json({ allowed: !!r.fiche });
    } catch (e) {
        console.error('[MES-CONGES] accès :', e.message);
        res.json({ allowed: false });   // VibeCongés injoignable : pas de tuile, sans bloquer le MagApp
    }
});

router.get('/session', async (req, res) => {
    try {
        const cfg = await configuration();
        if (!cfg) return res.status(503).json({ message: 'Mes congés n’est pas configuré (clé de l’API Ville dans /admin/infra).' });
        if (!req.user?.username) return res.status(400).json({ message: 'Compte sans identifiant.' });
        if (!(await autorise(req.user))) return res.status(403).json({ message: 'Mes congés est en test : réservé aux agents BETA (activation dans /admin/magapp).' });
        const r = await appeler(cfg, 'jeton', req.user.username);
        if (!r.fiche) return res.status(404).json({ message: "Vous n'avez pas de fiche de congés dans VibeCongés." });
        if (!r.jeton || !r.api) return res.status(502).json({ message: 'Réponse incomplète de l’API Ville.' });
        res.json({ jeton: r.jeton, expire_dans: r.expire_dans, api: r.api, widget: `${r.api}/widget/mes-conges.js` });
    } catch (e) {
        console.error('[MES-CONGES] session :', e.message);
        const message = e.status === 403 ? 'La clé de l’API Ville du hub n’a pas le droit « conges_agent » (APM › Clés API).'
            : e.status === 503 ? e.message : 'VibeCongés ne répond pas pour le moment. Réessayez dans quelques instants.';
        res.status(502).json({ message });
    }
});

module.exports = router;
