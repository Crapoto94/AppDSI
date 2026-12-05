/**
 * Vue « Par secteur d'activité » : schémas de domaine issus des PowerPoint de la DSI.
 *
 * Les PowerPoint de la DSI ont servi de reprise initiale (ils ne sont plus modifiés) ; l'application en
 * reproduit fidèlement le rendu et en extrait la sémantique : chaque boîte est reliée
 * à une application de la carto, chaque flèche peut devenir un flux de la carto.
 * Réimporter une version modifiée du PowerPoint conserve les rattachements manuels.
 */
const { pool } = require('../../shared/database');
const storage = require('../../shared/storage');
const P = require('./carto.pptx');

const q = (sql, params) => pool.query(sql, params);
const err = (res, e, code = 500) => { console.error('[carto/secteurs]', e.message || e); return res.status(code).json({ message: e.message || String(e) }); };
const sig = (lines) => P.norm((lines || []).join(' '));

async function actorsForMatching() {
    const r = await q(`SELECT id, name FROM carto.objects WHERE NOT archived AND (type = 'entity' OR (type = 'application' AND name ~* '^\s*partena'))`);
    return r.rows;
}

async function appsForMatching() {
    const r = await q(`SELECT id, name, type, attrs->>'editor' AS editor FROM carto.objects WHERE type IN ('application','service') AND NOT archived`);
    return r.rows;
}

/**
 * Boîtes du socle présentes sur tous les schémas : annuaires et relais SMTP.
 * Les flèches qui y mènent sont des flux à part entière (identification, envoi de mails).
 */
const SOCLE = [
    { re: /^ENTRA ID|AZURE AD|AD AZURE/, type: 'annuaire', name: /^ad azure$|entra/i },
    { re: /^ACTIVE DIRECTORY/, type: 'annuaire', name: /^ad local$|active directory/i },
    { re: /^RELAIS SMTP/, type: 'module', name: /^relais smtp sophos$/i },
];
async function matchSocle(nodes) {
    const objs = (await q(`SELECT id, type, name FROM carto.objects WHERE NOT archived AND type IN ('annuaire','module')`)).rows;
    const mapping = {};
    for (const n of nodes) {
        const t = P.norm(n.lines.join(' '));
        const rule = SOCLE.find((r) => r.re.test(t));
        const o = rule && objs.find((x) => x.type === rule.type && rule.name.test(x.name));
        if (o) mapping[n.el] = o.id;
    }
    return mapping;
}
const RELAY = 'Relais SMTP de la Ville';
/** Passage par le relais SMTP de la Ville selon la fiche : true / false / null (non renseigné). */
const relayOf = (o) => (o.attrs?.mail_relay ? o.attrs.mail_relay === RELAY : null);
const isRelay = (o) => o && o.type === 'module' && /relais\s*smtp/i.test(o.name);

/**
 * Importe (ou réimporte) un fichier .pptx : une diapositive « Cartographie … » = un domaine.
 * Retourne la liste des domaines créés / mis à jour.
 */
async function importPptx(buffer, filename, username, { saveDocument = true, mimetype } = {}) {
    const parsed = P.parsePptx(buffer);
    const apps = await appsForMatching();
    const out = [];
    let documentId = null;
    const sortHint = Number((/^(\d+)/.exec(filename || '') || [])[1]);
    for (const slide of parsed.slides) {
        if (!/cartograph/i.test(slide.title)) continue; // nomenclature, pages de garde…
        const domain = P.domainOf(slide.title);
        const analysis = P.analyzeSlide(slide);
        const prev = (await q('SELECT * FROM carto.schemas WHERE domain = $1', [domain])).rows[0];

        // Rattachements : automatiques, puis reprise des choix manuels de la version précédente (par texte de boîte)
        const auto = { ...P.matchNodes(analysis.nodes, apps, domain).mapping, ...P.matchActors(analysis.nodes, await actorsForMatching()).mapping, ...(await matchSocle(analysis.nodes)) };
        const mapping = {};
        for (const [el, id] of Object.entries(auto)) mapping[el] = { object_id: id };
        const overrides = {};
        if (prev) {
            for (const [k, v] of Object.entries(prev.overrides || {})) if (/^[nf]\d+$/.test(k)) overrides[k] = v;
            for (const [k, v] of Object.entries(prev.mapping || {})) if (/^n\d+$/.test(k)) mapping[k] = v;
            const prevBySig = new Map(prev.analysis.nodes.map((n) => [sig(n.lines), n.el]));
            for (const n of analysis.nodes) {
                const old = prevBySig.get(sig(n.lines));
                if (!old) continue;
                if (prev.mapping[old]?.manual) mapping[n.el] = prev.mapping[old];
                if (prev.overrides[old]) overrides[n.el] = prev.overrides[old];
            }
        }

        if (saveDocument && documentId === null) {
            const ins = await q(`INSERT INTO carto.documents (title, category, view, description, created_by, doc_date) VALUES ($1,'schema','secteur',$2,$3,now()) RETURNING id`,
                [slide.title, `Schéma source de la vue « Par secteur d'activité » (${filename})`, username]);
            documentId = ins.rows[0].id;
            const saved = await storage.saveFile('carto', documentId, { buffer, originalname: filename });
            await q('UPDATE carto.documents SET file_path=$1, filename=$2, mimetype=$3, size=$4 WHERE id=$5',
                [saved.dbPath, filename, mimetype || 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer.length, documentId]);
        }

        const row = (await q(
            `INSERT INTO carto.schemas (domain, title, sort, slide, analysis, mapping, overrides, document_id, source_file, imported_by, updated_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
             ON CONFLICT (domain) DO UPDATE SET title=EXCLUDED.title, sort=COALESCE(EXCLUDED.sort, carto.schemas.sort), slide=EXCLUDED.slide, analysis=EXCLUDED.analysis,
               mapping=EXCLUDED.mapping, overrides=EXCLUDED.overrides, document_id=COALESCE(EXCLUDED.document_id, carto.schemas.document_id),
               source_file=EXCLUDED.source_file, imported_at=now(), imported_by=EXCLUDED.imported_by, updated_at=now(), updated_by=EXCLUDED.updated_by
             RETURNING id, domain`,
            [domain, slide.title, Number.isFinite(sortHint) ? sortHint : (prev?.sort ?? 0), { width: slide.width, height: slide.height, elements: slide.elements },
                analysis, mapping, overrides, documentId, filename, username]
        )).rows[0];
        await q(`INSERT INTO carto.journal (action, message, username) VALUES ('import', $1, $2)`,
            [`Schéma de domaine « ${domain} » ${prev ? 'mis à jour' : 'importé'} depuis ${filename} (${analysis.nodes.length} boîtes, ${analysis.flows.length} flux, ${Object.keys(mapping).length} rattachées)`, username]);
        out.push({ id: row.id, domain, created: !prev, nodes: analysis.nodes.length, flows: analysis.flows.length, mapped: Object.keys(mapping).length });
    }
    return out;
}

// ── Modèle effectif d'un schéma (dessin PowerPoint + modifications faites dans l'application) ──
const NON_APP_CATEGORIES = ['transverse', 'exterieur'];
const HOSTING = (t) => (/premise/i.test(t || '') ? 'onprem' : /saas|h[ée]berg|iaas|paas|mutualis/i.test(t || '') ? 'saas' : null);
const ZONE_LABEL = { saas: 'SI externe (SaaS / IaaS)', onprem: 'SI interne (on premise)', externe: 'Périmètre externe' };

function effectiveNodes(s) {
    const ov = s.overrides || {};
    const bands = s.analysis.bands || P.bandsOf(s.slide);
    const out = [];
    for (const n of s.analysis.nodes) {
        const o = ov[n.el] || {};
        if (o.hidden) continue;
        const cy = n.box[1] + (o.dy || 0) + n.box[3] / 2;
        out.push({ ...n, lines: o.lines || n.lines, category: o.category || n.category, zone: P.zoneOf(bands, cy),
            internet: o.internet ?? !!n.internet, smtp: o.smtp ?? !!n.smtp });
    }
    for (const [k, o] of Object.entries(ov)) {
        if (!k.startsWith('n') || !o.added || o.hidden) continue;
        out.push({ el: k, lines: o.lines || ['?'], category: o.category || 'sujet', zone: P.zoneOf(bands, (o.y || 0) + (o.h || 50) / 2), box: [o.x, o.y, o.w, o.h], added: true,
            internet: !!o.internet, smtp: !!o.smtp });
    }
    return out;
}
/** Boîte représentant un logiciel du domaine (hors socle, partenaires et renvois « Voir … »). */
const isAppNode = (n) => n.zone !== 'externe' && !NON_APP_CATEGORIES.includes(n.category) && !n.ref_domain;

/**
 * Contrôle de cohérence d'un schéma avec les données de la cartographie :
 * boîtes non rattachées, hébergement (zone du schéma ↔ fiche), flux dessinés absents
 * des données et flux des données absents du dessin.
 */
function coherenceOf(s, objs, links, refs) {
    const nodes = effectiveNodes(s);
    const objOf = (el) => (s.mapping[el] ? objs.get(s.mapping[el].object_id) : null);
    const unmapped = nodes.filter((n) => isAppNode(n) && !objOf(n.el)).map((n) => ({ el: n.el, name: n.lines[0], soft: n.lines[1] || '' }));
    const actorsUnmapped = nodes.filter((n) => n.zone === 'externe' && !objOf(n.el)).map((n) => ({ el: n.el, name: n.lines.join(' ') }));
    const hosting = [], exposure = [], smtp = [], smtpVerify = [];
    for (const n of nodes) {
        const o = objOf(n.el);
        if (!o || o.type !== 'application' || !isAppNode(n) || n.zone === 'externe') continue;
        // un composant d'écosystème sans hébergement renseigné hérite de celui de l'application socle
        const root = !HOSTING(o.attrs?.type) && refs.ecoOf.get(o.id) ? objs.get(refs.ecoOf.get(o.id)) : null;
        const hostType = o.attrs?.type || root?.attrs?.type || null;
        const h = HOSTING(hostType);
        if (h !== n.zone) hosting.push({ el: n.el, object_id: o.id, name: o.name, zone: n.zone, zone_label: ZONE_LABEL[n.zone], carto: root ? `${hostType || 'non renseigné'} (hérité de ${root.name})` : hostType });
        const ext = /externe/i.test(o.attrs?.external || '');
        // le badge reverse proxy ne concerne que le SI interne (un SaaS est par nature accessible depuis Internet)
        if (n.zone === 'onprem' && n.internet !== ext) exposure.push({ el: n.el, object_id: o.id, name: o.name, schema: n.internet, carto: o.attrs?.external || null });
        // badge SMTP = passe par le relais de la Ville ; le service « Envoi mail » des données dit seulement que l'appli envoie des mails
        const relay = relayOf(o), sends = refs.smtpApps.has(o.id);
        if (relay === true && !n.smtp) smtp.push({ el: n.el, object_id: o.id, name: o.name, schema: false, relay, sends });
        else if (relay === false && n.smtp) smtp.push({ el: n.el, object_id: o.id, name: o.name, schema: true, relay, sends });
        else if (relay === null && n.smtp) smtp.push({ el: n.el, object_id: o.id, name: o.name, schema: true, relay, sends });
        else if (relay === null && sends) smtpVerify.push({ el: n.el, object_id: o.id, name: o.name, schema: false, relay, sends, verify: true });
    }
    const byObj = new Map();
    for (const n of nodes) { const o = objOf(n.el); if (o) (byObj.get(o.id) || byObj.set(o.id, []).get(o.id)).push(n.el); }
    const visible = new Set(nodes.map((n) => n.el));
    const flows = resolvedFlows(s).filter((f) => visible.has(f.from) && visible.has(f.to));
    // les échanges internes à un écosystème (ex. CONCERTO OPUS et ses modules) n'ont pas à être dessinés
    const eco = (id) => refs.ecoOf.get(id) || id;
    const fluxLinks = links.filter((l) => byObj.has(l.source_id) && byObj.has(l.target_id) && l.source_id !== l.target_id && eco(l.source_id) !== eco(l.target_id));
    // une flèche vers le relais SMTP est portée dans les données par l'envoi de mails (application → service « Envoi mail » → relais)
    const viaRelay = (a, b) => (isRelay(objs.get(a)) && refs.smtpApps.has(b)) || (isRelay(objs.get(b)) && refs.smtpApps.has(a));
    const hasData = (a, b) => viaRelay(a, b) || fluxLinks.some((l) => (l.source_id === a && l.target_id === b) || (l.source_id === b && l.target_id === a));
    const drawnNotInData = flows.filter((f) => !hasData(f.source_id, f.target_id)).map((f) => ({ el: f.el, from: f.from, to: f.to, source_id: f.source_id, target_id: f.target_id, label: f.label || '', mode: f.mode }));
    const drawnPairs = flows.map((f) => [f.source_id, f.target_id]);
    const dataNotDrawn = fluxLinks.filter((l) => !drawnPairs.some(([a, b]) => (a === l.source_id && b === l.target_id) || (a === l.target_id && b === l.source_id)))
        .map((l) => ({ link_id: l.id, source_id: l.source_id, target_id: l.target_id, from: byObj.get(l.source_id)[0], to: byObj.get(l.target_id)[0], name: l.attrs?.name || '', bidirectional: !!l.attrs?.bidirectional }));
    const apps = nodes.filter(isAppNode).length;
    return { apps, mapped: apps - unmapped.length, unmapped, actorsUnmapped, hosting, exposure, smtp, smtpVerify, drawnNotInData, dataNotDrawn, objects: [...byObj.keys()] };
}

async function loadRefs() {
    const objs = new Map((await q(`SELECT id, type, name, attrs, archived FROM carto.objects WHERE NOT archived`)).rows.map((o) => [o.id, o]));
    const links = (await q(`SELECT id, source_id, target_id, attrs FROM carto.links WHERE kind = 'flux'`)).rows;
    // applications qui envoient des mails par un relais SMTP : application → service « Envoi mail » → module « Relais SMTP »
    const smtpApps = new Set((await q(`
        SELECT DISTINCT e.source_id AS id FROM carto.links e JOIN carto.objects sv ON sv.id = e.target_id
        WHERE e.kind = 'expose' AND (sv.name ILIKE 'envoi mail%' OR EXISTS (
            SELECT 1 FROM carto.links c JOIN carto.objects m ON m.id = c.target_id WHERE c.kind = 'compose' AND c.source_id = sv.id AND m.name ILIKE 'relais smtp%'))`)).rows.map((r) => r.id));
    // services « Envoi mail <Application> » reliés au relais mais exposés par aucune application (lien perdu à l'import Mercator) :
    // l'application est reconnue par son nom
    const orphans = (await q(`SELECT sv.name FROM carto.objects sv WHERE sv.type = 'service' AND NOT sv.archived AND sv.name ~* '^envoi mails?\\s+\\S'
        AND NOT EXISTS (SELECT 1 FROM carto.links e WHERE e.kind = 'expose' AND e.target_id = sv.id)`)).rows;
    const compact = (x) => P.norm(x).replace(/\s+/g, '');
    for (const sv of orphans) {
        const key = compact(sv.name.replace(/^envoi mails?\s+/i, ''));
        for (const o of objs.values()) if (o.type === 'application' && key.length >= 4 && (compact(o.name) === key || compact(o.name).startsWith(key))) smtpApps.add(o.id);
    }
    // écosystèmes : composant → application socle
    const ecoOf = new Map((await q(`SELECT source_id, target_id FROM carto.links WHERE kind = 'ecosysteme'`)).rows.map((r) => [r.source_id, r.target_id]));
    return { objs, links, refs: { smtpApps, ecoOf } };
}

/** Flux du schéma dont les deux extrémités sont rattachées à des objets applicatifs. */
function resolvedFlows(s) {
    const obj = (el) => s.mapping[el]?.object_id || null;
    const ov = s.overrides || {};
    const hiddenNode = (el) => ov[el]?.hidden;
    const flows = [
        ...s.analysis.flows.filter((f) => !ov[f.el]?.hidden).map((f) => ({ ...f, label: ov[f.el]?.label ?? f.label, mode: ov[f.el]?.mode || f.mode })),
        ...Object.entries(ov).filter(([k, v]) => k.startsWith('f') && v.added && !v.hidden).map(([k, v]) => ({ el: k, from: v.from, to: v.to, label: v.label, mode: v.mode || 'unidirectionnel' })),
    ].filter((f) => !hiddenNode(f.from) && !hiddenNode(f.to));
    return flows.map((f) => ({ ...f, source_id: obj(f.from), target_id: obj(f.to) })).filter((f) => f.source_id && f.target_id && f.source_id !== f.target_id);
}

/** Relance le rapprochement automatique (les rattachements manuels sont conservés). */
async function rematch(username, id = null) {
    const apps = await appsForMatching();
    const actors = await actorsForMatching();
    const rows = (await q(`SELECT id, domain, analysis, mapping FROM carto.schemas ${id ? 'WHERE id = $1' : ''}`, id ? [id] : [])).rows;
    const out = [];
    for (const s of rows) {
        const auto = { ...P.matchNodes(s.analysis.nodes, apps, s.domain).mapping, ...P.matchActors(s.analysis.nodes, actors).mapping, ...(await matchSocle(s.analysis.nodes)) };
        const mapping = {};
        for (const [el, m] of Object.entries(s.mapping || {})) if (m.manual) mapping[el] = m;
        for (const [el, oid] of Object.entries(auto)) if (!mapping[el]) mapping[el] = { object_id: oid };
        await q('UPDATE carto.schemas SET mapping = $1, updated_at = now(), updated_by = $2 WHERE id = $3', [mapping, username, s.id]);
        out.push({ domain: s.domain, before: Object.keys(s.mapping || {}).length, after: Object.keys(mapping).length });
    }
    return out;
}

module.exports = {
    importPptx, rematch,

    rematchRoute: async (req, res) => {
        try { res.json(await rematch(req.user?.username || 'inconnu')); }
        catch (e) { err(res, e); }
    },

    categories: (req, res) => res.json(P.CATEGORIES),

    /** Cohérence de l'ensemble des schémas de domaine avec la cartographie. */
    coherence: async (req, res) => {
        try {
            const { objs, links, refs } = await loadRefs();
            const rows = (await q('SELECT * FROM carto.schemas ORDER BY sort, domain')).rows;
            const seen = new Map();
            const domains = rows.map((s) => {
                const c = coherenceOf(s, objs, links, refs);
                for (const id of c.objects) (seen.get(id) || seen.set(id, []).get(id)).push(s.domain);
                return { id: s.id, domain: s.domain, apps: c.apps, mapped: c.mapped, unmapped: c.unmapped.length, actors: c.actorsUnmapped.length, hosting: c.hosting.length, exposure: c.exposure.length, smtp: c.smtp.length, smtpVerify: c.smtpVerify.length, drawnNotInData: c.drawnNotInData.length, dataNotDrawn: c.dataNotDrawn.length };
            });
            const absent = [...objs.values()].filter((o) => o.type === 'application' && !seen.has(o.id) && !/^partena/i.test(o.name) && !/d[ée]commission/i.test(o.attrs?.lifecycle || ''))
                .map((o) => ({ id: o.id, name: o.name, hosting: o.attrs?.type || null })).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
            const hostingUnknown = [...seen.keys()].map((id) => objs.get(id)).filter((o) => o && o.type === 'application' && !HOSTING(o.attrs?.type)).length;
            res.json({ domains, absent, hostingUnknown, total_apps: [...objs.values()].filter((o) => o.type === 'application').length, on_schemas: seen.size });
        } catch (e) { err(res, e); }
    },

    /**
     * Aligne une fiche sur le schéma : hébergement (zone SI interne / externe), exposition Internet
     * (badge reverse proxy) ou envoi de mails par le relais SMTP (badge SMTP).
     */
    fixObject: async (req, res, ctrl) => {
        try {
            const a = await ctrl.access(req);
            const o = (await q('SELECT * FROM carto.objects WHERE id = $1', [req.body.object_id])).rows[0];
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            if (!(await ctrl.canEditObject(a, o))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier cette application.' });
            const { field, value } = req.body;
            if (field === 'type' || field === 'external') {
                const allowed = field === 'type' ? ['On Premise', 'SaaS', 'Hébergé (IaaS/PaaS)', 'Mutualisé (syndicat)'] : ['Interne', 'Externe', 'Interne et Externe'];
                if (!allowed.includes(value)) return res.status(400).json({ message: 'Valeur non autorisée' });
                const attrs = { ...(o.attrs || {}), [field]: value };
                await q('UPDATE carto.objects SET attrs = $1, updated_at = now(), updated_by = $2, local_edit = true WHERE id = $3', [attrs, a.username, o.id]);
                await ctrl.journal(o.id, 'update', `${field === 'type' ? 'Hébergement' : 'Exposition'} aligné(e) sur le schéma de domaine : ${o.attrs?.[field] || 'non renseigné'} → ${value}`, a.username, { [field]: { avant: o.attrs?.[field] || null, apres: value } });
                return res.json({ ok: true });
            }
            if (field === 'mail_relay') {
                const allowed = [RELAY, "Envoi par l'éditeur (hors relais)", "N'envoie pas de mails"];
                if (!allowed.includes(value)) return res.status(400).json({ message: 'Valeur non autorisée' });
                await q('UPDATE carto.objects SET attrs = attrs || jsonb_build_object(\'mail_relay\', $1::text), updated_at = now(), updated_by = $2, local_edit = true WHERE id = $3', [value, a.username, o.id]);
                await ctrl.journal(o.id, 'update', `Envoi de mails : ${o.attrs?.mail_relay || 'non renseigné'} → ${value}`, a.username, { mail_relay: { avant: o.attrs?.mail_relay || null, apres: value } });
                return res.json({ ok: true });
            }
            if (field === 'smtp' && value === true) {
                await q('UPDATE carto.objects SET attrs = attrs || jsonb_build_object(\'mail_relay\', $1::text) WHERE id = $2', [RELAY, o.id]);
                // rattache l'application à son service « Envoi mail <application> » s'il existe, sinon au service générique « Envoi mail »
                const sv = (await q(`SELECT id FROM carto.objects WHERE type = 'service' AND NOT archived AND (lower(name) = 'envoi mail' OR lower(name) IN (lower('Envoi mail ' || $1), lower('Envoi mails ' || $1)))
                    ORDER BY lower(name) = 'envoi mail' LIMIT 1`, [o.name])).rows[0];
                if (!sv) return res.status(404).json({ message: 'Service « Envoi mail » introuvable dans la cartographie.' });
                const ex = await q(`SELECT 1 FROM carto.links WHERE kind = 'expose' AND source_id = $1 AND target_id = $2`, [o.id, sv.id]);
                if (!ex.rowCount) await q(`INSERT INTO carto.links (kind, source_id, target_id, created_by, updated_by) VALUES ('expose', $1, $2, $3, $3)`, [o.id, sv.id, a.username]);
                await ctrl.journal(o.id, 'link', 'Envoi de mails par le relais SMTP (aligné sur le schéma de domaine)', a.username);
                return res.json({ ok: true });
            }
            res.status(400).json({ message: 'Correction non prise en charge' });
        } catch (e) { err(res, e); }
    },

    list: async (req, res) => {
        try {
            const r = await q(`SELECT id, domain, title, sort, source_file, document_id, imported_at, imported_by, updated_at, updated_by,
                jsonb_array_length(analysis->'nodes') AS nodes, jsonb_array_length(analysis->'flows') AS flows,
                (SELECT count(*) FROM jsonb_object_keys(mapping))::int AS mapped
                FROM carto.schemas ORDER BY sort, domain`);
            res.json(r.rows);
        } catch (e) { err(res, e); }
    },

    get: async (req, res) => {
        try {
            const s = (await q('SELECT * FROM carto.schemas WHERE id = $1', [req.params.id])).rows[0];
            if (!s) return res.status(404).json({ message: 'Schéma introuvable' });
            // flux déjà présents dans la carto entre les objets rattachés
            const ids = [...new Set(Object.values(s.mapping).map((m) => m.object_id))];
            const fl = ids.length ? (await q(`SELECT id, source_id, target_id, attrs FROM carto.links WHERE kind='flux' AND source_id = ANY($1::int[]) AND target_id = ANY($1::int[])`, [ids])).rows : [];
            const free = effectiveNodes(s).filter((n) => !s.mapping[n.el]);
            const sugg = { ...P.matchNodes(free, await appsForMatching(), s.domain).suggestions, ...P.matchActors(free, await actorsForMatching()).suggestions };
            const { objs, links, refs } = await loadRefs();
            if (!s.analysis.bands) s.analysis.bands = P.bandsOf(s.slide);
            res.json({ ...s, carto_flows: fl, suggestions: sugg, coherence: coherenceOf(s, objs, links, refs), smtp_apps: [...refs.smtpApps], ecosystems: Object.fromEntries(refs.ecoOf) });
        } catch (e) { err(res, e); }
    },

    import: async (req, res) => {
        try {
            const files = req.files || (req.file ? [req.file] : []);
            if (!files.length) return res.status(400).json({ message: 'Joignez un ou plusieurs fichiers PowerPoint (.pptx).' });
            const username = req.user?.username || 'inconnu';
            const results = [];
            for (const f of files) {
                const name = storage.fixUploadName(f.originalname);
                if (!/\.pptx$/i.test(name)) { results.push({ file: name, error: 'Format non pris en charge (.pptx attendu)' }); continue; }
                try { results.push({ file: name, domains: await importPptx(f.buffer, name, username, { mimetype: f.mimetype }) }); }
                catch (e) { results.push({ file: name, error: e.message }); }
            }
            res.json(results);
        } catch (e) { err(res, e); }
    },

    /**
     * Modifie un élément du schéma :
     *  - object_id : rattache la boîte à un objet de la carto (null = détacher) ;
     *  - override  : surcharge de la boîte ou du flux (catégorie, déplacement dx/dy, texte, masquage),
     *                ou boîte / flux ajouté dans l'application (clé « n… » / « f… ») ; null = retour à l'original.
     */
    updateNode: async (req, res, access) => {
        try {
            const a = await access(req);
            if (!a.admin && a.cdpApps.size === 0) return res.status(403).json({ message: 'Réservé à la DSI.' });
            const s = (await q('SELECT * FROM carto.schemas WHERE id = $1', [req.params.id])).rows[0];
            if (!s) return res.status(404).json({ message: 'Schéma introuvable' });
            const el = String(req.params.el);
            const known = s.analysis.nodes.some((n) => n.el === el) || s.analysis.flows.some((f) => f.el === el) || /^[nf]\d+$/.test(el);
            if (!known) return res.status(404).json({ message: 'Élément introuvable' });
            const mapping = { ...s.mapping }, overrides = { ...s.overrides };
            if ('object_id' in req.body) {
                if (req.body.object_id) mapping[el] = { object_id: Number(req.body.object_id), manual: true };
                else delete mapping[el];
            }
            if ('override' in req.body) {
                const o = req.body.override;
                if (o && typeof o === 'object') {
                    const clean = {};
                    for (const k of ['category', 'hidden', 'added', 'mode', 'label', 'from', 'to', 'internet', 'smtp']) if (o[k] !== undefined && o[k] !== null && o[k] !== '') clean[k] = o[k];
                    for (const k of ['dx', 'dy', 'x', 'y', 'w', 'h']) if (Number.isFinite(Number(o[k])) && o[k] !== null && o[k] !== '') clean[k] = Math.round(Number(o[k]) * 10) / 10;
                    if (Array.isArray(o.lines)) clean.lines = o.lines.map((l) => String(l)).filter((l) => l.trim()).slice(0, 8);
                    overrides[el] = clean;
                } else {
                    delete overrides[el];
                    if (/^[nf]\d+$/.test(el)) delete mapping[el];
                }
            }
            const r = await q('UPDATE carto.schemas SET mapping=$1, overrides=$2, updated_at=now(), updated_by=$3 WHERE id=$4 RETURNING mapping, overrides',
                [mapping, overrides, a.username, s.id]);
            res.json(r.rows[0]);
        } catch (e) { err(res, e); }
    },

    /** Crée les acteurs (entités externes) des boîtes du périmètre externe non rattachées, et les rattache. */
    createActors: async (req, res) => {
        try {
            const s = (await q('SELECT * FROM carto.schemas WHERE id = $1', [req.params.id])).rows[0];
            if (!s) return res.status(404).json({ message: 'Schéma introuvable' });
            const username = req.user?.username || 'inconnu';
            const only = Array.isArray(req.body?.els) ? new Set(req.body.els) : null;
            const mapping = { ...s.mapping };
            let created = 0, linked = 0;
            for (const n of effectiveNodes(s)) {
                if (n.zone !== 'externe' || mapping[n.el] || (only && !only.has(n.el))) continue;
                const name = n.lines.join(' ').replace(/\s+/g, ' ').trim();
                let e = (await q(`SELECT id FROM carto.objects WHERE type = 'entity' AND NOT archived AND lower(name) = lower($1) LIMIT 1`, [name])).rows[0];
                if (!e) {
                    e = (await q(`INSERT INTO carto.objects (type, name, attrs, created_by, updated_by, local_edit) VALUES ('entity', $1, $2, $3, $3, true) RETURNING id`,
                        [name, { entity_type: P.actorKind(n.lines), is_external: true, description: `Acteur du périmètre externe (schéma « ${s.domain} »).` }, username])).rows[0];
                    await q(`INSERT INTO carto.journal (object_id, action, message, username) VALUES ($1, 'create', $2, $3)`, [e.id, `Acteur créé depuis le schéma « ${s.domain} »`, username]);
                    created++;
                } else linked++;
                mapping[n.el] = { object_id: e.id, manual: true };
            }
            await q('UPDATE carto.schemas SET mapping = $1, updated_at = now(), updated_by = $2 WHERE id = $3', [mapping, username, s.id]);
            res.json({ created, linked });
        } catch (e) { err(res, e); }
    },

    /** Crée dans la carto les flux dessinés sur le schéma qui n'y figurent pas encore. */
    syncFlows: async (req, res) => {
        try {
            const s = (await q('SELECT * FROM carto.schemas WHERE id = $1', [req.params.id])).rows[0];
            if (!s) return res.status(404).json({ message: 'Schéma introuvable' });
            const username = req.user?.username || 'inconnu';
            let created = 0, existing = 0;
            const relays = new Set((await q(`SELECT id FROM carto.objects WHERE type = 'module' AND name ILIKE 'relais smtp%'`)).rows.map((r) => r.id));
            for (const f of resolvedFlows(s)) {
                if (relays.has(f.source_id) || relays.has(f.target_id)) continue; // envoi de mails : déclaré par le badge SMTP / « Déclarer dans la fiche »
                const pairs = f.mode === 'bidirectionnel' ? [[f.source_id, f.target_id], [f.target_id, f.source_id]] : [[f.source_id, f.target_id]];
                const ex = await q(`SELECT 1 FROM carto.links WHERE kind='flux' AND ((source_id=$1 AND target_id=$2) OR (source_id=$2 AND target_id=$1)) LIMIT 1`, pairs[0]);
                if (ex.rowCount) { existing++; continue; }
                const attrs = {
                    name: f.label || (f.mode === 'identification' ? 'Authentification' : ''),
                    description: `Flux ${f.mode} dessiné sur le schéma du domaine « ${s.domain} ».`,
                    protocol: f.mode === 'identification' ? 'LDAP' : f.mode === 'manuel' ? 'Manuel' : undefined,
                    bidirectional: f.mode === 'bidirectionnel' || undefined,
                    source_schema: s.domain,
                };
                Object.keys(attrs).forEach((k) => attrs[k] === undefined && delete attrs[k]);
                const l = await q(`INSERT INTO carto.links (kind, source_id, target_id, attrs, created_by, updated_by) VALUES ('flux',$1,$2,$3,$4,$4) RETURNING id`, [pairs[0][0], pairs[0][1], attrs, username]);
                await q(`INSERT INTO carto.journal (object_id, link_id, action, message, username) VALUES ($1,$2,'link',$3,$4)`,
                    [pairs[0][0], l.rows[0].id, `Flux créé depuis le schéma « ${s.domain} »${attrs.name ? ' : ' + attrs.name : ''}`, username]);
                created++;
            }
            res.json({ created, existing });
        } catch (e) { err(res, e); }
    },

    /**
     * Crée un domaine vierge (ex. « DSI ») : bandeaux périmètre externe / SI externes / SI interne,
     * les logiciels y sont ensuite placés depuis l'application.
     */
    create: async (req, res) => {
        try {
            const domain = String(req.body?.domain || '').replace(/\s+/g, ' ').trim();
            if (!domain || domain.length > 80) return res.status(400).json({ message: 'Nom de domaine invalide.' });
            if ((await q('SELECT 1 FROM carto.schemas WHERE lower(domain) = lower($1)', [domain])).rowCount) return res.status(409).json({ message: 'Ce domaine existe déjà.' });
            const username = req.user?.username || 'inconnu';
            const W = 891, H = 630, perimeterTop = 105, onpremTop = 255, bottom = 590;
            const txt = (t, sz, extra = {}) => ({ paras: [{ algn: extra.algn || 'l', runs: [{ t, sz, b: !!extra.b, color: extra.color || '#000000' }] }], anchor: 'ctr', vert: extra.vert, wrap: true, ins: [4, 2, 4, 2] });
            const elements = [
                { id: 'b1', kind: 'shape', geom: 'rect', x: 22, y: perimeterTop, w: 845, h: onpremTop - perimeterTop, fill: { type: 'solid', color: '#DBEEF4', alpha: 1 }, line: { color: '#000000', width: 0.75, dash: 'dash' } },
                { id: 'b2', kind: 'shape', geom: 'rect', x: 22, y: onpremTop, w: 845, h: bottom - onpremTop, fill: { type: 'solid', color: '#EFE6D2', alpha: 1 }, line: { color: '#000000', width: 0.75, dash: 'dash' } },
                { id: 't0', kind: 'shape', geom: 'rect', x: 40, y: 10, w: 760, h: 34, text: txt(`Cartographie Domaine « ${domain} »`, 20) },
                { id: 't1', kind: 'shape', geom: 'rect', x: 866, y: 20, w: 22, h: 80, text: txt('Périmètre externe', 8, { vert: 'vert', algn: 'ctr', color: '#7F7F7F' }) },
                { id: 't2', kind: 'shape', geom: 'rect', x: 866, y: perimeterTop, w: 22, h: onpremTop - perimeterTop, text: txt('SI externes', 8, { vert: 'vert', algn: 'ctr', color: '#7F7F7F' }) },
                { id: 't3', kind: 'shape', geom: 'rect', x: 866, y: onpremTop, w: 22, h: bottom - onpremTop, text: txt('SI interne', 8, { vert: 'vert', algn: 'ctr', color: '#7F7F7F' }) },
                { id: 't4', kind: 'shape', geom: 'rect', x: 22, y: bottom + 6, w: 400, h: 16, text: txt('Domaine créé dans AppDSI (sans PowerPoint source)', 7, { color: '#7F7F7F' }) },
            ];
            const sort = Number((await q('SELECT COALESCE(max(sort), 0) + 1 AS n FROM carto.schemas')).rows[0].n);
            const row = (await q(`INSERT INTO carto.schemas (domain, title, sort, slide, analysis, mapping, overrides, source_file, imported_by, updated_by)
                VALUES ($1, $2, $3, $4, $5, '{}', '{}', NULL, $6, $6) RETURNING id, domain`,
                [domain, `Cartographie Domaine « ${domain} »`, sort, { width: W, height: H, elements }, { nodes: [], flows: [], bands: { perimeterTop, onpremTop } }, username])).rows[0];
            await q(`INSERT INTO carto.journal (action, message, username) VALUES ('create', $1, $2)`, [`Domaine « ${domain} » créé dans la vue par secteur d'activité`, username]);
            res.json(row);
        } catch (e) { err(res, e); }
    },

    remove: async (req, res) => {
        try {
            await q('DELETE FROM carto.schemas WHERE id = $1', [req.params.id]);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },
};
