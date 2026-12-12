/**
 * Supervision externe (supext) — indicateurs de santé du SI pour le tableau de bord
 * hébergé sur Internet, relayés par le service DMZ chat.ivry94.fr/supext (chat/supext).
 *
 * Accès : UNIQUEMENT par clé API de périmètre « supext » (scope exact : une clé « * »
 * est refusée, pour qu'aucune clé à tout faire ne soit posée en DMZ). Lecture seule.
 *
 * Sortie : agrégats et feux (vert / orange / rouge / gris), sans adresse IP, nom
 * d'équipement ni donnée nominative. Seuls les noms de sites (bâtiments) apparaissent.
 *
 * Indicateurs :
 *   - reseau   : état des switchs, lu en direct dans l'API Liens réseau (cache 60 s,
 *                reseau.live.js) ; à défaut, dernière synchro en base (feu gris).
 *   - internet, pare_feu, lan : rôles de l'« état réseau » de Studio IRS
 *                (/api/external/v1/network-status : sondes ICMP, health checks, SNMP),
 *                même clé API que l'écran Admin → Studio IRS.
 *   - applications : health checks de Studio IRS (/health-checks), un feu par application ;
 *                une application ajoutée dans Studio IRS apparaît automatiquement.
 *   - api : disponibilité des API définies dans le DSIHUB (supext.apis.js), un feu par API.
 *   - serveurs, postes, sauvegardes, virtualisation, bases_de_donnees, nas, securite : vue globale
 *                du SI lue dans Studio IRS (supext.si.js).
 *   - tickets : tickets majeurs et backlog du module Tickets du hub (supext.tickets.js), nombres seulement.
 */
const express = require('express');
const { pgDb } = require('../../shared/database');
const live = require('../reseau/reseau.live');
const studioIrs = require('../../shared/studio_irs');
const { mesurerApis } = require('./supext.apis');
const { indicateursSi, IDS_SI } = require('./supext.si');
const { indicateurTickets } = require('./supext.tickets');
const { indicateursKpi, IDS_KPI } = require('./supext.kpi');

const router = express.Router();

// Seuils du feu réseau (modifiables par variables d'environnement).
const STALE_MINUTES = parseInt(process.env.SUPEXT_RESEAU_STALE_MINUTES, 10) || 60;     // info d'un switch trop ancienne
const RED_OFFLINE_PCT = parseFloat(process.env.SUPEXT_RESEAU_ROUGE_PCT) || 10;          // % de switchs hors ligne → rouge

const rootCode = (code) => String(code || '').replace(/(B|L|EXT|ESP).*$/, '');
const isStale = (iso, now) => !iso || now - new Date(iso).getTime() > STALE_MINUTES * 60000;

router.use((req, res, next) => {
    if (!req.apiKey) return res.status(401).json({ error: 'Clé API de périmètre « supext » requise' });
    if (req.apiKey.scope !== 'supext') return res.status(403).json({ error: 'Seule une clé de périmètre « supext » est acceptée ici' });
    if (req.method !== 'GET') return res.status(405).json({ error: 'Lecture seule' });
    next();
});

async function indicateurReseau() {
    const base = { id: 'reseau', libelle: 'Réseau (switchs)', source: 'dsihub' };
    let swData;
    try {
        swData = await live.switches();
    } catch (e) {
        console.warn('[supext] API switchs indisponible :', e.message);
        const r = await pgDb.get(`SELECT last_sync_at, last_sync_status FROM hub.infra_apis WHERE key = 'reseau_links'`).catch(() => null);
        return {
            ...base, feu: 'gris',
            resume: "État des switchs indisponible : l'API Liens réseau ne répond pas au DSIHUB.",
            donnees_du: r?.last_sync_at || null,
            details: { source: 'indisponible', derniere_synchro: r?.last_sync_at || null, statut_synchro: r?.last_sync_status || null },
        };
    }

    const now = Date.now();
    const actifs = swData.switches.filter((s) => !s.maintenance);
    const enMaintenance = swData.switches.length - actifs.length;
    const horsLigne = actifs.filter((s) => !s.online);
    const anciens = actifs.filter((s) => s.online && isStale(s.info_at, now));

    // Agrégation par site racine (Sxxx), noms depuis hub.sites.
    const noms = new Map();
    try {
        const rows = await pgDb.all(`SELECT code_bien, nom FROM hub.sites WHERE code_bien IS NOT NULL AND code_bien <> ''`);
        for (const r of rows) noms.set(r.code_bien, r.nom);
    } catch (e) { console.warn('[supext] hub.sites illisible :', e.message); }
    const sites = new Map();
    for (const s of actifs) {
        for (const code of new Set(s.site_codes.map(rootCode).filter(Boolean))) {
            if (!sites.has(code)) sites.set(code, { code, nom: noms.get(code) || code, total: 0, hors_ligne: 0 });
            const site = sites.get(code);
            site.total++;
            if (!s.online) site.hors_ligne++;
        }
    }
    const sitesTouches = [...sites.values()].filter((x) => x.hors_ligne > 0)
        .map((x) => ({ ...x, coupe: x.hors_ligne === x.total }))
        .sort((a, b) => (b.coupe - a.coupe) || (b.hors_ligne - a.hors_ligne) || a.code.localeCompare(b.code));
    const sitesCoupes = sitesTouches.filter((x) => x.coupe).length;

    // Un feu par switch (liste dynamique : un switch ajouté dans l'API Liens réseau apparaît seul).
    // Publiés : nom, site, état, dernière remontée — jamais l'IP ni le modèle.
    const switchs = swData.switches.map((s) => {
        const site = s.site_codes.map(rootCode).filter(Boolean)[0] || null;
        const etat = s.maintenance ? 'maintenance' : !s.online ? 'hors_ligne' : isStale(s.info_at, now) ? 'sans_remontee' : 'en_ligne';
        return {
            nom: s.hostname || s.alias || `switch-${s.id}`,
            alias: s.alias && s.alias !== s.hostname && !String(s.alias).trim().startsWith('{') ? s.alias : null,
            site_code: site, site_nom: site ? noms.get(site) || site : null,
            feu: { en_ligne: 'vert', sans_remontee: 'orange', hors_ligne: 'rouge', maintenance: 'gris' }[etat],
            etat,
            derniere_remontee: s.info_at || null,
        };
    }).sort((a, b) => (ORDRE[b.feu] - ORDRE[a.feu]) || String(a.site_code).localeCompare(String(b.site_code)) || a.nom.localeCompare(b.nom));

    const pct = actifs.length ? (horsLigne.length / actifs.length) * 100 : 0;
    let feu = 'vert';
    if (!actifs.length) feu = 'gris';
    else if (sitesCoupes > 0 || pct >= RED_OFFLINE_PCT) feu = 'rouge';
    else if (horsLigne.length > 0 || anciens.length > 0) feu = 'orange';

    const parts = [];
    if (!actifs.length) parts.push('Aucun switch remonté par l\'API.');
    else parts.push(`${actifs.length - horsLigne.length}/${actifs.length} switchs en ligne`);
    if (horsLigne.length) {
        // Noms des sites touchés (repris tels quels dans le SMS, limité à 300 caractères) : coupés d'abord.
        const MAX_SITES = 6;
        const nomsSites = sitesTouches.slice(0, MAX_SITES).map((x) => (x.coupe ? `${x.nom} (coupé)` : x.nom));
        if (sitesTouches.length > MAX_SITES) nomsSites.push(`et ${sitesTouches.length - MAX_SITES} autre(s)`);
        parts.push(`${horsLigne.length} hors ligne${nomsSites.length ? ` : ${nomsSites.join(', ')}` : ''}`);
    }
    if (sitesCoupes) parts.push(`${sitesCoupes} site(s) entièrement coupé(s)`);
    if (anciens.length) parts.push(`${anciens.length} sans remontée depuis plus de ${STALE_MINUTES} min`);
    if (enMaintenance) parts.push(`${enMaintenance} en maintenance`);

    return {
        ...base, feu,
        resume: parts.join(' · '),
        donnees_du: swData.fetched_at,
        details: {
            source: 'direct',
            switchs_total: actifs.length,
            switchs_en_ligne: actifs.length - horsLigne.length,
            switchs_hors_ligne: horsLigne.length,
            switchs_sans_remontee: anciens.length,
            switchs_en_maintenance: enMaintenance,
            pct_hors_ligne: Math.round(pct * 10) / 10,
            sites_total: sites.size,
            sites_touches: sitesTouches.length,
            sites_coupes: sitesCoupes,
            sites: sitesTouches.slice(0, 50),
            switchs,
            seuils: { rouge_pct_hors_ligne: RED_OFFLINE_PCT, rouge_si_site_coupe: true, remontee_max_minutes: STALE_MINUTES },
        },
    };
}

// ── Studio IRS : état réseau par rôle ───────────────────────────────────────
// Libellés des rôles connus ; un rôle ajouté dans Studio IRS apparaît avec son nom brut.
const ROLES = {
    internet: { id: 'internet', libelle: 'Accès Internet' },
    firewall: { id: 'pare_feu', libelle: 'Pare-feu' },
    lan: { id: 'lan', libelle: 'Réseau local (boucles)' },
};
// Rôles dont on ne publie pas les noms de sondes (ils révèlent le modèle d'équipement).
const ROLES_SANS_NOMS = new Set(['firewall']);
const FEU_IRS = { up: 'vert', degraded: 'orange', down: 'rouge' };
const roleId = (role) => ROLES[role]?.id || String(role).toLowerCase().replace(/[^a-z0-9_]/g, '_');

async function lireStudioIrs(chemin) {
    const row = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']);
    if (!row || row.enabled === false) throw new Error("Studio IRS n'est pas activé (Admin → API externes)");
    return studioIrs.read(row, chemin);
}
// Une mesure plus vieille que 3 intervalles (5 min au moins) n'est plus fiable.
const mesureAncienne = (at, intervalle, now) => !at || now - new Date(at).getTime() > Math.max(300, 3 * (intervalle || 60)) * 1000;

/** Lit /network-status de Studio IRS et renvoie un indicateur par rôle (tous gris si Studio IRS ne répond pas). */
async function indicateursStudioIrs() {
    let data;
    try {
        data = await lireStudioIrs('network-status');
        if (!Array.isArray(data?.roles)) throw new Error('Réponse inattendue de network-status');
    } catch (e) {
        console.warn('[supext] Studio IRS indisponible :', e.message);
        return Object.values(ROLES).map((r) => ({
            ...r, feu: 'gris', source: 'studio_irs',
            resume: "État inconnu : Studio IRS ne répond pas au DSIHUB.", donnees_du: null, details: { source: 'indisponible' },
        }));
    }
    const now = Date.now();
    return data.roles.map((r) => {
        const sondes = (r.sentinels || []).filter((s) => s.enabled !== false);
        const etat = (s) => s.effective_status || s.status;
        const sansMesure = sondes.filter((s) => etat(s) === 'up' && mesureAncienne(s.last_checked_at, s.interval_secs, now));
        let feu = FEU_IRS[r.status] || 'gris';
        if (feu === 'vert' && sansMesure.length) feu = 'orange';
        if (!sondes.length) feu = 'gris';
        const enPanne = sondes.filter((s) => etat(s) === 'down');
        const degradees = sondes.filter((s) => etat(s) === 'degraded');
        const noms = (l) => (ROLES_SANS_NOMS.has(r.role) ? undefined : [...new Set(l.map((s) => s.name))]);
        const parts = [`${sondes.length - enPanne.length - degradees.length}/${sondes.length} sonde(s) OK`];
        if (enPanne.length) parts.push(`${enPanne.length} en panne${noms(enPanne) ? ` (${noms(enPanne).join(', ')})` : ''}`);
        if (degradees.length) parts.push(`${degradees.length} dégradée(s)${noms(degradees) ? ` (${noms(degradees).join(', ')})` : ''}`);
        if (sansMesure.length) parts.push(`${sansMesure.length} sans mesure récente`);
        const dates = sondes.map((s) => s.last_checked_at).filter(Boolean).sort();
        return {
            id: roleId(r.role), libelle: ROLES[r.role]?.libelle || r.role, feu, source: 'studio_irs',
            resume: parts.join(' · '),
            donnees_du: dates[dates.length - 1] || data.checked_at || null,
            details: {
                statut_studio_irs: r.status,
                depuis: r.since || null,          // date du dernier changement d'état du rôle
                sondes_total: sondes.length,
                sondes_en_panne: enPanne.length,
                sondes_degradees: degradees.length,
                sondes_sans_mesure: sansMesure.length,
                en_panne: noms(enPanne),
                degradees: noms(degradees),
            },
        };
    });
}

// ── Studio IRS : santé applicative (health checks) ──────────────────────────
/**
 * Feu d'une application :
 *   up → vert ; degraded avec accept_auth_challenge → vert « derrière SSO » (la page répond
 *   par une authentification, comme l'affiche Studio IRS) ; degraded → orange ; down → rouge ;
 *   mesure trop ancienne → orange ; autre état (pending, unknown…) → gris.
 * Les contrôles en pause (enabled = false) sont ignorés. La cible (URL) n'est jamais publiée.
 */
async function indicateurApplications() {
    const base = { id: 'applications', libelle: 'Applications', source: 'studio_irs' };
    let checks;
    try {
        checks = await lireStudioIrs('health-checks');
        if (!Array.isArray(checks)) throw new Error('Réponse inattendue de health-checks');
    } catch (e) {
        console.warn('[supext] Studio IRS (health checks) indisponible :', e.message);
        return { ...base, feu: 'gris', resume: "État inconnu : Studio IRS ne répond pas au DSIHUB.", donnees_du: null, details: { source: 'indisponible', applications: [] } };
    }
    const now = Date.now();
    const applications = checks.filter((c) => c.enabled !== false).map((c) => {
        const sso = c.current_status === 'degraded' && !!c.accept_auth_challenge;
        let feu = c.current_status === 'up' || sso ? 'vert' : FEU_IRS[c.current_status] || 'gris';
        const ancienne = feu === 'vert' && mesureAncienne(c.last_checked_at, c.interval_secs, now);
        if (ancienne) feu = 'orange';
        return {
            nom: String(c.name || '').trim() || 'Sans nom',
            feu,
            etat: sso ? 'derriere_sso' : ancienne ? 'sans_mesure' : c.current_status || 'inconnu',
            derniere_mesure: c.last_checked_at || null,
        };
    }).sort((a, b) => (ORDRE[b.feu] - ORDRE[a.feu]) || a.nom.localeCompare(b.nom, 'fr'));

    const n = (f) => applications.filter((a) => a.feu === f).length;
    const [rouges, oranges, gris] = [n('rouge'), n('orange'), n('gris')];
    let feu = 'vert';
    if (!applications.length) feu = 'gris';
    else if (rouges) feu = 'rouge';
    else if (oranges) feu = 'orange';
    else if (gris) feu = 'gris';
    const noms = (f) => applications.filter((a) => a.feu === f).map((a) => a.nom);
    const parts = [`${n('vert')}/${applications.length} application(s) OK`];
    if (rouges) parts.push(`${rouges} hors ligne (${noms('rouge').join(', ')})`);
    if (oranges) parts.push(`${oranges} dégradée(s) (${noms('orange').join(', ')})`);
    if (gris) parts.push(`${gris} état inconnu`);
    const sso = applications.filter((a) => a.etat === 'derriere_sso').length;
    if (sso) parts.push(`dont ${sso} derrière SSO`);
    const dates = applications.map((a) => a.derniere_mesure).filter(Boolean).sort();
    return {
        ...base, feu, resume: parts.join(' · '),
        donnees_du: dates[dates.length - 1] || null,
        details: {
            applications_total: applications.length,
            en_ligne: n('vert'), derriere_sso: sso, degradees: oranges, hors_ligne: rouges, inconnues: gris,
            applications,
        },
    };
}

// ── API : le DSIHUB lui-même, l'API Ville, les API métier et les API externes ───
const GROUPES_API = ['DSIHUB', 'API Ville', 'API Ville (haute disponibilité)', 'API métier', 'API externes', 'Applications vibecodées'];
async function indicateurApis() {
    const base = { id: 'api', libelle: 'API', source: 'dsihub' };
    const rangGroupe = (g) => { const i = GROUPES_API.indexOf(g); return i < 0 ? 99 : i; };
    const apis = (await mesurerApis()).slice()
        .sort((a, b) => (ORDRE[b.feu] - ORDRE[a.feu]) || rangGroupe(a.groupe) - rangGroupe(b.groupe) || a.nom.localeCompare(b.nom, 'fr'));
    if (!apis.length) return { ...base, feu: 'gris', resume: 'Aucune API configurée dans le DSIHUB.', donnees_du: null, details: { apis: [] } };
    const n = (f) => apis.filter((a) => a.feu === f).length;
    const noms = (f) => apis.filter((a) => a.feu === f).map((a) => a.nom).join(', ');
    const feu = n('rouge') ? 'rouge' : n('orange') ? 'orange' : 'vert';
    const parts = [`${n('vert')}/${apis.length} API disponible(s)`];
    if (n('rouge')) parts.push(`${n('rouge')} indisponible(s) (${noms('rouge')})`);
    if (n('orange')) parts.push(`${n('orange')} en anomalie (${noms('orange')})`);
    return {
        ...base, feu, resume: parts.join(' · '),
        donnees_du: apis.map((a) => a.derniere_mesure).sort().pop(),
        details: { apis_total: apis.length, disponibles: n('vert'), en_anomalie: n('orange'), indisponibles: n('rouge'), apis },
    };
}

const ORDRE = { rouge: 3, orange: 2, gris: 1, vert: 0 };
const tousLesIndicateurs = async () => {
    const [reseau, irs, applis, api, si, tickets, kpi] = await Promise.all([indicateurReseau(), indicateursStudioIrs(), indicateurApplications(), indicateurApis(), indicateursSi(), indicateurTickets(), indicateursKpi()]);
    const k = Object.fromEntries(kpi.map((i) => [i.id, i]));
    // Ordre d'affichage : infrastructure, réseau, services, puis sécurité.
    const parId = Object.fromEntries(si.map((i) => [i.id, i]));
    return [parId.serveurs, parId.postes, k.postes_nuit, reseau, ...irs, applis, api, k.certificats, parId.sauvegardes, parId.virtualisation, parId.hyperviseur, parId.bases_de_donnees, parId.nas, parId.securite, k.comptes_ad, tickets, k.fraicheur].filter(Boolean);
};

// GET /api/supext/sante — tous les indicateurs + feu global (le pire).
router.get('/sante', async (req, res) => {
    try {
        const indicateurs = await tousLesIndicateurs();
        const global = indicateurs.reduce((w, i) => (ORDRE[i.feu] > ORDRE[w] ? i.feu : w), 'vert');
        res.set('Cache-Control', 'no-store').json({ genere_le: new Date().toISOString(), feu_global: global, indicateurs });
    } catch (e) {
        console.error('[supext] /sante :', e.message);
        res.status(500).json({ error: 'Erreur interne' });
    }
});

// GET /api/supext/sante/:id — un seul indicateur.
router.get('/sante/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const indicateurs = id === 'reseau' ? [await indicateurReseau()]
            : id === 'applications' ? [await indicateurApplications()]
            : id === 'api' ? [await indicateurApis()]
            : id === 'tickets' ? [await indicateurTickets()]
            : IDS_KPI.includes(id) ? await indicateursKpi()
            : IDS_SI.includes(id) ? await indicateursSi() : await indicateursStudioIrs();
        const ind = indicateurs.find((i) => i.id === id);
        if (!ind) return res.status(404).json({ error: 'Indicateur inconnu', disponibles: ['reseau', 'internet', 'pare_feu', 'lan', 'applications', 'api', ...IDS_SI, 'tickets', ...IDS_KPI] });
        res.set('Cache-Control', 'no-store').json({ genere_le: new Date().toISOString(), ...ind });
    } catch (e) {
        console.error('[supext] /sante/:id :', e.message);
        res.status(500).json({ error: 'Erreur interne' });
    }
});

module.exports = router;
