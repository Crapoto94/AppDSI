# Chat AppDSI — déploiement DMZ (`chat.ivry94.fr`)

Ce dossier est une instance **autonome** du chat (copie de [`../chat-frontend`](../chat-frontend)),
destinée à tourner sur votre Docker en DMZ, séparée du reste de la stack AppDSI
(qui reste sur le LAN). Le dossier `chat-frontend/` d'origine n'est pas modifié
et continue de servir le chat interne (même serveur que le backend).

## Principe

Le conteneur ne contient **que** le front (React buildé) + un nginx qui sert ces
fichiers statiques et reverse-proxy en interne, côté serveur, les seuls appels
dont le chat a besoin vers le backend LAN :

- `/api/live/` — auth, sessions, messages du chat
- `/api/storage/` — pièces jointes
- `/socket.io/` — websocket temps réel
- `/mcp`, `/mcp/oauth/*`, `/.well-known/oauth-*` — **serveur MCP** (lecture seule des
  données pour Claude), processus Node dans le même conteneur, double authentification
  clé API + AD et traçage complet des flux : voir [`mcp/README.md`](mcp/README.md)
- `/supext` — **supervision externe** : feux de santé du SI (réseau pour l'instant)
  pour un tableau de bord sur Internet, clé API, cache et traçage : voir [`supext/README.md`](supext/README.md)

Résultat : le navigateur ne parle **qu'à `chat.ivry94.fr`** (même origine), donc
pas de souci CORS. Et surtout, **le reste de l'API interne n'est pas exposé** :
le backend (`server.js`) est un monolithe qui sert aussi les tickets, la finance,
la RH, l'admin, etc. sous `/api/*` — ce proxy ne laisse passer que les 3 chemins
ci-dessus, pas `/api/` en entier.

```
Internet ──HTTPS──▶ [Reverse proxy DMZ existant] ──HTTP:5175──▶ [conteneur chat-frontend-dmz]
                                                                        │
                                                          (proxy nginx interne, server-side)
                                                                        │
DMZ ──────────────────────────── firewall (TCP 3001 uniquement) ──────▶ LAN [backend:3001]
```

## Pré-requis réseau (à faire faire par l'équipe réseau/firewall)

1. **Règle firewall DMZ → LAN** : autoriser uniquement le flux depuis l'hôte
   Docker DMZ vers l'adresse LAN du backend, **port TCP 3001**. Rien d'autre
   (pas d'accès LAN généralisé depuis la DMZ).
2. Aucun flux LAN → DMZ n'est nécessaire pour ce sens de communication.
3. Le backend écoute déjà sur `0.0.0.0:3001` et publie ce port sur l'hôte
   (`docker-compose.yml` racine, service `backend`, `"3001:3001"`), donc il est
   déjà joignable par IP dès que le firewall laisse passer le flux.
4. Le DNS public `chat.ivry94.fr` doit pointer vers l'hôte Docker DMZ (ou vers
   votre reverse proxy DMZ existant), qui termine déjà le TLS pour vos autres
   services.

## Configuration

```bash
cp env.example .env
```

Puis éditer `.env` :

```
BACKEND_URL=http://<ip-lan-du-serveur-appdsi>:3001
CHAT_DOMAIN=chat.ivry94.fr
```

`BACKEND_URL` doit être une adresse **joignable depuis la DMZ** — pas
`http://backend:3001` (ce nom Docker n'existe que sur le réseau interne
`app-network` du serveur applicatif, cf. `docker-compose.yml` racine).

## Build & lancement

```bash
docker compose up -d --build
```

Le conteneur écoute en HTTP simple sur le port `5175` de l'hôte DMZ. Le
`entrypoint.sh` refuse de démarrer si `BACKEND_URL` n'est pas défini
(erreur explicite plutôt qu'un proxy cassé silencieusement).

## Brancher sur le reverse proxy DMZ existant

Comme vous avez déjà un reverse proxy en DMZ qui gère le TLS pour d'autres
services, il suffit de le pointer vers `<ip-hôte-dmz>:5175` en HTTP pour le
host `chat.ivry94.fr` (le TLS/HSTS/certificat restent gérés là-bas, comme pour
vos autres services).

Si ce reverse proxy route par réseau Docker plutôt que par port publié
(ex. Traefik avec le *provider docker*), voir le bloc commenté dans
`docker-compose.yml` (réseau externe + labels Traefik) à adapter au nom réel
de votre réseau.

## Durcissement & WAF (nginx)

Le conteneur n'expose que les routes nécessaires et applique une **couche de
durcissement + un WAF nginx** (règles natives nginx, sans ModSecurity) :

- **WAF** : blocage des motifs d'attaque dans l'URI (traversée de chemin,
  injections SQL/script, scanners type `*.env`/`wp-*`/`phpmyadmin`), des
  user-agents d'outils offensifs (sqlmap, nikto, nmap, acunetix…) et des méthodes
  HTTP non autorisées (TRACE/TRACK/CONNECT).
- **Limitation de débit / connexions par IP** : plafond global, et limite
  renforcée sur les endpoints d'authentification publics (`guest-login`,
  `auth/ad`, `auth/otp/*`, `auth/sms-token`) pour limiter le brute force.
  Dépassement → `429`.
- **Anti-slowloris** : timeouts de lecture/écriture et d'en-têtes réduits,
  `reset_timedout_connection`.
- **En-têtes de sécurité** : `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`,
  `Cross-Origin-Resource-Policy`, `Strict-Transport-Security` et une
  **Content-Security-Policy** adaptée au chat (styles inline, WebSocket
  same-origin, images data:/blob:).
- `server_tokens off` (pas de version nginx divulguée), refus des fichiers
  cachés/sauvegardes, pièces jointes `/api/storage/` en **lecture seule**
  (GET/HEAD).

> ⚠️ WAF nginx (règles), **pas ModSecurity/CRS**. Pour une protection applicative
> plus poussée, ajouter ModSecurity + CRS (ou le WAF) au niveau du **reverse
> proxy DMZ en amont**, qui voit tout le trafic TLS.

## Accès hors de France

Avant de servir une page, nginx demande au Hub si l'adresse est admise (`auth_request` vers
`/api/portails-publics/verifier/<portail>`, adresse = dernière IP de `X-Forwarded-For`). Hors de France : page
`hors-france.html`, code 403. Réglage portail par portail dans le Hub : **Admin › Portails publics**.
Trois portails séparés ici : `chat`, `mcp` et `supext`. La page de connexion `/mcp/login` suit le réglage du chat.

- Le reverse proxy DMZ doit ajouter `X-Forwarded-For` (Apache le fait par défaut).
- Le pays vient de l'API Ville : la clé du Hub (« API externes », `apm_ai`) doit avoir le droit `reputation_ip`.
  Sans réponse, le pays est inconnu et l'accès est admis ; l'écran d'administration le signale.
- Hub injoignable : la page s'affiche, mais rien ne fonctionne sans le Hub.

## Vérification

```bash
# Depuis l'hôte Docker DMZ : le backend doit répondre (sinon = règle firewall manquante)
curl -i http://<ip-lan-du-serveur-appdsi>:3001/api/live/public-config

# Une fois le conteneur démarré et le reverse proxy branché :
curl -i https://chat.ivry94.fr/
```

Puis ouvrir `https://chat.ivry94.fr` dans un navigateur : connexion (AD / OTP /
invité), envoi de message, upload de pièce jointe.

## Différences avec `chat-frontend/` (usage interne)

| | `chat-frontend/` (LAN) | `chat/` (DMZ) |
|---|---|---|
| `BACKEND_URL` | `http://backend:3001` (nom Docker interne) | IP/hostname LAN réel, via `.env` |
| Proxy nginx | `/api/`, `/socket.io/`, `/uploads/` (tout `/api/`) | `/api/live/`, `/api/storage/`, `/socket.io/` uniquement |
| Réseau Docker | `app-network` (avec le backend) | isolé, hôte Docker DMZ |
| TLS | non concerné (interne) | terminé par le reverse proxy DMZ existant |
| `server_name` nginx | `localhost` | `chat.ivry94.fr` (`CHAT_DOMAIN`) |

Le code source (`src/`) est identique — même appli, même comportement
fonctionnel ; seule la configuration réseau/proxy change.
