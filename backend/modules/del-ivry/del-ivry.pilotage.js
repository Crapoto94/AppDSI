/**
 * Del-Ivry : pilotage pour le DPO et le RSSI (superadmins et agents de la liste « DPO / RSSI » de /admin/magapp).
 *
 * - Postes : la veille Del-Ivry du MagApp remet le bilan chiffré de la dernière analyse du poste (C:) et du lecteur I:
 *   (table magapp.del_ivry_postes) ; la boîte mail vient de magapp.del_ivry_mail. Seulement des nombres : aucun nom de
 *   fichier, aucun objet de message, aucune valeur trouvée.
 * - Serveurs : remontées de Studio IRS (API externe en lecture) : disques et bases de données de chaque serveur, serveurs
 *   de fichiers et dossiers du DFS \\ivry\ivry$ ; le DLP n'est donné par l'API qu'en totaux. Rien sur la sécurité ici.
 */
'use strict';
const dns = require('dns').promises;
const { pgDb, getSqlite } = require('../../shared/database');
const studioIrs = require('../../shared/studio_irs');

const CIBLES = ['poste', 'i'];
const CHAMPS = ['vigilances', 'sensibles', 'utilOctets', 'utilFichiers', 'perduTotal', 'nbDoublons', 'gros', 'grosOctets', 'bases', 'serveurs'];
const entier = (v, max = 1e15) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0; };
const nomType = (k) => String(k).replace(/[\u0000-\u001f]/g, '').slice(0, 40).trim();

/** Est DPO / RSSI de Del-Ivry : superadmin, ou nommé dans la liste « DPO / RSSI » de /admin/magapp. */
async function estDpo(user) {
    if (!user) return false;
    if (user.role === 'superadmin') return true;
    const r = await pgDb.get(`SELECT 1 FROM magapp.feature_users WHERE feature = 'del_ivry_dpo'
        AND ((email IS NOT NULL AND email <> '' AND LOWER(email) = LOWER(?)) OR (username IS NOT NULL AND username <> '' AND LOWER(username) = LOWER(?))) LIMIT 1`,
        [user.email || '', user.username || '']).catch(() => null);
    return !!r;
}

/** Bilan d'une analyse remis par la veille du MagApp : gardé s'il est plus récent que celui du même poste et de la même cible. */
async function enregistrerBilan(user, corps) {
    const cible = corps?.cible;
    const poste = String(corps?.poste || '').trim().toUpperCase();
    const d = corps?.derniere || {};
    const fin = Number(d.fin);
    if (!CIBLES.includes(cible) || !/^[A-Z0-9][A-Z0-9._-]{0,62}$/.test(poste)) throw Object.assign(new Error('Bilan inconnu'), { status: 400 });
    if (!Number.isFinite(fin) || fin < Date.UTC(2024, 0, 1) || fin > Date.now() + 864e5) throw Object.assign(new Error('Date d’analyse invalide'), { status: 400 });
    const chiffres = { rgpd: !!d.rgpd };
    for (const k of CHAMPS) if (d[k] != null) chiffres[k] = entier(d[k]);
    if (d.vigilances == null) chiffres.vigilances = null;
    if (d.sensibles == null) chiffres.sensibles = null;
    chiffres.niveaux = Object.fromEntries([1, 2, 3].map((n) => [n, entier(d.niveaux?.[n], 1e7)]));
    chiffres.types = Object.fromEntries(Object.entries(d.types && typeof d.types === 'object' ? d.types : {}).slice(0, 20).map(([k, v]) => [nomType(k), entier(v, 1e7)]).filter(([k]) => k));
    // pgDb.all et non pgDb.run : run ajoute « RETURNING id » aux INSERT, et cette table n'a pas de colonne id.
    await pgDb.all(`INSERT INTO magapp.del_ivry_postes (poste, cible, username, email, fin, chiffres, recu) VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0), $6, now())
        ON CONFLICT (poste, cible) DO UPDATE SET username = EXCLUDED.username, email = EXCLUDED.email, fin = EXCLUDED.fin, chiffres = EXCLUDED.chiffres, recu = now()
        WHERE magapp.del_ivry_postes.fin < EXCLUDED.fin`, [poste, cible, user.username || null, user.email || null, fin, JSON.stringify(chiffres)]);
    return { ok: true };
}

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v || {});
const ajouter = (acc, t) => { for (const [k, v] of Object.entries(t || {})) acc[k] = (acc[k] || 0) + (Number(v) || 0); };

/** KPI globaux et liste des postes : date et résultat sommaire de chaque analyse (C:, I:, boîte mail). */
async function postes() {
    const lignes = await pgDb.all(`SELECT poste, cible, username, email, EXTRACT(EPOCH FROM fin) * 1000 AS fin, chiffres FROM magapp.del_ivry_postes ORDER BY fin DESC`);
    const mails = await pgDb.all(`SELECT username, EXTRACT(EPOCH FROM fin) * 1000 AS fin, chiffres FROM magapp.del_ivry_mail WHERE nature = 'rgpd'`);
    const mailDe = new Map(mails.map((m) => [String(m.username || '').toLowerCase(), { fin: Math.round(Number(m.fin)), ...json(m.chiffres) }]));
    const parPoste = new Map();
    for (const l of lignes) {
        const p = parPoste.get(l.poste) || { poste: l.poste, username: null, email: null, poste_: null, i: null };
        const c = { fin: Math.round(Number(l.fin)), ...json(l.chiffres) };
        p[l.cible === 'poste' ? 'poste_' : 'i'] = c;
        // Utilisateur : celui de l'analyse la plus récente du poste.
        if (!p.username || c.fin >= Math.max(p.poste_?.fin || 0, p.i?.fin || 0)) { p.username = l.username; p.email = l.email; }
        parPoste.set(l.poste, p);
    }
    const liste = [...parPoste.values()].map((p) => ({ poste: p.poste, username: p.username, email: p.email, c: p.poste_, i: p.i, mail: mailDe.get(String(p.username || '').toLowerCase()) || null }));
    // Boîtes mail analysées par des agents dont aucun poste n'a encore remonté de bilan.
    const vus = new Set(liste.map((p) => String(p.username || '').toLowerCase()));
    for (const m of mails) if (!vus.has(String(m.username || '').toLowerCase())) liste.push({ poste: null, username: m.username, email: null, c: null, i: null, mail: mailDe.get(String(m.username || '').toLowerCase()) });

    const resume = { postes: parPoste.size, agents: new Set(liste.map((p) => String(p.username || '').toLowerCase()).filter(Boolean)).size, analysesC: 0, analysesI: 0, boitesMail: mails.length,
        vigilances: 0, sensibles: 0, niveaux: {}, types: {}, typesMail: {}, octets: 0, perdu: 0, anciennes: 0, aRisque: 0 };
    const il_y_a_90j = Date.now() - 90 * 864e5;
    for (const p of liste) {
        let sensibles = 0;
        for (const [k, a] of [['analysesC', p.c], ['analysesI', p.i]]) {
            if (!a) continue;
            resume[k]++;
            resume.vigilances += a.vigilances || 0; resume.sensibles += a.sensibles || 0; sensibles += a.sensibles || 0;
            ajouter(resume.niveaux, a.niveaux); ajouter(resume.types, a.types);
            resume.octets += a.utilOctets || 0; resume.perdu += a.perduTotal || 0;
        }
        if (p.mail) { resume.vigilances += p.mail.vigilances || 0; resume.sensibles += p.mail.sensibles || 0; sensibles += p.mail.sensibles || 0; ajouter(resume.niveaux, p.mail.niveaux); ajouter(resume.typesMail, p.mail.types); }
        const derniere = Math.max(p.c?.fin || 0, p.i?.fin || 0, p.mail?.fin || 0);
        if (derniere && derniere < il_y_a_90j) resume.anciennes++;
        if (sensibles > 0) resume.aRisque++;
    }
    return { resume, postes: liste };
}

// ------------------------------------------------------------------ Serveurs (Studio IRS)
// Moteurs de bases de données installés (serveurs), sans les pilotes, outils d'administration, installeurs ni correctifs.
const BASES = /\b(sql server|mysql[ -]server|mariadb|postgresql|oracle database|mongodb|redis[ -]server|firebird|db2|sybase|informix|elasticsearch|influxdb|cassandra)\b/i;
const PAS_UNE_BASE = /odbc|ole ?db|driver|connector|native client|management studio|workbench|installer|installation|setup|vss|enregistreur|navigateur|browser|langage|language|command line|utilit|clr types|compact|localdb|redistribut|correctif|hotfix|\bgdr\b|\(kb\d|client|tools|outils|jdbc|^lib|plugin|common|shared|-libs$|backup|management objects|objets de gestion|transact-sql|t-sql|scriptdom|postgis|authentication library|explorer|data-tier|veeam|framework|server-core|-server-\d|^postgresql-\d/i;

// Bases Oracle : Studio IRS ne les voit pas (Oracle Database s'installe hors du gestionnaire de paquets, et l'API ne
// renvoie que les 500 premiers paquets d'un serveur Linux). Deux autres sources, chacune indiquée à l'écran :
// les connexions Oracle de AppDSI (oracle_settings : hôte, port, service ; jamais les identifiants) et le nom du serveur.
async function basesOracleAppdsi() {
    const db = getSqlite && getSqlite();
    if (!db) return new Map();
    const lignes = await db.all("SELECT type, host, port, service_name FROM oracle_settings WHERE is_enabled = 1 AND host IS NOT NULL AND host <> ''").catch(() => []);
    const parServeur = new Map();
    for (const l of lignes || []) {
        let nom = String(l.host).trim();
        if (/^\d+\.\d+\.\d+\.\d+$/.test(nom)) nom = (await dns.reverse(nom).catch(() => []))[0] || nom;
        const cle = nom.toLowerCase().split('.')[0];
        const liste = parServeur.get(cle) || [];
        liste.push({ nom: 'Oracle Database', version: `${l.service_name || '?'} (${String(l.type).toLowerCase()}, port ${l.port || '?'})`, source: 'connexion AppDSI' });
        parServeur.set(cle, liste);
    }
    return parServeur;
}
// Espace de noms DFS \\ivry\ivry$ : dossier → serveur et partage cible, et volume du serveur quand il est identifié
// (capacité du partage = capacité d'un disque remonté par Studio IRS). Relevé le 06/12/2026 depuis un poste
// (NetDfsGetClientInfo) : à mettre à jour si les cibles DFS changent. Les NAS (nas-syno…) ne sont pas suivis par Studio IRS.
const DFS = [
    ['Adjoints', 'SRVIVRY2', 'shares2'], ['Applications', 'SRVIVRY2', 'shares2'], ['DACJ', 'SRVIVRY2', 'shares3'], ['DAJCP', 'nas-syno05', 'DAJCP'],
    ['Directions', 'SRVIVRY2', 'shares'], ['Directions2', 'SRVIVRY2', 'shares3', 'G:'], ['Directions4', 'SRVIVRY1', 'Shares2'], ['Formation', 'SRVIVRY2', 'shares2'],
    ['Images', 'Arpege-PROD', 'images', 'D:'], ['Licences', 'SRVIVRY2', 'shares2'], ['Pointages', 'SRVIVRY2', 'shares2'], ['S.ETB', 'SRVIVRY1', 's.etb'],
    ['SIG2', 'SRVIVRY2', 'sig2', 'H:'], ['Syndicats', 'SRVIVRY2', 'shares2'], ['Transversal', 'SRVIVRY2', 'shares2'], ['Utilisateurs2', 'SRVIVRY1', 'Shares\\utilisateurs'],
].map(([dossier, serveur, partage, volume]) => ({ dossier, serveur, partage, volume: volume || null }));
// Serveurs de fichiers : cibles du DFS, serveurs de l'espace de noms (CDD_0x) et noms évocateurs.
const SERVEURS_FICHIERS = new Set([...DFS.map((d) => d.serveur.toLowerCase()), 'cdd_01', 'cdd_02', 'cdd_03', 'cdd_04']);
const NOM_FICHIERS = /(^|[-_])(nas|fs|filer|fichiers?|files?)([-_\d]|$)/i;
const CACHE_MS = 30 * 60 * 1000;
let cache = null, enCours = null;
// Avancée de la collecte en cours (affichée à l'écran) : étape, serveurs lus / à lire.
const avancee = { etape: '', faits: 0, total: 0, debut: 0 };

async function enParallele(liste, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, liste.length) }, async () => { while (i < liste.length) { const x = liste[i++]; await fn(x); } }));
}
const liste = (r) => (Array.isArray(r) ? r : r?.items || r?.data || []);
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Studio IRS limite le débit (HTTP 429) : peu d'appels à la fois, et attente croissante avant de réessayer.
async function lireIrs(cfg, chemin, params) {
    for (let essai = 0; ; essai++) {
        try { return liste(await studioIrs.read(cfg, chemin, params)); }
        catch (e) {
            if (e.status === 404) return [];
            if (essai >= 3) throw e;
            await pause((/429/.test(e.message) ? 4000 : 1500) * 2 ** essai);
        }
    }
}
// Liste paginée (500 par page, 10 pages au plus).
// Selon les routes, l'API ignore « offset » (même page renvoyée) : on dédoublonne et on s'arrête dès qu'une page
// n'apporte rien de nouveau.
const cleElement = (x) => x.id || `${x.host_id}|${x.name}|${x.version}|${x.manager}`;
async function toutLire(cfg, chemin, params) {
    const tout = new Map();
    for (let offset = 0; offset < 5000; offset += 500) {
        const page = await lireIrs(cfg, chemin, { ...params, limit: 500, offset });
        const avant = tout.size;
        for (const x of page) tout.set(cleElement(x), x);
        if (page.length < 500 || tout.size === avant) break;
    }
    return [...tout.values()];
}

async function chargerServeurs(cfg) {
    Object.assign(avancee, { etape: 'liste des serveurs', faits: 0, total: 0, debut: Date.now() });
    console.log('[DEL-IVRY] serveurs : collecte Studio IRS lancée');
    const hotes = await lireIrs(cfg, 'hosts');
    const postes = await studioIrs.listDesktops(cfg).catch(() => []);
    const mesures = await lireIrs(cfg, 'hosts/metrics/latest').catch(() => []);
    const resumeIrs = await studioIrs.read(cfg, 'dashboard/summary').catch(() => null);
    const oracleAppdsi = await basesOracleAppdsi().catch(() => new Map());
    const idsPostes = new Set(postes.map((p) => p.id));
    // Serveur : hôte qui n'est pas un poste de travail Windows (Windows Server, Linux…).
    const serveurs = hotes.filter((h) => !idsPostes.has(h.id) && !/windows 1[01]/i.test(h.os_name || ''));
    const mesureDe = new Map(mesures.map((m) => [m.host_id, m]));
    const sortie = [];
    Object.assign(avancee, { etape: 'serveurs', total: serveurs.length });
    await enParallele(serveurs, 3, async (h) => {
        // Logiciels installés : seulement pour repérer les bases de données (rien sur la sécurité ici).
        const paquets = await toutLire(cfg, 'patches', { host_id: h.id }).catch(() => null);
        const m = mesureDe.get(h.id);
        const nom = h.display_name || h.hostname;
        const cle = String(nom || '').toLowerCase().split('.')[0];
        avancee.faits++;
        sortie.push({
            id: h.id, nom, os: [h.os_name, h.os_version].filter(Boolean).join(' '), famille: h.os_family || null,
            tenant: h.tenant_name || null, statut: h.status || null, vu: h.last_seen_at || null,
            fichiers: SERVEURS_FICHIERS.has(cle) || NOM_FICHIERS.test(cle),
            dfs: DFS.filter((d) => d.serveur.toLowerCase() === cle).map((d) => d.dossier),
            disques: (m?.disks || []).map((d) => ({ montage: d.mount_point, total: d.total, utilise: d.used, pct: d.used_pct })),
            disqueMax: m?.disk_max_pct ?? null,
            bases: [
                ...(paquets || []).filter((p) => BASES.test(String(p.name || '')) && !PAS_UNE_BASE.test(String(p.name || ''))).map((p) => ({ nom: String(p.name).replace(/\s+ARP\\.*$/i, '').trim(), version: /^unknown$/i.test(p.version || '') ? '' : p.version || '', source: 'Studio IRS' })),
                ...(oracleAppdsi.get(cle) || []),
                ...(/^oracle\d/.test(cle) && !oracleAppdsi.has(cle) ? [{ nom: 'Oracle Database', version: '', source: 'nom du serveur' }] : []),
            ],
        });
    });
    console.log(`[DEL-IVRY] serveurs : ${sortie.length} serveurs lus en ${Math.round((Date.now() - avancee.debut) / 1000)} s`);
    sortie.sort((a, b) => Number(b.fichiers) - Number(a.fichiers) || (b.disqueMax || 0) - (a.disqueMax || 0) || String(a.nom).localeCompare(String(b.nom)));
    // Dossiers du DFS avec le volume du serveur cible quand il est identifié.
    const parNom = new Map(sortie.map((x) => [String(x.nom).toLowerCase().split('.')[0], x]));
    const dfs = DFS.map((d) => {
        const srv = parNom.get(d.serveur.toLowerCase());
        const vol = d.volume && srv ? srv.disques.find((x) => String(x.montage).toUpperCase() === d.volume) : null;
        return { ...d, suivi: !!srv, statut: srv?.statut || null, disque: vol || null };
    });
    return {
        maj: Date.now(),
        // DLP de Studio IRS (recherche de données sensibles dans les fichiers) : l'API externe n'en donne que les totaux.
        dlp: resumeIrs?.dlp ? { decouvertes: resumeIrs.dlp.findings ?? null, fichiersCritiques: resumeIrs.dlp.critical_files ?? null } : null,
        // Adresse de Studio IRS (sans la clé) : le détail du DLP ne s'y consulte que dans son interface.
        lienStudioIrs: String(studioIrs.withEnv(cfg).base_url || '').replace(/\/+$/, '') || null,
        dfs,
        serveurs: sortie,
    };
}

let derniereErreur = null;
/**
 * Serveurs vus par Studio IRS, gardés 30 min en mémoire. La collecte (une lecture par serveur) prend une vingtaine de secondes :
 * elle tourne en arrière-plan et l'écran redemande toutes les quelques secondes (« enCours »). « rafraichir » la relance.
 */
async function serveurs(rafraichir) {
    const cfg = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']).catch(() => null);
    if (!cfg || cfg.enabled === false) return { source: null, raison: 'Studio IRS non activé (/admin, API d’infrastructure)' };
    const perime = !cache || Date.now() - cache.maj >= CACHE_MS;
    if ((perime || rafraichir) && !enCours) {
        derniereErreur = null;
        // Au plus 4 min : au-delà, la collecte est abandonnée (Studio IRS trop lent ou qui limite le débit).
        const limite = new Promise((_, non) => setTimeout(() => non(new Error('collecte trop longue (plus de 4 min), réessayez plus tard')), 4 * 60 * 1000));
        enCours = Promise.race([chargerServeurs(cfg), limite]).then((r) => { cache = r; }).catch((e) => { derniereErreur = `Studio IRS : ${e.message}`; console.error('[DEL-IVRY] serveurs :', e.message); }).finally(() => { enCours = null; });
    }
    if (!cache) return derniereErreur && !enCours ? { source: null, raison: derniereErreur } : { source: 'Studio IRS', enCours: true, avancee };
    return { source: 'Studio IRS', ...cache, enCours: !!enCours, avancee: enCours ? avancee : undefined, avertissement: derniereErreur || undefined };
}

module.exports = { estDpo, enregistrerBilan, postes, serveurs };
