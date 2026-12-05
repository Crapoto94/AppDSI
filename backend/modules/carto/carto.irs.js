/**
 * Rattachement des serveurs de la cartographie aux hôtes supervisés par Studio IRS.
 *
 * - Rattachement automatique par nom court (avant le premier point, sans tenir compte de la casse).
 *   Un rattachement saisi à la main (table carto.irs_links) l'emporte : autre hôte, ou « sans agent »
 *   pour un serveur qui ne peut pas porter l'agent (ESXi, appliance…).
 * - Studio IRS fait foi pour le système d'exploitation : l'OS d'un serveur rattaché est repris
 *   automatiquement (journalisé, et la fiche est marquée modifiée localement pour qu'un réimport
 *   Mercator ne remette pas l'ancienne valeur).
 * - Les hôtes Studio IRS absents de la carto sont seulement signalés : leur création se fait un par un.
 *
 * Les données Studio IRS ne sont pas stockées : seuls l'identifiant et le nom de l'hôte rattaché le sont.
 */
const { pool } = require('../../shared/database');
const studioIrs = require('../../shared/studio_irs');

const q = (sql, params) => pool.query(sql, params);
const err = (res, e) => { console.error('[carto/irs]', e.message || e); res.status(e.status || 502).json({ message: e.message || String(e) }); };

const SERVER_TYPES = ['logical_server', 'physical_server'];
/** Serveurs qui ne portent pas d'agent Studio IRS : hyperviseurs, VM système VMware, appliances. */
const SANS_AGENT_ATTENDU = /esxi|vcls|vcenter|vxrail|appliance/i;
/** Hôtes Studio IRS qui sont des serveurs (même règle que l'écran Admin → Studio IRS). */
const OS_SERVEUR = /server|linux|ubuntu|debian|red ?hat|rhel|centos|rocky|alma|suse|sles|freebsd/i;

const nomCourt = (s) => String(s || '').trim().toUpperCase().split('.')[0];
/** Nom réduit à ses lettres et chiffres, mots triés : « Veeam-Proxy1 » et « proxy1-veeam » se rejoignent. */
const mots = (s) => nomCourt(s).split(/[^A-Z0-9]+/).filter(Boolean);
const nomReduit = (s) => mots(s).sort().join('');
const osIrs = (h) => [h.os_name, h.os_version].filter(Boolean).join(' ').trim();

function distance(a, b) {
    if (Math.abs(a.length - b.length) > 3) return 99;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    return d[a.length][b.length];
}
const ecart = (a, b) => Math.min(distance(nomReduit(a), nomReduit(b)), distance(mots(a).join(''), mots(b).join('')));
/** Noms proches (renommage, suffixe, mots inversés) : proposés, jamais rattachés sans validation. */
function proche(a, b) {
    const x = nomReduit(a), y = nomReduit(b);
    if (!x || !y || x === y) return x === y && !!x;
    if (Math.min(x.length, y.length) >= 5 && (x.includes(y) || y.includes(x))) return true;
    const sx = x.replace(/\d+$/, ''), sy = y.replace(/\d+$/, '');
    if (sx.length >= 4 && sx === sy) return true;
    // « Neos » / « neos-ivry » : tous les mots du nom le plus court se retrouvent dans l'autre
    const [ma, mb] = [mots(a), mots(b)].sort((p, r) => p.length - r.length);
    if (ma.join('').length >= 4 && ma.every((m) => mb.includes(m))) return true;
    // « sFtp-Ivry » / « ftp-ivry » : à une ou deux lettres près, mots dans l'ordre ou triés
    const [ux, uy] = [mots(a).join(''), mots(b).join('')];
    return Math.min(x.length, y.length) >= 6 && (distance(x, y) <= 2 || distance(ux, uy) <= 2);
}

// ── Lecture Studio IRS (cache court : la page de cohérence et les fiches relisent souvent) ──
let cache = { at: 0, hosts: null };
async function cfgRow() {
    const r = await q("SELECT * FROM hub.infra_apis WHERE key = 'studio_irs'");
    const cfg = r.rows[0];
    if (!cfg || cfg.enabled === false) throw Object.assign(new Error("Studio IRS n'est pas activé (Admin → API externes)"), { status: 503 });
    return cfg;
}
async function hosts() {
    if (cache.hosts && Date.now() - cache.at < 60000) return cache.hosts;
    const data = await studioIrs.read(await cfgRow(), 'hosts');
    if (!Array.isArray(data)) throw new Error('Réponse inattendue de Studio IRS');
    cache = { at: Date.now(), hosts: data };
    return data;
}

/** Dernière mesure de chaque hôte (CPU, RAM, swap, disques) : GET hosts/metrics/latest, même cache court. */
let cacheMesures = { at: 0, data: null };
async function metrics() {
    if (cacheMesures.data && Date.now() - cacheMesures.at < 60000) return cacheMesures.data;
    const data = await studioIrs.read(await cfgRow(), 'hosts/metrics/latest');
    if (!Array.isArray(data)) throw new Error('Réponse inattendue de Studio IRS');
    cacheMesures = { at: Date.now(), data };
    return data;
}

const hostView = (h) => h && ({
    id: h.id, hostname: h.hostname, fqdn: h.fqdn, os: osIrs(h), status: h.status, last_seen_at: h.last_seen_at,
    agent_version: h.agent_version, tenant_name: h.tenant_name || null, tags: h.tags || [],
});

/** Rapprochement de tous les serveurs de la carto avec les hôtes Studio IRS. */
async function rapprocher() {
    const [list, objs, links] = await Promise.all([
        hosts(),
        q(`SELECT o.id, o.type, o.name, o.attrs, o.archived,
                  (SELECT count(*)::int FROM carto.links l WHERE l.target_id = o.id AND l.kind = 'heberge_sur') AS nb_heberges
             FROM carto.objects o WHERE o.type = ANY($1) AND NOT o.archived ORDER BY lower(o.name)`, [SERVER_TYPES]),
        q('SELECT * FROM carto.irs_links'),
    ]);
    const byId = new Map(list.map((h) => [h.id, h]));
    const byName = new Map();
    for (const h of list) for (const n of [h.hostname, h.fqdn]) if (n && !byName.has(nomCourt(n))) byName.set(nomCourt(n), h);
    const manual = new Map(links.rows.map((l) => [l.object_id, l]));
    const used = new Set();
    const servers = objs.rows.map((o) => {
        const m = manual.get(o.id);
        let host = null, mode = 'auto';
        if (m) { mode = m.host_id ? 'manuel' : 'sans_agent'; host = m.host_id ? byId.get(m.host_id) || null : null; }
        else host = byName.get(nomCourt(o.name)) || null;
        if (host) used.add(host.id);
        return { o, host, mode, link: m || null };
    });
    return { list, servers, used, manualOrphans: servers.filter((s) => s.mode === 'manuel' && !s.host) };
}

/** Reprend l'OS de Studio IRS sur les serveurs rattachés dont l'OS diffère. Renvoie le nombre de fiches modifiées. */
async function majOs(servers, username) {
    let n = 0;
    for (const s of servers) {
        if (!s.host) continue;
        const os = osIrs(s.host);
        if (!os || os === (s.o.attrs?.operating_system || '')) continue;
        const avant = s.o.attrs?.operating_system ?? null;
        const attrs = { ...(s.o.attrs || {}), operating_system: os };
        await q(`UPDATE carto.objects SET attrs = $1, updated_at = now(), updated_by = $2, local_edit = true WHERE id = $3`, [attrs, username, s.o.id]);
        await q('INSERT INTO carto.journal (object_id, action, message, diff, username) VALUES ($1, $2, $3, $4, $5)',
            [s.o.id, 'update', `Système d'exploitation repris de Studio IRS (hôte ${s.host.hostname})`, { operating_system: { avant, apres: os } }, username]);
        s.o.attrs = attrs;
        n++;
    }
    return n;
}

const serverView = (s) => ({
    id: s.o.id, type: s.o.type, name: s.o.name, os: s.o.attrs?.operating_system || null,
    environment: s.o.attrs?.environment || null, nb_heberges: s.o.nb_heberges, mode: s.mode, host: hostView(s.host),
});

/** Statut Studio IRS d'un serveur rapproché (s) — même calcul pour la liste (/irs/statuts) et la fiche (/objects/:id/irs). */
function statutServeur(s, mesure) {
    if (!s.host) {
        const sansAgent = s.mode === 'sans_agent' || SANS_AGENT_ATTENDU.test(`${s.o.name} ${s.o.attrs?.operating_system || ''}`);
        return { statut: sansAgent ? 'sans_agent' : 'absent', mode: s.mode };
    }
    // Charge : processeur, RAM ou disque le plus plein à 90 % ou plus = point d'état « alerte ».
    const m = mesure;
    const charges = m ? [['processeur', m.cpu_pct], ['RAM', m.ram_used_pct], ['disque', m.disk_max_pct]].filter(([, v]) => typeof v === 'number' && v >= 90) : [];
    return {
        statut: 'vu', mode: s.mode, hostname: s.host.hostname, status: s.host.status, last_seen_at: s.host.last_seen_at || null,
        tenant_name: s.host.tenant_name || null,
        alerte: charges.length ? charges.map(([k, v]) => `${k} ${Math.round(v)} %`).join(', ') : null,
    };
}

module.exports = (ctrl) => ({
    /**
     * GET /irs/coherence — rattachés, serveurs carto sans hôte, hôtes serveurs sans fiche, propositions.
     * Pour un administrateur, l'OS des serveurs rattachés est d'abord aligné sur Studio IRS.
     */
    /**
     * GET /irs/statuts — pour chaque serveur de la carto : vu dans Studio IRS ou non, avec la dernière remontée.
     * statut : « vu » (hôte trouvé), « absent » (aucun hôte alors qu'un agent est attendu), « sans_agent »
     * (indiqué à la main, ou hyperviseur / appliance qui ne porte pas d'agent). Pour un administrateur, l'OS
     * des fiches est d'abord repris de Studio IRS (écarts seulement, journalisés).
     */
    statuts: async (req, res) => {
        try {
            const [r, mesures, a] = await Promise.all([rapprocher(), metrics().catch(() => []), ctrl.access(req)]);
            // Studio IRS fait foi pour l'OS : un administrateur qui consulte la carto déclenche la reprise (seulement les écarts).
            if (a.admin) await majOs(r.servers, a.username);
            const parHote = new Map(mesures.map((m) => [m.host_id, m]));
            const out = {};
            for (const s of r.servers) out[s.o.id] = statutServeur(s, s.host ? parHote.get(s.host.id) : null);
            res.json(out);
        } catch (e) { err(res, e); }
    },

    coherence: async (req, res) => {
        try {
            const a = await ctrl.access(req);
            const r = await rapprocher();
            // ?lecture=1 (widget du tableau de bord) : constat seul, sans reprise d'OS.
            const os_maj = a.admin && req.query?.lecture !== '1' ? await majOs(r.servers, a.username) : 0;
            const rattaches = r.servers.filter((s) => s.host);
            const sansHote = r.servers.filter((s) => !s.host && s.mode !== 'sans_agent');
            const libres = r.list.filter((h) => !r.used.has(h.id));
            const hotesSansFiche = libres.filter((h) => OS_SERVEUR.test(`${h.os_family || ''} ${h.os_name || ''}`));
            const propositions = (name) => libres.filter((h) => proche(name, h.hostname)).sort((x, y) => ecart(name, x.hostname) - ecart(name, y.hostname)).slice(0, 5).map(hostView);
            res.json({
                os_maj,
                total_hotes: r.list.length,
                rattaches: rattaches.map((s) => ({ ...serverView(s), os_ecart: (s.o.attrs?.operating_system || '') !== osIrs(s.host) })),
                sans_agent: r.servers.filter((s) => s.mode === 'sans_agent').map(serverView),
                sans_hote: sansHote.map((s) => ({
                    ...serverView(s),
                    agent_attendu: !SANS_AGENT_ATTENDU.test(`${s.o.name} ${s.o.attrs?.operating_system || ''}`),
                    propositions: propositions(s.o.name),
                })),
                hotes_sans_fiche: hotesSansFiche.map((h) => ({
                    ...hostView(h),
                    propositions: sansHote.filter((s) => proche(s.o.name, h.hostname)).slice(0, 5).map((s) => ({ id: s.o.id, name: s.o.name, type: s.o.type })),
                })),
                can_edit: a.admin,
            });
        } catch (e) { err(res, e); }
    },

    /** GET /objects/:id/irs — hôte rattaché à un serveur, ses alertes en cours et des propositions. */
    get: async (req, res) => {
        try {
            const o = (await q('SELECT id, type, name, attrs, created_by, magapp_app_id FROM carto.objects WHERE id = $1', [req.params.id])).rows[0];
            if (!o || !SERVER_TYPES.includes(o.type)) return res.status(404).json({ message: 'Serveur introuvable' });
            const a = await ctrl.access(req);
            const r = await rapprocher();
            const s = r.servers.find((x) => x.o.id === o.id);
            let alertes = [], mesure = null, materiel = null, mesureBrute = null;
            // Studio IRS fait foi pour l'OS : reprise à l'ouverture de la fiche (administrateur, comme la vue de cohérence).
            const os_maj = s?.host && a.admin ? await majOs([s], a.username) : 0;
            if (s?.host) {
                const cfg = await cfgRow();
                const [data, mesures, hw] = await Promise.all([
                    studioIrs.read(cfg, 'alerts', { host_id: s.host.id }).catch(() => []),
                    metrics().catch(() => []),
                    studioIrs.read(cfg, `hosts/${s.host.id}/hardware`).catch(() => null),
                ]);
                alertes = (Array.isArray(data) ? data : []).map((x) => ({ id: x.id, severity: x.severity, rule_name: x.rule_name, message: x.message, fired_at: x.fired_at }));
                const m = mesures.find((x) => x.host_id === s.host.id);
                mesureBrute = m || null;
                if (m) mesure = { measured_at: m.measured_at, cpu_pct: m.cpu_pct, ram_used_pct: m.ram_used_pct, ram_used: m.ram_used, ram_total: m.ram_total, swap_used_pct: m.swap_used_pct, disks: m.disks || [] };
                const inv = hw?.inventory;
                if (inv) {
                    // Seules des informations d'inventaire utiles à la carto sont relayées (pas de numéro de série).
                    materiel = {
                        collected_at: hw.collected_at || null,
                        systeme: [inv.system?.manufacturer, inv.system?.model].filter(Boolean).join(' ') || null,
                        cpu: inv.cpu ? `${inv.cpu.name || ''}${inv.cpu.logical_cores ? ` — ${inv.cpu.logical_cores} cœur(s) logique(s)` : ''}`.trim() : null,
                        disques: (inv.disks || []).map((d) => ({ model: d.model, size_bytes: d.size_bytes, kind: d.kind, status: d.status })),
                        cartes_reseau: (inv.net_adapters || []).map((n) => ({ name: n.name, mac: n.mac, speed_bps: n.speed_bps })),
                        derniere_connexion: inv.last_logon || null,
                    };
                }
            }
            res.json({
                os_maj,
                statut: s ? statutServeur(s, mesureBrute) : null, // identique à /irs/statuts : l'en-tête de la fiche s'aligne dessus
                mode: s?.mode || 'auto',
                host: hostView(s?.host),
                orphelin: s?.mode === 'manuel' && !s.host, // hôte rattaché à la main qui n'existe plus dans Studio IRS
                alertes, mesure, materiel,
                propositions: s?.host ? [] : r.list.filter((h) => !r.used.has(h.id) && proche(o.name, h.hostname)).slice(0, 5).map(hostView),
                can_edit: await ctrl.canEditObject(a, o),
            });
        } catch (e) { err(res, e); }
    },

    /** GET /irs/hosts?q= — recherche d'hôte Studio IRS pour un rattachement manuel. */
    search: async (req, res) => {
        try {
            const t = String(req.query.q || '').trim().toLowerCase();
            if (t.length < 2) return res.json([]);
            res.json((await hosts()).filter((h) => `${h.hostname} ${h.fqdn || ''}`.toLowerCase().includes(t)).slice(0, 20).map(hostView));
        } catch (e) { err(res, e); }
    },

    /**
     * PUT /objects/:id/irs — { host_id } rattache à la main, { sans_agent: true } indique qu'aucun agent n'est
     * attendu, {} revient au rattachement automatique par nom.
     */
    set: async (req, res) => {
        try {
            const a = await ctrl.access(req);
            const o = (await q('SELECT * FROM carto.objects WHERE id = $1', [req.params.id])).rows[0];
            if (!o || !SERVER_TYPES.includes(o.type)) return res.status(404).json({ message: 'Serveur introuvable' });
            if (!(await ctrl.canEditObject(a, o))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier ce serveur.' });
            const { host_id, sans_agent } = req.body || {};
            let msg;
            if (host_id) {
                const h = (await hosts()).find((x) => x.id === host_id);
                if (!h) return res.status(404).json({ message: 'Hôte inconnu de Studio IRS' });
                await q(`INSERT INTO carto.irs_links (object_id, host_id, hostname, linked_by) VALUES ($1, $2, $3, $4)
                         ON CONFLICT (object_id) DO UPDATE SET host_id = EXCLUDED.host_id, hostname = EXCLUDED.hostname, linked_at = now(), linked_by = EXCLUDED.linked_by`,
                [o.id, h.id, h.hostname, a.username]);
                msg = `Rattaché à l'hôte Studio IRS « ${h.hostname} »`;
            } else if (sans_agent) {
                await q(`INSERT INTO carto.irs_links (object_id, host_id, hostname, linked_by) VALUES ($1, NULL, NULL, $2)
                         ON CONFLICT (object_id) DO UPDATE SET host_id = NULL, hostname = NULL, linked_at = now(), linked_by = EXCLUDED.linked_by`, [o.id, a.username]);
                msg = 'Marqué « sans agent Studio IRS »';
            } else {
                await q('DELETE FROM carto.irs_links WHERE object_id = $1', [o.id]);
                msg = 'Rattachement Studio IRS : retour au rapprochement automatique par nom';
            }
            await ctrl.journal(o.id, 'update', msg, a.username);
            const r = await rapprocher();
            await majOs(r.servers.filter((x) => x.o.id === o.id), a.username);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    /** POST /irs/create — { host_id } crée le serveur logique d'un hôte Studio IRS absent de la carto. */
    create: async (req, res) => {
        try {
            const a = await ctrl.access(req);
            const h = (await hosts()).find((x) => x.id === req.body?.host_id);
            if (!h) return res.status(404).json({ message: 'Hôte inconnu de Studio IRS' });
            const r = await rapprocher();
            if (r.used.has(h.id)) return res.status(409).json({ message: 'Cet hôte est déjà rattaché à un serveur de la cartographie.' });
            const attrs = { operating_system: osIrs(h), active: true };
            const o = (await q(`INSERT INTO carto.objects (type, name, attrs, created_by, updated_by, local_edit) VALUES ('logical_server', $1, $2, $3, $3, true) RETURNING id`,
                [h.hostname, attrs, a.username])).rows[0];
            await q('INSERT INTO carto.irs_links (object_id, host_id, hostname, linked_by) VALUES ($1, $2, $3, $4)', [o.id, h.id, h.hostname, a.username]);
            await ctrl.journal(o.id, 'create', `Serveur logique créé depuis Studio IRS (hôte ${h.hostname}${h.tenant_name ? `, tenant ${h.tenant_name}` : ''})`, a.username);
            res.json({ id: o.id });
        } catch (e) { err(res, e); }
    },
});

module.exports.proche = proche; // tests
