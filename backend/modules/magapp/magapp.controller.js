const { getSqlite, pgDb, pool } = require('../../shared/database');
const { flattenLDAPEntry, decodeLDAPString, parisLocalToUtcISO } = require('../../shared/utils');
const { isAdminLike } = require('../../shared/middleware');
const axios = require('axios');
const path = require('path');
const fs = require('fs');
const mariadb = require('mariadb');
const ldap = require('ldapjs');
const magappAlerts = require('../../shared/magapp_alerts');
const storage = require('../../shared/storage');

// Vibecodeur d'une application ? La liste (« Prénom Nom, Prénom Nom » ou identifiants) est comparée au nom affiché
// et à l'identifiant de l'agent connecté, sans accents, sans casse et quel que soit l'ordre prénom / nom.
function motsNom(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
}
function estVibecodeur(user, vibecodeurs) {
    if (!user) return false;
    const moi = [motsNom(user.displayName), motsNom(user.username), motsNom(String(user.email || '').split('@')[0])].filter(Boolean);
    return String(vibecodeurs || '').split(/[,;]/).map(motsNom).filter(Boolean).some(n => moi.includes(n));
}

// Agent de la DSI ? Référence : la liste des agents du calendrier DSI (hub_calendrier.agents_dsi), par identifiant
// ou par e-mail, hors agents partis. Sert aux applications « Réservée DSI » du magasin.
async function estAgentDsi(user) {
    if (!user || (!user.username && !user.email)) return false;
    try {
        const r = await pool.query(
            `SELECT 1 FROM hub_calendrier.agents_dsi
             WHERE (LOWER(username) = LOWER($1) OR (COALESCE($2, '') <> '' AND LOWER(email) = LOWER($2)))
               AND (date_depart IS NULL OR date_depart >= CURRENT_DATE)
             LIMIT 1`,
            [String(user.username || ''), String(user.email || '')]
        );
        return r.rows.length > 0;
    } catch (e) {
        console.error('[MAGAPP] agents DSI:', e.message);
        return false;
    }
}

function formatLocal(d) {
    const y = d.getFullYear();
    const M = String(d.getMonth() + 1).padStart(2, '0');
    const D = String(d.getDate()).padStart(2, '0');
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    const s = String(d.getSeconds()).padStart(2, '0');
    return `${y}-${M}-${D}T${h}:${m}:${s}`;
}

/**
 * MagApp Controller
 */
// Un administrateur du Magasin d'applications (rôle admin/superadmin ou accès à
// la tuile /admin/magapp) est abonné d'office à toutes les applications.
async function isMagappAdmin(req) {
    if (isAdminLike(req.user)) return true;
    try {
        const db = getSqlite();
        if (db && req.user?.id) {
            const row = await db.get(
                `SELECT 1 FROM user_tiles ut
                 JOIN tile_links tl ON ut.tile_id = tl.tile_id
                 WHERE ut.user_id = ? AND tl.url = '/admin/magapp'`,
                [req.user.id]
            );
            if (row) return true;
        }
    } catch (e) { /* ignore */ }
    return false;
}

// Annuaire AD des agents trouvés dans RH Studio : téléphone (poste) et mobile, une seule recherche LDAP pour tous.
// Rapprochement par e-mail, sinon matricule (employeeID), sinon nom complet. Meilleur effort : {} si AD injoignable.
const normName = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
async function adContactsFor(agents) {
    const ad = await (async () => { try { const db = getSqlite(); const r = db ? await db.get('SELECT * FROM ad_settings WHERE id = 1') : null; return r && r.is_enabled ? r : null; } catch (e) { return null; } })();
    if (!ad || !agents.length) return [];
    const esc = (s) => String(s).replace(/[*()\\\x00]/g, '\\$&');
    const clauses = [];
    for (const a of agents) {
        if (a.email) clauses.push(`(mail=${esc(a.email)})`, `(userPrincipalName=${esc(a.email)})`);
        if (a.matricule) clauses.push(`(employeeID=${esc(a.matricule)})`);
        if (a.nom && a.prenom) clauses.push(`(&(displayName=*${esc(a.prenom)}*)(displayName=*${esc(a.nom)}*))`);
    }
    if (!clauses.length) return [];
    const pick = (v) => String(Array.isArray(v) ? (v[0] || '') : (v || '')).trim();
    return new Promise((resolve) => {
        const found = [];
        let settled = false;
        const client = ldap.createClient({ url: `ldap://${ad.host}:${ad.port || 389}`, connectTimeout: 5000, timeout: 8000 });
        const finish = () => { if (settled) return; settled = true; clearTimeout(guard); try { client.destroy(); } catch (e) { /* ignore */ } resolve(found); };
        const guard = setTimeout(finish, 10000);
        client.on('error', finish);
        client.bind(ad.bind_dn, ad.bind_password, (err) => {
            if (err) return finish();
            const opts = { filter: `(&(objectClass=user)(|${clauses.join('')}))`, scope: 'sub', sizeLimit: 100, attributes: ['displayName', 'mail', 'userPrincipalName', 'employeeID', 'telephoneNumber', 'mobile'] };
            try {
                client.search(ad.base_dn, opts, (e2, sr) => {
                    if (e2) return finish();
                    sr.on('searchEntry', (entry) => {
                        const u = flattenLDAPEntry(entry);
                        found.push({
                            displayName: decodeLDAPString(pick(u.displayName)), mail: pick(u.mail).toLowerCase(), upn: pick(u.userPrincipalName).toLowerCase(),
                            employeeID: pick(u.employeeID), telephone: pick(u.telephoneNumber), mobile: pick(u.mobile),
                        });
                    });
                    sr.on('error', finish);
                    sr.on('end', finish);
                });
            } catch (e3) { finish(); }
        });
    });
}

// Codes de service (ex. « BF8 ») par libellé, d'après l'organigramme RH (caché 30 min) : RH Studio ne renvoie que les libellés.
let serviceCodeCache = { ts: 0, map: new Map() };
async function serviceCodesByLabel() {
    if (Date.now() - serviceCodeCache.ts < 30 * 60 * 1000 && serviceCodeCache.map.size) return serviceCodeCache.map;
    const map = new Map();
    try {
        const v2 = await pgDb.get('SELECT COUNT(*) c FROM oracle.rh_siim_organigramme_v2').catch(() => ({ c: 0 }));
        const table = Number(v2.c) > 0 ? 'oracle.rh_siim_organigramme_v2' : 'oracle.rh_siim_organigramme';
        const rows = await pgDb.all(`SELECT DISTINCT "SERVICE" AS scode, "SERVICE_L" AS slabel FROM ${table} WHERE "SERVICE" IS NOT NULL AND "SERVICE" NOT LIKE '$%' AND "SERVICE" != ''`);
        for (const r of rows) { const k = normName(r.slabel), c = String(r.scode || '').trim(); if (k && c && !map.has(k)) map.set(k, c); }
        serviceCodeCache = { ts: Date.now(), map };
    } catch (e) { /* codes indisponibles : on n'affiche simplement pas le code */ }
    return map;
}

// Fonctionnalités (colonnes magapp.settings.show_*) pouvant être réservées à quelques agents
const FEATURE_KEYS = ['tickets', 'subscriptions', 'health_check', 'create_buttons', 'ideas', 'rencontres', 'library', 'consommables', 'chat_live',
    'transcript_manager', 'parapheur', 'pdf_tools', 'tool_incident', 'tool_demande', 'tasks', 'notes', 'reunions', 'agent_search', 'virement_credits', 'mes_factures', 'entretiens_pro', 'assistant_finances', 'del_ivry', 'mes_conges', 'sdsi', 'datagouv'];

const MagAppController = {
    // GET /api/magapp/agent-search?q= — BETA « Recherche d'agent » : annuaire RH Studio (lecture seule).
    // Renvoie prénom, nom, matricule, service, direction, et e-mail / téléphone quand RH Studio les connaît.
    searchRhAgents: async (req, res) => {
        try {
            const q = String(req.query.q || '').trim();
            if (q.length < 2) return res.json({ agents: [], configured: true });
            const rhStudio = require('../../shared/rh_studio');
            if (!(await rhStudio.getConfig())) return res.status(503).json({ message: "RH Studio n'est pas configuré." });
            const pick = (a, keys) => { for (const k of keys) { const v = a[k]; if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim(); } return ''; };
            const list = await rhStudio.searchAgents(q);
            const agents = (list || []).map(a => ({
                matricule: pick(a, ['matricule']),
                prenom: pick(a, ['prenom']),
                nom: pick(a, ['nom']),
                service: pick(a, ['service']),
                service_code: pick(a, ['service_code', 'code_service', 'serviceCode', 'codeService']),
                direction: pick(a, ['direction']),
                fonction: pick(a, ['fonction']),
                email: pick(a, ['email', 'mail']),
                telephone: pick(a, ['telephone', 'telephone_pro', 'tel', 'phone']),
                mobile: pick(a, ['mobile', 'portable']),
            }));
            // Référentiel RH de la Ville (extrait Oracle) : intitulé du poste (POSTE_L, ex. « Directeur·trice des Systèmes d'Information »)
            // et code du service. RH Studio n'envoie que la « fonction » (FONCTION_L, plus générique) : on la garde en repli.
            const codes = await serviceCodesByLabel();
            const refs = new Map();
            try {
                const mats = [...new Set(agents.map(a => a.matricule).filter(m => /^[0-9A-Za-z]+$/.test(m)))];
                if (mats.length) {
                    const rows = await pgDb.all(`SELECT "MATRICULE", "POSTE_L", "SERVICE" FROM oracle.rh_v_extract_dsi WHERE "MATRICULE" IN (${mats.map(m => `'${m}'`).join(',')})`);
                    for (const r of rows) if (!refs.has(String(r.MATRICULE).trim())) refs.set(String(r.MATRICULE).trim(), r);
                }
            } catch (e) { /* référentiel indisponible : repli sur les données RH Studio */ }
            for (const a of agents) {
                const ref = refs.get(a.matricule);
                a.poste = (ref && String(ref.POSTE_L || '').trim()) || '';
                if (!a.service_code && ref && String(ref.SERVICE || '').trim()) a.service_code = String(ref.SERVICE).trim();
                if (!a.service_code && a.service) a.service_code = codes.get(normName(a.service)) || '';
            }
            // Téléphone / mobile (et e-mail manquant) lus dans l'AD, source de référence pour les numéros
            const contacts = await adContactsFor(agents);
            for (const a of agents) {
                const email = a.email.toLowerCase();
                const full = normName(`${a.prenom} ${a.nom}`), full2 = normName(`${a.nom} ${a.prenom}`);
                const c = contacts.find(x => email && (x.mail === email || x.upn === email))
                    || contacts.find(x => a.matricule && x.employeeID === a.matricule)
                    || contacts.find(x => { const n = normName(x.displayName); return n && (n === full || n === full2); });
                if (!c) continue;
                if (c.telephone) a.telephone = c.telephone;
                if (c.mobile) a.mobile = c.mobile;
                if (!a.email && c.mail) a.email = c.mail;
            }
            res.json({ agents, configured: true });
        } catch (e) {
            res.status(502).json({ message: e.message });
        }
    },

    // Categories
    getCategories: async (req, res) => {
        try {
            let categories = await pgDb.all('SELECT * FROM magapp_categories ORDER BY display_order ASC, name ASC');
            // La rubrique VibeCoding (applications vibecodées) n'est visible que de la DSI :
            // administrateurs du magasin et agents de la DSI (même règle que « Réservée DSI »).
            if (!(await isMagappAdmin(req)) && !(await estAgentDsi(req.user))) categories = categories.filter(c => !/^vibe ?coding$/i.test(String(c.name || '').trim()));
            res.json(categories);
        } catch (err) {
            console.error('[MAGAPP] Error fetching categories:', err.message);
            res.status(500).json({ message: 'Error fetching categories' });
        }
    },

    createCategory: async (req, res) => {
        try {
            const { name, icon, display_order } = req.body;
            if (!name) return res.status(400).json({ message: 'Le nom est requis' });
            const result = await pgDb.run(
                'INSERT INTO magapp_categories (name, icon, display_order) VALUES (?, ?, ?)',
                [name, icon || '', display_order || 0]
            );
            res.json({ id: result.lastID, message: 'Catégorie créée' });
        } catch (err) {
            console.error('[MAGAPP] Error creating category:', err.message);
            res.status(500).json({ message: 'Error creating category', error: err.message });
        }
    },

    updateCategory: async (req, res) => {
        try {
            const { id } = req.params;
            const { name, icon, display_order } = req.body;
            await pgDb.run(
                'UPDATE magapp_categories SET name = ?, icon = ?, display_order = ? WHERE id = ?',
                [name, icon || '', display_order || 0, id]
            );
            res.json({ message: 'Catégorie mise à jour' });
        } catch (err) {
            console.error('[MAGAPP] Error updating category:', err.message);
            res.status(500).json({ message: 'Error updating category', error: err.message });
        }
    },

    deleteCategory: async (req, res) => {
        try {
            const { id } = req.params;
            await pgDb.run('DELETE FROM magapp_categories WHERE id = ?', [id]);
            res.json({ message: 'Catégorie supprimée' });
        } catch (err) {
            console.error('[MAGAPP] Error deleting category:', err.message);
            res.status(500).json({ message: 'Error deleting category', error: err.message });
        }
    },

    // Apps
    getApps: async (req, res) => {
        try {
            let apps = await pgDb.all(`
                SELECT a.*,
                CASE WHEN (SELECT COUNT(*) FROM magapp.maintenances WHERE app_id = a.id AND start_date <= CURRENT_TIMESTAMP AND end_date >= CURRENT_TIMESTAMP) > 0 THEN 1 ELSE a.is_maintenance END as is_maintenance,
                (SELECT COUNT(*) FROM magapp.app_users WHERE app_id = a.id) as user_count,
                (SELECT COUNT(*) FROM magapp.app_docs WHERE app_id = a.id AND is_obsolete = FALSE AND is_technical = FALSE) as normal_doc_count,
                (SELECT COUNT(*) FROM magapp.app_docs WHERE app_id = a.id AND is_obsolete = FALSE AND is_technical = TRUE) as technical_doc_count,
                (SELECT COUNT(*) FROM magapp.app_docs WHERE app_id = a.id AND is_obsolete = FALSE) as doc_count,
                (SELECT COUNT(*) FROM magapp.maintenances WHERE app_id = a.id AND start_date > CURRENT_TIMESTAMP) as future_maintenance_count,
                (SELECT COUNT(*) FROM magapp.maintenances WHERE app_id = a.id AND start_date <= CURRENT_TIMESTAMP AND end_date >= CURRENT_TIMESTAMP) as ongoing_maintenance_count,
                -- Prochaine maintenance planifiée (pas encore commencée) : pour la pastille
                -- "Maintenance à venir" du Magasin d'applications (magapp-frontend).
                (SELECT json_build_object(
                    'id', m.id, 'name', m.name, 'description', m.description,
                    'severity', m.severity, 'has_interruption', m.has_interruption,
                    -- Explicitement marqué UTC ("Z") : sans ça, une chaîne naïve comme
                    -- "2026-09-28T06:00:00" serait mal réinterprétée côté navigateur
                    -- comme de l'heure locale au lieu de son vrai instant UTC.
                    'start_date', to_char(m.start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                    'end_date', to_char(m.end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                 )
                 FROM magapp.maintenances m
                 WHERE m.app_id = a.id AND m.start_date > CURRENT_TIMESTAMP
                 ORDER BY m.start_date ASC LIMIT 1
                ) as next_maintenance
                FROM magapp_apps a
                ORDER BY a.name ASC
            `);
            // Admin du magasin = rôle admin global OU tuile /admin/magapp
            let isMagappAdmin = isAdminLike(req.user);
            if (!isMagappAdmin && req.user && req.user.id) {
                try {
                    const db = getSqlite();
                    const authorized = await db.get(`
                        SELECT 1 FROM user_tiles ut
                        JOIN tile_links tl ON ut.tile_id = tl.tile_id
                        WHERE ut.user_id = ? AND tl.url = '/admin/magapp'
                    `, [req.user.id]);
                    isMagappAdmin = !!authorized;
                } catch (e) {
                    console.error('[MAGAPP] Error checking tile for DSI-only filter:', e.message);
                }
            }
            // « Réservée DSI » : visible des administrateurs du magasin et des agents de la DSI.
            const voitDsi = isMagappAdmin || (await estAgentDsi(req.user));
            if (!voitDsi) {
                apps = apps.filter(a => !a.dsi_only);
            }
            // Application privée : seuls ses vibecodeurs l'ouvrent ; pour les autres, l'adresse n'est pas envoyée
            // (l'administration du magasin la reçoit avec ?admin=1, pour pouvoir modifier la fiche).
            const pourAdministration = isMagappAdmin && req.query.admin === '1';
            apps = apps.map(a => (a.prive && !pourAdministration && !estVibecodeur(req.user, a.vibecodeurs)
                ? { ...a, url: '', url_test: '', prive_bloque: true } : a));
            // Application vibecodée : elle apparaît AUSSI dans la rubrique VibeCoding (en plus de sa rubrique de base),
            // pour la DSI seulement. extra_category_ids est lu par le magasin (magapp-frontend).
            if (voitDsi) {
                try {
                    const vibe = await require('./vibecoding.bootstrap').categorieVibeCoding();
                    if (vibe) apps = apps.map(a => (a.vibecode && a.category_id !== vibe ? { ...a, extra_category_ids: [vibe] } : a));
                } catch (e) { console.error('[MAGAPP] rubrique VibeCoding:', e.message); }
            }

            // Montant total (TTC) des commandes associées à chaque logiciel (via oracle.oracle_links.app_id).
            try {
                const linkRes = await pool.query(`
                    SELECT ol.app_id, c."COMMANDE_MONTANT_TTC" AS ttc
                    FROM oracle.oracle_links ol
                    JOIN oracle.gf_oracle_commande c ON TRIM(c."COMMANDE_COMMANDE") = ol.target_id
                    WHERE ol.target_table = 'orders' AND ol.app_id IS NOT NULL
                `);
                const parseNum = (val) => {
                    if (val === undefined || val === null || val === '') return 0;
                    const n = parseFloat(String(val).trim().replace(',', '.').replace(/[^\d.\-]/g, ''));
                    return isNaN(n) ? 0 : n;
                };
                const amountByApp = {};
                const countByApp = {};
                for (const r of linkRes.rows) {
                    const k = String(r.app_id);
                    amountByApp[k] = (amountByApp[k] || 0) + parseNum(r.ttc);
                    countByApp[k] = (countByApp[k] || 0) + 1;
                }
                apps = apps.map(a => ({
                    ...a,
                    orders_amount: amountByApp[String(a.id)] || 0,
                    orders_count: countByApp[String(a.id)] || 0,
                }));
            } catch (e) {
                console.error('[MAGAPP] orders_amount par app:', e.message);
            }

            res.json(apps);
        } catch (err) {
            console.error('[MAGAPP] Error fetching apps:', err.message);
            res.status(500).json({ message: 'Error fetching apps' });
        }
    },

    createApp: async (req, res) => {
        try {
            const { name, category_id, description, url, url_test, icon, display_order, is_maintenance, maintenance_start, maintenance_end, app_type, present_magapp, present_onboard, email_createur, mercator_id, mercator_name, project_manager_username, project_manager_name, dsi_only, vibecode, vibecodeurs, depot, prive } = req.body;

            const result = await pgDb.run(`
                INSERT INTO magapp_apps (name, category_id, description, url, url_test, icon, display_order, is_maintenance, maintenance_start, maintenance_end, app_type, present_magapp, present_onboard, email_createur, mercator_id, mercator_name, project_manager_username, project_manager_name, dsi_only, vibecode, vibecodeurs, depot, prive)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [name, category_id, description, url, url_test || null, icon, display_order, is_maintenance, maintenance_start || null, maintenance_end || null, app_type, present_magapp, present_onboard, email_createur, mercator_id || null, mercator_name || null, project_manager_username || '', project_manager_name || '', !!dsi_only, !!vibecode, String(vibecodeurs || '').trim(), String(depot || '').trim(), !!prive]);

            res.json({ id: result.lastID, message: 'Application créée' });
        } catch (err) {
            console.error('[MAGAPP] Error creating app:', err.message);
            res.status(500).json({ message: 'Error creating app', error: err.message });
        }
    },

    updateApp: async (req, res) => {
        try {
            const { id } = req.params;
            const { name, category_id, description, url, url_test, icon, display_order, is_maintenance, maintenance_start, maintenance_end, app_type, present_magapp, present_onboard, email_createur, mercator_id, mercator_name, project_manager_username, project_manager_name, dsi_only, vibecode, vibecodeurs, depot, prive } = req.body;

            await pgDb.run(`
                UPDATE magapp_apps
                SET name = ?, category_id = ?, description = ?, url = ?, url_test = ?, icon = ?, display_order = ?, is_maintenance = ?, maintenance_start = ?, maintenance_end = ?, app_type = ?, present_magapp = ?, present_onboard = ?, email_createur = ?, mercator_id = ?, mercator_name = ?, project_manager_username = ?, project_manager_name = ?, dsi_only = ?, vibecode = COALESCE(?, vibecode), vibecodeurs = COALESCE(?, vibecodeurs), depot = COALESCE(?, depot), prive = COALESCE(?, prive)
                WHERE id = ?
            `, [name, category_id, description, url, url_test || null, icon, display_order, is_maintenance, maintenance_start || null, maintenance_end || null, app_type, present_magapp, present_onboard, email_createur, mercator_id || null, mercator_name || null, project_manager_username || '', project_manager_name || '', !!dsi_only, vibecode === undefined ? null : !!vibecode, vibecodeurs === undefined ? null : String(vibecodeurs || '').trim(), depot === undefined ? null : String(depot || '').trim(), prive === undefined ? null : !!prive, id]);

            res.json({ message: 'Application mise à jour' });
        } catch (err) {
            console.error('[MAGAPP] Error updating app:', err.message);
            res.status(500).json({ message: 'Error updating app', error: err.message });
        }
    },

    deleteApp: async (req, res) => {
        try {
            const { id } = req.params;

            await pgDb.run('DELETE FROM magapp_apps WHERE id = ?', [id]);

            res.json({ message: 'Application supprimée' });
        } catch (err) {
            console.error('[MAGAPP] Error deleting app:', err.message);
            res.status(500).json({ message: 'Error deleting app', error: err.message });
        }
    },

    // Mercator Apps (MariaDB)
    getMercatorApps: async (req, res) => {
        try {
            const db = getSqlite();
            const mariadbSettings = await db.get('SELECT * FROM mariadb_settings WHERE type = ?', ['MAIN']);
            if (!mariadbSettings || !mariadbSettings.is_enabled) {
                return res.json([]);
            }
            const conn = await mariadb.createConnection({
                host: mariadbSettings.host, 
                port: mariadbSettings.port, 
                user: mariadbSettings.user,
                password: mariadbSettings.password, 
                database: mariadbSettings.database, 
                connectTimeout: 5000
            });
            // Table réelle : "applications" (pas "m_applications", qui n'existe pas
            // — la requête échouait silencieusement depuis un moment, cf. erreur
            // 1146 "Table 'mercator.m_applications' doesn't exist" dans les logs).
            // deleted_at IS NULL exclut les applications décommissionnées (soft-delete Laravel).
            const rows = await conn.query('SELECT id, name, description FROM applications WHERE deleted_at IS NULL ORDER BY name');
            await conn.end();
            res.json(rows);
        } catch (err) {
            console.error('[MAGAPP] Error fetching mercator apps:', err.message);
            res.json([]);
        }
    },

    // Health Check
    healthCheck: async (req, res) => {
        try {
            const apps = await pgDb.all('SELECT id, url FROM magapp_apps WHERE is_maintenance = 0');
            const results = {};

            const checkApp = async (app) => {
                // Guide de survie : document servi par DSI Hub lui-même (adresse relative).
                if (app.url === require('./guide.controller').APP_URL) {
                    results[app.id] = 'ok';
                    return;
                }
                if (!app.url || !app.url.startsWith('http')) {
                    results[app.id] = 'fail';
                    return;
                }
                try {
                    const config = {
                        timeout: 5000,
                        validateStatus: (status) => (status >= 200 && status < 400) || status === 401 || status === 403
                    };

                    try {
                        await axios.head(app.url.trim(), config);
                        results[app.id] = 'ok';
                    } catch (error) {
                        await axios.get(app.url.trim(), config);
                        results[app.id] = 'ok';
                    }
                } catch (error) {
                    results[app.id] = 'fail';
                }
            };

            const BATCH_SIZE = 10;
            for (let i = 0; i < apps.length; i += BATCH_SIZE) {
                const batch = apps.slice(i, i + BATCH_SIZE);
                await Promise.all(batch.map(checkApp));
            }

            res.json({ results });
        } catch (err) {
            console.error('[MAGAPP] Health Check Error:', err);
            res.status(500).json({ message: 'Erreur lors du test des applications' });
        }
    },

    // Favorites
    getFavorites: async (req, res) => {
        const { username } = req.query;
        if (!username) return res.status(400).json({ message: 'Username requis' });
        try {
            const favorites = await pgDb.all('SELECT app_id FROM magapp_favorites WHERE username = ?', [username]);
            res.json(favorites.map(f => f.app_id));
        } catch (err) {
            console.error('[MAGAPP] Error reading favorites:', err.message);
            res.status(500).json({ message: 'Erreur lecture favoris' });
        }
    },

    addFavorite: async (req, res) => {
        const { username, app_id } = req.body;
        if (!username || !app_id) return res.status(400).json({ message: 'Données manquantes' });
        try {
            await pgDb.run('INSERT INTO magapp_favorites (username, app_id) VALUES (?, ?)', [username, app_id]);
            res.json({ message: 'Ajouté aux favoris' });
        } catch (err) {
            console.error('[MAGAPP] Error adding favorite:', err.message);
            res.status(500).json({ message: 'Erreur ajout favoris' });
        }
    },

    removeFavorite: async (req, res) => {
        const { username, app_id } = req.query;
        if (!username || !app_id) return res.status(400).json({ message: 'Données manquantes' });
        try {
            await pgDb.run('DELETE FROM magapp_favorites WHERE username = ? AND app_id = ?', [username, app_id]);
            res.json({ message: 'Retiré des favoris' });
        } catch (err) {
            console.error('[MAGAPP] Error removing favorite:', err.message);
            res.status(500).json({ message: 'Erreur suppression favoris' });
        }
    },

    // Suivi d'usage de « Mes outils DSI » (ouverture de la modale + clic sur un outil).
    recordToolUsage: async (req, res) => {
        const tool = String(req.body?.tool || '').trim().slice(0, 255);
        if (!tool) return res.status(400).json({ message: 'Outil manquant' });
        // Session ouverte avec le mot de passe universel : ce n'est pas l'agent, on ne trace rien.
        if (req.user?.universal) return res.status(204).end();
        const username = String(req.body?.username || req.user?.username || 'Anonyme').trim().slice(0, 255);
        const ip_address = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
        try {
            await pool.query(
                'INSERT INTO magapp.tool_usage (username, tool, ip_address, user_agent) VALUES ($1, $2, $3, $4)',
                [username, tool, ip_address, req.headers['user-agent'] || null]
            );
            res.status(204).end();
        } catch (err) {
            console.error('[MAGAPP] Error recording tool usage:', err.message);
            res.status(500).json({ message: 'Erreur suivi outil' });
        }
    },

    // Admin : recherche des agents ayant une activité tracée dans le MagApp.
    searchActivityUsers: async (req, res) => {
        const q = String(req.query.q || '').trim();
        if (q.length < 2) return res.json([]);
        try {
            const r = await pool.query(`
                WITH act AS (
                    SELECT LOWER(username) AS username, clicked_at AS at FROM magapp.clicks
                    UNION ALL
                    SELECT LOWER(username), used_at FROM magapp.tool_usage
                )
                SELECT a.username, MAX(u.displayname) AS display_name, MAX(u.email) AS email,
                       COUNT(*)::int AS actions, to_char(MAX(a.at), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_at
                FROM act a
                LEFT JOIN magapp.users u ON LOWER(u.username) = a.username
                WHERE a.username <> 'anonyme'
                  AND (a.username ILIKE $1 OR u.displayname ILIKE $1 OR u.email ILIKE $1)
                GROUP BY a.username
                ORDER BY MAX(a.at) DESC
                LIMIT 30`, [`%${q}%`]);
            res.json(r.rows);
        } catch (err) {
            console.error('[MAGAPP] Error searching activity users:', err.message);
            res.status(500).json({ message: 'Erreur recherche agents' });
        }
    },

    // Admin : clics sur les applications et usage de « Mes outils DSI » d'un agent.
    // Les sessions ouvertes avec le mot de passe universel ne sont jamais enregistrées.
    getUserActivity: async (req, res) => {
        const username = String(req.query.username || '').trim();
        if (!username) return res.status(400).json({ message: 'Agent manquant' });
        try {
            const r = await pool.query(`
                -- Horodatages stockés en UTC (TIMESTAMP sans fuseau) : renvoyés en ISO « Z ».
                SELECT kind, label, ip_address, to_char(at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at FROM (
                    SELECT 'app' AS kind, COALESCE(a.name, 'Application #' || c.app_id) AS label, c.clicked_at AS at, c.ip_address
                    FROM magapp.clicks c LEFT JOIN magapp.apps a ON a.id = c.app_id
                    WHERE LOWER(c.username) = LOWER($1)
                    UNION ALL
                    SELECT CASE WHEN t.tool = 'Mes outils DSI' THEN 'tools_menu' ELSE 'tool' END, t.tool, t.used_at, t.ip_address
                    FROM magapp.tool_usage t
                    WHERE LOWER(t.username) = LOWER($1)
                ) x
                ORDER BY x.at DESC
                LIMIT 1000`, [username]);
            res.json(r.rows);
        } catch (err) {
            console.error('[MAGAPP] Error fetching user activity:', err.message);
            res.status(500).json({ message: 'Erreur activité agent' });
        }
    },

    // Tracking
    recordClick: async (req, res) => {
        // Session ouverte avec le mot de passe universel : ce n'est pas l'agent, on ne trace rien.
        if (req.user?.universal) return res.json({ message: 'Non tracé' });
        const { app_id } = req.body;
        const username = req.body.username || req.user?.username;
        const ip_address = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
        const user_agent = req.headers['user-agent'];

        try {
            await pgDb.run(
                'INSERT INTO magapp_clicks (app_id, username, ip_address, user_agent) VALUES (?, ?, ?, ?)',
                [app_id, username || 'Anonyme', ip_address, user_agent]
            );

            if (username && username !== 'Anonyme') {
                try {
                    let displayName = username;
                    const db = getSqlite();
                    const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
                    if (adSettings && adSettings.is_enabled) {
                        const ldapResult = await new Promise((resolve, reject) => {
                            const client = ldap.createClient({ url: `ldap://${adSettings.host}:${adSettings.port}` });
                            client.bind(adSettings.bind_dn, adSettings.bind_password, (err) => {
                                if (err) { client.destroy(); return reject(err); }

                                const filter = `(sAMAccountName=${username})`;
                                const entries = [];
                                client.search(adSettings.base_dn, {
                                    filter,
                                    scope: 'sub',
                                    attributes: ['displayName', 'cn'],
                                    sizeLimit: 1
                                }, (err, searchRes) => {
                                    if (err) { client.destroy(); return reject(err); }
                                    searchRes.on('searchEntry', (entry) => {
                                        const obj = flattenLDAPEntry(entry);
                                        if (obj) entries.push(obj);
                                    });
                                    searchRes.on('end', () => { client.destroy(); resolve(entries.length > 0 ? entries[0] : null); });
                                    searchRes.on('error', (err) => { client.destroy(); reject(err); });
                                });
                            });
                        });
                        if (ldapResult && ldapResult.displayName) {
                            displayName = ldapResult.displayName;
                        }
                    }

                    await pgDb.run(`
                        INSERT INTO magapp.app_users (app_id, username, display_name, last_connection, source)
                        VALUES (?, ?, ?, CURRENT_TIMESTAMP, 'magapp')
                        ON CONFLICT (app_id, username)
                        DO UPDATE SET last_connection = EXCLUDED.last_connection, display_name = EXCLUDED.display_name
                    `, [app_id, username.toLowerCase(), displayName]);
                } catch (trackErr) {
                    console.warn('[MAGAPP TRACK] Error auto-tracking user:', trackErr.message);
                }
            }

            res.json({ message: 'Click recorded' });
        } catch (error) {
            console.error('[MAGAPP TRACK] Error recording click:', error.message);
            res.status(500).json({ message: 'Error recording click', error: error.message });
        }
    },

    // Subscriptions
    subscribe: async (req, res) => {
        const { app_id, email } = req.body;
        if (!app_id || !email) return res.status(400).json({ message: 'Données manquantes' });

        try {
            await pgDb.run(
                'INSERT INTO magapp_subscriptions (app_id, email) VALUES (?, ?)',
                [app_id, email]
            );
            res.json({ message: 'Vous recevrez désormais les notifications de maintenance pour cette application.' });
        } catch (error) {
            console.error('[MAGAPP] Error subscribing:', error.message);
            res.status(500).json({ message: "Erreur lors de l'abonnement", error: error.message });
        }
    },

    getUserSubscriptions: async (req, res) => {
        const { email } = req.query;
        if (!email) return res.status(400).json({ message: 'Email requis' });
        try {
            const subs = await pgDb.all('SELECT app_id FROM magapp_subscriptions WHERE email = ?', [email]);
            res.json(subs.map(s => s.app_id));
        } catch (err) {
            console.error('[MAGAPP] Error fetching user subscriptions:', err.message);
            res.status(500).json({ message: 'Erreur lecture abonnements' });
        }
    },

    unsubscribe: async (req, res) => {
        const { email, app_id } = req.query;
        if (!email || !app_id) return res.status(400).json({ message: 'Données manquantes' });
        try {
            if (await isMagappAdmin(req)) {
                return res.status(403).json({ message: "En tant qu'administrateur du Magasin d'applications, vous êtes abonné d'office à toutes les applications." });
            }
            await pgDb.run('DELETE FROM magapp_subscriptions WHERE email = ? AND app_id = ?', [email, app_id]);
            res.json({ message: 'Désabonné avec succès' });
        } catch (err) {
            console.error('[MAGAPP] Error unsubscribing:', err.message);
            res.status(500).json({ message: 'Erreur désabonnement' });
        }
    },

    // Liste détaillée des abonnements de l'agent (avec préférence d'alerte mail).
    // Les administrateurs du Magasin sont abonnés d'office à TOUTES les applications.
    getMySubscriptions: async (req, res) => {
        try {
            const email = String(req.query.email || req.user?.email || '').toLowerCase();
            const isAdmin = await isMagappAdmin(req);

            if (isAdmin) {
                const apps = await pgDb.all(
                    `SELECT id, name, icon, app_type, is_maintenance FROM magapp.apps ORDER BY name`
                );
                return res.json({
                    is_admin: true,
                    email,
                    subscriptions: apps.map(a => ({
                        app_id: a.id, app_name: a.name, icon: a.icon,
                        is_maintenance: a.is_maintenance, email_alerts: true, forced: true,
                    })),
                });
            }

            if (!email) return res.json({ is_admin: false, email: '', subscriptions: [] });

            const rows = await pgDb.all(
                `SELECT s.app_id, s.email_alerts, a.name AS app_name, a.icon, a.is_maintenance
                 FROM magapp.subscriptions s
                 JOIN magapp.apps a ON a.id = s.app_id
                 WHERE LOWER(s.email) = ?
                 ORDER BY a.name`,
                [email]
            );
            res.json({
                is_admin: false,
                email,
                subscriptions: rows.map(r => ({
                    app_id: r.app_id, app_name: r.app_name, icon: r.icon,
                    is_maintenance: r.is_maintenance, email_alerts: r.email_alerts !== false, forced: false,
                })),
            });
        } catch (error) {
            console.error('[MAGAPP] Error fetching my subscriptions:', error.message);
            res.status(500).json({ message: 'Erreur lecture abonnements', error: error.message });
        }
    },

    // Active/désactive l'alerte mail pour une application donnée.
    updateSubscriptionPrefs: async (req, res) => {
        try {
            const appId = parseInt(req.params.app_id, 10);
            const email = String(req.body.email || req.query.email || req.user?.email || '').toLowerCase();
            if (!email || !appId) return res.status(400).json({ message: 'Données manquantes' });
            if (await isMagappAdmin(req)) {
                return res.status(403).json({ message: "En tant qu'administrateur du Magasin d'applications, vous êtes abonné d'office à toutes les applications." });
            }
            const emailAlerts = req.body.email_alerts !== false;
            await pool.query(
                `INSERT INTO magapp.subscriptions (app_id, email, email_alerts) VALUES ($1, $2, $3)
                 ON CONFLICT (email, app_id) DO UPDATE SET email_alerts = EXCLUDED.email_alerts`,
                [appId, email, emailAlerts]
            );
            res.json({ message: 'Préférence enregistrée', email_alerts: emailAlerts });
        } catch (error) {
            console.error('[MAGAPP] Error updating subscription prefs:', error.message);
            res.status(500).json({ message: 'Erreur enregistrement préférence', error: error.message });
        }
    },

    // Admin Subscriptions
    getAllSubscriptions: async (req, res) => {
        try {
            const subs = await pgDb.all(`
                SELECT s.*, a.name as app_name 
                FROM magapp_subscriptions s
                JOIN magapp_apps a ON s.app_id = a.id
                ORDER BY a.name, s.email
            `);
            res.json(subs);
        } catch (error) {
            console.error('[MAGAPP] Error fetching all subscriptions:', error.message);
            res.status(500).json({ message: 'Erreur lecture abonnements', error: error.message });
        }
    },

    deleteSubscription: async (req, res) => {
        try {
            await pgDb.run('DELETE FROM magapp_subscriptions WHERE id = ?', [req.params.id]);
            res.json({ message: 'Abonnement supprimé' });
        } catch (error) {
            console.error('[MAGAPP] Error deleting subscription:', error.message);
            res.status(500).json({ message: 'Erreur suppression abonnement', error: error.message });
        }
    },

    // Tickets (hub_tickets) for MagApp
    getUserTickets: async (req, res) => {
        const { email } = req.query;
        if (!email) return res.status(400).json({ message: 'Email requis' });
        try {
            const username = email.split('@')[0].toLowerCase();
            console.log(`[MAGAPP TICKETS] Searching for ${email} / ${username} in hub_tickets`);
            const tickets = await pgDb.all(`
                SELECT t.glpi_id, t.title, t.content, s.label as status_label, t.date_creation, t.type, t.status, t.solution
                FROM hub_tickets.tickets t
                LEFT JOIN hub_tickets.ticket_status s ON t.status = s.id
                WHERE LOWER(COALESCE(t.requester_email_22, '')) = $1
                   OR LOWER(COALESCE(REPLACE(t.requester_email_22, '@ivry94.fr', ''), '')) = $2
                ORDER BY t.glpi_id DESC
            `, [email.toLowerCase(), username]);
            console.log(`[MAGAPP TICKETS] Found ${tickets.length} tickets for ${email}`);
            res.json(tickets);
        } catch (err) {
            console.error('[MAGAPP] Erreur tickets list:', err);
            res.status(500).json({ message: 'Erreur lecture tickets' });
        }
    },

    getTicketsCount: async (req, res) => {
        const { email } = req.query;
        if (!email) return res.status(400).json({ message: 'Email requis' });
        try {
            const username = email.split('@')[0].toLowerCase();
            const result = await pgDb.get(`
                SELECT COUNT(*) as count 
                FROM hub_tickets.tickets t
                WHERE (LOWER(COALESCE(t.requester_email_22, '')) = $1 
                   OR LOWER(COALESCE(REPLACE(t.requester_email_22, '@ivry94.fr', ''), '')) = $2) AND t.status NOT IN (6, 7, 8)
            `, [email.toLowerCase(), username]);
            res.json({ count: result?.count || 0 });
        } catch (err) {
            console.error('[MAGAPP] Erreur tickets-count:', err);
            res.status(500).json({ message: 'Erreur lecture tickets' });
        }
    },

    getHighPriorityIncidents: async (req, res) => {
        try {
            const tickets = await pgDb.all(`
                SELECT t.glpi_id, t.title, s.label as status_label, t.date_creation
                FROM hub_tickets.tickets t
                LEFT JOIN hub_tickets.ticket_status s ON t.status = s.id
                WHERE t.type::text = '1' AND (t.urgency >= 5 OR t.priority >= 5) AND t.status NOT IN (5, 6, 7, 8)
                ORDER BY t.date_creation DESC
                LIMIT 5
            `);
            res.json(tickets);
        } catch (err) {
            console.error('[MAGAPP] Erreur high priority incidents:', err);
            res.status(500).json({ message: 'Erreur lecture incidents haute priorité' });
        }
    },

    getObservedTickets: async (req, res) => {
        const { email, showClosed } = req.query;
        if (!email) return res.status(400).json({ message: 'Email requis' });
        try {
            const includeClosed = showClosed === 'true';
            const statusFilter = includeClosed ? '' : 'AND t.status NOT IN (5, 6, 7, 8)';
            const emailLower = email.toLowerCase();
            const username = emailLower.split('@')[0];
            
            const tickets = await pool.query(`
                SELECT t.glpi_id, t.title, t.content, s.label as status_label,
                       t.date_creation, t.type, t.status, t.solution, t.source,
                       COALESCE(NULLIF(t.requester_email_22, ''), '') as requester_email,
                       COALESCE(NULLIF(t.requester_name, ''), t.requester_email_22, '') as requester_name
                FROM hub_tickets.tickets t
                LEFT JOIN hub_tickets.ticket_status s ON t.status = s.id
                WHERE EXISTS (
                    SELECT 1 FROM hub_tickets.observers o
                    WHERE o.ticket_id = t.glpi_id
                    AND COALESCE(o.is_active, 1) = 1
                    AND (
                        LOWER(COALESCE(o.email, '')) = $1
                        OR LOWER(COALESCE(REPLACE(o.email, '@ivry94.fr', ''), '')) = $2
                        OR LOWER(COALESCE(o.login, '')) = $2
                        OR LOWER(COALESCE(REPLACE(o.login, '@ivry94.fr', ''), '')) = $2
                        OR LOWER(COALESCE(o.name, '')) = $2
                        OR LOWER(COALESCE(REPLACE(o.name, '@ivry94.fr', ''), '')) = $2
                    )
                )
                ${statusFilter}
                ORDER BY t.glpi_id DESC
            `, [emailLower, username]);

            const db = getSqlite();
            const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
            if (adSettings && adSettings.is_enabled) {
                const uniqueIdentifiers = [...new Set(tickets.rows.map(t => t.requester_name).filter(n => n))];
                const nameCache = {};
                const CONCURRENCY = 10;
                for (let i = 0; i < uniqueIdentifiers.length; i += CONCURRENCY) {
                    const batch = uniqueIdentifiers.slice(i, i + CONCURRENCY);
                    const results = await Promise.all(batch.map(async (identifier) => {
                        try {
                            const sam = identifier.includes('@') ? identifier.split('@')[0] : identifier;
                            const resolved = await new Promise((resolve) => {
                                const client = ldap.createClient({ url: `ldap://${adSettings.host}:${adSettings.port}` });
                                const timeout = setTimeout(() => { client.destroy(); resolve(null); }, 2000);
                                client.bind(adSettings.bind_dn, adSettings.bind_password, (err) => {
                                    if (err) { clearTimeout(timeout); client.destroy(); resolve(null); return; }
                                    client.search(adSettings.base_dn, { 
                                        filter: `(|(sAMAccountName=${sam})(employeeID=${sam}))`, 
                                        scope: 'sub', 
                                        attributes: ['displayName', 'cn'] 
                                    }, (err, searchRes) => {
                                        if (err) { clearTimeout(timeout); client.destroy(); resolve(null); return; }
                                        let found = null;
                                        searchRes.on('searchEntry', (entry) => { if (!found) found = flattenLDAPEntry(entry); });
                                        searchRes.on('end', () => { clearTimeout(timeout); client.destroy(); resolve(found); });
                                        searchRes.on('error', () => { clearTimeout(timeout); client.destroy(); resolve(null); });
                                    });
                                });
                            });
                            return { identifier, name: resolved ? decodeLDAPString(resolved.displayName || resolved.cn) || null : null };
                        } catch (e) { return { identifier, name: null }; }
                    }));
                    for (const r of results) {
                        if (r.name) nameCache[r.identifier] = r.name;
                    }
                }
                tickets.rows.forEach(t => {
                    const resolved = nameCache[t.requester_name];
                    if (resolved) {
                        t.requester_name = resolved;
                    } else if (/^\d+$/.test(t.requester_name) && t.requester_email) {
                        t.requester_name = t.requester_email.split('@')[0];
                    }
                });
            }

            res.json(tickets.rows);
        } catch (err) {
            console.error('[MAGAPP] Erreur observed tickets list:', err);
            res.status(500).json({ message: 'Erreur lecture tickets observés' });
        }
    },

    // Icons
    getIcons: (req, res) => {
        const dir = path.join(__dirname, '..', '..', 'magapp_img');
        try {
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            const files = fs.readdirSync(dir);
            const imageFiles = files.filter(f => /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(f));
            res.json(imageFiles.map(f => `/img/${f}`));
        } catch (err) {
            console.error('[MAGAPP] Error reading icons:', err.message);
            res.status(500).json({ message: 'Error reading icons', error: err.message });
        }
    },

    // Settings
    getSettings: async (req, res) => {
        try {
            const result = await pgDb.get('SELECT * FROM magapp.settings WHERE id = 1');
            if (!result) return res.status(404).json({ message: 'Settings not found' });

            const isRealRequest = req.query.real === 'true';
            let isSpecialUser = false;
            
            console.log(`[MAGAPP SETTINGS] Fetching for user: ${req.user ? req.user.username : 'NULL'} (Role: ${req.user ? req.user.role : 'N/A'})`);
            console.log(`[MAGAPP SETTINGS] Auth Header present: ${!!req.headers.authorization}`);

            if (!isRealRequest) {
                try {
                    const db = getSqlite();
                    if (req.user) {
                        if (isAdminLike(req.user)) {
                            isSpecialUser = true;
                            console.log(`[MAGAPP SETTINGS] User ${req.user.username} is ADMIN (bypass)`);
                        } else {
                            const tileLink = await db.get(`
                                SELECT 1 FROM user_tiles ut 
                                JOIN tile_links tl ON ut.tile_id = tl.tile_id 
                                WHERE ut.user_id = ? AND tl.url = '/admin/magapp'
                            `, [req.user.id]);
                            if (tileLink) {
                                isSpecialUser = true;
                                console.log(`[MAGAPP SETTINGS] User ${req.user.username} has admin tile access`);
                            } else {
                                console.log(`[MAGAPP SETTINGS] User ${req.user.username} (ID: ${req.user.id}) NO admin tile access`);
                            }
                        }
                    } else {
                        // Fallback for anonymous or token-less (legacy)
                        const { username, email } = req.query;
                        const identifier = (username || (email && email.split('@')[0]) || '').toLowerCase().trim();
                        if (identifier) {
                            const user = await db.get('SELECT id, role, username FROM users WHERE LOWER(username) = ?', [identifier]);
                            if (user) {
                                if (isAdminLike(user)) {
                                    isSpecialUser = true;
                                } else {
                                    const tileLink = await db.get(`SELECT 1 FROM user_tiles ut JOIN tile_links tl ON ut.tile_id = tl.tile_id WHERE ut.user_id = ? AND tl.url = '/admin/magapp'`, [user.id]);
                                    if (tileLink) isSpecialUser = true;
                                }
                            }
                        }
                    }
                } catch (e) { console.error('[MAGAPP SETTINGS] Beta check error:', e.message); }
            }

            // Agents BETA (liste gérée dans /admin/magapp) : accès anticipé aux
            // fonctionnalités pas encore publiées pour tout le monde.
            if (!isSpecialUser) {
                try {
                    const uname = (req.user && req.user.username) || req.query.username || '';
                    const email = (req.user && req.user.email) || req.query.email || '';
                    if (uname || email) {
                        const beta = await pgDb.get(
                            `SELECT 1 FROM magapp.beta_users
                             WHERE (email IS NOT NULL AND email <> '' AND LOWER(email) = LOWER(?))
                                OR (username IS NOT NULL AND username <> '' AND LOWER(username) = LOWER(?))
                             LIMIT 1`,
                            [email, uname]
                        );
                        if (beta) { isSpecialUser = true; console.log(`[MAGAPP SETTINGS] User ${uname} is BETA (liste)`); }
                    }
                } catch (e) { console.error('[MAGAPP SETTINGS] beta list check:', e.message); }
            }

            if (isSpecialUser) {
                result.is_beta_user = true;
                // Save originals before forcing them to true
                result.show_tickets_original = result.show_tickets;
                result.show_subscriptions_original = result.show_subscriptions;
                result.show_health_check_original = result.show_health_check;
                result.show_create_buttons_original = result.show_create_buttons;
                result.show_ideas_original = result.show_ideas;
                result.show_rencontres_original = result.show_rencontres;
                result.show_library_original = result.show_library;
                result.show_consommables_original = result.show_consommables;
                result.show_chat_live_original = result.show_chat_live;
                result.show_transcript_manager_original = result.show_transcript_manager;
                result.show_parapheur_original = result.show_parapheur;
                result.show_pdf_tools_original = result.show_pdf_tools;
                result.show_tool_incident_original = result.show_tool_incident;
                result.show_tool_demande_original = result.show_tool_demande;
                result.show_tasks_original = result.show_tasks;
                result.show_notes_original = result.show_notes;
                result.show_reunions_original = result.show_reunions;
                result.show_agent_search_original = result.show_agent_search;
                result.show_virement_credits_original = result.show_virement_credits;
                result.show_mes_factures_original = result.show_mes_factures;
                result.show_assistant_finances_original = result.show_assistant_finances;
                result.show_del_ivry_original = !!result.show_del_ivry;
                result.show_mes_conges_original = !!result.show_mes_conges;
                result.show_entretiens_pro_original = result.show_entretiens_pro;
                result.show_sdsi_original = !!result.show_sdsi;
                result.show_datagouv_original = !!result.show_datagouv;

                result.show_tickets = true;
                result.show_subscriptions = true;
                result.show_health_check = true;
                result.show_create_buttons = true;
                result.show_ideas = true;
                result.show_rencontres = true;
                result.show_library = true;
                result.show_consommables = true;
                // « Mon Transcript Manager » suit le même fonctionnement que
                // « Mes abonnements » : visible avec un badge BETA pour les
                // utilisateurs beta (tuile applications). Le toggle admin le
                // rend disponible à tout le monde.
                result.show_transcript_manager = true;
                // Outils « Mes outils DSI » : non publiés = visibles en beta
                // (tuile /admin/magapp) avec un badge BETA ; le toggle admin les
                // publie pour tout le monde.
                result.show_parapheur = true;
                result.show_pdf_tools = true;
                result.show_tool_incident = true;
                result.show_tool_demande = true;
                result.show_tasks = true;
                result.show_notes = true;
                result.show_reunions = true;
                result.show_agent_search = true;
                result.show_virement_credits = true;
                result.show_mes_factures = true;
                result.show_assistant_finances = true;
                result.show_del_ivry = true;
                // « Mes congés » : visible seulement si l'agent a une fiche dans VibeCongés (contrôle du MagApp, /api/mes-conges/acces).
                result.show_mes_conges = true;
                result.show_entretiens_pro = true;
                // SDSI : en BETA, la tuile reste soumise à l'appartenance à une équipe SDSI (/api/sdsi/acces).
                result.show_sdsi = true;
                // Chatbot data.gouv (open data de l'État, IA locale) : BETA tant que non publié.
                result.show_datagouv = true;
                // Chat : le toggle admin l'active pour TOUT LE MONDE ; désactivé, il reste visible pour les
                // beta testeurs (show_chat_live_original conserve la valeur publiée, pour le badge BETA).
                result.show_chat_live = true;
            } else {
                result.show_tickets_original = result.show_tickets;
                result.show_subscriptions_original = result.show_subscriptions;
                result.show_health_check_original = result.show_health_check;
                result.show_create_buttons_original = result.show_create_buttons;
                result.show_ideas_original = result.show_ideas;
                result.show_rencontres_original = result.show_rencontres;
                result.show_library_original = result.show_library;
                result.show_consommables_original = result.show_consommables;
                result.show_chat_live_original = result.show_chat_live;
                result.show_transcript_manager_original = result.show_transcript_manager;
                result.show_parapheur_original = result.show_parapheur;
                result.show_pdf_tools_original = result.show_pdf_tools;
                result.show_tool_incident_original = result.show_tool_incident;
                result.show_tool_demande_original = result.show_tool_demande;
                result.show_tasks_original = result.show_tasks;
                result.show_notes_original = result.show_notes;
                result.show_reunions_original = result.show_reunions;
                result.show_agent_search_original = result.show_agent_search;
                result.show_virement_credits_original = result.show_virement_credits;
                result.show_mes_factures_original = result.show_mes_factures;
                result.show_assistant_finances_original = result.show_assistant_finances;
                result.show_del_ivry_original = !!result.show_del_ivry;
                result.show_mes_conges_original = !!result.show_mes_conges;
                result.show_entretiens_pro_original = result.show_entretiens_pro;
                result.show_sdsi_original = !!result.show_sdsi;
                result.show_datagouv_original = !!result.show_datagouv;

                // Fonctionnalités BETA attribuées nommément à cet agent (/admin/magapp, « Accès par fonctionnalité ») :
                // non publiées pour tous (show_X_original = false) mais visibles pour lui, avec le badge BETA.
                try {
                    const uname = (req.user && req.user.username) || req.query.username || '';
                    const email = (req.user && req.user.email) || req.query.email || '';
                    if (uname || email) {
                        const rows = await pgDb.all(
                            `SELECT DISTINCT feature FROM magapp.feature_users
                             WHERE (email IS NOT NULL AND email <> '' AND LOWER(email) = LOWER(?))
                                OR (username IS NOT NULL AND username <> '' AND LOWER(username) = LOWER(?))`,
                            [email, uname]
                        );
                        result.beta_features = [];
                        for (const r of rows) {
                            // DPO / RSSI de Del-Ivry : la tuile Del-Ivry leur est visible (accès au pilotage).
                            const feature = r.feature === 'del_ivry_dpo' ? 'del_ivry' : r.feature;
                            if (!FEATURE_KEYS.includes(feature)) continue;
                            result[`show_${feature}`] = true;
                            if (!result.beta_features.includes(feature)) result.beta_features.push(feature);
                        }
                    }
                } catch (e) { console.error('[MAGAPP SETTINGS] feature users check:', e.message); }
            }

            let hasRencontresAccess = false;
            try {
                const { username, email } = req.query;
                const identifier = (username || (email && email.split('@')[0]) || '').toLowerCase().trim();
                if (identifier) {
                    const directionEmail = await pgDb.get('SELECT 1 FROM direction_emails WHERE email LIKE ? OR email LIKE ?', [`${identifier}@%`, `${identifier}%`]);
                    hasRencontresAccess = !!directionEmail;
                    if (!hasRencontresAccess) {
                        const participantCheck = await pgDb.get(
                            'SELECT 1 FROM reunion_participants WHERE LOWER(email) = ? OR LOWER(email) = ?',
                            [`${identifier}@ivry94.fr`, identifier]
                        );
                        hasRencontresAccess = !!participantCheck;
                    }
                }
            } catch (e) { console.error('[MAGAPP SETTINGS] Rencontres access check error:', e.message); }
            
            result.has_rencontres_access = hasRencontresAccess;

            let hasConsommablesAccess = false;
            try {
                const db = getSqlite();
                let checkUserId = req.user?.id;
                
                if (!checkUserId) {
                    const { username, email } = req.query;
                    const identifier = (username || (email && email.split('@')[0]) || '').toLowerCase().trim();
                    if (identifier) {
                        const user = await db.get('SELECT id FROM users WHERE LOWER(username) = ?', [identifier]);
                        if (user) {
                            checkUserId = user.id;
                        }
                    }
                }
                
                if (checkUserId) {
                    const tileAccess = await db.get(`
                        SELECT 1 FROM user_tiles ut
                        JOIN tiles t ON ut.tile_id = t.id
                        LEFT JOIN tile_links tl ON t.id = tl.tile_id
                        WHERE ut.user_id = ? AND (
                            LOWER(t.title) = 'demandes de consommables' 
                            OR LOWER(t.title) = 'gestion des consommables' 
                            OR LOWER(tl.url) = '/consommables'
                        )
                    `, [checkUserId]);
                    hasConsommablesAccess = !!tileAccess;
                }
            } catch (e) { console.error('[MAGAPP SETTINGS] Consommables access check error:', e.message); }
            result.has_consumables_access = hasConsommablesAccess;

            res.json(result);
        } catch (error) {
            console.error('[MAGAPP] Error fetching settings:', error.message);
            res.status(500).json({ message: 'Error fetching MagApp settings' });
        }
    },

    updateSettings: async (req, res) => {
        const { show_tickets, show_subscriptions, show_health_check, show_create_buttons, show_ideas, show_rencontres, show_library, show_consommables, show_chat_live, show_transcript_manager, show_parapheur, show_pdf_tools, show_tool_incident, show_tool_demande, show_tasks, show_notes, show_reunions, show_agent_search, show_virement_credits, show_mes_factures, show_entretiens_pro, show_assistant_finances, show_del_ivry, show_mes_conges, show_sdsi, show_datagouv } = req.body;
        try {
            await pgDb.run('UPDATE magapp.settings SET show_tickets = ?, show_subscriptions = ?, show_health_check = ?, show_create_buttons = ?, show_ideas = ?, show_rencontres = ?, show_library = ?, show_consommables = ?, show_chat_live = ?, show_transcript_manager = ?, show_parapheur = ?, show_pdf_tools = ?, show_tool_incident = ?, show_tool_demande = ?, show_tasks = ?, show_notes = ?, show_reunions = ?, show_agent_search = ?, show_virement_credits = ?, show_mes_factures = ?, show_entretiens_pro = ?, show_assistant_finances = ?, show_del_ivry = ?, show_mes_conges = ?, show_sdsi = ?, show_datagouv = ? WHERE id = 1',
                [!!show_tickets, !!show_subscriptions, !!show_health_check, !!show_create_buttons, !!show_ideas, !!show_rencontres, !!show_library, !!show_consommables, !!show_chat_live, !!show_transcript_manager, !!show_parapheur, !!show_pdf_tools, !!show_tool_incident, !!show_tool_demande, !!show_tasks, !!show_notes, !!show_reunions, !!show_agent_search, !!show_virement_credits, !!show_mes_factures, !!show_entretiens_pro, !!show_assistant_finances, !!show_del_ivry, !!show_mes_conges, !!show_sdsi, !!show_datagouv]);
            res.json({ message: 'Settings updated' });
        } catch (error) {
            console.error('[MAGAPP] Error updating settings:', error.message);
            res.status(500).json({ message: 'Error updating MagApp settings', error: error.message });
        }
    },

    // App Users
    getAppUsers: async (req, res) => {
        try {
            const users = await pgDb.all(
                `SELECT id, app_id, username, display_name, source,
                        (last_connection AT TIME ZONE 'UTC') as last_connection
                 FROM magapp.app_users
                 WHERE app_id = ?
                 ORDER BY last_connection DESC NULLS LAST`,
                [req.params.id]
            );

            const formattedUsers = users.map(user => {
                let formattedDate = null;
                if (user.last_connection) {
                    try {
                        let date = user.last_connection instanceof Date ? user.last_connection : new Date(user.last_connection + (String(user.last_connection).includes('Z') ? '' : 'Z'));
                        // Heure de Paris (heure d'été comme d'hiver), au format JJ/MM/AAAA HH:MM
                        formattedDate = date.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
                    } catch (e) {
                        formattedDate = user.last_connection;
                    }
                }
                return { ...user, last_connection: formattedDate };
            });

            res.json(formattedUsers);
        } catch (error) {
            console.error('[MAGAPP] Error fetching app users:', error.message);
            res.status(500).json({ message: 'Erreur lors de la recuperation des utilisateurs', error: error.message });
        }
    },

    addAppUser: async (req, res) => {
        const { username, display_name } = req.body;
        if (!username) return res.status(400).json({ message: 'Username requis' });
        try {
            await pgDb.run(`
                INSERT INTO magapp.app_users (app_id, username, display_name, last_connection, source)
                VALUES (?, ?, ?, CURRENT_TIMESTAMP, 'admin')
                ON CONFLICT (app_id, username)
                DO UPDATE SET last_connection = EXCLUDED.last_connection, display_name = EXCLUDED.display_name, source = EXCLUDED.source
            `, [req.params.id, username.toLowerCase(), display_name || username]);
            res.json({ message: 'Utilisateur ajoute/mis a jour' });
        } catch (error) {
            console.error('[MAGAPP] Error adding app user:', error.message);
            res.status(500).json({ message: 'Erreur lors de l\'ajout de l\'utilisateur', error: error.message });
        }
    },

    removeAppUser: async (req, res) => {
        try {
            await pgDb.run('DELETE FROM magapp.app_users WHERE app_id = ? AND username = ?', [req.params.id, req.params.username.toLowerCase()]);
            res.json({ message: 'Utilisateur retire' });
        } catch (error) {
            console.error('[MAGAPP] Error removing app user:', error.message);
            res.status(500).json({ message: 'Erreur lors de la suppression', error: error.message });
        }
    },

    // Versions
    getVersions: async (req, res) => {
        try {
            const versions = await pgDb.all('SELECT * FROM magapp.versions ORDER BY release_date DESC');
            res.json(versions);
        } catch (error) {
            console.error('[MAGAPP] Error fetching versions:', error.message);
            res.status(500).json({ message: 'Error fetching MagApp versions', error: error.message });
        }
    },

    createVersion: async (req, res) => {
        const { version_number, release_notes_html } = req.body;
        try {
            const result = await pgDb.run(
                'INSERT INTO magapp.versions (version_number, release_notes_html) VALUES (?, ?)',
                [version_number, release_notes_html || '']
            );
            res.json({ id: result.lastID, message: 'Version créée' });
        } catch (error) {
            console.error('[MAGAPP] Error creating version:', error.message);
            res.status(500).json({ message: 'Erreur création de version', error: error.message });
        }
    },

    updateVersion: async (req, res) => {
        const { version_number, release_notes_html } = req.body;
        try {
            await pgDb.run(
                'UPDATE magapp.versions SET version_number = ?, release_notes_html = ? WHERE id = ?',
                [version_number, release_notes_html, req.params.id]
            );
            res.json({ message: 'Version mise à jour' });
        } catch (error) {
            console.error('[MAGAPP] Error updating version:', error.message);
            res.status(500).json({ message: 'Erreur mise à jour de version', error: error.message });
        }
    },

    deleteVersion: async (req, res) => {
        try {
            const result = await pgDb.run('DELETE FROM magapp.versions WHERE id = ?', [parseInt(req.params.id)]);
            if (result.changes === 0) return res.status(404).json({ message: 'Version non trouvée' });
            res.json({ message: 'Version supprimée' });
        } catch (error) {
            console.error('[MAGAPP] Error deleting version:', error.message);
            res.status(500).json({ message: 'Erreur suppression de version', error: error.message });
        }
    },

    activateVersion: async (req, res) => {
        try {
            await pgDb.run('UPDATE magapp.versions SET is_active = FALSE');
            await pgDb.run('UPDATE magapp.versions SET is_active = TRUE WHERE id = ?', [req.params.id]);
            res.json({ message: 'Version définie comme principale (active)' });
        } catch (error) {
            console.error('[MAGAPP] Error activating version:', error.message);
            res.status(500).json({ message: 'Erreur bascule de version', error: error.message });
        }
    },

    // Envoie l'alerte « quoi de neuf » aux abonnés + administrateurs.
    notifyVersion: async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            const version = await pgDb.get('SELECT * FROM magapp.versions WHERE id = ?', [id]);
            if (!version) return res.status(404).json({ message: 'Version non trouvée' });
            const sent = await magappAlerts.sendVersionAlert(id);
            await pgDb.run('UPDATE magapp.versions SET notified_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
            res.json({ message: `Alerte envoyée à ${sent} destinataire(s)`, sent });
        } catch (error) {
            console.error('[MAGAPP] Error notifying version:', error.message);
            res.status(500).json({ message: "Erreur lors de l'envoi de l'alerte", error: error.message });
        }
    },

    // Joint un document (PDF, etc.) à une version (lien dans le mail de nouveauté).
    uploadVersionDocument: async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (!req.file) return res.status(400).json({ message: 'Aucun fichier reçu' });
            const version = await pgDb.get('SELECT * FROM magapp.versions WHERE id = ?', [id]);
            if (!version) return res.status(404).json({ message: 'Version non trouvée' });
            if (version.document_path) { try { await storage.deleteFile(version.document_path); } catch (e) { /* ignore */ } }
            const saved = await storage.saveFile('magapp_versions', id, req.file);
            await pgDb.run(
                'UPDATE magapp.versions SET document_path = ?, document_name = ? WHERE id = ?',
                [saved.dbPath, req.file.originalname, id]
            );
            res.json({ message: 'Document ajouté', document_path: saved.dbPath, document_name: req.file.originalname });
        } catch (error) {
            console.error('[MAGAPP] Error uploading version document:', error.message);
            res.status(500).json({ message: "Erreur lors de l'ajout du document", error: error.message });
        }
    },

    getUserVersion: async (req, res) => {
        try {
            const username = req.user.username;
            let pref = await pgDb.get('SELECT * FROM magapp.user_versions WHERE username = ?', [username]);
            if (!pref) pref = { username, last_seen_version_id: null };
            res.json(pref);
        } catch (error) {
            console.error('[MAGAPP] Error fetching user version prefs:', error.message);
            res.status(500).json({ message: 'Error fetching user version prefs', error: error.message });
        }
    },

    recordUserVersionSeen: async (req, res) => {
        const { version_id } = req.body;
        const username = req.user.username;
        try {
            const existing = await pgDb.get('SELECT username FROM magapp.user_versions WHERE username = ?', [username]);
            if (existing) {
                await pgDb.run('UPDATE magapp.user_versions SET last_seen_version_id = ?, seen_at = CURRENT_TIMESTAMP WHERE username = ?', [version_id, username]);
            } else {
                await pgDb.all(`INSERT INTO magapp.user_versions (username, last_seen_version_id, seen_at) VALUES (?, ?, CURRENT_TIMESTAMP)`, [username, version_id]);
            }
            res.json({ message: 'Version vue enregistrée' });
        } catch (error) {
            console.error('[MAGAPP] Error updating user version pref:', error.message);
            res.status(500).json({ message: 'Error updating user version pref', error: error.message });
        }
    },

    // AD User Search
    searchADUsers: async (req, res) => {
        const { query } = req.body;
        if (!query || query.length < 2) return res.json([]);
        try {
            const db = getSqlite();
            const adSettings = await db.get('SELECT * FROM ad_settings WHERE id = 1');
            if (!adSettings || !adSettings.is_enabled) return res.status(503).json({ message: 'AD Desactive' });

            const results = await new Promise((resolve, reject) => {
                const client = ldap.createClient({ url: `ldap://${adSettings.host}:${adSettings.port}` });
                client.bind(adSettings.bind_dn, adSettings.bind_password, (err) => {
                    if (err) { client.destroy(); return reject(err); }
                    const q = String(query).replace(/[*()\\\x00]/g, '\\$&'); // valeur littérale (pas de jokers ni d'injection LDAP)
                    const filter = `(&(objectClass=user)(|(sAMAccountName=*${q}*)(displayName=*${q}*)(cn=*${q}*)))`;
                    const entries = [];
                    client.search(adSettings.base_dn, { filter, scope: 'sub', attributes: ['sAMAccountName', 'displayName', 'cn', 'mail'], sizeLimit: 20 }, (err, searchRes) => {
                        if (err) { client.destroy(); return reject(err); }
                        searchRes.on('searchEntry', (entry) => {
                            const obj = flattenLDAPEntry(entry);
                            if (obj && obj.sAMAccountName) entries.push(obj);
                        });
                        searchRes.on('end', () => { client.destroy(); resolve(entries); });
                        // Trop de résultats (limite de 20) : l'AD signale une erreur mais les premiers résultats sont valides
                        searchRes.on('error', (err) => { client.destroy(); if (/size ?limit/i.test(`${err.name} ${err.message}`)) resolve(entries); else reject(err); });
                    });
                });
            });

            res.json(results.map(r => ({
                username: r.sAMAccountName,
                displayName: r.displayName || r.cn || r.sAMAccountName,
                email: r.mail || ''
            })));
        } catch (error) {
            console.error('[MAGAPP] Error searching AD users:', error.message);
            res.status(500).json({ message: 'Erreur lors de la recherche AD', error: error.message });
        }
    },

    // ─── Agents BETA (accès anticipé aux fonctionnalités non publiées) ──────
    listBetaUsers: async (req, res) => {
        try {
            const rows = await pgDb.all(
                'SELECT id, username, email, display_name, added_by, created_at FROM magapp.beta_users ORDER BY created_at DESC'
            );
            res.json(rows);
        } catch (e) { res.status(500).json({ message: e.message }); }
    },

    addBetaUser: async (req, res) => {
        try {
            const { username, email, displayName } = req.body || {};
            if (!username && !email) return res.status(400).json({ message: 'username ou email requis' });
            await pgDb.run(
                `INSERT INTO magapp.beta_users (username, email, display_name, added_by)
                 VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
                [username || null, email || null, displayName || null, (req.user && req.user.username) || null]
            );
            res.json({ ok: true });
        } catch (e) { res.status(500).json({ message: e.message }); }
    },

    // ─── Accès par fonctionnalité : quelques agents nommés quand la fonctionnalité n'est pas publiée pour tous ───
    listFeatureUsers: async (req, res) => {
        try {
            const rows = await pgDb.all('SELECT id, feature, username, email, display_name, added_by, created_at FROM magapp.feature_users ORDER BY created_at DESC');
            res.json(rows);
        } catch (e) { res.status(500).json({ message: e.message }); }
    },

    addFeatureUser: async (req, res) => {
        try {
            const { feature, username, email, displayName } = req.body || {};
            // del_ivry_dpo : liste des DPO / RSSI de Del-Ivry (un rôle, pas une fonctionnalité affichée dans le MagApp).
            if (!FEATURE_KEYS.includes(feature) && feature !== 'del_ivry_dpo') return res.status(400).json({ message: 'Fonctionnalité inconnue' });
            if (!username && !email) return res.status(400).json({ message: 'username ou email requis' });
            await pgDb.run(
                `INSERT INTO magapp.feature_users (feature, username, email, display_name, added_by)
                 VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
                [feature, username || null, email || null, displayName || null, (req.user && req.user.username) || null]
            );
            res.json({ ok: true });
        } catch (e) { res.status(500).json({ message: e.message }); }
    },

    removeFeatureUser: async (req, res) => {
        try {
            await pgDb.run('DELETE FROM magapp.feature_users WHERE id = ?', [req.params.id]);
            res.json({ ok: true });
        } catch (e) { res.status(500).json({ message: e.message }); }
    },

    removeBetaUser: async (req, res) => {
        try {
            await pgDb.run('DELETE FROM magapp.beta_users WHERE id = ?', [req.params.id]);
            res.json({ ok: true });
        } catch (e) { res.status(500).json({ message: e.message }); }
    },

    // Statistics
    getStats: async (req, res) => {
        try {
            const stats = await pgDb.all(`
                SELECT 
                    a.id, 
                    a.name, 
                    COUNT(c.id) as total_clicks,
                    COUNT(DISTINCT c.username) as total_users,
                    COUNT(CASE WHEN c.clicked_at >= CURRENT_DATE THEN 1 END) as today_clicks,
                    COALESCE(COUNT(c.id)::float / NULLIF(COUNT(DISTINCT c.clicked_at::date), 0), 0) as avg_clicks_per_day,
                    COALESCE(COUNT(DISTINCT c.username)::float / NULLIF(COUNT(DISTINCT c.clicked_at::date), 0), 0) as avg_unique_users_per_day
                FROM magapp_apps a
                LEFT JOIN magapp_clicks c ON a.id = c.app_id
                GROUP BY a.id, a.name
                ORDER BY total_clicks DESC
            `);
            res.json(stats);
        } catch (error) {
            console.error('[MAGAPP] Error fetching stats:', error.message);
            res.status(500).json({ message: 'Error fetching MagApp stats' });
        }
    },

    // Évolution des usages : clics agrégés par semaine sur les 12 dernières semaines.
    getClicksTimeline: async (req, res) => {
        try {
            const appId = req.query.app_id ? parseInt(req.query.app_id, 10) : null;
            const params = [];
            let where = "clicked_at >= date_trunc('week', CURRENT_DATE) - INTERVAL '26 weeks'";
            if (appId) { params.push(appId); where += ` AND app_id = $${params.length}`; }
            // pool.query direct (le wrapper pgDb mal-gère cette requête à base de date_trunc/to_char)
            const { rows } = await pool.query(`
                SELECT to_char(date_trunc('week', clicked_at), 'YYYY-MM-DD') AS week,
                       COUNT(*)::int AS clicks,
                       COUNT(DISTINCT username)::int AS users
                FROM magapp.clicks
                WHERE ${where}
                GROUP BY 1
                ORDER BY 1
            `, params);
            res.json(rows);
        } catch (error) {
            console.error('[MAGAPP] Error fetching clicks timeline:', error.message);
            res.json([]);
        }
    },

    // Commandes associées à un logiciel (via oracle_links.app_id) — pour la liste au clic.
    getAppOrders: async (req, res) => {
        try {
            const { rows } = await pool.query(`
                SELECT TRIM(c."COMMANDE_COMMANDE") AS num,
                       TRIM(CONCAT(COALESCE(c."COMMANDE_LIBELLE", ''), ' ', COALESCE(c."COMMANDE_CMD_LIBELLE2", ''))) AS libelle,
                       c."COMMANDE_CMD_DATECOMMANDE" AS date_commande,
                       c."SERVICEFI_LIBELLE" AS service,
                       c."COMMANDE_MONTANT_TTC" AS montant_ttc
                FROM oracle.oracle_links ol
                JOIN oracle.gf_oracle_commande c ON TRIM(c."COMMANDE_COMMANDE") = ol.target_id
                WHERE ol.target_table = 'orders' AND ol.app_id = $1
                ORDER BY c."COMMANDE_CMD_DATECOMMANDE" DESC
            `, [parseInt(req.params.id, 10)]);
            res.json(rows);
        } catch (error) {
            console.error('[MAGAPP] Error fetching app orders:', error.message);
            res.json([]);
        }
    },

    // Library
    getAppDocs: async (req, res) => {
        try {
            const { id } = req.params;
            
            let isAdmin = false;
            console.log(`[MAGAPP DOCS] Fetching docs for app ${id}. User: ${req.user ? req.user.username : 'NULL'}`);
            if (req.user) {
                if (isAdminLike(req.user)) {
                    isAdmin = true;
                } else {
                    try {
                        const db = getSqlite();
                        const authorized = await db.get(`
                            SELECT 1 FROM user_tiles ut 
                            JOIN tile_links tl ON ut.tile_id = tl.tile_id 
                            WHERE ut.user_id = ? AND tl.url = '/admin/magapp'
                        `, [req.user.id]);
                        if (authorized) isAdmin = true;
                    } catch (e) { console.error('[MAGAPP] Error checking admin status for docs:', e.message); }
                }
            }

            const docs = await pgDb.all(`
                SELECT * FROM magapp.app_docs 
                WHERE app_id = ? AND is_obsolete = FALSE 
                ${!isAdmin ? 'AND is_technical = FALSE' : ''}
                ORDER BY is_favorite DESC, created_at DESC
            `, [id]);
            res.json(docs);
        } catch (error) {
            console.error('[MAGAPP] Error fetching app docs:', error.message);
            res.status(500).json({ message: 'Erreur lors de la récupération des documents' });
        }
    },

    recordDocInteraction: async (req, res) => {
        try {
            const { id } = req.params;
            const { type, rating } = req.body;
            const username = req.user?.username || 'Anonyme';

            await pool.query(`
                INSERT INTO magapp.doc_interactions (doc_id, username, interaction_type, rating)
                VALUES ($1, $2, $3, $4)
            `, [id, username, type, rating]);

            res.json({ message: 'Interaction enregistrée' });
        } catch (error) {
            console.error('[MAGAPP] Error recording doc interaction:', error.message);
            res.status(500).json({ message: 'Erreur lors de l\'enregistrement de l\'interaction' });
        }
    },

    getAllDocs: async (req, res) => {
        try {
            const docs = await pgDb.all(`
                SELECT d.*, a.name as app_name 
                FROM magapp.app_docs d
                JOIN magapp_apps a ON d.app_id = a.id
                ORDER BY d.created_at DESC
            `);
            res.json(docs);
        } catch (error) {
            console.error('[MAGAPP] Error fetching all docs:', error.message);
            res.status(500).json({ message: 'Erreur lors de la récupération des documents' });
        }
    },

    createDoc: async (req, res) => {
        try {
            const { app_id, title, description, doc_type, url, is_favorite, is_technical } = req.body;
            const result = await pool.query(`
                INSERT INTO magapp.app_docs (app_id, title, description, doc_type, url, is_favorite, is_technical)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                RETURNING id
            `, [app_id, title, description || '', doc_type, url, is_favorite || false, is_technical || false]);
            res.json({ message: 'Document créé', id: result.rows[0].id });
        } catch (error) {
            console.error('[MAGAPP] Error creating doc:', error.message);
            res.status(500).json({ message: 'Erreur lors de la création du document' });
        }
    },

    updateDoc: async (req, res) => {
        try {
            const { id } = req.params;
            const { title, description, app_id, doc_type, url, is_obsolete, is_favorite, is_technical } = req.body;
            await pool.query(`
                UPDATE magapp.app_docs 
                SET title = $1, description = $2, app_id = $3, doc_type = $4, url = $5, is_obsolete = $6, is_favorite = $7, is_technical = $8
                WHERE id = $9
            `, [title, description || '', app_id, doc_type, url, is_obsolete || false, is_favorite || false, is_technical || false, id]);
            res.json({ message: 'Document mis à jour' });
        } catch (error) {
            console.error('[MAGAPP] Error updating doc:', error.message);
            res.status(500).json({ message: 'Erreur lors de la mise à jour du document' });
        }
    },

    deleteDoc: async (req, res) => {
        try {
            const { id } = req.params;
            if (!id || isNaN(Number(id))) {
                return res.status(400).json({ message: 'ID de document invalide' });
            }
            await pool.query('DELETE FROM magapp.doc_interactions WHERE doc_id = $1', [id]);
            await pool.query('DELETE FROM magapp.app_docs WHERE id = $1', [id]);
            res.json({ message: 'Document supprimé' });
        } catch (error) {
            console.error('[MAGAPP] Error deleting doc:', error.message, error.stack);
            res.status(500).json({ message: 'Erreur lors de la suppression du document' });
        }
    },

    getDocStats: async (req, res) => {
        try {
            const stats = await pgDb.all(`
                SELECT 
                    d.id, d.title, a.name as app_name,
                    COUNT(CASE WHEN i.interaction_type = 'view' THEN 1 END) as total_views,
                    AVG(i.rating) as avg_rating,
                    COUNT(CASE WHEN i.interaction_type = 'rating' THEN 1 END) as total_ratings
                FROM magapp.app_docs d
                JOIN magapp_apps a ON d.app_id = a.id
                LEFT JOIN magapp.doc_interactions i ON d.id = i.doc_id
                GROUP BY d.id, d.title, a.name
                ORDER BY total_views DESC
            `);
            res.json(stats);
        } catch (error) {
            console.error('[MAGAPP] Error fetching doc stats:', error.message);
            res.status(500).json({ message: 'Erreur lors de la récupération des statistiques' });
        }
    },

    // Maintenances
    getMaintenances: async (req, res) => {
        try {
            const maintenances = await pgDb.all(`
                SELECT m.id, m.app_id, m.name, m.description, m.severity, m.has_interruption,
                       to_char(m.start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as start_date,
                       to_char(m.end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as end_date,
                       m.created_by,
                       to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
                       to_char(m.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as updated_at,
                       a.name as app_name, a.icon as app_icon
                FROM magapp.maintenances m
                JOIN magapp_apps a ON m.app_id = a.id
                ORDER BY m.start_date DESC
            `);
            res.json(maintenances);
        } catch (error) {
            console.error('[MAGAPP] Error fetching maintenances:', error.message);
            res.status(500).json({ message: 'Erreur lors de la récupération des maintenances' });
        }
    },

    getAppMaintenances: async (req, res) => {
        try {
            const { appId } = req.params;
            const maintenances = await pgDb.all(
                `SELECT m.id, m.app_id, m.name, m.description, m.severity, m.has_interruption,
                        to_char(m.start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as start_date,
                        to_char(m.end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as end_date,
                        m.created_by,
                        to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
                        to_char(m.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as updated_at,
                        a.name as app_name, a.icon as app_icon
                 FROM magapp.maintenances m
                 JOIN magapp_apps a ON m.app_id = a.id
                 WHERE m.app_id = $1
                 ORDER BY m.start_date DESC`,
                [appId]
            );
            res.json(maintenances);
        } catch (error) {
            console.error('[MAGAPP] Error fetching app maintenances:', error.message);
            res.status(500).json({ message: 'Erreur lors de la récupération des maintenances' });
        }
    },

    createMaintenance: async (req, res) => {
        try {
            const { app_id, name, description, severity, has_interruption, start_date, end_date } = req.body;
            if (!app_id || !name || !start_date || !end_date) {
                return res.status(400).json({ message: 'Champs obligatoires manquants' });
            }
            const username = req.user?.username || 'admin';
            // Convert local dates (Europe/Paris, saisies via <input type="datetime-local">)
            // to UTC for storage. new Date(naive).toISOString() dépendait du fuseau du
            // process Node (TZ=Europe/Paris) — pas fiable en conteneur (cf. bug constaté :
            // 18h-20h Paris stocké comme 08h-10h UTC). parisLocalToUtcISO() est fiable
            // quel que soit le fuseau effectif du process.
            const startUTC = parisLocalToUtcISO(start_date);
            const endUTC = parisLocalToUtcISO(end_date);
            const result = await pool.query(
                `INSERT INTO magapp.maintenances (app_id, name, description, severity, has_interruption, start_date, end_date, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
                [app_id, name, description, severity, has_interruption, startUTC, endUTC, username]
            );
            // Alerte mail aux abonnés de l'application + administrateurs (best-effort).
            magappAlerts.sendMaintenanceAlert(result.rows[0].id).catch(() => {});
            res.json(result.rows[0]);
        } catch (error) {
            console.error('[MAGAPP] Error creating maintenance:', error.message);
            res.status(500).json({ message: 'Erreur lors de la création de la maintenance' });
        }
    },

    updateMaintenance: async (req, res) => {
        try {
            const { id } = req.params;
            const { name, description, severity, has_interruption, start_date, end_date } = req.body;
            const startUTC = parisLocalToUtcISO(start_date);
            const endUTC = parisLocalToUtcISO(end_date);
            await pool.query(
                `UPDATE magapp.maintenances
                 SET name = $1, description = $2, severity = $3, has_interruption = $4,
                     start_date = $5, end_date = $6, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $7`,
                [name, description, severity, has_interruption, startUTC, endUTC, id]
            );
            res.json({ message: 'Maintenance mise à jour' });
        } catch (error) {
            console.error('[MAGAPP] Error updating maintenance:', error.message);
            res.status(500).json({ message: 'Erreur lors de la mise à jour de la maintenance' });
        }
    },

    deleteMaintenance: async (req, res) => {
        try {
            const { id } = req.params;
            await pool.query('DELETE FROM magapp.maintenance_attachments WHERE maintenance_id = $1', [id]);
            await pool.query('DELETE FROM magapp.maintenances WHERE id = $1', [id]);
            res.json({ message: 'Maintenance supprimée' });
        } catch (error) {
            console.error('[MAGAPP] Error deleting maintenance:', error.message);
            res.status(500).json({ message: 'Erreur lors de la suppression de la maintenance' });
        }
    },

    getMaintenanceAttachments: async (req, res) => {
        try {
            const { maintenanceId } = req.params;
            const attachments = await pgDb.all(
                'SELECT * FROM magapp.maintenance_attachments WHERE maintenance_id = $1 ORDER BY created_at DESC',
                [maintenanceId]
            );
            res.json(attachments);
        } catch (error) {
            console.error('[MAGAPP] Error fetching attachments:', error.message);
            res.status(500).json({ message: 'Erreur lors de la récupération des pièces jointes' });
        }
    },

    migrateUploads: async (req, res) => {
        const documentStorage = require('../../shared/storage');
        try {
            const oldDocs = await pgDb.all(`
                SELECT d.*, a.name as app_name
                FROM magapp.app_docs d
                JOIN magapp_apps a ON d.app_id = a.id
                WHERE d.url LIKE '/uploads/magapp_docs/%'
            `);

            const results = { total: oldDocs.length, migrated: 0, errors: 0, skipped: 0, details: [] };

            for (const doc of oldDocs) {
                try {
                    const suffix = doc.url.replace(/^\/uploads\/magapp_docs\//, '');
                    const slashIdx = suffix.indexOf('/');
                    if (slashIdx <= 0 || slashIdx >= suffix.length - 1) {
                        results.skipped++;
                        results.details.push({ id: doc.id, title: doc.title, status: 'skipped', reason: 'URL mal formée' });
                        continue;
                    }
                    const appNameFromUrl = suffix.slice(0, slashIdx);
                    const filename = suffix.slice(slashIdx + 1);

                    const oldPath = path.join(__dirname, '..', '..', 'uploads', 'magapp_docs', appNameFromUrl, filename);

                    if (!fs.existsSync(oldPath)) {
                        results.skipped++;
                        results.details.push({ id: doc.id, title: doc.title, status: 'skipped', reason: 'Fichier introuvable' });
                        continue;
                    }

                    const buffer = fs.readFileSync(oldPath);
                    const saved = await documentStorage.saveFile('magapp_docs', appNameFromUrl, {
                        buffer,
                        originalname: filename.replace(/^\d+-\d+-/, '')
                    });

                    const newUrl = '/api/' + saved.dbPath;
                    await pool.query('UPDATE magapp.app_docs SET url = $1 WHERE id = $2', [newUrl, doc.id]);

                    results.migrated++;
                    results.details.push({ id: doc.id, title: doc.title, status: 'migrated', newUrl });
                } catch (err) {
                    results.errors++;
                    results.details.push({ id: doc.id, title: doc.title, status: 'error', reason: err.message });
                }
            }

            res.json(results);
        } catch (err) {
            console.error('[MAGAPP] Error migrating uploads:', err.message);
            res.status(500).json({ message: err.message });
        }
    }
};

module.exports = MagAppController;
