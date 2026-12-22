const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const jwt = require('jsonwebtoken');
const ctrl = require('./projets.controller');
const planApp = require('./plan-applicatif');
const { authenticateJWT, authenticateAdmin, authenticateAdminOrPMO } = require('../../shared/middleware');
const { SECRET_KEY } = require('../../shared/config');

// Multer en memory storage - sauvegarde via storage service
const uploadDoc = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });
const uploadNote = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// Middleware that accepts token from query param or Authorization header
const authenticateJWTQuery = (req, res, next) => {
    const token = req.query.token || (req.headers.authorization || '').split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Token manquant' });
    jwt.verify(token, SECRET_KEY, (err, user) => {
        if (err) return res.status(403).json({ message: 'Token invalide' });
        req.user = user;
        next();
    });
};

// ============================================
// CRUD
// ============================================
router.get('/', authenticateJWT, ctrl.getAll);
router.get('/mes-projets', authenticateJWT, ctrl.getMesProjets);
router.get('/stats', authenticateJWT, ctrl.getStats);
router.get('/favoris', authenticateJWT, ctrl.getFavoris);
router.get('/user-services', authenticateJWT, ctrl.getUserServices);
router.get('/journal-global', authenticateJWT, ctrl.getJournalGlobal);
router.get('/planning-global', authenticateJWT, ctrl.getPlanningGlobal);
// Lecture seule des critères de notation (impression de la méthode projets)
router.get('/criteres-scoring', authenticateJWT, ctrl.getScoringConfig);
router.get('/admin/scoring-config', authenticateAdminOrPMO, ctrl.getScoringConfig);
router.get('/admin/types-documentaires', authenticateAdminOrPMO, ctrl.getTypesDocumentaires);
router.put('/admin/scoring-config', authenticateAdminOrPMO, ctrl.updateScoringConfig);
router.put('/admin/types-documentaires', authenticateAdminOrPMO, ctrl.updateTypesDocumentaires);
// Plan projet des applications (contrat « projet ↔ Hub ») : clés d'API rattachables à un projet (administrateur ou PMO)
router.get('/admin/cles-applications', authenticateAdminOrPMO, planApp.listerClesApplications);
router.get('/:id', authenticateJWT, ctrl.getById);
router.post('/', authenticateJWT, ctrl.create);
router.put('/:id', authenticateJWT, ctrl.update);
router.delete('/:id', authenticateJWT, ctrl.remove);
router.post('/:id/favoris', authenticateJWT, ctrl.ajouterFavori);
router.delete('/:id/favoris', authenticateJWT, ctrl.supprimerFavori);

// ============================================
// WORKFLOW
// ============================================
router.get('/:id/transitions', authenticateJWT, ctrl.getTransitionsPossibles);
router.post('/:id/transition', authenticateJWT, ctrl.effectuerTransition);
router.post('/:id/annuler', authenticateJWT, ctrl.annuler);
router.post('/:id/archiver', authenticateJWT, ctrl.archiver);
router.post('/:id/desarchiver', authenticateJWT, ctrl.desarchiver);
router.get('/:id/cloture', authenticateJWT, ctrl.getCloture);
router.put('/:id/cloture', authenticateJWT, ctrl.enregistrerCloture);
router.post('/:id/cloture/compte-rendu', authenticateJWT, uploadDoc.single('file'), ctrl.deposerCrCloture);
router.get('/:id/controles', authenticateJWT, ctrl.getControles);

// ============================================
// ROLES
// ============================================
router.post('/:id/roles', authenticateJWT, ctrl.ajouterRole);
router.delete('/:id/roles/:roleId', authenticateJWT, ctrl.supprimerRole);

// ============================================
// VISIBILITÉ
// ============================================
router.post('/:id/visibilite', authenticateJWT, ctrl.ajouterVisibilite);
router.delete('/:id/visibilite/:vid', authenticateJWT, ctrl.supprimerVisibilite);

// ============================================
// DOCUMENTS
// ============================================
router.post('/:id/documents', authenticateJWT, ctrl.creerDocument);
router.put('/:id/documents/:did/type', authenticateJWT, ctrl.updateDocumentType);
router.post('/:id/documents/versions/vrac', authenticateJWT, (req, res, next) => {
    // Dépôt d'un DOSSIER (frontend : ProjetDetail.tsx handleDrop, parcours récursif
    // webkitGetAsEntry) : peut facilement dépasser la limite précédente de 20 fichiers,
    // ce que multer rejette par une MulterError non interceptée ailleurs → 500 brut côté
    // client. On l'intercepte ici pour renvoyer un message exploitable, et on relève la
    // limite (200) qui n'a plus de raison d'être aussi basse pour ce cas d'usage.
    uploadDoc.array('files', 200)(req, res, (err) => {
        if (err) {
            const message = err.code === 'LIMIT_FILE_COUNT'
                ? 'Trop de fichiers dans le dossier déposé (200 maximum) — déposez-le en plusieurs fois.'
                : err.code === 'LIMIT_FILE_SIZE'
                    ? 'Un ou plusieurs fichiers dépassent la taille maximale autorisée (100 Mo).'
                    : `Échec de la lecture des fichiers déposés : ${err.message}`;
            return res.status(400).json({ error: message });
        }
        next();
    });
}, ctrl.uploadVersionsVrac);
router.get('/:id/documents', authenticateJWT, ctrl.getDocuments);
router.get('/:id/documents/controles', authenticateJWT, ctrl.getControlesDocuments);
router.get('/:id/documents/:did', authenticateJWT, ctrl.getDocumentDetail);
router.delete('/:id/documents/:did', authenticateJWT, ctrl.supprimerDocument);
router.post('/:id/documents/:did/versions', authenticateJWT, uploadDoc.single('file'), ctrl.uploadVersion);
router.get('/:id/documents/:did/versions/:vid/telecharger', authenticateJWT, ctrl.telechargerVersion);
router.get('/:id/documents/:did/versions/:vid/view', authenticateJWTQuery, ctrl.telechargerVersion);

// ============================================
// EXPLORATEUR DE DOCUMENTS (dossiers, typage libre — cf. projets.controller.js)
// Chemins distincts de /documents ci-dessus : aucune collision possible avec
// l'ancien système, aucun risque de casser son fonctionnement existant.
// ============================================
const explorerUploadHandler = (req, res, next) => {
    uploadDoc.array('files', 200)(req, res, (err) => {
        if (err) {
            const message = err.code === 'LIMIT_FILE_COUNT'
                ? 'Trop de fichiers (200 maximum) — déposez en plusieurs fois.'
                : err.code === 'LIMIT_FILE_SIZE'
                    ? 'Un ou plusieurs fichiers dépassent la taille maximale autorisée (100 Mo).'
                    : `Échec de la lecture des fichiers déposés : ${err.message}`;
            return res.status(400).json({ error: message });
        }
        next();
    });
};

router.get('/:id/explorateur/dossiers', authenticateJWT, ctrl.getExplorerFolders);
router.post('/:id/explorateur/dossiers', authenticateJWT, ctrl.createExplorerFolder);
router.delete('/:id/explorateur/dossiers/:folderId', authenticateJWT, ctrl.deleteExplorerFolder);
router.get('/:id/explorateur/dossiers/:folderId/chemin', authenticateJWT, ctrl.getExplorerFolderPath);
router.patch('/:id/explorateur/dossiers/:folderId/metadonnees-en-masse', authenticateJWT, ctrl.bulkSetFolderMetadata);

router.get('/:id/explorateur/fichiers', authenticateJWT, ctrl.getExplorerDocuments);
router.post('/:id/explorateur/fichiers', authenticateJWT, explorerUploadHandler, ctrl.uploadExplorerFiles);
router.post('/:id/explorateur/fichiers/zip', authenticateJWT, uploadDoc.single('file'), ctrl.uploadExplorerZip);
router.post('/:id/explorateur/fichiers/copier', authenticateJWT, ctrl.copyExplorerDocuments);
router.patch('/:id/explorateur/fichiers/:docId', authenticateJWT, ctrl.patchExplorerDocument);
router.get('/:id/explorateur/fichiers/:docId/versions', authenticateJWT, ctrl.listExplorerVersions);
router.delete('/:id/explorateur/fichiers/:docId', authenticateJWT, ctrl.deleteExplorerDocument);

router.get('/explorateur/fichiers/:docId/fichier', authenticateJWTQuery, ctrl.serveExplorerFile);
router.get('/explorateur/fichiers/:docId/apercu/msg', authenticateJWTQuery, ctrl.previewExplorerMsg);
router.get('/explorateur/fichiers/:docId/apercu/msg/pieces-jointes/:idx', authenticateJWTQuery, ctrl.previewExplorerMsgAttachment);
router.get('/explorateur/fichiers/:docId/apercu/docx', authenticateJWTQuery, ctrl.previewExplorerDocx);
router.get('/explorateur/fichiers/:docId/apercu/onlyoffice', authenticateJWTQuery, ctrl.previewExplorerOnlyOffice);
router.get('/explorateur/fichiers/:docId/edition/onlyoffice', authenticateJWTQuery, ctrl.previewExplorerOnlyOfficeEdit);
// Rappel du MOTEUR OnlyOffice (pas un agent) : authentifié par son propre JWT
// (verifierRappel dans shared/onlyoffice.js), jamais par authenticateJWTQuery.
router.post('/explorateur/fichiers/:docId/onlyoffice-callback', ctrl.onlyofficeCallback);
router.get('/explorateur/fichiers/:docId/apercu/xlsx', authenticateJWTQuery, ctrl.previewExplorerXlsx);
router.get('/explorateur/fichiers/:docId/apercu/pptx', authenticateJWTQuery, ctrl.previewExplorerPptx);
router.get('/explorateur/versions/:versionId/fichier', authenticateJWTQuery, ctrl.serveExplorerVersionFile);

router.get('/:id/explorateur/champs-metadonnees', authenticateJWT, ctrl.getExplorerMetadataFields);
router.post('/:id/explorateur/champs-metadonnees', authenticateJWT, ctrl.createExplorerMetadataField);
router.delete('/:id/explorateur/champs-metadonnees/:fieldId', authenticateJWT, ctrl.deleteExplorerMetadataField);

// ============================================
// SCORING
// ============================================
router.post('/:id/scores', authenticateJWT, ctrl.enregistrerScore);
router.get('/:id/scores', authenticateJWT, ctrl.getScores);
router.get('/:id/score-calcule', authenticateJWT, ctrl.getScoreCalcule);

// ============================================
// RÉUNIONS LIÉES
// ============================================
router.get('/:id/reunions', authenticateJWT, ctrl.getReunionsLiees);
router.post('/:id/reunions', authenticateJWT, ctrl.lierReunion);
router.delete('/:id/reunions/:rid', authenticateAdminOrPMO, ctrl.delierReunion);

// ============================================
// REVUES DE PROJETS LIÉES
// ============================================
router.get('/:id/revues', authenticateJWT, ctrl.getRevuesLiees);

// ============================================
// JOURNAL
// ============================================
router.get('/:id/journal', authenticateJWT, ctrl.getJournal);
router.post('/:id/journal', authenticateJWT, uploadDoc.single('file'), ctrl.ajouterEntreeJournal);
// Modification/suppression : réservées à l'auteur de l'entrée ou à un admin/PMO
// (vérifié dans le contrôleur, qui a besoin de charger l'entrée pour connaître son auteur).
router.put('/:id/journal/:journalId', authenticateJWT, uploadDoc.single('file'), ctrl.modifierEntreeJournal);
router.delete('/:id/journal/:journalId', authenticateJWT, ctrl.supprimerEntreeJournal);

// ============================================
// INDICATEURS
// ============================================
router.get('/:id/indicateurs', authenticateJWT, ctrl.getIndicateurs);
router.post('/:id/indicateurs', authenticateJWT, ctrl.ajouterIndicateur);

// ============================================
// NOTIFICATIONS
// ============================================
router.get('/:id/notifications', authenticateJWT, ctrl.getNotifications);

// ============================================
// PLANNING / TÂCHES
// ============================================
// Risques et arbitrages du projet (saisis ici ou synchronisés depuis une application Vibe).
require('./risques-arbitrages').monter(router, authenticateJWT);

// Planning synchronisé depuis une application Vibe (source, M0, date de lancement, dernière synchronisation).
router.get('/:id/planning-synchro', authenticateJWT, async (req, res) => {
    try {
        const r = await require('../../shared/database').pool.query(
            `SELECT planning_source AS source, planning_application AS application, to_char(planning_reference, 'YYYY-MM-DD') AS reference,
                    to_char(planning_lancement, 'YYYY-MM-DD') AS lancement, planning_synchro_le AS synchro_le FROM projets.projets WHERE id = $1`, [Number(req.params.id)]);
        res.json(r.rows[0]?.source ? r.rows[0] : null);
    } catch (e) { res.json(null); }
});
router.get('/:id/taches', authenticateJWT, ctrl.getTaches);
router.post('/:id/taches', authenticateJWT, ctrl.ajouterTache);
router.put('/:id/taches/:tacheId', authenticateJWT, ctrl.updateTache);
router.delete('/:id/taches/:tacheId', authenticateJWT, ctrl.supprimerTache);

// ============================================
// PLANNING / JALONS
// ============================================
router.get('/:id/jalons', authenticateJWT, ctrl.getJalons);
router.post('/:id/jalons', authenticateJWT, ctrl.ajouterJalon);
router.put('/:id/jalons/:jalonId', authenticateJWT, ctrl.updateJalon);
router.delete('/:id/jalons/:jalonId', authenticateJWT, ctrl.supprimerJalon);

// ============================================
// PLANNING / GROUPES
// ============================================
router.get('/:id/groupes-taches', authenticateJWT, ctrl.getGroupesTaches);
router.post('/:id/groupes-taches', authenticateJWT, ctrl.ajouterGroupeTaches);
router.delete('/:id/groupes-taches/:groupeId', authenticateJWT, ctrl.supprimerGroupeTaches);

// ============================================
// DÉPENDANCES
// ============================================
router.get('/:id/dependances', authenticateJWT, ctrl.getDependances);
router.post('/:id/dependances', authenticateJWT, ctrl.ajouterDependance);
router.delete('/:id/dependances/:depId', authenticateJWT, ctrl.supprimerDependance);
router.get('/:id/verifier-dependances', authenticateJWT, ctrl.verifierDependances);

// ============================================
// ATTENDUS DOCUMENTAIRES PAR PROJET
// ============================================
router.get('/:id/attendus', authenticateJWT, ctrl.getAttendus);
router.put('/:id/attendus', authenticateJWT, ctrl.setAttendus);

// ============================================
// TÂCHES AGRÉGÉES (réunions + standalone)
// ============================================
router.get('/:id/taches-agregees', authenticateJWT, ctrl.getTachesAgregees);
router.put('/:id/taches-agregees/:taskId', authenticateJWT, ctrl.acquitterTacheAgregee);
router.delete('/:id/taches-agregees/:taskId', authenticateJWT, ctrl.supprimerTacheAgregee);
router.post('/:id/taches-agregees/:taskId/notes', authenticateJWT, ctrl.ajouterNoteTache);
router.post('/:id/taches-agregees/:taskId/notes/file', authenticateJWT, uploadNote.single('file'), ctrl.ajouterNoteFichier);
router.get('/:id/taches-agregees/:taskId/notes/:noteIdx/file', authenticateJWT, ctrl.telechargerNoteFichier);
router.delete('/:id/taches-agregees/:taskId/notes/:noteIdx', authenticateJWT, ctrl.supprimerNoteTache);
router.post('/:id/taches-standalone', authenticateJWT, ctrl.ajouterTacheStandalone);
router.put('/:id/taches-standalone/:tid', authenticateJWT, ctrl.updateTacheStandalone);
router.delete('/:id/taches-standalone/:tid', authenticateJWT, ctrl.supprimerTacheStandalone);

// ============================================
// COMITÉS
// ============================================
router.get('/:id/comites', authenticateJWT, ctrl.getComites);
router.post('/:id/comites', authenticateJWT, ctrl.ajouterComite);
router.put('/:id/comites/:comiteId', authenticateJWT, ctrl.updateComite);
router.delete('/:id/comites/:comiteId', authenticateJWT, ctrl.supprimerComite);
router.post('/:id/comites/:comiteId/membres', authenticateJWT, ctrl.ajouterMembreComite);
router.delete('/:id/comites/:comiteId/membres/:membreId', authenticateJWT, ctrl.supprimerMembreComite);

// ============================================
// ÉTAPES PROJET
// ============================================
router.get('/:id/etapes', authenticateJWT, ctrl.getEtapes);
router.put('/:id/etapes', authenticateJWT, ctrl.toggleEtape);

// ============================================
// APPLICATIONS
// ============================================
router.get('/admin/apps/search', authenticateJWT, ctrl.searchApps);
router.get('/:id/applications', authenticateJWT, ctrl.getApplications);
router.post('/:id/applications', authenticateJWT, ctrl.ajouterApplication);
router.delete('/:id/applications/:appId', authenticateJWT, ctrl.supprimerApplication);
router.get('/:id/compteurs', authenticateJWT, ctrl.getCompteurs);

// ============================================
// PLAN DE L'APPLICATION (copie en lecture seule envoyée par l'application rattachée)
// ============================================
router.get('/:id/plan-applicatif', authenticateJWT, planApp.lirePlanPourProjet);
router.get('/:id/documents-applicatifs', authenticateJWT, planApp.lireDocumentsPourProjet);
router.post('/:id/cles-applications', authenticateAdminOrPMO, (req, res) => planApp.rattacherCle(req, res, ctrl.ajouterJournal));
router.delete('/:id/cles-applications/:keyId', authenticateAdminOrPMO, (req, res) => planApp.detacherCle(req, res, ctrl.ajouterJournal));

// ============================================
// MINI-PROJET
// ============================================
router.patch('/:id/toggle-mini', authenticateJWT, ctrl.toggleMiniProjet);
router.patch('/:id/toggle-vibecoding', authenticateJWT, ctrl.toggleVibecoding);
router.patch('/:id/toggle-regroupement', authenticateJWT, ctrl.toggleRegroupement);

// ============================================
// PMO AGENTS
// ============================================
router.get('/pmo/agents', authenticateJWT, ctrl.getPmoAgents);
router.post('/pmo/agents', authenticateJWT, ctrl.addPmoAgent);
router.delete('/pmo/agents/:assignmentId', authenticateJWT, ctrl.removePmoAgent);
router.get('/pmo/org-units', authenticateJWT, ctrl.getOrgUnits);

// ============================================
// USER → SERVICES AUTORISÉS
// ============================================
router.post('/admin/batch-update-service-pilote', authenticateAdmin, ctrl.batchUpdateServicePilote);

// ============================================
// CHEFS DE PROJET → SERVICES
// ============================================
router.post('/admin/chefs-projets/register', authenticateAdminOrPMO, ctrl.registerChefProjet);
router.post('/admin/chefs-projets/add', authenticateAdminOrPMO, ctrl.addChefProjetService);
router.delete('/admin/chefs-projets/:id', authenticateAdminOrPMO, ctrl.removeChefProjetService);
router.get('/admin/chefs-projets', authenticateAdminOrPMO, ctrl.listChefsProjets);

module.exports = router;
