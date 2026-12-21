# Guide opérationnel — Portefeuille Projets (`/portefeuille-projets`)

> Documentation méthodologique et fonctionnelle à l'usage des **chefs de projets DSI, responsables de pôles, PMO (Project Management Office) et directeurs**.
> Ce guide détaille la gouvernance complète du portefeuille de projets numériques : cadrage, matrice de scoring, cycle de vie par étapes, planning Gantt avec dépendances, gestion documentaire, revues périodiques et audit chronologique.

---

## Sommaire

1. [Gouvernance et rôle du PMO](#1-gouvernance-et-rôle-du-pmo)
2. [Vue d'ensemble du portefeuille (`/portefeuille-projets`)](#2-vue-densemble-du-portefeuille-portefeuille-projets)
3. [Cycle de vie d'un projet et jalons de validation](#3-cycle-de-vie-dun-projet-et-jalons-de-validation)
4. [Fiche projet détaillée et ses 10 volets (`/projets/:id`)](#4-fiche-projet-détaillée-et-ses-10-volets-projetsid)
5. [Matrice de scoring, projets DG et contrôles de complétude](#5-matrice-de-scoring-projets-dg-et-contrôles-de-complétude)
6. [Planning Gantt, jalons et gestion des dépendances](#6-planning-gantt-jalons-et-gestion-des-dépendances)
7. [Checklist documentaire et conformité par phase](#7-checklist-documentaire-et-conformité-par-phase)
8. [Revues de projets périodiques (`/revue-de-projets`)](#8-revues-de-projets-périodiques-revue-de-projets)
9. [Planning général consolidé (`/planning-general`)](#9-planning-général-consolidé-planning-general)
10. [Journal d'audit global (`/projets-log`)](#10-journal-daudit-global-projets-log)
11. [Interactions avec les autres modules du Hub](#11-interactions-avec-les-autres-modules-du-hub)
12. [Guide des bonnes pratiques de chefferie de projet](#12-guide-des-bonnes-pratiques-de-chefferie-de-projet)
13. [Plan de l'application (projets menés avec une application Vibe)](#13-plan-de-lapplication-projets-menés-avec-une-application-vibe)

---

## 1. Gouvernance et rôle du PMO

Le module Portefeuille Projets structure les investissements numériques de la collectivité pour garantir le respect des délais, des budgets et de la conformité réglementaire (RGPD, RGS, accessibilité).

### 1.1 Rôles et habilitations
- **Chef de projet** : pilote opérationnel responsable de la tenue de la fiche projet, du planning, des tâches, des comptes-rendus et des livrables.
- **PMO (Project Management Office)** : rôle transversal doté de droits étendus pour auditer le portefeuille, animer les revues de projets, arbitrer les priorités et configurer la grille de scoring.
- **Direction / Commanditaire** : vision globale, validation des passages d'étapes stratégiques et consultation des météos projets.
- **Équipe projet / Métier** : consultation, réalisation des tâches assignées, dépôt de documents de recette.

---

## 2. Vue d'ensemble du portefeuille (`/portefeuille-projets`)

La page d'accueil offre un tableau de bord stratégique :

### 2.1 Indicateurs clés de pilotage
- **Nombre total de projets actifs** et répartition par état d'avancement.
- **Score moyen de criticité** du portefeuille.
- **Alertes de retard** : signalement visuel immédiat (⚠️) des projets ayant des tâches ou des jalons dépassés.
- **Alertes de complétude documentaire** : projets bloqués faute de livrable obligatoire.

### 2.2 Filtres et vues
- Filtres par Service pilote (Infrastructures, Systèmes d'information, SIG, Télécom, Numérique éducatif).
- Filtre par Niveau d'envergure (Niveau 1 : Stratégique Ville, Niveau 2 : Projet Pôle, Niveau 3 : Projet de proximité).
- Filtre par Priorité (Urgente, Haute, Moyenne, Basse) et Météo (☀️ Beau fixe, ⛅ Quelques aléas, 🌧️ Projet en difficulté, ⚡ Risque critique).

---

## 3. Cycle de vie d'un projet et jalons de validation

Chaque projet franchit obligatoirement des étapes jalonnées :

```
[Idée / Opportunité]
       │
       ▼
 1. DEMANDE INITIALE ──> Expression des besoins & objectifs
       │
       ▼
 2. ÉTUDE DSI ─────────> Faisabilité technique, budget, architecture
       │
       ▼
 3. ARBITRAGE ─────────> Décision Direction Générale & PMO
       │
       ▼
 4. PLANIFICATION ─────> Découpage WBS, jalons, affectation des ressources
       │
       ▼
 5. EN COURS ──────────> Réalisation, développements, intégration
       │
       ▼
 6. EN RECETTE ────────> Tests métiers, validation d'aptitude
       │
       ▼
 7. EN CLÔTURE ────────> Bilan de fin de projet, retour d'expérience (RETEX)
       │
       ▼
 8. CLÔTURÉ ───────────> Passage en maintenance et exploitation courante
```

> **Contrôle de transition** : Le passage à l'étape suivante n'est déverrouillé que si la checklist documentaire de la phase courante est satisfaite et qu'un commentaire de transition est saisi.

---

## 4. Fiche projet détaillée et ses 10 volets (`/projets/:id`)

Chaque projet dispose d'un espace de travail complet découpé en 10 onglets :

1. **Général** : code unique (ex. `PRJ-2026-014`), titre, objectifs stratégiques, description, budget prévisionnel, météo et barre d'avancement globale.
2. **Acteurs & Rôles** : matrice RACI désignant le Chef de projet, le Commanditaire, le Référent métier, le DPO et les membres de l'équipe.
3. **Planning & Gantt** : planning temporel avec barres horizontales, jalons et dépendances.
4. **Documents** : espace GED versionné classant les livrables par typologie.
5. **Réunions** : calendrier des comités de pilotage (COPIL) et comités techniques (COTEC) avec comptes-rendus.
6. **Revues** : historique des passages en revues de portefeuille avec appréciations du PMO.
7. **Tâches & Actions** : tableau kanban ou liste des tâches de travail associées aux collaborateurs.
8. **Scoring** : calcul dynamique de la valeur stratégique du projet sur 100 points.
9. **Indicateurs** : suivi des KPI métiers (taux d'adoption, gain de productivité, nombre d'usagers formés).
10. **Journal** : fil d'audit chronologique infalsifiable traçant chaque modification, commentaire ou passage d'étape.

Onglet supplémentaire **Plan de l'application** : copie en lecture seule du plan projet envoyé par l'application rattachée au projet (voir § 13). Il apparaît dès qu'une clé d'application est rattachée ou qu'une copie a été reçue ; le PMO et les administrateurs le voient toujours, pour faire le rattachement.

---

## 5. Matrice de scoring, projets DG et contrôles de complétude

La méthode de référence est [la méthode projets](../Process%20projets/PROJETS-METHODE.md) (consultable dans le Hub : Portefeuille projets › Guide, `/projets/guide`).

- **Notation** : 10 critères notés de 1 à 5, pondérés (alignement 15, valeur métier 15, obligation 15, urgence 10, risque 10, faisabilité 10, impact transverse 10, dépendances 5, complexité 5, coût 5). Score = Σ note ÷ 5 × poids.
- **Projet DG** : score ≥ 70/100, ou cas de saisine coché dans la fiche (« Coût et arbitrage »), ou investissement > 100 000 € TTC, ou coût récurrent > 25 000 €/an. Badge **DG** dans la liste, filtre « Arbitrage : Projets DG / Autres projets », cartes « Projets DG » et « À arbitrer par la DG ».
- **Décision d’arbitrage** : retenu, retenu sous conditions, différé, refusé, avec date et commentaire, saisis dans la fiche.
- **Contrôles de complétude** : selon la phase, le Hub vérifie commanditaire, chef de projet, référent métier, objectif, bénéfices, coût, notation, décision, dates, jalons, COPIL, météo, journal, et la présence des livrables (note d’opportunité / charte, note d’arbitrage, plan projet, plan de communication, bilan de clôture ; à la clôture, DAT et DEX). Alerte ⚠️ (à compléter) ou ⛔ (bloquant) dans la colonne d’alertes et en tête de la fiche ; bouton « ⚠️ Infos manquantes ».
- **Revue trimestrielle DG** : Exporter › « Imprimer la revue trimestrielle DG ».
- **Audit** : `node backend/scripts/audit-completude-projets.js` écrit `docs/AUDIT-COMPLETUDE-PROJETS-AAAA-MM-JJ.md`.
- **Tableau de bord DSI** : widget « Gouvernance des projets » (clé `projets_gouvernance`).

---

## 6. Planning Gantt, jalons et gestion des dépendances

Le Gantt interactif modélise l'enchaînement logique des activités :

- **Groupes de tâches colorés** : par lot de travail (Cadrage, Déploiement infra, Paramétrage, Formations).
- **Jalons (*Milestones*)** : représentés par des losanges marquant les dates clés (ex. *« Signature du marché »*, *« Mise en préproduction »*, *« Lancement officiel »*).
- **Gestion des dépendances (Liens Fin-à-Début)** : interdiction de démarrer la phase de recette si le déploiement technique n'est pas validé. En cas de décalage d'une tâche parente, les tâches dépendantes sont automatiquement recalculées.

---

## 7. Checklist documentaire et conformité par phase

Pour professionnaliser la gestion de projet, chaque étape impose des livrables types :

| Phase | Documents obligatoires exigés |
|---|---|
| **Demande initiale** | Fiche d'expression de besoins, Note de cadrage sommaire |
| **Étude DSI** | Cahier des charges / CCTP, Analyse d'impact sur la sécurité (AIPD/RGPD), Devis ou chiffrage financier |
| **Arbitrage** | Fiche d'arbitrage validée par la Direction Générale |
| **Planification** | Plan de management de projet (PMP), Grille WBS des tâches, Matrice des risques |
| **En recette** | Cahier de tests de recette, Procès-verbal de recette provisoire (PVRP) signé |
| **Clôture** | Procès-verbal de recette définitive (PVRD), Bilan de projet / RETEX |

---

## 8. Revues de projets périodiques (`/revue-de-projets`)

L'outil d'animation des revues permet au PMO et à la Direction d'examiner collectivement les projets :

- **Ordre du jour automatisé** : sélection des projets à passer en revue (ex. projets en météo pluvieuse ou ayant franchi un jalon majeur).
- **Saisie en séance** : commentaires du PMO, ajustement de la météo, révision des échéances.
- **Génération de tâches de revue** : les décisions prises en séance se traduisent directement par des tâches assignées aux chefs de projets.
- **Diffusion automatique du relevé de revue** par e-mail à tous les participants.

---

## 9. Planning général consolidé (`/planning-general`)

Le planning général consolide sur une même frise chronologique l'ensemble des projets du portefeuille :
- Détection des goulots d'étranglement (périodes d'encombrement où trop de projets prévoient leur mise en production simultanément).
- Visualisation de la charge de travail globale de l'équipe DSI sur les 12 prochains mois.
- Jalons des plans envoyés par les applications (§ 13) : ils s'ajoutent aux jalons du projet, avec la mention « (plan <application>) », **dès que l'application a fixé sa date de lancement** ; tant que le planning de l'application reste en mois relatifs (M0, M1…), ils n'apparaissent que dans l'onglet « Plan de l'application ».

---

## 10. Journal d'audit global (`/projets-log`)

- Historique chronologique unifié de tous les événements survenus sur l'ensemble des projets.
- Filtres par type d'événement (création, transition d'étape, dépôt de document, alerte retard, modification de jalon).
- Garantie de traçabilité totale pour les comités d'audit.

---

## 11. Interactions avec les autres modules du Hub

| Module | Objet de la passerelle |
|---|---|
| **Rencontres Budgétaires** (`/rencontres-budgetaires`) | Les demandes budgétaires validées sont promues en projets en 1 clic. |
| **Mes Tâches** (`/mes-taches`) | Les tâches assignées dans les projets alimentent la boîte personnelle de l'agent. |
| **Transcript Manager** (`/transcriptmanager`) | Les comptes-rendus de comités de projet transcrits par IA alimentent les actions du projet. |
| **Mes Réunions** (`/mes-reunions`) | Rattachement des ordres du jour et des comités de pilotage au projet correspondant. |
| **Tableau de bord DSI** (`/dsi-dashboard`) | Donut des statuts de projets et indicateurs d'avancement pour la Direction Générale. |
| **Applications Vibe** (socle VibeCore) | L'application rattachée au projet envoie la copie de son plan projet et lit l'intitulé, le statut et le chef de projet du Hub (§ 13). |

---

## 12. Guide des bonnes pratiques de chefferie de projet

- 💡 **Méthode** : voir [la méthode projets](../Process%20projets/PROJETS-METHODE.md) (consultable dans le Hub : Portefeuille projets › Guide, `/projets/guide`) — six règles du jeu, minimum vital du chef de projet, plan de communication minimal.
- 💡 **Météo sincère** : La météo n'est pas un jugement de valeur mais un signal d'alerte. Une météo dégradée permet de débloquer des arbitrages managériaux avant qu'il ne soit trop tard.
- 💡 **Mise à jour hebdomadaire** : Actualisez vos tâches et vos jalons chaque semaine avant la revue de projet.
- ⚠️ **Livrables de recette** : Ne validez jamais une étape « Clôturé » sans avoir téléversé le procès-verbal de recette formellement signé par le directeur métier commanditaire.

---

## 13. Plan de l'application (projets menés avec une application Vibe)

**Principe, commun à toutes les applications construites sur le socle VibeCore** : le plan projet (phases, étapes, jalons, comités et leur composition, réunions, arbitrages, risques, plan de communication, registre des demandes du métier) **vit dans l'application**. L'application en envoie une copie au Hub après chaque modification et chaque nuit ; la fiche projet l'affiche dans l'onglet **Plan de l'application**, en lecture seule. Le Hub ne modifie jamais ce plan : pour le corriger, on le modifie dans l'application.

### 13.1 Rattacher l'application au projet (PMO ou administrateur)

1. Créer une clé d'API pour l'application dans *Administration › Clés API* (`/admin/api-keys`), en la nommant du code de l'application (ex. `vibearchives`). Le périmètre et la permission de la clé n'ont pas d'effet ici : c'est le rattachement au projet qui autorise l'application. Une clé déjà utilisée par l'application pour ses demandes (périmètre « backlog-apps ») convient.
2. Ouvrir la fiche projet › onglet **Plan de l'application** › liste **Clé d'API de l'application** › choisir la clé › bouton **Rattacher la clé**.
3. Une clé ne se rattache qu'à **un seul** projet ; une clé déjà rattachée ailleurs apparaît grisée (la détacher d'abord de l'autre projet). Un projet peut recevoir les plans de plusieurs applications.
4. Le bouton **Détacher** retire le droit d'envoi ; les copies déjà reçues restent consultables. Rattachement et détachement sont inscrits au journal du projet.

### 13.2 Lire le plan

- **Où en est-on ?** : avancement, phase en cours, prochain jalon, arbitrages ouverts, étapes bloquées.
- **Planning** : bouton **Frise simple** (phases, jalons en losange, réunions des comités en ronds : plein = réunion prévue, vide = déduite de la périodicité) ou **Gantt détaillé** (étapes regroupées par phase, barre = début et durée, état écrit à côté de la barre et couleur : ○ À faire, ▶ En cours, ✓ Fait, ⛔ Bloqué). Tant que l'application n'a pas fixé sa date de lancement, l'axe est en mois relatifs (M0, M1…) ; ensuite il est en dates. Une date prévue fixée à la main sur une étape l'emporte sur le calcul. Le lien **Afficher le planning sous forme de tableau** donne le même contenu en tableau (lecteurs d'écran, impression).
- **Comités et composition** (par fonctions), **Arbitrages**, **Risques**, **Plan de communication**.
- **Demandes du métier** : registre des demandes formulées par le service utilisateur (ex. le service des archives pour VibeArchives) et des réponses apportées par le projet. Compteur par statut, puis tableau N°, date de la demande, demande (avec sa source), réponse, statut, référence (document ou décision où la réponse est tracée). Statuts, écrits en toutes lettres et précédés d'un symbole : ● Nouvelle, ⏸ En attente, ? À confirmer, ✓ Intégrée, ✕ Refusée. « Aucune demande transmise. » si l'application n'en a pas envoyé (cas des applications d'un socle VibeCore antérieur). Le registre se tient dans l'application, comme le reste du plan.
- En tête : date de la **dernière copie reçue** et liste **Copie affichée** pour revoir l'une des 20 copies précédentes (le Hub garde les 20 dernières par application).

### 13.3 Documentation de l'application dans les documents du projet

L'application partage aussi sa documentation de référence (son manifeste et les documents qu'elle choisit : vision, cadrage, plan projet, textes réglementaires…). La source reste l'application ; le Hub garde les versions.

- **Rangement** : onglet **Documents** du projet › dossier « Documentation de l'application <nom> » › un sous-dossier par catégorie (Manifeste, Cadrage, Pilotage, Réglementaire, Technique, Autre). Le document porte le titre donné par l'application.
- **Versions** : une nouvelle version n'est créée que si le contenu a changé (empreinte SHA-256) ; l'historique des versions se consulte comme pour tout document (icône d'historique, aperçu).
- **Lecture seule** : ces documents portent le badge « Source : application · lecture seule ». Dans le Hub, on ne peut ni les renommer, ni les déplacer, ni les supprimer, ni les modifier dans OnlyOffice, ni en déposer une nouvelle version (un dépôt du même nom dans leur dossier est refusé) ; un dossier qui en contient ne peut pas être supprimé. Pour les modifier : les changer dans l'application, qui enverra une nouvelle version. Une **copie** (copier / coller) devient un document ordinaire, modifiable.
- **Onglet « Plan de l'application »**, bloc **Documentation de l'application** : liste des documents reçus (titre, chemin dans l'application, catégorie, version, date de réception), bouton **Ouvrir** et bouton **Voir dans les documents** (ouvre l'onglet Documents sur le bon dossier).
- Les documents reçus comptent pour les contrôles de complétude (ex. un « Plan projet » envoyé par l'application est reconnu comme livrable).

### 13.4 Pour les développeurs d'applications (contrat v1)

Contrat de référence : `DIP/10-pilotage-projet/CONTRAT-PROJET-HUB.md` (dépôt VibeArchives). Authentification par la clé d'API dans l'en-tête `X-API-Key` (ou `Authorization: Bearer dsk_…`).

| Méthode et route | Réponse |
|---|---|
| `GET /api/apps/projet` | `{ id, code, intitule, statut, chef_projet, portefeuille, url }` ; 404 si la clé n'est rattachée à aucun projet. `portefeuille` = regroupement parent du projet s'il existe, sinon service pilote. |
| `PUT /api/apps/projet/plan` | Corps du contrat (`contrat: 1`, tableaux `phases`, `etapes`, `instances`, `reunions`, `arbitrages`, `risques`, `communication`, et facultativement `demandes` — registre des demandes du métier, éléments `{ numero, date_demande (AAAA-MM-JJ ou null), source, demande, reponse, statut, reference }`, statut parmi `nouvelle`, `en_attente`, `a_confirmer`, `integree`, `refusee` (inconnu → `nouvelle`), textes tronqués à 30 (numéro), 300 (source, référence) et 4 000 caractères (demande, réponse), liste vide si absente) ; champs inconnus ignorés ; 1 Mo et 1 000 éléments par tableau au plus ; réponse `{ ok: true, recu_le }`. Erreurs : 400 (contrat ≠ 1, tableau attendu, date invalide), 404 (clé non rattachée), 413 (trop volumineux). |
| `GET /api/apps/projet/documents` | `[{ chemin, titre, categorie, sha256, version, recu_le }]` des documents déjà reçus pour ce projet ; `?application=<code>` pour filtrer, sinon les documents envoyés avec cette clé. |
| `POST /api/apps/projet/documents` | Un document par appel : `{ contrat: 1, application: { code, nom, version }, chemin, titre, categorie, type_mime, sha256, contenu_base64 }`. Le Hub vérifie l'empreinte (SHA-256 du contenu décodé) et répond `{ ok: true, statut: "cree" \| "version" \| "inchange", version }` (201 à la création, 200 sinon). 20 Mo par fichier au plus (413) ; `chemin` relatif sans `..` ; catégorie inconnue rangée dans « Autre ». |
