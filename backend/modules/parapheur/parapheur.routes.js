const express = require('express');
const router = express.Router();
const multer = require('multer');
const controller = require('./parapheur.controller');
const { authenticateJWT } = require('../../shared/middleware');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// ─── API signature (jeton + identité vérifiée via le mécanisme magapp) ────────
// Accès public minimal + authentification des signataires extérieurs (OTP e-mail),
// déclarés AVANT la route paramétrée /public/:token.
router.get('/public/:token/access', controller.accessInfo);
router.post('/public/:token/email-otp/request', controller.requestEmailOtp);
router.post('/public/:token/email-otp/verify', controller.verifyEmailOtp);

router.get('/public/:token', controller.requireSigner, controller.getPublic);
router.get('/public/:token/signature-image', controller.requireSigner, controller.getPublicSignatureImage);
router.get('/public/:token/certificate', controller.requireSigner, controller.getPublicCertificate);
router.post('/public/:token/certificate', controller.requireSigner, upload.single('file'), controller.savePublicCertificate);
router.get('/public/:token/doc/:docId', controller.requireSigner, controller.getPublicDocument);
router.post('/public/:token/otp/request', controller.requireSigner, controller.requestOtp);
router.post('/public/:token/sign', controller.requireSigner, controller.sign);
router.post('/public/:token/rgs/start', controller.requireSigner, controller.rgsStart);
router.get('/public/:token/rgs/:jobId', controller.requireSigner, controller.rgsPoll);
router.post('/public/:token/rgs/:jobId/answer', controller.requireSigner, controller.rgsAnswer);
router.post('/public/:token/reject', controller.requireSigner, controller.reject);
// Assistant IA du signataire : analyse puis questions/réponses (internes uniquement, IA interne de la Ville)
router.get('/public/:token/ai-analysis/angles', controller.requireSigner, controller.aiAngles);
router.post('/public/:token/ai-analysis', controller.requireSigner, controller.aiAnalysisStart);
router.get('/public/:token/ai-analysis/jobs/:jobId', controller.requireSigner, controller.aiAnalysisPoll);
router.post('/public/:token/ai-analysis/:conversationId/messages', controller.requireSigner, controller.aiAnalysisAsk);

// ─── Vérification publique (QR code intégré aux PDF signés, sans auth) ────────
router.get('/verify/:token', controller.verifyPublic);
router.get('/verify/:token/doc/:docId', controller.verifyPublicDocument);
router.get('/verify/:token/preuves', controller.verifyEvidence);
router.get('/verify/:token/seal', controller.verifyPublicSeal);

// ─── API interne (JWT) ────────────────────────────────────────────────────────
// Routes spécifiques déclarées AVANT /:id
router.get('/all', authenticateJWT, controller.listAll);
router.get('/counts', authenticateJWT, controller.counts);
router.get('/a-signer', authenticateJWT, controller.listToSign);
router.get('/signes', authenticateJWT, controller.listSigned);
router.get('/eligible-secure', authenticateJWT, controller.eligibleSecure);
router.get('/agent-titre', authenticateJWT, controller.agentTitre);
router.get('/my-signature', authenticateJWT, controller.getMySignature);
router.get('/my-signature/image', authenticateJWT, controller.getMySignatureImage);
router.put('/my-signature', authenticateJWT, controller.saveMySignature);

router.get('/delegations', authenticateJWT, controller.listDelegations);
router.post('/delegations', authenticateJWT, controller.saveDelegation);
router.delete('/delegations/:id', authenticateJWT, controller.deleteDelegation);

router.get('/my-certificate', authenticateJWT, controller.getMyCertificate);
router.post('/my-certificate/test', authenticateJWT, controller.testMyCertificate);
router.post('/my-key-test/start', authenticateJWT, controller.myKeyTestStart);
router.get('/my-key-test/:jobId', authenticateJWT, controller.myKeyTestPoll);
router.post('/my-key-test/:jobId/answer', authenticateJWT, controller.myKeyTestAnswer);
router.get('/agent/info', authenticateJWT, controller.agentInfo);
router.get('/agent/download', authenticateJWT, controller.agentDownload);
router.post('/my-certificate', authenticateJWT, upload.single('file'), controller.saveMyCertificate);
router.delete('/my-certificate', authenticateJWT, controller.deleteMyCertificate);

// Administration des certificats P12
router.get('/certificates', authenticateJWT, controller.listCertificates);
router.delete('/certificates/:id', authenticateJWT, controller.deleteCertificateAdmin);
router.get('/admin/settings', authenticateJWT, controller.getSettings);
router.put('/admin/settings', authenticateJWT, controller.saveSettings);
router.post('/admin/tsa-test', authenticateJWT, controller.testTsa);
router.post('/admin/tsa-test-signature', authenticateJWT, controller.testTsaSignature);
router.post('/admin/rgs-test/start', authenticateJWT, controller.rgsTestStart);
router.get('/admin/rgs-test/:jobId', authenticateJWT, controller.rgsTestPoll);
router.post('/admin/rgs-test/:jobId/answer', authenticateJWT, controller.rgsTestAnswer);
router.get('/admin/ca', authenticateJWT, controller.getCa);
router.post('/admin/ca', authenticateJWT, controller.generateCa);
router.get('/admin/ca/cert', authenticateJWT, controller.downloadCa);
router.get('/signature-logs', authenticateJWT, controller.signatureLogs);
router.get('/security', authenticateJWT, controller.security);

router.get('/', authenticateJWT, controller.listCreated);
router.post('/', authenticateJWT, upload.fields([
    { name: 'documents', maxCount: 20 },
    { name: 'annexes', maxCount: 20 },
]), controller.create);

// Un dossier n'est lisible que par les personnes concernées (parapheur-acces.js).
const lecture = controller.autoriser('lecture'); const gestion = controller.autoriser('gestion');
router.get('/:id', authenticateJWT, lecture, controller.detail);
router.get('/:id/my-token', authenticateJWT, controller.myToken);
router.get('/:id/doc/:docId', authenticateJWT, lecture, controller.getDocument);
router.get('/:id/preuves', authenticateJWT, controller.evidence);
router.get('/:id/verify-seal', authenticateJWT, lecture, controller.verifySeal);
router.post('/:id/relance', authenticateJWT, gestion, controller.relance);
router.post('/:id/annuler', authenticateJWT, gestion, controller.cancel);
router.delete('/:id', authenticateJWT, controller.remove);

module.exports = router;
