/**
 * Données initiales du module « Plan de sécurisation ».
 *
 * RECYF : intitulés et piliers relevés dans le PDF officiel de l'ANSSI « RECYF : Référentiel Cyber France »,
 * version 2.5 du 17/03/2026, marqué « DOCUMENT DE TRAVAIL » / « VERSION DE TRAVAIL ».
 * Les chantiers de la collectivité sont des données internes : ils vivent en base, jamais dans ce dépôt.
 * Un fichier facultatif et non versionné, seed.local.js, peut les charger sur une base neuve.
 */
const REFERENTIEL = {
    nom: 'ReCyF — Référentiel Cyber France (ANSSI)',
    version: '2.5',
    date: '2026-03-17',
    statut: 'Document de travail',
    url: 'https://messervices.cyber.gouv.fr/documents-ressources/20260317_NIS_V2_ReCyF_v2.5.pdf',
    avertissement: 'Version de travail : le référentiel s\'appuie sur le projet de loi « résilience » et son décret d\'application. Intitulés et contenu peuvent encore évoluer. Les objectifs 1 à 15 visent les entités importantes et essentielles, les objectifs 16 à 20 les seules entités essentielles.',
};

const G = 'Gouvernance', P = 'Protection', D = 'Défense', R = 'Résilience';
const OBJECTIFS = [
    [1, G, 'Recensement des systèmes d\'information'],
    [2, G, 'Mise en œuvre d\'un cadre de gouvernance de la sécurité numérique'],
    [3, G, 'Maîtrise de l\'écosystème'],
    [4, G, 'Intégration de la sécurité numérique dans la gestion des ressources humaines'],
    [5, G, 'Maîtrise des systèmes d\'information'],
    [6, P, 'Maîtrise des accès physiques aux locaux'],
    [7, P, 'Sécurisation de l\'architecture des systèmes d\'information'],
    [8, P, 'Sécurisation des accès distants aux systèmes d\'information'],
    [9, P, 'Protection des systèmes d\'information contre les codes malveillants'],
    [10, P, 'Gestion des identités et des accès des utilisateurs aux systèmes d\'information'],
    [11, P, 'Maîtrise de l\'administration des systèmes d\'information'],
    [12, D, 'Identification et réaction aux incidents de sécurité'],
    [13, R, 'Continuité et reprise d\'activité'],
    [14, R, 'Réaction aux crises d\'origine cyber'],
    [15, R, 'Exercices, tests et entraînements'],
    [16, G, 'Mise en œuvre d\'une approche par les risques'],
    [17, G, 'Audit de la sécurité des systèmes d\'information'],
    [18, P, 'Sécurisation de la configuration des ressources des systèmes d\'information'],
    [19, P, 'Administration des systèmes d\'information depuis des ressources dédiées'],
    [20, D, 'Supervision de la sécurité des systèmes d\'information'],
].map(([numero, pilier, titre]) => ({ numero, pilier, titre, entites: numero >= 16 ? 'EE' : 'EI + EE' }));

module.exports = { REFERENTIEL, OBJECTIFS };
