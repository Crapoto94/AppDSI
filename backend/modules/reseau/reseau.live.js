/**
 * Lecture « live » de l'API Infra réseau (config hub.infra_apis key='reseau_links').
 *
 *  - GET {base}/api/links    : liens port-à-port entre switchs ;
 *  - GET {base}/api/switches : switchs, état (online/offline) et dates de collecte.
 *
 * Les réponses sont gardées 60 s en mémoire. Si l'API ne répond pas, les appelants
 * retombent sur la copie en base (synchro quotidienne de 04h30, reseau-sync.js).
 * Les configurations des switchs (last_real_config, snmp_community…) ne sont jamais renvoyées.
 *
 * Dates de l'API : ISO sans fuseau, en UTC (ex. « 2026-12-05T23:10:32.249441 »).
 */
const { pgDb } = require('../../shared/database');

const TTL = 60 * 1000;
const cache = new Map(); // path → { at, data }

const utc = (s) => {
    if (!s) return null;
    const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
    return isNaN(d) ? null : d.toISOString();
};
const maxIso = (...xs) => xs.filter(Boolean).sort().pop() || null;

async function config() {
    const cfg = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['reseau_links']);
    if (!cfg) throw new Error("Configuration 'reseau_links' introuvable dans hub.infra_apis");
    if (cfg.enabled === false) throw new Error("L'API 'reseau_links' est désactivée");
    return cfg;
}

async function get(path) {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.at < TTL) return hit;
    const cfg = await config();
    const url = `${(cfg.base_url || '').replace(/\/+$/, '')}${path}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
        const resp = await fetch(url, { headers: { [cfg.header_name || 'x-api-key']: cfg.api_key || '', Accept: 'application/json' }, signal: ctrl.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status} depuis ${url}`);
        const data = await resp.json();
        if (!Array.isArray(data)) throw new Error(`Réponse inattendue de ${path} (tableau attendu)`);
        const entry = { at: Date.now(), fetched_at: new Date().toISOString(), data };
        cache.set(path, entry);
        return entry;
    } finally { clearTimeout(timer); }
}

/** Codes de site d'un switch : un code, ou plusieurs pour un stack IRF réparti ({"11_m1":"S001B02",…}). */
function siteCodes(siteId) {
    if (!siteId) return [];
    const s = String(siteId).trim();
    if (s.startsWith('{')) {
        try { return [...new Set(Object.values(JSON.parse(s)).map((v) => String(v).replace(/^"+|"+$/g, '').trim()).filter(Boolean))]; } catch { return []; }
    }
    return [s.replace(/^"+|"+$/g, '')];
}

/** Switchs en direct : état et date de la dernière information reçue. */
async function switches() {
    const { data, fetched_at } = await get('/api/switches');
    return {
        fetched_at,
        switches: data.map((s) => {
            const c = s.config || {};
            // dernière collecte réussie : le poller STP passe toutes les quelques minutes ;
            // à défaut, scan des services ou métriques
            const info_at = utc(c.stp?.collected_at) || maxIso(utc(c.last_service_scan), utc(c.last_metrics?.collected_at));
            return {
                id: s.id, hostname: s.hostname, alias: s.alias, ip: s.ip_address, model: s.model,
                site_codes: siteCodes(s.site_id),
                status: s.status, maintenance: !!s.maintenance, offline_cycles: c.offline_cycles ?? null,
                online: s.status === 'online',
                info_at,
            };
        }),
    };
}

/** Liens en direct, au format de hub_reseau.switch_links. */
async function links() {
    const { data, fetched_at } = await get('/api/links');
    return {
        fetched_at,
        links: data.map((l, i) => {
            const a = l.local || {}, b = l.remote || {};
            const strip = (x) => (x == null ? null : String(x).replace(/^"+|"+$/g, '').trim() || null);
            return {
                id: l.id ?? i + 1, ext_id: l.id ?? null,
                local_switch_id: a.switch_id ?? null, local_hostname: a.hostname || null, local_alias: strip(a.alias), local_site_id: a.site_id || null,
                local_ip: a.ip || null, local_port: a.port || null, local_port_description: a.port_description || null,
                remote_switch_id: b.switch_id ?? null, remote_hostname: b.hostname || null, remote_alias: strip(b.alias), remote_site_id: b.site_id || null,
                remote_ip: b.ip || null, remote_port: b.port || null, remote_port_description: b.port_description || null,
                is_intra_site: !!a.site_id && !!b.site_id && a.site_id === b.site_id,
                synced_at: fetched_at,
            };
        }),
    };
}

/** Date de la dernière synchro en base (repli). */
async function lastSync() {
    try { return (await pgDb.get('SELECT last_sync_at FROM hub.infra_apis WHERE key = ?', ['reseau_links']))?.last_sync_at || null; } catch { return null; }
}

module.exports = { switches, links, lastSync, siteCodes };
