const { pool } = require('../shared/database');

const VERSION = '1.9.0';

const changes = [
  "<p><strong>Version 1.9</strong> — supervision externe Supext, nouvel outil Del-Ivry (BETA) dans le MagApp, cartographie du SI dans le Hub, tickets plus guidés (qualification, appels, prise en main à distance), méthode projets et pauses jeux en réunion de service.</p>",

  "### Supervision externe Supext (nouveau)",
  "• Le DSIHUB publie les feux de santé du SI pour Supext, tableau de bord hébergé hors du SI (supext.fbc.fr) qui reste consultable quand l'interne est tombé",
  "• Accès par une clé de périmètre « supext » uniquement, en lecture seule, via le relais DMZ ; agrégats sans adresse IP ni numéro de série",
  "• Indicateurs : réseau (switchs en direct), accès Internet, pare-feu, boucles, applications, API du hub, serveurs, postes, sauvegardes Veeam ONE, virtualisation, hyperviseur vSphere par nœud, bases de données, NAS, sécurité, certificats, comptes AD, postes allumés hors horaires, tickets",
  "• « Pourquoi » de chaque feu, chiffres par parc Ville / Écoles pour les courbes, listes nominatives réservées au mode expert de Supext",

  "### Del-Ivry dans le MagApp (nouveau, BETA)",
  "• Ménage et repérage des données sensibles (RGPD) dans la boîte mail, sur l'ordinateur et dans le lecteur I:",
  "• Détection des pièces d'identité, numéros fiscaux et de sécurité sociale, données de santé ou d'opinion seulement quand elles concernent des personnes",
  "• Quai de ménage, analyses en arrière-plan notifiées, aide et assistant « je veux… »",
  "• Pilotage DPO / RSSI : indicateurs globaux, bilan de chaque poste, serveurs de fichiers du DFS",

  "### Cartographie du SI (nouveau)",
  "• Cartographie dans le Hub (/cartographie), en remplacement de Mercator",
  "• Serveurs rattachés à Studio IRS : « déclaré » ou « vu dans Studio IRS », avec synthèse",

  "### Tickets",
  "• Qualification SSD obligatoire avant escalade, indicateur des escalades non qualifiées",
  "• Bouton « 📞 Appel » et appels tracés dans l'activité",
  "• Actions : quarantaine mail Sophos (via l'APM) et prise en main à distance, réservée aux admins et tracée",
  "• Présence en temps réel sur la feuille de qualification ; fiche en trois panneaux, feuille repliable",
  "• Guide du support consultable depuis la gestion des tickets, modifiable dans l'admin",
  "• KPI des tickets fermés par jour et par agent présent ; récapitulatif des résolus SSD / autres agents",

  "### Projets",
  "• Méthode projets fondée sur PRINCE2, consultable dans le Hub (/projets/guide), avec gabarits",
  "• Projets DG, alertes d'informations manquantes, DAT et DEX demandés à la clôture",

  "### Entretiens professionnels",
  "• Recherche d'un agent (évaluateur et évalués) pour les admins ; suppression d'une planification avec annulation de l'invitation Outlook",
  "• « Prévisualiser » le CREP rempli ; commentaires limités à la place réellement imprimée",

  "### Calendrier DSI",
  "• Dates d'arrivée et de départ modifiables ; absences SEDIT RH affichées sans motif et retirées de la présence",

  "### Réunions de service",
  "• Jeux de pause multijoueurs : Glouton, Pac-Man arcade, Mario Kart 64 (2 à 8 joueurs) ; « Admin jeux » pour choisir les jeux proposés",

  "### Réseau, infrastructure et MagApp",
  "• Switchs et liens lus en direct dans l'API Liens réseau, avec la date de l'information",
  "• API Ville : bascule automatique sur le serveur de secours de l'APM et retour au principal",
  "• Studio IRS joignable malgré son certificat auto-signé ; hôtes classés postes / serveurs / autres",
  "• MagApp : suivi de « Mes outils DSI » et activité d'un agent dans l'administration",
  "• Corrections : restauration SQL transactionnelle, image backend figée sur Alpine 3.21"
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
