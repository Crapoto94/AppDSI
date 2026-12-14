const express = require('express');
const router = express.Router();
const multer = require('multer');
const ctrl = require('./infra.controller');
const { authenticateJWT, authenticateAdmin } = require('../../shared/middleware');

// Fichier Excel de vérification RH Studio : lu en mémoire (pas de business
// logic serveur, juste parsing + renvoi des en-têtes/lignes au frontend).
const uploadExcel = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

router.use(authenticateJWT);

// ── Définitions d'API externes ─────────────────────────────────────
router.get('/apis',                authenticateAdmin, ctrl.listApis);
router.get('/apm-ha',              authenticateAdmin, ctrl.apmHa);
router.put('/apis/:key',           authenticateAdmin, ctrl.updateApi);
router.post('/apis/:key/test',     authenticateAdmin, ctrl.testApi);

// ── Synchronisations ───────────────────────────────────────────────
router.post('/sync/reseau',        authenticateAdmin, ctrl.syncReseau);

// ── Présence agents (RH Studio) ────────────────────────────────────
router.get('/agents/presence',     ctrl.agentPresence);
router.post('/agents/presence/parse-excel', uploadExcel.single('file'), ctrl.parseAgentsExcel);
router.post('/agents/presence/batch',       ctrl.verifyAgentsBatch);

// ── Onboarding RH Studio (formulaire de demande "Arrivée d'agent") ────────
router.post('/rh-studio/onboarding',        ctrl.createOnboarding);
router.get('/rh-studio/futurs-agents',      ctrl.listFutursAgents);
router.get('/rh-studio/agents/search',      ctrl.searchStudioAgents);

// ── Consultation Studio IRS (lecture seule, administrateurs : données de sécurité) ──
router.get('/studio-irs/browse/:group',           authenticateAdmin, ctrl.browseStudioIrs);
router.get('/studio-irs/browse/:group/:name',     authenticateAdmin, ctrl.browseStudioIrs);
router.get('/studio-irs/desktops/:id/:detail', authenticateAdmin, ctrl.browseStudioIrs);
// hôte : matériel (hardware) ou historique CPU 24 h (metrics)
router.get('/studio-irs/hosts/:id/:detail', authenticateAdmin, (req, res) => {
    req.params.detail = `host-${req.params.detail}`;
    return ctrl.browseStudioIrs(req, res);
});

module.exports = router;
