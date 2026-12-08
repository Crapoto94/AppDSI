const express = require('express');
const router = express.Router();
const { authenticateFastControl } = require('../../shared/middleware');
const ctrl = require('./auto-actions.controller');
const { pgDb } = require('../../shared/database');
const studioIrs = require('../../shared/studio_irs');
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

// Postes Studio IRS pour la prise en main à distance (la session elle-même se fait dans Studio IRS).
router.get('/studio-irs/postes', async (req, res) => {
    try {
        const cfg = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']);
        if (!cfg || cfg.enabled === false) return res.status(503).json({ message: 'Studio IRS n’est pas activé (Admin → API externes)' });
        res.json(await studioIrs.listDesktops(cfg));
    } catch (e) {
        console.error('[STUDIO IRS] postes :', e.message);
        res.status(502).json({ message: 'Studio IRS ne répond pas ou refuse la clé' });
    }
});

// Démarre une prise en main : Studio IRS prépare la session (consentement demandé à l'utilisateur du poste),
// le navigateur l'ouvre ensuite par le websocket studioIrsRemote.WS_PATH.
router.post('/studio-irs/postes/:hostId/session', async (req, res) => {
    try {
        const { id, sessionId } = await studioIrsRemote.startSession(req.user, req.params.hostId, {
            control: req.body?.control !== false, reason: req.body?.reason || '',
        });
        res.json({ session: id, studioSessionId: sessionId, wsPath: studioIrsRemote.WS_PATH });
    } catch (e) {
        console.error('[STUDIO IRS] prise en main :', e.message);
        res.status(e.status || 502).json({ message: e.message });
    }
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
