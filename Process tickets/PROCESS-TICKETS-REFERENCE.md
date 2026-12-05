# Process tickets DSI — document de référence

> **Pour qui** : les techniciens du service Support et Déploiement (SSD) et tout nouvel arrivant au support DSI.
> **Ce document réunit** la procédure écran par écran ([PROCEDURE-TRAITEMENT-TICKET.md](PROCEDURE-TRAITEMENT-TICKET.md)), le guide du support ([GUIDE-SUPPORT-TICKETS 1.pdf](<GUIDE-SUPPORT-TICKETS 1.pdf>), projet du 01/12/2026) et les arbitrages rendus le **05/12/2026**. Quand les deux documents se contredisaient, c'est l'arbitrage du 05/12/2026 qui s'applique.
> **État** : version de travail du 05/12/2026. Les arbitrages, points ouverts, écarts ITIL et sources sont dans un document séparé : [PROCESS-TICKETS-ARBITRAGES.md](PROCESS-TICKETS-ARBITRAGES.md).

---

## Sommaire

1. [Les dix réflexes](#partie-1)
2. [Arbre de décision](#partie-2)
3. [La hot-line : organisation](#partie-3)
4. [Arrivée d'un nouveau ticket et écran du ticket](#partie-4)
5. [Qualifier le ticket](#partie-5)
6. [Orienter : escalade, tâche, arbitrage, groupe, problème](#partie-6)
7. [Traiter](#partie-7)
8. [Fiches par cas d'usage](#partie-8)
9. [Demandes issues du Magasin d'applications](#partie-9)
10. [Résoudre et clôturer](#partie-10)
11. [Routine et communication](#partie-11)
- [Arbitrages, points ouverts, écarts ITIL et sources](PROCESS-TICKETS-ARBITRAGES.md) (document séparé)

---

## Comment lire ce document

> 🎓 **Nouveau sur ITIL ?** Commencez par [ITIL en bref](PROCESS-TICKETS-ITIL.md) : les notions essentielles en une page, avec des schémas, reliées aux étapes de ce guide.

**Conformité ITIL 4** (pratiques « Gestion des incidents » et « Gestion des demandes de service »)

| Pastille | Signification |
|---|---|
| 🟢 **ITIL** | Conforme aux bonnes pratiques ITIL |
| 🟠 **Écart ITIL** | S'écarte des bonnes pratiques ITIL (l'écart est expliqué) |
| ⚪ **Outil** | Mode d'emploi de l'outil, sans enjeu ITIL |

---

<a id="partie-1"></a>

## 1. Les dix réflexes

1. **Tout est tracé dans DSIHUB**, même un « dépannage express ».
2. Les appels passent par la **hot-line : 01 49 60 29 88** (interne 29 88) ou [hot-line@ivry94.fr](mailto:hot-line@ivry94.fr), pas par les lignes directes. Rappelez-le poliment à l'appelant.
3. Distinguez **incident** (cela fonctionnait et ne fonctionne plus) et **demande** (on veut quelque chose).
4. **Réglez l'impact et l'urgence** à la qualification, ne laissez pas les valeurs par défaut sans réfléchir.
5. **Diagnostiquez, documentez, solutionnez.**
6. Cherchez à comprendre **pourquoi** l'utilisateur fait ainsi, pas seulement quel geste il demande.
7. Pour que l'utilisateur reçoive votre message, **envoyez-le** en mode « Réponse e-mail ». « Publier » n'envoie pas de mail.
8. Vous **résolvez**, le demandeur **clôt**.
9. Une demande qui a une procédure dédiée (formulaire du Magasin d'applications) **suit cette procédure**, sauf urgence ou VIP.
10. En cas de doute sur un droit, un accès ou un achat : **arbitrage** avant d'agir.

---

<a id="partie-2"></a>

## 2. Arbre de décision

> 🟢 **ITIL** — Traiter d'abord la sécurité, les incidents majeurs et les incidents répétés, puis trier incident et demande, est conforme.

```mermaid
flowchart TD
    A(["📥 Une sollicitation arrive<br/>appel · mail · chat · Magasin · bureau"]) --> B["🔎 Ticket existant ?<br/>oui : le compléter · non : le créer"]
    B --> Q1{{"1 · La sécurité est-elle en jeu ?"}}
    Q1 -- oui --> S["🔴 Fiche 15 — Sécurité<br/>prévenir le RSSI"]
    Q1 -- non --> Q2{{"2 · Le service public est-il gêné ?<br/>2 sites ou plus · logiciel en panne pour tout un service<br/>réseau ou messagerie global"}}
    Q2 -- oui --> C["🟠 Fiche 16 — Crise<br/>fil Teams « Crise »"]
    Q2 -- non --> Q3{{"3 · Plusieurs signalements identiques ?"}}
    Q3 -- oui --> R["🟡 Fiche 17<br/>groupe de tickets ou Problème"]
    Q3 -- non --> Q4{{"4 · Incident ou demande ?"}}
    Q4 -- incident --> I{{"Résoluble au 1er niveau ?"}}
    I -- oui --> OK["✅ Résoudre ou contourner"]
    I -- non --> ESC["↗️ Escalader au bon groupe<br/>au plus tard en fin de journée"]
    Q4 -- demande --> D["📋 Fiche du cas d'usage<br/>voir le tableau ci-dessous"]

    classDef start fill:#1e3a5f,stroke:#1e3a5f,color:#ffffff
    classDef step fill:#f1f5f9,stroke:#94a3b8,color:#1e293b
    classDef question fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
    classDef danger fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
    classDef warn fill:#ffedd5,stroke:#ea580c,color:#7c2d12
    classDef caution fill:#fef9c3,stroke:#ca8a04,color:#713f12
    classDef ok fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef req fill:#ede9fe,stroke:#7c3aed,color:#3b0764
    class A start
    class B step
    class Q1,Q2,Q3,Q4,I question
    class S danger
    class C warn
    class R,ESC caution
    class OK ok
    class D req
```

Accès direct : [🔴 Sécurité](#fiche-15) · [🟠 Crise](#fiche-16) · [🟡 Incidents répétés](#fiche-17) · [✅ Résoudre](#partie-10) · [↗️ Escalader](#s-6-1) · [📋 Fiches des demandes](#partie-8)

Posez les questions **dans l'ordre** : les trois premières passent avant le tri entre incident et demande.

| Demande | Fiches |
|---|---|
| Arrivée ou départ d'un agent | [1 · Arrivée](#fiche-1) — [2 · Départ ou mobilité](#fiche-2) |
| Compte, mot de passe, droits, boîte mail | [3 · Mot de passe](#fiche-3) — [4 · Compte logiciel métier](#fiche-4) — [5 · Dossier partagé](#fiche-5) — [6 · Documents d'un autre agent](#fiche-6) — [7 · Boîte partagée](#fiche-7) |
| Restauration de fichiers | [8 · Restauration](#fiche-8) |
| Matériel, logiciel, consommable, prêt | [9 · Matériel ou logiciel](#fiche-9) — [10 · Consommables, prêt, certificat](#fiche-10) |
| Téléphonie, réseau, logiciel métier, Mac | [11 · Téléphonie](#fiche-11) — [12 · Réseau](#fiche-12) — [13 · Logiciel métier](#fiche-13) — [14 · Mac](#fiche-14) |
| Projet ou achat d'une nouvelle solution | [18 · Projet](#fiche-18) |
| Autre demande courante | Traiter ou escalader ([§ 6.1](#s-6-1)) |

---

<a id="partie-3"></a>

## 3. La hot-line : organisation

> 🟢 **ITIL** — Un point de contact unique (Service Desk), avec un planning et des remplaçants désignés, est conforme.

**Planning**
- Il est dans le **Calendrier DSI** de DSIHUB (étiquette « HL »). Consultez-le chaque matin.
- Rotation **semaines paires / semaines impaires**, tenue par des agents du service Déploiement et Support.
- Effectif : **2 agents** en général.
- Un agent en **télétravail** prend les appels comme les autres, par la softphonie (Rainbow à ce jour).
- Absence : le **responsable du service Déploiement et Support** désigne le remplaçant.

**Rôle**
- Les agents de hot-line répondent au téléphone et surveillent le **chat en direct** et la boîte [hot-line@ivry94.fr](mailto:hot-line@ivry94.fr).
- Les **nouveaux tickets** sont triés par les techniciens du service Support et Déploiement.
- En général, vous **gardez le ticket** et confiez des **tâches** pour les actions ou interventions. Le transmettre à un collègue reste possible.

**Fermeture**
- Jusqu'à fin décembre 2026 : fermeture le **vendredi matin** (9h30-12h).
- **À partir de janvier 2027** : la fermeture passe au **jeudi** et remplace celle du vendredi. Horaires du jeudi à préciser.
- Pendant la fermeture, le chat affiche le numéro d'urgence.

---

<a id="partie-4"></a>

## 4. Arrivée d'un nouveau ticket et écran du ticket

<a id="s-4-1"></a>

### 4.1 La liste des tickets

> 🟠 **Écart ITIL** — ITIL traite les tickets **par priorité** (impact × urgence), pas par ordre d'arrivée. Le tri « nouveaux en haut » sert à repérer les arrivées, il ne doit pas dicter l'ordre de traitement.

- Par défaut, la **vue Tickets (liste)** est classée par ordre d'arrivée : **les nouveaux en haut**.
- Les icônes KPI **« Nouveaux »**, **« Ouverts »**, **« En cours »**, **« En attente »** filtrent par statut.
- Le filtre **« Groupe »** affiche les tickets confiés à un groupe.
- **Cliquer sur le ticket** ouvre l'écran du ticket.

<a id="s-4-2"></a>

### 4.2 L'écran du ticket

> ⚪ **Outil**

| Panneau | Contenu |
|---|---|
| **Panneau de gauche** | Description du ticket, source et, s'il est résolu, message de résolution |
| **Panneau central** | Commentaires et tâches |
| **Panneau de droite** | Détails : type, assignation, catégorie, demandeur, lieu, dates, etc. Bouton **« éditer »** pour les modifier |

Le bouton **« Mettre en pause »** est en haut à droite de l'écran.

---

<a id="partie-5"></a>

## 5. Qualifier le ticket

<a id="s-5-1"></a>

### 5.1 Les canaux d'entrée

> 🟢 **ITIL** — Enregistrer tous les canaux dans un outil unique et orienter les demandes vers le **catalogue de services** (formulaires du Magasin d'applications) est conforme.

Le canal apparaît dans le champ **« source »** (panneau de gauche et liste des tickets).

| Source dans l'outil | Canal | Part des tickets depuis le 05/06/2026 | Ce qu'il faut vérifier |
|---|---|---|---|
| **Email** | Mail moissonné sur [hot-line@ivry94.fr](mailto:hot-line@ivry94.fr) | environ 64 % | Type, catégorie, **demandeur réel** (mail transféré), pièces jointes. Existe-t-il un formulaire pour cette demande ? ([§ 5.2](#s-5-2)) |
| **Téléphone** | Saisie par le support, case « ticket téléphone » cochée | environ 16 % | Numéro de rappel, site, symptôme exact. Ticket généralement pris en charge directement, donc pas marqué « nouveau » |
| **Magapp** | Formulaire de demande ou d'incident du Magasin d'applications | environ 12 % | Formulaire utilisé, tâches et arbitrage déjà créés ([partie 9](#partie-9)) |
| **Hub** | Saisie directe par un agent DSI | environ 7 % | Demandeur : la personne concernée, pas vous |
| **Live** | Session de chat en direct depuis le Magasin d'applications | environ 1 % (ouvert depuis octobre) | Classer incident ou demande avant de terminer. Pris en charge directement, donc pas marqué « nouveau » |

<a id="s-5-2"></a>

### 5.2 Demande reçue par mail alors qu'un formulaire existe

> 🟢 **ITIL** — Ramener les demandes vers le catalogue de services est conforme. L'exception pour **urgence** (forte gêne du service public) aussi.
>
> 🟠 **Écart ITIL** — L'exception **VIP** : ITIL fixe la priorité selon l'impact et l'urgence, pas selon la fonction du demandeur.

Sont concernées en particulier : création de compte (arrivée d'agent), smartphones et lignes, prêt de matériel, boîte partagée, consommables.

- **Un formulaire existe** : appeler le demandeur et lui demander de refaire sa demande via le Magasin d'applications.
  - **S'il ne répond pas** : le lui demander par **« Réponse e-mail »** (une réponse type existe).
- **Aucun formulaire** : traiter directement la demande reçue par mail.
- **Exception** : une demande **urgente** ou d'un **VIP** (Maire, adjoints, DG, DGA, directeurs) peut être traitée directement. On rappelle quand même le bon process au demandeur.

<a id="s-5-3"></a>

### 5.3 Les champs à vérifier

> 🟢 **ITIL** — Distinguer incident et demande et catégoriser le ticket est conforme.
>
> 🟠 **Écart ITIL** — Le téléphone, le site et le logiciel ne sont pas obligatoires. ITIL recommande un enregistrement complet du ticket.

Cliquer sur **« éditer »** dans le panneau de droite.

| Champ | À vérifier |
|---|---|
| **Type** | **Incident** : quelque chose ne fonctionne plus. **Demande** : besoin d'une tâche, d'un matériel. **Problème** : voir [fiche 17](#fiche-17) |
| **Demandeur** | La personne pour qui le ticket est ouvert, pas celle qui a transféré le mail ni vous |
| **Catégorie / sous-catégorie** | Servent au routage et aux statistiques. La catégorie *Téléphonie* est routée automatiquement vers SIRS - Téléphonie Wifi |
| **Logiciel** | Si une application est en cause, choisir le logiciel métier : le ticket est lié au **chef de projet**, et l'« Aide à la réponse » affiche les documents de l'application et sa base de connaissance ([§ 7.4](#s-7-4)) |
| **Téléphone** | Numéro de rappel du demandeur |
| **Lieu / site** | Indispensable pour intervenir |
| **Impact, urgence, priorité** | Voir [§ 5.4](#s-5-4) |

Le téléphone, le site et le logiciel **ne sont pas obligatoires** dans l'outil, mais il faut les renseigner dès qu'on les connaît.

<a id="s-5-4"></a>

### 5.4 Impact, urgence, priorité

> 🟢 **ITIL** — Une priorité qui découle de l'impact et de l'urgence est conforme.
>
> 🟠 **Écart ITIL** — Les **SLA ne sont pas appliqués** pour le moment. ITIL suppose des délais de prise en charge et de résolution suivis.

**Impact** : une personne / quelques personnes / un service ou une direction / toute la ville.

| Situation | Réglage conseillé |
|---|---|
| Un agent gêné mais pouvant travailler | Valeurs normales (priorité 3) |
| Un agent bloqué, ou échéance proche | Urgence et priorité hautes (4) |
| Un service ou un site entier touché | Impact haut (4) |
| Service public gêné : 2 sites ou plus, logiciel en panne pour au moins tout un service, panne globale (réseau, messagerie…) | Priorité 5 et impact 4 ou plus, puis [fiche 16](#fiche-16) |

- **Demandes urgentes** : celles des VIP (Maire, adjoints, DG, DGA, directeurs) et celles qui touchent fortement le service public. Le support apprécie. Elles peuvent déroger aux procédures ; en cas d'hésitation, demandez un arbitrage.
- La règle automatique marque les demandeurs VIP.
- **SLA** : des délais sont paramétrés dans l'outil (P5 : 15 min / 2 h ; P4 : 30 min / 8 h ; P3 : 60 h ; P2 : 600 h), mais ils **ne sont pas appliqués** pour le moment et sont **à revoir**.

---

<a id="partie-6"></a>

## 6. Orienter : escalade, tâche, arbitrage, groupe, problème

<a id="s-6-1"></a>

### 6.1 Choisir le bon outil

> 🟢 **ITIL** — L'escalade fonctionnelle vers le groupe compétent, avec un délai défini, et l'**approbation** (arbitrage) avant une commande sont conformes.
>
> 🟠 **Écart ITIL** — Le groupe qui reçoit une escalade **n'est pas notifié** : il doit consulter lui-même sa file. ITIL recommande que le groupe soit prévenu de l'assignation.

| Outil | Quand l'utiliser | Effet |
|---|---|---|
| **Escalade** (assignation à un groupe) | Un autre groupe devient responsable du ticket | Le groupe porte le ticket ; l'affectation précédente est remplacée. Statut « En cours (attribué) » |
| **Tâche** | Un autre groupe fait **une action**, vous gardez le ticket | Visible dans « Mes Tâches » des membres |
| **Arbitrage** | Il faut un oui ou un non (achat, droit, boîte, dotation) | **Bloque la résolution et la clôture** tant qu'il n'y a pas de décision ; un refus doit être justifié |
| **Groupe de tickets** | Plusieurs tickets, même panne | Un commentaire est recopié sur **tous** les tickets du groupe ; résolution en cascade |
| **Problème** | Cause de fond à traiter | Les tickets y sont rattachés ; résolution après arbitrage |

⚠️ Dans un groupe de tickets, n'écrivez rien qui ne concerne qu'une seule personne : les autres le verront dans leur ticket.

**Qualification obligatoire avant toute escalade** : un ticket est **qualifié par un agent du SSD** avant d'être escaladé vers un autre groupe ou un technicien hors du support. Qualifier, c'est :

- renseigner la **catégorie** et le **type** ;
- écrire un **diagnostic** : symptômes constatés, utilisateur joint ou non, vérifications faites, raison de l'escalade.

Dans le ticket, le bouton **🔍 Qualifier** enregistre ce diagnostic ; le ticket affiche ensuite **✅ Qualifié SSD**. En cas d'urgence ou de crise, un superviseur peut décider d'escalader sans qualification, en indiquant le motif.

**Tracer chaque appel à l'utilisateur** : bouton **📞 Appel** du ticket. Choisissez le résultat (**Joint**, **Non joint**, **Message laissé**) et ajoutez une note si besoin (ce qui a été dit, rappel prévu). L'appel apparaît dans le journal du ticket, et le nombre d'appels s'affiche sur le bouton.

**Délai d'escalade** : un ticket que le technicien SSD n'arrive pas à résoudre est qualifié puis escaladé **au plus tard en fin de journée**, sauf s'il est en pause.

**Information du groupe** : une escalade à un groupe sans technicien désigné **n'envoie aucun mail**. Chaque groupe suit ses tickets avec le **filtre « Groupe »** de la liste.

**Après une escalade**, c'est le service qui reçoit le ticket qui informe le demandeur et assure le suivi.

<a id="s-6-2"></a>

### 6.2 Vers qui ?

> 🟠 **Écart ITIL** — La téléphonie portable est confiée à une **personne nommée** et non à un groupe, ce qui crée une dépendance à une seule personne (absences, congés).

| Groupe | Sujets |
|---|---|
| **Support et Déploiement** (groupe par défaut) | Premier niveau, problèmes techniques basiques, **premier diagnostic réseau**, matériel, préparation et déploiement de postes et tablettes, interventions sur site, prêts |
| **Frank Plicahrt** (tâche) | **Téléphonie portable** : après arbitrage si haut de gamme et commande |
| **SIRS** | Comptes Windows, droits sur les dossiers, restaurations, boîtes mail, stockage, accès internet. **Groupe par défaut quand on ne sait pas quel sous-groupe SIRS choisir** : SIRS redistribue |
| **SIRS - Système** | Comptes, permissions, services système |
| **SIRS - Réseau / Câblage** | Prises, brassage, commutateurs, câblage. Reçoit l'escalade réseau si le premier diagnostic n'a pas suffi |
| **SIRS - Téléphonie Wifi** | **Téléphonie fixe**, lignes, numéros, postes fixes, Rainbow, Wifi. La catégorie *Téléphonie* y est routée automatiquement. Les anciens groupes « Téléphonie » et « SIRS - Téléphonie Wifi » ne font qu'un : seul ce dernier est utilisé |
| **Bureau des Projets** | Logiciels métier, comptes dans ces logiciels, relations éditeurs |
| **RSSI** | Sécurité, messages suspects, sites ou expéditeurs à bloquer ou débloquer |
| **Administratif** | Commandes, licences, certificats, copieurs, cartouches en attente |
| **RS et Direction** | Arbitrages (boîtes partagées notamment) |
| **Écoles** | Matériel et réseau des écoles |

Repère : environ **un ticket sur trois** est escaladé hors du Support. Les escalades sont fréquentes en téléphonie, réseau et services IT (environ un sur deux), rares sur le matériel (moins d'un sur dix). Environ 38 % des tickets portent au moins une tâche.

<a id="s-6-3"></a>

### 6.3 Écrire une tâche ou une escalade utile

> 🟢 **ITIL** — Une consigne complète, qui évite au destinataire de tout relire, est conforme.

Beaucoup de tâches disent seulement « pouvez-vous traiter cette demande svp ? ». Écrivez plutôt :

```
Action attendue : créer l'accès en lecture au dossier <chemin complet>
Pour : <agent>, <service>
Autorisé par : <responsable ou propriétaire du dossier> (voir commentaire du jj/mm)
Déjà fait : <vérifications, essais>
Échéance : <date et raison>
```

Les tâches se créent dans le **panneau central**, assignées au bon groupe ou à la bonne personne, avec une **date d'échéance** si nécessaire.

---

<a id="partie-7"></a>

## 7. Traiter

<a id="s-7-1"></a>

### 7.1 Compléter les informations et relancer

> 🟢 **ITIL** — Compléter les informations auprès de l'utilisateur avant de diagnostiquer, et relancer selon un rythme défini, est conforme.

- Le demandeur a-t-il fourni **toutes les informations nécessaires** ?
  - **Si non** : l'appeler.
  - **S'il ne répond pas** : « Réponse e-mail » pour demander les informations ou lui demander de rappeler.
- **Relances** : sans réponse, relancer à **J+2**, **J+5** et **J+10**. Tracer chaque relance dans le ticket.
- Après la **3ᵉ relance** restée sans réponse, le ticket peut être **résolu**, avec le motif dans la solution.

<a id="s-7-2"></a>

### 7.2 Les statuts

> 🟢 **ITIL** — Des statuts distincts pour l'attente d'un tiers, la résolution et la clôture sont conformes.
>
> 🟠 **Écart ITIL** — ITIL admet aussi la suspension du délai quand on attend l'**utilisateur**. Ici la pause est réservée aux attentes hors DSI : c'est plus exigeant que la pratique courante.

| Statut | Usage |
|---|---|
| Nouveau | Pas encore pris en charge |
| En cours (attribué) | Confié à un groupe |
| En cours (planifié) | Confié à un technicien. L'application le met **automatiquement** à l'assignation : « planifié » n'indique pas un rendez-vous |
| En attente (pause) | On attend une **action ou une information hors DSI** (prestataire, autre service). Saisir le motif. Le SLA est suspendu |
| Résolu | Solution apportée |
| Clos | Terminé |
| Rejeté | Doublon ou ticket invalide (suppression logique, rien n'est effacé) |

**Mise en pause** : bouton **« Mettre en pause »**, en haut à droite de l'écran, avec le **motif**.
- La pause est **réservée aux attentes hors DSI**. Si on attend le **demandeur**, pas de pause : on l'appelle, puis on lui écrit, et on relance ([§ 7.1](#s-7-1)).
- Sortez le ticket de pause **dès que l'information arrive**.

<a id="s-7-3"></a>

### 7.3 Les modes de réponse

> 🟢 **ITIL** — Séparer les échanges internes de la communication avec l'utilisateur, et tenir l'utilisateur informé, est conforme.

| Mode | Effet |
|---|---|
| **Commentaire simple** (« Publier ») | Visible dans le ticket par le demandeur et les observateurs, mais **aucun mail n'est envoyé** |
| **Note interne** | Visible uniquement par la DSI : diagnostic, échanges entre techniciens |
| **Réponse e-mail** | Envoie un mail au demandeur (observateurs et techniciens en option), qui peut répondre par un lien dans le mail |
| **Résolution** (« Envoyer la solution ») | Donne la solution et passe le ticket à Résolu |

Pour rédiger, utilisez les aides du [§ 7.4](#s-7-4) : réponses types, documents du logiciel, base de connaissance, reformulation par IA.

**Mails automatiques** : à ce jour, seuls les mails au **demandeur** sont actifs, à la création et à la résolution du ticket. Les techniciens et les groupes ne reçoivent pas de mail automatique. (voir [§ 6.1](#s-6-1))

<a id="s-7-4"></a>

### 7.4 Les aides à la réponse

> 🟢 **ITIL** — Réponses types, documents et base de connaissance rattachés au logiciel ou à la catégorie : conforme à la gestion des connaissances. Elles accélèrent la résolution et harmonisent les réponses.

Le bloc **« Aide à la réponse »** se trouve dans le **panneau de droite** de l'écran du ticket. Il est replié par défaut. On le retrouve aussi dans la fenêtre de **Résolution**.

**Réponses types** (« réponses automatiques »)

| Ce qui est proposé | Comment |
|---|---|
| **Réponses de la catégorie** | Les réponses liées à la catégorie du ticket (et à sa sous-catégorie s'il y en a une). Ce groupe **s'ouvre tout seul** quand la catégorie en a |
| **Réponses communes** | Les réponses sans catégorie, utilisables partout, avec une recherche. Dans la fenêtre de Résolution, elles sont **ouvertes d'office** |
| **Aperçu, puis « Utiliser ce template »** | Le texte est inséré dans la zone de réponse, que vous pouvez modifier avant l'envoi |
| **Variables remplies automatiquement** | `{{prenom_demandeur}}`, `{{nom_demandeur}}`, `{{numero_ticket}}`, `{{titre_ticket}}`, `{{categorie}}`, `{{sous_categorie}}`, `{{technicien}}`, `{{date_creation}}` |

Les réponses types se gèrent dans l'**administration des tickets** (Réponses types). Une réponse utile à tous va dans les réponses communes ; une réponse propre à un sujet est rattachée à sa catégorie.

**Documents et base de connaissance** (selon le logiciel ou la catégorie)

> D'où l'intérêt de bien renseigner le **logiciel** ([§ 5.3](#s-5-3)) : c'est lui qui fait apparaître les bons documents.

| Section | Contenu |
|---|---|
| **Documents — <logiciel>** | Apparaît quand un **logiciel** est choisi dans le ticket. Liste les documents **publics** de la fiche de l'application dans le Magasin d'applications (les documents techniques sont exclus). Les favoris sont marqués ⭐. La section s'ouvre seule s'il y en a |
| **Base de connaissance** | Documents de la base de connaissance filtrés **par logiciel** si un logiciel est choisi, **sinon par catégorie** |
| **Parcourir toute la base de connaissance** | Toute la base, chargée à la demande, avec une recherche (nom, description, logiciel, catégorie) |

Sur chaque document : **« Voir »** l'ouvre dans la visionneuse ; **« + Joindre »** l'ajoute en pièce jointe de votre réponse au demandeur.

Qui alimente quoi : les **chefs de projet** tiennent les documents de la fiche de leur application dans le Magasin d'applications ; la **base de connaissance** se gère dans l'administration des tickets, chaque document étant rattaché à un logiciel ou à une catégorie.

**Reformulation par IA**

| Étape | Comment |
|---|---|
| 1 | Rédigez votre texte dans la zone de réponse, puis cliquez sur **« ✨ Reformuler »** |
| 2 | Une **proposition de reformulation** s'affiche sous la zone de réponse : texte plus professionnel et plus clair, même sens |
| 3 | **Utiliser** remplace votre texte par la proposition ; **Ignorer** la rejette. Relisez toujours avant d'envoyer |

- Le bouton n'apparaît que si la fonction est activée dans le paramétrage des tickets (option « reformulation IA »). Le fournisseur d'IA et la consigne donnée à l'IA y sont aussi paramétrés.
- Selon le paramétrage, le texte peut être envoyé à un service d'IA **externe** : évitez d'y mettre des mots de passe ou des données personnelles sensibles.

**Actions automatiques**

> 🟢 **ITIL** — Automatiser les opérations courantes et répétitives, avec une trace dans un ticket, est conforme.

Le bouton **« ⚡ Actions automatiques »** de la vue Tickets propose :

| Action | Ce qu'elle fait |
|---|---|
| **Renouveler mot de passe par SMS** | Génère un mot de passe sécurisé et l'envoie par SMS à un **élu ou un encadrant** ([fiche 3](#fiche-3)) |
| **Changement de mot de passe** | Recherche le compte AD, réinitialise le mot de passe et **crée automatiquement un ticket résolu** |
| **Activer / Désactiver un compte AD** | Change l'état du compte, avec synchronisation vers Office 365 |
| **Déclencher synchro O365** | Propage tout de suite les changements de l'AD vers Office 365 |
| **Analyse mail** | Évalue le risque de compromission de la boîte mail d'un agent ([fiche 15](#fiche-15)) |
| **Prise en main à distance** | Liste les postes connus de Studio IRS et ouvre leur page de prise en main. La session et le consentement de l'utilisateur se gèrent dans Studio IRS ; il faut y avoir un compte |

**Détection des demandes de mot de passe** : quand le titre, la catégorie ou la description d'un ticket parlent de mot de passe ou de compte verrouillé, l'écran du ticket affiche un bandeau **« Ce ticket ressemble à une demande de mot de passe »**. Il lance l'action rapide : recherche AD, changement de mot de passe et **résolution automatique du ticket**. Vérifiez l'identité avant ([fiche 3](#fiche-3)).

---

<a id="partie-8"></a>

## 8. Fiches par cas d'usage

<a id="fiche-1"></a>

### Fiche 1 — Arrivée d'un agent

> 🟢 **ITIL** — Demande standard passée par le catalogue de services, avec un circuit automatisé.

- **Entrée** : formulaire « Arrivée d'agent » du Magasin d'applications. **Plus de création de compte sur simple demande.**
- Demande arrivée autrement : renvoyer vers le formulaire ([§ 5.2](#s-5-2)).
- **Déroulé** : ticket confié à Support et Déploiement → le manager reçoit un lien vers le formulaire d'arrivée → le ticket attend sa réponse → à réception, il repasse en cours avec les tâches.
- **À vérifier** : l'historique peut signaler un échec du déclenchement (c'est arrivé plusieurs fois). Dans ce cas, prévenez et relancez.
- Compte Windows : création **semi-automatique** par un script lancé par SIRS, d'où la tâche « création compte AD » adressée à SIRS. L'automatisation complète est prévue.
- La saisie précoce de l'agent dans le SIRH facilite le processus.

<a id="fiche-2"></a>

### Fiche 2 — Départ ou mobilité d'un agent

> 🟠 **Écart ITIL** — Aucun formulaire ni circuit automatisé : la demande arrive par mail et le suivi est manuel.

Source : note de service 05.26 du 28/05/2026 et ses deux fiches (responsable, agent), sur l'intranet : *Procédures Chartes / Modèles > DSI > Procédure d'arrivée, de changement de service ou de départ*. Renvoyez-y les demandeurs.

**Entrée** : le responsable hiérarchique prévient [hot-line@ivry94.fr](mailto:hot-line@ivry94.fr) **par mail** dès que le départ est confirmé. Créez ou complétez le ticket. Aucun formulaire « Départ » n'existe.

| Moment | Ce qui doit se passer |
|---|---|
| Avant le dernier jour | L'agent supprime ses données privées, dépose ses données professionnelles à l'emplacement convenu avec sa hiérarchie, met un message d'absence |
| Au plus tard le dernier jour effectif | Restitution **à la DSI** : portable et accessoires, casque, smartphone, tablette. Le fixe reste sur le poste. Pas d'échange de matériel entre collègues |
| Départ effectif | Compte suspendu ; mot de passe remplacé par un mot de passe aléatoire ; compte placé dans une unité temporaire |
| Après | Données non partagées (poste, smartphone, messagerie, OneDrive, I:) conservées provisoirement ; certaines archivées, d'autres supprimées au bout de 30 jours |

- **Dérogations**, toujours par mail à la hot-line : prolonger le compte ou la dotation (accord du directeur ou de la directrice, nécessité de service) ; accéder aux données après le départ (demande du directeur ou de la directrice, dans les 30 jours ; la DSI analyse chaque demande).
- Données privées trouvées dans les éléments transmis : le responsable informe la ou le DPD, hiérarchie en copie.
- **Mobilité interne** : la dotation est liée au **poste**, pas à l'agent (sauf directeurs et DG).
- Téléphones remis pour le télétravail : à retourner à la DSI, jamais redéployés par le service.

<a id="fiche-3"></a>

### Fiche 3 — Mot de passe, compte verrouillé, double authentification

> 🟢 **ITIL** — Vérifier l'identité avant une réinitialisation est conforme.
>
> 🟠 **Écart ITIL** — Pour un agent ni élu ni encadrant, la méthode de vérification est laissée au choix du technicien. ITIL (sécurité de l'information) attend une méthode définie et la même pour tous.

- Incident courant, à traiter au premier niveau quand c'est possible.
- **Vérifiez l'identité avant toute réinitialisation** :
  - **élu ou encadrant** : « Actions automatiques > Renouveler mot de passe par SMS ». Le nouveau mot de passe part par SMS au numéro enregistré ;
  - **autre agent** : le technicien traitant choisit le moyen de vérification le plus adapté.
- Une fois l'identité vérifiée : action automatique **« Changement de mot de passe »** (ou le bandeau de l'écran du ticket), qui réinitialise le mot de passe AD et résout le ticket. Compte verrouillé ou désactivé : **« Activer / Désactiver un compte AD »**, puis synchro O365 si besoin ([§ 7.4](#s-7-4)).
- Ne transmettez jamais un mot de passe à un tiers.
- Hors réseau Ville : tutoriel « Changement de mot de passe hors réseau ville ».

<a id="fiche-4"></a>

### Fiche 4 — Compte dans un logiciel métier

> 🟢 **ITIL**

- Créer une tâche au **Bureau des Projets** ou au créateur de compte désigné sur la fiche de l'application.
- Les chefs de projet doivent tenir à jour ce « créateur de compte » dans l'administration du Magasin d'applications.
- **Aucun créateur de compte désigné** sur la fiche de l'application : la tâche va au **Bureau des Projets**.

<a id="fiche-5"></a>

### Fiche 5 — Accès à un dossier partagé, droits, quota

> 🟢 **ITIL** — Accès accordé seulement sur autorisation du responsable : conforme à la gestion des accès.

- La demande doit venir d'un **responsable de service** ou du **propriétaire du dossier**. Sinon : demander leur accord (ce n'est pas un motif de pause, voir [§ 7.2](#s-7-2)).
- Demander le chemin complet du dossier (réponse type disponible).
- Tâche ou escalade à **SIRS**.
- Personne extérieure à la Ville : compte `ext-pnom` ; pas d'accès aux espaces de stockage de la Ville sans convention.

<a id="fiche-6"></a>

### Fiche 6 — Accéder aux documents ou à la boîte d'un autre agent

> 🟢 **ITIL**

| Cas | Qui autorise |
|---|---|
| L'intéressé est présent ou d'accord | Son accord suffit (le demander directement) |
| Absent ou parti, **un seul fichier** | Un responsable de service DSI ou le DSI (retrouver le fichier d'abord) |
| Absent ou parti, **boîte, dossier personnel, OneDrive** | Le directeur ou la directrice de l'agent |
| L'agent absent est un directeur | Le ou la DGA du secteur |

En cas de doute sur la confidentialité : avis du RSSI, tracé dans le ticket. Le transfert systématique vers une boîte personnelle est interdit.

<a id="fiche-7"></a>

### Fiche 7 — Boîte partagée, boîte générique, liste de distribution

> 🟢 **ITIL** — Demande avec approbation et mise à jour du référentiel.

- **Aucune création sans validation du DSI.**
- Entrée : formulaire « Demande de boîte mail partagée » (usage, responsable, membres, date de fin si provisoire, justification). Il crée l'**arbitrage** et l'entrée au référentiel.
- Après accord : tâche à SIRS, puis vérifier que la boîte figure dans [dsihub.ivry.local/boites-partagees](https://dsihub.ivry.local/boites-partagees).

<a id="fiche-8"></a>

### Fiche 8 — Restauration (fichier, boîte, base, machine)

> 🟢 **ITIL**

- Demander le chemin exact, le nom et la date approximative de la dernière bonne version.
- Escalade ou tâche à **SIRS**.
- **Celui qui restaure** renseigne le registre : `X:\DSI\GOUVERNANCE\REFERENTIELS\REGISTRES\Registre des restaurations.xlsx`.

<a id="fiche-9"></a>

### Fiche 9 — Matériel ou logiciel (dotation, remplacement)

> 🟢 **ITIL** — Dotations standard sans approbation, dotations hors standard avec approbation : conforme.

Source : « DOCTRINE GENERALE DOTATIONS.docx » (SharePoint DSI, 04/09/2024, signalé comme inachevé).

**Sans arbitrage**

| Besoin | Dotation |
|---|---|
| Petit matériel et consommables | À délivrer, sauf demande excessive (par exemple 20 souris) |
| Smartphone standard, photo ou durci | Demande du responsable de service |
| Ordinateur fixe | PC Windows, 1 écran 24 pouces, clavier, souris, webcam, logiciels standard ; Adobe ou Autodesk si remplacement d'agent |
| Portable (télétravail ou mobilité) | 1 PC au choix selon les stocks, écran 24 pouces, station, claviers et souris |
| Double dotation fixe + portable | Port de charge contre-indiqué (certificat), interventions liées aux fonctions, ou Maire, adjoints, DG, directeur de cabinet |
| Double écran | De base avec un portable ; avec un fixe, si la dématérialisation est la tâche principale |
| Matériel défectueux | Remplacement par équivalent (4 ans au moins pour un matériel non affecté ; pas d'imprimante individuelle) |

**Avec arbitrage** (demande motivée) : le **responsable du service support arbitre d'abord**. Le **DSI** arbitre si le responsable ne répond pas sous une semaine, s'il est absent, ou s'il le demande :
- smartphone haut de gamme (iPhone ou plus de 250 €) ;
- iMac, Linux, MacBook, portable ou configuration non standard, disque externe ;
- autres doubles dotations, second écran sans dématérialisation, grand écran en nouvelle demande ;
- imprimante individuelle, logiciel payant (Adobe, Canva, AutoCAD, Revit) ou logiciel individuel.

**Avec arbitrage d'un chef de projet** : matériel spécifique non affecté à un agent, de plus de 4 ans.

**Ensuite**
- Après accord : commande par la procédure des demandes de commandes (devis obligatoire), puis tâche de préparation à Support et Déploiement.
- **Smartphone ou ligne mobile** : **arbitrage** si haut de gamme, puis **commande**, puis **tâche à Frank Plicahrt**. Le formulaire « Demande de ligne et/ou téléphone portable » ne crée ni arbitrage ni tâche : les ajouter à la main.
- Tout achat de solution numérique par un service doit d'abord être validé techniquement par la DSI.

<a id="fiche-10"></a>

### Fiche 10 — Consommables, prêt de matériel, certificat électronique

> 🟢 **ITIL**

- Les tuiles « Consommables » et « Prêts » du Magasin d'applications ouvrent des **modules dédiés**, pas un ticket ordinaire.
- Demande reçue par un autre canal : orienter vers la tuile ([§ 5.2](#s-5-2)).
- Certificat électronique : formulaire dédié ; il crée les tâches « Commander » et « Révoquer l'ancien » pour l'Administratif. La copie de pièce d'identité jointe ne doit pas circuler hors du ticket.

<a id="fiche-11"></a>

### Fiche 11 — Téléphonie

> 🟢 **ITIL**

- Fixe, softphone (Rainbow), mobile. Relever le numéro, le poste, le site.
- **Téléphonie fixe** : **SIRS - Téléphonie Wifi** ; la catégorie *Téléphonie* y est routée automatiquement.
- **Mobile** (nouvelle ligne, nouveau téléphone) : [fiche 9](#fiche-9).

<a id="fiche-12"></a>

### Fiche 12 — Réseau, Wifi, VPN, lecteurs réseau, impression

> 🟢 **ITIL** — Diagnostic au premier niveau, puis escalade fonctionnelle.

- Vérifier d'abord : un seul poste ou plusieurs ? un seul site ?
- Plusieurs sites ou tout un site : [fiche 16](#fiche-16).
- **Premier diagnostic par Support et Déploiement**, puis escalade à **SIRS** (Réseau, Câblage, Wifi ou Système selon le cas) si ce n'est pas réglé, au plus tard en fin de journée.
- Copieurs : Administratif pour la commande, le déplacement ou le contrat ; intervention du prestataire tracée dans le ticket.

<a id="fiche-13"></a>

### Fiche 13 — Logiciel métier

> 🟢 **ITIL**

- Renseigner le **logiciel** dans le ticket : l'« Aide à la réponse » propose alors les documents publics de l'application et sa base de connaissance, à consulter ou à joindre à la réponse ([§ 7.4](#s-7-4)).
- Premier diagnostic (poste, droits, navigateur, reproductibilité), puis escalade au **Bureau des Projets**.
- Joindre le message d'erreur exact et une capture.

<a id="fiche-14"></a>

### Fiche 14 — Poste Mac

> 🟢 **ITIL** — Point de contact unique, y compris pour le matériel suivi par un prestataire.

- L'utilisateur appelle la hot-line comme tout le monde ; il ne contacte pas le prestataire.
- Premier diagnostic par la hot-line. Si la DSI sait traiter : Support et Déploiement ou SIRS, en documentant. Sinon : **la DSI** appelle le prestataire (O2i), de préférence avec un technicien en accompagnement.

<a id="fiche-15"></a>

### Fiche 15 — Sécurité

> 🟢 **ITIL** — Traitement prioritaire et implication du RSSI : conforme à la gestion de la sécurité de l'information.

- Compte compromis, saisie sur un site frauduleux, chiffrement, fuite : **prévenir immédiatement le RSSI**, ne pas attendre la file des tickets.
- Affecter le RSSI comme technicien ou observateur sur tout ticket touchant à la sécurité.
- Utiliser les **fiches réflexes InterCERT France** (qualification et endiguement).
- Message suspect ou à débloquer : catégories « Suspicion de spam » et « Déblocage de messages ».
#### Vérifier une boîte mail peut-être compromise

**Signes d'alerte** : l'agent a saisi ses identifiants sur un site douteux ; ses contacts reçoivent des mails qu'il n'a pas envoyés ; il reçoit des retours d'erreur en masse ; des règles de messagerie ou des transferts qu'il n'a pas créés apparaissent ; il reçoit des demandes de double authentification qu'il n'a pas faites.

1. **Prévenir le RSSI** et l'ajouter comme technicien ou observateur sur le ticket.
2. Lancer **« ⚡ Actions automatiques » > « Analyse mail »** :
   - rechercher l'agent dans l'AD ;
   - l'application lance un scan de sa boîte sur les **7 derniers jours** avec l'outil Analyse-mail. Il examine les **connexions**, les **règles de messagerie** et le **journal d'audit** de la boîte ;
   - le scan peut prendre jusqu'à 3 minutes.
3. **Lire le résultat** :

> Conduite proposée, en attente de validation : voir le [point ouvert A16](PROCESS-TICKETS-ARBITRAGES.md#s-1-2). En attendant, la décision de désactiver un compte se prend avec le RSSI.

| Verdict (avec un score sur 10) | Que faire |
|---|---|
| 🔴 **Compromission probable** | Endiguement immédiat avec le RSSI : changer le mot de passe (action « Changement de mot de passe »), désactiver le compte si besoin (« Activer / Désactiver un compte AD » puis « Déclencher synchro O365 »), puis suivre les fiches réflexes InterCERT |
| 🟠 **Signaux à vérifier** | Examen des signaux par le RSSI avant toute décision ; prévenir l'agent de rester vigilant |
| 🟢 **RAS** | Aucun signal fort sur la période : le noter dans le ticket ; refaire l'analyse si de nouveaux signes apparaissent |

   Le détail liste chaque signal détecté avec sa gravité (critique, haute, moyenne, basse), ainsi que le nombre de connexions, de règles et d'événements d'audit examinés.
4. **Tracer** le verdict, le score et les signaux dans une **note interne** du ticket.
5. Plusieurs boîtes compromises en même temps : c'est une **crise** ([fiche 16](#fiche-16)).

<a id="fiche-16"></a>

### Fiche 16 — Incident majeur et crise

> 🟢 **ITIL** — Procédure d'incident majeur avec un responsable désigné et un canal unique : conforme.

> 🚨 **PRIORITÉ ABSOLUE** — Dès que le critère de crise est atteint, la crise passe **avant tous les autres tickets**. Le reste attend.

#### Quand ouvrir un fil « Crise » ?

Ouvrez un fil dans le canal Teams **« Crise »** dès que le **service public est gêné**. L'application peut aussi créer l'alerte automatiquement (étape 2 ci-dessous), mais n'attendez pas qu'elle le fasse.

| Situation | Crise ? |
|---|---|
| Panne ou dégradation qui touche **au moins 2 sites** | ✅ Oui |
| Un **logiciel entièrement en panne** qui touche **au moins tout un service**, même sur un seul site | ✅ Oui |
| **Panne globale** : réseau, messagerie, accès internet, téléphonie… | ✅ Oui |
| Attaque qui touche plusieurs postes ou comptes (chiffrement, compromission en série) | ✅ Oui, et [fiche 15](#fiche-15) en parallèle |
| Une partie d'un service, ou un logiciel qui fonctionne en mode dégradé pour quelques agents | ❌ Non : impact haut (4), traitement prioritaire normal |
| Un seul agent bloqué | ❌ Non : urgence et priorité hautes (4) |

- **C'est à vous d'apprécier**, sans attendre un déclenchement automatique ni l'accord d'un responsable.
- Plusieurs appels ou tickets sur le même symptôme en peu de temps sont un signal d'alerte : vérifiez tout de suite s'il s'agit d'une crise.
- En cas de doute, ouvrez le fil : il vaut mieux une alerte de trop qu'une crise découverte tard.

#### Que faire, dans l'ordre

1. **Ticket de crise** : créer ou choisir le ticket principal ; le passer en **priorité 5** et **impact 4 ou plus** ; titre explicite (symptôme, sites, logiciel).
2. **Fil Teams « Crise »** :
   - vérifier d'abord qu'il n'existe pas déjà : quand l'alerte Teams est activée, l'application publie une **carte automatique** dans le canal dès qu'un ticket atteint les seuils de priorité et d'impact, puis à chaque mise à jour du ticket ;
   - sinon, ouvrir le fil et y écrire : **numéro du ticket**, symptôme, sites et logiciels touchés, heure de début, ce qui a déjà été constaté.
3. **Leader de crise** : appeler (ne pas seulement écrire) le responsable infra, le RSSI ou le DSI, à défaut un responsable de service ou un chef de projet. Le leader **se désigne** dans le fil.
4. **Regrouper les tickets** des utilisateurs touchés dans un **groupe de tickets** rattaché au ticket de crise : un seul commentaire informe tout le monde, et la résolution se fait en cascade ([§ 6.1](#s-6-1)).
5. **Hot-line** : répondre aux appelants de façon homogène (panne connue, en cours de traitement) et rattacher chaque nouveau signalement au groupe, sans ouvrir de ticket isolé.
6. **Échanges** : le fil Teams est le **seul** lieu d'échange écrit de la crise. Pas de messages privés ni de mails en parallèle.
7. **Communication** : le support signale au leader quand une communication large est nécessaire. La communication vers la DG et les élus revient au **DSI ou au leader**.
8. **Fin de crise** :
   - résoudre le ticket de crise, ce qui résout les tickets du groupe en cascade ; l'application publie aussi une carte de résolution dans le canal ;
   - l'annoncer dans le fil ;
   - **rapport d'incident** à la demande du DSI.
9. **Après** : si la cause de fond reste à traiter, créer un **Problème** ([fiche 17](#fiche-17)).

<a id="fiche-17"></a>

### Fiche 17 — Incidents répétés

> 🟠 **Écart ITIL** — La gestion des problèmes existe dans l'outil mais n'est pas pratiquée : aucun ticket de type Problème n'a été créé à ce jour.

- Même panne en même temps : créer un **groupe de tickets** et résoudre en cascade.
- Cause récurrente : **tout technicien** crée un **Problème** dès **3 tickets** sur la même cause, et y rattache les tickets. Sa résolution passe par un arbitrage.

<a id="fiche-18"></a>

### Fiche 18 — Projet, nouvelle solution, formation

> 🟢 **ITIL**

- Un projet demande au minimum une étude préalable : l'adresser au **Bureau des Projets**.
- Remontez les besoins de formation constatés pendant l'assistance.

---

<a id="partie-9"></a>

## 9. Demandes issues du Magasin d'applications

> 🟢 **ITIL** — Catalogue de services avec des formulaires qui créent tâches et approbations : conforme.

| Entrée | Ce que l'application fait | Ce qui vous reste |
|---|---|---|
| **Déclarer un incident** | Ticket incident. « Je suis bloqué » : urgence et priorité 4. « Tout le monde » : impact 4, mention *[INCIDENT GENERAL]* | Vérifier la gravité, catégoriser, [fiche 16](#fiche-16) si besoin |
| **Faire une demande — autre** | Ticket demande, texte libre | Qualifier ; renvoyer vers un formulaire s'il en existe un |
| **Arrivée d'agent** | Ticket, groupe Support et Déploiement, formulaire envoyé au manager | [Fiche 1](#fiche-1) |
| **Boîte mail partagée** | Ticket, arbitrage RS et Direction, entrée au référentiel | [Fiche 7](#fiche-7) |
| **Certificat électronique** | Ticket et deux tâches Administratif | Suivre les tâches |
| **Ligne ou téléphone portable** | Ticket seul | Arbitrage si haut de gamme, commande, tâche à Frank Plicahrt ([fiche 9](#fiche-9)) |
| **Consommables / Prêt** | Module dédié | Suivre dans le module |

La visibilité de ces entrées dépend du paramétrage et du profil de l'utilisateur. Le demandeur peut suivre son ticket, le commenter et le clore depuis le Magasin d'applications.

---

<a id="partie-10"></a>

## 10. Résoudre et clôturer

> 🟢 **ITIL** — Résolution par le technicien, clôture par l'utilisateur (ou automatique), solution réutilisable : conforme.
>
> 🟠 **Écart ITIL** — La confirmation par l'utilisateur avant résolution n'est demandée que « si possible ».

**Avant de résoudre**
- [ ] Le besoin est traité et, si possible, vérifié avec l'utilisateur
- [ ] La solution est écrite de façon réutilisable (cause, action, vérification)
- [ ] Catégorie et logiciel sont justes
- [ ] Les tâches sont terminées ou déclarées sans objet
- [ ] L'arbitrage éventuel a reçu sa décision (sinon l'application refuse)
- [ ] Les registres sont à jour (restauration, boîte partagée)

**Résoudre**
- Utiliser **« Résolution »** : le ticket passe à **Résolu** et le message de résolution part au demandeur ; il s'affiche ensuite dans le panneau de gauche.
- La fenêtre de Résolution ouvre d'office les **réponses communes** ; les variables (prénom, numéro de ticket…) sont remplies automatiquement ([§ 7.4](#s-7-4)).
- Demandeur injoignable : après **3 relances** (J+2, J+5, J+10), résoudre en indiquant le motif.

**Clôturer**
- C'est au **demandeur de clore**. N'utilisez « Fermer » qu'avec son accord. Ne closez pas prématurément.
- Sans action, un ticket résolu est clos automatiquement après **7 jours**.
- Le demandeur peut rouvrir pendant 7 jours ; au-delà, nouveau ticket.
- Doublon ou ticket sans objet : « Rejeté », avec un commentaire qui renvoie au bon ticket.

---

<a id="partie-11"></a>

## 11. Routine et communication

> 🟢 **ITIL** — Revue régulière de la file et des tickets anciens : conforme à l'amélioration continue.

**Routine**
- **Matin** : planning hot-line, tickets nouveaux, critiques, retours de pause, relances du jour (J+2, J+5, J+10).
- **Fin de journée** : aucun ticket pris en charge sans trace de l'action faite ou prévue ; escalader ce qui n'a pas pu être résolu ([§ 6.1](#s-6-1)).
- **Chaque semaine** : relancer ou solder ses tickets anciens. Au 01/12/2026, environ 350 tickets sont ouverts, dont plus de la moitié depuis plus de 30 jours.

**Communication** : ne diffusez pas hors de la DSI une information interne avant le moment décidé ; devoir de confidentialité, même hors temps de travail.
