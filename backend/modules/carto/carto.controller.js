/**
 * Cartographie du SI — contrôleur.
 *
 * Droits :
 *  - administrateurs du module (admins globaux ou tuile « carto » attribuée) : tout ;
 *  - chefs de projet (project_manager_username d'au moins une application MagApp) :
 *    lecture de toute la cartographie, écriture sur LEURS applications, sur les objets
 *    applicatifs qui y sont rattachés (services, modules, bases) et sur ce qu'ils ont créé.
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../../shared/database');
const { isModuleAdmin } = require('../../shared/middleware');
const storage = require('../../shared/storage');
const { ensureSchema } = require('./carto.schema');
const T = require('./carto.types');
const { importMercator } = require('./carto.mercator');

const MODULE = 'carto';
const APP_LAYER_TYPES = ['application', 'service', 'module', 'database'];
const HEAVY_ATTRS = ['description', 'configuration', 'contact_point', 'security_level'];

const q = (sql, params) => pool.query(sql, params);
const err = (res, e, code = 500) => { console.error('[carto]', e.message || e); return res.status(code).json({ message: e.message || String(e) }); };

// ── Droits ────────────────────────────────────────────────────────────────
async function access(req) {
    if (req._cartoAccess) return req._cartoAccess;
    const admin = await isModuleAdmin(req.user, MODULE);
    let cdpApps = new Set();
    try {
        const r = await q(`SELECT id FROM magapp.apps WHERE lower(project_manager_username) = lower($1)`, [req.user?.username || '']);
        cdpApps = new Set(r.rows.map((x) => x.id));
    } catch (e) { /* magapp indisponible */ }
    req._cartoAccess = { admin, cdpApps, username: req.user?.username || 'inconnu', canRead: admin || cdpApps.size > 0 };
    return req._cartoAccess;
}

const requireRead = async (req, res, next) => {
    try {
        await ensureSchema();
        const a = await access(req);
        if (!a.canRead) return res.status(403).json({ message: 'Cartographie réservée à la DSI (administrateurs du module et chefs de projet applicatifs).' });
        next();
    } catch (e) { err(res, e); }
};
const requireAdmin = async (req, res, next) => {
    const a = await access(req);
    if (!a.admin) return res.status(403).json({ message: 'Réservé aux administrateurs de la cartographie.' });
    next();
};

/** Peut-on modifier cet objet ? */
async function canEditObject(a, obj) {
    if (a.admin) return true;
    if (!obj) return false;
    if (obj.created_by && obj.created_by.toLowerCase() === a.username.toLowerCase()) return true;
    if (obj.type === 'application') return a.cdpApps.has(obj.magapp_app_id);
    if (!APP_LAYER_TYPES.includes(obj.type) || a.cdpApps.size === 0) return false;
    // objet applicatif rattaché (directement) à une application dont l'utilisateur est CdP
    const r = await q(
        `SELECT 1 FROM carto.links l JOIN carto.objects o ON o.id = CASE WHEN l.source_id = $1 THEN l.target_id ELSE l.source_id END
         WHERE (l.source_id = $1 OR l.target_id = $1) AND l.kind <> 'flux' AND o.type = 'application' AND o.magapp_app_id = ANY($2::int[]) LIMIT 1`,
        [obj.id, [...a.cdpApps]]
    );
    return r.rowCount > 0;
}

async function getObj(id) {
    const r = await q('SELECT * FROM carto.objects WHERE id = $1', [id]);
    return r.rows[0] || null;
}

async function journal(objectId, action, message, username, diff = null, linkId = null) {
    await q('INSERT INTO carto.journal (object_id, link_id, action, message, diff, username) VALUES ($1,$2,$3,$4,$5,$6)', [objectId, linkId, action, message, diff, username]);
}

// ── Nettoyage des valeurs saisies selon le registre ────────────────────────
function sanitizeAttrs(fields, input) {
    const out = {};
    const known = Object.fromEntries((fields || []).map((x) => [x.key, x]));
    for (const [k, v] of Object.entries(input || {})) {
        if (v === undefined) continue;
        const def = known[k];
        if (!def) { if (v !== null && v !== '') out[k] = v; continue; } // champ hérité de Mercator : conservé
        if (v === null || v === '') continue;
        if (['number', 'level', 'minutes'].includes(def.kind)) { const n = Number(v); if (!isNaN(n) && !(def.kind !== 'number' && n === 0)) out[k] = n; }
        else if (def.kind === 'bool') out[k] = v === true || v === 'true' || v === 1;
        else out[k] = String(v);
    }
    return out;
}

/** Règles de saisie propres à un type (renvoie un message d'erreur ou null). */
function checkAttrs(type, attrs) {
    if (type === 'application' && attrs.vibecoded && !attrs.repository) return 'Une application vibecodée doit indiquer son dépôt de code.';
    return null;
}

function diffAttrs(before, after) {
    const d = {};
    const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
    for (const k of keys) {
        const a = before?.[k], b = after?.[k];
        if (JSON.stringify(a) !== JSON.stringify(b)) d[k] = { avant: a ?? null, apres: b ?? null };
    }
    return d;
}

// ── Complétude des applications ───────────────────────────────────────────
async function appsWithCompleteness(where = '', params = []) {
    const apps = (await q(
        `SELECT o.*, a.project_manager_username, a.project_manager_name, a.name AS magapp_name, a.icon AS magapp_icon, a.url AS magapp_url,
                (SELECT COUNT(*) FROM carto.documents d WHERE d.object_id = o.id)::int AS nb_docs
         FROM carto.objects o LEFT JOIN magapp.apps a ON a.id = o.magapp_app_id
         WHERE o.type = 'application' ${where} ORDER BY lower(o.name)`, params)).rows;
    const links = (await q(`SELECT source_id, kind FROM carto.links WHERE source_id = ANY($1::int[])`, [apps.map((x) => x.id)])).rows;
    const rels = {};
    for (const l of links) (rels[l.source_id] ||= new Set()).add(l.kind);
    return apps.map((o) => {
        o.cdp = o.project_manager_username || '';
        const r = rels[o.id] || new Set();
        const missing = T.APP_COMPLETENESS.filter((c) => !c.test(o, r)).map((c) => c.label);
        o.completeness = Math.round(100 * (T.APP_COMPLETENESS.length - missing.length) / T.APP_COMPLETENESS.length);
        o.missing = missing;
        return o;
    });
}

const maxDict = (attrs) => Math.max(0, ...['c', 'i', 'a', 't'].map((k) => Number(attrs?.['security_need_' + k]) || 0));
const OBSOLETE_OS = /(2003|2008|2012|windows 7|xp|centos ?[4-7]|debian ?[5-9]\b|ubuntu ?(1[0-6])\.)/i;

module.exports = {
    requireRead, requireAdmin, access, journal, canEditObject,

    // GET /meta — registre (types, relations, couches), droits de l'utilisateur
    meta: async (req, res) => {
        const a = await access(req);
        const last = (await q(`SELECT at, username, stats FROM carto.imports ORDER BY at DESC LIMIT 1`)).rows[0] || null;
        res.json({
            layers: T.LAYERS, levels: T.LEVELS, types: T.TYPES, relations: T.RELATIONS,
            completeness: T.APP_COMPLETENESS.map((c) => ({ key: c.key, label: c.label })),
            me: { admin: a.admin, cdp_apps: [...a.cdpApps], username: a.username },
            last_import: last,
        });
    },

    // GET /graph — tous les objets (allégés) et tous les liens : alimente les vues
    graph: async (req, res) => {
        try {
            const objs = (await q(`SELECT o.id, o.type, o.name, o.attrs, o.archived, o.magapp_app_id, a.project_manager_name AS cdp, a.icon AS magapp_icon
                                    FROM carto.objects o LEFT JOIN magapp.apps a ON a.id = o.magapp_app_id ORDER BY lower(o.name)`)).rows;
            for (const o of objs) { for (const k of HEAVY_ATTRS) delete o.attrs[k]; }
            const links = (await q(`SELECT id, kind, source_id, target_id, attrs FROM carto.links`)).rows;
            const docs = (await q(`SELECT object_id, COUNT(*)::int n FROM carto.documents WHERE object_id IS NOT NULL GROUP BY object_id`)).rows;
            res.json({ objects: objs, links, doc_counts: Object.fromEntries(docs.map((d) => [d.object_id, d.n])) });
        } catch (e) { err(res, e); }
    },

    // GET /objects?type=&q=&archived=
    list: async (req, res) => {
        try {
            const { type, archived } = req.query; const s = (req.query.q || '').trim();
            const params = []; const w = [];
            if (type) { params.push(type); w.push(`o.type = $${params.length}`); }
            if (archived !== '1') w.push('o.archived = false');
            if (s) { params.push(`%${s}%`); w.push(`(o.name ILIKE $${params.length} OR o.attrs::text ILIKE $${params.length})`); }
            if (type === 'application') return res.json(await appsWithCompleteness(w.length ? 'AND ' + w.join(' AND ') : '', params));
            const r = await q(`SELECT o.id, o.type, o.name, o.attrs, o.archived, o.updated_at, o.updated_by FROM carto.objects o ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY lower(o.name) LIMIT 3000`, params);
            res.json(r.rows);
        } catch (e) { err(res, e); }
    },

    // GET /objects/:id — fiche complète
    get: async (req, res) => {
        try {
            const a = await access(req);
            const o = await getObj(req.params.id);
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            const links = (await q(
                `SELECT l.*, CASE WHEN l.source_id = $1 THEN 'out' ELSE 'in' END AS dir,
                        p.id AS other_id, p.type AS other_type, p.name AS other_name, p.archived AS other_archived
                 FROM carto.links l JOIN carto.objects p ON p.id = CASE WHEN l.source_id = $1 THEN l.target_id ELSE l.source_id END
                 WHERE l.source_id = $1 OR l.target_id = $1 ORDER BY l.kind, lower(p.name)`, [o.id])).rows;
            const documents = (await q(`SELECT * FROM carto.documents WHERE object_id = $1 ORDER BY created_at DESC`, [o.id])).rows;
            const journalRows = (await q(`SELECT * FROM carto.journal WHERE object_id = $1 ORDER BY at DESC LIMIT 100`, [o.id])).rows;
            let magapp = null;
            if (o.magapp_app_id) {
                magapp = (await q(`SELECT a.id, a.name, a.description, a.url, a.url_test, a.icon, a.app_type, a.is_maintenance, a.maintenance_start, a.maintenance_end,
                                          a.present_magapp, a.project_manager_username, a.project_manager_name, a.dsi_only, c.name AS category
                                   FROM magapp.apps a LEFT JOIN magapp.categories c ON c.id = a.category_id WHERE a.id = $1`, [o.magapp_app_id])).rows[0] || null;
                if (magapp) {
                    try { magapp.clicks_90d = Number((await q(`SELECT COUNT(*) n FROM magapp.clicks WHERE app_id = $1 AND clicked_at > now() - interval '90 days'`, [o.magapp_app_id])).rows[0].n); } catch (e) { /* colonne absente */ }
                }
            }
            let completeness = null;
            if (o.type === 'application') completeness = (await appsWithCompleteness('AND o.id = $1', [o.id]))[0];
            res.json({
                ...o, links, documents, journal: journalRows, magapp,
                completeness: completeness ? { score: completeness.completeness, missing: completeness.missing } : null,
                can_edit: await canEditObject(a, o),
            });
        } catch (e) { err(res, e); }
    },

    // POST /objects
    create: async (req, res) => {
        try {
            const a = await access(req);
            const { type, name, attrs, magapp_app_id } = req.body || {};
            const def = T.TYPE_MAP[type];
            if (!def) return res.status(400).json({ message: 'Type inconnu' });
            if (!name || !String(name).trim()) return res.status(400).json({ message: 'Le nom est obligatoire' });
            if (!a.admin && !APP_LAYER_TYPES.includes(type)) return res.status(403).json({ message: 'Seuls les administrateurs peuvent créer des objets d\'infrastructure.' });
            if (!a.admin && type === 'application' && magapp_app_id && !a.cdpApps.has(Number(magapp_app_id))) return res.status(403).json({ message: 'Vous n\'êtes pas chef de projet de cette application MagApp.' });
            const clean = sanitizeAttrs(def.fields, attrs);
            const bad = checkAttrs(type, clean);
            if (bad) return res.status(400).json({ message: bad });
            const r = await q(
                `INSERT INTO carto.objects (type, name, attrs, magapp_app_id, created_by, updated_by, local_edit) VALUES ($1,$2,$3,$4,$5,$5,true) RETURNING *`,
                [type, String(name).trim(), clean, magapp_app_id || null, a.username]
            );
            await journal(r.rows[0].id, 'create', `${def.label} créé(e)`, a.username);
            res.json(r.rows[0]);
        } catch (e) { err(res, e); }
    },

    // PUT /objects/:id
    update: async (req, res) => {
        try {
            const a = await access(req);
            const o = await getObj(req.params.id);
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            if (!(await canEditObject(a, o))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier cet objet.' });
            const def = T.TYPE_MAP[o.type];
            const name = req.body.name !== undefined ? String(req.body.name).trim() : o.name;
            if (!name) return res.status(400).json({ message: 'Le nom est obligatoire' });
            const attrs = req.body.attrs !== undefined ? sanitizeAttrs(def?.fields, req.body.attrs) : o.attrs;
            const bad = checkAttrs(o.type, attrs || {});
            if (bad) return res.status(400).json({ message: bad });
            let magappId = o.magapp_app_id;
            if (req.body.magapp_app_id !== undefined && a.admin) magappId = req.body.magapp_app_id || null;
            const d = diffAttrs(o.attrs, attrs);
            if (name !== o.name) d.name = { avant: o.name, apres: name };
            if (magappId !== o.magapp_app_id) d.magapp_app_id = { avant: o.magapp_app_id, apres: magappId };
            if (!Object.keys(d).length) return res.json(o);
            const r = await q(
                `UPDATE carto.objects SET name = $1, attrs = $2, magapp_app_id = $3, updated_at = now(), updated_by = $4, local_edit = true WHERE id = $5 RETURNING *`,
                [name, attrs, magappId, a.username, o.id]
            );
            await journal(o.id, 'update', `${Object.keys(d).length} champ(s) modifié(s)`, a.username, d);
            res.json(r.rows[0]);
        } catch (e) { err(res, e); }
    },

    // POST /objects/:id/archive  { archived: bool }
    archive: async (req, res) => {
        try {
            const a = await access(req);
            const o = await getObj(req.params.id);
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            if (!(await canEditObject(a, o))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier cet objet.' });
            const archived = req.body.archived !== false;
            await q(`UPDATE carto.objects SET archived = $1, updated_at = now(), updated_by = $2, local_edit = true WHERE id = $3`, [archived, a.username, o.id]);
            await journal(o.id, archived ? 'archive' : 'restore', archived ? 'Archivé' : 'Restauré', a.username);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    // DELETE /objects/:id — suppression définitive (administrateurs, objets archivés uniquement)
    remove: async (req, res) => {
        try {
            const o = await getObj(req.params.id);
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            if (!o.archived) return res.status(400).json({ message: 'Archivez l\'objet avant de le supprimer définitivement.' });
            const docs = (await q(`SELECT file_path FROM carto.documents WHERE object_id = $1 AND file_path IS NOT NULL`, [o.id])).rows;
            for (const d of docs) await storage.deleteFile(d.file_path).catch(() => {});
            await q('DELETE FROM carto.objects WHERE id = $1', [o.id]);
            await journal(null, 'delete', `${T.TYPE_MAP[o.type]?.label || o.type} « ${o.name} » supprimé(e) définitivement`, (await access(req)).username);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    // POST /objects/:id/notes  { message }
    addNote: async (req, res) => {
        try {
            const a = await access(req);
            const o = await getObj(req.params.id);
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            const msg = String(req.body.message || '').trim();
            if (!msg) return res.status(400).json({ message: 'Message vide' });
            await journal(o.id, 'note', msg, a.username);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    // ── Liens ──────────────────────────────────────────────────────────────
    getLayout: async (req, res) => {
        try {
            const r = await q('SELECT positions, updated_at, updated_by FROM carto.layouts WHERE key = $1', [req.params.key]);
            res.json(r.rows[0] || { positions: {} });
        } catch (e) { err(res, e); }
    },

    /** Enregistre (fusionne) des positions de nœuds : réservé à ceux qui peuvent modifier la carto. */
    saveLayout: async (req, res) => {
        try {
            const a = await access(req);
            if (!a.admin && a.cdpApps.size === 0) return res.status(403).json({ message: 'Réservé à la DSI.' });
            const pos = {};
            for (const [k, v] of Object.entries(req.body?.positions || {})) {
                if (v && Number.isFinite(Number(v.x)) && Number.isFinite(Number(v.y))) pos[k] = { x: Math.round(Number(v.x)), y: Math.round(Number(v.y)) };
            }
            const reset = !!req.body?.reset;
            await q(`INSERT INTO carto.layouts (key, positions, updated_by) VALUES ($1, $2, $3)
                     ON CONFLICT (key) DO UPDATE SET positions = CASE WHEN $4::boolean THEN $2 ELSE carto.layouts.positions || $2 END, updated_at = now(), updated_by = $3`,
                [req.params.key, pos, a.username, reset]);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    createLink: async (req, res) => {
        try {
            const a = await access(req);
            const { kind, source_id, target_id, attrs } = req.body || {};
            const rel = T.REL_MAP[kind];
            if (!rel) return res.status(400).json({ message: 'Relation inconnue' });
            const [s, t] = [await getObj(source_id), await getObj(target_id)];
            if (!s || !t) return res.status(404).json({ message: 'Objet introuvable' });
            if (!rel.from.includes(s.type) || !rel.to.includes(t.type)) return res.status(400).json({ message: `Relation « ${rel.label} » impossible entre ${s.type} et ${t.type}` });
            if (!(await canEditObject(a, s)) && !(await canEditObject(a, t))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier ces objets.' });
            if (!rel.isFlow) {
                const ex = await q(`SELECT 1 FROM carto.links WHERE kind = $1 AND source_id = $2 AND target_id = $3`, [kind, s.id, t.id]);
                if (ex.rowCount) return res.status(409).json({ message: 'Ce lien existe déjà' });
            }
            if (rel.single) await q(`DELETE FROM carto.links WHERE kind = $1 AND source_id = $2`, [kind, s.id]);
            const cleanAttrs = rel.fields ? sanitizeAttrs(rel.fields, attrs) : {};
            const r = await q(`INSERT INTO carto.links (kind, source_id, target_id, attrs, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$5) RETURNING *`,
                [kind, s.id, t.id, cleanAttrs, a.username]);
            const msg = `${rel.label} : « ${s.name} » → « ${t.name} »${cleanAttrs.name ? ' (' + cleanAttrs.name + ')' : ''}`;
            await journal(s.id, 'link', msg, a.username, null, r.rows[0].id);
            await journal(t.id, 'link', msg, a.username, null, r.rows[0].id);
            res.json(r.rows[0]);
        } catch (e) { err(res, e); }
    },

    updateLink: async (req, res) => {
        try {
            const a = await access(req);
            const l = (await q('SELECT * FROM carto.links WHERE id = $1', [req.params.id])).rows[0];
            if (!l) return res.status(404).json({ message: 'Lien introuvable' });
            const [s, t] = [await getObj(l.source_id), await getObj(l.target_id)];
            if (!(await canEditObject(a, s)) && !(await canEditObject(a, t))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier ce lien.' });
            const rel = T.REL_MAP[l.kind];
            const attrs = sanitizeAttrs(rel?.fields, req.body.attrs);
            const d = diffAttrs(l.attrs, attrs);
            await q(`UPDATE carto.links SET attrs = $1, updated_at = now(), updated_by = $2 WHERE id = $3`, [attrs, a.username, l.id]);
            await journal(s.id, 'update', `Flux « ${attrs.name || ''} » vers « ${t.name} » modifié`, a.username, d, l.id);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    deleteLink: async (req, res) => {
        try {
            const a = await access(req);
            const l = (await q('SELECT * FROM carto.links WHERE id = $1', [req.params.id])).rows[0];
            if (!l) return res.status(404).json({ message: 'Lien introuvable' });
            const [s, t] = [await getObj(l.source_id), await getObj(l.target_id)];
            if (!(await canEditObject(a, s)) && !(await canEditObject(a, t))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier ce lien.' });
            await q('DELETE FROM carto.links WHERE id = $1', [l.id]);
            const msg = `Lien supprimé — ${T.REL_MAP[l.kind]?.label || l.kind} : « ${s.name} » → « ${t.name} »`;
            await journal(s.id, 'unlink', msg, a.username, l.attrs && Object.keys(l.attrs).length ? l.attrs : null);
            await journal(t.id, 'unlink', msg, a.username);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    // ── Analyse d'impact : qui dépend (transitivement) de cet objet ? ─────────
    impact: async (req, res) => {
        try {
            const root = await getObj(req.params.id);
            if (!root) return res.status(404).json({ message: 'Objet introuvable' });
            const objs = Object.fromEntries((await q('SELECT id, type, name, archived, attrs FROM carto.objects')).rows.map((o) => [o.id, o]));
            const links = (await q('SELECT kind, source_id, target_id, attrs FROM carto.links')).rows;
            // dependents[x] = objets qui dépendent de x
            const dependents = {};
            const add = (from, to, kind) => (dependents[from] ||= []).push({ id: to, kind });
            for (const l of links) {
                const rel = T.REL_MAP[l.kind];
                if (!rel?.dependency) continue;
                const both = rel.dependency === 'both' || (rel.isFlow && l.attrs?.bidirectional);
                if (rel.dependency === 'from' || both) add(l.target_id, l.source_id, l.kind);
                if (rel.dependency === 'to' || both) add(l.source_id, l.target_id, l.kind);
            }
            const seen = new Map([[root.id, { depth: 0, via: null, kind: null }]]);
            const queue = [root.id];
            while (queue.length) {
                const cur = queue.shift();
                for (const d of dependents[cur] || []) {
                    if (seen.has(d.id) || !objs[d.id] || objs[d.id].archived) continue;
                    seen.set(d.id, { depth: seen.get(cur).depth + 1, via: cur, kind: d.kind });
                    queue.push(d.id);
                }
            }
            const impacted = [...seen.entries()].filter(([id]) => id !== root.id).map(([id, s]) => ({
                id, type: objs[id].type, name: objs[id].name, depth: s.depth, via: s.via ? objs[s.via]?.name : null, kind: s.kind,
                dict_a: Number(objs[id].attrs?.security_need_a) || 0, rto: objs[id].attrs?.rto || null,
            })).sort((x, y) => x.depth - y.depth || x.name.localeCompare(y.name));
            const appIds = impacted.filter((x) => x.type === 'application').map((x) => x.id);
            if (root.type === 'application') appIds.push(root.id);
            const entities = (await q(
                `SELECT DISTINCT e.id, e.name, l.kind FROM carto.links l JOIN carto.objects e ON e.id = l.target_id
                 WHERE l.kind IN ('utilise_par','entite_resp') AND l.source_id = ANY($1::int[]) ORDER BY e.name`, [appIds])).rows;
            res.json({ root: { id: root.id, type: root.type, name: root.name }, impacted, entities });
        } catch (e) { err(res, e); }
    },

    // ── Indicateurs (page d'accueil du module + widgets du tableau de bord DSI) ──
    stats: async (req, res) => {
        try {
            const counts = Object.fromEntries((await q(`SELECT type, COUNT(*)::int n FROM carto.objects WHERE NOT archived GROUP BY type`)).rows.map((r) => [r.type, r.n]));
            const flows = Number((await q(`SELECT COUNT(*) n FROM carto.links WHERE kind = 'flux'`)).rows[0].n);
            const apps = await appsWithCompleteness('AND NOT o.archived');
            const servers = (await q(`SELECT id, name, attrs FROM carto.objects WHERE type = 'logical_server' AND NOT archived`)).rows;
            const certs = (await q(`SELECT id, name, attrs->>'end_validity' AS fin FROM carto.objects WHERE type = 'certificate' AND NOT archived AND attrs ? 'end_validity'`)).rows;
            const now = Date.now();
            const byHosting = {}; const byBlock = {};
            const blocks = Object.fromEntries((await q(`SELECT l.source_id, b.name FROM carto.links l JOIN carto.objects b ON b.id = l.target_id WHERE l.kind = 'bloc'`)).rows.map((r) => [r.source_id, r.name]));
            for (const a of apps) {
                const h = /saas/i.test(a.attrs.type || '') ? 'SaaS' : /premise/i.test(a.attrs.type || '') ? 'On Premise' : (a.attrs.type || 'Non renseigné');
                byHosting[h] = (byHosting[h] || 0) + 1;
                const b = blocks[a.id] || 'Sans bloc'; byBlock[b] = (byBlock[b] || 0) + 1;
            }
            const obsolete = servers.filter((s) => OBSOLETE_OS.test(s.attrs.operating_system || ''));
            const last = (await q(`SELECT at, username FROM carto.imports ORDER BY at DESC LIMIT 1`)).rows[0] || null;
            const recent = (await q(`SELECT j.*, o.name AS object_name, o.type AS object_type FROM carto.journal j LEFT JOIN carto.objects o ON o.id = j.object_id
                                     WHERE j.action <> 'import' AND j.username NOT LIKE '%(Mercator)' ORDER BY j.at DESC LIMIT 15`)).rows;
            res.json({
                counts, flows,
                apps_total: apps.length,
                completeness_avg: apps.length ? Math.round(apps.reduce((s, a) => s + a.completeness, 0) / apps.length) : 0,
                apps_low: apps.filter((a) => a.completeness < 50).map((a) => ({ id: a.id, name: a.name, completeness: a.completeness, cdp: a.project_manager_name || '' })).sort((x, y) => x.completeness - y.completeness),
                apps_no_cdp: apps.filter((a) => !a.cdp).length,
                apps_no_dict: apps.filter((a) => maxDict(a.attrs) === 0).length,
                apps_critical: apps.filter((a) => maxDict(a.attrs) >= 4).length,
                apps_not_in_magapp: apps.filter((a) => !a.magapp_app_id).length,
                by_hosting: byHosting, by_block: byBlock,
                servers_total: servers.length,
                servers_obsolete: obsolete.map((s) => ({ id: s.id, name: s.name, os: s.attrs.operating_system })),
                certs_expiring: certs.filter((c) => c.fin && new Date(c.fin).getTime() - now < 60 * 864e5).map((c) => ({ ...c, expired: new Date(c.fin).getTime() < now })),
                last_import: last, recent,
            });
        } catch (e) { err(res, e); }
    },

    // GET /journal — historique global
    journalAll: async (req, res) => {
        try {
            const r = await q(`SELECT j.*, o.name AS object_name, o.type AS object_type FROM carto.journal j LEFT JOIN carto.objects o ON o.id = j.object_id ORDER BY j.at DESC LIMIT 300`);
            res.json(r.rows);
        } catch (e) { err(res, e); }
    },

    // ── MagApp ──────────────────────────────────────────────────────────────
    magappApps: async (req, res) => {
        try {
            const r = await q(`SELECT a.id, a.name, a.icon, a.url, a.project_manager_name, a.project_manager_username, a.mercator_id, c.name AS category,
                                      o.id AS carto_id
                               FROM magapp.apps a LEFT JOIN magapp.categories c ON c.id = a.category_id
                               LEFT JOIN carto.objects o ON o.magapp_app_id = a.id AND o.type = 'application'
                               ORDER BY lower(a.name)`);
            res.json(r.rows);
        } catch (e) { err(res, e); }
    },

    // POST /sync/magapp — rattache les fiches aux applications MagApp ; { create: true } crée les fiches manquantes
    syncMagapp: async (req, res) => {
        try {
            const a = await access(req);
            const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
            const mags = (await q(`SELECT id, name, description, mercator_id FROM magapp.apps`)).rows;
            const apps = (await q(`SELECT id, name, magapp_app_id, mercator_id FROM carto.objects WHERE type = 'application'`)).rows;
            const linked = new Set(apps.filter((x) => x.magapp_app_id).map((x) => x.magapp_app_id));
            let byMercator = 0, byName = 0, created = 0; const unmatched = [];
            for (const m of mags) {
                if (linked.has(m.id)) continue;
                let hit = m.mercator_id ? apps.find((x) => x.mercator_id === m.mercator_id && !x.magapp_app_id) : null;
                if (hit) byMercator++;
                else { hit = apps.find((x) => !x.magapp_app_id && norm(x.name) === norm(m.name)); if (hit) byName++; }
                if (hit) {
                    hit.magapp_app_id = m.id;
                    await q(`UPDATE carto.objects SET magapp_app_id = $1 WHERE id = $2`, [m.id, hit.id]);
                    await journal(hit.id, 'update', `Rattachée à l'application MagApp « ${m.name} »`, a.username);
                } else if (req.body?.create) {
                    const r = await q(`INSERT INTO carto.objects (type, name, attrs, magapp_app_id, created_by, updated_by, local_edit) VALUES ('application', $1, $2, $3, 'magapp', 'magapp', true) RETURNING id`,
                        [m.name, m.description ? { description: m.description } : {}, m.id]);
                    await journal(r.rows[0].id, 'create', 'Fiche créée depuis MagApp', a.username);
                    created++;
                } else unmatched.push(m.name);
            }
            res.json({ by_mercator: byMercator, by_name: byName, created, unmatched });
        } catch (e) { err(res, e); }
    },

    // ── Import Mercator ─────────────────────────────────────────────────────
    importMercator: async (req, res) => {
        try {
            const a = await access(req);
            const stats = await importMercator(a.username);
            res.json(stats);
        } catch (e) { err(res, e); }
    },

    imports: async (req, res) => {
        try { res.json((await q(`SELECT * FROM carto.imports ORDER BY at DESC LIMIT 20`)).rows); } catch (e) { err(res, e); }
    },

    // GET /export — sauvegarde complète JSON (administrateurs)
    exportAll: async (req, res) => {
        try {
            const out = {
                exported_at: new Date().toISOString(),
                objects: (await q('SELECT * FROM carto.objects ORDER BY id')).rows,
                links: (await q('SELECT * FROM carto.links ORDER BY id')).rows,
                documents: (await q('SELECT * FROM carto.documents ORDER BY id')).rows,
            };
            res.setHeader('Content-Disposition', `attachment; filename="cartographie-${new Date().toISOString().slice(0, 10)}.json"`);
            res.json(out);
        } catch (e) { err(res, e); }
    },

    // ── Documents (schémas PDF / PowerPoint / images, liens SharePoint) ────────
    documents: async (req, res) => {
        try {
            const r = await q(`SELECT d.*, o.name AS object_name, o.type AS object_type FROM carto.documents d LEFT JOIN carto.objects o ON o.id = d.object_id ORDER BY d.created_at DESC`);
            res.json(r.rows);
        } catch (e) { err(res, e); }
    },

    addDocument: async (req, res) => {
        try {
            const a = await access(req);
            const objectId = req.body.object_id ? Number(req.body.object_id) : null;
            if (objectId) {
                const o = await getObj(objectId);
                if (!o) return res.status(404).json({ message: 'Objet introuvable' });
                if (!(await canEditObject(a, o))) return res.status(403).json({ message: 'Vous ne pouvez pas ajouter de document à cet objet.' });
            } else if (!a.admin) return res.status(403).json({ message: 'Seuls les administrateurs peuvent ajouter un document général.' });
            const { category, view, description, url, doc_date } = req.body;
            let title = String(req.body.title || '').trim();
            if (!req.file && !url) return res.status(400).json({ message: 'Joignez un fichier ou indiquez un lien.' });
            if (req.file?.originalname) req.file.originalname = storage.fixUploadName(req.file.originalname);
            if (!title) title = req.file?.originalname?.replace(/\.[^.]+$/, '') || url;
            const ins = await q(
                `INSERT INTO carto.documents (object_id, title, category, view, description, url, doc_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
                [objectId, title, category || 'schema', view || null, description || null, url || null, doc_date || null, a.username]
            );
            let doc = ins.rows[0];
            if (req.file) {
                const saved = await storage.saveFile(MODULE, doc.id, req.file);
                doc = (await q(`UPDATE carto.documents SET file_path = $1, filename = $2, mimetype = $3, size = $4 WHERE id = $5 RETURNING *`,
                    [saved.dbPath, req.file.originalname, req.file.mimetype, req.file.size, doc.id])).rows[0];
                try {
                    const docsService = require('../../shared/documents.service');
                    await docsService.registerExternalUpload({
                        module: MODULE, entityType: 'document', entityId: doc.id, title, filename: saved.filename,
                        originalName: req.file.originalname, mimetype: req.file.mimetype, size: req.file.size, storageRef: saved.dbPath, uploadedBy: a.username,
                    });
                } catch (e) { /* enregistrement GED central facultatif */ }
            }
            if (objectId) await journal(objectId, 'document', `Document ajouté : ${title}`, a.username);
            res.json(doc);
        } catch (e) { err(res, e); }
    },

    serveDocument: async (req, res) => {
        try {
            const d = (await q('SELECT * FROM carto.documents WHERE id = $1', [req.params.id])).rows[0];
            if (!d || !d.file_path) return res.status(404).json({ message: 'Fichier introuvable' });
            const f = await storage.getFileForServe(d.file_path);
            if (!f) return res.status(404).json({ message: 'Fichier introuvable sur le stockage' });
            res.setHeader('Content-Type', d.mimetype || 'application/octet-stream');
            const disp = req.query.download ? 'attachment' : 'inline';
            res.setHeader('Content-Disposition', `${disp}; filename*=UTF-8''${encodeURIComponent(d.filename || 'document')}`);
            if (f.absolutePath) return res.sendFile(f.absolutePath);
            return res.send(f.buffer);
        } catch (e) { err(res, e); }
    },

    deleteDocument: async (req, res) => {
        try {
            const a = await access(req);
            const d = (await q('SELECT * FROM carto.documents WHERE id = $1', [req.params.id])).rows[0];
            if (!d) return res.status(404).json({ message: 'Document introuvable' });
            const o = d.object_id ? await getObj(d.object_id) : null;
            if (!(a.admin || (o && (await canEditObject(a, o))))) return res.status(403).json({ message: 'Vous ne pouvez pas supprimer ce document.' });
            if (d.file_path && storage.isStoragePath(d.file_path)) await storage.deleteFile(d.file_path).catch(() => {});
            await q('DELETE FROM carto.documents WHERE id = $1', [d.id]);
            if (d.object_id) await journal(d.object_id, 'document', `Document supprimé : ${d.title}`, a.username);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    // GET /version
    version: async (req, res) => {
        let h = { version: '0.1.0', date: '', releases: [] };
        try { h = JSON.parse(fs.readFileSync(path.join(__dirname, 'version-history.json'), 'utf8')); } catch (e) { /* pas d'historique généré */ }
        const a = await access(req);
        res.json({ version: h.version, date: h.date, admin: a.admin, releases: a.admin ? h.releases : [] });
    },
};
