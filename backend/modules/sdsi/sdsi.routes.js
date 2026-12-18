/**
 * SDSI (/api/sdsi) : tuile « SDSI » de « Mes outils DSI » du MagApp, qui ouvre l'application SDSI
 * (Schéma Directeur des Systèmes d'Information, ateliers des directions) dans un nouvel onglet.
 *
 * SDSI n'a pas d'écran de connexion : il reprend l'identité du MagApp.
 *  - GET /acces   : la tuile s'affiche-t-elle ?
 *      publiée (case « SDSI » cochée dans /admin/magapp) → oui, pour tout agent connecté ; SDSI refuse
 *        lui-même les personnes hors des équipes SDSI avec un message ;
 *      BETA (décochée) → seulement les agents BETA ou désignés pour SDSI, ET membres d'une équipe SDSI
 *        (question posée à SDSI, serveur à serveur) : les autres ne voient pas la tuile.
 *  - GET /session : adresse d'ouverture de SDSI avec un jeton court (2 minutes) signé du secret partagé.
 *      SDSI s'affiche dans une fenêtre du MagApp : /sdsi/ est relayé par le nginx du MagApp vers SDSI
 *      (même origine, HTTPS du MagApp). SDSI_PUBLIC_URL change ce chemin si besoin.
 * L'identité vient toujours du jeton du MagApp (req.user), jamais d'un paramètre.
 *
 * Configuration : hub.infra_apis clé « sdsi » (/admin/infra) — base_url = adresse de SDSI,
 * api_key = secret partagé (MAGAPP_SSO_SECRET côté SDSI). À défaut : variables SDSI_URL et SDSI_SSO_SECRET.
 * Contrat du jeton : HS256, iss « magapp », aud « sdsi », email, name, username, sdsi_admin.
 * Les agents désignés pour SDSI dans /admin/magapp sont les administrateurs de SDSI (sdsi_admin: true).
 */
'use strict';
const express = require('express');
const jwt = require('jsonwebtoken');
const { authenticateJWT } = require('../../shared/middleware');
const { pgDb } = require('../../shared/database');

const router = express.Router();
router.use(authenticateJWT);

async function configuration() {
    const c = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['sdsi']).catch(() => null);
    const base = (c && c.enabled !== false && c.base_url) || process.env.SDSI_URL || '';
    const secret = (c && c.enabled !== false && c.api_key) || process.env.SDSI_SSO_SECRET || '';
    if (!base || !secret) return null;
    return { base: base.replace(/\/+$/, ''), secret, entete: (c && c.header_name) || 'x-sdsi-key' };
}

const identite = (user) => [user.email || '', user.username || ''];
const QUI = `(email IS NOT NULL AND email <> '' AND LOWER(email) = LOWER(?)) OR (username IS NOT NULL AND username <> '' AND LOWER(username) = LOWER(?))`;

// Publiée pour tous quand « SDSI » est coché dans /admin/magapp.
async function publiee() {
    const r = await pgDb.get('SELECT show_sdsi FROM magapp.settings WHERE id = 1').catch(() => null);
    return !!(r && r.show_sdsi);
}

// Agents désignés pour SDSI dans /admin/magapp (« Accès par fonctionnalité ») : administrateurs de SDSI.
// Ils ont tous les droits dans SDSI (tous les documents, dépôt pour tous ou pour une équipe, campagnes…).
async function designe(user) {
    return !!(await pgDb.get(`SELECT 1 FROM magapp.feature_users WHERE feature = 'sdsi' AND (${QUI}) LIMIT 1`, identite(user)).catch(() => null));
}

// BETA : agents BETA du MagApp, agents désignés pour SDSI, administrateurs DSI.
async function testeur(user) {
    if (['admin', 'superadmin', 'supervisor'].includes(user.role)) return true;
    if (await pgDb.get(`SELECT 1 FROM magapp.beta_users WHERE ${QUI} LIMIT 1`, identite(user)).catch(() => null)) return true;
    return designe(user);
}

// Membre d'une équipe SDSI ? (SDSI répond ; gardé 10 minutes par agent)
const cacheHabilitation = new Map();
const DUREE_CACHE = 10 * 60 * 1000;

async function habilite(cfg, email) {
    const cle = String(email || '').toLowerCase();
    if (!cle) return false;
    const vu = cacheHabilitation.get(cle);
    if (vu && Date.now() - vu.le < DUREE_CACHE) return vu.ok;
    const ctrl = new AbortController();
    const minuterie = setTimeout(() => ctrl.abort(), 8000);
    try {
        const r = await fetch(`${cfg.base}/api/v1/auth/magapp/habilitation`, {
            method: 'POST', signal: ctrl.signal,
            headers: { [cfg.entete]: cfg.secret, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ email: cle }),
        });
        const corps = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(corps.error || `SDSI a répondu ${r.status}`);
        cacheHabilitation.set(cle, { le: Date.now(), ok: !!corps.habilite });
        return !!corps.habilite;
    } finally { clearTimeout(minuterie); }
}

router.get('/acces', async (req, res) => {
    try {
        const cfg = await configuration();
        if (!cfg || !req.user) return res.json({ allowed: false });
        if (await publiee()) return res.json({ allowed: true, beta: false });
        // Administrateurs de SDSI : tuile même sans équipe SDSI
        if (await designe(req.user)) return res.json({ allowed: true, beta: true, admin: true });
        if (!(await testeur(req.user))) return res.json({ allowed: false });
        res.json({ allowed: await habilite(cfg, req.user.email), beta: true });
    } catch (e) {
        console.error('[SDSI] accès :', e.message);
        res.json({ allowed: false });   // SDSI injoignable : pas de tuile, sans bloquer le MagApp
    }
});

router.get('/session', async (req, res) => {
    try {
        const cfg = await configuration();
        if (!cfg) return res.status(503).json({ message: 'SDSI n’est pas configuré (adresse et secret dans /admin/infra, clé « sdsi »).' });
        if (!req.user?.email) return res.status(400).json({ message: 'Votre compte n’a pas d’adresse de messagerie : SDSI ne peut pas vous identifier.' });
        if (!(await publiee()) && !(await testeur(req.user))) {
            return res.status(403).json({ message: 'SDSI est en test : réservé aux agents BETA et aux agents désignés (activation dans /admin/magapp).' });
        }
        // sdsi_admin : désigné pour SDSI dans /admin/magapp → administrateur dans SDSI (relu à chaque ouverture)
        const admin = await designe(req.user);
        const jeton = jwt.sign(
            { email: String(req.user.email).toLowerCase(), name: req.user.displayName || req.user.username || '', username: req.user.username || '', sdsi_admin: admin },
            cfg.secret,
            { algorithm: 'HS256', issuer: 'magapp', audience: 'sdsi', expiresIn: '2m' }
        );
        // Ouvert dans la fenêtre du MagApp, sous son propre domaine (/sdsi/ relayé par le MagApp)
        const publique = (process.env.SDSI_PUBLIC_URL || '/sdsi').replace(/\/+$/, '');
        // Page demandée (lien direct vers SDSI, ex. /sdsi/campagnes/2 → MagApp /?sdsi=…) : SDSI lit le jeton
        // `magapp` sur n'importe quelle route. Seuls les chemins simples sont acceptés (pas d'adresse externe).
        let chemin = String(req.query.chemin || '').trim().replace(/^\/sdsi(?=\/|$)/, '');
        if (!/^\/[A-Za-z0-9\/_-]*$/.test(chemin) || chemin.includes('//')) chemin = '/';
        res.json({ url: `${publique}${chemin}?magapp=${encodeURIComponent(jeton)}` });
    } catch (e) {
        console.error('[SDSI] session :', e.message);
        res.status(500).json({ message: 'Impossible d’ouvrir SDSI pour le moment. Réessayez dans quelques instants.' });
    }
});

module.exports = router;
