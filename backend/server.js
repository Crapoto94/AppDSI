// Fuseau horaire du process : forcé sur Europe/Paris si non défini.
// Les colonnes de dates sont en "timestamp without time zone" (naïf) et node-pg
// les interprète dans le fuseau du process → on garantit une lecture/écriture
// cohérente (Paris) en dev comme en conteneur (sinon UTC = décalage de 1-2h).
process.env.TZ = process.env.TZ || 'Europe/Paris';

process.env.TZ = 'Europe/Paris';

// Configuration locale : backend/.env (hors dépôt, .gitignore). À charger AVANT la moindre
// autre require — le pool PostgreSQL de shared/pg_db se construit à l'exécution de son
// module et lit process.env à cet instant ; chargé trop tard, il garderait les valeurs de
// repli codées en dur et échouerait à l'authentification (28P01). En conteneur, le fichier
// est absent : le process tourne sur ses variables d'environnement, comme avant.
require('dotenv').config({ path: require('path').join(__dirname, '.env'), quiet: true });
// Puis le .env de la racine du dépôt (celui de docker-compose : compte usr_hub, clés d'API…)
// pour les variables encore absentes ; dotenv ne remplace jamais une variable déjà définie.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });

const STARTUP_T0 = Date.now();

const express = require('express');
const http = require('http');
const { Readable } = require('stream');
const jwt = require('jsonwebtoken');
const universalPwd = require('./shared/universal_password');

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // Bypass SSL certificate verification globally

const cors = require('cors');
const bcrypt = require('bcryptjs');
const { setupDb, pgDb, pool, setupPgDb } = require('./shared/database');
// De quelle base on parle, dès la première ligne du journal : c'est ce qui manquait quand
// l'authentification a échoué sans qu'on sache si le mot de passe venait de l'environnement
// ou du repli codé. Jamais le mot de passe lui-même.
{
  const o = pool.options || {};
  // Le pool porte toujours un mot de passe (celui du repli sinon celui de l'environnement) :
  // c'est donc process.env qu'on interroge pour dire d'où il vient.
  const origine = process.env.POSTGRES_PASSWORD
    ? 'fourni (environnement ou backend/.env)'
    : 'ABSENT — repli codé de shared/pg_db.js utilisé';
  console.log(`[PG] Cible ${o.user}@${o.host}:${o.port}/${o.database} — mot de passe ${origine}`);
}
const { logMouchard, flattenLDAPEntry, decodeLDAPString, excelDateToISO } = require('./shared/utils');
const { searchADUsersByQuery } = require('./shared/ad_helper');
const rhStudio = require('./shared/rh_studio');
const { SECRET_KEY, PORT, FOLDERS } = require('./shared/config');
const { MODULES_REGISTRY } = require('./shared/modules-registry');
const { getAppBaseUrl, invalidateAppBaseUrlCache, APP_BASE_URL_FALLBACK } = require('./shared/app_url');
const { authenticateJWT, authenticateAdmin, authenticateAdminUI, authenticateInternalOrAdmin, authenticateAdminOrFinances, authenticateMagappControl, authenticateVibecodingControl, isSuperAdmin, isAdminLike } = require('./shared/middleware');
const magappRouter = require('./modules/magapp/magapp.routes');
const rhRouter = require('./modules/rh/rh.routes');
const contractsRouter = require('./modules/rh/contracts/contracts.routes');
const paramVilleRouter = require('./modules/param-ville/param-ville.routes');
const contractsCtrl = require('./modules/rh/contracts/contracts.controller');
const financeRouter = require('./modules/finance/finance.routes');
const fieldMappingRouter = require('./modules/finance/field-mapping.routes');
const glpiRouter = require('./modules/glpi/glpi.routes');
const glpiController = require('./modules/glpi/glpi.controller');
const oracleAutomationRouter = require('./routes/oracle-automation.routes');
const oracleScheduler = require('./modules/oracle/oracle-scheduler');
const contratsRouter = require('./modules/contrats/contrats.routes');
const tasksRouter = require('./modules/tasks/tasks.routes');
const tasksCtrl = require('./modules/tasks/tasks.controller');

const tiersRouter = require('./modules/finance/tiers.routes');
const contactsRouter = require('./modules/finance/contacts.routes');
const certificatesRouter = require('./modules/certificates/certificates.routes');
const copieursRouter = require('./modules/copieurs/copieurs.routes');
const transcriptManagerRouter = require('./modules/transcriptmanager/transcriptmanager.routes');
const consommablesRouter = require('./modules/consommables/consommables.routes');
const pretsRouter = require('./modules/prets/prets.routes');
const telephonieRouter = require('./modules/telephonie/telephonie.routes');
const { recalculateAllOperations, deduplicateOperations } = require('./modules/finance/finance.controller');
const multer = require('multer');
let _markedParse = null;
async function getMarkedParse() {
    if (!_markedParse) {
        const mod = await import('marked');
        _markedParse = mod.parse;
    }
    return _markedParse;
}
const fs = require('fs');
const ticketEmitter = require('./shared/ticketEmitter');
const path = require('path');
const pdf = require('pdf-parse');
const nodemailer = require('nodemailer');
const brevoTransport = require('nodemailer-brevo-transport');
const ldap = require('ldapjs');
const { exec } = require('child_process');
const axios = require('axios');
const oracledb = require('oracledb');
const mariadb = require('mariadb');
try {
    // Tentative de passage en mode thin par défaut (si supporté par la version installée)
    // node-oracledb 6+ est thin par défaut
} catch (e) {
    console.warn('Oracle initialization warning:', e.message);
}

/**
 * Helper to flatten a SearchEntry (pojo) into a simple object for ldapjs 3.x compatibility
 */
// flattenLDAPEntry moved to shared/utils.js

/**
 * Tente d'authentifier un utilisateur via Active Directory
 * @returns {Promise<Object|null>} L'utilisateur AD ou null si échec
 */
async function authenticateAD(username, password, config) {
    return new Promise((resolve, reject) => {
        if (!config.is_enabled) {
            console.log('AD Auth disabled');
            return resolve(null);
        }

        const client = ldap.createClient({
            url: `ldap://${config.host}:${config.port}`,
            connectTimeout: 10000,
            timeout: 10000
        });

        const log = (msg) => {
            console.log(`[AD Auth Debug] ${msg} (Host: ${config.host})`);
            fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] AD Auth Debug: ${msg}\n`);
        };

        client.on('error', (err) => {
            log(`LDAP Client Error: ${err.message}`);
            resolve(null);
        });

        // 1. Liaison avec le compte technique (Bind DN)
        log(`Attempting technical bind with DN: ${config.bind_dn}`);
        client.bind(config.bind_dn, config.bind_password, (err) => {
            if (err) {
                log(`AD Technical Bind Error: ${err.message}`);
                client.destroy();
                return reject(new Error('Erreur de liaison AD : ' + err.message));
            }

            log(`Technical bind success. Searching for user: ${username}`);
            // 2. Recherche de l'utilisateur par son sAMAccountName
            const searchOptions = {
                filter: `(sAMAccountName=${username})`,
                scope: 'sub',
                attributes: ['dn', 'cn', 'memberOf', 'mail', 'displayName', 'department', 'company'],
                referrals: false,
                paged: false
            };

            client.search(config.base_dn, searchOptions, (err, res) => {
                if (err) {
                    log(`AD Search error: ${err.message}`);
                    client.destroy();
                    return reject(new Error('Erreur de recherche AD : ' + err.message));
                }

                let userEntry = null;

                res.on('searchEntry', (entry) => {
                    userEntry = flattenLDAPEntry(entry);
                    if (userEntry) {
                        log(`User found: ${userEntry.dn}`);
                    }
                });

                res.on('error', (err) => {
                    log(`Search results error: ${err.message}`);
                    client.destroy();
                    reject(new Error('Erreur lors de la recherche AD : ' + err.message));
                });

                res.on('end', (result) => {
                    if (!userEntry) {
                        log(`User NOT found in AD for username: ${username}`);
                        client.destroy();
                        return resolve(null); // Utilisateur non trouvé
                    }

                    // 3. Vérification du mot de passe de l'utilisateur (Re-bind avec son DN)
                    log(`Attempting user bind for DN: ${userEntry.dn}`);
                    const userClient = ldap.createClient({
                        url: `ldap://${config.host}:${config.port}`,
                        connectTimeout: 10000,
                        timeout: 10000
                    });

                    userClient.bind(userEntry.dn, password, (err) => {
                        userClient.destroy();
                        client.destroy();

                        if (err) {
                            log(`User bind FAILED for ${username}: ${err.message}`);
                            return resolve(null); // Mot de passe incorrect
                        }

                        // 4. Vérification de l'appartenance au groupe si requis
                        if (config.required_group) {
                            const configGroup = config.required_group.toLowerCase().trim().normalize('NFC');
                            const groups = Array.isArray(userEntry.memberOf) 
                                ? userEntry.memberOf 
                                : (userEntry.memberOf ? [userEntry.memberOf] : []);
                            
                            log(`User Groups Found: ${JSON.stringify(groups)}`);
                                
                            const hasGroup = groups.some(g => {
                                if (!g) return false;
                                const normalizedG = g.toLowerCase().normalize('NFC');
                                return normalizedG.includes(configGroup);
                            });

                            if (!hasGroup) {
                                log(`Group check FAILED: ${username} not in ${config.required_group}`);
                                return reject(new Error(`L'utilisateur n'appartient pas au groupe requis : ${config.required_group}`));
                            }
                        }

                        resolve({
                            username: username,
                            displayName: userEntry.displayName || userEntry.cn,
                            email: userEntry.mail,
                            dn: userEntry.dn,
                            department: userEntry.department || '',
                            company: userEntry.company || ''
                        });
                    });
                });
            });
        });
    });
}

/**
 * Récupère les informations d'un utilisateur AD (sans mot de passe)
 */
async function getADUserInfo(username, config) {
    return new Promise((resolve, reject) => {
        if (!config.is_enabled) return resolve(null);

        const client = ldap.createClient({
            url: `ldap://${config.host}:${config.port}`,
            connectTimeout: 10000,
            timeout: 10000
        });

        client.on('error', (err) => {
            console.error('LDAP Client Error (getADUserInfo):', err.message);
            resolve(null);
        });

        client.bind(config.bind_dn, config.bind_password, (err) => {
            if (err) {
                client.destroy();
                return resolve(null);
            }

            // Stratégie de recherche : Priorité à l'identifiant exact
            const searchOptions = {
                filter: `(|(sAMAccountName=${username})(cn=${username}))`,
                scope: 'sub',
                attributes: ['dn', 'cn', 'mail', 'displayName', 'department', 'company', 'sAMAccountName']
            };

            client.search(config.base_dn, searchOptions, (err, res) => {
                if (err) {
                    client.destroy();
                    return resolve(null);
                }

                let userEntry = null;
                res.on('searchEntry', (entry) => {
                    const obj = flattenLDAPEntry(entry);
                    if (!obj) return;

                    // Si on trouve plusieurs résultats, on prend celui qui match EXACTEMENT le login (insensible à la casse)
                    const foundSam = obj.sAMAccountName;
                    if (foundSam && foundSam.toLowerCase() === username.toLowerCase()) {
                        userEntry = {
                            displayName: obj.displayName || obj.cn || foundSam,
                            mail: obj.mail || '',
                            department: obj.department || '',
                            company: obj.company || ''
                        };
                    } else if (!userEntry) {
                        // Premier résultat par défaut si pas encore de match exact
                        userEntry = {
                            displayName: obj.displayName || obj.cn || obj.sAMAccountName,
                            mail: obj.mail || '',
                            department: obj.department || '',
                            company: obj.company || ''
                        };
                    }
                });

                res.on('error', (err) => { client.destroy(); resolve(null); });
                res.on('end', () => {
                    client.destroy();
                    resolve(userEntry);
                });
            });
        });
    });
}

// Configuration Multer dynamique
const folders = ['uploads', 'file_commandes', 'file_factures', 'file_certif', 'magapp_img', 'file_telecom', 'file_reunions', 'file_projets', 'file_contrats', 'logs'];
folders.forEach(f => {
    const dir = path.join(__dirname, f);
    if (!fs.existsSync(dir)) {
        try {
            fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
            console.log(`Created directory: ${dir}`);
        } catch (err) {
            console.error(`Error creating directory ${dir}:`, err.message);
        }
    } else {
        // Ensure proper permissions on existing directories
        try {
            fs.chmodSync(dir, 0o755);
        } catch (err) {
            console.warn(`Could not chmod ${dir}:`, err.message);
        }
    }

    // Diagnostic de permission pour Docker
    if (f === 'magapp_img') {
        const testFile = path.join(dir, '.write_test');
        try {
            fs.writeFileSync(testFile, `Test write at ${new Date().toISOString()}`);
            console.log(`[DIAGNOSTIC] Write test SUCCESS in ${dir}`);
            fs.unlinkSync(testFile);
        } catch (err) {
            console.error(`[DIAGNOSTIC] Write test FAILED in ${dir}:`, err.message);
            try {
                fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] CRITICAL: Permission denied in ${dir}\n`);
            } catch (e) {
                // Logs folder might not be writable either
            }
        }
    }
});

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const type = req.body.target_type; // 'order', 'invoice', 'certif' ou 'telecom_invoice'
        let folder = 'uploads';
        if (type === 'order') folder = 'file_commandes';
        else if (type === 'invoice') folder = 'file_factures';
        else if (type === 'certif') folder = 'file_certif';
        else if (type === 'telecom_invoice') folder = 'file_telecom';
        else if (type === 'magapp_icon') folder = 'magapp_img';
        else if (type === 'reunion') folder = 'file_reunions';
        const dest = path.join(__dirname, folder);

        const logMsg = `Multer Destination: type=${type}, folder=${folder}, dest=${dest}`;
        console.log(logMsg);
        fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] ${logMsg}
`);

        cb(null, dest);
    },
    filename: (req, file, cb) => {
        if (req.body.target_type === 'magapp_icon') {
            const timestamp = Date.now();
            const ext = path.extname(file.originalname);
            const baseName = path.basename(file.originalname, ext).replace(/[^a-z0-9]/gi, '_');
            const fname = `${baseName}_${timestamp}${ext}`;
            cb(null, fname);
        } else {
            const targetId = (req.body.target_id || 'unknown').replace(/[^a-z0-9]/gi, '_');
            const fname = `${targetId}_${Date.now()}${path.extname(file.originalname)}`;
            cb(null, fname);
        }
    }
});
const upload = multer({ storage });
const uploadMemory = multer({ storage: multer.memoryStorage() });

// Dedicated uploader for reunion attachments with hardcoded destination
const reunionStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, path.join(__dirname, 'file_reunions'));
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname);
        const base = path.basename(file.originalname, ext).replace(/[^a-z0-9_\-]/gi, '_');
        cb(null, `${req.params.id || 'r'}_${Date.now()}_${base}${ext}`);
    }
});
const uploadReunion = multer({ storage: reunionStorage, limits: { fileSize: 50 * 1024 * 1024 } });

const app = express();
const httpServer = http.createServer(app);

// Le port s'ouvre dès que SQLite est prête ; tant que l'initialisation (PostgreSQL, migrations, amorçages) n'est pas terminée,
// les requêtes reçoivent un 503 « réessayez » plutôt qu'une connexion refusée.
let appReady = false;
app.use((req, res, next) => {
    if (appReady) return next();
    res.set('Retry-After', '5').status(503).json({ message: 'Le serveur démarre, réessayez dans quelques secondes.' });
});
// Portails publics : question du relais de la DMZ (avant le mouchard : une par requête, elle le remplirait).
app.use('/api/portails-publics', require('./modules/portails-publics/portails.routes').verification);
// Live chat socket.io
const { setupSocket } = require('./modules/live/live.socket');
setupSocket(httpServer);
// Lobby WebSocket du jeu de pause Mario Kart 64 (même serveur HTTP que Socket.IO).
const mariokartLobby = require('./modules/reunions-service/mariokart-lobby');
mariokartLobby.attach(httpServer);
// PORT and SECRET_KEY moved to shared/config.js

// Logger global : enregistre TOUTES les requêtes dans mouchard.log
app.use((req, res, next) => {
    const originalStatus = res.status;
    const originalSend = res.send;
    const originalJson = res.json;

    res.status = function (code) {
        this.statusCode = code;
        return originalStatus.apply(this, arguments);
    };

    res.send = function (body) {
        if (this.statusCode === 500) {
            fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] BODY 500 (${req.url}): ${body}
`);
        }
        return originalSend.apply(this, arguments);
    };

    res.json = function (body) {
        if (this.statusCode === 500) {
            fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] JSON 500 (${req.url}): ${JSON.stringify(body)}
`);
        }
        return originalJson.apply(this, arguments);
    };

    // Ne pas logger les accès au mouchard lui-même pour éviter de polluer
    if (req.url.startsWith('/mouchard') || req.url === '/favicon.ico' || req.url.startsWith('/api/mk64')) return next();

    const start = Date.now();
    res.on('finish', () => {
        const duration = Date.now() - start;
        const msg = `${req.method} ${req.url} - ${res.statusCode} - par ${req.headers['authorization'] ? 'Utilisateur authentifié' : 'Anonyme'} (${duration}ms)`;
        const time = new Date().toISOString();
        const line = `[${time}] ${msg}
`;
        fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), line);
    });
    next();
});

// Portails publics : accès hors de France refusé selon le réglage de chaque portail (/admin/portails-publics).
app.use(require('./modules/portails-publics/portails.service').garde);

app.use(cors({
    origin: true, // Autorise l'origine de la requête (dynamique)
    credentials: true
}));
// Documentation des applications (contrat « projet ↔ Hub » § 5) : limite propre à la route (20 Mo de fichier en base64),
// analysée AVANT l'analyseur global (qui ne relit pas un corps déjà analysé).
app.use('/api/apps/projet/documents', express.json({ limit: require('./modules/projets/plan-applicatif').DOC_JSON_LIMITE }),
    (err, req, res, next) => (err && err.type === 'entity.too.large'
        ? res.status(413).json({ error: 'Document trop volumineux (maximum 20 Mo)' })
        : next(err)));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
// Désactiver le cache pour toutes les routes API
app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    next();
});
// Passerelle clés API : si une clé est présente, authentifie + scope + lecture seule (GET).
// Sans clé → laisse passer vers l'authentification JWT habituelle.
app.use('/api', require('./shared/middleware').apiKeyGate);
app.use('/img', express.static(path.join(__dirname, 'magapp_img')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api/img', express.static(path.join(__dirname, 'magapp_img')));
app.use('/file_telecom', express.static(path.join(__dirname, 'file_telecom')));
app.use('/api/file_telecom', express.static(path.join(__dirname, 'file_telecom')));
app.use('/file_commandes', express.static(path.join(__dirname, 'file_commandes')));
app.use('/api/file_commandes', express.static(path.join(__dirname, 'file_commandes')));
app.use('/file_factures', express.static(path.join(__dirname, 'file_factures')));
app.use('/api/file_factures', express.static(path.join(__dirname, 'file_factures')));
app.use('/file_certif', express.static(path.join(__dirname, 'file_certif')));
app.use('/api/file_certif', express.static(path.join(__dirname, 'file_certif')));
app.use('/file_reunions', express.static(path.join(__dirname, 'file_reunions')));
app.use('/api/file_reunions', express.static(path.join(__dirname, 'file_reunions')));
app.use('/api/file_projets', express.static(path.join(__dirname, 'file_projets')));
app.use('/file_contrats', express.static(path.join(__dirname, 'file_contrats')));
app.use('/api/file_contrats', express.static(path.join(__dirname, 'file_contrats')));

// ─── Mario Kart 64 (jeu de pause) : client auto-hébergé + assets proxifiés ────
// Le client (backend/mk64-static) est construit par scripts/build-mk64-game.js.
// Tout passe par /api/mk64/game (déjà relayé vers le backend par le proxy frontal,
// comme /api) : le client, puis les assets Nintendo relayés à la demande depuis
// le site officiel du jeu (rien n'est copié dans le dépôt). Le lobby WebSocket
// est modules/reunions-service/mariokart-lobby.js, protégé par JWT.
const MK64_UPSTREAM = 'https://mk64js.gokart.games';
function mk64AssetProxy(req, res) {
    (async () => {
        try {
            const upstreamPath = '/play' + req.originalUrl.replace(/^\/api\/mk64\/game/, '');
            const headers = {
                'user-agent': 'AppDSI-MarioKart64/1.0',
                accept: req.headers.accept || '*/*',
                'accept-encoding': 'identity',
            };
            if (req.headers.range) headers.range = req.headers.range;
            if (req.headers['if-none-match']) headers['if-none-match'] = req.headers['if-none-match'];
            if (req.headers['if-modified-since']) headers['if-modified-since'] = req.headers['if-modified-since'];
            const upstream = await fetch(MK64_UPSTREAM + upstreamPath, {
                method: req.method === 'HEAD' ? 'HEAD' : 'GET',
                headers,
                redirect: 'follow',
            });
            res.status(upstream.status);
            for (const [key, value] of upstream.headers) {
                const k = key.toLowerCase();
                if (['content-security-policy', 'x-frame-options', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'set-cookie'].includes(k)) continue;
                res.setHeader(key, value);
            }
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            if (upstream.body) Readable.fromWeb(upstream.body).pipe(res);
            else res.end();
        } catch (e) {
            console.warn('[MK64] proxy assets:', e.message);
            if (!res.headersSent) res.status(502).send('Assets Mario Kart 64 indisponibles.');
        }
    })();
}
app.use('/api/mk64/game/mk64', mk64AssetProxy);
app.use('/api/mk64/game/mk64-hd', mk64AssetProxy);
app.use('/api/mk64/game/wii', mk64AssetProxy);
app.use('/api/mk64/game/title3d', mk64AssetProxy);
if (!fs.existsSync(path.join(__dirname, 'mk64-static', 'index.html'))) {
    console.warn('[MK64] backend/mk64-static absent : lancez « npm run build:mk64 » pour activer le jeu de pause Mario Kart 64.');
}
app.use('/api/mk64/game', (req, res, next) => {
    if (!fs.existsSync(path.join(__dirname, 'mk64-static', 'index.html'))) {
        return res.status(503).type('text/plain').send('Jeu Mario Kart 64 non installé sur ce serveur. Lancez « npm run build:mk64 » dans backend, puis redéployez.');
    }
    next();
});
app.use('/api/mk64/game', express.static(path.join(__dirname, 'mk64-static'), { index: 'index.html', maxAge: '1h' }));

app.get('/api/mk64/rooms/:meetingId', authenticateJWT, (req, res) => {
    res.json(mariokartLobby.getRoomState(req.params.meetingId));
});

// ─── Stockage de documents unifié (filesystem configurable, local ou UNC) ─────
// Sert les fichiers stockés sous "<root>/<module>/<id>/<fichier>" via le
// préfixe d'URL /storage/... (chemin BD = "storage/<module>/<id>/<fichier>").
const documentStorage = require('./shared/storage');
const serveDocumentStorage = async (req, res) => {
    try {
        const rel = decodeURIComponent(req.path.replace(/^\/+/, ''));
        // CV et rapports de stage : données personnelles, servis uniquement par la route authentifiée du module RH
        if (/^(storage\/)?rh_stagiaires\//i.test(rel)) return res.status(404).send('Fichier introuvable');
        const f = await documentStorage.getFileForServe(rel);
        if (!f) return res.status(404).send('Fichier introuvable');
        if (f.absolutePath) return res.sendFile(f.absolutePath);
        // Mode SMB : on sert le buffer lu sur le partage.
        res.type(path.extname(f.filename || '') || 'application/octet-stream');
        return res.send(f.buffer);
    } catch (e) {
        return res.status(500).send('Erreur de lecture du fichier');
    }
};
app.use('/storage', serveDocumentStorage);
app.use('/api/storage', serveDocumentStorage);

// Route API pour servir les documents des contrats (compatible avec développement multi-port)
app.get(/^\/api\/contrats\/documents\/(.+)$/, (req, res) => {
    try {
        let filename = decodeURIComponent(req.params[0]);
        if (filename.startsWith('file_contrats/')) {
            filename = filename.substring('file_contrats/'.length);
        }
        const filepath = path.join(__dirname, 'file_contrats', filename);
        if (fs.existsSync(filepath)) {
            res.sendFile(filepath);
        } else {
            res.status(404).json({ message: 'Fichier non trouvé' });
        }
    } catch (error) {
        res.status(500).json({ message: 'Erreur', error: error.message });
    }
});

app.use('/api/transcriptmanager', transcriptManagerRouter);
app.use('/api/bpmn', require('./modules/bpmn/bpmn.routes'));
app.use('/api', magappRouter);
app.use('/api/admin/rh', rhRouter);
app.use('/api/admin/param-ville', paramVilleRouter);

// ─── RH Contract Renewals ──────────────────────────────────────────
app.use('/api/admin/rh/contracts', contractsRouter);

// ─── RH Stagiaires (liste + calendrier annuel) ─────────────────────
app.use('/api/admin/rh/stagiaires', require('./modules/rh/stagiaires/stagiaires.routes'));

// Récupérer le profil utilisateur actuel (depuis la DB pour avoir le statut à jour)
app.get('/api/auth/me', authenticateJWT, async (req, res) => {
    try {
        // Jeton kiosque DSI Dashboard : profil synthétique en lecture seule,
        // sans jamais exposer le rôle réel du créateur du jeton.
        if (req.user.type === 'dsi_kiosk') {
            return res.json({
                id: req.user.id || 0,
                username: req.user.username,
                displayName: req.user.displayName || 'Kiosque DSI Dashboard',
                role: 'dsi_kiosk',
                is_approved: 1,
            });
        }

        // Jeton du lien de partage / accès agent du Transcript Manager : accès restreint au module.
        if (req.user.scope === 'transcript') {
            return res.json({
                id: req.user.id || 0,
                username: req.user.username,
                displayName: req.user.displayName || 'Transcript Manager',
                role: req.user.role || 'transcript_guest',
                is_approved: 1,
                authorized_urls: ['/transcriptmanager', '/transcript'],
            });
        }

        // Accès « module seul » au Parapheur depuis le Magasin d'applications :
        // profil restreint au parapheur, sans exposer les autres modules du Hub.
        if (req.user.scope === 'parapheur') {
            return res.json({
                id: req.user.id || 0,
                username: req.user.username,
                displayName: req.user.displayName || 'Parapheur',
                role: 'parapheur_agent',
                is_approved: 1,
                email: req.user.email || undefined,
                service_code: req.user.service_code || null,
                service_complement: req.user.service_complement || null,
                authorized_urls: ['/parapheur'],
            });
        }

        // Accès « module seul » à Mes tâches depuis le Magasin d'applications.
        if (req.user.scope === 'tasks') {
            return res.json({
                id: req.user.id || 0,
                username: req.user.username,
                displayName: req.user.displayName || req.user.username,
                role: req.user.role || 'user',
                is_approved: 1,
                email: req.user.email || undefined,
                service_code: req.user.service_code || null,
                service_complement: req.user.service_complement || null,
                authorized_urls: ['/mes-taches'],
            });
        }

        // Accès « module seul » à Mes notes IA depuis le Magasin d'applications.
        if (req.user.scope === 'notes') {
            return res.json({
                id: req.user.id || 0,
                username: req.user.username,
                displayName: req.user.displayName || req.user.username,
                role: req.user.role || 'user',
                is_approved: 1,
                email: req.user.email || undefined,
                service_code: req.user.service_code || null,
                service_complement: req.user.service_complement || null,
                authorized_urls: ['/notes'],
            });
        }

        // Accès « module seul » à Mes réunions depuis le Magasin d'applications.
        if (req.user.scope === 'reunions') {
            return res.json({
                id: req.user.id || 0,
                username: req.user.username,
                displayName: req.user.displayName || req.user.username,
                role: req.user.role || 'user',
                is_approved: 1,
                email: req.user.email || undefined,
                service_code: req.user.service_code || null,
                service_complement: req.user.service_complement || null,
                authorized_urls: ['/mes-reunions'],
            });
        }

        let user = null;
        let source = '';

        // Priorité selon la source du JWT
        if (req.user.source === 'magapp') {
            user = await pool.query('SELECT username, role, is_approved, email, service_code, service_complement, displayname AS "displayName" FROM magapp.users WHERE username = $1', [req.user.username]);
            user = user.rows[0] || null;
            if (user) source = 'magapp';
        } else {
            // Fallback: SQLite pour les utilisateurs purement Hub (admin, etc.)
            user = await db.get('SELECT id, username, role, is_approved, email, service_code, service_complement, displayName FROM users WHERE username = ?', [req.user.username]);
            if (user) source = 'sqlite';
        }

        if (!user) return res.status(404).json({ message: 'Utilisateur non trouvé' });

        // Fallback email: si la DB n'a pas l'email, utiliser celui du JWT (ex. email venant de l'AD)
        if (!user.email && req.user.email) {
            user.email = req.user.email;
        }

        // Overlay role from hub.users (PostgreSQL) if the admin elevated it via the tickets module.
        // SQLite users.role is not updated by the tickets admin — hub.users.role is the source of truth.
        // Use LOWER() because AD usernames in PG may differ in case from SQLite lowercase usernames.
        if (source === 'sqlite' && (!user.role || user.role === 'user' || user.role === 'magapp')) {
            try {
                const hubUserRow = await pgDb.get('SELECT role FROM hub.users WHERE LOWER(username) = LOWER($1)', [user.username]);
                if (hubUserRow && hubUserRow.role && !['user', 'magapp'].includes(hubUserRow.role)) {
                    user.role = hubUserRow.role;
                }
            } catch (e) { /* non-fatal */ }
        }

        // Check manager status for all users
        try {
            const userInHub = await pgDb.get('SELECT id FROM hub.users WHERE LOWER(username) = LOWER($1)', [user.username]);
            if (userInHub) {
                const manager = await pgDb.get('SELECT 1 FROM hub.calendrier_managers WHERE user_id = $1', [userInHub.id]);
                user.est_manager = !!(manager || isAdminLike(user));
            } else {
                user.est_manager = isAdminLike(user);
            }
        } catch (e) {
            console.error('[Auth] Error checking manager status:', e);
            user.est_manager = isAdminLike(user);
        }

        // Build authorized URLs for all users
        const urls = new Set(['/', '/request-access', '/profile', '/entretiens']); // Default allowed routes (module routes come from tile authorization)

        // Force l'approbation pour les admins
        if (isAdminLike(user)) {
            user.is_approved = 1;
            user.authorized_urls = ['*'];  // both admin and superadmin get full access
        } else if (source === 'sqlite' && user.id) {
            // Get URLs from the tiles the user is authorized for (Hub only)
            try {
                const authorizedTiles = await db.all(`
                    SELECT tl.url as link_url
                    FROM user_tiles ut
                    JOIN tiles t ON ut.tile_id = t.id
                    LEFT JOIN tile_links tl ON t.id = tl.tile_id
                    WHERE ut.user_id = ?
                `, [user.id]);

                authorizedTiles.forEach(row => {
                    if (row.link_url) urls.add(row.link_url);
                });
            } catch (e) {
                console.error('Error fetching user tiles:', e);
            }

            user.authorized_urls = Array.from(urls);
        } else {
            // For magapp and other sources, just use default URLs + public tiles
            try {
                const publicTiles = await db.all(`
                    SELECT tl.url as link_url
                    FROM tiles t
                    LEFT JOIN tile_links tl ON t.id = tl.tile_id
                    WHERE t.is_public = 1
                `);
                publicTiles.forEach(row => {
                    if (row.link_url) urls.add(row.link_url);
                });
            } catch (e) {
                console.error('Error fetching public tiles:', e);
            }
            user.authorized_urls = Array.from(urls);
        }

        // Also include URLs from public tiles for EVERYONE (if not already added)
        try {
            if (user.authorized_urls && !user.authorized_urls.includes('*')) {
                const publicTiles = await db.all(`
                    SELECT tl.url as link_url
                    FROM tiles t
                    LEFT JOIN tile_links tl ON t.id = tl.tile_id
                    WHERE t.is_public = 1
                `);
                publicTiles.forEach(row => {
                    if (row.link_url && !user.authorized_urls.includes(row.link_url)) {
                        user.authorized_urls.push(row.link_url);
                    }
                });
            }
        } catch (e) {
            console.error('Error fetching public tiles:', e);
        }

        // Set est_pmo for users (not available for magapp users)
        if (source === 'sqlite') {
            try {
                const pmoCheck = await db.get('SELECT 1 FROM user_tiles WHERE user_id = ? AND tile_id = 24', [user.id]);
                user.est_pmo = !!pmoCheck;
            } catch { user.est_pmo = false; }
        } else {
            user.est_pmo = false;
        }

        // PMO users automatically get access to project routes
        if (user.est_pmo && user.authorized_urls && !user.authorized_urls.includes('*')) {
            const projectUrls = ['/portefeuille-projets', '/revue-de-projets', '/projets', '/dsi-dashboard'];
            for (const url of projectUrls) {
                if (!user.authorized_urls.includes(url)) {
                    user.authorized_urls.push(url);
                }
            }
        }

        // /fast ("Actions rapides") n'est pas un module à demander séparément : c'est un
        // raccourci mobilité vers des gestes déjà couverts par /tickets (nouveau ticket,
        // mot de passe, compte AD…). Quiconque a accès à /tickets y a donc accès aussi,
        // sans passer par une tuile ni une demande d'accès dédiée.
        if (user.authorized_urls && !user.authorized_urls.includes('*') &&
            user.authorized_urls.includes('/tickets') && !user.authorized_urls.includes('/fast')) {
            user.authorized_urls.push('/fast');
        }

        res.json({ ...user, auth_source: source });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération du profil', error: error.message });
    }
});


// Active Directory Settings API
app.get('/api/ad-settings', authenticateAdmin, async (req, res) => {
    try {
        const settings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        if (settings && settings.bind_password) {
            settings.bind_password = '********';
        }
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres AD' });
    }
});

app.post('/api/ad-settings', authenticateAdmin, async (req, res) => {
    const { is_enabled, host, port, base_dn, required_group, bind_dn, bind_password } = req.body;
    try {
        if (!bind_password || bind_password === '********' || bind_password === '••••••••') {
            // Le mot de passe n'a pas été changé - on conserve l'existant
            await db.run(
                'UPDATE ad_settings SET is_enabled = ?, host = ?, port = ?, base_dn = ?, required_group = ?, bind_dn = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
                [is_enabled ? 1 : 0, host, port, base_dn, required_group, bind_dn]
            );
        } else {
            await db.run(
                'UPDATE ad_settings SET is_enabled = ?, host = ?, port = ?, base_dn = ?, required_group = ?, bind_dn = ?, bind_password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
                [is_enabled ? 1 : 0, host, port, base_dn, required_group, bind_dn, bind_password]
            );
        }
        res.json({ message: 'Paramètres AD enregistrés' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur enregistrement paramètres AD' });
    }
});

// GET: Rechercher des utilisateurs dans Active Directory
app.get('/api/ad/search', authenticateJWT, async (req, res) => {
    try {
        const query = req.query.q || '';
        if (!query || query.length < 2) {
            return res.json([]);
        }

        const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        if (!adSettings || !adSettings.is_enabled) {
            return res.status(400).json({ error: 'Active Directory non configuré' });
        }

        const results = await searchADUsersByQuery(query, adSettings);
        res.json(results);
    } catch (error) {
        console.error('Erreur recherche AD:', error);
        res.status(500).json({ error: error.message });
    }
});

// ─── Résolution d'identité agent (AD → RH Studio → hub.users) ────────────────
// Sert au module Réunions (module générique) : recherche d'un agent avec repli
// RH Studio si absent de l'AD, et identité de l'agent connecté (nom + service).
// « CHEVALIER », « BILLAUD-BOUAMRANI », « Marc » → « Chevalier », « Billaud-Bouamrani », « Marc »
function titleCaseName(s) {
    return String(s || '').toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}

function splitDisplayName(displayName, fallback) {
    const parts = String(displayName || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return { prenom: '', nom: fallback || '' };
    if (parts.length === 1) return { prenom: '', nom: parts[0] };
    return { prenom: parts[0], nom: parts.slice(1).join(' ') };
}

async function getEnabledAdSettings() {
    try {
        const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        return (adSettings && adSettings.is_enabled) ? adSettings : null;
    } catch { return null; }
}

// Résout l'identité d'un agent : hub.users → Active Directory → RH Studio.
// Renvoie toujours un objet (jamais null) : { username, displayName, prenom, nom,
// email, service, direction, source }. Utilisé pour l'agent connecté et pour
// renseigner un displayName exploitable (ex. "Marc CHEVALIER") à la connexion.
async function resolveAgentIdentity(username, email) {
    const uname = String(username || '').toLowerCase();
    const out = { username: uname, displayName: '', displayNameAd: '', prenom: '', nom: '', email: email || '', service: '', direction: '', source: 'none' };

    try {
        const u = await db.get('SELECT displayName, email, service_code, service_complement FROM users WHERE LOWER(username)=?', [uname]);
        if (u) {
            if (u.displayName) out.displayName = u.displayName;
            if (u.email && !out.email) out.email = u.email;
            out.service = u.service_complement || u.service_code || '';
            out.source = 'hub';
        }
    } catch { /* ignore */ }

    try {
        const adSettings = await getEnabledAdSettings();
        if (adSettings) {
            const matches = await searchADUsersByQuery(uname, adSettings);
            const hit = (matches || []).find(m => (m.username || '').toLowerCase() === uname) || (matches || [])[0];
            if (hit) {
                if (hit.displayName) {
                    out.displayName = hit.displayName;
                    // On mémorise aussi la forme brute de l'AD (« MASSON Martin ») : le
                    // displayName ci-dessus sera reformaté plus bas pour d'autres écrans.
                    out.displayNameAd = String(hit.displayName).trim();
                }
                if (hit.email && !out.email) out.email = hit.email;
                if (hit.service) out.service = hit.service;
                if (hit.direction) out.direction = hit.direction;
                out.source = 'ad';
            }
        }
    } catch { /* repli RH */ }

    // RH Studio = source de vérité pour le prénom/nom : interrogé même quand l'AD
    // a répondu (l'AD expose souvent « NOM Prénom », on veut un ordre fiable).
    let rhAgent = null;
    try {
        let agent = out.email ? await rhStudio.findAgentByEmail(out.email) : null;
        if (!agent) {
            const q = (out.displayName && out.displayName !== uname) ? out.displayName : uname;
            const list = await rhStudio.searchAgents(q);
            agent = (list || [])[0] || null;
        }
        rhAgent = agent;
    } catch { /* ignore */ }

    if (rhAgent) {
        if (rhAgent.prenom) out.prenom = rhAgent.prenom;
        if (rhAgent.nom) out.nom = rhAgent.nom;
        if (rhAgent.email && !out.email) out.email = rhAgent.email;
        if (rhAgent.service) out.service = rhAgent.service;
        if (rhAgent.direction && !out.direction) out.direction = rhAgent.direction;
        if (out.source !== 'ad') out.source = 'rh';
    }

    // Nom affiché : « Nom Prénom » (ex. "Chevalier Marc") quand prénom/nom RH
    // connus ; sinon on normalise simplement la casse du displayName existant.
    // Forme de l'annuaire avant reformatage : les écrans « réunion / demande de commande »
    // veulent un « Nom Prénom » lisible, mais le MagApp a besoin du nom tel que l'AD
    // l'écrit (« MASSON Martin ») pour le demandeur de ses tickets.
    const formeAvantReformatage = out.displayName;
    if (rhAgent && (rhAgent.prenom || rhAgent.nom)) {
        out.displayName = `${titleCaseName(out.nom)} ${titleCaseName(out.prenom)}`.trim() || out.displayName;
    } else if (out.displayName) {
        out.displayName = titleCaseName(out.displayName);
    }
    if (!out.displayNameAd) out.displayNameAd = formeAvantReformatage || out.displayName;

    if (!out.prenom && !out.nom) {
        const { prenom, nom } = splitDisplayName(out.displayName, uname);
        out.prenom = prenom; out.nom = nom;
    }
    return out;
}

// Nom affichable pour un jeton « module seul » : displayName du jeton, sinon
// résolu via AD/RH Studio (évite d'afficher le simple login dans l'en-tête).
async function accessDisplayName(user, username) {
    if (user?.displayName && user.displayName.toLowerCase() !== String(username || '').toLowerCase()) return user.displayName;
    try {
        const ident = await resolveAgentIdentity(username, user?.email);
        return ident.displayName || username;
    } catch { return username; }
}

// GET /api/agents/search?q= — recherche AD, repli RH Studio si aucun résultat.
app.get('/api/agents/search', authenticateJWT, async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        if (q.length < 2) return res.json([]);

        // Recherche simultanée dans l'AD ET dans RH Studio : un agent peut n'être
        // référencé que dans l'un des deux (saisie prédictive → on fusionne).
        const [adResults, rhRaw] = await Promise.all([
            (async () => {
                try {
                    const adSettings = await getEnabledAdSettings();
                    if (!adSettings) return [];
                    return await searchADUsersByQuery(q, adSettings);
                } catch (e) { return []; }
            })(),
            (async () => { try { return await rhStudio.searchAgents(q); } catch (e) { return []; } })(),
        ]);

        const seenEmails = new Set();
        const seenNames = new Set();
        const merged = [];

        for (const u of (adResults || [])) {
            const { prenom, nom } = splitDisplayName(u.displayName, u.username);
            const email = (u.email || '').toLowerCase();
            if (email) seenEmails.add(email);
            if (nom) seenNames.add(`${prenom} ${nom}`.trim().toLowerCase());
            merged.push({
                username: u.username || '',
                displayName: u.displayName || u.username || '',
                prenom, nom,
                email: u.email || '',
                service: u.service || '',
                direction: u.direction || '',
                source: 'ad',
                emailMissing: !u.email,
            });
        }

        // Ajoute les agents RH Studio absents de l'AD (dédoublonnage email puis nom).
        for (const a of (rhRaw || [])) {
            const email = (a.email || '').toLowerCase();
            const displayName = [a.prenom, a.nom].filter(Boolean).join(' ') || a.email || a.matricule || 'Agent';
            const nameKey = [a.prenom, a.nom].filter(Boolean).join(' ').trim().toLowerCase();
            if (email && seenEmails.has(email)) continue;
            if (nameKey && seenNames.has(nameKey)) continue;
            if (email) seenEmails.add(email);
            if (nameKey) seenNames.add(nameKey);
            const username = email ? email.split('@')[0].toLowerCase() : (a.matricule ? `rh_${a.matricule}` : '');
            merged.push({
                username, displayName,
                prenom: a.prenom || '', nom: a.nom || '',
                email: a.email || '',
                service: a.service || '', direction: a.direction || '', fonction: a.fonction || '',
                source: 'rh',
                emailMissing: !a.email,
            });
        }

        res.json(merged.slice(0, 20));
    } catch (error) {
        console.error('Erreur recherche agents:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/agents/me — identité de l'agent connecté (nom, prénom, service, email),
// enrichie AD puis RH Studio (repli) pour préremplir un participant par défaut.
app.get('/api/agents/me', authenticateJWT, async (req, res) => {
    const username = String(req.user?.username || '').toLowerCase();
    try {
        const ident = await resolveAgentIdentity(username, req.user?.email);
        res.json({
            ...ident,
            displayName: ident.displayName || req.user?.displayName || username,
            // Deux formes exposées : « displayName » (« Nom Prénom », pour les écrans
            // internes) et « displayNameAd », celle de l'annuaire, à utiliser quand le nom
            // doit être enregistré quelque part (ticket créé depuis le MagApp).
            displayNameAd: ident.displayNameAd || ident.displayName || req.user?.displayName || username,
            email: ident.email || req.user?.email || '',
            emailMissing: !(ident.email || req.user?.email),
        });
    } catch (error) {
        res.json({
            username,
            displayName: req.user?.displayName || username,
            displayNameAd: req.user?.displayName || username,
            prenom: '', nom: '',
            email: req.user?.email || '',
            service: '', direction: '',
            source: 'token',
            emailMissing: !req.user?.email,
        });
    }
});

// Récupérer les infos AD de l'utilisateur connecté (service, direction)
app.get('/api/ad/my-info', authenticateJWT, async (req, res) => {
    try {
        const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        if (!adSettings || !adSettings.is_enabled) {
            return res.json({ service: '', direction: '' });
        }

        const username = req.user.username;
        const client = ldap.createClient({ url: `ldap://${adSettings.host}:${adSettings.port}`, connectTimeout: 5000, timeout: 5000 });

        client.on('error', () => { client.destroy(); return res.json({ service: '', direction: '' }); });

        client.bind(adSettings.bind_dn, adSettings.bind_password, (err) => {
            if (err) { client.destroy(); return res.json({ service: '', direction: '' }); }

            const filter = `(&(objectClass=user)(sAMAccountName=${username}))`;
            const opts = { filter, scope: 'sub', attributes: ['department', 'company', 'displayName'], sizeLimit: 1 };

            client.search(adSettings.base_dn, opts, (err, searchRes) => {
                if (err) { client.destroy(); return res.json({ service: '', direction: '' }); }

                let found = null;
                searchRes.on('searchEntry', (entry) => {
                    const user = flattenLDAPEntry(entry);
                    if (user) found = {
                        service: user.department || '',
                        direction: user.company || ''
                    };
                });
                searchRes.on('end', () => { client.destroy(); res.json(found || { service: '', direction: '' }); });
                searchRes.on('error', () => { client.destroy(); res.json({ service: '', direction: '' }); });
            });
        });
    } catch (error) {
        console.error('[AD my-info] Error:', error);
        res.json({ service: '', direction: '' });
    }
});

// ─── Fiche détaillée d'un usager (survol d'un nom/email dans les tickets) ──────
// Combine l'Active Directory (fonction, service, direction, téléphones) et le
// téléphone de contact saisi lors d'une création de ticket. Caché 10 min.
const _adUserInfoCache = new Map(); // clé email/username → { data, ts }
const AD_USER_INFO_TTL = 10 * 60 * 1000;

app.get('/api/ad/user-info', authenticateJWT, async (req, res) => {
    const email = String(req.query.email || '').trim();
    const username = String(req.query.username || '').trim();
    const cacheKey = (email || username).toLowerCase();
    if (!cacheKey) return res.json(null);

    const cached = _adUserInfoCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < AD_USER_INFO_TTL) return res.json(cached.data);

    const result = {
        displayName: '', title: '', department: '', company: '',
        phones: { telephoneNumber: '', mobile: '', ipPhone: '', otherTelephone: '' },
        contact_phone: null,
    };

    // 1) Téléphone de contact : dernier ticket du demandeur avec un numéro saisi
    try {
        const { pgDb } = require('./shared/database');
        if (email) {
            const row = await pgDb.get(
                `SELECT requester_phone FROM hub_tickets.tickets
                 WHERE LOWER(COALESCE(NULLIF(email_alt, ''), requester_email_22)) = LOWER($1)
                   AND requester_phone IS NOT NULL AND requester_phone <> ''
                 ORDER BY date_creation DESC LIMIT 1`, [email]);
            result.contact_phone = row?.requester_phone || null;
        }
    } catch (e) { /* facultatif */ }

    // 2) Active Directory : fonction / service / direction / téléphones
    try {
        const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        if (adSettings && adSettings.is_enabled && (email || username)) {
            const adData = await new Promise((resolve) => {
                const client = ldap.createClient({ url: `ldap://${adSettings.host}:${adSettings.port}`, connectTimeout: 5000, timeout: 5000 });
                const done = (v) => { try { client.destroy(); } catch (e) { /* ignore */ } resolve(v); };
                client.on('error', () => done(null));
                client.bind(adSettings.bind_dn, adSettings.bind_password, (err) => {
                    if (err) return done(null);
                    const esc = (s) => s.replace(/[*()\\\x00]/g, '\\$&');
                    const filter = email
                        ? `(&(objectClass=user)(mail=${esc(email)}))`
                        : `(&(objectClass=user)(sAMAccountName=${esc(username)}))`;
                    const opts = { filter, scope: 'sub', sizeLimit: 1,
                        attributes: ['displayName', 'cn', 'title', 'department', 'company', 'telephoneNumber', 'mobile', 'ipPhone', 'otherTelephone'] };
                    client.search(adSettings.base_dn, opts, (err, sr) => {
                        if (err) return done(null);
                        let found = null;
                        sr.on('searchEntry', (entry) => { found = flattenLDAPEntry(entry); });
                        sr.on('end', () => done(found));
                        sr.on('error', () => done(found));
                    });
                });
            });
            if (adData) {
                const pick = (v) => Array.isArray(v) ? (v[0] || '') : (v || '');
                result.displayName = decodeLDAPString(pick(adData.displayName) || pick(adData.cn) || '');
                result.title = decodeLDAPString(pick(adData.title));
                result.department = decodeLDAPString(pick(adData.department));
                result.company = decodeLDAPString(pick(adData.company));
                result.phones = {
                    telephoneNumber: pick(adData.telephoneNumber),
                    mobile: pick(adData.mobile),
                    ipPhone: pick(adData.ipPhone),
                    otherTelephone: pick(adData.otherTelephone),
                };
            }
        }
    } catch (e) { console.error('[AD user-info]', e.message); }

    // Le nom que l'AD vient de donner pour cette adresse profite aussi à la liste des
    // tickets : celle-ci lit le cache hub_tickets.requester_names et n'interroge jamais
    // l'annuaire elle-même. Un agent qui survole un demandeur fait donc apparaître son
    // nom complet pour tout le monde à l'ouverture suivante.
    if (email && result.displayName) {
        require('./modules/tickets/services/requester-names.service')
            .enregistrer(email, result.displayName)
            .catch(() => { /* le cache n'est pas critique, la liste retentera */ });
    }

    _adUserInfoCache.set(cacheKey, { data: result, ts: Date.now() });
    res.json(result);
});

// Azure AD (Entra ID) Settings API
// Route publique : retourne uniquement is_enabled (pour Login.tsx)
app.get('/api/azure-ad-settings/status', async (req, res) => {
    try {
        const settings = await db.get('SELECT is_enabled FROM azure_ad_settings WHERE id = 1');
        res.json({ is_enabled: !!(settings && settings.is_enabled) });
    } catch (error) {
        res.json({ is_enabled: false });
    }
});

// Route admin : retourne la config complète (mot de passe masqué)
app.get('/api/azure-ad-settings', authenticateAdmin, async (req, res) => {
    try {
        const settings = await db.get('SELECT * FROM azure_ad_settings WHERE id = 1');
        if (settings && settings.client_secret) {
            settings.client_secret = '••••••••';
        }
        if (!settings) {
            return res.json({ id: 1, is_enabled: 0, tenant_id: '', client_id: '', client_secret: '', redirect_uri: '', mailbox: '' });
        }
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres Azure AD' });
    }
});

app.post('/api/azure-ad-settings', authenticateAdmin, async (req, res) => {
    const { is_enabled, tenant_id, client_id, client_secret, redirect_uri, mailbox } = req.body;
    try {
        if (!client_secret || client_secret === '********' || client_secret === '••••••••') {
            await db.run(
                'UPDATE azure_ad_settings SET is_enabled = ?, tenant_id = ?, client_id = ?, redirect_uri = ?, mailbox = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
                [is_enabled ? 1 : 0, tenant_id, client_id, redirect_uri, mailbox || '']
            );
        } else {
            await db.run(
                'UPDATE azure_ad_settings SET is_enabled = ?, tenant_id = ?, client_id = ?, client_secret = ?, redirect_uri = ?, mailbox = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
                [is_enabled ? 1 : 0, tenant_id, client_id, client_secret, redirect_uri, mailbox || '']
            );
        }
        res.json({ message: 'Paramètres Azure AD enregistrés' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur enregistrement paramètres Azure AD' });
    }
});

// O365 Mail Settings API (app distincte pour accès Graph Mail)
app.get('/api/o365-mail-settings', authenticateAdmin, async (req, res) => {
    try {
        const settings = await db.get('SELECT * FROM o365_settings WHERE id = 1');
        res.json(settings || { id: 1, is_enabled: 0, tenant_id: '', client_id: '', client_secret: '', mailbox: '' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres O365 mail' });
    }
});

app.post('/api/o365-mail-settings', authenticateAdmin, async (req, res) => {
    const { is_enabled, tenant_id, client_id, client_secret, mailbox } = req.body;
    try {
        if (!client_secret || client_secret === '••••••••') {
            await db.run(
                'UPDATE o365_settings SET is_enabled=?, tenant_id=?, client_id=?, mailbox=?, updated_at=CURRENT_TIMESTAMP WHERE id=1',
                [is_enabled ? 1 : 0, tenant_id || '', client_id || '', mailbox || '']
            );
        } else {
            await db.run(
                'UPDATE o365_settings SET is_enabled=?, tenant_id=?, client_id=?, client_secret=?, mailbox=?, updated_at=CURRENT_TIMESTAMP WHERE id=1',
                [is_enabled ? 1 : 0, tenant_id || '', client_id || '', client_secret, mailbox || '']
            );
        }
        res.json({ message: 'Paramètres O365 mail enregistrés' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur enregistrement paramètres O365 mail' });
    }
});

// --- Transcript Settings API ---
const TRANSCRIPT_SETTINGS_KEYS = [
    'ai_provider', 'groq_api_key', 'gemini_api_key', 'openrouter_api_key', 'anthropic_api_key', 'ollama_host', 'anthropic_model', 'default_model',
    'custom_prompt', 'max_chars_context', 'ai_reformulate_prompt',
    // Source IA (apm|local) + modèle par défaut APM — un réglage indépendant par
    // fonctionnalité, car le "modèle par défaut" d'APM est global côté APM
    // (partagé par toutes les applications qui l'appellent), alors que DSIHUB a
    // besoin d'un défaut propre à chaque usage.
    'ai_summary_source', 'transcript_apm_default_model',
    // Restreint le Transcript Manager aux modèles Llama locaux (hors Groq/Nvidia) —
    // 'true' pour activer, quel que soit ai_summary_source (apm ou local).
    'transcript_ai_restrict_local',
    'ticket_reformulate_ai_source', 'ticket_reformulate_apm_model',
    // Texte d'information affiché avec les comptes rendus générés par IA
    // (UI + mail) — modifiable en admin.
    'summary_notice_text',
    // Prompt spécifique aux réunions tenues en PRÉSENTIEL (transcript ne
    // comportant qu'un seul locuteur). Placeholder {PARTICIPANTS}. Vide =
    // consigne par défaut (cf. transcriptmanager.controller.js).
    'physical_prompt',
    // Analyse IA d'un contrat (bouton "Analyser avec l'IA" dans /contrats,
    // vue de documents) — prompt + choix de source IA propres à cette fonctionnalité.
    'contrat_analyse_prompt', 'contrat_analyse_ai_source', 'contrat_analyse_apm_model',
];

app.get('/api/transcript-settings', authenticateAdmin, async (req, res) => {
    try {
        const config = {};
        for (const key of TRANSCRIPT_SETTINGS_KEYS) {
            const s = await db.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
            config[key] = s ? s.setting_value : '';
        }
        // Prompts par défaut (lecture seule) : affichés dans l'admin quand le
        // réglage correspondant est vide, pour éviter d'en dupliquer le texte
        // côté frontend et de le laisser diverger.
        try {
            const ctrl = require('./modules/transcriptmanager/transcriptmanager.controller');
            config.default_custom_prompt = ctrl.__defaultPrompts?.default || '';
            config.default_physical_prompt = ctrl.__defaultPrompts?.physical || '';
        } catch (e) {
            config.default_custom_prompt = '';
            config.default_physical_prompt = '';
        }
        res.json(config);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres Transcript' });
    }
});

// GET /api/transcript-settings/apm-models — liste des modèles actifs de l'API
// Ville (APM), pour peupler les sélecteurs "modèle par défaut" en admin
// (Transcript Manager et reformulation de tickets).
app.get('/api/transcript-settings/apm-models', authenticateAdmin, async (req, res) => {
    try {
        const apmAi = require('./shared/apm_ai');
        const models = await apmAi.listModels();
        res.json({ models });
    } catch (error) {
        res.status(502).json({ message: error.message });
    }
});

app.post('/api/transcript-settings', authenticateAdmin, async (req, res) => {
    try {
        const payload = req.body;
        const keys = TRANSCRIPT_SETTINGS_KEYS;
        for (const key of keys) {
            if (payload[key] !== undefined && payload[key] !== '••••••••' && payload[key] !== '********') {
                const existing = await db.get('SELECT 1 FROM app_settings WHERE setting_key = ?', [key]);
                if (existing) {
                    await db.run('UPDATE app_settings SET setting_value = ? WHERE setting_key = ?', [payload[key], key]);
                } else {
                    await db.run('INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)', [key, payload[key]]);
                }
            }
        }
        res.json({ message: 'Paramètres Transcript enregistrés' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur enregistrement paramètres Transcript' });
    }
});

app.post('/api/transcript-settings/test', authenticateAdmin, async (req, res) => {
    try {
        // Lecture des settings depuis la base (pas depuis le frontend qui masque les clés)
        const keys = ['ai_provider', 'groq_api_key', 'gemini_api_key', 'openrouter_api_key', 'anthropic_api_key', 'ollama_host', 'anthropic_model', 'default_model'];
        const config = {};
        for (const key of keys) {
            const s = await db.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
            config[key] = s ? s.setting_value : '';
        }

        const provider = config.ai_provider || 'groq';
        let apiKey = '';
        let model = '';
        let apiUrl = '';
        const headers = { Accept: 'application/json' };

        switch (provider) {
            case 'gemini':
                apiKey = config.gemini_api_key;
                model = 'gemini-1.5-flash';
                apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
                break;
            case 'openrouter':
                apiKey = config.openrouter_api_key;
                model = config.default_model || 'google/gemini-2.0-flash-001';
                apiUrl = 'https://openrouter.ai/api/v1/chat/completions';
                if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
                break;
            case 'anthropic':
                apiKey = config.anthropic_api_key;
                model = config.anthropic_model || 'claude-3-5-sonnet-20240620';
                apiUrl = 'https://api.anthropic.com/v1/messages';
                if (apiKey) headers['x-api-key'] = apiKey;
                headers['anthropic-version'] = '2023-06-01';
                break;
            case 'ollama':
                apiUrl = `${config.ollama_host || 'http://localhost:11434'}/api/generate`;
                model = 'llama3';
                break;
            default:
                apiKey = config.groq_api_key;
                model = config.default_model || 'llama-3.3-70b-versatile';
                apiUrl = 'https://api.groq.com/openai/v1/chat/completions';
                if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
                break;
        }

        if (provider !== 'ollama' && !apiKey) {
            return res.json({ success: false, message: `Aucune clé API configurée pour ${provider} dans la base de données.` });
        }

        let body;
        let axiosConfig = { headers, timeout: 15000, validateStatus: () => true };

        if (provider === 'ollama') {
            body = { model, prompt: 'Réponds OK', stream: false };
        } else if (provider === 'gemini') {
            body = { contents: [{ parts: [{ text: 'OK' }] }] };
        } else if (provider === 'anthropic') {
            body = { model, max_tokens: 10, messages: [{ role: 'user', content: 'OK' }] };
        } else {
            body = { model, messages: [{ role: 'user', content: 'OK' }], max_tokens: 10 };
        }

        const response = await axios.post(apiUrl, body, axiosConfig);

        if (response.status >= 200 && response.status < 300) {
            return res.json({ success: true, message: `Connexion réussie à ${provider}` });
        }

        let errMsg = `HTTP ${response.status}`;
        try {
            const rd = response.data;
            if (rd && typeof rd === 'object') {
                errMsg = rd.error?.message || rd.error || JSON.stringify(rd).substring(0, 300);
            } else if (rd && typeof rd === 'string') {
                errMsg = rd.substring(0, 300);
            }
        } catch (e) {
            errMsg = `HTTP ${response.status}`;
        }
        res.json({ success: false, message: `${provider} a répondu ${response.status}: ${errMsg}` });
    } catch (error) {
        let msg = error.message;
        if (error.code === 'ECONNREFUSED') msg = `Connexion refusée à ${provider}`;
        else if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') msg = `Timeout de connexion à ${provider}`;
        else if (error.response) {
            const d = error.response.data;
            msg = typeof d === 'string' ? d.substring(0, 200) : (d?.error?.message || d?.error || msg);
        }
        console.error(`[TRANSCRIPT TEST] ${provider} error:`, error.message);
        res.json({ success: false, message: msg });
    }
});

// --- Azure AD (Entra ID) OAuth Routes ---

app.get('/api/auth/azure/login', async (req, res) => {
    try {
        const settings = await db.get('SELECT * FROM azure_ad_settings WHERE id = 1');
        if (!settings || !settings.is_enabled) {
            console.warn('[AZURE] Tentative de connexion alors que Azure AD est désactivé');
            return res.status(503).json({ message: 'L\'authentification Azure AD est désactivée' });
        }

        const state = req.query.state || '';
        const params = new URLSearchParams({
            client_id: settings.client_id,
            response_type: 'code',
            redirect_uri: settings.redirect_uri,
            response_mode: 'query',
            scope: 'openid profile email User.Read',
            state: state
        });

        const authUrl = `https://login.microsoftonline.com/${settings.tenant_id}/oauth2/v2.0/authorize?${params.toString()}`;
        console.log(`[AZURE] Redirection vers Microsoft: ${authUrl}`);
        res.redirect(authUrl);
    } catch (error) {
        console.error('[AZURE] Erreur initialisation login:', error);
        res.status(500).json({ message: 'Erreur lors de l\'initialisation Azure AD' });
    }
});

app.get('/api/auth/azure/callback', async (req, res) => {
    const { code, error, error_description, state } = req.query;
    // FRONTEND_URL n'est pas défini en prod (docker-compose) : sans repli, ce callback
    // renvoyait toujours vers http://localhost:5173, quel que soit l'hôte réellement
    // utilisé (ex. dsihub.ivry.local). Le proxy nginx du conteneur frontend forwarde
    // Host et X-Forwarded-Proto (cf. frontend/nginx.conf), donc on peut reconstruire
    // l'origine réelle depuis la requête plutôt que de dépendre d'une variable d'env.
    const forwardedProto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || req.protocol || 'http';
    const requestHost = req.headers['host'];
    const inferredFrontendUrl = requestHost ? `${forwardedProto}://${requestHost}` : null;
    const frontendUrl = process.env.FRONTEND_URL || inferredFrontendUrl || 'http://localhost:5173';
    const stateParam = state ? `&state=${encodeURIComponent(state)}` : '';

    if (error) {
        console.error('[AZURE] Callback Error Query Params:', error, error_description);
        return res.redirect(`${frontendUrl}/login?error=${encodeURIComponent(error_description)}${stateParam}`);
    }

    try {
        const settings = await db.get('SELECT * FROM azure_ad_settings WHERE id = 1');
        console.log('[AZURE] Échange du code contre un token...');

        // 1. Échanger le code contre un token
        const tokenResponse = await axios.post(
            `https://login.microsoftonline.com/${settings.tenant_id}/oauth2/v2.0/token`,
            new URLSearchParams({
                client_id: settings.client_id,
                grant_type: 'authorization_code',
                code: code,
                redirect_uri: settings.redirect_uri,
                client_secret: settings.client_secret
            }),
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );

        const { access_token } = tokenResponse.data;
        console.log('[AZURE] Token obtenu. Récupération des infos utilisateur /me...');

        // 2. Récupérer les infos utilisateur via Microsoft Graph
        const userResponse = await axios.get('https://graph.microsoft.com/v1.0/me', {
            headers: { Authorization: `Bearer ${access_token}` }
        });

        const azureUser = userResponse.data;
        console.log(`[AZURE] Utilisateur identifié: ${azureUser.displayName} (${azureUser.mail || azureUser.userPrincipalName})`);
        const email = azureUser.mail || azureUser.userPrincipalName;
        const username = email.split('@')[0].toLowerCase();

        // 3. Authentifier ou créer l'utilisateur localement (SQLite pour Hub)
        let user = await db.get('SELECT id, username, role, service_code, service_complement, displayName FROM users WHERE LOWER(username) = LOWER(?)', [username]);

        // Seuls les utilisateurs déclarés dans /admin/users peuvent se connecter au DSIHub :
        // pas de création automatique de compte.
        if (!user) {
            console.warn(`[AZURE] Accès refusé : ${username} n'est pas un utilisateur du Hub`);
            return res.redirect(`${frontendUrl}/login?error=not_authorized${stateParam}`);
        }


        const accessToken = jwt.sign({
            id: user.id,
            username: user.username,
            displayName: azureUser.displayName || user.displayName || null,
            role: user.role,
            email: email,
            service_code: user.service_code,
            service_complement: user.service_complement
        }, SECRET_KEY);

        console.log(`[AZURE] Login réussi pour ${username}. Redirection vers frontend.`);
        // 4. Rediriger vers le frontend avec le token et l'état (redirect)
        res.redirect(`${frontendUrl}/login?token=${accessToken}${stateParam}`);

    } catch (error) {
        console.error('[AZURE] Erreur critique lors du process callback:', error.response?.data || error.message);
        res.redirect(`${frontendUrl}/login?error=azure_failed${stateParam}`);
    }
});

// Route de Lookup Azure AD
app.post('/api/admin/azure/lookup', authenticateAdmin, async (req, res) => {
    const { username } = req.body;
    try {
        const settings = await db.get('SELECT * FROM azure_ad_settings WHERE id = 1');
        if (!settings || !settings.is_enabled) {
            return res.status(400).json({ success: false, message: 'Azure AD non configuré ou désactivé' });
        }

        // 1. Get Token via Client Credentials
        const tokenResponse = await axios.post(
            `https://login.microsoftonline.com/${settings.tenant_id}/oauth2/v2.0/token`,
            new URLSearchParams({
                client_id: settings.client_id,
                grant_type: 'client_credentials',
                scope: 'https://graph.microsoft.com/.default',
                client_secret: settings.client_secret
            }),
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );

        const { access_token } = tokenResponse.data;

        // 2. Search User in Graph
        const searchResponse = await axios.get('https://graph.microsoft.com/v1.0/users', {
            headers: { Authorization: `Bearer ${access_token}` },
            params: {
                '$filter': `startsWith(userPrincipalName, '${username}') or startsWith(displayName, '${username}') or mail eq '${username}'`,
                '$select': 'displayName,userPrincipalName,mail,jobTitle,department,id',
                '$top': 1
            }
        });

        if (searchResponse.data.value && searchResponse.data.value.length > 0) {
            const user = searchResponse.data.value[0];
            res.json({
                success: true,
                message: 'Utilisateur trouvé dans Azure AD',
                data: {
                    displayName: user.displayName,
                    mail: user.mail || user.userPrincipalName,
                    department: user.department || user.jobTitle || 'N/A',
                    dn: user.userPrincipalName // Pour garder une structure proche de l'AD
                }
            });
        } else {
            res.json({ success: false, message: 'Aucun utilisateur trouvé dans Azure AD' });
        }
    } catch (error) {
        console.error('Azure Lookup Error:', error.response?.data || error.message);
        res.status(500).json({ success: false, message: `Erreur Microsoft Graph : ${error.response?.data?.error?.message || error.message}` });
    }
});

// --- Oracle Connection Helper ---
async function getOracleConnection(settings) {
    if (!settings || !settings.is_enabled) {
        throw new Error('La connexion Oracle est désactivée dans les paramètres.');
    }

    const config = {
        user: settings.username,
        password: settings.password,
        connectString: `${settings.host}:${settings.port}/${settings.service_name}`
    };

    try {
        return await oracledb.getConnection(config);
    } catch (err) {
        console.error('Oracle Connection Error:', err.message);
        throw new Error(`Erreur de connexion Oracle (${settings.type}) : ${err.message}`);
    }
}



// ── Helper: log SMS to hub.sms_logs ──────────────────────────────────
async function logSmsSend({ recipient, message, sender_id, status, error_message, source, created_by, campaign_id, frizbi_sms_id, contact_id }) {
    try {
        await pgDb.run(`
            INSERT INTO hub.sms_logs (recipient, message, sender_id, status, error_message, source, created_by, campaign_id, frizbi_sms_id, contact_id)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `, [recipient, message, sender_id || 'IVRY', status || 'sent', error_message || null, source || 'system', created_by || null, campaign_id || null, frizbi_sms_id || null, contact_id || null]);
    } catch (e) {
        console.error('[SMS_LOG] Failed to write log:', e.message);
    }
}

// --- Paramètres Frizbi SMS ---

app.get('/api/frizbi-test-public', (req, res) => {
    res.json({ message: 'Public Frizbi Route Reachable' });
});

// Santé publique du backend — utilisée par la page d'accueil du front DMZ du
// parapheur (et éventuellement par un sondage de supervision). Ne révèle aucune
// information sensible : vérifie seulement que l'API répond et que la base
// PostgreSQL est joignable.
app.get('/api/health', async (req, res) => {
    let database = 'ok';
    try {
        await pgDb.get('SELECT 1 AS ok');
    } catch (e) {
        database = 'error';
    }
    const healthy = database === 'ok';
    res.status(healthy ? 200 : 503).json({
        status: healthy ? 'ok' : 'degraded',
        service: 'AppDSI Backend',
        time: new Date().toISOString(),
        uptime_seconds: Math.round(process.uptime()),
        database,
    });
});

app.get('/api/admin/frizbi/sms-logs', authenticateAdmin, async (req, res) => {
    try {
        const logs = await pgDb.all('SELECT * FROM hub.sms_logs ORDER BY sent_at DESC LIMIT 200');
        res.json(logs);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture logs SMS', error: error.message });
    }
});

app.get('/api/admin/frizbi-settings', authenticateAdmin, async (req, res) => {
    try {
        const settings = await db.get('SELECT * FROM frizbi_settings WHERE id = 1');
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Erreur récupération paramètres Frizbi', error: error.message });
    }
});

console.log('[DEBUG] Registering POST /api/admin/frizbi-settings');
app.post('/api/admin/frizbi-settings', authenticateAdmin, async (req, res) => {
    const { is_enabled, api_url, client_id, client_secret, sender_id } = req.body;
    try {
        await db.run(`
            UPDATE frizbi_settings 
            SET is_enabled = ?, api_url = ?, client_id = ?, client_secret = ?, sender_id = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = 1
        `, [is_enabled ? 1 : 0, api_url, client_id, client_secret, sender_id]);
        res.json({ message: 'Paramètres Frizbi mis à jour' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur mise à jour paramètres Frizbi', error: error.message });
    }
});

app.post('/api/admin/frizbi/test-connection', authenticateAdmin, async (req, res) => {
    const { api_url, client_id, client_secret } = req.body;
    try {
        const response = await axios.post(`${api_url}/api/auth/login`, {
            login: client_id,
            password: client_secret
        });
        if (response.data && response.data.token) {
            res.json({ success: true, message: 'Connexion réussie !' });
        } else {
            res.status(400).json({ success: false, message: 'Réponse API inattendue' });
        }
    } catch (error) {
        console.error('Test Frizbi Error:', error.response?.data || error.message);
        res.status(error.response?.status || 500).json({ 
            success: false, 
            message: error.response?.data?.message || error.message 
        });
    }
});

app.post('/api/admin/frizbi/send-test', authenticateAdmin, async (req, res) => {
    const { mobile, message } = req.body;
    const username = req.user?.username || 'admin';
    const smsMessage = message || "Ceci est un test de l'API HubDSI Ivry.";
    try {
        const settings = await db.get('SELECT * FROM frizbi_settings WHERE id = 1');
        if (!settings) throw new Error('Paramètres Frizbi non configurés');

        // 1. Login
        const authRes = await axios.post(`${settings.api_url}/api/auth/login`, {
            login: settings.client_id,
            password: settings.client_secret
        });
        const token = authRes.data.token;

        // 2. Envoi
        const sendRes = await axios.post(`${settings.api_url}/api/sms/send`, {
            customerSmsId: `test_${Date.now()}`,
            date: new Date().toISOString(),
            title: 'Test HubDSI',
            message: smsMessage,
            customerSenderId: settings.sender_id,
            smsContacts: [
                {
                    customerSmsContactId: `contact_${Date.now()}`,
                    mobile: mobile,
                    firstName: 'Test',
                    lastName: 'HubDSI'
                }
            ]
        }, {
            headers: { Authorization: `Bearer ${token}` }
        });

        await logSmsSend({
            recipient: mobile,
            message: smsMessage,
            sender_id: settings.sender_id,
            status: 'sent',
            source: 'test',
            created_by: username,
        });

        res.json({ success: true, data: sendRes.data });
    } catch (error) {
        const errData = error.response?.data;
        console.error('Test SMS Error:', errData || error.message);
        const detail = errData?.detail || errData?.message || errData?.title || error.message;

        await logSmsSend({
            recipient: mobile || 'unknown',
            message: smsMessage,
            sender_id: settings?.sender_id || 'IVRY',
            status: 'failed',
            error_message: detail,
            source: 'test',
            created_by: username,
        });

        res.status(error.response?.status || 500).json({
            success: false,
            message: detail,
            raw: errData || null,
        });
    }
});

// Envoi en masse d'un même message (fichier Excel importé côté front). Une campagne Frizbi par lot de 500.
// Corps : { message, title?, contacts: [{ mobile, firstName?, lastName?, id?, variables?: {clé: valeur} }] }
app.post('/api/admin/frizbi/send-bulk', authenticateAdmin, async (req, res) => {
    const username = req.user?.username || 'admin';
    const message = String(req.body?.message || '').trim();
    const title = String(req.body?.title || 'Message DSI').trim().substring(0, 100);
    const rawContacts = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    if (!message) return res.status(400).json({ message: 'Message vide' });
    if (!rawContacts.length) return res.status(400).json({ message: 'Aucun destinataire' });
    if (rawContacts.length > 5000) return res.status(400).json({ message: 'Maximum 5000 destinataires par envoi' });

    // Normalisation des mobiles (FR) + dédoublonnage (Frizbi refuse un numéro en double)
    const normalize = (v) => {
        let n = String(v == null ? '' : v).replace(/[^\d+]/g, '');
        if (n.startsWith('+33')) n = '0' + n.slice(3);
        else if (n.startsWith('0033')) n = '0' + n.slice(4);
        else if (/^[67]\d{8}$/.test(n)) n = '0' + n;
        return /^0[67]\d{8}$/.test(n) ? n : null;
    };
    const seen = new Set();
    const contacts = [];
    const invalid = [];
    let duplicates = 0;
    for (const c of rawContacts) {
        const mobile = normalize(c.mobile);
        if (!mobile) { invalid.push(String(c.mobile ?? '')); continue; }
        if (seen.has(mobile)) { duplicates++; continue; }
        seen.add(mobile);
        contacts.push({
            customerSmsContactId: `bulk_${Date.now()}_${contacts.length}`.substring(0, 50),
            mobile,
            firstName: String(c.firstName || '').substring(0, 100),
            lastName: String(c.lastName || '').substring(0, 100),
            variables: Object.entries(c.variables || {}).map(([k, v]) => ({ variableKey: String(k), variableValue: String(v ?? '') }))
        });
    }
    if (!contacts.length) return res.status(400).json({ message: 'Aucun numéro de mobile valide', invalid: invalid.slice(0, 50) });

    let settings;
    try {
        settings = await db.get('SELECT * FROM frizbi_settings WHERE id = 1');
        if (!settings || !settings.is_enabled || !settings.client_id || !settings.client_secret) {
            return res.status(400).json({ message: 'Passerelle SMS (Frizbi) non configurée ou désactivée' });
        }
        const authRes = await axios.post(`${settings.api_url}/api/auth/login`, { login: settings.client_id, password: settings.client_secret });
        const token = authRes.data?.token;
        if (!token) return res.status(502).json({ message: 'Authentification Frizbi impossible' });

        let sent = 0;
        const failed = [];
        const campaignId = `bulk_${Date.now()}`;
        for (let i = 0; i < contacts.length; i += 500) {
            const batch = contacts.slice(i, i + 500);
            const smsId = `${campaignId}_${i / 500}`;
            try {
                await axios.post(`${settings.api_url}/api/sms/send`, {
                    customerSmsId: smsId,
                    date: new Date().toISOString(),
                    title,
                    message,
                    customerSenderId: settings.sender_id,
                    smsContacts: batch
                }, { headers: { Authorization: `Bearer ${token}` } });
                sent += batch.length;
                for (const c of batch) {
                    await logSmsSend({ recipient: c.mobile, message, sender_id: settings.sender_id, status: 'sent', source: 'bulk', created_by: username, campaign_id: campaignId, frizbi_sms_id: smsId, contact_id: c.customerSmsContactId });
                }
            } catch (err) {
                const d = err.response?.data;
                const detail = d?.detail || d?.message || d?.title || err.message;
                failed.push({ from: i + 1, to: i + batch.length, error: detail });
                for (const c of batch) {
                    await logSmsSend({ recipient: c.mobile, message, sender_id: settings.sender_id, status: 'failed', error_message: detail, source: 'bulk', created_by: username, campaign_id: campaignId, frizbi_sms_id: smsId, contact_id: c.customerSmsContactId });
                }
            }
        }
        res.json({ success: failed.length === 0, campaign_id: campaignId, sent, failed, invalid: invalid.slice(0, 50), invalid_count: invalid.length, duplicates });
    } catch (error) {
        const d = error.response?.data;
        res.status(error.response?.status || 500).json({ message: d?.detail || d?.message || d?.title || error.message });
    }
});

// ── Suivi de délivrance des envois en masse ──────────────────────────
// Codes Frizbi (avec ou sans préfixe "status_") → statut simplifié
const mapFrizbiStatus = (code) => {
    const c = String(code || '').toLowerCase().replace(/^status_/, '');
    if (c === 'sent') return 'delivered';
    if (c === 'sent_not_delivered') return 'not_delivered';
    if (c === 'error') return 'error';
    if (c === 'canceled' || c === 'cancelled') return 'canceled';
    if (c === 'pending') return 'pending';
    if (c === 'waiting' || c === 'pending_0') return 'waiting';
    return c || 'unknown';
};

// Liste des campagnes avec répartition des statuts
app.get('/api/admin/frizbi/bulk-campaigns', authenticateAdmin, async (req, res) => {
    try {
        const rows = await pgDb.all(`
            SELECT campaign_id,
                   MIN(sent_at) AS sent_at,
                   MAX(created_by) AS created_by,
                   MAX(message) AS message,
                   COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE status = 'failed')::int AS rejected,
                   COUNT(*) FILTER (WHERE delivery_status = 'delivered')::int AS delivered,
                   COUNT(*) FILTER (WHERE delivery_status IN ('not_delivered','error','canceled'))::int AS failed,
                   COUNT(*) FILTER (WHERE status <> 'failed' AND COALESCE(delivery_status,'') NOT IN ('delivered','not_delivered','error','canceled'))::int AS in_progress,
                   MAX(delivery_checked_at) AS checked_at
            FROM hub.sms_logs
            WHERE campaign_id IS NOT NULL
            GROUP BY campaign_id
            ORDER BY MIN(sent_at) DESC
            LIMIT 50
        `);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture campagnes', error: error.message });
    }
});

// Interroge Frizbi pour chaque lot de la campagne et met à jour les statuts, puis renvoie le détail
app.post('/api/admin/frizbi/bulk-campaigns/:id/refresh', authenticateAdmin, async (req, res) => {
    try {
        const campaignId = req.params.id;
        const settings = await db.get('SELECT * FROM frizbi_settings WHERE id = 1');
        if (!settings || !settings.client_id || !settings.client_secret) return res.status(400).json({ message: 'Frizbi non configuré' });
        const batches = await pgDb.all(`SELECT DISTINCT frizbi_sms_id FROM hub.sms_logs WHERE campaign_id = $1 AND status <> 'failed' AND frizbi_sms_id IS NOT NULL`, [campaignId]);
        const authRes = await axios.post(`${settings.api_url}/api/auth/login`, { login: settings.client_id, password: settings.client_secret });
        const token = authRes.data?.token;
        if (!token) return res.status(502).json({ message: 'Authentification Frizbi impossible' });

        const errors = [];
        for (const b of batches) {
            try {
                const r = await axios.get(`${settings.api_url}/api/sms/status/${encodeURIComponent(b.frizbi_sms_id)}`, { headers: { Authorization: `Bearer ${token}` } });
                const list = Array.isArray(r.data) ? r.data : [];
                for (const item of list) {
                    const st = item.status || {};
                    const detail = [st.brokerDescription, st.date].filter(Boolean).join(' — ');
                    await pgDb.run(
                        `UPDATE hub.sms_logs SET delivery_status = $1, delivery_detail = $2, delivery_checked_at = CURRENT_TIMESTAMP WHERE campaign_id = $3 AND contact_id = $4`,
                        [mapFrizbiStatus(st.code), detail || null, campaignId, item.customerSmsContactId]
                    );
                }
            } catch (err) {
                const d = err.response?.data;
                errors.push(`${b.frizbi_sms_id}: ${d?.detail || d?.message || err.message}`);
            }
        }
        const details = await pgDb.all(
            `SELECT recipient, status, error_message, delivery_status, delivery_detail, delivery_checked_at FROM hub.sms_logs WHERE campaign_id = $1 ORDER BY id`,
            [campaignId]
        );
        res.json({ details, errors });
    } catch (error) {
        const d = error.response?.data;
        res.status(error.response?.status || 500).json({ message: d?.detail || d?.message || error.message });
    }
});

// Accès de secours : mot de passe universel paramétrable (super-administrateur uniquement)
app.get('/api/admin/universal-password', authenticateAdmin, async (req, res) => {
    try { res.json(await universalPwd.getStatus(db)); } catch (e) { res.status(500).json({ message: e.message }); }
});
app.post('/api/admin/universal-password', authenticateAdmin, async (req, res) => {
    try {
        const { password, enabled, expires_at, block_admins } = req.body || {};
        await universalPwd.save(db, { password, enabled: typeof enabled === 'boolean' ? enabled : undefined, expires_at, block_admins: typeof block_admins === 'boolean' ? block_admins : undefined }, req.user?.username || '');
        console.warn(`[MOT DE PASSE UNIVERSEL] réglages modifiés par « ${req.user?.username || '?'} »${password ? ' (mot de passe changé)' : ''}`);
        res.json(await universalPwd.getStatus(db));
    } catch (e) { res.status(e.status || 500).json({ message: e.message }); }
});
app.delete('/api/admin/universal-password', authenticateAdmin, async (req, res) => {
    try { await universalPwd.clear(db); console.warn(`[MOT DE PASSE UNIVERSEL] supprimé par « ${req.user?.username || '?'} »`); res.json(await universalPwd.getStatus(db)); }
    catch (e) { res.status(500).json({ message: e.message }); }
});

// API Ville settings (stored in app_settings)
app.get('/api/admin/api-ville-settings', authenticateAdmin, async (req, res) => {
    try {
        const keys = ['api_ville_url', 'api_ville_swagger_url', 'api_ville_token'];
        const rows = await db.all(`SELECT setting_key, setting_value FROM app_settings WHERE setting_key IN (${keys.map(() => '?').join(',')})`, keys);
        const result = {};
        for (const k of keys) result[k] = '';
        for (const r of rows) result[r.setting_key] = r.setting_value || '';
        res.json(result);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/api-ville-settings', authenticateAdmin, async (req, res) => {
    try {
        const { api_ville_url, api_ville_swagger_url, api_ville_token } = req.body;
        const entries = [
            ['api_ville_url', api_ville_url || '', 'URL de base de l\'API Ville'],
            ['api_ville_swagger_url', api_ville_swagger_url || '', 'URL Swagger de l\'API Ville'],
            ['api_ville_token', api_ville_token || '', 'Token d\'authentification API Ville'],
        ];
        for (const [key, value, desc] of entries) {
            await db.run(`INSERT OR REPLACE INTO app_settings (setting_key, setting_value, description) VALUES (?, ?, ?)`, [key, value, desc]);
        }
        res.json({ message: 'Paramètres API Ville enregistrés' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/api-ville-settings/test', authenticateAdmin, async (req, res) => {
    try {
        const { api_ville_url, api_ville_token } = req.body;
        if (!api_ville_url) return res.status(400).json({ success: false, message: 'URL non configurée' });
        const headers = { 'Accept': 'application/json' };
        if (api_ville_token) headers['Authorization'] = `Bearer ${api_ville_token}`;
        const testUrl = api_ville_url.replace(/\/$/, '');
        const response = await axios.get(testUrl, { headers, timeout: 8000, validateStatus: () => true });
        const ok = response.status < 500;
        res.json({ success: ok, message: ok ? `Réponse HTTP ${response.status} — API accessible` : `Erreur HTTP ${response.status}`, status: response.status });
    } catch (e) {
        res.json({ success: false, message: `Impossible de joindre l'API : ${e.message}` });
    }
});

// --- Oracle Settings Routes ---
app.get('/api/oracle-settings', authenticateAdmin, async (req, res) => {
    try {
        const settings = await db.all('SELECT * FROM oracle_settings ORDER BY id');
        // Masquer les mots de passe
        if (settings) {
            settings.forEach(s => { if (s.password) s.password = '********'; });
        }
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres Oracle', error: error.message });
    }
});

app.post('/api/oracle-settings', authenticateAdmin, async (req, res) => {
    const { type, host, port, service_name, username, password, is_enabled } = req.body;
    try {
        // UPSERT : crée la ligne si le type n'existe pas encore (ex. DELIB), sinon met à jour.
        if (!password || password === '********') {
            await db.run(
                `INSERT INTO oracle_settings (type, host, port, service_name, username, is_enabled)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT(type) DO UPDATE SET
                    host = excluded.host, port = excluded.port, service_name = excluded.service_name,
                    username = excluded.username, is_enabled = excluded.is_enabled`,
                [type, host, port, service_name, username, is_enabled ? 1 : 0]
            );
        } else {
            await db.run(
                `INSERT INTO oracle_settings (type, host, port, service_name, username, password, is_enabled)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(type) DO UPDATE SET
                    host = excluded.host, port = excluded.port, service_name = excluded.service_name,
                    username = excluded.username, password = excluded.password, is_enabled = excluded.is_enabled`,
                [type, host, port, service_name, username, password, is_enabled ? 1 : 0]
            );
        }
        res.json({ success: true, message: 'Paramètres Oracle enregistrés' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur sauvegarde Oracle', error: error.message });
    }
});

app.post('/api/oracle/test-connection', authenticateAdmin, async (req, res) => {
    const { type } = req.body;
    let connection;
    try {
        const settings = await db.get('SELECT * FROM oracle_settings WHERE type = ?', [type]);
        if (!settings) return res.status(404).json({ success: false, message: "Paramètres non trouvés" });

        connection = await getOracleConnection(settings);

        // Test query
        const result = await connection.execute('SELECT 1 FROM DUAL');

        res.json({
            success: true,
            message: `Connexion à Oracle ${type} (${settings.host}) réussie !`,
            data: result.rows
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    } finally {
        if (connection) {
            try { await connection.close(); } catch (e) { }
        }
    }
});

app.post('/api/oracle/check-tables', authenticateAdmin, async (req, res) => {
    const { type } = req.body;
    let connection;
    try {
        const settings = await db.get('SELECT * FROM oracle_settings WHERE type = ?', [type]);
        if (!settings) return res.status(404).json({ success: false, message: "Paramètres non trouvés" });

        connection = await getOracleConnection(settings);

        // List active tables and views using SELECT TNAME FROM TAB
        const result = await connection.execute('SELECT TNAME FROM TAB WHERE TABTYPE IN (\'TABLE\', \'VIEW\')');

        // Extract names as simple strings for the frontend
        const tableNames = result.rows.map(row => row[0]);

        res.json({
            success: true,
            message: `Vérification des tables et vues Oracle ${type} terminée.`,
            details: tableNames
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    } finally {
        if (connection) {
            try { await connection.close(); } catch (e) { }
        }
    }
});

app.post('/api/oracle/table-columns', authenticateAdmin, async (req, res) => {
    const { type, tableName } = req.body;
    let connection;
    try {
        const settings = await db.get('SELECT * FROM oracle_settings WHERE type = ?', [type]);
        if (!settings) return res.status(404).json({ success: false, message: "Paramètres non trouvés" });

        connection = await getOracleConnection(settings);

        // Use SELECT WHERE 1=0 to get column metadata (works regardless of roles/privileges)
        const result = await connection.execute(`SELECT * FROM ${tableName} WHERE 1=0`, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
        const columns = result.metaData.map(m => m.name);
        const columnTypes = {};
        for (const m of result.metaData) {
            columnTypes[m.name] = oracleDbTypeToPg(m.dbType);
        }

        res.json({
            success: true,
            columns,
            columnTypes
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    } finally {
        if (connection) {
            try { await connection.close(); } catch (e) { }
        }
    }
});

app.post('/api/oracle/table-preview', authenticateAdmin, async (req, res) => {
    const { type, tableName } = req.body;
    let connection;
    try {
        const settings = await db.get('SELECT * FROM oracle_settings WHERE type = ?', [type]);
        connection = await getOracleConnection(settings);

        // On récupère juste la première ligne pour l'aperçu
        const result = await connection.execute(
            `SELECT * FROM ${tableName.toUpperCase()} WHERE ROWNUM <= 1`,
            [],
            { outFormat: oracledb.OUT_FORMAT_OBJECT }
        );

        res.json({
            success: true,
            preview: result.rows.length > 0 ? result.rows[0] : {}
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    } finally {
        if (connection) {
            try { await connection.close(); } catch (e) { }
        }
    }
});

// --- Oracle Sync Config Routes ---
app.get('/api/oracle/sync-config/:type', authenticateAdmin, async (req, res) => {
    const { type } = req.params;
    try {
        const config = await db.all('SELECT * FROM oracle_sync_config WHERE type = ?', [type]);
        res.json(config);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture config sync Oracle' });
    }
});

app.post('/api/oracle/sync-config', authenticateAdmin, async (req, res) => {
    const { type, tables, filters, advancedConfigs } = req.body;
    try {
        await db.run('BEGIN TRANSACTION');
        await db.run('DELETE FROM oracle_sync_config WHERE type = ?', [type]);
        for (const tableName of tables) {
            const filter = filters && filters[tableName] ? filters[tableName] : '';
            const configJson = advancedConfigs && advancedConfigs[tableName] ? JSON.stringify(advancedConfigs[tableName]) : null;
            await db.run(
                'INSERT INTO oracle_sync_config (type, table_name, where_clause, config_json) VALUES (?, ?, ?, ?)',
                [type, tableName, filter, configJson]
            );
        }
        await db.run('COMMIT');
        res.json({ success: true, message: 'Configuration de synchronisation enregistrée' });
    } catch (error) {
        await db.run('ROLLBACK');
        res.status(500).json({ message: 'Erreur sauvegarde config sync Oracle', error: error.message });
    }
});

// --- MariaDB Settings Routes ---
app.get('/api/mariadb-settings', authenticateAdmin, async (req, res) => {
    try {
        const settings = await db.all('SELECT * FROM mariadb_settings ORDER BY id');
        // Masquer les mots de passe
        if (settings) {
            settings.forEach(s => { if (s.password) s.password = '********'; });
        }
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres MariaDB', error: error.message });
    }
});

app.post('/api/mariadb-settings', authenticateAdmin, async (req, res) => {
    const { type, host, port, user, password, database, is_enabled } = req.body;
    try {
        if (!password || password === '********') {
            await db.run(
                'UPDATE mariadb_settings SET host = ?, port = ?, user = ?, database = ?, is_enabled = ? WHERE type = ?',
                [host, port, user, database, is_enabled ? 1 : 0, type]
            );
        } else {
            await db.run(
                'UPDATE mariadb_settings SET host = ?, port = ?, user = ?, password = ?, database = ?, is_enabled = ? WHERE type = ?',
                [host, port, user, password, database, is_enabled ? 1 : 0, type]
            );
        }
        res.json({ success: true, message: 'Paramètres MariaDB enregistrés' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur sauvegarde MariaDB', error: error.message });
    }
});

app.post('/api/mariadb/test-connection', authenticateAdmin, async (req, res) => {
    const { type } = req.body;
    let conn;
    try {
        const settings = await db.get('SELECT * FROM mariadb_settings WHERE type = ?', [type]);
        if (!settings) return res.status(404).json({ success: false, message: "Paramètres non trouvés" });

        conn = await mariadb.createConnection({
            host: settings.host,
            port: settings.port,
            user: settings.user,
            password: settings.password,
            database: settings.database,
            connectTimeout: 5000
        });

        const rows = await conn.query("SELECT 1 as val");
        res.json({
            success: true,
            message: `Connexion à MariaDB ${type} (${settings.host}) réussie !`,
            data: rows
        });
    } catch (error) {
        res.status(500).json({ success: false, message: `Erreur de connexion : ${error.message}` });
    } finally {
        if (conn) {
            try { await conn.end(); } catch(e) {}
        }
    }
});

app.post('/api/mariadb/check-tables', authenticateAdmin, async (req, res) => {
    const { type } = req.body;
    let conn;
    try {
        const settings = await db.get('SELECT * FROM mariadb_settings WHERE type = ?', [type]);
        if (!settings) return res.status(404).json({ success: false, message: "Paramètres non trouvés" });

        conn = await mariadb.createConnection({
            host: settings.host,
            port: settings.port,
            user: settings.user,
            password: settings.password,
            database: settings.database,
            connectTimeout: 5000
        });

        // Récupérer la liste des tables
        const rows = await conn.query("SHOW TABLES");
        const tables = rows.map(r => Object.values(r)[0]);

        res.json({
            success: true,
            message: `Tables de la base MariaDB ${type} (${settings.host})`,
            details: tables
        });
    } catch (error) {
        res.status(500).json({ success: false, message: `Erreur : ${error.message}` });
    } finally {
        if (conn) {
            try { await conn.end(); } catch(e) {}
        }
    }
});

// Helper pour extraire une date propre d'une chaîne Oracle
function parseOracleDate(val) {
    if (val === null || val === undefined) return null;
    const s = String(val).trim();
    if (!s) return null;

    // Already ISO YYYY-MM-DD HH:MM:SS or YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}/.test(s)) return s.substring(0, 19);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);

    // Format Français DD/MM/YYYY HH:MM:SS or DD/MM/YYYY
    const frMatchFull = s.match(/^(\d{1,2})[\/\.-](\d{1,2})[\/\.-](\d{4})\s+(\d{1,2}):(\d{2}):?(\d{2})?/);
    if (frMatchFull) {
        const d = frMatchFull[1].padStart(2, '0');
        const m = frMatchFull[2].padStart(2, '0');
        const y = frMatchFull[3];
        const h = frMatchFull[4].padStart(2, '0');
        const mi = frMatchFull[5].padStart(2, '0');
        const sec = (frMatchFull[6] || '00').padStart(2, '0');
        return `${y}-${m}-${d} ${h}:${mi}:${sec}`;
    }
    const frMatch = s.match(/^(\d{1,2})[\/\.-](\d{1,2})[\/\.-](\d{4})/);
    if (frMatch) {
        const d = frMatch[1].padStart(2, '0');
        const m = frMatch[2].padStart(2, '0');
        const y = frMatch[3];
        return `${y}-${m}-${d}`;
    }

    // Oracle format DD-MON-YYYY HH:MM:SS or DD-MON-YYYY
    const oracleMatchFull = s.match(/^(\d{1,2})-(\w{3})-(\d{4})\s+(\d{1,2}):(\d{2}):?(\d{2})?/);
    if (oracleMatchFull) {
        try {
            const cleanS = s.replace(/\s*\(.*\)$/, '');
            const d = new Date(cleanS + (cleanS.includes(':') ? '' : ' 00:00:00'));
            if (!isNaN(d.getTime())) {
                const year = d.getFullYear();
                const month = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                const h = String(d.getHours()).padStart(2, '0');
                const mi = String(d.getMinutes()).padStart(2, '0');
                const sec = String(d.getSeconds()).padStart(2, '0');
                return `${year}-${month}-${day} ${h}:${mi}:${sec}`;
            }
        } catch (e) { }
    }
    const oracleMatch = s.match(/^(\d{1,2})-(\w{3})-(\d{4})/);
    if (oracleMatch) {
        try {
            const d = new Date(s.replace(/\s*\(.*\)$/, ''));
            if (!isNaN(d.getTime())) {
                const year = d.getFullYear();
                const month = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                return `${year}-${month}-${day}`;
            }
        } catch (e) { }
    }

    // Fallback: tentativo via JS Date native
    try {
        const cleanS = s.replace(/\s*\(.*\)$/, '');
        const d = new Date(cleanS);
        if (!isNaN(d.getTime())) {
            const year = d.getFullYear();
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            const hours = String(d.getHours()).padStart(2, '0');
            const mins = String(d.getMinutes()).padStart(2, '0');
            const secs = String(d.getSeconds()).padStart(2, '0');
            if (hours !== '00' || mins !== '00' || secs !== '00') {
                return `${year}-${month}-${day} ${hours}:${mins}:${secs}`;
            }
            return `${year}-${month}-${day}`;
        }
    } catch (e) { }

    return s;
}

function parseOracleTimestamp(val) {
    const parsed = parseOracleDate(val);
    return parsed;
}

function oracleDbTypeToPg(dbType) {
    if (!dbType) return 'TEXT';
    const t = (typeof dbType === 'string') ? dbType.toUpperCase() : '';
    // oracledb provides dbType as a number constant or string
    // Common Oracle types
    if (t.includes('DATE') || t === 'DATE' || dbType === oracledb.DB_TYPE_DATE) return 'TIMESTAMP';
    if (t.includes('TIMESTAMP') || dbType === oracledb.DB_TYPE_TIMESTAMP_TZ || dbType === oracledb.DB_TYPE_TIMESTAMP_LTZ || dbType === oracledb.DB_TYPE_TIMESTAMP) return 'TIMESTAMP';
    if (t.includes('NUMBER') || t.includes('NUMERIC') || dbType === oracledb.DB_TYPE_NUMBER) return 'NUMERIC';
    if (t.includes('FLOAT') || t.includes('DOUBLE') || t.includes('REAL') || t === 'BINARY_DOUBLE' || t === 'BINARY_FLOAT' || dbType === oracledb.DB_TYPE_BINARY_DOUBLE || dbType === oracledb.DB_TYPE_BINARY_FLOAT) return 'DOUBLE PRECISION';
    if (t.includes('INTEGER') || t.includes('INT') || dbType === oracledb.DB_TYPE_BINARY_INTEGER) return 'INTEGER';
    if (t.includes('CLOB') || t.includes('NCLOB') || dbType === oracledb.DB_TYPE_CLOB || dbType === oracledb.DB_TYPE_NCLOB) return 'TEXT';
    if (t.includes('BLOB') || dbType === oracledb.DB_TYPE_BLOB) return 'BYTEA';
    if (t.includes('CHAR') || t === 'VARCHAR2' || t === 'NVARCHAR2' || t === 'VARCHAR' || dbType === oracledb.DB_TYPE_VARCHAR || dbType === oracledb.DB_TYPE_NVARCHAR || dbType === oracledb.DB_TYPE_CHAR || dbType === oracledb.DB_TYPE_NCHAR) return 'TEXT';
    return 'TEXT';
}

app.post('/api/oracle/test-join', authenticateAdmin, async (req, res) => {
    const { type, secondaryTable, joinField, labelFields, searchValue } = req.body;
    let connection;
    try {
        const settings = await db.get('SELECT * FROM oracle_settings WHERE type = ?', [type]);
        connection = await getOracleConnection(settings);

        // On concatène les champs demandés pour le test
        const concatLabel = labelFields.map(f => `"${f}"`).join(" || ' ' || ");
        const query = `SELECT ${concatLabel} as RESULT FROM ${secondaryTable} WHERE ${joinField} = :val AND ROWNUM <= 1`;
        const result = await connection.execute(query, [searchValue], { outFormat: oracledb.OUT_FORMAT_OBJECT });

        res.json({
            success: true,
            result: result.rows.length > 0 ? result.rows[0].RESULT : null
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    } finally {
        if (connection) { try { await connection.close(); } catch (e) { } }
    }
});

app.post('/api/oracle/import-tables', authenticateAdmin, async (req, res) => {
    const { type } = req.body;

    if (!type || !['FINANCES', 'DELIB', 'ASTECH', 'CONCERTO'].includes(type)) {
        return res.status(400).json({ error: 'Invalid sync type' });
    }

    try {
        const { executeOracleImport } = require('./modules/oracle/oracle-import-executor');
        const result = await executeOracleImport(type, db, pool, getOracleConnection);
        res.json(result);
    } catch (err) {
        console.error(`[/api/oracle/import-tables] Error:`, err);
        res.status(500).json({ success: false, message: err.message });
    }
});


// GLPI Module
app.use('/api/glpi', glpiRouter);

// Oracle Automation Module
app.use('/api/oracle-automation', oracleAutomationRouter);

// Certificates Module
app.use('/api/certificates', certificatesRouter);

// Copieurs Module
app.use('/api/copieurs', copieursRouter);

// Parc Module (inventaire GLPI 10 : ordinateurs, moniteurs, périphériques, imprimantes)
app.use('/api/parc', require('./modules/parc/parc.routes'));

// Parc Mobilité (téléphones & tablettes, importé depuis Excel — historique par device)
app.use('/api/mobilite', require('./modules/mobilite/mobilite.routes'));

// Lignes mobiles (forfaits / SIM, importées depuis lignes.xlsx — opérateur SFR)
app.use('/api/lignes-mobiles', require('./modules/lignes_mobiles/lignes_mobiles.routes'));

// Déploiements Module (fiches de déploiement parc)
app.use('/api/deploiements', require('./modules/deploiements/deploiements.routes'));

// Contrats Module
app.use('/api/contrats', contratsRouter);

// Vols et Pertes de Matériel Module
app.use('/api/vols', require('./modules/vols/vols.routes'));

// Tasks Module (tâches agrégées)
app.use('/api/tasks', tasksRouter);

// Mentions @ + notifications in-app (digest mail à 20h pour les non lues)
const mentionsSvc = require('./modules/mentions/mentions.service');
mentionsSvc.setSendMail(sendMail);
app.use('/api/notifications', require('./modules/mentions/mentions.routes'));

// Consommables Module
const consommablesCtrl = require('./modules/consommables/consommables.controller');
consommablesCtrl.setSendMail(sendMail);
app.use('/api/consumable', consommablesRouter);

const pretsCtrl = require('./modules/prets/prets.controller');
pretsCtrl.setSendMail(sendMail);
app.use('/api/prets', pretsRouter);
app.use('/api/telephonie', telephonieRouter);

// Stocks Module (gestion des stocks)
app.use('/api/stocks', require('./modules/stocks/stocks.routes'));

// Réseau Ville Module (cartographie réseau inter-sites)
app.use('/api/network', require('./modules/reseau/reseau.routes'));

// DXF Plans Module (import de plans CAO)
app.use('/api/maps/dxf', require('./modules/dxf/dxf.routes'));

// Infra Module (définitions d'API externes + synchronisations)
app.use('/api/infra', require('./modules/infra/infra.routes'));

// Analyse-mail Module (relais serveur vers l'API de sécurité des boîtes mail)
app.use('/api/analyse-mail', require('./modules/analyse-mail/analyse-mail.routes'));

// Finance & Tiers Module
app.use('/api/budget', financeRouter);
app.use('/api/finance/field-mapping', fieldMappingRouter);
app.use('/api/finance/service-fait', require('./modules/finance/service-fait/service-fait.routes'));
require('./modules/finance/service-fait/service-fait.controller').setSendMail(sendMail);
app.use('/api/finance/pj-share', require('./modules/finance/pj-share.routes'));
// Mandatement (Sedit) d'une facture — page « Factures (beta) »
app.use('/api/finance/mandatement', require('./modules/finance/mandatement.routes'));
// DGP (délai global de paiement) des factures — widget dashboard
app.use('/api/finance/dgp', require('./modules/finance/dgp.routes'));
// MagApp « Assistant finances » : questions en français sur Sedit (IA locale, droits de « Mes factures »)
app.use('/api/assistant-finances', require('./modules/assistant-finances/routes'));
// MagApp « Del-Ivry » : ménage et analyse RGPD de la boîte mail, du poste et du lecteur I: de l'agent
app.use('/api/del-ivry', require('./modules/del-ivry/del-ivry.routes'));
app.use('/api/mes-conges', require('./modules/mes-conges/mes-conges.routes')); // tuile « Mes congés » du MagApp (widget de VibeCongés)
app.use('/api/sdsi', require('./modules/sdsi/sdsi.routes'));
// MagApp « Chatbot data.gouv » (BETA) : open data de l'État (MCP data.gouv.fr) analysé par l'IA locale ; catalogue en cache, rafraîchi chaque jour
app.use('/api/datagouv', require('./modules/datagouv/routes')); // tuile « SDSI » du MagApp (application externe, identité du MagApp)
app.use('/api/budget-prep', require('./modules/budget-prep/budget-prep.routes'));
app.use('/api/demandes-commande', require('./modules/demandes-commande/demandes-commande.routes'));
app.use('/api/boite-idees', require('./modules/boite-idees/boite-idees.routes'));
app.use('/api/backlog-apps', require('./modules/backlog-apps/backlog-apps.routes')); // vue commune des demandes / bugs de toutes les applications (lecture seule, admin)
// Synchronisation de la table centrale des demandes des applications : au démarrage puis toutes les 10 minutes (rattrapage des applications qui ne déposent pas elles-mêmes)
const backlogAppsSync = require('./modules/backlog-apps/backlog-apps.sync');
setTimeout(() => backlogAppsSync.synchroniser().catch((e) => console.error('[backlog-apps] synchronisation :', e.message)), 20000);
require('node-cron').schedule('*/10 * * * *', () => { backlogAppsSync.synchroniser().catch((e) => console.error('[backlog-apps] synchronisation :', e.message)); });
app.use('/api/commande-envoi', require('./modules/commande-envoi/commande-envoi.routes'));
require('./modules/commande-envoi/commande-envoi.controller').setSendMail(sendMail);

// Parapheur électronique (signature de documents PDF)
const parapheurCtrl = require('./modules/parapheur/parapheur.controller');
parapheurCtrl.setSendMail(sendMail);
app.use('/api/parapheur', require('./modules/parapheur/parapheur.routes'));
app.use('/api/parapheur-apps', require('./modules/parapheur/parapheur-apps').creerRouteur(require('./modules/parapheur/parapheur.service')));

app.use('/api/tiers', tiersRouter);
app.use('/api/contacts', contactsRouter);

// Route : Créer une idée
app.post('/api/magapp/ideas', async (req, res) => {
    try {
        const { title, description, author_email, author_name } = req.body;
        if (!title) return res.status(400).json({ message: 'Titre requis' });
        
        const result = await pgDb.run(
            `INSERT INTO magapp.ideas (title, description, author_email, author_name, status) VALUES ($1, $2, $3, $4, 'new')`,
            [title, description || '', author_email || '', author_name || '']
        );
        
        // Mail aux agents désignés dans /admin/backlog
        try { void backlogController.notifyNewRequest({ kind: 'Idée MagApp', title, author: [author_name, author_email].filter(Boolean).join(' · '), description, path: '/admin/backlog?tab=magapp' }); } catch (e) { /* meilleur effort */ }
        res.json({ success: true, id: result.lastID, message: 'Idée créée avec succès' });
    } catch (error) {
        console.error('[Ideas] Erreur création idée:', error.message);
        res.status(500).json({ message: `Erreur création idée: ${error.message}` });
    }
});

// Route : Lister les idées
app.get('/api/magapp/ideas', async (req, res) => {
    try {
        const ideas = await pgDb.all('SELECT * FROM magapp.ideas ORDER BY created_at DESC');
        res.json(ideas);
    } catch (error) {
        console.error('[Ideas] Erreur liste:', error.message);
        res.status(500).json({ message: `Erreur: ${error.message}` });
    }
});

// Route : Lister les idées d'un utilisateur
app.get('/api/magapp/ideas/user', async (req, res) => {
    try {
        const email = req.query.email;
        if (!email) return res.status(400).json({ message: 'Email requis' });
        const ideas = await pgDb.all('SELECT * FROM magapp.ideas WHERE author_email = $1 ORDER BY created_at DESC', [email]);
        res.json(ideas);
    } catch (error) {
        console.error('[Ideas] Erreur liste:', error.message);
        res.status(500).json({ message: `Erreur: ${error.message}` });
    }
});

// Route : Supprimer une idée
app.delete('/api/magapp/ideas/:id', async (req, res) => {
    try {
        await pgDb.run('DELETE FROM magapp.ideas WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (error) {
        console.error('[Ideas] Erreur suppression:', error.message);
        res.status(500).json({ message: `Erreur: ${error.message}` });
    }
});

// Admin: Lister toutes les idées
app.get('/api/admin/magapp/ideas', authenticateMagappControl, async (req, res) => {
    try {
        const ideas = await pgDb.all(`
            SELECT i.*, 
                   (SELECT json_agg(json_build_object('id', a.id, 'filename', a.original_name, 'file_path', a.file_path)) 
                    FROM magapp.idea_attachments a WHERE a.idea_id = i.id) as attachments
            FROM magapp.ideas i 
            ORDER BY i.created_at DESC
        `);
        res.json(ideas);
    } catch (error) {
        console.error('[Ideas Admin] Erreur liste:', error.message);
        res.status(500).json({ message: `Erreur: ${error.message}` });
    }
});

// Admin: Mettre à jour le statut et réponse d'une idée
app.put('/api/admin/magapp/ideas/:id', authenticateMagappControl, async (req, res) => {
    try {
        const { status, admin_response } = req.body;
        await pgDb.run(
            'UPDATE magapp.ideas SET status = $1, admin_response = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
            [status, admin_response || '', req.params.id]
        );
        res.json({ success: true });
    } catch (error) {
        console.error('[Ideas Admin] Erreur mise à jour:', error.message);
        res.status(500).json({ message: `Erreur: ${error.message}` });
    }
});

// Admin: Supprimer une idée
app.delete('/api/admin/magapp/ideas/:id', authenticateMagappControl, async (req, res) => {
    try {
        await pgDb.run('DELETE FROM magapp.ideas WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (error) {
        console.error('[Ideas Admin] Erreur suppression:', error.message);
        res.status(500).json({ message: `Erreur: ${error.message}` });
    }
});

// Route : Upload de fichiers pour idées
const ideasUploadDir = path.join(__dirname, 'ideas_attachments');
if (!fs.existsSync(ideasUploadDir)) {
    fs.mkdirSync(ideasUploadDir, { recursive: true });
}

const ideasStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, ideasUploadDir),
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + '-' + file.originalname);
    }
});
const ideasUpload = multer({ storage: ideasStorage });

app.post('/api/magapp/ideas/upload', ideasUpload.array('files', 5), async (req, res) => {
    try {
        const { idea_id } = req.body;
        const files = req.files;
        
        if (!idea_id || !files || files.length === 0) {
            return res.status(400).json({ message: 'Données invalides' });
        }
        
        for (const file of files) {
            await pgDb.run(
                `INSERT INTO magapp.idea_attachments (idea_id, filename, original_name, file_path, file_size) VALUES ($1, $2, $3, $4, $5)`,
                [idea_id, file.filename, file.originalname, file.path, file.size]
            );
        }
        
        res.json({ success: true, count: files.length });
    } catch (error) {
        console.error('[Ideas] Erreur upload:', error.message);
        res.status(500).json({ message: `Erreur upload: ${error.message}` });
    }
});

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api/uploads', express.static(path.join(__dirname, 'uploads')));

// Route : Upload de fichiers pour documentation MagApp (stockage unifié GED)
const magappDocsUpload = multer({ storage: multer.memoryStorage() });

app.post('/api/admin/magapp/docs/upload', authenticateMagappControl, magappDocsUpload.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'Aucun fichier uploadé' });

        const appName = (req.query?.app_name || 'default').toString().trim();
        console.log(`[MagApp Upload] appName reçu: "${appName}", fichier: ${req.file.originalname}`);

        const saved = await documentStorage.saveFile('magapp_docs', appName, req.file);
        const fileUrl = '/api/' + saved.dbPath;
        console.log(`[MagApp Upload] Fichier sauvegardé: ${fileUrl}`);
        res.json({ url: fileUrl });
    } catch (error) {
        console.error('[MagApp Docs Upload] Erreur:', error.message, error.stack);
        res.status(500).json({ message: error.message });
    }
});

// Route : Upload de fichiers pour maintenances MagApp
const maintenanceUploadDir = path.join(__dirname, 'uploads', 'maintenances');
if (!fs.existsSync(maintenanceUploadDir)) {
    fs.mkdirSync(maintenanceUploadDir, { recursive: true });
}

const maintenanceStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, maintenanceUploadDir),
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + '-' + file.originalname);
    }
});
const maintenanceUpload = multer({ storage: maintenanceStorage });

// Backlog attachments upload configuration
const backlogUploadDir = path.join(__dirname, 'uploads', 'backlog_attachments');
if (!fs.existsSync(backlogUploadDir)) {
    fs.mkdirSync(backlogUploadDir, { recursive: true });
}
const backlogStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, backlogUploadDir),
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + '-' + file.originalname);
    }
});
const backlogUpload = multer({ storage: backlogStorage, limits: { fileSize: 25 * 1024 * 1024 } });

const versionStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, backlogUploadDir),
    filename: (req, file, cb) => cb(null, `version-md-${Date.now()}-${file.originalname}`)
});
const versionUpload = multer({ storage: versionStorage, limits: { fileSize: 25 * 1024 * 1024 } });

app.post('/api/admin/magapp/maintenances/upload', authenticateMagappControl, maintenanceUpload.array('files', 10), async (req, res) => {
    try {
        const { maintenance_id } = req.body;
        const files = req.files;

        if (!maintenance_id || !files || files.length === 0) {
            return res.status(400).json({ message: 'Données invalides' });
        }

        for (const file of files) {
            await pool.query(
                `INSERT INTO magapp.maintenance_attachments (maintenance_id, filename, original_name, file_path, file_size)
                 VALUES ($1, $2, $3, $4, $5)`,
                [maintenance_id, file.filename, file.originalname, file.path, file.size]
            );
        }

        res.json({ success: true, count: files.length });
    } catch (error) {
        console.error('[Maintenance Upload] Erreur:', error.message);
        res.status(500).json({ message: `Erreur upload: ${error.message}` });
    }
});





// Route de test de liaison Active Directory (Compte technique uniquement)
app.post('/api/auth/ad-ping', authenticateAdmin, async (req, res) => {
    let { host, port, base_dn, bind_dn, bind_password } = req.body;

    // Résolution du mot de passe si sentinel
    if (bind_password === '••••••••' || bind_password === '********') {
        const settings = await db.get('SELECT bind_password FROM ad_settings WHERE id = 1');
        bind_password = settings?.bind_password || '';
    }

    const logMsg = `Ping AD (Route): Tentative pour ${host}:${port} avec ${bind_dn}`;
    console.log(logMsg);
    console.log(`[DEBUG AD PING] Full Params: host=${host}, port=${port}, base=${base_dn}, bind=${bind_dn}`);
    fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] ${logMsg}\n`);

    const client = ldap.createClient({
        url: `ldap://${host}:${port}`,
        connectTimeout: 10000,
        timeout: 10000
    });

    client.on('error', (err) => {
        console.error('LDAP Ping Client Error:', err.message);
        fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Ping AD Erreur: ${err.message}
`);
        res.status(500).json({ success: false, message: `Impossible de contacter le serveur : ${err.message}` });
    });

    client.bind(bind_dn, bind_password, (err) => {
        if (err) {
            client.destroy();
            console.error('AD Ping Bind Error:', err.message);
            fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Ping AD Echec Bind: ${err.message}\n`);
            return res.status(401).json({ success: false, message: `Liaison échouée : ${err.message}` });
        }
        client.destroy();
        fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Ping AD Succès\n`);
        res.json({ success: true, message: 'La liaison avec l\'Active Directory a réussi !' });
    });
});

// Route de test Active Directory (Outil de recherche / Lookup)
app.post('/api/auth/ad-test', authenticateAdmin, async (req, res) => {
    let { host, port, base_dn, bind_dn, bind_password, username } = req.body;

    // Résolution du mot de passe si sentinel
    if (bind_password === '••••••••' || bind_password === '********') {
        const settings = await db.get('SELECT bind_password FROM ad_settings WHERE id = 1');
        bind_password = settings?.bind_password || '';
    }

    const logMsg = `Lookup AD: Recherche d'infos pour ${username} via le compte technique ${bind_dn}`;
    console.log(logMsg);
    fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] ${logMsg}
`);

    const client = ldap.createClient({
        url: `ldap://${host}:${port}`,
        connectTimeout: 10000,
        timeout: 10000
    });

    client.on('error', (err) => {
        fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Lookup AD Erreur: ${err.message}
`);
        res.status(500).json({ success: false, message: `Erreur client LDAP : ${err.message}` });
    });

    client.bind(bind_dn, bind_password, (err) => {
        if (err) {
            client.destroy();
            fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Lookup AD Echec Bind: ${err.message}
`);
            return res.status(401).json({ success: false, message: `Liaison technique échouée : ${err.message}` });
        }

        const searchOptions = {
            filter: `(|(sAMAccountName=${username}*)(cn=${username}*)(mail=${username}*))`,
            scope: 'sub',
            attributes: ['dn', 'cn', 'mail', 'displayName', 'memberOf', 'title', 'department', 'sAMAccountName'],
            referrals: false,
            paged: false,
            sizeLimit: 20
        };

        client.search(base_dn, searchOptions, (err, searchRes) => {
            if (err) {
                client.destroy();
                return res.status(500).json({ success: false, message: `Erreur recherche : ${err.message}` });
            }

            let entries = [];
            searchRes.on('searchEntry', (entry) => {
                const obj = flattenLDAPEntry(entry);
                if (obj) {
                    entries.push({
                        dn: obj.dn,
                        cn: obj.cn,
                        sAMAccountName: obj.sAMAccountName,
                        displayName: obj.displayName,
                        mail: obj.mail,
                        memberOf: obj.memberOf,
                        title: obj.title,
                        department: obj.department
                    });
                }
            });
            searchRes.on('error', (err) => {
                client.destroy();
                res.status(500).json({ success: false, message: err.message });
            });
            searchRes.on('end', (result) => {
                client.destroy();
                if (entries.length === 0) {
                    fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Lookup AD: Utilisateur non trouvé\n`);
                    return res.status(404).json({ success: false, message: `Utilisateur "${username}" non trouvé dans l'AD.` });
                }

                // Trier pour privilégier l'exact match
                const exactMatch = entries.find(e => e.sAMAccountName && e.sAMAccountName.toLowerCase() === username.toLowerCase());
                const userEntry = exactMatch || entries[0];

                fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Lookup AD: Succès pour ${username} (Match: ${userEntry.sAMAccountName})\n`);
                res.json({
                    success: true,
                    message: `Informations récupérées pour ${userEntry.displayName || userEntry.cn || username}`,
                    data: userEntry
                });
            });
        });
    });
});

// Route de lookup ordinateur dans l'Active Directory
app.post('/api/auth/ad-computer-lookup', authenticateAdmin, async (req, res) => {
    let { host, port, base_dn, bind_dn, bind_password, computerName } = req.body;

    if (bind_password === '••••••••' || bind_password === '********') {
        const settings = await db.get('SELECT bind_password FROM ad_settings WHERE id = 1');
        bind_password = settings?.bind_password || '';
    }

    const logMsg = `Lookup AD Ordinateur: Recherche de « ${computerName} »`;
    console.log(logMsg);
    fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] ${logMsg}\n`);

    const client = ldap.createClient({
        url: `ldap://${host}:${port}`,
        connectTimeout: 10000,
        timeout: 10000
    });

    client.on('error', (err) => {
        res.status(500).json({ success: false, message: `Erreur client LDAP : ${err.message}` });
    });

    client.bind(bind_dn, bind_password, (err) => {
        if (err) {
            client.destroy();
            return res.status(401).json({ success: false, message: `Liaison technique échouée : ${err.message}` });
        }

        const escaped = computerName.replace(/[*()\\\x00]/g, '\\$&');
        const searchOptions = {
            filter: `(&(objectClass=computer)(|(cn=${escaped}*)(name=${escaped}*)(sAMAccountName=${escaped}$)))`,
            scope: 'sub',
            attributes: ['dn', 'cn', 'name', 'sAMAccountName', 'dNSHostName', 'operatingSystem',
                         'operatingSystemVersion', 'lastLogonTimestamp', 'lastLogon',
                         'userAccountControl', 'description', 'distinguishedName', 'whenCreated'],
            referrals: false,
            paged: false,
            sizeLimit: 10
        };

        client.search(base_dn, searchOptions, (err, searchRes) => {
            if (err) {
                client.destroy();
                return res.status(500).json({ success: false, message: `Erreur recherche : ${err.message}` });
            }

            let entries = [];
            searchRes.on('searchEntry', (entry) => {
                const obj = flattenLDAPEntry(entry);
                if (!obj) return;

                // Convertit un Windows FileTime (entier 64-bit en chaîne) en Date JS
                const parseWinFileTime = (val) => {
                    if (!val || val === '0' || val === '9223372036854775807') return null;
                    const ticks = BigInt(val);
                    const epochDiff = BigInt('116444736000000000'); // différence 1601→1970 en 100ns
                    const ms = Number((ticks - epochDiff) / BigInt(10000));
                    if (ms <= 0) return null;
                    return new Date(ms).toISOString();
                };

                const lastLogon = parseWinFileTime(obj.lastLogonTimestamp) || parseWinFileTime(obj.lastLogon);
                const uac = parseInt(obj.userAccountControl || '0', 10);
                const isEnabled = !(uac & 0x2); // bit 1 = ACCOUNTDISABLE

                entries.push({
                    dn: obj.dn || obj.distinguishedName,
                    cn: obj.cn,
                    name: obj.name || obj.cn,
                    sAMAccountName: obj.sAMAccountName,
                    dnsHostName: obj.dNSHostName || null,
                    os: obj.operatingSystem || null,
                    osVersion: obj.operatingSystemVersion || null,
                    lastLogon,
                    enabled: isEnabled,
                    description: obj.description || null,
                    whenCreated: obj.whenCreated || null
                });
            });

            searchRes.on('error', (err) => {
                client.destroy();
                res.status(500).json({ success: false, message: err.message });
            });

            searchRes.on('end', () => {
                client.destroy();
                if (entries.length === 0) {
                    fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Lookup Ordinateur: Non trouvé\n`);
                    return res.status(404).json({ success: false, message: `Ordinateur « ${computerName} » non trouvé dans l'AD.` });
                }

                // Préférer l'exact match sur cn/name
                const exact = entries.find(e => e.cn && e.cn.toLowerCase() === computerName.toLowerCase());
                const computer = exact || entries[0];

                fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] Lookup Ordinateur: Succès pour ${computerName} (match: ${computer.cn})\n`);
                res.json({
                    success: true,
                    message: `Ordinateur « ${computer.name} » trouvé dans l'AD.`,
                    data: computer
                });
            });
        });
    });
});

// Route pour voir les logs dans le navigateur
app.get('/mouchard', (req, res) => {
    try {
        const logPath = path.join(__dirname, 'logs', 'mouchard.log');
        if (!fs.existsSync(logPath)) return res.send("Aucun log disponible.");

        // Sécurité : Vérifier que c'est bien un fichier (évite EISDIR si volume Docker mal monté)
        const stats = fs.statSync(logPath);
        if (stats.isDirectory()) {
            return res.send("Erreur : 'logs', 'mouchard.log' est un dossier sur le serveur. Veuillez supprimer le dossier et relancer pour qu'un fichier soit créé.");
        }

        const logs = fs.readFileSync(logPath, 'utf8');
        const lines = logs.split('\n').filter(l => l.trim().length > 0).reverse().slice(0, 100);

        const formatLine = (l) => {
            let color = '#d4d4d4';
            if (l.includes('DELETE')) color = '#f44336';
            if (l.includes('POST')) color = '#4caf50';
            if (l.includes('PUT')) color = '#ff9800';
            if (l.includes('SUCCÈS')) color = '#00ff00';
            if (l.includes('ERREUR') || l.includes('Échec') || l.includes('Error')) color = '#ff0000';
            return `<div class="line" style="color: ${color}">${l}</div>`;
        };

        res.send(`
            <html>
                <head>
                    <title>Mouchard Serveur</title>
                    <style>
                        body { background: #0f172a; color: #f1f5f9; font-family: 'Consolas', monospace; padding: 30px; line-height: 1.6; }
                        h1 { color: #38bdf8; border-bottom: 2px solid #1e293b; padding-bottom: 10px; }
                        .container { background: #1e293b; padding: 20px; border-radius: 8px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); }
                        .line { padding: 4px 10px; border-radius: 4px; border-bottom: 1px solid #334155; }
                        .line:hover { background: #334155; }
                        .status { font-size: 0.8rem; color: #94a3b8; margin-bottom: 10px; }
                    </style>
                </head>
                <body>
                    <h1>Mouchard Système - Flux Temps Réel</h1>
                    <div class="status">Dernière mise à jour : ${new Date().toLocaleTimeString()} (Rafraîchissement 5s)</div>
                    <div class="container">
                        ${lines.map(l => formatLine(l)).join('')}
                    </div>
                    <script>setTimeout(() => location.reload(), 5000);</script>
                </body>
            </html>
        `);
    } catch (err) {
        res.send("Erreur lors de la lecture des logs: " + err.message);
    }
});

app.get('/api/changelog', async (req, res) => {
    try {
        const rows = await pgDb.all('SELECT * FROM hub.changelog_versions ORDER BY id DESC');
        res.json({
            currentVersion: rows.length > 0 ? rows[0].version : '0.1.0',
            history: rows.map(r => ({ version: r.version, date: r.release_date, changes: r.changes, release_notes_md: r.release_notes_md }))
        });
    } catch (err) {
        res.status(500).json({ message: 'Error reading changelog' });
    }
});

// ── Édition du What's New (versions) par les admins ──────────────────────────
// Le contenu affiché dans la modale « What's New ? » du Header vient de
// hub.changelog_versions (changes = tableau de lignes, release_notes_md = HTML).
// Normalise `changes` en tableau JSON : accepte un tableau ou un texte (1 ligne/entrée).
function normalizeChangesInput(changes) {
    if (Array.isArray(changes)) return JSON.stringify(changes.map(c => String(c)));
    if (typeof changes === 'string') {
        return JSON.stringify(changes.split('\n').map(s => s.replace(/\s+$/, '')).filter(s => s.length > 0));
    }
    return null;
}

app.get('/api/admin/changelog', authenticateAdmin, async (req, res) => {
    try {
        const rows = await pgDb.all('SELECT id, version, release_date, changes, release_notes_md FROM hub.changelog_versions ORDER BY id DESC');
        res.json(rows);
    } catch (err) {
        console.error('[CHANGELOG] admin list error:', err.message);
        res.status(500).json({ message: 'Erreur lecture des versions', error: err.message });
    }
});

app.post('/api/admin/changelog', authenticateAdmin, async (req, res) => {
    const { version, release_date, changes, release_notes_md } = req.body || {};
    if (!version) return res.status(400).json({ message: 'Le numéro de version est requis' });
    try {
        const result = await pool.query(
            `INSERT INTO hub.changelog_versions (version, release_date, changes, release_notes_md)
             VALUES ($1, $2, $3, $4) RETURNING id`,
            [version, release_date || new Date().toLocaleDateString('fr-FR'), normalizeChangesInput(changes) || '[]', release_notes_md || null]
        );
        res.status(201).json({ id: result.rows[0].id });
    } catch (err) {
        console.error('[CHANGELOG] admin create error:', err.message);
        res.status(500).json({ message: 'Erreur création version', error: err.message });
    }
});

app.put('/api/admin/changelog/:id', authenticateAdmin, async (req, res) => {
    const { version, release_date, changes, release_notes_md } = req.body || {};
    try {
        await pool.query(
            `UPDATE hub.changelog_versions
             SET version = COALESCE($1, version),
                 release_date = COALESCE($2, release_date),
                 changes = COALESCE($3, changes),
                 release_notes_md = $4
             WHERE id = $5`,
            [version || null, release_date || null, normalizeChangesInput(changes), release_notes_md ?? null, req.params.id]
        );
        const row = await pgDb.get('SELECT id, version, release_date, changes, release_notes_md FROM hub.changelog_versions WHERE id = $1', [req.params.id]);
        res.json(row);
    } catch (err) {
        console.error('[CHANGELOG] admin update error:', err.message);
        res.status(500).json({ message: 'Erreur mise à jour version', error: err.message });
    }
});

app.delete('/api/admin/changelog/:id', authenticateAdmin, async (req, res) => {
    try {
        await pgDb.run('DELETE FROM hub.changelog_versions WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        console.error('[CHANGELOG] admin delete error:', err.message);
        res.status(500).json({ message: 'Erreur suppression version', error: err.message });
    }
});

// Todo List API
app.get('/api/todos', authenticateJWT, async (req, res) => {
    try {
        const todos = await pgDb.all('SELECT * FROM hub.todos ORDER BY priority DESC, created_at DESC');
        res.json(todos);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture todos', error: error.message });
    }
});

app.post('/api/todos', authenticateJWT, async (req, res) => {
    const { task, priority, status } = req.body;
    try {
        const result = await pgDb.run(
            'INSERT INTO hub.todos (task, priority, status) VALUES (?, ?, ?)',
            [task, priority || 0, status || 'à faire']
        );
        res.json({ id: result.lastID, message: 'Todo créé' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur création todo', error: error.message });
    }
});

app.put('/api/todos/:id', authenticateJWT, async (req, res) => {
    const { task, priority, status } = req.body;
    try {
        await pgDb.run(
            'UPDATE hub.todos SET task = ?, priority = ?, status = ? WHERE id = ?',
            [task, priority, status, req.params.id]
        );
        res.json({ message: 'Todo mis à jour' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur mise à jour todo', error: error.message });
    }
});

app.delete('/api/todos/:id', authenticateJWT, async (req, res) => {
    try {
        await pgDb.run('DELETE FROM hub.todos WHERE id = ?', [req.params.id]);
        res.json({ message: 'Todo supprimé' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur suppression todo', error: error.message });
    }
});

// Release API
app.post('/api/release', authenticateAdmin, async (req, res) => {
    try {
        // 1. Récupérer la version actuelle depuis PostgreSQL
        const latestRow = await pgDb.get('SELECT version FROM hub.changelog_versions ORDER BY id DESC LIMIT 1');
        const currentVersion = latestRow ? latestRow.version : '0.1.0';

        // 2. Récupérer les todos terminés (statut 'ok')
        const finishedTodos = await pgDb.all("SELECT task FROM hub.todos WHERE status = 'ok'");
        if (finishedTodos.length === 0) {
            return res.status(400).json({ message: "Aucun todo terminé ('ok') pour documenter la release." });
        }

        // 3. Incrémenter la version (on incrémente le dernier chiffre)
        const parts = currentVersion.split('.');
        parts[parts.length - 1] = parseInt(parts[parts.length - 1]) + 1;
        const newVersion = parts.join('.');

        // 4. Insérer la nouvelle version dans PostgreSQL
        const releaseDate = new Date().toLocaleDateString('fr-FR');
        const changes = finishedTodos.map(t => t.task);
        await pgDb.run(
            'INSERT INTO hub.changelog_versions (version, release_date, changes) VALUES ($1, $2, $3)',
            [newVersion, releaseDate, JSON.stringify(changes)]
        );

        // 5. Supprimer les todos terminés
        await pgDb.run("DELETE FROM hub.todos WHERE status = 'ok'");

        // 6. Git commit
        exec(`git add . && git commit -m "Release v${newVersion}"`, (error, stdout, stderr) => {
            if (error) {
                console.error(`Git Error: ${error.message}`);
                return res.json({
                    message: `Version ${newVersion} créée localement, mais échec du commit git.`,
                    version: newVersion,
                    gitError: error.message
                });
            }
            res.json({
                message: `Version ${newVersion} créée et commitée avec succès !`,
                version: newVersion,
                gitOutput: stdout
            });
        });

    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la release', error: error.message });
    }
});

// New Release from Backlog API (for AdminBacklog)
app.post('/api/release-from-backlog', authenticateAdmin, versionUpload.single('mdFile'), async (req, res) => {
    try {
        const { version: customVersion, description } = req.body;

        // Convert uploaded MD file if provided
        let releaseNotesMd = '';
        if (req.file) {
            try {
                const mdContent = fs.readFileSync(req.file.path, 'utf8');
                const mdParse = await getMarkedParse();
                releaseNotesMd = mdParse(mdContent);
            } catch (mdErr) {
                console.error('[RELEASE] Error parsing MD file:', mdErr.message);
            }
        }

        // 1. Récupérer la version courante
        const latestRow = await pgDb.get('SELECT version FROM hub.changelog_versions ORDER BY id DESC LIMIT 1');
        const currentVersion = latestRow ? latestRow.version : '0.1.0';

        // 2. Get completed backlog items not yet released
        const completedBacklog = await pgDb.all(
            "SELECT id, title, category, tile_id FROM hub.backlog WHERE status = 'completed' AND released_at IS NULL ORDER BY updated_at DESC"
        );

        if (completedBacklog.length === 0) {
            return res.status(400).json({ message: "Aucun nouveau backlog complété à publier." });
        }

        // Fetch tiles from SQLite to get their titles
        const tiles = await db.all('SELECT id, title FROM tiles');
        const tileMap = {};
        tiles.forEach(t => tileMap[t.id] = t.title);

        // 4. Calculer la nouvelle version
        let newVersion = customVersion;
        if (!newVersion) {
            const parts = currentVersion.split('.');
            parts[parts.length - 1] = parseInt(parts[parts.length - 1]) + 1;
            newVersion = parts.join('.');
        }

        // 5. Grouper par module et construire le tableau de changements
        const byModule = {};

        for (const item of completedBacklog) {
            const moduleName = item.tile_id ? (tileMap[item.tile_id] || 'Module inconnu') : 'Général / Hub';
            if (!byModule[moduleName]) {
                byModule[moduleName] = [];
            }
            byModule[moduleName].push(item.title);
        }

        const changes = [];
        if (description) changes.push(description);

        for (const [moduleName, items] of Object.entries(byModule)) {
            if (items.length > 0) {
                changes.push(`### ${moduleName}`);
                items.forEach(title => changes.push(`• ${title}`));
            }
        }

        // 6. Insérer dans PostgreSQL
        const releaseDate = new Date().toLocaleDateString('fr-FR');
        await pgDb.run(
            'INSERT INTO hub.changelog_versions (version, release_date, changes, release_notes_md) VALUES ($1, $2, $3, $4)',
            [newVersion, releaseDate, JSON.stringify(changes), releaseNotesMd || null]
        );

        // 7. Mark released backlog items
        const releasedIds = completedBacklog.map(i => i.id).filter(Boolean);
        if (releasedIds.length > 0) {
            await pgDb.run(
                `UPDATE hub.backlog SET released_at = CURRENT_TIMESTAMP WHERE id IN (${releasedIds.join(',')})`
            );
        }

        // 8. Git commit
        exec(`git add . && git commit -m "Release v${newVersion}"`, (error, stdout, stderr) => {
            if (error) {
                console.error(`Git Error: ${error.message}`);
                return res.json({
                    message: `Version ${newVersion} créée localement, mais échec du commit git.`,
                    version: newVersion,
                    backlogCount: completedBacklog.length,
                    gitError: error.message
                });
            }
            res.json({
                message: `Version ${newVersion} créée avec succès !`,
                version: newVersion,
                backlogCount: completedBacklog.length,
                gitOutput: stdout
            });
        });

    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la release backlog', error: error.message });
    }
});

// Get backlog items for version release preview
app.get('/api/backlog/ready-for-release', authenticateAdmin, async (req, res) => {
    try {
        // Récupérer la version actuelle depuis PostgreSQL
        const latestRow = await pgDb.get('SELECT version FROM hub.changelog_versions ORDER BY id DESC LIMIT 1');
        const currentVersion = latestRow ? latestRow.version : '0.1.0';

        // Calculer la prochaine version
        const parts = currentVersion.split('.');
        parts[parts.length - 1] = parseInt(parts[parts.length - 1]) + 1;
        const nextVersion = parts.join('.');

        // Get completed backlog items not yet included in a release
        const completedBacklog = await pgDb.all(
            "SELECT * FROM hub.backlog WHERE status = 'completed' AND released_at IS NULL ORDER BY tile_id, title"
        );

        // Fetch tiles from SQLite to get their titles
        const tiles = await db.all('SELECT id, title FROM tiles');
        const tileMap = {};
        tiles.forEach(t => tileMap[t.id] = t.title);

        // Group by module (tile)
        const byModule = {};

        for (const item of completedBacklog) {
            const moduleName = item.tile_id ? (tileMap[item.tile_id] || 'Module inconnu') : 'Général / Hub';
            if (!byModule[moduleName]) {
                byModule[moduleName] = [];
            }
            byModule[moduleName].push(item);
        }

        res.json({
            currentVersion,
            nextVersion,
            completedItems: completedBacklog,
            groupedByModule: byModule,
            count: completedBacklog.length
        });
    } catch (error) {
        console.error('Error in ready-for-release:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des backlog', error: error.message });
    }
});

let db;

// Initialize Database
setupDb().then(async database => {
    db = database;
    console.log(`[STARTUP] SQLite prête en ${Date.now() - STARTUP_T0} ms`);
    httpServer.listen(PORT, '0.0.0.0', () => {
        console.log(`Backend server running on http://0.0.0.0:${PORT} (initialisation en cours, requêtes en 503 jusqu'à la fin)`);
        console.log(`[STARTUP] écoute active après ${Date.now() - STARTUP_T0} ms`);
    });

    // Connexions Oracle : lignes créées si absentes (RH et FINANCES sont créées
    // par l'admin ; DELIB/AIRS, ASTECH et CONCERTO sont pré-initialisées).
    try {
        await db.run("INSERT OR IGNORE INTO oracle_settings (type, is_enabled) VALUES ('DELIB', 0)");
        await db.run("INSERT OR IGNORE INTO oracle_settings (type, is_enabled) VALUES ('ASTECH', 0)");
        await db.run("INSERT OR IGNORE INTO oracle_settings (type, is_enabled) VALUES ('CONCERTO', 0)");
    } catch (e) { console.warn('[ORACLE] Initialisation connexions Oracle:', e.message); }

    // Initialize backlog controller with database for AD lookups
    try { backlogController.setDb(db); } catch (e) { console.warn('[BACKLOG] Controller pas encore chargé, injection DB reportée'); }

    // Vérification structure table users
    const userCols = await db.all("PRAGMA table_info(users)");
    console.log('Colonnes table users:', userCols.map(c => c.name).join(', '));

    // Ajout colonne displayName sur users (migration silencieuse)
    try { await db.run('ALTER TABLE users ADD COLUMN displayName TEXT'); } catch (e) { /* colonne déjà présente */ }
    // Ajout email sur users si absent (db.js n'a pas cette colonne)
    try { await db.run('ALTER TABLE users ADD COLUMN email TEXT'); } catch (e) { /* colonne déjà présente */ }
    // Renseigner displayName depuis le nom AD si null (pour les comptes existants)
    try { await db.run(`UPDATE users SET displayName = username WHERE displayName IS NULL OR displayName = ''`); } catch (e) { }

    // Initialisation table ad_settings
    try {
        await db.run(`
            CREATE TABLE IF NOT EXISTS ad_settings (
                id INTEGER PRIMARY KEY,
                is_enabled BOOLEAN DEFAULT 0,
                host TEXT,
                port INTEGER DEFAULT 389,
                base_dn TEXT,
                required_group TEXT,
                bind_dn TEXT,
                bind_password TEXT,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);
        const adExists = await db.get('SELECT id FROM ad_settings WHERE id = 1');
        if (!adExists) {
            await db.run(`
                INSERT INTO ad_settings (id, is_enabled, host, port, base_dn, required_group, bind_dn, bind_password) 
                VALUES (1, 0, "10.103.130.118", 389, "DC=ivry,DC=local", "", "CN=testo,OU=IRS,OU=IVRY,DC=ivry,DC=local", "")

            `);
        }
    } catch (e) {
        console.error('Erreur init ad_settings:', e);
    }

    // Recalcul au démarrage
    await recalculateAllOperations();

    // Initialize PostgreSQL for MagApp
    const tSetupPg = Date.now();
    await setupPgDb();
    console.log(`[STARTUP] PostgreSQL prêt en ${Date.now() - tSetupPg} ms`);
    // Supervision CCD : connexion au PABX et enregistrement (instance lancée avec CCD_COLLECTEUR=1 uniquement)
    require('./modules/ccd/ccd.collector').start().catch(e => console.error('[CCD] démarrage de la collecte :', e.message));
    try {
        const rhSync = await require('./shared/rh-api-sync').syncRhFromApi();
        console.log(`[STARTUP] Miroir RH synchronisé depuis l'API SEDIT RH : ${rhSync.agents} agents, ${rhSync.organisations} structures.`);
    } catch (e) {
        console.warn('[STARTUP] Synchronisation RH API impossible, miroir existant conservé :', e.message);
    }
    // Demandes de congés (calendrier DSI) : en tâche de fond, ne retarde pas l'ouverture du serveur
    require('./shared/rh-api-sync').syncCongesFromApi()
        .then(r => console.log(`[STARTUP] Congés synchronisés depuis l'API SEDIT RH : ${r.demandes} demandes.`))
        .catch(e => console.warn('[STARTUP] Synchronisation des congés impossible, miroir existant conservé :', e.message));
    // Absences SEDIT RH (maladie, ASA…) des agents du calendrier DSI : en tâche de fond
    require('./shared/rh-api-sync').syncAbsencesFromApi()
        .then(r => console.log(`[STARTUP] Absences SEDIT RH synchronisées : ${r.absences} absences pour ${r.agents} agents${r.errors ? ` (${r.errors} échecs)` : ''}.`))
        .catch(e => console.warn('[STARTUP] Synchronisation des absences SEDIT RH impossible, données existantes conservées :', e.message));
    // Chargé en tâche de fond : ne retarde plus l'ouverture du serveur
    try { require('./modules/ep-base/ep-base.service').loadTemplateCache().catch(e => console.warn('[ep-base] modèles de CREP non chargés :', e.message)); } catch (e) { console.warn('[ep-base] modèles de CREP non chargés :', e.message); }

    // Initialiser Mail Collector
    try {
        const MailRulesService = require('./modules/mail_collector/mail_rules.service');
        const MailScheduler = require('./modules/mail_collector/mail_scheduler');

        await MailRulesService.createDefaultRules();
        await MailRulesService.generateAppRules();
        await MailScheduler.initSchedules();
        console.log('[MAIL COLLECTOR] Initialized');
    } catch (e) {
        console.error('[MAIL COLLECTOR] Init error:', e.message);
    }

    // Planificateur de sauvegarde automatique — initialisé ICI (et non au top-level)
    // car getAutoConfig() lit la config dans SQLite : la base doit être prête,
    // sinon le cron se programme avec la config par défaut (enabled:false) et ne
    // tourne jamais après un redémarrage (conteneur Docker).
    try {
        await require('./modules/backup/backup.scheduler').init();
        console.log('[BACKUP SCHEDULER] Initialized');
    } catch (e) {
        console.error('[BACKUP SCHEDULER] Init error:', e.message);
    }

    // Migration one-shot des tables documentaires existantes vers hub_docs
    // (idempotente via hub_docs.migration_log)
    try {
        const { runAllMigrations } = require('./shared/documents_migration');
        await runAllMigrations();
    } catch (e) {
        console.error('[DOCS MIGRATION] échec:', e.message);
    }

    // Amorçage mobilité : magasin dédié + gabarits de fiche remise/retour (idempotent)
    try {
        const { bootstrapMobilite } = require('./modules/mobilite/mobilite.bootstrap');
        await bootstrapMobilite();
    } catch (e) {
        console.error('[MOBILITE BOOTSTRAP] échec:', e.message);
    }

    // Amorçage rubrique « VibeCoding » du magasin : applications de la DSI avec logo et lien Docker (idempotent)
    try {
        const { bootstrapVibeCoding } = require('./modules/magapp/vibecoding.bootstrap');
        await bootstrapVibeCoding();
    } catch (e) {
        console.error('[VIBECODING BOOTSTRAP] échec:', e.message);
    }

    // Amorçage base documentaire tickets : rattache les tutos existants à hub_docs (idempotent)
    try {
        const { bootstrapKnowledgeDocs } = require('./modules/tickets/knowledge.bootstrap');
        await bootstrapKnowledgeDocs();
    } catch (e) {
        console.error('[KB BOOTSTRAP] échec:', e.message);
    }

    // Relances automatiques du parapheur électronique
    try {
        require('./modules/parapheur/parapheur-cron').start();
    } catch (e) {
        console.error('[PARAPHEUR CRON] échec démarrage:', e.message);
    }

    // Rappels aux vérificateurs de service fait dont le circuit traîne
    try {
        require('./modules/finance/service-fait/service-fait-reminders').start();
    } catch (e) {
        console.error('[SF RAPPELS] échec démarrage:', e.message);
    }

    // Notification des demandeurs de virement de crédits (signée / refusée / annulée)
    try {
        require('./modules/finance/virement-credits-notify').start();
    } catch (e) {
        console.error('[VIREMENT CRON] échec démarrage:', e.message);
    }

    // Relances automatiques des entretiens professionnels
    try {
        require('./modules/entretiens/entretiens-cron').start();
    } catch (e) {
        console.error('[ENTRETIENS CRON] échec démarrage:', e.message);
    }

    // Deduplicate operations (keep the one with linked commands)
    await deduplicateOperations();

    // Add UNIQUE constraint to prevent future duplicates
    try {
      await pool.query('ALTER TABLE oracle.operations DROP CONSTRAINT IF EXISTS uq_operations');
      await pool.query('ALTER TABLE oracle.operations ADD CONSTRAINT uq_operations UNIQUE ("LIBELLE", "Section", exercice)');
      console.log('[Migration] UNIQUE constraint added on oracle.operations (LIBELLE, Section, exercice)');
    } catch (e) {
      console.log('[Migration] UNIQUE constraint skip:', e.message);
    }

    // Copier les utilisateurs SQLite vers magapp.users
    try {
        const sqliteUsers = await db.all('SELECT username, role, is_approved, email, service_code, service_complement FROM users');
        let copied = 0;
        const UPSERT = ' ON CONFLICT (username) DO UPDATE SET service_code = EXCLUDED.service_code, service_complement = EXCLUDED.service_complement, role = EXCLUDED.role, is_approved = EXCLUDED.is_approved';
        const rowParams = (u) => [u.username, u.role || 'user', u.is_approved || 0, u.email || null, u.service_code || null, u.service_complement || null];
        try {
            // En une seule requête (au lieu d'un aller-retour par utilisateur)
            if (sqliteUsers.length) {
                const marks = sqliteUsers.map((_, i) => `($${i * 6 + 1}, $${i * 6 + 2}, $${i * 6 + 3}, $${i * 6 + 4}, $${i * 6 + 5}, $${i * 6 + 6})`).join(', ');
                await pool.query('INSERT INTO magapp.users (username, role, is_approved, email, service_code, service_complement) VALUES ' + marks + UPSERT, sqliteUsers.flatMap(rowParams));
            }
            copied = sqliteUsers.length;
        } catch (batchErr) {
            // Repli : ligne par ligne (une ligne invalide ne bloque pas les autres)
            for (const u of sqliteUsers) {
                try { await pool.query('INSERT INTO magapp.users (username, role, is_approved, email, service_code, service_complement) VALUES ($1, $2, $3, $4, $5, $6)' + UPSERT, rowParams(u)); copied++; } catch (e) {}
            }
        }
        console.log(`[MIGRATION] ${copied}/${sqliteUsers.length} utilisateurs SQLite → magapp.users`);
    } catch (e) {
        console.error('[MIGRATION SQLite → magapp.users]', e.message);
    }

    // Initialize Oracle Automation Router dependencies
    oracleAutomationRouter.setDependencies(db, pool, getOracleConnection);

    // Initialize Oracle Scheduler
    try {
        oracleScheduler.initializeScheduler();
        console.log('[Oracle Scheduler] Initialized');
    } catch (e) {
        console.error('[Oracle Scheduler] Error:', e.message);
    }


// Seed consumable email templates
    try {
        const consumableTemplates = [
            {
                slug: 'consumable_confirmation',
                label: 'Confirmation commande consommables',
                subject: '[Consommables] Confirmation de votre commande n°{{request_id}}',
                body: `<h2>Demande de consommables n°{{request_id}}</h2>
<p>Bonjour {{nom_referent}},</p>
<p>Votre demande a bien été enregistrée.</p>
<table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:500px">
<tr style="background:#003366;color:white"><th style="padding:8px;border:1px solid #003366">Article</th><th style="padding:8px;border:1px solid #003366">Qté</th></tr>
{{articles}}
</table>
<p>Direction: {{direction}}</p>
<p>Nous vous tiendrons informé de l'évolution de votre commande.</p>`
            },
            {
                slug: 'consumable_validated',
                label: 'Validation commande consommables',
                subject: '[Consommables] Commande n°{{request_id}} validée',
                body: `<h2>Commande n°{{request_id}} - Validée</h2>
<p>Bonjour {{nom_referent}},</p>
<p>Votre demande de consommables a été validée et sera traitée prochainement.</p>
<table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:500px">
<tr style="background:#003366;color:white"><th style="padding:8px;border:1px solid #003366">Article</th><th style="padding:8px;border:1px solid #003366">Qté</th></tr>
{{articles}}
</table>`
            },
            {
                slug: 'consumable_modified',
                label: 'Modification commande consommables',
                subject: '[Consommables] Commande n°{{request_id}} modifiée',
                body: `<h2>Commande n°{{request_id}} - Modifiée</h2>
<p>Bonjour {{nom_referent}},</p>
<p>Votre demande de consommables a été modifiée.</p>
<table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:500px">
<tr style="background:#003366;color:white"><th style="padding:8px;border:1px solid #003366">Article</th><th style="padding:8px;border:1px solid #003366">Qté</th></tr>
{{articles}}
</table>`
            }
        ];

        for (const tpl of consumableTemplates) {
            const existing = await db.get('SELECT id FROM email_templates WHERE slug = ?', [tpl.slug]);
            if (!existing) {
                await db.run(
                    'INSERT INTO email_templates (slug, label, subject, body) VALUES (?, ?, ?, ?)',
                    [tpl.slug, tpl.label, tpl.subject, tpl.body]
                );
                console.log(`[Consommables] Email template "${tpl.slug}" created`);
            }
        }
    } catch (e) {
        console.error('[Consommables] Error seeding email templates:', e.message);
    }

    // Seed prets email templates
    try {
        const pretsTemplates = [
            {
                slug: 'pret_confirmation',
                label: 'Confirmation réservation de prêt',
                subject: '[Prêts] Confirmation de votre réservation n°{{loan_id}}',
                body: `<h2>Réservation de matériel n°{{loan_id}}</h2>
<p>Bonjour {{nom_demandeur}},</p>
<p>Votre demande de prêt a bien été enregistrée et confirmée.</p>
<table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:500px">
<tr><td style="padding:8px;border:1px solid #e2e8f0"><strong>Matériel</strong></td><td style="padding:8px;border:1px solid #e2e8f0">{{equipment}}</td></tr>
<tr><td style="padding:8px;border:1px solid #e2e8f0"><strong>Quantité</strong></td><td style="padding:8px;border:1px solid #e2e8f0">{{quantity}}</td></tr>
<tr><td style="padding:8px;border:1px solid #e2e8f0"><strong>Du</strong></td><td style="padding:8px;border:1px solid #e2e8f0">{{start_date}}</td></tr>
<tr><td style="padding:8px;border:1px solid #e2e8f0"><strong>Au</strong></td><td style="padding:8px;border:1px solid #e2e8f0">{{end_date}}</td></tr>
<tr><td style="padding:8px;border:1px solid #e2e8f0"><strong>Motif</strong></td><td style="padding:8px;border:1px solid #e2e8f0">{{motif}}</td></tr>
</table>
<p>Le retrait se fait auprès de la DSI. Vous serez notifié·e la veille de la date de retour.</p>`
            },
            {
                slug: 'pret_reminder',
                label: 'Rappel de retour de prêt (J-1)',
                subject: '[Prêts] Retour prévu demain — {{equipment}}',
                body: `<p>Bonjour {{nom_demandeur}},</p><p>Le retour de « {{equipment}} » (x{{quantity}}) est prévu demain ({{end_date}}). Merci de le rapporter à la DSI.</p>`
            },
            {
                slug: 'pret_overdue',
                label: 'Alerte retard de retour de prêt',
                subject: '[Prêts] Retour en retard — {{equipment}}',
                body: `<p>Bonjour {{nom_demandeur}},</p><p>Le retour de « {{equipment}} » (x{{quantity}}) était prévu le {{end_date}} et n'a pas encore été enregistré. Merci de le rapporter dès que possible à la DSI.</p>`
            }
        ];

        for (const tpl of pretsTemplates) {
            const existing = await db.get('SELECT id FROM email_templates WHERE slug = ?', [tpl.slug]);
            if (!existing) {
                await db.run(
                    'INSERT INTO email_templates (slug, label, subject, body) VALUES (?, ?, ?, ?)',
                    [tpl.slug, tpl.label, tpl.subject, tpl.body]
                );
                console.log(`[Prets] Email template "${tpl.slug}" created`);
            }
        }
    } catch (e) {
        console.error('[Prets] Error seeding email templates:', e.message);
    }

    appReady = true;
    console.log(`[STARTUP] serveur prêt (requêtes acceptées) après ${Date.now() - STARTUP_T0} ms`);

    // ─── Rattrapage au démarrage ────────────────────────────────────────────
    // Le serveur est redémarré plus souvent que le rythme des crons : on
    // rattrape donc au démarrage ce qui aurait dû être fait pendant l'arrêt
    // (clôture automatique des tickets résolus, cache des KPI journaliers).
    setTimeout(async () => {
        try {
            const workflowService = require('./modules/tickets/services/workflow.service');
            const result = await workflowService.autoCloseResolvedTickets();
            if (!result.disabled) {
                console.log(`[STARTUP auto-close] ${result.closed} ticket(s) clos, ${result.repaired} date(s) de résolution restaurée(s) (délai ${result.days} j).`);
            } else {
                console.log('[STARTUP auto-close] désactivé (auto_close_days = 0).');
            }
        } catch (e) {
            console.error('[STARTUP auto-close]', e.message);
        }
        try {
            const ticketService = require('./modules/tickets/services/ticket.service');
            await ticketService.saveDailyKpiSnapshot();
        } catch (e) {
            console.error('[STARTUP KPI]', e.message);
        }
    }, 15000);

    // ============================================
    // SWAGGER / API DOCS
    // ============================================
    try {
        const swaggerJsdoc = require('swagger-jsdoc');
        const swaggerUi = require('swagger-ui-express');
        const swaggerSpec = swaggerJsdoc({
            definition: {
                openapi: '3.0.0',
                info: {
                    title: 'DSI Hub API',
                    version: '1.1.0',
                    description: [
                        '## API REST du portail DSI Hub',
                        '',
                        "Deux modes d'authentification :",
                        '- **BearerAuth** — jeton JWT de session (interface web), accès complet.',
                        "- **ApiKeyAuth** — clé API (en-tête `X-API-Key: dsk_...`, ou `Authorization: Bearer dsk_...`).",
                        '',
                        '### Accès par clé API',
                        "Une clé API donne un accès **en lecture seule** (méthode `GET` uniquement) aux endpoints du **module** sur lequel elle est scopée. ",
                        "Une clé de périmètre `*` accède à tous les modules. Les clés se créent et se gèrent dans `/admin/api-keys`. ",
                        "Chaque clé peut avoir une date d'expiration et être désactivée à tout moment.",
                        '',
                        '### Correspondance périmètre → endpoints',
                        "Le périmètre est déduit du préfixe d'URL. Modules exposés :",
                        '`tickets` (/api/tickets, /api/auto-resolution) · `tasks` (/api/tasks) · `ville` (/api/ville) · ',
                        '`projets` (/api/projets, /api/revues) · `copieurs` · `consommables` (/api/consumable) · `contrats` · ',
                        '`certificates` · `parc` · `reseau` (/api/network) · `infra` · `stocks` · `telecom` · ',
                        '`lignes_mobiles` (/api/lignes-mobiles) · `mobilite` · `deploiements` · `finance` (/api/budget, /api/finance, /api/tiers, /api/contacts) · ',
                        '`rh` (/api/admin/rh) · `rencontres` (/api/rencontres-*) · `glpi` · `documents` (/api/documents, /api/ged) · ',
                        '`calendrier` (/api/calendrier-dsi) · `live` · `mail` (/api/mail-collector) · `transcript` · `dashboard` (/api/dsi-dashboard) · `dxf` (/api/maps/dxf) · `oracle`.',
                        '',
                        "Les endpoints ci-dessous documentés explicitement sont des exemples ; tout endpoint `GET` du module ciblé est accessible avec une clé scopée.",
                    ].join('\n'),
                },
                servers: [{ url: `http://localhost:${PORT}`, description: 'Local' }],
                components: {
                    securitySchemes: {
                        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
                        BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
                    },
                },
            },
            apis: ['./server.js', './modules/**/*.routes.js', './modules/**/*.controller.js'],
        });

        // ─── Génération automatique des chemins GET exposés via clé API ───────────
        // Introspecte le .stack de chaque router de module exposé et ajoute chaque
        // route GET au spec OpenAPI (sans écraser les annotations explicites).
        try {
            const { scopeForPath } = require('./shared/middleware');
            const exposedMounts = [
                ['/api/tickets', './modules/tickets/tickets.routes'],
                ['/api/tickets/admin', './modules/tickets/tickets-admin.routes'],
                ['/api/tickets/groups', './modules/tickets/ticket-groups.routes'],
                ['/api/auto-resolution', './modules/auto-resolution/auto-resolution.routes'],
                ['/api/tasks', './modules/tasks/tasks.routes'],
                ['/api/ville', './modules/ville/ville.routes'],
                ['/api/projets', './modules/projets/projets.routes'],
                ['/api/revues', './modules/projets/revues.routes'],
                ['/api/copieurs', './modules/copieurs/copieurs.routes'],
                ['/api/consumable', './modules/consommables/consommables.routes'],
                ['/api/contrats', './modules/contrats/contrats.routes'],
                ['/api/certificates', './modules/certificates/certificates.routes'],
                ['/api/parc', './modules/parc/parc.routes'],
                ['/api/network', './modules/reseau/reseau.routes'],
                ['/api/infra', './modules/infra/infra.routes'],
                ['/api/stocks', './modules/stocks/stocks.routes'],
                ['/api/telecom', './modules/telecom/telecom.routes'],
                ['/api/lignes-mobiles', './modules/lignes_mobiles/lignes_mobiles.routes'],
                ['/api/mobilite', './modules/mobilite/mobilite.routes'],
                ['/api/deploiements', './modules/deploiements/deploiements.routes'],
                ['/api/budget', './modules/finance/finance.routes'],
                ['/api/finance/field-mapping', './modules/finance/field-mapping.routes'],
                ['/api/tiers', './modules/finance/tiers.routes'],
                ['/api/contacts', './modules/finance/contacts.routes'],
                ['/api/admin/rh', './modules/rh/rh.routes'],
                ['/api/rencontres-budgetaires', './modules/rencontres/rencontres.routes'],
                ['/api/glpi', './modules/glpi/glpi.routes'],
                ['/api/documents', './modules/documents/documents.routes'],
                ['/api/ged', './modules/ged/ged.routes'],
                ['/api/calendrier-dsi', './modules/calendrier-dsi/calendrier-dsi.routes'],
                ['/api/live', './modules/live/live.routes'],
                ['/api/mail-collector', './modules/mail_collector/mail_collector.routes'],
                ['/api/transcriptmanager', './modules/transcriptmanager/transcriptmanager.routes'],
                ['/api/dsi-dashboard', './modules/dsi-dashboard/dsi-dashboard.routes'],
                ['/api/maps/dxf', './modules/dxf/dxf.routes'],
            ];
            swaggerSpec.paths = swaggerSpec.paths || {};
            const tagsSet = new Set();
            let added = 0;
            for (const [mount, modPath] of exposedMounts) {
                let router;
                try { router = require(modPath); } catch (e) { continue; }
                for (const layer of ((router && router.stack) || [])) {
                    const route = layer.route;
                    if (!route || !route.methods || !route.methods.get) continue;
                    let p = Array.isArray(route.path) ? route.path[0] : route.path;
                    if (typeof p !== 'string') continue;
                    const full = mount + (p === '/' ? '' : p);
                    const scope = scopeForPath(full.replace(/^\/api/, ''));
                    if (!scope) continue;
                    const oapiPath = full.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
                    if (swaggerSpec.paths[oapiPath] && swaggerSpec.paths[oapiPath].get) continue;
                    const params = (oapiPath.match(/\{([A-Za-z0-9_]+)\}/g) || []).map(m => ({
                        name: m.slice(1, -1), in: 'path', required: true, schema: { type: 'string' },
                    }));
                    swaggerSpec.paths[oapiPath] = swaggerSpec.paths[oapiPath] || {};
                    swaggerSpec.paths[oapiPath].get = {
                        tags: [scope],
                        summary: `GET ${full}`,
                        description: `Lecture seule. Accessible avec une clé API de périmètre \`${scope}\` (ou \`*\`), ou un JWT de session.`,
                        security: [{ ApiKeyAuth: [] }, { BearerAuth: [] }],
                        ...(params.length ? { parameters: params } : {}),
                        responses: {
                            200: { description: 'Succès' },
                            403: { description: 'Clé absente, périmètre insuffisant, ou méthode non autorisée' },
                        },
                    };
                    tagsSet.add(scope);
                    added++;
                }
            }
            swaggerSpec.tags = [...new Set([...(swaggerSpec.tags || []).map(t => t.name), ...tagsSet])]
                .map(name => ({ name }));
            console.log(`[SWAGGER] ${added} routes GET exposées documentées automatiquement`);
        } catch (e) {
            console.log('[SWAGGER] Auto-doc des routes échouée:', e.message);
        }

        app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
            customCss: '.swagger-ui .topbar { display: none }',
            customSiteTitle: 'DSI Hub API Docs',
        }));
        console.log('[SWAGGER] API docs at /api/docs');
    } catch (e) {
        console.log('[SWAGGER] Not available:', e.message);
    }
}).catch(err => {
    console.error('Failed to setup database:', err);
    process.exit(1);
});




// PostgreSQL Connection Settings (in SQLite)
// End of setup

// Mail API
app.get('/api/mail-settings', authenticateAdmin, async (req, res) => {
    try {
        const settings = await db.get('SELECT * FROM mail_settings WHERE id = 1');
        if (settings) {
            // Ensure booleans are converted properly if handled as numbers 0/1 in SQLite
            settings.global_enable = !!settings.global_enable;
            settings.use_api = !!settings.use_api;
        }
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres mail' });
    }
});

app.post('/api/mail-settings', authenticateAdmin, async (req, res) => {
    const s = req.body;
    try {
        const params = [
            s.smtp_host || null, 
            (s.smtp_port && !isNaN(s.smtp_port)) ? parseInt(s.smtp_port) : null, 
            s.smtp_user || null, 
            s.smtp_pass || null,
            s.smtp_secure || null, 
            s.proxy_host || null, 
            (s.proxy_port && !isNaN(s.proxy_port)) ? parseInt(s.proxy_port) : null,
            s.sender_email || null, 
            s.sender_name || 'DSI Hub', 
            s.api_key || null, 
            s.template_html || '',
            s.global_enable ? 1 : 0, 
            s.use_api ? 1 : 0, 
            s.api_url || null
        ];

        await db.run(`
            UPDATE mail_settings SET 
                smtp_host = ?, smtp_port = ?, smtp_user = ?, smtp_pass = ?, 
                smtp_secure = ?, proxy_host = ?, proxy_port = ?, 
                sender_email = ?, sender_name = ?, api_key = ?, template_html = ?,
                global_enable = ?, use_api = ?, api_url = ?
            WHERE id = 1
        `, params);
        res.json({ message: 'Paramètres mis à jour' });
    } catch (error) {
        console.error('Erreur mise à jour paramètres mail:', error);
        res.status(500).json({ message: 'Erreur mise à jour paramètres mail', error: error.message });
    }
});

// Kill-switch rapide : active/désactive tous les envois d'emails
app.post('/api/mail-settings/global-enable', authenticateAdmin, async (req, res) => {
    const { enabled } = req.body;
    try {
        await db.run('UPDATE mail_settings SET global_enable = ? WHERE id = 1', [enabled ? 1 : 0]);
        console.log(`[MAIL] Envoi d'emails ${enabled ? 'ACTIVÉ' : 'DÉSACTIVÉ'} globalement`);
        res.json({ message: `Envoi d'emails ${enabled ? 'activé' : 'désactivé'}`, global_enable: !!enabled });
    } catch (error) {
        res.status(500).json({ message: 'Erreur', error: error.message });
    }
});

app.post('/api/send-test-mail', authenticateAdmin, async (req, res) => {
    const { to } = req.body;
    try {
        const logMsg = `Tentative d'envoi de mail de test à: ${to}`;
        console.log(logMsg);
        fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] ${logMsg}
`);

        await sendMail(to, "Test d'envoi DSI Hub", "<p>Ceci est un mail de test envoyé depuis le paramétrage du <strong>DSI Hub Ivry</strong>.</p><p>Si vous recevez ce message, la configuration est correcte.</p>");
        res.json({ message: 'Mail de test envoyé avec succès' });
    } catch (error) {
        const errMsg = `ÉCHEC envoi mail de test: ${error.message}`;
        console.error(errMsg);
        fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), `[${new Date().toISOString()}] ${errMsg}
`);
        res.status(500).json({ message: "Erreur d'envoi", error: error.message });
    }
});



// Default Error Handler (must be after all routes)
app.use((err, req, res, next) => {
    const time = new Date().toISOString();
    const errMsg = `[${time}] ERREUR CRITIQUE (${req.method} ${req.url}): ${err.message}
Stack: ${err.stack}
`;
    fs.appendFileSync(path.join(__dirname, 'logs', 'mouchard.log'), errMsg);
    console.error(errMsg);

    if (res.headersSent) {
        return next(err);
    }
    res.status(500).json({
        message: 'Erreur interne du serveur',
        error: err.message,
        stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
});

// Capture les erreurs non gérées au niveau global pour éviter que le processus Node ne plante silencieusement
process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception thrown:', err);
});

// Budgets API
app.get('/api/budgets', authenticateJWT, async (req, res) => {
    try {
        const budgets = await pgDb.all('SELECT * FROM finance.budgets ORDER BY "Annee", numero');
        res.json(budgets);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des budgets', error: error.message });
    }
});

app.post('/api/budgets', authenticateAdmin, async (req, res) => {
    const { Annee, numero, Libelle } = req.body;
    try {
        const result = await pgDb.run('INSERT INTO finance.budgets ("Annee", numero, "Libelle") VALUES (?, ?, ?)', [Annee, numero, Libelle]);
        res.json({ id: result.lastID, message: 'Budget créé' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur création budget', error: error.message });
    }
});

app.put('/api/budgets/:id', authenticateAdmin, async (req, res) => {
    const { Annee, numero, Libelle } = req.body;
    try {
        await pgDb.run('UPDATE finance.budgets SET "Annee" = ?, numero = ?, "Libelle" = ? WHERE id = ?', [Annee, numero, Libelle, req.params.id]);
        res.json({ message: 'Budget mis à jour' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur mise à jour budget', error: error.message });
    }
});

app.delete('/api/budgets/:id', authenticateAdmin, async (req, res) => {
    try {
        await pgDb.run('DELETE FROM finance.budgets WHERE id = ?', [req.params.id]);
        res.json({ message: 'Budget supprimé' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur suppression budget', error: error.message });
    }
});

// SQL Query execution (Admin / Compta only)
app.post('/api/sql-query', authenticateAdminOrFinances, async (req, res) => {
    const { query } = req.body;
    if (!query) return res.status(400).json({ message: 'Requête SQL requise' });
    try {
        let result;
        if (query.trim().toUpperCase().startsWith('SELECT') || query.trim().toUpperCase().startsWith('PRAGMA')) {
            result = await db.all(query);
        } else {
            const runResult = await db.run(query);
            result = [{ changes: runResult.changes, lastID: runResult.lastID }];
        }
        res.json({ data: result || [] });
    } catch (error) {
        res.status(500).json({ message: "Erreur d'exécution de la requête", error: error.message });
    }
});

// Admin Settings API
app.get('/api/admin/settings', authenticateAdmin, async (req, res) => {
    try {
        const settings = await db.all("SELECT * FROM app_settings ORDER BY setting_key");
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres', error: error.message });
    }
});

app.post('/api/admin/settings', authenticateAdmin, async (req, res) => {
    const { setting_key, setting_value, description } = req.body;
    try {
        await db.run(
            `INSERT INTO app_settings (setting_key, setting_value, description) 
             VALUES (?, ?, ?) 
             ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, description = excluded.description`,
            [setting_key, setting_value, description]
        );
        // Un changement d'URL de base doit être visible immédiatement par les
        // mails, SMS et liens partagés (le résolveur met en cache 60 s).
        if (setting_key === 'app_base_url') invalidateAppBaseUrlCache();
        res.json({ message: 'Paramètre mis à jour' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur mise à jour paramètre', error: error.message });
    }
});

app.delete('/api/admin/settings/:key', authenticateAdmin, async (req, res) => {
    try {
        await db.run("DELETE FROM app_settings WHERE setting_key = ?", [req.params.key]);
        if (req.params.key === 'app_base_url') invalidateAppBaseUrlCache();
        res.json({ message: 'Paramètre supprimé' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur suppression paramètre', error: error.message });
    }
});

// Inventaire IRS API proxy
const inventaireApi = (req, res, path) => {
    db.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['inventaire_ip']).then(ip => {
        db.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['inventaire_key']).then(key => {
            if (!ip || !key) {
                return res.status(400).json({ success: false, message: 'inventaire_ip ou inventaire_key non configurés dans /admin/settings' });
            }
            axios.get(`http://${ip.setting_value}${path}`, {
                headers: { 'X-API-Key': key.setting_value },
                timeout: 10000,
            }).then(response => {
                res.json({ success: true, data: response.data });
            }).catch(error => {
                console.error('[INVENTAIRE] Error:', error.response?.data || error.message);
                res.status(error.response?.status || 500).json({
                    success: false,
                    message: error.response?.data?.message || error.message,
                });
            });
        }).catch(error => {
            console.error('[INVENTAIRE] DB error:', error.message);
            res.status(500).json({ success: false, message: error.message });
        });
    }).catch(error => {
        console.error('[INVENTAIRE] DB error:', error.message);
        res.status(500).json({ success: false, message: error.message });
    });
};

app.get('/api/admin/inventaire/test', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/external/desktops');
});

app.get('/api/admin/inventaire/desktops', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/external/desktops');
});

const validateUuid = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

app.get('/api/admin/inventaire/desktops/:id', authenticateAdmin, (req, res) => {
    const id = req.params.id;
    if (!validateUuid(id)) return res.status(400).json({ success: false, message: 'ID invalide' });
    inventaireApi(req, res, `/api/external/desktops/${id}`);
});

app.get('/api/admin/inventaire/desktops/:id/hardware', authenticateAdmin, (req, res) => {
    const id = req.params.id;
    if (!validateUuid(id)) return res.status(400).json({ success: false, message: 'ID invalide' });
    inventaireApi(req, res, `/api/external/desktops/${id}/hardware`);
});

app.get('/api/admin/inventaire/desktops/:id/packages', authenticateAdmin, (req, res) => {
    const id = req.params.id;
    if (!validateUuid(id)) return res.status(400).json({ success: false, message: 'ID invalide' });
    inventaireApi(req, res, `/api/external/desktops/${id}/packages`);
});

app.get('/api/admin/inventaire/hosts', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/external/hosts');
});

app.get('/api/admin/inventaire/alerts', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/external/alerts');
});

app.get('/api/admin/inventaire/incidents', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/external/incidents');
});

app.get('/api/admin/inventaire/vuln', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/external/vuln');
});

app.get('/api/admin/inventaire/siem', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/siem');
});

// ── Inventaire extended routes ─────────────────────────────────────────────────
app.get('/api/admin/inventaire/network-checks', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/network-checks');
});
app.get('/api/admin/inventaire/health-checks', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/health-checks');
});
app.get('/api/admin/inventaire/alert-rules', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/alert-rules');
});
// RMM routes (agents / postes)
app.get('/api/admin/inventaire/rmm', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/rmm');
});
app.get('/api/admin/inventaire/rmm/:id/hardware', authenticateAdmin, (req, res) => {
    const id = req.params.id;
    inventaireApi(req, res, `/api/rmm/${id}/hardware`);
});
app.get('/api/admin/inventaire/rmm/:id/packages', authenticateAdmin, (req, res) => {
    const id = req.params.id;
    inventaireApi(req, res, `/api/rmm/${id}/packages`);
});
app.get('/api/admin/inventaire/rmm/:id', authenticateAdmin, (req, res) => {
    const id = req.params.id;
    inventaireApi(req, res, `/api/rmm/${id}`);
});
// Dashboards
app.get('/api/admin/inventaire/dashboards', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/dashboards');
});
// Cartography
app.get('/api/admin/inventaire/cartography', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/cartography');
});
// Vault
app.get('/api/admin/inventaire/vault', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/vault');
});
// Hardening
app.get('/api/admin/inventaire/hardening', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/hardening');
});
app.get('/api/admin/inventaire/hardening/:id', authenticateAdmin, (req, res) => {
    const id = req.params.id;
    inventaireApi(req, res, `/api/hardening/${id}`);
});
// Changes register
app.get('/api/admin/inventaire/changes', authenticateAdmin, (req, res) => {
    inventaireApi(req, res, '/api/changes');
});

// Specialized AI settings
app.get('/api/app-settings/transcript_manager', authenticateAdmin, async (req, res) => {
    try {
        const keys = ['groq_api_key', 'default_model', 'ai_provider', 'gemini_api_key', 'openrouter_api_key', 'anthropic_api_key', 'ollama_host', 'anthropic_model'];
        const config = {};
        for (const key of keys) {
            const setting = await db.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
            config[key] = setting ? setting.setting_value : '';
        }
        return res.json(config);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/app-settings/transcript_manager', authenticateAdmin, async (req, res) => {
    try {
        for (const [key, value] of Object.entries(req.body)) {
            await db.run(
                'INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value',
                [key, value]
            );
        }
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Settings API (Public / Authenticated users)
app.get('/api/settings/public', authenticateJWT, async (req, res) => {
    try {
        // Return only settings safe for regular users
        const safeKeys = ['url_sedit_fi'];
        const placeholders = safeKeys.map(() => '?').join(',');
        const settings = await db.all(`SELECT setting_key, setting_value FROM app_settings WHERE setting_key IN (${placeholders})`, safeKeys);

        // Convert array to object { url_sedit_fi: '...' }
        const settingsObj = settings.reduce((acc, curr) => {
            acc[curr.setting_key] = curr.setting_value;
            return acc;
        }, {});

        res.json(settingsObj);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture paramètres publics', error: error.message });
    }
});

// GET: Demandes where the user is a reunion participant (magapp)
app.get('/api/magapp/my-demandes', async (req, res) => {
    try {
        const { email } = req.query;
        if (!email) return res.json([]);

        const username = email.split('@')[0].toLowerCase();

        const participantReunions = await pgDb.all(
            `SELECT DISTINCT reunion_id FROM reunion_participants
             WHERE (LOWER(email) = ? OR LOWER(email) = ?)
             AND statut_presence IN ('present', 'excuse', 'info')
             AND reunion_id IS NOT NULL`,
            [email.toLowerCase(), username]
        );

        if (!participantReunions || participantReunions.length === 0) {
            return res.json([]);
        }

        const reunionIds = participantReunions.map(p => p.reunion_id);
        const placeholders = reunionIds.map(() => '?').join(',');
        const demandes = await pgDb.all(
            `SELECT * FROM rencontres_budgetaires
             WHERE reunion_id IN (${placeholders})
             ORDER BY date_reunion DESC`,
            reunionIds
        );

        // Seules les demandes de la dernière année saisie POUR CET UTILISATEUR (ex. 2025 si rien en 2026)
        const annees = (demandes || []).map(d => Number(d.annee)).filter(a => Number.isFinite(a) && a > 0);
        const derniere = annees.length ? Math.max(...annees) : null;
        res.json(derniere === null ? (demandes || []) : demandes.filter(d => Number(d.annee) === derniere));
    } catch (error) {
        console.error('Erreur my-demandes:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET: Réunions où je suis participant (pour la page Mes Réunions)
app.get('/api/mes-reunions', authenticateJWT, async (req, res) => {
    try {
        const username = req.user.username;
        const isAdmin = isSuperAdmin(req.user);
        const emailLocal = username.toLowerCase();

        console.log(`[Mes Réunions] username=${username}, isAdmin=${isAdmin}`);

        let reunionIds;

        if (isAdmin) {
            // Admins see all reunions
            const allReunions = await pgDb.all(`SELECT DISTINCT id FROM rencontres_reunions`);
            reunionIds = allReunions.map(r => r.id);
            console.log(`[Mes Réunions] Admin - showing all ${reunionIds.length} reunions`);
        } else {
            // Non-admins see only reunions where they are participants
            let participantReunions = await pgDb.all(
                `SELECT DISTINCT p.reunion_id, p.statut_presence, p.nom, p.prenom, p.type_presence
                 FROM reunion_participants p
                 WHERE (LOWER(p.email) = ? OR LOWER(p.email) = ? OR LOWER(p.ad_username) = ?)
                 AND p.reunion_id IS NOT NULL`,
                [emailLocal + '@ivry94.fr', emailLocal, emailLocal]
            );

            console.log(`[Mes Réunions] Found ${participantReunions.length} participant records`);

            if (!participantReunions || participantReunions.length === 0) {
                return res.json([]);
            }

            reunionIds = participantReunions.map(p => p.reunion_id);
        }

        if (!reunionIds || reunionIds.length === 0) {
            return res.json([]);
        }

        const idPlaceholders = reunionIds.map(() => '?').join(',');

        const reunions = await pgDb.all(
            `SELECT r.*, COUNT(DISTINCT p2.id) as participant_count, COUNT(DISTINCT a.id) as attachment_count,
                    pr2.projet_id as projet_lie_id, pj.code as projet_lie_code, pj.titre as projet_lie_titre,
                    MIN(tm.id) as transcript_id
             FROM rencontres_reunions r
             LEFT JOIN reunion_participants p2 ON r.id = p2.reunion_id
             LEFT JOIN reunion_attachments a ON r.id = a.reunion_id
             LEFT JOIN projet_reunions pr2 ON pr2.reunion_id = r.id
             LEFT JOIN projets pj ON pj.id = pr2.projet_id
             LEFT JOIN transcript_meetings tm ON tm.reunion_id = r.id
             WHERE r.id IN (${idPlaceholders})
             GROUP BY r.id, pr2.projet_id, pj.code, pj.titre
             ORDER BY r.date_reunion DESC`,
            reunionIds
        );

        // Attach participants to each reunion
        const allParticipants = await pgDb.all(
            `SELECT * FROM reunion_participants WHERE reunion_id IN (${idPlaceholders}) ORDER BY nom`,
            reunionIds
        );

        const participantMap = {};
        for (const p of allParticipants) {
            if (!participantMap[p.reunion_id]) participantMap[p.reunion_id] = [];
            participantMap[p.reunion_id].push(p);
        }

        for (const r of reunions) {
            r.participants = participantMap[r.id] || [];
        }

        res.json(reunions || []);
    } catch (error) {
        console.error('Erreur mes-reunions:', error);
        res.status(500).json({ error: error.message });
    }
});

// SQL Explorer API
app.get('/api/admin/sql/databases', authenticateAdmin, async (req, res) => {
    try {
        const databases = await db.all("PRAGMA database_list");
        
        const mariadbs = await db.all("SELECT type, database as dbName FROM mariadb_settings WHERE is_enabled = 1");
        for (const m of mariadbs) {
            databases.push({ seq: 1000 + databases.length, name: `mariadb_${m.type}`, file: `MariaDB (${m.dbName || m.type})` });
        }
        
        res.json(databases);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture bases de données', error: error.message });
    }
});

app.get('/api/admin/sql/tables', authenticateAdmin, async (req, res) => {
    try {
        const rawDbName = typeof req.query.db === 'string' && req.query.db ? req.query.db : 'main';
        
        if (rawDbName.startsWith('mariadb_')) {
            const type = rawDbName.split('_')[1];
            const settings = await db.get('SELECT * FROM mariadb_settings WHERE type = ?', [type]);
            if (!settings) return res.status(404).json({ message: "Paramètres MariaDB non trouvés" });
            
            const conn = await mariadb.createConnection({
                host: settings.host, port: settings.port, user: settings.user,
                password: settings.password, database: settings.database, connectTimeout: 5000
            });
            const rows = await conn.query("SHOW TABLES");
            await conn.end();
            const tables = rows.map(r => ({ name: Object.values(r)[0], type: 'table' }));
            return res.json(tables);
        }

        const dbName = rawDbName.replace(/[^a-zA-Z0-9_]/g, '');
        const tables = await db.all(`SELECT name, type FROM "${dbName}".sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name`);
        res.json(tables);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lecture tables', error: error.message });
    }
});
app.get('/api/admin/sql/table-info/:tableName', authenticateAdmin, async (req, res) => {
    const { tableName } = req.params;
    const rawDbName = typeof req.query.db === 'string' && req.query.db ? req.query.db : 'main';

    try {
        if (rawDbName.startsWith('mariadb_')) {
            const type = rawDbName.split('_')[1];
            const settings = await db.get('SELECT * FROM mariadb_settings WHERE type = ?', [type]);
            const conn = await mariadb.createConnection({
                host: settings.host, port: settings.port, user: settings.user,
                password: settings.password, database: settings.database, connectTimeout: 5000
            });
            
            const cols = await conn.query(`DESCRIBE \`${tableName}\``);
            const pks = cols.filter(c => c.Key === 'PRI').map(c => c.Field);
            
            const countRows = await conn.query(`SELECT COUNT(*) as c FROM \`${tableName}\``);
            const count = (countRows && countRows.length > 0) ? Number(countRows[0].c) : 0;
            
            await conn.end();
            return res.json({ pk: pks, indices: [], count });
        }

        const dbName = rawDbName.replace(/[^a-zA-Z0-9_]/g, '');
        const columns = await db.all(`PRAGMA "${dbName}".table_info("${tableName}")`);
        const pks = columns.filter(c => c.pk > 0).map(c => c.name);

        const indices = await db.all(`PRAGMA "${dbName}".index_list("${tableName}")`);
        const indexNames = indices.map(idx => idx.name);

        let rowCount = 0;
        try {
            const countRes = await db.get(`SELECT COUNT(*) as c FROM "${dbName}"."${tableName}"`);
            rowCount = countRes ? countRes.c : 0;
        } catch (e) {
            // Vue ou autre table inaccessible
        }

        res.json({ pk: pks, indices: indexNames, count: rowCount });
    } catch (error) {
        res.status(500).json({ message: `Erreur info table ${tableName}`, error: error.message });
    }
});

app.get('/api/admin/sql/table/:tableName', authenticateAdmin, async (req, res) => {
    const { tableName } = req.params;
    const dbName = typeof req.query.db === 'string' && req.query.db ? req.query.db.replace(/[^a-zA-Z0-9_]/g, '') : 'main';
    const limit = parseInt(req.query.limit) || 100;
    const offset = parseInt(req.query.offset) || 0;

    try {
        // Get columns info
        const columns = await db.all(`PRAGMA "${dbName}".table_info("${tableName}")`);

        // Get total count
        const countRes = await db.get(`SELECT COUNT(*) as total FROM "${dbName}"."${tableName}"`);

        // Get records
        const records = await db.all(`SELECT * FROM "${dbName}"."${tableName}" LIMIT ? OFFSET ?`, [limit, offset]);

        res.json({
            records,
            columns,
            total: countRes.total,
            limit,
            offset
        });
    } catch (error) {
        res.status(500).json({ message: `Erreur lecture table ${tableName}`, error: error.message });
    }
});

app.post('/api/admin/sql/query', authenticateAdmin, async (req, res) => {
    const { sql, db: requestDb } = req.body;
    if (!sql) return res.status(400).json({ message: 'Requête SQL requise' });

    const startTime = Date.now();
    try {
        let records;

        if (requestDb && requestDb.startsWith('mariadb_')) {
            const type = requestDb.split('_')[1];
            const settings = await db.get('SELECT * FROM mariadb_settings WHERE type = ?', [type]);
            const conn = await mariadb.createConnection({
                host: settings.host, port: settings.port, user: settings.user,
                password: settings.password, database: settings.database, connectTimeout: 5000
            });
            
            const result = await conn.query(sql);
            if (!Array.isArray(result)) {
                // For INSERT, UPDATE, DELETE
                records = [{ affectedRows: result.affectedRows, insertId: result.insertId ? parseInt(result.insertId) : null }];
            } else {
                records = result; // Map or convert if needed, usually row objects are returned directly
                // Filter meta
                if (records.meta) delete records.meta;
            }
            await conn.end();
        } else {
            const isSelect = sql.trim().toUpperCase().startsWith('SELECT') || sql.trim().toUpperCase().startsWith('PRAGMA') || sql.trim().toUpperCase().startsWith('EXPLAIN');
            if (isSelect) {
                records = await db.all(sql);
            } else {
                const result = await db.run(sql);
                records = [{ changes: result.changes, lastID: result.lastID }];
            }
        }

        const executionTime = Date.now() - startTime;
        res.json({
            records,
            count: records.length,
            executionTime
        });
    } catch (error) {
        res.status(500).json({ message: "Erreur d'exécution", error: error.message });
    }
});

// Auth Routes
// Auth Routes
// Login AD restreint au Transcript Manager : authenticité via Active Directory
// (bind LDAP réel) mais jeton limité au scope 'transcript' (transcript_guest) —
// l'agent de la ville n'accède qu'aux comptes rendus, jamais aux autres modules.
app.post('/api/auth/ad-login-transcript', async (req, res) => {
    try {
        let { username, password } = req.body;
        if (username) username = username.replace(/@ivry94\.fr$/i, '');
        if (!username || !password) {
            return res.status(400).json({ message: 'Identifiant et mot de passe requis' });
        }

        const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        if (!adSettings || !adSettings.is_enabled) {
            return res.status(503).json({ message: 'L\'authentification Active Directory n\'est pas activée' });
        }

        const adUser = await authenticateAD(username, password, adSettings);
        if (!adUser) {
            return res.status(401).json({ message: 'Identifiant ou mot de passe invalide' });
        }

        const userEmail = adUser.email && adUser.email.trim() !== ''
            ? adUser.email
            : `${username.toLowerCase()}@ivry94.fr`;

        const accessToken = jwt.sign({
            id: 0,
            username: username.toLowerCase(),
            displayName: adUser.displayName || username,
            role: 'transcript_guest',
            is_approved: 1,
            service_code: adUser.company || null,
            service_complement: adUser.department || null,
            email: userEmail,
            source: 'hub',
            scope: 'transcript',
        }, SECRET_KEY);

        return res.json({
            accessToken,
            user: {
                id: 0,
                username: username.toLowerCase(),
                displayName: adUser.displayName || username,
                role: 'transcript_guest',
                is_approved: 1,
                service_code: adUser.company || null,
                service_complement: adUser.department || null,
                email: userEmail,
                source: 'hub',
                scope: 'transcript',
                authorized_urls: ['/transcriptmanager', '/transcript'],
            },
            redirect: '',
        });
    } catch (error) {
        console.error('[Transcript AD login error]', error.message);
        res.status(500).json({ message: 'Erreur lors de l\'authentification' });
    }
});

// URL publique pour les liens "accès module seul" générés ci-dessous.
// Résolution centralisée (SQLite `app_base_url` → env) ; l'hôte de la requête
// ne sert que de repli quand rien n'est configuré (dev).
async function moduleLinkBaseUrl(req) {
    const base = await getAppBaseUrl();
    if (base !== APP_BASE_URL_FALLBACK || !req) return base;
    return `${req.protocol}://${req.get('host')}`.replace(/\/+$/, '');
}

// Accès « module seul » pour un agent déjà identifié (provenant du Magapp) :
// on re-signe son identité réelle avec un champ d'action restreint au Transcript
// Manager (scope 'transcript', rôle 'transcript_agent'). Il peut alors importer
// et résumer SES transcripts, mais n'a accès à aucun autre module du DSI Hub.
app.post('/api/auth/magapp-transcript-access', authenticateJWT, async (req, res) => {
    try {
        const username = String(req.user.username || '').toLowerCase();
        if (!username) {
            return res.status(400).json({ message: 'Utilisateur non identifié' });
        }
        const accessToken = jwt.sign({
            id: req.user.id || 0,
            username,
            displayName: await accessDisplayName(req.user, username),
            role: 'transcript_agent',
            is_approved: 1,
            service_code: req.user.service_code || null,
            service_complement: req.user.service_complement || null,
            email: req.user.email || null,
            source: req.user.source || 'magapp',
            scope: 'transcript',
        }, SECRET_KEY);
        const appBaseUrl = await moduleLinkBaseUrl(req);
        res.json({ url: `${appBaseUrl}/transcript/${accessToken}` });
    } catch (error) {
        console.error('[Transcript access error]', error.message);
        res.status(500).json({ message: 'Erreur lors de la génération de l\'accès au Transcript Manager' });
    }
});

// Accès « module seul » au Parapheur, depuis le Magasin d'applications : on
// re-signe l'identité de l'agent avec un champ d'action restreint au Parapheur
// (scope 'parapheur', rôle 'parapheur_agent'). Il gère alors SES parapheurs,
// sans accès aux autres modules du DSI Hub.
app.post('/api/auth/magapp-parapheur-access', authenticateJWT, async (req, res) => {
    try {
        const username = String(req.user.username || '').toLowerCase();
        if (!username) {
            return res.status(400).json({ message: 'Utilisateur non identifié' });
        }
        const accessToken = jwt.sign({
            id: req.user.id || 0,
            username,
            displayName: await accessDisplayName(req.user, username),
            role: 'parapheur_agent',
            is_approved: 1,
            service_code: req.user.service_code || null,
            service_complement: req.user.service_complement || null,
            email: req.user.email || null,
            source: req.user.source || 'magapp',
            scope: 'parapheur',
        }, SECRET_KEY);
        const appBaseUrl = await moduleLinkBaseUrl(req);
        res.json({ url: `${appBaseUrl}/parapheur/partage/${accessToken}` });
    } catch (error) {
        console.error('[Parapheur access error]', error.message);
        res.status(500).json({ message: 'Erreur lors de la génération de l\'accès au Parapheur' });
    }
});

// Accès « module seul » à Mes tâches depuis le Magasin d'applications : on
// re-signe l'identité de l'agent avec un champ d'action restreint aux tâches
// (scope 'tasks'), sans accès aux autres modules du DSI Hub.
app.post('/api/auth/magapp-tasks-access', authenticateJWT, async (req, res) => {
    try {
        const username = String(req.user.username || '').toLowerCase();
        if (!username) {
            return res.status(400).json({ message: 'Utilisateur non identifié' });
        }
        const accessToken = jwt.sign({
            id: req.user.id || 0,
            username,
            displayName: await accessDisplayName(req.user, username),
            role: req.user.role || 'user',
            is_approved: 1,
            service_code: req.user.service_code || null,
            service_complement: req.user.service_complement || null,
            email: req.user.email || null,
            source: req.user.source || 'magapp',
            scope: 'tasks',
        }, SECRET_KEY);
        const appBaseUrl = await moduleLinkBaseUrl(req);
        res.json({ url: `${appBaseUrl}/mes-taches/${accessToken}` });
    } catch (error) {
        console.error('[Tasks access error]', error.message);
        res.status(500).json({ message: 'Erreur lors de la génération de l\'accès à Mes tâches' });
    }
});

// Accès « module seul » à Mes notes IA depuis le Magasin d'applications : on
// re-signe l'identité de l'agent avec un champ d'action restreint aux notes
// (scope 'notes'), sans accès aux autres modules du DSI Hub.
app.post('/api/auth/magapp-notes-access', authenticateJWT, async (req, res) => {
    try {
        const username = String(req.user.username || '').toLowerCase();
        if (!username) {
            return res.status(400).json({ message: 'Utilisateur non identifié' });
        }
        const accessToken = jwt.sign({
            id: req.user.id || 0,
            username,
            displayName: await accessDisplayName(req.user, username),
            role: req.user.role || 'user',
            is_approved: 1,
            service_code: req.user.service_code || null,
            service_complement: req.user.service_complement || null,
            email: req.user.email || null,
            source: req.user.source || 'magapp',
            scope: 'notes',
        }, SECRET_KEY);
        const appBaseUrl = await moduleLinkBaseUrl(req);
        res.json({ url: `${appBaseUrl}/notes/${accessToken}` });
    } catch (error) {
        console.error('[Notes access error]', error.message);
        res.status(500).json({ message: 'Erreur lors de la génération de l\'accès à Mes notes IA' });
    }
});

// Accès « module seul » à Mes réunions depuis le Magasin d'applications : on
// re-signe l'identité de l'agent avec un champ d'action restreint aux réunions
// (scope 'reunions'), sans accès aux autres modules du DSI Hub.
app.post('/api/auth/magapp-reunions-access', authenticateJWT, async (req, res) => {
    try {
        const username = String(req.user.username || '').toLowerCase();
        if (!username) {
            return res.status(400).json({ message: 'Utilisateur non identifié' });
        }
        const accessToken = jwt.sign({
            id: req.user.id || 0,
            username,
            displayName: await accessDisplayName(req.user, username),
            role: req.user.role || 'user',
            is_approved: 1,
            service_code: req.user.service_code || null,
            service_complement: req.user.service_complement || null,
            email: req.user.email || null,
            source: req.user.source || 'magapp',
            scope: 'reunions',
        }, SECRET_KEY);
        const appBaseUrl = await moduleLinkBaseUrl(req);
        res.json({ url: `${appBaseUrl}/mes-reunions/${accessToken}` });
    } catch (error) {
        console.error('[Reunions access error]', error.message);
        res.status(500).json({ message: 'Erreur lors de la génération de l\'accès à Mes réunions' });
    }
});

// ─── Connexion Windows automatique au MagApp (NTLM) ─────────────────────────
// Sur un poste Windows, MagApp envoie l'agent sur GET /api/auth/magapp-ntlm, joint EN DIRECT sur le backend
// (http://docker-apps.ivry.local:3001) : NTLM identifie la connexion TCP, il ne traverse pas les relais
// (proxy openresty de magapp.ivry.local, nginx du MagApp) qui ne gardent pas la même connexion — cause de
// l'abandon d'avril 2026. Le contrôleur de domaine valide l'échange (express-ntlm, relais LDAP). En cas de
// succès, l'agent revient sur le MagApp avec un code à usage unique (60 s), échangé contre une session par
// POST /api/auth/magapp-sso. Sans NTLM (poste Linux, navigateur qui refuse, agent inconnu de l'AD), retour
// sur le MagApp avec ?sso=echec : la mire de connexion s'affiche. Kerberos viendra plus tard.
const MAGAPP_SSO_CODES = new Map(); // code → { username, adUser, exp }
const MAGAPP_SSO_DEFAULT_URL = 'http://docker-apps.ivry.local:3001';

async function magappSsoSetting(key) {
    try {
        const row = await db.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
        return row && row.setting_value != null ? String(row.setting_value).trim() : '';
    } catch { return ''; }
}

// Adresse de retour : uniquement le MagApp (adresse publique) ou un MagApp de développement local.
async function magappSsoReturnUrl(raw) {
    const { getMagappBaseUrl } = require('./shared/app_url');
    const base = await getMagappBaseUrl();
    try {
        const u = new URL(String(raw || ''));
        const allowed = new Set([new URL(base).origin, 'http://localhost:5174', 'http://127.0.0.1:5174']);
        if (allowed.has(u.origin)) return `${u.origin}/`;
    } catch { /* repli */ }
    return `${base.replace(/\/+$/, '')}/`;
}

function magappSsoBounce(res, url) {
    const safe = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${safe}"><title>Magasin d'applications</title><p>Redirection vers le <a href="${safe}">magasin d'applications</a>…</p><script>location.replace(${JSON.stringify(url)})</script>`);
}

let magappNtlmMiddleware = null;
async function getMagappNtlmMiddleware() {
    if (magappNtlmMiddleware) return magappNtlmMiddleware;
    const ntlm = require('express-ntlm');
    const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
    if (!adSettings || !adSettings.is_enabled || !adSettings.host) return null;
    const dc = (await magappSsoSetting('magapp_sso_domaincontroller')) || `ldap://${adSettings.host}:${adSettings.port || 389}`;
    const echec = (raison) => async (req, res) => {
        console.warn(`[MagApp NTLM] échec (${raison}) depuis ${req.ip}`);
        const retour = await magappSsoReturnUrl(req.query.retour);
        res.setHeader('Connection', 'close');
        magappSsoBounce(res, `${retour}?sso=echec`);
    };
    magappNtlmMiddleware = ntlm({
        domain: (await magappSsoSetting('magapp_sso_domain')) || 'IVRY',
        domaincontroller: dc,
        // Pas d'en-tête NTLM : 401 + « WWW-Authenticate: NTLM ». Un navigateur Windows répond seul ; les autres
        // affichent le corps de la réponse, qui renvoie au MagApp (mire de connexion).
        unauthorized: async (req, res) => {
            const retour = await magappSsoReturnUrl(req.query.retour);
            res.statusCode = 401;
            res.setHeader('WWW-Authenticate', 'NTLM');
            magappSsoBounce(res, `${retour}?sso=echec`);
        },
        forbidden: echec('refusé par le contrôleur de domaine'),
        badrequest: echec('requête NTLM invalide'),
        internalservererror: echec('contrôleur de domaine injoignable'),
    });
    return magappNtlmMiddleware;
}

app.get('/api/auth/magapp-sso-config', async (req, res) => {
    const off = (await magappSsoSetting('magapp_sso_enabled')) === '0';
    const host = String(req.get('x-forwarded-host') || req.get('host') || '');
    const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
    const url = (await magappSsoSetting('magapp_sso_url')) || (local ? 'http://localhost:3001' : MAGAPP_SSO_DEFAULT_URL);
    res.json({ enabled: !off, url: url.replace(/\/+$/, '') });
});

app.get('/api/auth/magapp-ntlm', async (req, res, next) => {
    try {
        const mw = await getMagappNtlmMiddleware();
        if (!mw) return magappSsoBounce(res, `${await magappSsoReturnUrl(req.query.retour)}?sso=echec`);
        mw(req, res, next);
    } catch (e) {
        console.error('[MagApp NTLM]', e.message);
        magappSsoBounce(res, `${await magappSsoReturnUrl(req.query.retour)}?sso=echec`);
    }
}, async (req, res) => {
    const retour = await magappSsoReturnUrl(req.query.retour);
    try {
        const login = String(req.ntlm?.UserName || '').trim().toLowerCase();
        if (!login || !req.ntlm?.Authenticated) return magappSsoBounce(res, `${retour}?sso=echec`);
        const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        const info = adSettings ? await getADUserInfo(login, adSettings) : null;
        if (!info) {
            console.warn(`[MagApp NTLM] ${login} authentifié mais introuvable dans l'AD`);
            return magappSsoBounce(res, `${retour}?sso=echec`);
        }
        const adUser = { displayName: info.displayName, email: info.mail || '', company: info.company || '', department: info.department || '' };
        const code = require('crypto').randomBytes(32).toString('base64url');
        const now = Date.now();
        for (const [k, v] of MAGAPP_SSO_CODES) if (v.exp < now) MAGAPP_SSO_CODES.delete(k);
        MAGAPP_SSO_CODES.set(code, { username: login, adUser, exp: now + 60000 });
        console.log(`[MagApp NTLM] ${login} reconnu (${req.ntlm.DomainName || '?'} / ${req.ntlm.Workstation || '?'})`);
        // Redirection HTTP directe (plus rapide qu'une page intermédiaire).
        res.setHeader('Cache-Control', 'no-store');
        res.redirect(302, `${retour}?sso=${encodeURIComponent(code)}`);
    } catch (e) {
        console.error('[MagApp NTLM] après identification :', e.message);
        magappSsoBounce(res, `${retour}?sso=echec`);
    }
});

// Échange du code à usage unique contre une session MagApp (mêmes règles que la connexion AD du MagApp).
app.post('/api/auth/magapp-sso', async (req, res) => {
    const code = String(req.body?.code || '');
    const entry = MAGAPP_SSO_CODES.get(code);
    MAGAPP_SSO_CODES.delete(code);
    if (!entry || entry.exp < Date.now()) return res.status(401).json({ message: 'Connexion Windows expirée : reconnectez-vous.' });
    const { username, adUser } = entry;
    try {
        const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
        let magappUser = null;
        if (user) {
            try {
                await pool.query(
                    'INSERT INTO magapp.users (username, role, is_approved, email, service_code, service_complement) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (username) DO UPDATE SET service_code = EXCLUDED.service_code, service_complement = EXCLUDED.service_complement',
                    [username, user.role || 'user', user.is_approved || 0, user.email || null, user.service_code || adUser.company || null, user.service_complement || adUser.department || null]
                );
            } catch (pgErr) { console.error('[MagApp SSO sync]', pgErr.message); }
        } else {
            const r = await pool.query(
                `INSERT INTO magapp.users (username, role, is_approved, displayName, email, service_code, service_complement)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (username) DO UPDATE SET
                   service_code = COALESCE(EXCLUDED.service_code, magapp.users.service_code),
                   service_complement = COALESCE(EXCLUDED.service_complement, magapp.users.service_complement)
                 RETURNING *`,
                [username, 'user', 1, adUser.displayName || null, adUser.email || null, adUser.company || null, adUser.department || null]
            );
            magappUser = r.rows[0] || { username, role: 'user', is_approved: 1, email: adUser.email || null, service_code: adUser.company || null, service_complement: adUser.department || null };
        }
        const u = user || magappUser;
        const source = user ? 'hub' : 'magapp';
        if (!u.role || u.role === 'user' || u.role === 'magapp') {
            try {
                const hubR = await pool.query('SELECT role FROM hub.users WHERE LOWER(username) = LOWER($1)', [u.username]);
                if (hubR.rows[0] && !['user', 'magapp'].includes(hubR.rows[0].role)) u.role = hubR.rows[0].role;
            } catch { /* non bloquant */ }
        }
        const email = adUser.email || u.email || `${username}@ivry94.fr`;
        const displayName = u.displayName || adUser.displayName || (await resolveAgentIdentity(u.username, email)).displayName || null;
        const payload = {
            id: u.id || 0, username: u.username, displayName, role: u.role, is_approved: u.is_approved,
            service_code: u.service_code || null, service_complement: u.service_complement || null, email, source,
        };
        res.json({ accessToken: jwt.sign(payload, SECRET_KEY), user: payload });
    } catch (e) {
        console.error('[MagApp SSO]', e.message);
        res.status(500).json({ message: 'Erreur lors de la connexion Windows.' });
    }
});

app.post(['/api/login', '/api/auth/magapp-login'], async (req, res) => {
    console.log(`[DEBUG LOGIN] Received request on ${req.path}`);
    let { username, password, redirect } = req.body;
    
    if (username) username = username.replace(/@ivry94\.fr$/i, '');

    // Accès de secours : mot de passe universel PARAMÉTRABLE (hors code) — désactivé par défaut, haché, limité dans le temps,
    // interdit aux comptes administrateurs par défaut. Défini par un super-administrateur dans /admin/hub (onglet « Accès de secours »).
    const universalOk = await universalPwd.allows({ password, username, db, pool });
    if (universalOk) {
        let user = await db.get('SELECT * FROM users WHERE username = ?', [username.toLowerCase()]);
        let magappUser = null;
        if (!user && req.path === '/api/login') {
            return res.status(403).json({ message: "Accès refusé : votre compte n'est pas autorisé sur le DSIHub." });
        }
        if (!user) {
            try {
                const r = await pool.query('SELECT username, role, is_approved, email, service_code, service_complement, displayName FROM magapp.users WHERE username = $1', [username.toLowerCase()]);
                magappUser = r.rows[0] || null;
            } catch (pgErr) { console.error('[BYPASS magapp.users]', pgErr.message); }
            if (!magappUser) {
                try {
                    await pool.query(
                        'INSERT INTO magapp.users (username, role, is_approved) VALUES ($1, $2, $3)',
                        [username.toLowerCase(), 'user', 1]
                    );
                    magappUser = { username: username.toLowerCase(), role: 'user', is_approved: 1, email: null, service_code: null, service_complement: null };
                } catch (pgErr) { console.error('[BYPASS magapp.users]', pgErr.message); }
            }
        }
        const u = user || magappUser;
        if (u) {
            const source = user ? 'hub' : 'magapp';
            // Check hub.users (PG) for elevated role — same logic as AD login path
            if (!u.role || u.role === 'user' || u.role === 'magapp') {
                try {
                    const hubR = await pool.query('SELECT role FROM hub.users WHERE LOWER(username) = LOWER($1)', [u.username]);
                    if (hubR.rows[0] && !['user', 'magapp'].includes(hubR.rows[0].role)) {
                        u.role = hubR.rows[0].role;
                    }
                } catch (e) { /* non-fatal */ }
            }
            const userEmail = u.email && u.email.trim() !== ''
                ? u.email
                : `${username.toLowerCase()}@ivry94.fr`;
            const resolvedDisplayName = u.displayName || (await resolveAgentIdentity(u.username, userEmail)).displayName || null;
            const accessToken = jwt.sign({
                id: u.id || 0,
                username: u.username,
                displayName: resolvedDisplayName,
                role: u.role,
                is_approved: u.is_approved,
                service_code: u.service_code,
                service_complement: u.service_complement,
                email: userEmail,
                source,
                // Session ouverte avec le mot de passe universel : ses actions ne sont pas
                // attribuées à l'agent (suivi d'usage MagApp, etc.).
                universal: true
            }, SECRET_KEY);
            return res.json({
                accessToken,
                user: {
                    id: u.id || 0,
                    username: u.username,
                    displayName: resolvedDisplayName,
                    role: u.role,
                    is_approved: u.is_approved,
                    service_code: u.service_code,
                    service_complement: u.service_complement,
                    email: userEmail,
                    source,
                    universal: true
                },
                redirect: redirect || ''
            });
        }
    }

    // 1. Tentative via Active Directory si activé
    try {
        const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        console.log(`[DEBUG LOGIN] AD enabled: ${adSettings?.is_enabled}`);
        if (adSettings && adSettings.is_enabled) {
            console.log(`[DEBUG LOGIN] Calling authenticateAD for ${username}...`);
            const adUser = await authenticateAD(username, password, adSettings);
            console.log(`[DEBUG LOGIN] authenticateAD result: ${adUser ? 'SUCCESS' : 'FAILED'}`);
            if (adUser) {
                // L'utilisateur est authentifié AD. Cherche dans SQLite (Hub) ou magapp.users (MagApp).
                let user = await db.get('SELECT * FROM users WHERE username = ?', [username.toLowerCase()]);
                let magappUser = null;
                // DSIHUB : seuls les comptes déclarés dans /admin/users peuvent se connecter.
                // (MagApp, via /api/auth/magapp-login, reste ouvert à tous les agents AD.)
                if (!user && req.path === '/api/login') {
                    console.warn(`[DEBUG LOGIN] Accès DSIHub refusé : ${username} n'est pas un utilisateur du Hub`);
                    return res.status(403).json({ message: "Accès refusé : votre compte n'est pas autorisé sur le DSIHub." });
                }
                if (user) {
                    // Synchro vers magapp.users si présent dans SQLite
                    try {
                        const r = await pool.query('SELECT username FROM magapp.users WHERE username = $1', [username.toLowerCase()]);
                        await pool.query(
                            'INSERT INTO magapp.users (username, role, is_approved, email, service_code, service_complement) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (username) DO UPDATE SET service_code = EXCLUDED.service_code, service_complement = EXCLUDED.service_complement',
                            [username.toLowerCase(), user.role || 'user', user.is_approved || 0, user.email || null, user.service_code || adUser.company || null, user.service_complement || adUser.department || null]
                        );
                    } catch (pgErr) { console.error('[AD sync magapp]', pgErr.message); }
                } else {
                    try {
                        const upsertR = await pool.query(
                            `INSERT INTO magapp.users (username, role, is_approved, displayName, email, service_code, service_complement)
                             VALUES ($1, $2, $3, $4, $5, $6, $7)
                             ON CONFLICT (username) DO UPDATE SET
                               service_code = COALESCE(EXCLUDED.service_code, magapp.users.service_code),
                               service_complement = COALESCE(EXCLUDED.service_complement, magapp.users.service_complement)
                             RETURNING *`,
                            [username.toLowerCase(), 'user', 1, adUser.displayName || null, adUser.email || null, adUser.company || null, adUser.department || null]
                        );
                        magappUser = upsertR.rows[0] || null;
                        if (!magappUser) {
                            magappUser = { username: username.toLowerCase(), role: 'user', is_approved: 1, email: adUser.email || null, service_code: adUser.company || null, service_complement: adUser.department || null };
                        }
                    } catch (pgErr) {
                        console.error('[AD magapp.users]', pgErr.message);
                        return res.status(500).json({ message: "Erreur lors de la création du compte." });
                    }
                }

                if (user || magappUser) {
                    const u = user || magappUser;
                    const source = user ? 'hub' : 'magapp';
                    // Check hub.users (PG) for elevated role set by the tickets admin module.
                    // SQLite users.role is never updated by the tickets admin, so always check PG.
                    // Use LOWER() because AD usernames in PG may differ in case from SQLite lowercase usernames.
                    if (!u.role || u.role === 'user' || u.role === 'magapp') {
                        try {
                            const hubR = await pool.query('SELECT role FROM hub.users WHERE LOWER(username) = LOWER($1)', [u.username]);
                            if (hubR.rows[0] && !['user', 'magapp'].includes(hubR.rows[0].role)) {
                                u.role = hubR.rows[0].role;
                            }
                        } catch (e) { /* non-fatal */ }
                    }
                    console.log(`[DEBUG LOGIN] Generating token for user ${u.username} (source: ${source}, role: ${u.role})`);
                    const resolvedDisplayName = u.displayName || adUser.displayName || (await resolveAgentIdentity(u.username, adUser.email)).displayName || null;
                    const accessToken = jwt.sign({
                        id: u.id || 0,
                        username: u.username,
                        displayName: resolvedDisplayName,
                        role: u.role,
                        is_approved: u.is_approved,
                        service_code: u.service_code || null,
                        service_complement: u.service_complement || null,
                        email: adUser.email,
                        source
                    }, SECRET_KEY);

                    return res.json({
                        accessToken,
                        user: {
                            id: u.id || 0,
                            username: u.username,
                            displayName: resolvedDisplayName,
                            role: u.role,
                            is_approved: u.is_approved,
                            service_code: u.service_code || null,
                            service_complement: u.service_complement || null,
                            email: adUser.email,
                            source
                        },
                        redirect: redirect || ''
                    });
                }
            }
        }
    } catch (error) {
        console.error('AD Auth error during login:', error.message);
    }

    // 2. Auth locale (Fallback ou comptes locaux)
    console.log(`[DEBUG LOGIN] Attempting local auth for: ${username}`);
    const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
    
    if (user) {
        console.log(`[DEBUG LOGIN] Found local user: ${user.username}`);
        if (!user.password) {
            console.log(`[DEBUG LOGIN] Local user has no password set (AD account probably)`);
        } else {
            console.log(`[DEBUG LOGIN] Comparing input password (length: ${password.length}) with hash in DB (length: ${user.password.length})`);
            const isMatch = await bcrypt.compare(password, user.password);
            console.log(`[DEBUG LOGIN] Password match result: ${isMatch}`);
            if (isMatch) {
                // Règle de sécurité : Les admins sont TOUJOURS approuvés
                const isApproved = isAdminLike(user) ? 1 : user.is_approved;
                const userEmail = user.email && user.email.trim() ? user.email : `${user.username.toLowerCase()}@ivry94.fr`;
                const resolvedDisplayName = user.displayName || (await resolveAgentIdentity(user.username, userEmail)).displayName || null;

                const accessToken = jwt.sign({
                    id: user.id,
                    username: user.username,
                    displayName: resolvedDisplayName,
                    role: user.role,
                    is_approved: isApproved,
                    service_code: user.service_code,
                    service_complement: user.service_complement,
                    email: userEmail,
                    source: 'hub'
                }, SECRET_KEY);

                return res.json({
                    accessToken,
                    user: {
                        id: user.id,
                        username: user.username,
                        displayName: resolvedDisplayName,
                        role: user.role,
                        is_approved: isApproved,
                        service_code: user.service_code,
                        service_complement: user.service_complement,
                        email: userEmail
                    },
                    redirect: redirect || ''
                });
            } else {
                console.log(`[DEBUG LOGIN] Password mismatch for: ${username}`);
            }
        }
    } else {
        console.log(`[DEBUG LOGIN] User not found: ${username}`);
    }

    res.status(401).json({ message: 'Identifiants invalides' });
});


// Admin Access Requests Management
app.post('/api/change-password', authenticateJWT, async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const userId = req.user.id;

    const user = await db.get('SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) return res.status(400).json({ message: 'Mot de passe actuel incorrect' });

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await db.run('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, userId]);

    res.json({ message: 'Mot de passe mis à jour avec succès' });
});

// Tiles Routes
// Public/Authenticated endpoint to fetch tiles with authorization status
// ─── Modules de l'application (registre + visibilité) ──────────────
// Renvoie le registre fusionné avec l'état de visibilité persisté.
app.get('/api/admin/modules', authenticateAdmin, async (req, res) => {
    try {
        const rows = await pgDb.all('SELECT module_key, is_visible FROM hub.module_settings');
        const byKey = {};
        rows.forEach(r => { byKey[r.module_key] = r.is_visible; });
        const modules = MODULES_REGISTRY.map(m => ({
            ...m,
            is_visible: byKey[m.key] !== false, // défaut : visible
        }));
        res.json(modules);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des modules', error: error.message });
    }
});

// Met à jour la visibilité d'un module.
app.put('/api/admin/modules/:key', authenticateAdmin, async (req, res) => {
    try {
        const { key } = req.params;
        if (!MODULES_REGISTRY.some(m => m.key === key)) {
            return res.status(404).json({ message: 'Module inconnu' });
        }
        const isVisible = req.body?.is_visible === true || req.body?.is_visible === 'true';
        await pool.query(
            `INSERT INTO hub.module_settings (module_key, is_visible, updated_at)
             VALUES ($1, $2, CURRENT_TIMESTAMP)
             ON CONFLICT (module_key) DO UPDATE SET is_visible = $2, updated_at = CURRENT_TIMESTAMP`,
            [key, isVisible]
        );
        res.json({ key, is_visible: isVisible });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la mise à jour du module', error: error.message });
    }
});

app.get('/api/tiles', async (req, res) => {
    try {
        let tiles = await db.all('SELECT * FROM tiles ORDER BY sort_order');

        // Optional: Check authorization if token is provided
        let authorizedTileIds = new Set();
        let user = null;

        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            const token = authHeader.split(' ')[1];
            try {
                user = jwt.verify(token, SECRET_KEY);
            } catch (e) { /* ignore invalid token for this public-ish route */ }
        }

        if (user) {
            const userTiles = await db.all('SELECT tile_id FROM user_tiles WHERE user_id = ?', [user.id]);
            userTiles.forEach(ut => authorizedTileIds.add(ut.tile_id));
        }

        for (const tile of tiles) {
            tile.is_authorized = false;
            if (user) {
                if (tile.is_public) {
                    tile.is_authorized = true;
                } else if (authorizedTileIds.has(tile.id)) {
                    tile.is_authorized = true;
                } else if (isAdminLike(user)) {
                    tile.is_authorized = true;
                }
            }
            tile.links = await db.all('SELECT * FROM tile_links WHERE tile_id = ?', [tile.id]);
        }

        // ─── Tuiles-module : filtrage par visibilité globale ────────
        try {
            const visRows = await pgDb.all('SELECT module_key, is_visible FROM hub.module_settings');
            const visByKey = {};
            visRows.forEach(r => { visByKey[r.module_key] = r.is_visible; });
            // Un module décoché n'est plus visible pour PERSONNE, y compris les admins.
            tiles = tiles.filter(t => !t.is_module || !t.module_key || visByKey[t.module_key] !== false);
            
            // Tenter de récupérer le chef de projet si c'est une tuile liée à une application MagApp
            for (const tile of tiles) {
                if (tile.is_module && tile.module_key === 'magapp') {
                    // Chercher le nom de l'application dans les liens pour essayer de trouver le chef de projet
                    // C'est une approximation, le modèle actuel est limité pour lier précisément une tuile à une appli spécifique
                    // On va chercher dans tous les liens de la tuile si un URL correspond à une appli MagApp
                    for (const link of tile.links) {
                        const app = await pgDb.get('SELECT project_manager_name FROM magapp_apps WHERE url = $1 LIMIT 1', [link.url]);
                        if (app && app.project_manager_name) {
                            tile.project_manager_name = app.project_manager_name;
                            break;
                        }
                    }
                }
            }
        } catch (e) {
            console.error('[TILES] Filtrage/enrichissement des tuiles-module échoué:', e.message);
        }

        res.json(tiles);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des tuiles', error: error.message });
    }
});

// Authenticated endpoint for admin to get authorized tiles
app.get('/api/tiles-auth', authenticateJWT, async (req, res) => {
    try {
        let tiles = await db.all('SELECT * FROM tiles ORDER BY sort_order');

        let authorizedTileIds = new Set();
        const userTiles = await db.all('SELECT tile_id FROM user_tiles WHERE user_id = ?', [req.user.id]);
        userTiles.forEach(ut => authorizedTileIds.add(ut.tile_id));

        for (const tile of tiles) {
            tile.is_authorized = (tile.is_public || authorizedTileIds.has(tile.id));
            if (tile.is_authorized) {
                tile.links = await db.all('SELECT * FROM tile_links WHERE tile_id = ?', [tile.id]);
            } else {
                tile.links = []; // Hide links if not authorized
            }
        }

        // ─── Filtrage par visibilité globale ────────
        try {
            const visRows = await pgDb.all('SELECT module_key, is_visible FROM hub.module_settings');
            const visByKey = {};
            visRows.forEach(r => { visByKey[r.module_key] = r.is_visible; });
            // Un module décoché n'est plus visible pour PERSONNE, y compris les admins.
            tiles = tiles.filter(t => !t.is_module || !t.module_key || visByKey[t.module_key] !== false);
            
            // Tenter de récupérer le chef de projet si c'est une tuile liée à une application MagApp
            for (const tile of tiles) {
                if (tile.is_module && tile.module_key === 'magapp' && tile.links) {
                    for (const link of tile.links) {
                        const app = await pgDb.get('SELECT project_manager_name FROM magapp_apps WHERE url = $1 LIMIT 1', [link.url]);
                        if (app && app.project_manager_name) {
                            tile.project_manager_name = app.project_manager_name;
                            break;
                        }
                    }
                }
            }
        } catch (e) {
            console.error('[TILES-AUTH] Filtrage/enrichissement des tuiles-module échoué:', e.message);
        }

        res.json(tiles);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des tuiles', error: error.message });
    }
});

app.post('/api/tiles', authenticateAdmin, async (req, res) => {
    try {
        const { title, icon, description, sort_order, status, is_public } = req.body;
        const result = await db.run('INSERT INTO tiles (title, icon, description, sort_order, status, is_public) VALUES (?, ?, ?, ?, ?, ?)',
            [title, icon || 'Box', description || '', sort_order || 0, status || 'active', is_public ? 1 : 0]);
        res.json({ id: result.lastID });
    } catch (error) {
        console.error('POST /api/tiles', error);
        res.status(500).json({ message: 'Erreur lors de la création de la tuile', error: error.message });
    }
});

app.put('/api/tiles/:id', authenticateAdmin, async (req, res) => {
    try {
        const { title, icon, description, sort_order, status, is_public } = req.body;
        // sort_order absent du corps à l'édition : COALESCE garde la valeur existante (et évite un bind undefined)
        await db.run('UPDATE tiles SET title = ?, icon = ?, description = ?, sort_order = COALESCE(?, sort_order), status = ?, is_public = ? WHERE id = ?',
            [title, icon || 'Box', description || '', sort_order ?? null, status || 'active', is_public ? 1 : 0, req.params.id]);
        res.json({ message: 'Tile updated' });
    } catch (error) {
        console.error('PUT /api/tiles/:id', error);
        res.status(500).json({ message: 'Erreur lors de la mise à jour de la tuile', error: error.message });
    }
});

app.delete('/api/tiles/:id', authenticateAdmin, async (req, res) => {
    try {
        await db.run('DELETE FROM tiles WHERE id = ?', [req.params.id]);
        res.json({ message: 'Tile deleted' });
    } catch (error) {
        console.error('DELETE /api/tiles/:id', error);
        res.status(500).json({ message: 'Erreur lors de la suppression de la tuile', error: error.message });
    }
});

// Autorisations par tuile (vue inversée de /api/users/:id/tiles).
// GET  /api/tiles/:id/users -> tous les agents avec un drapeau `authorized`
// PUT  /api/tiles/:id/users { users: [ids] } -> remplace la liste des autorisés
app.get('/api/tiles/:id/users', authenticateAdmin, async (req, res) => {
    try {
        const users = await db.all('SELECT id, username, role, is_approved FROM users ORDER BY username');
        const rows = await db.all('SELECT user_id FROM user_tiles WHERE tile_id = ?', [req.params.id]);
        const authorized = new Set(rows.map(r => Number(r.user_id)));
        res.json(users.map(u => ({ ...u, authorized: authorized.has(Number(u.id)) })));
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des autorisations', error: error.message });
    }
});

app.put('/api/tiles/:id/users', authenticateAdmin, async (req, res) => {
    const { users } = req.body;
    if (!Array.isArray(users)) {
        return res.status(400).json({ message: 'users doit être un tableau d\'identifiants utilisateurs' });
    }
    try {
        await db.run('DELETE FROM user_tiles WHERE tile_id = ?', [req.params.id]);
        for (const userId of users) {
            await db.run('INSERT OR IGNORE INTO user_tiles (user_id, tile_id) VALUES (?, ?)', [userId, req.params.id]);
        }
        res.json({ message: 'Autorisations de la tuile mises à jour avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la mise à jour des autorisations', error: error.message });
    }
});

// Links Routes
app.post('/api/tiles/:tileId/links', authenticateAdmin, async (req, res) => {
    try {
        const { label, url, is_internal } = req.body;
        if (!label || !url) return res.status(400).json({ message: 'Libellé et URL du lien requis' });
        const result = await db.run('INSERT INTO tile_links (tile_id, label, url, is_internal) VALUES (?, ?, ?, ?)', [req.params.tileId, label, url, is_internal ? 1 : 0]);
        res.json({ id: result.lastID });
    } catch (error) {
        console.error('POST /api/tiles/:tileId/links', error);
        res.status(500).json({ message: 'Erreur lors de l\'ajout du lien', error: error.message });
    }
});

app.delete('/api/links/:id', authenticateAdmin, async (req, res) => {
    try {
        await db.run('DELETE FROM tile_links WHERE id = ?', [req.params.id]);
        res.json({ message: 'Link deleted' });
    } catch (error) {
        console.error('DELETE /api/links/:id', error);
        res.status(500).json({ message: 'Erreur lors de la suppression du lien', error: error.message });
    }
});

// User Tile Order Management
const ensureUserTileOrderTable = async () => {
    try {
        try { await pgDb.run(`ALTER TABLE hub.user_tile_order DROP CONSTRAINT IF EXISTS user_tile_order_user_id_fkey`); } catch (e) {}
        try { await pgDb.run(`ALTER TABLE hub.user_tile_order DROP CONSTRAINT IF EXISTS hub_user_tile_order_user_id_fkey`); } catch (e) {}
        try { await pgDb.run(`ALTER TABLE hub.user_tile_order DROP CONSTRAINT IF EXISTS fk_user_tile_order_user`); } catch (e) {}
        await pgDb.run(`
            CREATE TABLE IF NOT EXISTS hub.user_tile_order (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL,
                tile_id INTEGER NOT NULL,
                position INTEGER NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(user_id, tile_id)
            )
        `);
    } catch (e) {
        console.error('[USER TILE ORDER] Table creation error:', e.message);
    }
};

app.get('/api/user-tile-order', authenticateJWT, async (req, res) => {
    try {
        await ensureUserTileOrderTable();
        const orders = await pgDb.all(
            `SELECT tile_id, position FROM hub.user_tile_order
             WHERE user_id = $1
             ORDER BY position ASC`,
            [req.user.id]
        );
        res.json(orders);
    } catch (error) {
        console.error('[USER TILE ORDER] Error fetching user tile order:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération de l\'ordre des tuiles', error: error.message });
    }
});

app.post('/api/user-tile-order', authenticateJWT, async (req, res) => {
    try {
        const { tileOrder } = req.body; // array of tile ids
        if (!Array.isArray(tileOrder)) {
            return res.status(400).json({ message: 'tileOrder doit être un tableau' });
        }

        // Supprimer l'ancien ordre utilisateur
        await pgDb.run('DELETE FROM hub.user_tile_order WHERE user_id = $1', [req.user.id]);

        // Insérer le nouvel ordre
        for (let i = 0; i < tileOrder.length; i++) {
            await pgDb.run(
                'INSERT INTO hub.user_tile_order (user_id, tile_id, position) VALUES ($1, $2, $3)',
                [req.user.id, tileOrder[i], i]
            );
        }

        res.json({ message: 'Ordre des tuiles sauvegardé' });
    } catch (error) {
        console.error('[USER TILE ORDER] Error saving user tile order:', error);
        res.status(500).json({ message: 'Erreur lors de la sauvegarde de l\'ordre des tuiles', error: error.message });
    }
});

// Dashboard columns preference
app.get('/api/user-prefs/dashboard-columns', authenticateJWT, async (req, res) => {
    try {
        const row = await pgDb.get(
            'SELECT dashboard_columns FROM hub.user_prefs WHERE username = $1',
            [req.user.username]
        );
        res.json({ columns: row?.dashboard_columns ?? 3 });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.patch('/api/user-prefs/dashboard-columns', authenticateJWT, async (req, res) => {
    try {
        const { columns } = req.body;
        const c = parseInt(columns, 10);
        if (![3, 4, 5].includes(c)) {
            return res.status(400).json({ error: 'Le nombre de colonnes doit être 3, 4 ou 5' });
        }
        await pool.query(
            `INSERT INTO hub.user_prefs (username, dashboard_columns, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (username) DO UPDATE SET dashboard_columns = EXCLUDED.dashboard_columns, updated_at = NOW()`,
            [req.user.username, c]
        );
        res.json({ columns: c });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Thème visuel (mode sombre) — préférence retenue par utilisateur, partagée
// entre le DSI Hub et le Magasin d'Applications (même clé `username`).
app.get('/api/user-prefs/theme', authenticateJWT, async (req, res) => {
    try {
        const row = await pgDb.get(
            'SELECT theme FROM hub.user_prefs WHERE username = $1',
            [req.user.username]
        );
        res.json({ theme: row?.theme ?? null });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.patch('/api/user-prefs/theme', authenticateJWT, async (req, res) => {
    try {
        const { theme } = req.body;
        if (!['light', 'dark'].includes(theme)) {
            return res.status(400).json({ error: "Le thème doit être 'light' ou 'dark'" });
        }
        await pool.query(
            `INSERT INTO hub.user_prefs (username, theme, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (username) DO UPDATE SET theme = EXCLUDED.theme, updated_at = NOW()`,
            [req.user.username, theme]
        );
        res.json({ theme });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Import Budget Lines from Excel

// Import Invoices from Excel

// Import Orders from Excel


// Users Management API
// Middleware to update last activity
const updateLastActivity = async (req, res, next) => {
    if (req.user && req.user.username) {
        try {
            await db.run("UPDATE users SET last_activity = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE username = ?", [req.user.username]);
        } catch (e) {
            console.error('Error updating last activity:', e);
        }
        try {
            await pgDb.run("UPDATE users SET last_activity = TO_CHAR(NOW(), 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') WHERE username = $1", [req.user.username]);
        } catch (e) {
            console.error('Error updating pg last activity:', e);
        }
    }
    next();
};

app.use(updateLastActivity);

app.get('/api/users', authenticateAdmin, async (req, res) => {
    try {
        const users = await db.all('SELECT id, username, role, is_approved, last_activity, service_code, service_complement, email, displayName FROM users');
        const userTiles = await db.all('SELECT user_id, tile_id FROM user_tiles');

        const tileMap = {};
        userTiles.forEach(ut => {
            const uid = ut.user_id.toString();
            if (!tileMap[uid]) tileMap[uid] = [];
            tileMap[uid].push(Number(ut.tile_id));
        });

        users.forEach(u => {
            const uid = u.id.toString();
            u.authorized_tiles = tileMap[uid] || [];
        });

        res.json(users);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des utilisateurs', error: error.message });
    }
});

app.post('/api/users', authenticateAdmin, async (req, res) => {
    const { username, password, role, service_code, service_complement, authorized_tiles, email, displayName, ad_account } = req.body || {};
    const uname = String(username || '').trim();
    if (!uname) return res.status(400).json({ message: 'Identifiant requis' });
    // Compte Active Directory : pas de mot de passe local, l'authentification se fait dans l'AD.
    const isAdAccount = ad_account === true || ad_account === 1 || ad_account === 'true' || ad_account === '1';
    try {
        if (role === 'superadmin' && req.user.role !== 'superadmin') {
            return res.status(403).json({ message: 'Seul un super-administrateur peut attribuer ce rôle.' });
        }
        if (!isAdAccount && (!password || !String(password).trim())) {
            return res.status(400).json({ message: 'Mot de passe requis' });
        }
        const existing = await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [uname]);
        if (existing) return res.status(409).json({ message: 'Cet identifiant existe déjà' });

        // Agent ajouté depuis l'AD : on complète nom / email / service depuis l'annuaire
        // (le front peut aussi les fournir, ils sont alors prioritaires).
        let adInfo = null;
        if (isAdAccount) {
            try {
                const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
                if (adSettings && adSettings.is_enabled) {
                    const matches = await searchADUsersByQuery(uname, adSettings);
                    adInfo = (matches || []).find(m => (m.username || '').toLowerCase() === uname.toLowerCase()) || null;
                }
            } catch (e) { console.warn('[USERS] AD lookup failed:', e.message); }
        }

        const finalEmail = (email && String(email).trim()) || adInfo?.email || null;
        const finalDisplayName = (displayName && String(displayName).trim()) || adInfo?.displayName || null;
        // Même convention que le login AD : service_code ← company, service_complement ← department.
        const finalServiceCode = (service_code && String(service_code).trim()) || adInfo?.direction || null;
        const finalServiceComplement = (service_complement && String(service_complement).trim()) || adInfo?.service || null;
        const hashed = isAdAccount ? null : await bcrypt.hash(String(password).trim(), 10);
        // Login stocké en minuscules (le login AD compare sur username.toLowerCase()).
        const login = uname.toLowerCase();

        const result = await db.run(
            `INSERT INTO users (username, password, role, is_approved, service_code, service_complement, email, displayName)
             VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
            [login, hashed, role || 'user', finalServiceCode, finalServiceComplement, finalEmail, finalDisplayName]
        );
        const userId = result.lastID;
        if (Array.isArray(authorized_tiles) && authorized_tiles.length > 0) {
            for (const tileId of authorized_tiles) {
                await db.run('INSERT INTO user_tiles (user_id, tile_id) VALUES (?, ?)', [userId, tileId]);
            }
        }
        // Miroir dans hub.users (PostgreSQL) pour les modules métier qui s'y rattachent.
        try {
            // Réutilise la casse existante pour ne pas créer de doublon (pas d'index lower(username)).
            const existingPg = await pgDb.get('SELECT username FROM hub.users WHERE LOWER(username) = LOWER($1)', [login]);
            const pgUsername = existingPg?.username || login;
            await pgDb.run(
                `INSERT INTO hub.users (username, displayname, email, role, service_code, service_complement, is_approved)
                 VALUES ($1, $2, $3, $4, $5, $6, 1)
                 ON CONFLICT (username) DO UPDATE SET
                   displayname = COALESCE(NULLIF(EXCLUDED.displayname, ''), hub.users.displayname),
                   email = COALESCE(NULLIF(EXCLUDED.email, ''), hub.users.email),
                   service_code = COALESCE(NULLIF(EXCLUDED.service_code, ''), hub.users.service_code),
                   service_complement = COALESCE(NULLIF(EXCLUDED.service_complement, ''), hub.users.service_complement)`,
                [pgUsername, finalDisplayName, finalEmail, role || 'user', finalServiceCode, finalServiceComplement]
            );
        } catch (e) { console.warn('[USERS] hub.users mirror failed:', e.message); }

        res.json({ id: userId, username: login, email: finalEmail, displayName: finalDisplayName, ad_account: isAdAccount });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la création', error: error.message });
    }
});

app.put('/api/users/:id', authenticateAdmin, async (req, res) => {
    const { role, is_approved, service_code, service_complement, password } = req.body;
    try {
        // Only superadmin can assign superadmin role
        if (role === 'superadmin' && req.user.role !== 'superadmin') {
            return res.status(403).json({ message: 'Seul un super-administrateur peut attribuer ce rôle.' });
        }
        if (password && password.trim()) {
            const hashedPassword = await bcrypt.hash(password.trim(), 10);
            await db.run(
                'UPDATE users SET role = ?, is_approved = ?, service_code = ?, service_complement = ?, password = ? WHERE id = ?',
                [role, is_approved, service_code, service_complement, hashedPassword, req.params.id]
            );
        } else {
            await db.run(
                'UPDATE users SET role = ?, is_approved = ?, service_code = ?, service_complement = ? WHERE id = ?',
                [role, is_approved, service_code, service_complement, req.params.id]
            );
        }
        res.json({ message: 'Utilisateur mis à jour avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la mise à jour', error: error.message });
    }
});

app.put('/api/users/:id/tiles', authenticateAdmin, async (req, res) => {
    const { tiles } = req.body;
    console.log(`[SAVE TILES] user=${req.params.id} tiles=${JSON.stringify(tiles)}`);
    try {
        await db.run('DELETE FROM user_tiles WHERE user_id = ?', [req.params.id]);
        console.log(`[SAVE TILES] Deleted existing tiles for user ${req.params.id}`);

        if (Array.isArray(tiles) && tiles.length > 0) {
            for (const tileId of tiles) {
                await db.run('INSERT INTO user_tiles (user_id, tile_id) VALUES (?, ?)', [req.params.id, tileId]);
            }
        }
        res.json({ message: 'Tuiles autorisées mises à jour avec succès' });
    } catch (error) {
        console.error('Erreur save tiles:', error);
        res.status(500).json({ message: 'Erreur lors de la mise à jour des tuiles', error: error.message });
    }
});

// PMO Management API
app.get('/api/admin/pmo/list', authenticateAdmin, async (req, res) => {
    try {
        const pmos = await db.all('SELECT u.id, u.username FROM users u JOIN user_tiles ut ON u.id = ut.user_id WHERE ut.tile_id = 24');
        res.json(pmos);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des PMO', error: error.message });
    }
});

app.post('/api/admin/pmo/toggle', authenticateAdmin, async (req, res) => {
    try {
        const { username, is_pmo } = req.body;
        const user = await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [username]);
        if (!user) {
            return res.status(404).json({ message: 'Utilisateur non trouvé' });
        }
        if (is_pmo) {
            await db.run('INSERT OR IGNORE INTO user_tiles (user_id, tile_id) VALUES (?, 24)', [user.id]);
        } else {
            await db.run('DELETE FROM user_tiles WHERE user_id = ? AND tile_id = 24', [user.id]);
        }
        res.json({ message: 'Statut PMO mis à jour avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la mise à jour du statut PMO', error: error.message });
    }
});

// Manager Management API (Calendrier DSI)
app.get('/api/admin/manager/list', authenticateAdmin, async (req, res) => {
    try {
        const managers = await pgDb.all(
            `SELECT u.id, u.username FROM hub.users u
             JOIN hub.calendrier_managers cm ON u.id = cm.user_id
             ORDER BY u.username ASC`
        );
        res.json(managers);
    } catch (error) {
        console.error('[MANAGERS] Error fetching managers:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des managers', error: error.message });
    }
});

app.post('/api/admin/manager/toggle', authenticateAdmin, async (req, res) => {
    try {
        const { username, is_manager } = req.body;

        // Get user from PostgreSQL
        let user = await pgDb.get(
            'SELECT id FROM hub.users WHERE LOWER(username) = LOWER($1)',
            [username]
        );

        // If user doesn't exist in hub.users and we're trying to add as manager,
        // search in AD and create the user if found
        if (!user && is_manager) {
            try {
                const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
                if (adSettings && adSettings.is_enabled) {
                    const adResults = await searchADUsersByQuery(username, adSettings);
                    const adUser = adResults.find(u => u.username.toLowerCase() === username.toLowerCase());

                    if (adUser) {
                        // Create user in hub.users
                        const result = await pgDb.run(
                            `INSERT INTO hub.users (username, displayName, email, role)
                             VALUES ($1, $2, $3, 'user')
                             ON CONFLICT (username) DO UPDATE SET displayName = $2, email = $3
                             RETURNING id`,
                            [username.toLowerCase(), adUser.displayName || username, adUser.email || '']
                        );
                        user = { id: result.lastID || result.id };
                    }
                }
            } catch (e) {
                console.error('[MANAGERS] Error searching AD:', e);
            }
        }

        if (!user) {
            return res.status(404).json({ message: 'Utilisateur non trouvé dans la base ni en Active Directory' });
        }

        if (is_manager) {
            // Add as manager
            await pgDb.run(
                `INSERT INTO hub.calendrier_managers (user_id)
                 VALUES ($1)
                 ON CONFLICT (user_id) DO NOTHING`,
                [user.id]
            );
        } else {
            // Remove as manager
            await pgDb.run(
                `DELETE FROM hub.calendrier_managers WHERE user_id = $1`,
                [user.id]
            );
        }

        res.json({ message: 'Statut Manager mis à jour avec succès' });
    } catch (error) {
        console.error('[MANAGERS] Error toggling manager:', error);
        res.status(500).json({ message: 'Erreur lors de la mise à jour du statut Manager', error: error.message });
    }
});

app.delete('/api/users/:id', authenticateAdmin, async (req, res) => {
    try {
        const id = req.params.id;
        // Empêcher de supprimer son propre compte
        if (parseInt(id) === req.user.id) {
            return res.status(400).json({ message: "Vous ne pouvez pas supprimer votre propre compte administrateur." });
        }
        await db.run('DELETE FROM users WHERE id = ?', [id]);
        res.json({ message: 'Utilisateur supprimé avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la suppression de l\'utilisateur', error: error.message });
    }
});

// Email Templates API
app.get('/api/email-templates', authenticateAdmin, async (req, res) => {
    try {
        const templates = await db.all('SELECT id, slug as name, subject, body as content FROM email_templates');
        res.json(templates);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des modèles', error: error.message });
    }
});

app.post('/api/email-templates', authenticateAdmin, async (req, res) => {
    const { name, subject, content } = req.body;
    try {
        await db.run('INSERT INTO email_templates (slug, label, subject, body) VALUES (?, ?, ?, ?)', [name, name, subject, content]);
        res.json({ message: 'Modèle créé avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la création du modèle', error: error.message });
    }
});

app.put('/api/email-templates/:id', authenticateAdmin, async (req, res) => {
    const { name, subject, content } = req.body;
    try {
        await db.run('UPDATE email_templates SET slug = ?, label = ?, subject = ?, body = ? WHERE id = ?', [name, name, subject, content, req.params.id]);
        res.json({ message: 'Modèle mis à jour avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la mise à jour du modèle', error: error.message });
    }
});

app.delete('/api/email-templates/:id', authenticateAdmin, async (req, res) => {
    try {
        await db.run('DELETE FROM email_templates WHERE id = ?', [req.params.id]);
        res.json({ message: 'Modèle supprimé avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la suppression du modèle', error: error.message });
    }
});

// Messages API
app.get('/api/messages', authenticateAdmin, async (req, res) => {
    try {
        const messages = await db.all('SELECT * FROM messages ORDER BY code ASC');
        res.json(messages);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des messages', error: error.message });
    }
});

app.get('/api/messages/code/:code', async (req, res) => {
    try {
        const message = await db.get('SELECT * FROM messages WHERE code = ?', [req.params.code]);
        res.json(message || { content: '' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération du message', error: error.message });
    }
});

app.post('/api/messages', authenticateAdmin, async (req, res) => {
    const { code, libelle, content } = req.body;
    try {
        await db.run('INSERT INTO messages (code, libelle, content) VALUES (?, ?, ?)', [code, libelle, content]);
        res.json({ message: 'Message créé avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la création du message', error: error.message });
    }
});

app.put('/api/messages/:id', authenticateAdmin, async (req, res) => {
    const { code, libelle, content } = req.body;
    try {
        await db.run('UPDATE messages SET code = ?, libelle = ?, content = ? WHERE id = ?', [code, libelle, content, req.params.id]);
        res.json({ message: 'Message mis à jour avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la mise à jour du message', error: error.message });
    }
});

app.delete('/api/messages/:id', authenticateAdmin, async (req, res) => {
    try {
        await db.run('DELETE FROM messages WHERE id = ?', [req.params.id]);
        res.json({ message: 'Erreur lors de la suppression du message', error: error.message });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la suppression du message', error: error.message });
    }
});

// Access Requests API
app.get('/api/tiles-all', async (req, res) => {
    try {
        const tiles = await db.all('SELECT * FROM tiles ORDER BY sort_order ASC');

        // Charger les liens pour chaque tuile
        for (const tile of tiles) {
            tile.links = await db.all('SELECT * FROM tile_links WHERE tile_id = ? ORDER BY id', [tile.id]);
        }

        res.json(tiles);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des tuiles', error: error.message });
    }
});

app.post('/api/access-requests', async (req, res) => {
    const { username, requested_tiles } = req.body;
    if (!username) return res.status(400).json({ message: 'Username requis' });
    try {
        let user = await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [username]);

        // Créer l'utilisateur s'il n'existe pas (authentification : reste en SQLite)
        if (!user) {
            await db.run(
                'INSERT INTO users (username, role, is_approved) VALUES (?, ?, ?)',
                [username, 'user', 0]
            );
            user = await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [username]);
        }

        await pgDb.run(
            'INSERT INTO hub.access_requests (username, user_id, requested_tiles, status) VALUES (?, ?, ?, ?)',
            [username, user ? user.id : null, Array.isArray(requested_tiles) ? requested_tiles.join(',') : requested_tiles, 'pending']
        );
        res.json({ message: 'Demande d\'accès soumise avec succès' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la soumission de la demande', error: error.message });
    }
});

app.get('/api/admin/access-requests', authenticateAdmin, async (req, res) => {
    try {
        const requests = await pgDb.all(`
            SELECT * FROM hub.access_requests
            WHERE status = 'pending'
            ORDER BY created_at DESC
        `);
        res.json(requests);
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la récupération des demandes', error: error.message });
    }
});

app.post('/api/admin/access-requests/:id/approve', authenticateAdmin, async (req, res) => {
    try {
        const request = await pgDb.get('SELECT * FROM hub.access_requests WHERE id = ?', [req.params.id]);
        if (!request) return res.status(404).json({ message: 'Demande non trouvée' });

        await pgDb.run('UPDATE hub.access_requests SET status = ? WHERE id = ?', ['approved', req.params.id]);

        // L'authentification (users) et les autorisations (user_tiles) restent en SQLite.
        const user = request.username
            ? await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [request.username])
            : null;
        if (user) {
            await db.run('UPDATE users SET is_approved = 1 WHERE id = ?', [user.id]);
        }

        // Grant access to the specifically requested tiles
        if (request.requested_tiles && user) {
            let parsed;
            try {
                parsed = JSON.parse(request.requested_tiles);
            } catch (e) {
                parsed = request.requested_tiles.split(',').map(id => parseInt(id.trim(), 10)).filter(id => !isNaN(id));
            }
            const tileIds = Array.isArray(parsed) ? parsed : [parsed];
            for (const tileId of tileIds) {
                await db.run('INSERT OR IGNORE INTO user_tiles (user_id, tile_id) VALUES (?, ?)', [user.id, tileId]);
            }
        }

        res.json({ message: 'Demande approuvée et accès accordés' });
    } catch (error) {
        console.error('[ACCESS-REQUESTS] Approve error:', error);
        res.status(500).json({ message: 'Erreur lors de l\'approbation', error: error.message });
    }
});

app.post('/api/admin/access-requests/:id/reject', authenticateAdmin, async (req, res) => {
    try {
        await pgDb.run('UPDATE hub.access_requests SET status = ? WHERE id = ?', ['rejected', req.params.id]);
        res.json({ message: 'Demande rejetée' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors du rejet', error: error.message });
    }
});

app.get('/api/import-logs', authenticateJWT, async (req, res) => {
    const logs = await pgDb.all('SELECT * FROM hub.import_logs ORDER BY imported_at DESC');
    res.json(logs);
});

// M57 Plan API
app.get('/api/m57-plan', authenticateJWT, async (req, res) => {
    const plan = await pgDb.all('SELECT * FROM finance.m57_plan ORDER BY code');
    res.json(plan);
});

app.post('/api/m57-plan', authenticateAdminOrFinances, async (req, res) => {
    const { code, label, section, type } = req.body;
    try {
        const result = await pgDb.run(
            'INSERT INTO finance.m57_plan (code, label, section, type) VALUES (?, ?, ?, ?)',
            [code, label, section, type]
        );
        res.json({ id: result.lastID, message: 'Code ajouté au référentiel' });
    } catch (error) {
        res.status(500).json({ message: "Erreur lors de l'ajout", error: error.message });
    }
});

app.put('/api/m57-plan/:id', authenticateAdminOrFinances, async (req, res) => {
    const { code, label, section } = req.body;
    try {
        await pgDb.run(
            'UPDATE finance.m57_plan SET code = ?, label = ?, section = ? WHERE id = ?',
            [code, label, section, req.params.id]
        );
        res.json({ message: 'Référentiel mis à jour' });
    } catch (error) {
        res.status(500).json({ message: 'Erreur lors de la mise à jour', error: error.message });
    }
});

// Telecom Routes
// Telecom Module
const telecomRouter = require('./modules/telecom/telecom.routes');
app.use('/api/telecom', telecomRouter);

// Column Settings API
app.get('/api/column-settings/:page', authenticateJWT, async (req, res) => {
    try {
        const page = req.params.page;

        // 1. Récupérer les colonnes réelles de la source
        let realCols = [];
        if (page === 'orders') {
            try {
                const pgCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'oracle' AND table_name = 'gf_oracle_commande' ORDER BY ordinal_position");
                realCols = pgCols.rows.map(r => r.column_name);
            } catch (e) { realCols = []; }
        } else if (page === 'tiers') {
            try {
                const pgCols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'oracle' AND table_name = 'gf_oracle_tiers' ORDER BY ordinal_position");
                realCols = pgCols.rows.map(r => r.column_name);
            } catch (e) { realCols = []; }
        } else {
            // Pages historiques éventuelles : liste des colonnes depuis SQLite si la
            // table existe encore (les tables migrées vers Postgres ne sont plus là,
            // l'erreur est simplement ignorée).
            try {
                const info = await db.all(`PRAGMA table_info(${page})`);
                realCols = info.map(c => c.name);
            } catch (e) { }
        }

        // 2. NETTOYAGE : Supprimer les colonnes qui n'existent plus en base
        //    Only cleanup if we got real columns AND there are already settings for this page
        const existingSettings = await db.all('SELECT COUNT(*) as cnt FROM column_settings WHERE page = ?', [page]);
        const hasExistingSettings = existingSettings[0]?.cnt > 0;

        if (realCols.length > 0 && hasExistingSettings) {
            const placeholders = realCols.map(() => '?').join(',');
            await db.run(`DELETE FROM column_settings WHERE page = ? AND column_key NOT IN (${placeholders}, 'operation_label', 'actions')`, [page, ...realCols]);
        }

        // 3. Ajouter les nouvelles sans écraser les labels existants
        if (realCols.length > 0) {
            for (const col of realCols) {
                if (!['id', 'operation_id', 'budgetId', 'order_number', 'amount_ht', 'date'].includes(col)) {
                    await db.run('INSERT OR IGNORE INTO column_settings (page, column_key, label, is_visible) VALUES (?, ?, ?, 1)', [page, col, col]);
                }
            }
        }

        const settings = await db.all('SELECT * FROM column_settings WHERE page = ? ORDER BY display_order ASC, id ASC', [page]);
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching column settings', error: error.message });
    }
});

app.post('/api/column-settings/:page/bulk', authenticateJWT, async (req, res) => {
    const { page } = req.params;
    const settings = req.body;
    try {
        await db.run('BEGIN TRANSACTION');
        for (const col of settings) {
            await db.run(`
                UPDATE column_settings 
                SET label = ?, is_visible = ?, display_order = ?, color = ?, is_bold = ?, is_italic = ? 
                WHERE page = ? AND column_key = ?`,
                [col.label, col.is_visible, col.display_order, col.color, col.is_bold, col.is_italic, page, col.column_key]
            );
        }
        await db.run('COMMIT');
        res.json({ message: 'Settings updated' });
    } catch (error) {
        await db.run('ROLLBACK');
        res.status(500).json({ message: 'Error updating settings' });
    }
}); app.post('/api/column-settings/:page', authenticateAdminOrFinances, async (req, res) => {
    const { column_key, label, is_visible, display_order, color, is_bold, is_italic } = req.body;
    try {
        await db.run(
            `INSERT INTO column_settings (page, column_key, label, is_visible, display_order, color, is_bold, is_italic) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [req.params.page, column_key, label, is_visible, display_order, color, is_bold, is_italic]
        );
        res.json({ message: 'Setting saved' });
    } catch (error) {
        res.status(500).json({ message: 'Error saving setting' });
    }
});

app.post('/api/column-settings/:page/bulk', authenticateAdminOrFinances, async (req, res) => {
    const settings = req.body;
    const page = req.params.page;
    try {
        await db.run('BEGIN TRANSACTION');
        for (const s of settings) {
            await db.run(
                `UPDATE column_settings SET label = ?, is_visible = ?, display_order = ?, color = ?, is_bold = ?, is_italic = ? 
                 WHERE page = ? AND column_key = ?`,
                [s.label, s.is_visible, s.display_order, s.color, s.is_bold, s.is_italic, page, s.column_key]
            );
        }
        await db.run('COMMIT');
        res.json({ message: 'Settings updated' });
    } catch (error) {
        await db.run('ROLLBACK');
        res.status(500).json({ message: 'Error updating settings' });
    }
});

// Attachments API
app.get('/api/attachments/:type/:id', authenticateJWT, async (req, res) => {
    const { type, id } = req.params;
    try {
        const attachments = await pgDb.all(
            'SELECT * FROM hub.attachments WHERE target_type = ? AND target_id = ? ORDER BY uploaded_at DESC',
            [type, id]
        );
        res.json(attachments);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching attachments' });
    }
});

app.post('/api/attachments/upload', authenticateJWT, upload.single('file'), async (req, res) => {
    const { target_type, target_id } = req.body;
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

    try {
        // Normalisation du chemin pour la base de données (toujours avec des slashes /)
        let relativePath = req.file.path.replace(__dirname, '').replace(/\\/g, '/');
        if (relativePath.startsWith('/')) relativePath = relativePath.substring(1);

        // Supprimer l'ancien fichier s'il existe (remplacement)
        const existing = await pgDb.get('SELECT file_path FROM hub.attachments WHERE target_type = ? AND target_id = ?', [target_type, target_id]);
        if (existing) {
            const oldPath = path.join(__dirname, existing.file_path);
            if (fs.existsSync(oldPath)) {
                try {
                    fs.unlinkSync(oldPath);
                } catch (e) {
                    console.error('Failed to delete old attachment file:', e.message);
                }
            }
            await pgDb.run('DELETE FROM hub.attachments WHERE target_type = ? AND target_id = ?', [target_type, target_id]);
        }

        await pgDb.run(
            'INSERT INTO hub.attachments (target_type, target_id, file_path, original_name, mimetype, size, username) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [target_type, target_id, relativePath, req.file.originalname, req.file.mimetype, req.file.size, req.user?.username || null]
        );
        res.json({ message: 'Upload réussi' });
    } catch (error) {
        console.error('Upload Error:', error);
        res.status(500).json({ message: 'Error uploading attachment', error: error.message });
    }
});

// MagApp icon upload with error handling
app.post('/api/magapp/upload-icon', authenticateMagappControl, (req, res, next) => {
    upload.single('icon')(req, res, (err) => {
        if (err instanceof multer.MulterError) {
            console.error('[MAGAPP] Multer error:', err);
            return res.status(400).json({ message: `Upload error: ${err.message}` });
        } else if (err) {
            console.error('[MAGAPP] Upload error:', err);
            return res.status(500).json({ message: `Upload error: ${err.message}` });
        }
        next();
    });
}, async (req, res) => {
    if (!req.file) {
        console.log('[MAGAPP] No file provided in request');
        return res.status(400).json({ message: 'Aucun fichier' });
    }
    console.log(`[MAGAPP] Icon uploaded: ${req.file.filename} to ${req.file.destination}`);
    res.json({ url: '/img/' + req.file.filename });
});

app.get('/api/attachments/:id/recipients', authenticateJWT, async (req, res) => {
    try {
        const attachment = await pgDb.get('SELECT * FROM hub.attachments WHERE id = ?', [req.params.id]);
        if (!attachment) return res.status(404).json({ message: 'Pièce jointe non trouvée' });

        if (attachment.target_type !== 'order') {
            return res.status(400).json({ message: 'Seules les commandes peuvent être envoyées aux tiers' });
        }

        // Trouver le fournisseur associé à cette commande via PostgreSQL
        let tierNom = '';
        try {
            const pgOrder = await pool.query(`SELECT * FROM oracle.gf_oracle_commande WHERE commande_commande = $1 OR "COMMANDE_COMMANDE" = $1 LIMIT 1`, [attachment.target_id]);
            if (pgOrder.rows.length > 0) {
                tierNom = findVal(pgOrder.rows[0], ['servicefi_libelle', 'SERVICEFI_LIBELLE', 'fournisseur', 'provider']);
            }
        } catch (e) {
            console.error('Order lookup failed:', e.message);
        }
        if (!tierNom) {
            return res.status(404).json({ message: 'Commande non trouvée ou fournisseur inconnu' });
        }

        // Trouver le tiers par son nom (via PG oracle)
        const pgTier = await pool.query('SELECT "TIERS_TIERS" FROM oracle.gf_oracle_tiers WHERE TRIM(UPPER("TIERS_POBJ_EXTRACT_2")) = TRIM(UPPER($1))', [tierNom]);
        const tierCode = pgTier.rows.length > 0 ? pgTier.rows[0].TIERS_TIERS.trim() : null;
        if (!tierCode) {
            return res.status(404).json({ message: `Le tiers "${tierNom}" n'existe pas dans la base des tiers.` });
        }

        // Trouver les contacts destinataires (table locale Postgres)
        const contacts = await pgDb.all('SELECT * FROM hub.contacts WHERE tier_code = ? AND is_order_recipient = TRUE', [tierCode]);
        res.json(contacts);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching recipients', error: error.message });
    }
});

app.post('/api/attachments/:id/send-order', authenticateJWT, async (req, res) => {
    try {
        const attachment = await pgDb.get('SELECT * FROM hub.attachments WHERE id = ?', [req.params.id]);
        if (!attachment) return res.status(404).json({ message: 'Pièce jointe non trouvée' });

        const filePath = path.join(__dirname, attachment.file_path);
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ message: 'Fichier physique introuvable sur le serveur' });
        }

        // Trouver le fournisseur associé via PostgreSQL
        let tierNom = '';
        try {
            const pgOrder = await pool.query(`SELECT * FROM oracle.gf_oracle_commande WHERE commande_commande = $1 OR "COMMANDE_COMMANDE" = $1 LIMIT 1`, [attachment.target_id]);
            if (pgOrder.rows.length > 0) {
                tierNom = findVal(pgOrder.rows[0], ['servicefi_libelle', 'SERVICEFI_LIBELLE', 'fournisseur', 'provider']);
            }
        } catch (e) {
            console.error('Order lookup failed:', e.message);
        }
        if (!tierNom) return res.status(404).json({ message: 'Fournisseur introuvable' });

        const pgTier = await pool.query('SELECT "TIERS_TIERS" FROM oracle.gf_oracle_tiers WHERE TRIM(UPPER("TIERS_POBJ_EXTRACT_2")) = TRIM(UPPER($1))', [tierNom]);
        const tierCode = pgTier.rows.length > 0 ? pgTier.rows[0].TIERS_TIERS.trim() : null;
        if (!tierCode) return res.status(404).json({ message: 'Tiers introuvable' });

        const contacts = await pgDb.all('SELECT * FROM hub.contacts WHERE tier_code = ? AND is_order_recipient = TRUE', [tierCode]);
        const validEmails = contacts.map(c => c.email).filter(e => e && e.includes('@'));

        if (validEmails.length === 0) {
            return res.status(400).json({ message: 'Aucun email valide trouvé pour les destinataires' });
        }

        // Préparation du mail
        const s = await db.get('SELECT * FROM mail_settings WHERE id = 1');
        if (!s) throw new Error("Paramètres mail non configurés");

        if (s.global_enable == 0 || s.global_enable === false) {
            console.log(`[MAIL SYSTEM] Envoi global désactivé. Bon de commande ignoré pour: ${validEmails.join(', ')}`);
            return res.status(503).json({ message: 'Envoi désactivé globalement' });
        }

        const transporter = nodemailer.createTransport(
            new brevoTransport({ apiKey: s.smtp_pass })
        );

        const subject = `Bon de Commande Ivry - ${attachment.target_id}`;
        const content = `
            <p>Bonjour,</p>
            <p>Veuillez trouver ci-joint le bon de commande <strong>${attachment.target_id}</strong>.</p>
            <p>Cordialement,<br>${req.user.username}<br>DSI Ville d'Ivry-sur-Seine</p>
        `;
        const html = s.template_html.replace('{{content}}', content);

        await transporter.sendMail({
            from: `"${s.sender_name}" <${s.sender_email}>`,
            to: validEmails.join(', '),
            subject,
            html,
            attachments: [
                {
                    filename: attachment.original_name,
                    path: filePath
                }
            ]
        });

        res.json({ message: `Commande envoyée avec succès à ${validEmails.length} destinataire(s)` });
    } catch (error) {
        console.error('Send Order Error:', error);
        res.status(500).json({ message: "Erreur lors de l'envoi", error: error.message });
    }
});

app.delete('/api/attachments/:id', authenticateJWT, async (req, res) => {
    try {
        const attachment = await pgDb.get('SELECT * FROM hub.attachments WHERE id = ?', [req.params.id]);
        if (!attachment) return res.status(404).json({ message: 'Pièce jointe non trouvée' });

        const filePath = path.join(__dirname, attachment.file_path);
        if (fs.existsSync(filePath)) {
            try {
                fs.unlinkSync(filePath);
            } catch (e) {
                console.error('Failed to delete attachment file:', e.message);
            }
        }

        await pgDb.run('DELETE FROM hub.attachments WHERE id = ?', [req.params.id]);
        res.json({ message: 'Pièce jointe supprimée' });
    } catch (error) {
        res.status(500).json({ message: 'Error deleting attachment', error: error.message });
    }
});

// Helper Mail
async function sendMail(to, subject, content, extraAttachments = [], source = 'system', options = {}) {
    let _logStatus = 'sent';
    let _logError = null;
    let _skipped = false;
    try {
    const s = await db.get('SELECT * FROM mail_settings WHERE id = 1');
    if (!s) throw new Error("Paramètres mail non configurés");

    // Check if emails are globally disabled
    console.log(`[MAIL-DEBUG] global_enable=${s.global_enable} (${typeof s.global_enable}), check=${s.global_enable == 0 || s.global_enable === false}, to=${to}, subject=${subject}`);
    if (s.global_enable == 0 || s.global_enable === false) {
        console.log(`[MAIL SYSTEM] Envoi global désactivé. Mail ignoré pour: ${to}`);
        _skipped = true;
        throw new Error('Envoi désactivé globalement (global_enable=0)');
    }

    if (!s.sender_email && !(options && options.fromEmail)) {
        throw new Error("L'adresse email de l'expéditeur n'est pas configurée (Paramètres > Mail)");
    }
    // Certains modules (ex. consommables) doivent écrire depuis leur propre
    // boîte fonctionnelle : on autorise une surcharge ponctuelle de l'expéditeur.
    const fromEmail = (options && options.fromEmail) || s.sender_email;
    const fromName = (options && options.fromName) || s.sender_name || 'DSI Hub';

    let html;
    if (options && options.rawHtml) {
        // HTML fourni tel quel (pas de gabarit DSI Hub) — utilisé par la PDFothèque.
        html = content;
    } else {
        // « word-break: break-all » dans le gabarit coupait les mots n'importe où
        // (« périod e », « r ésolu ») : on ne coupe que les mots trop longs (URL…).
        let htmlTemplate = (s.template_html || '{{content}}').replace(/word-break\s*:\s*break-all/gi, 'word-break: normal');
        html = htmlTemplate
            .replaceAll('{{content}}', content)
            .replaceAll('{{footerColor}}', s.footer_color || '#2563eb')
            .replaceAll('{{footer1}}', s.footer1 || "VILLE D'IVRY-SUR-SEINE")
            .replaceAll('{{footer2}}', s.footer2 || "Hôtel de Ville — Esplanade Georges Marrane")
            .replaceAll('{{footer3}}', s.footer3 || '94200 Ivry-sur-Seine');
    }

    const attachments = [];

    // Embed magapp images as CID attachments
    // Le template peut référencer l'image en chemin relatif ("logo_dsi.png") ou en URL absolue
    // (ex: "http://localhost:3001/img/logo_dsi.png") — on remplace toutes les formes rencontrées.
    const imageFiles = ['logo_dsi.png', 'Ivry.png'];
    for (const filename of imageFiles) {
        const refs = [filename, `http://localhost:3001/img/${filename}`, `/img/${filename}`];
        const matchedRef = refs.find(r => html.includes(r));
        if (matchedRef) {
            const imgPath = path.join(__dirname, 'magapp_img', filename);
            if (fs.existsSync(imgPath)) {
                const cid = path.parse(filename).name;
                refs.forEach(r => { html = html.split(r).join(`cid:${cid}`); });
                attachments.push({
                    filename: filename,
                    content: fs.readFileSync(imgPath).toString('base64'),
                    cid: cid
                });
            }
        }
    }

    // Dynamic Base64 extraction to CID - Robust regex for quotes
    const base64Regex = /src=["']data:(image\/[a-zA-Z+]*);base64,([^"']+)["']/g;
    let match;
    let imgCounter = 1;
    const matches = [];
    
    // Scan all base64 images
    while ((match = base64Regex.exec(html)) !== null) {
        matches.push({ full: match[0], mime: match[1], data: match[2] });
    }

    matches.forEach(m => {
        const ext = m.mime.split('/')[1] || 'png';
        const cid = `img_cid_${imgCounter}`;
        
        // Replace the whole src="..." attribute
        const newSrc = `src="cid:${cid}"`;
        html = html.split(m.full).join(newSrc);
        
        attachments.push({
            filename: `image_${imgCounter}.${ext}`,
            content: m.data,
            cid: cid
        });
        imgCounter++;
    });

    for (const ext of extraAttachments) {
        attachments.push(ext);
    }

    console.log(`[MAIL] Préparation envoi pour ${to}. Sujet: ${subject}. Pièces jointes: ${attachments.length}`);

    // Use API if explicitly requested OR fallback if SMTP is chosen but not fully configured
    if (s.use_api === 1 || s.use_api === true || (!s.smtp_host && (s.api_key || s.smtp_pass))) {
        let apiKey = (s.api_key || s.smtp_pass || '').trim();
        if (!apiKey) {
            throw new Error("Clé API Brevo manquante ou vide (Paramètres > Mail)");
        }
        
        const apiUrl = s.api_url || 'https://api.brevo.com/v3/smtp/email';
        
        const payload = {
            sender: { name: fromName, email: fromEmail },
            to: (Array.isArray(to) ? to : [to]).map(email => ({ email })),
            ...(options && options.cc && options.cc.length ? { cc: options.cc.map(email => ({ email })) } : {}),
            ...(options && options.replyTo ? { replyTo: options.replyTo } : {}),
            subject: subject,
            htmlContent: html,
            attachment: attachments.map(a => {
                const item = { content: a.content, name: a.filename };
                if (a.cid) item.contentId = `<${a.cid}>`;
                return item;
            })
        };

        const config = {
            headers: {
                'api-key': apiKey,
                'Content-Type': 'application/json',
                'Accept': 'application/json'
            }
        };

        // Optionnel : Gestion du proxy si configuré
        if (s.proxy_host) {
            config.proxy = {
                host: s.proxy_host,
                port: parseInt(s.proxy_port || 80),
                protocol: 'http'
            };
        }

        try {
            const response = await axios.post(apiUrl, payload, config);
            console.log(`[MAIL] Envoi API réussi pour ${to} (ID: ${response.data.messageId})`);
        } catch (error) {
            console.error('[MAIL] Erreur API Brevo:', error.response?.data || error.message);
            const errorMsg = error.response?.data?.message || (error.response?.data?.code === 'unauthorized' ? 'Clé API invalide ou non reconnue par Brevo (401)' : error.message);
            throw new Error(`Échec de l'envoi API Brevo : ${errorMsg}`);
        }
    } else {
        // Use SMTP
        if (!s.smtp_host) throw new Error("Hôte SMTP non configuré et l'API n'est pas sélectionnée");
        
        console.log(`[MAIL] Envoi via SMTP: ${s.smtp_host}:${s.smtp_port} pour ${to}`);

        const transporterOptions = {
            host: s.smtp_host,
            port: s.smtp_port,
            secure: s.smtp_secure === 'ssl',
            auth: {
                user: s.smtp_user,
                pass: s.smtp_pass,
            },
            tls: { rejectUnauthorized: false }
        };

        // Note: Pour le proxy SMTP, il faudrait socks-proxy-agent. 
        // Ici on se concentre sur la validation standard d'abord.
        
        const transporter = nodemailer.createTransport(transporterOptions);

        const mailOptions = {
            from: `"${fromName}" <${fromEmail}>`,
            to,
            ...(options && options.cc && options.cc.length ? { cc: options.cc } : {}),
            ...(options && options.replyTo ? { replyTo: `"${options.replyTo.name || ''}" <${options.replyTo.email}>` } : {}),
            subject,
            html,
            attachments: attachments.map(a => ({
                filename: a.filename,
                content: Buffer.from(a.content, 'base64'),
                cid: a.cid // Nodemailer gère parfaitement le format MIME pour Gmail
            }))
        };

        try {
            await transporter.sendMail(mailOptions);
            console.log(`[MAIL] Envoi SMTP réussi pour ${to}`);
        } catch (error) {
            console.error('[MAIL] Échec SMTP:', error.message);
            throw new Error(`Échec de l'envoi SMTP : ${error.message}`);
        }
    }
    } catch (_e) {
        _logStatus = 'failed';
        _logError = _e.message;
        throw _e;
    } finally {
        if (!_skipped) {
            try {
                const { pool: _pgPool } = require('./shared/pg_db');
                await _pgPool.query(
                    'INSERT INTO hub.email_logs (recipient, subject, status, error_message, source) VALUES ($1, $2, $3, $4, $5)',
                    [Array.isArray(to) ? to.join(', ') : to, subject, _logStatus, _logError, source]
                );
            } catch (_le) { /* never let logging break delivery */ }
        }
    }
}


async function sendMaintenanceEmail(appId) {
    try {
        const app = await pgDb.get('SELECT * FROM magapp_apps WHERE id = ?', [appId]);
        if (!app) return;

        const subs = await pgDb.all('SELECT email FROM magapp_subscriptions WHERE app_id = ?', [appId]);
        if (subs.length === 0) return;

        const subject = `[DSI Hub] Maintenance en cours : ${app.name}`;
        const content = `
            <h2>Alerte Maintenance</h2>
            <p>L'application <strong>${app.name}</strong> est actuellement en maintenance.</p>
            <p><strong>Début :</strong> ${app.maintenance_start ? new Date(app.maintenance_start).toLocaleString('fr-FR') : 'Non spécifié'}</p>
            <p><strong>Fin estimée :</strong> ${app.maintenance_end ? new Date(app.maintenance_end).toLocaleString('fr-FR') : 'Non spécifié'}</p>
            <br>
            <p>Vous recevez ce mail car vous êtes abonné aux alertes pour cette application.</p>
        `;

        for (const sub of subs) {
            await sendMail(sub.email, subject, content);
        }
    } catch (error) {
        console.error('Error sending maintenance emails:', error);
    }
}

// =====================
// SCHEDULED SYNCS AUTOMATION
// =====================

const cron = require('node-cron');

pool.on('error', (err) => {
    console.error('[PG POOL] Erreur inattendue:', err.message);
});
pool.on('connect', () => {
    console.log('[PG POOL] Nouvelle connexion établie');
});

// GLPI n'est plus connecté (tout est interne) : la synchronisation planifiée n'est plus lancée chaque minute.
// Pour la réactiver (import historique) : variable d'environnement GLPI_SCHEDULED_SYNC=1.
if (['1', 'true', 'yes'].includes(String(process.env.GLPI_SCHEDULED_SYNC || '').toLowerCase())) {
    console.log('[SCHEDULED SYNC] Initialisation du cron...');
    cron.schedule('* * * * *', () => {
        glpiController.processScheduledSyncs();
    });
    console.log('[SCHEDULED SYNC] Cron job enregistré');
} else {
    console.log('[SCHEDULED SYNC] désactivé (GLPI non connecté ; GLPI_SCHEDULED_SYNC=1 pour réactiver)');
}

// Mentions @ : mail récapitulatif des notifications non lues, tous les jours à 20h
cron.schedule('0 20 * * *', async () => {
    try { await require('./modules/mentions/mentions.service').sendDigest(); }
    catch (e) { console.error('[MENTIONS] digest 20h:', e.message); }
}, { timezone: 'Europe/Paris' });

// Tickets : récapitulatifs quotidiens (ouverts / restés ouverts / résolus du jour).
// Vérification chaque minute ; l'heure d'envoi et les destinataires se règlent
// dans /tickets/admin → Déclencheurs. sendMail est exposé aux routes pour l'envoi de test.
app.set('sendMail', sendMail);
cron.schedule('* * * * *', async () => {
    try { await require('./modules/tickets/services/daily-recap.service').runDue(sendMail); }
    catch (e) { console.error('[DAILY RECAP]', e.message); }
}, { timezone: 'Europe/Paris' });

// KPI daily snapshot — refreshed every hour (the table is a cache, the
// upsert is idempotent). Hourly rather than once a night: a nightly cron was
// systematically missed, the server being restarted more often than that.
cron.schedule('55 * * * *', async () => {
    try {
        const ticketService = require('./modules/tickets/services/ticket.service');
        await ticketService.saveDailyKpiSnapshot();
    } catch (e) {
        console.error('[KPI HISTORY] Erreur snapshot quotidien:', e.message);
    }
}, { timezone: 'Europe/Paris' });
console.log('[KPI HISTORY] Cron snapshot enregistré (toutes les heures à H55)');



// ============================================
// RH CONTRACT RENEWALS - Module
// ============================================
contractsCtrl.setSendMail(sendMail);

// ============================================
// RENCONTRES BUDGÉTAIRES - Module
// ============================================
const { rencontresRouter, reunionRouter, directionsRouter, dirEmailsRouter } = require('./modules/rencontres/rencontres.routes');
const rencontresCtrl = require('./modules/rencontres/rencontres.controller');
rencontresCtrl.setSendMail(sendMail);
const reunionsCtrl = require('./modules/rencontres/reunions.controller');
// Inject sendMail into reunions controller
reunionsCtrl.setSendMail(sendMail);
require('./shared/magapp_alerts').setSendMail(sendMail);

app.use('/api/rencontres-budgetaires', rencontresRouter);
app.use('/api/rencontres-reunions', reunionRouter);
app.use('/api/directions-services', directionsRouter);
app.use('/api/direction-emails', dirEmailsRouter);
const revuesCtrl = require('./modules/projets/revues.controller');
revuesCtrl.setSendMail(sendMail);
app.use('/api/revues', require('./modules/projets/revues.routes'));

// Backward-compatible flat routes (frontend uses these paths)
app.delete('/api/rencontres-participants/:id', authenticateJWT, rencontresCtrl.deleteParticipant);
app.put('/api/rencontres-suivi/:id', authenticateJWT, rencontresCtrl.updateSuivi);
app.delete('/api/rencontres-suivi/:id', authenticateJWT, rencontresCtrl.deleteSuivi);
app.delete('/api/reunion-participants/:id', authenticateJWT, reunionsCtrl.deleteParticipant);
app.delete('/api/reunion-attachments/:id', authenticateJWT, reunionsCtrl.deleteAttachment);

// ============================================
// CALENDRIER DSI
// ============================================
const calendrierRouter = require('./modules/calendrier-dsi/calendrier-dsi.routes');
const calendrierCtrl = require('./modules/calendrier-dsi/calendrier-dsi.controller');
// Inject sendMail into calendrier controller
calendrierCtrl.setSendMail(sendMail);

// Sync agent services from AD (must be BEFORE the router to avoid Express pass-through issue)
app.post('/api/calendrier-dsi/agents/sync-services', authenticateJWT, async (req, res) => {
    try {
        const agents = await pool.query(`SELECT username, nom FROM hub_calendrier.agents_dsi WHERE (service IS NULL OR service = '') ORDER BY username`);
        const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
        if (!adSettings || !adSettings.is_enabled) {
            return res.status(400).json({ message: 'AD non configuré' });
        }
        const results = { total: agents.rows.length, updated: 0, errors: [] };
        for (const agent of agents.rows) {
            try {
                const user = await searchADUsersByQuery(agent.username, adSettings);
                const match = user.find(u => u.username.toLowerCase() === agent.username.toLowerCase());
                if (match && match.service) {
                    await pool.query('UPDATE hub_calendrier.agents_dsi SET service = $1 WHERE username = $2', [match.service, agent.username]);
                    results.updated++;
                }
            } catch (e) {
                results.errors.push({ username: agent.username, error: e.message });
            }
        }
        res.json(results);
    } catch (error) {
        console.error('[Agents DSI] sync-services error:', error);
        res.status(500).json({ message: error.message });
    }
});

app.use('/api/calendrier-dsi', calendrierRouter);

// ============================================
// EMAIL AUTOMATION
// ============================================
const emailAutoRouter = require('./modules/email-automation/email-automation.routes');
const emailAutoCtrl = require('./modules/email-automation/email-automation.controller');
const o365CalendarRouter = require('./modules/o365-calendar/o365-calendar.routes');
const o365CalendarCtrl = require('./modules/o365-calendar/o365-calendar.controller');
const apiKeysRouter = require('./modules/api-keys/api-keys.routes');
emailAutoCtrl.setSendMail(sendMail);

app.use('/api/admin/email-automation', emailAutoRouter);

// ============================================
// AIDE CONTEXTUELLE PAR PAGE (paramétrable dans /admin/hub > Aide)
// ============================================
app.use('/api/page-help', require('./modules/page-help/routes'));

// ============================================
// O365 CALENDAR
// ============================================
app.use('/api/admin/o365-calendar', o365CalendarRouter);

// ============================================
// API KEYS
// ============================================
app.use('/api/admin/api-keys', apiKeysRouter);
app.use('/api/admin/portails-publics', require('./modules/portails-publics/portails.routes').admin);
require('./modules/portails-publics/portails.service').demarrer();

// Interrogation en lecture seule de toutes les données (tous modules), via clé API
// de périmètre « dataquery ». Désactivé tant que DATAQUERY_ENABLED != 'true'.
app.use('/api/dataquery', require('./modules/dataquery/dataquery.routes'));
// Administration du MCP (historique des connexions et consultations, droits par agent).
app.use('/api/admin/dataquery', require('./modules/dataquery/dataquery.admin.routes'));
// Supervision externe : indicateurs de santé du SI (feux) relayés en DMZ par chat.ivry94.fr/supext.
// Clé API de périmètre « supext » exclusivement (cf. modules/supext).
app.use('/api/supext', require('./modules/supext/supext.routes'));

// Cron: auto-sync O365 calendars every 30 minutes
cron.schedule('*/30 * * * *', async () => {
    try {
        const result = await o365CalendarCtrl.syncAllEnabled();
        console.log(`[O365 AUTO-SYNC] Done: ${result.synced} synced, ${result.errors} errors`);
    } catch (e) {
        console.error('[O365 AUTO-SYNC] Cron error:', e.message);
    }
});
console.log('[O365 AUTO-SYNC] Cron job registered (every 30 min)');

// Cron: every minute, check and run due automations
cron.schedule('* * * * *', async () => {
    try {
        const automations = await pgDb.all('SELECT * FROM email_automations WHERE enabled = 1');
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        const day = now.getDay();

        for (const a of automations) {
            let shouldRun = false;

            if (a.frequency.startsWith('daily:')) {
                const [, fhh, fmm] = a.frequency.match(/daily:(\d{2}):(\d{2})/) || [];
                shouldRun = (hh === fhh && mm === fmm);
            } else if (a.frequency.startsWith('weekly:')) {
                const [, fday, fhh, fmm] = a.frequency.match(/weekly:(\d):(\d{2}):(\d{2})/) || [];
                shouldRun = (String(day) === fday && hh === fhh && mm === fmm);
            } else if (a.frequency.startsWith('every:')) {
                const interval = parseInt(a.frequency.match(/every:(\d+)/)?.[1], 10);
                if (interval > 0) {
                    if (!a.last_sent_at) {
                        shouldRun = true;
                    } else {
                        const elapsed = (now.getTime() - new Date(a.last_sent_at).getTime()) / 60000;
                        shouldRun = elapsed >= interval;
                    }
                }
            }

            if (shouldRun) {
                console.log(`[EMAIL-AUTO CRON] Running automation "${a.name}" (id=${a.id}, freq=${a.frequency})`);
                try {
                    const result = await emailAutoCtrl._runAutomation(a);
                    console.log(`[EMAIL-AUTO CRON] Result:`, result.message);
                } catch (e) {
                    console.error(`[EMAIL-AUTO CRON] Error running automation ${a.id}:`, e.message);
                }
            }
        }
    } catch (e) {
        console.error('[EMAIL-AUTO CRON] Error:', e.message);
    }
});
console.log('[EMAIL-AUTO CRON] Cron job registered (every minute)');

// ============================================
// BACKLOG - Gestion des demandes
// ============================================
const backlogController = require('./controllers/backlogController');
backlogController.setSendMail(sendMail);
// Réinjecter db si déjà disponible (setupDb().then() a pu essayer avant le chargement)
try { if (typeof db !== 'undefined' && db) backlogController.setDb(db); } catch (e) {}

app.get('/api/backlog', authenticateJWT, backlogController.getAllBacklogItems);
app.get('/api/backlog/:id', authenticateJWT, backlogController.getBacklogItem);
app.post('/api/backlog', authenticateJWT, backlogUpload.array('attachments', 5), backlogController.createBacklogItem);
app.put('/api/backlog/:id', authenticateAdmin, backlogController.updateBacklogItem);
app.delete('/api/backlog/:id', authenticateAdmin, backlogController.deleteBacklogItem);
// Agents qui reçoivent un mail à chaque nouvelle demande (backlog Hub + idées MagApp)
app.get('/api/admin/backlog-recipients', authenticateAdmin, backlogController.listRecipients);
app.post('/api/admin/backlog-recipients', authenticateAdmin, backlogController.addRecipient);
app.delete('/api/admin/backlog-recipients/:id', authenticateAdmin, backlogController.removeRecipient);

// ============================================
// DOCTRINES - Notes de service et doctrines
// ============================================
const doctrinesController = require('./controllers/doctrinesController');

// Document de doctrine (docs/DOCTRINE-DSI.md) + commentaires ancrés.
app.get('/api/doctrines/markdown', authenticateJWT, doctrinesController.getMarkdown);
app.get('/api/doctrines/comments', authenticateJWT, doctrinesController.getAllComments);
app.post('/api/doctrines/comments', authenticateJWT, doctrinesController.createComment);
app.delete('/api/doctrines/comments/:id', authenticateJWT, doctrinesController.deleteComment);

// Revue admin de chaque doctrine (OK / à voir / à supprimer + commentaire).
app.get('/api/doctrines/reviews', authenticateJWT, doctrinesController.getReviews);
app.put('/api/doctrines/reviews', authenticateJWT, authenticateAdmin, doctrinesController.upsertReview);
app.delete('/api/doctrines/reviews/:item_key', authenticateJWT, authenticateAdmin, doctrinesController.deleteReview);

// ============================================
// VIBECODING - Documents Markdown (menus de la rubrique VibeCoding)
// ============================================
const vibecodingDocsController = require('./controllers/vibecodingDocsController');
const uploadVibecodingDoc = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

app.get('/api/vibecoding-docs', authenticateVibecodingControl, vibecodingDocsController.getAllDocs);
app.get('/api/vibecoding-docs/:id', authenticateVibecodingControl, vibecodingDocsController.getDoc);
app.post('/api/vibecoding-docs', authenticateVibecodingControl, uploadVibecodingDoc.single('file'), vibecodingDocsController.uploadDoc);
app.delete('/api/vibecoding-docs/:id', authenticateVibecodingControl, vibecodingDocsController.deleteDoc);

// ============================================
// VIBECODING - Catalogue des applications (CRUD, une entree par agent)
// ============================================
const applicationsCatalogController = require('./controllers/applicationsCatalogController');

app.get('/api/applications-catalog', authenticateVibecodingControl, applicationsCatalogController.getAllApplications);
app.get('/api/applications-catalog/:id', authenticateVibecodingControl, applicationsCatalogController.getApplication);
app.post('/api/applications-catalog', authenticateVibecodingControl, applicationsCatalogController.createApplication);
app.post('/api/applications-catalog/import', authenticateVibecodingControl, applicationsCatalogController.importApplications);
app.put('/api/applications-catalog/:id', authenticateVibecodingControl, applicationsCatalogController.updateApplication);
app.delete('/api/applications-catalog/:id', authenticateVibecodingControl, applicationsCatalogController.deleteApplication);

// ============================================
// PROJETS - Gestion de portefeuille
// ============================================
const projetsRouter = require('./modules/projets/projets.routes');
const projetsCtrl = require('./modules/projets/projets.controller');
projetsCtrl.setSendMail(sendMail);

// ─── DSI Dashboard : injection mail + cron horaire ───────────────────────────
const dsiDashboardCtrl = require('./modules/dsi-dashboard/dsi-dashboard.controller');
dsiDashboardCtrl.setSendMail(sendMail);
cron.schedule('0 * * * *', () => {
    dsiDashboardCtrl.runScheduledSends().catch(e => console.error('[CRON dsi-dash]', e.message));
}, { timezone: 'Europe/Paris' });

// ─── Tickets : clôture automatique des tickets résolus ─────────────────────
// Balayage horaire plutôt qu'à minuit : le backend redémarre souvent
// (déploi, redémarrage de la machine, conteneur) et un cron ponctuel est
// perdu dès que le processus n'est pas démarré à l'heure exacte. Un balayage
// horaire rattrape systématiquement les exécutions manquées, et le balayage
// de démarrage (plus bas) rattrape les arrêts de longue durée.
cron.schedule('7 * * * *', async () => {
    try {
        const result = await require('./modules/tickets/services/workflow.service').autoCloseResolvedTickets();
        if (!result.disabled && result.closed > 0) {
            console.log(`[CRON auto-close] ${result.closed} ticket(s) clos (délai ${result.days} j).`);
        }
    } catch (e) {
        console.error('[CRON auto-close]', e.message);
    }
}, { timezone: 'Europe/Paris' });

// ─── Tâches : injection mail + cron 8h ──────────────────────────────────────
tasksCtrl.setSendMail(sendMail);
// Tous les jours à 8h00
cron.schedule('0 8 * * *', () => {
    console.log('[CRON] Envoi des alertes tâches quotidiennes...');
    tasksCtrl.sendDailyAlerts().catch(e => console.error('[CRON tasks-alert]', e.message));
}, { timezone: 'Europe/Paris' });

// ─── Consommables : récap des demandes à valider et à commander aux responsables (jours ouvrés, 8h) ──
cron.schedule('0 8 * * 1-5', () => {
    require('./modules/consommables/consommables_recap.service').sendRecap()
        .then(r => console.log(`[CRON conso-recap] ${r.sent} envoi(s)${r.reason ? ` — ${r.reason}` : ''}`))
        .catch(e => console.error('[CRON conso-recap]', e.message));
}, { timezone: 'Europe/Paris' });

// ─── Prêts : rappels de retour (J-1) et alertes de retard, tous les jours à 8h00 ──
cron.schedule('0 8 * * *', () => {
    console.log('[CRON] Rappels/retards prêts de matériel...');
    pretsCtrl.sendRemindersAndOverdueAlerts().catch(e => console.error('[CRON prets-reminders]', e.message));
}, { timezone: 'Europe/Paris' });

// ─── Copieurs : collecte SNMP quotidienne à 11h00 (toners, erreurs, compteurs) ──
const copieursCtrl = require('./modules/copieurs/copieurs.controller');
cron.schedule('0 11 * * *', async () => {
    console.log('[CRON] Collecte SNMP des copieurs (11h)...');
    try {
        const stats = await copieursCtrl.collectSnmpCore('cron-snmp');
        const msg = `Collecte SNMP copieurs: ${stats.ok}/${stats.total} OK, ${stats.releves} relevés, ${stats.erreurs} alertes, ${stats.injoignables} injoignables`;
        console.log('[CRON snmp-copieurs]', msg);
        logMouchard(msg);
    } catch (e) {
        console.error('[CRON snmp-copieurs]', e.message);
        logMouchard(`Collecte SNMP copieurs échouée: ${e.message}`);
    }
}, { timezone: 'Europe/Paris' });

// ─── Infra : synchronisation quotidienne du réseau (switchs + liens) à 04h30 ──
cron.schedule('30 4 * * *', async () => {
    console.log('[CRON] Synchronisation réseau Infra (04h30)...');
    try {
        const r = await require('./modules/infra/reseau-sync').syncReseauLinks('cron');
        const msg = `Sync réseau Infra: ${r.switches} switchs, ${r.links} liens`;
        console.log('[CRON reseau-sync]', msg);
        logMouchard(msg);
    } catch (e) {
        console.error('[CRON reseau-sync]', e.message);
        logMouchard(`Sync réseau Infra échouée: ${e.message}`);
    }
}, { timezone: 'Europe/Paris' });

// ─── Budget : recalcul quotidien du cache DGP (délai global de paiement) à 05h00 ──
// La date de mandatement n'évolue qu'une fois par jour côté Sedit → un cache
// quotidien suffit et évite un scan de FI.FAIT à chaque affichage des factures.
cron.schedule('0 5 * * *', async () => {
    console.log('[CRON] Recalcul cache DGP factures (05h00)...');
    try {
        const r = await require('./modules/finance/dgp.service').refreshFacturesDgpCache();
        console.log(`[CRON dgp] ${r.count} facture(s) (exercices ${r.years.join(', ')}).`);
        logMouchard(`Cache DGP factures recalculé : ${r.count} facture(s) (${r.years.join(', ')})`);
        // Agrégat de toute la collectivité (comparaison dans MagApp « Mes factures ») — plusieurs minutes, en arrière-plan
        require('./modules/finance/dgp.service').refreshCollectiviteStats().catch(e => console.warn('[CRON dgp] stats collectivité:', e.message));
    } catch (e) {
        console.error('[CRON dgp]', e.message);
        logMouchard(`Recalcul cache DGP échoué: ${e.message}`);
    }
}, { timezone: 'Europe/Paris' });

// Pré-remplissage du cache DGP au démarrage (asynchrone, non bloquant) : évite un
// cache vide après un déploiement, en attendant le cron de 05h00.
setTimeout(() => {
    require('./modules/finance/dgp.service').refreshFacturesDgpCache()
        .then(r => console.log(`[DGP] Cache initial recalculé : ${r.count} facture(s).`))
        .then(() => require('./modules/finance/dgp.service').getCollectiviteStats(new Date().getFullYear()).then(c => { if (!c) require('./modules/finance/dgp.service').refreshCollectiviteStats().catch(() => {}); }))
        .catch(e => console.warn('[DGP] Cache initial non recalculé:', e.message));
}, 45000);

// ─── Parc : synchronisation quotidienne de l'Active Directory (postes/serveurs) à 06h00 ──
cron.schedule('0 6 * * *', async () => {
    console.log('[CRON] Synchronisation AD Parc (06h00)...');
    try {
        const r = await require('./modules/parc/parc.ad.controller').runADImport();
        if (r.alreadyRunning) { console.log('[CRON ad-sync] Import déjà en cours, ignoré.'); return; }
        if (r.error) { console.error('[CRON ad-sync]', r.error); logMouchard(`Sync AD Parc échouée: ${r.error}`); return; }
        console.log(`[CRON ad-sync] Import démarré (batch ${r.batch}).`);
    } catch (e) {
        console.error('[CRON ad-sync]', e.message);
        logMouchard(`Sync AD Parc échouée: ${e.message}`);
    }
}, { timezone: 'Europe/Paris' });

// ─── RH : recalage quotidien de la direction/service (magapp.users + hub.users) sur le
// référentiel RH (oracle.rh_v_extract_dsi) à 05h30 — évite qu'un agent reste affiché avec
// une ancienne direction/service tant qu'il ne se reconnecte pas (voir shared/rh-service-sync.js).
cron.schedule('15 5 * * *', async () => {
    console.log("[CRON] Synchronisation miroir RH depuis l'API SEDIT RH (05h15)...");
    try {
        const r = await require('./shared/rh-api-sync').syncRhFromApi();
        console.log(`[CRON rh-api-sync] ${r.agents} agents, ${r.organisations} structures.`);
    } catch (e) {
        console.error('[CRON rh-api-sync]', e.message);
    }
}, { timezone: 'Europe/Paris' });

// ─── RH : demandes de congés (calendrier DSI), toutes les heures de 6h à 20h
cron.schedule('5 6-20 * * *', async () => {
    try {
        const r = await require('./shared/rh-api-sync').syncCongesFromApi();
        console.log(`[CRON conges-api-sync] ${r.demandes} demandes.`);
    } catch (e) {
        console.error('[CRON conges-api-sync]', e.message);
    }
}, { timezone: 'Europe/Paris' });

// ─── RH : absences SEDIT RH (maladie, ASA…) des agents du calendrier DSI, toutes les heures de 6h à 20h
cron.schedule('10 6-20 * * *', async () => {
    try {
        const r = await require('./shared/rh-api-sync').syncAbsencesFromApi();
        console.log(`[CRON absences-sedit-sync] ${r.absences} absences pour ${r.agents} agents${r.errors ? ` (${r.errors} échecs)` : ''}.`);
    } catch (e) {
        console.error('[CRON absences-sedit-sync]', e.message);
    }
}, { timezone: 'Europe/Paris' });

cron.schedule('30 5 * * *', async () => {
    console.log('[CRON] Recalage direction/service RH (05h30)...');
    try {
        const { syncAgentServicesFromRH } = require('./shared/rh-service-sync');
        const r = await syncAgentServicesFromRH({ dryRun: false });
        console.log(`[CRON rh-service-sync] ${r.pg.updated} compte(s) PG + ${r.sqlite.updated} compte(s) SQLite mis à jour (${r.collisions.length} collision(s) ignorée(s)).`);
    } catch (e) {
        console.error('[CRON rh-service-sync]', e.message);
        logMouchard(`Recalage direction/service RH échoué: ${e.message}`);
    }
}, { timezone: 'Europe/Paris' });

app.use('/api/projets', projetsRouter);
// API des applications VibeCore (clé d'API rattachée à un projet) : lecture du projet et dépôt de la copie du plan projet
app.use('/api/apps', require('./modules/projets/apps-projet.routes'));

// ============================================
// TICKETS - Module ITSM
// ============================================

// SSE Route for real-time ticket updates (must be BEFORE the tickets router)
app.get('/api/tickets/updates', (req, res, next) => {
    if (req.query.token) {
        req.headers.authorization = `Bearer ${req.query.token}`;
    }
    next();
}, authenticateJWT, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const onTicketEvent = (data) => {
        try {
            console.log(`[SSE] Emitting ticket-created event to client:`, data);
            res.write(`data: ${JSON.stringify(data)}\n\n`);
        } catch (e) {
            console.error('[SSE] Write error:', e);
        }
    };

    ticketEmitter.on('ticket-created', onTicketEvent);
    console.log('[SSE] Client connected to /api/tickets/updates');

    req.on('close', () => {
        ticketEmitter.removeListener('ticket-created', onTicketEvent);
        console.log('[SSE] Client disconnected');
    });
});

const ticketsRouter = require('./modules/tickets/tickets.routes');
const ticketsAdminRouter = require('./modules/tickets/tickets-admin.routes');
const ticketsCtrl = require('./modules/tickets/tickets.controller');
const notificationService = require('./modules/tickets/services/notification.service');
const slaService = require('./modules/tickets/services/sla.service');

const ticketGroupsRouter = require('./modules/tickets/ticket-groups.routes');
const ticketsAutoActionsRouter = require('./modules/tickets/auto-actions.routes');
const ticketsAutoActionsCtrl = require('./modules/tickets/auto-actions.controller');
const requestFormsRouter = require('./modules/tickets/request-forms.routes');
const mailboxesRouter = require('./modules/mailboxes/mailboxes.routes');
ticketsCtrl.setSendMail(sendMail);
ticketsAutoActionsCtrl.setSendMail(sendMail);
app.use('/api/tickets/groups', ticketGroupsRouter);
app.use('/api/tickets/admin', ticketsAdminRouter);
app.use('/api/tickets/auto-actions', ticketsAutoActionsRouter);
// Statistiques de téléphonie de la hotline (import Excel CCSupervisor)
app.use('/api/tickets/hotline', require('./modules/tickets/hotline.routes'));
app.use('/api/request-forms', requestFormsRouter);
app.use('/api/mailboxes', mailboxesRouter);
// Enquête de satisfaction du mail de résolution : publique (accès par jeton, sans connexion).
app.use('/api/tickets-satisfaction', require('./modules/tickets/satisfaction.routes'));
app.use('/api/tickets', ticketsRouter);

// ── Auto Resolution ──────────────────────────────────────────────────
const autoResolutionRouter = require('./modules/auto-resolution/auto-resolution.routes');
const autoResolutionCtrl = require('./modules/auto-resolution/auto-resolution.controller');
autoResolutionCtrl.setSendMail(sendMail);
app.use('/api/auto-resolution', autoResolutionRouter);

// ── Live chat ─────────────────────────────────────────────────────────
const liveRouter = require('./modules/live/live.routes');
const liveCtrl = require('./modules/live/live.controller');
liveCtrl.setSendMail(sendMail);
liveCtrl.startScheduler();
app.use('/api/live', liveRouter);

// ── Transcript Manager : envoi du résumé IA par mail ──────────────────
require('./modules/transcriptmanager/transcriptmanager.controller').setSendMail(sendMail);

// Module documents centralisé (gestion documentaire avec versionning)
app.use('/api/documents', require('./modules/documents/documents.routes'));

// Visionneuse Office en lecture seule (ONLYOFFICE Document Server)
app.use('/api/office-viewer', require('./modules/office_viewer/office_viewer.routes'));

// GED / Alfresco
app.use('/api/ged', require('./modules/ged/ged.routes'));

// Mail Collector
app.use('/api/mail-collector', require('./modules/mail_collector/mail_collector.routes'));
app.use('/api/ville', require('./modules/ville/ville.routes'));

// Mes Notes — notes personnelles assistées par IA (API IA Ville / APM)
const notesController = require('./modules/notes/notes.controller');
notesController.setSendMail(sendMail);
app.use('/api/notes', require('./modules/notes/notes.routes'));

// Backup & Security
const backupCtrl = require('./modules/backup/backup.controller');
backupCtrl.setSendMail(sendMail);
app.use('/api/backup', require('./modules/backup/backup.routes'));
// NB : le planificateur de sauvegarde auto est initialisé dans le bloc setupDb().then()
// (après que SQLite soit prêt), pas ici — sinon getAutoConfig() lit null et le cron
// se programme désactivé, ce qui empêchait la sauvegarde auto de repartir après un
// redémarrage du conteneur.

// DSI Dashboard module (le contrôleur est déjà requis plus haut pour l'injection mail/cron)
app.use('/api/dsi-dashboard', require('./modules/dsi-dashboard/dsi-dashboard.routes'));

// Plan de sécurisation (suivi des chantiers cybersécurité, correspondance ReCyF / NIS2)
app.use('/api/securisation', require('./modules/securisation/securisation.routes'));
app.use('/api/ccd', require('./modules/ccd/ccd.routes'));

// Cartographie du SI (vues applicative, flux, technique, physique, sécurité, documents) — reprise intégrale de Mercator
app.use('/api/carto', require('./modules/carto/carto.routes'));

// Entretiens professionnels annuels (module public : chaque agent voit son EP)
app.use('/api/entretiens', require('./modules/entretiens/entretiens.routes'));
app.use('/api/reunions-service', require('./modules/reunions-service/reunions-service.routes'));
app.use('/api/ep-ville', require('./modules/ep-ville/ep-ville.routes'));
app.use('/api/ep-base', require('./modules/ep-base/ep-base.routes'));

// Outils PDF (magasin d'applications) : fusion, découpe/pages, compression, etc.
// Outils PDF (injection du service mail pour l'envoi depuis la PDFothèque)
const pdfToolsController = require('./modules/pdf-tools/pdf-tools.controller');
pdfToolsController.setSendMail(sendMail);
app.use('/api/pdf-tools', require('./modules/pdf-tools/pdf-tools.routes'));

// Public reply routes (no auth)
app.get('/api/public/reply/:token', (req, res) => ticketsCtrl.getReplyFormInfo(req, res));
app.post('/api/public/reply/:token', (req, res) => ticketsCtrl.submitPublicReply(req, res));

// Public reopen routes (no auth) — lien "Rouvrir le ticket" de l'email de résolution
app.get('/api/public/reopen/:token', (req, res) => ticketsCtrl.getReopenInfo(req, res));
app.post('/api/public/reopen/:token', (req, res) => ticketsCtrl.submitReopen(req, res));

// Public KB document viewer (no auth, signed link) — pour les liens dans les emails
app.get('/api/public/kb-document/:id', async (req, res) => {
  try {
    const crypto = require('crypto');
    const { SECRET_KEY } = require('./shared/config');
    const storage = require('./shared/storage');
    const { pgDb } = require('./shared/database');
    const id = parseInt(req.params.id);
    const sig = req.query.sig;
    const { PREVIOUS_SECRET_KEYS } = require('./shared/config');
    // Clé courante, ou ancienne clé : liens générés avant un changement de JWT_SECRET
    // (réponses types et e-mails déjà envoyés).
    const accepted = [SECRET_KEY].concat(PREVIOUS_SECRET_KEYS)
      .map((k) => crypto.createHmac('sha256', k).update(`kbdoc|${id}`).digest('hex'));
    if (!sig || !accepted.includes(sig)) return res.status(403).send('Lien invalide');
    const doc = await pgDb.get('SELECT * FROM hub_tickets.knowledge_documents WHERE id=$1', [id]);
    if (!doc) return res.status(404).send('Document introuvable');
    const path = require('path');
    if (storage.isStoragePath(doc.file_path)) {
      const f = await storage.getFileForServe(doc.file_path);
      if (!f) return res.status(404).send('Fichier introuvable');
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.original_name)}"`);
      res.type(doc.mimetype || path.extname(doc.original_name) || 'application/octet-stream');
      if (f.absolutePath) return res.sendFile(f.absolutePath);
      return res.send(f.buffer);
    }
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.original_name)}"`);
    res.type(doc.mimetype || 'application/octet-stream');
    res.sendFile(doc.file_path);
  } catch (e) {
    res.status(500).send('Erreur serveur');
  }
});

// Charger les permissions tickets depuis la DB au démarrage
const { loadPermissionsFromDb } = require('./modules/tickets/middleware/ticket-permissions');
loadPermissionsFromDb().catch(e => console.error('[TICKETS] loadPermissions failed:', e.message));

// Cron: Vérification SLA toutes les minutes
cron.schedule('* * * * *', async () => {
    try {
        await slaService.checkSLAs();
    } catch (e) {
        console.error('[CRON SLA]', e.message);
    }
});
console.log('[TICKETS CRON] SLA check registered');

// Cron: Résolution automatique à 2h du matin
cron.schedule('0 2 * * *', async () => {
    try {
        const { pgDb } = require('./shared/database');
        const settings = await pgDb.get('SELECT enabled FROM hub_tickets.auto_resolution_settings WHERE id = 1');
        if (settings && settings.enabled) {
            console.log('[AUTO-RESOLUTION] Running scheduled process...');
            const svc = require('./modules/auto-resolution/services/auto-resolution.service');
            if (typeof svc.setSendMail === 'function') svc.setSendMail(sendMail);
            const result = await svc.processTickets();
            console.log('[AUTO-RESOLUTION] Done:', result.message);
        }
    } catch (e) {
        console.error('[AUTO-RESOLUTION CRON]', e.message);
    }
});
console.log('[TICKETS CRON] Auto-resolution registered');

// Cron: Traitement file d'attente notifications toutes les 30s
cron.schedule('*/30 * * * * *', async () => {
    try {
        const mailCfg = await db.get('SELECT global_enable FROM mail_settings WHERE id = 1');
        if (!mailCfg || mailCfg.global_enable == 0 || mailCfg.global_enable === false) {
            console.log('[NOTIFICATION-QUEUE] Bloqué — envoi global désactivé');
            return;
        }
        await notificationService.processQueue(sendMail);
    } catch (e) {
        console.error('[CRON NOTIF]', e.message);
    }
});
console.log('[TICKETS CRON] Notification queue registered');

// ─── RH Contract Renewals : vérification quotidienne à 7h ──────────────────
cron.schedule('0 7 * * *', () => {
    console.log('[CRON] Vérification des relances contrats...');
    contractsCtrl.checkUpcomingRenewals().catch(e => console.error('[CRON contracts]', e.message));
}, { timezone: 'Europe/Paris' });

// ─── PDFothèque : suppression auto des documents > 6 mois (quotidien à 3h30) ─
cron.schedule('30 3 * * *', () => {
    require('./modules/pdf-tools/pdf-tools.controller')
        .cleanupExpiredLibrary()
        .catch(e => console.error('[CRON pdf-tools]', e.message));
}, { timezone: 'Europe/Paris' });
console.log('[PDF-TOOLS CRON] Purge PDFothèque (> 6 mois) enregistrée');

// Helper for flexible column lookup across different naming conventions
function findVal(obj, keys) {
    for (const k of keys) {
        if (obj[k] !== undefined && obj[k] !== null) return obj[k];
        const upper = k.toUpperCase();
        if (obj[upper] !== undefined && obj[upper] !== null) return obj[upper];
    }
    return '';
}

// DEBUG endpoint to check tiles and authorizations
app.get('/api/debug/tiles/:username', authenticateAdmin, async (req, res) => {
    try {
        const username = req.params.username;

        // Get all tiles
        const allTiles = await db.all(`SELECT id, title, icon, status FROM tiles ORDER BY id`);

        // Get all tile links
        const allLinks = await db.all(`SELECT tile_id, label, url FROM tile_links ORDER BY tile_id`);

        // Get user
        const user = await db.get(`SELECT id, username FROM users WHERE username = ? OR username = ?`, [username, username.toLowerCase()]);

        let userTiles = [];
        let userAuthorizations = [];
        if (user) {
            userTiles = await db.all(`
                SELECT ut.tile_id, t.title, t.icon
                FROM user_tiles ut
                LEFT JOIN tiles t ON ut.tile_id = t.id
                WHERE ut.user_id = ?
            `, [user.id]);

            userAuthorizations = await db.all(`
                SELECT ut.tile_id, t.title, tl.url
                FROM user_tiles ut
                LEFT JOIN tiles t ON ut.tile_id = t.id
                LEFT JOIN tile_links tl ON t.id = tl.tile_id
                WHERE ut.user_id = ?
            `, [user.id]);
        }

        res.json({
            username,
            user: user || null,
            allTiles,
            allLinks,
            userTiles,
            userAuthorizations,
            consommablesTile: allTiles.find(t => t.title.includes('Consommable'))
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});


