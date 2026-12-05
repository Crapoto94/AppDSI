const express = require('express');
const multer = require('multer');
const router = express.Router();
const { authenticateJWT } = require('../../shared/middleware');
const c = require('./carto.controller');
const sect = require('./carto.secteurs');
const acc = require('./carto.accounts')(c);
const ctr = require('./carto.contracts')(c);
const irs = require('./carto.irs')(c);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 80 * 1024 * 1024 } });

// Cartographie du SI : lecture pour les administrateurs du module et les chefs de projet applicatifs (MagApp),
// écriture fine contrôlée dans le contrôleur (un CdP modifie ses applications et leurs composants).
router.use(authenticateJWT, c.requireRead);

router.get('/meta', c.meta);
router.get('/version', c.version);
router.get('/graph', c.graph);
router.get('/stats', c.stats);
router.get('/journal', c.journalAll);
router.get('/magapp-apps', c.magappApps);

router.get('/objects', c.list);
router.post('/objects', c.create);
router.get('/objects/:id', c.get);
router.put('/objects/:id', c.update);
router.post('/objects/:id/archive', c.archive);
router.post('/objects/:id/notes', c.addNote);
router.get('/objects/:id/impact', c.impact);
router.delete('/objects/:id', c.requireAdmin, c.remove);
// comptes d'une application (mot de passe chiffré, consultation tracée)
// contrats (module /contrats) liés à une application
router.get('/contracts/search', ctr.search);
router.get('/objects/:id/contracts', ctr.list);
router.post('/objects/:id/contracts', ctr.link);
router.delete('/objects/:id/contracts/:contratId', ctr.unlink);
// serveurs ↔ hôtes Studio IRS (rattachement, OS repris de Studio IRS, cohérence)
router.get('/irs/coherence', irs.coherence);
router.get('/irs/statuts', irs.statuts);
router.get('/irs/hosts', irs.search);
router.post('/irs/create', c.requireAdmin, irs.create);
router.get('/objects/:id/irs', irs.get);
router.put('/objects/:id/irs', irs.set);
router.get('/account-kinds', acc.kinds);
router.get('/objects/:id/accounts', acc.list);
router.post('/objects/:id/accounts', acc.create);
router.put('/accounts/:accountId', acc.update);
router.delete('/accounts/:accountId', acc.remove);
router.post('/accounts/:accountId/reveal', acc.reveal);

router.post('/links', c.createLink);
router.put('/links/:id', c.updateLink);
router.delete('/links/:id', c.deleteLink);

router.get('/documents', c.documents);
router.post('/documents', upload.single('file'), c.addDocument);
router.get('/documents/:id/file', c.serveDocument);
router.delete('/documents/:id', c.deleteDocument);

// Positions des nœuds des vues graphiques
router.get('/layouts/:key', c.getLayout);
router.put('/layouts/:key', c.saveLayout);

// Vue « Par secteur d'activité » (schémas PowerPoint de domaine)
router.get('/secteurs', sect.list);
router.get('/secteurs/categories', sect.categories);
router.get('/secteurs/coherence', sect.coherence);
router.post('/secteurs/fix', (req, res) => sect.fixObject(req, res, c));
router.post('/secteurs/import', c.requireAdmin, upload.array('files', 30), sect.import);
router.post('/secteurs/rematch', c.requireAdmin, sect.rematchRoute);
router.get('/secteurs/:id', sect.get);
router.put('/secteurs/:id/nodes/:el', (req, res) => sect.updateNode(req, res, c.access));
const requireEditor = (req, res, next) => c.access(req).then((a) => (a.admin || a.cdpApps.size > 0 ? next() : res.status(403).json({ message: 'Réservé à la DSI.' }))).catch(next);
router.post('/secteurs', requireEditor, sect.create);
router.post('/secteurs/:id/sync-flows', requireEditor, sect.syncFlows);
router.post('/secteurs/:id/actors', requireEditor, sect.createActors);
router.delete('/secteurs/:id', c.requireAdmin, sect.remove);

router.post('/import/mercator', c.requireAdmin, c.importMercator);
router.get('/imports', c.requireAdmin, c.imports);
router.post('/sync/magapp', c.requireAdmin, c.syncMagapp);
router.get('/export', c.requireAdmin, c.exportAll);

module.exports = router;
