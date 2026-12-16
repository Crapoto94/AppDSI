/**
 * IA du chatbot data.gouv : modèles LOCAUX uniquement (API IA Ville / APM sur les DGX Spark, repli Ollama).
 *
 * Choix du modèle selon l'étape :
 *  - « rapide » (choisir le jeu de données parmi les candidats) : modèle léger / MoE, réponse courte ;
 *  - « expert » (écrire la requête sur les colonnes du jeu) : le modèle le plus capable disponible.
 * Le classement se fait sur les modèles actifs annoncés par l'APM chez un fournisseur local (ollama, vllm),
 * d'après leur famille et leur taille ; un administrateur peut imposer un modèle par étape
 * (app_settings `datagouv.model_fast` / `datagouv.model_best`).
 */
const axios = require('axios');
const { getSqlite } = require('../../shared/database');
const apm = require('../../shared/apm_ai');
const { apmFetch } = require('../../shared/apm_ha');
const { ollamaHost } = require('../entretiens/ai.service');

const LOCAL = ['ollama', 'vllm'];
const EXCLUDE = /embed|whisper|rerank|ocr|vision|-vl\b|tts|cloud|guard/i;

// Préférences par profil : motif → bonus (le premier qui correspond compte).
const PREFS = {
    fast: [
        [/omni/i, 45], [/gpt-oss.*20b/i, 100], [/qwen3.*(30b|a3b)/i, 95], [/mistral.*small/i, 90], [/ministral/i, 85], [/qwen3/i, 80],
        [/gemma.*(12|27)b/i, 75], [/mistral/i, 70], [/llama.*(8|11)b/i, 60], [/gpt-oss/i, 60], [/qwen/i, 55], [/gemma|llama|deepseek/i, 40],
    ],
    best: [
        [/omni/i, 45], [/gpt-oss.*120b/i, 100], [/qwen3.*(235|480|72|32)b/i, 97], [/llama.*(70|405)b/i, 90], [/mistral.*(large|medium)/i, 90],
        [/deepseek.*(r1|v3)/i, 88], [/qwen3/i, 85], [/gpt-oss/i, 82], [/mistral.*small|magistral/i, 80], [/gemma.*27b/i, 75],
        [/mistral|qwen/i, 65], [/gemma|llama|deepseek/i, 50],
    ],
};
const sizeOf = (s) => { const m = String(s).match(/(\d+(?:\.\d+)?)\s*b\b/i); return m ? parseFloat(m[1]) : null; };

async function setting(key) {
    try {
        const row = await getSqlite().get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
        return String(row?.setting_value || '').trim();
    } catch { return ''; }
}

async function apmCall(path, init = {}, timeoutMs = 120000) {
    const cfg = await apm.getConfig();
    const base = String(cfg.base_url).replace(/\/+$/, '') + String(cfg.endpoint || '/api/v1/ai').replace(/\/+$/, '');
    const u = new URL(`${base}${path}`);
    const resp = await apmFetch(u.origin, u.pathname + u.search, {
        ...init,
        headers: { [cfg.header_name || 'X-API-KEY']: cfg.api_key, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await resp.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* corps non JSON */ }
    if (!resp.ok) throw new Error(data?.error || `HTTP ${resp.status} depuis l'API IA Ville`);
    return data;
}

let modelsCache = { at: 0, list: [] };
async function localModels() {
    if (Date.now() - modelsCache.at < 5 * 60 * 1000 && modelsCache.list.length) return modelsCache.list;
    const data = await apmCall('/models', {}, 15000);
    const all = Array.isArray(data) ? data : data?.models || data?.data || [];
    const list = all.filter((m) => m && LOCAL.includes(m.provider) && m.active !== false && !EXCLUDE.test(`${m.name} ${m.model}`));
    modelsCache = { at: Date.now(), list };
    return list;
}

/** Modèles classés pour un profil (« fast » ou « best »). */
function rank(models, profile) {
    const prefs = PREFS[profile];
    const score = (m) => {
        const label = `${m.name} ${m.model || ''}`;
        const p = prefs.find(([re]) => re.test(label));
        const size = sizeOf(label);
        // « rapide » : pénalise les très gros modèles denses ; « expert » : la taille départage.
        const sizeBonus = size == null ? 0 : profile === 'best' ? Math.min(size, 150) / 10 : size > 40 && !/a\d+b|moe|oss/i.test(label) ? -15 : 0;
        return (p ? p[1] : 10) + sizeBonus;
    };
    return [...models].sort((a, b) => score(b) - score(a));
}

// Modèles qui viennent de rater une réponse JSON (raisonnement tronqué…) : relégués en fin de liste pendant une heure.
const penalized = new Map();
const isPenalized = (name) => (penalized.get(name) || 0) > Date.now();

async function candidates(profile, skip = new Set()) {
    const models = await localModels();
    if (!models.length) throw new Error('Aucun modèle local actif sur l’API IA Ville.');
    const wanted = await setting(profile === 'fast' ? 'datagouv.model_fast' : 'datagouv.model_best');
    const ordered = rank(models, profile);
    const forced = wanted && models.find((m) => m.name === wanted || m.model === wanted);
    const base = forced ? [forced, ...ordered.filter((m) => m !== forced)] : ordered;
    const list = [...base.filter((m) => !isPenalized(m.name)), ...base.filter((m) => isPenalized(m.name))].filter((m) => !skip.has(m.name));
    return (list.length ? list : ordered).slice(0, 2);
}

function clean(t) {
    let x = typeof t === 'string' ? t : t == null ? '' : typeof t === 'object' ? JSON.stringify(t) : String(t);
    x = x.replace(/<think>[\s\S]*?<\/think>/gi, '');
    const close = x.lastIndexOf('</think>');
    if (close >= 0) x = x.slice(close + 8); // balise ouvrante omise par le modèle
    x = x.replace(/<think>[\s\S]*$/i, ''); // raisonnement coupé par la limite de jetons
    const fin = x.search(/assistantfinal|<\|channel\|>final<\|message\|>/i);
    if (fin >= 0) x = x.slice(fin).replace(/^(assistantfinal|<\|channel\|>final<\|message\|>)/i, '');
    return x.trim();
}

async function viaApm(prompt, profile, maxTokens, skip) {
    let last;
    for (const m of await candidates(profile, skip)) {
        try {
            const data = await apmCall('/query', {
                method: 'POST',
                body: JSON.stringify({ prompt, model: m.name, providers: LOCAL, temperature: 0, max_tokens: maxTokens }),
            });
            if (!LOCAL.includes(data?.provider)) throw new Error('Réponse refusée : le fournisseur n’est pas identifié comme local.');
            return { text: clean(data.response ?? data.text ?? data.content), model: data.model_name || data.model || m.name, key: m.name };
        } catch (e) { last = e; console.warn(`[DataGouv] modèle ${m.name} : ${e.message}`); }
    }
    throw last;
}

async function viaOllama(prompt, profile, maxTokens, skip = new Set()) {
    const host = await ollamaHost();
    const tags = await axios.get(`${host}/api/tags`, { timeout: 8000 });
    const models = (tags.data?.models || []).map((m) => ({ name: m.name, model: m.name })).filter((m) => m.name && !EXCLUDE.test(m.name));
    const ranked = rank(models, profile);
    const model = ranked.find((m) => !skip.has(m.name)) || ranked[0];
    if (!model) throw new Error('Aucun modèle de conversation sur le serveur Ollama.');
    const r = await axios.post(`${host}/api/generate`, { model: model.name, prompt, stream: false, format: 'json', options: { temperature: 0, num_predict: maxTokens, num_ctx: 8192 } }, { timeout: 120000 });
    return { text: clean(r.data?.response), model: `${model.name} (Ollama)`, key: model.name };
}

/** Complète un prompt et renvoie { text, model }. */
async function complete(prompt, { profile = 'best', maxTokens = 1200, skip } = {}) {
    try {
        return await viaApm(prompt, profile, maxTokens, skip);
    } catch (e) {
        console.warn('[DataGouv] API IA Ville indisponible, repli sur Ollama :', e.message);
        try { return await viaOllama(prompt, profile, maxTokens, skip); } catch (e2) {
            const err = new Error(`IA locale indisponible (API Ville : ${e.message} ; Ollama : ${e2.message})`);
            err.status = 503;
            throw err;
        }
    }
}

/** Premier objet JSON trouvé dans la réponse. */
function parseJson(text) {
    const t = clean(text).replace(/```(?:json)?/gi, '');
    if (t.indexOf('{') < 0) throw new Error('Réponse de l’IA sans JSON.');
    let incomplete = false;
    for (let start = t.indexOf('{'); start >= 0; start = t.indexOf('{', start + 1)) {
        let depth = 0, inStr = false, esc = false, end = -1;
        for (let i = start; i < t.length; i++) {
            const c = t[i];
            if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
            if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { end = i; break; }
        }
        if (end < 0) { incomplete = true; continue; }
        try {
            const o = JSON.parse(t.slice(start, end + 1));
            if (o && typeof o === 'object' && !Array.isArray(o)) return o;
        } catch { /* objet suivant */ }
    }
    throw new Error(incomplete ? 'Réponse de l’IA illisible (JSON incomplet).' : 'Réponse de l’IA sans JSON.');
}

/**
 * Complète un prompt dont la réponse doit être un objet JSON. Si le modèle répond à côté (texte, raisonnement
 * tronqué…), on réessaie une fois avec l'autre modèle candidat, une consigne plus stricte et plus de jetons.
 * Renvoie { json, model }.
 */
async function completeJson(prompt, { profile = 'best', maxTokens = 1200 } = {}) {
    const skip = new Set();
    let last;
    const strict = `${prompt}\n\nIMPORTANT : ta réponse doit être UNIQUEMENT l’objet JSON demandé, sur une seule ligne, sans texte, sans balise ni raisonnement autour.`;
    for (const [p, mt] of [[prompt, maxTokens], [strict, maxTokens * 2]]) {
        const r = await complete(p, { profile, maxTokens: mt, skip });
        try { return { json: parseJson(r.text), model: r.model }; } catch (e) {
            last = e;
            if (r.key) { skip.add(r.key); penalized.set(r.key, Date.now() + 3600 * 1000); }
            console.warn(`[DataGouv] ${r.model} (${profile}) : ${e.message} Début de la réponse : ${JSON.stringify(String(r.text || '').slice(0, 300))}`);
        }
    }
    throw last;
}

/** Modèles disponibles et choix courant par profil (affichage admin). */
async function describeModels() {
    const models = await localModels();
    return {
        models: models.map((m) => ({ name: m.name, model: m.model, provider: m.provider })),
        fast: (await candidates('fast'))[0]?.name || null,
        best: (await candidates('best'))[0]?.name || null,
    };
}

module.exports = { complete, completeJson, parseJson, describeModels, rank, clean };
