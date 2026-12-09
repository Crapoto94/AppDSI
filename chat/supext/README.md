# Supervision externe AppDSI — DMZ (`https://chat.ivry94.fr/supext`)

Fournit à un **tableau de bord hébergé sur Internet** des feux de santé du SI
(vert / orange / rouge / gris). Les indicateurs sont **calculés par le DSIHUB**
(backend LAN, `backend/modules/supext`, route `/api/supext`), qui centralise
l'information ; ce service, dans le conteneur DMZ du chat à côté de nginx et du
MCP, ne fait que **relayer, mettre en cache et tracer**.

```
Tableau de bord (Internet) ──HTTPS──▶ reverse proxy DMZ ──▶ nginx :5175 /supext ──▶ supext :5177
                                                                                      │ clé dsk_ « supext »
DMZ ─────────────────────────── firewall (TCP 3001, flux déjà ouvert) ──────────────▶ DSIHUB /api/supext
```

Pourquoi pas le MCP : le MCP sert un assistant IA avec la session OAuth d'une
personne (clé + AD, 8 h) et un accès SQL large. Un tableau de bord est une
application machine à machine qui interroge en continu : il lui faut une clé
fixe, un périmètre minimal (agrégats seulement) et du cache.

## Routes

| Route | Rôle |
|---|---|
| `GET /supext/v1/sante` | tous les indicateurs + `feu_global` (le pire) |
| `GET /supext/v1/sante/{id}` | un indicateur : `reseau`, `internet`, `pare_feu`, `lan`, `applications`, `api`, `serveurs`, `postes`, `sauvegardes`, `virtualisation`, `bases_de_donnees`, `securite`, `tickets` |
| `GET /supext/v1` | description du service |
| `GET /supext/healthz` | vivacité, sans authentification ni donnée |

Exemple de réponse :

```json
{
  "genere_le": "2026-12-07T16:18:30.155Z",
  "feu_global": "orange",
  "indicateurs": [{
    "id": "reseau", "libelle": "Réseau (switchs)", "feu": "orange",
    "resume": "213/214 switchs en ligne · 1 hors ligne",
    "donnees_du": "2026-12-07T16:18:29.900Z",
    "details": { "switchs_total": 214, "switchs_hors_ligne": 1, "sites_coupes": 0,
                 "sites": [{ "code": "S004", "nom": "Médiathèque", "total": 2, "hors_ligne": 1, "coupe": false }] }
  }]
}
```

Aucune adresse IP, aucun nom d'équipement ni donnée nominative n'est renvoyé :
seulement des compteurs et des noms de sites.

## Indicateur `reseau`

Source : état des switchs lu **en direct** par le DSIHUB dans l'API Liens réseau
(`/api/switches`, configuration *Admin → Infra → API Liens réseau*, cache 60 s).
Les switchs en maintenance sont ignorés.

| Feu | Condition |
|---|---|
| rouge | un site a **tous** ses switchs hors ligne, ou ≥ 10 % des switchs hors ligne |
| orange | au moins un switch hors ligne, ou un switch sans remontée depuis plus de 60 min |
| vert | tout est en ligne et à jour |
| gris | l'API Liens réseau ne répond pas au DSIHUB (état inconnu) |

Seuils côté backend : `SUPEXT_RESEAU_ROUGE_PCT` (10), `SUPEXT_RESEAU_STALE_MINUTES` (60).

`details.switchs` : un feu **par switch**, liste dynamique (un switch ajouté dans l'API Liens
réseau apparaît seul), triée du pire au meilleur :

```json
{ "nom": "SW-MED-01", "alias": null, "site_code": "S004", "site_nom": "Médiathèque",
  "feu": "rouge", "etat": "hors_ligne", "derniere_remontee": "2026-12-07T01:00:00Z" }
```

`etat` : `en_ligne` (vert), `sans_remontee` (orange, rien depuis 60 min), `hors_ligne` (rouge),
`maintenance` (gris, n'entre pas dans le feu de l'indicateur). Ni IP ni modèle publiés.

## Indicateur `applications` (Studio IRS, health checks)

Source : *Supervision → Health checks* de Studio IRS (`/api/external/v1/health-checks`).
**Liste dynamique** : une application ajoutée (ou mise en pause) dans Studio IRS apparaît
(ou disparaît) seule. `details.applications`, triée du pire au meilleur :

```json
{ "nom": "Agora", "feu": "vert", "etat": "derriere_sso", "derniere_mesure": "2026-12-07T17:24:34.329Z" }
```

| `etat` | Feu |
|---|---|
| `up` | vert |
| `derriere_sso` | vert — la page répond par une authentification (« Derrière SSO » dans Studio IRS) |
| `degraded` | orange |
| `sans_mesure` | orange — pas de mesure depuis 3 intervalles (5 min min.) |
| `down` | rouge |
| autre | gris |

Feu de l'indicateur : rouge si une application est hors ligne, orange si une est dégradée,
gris si une est inconnue. Publiés : nom, état, dernière mesure — jamais l'URL contrôlée.
Les certificats (expiration) ne sont pas encore exposés par l'API externe de Studio IRS.

## Vue globale du SI (Studio IRS : `dashboard/summary` et `hosts`, lecture gardée 15 s)

| Indicateur | Contenu (`details`) | Feu |
|---|---|---|
| `serveurs` | total, en ligne, % ; Windows / Linux ; `serveurs_hors_ligne` (nom, OS, dernière vue) | rouge : un serveur tombé depuis < 24 h ; un serveur arrêté depuis plus longtemps (état stable) est une information, sans effet sur le feu |
| `postes` | total, allumés, % ; Windows 10 / 11 ; `parcs` (Support Postes, Ecoles…) | orange : postes encore sous Windows 10 (un poste éteint n'est pas une anomalie) |
| `sauvegardes` | réussies / en échec sur 24 h ; jobs Veeam OK / en échec | rouge : job Veeam en échec ou > 25 % d'échecs ; orange : au moins un échec |
| `virtualisation` | VM vSphere allumées / éteintes ; conteneurs Docker actifs / arrêtés / en mauvaise santé | orange : conteneur en mauvaise santé |
| `bases_de_donnees` | bases supervisées, joignables, injoignables | rouge : une base injoignable |
| `securite` | alertes, incidents (dont SOC), vulnérabilités, correctifs en attente, score de conformité, anomalies UEBA, SLA en dépassement ; `incidents_critiques_liste` (20 plus récents : nom nettoyé, état, ouvert_le, source) et `vulnerabilites_critiques_top` (10 CVE les plus répandues : logiciel, CVSS, nombre_hotes) | rouge : incident critique ou événement SIEM critique ; orange : alerte critique |
| `tickets` | `majeurs` (incidents ouverts d'urgence ou de priorité ≥ 5, ceux que le MagApp propose à la création d'un incident), `backlog` (tickets ouverts, statuts 1 à 4), `backlog_incidents`, `backlog_demandes`, `backlog_plus_30_jours`, `crees_24h`, `plus_ancien_jours` ; `majeurs_liste` (titre, demandeur, ouvert_le, etat de chaque ticket majeur ouvert, sans e-mail ni description) | rouge dès qu'un ticket majeur est ouvert, vert sinon ; gris si la base des tickets est illisible |

Serveurs = Windows Server + Linux ; postes = Windows 10/11. Ni IP, ni MAC, ni utilisateur, ni numéro de série publiés.

## Indicateur `api` (API définies dans le DSIHUB)

Liste **dynamique**, relue à chaque mesure (résultat gardé 30 s), un feu par API dans `details.apis` :

| Groupe | Source dans le DSIHUB |
|---|---|
| API externes du hub | toutes les API actives de *Admin → API externes* (`hub.infra_apis`) : API Ville (APM), Studio IRS, Liens réseau, Analyse-mail, OnlyOffice, RH Studio… et toute API ajoutée ensuite |
| API métier | Sedit Finances (API Nova, *Paramétrage → API Sedit*), Sedit RH (`SEDITRH_API_URL`), InteractIvry (`INTERACTIVRY_API_URL`), si configurées |
| Applications vibecodées | applications lues en HTTP par le hub avec leur clé d'export (`BACKLOG_APPS_HTTP`) |

```json
{ "nom": "API IA Ville (APM)", "groupe": "API externes du hub", "feu": "vert", "etat": "ok", "temps_ms": 42, "derniere_mesure": "…" }
```

Sondes en **lecture seule** : APM `/models`, OnlyOffice `/healthcheck`, Studio IRS `network-checks`,
Liens réseau `/api/switches`, Analyse-mail KPI, RH Studio présence, InteractIvry `/api/formats`,
export des applications vibecodées. Les autres (dont RH Studio onboarding, dont l'endpoint écrit, et
Sedit) : joignabilité seule (GET sur l'URL de base, sans clé, toute réponse < 500 = joignable).

| `etat` | Feu |
|---|---|
| `ok`, `joignable` | vert |
| `cle_refusee` (401/403), `reponse_inattendue` | orange |
| `injoignable`, `erreur_serveur` (5xx, délai de 8 s dépassé) | rouge |

Une application vibecodée qui n'est pas dans `BACKLOG_APPS_HTTP` se supervise en l'ajoutant aux
Health checks de Studio IRS (elle apparaît alors dans `applications`).

## Indicateurs `internet`, `pare_feu`, `lan` (Studio IRS)

Source : « état réseau » de Studio IRS (`/api/external/v1/network-status`), lu par le
DSIHUB avec la clé de *Admin → Studio IRS*. Un indicateur par rôle de sondes :

| Indicateur | Sondes actuelles (Studio IRS) |
|---|---|
| `internet` | ping Google, health checks google.fr et Frizbi |
| `pare_feu` | SNMP du pare-feu (noms de sondes jamais publiés) |
| `lan` | ping des boucles Nord, Sud, Sud/Ouest et du cœur |

| Feu | Condition |
|---|---|
| rouge | rôle `down` dans Studio IRS |
| orange | rôle `degraded`, ou une sonde sans mesure depuis 3 intervalles (5 min min.) |
| vert | rôle `up` et mesures à jour |
| gris | Studio IRS ne répond pas au DSIHUB, ou aucune sonde active |

Les sondes se gèrent dans Studio IRS (Supervision → Checks réseau / Health checks, rôle de la sonde) ;
un nouveau rôle y apparaît automatiquement comme indicateur. Sont publiés : compteurs, date du
dernier changement d'état et noms des sondes en panne (sauf pare-feu) — jamais les cibles (IP, URL).

## Mise en service

1. **DSIHUB** : *Admin → Clés API* → nouvelle clé, module **« Supervision externe »**,
   lecture seule. Le backend refuse toute autre clé, y compris « Tous les modules ».
2. **Clé du tableau de bord** (générée dans le conteneur DMZ, jamais stockée en clair) :
   ```bash
   docker compose exec chat-frontend-dmz node /opt/supext/server.js --nouvelle-cle tableau-de-bord
   ```
   Remettre la clé `spx_…` affichée à l'application ; reporter la ligne `nom:empreinte`.
3. **`.env`** du conteneur DMZ :
   ```
   SUPEXT_BACKEND_KEY=dsk_…                 # clé de l'étape 1
   SUPEXT_CLIENT_KEYS=tableau-de-bord:9f2c… # ligne de l'étape 2 (virgules si plusieurs)
   SUPEXT_ALLOWED_IPS=203.0.113.10          # conseillé : IP publique du serveur du tableau de bord
   ```
4. `docker compose up -d --build`. Sans ces clés, le service répond `503` et le
   reste du conteneur (chat, MCP) fonctionne normalement.

## Côté tableau de bord

Appeler **depuis le serveur** de l'application (la clé ne doit pas être dans le navigateur) :

```bash
curl -H "X-API-Key: spx_…" https://chat.ivry94.fr/supext/v1/sante
```

`Authorization: Bearer spx_…` est aussi accepté. Les réponses sont en cache 10 s
(`SUPEXT_CACHE_SECONDS`, en-tête `X-Cache`) : inutile d'interroger plus souvent.
nginx limite à 5 requêtes/s par IP cliente (rafale de 20) ; au-delà : `429`. Si le DSIHUB est injoignable : `502` avec
`"feu_global": "gris"`.

`SUPEXT_CORS_ORIGINS` n'est à renseigner que si un navigateur appelle directement
(déconseillé, la clé serait visible).

## Sécurité et traçage

- GET seulement (nginx et service) ; clés client comparées par empreinte à temps constant.
- `SUPEXT_ALLOWED_IPS` porte sur l'IP vue par le reverse proxy DMZ (avant-dernière
  entrée de `X-Forwarded-For`) : le reverse proxy amont doit renseigner cet en-tête.
- Erreurs du backend masquées (message générique), sauf « indicateur inconnu ».
- Traces JSONL `supext-trace-AAAA-MM-JJ.jsonl`, dans le même volume que le MCP
  (`./logs`) : entrant (IP, client, statut, corps) et sortant ; clés masquées.
  Le même `X-Trace-Id` est transmis au DSIHUB.

## Ajouter un indicateur

Dans `backend/modules/supext/supext.routes.js` : écrire `indicateurXxx()` qui renvoie
`{ id, libelle, feu, resume, donnees_du, details }`, l'ajouter au tableau de
`/sante` et à la liste de `/sante/:id`. Rien à changer côté DMZ.

## Développement local

```bash
cd chat/supext && npm install
BACKEND_URL=http://127.0.0.1:3001 SUPEXT_BACKEND_KEY=dsk_… SUPEXT_CLIENT_KEYS=dev:<empreinte> SUPEXT_TRACE_DIR=./logs node server.js
curl -H "X-API-Key: spx_…" http://127.0.0.1:5177/supext/v1/sante
```
