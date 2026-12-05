# Process tickets DSI — arbitrages, points ouverts et écarts ITIL

> Document de pilotage, complément du guide [PROCESS-TICKETS-REFERENCE.md](PROCESS-TICKETS-REFERENCE.md).
> Il ne sert pas au traitement quotidien des tickets : il trace les décisions prises, ce qui reste à arbitrer, les écarts mesurés et les sources.
> **État** : version de travail du 05/12/2026.

## Sommaire

1. [Arbitrages et points ouverts](#arbitrages)
2. [Synthèse des écarts ITIL](#ecarts-itil)
- [Annexe — Sources](#annexe)

---

<a id="arbitrages"></a>

## 1. Arbitrages et points ouverts

<a id="s-1-1"></a>

### 1.1 Arbitrages rendus le 05/12/2026

| Sujet | Décision |
|---|---|
| Problème de réseau | Premier diagnostic par Support et Déploiement, puis escalade à SIRS si non réglé |
| Noms des groupes | Ceux de l'outil : Support et Déploiement, SIRS - Téléphonie Wifi, etc. |
| Téléphonie portable | Arbitrage si haut de gamme, commande, puis tâche à Frank Plicahrt |
| Pause | Réservée aux attentes hors DSI ; elle suspend le SLA. Pas de pause quand on attend le demandeur |
| Commentaire simple | Visible dans le ticket, sans envoi de mail |
| Demande par mail avec formulaire | Rappeler le bon process ; exceptions possibles pour VIP ou urgence |
| A4 – SLA | À revoir ; pas appliqués pour le moment |
| A5 – Escalade | Au plus tard en fin de journée, sauf pause. Pas de notification : chaque groupe suit sa file avec le filtre « Groupe » |
| A5 bis – Qualification avant escalade (05/12/2026) | Qualification obligatoire par le SSD avant toute escalade (catégorie, type, diagnostic) ; en cas d'urgence, un superviseur peut escalader sans qualification en indiquant le motif |
| A6 – Identité | SMS pour élus et encadrants ; pour les autres, au choix du technicien traitant |
| A11 – Relances | J+2, J+5, J+10, puis résolution possible |
| A12 – Champs obligatoires | Aucun ; à renseigner dès qu'on les connaît |
| A1 – Doctrine « Bonne pratique support » | À réécrire avec le 29 88 et DSIHUB (action à mener) |
| A2 – Alerte crise automatique | On garde la création automatique de la carte Teams. Seuil de priorité à vérifier dans le paramétrage (4 par défaut dans le code, 5 dans le guide) |
| Critère de crise (et A15) | Crise dès que le service public est gêné : 2 sites ou plus, un logiciel entièrement en panne qui touche au moins tout un service, ou une panne globale (réseau, messagerie…). Plus besoin de liste de « logiciels majeurs » |
| A7 – Problèmes | Tout technicien crée un Problème dès 3 tickets sur la même cause |
| A9 – Arbitrages de dotation | Le responsable du service support arbitre d'abord ; le DSI si pas de réponse sous une semaine, en cas d'absence ou à la demande du responsable |
| A13 – Créateurs de compte | Sans créateur désigné, la tâche va au Bureau des Projets |
| A14 – Groupes | « Téléphonie » et « SIRS - Téléphonie Wifi » fusionnés (seul le second reste). « SIRS » sert de groupe par défaut quand on hésite entre ses sous-groupes ; il redistribue |

<a id="s-1-2"></a>

### 1.2 Points encore ouverts

Reportés lors de la séance du 05/12/2026.

| N° | Sujet | Question |
|---|---|---|
| A3 | Statuts | Le guide technicien annonce des transitions selon le rôle, le code les autorise toutes : corriger le guide ou le code ? |
| A4 | SLA | Nouveaux délais, heures ouvrées ou calendaires, conduite en cas de dépassement |
| A8 | Horaires | Horaires complets de la hot-line, créneau du jeudi à partir de janvier 2027, conduite hors horaires, message et calendrier du chat |
| A10 | Départs et mobilités | Faut-il un formulaire « Départ » avec des tâches automatiques ? Les mutations internes sont-elles couvertes ? |
| A16 | Compromission de boîte mail | Valider la conduite à tenir selon le verdict de l'Analyse mail, et qui décide de désactiver le compte (RSSI ou support) |

<a id="s-1-3"></a>

### 1.3 Écarts entre la règle et la pratique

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

<a id="ecarts-itil"></a>

## 2. Synthèse des écarts ITIL

| Étape | Écart | Piste |
|---|---|---|
| Liste des tickets ([§ 4.1](PROCESS-TICKETS-REFERENCE.md#s-4-1)) | Tri par ordre d'arrivée | Ajouter un tri ou une vue par priorité |
| Demande par mail ([§ 5.2](PROCESS-TICKETS-REFERENCE.md#s-5-2)) | Exception VIP fondée sur la fonction | Traduire la règle VIP en impact et urgence |
| Champs ([§ 5.3](PROCESS-TICKETS-REFERENCE.md#s-5-3)) | Téléphone, site, logiciel facultatifs | Contrôles à la résolution ou rappels |
| SLA ([§ 5.4](PROCESS-TICKETS-REFERENCE.md#s-5-4)) | Délais non appliqués | Arbitrer A4 |
| Escalade ([§ 6.1](PROCESS-TICKETS-REFERENCE.md#s-6-1)) | Groupe non notifié | Activer une notification sur l'assignation à un groupe |
| Téléphonie portable ([§ 6.2](PROCESS-TICKETS-REFERENCE.md#s-6-2)) | Confiée à une personne nommée | Prévoir un suppléant ou un groupe |
| Pause ([§ 7.2](PROCESS-TICKETS-REFERENCE.md#s-7-2)) | Pas de suspension en attente du demandeur | Choix assumé, plus exigeant qu'ITIL |
| Mot de passe ([fiche 3](PROCESS-TICKETS-REFERENCE.md#fiche-3)) | Vérification d'identité au choix du technicien | Définir une méthode commune |
| Départ d'agent ([fiche 2](PROCESS-TICKETS-REFERENCE.md#fiche-2)) | Pas de formulaire ni de circuit automatisé | Arbitrer A10 |
| Incidents répétés ([fiche 17](PROCESS-TICKETS-REFERENCE.md#fiche-17)) | Gestion des problèmes non pratiquée | Faire appliquer la règle des 3 tickets (A7) |
| Résolution (§ 10) | Confirmation utilisateur « si possible » | La rendre systématique pour les incidents |

---

<a id="annexe"></a>

## Annexe — Sources

- **Procédure** : [PROCEDURE-TRAITEMENT-TICKET.md](PROCEDURE-TRAITEMENT-TICKET.md) (parcours écran par écran, technicien SSD).
- **Guide** : [GUIDE-SUPPORT-TICKETS 1.pdf](<GUIDE-SUPPORT-TICKETS 1.pdf>), projet du 01/12/2026, et ses propres sources : `DOCTRINE-DSI.md`, tuile « Notes & doctrines », « DOCTRINE GENERALE DOTATIONS.docx », note de service 05.26 et ses fiches, REDI depuis juin 2026, code et paramétrage DSIHUB, historique de la base DSIHUB (lecture seule, 01/12/2026). Les chiffres sont des ordres de grandeur.
- **Arbitrages** : rendus le 05/12/2026 lors de la comparaison des deux documents.
- **Code** (lu le 05/12/2026) : notifications à l'escalade ([assignment.service.js](../backend/modules/tickets/services/assignment.service.js)) ; réponses types ([ResponseSuggestions.tsx](../frontend/src/pages/Tickets/ResponseSuggestions.tsx)) ; documents et base de connaissance ([DocumentSuggestions.tsx](../frontend/src/pages/Tickets/DocumentSuggestions.tsx)) ; reformulation IA ([TicketDetail.tsx](../frontend/src/pages/Tickets/TicketDetail.tsx), route `/api/tickets/ai/reformulate`) ; actions automatiques ([TicketsDashboard.tsx](../frontend/src/pages/Tickets/TicketsDashboard.tsx), [PasswordChangeAction.tsx](../frontend/src/pages/Tickets/PasswordChangeAction.tsx), [RemoteControlAction.tsx](../frontend/src/pages/Tickets/RemoteControlAction.tsx), [auto-actions.controller.js](../backend/modules/tickets/auto-actions.controller.js)).
