const express = require('express');
const router = express.Router();
const consommablesController = require('./consommables.controller');
const designationImagesController = require('./designation-images.controller');
const { authenticateJWT, authenticateAdmin, authenticateConsommablesAdmin } = require('../../shared/middleware');
const multer = require('multer');

// Configuration multer pour les images — memoryStorage : le buffer est écrit
// via le service de stockage unifié (shared/storage.js, cf. skill « ged »),
// pas de fichier temporaire sur disque.
const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    const allowedMimes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Type de fichier non autorisé. Utilisez PNG, JPEG ou WebP.'));
    }
  },
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB max
});

// Pièces jointes de commande (BL, factures, photos, scans…) : tous types utiles,
// 20 Mo par fichier, 10 fichiers max.
const uploadDocs = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 10 },
});

// Admin: Import des données depuis Excel
router.post('/import', authenticateConsommablesAdmin, consommablesController.importFromExcel);

// Test route sans authentification
router.get('/test', (req, res) => {
  res.json({ message: 'Consommables API is working' });
});

// Route de diagnostic du token
router.get('/debug/token', (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  console.log('[Debug] Token present:', !!token);
  console.log('[Debug] Auth header:', req.headers.authorization?.substring(0, 50));

  if (!token) {
    return res.json({
      status: 'error',
      message: 'Token manquant dans le header Authorization',
      expected_format: 'Authorization: Bearer YOUR_TOKEN'
    });
  }

  try {
    const jwt = require('jsonwebtoken');
    const { SECRET_KEY } = require('../../shared/config');
    const decoded = jwt.verify(token, SECRET_KEY);
    res.json({
      status: 'valid',
      message: 'Token valide ✅',
      user: decoded,
      expiry: new Date(decoded.exp * 1000).toISOString()
    });
  } catch (error) {
    res.json({
      status: 'invalid',
      message: 'Token invalide ou expiré ❌',
      error: error.message,
      suggestion: 'Reconnectez-vous pour obtenir un nouveau token'
    });
  }
});

// Routes authentifiées
router.get('/pending-count', consommablesController.getPendingCount);
router.get('/org-directions', authenticateJWT, consommablesController.getOrgDirections);
router.get('/org-services/:directionCode', authenticateJWT, consommablesController.getOrgServices);
router.get('/ecoles', authenticateJWT, consommablesController.getEcoles);
router.get('/types', authenticateJWT, consommablesController.getTypes);
router.get('/designations/:typeId', authenticateJWT, consommablesController.getDesignations);
router.get('/articles/:typeId', authenticateJWT, consommablesController.getArticles);
router.get('/requests', authenticateJWT, consommablesController.getRequests);
router.get('/requests/all', authenticateJWT, consommablesController.getAllRequestsForUsers);
router.get('/requests/:requestId/documents', authenticateJWT, consommablesController.getRequestDocuments);
router.post('/requests', authenticateJWT, consommablesController.createRequest);

// Responsables des consommables (destinataires du récap matinal)
router.get('/admin/managers', authenticateConsommablesAdmin, consommablesController.getManagers);
router.post('/admin/managers', authenticateConsommablesAdmin, consommablesController.addManager);
router.post('/admin/managers/send-recap', authenticateConsommablesAdmin, consommablesController.sendRecapNow);
router.delete('/admin/managers/:managerId', authenticateConsommablesAdmin, consommablesController.deleteManager);

// Routes admin - Gestion des demandes
router.put('/admin/:requestId/stock', authenticateConsommablesAdmin, consommablesController.setRequestStock);
router.get('/admin/all', authenticateJWT, consommablesController.getAllRequests);
router.get('/admin/:requestId/ticket-draft', authenticateConsommablesAdmin, consommablesController.getTicketDraft);
router.post('/admin/:requestId/create-ticket', authenticateConsommablesAdmin, consommablesController.createTicketFromRequest);
router.post('/admin/:requestId/send-ar', authenticateConsommablesAdmin, consommablesController.sendOrderAck);
router.post('/admin/:requestId/attachments', authenticateConsommablesAdmin, uploadDocs.array('files', 10), consommablesController.uploadRequestAttachments);
router.put('/admin/:requestId/info', authenticateConsommablesAdmin, consommablesController.updateRequestInfo);
router.put('/admin/:requestId/status', authenticateConsommablesAdmin, consommablesController.updateRequestStatus);
router.delete('/admin/:requestId', authenticateConsommablesAdmin, consommablesController.deleteRequest);
router.put('/admin/:requestId', authenticateConsommablesAdmin, consommablesController.updateRequest);
router.post('/admin/:requestId/archive', authenticateConsommablesAdmin, consommablesController.archiveRequest);
router.get('/requests/to-order', authenticateConsommablesAdmin, consommablesController.getRequestsToOrder);

// Routes admin - Gestion du catalogue
router.get('/admin/catalog/all', authenticateConsommablesAdmin, consommablesController.getAllArticles);
router.get('/admin/catalog/:typeId', authenticateConsommablesAdmin, consommablesController.getArticlesByType);
router.post('/admin/catalog/add', authenticateConsommablesAdmin, consommablesController.addArticle);
router.put('/admin/catalog/:articleId', authenticateConsommablesAdmin, consommablesController.updateArticle);
router.delete('/admin/catalog/:articleId', authenticateConsommablesAdmin, consommablesController.deleteArticle);
router.post('/admin/catalog/bulk-add', authenticateConsommablesAdmin, consommablesController.bulkAddArticles);

// Routes pour les images des désignations
// /images (liste complète) est accessible à tout utilisateur connecté — la
// désignation/imprimante est choisie pendant la création d'une demande par
// n'importe quel agent, pas seulement les admins consommables. /admin/images/all
// reste réservé à la page d'administration (upload/suppression).
router.get('/images', authenticateJWT, designationImagesController.getAllImages);
router.get('/images/:designation', authenticateJWT, designationImagesController.getDesignationImage);
router.get('/admin/images/all', authenticateConsommablesAdmin, designationImagesController.getAllImages);
router.post('/admin/images/upload', authenticateConsommablesAdmin, upload.single('image'), designationImagesController.uploadImage);
router.delete('/admin/images/:imageId', authenticateConsommablesAdmin, designationImagesController.deleteImage);

module.exports = router;
