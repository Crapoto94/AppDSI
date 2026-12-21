// Risques, arbitrages, actions de communication et demandes du métier d'un projet (onglet « Risques et suivi »).
// Saisis dans le Hub, ou synchronisés depuis le pilotage d'une application Vibe (source = 'app:<code>', voir
// synchro-applicatif.js) : ces derniers ne se modifient pas dans le Hub.
const { pool } = require('../../shared/database');

const SQL_CREATION = `
  CREATE TABLE IF NOT EXISTS projets.projet_risques (
    id SERIAL PRIMARY KEY,
    projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
    intitule TEXT NOT NULL,
    probabilite TEXT,
    impact TEXT,
    etat TEXT NOT NULL DEFAULT 'actif',
    mesures TEXT,
    ordre INTEGER DEFAULT 0,
    source TEXT,
    source_ref TEXT,
    cree_par TEXT,
    cree_le TIMESTAMPTZ DEFAULT now(),
    modifie_le TIMESTAMPTZ DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS projets.projet_arbitrages (
    id SERIAL PRIMARY KEY,
    projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
    numero TEXT,
    intitule TEXT NOT NULL,
    instance TEXT,
    echeance TEXT,
    etat TEXT NOT NULL DEFAULT 'ouvert',
    decision TEXT,
    ordre INTEGER DEFAULT 0,
    source TEXT,
    source_ref TEXT,
    cree_par TEXT,
    cree_le TIMESTAMPTZ DEFAULT now(),
    modifie_le TIMESTAMPTZ DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS projets.projet_communications (
    id SERIAL PRIMARY KEY,
    projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
    moment TEXT,
    action TEXT NOT NULL,
    cible TEXT,
    etat TEXT NOT NULL DEFAULT 'a_faire',
    ordre INTEGER DEFAULT 0,
    source TEXT,
    source_ref TEXT,
    cree_par TEXT,
    cree_le TIMESTAMPTZ DEFAULT now(),
    modifie_le TIMESTAMPTZ DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS projets.projet_demandes_metier (
    id SERIAL PRIMARY KEY,
    projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
    numero TEXT,
    date_demande DATE,
    demandeur TEXT,
    demande TEXT NOT NULL,
    reponse TEXT,
    statut TEXT NOT NULL DEFAULT 'nouvelle',
    reference TEXT,
    ordre INTEGER DEFAULT 0,
    source TEXT,
    source_ref TEXT,
    cree_par TEXT,
    cree_le TIMESTAMPTZ DEFAULT now(),
    modifie_le TIMESTAMPTZ DEFAULT now()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS projet_communications_source ON projets.projet_communications (projet_id, source, source_ref) WHERE source IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS projet_demandes_metier_source ON projets.projet_demandes_metier (projet_id, source, source_ref) WHERE source IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS projet_risques_source ON projets.projet_risques (projet_id, source, source_ref) WHERE source IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS projet_arbitrages_source ON projets.projet_arbitrages (projet_id, source, source_ref) WHERE source IS NOT NULL;
`;

const ETATS = {
    risques: ['actif', 'maitrise', 'clos'], arbitrages: ['ouvert', 'decide', 'abandonne'],
    communication: ['a_faire', 'en_cours', 'fait'], demandes: ['nouvelle', 'en_attente', 'a_confirmer', 'integree', 'refusee'],
};
const CHAMPS = {
    risques: ['intitule', 'probabilite', 'impact', 'etat', 'mesures'],
    arbitrages: ['numero', 'intitule', 'instance', 'echeance', 'etat', 'decision'],
    communication: ['moment', 'action', 'cible', 'etat'],
    demandes: ['numero', 'date_demande', 'demandeur', 'demande', 'reponse', 'statut', 'reference'],
};
const TABLES = { risques: 'projet_risques', arbitrages: 'projet_arbitrages', communication: 'projet_communications', demandes: 'projet_demandes_metier' };
const OBLIGATOIRE = { risques: 'intitule', arbitrages: 'intitule', communication: 'action', demandes: 'demande' };
const ETAT = { risques: 'etat', arbitrages: 'etat', communication: 'etat', demandes: 'statut' };
const LONGS = ['decision', 'mesures', 'demande', 'reponse'];
const LIBELLE_OBLIGATOIRE = { intitule: 'L’intitulé est obligatoire.', action: 'L’action est obligatoire.', demande: 'Le texte de la demande est obligatoire.' };

let pret = false;
async function assurer() { if (!pret) { await pool.query(SQL_CREATION); pret = true; } }

const nettoyer = (genre, body) => {
    const v = {};
    for (const c of CHAMPS[genre]) {
        if (body[c] === undefined) continue;
        const t = body[c] === null ? null : String(body[c]).trim().slice(0, LONGS.includes(c) ? 4000 : 500);
        v[c] = t === '' ? null : t;
    }
    if (v.date_demande !== undefined && v.date_demande !== null && !/^\d{4}-\d{2}-\d{2}$/.test(v.date_demande)) v.date_demande = null;
    const e = ETAT[genre];
    if (v[e] !== undefined && !ETATS[genre].includes(v[e])) v[e] = ETATS[genre][0];
    return v;
};

const erreur = (res, e) => res.status(500).json({ error: e.message });

const lister = (genre) => async (req, res) => {
    try {
        await assurer();
        const { rows } = await pool.query(
            `SELECT *${genre === 'demandes' ? ", to_char(date_demande, 'YYYY-MM-DD') AS date_demande" : ''} FROM projets.${TABLES[genre]} WHERE projet_id = $1 ORDER BY (source IS NULL), ordre, id`, [Number(req.params.id)]);
        res.json(rows);
    } catch (e) { erreur(res, e); }
};

const creer = (genre) => async (req, res) => {
    try {
        await assurer();
        const v = nettoyer(genre, req.body || {});
        if (!v[OBLIGATOIRE[genre]]) return res.status(400).json({ error: LIBELLE_OBLIGATOIRE[OBLIGATOIRE[genre]] });
        const cols = Object.keys(v);
        const { rows } = await pool.query(
            `INSERT INTO projets.${TABLES[genre]} (projet_id, cree_par, ${cols.join(', ')}) VALUES ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING *`,
            [Number(req.params.id), req.user?.username || null, ...cols.map((c) => v[c])]);
        res.status(201).json(rows[0]);
    } catch (e) { erreur(res, e); }
};

async function ligne(genre, req, res) {
    await assurer();
    const { rows } = await pool.query(`SELECT * FROM projets.${TABLES[genre]} WHERE id = $1 AND projet_id = $2`, [Number(req.params.elementId), Number(req.params.id)]);
    if (!rows[0]) { res.status(404).json({ error: 'Élément introuvable.' }); return null; }
    if (rows[0].source) {
        res.status(409).json({ error: `Élément synchronisé depuis l'application (${String(rows[0].source).replace(/^app:/, '')}) : il se modifie dans l'application, qui renvoie son plan au Hub.` });
        return null;
    }
    return rows[0];
}

const modifier = (genre) => async (req, res) => {
    try {
        if (!(await ligne(genre, req, res))) return;
        const v = nettoyer(genre, req.body || {});
        if (v[OBLIGATOIRE[genre]] === null) return res.status(400).json({ error: LIBELLE_OBLIGATOIRE[OBLIGATOIRE[genre]] });
        const cols = Object.keys(v);
        if (!cols.length) return res.status(400).json({ error: 'Rien à modifier.' });
        const { rows } = await pool.query(
            `UPDATE projets.${TABLES[genre]} SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, modifie_le = now() WHERE id = $1 RETURNING *`,
            [Number(req.params.elementId), ...cols.map((c) => v[c])]);
        res.json(rows[0]);
    } catch (e) { erreur(res, e); }
};

const supprimer = (genre) => async (req, res) => {
    try {
        if (!(await ligne(genre, req, res))) return;
        await pool.query(`DELETE FROM projets.${TABLES[genre]} WHERE id = $1`, [Number(req.params.elementId)]);
        res.json({ ok: true });
    } catch (e) { erreur(res, e); }
};

// Monte les routes sur le routeur des projets (même protection que le planning).
function monter(router, authenticateJWT) {
    for (const genre of Object.keys(TABLES)) {
        router.get(`/:id/${genre}`, authenticateJWT, lister(genre));
        router.post(`/:id/${genre}`, authenticateJWT, creer(genre));
        router.put(`/:id/${genre}/:elementId`, authenticateJWT, modifier(genre));
        router.delete(`/:id/${genre}/:elementId`, authenticateJWT, supprimer(genre));
    }
}

module.exports = { SQL_CREATION, ETATS, CHAMPS, nettoyer, monter, assurer };
