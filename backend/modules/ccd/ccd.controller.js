const fs = require('fs');
const path = require('path');
const { pool } = require('../../shared/database');
const { isAdminLike } = require('../../shared/middleware');
const collector = require('./ccd.collector');

const serverError = (res, e) => { console.error('[CCD]', e.message); res.status(500).json({ message: 'Erreur serveur' }); };
const SETTINGS_KEYS = ['hosts', 'port', 'station', 'actif'];

module.exports = {
    // GET /api/ccd/state — état temps réel (écrit par l'instance collectrice) + appels du jour
    state: async (req, res) => {
        try {
            const [etat, appels] = await Promise.all([
                pool.query('SELECT data, instance, maj_le, EXTRACT(EPOCH FROM (NOW() - maj_le)) AS age_s FROM hub_ccd.etat_courant WHERE id = 1'),
                pool.query(`
                    SELECT call_id, EXTRACT(EPOCH FROM ts_fin)::bigint AS ts, parcours, noms, motif, hors_ouverture, appelant,
                           attente_s, attente_approx, EXTRACT(EPOCH FROM recu_le) * 1000 AS recu_ms
                    FROM hub_ccd.appels WHERE jour = (NOW() AT TIME ZONE 'Europe/Paris')::date
                    ORDER BY ts_fin DESC, call_id DESC LIMIT 500`),
            ]);
            const row = etat.rows[0];
            const data = row ? row.data : { connection: { status: 'aucune donnée' }, groupes: [], pilotes: [], files: [], agents: [], events: [] };
            // l'horloge PABX avance depuis la dernière écriture
            if (row && data.serverTime) data.serverTime += Math.round(Number(row.age_s));
            data.appels = appels.rows.map(r => ({
                callId: Number(r.call_id), ts: Number(r.ts), path: r.parcours, names: r.noms || [], pilote: r.parcours[0], piloteNom: (r.noms || [])[0],
                motif: r.motif, horsOuverture: r.hors_ouverture, appelant: r.appelant, vuLe: Number(r.recu_ms),
                attente: r.attente_s == null ? null : { secondes: r.attente_s, approx: !!r.attente_approx },
            }));
            data.collecteur = { instance: row ? row.instance : null, majLe: row ? row.maj_le : null, ageS: row ? Number(row.age_s) : null, ici: collector.isCollecting() };
            res.json(data);
        } catch (e) { serverError(res, e); }
    },

    // GET /api/ccd/settings
    getSettings: async (req, res) => {
        try {
            const { rows } = await pool.query('SELECT key, value FROM hub_ccd.settings');
            res.json({ ...Object.fromEntries(rows.map(r => [r.key, r.value])), instance: collector.INSTANCE, collecteurIci: collector.enabledByEnv(), admin: !!isAdminLike(req.user) });
        } catch (e) { serverError(res, e); }
    },

    // PUT /api/ccd/settings — administrateurs seulement ; relance la collecte si elle tourne sur cette instance
    putSettings: async (req, res) => {
        if (!isAdminLike(req.user)) return res.status(403).json({ message: 'Réservé aux administrateurs.' });
        try {
            for (const k of SETTINGS_KEYS) {
                if (req.body[k] === undefined) continue;
                await pool.query('INSERT INTO hub_ccd.settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, String(req.body[k]).trim()]);
            }
            if (collector.enabledByEnv()) await collector.restart();
            res.json({ ok: true });
        } catch (e) { serverError(res, e); }
    },

    // POST /api/ccd/resync — rouvre la session de supervision (instance collectrice uniquement)
    resync: (req, res) => {
        if (!collector.isCollecting()) return res.status(409).json({ message: "La collecte ne tourne pas sur cette instance du DSIHUB." });
        collector.resync();
        res.status(204).end();
    },

    // GET /api/ccd/version — l'historique des nouveautés est réservé aux administrateurs
    version: (req, res) => {
        let h = { version: '0.1.0', date: '', releases: [] };
        try { h = JSON.parse(fs.readFileSync(path.join(__dirname, 'version-history.json'), 'utf8')); } catch (e) { /* pas d'historique généré */ }
        const admin = !!isAdminLike(req.user);
        res.json({ version: h.version, date: h.date, admin, releases: admin ? h.releases : [] });
    },
};
