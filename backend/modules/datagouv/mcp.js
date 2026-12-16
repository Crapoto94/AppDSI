/**
 * Client du MCP data.gouv.fr (https://mcp.data.gouv.fr/mcp) et de l'API tabulaire qu'il interroge.
 *
 * Analyse du MCP (v1.30, serveur « stateless » en HTTP streamable, réponse en SSE) :
 *  - 10 outils, dont search_datasets, list_dataset_resources, get_resource_info, query_resource_data ;
 *  - pas de session : un POST JSON-RPC `tools/call` suffit (pas d'initialize, ~0,3 s par appel) ;
 *  - les réponses sont du texte mis en forme pour un LLM ; query_resource_data relaie l'API tabulaire
 *    (tabular-api.data.gouv.fr) sans exposer ses agrégations (groupby, sum, avg…) ni le profil des colonnes.
 * Pour aller vite : le MCP sert à la découverte (recherche, ressources d'un jeu, en cache), et les données
 * sont lues dans l'API tabulaire qu'il utilise, en JSON, agrégées côté serveur (une requête par question).
 */
const axios = require('axios');
const https = require('https');

const MCP_URL = process.env.DATAGOUV_MCP_URL || 'https://mcp.data.gouv.fr/mcp';
const TABULAR = 'https://tabular-api.data.gouv.fr/api';
const agent = new https.Agent({ keepAlive: true, maxSockets: 16 });
const http = axios.create({ httpsAgent: agent, timeout: 30000 });

// Cache mémoire simple (clé → { at, value }) avec durée de vie par entrée.
const cache = new Map();
async function cached(key, ttlMs, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = await fn();
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    return value;
}

let rpcId = 0;
/** Appelle un outil du MCP et renvoie son texte. */
async function callTool(name, args) {
    const r = await http.post(MCP_URL, { jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }, {
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        responseType: 'text', transformResponse: (x) => x,
    });
    const body = String(r.data || '');
    const json = body.trim().startsWith('{') ? body
        : body.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).pop();
    const msg = JSON.parse(json || '{}');
    if (msg.error) throw new Error(`MCP data.gouv : ${msg.error.message || 'erreur'}`);
    const text = (msg.result?.content || []).map((c) => c.text || '').join('\n');
    if (msg.result?.isError) throw new Error(`MCP data.gouv (${name}) : ${text.slice(0, 300)}`);
    return text;
}

/** Ressources d'un jeu (MCP list_dataset_resources), analysées depuis le texte. Cache 6 h. */
async function listResources(datasetId) {
    return cached(`res:${datasetId}`, 6 * 3600 * 1000, async () => {
        const text = await callTool('list_dataset_resources', { dataset_id: datasetId });
        const out = [];
        for (const block of text.split(/\n(?=\d+\.\s)/)) {
            const id = block.match(/Resource ID:\s*(\S+)/)?.[1];
            if (!id) continue;
            out.push({
                id,
                title: (block.match(/^\d+\.\s+(.*)$/m)?.[1] || '').trim(),
                format: (block.match(/Format:\s*(.*)$/m)?.[1] || '').trim().toLowerCase(),
                size: (block.match(/Size:\s*(.*)$/m)?.[1] || '').trim(),
                type: (block.match(/Type:\s*(.*)$/m)?.[1] || '').trim(),
                url: (block.match(/URL:\s*(\S+)/)?.[1] || '').trim(),
            });
        }
        return out;
    });
}

/** Recherche MCP (complément de la recherche locale quand le cache ne trouve rien). */
async function searchDatasets(query, pageSize = 8) {
    return cached(`search:${query}:${pageSize}`, 3600 * 1000, async () => {
        const text = await callTool('search_datasets', { query, page_size: pageSize });
        const out = [];
        for (const block of text.split(/\n(?=\d+\.\s)/)) {
            const id = block.match(/ID:\s*([0-9a-f]{24})/)?.[1];
            if (id) out.push({ id, title: (block.match(/^\d+\.\s+(.*)$/m)?.[1] || '').trim(), organization: (block.match(/Organization:\s*(.*)$/m)?.[1] || '').trim() });
        }
        return out;
    });
}

/** Profil d'une ressource tabulaire (colonnes, types) ; null si l'API tabulaire ne la couvre pas. Cache 12 h. */
async function profile(resourceId) {
    return cached(`profile:${resourceId}`, 12 * 3600 * 1000, async () => {
        try {
            const r = await http.get(`${TABULAR}/resources/${resourceId}/profile/`);
            const p = r.data?.profile;
            if (!p?.header) return null;
            return { header: p.header, columns: Object.fromEntries(p.header.map((h) => [h, { format: p.columns?.[h]?.format || null, type: p.columns?.[h]?.python_type || 'string' }])) };
        } catch (e) {
            if (e.response && [400, 404, 410].includes(e.response.status)) return null;
            throw e;
        }
    });
}

/** Quelques lignes d'exemple (cache 12 h). */
async function sample(resourceId, n = 3) {
    return cached(`sample:${resourceId}:${n}`, 12 * 3600 * 1000, async () => {
        const r = await http.get(`${TABULAR}/resources/${resourceId}/data/`, { params: { page_size: n } });
        return (r.data?.data || []).map((row) => { const { __id, ...rest } = row; return rest; });
    });
}

const OPS = { exact: 'exact', differs: 'differs', contains: 'contains', notcontains: 'notcontains', in: 'in', less: 'less', greater: 'greater', strictly_less: 'strictly_less', strictly_greater: 'strictly_greater', isnull: 'isnull', isnotnull: 'isnotnull' };
const AGGS = new Set(['count', 'sum', 'avg', 'min', 'max']);

/**
 * Exécute une requête structurée sur l'API tabulaire.
 * q = { filters:[{column, op, value}], groupby:[col], aggregates:[{column, fn}], columns:[col], sort:{column, direction}, limit }
 * Les noms de colonnes sont vérifiés contre le profil (l'IA ne peut pas inventer de colonne).
 */
async function query(resourceId, q, prof) {
    const known = new Set(prof.header);
    const check = (c) => { if (!known.has(c)) throw new Error(`Colonne inconnue : « ${c} »`); return c; };
    const params = new URLSearchParams();
    for (const f of q.filters || []) {
        const op = OPS[f.op] || 'exact';
        params.append(`${check(f.column)}__${op}`, op === 'isnull' || op === 'isnotnull' ? '' : Array.isArray(f.value) ? f.value.join(',') : String(f.value ?? ''));
    }
    const groupby = (q.groupby || []).map(check);
    const aggs = (q.aggregates || []).filter((a) => AGGS.has(a.fn)).map((a) => ({ column: check(a.column), fn: a.fn }));
    groupby.forEach((g) => params.append(`${g}__groupby`, ''));
    aggs.forEach((a) => params.append(`${a.column}__${a.fn}`, ''));
    if (!groupby.length && !aggs.length && q.columns?.length) params.append('columns', q.columns.map(check).join(','));
    const aggregated = groupby.length > 0 || aggs.length > 0;
    // Tri côté API seulement sans agrégat (l'API refuse de trier sur une colonne agrégée).
    if (!aggregated && q.sort?.column && known.has(q.sort.column)) params.append(`${q.sort.column}__sort`, q.sort.direction === 'desc' ? 'desc' : 'asc');
    const limit = Math.min(Math.max(+q.limit || 50, 1), aggregated ? 500 : 200);
    params.append('page_size', String(aggregated && q.sort?.column ? 50 : Math.min(limit, 50)));
    const url = `${TABULAR}/resources/${resourceId}/data/?${params.toString().replace(/=(&|$)/g, '$1')}`;

    // Agrégat trié : on lit tous les groupes (500 au plus) avant de trier, puis on coupe au « top N ».
    const fetchMax = aggregated && q.sort?.column ? 500 : limit;
    let rows = [], total = null, next = url;
    while (next && rows.length < fetchMax) {
        const r = await cached(`data:${next}`, 3600 * 1000, async () => (await http.get(next)).data);
        rows.push(...(r.data || []));
        total = r.meta?.total ?? total;
        next = r.links?.next || null;
    }
    rows = rows.slice(0, fetchMax).map((row) => { const { __id, ...rest } = row; return rest; });
    if (aggregated && q.sort?.column) {
        const key = Object.keys(rows[0] || {}).find((k) => k === q.sort.column || k.startsWith(`${q.sort.column}__`)) || q.sort.column;
        const dir = q.sort.direction === 'desc' ? -1 : 1;
        rows.sort((a, b) => {
            const x = a[key], y = b[key];
            if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
            return String(x ?? '').localeCompare(String(y ?? ''), 'fr', { numeric: true }) * dir;
        });
    }
    return { rows: rows.slice(0, limit), total, url };
}

module.exports = { callTool, listResources, searchDatasets, profile, sample, query, MCP_URL };
