const fs = require('fs');
const path = require('path');
const { pool } = require('../../shared/database');
const { isAdminLike } = require('../../shared/middleware');
const { REFERENTIEL, OBJECTIFS } = require('./seed');
const { ENTITES, CODES, loadAgents } = require('./entites');

const STATUTS = ['brouillon', 'a_lancer', 'en_etude', 'planifie', 'en_cours', 'en_pause', 'termine', 'abandonne'];
const PRIORITES = ['critique', 'haute', 'moyenne', 'basse'];
const NIVEAUX = ['principal', 'contributif'];

const fail = (res, status, message) => res.status(status).json({ message });
const serverError = (res, e) => { console.error('[SECURISATION]', e.message); fail(res, 500, 'Erreur du module Plan de sécurisation.'); };

const text = (v) => { const s = String(v ?? '').trim(); return s || null; };
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);

// Les dates sont renvoyées en texte pour éviter tout décalage de fuseau.
const SELECT_CHANTIER = `
    SELECT c.id, c.ordre, c.titre, c.description, c.statut, c.priorite, c.avancement, c.responsable,
           to_char(c.date_debut, 'YYYY-MM-DD') AS date_debut,
           to_char(c.date_echeance, 'YYYY-MM-DD') AS date_echeance,
           c.prochaine_etape,
           to_char(c.date_prochain_jalon, 'YYYY-MM-DD') AS date_prochain_jalon,
           c.blocages, c.updated_at, c.updated_by, c.lead_entite, c.entites, c.roles,
           COALESCE((SELECT json_agg(json_build_object('libelle', i.libelle, 'cible', i.cible, 'frequence', i.frequence, 'methode', i.methode, 'valeur', i.valeur, 'date_mesure', to_char(i.date_mesure, 'YYYY-MM-DD')) ORDER BY i.ordre, i.id)
                     FROM hub_securisation.indicateurs i WHERE i.chantier_id = c.id), '[]'::json) AS indicateurs,
           COALESCE((SELECT json_agg(json_build_object('objectif', o.objectif, 'niveau', o.niveau, 'justification', o.justification) ORDER BY o.objectif)
                     FROM hub_securisation.chantier_objectifs o WHERE o.chantier_id = c.id), '[]'::json) AS objectifs,
           (SELECT COUNT(*)::int FROM hub_securisation.suivis s WHERE s.chantier_id = c.id) AS nb_suivis
    FROM hub_securisation.chantiers c`;

/** Valeurs validées des champs présents dans le corps de requête. */
function readFields(body) {
    const out = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    if (has('titre')) { if (!text(body.titre)) throw new Error('Le titre est obligatoire.'); out.titre = text(body.titre); }
    for (const k of ['description', 'responsable', 'prochaine_etape', 'blocages']) if (has(k)) out[k] = text(body[k]);
    for (const k of ['date_debut', 'date_echeance', 'date_prochain_jalon']) if (has(k)) out[k] = date(body[k]);
    if (has('statut')) { if (!STATUTS.includes(body.statut)) throw new Error('Statut inconnu.'); out.statut = body.statut; }
    if (has('priorite')) { if (!PRIORITES.includes(body.priorite)) throw new Error('Priorité inconnue.'); out.priorite = body.priorite; }
    if (has('avancement')) {
        const n = Number(body.avancement);
        if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error('L\'avancement doit être un entier entre 0 et 100.');
        out.avancement = n;
    }
    if (has('lead_entite')) {
        const lead = text(body.lead_entite);
        if (lead && !CODES.includes(lead)) throw new Error('Entité inconnue.');
        out.lead_entite = lead;
    }
    if (has('entites')) {
        const list = Array.isArray(body.entites) ? [...new Set(body.entites)] : [];
        if (list.some(e => !CODES.includes(e))) throw new Error('Entité inconnue.');
        out.entites = list;
    }
    if (has('roles')) {
        const roles = {};
        for (const [code, role] of Object.entries(body.roles || {})) {
            if (!CODES.includes(code)) throw new Error('Entité inconnue.');
            if (text(role)) roles[code] = text(role);
        }
        out.roles = JSON.stringify(roles);
    }
    return out;
}

function readLinks(list) {
    const seen = new Map();
    for (const l of Array.isArray(list) ? list : []) {
        const n = Number(l.objectif);
        if (!Number.isInteger(n) || n < 1 || n > OBJECTIFS.length) throw new Error('Objectif ANSSI inconnu.');
        seen.set(n, { objectif: n, niveau: NIVEAUX.includes(l.niveau) ? l.niveau : 'principal', justification: text(l.justification) });
    }
    return [...seen.values()];
}

function readIndicateurs(list) {
    return (Array.isArray(list) ? list : []).filter(i => text(i.libelle)).map(i => [
        text(i.libelle), text(i.cible), text(i.frequence), text(i.methode), text(i.valeur), date(i.date_mesure),
    ]);
}

/** Écrit le chantier (création si id nul), ses objectifs et, si utile, une ligne d'historique, dans une même transaction. */
async function save(id, body, author) {
    const fields = readFields(body);
    const links = body.objectifs === undefined ? null : readLinks(body.objectifs);
    const indicateurs = body.indicateurs === undefined ? null : readIndicateurs(body.indicateurs);
    if (!id && !fields.titre) throw new Error('Le titre est obligatoire.');
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let before = null;
        if (id) {
            before = (await client.query('SELECT statut, avancement FROM hub_securisation.chantiers WHERE id = $1 FOR UPDATE', [id])).rows[0];
            if (!before) { await client.query('ROLLBACK'); return null; }
        }
        const cols = Object.keys(fields);
        const values = cols.map(k => fields[k]);
        if (id) {
            const sets = [...cols.map((k, i) => `${k} = $${i + 1}`), `updated_by = $${cols.length + 1}`, 'updated_at = NOW()'];
            await client.query(`UPDATE hub_securisation.chantiers SET ${sets.join(', ')} WHERE id = $${cols.length + 2}`, [...values, author, id]);
        } else {
            const r = await client.query(
                `INSERT INTO hub_securisation.chantiers (${[...cols, 'updated_by', 'ordre'].join(', ')})
                 VALUES (${[...cols, 'updated_by'].map((_, i) => `$${i + 1}`).join(', ')}, (SELECT COALESCE(MAX(ordre), 0) + 1 FROM hub_securisation.chantiers))
                 RETURNING id`, [...values, author]);
            id = r.rows[0].id;
        }
        if (links) {
            await client.query('DELETE FROM hub_securisation.chantier_objectifs WHERE chantier_id = $1', [id]);
            for (const l of links) {
                await client.query('INSERT INTO hub_securisation.chantier_objectifs (chantier_id, objectif, niveau, justification) VALUES ($1,$2,$3,$4)', [id, l.objectif, l.niveau, l.justification]);
            }
        }
        if (indicateurs) {
            await client.query('DELETE FROM hub_securisation.indicateurs WHERE chantier_id = $1', [id]);
            for (const [i, v] of indicateurs.entries()) {
                await client.query('INSERT INTO hub_securisation.indicateurs (chantier_id, ordre, libelle, cible, frequence, methode, valeur, date_mesure) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [id, i, ...v]);
            }
        }
        const after = (await client.query('SELECT statut, avancement FROM hub_securisation.chantiers WHERE id = $1', [id])).rows[0];
        const note = text(body.commentaire);
        const changed = before && (before.statut !== after.statut || before.avancement !== after.avancement);
        if (note || changed) {
            await client.query('INSERT INTO hub_securisation.suivis (chantier_id, texte, statut, avancement, auteur) VALUES ($1,$2,$3,$4,$5)',
                [id, note || 'Mise à jour du statut ou de l\'avancement', after.statut, after.avancement, author]);
        }
        await client.query('COMMIT');
        return (await pool.query(`${SELECT_CHANTIER} WHERE c.id = $1`, [id])).rows[0];
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
}

const isValidationError = (e) => /obligatoire|inconnu|Entité|avancement doit/.test(e.message);

module.exports = {
    // GET /api/securisation — chantiers et référentiel ANSSI
    getAll: async (req, res) => {
        try {
            const { rows } = await pool.query(`${SELECT_CHANTIER} ORDER BY c.ordre, c.id`);
            res.json({
                chantiers: rows, objectifs: OBJECTIFS, referentiel: REFERENTIEL,
                entites: ENTITES.map(({ code, label }) => ({ code, label })), agents: await loadAgents(pool),
            });
        } catch (e) { serverError(res, e); }
    },

    create: async (req, res) => {
        try {
            res.status(201).json(await save(null, req.body || {}, req.user.username));
        } catch (e) { if (isValidationError(e)) return fail(res, 400, e.message); serverError(res, e); }
    },

    update: async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (!id) return fail(res, 400, 'Identifiant invalide.');
            const row = await save(id, req.body || {}, req.user.username);
            if (!row) return fail(res, 404, 'Chantier introuvable.');
            res.json(row);
        } catch (e) { if (isValidationError(e)) return fail(res, 400, e.message); serverError(res, e); }
    },

    remove: async (req, res) => {
        try {
            const r = await pool.query('DELETE FROM hub_securisation.chantiers WHERE id = $1', [parseInt(req.params.id, 10) || 0]);
            if (!r.rowCount) return fail(res, 404, 'Chantier introuvable.');
            res.json({ ok: true });
        } catch (e) { serverError(res, e); }
    },

    getSuivis: async (req, res) => {
        try {
            const { rows } = await pool.query(
                'SELECT id, texte, statut, avancement, auteur, created_at FROM hub_securisation.suivis WHERE chantier_id = $1 ORDER BY created_at DESC, id DESC',
                [parseInt(req.params.id, 10) || 0]);
            res.json(rows);
        } catch (e) { serverError(res, e); }
    },

    // GET /api/securisation/version — l'historique des nouveautés est réservé aux administrateurs
    version: (req, res) => {
        let h = { version: '0.1.0', date: '', releases: [] };
        try { h = JSON.parse(fs.readFileSync(path.join(__dirname, 'version-history.json'), 'utf8')); } catch (e) { /* pas d'historique généré */ }
        const admin = !!isAdminLike(req.user);
        res.json({ version: h.version, date: h.date, admin, releases: admin ? h.releases : [] });
    },
};
