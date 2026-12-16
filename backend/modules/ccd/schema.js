/**
 * Schéma hub_ccd : enregistrement de tout ce que la supervision du CCD (centre de contacts Alcatel) observe,
 * pour les statistiques. Appelé par setupPgDb().
 *
 * Les horodatages « ts » viennent de l'horloge du PABX (environ 1 min 40 de retard sur l'heure réelle le 16/12/2026) ;
 * « recu_le » est l'heure du serveur DSIHUB à la réception. Les doublons (journal du jour renvoyé à chaque
 * ouverture de session, redémarrages) sont écartés par les clés uniques.
 */
async function setupCcdSchema(client) {
    await client.query('CREATE SCHEMA IF NOT EXISTS hub_ccd');

    // Paramétrage (hôtes du PABX, port, nom de poste, collecte active)
    await client.query('CREATE TABLE IF NOT EXISTS hub_ccd.settings (key TEXT PRIMARY KEY, value TEXT)');
    await client.query(`INSERT INTO hub_ccd.settings (key, value) VALUES
        ('hosts', '10.203.100.203,10.203.203.203'), ('port', '2538'), ('station', 'PO25201'), ('actif', '1')
        ON CONFLICT (key) DO NOTHING`);

    // Référentiel PABX : agents, groupes de traitement (centres de contact), pilotes, files, SVI…
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_ccd.objets (
            id INTEGER PRIMARY KEY,               -- identifiant dans le PABX
            type TEXT NOT NULL,                   -- agent, groupe, pilote, file, svi, superviseur, poste…
            nom TEXT,
            poste TEXT,                           -- agent : numéro de poste
            groupe_defaut INTEGER,                -- agent : groupe par défaut
            membres INTEGER[],                    -- groupe : agents membres
            vu_le TIMESTAMPTZ DEFAULT NOW(),
            maj_le TIMESTAMPTZ DEFAULT NOW()
        )`);

    // Journal du PABX : états des agents (connexion, libre, retrait, logoff), des pilotes (ouvert, fermé, bloqué)
    // et des groupes (agents disponibles ou non)
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_ccd.evenements (
            id BIGSERIAL PRIMARY KEY,
            ts TIMESTAMPTZ NOT NULL,
            objet_id INTEGER NOT NULL,
            type TEXT,
            code INTEGER NOT NULL,
            etat TEXT,
            groupe_id INTEGER,
            recu_le TIMESTAMPTZ DEFAULT NOW(),
            UNIQUE (ts, objet_id, code)
        )`);
    await client.query('CREATE INDEX IF NOT EXISTS ccd_evenements_objet_ts ON hub_ccd.evenements (objet_id, ts)');

    // Phases d'appel des agents (temps réel) : sonnerie, communication, postappel, libre, logoff
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_ccd.agent_phases (
            id BIGSERIAL PRIMARY KEY,
            ts TIMESTAMPTZ NOT NULL,
            agent_id INTEGER NOT NULL,
            phase TEXT NOT NULL,
            call_id BIGINT,
            code INTEGER,
            recu_le TIMESTAMPTZ DEFAULT NOW(),
            UNIQUE (agent_id, ts, phase)
        )`);
    await client.query('CREATE INDEX IF NOT EXISTS ccd_agent_phases_agent_ts ON hub_ccd.agent_phases (agent_id, ts)');
    await client.query('CREATE INDEX IF NOT EXISTS ccd_agent_phases_call ON hub_ccd.agent_phases (call_id)');

    // Appels terminés : parcours (pilote → file → groupe → agent), issue et attente avant abandon
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_ccd.appels (
            jour DATE NOT NULL,                   -- jour de fin d'appel (les n° d'appel du PABX se recyclent)
            call_id BIGINT NOT NULL,
            ts_fin TIMESTAMPTZ NOT NULL,
            parcours INTEGER[] NOT NULL,
            noms TEXT[],
            pilote_id INTEGER,
            file_id INTEGER,
            groupe_id INTEGER,
            agent_id INTEGER,
            motif TEXT NOT NULL,                  -- distribue, perdu_file, ferme, bloque, dissuasion, non_distribue, inconnu
            hors_ouverture BOOLEAN NOT NULL DEFAULT FALSE,
            statut INTEGER,
            appelant TEXT,                        -- non transmis par le PABX pour les appels entrants
            attente_s INTEGER,                    -- appels perdus en file : attente avant de raccrocher (mesurée en direct)
            attente_approx BOOLEAN,               -- plusieurs appels attendaient : durée du plus ancien
            recu_le TIMESTAMPTZ DEFAULT NOW(),
            PRIMARY KEY (jour, call_id)
        )`);
    await client.query('CREATE INDEX IF NOT EXISTS ccd_appels_ts ON hub_ccd.appels (ts_fin)');
    await client.query('CREATE INDEX IF NOT EXISTS ccd_appels_pilote ON hub_ccd.appels (pilote_id, ts_fin)');

    // Files d'attente : chaque changement du nombre d'appels en attente
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_ccd.files_mesures (
            id BIGSERIAL PRIMARY KEY,
            ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            file_id INTEGER NOT NULL,
            nb_attente INTEGER NOT NULL,
            attente_max_s INTEGER
        )`);
    await client.query('CREATE INDEX IF NOT EXISTS ccd_files_mesures_file_ts ON hub_ccd.files_mesures (file_id, ts)');

    // Compteurs des pilotes : chaque changement (appels présents / en débordement, en guide, servis, arrivés)
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_ccd.pilote_compteurs (
            id BIGSERIAL PRIMARY KEY,
            ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            pilote_id INTEGER NOT NULL,
            presents INTEGER, guide INTEGER, f2 INTEGER, f3 INTEGER, servis INTEGER, arrives_minute INTEGER
        )`);
    await client.query('CREATE INDEX IF NOT EXISTS ccd_pilote_compteurs_pilote_ts ON hub_ccd.pilote_compteurs (pilote_id, ts)');

    // Connexions au PABX (trous de collecte = périodes sans données)
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_ccd.connexions (
            id BIGSERIAL PRIMARY KEY,
            ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            statut TEXT NOT NULL,
            hote TEXT,
            erreur TEXT,
            instance TEXT
        )`);

    // État courant (affichage temps réel de la tuile, quelle que soit l'instance qui le sert)
    await client.query(`
        CREATE TABLE IF NOT EXISTS hub_ccd.etat_courant (
            id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
            data JSONB NOT NULL,
            instance TEXT,
            maj_le TIMESTAMPTZ DEFAULT NOW()
        )`);
}

module.exports = { setupCcdSchema };
