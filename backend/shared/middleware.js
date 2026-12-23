const jwt = require('jsonwebtoken');
const { SECRET_KEY } = require('./config');
const { getSqlite } = require('./database');
const { pool } = require('./database');

// ─── Role helpers ─────────────────────────────────────────────────────────────
/** "Superadmin" → sees ALL data, full system access (formerly 'admin') */
const isSuperAdmin = (user) =>
    user && (user.role === 'superadmin' || user.username?.toLowerCase() === 'admin' || user.username?.toLowerCase() === 'adminhub');

/** "Admin or superadmin" → can access /admin menu, but new 'admin' role only sees own data */
const isAdminLike = (user) =>
    isSuperAdmin(user) || (user && user.role === 'admin');

/**
 * Administrateur d'un MODULE : les admins/superadmins, ou tout utilisateur à
 * qui la tuile du module a été cochée dans les paramètres du Hub
 * (`hub.tiles.module_key` + `user_tiles`). Ex. : lrigoulat responsable du
 * module Réunions de service sans être administrateur global.
 */
async function isModuleAdmin(user, moduleKey) {
    if (!user) return false;
    if (isAdminLike(user)) return true;
    try {
        const db = getSqlite();
        if (!db) return false;
        const tile = await db.get('SELECT id FROM tiles WHERE module_key = ?', [moduleKey]);
        if (!tile) return false;
        const row = await db.get(
            'SELECT 1 FROM user_tiles WHERE user_id = ? AND tile_id = ?',
            [user.id, tile.id]
        );
        return !!row;
    } catch {
        return false;
    }
}

/** Middleware Express : accès réservé aux admins du module (ou admins globaux). */
const requireModuleAdmin = (moduleKey) => async (req, res, next) => {
    if (await isModuleAdmin(req.user, moduleKey)) return next();
    return res.status(403).json({ error: 'Réservé aux administrateurs de ce module.' });
};

/**
 * Jetons kiosque DSI Dashboard : code opaque court (16 car.), révocable en base,
 * limité au strict accès en lecture (GET). Utilisés pour l'affichage automatisé
 * sans ré-authentification (postes en mode kiosque). Contrairement aux JWT
 * habituels ils ne contiennent aucun point ('.') — c'est ce qui permet de les
 * distinguer avant même de tenter un jwt.verify().
 */
const isKioskToken = (user) => !!(user && user.type === 'dsi_kiosk');
const looksLikeKioskShortCode = (token) => typeof token === 'string' && !token.includes('.');

async function resolveKioskShortCode(code, req, res, next) {
    if (req.method !== 'GET') {
        return res.status(403).json({ message: 'Jeton kiosque : accès en lecture seule' });
    }
    try {
        const r = await pool.query(
            'SELECT label, created_by, revoked_at FROM hub.dsi_dashboard_kiosk_tokens WHERE short_code = $1',
            [code]
        );
        const row = r.rows[0];
        if (!row || row.revoked_at) {
            return res.status(401).json({ message: 'Jeton kiosque révoqué ou inconnu' });
        }
        req.user = {
            type: 'dsi_kiosk',
            id: 0,
            username: row.created_by,
            displayName: `Kiosque : ${row.label}`,
            role: 'dsi_kiosk',
            is_approved: 1,
        };
        // Horodatage best-effort, sans bloquer la requête sur son résultat.
        pool.query('UPDATE hub.dsi_dashboard_kiosk_tokens SET last_used_at = NOW() WHERE short_code = $1', [code]).catch(() => {});
        next();
    } catch (e) {
        console.error('[KIOSK] Erreur de vérification du jeton:', e.message);
        res.status(500).json({ message: 'Erreur de vérification du jeton' });
    }
}

// Filet de sécurité pour les jetons kiosque signés en JWT émis par une version
// antérieure (avant le passage au code court) : ils sont encore valides pour
// jwt.verify(), donc on doit continuer à leur appliquer lecture-seule + révocation.
async function enforceLegacyKioskJwt(user, req, res) {
    if (req.method !== 'GET') {
        res.status(403).json({ message: 'Jeton kiosque : accès en lecture seule' });
        return false;
    }
    try {
        const r = await pool.query(
            'SELECT revoked_at FROM hub.dsi_dashboard_kiosk_tokens WHERE token_jti = $1',
            [user.jti]
        );
        if (r.rows.length === 0 || r.rows[0].revoked_at) {
            res.status(401).json({ message: 'Jeton kiosque révoqué ou inconnu' });
            return false;
        }
    } catch (e) {
        console.error('[KIOSK] Erreur de vérification du jeton (JWT legacy):', e.message);
        res.status(500).json({ message: 'Erreur de vérification du jeton' });
        return false;
    }
    return true;
}

/**
 * Middleware to verify JWT token
 */
const authenticateJWT = (req, res, next) => {
    const authHeader = req.headers.authorization;
    // Repli sur ?token= pour les ressources chargées sans header (ex: <img src>)
    const queryToken = req.query && req.query.token;
    if (!authHeader && queryToken) {
        if (looksLikeKioskShortCode(queryToken)) return resolveKioskShortCode(queryToken, req, res, next);
        return jwt.verify(queryToken, SECRET_KEY, async (err, user) => {
            if (err) return res.status(403).json({ message: 'Session expirée ou invalide' });
            if (isAdminLike(user)) user.is_approved = 1;
            req.user = user;
            if (isKioskToken(user) && !(await enforceLegacyKioskJwt(user, req, res))) return;
            next();
        });
    }
    if (authHeader) {
        const token = authHeader.split(' ')[1];
        if (!token) {
            console.log(`[JWT] Token missing for ${req.path}`);
            return res.status(401).json({ message: 'Token manquant dans le header' });
        }
        if (looksLikeKioskShortCode(token)) return resolveKioskShortCode(token, req, res, next);

        jwt.verify(token, SECRET_KEY, async (err, user) => {
            if (err) {
                console.error(`[JWT ERROR] Verification failed for ${req.path}: ${err.message}`);
                return res.status(403).json({ message: 'Session expirée ou invalide' });
            }
            // Ensure admins are always approved
            if (isAdminLike(user)) {
                user.is_approved = 1;
            }
            req.user = user;
            if (isKioskToken(user) && !(await enforceLegacyKioskJwt(user, req, res))) return;
            console.log(`[JWT] User ${user.username} verified for ${req.path}`);
            next();
        });
    } else {
        console.log(`[JWT] Auth header missing for ${req.path}`);
        res.status(401).json({ message: 'Authentification requise' });
    }
};

/**
 * Middleware to optionally verify JWT token without blocking
 */
const tryAuthenticateJWT = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader) {
        const token = authHeader.split(' ')[1];
        if (token) {
            jwt.verify(token, SECRET_KEY, (err, user) => {
                if (!err) {
                    if (isAdminLike(user)) {
                        user.is_approved = 1;
                    }
                    req.user = user;
                }
                next();
            });
            return;
        }
    }
    next();
};

/**
 * Middleware for SuperAdmin only (system management, sees all data)
 * Accepts: role='superadmin' OR legacy usernames 'admin'/'adminhub'
 */
const authenticateAdmin = (req, res, next) => {
    authenticateJWT(req, res, () => {
        if (isSuperAdmin(req.user)) {
            next();
        } else {
            res.status(403).json({ message: 'Accès refusé : superadministrateur uniquement' });
        }
    });
};

/**
 * Middleware for Admin UI access (role='admin' OR role='superadmin')
 * The new 'admin' role can access the /admin menu but only sees own data.
 */
const authenticateAdminUI = (req, res, next) => {
    authenticateJWT(req, res, () => {
        if (isAdminLike(req.user)) {
            next();
        } else {
            res.status(403).json({ message: 'Accès refusé : rôle admin requis' });
        }
    });
};

/**
 * Middleware for Internal (scheduled syncs) or Admin
 */
const authenticateInternalOrAdmin = (req, res, next) => {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith('Internal ')) {
        const token = Buffer.from('scheduled-sync:internal').toString('base64');
        if (auth === `Internal ${token}`) {
            req.user = { username: 'scheduled-sync', role: 'admin' };
            return next();
        }
    }
    authenticateAdmin(req, res, next);
};

/**
 * Middleware for Admin or Finances/Compta roles
 */
const authenticateAdminOrFinances = (req, res, next) => {
    authenticateJWT(req, res, () => {
        if (req.user && (isSuperAdmin(req.user) || req.user.role === 'finances' || req.user.role === 'compta')) {
            next();
        } else {
            res.status(403).json({ message: 'Accès refusé : administrateur ou finances/compta uniquement' });
        }
    });
};

/**
 * Rôle effectif d'un utilisateur. Le JWT porte le rôle SQLite figé à la connexion ; or le rôle
 * « compta » / « finances » est posé dans hub.users (PostgreSQL), que /api/auth/me superpose
 * au rôle SQLite pour le front (même règle, cf. server.js). Sans cette résolution, un agent
 * déclaré compta voit le formulaire côté front mais le backend le refuse (rôle « user » du jeton).
 */
async function resolveEffectiveRole(user) {
    const jwtRole = user && user.role;
    if (!user || !user.username || user.source === 'magapp') return jwtRole;
    // Rôle du jeton déjà suffisant → inutile d'interroger les bases.
    if (['superadmin', 'admin', 'finances', 'compta'].includes(jwtRole)) return jwtRole;
    // Sinon on relit TOUJOURS le rôle courant : le jeton est figé à la connexion (un agent promu compta depuis,
    // ou connecté avec un rôle « technician » issu de hub.users, garderait sinon un rôle périmé).
    let role = jwtRole;
    // 1. Rôle courant en SQLite (posé par Admin → Utilisateurs) : le JWT ne le reflète qu'à la connexion.
    try {
        const db = getSqlite();
        const row = db && await db.get('SELECT role FROM users WHERE LOWER(username) = LOWER(?)', [user.username]);
        if (row && row.role) role = row.role;
    } catch (e) { /* non bloquant */ }
    // 2. Surcharge par hub.users (rôle posé via le module tickets), comme /api/auth/me.
    if (!role || !['superadmin', 'admin', 'finances', 'compta'].includes(role)) {
        try {
            const r = await pool.query('SELECT role FROM hub.users WHERE LOWER(username) = LOWER($1) LIMIT 1', [user.username]);
            const hubRole = r.rows[0] && r.rows[0].role;
            if (hubRole && ['superadmin', 'admin', 'finances', 'compta'].includes(hubRole)) role = hubRole;
        } catch (e) { /* non bloquant : on garde le rôle déjà résolu */ }
    }
    return role;
}

/**
 * Middleware du service fait (déclaration, annulation, pièces jointes) : superadmin, admin,
 * finances, compta — même périmètre que le front (canModifySF), rôle résolu comme /api/auth/me.
 */
const authenticateServiceFaitManager = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        if (!req.user) return res.status(403).json({ message: 'Accès refusé : administrateur ou finances/compta uniquement' });
        if (isAdminLike(req.user)) return next();
        const role = await resolveEffectiveRole(req.user);
        if (role === 'admin' || role === 'finances' || role === 'compta') {
            req.user.role = role;
            return next();
        }
        res.status(403).json({ message: 'Accès refusé : administrateur ou finances/compta uniquement' });
    });
};

/**
 * Middleware for Admin or users with MagApp Control access
 */
const authenticateMagappControl = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        if (isAdminLike(req.user)) {
            return next();
        }

        try {
            const db = getSqlite();
            if (req.user && req.user.id && db) {
                const authorized = await db.get(`
                    SELECT 1 FROM user_tiles ut
                    JOIN tile_links tl ON ut.tile_id = tl.tile_id
                    WHERE ut.user_id = ? AND tl.url = '/admin/magapp'
                `, [req.user.id]);
                
                console.log(`[AUTH MAGAPP] User ${req.user.username} (ID: ${req.user.id}) tile check result:`, !!authorized);
                if (authorized) return next();
            } else {
                console.log(`[AUTH MAGAPP] Missing info: user=${!!req.user}, user.id=${req.user?.id}, db=${!!db}`);
            }
        } catch (error) {
            console.error('[AUTH MAGAPP] Error checking tile access:', error);
        }
        
        console.log(`[AUTH MAGAPP] Access denied for ${req.user?.username}`);
        res.status(403).json({ message: 'Accès refusé : administrateur ou accès Magasin d\'Apps requis' });
    });
};

/**
 * Middleware for Admin or users with VibeCoding module access
 */
const authenticateVibecodingControl = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        if (isAdminLike(req.user)) {
            return next();
        }

        try {
            const db = getSqlite();
            if (req.user && req.user.id && db) {
                const authorized = await db.get(`
                    SELECT 1 FROM user_tiles ut
                    JOIN tile_links tl ON ut.tile_id = tl.tile_id
                    WHERE ut.user_id = ? AND tl.url = '/vibecoding'
                `, [req.user.id]);

                if (authorized) return next();
            }
        } catch (error) {
            console.error('[AUTH VIBECODING] Error checking tile access:', error);
        }

        res.status(403).json({ message: 'Accès refusé : administrateur ou accès VibeCoding requis' });
    });
};

/**
 * Middleware for Admin or users with Fast module access (/fast) or Tickets module access.
 * Le module « Actions rapides » (/fast) est une façade qui réutilise l'API du
 * module Tickets : on autorise donc l'accès à quiconque possède la tuile /fast
 * OU la tuile /tickets (les administrateurs passent toujours).
 */
const authenticateFastControl = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        if (isAdminLike(req.user)) {
            return next();
        }

        try {
            const db = getSqlite();
            if (req.user && req.user.id && db) {
                const authorized = await db.get(`
                    SELECT 1 FROM user_tiles ut
                    JOIN tile_links tl ON tl.tile_id = ut.tile_id
                    WHERE ut.user_id = ? AND tl.url IN ('/fast', '/tickets')
                    LIMIT 1
                `, [req.user.id]);

                if (authorized) return next();
            }
        } catch (error) {
            console.error('[AUTH FAST] Error checking tile access:', error);
        }

        // Repli : accès tickets réel via le rôle de module résolu (hub_tickets.
        // technician_profiles / hub.users), indépendant de la tuile SQLite user_tiles —
        // celle-ci peut ne jamais avoir été demandée par un compte pourtant déjà
        // superviseur/technicien tickets (élevé directement en base), qui se voyait donc
        // refuser à tort l'accès aux Actions automatiques du module Tickets.
        // Require tardif : ticket-permissions.js require shared/middleware.js
        // (dépendance circulaire si importé en haut de fichier).
        try {
            const { resolveTicketRole } = require('../modules/tickets/middleware/ticket-permissions');
            const role = await resolveTicketRole(req.user);
            if (['technician', 'supervisor', 'admin', 'superadmin'].includes(role)) return next();
        } catch (error) {
            console.error('[AUTH FAST] Error checking ticket role:', error.message);
        }

        res.status(403).json({ message: 'Accès refusé : accès au module Actions rapides ou Tickets requis' });
    });
};

const authenticateGLPIControl = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        if (!req.user) return res.status(401).json({ message: 'Non authentifié' });
        
        // Admins ont toujours accès
        if (isAdminLike(req.user)) {
            return next();
        }

        try {
            const db = getSqlite();
            // Vérifier si l'utilisateur a accès à la tuile d'administration GLPI
            // On cherche la tuile qui pointe vers /admin/glpi
            const authorized = await db.get(`
                SELECT 1 FROM user_tiles ut 
                JOIN tile_links tl ON ut.tile_id = tl.tile_id 
                WHERE ut.user_id = ? AND tl.url LIKE '%/admin/glpi%'
            `, [req.user.id]);

            console.log(`[AUTH GLPI] User ${req.user.username} (ID: ${req.user.id}) tile check result: ${!!authorized}`);

            if (authorized) {
                return next();
            }

            res.status(403).json({ message: 'Accès refusé : vous n\'avez pas les droits de gestion GLPI' });
        } catch (error) {
            console.error('[AUTH GLPI ERROR]', error);
            res.status(500).json({ message: 'Erreur lors de la vérification des droits GLPI' });
        }
    });
};

/**
 * Middleware for Admin or users with access to the /contrats tile (Hub).
 * Écriture (création/édition/renouvellement) ouverte à quiconque a la tuile "Contrats" en prod,
 * pas seulement aux superadmins — les suppressions et l'import Excel restent plus restreints.
 */
const authenticateAdminOrContrats = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        if (isAdminLike(req.user)) {
            return next();
        }
        try {
            const db = getSqlite();
            if (req.user && req.user.id && db) {
                const authorized = await db.get(`
                    SELECT 1 FROM user_tiles ut
                    JOIN tile_links tl ON tl.tile_id = ut.tile_id
                    WHERE ut.user_id = ? AND tl.url = '/contrats'
                `, [req.user.id]);
                if (authorized) return next();
            }
        } catch (error) {
            console.error('[AUTH CONTRATS] Error checking contrats tile access:', error);
        }
        res.status(403).json({ message: 'Accès refusé : accès au module Contrats requis' });
    });
};

/**
 * Middleware for Admin or PMO users
 */
const authenticateAdminOrPMO = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        // Un jeton kiosque valide et non révoqué a déjà été vérifié (lecture seule) dans authenticateJWT.
        if (isKioskToken(req.user)) {
            return next();
        }
        if (isAdminLike(req.user)) {
            return next();
        }
        try {
            const db = getSqlite();
            if (req.user && req.user.id && db) {
                const authorized = await db.get('SELECT 1 FROM user_tiles WHERE user_id = ? AND tile_id = 24', [req.user.id]);
                if (authorized) return next();
            }
        } catch (error) {
            console.error('[AUTH PMO] Error checking PMO access:', error);
        }
        res.status(403).json({ message: 'Accès refusé : administrateur ou PMO uniquement' });
    });
};

/**
 * Middleware for Admin or Consommables management users
 * Anyone with access to ANY consommables tile gets full admin access to all consommables features
 */
const authenticateConsommablesAdmin = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        console.log(`[AUTH CONSOMMABLES] Checking access for user: ${req.user?.username}, role: ${req.user?.role}`);

        if (isAdminLike(req.user)) {
            console.log(`[AUTH CONSOMMABLES] User ${req.user.username} is admin/superadmin - access granted`);
            return next();
        }

        try {
            const db = getSqlite();
            console.log(`[AUTH CONSOMMABLES] DB available: ${!!db}, user.id: ${req.user?.id}`);

            if (req.user && req.user.id && db) {
                // Check if user has access to ANY tile with "Consommable" in the title
                // This gives full admin access regardless of which specific link they're authorized for
                const authorized = await db.get(`
                    SELECT ut.tile_id, t.title FROM user_tiles ut
                    JOIN tiles t ON ut.tile_id = t.id
                    WHERE ut.user_id = ? AND t.title LIKE '%Consommable%'
                `, [req.user.id]);

                console.log(`[AUTH CONSOMMABLES] Query result for user ${req.user.username}:`, authorized);

                if (authorized) {
                    console.log(`[AUTH CONSOMMABLES] User ${req.user.username} has tile "${authorized.title}" (ID: ${authorized.tile_id}) - access GRANTED`);
                    return next();
                }

                // Also log all tiles the user has access to
                const allUserTiles = await db.all(`
                    SELECT ut.tile_id, t.title FROM user_tiles ut
                    LEFT JOIN tiles t ON ut.tile_id = t.id
                    WHERE ut.user_id = ?
                `, [req.user.id]);
                console.log(`[AUTH CONSOMMABLES] All tiles for user ${req.user.username}:`, allUserTiles);
            }
        } catch (error) {
            console.error('[AUTH CONSOMMABLES] Error checking tile access:', error);
        }

        console.log(`[AUTH CONSOMMABLES] Access DENIED for ${req.user?.username}`);
        res.status(403).json({ message: 'Accès refusé : administrateur ou accès consommables requis' });
    });
};

/**
 * Middleware for Admin or Prêts (module de prêt de matériel) management users.
 * Même logique que authenticateConsommablesAdmin : tout utilisateur ayant accès à
 * une tuile dont le titre contient "Prêt" obtient l'accès admin complet au module.
 */
const authenticatePretsAdmin = (req, res, next) => {
    authenticateJWT(req, res, async () => {
        if (isAdminLike(req.user)) return next();

        try {
            const db = getSqlite();
            if (req.user && req.user.id && db) {
                const authorized = await db.get(`
                    SELECT ut.tile_id, t.title FROM user_tiles ut
                    JOIN tiles t ON ut.tile_id = t.id
                    WHERE ut.user_id = ? AND (t.title LIKE '%Prêt%' OR t.title LIKE '%Pret%')
                `, [req.user.id]);
                if (authorized) return next();
            }
        } catch (error) {
            console.error('[AUTH PRETS] Error checking tile access:', error);
        }

        res.status(403).json({ message: 'Accès refusé : administrateur ou accès prêts requis' });
    });
};

// ─── API Key middleware ─────────────────────────────────────────────────────────
// Extrait une clé API depuis X-API-Key, ?api_key=, ou Authorization: Bearer dsk_...
const extractApiKey = (req) => {
  const header = req.headers['x-api-key'] || req.query.api_key;
  if (header) return header;
  const auth = req.headers['authorization'] || '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token.startsWith('dsk_')) return token;
  }
  return null;
};

const authenticateApiKey = async (req, res, next) => {
  if (req.apiKey) return next(); // déjà authentifié en amont (passerelle)
  const key = extractApiKey(req);
  if (!key) return res.status(401).json({ error: 'Clé API requise (en-tête X-API-Key ou Authorization: Bearer dsk_...)' });
  const prefix = key.length > 20 ? key.slice(0, 20) : key;
  try {
    const { rows } = await pool.query(
      `SELECT id, name, key_hash, scope, permissions, expires_at, is_active FROM hub.api_keys WHERE key_prefix = $1`,
      [prefix]
    );
    for (const row of rows) {
      const valid = await require('bcryptjs').compare(key.slice(20), row.key_hash);
      if (!valid) continue;
      if (!row.is_active) return res.status(403).json({ error: 'Clé API désactivée' });
      if (row.expires_at && new Date(row.expires_at) < new Date()) return res.status(403).json({ error: 'Clé API expirée' });
      await pool.query('UPDATE hub.api_keys SET last_used_at = NOW() WHERE id = $1', [row.id]);
      req.apiKey = { id: row.id, name: row.name, scope: row.scope, permissions: row.permissions || 'read' };
      // Identité de service synthétique : les contrôleurs/services attendent un req.user.
      // user_id null est toléré (pas de FK sur ticket_history.user_id).
      req.user = {
        id: null,
        username: `apikey:${row.name}`,
        email: null,
        // Rôle élevé en LECTURE seule : l'accès est déjà borné par le périmètre
        // de la clé + la passerelle qui n'autorise que les requêtes GET.
        role: 'superadmin',
        is_approved: 1,
        displayName: `API · ${row.name}`,
        via_api_key: true,
      };
      break;
    }
    if (!req.apiKey) return res.status(403).json({ error: 'Clé API invalide' });
    next();
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};

const requireApiScope = (scope) => (req, res, next) => {
  // Requête authentifiée par clé API : on vérifie le périmètre (module).
  if (req.apiKey) {
    if (req.apiKey.scope === '*' || req.apiKey.scope === scope) return next();
    return res.status(403).json({ error: `Cette clé n'a pas accès au module ${scope}` });
  }
  // Requête authentifiée par JWT (UI/session) : pas de restriction de périmètre.
  if (req.user) return next();
  return res.status(401).json({ error: 'Authentification requise' });
};

const authenticateJWTorApiKey = async (req, res, next) => {
  // Clé API fournie via X-API-Key, ?api_key= ou Authorization: Bearer dsk_...
  if (extractApiKey(req)) {
    return authenticateApiKey(req, res, next);
  }
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authenticateJWT(req, res, next);
  }
  return authenticateApiKey(req, res, next);
};

// Accès humain réservé aux admins (JWT) OU clé API restreinte au module `scope`.
// Idéal pour exposer en lecture des données d'administration sans ouvrir l'accès
// à tous les utilisateurs connectés.
const authenticateAdminOrApiKey = (scope) => (req, res, next) => {
  // Voie clé API : authenticateApiKey gère l'échec (réponse envoyée, callback non appelé).
  if (extractApiKey(req)) {
    return authenticateApiKey(req, res, () => requireApiScope(scope)(req, res, next));
  }
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authenticateAdmin(req, res, next);
  }
  return authenticateApiKey(req, res, () => requireApiScope(scope)(req, res, next));
};

// ─── Passerelle API globale (lecture seule, scopée par module) ──────────────────
// Correspondance segment d'URL (après /api) → périmètre logique (scope) de la clé.
const SEG_TO_SCOPE = {
  tickets: 'tickets', 'auto-resolution': 'tickets',
  tasks: 'tasks',
  'backlog-apps': 'backlog-apps',   // dépôt des demandes des applications (directement ou relayé par l'APM)
  ville: 'ville',
  projets: 'projets', revues: 'projets',
  copieurs: 'copieurs',
  consumable: 'consommables',
  contrats: 'contrats',
  certificates: 'certificates',
  parc: 'parc',
  network: 'reseau',
  infra: 'infra',
  stocks: 'stocks',
  telecom: 'telecom',
  'lignes-mobiles': 'lignes_mobiles',
  mobilite: 'mobilite',
  deploiements: 'deploiements',
  budget: 'finance', finance: 'finance', tiers: 'finance', contacts: 'finance',
  rh: 'rh',
  'rencontres-budgetaires': 'rencontres', 'rencontres-reunions': 'rencontres',
  'directions-services': 'rencontres', 'direction-emails': 'rencontres',
  glpi: 'glpi',
  documents: 'documents', ged: 'documents', storage: 'documents',
  'calendrier-dsi': 'calendrier',
  live: 'live',
  'mail-collector': 'mail',
  transcriptmanager: 'transcript',
  'dsi-dashboard': 'dashboard',
  maps: 'dxf',
  'oracle-automation': 'oracle',
  notes: 'notes',
  dataquery: 'dataquery',
  supext: 'supext',
  'parapheur-apps': 'parapheur',   // dépôt et suivi des documents à signer par les applications, relayés par l'APM
  apps: 'apps',   // API des applications (plan projet) : autorisée par le rattachement de la clé à un projet, voir apiKeyGate
};

// Requêtes POST qui restent en lecture seule par construction : autorisées
// pour une clé de permission 'read' (ex. /dataquery/query, qui exécute un
// SELECT via un rôle PostgreSQL sans droit d'écriture).
const READ_ONLY_POST_PATHS = new Set(['/dataquery/query', '/dataquery/auth/login', '/dataquery/auth/logout']);

// Déduit le périmètre (scope) attendu depuis le chemin relatif à /api.
const scopeForPath = (relPath) => {
  const parts = String(relPath || '').split('?')[0].split('/').filter(Boolean);
  if (parts.length === 0) return null;
  let seg = parts[0];
  if (seg === 'admin') seg = parts[1]; // ex: /admin/rh → rh
  return SEG_TO_SCOPE[seg] || null;
};

// Monté sur /api AVANT les routers. Si une clé API est présente :
//  - authentifie la clé,
//  - n'autorise QUE les requêtes GET (lecture seule),
//  - vérifie que le périmètre de la clé couvre le module ciblé.
// Sans clé API → laisse passer (authentification JWT habituelle).
const apiKeyGate = (req, res, next) => {
  if (!extractApiKey(req)) return next();
  return authenticateApiKey(req, res, () => {
    // /api/apps/* (plan projet des applications) : ni périmètre ni permission d'écriture exigés ici ; la route vérifie
    // que la clé est rattachée à un projet (fiche projet › Plan de l'application) et n'écrit que la copie de CE projet.
    if (scopeForPath(req.path) === 'apps') return next();
    const readOnlyPost = req.method === 'POST' && READ_ONLY_POST_PATHS.has(req.path.replace(/\/+$/, ''));
    if (req.method !== 'GET' && !readOnlyPost && req.apiKey.permissions !== 'read_write') {
      return res.status(403).json({ error: "Clé API en lecture seule : passez la permission de cette clé en 'read_write' (/admin/api-keys) pour autoriser l'écriture" });
    }
    const scope = scopeForPath(req.path);
    if (!scope) {
      return res.status(403).json({ error: 'Ce chemin n\'est pas exposé via clé API' });
    }
    if (req.apiKey.scope !== '*' && req.apiKey.scope !== scope) {
      return res.status(403).json({ error: `Cette clé n'a pas accès au module ${scope}` });
    }
    next();
  });
};

// Laisse passer les requêtes déjà authentifiées par la passerelle (req.apiKey),
// sinon applique le middleware d'origine.
const bypassIfApiKey = (fn) => (req, res, next) => {
  if (req.apiKey) return next();
  return fn(req, res, next);
};

module.exports = {
    authenticateJWT: bypassIfApiKey(authenticateJWT),
    tryAuthenticateJWT,
    authenticateAdmin: bypassIfApiKey(authenticateAdmin),
    authenticateAdminUI: bypassIfApiKey(authenticateAdminUI),
    authenticateInternalOrAdmin: bypassIfApiKey(authenticateInternalOrAdmin),
    authenticateAdminOrFinances: bypassIfApiKey(authenticateAdminOrFinances),
    authenticateServiceFaitManager: bypassIfApiKey(authenticateServiceFaitManager),
    authenticateAdminOrPMO: bypassIfApiKey(authenticateAdminOrPMO),
    authenticateAdminOrContrats: bypassIfApiKey(authenticateAdminOrContrats),
    authenticateMagappControl: bypassIfApiKey(authenticateMagappControl),
    authenticateVibecodingControl: bypassIfApiKey(authenticateVibecodingControl),
    authenticateFastControl: bypassIfApiKey(authenticateFastControl),
    authenticateGLPIControl: bypassIfApiKey(authenticateGLPIControl),
    authenticateConsommablesAdmin: bypassIfApiKey(authenticateConsommablesAdmin),
    authenticatePretsAdmin: bypassIfApiKey(authenticatePretsAdmin),
    authenticateApiKey,
    requireApiScope,
    authenticateJWTorApiKey,
    authenticateAdminOrApiKey,
    apiKeyGate,
    scopeForPath,
    isSuperAdmin,
    isAdminLike,
    isModuleAdmin,
    requireModuleAdmin,
};
