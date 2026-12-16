const { pgDb } = require('../../shared/database');

/**
 * Rubrique « VibeCoding » du magasin d'applications : les applications développées par la DSI
 * (socle VibeCore et applications assistées par IA), chacune avec son logo (magapp_img/vibecoding-*.png)
 * et le lien vers son interface sur le serveur Docker.
 *
 * Idempotent : la rubrique est créée si elle n'existe pas, une tuile n'est ajoutée que si aucune
 * application n'a déjà ce lien. Ensuite, tout se gère depuis l'administration du magasin.
 * Attention : une tuile supprimée à la main est recréée au démarrage suivant ; pour qu'elle ne revienne
 * pas, retirer aussi son entrée de la liste ci-dessous.
 *
 * Case « Application vibecodée » (colonne magapp.apps.vibecode) : une application cochée apparaît AUSSI dans la
 * rubrique VibeCoding, en plus de sa rubrique de base ; cette rubrique n'est visible que de la DSI (magapp.controller).
 * À l'ajout de la colonne (une seule fois), les applications ci-dessous et EXTRAS sont cochées et réservées à la DSI ;
 * ensuite, la case se gère dans l'administration du magasin (elle n'est plus réimposée au démarrage).
 */
const DOCKER = 'http://10.103.130.106';
const CATEGORIE = 'VibeCoding';

// url : nom de domaine (vérifié) ou, à défaut, l'interface sur le serveur Docker. Ne pas utiliser planno.ivry.local (ancien Planno).
const APPS = [
    { cle: 'vibeconges', nom: 'VibeCongés', url: 'https://conges.ivry.local/', description: 'Demandes, validation et suivi des congés des agents.' },
    { cle: 'vibeplanning', nom: 'VibeATSL', url: `${DOCKER}:8131`, description: 'Planning des agents ATSL : semaines types, remplacements, annualisation et éléments de paie.' },
    { cle: 'vibeplanno', nom: 'VibePlanno', url: `${DOCKER}:8141`, description: 'Planning de présence des services (reprise de Planno).' },
    { cle: 'vibelocatif', vibecodeurs: 'Marc Chevalier, Nadir Chemame', nom: 'VibeLocatif', url: 'https://vibelocatif.ivry.local/', description: 'Gestion locative : logements, baux, loyers et états des lieux.' },
    { cle: 'vibedelib', nom: 'VibeDélib', url: 'https://vibedelib.ivry.local/', description: 'Préparation et suivi des délibérations et des séances.' },
    { cle: 'apm', nom: 'APM (API Ville)', url: 'https://apm.ivry.local/', description: "Console de l'API centrale de la Ville : clés, services et supervision." },
    { cle: 'dmarc', nom: 'DMARC Analyzer', url: 'https://dmarc.ivry.local/', description: 'Analyse des rapports DMARC des domaines de la Ville.' },
    { cle: 'mandat', nom: 'Suivi des engagements du mandat', url: 'https://mandat.ivry.local/', description: "État d'avancement des engagements du mandat." },
    { cle: 'statselise', nom: 'Stats Elise', url: 'https://stat-elise-dev.ivry.local/login', description: 'Statistiques du courrier et des parapheurs Elise.' },
    { cle: 'observatoire', nom: 'Observatoire', url: 'https://observatoire.ivry.local/', description: "Conception des indicateurs de l'observatoire municipal." },
    { cle: 'gru', nom: 'JULTO (GRU)', url: 'https://julto.ivry.local/login', description: 'Gestion des relations avec les usagers.' },
    { cle: 'gestioncrise', nom: 'Gestion de crise', url: 'https://crise.ivry94.fr/', description: "Plateforme de gestion de crise et de continuité d'activité." },
    { cle: 'agora', nom: 'Agora Stats', url: 'https://stats_agora.ivry.local/', description: "Statistiques de l'accueil et des démarches Agora." },
    { cle: 'analysemail', nom: 'Analyse mail', url: 'https://analyse-mail.ivry.local/', description: 'Analyse de sécurité des courriels suspects.' },
    { cle: 'odp', nom: 'ODP Manager', url: 'https://odp.ivry.local/', description: "Redevances d'occupation du domaine public." },
    { cle: 'ivrydb', nom: 'IvryDB', url: 'https://ivrydb.ivry.local/', description: 'Administration et exploration des bases de données.' },
    { cle: 'planformation', nom: 'Plan de formation', url: 'https://formation.ivry.local/', description: 'Recensement et traitement des besoins de formation.' },
    { cle: 'rhstudio', nom: 'RH Studio', url: 'https://studiorh.ivry.local/', description: 'Consultation des données des agents (RH).' },
    { cle: 'studioirs', vibecodeurs: 'Djamel Gaultier', nom: 'Studio IRS', url: 'https://studioirs.ivry.local/', description: 'Suivi des postes de travail et de leur utilisation.' },
    { cle: 'vibeconnect', nom: 'VibeConnect', url: 'https://vibeconnect.ivry.local/', description: 'Administration de la connexion aux postes par carte (VibeConnect).' },
    { cle: 'supext', nom: 'Supext', url: 'https://supext.fbc.fr/', description: "État du système d'information (supervision)." },
    { cle: 'fernandleger', nom: 'Galerie Fernand Léger', url: 'https://fernandleger.ivry94.fr/', description: 'Site de la galerie municipale Fernand Léger.' },
    { cle: 'oss111', vibecodeurs: 'François Presset, Marc Chevalier', nom: 'OSS-111', url: `${DOCKER}:3203`, description: 'Suivi des demandes des usagers (OSS-111).' },
    { cle: 'sub', nom: 'Subventions', url: `${DOCKER}:3260`, description: 'Gestion des subventions de la Ville.' },
    { cle: 'tbfinances', nom: 'Portail Finances', url: `${DOCKER}:5040`, description: 'Tableaux de bord et portail des finances.' },
    { cle: 'ivria', nom: 'IvrIA', url: 'https://10.103.130.106:9460', description: "Assistant d'intelligence artificielle de la Ville." },
    { cle: 'iambassadeurs', vibecodeurs: 'Marc Chevalier, Martin Masson', nom: 'IAmbassadeurs', url: 'https://iambassadeurs.ivry.local/', description: "Charte éthique de l'IA et réseau des ambassadeurs." },
    { cle: 'interactivry', vibecodeurs: 'Lucas Rigoulat', nom: "Interact'Ivry", url: 'https://interact.ivry94.fr/', description: 'Quiz interactifs pour les réunions et les animations.' },
    { cle: 'cindoc', nom: 'CINDOC Explorer', url: `${DOCKER}:8087`, description: 'Consultation des documents numérisés CINDOC.' },
    { cle: 'depfactures', nom: 'Éclairage public — factures', url: `${DOCKER}:8321`, description: "Suivi des factures d'énergie de l'éclairage public." },
    { cle: 'astechexplorer', nom: 'ASTECH Explorer', url: `${DOCKER}:8099`, description: 'Exploration des données du patrimoine et des interventions ASTECH.' },
    { cle: 'codir', vibecodeurs: 'Marc Chevalier', nom: 'CODIR', url: `${DOCKER}:4010`, description: "Comité de direction : réunions, ordres du jour, documents, astreintes et congés des directeurs." },
];

// Applications déjà au magasin dans une autre rubrique, à cocher « vibecodées » (par leur nom exact).
const EXTRAS = ['Magasin d\'Applications', 'VibeODP', 'Studio RH', 'DSI Hub'];

// Vibecodeur(s) d'une application : défaut pour toute application vibecodée de la liste ou d'EXTRAS, sauf exceptions.
const VIBECODEUR_DEFAUT = 'Marc Chevalier';
// Applications déjà au magasin ailleurs, à cocher « vibecodées » (sans changer leur visibilité) avec leurs vibecodeurs.
const AUTRES_VIBECODEES = [{ nom: 'Calendrier Cyber', vibecodeurs: 'Thibault Contamine, Vincent Fillaux' }];

const sansBarre = (u) => u.replace(/\/+$/, '');

// Applications renommées : la tuile déjà au magasin prend le nouveau nom ; son dépôt et sa description ne changent
// que s'ils sont encore ceux d'origine (une saisie faite dans l'administration n'est jamais écrasée).
const RENOMMAGES = [
    {
        ancien: 'VibePlanning', nouveau: 'VibeATSL',
        depot: ['http://10.103.130.36:3000/machevalier/VibePlanning', 'http://10.103.130.36:3000/machevalier/VibeATSL'],
        description: ['Plannings des équipes, relevés mensuels et règles RH.', APPS.find((a) => a.cle === 'vibeplanning').description],
    },
];

async function renommerApplications() {
    for (const r of RENOMMAGES) {
        const res = await pgDb.run('UPDATE magapp.apps SET name = ? WHERE LOWER(name) = LOWER(?)', [r.nouveau, r.ancien]);
        await pgDb.run('UPDATE magapp.apps SET depot = ? WHERE LOWER(name) = LOWER(?) AND depot = ?', [r.depot[1], r.nouveau, r.depot[0]]);
        await pgDb.run('UPDATE magapp.apps SET description = ? WHERE LOWER(name) = LOWER(?) AND description = ?', [r.description[1], r.nouveau, r.description[0]]);
        if (res?.changes) console.log(`[VIBECODING] « ${r.ancien} » renommée « ${r.nouveau} »`);
    }
}

// Ajoute la colonne vibecode si elle manque ; renvoie true si elle vient d'être créée (premier démarrage).
async function colonneVibecode() {
    const existe = await pgDb.get(
        `SELECT 1 AS ok FROM information_schema.columns WHERE table_schema = 'magapp' AND table_name = 'apps' AND column_name = 'vibecode'`, []
    );
    if (existe) return false;
    await pgDb.run('ALTER TABLE magapp.apps ADD COLUMN IF NOT EXISTS vibecode BOOLEAN DEFAULT FALSE', []);
    return true;
}

// Colonne vibecodeurs (noms des agents qui ont vibecodé l'application, en clair) ; true si elle vient d'être créée.
async function colonneVibecodeurs() {
    const existe = await pgDb.get(
        `SELECT 1 AS ok FROM information_schema.columns WHERE table_schema = 'magapp' AND table_name = 'apps' AND column_name = 'vibecodeurs'`, []
    );
    if (existe) return false;
    await pgDb.run("ALTER TABLE magapp.apps ADD COLUMN IF NOT EXISTS vibecodeurs TEXT DEFAULT ''", []);
    return true;
}

// Dépôt de code de chaque application vibecodée (relevé dans les dossiers du serveur Docker), par nom de tuile.
const DEPOTS = new Map([
    ['VibeCongés', 'http://10.103.130.36:3000/machevalier/VibeConges'],
    ['VibeATSL', 'http://10.103.130.36:3000/machevalier/VibeATSL'],
    ['VibePlanno', 'http://10.103.130.36:3000/machevalier/VibePlanno'],
    ['VibeLocatif', 'http://10.103.130.36:3000/machevalier/VibeLOCATIF'],
    ['VibeDélib', 'http://10.103.130.36:3000/machevalier/VibeDELIB'],
    ['APM (API Ville)', 'http://10.103.130.36:3000/machevalier/APIvry'],
    ['DMARC Analyzer', 'http://10.103.130.36:3000/machevalier/dmarc'],
    ['Suivi des engagements du mandat', 'https://github.com/Crapoto94/mandat'],
    ['Stats Elise', 'https://github.com/Crapoto94/Analyse-Elise'],
    ['Observatoire', 'https://github.com/Crapoto94/observatoire'],
    ['JULTO (GRU)', 'https://github.com/Crapoto94/GRU'],
    ['Gestion de crise', 'https://github.com/Crapoto94/gestioncrise'],
    ['Agora Stats', 'https://github.com/Crapoto94/Agora'],
    ['Analyse mail', 'https://github.com/Crapoto94/Analyse-mail'],
    ['VibeODP', 'http://10.103.130.36:3000/machevalier/VibeODP'],
    ['IvryDB', 'https://github.com/Crapoto94/IvryDB'],
    ['Plan de formation', 'https://github.com/Crapoto94/plan_formation'],
    ['Studio RH', 'https://github.com/Crapoto94/Studio-RH'],
    ['VibeConnect', 'http://10.103.130.36:3000/machevalier/VibeConnect'],
    ['OSS-111', 'https://github.com/Toupete/oss111'],
    ['Subventions', 'https://github.com/Crapoto94/sub'],
    ['Portail Finances', 'http://10.103.130.36:3000/machevalier/TB_Finances'],
    ['IAmbassadeurs', 'https://github.com/Crapoto94/imabassadeurs'],
    ["Interact'Ivry", 'http://10.103.130.36:3000/lrigoulat/InteractIvry'],
    ['CINDOC Explorer', 'http://10.103.130.36:3000/machevalier/CINDOC_Explorer'],
    ['ASTECH Explorer', 'https://github.com/Crapoto94/astech-explorer'],
    ['CODIR', 'http://10.103.130.36:3000/machevalier/CODIR'],
    ["Magasin d'Applications", 'https://github.com/Crapoto94/AppDSI'],
    ['DSI Hub', 'https://github.com/Crapoto94/AppDSI'],
]);

// Colonne depot (adresse du dépôt de code) ; créée si elle manque.
async function colonneDepot() {
    await pgDb.run("ALTER TABLE magapp.apps ADD COLUMN IF NOT EXISTS depot TEXT DEFAULT ''", []);
}

// Rubrique VibeCoding (créée si besoin) : son id, ou null.
async function categorieVibeCoding() {
    const c = await pgDb.get('SELECT id FROM magapp.categories WHERE name ILIKE ? ORDER BY id LIMIT 1', [CATEGORIE]);
    return c ? c.id : null;
}

async function bootstrapVibeCoding() {
    const nouvelleColonne = await colonneVibecode();
    const colonneVibecodeursCreee = await colonneVibecodeurs();
    await colonneDepot();
    // Application privée : seuls ses vibecodeurs peuvent l'ouvrir depuis le magasin (magapp.controller).
    await pgDb.run('ALTER TABLE magapp.apps ADD COLUMN IF NOT EXISTS prive BOOLEAN DEFAULT FALSE', []);
    await renommerApplications();
    let categorie = await pgDb.get('SELECT id FROM magapp.categories WHERE name ILIKE ? ORDER BY id LIMIT 1', [CATEGORIE]);
    if (!categorie) {
        await pgDb.run(
            'INSERT INTO magapp.categories (name, icon, display_order) VALUES (?, ?, (SELECT COALESCE(MAX(display_order), 0) + 1 FROM magapp.categories))',
            [CATEGORIE, '💻']
        );
        categorie = await pgDb.get('SELECT id FROM magapp.categories WHERE name = ? ORDER BY id LIMIT 1', [CATEGORIE]);
        console.log('[VIBECODING] rubrique « VibeCoding » créée');
    }
    let ajoutees = 0;
    for (const [i, a] of APPS.entries()) {
        const url = sansBarre(a.url);
        // Déjà au magasin (même adresse, avec ou sans « / » final, ou même nom dans la rubrique) : on n'y touche pas.
        const existe = await pgDb.get(
            `SELECT id FROM magapp.apps WHERE RTRIM(url, '/') = ? OR (category_id = ? AND LOWER(name) = LOWER(?))`,
            [url, categorie.id, a.nom]
        );
        if (existe) continue;
        await pgDb.run(
            `INSERT INTO magapp.apps (name, category_id, description, url, icon, display_order, is_maintenance, app_type, present_magapp, present_onboard, vibecode, dsi_only, vibecodeurs)
             VALUES (?, ?, ?, ?, ?, ?, 0, 'Web', 'oui', 'non', TRUE, TRUE, ?)`,
            [a.nom, categorie.id, a.description, a.url, `/img/vibecoding-${a.cle}.png`, i + 1, a.vibecodeurs || VIBECODEUR_DEFAUT]
        );
        ajoutees++;
    }
    if (ajoutees) console.log(`[VIBECODING] ${ajoutees} application(s) ajoutée(s) au magasin`);
    if (nouvelleColonne) {
        // Une seule fois : coche « vibecodée » et réserve à la DSI les applications de la rubrique, de la liste et EXTRAS.
        const urls = APPS.map((a) => sansBarre(a.url));
        const noms = [...APPS.map((a) => a.nom.toLowerCase()), ...EXTRAS.map((n) => n.toLowerCase())];
        const r = await pgDb.run(
            `UPDATE magapp.apps SET vibecode = TRUE, dsi_only = TRUE
             WHERE category_id = ? OR RTRIM(url, '/') = ANY(?) OR LOWER(name) = ANY(?)`,
            [categorie.id, urls, noms]
        );
        console.log(`[VIBECODING] ${r?.changes ?? '?'} application(s) cochée(s) « vibecodée » et réservée(s) à la DSI`);
    }
    if (colonneVibecodeursCreee) {
        for (const o of AUTRES_VIBECODEES) {
            await pgDb.run('UPDATE magapp.apps SET vibecode = TRUE WHERE LOWER(name) = LOWER(?)', [o.nom]);
        }
    }
    // Vibecodeurs non renseignés : ceux de la liste (ou le défaut). Une valeur saisie dans l'administration n'est jamais écrasée.
    let renseignes = 0;
    const vides = "vibecode AND COALESCE(TRIM(vibecodeurs), '') = ''";
    for (const a of APPS) {
        const r = await pgDb.run(`UPDATE magapp.apps SET vibecodeurs = ? WHERE ${vides} AND (RTRIM(url, '/') = ? OR (category_id = ? AND LOWER(name) = LOWER(?)))`,
            [a.vibecodeurs || VIBECODEUR_DEFAUT, sansBarre(a.url), categorie.id, a.nom]);
        renseignes += r?.changes || 0;
    }
    for (const o of [...EXTRAS.map((nom) => ({ nom, vibecodeurs: VIBECODEUR_DEFAUT })), ...AUTRES_VIBECODEES]) {
        const r = await pgDb.run(`UPDATE magapp.apps SET vibecodeurs = ? WHERE ${vides} AND LOWER(name) = LOWER(?)`, [o.vibecodeurs, o.nom]);
        renseignes += r?.changes || 0;
    }
    if (renseignes) console.log(`[VIBECODING] vibecodeurs renseignés pour ${renseignes} application(s)`);
    // Dépôt de code non renseigné : celui du relevé. Une adresse saisie dans l'administration n'est jamais écrasée.
    let depots = 0;
    for (const [nom, depot] of DEPOTS) {
        const r = await pgDb.run(`UPDATE magapp.apps SET depot = ? WHERE vibecode AND COALESCE(TRIM(depot), '') = '' AND LOWER(name) = LOWER(?)`, [depot, nom]);
        depots += r?.changes || 0;
    }
    if (depots) console.log(`[VIBECODING] dépôt de code renseigné pour ${depots} application(s)`);
}

module.exports = { bootstrapVibeCoding, categorieVibeCoding, APPS, EXTRAS };
