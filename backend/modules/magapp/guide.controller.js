const { pgDb, pool } = require('../../shared/database');
const path = require('path');
const storage = require('../../shared/storage');

/**
 * Guide de survie du numérique : un PDF unique, remplacé depuis /magapp/admin et
 * ouvert par l'application « Guide de survie numérique » du magasin.
 */
const MODULE = 'magapp_guide';
const ENTITY_ID = 'survie';
const APP_NAME = 'Guide de survie numérique';
const APP_URL = '/api/magapp/guide/viewer';
// pdf.js (déjà utilisé par le backend) sert aussi à afficher le guide dans le navigateur.
const PDFJS_DIR = path.dirname(require.resolve('pdfjs-dist/package.json'));
// « ?v= » à augmenter quand l'image change : les navigateurs la gardent en cache plusieurs heures.
const APP_ICON = '/img/guide-survie-numerique.png?v=2';

const current = () => pgDb.get('SELECT file_path, file_name, size, updated_at, updated_by FROM magapp.guide WHERE id = 1');

/** Crée l'application dans « Pour tou(te)s » au premier dépôt ; ensuite elle se gère comme les autres. */
async function ensureApp() {
    const existing = await pgDb.get('SELECT id FROM magapp.apps WHERE url = ?', [APP_URL]);
    if (existing) return false;
    const category = await pgDb.get(
        "SELECT id FROM magapp.categories WHERE name ILIKE 'pour tou%' ORDER BY display_order, id LIMIT 1"
    );
    await pgDb.run(
        `INSERT INTO magapp.apps (name, category_id, description, url, icon, display_order, is_maintenance, app_type, present_magapp, present_onboard)
         VALUES (?, ?, ?, ?, ?, 0, 0, 'Web', 'oui', 'oui')`,
        [APP_NAME, category?.id || null, 'Le guide des bonnes pratiques du numérique (PDF)', APP_URL, APP_ICON]
    );
    return true;
}

module.exports = {
    APP_URL,
    PDFJS_DIR,

    viewer: (req, res) => {
        res.set('Cache-Control', 'no-cache');
        res.sendFile(path.join(__dirname, 'guide-viewer.html'));
    },

    /**
     * Ouverture par lien direct (mail, favori) : enregistrée comme un clic sur la tuile, avec
     * l'agent s'il est connecté au magasin. Rien n'est ajouté si la tuile vient de le faire.
     */
    opened: async (req, res) => {
        try {
            const app = await pgDb.get('SELECT id FROM magapp.apps WHERE url = ?', [APP_URL]);
            if (!app) return res.json({ recorded: false });
            const username = req.user?.username || null;
            const ip = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
            const recent = await pgDb.get(
                `SELECT 1 AS ok FROM magapp.clicks
                 WHERE app_id = ? AND clicked_at > LOCALTIMESTAMP - INTERVAL '1 minute'
                   AND ((ip_address = ? AND user_agent = ?) OR LOWER(username) = ?)
                 LIMIT 1`,
                [app.id, ip, req.headers['user-agent'] || '', username ? username.toLowerCase() : '']
            );
            if (recent) return res.json({ recorded: false });
            req.body = { app_id: app.id, username };
            return require('./magapp.controller').recordClick(req, res);
        } catch (e) {
            console.warn('[MAGAPP] guide comptage:', e.message);
            res.status(500).json({ message: 'Erreur de comptage' });
        }
    },

    /**
     * Statistiques de lecture (administration du magasin) : ouvertures du guide entre deux dates (comptées comme
     * les clics sur sa tuile), lecteurs distincts, ouvertures anonymes, courbe par jour et détail par agent avec
     * son avis. du / au : AAAA-MM-JJ inclus (30 derniers jours par défaut).
     */
    stats: async (req, res) => {
        const jour = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
        const au = jour(req.query.au) || new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
        const du = jour(req.query.du) || new Date(Date.now() - 29 * 86400000).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
        try {
            const app = await pgDb.get('SELECT id FROM magapp.apps WHERE url = ?', [APP_URL]);
            if (!app) return res.json({ du, au, total: 0, lecteurs: 0, anonymes: 0, parJour: [], agents: [] });
            const params = [app.id, du, au];
            const periode = "c.app_id = $1 AND c.clicked_at >= $2::date AND c.clicked_at < $3::date + INTERVAL '1 day'";
            const anonyme = "(c.username IS NULL OR c.username = '' OR LOWER(c.username) = 'anonyme')";
            const [tot, jours, agents] = await Promise.all([
                pool.query(`SELECT COUNT(*)::int AS total,
                                   COUNT(DISTINCT LOWER(c.username)) FILTER (WHERE NOT ${anonyme})::int AS lecteurs,
                                   COUNT(*) FILTER (WHERE ${anonyme})::int AS anonymes
                            FROM magapp.clicks c WHERE ${periode}`, params),
                pool.query(`SELECT to_char(c.clicked_at::date, 'YYYY-MM-DD') AS jour, COUNT(*)::int AS ouvertures
                            FROM magapp.clicks c WHERE ${periode} GROUP BY 1 ORDER BY 1`, params),
                pool.query(`SELECT LOWER(c.username) AS username, MAX(u.displayname) AS nom, MAX(u.email) AS email,
                                   COUNT(*)::int AS ouvertures,
                                   to_char(MIN(c.clicked_at), 'YYYY-MM-DD"T"HH24:MI:SS') AS premiere,
                                   to_char(MAX(c.clicked_at), 'YYYY-MM-DD"T"HH24:MI:SS') AS derniere,
                                   MAX(r.rating) AS avis
                            FROM magapp.clicks c
                            LEFT JOIN magapp.users u ON LOWER(u.username) = LOWER(c.username)
                            LEFT JOIN magapp.guide_ratings r ON LOWER(r.username) = LOWER(c.username)
                            WHERE ${periode} AND NOT ${anonyme}
                            GROUP BY LOWER(c.username)
                            ORDER BY COUNT(*) DESC, MAX(c.clicked_at) DESC`, params),
            ]);
            res.json({ du, au, ...tot.rows[0], parJour: jours.rows, agents: agents.rows });
        } catch (e) {
            console.error('[MAGAPP] guide stats:', e.message);
            res.status(500).json({ message: 'Erreur de lecture des statistiques du guide' });
        }
    },

    myRating: async (req, res) => {
        try {
            const r = await pgDb.get('SELECT rating FROM magapp.guide_ratings WHERE username = ?', [String(req.user.username).toLowerCase()]);
            res.json({ rating: r?.rating || 0 });
        } catch (e) {
            console.error('[MAGAPP] guide rating get:', e.message);
            res.status(500).json({ message: 'Erreur lecture de votre avis' });
        }
    },

    rate: async (req, res) => {
        try {
            const rating = Number(req.body?.rating);
            if (!Number.isInteger(rating) || rating < 1 || rating > 4) return res.status(400).json({ message: 'La note va de 1 à 4' });
            await pgDb.all(
                `INSERT INTO magapp.guide_ratings (username, rating, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
                 ON CONFLICT (username) DO UPDATE SET rating = EXCLUDED.rating, updated_at = EXCLUDED.updated_at`,
                [String(req.user.username).toLowerCase(), rating]
            );
            res.json({ rating });
        } catch (e) {
            console.error('[MAGAPP] guide rating save:', e.message);
            res.status(500).json({ message: "Erreur lors de l'enregistrement de votre avis" });
        }
    },

    info: async (req, res) => {
        try {
            const g = await current();
            const votes = await pgDb.get('SELECT COUNT(*)::int AS count, ROUND(AVG(rating), 1)::float AS average FROM magapp.guide_ratings');
            res.json(g
                ? { available: true, file_name: g.file_name, size: g.size, updated_at: g.updated_at, updated_by: g.updated_by, votes: votes?.count || 0, average: votes?.average || null }
                : { available: false });
        } catch (e) {
            console.error('[MAGAPP] guide info:', e.message);
            res.status(500).json({ message: 'Erreur lecture du guide' });
        }
    },

    pdf: async (req, res) => {
        try {
            const g = await current();
            const file = g && await storage.getFileForServe(g.file_path);
            if (!file) return res.status(404).send('Le guide de survie du numérique n’est pas encore disponible.');
            res.set('Content-Type', 'application/pdf');
            res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(g.file_name || 'guide-survie-numerique.pdf')}`);
            res.set('Cache-Control', 'no-cache');
            if (file.absolutePath) return res.sendFile(file.absolutePath);
            res.send(file.buffer);
        } catch (e) {
            console.error('[MAGAPP] guide pdf:', e.message);
            res.status(500).send('Erreur lecture du guide');
        }
    },

    upload: async (req, res) => {
        try {
            const file = req.file;
            if (!file) return res.status(400).json({ message: 'Aucun fichier reçu' });
            if (file.buffer.subarray(0, 5).toString() !== '%PDF-') return res.status(400).json({ message: 'Le guide doit être un fichier PDF' });
            file.originalname = storage.fixUploadName(file.originalname);

            const previous = await current();
            const saved = await storage.saveFile(MODULE, ENTITY_ID, file);
            const username = req.user?.username || null;
            await pgDb.all(
                `INSERT INTO magapp.guide (id, file_path, file_name, size, updated_at, updated_by)
                 VALUES (1, ?, ?, ?, CURRENT_TIMESTAMP, ?)
                 ON CONFLICT (id) DO UPDATE SET file_path = EXCLUDED.file_path, file_name = EXCLUDED.file_name,
                   size = EXCLUDED.size, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
                [saved.dbPath, file.originalname, file.size, username]
            );

            // Les versions précédentes restent dans la GED (hub_docs) : on ne supprime le
            // fichier remplacé que si l'enregistrement GED de la nouvelle version échoue.
            try {
                await require('../../shared/documents.service').registerExternalUpload({
                    module: MODULE, entityType: 'guide', entityId: ENTITY_ID,
                    title: 'Guide de survie du numérique', filename: saved.filename, originalName: file.originalname,
                    mimetype: 'application/pdf', size: file.size, storageRef: saved.dbPath,
                    storageBackend: saved.backend || 'filesystem', uploadedBy: username,
                });
            } catch (e) {
                console.warn('[MAGAPP] guide GED:', e.message);
                if (previous?.file_path) await storage.deleteFile(previous.file_path).catch(() => {});
            }

            const created = await ensureApp();
            res.json({ message: created ? `Guide enregistré, application « ${APP_NAME} » créée` : 'Guide mis à jour' });
        } catch (e) {
            console.error('[MAGAPP] guide upload:', e.message);
            res.status(500).json({ message: "Erreur lors de l'enregistrement du guide", error: e.message });
        }
    },
};
