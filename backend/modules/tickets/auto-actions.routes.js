const express = require('express');
const router = express.Router();
const { authenticateFastControl, isAdminLike } = require('../../shared/middleware');
const ctrl = require('./auto-actions.controller');
const studioIrsRemote = require('../../shared/studio_irs_remote');
const sophos = require('../../shared/sophos_central');

router.use(authenticateFastControl);

router.get('/settings',           ctrl.getSettings);
router.post('/settings',          ctrl.saveSettings);
router.get('/beneficiaires',      ctrl.getBeneficiaires);
router.post('/password-sms',      ctrl.sendPasswordSms);
router.get('/ad-search',          ctrl.searchAdUsers);
router.get('/ad-user-status',     ctrl.getAdUserStatus);
router.post('/ad-user-toggle',           ctrl.toggleAdUser);
router.post('/ad-user-unlock',           ctrl.unlockAdUser);
router.post('/ad-user-force-pwd-change', ctrl.forceAdPwdChange);
router.post('/trigger-sync',             ctrl.triggerSync);
router.post('/password-change-ticket',   ctrl.changePasswordTicket);

// ── Prise en main à distance (IRS) ────────────────────────────────────────────────────────────────
// Ouverte à toute personne ayant accès à /tickets (contrôle authenticateFastControl du routeur) : chaque demande est
// faite au nom de l'agent connecté, journalisée par IRS et par le DSIHub. Le registre reste réservé aux administrateurs.
const adminHub = (req, res, next) => (isAdminLike(req.user)
    ? next()
    : res.status(403).json({ message: 'Le registre des prises en main est réservé aux administrateurs du DSIHub' }));

// Recherche de postes Windows pour la prise en main (clé API IRS de prise en main) : ?q=PO22202
router.get('/studio-irs/postes', async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        if (q.length < 2) return res.json([]);
        res.json(await studioIrsRemote.chercherPostes(q, 50));
    } catch (e) {
        console.error('[STUDIO IRS] postes :', e.message);
        res.status(e.status || 502).json({ message: e.message });
    }
});

// État de prise en main des postes (icône à côté des noms de PC dans /parc et /tickets) : ?noms=PC1,PC2…
router.get('/studio-irs/etat', async (req, res) => {
    try { res.json(await studioIrsRemote.etatPostes(String(req.query.noms || '').split(','))); }
    catch (e) { console.error('[STUDIO IRS] état des postes :', e.message); res.status(502).json({ message: e.message }); }
});

// Registre des prises en main (qui, quel poste, quand, motif, réponse de l'utilisateur, durée).
router.get('/studio-irs/registre', adminHub, async (req, res) => {
    try { res.json(await studioIrsRemote.registre(req.query)); }
    catch (e) { console.error('[STUDIO IRS] registre :', e.message); res.status(500).json({ message: e.message }); }
});

// Démarre une prise en main : IRS ouvre la session au nom de l'agent connecté (consentement demandé à l'utilisateur
// du poste) et renvoie un lien de visionneuse à usage unique, valable 60 s, que le navigateur affiche dans un cadre.
router.post('/studio-irs/postes/:hostId/session', async (req, res) => {
    try {
        const s = await studioIrsRemote.startSession(req.user, req.params.hostId, {
            control: req.body?.control !== false, reason: req.body?.reason || '', hostName: req.body?.hostName || '', ticketId: req.body?.ticketId || null,
            clientIp: String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim() || null,
        });
        res.json(s);
    } catch (e) {
        console.error('[STUDIO IRS] prise en main :', e.message);
        res.status(e.status && e.status < 500 ? e.status : 502).json({ message: e.message });
    }
});

// Suivi de la session (état remonté par la visionneuse IRS au navigateur) pour tenir le registre.
router.post('/studio-irs/sessions/:logId/etat', async (req, res) => {
    try { res.json(await studioIrsRemote.suivreSession(req.user, req.params.logId, req.body || {})); }
    catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});

// ── Quarantaine e-mail Sophos Central ────────────────────────────────
router.get('/sophos/quarantine', async (req, res) => {
    try { res.json(await sophos.searchQuarantine(req.query)); }
    catch (e) { console.error('[SOPHOS] quarantaine :', e.message); res.status(e.status || 502).json({ message: e.message }); }
});
router.post('/sophos/quarantine/release', async (req, res) => {
    try { res.json(await sophos.releaseMessages(req.user, req.body || {})); }
    catch (e) { console.error('[SOPHOS] délivrance :', e.message); res.status(e.status || 502).json({ message: e.message }); }
});
router.post('/sophos/quarantine/delete', async (req, res) => {
    try { res.json(await sophos.deleteMessages(req.user, req.body || {})); }
    catch (e) { console.error('[SOPHOS] suppression :', e.message); res.status(e.status || 502).json({ message: e.message }); }
});

module.exports = router;
