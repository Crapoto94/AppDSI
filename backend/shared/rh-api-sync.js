/**
 * Synchronise le miroir RH local (oracle.rh_v_extract_dsi, oracle.rh_siim_organigramme*)
 * depuis l'API SEDIT RH. Aucun accès Oracle direct n'est utilisé.
 *
 * Les tables locales restent la source lue par les modules existants, mais elles sont
 * entièrement reconstruites à partir de l'API. En cas d'erreur ou de réponse vide,
 * les données précédentes sont conservées.
 */
const { pool } = require('./database');
const sedit = require('./sedit-rh');

const AGENT_COLS = [
    'MATRICULE', 'NOM', 'PRENOM', 'STATUT', 'STATUT_L', 'DIRECTION', 'DIRECTION_L', 'SERVICE', 'SERVICE_L',
    'PST_AFFECT', 'PST_AFFECT_L', 'AFFECT', 'AFFECT_L', 'POSTE', 'POSTE_L', 'FONCTION', 'FONCTION_L',
    'AFFECTGEO', 'AFFECTGEO_L', 'AGT_GRADE', 'AGT_GRADE_L', 'PST_CADREMP', 'PST_CADREMP_L', 'PST_CAT',
    'DATE_ARRIVEE', 'MOTIF_ARRIVEE', 'DATE_DEPART', 'MOTIF_DEPART', 'DATE_MODIF_DOSS', 'DATE_EXTRACT_DOSS',
    'DATE_MAJ', 'COLLECTIVITE', 'COLLECTIVITE_L', 'POSITION', 'POSITION_L', 'FIN_PREV_POS',
];

const code = (o) => (o && o.code != null ? String(o.code).trim() : null);
const label = (o) => (o && o.libelle != null ? String(o.libelle).trim() : null);
const text = (v) => (v == null || v === '' ? null : String(v).trim());
const nowIso = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

function agentRow(a, stamp) {
    return [
        text(a.matricule), text(a.nom), text(a.prenom), code(a.statut), label(a.statut),
        code(a.direction), label(a.direction), code(a.service), label(a.service),
        code(a.secteur), label(a.secteur), code(a.affectation), label(a.affectation),
        code(a.poste), label(a.poste), code(a.fonction), label(a.fonction),
        code(a.lieu), label(a.lieu), code(a.grade), label(a.grade),
        code(a.cadre_emploi), label(a.cadre_emploi), text(a.categorie),
        text(a.date_arrivee), text(a.motif_arrivee), text(a.date_depart), text(a.motif_depart),
        text(a.dossier_modifie_le), stamp, stamp,
        code(a.collectivite), label(a.collectivite), code(a.position), label(a.position),
        text(a.fin_prevue_position),
    ];
}

const ORG_COLS = ['ENTCASE', 'CASE', 'AFFECT', 'AFFECT_L', 'DG-CAB', 'DG-CAB_L', 'DIRECTION', 'DIRECTION_L', 'SERVICE', 'SERVICE_L', 'SECTEUR', 'SECTEUR_L', 'EQUIPE', 'EQUIPE_L'];

function orgRows(org) {
    const rows = [];
    const push = (dir, svc, sec, eq) => rows.push([
        null, null,
        code(sec) || code(svc) || code(dir), label(sec) || label(svc) || label(dir),
        null, null,
        code(dir), label(dir), code(svc), label(svc), code(sec), label(sec), code(eq), label(eq),
    ]);
    for (const d of org) {
        for (const s of d.services || []) {
            if (!(s.secteurs || []).length) push(d, s, null, null);
            for (const sec of s.secteurs || []) {
                if (!(sec.equipes || []).length) push(d, s, sec, null);
                for (const eq of sec.equipes || []) push(d, s, sec, eq);
            }
        }
    }
    return [...new Map(rows.map(r => [r.join('|'), r])).values()];
}

async function replaceTable(client, table, cols, rows, chunk = 200) {
    await client.query(`DELETE FROM oracle.${table}`);
    const colSql = cols.map(c => `"${c}"`).join(',');
    for (let i = 0; i < rows.length; i += chunk) {
        const part = rows.slice(i, i + chunk);
        const values = [];
        const tuple = part.map(row => {
            const marks = row.map(v => { values.push(v); return `$${values.length}`; });
            return `(${marks.join(',')})`;
        }).join(',');
        await client.query(`INSERT INTO oracle.${table} (${colSql}) VALUES ${tuple}`, values);
    }
}

async function syncRhFromApi({ dryRun = false } = {}) {
    const [agents, org] = await Promise.all([sedit.allAgents(true), sedit.organisation(true)]);
    if (!agents.length) throw new Error('API SEDIT RH : aucun agent reçu, miroir conservé');
    if (!org.length) throw new Error('API SEDIT RH : organigramme vide, miroir conservé');

    const stamp = nowIso();
    const agentData = agents.map(a => agentRow(a, stamp));
    const orgData = orgRows(org);
    if (dryRun) return { agents: agentData.length, organisations: orgData.length, dry_run: true };

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await replaceTable(client, 'rh_v_extract_dsi', AGENT_COLS, agentData);
        await replaceTable(client, 'rh_siim_organigramme_v2', ORG_COLS, orgData);
        await replaceTable(client, 'rh_siim_organigramme', ORG_COLS, orgData);
        await client.query('COMMIT');
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
    return { agents: agentData.length, organisations: orgData.length, dry_run: false, synced_at: stamp };
}

// ─── Demandes de congés (calendrier DSI) ────────────────────────────────────
const CONGES_COLS = [
    'ROO_IMA_REF', 'TPS_DMDA_CHRONO', 'RH_AGENT_MATRICULE', 'RH_AGENT_PRENOM', 'RH_AGENT_NOM', 'TPS_DMDA_TYPE',
    'TPS_DMDA_DT_DEBUT', 'TPS_DMDA_HR_DEBUT', 'TPS_DMDA_TYPJOUR_DEB', 'TPS_DMDA_DT_FIN', 'TPS_DMDA_HR_FIN', 'TPS_DMDA_TYPJOUR_FIN',
    'TPS_DMDA_ETAT', 'TPS_DMDA_DATE_DEMANDE', 'TPS_DMDA_SUPPR',
];

const congeRow = (d) => [
    text(d.id), text(d.chrono), text(d.matricule), text(d.prenom), text(d.nom), text(d.type),
    text(d.date_debut), text(d.heure_debut), text(d.type_jour_debut), text(d.date_fin), text(d.heure_fin), text(d.type_jour_fin),
    text(d.etat), text(d.date_demande), '0',   // l'API ne renvoie que les demandes non supprimées
];

/**
 * Un agent du calendrier DSI sans matricule n'a aucune absence : on le retrouve par son nom dans le
 * référentiel RH (sans tenir compte des accents ni de la casse), seulement si un seul matricule correspond.
 */
async function completerMatricules() {
    const sans = await pool.query("SELECT username, nom FROM hub_calendrier.agents_dsi WHERE COALESCE(TRIM(matricule), '') = ''");
    if (!sans.rows.length) return 0;
    const rh = await pool.query('SELECT "MATRICULE" AS m, "NOM" AS nom, "PRENOM" AS prenom FROM oracle.rh_v_extract_dsi');
    const parNom = new Map();
    for (const a of rh.rows) {
        const k = sedit.nameKey(a.prenom, a.nom);
        parNom.set(k, (parNom.get(k) || new Set()).add(String(a.m).trim()));
    }
    let n = 0;
    for (const a of sans.rows) {
        const found = parNom.get(sedit.nameKey('', a.nom));
        if (found?.size !== 1) continue;
        await pool.query('UPDATE hub_calendrier.agents_dsi SET matricule = $1 WHERE username = $2', [[...found][0], a.username]);
        n++;
    }
    return n;
}

/** Reconstruit oracle.rh_tps_demabs depuis l'API. Erreur ou réponse vide : les données précédentes sont conservées. */
async function syncCongesFromApi({ fetchDemandes = sedit.demandesConges, dryRun = false } = {}) {
    const demandes = await fetchDemandes();
    if (!demandes.length) throw new Error('API SEDIT RH : aucune demande de congés reçue, miroir conservé');
    const rows = demandes.map(congeRow);
    if (dryRun) return { demandes: rows.length, dry_run: true };

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await replaceTable(client, 'rh_tps_demabs', CONGES_COLS, rows);
        await client.query('COMMIT');
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
    await completerMatricules().catch(e => console.warn('[conges-api-sync] matricules :', e.message));
    return { demandes: rows.length, dry_run: false };
}

// ─── Absences SEDIT RH (maladie, ASA…) des agents du calendrier DSI ───────────
/**
 * Absences saisies dans SEDIT RH hors demandes de congés (familles CM, GEM, CT, CP, SF, ASA),
 * pour les agents du calendrier DSI, de janvier de l'an dernier à fin de l'an prochain.
 * Table hub_calendrier.absences_sedit : seuls le code de famille et les dates sont gardés ;
 * le calendrier les affiche sans motif et le KPI « par agent présent » les retire de la présence.
 * Un agent dont la lecture échoue garde ses absences précédentes.
 */
async function ensureAbsencesSeditTable(db = pool) {
    await db.query(`CREATE TABLE IF NOT EXISTS hub_calendrier.absences_sedit (
        matricule VARCHAR(20) NOT NULL,
        code VARCHAR(10) NOT NULL,
        debut DATE NOT NULL,
        fin DATE NOT NULL,
        maj_le TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    await db.query('CREATE INDEX IF NOT EXISTS absences_sedit_matricule_idx ON hub_calendrier.absences_sedit (matricule)');
}

async function syncAbsencesFromApi({ fetchAbsences = sedit.absences } = {}) {
    await ensureAbsencesSeditTable();
    const y = new Date().getFullYear();
    const du = `${y - 1}-01-01`, au = `${y + 1}-12-31`;
    const { rows } = await pool.query(`SELECT DISTINCT TRIM(matricule) AS m FROM hub_calendrier.agents_dsi WHERE COALESCE(TRIM(matricule), '') <> ''`);
    let agents = 0, total = 0;
    const errors = [];
    for (const { m } of rows) {
        let list;
        try { list = await fetchAbsences(m, du, au); } catch (e) { errors.push(`${m} : ${e.message}`); continue; }
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('DELETE FROM hub_calendrier.absences_sedit WHERE matricule = $1', [m]);
            for (const a of list) {
                await client.query('INSERT INTO hub_calendrier.absences_sedit (matricule, code, debut, fin) VALUES ($1, $2, $3::date, $4::date)', [m, a.code, a.debut, a.fin]);
            }
            await client.query('COMMIT');
            agents++; total += list.length;
        } catch (e) {
            await client.query('ROLLBACK').catch(() => {});
            errors.push(`${m} : ${e.message}`);
        } finally {
            client.release();
        }
    }
    if (!agents && errors.length) throw new Error(`absences SEDIT RH non lues (${errors[0]}${errors.length > 1 ? ` … ${errors.length} échecs` : ''})`);
    return { agents, absences: total, errors: errors.length };
}

/**
 * Absences SEDIT RH connues par matricule, chevauchant [from, to] : [{ matricule, code, debut, fin }].
 * Complétées par la copie que tient SuiviConges (conges.absences_rh, même source SEDIT RH)
 * pour les agents que la synchronisation n'a pas encore lus.
 */
async function absencesSedit(from, to) {
    await ensureAbsencesSeditTable().catch(() => {});
    const own = await pool.query(`SELECT matricule, code, to_char(debut, 'YYYY-MM-DD') AS debut, to_char(fin, 'YYYY-MM-DD') AS fin
                                    FROM hub_calendrier.absences_sedit WHERE fin >= $1::date AND debut <= $2::date`, [from, to])
        .catch(() => ({ rows: [] }));
    const known = new Set(own.rows.map((r) => r.matricule));
    const synced = await pool.query('SELECT DISTINCT matricule FROM hub_calendrier.absences_sedit').catch(() => ({ rows: [] }));
    for (const r of synced.rows) known.add(r.matricule);
    const sc = await pool.query(`SELECT DISTINCT TRIM(matricule) AS matricule, code, to_char(debut, 'YYYY-MM-DD') AS debut, to_char(fin, 'YYYY-MM-DD') AS fin
                                   FROM conges.absences_rh WHERE fin >= $1::date AND debut <= $2::date`, [from, to])
        .catch(() => ({ rows: [] }));
    return [...own.rows, ...sc.rows.filter((r) => !known.has(r.matricule))];
}

module.exports = { syncRhFromApi, syncCongesFromApi, completerMatricules, syncAbsencesFromApi, absencesSedit, ensureAbsencesSeditTable };
