// API des applications (socle VibeCore) : lecture de leur projet du Hub et dépôt de la copie de leur plan projet.
// Contrat « projet ↔ Hub » v1 — voir plan-applicatif.js.
//
// Authentification : clé d'API du Hub dans l'en-tête X-API-Key (ou Authorization: Bearer dsk_…).
// L'autorisation vient du RATTACHEMENT de la clé à un projet (fiche projet › Plan de l'application), quels que soient
// le périmètre et la permission de la clé : la passerelle apiKeyGate laisse passer /api/apps/* sans les vérifier.
const express = require('express');
const router = express.Router();
const { authenticateApiKey } = require('../../shared/middleware');
const plan = require('./plan-applicatif');

// Ces routes n'acceptent QUE des clés d'API (pas de session utilisateur).
const cleObligatoire = (req, res, next) => authenticateApiKey(req, res, () => {
    if (!req.apiKey) return res.status(401).json({ error: 'Clé API requise (en-tête X-API-Key)' });
    next();
});

/**
 * @openapi
 * /api/apps/projet:
 *   get:
 *     tags: [Applications Vibe]
 *     summary: Projet du Hub rattaché à la clé de l'application
 *     description: Contrat « projet ↔ Hub » v1. La clé doit être rattachée à un projet (fiche projet › Plan de l'application), quel que soit son périmètre.
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200: { description: "{ id, code, intitule, statut, chef_projet, portefeuille, url }" }
 *       404: { description: Clé rattachée à aucun projet }
 * /api/apps/projet/plan:
 *   put:
 *     tags: [Applications Vibe]
 *     summary: Dépôt de la copie du plan projet de l'application (lecture seule dans le Hub)
 *     description: Corps du contrat v1 (contrat = 1, phases, etapes, instances, reunions, arbitrages, risques, communication) ; champs inconnus ignorés ; 20 dernières copies conservées.
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200: { description: "{ ok: true, recu_le }" }
 *       400: { description: Corps invalide (contrat, tableau attendu, date) }
 *       404: { description: Clé rattachée à aucun projet }
 *       413: { description: Plan trop volumineux }
 */
router.get('/projet', cleObligatoire, plan.lireProjetPourApplication);
router.put('/projet/plan', cleObligatoire, plan.recevoirPlan);

module.exports = router;
