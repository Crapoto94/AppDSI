/**
 * Analyse nocturne, par l'IA locale, de la couverture territoriale des jeux du catalogue :
 * un jeu contient-il des données exploitables pour Ivry-sur-Seine, le Val-de-Marne, l'Île-de-France ?
 *
 * Lancée chaque nuit juste après l'import du catalogue, dans un créneau limité (jusqu'à 6 h 30) :
 *  - incrémentale : on n'analyse que les jeux jamais vus ou modifiés depuis leur dernière analyse ;
 *    le résultat est conservé d'une nuit à l'autre (datagouv.coverage) ;
 *  - priorité aux jeux tabulaires (CSV/Excel) les plus consultés ;
 *  - l'IA (modèle « rapide ») voit, par lots, les métadonnées (zones, granularité, mots-clés, description)
 *    et les colonnes réelles du fichier principal (profil de l'API tabulaire) ;
 *  - tant qu'un jeu n'est pas analysé, le filtre de territoire du catalogue applique une heuristique.
 */
const { pool } = require('../../shared/pg_db');
const mcp = require('./mcp');
const ai = require('./ai');

const BATCH = 20;
const PROFILE_CONCURRENCY = 8;
const TABULAR = /^(csv|xlsx|xls|ods|csv\.gz|tsv)$/i;

let ready = false;
async function ensureTable() {
    if (ready) return;
    await pool.query(`
      CREATE TABLE IF NOT EXISTS datagouv.coverage (
        id VARCHAR(40) PRIMARY KEY,
        last_modified TIMESTAMPTZ,
        ivry BOOLEAN NOT NULL DEFAULT false,
        dep94 BOOLEAN NOT NULL DEFAULT false,
        idf BOOLEAN NOT NULL DEFAULT false,
        niveau VARCHAR(20),
        columns_seen TEXT,
        model VARCHAR(120),
        analyzed_at TIMESTAMPTZ DEFAULT now()
      )`);
    ready = true;
}

async function poolMap(items, n, fn) {
    let next = 0;
    const out = new Array(items.length);
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
        while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
    }));
    return out;
}

/** Colonnes du fichier tabulaire principal d'un jeu (null si aucun). */
async function mainColumns(datasetId) {
    try {
        const res = (await mcp.listResources(datasetId)).filter((r) => TABULAR.test(r.format));
        const r = res.find((x) => x.type === 'main') || res[0];
        if (!r) return null;
        const prof = await mcp.profile(r.id);
        return prof ? prof.header.map((h) => (prof.columns[h].format && prof.columns[h].format !== 'string' ? `${h}[${prof.columns[h].format}]` : h)) : null;
    } catch { return null; }
}

function prompt(items) {
    const lines = items.map((d, i) => `${i + 1}. id=${d.id} | ${d.title} | producteur: ${d.organization || '?'} | zones: ${d.spatial_zones || '-'} | granularité: ${d.spatial_granularity || '-'} | mots-clés: ${String(d.tags || '').slice(0, 150)} | ${String(d.description_short || '').replace(/\s+/g, ' ').slice(0, 220)}${d.cols ? ` | colonnes: ${d.cols.slice(0, 40).join(', ')}` : ' | pas de fichier tabulaire'}`);
    return `Pour chaque jeu de données open data ci-dessous, indique s'il contient des lignes de données exploitables
pour Ivry-sur-Seine (commune 94041), pour le Val-de-Marne (département 94) et pour l'Île-de-France (région 11).
Un jeu national ou régional compte s'il descend au niveau voulu (ex. une colonne de code commune pour Ivry,
de département ou de commune pour le 94) ; un jeu sur un autre territoire ne compte pas ; dans le doute, false.
"niveau" = granularité la plus fine des données : commune, departement, region, national, autre.
${lines.join('\n')}
Réponds UNIQUEMENT en JSON : {"items":[{"id":"...","ivry":false,"dep94":false,"idf":false,"niveau":"..."}]}`;
}

let running = false;
/** Analyse les jeux en attente jusqu'à l'heure limite (Date) ou `max` jeux. */
async function analyze({ until, max = Infinity } = {}) {
    if (running) return { skipped: true };
    running = true;
    let done = 0, batches = 0, errors = 0;
    try {
        await ensureTable();
        while (done < max && (!until || Date.now() < until.getTime())) {
            const todo = (await pool.query(`
                SELECT d.id, d.title, d.organization, d.spatial_zones, d.spatial_granularity, d.tags, d.description_short, d.last_modified
                  FROM datagouv.datasets d
                  LEFT JOIN datagouv.coverage c ON c.id = d.id
                 WHERE c.id IS NULL OR c.last_modified IS DISTINCT FROM d.last_modified
                 ORDER BY (d.resources_formats ~* '(csv|xls|ods)') DESC, (c.id IS NULL) DESC, d.views DESC NULLS LAST
                 LIMIT $1`, [BATCH])).rows;
            if (!todo.length) break;
            await poolMap(todo, PROFILE_CONCURRENCY, async (d) => { d.cols = await mainColumns(d.id); });
            let parsed = null, model = null;
            try {
                const r = await ai.complete(prompt(todo), { profile: 'fast', maxTokens: 120 + todo.length * 60 });
                parsed = ai.parseJson(r.text);
                model = r.model;
            } catch (e) {
                errors++;
                console.warn('[DataGouv] couverture : lot non analysé :', e.message);
                if (errors >= 5) throw e; // IA indisponible : on s'arrête, reprise la nuit suivante
            }
            const byId = new Map((parsed?.items || []).map((x) => [String(x.id), x]));
            for (const d of todo) {
                const x = byId.get(d.id);
                // Jeu ignoré par l'IA : on le marque sans couverture pour ne pas le reprendre en boucle (réanalysé s'il change).
                await pool.query(`
                    INSERT INTO datagouv.coverage (id, last_modified, ivry, dep94, idf, niveau, columns_seen, model, analyzed_at)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
                    ON CONFLICT (id) DO UPDATE SET last_modified = EXCLUDED.last_modified, ivry = EXCLUDED.ivry, dep94 = EXCLUDED.dep94,
                      idf = EXCLUDED.idf, niveau = EXCLUDED.niveau, columns_seen = EXCLUDED.columns_seen, model = EXCLUDED.model, analyzed_at = now()`,
                [d.id, d.last_modified, x?.ivry === true, x?.dep94 === true || x?.ivry === true, x?.idf === true || x?.dep94 === true || x?.ivry === true,
                    x ? String(x.niveau || '').slice(0, 20) : null, d.cols ? d.cols.join(', ').slice(0, 4000) : null, x ? model : null]);
            }
            done += todo.length;
            batches++;
        }
        console.log(`[DataGouv] couverture territoriale : ${done} jeu(x) analysé(s) en ${batches} lot(s)`);
        return { analyzed: done, batches };
    } finally {
        running = false;
    }
}

async function status() {
    await ensureTable();
    const r = (await pool.query(`SELECT COUNT(*)::int AS analyzed, COUNT(*) FILTER (WHERE ivry)::int AS ivry, COUNT(*) FILTER (WHERE dep94)::int AS dep94,
                                        COUNT(*) FILTER (WHERE idf)::int AS idf, MAX(analyzed_at) AS last FROM datagouv.coverage`)).rows[0];
    return { ...r, running };
}

module.exports = { ensureTable, analyze, status };
