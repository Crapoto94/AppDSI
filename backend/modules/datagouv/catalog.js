/**
 * Cache local du catalogue data.gouv.fr (jeux de données disponibles et fraîcheur).
 *
 * Source : export CSV quotidien officiel du catalogue (jeu « catalogue-des-donnees-de-data-gouv-fr »,
 * ressource « export-dataset-AAAAMMJJ-… .csv », ~370 Mo, régénéré chaque matin vers 6 h UTC).
 * Le MCP data.gouv n'offre qu'une recherche paginée : on ne peut pas y lister le catalogue.
 * Le fichier est lu en flux (jamais chargé en mémoire) et copié dans datagouv.datasets ;
 * la liste, la fraîcheur et le choix des jeux candidats d'une question se font ensuite
 * en local, sans interroger le MCP.
 */
const axios = require('axios');
const { pool } = require('../../shared/pg_db');
const territory = require('./territory');

const CATALOG_DATASET = 'catalogue-des-donnees-de-data-gouv-fr';
const API = 'https://www.data.gouv.fr/api/1';
const BATCH = 500;

const COLS = ['id', 'title', 'slug', 'url', 'organization', 'organization_id', 'description_short', 'frequency', 'license',
    'temporal_start', 'temporal_end', 'spatial_granularity', 'spatial_zones', 'created_at', 'last_modified', 'tags', 'resources_count',
    'resources_formats', 'quality_score', 'views', 'followers', 'reuses', 'downloads'];

let ready = false;
async function ensureTables() {
    if (ready) return;
    await pool.query('CREATE SCHEMA IF NOT EXISTS datagouv');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS datagouv.datasets (
        id VARCHAR(40) PRIMARY KEY,
        title TEXT NOT NULL,
        slug TEXT,
        url TEXT,
        organization TEXT,
        organization_id VARCHAR(40),
        description_short TEXT,
        frequency VARCHAR(40),
        license VARCHAR(120),
        temporal_start DATE,
        temporal_end DATE,
        spatial_granularity VARCHAR(60),
        spatial_zones TEXT,
        created_at TIMESTAMPTZ,
        last_modified TIMESTAMPTZ,
        tags TEXT,
        resources_count INTEGER,
        resources_formats TEXT,
        quality_score REAL,
        views INTEGER,
        followers INTEGER,
        reuses INTEGER,
        downloads INTEGER,
        search tsvector
      )`);
    await pool.query('ALTER TABLE datagouv.datasets ADD COLUMN IF NOT EXISTS spatial_zones TEXT');
    await pool.query('CREATE INDEX IF NOT EXISTS datagouv_datasets_search ON datagouv.datasets USING GIN (search)');
    await pool.query('CREATE INDEX IF NOT EXISTS datagouv_datasets_modified ON datagouv.datasets (last_modified DESC)');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS datagouv.refreshes (
        id SERIAL PRIMARY KEY,
        started_at TIMESTAMPTZ DEFAULT now(),
        finished_at TIMESTAMPTZ,
        source_url TEXT,
        source_date TIMESTAMPTZ,
        datasets INTEGER,
        status VARCHAR(20) DEFAULT 'running',
        error TEXT
      )`);
    await require('./coverage').ensureTable();
    ready = true;
}

/** Lecteur CSV en flux (séparateur « ; », guillemets doublés), une ligne → tableau de champs. */
function csvRows(stream, onRow) {
    return new Promise((resolve, reject) => {
        let field = '', row = [], inQ = false, quoteSeen = false;
        let pending = Promise.resolve();
        const emitRow = () => {
            row.push(field); field = '';
            const r = row; row = [];
            const p = onRow(r);
            if (p && typeof p.then === 'function') {
                stream.pause();
                pending = pending.then(() => p).then(() => stream.resume(), (e) => { stream.destroy(e); });
            }
        };
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
            for (let i = 0; i < chunk.length; i++) {
                const c = chunk[i];
                if (inQ) {
                    if (c === '"') { inQ = false; quoteSeen = true; } else field += c;
                } else if (c === '"') {
                    if (quoteSeen) field += '"'; // guillemet doublé
                    inQ = true; quoteSeen = false;
                } else {
                    quoteSeen = false;
                    if (c === ';') { row.push(field); field = ''; } else if (c === '\n') emitRow(); else if (c !== '\r') field += c;
                }
            }
        });
        stream.on('end', () => { if (field || row.length) emitRow(); pending.then(resolve, reject); });
        stream.on('error', reject);
    });
}

const dateOrNull = (s) => (/^\d{4}-\d{2}-\d{2}/.test(s || '') ? s : null);
const intOrNull = (s) => { const n = parseInt(s, 10); return Number.isFinite(n) ? n : null; };
const numOrNull = (s) => { const n = parseFloat(s); return Number.isFinite(n) ? n : null; };
const clip = (s, n) => (s && s.length > n ? s.slice(0, n) : s || null);

/** URL de l'export CSV des jeux de données le plus récent. */
async function latestExport() {
    const r = await axios.get(`${API}/datasets/${CATALOG_DATASET}/`, { timeout: 30000 });
    const res = (r.data?.resources || []).filter((x) => /^export-dataset-/i.test(x.title || '') && /csv/i.test(x.format || ''))
        .sort((a, b) => String(b.last_modified).localeCompare(String(a.last_modified)))[0];
    if (!res) throw new Error('Export CSV des jeux de données introuvable dans le catalogue data.gouv.fr');
    return { url: res.latest || res.url, date: res.last_modified, size: res.filesize };
}

let running = null;
/** Recharge tout le catalogue (dans une table de travail, puis bascule atomique). */
async function refresh({ force = false } = {}) {
    if (running) return running;
    running = (async () => {
        await ensureTables();
        const src = await latestExport();
        if (!force) {
            const last = (await pool.query(`SELECT source_date FROM datagouv.refreshes WHERE status = 'ok' ORDER BY id DESC LIMIT 1`)).rows[0];
            if (last && new Date(last.source_date).getTime() >= new Date(src.date).getTime()) return { skipped: true, source_date: src.date };
        }
        const run = (await pool.query('INSERT INTO datagouv.refreshes (source_url, source_date) VALUES ($1, $2) RETURNING id', [src.url, src.date])).rows[0].id;
        const client = await pool.connect();
        let count = 0;
        try {
            await client.query('DROP TABLE IF EXISTS datagouv.datasets_load');
            await client.query('CREATE TABLE datagouv.datasets_load (LIKE datagouv.datasets INCLUDING DEFAULTS)');
            const resp = await axios.get(src.url, { responseType: 'stream', timeout: 30 * 60 * 1000 });
            let header = null, idx = {}, batch = [];
            const flush = async () => {
                if (!batch.length) return;
                const values = [], params = [];
                batch.forEach((b, i) => {
                    values.push(`(${COLS.map((_, j) => `$${i * COLS.length + j + 1}`).join(',')})`);
                    params.push(...b);
                });
                batch = [];
                await client.query(`INSERT INTO datagouv.datasets_load (${COLS.join(',')}) VALUES ${values.join(',')} ON CONFLICT DO NOTHING`, params);
            };
            await csvRows(resp.data, (r) => {
                if (!header) { header = r; header.forEach((h, i) => { idx[h] = i; }); return null; }
                const g = (k) => (idx[k] == null ? '' : (r[idx[k]] || '').trim());
                if (!g('id') || !g('title') || g('archived').toLowerCase() === 'true') return null;
                batch.push([
                    g('id'), clip(g('title'), 1000), g('slug'), g('url'), clip(g('organization') || g('owner'), 300), g('organization_id') || null,
                    clip(g('description_short') || g('description'), 600), g('frequency') || null, clip(g('license'), 120),
                    dateOrNull(g('temporal_coverage.start')), dateOrNull(g('temporal_coverage.end')), clip(g('spatial.granularity'), 60), clip(g('spatial.zones'), 1000),
                    g('created_at') || null, g('last_modified') || null, clip(g('tags'), 1000), intOrNull(g('resources_count')),
                    clip(g('resources_formats'), 300), numOrNull(g('quality_score')), intOrNull(g('metric.views')),
                    intOrNull(g('metric.followers')), intOrNull(g('metric.reuses')), intOrNull(g('metric.resources_downloads')),
                ]);
                count++;
                return batch.length >= BATCH ? flush() : null;
            });
            await flush();
            if (count < 1000) throw new Error(`Export incomplet (${count} jeux lus)`);
            await client.query(`UPDATE datagouv.datasets_load SET search =
                setweight(to_tsvector('french', coalesce(title, '')), 'A') ||
                setweight(to_tsvector('french', coalesce(replace(tags, ',', ' '), '') || ' ' || coalesce(organization, '')), 'B') ||
                setweight(to_tsvector('french', coalesce(description_short, '')), 'C')`);
            await client.query('BEGIN');
            await client.query('LOCK TABLE datagouv.datasets IN ACCESS EXCLUSIVE MODE');
            await client.query('TRUNCATE datagouv.datasets');
            await client.query(`INSERT INTO datagouv.datasets (${COLS.join(',')}, search) SELECT ${COLS.join(',')}, search FROM datagouv.datasets_load`);
            await client.query('COMMIT');
            await client.query('DROP TABLE IF EXISTS datagouv.datasets_load');
            await pool.query(`UPDATE datagouv.refreshes SET finished_at = now(), datasets = $2, status = 'ok' WHERE id = $1`, [run, count]);
            console.log(`[DataGouv] catalogue rafraîchi : ${count} jeux de données (export du ${src.date})`);
            return { datasets: count, source_date: src.date };
        } catch (e) {
            await client.query('ROLLBACK').catch(() => {});
            await pool.query(`UPDATE datagouv.refreshes SET finished_at = now(), datasets = $2, status = 'error', error = $3 WHERE id = $1`, [run, count, e.message]).catch(() => {});
            throw e;
        } finally {
            client.release();
        }
    })();
    try { return await running; } finally { running = null; }
}

async function status() {
    await ensureTables();
    const [last, ok, n] = await Promise.all([
        pool.query('SELECT status, started_at, finished_at, source_date, datasets, error FROM datagouv.refreshes ORDER BY id DESC LIMIT 1'),
        pool.query(`SELECT finished_at, source_date, datasets FROM datagouv.refreshes WHERE status = 'ok' ORDER BY id DESC LIMIT 1`),
        pool.query('SELECT COUNT(*)::int AS n FROM datagouv.datasets'),
    ]);
    const coverage = await require('./coverage').status().catch(() => null);
    return { datasets: n.rows[0].n, last_refresh: ok.rows[0] || null, last_attempt: last.rows[0] || null, refreshing: !!running, coverage };
}

// Fréquence déclarée (vocabulaire data.gouv) → durée attendue entre deux mises à jour, en jours.
const FREQ_DAYS = {
    continuous: 1, hourly: 1, fourTimesADay: 1, threeTimesADay: 1, semidaily: 1, daily: 2, fourTimesAWeek: 3, threeTimesAWeek: 3,
    semiweekly: 4, weekly: 8, biweekly: 16, threeTimesAMonth: 12, semimonthly: 16, monthly: 35, bimonthly: 65, quarterly: 95,
    threeTimesAYear: 125, semiannual: 190, annual: 380, biennial: 750, triennial: 1120, quinquennial: 1850,
};
const FREQ_LABELS = {
    continuous: 'temps réel', hourly: 'toutes les heures', daily: 'quotidienne', weekly: 'hebdomadaire', biweekly: 'bimensuelle',
    monthly: 'mensuelle', bimonthly: 'tous les deux mois', quarterly: 'trimestrielle', semiannual: 'semestrielle', annual: 'annuelle',
    biennial: 'tous les deux ans', triennial: 'tous les trois ans', quinquennial: 'tous les cinq ans', punctual: 'ponctuelle',
    irregular: 'irrégulière', unknown: 'non précisée',
};

/** Fraîcheur d'un jeu : âge de la dernière mise à jour comparé à la fréquence déclarée. */
function freshness(row) {
    const lm = row.last_modified ? new Date(row.last_modified) : null;
    const ageDays = lm ? Math.floor((Date.now() - lm.getTime()) / 86400000) : null;
    const expected = FREQ_DAYS[row.frequency];
    let level;
    if (ageDays == null) level = 'inconnue';
    else if (expected) level = ageDays <= expected ? 'a_jour' : ageDays <= expected * 2 ? 'en_retard' : 'perimee';
    else level = ageDays <= 365 ? 'recente' : ageDays <= 3 * 365 ? 'ancienne' : 'tres_ancienne';
    return { age_days: ageDays, level, frequency_label: FREQ_LABELS[row.frequency] || row.frequency || 'non précisée' };
}

const SELECT = `id, title, url, organization, frequency, last_modified, created_at, resources_count, resources_formats,
                quality_score, views, reuses, temporal_start, temporal_end, spatial_granularity, spatial_zones, description_short, tags`;
const withFreshness = (r) => ({ ...r, freshness: freshness(r) });

/** Recherche plein texte (OU entre les mots, classement par pertinence puis popularité). */
function tsQuery(q) {
    const words = String(q || '').toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]{2,}/gu) || [];
    const stop = new Set(['les', 'des', 'une', 'pour', 'par', 'sur', 'dans', 'avec', 'est', 'sont', 'quel', 'quels', 'quelle', 'quelles',
        'combien', 'donne', 'moi', 'liste', 'nombre', 'données', 'donnees', 'jeu', 'jeux', 'the', 'and', 'qui', 'que', 'aux', 'du', 'de',
        'la', 'le', 'en', 'et', 'au', 'un', 'ou', 'montre', 'affiche', 'graphique', 'tableau', 'histogramme', 'courbe', 'camembert']);
    return [...new Set(words.filter((w) => !stop.has(w)))].slice(0, 12);
}

async function search(q, { limit = 30, offset = 0, freshOnly = false, sort = 'relevance', territory: terr = null } = {}) {
    await ensureTables();
    const words = tsQuery(q);
    const params = [];
    let where = 'TRUE', rank = '0';
    if (words.length) {
        params.push(words.join(' | '));
        where = `search @@ to_tsquery('french', $1)`;
        rank = `ts_rank_cd(search, to_tsquery('french', $1)) * (1 + ln(1 + coalesce(views, 0)) / 10 + coalesce(quality_score, 0))`;
    }
    if (freshOnly) where += ` AND last_modified > now() - interval '1 year'`;
    const tw = territory.catalogWhere(terr, params.length + 1);
    if (tw) { where += ` AND ${tw.sql}`; params.push(...tw.params); }
    const order = sort === 'recent' ? 'last_modified DESC NULLS LAST' : sort === 'popular' ? 'views DESC NULLS LAST'
        : words.length ? `${rank} DESC` : 'views DESC NULLS LAST';
    params.push(Math.min(Math.max(+limit || 30, 1), 200), Math.max(+offset || 0, 0));
    const [rows, total] = await Promise.all([
        pool.query(`SELECT ${SELECT} FROM datagouv.datasets WHERE ${where} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params),
        pool.query(`SELECT COUNT(*)::int AS n FROM datagouv.datasets WHERE ${where}`, params.slice(0, params.length - 2)),
    ]);
    return { total: total.rows[0].n, items: rows.rows.map(withFreshness) };
}

async function get(id) {
    await ensureTables();
    const r = (await pool.query(`SELECT ${SELECT} FROM datagouv.datasets WHERE id = $1`, [id])).rows[0];
    return r ? withFreshness(r) : null;
}

module.exports = { ensureTables, refresh, status, search, get, freshness, FREQ_LABELS, csvRows };
