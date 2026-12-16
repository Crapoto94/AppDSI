const fs = require('fs');
const path = require('path');
const { pool } = require('../../shared/database');
const { isAdminLike } = require('../../shared/middleware');
const collector = require('./ccd.collector');

const serverError = (res, e) => { console.error('[CCD]', e.message); res.status(500).json({ message: 'Erreur serveur' }); };
const SETTINGS_KEYS = ['hosts', 'port', 'station', 'actif', 'groupes_visibles'];

// Centres de contact (groupes de traitement) visibles dans la tuile : liste d'identifiants, vide = tous
async function groupesVisibles() {
    const { rows } = await pool.query("SELECT value FROM hub_ccd.settings WHERE key = 'groupes_visibles'");
    const ids = String((rows[0] && rows[0].value) || '').split(',').map(x => parseInt(x, 10)).filter(Number.isFinite);
    return ids.length ? new Set(ids) : null;
}

// Rattachement des pilotes et des files à un centre de contact, par leur nom (même règle que la page)
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-\s.]+/g, '');
function pilotsOf(g, pilotes) {
    const key = norm(g.name).replace(/^pole/, '').replace(/s$/, '');
    const pil = pilotes.filter(p => norm(p.name).includes(key) || (key.startsWith('hotline') && norm(p.name).includes('hl')));
    return pil.length ? pil : pilotes;
}
function filesOf(g, files) {
    const key = norm(g.name).replace(/^pole/, '').replace(/s$/, '').replace(/\d+$/, '');
    return files.filter(f => norm(f.name).includes(key));
}

module.exports = {
    // GET /api/ccd/kpi — KPI de /tickets, par centre de contact visible :
    // appels en attente / postes libres en ce moment, et appels manqués du jour
    // (raccrochés dans la file ou partis en débordement faute d'agent disponible)
    kpi: async (req, res) => {
        try {
            const { rows } = await pool.query('SELECT data, EXTRACT(EPOCH FROM (NOW() - maj_le)) AS age_s FROM hub_ccd.etat_courant WHERE id = 1');
            const row = rows[0];
            if (!row) return res.json({ actif: false, centres: [] });
            const d = row.data;
            const visibles = await groupesVisibles();
            const agents = Object.fromEntries((d.agents || []).map(a => [a.id, a]));
            const appels = await pool.query(`
                SELECT pilote_id, motif, noms FROM hub_ccd.appels
                WHERE jour = (NOW() AT TIME ZONE 'Europe/Paris')::date`);
            const centres = [];
            for (const g of d.groupes || []) {
                if (visibles && !visibles.has(g.id)) continue;
                const membres = (g.membres || []).map(id => agents[id]).filter(Boolean);
                const libres = membres.filter(a => a.etat === 'libre' && !a.appel && a.groupe === g.id).length;
                const enFile = filesOf(g, d.files || []).reduce((n, f) => n + (f.attente || 0), 0);
                const pils = pilotsOf(g, d.pilotes || []);
                const debordement = pils.filter(p => p.etat === 'bloque').reduce((n, p) => n + (p.enCours || 0), 0);
                const ids = new Set(pils.map(p => p.id));
                const duJour = appels.rows.filter(r => ids.has(r.pilote_id));
                // « Manqués » = appels non distribués à un agent (= « Non répondus » de la Supervision),
                // ce qui englobe déjà les perdus en file, le débordement, la fermeture et la dissuasion.
                const nonRepondus = duJour.filter(r => r.motif !== 'distribue').length;
                const perdus = duJour.filter(r => r.motif === 'perdu_file').length;
                const enDebordement = duJour.filter(r => r.motif === 'bloque' || (r.noms || []).some(n => /^d[ée]b\./i.test(n))).length;
                centres.push({ groupeId: g.id, groupe: g.name, enAttente: enFile + debordement, libres, manques: nonRepondus, perdus, debordement: enDebordement });
            }
            res.json({ actif: Number(row.age_s) <= 30, centres });
        } catch (e) { serverError(res, e); }
    },
    // GET /api/ccd/alertes — centres de contact où un appel attend alors qu'aucun poste n'est libre (bandeau de /tickets)
    alertes: async (req, res) => {
        try {
            const { rows } = await pool.query('SELECT data, EXTRACT(EPOCH FROM (NOW() - maj_le)) AS age_s FROM hub_ccd.etat_courant WHERE id = 1');
            const row = rows[0];
            // état trop ancien (collecte arrêtée) : pas d'alerte plutôt qu'une fausse alerte
            if (!row || Number(row.age_s) > 30) return res.json([]);
            const d = row.data;
            const visibles = await groupesVisibles();
            const agents = Object.fromEntries((d.agents || []).map(a => [a.id, a]));
            const out = [];
            for (const g of d.groupes || []) {
                if (visibles && !visibles.has(g.id)) continue;
                const membres = (g.membres || []).map(id => agents[id]).filter(Boolean);
                const libres = membres.filter(a => a.etat === 'libre' && !a.appel && a.groupe === g.id).length;
                const enFile = filesOf(g, d.files || []).reduce((n, f) => n + (f.attente || 0), 0);
                // appels présents sur un pilote bloqué = débordement (plus aucun agent disponible)
                const debordement = pilotsOf(g, d.pilotes || []).filter(p => p.etat === 'bloque').reduce((n, p) => n + (p.enCours || 0), 0);
                if (libres === 0 && enFile + debordement > 0) out.push({ groupeId: g.id, groupe: g.name, enFile, debordement });
            }
            res.json(out);
        } catch (e) { serverError(res, e); }
    },

    // GET /api/ccd/state — état temps réel (écrit par l'instance collectrice) + appels du jour
    state: async (req, res) => {
        try {
            const [etat, appels] = await Promise.all([
                pool.query('SELECT data, instance, maj_le, EXTRACT(EPOCH FROM (NOW() - maj_le)) AS age_s FROM hub_ccd.etat_courant WHERE id = 1'),
                pool.query(`
                    SELECT a.call_id, EXTRACT(EPOCH FROM a.ts_fin)::bigint AS ts, a.parcours, a.noms, a.motif, a.hors_ouverture, a.appelant,
                           a.attente_s, a.attente_approx, EXTRACT(EPOCH FROM a.recu_le) * 1000 AS recu_ms,
                           -- durée de communication : du décroché au raccroché (début du post-appel), si la collecte tournait
                           (SELECT EXTRACT(EPOCH FROM (MIN(p.ts) FILTER (WHERE p.phase = 'postappel') - MIN(p.ts) FILTER (WHERE p.phase = 'communication')))::int
                              FROM hub_ccd.agent_phases p
                             WHERE p.call_id = a.call_id AND p.ts BETWEEN a.ts_fin - INTERVAL '4 hours' AND a.ts_fin) AS duree_s
                    FROM hub_ccd.appels a WHERE a.jour = (NOW() AT TIME ZONE 'Europe/Paris')::date
                    ORDER BY a.ts_fin DESC, a.call_id DESC LIMIT 2000`),
            ]);
            const row = etat.rows[0];
            const data = row ? row.data : { connection: { status: 'aucune donnée' }, groupes: [], pilotes: [], files: [], agents: [], events: [] };
            // Les centres de contact masqués dans le paramétrage ne sont pas envoyés
            const visibles = await groupesVisibles();
            if (visibles) data.groupes = data.groupes.filter(g => visibles.has(g.id));
            // l'horloge PABX avance depuis la dernière écriture
            if (row && data.serverTime) data.serverTime += Math.round(Number(row.age_s));
            data.appels = appels.rows.map(r => ({
                callId: Number(r.call_id), ts: Number(r.ts), path: r.parcours, names: r.noms || [], pilote: r.parcours[0], piloteNom: (r.noms || [])[0],
                motif: r.motif, horsOuverture: r.hors_ouverture, appelant: r.appelant, vuLe: Number(r.recu_ms),
                attente: r.attente_s == null ? null : { secondes: r.attente_s, approx: !!r.attente_approx },
                dureeS: r.duree_s == null || r.duree_s < 0 ? null : r.duree_s,
            }));
            data.collecteur = { instance: row ? row.instance : null, majLe: row ? row.maj_le : null, ageS: row ? Number(row.age_s) : null, ici: collector.isCollecting() };
            res.json(data);
        } catch (e) { serverError(res, e); }
    },

    // GET /api/ccd/settings
    getSettings: async (req, res) => {
        try {
            const { rows } = await pool.query('SELECT key, value FROM hub_ccd.settings');
            const groupes = await pool.query("SELECT id, nom FROM hub_ccd.objets WHERE type = 'groupe' ORDER BY nom");
            res.json({ ...Object.fromEntries(rows.map(r => [r.key, r.value])), groupes: groupes.rows, instance: collector.INSTANCE, collecteurIci: collector.enabledByEnv(), admin: !!isAdminLike(req.user) });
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
            // Seuls les paramètres de connexion demandent de relancer la session avec le PABX
            if (collector.enabledByEnv() && ['hosts', 'port', 'station', 'actif'].some(k => req.body[k] !== undefined)) await collector.restart();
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
