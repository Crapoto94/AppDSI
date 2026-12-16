/**
 * Chatbot data.gouv : question en français → jeu de données → requête tabulaire → résultat à représenter.
 *
 * Étapes (pensées pour la vitesse) :
 *  1. candidats : recherche plein texte dans le cache local du catalogue (aucun appel réseau) ;
 *     repli sur la recherche du MCP si le cache ne trouve rien ;
 *  2. choix du jeu : modèle « rapide » (sauté si la question prolonge le jeu en cours et qu'un seul candidat ressort) ;
 *  3. ressources du jeu (MCP, en cache) puis profil des colonnes (API tabulaire, en cache) ;
 *  4. requête : modèle « expert », qui produit une requête agrégée exécutée en un seul appel à l'API tabulaire ;
 *  5. représentation : celle demandée dans la question, sinon on la demande avec des propositions
 *     adaptées à la forme des données (les données sont déjà là : le choix s'affiche sans nouvelle requête).
 */
const catalog = require('./catalog');
const mcp = require('./mcp');
const ai = require('./ai');
const territory = require('./territory');

const TABULAR_FORMATS = /^(csv|xlsx|xls|ods|csv\.gz|tsv)$/i;

/** Représentation explicitement demandée dans la question. */
function askedRepresentation(q) {
    const s = String(q || '').toLowerCase();
    if (/camembert|secteurs?\b|donut|anneau|\bpie\b/.test(s)) return 'pie';
    if (/histogramme|barres?\b|bâtons?|batons?/.test(s)) return 'bar';
    if (/courbe|\bligne\b|graphique linéaire|lineaire|linéaire/.test(s)) return 'line';
    if (/tableau|\btable\b/.test(s)) return 'table';
    if (/\bliste\b|lister|énumère|enumere/.test(s)) return 'list';
    if (/\bchiffre\b|un nombre|valeur seule/.test(s)) return 'number';
    return null;
}

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('fr-FR') : 'date inconnue');
const FRESH_LABEL = {
    a_jour: 'à jour', en_retard: 'en retard sur sa fréquence de mise à jour', perimee: 'nettement en retard (données peut-être périmées)',
    recente: 'mise à jour dans l’année', ancienne: 'pas mise à jour depuis plus d’un an', tres_ancienne: 'pas mise à jour depuis plus de trois ans', inconnue: 'fraîcheur inconnue',
};

function freshnessNote(ds, cat) {
    const f = ds.freshness || catalog.freshness(ds);
    const cached = cat?.last_refresh?.finished_at ? ` · liste des jeux mise en cache le ${fmtDate(cat.last_refresh.finished_at)}` : '';
    return `Données « ${ds.title} » (${ds.organization || 'producteur inconnu'}) mises à jour le ${fmtDate(ds.last_modified)}, fréquence ${f.frequency_label} : ${FRESH_LABEL[f.level] || f.level}${cached}.`;
}

/** Jeux candidats pour la question (cache local, puis MCP). */
async function findCandidates(question, current, terr) {
    const local = await catalog.search(question, { limit: 12, territory: terr }).catch(() => ({ items: [] }));
    let items = local.items.filter((d) => !d.resources_formats || /csv|xls|ods/i.test(d.resources_formats)).slice(0, 8);
    if (!items.length) {
        // Repli sur la recherche du MCP ; avec un territoire, on l'ajoute aux mots-clés.
        const words = terr ? `${question} ${territory.TERRITORIES[terr].mcpWords}` : question;
        const viaMcp = await mcp.searchDatasets(words, 6).catch(() => []);
        items = (await Promise.all(viaMcp.map(async (d) => (await catalog.get(d.id)) || { ...d, freshness: catalog.freshness({}) }))).filter(Boolean);
    }
    if (current?.dataset_id && !items.some((d) => d.id === current.dataset_id)) {
        const cur = await catalog.get(current.dataset_id).catch(() => null);
        if (cur) items.unshift(cur);
    }
    return items;
}

const brief = (d, i) => `${i + 1}. id=${d.id} | ${d.title} | ${d.organization || '?'} | maj ${d.last_modified ? String(d.last_modified).slice(0, 10) : '?'} | formats ${d.resources_formats || '?'} | ${String(d.description_short || '').replace(/\s+/g, ' ').slice(0, 160)}`;

async function chooseDataset(question, candidates, history, current) {
    const prev = current?.dataset_id ? `Jeu utilisé pour la question précédente : id=${current.dataset_id}.` : '';
    const hist = (history || []).slice(-4).map((h) => `- ${h.question}${h.dataset ? ` (jeu : ${h.dataset})` : ''}`).join('\n');
    const prompt = `Tu aides un agent d'une mairie à trouver un jeu de données open data sur data.gouv.fr.
Question : « ${question} »
${hist ? `Questions précédentes :\n${hist}\n` : ''}${prev}
Jeux candidats :
${candidates.map(brief).join('\n')}

Choisis le jeu le plus adapté pour répondre avec des données chiffrées ou une liste. Si la question prolonge la précédente, garde le même jeu.
Si aucun candidat ne convient, mets dataset_id à null et propose dans "clarification" une reformulation (mots-clés plus précis).
Réponds UNIQUEMENT en JSON : {"dataset_id": "...", "reason": "une phrase", "clarification": null}`;
    const r = await ai.completeJson(prompt, { profile: 'fast', maxTokens: 400 });
    return { ...r.json, model: r.model };
}

/** Ressources tabulaires du jeu, avec profil des colonnes (la plus récente d'abord). */
async function tabularResources(datasetId, terr) {
    const res = (await mcp.listResources(datasetId)).filter((r) => TABULAR_FORMATS.test(r.format) && r.type !== 'documentation');
    const firstMain = res.filter((r) => r.type === 'main');
    const ordered = [...firstMain, ...res.filter((r) => r.type !== 'main')].slice(0, 6);
    const profiles = await Promise.all(ordered.slice(0, 3).map((r) => mcp.profile(r.id).catch(() => null)));
    let usable = ordered.slice(0, 3).map((r, i) => ({ ...r, profile: profiles[i] })).filter((r) => r.profile);
    if (terr) {
        // Avec un filtre de territoire, d'abord les fichiers qui ont une colonne de territoire utilisable.
        const has = (r) => Object.values(territory.territoryColumns(r.profile)).some(Boolean);
        usable = [...usable.filter(has), ...usable.filter((r) => !has(r))];
    }
    return { all: ordered, usable };
}

const describeColumns = (prof) => prof.header.map((h) => `- ${h} (${prof.columns[h].type}${prof.columns[h].format && prof.columns[h].format !== prof.columns[h].type ? `, ${prof.columns[h].format}` : ''})`).join('\n');

async function buildQuery(question, ds, resource, sampleRows, lastError, previous, forced) {
    const prompt = `Tu traduis une question en requête sur un fichier tabulaire open data (API tabulaire de data.gouv.fr).
Question : « ${question} »
Jeu : ${ds.title} — fichier : ${resource.title}
Colonnes (nom exact, type) :
${describeColumns(resource.profile)}
Exemples de lignes :
${JSON.stringify(sampleRows).slice(0, 2500)}
${previous ? `\nConversation en cours sur ce fichier : question précédente « ${previous.question} », requête utilisée ${JSON.stringify(previous.query)}.\nSi la nouvelle question est une suite (autre année, autre commune, autre regroupement…), pars de cette requête et modifie-la.\n` : ''}${forced?.filters?.length ? `\nUn filtre de territoire est appliqué d'office par le serveur (${forced.note}) : n'ajoute AUCUN filtre géographique.\n` : ''}${lastError ? `\nLa requête précédente a échoué : ${lastError}. Corrige-la.\n` : ''}
Règles :
- utilise uniquement les noms de colonnes exacts ci-dessus ;
- filtres : op parmi exact, differs, contains, in (value = liste), less, greater, strictly_less, strictly_greater, isnull, isnotnull ;
  pour une commune ou un libellé, préfère "contains" en MAJUSCULES si les exemples sont en majuscules ; les codes (INSEE, département) en texte ;
- agrégation : "groupby" (colonnes de regroupement) + "aggregates" [{"column","fn"}] avec fn parmi count, sum, avg, min, max ;
  "count" compte des LIGNES ; pour un nombre, un total ou un montant qui figure dans une colonne, utilise "sum" de cette colonne ;
- si chaque ligne représente déjà l'entité demandée (une commune, un établissement, un département…), N'AGRÈGE PAS :
  mets dans "columns" le libellé et la ou les valeurs demandées, trie sur la valeur, et prends ce libellé comme "x" ;
- pour "x", préfère une colonne de NOM (libellé lisible) à une colonne de code ;
- sans agrégation, "columns" liste les colonnes utiles (8 au plus) ;
- "sort" {"column","direction":"asc|desc"} (colonne de regroupement ou colonne agrégée), "limit" ≤ 200 ;
- "x" = colonne des libellés / abscisses, "y" = colonnes numériques à tracer (noms de résultats : "<colonne>__<fn>" pour un agrégat) ;
- "title" = titre court du résultat en français ;
- si le fichier ne permet pas de répondre, "answerable": false et explique dans "message".
Réponds UNIQUEMENT en JSON :
{"answerable": true, "message": null, "title": "...", "filters": [], "groupby": [], "aggregates": [], "columns": [], "sort": null, "limit": 50, "x": null, "y": []}`;
    const r = await ai.completeJson(prompt, { profile: 'best', maxTokens: 1500 });
    return { ...r.json, model: r.model };
}

const toNumber = (v) => {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean' || v == null) return null;
    const s = String(v).replace(/[\s €%]/g, '').replace(',', '.');
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};
const TEMPORAL = /ann[ée]e|year|date|mois|month|periode|période|trimestre|semaine|jour|^an$|millesime|millésime/i;

/** Colonnes du résultat et propositions de représentation selon la forme des données. */
function shape(rows, plan, prof) {
    const keys = Object.keys(rows[0] || {});
    const numeric = keys.filter((k) => rows.some((r) => toNumber(r[k]) != null) && rows.every((r) => r[k] == null || r[k] === '' || toNumber(r[k]) != null));
    const x = (plan.x && keys.includes(plan.x)) ? plan.x : keys.find((k) => !numeric.includes(k)) || null;
    let y = (plan.y || []).filter((k) => keys.includes(k) && numeric.includes(k));
    if (!y.length) y = numeric.filter((k) => k !== x).slice(0, 3);
    const temporal = !!x && (TEMPORAL.test(x) || /date|year/i.test(prof?.columns?.[x]?.format || ''));
    const columns = keys.map((k) => ({ key: k, label: k.replace(/__(sum|avg|count|min|max)$/, (_, f) => ` (${{ sum: 'somme', avg: 'moyenne', count: 'nombre', min: 'min', max: 'max' }[f]})`).replace(/_/g, ' '), numeric: numeric.includes(k) }));

    const p = [];
    if (rows.length === 1 && y.length >= 1 && keys.length <= 3) p.push({ kind: 'number', label: 'Chiffre clé', reason: 'une seule valeur' });
    if (x && y.length && rows.length > 1) {
        if (temporal) p.push({ kind: 'line', label: 'Courbe', reason: 'évolution dans le temps' });
        p.push({ kind: 'bar', label: 'Histogramme', reason: 'comparer des valeurs' });
        if (!temporal && y.length === 1 && rows.length <= 12 && rows.every((r) => (toNumber(r[y[0]]) ?? 0) >= 0)) p.push({ kind: 'pie', label: 'Camembert', reason: 'répartition en parts' });
    }
    p.push({ kind: 'table', label: 'Tableau', reason: 'toutes les colonnes' });
    if (keys.length <= 3 || !y.length) p.push({ kind: 'list', label: 'Liste', reason: 'lecture rapide' });
    return { columns, x, y, proposals: p };
}

/**
 * @param body { question, history?: [{question, dataset}], context?: {dataset_id, resource_id, question, query}, territory?: 'ivry'|'94'|'idf' }
 * Le contexte (jeu, fichier, dernière question et requête) est tenu par le client et renvoyé à chaque
 * question : une question de suite réutilise le jeu et modifie la requête précédente ; « Nouvelle
 * conversation » côté client vide ce contexte.
 */
async function ask(body) {
    const t0 = Date.now();
    const timings = {};
    const lap = (k) => { timings[k] = Date.now() - t0; };
    const question = String(body.question || '').trim().slice(0, 1000);
    if (!question) throw Object.assign(new Error('Question vide'), { status: 400 });
    const context = body.context || {};
    const cat = await catalog.status().catch(() => null);
    const representation = askedRepresentation(question);
    const terr = territory.normTerritory(body.territory);
    const models = {};

    // 1-2. Jeu de données
    let ds = null, candidates = [];
    if (context.dataset_id && body.keep_dataset) ds = await catalog.get(context.dataset_id);
    if (!ds) {
        candidates = await findCandidates(question, context, terr);
        lap('candidats');
        if (!candidates.length) {
            return { kind: 'message', message: `Je ne trouve aucun jeu de données correspondant dans le catalogue data.gouv.fr${terr ? ` avec des données pour ${territory.LABEL[terr]}` : ''}. Essayez avec des mots-clés plus précis (thème, producteur)${terr ? ' ou retirez le filtre de territoire' : ''}.`, catalog: cat, timings };
        }
        const choice = await chooseDataset(question, candidates, body.history, context);
        models.fast = choice.model;
        lap('choix_du_jeu');
        ds = candidates.find((c) => c.id === choice.dataset_id) || null;
        if (!ds) {
            return {
                kind: 'choose_dataset', message: choice.clarification || 'Aucun jeu ne correspond clairement. Choisissez-en un ou reformulez votre demande.',
                candidates: candidates.slice(0, 6), catalog: cat, models, timings,
            };
        }
        if (!ds.freshness) ds.freshness = catalog.freshness(ds);
    }

    // 3. Fichier tabulaire et colonnes
    let res = await tabularResources(ds.id, terr);
    let datasetNote = null;
    // Jeu choisi sans fichier interrogeable : on prend le candidat suivant qui en a un (sans nouvel appel à l'IA).
    if (!res.usable.length && !context.resource_id && candidates.length > 1) {
        const others = candidates.filter((c) => c.id !== ds.id).slice(0, 4);
        const found = await Promise.all(others.map((c) => tabularResources(c.id, terr).catch(() => null)));
        const i = found.findIndex((f) => f && f.usable.length);
        if (i >= 0) {
            datasetNote = `Le jeu « ${ds.title} » n'a pas de fichier interrogeable directement : j'ai utilisé « ${others[i].title} ».`;
            ds = others[i];
            if (!ds.freshness) ds.freshness = catalog.freshness(ds);
            res = found[i];
        }
    }
    lap('ressources');
    let resource = (context.resource_id && res.usable.find((r) => r.id === context.resource_id)) || null;
    if (!resource && context.resource_id) {
        const prof = await mcp.profile(context.resource_id).catch(() => null);
        const meta = res.all.find((r) => r.id === context.resource_id);
        if (prof && meta) resource = { ...meta, profile: prof };
    }
    resource = resource || res.usable[0];
    const others = res.all.map((r) => ({ id: r.id, title: r.title, format: r.format }));
    if (!resource) {
        return {
            kind: 'message', dataset: ds, freshness: freshnessNote(ds, cat), candidates: candidates.filter((c) => c.id !== ds.id).slice(0, 5),
            message: `Le jeu « ${ds.title} » n'a pas de fichier interrogeable directement (CSV/Excel couvert par l'API tabulaire). Consultez-le sur data.gouv.fr ou choisissez un autre jeu.`,
            catalog: cat, models, timings,
        };
    }

    // 4. Requête (une correction automatique en cas d'erreur)
    const sampleRows = await mcp.sample(resource.id, 3).catch(() => []);
    // Filtre de territoire imposé par le serveur (l'IA ne peut ni l'omettre ni le modifier).
    const forced = terr ? await territory.forcedFilters(terr, resource.profile) : null;
    const withForced = (p, variant) => {
        const f = variant || forced?.filters || [];
        // Avec un territoire imposé, aucun filtre de l'IA sur une colonne géographique n'est gardé.
        const cols = new Set([...f.map((x) => x.column), ...(forced?.filters?.length ? Object.values(territory.territoryColumns(resource.profile)).filter(Boolean) : [])]);
        return { ...p, filters: [...f, ...(p.filters || []).filter((x) => !cols.has(x.column))] };
    };
    let plan, result, lastError = null, usedVariant = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        const previous = context.query && context.resource_id === resource.id && context.question ? { question: context.question, query: context.query } : null;
        plan = await buildQuery(question, ds, resource, sampleRows, lastError, previous, forced);
        models.best = plan.model;
        if (plan.answerable === false) break;
        try {
            plan = withForced(plan);
            result = await mcp.query(resource.id, plan, resource.profile);
            // Écriture différente du nom (commune, département) : variantes du filtre de territoire.
            for (const variant of (!result.rows.length && forced?.alternatives) || []) {
                const p2 = withForced(plan, variant);
                const r2 = await mcp.query(resource.id, p2, resource.profile);
                if (r2.rows.length) { plan = p2; result = r2; usedVariant = variant; break; }
            }
            if (result.rows.length || attempt === 1) break;
            lastError = 'aucune ligne ne correspond aux filtres (vérifie les valeurs, la casse, l’opérateur)';
        } catch (e) {
            lastError = e.response?.data?.errors?.[0]?.detail?.message || e.message;
        }
    }
    lap('requete');
    const terrInfo = terr ? { territory: terr, territory_label: territory.LABEL[terr], territory_filter: usedVariant ? usedVariant.map((f) => `${f.column} ${f.op === 'contains' ? 'contient' : '='} ${Array.isArray(f.value) ? (f.value.length > 6 ? `${f.value.length} valeurs` : f.value.join(', ')) : f.value}`).join(' ; ') : forced?.note || null, territory_warning: forced?.warning || null } : {};
    const base = { ...terrInfo, dataset_note: datasetNote, dataset: ds, resource: { id: resource.id, title: resource.title, format: resource.format, url: resource.url }, resources: others, freshness: freshnessNote(ds, cat), catalog: cat, models, timings };
    if (plan.answerable === false) return { ...base, kind: 'message', message: plan.message || 'Ce fichier ne permet pas de répondre à la question.' };
    if (!result) return { ...base, kind: 'message', message: `La requête sur ce fichier a échoué (${lastError}). Reformulez la question ou choisissez un autre fichier du jeu.` };
    if (!result.rows.length) return { ...base, kind: 'message', message: `Aucune donnée ne correspond à la demande dans ce fichier${terr ? ` pour ${territory.LABEL[terr]}` : ''}.`, query: plan, query_url: result.url };

    // 5. Représentation
    const sh = shape(result.rows, plan, resource.profile);
    const chosen = representation && sh.proposals.some((p) => p.kind === representation) ? representation
        : representation === 'table' || representation === 'list' ? representation : null;
    return {
        ...base,
        kind: chosen ? 'result' : 'ask_representation',
        title: plan.title || ds.title,
        message: chosen ? null : (representation
            ? `La représentation demandée ne convient pas bien à ces données. Je vous propose :`
            : `J'ai trouvé ${result.rows.length} ligne(s). Comment voulez-vous les voir ?`),
        representation: chosen || null,
        proposals: sh.proposals,
        columns: sh.columns, x: sh.x, y: sh.y,
        rows: result.rows, total: result.total,
        query: { filters: plan.filters, groupby: plan.groupby, aggregates: plan.aggregates, columns: plan.columns, sort: plan.sort, limit: plan.limit },
        query_url: result.url,
    };
}

module.exports = { ask, askedRepresentation, shape };
