# Guide du support — traiter un ticket de bout en bout

> **Pour qui :** un nouvel arrivant au support DSI.
> **État :** projet à valider (version du 01/12/2026). La dernière partie liste les points à arbitrer.
> **Compléments :** `GUIDE-TECHNICIEN-TICKETS.md` explique les écrans, `DOCTRINE-DSI.md` donne le texte des règles.

## Comment lire ce guide

Chaque consigne porte son origine. Ne confondez pas une règle et une habitude.

| Repère | Signification |
|---|---|
| **[R]** | Règle écrite : doctrine, note de service ou consigne de REDI |
| **[A]** | Comportement de l'application, vérifié dans le code ou le paramétrage |
| **[P]** | Pratique observée dans l'historique des tickets |
| **[D]** | Précision donnée par la direction de la DSI le 01/12/2026 |
| **[?]** | Proposition de ce guide, non validée. Voir la partie 9 |

---

## 1. Les dix réflexes

1. **Tout est tracé dans DSIHUB**, même un « dépannage express ». [R]
2. Les appels passent par la **hot-line : 01 49 60 29 88** (interne 29 88) ou `hot-line@ivry94.fr`, pas par les lignes directes. Rappelez-le poliment à l'appelant. [R]
3. Distinguez **incident** (cela fonctionnait et ne fonctionne plus) et **demande** (on veut quelque chose). [R]
4. **Réglez l'impact et l'urgence** à la qualification, ne laissez pas les valeurs par défaut sans réfléchir. [R]
5. **Diagnostiquez, documentez, solutionnez.** [R] (REDI du 27/11/2026)
6. Cherchez à comprendre **pourquoi** l'utilisateur fait ainsi, pas seulement quel geste il demande. [R] (REDI du 27/11/2026)
7. Pour que l'utilisateur reçoive votre message, **envoyez-le** (mode « Réponse e-mail »). « Publier » n'envoie pas de mail. [R] [A]
8. Vous **résolvez**, le demandeur **clôt**. [R]
9. Une demande qui a une procédure dédiée (formulaire du Magasin d'applications) **suit cette procédure**. [R]
10. En cas de doute sur un droit, un accès ou un achat : **arbitrage** avant d'agir. [R]

---

## 2. Arbre de décision

![Arbre de décision : chercher un ticket existant ; sécurité (fiche 15) ; gêne du service public (fiche 16) ; signalements identiques (fiche 17) ; puis incident (résoudre, ou escalader) ou demande (fiches 1 à 14 et 18).](images/arbre-decision-support.svg)

Posez les questions **dans l'ordre** : les trois premières passent avant le tri entre incident et demande.

---

## 3. Qualifier

### 3.0 La hot-line : qui fait quoi

**Planning**
- Il est dans le **Calendrier DSI** de DSIHUB (étiquette « HL »). Consultez-le chaque matin. [A]
- Rotation **semaines paires / semaines impaires**, tenue par des agents du service Déploiement et Support. [A]
- Effectif : **2 agents** en général. [D]
- Un agent en **télétravail** prend les appels comme les autres, par la softphonie (Rainbow à ce jour). [D]
- Absence : le **responsable du service Déploiement et Support** désigne le remplaçant. [D]

**Rôle**
- Les agents de hot-line répondent au téléphone et surveillent le **chat en direct** et la boîte `hot-line@ivry94.fr`. [D]
- Les **nouveaux tickets** sont triés par les techniciens du service Support et Déploiement. [D]
- En général, vous **gardez le ticket** et confiez des **tâches** pour les actions ou interventions. Le transmettre à un collègue reste possible. [D]

**Fermeture**
- Jusqu'à fin décembre 2026, la hot-line ferme le **vendredi matin** (9h30-12h). [D]
- **À partir de janvier 2027**, la fermeture passe au **jeudi** et remplace celle du vendredi. [D] Les horaires du jeudi restent à préciser (voir A8).
- Pendant la fermeture, le chat affiche le numéro d'urgence. [D]

### 3.1 Les canaux d'entrée

| Canal | Part des tickets depuis le 05/06/2026 [P] | Ce qu'il faut vérifier |
|---|---|---|
| Mail à `hot-line@ivry94.fr` | environ 64 % | Type, catégorie, demandeur réel (mail transféré), pièces jointes |
| Téléphone (saisie par le support) | environ 16 % | Numéro de rappel, site, symptôme exact |
| Magasin d'applications | environ 12 % | Formulaire utilisé, tâches et arbitrage déjà créés |
| Saisie directe dans DSIHUB | environ 7 % | Demandeur (la personne concernée, pas vous) |
| Chat en direct | environ 1 % (ouvert depuis octobre) | Classer incident ou demande avant de terminer |

### 3.2 Les champs à renseigner

- **Type** : incident, demande (ou problème, voir fiche 17).
- **Demandeur** : la personne pour qui le ticket est ouvert. [A]
- **Catégorie et sous-catégorie** ; **logiciel** quand une application est en cause. Ils servent au routage et aux statistiques. [A]
- **Téléphone et site** : indispensables pour rappeler et intervenir. [?]
- **Impact et urgence** : voir ci-dessous.

### 3.3 Urgence, impact, priorité

| Situation | Réglage conseillé [?] |
|---|---|
| Un agent gêné mais pouvant travailler | Valeurs normales (priorité 3) |
| Un agent bloqué, ou échéance proche | Urgence et priorité hautes (4) |
| Un service ou un site entier touché | Impact haut (4) |
| Service public gêné : 2 sites ou plus, ou logiciel majeur | Priorité 5 et impact 4 ou plus, puis fiche 16 |

- **Demandes urgentes** [R] : celles des VIP (Maire, adjoints, DG, DGA, directeurs) et celles qui touchent fortement le service public. C'est le support qui apprécie. Elles peuvent déroger aux procédures ; en cas d'hésitation, demandez un arbitrage.
- La règle automatique marque les demandeurs VIP. [A]
- **Délais (SLA) paramétrés pour les incidents** [A] :

| Priorité | Prise en charge | Résolution |
|---|---|---|
| 5 — très haute | 15 min | 2 h |
| 4 — haute | 30 min | 8 h |
| 3 — normale | non défini | 60 h |
| 2 — basse | non défini | 600 h |

Ces durées n'ont pas été présentées comme arbitrées (voir A4).

---

## 4. Orienter : escalade, tâche, arbitrage, groupe, problème

### 4.1 Choisir le bon outil

| Outil | Quand l'utiliser | Effet [A] |
|---|---|---|
| **Escalade** (assignation à un groupe) | Un autre groupe devient responsable du ticket [D] | Le groupe porte le ticket ; l'affectation précédente est remplacée |
| **Tâche** | Un autre groupe fait **une action**, vous gardez le ticket [D] | Visible dans « Mes Tâches » ; les membres sont prévenus |
| **Arbitrage** | Il faut un oui ou un non (achat, droit, boîte, dotation) | **Bloque la résolution et la clôture** tant qu'il n'y a pas de décision ; un refus doit être justifié |
| **Groupe de tickets** | Plusieurs tickets, même panne | Un commentaire est recopié sur **tous** les tickets du groupe ; résolution en cascade |
| **Problème** | Cause de fond à traiter | Les tickets y sont rattachés ; résolution après arbitrage |

> ⚠️ Dans un groupe de tickets, n'écrivez rien qui ne concerne qu'une seule personne : les autres le verront dans leur ticket.

> ⚠️ Les mails automatiques actifs ne concernent que le **demandeur** (création, résolution). [A] Après une escalade, ne supposez pas que le groupe a été prévenu : une tâche, ou un message, rend la demande explicite. [?]

**Après une escalade, c'est le service qui reçoit le ticket qui informe le demandeur et assure le suivi.** [D]

Aucun délai de diagnostic avant escalade n'est fixé à ce jour (voir A5).

**Qualification obligatoire avant d'escalader (règle du 05/12/2026).** Avant toute escalade, l'agent SSD qualifie le ticket avec le bouton **🔍 Qualifier** : catégorie, type et diagnostic écrit (utilisateur joint ou non, vérifications faites). En cas d'urgence, un superviseur peut décider d'escalader sans qualification, en indiquant le motif. Tracez chaque appel à l'utilisateur avec le bouton **📞 Appel** (joint, non joint, message laissé).

### 4.2 Vers qui ?

| Groupe | Sujets constatés [P] |
|---|---|
| **Support et Déploiement** (groupe par défaut) | Premier niveau, matériel, préparation et déploiement de postes, tablettes et smartphones, interventions sur site, prêts |
| **SIRS** | Comptes Windows, droits sur les dossiers, restaurations, boîtes mail, stockage, accès internet |
| **SIRS - Système** | Comptes, permissions, services système |
| **SIRS - Réseau / Câblage** | Prises, brassage, commutateurs, câblage |
| **SIRS - Téléphonie Wifi** (parfois « Téléphonie ») | Lignes, numéros, postes fixes, Rainbow, Wifi. La catégorie *Téléphonie* y est routée automatiquement [A] |
| **Bureau des Projets** | Logiciels métier, comptes dans ces logiciels, relations éditeurs |
| **RSSI** | Sécurité, messages suspects, sites ou expéditeurs à bloquer ou débloquer |
| **Administratif** | Commandes, licences, certificats, copieurs, cartouches en attente |
| **RS et Direction** | Arbitrages (boîtes partagées notamment) |
| **Écoles** | Matériel et réseau des écoles |

Repère [P] : environ **un ticket sur trois** est escaladé hors du Support. Les escalades sont fréquentes en téléphonie, réseau et services IT (environ un sur deux), rares sur le matériel (moins d'un sur dix). Environ 38 % des tickets portent au moins une tâche.

### 4.3 Écrire une tâche ou une escalade utile [?]

Beaucoup de tâches disent seulement « pouvez-vous traiter cette demande svp ? ». [P] Le destinataire doit alors tout relire. Écrivez plutôt :

```
Action attendue : créer l'accès en lecture au dossier <chemin complet>
Pour : <agent>, <service>
Autorisé par : <responsable ou propriétaire du dossier> (voir commentaire du jj/mm)
Déjà fait : <vérifications, essais>
Échéance : <date et raison>
```

---

## 5. Traiter

### 5.1 Les statuts

| Statut | Usage |
|---|---|
| Nouveau | Pas encore pris en charge |
| En cours (attribué) | Confié à un groupe |
| En cours (planifié) | Confié à un technicien. L'application le met **automatiquement** à l'assignation [A] : « planifié » n'indique pas un rendez-vous |
| En attente | On attend le demandeur ou un tiers. **Saisir le motif.** Le SLA est suspendu [A] |
| Résolu | Solution apportée |
| Clos | Terminé |
| Rejeté | Doublon ou ticket invalide (suppression logique, rien n'est effacé) |

Sortez le ticket de « En attente » dès que l'information arrive. Ce statut est peu utilisé alors que de nombreux tickets restent ouverts longtemps. [P]

**Demandeur qui ne répond pas :** après **3 relances** restées sans réponse, le ticket peut être résolu. [D] Tracez chaque relance dans le ticket et indiquez le motif dans la solution. [?]

### 5.2 Les quatre modes de réponse [A]

| Mode | À utiliser pour |
|---|---|
| **Commentaire simple** (« Publier ») | Ajouter une information au ticket, sans envoi de mail |
| **Note interne** | Diagnostic et échanges DSI, non destinés au demandeur |
| **Réponse e-mail** | Écrire au demandeur |
| **Résolution** (« Envoyer la solution ») | Donner la solution et passer le ticket à Résolu |

Des **réponses types** (demande de précisions, prise en main à distance, mot de passe réinitialisé, passage sur site, etc.) et des **tutoriels** de la base documentaire (VPN, messagerie, OneDrive, imprimante par défaut…) sont disponibles : utilisez-les. [A]

---

## 6. Fiches par cas d'usage

### Fiche 1 — Arrivée d'un agent
- **Entrée :** formulaire « Arrivée d'agent » du Magasin d'applications. **Plus de création de compte sur simple demande.** [R]
- Si la demande arrive autrement : renvoyez vers le formulaire (une réponse type existe pour l'ancienne procédure). [A]
- **Déroulé [A] :** ticket créé et confié à Support et Déploiement → le manager reçoit un lien vers le formulaire d'arrivée → le ticket attend sa réponse → à réception il repasse en cours, avec les tâches.
- **À vérifier :** l'historique peut signaler un échec du déclenchement (c'est arrivé plusieurs fois). [P] Dans ce cas, prévenez et relancez.
- Compte Windows : la création est aujourd'hui **semi-automatique**, par un script lancé par SIRS. D'où la tâche « création compte AD » adressée à SIRS. L'automatisation complète est prévue. [D]
- La saisie précoce de l'agent dans le SIRH facilite le processus. [R] (REDI)

### Fiche 2 — Départ ou mobilité d'un agent
Source : note de service 05.26 du 28/05/2026 et ses deux fiches (responsable, agent). Elles sont sur l'intranet : *Procédures Chartes / Modèles > DSI > Procédure d'arrivée, de changement de service ou de départ*. Renvoyez-y les demandeurs, car elles peuvent évoluer. [R]

**Entrée :** le responsable hiérarchique prévient `hot-line@ivry94.fr` **par mail** dès que le départ est confirmé. Créez ou complétez le ticket. Aucun formulaire « Départ » n'existe dans le Magasin d'applications. [R] [A]

| Moment | Ce qui doit se passer [R] |
|---|---|
| Avant le dernier jour | L'agent supprime ses données privées, dépose ses données professionnelles à l'emplacement convenu avec sa hiérarchie, met un message d'absence |
| Au plus tard le dernier jour effectif | Restitution **à la DSI** : portable et accessoires, casque, smartphone, tablette. Le fixe reste sur le poste. Pas d'échange de matériel entre collègues |
| Départ effectif | Compte suspendu ; mot de passe remplacé par un mot de passe aléatoire, compte placé dans une unité temporaire |
| Après | Données non partagées (poste, smartphone, messagerie, OneDrive, I:) conservées provisoirement ; certaines sont archivées, d'autres supprimées au bout de 30 jours |

**Dérogations** [R], toujours par mail à la hot-line :
- prolonger le compte ou la dotation : avec l'accord du directeur ou de la directrice, pour nécessité de service ;
- accéder aux données après le départ : demande du directeur ou de la directrice, dans les 30 jours. La DSI analyse chaque demande.

- Données privées trouvées dans les éléments transmis : le responsable informe la ou le DPD, hiérarchie en copie. [R]
- **Mobilité interne :** la dotation est liée au **poste**, pas à l'agent (sauf directeurs et DG). [R]
- Téléphones remis pour le télétravail : à retourner à la DSI, jamais redéployés par le service. [R]

### Fiche 3 — Mot de passe, compte verrouillé, double authentification
- Incident courant, à traiter au premier niveau quand c'est possible.
- **Vérifiez l'identité avant toute réinitialisation** [D] :
  - élu ou encadrant : « Actions > Renouveler mot de passe par SMS ». Le nouveau mot de passe part par SMS au numéro enregistré ; [D] [A]
  - autre agent : questions posées par le technicien (voir A6).
- Ne transmettez jamais un mot de passe à un tiers. [?]
- Hors réseau Ville : tutoriel « Changement de mot de passe hors réseau ville ». [A]

### Fiche 4 — Compte dans un logiciel métier
- Créer une tâche au **Bureau des Projets** ou au créateur de compte désigné sur la fiche de l'application. [R] [P]
- Les chefs de projet doivent tenir à jour ce « créateur de compte » dans l'administration du Magasin d'applications. [R]

### Fiche 5 — Accès à un dossier partagé, droits, quota
- La demande doit venir d'un **responsable de service** ou du **propriétaire du dossier**. [R] Sinon : mettre en attente et demander leur accord.
- Demandez le chemin complet du dossier (réponse type disponible). [A]
- Tâche ou escalade à **SIRS**.
- Personne extérieure à la Ville : compte `ext-pnom` [R] ; pas d'accès aux espaces de stockage de la Ville sans convention. [R]

### Fiche 6 — Accéder aux documents ou à la boîte d'un autre agent
| Cas [R] | Qui autorise |
|---|---|
| L'intéressé est présent ou d'accord | Son accord suffit (le demander directement) |
| Absent ou parti, **un seul fichier** | Un responsable de service DSI ou le DSI (retrouver le fichier d'abord) |
| Absent ou parti, **boîte, dossier personnel, OneDrive** | Le directeur ou la directrice de l'agent |
| L'agent absent est un directeur | Le ou la DGA du secteur |

En cas de doute sur la confidentialité : avis du RSSI, tracé dans le ticket. [R] Le transfert systématique vers une boîte personnelle est interdit. [R]

### Fiche 7 — Boîte partagée, boîte générique, liste de distribution
- **Aucune création sans validation du DSI.** [R]
- Entrée : formulaire « Demande de boîte mail partagée » (usage, responsable, membres, date de fin si provisoire, justification). Il crée l'**arbitrage** et l'entrée au référentiel. [A]
- Après accord : tâche à SIRS, puis vérifier que la boîte figure dans `https://dsihub.ivry.local/boites-partagees`. [R]

### Fiche 8 — Restauration (fichier, boîte, base, machine)
- Demander le chemin exact, le nom et la date approximative de la dernière bonne version. [A]
- Escalade ou tâche à **SIRS**.
- **Celui qui restaure** renseigne le registre : `X:\DSI\GOUVERNANCE\REFERENTIELS\REGISTRES\Registre des restaurations.xlsx`. [R]

### Fiche 9 — Matériel ou logiciel (dotation, remplacement)
Source : « DOCTRINE GENERALE DOTATIONS.docx » (SharePoint DSI, modifié le 04/09/2024 ; signalé comme inachevé). [R]

**Sans arbitrage**

| Besoin | Dotation |
|---|---|
| Petit matériel et consommables | À délivrer, sauf demande excessive (par exemple 20 souris) |
| Smartphone standard, photo ou durci | Demande du responsable de service (« démarches simplifiées ») |
| Ordinateur fixe | PC Windows, 1 écran 24 pouces, clavier, souris, webcam, logiciels standard ; Adobe ou Autodesk si remplacement d'agent |
| Portable (télétravail ou mobilité) | 1 PC au choix selon les stocks, écran 24 pouces, station, claviers et souris |
| Double dotation fixe + portable | Port de charge contre-indiqué (certificat), interventions liées aux fonctions, ou Maire, adjoints, DG, directeur de cabinet |
| Double écran | De base avec un portable ; avec un fixe, si la dématérialisation est la tâche principale |
| Matériel défectueux | Remplacement par équivalent (4 ans au moins pour un matériel non affecté ; pas d'imprimante individuelle) |

**Avec arbitrage DSI** (demande motivée ; responsable du service support d'abord, directeur sans réponse sous une semaine, en cas d'absence ou à la demande du responsable)
- smartphone haut de gamme (iPhone ou plus de 250 €) ;
- iMac, Linux, MacBook, portable ou configuration non standard, disque externe ;
- autres doubles dotations, second écran sans dématérialisation, grand écran en nouvelle demande ;
- imprimante individuelle, logiciel payant (Adobe, Canva, AutoCAD, Revit) ou logiciel individuel.

**Avec arbitrage d'un chef de projet** : matériel spécifique non affecté à un agent, de plus de 4 ans.

> La répartition des arbitrages entre le responsable du support et le DSI reste **à affiner** [D] (voir A9). En cas de doute, demandez au responsable du service support.

**Ensuite**
- Après accord : commande par la procédure des demandes de commandes (devis obligatoire), puis tâche de préparation à Support et Déploiement.
- Smartphone ou ligne : le formulaire « Demande de ligne et/ou téléphone portable » crée désormais automatiquement une tâche « Préparer la ligne / le téléphone portable - SIGLE - NOM Prénom » [A] (affected au groupe Téléphonie, ou au groupe d'arbitrage du formulaire). L'arbitrage reste à ajouter à la main si nécessaire. [?] (voir A9)
- Tout achat de solution numérique par un service doit d'abord être validé techniquement par la DSI. [R]

### Fiche 10 — Consommables et prêt de matériel
- Ces deux tuiles du Magasin d'applications ouvrent des **modules dédiés** (Consommables, Prêts), pas un ticket ordinaire. [A] Le prêt crée aussi un ticket et deux tâches DSI Hub : « Préparer le matériel » (J-1 ouvré avant le début du prêt) et « Suivre le retour du matériel » (à la date de fin), avec direction et nom du demandeur.
- Une demande reçue par un autre canal : orienter vers la tuile. [?]
- Certificat électronique : formulaire dédié ; il crée les tâches « Commander » et « Révoquer l'ancien » pour l'Administratif. [A] La copie de pièce d'identité jointe ne doit pas circuler hors du ticket. [?]

### Fiche 11 — Téléphonie
- Fixe, softphone (Rainbow), mobile. Relever le numéro, le poste, le site.
- Routage automatique de la catégorie *Téléphonie* vers le groupe Téléphonie Wifi. [A]
- Nouvelle ligne mobile : fiche 9.

### Fiche 12 — Réseau, Wifi, VPN, lecteurs réseau, impression
- Vérifier d'abord : un seul poste ou plusieurs ? un seul site ?
- Plusieurs sites ou tout un site : fiche 16.
- Escalade à SIRS (Réseau, Câblage, Wifi ou Système selon le cas).
- Copieurs : Administratif pour la commande, le déplacement ou le contrat ; intervention du prestataire tracée dans le ticket. [P] [?]

### Fiche 13 — Logiciel métier
- Renseigner le **logiciel** dans le ticket : la fiche propose alors les documents de l'application. [A]
- Premier diagnostic (poste, droits, navigateur, reproductibilité), puis escalade au **Bureau des Projets**.
- Joindre le message d'erreur exact et une capture.

### Fiche 14 — Poste Mac
- L'utilisateur appelle la hot-line comme tout le monde ; il ne contacte pas le prestataire. [R]
- Premier diagnostic par la hot-line. Si la DSI sait traiter : Support et Déploiement ou SIRS, en documentant. Sinon : **la DSI** appelle le prestataire (O2i), de préférence avec un technicien en accompagnement. [R]

### Fiche 15 — Sécurité
- Compte compromis, saisie sur un site frauduleux, chiffrement, fuite : **prévenir immédiatement le RSSI**, ne pas attendre la file des tickets. [?]
- Affecter le RSSI comme technicien ou observateur sur tout ticket touchant à la sécurité. [R] (REDI du 23/02/2024)
- Utiliser les **fiches réflexes InterCERT France** (qualification et endiguement). [R]
- Message suspect ou à débloquer : catégories « Suspicion de spam » et « Déblocage de messages ». [A]

### Fiche 16 — Incident majeur et crise
**Critère :** gêne du service public touchant **au moins 2 sites et/ou un logiciel majeur**. [R] [D] C'est à vous de l'apprécier : n'attendez pas un déclenchement automatique. [D]

1. Priorité 5 et impact 4 ou plus.
2. **Ouvrir un fil dans le canal Teams « Crise »** et y communiquer le numéro du ticket. [R] Vérifiez qu'il n'en existe pas déjà un : l'application peut en ouvrir un quand la priorité est 5 et l'impact au moins 4. [A]
3. Un **leader de crise** se désigne (responsable infra, RSSI, DSI, à défaut un responsable de service ou un chef de projet). La crise devient la priorité. [R]
4. Le fil Teams est le **seul** lieu d'échange écrit de la crise. [R]
5. Le support signale au leader quand une communication large est nécessaire ; la communication vers la DG et les élus revient au DSI ou au leader. [R]
6. À la résolution : le signaler dans Teams ; rapport d'incident à la demande du DSI. [R]

### Fiche 17 — Incidents répétés
- Même panne en même temps : créer un **groupe de tickets** et résoudre en cascade. [A]
- Cause récurrente : créer un **Problème** et y rattacher les tickets ; sa résolution passe par un arbitrage. [R]
- Aucun ticket de type Problème n'a été créé à ce jour, alors que les groupes sont utilisés. [P] (voir A7)

### Fiche 18 — Projet, nouvelle solution, formation
- Un projet demande au minimum une étude préalable : l'adresser au **Bureau des Projets**. [R]
- Remontez les besoins de formation constatés pendant l'assistance. [R]

---

## 7. Demandes issues du Magasin d'applications

| Entrée | Ce que l'application fait [A] | Ce qui vous reste |
|---|---|---|
| **Déclarer un incident** | Ticket incident. « Je suis bloqué » : urgence et priorité 4. « Tout le monde » : impact 4, mention *[INCIDENT GENERAL]* | Vérifier la gravité, catégoriser, fiche 16 si besoin |
| **Faire une demande — autre** | Ticket demande, texte libre | Qualifier ; renvoyer vers un formulaire s'il en existe un |
| **Arrivée d'agent** | Ticket, groupe Support et Déploiement, formulaire envoyé au manager | Fiche 1 |
| **Boîte mail partagée** | Ticket, arbitrage RS et Direction, entrée au référentiel, tâche de création (+ tâche d'archivage à la `datefin` si renseignée) | Fiche 7 |
| **Certificat électronique** | Ticket et deux tâches Administratif | Suivre les tâches |
| **Ligne ou téléphone portable** | Ticket + tâche de préparation de la ligne | Vérifier le demandeur, arbitrage si haut de gamme, commande (fiche 9) |
| **Consommables / Prêt** | Module dédié | Suivre dans le module |

La visibilité de ces entrées et de certains formulaires dépend du paramétrage et du profil de l'utilisateur. Le demandeur peut suivre son ticket, le commenter et le clore depuis le Magasin d'applications. [A]

---

## 8. Résoudre et clôturer

**Avant de résoudre**
- [ ] Le besoin est traité et, si possible, vérifié avec l'utilisateur
- [ ] La solution est écrite de façon réutilisable (cause, action, vérification) [R]
- [ ] Catégorie et logiciel sont justes
- [ ] Les tâches sont terminées ou déclarées sans objet
- [ ] L'arbitrage éventuel a reçu sa décision (sinon l'application refuse) [A]
- [ ] Les registres sont à jour (restauration, boîte partagée)

**Règles de clôture**
- Vous passez le ticket à **Résolu** avec le mode « Résolution ». [R] [A]
- C'est au **demandeur de clore**. N'utilisez « Fermer » qu'avec son accord. [R]
- Sans action, un ticket résolu est clos automatiquement après **7 jours**. [A]
- Ne closez pas prématurément. [R]
- Le demandeur peut rouvrir pendant 7 jours ; au-delà, nouveau ticket. [A]
- Doublon ou ticket sans objet : « Rejeté », avec un commentaire qui renvoie au bon ticket. [?]

**Routine quotidienne** [?]
- Matin : tickets nouveaux, critiques, SLA dépassées, retours de « En attente ».
- Fin de journée : aucun ticket pris en charge sans trace de l'action faite ou prévue.
- Chaque semaine : relancer ou solder ses tickets anciens. Au 01/12/2026, environ 350 tickets sont ouverts, dont plus de la moitié depuis plus de 30 jours. [P]

**Communication** : ne diffusez pas hors de la DSI une information interne avant le moment décidé [R] ; devoir de confidentialité, même hors temps de travail. [R]

---

## 9. Points restant à arbitrer ou à documenter

### Mises à jour à faire

| N° | Sujet | Constat | Proposition |
|---|---|---|---|
| A1 | Doctrine « Bonne pratique support » | Elle cite encore « le 14 » et GLPI | La réécrire avec le 29 88 et DSIHUB |
| A2 | Alerte crise automatique | Le critère retenu (2 sites ou logiciel majeur) s'apprécie à la main, mais l'application déclenche aussi sur priorité 5 et impact 4 | Garder ou désactiver ce déclenchement |
| A3 | Statuts | Le guide technicien annonce des transitions selon le rôle ; le code les autorise toutes. « Planifié » est posé dès l'assignation à un technicien | Corriger le guide ou le code |

### À décider

| N° | Sujet | Question |
|---|---|---|
| A4 | Délais | Les SLA paramétrés sont-ils validés ? Heures ouvrées ou calendaires ? Que faire en cas de dépassement ? |
| A5 | Escalade | Au bout de combien de temps escalader ? Comment le service destinataire est-il prévenu ? |
| A6 | Identité | Quelles questions poser à un agent qui n'est ni élu ni encadrant ? |
| A7 | Problèmes | Qui crée un Problème, à partir de combien de tickets ? |
| A8 | Horaires | Horaires complets de la hot-line, créneau de la fermeture du jeudi à partir de janvier 2027, conduite hors horaires. Prévoir de mettre à jour le message et le calendrier d'ouverture du chat |
| A9 | Arbitrages | Répartition entre responsable du support et DSI. Le document des dotations (2024) est à actualiser, notamment pour les smartphones : le formulaire du Magasin d'applications est ouvert à tous, sans arbitrage |
| A10 | Départs et mobilités | Faut-il un formulaire « Départ » avec des tâches automatiques ? Les mutations internes sont-elles couvertes ? |
| A11 | Relances | Quel espacement entre les 3 relances ? La résolution automatique des tickets inactifs est désactivée |
| A12 | Champs obligatoires | Rendre obligatoires le téléphone, le site ou le logiciel ? |
| A13 | Comptes par application | 24 des 67 applications proposées à l'onboarding n'ont pas de « créateur de compte » au 01/12/2026 |
| A14 | Groupes | « Téléphonie » et « SIRS - Téléphonie Wifi » désignent-ils la même équipe ? Quel rôle pour le groupe général SIRS face à ses sous-groupes ? |

### Écarts entre la règle et la pratique [P]

Mesures sur les tickets résolus ou clos, créés depuis le 01/09/2026 :

| Constat | Mesure |
|---|---|
| Sans logiciel renseigné (tous sujets confondus) | environ 90 % |
| Sans téléphone | environ 68 % |
| Sans site | environ 54 % |
| Sans catégorie | environ 11 % |
| Sans solution enregistrée | environ 3 % |

Depuis le 05/06/2026, environ 85 % des tickets ont gardé la même combinaison priorité 3 / impact 2 / urgence 3, malgré la consigne de bien définir l'impact.

---

## Annexe — Sources et limites

- **Doctrines :** `DOCTRINE-DSI.md`, tuile « Notes & doctrines » (avec ses commentaires de relecture), « DOCTRINE GENERALE DOTATIONS.docx » (SharePoint DSI).
- **Départs :** note de service 05.26 (pièce jointe de ticket) et fiches « responsable » et « agent » (SharePoint DSI).
- **Réunions de service :** rubriques DSI et Service Desk des REDI, surtout depuis juin 2026.
- **Code et paramétrage :** modules tickets, tâches, formulaires de demande, Magasin d'applications.
- **Historique :** base DSIHUB consultée en lecture seule le 01/12/2026. Les chiffres sont des ordres de grandeur ; les groupes et sujets sont déduits des affectations et des tâches.
- **Notes de DSI Hub :** seules les notes de l'utilisateur et celles partagées avec lui ont été cherchées ; aucune ne traite des tickets.
- **Non consultés :** canal Teams en direct, carnets de notes des autres agents.
