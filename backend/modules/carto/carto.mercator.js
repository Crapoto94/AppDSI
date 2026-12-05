/**
 * Import intégral de Mercator (MariaDB, connexion « MAIN » de /admin → Liaison MariaDB)
 * vers le schéma carto. Objectif : se passer de Mercator.
 *
 * - Toutes les lignes des tables cartographiques sont reprises, y compris les objets
 *   supprimés (soft-delete Laravel) qui deviennent « archivés ».
 * - Chaque colonne est conservée : les champs connus vont dans attrs, la ligne brute
 *   complète dans mercator_raw (rien n'est perdu, même ce qui n'est pas affiché).
 * - Clés étrangères et tables de liaison → carto.links ; application_flows → liens « flux ».
 * - application_events → journal de la fiche.
 * - Réimport possible : met à jour les objets jamais modifiés dans le Hub (local_edit = false),
 *   n'écrase jamais une saisie faite dans le Hub, ajoute les nouveaux liens.
 */
const mariadb = require('mariadb');
const { pool } = require('../../shared/database');
const { getSqlite } = require('../../shared/database');
const { TYPES } = require('./carto.types');

/** Colonnes Mercator jamais recopiées dans attrs (techniques ou converties en liens). */
const META_COLS = new Set(['id', 'name', 'created_at', 'updated_at', 'deleted_at', 'icon_id']);

/** Clés étrangères portées par les tables d'objets → relation. Ordre = priorité (la 1re non nulle gagne si `first`). */
const FK_LINKS = {
    applications: [
        { cols: ['application_block_id'], kind: 'bloc', table: 'application_blocks' },
        { cols: ['entity_resp_id'], kind: 'entite_resp', table: 'entities' },
    ],
    databases: [{ cols: ['entity_resp_id'], kind: 'entite_resp', table: 'entities' }],
    entities: [{ cols: ['parent_entity_id'], kind: 'parent', table: 'entities' }],
    logical_servers: [{ cols: ['domain_id'], kind: 'domaine', table: 'domains' }],
    peripherals: [
        { first: [['bay_id', 'bays'], ['building_id', 'buildings'], ['site_id', 'sites']], kind: 'localise' },
        { cols: ['domain_id'], kind: 'domaine', table: 'domains' },
    ],
    physical_servers: [{ first: [['bay_id', 'bays'], ['building_id', 'buildings'], ['site_id', 'sites']], kind: 'localise' }],
    storage_devices: [{ first: [['bay_id', 'bays'], ['building_id', 'buildings'], ['site_id', 'sites']], kind: 'localise' }],
    physical_routers: [{ first: [['bay_id', 'bays'], ['building_id', 'buildings'], ['site_id', 'sites']], kind: 'localise' }],
    physical_security_devices: [{ first: [['bay_id', 'bays'], ['building_id', 'buildings'], ['site_id', 'sites']], kind: 'localise' }],
    bays: [{ first: [['building_id', 'buildings'], ['site_id', 'sites']], kind: 'localise' }],
    buildings: [
        { cols: ['site_id'], kind: 'localise', table: 'sites' },
        { cols: ['building_id'], kind: 'parent', table: 'buildings' },
    ],
    subnetworks: [
        { cols: ['vlan_id'], kind: 'vlan', table: 'vlans' },
        { cols: ['subnetwork_id'], kind: 'parent', table: 'subnetworks' },
    ],
};
const FK_COLS = new Set(['application_block_id', 'entity_resp_id', 'parent_entity_id', 'domain_id', 'bay_id', 'building_id', 'site_id',
    'vlan_id', 'subnetwork_id', 'zone_admin_id', 'physical_switch_id', 'provider_id', 'connected_subnets_id', 'gateway_id', 'network_id']);

/** Tables de liaison Mercator → relation (colonne source, table source, colonne cible, table cible). */
const PIVOTS = [
    { table: 'application_application_service', kind: 'expose', s: ['application_id', 'applications'], t: ['application_service_id', 'application_services'] },
    { table: 'application_module_application_service', kind: 'compose', s: ['application_service_id', 'application_services'], t: ['application_module_id', 'application_modules'] },
    { table: 'application_database', kind: 'utilise_bdd', s: ['application_id', 'applications'], t: ['database_id', 'databases'] },
    { table: 'application_entity', kind: 'utilise_par', s: ['application_id', 'applications'], t: ['entity_id', 'entities'] },
    { table: 'database_entity', kind: 'utilise_par', s: ['database_id', 'databases'], t: ['entity_id', 'entities'] },
    { table: 'application_module_entity', kind: 'utilise_par', s: ['application_module_id', 'application_modules'], t: ['entity_id', 'entities'] },
    { table: 'application_logical_server', kind: 'heberge_sur', s: ['application_id', 'applications'], t: ['logical_server_id', 'logical_servers'] },
    { table: 'application_physical_server', kind: 'heberge_sur', s: ['application_id', 'applications'], t: ['physical_server_id', 'physical_servers'] },
    { table: 'database_logical_server', kind: 'heberge_sur', s: ['database_id', 'databases'], t: ['logical_server_id', 'logical_servers'] },
    { table: 'logical_server_physical_server', kind: 'virtualise', s: ['logical_server_id', 'logical_servers'], t: ['physical_server_id', 'physical_servers'] },
    { table: 'application_certificate', kind: 'certificat', s: ['application_id', 'applications'], t: ['certificate_id', 'certificates'] },
    { table: 'certificate_logical_server', kind: 'certificat', s: ['logical_server_id', 'logical_servers'], t: ['certificate_id', 'certificates'] },
    { table: 'cluster_logical_server', kind: 'membre_de', s: ['logical_server_id', 'logical_servers'], t: ['cluster_id', 'clusters'] },
    { table: 'cluster_physical_server', kind: 'membre_de', s: ['physical_server_id', 'physical_servers'], t: ['cluster_id', 'clusters'] },
    { table: 'domaine_ad_forest_ad', kind: 'zone_admin', s: ['domaine_ad_id', 'domains'], t: ['forest_ad_id', 'forest_ads'] },
];

const FLOW_ENDS = [['application', 'applications'], ['service', 'application_services'], ['module', 'application_modules'], ['database', 'databases']];

/** Tables Mercator non reprises, et pourquoi (affiché dans le rapport d'import). */
const IGNORED = {
    audit_logs: 'journal technique de Mercator (remplacé par le journal du Hub)',
    cpe_vendors: 'dictionnaire CPE/CVE public (référentiel NIST, non spécifique à la Ville)',
    cpe_products: 'dictionnaire CPE/CVE public', cpe_versions: 'dictionnaire CPE/CVE public',
    users: 'comptes Mercator (les droits sont ceux du Hub)', roles: 'droits Mercator', role_user: 'droits Mercator',
    permissions: 'droits Mercator', permission_role: 'droits Mercator', migrations: 'technique Laravel',
    parameters: 'paramétrage de l\'outil Mercator', saved_queries: 'requêtes enregistrées de Mercator',
    documents: 'métadonnées de fichiers stockés dans Mercator (fichiers non accessibles en base)',
};

const toBool = (v) => v === 1 || v === true || v === '1';

function cleanValue(v) {
    if (v === null || v === undefined || v === '') return undefined;
    if (typeof v === 'bigint') return Number(v);
    if (Buffer.isBuffer(v)) return undefined;
    return v;
}

async function getMercatorSettings() {
    const db = getSqlite();
    if (!db) throw new Error('Base locale (SQLite) indisponible');
    const s = await db.get('SELECT * FROM mariadb_settings WHERE type = ?', ['MAIN']);
    if (!s || !s.is_enabled) throw new Error('Connexion MariaDB « MAIN » (Mercator) absente ou désactivée dans /admin → Liaison MariaDB');
    return s;
}

async function importMercator(username) {
    const s = await getMercatorSettings();
    const conn = await mariadb.createConnection({
        host: s.host, port: s.port, user: s.user, password: s.password, database: s.database,
        connectTimeout: 10000, dateStrings: true, bigIntAsNumber: true,
    });
    const stats = { objets: {}, liens: {}, flux: 0, journal: 0, inchanges_locaux: 0, archives: 0, ignorees: IGNORED, erreurs: [] };
    const idMap = {}; // `${table}:${mercatorId}` → carto id
    const client = await pool.connect();
    try {
        const tableExists = async (t) => (await conn.query('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [t]))[0].n > 0;

        await client.query('BEGIN');
        // 1) Objets
        for (const type of TYPES) {
            if (!type.mercator || !(await tableExists(type.mercator))) continue;
            const rows = await conn.query('SELECT * FROM `' + type.mercator + '`');
            const fieldKinds = Object.fromEntries(type.fields.map((x) => [x.key, x.kind]));
            let n = 0;
            for (const row of rows) {
                const attrs = {};
                for (const [col, raw] of Object.entries(row)) {
                    if (META_COLS.has(col) || FK_COLS.has(col)) continue;
                    let v = cleanValue(raw);
                    if (v === undefined) continue;
                    if (fieldKinds[col] === 'bool') v = toBool(v);
                    if (fieldKinds[col] === 'level' && Number(v) === 0) continue; // 0 = non évalué
                    if (fieldKinds[col] === 'minutes' && Number(v) === 0) continue;
                    if (fieldKinds[col] === 'date' && typeof v === 'string') v = v.slice(0, 10);
                    attrs[col] = v;
                }
                if (type.key === 'application' && row.deleted_at) attrs.lifecycle = 'Décommissionnée';
                const archived = !!row.deleted_at;
                if (archived) stats.archives++;
                const name = String(row.name || row.address || `${type.label} #${row.id}`).trim();
                const raw = JSON.parse(JSON.stringify(row));
                const r = await client.query(
                    `INSERT INTO carto.objects (type, name, attrs, archived, mercator_table, mercator_id, mercator_raw, created_at, created_by, updated_at, updated_by)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::timestamptz, now()), 'mercator', COALESCE($9::timestamptz, now()), 'mercator')
                     ON CONFLICT (mercator_table, mercator_id) DO UPDATE SET
                        mercator_raw = EXCLUDED.mercator_raw,
                        name       = CASE WHEN carto.objects.local_edit THEN carto.objects.name ELSE EXCLUDED.name END,
                        attrs      = CASE WHEN carto.objects.local_edit THEN carto.objects.attrs ELSE EXCLUDED.attrs END,
                        archived   = CASE WHEN carto.objects.local_edit THEN carto.objects.archived ELSE EXCLUDED.archived END
                     RETURNING id, local_edit`,
                    [type.key, name, attrs, archived, type.mercator, row.id, raw, row.created_at || null, row.updated_at || null]
                );
                if (r.rows[0].local_edit) stats.inchanges_locaux++;
                idMap[`${type.mercator}:${row.id}`] = r.rows[0].id;
                n++;
            }
            stats.objets[type.key] = n;
        }

        const addLink = async (kind, src, tgt, ref, attrs = {}) => {
            if (!src || !tgt) return false;
            const r = await client.query(
                `INSERT INTO carto.links (kind, source_id, target_id, attrs, mercator_ref, created_by, updated_by)
                 VALUES ($1, $2, $3, $4, $5, 'mercator', 'mercator') ON CONFLICT (mercator_ref) DO NOTHING RETURNING id`,
                [kind, src, tgt, attrs, ref]
            );
            if (r.rowCount) stats.liens[kind] = (stats.liens[kind] || 0) + 1;
            return r.rowCount > 0;
        };

        // 2) Clés étrangères
        for (const [table, defs] of Object.entries(FK_LINKS)) {
            if (!(await tableExists(table))) continue;
            const rows = await conn.query('SELECT * FROM `' + table + '`');
            for (const row of rows) {
                const src = idMap[`${table}:${row.id}`];
                for (const d of defs) {
                    if (d.first) {
                        const hit = d.first.find(([col]) => row[col]);
                        if (hit) await addLink(d.kind, src, idMap[`${hit[1]}:${row[hit[0]]}`], `${table}.${d.kind}:${row.id}`);
                    } else if (row[d.cols[0]]) {
                        await addLink(d.kind, src, idMap[`${d.table}:${row[d.cols[0]]}`], `${table}.${d.cols[0]}:${row.id}`);
                    }
                }
            }
        }

        // 3) Tables de liaison
        for (const p of PIVOTS) {
            if (!(await tableExists(p.table))) continue;
            try {
                const rows = await conn.query('SELECT * FROM `' + p.table + '`');
                for (const row of rows) {
                    await addLink(p.kind, idMap[`${p.s[1]}:${row[p.s[0]]}`], idMap[`${p.t[1]}:${row[p.t[0]]}`], `${p.table}:${row[p.s[0]]}:${row[p.t[0]]}`);
                }
            } catch (e) { stats.erreurs.push(`${p.table} : ${e.message}`); }
        }

        // 4) Flux applicatifs
        if (await tableExists('application_flows')) {
            const rows = await conn.query('SELECT * FROM application_flows WHERE deleted_at IS NULL');
            for (const row of rows) {
                const end = (dir) => {
                    for (const [prefix, table] of FLOW_ENDS) {
                        const v = row[`${prefix}_${dir}_id`];
                        if (v) return idMap[`${table}:${v}`];
                    }
                    return null;
                };
                const attrs = {};
                for (const k of ['name', 'description', 'nature', 'attributes', 'ext_refs']) { const v = cleanValue(row[k]); if (v !== undefined) attrs[k] = v; }
                attrs.crypted = toBool(row.crypted);
                attrs.bidirectional = toBool(row.bidirectional);
                if (await addLink('flux', end('source'), end('dest'), `application_flows:${row.id}`, attrs)) stats.flux++;
            }
        }

        // 5) Événements d'application → journal
        if (await tableExists('application_events')) {
            const users = Object.fromEntries((await conn.query('SELECT id, name FROM users')).map((u) => [u.id, u.name]));
            const rows = await conn.query('SELECT * FROM application_events');
            for (const ev of rows) {
                const oid = idMap[`applications:${ev.application_id}`];
                if (!oid) continue;
                const ex = await client.query(`SELECT 1 FROM carto.journal WHERE object_id = $1 AND action = 'note' AND diff->>'mercator_event' = $2`, [oid, String(ev.id)]);
                if (ex.rowCount) continue;
                await client.query(
                    `INSERT INTO carto.journal (object_id, action, message, diff, username, at) VALUES ($1, 'note', $2, $3, $4, COALESCE($5::timestamptz, now()))`,
                    [oid, ev.message, { mercator_event: String(ev.id) }, `${users[ev.user_id] || 'Mercator'} (Mercator)`, ev.created_at || null]
                );
                stats.journal++;
            }
        }

        // 6) Rattachement MagApp (magapp.apps.mercator_id)
        const m = await client.query(
            `UPDATE carto.objects o SET magapp_app_id = a.id FROM magapp.apps a
             WHERE o.mercator_table = 'applications' AND a.mercator_id = o.mercator_id AND (o.magapp_app_id IS DISTINCT FROM a.id)`
        );
        stats.rattachements_magapp = m.rowCount;

        await client.query(`INSERT INTO carto.imports (source, username, stats) VALUES ('mercator', $1, $2)`, [username, stats]);
        await client.query(`INSERT INTO carto.journal (action, message, username) VALUES ('import', $1, $2)`,
            [`Import Mercator : ${Object.values(stats.objets).reduce((a, b) => a + b, 0)} objets, ${Object.values(stats.liens).reduce((a, b) => a + b, 0)} nouveaux liens`, username]);
        await client.query('COMMIT');
        return stats;
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
        await conn.end().catch(() => {});
    }
}

module.exports = { importMercator, IGNORED };
