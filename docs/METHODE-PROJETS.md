# Méthode de conduite des projets numériques

> Ville d’Ivry-sur-Seine · Direction des systèmes d’information · version de décembre 2026
> Méthode simplifiée pour des chefs de projet qui mènent plusieurs dossiers de front, en plus de l’exploitation.
> Elle s’applique dans le Hub DSI (`/portefeuille-projets`), qui contrôle chaque fiche et signale ce qui manque.
> Version imprimable : Portefeuille Projets › Exporter › « Imprimer la méthode projets ».

---

## Ce que la méthode corrige

| Difficulté constatée | Réponse de la méthode |
|---|---|
| Les métiers sont peu informés de l’avancement | Plan de communication minimal obligatoire, relevé de décisions après chaque COPIL, lettre trimestrielle du portefeuille |
| Les rôles sont flous (qui décide, qui fait) | Trois noms obligatoires avant l’étude, tableau « qui fait quoi » et « ne fait pas », COPIL présidé par le commanditaire |
| La documentation est dispersée (messagerie, postes, types saisis à la main) | Un espace documentaire par projet, cinq livrables types, dépôt sous le type normalisé, contrôle automatique |
| Les bonnes pratiques ne sont pas appliquées | Alertes ⚠️ / ⛔ dans le portefeuille et sur la fiche, revue toutes les 2 semaines, bilan trimestriel à la DG |

---

## 1. Quatre livrables et un plan de communication

| Temps du projet | Livrable | Contenu | Type dans le Hub |
|---|---|---|---|
| 1. Opportunité | **Note d’opportunité**, complétée en **charte projet** à l’étude | Besoin, objectif, bénéfices, 3 noms, périmètre, coût estimé, calendrier visé, risques (2 pages) | Fiche de demande, puis Charte projet |
| 2. Arbitrage | **Note d’arbitrage** + décision tracée dans la fiche | Score, cas de saisine DG, coût complet, avis DPD/RSSI ; décision, date, conditions | Note d’arbitrage |
| 3. Réalisation | **Plan projet** et **journal du projet** | Lots, jalons, ressources, COPIL ; le journal trace décisions, actions, événements | Plan projet ; volet *Journal* |
| 4. Clôture | **Bilan de clôture** | Objectifs atteints, bénéfices réalisés, coût final, écarts, passage en exploitation, retour d’expérience | Bilan de clôture |
| Tout au long | **Plan de communication minimal** | Qui informer, quand, par quel canal, qui s’en charge (1 page) | Plan de communication |

Les trames de ces documents sont en annexe.

---

## 2. Les six règles du jeu

1. **Un projet, une fiche dans le Hub DSI.** C’est la seule source de vérité : pas de version parallèle dans un tableur ou une messagerie.
2. **Trois noms avant toute étude** : un directeur commanditaire, un chef de projet DSI, un référent métier (chef de projet métier).
3. **Un COPIL pour chaque projet**, proportionné à son enjeu. Il décide ; la DSI ne tranche pas seule une question métier.
4. **Les documents vivent dans l’espace du projet**, sous leur type normalisé, jamais en pièce jointe seule ni sur un poste.
5. **Une météo sincère, mise à jour toutes les deux semaines.** Signaler tôt un retard n’est pas une faute ; le taire en est une.
6. **Les métiers sont informés à chaque jalon**, sans attendre qu’ils le demandent.

---

## 3. Le minimum vital du chef de projet

| Quand | Quoi | Temps |
|---|---|---|
| Chaque semaine | Mettre à jour tâches, jalons et avancement de chaque projet | 15 min par projet |
| Toutes les 2 semaines | Météo, risques et blocages ; une entrée au journal ; préparer la revue de projets | 15 min |
| À chaque COPIL | Ordre du jour 5 jours avant, relevé de décisions sous 48 h, déposé dans l’espace projet | 1 h |
| Chaque mois | Lever les alertes « informations manquantes » du Hub | 30 min |
| Chaque trimestre | Projet DG : vérifier la fiche avant le comité d’arbitrage et de suivi | 30 min |

---

## 4. Cycle de vie et contrôles du Hub

Le Hub contrôle chaque fiche au regard de la phase atteinte. Une information manquante affiche ⚠️ ; un manque bloquant affiche ⛔ (dans la colonne d’alertes du portefeuille et en tête de la fiche). Le bouton « ⚠️ Infos manquantes » du portefeuille liste les projets concernés.

| Étape | Ce qui se passe | Contrôlé par le Hub |
|---|---|---|
| 1. Demande | Le métier exprime le besoin et l’objectif | ⛔ commanditaire, ⛔ chef de projet DSI, objectif (≥ 30 caractères) |
| 2. Étude DSI | Faisabilité, chiffrage, avis DPD et RSSI | ⛔ référent métier, bénéfices attendus, ⛔ coût (investissement et/ou annuel), date de fin visée, ⛔ notation complète (10 critères), note d’opportunité / charte déposée |
| 3. Arbitrage | Décision par la DSI ou la DG | Décision tracée (⛔ pour un projet DG) ; note d’arbitrage déposée |
| 4. Planification | Découpage, jalons, COPIL | Dates de début et de fin, au moins un jalon, COPIL et membres (⛔ pour un projet DG), météo, plan projet, plan de communication |
| 5. Réalisation, recette | Travaux, tests, validation métier | ⛔ date de fin non dépassée, fiche et journal mis à jour depuis moins de 45 jours |
| 6. Clôture | Bilan, bénéfices, exploitation | Bilan de clôture déposé (⛔ en phase « En clôture ») |

- Une **demande courante** (matériel, licence, copieur, incident) n’est pas un projet : la DSI la traite sans notation.
- Un **mini-projet** n’exige que le socle : commanditaire, chef de projet, objectif, date de fin.
- Un projet **en pause** doit indiquer ses conditions de réouverture.
- Les règles sont dans `backend/modules/projets/gouvernance.js` ; l’audit du portefeuille se relance par `node backend/scripts/audit-completude-projets.js`.

---

## 5. Qui fait quoi

| Rôle | Responsabilités | Ne fait pas |
|---|---|---|
| Direction générale | Arbitre les projets DG, fixe les priorités entre directions, reçoit chaque trimestre le compte rendu du portefeuille | Le suivi au quotidien |
| Directeur commanditaire | Porte le besoin et le bénéfice, préside le COPIL, libère les agents, valide la recette, rend compte des bénéfices, signe les messages aux agents | Déléguer la décision au chef de projet DSI |
| Référent métier | Décrit les processus, mobilise les utilisateurs, organise les tests, relaie l’information dans son service | Choisir seul la solution technique |
| Chef de projet DSI | Cadre, chiffre, planifie, tient la fiche, le journal et l’espace documentaire, anime le COTECH, prépare le COPIL | Arbitrer une question métier ou budgétaire |
| PMO | Tient le portefeuille, anime notation et revues, prépare arbitrages et revue trimestrielle DG, relance les fiches incomplètes | Piloter les projets à la place des chefs de projet |
| DPD et RSSI | Avis avant arbitrage sur données personnelles et sécurité | — |
| Direction des finances | Vérifie le coût complet et l’inscription budgétaire | — |

**RACI des livrables** (R réalise, A approuve, C consulté, I informé)

| Livrable | Commanditaire | Référent métier | Chef de projet DSI | PMO | DG |
|---|---|---|---|---|---|
| Note d’opportunité / charte | A | C | R | C | I |
| Note d’arbitrage | C | I | R | C | A (projet DG) |
| Plan projet | A | C | R | I | — |
| Journal du projet | I | C | R | I | — |
| Plan de communication | A | R | C | I | — |
| Bilan de clôture | A | C | R | C | I (projet DG) |

---

## 6. Notation sur 100 et projets DG

Chaque critère est noté de 1 à 5 ; le score additionne les valeurs *note ÷ 5 × poids*. Plus la note est élevée, plus l’enjeu est fort (pour faisabilité, dépendances, complexité et coût, 5 = le plus difficile ou coûteux). Le chef de projet propose, le métier commente, le comité de portefeuille valide.

| Critère | Poids | Note 1 | Note 5 |
|---|---|---|---|
| Alignement stratégique | 15 | Aucun lien affiché | Priorité du mandat ou axe du schéma directeur |
| Valeur métier / usagers | 15 | Confort de quelques agents | Gain net pour les habitants ou un service entier |
| Obligation réglementaire | 15 | Aucune | Obligation avec échéance proche |
| Urgence | 10 | Peut attendre plus de 2 ans | À engager dans les 6 mois |
| Risque si non réalisé | 10 | Gêne limitée | Arrêt de service, faille ou sanction |
| Faisabilité | 10 | Solution éprouvée, équipe disponible | Solution et ressources incertaines |
| Impact transverse | 10 | Un seul service | Plusieurs directions ou toute la ville |
| Dépendances | 5 | Autonome | Bloqué par d’autres chantiers |
| Complexité | 5 | Mise en œuvre simple | Interfaces, reprise de données, changement lourds |
| Coût estimatif | 5 | Faible | Élevé, avec charges récurrentes |

**Un projet est « projet DG » dès que son score atteint 70/100**, ou, quel que soit le score :
- investissement de plus de 100 000 € TTC ou charge récurrente de plus de 25 000 €/an (détecté d’après les coûts saisis) ;
- arbitrage entre directions, ou désaccord entre le métier et la DSI ;
- engagement du mandat ou impact direct et visible pour les habitants ;
- données sensibles à grande échelle, ou intelligence artificielle touchant les usagers ;
- création de postes, ou arrêt d’un projet déjà arbitré par la DG.

Dans le Hub, les cas de saisine se cochent dans la fiche (« Coût et arbitrage »). Le projet DG porte le badge **DG** ; le portefeuille se filtre par « Arbitrage : Projets DG / Autres projets ».

**Décision** : retenu, retenu sous conditions, différé (avec date de réexamen), refusé (avec motif). Elle est saisie dans la fiche avec sa date. Cinq questions la guident : cap (mandat, schéma directeur), obligation et risque, bénéfice mesurable, coût complet sur 5 ans, capacité à faire. Chaque projet est confronté au schéma directeur (axe, trajectoire, dépendances).

---

## 7. Instances

| Instance | Membres | Rythme | Rôle |
|---|---|---|---|
| Comité d’arbitrage et de suivi des projets | DG, DSI, PMO | 4 par an | Arbitrer les projets DG, suivre leur avancement, recevoir le compte rendu des autres projets ; poursuivre, recadrer ou arrêter |
| Comité de portefeuille (DSI) | DSI, PMO ; RSSI et DPD au besoin | Mensuel | Valider les scores, arbitrer sous le seuil, ajuster la charge, préparer le comité DG |
| Revue de projets | PMO, chefs de projet | Toutes les 2 semaines au plus | Avancement, retards, risques, blocages, fiches incomplètes |
| COPIL projet | Commanditaire (préside), référent métier, chef de projet DSI ; élu ou DGA pour un projet DG | Aux jalons, au moins 2 fois par an | Valider périmètre, planning, budget ; trancher ; prononcer recette et mise en service |
| COTECH projet | Chef de projet DSI, référent métier, prestataires | Selon le projet | Choix techniques et fonctionnels, travaux, tests, préparation du COPIL |

Le COPIL est obligatoire pour tout projet. Hors projet DG, un COPIL léger suffit (30 minutes aux jalons, éventuellement accolé à une réunion de direction). Il se crée dans le volet Gouvernance de la fiche, avec ses membres.

**Revue trimestrielle DG** : le PMO l’imprime depuis le portefeuille (Exporter › « Imprimer la revue trimestrielle DG »). Elle présente les arbitrages demandés (avec cases de décision), les décisions des trois derniers mois, l’avancement des projets DG, le compte rendu des autres projets, les points d’attention et la qualité des fiches.

---

## 8. Communiquer avec les métiers : le plan de communication minimal

Chaque projet dépose dès la planification un plan de communication d’une page reprenant au moins ces cinq moments, avec pour chacun public, canal et date. Le commanditaire signe les messages qui engagent sa direction.

| Moment | Message | Par qui, vers qui |
|---|---|---|
| Lancement | Pourquoi le projet, ce qui va changer, calendrier, qui contacter | Commanditaire → agents concernés |
| Après chaque COPIL | Relevé de décisions sous 48 h, déposé dans l’espace projet | Chef de projet DSI → membres du COPIL et référent |
| Avant la mise en service | Date, formation, assistance, ce qui s’arrête (J-15 puis J-2) | Référent métier → utilisateurs |
| Après la mise en service | Premier bilan, réponses aux questions (J+30) | Référent métier et chef de projet DSI |
| Chaque trimestre | Lettre du portefeuille : décisions de la DG, projets lancés et livrés | PMO → directions |

Les membres d’un projet ont accès à son espace dans le Hub : y renvoyer plutôt que diffuser des pièces jointes.

---

## 9. Documentation centralisée

Tout document est déposé dans l’espace documentaire du projet, **sous son type normalisé** (pas un type saisi à la main), avec ses versions : c’est ce qui permet au Hub de vérifier sa présence.

| Phase | Document | Obligatoire |
|---|---|---|
| Demande | Note d’opportunité (type « Fiche de demande ») | Oui |
| Étude DSI | Charte projet | Oui |
| Arbitrage | Note d’arbitrage | Oui |
| Planification | Plan projet ; plan de communication minimal | Oui ; oui |
| Tout au long | Journal du projet (volet Journal) ; comptes rendus de COPIL et COTECH | Oui ; conseillé |
| Recette | PV de VA, PV de VSR | Oui |
| Clôture | Bilan de clôture ; documentations fonctionnelle, technique, d’exploitation | Oui ; conseillé |

---

## Annexes : trames

### A. Note d’opportunité (1 page) puis charte projet (2 pages)
1. **Contexte et besoin** : situation actuelle, difficulté rencontrée, public concerné.
2. **Objectif** : ce qui doit changer, en une phrase mesurable.
3. **Bénéfices attendus** : pour les habitants, les agents, la Ville ; indicateur de réussite.
4. **Acteurs** : commanditaire, référent métier, chef de projet DSI ; services associés.
5. **Périmètre** : inclus / exclu.
6. **Coût estimé** : investissement (€ TTC), coût annuel (licences, maintenance, hébergement), charge interne.
7. **Calendrier visé** et contraintes (échéance réglementaire, marché, saison).
8. **Risques et dépendances** ; données personnelles, sécurité (avis DPD/RSSI à l’étude).
9. *Charte seulement* : solution envisagée, jalons principaux, composition du COPIL, notation proposée.

### B. Note d’arbitrage (1 page)
Score et détail des critères · cas de saisine DG · coût complet sur 5 ans · avis DPD/RSSI · place dans le schéma directeur · options (faire, différer, alternative) · **décision demandée** · décision prise, date, conditions.

### C. Plan projet
Lots et livrables · jalons datés · ressources (DSI, métier, prestataire) · COPIL et COTECH (membres, rythme) · risques et parades · plan de recette · bascule et accompagnement.

### D. Journal du projet (volet Journal de la fiche)
Une entrée par décision, action, événement ou alerte, au fil de l’eau et au moins toutes les deux semaines : date, fait, qui, suite à donner.

### E. Plan de communication minimal (1 page)
| Moment | Public | Message clé | Canal | Responsable | Date |
|---|---|---|---|---|---|
| Lancement | | | | Commanditaire | |
| Après COPIL | | | Courriel + espace projet | Chef de projet DSI | |
| J-15 / J-2 mise en service | | | | Référent métier | |
| J+30 | | | | Référent métier | |

### F. Bilan de clôture (2 pages)
Objectifs atteints ou non · bénéfices réalisés (indicateurs) · coût final et écart · délai et écart · satisfaction du métier · passage en exploitation (support, documentation, contrat) · retour d’expérience : ce qu’on refera, ce qu’on évitera.
