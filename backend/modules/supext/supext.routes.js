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
 *   - reseau : état des switchs, lu en direct dans l'API Liens réseau (cache 60 s,
 *              reseau.live.js) ; à défaut, dernière synchro en base (feu gris).
 */
const express = require('express');
const { pgDb } = require('../../shared/database');
const live = require('../reseau/reseau.live');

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
    const base = { id: 'reseau', libelle: 'Réseau (switchs)' };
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

    const pct = actifs.length ? (horsLigne.length / actifs.length) * 100 : 0;
    let feu = 'vert';
    if (!actifs.length) feu = 'gris';
    else if (sitesCoupes > 0 || pct >= RED_OFFLINE_PCT) feu = 'rouge';
    else if (horsLigne.length > 0 || anciens.length > 0) feu = 'orange';

    const parts = [];
    if (!actifs.length) parts.push('Aucun switch remonté par l\'API.');
    else parts.push(`${actifs.length - horsLigne.length}/${actifs.length} switchs en ligne`);
    if (horsLigne.length) parts.push(`${horsLigne.length} hors ligne`);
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
            seuils: { rouge_pct_hors_ligne: RED_OFFLINE_PCT, rouge_si_site_coupe: true, remontee_max_minutes: STALE_MINUTES },
        },
    };
}

const ORDRE = { rouge: 3, orange: 2, gris: 1, vert: 0 };

// GET /api/supext/sante — tous les indicateurs + feu global (le pire).
router.get('/sante', async (req, res) => {
    try {
        const indicateurs = [await indicateurReseau()];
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
        if (req.params.id !== 'reseau') return res.status(404).json({ error: 'Indicateur inconnu', disponibles: ['reseau'] });
        res.set('Cache-Control', 'no-store').json({ genere_le: new Date().toISOString(), ...(await indicateurReseau()) });
    } catch (e) {
        console.error('[supext] /sante/:id :', e.message);
        res.status(500).json({ error: 'Erreur interne' });
    }
});

module.exports = router;
