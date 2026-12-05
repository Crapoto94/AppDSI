# ITIL en bref — les bonnes pratiques du support, simplement

> **Pour qui** : les techniciens qui découvrent ITIL. Pas besoin de certification : ce document explique les idées utiles au quotidien et renvoie, pour chacune, à l'étape de notre process qui l'applique.
> **À lire avec** : le [guide du support](PROCESS-TICKETS-REFERENCE.md). Les écarts entre notre pratique et ITIL sont suivis dans les [arbitrages](PROCESS-TICKETS-ARBITRAGES.md#ecarts-itil).
> **Référence** : ITIL 4, pratiques « Service Desk », « Gestion des incidents », « Gestion des demandes de service », « Gestion des problèmes » et « Gestion des connaissances ». Synthèse rédigée par la DSI, version du 05/12/2026.

---

## Sommaire

1. [ITIL, c'est quoi ?](#itil-1)
2. [Les 7 principes, en clair](#itil-2)
3. [Les mots à connaître](#itil-3)
4. [Incident ou demande ? Le bon réflexe](#itil-4)
5. [La priorité : impact × urgence](#itil-5)
6. [Le parcours d'un incident](#itil-6)
7. [Le parcours d'une demande de service](#itil-7)
8. [L'incident majeur](#itil-8)
9. [Les problèmes : traiter la cause](#itil-9)
10. [Écrire une solution réutilisable](#itil-10)
11. [Bien communiquer avec l'utilisateur](#itil-11)
12. [Les 10 réflexes ITIL du technicien](#itil-12)
13. [Petit lexique français / anglais](#itil-13)

---

<a id="itil-1"></a>

## 1. ITIL, c'est quoi ?

ITIL est un **recueil de bonnes pratiques** pour gérer les services informatiques. Ce n'est ni une loi ni un logiciel : c'est l'expérience de milliers d'équipes, résumée en méthodes qui marchent.

L'idée centrale tient en une phrase : **l'informatique est un service rendu aux agents**. Un ticket n'est pas une tâche technique : c'est une personne qui ne peut pas travailler, ou qui a besoin de quelque chose pour travailler.

ITIL nous aide à :
- **rétablir vite** le service quand il est interrompu ;
- **répondre de façon prévisible** aux demandes : même circuit, mêmes délais, mêmes règles pour tous ;
- **éviter que les pannes reviennent** en traitant leur cause ;
- **capitaliser** : ce qu'un technicien a trouvé profite aux autres.

---

<a id="itil-2"></a>

## 2. Les 7 principes, en clair

ITIL 4 repose sur 7 principes directeurs. Les voici traduits en gestes concrets.

| Principe | En clair | Chez nous |
|---|---|---|
| **Privilégier la valeur** | Ce qui compte, c'est ce que l'agent peut faire après notre intervention | Comprendre **pourquoi** l'utilisateur demande quelque chose, pas seulement le geste demandé |
| **Commencer là où l'on est** | Partir de l'existant avant de tout réinventer | Utiliser les formulaires, réponses types et documents déjà en place ([§ 7.4](PROCESS-TICKETS-REFERENCE.md#s-7-4)) |
| **Avancer par petites étapes et tenir compte des retours** | Améliorer petit à petit, en écoutant les utilisateurs et les collègues | Les arbitrages du guide sont revus régulièrement ([points ouverts](PROCESS-TICKETS-ARBITRAGES.md#arbitrages)) |
| **Collaborer et rendre le travail visible** | Tout le monde doit pouvoir voir où en est un ticket | **Tout est tracé dans DSIHUB**, même un dépannage express |
| **Voir l'ensemble** | Un service, c'est du matériel, des logiciels, des personnes et des processus | Avant d'escalader, vérifier poste, compte, réseau et logiciel |
| **Faire simple et pratique** | Ne garder que les étapes utiles | Un formulaire existe ? On l'utilise. Une réponse type existe ? On la reprend |
| **Optimiser, puis automatiser** | D'abord bien faire, ensuite automatiser ce qui se répète | Les **actions automatiques** : mot de passe, compte AD, analyse mail ([§ 7.4](PROCESS-TICKETS-REFERENCE.md#s-7-4)) |

---

<a id="itil-3"></a>

## 3. Les mots à connaître

| Mot | Définition simple | Exemple |
|---|---|---|
| **Service** | Ce que la DSI fournit aux agents pour qu'ils travaillent | La messagerie, l'impression, un logiciel métier |
| **Incident** | Quelque chose qui **fonctionnait** et ne fonctionne plus, ou fonctionne moins bien | « Je n'arrive plus à imprimer » |
| **Demande de service** | Un besoin **normal et prévu** : rien n'est cassé | « J'ai besoin d'un accès au dossier du service » |
| **Problème** | La **cause** (connue ou non) d'un ou plusieurs incidents | Un pilote d'imprimante défectueux qui provoque des pannes à répétition |
| **Contournement** | Une solution provisoire qui permet de travailler en attendant la vraie | Imprimer sur l'imprimante voisine |
| **Erreur connue** | Un problème dont on connaît la cause et le contournement | « Après la mise à jour X, relancer le service d'impression » |
| **Incident majeur** | Un incident si grave qu'il exige une organisation spéciale | La messagerie en panne pour toute la Ville |
| **Service Desk** | Le **point de contact unique** entre les agents et la DSI | Notre hot-line : 29 88, mail, chat, Magasin d'applications |
| **Escalade fonctionnelle** | Confier le ticket à une équipe plus spécialisée | Support → SIRS Réseau |
| **Escalade hiérarchique** | Alerter un responsable parce que l'enjeu le demande | Prévenir le responsable de service d'un retard important |
| **SLA** | Engagement de délai de prise en charge et de résolution | « Priorité très haute : résolu en 2 h » |
| **Base de connaissances** | Les solutions et documents réutilisables | Tutoriels, documents par logiciel ([§ 7.4](PROCESS-TICKETS-REFERENCE.md#s-7-4)) |
| **Catalogue de services** | La liste de ce qu'on peut demander, avec le bon circuit | Les formulaires du Magasin d'applications |

---

<a id="itil-4"></a>

## 4. Incident ou demande ? Le bon réflexe

Posez-vous **une seule question** : *est-ce que ça marchait avant ?*

![Incident ou demande : est-ce que ça marchait avant ?](images/itil-incident-ou-demande.svg)

| Ça marchait avant ? | C'est… | Objectif | Chez nous |
|---|---|---|---|
| **Oui**, et ça ne marche plus (ou mal) | un **incident** | **Rétablir vite**, quitte à contourner d'abord | [Parcours d'un incident](#itil-6) |
| **Non**, l'agent veut quelque chose de nouveau | une **demande** | **Livrer correctement**, par le bon circuit | [Parcours d'une demande](#itil-7) |

Pourquoi c'est important : un incident se traite **dans l'urgence**, une demande se traite **dans les règles** (formulaire, approbation, commande). Mélanger les deux fausse les priorités et les statistiques.

⚠️ « Je n'ai pas accès au dossier » peut être les deux : si l'agent y avait accès hier, c'est un incident ; s'il n'y a jamais eu accès, c'est une demande (qui exige l'accord du responsable, [fiche 5](PROCESS-TICKETS-REFERENCE.md#fiche-5)).

---

<a id="itil-5"></a>

## 5. La priorité : impact × urgence

ITIL ne fixe pas la priorité « au feeling » ni selon la personne qui appelle. Elle découle de **deux questions** :

- **Impact** : combien de personnes, ou quelle part du service public, sont touchées ?
- **Urgence** : à quelle vitesse la situation devient-elle grave ? (agent bloqué, échéance, usager qui attend…)

![Matrice de priorité impact × urgence](images/itil-priorite.svg)

Dans DSIHUB, les valeurs à saisir et les cas types sont dans le guide ([§ 5.4](PROCESS-TICKETS-REFERENCE.md#s-5-4)).

**Le piège à éviter** : laisser les valeurs par défaut. Aujourd'hui, la grande majorité des tickets gardent la même combinaison, ce qui empêche de voir ce qui est vraiment urgent.

---

<a id="itil-6"></a>

## 6. Le parcours d'un incident

L'objectif d'ITIL pour un incident : **rétablir le service le plus vite possible**, en limitant la gêne. Trouver la cause profonde vient ensuite (c'est le rôle de la gestion des problèmes).

![Le parcours d'un incident en 7 étapes](images/itil-cycle-incident.svg)

| Étape ITIL | Ce qu'on fait | Dans notre process |
|---|---|---|
| 1. **Enregistrer** | Tout signalement devient un ticket, sans doublon | [§ 5.1](PROCESS-TICKETS-REFERENCE.md#s-5-1), [partie 2](PROCESS-TICKETS-REFERENCE.md#partie-2) |
| 2. **Catégoriser** | Type, catégorie, logiciel : pour router et pour les statistiques | [§ 5.3](PROCESS-TICKETS-REFERENCE.md#s-5-3) |
| 3. **Prioriser** | Impact × urgence | [§ 5.4](PROCESS-TICKETS-REFERENCE.md#s-5-4) |
| 4. **Diagnostiquer** | Comprendre, reproduire, chercher dans la base de connaissances | [§ 7.1](PROCESS-TICKETS-REFERENCE.md#s-7-1), [§ 7.4](PROCESS-TICKETS-REFERENCE.md#s-7-4) |
| 5. **Escalader si besoin** | Vers l'équipe compétente, avec une consigne claire | [§ 6.1](PROCESS-TICKETS-REFERENCE.md#s-6-1), [§ 6.3](PROCESS-TICKETS-REFERENCE.md#s-6-3) |
| 6. **Résoudre** | Corriger ou contourner, puis vérifier avec l'utilisateur | [partie 10](PROCESS-TICKETS-REFERENCE.md#partie-10) |
| 7. **Clôturer** | L'utilisateur confirme ; la solution est écrite pour être réutilisée | [partie 10](PROCESS-TICKETS-REFERENCE.md#partie-10) |

**Bon à savoir** : un **contournement** est une vraie réponse ITIL. Si l'agent peut retravailler en 5 minutes grâce à un contournement, faites-le d'abord, puis cherchez la solution définitive.

---

<a id="itil-7"></a>

## 7. Le parcours d'une demande de service

L'objectif d'ITIL pour une demande : **la traiter de façon standard et prévisible**. Les mêmes demandes suivent toujours le même circuit.

![Le parcours d'une demande de service en 5 étapes](images/itil-cycle-demande.svg)

| Étape ITIL | Ce qu'on fait | Dans notre process |
|---|---|---|
| 1. **Passer par le catalogue** | La demande arrive par le bon formulaire | [§ 5.2](PROCESS-TICKETS-REFERENCE.md#s-5-2), [partie 9](PROCESS-TICKETS-REFERENCE.md#partie-9) |
| 2. **Vérifier les droits** | La personne a-t-elle le droit de demander ? (responsable, propriétaire) | [fiche 5](PROCESS-TICKETS-REFERENCE.md#fiche-5), [fiche 6](PROCESS-TICKETS-REFERENCE.md#fiche-6) |
| 3. **Faire approuver si nécessaire** | Achat, dotation hors standard, boîte partagée | Arbitrage ([fiche 9](PROCESS-TICKETS-REFERENCE.md#fiche-9), [fiche 7](PROCESS-TICKETS-REFERENCE.md#fiche-7)) |
| 4. **Exécuter** | Tâches confiées aux bonnes équipes | [§ 6.1](PROCESS-TICKETS-REFERENCE.md#s-6-1) |
| 5. **Livrer et clôturer** | Prévenir l'utilisateur, vérifier que c'est bon | [partie 10](PROCESS-TICKETS-REFERENCE.md#partie-10) |

**Pourquoi insister sur les formulaires** : un formulaire garantit qu'on a toutes les informations dès le départ, que l'approbation est demandée au bon moment et que tout le monde est traité de la même façon.

---

<a id="itil-8"></a>

## 8. L'incident majeur

Quand le service public est sérieusement gêné, ITIL demande de **changer de mode** : on ne traite plus un ticket parmi d'autres, on gère une crise.

Les quatre idées clés :
1. **Le reconnaître tôt** : mieux vaut une alerte de trop qu'une crise découverte tard.
2. **Un responsable unique** (chez nous : le leader de crise) qui coordonne.
3. **Un seul canal d'échange** (chez nous : le fil Teams « Crise »).
4. **Une communication maîtrisée** vers les utilisateurs et la direction.

Tout le déroulé est dans la [fiche 16](PROCESS-TICKETS-REFERENCE.md#fiche-16).

---

<a id="itil-9"></a>

## 9. Les problèmes : traiter la cause

Un **incident**, on le résout pour l'agent. Un **problème**, on le résout pour que **ça ne recommence plus**.

![Plusieurs incidents, un problème, une correction définitive](images/itil-incident-probleme.svg)

| Gestion des incidents | Gestion des problèmes |
|---|---|
| Rétablir le service vite | Trouver et supprimer la cause |
| Pour un agent ou un groupe | Pour tous ceux qui pourraient être touchés |
| Le contournement suffit souvent | On cherche la correction définitive |

**Quand ouvrir un Problème ?** Chez nous, **tout technicien** en crée un dès **3 tickets** sur la même cause ([fiche 17](PROCESS-TICKETS-REFERENCE.md#fiche-17)). Après une crise, si la cause de fond reste à traiter, un Problème s'impose aussi.

---

<a id="itil-10"></a>

## 10. Écrire une solution réutilisable

ITIL insiste sur la **gestion des connaissances** : une solution bien écrite fait gagner du temps au prochain technicien, et parfois à l'utilisateur lui-même.

Une bonne solution répond à trois questions :

| Question | Exemple |
|---|---|
| **Cause** : qu'est-ce qui n'allait pas ? | Le mot de passe avait expiré, le compte était verrouillé après trop d'essais |
| **Action** : qu'avez-vous fait ? | Déverrouillage du compte AD, réinitialisation du mot de passe, synchro O365 |
| **Vérification** : comment savez-vous que c'est réglé ? | L'agent s'est reconnecté à sa session et à sa messagerie devant moi |

À éviter : « Résolu », « Fait », « OK ». Le prochain qui lira ce ticket ne saura rien.

Une solution qui servira souvent mérite de devenir une **réponse type** ou un **document de la base de connaissances** ([§ 7.4](PROCESS-TICKETS-REFERENCE.md#s-7-4)) : signalez-la au responsable du support.

---

<a id="itil-11"></a>

## 11. Bien communiquer avec l'utilisateur

Pour ITIL, l'utilisateur doit **savoir où en est sa demande** sans avoir à relancer.

- **Accusez réception** et donnez une idée du délai.
- **Prévenez quand ça bouge** : escalade, attente d'un tiers, intervention prévue. Utilisez « Réponse e-mail » : un simple commentaire n'envoie pas de mail ([§ 7.3](PROCESS-TICKETS-REFERENCE.md#s-7-3)).
- **Parlez simplement** : pas de jargon, des phrases courtes. La reformulation par IA peut aider ([§ 7.4](PROCESS-TICKETS-REFERENCE.md#s-7-4)).
- **Vérifiez avec lui** avant de résoudre : c'est l'utilisateur qui dit si son problème est réglé.
- **Expliquez le bon circuit** sans reproche quand il n'est pas passé par le bon canal ([§ 5.2](PROCESS-TICKETS-REFERENCE.md#s-5-2)).

---

<a id="itil-12"></a>

## 12. Les 10 réflexes ITIL du technicien

1. **Un signalement = un ticket**, même pour un dépannage de 2 minutes.
2. **Incident ou demande ?** « Est-ce que ça marchait avant ? »
3. **Impact × urgence** : je règle la priorité, je ne laisse pas la valeur par défaut.
4. **Sécurité et crise d'abord** : je vérifie ces deux cas avant tout le reste.
5. **Je rétablis d'abord** (contournement si besoin), je cherche la cause ensuite.
6. **Je cherche dans la base** avant de réinventer : réponses types, documents du logiciel.
7. **J'escalade avec une consigne claire**, au plus tard en fin de journée.
8. **Je tiens l'utilisateur informé** par « Réponse e-mail ».
9. **J'écris une solution réutilisable** : cause, action, vérification.
10. **Trois fois la même panne ?** J'ouvre un Problème.

---

<a id="itil-13"></a>

## 13. Petit lexique français / anglais

Utile pour lire une documentation ou un outil en anglais.

| Français | Anglais |
|---|---|
| Incident | Incident |
| Demande de service | Service request |
| Problème | Problem |
| Erreur connue | Known error |
| Contournement | Workaround |
| Incident majeur | Major incident |
| Centre de services, hot-line | Service desk |
| Catalogue de services | Service catalogue |
| Engagement de niveau de service | Service level agreement (SLA) |
| Base de connaissances | Knowledge base |
| Escalade fonctionnelle / hiérarchique | Functional / hierarchical escalation |
| Approbation | Approval |
| Résolution / clôture | Resolution / closure |
