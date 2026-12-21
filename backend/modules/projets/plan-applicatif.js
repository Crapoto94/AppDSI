// Plan projet des applications (contrat « projet ↔ Hub », version 1).
//
// PRINCIPE GÉNÉRAL (toutes les applications construites sur le socle VibeCore) :
// • le plan projet (phases, étapes, comités, réunions, arbitrages, risques, communication) VIT DANS L'APPLICATION ;
// • l'application en pousse une COPIE au Hub, rattachée à un projet du portefeuille, que la fiche projet affiche en
//   lecture seule (onglet « Plan de l'application ») ; le Hub ne modifie jamais le plan ;
// • l'application lit dans le Hub les informations de son projet (intitulé, statut, chef·fe de projet, portefeuille).
//
// Authentification : clé d'API du Hub (module /admin/api-keys) rattachée à UN projet depuis la fiche projet
// (administrateur ou PMO). C'est ce rattachement, et non le périmètre de la clé, qui autorise l'application.
//
// Routes de l'application (montées sur /api/apps, voir apps-projet.routes.js) :
//   GET /api/apps/projet       → { id, code, intitule, statut, chef_projet, portefeuille, url } ; 404 si la clé n'est rattachée à aucun projet
//   PUT /api/apps/projet/plan  → enregistre la copie (historique des 20 dernières par projet et application) ; { ok: true, recu_le }
// Routes de l'interface (projets.routes.js) : lecture de la copie, rattachement / détachement des clés.

const { pool } = require('../../shared/database');
const { logMouchard } = require('../../shared/utils');

const CONTRAT = 1;
const HISTORIQUE_MAX = 20;
const TAILLE_MAX = 1024 * 1024;        // 1 Mo de JSON : un plan réel en fait quelques dizaines de Ko
const ELEMENTS_MAX = 1000;             // par tableau
const TEXTE_MAX = 2000;
const TEXTE_LONG_MAX = 8000;

const ETATS = {
    etapes: ['a_faire', 'en_cours', 'fait', 'bloque'],
    arbitrages: ['ouvert', 'decide', 'abandonne'],
    risques: ['actif', 'maitrise', 'clos'],
    communication: ['a_faire', 'en_cours', 'fait'],
};

// Tables : liaison clé ↔ projet et copies reçues. Créées au démarrage (setupPgDb) et, par sécurité, à la première utilisation.
const SQL_CREATION = `
  CREATE TABLE IF NOT EXISTS projets.projet_cles_applications (
    id           SERIAL PRIMARY KEY,
    projet_id    INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
    api_key_id   INTEGER NOT NULL UNIQUE REFERENCES hub.api_keys(id) ON DELETE CASCADE,
    rattache_par TEXT,
    rattache_le  TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS projet_cles_applications_projet_idx ON projets.projet_cles_applications (projet_id);
  CREATE TABLE IF NOT EXISTS projets.projet_plans_applicatifs (
    id               SERIAL PRIMARY KEY,
    projet_id        INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
    api_key_id       INTEGER REFERENCES hub.api_keys(id) ON DELETE SET NULL,
    application_code TEXT NOT NULL,
    application_nom  TEXT,
    contrat          INTEGER NOT NULL,
    version_plan     TEXT,
    genere_le        TIMESTAMPTZ,
    recu_le          TIMESTAMPTZ NOT NULL DEFAULT now(),
    contenu          JSONB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS projet_plans_applicatifs_idx ON projets.projet_plans_applicatifs (projet_id, application_code, recu_le DESC);
`;

let tablesPretes = false;
async function assurerTables() {
    if (tablesPretes) return;
    await pool.query(SQL_CREATION);
    tablesPretes = true;
}

// ─── Normalisation du corps reçu (validation légère, champs inconnus ignorés) ────────────────────────────────

const texte = (v, max = TEXTE_MAX) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, max));
const nombre = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const DATE_RE = /^\d{4}-\d{2}-\d{2}/;
const date = (v) => { const s = texte(v, 40); return s && DATE_RE.test(s) && !isNaN(new Date(s.slice(0, 10))) ? s : null; };
const etat = (v, liste) => (liste.includes(v) ? v : null);

const NORMALISEURS = {
    phases: (x) => ({ ordre: nombre(x.ordre), titre: texte(x.titre), decalage_mois: nombre(x.decalage_mois), duree_mois: nombre(x.duree_mois), jalon: texte(x.jalon), jalon_decision: texte(x.jalon_decision) }),
    etapes: (x) => ({
        phase_ordre: nombre(x.phase_ordre), numero: texte(x.numero, 40), titre: texte(x.titre), livrable: texte(x.livrable), responsable: texte(x.responsable),
        instance: texte(x.instance), etat: etat(x.etat, ETATS.etapes), decalage_mois: nombre(x.decalage_mois), duree_mois: nombre(x.duree_mois),
        date_prevue: date(x.date_prevue), date_reelle: date(x.date_reelle),
    }),
    instances: (x) => ({ nom: texte(x.nom), role: texte(x.role, TEXTE_LONG_MAX), composition: texte(x.composition, TEXTE_LONG_MAX), frequence: texte(x.frequence), frequence_mois: nombre(x.frequence_mois) }),
    reunions: (x) => ({ instance: texte(x.instance), mois: nombre(x.mois), date_reunion: date(x.date_reunion), ordre_du_jour: texte(x.ordre_du_jour, TEXTE_LONG_MAX) }),
    arbitrages: (x) => ({ numero: texte(x.numero, 40), intitule: texte(x.intitule), instance: texte(x.instance), echeance: texte(x.echeance), etat: etat(x.etat, ETATS.arbitrages), decision: texte(x.decision, TEXTE_LONG_MAX) }),
    risques: (x) => ({ intitule: texte(x.intitule), probabilite: texte(x.probabilite, 60), impact: texte(x.impact, 60), etat: etat(x.etat, ETATS.risques) }),
    communication: (x) => ({ moment: texte(x.moment), action: texte(x.action), cible: texte(x.cible), etat: etat(x.etat, ETATS.communication) }),
};

/**
 * Valide et normalise le corps de PUT /api/apps/projet/plan.
 * @returns {{ plan?: object, erreur?: string, statut?: number }}
 */
function normaliserPlan(corps, nomCle) {
    if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return { erreur: 'Corps JSON attendu (objet)', statut: 400 };
    let taille = 0;
    try { taille = Buffer.byteLength(JSON.stringify(corps), 'utf8'); } catch { return { erreur: 'Corps JSON illisible', statut: 400 }; }
    if (taille > TAILLE_MAX) return { erreur: `Plan trop volumineux (${Math.round(taille / 1024)} Ko, maximum ${TAILLE_MAX / 1024} Ko)`, statut: 413 };
    if (Number(corps.contrat) !== CONTRAT) return { erreur: `Version de contrat non prise en charge : ${corps.contrat ?? 'absente'} (attendue : ${CONTRAT})`, statut: 400 };

    const a = corps.application && typeof corps.application === 'object' ? corps.application : {};
    const code = String(a.code || nomCle || '').trim().toLowerCase().slice(0, 60);
    if (!code) return { erreur: 'application.code obligatoire', statut: 400 };

    if (corps.lancement !== null && corps.lancement !== undefined && corps.lancement !== '' && !date(corps.lancement)) {
        return { erreur: 'lancement : date AAAA-MM-JJ ou null attendue', statut: 400 };
    }

    const plan = {
        contrat: CONTRAT,
        application: { code, nom: texte(a.nom, 200) || code, version: texte(a.version, 40), url: texte(a.url, 500) },
        genere_le: date(corps.genere_le) ? String(corps.genere_le).slice(0, 40) : null,
        lancement: date(corps.lancement) ? String(corps.lancement).slice(0, 10) : null,
        synthese: null,
    };
    const s = corps.synthese;
    if (s !== undefined && s !== null) {
        if (typeof s !== 'object' || Array.isArray(s)) return { erreur: 'synthese : objet attendu', statut: 400 };
        plan.synthese = {
            avancement: nombre(s.avancement), phase_en_cours: texte(s.phase_en_cours), prochain_jalon: texte(s.prochain_jalon),
            arbitrages_ouverts: nombre(s.arbitrages_ouverts), etapes_bloquees: nombre(s.etapes_bloquees),
        };
    }
    for (const [cle, norm] of Object.entries(NORMALISEURS)) {
        const v = corps[cle];
        if (v === undefined || v === null) { plan[cle] = []; continue; }
        if (!Array.isArray(v)) return { erreur: `${cle} : tableau attendu`, statut: 400 };
        if (v.length > ELEMENTS_MAX) return { erreur: `${cle} : ${v.length} éléments (maximum ${ELEMENTS_MAX})`, statut: 413 };
        plan[cle] = v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).map(norm);
    }
    return { plan };
}

// ─── Dates du planning (mois relatifs → dates quand le lancement est fixé) ────────────────────────────────────

/** Ajoute des mois (éventuellement fractionnaires : 0,5 mois ≈ 15 jours) à une date AAAA-MM-JJ ; renvoie AAAA-MM-JJ. */
function ajouterMois(dateIso, mois) {
    const d = new Date(`${String(dateIso).slice(0, 10)}T00:00:00Z`);
    if (isNaN(d) || !Number.isFinite(mois)) return null;
    const entiers = Math.trunc(mois);
    const jour = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + entiers);
    const finDeMois = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(jour, finDeMois));   // 31 janvier + 1 mois → 28/29 février, pas 3 mars
    const reste = mois - entiers;
    if (reste) d.setUTCDate(d.getUTCDate() + Math.round(reste * 30));
    return d.toISOString().slice(0, 10);
}

/** Jalons datés d'un plan (fin de chaque phase portant un jalon), seulement si le lancement est fixé. */
function jalonsDates(plan) {
    if (!plan?.lancement) return [];
    const etapes = Array.isArray(plan.etapes) ? plan.etapes : [];
    return (Array.isArray(plan.phases) ? plan.phases : [])
        .filter((p) => p.jalon)
        .map((p) => {
            const fin = ajouterMois(plan.lancement, (Number(p.decalage_mois) || 0) + (Number(p.duree_mois) || 0));
            const ep = etapes.filter((e) => e.phase_ordre === p.ordre);
            return { titre: p.jalon, date_jalon: fin, atteint: ep.length > 0 && ep.every((e) => e.etat === 'fait') ? 1 : 0, phase: p.titre };
        })
        .filter((j) => j.date_jalon);
}

// ─── Accès ────────────────────────────────────────────────────────────────────────────────────────────────────

async function projetDeLaCle(apiKeyId) {
    await assurerTables();
    const { rows } = await pool.query(
        `SELECT p.id, p.code, p.titre, p.statut, p.chef_projet_username, p.chef_projet_display_name, p.service_pilote,
                pp.titre AS parent_titre
           FROM projets.projet_cles_applications l
           JOIN projets.projets p ON p.id = l.projet_id
           LEFT JOIN projets.projets pp ON pp.id = p.projet_parent_id
          WHERE l.api_key_id = $1`, [apiKeyId]);
    return rows[0] || null;
}

// GET /api/apps/projet
async function lireProjetPourApplication(req, res) {
    try {
        const p = await projetDeLaCle(req.apiKey.id);
        if (!p) return res.status(404).json({ error: "Cette clé d'API n'est rattachée à aucun projet du Hub (fiche projet › Plan de l'application)." });
        const base = await require('../../shared/app_url').getAppBaseUrl();
        res.json({
            id: p.id,
            code: p.code,
            intitule: p.titre,
            statut: p.statut,
            chef_projet: p.chef_projet_display_name || p.chef_projet_username || null,
            // Le Hub n'a pas d'objet « portefeuille » distinct : regroupement parent s'il existe, sinon service pilote.
            portefeuille: p.parent_titre || p.service_pilote || null,
            url: `${base}/projets/${p.id}`,
        });
    } catch (e) {
        console.error('[Projets/apps] lecture projet :', e.message);
        res.status(500).json({ error: 'Lecture du projet impossible' });
    }
}

// PUT /api/apps/projet/plan
async function recevoirPlan(req, res) {
    try {
        const p = await projetDeLaCle(req.apiKey.id);
        if (!p) return res.status(404).json({ error: "Cette clé d'API n'est rattachée à aucun projet du Hub (fiche projet › Plan de l'application)." });
        const { plan, erreur, statut } = normaliserPlan(req.body, req.apiKey.name);
        if (erreur) return res.status(statut || 400).json({ error: erreur });

        const client = await pool.connect();
        let recuLe;
        try {
            await client.query('BEGIN');
            const r = await client.query(
                `INSERT INTO projets.projet_plans_applicatifs (projet_id, api_key_id, application_code, application_nom, contrat, version_plan, genere_le, contenu)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING recu_le`,
                [p.id, req.apiKey.id, plan.application.code, plan.application.nom, plan.contrat, plan.application.version, plan.genere_le, JSON.stringify(plan)]);
            recuLe = r.rows[0].recu_le;
            // Historique : on garde les 20 dernières copies par projet et application.
            await client.query(
                `DELETE FROM projets.projet_plans_applicatifs
                  WHERE projet_id = $1 AND application_code = $2
                    AND id NOT IN (SELECT id FROM projets.projet_plans_applicatifs WHERE projet_id = $1 AND application_code = $2 ORDER BY recu_le DESC, id DESC LIMIT $3)`,
                [p.id, plan.application.code, HISTORIQUE_MAX]);
            await client.query('COMMIT');
        } catch (e) {
            await client.query('ROLLBACK').catch(() => {});
            throw e;
        } finally {
            client.release();
        }
        logMouchard(`[Projets] Plan de l'application « ${plan.application.code} » reçu pour le projet ${p.code || p.id} (clé ${req.apiKey.name}) : ${plan.phases.length} phase(s), ${plan.etapes.length} étape(s)`);
        res.json({ ok: true, recu_le: recuLe });
    } catch (e) {
        console.error('[Projets/apps] réception plan :', e.message);
        res.status(500).json({ error: 'Enregistrement du plan impossible' });
    }
}

// ─── Interface du Hub ────────────────────────────────────────────────────────────────────────────────────────

const CLE_PUBLIQUE = `k.id, k.name, k.key_prefix, k.scope, k.permissions, k.is_active, k.expires_at, k.last_used_at`;

// GET /api/projets/:id/plan-applicatif[?copie=ID]
async function lirePlanPourProjet(req, res) {
    try {
        await assurerTables();
        const projetId = parseInt(req.params.id, 10);
        if (!projetId) return res.status(400).json({ error: 'Projet invalide' });
        const cles = (await pool.query(
            `SELECT ${CLE_PUBLIQUE}, l.rattache_par, l.rattache_le FROM projets.projet_cles_applications l
               JOIN hub.api_keys k ON k.id = l.api_key_id WHERE l.projet_id = $1 ORDER BY k.name`, [projetId])).rows;
        const copies = (await pool.query(
            `SELECT id, application_code, application_nom, version_plan, genere_le, recu_le
               FROM projets.projet_plans_applicatifs WHERE projet_id = $1 ORDER BY recu_le DESC, id DESC`, [projetId])).rows;
        const demande = parseInt(req.query.copie, 10);
        const choisie = (demande && copies.find((c) => c.id === demande)) || copies[0] || null;
        let plan = null;
        if (choisie) {
            const r = await pool.query('SELECT contenu FROM projets.projet_plans_applicatifs WHERE id = $1 AND projet_id = $2', [choisie.id, projetId]);
            plan = r.rows[0]?.contenu || null;
        }
        res.json({ cles, copies, copie: choisie, plan });
    } catch (e) {
        console.error('[Projets] lecture plan applicatif :', e.message);
        res.status(500).json({ error: 'Lecture du plan de l’application impossible' });
    }
}

// GET /api/projets/admin/cles-applications : clés d'API actives et projet auquel chacune est rattachée (administrateur ou PMO)
async function listerClesApplications(req, res) {
    try {
        await assurerTables();
        const { rows } = await pool.query(
            `SELECT ${CLE_PUBLIQUE}, l.projet_id, p.code AS projet_code, p.titre AS projet_titre
               FROM hub.api_keys k
               LEFT JOIN projets.projet_cles_applications l ON l.api_key_id = k.id
               LEFT JOIN projets.projets p ON p.id = l.projet_id
              ORDER BY k.is_active DESC, k.name`);
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
}

// POST /api/projets/:id/cles-applications { api_key_id } (administrateur ou PMO)
async function rattacherCle(req, res, ajouterJournal) {
    try {
        await assurerTables();
        const projetId = parseInt(req.params.id, 10);
        const cleId = parseInt(req.body?.api_key_id, 10);
        if (!projetId || !cleId) return res.status(400).json({ error: 'Projet et clé d’API obligatoires' });
        const projet = (await pool.query('SELECT id, code, titre FROM projets.projets WHERE id = $1', [projetId])).rows[0];
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        const cle = (await pool.query('SELECT id, name, is_active FROM hub.api_keys WHERE id = $1', [cleId])).rows[0];
        if (!cle) return res.status(404).json({ error: 'Clé d’API introuvable' });
        const existant = (await pool.query(
            `SELECT l.projet_id, p.code, p.titre FROM projets.projet_cles_applications l JOIN projets.projets p ON p.id = l.projet_id WHERE l.api_key_id = $1`, [cleId])).rows[0];
        if (existant && existant.projet_id === projetId) return res.json({ ok: true });
        if (existant) return res.status(409).json({ error: `La clé « ${cle.name} » est déjà rattachée au projet ${existant.code || ''} ${existant.titre}. Détachez-la d’abord de ce projet.`.replace(/\s+/g, ' ') });
        const par = req.user?.username || 'inconnu';
        await pool.query('INSERT INTO projets.projet_cles_applications (projet_id, api_key_id, rattache_par) VALUES ($1, $2, $3)', [projetId, cleId, par]);
        if (ajouterJournal) await ajouterJournal(projetId, 'modification', `Clé d’API « ${cle.name} » rattachée : l’application peut envoyer son plan projet`, { api_key_id: cleId }, par).catch(() => {});
        logMouchard(`[Projets] ${par} rattache la clé d'API « ${cle.name} » au projet ${projet.code || projetId}`);
        res.status(201).json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
}

// DELETE /api/projets/:id/cles-applications/:keyId (administrateur ou PMO) — les copies déjà reçues restent consultables
async function detacherCle(req, res, ajouterJournal) {
    try {
        await assurerTables();
        const projetId = parseInt(req.params.id, 10);
        const cleId = parseInt(req.params.keyId, 10);
        const r = await pool.query(
            `DELETE FROM projets.projet_cles_applications l USING hub.api_keys k
              WHERE l.api_key_id = k.id AND l.projet_id = $1 AND l.api_key_id = $2 RETURNING k.name`, [projetId, cleId]);
        if (!r.rowCount) return res.status(404).json({ error: 'Cette clé n’est pas rattachée à ce projet' });
        const par = req.user?.username || 'inconnu';
        if (ajouterJournal) await ajouterJournal(projetId, 'modification', `Clé d’API « ${r.rows[0].name} » détachée du projet`, { api_key_id: cleId }, par).catch(() => {});
        logMouchard(`[Projets] ${par} détache la clé d'API « ${r.rows[0].name} » du projet ${projetId}`);
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
}

/** Jalons datés des dernières copies reçues, pour le planning global (projets donnés). */
async function jalonsPourPlanning(projIds) {
    if (!projIds.length) return [];
    try {
        await assurerTables();
        const { rows } = await pool.query(
            `SELECT DISTINCT ON (pa.projet_id, pa.application_code) pa.projet_id, pa.application_nom, pa.contenu, p.titre AS projet_titre, p.code AS projet_code
               FROM projets.projet_plans_applicatifs pa JOIN projets.projets p ON p.id = pa.projet_id
              WHERE pa.projet_id = ANY($1::int[]) AND pa.contenu->>'lancement' IS NOT NULL
              ORDER BY pa.projet_id, pa.application_code, pa.recu_le DESC, pa.id DESC`, [projIds]);
        const out = [];
        for (const r of rows) {
            jalonsDates(r.contenu).forEach((j, i) => out.push({
                id: `app-${r.projet_id}-${r.contenu?.application?.code || 'x'}-${i}`,
                projet_id: r.projet_id, projet_titre: r.projet_titre, projet_code: r.projet_code,
                titre: `${j.titre} (plan ${r.application_nom || 'de l’application'})`, date_jalon: j.date_jalon, atteint: j.atteint, source: 'application',
            }));
        }
        return out;
    } catch (e) {
        console.error('[Projets] jalons des plans applicatifs :', e.message);
        return [];
    }
}

module.exports = {
    CONTRAT, HISTORIQUE_MAX, TAILLE_MAX, SQL_CREATION,
    normaliserPlan, ajouterMois, jalonsDates,
    lireProjetPourApplication, recevoirPlan,
    lirePlanPourProjet, listerClesApplications, rattacherCle, detacherCle, jalonsPourPlanning,
};
