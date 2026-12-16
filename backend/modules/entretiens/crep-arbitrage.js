'use strict';
/**
 * Arbitrage des lectures incertaines d'un CREP numérisé.
 *
 * Quand deux lectures d'une même page divergent, la lecture IA garde l'une des deux valeurs et signale l'écart
 * (`result.incertains` : { page, champ, valeurs: [lecture 1, lecture 2] }). Quelqu'un doit trancher en regardant le papier :
 *  - l'évaluateur·rice, au moment d'appliquer la proposition au formulaire (lecture « visible ») ;
 *  - un administrateur du module (DRH), depuis le suivi des retours (lecture en arrière-plan).
 * La valeur retenue est écrite dans la lecture (`result.fields`) et l'arbitrage est tracé dans `result.arbitrages[clé]`.
 *
 * Paramètre métier « arbitrage_bloquant » (activé par défaut) : une lecture incertaine non tranchée empêche d'appliquer
 * la proposition, et n'est pas reprise telle quelle dans les documents produits.
 */
const { pgDb } = require('../../shared/database');

/** Libellé d'une incertitude (tel que produit par la lecture) → chemin du champ dans le CREP. */
const LABEL_PATHS = {
    'Missions': 'missions',
    'Observations complémentaires': 'observations_complementaires',
    'Appréciation générale': 'appreciation_generale',
    'Évolution': 'evolution',
    'Mobilité': 'mobilite',
    'Observations de l’agent (conditions de travail)': 'obs_agent_conditions',
    'Observations de l’agent (entretien)': 'obs_agent_entretien',
    'Objectifs du service': 'objectifs_service',
    'Formations (obligatoires)': 'formations.obligatoires',
    'Formations (metiers)': 'formations.metiers',
    'Formations (parcours)': 'formations.parcours',
};

function pathOf(d) {
    if (d && d.path) return d.path;
    const champ = String((d && d.champ) || '');
    if (LABEL_PATHS[champ]) return LABEL_PATHS[champ];
    let m = /^Objectif (\d+) \(bilan\) – (observations|niveau)$/.exec(champ);
    if (m) return `objectifs_ecoules.${Number(m[1]) - 1}.${m[2]}`;
    m = /^Objectif (\d+) \(à venir\) – descriptif$/.exec(champ);
    if (m) return `objectifs_futurs.${Number(m[1]) - 1}.descriptif`;
    m = /^Objectif (\d+) \(à venir\) – moyens et échéances$/.exec(champ);
    if (m) return `objectifs_futurs.${Number(m[1]) - 1}.moyens`;
    return null;
}

const parse = (v) => (typeof v === 'string' ? JSON.parse(v || '{}') : (v || {}));

/**
 * Incertitudes d'une lecture, une par champ, avec leur arbitrage éventuel.
 * Lecture « agent » : seuls les 2 cadres de l'agent·e sont repris du papier, les autres écarts sont sans objet.
 */
function doubts(result) {
    const r = parse(result);
    const arb = r.arbitrages || {};
    const agentOnly = r.mode === 'agent';
    const seen = new Set();
    const out = [];
    for (const d of Array.isArray(r.incertains) ? r.incertains : []) {
        const path = pathOf(d);
        const key = path || String(d.champ || '');
        if (!key || seen.has(key)) continue;
        if (agentOnly && !(path || '').startsWith('obs_agent')) continue;
        seen.add(key);
        out.push({ key, path, champ: d.champ, page: d.page || null, valeurs: (d.valeurs || []).map(v => String(v || '')), arbitrage: arb[key] || null });
    }
    return out;
}

const pending = (result) => doubts(result).filter(d => !d.arbitrage);

/** Paramètre « une lecture incertaine non tranchée bloque » : activé par défaut (seul un « 0 » enregistré le désactive). */
async function blocking() {
    const svc = require('./entretiens.service');
    return !['0', 'false'].includes(String(await svc.getSetting('arbitrage_bloquant')).trim().toLowerCase());
}

function setPath(obj, path, value) {
    const parts = path.split('.');
    let o = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        const k = /^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i];
        if (o[k] === null || o[k] === undefined || typeof o[k] !== 'object') o[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
        o = o[k];
    }
    o[parts[parts.length - 1]] = value;
}

function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);
}

/**
 * Enregistre des arbitrages sur une lecture : `choix` = { clé: valeur retenue }. La valeur est écrite dans la lecture.
 * Clés inconnues refusées (404) ; une incertitude déjà tranchée peut être tranchée à nouveau (correction).
 */
async function record(jobId, choix, by) {
    const job = await pgDb.get('SELECT id, result FROM hub_entretiens.crep_scan_jobs WHERE id = ?', [jobId]);
    if (!job || !job.result) { const e = new Error('Lecture introuvable.'); e.status = 404; throw e; }
    const result = parse(job.result);
    const list = doubts(result);
    const at = new Date().toISOString();
    result.arbitrages = { ...(result.arbitrages || {}) };
    for (const [key, valeur] of Object.entries(choix || {})) {
        const d = list.find(x => x.key === key);
        if (!d) { const e = new Error(`Lecture incertaine introuvable : ${key}`); e.status = 404; throw e; }
        const v = String(valeur === null || valeur === undefined ? '' : valeur).trim();
        if (d.path) { result.fields = result.fields || {}; setPath(result.fields, d.path, v); }
        result.arbitrages[key] = { valeur: v, by: by || '', at };
    }
    await pgDb.run('UPDATE hub_entretiens.crep_scan_jobs SET result = CAST(? AS jsonb) WHERE id = ?', [JSON.stringify(result), jobId]);
    return result;
}

/** Texte repris dans un document pour un champ encore à arbitrer (police PDF standard : pas de symbole hors Latin-1). */
const pendingText = (d) => `[Lecture à arbitrer] « ${d.valeurs[0] || '—'} » ou « ${d.valeurs[1] || '—'} »`;

module.exports = { doubts, pending, blocking, record, pathOf, getPath, setPath, pendingText };
