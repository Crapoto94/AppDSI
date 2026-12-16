const express = require('express');
const router = express.Router();
const ctrl = require('./ccd.controller');
const { authenticateJWT, requireModuleAdmin } = require('../../shared/middleware');

// Tuile privée : réservée aux administrateurs et aux comptes auxquels la tuile « Supervision CCD » a été attribuée.
router.use(authenticateJWT, requireModuleAdmin('ccd'));

router.get('/state', ctrl.state);
router.get('/version', ctrl.version);
router.get('/settings', ctrl.getSettings);
router.put('/settings', ctrl.putSettings);
router.post('/resync', ctrl.resync);

module.exports = router;
