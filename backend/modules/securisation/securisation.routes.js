const express = require('express');
const router = express.Router();
const ctrl = require('./securisation.controller');
const { authenticateJWT, requireModuleAdmin } = require('../../shared/middleware');

// Données sensibles : lecture comme écriture réservées aux administrateurs et aux comptes
// auxquels la tuile « Plan de sécurisation » a été attribuée.
router.use(authenticateJWT, requireModuleAdmin('securisation'));

router.get('/', ctrl.getAll);
router.get('/version', ctrl.version);
router.post('/chantiers', ctrl.create);
router.put('/chantiers/:id', ctrl.update);
router.delete('/chantiers/:id', ctrl.remove);
router.get('/chantiers/:id/suivis', ctrl.getSuivis);

module.exports = router;
