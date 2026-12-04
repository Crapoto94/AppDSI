const { pool } = require('../shared/database');

const VERSION = '1.8.0';

const changes = [
  "<p><strong>Version 1.8</strong> — nouveau module Plan de sécurisation, clôture guidée des projets, abandon des tâches, réponses aux tickets réaménagées, délégation dans les entretiens professionnels, guide de survie numérique et de nombreux correctifs.</p>",

  "### Plan de sécurisation (nouveau)",
  "• Suivi des chantiers de cybersécurité : statut, avancement, priorité, échéances, jalons, blocages et historique",
  "• Chantiers en brouillon à valider, exclus des indicateurs et de la couverture",
  "• Correspondance avec les 20 objectifs du référentiel ReCyF de l'ANSSI (NIS2, document de travail), avec les objectifs non couverts",
  "• Vue radiale (sunburst) par pilier, objectif et chantier",
  "• Entité en lead et entités concernées, avec le rôle de chacune ; filtres par priorité, statut, entité et recherche par agent",
  "• Indicateurs de contrôle par chantier avec méthode d'obtention, cible, fréquence et dernière valeur",
  "• Widgets au tableau de bord ; accès réservé",

  "### Projets",
  "• Clôture guidée, phases et avancement automatique, regroupements, pause et annulation",
  "• Service pilote limité à la DSI, services associés choisis dans l'organigramme",
  "• « Mes lots » classés dans « Mes projets », bandes de couleur et priorité en étoiles",

  "### Tickets et tâches",
  "• Zone de réponse réaménagée, suivi des envois, résolutions affichées comme messages dans l'activité",
  "• Abandon d'une tâche avec motif ; tâches ouvertes à traiter à la clôture d'un ticket",
  "• Corrections : groupement de tickets, calendriers proposés dans le chat, enregistrement des suivis",

  "### Entretiens professionnels",
  "• Délégation d'actions entre pairs (rendez-vous, saisie, impression, validation), avec journal « X pour Y »",
  "• Guide de l'agent évalué joint à la convocation ; rappels par e-mail désactivables",
  "• Corrections : date de convocation, calendrier et dates aberrantes, plein écran, invitation Outlook, cadre des objectifs du service",

  "### Réunions de service",
  "• Charge restante par groupe et par service (tickets et tâches)",
  "• Modification du titre, de la date et du mode d'une réunion",
  "• Pac-Man multijoueur, scores Tetris et classement des victoires",

  "### Finances, contrats et consommables",
  "• Virements de crédits : périmètre, espace de traitement dans le MagApp, recherche des agents dans l'annuaire",
  "• Consommables : responsables avec récapitulatif du matin (demandes à valider comprises), stock par référence, prise en stock",
  "• Corrections : budget (factures à traiter, lignes du budget choisi), création de contrat, rattachement à une commande",

  "### MagApp",
  "• Guide de survie numérique : envoi, mise à jour, visionneuse avec sommaire, avis sur 4 étoiles, comptage des ouvertures",

  "### Général et administration",
  "• Formulaires : fermeture avec Échap et validation avec Ctrl+Entrée",
  "• Ajout d'un agent depuis l'annuaire ; emplacements des mentions et dates au Parapheur",
  "• Calendrier DSI : absences des agents sans matricule, demi-journées et absences en heures",
  "• Journal des changements de structure de la base et des suppressions de tickets"
];

(async () => {
  try {
    const releaseDate = new Date().toLocaleDateString('fr-FR');
    const existing = await pool.query('SELECT id FROM hub.changelog_versions WHERE version = $1 ORDER BY id DESC LIMIT 1', [VERSION]);
    const res = existing.rows.length > 0
      ? await pool.query('UPDATE hub.changelog_versions SET release_date = $1, changes = $2 WHERE id = $3 RETURNING id, version, release_date', [releaseDate, JSON.stringify(changes), existing.rows[0].id])
      : await pool.query('INSERT INTO hub.changelog_versions (version, release_date, changes) VALUES ($1, $2, $3) RETURNING id, version, release_date', [VERSION, releaseDate, JSON.stringify(changes)]);
    console.log('Version enregistrée :', res.rows[0]);
  } catch (e) {
    console.error('ERR', e.message);
    process.exitCode = 1;
  }
  await pool.end();
})();
