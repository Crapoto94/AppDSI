/**
 * Del-Ivry (/api/del-ivry) : ménage et analyse RGPD de la boîte mail de l'agent connecté, et
 * informations sur son poste (Studio IRS d'abord ; les fichiers viennent de l'agent local du poste).
 *
 * Accès : coché dans /admin/magapp = tous les agents ; sinon BETA (magapp.beta_users ou attribution nommée), administrateurs et superviseurs DSI.
 * Pilotage (/dpo/…) : DPO et RSSI = superadmins et agents de la liste « DPO / RSSI » de /admin/magapp (feature_users del_ivry_dpo).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const { authenticateJWT } = require('../../shared/middleware');
const { pgDb } = require('../../shared/database');
const studioIrs = require('../../shared/studio_irs');
const mail = require('./del-ivry.mail');
const { notifier } = require('./del-ivry.notifier');
const pilotage = require('./del-ivry.pilotage');

const router = express.Router();
router.use(authenticateJWT);

// Même règle que la carte du MagApp : publié pour tous quand « Del-Ivry » est coché dans /admin/magapp ;
// sinon agents BETA, agents à qui la fonctionnalité est attribuée nommément, administrateurs et superviseurs DSI.
async function autorise(user) {
    if (['admin', 'superadmin', 'supervisor'].includes(user.role)) return true; // DSI : administrateurs et superviseurs
    const publie = await pgDb.get('SELECT show_del_ivry FROM magapp.settings WHERE id = 1').catch(() => null);
    if (publie?.show_del_ivry) return true;
    const ident = [user.email || '', user.username || ''];
    const qui = `(email IS NOT NULL AND email <> '' AND LOWER(email) = LOWER(?)) OR (username IS NOT NULL AND username <> '' AND LOWER(username) = LOWER(?))`;
    const b = await pgDb.get(`SELECT 1 FROM magapp.beta_users WHERE ${qui} LIMIT 1`, ident).catch(() => null);
    if (b) return true;
    const f = await pgDb.get(`SELECT 1 FROM magapp.feature_users WHERE feature IN ('del_ivry', 'del_ivry_dpo') AND (${qui}) LIMIT 1`, ident).catch(() => null);
    return !!f;
}
const garde = (fn) => async (req, res) => {
    try {
        if (!req.user?.email) return res.status(400).json({ message: 'Votre compte n’a pas d’adresse e-mail : Del-Ivry ne sait pas quelle boîte analyser.' });
        if (!(await autorise(req.user))) return res.status(403).json({ message: 'Del-Ivry est en test : réservé aux agents BETA (activation dans /admin/magapp).' });
        await fn(req, res);
    } catch (e) {
        if (res.headersSent) return;
        console.error('[DEL-IVRY]', e.message);
        res.status(e.status && e.status < 600 ? e.status : 502).json({ message: e.message });
    }
};

// Numéro de version (historique généré par scripts/gen-module-changelog.js) ; détail réservé aux administrateurs
router.get('/version', (req, res) => {
    let h = { version: '0.1.0', date: '', releases: [] };
    try { h = JSON.parse(fs.readFileSync(path.join(__dirname, 'version-history.json'), 'utf8')); } catch { /* pas encore généré */ }
    const admin = ['admin', 'superadmin'].includes(req.user.role);
    res.json({ version: h.version, date: h.date, admin, releases: admin ? h.releases : [] });
});

router.get('/access', async (req, res) => {
    const ok = !!req.user?.email && await autorise(req.user).catch(() => false);
    if (!ok) console.log(`[DEL-IVRY] accès refusé à ${req.user?.username || '?'} (rôle ${req.user?.role || '?'}${req.user?.email ? '' : ', sans e-mail'}) : ni administrateur ou superviseur DSI, ni agent BETA`);
    const dpo = ok && await pilotage.estDpo(req.user).catch(() => false);
    res.json({ allowed: ok, dpo, email: ok ? req.user.email : undefined, raison: ok ? undefined : (!req.user?.email ? 'sans_email' : 'ni_admin_ni_beta') });
});

// Droits de l'application Microsoft 365 (la mise à la corbeille demande Mail.ReadWrite).
router.get('/mail/droits', garde(async (req, res) => {
    const roles = await mail.droits();
    res.json({ lecture: roles.includes('Mail.Read') || roles.includes('Mail.ReadWrite'), ecriture: roles.includes('Mail.ReadWrite') });
}));

router.post('/mail/carte', garde(async (req, res) => { mail.lancerCarte(req.user.email, req.user.username); res.json(mail.etatCarte(req.user.email, false)); }));
router.get('/mail/carte', garde(async (req, res) => { res.json(mail.etatCarte(req.user.email, req.query.donnees === '1')); }));
router.post('/mail/quai/vider', garde(async (req, res) => {
    res.json(await mail.viderQuai(req.user.email, req.body?.indices, Number(req.body?.attendu)));
}));

router.post('/mail/rgpd', garde(async (req, res) => {
    const mois = Math.min(Math.max(parseInt(req.body?.mois, 10) || 12, 1), 120);
    mail.lancerRgpd(req.user.email, mois, req.user.username);
    res.json(mail.etatRgpd(req.user.email));
}));
router.get('/mail/rgpd', garde(async (req, res) => { res.json(mail.etatRgpd(req.user.email)); }));
router.get('/mail/resume', garde(async (req, res) => { res.json(await mail.resumeMail(req.user.email, req.user.username)); }));

/**
 * Poste de l'agent vu par Studio IRS (préféré quand il est disponible) : matériel, disques, logiciels de bases de données.
 * hote = nom du poste, donné par l'agent local. Studio IRS ne fournit pas la liste des fichiers : elle vient de l'agent local.
 */
router.get('/poste', garde(async (req, res) => {
    const hote = String(req.query.hote || '').trim().toLowerCase();
    const cfg = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']).catch(() => null);
    if (!cfg || cfg.enabled === false || !hote) return res.json({ source: null, raison: !hote ? 'nom du poste inconnu' : 'Studio IRS non activé' });
    let postes;
    try { postes = await studioIrs.listDesktops(cfg); } catch (e) { return res.json({ source: null, raison: `Studio IRS : ${e.message}` }); }
    const p = postes.find((x) => [x.name, x.fqdn].some((n) => String(n || '').toLowerCase().split('.')[0] === hote));
    if (!p) return res.json({ source: null, raison: 'poste inconnu de Studio IRS' });
    const lire = async (r) => { try { return await studioIrs.read(cfg, studioIrs.browsePath(r, p.id)); } catch { return null; } };
    const [materiel, paquets] = await Promise.all([lire('hardware'), lire('packages')]);
    const liste = Array.isArray(paquets) ? paquets : paquets?.items || paquets?.packages || [];
    const bases = liste.filter((x) => /sql server|mysql|mariadb|postgres|oracle|sqlite|access database|access runtime|firebird|mongodb|filemaker|libreoffice base/i.test(String(x.name || x.display_name || '')))
        // Nom lisible : sans l'identifiant winget (« ARP\Machine\X64\… ») ni la langue (« - fr-fr »).
        .map((x) => ({
            nom: String(x.name || x.display_name).replace(/\s+ARP\\.*$/i, '').replace(/\s+-\s+[a-z]{2}-[a-z]{2}$/i, '').trim(),
            version: x.version || x.display_version || '',
            nouvelle: x.update_available && x.new_version ? x.new_version : null,
        }));
    res.json({ source: 'Studio IRS', poste: { nom: p.name, os: p.os, vu: p.lastSeenAt, agent: p.agentVersion }, materiel, logicielsBases: bases, nbLogiciels: liste.length });
}));

/**
 * Analyse du poste ou du lecteur I: terminée (agent local) : le MagApp le signale pour que l'agent reçoive une
 * notification. Une seule par analyse (cible + date de début) ; seulement des nombres.
 */
router.post('/notifier', garde(async (req, res) => {
    const cible = req.body?.cible;
    const debut = Number(req.body?.debut);
    if (!['poste', 'i'].includes(cible) || !Number.isFinite(debut) || debut <= 0) return res.status(400).json({ message: 'Analyse inconnue' });
    const n = (v) => Math.max(0, Math.min(1e7, Math.floor(Number(v) || 0)));
    const vigilances = n(req.body?.vigilances), sensibles = n(req.body?.sensibles);
    const lieu = cible === 'poste' ? 'votre ordinateur' : 'votre lecteur I:';
    const fait = await notifier(req.user.username, {
        cle: `${cible}:${debut}`, vue: cible,
        titre: `Del-Ivry : l’analyse de ${lieu} est prête`,
        texte: vigilances ? `${vigilances.toLocaleString('fr-FR')} document(s) avec des données personnelles${sensibles ? `, dont ${sensibles} sensible(s)` : ''}.` : 'Aucune donnée personnelle repérée. Ouvrez Del-Ivry pour faire le ménage.',
    });
    res.json({ ok: true, notifie: fait });
}));

/** Bilan chiffré de la dernière analyse du poste ou du lecteur I: (remis par la veille du MagApp) : pour le pilotage DPO / RSSI. */
router.post('/bilan', garde(async (req, res) => { res.json(await pilotage.enregistrerBilan(req.user, req.body)); }));

// ------------------------------------------------------------------ Pilotage DPO / RSSI
const gardeDpo = (fn) => garde(async (req, res) => {
    if (!(await pilotage.estDpo(req.user))) return res.status(403).json({ message: 'Réservé au DPO et au RSSI (liste dans /admin/magapp > Paramètres).' });
    await fn(req, res);
});
router.get('/dpo/postes', gardeDpo(async (req, res) => { res.json(await pilotage.postes()); }));
router.get('/dpo/serveurs', gardeDpo(async (req, res) => { res.json(await pilotage.serveurs(req.query.rafraichir === '1')); }));

module.exports = router;
