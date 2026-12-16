/**
 * Registre des « vrais modules » de l'application.
 *
 * Source de vérité unique pour le paramétrage « Modules de l'application »
 * (Configuration Hub). Contrairement aux tuiles (hub.tiles, simples cartes de
 * liens), ce sont des fonctionnalités à part entière avec leurs propres pages.
 *
 * Ajouter une entrée ici la fait apparaître automatiquement dans le panneau
 * d'administration (visible par défaut) et, si activée, comme tuile sur le hub.
 *
 * Champs :
 *   key         identifiant stable (clé en base hub.module_settings)
 *   title       libellé affiché
 *   icon        nom d'icône lucide-react (cf. Tile.tsx)
 *   description courte description affichée sur la tuile
 *   url         route interne du module
 *   is_public   optionnel (défaut false) — tuile visible par tout utilisateur
 *               connecté sans autorisation individuelle (cf. seed dans
 *               sqlite_db.js et is_public dans /api/tiles). N'a d'effet qu'à
 *               la création de la tuile ; sans effet si elle existe déjà.
 */
const MODULES_REGISTRY = [
    { key: 'tickets',      title: 'Tickets & Support',     icon: 'Inbox',        description: 'Gestion des tickets et du support utilisateurs.', url: '/tickets' },
    { key: 'stocks',       title: 'Gestion des stocks',    icon: 'Package',      description: 'Réceptions, sorties, prêts et inventaire du matériel.', url: '/stocks' },
    { key: 'consommables', title: 'Consommables',          icon: 'ShoppingCart', description: 'Suivi et commandes de consommables.', url: '/consommables' },
    { key: 'contrats',     title: 'Contrats',              icon: 'FileText',     description: 'Suivi des contrats et échéances.', url: '/contrats' },
    { key: 'copieurs',     title: 'Copieurs',              icon: 'Printer',      description: 'Parc de copieurs et indicateurs.', url: '/copieurs' },
    { key: 'documents',    title: 'GED / Documents',       icon: 'HardDrive',    description: 'Gestion électronique des documents.', url: '/documents' },
    { key: 'telecom',      title: 'Télécom',               icon: 'Smartphone',   description: 'Gestion de la téléphonie et des lignes.', url: '/telecom' },
    { key: 'rencontres',   title: 'Rencontres budgétaires',icon: 'Calendar',     description: 'Préparation et suivi des rencontres budgétaires.', url: '/rencontres-budgetaires' },
    { key: 'projets',      title: 'Portefeuille projets',  icon: 'Layers',       description: 'Portefeuille et suivi des projets.', url: '/portefeuille-projets' },
    { key: 'transcript',   title: 'IA / Transcriptions',   icon: 'Brain',        description: 'Transcriptions de réunions et synthèses IA.', url: '/transcriptmanager' },
    { key: 'certif',       title: 'Certificats',           icon: 'Shield',       description: 'Suivi des certificats.', url: '/certif' },
    { key: 'calendrier',   title: 'Calendrier DSI',        icon: 'Calendar',     description: 'Calendrier et agents de la DSI.', url: '/calendrier-dsi' },
    { key: 'budget',       title: 'Budget',                icon: 'DollarSign',   description: 'Gestion budgétaire.', url: '/budget' },
    { key: 'doctrines',    title: 'Notes & doctrines',     icon: 'Book',         description: 'Notes de service et doctrines.', url: '/doctrines' },
    { key: 'notes',        title: 'Mes Notes IA',          icon: 'NotebookPen',  description: 'Prise de notes assistée par IA : correction, reformulation et classement automatiques.', url: '/notes', is_public: true },
    { key: 'reseau',       title: 'Réseau Ville',          icon: 'Network',      description: 'Cartographie du réseau inter-sites (fibre, WAN, opérateurs, fourreaux).', url: '/reseau' },
    { key: 'reunions',     title: 'Réunions',              icon: 'Calendar',     description: 'Réunions et comptes-rendus.', url: '/mes-reunions' },
    { key: 'magapp',       title: 'Magasin d\'applications',icon: 'AppWindow',    description: 'Galerie d\'applications et logiciels métiers.', url: '/admin/magapp' },
    { key: 'taches',       title: 'Mes Tâches',            icon: 'CheckSquare',  description: 'Gestion des tâches et suivis.', url: '/mes-taches' },
    { key: 'parc',         title: 'Parc informatique',     icon: 'Monitor',      description: 'Inventaire et suivi du parc informatique (équipements, déploiements, mobilité).', url: '/parc' },
    { key: 'rh',           title: 'Ressources Humaines',   icon: 'Users',        description: 'Gestion des agents DSI, contractuels et organigramme.', url: '/rh' },
    { key: 'vols',         title: 'Vols et Pertes de Matériel', icon: 'ShieldAlert', description: 'Suivi des matériels volés ou perdus.', url: '/vols' },
    { key: 'param-ville',  title: 'Paramètres Ville',      icon: 'City',        description: 'Paramétrage de la ville et localisations.', url: '/admin/param-ville' },
    { key: 'boites-partagees', title: 'Boîtes mail partagées', icon: 'Mail',    description: 'Suivi des boîtes mail partagées et de leurs membres.', url: '/boites-partagees', is_public: true },
    { key: 'parapheur',    title: 'Parapheur électronique', icon: 'PenTool',    description: 'Signature électronique de documents PDF.', url: '/parapheur', is_public: true },
    { key: 'vibecoding',   title: 'VibeCoding',            icon: 'Terminal',    description: 'Ressources et plan de la formation au développement assisté par IA.', url: '/vibecoding' },
    { key: 'bpmn',         title: 'Modélisation BPMN',     icon: 'Workflow',    description: 'Création et export de processus au format BPMN 2.0 (éditeur bpmn.io).', url: '/bpmn' },
    { key: 'fast',        title: 'Actions rapides',       icon: 'Zap',         description: 'Gestes rapides du quotidien : nouveau ticket, tâche, mot de passe par SMS, gestion de compte AD et analyse mail.', url: '/fast' },
    { key: 'entretiens',  title: 'Entretiens professionnels', icon: 'ClipboardCheck', description: 'Campagne annuelle des entretiens professionnels : préparation de l’agent, évaluation et compte rendu.', url: '/entretiens', is_public: true },
    { key: 'reunions-service', title: 'Réunions de service', icon: 'Presentation', description: 'Modèles de réunions, préparation des rubriques et tenue en direct synchronisée (maître du temps).', url: '/reunions-service' },
    { key: 'carto',        title: 'Cartographie du SI',    icon: 'Map',         description: 'Cartographie applicative et technique : applications, flux, dépendances, hébergement, sécurité (DICT) et schémas — remplace Mercator.', url: '/cartographie' },
    { key: 'securisation', title: 'Plan de sécurisation', icon: 'Shield',      description: 'Suivi des chantiers cybersécurité et correspondance avec le référentiel ANSSI (NIS2).', url: '/plan-securisation' },
    { key: 'ccd',          title: 'Supervision CCD',      icon: 'Headphones',  description: 'Centres de contact Alcatel en temps réel : agents, files d\'attente, appels perdus et hors ouverture, tout enregistré pour les statistiques.', url: '/supervision-ccd' },
];

module.exports = { MODULES_REGISTRY };
