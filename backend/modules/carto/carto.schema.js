/**
 * Schéma PostgreSQL « carto » — créé à la première requête du module (idempotent),
 * indépendamment de l'empreinte de setupPgDb : le module reste autonome.
 *
 * Modèle volontairement générique (objets + liens) : tout objet de la
 * cartographie (application, serveur, site…) est une ligne de carto.objects
 * dont les propriétés sont dans attrs (JSONB) et décrites par carto.types.js.
 */
const { pool } = require('../../shared/database');

const SQL = `
  CREATE SCHEMA IF NOT EXISTS carto;

  CREATE TABLE IF NOT EXISTS carto.objects (
    id             SERIAL PRIMARY KEY,
    type           TEXT NOT NULL,
    name           TEXT NOT NULL,
    attrs          JSONB NOT NULL DEFAULT '{}'::jsonb,
    archived       BOOLEAN NOT NULL DEFAULT FALSE,
    magapp_app_id  INTEGER,
    mercator_table TEXT,
    mercator_id    INTEGER,
    mercator_raw   JSONB,                       -- ligne Mercator d'origine, intégrale (traçabilité)
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     TEXT,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by     TEXT,
    local_edit     BOOLEAN NOT NULL DEFAULT FALSE, -- modifié dans le Hub depuis l'import : un réimport ne l'écrase pas
    UNIQUE (mercator_table, mercator_id)
  );
  CREATE INDEX IF NOT EXISTS carto_objects_type_idx ON carto.objects (type, archived);
  CREATE INDEX IF NOT EXISTS carto_objects_magapp_idx ON carto.objects (magapp_app_id);

  CREATE TABLE IF NOT EXISTS carto.links (
    id             SERIAL PRIMARY KEY,
    kind           TEXT NOT NULL,
    source_id      INTEGER NOT NULL REFERENCES carto.objects(id) ON DELETE CASCADE,
    target_id      INTEGER NOT NULL REFERENCES carto.objects(id) ON DELETE CASCADE,
    attrs          JSONB NOT NULL DEFAULT '{}'::jsonb,
    mercator_ref   TEXT UNIQUE,                 -- ex. "application_database:3:5" ou "application_flows:12"
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     TEXT,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by     TEXT
  );
  CREATE INDEX IF NOT EXISTS carto_links_source_idx ON carto.links (source_id, kind);
  CREATE INDEX IF NOT EXISTS carto_links_target_idx ON carto.links (target_id, kind);

  CREATE TABLE IF NOT EXISTS carto.documents (
    id           SERIAL PRIMARY KEY,
    object_id    INTEGER REFERENCES carto.objects(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    category     TEXT NOT NULL DEFAULT 'schema',  -- schema | architecture | dat | exploitation | contrat | autre
    view         TEXT,                             -- vue cartographique représentée : applicative | technique | flux | physique | metier
    description  TEXT,
    file_path    TEXT,                             -- storage/carto/<id>/<fichier>
    filename     TEXT,
    mimetype     TEXT,
    size         BIGINT,
    url          TEXT,                             -- lien SharePoint / externe
    doc_date     DATE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by   TEXT
  );
  CREATE INDEX IF NOT EXISTS carto_documents_object_idx ON carto.documents (object_id);

  CREATE TABLE IF NOT EXISTS carto.journal (
    id          SERIAL PRIMARY KEY,
    object_id   INTEGER REFERENCES carto.objects(id) ON DELETE CASCADE,
    link_id     INTEGER,
    action      TEXT NOT NULL,                    -- create | update | archive | restore | link | unlink | note | import | document
    message     TEXT,
    diff        JSONB,
    username    TEXT,
    at          TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS carto_journal_object_idx ON carto.journal (object_id, at DESC);
  CREATE INDEX IF NOT EXISTS carto_journal_at_idx ON carto.journal (at DESC);

  -- Schémas « par secteur d'activité » : diapositive PowerPoint reproduite à l'identique,
  -- dont les boîtes sont reliées aux objets de la carto.
  CREATE TABLE IF NOT EXISTS carto.schemas (
    id           SERIAL PRIMARY KEY,
    domain       TEXT NOT NULL UNIQUE,
    title        TEXT NOT NULL,
    sort         INTEGER NOT NULL DEFAULT 0,
    slide        JSONB NOT NULL,                  -- { width, height, elements[] } en points
    analysis     JSONB NOT NULL,                  -- { nodes[], flows[] } déduits de la diapositive
    mapping      JSONB NOT NULL DEFAULT '{}'::jsonb, -- { elementId: { object_id, manual } }
    overrides    JSONB NOT NULL DEFAULT '{}'::jsonb, -- { elementId: { category } }
    document_id  INTEGER REFERENCES carto.documents(id) ON DELETE SET NULL,
    source_file  TEXT,
    imported_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    imported_by  TEXT,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by   TEXT
  );

  -- Positions des nœuds dans les vues graphiques (partagées : la carte est la même pour tous)
  CREATE TABLE IF NOT EXISTS carto.accounts (
    id          SERIAL PRIMARY KEY,
    object_id   INTEGER NOT NULL REFERENCES carto.objects(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL DEFAULT 'Administrateur',  -- Administrateur, Service, API, Base de données, Test, Autre
    login       TEXT NOT NULL,
    secret      TEXT,                                    -- chiffré (AES-256-GCM, shared/secretbox, usage « carto-comptes »)
    url         TEXT,
    notes       TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by  TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  TEXT
  );
  CREATE INDEX IF NOT EXISTS carto_accounts_object ON carto.accounts(object_id);

  CREATE TABLE IF NOT EXISTS carto.contract_links (
    object_id   INTEGER NOT NULL REFERENCES carto.objects(id) ON DELETE CASCADE,
    contrat_id  INTEGER NOT NULL,                   -- hub_contrats.contrats(id)
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by  TEXT,
    PRIMARY KEY (object_id, contrat_id)
  );

  -- Rattachement manuel d'un serveur à un hôte Studio IRS (le rattachement par nom n'est pas stocké).
  -- host_id NULL = serveur sans agent Studio IRS (ESXi, appliance…).
  CREATE TABLE IF NOT EXISTS carto.irs_links (
    object_id   INTEGER PRIMARY KEY REFERENCES carto.objects(id) ON DELETE CASCADE,
    host_id     TEXT,
    hostname    TEXT,
    linked_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    linked_by   TEXT
  );

  CREATE TABLE IF NOT EXISTS carto.layouts (
    key         TEXT PRIMARY KEY,                -- ex. « flux », « flux:bloc:12 »
    positions   JSONB NOT NULL DEFAULT '{}'::jsonb, -- { objectId: { x, y } }
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  TEXT
  );

  CREATE TABLE IF NOT EXISTS carto.imports (
    id          SERIAL PRIMARY KEY,
    source      TEXT NOT NULL,
    at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    username    TEXT,
    stats       JSONB
  );
`;

let ready = null;
function ensureSchema() {
    if (!ready) {
        ready = pool.query(SQL).catch((e) => { ready = null; throw e; });
    }
    return ready;
}

module.exports = { ensureSchema };
