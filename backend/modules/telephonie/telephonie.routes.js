'use strict';
const express = require('express');
const router = express.Router();
const { authenticateAdmin } = require('../../shared/middleware');
const ctrl = require('./telephonie.controller');

// Statistiques téléphonie (taxation 8770) — réservé aux administrateurs.
router.get('/stats', authenticateAdmin, ctrl.getStats);
router.get('/numero', authenticateAdmin, ctrl.searchNumber);
// Paramétrage de la connexion à la taxation 8770 (enregistrée dans le SQLite de l'instance)
router.get('/config', authenticateAdmin, ctrl.getConfig);
router.post('/config/test', authenticateAdmin, ctrl.testConfig);
router.put('/config', authenticateAdmin, ctrl.saveConfig);

module.exports = router;
