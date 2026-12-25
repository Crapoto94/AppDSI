const { Pool } = require('pg');

/**
 * (Ré)applique les droits du rôle lecture seule utilisé par le module dataquery.
 * Ne fait rien si le rôle n'existe pas (il est créé à la main par
 * modules/dataquery/sql/setup_global.sql, avec son mot de passe).
 * Appelée à chaque démarrage : les nouvelles tables sont donc couvertes, avec
 * le même filtrage des données sensibles.
 *  - tables dont le NOM évoque des secrets/paramètres → aucun accès ;
 *  - colonnes dont le NOM évoque un secret → non accordées (droits par colonne) ;
 *  - aucun droit d'écriture, jamais.
 */
const GLPI_TICKETS_MIGRATION_ENABLED = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.GLPI_TICKETS_MIGRATION || '0').trim().toLowerCase()
);
const DATAQUERY_ROLE = process.env.DATAQUERY_PG_USER || 'dq_readonly';
const DATAQUERY_DENY_TABLES = '(api_keys|kiosk_tokens|otp|settings|config|credential|secret|oauth|dataquery_)';
const DATAQUERY_DENY_COLUMNS = '(passw|pwd|secret|token|api_?key|apikey|hash|otp|private_?key|credential|pin_code|refresh|cookie|salt)';
async function applyDataqueryGrants(client) {
  const { rows } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [DATAQUERY_ROLE]);
  if (rows.length === 0) return;
  await client.query(`
    DO $dq$
    DECLARE
      r record; cols text; role_name text := ${client.escapeLiteral(DATAQUERY_ROLE)};
      deny_tbl text := ${client.escapeLiteral(DATAQUERY_DENY_TABLES)};
      deny_col text := ${client.escapeLiteral(DATAQUERY_DENY_COLUMNS)};
    BEGIN
      FOR r IN SELECT nspname FROM pg_namespace
               WHERE nspname NOT IN ('pg_catalog','information_schema','pg_toast') AND nspname NOT LIKE 'pg\\_%' LOOP
        EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', r.nspname, role_name);
        EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I', r.nspname, role_name);
        EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM %I', r.nspname, role_name);
        EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA %I FROM %I', r.nspname, role_name);
      END LOOP;
      FOR r IN SELECT c.oid, n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE c.relkind IN ('r','p','v','m','f')
                 AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast') AND n.nspname NOT LIKE 'pg\\_%' LOOP
        CONTINUE WHEN r.relname ~* deny_tbl;
        CONTINUE WHEN r.nspname = 'journal'; -- contient le texte des requêtes
        CONTINUE WHEN r.nspname = 'hub_securisation'; -- plan de sécurisation : accès réservé au module
        IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = r.oid AND attnum > 0 AND NOT attisdropped AND attname ~* deny_col) THEN
          SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO cols
            FROM pg_attribute WHERE attrelid = r.oid AND attnum > 0 AND NOT attisdropped AND attname !~* deny_col;
          IF cols IS NOT NULL THEN
            EXECUTE format('GRANT SELECT (%s) ON %I.%I TO %I', cols, r.nspname, r.relname, role_name);
          END IF;
        ELSE
          EXECUTE format('GRANT SELECT ON %I.%I TO %I', r.nspname, r.relname, role_name);
        END IF;
      END LOOP;
    END
    $dq$;
  `);
  console.log(`[PG DB] Droits lecture seule appliqués au rôle ${DATAQUERY_ROLE}`);
}

const pool = new Pool({
  user: process.env.POSTGRES_USER || 'postgres',
  host: process.env.POSTGRES_HOST || '10.103.130.106',
  database: process.env.POSTGRES_DB || 'ivry_admin',
  password: process.env.POSTGRES_PASSWORD || 'ivrypassword',
  port: process.env.POSTGRES_PORT || 5432,
  timezone: 'UTC',
  // Identifie le serveur ou le script dans le journal SQL (journal.evenements).
  application_name: process.env.PG_APP_NAME
    || `dsihub ${require('os').hostname()} ${require('path').basename(process.argv[1] || 'node')}`.slice(0, 63)
});

// Ensure all connections use UTC timezone
pool.on('connect', (client) => {
  client.query("SET timezone = 'UTC';");
});

function convertSqliteToPostgres(sql) {
    let newSql = sql.replace(/magapp_categories/gi, 'magapp.categories')
                    .replace(/magapp_apps/gi, 'magapp.apps')
                    .replace(/magapp_favorites/gi, 'magapp.favorites')
                    .replace(/magapp_clicks/gi, 'magapp.clicks')
                    .replace(/magapp_subscriptions/gi, 'magapp.subscriptions')
                    .replace(/magapp_settings/gi, 'magapp.settings')
                    .replace(/(?<!hub_contrats\.)\bcontrats\b(?!\s*\.)/gi, 'hub_contrats.contrats')
                    .replace(/(?<!hub_contrats\.)\bcontrat_documents\b/gi, 'hub_contrats.contrat_documents')
                    .replace(/(?<!hub\.)\bcertificates\b/gi, 'hub.certificates')
                    .replace(/(?<!\.)\busers\b/gi, 'hub.users')
                    .replace(/(?<!hub_rencontres\.)\brencontres_budgetaires\b/gi, 'hub_rencontres.rencontres_budgetaires')
                    .replace(/(?<!hub_rencontres\.)\brencontres_participants\b/gi, 'hub_rencontres.rencontres_participants')
                    .replace(/(?<!hub_rencontres\.)\brencontres_suivi\b/gi, 'hub_rencontres.rencontres_suivi')
                    .replace(/(?<!hub_rencontres\.)\brencontres_reunions\b/gi, 'hub_rencontres.rencontres_reunions')
                    .replace(/(?<!hub_rencontres\.)\breunion_participants\b/gi, 'hub_rencontres.reunion_participants')
                    .replace(/(?<!hub_rencontres\.)\breunion_attachments\b/gi, 'hub_rencontres.reunion_attachments')
                    .replace(/(?<!hub_rencontres\.)\bdirection_emails\b/gi, 'hub_rencontres.direction_emails')
                    .replace(/(?<!projets\.)\bprojets\b(?!\s*\.)/gi, 'projets.projets')
                    .replace(/(?<!projets\.)\bprojet_services\b/gi, 'projets.projet_services')
                    .replace(/(?<!projets\.)\bprojet_roles\b/gi, 'projets.projet_roles')
                    .replace(/(?<!projets\.)\bprojet_visibilite\b/gi, 'projets.projet_visibilite')
                    .replace(/(?<!projets\.)\bprojet_transitions\b/gi, 'projets.projet_transitions')
                    .replace(/(?<!projets\.)\bprojet_documents\b/gi, 'projets.projet_documents')
                    .replace(/(?<!projets\.)\bprojet_versions_document\b/gi, 'projets.projet_versions_document')
                    .replace(/(?<!projets\.)\bprojet_scores\b/gi, 'projets.projet_scores')
                    .replace(/(?<!projets\.)\bprojet_scoring_config\b/gi, 'projets.projet_scoring_config')
                    .replace(/(?<!projets\.)\bprojet_reunions\b/gi, 'projets.projet_reunions')
                    .replace(/(?<!projets\.)\bprojet_journal\b/gi, 'projets.projet_journal')
                    .replace(/(?<!projets\.)\bprojet_indicateurs\b/gi, 'projets.projet_indicateurs')
                    .replace(/(?<!projets\.)\bprojet_notifications\b/gi, 'projets.projet_notifications')
                    .replace(/(?<!projets\.)\bprojet_types_documentaires\b/gi, 'projets.projet_types_documentaires')
                    .replace(/(?<!projets\.)\bprojet_taches\b/gi, 'projets.projet_taches')
                    .replace(/(?<!projets\.)\bprojet_jalons\b/gi, 'projets.projet_jalons')
                    .replace(/(?<!projets\.)\bprojet_groupes_taches\b/gi, 'projets.projet_groupes_taches')
                    .replace(/(?<!projets\.)\bprojet_favoris\b/gi, 'projets.projet_favoris')
                    .replace(/(?<!projets\.)\bprojet_dependances\b/gi, 'projets.projet_dependances')
                    .replace(/(?<!projets\.)\bprojet_attendus\b/gi, 'projets.projet_attendus')
                    .replace(/(?<!projets\.)\bprojet_cloture\b/gi, 'projets.projet_cloture')
                    .replace(/(?<!transcript\.)\btranscript_meetings\b/gi, 'transcript.meetings')
                    .replace(/(?<!transcript\.)\btranscript_cues\b/gi, 'transcript.cues')
                    .replace(/(?<!transcript\.)\btranscript_tasks\b/gi, 'transcript.tasks')
                    .replace(/(?<!transcript\.)\btranscript_meeting_attachments\b/gi, 'transcript.meeting_attachments')
                    .replace(/(?<!projets\.)\bprojet_comites\b/gi, 'projets.projet_comites')
                    .replace(/(?<!projets\.)\bprojet_comites_membres\b/gi, 'projets.projet_comites_membres')
                    .replace(/(?<!projets\.)\bprojet_etapes\b/gi, 'projets.projet_etapes')
                    .replace(/(?<!projets\.)\bprojet_applications\b/gi, 'projets.projet_applications')
                    .replace(/(?<!projets\.)\bprojet_taches_standalone\b/gi, 'projets.projet_taches_standalone')
                    .replace(/(?<!hub\.)\bemail_automations\b/gi, 'hub.email_automations')
                    .replace(/(?<!hub\.)\bemail_automation_recipients\b/gi, 'hub.email_automation_recipients')
                    .replace(/(?<!hub\.)\bemail_automation_logs\b/gi, 'hub.email_automation_logs')
                    .replace(/(?<!hub_calendrier\.)\bo365_calendars\b/gi, 'hub_calendrier.o365_calendars')
                    .replace(/(?<!hub_calendrier\.)\bo365_events\b/gi, 'hub_calendrier.o365_events')
                    .replace(/(?<!hub\.)\bbacklog\b/gi, 'hub.backlog')
                    .replace(/(?<!hub_copieurs\.)\bcopieurs\b(?!\s*\.)/gi, 'hub_copieurs.copieurs')
                    .replace(/(?<!hub_copieurs\.)\bcopieur_visites\b/gi, 'hub_copieurs.copieur_visites')
                    .replace(/(?<!hub_consommables\.)\bconsumable_types\b/gi, 'hub_consommables.consumable_types')
                    .replace(/(?<!hub_consommables\.)\bconsumable_catalog\b/gi, 'hub_consommables.consumable_catalog')
                    .replace(/(?<!hub_consommables\.)\bconsumable_requests\b/gi, 'hub_consommables.consumable_requests')
                    .replace(/(?<!hub_consommables\.)\brequest_articles\b/gi, 'hub_consommables.request_articles');

    newSql = newSql.replace(/transcript_meetings/gi, 'transcript.meetings')
                    .replace(/transcript_cues/gi, 'transcript.cues')
                    .replace(/transcript_tasks/gi, 'transcript.tasks')
                    .replace(/transcript_meeting_attachments/gi, 'transcript.meeting_attachments')
                    .replace(/transcript_settings/gi, 'transcript.settings');

    newSql = newSql.replace(/INSERT OR IGNORE INTO/gi, 'INSERT INTO');
    newSql = newSql.replace(/INSERT OR REPLACE INTO/gi, 'INSERT INTO');
    
    if (newSql.toUpperCase().includes('INSERT INTO MAGAPP.FAVORITES') && sql.toUpperCase().includes('IGNORE')) {
        newSql += ' ON CONFLICT (username, app_id) DO NOTHING';
    } else if (newSql.toUpperCase().includes('INSERT INTO MAGAPP.SUBSCRIPTIONS') && sql.toUpperCase().includes('IGNORE')) {
        newSql += ' ON CONFLICT (email, app_id) DO NOTHING';
    }

    let paramIndex = 1;
    newSql = newSql.replace(/\?/g, () => `$${paramIndex++}`);
    return newSql;
}

function escapePgValue(val) {
    if (val === null || val === undefined) return 'NULL';
    if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
    if (typeof val === 'number') return String(val);
    if (Array.isArray(val)) {
        // ARRAY[] seul (sans elements) est un litteral invalide pour Postgres
        // ("cannot determine type of empty array") : il faut le caster. Un cast
        // fixe (ex. ARRAY[]::text[]) casserait toute colonne d'un autre type de
        // tableau (ex. integer[]) avec "column is of type integer[] but
        // expression is of type text[]". La chaine '{}' est en revanche un
        // litteral "de type inconnu" que Postgres convertit implicitement selon
        // le type de la colonne cible (assignment cast) : ca marche pour
        // n'importe quel type de tableau.
        if (val.length === 0) return `'{}'`;
        return `ARRAY[${val.map(v => escapePgValue(v)).join(', ')}]`;
    }
    if (val instanceof Date) {
        const pad = n => String(n).padStart(2, '0');
        return `'${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())} ${pad(val.getHours())}:${pad(val.getMinutes())}:${pad(val.getSeconds())}'`;
    }
    const s = String(val).replace(/'/g, "''");
    return `'${s}'`;
}

function inlineParams(sql, params) {
    if (!params || params.length === 0) return sql;
    return sql.replace(/\$(\d+)/g, (match, num) => {
        const i = parseInt(num, 10);
        if (i >= 1 && i <= params.length) return escapePgValue(params[i - 1]);
        return match;
    });
}

const pgDb = {
    all: async (sql, params = []) => {
        let query = convertSqliteToPostgres(sql);
        query = inlineParams(query, params);
        const res = await pool.query(query);
        return res.rows;
    },
    get: async (sql, params = []) => {
        let query = convertSqliteToPostgres(sql);
        query = inlineParams(query, params);
        const res = await pool.query(query);
        return res.rows[0];
    },
    run: async (sql, params = []) => {
        let query = convertSqliteToPostgres(sql);
        if (query.toUpperCase().includes('INSERT') && !query.toUpperCase().includes('INTO HUB.USERS') && !query.toUpperCase().includes('INTO HUB.MODULE_SETTINGS') && !query.toUpperCase().includes('INTO HUB_DOCS.MODULE_STORAGE_CONFIG') && !query.toUpperCase().includes('INTO GLPI.') && !query.toUpperCase().includes('INTO HUB_TICKETS.TICKETS') && !query.toUpperCase().includes('INTO HUB_TICKETS.TECHNICIAN_PROFILES') && !query.toUpperCase().includes('INTO HUB_TICKETS.MODULE_CONFIG')) {
            query += ' RETURNING id';
        }
        query = inlineParams(query, params);
        const res = await pool.query(query);
        return {
            lastID: res.rows.length > 0 ? res.rows[0].id : null,
            changes: res.rowCount
        };
    }
};

async function setupPgDbFull() {
  let client;
  try {
    client = await pool.connect();
    // Set timezone to UTC for all connections
    await client.query("SET timezone = 'UTC';");
    await client.query('CREATE SCHEMA IF NOT EXISTS magapp;');
    await client.query('CREATE SCHEMA IF NOT EXISTS hub;');
    await client.query('CREATE SCHEMA IF NOT EXISTS glpi;');
    await client.query('CREATE SCHEMA IF NOT EXISTS oracle;');
    await client.query('CREATE SCHEMA IF NOT EXISTS transcript;');
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_contrats;');
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_tickets;');

    // ─── hub — Table utilisateurs (référencée par plusieurs FKs) ─
    // Initialisation non destructive: hub.users est referencee par plusieurs tables metier.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) UNIQUE,
        password VARCHAR(255),
        role VARCHAR(50) DEFAULT 'user',
        displayName VARCHAR(255),
        email VARCHAR(255),
        service_code VARCHAR(100),
        service_complement VARCHAR(255),
        last_activity VARCHAR(100),
        is_approved INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // ─── Ensure unaccent extension for accent-insensitive search ──
    try { await client.query('CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public'); } catch (e) { console.log('[SETUP] unaccent extension not available, accent-insensitive search disabled'); }

    // ─── hub_tickets — Tables core (copies de glpi) ──────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.tickets (
        glpi_id INTEGER PRIMARY KEY,
        title TEXT,
        content TEXT,
        status INTEGER DEFAULT 1,
        priority INTEGER DEFAULT 3,
        urgency INTEGER DEFAULT 3,
        impact INTEGER DEFAULT 3,
        category TEXT,
        type TEXT,
        date_creation TIMESTAMP,
        date_mod TIMESTAMP,
        date_closed TIMESTAMP,
        date_solved TIMESTAMP,
        location TEXT,
        solution TEXT,
        source TEXT DEFAULT 'hub',
        entity TEXT,
        requester_name TEXT,
        email_alt TEXT,
        requester_email_22 TEXT,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Ensure glpi_id has a UNIQUE constraint (FK requirement for ticket_assignments),
    // mais de façon IDEMPOTENTE : l'ancien `ADD UNIQUE (glpi_id)` recréait un index à chaque
    // démarrage (→ des centaines de doublons tickets_glpi_id_keyN, INSERT très lents).
    try {
        // 1. Auto-réparation : les centaines de doublons sur glpi_id sont des CONTRAINTES
        //    UNIQUE nommées tickets_glpi_id_keyN (chacune avec son index). On en garde une
        //    seule et on supprime les contraintes redondantes numérotées.
        const dupCons = await client.query(`
            SELECT conname FROM pg_constraint
            WHERE conrelid = 'hub_tickets.tickets'::regclass AND contype = 'u'
              AND conname ~ '^tickets_glpi_id_key[0-9]+$'
        `);
        for (const r of dupCons.rows) {
            await client.query(`ALTER TABLE hub_tickets.tickets DROP CONSTRAINT IF EXISTS "${r.conname}"`);
        }
        // Index uniques redondants éventuels non rattachés à une contrainte
        const dupIdx = await client.query(`
            SELECT indexname FROM pg_indexes
            WHERE schemaname = 'hub_tickets' AND tablename = 'tickets'
              AND indexname ~ '^tickets_glpi_id_key[0-9]+$'
        `);
        for (const r of dupIdx.rows) {
            await client.query(`DROP INDEX IF EXISTS hub_tickets."${r.indexname}"`);
        }
        // 2. Garantir qu'il reste exactement une unicité sur glpi_id.
        const hasUnique = await client.query(`
            SELECT 1 FROM pg_constraint
            WHERE conrelid = 'hub_tickets.tickets'::regclass AND contype IN ('u','p')
              AND conkey = (
                SELECT array_agg(attnum) FROM pg_attribute
                WHERE attrelid = 'hub_tickets.tickets'::regclass AND attname = 'glpi_id'
              )
            LIMIT 1
        `);
        if (hasUnique.rowCount === 0) {
            await client.query('ALTER TABLE hub_tickets.tickets ADD UNIQUE (glpi_id)');
        }
    } catch (e) { console.error('[MIGRATIONS] glpi_id unique repair:', e.message); }
    // Index fonctionnels pour les requêtes courantes (KPI, filtres, stats)
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_status ON hub_tickets.tickets(status)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_category_id ON hub_tickets.tickets(category_id)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_date_creation ON hub_tickets.tickets(date_creation)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_source ON hub_tickets.tickets(source)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_requester_email ON hub_tickets.tickets(requester_email_22)'); } catch (e) {}
    // Create sequence for atomic ID generation
    try { await client.query('CREATE SEQUENCE IF NOT EXISTS hub_tickets.ticket_id_seq'); } catch (e) {}
    try { await client.query(`SELECT setval('hub_tickets.ticket_id_seq', COALESCE((SELECT MAX(glpi_id) FROM hub_tickets.tickets), 10000000))`); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS is_vip BOOLEAN DEFAULT false'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS total_waiting_seconds DOUBLE PRECISION DEFAULT 0'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS subcategory_id INTEGER REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.ticket_categories ADD COLUMN IF NOT EXISTS icon VARCHAR(50)'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.assignment_rules ALTER COLUMN assign_to_id DROP NOT NULL'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.assignment_rules ADD COLUMN IF NOT EXISTS assign_to_value VARCHAR(255)'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS software_id INTEGER REFERENCES magapp.apps(id) ON DELETE SET NULL'); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS requester_phone VARCHAR(30)"); } catch (e) {}
    // Temps de travail déclaré à la création d'un ticket « déjà résolu » (secondes).
    try { await client.query('ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS time_spent_seconds INTEGER'); } catch (e) {}
    
    // Supprimer la FK sur user_id (hub.users est vidée à chaque restart)
    try { await client.query('ALTER TABLE hub_tickets.ticket_history DROP CONSTRAINT IF EXISTS ticket_history_user_id_fkey'); } catch (e) {}
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_status (
        id INTEGER PRIMARY KEY,
        label VARCHAR(255) NOT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.observers (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        name VARCHAR(255),
        login VARCHAR(255),
        email VARCHAR(255),
        is_active INTEGER DEFAULT 1,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id, user_id)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_followups (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        content TEXT,
        content_hash VARCHAR(32),
        author_name VARCHAR(255),
        author_email VARCHAR(255),
        is_private INTEGER DEFAULT 0,
        date_creation TIMESTAMP,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id, content_hash, date_creation)
      );
    `);
    // Ces tables existent depuis avant l'ajout de leurs contraintes : sans
    // elles, les imports GLPI (statuts, suivis) échouent silencieusement sur
    // leur clause ON CONFLICT. Réparation idempotente.
    try { await client.query(`ALTER TABLE hub_tickets.ticket_status ADD PRIMARY KEY (id)`); } catch (e) {}
    // L'ajout est conditionnel : un `ADD UNIQUE` sans test recréait une contrainte
    // (et son index) à chaque démarrage. On retire aussi les doublons numérotés.
    try {
        const uniques = await client.query(`
            SELECT conname FROM pg_constraint
             WHERE conrelid = 'hub_tickets.ticket_followups'::regclass AND contype = 'u'
               AND pg_get_constraintdef(oid) = 'UNIQUE (ticket_id, content_hash, date_creation)'
             ORDER BY length(conname), conname
        `);
        const enTrop = uniques.rows.slice(1).map(r => `DROP CONSTRAINT "${r.conname}"`);
        if (enTrop.length) await client.query(`ALTER TABLE hub_tickets.ticket_followups ${enTrop.join(', ')}`);
        if (uniques.rows.length === 0) {
            // Déduplication préalable : quelques suivis partagent le même triplet.
            await client.query(`
                DELETE FROM hub_tickets.ticket_followups a
                 USING hub_tickets.ticket_followups b
                 WHERE a.id > b.id
                   AND a.ticket_id = b.ticket_id
                   AND a.content_hash IS NOT DISTINCT FROM b.content_hash
                   AND a.date_creation IS NOT DISTINCT FROM b.date_creation
            `);
            await client.query(`ALTER TABLE hub_tickets.ticket_followups ADD UNIQUE (ticket_id, content_hash, date_creation)`);
        }
    } catch (e) { console.warn('[PG DB] contrainte ticket_followups:', e.message); }

    // ─── hub_tickets — Tables d'extension ─────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_sequence (
        last_id INTEGER NOT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.technician_groups (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.technician_group_members (
        id SERIAL PRIMARY KEY,
        group_id INTEGER NOT NULL REFERENCES hub_tickets.technician_groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES hub.users(id) ON DELETE CASCADE,
        UNIQUE(group_id, user_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tgm_group ON hub_tickets.technician_group_members(group_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tgm_user ON hub_tickets.technician_group_members(user_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_assignments (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        technician_id INTEGER REFERENCES hub.users(id) ON DELETE SET NULL,
        group_id INTEGER REFERENCES hub_tickets.technician_groups(id) ON DELETE SET NULL,
        assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        assigned_by INTEGER REFERENCES hub.users(id),
        UNIQUE(ticket_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ta_tech ON hub_tickets.ticket_assignments(technician_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ta_group ON hub_tickets.ticket_assignments(group_id)`);
    // Allow multiple assignments per ticket (group escalation : tech + groupe).
    // DROP CONSTRAINT ne suffit pas si l'objet est resté un INDEX unique → on drope les deux.
    try { await client.query('ALTER TABLE hub_tickets.ticket_assignments DROP CONSTRAINT IF EXISTS ticket_assignments_ticket_id_key'); } catch (e) {}
    try { await client.query('DROP INDEX IF EXISTS hub_tickets.ticket_assignments_ticket_id_key'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.ticket_assignments ADD COLUMN IF NOT EXISTS is_primary BOOLEAN DEFAULT true'); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        parent_id INTEGER REFERENCES hub_tickets.ticket_categories(id) ON DELETE CASCADE,
        full_path TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        sort_order INTEGER DEFAULT 0,
        icon VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tc_parent ON hub_tickets.ticket_categories(parent_id)`);

    // Auto-réparation : restaurer la PK de ticket_categories si elle a été perdue
    // (sinon les FK et les requêtes par id échouent).
    try {
        await client.query('DELETE FROM hub_tickets.ticket_categories WHERE id IS NULL');
        await client.query(`
            DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'hub_tickets.ticket_categories'::regclass AND contype = 'p'
                ) THEN
                    ALTER TABLE hub_tickets.ticket_categories
                        ALTER COLUMN id SET NOT NULL,
                        ADD PRIMARY KEY (id);
                END IF;
            END $$;
        `);
        // Garantir la séquence + le DEFAULT nextval sur id (le SERIAL a pu perdre son
        // default après import GLPI avec ids explicites → INSERT id NULL).
        await client.query(`CREATE SEQUENCE IF NOT EXISTS hub_tickets.ticket_categories_id_seq OWNED BY hub_tickets.ticket_categories.id`);
        await client.query(`ALTER TABLE hub_tickets.ticket_categories ALTER COLUMN id SET DEFAULT nextval('hub_tickets.ticket_categories_id_seq')`);
        await client.query(`SELECT setval('hub_tickets.ticket_categories_id_seq', COALESCE((SELECT MAX(id) FROM hub_tickets.ticket_categories), 0) + 1, false)`);
        // is_active a aussi pu perdre son DEFAULT → les nouvelles catégories naissaient
        // is_active = NULL et restaient invisibles (filtre WHERE is_active = true).
        await client.query(`ALTER TABLE hub_tickets.ticket_categories ALTER COLUMN is_active SET DEFAULT true`);
    } catch (e) { console.error('[MIGRATIONS] ticket_categories PK repair:', e.message); }

    // Transposition des anciennes catégories GLPI (texte) → nouvelles catégories structurées.
    // category_id sans FK dur (la PK de ticket_categories peut avoir été instable) ; intégrité gérée applicativement.
    try {
        await client.query(`
          CREATE TABLE IF NOT EXISTS hub_tickets.category_mapping (
            id SERIAL PRIMARY KEY,
            old_category TEXT NOT NULL UNIQUE,
            category_id INTEGER,
            software_id INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          );
        `);
        await client.query(`ALTER TABLE hub_tickets.category_mapping ADD COLUMN IF NOT EXISTS software_id INTEGER`);
    } catch (e) { console.error('[MIGRATIONS] category_mapping:', e.message); }

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_category_assignments (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        category_id INTEGER NOT NULL REFERENCES hub_tickets.ticket_categories(id) ON DELETE CASCADE,
        UNIQUE(ticket_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tca_cat ON hub_tickets.ticket_category_assignments(category_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tca_ticket_id ON hub_tickets.ticket_category_assignments(ticket_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_tags (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL UNIQUE,
        color VARCHAR(7) DEFAULT '#6366f1',
        is_active BOOLEAN DEFAULT TRUE
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_tag_links (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        tag_id INTEGER NOT NULL REFERENCES hub_tickets.ticket_tags(id) ON DELETE CASCADE,
        UNIQUE(ticket_id, tag_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ttl_ticket ON hub_tickets.ticket_tag_links(ticket_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_attachments (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        original_name TEXT NOT NULL,
        mimetype TEXT,
        file_size INTEGER,
        file_path TEXT NOT NULL,
        is_image BOOLEAN DEFAULT FALSE,
        uploaded_by INTEGER REFERENCES hub.users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Lien optionnel d'une pièce jointe vers le commentaire/suivi qui la porte
    // (affichage de la PJ directement sous le message concerné).
    try { await client.query(`ALTER TABLE hub_tickets.ticket_attachments ADD COLUMN IF NOT EXISTS followup_id INTEGER`); } catch (e) {}
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ta_file_ticket ON hub_tickets.ticket_attachments(ticket_id)`);
    // Stockage partagé : flag "fichier perdu" (migration vers storage/<module>/<id>/<f>)
    try { await client.query(`ALTER TABLE hub_tickets.ticket_attachments ADD COLUMN IF NOT EXISTS file_missing BOOLEAN DEFAULT FALSE`); } catch (e) {}

    // ─── Réparation idempotente : colonnes id sans séquence (tables migrées de GLPI
    //     où le SERIAL n'a jamais été appliqué → id NULL à chaque INSERT). On ne
    //     répare QUE si la colonne id n'a pas de default (sinon no-op au démarrage). ──
    const repairSerialId = async (table, orderCol) => {
        try {
            const def = await client.query(
                `SELECT column_default FROM information_schema.columns
                 WHERE table_schema='hub_tickets' AND table_name=$1 AND column_name='id'`, [table]);
            if (!def.rows.length || def.rows[0].column_default) return; // déjà OK (SERIAL/identity)
            const seq = `hub_tickets.${table}_id_seq`;
            await client.query(`CREATE SEQUENCE IF NOT EXISTS ${seq}`);
            await client.query(
                `WITH ordered AS (
                    SELECT ctid, row_number() OVER (ORDER BY ${orderCol} NULLS FIRST, ctid) AS rn
                    FROM hub_tickets.${table} WHERE id IS NULL
                 )
                 UPDATE hub_tickets.${table} t SET id = o.rn FROM ordered o WHERE t.ctid = o.ctid`);
            await client.query(`SELECT setval('${seq}', GREATEST((SELECT COALESCE(MAX(id),0) FROM hub_tickets.${table}),1))`);
            await client.query(`ALTER TABLE hub_tickets.${table} ALTER COLUMN id SET DEFAULT nextval('${seq}')`);
            await client.query(`ALTER SEQUENCE ${seq} OWNED BY hub_tickets.${table}.id`);
            await client.query(`ALTER TABLE hub_tickets.${table} ALTER COLUMN id SET NOT NULL`);
            try { await client.query(`ALTER TABLE hub_tickets.${table} ADD PRIMARY KEY (id)`); } catch (e) {}
            console.log(`[MIGRATION] Réparation séquence id sur hub_tickets.${table} effectuée`);
        } catch (e) { console.error(`[MIGRATION] repairSerialId ${table}:`, e.message); }
    };
    await repairSerialId('ticket_followups', 'date_creation');
    await repairSerialId('ticket_attachments', 'created_at');

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_links (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        linked_ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        link_type VARCHAR(50) NOT NULL CHECK (link_type IN ('parent','child','duplicate','related','blocked_by')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id, linked_ticket_id, link_type)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tl_ticket ON hub_tickets.ticket_links(ticket_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_history (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES hub.users(id),
        action VARCHAR(100) NOT NULL,
        field_name VARCHAR(100),
        old_value TEXT,
        new_value TEXT,
        comment TEXT,
        metadata JSONB DEFAULT '{}',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Onboarding RH Studio rattaché au ticket « Arrivée d'agent » : checklist des
    // tâches (création de comptes…) + identité de l'agent, poussées par RH Studio
    // à chaque changement (PUT /api/tasks/external/rh-studio/onboarding-sync).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_onboarding (
        ticket_id INTEGER PRIMARY KEY REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        onboarding_id INTEGER,
        statut VARCHAR(50),
        agent JSONB DEFAULT '{}',
        tasks JSONB DEFAULT '[]',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_th_ticket ON hub_tickets.ticket_history(ticket_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_th_created ON hub_tickets.ticket_history(created_at DESC)`);
    // Série « dépassements SLA par jour » du tableau de bord : index partiel sur
    // les seules lignes journalisées par sla.service.checkSLAs (peu nombreuses).
    await client.query(`CREATE INDEX IF NOT EXISTS idx_th_action_sla ON hub_tickets.ticket_history(created_at) WHERE action = 'sla_breached'`);
    // ── Noms affichés des demandeurs ───────────────────────────────────────────
    // GLPI stocke parfois le login dans tickets.requester_name (« NDjarouane ») au
    // lieu du « Prénom NOM », et hub.users ne connaît que les 50 comptes de
    // l'application : la liste affichait alors le login. Ce cache mémorise le nom
    // résolu dans l'Active Directory par e-mail, pour que la liste le montre sans
    // jamais interroger l'AD pendant le chargement de la page
    // (modules/tickets/services/requester-names.service.js).
    // nom = '' est un résultat négatif : l'AD ne connaît pas cette adresse, on ne
    // la re-demande qu'après un délai (colonne checked_at).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.requester_names (
        email VARCHAR(320) PRIMARY KEY,
        nom VARCHAR(200) NOT NULL DEFAULT '',
        source VARCHAR(20) NOT NULL DEFAULT 'ad',
        misses INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        checked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // ── Index critiques pour la performance de la liste tickets ────────────────
    // ticket_followups.ticket_id : AUCUN index → full scan 42MB × 25 lignes par page.
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tf_ticket_id ON hub_tickets.ticket_followups(ticket_id)`);
    // observers.ticket_id : seule la clé composite (ticket_id, user_id) existait.
    await client.query(`CREATE INDEX IF NOT EXISTS idx_obs_ticket_id ON hub_tickets.observers(ticket_id) WHERE is_active = 1`);
    // ticket_assignments.ticket_id pour les sous-requêtes de filtrage tech/groupe.
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ta_ticket_id ON hub_tickets.ticket_assignments(ticket_id)`);
    // Composite (status, date_creation) et (status, date_mod) pour les tris courants.
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tickets_status_date ON hub_tickets.tickets(status, date_creation DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tickets_status_mod ON hub_tickets.tickets(status, date_mod DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tickets_date_mod ON hub_tickets.tickets(date_mod DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tickets_priority_status ON hub_tickets.tickets(priority, status)`);
    // Index simples pour les colonnes de filtrage (type, priority, etc.)
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_type ON hub_tickets.tickets(type)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_priority ON hub_tickets.tickets(priority)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_subcategory_id ON hub_tickets.tickets(subcategory_id)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_software_id ON hub_tickets.tickets(software_id)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_is_vip ON hub_tickets.tickets(is_vip)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_tickets_email_alt ON hub_tickets.tickets(email_alt)'); } catch (e) {}
    try { await client.query("CREATE INDEX IF NOT EXISTS idx_tickets_is_live ON hub_tickets.tickets(is_live) WHERE is_live IS TRUE"); } catch (e) {}
    // Index fonctionnel LOWER(email) pour les sous-requêtes vip_users
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_vip_users_email_lower ON hub_tickets.vip_users(LOWER(email))'); } catch (e) {}
    // Trigrams pour la recherche ILIKE (nécessite l'extension pg_trgm).
    try { await client.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_tickets_title_trgm ON hub_tickets.tickets USING gin(title gin_trgm_ops)`); } catch (e) {}
    // Auteur de l'action stocké par USERNAME (l'id du JWT vient de SQLite et ne correspond
    // PAS à hub.users.id en PostgreSQL → un id-join affiche le mauvais utilisateur).
    try { await client.query(`ALTER TABLE hub_tickets.ticket_history ADD COLUMN IF NOT EXISTS username VARCHAR(255)`); } catch (e) {}
    // Répare les colonnes id (SERIAL absent → id NULL) et created_at (DEFAULT absent → horodatage NULL)
    try { await client.query(`CREATE SEQUENCE IF NOT EXISTS hub_tickets.ticket_history_id_seq`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.ticket_history ALTER COLUMN id SET DEFAULT nextval('hub_tickets.ticket_history_id_seq')`); } catch (e) {}
    try { await client.query(`ALTER SEQUENCE hub_tickets.ticket_history_id_seq OWNED BY hub_tickets.ticket_history.id`); } catch (e) {}
    try { await client.query(`SELECT setval('hub_tickets.ticket_history_id_seq', GREATEST((SELECT COALESCE(MAX(id),0) FROM hub_tickets.ticket_history), 1))`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.ticket_history ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.sla_calendars (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        timezone VARCHAR(50) DEFAULT 'Europe/Paris',
        is_default BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.sla_calendar_hours (
        id SERIAL PRIMARY KEY,
        calendar_id INTEGER NOT NULL REFERENCES hub_tickets.sla_calendars(id) ON DELETE CASCADE,
        day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
        start_time TIME NOT NULL,
        end_time TIME NOT NULL,
        UNIQUE(calendar_id, day_of_week, start_time)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.sla_holidays (
        id SERIAL PRIMARY KEY,
        calendar_id INTEGER NOT NULL REFERENCES hub_tickets.sla_calendars(id) ON DELETE CASCADE,
        holiday_date DATE NOT NULL,
        label VARCHAR(255) NOT NULL,
        UNIQUE(calendar_id, holiday_date)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.sla_definitions (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        calendar_id INTEGER NOT NULL REFERENCES hub_tickets.sla_calendars(id),
        first_response_min INTEGER,
        resolution_min INTEGER,
        escalation_min INTEGER,
        priority INTEGER,
        category_id INTEGER REFERENCES hub_tickets.ticket_categories(id) ON DELETE CASCADE,
        type VARCHAR(50),
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_sla_definitions_name ON hub_tickets.sla_definitions(name);
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_sla_def_prio ON hub_tickets.sla_definitions(priority)`);
    await client.query(`ALTER TABLE hub_tickets.sla_definitions ADD COLUMN IF NOT EXISTS impact INTEGER`);
    await client.query(`ALTER TABLE hub_tickets.sla_definitions ADD COLUMN IF NOT EXISTS match_operator VARCHAR(10) DEFAULT 'AND'`);
    // Répare la séquence id si absente (anciennes tables : id NULL à l'insert)
    try { await client.query(`CREATE SEQUENCE IF NOT EXISTS hub_tickets.sla_definitions_id_seq`); } catch (e) {}
    try { await client.query(`UPDATE hub_tickets.sla_definitions SET id = nextval('hub_tickets.sla_definitions_id_seq') WHERE id IS NULL`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.sla_definitions ALTER COLUMN id SET DEFAULT nextval('hub_tickets.sla_definitions_id_seq')`); } catch (e) {}
    try { await client.query(`ALTER SEQUENCE hub_tickets.sla_definitions_id_seq OWNED BY hub_tickets.sla_definitions.id`); } catch (e) {}
    try { await client.query(`SELECT setval('hub_tickets.sla_definitions_id_seq', GREATEST((SELECT COALESCE(MAX(id),0) FROM hub_tickets.sla_definitions), 1))`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_sla (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        sla_definition_id INTEGER NOT NULL REFERENCES hub_tickets.sla_definitions(id),
        first_response_target TIMESTAMP,
        resolution_target TIMESTAMP,
        escalation_target TIMESTAMP,
        first_response_at TIMESTAMP,
        resolved_at TIMESTAMP,
        closed_at TIMESTAMP,
        sla_status VARCHAR(50) DEFAULT 'ok',
        pause_count INTEGER DEFAULT 0,
        total_paused_minutes INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ts_status ON hub_tickets.ticket_sla(sla_status)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ts_ticket_id ON hub_tickets.ticket_sla(ticket_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_sla_pauses (
        id SERIAL PRIMARY KEY,
        sla_id INTEGER NOT NULL REFERENCES hub_tickets.ticket_sla(id) ON DELETE CASCADE,
        paused_at TIMESTAMP NOT NULL,
        resumed_at TIMESTAMP,
        reason VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.sla_escalation_rules (
        id SERIAL PRIMARY KEY,
        sla_definition_id INTEGER NOT NULL REFERENCES hub_tickets.sla_definitions(id) ON DELETE CASCADE,
        escalation_level INTEGER NOT NULL,
        trigger_before_min INTEGER,
        notify_role VARCHAR(50),
        notify_user_id INTEGER REFERENCES hub.users(id) ON DELETE SET NULL,
        action VARCHAR(100) DEFAULT 'notify',
        is_active BOOLEAN DEFAULT TRUE
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.notification_templates (
        id SERIAL PRIMARY KEY,
        slug VARCHAR(100) NOT NULL UNIQUE,
        label VARCHAR(255) NOT NULL,
        subject TEXT NOT NULL,
        body_html TEXT NOT NULL,
        context VARCHAR(50) DEFAULT 'ticket',
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.notification_triggers (
        id SERIAL PRIMARY KEY,
        event VARCHAR(100) NOT NULL,
        template_slug VARCHAR(100) NOT NULL REFERENCES hub_tickets.notification_templates(slug),
        recipient_type VARCHAR(50) NOT NULL,
        is_active BOOLEAN DEFAULT TRUE,
        UNIQUE(event, recipient_type)
      );
    `);
    // Enquête de satisfaction du mail de résolution (cf. modules/tickets/services/satisfaction.service.js)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_satisfaction (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        token VARCHAR(64) NOT NULL UNIQUE,
        requester_email VARCHAR(255),
        sent_at TIMESTAMPTZ DEFAULT NOW(),
        satisfied BOOLEAN,
        comment TEXT,
        responded_at TIMESTAMPTZ
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ticket_satisfaction_ticket ON hub_tickets.ticket_satisfaction(ticket_id)`);
    // Note de 1 à 5 étoiles (remplace le oui / non ; satisfied = note >= 4 pour les statistiques existantes)
    await client.query(`ALTER TABLE hub_tickets.ticket_satisfaction ADD COLUMN IF NOT EXISTS rating SMALLINT`);
    // Concordance des directions (cf. modules/tickets/services/direction-concordance.service.js)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.direction_concordance (
        raw_value TEXT PRIMARY KEY,
        direction TEXT NOT NULL,
        updated_by VARCHAR(255),
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Récapitulatifs quotidiens des tickets (cf. modules/tickets/services/daily-recap.service.js)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.daily_recaps (
        key VARCHAR(50) PRIMARY KEY,
        is_active BOOLEAN NOT NULL DEFAULT FALSE,
        send_time VARCHAR(5) NOT NULL DEFAULT '18:00',
        recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
        last_sent_on DATE,
        last_sent_count INTEGER,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_by VARCHAR(255)
      );
    `);
    try {
        await client.query(`UPDATE hub_tickets.notification_templates SET is_active = true WHERE is_active IS NULL`);
        await client.query(`UPDATE hub_tickets.notification_triggers SET is_active = true WHERE is_active IS NULL`);
    } catch (e) { console.error('[MIGRATIONS] notifications is_active repair:', e.message); }

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.notification_queue (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        recipient_email VARCHAR(255) NOT NULL,
        recipient_name VARCHAR(255),
        subject TEXT NOT NULL,
        body_html TEXT NOT NULL,
        status VARCHAR(50) DEFAULT 'pending',
        error_message TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        sent_at TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_nq_status ON hub_tickets.notification_queue(status)`);

    // Migration: répare les tables créées sans id SERIAL PRIMARY KEY
    try { await client.query(`CREATE SEQUENCE IF NOT EXISTS hub_tickets.notification_queue_id_seq`); } catch (e) {}
    try { await client.query(`UPDATE hub_tickets.notification_queue SET id = nextval('hub_tickets.notification_queue_id_seq') WHERE id IS NULL`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.notification_queue ALTER COLUMN id SET DEFAULT nextval('hub_tickets.notification_queue_id_seq')`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.notification_queue ALTER COLUMN id SET NOT NULL`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.notification_queue ADD PRIMARY KEY (id)`); } catch (e) { /* already exists */ }
    try { await client.query(`ALTER TABLE hub_tickets.notification_queue ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP`); } catch (e) {}
    console.log('[DB] notification_queue id column repaired');

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.notification_logs (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER REFERENCES hub_tickets.tickets(glpi_id) ON DELETE SET NULL,
        event VARCHAR(100),
        recipient_email VARCHAR(255) NOT NULL,
        recipient_name VARCHAR(255),
        subject TEXT,
        status VARCHAR(50),
        error_message TEXT,
        sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_nl_ticket ON hub_tickets.notification_logs(ticket_id)`);

    // ── Migration fuseau horaire — LOT 1 : colonnes UTC pures (affichage seul) ──────────
    // Contexte : la session DB est en UTC ; ces colonnes sont écrites via DEFAULT
    // CURRENT_TIMESTAMP (donc heure murale UTC) mais stockées en `timestamp` SANS fuseau.
    // node-postgres les relit alors en heure locale du serveur (Europe/Paris) → l'affichage
    // apparaît 2h trop tôt. On les passe en `timestamptz` en déclarant l'existant comme UTC,
    // ce qui restitue un instant correct (le front les affiche ensuite à la bonne heure locale,
    // sans modification front).
    // ⚠️ Volontairement EXCLU de ce lot : les colonnes SLA (échéances en heure de Paris +
    //    comparaison SQL `NOW() AT TIME ZONE 'Europe/Paris'`) et toute colonne écrite via
    //    `new Date()` brut (heure de Paris) — elles seront traitées dans un lot dédié avec
    //    les changements de code coordonnés.
    for (const [tbl, col] of [
      ['ticket_history', 'created_at'],
      ['notification_queue', 'created_at'],
      ['notification_logs', 'sent_at'],
    ]) {
      try {
        await client.query(`
          DO $$
          BEGIN
            IF EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'hub_tickets' AND table_name = '${tbl}'
                AND column_name = '${col}' AND data_type = 'timestamp without time zone'
            ) THEN
              EXECUTE 'ALTER TABLE hub_tickets.${tbl} ALTER COLUMN ${col} TYPE timestamptz USING ${col} AT TIME ZONE ''UTC''';
              RAISE NOTICE '[tz] hub_tickets.${tbl}.${col} -> timestamptz';
            END IF;
          END $$;
        `);
      } catch (e) { console.log('[DB][tz] skip', tbl, col, ':', e.message); }
    }
    console.log('[DB][tz] LOT 1 (history / notifications) vérifié');

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.assignment_rules (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        is_active BOOLEAN DEFAULT TRUE,
        priority INTEGER DEFAULT 0,
        match_type VARCHAR(50),
        match_value VARCHAR(255),
        assign_type VARCHAR(50) NOT NULL,
        assign_to_id INTEGER,
        assign_to_value VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.vip_users (
        id SERIAL PRIMARY KEY,
        user_id INTEGER,
        username VARCHAR(255) NOT NULL,
        display_name VARCHAR(255),
        email VARCHAR(255),
        is_elu BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(username)
      );
    `);
    // Migration : ajout de la colonne is_elu pour les VIP hérités des élus
    await client.query(`ALTER TABLE hub_tickets.vip_users ADD COLUMN IF NOT EXISTS is_elu BOOLEAN DEFAULT FALSE`);
    // Cache local des documents/images GLPI (pour survivre au décommissionnement de GLPI)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.glpi_documents (
        docid INTEGER PRIMARY KEY,
        filename VARCHAR(512),
        mime VARCHAR(128),
        local_path VARCHAR(1024),
        byte_size BIGINT,
        ticket_id INTEGER,
        status VARCHAR(16) DEFAULT 'ok',
        error TEXT,
        fetched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.saved_filters (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES hub.users(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        filter_json JSONB NOT NULL,
        is_default BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, name)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_favorites (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES hub.users(id) ON DELETE CASCADE,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, ticket_id)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.auto_resolution_settings (
        id SERIAL PRIMARY KEY,
        enabled BOOLEAN DEFAULT false,
        inactivity_days INTEGER DEFAULT 30,
        max_reminders INTEGER DEFAULT 3,
        reminder_frequency_days INTEGER DEFAULT 7,
        notify_observers BOOLEAN DEFAULT false,
        reminder_subject TEXT DEFAULT 'Votre ticket n°{{ticket_id}} est-il toujours d''actualité ?',
        reminder_message TEXT DEFAULT '<p>Bonjour {{requester_name}},</p><p>Le ticket <strong>#{{ticket_id}} – {{ticket_title}}</strong> n''a pas eu d''activité depuis {{inactivity_days}} jours.</p><p>Si vous avez toujours besoin d''assistance, merci de cliquer sur le bouton ci-dessous :</p><p><a href="{{keep_alive_url}}" style="display:inline-block;padding:12px 24px;background:#6366f1;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Mon ticket est toujours d''actualité</a></p>',
        closure_message TEXT DEFAULT 'Le ticket n°{{ticket_id}} ({{ticket_title}}) a été automatiquement clos.',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try { await client.query("INSERT INTO hub_tickets.auto_resolution_settings (id) VALUES (1) ON CONFLICT DO NOTHING"); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.auto_resolution_logs (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        action VARCHAR(50) NOT NULL,
        reminder_count INTEGER DEFAULT 0,
        token VARCHAR(100),
        details TEXT,
        used_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_arl_ticket ON hub_tickets.auto_resolution_logs(ticket_id)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_arl_token ON hub_tickets.auto_resolution_logs(token)'); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS auto_resolution_status VARCHAR(20)"); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_relations (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        relation_type VARCHAR(50) NOT NULL CHECK (relation_type IN ('contract','project','task','asset')),
        relation_id INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id, relation_type, relation_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tr_ticket ON hub_tickets.ticket_relations(ticket_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.dashboard_widgets (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES hub.users(id) ON DELETE CASCADE,
        widget_type VARCHAR(100) NOT NULL,
        config JSONB DEFAULT '{}',
        position INTEGER DEFAULT 0,
        is_visible BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.technician_profiles (
        user_id INTEGER PRIMARY KEY REFERENCES hub.users(id) ON DELETE CASCADE,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','inactive')),
        paused_at TIMESTAMP,
        paused_until TIMESTAMP,
        notes TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try { await client.query("ALTER TABLE hub_tickets.technician_profiles ADD COLUMN IF NOT EXISTS module_role VARCHAR(50) DEFAULT 'technician'"); } catch (e) {}
    // username column — authoritative key for lookups (hub users live in SQLite, not in hub.users PG)
    try { await client.query("ALTER TABLE hub_tickets.technician_profiles ADD COLUMN IF NOT EXISTS username VARCHAR(255)"); } catch (e) {}
    try { await client.query("CREATE UNIQUE INDEX IF NOT EXISTS tech_profiles_username_uq ON hub_tickets.technician_profiles(username) WHERE username IS NOT NULL"); } catch (e) {}
    // Backfill username from hub.users for existing rows — normalize to lowercase
    try { await client.query("UPDATE hub_tickets.technician_profiles tp SET username = LOWER(u.username) FROM hub.users u WHERE tp.user_id = u.id AND (tp.username IS NULL OR tp.username != LOWER(u.username))"); } catch (e) {}
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS hub_tickets.role_permissions (
                id SERIAL PRIMARY KEY,
                role VARCHAR(50) NOT NULL,
                permission VARCHAR(100) NOT NULL,
                UNIQUE(role, permission)
            )
        `);
        const { rows: cntRows } = await client.query('SELECT COUNT(*) as cnt FROM hub_tickets.role_permissions');
        if (parseInt(cntRows[0].cnt) === 0) {
            const defaults = [
                ['readonly','ticket:read'],['user','ticket:read'],['technician','ticket:read'],['supervisor','ticket:read'],['admin','ticket:read'],['superadmin','ticket:read'],
                ['user','ticket:create'],['technician','ticket:create'],['supervisor','ticket:create'],['admin','ticket:create'],['superadmin','ticket:create'],
                ['technician','ticket:update'],['supervisor','ticket:update'],['admin','ticket:update'],['superadmin','ticket:update'],
                ['superadmin','ticket:delete'],
                ['supervisor','ticket:assign'],['admin','ticket:assign'],['superadmin','ticket:assign'],
                ['technician','ticket:assign_self'],
                ['supervisor','ticket:escalate'],['admin','ticket:escalate'],['superadmin','ticket:escalate'],
                ['technician','ticket:close'],['supervisor','ticket:close'],['admin','ticket:close'],['superadmin','ticket:close'],
                ['user','ticket:reopen'],['technician','ticket:reopen'],['supervisor','ticket:reopen'],['admin','ticket:reopen'],['superadmin','ticket:reopen'],
                ['technician','comment:read_private'],['supervisor','comment:read_private'],['admin','comment:read_private'],['superadmin','comment:read_private'],
                ['technician','comment:write_internal'],['supervisor','comment:write_internal'],['admin','comment:write_internal'],['superadmin','comment:write_internal'],
                ['user','comment:write_public'],['technician','comment:write_public'],['supervisor','comment:write_public'],['admin','comment:write_public'],['superadmin','comment:write_public'],
                ['user','attachment:upload'],['technician','attachment:upload'],['supervisor','attachment:upload'],['admin','attachment:upload'],['superadmin','attachment:upload'],
                ['admin','sla:configure'],['superadmin','sla:configure'],
                ['admin','category:manage'],['superadmin','category:manage'],
                ['admin','group:manage'],['superadmin','group:manage'],
                ['admin','rules:manage'],['superadmin','rules:manage'],
                ['admin','admin:access'],['superadmin','admin:access'],
                ['supervisor','ticket:view_all'],['admin','ticket:view_all'],['superadmin','ticket:view_all'],
                ['technician','ticket:change_type'],['supervisor','ticket:change_type'],['admin','ticket:change_type'],['superadmin','ticket:change_type'],
                ['technician','dashboard:view_stats'],['supervisor','dashboard:view_stats'],['admin','dashboard:view_stats'],['superadmin','dashboard:view_stats'],
            ];
            for (const [role, perm] of defaults) {
                await client.query('INSERT INTO hub_tickets.role_permissions (role, permission) VALUES ($1, $2) ON CONFLICT DO NOTHING', [role, perm]);
            }
        }
    } catch (e) { console.error('[MIGRATIONS] role_permissions:', e.message); }

    // ── Groupes de tickets ──────────────────────────────────────────
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS hub_tickets.ticket_groups (
                id SERIAL PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                description TEXT,
                created_by_username VARCHAR(255),
                problem_ticket_id INTEGER NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_tg_problem_ticket_id ON hub_tickets.ticket_groups(problem_ticket_id)`);
        await client.query(`
            CREATE TABLE IF NOT EXISTS hub_tickets.ticket_group_members (
                id SERIAL PRIMARY KEY,
                group_id INTEGER NOT NULL REFERENCES hub_tickets.ticket_groups(id) ON DELETE CASCADE,
                ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
                added_by_username VARCHAR(255),
                added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(ticket_id)
            )
        `);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_tgm_ticket_id ON hub_tickets.ticket_group_members(ticket_id)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_tgm_group_id ON hub_tickets.ticket_group_members(group_id)`);
        // Nettoyage : appartenances orphelines (groupe parent supprimé) qui se rattachent
        // par erreur aux tickets ré-importés après un « Récupérer GLPI ».
        await client.query(`
            DELETE FROM hub_tickets.ticket_group_members
            WHERE group_id NOT IN (SELECT id FROM hub_tickets.ticket_groups)
        `);
        // Tables recopiées sans leur numérotation ni leur clé étrangère : plus aucun groupe ne pouvait être créé.
        await client.query(`
        DO $$
        DECLARE t TEXT;
        BEGIN
          FOREACH t IN ARRAY ARRAY['ticket_groups', 'ticket_group_members'] LOOP
            IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'hub_tickets' AND table_name = t
                       AND column_name = 'id' AND column_default IS NULL AND is_identity = 'NO') THEN
              EXECUTE format('CREATE SEQUENCE IF NOT EXISTS hub_tickets.%I OWNED BY hub_tickets.%I.id', t || '_id_seq', t);
              EXECUTE format('SELECT setval(%L, COALESCE((SELECT MAX(id) FROM hub_tickets.%I), 0) + 1, false)', 'hub_tickets.' || t || '_id_seq', t);
              EXECUTE format('ALTER TABLE hub_tickets.%I ALTER COLUMN id SET DEFAULT nextval(%L)', t, 'hub_tickets.' || t || '_id_seq');
            END IF;
          END LOOP;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'hub_tickets.ticket_group_members'::regclass AND contype = 'f'
                         AND confrelid = 'hub_tickets.ticket_groups'::regclass) THEN
            ALTER TABLE hub_tickets.ticket_group_members ADD CONSTRAINT ticket_group_members_group_id_fkey
              FOREIGN KEY (group_id) REFERENCES hub_tickets.ticket_groups(id) ON DELETE CASCADE;
          END IF;
        END $$;`);
    } catch (e) { console.error('[MIGRATIONS] ticket_groups:', e.message); }
    try { await client.query("ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS resolution_method TEXT"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS knowledge_article TEXT"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.ticket_followups ADD COLUMN IF NOT EXISTS sent_to_user INTEGER DEFAULT 0"); } catch (e) {}
    // Liste des destinataires effectifs (emails séparés par virgule) d'un commentaire envoyé par email.
    try { await client.query("ALTER TABLE hub_tickets.ticket_followups ADD COLUMN IF NOT EXISTS sent_to TEXT"); } catch (e) {}
    // Vrai si le commentaire est une réponse du demandeur à un message envoyé par les techniciens.
    try { await client.query("ALTER TABLE hub_tickets.ticket_followups ADD COLUMN IF NOT EXISTS is_reply_to_tech INTEGER DEFAULT 0"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.technician_groups ADD COLUMN IF NOT EXISTS is_default BOOLEAN DEFAULT FALSE"); } catch (e) {}
    // Auto-réparation : des lignes corrompues (id NULL) ont pu être insérées après une
    // perte de la clé primaire, ce qui casse les requêtes GROUP BY g.id. On nettoie et on restaure la PK.
    try { await client.query("DELETE FROM hub_tickets.technician_groups WHERE id IS NULL"); } catch (e) {}
    try {
        await client.query(`
            DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'hub_tickets.technician_groups'::regclass AND contype = 'p'
                ) THEN
                    ALTER TABLE hub_tickets.technician_groups
                        ALTER COLUMN id SET NOT NULL,
                        ADD PRIMARY KEY (id);
                END IF;
            END $$;
        `);
        // Resynchroniser la séquence SERIAL au cas où elle aurait dérivé
        await client.query(`SELECT setval(pg_get_serial_sequence('hub_tickets.technician_groups','id'), COALESCE((SELECT MAX(id) FROM hub_tickets.technician_groups), 0) + 1, false)`);
        // Réparer le DEFAULT de la colonne id si perdu (ex: ancienne migration)
        await client.query(`CREATE SEQUENCE IF NOT EXISTS hub_tickets.technician_groups_id_seq OWNED BY hub_tickets.technician_groups.id`);
        await client.query(`ALTER TABLE hub_tickets.technician_groups ALTER COLUMN id SET DEFAULT nextval('hub_tickets.technician_groups_id_seq')`);
        await client.query(`SELECT setval('hub_tickets.technician_groups_id_seq', COALESCE((SELECT MAX(id) FROM hub_tickets.technician_groups), 0) + 1, false)`);
        // Réparer le DEFAULT de is_active (perdu lors d'une ancienne migration)
        await client.query(`UPDATE hub_tickets.technician_groups SET is_active = true WHERE is_active IS NULL`);
        await client.query(`ALTER TABLE hub_tickets.technician_groups ALTER COLUMN is_active SET DEFAULT true`);
    } catch (e) { console.error('[MIGRATIONS] technician_groups PK repair:', e.message); }

    // Réparation de technician_group_members (a perdu PK, UNIQUE, NOT NULL et DEFAULT SERIAL)
    try {
        await client.query(`DELETE FROM hub_tickets.technician_group_members WHERE id IS NULL`);
        await client.query(`ALTER TABLE hub_tickets.technician_group_members ALTER COLUMN id SET NOT NULL`);
        await client.query(`CREATE SEQUENCE IF NOT EXISTS hub_tickets.technician_group_members_id_seq OWNED BY hub_tickets.technician_group_members.id`);
        await client.query(`ALTER TABLE hub_tickets.technician_group_members ALTER COLUMN id SET DEFAULT nextval('hub_tickets.technician_group_members_id_seq')`);
        await client.query(`SELECT setval('hub_tickets.technician_group_members_id_seq', COALESCE((SELECT MAX(id) FROM hub_tickets.technician_group_members), 0) + 1, false)`);
        // Re-créer PK si absente
        await client.query(`
            DO $$ BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'hub_tickets.technician_group_members'::regclass AND contype = 'p') THEN
                    ALTER TABLE hub_tickets.technician_group_members ADD PRIMARY KEY (id);
                END IF;
            END $$;
        `);
        // Re-créer UNIQUE si absente
        await client.query(`
            DO $$ BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'hub_tickets.technician_group_members'::regclass AND contype = 'u') THEN
                    ALTER TABLE hub_tickets.technician_group_members ADD CONSTRAINT uq_group_user UNIQUE (group_id, user_id);
                END IF;
            END $$;
        `);
    } catch (e) { console.error('[MIGRATIONS] technician_group_members repair:', e.message); }

    // ── Réparation complète de toutes les tables hub_tickets ayant perdu leurs contraintes ──
    const repairSerialTable = async (schema, table, uniqueDefs) => {
        const full = `${schema}.${table}`;
        const seq = `${schema}.${table}_id_seq`;
        await client.query(`DELETE FROM ${full} WHERE id IS NULL`);
        await client.query(`ALTER TABLE ${full} ALTER COLUMN id SET NOT NULL`);
        await client.query(`CREATE SEQUENCE IF NOT EXISTS ${seq} OWNED BY ${full}.id`);
        await client.query(`ALTER TABLE ${full} ALTER COLUMN id SET DEFAULT nextval('${seq}')`);
        await client.query(`SELECT setval('${seq}', COALESCE((SELECT MAX(id) FROM ${full}), 0) + 1, false)`);
        // PK
        await client.query(`
            DO $$ BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${full}'::regclass AND contype = 'p') THEN
                    ALTER TABLE ${full} ADD PRIMARY KEY (id);
                END IF;
            END $$;
        `);
        // UNIQUE constraints
        for (const cols of uniqueDefs) {
            const safeCols = cols.replace(/'/g, "''");
            await client.query(`
                DO $$ BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM pg_constraint
                        WHERE conrelid = '${full}'::regclass
                          AND contype = 'u'
                          AND pg_get_constraintdef(oid) LIKE 'UNIQUE (${safeCols})%'
                    ) THEN
                        ALTER TABLE ${full} ADD UNIQUE (${cols});
                    END IF;
                END $$;
            `);
        }
    };

    try { await repairSerialTable('hub_tickets', 'ticket_assignments', ['ticket_id']); } catch (e) { console.error('[REPAIR] ticket_assignments:', e.message); }
    try { await repairSerialTable('hub_tickets', 'ticket_tag_links', ['ticket_id, tag_id']); } catch (e) { console.error('[REPAIR] ticket_tag_links:', e.message); }
    try { await repairSerialTable('hub_tickets', 'ticket_sla', []); } catch (e) { console.error('[REPAIR] ticket_sla:', e.message); }
    try { await repairSerialTable('hub_tickets', 'sla_calendars', []); } catch (e) { console.error('[REPAIR] sla_calendars:', e.message); }
    try { await repairSerialTable('hub_tickets', 'sla_calendar_hours', ['calendar_id, day_of_week, start_time']); } catch (e) { console.error('[REPAIR] sla_calendar_hours:', e.message); }
    try { await repairSerialTable('hub_tickets', 'notification_triggers', ['event, recipient_type']); } catch (e) { console.error('[REPAIR] notification_triggers:', e.message); }
    try { await repairSerialTable('hub_tickets', 'vip_users', ['username']); } catch (e) { console.error('[REPAIR] vip_users:', e.message); }
    try { await repairSerialTable('hub_tickets', 'ticket_favorites', ['user_id, ticket_id']); } catch (e) { console.error('[REPAIR] ticket_favorites:', e.message); }
    try { await repairSerialTable('hub_tickets', 'role_permissions', ['role, permission']); } catch (e) { console.error('[REPAIR] role_permissions:', e.message); }

    // technician_profiles : pas de colonne id, PK sur user_id
    try {
        await client.query(`
            DO $$ BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'hub_tickets.technician_profiles'::regclass AND contype = 'p') THEN
                    ALTER TABLE hub_tickets.technician_profiles ADD PRIMARY KEY (user_id);
                END IF;
            END $$;
        `);
    } catch (e) { console.error('[REPAIR] technician_profiles:', e.message); }

    // projets.projet_roles : PK probablement OK, UNIQUE (projet_id, username, role) peut manquer
    try {
        await client.query(`
            DO $$ BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'projets.projet_roles'::regclass AND contype = 'u') THEN
                    ALTER TABLE projets.projet_roles ADD UNIQUE (projet_id, username, role);
                END IF;
            END $$;
        `);
    } catch (e) { console.error('[REPAIR] projet_roles unique:', e.message); }

    // ── Historique quotidien des KPI ────────────────────────────────
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_tickets.kpi_history (
            id SERIAL PRIMARY KEY,
            snapshot_date DATE NOT NULL,
            total INTEGER DEFAULT 0,
            open INTEGER DEFAULT 0,
            in_progress INTEGER DEFAULT 0,
            waiting INTEGER DEFAULT 0,
            critical_open INTEGER DEFAULT 0,
            resolved INTEGER DEFAULT 0,
            closed INTEGER DEFAULT 0,
            problems INTEGER DEFAULT 0,
            vip_total INTEGER DEFAULT 0,
            open_incident INTEGER DEFAULT 0,
            open_request INTEGER DEFAULT 0,
            avg_age_open_seconds INTEGER DEFAULT 0,
            avg_waiting_seconds_active INTEGER DEFAULT 0,
            avg_active_seconds_week INTEGER DEFAULT 0,
            resolved_week_count INTEGER DEFAULT 0,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            UNIQUE(snapshot_date)
        )
    `);
    // Colonne « new » (tickets au statut Nouveau le jour du snapshot) : absente
    // de la création d'origine, elle alimente la sparkline de la tuile « Nouveaux ».
    try { await client.query(`ALTER TABLE hub_tickets.kpi_history ADD COLUMN IF NOT EXISTS new INTEGER DEFAULT 0`); }
    catch (e) { console.warn('[KPI HISTORY] Ajout colonne new:', e.message); }
    // Unicité de snapshot_date : la table a été créée avec un schéma plus ancien
    // (id + snapshot_date + created_at, sans contrainte) — l'upsert
    // « ON CONFLICT (snapshot_date) » du backfill était donc impossible.
    try {
        await client.query(`
            DELETE FROM hub_tickets.kpi_history a
            USING hub_tickets.kpi_history b
            WHERE a.snapshot_date = b.snapshot_date AND a.ctid > b.ctid
        `);
        await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_kpi_history_snapshot_date ON hub_tickets.kpi_history (snapshot_date)`);
    } catch (e) { console.warn('[KPI HISTORY] Index unique snapshot_date:', e.message); }

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.module_config (
        key VARCHAR(100),
        value TEXT
      );
    `);
    try { await client.query(`ALTER TABLE hub_tickets.module_config ADD PRIMARY KEY (key)`); } catch (e) {}

    // Délai de clôture automatique des tickets résolus (jours). 0 = désactivé.
    // La clé est semée pour qu'elle soit visible et modifiable depuis l'admin
    // (PUT /api/tickets/admin/config/auto_close_days) sans toucher au code.
    try {
        await client.query(`
            INSERT INTO hub_tickets.module_config (key, value)
            VALUES ('auto_close_days', '7')
            ON CONFLICT (key) DO NOTHING
        `);
    } catch (e) { console.warn('[MODULE CONFIG] seed auto_close_days:', e.message); }

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.escalade_config (
        id SERIAL PRIMARY KEY,
        type VARCHAR(50) NOT NULL,
        target_type VARCHAR(20),
        user_id INTEGER,
        username VARCHAR(100),
        display_name VARCHAR(200),
        email VARCHAR(200),
        service_code VARCHAR(100),
        service_label VARCHAR(200),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.mail_collectors (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        mailbox VARCHAR(255) NOT NULL UNIQUE,
        domain_filter VARCHAR(255),
        is_enabled BOOLEAN DEFAULT true,
        frequency VARCHAR(50) DEFAULT 'hourly',
        module VARCHAR(50) DEFAULT 'tickets',
        last_run TIMESTAMP,
        next_run TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`ALTER TABLE hub_tickets.mail_collectors ADD COLUMN IF NOT EXISTS module VARCHAR(50) DEFAULT 'tickets'`);

    // Collecteur « Consommables » : boîte consoivry@ivry94.fr → demandes de
    // consommables. Créé une seule fois (idempotent) ; l'activation locale reste
    // gérée par mail_collector/local_enabled.js.
    try {
      await client.query(`
        INSERT INTO hub_tickets.mail_collectors (name, mailbox, module, frequency, is_enabled, success_folder)
        SELECT 'Consommables', 'consoivry@ivry94.fr', 'consommables', 'every_15_min', true, NULL
        WHERE NOT EXISTS (
          SELECT 1 FROM hub_tickets.mail_collectors
          WHERE module = 'consommables' OR mailbox = 'consoivry@ivry94.fr'
        )
      `);
    } catch (e) {
      console.log('[PG DB] Création du collecteur Consommables ignorée:', e.message);
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.mail_rules (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        type VARCHAR(50) NOT NULL,
        keywords TEXT NOT NULL,
        is_active BOOLEAN DEFAULT true,
        priority INTEGER DEFAULT 100,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.mail_collector_logs (
        id SERIAL PRIMARY KEY,
        collector_id INTEGER NOT NULL REFERENCES hub_tickets.mail_collectors(id) ON DELETE CASCADE,
        run_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        emails_received INTEGER DEFAULT 0,
        emails_imported INTEGER DEFAULT 0,
        emails_skipped INTEGER DEFAULT 0,
        emails_failed INTEGER DEFAULT 0,
        tickets_created INTEGER DEFAULT 0,
        tasks_created INTEGER DEFAULT 0,
        comments_added INTEGER DEFAULT 0,
        attachments_processed INTEGER DEFAULT 0,
        errors TEXT,
        status VARCHAR(50) DEFAULT 'success'
      );
    `);
    await client.query(`ALTER TABLE hub_tickets.mail_collector_logs ADD COLUMN IF NOT EXISTS tasks_created INTEGER DEFAULT 0`);

    // Collecteur mail « tâches » (module='taches') : déduplication des emails déjà
    // transformés en tâche personnelle (l'équivalent de ticket_email_mapping, mais
    // pour hub.user_tasks). Un email Graph = au plus une tâche.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.task_email_mapping (
        id SERIAL PRIMARY KEY,
        task_id INTEGER NOT NULL,
        email_message_id VARCHAR(255) NOT NULL UNIQUE,
        email_from VARCHAR(255),
        email_received_at TIMESTAMPTZ,
        imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_task_email_mapping_task ON hub.task_email_mapping(task_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.ticket_email_mapping (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES hub_tickets.tickets(glpi_id) ON DELETE CASCADE,
        email_message_id VARCHAR(255) NOT NULL UNIQUE,
        email_in_reply_to VARCHAR(255),
        is_initial_email BOOLEAN DEFAULT true,
        email_from VARCHAR(255),
        email_received_at TIMESTAMP,
        imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        icon VARCHAR(255),
        display_order INTEGER DEFAULT 0
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.apps (
        id SERIAL PRIMARY KEY,
        category_id INTEGER,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        url VARCHAR(1024) NOT NULL,
        icon VARCHAR(1024),
        display_order INTEGER DEFAULT 0,
        is_maintenance INTEGER DEFAULT 0,
        maintenance_start TIMESTAMP,
        maintenance_end TIMESTAMP,
        app_type VARCHAR(50) DEFAULT 'Web',
        present_magapp VARCHAR(3) DEFAULT 'oui',
        present_onboard VARCHAR(3) DEFAULT 'oui',
        email_createur VARCHAR(255) DEFAULT '',
        lien_mercator VARCHAR(1024) DEFAULT '',
        mercator_id INTEGER DEFAULT NULL,
        mercator_name VARCHAR(255) DEFAULT '',
        CONSTRAINT fk_category FOREIGN KEY(category_id) REFERENCES magapp.categories(id) ON DELETE SET NULL
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.settings (
        id SERIAL PRIMARY KEY,
        show_tickets BOOLEAN DEFAULT TRUE,
        show_subscriptions BOOLEAN DEFAULT TRUE,
        show_health_check BOOLEAN DEFAULT TRUE,
        show_create_buttons BOOLEAN DEFAULT true,
        show_ideas BOOLEAN DEFAULT true,
        show_rencontres BOOLEAN DEFAULT true,
        show_library BOOLEAN DEFAULT false,
        show_consommables BOOLEAN DEFAULT true,
        show_chat_live BOOLEAN DEFAULT false,
        show_transcript_manager BOOLEAN DEFAULT false,
        show_parapheur BOOLEAN DEFAULT false,
        show_pdf_tools BOOLEAN DEFAULT false,
        show_tool_incident BOOLEAN DEFAULT true,
        show_tool_demande BOOLEAN DEFAULT true,
        show_tasks BOOLEAN DEFAULT false,
        show_notes BOOLEAN DEFAULT false,
        show_reunions BOOLEAN DEFAULT false
      );
    `);

    await client.query('INSERT INTO magapp.settings (id, show_tickets, show_subscriptions, show_health_check, show_create_buttons, show_ideas, show_rencontres, show_consommables) VALUES (1, true, true, true, true, true, true, true) ON CONFLICT (id) DO NOTHING');

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.favorites (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) NOT NULL,
        app_id INTEGER NOT NULL,
        CONSTRAINT fk_app_fav FOREIGN KEY(app_id) REFERENCES magapp.apps(id) ON DELETE CASCADE,
        UNIQUE(username, app_id)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.clicks (
        id SERIAL PRIMARY KEY,
        app_id INTEGER NOT NULL,
        username VARCHAR(255),
        ip_address VARCHAR(255),
        user_agent TEXT,
        clicked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_app_click FOREIGN KEY(app_id) REFERENCES magapp.apps(id) ON DELETE CASCADE
      );
    `);

    // Suivi d'usage de « Mes outils DSI » : ouverture de la modale
    // (tool = 'Mes outils DSI') et clic sur chaque outil (tool = titre de la carte).
    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.tool_usage (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255),
        tool VARCHAR(255) NOT NULL,
        ip_address VARCHAR(255),
        user_agent TEXT,
        used_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_magapp_tool_usage_user ON magapp.tool_usage(LOWER(username), used_at)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_magapp_tool_usage_tool ON magapp.tool_usage(tool, used_at)'); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.subscriptions (
        id SERIAL PRIMARY KEY,
        app_id INTEGER NOT NULL,
        email VARCHAR(255) NOT NULL,
        subscribed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        email_alerts BOOLEAN DEFAULT true,
        CONSTRAINT fk_app_sub FOREIGN KEY(app_id) REFERENCES magapp.apps(id) ON DELETE CASCADE,
        UNIQUE(email, app_id)
      );
    `);
    // Préférence d'alerte mail par abonnement (maintenance + nouveautés).
    try { await client.query(`ALTER TABLE magapp.subscriptions ADD COLUMN IF NOT EXISTS email_alerts BOOLEAN DEFAULT true`); } catch (e) {}

    // Versions publiées du Magasin d'applications (notes de version = « quoi de
    // neuf » rédigées par les chefs de projet) + document joint éventuel.
    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.versions (
        id SERIAL PRIMARY KEY,
        version_number VARCHAR(50) NOT NULL,
        release_notes_html TEXT,
        release_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        is_active BOOLEAN DEFAULT FALSE,
        document_path TEXT,
        document_name TEXT,
        notified_at TIMESTAMP
      );
    `);
    try { await client.query(`ALTER TABLE magapp.versions ADD COLUMN IF NOT EXISTS document_path TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE magapp.versions ADD COLUMN IF NOT EXISTS document_name TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE magapp.versions ADD COLUMN IF NOT EXISTS notified_at TIMESTAMP`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.user_versions (
        username VARCHAR(255) PRIMARY KEY,
        last_seen_version_id INTEGER,
        seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_version FOREIGN KEY(last_seen_version_id) REFERENCES magapp.versions(id) ON DELETE CASCADE
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.certificates (
        id SERIAL PRIMARY KEY,
        order_number VARCHAR(255),
        request_date DATE,
        beneficiary_name TEXT,
        beneficiary_email VARCHAR(255),
        product_code VARCHAR(255),
        product_label TEXT,
        file_path TEXT,
        expiry_date DATE,
        sedit_number VARCHAR(255) DEFAULT '',
        is_provisional INTEGER DEFAULT 0,
        observations TEXT DEFAULT '',
        renewal_status VARCHAR(50),
        renewal_comment TEXT DEFAULT '',
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try { await client.query(`ALTER TABLE hub.certificates ADD COLUMN IF NOT EXISTS usage_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.certificates ADD COLUMN IF NOT EXISTS service_code VARCHAR(255)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.certificates ADD COLUMN IF NOT EXISTS service_label TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.certificates ADD COLUMN IF NOT EXISTS serenite BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.certificates ADD COLUMN IF NOT EXISTS revoked_at DATE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.certificates ADD COLUMN IF NOT EXISTS revocation_reason TEXT DEFAULT ''`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.certificate_usages (
        id SERIAL PRIMARY KEY,
        label VARCHAR(255) UNIQUE NOT NULL,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      INSERT INTO hub.certificate_usages (label, sort_order) VALUES
        ('Signature 1', 1),
        ('Signature 2', 2),
        ('Envoi contrôle de légalité', 3),
        ('Autre', 4)
      ON CONFLICT (label) DO NOTHING;
    `);

    // Formulaires de demande paramétrables (Admin Tickets -> "Formulaires de
    // demande") : la définition des champs est un blob JSON par formulaire,
    // sur le modèle du form-builder d'onboarding de Studio-RH.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.request_forms (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        fields_config JSONB NOT NULL DEFAULT '[]',
        category_id INTEGER REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL,
        subcategory_id INTEGER REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL,
        is_published BOOLEAN DEFAULT FALSE,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS subcategory_id INTEGER REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL`); } catch (e) {}
    // Public autorise : sous-ensemble de 'dg','directeur','responsable_service' (encadrants,
    // cf /admin/param-ville). Vide/NULL = visible de tous.
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS allowed_roles TEXT[] DEFAULT '{}'`); } catch (e) {}
    // Nom d'une icone lucide-react (ex. 'Smartphone'), saisi librement cote admin.
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS icon TEXT DEFAULT 'FileText'`); } catch (e) {}
    // Nombre de colonnes de la grille du formulaire ; chaque champ se place
    // via column_start/column_span (voir sanitizeFieldsConfig).
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS columns INTEGER DEFAULT 2`); } catch (e) {}
    // Public autorise (bis) : sous-ensemble d'ids de hub.custom_groups (groupes
    // particuliers bases sur une liste de diffusion AD, cf /admin/param-ville ->
    // Encadrants). Se cumule avec allowed_roles (OR logique) ; vide/NULL = pas de
    // restriction par groupe.
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS allowed_group_ids INTEGER[] DEFAULT '{}'`); } catch (e) {}
    // Action speciale executee en plus de la creation du ticket a la soumission
    // (NULL = comportement normal, ticket seul). 'onboarding_rhstudio' :
    // declenche aussi un onboarding RH Studio (cf request-forms.controller.js
    // submit) — le formulaire doit alors utiliser des cles de champ fixes
    // (deja_arrive, agent_arrive, futurs_agent, manager), voir commentaire
    // dans le controller.
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS special_action TEXT`); } catch (e) {}
    // Arbitrage : cree automatiquement une tache DSI Hub (liee au ticket) a la
    // soumission du formulaire, affectee a une personne OU un groupe (jamais
    // les deux). arbitrage_enabled permet de desactiver sans perdre la
    // selection deja faite. arbitrage_group_name est mis en cache pour
    // l'affichage admin (evite une jointure a chaque listAdmin).
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS arbitrage_enabled BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS arbitrage_type TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS arbitrage_username TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS arbitrage_group_id INTEGER REFERENCES hub_tickets.technician_groups(id) ON DELETE SET NULL`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS arbitrage_group_name TEXT`); } catch (e) {}
    // Tâches à réaliser : liste de tâches DSI Hub créées automatiquement à la
    // soumission (en plus du ticket et de l'éventuel arbitrage ci-dessus),
    // chacune affectée à un GROUPE (jamais une personne — cf. createFormTasks
    // dans request-forms.controller.js). Un item : { name, group_id, group_name }.
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS tasks_config JSONB NOT NULL DEFAULT '[]'`); } catch (e) {}
    // Discriminant de nature du formulaire : 'dynamic' (par defaut, comportement
    // historique — champs/soumission/ticket geres par ce module) ou
    // 'external_module' — une ligne "vitrine" qui ne fait que pointer vers un
    // module dedie (Prets, Consommables...) dont le contenu/la logique de
    // soumission sont geres ailleurs. Ces lignes n'utilisent pas fields_config
    // ni /submit : seuls is_published/sort_order/allowed_roles/allowed_group_ids
    // s'appliquent, pour permettre a l'admin de les activer/desactiver "comme
    // les autres formulaires" (cf. FormRequestsManager, TicketAdmin.tsx) sans
    // dupliquer un mecanisme de visibilite specifique par module.
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'dynamic'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.request_forms ADD COLUMN IF NOT EXISTS module_target TEXT`); } catch (e) {}
    // Seed (idempotent) des deux entrees "module externe" existantes — Prets et
    // Consommables — si elles n'existent pas encore. is_published=true pour
    // conserver le comportement actuel (Prets toujours visible, Consommables
    // visible par defaut) tant que l'admin ne les desactive pas explicitement.
    await client.query(`
      INSERT INTO hub.request_forms (name, description, kind, module_target, is_published, icon, sort_order)
      SELECT 'Prêt de matériel', 'Emprunter du matériel (ordinateur, écran, caméra…) auprès de la DSI', 'external_module', 'prets', TRUE, 'Truck', 0
      WHERE NOT EXISTS (SELECT 1 FROM hub.request_forms WHERE module_target = 'prets');
    `);
    await client.query(`
      INSERT INTO hub.request_forms (name, description, kind, module_target, is_published, icon, sort_order)
      SELECT 'Consommables', 'Commander des consommables (toner, papier, cartouches…)', 'external_module', 'consommables', TRUE, 'ShoppingCart', 0
      WHERE NOT EXISTS (SELECT 1 FROM hub.request_forms WHERE module_target = 'consommables');
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.request_form_submissions (
        id SERIAL PRIMARY KEY,
        form_id INTEGER REFERENCES hub.request_forms(id) ON DELETE SET NULL,
        submitted_by_username TEXT,
        submitted_by_name TEXT,
        submitted_by_email TEXT,
        answers JSONB NOT NULL DEFAULT '{}',
        ticket_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try { await client.query(`ALTER TABLE hub.user_tile_order DROP CONSTRAINT IF EXISTS user_tile_order_user_id_fkey`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tile_order DROP CONSTRAINT IF EXISTS hub_user_tile_order_user_id_fkey`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tile_order DROP CONSTRAINT IF EXISTS fk_user_tile_order_user`); } catch (e) {}
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.user_tile_order (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        tile_id INTEGER NOT NULL,
        position INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, tile_id)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.calendrier_managers (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL UNIQUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES hub.users(id) ON DELETE CASCADE
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.observers (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        name VARCHAR(255),
        login VARCHAR(255),
        email VARCHAR(255),
        is_active INTEGER DEFAULT 1,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id, user_id)
      );
    `);

    // Assignés (techniciens) GLPI — Ticket_User type 2 (miroir de glpi.observers)
    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.assignees (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        name VARCHAR(255),
        login VARCHAR(255),
        email VARCHAR(255),
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id, user_id)
      );
    `);

    // Groupes GLPI (cache des noms)
    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.glpi_groups (
        id INTEGER PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Assignations de groupe GLPI — Group_Ticket (type 2 = technicien)
    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.group_assignees (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        group_id INTEGER NOT NULL,
        name VARCHAR(255),
        type INTEGER DEFAULT 2,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id, group_id)
      );
    `);

    // Mapping des groupes GLPI → groupes techniciens de l'APP
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.glpi_group_mapping (
        id SERIAL PRIMARY KEY,
        glpi_group_id INTEGER NOT NULL UNIQUE,
        glpi_group_name VARCHAR(255),
        app_group_id INTEGER REFERENCES hub_tickets.technician_groups(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.ticket_status (
        id INTEGER PRIMARY KEY,
        label VARCHAR(255) NOT NULL
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.tickets (
        glpi_id INTEGER PRIMARY KEY,
        title TEXT,
        content TEXT,
        status INTEGER,
        priority INTEGER DEFAULT 0,
        urgency INTEGER DEFAULT 0,
        impact INTEGER DEFAULT 0,
        category TEXT,
        type TEXT,
        date_creation TEXT,
        date_mod TEXT,
        date_closed TEXT,
        date_solved TEXT,
        location TEXT,
        solution TEXT,
        source TEXT,
        entity TEXT,
        requester_name TEXT,
        email_alt TEXT,
        requester_email_22 TEXT,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`DROP VIEW IF EXISTS glpi.v_tickets`);
    await client.query(`
      CREATE VIEW glpi.v_tickets AS
      SELECT t.*,
             s.label as status_label,
             LOWER(COALESCE(t.requester_email_22, '')) as search_email,
             LOWER(COALESCE(REPLACE(t.requester_email_22, '@ivry94.fr', ''), '')) as search_username
      FROM glpi.tickets t
      LEFT JOIN glpi.ticket_status s ON t.status = s.id
    `);

    try {
      await client.query(`ALTER TABLE glpi.tickets ADD COLUMN IF NOT EXISTS email_alt TEXT`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE glpi.tickets ADD COLUMN IF NOT EXISTS requester_email_22 TEXT`);
    } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.ideas (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        author_email TEXT,
        author_name TEXT,
        status VARCHAR(50) DEFAULT 'new',
        admin_response TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.idea_attachments (
        id SERIAL PRIMARY KEY,
        idea_id INTEGER REFERENCES magapp.ideas(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        original_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_size INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.app_users (
        id SERIAL PRIMARY KEY,
        app_id INTEGER NOT NULL REFERENCES magapp.apps(id) ON DELETE CASCADE,
        username VARCHAR(255) NOT NULL,
        display_name VARCHAR(255),
        last_connection TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        source VARCHAR(50) DEFAULT 'magapp',
        UNIQUE(app_id, username)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.users (
        username VARCHAR(255) PRIMARY KEY,
        role VARCHAR(50) DEFAULT 'user',
        displayName VARCHAR(255),
        email VARCHAR(255),
        service_code VARCHAR(100),
        service_complement VARCHAR(255),
        last_activity VARCHAR(100),
        is_approved INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Copier les données existantes de hub.users vers magapp.users
    try {
      await client.query(`
        INSERT INTO magapp.users (username, role, displayName, email, service_code, service_complement, last_activity, is_approved, created_at)
        SELECT username, role, displayName, email, service_code, service_complement, last_activity, is_approved, created_at
        FROM hub.users
        ON CONFLICT (username) DO NOTHING
      `);
      console.log('[PG DB] Copie hub.users → magapp.users effectuée');
    } catch (e) { console.error('[MIGRATION magapp.users]', e.message); }
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_magapp_users_lower_email ON magapp.users(LOWER(email))'); } catch (e) {}

    // ─── Agents BETA ────────────────────────────────────────────────────────
    // Liste d'agents (recherche AD) qui accèdent en avance aux fonctionnalités
    // pas encore activées pour tout le monde (équivalent « utilisateur beta »).
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS magapp.beta_users (
          id SERIAL PRIMARY KEY,
          username TEXT,
          email TEXT,
          display_name TEXT,
          added_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_magapp_beta_users_email ON magapp.beta_users(LOWER(email)) WHERE email IS NOT NULL AND email <> ''`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_magapp_beta_users_username ON magapp.beta_users(LOWER(username)) WHERE username IS NOT NULL AND username <> ''`);
    } catch (e) { console.error('[PG DB] magapp.beta_users:', e.message); }

    // Accès par fonctionnalité : quelques agents nommés pour une fonctionnalité BETA non publiée pour tous
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS magapp.feature_users (
          id SERIAL PRIMARY KEY,
          feature TEXT NOT NULL,
          username TEXT,
          email TEXT,
          display_name TEXT,
          added_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_magapp_feature_users_email ON magapp.feature_users(feature, LOWER(email)) WHERE email IS NOT NULL AND email <> ''`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_magapp_feature_users_username ON magapp.feature_users(feature, LOWER(username)) WHERE username IS NOT NULL AND username <> ''`);
    } catch (e) { console.error('[PG DB] magapp.feature_users:', e.message); }

    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_create_buttons BOOLEAN DEFAULT true`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_ideas BOOLEAN DEFAULT true`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_rencontres BOOLEAN DEFAULT true`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_library BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_consommables BOOLEAN DEFAULT true`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_chat_live BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_transcript_manager BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_parapheur BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_pdf_tools BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_tool_incident BOOLEAN DEFAULT true`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_tool_demande BOOLEAN DEFAULT true`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_tasks BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_notes BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_reunions BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_agent_search BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_virement_credits BOOLEAN DEFAULT false`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_mes_factures BOOLEAN DEFAULT false`);
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_entretiens_pro BOOLEAN DEFAULT false`);
      // SDSI (ateliers du Schéma Directeur des SI) : application externe, BETA tant que décoché
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_sdsi BOOLEAN DEFAULT false`);
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_datagouv BOOLEAN DEFAULT false`);
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_assistant_finances BOOLEAN DEFAULT false`);
      // Del-Ivry : ménage et RGPD de la boîte mail, du poste et du lecteur I: (BETA tant que décoché)
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_del_ivry BOOLEAN DEFAULT false`);
      // « Mes congés » (VibeCongés) : décoché = agents BETA seulement ; dans tous les cas, seulement les agents qui ont une fiche de congés.
      await client.query(`ALTER TABLE magapp.settings ADD COLUMN IF NOT EXISTS show_mes_conges BOOLEAN DEFAULT false`);
      // Assistant finances : consignes données par les agents (« Éduquer l'IA »)
      await client.query('CREATE SCHEMA IF NOT EXISTS finance');
      await client.query(`CREATE TABLE IF NOT EXISTS finance.assistant_regles (
          id SERIAL PRIMARY KEY, username TEXT NOT NULL, texte TEXT NOT NULL, commune BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ DEFAULT now())`);
    } catch (e) {}

    // Del-Ivry : date et chiffres de la dernière analyse de la boîte mail de chaque agent (des compteurs, jamais d'expéditeur ni d'objet)
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS magapp.del_ivry_mail (username TEXT NOT NULL, nature TEXT NOT NULL, fin TIMESTAMPTZ NOT NULL, chiffres JSONB NOT NULL DEFAULT '{}', PRIMARY KEY (username, nature))`);
    } catch (e) { console.error('[DEL-IVRY] table del_ivry_mail :', e.message); }
    // Del-Ivry : bilan chiffré de la dernière analyse de chaque poste (C: = « poste », lecteur I: = « i »), pour l'accès DPO / RSSI.
    // Seulement des nombres (place, doublons, documents à surveiller par niveau et par type) : jamais de nom de fichier.
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS magapp.del_ivry_postes (
          poste TEXT NOT NULL, cible TEXT NOT NULL, username TEXT, email TEXT, fin TIMESTAMPTZ NOT NULL,
          chiffres JSONB NOT NULL DEFAULT '{}', recu TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (poste, cible))`);
    } catch (e) { console.error('[DEL-IVRY] table del_ivry_postes :', e.message); }

    // Application mise en avant (bannière en tête du magasin, /admin/magapp > Paramètres)
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS magapp.promotion (
          id INTEGER PRIMARY KEY,
          enabled BOOLEAN DEFAULT false,
          url TEXT DEFAULT '',
          badge TEXT DEFAULT '',
          title TEXT DEFAULT '',
          text TEXT DEFAULT '',
          cta TEXT DEFAULT 'Découvrir',
          until_date DATE,
          logo_b64 TEXT,
          logo_mime VARCHAR(100),
          logo_version BIGINT DEFAULT 0
        )
      `);
      await client.query(`ALTER TABLE magapp.promotion ADD COLUMN IF NOT EXISTS logo_b64 TEXT`);
      await client.query(`INSERT INTO magapp.promotion (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
    } catch (e) { console.error('[MAGAPP] promotion schema:', e.message); }

    // Guide de survie du numérique : fichier PDF courant (une seule ligne).
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS magapp.guide (
          id INTEGER PRIMARY KEY,
          file_path TEXT NOT NULL,
          file_name TEXT,
          size INTEGER,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          updated_by TEXT
        )
      `);
    } catch (e) { console.error('[MAGAPP] guide schema:', e.message); }
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS magapp.guide_ratings (
          username TEXT PRIMARY KEY,
          rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 4),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      // L'application ouvre désormais la visionneuse (sommaire fixe) au lieu du PDF brut.
      await client.query("UPDATE magapp.apps SET url = '/api/magapp/guide/viewer' WHERE url = '/api/magapp/guide/pdf'");
      // Nouvelle icône : l'adresse change pour passer outre le cache des navigateurs.
      await client.query("UPDATE magapp.apps SET icon = '/img/guide-survie-numerique.png?v=2' WHERE icon = '/img/guide-survie-numerique.png'");
    } catch (e) { console.error('[MAGAPP] guide ratings schema:', e.message); }

    // Bandeau d'actualité permanent du magasin (/admin/magapp > Paramètres)
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS magapp.news_banner (
          id INTEGER PRIMARY KEY,
          enabled BOOLEAN DEFAULT false,
          message TEXT DEFAULT '',
          link_url TEXT DEFAULT '',
          link_label TEXT DEFAULT '',
          level VARCHAR(20) DEFAULT 'info',
          scrolling BOOLEAN DEFAULT false,
          until_date DATE,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`ALTER TABLE magapp.news_banner ADD COLUMN IF NOT EXISTS height INTEGER DEFAULT 56`);
      // Forum de crise associé au bandeau : forum_id change à chaque « nouveau forum » (l'ancien est archivé)
      await client.query(`ALTER TABLE magapp.news_banner ADD COLUMN IF NOT EXISTS forum_enabled BOOLEAN DEFAULT false`);
      await client.query(`ALTER TABLE magapp.news_banner ADD COLUMN IF NOT EXISTS forum_locked BOOLEAN DEFAULT false`);
      await client.query(`ALTER TABLE magapp.news_banner ADD COLUMN IF NOT EXISTS forum_id INTEGER DEFAULT 1`);
      await client.query(`ALTER TABLE magapp.news_banner ADD COLUMN IF NOT EXISTS forum_title TEXT DEFAULT 'Forum de crise'`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS magapp.forum_posts (
          id SERIAL PRIMARY KEY,
          forum_id INTEGER NOT NULL,
          parent_id INTEGER REFERENCES magapp.forum_posts(id) ON DELETE CASCADE,
          author_username TEXT NOT NULL,
          author_name TEXT,
          is_staff BOOLEAN DEFAULT false,
          body TEXT NOT NULL,
          resolved BOOLEAN DEFAULT false,
          hidden BOOLEAN DEFAULT false,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_forum_posts_forum ON magapp.forum_posts(forum_id, parent_id)`);
      await client.query(`INSERT INTO magapp.news_banner (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
    } catch (e) { console.error('[MAGAPP] news_banner schema:', e.message); }

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.app_docs (
        id SERIAL PRIMARY KEY,
        app_id INTEGER NOT NULL REFERENCES magapp.apps(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT,
        doc_type VARCHAR(20) NOT NULL DEFAULT 'pdf',
        url TEXT NOT NULL,
        is_obsolete BOOLEAN DEFAULT FALSE,
        is_favorite BOOLEAN DEFAULT FALSE,
        is_technical BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try {
      await client.query(`ALTER TABLE magapp.app_docs ADD COLUMN IF NOT EXISTS description TEXT`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.app_docs ADD COLUMN IF NOT EXISTS is_technical BOOLEAN DEFAULT FALSE`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.apps ADD COLUMN IF NOT EXISTS project_manager_username VARCHAR(255) DEFAULT ''`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.apps ADD COLUMN IF NOT EXISTS project_manager_name VARCHAR(255) DEFAULT ''`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.apps ADD COLUMN IF NOT EXISTS dsi_only BOOLEAN DEFAULT FALSE`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE magapp.apps ADD COLUMN IF NOT EXISTS url_test VARCHAR(1024) DEFAULT ''`);
    } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.doc_interactions (
        id SERIAL PRIMARY KEY,
        doc_id INTEGER NOT NULL REFERENCES magapp.app_docs(id) ON DELETE CASCADE,
        username VARCHAR(255) NOT NULL,
        interaction_type VARCHAR(20) NOT NULL DEFAULT 'view',
        rating INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      INSERT INTO magapp.settings (id, show_tickets, show_subscriptions, show_health_check, show_create_buttons, show_ideas, show_rencontres, show_consommables)
      VALUES (1, true, true, true, true, true, true, true)
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS magapp.maintenances (
        id SERIAL PRIMARY KEY,
        app_id INTEGER NOT NULL REFERENCES magapp.apps(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        description TEXT DEFAULT '',
        severity VARCHAR(10) NOT NULL DEFAULT 'mineure',
        has_interruption BOOLEAN DEFAULT false,
        start_date TIMESTAMP NOT NULL,
        end_date TIMESTAMP NOT NULL,
        created_by VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      -- Convert existing dates from local time (Europe/Paris) to UTC if they look like local time
      UPDATE magapp.maintenances
        SET start_date = start_date AT TIME ZONE 'Europe/Paris' AT TIME ZONE 'UTC',
            end_date = end_date AT TIME ZONE 'Europe/Paris' AT TIME ZONE 'UTC'
        WHERE EXTRACT(HOUR FROM start_date) >= 12;

      CREATE TABLE IF NOT EXISTS magapp.maintenance_attachments (
        id SERIAL PRIMARY KEY,
        maintenance_id INTEGER NOT NULL REFERENCES magapp.maintenances(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        original_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_size INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.sync_logs (
        id SERIAL PRIMARY KEY,
        sync_type VARCHAR(50) NOT NULL,
        sync_mode VARCHAR(20) NOT NULL,
        triggered_by VARCHAR(255) DEFAULT 'system',
        status VARCHAR(20) NOT NULL,
        total_tickets INTEGER DEFAULT 0,
        processed_tickets INTEGER DEFAULT 0,
        error_message TEXT,
        started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        completed_at TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.ticket_followups (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        content TEXT,
        content_hash VARCHAR(32),
        author_name VARCHAR(255),
        author_email VARCHAR(255),
        is_private INTEGER DEFAULT 0,
        date_creation TIMESTAMP,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ticket_id, content_hash, date_creation)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.ticket_tasks (
        id SERIAL PRIMARY KEY,
        glpi_task_id INTEGER NOT NULL UNIQUE,
        ticket_id INTEGER NOT NULL,
        content TEXT,
        state SMALLINT DEFAULT 0,
        tech_name VARCHAR(255),
        begin_date TIMESTAMP,
        end_date TIMESTAMP,
        actiontime INTEGER DEFAULT 0,
        is_private SMALLINT DEFAULT 0,
        date_creation TIMESTAMP,
        date_mod TIMESTAMP,
        last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try {
      await client.query(`ALTER TABLE glpi.ticket_followups ADD COLUMN IF NOT EXISTS content_hash VARCHAR(32)`);
      await client.query(`UPDATE glpi.ticket_followups SET content_hash = md5(content) WHERE content_hash IS NULL AND content IS NOT NULL`);
      await client.query(`ALTER TABLE glpi.ticket_followups DROP CONSTRAINT IF EXISTS ticket_followups_ticket_id_content_date_creation_key`);
      await client.query(`
        ALTER TABLE glpi.ticket_followups
        ADD CONSTRAINT ticket_followups_ticket_id_content_hash_date_creation_key
        UNIQUE (ticket_id, content_hash, date_creation)
      `);
    } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS glpi.scheduled_syncs (
        id SERIAL PRIMARY KEY,
        sync_type VARCHAR(50) NOT NULL,
        sync_mode VARCHAR(20) NOT NULL,
        frequency_type VARCHAR(20) NOT NULL DEFAULT 'minutes',
        frequency_value INTEGER NOT NULL DEFAULT 60,
        execution_time VARCHAR(5) DEFAULT '00:00',
        is_enabled INTEGER DEFAULT 1,
        last_run TIMESTAMP,
        next_run TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try {
      await client.query(`ALTER TABLE glpi.scheduled_syncs ADD COLUMN IF NOT EXISTS execution_time VARCHAR(5) DEFAULT '00:00'`);
    } catch (e) {}

    await client.query('CREATE SCHEMA IF NOT EXISTS hub_rencontres;');

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.rencontres_reunions (
        id SERIAL PRIMARY KEY,
        titre TEXT NOT NULL,
        date_reunion TIMESTAMP,
        annee INTEGER,
        lieu TEXT,
        description TEXT,
        releve_decision TEXT,
        liste_taches TEXT,
        statut TEXT DEFAULT 'planifiée',
        created_by TEXT,
        source TEXT DEFAULT 'rencontres_budgetaires',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_reunions ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'rencontres_budgetaires'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.reunion_participants ADD COLUMN IF NOT EXISTS commentaire TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.reunion_participants ADD COLUMN IF NOT EXISTS organisme TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.reunion_participants ADD COLUMN IF NOT EXISTS fonction TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_reunions ADD COLUMN IF NOT EXISTS duree_minutes INTEGER DEFAULT 60`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_reunions ADD COLUMN IF NOT EXISTS ordre_du_jour TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_reunions ADD COLUMN IF NOT EXISTS outlook_event_id TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_reunions ADD COLUMN IF NOT EXISTS outlook_web_link TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_reunions ADD COLUMN IF NOT EXISTS teams_join_url TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.encadrants ADD COLUMN IF NOT EXISTS telephone_perso VARCHAR(30)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.encadrants ADD COLUMN IF NOT EXISTS ad_username VARCHAR(100)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.encadrants ADD COLUMN IF NOT EXISTS email_override VARCHAR(255)`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.rencontres_budgetaires (
        id SERIAL PRIMARY KEY,
        titre TEXT NOT NULL,
        direction TEXT NOT NULL,
        service TEXT,
        date_reunion TIMESTAMP,
        annee INTEGER,
        type TEXT,
        description TEXT,
        cout_ttc NUMERIC,
        arbitrage TEXT,
        responsable_dsi TEXT,
        ticket_glpi TEXT,
        lien_reference TEXT,
        statut TEXT DEFAULT 'planifiée',
        commentaires TEXT,
        suivi TEXT,
        reunion_id INTEGER REFERENCES hub_rencontres.rencontres_reunions(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.rencontres_participants (
        id SERIAL PRIMARY KEY,
        rencontre_id INTEGER NOT NULL REFERENCES hub_rencontres.rencontres_budgetaires(id) ON DELETE CASCADE,
        nom TEXT,
        role TEXT,
        email TEXT,
        statut TEXT DEFAULT 'en attente'
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.rencontres_suivi (
        id SERIAL PRIMARY KEY,
        rencontre_id INTEGER NOT NULL REFERENCES hub_rencontres.rencontres_budgetaires(id) ON DELETE CASCADE,
        action_item TEXT,
        responsable TEXT,
        date_echeance DATE,
        statut TEXT DEFAULT 'en cours',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.direction_emails (
        id SERIAL PRIMARY KEY,
        direction TEXT NOT NULL,
        service TEXT,
        email TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(direction, service, email)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.reunion_participants (
        id SERIAL PRIMARY KEY,
        reunion_id INTEGER NOT NULL REFERENCES hub_rencontres.rencontres_reunions(id) ON DELETE CASCADE,
        nom TEXT NOT NULL,
        prenom TEXT,
        email TEXT,
        service TEXT,
        direction TEXT,
        type_presence TEXT DEFAULT 'metier',
        statut_presence TEXT DEFAULT 'present',
        ad_username TEXT,
        commentaire TEXT,
        organisme TEXT,
        fonction TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Annuaire des intervenants externes (réutilisés d'une réunion à l'autre : saisie assistée)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.intervenants_externes (
        id SERIAL PRIMARY KEY,
        nom TEXT NOT NULL,
        prenom TEXT,
        email TEXT,
        organisme TEXT,
        fonction TEXT,
        created_by TEXT,
        usage_count INTEGER DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_intervenants_ext_nom ON hub_rencontres.intervenants_externes (LOWER(nom));`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.reunion_attachments (
        id SERIAL PRIMARY KEY,
        reunion_id INTEGER NOT NULL REFERENCES hub_rencontres.rencontres_reunions(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        original_name TEXT NOT NULL,
        mimetype TEXT,
        size INTEGER,
        uploaded_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Stockage partagé : chemin "storage/reunions/<id>/<f>" + flag "fichier perdu".
    try { await client.query(`ALTER TABLE hub_rencontres.reunion_attachments ADD COLUMN IF NOT EXISTS file_path TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.reunion_attachments ADD COLUMN IF NOT EXISTS file_missing BOOLEAN DEFAULT FALSE`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.revues (
        id SERIAL PRIMARY KEY,
        titre TEXT NOT NULL,
        date_revue TIMESTAMP,
        lieu TEXT,
        statut TEXT DEFAULT 'planifiée',
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.revue_projets (
        id SERIAL PRIMARY KEY,
        revue_id INTEGER NOT NULL REFERENCES hub_rencontres.revues(id) ON DELETE CASCADE,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        commentaire TEXT,
        previous_revue_id INTEGER REFERENCES hub_rencontres.revues(id) ON DELETE SET NULL,
        UNIQUE(revue_id, projet_id)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.revue_participants (
        id SERIAL PRIMARY KEY,
        revue_id INTEGER NOT NULL REFERENCES hub_rencontres.revues(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        display_name TEXT,
        statut_presence TEXT DEFAULT 'present',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Observateurs : reçoivent l'email de confirmation d'une revue sans être
    // nécessairement des participants (ex: hiérarchie tenue informée).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.revue_observers (
        id SERIAL PRIMARY KEY,
        revue_id INTEGER NOT NULL REFERENCES hub_rencontres.revues(id) ON DELETE CASCADE,
        username TEXT,
        display_name TEXT,
        email TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_rencontres.revue_taches (
        id SERIAL PRIMARY KEY,
        revue_id INTEGER NOT NULL REFERENCES hub_rencontres.revues(id) ON DELETE CASCADE,
        revue_projet_id INTEGER NOT NULL REFERENCES hub_rencontres.revue_projets(id) ON DELETE CASCADE,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        titre TEXT NOT NULL,
        statut TEXT DEFAULT 'a_faire',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try { await client.query(`ALTER TABLE hub_rencontres.revue_taches ADD COLUMN IF NOT EXISTS responsable TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.revue_taches ADD COLUMN IF NOT EXISTS echeance DATE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_rencontres.revue_taches ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '[]'`); } catch (e) {}

    await client.query(`CREATE INDEX IF NOT EXISTS idx_revues_date ON hub_rencontres.revues(date_revue);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_revue_projets_revue ON hub_rencontres.revue_projets(revue_id);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_revue_projets_projet ON hub_rencontres.revue_projets(projet_id);`);

    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_budgetaires ADD COLUMN IF NOT EXISTS annee_validation INTEGER`); } catch (e) {}
    // Charge CP (chef de projet) : faible (1-3 j) / moyenne (4-10 j) / forte (> 10 j)
    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_budgetaires ADD COLUMN IF NOT EXISTS charge_cp TEXT`); } catch (e) {}
    // Chef de projet pressenti (username, parmi projets.chef_projet_services)
    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_budgetaires ADD COLUMN IF NOT EXISTS cp_presenti TEXT`); } catch (e) {}
    // Projet lié à la demande (projets.projets.id) ; le CP pressenti devient le chef de projet du projet
    try { await client.query(`ALTER TABLE hub_rencontres.rencontres_budgetaires ADD COLUMN IF NOT EXISTS projet_id INTEGER`); } catch (e) {}
    // Utilisateur de référence (recherché dans l'AD) : demandeur des tickets créés depuis la demande
    for (const col of ['user_ref_username', 'user_ref_name', 'user_ref_email']) {
      try { await client.query(`ALTER TABLE hub_rencontres.rencontres_budgetaires ADD COLUMN IF NOT EXISTS ${col} TEXT`); } catch (e) {}
    }
    // Fusion « commentaires » → « suivi » (idempotent : commentaires est vidé après report)
    try {
      await client.query(`UPDATE hub_rencontres.rencontres_budgetaires
        SET suivi = CASE WHEN COALESCE(TRIM(suivi), '') = '' THEN commentaires ELSE suivi || E'\\n' || commentaires END,
            commentaires = NULL
        WHERE COALESCE(TRIM(commentaires), '') <> ''`);
    } catch (e) { console.error('Migration commentaires→suivi (rencontres):', e.message); }
    await client.query(`CREATE INDEX IF NOT EXISTS idx_rb_direction ON hub_rencontres.rencontres_budgetaires(direction);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_rb_annee ON hub_rencontres.rencontres_budgetaires(annee);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_rb_statut ON hub_rencontres.rencontres_budgetaires(statut);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_de_direction ON hub_rencontres.direction_emails(direction);`);

    // ============================================
    // PROJETS - Gestion de portefeuille projets
    // ============================================
    await client.query('CREATE SCHEMA IF NOT EXISTS projets;');

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projets (
        id SERIAL PRIMARY KEY,
        code TEXT UNIQUE,
        titre TEXT NOT NULL,
        description TEXT,
        niveau_projet TEXT DEFAULT 'standard',
        statut TEXT DEFAULT 'idee',
        statut_precedent TEXT,
        service_pilote TEXT NOT NULL,
        commanditaire_username TEXT,
        chef_projet_username TEXT,
        responsable_dsi_username TEXT,
        representant_metier_username TEXT,
        dpo_username TEXT,
        date_debut_prevue TEXT,
        date_fin_prevue TEXT,
        date_debut_reelle TEXT,
        date_fin_reelle TEXT,
        priorite INTEGER DEFAULT 0,
        score_total NUMERIC DEFAULT 0,
        avancement NUMERIC DEFAULT 0,
        risque_global TEXT,
        satisfaction_metier INTEGER,
        benefices_attendus TEXT,
        benefices_realises TEXT,
        notes_internes TEXT,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        date_modification TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_by_username TEXT,
        modified_by_username TEXT
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_services (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        service_code TEXT NOT NULL,
        UNIQUE(projet_id, service_code)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_roles (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        role TEXT NOT NULL,
        display_name TEXT,
        email TEXT,
        date_ajout TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        ajoute_par_username TEXT,
        UNIQUE(projet_id, username, role)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_visibilite (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        display_name TEXT,
        UNIQUE(projet_id, username)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_transitions (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        statut_avant TEXT NOT NULL,
        statut_apres TEXT NOT NULL,
        date_transition TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        username TEXT NOT NULL,
        commentaire TEXT
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_documents (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        type_documentaire TEXT NOT NULL,
        phase_concernee TEXT,
        description TEXT,
        est_attendu INTEGER DEFAULT 0,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_by_username TEXT
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_versions_document (
        id SERIAL PRIMARY KEY,
        document_id INTEGER NOT NULL REFERENCES projets.projet_documents(id) ON DELETE CASCADE,
        version TEXT NOT NULL,
        fichier_nom TEXT NOT NULL,
        fichier_original TEXT NOT NULL,
        fichier_taille INTEGER,
        fichier_type TEXT,
        commentaire TEXT,
        est_version_courante INTEGER DEFAULT 1,
        date_depot TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        depose_par_username TEXT
      );
    `);
    // Stockage partagé : chemin "storage/projets/<doc>/<f>" + flag "fichier perdu".
    try { await client.query(`ALTER TABLE projets.projet_versions_document ADD COLUMN IF NOT EXISTS file_path TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE projets.projet_versions_document ADD COLUMN IF NOT EXISTS file_missing BOOLEAN DEFAULT FALSE`); } catch (e) {}

    // ── Base documentaire "explorateur" (dossiers/sous-dossiers, typage libre) ──
    // Calquée sur le module Documents de l'appli mandat (C:\dev\mandat) : ajoutée
    // À CÔTÉ de projet_documents/projet_versions_document existants, jamais à leur
    // place — un document créé par l'ancien système (type_documentaire) reste
    // visible dans le nouvel explorateur (folder_id NULL = racine), rien n'est
    // supprimé ni migré de force.
    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_folders (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        parent_id INTEGER REFERENCES projets.projet_folders(id) ON DELETE CASCADE,
        nom TEXT NOT NULL,
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_folders_projet ON projets.projet_folders(projet_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_folders_parent ON projets.projet_folders(parent_id);');

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_metadata_fields (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        cle TEXT NOT NULL,
        libelle TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'texte',
        options JSONB,
        ordre INTEGER DEFAULT 0,
        UNIQUE(projet_id, cle)
      );
    `);

    try { await client.query(`ALTER TABLE projets.projet_documents ADD COLUMN IF NOT EXISTS folder_id INTEGER REFERENCES projets.projet_folders(id) ON DELETE CASCADE`); } catch (e) {}
    try { await client.query(`ALTER TABLE projets.projet_documents ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb`); } catch (e) {}
    try { await client.query(`ALTER TABLE projets.projet_documents ADD COLUMN IF NOT EXISTS display_name TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE projets.projet_documents ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP`); } catch (e) {}
    try { await client.query(`ALTER TABLE projets.projet_documents ADD COLUMN IF NOT EXISTS deleted_by TEXT`); } catch (e) {}
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_documents_folder ON projets.projet_documents(folder_id);');

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_scores (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        critere TEXT NOT NULL,
        note INTEGER NOT NULL CHECK(note >= 1 AND note <= 5),
        justification TEXT,
        date_notation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        note_par_username TEXT,
        UNIQUE(projet_id, critere)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_scoring_config (
        id SERIAL PRIMARY KEY,
        critere TEXT UNIQUE NOT NULL,
        label TEXT NOT NULL,
        poids INTEGER NOT NULL DEFAULT 10,
        actif INTEGER DEFAULT 1,
        ordre INTEGER DEFAULT 0
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_reunions (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        reunion_id INTEGER NOT NULL,
        type_gouvernance TEXT,
        UNIQUE(projet_id, reunion_id)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_journal (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        type_entree TEXT NOT NULL,
        message TEXT NOT NULL,
        details TEXT,
        username TEXT NOT NULL,
        date_entree TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_indicateurs (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        type_indicateur TEXT NOT NULL,
        valeur TEXT,
        date_saisie TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        saisi_par_username TEXT,
        commentaire TEXT
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_notifications (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        destinataire_username TEXT NOT NULL,
        type_notification TEXT NOT NULL,
        message TEXT,
        envoye INTEGER DEFAULT 0,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        date_envoi TIMESTAMP,
        erreur TEXT
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_types_documentaires (
        id SERIAL PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        label TEXT NOT NULL,
        phase_concernee TEXT,
        obligatoire INTEGER DEFAULT 0,
        ordre INTEGER DEFAULT 0,
        actif INTEGER DEFAULT 1
      );
    `);

    // Processus de clôture d'un projet : points vérifiés par le chef de projet, commentaire et compte rendu de la réunion de clôture
    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_cloture (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL UNIQUE,
        documentation_ok INTEGER DEFAULT 0,
        reunion_ok INTEGER DEFAULT 0,
        exploitation_ok INTEGER DEFAULT 0,
        commentaire TEXT,
        cr_document_id INTEGER,
        modifie_par_username TEXT,
        date_modification TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        valide_par_username TEXT,
        date_validation TIMESTAMP
      );
    `);

    // Index
    // Archivage des projets terminés (masqués de la liste, consultables dans « Archives »)
    try { await client.query(`ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS date_archivage TIMESTAMP`); } catch (e) { console.error('Migration date_archivage (projets):', e.message); }
    try { await client.query(`ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS archive_par_username TEXT`); } catch (e) { console.error('Migration archive_par_username (projets):', e.message); }

    await client.query('CREATE INDEX IF NOT EXISTS idx_projets_statut ON projets.projets(statut);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projets_service_pilote ON projets.projets(service_pilote);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projets_priorite ON projets.projets(priorite);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projets_score ON projets.projets(score_total);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_roles_user ON projets.projet_roles(projet_id, username);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_journal_p ON projets.projet_journal(projet_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_documents_p ON projets.projet_documents(projet_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_scores_p ON projets.projet_scores(projet_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_visibilite_u ON projets.projet_visibilite(projet_id, username);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_notif_dest ON projets.projet_notifications(destinataire_username, envoye);');

    // Migration: Ajouter colonne meteo
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='meteo') THEN
            ALTER TABLE projets.projets ADD COLUMN meteo TEXT DEFAULT 'neutre';
          END IF;
        END $$;
      `);
    } catch (e) {}

    // Migration: colonnes est_contractuel et url dans projet_documents
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projet_documents' AND column_name='est_contractuel') THEN
            ALTER TABLE projets.projet_documents ADD COLUMN est_contractuel INTEGER DEFAULT 0;
          END IF;
        END $$;
      `);
    } catch (e) {}
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projet_documents' AND column_name='url') THEN
            ALTER TABLE projets.projet_documents ADD COLUMN url TEXT;
          END IF;
        END $$;
      `);
    } catch (e) {}
    // Migration: colonne type_vrac pour distinguer les documents en vrac
    // ============================================
    // TRANSCRIPT - Gestion des transcripts
    // ============================================
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.meetings (
        id SERIAL PRIMARY KEY,
        title TEXT,
        summary TEXT,
        meeting_date TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.cues (
        id SERIAL PRIMARY KEY,
        meeting_id INTEGER REFERENCES transcript.meetings(id) ON DELETE CASCADE,
        speaker_name TEXT,
        speaker_username TEXT,
        speaker_email TEXT,
        start_seconds REAL,
        text TEXT
      );
    `);
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='meeting_date') THEN
            ALTER TABLE transcript.meetings ADD COLUMN meeting_date TIMESTAMP;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='cues' AND column_name='speaker_username') THEN
            ALTER TABLE transcript.cues ADD COLUMN speaker_username TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='cues' AND column_name='speaker_email') THEN
            ALTER TABLE transcript.cues ADD COLUMN speaker_email TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='reunion_id') THEN
            ALTER TABLE transcript.meetings ADD COLUMN reunion_id INTEGER;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='source') THEN
            ALTER TABLE transcript.meetings ADD COLUMN source TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='teams_transcript_id') THEN
            ALTER TABLE transcript.meetings ADD COLUMN teams_transcript_id TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='owner_username') THEN
            ALTER TABLE transcript.meetings ADD COLUMN owner_username TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='summary_requester') THEN
            ALTER TABLE transcript.meetings ADD COLUMN summary_requester TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='summary_model') THEN
            ALTER TABLE transcript.meetings ADD COLUMN summary_model TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='summary_requested_at') THEN
            ALTER TABLE transcript.meetings ADD COLUMN summary_requested_at TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='summary_duration_ms') THEN
            ALTER TABLE transcript.meetings ADD COLUMN summary_duration_ms INTEGER;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='summary_edited_by') THEN
            ALTER TABLE transcript.meetings ADD COLUMN summary_edited_by TEXT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='summary_edited_at') THEN
            ALTER TABLE transcript.meetings ADD COLUMN summary_edited_at TEXT;
          END IF;
          -- Historique fusionné des amendements (JSON : liste de spans {text,
          -- type, color, author, at}) — permet d'afficher TOUS les amendements
          -- en un seul contenu, chacun coloré par son auteur, plutôt qu'un
          -- diff isolé par amendement (cf. transcriptmanager.controller.js).
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='summary_annotated_spans') THEN
            ALTER TABLE transcript.meetings ADD COLUMN summary_annotated_spans TEXT;
          END IF;
          -- Mode de tenue de la réunion : 'physique' | 'distanciel'.
          -- Règle métier : un transcript qui ne contient qu'UN SEUL locuteur
          -- (celui qui a lancé l'enregistrement Teams) correspond à une réunion
          -- tenue en présentiel — le micro unique a capté la salle entière.
          -- Renseigné au traitement des cues et utilisé pour choisir le prompt
          -- IA d'analyse adapté (cf. transcriptmanager.controller.js).
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='transcript' AND table_name='meetings' AND column_name='meeting_mode') THEN
            ALTER TABLE transcript.meetings ADD COLUMN meeting_mode TEXT;
          END IF;
        END $$;
      `);
    } catch (e) {
        console.error('Error migrating transcript tables:', e.message);
    }
    try {
      // Import idempotent des transcripts Teams : un transcript Graph = au plus
      // un transcript AppDSI. L'index partiel permet plusieurs NULL (réunions
      // importées hors Teams) tout en forçant l'unicité des IDs Graph.
      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_transcript_meetings_teams_transcript_id
        ON transcript.meetings (teams_transcript_id) WHERE teams_transcript_id IS NOT NULL;
      `);
    } catch (e) {
        console.error('Error creating unique index on transcript.meetings.teams_transcript_id:', e.message);
    }
    // Participants d'une réunion : permet à tout agent présent (y compris via
    // le Magasin d'applications) de consulter un transcript importé par un
    // autre participant. Rempli à l'import Teams avec les emails des invités.
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.meeting_participants (
        id SERIAL PRIMARY KEY,
        meeting_id INTEGER NOT NULL REFERENCES transcript.meetings(id) ON DELETE CASCADE,
        email TEXT,
        username TEXT,
        name TEXT,
        fonction TEXT,
        direction TEXT,
        service TEXT
      );
    `);
    try {
      await client.query(`ALTER TABLE transcript.meeting_participants ADD COLUMN IF NOT EXISTS fonction TEXT`);
      await client.query(`ALTER TABLE transcript.meeting_participants ADD COLUMN IF NOT EXISTS direction TEXT`);
      await client.query(`ALTER TABLE transcript.meeting_participants ADD COLUMN IF NOT EXISTS service TEXT`);
    } catch (e) {
        console.error('Error migrating transcript.meeting_participants columns:', e.message);
    }
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_transcript_meeting_participants_meeting ON transcript.meeting_participants (meeting_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_transcript_meeting_participants_email ON transcript.meeting_participants (LOWER(email))`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_transcript_meeting_participants_username ON transcript.meeting_participants (LOWER(username))`);
    } catch (e) {
        console.error('Error creating transcript.meeting_participants indexes:', e.message);
    }
    // Journal des envois du compte rendu (résumé) par mail : date/heure,
    // expéditeur et destinataires.
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.summary_sends (
        id SERIAL PRIMARY KEY,
        meeting_id INTEGER NOT NULL REFERENCES transcript.meetings(id) ON DELETE CASCADE,
        sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        sent_by TEXT,
        recipients TEXT,
        sent_count INTEGER DEFAULT 0,
        failed_count INTEGER DEFAULT 0
      );
    `);
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_transcript_summary_sends_meeting ON transcript.summary_sends (meeting_id)`);
    } catch (e) {
        console.error('Error creating transcript.summary_sends index:', e.message);
    }
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.tasks (
        id SERIAL PRIMARY KEY,
        meeting_id INTEGER REFERENCES transcript.meetings(id) ON DELETE CASCADE,
        description TEXT,
        assignee TEXT,
        requester TEXT,
        deadline TEXT,
        is_completed INTEGER DEFAULT 0,
        origin TEXT,
        start_seconds REAL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try {
      // Rapprochement automatique du champ "assignee" (nom libre renvoyé par
      // l'IA) avec un agent hub_calendrier.agents_dsi (cf. transcriptmanager
      // module + infra/name-match.js), et suivi de la conversion en tâche
      // applicative réelle (hub.user_tasks) après validation utilisateur.
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS assignee_username TEXT`);
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS assignee_match_score NUMERIC`);
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS app_task_id INTEGER`);
      // Attribution + suppression douce (jamais de suppression définitive,
      // cf. convention tickets) : qui a ajouté/retiré la tâche, et avec quelle
      // couleur d'amendeur (cf. transcript.amenders).
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS added_by_username TEXT`);
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS added_by_name TEXT`);
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS added_by_color TEXT`);
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP`);
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS deleted_by_username TEXT`);
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS deleted_by_name TEXT`);
      await client.query(`ALTER TABLE transcript.tasks ADD COLUMN IF NOT EXISTS deleted_by_color TEXT`);
    } catch (e) {
        console.error('Error migrating transcript.tasks columns:', e.message);
    }

    // Attribution de couleur stable par personne et par réunion (amendement du
    // CR — tâches manuelles et modifications de texte). Une couleur assignée
    // à la première intervention et réutilisée ensuite (cf.
    // getOrAssignAmenderColor dans transcriptmanager.controller.js).
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.amenders (
        id SERIAL PRIMARY KEY,
        meeting_id INTEGER NOT NULL REFERENCES transcript.meetings(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        email TEXT,
        name TEXT,
        color TEXT NOT NULL,
        first_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (meeting_id, username)
      );
    `);
    try {
      // Brouillon d'amendement du résumé, privé à l'amendeur : rempli par
      // « Enregistrer en brouillon » (on annule l'envoi), vidé dès que ses
      // amendements sont réellement validés (cf. amendSummary).
      await client.query(`ALTER TABLE transcript.amenders ADD COLUMN IF NOT EXISTS draft_text TEXT`);
      await client.query(`ALTER TABLE transcript.amenders ADD COLUMN IF NOT EXISTS draft_updated_at TIMESTAMP`);
    } catch (e) {
      console.error('Error migrating transcript.amenders columns:', e.message);
    }

    // Historique figé des amendements de texte du résumé : une ligne par
    // validation, avec le fragment HTML (ins/del colorés) de CE changement
    // précis — jamais recalculé après coup, donc toujours correct même si le
    // texte a encore changé depuis.
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.summary_amendments (
        id SERIAL PRIMARY KEY,
        meeting_id INTEGER NOT NULL REFERENCES transcript.meetings(id) ON DELETE CASCADE,
        username TEXT,
        name TEXT,
        email TEXT,
        color TEXT,
        diff_html TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_transcript_summary_amendments_meeting ON transcript.summary_amendments (meeting_id)`);
    // Destinataires de la diffusion automatique déclenchée PAR cet amendement (distinct de
    // transcript.summary_sends, qui journalise les envois sans lien vers l'amendement à
    // l'origine) — alimente le méta affiché sous chaque amendement ("Envoyé à X en interne et Y
    // en externe", noms/emails en infobulle). NULL pour les amendements antérieurs à cette
    // colonne, ou n'ayant déclenché aucun envoi (aucun destinataire connu à ce moment).
    try {
      await client.query(`
        ALTER TABLE transcript.summary_amendments
          ADD COLUMN IF NOT EXISTS recipients_json TEXT,
          ADD COLUMN IF NOT EXISTS recipients_internal_count INTEGER,
          ADD COLUMN IF NOT EXISTS recipients_external_count INTEGER
      `);
    } catch (e) {
      console.log('[PG DB] Migration transcript.summary_amendments recipients columns:', e.message);
    }
    // Pièces jointes des réunions (Transcript Manager) — fichiers stockés via
    // shared/storage.js (racine GED `<root>/transcript/<meeting_id>/...`) et
    // double-écriture hub_docs (viewer central / GED).
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.meeting_attachments (
        id SERIAL PRIMARY KEY,
        meeting_id INTEGER NOT NULL REFERENCES transcript.meetings(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        original_name TEXT NOT NULL,
        mimetype TEXT,
        size INTEGER,
        uploaded_by TEXT,
        file_path TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS transcript.settings (
        id SERIAL PRIMARY KEY,
        setting_key TEXT UNIQUE,
        setting_value TEXT,
        description TEXT
      );
    `);
    await client.query(`
      INSERT INTO transcript.settings (setting_key, setting_value, description)
      VALUES 
      ('groq_api_key', '', 'Clé API Groq pour les résumés'),
      ('ai_provider', 'groq', 'Fournisseur d''IA par défaut'),
      ('gemini_api_key', '', 'Clé API Google Gemini'),
      ('openrouter_api_key', '', 'Clé API OpenRouter'),
      ('anthropic_api_key', '', 'Clé API Anthropic'),
      ('ollama_host', 'http://localhost:11434', 'Hôte Ollama local'),
      ('anthropic_model', 'claude-3-5-sonnet-20240620', 'Modèle Anthropic par défaut')
      ON CONFLICT (setting_key) DO NOTHING;
    `);
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projet_documents' AND column_name='type_vrac') THEN
            ALTER TABLE projets.projet_documents ADD COLUMN type_vrac INTEGER DEFAULT 0;
          END IF;
        END $$;
      `);
    } catch (e) {}

    // Migration: colonnes dpd_requis et rssi_requis
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='dpd_requis') THEN
            ALTER TABLE projets.projets ADD COLUMN dpd_requis INTEGER DEFAULT 0;
          END IF;
        END $$;
      `);
    } catch (e) {}
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='rssi_requis') THEN
            ALTER TABLE projets.projets ADD COLUMN rssi_requis INTEGER DEFAULT 0;
          END IF;
        END $$;
      `);
    } catch (e) {}
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='chef_projet_metier_username') THEN
            ALTER TABLE projets.projets ADD COLUMN chef_projet_metier_username TEXT;
          END IF;
        END $$;
      `);
    } catch (e) {}
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projet_comites_membres' AND column_name='role') THEN
            ALTER TABLE projets.projet_comites_membres ADD COLUMN role TEXT;
          END IF;
        END $$;
      `);
    } catch (e) {}

    // Migration: colonnes display_name gouvernance
    try { await client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='commanditaire_display_name') THEN ALTER TABLE projets.projets ADD COLUMN commanditaire_display_name TEXT; END IF; END $$;`); } catch (e) {}
    try { await client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='chef_projet_display_name') THEN ALTER TABLE projets.projets ADD COLUMN chef_projet_display_name TEXT; END IF; END $$;`); } catch (e) {}
    try { await client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='chef_projet_metier_display_name') THEN ALTER TABLE projets.projets ADD COLUMN chef_projet_metier_display_name TEXT; END IF; END $$;`); } catch (e) {}
    // Migration: comite_id dans projet_reunions
    try { await client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projet_reunions' AND column_name='comite_id') THEN ALTER TABLE projets.projet_reunions ADD COLUMN comite_id INTEGER REFERENCES projets.projet_comites(id) ON DELETE SET NULL; END IF; END $$;`); } catch (e) {}
    // Migration: projet_parent_id
    try { await client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='projet_parent_id') THEN ALTER TABLE projets.projets ADD COLUMN projet_parent_id INTEGER REFERENCES projets.projets(id) ON DELETE SET NULL; END IF; END $$;`); } catch (e) {}
    // Migration: groupe_id dans projet_taches
    try { await client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projet_taches' AND column_name='groupe_id') THEN ALTER TABLE projets.projet_taches ADD COLUMN groupe_id INTEGER REFERENCES projets.projet_groupes_taches(id) ON DELETE SET NULL; END IF; END $$;`); } catch (e) {}
    // Migration: groupe_id dans projet_jalons
    try { await client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projet_jalons' AND column_name='groupe_id') THEN ALTER TABLE projets.projet_jalons ADD COLUMN groupe_id INTEGER REFERENCES projets.projet_groupes_taches(id) ON DELETE SET NULL; END IF; END $$;`); } catch (e) {}

    // ============================================
    // PROJETS - Planning / Tâches
    // ============================================
    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_taches (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        groupe_id INTEGER,
        titre TEXT NOT NULL,
        description TEXT,
        date_debut DATE,
        date_fin DATE,
        statut TEXT DEFAULT 'a_faire',
        responsable_username TEXT,
        couleur TEXT DEFAULT '#3b82f6',
        ordre INTEGER DEFAULT 0,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_groupes_taches (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        titre TEXT NOT NULL,
        couleur TEXT DEFAULT '#e2e8f0',
        ordre INTEGER DEFAULT 0,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_jalons (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        titre TEXT NOT NULL,
        description TEXT,
        date_jalon DATE NOT NULL,
        type TEXT DEFAULT 'jalon',
        atteint INTEGER DEFAULT 0,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_taches_p ON projets.projet_taches(projet_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_projet_jalons_p ON projets.projet_jalons(projet_id);');

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_favoris (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(projet_id, username)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_attendus (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        type_code TEXT NOT NULL,
        obligatoire INTEGER DEFAULT 0,
        phase_concernee TEXT,
        UNIQUE(projet_id, type_code)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_comites (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        nom TEXT NOT NULL,
        role TEXT,
        frequence TEXT,
        responsable_username TEXT,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_comites_membres (
        id SERIAL PRIMARY KEY,
        comite_id INTEGER NOT NULL REFERENCES projets.projet_comites(id) ON DELETE CASCADE,
        prenom TEXT,
        nom TEXT NOT NULL,
        email TEXT,
        societe TEXT,
        fonction TEXT,
        telephone TEXT,
        ad_username TEXT,
        date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_etapes (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        etape TEXT NOT NULL,
        actif INTEGER DEFAULT 1,
        ordre INTEGER DEFAULT 0,
        UNIQUE(projet_id, etape)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_applications (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        app_id INTEGER NOT NULL,
        UNIQUE(projet_id, app_id)
      );
    `);

    await client.query(`
      DROP TABLE IF EXISTS projets.projet_dependances CASCADE;
      CREATE TABLE IF NOT EXISTS projets.projet_dependances (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL CHECK(source_type IN ('tache','jalon')),
        source_id INTEGER NOT NULL,
        depend_type TEXT NOT NULL CHECK(depend_type IN ('tache','jalon')),
        depend_id INTEGER NOT NULL,
        UNIQUE(source_type, source_id, depend_type, depend_id)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.projet_taches_standalone (
        id SERIAL PRIMARY KEY,
        projet_id INTEGER NOT NULL REFERENCES projets.projets(id) ON DELETE CASCADE,
        tache TEXT NOT NULL,
        responsable TEXT,
        echeance DATE,
        statut TEXT DEFAULT 'a_faire',
        notes TEXT DEFAULT '[]',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Add notes column if missing (migration)
    try {
      await client.query(`ALTER TABLE projets.projet_taches_standalone ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '[]'`);
      await client.query(`ALTER TABLE projets.projet_taches_standalone ADD COLUMN IF NOT EXISTS rencontre_id INTEGER`);
    } catch (e) {}

    // Seed default scoring config
    const scoringCount = await client.query('SELECT COUNT(*) FROM projets.projet_scoring_config');
    if (parseInt(scoringCount.rows[0].count) === 0) {
      const defaultCriteria = [
        ['alignement_strategique', 'Alignement stratégique', 15],
        ['valeur_metier', 'Valeur métier / usagers', 15],
        ['obligation_reglementaire', 'Obligation réglementaire', 15],
        ['urgence', 'Urgence', 10],
        ['risque_si_non_realise', 'Risque si non réalisé', 10],
        ['faisabilite', 'Faisabilité', 10],
        ['dependances', 'Dépendances', 5],
        ['complexite', 'Complexité', 5],
        ['cout_estimatif', 'Coût estimatif', 5],
        ['impact_transverse', 'Impact transverse', 10]
      ];
      let critereOrdre = 0;
      for (const [critere, label, poids] of defaultCriteria) {
        await client.query(
          'INSERT INTO projets.projet_scoring_config (critere, label, poids, ordre) VALUES ($1, $2, $3, $4)',
          [critere, label, poids, critereOrdre++]
        );
      }
    }

    // Seed default document types
    const docTypeCount = await client.query('SELECT COUNT(*) FROM projets.projet_types_documentaires');
    if (parseInt(docTypeCount.rows[0].count) === 0) {
      const defaultTypes = [
        ['fiche_idee', 'Fiche idée', 'idee', 0],
        ['fiche_demande', 'Fiche de demande', 'demande_initiale', 1],
        ['charte_projet', 'Charte projet', 'etude_dsi', 1],
        ['note_arbitrage', "Note d'arbitrage", 'arbitrage', 1],
        ['plan_projet', 'Plan projet', 'planification', 1],
        ['plan_communication', 'Plan de communication', 'planification', 0],
        ['journal_projet', 'Journal projet', 'planification', 0],
        ['compte_rendu', 'Compte rendu / MOM', null, 0],
        ['va', 'VA', 'recette', 1],
        ['vsr', 'VSR', 'recette', 1],
        ['doc_fonctionnelle', 'Documentation fonctionnelle', null, 0],
        ['doc_technique', 'Documentation technique', null, 0],
        ['doc_exploitation', "Documentation d'exploitation", null, 0],
        ['doc_support', 'Documentation support', null, 0],
        ['bilan_cloture', 'Bilan de clôture', 'cloture', 1],
        ['autre', 'Autre pièce jointe', null, 0]
      ];
      let docOrdre = 0;
      for (const [code, label, phase, obligatoire] of defaultTypes) {
        await client.query(
          'INSERT INTO projets.projet_types_documentaires (code, label, phase_concernee, obligatoire, ordre) VALUES ($1, $2, $3, $4, $5)',
          [code, label, phase, obligatoire, docOrdre++]
        );
      }
    }

    // oracle_links - links between oracle data and operations
    await client.query(`
      CREATE TABLE IF NOT EXISTS oracle.oracle_links (
        id SERIAL PRIMARY KEY,
        target_table TEXT NOT NULL,
        target_id TEXT NOT NULL,
        operation_id INTEGER,
        app_id INTEGER,
        UNIQUE(target_table, target_id)
      )
    `);
    // Association d'une commande à un logiciel métier (magapp.apps)
    try { await client.query('ALTER TABLE oracle.oracle_links ADD COLUMN IF NOT EXISTS app_id INTEGER'); } catch (e) {}

    // operations - budget operations (mirror SQLite columns)
    await client.query(`
      CREATE TABLE IF NOT EXISTS oracle.operations (
        id SERIAL PRIMARY KEY,
        budget_id INTEGER,
        "Service" TEXT,
        "Service Complément" TEXT,
        "LIBELLE" TEXT,
        "MCO" TEXT,
        "C. Fonc." TEXT,
        "C. Nature" TEXT,
        "Montant prévu" NUMERIC DEFAULT 0,
        "Terminé" TEXT,
        "Commentaire" TEXT,
        used_amount NUMERIC DEFAULT 0,
        "Section" TEXT,
        exercice TEXT,
        CODE_FONCTION TEXT,
        montant_prevu NUMERIC DEFAULT 0
      )
    `);
    // "prev" : si actif, le reste à engager de cette opération (Montant prévu - used_amount) est
    // ajouté à la prévision budgétaire de l'année en cours dans /budget-prep, sur la ligne
    // correspondant à son service et sa nature (C. Nature).
    try { await client.query(`ALTER TABLE oracle.operations ADD COLUMN IF NOT EXISTS "prev" BOOLEAN DEFAULT false`); } catch (e) {}

    // Automatisation Oracle : garantit l'existence de la table et de la ligne
    // DELIB (les lignes RH/FINANCES proviennent de la migration 010).
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS oracle_automation_config (
          id SERIAL PRIMARY KEY,
          sync_type VARCHAR(50) NOT NULL UNIQUE,
          enabled BOOLEAN DEFAULT FALSE,
          frequency VARCHAR(50) DEFAULT 'daily',
          last_sync_at TIMESTAMP,
          next_sync_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS oracle_sync_logs (
          id SERIAL PRIMARY KEY,
          sync_type VARCHAR(50) NOT NULL,
          status VARCHAR(20) NOT NULL,
          records_synced INTEGER DEFAULT 0,
          duration_ms INTEGER,
          error_message TEXT,
          started_at TIMESTAMP NOT NULL,
          completed_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await client.query(`INSERT INTO oracle_automation_config (sync_type, enabled, frequency) VALUES ('DELIB', FALSE, 'daily') ON CONFLICT (sync_type) DO NOTHING`);
      await client.query(`INSERT INTO oracle_automation_config (sync_type, enabled, frequency) VALUES ('ASTECH', FALSE, 'daily') ON CONFLICT (sync_type) DO NOTHING`);
      await client.query(`INSERT INTO oracle_automation_config (sync_type, enabled, frequency) VALUES ('CONCERTO', FALSE, 'daily') ON CONFLICT (sync_type) DO NOTHING`);
    } catch (e) {
      console.log('[PG DB] oracle_automation_config skipped:', e.message);
    }

    // ─── Données applicatives migrées depuis SQLite (hors paramétrage) ─────────
    // Tables locales gérées par l'application (pas issues d'Oracle) : contacts
    // tiers, budgets/M57, demandes d'accès, todos, journaux d'import, pièces
    // jointes legacy (budget). Voir scripts/migrate-non-config-sqlite.js.
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.contacts (
          id SERIAL PRIMARY KEY,
          tier_code TEXT,
          nom TEXT,
          prenom TEXT,
          role TEXT,
          telephone TEXT,
          email TEXT,
          commentaire TEXT,
          is_order_recipient BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_hub_contacts_tier_code ON hub.contacts(tier_code);
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS finance.budgets (
          id SERIAL PRIMARY KEY,
          "Annee" INTEGER,
          numero INTEGER,
          "Libelle" TEXT
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS finance.m57_plan (
          id SERIAL PRIMARY KEY,
          code TEXT UNIQUE,
          label TEXT,
          section TEXT,
          type TEXT
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.access_requests (
          id SERIAL PRIMARY KEY,
          username TEXT,
          user_id INTEGER,
          requested_tiles TEXT,
          status TEXT DEFAULT 'pending',
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.todos (
          id SERIAL PRIMARY KEY,
          task TEXT,
          status TEXT DEFAULT 'à faire',
          priority INTEGER DEFAULT 0,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.import_logs (
          id SERIAL PRIMARY KEY,
          type TEXT,
          imported_at TIMESTAMPTZ DEFAULT NOW(),
          username TEXT
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.attachments (
          id SERIAL PRIMARY KEY,
          target_type TEXT,
          target_id TEXT,
          file_path TEXT,
          original_name TEXT,
          mimetype TEXT,
          size BIGINT,
          uploaded_at TIMESTAMPTZ DEFAULT NOW(),
          username TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_hub_attachments_target ON hub.attachments(target_type, target_id);
      `);
    } catch (e) {
      console.log('[PG DB] tables applicatives SQLite→PG skipped:', e.message);
    }

    // hub_contrats tables
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_contrats.contrats (
        id SERIAL PRIMARY KEY,
        svc VARCHAR(255) DEFAULT '',
        objet VARCHAR(255) DEFAULT '',
        budget VARCHAR(255) DEFAULT '',
        raison_sociale VARCHAR(255) DEFAULT '',
        tiers VARCHAR(255) DEFAULT '',
        app_id INTEGER,
        type_contrat VARCHAR(255) DEFAULT '',
        annee_initiale INTEGER,
        direction VARCHAR(255) DEFAULT '',
        service VARCHAR(255) DEFAULT '',
        perimetre VARCHAR(255) DEFAULT '',
        nature VARCHAR(255) DEFAULT '',
        fonction VARCHAR(255) DEFAULT '',
        date_debut DATE,
        duree_annees NUMERIC,
        nb_reconductions INTEGER,
        date_fin DATE,
        marche_contrat VARCHAR(255) DEFAULT '',
        piece VARCHAR(255) DEFAULT '',
        date_reconduction VARCHAR(255) DEFAULT '',
        reconduction VARCHAR(255) DEFAULT '',
        montant_2022 NUMERIC,
        montant_2023 NUMERIC,
        montant_2024 NUMERIC,
        montant_2025 NUMERIC,
        montant_2026 NUMERIC,
        prevision_2026 NUMERIC,
        prevision_2027 NUMERIC,
        prevision_2028 NUMERIC,
        prevision_2029 NUMERIC,
        commentaires TEXT DEFAULT '',
        gti VARCHAR(255) DEFAULT '',
        gtr VARCHAR(255) DEFAULT '',
        penalite VARCHAR(255) DEFAULT '',
        indice_revision VARCHAR(255) DEFAULT '',
        numero_facture VARCHAR(255) DEFAULT '',
        statut VARCHAR(50) DEFAULT 'actif',
        renouvellement_statut VARCHAR(50),
        renouvellement_commentaire TEXT DEFAULT '',
        doc_principal_path VARCHAR(1024) DEFAULT '',
        doc_principal_nom VARCHAR(255) DEFAULT '',
        contrat_renouvellement_id INTEGER,
        imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_contrats.contrat_documents (
        id SERIAL PRIMARY KEY,
        contrat_id INTEGER NOT NULL REFERENCES hub_contrats.contrats(id) ON DELETE CASCADE,
        file_path VARCHAR(1024),
        file_name VARCHAR(255),
        nature VARCHAR(255),
        est_principal INTEGER DEFAULT 0,
        archive INTEGER DEFAULT 0,
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try {
      await client.query(`ALTER TABLE hub_contrats.contrat_documents ADD COLUMN IF NOT EXISTS archive INTEGER DEFAULT 0`);
    } catch (e) {
      console.log('[PG DB] Migration contrat_documents.archive column:', e.message);
    }

    try {
      await client.query(`ALTER TABLE hub_contrats.contrat_documents ADD COLUMN IF NOT EXISTS commentaire TEXT`);
    } catch (e) {
      console.log('[PG DB] Migration contrat_documents.commentaire column:', e.message);
    }

    // OCR (pdf raster -> texte, préparation à l'analyse IA — pas d'affichage).
    try {
      await client.query(`
        ALTER TABLE hub_contrats.contrat_documents
          ADD COLUMN IF NOT EXISTS ocr_status VARCHAR(20) DEFAULT 'none',
          ADD COLUMN IF NOT EXISTS ocr_text TEXT,
          ADD COLUMN IF NOT EXISTS ocr_error TEXT,
          ADD COLUMN IF NOT EXISTS ocr_updated_at TIMESTAMP
      `);
    } catch (e) {
      console.log('[PG DB] Migration contrat_documents OCR columns:', e.message);
    }

    // Add missing columns to existing contrats table
    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='hub_contrats' AND table_name='contrats' AND column_name='tiers') THEN
            ALTER TABLE hub_contrats.contrats ADD COLUMN tiers VARCHAR(255) DEFAULT '';
          END IF;
        END $$;
      `);
    } catch (e) {
      console.log('[PG DB] Migration tiers column:', e.message);
    }

    try {
      await client.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='hub_contrats' AND table_name='contrats' AND column_name='app_id') THEN
            ALTER TABLE hub_contrats.contrats ADD COLUMN app_id INTEGER;
          END IF;
        END $$;
      `);
    } catch (e) {
      console.log('[PG DB] Migration app_id column:', e.message);
    }

    try {
      await client.query(`ALTER TABLE hub_contrats.contrats ADD COLUMN IF NOT EXISTS prevision_2029 NUMERIC`);
    } catch (e) {
      console.log('[PG DB] Migration prevision_2029 column:', e.message);
    }

    // Refonte modale contrat : numéro, type de bien (logiciel/matériel), formule de révision,
    // niveaux de service (GTI/GTR) en liste structurée plutôt qu'un simple texte libre.
    try {
      await client.query(`ALTER TABLE hub_contrats.contrats ADD COLUMN IF NOT EXISTS numero VARCHAR(255) DEFAULT ''`);
      await client.query(`ALTER TABLE hub_contrats.contrats ADD COLUMN IF NOT EXISTS type_bien VARCHAR(50) DEFAULT 'logiciel'`);
      await client.query(`ALTER TABLE hub_contrats.contrats ADD COLUMN IF NOT EXISTS formule_revision TEXT DEFAULT ''`);
      await client.query(`ALTER TABLE hub_contrats.contrats ADD COLUMN IF NOT EXISTS sla_niveaux JSONB DEFAULT '[]'::jsonb`);
    } catch (e) {
      console.log('[PG DB] Migration numero/type_bien/formule_revision/sla_niveaux columns:', e.message);
    }

    // Migration: lien bon de commande Sedit / engagement sur un contrat
    try {
      await client.query(`
        ALTER TABLE hub_contrats.contrats
          ADD COLUMN IF NOT EXISTS commande_sedit VARCHAR(255) DEFAULT '',
          ADD COLUMN IF NOT EXISTS commande_numero VARCHAR(255) DEFAULT '',
          ADD COLUMN IF NOT EXISTS commande_type VARCHAR(20) DEFAULT '',
          ADD COLUMN IF NOT EXISTS commande_libelle VARCHAR(512) DEFAULT '',
          ADD COLUMN IF NOT EXISTS commande_montant NUMERIC,
          ADD COLUMN IF NOT EXISTS engagement_code VARCHAR(255) DEFAULT '',
          ADD COLUMN IF NOT EXISTS engagement_libelle VARCHAR(512) DEFAULT '',
          ADD COLUMN IF NOT EXISTS lien_annee INTEGER
      `);
    } catch (e) {
      console.log('[PG DB] Migration lien commande columns:', e.message);
    }

    // Analyse IA d'un contrat (déclenchée depuis la vue documents) : on garde le
    // dernier résultat brut + une extraction JSON structurée (préparation à une
    // future mise à jour automatique des champs du contrat depuis l'analyse).
    try {
      await client.query(`
        ALTER TABLE hub_contrats.contrats
          ADD COLUMN IF NOT EXISTS ai_analyse_raw TEXT,
          ADD COLUMN IF NOT EXISTS ai_analyse_json JSONB,
          ADD COLUMN IF NOT EXISTS ai_analyse_document_id INTEGER,
          ADD COLUMN IF NOT EXISTS ai_analyse_at TIMESTAMP
      `);
    } catch (e) {
      console.log('[PG DB] Migration contrats.ai_analyse columns:', e.message);
    }

    // Score global (0-100), colonne dédiée séparée de ai_analyse_json : un prompt
    // personnalisé peut répondre en Markdown structuré plutôt qu'en JSON (constaté en
    // pratique), auquel cas ai_analyse_json reste NULL mais un score peut quand même être
    // extrait du texte brut par heuristique (cf. extractAnalyseScore côté contrôleur) —
    // alimente la colonne "Score IA" de la liste des contrats indépendamment du format
    // de réponse de l'IA.
    try {
      await client.query(`ALTER TABLE hub_contrats.contrats ADD COLUMN IF NOT EXISTS ai_analyse_score INTEGER`);
    } catch (e) {
      console.log('[PG DB] Migration contrats.ai_analyse_score column:', e.message);
    }

    // Migration: indicateur de phase de renouvellement + dates vérifiées
    try {
      await client.query(`
        ALTER TABLE hub_contrats.contrats
          ADD COLUMN IF NOT EXISTS renouvellement_actuel INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS dates_verifiees INTEGER NOT NULL DEFAULT 0
      `);
    } catch (e) {
      console.log('[PG DB] Migration renouvellement_actuel / dates_verifiees columns:', e.message);
    }

    // Vues de colonnes partagées ("général")
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_contrats.contrat_views (
          id SERIAL PRIMARY KEY,
          nom VARCHAR(120) NOT NULL UNIQUE,
          columns JSONB NOT NULL DEFAULT '[]',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `);
    } catch (e) {
      console.log('[PG DB] Migration contrat_views table:', e.message);
    }

    // Table des liaisons commande / engagement (plusieurs par contrat)
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_contrats.contrats_liaisons (
          id SERIAL PRIMARY KEY,
          contrat_id INTEGER NOT NULL REFERENCES hub_contrats.contrats(id) ON DELETE CASCADE,
          commande_type VARCHAR(20) DEFAULT '',
          commande_sedit VARCHAR(255) DEFAULT '',
          commande_numero VARCHAR(255) DEFAULT '',
          commande_libelle VARCHAR(512) DEFAULT '',
          commande_montant NUMERIC,
          date_commande VARCHAR(20) DEFAULT '',
          engagement_code VARCHAR(255) DEFAULT '',
          engagement_libelle VARCHAR(512) DEFAULT '',
          lien_annee INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_contrats_liaisons_contrat_id ON hub_contrats.contrats_liaisons(contrat_id)');
      await client.query(`ALTER TABLE hub_contrats.contrats_liaisons ADD COLUMN IF NOT EXISTS date_commande VARCHAR(20) DEFAULT ''`);
      // Rétro-migration : reporter un éventuel lien mono existant dans la table des liaisons
      await client.query(`
        INSERT INTO hub_contrats.contrats_liaisons (contrat_id, commande_type, commande_sedit, commande_numero, commande_libelle, commande_montant, engagement_code, engagement_libelle, lien_annee)
        SELECT c.id, c.commande_type, c.commande_sedit, c.commande_numero, c.commande_libelle, c.commande_montant, c.engagement_code, c.engagement_libelle, c.lien_annee
        FROM hub_contrats.contrats c
        WHERE COALESCE(c.commande_type, '') <> ''
          AND NOT EXISTS (SELECT 1 FROM hub_contrats.contrats_liaisons l WHERE l.contrat_id = c.id)
      `);
    } catch (e) {
      console.log('[PG DB] Migration contrats_liaisons table:', e.message);
    }

    // Table dédiée aux données structurées extraites des analyses IA de contrats (une ligne
    // par contrat, remplacée à chaque nouvelle analyse — même convention que le document
    // Markdown "Analyse IA" en GED). Alimente la vue globale /contrats/analyses-ia
    // (classement/filtrage) sans avoir à reparser ai_analyse_json/ai_analyse_raw à la volée.
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_contrats.contrat_analyses_ia (
          id SERIAL PRIMARY KEY,
          contrat_id INTEGER NOT NULL REFERENCES hub_contrats.contrats(id) ON DELETE CASCADE,
          document_id INTEGER,
          document_name VARCHAR(255) DEFAULT '',
          fournisseur VARCHAR(255) DEFAULT '',
          date_debut DATE,
          date_fin DATE,
          duree_annees INTEGER,
          nb_reconductions INTEGER,
          reconduction VARCHAR(50) DEFAULT '',
          montant_annuel NUMERIC,
          gti VARCHAR(255) DEFAULT '',
          gtr VARCHAR(255) DEFAULT '',
          indice_revision VARCHAR(255) DEFAULT '',
          formule_revision TEXT DEFAULT '',
          penalites TEXT DEFAULT '',
          clause_resiliation TEXT DEFAULT '',
          rgpd TEXT DEFAULT '',
          resume TEXT DEFAULT '',
          points_de_vigilance JSONB DEFAULT '[]'::jsonb,
          recommandations JSONB DEFAULT '[]'::jsonb,
          notes TEXT DEFAULT '',
          score_global INTEGER,
          raw_text TEXT,
          json_data JSONB,
          ai_model VARCHAR(255) DEFAULT '',
          ai_source VARCHAR(20) DEFAULT '',
          analysed_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(contrat_id)
        );
      `);
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_contrats_analyses_ia_score ON hub_contrats.contrat_analyses_ia(score_global)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_contrats_analyses_ia_fournisseur ON hub_contrats.contrat_analyses_ia(fournisseur)');
      // Colonnes supplémentaires (comparaison "tout" demandée en plus du fournisseur/dates/score
      // déjà présents à la création de la table) — ajoutées après coup, ADD COLUMN IF NOT EXISTS
      // pour rester sans danger sur une base où la table existe déjà.
      await client.query(`
        ALTER TABLE hub_contrats.contrat_analyses_ia
          ADD COLUMN IF NOT EXISTS formule_revision TEXT DEFAULT '',
          ADD COLUMN IF NOT EXISTS penalites TEXT DEFAULT '',
          ADD COLUMN IF NOT EXISTS clause_resiliation TEXT DEFAULT '',
          ADD COLUMN IF NOT EXISTS rgpd TEXT DEFAULT ''
      `);
    } catch (e) {
      console.log('[PG DB] Migration contrat_analyses_ia table:', e.message);
    }

    // Create gf_oracle_tiers table for tier lookups
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS gf_oracle_tiers (
          id SERIAL PRIMARY KEY,
          code VARCHAR(255) UNIQUE,
          nom VARCHAR(255),
          activite VARCHAR(255),
          siret VARCHAR(255),
          adresse VARCHAR(255),
          banque VARCHAR(255),
          guichet VARCHAR(255),
          compte VARCHAR(255),
          cle_rib VARCHAR(255),
          is_dsi INTEGER DEFAULT 0
        );
      `);
      console.log('[PG DB] gf_oracle_tiers table created or already exists');
    } catch (e) {
      console.log('[PG DB] Error creating gf_oracle_tiers:', e.message);
    }

    // Create indices for better performance
    try {
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_contrats_statut ON hub_contrats.contrats(statut)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_contrats_direction ON hub_contrats.contrats(direction)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_contrats_date_fin ON hub_contrats.contrats(date_fin)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_contrat_documents_contrat_id ON hub_contrats.contrat_documents(contrat_id)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_gf_oracle_tiers_code ON gf_oracle_tiers(code)');
    } catch (e) {}

    // ─── hub_vols : gestion des vols et pertes de matériel ───────────────
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_vols;');

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_vols.thefts (
        id SERIAL PRIMARY KEY,
        type_incident VARCHAR(20) DEFAULT 'vol',
        designation VARCHAR(255) NOT NULL,
        numero_inventaire VARCHAR(255) DEFAULT '',
        parc_type_key VARCHAR(100) DEFAULT '',
        parc_glpi_id INTEGER,
        agent_nom VARCHAR(255) DEFAULT '',
        agent_service VARCHAR(255) DEFAULT '',
        beneficiaire_nom VARCHAR(255) DEFAULT '',
        beneficiaire_service VARCHAR(255) DEFAULT '',
        valeur_achat NUMERIC,
        date_achat DATE,
        age_annees NUMERIC,
        date_vol DATE,
        lieu VARCHAR(255) DEFAULT '',
        circonstances TEXT DEFAULT '',
        numero_ticket VARCHAR(255) DEFAULT '',
        dpd_informe BOOLEAN DEFAULT FALSE,
        statut VARCHAR(50) DEFAULT 'declare',
        created_by VARCHAR(255) DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try {
      await client.query(`ALTER TABLE hub_vols.thefts ADD COLUMN IF NOT EXISTS type_incident VARCHAR(20) DEFAULT 'vol'`);
      await client.query(`ALTER TABLE hub_vols.thefts ADD COLUMN IF NOT EXISTS agent_nom VARCHAR(255) DEFAULT ''`);
      await client.query(`ALTER TABLE hub_vols.thefts ADD COLUMN IF NOT EXISTS agent_service VARCHAR(255) DEFAULT ''`);
      await client.query(`ALTER TABLE hub_vols.thefts ADD COLUMN IF NOT EXISTS numero_ticket VARCHAR(255) DEFAULT ''`);
      await client.query(`ALTER TABLE hub_vols.thefts ADD COLUMN IF NOT EXISTS dpd_informe BOOLEAN DEFAULT FALSE`);
    } catch (e) {
      console.log('[PG DB] Migration hub_vols.thefts columns:', e.message);
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_vols.theft_documents (
        id SERIAL PRIMARY KEY,
        theft_id INTEGER NOT NULL REFERENCES hub_vols.thefts(id) ON DELETE CASCADE,
        file_path VARCHAR(1024),
        file_name VARCHAR(255),
        nature VARCHAR(255) DEFAULT '',
        hub_doc_id INTEGER,
        uploaded_by VARCHAR(255) DEFAULT '',
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try {
      await client.query(`ALTER TABLE hub_vols.theft_documents ADD COLUMN IF NOT EXISTS hub_doc_id INTEGER`);
    } catch (e) {
      console.log('[PG DB] Migration hub_vols.theft_documents.hub_doc_id:', e.message);
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_vols.theft_comments (
        id SERIAL PRIMARY KEY,
        theft_id INTEGER NOT NULL REFERENCES hub_vols.thefts(id) ON DELETE CASCADE,
        comment TEXT NOT NULL,
        author VARCHAR(255) DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try {
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_vols_thefts_statut ON hub_vols.thefts(statut)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_vols_thefts_date_vol ON hub_vols.thefts(date_vol)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_vols_theft_documents_theft_id ON hub_vols.theft_documents(theft_id)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_hub_vols_theft_comments_theft_id ON hub_vols.theft_comments(theft_id)');
    } catch (e) {}

    await client.query('CREATE SCHEMA IF NOT EXISTS finance;');

    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.field_mapping_rubriques (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        pg_schema TEXT NOT NULL DEFAULT 'public',
        pg_table TEXT NOT NULL,
        fiscal_year_column TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try {
      await client.query(`ALTER TABLE finance.field_mapping_rubriques ADD COLUMN IF NOT EXISTS fiscal_year_column TEXT`);
    } catch (e) {}

    try {
      await client.query(`ALTER TABLE finance.field_mapping_rubriques ADD COLUMN IF NOT EXISTS link_target TEXT`);
      await client.query(`ALTER TABLE finance.field_mapping_rubriques ADD COLUMN IF NOT EXISTS link_id_column TEXT`);
      await client.query(`ALTER TABLE finance.field_mapping_rubriques ADD COLUMN IF NOT EXISTS sedit_id_column TEXT`);
    } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.field_mapping_variables (
        id SERIAL PRIMARY KEY,
        rubrique_id INTEGER NOT NULL REFERENCES finance.field_mapping_rubriques(id) ON DELETE CASCADE,
        variable_name TEXT NOT NULL,
        expression_type TEXT NOT NULL DEFAULT 'field',
        expression TEXT NOT NULL,
        display_type TEXT NOT NULL DEFAULT 'text',
        display_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    try {
      await client.query(`ALTER TABLE finance.field_mapping_variables ADD COLUMN IF NOT EXISTS display_type TEXT NOT NULL DEFAULT 'text'`);
    } catch (e) {}

    // ── Cache DGP (délai global de paiement) des factures ─────────────────────
    // Recalculé une fois par jour (cron 05h00) depuis Sedit : la date de mandatement
    // n'est mise à jour qu'une fois par jour côté Sedit, donc un cache quotidien suffit
    // et évite un scan de FI.FAIT (~1,9 M lignes) à chaque affichage de la liste.
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.facture_dgp (
        facture_roo TEXT PRIMARY KEY,
        facture_num TEXT,
        fiscal_year INTEGER,
        reception_date DATE,
        paiement_date DATE,
        dgp INTEGER,
        definitive BOOLEAN DEFAULT FALSE,
        refused BOOLEAN DEFAULT FALSE,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_facture_dgp_year ON finance.facture_dgp(fiscal_year);`);
    // Date de mandatement (FI.MANDAT.DATMANDAT) : utilisée par /telecom pour la pastille
    // « mandaté » de la synthèse mensuelle (contour vert + infobulle date de mandatement).
    await client.query(`ALTER TABLE finance.facture_dgp ADD COLUMN IF NOT EXISTS mandate_date DATE;`);
    await client.query(`ALTER TABLE finance.facture_dgp ADD COLUMN IF NOT EXISTS mandated BOOLEAN DEFAULT FALSE;`);
    // Le cache couvre toute la collectivite (MagApp Mes factures) ; in_scope = perimetre de synchro (DSI) utilise par les stats /budget et le widget.
    await client.query(`ALTER TABLE finance.facture_dgp ADD COLUMN IF NOT EXISTS in_scope BOOLEAN NOT NULL DEFAULT TRUE;`);
    // Origine du workflow de service fait ('magapp' : liens de validation sous le domaine MagApp)
    await client.query(`ALTER TABLE finance.service_fait_workflows ADD COLUMN IF NOT EXISTS origin TEXT;`).catch(() => {});
    await client.query(`ALTER TABLE finance.service_fait_workflows ADD COLUMN IF NOT EXISTS last_reminder_at TIMESTAMPTZ;`).catch(() => {});
    await client.query(`ALTER TABLE finance.service_fait_workflows ADD COLUMN IF NOT EXISTS reminder_count INTEGER NOT NULL DEFAULT 0;`).catch(() => {});

    // ── Service Fait validation workflow ──
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.service_fait_workflows (
        id SERIAL PRIMARY KEY,
        invoice_ref TEXT NOT NULL,
        invoice_number TEXT DEFAULT '',
        invoice_label TEXT DEFAULT '',
        invoice_supplier TEXT DEFAULT '',
        invoice_amount NUMERIC,
        invoice_section TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'en_attente',
        requested_by TEXT NOT NULL,
        requested_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        verifier_username TEXT,
        verifier_name TEXT DEFAULT '',
        verifier_email TEXT DEFAULT '',
        decision_at TIMESTAMPTZ,
        decision_comment TEXT DEFAULT '',
        transfer_to_username TEXT,
        transfer_to_name TEXT DEFAULT '',
        transfer_to_email TEXT DEFAULT '',
        file_path TEXT,
        token TEXT UNIQUE,
        token_expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try {
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_workflows_token ON finance.service_fait_workflows(token)`);
    } catch (e) {}
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_sf_workflows_invoice_ref ON finance.service_fait_workflows(invoice_ref)`);
    } catch (e) {}

    // Directeur « métier » du service fait : résolu depuis le référentiel RH
    // (encadrants — /admin/param-ville, un directeur par direction). Les colonnes de
    // suivi du visa vivent sur le workflow ; pas de table dédiée.
    try {
      for (const col of [
        `entity_code TEXT DEFAULT 'DSI'`,
        `entity_label TEXT DEFAULT ''`,
        `director_mode TEXT`,
        `director_username TEXT`,
        `director_name TEXT DEFAULT ''`,
        `director_email TEXT DEFAULT ''`,
        `director_status TEXT`,
        `director_decision_at TIMESTAMPTZ`,
        `director_comment TEXT DEFAULT ''`,
        `director_token TEXT`,
        `director_token_expires_at TIMESTAMPTZ`,
      ]) {
        await client.query(`ALTER TABLE finance.service_fait_workflows ADD COLUMN IF NOT EXISTS ${col}`);
      }
    } catch (e) { console.error('[PG DB] alter service_fait_workflows director:', e.message); }

    // Date de réalisation du service fait, saisie dans le formulaire ('YYYY-MM-DD',
    // défaut : jour de la déclaration). Reportée dans FI.FACSUIVI.DATE_SERVICE_FAIT
    // lors de la synchro Sedit.
    try {
      await client.query(`ALTER TABLE finance.service_fait_workflows ADD COLUMN IF NOT EXISTS service_fait_date TEXT`);
    } catch (e) { console.error('[PG DB] alter service_fait_workflows service_fait_date:', e.message); }

    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.service_fait_pieces_jointes (
        id SERIAL PRIMARY KEY,
        workflow_id INTEGER NOT NULL REFERENCES finance.service_fait_workflows(id) ON DELETE CASCADE,
        file_path TEXT NOT NULL,
        original_name TEXT NOT NULL,
        uploaded_by TEXT NOT NULL,
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.service_fait_historique (
        id SERIAL PRIMARY KEY,
        workflow_id INTEGER NOT NULL REFERENCES finance.service_fait_workflows(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        actor_username TEXT NOT NULL,
        actor_name TEXT DEFAULT '',
        comment TEXT DEFAULT '',
        actor_ip TEXT,
        actor_user_agent TEXT,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_sf_historique_workflow ON finance.service_fait_historique(workflow_id)`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE finance.service_fait_historique ADD COLUMN IF NOT EXISTS actor_ip TEXT`);
      await client.query(`ALTER TABLE finance.service_fait_historique ADD COLUMN IF NOT EXISTS actor_user_agent TEXT`);
    } catch (e) {}

    // ── Demandes de commande (/budget) : saisie demandeur + devis, validation directeur/RAF ──
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.demandes_commande (
        id SERIAL PRIMARY KEY,
        designation TEXT NOT NULL,
        description TEXT DEFAULT '',
        montant NUMERIC(14,2) NOT NULL DEFAULT 0,
        demandeur_username TEXT NOT NULL,
        demandeur_name TEXT DEFAULT '',
        statut TEXT NOT NULL DEFAULT 'devis_pris_en_compte',
        valide_par TEXT,
        valide_fonction TEXT,
        valide_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Commande Sedit associée (copie des infos affichées + ROO_IMA_REF de FI.COMMANDE).
    for (const col of [
      `commande_roo TEXT`, `commande_numero TEXT`, `commande_libelle TEXT`,
      `commande_montant NUMERIC(14,2)`, `commande_tiers TEXT`,
      `commande_associee_par TEXT`, `commande_associee_at TIMESTAMPTZ`,
      `valide_commentaire TEXT`,
      `modifie_par TEXT`, `modifie_at TIMESTAMPTZ`,
      `service TEXT`, `demandeur_email TEXT`,
      `section TEXT`, // 'F' fonctionnement / 'I' investissement (imputation budgétaire de la demande)
      `refuse_raison TEXT`, `refuse_par TEXT`, `refuse_fonction TEXT`, `refuse_at TIMESTAMPTZ`,
      `refuse_mail_sent_at TIMESTAMPTZ`, `refuse_mail_error TEXT`,
    ]) {
      try { await client.query(`ALTER TABLE finance.demandes_commande ADD COLUMN IF NOT EXISTS ${col}`); } catch (e) { console.error('[PG DB] alter demandes_commande:', e.message); }
    }
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.demandes_commande_pj (
        id SERIAL PRIMARY KEY,
        demande_id INTEGER NOT NULL REFERENCES finance.demandes_commande(id) ON DELETE CASCADE,
        file_path TEXT NOT NULL,
        file_name TEXT NOT NULL,
        size BIGINT,
        mimetype TEXT,
        uploaded_by TEXT,
        uploaded_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Commande déjà envoyée au fournisseur hors du circuit Sedit / Hub : marquage manuel (qui, quand).
    await client.query(`ALTER TABLE finance.demandes_commande ADD COLUMN IF NOT EXISTS envoye_manuel_par TEXT`);
    await client.query(`ALTER TABLE finance.demandes_commande ADD COLUMN IF NOT EXISTS envoye_manuel_at TIMESTAMPTZ`);
    // Agents qui reçoivent un e-mail à chaque nouvelle demande du backlog (/admin/backlog) et à chaque nouvelle idée MagApp.
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.backlog_recipients (
          id SERIAL PRIMARY KEY,
          username TEXT,
          email TEXT NOT NULL,
          display_name TEXT,
          added_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_backlog_recipients_email ON hub.backlog_recipients(LOWER(email))`);
    } catch (e) { console.error('[PG DB] backlog_recipients:', e.message); }
    // Boîte à idées (remplace la boîte physique). Une idée anonyme n'a AUCUNE information sur son auteur (auteur_* = NULL).
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.boite_idees (
          id SERIAL PRIMARY KEY,
          categorie TEXT NOT NULL,
          titre TEXT NOT NULL,
          contenu TEXT NOT NULL,
          anonyme BOOLEAN NOT NULL DEFAULT FALSE,
          auteur_username TEXT,
          auteur_nom TEXT,
          statut TEXT NOT NULL DEFAULT 'nouvelle',
          reponse TEXT,
          reponse_par TEXT,
          reponse_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.boite_idees_votes (
          idee_id INTEGER NOT NULL REFERENCES hub.boite_idees(id) ON DELETE CASCADE,
          username TEXT NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          PRIMARY KEY (idee_id, username)
        )`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_boite_idees_created ON hub.boite_idees(created_at DESC)`);
    } catch (e) { console.error('[PG DB] boite_idees:', e.message); }
    // Catégorie de la pièce : « devis » (création) ou, une fois la commande envoyée, bon_livraison / facture / autre.
    await client.query(`ALTER TABLE finance.demandes_commande_pj ADD COLUMN IF NOT EXISTS categorie TEXT DEFAULT 'devis'`);
    // Fil de commentaires d'une demande (dès le devis pris en compte) : réponses (parent_id) et @mentions.
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.demandes_commande_commentaires (
        id SERIAL PRIMARY KEY,
        demande_id INTEGER NOT NULL REFERENCES finance.demandes_commande(id) ON DELETE CASCADE,
        parent_id INTEGER REFERENCES finance.demandes_commande_commentaires(id) ON DELETE CASCADE,
        author_username TEXT NOT NULL,
        author_name TEXT DEFAULT '',
        content TEXT NOT NULL,
        mentions TEXT[] DEFAULT '{}',
        is_system BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        edited_at TIMESTAMPTZ
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_demandes_commande_comm_demande ON finance.demandes_commande_commentaires(demande_id)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.demandes_commande_validateurs (
        username TEXT PRIMARY KEY,
        fonction TEXT NOT NULL CHECK (fonction IN ('directeur','raf'))
      );
    `);

    // ── Envoi des bons de commande aux fournisseurs (/budget → Commandes) ──
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.commande_mail_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        subject_template TEXT NOT NULL,
        body_template TEXT NOT NULL,
        updated_by TEXT,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.commande_envois (
        id SERIAL PRIMARY KEY,
        commande_roo TEXT NOT NULL,
        commande_numero TEXT,
        sent_by TEXT,
        emetteur_email TEXT,
        destinataires TEXT,
        cc TEXT,
        subject TEXT,
        message TEXT,
        bon_commande TEXT,
        sent_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);
    for (const col of [`closing_template TEXT`, `signature_template TEXT`]) {
      try { await client.query(`ALTER TABLE finance.commande_mail_settings ADD COLUMN IF NOT EXISTS ${col}`); } catch (e) { console.error('[PG DB] alter commande_mail_settings:', e.message); }
    }
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_commande_envois_roo ON finance.commande_envois(commande_roo)`); } catch (e) {}

    // ── Journal des écritures Sedit (Oracle) faites par AppDSI ──
    // Chaque ligne mémorise l'écriture effectuée ET de quoi la défaire (undo) :
    // - action 'facsuivi_service_fait' : before_json/after_json pour restaurer l'étape FACSUIVI ;
    // - action 'facture_pj' : oracle_pj_roo / oracle_lnk_roo / file_path pour supprimer la PJ
    //   insérée et le fichier écrit sur le partage Sedit.
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance.sedit_write_log (
        id SERIAL PRIMARY KEY,
        workflow_id INTEGER,
        invoice_ref TEXT NOT NULL,
        action TEXT NOT NULL,
        oracle_pj_roo TEXT,
        oracle_lnk_roo TEXT,
        file_path TEXT,
        before_json JSONB,
        after_json JSONB,
        status TEXT NOT NULL DEFAULT 'applied',
        created_by TEXT,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        undone_at TIMESTAMPTZ,
        undone_by TEXT
      );
    `);
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_sedit_write_log_invoice ON finance.sedit_write_log(invoice_ref)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_sedit_write_log_workflow ON finance.sedit_write_log(workflow_id)`);
    } catch (e) {}

    // ── Migration fuseau horaire — service fait : mêmes conditions que le LOT 1
    // hub_tickets ci-dessus (session DB en UTC, colonnes stockées sans fuseau).
    for (const [sch, tbl, col] of [
      ['finance', 'service_fait_workflows', 'requested_at'],
      ['finance', 'service_fait_workflows', 'decision_at'],
      ['finance', 'service_fait_workflows', 'token_expires_at'],
      ['finance', 'service_fait_workflows', 'created_at'],
      ['finance', 'service_fait_workflows', 'updated_at'],
      ['finance', 'service_fait_historique', 'created_at'],
    ]) {
      try {
        await client.query(`
          DO $$
          BEGIN
            IF EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = '${sch}' AND table_name = '${tbl}'
                AND column_name = '${col}' AND data_type = 'timestamp without time zone'
            ) THEN
              EXECUTE 'ALTER TABLE ${sch}.${tbl} ALTER COLUMN ${col} TYPE timestamptz USING ${col} AT TIME ZONE ''UTC''';
              RAISE NOTICE '[tz] ${sch}.${tbl}.${col} -> timestamptz';
            END IF;
          END $$;
        `);
      } catch (e) { console.log('[DB][tz] skip', tbl, col, ':', e.message); }
    }

    // Create hub_copieurs schema and table
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_copieurs;');
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_copieurs.copieurs (
        id SERIAL PRIMARY KEY,
        direction TEXT DEFAULT '',
        service TEXT DEFAULT '',
        secteur TEXT DEFAULT '',
        adresse TEXT DEFAULT '',
        numero_serie TEXT DEFAULT '',
        modele TEXT DEFAULT '',
        modele_papercut TEXT DEFAULT '',
        couleur TEXT DEFAULT '',
        date_acquisition DATE,
        nom_reseau TEXT DEFAULT '',
        ip TEXT DEFAULT '',
        present TEXT DEFAULT '',
        nb_pages INTEGER,
        mainteneur TEXT DEFAULT '',
        divers TEXT DEFAULT '',
        source TEXT DEFAULT 'ville',
        archive BOOLEAN DEFAULT FALSE,
        latitude NUMERIC,
        longitude NUMERIC,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieurs_archive ON hub_copieurs.copieurs(archive)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieurs_direction ON hub_copieurs.copieurs(direction)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieurs_numero_serie ON hub_copieurs.copieurs(numero_serie)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieurs_coords ON hub_copieurs.copieurs(latitude, longitude)');
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS ping_status TEXT DEFAULT 'inconnu'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS last_seen_active TIMESTAMP`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS papercut_matched BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS papercut_last_import TIMESTAMP`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS kpax_status TEXT DEFAULT 'non'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS kpax_last_collecte TIMESTAMP`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS prix_acquisition NUMERIC(12,2)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS options_achat TEXT DEFAULT ''`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS cout_options NUMERIC(12,2)`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_copieurs.copieur_moves (
        id SERIAL PRIMARY KEY,
        copieur_id INTEGER NOT NULL REFERENCES hub_copieurs.copieurs(id) ON DELETE CASCADE,
        moved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        moved_by TEXT,
        old_source TEXT,
        new_source TEXT,
        old_direction TEXT,
        new_direction TEXT,
        old_service TEXT,
        new_service TEXT,
        old_adresse TEXT,
        new_adresse TEXT,
        old_ip TEXT,
        new_ip TEXT
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieur_moves_copieur ON hub_copieurs.copieur_moves(copieur_id)');

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_copieurs.copieur_interventions (
        id SERIAL PRIMARY KEY,
        copieur_id INTEGER NOT NULL REFERENCES hub_copieurs.copieurs(id) ON DELETE CASCADE,
        date_intervention DATE NOT NULL,
        mainteneur TEXT DEFAULT '',
        technicien TEXT DEFAULT '',
        description TEXT DEFAULT '',
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieur_interventions_copieur ON hub_copieurs.copieur_interventions(copieur_id)');
    try { await client.query(`ALTER TABLE hub_copieurs.copieur_interventions ADD COLUMN IF NOT EXISTS email_message_id TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieur_interventions ADD COLUMN IF NOT EXISTS email_subject TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieur_interventions ADD COLUMN IF NOT EXISTS email_received_at TIMESTAMP`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieur_interventions ADD COLUMN IF NOT EXISTS email_from TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieur_interventions ADD COLUMN IF NOT EXISTS email_demandeur TEXT`); } catch (e) {}
    try { await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_copieur_interventions_msgid ON hub_copieurs.copieur_interventions(email_message_id)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieur_interventions ALTER COLUMN copieur_id DROP NOT NULL`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_copieurs.copieur_visites (
        id SERIAL PRIMARY KEY,
        copieur_id INTEGER NOT NULL REFERENCES hub_copieurs.copieurs(id) ON DELETE CASCADE,
        date_visite DATE NOT NULL,
        annotation TEXT DEFAULT '',
        photos TEXT DEFAULT '[]',
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieur_visites_copieur ON hub_copieurs.copieur_visites(copieur_id)');
    // Stockage partagé : liste JSON des photos perdues (URLs introuvables).
    try { await client.query(`ALTER TABLE hub_copieurs.copieur_visites ADD COLUMN IF NOT EXISTS photos_missing TEXT DEFAULT '[]'`); } catch (e) {}

    // Migration one-shot (anciens noms per-copieur → par marque, déjà exécutée)
    try { await client.query('DROP TABLE IF EXISTS hub_copieurs.copieur_compteur_tarifs CASCADE'); } catch (e) {}
    try { await client.query('DROP TABLE IF EXISTS hub_copieurs.copieur_compteurs CASCADE'); } catch (e) {}
    // NE PAS supprimer copieur_releves ici : ce nom est réutilisé pour la nouvelle table (données persistantes)

    // Codes compteur par marque (Canon 101 = A4 mono, 104 = A3 couleur...)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_copieurs.compteur_codes (
        id SERIAL PRIMARY KEY,
        mainteneur TEXT NOT NULL,
        code TEXT NOT NULL,
        libelle TEXT DEFAULT '',
        format TEXT DEFAULT '',
        couleur BOOLEAN DEFAULT FALSE,
        description TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(mainteneur, code)
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_compteur_codes_mainteneur ON hub_copieurs.compteur_codes(mainteneur)');

    // Tarifs par code compteur (niveau marque, historique daté)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_copieurs.compteur_tarifs (
        id SERIAL PRIMARY KEY,
        code_id INTEGER NOT NULL REFERENCES hub_copieurs.compteur_codes(id) ON DELETE CASCADE,
        tarif NUMERIC(12,6) NOT NULL,
        date_debut DATE NOT NULL,
        date_fin DATE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_by TEXT
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_compteur_tarifs_code ON hub_copieurs.compteur_tarifs(code_id)');

    // Relevés trimestriels par copieur × code compteur
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_copieurs.copieur_releves (
        id SERIAL PRIMARY KEY,
        copieur_id INTEGER NOT NULL REFERENCES hub_copieurs.copieurs(id) ON DELETE CASCADE,
        code_id INTEGER NOT NULL REFERENCES hub_copieurs.compteur_codes(id) ON DELETE CASCADE,
        date_releve DATE NOT NULL,
        valeur BIGINT NOT NULL,
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieur_releves_copieur ON hub_copieurs.copieur_releves(copieur_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_copieur_releves_code ON hub_copieurs.copieur_releves(code_id)');
    try { await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_copieur_releves_unique ON hub_copieurs.copieur_releves(copieur_id, code_id, date_releve)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_copieurs.copieur_releves ADD COLUMN IF NOT EXISTS mainteneur TEXT`); } catch (e) {}

    // Table diagnostic : compteurs bruts Canon (100-120) pour analyse
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS hub_copieurs.snmp_raw_counters (
                copieur_id INTEGER NOT NULL REFERENCES hub_copieurs.copieurs(id) ON DELETE CASCADE,
                counter_id INTEGER NOT NULL,
                libelle TEXT,
                valeur BIGINT,
                collected_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (copieur_id, counter_id)
            )
        `);
    } catch (e) {}

    // Colonnes SNMP live (état toners, erreurs, derniers compteurs) sur le copieur
    for (const col of [
        'snmp_toner_black INTEGER', 'snmp_toner_cyan INTEGER', 'snmp_toner_magenta INTEGER',
        'snmp_toner_yellow INTEGER', 'snmp_toner_waste INTEGER',
        'snmp_error TEXT', 'snmp_console TEXT',
        'snmp_total BIGINT', 'snmp_total_noir BIGINT', 'snmp_total_couleur BIGINT',
        'snmp_last_check TIMESTAMP'
    ]) {
        try { await client.query(`ALTER TABLE hub_copieurs.copieurs ADD COLUMN IF NOT EXISTS ${col}`); } catch (e) {}
    }

    // Create hub_consommables schema and tables
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_consommables;');

    // Drop old tables if they have wrong schema
    try {
      const checkRequest = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'consumable_requests' AND table_schema = 'hub_consommables' AND column_name = 'type_consommable'
      `);
      if (checkRequest.rows.length > 0) {
        console.log('[PG DB] Dropping old consumable_requests table with wrong schema...');
        await client.query('DROP TABLE IF EXISTS hub_consommables.request_articles CASCADE');
        await client.query('DROP TABLE IF EXISTS hub_consommables.consumable_requests CASCADE');
      }
    } catch (e) {
      // Table doesn't exist yet, that's fine
    }

    // Types de consommables
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_consommables.consumable_types (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        display_name TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Articles disponibles (catalogue)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_consommables.consumable_catalog (
        id SERIAL PRIMARY KEY,
        type_id INTEGER NOT NULL REFERENCES hub_consommables.consumable_types(id) ON DELETE CASCADE,
        designation TEXT,
        article TEXT NOT NULL,
        code_fabricant TEXT,
        ref_commande TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Demandes de consommables
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_consommables.consumable_requests (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        username TEXT NOT NULL,
        date_commande DATE NOT NULL,
        direction TEXT NOT NULL,
        service TEXT NOT NULL,
        nom_referent TEXT NOT NULL,
        tel_complet TEXT NOT NULL,
        type_id INTEGER NOT NULL REFERENCES hub_consommables.consumable_types(id),
        status TEXT DEFAULT 'pending',
        order_number TEXT,
        tier TEXT DEFAULT 'UGAP',
        total_amount_ttc NUMERIC,
        is_school BOOLEAN DEFAULT FALSE,
        user_comment TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Articles dans une demande
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_consommables.request_articles (
        id SERIAL PRIMARY KEY,
        request_id INTEGER NOT NULL REFERENCES hub_consommables.consumable_requests(id) ON DELETE CASCADE,
        catalog_id INTEGER NOT NULL REFERENCES hub_consommables.consumable_catalog(id),
        quantite INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Images des désignations
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_consommables.designation_images (
        id SERIAL PRIMARY KEY,
        designation TEXT NOT NULL UNIQUE,
        image_path TEXT NOT NULL,
        image_url TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Migration: ajouter colonne email si absente
    try {
      const checkEmail = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'consumable_requests' AND table_schema = 'hub_consommables'
        AND column_name = 'email'
      `);
      if (checkEmail.rows.length === 0) {
        await client.query('ALTER TABLE hub_consommables.consumable_requests ADD COLUMN email TEXT DEFAULT \'\'');
        console.log('[PG DB] Added email column to consumable_requests');
      }
    } catch (e) {
      console.log('[PG DB] Migration email column skipped:', e.message);
    }

    // Migration: ajouter colonne archived si absente
    try {
      const checkArchived = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'consumable_requests' AND table_schema = 'hub_consommables'
        AND column_name = 'archived'
      `);
      if (checkArchived.rows.length === 0) {
        await client.query('ALTER TABLE hub_consommables.consumable_requests ADD COLUMN archived BOOLEAN DEFAULT FALSE');
        console.log('[PG DB] Added archived column to consumable_requests');
      }
    } catch (e) {
      console.log('[PG DB] Migration archived column skipped:', e.message);
    }

    // Migration: ajouter colonnes de commande si absentes
    try {
      await client.query(`
        ALTER TABLE hub_consommables.consumable_requests 
        ADD COLUMN IF NOT EXISTS order_number TEXT,
        ADD COLUMN IF NOT EXISTS tier TEXT DEFAULT 'UGAP',
        ADD COLUMN IF NOT EXISTS total_amount_ttc NUMERIC;
      `);
    } catch (e) {
      console.log('[PG DB] Migration order columns skipped:', e.message);
    }

    // Demandes reçues par le collecteur mail : source, message d'origine et
    // document original (.eml) pour la visionneuse.
    try {
      await client.query(`
        ALTER TABLE hub_consommables.consumable_requests
          ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'web',
          ADD COLUMN IF NOT EXISTS mail_subject TEXT,
          ADD COLUMN IF NOT EXISTS mail_from TEXT,
          ADD COLUMN IF NOT EXISTS mail_from_name TEXT,
          ADD COLUMN IF NOT EXISTS mail_received_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS source_document_id INTEGER,
          ADD COLUMN IF NOT EXISTS ticket_id INTEGER,
          ADD COLUMN IF NOT EXISTS ar_code TEXT,
          ADD COLUMN IF NOT EXISTS ar_sent_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS ar_reply_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS ar_reply_document_id INTEGER,
          ADD COLUMN IF NOT EXISTS to_archive BOOLEAN DEFAULT FALSE;
      `);
    } catch (e) {
      console.log('[PG DB] Migration colonnes mail consumable_requests skipped:', e.message);
    }

    // Prix TTC unitaire du catalogue (utilisé pour les totaux par école / demande).
    try {
      await client.query('ALTER TABLE hub_consommables.consumable_catalog ADD COLUMN IF NOT EXISTS prix_ttc NUMERIC');
      await client.query('CREATE INDEX IF NOT EXISTS idx_consumable_requests_ar_code ON hub_consommables.consumable_requests(ar_code)');
    } catch (e) {
      console.log('[PG DB] Migration prix_ttc / ar_code skipped:', e.message);
    }

    // Stock par référence, part de chaque ligne de demande servie par le stock,
    // et responsables des consommables (destinataires du récap matinal).
    try {
      await client.query('ALTER TABLE hub_consommables.consumable_catalog ADD COLUMN IF NOT EXISTS stock INTEGER NOT NULL DEFAULT 0');
      await client.query('ALTER TABLE hub_consommables.request_articles ADD COLUMN IF NOT EXISTS quantite_stock INTEGER NOT NULL DEFAULT 0');
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_consommables.managers (
          id SERIAL PRIMARY KEY,
          username TEXT,
          display_name TEXT NOT NULL,
          email TEXT NOT NULL,
          added_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_consumable_managers_email ON hub_consommables.managers (LOWER(email))');
    } catch (e) {
      console.log('[PG DB] Migration stock / responsables consommables skipped:', e.message);
    }
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_consommables.request_email_mapping (
        id SERIAL PRIMARY KEY,
        request_id INTEGER NOT NULL REFERENCES hub_consommables.consumable_requests(id) ON DELETE CASCADE,
        email_message_id TEXT UNIQUE NOT NULL,
        email_from TEXT,
        email_subject TEXT,
        email_received_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_consumable_request_email_req ON hub_consommables.request_email_mapping(request_id)');

    // Indices
    await client.query('CREATE INDEX IF NOT EXISTS idx_consumable_requests_user ON hub_consommables.consumable_requests(user_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_consumable_requests_status ON hub_consommables.consumable_requests(status)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_consumable_requests_type ON hub_consommables.consumable_requests(type_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_consumable_catalog_type ON hub_consommables.consumable_catalog(type_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_request_articles_request ON hub_consommables.request_articles(request_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_request_articles_catalog ON hub_consommables.request_articles(catalog_id)');

    // ═══ Module Prêts de matériel (hub_prets) ═══
    // Stock dédié (indépendant du parc GLPI / hub_parc.mobilite_devices) : catégories
    // administrables, matériel avec quantité globale (pour le calendrier de dispo),
    // unités physiques individuelles (n° d'inventaire scanné à la remise), et prêts
    // réservés par plage de dates (auto-acceptés, cf. skill/CLAUDE.md conventions GED
    // pour la fiche de remise/retour générée via le moteur /stocks bl-pdf).
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_prets;');

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_prets.categories (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        display_name TEXT,
        icon TEXT,
        display_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_prets.equipment (
        id SERIAL PRIMARY KEY,
        category_id INTEGER REFERENCES hub_prets.categories(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        description TEXT,
        total_quantity INTEGER NOT NULL DEFAULT 1,
        image_path TEXT,
        active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Lots d'arrivée de stock : la quantité totale d'un matériel n'est pas un nombre
    // figé mais la somme de lots, chacun disponible seulement à partir de sa date
    // d'arrivée (matériel commandé mais pas encore livré). equipment.total_quantity
    // reste une colonne dénormalisée = somme de tous les lots (affichage rapide) ;
    // la disponibilité réelle à une date donnée est toujours recalculée depuis cette
    // table (cf. prets.availability.js::capacityAtDate).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_prets.equipment_arrivals (
        id SERIAL PRIMARY KEY,
        equipment_id INTEGER NOT NULL REFERENCES hub_prets.equipment(id) ON DELETE CASCADE,
        quantity INTEGER NOT NULL,
        arrival_date DATE NOT NULL DEFAULT CURRENT_DATE,
        note TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Rétro-compatibilité : le matériel créé avant l'introduction des lots n'a pas
    // encore de ligne d'arrivée — on lui en crée une (déjà en stock aujourd'hui) à
    // hauteur de son total_quantity existant, une seule fois (idempotent).
    await client.query(`
      INSERT INTO hub_prets.equipment_arrivals (equipment_id, quantity, arrival_date)
      SELECT e.id, e.total_quantity, CURRENT_DATE FROM hub_prets.equipment e
      WHERE e.total_quantity > 0
        AND NOT EXISTS (SELECT 1 FROM hub_prets.equipment_arrivals a WHERE a.equipment_id = e.id);
    `);

    // Unités physiques (n° d'inventaire) — le nombre de lignes n'est pas forcément
    // égal à total_quantity : les unités sont exemplarisées/scannées au fil de l'eau
    // à la remise (cf. prets.controller.js::deliverLoan, upsert à la volée).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_prets.equipment_units (
        id SERIAL PRIMARY KEY,
        equipment_id INTEGER NOT NULL REFERENCES hub_prets.equipment(id) ON DELETE CASCADE,
        inventory_number TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'available',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(equipment_id, inventory_number)
      );
    `);

    // Réglage global unique (id=1) : délai de battement en heures entre deux prêts
    // d'un même matériel (nettoyage/préparation).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_prets.settings (
        id INTEGER PRIMARY KEY DEFAULT 1,
        buffer_hours INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT single_row CHECK (id = 1)
      );
    `);
    await client.query(`INSERT INTO hub_prets.settings (id, buffer_hours) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;`);

    // Prêts : réservation auto-acceptée par plage de dates. Cycle de vie :
    // confirmed -> delivered -> returned (ou cancelled à tout moment avant delivered).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_prets.loans (
        id SERIAL PRIMARY KEY,
        equipment_id INTEGER NOT NULL REFERENCES hub_prets.equipment(id),
        quantity INTEGER NOT NULL DEFAULT 1,
        user_id TEXT,
        username TEXT,
        email TEXT,
        nom_demandeur TEXT,
        direction TEXT,
        service TEXT,
        motif TEXT,
        start_date TIMESTAMP NOT NULL,
        end_date TIMESTAMP NOT NULL,
        status TEXT NOT NULL DEFAULT 'confirmed',
        batch_id INTEGER,
        is_internal BOOLEAN DEFAULT FALSE,
        fiche_remise_document_id INTEGER,
        fiche_retour_document_id INTEGER,
        delivered_by TEXT,
        delivered_at TIMESTAMP,
        returned_by TEXT,
        returned_at TIMESTAMP,
        cancelled_at TIMESTAMP,
        reminder_sent_at TIMESTAMP,
        overdue_notified_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Unités effectivement remises pour un prêt (scannées à la remise) — permet de
    // tracer précisément quel exemplaire est parti avec quel emprunteur.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_prets.loan_units (
        id SERIAL PRIMARY KEY,
        loan_id INTEGER NOT NULL REFERENCES hub_prets.loans(id) ON DELETE CASCADE,
        equipment_unit_id INTEGER NOT NULL REFERENCES hub_prets.equipment_units(id),
        returned BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(loan_id, equipment_unit_id)
      );
    `);

    // Migrations non destructives : hub_prets.loans existait déjà (schéma initial,
    // avant l'ajout du panier/réservations DSI) — CREATE TABLE IF NOT EXISTS
    // n'ajoute pas de colonnes à une table déjà créée par un précédent démarrage.
    try { await client.query(`ALTER TABLE hub_prets.loans ADD COLUMN IF NOT EXISTS batch_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_prets.loans ADD COLUMN IF NOT EXISTS is_internal BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_prets.loans ADD COLUMN IF NOT EXISTS ticket_id INTEGER`); } catch (e) {}

    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_equipment_category ON hub_prets.equipment(category_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_units_equipment ON hub_prets.equipment_units(equipment_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_loans_equipment ON hub_prets.loans(equipment_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_loans_status ON hub_prets.loans(status)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_loans_dates ON hub_prets.loans(start_date, end_date)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_loans_user ON hub_prets.loans(user_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_loan_units_loan ON hub_prets.loan_units(loan_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_loans_batch ON hub_prets.loans(batch_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_prets_arrivals_equipment_date ON hub_prets.equipment_arrivals(equipment_id, arrival_date)');

    // Create hub_calendrier schema and table
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_calendrier;');

    // ─── hub_parc : inventaire matériel synchronisé depuis GLPI 10 ───────────────
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_parc;');
    for (const tbl of ['parc_ordinateurs', 'parc_moniteurs', 'parc_peripheriques', 'parc_imprimantes']) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parc.${tbl} (
          glpi_id INTEGER PRIMARY KEY,
          name TEXT,
          serial TEXT,
          otherserial TEXT,
          manufacturer TEXT,
          model TEXT,
          type TEXT,
          state TEXT,
          location TEXT,
          entity TEXT,
          user_name TEXT,
          group_name TEXT,
          tech_user TEXT,
          comment TEXT,
          is_deleted BOOLEAN DEFAULT FALSE,
          date_creation TEXT,
          date_mod TEXT,
          raw JSONB,
          last_sync TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_${tbl}_serial ON hub_parc.${tbl}(serial)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_${tbl}_name ON hub_parc.${tbl}(name)`);
    }
    // Table unifiée : tous les types d'équipements + sous-éléments (infocom/os/réseau)
    // Permet au mode HUB de reproduire à l'identique listes, KPIs et fiches du mode LIVE.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.items (
        itemtype TEXT NOT NULL,
        glpi_id INTEGER NOT NULL,
        type_key TEXT,
        name TEXT,
        serial TEXT,
        otherserial TEXT,
        is_deleted BOOLEAN DEFAULT FALSE,
        raw JSONB,
        infocom JSONB,
        os JSONB,
        network JSONB,
        documents JSONB,
        software_count INTEGER DEFAULT 0,
        last_sync TIMESTAMP DEFAULT NOW(),
        PRIMARY KEY (itemtype, glpi_id)
      )
    `);
    await client.query(`ALTER TABLE hub_parc.items ADD COLUMN IF NOT EXISTS documents JSONB`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_parc_items_typekey ON hub_parc.items(type_key)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_parc_items_serial ON hub_parc.items(serial)`);

    // Doublons supprimés localement (survivent aux synchros GLPI)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.local_suppressed (
        itemtype TEXT NOT NULL,
        glpi_id  INTEGER NOT NULL,
        suppressed_at TIMESTAMP DEFAULT NOW(),
        PRIMARY KEY (itemtype, glpi_id)
      )
    `);

    // Usagers du parc enrichis depuis l'AD (e-mail). Alimenté par la synchro usagers.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.usagers (
        key TEXT PRIMARY KEY,
        source_name TEXT,
        ad_username TEXT,
        display_name TEXT,
        email TEXT,
        service TEXT,
        found BOOLEAN DEFAULT FALSE,
        last_sync TIMESTAMP DEFAULT NOW()
      )
    `);

    // Journal des synchros parc
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.sync_logs (
        id SERIAL PRIMARY KEY,
        started_at TIMESTAMP DEFAULT NOW(),
        finished_at TIMESTAMP,
        status TEXT,
        details JSONB,
        triggered_by TEXT
      )
    `);

    // ─── hub_parc : MOBILITÉ (téléphones & tablettes, importé depuis Excel) ──────
    // Modèle « historique par device » : chaque ligne du fichier source est un
    // ÉVÉNEMENT (action : dotation, mise à disposition, prêt, retour, vol, cession…)
    // rattaché à un appareil identifié par sa clé (IMEI normalisé, à défaut série /
    // étiquetage / n° de ligne). La table « devices » matérialise le DERNIER état de
    // chaque appareil + le nombre d'actions, recalculée à chaque import.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.mobilite_events (
        id            SERIAL PRIMARY KEY,
        device_key    TEXT NOT NULL,
        seq           INTEGER,                 -- ordre chronologique dans l'appareil
        direction     TEXT,
        service       TEXT,
        agent         TEXT,
        action        TEXT,                    -- ACTION brute (Dotation, Retour…)
        action_norm   TEXT,                    -- action normalisée (catégorie)
        is_retour     BOOLEAN DEFAULT FALSE,
        date_event    DATE,
        quantite      INTEGER,
        type_appareil TEXT,                    -- TYPE (Iphone, Smartphone Android…)
        famille       TEXT,                    -- 'telephone' | 'tablette' | 'sim' | 'autre'
        modele        TEXT,
        imei          TEXT,
        serial        TEXT,
        etiquetage    TEXT,
        numero_ligne  TEXT,
        carte_sim     TEXT,
        code_puk      TEXT,
        statut        TEXT,                    -- colonne PRÊT (MISE A DISPOSITION, STOCK, RETOUR DEFECTUEUX…)
        ligne_active  TEXT,
        forfait       TEXT,
        mdm           TEXT,
        pret_du       TEXT,
        pret_au       TEXT,
        rapport_pret  TEXT,
        dernier_util  TEXT,
        observations  TEXT,
        bl            TEXT,
        bl_date       TEXT,
        bdc           TEXT,
        bdc_date      TEXT,
        raw           JSONB,
        import_batch  TEXT,
        created_at    TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mob_events_key ON hub_parc.mobilite_events(device_key)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mob_events_action ON hub_parc.mobilite_events(action_norm)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mob_events_date ON hub_parc.mobilite_events(date_event)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.mobilite_devices (
        device_key       TEXT PRIMARY KEY,
        imei             TEXT,
        serial           TEXT,
        etiquetage       TEXT,
        type_appareil    TEXT,
        famille          TEXT,
        modele           TEXT,
        numero_ligne     TEXT,
        carte_sim        TEXT,
        forfait          TEXT,
        mdm              TEXT,
        ligne_active     TEXT,
        -- dernier état (dernier événement chronologique)
        last_action      TEXT,
        last_action_norm TEXT,
        last_statut      TEXT,
        last_date        DATE,
        last_direction   TEXT,
        last_service     TEXT,
        last_agent       TEXT,
        dernier_util     TEXT,
        observations     TEXT,
        -- agrégats
        events_count     INTEGER DEFAULT 0,
        retours_count    INTEGER DEFAULT 0,
        first_date       DATE,
        is_actif         BOOLEAN DEFAULT FALSE,  -- en service (pas retourné/volé/cédé)
        import_batch     TEXT,
        updated_at       TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mob_dev_famille ON hub_parc.mobilite_devices(famille)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mob_dev_lastaction ON hub_parc.mobilite_devices(last_action_norm)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mob_dev_dir ON hub_parc.mobilite_devices(last_direction)`);

    // ─── hub_parc : LIGNES MOBILES (forfaits/SIM, importées depuis lignes.xlsx) ──
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.lignes_mobiles (
        id                       SERIAL PRIMARY KEY,
        numero_ligne             TEXT,
        operateur                TEXT DEFAULT 'SFR',
        civilite                 TEXT,
        nom                      TEXT,
        prenom                   TEXT,
        email                    TEXT,
        siren                    TEXT,
        raison_sociale           TEXT,
        numero_contrat           TEXT,
        numero_titulaire         TEXT,
        numero_cf                TEXT,
        nom_cf                   TEXT,
        statut_ligne             TEXT,
        date_mise_en_service     DATE,
        date_fin_engagement      DATE,
        date_facturation         DATE,
        forfait                  TEXT,
        terminal                 TEXT,
        imei                     TEXT,
        format_sim               TEXT,
        numero_csim              TEXT,
        eid                      TEXT,
        type_offre               TEXT,
        ligne_secondaire         TEXT,
        numero_ligne_principale  TEXT,
        raw_data                 JSONB,
        imported_at              TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_lignes_mob_numero ON hub_parc.lignes_mobiles(numero_ligne)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_lignes_mob_statut ON hub_parc.lignes_mobiles(statut_ligne)`);

    // ─── hub_parc : AD COMPUTERS (importés depuis l'Active Directory) ────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.ad_computers (
        id              SERIAL PRIMARY KEY,
        cn              TEXT,
        name            TEXT,
        samaccountname  TEXT,
        dnshostname     TEXT,
        ipaddress       TEXT,
        operatingsystem TEXT,
        osversion       TEXT,
        lastlogon       TIMESTAMP,
        lastlogonuser   TEXT,
        description     TEXT,
        whencreated     TIMESTAMP,
        enabled         BOOLEAN DEFAULT TRUE,
        distinguishedname TEXT,
        ou              TEXT,
        import_batch    TEXT,
        first_seen      TIMESTAMP DEFAULT NOW(),
        updated_at      TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ad_computers_name ON hub_parc.ad_computers(name)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ad_computers_sam ON hub_parc.ad_computers(samaccountname)`);
    // Unicité du samAccountName : nécessaire pour l'upsert de l'import AD
    // (ON CONFLICT (samaccountname)). Les ordinateurs AD ont toujours un sAMAccountName.
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_ad_computers_sam ON hub_parc.ad_computers(samaccountname)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ad_computers_batch ON hub_parc.ad_computers(import_batch)`);

    // ─── hub_parc : historique de la répartition des OS (1 snapshot par jour de sync AD) ──
    // Alimenté à chaque import AD réussi, pour tracer l'évolution des versions d'OS.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_parc.ad_os_snapshots (
        id             SERIAL PRIMARY KEY,
        snapshot_date  DATE NOT NULL,
        family         TEXT NOT NULL,
        version_label  TEXT NOT NULL,
        count          INT NOT NULL,
        created_at     TIMESTAMP DEFAULT NOW(),
        UNIQUE(snapshot_date, family, version_label)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ad_os_snapshots_date ON hub_parc.ad_os_snapshots(snapshot_date)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_calendrier.evenements (
        id SERIAL PRIMARY KEY,
        date DATE NOT NULL,
        categorie TEXT NOT NULL,
        periode TEXT DEFAULT '',
        titre TEXT NOT NULL,
        description TEXT DEFAULT '',
        agent_username TEXT,
        agent_nom TEXT,
        agent_email TEXT,
        couleur TEXT DEFAULT '',
        created_by TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Agents DSI table
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_calendrier.agents_dsi (
        username TEXT PRIMARY KEY,
        nom TEXT NOT NULL,
        email TEXT DEFAULT '',
        created_by TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Migration UNIQUE (marqueur hub_tickets.data_migrations) : les tickets saisis dans le Hub (source « hub ») dont le demandeur n'est
    // PAS un agent DSI (hub_calendrier.agents_dsi, par e-mail ou identifiant) sont en réalité des appels téléphoniques → source « Téléphone ».
    // La source d'origine est conservée dans hub_tickets.tickets.source_origine (retour arrière possible).
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS hub_tickets.data_migrations (name TEXT PRIMARY KEY, done_at TIMESTAMPTZ DEFAULT NOW(), details TEXT)`);
      const done = await client.query(`SELECT 1 FROM hub_tickets.data_migrations WHERE name = 'source_hub_vers_telephone'`);
      if (!done.rowCount) {
        await client.query(`ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS source_origine TEXT`);
        const upd = await client.query(`
          UPDATE hub_tickets.tickets t SET source_origine = t.source, source = 'Téléphone'
           WHERE t.source = 'hub'
             AND NOT EXISTS (
               SELECT 1 FROM hub_calendrier.agents_dsi a
                WHERE LOWER(a.email) IN (LOWER(COALESCE(t.requester_email, '')), LOWER(COALESCE(t.requester_email_22, '')), LOWER(COALESCE(t.email_alt, '')))
                   OR LOWER(a.username) = LOWER(SPLIT_PART(COALESCE(NULLIF(t.requester_email_22, ''), NULLIF(t.requester_email, ''), ''), '@', 1)))`);
        await client.query(`INSERT INTO hub_tickets.data_migrations (name, details) VALUES ('source_hub_vers_telephone', $1)`, [`${upd.rowCount} ticket(s) passés de « hub » à « Téléphone »`]);
        console.log(`[MIGRATION] source hub → Téléphone : ${upd.rowCount} ticket(s) (demandeur hors agents DSI)`);
      }
    } catch (e) { console.error('[MIGRATION] source hub → Téléphone :', e.message); }

    // TT fixed days (multiple per agent)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_calendrier.agents_tt_days (
        id SERIAL PRIMARY KEY,
        agent_username TEXT NOT NULL REFERENCES hub_calendrier.agents_dsi(username) ON DELETE CASCADE,
        jour_semaine INTEGER NOT NULL CHECK (jour_semaine >= 0 AND jour_semaine <= 6),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(agent_username, jour_semaine)
      );
    `);

    // Remove old single-column tt_fixed_day if it exists
    try {
      await client.query(`ALTER TABLE hub_calendrier.agents_dsi DROP COLUMN IF EXISTS tt_fixed_day`);
    } catch (e) {}
    // Add service column
    try {
      await client.query(`ALTER TABLE hub_calendrier.agents_dsi ADD COLUMN IF NOT EXISTS service TEXT DEFAULT ''`);
    } catch (e) {}
    // Add periode column to evenements
    try {
      await client.query(`ALTER TABLE hub_calendrier.evenements ADD COLUMN IF NOT EXISTS periode TEXT DEFAULT ''`);
    } catch (e) {}

    // Permanent absences (part-time)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_calendrier.absences_permanentes (
        id SERIAL PRIMARY KEY,
        agent_username TEXT NOT NULL REFERENCES hub_calendrier.agents_dsi(username) ON DELETE CASCADE,
        jour_semaine INTEGER NOT NULL CHECK (jour_semaine >= 0 AND jour_semaine <= 6),
        periode TEXT NOT NULL DEFAULT 'journee' CHECK (periode IN ('journee', 'matin', 'apres-midi')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Add matricule column to agents_dsi
    try {
      await client.query(`ALTER TABLE hub_calendrier.agents_dsi ADD COLUMN IF NOT EXISTS matricule TEXT DEFAULT ''`);
    } catch (e) {}

    // Dates d'arrivée / de départ saisies à la main (priment sur le Studio RH ;
    // utilisées par le KPI « tickets fermés par agent présent »).
    try {
      await client.query(`ALTER TABLE hub_calendrier.agents_dsi ADD COLUMN IF NOT EXISTS date_arrivee DATE`);
      await client.query(`ALTER TABLE hub_calendrier.agents_dsi ADD COLUMN IF NOT EXISTS date_depart DATE`);
    } catch (e) {}

    // Couleur d'affichage par direction/service (calendrier DSI)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_calendrier.service_colors (
        service_key TEXT PRIMARY KEY,
        service TEXT NOT NULL,
        couleur TEXT NOT NULL,
        updated_by TEXT,
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);

    // Demabs table - synced from Oracle rh_tps_demabs
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_calendrier.demabs (
        id SERIAL PRIMARY KEY,
        matricule TEXT NOT NULL,
        nom TEXT DEFAULT '',
        prenom TEXT DEFAULT '',
        date_debut DATE,
        date_fin DATE,
        type_absence TEXT DEFAULT '',
        motif TEXT DEFAULT '',
        periode_debut TEXT DEFAULT '',
        periode_fin TEXT DEFAULT '',
        statut TEXT DEFAULT '',
        commentaire TEXT DEFAULT '',
        raw_data JSONB DEFAULT '{}',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_demabs_matricule ON hub_calendrier.demabs (matricule)`);
    } catch (e) {}
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_demabs_date_debut ON hub_calendrier.demabs (date_debut)`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE hub_calendrier.demabs ADD COLUMN IF NOT EXISTS nom TEXT DEFAULT ''`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE hub_calendrier.demabs ADD COLUMN IF NOT EXISTS prenom TEXT DEFAULT ''`);
    } catch (e) {}

    // Email automation tables
    await client.query(`CREATE TABLE IF NOT EXISTS hub.email_automations (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        frequency TEXT NOT NULL DEFAULT 'daily:08:00',
        enabled INTEGER DEFAULT 1,
        content_type TEXT DEFAULT 'calendar_daily',
        content_url TEXT DEFAULT '',
        subject_template TEXT DEFAULT '',
        condition_type TEXT DEFAULT 'none',
        condition_value TEXT DEFAULT '',
        last_sent_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS hub.email_automation_recipients (
        id SERIAL PRIMARY KEY,
        automation_id INTEGER NOT NULL REFERENCES hub.email_automations(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        name TEXT DEFAULT '',
        source TEXT DEFAULT 'manual'
    )`);
    try { await client.query(`ALTER TABLE hub.email_automation_recipients ADD CONSTRAINT uq_automation_recipient UNIQUE (automation_id, email)`);
    } catch (_) { /* déjà existante */ }
    await client.query(`CREATE TABLE IF NOT EXISTS hub.email_automation_logs (
        id SERIAL PRIMARY KEY,
        automation_id INTEGER NOT NULL REFERENCES hub.email_automations(id) ON DELETE CASCADE,
        recipient_email TEXT NOT NULL,
        subject TEXT,
        status TEXT NOT NULL DEFAULT 'sent',
        error_message TEXT,
        sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

    // O365 calendar subscriptions
    await client.query(`CREATE TABLE IF NOT EXISTS hub_calendrier.o365_calendars (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        calendar_id TEXT DEFAULT '',
        enabled INTEGER DEFAULT 1,
        default_categorie TEXT DEFAULT 'reunion',
        last_sync_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS hub_calendrier.o365_events (
        id SERIAL PRIMARY KEY,
        calendar_id INTEGER NOT NULL REFERENCES hub_calendrier.o365_calendars(id) ON DELETE CASCADE,
        o365_id TEXT NOT NULL,
        subject TEXT DEFAULT '',
        body_preview TEXT DEFAULT '',
        start_date TIMESTAMP,
        end_date TIMESTAMP,
        is_all_day INTEGER DEFAULT 0,
        location TEXT DEFAULT '',
        organizer TEXT DEFAULT '',
        categorie TEXT DEFAULT 'reunion',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(calendar_id, o365_id)
    )`);
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_o365_events_calendar_date ON hub_calendrier.o365_events (calendar_id, start_date)`);
    } catch (e) {}
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_o365_calendars_enabled ON hub_calendrier.o365_calendars (enabled)`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE hub_calendrier.o365_calendars ADD COLUMN IF NOT EXISTS default_categorie TEXT DEFAULT 'reunion'`);
    } catch (e) {}

    // Hotline tables
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS hub_calendrier.agents_hotline_defaults (
        id SERIAL PRIMARY KEY,
        agent_username VARCHAR(255) NOT NULL REFERENCES hub_calendrier.agents_dsi(username) ON DELETE CASCADE,
        jour_semaine INTEGER NOT NULL CHECK (jour_semaine >= 1 AND jour_semaine <= 5),
        semaine_type VARCHAR(10) NOT NULL DEFAULT 'les2' CHECK (semaine_type IN ('paire','impaire','les2')),
        periode VARCHAR(10) NOT NULL DEFAULT 'journee' CHECK (periode IN ('matin','apres-midi','journee'))
      )`);
    } catch (e) {}
    try {
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_hotline_defaults_unique ON hub_calendrier.agents_hotline_defaults (agent_username, jour_semaine, semaine_type, periode)`);
    } catch (e) {}
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS hub_calendrier.hotline_overrides (
        id SERIAL PRIMARY KEY,
        agent_username VARCHAR(255) NOT NULL REFERENCES hub_calendrier.agents_dsi(username) ON DELETE CASCADE,
        date DATE NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true
      )`);
    } catch (e) {}
    try {
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_hotline_overrides_unique ON hub_calendrier.hotline_overrides (agent_username, date)`);
    } catch (e) {}
    try {
      await client.query(`ALTER TABLE hub_calendrier.hotline_overrides ADD COLUMN IF NOT EXISTS periode VARCHAR(20) NOT NULL DEFAULT ''`);
    } catch (e) {}
    try {
      // Drop old index without periode
      try {
        await client.query(`DROP INDEX IF EXISTS hub_calendrier.idx_hotline_overrides_unique CASCADE`);
      } catch (e) {
        // Index may not exist, that's ok
      }

      // Clean up duplicate hotline_overrides (keep latest id for each agent/date/periode combo)
      try {
        await client.query(`
          DELETE FROM hub_calendrier.hotline_overrides h1
          WHERE id NOT IN (
            SELECT MAX(id) FROM hub_calendrier.hotline_overrides h2
            WHERE h2.agent_username = h1.agent_username
            AND h2.date = h1.date
            AND h2.periode = h1.periode
            GROUP BY h2.agent_username, h2.date, h2.periode
          )
        `);
      } catch (e) {
        // Table might not have duplicates, that's ok
      }

      // Create unique index on (agent_username, date, periode)
      try {
        await client.query(`CREATE UNIQUE INDEX idx_hotline_overrides_unique ON hub_calendrier.hotline_overrides (agent_username, date, periode)`);
        console.log('[PG DB] Created idx_hotline_overrides_unique with periode');
      } catch (e) {
        if (!e.message?.includes('already exists')) {
          console.log('[PG DB] Index note:', e.message);
        }
      }
    } catch (e) {
      console.log('[PG DB] Error managing hotline index:', e.message);
    }

    // Vacances et jours fériés
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS hub_calendrier.vacances (
        id SERIAL PRIMARY KEY,
        date_debut DATE NOT NULL,
        date_fin DATE NOT NULL,
        label VARCHAR(255) NOT NULL,
        type VARCHAR(20) NOT NULL DEFAULT 'ferie' CHECK (type IN ('ferie', 'vacances')),
        created_by VARCHAR(255) DEFAULT 'admin',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
    } catch (e) {}
    try {
      await client.query(`CREATE INDEX IF NOT EXISTS idx_vacances_dates ON hub_calendrier.vacances (date_debut, date_fin)`);
    } catch (e) {}

    // Set default fiscal_year_column for known rubriques
    try {
      await client.query(`UPDATE finance.field_mapping_rubriques SET fiscal_year_column = 'COMMANDE_CMD_DATECOMMANDE' WHERE name = 'Commandes' AND (fiscal_year_column IS NULL OR fiscal_year_column = '')`);
    } catch (e) {}
    try {
      await client.query(`UPDATE finance.field_mapping_rubriques SET fiscal_year_column = 'FACTURE_DATENTREE' WHERE name = 'Factures' AND (fiscal_year_column IS NULL OR fiscal_year_column = '')`);
    } catch (e) {}

    // Add created_by_email column to backlog if missing
    try {
      await client.query(`
        ALTER TABLE hub.backlog ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255)
      `);
    } catch (e) {}

    // Track which backlog items have been included in a release
    try {
      // Backfill UNIQUEMENT à la création de la colonne. Sinon (exécuté à chaque
      // démarrage), tout backlog complété depuis la dernière release serait
      // immédiatement marqué comme publié → la montée de version afficherait 0.
      const relCol = await client.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema='hub' AND table_name='backlog' AND column_name='released_at'"
      );
      const releasedAtExisted = relCol.rows.length > 0;
      await client.query(`ALTER TABLE hub.backlog ADD COLUMN IF NOT EXISTS released_at TIMESTAMP`);
      if (!releasedAtExisted) {
        // Première création : on considère l'existant déjà publié pour ne pas le refaire surgir.
        await client.query(`
          UPDATE hub.backlog SET released_at = COALESCE(updated_at, CURRENT_TIMESTAMP)
          WHERE status = 'completed' AND released_at IS NULL
        `);
      }
    } catch (e) { console.error('[MIGRATIONS] backlog.released_at:', e.message); }

    // Tiles and tile_links for dashboard
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.tiles (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        icon VARCHAR(255),
        description TEXT,
        status VARCHAR(50) DEFAULT 'active',
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Visibilité des « vrais modules » de l'app (cf. shared/modules-registry.js)
    // Un module sans ligne est considéré visible par défaut.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.module_settings (
        module_key VARCHAR(100) PRIMARY KEY,
        is_visible BOOLEAN DEFAULT true,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.tile_links (
        id SERIAL PRIMARY KEY,
        tile_id INTEGER NOT NULL REFERENCES hub.tiles(id) ON DELETE CASCADE,
        label VARCHAR(255) NOT NULL,
        url VARCHAR(1024) NOT NULL,
        is_internal INTEGER DEFAULT 0,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Doctrines table for Notes de service et doctrines
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.doctrines (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        content TEXT NOT NULL,
        category VARCHAR(100),
        doctrine_date DATE NOT NULL,
        created_by VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_doctrines_category ON hub.doctrines(category)
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_doctrines_date ON hub.doctrines(doctrine_date DESC)
    `);

    // Commentaires ancrés sur le document de doctrine (docs/DOCTRINE-DSI.md)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.doctrine_comments (
        id SERIAL PRIMARY KEY,
        section_key VARCHAR(255),
        section_title TEXT,
        content TEXT NOT NULL,
        created_by VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_doctrine_comments_section ON hub.doctrine_comments(section_key)
    `);

    // Revue de chaque doctrine (règle) par les administrateurs : état OK / à voir /
    // à supprimer + commentaire, sans modifier le document markdown lui-même.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.doctrine_reviews (
        id SERIAL PRIMARY KEY,
        item_key VARCHAR(80) UNIQUE NOT NULL,
        section_key VARCHAR(255),
        section_title TEXT,
        rule_excerpt TEXT,
        status VARCHAR(20) NOT NULL,
        comment TEXT,
        reviewed_by VARCHAR(255),
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_doctrine_reviews_status ON hub.doctrine_reviews(status)
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.changelog_versions (
        id SERIAL PRIMARY KEY,
        version VARCHAR(20) NOT NULL,
        release_date VARCHAR(20),
        changes JSONB NOT NULL DEFAULT '[]',
        release_notes_md TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Add release_notes_md column if missing (safe migration)
    try {
      await client.query(`ALTER TABLE hub.changelog_versions ADD COLUMN IF NOT EXISTS release_notes_md TEXT`);
    } catch (e) {
      console.log('[PG DB] ALTER release_notes_md skipped:', e.message);
    }

    // Seed changelog from JSON file if table is empty
    try {
      const clCount = await client.query('SELECT COUNT(*) FROM hub.changelog_versions');
      if (parseInt(clCount.rows[0].count) === 0) {
        const clPath = require('path').join(__dirname, '..', 'data', 'changelog.json');
        const fsSync = require('fs');
        if (fsSync.existsSync(clPath)) {
          const cl = JSON.parse(fsSync.readFileSync(clPath, 'utf8'));
          const history = (cl.history || []).slice().reverse();
          for (const v of history) {
            await client.query(
              'INSERT INTO hub.changelog_versions (version, release_date, changes) VALUES ($1, $2, $3)',
              [v.version, v.date || null, JSON.stringify(v.changes || [])]
            );
          }
          console.log(`[PG DB] Seeded ${history.length} changelog versions from JSON`);
        }
      }
    } catch (e) {
      console.log('[PG DB] Changelog seed skipped:', e.message);
    }

    // Table de tâches personnelles (Mes Tâches)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.user_tasks (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        description TEXT NOT NULL,
        echeance DATE,
        statut TEXT DEFAULT 'a_faire',
        notes TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_user_tasks_username ON hub.user_tasks(username)`);

    // ─── Champs unifiés pour tâches d'équipe et contexte multi-modules ──────
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS is_team_task BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS team_group_id UUID`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS team_group_name TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS created_by TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS context_source TEXT DEFAULT 'personal'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS context_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS context_title TEXT`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_user_tasks_context ON hub.user_tasks(context_source, context_id)`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_user_tasks_team ON hub.user_tasks(team_group_id) WHERE team_group_id IS NOT NULL`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS todo_task_id TEXT`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_user_tasks_todo ON hub.user_tasks(todo_task_id) WHERE todo_task_id IS NOT NULL`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS refus_raison TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS priority TEXT DEFAULT 'normale'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS taken_by TEXT`); } catch (e) {}
    // ID de l'OnboardingTask RH Studio dont cette tâche est le miroir DSI Hub
    // (poussée via POST /api/tasks/external/rh-studio) : permet le rappel
    // d'acquittement automatique côté RH Studio quand elle passe à 'terminé'
    // (cf. tasks.controller.js updateTaskStatus).
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS rh_studio_task_id INTEGER`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_user_tasks_rh_studio ON hub.user_tasks(rh_studio_task_id) WHERE rh_studio_task_id IS NOT NULL`); } catch (e) {}
    // Tâches d'arbitrage (formulaires de demande, cf. hub.request_forms.
    // arbitrage_*) : contrairement au cycle normal a_faire/en_cours/terminé,
    // une tâche d'arbitrage se termine par une DÉCISION (favorable/
    // défavorable), avec justification obligatoire si défavorable — cf.
    // POST /api/tasks/:source/:id/arbitrage. is_arbitrage distingue ces
    // tâches des tâches normales pour l'UI (boutons dédiés dans le ticket).
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS is_arbitrage BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS arbitrage_decision TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_tasks ADD COLUMN IF NOT EXISTS arbitrage_comment TEXT`); } catch (e) {}
    try { await client.query(`
        CREATE TABLE IF NOT EXISTS hub.todo_reunion_task_map (
            reunion_id  INTEGER NOT NULL,
            task_idx    INTEGER NOT NULL,
            username    TEXT    NOT NULL,
            todo_task_id TEXT   NOT NULL,
            PRIMARY KEY (reunion_id, task_idx, username)
        )
    `); } catch (e) {}

    // responsable_username sur les tâches standalone projet (pour matching fiable par username)
    try { await client.query(`ALTER TABLE projets.projet_taches_standalone ADD COLUMN IF NOT EXISTS responsable_username TEXT DEFAULT ''`); } catch (e) {}

    // created_by_username sur les tâches standalone projet (pour droits d'édition)
    try { await client.query(`ALTER TABLE projets.projet_taches_standalone ADD COLUMN IF NOT EXISTS created_by_username TEXT DEFAULT ''`); } catch (e) {}

    // Table de préférences utilisateur (indépendante de hub.users — pas de FK, survit aux DROP CASCADE)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.user_prefs (
        username TEXT PRIMARY KEY,
        task_alert_email BOOLEAN DEFAULT FALSE,
        task_assign_alert BOOLEAN DEFAULT FALSE,
        ms_todo_sync BOOLEAN DEFAULT FALSE,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    try { await client.query(`ALTER TABLE hub.user_prefs ADD COLUMN IF NOT EXISTS task_assign_alert BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_prefs ADD COLUMN IF NOT EXISTS dashboard_columns SMALLINT DEFAULT 3`); } catch (e) {}
    // Normalise les préférences sur un username en minuscules. Des lignes « machevalier » et
    // « MaChevalier » coexistaient : l'interface lisait l'une, la notification l'autre, avec un
    // résultat différent. On conserve la ligne déjà en minuscules (celle utilisée par l'interface),
    // sinon la plus récente.
    try {
      await client.query(`
        WITH ranked AS (
          SELECT ctid,
                 ROW_NUMBER() OVER (
                   PARTITION BY LOWER(username)
                   ORDER BY (username = LOWER(username)) DESC, updated_at DESC NULLS LAST, ctid DESC
                 ) AS rn
          FROM hub.user_prefs
        )
        DELETE FROM hub.user_prefs p
        USING ranked r
        WHERE p.ctid = r.ctid AND r.rn > 1
      `);
      await client.query(`UPDATE hub.user_prefs SET username = LOWER(username) WHERE username <> LOWER(username)`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_user_prefs_username_lower ON hub.user_prefs(LOWER(username))`);
    } catch (e) { console.warn('[PG DB] normalisation user_prefs:', e.message); }
    // Thème visuel (mode sombre) : NULL = valeur par défaut du navigateur.
    try { await client.query(`ALTER TABLE hub.user_prefs ADD COLUMN IF NOT EXISTS theme VARCHAR(10) DEFAULT NULL`); } catch (e) {}

    // ─── Aide contextuelle par page (paramétrable dans /admin/aides) ─────────────
    // id SERIAL pour rester compatible avec pgDb.run (qui ajoute RETURNING id),
    // page_path UNIQUE pour permettre l'upsert ON CONFLICT (page_path).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.page_help (
        id           SERIAL PRIMARY KEY,
        page_path    TEXT UNIQUE NOT NULL,
        content      TEXT,
        content_html TEXT,
        created_by   TEXT,
        updated_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Préférence d'alerte mail quotidienne (Mes Tâches) — colonne legacy dans hub.users, conservée pour compatibilité
    try { await client.query(`ALTER TABLE hub.users ADD COLUMN IF NOT EXISTS task_alert_email BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.users ADD COLUMN IF NOT EXISTS requester_phone VARCHAR(30)`); } catch (e) {}

    // Journal global de tous les emails envoyés par l'application
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.email_logs (
        id SERIAL PRIMARY KEY,
        recipient TEXT NOT NULL,
        subject TEXT,
        status TEXT DEFAULT 'sent',
        error_message TEXT,
        source TEXT DEFAULT 'system',
        sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_email_logs_sent_at ON hub.email_logs(sent_at DESC)`); } catch (e) {}

    // Journal de tous les SMS envoyés via Frizbi
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.sms_logs (
        id SERIAL PRIMARY KEY,
        recipient TEXT NOT NULL,
        message TEXT,
        sender_id TEXT DEFAULT 'IVRY',
        status TEXT DEFAULT 'sent',
        error_message TEXT,
        source TEXT DEFAULT 'system',
        created_by TEXT,
        sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_sms_logs_sent_at ON hub.sms_logs(sent_at DESC)`); } catch (e) {}
    // Suivi de délivrance (envois en masse Frizbi)
    for (const col of [
      'campaign_id TEXT', 'frizbi_sms_id TEXT', 'contact_id TEXT',
      'delivery_status TEXT', 'delivery_detail TEXT', 'delivery_checked_at TIMESTAMP'
    ]) {
      try { await client.query(`ALTER TABLE hub.sms_logs ADD COLUMN IF NOT EXISTS ${col}`); } catch (e) {}
    }
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_sms_logs_campaign ON hub.sms_logs(campaign_id)`); } catch (e) {}

    // Table de notes génériques pour toutes les tâches (Mes Tâches)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.task_notes (
        id SERIAL PRIMARY KEY,
        source TEXT NOT NULL,
        task_id TEXT NOT NULL,
        content TEXT,
        type TEXT DEFAULT 'comment',
        filename TEXT,
        filepath TEXT,
        created_by TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_task_notes_src ON hub.task_notes(source, task_id)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.task_notes ADD COLUMN IF NOT EXISTS file_missing BOOLEAN DEFAULT FALSE`); } catch (e) {}

    // Classification personnelle des tâches (Mes tâches) : chaque utilisateur définit ses classes
    // (ex. Projets, MCO, Support) et range ses tâches dedans (une classe max par tâche).
    // Rattachement par username (jamais user.id : cf. JWT SQLite ≠ hub.users).
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.user_task_classes (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        name TEXT NOT NULL,
        color TEXT DEFAULT '#6366f1',
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);
    // scope : 'personal' (visible de son auteur seul) ou 'team' (partagée avec tout le service de l'auteur)
    try { await client.query(`ALTER TABLE hub.user_task_classes ADD COLUMN IF NOT EXISTS scope TEXT DEFAULT 'personal'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.user_task_classes ADD COLUMN IF NOT EXISTS service_code TEXT`); } catch (e) {}
    // Équipe cible d'une classe 'team' : groupe de techniciens (hub_tickets.technician_groups)
    try { await client.query(`ALTER TABLE hub.user_task_classes ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES hub_tickets.technician_groups(id) ON DELETE CASCADE`); } catch (e) {}
    try { await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_user_task_classes_name ON hub.user_task_classes(LOWER(username), LOWER(name))`); } catch (e) {}
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.user_task_class_links (
        username TEXT NOT NULL,
        source TEXT NOT NULL,
        task_id TEXT NOT NULL,
        class_id INTEGER NOT NULL REFERENCES hub.user_task_classes(id) ON DELETE CASCADE,
        PRIMARY KEY (username, source, task_id)
      )
    `);
    // Classe système « Logiciel » (pour tout le monde) : le rattachement d'une tâche porte alors un logiciel (magapp.apps).
    try { await client.query(`ALTER TABLE hub.user_task_class_links ADD COLUMN IF NOT EXISTS software_id INTEGER REFERENCES magapp.apps(id) ON DELETE SET NULL`); } catch (e) {}
    try {
      await client.query(`INSERT INTO hub.user_task_classes (username, name, color, scope)
        SELECT '__system__', 'Logiciel', '#0ea5e9', 'software'
        WHERE NOT EXISTS (SELECT 1 FROM hub.user_task_classes WHERE scope = 'software')`);
    } catch (e) { console.error('[PG DB] classe système Logiciel:', e.message); }

    // ── Migration fuseau horaire — LOT tâches (hub.user_tasks / hub.task_notes) ──────────
    // Même problème que le LOT 1 hub_tickets (cf. commentaire LOT 1 en haut de fichier) :
    // session DB en UTC + DEFAULT CURRENT_TIMESTAMP / NOW() → heure murale UTC stockée dans
    // une colonne `timestamp` SANS fuseau, que node-postgres relit ensuite en Europe/Paris
    // (TZ forcée sur le process) → une tâche créée à 14h45 est affichée 12h45, soit 2h trop
    // tôt, dans l'activité du ticket. Le journal des événements est juste car
    // hub_tickets.ticket_history.created_at est déjà en timestamptz (LOT 1).
    // On convertit en timestamptz en déclarant l'existant comme UTC (AT TIME ZONE 'UTC'),
    // ce qui restitue l'instant réel — sans changement de code ni de front.
    // Écritures concernées : toutes en heure UTC (DEFAULT CURRENT_TIMESTAMP, NOW(),
    // paramètre Date node-pg) → conversion correcte, y compris pour les données existantes.
    for (const [sch, tbl, col] of [
      ['hub', 'user_tasks', 'created_at'],
      ['hub', 'user_tasks', 'updated_at'],
      ['hub', 'task_notes', 'created_at'],
    ]) {
      try {
        await client.query(`
          DO $$
          BEGIN
            IF EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = '${sch}' AND table_name = '${tbl}'
                AND column_name = '${col}' AND data_type = 'timestamp without time zone'
            ) THEN
              EXECUTE 'ALTER TABLE ${sch}.${tbl} ALTER COLUMN ${col} TYPE timestamptz USING ${col} AT TIME ZONE ''UTC''';
              RAISE NOTICE '[tz] ${sch}.${tbl}.${col} -> timestamptz';
            END IF;
          END $$;
        `);
      } catch (e) { console.log('[DB][tz] skip', sch, tbl, col, ':', e.message); }
    }
    console.log('[DB][tz] LOT tâches (user_tasks / task_notes) vérifié');

    // Notifications in-app (mentions @) — mail récapitulatif à 20h si non lues
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.user_notifications (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'mention',
        title TEXT,
        body TEXT,
        link TEXT,
        source TEXT,
        entity_id TEXT,
        actor_username TEXT,
        actor_name TEXT,
        read_at TIMESTAMP,
        mailed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_user_notif_user ON hub.user_notifications(username, read_at)`); } catch (e) {}

    // Préférence sync Microsoft Todo — colonne legacy dans hub.users, conservée pour compatibilité
    try { await client.query(`ALTER TABLE hub.users ADD COLUMN IF NOT EXISTS ms_todo_sync BOOLEAN DEFAULT FALSE`); } catch (e) {}

    // ─── Migration GLPI → hub_tickets + seed ─────────────────────
    // Migration GLPI -> hub_tickets : désactivée par défaut (GLPI n'est plus la source des tickets).
    // Réactivable ponctuellement avec GLPI_TICKETS_MIGRATION=1.
    if (!GLPI_TICKETS_MIGRATION_ENABLED) {
        console.log('[PG DB] migration tickets GLPI ignorée (GLPI_TICKETS_MIGRATION=0)');
    } else try {
        await client.query(`
            INSERT INTO hub_tickets.tickets (glpi_id, title, content, status, priority, urgency, impact, category, type, date_creation, date_mod, date_closed, date_solved, location, solution, source, entity, requester_name, email_alt, requester_email_22)
            SELECT glpi_id, title, content, status, priority, urgency, impact, category, type,
                   CASE WHEN date_creation::text ~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}' THEN date_creation::text::TIMESTAMP ELSE NULL END,
                   CASE WHEN date_mod::text ~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}' THEN date_mod::text::TIMESTAMP ELSE NULL END,
                   CASE WHEN date_closed::text ~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}' THEN date_closed::text::TIMESTAMP ELSE NULL END,
                   CASE WHEN date_solved::text ~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}' THEN date_solved::text::TIMESTAMP ELSE NULL END,
                   location, solution, 'hub', entity, requester_name, email_alt, requester_email_22 FROM glpi.tickets
            ON CONFLICT (glpi_id) DO UPDATE SET
                title = EXCLUDED.title, content = EXCLUDED.content,
                priority = EXCLUDED.priority, urgency = EXCLUDED.urgency, impact = EXCLUDED.impact,
                category = EXCLUDED.category, type = EXCLUDED.type,
                -- Le Hub est maître de son propre historique de traitement :
                -- on n'écrase plus une date posée par l'application (résolution,
                -- clôture, solution rédigée par un agent) avec la valeur du
                -- miroir GLPI, souvent vide ou antérieure. Sans cette garde,
                -- un ticket résolu dans le Hub perdait sa date_solved à chaque
                -- démarrage du backend et ne pouvait plus être auto-clos.
                date_mod = GREATEST(hub_tickets.tickets.date_mod, EXCLUDED.date_mod),
                date_closed = CASE WHEN hub_tickets.tickets.status IN (6, 7)
                                   THEN COALESCE(hub_tickets.tickets.date_closed, EXCLUDED.date_closed)
                                   ELSE NULL END,
                date_solved = CASE WHEN hub_tickets.tickets.status IN (5, 6, 7)
                                   THEN COALESCE(hub_tickets.tickets.date_solved, EXCLUDED.date_solved)
                                   ELSE NULL END,
                location = EXCLUDED.location,
                solution = COALESCE(NULLIF(hub_tickets.tickets.solution, ''), EXCLUDED.solution),
                entity = EXCLUDED.entity, requester_name = EXCLUDED.requester_name,
                email_alt = EXCLUDED.email_alt, requester_email_22 = EXCLUDED.requester_email_22
        `);
        await client.query(`UPDATE hub_tickets.tickets SET source = 'hub' WHERE source IS NULL OR source = 'glpi'`);
        await client.query(`
            INSERT INTO hub_tickets.ticket_status (id, label) SELECT id, label FROM glpi.ticket_status
            ON CONFLICT (id) DO NOTHING
        `);
        await client.query(`
            INSERT INTO hub_tickets.ticket_status (id, label) VALUES
            (4, 'En attente utilisateur'), (5, 'Résolu'), (6, 'Fermé'), (8, 'Rejeté')
            ON CONFLICT (id) DO NOTHING
        `);
        await client.query(`
            INSERT INTO hub_tickets.observers (ticket_id, user_id, name, login, email)
            SELECT ticket_id, user_id, name, login, email FROM glpi.observers
            ON CONFLICT (ticket_id, user_id) DO NOTHING
        `);
        await client.query(`
            INSERT INTO hub_tickets.ticket_followups (ticket_id, content, content_hash, author_name, author_email, is_private, date_creation)
            SELECT ticket_id, content, content_hash, author_name, author_email, is_private,
                   CASE WHEN date_creation::text ~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}' THEN date_creation::text::TIMESTAMP ELSE NULL END FROM glpi.ticket_followups
            ON CONFLICT (ticket_id, content_hash, date_creation) DO NOTHING
        `);
        console.log('[PG DB] hub_tickets migration from glpi completed');
    } catch (e) {
        console.log('[PG DB] hub_tickets migration skip:', e.message);
    }

    // Migrate date columns from TEXT to TIMESTAMP (after GLPI copy) — idempotent :
    // on ne migre que les colonnes encore en TEXT (no-op si déjà TIMESTAMP), et le
    // garde regex écarte les valeurs vides/invalides (ex. '0000-00-00') au lieu de planter.
    try {
        const dateCols = ['date_creation', 'date_mod', 'date_closed', 'date_solved'];
        const { rows: colTypes } = await client.query(`
            SELECT column_name, data_type FROM information_schema.columns
            WHERE table_schema = 'hub_tickets' AND table_name = 'tickets' AND column_name = ANY($1)
        `, [dateCols]);
        const textCols = colTypes
            .filter(c => c.data_type === 'text' || c.data_type.includes('character'))
            .map(c => c.column_name);
        for (const col of textCols) {
            await client.query(
                `ALTER TABLE hub_tickets.tickets ALTER COLUMN ${col} TYPE TIMESTAMP ` +
                `USING CASE WHEN ${col} ~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}' THEN ${col}::TIMESTAMP ELSE NULL END`
            );
        }
        if (textCols.length) console.log('[PG DB] hub_tickets.tickets date columns migrated to TIMESTAMP:', textCols.join(', '));
    } catch (e) {
        console.log('[PG DB] date column migration skip:', e.message);
    }

    // Nettoyage : date_solved/date_closed doivent être NULL si le statut ne correspond pas
    try {
        await client.query(`
            UPDATE hub_tickets.tickets
            SET date_closed = NULL
            WHERE status NOT IN (6, 7) AND date_closed IS NOT NULL
        `);
        await client.query(`
            UPDATE hub_tickets.tickets
            SET date_solved = NULL
            WHERE status NOT IN (5, 6, 7) AND date_solved IS NOT NULL
        `);
    } catch (e) {
        console.log('[PG DB] cleanup date_solved/date_closed skip:', e.message);
    }

    try {
        // Mail de résolution : nouvelle mise en forme, appliquée seulement si le modèle
        // n'a pas été personnalisé (identique à l'ancien modèle par défaut).
        await client.query(`UPDATE hub_tickets.notification_templates SET body_html = $1 WHERE slug = 'ticket_resolved' AND body_html = $2`,
            ['<h2 style="margin:0 0 16px 0;font-size:20px;line-height:1.35;color:#1e293b">{{ticket_title}}</h2><p style="margin:0 0 12px 0">Bonjour {{recipient_name}},</p><p style="margin:0 0 12px 0">Votre demande n°&nbsp;{{ticket_id}} a été résolue par <strong>{{technician_name}}</strong>. Voici la réponse apportée :</p><div style="margin:0 0 20px 0;padding:12px 16px;background:#f0fdf4;border-left:4px solid #22c55e;border-radius:6px;color:#334155">{{solution_text}}</div><p style="margin:0"><a href="{{ticket_url}}" style="display:inline-block;background:#22c55e;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:600">Voir le ticket</a></p>',
             '<h2>Ticket #{{ticket_id}} - {{ticket_title}}</h2><p>Bonjour {{recipient_name}},</p><p>Votre ticket a été résolu par <strong>{{technician_name}}</strong>.</p><blockquote style="border-left:4px solid #22c55e;padding:8px 16px;margin:8px 0;">{{solution_text}}</blockquote><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#22c55e;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Voir la solution</a></p>']);
    } catch (e) { console.log('[PG DB] mise à jour modèle ticket_resolved :', e.message); }

    try {
        // Seed sequence
        await client.query(`INSERT INTO hub_tickets.ticket_sequence (last_id) SELECT COALESCE(MAX(glpi_id), 10000000) FROM hub_tickets.tickets`);

        // Seed notification templates
        await client.query(`
            INSERT INTO hub_tickets.notification_templates (slug, label, subject, body_html) VALUES
            ('ticket_created', 'Création de ticket', '{{app_name}} - Ticket #{{ticket_id}} créé : {{ticket_title}}', '<h2>Ticket #{{ticket_id}} - {{ticket_title}}</h2><p>Bonjour {{recipient_name}},</p><p>Un nouveau ticket a été créé :</p><table cellpadding="4"><tr><td><strong>Priorité :</strong></td><td>{{priority_label}}</td></tr><tr><td><strong>Type :</strong></td><td>{{type_label}}</td></tr><tr><td><strong>Statut :</strong></td><td>{{status_label}}</td></tr></table><p>{{ticket_content}}</p><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#6366f1;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Voir le ticket</a></p>'),
            ('ticket_assigned', 'Assignation de ticket', '{{app_name}} - Ticket #{{ticket_id}} vous a été assigné', '<h2>Ticket #{{ticket_id}} - {{ticket_title}}</h2><p>Bonjour {{assignee_name}},</p><p>Le ticket <strong>#{{ticket_id}}</strong> vous a été assigné.</p><table cellpadding="4"><tr><td><strong>Priorité :</strong></td><td>{{priority_label}}</td></tr><tr><td><strong>Demandeur :</strong></td><td>{{requester_name}}</td></tr></table><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#6366f1;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Voir le ticket</a></p>'),
            ('ticket_status_changed', 'Changement de statut', '{{app_name}} - Ticket #{{ticket_id}} : {{old_status}} → {{new_status}}', '<h2>Ticket #{{ticket_id}} - {{ticket_title}}</h2><p>Le statut du ticket est passé de <strong>{{old_status}}</strong> à <strong>{{new_status}}</strong>.</p><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#6366f1;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Voir le ticket</a></p>'),
            ('ticket_new_comment', 'Nouveau commentaire', '{{app_name}} - Nouveau commentaire sur le ticket #{{ticket_id}}', '<h2>Ticket #{{ticket_id}} - {{ticket_title}}</h2><p><strong>{{author_name}}</strong> a ajouté un commentaire :</p><blockquote style="border-left:4px solid #6366f1;padding:8px 16px;margin:8px 0;">{{comment_content}}</blockquote><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#6366f1;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Voir le ticket</a></p>'),
            ('ticket_comment_reply', 'Réponse à un ticket', '[Ticket #{{ticket_id}}] Réponse à votre demande', '<p>Bonjour {{recipient_name}},</p><p>Vous avez reçu une réponse concernant votre ticket <strong>#{{ticket_id}} – {{ticket_title}}</strong> :</p><blockquote style="border-left:4px solid #6366f1;padding-left:12px;margin:12px 0;color:#374151;">{{comment_content}}</blockquote><p style="margin-top:16px;"><a href="{{reply_url}}" style="display:inline-block;padding:10px 20px;background:#6366f1;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">↩ Répondre à ce message</a></p><p style="font-size:12px;color:#94a3b8;">Ou copiez ce lien : {{reply_url}}</p><p>Cordialement,<br>{{author_name}}</p>'),
            ('sla_warning', 'Alerte SLA - Limite proche', '{{app_name}} - ALERTE SLA : Ticket #{{ticket_id}} approche de la limite', '<h2>⚠️ Alerte SLA</h2><p>Le ticket <strong>#{{ticket_id}} - {{ticket_title}}</strong> approche de sa deadline.</p><p><strong>{{sla_type}} :</strong> {{sla_deadline}}</p><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#ef4444;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Agir maintenant</a></p>'),
            ('sla_breached', 'Dépassement SLA', '{{app_name}} - DÉPASSEMENT SLA : Ticket #{{ticket_id}}', '<h2>🚨 Dépassement SLA</h2><p>Le ticket <strong>#{{ticket_id}} - {{ticket_title}}</strong> a dépassé sa deadline.</p><p><strong>{{sla_type}} :</strong> {{sla_deadline}}</p><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#dc2626;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Voir le ticket</a></p>'),
            ('ticket_resolved', 'Ticket résolu', '{{app_name}} - Ticket #{{ticket_id}} résolu', '<h2 style="margin:0 0 16px 0;font-size:20px;line-height:1.35;color:#1e293b">{{ticket_title}}</h2><p style="margin:0 0 12px 0">Bonjour {{recipient_name}},</p><p style="margin:0 0 12px 0">Votre demande n°&nbsp;{{ticket_id}} a été résolue par <strong>{{technician_name}}</strong>. Voici la réponse apportée :</p><div style="margin:0 0 20px 0;padding:12px 16px;background:#f0fdf4;border-left:4px solid #22c55e;border-radius:6px;color:#334155">{{solution_text}}</div><p style="margin:0"><a href="{{ticket_url}}" style="display:inline-block;background:#22c55e;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:600">Voir le ticket</a></p>'),
            ('ticket_closed', 'Ticket fermé', '{{app_name}} - Ticket #{{ticket_id}} fermé', '<h2>Ticket #{{ticket_id}} - {{ticket_title}}</h2><p>Le ticket est maintenant fermé.</p><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#6366f1;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Voir le ticket</a></p>'),
            ('ticket_reopened', 'Ticket réouvert', '{{app_name}} - Ticket #{{ticket_id}} réouvert', '<h2>Ticket #{{ticket_id}} - {{ticket_title}}</h2><p>Le ticket a été réouvert par <strong>{{reopened_by}}</strong>.</p><p><a href="{{app_url}}/tickets/{{ticket_id}}" style="background:#f59e0b;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Voir le ticket</a></p>'),
            ('live_summary', 'Résumé échange live', '[DSI Support] Résumé de votre échange live — Ticket #{{ticket_id}}', '<div style="font-family:ui-sans-serif,system-ui,sans-serif;max-width:600px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0"><div style="background:linear-gradient(135deg,#6366f1,#818cf8);padding:20px 24px;color:#fff"><div style="font-size:18px;font-weight:700">💬 Résumé de votre échange DSI</div><div style="font-size:13px;opacity:0.85;margin-top:4px">{{ticket_title}}</div></div><div style="padding:20px 24px"><p style="font-size:14px;color:#374151">Bonjour <strong>{{recipient_name}}</strong>,</p><p style="font-size:14px;color:#374151">Voici le résumé de votre échange avec le support DSI :</p></div><div style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0"><a href="{{app_url}}/tickets/{{ticket_id}}" style="color:#6366f1;font-size:13px">→ Voir le ticket #{{ticket_id}}</a></div></div>')
            ON CONFLICT (slug) DO NOTHING
        `);

        // Seed triggers
        await client.query(`
            INSERT INTO hub_tickets.notification_triggers (event, template_slug, recipient_type) VALUES
            -- Création de ticket
            ('ticket.created', 'ticket_created', 'requester'),
            ('ticket.created', 'ticket_created', 'technician'),
            ('ticket.created', 'ticket_created', 'group'),
            ('ticket.created', 'ticket_created', 'supervisor'),
            ('ticket.created', 'ticket_created', 'watchers'),
            -- Assignation de ticket
            ('ticket.assigned', 'ticket_assigned', 'technician'),
            ('ticket.assigned', 'ticket_assigned', 'requester'),
            ('ticket.assigned', 'ticket_assigned', 'group'),
            ('ticket.assigned', 'ticket_assigned', 'supervisor'),
            -- Changement de statut
            ('ticket.status_changed', 'ticket_status_changed', 'requester'),
            ('ticket.status_changed', 'ticket_status_changed', 'technician'),
            ('ticket.status_changed', 'ticket_status_changed', 'group'),
            ('ticket.status_changed', 'ticket_status_changed', 'watchers'),
            -- Nouveau commentaire
            ('ticket.comment_added', 'ticket_new_comment', 'requester'),
            ('ticket.comment_added', 'ticket_new_comment', 'watchers'),
            ('ticket.comment_added', 'ticket_new_comment', 'technician'),
            ('ticket.comment_added', 'ticket_new_comment', 'group'),
            -- Alerte SLA (limite proche)
            ('ticket.sla_warning', 'sla_warning', 'technician'),
            ('ticket.sla_warning', 'sla_warning', 'group'),
            ('ticket.sla_warning', 'sla_warning', 'supervisor'),
            ('ticket.sla_warning', 'sla_warning', 'admin'),
            -- Dépassement SLA
            ('ticket.sla_breached', 'sla_breached', 'technician'),
            ('ticket.sla_breached', 'sla_breached', 'group'),
            ('ticket.sla_breached', 'sla_breached', 'supervisor'),
            ('ticket.sla_breached', 'sla_breached', 'admin'),
            -- Ticket résolu
            ('ticket.resolved', 'ticket_resolved', 'requester'),
            ('ticket.resolved', 'ticket_resolved', 'watchers'),
            ('ticket.resolved', 'ticket_resolved', 'admin'),
            -- Ticket fermé
            ('ticket.closed', 'ticket_closed', 'requester'),
            ('ticket.closed', 'ticket_closed', 'technician'),
            ('ticket.closed', 'ticket_closed', 'group'),
            ('ticket.closed', 'ticket_closed', 'admin'),
            ('ticket.closed', 'ticket_closed', 'watchers'),
            -- Ticket réouvert
            ('ticket.reopened', 'ticket_reopened', 'technician'),
            ('ticket.reopened', 'ticket_reopened', 'group'),
            ('ticket.reopened', 'ticket_reopened', 'supervisor'),
            ('ticket.reopened', 'ticket_reopened', 'watchers')
            ON CONFLICT (event, recipient_type) DO NOTHING
        `);

        console.log('[PG DB] hub_tickets tables ready');
    } catch (e) {
        console.log('[PG DB] hub_tickets seed skip:', e.message);
    }

    // Projet de regroupement : sert seulement à rassembler des sous-projets
    try { await client.query('ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS est_regroupement BOOLEAN DEFAULT FALSE'); } catch (e) { console.error('[Projets] colonne est_regroupement:', e.message); }
    // Motif et conditions de réouverture d'une pause, raison d'une annulation
    try { await client.query('ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS pause_motif TEXT, ADD COLUMN IF NOT EXISTS pause_conditions TEXT, ADD COLUMN IF NOT EXISTS annulation_motif TEXT'); } catch (e) { console.error('[Projets] colonnes pause/annulation:', e.message); }
    // Projet réalisé en vibecoding
    try { await client.query('ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS est_vibecoding BOOLEAN DEFAULT FALSE'); } catch (e) { console.error('[Projets] colonne est_vibecoding:', e.message); }
    // Migration: is_mini_projet column
    try { await client.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='projets' AND table_name='projets' AND column_name='is_mini_projet') THEN ALTER TABLE projets.projets ADD COLUMN is_mini_projet BOOLEAN DEFAULT FALSE; END IF; END $$;`); } catch (e) {}
    // Gouvernance (méthode projets) : coût, saisine de la DG hors score, décision d'arbitrage
    try {
      await client.query(`ALTER TABLE projets.projets
        ADD COLUMN IF NOT EXISTS budget_investissement NUMERIC,
        ADD COLUMN IF NOT EXISTS cout_annuel NUMERIC,
        ADD COLUMN IF NOT EXISTS saisine_dg_motifs TEXT,
        ADD COLUMN IF NOT EXISTS decision_arbitrage TEXT,
        ADD COLUMN IF NOT EXISTS date_arbitrage TEXT,
        ADD COLUMN IF NOT EXISTS commentaire_arbitrage TEXT`);
    } catch (e) { console.error('[Projets] colonnes gouvernance:', e.message); }

    // PMO agents assignments table
    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.pmo_assignments (
        id SERIAL PRIMARY KEY,
        pmo_username TEXT NOT NULL,
        agent_username TEXT,
        service_code TEXT,
        secteur_code TEXT,
        direction_code TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_pmo_assign_pmo ON projets.pmo_assignments(pmo_username);`); } catch (e) {}

    // Chef de projet → services assignment table
    await client.query(`
      CREATE TABLE IF NOT EXISTS projets.chef_projet_services (
        id SERIAL PRIMARY KEY,
        chef_projet_username TEXT NOT NULL,
        service_code TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    try { await client.query(`ALTER TABLE projets.chef_projet_services ALTER COLUMN service_code DROP NOT NULL`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_cp_services_username ON projets.chef_projet_services(chef_projet_username);`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_cp_services_code ON projets.chef_projet_services(service_code);`); } catch (e) {}

    // ── Live chat ──────────────────────────────────────────────────────
    try { await client.query(`ALTER TABLE hub_tickets.tickets ADD COLUMN IF NOT EXISTS is_live BOOLEAN DEFAULT false`); } catch (e) {}

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.live_sessions (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER,
        user_username VARCHAR(255),
        user_display_name VARCHAR(255),
        user_email VARCHAR(255),
        tech_username VARCHAR(255),
        tech_display_name VARCHAR(255),
        status VARCHAR(50) DEFAULT 'waiting',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        claimed_at TIMESTAMPTZ,
        closed_at TIMESTAMPTZ
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.live_messages (
        id SERIAL PRIMARY KEY,
        session_id INTEGER REFERENCES hub_tickets.live_sessions(id) ON DELETE CASCADE,
        sender_type VARCHAR(10) DEFAULT 'user',
        sender_name VARCHAR(255),
        sender_username VARCHAR(255),
        content TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_live_messages_session ON hub_tickets.live_messages(session_id);`); } catch (e) {}
    // Attachments support (non-destructive migrations)
    try { await client.query(`ALTER TABLE hub_tickets.live_messages ADD COLUMN IF NOT EXISTS attachment_url VARCHAR(500)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_messages ADD COLUMN IF NOT EXISTS attachment_name VARCHAR(255)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_messages ADD COLUMN IF NOT EXISTS attachment_missing BOOLEAN DEFAULT FALSE`); } catch (e) {}
    // Live auth
    try { await client.query(`ALTER TABLE hub_tickets.live_sessions ADD COLUMN IF NOT EXISTS auth_method VARCHAR(20) DEFAULT 'guest'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_sessions ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ DEFAULT NOW()`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_sessions ADD COLUMN IF NOT EXISTS close_reason VARCHAR(50)`); } catch (e) {}
    // Ensure id column has proper serial/default/PK (survives CREATE TABLE IF NOT EXISTS being a no-op)
    try { await client.query(`ALTER TABLE hub_tickets.live_sessions ALTER COLUMN id SET NOT NULL`); } catch (e) {}
    try { await client.query(`CREATE SEQUENCE IF NOT EXISTS hub_tickets.live_sessions_id_seq`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_sessions ALTER COLUMN id SET DEFAULT nextval('hub_tickets.live_sessions_id_seq'::regclass)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_sessions ADD PRIMARY KEY (id)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_messages ALTER COLUMN id SET NOT NULL`); } catch (e) {}
    try { await client.query(`CREATE SEQUENCE IF NOT EXISTS hub_tickets.live_messages_id_seq`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_messages ALTER COLUMN id SET DEFAULT nextval('hub_tickets.live_messages_id_seq'::regclass)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_messages ADD PRIMARY KEY (id)`); } catch (e) {}
    try { await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.live_otp_codes (
        id SERIAL PRIMARY KEY,
        username VARCHAR(100),
        email VARCHAR(255) NOT NULL,
        display_name VARCHAR(255),
        code VARCHAR(4) NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_otp_codes ADD COLUMN IF NOT EXISTS username VARCHAR(100)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.live_sessions ADD COLUMN IF NOT EXISTS app_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.technician_profiles ADD COLUMN IF NOT EXISTS mobile_phone VARCHAR(30)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_tickets.technician_profiles ADD COLUMN IF NOT EXISTS is_emergency_contact BOOLEAN DEFAULT FALSE`); } catch (e) {}
    try { await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.live_satisfaction (
        id SERIAL PRIMARY KEY,
        session_id INTEGER REFERENCES hub_tickets.live_sessions(id) ON DELETE CASCADE,
        ticket_id INTEGER,
        rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
        comment TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `); } catch (e) {}

    // Mail collector TIMESTAMPTZ conversions
    try { await client.query('ALTER TABLE hub_tickets.mail_collector_logs ALTER COLUMN run_at TYPE TIMESTAMPTZ'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.mail_collectors ALTER COLUMN last_run TYPE TIMESTAMPTZ'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.mail_collectors ALTER COLUMN next_run TYPE TIMESTAMPTZ'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.mail_collectors ALTER COLUMN created_at TYPE TIMESTAMPTZ'); } catch (e) {}
    try { await client.query('ALTER TABLE hub_tickets.mail_collectors ALTER COLUMN updated_at TYPE TIMESTAMPTZ'); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.mail_collectors ADD COLUMN IF NOT EXISTS success_folder TEXT DEFAULT NULL"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.mail_rules ADD COLUMN IF NOT EXISTS category_id INTEGER DEFAULT NULL REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.mail_rules ADD COLUMN IF NOT EXISTS software_id INTEGER DEFAULT NULL REFERENCES magapp.apps(id) ON DELETE SET NULL"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.ticket_email_mapping ADD COLUMN IF NOT EXISTS mail_rule_id INTEGER DEFAULT NULL"); } catch (e) {}
    // Fil Outlook (Graph conversationId) : rattache une réponse au ticket créé par le mail d'origine
    try { await client.query("ALTER TABLE hub_tickets.ticket_email_mapping ADD COLUMN IF NOT EXISTS conversation_id VARCHAR(255)"); } catch (e) {}
    try { await client.query("CREATE INDEX IF NOT EXISTS idx_ticket_email_mapping_conv ON hub_tickets.ticket_email_mapping(conversation_id)"); } catch (e) {}
    // Supprimer la contrainte FK sur mail_rule_id si elle existe (migration corrective)
    try { await client.query("ALTER TABLE hub_tickets.ticket_email_mapping DROP CONSTRAINT IF EXISTS ticket_email_mapping_mail_rule_id_fkey"); } catch (e) {}

    // ─── Filtres sauvegardés (liste tickets) ──────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.saved_filters (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        scope VARCHAR(20) NOT NULL DEFAULT 'personal',
        filters JSONB NOT NULL,
        created_by VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Migration corrective : colonne scope peut manquer si la table existait déjà
    try { await client.query("ALTER TABLE hub_tickets.saved_filters ADD COLUMN IF NOT EXISTS scope VARCHAR(20) NOT NULL DEFAULT 'personal'"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.saved_filters ADD COLUMN IF NOT EXISTS filters JSONB"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.saved_filters ADD COLUMN IF NOT EXISTS created_by VARCHAR(255)"); } catch (e) {}
    // Réparation SERIAL id : anciennes tables perdaient la séquence → id=NULL à l'INSERT
    try { await client.query("CREATE SEQUENCE IF NOT EXISTS hub_tickets.saved_filters_id_seq"); } catch (e) {}
    try { await client.query("UPDATE hub_tickets.saved_filters SET id = nextval('hub_tickets.saved_filters_id_seq') WHERE id IS NULL"); } catch (e) {}
    try { await client.query("SELECT setval('hub_tickets.saved_filters_id_seq', GREATEST((SELECT COALESCE(MAX(id),0) FROM hub_tickets.saved_filters), 1))"); } catch (e) {}
    try { await client.query("ALTER TABLE hub_tickets.saved_filters ALTER COLUMN id SET DEFAULT nextval('hub_tickets.saved_filters_id_seq')"); } catch (e) {}
    try { await client.query("ALTER SEQUENCE hub_tickets.saved_filters_id_seq OWNED BY hub_tickets.saved_filters.id"); } catch (e) {}

    // ─── Téléphonie hotline (import CCSupervisor) ──────────────────────
    try { await require('../modules/tickets/services/hotline-stats.service').ensureTables(); } catch (e) { console.error('[Hotline] tables:', e.message); }
    // ─── Chatbot data.gouv (cache du catalogue) ────────────────────────
    try { await require('../modules/datagouv/catalog').ensureTables(); } catch (e) { console.error('[DataGouv] tables:', e.message); }

    // Live chat destinations
    try { await client.query("ALTER TABLE hub_tickets.live_sessions ADD COLUMN IF NOT EXISTS chat_type VARCHAR(20) DEFAULT 'ville'"); } catch (e) {}

    // ─── hub.ville_config ─────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.ville_config (
        id SERIAL PRIMARY KEY,
        nom VARCHAR(255),
        code_postal VARCHAR(10),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // ─── hub.elus ──────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.elus (
        id SERIAL PRIMARY KEY,
        civilite VARCHAR(10),
        nom VARCHAR(255) NOT NULL,
        prenom VARCHAR(255) NOT NULL,
        email VARCHAR(255),
        telephone VARCHAR(20),
        role VARCHAR(100) NOT NULL,
        delegation VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    // Civilité (M. / Mme) ajoutée après coup pour les bases existantes.
    try { await client.query('ALTER TABLE hub.elus ADD COLUMN IF NOT EXISTS civilite VARCHAR(10)'); } catch (e) {}
    // Sexe (M/F), liste politique d'origine, et délégations multiples (une élu·e peut
    // cumuler plusieurs délégations, ex. les adjoint·es). `delegation` reste la version
    // texte (résumé) pour les consommateurs existants (ex. routage tickets).
    try { await client.query('ALTER TABLE hub.elus ADD COLUMN IF NOT EXISTS sexe VARCHAR(1)'); } catch (e) {}
    try { await client.query('ALTER TABLE hub.elus ADD COLUMN IF NOT EXISTS liste VARCHAR(255)'); } catch (e) {}
    try { await client.query("ALTER TABLE hub.elus ADD COLUMN IF NOT EXISTS delegations JSONB DEFAULT '[]'::jsonb"); } catch (e) {}
    try { await client.query('ALTER TABLE hub.elus ALTER COLUMN delegation TYPE TEXT'); } catch (e) {}
    // Reprise : la colonne `delegation` contenait historiquement la liste politique
    // (import Excel). On la déplace vers `liste` si ce n'est pas déjà fait.
    try {
      await client.query(`UPDATE hub.elus SET liste = delegation WHERE (liste IS NULL OR liste = '') AND delegation IS NOT NULL AND delegation != ''`);
      await client.query(`UPDATE hub.elus SET sexe = CASE civilite WHEN 'Mme' THEN 'F' WHEN 'M.' THEN 'M' ELSE sexe END WHERE sexe IS NULL`);
    } catch (e) { console.error('[PG DB] migration hub.elus:', e.message); }

    // ─── hub.sites ────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.sites (
        id SERIAL PRIMARY KEY,
        code_bien VARCHAR(50),
        nom VARCHAR(255) NOT NULL,
        categorie VARCHAR(100),
        abbreviation VARCHAR(50),
        adresse TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Ajouter colonnes si elles n'existent pas
    try { await client.query(`ALTER TABLE hub.sites ADD COLUMN IF NOT EXISTS code_bien VARCHAR(50)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.sites ADD COLUMN IF NOT EXISTS categorie VARCHAR(100)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.sites ADD COLUMN IF NOT EXISTS abbreviation VARCHAR(50)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.sites ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub.sites ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION`); } catch (e) {}
    // Géocodage manuel : bloque l'écrasement automatique par Nominatim
    try { await client.query(`ALTER TABLE hub.sites ADD COLUMN IF NOT EXISTS geocoded_manually BOOLEAN DEFAULT FALSE`); } catch (e) {}

    // ─── hub.ecoles ───────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.ecoles (
        id SERIAL PRIMARY KEY,
        nom VARCHAR(255) NOT NULL,
        adresse TEXT,
        code_postal VARCHAR(10),
        email VARCHAR(255),
        telephone VARCHAR(20),
        directeur VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // ─── Gestion documentaire centralisée (hub_docs) ─────────────────────────
    // Tous les modules (certificats, projets, contrats, tickets, telecom,
    // rencontres, tasks, live, etc.) stockent leurs pièces jointes ici.
    // documents = pièce logique avec versions, document_versions = N versions.
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_docs;');
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_docs.documents (
        id SERIAL PRIMARY KEY,
        module VARCHAR(50) NOT NULL,
        entity_type VARCHAR(50) NOT NULL DEFAULT 'attachment',
        entity_id VARCHAR(100) NOT NULL,
        title VARCHAR(500) NOT NULL,
        current_version INTEGER NOT NULL DEFAULT 1,
        metadata JSONB DEFAULT '{}'::jsonb,
        created_by VARCHAR(100),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        deleted_at TIMESTAMPTZ
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_hub_docs_entity ON hub_docs.documents(module, entity_type, entity_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_hub_docs_module ON hub_docs.documents(module) WHERE deleted_at IS NULL`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_hub_docs_title ON hub_docs.documents(title)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_docs.document_versions (
        id SERIAL PRIMARY KEY,
        document_id INTEGER NOT NULL REFERENCES hub_docs.documents(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        filename VARCHAR(500) NOT NULL,
        original_name VARCHAR(500) NOT NULL,
        mimetype VARCHAR(200),
        size BIGINT,
        storage_backend VARCHAR(20) NOT NULL DEFAULT 'smb',
        storage_ref TEXT NOT NULL,
        metadata JSONB DEFAULT '{}'::jsonb,
        uploaded_by VARCHAR(100),
        uploaded_at TIMESTAMPTZ DEFAULT NOW(),
        is_missing BOOLEAN DEFAULT FALSE,
        UNIQUE (document_id, version)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_doc_versions_doc ON hub_docs.document_versions(document_id)`);

    // Trace des migrations one-shot depuis tables legacy
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_docs.migration_log (
        id SERIAL PRIMARY KEY,
        source_table VARCHAR(100) NOT NULL,
        source_id VARCHAR(100) NOT NULL,
        document_id INTEGER REFERENCES hub_docs.documents(id) ON DELETE SET NULL,
        version_id INTEGER REFERENCES hub_docs.document_versions(id) ON DELETE SET NULL,
        migrated_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (source_table, source_id)
      )
    `);

    // Configuration du stockage PAR MODULE (mode mixte filesystem / Alfresco).
    //   backend       : 'filesystem' | 'alfresco' | 'both' (double écriture)
    //   ged_root_path : chemin racine Alfresco spécifique au module
    //                   (node UUID ou chemin relatif à Company Home) ; vide = racine globale.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_docs.module_storage_config (
        module VARCHAR(50) PRIMARY KEY,
        backend VARCHAR(20) NOT NULL DEFAULT 'filesystem',
        ged_root_path VARCHAR(500),
        updated_by VARCHAR(100),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Journal des bascules/migrations de stockage (FS ↔ GED), avec vérification.
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_docs.ged_migration_log (
        id SERIAL PRIMARY KEY,
        module VARCHAR(50) NOT NULL,
        direction VARCHAR(20) NOT NULL,
        item_type VARCHAR(30) NOT NULL,
        item_ref VARCHAR(200) NOT NULL,
        source_ref TEXT,
        target_ref TEXT,
        size_bytes BIGINT,
        sha256_source VARCHAR(64),
        sha256_target VARCHAR(64),
        status VARCHAR(20) NOT NULL,
        error TEXT,
        run_id VARCHAR(50),
        dry_run BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        created_by VARCHAR(100),
        UNIQUE (module, direction, item_type, item_ref, run_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ged_migration_run ON hub_docs.ged_migration_log(run_id)`);

    // ─── hub_stocks — Module de gestion des stocks ───────────────
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_stocks;');

    // Magasins
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.stores (
        id SERIAL PRIMARY KEY,
        code VARCHAR(50) UNIQUE,
        name VARCHAR(255) NOT NULL,
        address TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Droits par magasin (résolus par username, comme tickets)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.store_members (
        id SERIAL PRIMARY KEY,
        store_id INTEGER NOT NULL REFERENCES hub_stocks.stores(id) ON DELETE CASCADE,
        username VARCHAR(255) NOT NULL,
        role VARCHAR(20) NOT NULL DEFAULT 'viewer' CHECK (role IN ('viewer','operator','manager')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(store_id, username)
      );
    `);

    // Lieux de stockage paramétrables (hiérarchie via parent_id)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.storage_locations (
        id SERIAL PRIMARY KEY,
        store_id INTEGER NOT NULL REFERENCES hub_stocks.stores(id) ON DELETE CASCADE,
        code VARCHAR(50),
        name VARCHAR(255) NOT NULL,
        parent_id INTEGER REFERENCES hub_stocks.storage_locations(id) ON DELETE SET NULL,
        description TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Catalogue articles
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.items (
        id SERIAL PRIMARY KEY,
        reference VARCHAR(255) UNIQUE,
        label VARCHAR(500) NOT NULL,
        category VARCHAR(100),
        brand VARCHAR(255),
        model VARCHAR(255),
        ean VARCHAR(64),
        specs JSONB DEFAULT '{}'::jsonb,
        tracking_mode VARCHAR(20) NOT NULL DEFAULT 'batch' CHECK (tracking_mode IN ('batch','serial')),
        unit VARCHAR(50) DEFAULT 'unité',
        min_threshold INTEGER DEFAULT 0,
        photo_document_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Niveaux de stock par article / magasin / emplacement / type (normal|loan)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.stock_levels (
        id SERIAL PRIMARY KEY,
        item_id INTEGER NOT NULL REFERENCES hub_stocks.items(id) ON DELETE CASCADE,
        store_id INTEGER NOT NULL REFERENCES hub_stocks.stores(id) ON DELETE CASCADE,
        location_id INTEGER REFERENCES hub_stocks.storage_locations(id) ON DELETE SET NULL,
        stock_type VARCHAR(20) NOT NULL DEFAULT 'normal' CHECK (stock_type IN ('normal','loan')),
        quantity INTEGER NOT NULL DEFAULT 0,
        min_threshold INTEGER DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(item_id, store_id, location_id, stock_type)
      );
    `);

    // Journal des mouvements (source de vérité)
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.movements (
        id SERIAL PRIMARY KEY,
        item_id INTEGER NOT NULL REFERENCES hub_stocks.items(id) ON DELETE CASCADE,
        serial_item_id INTEGER,
        store_id INTEGER NOT NULL REFERENCES hub_stocks.stores(id) ON DELETE CASCADE,
        location_id INTEGER REFERENCES hub_stocks.storage_locations(id) ON DELETE SET NULL,
        counterpart_store_id INTEGER REFERENCES hub_stocks.stores(id) ON DELETE SET NULL,
        type VARCHAR(20) NOT NULL CHECK (type IN ('in','out','transfer','loan_out','loan_return','adjust')),
        stock_type VARCHAR(20) NOT NULL DEFAULT 'normal' CHECK (stock_type IN ('normal','loan')),
        quantity INTEGER NOT NULL,
        reason TEXT,
        reference VARCHAR(255),
        created_by VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_members_user ON hub_stocks.store_members(username)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_members_store ON hub_stocks.store_members(store_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_locations_store ON hub_stocks.storage_locations(store_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_levels_item ON hub_stocks.stock_levels(item_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_levels_store ON hub_stocks.stock_levels(store_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_movements_item ON hub_stocks.movements(item_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_movements_store ON hub_stocks.movements(store_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_movements_created ON hub_stocks.movements(created_at DESC)');

    // ─── hub_stocks — Réception de commande (Phase 2) ────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.receptions (
        id SERIAL PRIMARY KEY,
        order_number VARCHAR(255),
        store_id INTEGER NOT NULL REFERENCES hub_stocks.stores(id) ON DELETE CASCADE,
        supplier VARCHAR(255),
        status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','partial','received')),
        notes TEXT,
        received_by VARCHAR(255),
        received_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.reception_lines (
        id SERIAL PRIMARY KEY,
        reception_id INTEGER NOT NULL REFERENCES hub_stocks.receptions(id) ON DELETE CASCADE,
        item_id INTEGER REFERENCES hub_stocks.items(id) ON DELETE SET NULL,
        reference VARCHAR(255),
        label VARCHAR(500),
        ean VARCHAR(64),
        quantity_received INTEGER NOT NULL DEFAULT 0,
        tracking_mode VARCHAR(20) NOT NULL DEFAULT 'batch' CHECK (tracking_mode IN ('batch','serial')),
        location_id INTEGER REFERENCES hub_stocks.storage_locations(id) ON DELETE SET NULL,
        specs JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Articles unitaires (sérialisés) — serial_number nullable = saisie différée
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.serial_items (
        id SERIAL PRIMARY KEY,
        item_id INTEGER NOT NULL REFERENCES hub_stocks.items(id) ON DELETE CASCADE,
        store_id INTEGER NOT NULL REFERENCES hub_stocks.stores(id) ON DELETE CASCADE,
        location_id INTEGER REFERENCES hub_stocks.storage_locations(id) ON DELETE SET NULL,
        serial_number VARCHAR(255),
        status VARCHAR(20) NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','loaned','delivered','reserved')),
        order_number VARCHAR(255),
        reception_id INTEGER REFERENCES hub_stocks.receptions(id) ON DELETE SET NULL,
        specs JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_receptions_store ON hub_stocks.receptions(store_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_receptions_order ON hub_stocks.receptions(order_number)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_reclines_reception ON hub_stocks.reception_lines(reception_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_serials_item ON hub_stocks.serial_items(item_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_serials_store ON hub_stocks.serial_items(store_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_serials_status ON hub_stocks.serial_items(status)');

    // ─── hub_stocks — Sorties (BL signé) & Prêts (Phase 3) ───────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.deliveries (
        id SERIAL PRIMARY KEY,
        store_id INTEGER NOT NULL REFERENCES hub_stocks.stores(id) ON DELETE CASCADE,
        beneficiary_name VARCHAR(255),
        beneficiary_username VARCHAR(255),
        beneficiary_email VARCHAR(255),
        status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','signed','delivered')),
        signature_document_id INTEGER,
        signed_at TIMESTAMP,
        notes TEXT,
        delivered_by VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.delivery_lines (
        id SERIAL PRIMARY KEY,
        delivery_id INTEGER NOT NULL REFERENCES hub_stocks.deliveries(id) ON DELETE CASCADE,
        item_id INTEGER NOT NULL REFERENCES hub_stocks.items(id) ON DELETE CASCADE,
        serial_item_id INTEGER REFERENCES hub_stocks.serial_items(id) ON DELETE SET NULL,
        location_id INTEGER REFERENCES hub_stocks.storage_locations(id) ON DELETE SET NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.loans (
        id SERIAL PRIMARY KEY,
        store_id INTEGER NOT NULL REFERENCES hub_stocks.stores(id) ON DELETE CASCADE,
        item_id INTEGER NOT NULL REFERENCES hub_stocks.items(id) ON DELETE CASCADE,
        serial_item_id INTEGER REFERENCES hub_stocks.serial_items(id) ON DELETE SET NULL,
        borrower_name VARCHAR(255),
        borrower_username VARCHAR(255),
        borrower_email VARCHAR(255),
        quantity INTEGER NOT NULL DEFAULT 1,
        loaned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        due_date DATE,
        returned_at TIMESTAMP,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','returned')),
        signature_document_id INTEGER,
        delivered_by VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_deliveries_store ON hub_stocks.deliveries(store_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_dlines_delivery ON hub_stocks.delivery_lines(delivery_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_loans_store ON hub_stocks.loans(store_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_stocks_loans_status ON hub_stocks.loans(status)');

    // ─── hub_stocks — Gabarits de BL & livraison 2 phases (Phase 4) ─
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_stocks.bl_templates (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        base_document_id INTEGER,
        fields JSONB DEFAULT '[]'::jsonb,
        is_default BOOLEAN DEFAULT FALSE,
        created_by VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Livraison en 2 phases : colonnes additionnelles (non destructif)
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD COLUMN IF NOT EXISTS template_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD COLUMN IF NOT EXISTS prepared_by VARCHAR(255)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD COLUMN IF NOT EXISTS prepared_at TIMESTAMP`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD COLUMN IF NOT EXISTS preparer_signature_document_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD COLUMN IF NOT EXISTS recipient_signature_document_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD COLUMN IF NOT EXISTS bl_document_id INTEGER`); } catch (e) {}
    // Étendre le statut pour inclure 'prepared'
    try { await client.query(`ALTER TABLE hub_stocks.deliveries DROP CONSTRAINT IF EXISTS deliveries_status_check`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD CONSTRAINT deliveries_status_check CHECK (status IN ('draft','prepared','signed','delivered'))`); } catch (e) {}

    // Migration stocks → parc : ajout des colonnes de référence aux équipements du parc
    try { await client.query(`ALTER TABLE hub_stocks.stock_levels ADD COLUMN IF NOT EXISTS parc_itemtype TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.stock_levels ADD COLUMN IF NOT EXISTS parc_glpi_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.stock_levels ALTER COLUMN item_id DROP NOT NULL`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.stock_levels DROP CONSTRAINT IF EXISTS hub_stocks_stock_levels_item_id_store_id_location_id_stock_type_key`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.stock_levels DROP CONSTRAINT IF EXISTS stock_levels_item_id_store_id_location_id_stock_type_key`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.stock_levels ADD CONSTRAINT stock_levels_parc_unique UNIQUE (parc_itemtype, parc_glpi_id, store_id, location_id, stock_type)`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_stocks_levels_parc ON hub_stocks.stock_levels(parc_itemtype, parc_glpi_id)`); } catch (e) {}

    try { await client.query(`ALTER TABLE hub_stocks.movements ADD COLUMN IF NOT EXISTS parc_itemtype TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.movements ADD COLUMN IF NOT EXISTS parc_glpi_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.movements ALTER COLUMN item_id DROP NOT NULL`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_stocks_movements_parc ON hub_stocks.movements(parc_itemtype, parc_glpi_id)`); } catch (e) {}

    try { await client.query(`ALTER TABLE hub_stocks.reception_lines ADD COLUMN IF NOT EXISTS parc_itemtype TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.reception_lines ADD COLUMN IF NOT EXISTS parc_glpi_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.reception_lines ALTER COLUMN item_id DROP NOT NULL`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_stocks_reclines_parc ON hub_stocks.reception_lines(parc_itemtype, parc_glpi_id)`); } catch (e) {}

    try { await client.query(`ALTER TABLE hub_stocks.serial_items ADD COLUMN IF NOT EXISTS parc_itemtype TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.serial_items ADD COLUMN IF NOT EXISTS parc_glpi_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.serial_items ALTER COLUMN item_id DROP NOT NULL`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_stocks_serials_parc ON hub_stocks.serial_items(parc_itemtype, parc_glpi_id)`); } catch (e) {}

    try { await client.query(`ALTER TABLE hub_stocks.delivery_lines ADD COLUMN IF NOT EXISTS parc_itemtype TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.delivery_lines ADD COLUMN IF NOT EXISTS parc_glpi_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.delivery_lines ALTER COLUMN item_id DROP NOT NULL`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_stocks_dlines_parc ON hub_stocks.delivery_lines(parc_itemtype, parc_glpi_id)`); } catch (e) {}

    try { await client.query(`ALTER TABLE hub_stocks.loans ADD COLUMN IF NOT EXISTS parc_itemtype TEXT`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.loans ADD COLUMN IF NOT EXISTS parc_glpi_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.loans ALTER COLUMN item_id DROP NOT NULL`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_stocks_loans_parc ON hub_stocks.loans(parc_itemtype, parc_glpi_id)`); } catch (e) {}

    // ─── Gabarits partagés (BL / remise / retour) + sorties « remise/retour » mobilité ─
    try { await client.query(`ALTER TABLE hub_stocks.bl_templates ADD COLUMN IF NOT EXISTS category VARCHAR(20) DEFAULT 'bl'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD COLUMN IF NOT EXISTS kind VARCHAR(20) DEFAULT 'delivery'`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_stocks.deliveries ADD COLUMN IF NOT EXISTS meta JSONB DEFAULT '{}'::jsonb`); } catch (e) {}

    // ─── hub_parc.mobilite_* : liaison avec le stock ────
    try { await client.query(`ALTER TABLE hub_parc.mobilite_devices ADD COLUMN IF NOT EXISTS serial_item_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_parc.mobilite_devices ADD COLUMN IF NOT EXISTS store_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_parc.mobilite_devices ADD COLUMN IF NOT EXISTS last_delivery_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_parc.mobilite_events ADD COLUMN IF NOT EXISTS delivery_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_parc.mobilite_events ADD COLUMN IF NOT EXISTS source VARCHAR(20) DEFAULT 'import'`); } catch (e) {}
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_mob_dev_serialitem ON hub_parc.mobilite_devices(serial_item_id)`); } catch (e) {}

    // ─── Cycle de vie par état (stock / en_attribution / attribue / sorti) ────────
    try { await client.query(`ALTER TABLE hub_parc.mobilite_devices ADD COLUMN IF NOT EXISTS statut VARCHAR(20)`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_parc.mobilite_devices ADD COLUMN IF NOT EXISTS pret_due_date DATE`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_parc.mobilite_devices ADD COLUMN IF NOT EXISTS fiche_document_id INTEGER`); } catch (e) {}
    try { await client.query(`ALTER TABLE hub_parc.mobilite_devices ADD COLUMN IF NOT EXISTS attrib JSONB DEFAULT '{}'::jsonb`); } catch (e) {}
    try {
      await client.query(`
        UPDATE hub_parc.mobilite_devices SET statut = CASE
          WHEN last_action_norm = 'Retour' THEN 'stock'
          WHEN last_action_norm IN ('Vol','Cession') THEN 'sorti'
          WHEN last_action_norm IN ('Dotation','Mise à disposition','Prêt','Remplacement') THEN 'attribue'
          ELSE 'stock' END
        WHERE statut IS NULL`);
    } catch (e) { console.error('[DB] backfill mobilite statut:', e.message); }
    try { await client.query(`CREATE INDEX IF NOT EXISTS idx_mob_dev_statut ON hub_parc.mobilite_devices(statut)`); } catch (e) {}

    // ─── Module Réseau Ville (hub_reseau) — v2 DIP ────────────────
    // Données réelles extraites des DIP (Dossiers d'Infrastructure et de Production).
    // Géométrie en JSONB GeoJSON (PostGIS indisponible). Sites référencés via hub.sites.code_bien.
    try {
      await client.query('CREATE SCHEMA IF NOT EXISTS hub_reseau');

      // ENUM idempotents — v1
      await client.query(`DO $$ BEGIN CREATE TYPE hub_reseau.network_link_type AS ENUM ('FIBRE','WAN','OPERATEUR'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
      await client.query(`DO $$ BEGIN CREATE TYPE hub_reseau.network_operator AS ENUM ('LINKT','MOJI','RED','OTHER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
      await client.query(`DO $$ BEGIN CREATE TYPE hub_reseau.duct_status AS ENUM ('LIBRE','OCCUPE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
      await client.query(`DO $$ BEGIN CREATE TYPE hub_reseau.access_type AS ENUM ('FIBRE','WAN','ADSL','SDSL','4G'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
      // ENUM extension v2
      await client.query(`DO $$ BEGIN ALTER TYPE hub_reseau.network_link_type ADD VALUE IF NOT EXISTS 'LASER'; EXCEPTION WHEN others THEN NULL; END $$;`);
      await client.query(`DO $$ BEGIN ALTER TYPE hub_reseau.network_operator ADD VALUE IF NOT EXISTS 'SFR'; EXCEPTION WHEN others THEN NULL; END $$;`);
      await client.query(`DO $$ BEGIN ALTER TYPE hub_reseau.access_type ADD VALUE IF NOT EXISTS '3G'; EXCEPTION WHEN others THEN NULL; END $$;`);

      // ── Tables existantes enrichies ───────────────────────────────
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.network_links (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          site_a VARCHAR NOT NULL,
          site_b VARCHAR NOT NULL,
          type hub_reseau.network_link_type NOT NULL,
          capacity VARCHAR,
          operator hub_reseau.network_operator,
          carries_data BOOLEAN DEFAULT TRUE,
          carries_voice BOOLEAN DEFAULT FALSE,
          is_loop BOOLEAN DEFAULT FALSE,
          is_redundant BOOLEAN DEFAULT FALSE,
          geometry JSONB,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.network_access (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          site_code VARCHAR NOT NULL,
          type hub_reseau.access_type NOT NULL,
          operator hub_reseau.network_operator,
          mode VARCHAR,
          bandwidth VARCHAR,
          carries_data BOOLEAN DEFAULT TRUE,
          carries_voice BOOLEAN DEFAULT FALSE,
          comment TEXT,
          created_at TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.ducts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR,
          status hub_reseau.duct_status NOT NULL,
          capacity INTEGER,
          used_capacity INTEGER DEFAULT 0,
          geometry JSONB,
          created_at TIMESTAMP DEFAULT NOW()
        )
      `);
      // Colonnes additionnelles v2 (non-destructif)
      for (const col of [
        `ALTER TABLE hub_reseau.network_links ADD COLUMN IF NOT EXISTS bag_id VARCHAR`,
        `ALTER TABLE hub_reseau.network_links ADD COLUMN IF NOT EXISTS fo_pairs VARCHAR`,
        `ALTER TABLE hub_reseau.network_links ADD COLUMN IF NOT EXISTS port_a VARCHAR`,
        `ALTER TABLE hub_reseau.network_links ADD COLUMN IF NOT EXISTS port_b VARCHAR`,
        `ALTER TABLE hub_reseau.network_links ADD COLUMN IF NOT EXISTS vlan_trunk TEXT`,
        `ALTER TABLE hub_reseau.network_links ADD COLUMN IF NOT EXISTS notes TEXT`,
        `ALTER TABLE hub_reseau.network_links ADD COLUMN IF NOT EXISTS irf_stack_id INT`,
      ]) await client.query(col).catch(() => {});

      await client.query(`CREATE INDEX IF NOT EXISTS idx_links_site_a ON hub_reseau.network_links(site_a)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_links_site_b ON hub_reseau.network_links(site_b)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_access_site ON hub_reseau.network_access(site_code)`);

      // ── Nouvelles tables v2 ────────────────────────────────────────
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.irf_stacks (
          id SERIAL PRIMARY KEY,
          nom TEXT NOT NULL,
          irf_domain INT,
          ip_management TEXT,
          vlan_management INT DEFAULT 840,
          type_equipement TEXT,
          description TEXT,
          firmware TEXT,
          actif BOOLEAN DEFAULT TRUE,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.equipements (
          id SERIAL PRIMARY KEY,
          site_code TEXT,
          nom TEXT NOT NULL,
          type TEXT NOT NULL,
          modele TEXT,
          reference TEXT,
          ip_management TEXT,
          numero_serie TEXT,
          firmware TEXT,
          irf_stack_id INT REFERENCES hub_reseau.irf_stacks(id) ON DELETE SET NULL,
          irf_membre_num INT,
          boucle TEXT,
          localisation TEXT,
          statut TEXT DEFAULT 'PROD',
          notes TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.vlans (
          id SERIAL PRIMARY KEY,
          vlan_id INT UNIQUE NOT NULL,
          nom TEXT NOT NULL,
          description TEXT,
          adresse_ip TEXT,
          adresse_ip2 TEXT,
          dhcp_relay TEXT,
          passerelle TEXT,
          usage TEXT,
          actif BOOLEAN DEFAULT TRUE
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.liaisons_fo (
          id SERIAL PRIMARY KEY,
          site_a TEXT NOT NULL,
          site_b TEXT NOT NULL,
          libelle TEXT,
          paires TEXT,
          boite_jonction TEXT,
          capacite TEXT,
          boucle TEXT,
          statut TEXT DEFAULT 'ACTIF',
          notes TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      // ── Liens switchs (alimentés par l'API Infra réseau) ──────────
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.switch_links (
          id SERIAL PRIMARY KEY,
          ext_id INT,
          local_switch_id INT,
          local_hostname TEXT,
          local_alias TEXT,
          local_site_id TEXT,
          local_ip TEXT,
          local_port TEXT,
          local_port_description TEXT,
          remote_switch_id INT,
          remote_hostname TEXT,
          remote_alias TEXT,
          remote_site_id TEXT,
          remote_ip TEXT,
          remote_port TEXT,
          remote_port_description TEXT,
          is_intra_site BOOLEAN DEFAULT FALSE,
          synced_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_switch_links_local_site ON hub_reseau.switch_links(local_site_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_switch_links_remote_site ON hub_reseau.switch_links(remote_site_id)`);

      // ── Documents DXF (plans réseaux) ──────────────────────────────
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.dxf_documents (
          id SERIAL PRIMARY KEY,
          nom_fichier TEXT NOT NULL,
          calques JSONB DEFAULT '[]',
          points_calage JSONB DEFAULT '[]',
          bounds JSONB,
          cree_le TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.dxf_entites (
          id SERIAL PRIMARY KEY,
          document_id INT NOT NULL REFERENCES hub_reseau.dxf_documents(id) ON DELETE CASCADE,
          calque TEXT NOT NULL,
          type_entite TEXT NOT NULL,
          geojson JSONB NOT NULL,
          couleur TEXT,
          epaisseur INT,
          cree_le TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dxf_entites_doc ON hub_reseau.dxf_entites(document_id)`);
      // Paramètres de géoréférencement persistés (rappelés au ré-import du même fichier)
      await client.query(`ALTER TABLE hub_reseau.dxf_documents ADD COLUMN IF NOT EXISTS ajustement JSONB`);
      await client.query(`ALTER TABLE hub_reseau.dxf_documents ADD COLUMN IF NOT EXISTS transform JSONB`);
      // Géoréférencement conservé indépendamment du document : la suppression d'un DXF
      // n'efface pas son calage (rappelé au ré-import du même nom de fichier).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.dxf_calibrations (
          nom_fichier TEXT PRIMARY KEY,
          points_calage JSONB DEFAULT '[]',
          ajustement JSONB,
          transform JSONB,
          maj_le TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      // ── Synoptique réseau : disposition personnalisée des sites ────
      // Une ligne par vue (« default »). positions = { <nodeId>: { x, y }, … }
      // exprimé dans le repère du plan d'origine (1900 × 1277).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.synoptique_layout (
          vue TEXT PRIMARY KEY,
          positions JSONB NOT NULL DEFAULT '{}',
          maj_le TIMESTAMPTZ DEFAULT NOW(),
          maj_par TEXT
        )
      `);

      // Styles d'affichage par calque (visibilité + couleur), partagés entre documents.
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_reseau.dxf_layer_styles (
          calque TEXT PRIMARY KEY,
          couleur TEXT,
          visible BOOLEAN DEFAULT TRUE,
          maj_le TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      // ── Portails publics : étranger autorisé ou non, accès par jour (90 jours) ──
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.portails_publics (
          code TEXT PRIMARY KEY,
          etranger BOOLEAN NOT NULL,
          modifie_par TEXT,
          modifie_le TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS hub.portails_acces (
          jour DATE NOT NULL,
          code TEXT NOT NULL,
          ip TEXT NOT NULL,
          refuse BOOLEAN NOT NULL,
          pays TEXT,
          nb INT NOT NULL DEFAULT 1,
          dernier TIMESTAMPTZ DEFAULT NOW(),
          PRIMARY KEY (jour, code, ip, refuse)
        );
        CREATE INDEX IF NOT EXISTS portails_acces_dernier_idx ON hub.portails_acces (dernier DESC);
      `);

      // ── Définitions d'API « Infra » (générique, extensible) ───────
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.infra_apis (
          id SERIAL PRIMARY KEY,
          key TEXT UNIQUE NOT NULL,
          label TEXT,
          base_url TEXT,
          endpoint TEXT,
          api_key TEXT,
          header_name TEXT DEFAULT 'x-api-key',
          enabled BOOLEAN DEFAULT TRUE,
          last_sync_at TIMESTAMPTZ,
          last_sync_status TEXT,
          last_sync_count INT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name)
        VALUES ('reseau_links', 'API Liens réseau (switchs)', 'http://10.103.130.36:8080', '/api/links',
                'nhk_f525f12dc265cdd1b834e7cb26616831e781d403932358392166967b42556ff6', 'x-api-key')
        ON CONFLICT (key) DO NOTHING
      `);
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name)
        VALUES ('rh_studio_presence', 'API RH Studio (présence agents)', 'https://studiorh.ivry.local/api', '/agents/presence',
                'rh_75f6b6559d6fab7b820687b1dea7b1bfe3d526609af23117', 'x-api-key')
        ON CONFLICT (key) DO NOTHING
      `);
      // SDSI : adresse de l'application et secret partagé (MAGAPP_SSO_SECRET côté SDSI), à renseigner
      // dans /admin/infra ; désactivée tant qu'elle n'est pas configurée (pas de tuile).
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name, enabled)
        VALUES ('sdsi', 'SDSI (ateliers du Schéma Directeur des SI)', '', '/api/v1/auth/magapp', '', 'x-sdsi-key', FALSE)
        ON CONFLICT (key) DO NOTHING
      `);
      // Clé DISTINCTE de rh_studio_presence (lecture seule) : celle-ci doit
      // avoir la permission read_write côté RH Studio (création d'onboarding,
      // acquittement de tâche) — api_key à renseigner via /admin/infra une
      // fois la clé générée côté RH Studio (/parametres -> clés API).
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name, enabled)
        VALUES ('rh_studio_onboarding', 'API RH Studio (onboarding, écriture)', 'https://studiorh.ivry.local/api', '/onboarding',
                '', 'x-api-key', FALSE)
        ON CONFLICT (key) DO NOTHING
      `);

      // Bibliothèque de diagrammes BPMN (module /bpmn) : un diagramme = XML BPMN 2.0 +
      // métadonnées. `assets` (jsonb) liste les actifs concernés, recalculés côté serveur
      // à partir du XML : [{ type: 'application', id, name }] (applications du Magasin).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.bpmn_diagrams (
          id SERIAL PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT,
          xml TEXT NOT NULL,
          assets JSONB NOT NULL DEFAULT '[]'::jsonb,
          tags JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_bpmn_diagrams_assets ON hub.bpmn_diagrams USING GIN (assets)`);

      // Bureau en ligne OnlyOffice (aperçu docx en lecture seule dans l'explorateur de
      // documents /projets) — base_url = adresse que LE BACKEND appelle (moteur),
      // endpoint réutilisé ici pour l'adresse que LE NAVIGATEUR charge (souvent la même),
      // api_key = secret JWT partagé avec le moteur. À renseigner via /admin/infra.
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name, enabled)
        VALUES ('onlyoffice', 'OnlyOffice (Bureau en ligne — aperçu docx)', '', '', '', '', FALSE)
        ON CONFLICT (key) DO NOTHING
      `);

      // API IA Ville (APM) — POST {base_url}{endpoint}/query (+ modèle optionnel)
      // et GET {base_url}{endpoint}/models. Utilisée par le module Transcript
      // Manager pour générer les comptes-rendus de réunion (remplace l'IA
      // "locale" pour cet usage précis — groq/gemini/anthropic/ollama restent
      // en place pour la reformulation de tickets ailleurs dans l'app).
      // base_url/api_key à renseigner via /admin/infra une fois connus.
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name, enabled)
        VALUES ('apm_ai', 'API IA Ville (APM)', '', '/api/v1/ai', '', 'X-API-KEY', FALSE)
        ON CONFLICT (key) DO NOTHING
      `);

      // API externe "Analyse-mail" (tableau de bord de compromission des boîtes
      // mail) — endpoint GET /api/v1/kpis, authentifié par l'en-tête X-API-Key.
      // base_url/api_key à renseigner via /admin/infra une fois connus.
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name, enabled)
        VALUES ('analyse_mail', 'API Analyse-mail (sécurité boîtes mail)', '', '/api/v1/kpis', '', 'X-API-Key', FALSE)
        ON CONFLICT (key) DO NOTHING
      `);

      // Studio IRS : URL et clé laissées vides ici, reprises du .env (STUDIO_IRS_URL /
      // STUDIO_IRS_KEY) tant qu'elles ne sont pas saisies dans /admin/infra.
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name)
        VALUES ('studio_irs', 'Studio IRS', '', '/api/external/v1/hosts', '', 'X-API-Key')
        ON CONFLICT (key) DO NOTHING
      `);
      // L'ancienne carte « Studio IRS — compte de prise en main » (compte de service + API interne) n'est plus utilisée :
      // la prise en main passe par une clé API IRS dédiée, paramétrée dans hub_tickets.module_config
      // (irs_remote_api_key / irs_remote_url). Voir shared/studio_irs_remote.js.
      await client.query(`UPDATE hub.infra_apis SET enabled = FALSE, label = 'Studio IRS — compte de prise en main (obsolète)' WHERE key = 'studio_irs_operateur'`);
      // Registre des prises en main à distance (action /tickets, shared/studio_irs_remote.js) : une ligne par demande.
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.remote_control_log (
          id SERIAL PRIMARY KEY,
          started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          displayed_at TIMESTAMPTZ,
          ended_at TIMESTAMPTZ,
          operator_username TEXT NOT NULL,
          operator_name TEXT,
          host_id TEXT NOT NULL,
          host_name TEXT,
          control BOOLEAN NOT NULL DEFAULT TRUE,
          reason TEXT,
          studio_session_id TEXT,
          consent TEXT,
          status TEXT NOT NULL,
          error TEXT,
          client_ip TEXT
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_remote_control_log_started ON hub.remote_control_log (started_at DESC)`);
      // Ticket à l'origine de la prise en main et commentaire posté à la fin de la session (durée).
      await client.query(`ALTER TABLE hub.remote_control_log ADD COLUMN IF NOT EXISTS ticket_id INTEGER`);
      await client.query(`ALTER TABLE hub.remote_control_log ADD COLUMN IF NOT EXISTS comment_id INTEGER`);
      await client.query(`ALTER TABLE hub.remote_control_log ADD COLUMN IF NOT EXISTS operator_email TEXT`);
      // Quarantaine Sophos (action /tickets) : TOUJOURS via l'APM, qui détient les identifiants Sophos Central et relaie
      // l'API Email v1 sous /api/v1/sophos/email. base_url / api_key vides = ceux de la carte APM (apm_ai) ; la clé doit
      // avoir les permissions sophos_read et sophos_quarantine. Voir shared/sophos_central.js.
      await client.query(`
        INSERT INTO hub.infra_apis (key, label, base_url, endpoint, api_key, header_name, enabled)
        VALUES ('sophos_central', 'Sophos — quarantaine e-mail (via APM)', '', '/api/v1/sophos/email', '', 'X-API-KEY', FALSE)
        ON CONFLICT (key) DO NOTHING
      `);
      // Première version (appel direct de Sophos Central) : bascule vers l'APM si elle n'a jamais été renseignée.
      await client.query(`
        UPDATE hub.infra_apis SET label = 'Sophos — quarantaine e-mail (via APM)', base_url = '', endpoint = '/api/v1/sophos/email',
               header_name = 'X-API-KEY', updated_at = NOW()
         WHERE key = 'sophos_central' AND base_url = 'https://api.central.sophos.com' AND COALESCE(api_key, '') = ''
      `);

      // ── Seed v2 (version-gated) ────────────────────────────────────
      // DÉSACTIVÉ : le réseau est désormais alimenté par l'API Infra (switchs + liens),
      // pas par le seed statique « DIP 2021 ». On conserve le bloc pour mémoire.
      const { rows: vs } = await client.query('SELECT COUNT(*)::int AS c FROM hub_reseau.irf_stacks');
      if (false /* seed DIP 2021 retiré : alimentation via API Infra (hub.infra_apis) */) {
        void vs;
        // Vider les tables pour repartir proprement
        await client.query('TRUNCATE hub_reseau.network_links, hub_reseau.network_access, hub_reseau.ducts CASCADE');

        // ── IRF Stacks ──
        await client.query(`
          INSERT INTO hub_reseau.irf_stacks (id, nom, irf_domain, ip_management, vlan_management, type_equipement, description, firmware) VALUES
          (1, 'COEUR',        2,  '10.103.135.9',  840, 'HP5940',   'Cœur de réseau IRF — Mairie + PRA (4 membres)',          '5940-CMW710-R2609'),
          (2, 'BOUCLE-NORD',  10, '10.103.135.11', 840, 'HP5500HI', 'IRF Boucle Nord — 5 membres (Coutant, Cachin, Régie, Casanova ×2)', NULL),
          (3, 'BOUCLE-SUD',   NULL,'10.103.135.10', 840, 'HP5500HI', 'IRF Boucle Sud — 3 membres (Neruda, JC, CAT)',          NULL)
        `);

        // ── Équipements ──
        await client.query(`
          INSERT INTO hub_reseau.equipements
            (site_code, nom, type, modele, reference, ip_management, numero_serie, firmware, irf_stack_id, irf_membre_num, boucle, localisation, statut) VALUES
          -- CŒUR Mairie (membres 1 & 2)
          ('S001B01','COEUR-MAIRIE-M1',   'SWITCH_L3','HP 5940 48SFP+ 6QSFP28','JH684A','10.103.135.9','CN70HLC060','5940-CMW710-R2609',1,1,'COEUR','Mairie — Baie principale','PROD'),
          ('S001B01','COEUR-MAIRIE-M2',   'SWITCH_L3','HP 5940 48SFP+ 6QSFP28','JH684A','10.103.135.9','CN70HLC05Y','5940-CMW710-R2609',1,2,'COEUR','Mairie — Baie principale','PROD'),
          -- CŒUR PRA (membres 3 & 4)
          ('S064B01','COEUR-PRA-M3',      'SWITCH_L3','HP 5940 48SFP+ 6QSFP28','JH684A','10.103.135.9','CN70HLC060','5940-CMW710-R2609',1,3,'COEUR','PRA Espace Robespierre — Baie 3','PROD'),
          ('S064B01','COEUR-PRA-M4',      'SWITCH_L3','HP 5940 48SFP+ 6QSFP28','JH684A','10.103.135.9','CN70HLC06K','5940-CMW710-R2609',1,4,'COEUR','PRA Espace Robespierre — Baie 4','PROD'),
          -- Switches Mairie distribution
          ('S001B01','SWMAIRIE01',         'SWITCH_L2','HP 5500HI 48G','JG312A','10.3.110.61',NULL,NULL,NULL,NULL,'COEUR','Mairie — Baie 2, distribution VLAN10','PROD'),
          ('S001B01','SWMAIRIEWIFI01',     'SWITCH_L2','HP 5500 Series',NULL,   '10.103.135.48',NULL,NULL,NULL,NULL,'COEUR','Mairie — WiFi 4ème étage','PROD'),
          -- Switch PRA distribution
          ('S064B01','SWROB-PRA-SERVEURS','SWITCH_L2','HP 5500HI 48G','JG312A','10.103.135.61',NULL,NULL,NULL,NULL,'COEUR','PRA — Baie 4, serveurs','PROD'),
          ('S064B01','SWES-ROBE-DIST01',  'SWITCH_L2','HP 1910 48G',  'JG540A','10.103.135.47',NULL,NULL,NULL,NULL,'COEUR','PRA — Baie 1, distribution VLAN10','PROD'),
          -- BOUCLE NORD
          ('S001B02','BN-COUTANT-M1',     'SWITCH_L2','HP 5500HI 48G','JG312A','10.103.135.11',NULL,NULL,2,1,'NORD','Coutant — Annexe','PROD'),
          ('S004B01','BN-CACHIN-M2',      'SWITCH_L2','HP 5500HI 48G','JG312A','10.103.135.11',NULL,NULL,2,2,'NORD','Cachin — 1er étage','PROD'),
          ('S022B01','BN-REGIE-M3',       'SWITCH_L2','HP 5500HI 48G','JG312A','10.103.135.11',NULL,NULL,2,3,'NORD','Ledru Rollin — Régie 1er étage','PROD'),
          ('S005B01','BN-CASA-M4',        'SWITCH_L2','HP 5500HI 48G','JG311A','10.103.135.11',NULL,NULL,2,4,'NORD','Casanova — Baie 3 LT','PROD'),
          ('S005B01','BN-CASA-M5',        'SWITCH_L2','HP 5500HI 48G','JG311A','10.103.135.11',NULL,NULL,2,5,'NORD','Casanova — Baie 3 LT','PROD'),
          -- BOUCLE SUD
          ('S007B01','BS-NERUDA-M1',      'SWITCH_L2','HP 5500HI 48G','JG312A','10.103.135.10',NULL,NULL,3,1,'SUD','Neruda — 1er étage','PROD'),
          ('S045B01','BS-JC-M2',          'SWITCH_L2','HP 5500HI 48G','JG312A','10.103.135.10',NULL,NULL,3,2,'SUD','JC — 1er Elem B','PROD'),
          ('S002B01','BS-CAT-M3',         'SWITCH_L2','HP 5500HI 48G','JG311A','10.103.135.10',NULL,NULL,3,3,'SUD','Saint-Just — CAT','PROD'),
          ('S002B01','BS-CAT-M4',         'SWITCH_L2','HP 5500HI 48G','JG311A','10.103.135.10',NULL,NULL,3,4,'SUD','Saint-Just — CAT','PROD'),
          -- Sites dépendants JC
          ('S045B01','SW-JC-SS',          'SWITCH_L2','SW SMC 24 ports',NULL,'10.103.148.53',NULL,NULL,NULL,NULL,'SUD','JC Sous-sol','PROD'),
          ('S036B07','SW-GAGARINE',        'SWITCH_L2',NULL,           NULL,'10.103.135.25',NULL,NULL,NULL,NULL,'SUD','MQ Gagarine','PROD'),
          ('S094B01','SW-PETIT-IVRY',      'SWITCH_L2',NULL,           NULL,'10.103.135.59',NULL,NULL,NULL,NULL,'SUD','MQ Petit Ivry','PROD'),
          ('S020B01','SW-CT-RIGAUD',       'SWITCH_L2',NULL,           NULL,'10.103.135.46',NULL,NULL,NULL,NULL,'SUD','CT Rigaud','PROD'),
          -- Équipements sécurité
          ('S005B01','SOPHOS-XG210-CASA',  'FIREWALL','Sophos XG210',  NULL,'86.65.184.173','C23076DGWJ3J980',NULL,NULL,NULL,'NORD','Casanova — EGIDE.LOCAL','PROD'),
          ('S001B01','SOPHOS-SG-MAIRIE',   'FIREWALL','Sophos SG',     NULL,NULL,NULL,NULL,NULL,NULL,'COEUR','Mairie — Internet/VPN RED','PROD'),
          -- Routeurs
          ('S005B01','ROUTEUR-SFR-CASA',   'ROUTEUR','Cisco 890',      NULL,'86.65.184.169',NULL,NULL,NULL,NULL,'NORD','Casanova — Internet SFR 30Mb','PROD'),
          ('S001B01','ROUTEUR-VPN-LINKT',  'ROUTEUR',NULL,             NULL,'10.103.50.100', NULL,NULL,NULL,NULL,'COEUR','Mairie — VPN LINKT 200Mb VRF Ecole','PROD'),
          ('S001B01','ROUTEUR-VPN-SIIM',   'ROUTEUR','Cisco 2600',     NULL,'10.100.101.48', NULL,NULL,NULL,NULL,'COEUR','Mairie — VPN SIIM','PROD'),
          ('S001B01','CISCO-SIIM',         'ROUTEUR','Cisco',          NULL,'10.103.110.6',  NULL,NULL,NULL,NULL,'COEUR','Mairie — Liaison SIIM GE0/1','PROD')
        `);

        // ── VLANs (référentiel complet) ──
        await client.query(`
          INSERT INTO hub_reseau.vlans (vlan_id, nom, description, adresse_ip, adresse_ip2, dhcp_relay, passerelle, usage, actif) VALUES
          (2,   'VLAN2-CAT',         'Réseau CAT',                            '10.103.100.9/24','10.103.101.9/24','10.103.130.142','10.103.100.9','UTILISATEURS',true),
          (3,   'VLAN3-CMS_LUXY',    'Réseau CMS & Luxy',                     '10.103.140.9/24',NULL,             '10.103.130.142','10.103.140.9','UTILISATEURS',true),
          (4,   'VLAN4-MEDIA',       'Réseau Médiathèque',                    '10.103.120.9/24',NULL,             '10.103.130.142','10.103.120.9','UTILISATEURS',true),
          (5,   'VLAN5-CASA',        'Réseau Casanova et sites dépendants',   '10.103.130.9/24','10.103.131.9/24','10.103.130.142','10.103.130.9','UTILISATEURS',true),
          (6,   'VLAN6-CACHIN',      'Réseau Cachin',                         '10.103.164.9/24',NULL,             '10.103.130.142','10.103.164.9','UTILISATEURS',true),
          (7,   'VLAN7-REGIE',       'Réseau Régie Ledru Rollin',             '10.103.161.9/24',NULL,             '10.103.130.142','10.103.161.9','UTILISATEURS',true),
          (8,   'VLAN8-NERUDA',      'Réseau Neruda',                         '10.103.152.9/24',NULL,             '10.103.130.142','10.103.152.9','UTILISATEURS',true),
          (9,   'VLAN9-JHACHETTE',   'Réseau J. Hachette / DDAC',             '10.103.115.9/24',NULL,             '10.103.130.142','10.103.115.9','UTILISATEURS',true),
          (10,  'VLAN10-MAIRIE',     'Réseau Mairie et sites dépendants',     '10.103.110.9/24','10.103.111.9/24','10.103.130.142','10.103.110.9','UTILISATEURS',true),
          (11,  'VLAN11-JC',         'Réseau Joliot-Curie et dépendants',     '10.103.148.9/24',NULL,             '10.103.130.142','10.103.148.9','UTILISATEURS',true),
          (12,  'VLAN12-CAT',        'Réseau CAT secondaire',                 '10.103.147.9/24',NULL,             '10.103.130.142','10.103.147.9','UTILISATEURS',true),
          (13,  'VLAN13-CASA',       'Réseau Casanova futur',                 '10.103.80.9/23', NULL,             '10.103.130.142','10.103.80.9', 'UTILISATEURS',true),
          (800, 'VLAN800-SECU',      'Contrôle d''accès transverse',          '10.103.250.0/24',NULL,             NULL,            NULL,          'SECURITE',    true),
          (810, 'VLAN810-INTVILLE',  'Internet Ville',                        '10.103.95.9/28', NULL,             NULL,            '10.103.95.9', 'INTERNET',    true),
          (840, 'VLAN840-ADMIN',     'Administration switches',               '10.103.135.9/24',NULL,             NULL,            '10.103.135.9','INFRASTRUCTURE',true),
          (850, 'VLAN850-INTD',      'Internet Direct GFU Sophos',            '10.103.252.0/23',NULL,             NULL,            NULL,          'INTERNET',    true),
          (860, 'VLAN860-VIDEO',     'Vidéoprotection',                       '10.103.251.9/24',NULL,             NULL,            '10.103.251.9','SECURITE',    true),
          (870, 'VLAN870-IvrEx',     'Réplication Exchange 2010 transverse',  NULL,             NULL,             NULL,            NULL,          'INFRASTRUCTURE',true),
          (871, 'VLAN871-REPNAS-FTP','Réplication NAS-FTP',                   NULL,             NULL,             NULL,            NULL,          'INFRASTRUCTURE',true),
          (872, 'VLAN872-REPNAS-VID','Réplication NAS-Vidéo',                 NULL,             NULL,             NULL,            NULL,          'INFRASTRUCTURE',true),
          (880, 'VLAN880-IPFX',      'Équipements IP Fixe (imprimantes)',     '10.103.90.9/23', NULL,             NULL,            '10.103.90.9', 'INFRASTRUCTURE',true),
          (890, 'VLAN890-MDT',       'Déploiement Système (MDT)',             '10.103.85.9/24', NULL,             NULL,            '10.103.85.9', 'INFRASTRUCTURE',true),
          (900, 'VLAN900-INTER',     'Accès Internet Direct Sophos',          '10.103.210.0/24',NULL,             NULL,            NULL,          'INTERNET',    true),
          (910, 'VLAN910-HSWIFI',    'Hotspot WiFi Sophos',                   '10.103.248.0/24',NULL,             NULL,            NULL,          'INTERNET',    true),
          (950, 'VLAN950-GFU-ECOL',  'Réseau Util. GFU DHCP Écoles',         NULL,             NULL,             NULL,            NULL,          'ECOLES',      true),
          (951, 'VLAN951-GFU-VPN',   'VPN Serveurs Écoles GFU',              '10.103.50.101/24',NULL,            NULL,            NULL,          'ECOLES',      true),
          (1099,'VLAN1099-TOIP',     'VRF ToIP LINKT',                        '10.203.99.15',   NULL,             NULL,            NULL,          'VOIP',        true)
        `);

        // ── Liaisons FO (brassages optiques détaillés) ──
        await client.query(`
          INSERT INTO hub_reseau.liaisons_fo (site_a, site_b, libelle, paires, boite_jonction, capacite, boucle, statut) VALUES
          -- Cœur ↔ PRA
          ('S001B01','S064B01','MAIRIE ↔ ESP ROBESPIERRE',       'Paire 22-23',   NULL,    '40G', 'COEUR','ACTIF'),
          -- Boucle Nord — IRF ring
          ('S001B01','S001B02','MAIRIE ↔ COUTANT',               'Paires 7-8 (via MAIRIE), 11-12 (MAIRIE→COUTANT)',NULL,'10G','NORD','ACTIF'),
          ('S001B02','S016B01','COUTANT ↔ LUXY',                 'Paires 3-4',    NULL,    '10G', 'NORD','ACTIF'),
          ('S016B01','S004B01','LUXY ↔ CACHIN',                  'Paires 3-4',    NULL,    '10G', 'NORD','ACTIF'),
          ('S004B01','S022B01','CACHIN ↔ REGIE LT 1er étage',    'Paires 3-4',    NULL,    '10G', 'NORD','ACTIF'),
          ('S022B01','S005B01','REGIE ↔ CASANOVA (via GP)',       'Paires 3-4',    'Mater Gabriel Péri','10G','NORD','ACTIF'),
          ('S005B01','S001B01','CASANOVA ↔ MAIRIE',               'Paires 9-10',   NULL,    '10G', 'NORD','ACTIF'),
          -- Boucle Nord — accès dépendants
          ('S005B01','S013B01','CASANOVA ↔ MÉDIATHÈQUE',          'Paires 1-2',    NULL,    '1G',  'NORD','ACTIF'),
          -- Boucle Sud — IRF ring
          ('S001B01','S007B01','MAIRIE ↔ NERUDA',                 'Paires 15-16 (FO Mairie 13-14 → Neruda paire 8)','Mairie Jarretières','10G','SUD','ACTIF'),
          ('S007B01','S045B01','NERUDA ↔ JC (1er Elem B)',        'Paires 15-16',  'FO SS JC 11-12 (paire 6)','10G','SUD','ACTIF'),
          ('S045B01','S002B01','JC ↔ CAT (St Just)',              'Paires 7-8',    'SS JC jarret. paires 13-14 (paire 7)','10G','SUD','ACTIF'),
          ('S002B01','S001B01','CAT ↔ MAIRIE',                    'Paire 6 (CAT-MAIRIE) / Paire 20 (MAIRIE-ESP ROB)','Mairie Jarretières','10G','SUD','ACTIF'),
          -- JC dépendants (Boucle Sud)
          ('S045B01','S092B01','JC ↔ GYMNASE LÉNINE',             'LTB 2eme 17-18 (paires 7-8 JC→Lénine)',NULL,'1G','SUD','ACTIF'),
          ('S045B01','S036B07','JC ↔ MQ GAGARINE',               'LTB 2eme 15-16 (paires 1-2 JC→MQ Gagarine)',NULL,'1G','SUD','ACTIF'),
          ('S092B01','S049B01','LÉNINE ↔ ORME AU CHAT',           'Paires 7-8',    NULL,    '1G',  'SUD','ACTIF'),
          ('S092B01','S094B01','LÉNINE ↔ MQ PETIT IVRY',          'Paires 3-4',    NULL,    '1G',  'SUD','ACTIF'),
          ('S049B01','S017B01','ORME AU CHAT ↔ CHEVALERET',       'Paires 11-12',  NULL,    '1G',  'SUD','ACTIF'),
          ('S049B01','S021B01','ORME AU CHAT ↔ CT GUILLOU',        'Paires 1-2',    NULL,    '1G',  'SUD','ACTIF'),
          ('S017B01','S020B01','CHEVALERET ↔ CT RIGAUD',           'Paires 11-12',  NULL,    '1G',  'SUD','ACTIF'),
          -- Lien Laser (JC → Manufacture des Œillets = CREDAC)
          ('S045B01','S019B01','JC ↔ MANUFACTURE DES ŒILLETS (Laser)',NULL,NULL,'100M','SUD','ACTIF')
        `);

        // ── Liens réseau principaux (backbone) ──
        await client.query(`
          INSERT INTO hub_reseau.network_links (site_a, site_b, type, capacity, is_loop, is_redundant, bag_id, fo_pairs, port_a, port_b, vlan_trunk, notes, irf_stack_id) VALUES
          -- Backbone cœur ↔ PRA (40G DAC)
          ('S001B01','S064B01','FIBRE','40G',false,true,'HUND1/0/53-54','Paire 22-23','HUND1/0/53','HUND3/0/53','5,6,7,10,13,800,840,850,860,870,880,890,900,910,950','DAC 40Gb IRF cœur',1),
          -- Boucle Nord (BAGG5 2×10G vers cœur)
          ('S001B01','S001B02','FIBRE','10G',true,false,'BAGG5','Paires 7-8 / 11-12','Ten1/0/1','Ten1/1/1','5,6,7,10,13,800,810,840,850,860,870,880,890,900,910,950','LACP 2×10Gb Boucle Nord',2),
          ('S001B02','S016B01','FIBRE','10G',true,false,NULL,'Paires 3-4','Ten1/0/53','Ten1/0/53',NULL,'FO COUTANT ↔ LUXY',2),
          ('S016B01','S004B01','FIBRE','10G',true,false,NULL,'Paires 3-4','Ten2/0/53','Ten2/0/53',NULL,'FO CACHIN ↔ LUXY',2),
          ('S004B01','S022B01','FIBRE','10G',true,false,NULL,'Paires 3-4','Ten2/0/53','Ten3/0/53',NULL,'FO REGIE ↔ CACHIN',2),
          ('S022B01','S005B01','FIBRE','10G',true,false,NULL,'Paires 3-4','Ten3/0/53','Ten4/0/54',NULL,'FO CASANOVA ↔ REGIE (via Mater Gabriel Péri)',2),
          ('S005B01','S001B01','FIBRE','10G',true,false,'BAGG5','Paires 9-10','Ten5/1/1','Ten3/0/1','5,6,7,10,13,800,810,840,850,860,870,880,890,900,910,950','FO CASANOVA ↔ MAIRIE (BAGG5)',2),
          -- Dépendant Boucle Nord
          ('S005B01','S013B01','FIBRE','1G',false,false,NULL,'Paires 1-2',NULL,NULL,'4,800,840,850,900','FO CASANOVA ↔ MEDIATHÈQUE',2),
          -- Boucle Sud (BAG4 2×10G vers cœur)
          ('S001B01','S007B01','FIBRE','10G',true,false,'BAG4','Paires 15-16','Ten2/0/1','Ten1/0/54','8,11,800,840,850,860,900,910,950','LACP 2×10Gb Boucle Sud – Neruda',3),
          ('S007B01','S045B01','FIBRE','10G',true,false,NULL,'Paires 15-16',NULL,'Ten2/0/53','11,800,840,850,860,900,950','FO NERUDA ↔ JC (1er Elem B)',3),
          ('S045B01','S002B01','FIBRE','10G',true,false,NULL,'Paires 7-8',NULL,'Ten4/1/1','2,800,840,850,860,900,910,950','FO JC ↔ CAT via SS JC paires 13-14',3),
          ('S002B01','S001B01','FIBRE','10G',true,false,'BAG4','Paire 6','Ten4/1/1','Ten4/0/1','2,800,840,850,860,900,910,950','FO CAT ↔ MAIRIE (BAG4)',3),
          -- Dépendants Boucle Sud (JC)
          ('S045B01','S092B01','FIBRE','1G',false,false,NULL,'LTB 2eme 17-18',NULL,NULL,'11','JC ↔ Gymnase Lénine',3),
          ('S045B01','S036B07','FIBRE','1G',false,false,NULL,'LTB 2eme 15-16',NULL,NULL,'11','JC ↔ MQ Gagarine',3),
          ('S092B01','S049B01','FIBRE','1G',false,false,NULL,'Paires 7-8',NULL,NULL,'11','Lénine ↔ Orme au Chat',3),
          ('S092B01','S094B01','FIBRE','1G',false,false,NULL,'Paires 3-4',NULL,NULL,'11','Lénine ↔ MQ Petit Ivry',3),
          ('S049B01','S017B01','FIBRE','1G',false,false,NULL,'Paires 11-12',NULL,NULL,'11','Orme au Chat ↔ Chevaleret',3),
          ('S049B01','S021B01','FIBRE','1G',false,false,NULL,'Paires 1-2',NULL,NULL,'10','Orme au Chat ↔ CT Guillou',3),
          ('S017B01','S020B01','FIBRE','1G',false,false,NULL,'Paires 11-12',NULL,NULL,'11','Chevaleret ↔ CT Rigaud',3),
          -- Lien Laser
          ('S045B01','S019B01','LASER','100M',false,false,NULL,NULL,NULL,NULL,'11','Liaison Laser JC ↔ Manufacture des Œillets (CREDAC)',NULL)
        `);

        // ── Accès WAN sites isolés ──
        await client.query(`
          INSERT INTO hub_reseau.network_access (site_code, type, operator, mode, bandwidth, carries_voice, comment) VALUES
          ('S028','ADSL','OTHER','INTERNET','20M',false,'Centre vacances Hery sur Ugine'),
          ('S027','3G','OTHER','BACKUP','?',false,'Centre vacances Les Mathes – 3G/4G'),
          ('S019B01','SDSL','OTHER','VPN','1M',false,'Manufacture des Œillets – SDSL 1M'),
          ('S079','SDSL','OTHER','VPN','1M',false,'Multi-Accueil Ada Lovelace – SDSL 1M'),
          ('S075','SDSL','OTHER','VPN','1M',false,'RAM Hartmann – SDSL 1M'),
          ('S141','SDSL','OTHER','VPN','1M',false,'Multi-accueil Maria Merian – SDSL 1M'),
          ('S038','ADSL','OTHER','VPN','?',false,'RAM Parmentier – ADSL'),
          ('S051','SDSL','OTHER','VPN','4M',false,'École Jacques Prévert – SDSL 4M'),
          ('S096','ADSL','OTHER','INTERNET','?',false,'Gymnase des Épinettes – ADSL'),
          ('S040','ADSL','OTHER','INTERNET','?',false,'Halte Garderie du Moulin – ADSL'),
          ('S104','ADSL','OTHER','INTERNET','?',false,'Stade de Gournay – ADSL'),
          ('S105','ADSL','OTHER','INTERNET','?',false,'Stade des Lilas – ADSL'),
          -- Écoles sur FO MPLS LINKT VRF ECOLE
          ('S041','FIBRE','LINKT','MPLS','100M',false,'GS Rosalind Franklin – Fibre 100Mb'),
          ('S042','FIBRE','LINKT','MPLS','100M',false,'GS Rosa Parks – Fibre 100Mb'),
          ('S043','FIBRE','LINKT','MPLS','100M',false,'GS Barbusse – Fibre 100Mb'),
          ('S048','FIBRE','LINKT','MPLS','100M',false,'École Dulcie September – Fibre 100Mb'),
          ('S056','FIBRE','LINKT','MPLS','100M',false,'École Maurice Thorez – Fibre 100Mb'),
          ('S037','FIBRE','LINKT','MPLS','100M',false,'Crèche Rosa Bonheur – Fibre 100Mb'),
          ('S058','FIBRE','LINKT','MPLS','100M',false,'MQ Monmousseau – Fibre 100Mb'),
          ('S094','FIBRE','LINKT','MPLS','100M',false,'Gymnase PMC – Fibre 100Mb'),
          ('S046','FIBRE','LINKT','MPLS','100M',false,'GS Langevin VLAN194'),
          ('S225','FIBRE','LINKT','MPLS','100M',false,'Complexe Sportif Alice Milliat – Fibre 2/100Mb'),
          -- WAN opérateurs (accès externes)
          ('S001B01','OPERATEUR','SFR','INTERNET','500M',false,'Internet + VPN RED – FO 500Mb Mairie + 2×ADSL 20Mb PRA'),
          ('S005B01','OPERATEUR','SFR','INTERNET','30M',false,'Internet SFR FO 30Mb Casanova (CISCO 890 86.65.184.169)'),
          ('S001B01','OPERATEUR','LINKT','MPLS','200M',true,'VPN MPLS LINKT FO 200Mb VRF DATA/ECOLES/TOIP')
        `);

        // ── Fourreaux FO ──
        await client.query(`
          INSERT INTO hub_reseau.ducts (name, status, capacity, used_capacity) VALUES
          ('FO_Boucle_Nord',    'OCCUPE', 48, 40),
          ('FO_Boucle_Sud',     'OCCUPE', 48, 44),
          ('FO_Cœur_PRA',       'OCCUPE', 24, 16),
          ('FO_JC_Dependants',  'OCCUPE', 24, 20),
          ('FO_Reserve_Nord',   'LIBRE',  24,  0),
          ('FO_Reserve_Sud',    'LIBRE',  24,  0)
        `);

        console.log('[PG DB] hub_reseau seed v2 (DIP) inséré');
      }
      console.log('[PG DB] hub_reseau schema v2 OK');
    } catch (e) {
      console.error('[PG DB] hub_reseau init error:', e.message);
    }

    // DSI Dashboard module
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.dsi_dashboards (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT 'Mon tableau de bord',
        is_default BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`ALTER TABLE hub.dsi_dashboards ADD COLUMN IF NOT EXISTS is_rotating BOOLEAN NOT NULL DEFAULT false`);
    await client.query(`ALTER TABLE hub.dsi_dashboards ADD COLUMN IF NOT EXISTS rotation_seconds INT NOT NULL DEFAULT 30`);
    await client.query(`ALTER TABLE hub.dsi_dashboards ADD COLUMN IF NOT EXISTS rotation_order INT NOT NULL DEFAULT 0`);
    await client.query(`ALTER TABLE hub.dsi_dashboards ADD COLUMN IF NOT EXISTS rotation_filter JSONB NOT NULL DEFAULT '{}'`);
    await client.query(`ALTER TABLE hub.dsi_dashboards ADD COLUMN IF NOT EXISTS slideshow_name TEXT NOT NULL DEFAULT 'Diaporama principal'`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.dsi_dashboard_widgets (
        id SERIAL PRIMARY KEY,
        dashboard_id INT NOT NULL REFERENCES hub.dsi_dashboards(id) ON DELETE CASCADE,
        widget_key TEXT NOT NULL,
        pos_x INT NOT NULL DEFAULT 0,
        pos_y INT NOT NULL DEFAULT 0,
        width INT NOT NULL DEFAULT 6,
        height INT NOT NULL DEFAULT 4,
        config_json JSONB NOT NULL DEFAULT '{}'
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.dsi_dashboard_subscriptions (
        id SERIAL PRIMARY KEY,
        dashboard_id INT NOT NULL REFERENCES hub.dsi_dashboards(id) ON DELETE CASCADE,
        frequency TEXT NOT NULL DEFAULT 'weekly',
        send_hour INT NOT NULL DEFAULT 7,
        send_day INT NOT NULL DEFAULT 1,
        emails TEXT NOT NULL DEFAULT '',
        enabled BOOLEAN NOT NULL DEFAULT true,
        last_sent_at TIMESTAMPTZ,
        UNIQUE(dashboard_id)
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub.dsi_dashboard_kiosk_tokens (
        id SERIAL PRIMARY KEY,
        label TEXT NOT NULL,
        token_jti TEXT NOT NULL UNIQUE,
        created_by TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_used_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ
      )
    `);
    await client.query(`ALTER TABLE hub.dsi_dashboard_kiosk_tokens ADD COLUMN IF NOT EXISTS short_code TEXT`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_dsi_dashboard_kiosk_tokens_short_code ON hub.dsi_dashboard_kiosk_tokens(short_code)`);

    // ── Base documentaire tickets ──────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.knowledge_documents (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        category_id INT REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL,
        file_path TEXT NOT NULL,
        original_name TEXT NOT NULL,
        mimetype TEXT,
        size_bytes BIGINT,
        uploaded_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    // Association optionnelle à un logiciel métier (magapp.apps)
    await client.query(`ALTER TABLE hub_tickets.knowledge_documents ADD COLUMN IF NOT EXISTS app_id INT`);
    // Pointeur vers le document centralisé hub_docs (visionneuse commune, historique de versions)
    await client.query(`ALTER TABLE hub_tickets.knowledge_documents ADD COLUMN IF NOT EXISTS doc_id INT REFERENCES hub_docs.documents(id)`);

    // ── Réponses auto aux tickets ──────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.response_templates (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        message TEXT NOT NULL,
        category_id INT REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL,
        subcategory_id INT REFERENCES hub_tickets.ticket_categories(id) ON DELETE SET NULL,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ── hub_deploiements — Fiches de déploiement parc informatique ────────────
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_deploiements;');
    await client.query(`
      CREATE TABLE IF NOT EXISTS hub_deploiements.fiches (
        id SERIAL PRIMARY KEY,
        fichier TEXT,
        fichier_lie TEXT,
        date_deploiement DATE,
        beneficiaire TEXT,
        direction TEXT,
        service TEXT,
        site TEXT,
        installateur TEXT,
        type_operation TEXT,
        uc_nouveau_num TEXT,
        uc_nouveau_serie TEXT,
        uc_nouveau_modele TEXT,
        uc_recupere_num TEXT,
        uc_recupere_serie TEXT,
        uc_recupere_modele TEXT,
        ecran1_nouveau_num TEXT,
        ecran1_nouveau_serie TEXT,
        ecran1_nouveau_modele TEXT,
        ecran1_recupere_num TEXT,
        ecran1_recupere_serie TEXT,
        ecran1_recupere_modele TEXT,
        ecran2_nouveau_serie TEXT,
        ecran2_nouveau_modele TEXT,
        autre_designation TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_fiches_date ON hub_deploiements.fiches(date_deploiement)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_fiches_direction ON hub_deploiements.fiches(direction)'); } catch (e) {}
    try { await client.query('CREATE INDEX IF NOT EXISTS idx_fiches_uc_nouveau_num ON hub_deploiements.fiches(uc_nouveau_num)'); } catch (e) {}
    // Colonnes ajoutées pour l'import du fichier deploy.xlsx (synthèse des déploiements)
    const alters = [
      `ALTER TABLE hub_deploiements.fiches ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'fiches'`,
      `ALTER TABLE hub_deploiements.fiches ADD COLUMN IF NOT EXISTS quantite INTEGER`,
      `ALTER TABLE hub_deploiements.fiches ADD COLUMN IF NOT EXISTS materiel_type TEXT`,
      `ALTER TABLE hub_deploiements.fiches ADD COLUMN IF NOT EXISTS annee_materiel INTEGER`,
      `ALTER TABLE hub_deploiements.fiches ADD COLUMN IF NOT EXISTS neuf_reco TEXT`,
      `ALTER TABLE hub_deploiements.fiches ADD COLUMN IF NOT EXISTS type_flux TEXT`,
      `ALTER TABLE hub_deploiements.fiches ADD COLUMN IF NOT EXISTS est_ordi BOOLEAN`,
      `ALTER TABLE hub_deploiements.fiches ADD COLUMN IF NOT EXISTS materiel_refs TEXT`,
    ];
    for (const sql of alters) { try { await client.query(sql); } catch (e) {} }

    // ─── API Keys ─────────────────────────────────────────────────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.api_keys (
          id           SERIAL PRIMARY KEY,
          name         VARCHAR(255) NOT NULL,
          key_hash     VARCHAR(255) NOT NULL,
          key_prefix   VARCHAR(20) NOT NULL,
          scope        VARCHAR(50) NOT NULL DEFAULT '*',
          expires_at   TIMESTAMPTZ,
          is_active    BOOLEAN DEFAULT TRUE,
          created_by   VARCHAR(100),
          created_at   TIMESTAMPTZ DEFAULT NOW(),
          last_used_at TIMESTAMPTZ
        )
      `);
      // Une clé est en lecture seule par defaut (comportement historique de la
      // passerelle apiKeyGate, qui ne laissait passer que GET) ; 'read_write'
      // debloque les methodes d'ecriture pour cette cle, dans son scope.
      await client.query(`ALTER TABLE hub.api_keys ADD COLUMN IF NOT EXISTS permissions VARCHAR(20) NOT NULL DEFAULT 'read'`);
    } catch (e) { console.error('[PG DB] api_keys:', e.message); }

    // ─── Plan projet des applications (clé d'API ↔ projet, copies reçues) ──
    try {
      await client.query(require('../modules/projets/plan-applicatif').SQL_CREATION);
      await client.query(require('../modules/projets/risques-arbitrages').SQL_CREATION);
      await client.query(require('../modules/projets/synchro-applicatif').SQL_COLONNES);
    } catch (e) { console.error('[PG DB] plans applicatifs:', e.message); }

    // ─── Dataquery : audit + droits du rôle lecture seule ─────────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.dataquery_audit (
          id           BIGSERIAL PRIMARY KEY,
          created_at   TIMESTAMPTZ DEFAULT NOW(),
          api_key_id   INT,
          api_key_name VARCHAR(255),
          ip           VARCHAR(100),
          action       VARCHAR(30),
          sql_text     TEXT,
          row_count    INT,
          duration_ms  INT,
          error        TEXT
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dataquery_audit_created ON hub.dataquery_audit (created_at DESC)`);
      await client.query(`ALTER TABLE hub.dataquery_audit ADD COLUMN IF NOT EXISTS username VARCHAR(100)`);
      await client.query(`ALTER TABLE hub.dataquery_audit ADD COLUMN IF NOT EXISTS trace_id VARCHAR(100)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dataquery_audit_trace ON hub.dataquery_audit (trace_id)`);
      // Sessions personnelles (2e facteur) : révocables, horodatées.
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.dataquery_sessions (
          jti            UUID PRIMARY KEY,
          username       VARCHAR(100) NOT NULL,
          display_name   VARCHAR(255),
          api_key_id     INT,
          ip             VARCHAR(100),
          client         VARCHAR(200),
          created_at     TIMESTAMPTZ DEFAULT NOW(),
          expires_at     TIMESTAMPTZ NOT NULL,
          last_used_at   TIMESTAMPTZ,
          revoked_at     TIMESTAMPTZ,
          revoked_reason VARCHAR(200)
        )
      `);
      // Droits par agent (modules interrogeables). Ligne '*' = droits par défaut.
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.dataquery_rights (
          username    VARCHAR(100) PRIMARY KEY,
          mode        VARCHAR(20) NOT NULL DEFAULT 'all',
          schemas     TEXT[] NOT NULL DEFAULT '{}',
          note        TEXT,
          updated_by  VARCHAR(100),
          updated_at  TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      // Droits d'ÉCRITURE du MCP par agent et par action (tickets | tasks | reunions) ; vide = lecture seule
      await client.query(`ALTER TABLE hub.dataquery_rights ADD COLUMN IF NOT EXISTS write_actions TEXT[] NOT NULL DEFAULT '{}'`);
      await applyDataqueryGrants(client);
    } catch (e) { console.error('[PG DB] dataquery:', e.message); }

    // ─── hub.encadrants : téléphones des directeurs / resp. de service ──────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.encadrants (
          matricule        VARCHAR(20) PRIMARY KEY,
          telephone        VARCHAR(30),
          telephone_perso  VARCHAR(30),
          updated_at       TIMESTAMPTZ DEFAULT NOW()
        )
      `);
    } catch (e) { console.error('[PG DB] hub.encadrants:', e.message); }

    // ─── hub.custom_groups : "groupes particuliers" bases sur une liste de
    // diffusion AD (ex. "Secretaires et Collaborateurs des Elus"), definis dans
    // /admin/param-ville -> Encadrants. La liste des membres n'est jamais
    // recopiee ici : elle est toujours relue en direct depuis l'AD via
    // ad_group_dn (voir encadrants.controller.js). Reutilisable ailleurs dans le
    // Hub pour restreindre un acces (cf hub.request_forms.allowed_group_ids).
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.custom_groups (
          id            SERIAL PRIMARY KEY,
          name          TEXT NOT NULL,
          ad_group_dn   TEXT NOT NULL,
          ad_group_cn   TEXT DEFAULT '',
          description   TEXT DEFAULT '',
          created_at    TIMESTAMPTZ DEFAULT NOW(),
          updated_at    TIMESTAMPTZ DEFAULT NOW()
        )
      `);
    } catch (e) { console.error('[PG DB] hub.custom_groups:', e.message); }

    // Journal des modifications d'annuaire AD faites depuis /boites-partagees
    // (retrait d'une délégation / d'un membre).
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.shared_mailbox_ad_log (
          id            SERIAL PRIMARY KEY,
          mailbox_id    INTEGER,
          mailbox_email TEXT,
          action        TEXT NOT NULL,
          member_email  TEXT,
          member_name   TEXT,
          actor         TEXT,
          ad_object_dn  TEXT,
          ad_attribute  TEXT,
          result        TEXT,
          details       TEXT,
          created_at    TIMESTAMPTZ DEFAULT NOW()
        )
      `);
    } catch (e) { console.error('[PG] shared_mailbox_ad_log:', e.message); }

    // ─── hub.shared_mailboxes : boites mail partagees demandees via le
    // formulaire de demande "Demande de boite mail partagée"
    // (hub.request_forms.special_action = 'boite_partagee') — alimentee a la
    // soumission (arbitrage_decision NULL = en attente), mise a jour a la
    // decision d'arbitrage (cf. request-forms.controller.js /
    // tasks.controller.js#submitArbitrageDecision). Liste TOUTES les boites,
    // favorables comme defavorables (module /boites-partagees).
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.shared_mailboxes (
          id                     SERIAL PRIMARY KEY,
          nom                    TEXT NOT NULL,
          type                   TEXT,
          usage_type             TEXT,
          responsable_display    TEXT,
          responsable_email      TEXT,
          provisoire             BOOLEAN DEFAULT FALSE,
          date_fin               DATE,
          membres                JSONB DEFAULT '[]',
          justification          TEXT,
          ticket_id              INTEGER,
          form_id                INTEGER REFERENCES hub.request_forms(id) ON DELETE SET NULL,
          requested_by_username  TEXT,
          requested_by_name      TEXT,
          arbitrage_decision     TEXT,
          arbitrage_comment      TEXT,
          created_at             TIMESTAMPTZ DEFAULT NOW(),
          updated_at             TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_shared_mailboxes_ticket ON hub.shared_mailboxes(ticket_id)`);
      // Adresse mail precise de la boite (distincte de `nom`, qui reste un
      // libelle libre) — module /boites-partagees, saisie/modif manuelle.
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS email TEXT`);
      // Date de création réelle du groupe/boîte côté Exchange (import en masse
      // scripts/import_exchange_groups.js) — distincte de created_at, qui est
      // la date de création de LA FICHE dans DSI Hub.
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS date_creation TIMESTAMPTZ`);
      // Message d'erreur du dernier essai de résolution AD (searchADRecipientMembers)
      // s'il a échoué (objet absent de l'AD on-prem, etc.) ; NULL si le dernier
      // essai a réussi ou si aucun essai n'a encore eu lieu. Sert UNIQUEMENT à
      // distinguer en UI un "0 membre" parce que l'AD n'a pas pu être interrogé
      // d'un "0 membre" réellement confirmé (cf. TypeBadge/Agents dans
      // BoitesPartagees.tsx) — sans lui, les deux cas sont indiscernables.
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS ad_sync_error TEXT`);
      // Résultat de la vérification Microsoft Graph (O365/Entra ID), tentée
      // en repli quand l'objet est absent de l'AD on-prem (cf. graph_helper.js
      // #checkO365Existence) : 'user_found' (boîte partagée confirmée dans le
      // cloud — Graph n'expose PAS ses délégués Accès total, limitation
      // structurelle de l'API, pas de permission manquante), 'group_found'
      // (liste confirmée, membres listés si Group.Read.All est accordé),
      // 'not_found' (absente aussi de l'O365 — probablement supprimée),
      // 'permission_denied' (impossible de vérifier les groupes, permission
      // Group.Read.All manquante sur l'app), NULL = jamais vérifié.
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS o365_status TEXT`);
      // Marque une boîte/liste comme appartenant à la DSI elle-même (par
      // opposition aux autres directions/services) — toggle depuis la liste
      // principale, filtrable.
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS is_dsi BOOLEAN DEFAULT FALSE`);
      // Marque une boîte/liste comme "technique" (alerte système, compte de
      // service, notification automatisée…) plutôt que métier — même
      // mécanisme que is_dsi (toggle liste + filtre).
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS is_technique BOOLEAN DEFAULT FALSE`);
      // Nombre de messages / non lus (dossier Inbox), lus via Microsoft Graph
      // avec l'app registration "Messagerie O365" (SQLite o365_settings —
      // DISTINCTE de azure_ad_settings, a les permissions Mail.Read /
      // Mail.ReadBasic.All, vérifié empiriquement). Ne s'applique qu'aux
      // boîtes partagées (type = "Boîte partagée") : une liste de diffusion/
      // sécurité n'a pas de boîte aux lettres. Rafraîchi à la demande (bouton
      // dans la liste) ou par scripts/sync_mail_counts.js.
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS mail_total_count INTEGER`);
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS mail_unread_count INTEGER`);
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS mail_counts_synced_at TIMESTAMPTZ`);
      await client.query(`ALTER TABLE hub.shared_mailboxes ADD COLUMN IF NOT EXISTS mail_counts_error TEXT`);
    } catch (e) { console.error('[PG DB] hub.shared_mailboxes:', e.message); }

    // ─── hub_telecom : opérateurs, comptes de facturation et factures télécom ────
    try {
      await client.query(`CREATE SCHEMA IF NOT EXISTS hub_telecom`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.operators (
          id        SERIAL PRIMARY KEY,
          tier_id   INTEGER UNIQUE,
          name      TEXT,
          logo_url  TEXT
        )
      `);
      // Code du tiers budgétaire (TIERS_TIERS de gf_oracle_tiers) lié à l'opérateur : source fiable
      // pour retrouver les factures du tiers (nom officiel → FACTURE_LIBELLE2). Un opérateur par tiers.
      await client.query(`ALTER TABLE hub_telecom.operators ADD COLUMN IF NOT EXISTS tier_code TEXT`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_operators_tier_code ON hub_telecom.operators (tier_code) WHERE tier_code IS NOT NULL`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.billing_accounts (
          id                SERIAL PRIMARY KEY,
          operator_id       INTEGER REFERENCES hub_telecom.operators(id) ON DELETE CASCADE,
          account_number    TEXT,
          type              TEXT,
          designation       TEXT,
          customer_number   TEXT,
          market_number     TEXT,
          function_code     TEXT,
          commitment_number TEXT
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.invoices (
          id                 SERIAL PRIMARY KEY,
          invoice_number     TEXT,
          operator_id        INTEGER REFERENCES hub_telecom.operators(id),
          billing_account_id INTEGER REFERENCES hub_telecom.billing_accounts(id),
          amount_ttc         NUMERIC,
          invoice_date       DATE,
          file_path          TEXT,
          uploaded_at        TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      // Mois de rattachement (override manuel, ex. 'YYYY-MM') et description libre, affichée dans
      // la liste des factures — indépendants de la date/montant résolus en direct depuis le budget.
      await client.query(`ALTER TABLE hub_telecom.invoices ADD COLUMN IF NOT EXISTS billing_month TEXT`);
      await client.query(`ALTER TABLE hub_telecom.invoices ADD COLUMN IF NOT EXISTS description TEXT`);
      // Factures du budget écartées de la liste des "factures disponibles" d'un tiers : soit
      // explicitement rejetées (motif renseigné), soit hors périmètre télécom (jamais reproposées).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.rejected_invoices (
          id             SERIAL PRIMARY KEY,
          invoice_number TEXT NOT NULL UNIQUE,
          reason         TEXT,
          category       TEXT NOT NULL DEFAULT 'rejetee',  -- 'rejetee' | 'hors_telecom'
          rejected_by    TEXT,
          rejected_at    TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      // Lien des rejets avec l'opérateur et le compte depuis lesquels la facture a été écartée.
      await client.query(`ALTER TABLE hub_telecom.rejected_invoices ADD COLUMN IF NOT EXISTS operator_id INTEGER`);
      await client.query(`ALTER TABLE hub_telecom.rejected_invoices ADD COLUMN IF NOT EXISTS billing_account_id INTEGER`);
      // Rejets existants sans opérateur : rattachement a posteriori — on retrouve le fournisseur
      // de la facture dans le budget (FACTURE_LIBELLE2) puis l'opérateur correspondant (nom du
      // tiers lié, nom de l'opérateur, ou premier mot de son nom).
      try {
        const orphan = await client.query(`SELECT id, invoice_number FROM hub_telecom.rejected_invoices WHERE operator_id IS NULL`);
        if (orphan.rows.length > 0) {
          const opsRes = await client.query(`SELECT id, name, tier_code FROM hub_telecom.operators`);
          const fournisseurToOp = new Map();
          const accountsRes = await client.query(`SELECT operator_id, COUNT(*) as nb FROM hub_telecom.billing_accounts GROUP BY operator_id HAVING COUNT(*) = 1`);
          const singleAccountOf = new Map(accountsRes.rows.map(r => [r.operator_id, r.operator_id]));
          for (const o of opsRes.rows) {
            const keys = new Set();
            if (o.name) {
              keys.add(String(o.name).trim().toUpperCase());
              keys.add(String(o.name).trim().toUpperCase().split(' ')[0]);
            }
            if (o.tier_code) {
              const t = await client.query(
                `SELECT "TIERS_POBJ_EXTRACT_2" as nom FROM oracle.gf_oracle_tiers WHERE TRIM("TIERS_TIERS") = TRIM($1)`,
                [o.tier_code]
              );
              if (t.rows.length && t.rows[0].nom) {
                const nom = String(t.rows[0].nom).trim().toUpperCase();
                if (nom) {
                  keys.add(nom);
                  keys.add(nom.split(' ')[0]);
                }
              }
            }
            for (const k of keys) if (k && !fournisseurToOp.has(k)) fournisseurToOp.set(k, o.id);
          }
          const accByOp = await client.query(`SELECT operator_id, id FROM hub_telecom.billing_accounts`);
          const accountIdsByOp = new Map();
          for (const a of accByOp.rows) {
            if (!accountIdsByOp.has(a.operator_id)) accountIdsByOp.set(a.operator_id, a.id);
          }
          for (const r of orphan.rows) {
            const f = await client.query(
              `SELECT "FACTURE_LIBELLE2" as libelle FROM oracle.gf_oracle_facture
               WHERE LOWER(TRIM("FACTURE_REFERENCE")) = LOWER(TRIM($1))
                  OR "FACTURE_LIBELLE1" ILIKE '%' || TRIM($1) || '%'
               LIMIT 1`,
              [r.invoice_number]
            );
            const lib = f.rows.length ? String(f.rows[0].libelle || '').trim().toUpperCase() : null;
            const opId = lib && fournisseurToOp.get(lib);
            if (opId) {
              // Si l'opérateur n'a qu'un seul compte, on peut aussi rattacher le rejet à ce compte.
              const accId = accountIdsByOp.has(opId) && !singleAccountOf.has(opId) ? null : accountIdsByOp.get(opId) || null;
              if (accId) {
                await client.query(`UPDATE hub_telecom.rejected_invoices SET operator_id = $1, billing_account_id = $2 WHERE id = $3`, [opId, accId, r.id]);
              } else {
                await client.query(`UPDATE hub_telecom.rejected_invoices SET operator_id = $1 WHERE id = $2`, [opId, r.id]);
              }
            }
          }
        }
      } catch (e) { console.error('[PG DB] Backfill rejets télécom:', e.message); }

      // Lignes téléphoniques fixes & accès internet (import Excel opérateur)
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.lines (
          id                  SERIAL PRIMARY KEY,
          category            TEXT,            -- 'fixe' (téléphonie) | 'internet' (data)
          site_number         TEXT,
          site_name           TEXT,
          address             TEXT,
          postal_code         TEXT,
          city                TEXT,
          contract            TEXT,
          billing_account     TEXT,
          mid                 TEXT UNIQUE,     -- Identifiant (MID), clé d'upsert
          offer               TEXT,
          access_type         TEXT,
          to_migrate          BOOLEAN DEFAULT FALSE,
          copper_end_lot      TEXT,            -- Fin du cuivre lot
          commercial_closure  TEXT,            -- Fermeture commerciale
          technical_closure   TEXT,            -- Fermeture technique
          ndi                 TEXT,
          status              TEXT,
          service_date        DATE,
          creation_date       DATE,
          company_name        TEXT,
          siren               TEXT,
          source_file         TEXT,
          imported_at         TIMESTAMPTZ DEFAULT NOW(),
          updated_at          TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_telecom_lines_category ON hub_telecom.lines(category)`);
      // Facturation par ligne (import mensuel export opérateur SFR) — 1 ligne = 1 numéro/mois
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.line_billing (
          id                SERIAL PRIMARY KEY,
          period            DATE,            -- 1er jour du mois de consommation
          invoice_number    TEXT,
          invoice_date      DATE,
          org_id            TEXT,
          company           TEXT,
          contract_id       TEXT,
          cf_id             TEXT,            -- compte de facturation
          cf_label          TEXT,
          site_id           TEXT,
          site_name         TEXT,
          list_id           TEXT,
          list_label        TEXT,            -- direction/service (DSI, ELUS, CCAS…)
          line_number       TEXT,            -- N° ligne / numéro de téléphone
          mobile_name       TEXT,
          user_name         TEXT,            -- Nom de l'utilisateur (mobile)
          plan              TEXT,            -- Abonnement en cours
          is_mobile         BOOLEAN DEFAULT FALSE,
          resiliation       TEXT,
          amt_subscriptions NUMERIC,
          amt_other         NUMERIC,
          amt_discounts     NUMERIC,
          amt_third_party   NUMERIC,
          amt_voix_fixe     NUMERIC,
          amt_voix_mobile   NUMERIC,
          amt_data_fixe     NUMERIC,
          amt_data_mobile   NUMERIC,
          amt_conso_autre   NUMERIC,
          amt_contenu       NUMERIC,
          amt_total         NUMERIC,
          conso_voix        NUMERIC DEFAULT 0,   -- secondes de communication (mobile)
          conso_data        NUMERIC DEFAULT 0,   -- volume data consommé (mobile)
          source_file       TEXT,
          imported_at       TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(period, line_number, cf_id)
        )
      `);
      // Migration non destructive si la table préexiste sans les colonnes conso
      await client.query(`ALTER TABLE hub_telecom.line_billing ADD COLUMN IF NOT EXISTS conso_voix NUMERIC DEFAULT 0`);
      await client.query(`ALTER TABLE hub_telecom.line_billing ADD COLUMN IF NOT EXISTS conso_data NUMERIC DEFAULT 0`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_telecom_billing_period ON hub_telecom.line_billing(period)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_telecom_billing_line ON hub_telecom.line_billing(line_number)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_telecom_billing_cf ON hub_telecom.line_billing(cf_id)`);
      // Tendance facturation 13 mois (par offre)
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.billing_trend (
          id            SERIAL PRIMARY KEY,
          category      TEXT,
          sub_category  TEXT,
          offer         TEXT,
          month         TEXT,            -- 'AAAA-MM'
          amount        NUMERIC,
          imported_at   TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(category, sub_category, offer, month)
        )
      `);
      // PDF des factures (duplicatas opérateur) stockés en GED, indexés par n° de facture
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.invoice_files (
          id             SERIAL PRIMARY KEY,
          invoice_number TEXT UNIQUE,
          file_path      TEXT,           -- dbPath GED : storage/telecom/<num>/<fichier>
          filename       TEXT,
          original_name  TEXT,
          size           BIGINT,
          imported_at    TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      // Commentaire libre par compte/mois dans la synthèse mensuelle (ex. justifier un mois sans facture)
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_telecom.monthly_comments (
          id                 SERIAL PRIMARY KEY,
          billing_account_id INTEGER REFERENCES hub_telecom.billing_accounts(id) ON DELETE CASCADE,
          month              TEXT NOT NULL,   -- 'YYYY-MM'
          comment            TEXT,
          created_by         TEXT,
          updated_at         TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(billing_account_id, month)
        )
      `);
    } catch (e) { console.error('[PG DB] hub_telecom:', e.message); }

    // ─── Contract Renewals (RH module) ─────────────────────────────────
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS hub.contract_renewals (
        id SERIAL PRIMARY KEY,
        direction VARCHAR(100) DEFAULT '',
        nom_prenom VARCHAR(255) NOT NULL,
        date_arrivee DATE,
        date_reconduction DATE,
        est_cdi BOOLEAN DEFAULT FALSE,
        date_relance DATE,
        fait BOOLEAN DEFAULT FALSE,
        statut VARCHAR(50) DEFAULT 'actif',
        notes TEXT DEFAULT '',
        alertes_envoyees INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_contract_renewals_relance ON hub.contract_renewals(date_relance)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_contract_renewals_statut ON hub.contract_renewals(statut)`);
    } catch (e) { console.error('[PG DB] hub.contract_renewals:', e.message); }

    // ─── Stagiaires accueillis (RH) ────────────────────────────────────────
    // Un stage = un nom, un niveau, une période, un maître de stage. La durée (en semaines)
    // est calculée à l'écriture : ceil(nb de jours calendaires inclusifs / 7).
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS hub.stagiaires (
        id SERIAL PRIMARY KEY,
        nom VARCHAR(255) NOT NULL,
        niveau VARCHAR(100) DEFAULT '',
        date_arrivee DATE,
        date_fin DATE,
        duree_semaines INTEGER,
        maitre_stage VARCHAR(100) DEFAULT '',
        notes TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      // Le maître de stage est un agent DSI (hub_calendrier.agents_dsi.username) ; maitre_stage garde son nom affiché
      await client.query(`ALTER TABLE hub.stagiaires ADD COLUMN IF NOT EXISTS maitre_username VARCHAR(100)`);
      // Documents : chemins de stockage (jamais exposés au client) et noms d'origine affichés
      for (const col of ['cv_path', 'cv_nom', 'rapport_path', 'rapport_nom']) {
        await client.query(`ALTER TABLE hub.stagiaires ADD COLUMN IF NOT EXISTS ${col} TEXT`);
      }
      await client.query(`CREATE INDEX IF NOT EXISTS idx_stagiaires_dates ON hub.stagiaires(date_arrivee, date_fin)`);
    } catch (e) { console.error('[PG DB] hub.stagiaires:', e.message); }

    // ─── Parapheur électronique ─────────────────────────────────────────────
    // Workflow de signature de documents PDF : un parapheur contient N documents,
    // N signataires (en mode séquentiel ou parallèle) et le positionnement de la
    // signature de chaque signataire sur chaque document.
    try {
      await client.query('CREATE SCHEMA IF NOT EXISTS hub_parapheur;');

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.parapheurs (
          id SERIAL PRIMARY KEY,
          reference TEXT,
          title TEXT NOT NULL,
          message TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'en_cours',
          mode TEXT NOT NULL DEFAULT 'parallele',
          deadline DATE,
          public_token TEXT,
          created_by_username TEXT,
          created_by_name TEXT,
          created_by_email TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          completed_at TIMESTAMP,
          cancelled_at TIMESTAMP,
          cancelled_by TEXT
        )`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheurs_status ON hub_parapheur.parapheurs(status)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheurs_creator ON hub_parapheur.parapheurs(created_by_username)`);
      // Option « sans QR code de vérification » sur le PDF signé (ex. compte-rendu d'entretien professionnel).
      await client.query(`ALTER TABLE hub_parapheur.parapheurs ADD COLUMN IF NOT EXISTS no_qr BOOLEAN NOT NULL DEFAULT FALSE`);
      await client.query(`ALTER TABLE hub_parapheur.parapheurs ADD COLUMN IF NOT EXISTS public_token TEXT`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_parapheurs_public_token ON hub_parapheur.parapheurs(public_token)`);
      // Durée de validité du lien de signature (minutes). ≤ 60 → accès direct au
      // parapheur sans code ; > 60 → confirmation d'identité par code e-mail.
      await client.query(`ALTER TABLE hub_parapheur.parapheurs ADD COLUMN IF NOT EXISTS link_validity_minutes INTEGER DEFAULT 10`);
    // Nom affiché comme expéditeur de la demande (« La collectivité vous invite à signer un arrêté »), fourni par
    // l'application qui crée le parapheur ; à défaut, le créateur du parapheur est nommé, comme avant.
    await client.query(`ALTER TABLE hub_parapheur.parapheurs ADD COLUMN IF NOT EXISTS service TEXT`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.documents (
          id SERIAL PRIMARY KEY,
          parapheur_id INTEGER NOT NULL REFERENCES hub_parapheur.parapheurs(id) ON DELETE CASCADE,
          original_name TEXT NOT NULL,
          storage_path TEXT NOT NULL,
          signed_path TEXT,
          mime_type TEXT,
          size BIGINT,
          doc_hash TEXT,
          sort_order INTEGER DEFAULT 0,
          is_annexe BOOLEAN DEFAULT FALSE,
          page_count INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheur_documents_parapheur ON hub_parapheur.documents(parapheur_id)`);
      await client.query(`ALTER TABLE hub_parapheur.documents ADD COLUMN IF NOT EXISTS is_annexe BOOLEAN DEFAULT FALSE`);
      await client.query(`ALTER TABLE hub_parapheur.documents ADD COLUMN IF NOT EXISTS page_count INTEGER`);
      await client.query(`ALTER TABLE hub_parapheur.documents ADD COLUMN IF NOT EXISTS seal_cert_pem TEXT`);
      await client.query(`ALTER TABLE hub_parapheur.documents ADD COLUMN IF NOT EXISTS seal_hash TEXT`);
      await client.query(`ALTER TABLE hub_parapheur.documents ADD COLUMN IF NOT EXISTS sealed_at TIMESTAMP`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.signataires (
          id SERIAL PRIMARY KEY,
          parapheur_id INTEGER NOT NULL REFERENCES hub_parapheur.parapheurs(id) ON DELETE CASCADE,
          agent_id INTEGER,
          nom TEXT NOT NULL,
          email TEXT NOT NULL,
          service TEXT,
          order_number INTEGER DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'en_attente',
          signature_mode TEXT NOT NULL DEFAULT 'simple',
          sms_phone TEXT,
          otp_code_hash TEXT,
          otp_expires_at TIMESTAMP,
          otp_attempts INTEGER DEFAULT 0,
          signature_image_path TEXT,
          token TEXT,
          token_expires_at TIMESTAMP,
          signed_at TIMESTAMP,
          rejected_at TIMESTAMP,
          rejection_comment TEXT,
          reminder_count INTEGER DEFAULT 0,
          last_reminder_at TIMESTAMP,
          ip TEXT,
          user_agent TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_parapheur_signataires_token ON hub_parapheur.signataires(token)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheur_signataires_parapheur ON hub_parapheur.signataires(parapheur_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheur_signataires_email ON hub_parapheur.signataires(LOWER(email))`);
      // Migrations non destructives (tables créées par une version antérieure)
      for (const col of [
        `signature_image_path TEXT`,
        `sms_phone TEXT`,
        `otp_code_hash TEXT`,
        `otp_expires_at TIMESTAMP`,
        `otp_attempts INTEGER DEFAULT 0`,
        `signed_by_email TEXT`,
        `signed_by_name TEXT`,
        `delegation_id INTEGER`,
        `signature_title TEXT`,
        `signature_note TEXT`,
        `signature_note_path TEXT`,
        `note_offset_x NUMERIC`,
        `note_offset_y NUMERIC`,
        `note_size NUMERIC`,
        `is_external BOOLEAN DEFAULT FALSE`,
        `activation_notified_at TIMESTAMP`,
        `activated_at TIMESTAMP`,
      ]) {
        try { await client.query(`ALTER TABLE hub_parapheur.signataires ADD COLUMN IF NOT EXISTS ${col}`); } catch (e) {}
      }

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.signatures (
          id SERIAL PRIMARY KEY,
          signataire_id INTEGER NOT NULL REFERENCES hub_parapheur.signataires(id) ON DELETE CASCADE,
          document_id INTEGER NOT NULL REFERENCES hub_parapheur.documents(id) ON DELETE CASCADE,
          page INTEGER NOT NULL DEFAULT 1,
          x_pct NUMERIC NOT NULL DEFAULT 75,
          y_pct NUMERIC NOT NULL DEFAULT 85,
          w_pt INTEGER NOT NULL DEFAULT 150,
          h_pt INTEGER NOT NULL DEFAULT 60,
          applied BOOLEAN DEFAULT FALSE,
          signed_at TIMESTAMP,
          ip TEXT,
          user_agent TEXT
        )`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_parapheur_signatures_pair ON hub_parapheur.signatures(signataire_id, document_id)`);
      // Emplacement prévu par un formulaire : mention manuscrite (décalage en points depuis le coin bas-gauche de la signature) et date
      for (const col of ['note_x NUMERIC', 'note_y NUMERIC', 'note_w NUMERIC', 'date_x_pct NUMERIC', 'date_y_pct NUMERIC']) {
        try { await client.query(`ALTER TABLE hub_parapheur.signatures ADD COLUMN IF NOT EXISTS ${col}`); } catch (e) {}
      }

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.agent_signatures (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL,
          agent_id INTEGER,
          storage_path TEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_parapheur_agent_signatures_email ON hub_parapheur.agent_signatures(LOWER(email))`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.agent_certificates (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL,
          agent_id INTEGER,
          p12_path TEXT NOT NULL,
          filename TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_parapheur_agent_certificates_email ON hub_parapheur.agent_certificates(LOWER(email))`);
      for (const col of [
        `nom TEXT`,
        `subject TEXT`,
        `issuer TEXT`,
        `serial TEXT`,
        `valid_from TIMESTAMP`,
        `valid_to TIMESTAMP`,
        `has_private_key BOOLEAN`,
        `is_verified BOOLEAN DEFAULT FALSE`,
        `validation_error TEXT`,
        `validated_at TIMESTAMP`,
        `remember BOOLEAN DEFAULT TRUE`,
      ]) {
        try { await client.query(`ALTER TABLE hub_parapheur.agent_certificates ADD COLUMN IF NOT EXISTS ${col}`); } catch (e) {}
      }
      await client.query(`ALTER TABLE hub_parapheur.documents ADD COLUMN IF NOT EXISTS has_pades BOOLEAN DEFAULT FALSE`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.delegations (
          id SERIAL PRIMARY KEY,
          delegant_email TEXT NOT NULL,
          delegant_name TEXT,
          delegate_email TEXT NOT NULL,
          delegate_name TEXT,
          delegate_agent_id INTEGER,
          date_start DATE NOT NULL,
          date_end DATE NOT NULL,
          created_by TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheur_delegations_delegant ON hub_parapheur.delegations(LOWER(delegant_email))`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheur_delegations_delegate ON hub_parapheur.delegations(LOWER(delegate_email))`);

      // Autorité de certification interne (sceau de la plateforme) — clé privée chiffrée.
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.platform_ca (
          id SERIAL PRIMARY KEY,
          cert_pem TEXT NOT NULL,
          key_enc TEXT NOT NULL,
          subject TEXT,
          serial TEXT,
          fingerprint TEXT,
          valid_from TIMESTAMP,
          valid_to TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          rotated_at TIMESTAMP
        )`);

      // Certificats techniques émis « à la volée » pour chaque signature interne
      // (simple/SMS) : preuve de l'événement, sans conservation de clé privée.
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.signature_certificates (
          id SERIAL PRIMARY KEY,
          parapheur_id INTEGER,
          signataire_id INTEGER,
          mode TEXT,
          subject TEXT,
          serial TEXT,
          issuer TEXT,
          fingerprint TEXT,
          cert_pem TEXT,
          signing_time TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheur_sig_certs_parapheur ON hub_parapheur.signature_certificates(parapheur_id)`);
      await client.query(`ALTER TABLE hub_parapheur.parapheurs ADD COLUMN IF NOT EXISTS sealed_at TIMESTAMP`);
      await client.query(`ALTER TABLE hub_parapheur.parapheurs ADD COLUMN IF NOT EXISTS seal_serial TEXT`);
      // Portée BETA des mails (ex. 'entretiens_pro') : tant que la fonctionnalité n'est pas publiée, seuls les agents de la BETA reçoivent les mails.
      await client.query(`ALTER TABLE hub_parapheur.parapheurs ADD COLUMN IF NOT EXISTS mail_scope TEXT`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_parapheur.audit_log (
          id SERIAL PRIMARY KEY,
          parapheur_id INTEGER,
          actor TEXT,
          action TEXT NOT NULL,
          details TEXT,
          ip TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_parapheur_audit_parapheur ON hub_parapheur.audit_log(parapheur_id)`);
    } catch (e) { console.error('[PG DB] hub_parapheur:', e.message); }

    // ─── hub_notes — Notes personnelles assistées par IA ───────────────────
    // Module « Mes Notes » : carnets > sections > notes, avec versions,
    // tags, mentions d'agents (@prénom nom) et suggestions de classement
    // générées en arrière-plan par l'API IA Ville (APM).
    try {
      await client.query('CREATE SCHEMA IF NOT EXISTS hub_notes;');

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.notebooks (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT DEFAULT '',
          color TEXT DEFAULT '#3b82f6',
          icon TEXT DEFAULT 'NotebookPen',
          position INTEGER DEFAULT 0,
          is_inbox BOOLEAN DEFAULT FALSE,
          ai_generated BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_notebooks_user ON hub_notes.notebooks(username)`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.sections (
          id SERIAL PRIMARY KEY,
          notebook_id INTEGER NOT NULL REFERENCES hub_notes.notebooks(id) ON DELETE CASCADE,
          username TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT DEFAULT '',
          position INTEGER DEFAULT 0,
          ai_generated BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_sections_notebook ON hub_notes.sections(notebook_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_sections_user ON hub_notes.sections(username)`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.notes (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL,
          notebook_id INTEGER REFERENCES hub_notes.notebooks(id) ON DELETE SET NULL,
          section_id INTEGER REFERENCES hub_notes.sections(id) ON DELETE SET NULL,
          title TEXT DEFAULT 'Sans titre',
          content TEXT DEFAULT '',
          content_ai TEXT,
          summary_ai TEXT,
          ai_suggestion JSONB DEFAULT '{}'::jsonb,
          ai_raw TEXT,
          ai_status TEXT DEFAULT 'idle',
          ai_error TEXT,
          ai_model TEXT,
          ai_source TEXT DEFAULT 'apm',
          ai_processed_at TIMESTAMPTZ,
          content_origin TEXT DEFAULT 'manual',
          is_pinned BOOLEAN DEFAULT FALSE,
          position INTEGER DEFAULT 0,
          word_count INTEGER DEFAULT 0,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_notes_user ON hub_notes.notes(username)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_notes_section ON hub_notes.notes(section_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_notes_notebook ON hub_notes.notes(notebook_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_notes_ai_status ON hub_notes.notes(ai_status)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_notes_updated ON hub_notes.notes(updated_at DESC)`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.note_versions (
          id SERIAL PRIMARY KEY,
          note_id INTEGER NOT NULL REFERENCES hub_notes.notes(id) ON DELETE CASCADE,
          content TEXT NOT NULL,
          title TEXT,
          origin TEXT DEFAULT 'manual',
          created_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_versions_note ON hub_notes.note_versions(note_id, created_at DESC)`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.note_tags (
          id SERIAL PRIMARY KEY,
          note_id INTEGER NOT NULL REFERENCES hub_notes.notes(id) ON DELETE CASCADE,
          tag TEXT NOT NULL,
          origin TEXT DEFAULT 'manual',
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_tags_note ON hub_notes.note_tags(note_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_tags_tag ON hub_notes.note_tags(tag)`);

      // Unicité (note_id, tag) : plusieurs analyses successives pouvaient créer
      // des doublons. On normalise puis on supprime les doublons historiques
      // avant de poser l'index unique (idempotent).
      try { await client.query(`UPDATE hub_notes.note_tags SET tag = unaccent(LOWER(TRIM(tag)))`); } catch (e) {}
      try { await client.query(`DELETE FROM hub_notes.note_tags a USING hub_notes.note_tags b WHERE a.id > b.id AND a.note_id = b.note_id AND a.tag = b.tag`); } catch (e) {}
      try { await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_notes_tags_note_tag ON hub_notes.note_tags(note_id, tag)`); } catch (e) {}

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.note_mentions (
          id SERIAL PRIMARY KEY,
          note_id INTEGER NOT NULL REFERENCES hub_notes.notes(id) ON DELETE CASCADE,
          agent_name TEXT,
          agent_email TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_mentions_note ON hub_notes.note_mentions(note_id)`);

      // Tâches proposées par l'IA à partir du contenu d'une note — validées
      // ensuite par l'utilisateur vers le module Tâches (hub.user_tasks).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.note_task_suggestions (
          id SERIAL PRIMARY KEY,
          note_id INTEGER NOT NULL REFERENCES hub_notes.notes(id) ON DELETE CASCADE,
          description TEXT NOT NULL,
          assignee TEXT,
          requester TEXT,
          deadline TEXT,
          status TEXT DEFAULT 'proposed',
          app_task_id INTEGER,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_task_sugg_note ON hub_notes.note_task_suggestions(note_id, status)`);

      // Pièces jointes d'une note (stockage unifié shared/storage.js + hub_docs).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.note_attachments (
          id SERIAL PRIMARY KEY,
          note_id INTEGER NOT NULL REFERENCES hub_notes.notes(id) ON DELETE CASCADE,
          filename TEXT,
          original_name TEXT,
          mimetype TEXT,
          size BIGINT,
          storage_ref TEXT,
          uploaded_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_attachments_note ON hub_notes.note_attachments(note_id)`);

      // Partage interne d'une note avec un agent (par username).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.note_shares (
          id SERIAL PRIMARY KEY,
          note_id INTEGER NOT NULL REFERENCES hub_notes.notes(id) ON DELETE CASCADE,
          shared_by TEXT NOT NULL,
          shared_with TEXT NOT NULL,
          shared_with_email TEXT,
          permission TEXT DEFAULT 'read',
          created_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE (note_id, shared_with)
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_shares_with ON hub_notes.note_shares(shared_with)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_shares_note ON hub_notes.note_shares(note_id)`);

      // File d'attente persistante des analyses IA (reprise après redémarrage).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_notes.ai_jobs (
          id SERIAL PRIMARY KEY,
          note_id INTEGER REFERENCES hub_notes.notes(id) ON DELETE CASCADE,
          username TEXT,
          kind TEXT DEFAULT 'analyze',
          status TEXT DEFAULT 'pending',
          error TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          started_at TIMESTAMPTZ,
          finished_at TIMESTAMPTZ
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_ai_jobs_status ON hub_notes.ai_jobs(status, created_at)`);

      // Non destructif : colonnes ajoutées au fil de l'eau.
      try { await client.query(`ALTER TABLE hub_notes.notes ADD COLUMN IF NOT EXISTS ai_suggestion JSONB DEFAULT '{}'::jsonb`); } catch (e) {}
      try { await client.query(`ALTER TABLE hub_notes.notes ADD COLUMN IF NOT EXISTS last_analyzed_hash TEXT`); } catch (e) {}
      try { await client.query(`ALTER TABLE hub_notes.notes ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE`); } catch (e) {}
      try { await client.query(`CREATE INDEX IF NOT EXISTS idx_notes_notes_archived ON hub_notes.notes(is_archived)`); } catch (e) {}
      // Texte d'origine de la prise de note, JAMAIS écrasé (ni par la version IA,
      // ni par l'édition) — permet de retrouver la note initiale à tout moment.
      try { await client.query(`ALTER TABLE hub_notes.notes ADD COLUMN IF NOT EXISTS content_original TEXT`); } catch (e) {}
      try {
        await client.query(`
          UPDATE hub_notes.notes n SET content_original = COALESCE(
            (SELECT v.content FROM hub_notes.note_versions v WHERE v.note_id = n.id ORDER BY v.created_at ASC LIMIT 1),
            n.content
          ) WHERE content_original IS NULL
        `);
      } catch (e) {}
      // Renommage : « Boîte de réception » → « Mes notes ».
      try { await client.query(`UPDATE hub_notes.notebooks SET title = 'Mes notes' WHERE is_inbox = TRUE AND title = 'Boîte de réception'`); } catch (e) {}
    } catch (e) { console.error('[PG DB] hub_notes:', e.message); }

    // ─── hub_entretiens — Entretiens professionnels annuels ──────────────
    // Campagnes annuelles, entretiens agent / évaluateur, préparation de
    // l'agent (bilan des objectifs, réalisations, formations, perspectives)
    // et compte rendu de l'évaluateur. Les dates/heures sont stockées en
    // texte « YYYY-MM-DDTHH:mm » (heure de Paris) pour éviter toute
    // conversion de fuseau entre le serveur, PostgreSQL et le navigateur.
    try {
      await client.query('CREATE SCHEMA IF NOT EXISTS hub_entretiens;');

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.campaigns (
          id SERIAL PRIMARY KEY,
          annee INTEGER NOT NULL UNIQUE,
          libelle TEXT,
          date_ouverture TEXT,
          date_cloture TEXT,
          date_limite_ep TEXT,
          statut TEXT NOT NULL DEFAULT 'ouverte',
          instructions TEXT DEFAULT '',
          created_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.admins (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          email TEXT,
          display_name TEXT,
          created_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      // Rôle « pilotage » : voit l'onglet Pilotage (avancement, liste) sans accès aux CREP ni aux actions
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.pilotage_users (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          email TEXT,
          display_name TEXT,
          created_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      // Textes de l'aide et du tutoriel réécrits par les administrateurs (sinon texte d'origine du code)
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.help_contents (
          id SERIAL PRIMARY KEY,
          key TEXT NOT NULL UNIQUE,
          data TEXT NOT NULL,
          updated_by TEXT,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.settings (
          id SERIAL PRIMARY KEY,
          key TEXT NOT NULL UNIQUE,
          value TEXT,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      // Préférences « Me rappeler » : rappels par mail refusés par la personne (absence de ligne = rappel activé)
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.reminder_optouts (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL,
          kind TEXT NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE (email, kind)
        )
      `);

      // Options par campagne : analyse de cohérence « de fond » (sinon simple complétude) et mode simple (l'évaluateur ne téléverse jamais le CREP signé).
      await client.query(`ALTER TABLE hub_entretiens.campaigns ADD COLUMN IF NOT EXISTS analyse_coherence BOOLEAN NOT NULL DEFAULT FALSE`);
      await client.query(`ALTER TABLE hub_entretiens.campaigns ADD COLUMN IF NOT EXISTS mode_simple BOOLEAN NOT NULL DEFAULT FALSE`);
      // QR code imprimé en haut à gauche de chaque page du CREP (rattachement automatique à la numérisation) : activé par défaut
      await client.query(`ALTER TABLE hub_entretiens.campaigns ADD COLUMN IF NOT EXISTS qr_code BOOLEAN NOT NULL DEFAULT TRUE`);
      // Évaluateur choisi à la main sur l'entretien (« Ajouter un·e agent·e », « Changer l'évaluateur ») : jamais écrasé par la synchronisation avec la base des agents
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS evaluator_manuel BOOLEAN NOT NULL DEFAULT FALSE`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.entretiens (
          id SERIAL PRIMARY KEY,
          campaign_id INTEGER NOT NULL REFERENCES hub_entretiens.campaigns(id) ON DELETE CASCADE,
          agent_username TEXT DEFAULT '',
          agent_email TEXT DEFAULT '',
          agent_nom TEXT NOT NULL DEFAULT '',
          agent_prenom TEXT DEFAULT '',
          direction TEXT DEFAULT '',
          service TEXT DEFAULT '',
          poste TEXT DEFAULT '',
          evaluator_username TEXT DEFAULT '',
          evaluator_email TEXT DEFAULT '',
          evaluator_nom TEXT DEFAULT '',
          date_entretien TEXT,
          duree_minutes INTEGER DEFAULT 90,
          lieu TEXT DEFAULT '',
          statut TEXT NOT NULL DEFAULT 'a_planifier',
          realisations TEXT DEFAULT '',
          difficultes TEXT DEFAULT '',
          pistes_amelioration TEXT DEFAULT '',
          competences_a_developper TEXT DEFAULT '',
          perspectives_missions TEXT DEFAULT '',
          perspectives_responsabilite TEXT DEFAULT '',
          perspectives_expertise TEXT DEFAULT '',
          perspectives_projet TEXT DEFAULT '',
          perspectives_concours TEXT DEFAULT '',
          commentaire_agent TEXT DEFAULT '',
          preparation_statut TEXT NOT NULL DEFAULT 'non_commencee',
          agent_submitted_at TIMESTAMPTZ,
          synthese TEXT DEFAULT '',
          appreciation_generale TEXT DEFAULT '',
          objectifs_suivants TEXT DEFAULT '',
          avis_agent TEXT DEFAULT '',
          evaluation_statut TEXT NOT NULL DEFAULT 'non_commencee',
          evaluator_submitted_at TIMESTAMPTZ,
          outlook_event_id TEXT,
          outlook_organizer TEXT,
          outlook_web_link TEXT,
          outlook_status TEXT DEFAULT 'non_planifie',
          outlook_error TEXT,
          notes_admin TEXT DEFAULT '',
          created_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      // Durée par défaut d'un entretien : 1 h 30 (bases créées avec 2 h)
      await client.query('ALTER TABLE hub_entretiens.entretiens ALTER COLUMN duree_minutes SET DEFAULT 90');
      // Compte-rendu officiel (CREP) saisi par l'évaluateur : tous les champs du document papier DRH, en JSON.
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep JSONB`);
      // Date de convocation proposée sur le CREP : jour (Paris) où la date de l'entretien a été fixée ou modifiée.
      // Vide si l'entretien n'est pas planifié, ou s'il est saisi après coup (date déjà passée).
      // Trigger : couvre tous les chemins d'écriture de date_entretien (création, planification, réinitialisation…).
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS date_convocation_auto TEXT`);
      await client.query(`
        CREATE OR REPLACE FUNCTION hub_entretiens.set_date_convocation_auto() RETURNS trigger AS $$
        DECLARE
          aujourdhui TEXT := to_char(NOW() AT TIME ZONE 'Europe/Paris', 'YYYY-MM-DD');
        BEGIN
          IF TG_OP = 'UPDATE' THEN
            IF NEW.date_entretien IS NOT DISTINCT FROM OLD.date_entretien THEN RETURN NEW; END IF;
          END IF;
          NEW.date_convocation_auto := CASE WHEN LEFT(NEW.date_entretien, 10) >= aujourdhui THEN aujourdhui END;
          RETURN NEW;
        END $$ LANGUAGE plpgsql
      `);
      await client.query('DROP TRIGGER IF EXISTS trg_ep_date_convocation ON hub_entretiens.entretiens');
      await client.query(`
        CREATE TRIGGER trg_ep_date_convocation BEFORE INSERT OR UPDATE ON hub_entretiens.entretiens
        FOR EACH ROW EXECUTE PROCEDURE hub_entretiens.set_date_convocation_auto()
      `);
      // Reprise des EP de l'année précédente (missions, objectifs du service, objectifs individuels) : valeurs proposées par défaut.
      // Alimentée par backend/scripts/import_ep_precedent.js à partir d'un dossier local non versionné (EP/).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.reprise_ep (
          id SERIAL PRIMARY KEY,
          nom_key TEXT NOT NULL,
          nom_famille_key TEXT NOT NULL,
          nom TEXT NOT NULL,
          prenom TEXT DEFAULT '',
          annee_source INTEGER NOT NULL DEFAULT 0,
          fonction TEXT DEFAULT '',
          service TEXT DEFAULT '',
          missions TEXT DEFAULT '',
          objectifs_service TEXT DEFAULT '',
          objectifs JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE (nom_key, annee_source)
        )`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_reprise_famille ON hub_entretiens.reprise_ep(nom_famille_key)`);
      // Circuit du CREP après l'entretien : non_envoye → envoye_agent → en_signature (parapheur).
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_statut TEXT NOT NULL DEFAULT 'non_envoye'`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_sent_at TIMESTAMPTZ`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_agent_validated_at TIMESTAMPTZ`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_parapheur_id INTEGER`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_parapheur_ref TEXT`);
      // CREP signé hors parapheur (imprimé, signé à la main puis numérisé et téléversé)
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_signed_path TEXT`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_signed_name TEXT`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_signed_at TIMESTAMPTZ`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS crep_signed_by TEXT`);
      // Suppression logique d'un EP (les données saisies par l'agent restent conservées).
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS deleted_by TEXT`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_entretiens_campaign ON hub_entretiens.entretiens(campaign_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_entretiens_agent_email ON hub_entretiens.entretiens(LOWER(agent_email))`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_entretiens_evaluator_email ON hub_entretiens.entretiens(LOWER(evaluator_email))`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_entretiens_date ON hub_entretiens.entretiens(date_entretien)`);
      // Un agent ne peut avoir qu'un entretien par campagne (quand son email
      // est connu : les entretiens saisis « à la main » sans email restent
      // possibles, mais l'agent ne pourra pas les voir dans son espace).
      try {
        await client.query(`DROP INDEX IF EXISTS hub_entretiens.uq_ep_entretiens_campaign_agent`);
        await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_ep_entretiens_campaign_agent_actif
          ON hub_entretiens.entretiens(campaign_id, LOWER(agent_email))
          WHERE agent_email IS NOT NULL AND agent_email <> '' AND deleted_at IS NULL`);
      } catch (e) { console.warn('[PG DB] index unique entretiens:', e.message); }

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.objectifs (
          id SERIAL PRIMARY KEY,
          entretien_id INTEGER NOT NULL REFERENCES hub_entretiens.entretiens(id) ON DELETE CASCADE,
          ordre INTEGER DEFAULT 0,
          libelle TEXT NOT NULL DEFAULT '',
          niveau TEXT,
          resultats TEXT DEFAULT '',
          difficultes TEXT DEFAULT '',
          contexte TEXT DEFAULT '',
          niveau_evaluateur TEXT,
          commentaire_evaluateur TEXT DEFAULT '',
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_objectifs_entretien ON hub_entretiens.objectifs(entretien_id, ordre)`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.formations (
          id SERIAL PRIMARY KEY,
          entretien_id INTEGER NOT NULL REFERENCES hub_entretiens.entretiens(id) ON DELETE CASCADE,
          competence TEXT DEFAULT '',
          formation TEXT NOT NULL DEFAULT '',
          benefices TEXT DEFAULT '',
          reference_cnfpt TEXT DEFAULT '',
          statut TEXT NOT NULL DEFAULT 'soumise',
          avis_evaluateur TEXT DEFAULT '',
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_formations_entretien ON hub_entretiens.formations(entretien_id)`);

      // ─── EP Ville (MagApp) : valideurs et rattachement des agents ────────
      // Valideur = directeur / DGA / DG désigné par un administrateur ; il joue le rôle d'évaluateur des agents qu'il choisit.
      // `directions` : codes SEDIT RH des directions de son périmètre (proposées en priorité dans sa liste d'agents).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.valideurs (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL,
          email TEXT DEFAULT '',
          display_name TEXT DEFAULT '',
          matricule TEXT DEFAULT '',
          grade TEXT DEFAULT '',
          niveau TEXT NOT NULL DEFAULT 'direction',
          direction_code TEXT DEFAULT '',
          direction_libelle TEXT DEFAULT '',
          directions JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_ep_valideurs_username ON hub_entretiens.valideurs(LOWER(username))`);
      // Un agent n'a qu'un seul valideur : unicité du matricule SEDIT RH (les agents saisis à la volée n'ont pas de matricule).
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_entretiens.rattachements (
          id SERIAL PRIMARY KEY,
          valideur_id INTEGER NOT NULL REFERENCES hub_entretiens.valideurs(id) ON DELETE CASCADE,
          agent_matricule TEXT DEFAULT '',
          agent_nom TEXT NOT NULL DEFAULT '',
          agent_prenom TEXT DEFAULT '',
          agent_grade TEXT DEFAULT '',
          agent_email TEXT DEFAULT '',
          direction TEXT DEFAULT '',
          service TEXT DEFAULT '',
          poste TEXT DEFAULT '',
          saisi_a_la_volee BOOLEAN NOT NULL DEFAULT FALSE,
          created_by TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_ep_rattachement_matricule ON hub_entretiens.rattachements(agent_matricule) WHERE agent_matricule <> ''`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_rattachement_valideur ON hub_entretiens.rattachements(valideur_id)`);
      // Compte Active Directory de l'agent (null = agent inconnu de l'AD) et date de la dernière tentative de rapprochement automatique
      await client.query(`ALTER TABLE hub_entretiens.rattachements ADD COLUMN IF NOT EXISTS agent_username TEXT`);
      await client.query(`ALTER TABLE hub_entretiens.rattachements ADD COLUMN IF NOT EXISTS ad_checked_at TIMESTAMPTZ`);
      // Cascade : un valideur désigne des sous-valideurs parmi SES agents (niveau 'sous'). `parent_valideur_id` = qui l'a désigné
      // (NULL = désigné par un administrateur), `rattachement_id` = la ligne de la liste du parent qui le concerne.
      await client.query(`ALTER TABLE hub_entretiens.valideurs ADD COLUMN IF NOT EXISTS parent_valideur_id INTEGER REFERENCES hub_entretiens.valideurs(id)`);
      await client.query(`ALTER TABLE hub_entretiens.valideurs ADD COLUMN IF NOT EXISTS rattachement_id INTEGER`);
      // Libellés des directions couvertes (directeur / DGA / DG) : un directeur voit tous les EP de sa direction, en lecture seule.
      await client.query(`ALTER TABLE hub_entretiens.valideurs ADD COLUMN IF NOT EXISTS perimetre_libelles JSONB NOT NULL DEFAULT '[]'::jsonb`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS agent_matricule TEXT DEFAULT ''`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS agent_grade TEXT DEFAULT ''`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS rattachement_id INTEGER`);
      await client.query(`ALTER TABLE hub_entretiens.entretiens ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'hub'`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_ep_entretiens_rattachement ON hub_entretiens.entretiens(rattachement_id)`);
      // Un seul EP actif par agent et par campagne, y compris les agents sans e-mail (identifiés par leur rattachement).
      try {
        await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_ep_entretiens_campaign_rattachement
          ON hub_entretiens.entretiens(campaign_id, rattachement_id)
          WHERE rattachement_id IS NOT NULL AND deleted_at IS NULL`);
      } catch (e) { console.warn('[PG DB] index unique rattachement entretiens:', e.message); }

      // Campagne par défaut : l'année en cours, pour que le module soit
      // utilisable immédiatement après le premier démarrage.
      await client.query(`
        INSERT INTO hub_entretiens.campaigns (annee, libelle, statut, date_ouverture, date_cloture, date_limite_ep)
        SELECT EXTRACT(YEAR FROM CURRENT_DATE)::int,
               'Campagne ' || EXTRACT(YEAR FROM CURRENT_DATE)::int,
               'ouverte',
               to_char(CURRENT_DATE, 'YYYY-MM-DD'),
               EXTRACT(YEAR FROM CURRENT_DATE)::int || '-12-31',
               EXTRACT(YEAR FROM CURRENT_DATE)::int || '-12-31'
        WHERE NOT EXISTS (SELECT 1 FROM hub_entretiens.campaigns)
      `);
    } catch (e) { console.error('[PG DB] hub_entretiens:', e.message); }

    // ─── hub.pdf_edit_projects — fichiers de travail de l'éditeur PDF ────────
    // Conserve le PDF d'origine + le plan des masques/annotations (éditable et
    // re-modifiable), distinct du PDF « aplati » généré à la demande.
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub.pdf_edit_projects (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL,
          title TEXT DEFAULT '',
          source_ref TEXT NOT NULL,
          page_count INTEGER DEFAULT 0,
          plan JSONB DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_pdf_edit_projects_user ON hub.pdf_edit_projects(username)`);
    } catch (e) { console.error('[PG DB] hub.pdf_edit_projects:', e.message); }

    // ============================================
    // RÉUNIONS DE SERVICE / DE DIRECTION
    // Templates (modèles réutilisables) + occurrences (réunions concrètes) +
    // rubriques, items (contenu riche), participants, pièces jointes.
    // ============================================
    try {
      await client.query('CREATE SCHEMA IF NOT EXISTS reunions_service;');
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.game_wins (
          id SERIAL PRIMARY KEY,
          game TEXT NOT NULL,
          meeting_id INTEGER,
          username TEXT NOT NULL,
          name TEXT,
          score INTEGER NOT NULL DEFAULT 0,
          players_count INTEGER NOT NULL DEFAULT 0,
          won_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.templates (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          created_by TEXT,
          created_by_name TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          is_active BOOLEAN DEFAULT TRUE
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.template_sections (
          id SERIAL PRIMARY KEY,
          template_id INTEGER NOT NULL REFERENCES reunions_service.templates(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          duration_minutes INTEGER DEFAULT 0,
          position INTEGER DEFAULT 0,
          is_meta BOOLEAN DEFAULT FALSE
        );
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_template_sections_tpl ON reunions_service.template_sections(template_id)`);
      try { await client.query(`ALTER TABLE reunions_service.template_sections ADD COLUMN IF NOT EXISTS is_pause BOOLEAN DEFAULT FALSE`); } catch (e) {}
      // KPI associés à la rubrique du modèle (catalogue du tableau de bord).
      try { await client.query(`ALTER TABLE reunions_service.template_sections ADD COLUMN IF NOT EXISTS kpis_config JSONB DEFAULT '[]'::jsonb`); } catch (e) {}
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.template_participants (
          id SERIAL PRIMARY KEY,
          template_id INTEGER NOT NULL REFERENCES reunions_service.templates(id) ON DELETE CASCADE,
          email TEXT,
          username TEXT,
          name TEXT
        );
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_template_participants_tpl ON reunions_service.template_participants(template_id)`);
      // « présent possible » ou « pour information » (accès à la réunion dans les deux cas).
      try { await client.query(`ALTER TABLE reunions_service.template_participants ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'present'`); } catch (e) {}
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.meetings (
          id SERIAL PRIMARY KEY,
          template_id INTEGER REFERENCES reunions_service.templates(id) ON DELETE SET NULL,
          template_name TEXT,
          title TEXT NOT NULL,
          meeting_date TIMESTAMP,
          status TEXT NOT NULL DEFAULT 'planned',
          started_at TIMESTAMPTZ,
          ended_at TIMESTAMPTZ,
          time_master_username TEXT,
          time_master_name TEXT,
          current_section_id INTEGER,
          current_section_started_at TIMESTAMPTZ,
          -- Lien vers le compte rendu / transcript (Transcript Manager) et vers
          -- la réunion Teams d'origine (import automatique du transcript + CR IA).
          transcript_meeting_id INTEGER,
          teams_meeting_id TEXT,
          teams_transcript_id TEXT,
          teams_subject TEXT,
          teams_start TIMESTAMP,
          meeting_mode TEXT DEFAULT 'presentiel',
          zoom REAL DEFAULT 1,
          created_by TEXT,
          created_by_name TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_meetings_date ON reunions_service.meetings(meeting_date DESC)`);
      // Heure de départ de la rubrique courante — sert au bandeau de gestion du
      // temps (vert ≤80 %, orange ≤100 %, rouge au-delà).
      try { await client.query(`ALTER TABLE reunions_service.meetings ADD COLUMN IF NOT EXISTS current_section_started_at TIMESTAMPTZ`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.meetings ADD COLUMN IF NOT EXISTS transcript_meeting_id INTEGER`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.meetings ADD COLUMN IF NOT EXISTS teams_meeting_id TEXT`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.meetings ADD COLUMN IF NOT EXISTS teams_transcript_id TEXT`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.meetings ADD COLUMN IF NOT EXISTS teams_subject TEXT`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.meetings ADD COLUMN IF NOT EXISTS teams_start TIMESTAMP`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.meetings ADD COLUMN IF NOT EXISTS meeting_mode TEXT DEFAULT 'presentiel'`); } catch (e) {}
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.meeting_sections (
          id SERIAL PRIMARY KEY,
          meeting_id INTEGER NOT NULL REFERENCES reunions_service.meetings(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          duration_minutes INTEGER DEFAULT 0,
          position INTEGER DEFAULT 0,
          is_meta BOOLEAN DEFAULT FALSE,
          completed BOOLEAN DEFAULT FALSE
        );
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_meeting_sections_meeting ON reunions_service.meeting_sections(meeting_id)`);
      try { await client.query(`ALTER TABLE reunions_service.meeting_sections ADD COLUMN IF NOT EXISTS is_pause BOOLEAN DEFAULT FALSE`); } catch (e) {}
      // KPI de la rubrique : configuration recopiée du modèle, puis instantanés
      // calculés au lancement et figés dans le compte rendu.
      try { await client.query(`ALTER TABLE reunions_service.meeting_sections ADD COLUMN IF NOT EXISTS kpis_config JSONB DEFAULT '[]'::jsonb`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.meeting_sections ADD COLUMN IF NOT EXISTS kpi_snapshots JSONB`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.meeting_sections ADD COLUMN IF NOT EXISTS kpi_computed_at TIMESTAMPTZ`); } catch (e) {}
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.meeting_participants (
          id SERIAL PRIMARY KEY,
          meeting_id INTEGER NOT NULL REFERENCES reunions_service.meetings(id) ON DELETE CASCADE,
          email TEXT,
          username TEXT,
          name TEXT,
          present BOOLEAN DEFAULT TRUE,
          excused BOOLEAN DEFAULT FALSE
        );
      `);
      try { await client.query(`ALTER TABLE reunions_service.meeting_participants ADD COLUMN IF NOT EXISTS excused BOOLEAN DEFAULT FALSE`); } catch (e) {}
      // « présent possible » (suivi de présence) ou « pour information » (accès seul).
      try { await client.query(`ALTER TABLE reunions_service.meeting_participants ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'present'`); } catch (e) {}
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_meeting_participants_meeting ON reunions_service.meeting_participants(meeting_id)`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.items (
          id SERIAL PRIMARY KEY,
          meeting_id INTEGER NOT NULL REFERENCES reunions_service.meetings(id) ON DELETE CASCADE,
          section_id INTEGER NOT NULL REFERENCES reunions_service.meeting_sections(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          content_html TEXT,
          position INTEGER DEFAULT 0,
          created_by TEXT,
          created_by_name TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_items_section ON reunions_service.items(section_id)`);
      try { await client.query(`ALTER TABLE reunions_service.items ADD COLUMN IF NOT EXISTS is_pause BOOLEAN DEFAULT FALSE`); } catch (e) {}
      // Item « important » : remonté en tête de sa rubrique et mis en évidence.
      try { await client.query(`ALTER TABLE reunions_service.items ADD COLUMN IF NOT EXISTS is_important BOOLEAN DEFAULT FALSE`); } catch (e) {}
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_items_meeting ON reunions_service.items(meeting_id)`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.attachments (
          id SERIAL PRIMARY KEY,
          meeting_id INTEGER NOT NULL REFERENCES reunions_service.meetings(id) ON DELETE CASCADE,
          item_id INTEGER REFERENCES reunions_service.items(id) ON DELETE CASCADE,
          filename TEXT,
          original_name TEXT,
          mimetype TEXT,
          size INTEGER,
          uploaded_by TEXT,
          uploaded_by_name TEXT,
          file_path TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_attachments_meeting ON reunions_service.attachments(meeting_id)`);
      // Sondages « à la volée » lancés depuis une occurrence.
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.polls (
          id SERIAL PRIMARY KEY,
          meeting_id INTEGER NOT NULL REFERENCES reunions_service.meetings(id) ON DELETE CASCADE,
          question TEXT NOT NULL,
          type TEXT NOT NULL DEFAULT 'single',
          options JSONB DEFAULT '[]'::jsonb,
          explanation TEXT,
          image TEXT,
          status TEXT NOT NULL DEFAULT 'open',
          created_by TEXT,
          created_by_name TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          closed_at TIMESTAMPTZ
        );
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_polls_meeting ON reunions_service.polls(meeting_id)`);
      try { await client.query(`ALTER TABLE reunions_service.polls ADD COLUMN IF NOT EXISTS anonymous BOOLEAN DEFAULT FALSE`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.polls ADD COLUMN IF NOT EXISTS visibility TEXT DEFAULT 'nominatif'`); } catch (e) {}
      try { await client.query(`UPDATE reunions_service.polls SET visibility = CASE WHEN anonymous THEN 'semi_anonyme' ELSE 'nominatif' END WHERE visibility IS NULL OR visibility = ''`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.polls ADD COLUMN IF NOT EXISTS interact_quiz_id TEXT`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.polls ADD COLUMN IF NOT EXISTS interact_session_id TEXT`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.polls ADD COLUMN IF NOT EXISTS interact_code TEXT`); } catch (e) {}
      // 📚 Format d'origine lu dans le catalogue Interact'Ivry (aucune copie
      // d'animation : on conserve seulement le libellé pour l'affichage).
      try { await client.query(`ALTER TABLE reunions_service.polls ADD COLUMN IF NOT EXISTS interact_type TEXT`); } catch (e) {}
      try { await client.query(`ALTER TABLE reunions_service.polls ADD COLUMN IF NOT EXISTS interact_label TEXT`); } catch (e) {}
      await client.query(`
        CREATE TABLE IF NOT EXISTS reunions_service.poll_answers (
          id SERIAL PRIMARY KEY,
          poll_id INTEGER NOT NULL REFERENCES reunions_service.polls(id) ON DELETE CASCADE,
          participant_key TEXT NOT NULL,
          participant_username TEXT,
          participant_email TEXT,
          participant_name TEXT,
          answer JSONB,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_rs_poll_answers ON reunions_service.poll_answers(poll_id, participant_key)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_rs_poll_answers_poll ON reunions_service.poll_answers(poll_id)`);

      // ── Patch one-shot : ENS dans la rubrique « ADMINISTRATIF » des modèles ──
      // Les engagements non soldés (SEDIT) sont attendus en administratif. On
      // FUSIONNE avec les KPI déjà présents (sans les écraser) et une seule fois.
      await client.query(`CREATE TABLE IF NOT EXISTS reunions_service.settings (key TEXT PRIMARY KEY, value TEXT)`);
      const ensFlag = await client.query(`SELECT 1 FROM reunions_service.settings WHERE key = 'ens_default_admin_v2'`);
      if (ensFlag.rowCount === 0) {
        const ensKpis = [
          { id: 'kpi_ens_count', key: 'budget.ens_count', name: 'ENS — engagements non soldés', period: null, from: null, to: null, compare: 'none', display: 'number', filters: {} },
          { id: 'kpi_ens_list', key: 'budget.ens_list', name: 'ENS — détail', period: null, from: null, to: null, compare: 'none', display: 'list', filters: {} },
          { id: 'kpi_ens_section', key: 'budget.ens_par_section', name: 'ENS par section', period: null, from: null, to: null, compare: 'none', display: 'list', filters: {} },
        ];
        const sections = await client.query(
          `SELECT id, kpis_config FROM reunions_service.template_sections
           WHERE is_meta = FALSE AND COALESCE(is_pause, FALSE) = FALSE
             AND UPPER(title) LIKE '%ADMINISTRATIF%'`
        );
        for (const s of sections.rows) {
          const list = Array.isArray(s.kpis_config) ? s.kpis_config : [];
          const keys = new Set(list.map(k => k && k.key).filter(Boolean));
          const toAdd = ensKpis.filter(k => !keys.has(k.key));
          if (!toAdd.length) continue;
          await client.query(
            `UPDATE reunions_service.template_sections SET kpis_config = $1::jsonb WHERE id = $2`,
            [JSON.stringify([...list, ...toAdd]), s.id]
          );
        }
        await client.query(`INSERT INTO reunions_service.settings (key, value) VALUES ('ens_default_admin_v2', '1') ON CONFLICT (key) DO NOTHING`);
      }
    } catch (e) {
      console.error('[PG DB] reunions_service schema:', e.message);
    }

    // Supervision CCD (module ccd) : enregistrement de la supervision du centre de contacts Alcatel
    try {
      await require('../modules/ccd/schema').setupCcdSchema(client);
    } catch (e) {
      console.error('[PG DB] hub_ccd schema:', e.message);
    }

    // Plan de sécurisation (module securisation) : tables et chargement initial
    try {
      await require('../modules/securisation/schema').setupSecurisationSchema(client);
    } catch (e) {
      console.error('[PG DB] hub_securisation schema:', e.message);
    }

    // Réaligne les séquences des tables migrées depuis SQLite avec des id explicites
    // (scripts/migrate-non-config-sqlite.js) : l'insertion d'id explicites ne fait pas
    // avancer la séquence, si bien que les INSERT suivants réutilisent des id déjà
    // pris → « duplicate key value violates unique constraint ..._pkey ». Idempotent.
    const migratedSeqTables = [
      'hub.access_requests', 'hub.contacts', 'hub.todos', 'hub.import_logs',
      'hub.attachments', 'finance.budgets', 'finance.m57_plan',
    ];
    for (const t of migratedSeqTables) {
      try {
        await client.query(
          `SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 1) FROM ${t}), 1), true)`
        );
      } catch (e) { /* table absente : ignorer */ }
    }

    console.log('[PG DB] Schema and tables initialized successfully');
    return true;
  } catch (error) {
    console.error('[PG DB] Initialization error:', error.message);
    return false;
  } finally {
    if (client) client.release();
  }
}

/**
 * Initialisation du schéma PostgreSQL — rejouée seulement quand elle peut avoir un effet.
 *
 * Les ~1 400 instructions de setupPgDbFull sont idempotentes mais coûtent plus d'une minute à chaque démarrage, même quand rien n'a changé.
 * On mémorise donc une empreinte (contenu de ce fichier + options d'environnement) dans public.app_schema_state : si elle est identique à celle
 * du dernier démarrage réussi (et vieille de moins de 7 jours), l'initialisation est sautée. Toute modification de ce fichier, l'option
 * FORCE_SCHEMA_SYNC=1 ou une empreinte trop ancienne rejoue l'initialisation complète.
 */
/** Installe (ou complète) le journal SQL ciblé et purge au-delà de 6 mois. */
async function setupSqlJournal() {
  try {
    await pool.query(require('fs').readFileSync(require('path').join(__dirname, 'sql_journal.sql'), 'utf8'));
  } catch (e) { console.warn('[PG DB] journal SQL :', e.message); }
}

async function setupPgDb() {
  // À chaque démarrage, même quand le schéma est inchangé.
  await setupSqlJournal();
  const t0 = Date.now();
  let fingerprint = '';
  try {
    const fs = require('fs');
    fingerprint = require('crypto').createHash('sha1')
      .update(fs.readFileSync(__filename))
      .update('|' + String(process.env.GLPI_TICKETS_MIGRATION || '0'))
      .digest('hex');
  } catch (e) { /* empreinte impossible : initialisation complète */ }
  const force = ['1', 'true', 'yes'].includes(String(process.env.FORCE_SCHEMA_SYNC || '').toLowerCase());
  if (fingerprint && !force) {
    try {
      await pool.query("CREATE TABLE IF NOT EXISTS public.app_schema_state (key TEXT PRIMARY KEY, value TEXT, updated_at TIMESTAMPTZ DEFAULT NOW())");
      const r = await pool.query("SELECT value, updated_at FROM public.app_schema_state WHERE key = 'pg_setup_fingerprint'");
      const row = r.rows[0];
      if (row && row.value === fingerprint && Date.now() - new Date(row.updated_at).getTime() < 7 * 24 * 3600 * 1000) {
        console.log(`[PG DB] Schéma inchangé (empreinte ${fingerprint.slice(0, 8)}) : initialisation sautée en ${Date.now() - t0} ms`);
        return true;
      }
    } catch (e) { console.warn('[PG DB] lecture de l’empreinte impossible, initialisation complète :', e.message); }
  }
  const ok = await setupPgDbFull();
  if (ok && fingerprint) {
    try {
      await pool.query(
        `INSERT INTO public.app_schema_state (key, value, updated_at) VALUES ('pg_setup_fingerprint', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [fingerprint]);
    } catch (e) { console.warn('[PG DB] empreinte non enregistrée :', e.message); }
  }
  console.log(`[PG DB] Initialisation complète en ${Date.now() - t0} ms`);
  return ok;
}

module.exports = {
  pool,
  pgDb,
  setupPgDb,
  applyDataqueryGrants
};
