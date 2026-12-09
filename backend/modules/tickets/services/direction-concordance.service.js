/**
 * Concordance des directions (direction « source » d'un ticket = direction du
 * demandeur, magapp.users.service_code, rapproché par son adresse mail).
 *
 * Pourquoi une concordance : ce champ est écrit par deux sources qui n'emploient
 * pas les mêmes libellés —
 *   • la connexion (AD, attribut « company ») : liste interne, depuis juin 2026 ;
 *   • le recalage quotidien depuis le référentiel RH Sedit (shared/rh-service-sync.js,
 *     05h30) : liste externe, libellé de direction RH remis en casse « Titre »,
 *     depuis septembre 2026.
 * Un même agent passe donc d'un libellé à l'autre selon le dernier événement, et
 * une même direction existe sous plusieurs orthographes.
 *
 * Résolution d'un libellé brut → direction retenue :
 *   1. correspondance saisie par un administrateur (hub_tickets.direction_concordance) ;
 *   2. sinon, regroupement automatique des libellés identiques à la casse, aux
 *      accents, à la ponctuation et aux espaces près : la variante la plus utilisée
 *      donne le nom du groupe.
 * Les quasi-doublons (« Dir. des Finances » / « Direction des finances ») ne sont
 * jamais fusionnés d'office : ils sont proposés (suggestion) dans l'écran
 * /tickets/admin → Directions, à valider.
 */
const { pool } = require('../../../shared/database');

const NONE = 'Non renseignée';

/** Clé de regroupement automatique : minuscules, sans accents, ponctuation ni espaces multiples. */
function normKey(s) {
    return String(s || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

// Mots vides et abréviations courantes, pour comparer des libellés « presque pareils ».
const STOP = new Set(['de', 'des', 'du', 'la', 'le', 'les', 'l', 'd', 'et', 'a', 'au', 'aux', 'en', 'pour']);
const ABBR = { dir: 'direction', dga: 'direction generale adjointe', dg: 'direction generale', serv: 'service', svc: 'service' };
function tokens(s) {
    return normKey(s).split(' ').flatMap((w) => (ABBR[w] ? ABBR[w].split(' ') : [w])).filter((w) => w && !STOP.has(w));
}
/** Similarité 0..1 (Dice sur les mots significatifs, + bonus si l'un contient l'autre). */
function similarity(a, b) {
    const A = new Set(tokens(a)), B = new Set(tokens(b));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const w of A) if (B.has(w)) inter++;
    const dice = (2 * inter) / (A.size + B.size);
    const contained = inter === Math.min(A.size, B.size) ? 0.15 : 0;
    return Math.min(1, dice + contained);
}

let schemaReady = false;
async function ensureSchema() {
    if (schemaReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS hub_tickets.direction_concordance (
            raw_value TEXT PRIMARY KEY,
            direction TEXT NOT NULL,
            updated_by VARCHAR(255),
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
    schemaReady = true;
}

/** Libellés bruts rencontrés : nombre de tickets (3 dernières années) et d'utilisateurs. */
async function rawValues() {
    // Libellé vide/absent ramené à '' des deux côtés : la jointure complète exige une
    // égalité simple (PostgreSQL refuse un FULL JOIN sur IS NOT DISTINCT FROM).
    const { rows } = await pool.query(`
        WITH tk AS (
            SELECT COALESCE(TRIM(mu.service_code), '') AS raw, COUNT(*)::int AS n
              FROM hub_tickets.tickets t
              LEFT JOIN LATERAL (
                  SELECT service_code FROM magapp.users
                   WHERE LOWER(email) = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22))
                   LIMIT 1
              ) mu ON TRUE
             WHERE COALESCE(t.status, 0) <> 8
               AND t.date_creation >= (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris') - INTERVAL '3 years'
             GROUP BY 1
        ),
        us AS (
            SELECT COALESCE(TRIM(service_code), '') AS raw, COUNT(*)::int AS users
              FROM magapp.users GROUP BY 1
        )
        SELECT NULLIF(COALESCE(tk.raw, us.raw), '') AS raw,
               COALESCE(tk.n, 0)::int AS tickets,
               COALESCE(us.users, 0)::int AS users
          FROM tk
          FULL JOIN us ON us.raw = tk.raw`);
    return rows;
}

/** Construit le résolveur libellé brut → direction retenue. */
async function loadResolver(values) {
    await ensureSchema();
    const list = values || await rawValues();
    const manual = new Map((await pool.query(`SELECT raw_value, direction FROM hub_tickets.direction_concordance`)).rows
        .map((r) => [r.raw_value, r.direction]));
    // Nom de chaque groupe automatique = variante la plus utilisée (tickets, puis utilisateurs).
    const groups = new Map();
    for (const v of list) {
        if (!v.raw) continue;
        const k = normKey(v.raw);
        const g = groups.get(k);
        const score = (v.tickets || 0) * 1000 + (v.users || 0);
        if (!g || score > g.score) groups.set(k, { label: v.raw, score });
    }
    const resolve = (raw) => {
        const r = raw == null ? '' : String(raw).trim();
        if (!r) return NONE;
        if (manual.has(r)) return manual.get(r);
        return groups.get(normKey(r))?.label || r;
    };
    return { resolve, manual, groups };
}

/** Données de l'écran de concordance. */
async function listForAdmin() {
    const values = await rawValues();
    const { resolve, manual } = await loadResolver(values);
    const rows = values.filter((v) => v.raw).map((v) => ({
        raw: v.raw, tickets: v.tickets, users: v.users,
        auto: resolve(v.raw) === manual.get(v.raw) ? null : resolve(v.raw),
        mapped: manual.get(v.raw) || null,
        direction: resolve(v.raw),
    }));
    // Suggestion pour les quasi-doublons : direction retenue la plus proche, d'un autre groupe.
    const targets = [...new Set(rows.map((r) => r.direction))];
    const volume = new Map();
    for (const r of rows) volume.set(r.direction, (volume.get(r.direction) || 0) + r.tickets + r.users);
    for (const r of rows) {
        let best = null;
        for (const t of targets) {
            if (t === r.direction) continue;
            const s = similarity(r.raw, t);
            if (s >= 0.75 && (!best || s > best.s || (s === best.s && volume.get(t) > volume.get(best.t)))) best = { t, s };
        }
        r.suggestion = best && (volume.get(best.t) >= volume.get(r.direction)) ? best.t : null;
    }
    rows.sort((a, b) => a.direction.localeCompare(b.direction, 'fr') || b.tickets - a.tickets);
    const none = values.find((v) => !v.raw);
    return { rows, unassigned: { tickets: none?.tickets || 0, users: none?.users || 0 } };
}

/** Enregistre des correspondances ; direction vide = retour au regroupement automatique. */
async function saveMappings(mappings, username) {
    await ensureSchema();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (const m of Array.isArray(mappings) ? mappings : []) {
            const raw = String(m?.raw ?? '').trim();
            const dir = String(m?.direction ?? '').trim();
            if (!raw) continue;
            if (!dir) await client.query('DELETE FROM hub_tickets.direction_concordance WHERE raw_value = $1', [raw]);
            else await client.query(`INSERT INTO hub_tickets.direction_concordance (raw_value, direction, updated_by, updated_at)
                                     VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
                                     ON CONFLICT (raw_value) DO UPDATE SET direction = EXCLUDED.direction,
                                       updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP`, [raw, dir, username || null]);
        }
        await client.query('COMMIT');
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
}

module.exports = { NONE, normKey, similarity, loadResolver, listForAdmin, saveMappings };
