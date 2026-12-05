# Cartographie par domaine : tâches pour une vue 100 % connectée aux données

État au 05/12/2026 :
- 11 schémas importés depuis les PowerPoint de la DSI.
- 125 applications actives au référentiel (après archivage des 9 fausses applis « Partenaire »), dont 72 présentes sur au moins un schéma.
- 10 applications présentes sur un schéma n'ont pas d'hébergement connu (ni dans la fiche, ni par l'écosystème).

## Reprendre sur un autre poste

- **Données** : sur le PostgreSQL partagé (schéma `carto` : `schemas`, `objects`, `links`, `journal`, `layouts`). Schémas, rattachements, corrections et domaines créés sont visibles depuis n'importe quel poste.
- **PowerPoint sources** : enregistrés dans le stockage GED (`carto.documents`, vue `secteur`). Les originaux étaient dans `tmp/carto/` (non versionné).
- **Code** (à commiter et pousser pour le retrouver ailleurs) :
  - backend : `backend/modules/carto/` (`carto.pptx.js` analyse des PPTX et rapprochement, `carto.secteurs.js` API et cohérence, `carto.accounts.js` comptes chiffrés, `carto.contracts.js` liens vers le module Contrats, `carto.routes.js`, `carto.schema.js`, `carto.types.js`, `tools/secteurs-tool.js`) ;
  - frontend : `frontend/src/pages/Cartographie/` (`VueSecteurs.tsx`, `VueFlux.tsx`, `FicheObjet.tsx` onglets Comptes et Contrats, `index.tsx`…), widgets `CartoKpiWidget.tsx` et `CartoCompletudeWidget.tsx` ;
  - doc : ce fichier, et le paragraphe « Cartographie du SI » de `CLAUDE.md`.
- **Outil** : `cd backend && node modules/carto/tools/secteurs-tool.js` (commandes `coherence`, `rematch`, `reanalyze`, `matches`, `import`).
- **Backend** : redémarrer après une modification du module (les tables `carto.accounts` et `carto.contract_links` sont créées au démarrage par `ensureSchema`).
- **Vérification** : `cd frontend && npx tsc --noEmit -p tsconfig.app.json`, puis `/cartographie?vue=secteurs`.

## Décisions (05/12/2026)

| # | Sujet | Décision |
|---|---|---|
| 1 | Mercator | Source temporaire. On coupe la connexion dès qu'AppDSI offre le CRUD complet et une mise à jour équivalente à Mercator. On n'écrit rien dans Mercator : AppDSI devient le référentiel maître. |
| 2 | Écosystème Concerto | PORTAIL GRC ESPACE CITOYEN = portail familles = composant de Concerto Opus. |
| 3 | Exposition Internet | Seules les applis du SI interne sont concernées. FAST Elus et Synbird sont exclusivement SaaS. Esabora est exclusivement on premise et non exposé (fiche corrigée en « Interne »). |
| 4 | Hébergement mutualisé / hébergé | Rangé en SI externe, quel que soit le fournisseur. |
| 5 | SMTP et SaaS | Normal : le relais Sophos est lui-même en SaaS. |
| 6 | Même logiciel dans plusieurs domaines | Normal. |
| 7 | Flèches vers le socle (Entra ID, AD, relais SMTP) | Ce sont des flux. Boîtes rattachées automatiquement : Entra ID → AD Azure, Active Directory → AD Local, Relais SMTP → Relais SMTP Sophos. |
| 8 | Applis présentes sur aucun schéma | Domaine « À définir », depuis lequel on les place dans un domaine. On peut créer des domaines (ex. DSI). |
| 9 | Droits | Tout chef de projet peut modifier tous les schémas. |
| 10 | PowerPoint | Les fichiers ne seront plus modifiés : la vue AppDSI devient l'original. |

## Décisions, 2e série (05/12/2026)

| # | Sujet | Décision et ce qui a été fait |
|---|---|---|
| 11 | Hébergement : la fiche a raison | Dastra, Ipoview, GeoDP, Millésime MAD + Domatel sont en SaaS : boîtes déplacées en SI externe (Administration, CCAS). |
| 12 | Hébergement : le schéma a raison | FASTACT (3 domaines), Cupidon & Vaxi sont en SaaS : fiches corrigées. |
| 13 | GeoDP → VibeODP | GeoDP est décommissionnée, « remplacée par » VibeODP (solution vibecodée, interne). Son module VibeODP Mobile est exposé sur Internet via notre reverse proxy en DMZ et dialogue avec le backend. |
| 14 | Applis vibecodées | Champs de fiche « Vibecodée », « Dépôt de code » (obligatoire si vibecodée), « Équipe de développement » (groupe Développement). |
| 15 | Comptes | Chaque appli peut stocker des comptes (type, identifiant, mot de passe, URL, notes). Mot de passe chiffré AES-256-GCM, jamais renvoyé en liste, affiché 30 s à la demande, chaque consultation journalisée. Réservé à ceux qui peuvent modifier la fiche. |
| 16 | Écosystèmes | Un module hérite de l'hébergement de l'appli racine quand sa fiche n'en a pas. |
| 17 | Exposition | Astech Symphonie : seul le module Nomad est exposé (module créé). Planning Biblio : interne. Millésime : SaaS. |
| 18 | « Envoi mail » | Signifie que l'appli envoie des mails, pas forcément par notre relais (sans doute pas) : à vérifier appli par appli. Champ de fiche « Envoi des mails » (relais de la Ville / éditeur / n'envoie pas) ; l'écart « SMTP à vérifier » se règle par « Passe par notre relais » ou « N'y passe pas ». |
| 19 | Cycle de vie | Renseigné depuis la catégorie du schéma (projet → Projet, obsolète → Fin de vie programmée). |
| 20 | Applis « hors DSI » | Ce sont des applis qui ne sont pas en gestion DSI : elles restent dans les contrôles. Les applis en gestion DSI se lient à leurs contrats (onglet Contrats de la fiche, module `/contrats`). |
| 21 | Fausses applis « Partenaire » | Converties en entités partenaires (INSEE, DGFiP, Préfecture, SNE, AIFE (Chorus Pro), CSNJ, Ministère de la Justice, service-public.fr), flux repris, cadres des schémas rattachés à l'entité, applis archivées. |
| 22 | Galpe | Renommée « Galpe », décommissionnée, « remplacée par » Indeline ; la boîte du schéma RH pointe sur Indeline. |
| 23 | Flux dessinés | Pas de création en masse : ils seront validés un par un plus tard (tâche 16). |

## Mesure de départ par domaine

| Domaine | Rattachés | Absents du réf. | Acteurs à rattacher | Hébergement | Exposition | SMTP | Flux dessinés absents des données | Flux des données non dessinés |
|---|---|---|---|---|---|---|---|---|
| Administration Générale | 15/21 | 6 | 2 | 4 | 2 | 2 | 3 | 0 |
| Services Techniques | 5/16 | 11 | 7 | 0 | 1 | 3 | 3 | 0 |
| Affaires Familiales | 7/9 | 2 | 2 | 4 | 3 | 1 | 2 | 0 |
| Espace Public | 4/6 | 2 | 2 | 2 | 1 | 0 | 1 | 0 |
| Affaires Culturelles & Sportives | 9/17 | 8 | 2 | 3 | 1 | 1 | 1 | 0 |
| Santé Publique | 5/13 | 8 | 4 | 1 | 0 | 0 | 2 | 0 |
| Relation Usager | 3/12 | 9 | 1 | 0 | 0 | 1 | 0 | 0 |
| Finances | 7/8 | 1 | 0 | 4 | 0 | 0 | 5 | 2 |
| Ressources Humaines | 6/7 | 1 | 4 | 3 | 0 | 1 | 5 | 0 |
| Affaires Civiles & Citoyennes | 6/12 | 6 | 3 | 0 | 0 | 0 | 2 | 0 |
| CCAS et Handicap | 2/4 | 2 | 0 | 1 | 1 | 0 | 0 | 0 |

Objectif : toutes les colonnes à zéro, ou alors chaque écart restant est justifié et marqué « accepté ».

---

## A. Prérequis pour couper Mercator (décision 1)

1. **Inventaire du CRUD.** Pour chaque type d'objet et de relation importé de Mercator (applications, services, modules, bases, serveurs logiques et physiques, réseaux, sites, entités, annuaires, flux…), vérifier qu'AppDSI permet de créer, lire, modifier, supprimer et archiver, avec le même niveau de détail que Mercator (champs, listes de valeurs, relations).
2. **Mise à jour au fil de l'eau.** Reproduire ce que Mercator fait aujourd'hui pour maintenir les données à jour : imports (inventaire serveurs, AD, réseau…), rapports et exports, historique. Faire la liste de ce qui alimente Mercator automatiquement.
3. **Dernière reprise, puis arrêt.** Faire un dernier import Mercator, geler le connecteur, et garder dans AppDSI la trace de l'identifiant Mercator d'origine (`mercator_id`) pour l'audit.
4. **Données perdues à l'import Mercator.** Rétablir les liens manquants : par exemple, les services « Envoi mail Synbird / Esabora / Pelehas / Soprano » sont reliés au relais Sophos mais ne sont exposés par aucune application. Ils sont aujourd'hui reconnus par leur nom ; il faudra créer les vrais liens.

## B. Rapprochement : un logiciel sur le schéma correspond à une fiche

5. **Alias de rapprochement.** Ajouter une table `carto.aliases` (objet ↔ libellés vus sur les schémas : « CLICURBA » ↔ Clic Urba, « ELISE » ↔ Elise Courrier, « A.I.R.S. DELIB »…). Elle est alimentée automatiquement à chaque rattachement manuel. Cas à reprendre : Clic Urba, Module FASTELU / FAST Elus, Module PLAT'AU, Module HUBEE.
6. **Modules et services.** Rattacher les boîtes « Module … » et les fonctions transverses aux modules et services, et pas seulement aux applications.
7. **Écosystèmes déduits des modules**, et non d'une saisie seule (Concerto Opus fait).
8. **Vider « À définir ».** 60 applications sont à placer dans un domaine ou dans un domaine DSI à créer, ou à déclarer décommissionnées.
9. **Acteurs.** Créer et rattacher les acteurs du périmètre externe restants. Les applications « Partenaire … » sont faites (décision 21).
10. **Socle restant.** Rattacher le reverse proxy, le site INTERNET IVRY94, Certinomis, France Connect, API Particulier, S2LOW, etc. à des objets (application, service ou équipement), pour que leurs flux comptent.

## C. Attributs : chaque badge et chaque zone se lit et s'écrit dans la fiche

11. **Hébergement.** Compléter les 10 applications sans hébergement connu ; harmoniser les valeurs (« On-Premise » / « On Premise »). Écarts FASTACT, Dastra, Ipoview, Cupidon & Vaxi, Millésime réglés (décisions 11-12).
12. **Exposition Internet** (SI interne uniquement). Relier l'exposition au reverse proxy lui-même, pour savoir quelles applis y passent.
13. **Relais SMTP.** Trancher chaque « SMTP à vérifier » (décision 18) : demander à l'éditeur ou regarder les journaux du relais Sophos.
14. **Catégorie de la nomenclature ↔ cycle de vie** : fait pour projet et obsolète (décision 19) ; reste « Installé mais plus d'usage » = en retrait / décommissionné.

## D. Flux : un flux des données est visible sur le schéma, et inversement

15. **Flux vers le socle (décision 7).** Les flèches vers AD et Entra ID deviennent des flux d'identification (protocole LDAP / SAML). Une flèche vers le relais SMTP est considérée comme portée par l'envoi de mails déclaré dans la fiche. Il reste à créer les flux d'identification (« Tout créer » par domaine).
16. **Valider les flux dessinés un par un (décision 23).** Certains connecteurs PowerPoint sont accrochés à la mauvaise boîte (par exemple « GESTION DES ACTES → PRISE DE RDV · Actes »). Prévoir un état « à confirmer ».
17. **Flux vers les acteurs**, dont le flux « Population » comme type à part entière (canal portail, SMS, mail).
18. **Types de flux** (unidirectionnel, bidirectionnel, manuel, identification) alignés entre la vue domaine et la vue Flux.
19. **Flux inter-domaines** vers les boîtes « Voir … », et **flux via les bases de données**, projetés sur l'application propriétaire.

## E. Gouvernance

20. Pouvoir marquer un écart comme « accepté », avec un commentaire.
21. Historique des versions de chaque schéma (qui a déplacé, ajouté ou retiré quoi), avec retour à une version.
22. **Export** du schéma en PDF ou SVG pour SharePoint et les présentations (décision 10 : la vue est l'original).
23. Widget `/dsi-dashboard` : taux de rattachement, écarts par domaine, nombre d'applis « À définir ».

## F. Ergonomie

24. Glisser-déposer depuis « À définir » directement sur le schéma.
25. Redimensionner les boîtes ajoutées ; routage orthogonal des flux générés.
26. Recherche : afficher les domaines d'une application et y aller directement.

## Déjà fait

- Vue fidèle aux PowerPoint, rattachement automatique, édition (déplacer, ajouter, retirer, texte, catégorie).
- Contrôle de cohérence par domaine et global, avec correction en un clic.
- Badges Internet / SMTP, écosystèmes, création des acteurs.
- Flux générés depuis les données ; création et suppression des flux en lien avec les données.
- Boîtes du socle rattachées ; flux autorisés vers les annuaires et les entités.
- Domaine « À définir », création de domaine, déplacement ou copie d'un logiciel vers un autre domaine.
- Fiche application : champs vibecodée / dépôt / équipe, onglet Comptes (chiffré), onglet Contrats, relation « Remplacée par ».
- Envoi de mails : champ « Envoi des mails », écart « SMTP à vérifier » et correction en un clic.
- Données corrigées (décisions 11 à 22), toutes journalisées sous machevalier.
