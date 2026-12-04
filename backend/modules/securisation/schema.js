/** Tables du module « Plan de sécurisation » et chargement initial (une seule fois). Appelé par setupPgDb(). */
const fs = require('fs');
const path = require('path');

/** Chantiers initiaux, lus dans le fichier local non versionné seed.local.js s'il existe. */
function loadChantiers() {
    const file = path.join(__dirname, 'seed.local.js');
    return fs.existsSync(file) ? require(file).CHANTIERS : [];
}

async function setupSecurisationSchema(client) {
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_securisation');
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_securisation.chantiers (
            id SERIAL PRIMARY KEY,
            code TEXT UNIQUE,
            ordre INTEGER NOT NULL DEFAULT 0,
            titre TEXT NOT NULL,
            description TEXT,
            statut TEXT NOT NULL DEFAULT 'a_lancer',
            priorite TEXT NOT NULL DEFAULT 'moyenne',
            avancement INTEGER NOT NULL DEFAULT 0 CHECK (avancement BETWEEN 0 AND 100),
            responsable TEXT,
            date_debut DATE,
            date_echeance DATE,
            prochaine_etape TEXT,
            date_prochain_jalon DATE,
            blocages TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            updated_by TEXT
        )`);
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_securisation.chantier_objectifs (
            chantier_id INTEGER NOT NULL REFERENCES hub_securisation.chantiers(id) ON DELETE CASCADE,
            objectif INTEGER NOT NULL CHECK (objectif BETWEEN 1 AND 20),
            niveau TEXT NOT NULL DEFAULT 'principal',
            justification TEXT,
            PRIMARY KEY (chantier_id, objectif)
        )`);
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_securisation.suivis (
            id SERIAL PRIMARY KEY,
            chantier_id INTEGER NOT NULL REFERENCES hub_securisation.chantiers(id) ON DELETE CASCADE,
            texte TEXT NOT NULL,
            statut TEXT,
            avancement INTEGER,
            auteur TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )`);
    await client.query('CREATE TABLE IF NOT EXISTS hub_securisation.settings (key TEXT PRIMARY KEY, value TEXT)');

    await client.query('ALTER TABLE hub_securisation.chantiers ADD COLUMN IF NOT EXISTS lead_entite TEXT');
    await client.query("ALTER TABLE hub_securisation.chantiers ADD COLUMN IF NOT EXISTS entites TEXT[] NOT NULL DEFAULT '{}'");
    await client.query('CREATE TABLE IF NOT EXISTS hub_securisation.agents_entites (username TEXT PRIMARY KEY, entite TEXT NOT NULL)');

    await client.query("ALTER TABLE hub_securisation.chantiers ADD COLUMN IF NOT EXISTS roles JSONB NOT NULL DEFAULT '{}'::jsonb");
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_securisation.indicateurs (
            id SERIAL PRIMARY KEY,
            chantier_id INTEGER NOT NULL REFERENCES hub_securisation.chantiers(id) ON DELETE CASCADE,
            ordre INTEGER NOT NULL DEFAULT 0,
            libelle TEXT NOT NULL,
            cible TEXT,
            frequence TEXT,
            methode TEXT,
            valeur TEXT,
            date_mesure DATE
        )`);

    // Chargement initial : le drapeau évite de recréer un chantier supprimé par la suite.
    const done = await client.query("SELECT 1 FROM hub_securisation.settings WHERE key = 'seed_2026'");
    if (done.rowCount) return;
    const chantiers = loadChantiers();
    if (!chantiers.length) return;
    await client.query('BEGIN');
    try {
        for (const [i, c] of chantiers.entries()) {
            const r = await client.query(
                `INSERT INTO hub_securisation.chantiers (code, ordre, titre, description, statut, priorite, avancement, prochaine_etape, date_prochain_jalon, date_echeance)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (code) DO NOTHING RETURNING id`,
                [c.code, i + 1, c.titre, c.description, c.statut, c.priorite, c.avancement, c.prochaine || null, c.jalon || null, c.echeance || null]);
            if (!r.rowCount) continue;
            const id = r.rows[0].id;
            for (const [objectif, niveau, justification] of c.liens) {
                await client.query('INSERT INTO hub_securisation.chantier_objectifs (chantier_id, objectif, niveau, justification) VALUES ($1,$2,$3,$4)', [id, objectif, niveau, justification]);
            }
            if (c.point) {
                await client.query('INSERT INTO hub_securisation.suivis (chantier_id, texte, statut, avancement, auteur) VALUES ($1,$2,$3,$4,$5)',
                    [id, c.point, c.statut, c.avancement, c.source || 'Chargement initial']);
            }
        }
        await client.query("INSERT INTO hub_securisation.settings (key, value) VALUES ('seed_2026', '1')");
        await client.query('COMMIT');
    } catch (e) {
        await client.query('ROLLBACK');
        throw e;
    }
}

module.exports = { setupSecurisationSchema };
