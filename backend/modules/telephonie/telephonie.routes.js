'use strict';
const express = require('express');
const router = express.Router();
const { authenticateAdmin } = require('../../shared/middleware');
const ctrl = require('./telephonie.controller');

// Statistiques téléphonie (taxation 8770) — réservé aux administrateurs.
router.get('/stats', authenticateAdmin, ctrl.getStats);
router.get('/numero', authenticateAdmin, ctrl.searchNumber);

module.exports = router;
