# Parcours de traitement d'un nouveau ticket

> Procédure à l'usage des techniciens SSD. Elle décrit le cheminement complet d'un ticket, de son arrivée dans la liste jusqu'à sa résolution.

**Légende des pastilles** (référence : ITIL 4, pratiques « Gestion des incidents » et « Gestion des demandes de service ») :

| Pastille | Signification |
|---|---|
| 🟢 **ITIL** | Étape conforme aux bonnes pratiques ITIL |
| 🟠 **Écart ITIL** | Étape qui s'écarte des bonnes pratiques ITIL (l'écart est expliqué) |
| ⚪ **Outil** | Mode d'emploi de l'outil, sans enjeu ITIL |

---

## 1. Arrivée d'un nouveau ticket

> 🟠 **Écart ITIL** — ITIL traite les tickets **par priorité** (impact × urgence), pas par ordre d'arrivée. Le tri par défaut « nouveaux en haut » est pratique pour repérer les arrivées, mais ne doit pas dicter l'ordre de traitement.

- Par défaut, la **vue Tickets (liste)** est classée dans l'ordre d'arrivée des tickets : **les nouveaux en haut**.
- Possibilité de cliquer sur les icônes KPI **« Nouveaux »**, **« Ouverts »**, **« En cours »**, **« En attente »** pour trier/filtrer par statut.
- **Cliquer sur le ticket** pour ouvrir **l'écran du ticket** (décrit en § 2.2).

---

## 2. Étape 1 — Qualification du ticket (technicien SSD)

### 2.1 Vérifier l'origine de la demande

> 🟢 **ITIL** — Enregistrer tous les canaux dans un outil unique et orienter les demandes vers le **catalogue de services** (formulaires du Magasin d'Applications) est conforme à la gestion des demandes de service.
>
> 🟠 **Écart ITIL** — L'exception **VIP** : ITIL fixe la priorité selon l'impact et l'urgence, pas selon la fonction du demandeur. L'exception **urgence** (forte gêne du service public), elle, est conforme.

L'origine de la demande est indiquée dans le champ **« source »**, visible dans le **panneau de gauche** de l'écran du ticket et dans la **liste des tickets**.

| Source | Signification |
|---|---|
| **Téléphone** | Ticket créé par un agent SSD suite à un appel (case **« ticket téléphone »** cochée à la création). Il n'est généralement pas marqué comme **« nouveau »** : le technicien le prend en charge directement. |
| **Email** | Ticket moissonné sur la boîte **hot-line@ivry94.fr**. À surveiller notamment pour les demandes de **création de compte**, de **smartphones**, de **prêt de matériel**, de **boîte partagée** et de **consommables** car ces demandes doivent maintenant passer par les formulaires du magasin d'application. |
| **Hub** | Ticket créé par un agent DSI directement depuis l'outil Tickets. |
| **Magapp** | Ticket créé depuis le formulaire de demande ou d'incident du Magasin d'Applications. |
| **Live** | Ticket créé depuis une **« Session Live »** (chat DSI accessible depuis le Magasin d'Applications, alternative à la hot-line). Il n'est généralement pas marqué comme **« nouveau »** : le technicien le prend en charge directement. |

Si la demande a été faite par **email** (source **« Email »**) :

- La demande existe-t-elle **sous forme de formulaire dans le Magasin d'Applications** ?
  - **Si oui** :  appeler le demandeur, lui demander de refaire sa demande via le Magasin d'Applications.
      - **S'il ne répond pas** : lui demander en utilisant **« Réponse e-mail »** 
  - **Si non** : aucun formulaire n'est prévu pour ce besoin, traiter directement la demande reçue par email.
  - **Exception** : une demande **urgente** (forte gêne du service public) ou d'un **VIP** (Maire, adjoints, DG, DGA, directeurs) peut être traitée directement, sans passer par le formulaire. On rappelle quand même le bon process au demandeur.

### 2.2 L'écran du ticket et l'édition

> ⚪ **Outil**

L'écran du ticket est organisé en trois panneaux :

| Panneau | Contenu |
|---|---|
| **Panneau de gauche** | Description du ticket et, s'il est résolu, message de résolution. |
| **Panneau central** | Commentaires et tâches. |
| **Panneau de droite** | Détails du ticket : type, assignation, catégorie, demandeur, lieu, dates, etc. |

### 2.3 Vérifier les champs de qualification

> 🟢 **ITIL** — Distinguer **incident** et **demande**, et catégoriser le ticket, est conforme.
>
> 🟠 **Écart ITIL** — Pour ITIL, la **priorité découle de l'impact et de l'urgence**. Ici l'**urgence** n'est pas vérifiée et la priorité est réglée à part. Le **demandeur réel** (cas d'un mail transféré) n'est pas vérifié non plus. Enfin, le téléphone, le lieu et le logiciel restent facultatifs : ITIL recommande un enregistrement complet du ticket.

- Cliquer sur **« éditer »**, dans le **panneau de droite** (détails du ticket), pour modifier les champs de qualification ci-dessous.

| Élément | À vérifier |
|---|---|
| **Priorité** | Vérifier la priorité du ticket. |
| **Impact** | Une personne / quelques personnes / un service ou une direction / toute la ville. |
| **Type** | **Incident** : quelque chose ne fonctionne pas. **Demande** : besoin de la DSI pour une tâche, du matériel. |
| **Catégorie / sous-catégorie** | Si la catégorie est **« logiciel »**, choisir un logiciel métier spécifique : cela lie le ticket au **chef de projet** de ce logiciel métier. |
| **Lieu** | Vérifier le lieu du ticket. |
| **Téléphone** | Renseigner le numéro de rappel du demandeur. |

Le téléphone, le lieu et le logiciel ne sont **pas obligatoires** dans l'outil, mais il faut les renseigner dès qu'on les connaît. Ils servent à rappeler, à intervenir et aux statistiques.

---

## 3. Étape 2 — Identification des besoins et traitement

### 3.1 Vérifier la complétude des informations

> 🟢 **ITIL** — Compléter les informations auprès de l'utilisateur avant de diagnostiquer, relancer selon un rythme défini et vérifier l'identité avant une réinitialisation de mot de passe sont conformes.
>
> 🟠 **Écart ITIL** — Pour un agent ni élu ni encadrant, la vérification d'identité est laissée au choix du technicien. ITIL (sécurité de l'information) attend une méthode définie et la même pour tous.

- Le demandeur a-t-il fourni **toutes les informations nécessaires** à la résolution du ticket ?
  - **Si non** : appeler le demandeur.
    - **S'il ne répond pas** : utiliser **« Réponse e-mail »** pour demander des informations au demandeur ou pour demander de nous rappeler.
- **Relances** : sans réponse, relancer le demandeur à **J+2**, **J+5** et **J+10**. Tracer chaque relance dans le ticket. Après la 3ᵉ relance restée sans réponse, le ticket peut être **résolu** (§ 3.6) en indiquant le motif.
- **Réinitialisation de mot de passe** : vérifier l'**identité** du demandeur avant toute réinitialisation.
  - **Élu ou encadrant** : « Actions automatiques > Renouveler mot de passe par SMS ». Le nouveau mot de passe part au numéro enregistré.
  - **Autre agent** : le technicien traitant choisit le moyen de vérification le plus adapté.

### 3.2 Identifier le groupe de techniciens à assigner

> 🟢 **ITIL** — L'**escalade fonctionnelle** vers le groupe compétent, avec un délai défini, est conforme. L'**arbitrage** avant une commande correspond à l'**approbation** prévue pour les demandes de service.
>
> 🟠 **Écart ITIL** — Deux écarts :
> - le groupe qui reçoit l'escalade **n'est pas notifié** : il doit consulter lui-même sa file. ITIL recommande que le groupe soit prévenu de l'assignation ;
> - la téléphonie portable est confiée à une **personne nommée** et non à un groupe, ce qui crée une dépendance à une seule personne (absences, congés).

**Exemples (liste non exhaustive) :**

| Exemple de besoin identifié | Groupe / action |
|---|---|
| **Téléphonie fixe** | **SIRS - Téléphonie Wifi** |
| **Téléphonie portable** | **Arbitrage** si haut de gamme (iPhone ou plus de 250 €), puis **commande**, puis **tâche à Frank Plicahrt** |
| **Problème technique basique** | **Support et Déploiement** |
| **Problème de connexion réseau** | Premier diagnostic par **Support et Déploiement**, puis escalade à **SIRS** (Réseau / Câblage / Wifi / Système) si ce n'est pas réglé |

Le choix du groupe dépend du besoin réel constaté sur le ticket. L'**assignation** se vérifie dans le **panneau de droite** (détails du ticket).

**Qualification avant escalade** : un ticket est **toujours qualifié par le SSD avant d'être escaladé** : catégorie et type renseignés, diagnostic écrit (utilisateur joint ou non, vérifications faites) avec le bouton **🔍 Qualifier** du ticket. En cas d'urgence, un superviseur peut décider d'escalader sans qualification, en indiquant le motif. Chaque appel à l'utilisateur se trace avec le bouton **📞 Appel** (joint, non joint, message laissé).

**Délai d'escalade** : un ticket que le technicien SSD n'arrive pas à résoudre est qualifié puis escaladé **au plus tard en fin de journée**, sauf s'il est en pause (§ 3.5).

**Information du groupe** : l'escalade n'envoie **pas de mail** au groupe. Chaque groupe suit ses tickets avec le **filtre « Groupe »** de la liste des tickets.

### 3.3 Créer les tâches

> 🟢 **ITIL** — Découper le traitement en tâches assignées, avec une échéance, est conforme.

- Dans le **panneau central**, identifier le besoin : créer une ou plusieurs **tâches** assignées au bon groupe ou à la bonne personne, avec une **date d'échéance** si nécessaire.

### 3.4 Commenter le ticket

> 🟢 **ITIL** — Séparer les échanges internes (note interne) de la communication avec l'utilisateur, et tenir l'utilisateur informé par mail, est conforme.

Ajouter les éventuelles informations supplémentaires dans le **panneau central** (commentaires) :

| Mode | Visibilité |
|---|---|
| **« Commentaire simple »** (« Publier ») | Visible dans le ticket par le demandeur et les observateurs, mais **aucun mail n'est envoyé**. Pour prévenir le demandeur, utiliser **« Réponse e-mail »**. |
| **« Note interne »** | Visible uniquement par la DSI. |
| **« Réponse e-mail »** | Envoie un e-mail au demandeur (avec possibilité d'inclure les observateurs et les techniciens), avec possibilité de réponse par un lien dans le mail. |

### 3.5 Mettre en pause si l'action est hors DSI

> 🟢 **ITIL** — Suspendre le délai quand on attend un tiers, avec un motif, est conforme.
>
> 🟠 **Écart ITIL** — Deux écarts :
> - les **SLA ne sont pas appliqués** pour le moment (délais à revoir). ITIL suppose des engagements de délai suivis ;
> - ITIL admet aussi la suspension quand on attend l'**utilisateur**. Ici ce n'est pas le cas : c'est plus exigeant que la pratique courante.

- Si le ticket est **en attente d'actions ou d'informations hors-DSI** (prestataire, autre service, etc.) : mettre le ticket en **« pause »** avec le bouton **« Mettre en pause »** (en haut à droite de l'écran du ticket), en indiquant le **motif de la mise en pause**. La pause **suspend le SLA**.
- La pause est **réservée aux attentes hors DSI**. Si on attend le **demandeur**, pas de pause : l'appeler, puis utiliser **« Réponse e-mail »** (voir § 3.1).
- **SLA** : les délais paramétrés dans l'outil ne sont **pas appliqués** pour le moment ; ils sont à revoir.

### 3.6 Résoudre le ticket

> 🟢 **ITIL** — Vérifier que toutes les tâches sont faites et envoyer un message de résolution est conforme.
>
> 🟠 **Écart ITIL** — Pour ITIL, l'utilisateur **confirme** la résolution avant la **clôture**, et la solution est rédigée pour être **réutilisable** (base de connaissances). La procédure ne parle ni de l'un ni de l'autre.

- Une fois le ticket résolu : **vérifier que toutes les tâches sont faites**.
- Demandeur injoignable : après **3 relances** sans réponse (J+2, J+5, J+10, voir § 3.1), résoudre le ticket en indiquant le motif dans le message de résolution.
- Utiliser **« Résolution »** : cela marque le ticket comme **résolu** avec un **message de résolution** envoyé au demandeur, qui s'affiche ensuite dans le **panneau de gauche**.
- Possibilité d'utiliser des **messages prédéfinis** dans **« Réponses communes »**.
