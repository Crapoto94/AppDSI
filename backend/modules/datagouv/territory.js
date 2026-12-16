/**
 * Filtres de territoire du chatbot data.gouv : « Ivry » (Ivry-sur-Seine, INSEE 94041), « Val-de-Marne » (94)
 * et « Île-de-France » (région 11 : départements 75, 77, 78, 91, 92, 93, 94, 95).
 *
 *  - catalogue : ne garder que les jeux susceptibles de contenir des données du territoire
 *    (zone déclarée sur le territoire, ou zone englobante — France, Île-de-France… — avec une granularité
 *    assez fine, ou territoire cité dans le titre, les mots-clés ou la description) ;
 *  - requêtes : filtre ajouté d'office par le serveur sur la colonne de territoire du fichier
 *    (code INSEE, code postal, code ou nom de département ou de région, nom de commune), jamais laissé à l'IA.
 * Les codes et noms des communes viennent de geo.api.gouv.fr (référentiel officiel), en cache 7 jours.
 */
const axios = require('axios');

const IVRY = { code: '94041', nom: 'Ivry-sur-Seine', cp: ['94200'] };
const IDF_DEPS = ['75', '77', '78', '91', '92', '93', '94', '95'];
const IDF_DEP_NOMS = ['Paris', 'Seine-et-Marne', 'Yvelines', 'Essonne', 'Hauts-de-Seine', 'Seine-Saint-Denis', 'Val-de-Marne', "Val-d'Oise"];

const TERRITORIES = {
    ivry: {
        label: 'Ivry-sur-Seine', zones: [IVRY.nom], fine: ['fr:commune', 'fr:iris', 'poi', 'fr:canton'],
        englobant: ['France', 'France métropolitaine', 'Île-de-France', 'Ile-de-France', 'Val-de-Marne'], text: 'ivry & seine', mcpWords: 'Ivry-sur-Seine',
    },
    94: {
        label: 'Val-de-Marne (94)', zones: ['Val-de-Marne', IVRY.nom], fine: ['fr:commune', 'fr:iris', 'poi', 'fr:canton', 'fr:departement', 'fr:epci', 'fr:arrondissement'],
        englobant: ['France', 'France métropolitaine', 'Île-de-France', 'Ile-de-France'], text: 'val & marne', mcpWords: 'Val-de-Marne',
    },
    idf: {
        label: 'Île-de-France', zones: ['Île-de-France', 'Ile-de-France', ...IDF_DEP_NOMS], fine: ['fr:commune', 'fr:iris', 'poi', 'fr:canton', 'fr:departement', 'fr:epci', 'fr:arrondissement', 'fr:region'],
        englobant: ['France', 'France métropolitaine'], text: '(île & franc) | (ile & franc) | idf', mcpWords: 'Île-de-France',
    },
};
const LABEL = Object.fromEntries(Object.entries(TERRITORIES).map(([k, v]) => [k, v.label]));
const normTerritory = (t) => (Object.prototype.hasOwnProperty.call(TERRITORIES, String(t)) ? String(t) : null);

const geoCache = new Map();
/** Communes d'un ensemble de départements (geo.api.gouv.fr). */
async function communesOf(deps) {
    const key = deps.join(',');
    const hit = geoCache.get(key);
    if (hit && Date.now() - hit.at < 7 * 86400000) return hit.list;
    try {
        const lists = await Promise.all(deps.map((d) => axios.get(`https://geo.api.gouv.fr/departements/${d}/communes`, { params: { fields: 'nom,code,codesPostaux' }, timeout: 15000 }).then((r) => r.data)));
        const list = lists.flat().filter(Boolean);
        if (list.length > 20) { geoCache.set(key, { at: Date.now(), list }); return list; }
    } catch (e) { console.warn('[DataGouv] communes (geo.api.gouv.fr) :', e.message); }
    return hit?.list || null;
}

/** Clause SQL (sur datagouv.datasets) et paramètres, à partir du numéro de paramètre `start`. */
function catalogWhere(territory, start) {
    const t = TERRITORIES[normTerritory(territory)];
    if (!t) return null;
    const p = (i) => `$${start + i}`;
    const col = { ivry: 'ivry', 94: 'dep94', idf: 'idf' }[normTerritory(territory)];
    // Verdict de l'analyse nocturne par l'IA locale (datagouv.coverage) ; heuristique pour les jeux pas encore analysés.
    return {
        sql: `(
            EXISTS (SELECT 1 FROM datagouv.coverage cv WHERE cv.id = datasets.id AND cv.model IS NOT NULL AND cv.${col})
            OR (NOT EXISTS (SELECT 1 FROM datagouv.coverage cv WHERE cv.id = datasets.id AND cv.model IS NOT NULL) AND (
                spatial_zones ILIKE ANY (${p(0)}::text[])
                OR (spatial_granularity = ANY (${p(1)}::text[]) AND (coalesce(spatial_zones, '') = '' OR spatial_zones ILIKE ANY (${p(2)}::text[])))
                OR search @@ to_tsquery('french', ${p(3)})
            ))
        )`,
        params: [t.zones.map((z) => `%${z}%`), t.fine, t.englobant.map((z) => `%${z}%`), t.text],
    };
}

const fmt = (prof, h) => String(prof.columns[h]?.format || '').toLowerCase();
const nameIs = (h, re) => re.test(String(h).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());

/** Colonnes de territoire d'un fichier, par nature. */
function territoryColumns(prof) {
    const cols = { code_commune: null, code_postal: null, code_departement: null, departement: null, code_region: null, region: null, commune: null };
    for (const h of prof.header) {
        const f = fmt(prof, h);
        if (!cols.code_commune && (f === 'code_commune' || nameIs(h, /^(code_?insee|insee|code_?commune|codgeo|com|code_?com|depcom|insee_?com)$/))) cols.code_commune = h;
        else if (!cols.code_postal && (f === 'code_postal' || nameIs(h, /^(code_?postal|cp|codepostal)$/))) cols.code_postal = h;
        else if (!cols.code_departement && (f === 'code_departement' || nameIs(h, /^(code_?dep(artement)?|dep|num_?dep|departement_?code)$/))) cols.code_departement = h;
        else if (!cols.departement && (f === 'departement' || nameIs(h, /^(departement|nom_?departement|libelle_?departement|lib_?dep|n_?dep|nom_?dep)$/))) cols.departement = h;
        else if (!cols.code_region && (f === 'code_region' || nameIs(h, /^(code_?reg(ion)?|reg)$/))) cols.code_region = h;
        else if (!cols.region && (f === 'region' || nameIs(h, /^(region|nom_?region|libelle_?region|lib_?reg|n_?reg|nom_?reg)$/))) cols.region = h;
        else if (!cols.commune && (f === 'commune' || nameIs(h, /^(commune|nom_?commune|libelle_?commune|ville|nom_?com|lib_?com|localite|n_?com)$/))) cols.commune = h;
    }
    return cols;
}

const one = (column, op, value, note, alternatives) => ({ filters: [{ column, op, value }], column, note, alternatives: (alternatives || []).map((v) => [{ column, op, value: v }]) });

/**
 * Filtres imposés pour le territoire sur ce fichier.
 * Renvoie { filters, column, note, alternatives } ou { filters: [], warning } si aucune colonne ne convient.
 * `alternatives` : variantes à essayer si la première ne renvoie aucune ligne (écriture des noms).
 */
async function forcedFilters(territory, prof) {
    const t = normTerritory(territory);
    if (!t) return null;
    const c = territoryColumns(prof);
    const deps = t === 'ivry' ? null : t === '94' ? ['94'] : IDF_DEPS;
    if (t === 'ivry') {
        if (c.code_commune) return one(c.code_commune, 'exact', IVRY.code, `${c.code_commune} = ${IVRY.code}`);
        if (c.code_postal) return one(c.code_postal, 'in', IVRY.cp, `${c.code_postal} = ${IVRY.cp.join(', ')}`);
        if (c.commune) return one(c.commune, 'contains', 'Ivry-sur-Seine', `${c.commune} contient « Ivry-sur-Seine »`, ['Ivry sur Seine', 'IVRY SUR SEINE']);
        return { filters: [], warning: c.code_departement || c.departement || c.region || c.code_region
            ? 'Ce fichier ne descend pas au niveau de la commune : impossible de le limiter à Ivry-sur-Seine.'
            : 'Ce fichier n’a pas de colonne de commune : le filtre Ivry-sur-Seine n’a pas pu être appliqué.' };
    }
    const label = TERRITORIES[t].label;
    // Variantes essayées si le premier filtre ne renvoie rien : codes préfixés (« D94 », « R11 »), nom du département,
    // puis liste des communes (code INSEE).
    const fallbacks = async () => {
        const alts = [];
        if (c.code_departement) alts.push([{ column: c.code_departement, op: 'in', value: deps.map((d) => `D${d}`) }]);
        if (c.departement) alts.push([{ column: c.departement, op: t === '94' ? 'contains' : 'in', value: t === '94' ? 'Val-de-Marne' : IDF_DEP_NOMS }]);
        if (c.code_commune) {
            const list = await communesOf(deps);
            if (list) alts.push([{ column: c.code_commune, op: 'in', value: list.map((x) => x.code) }]);
        }
        return alts;
    };
    const withAlts = async (r, extra = []) => ({ ...r, alternatives: [...extra.map((v) => [{ column: r.column, op: r.filters[0].op, value: v }]), ...(await fallbacks())] });
    if (t === 'idf' && c.code_region) return withAlts(one(c.code_region, 'in', ['11', '011'], `${c.code_region} = 11`), [['R11']]);
    if (c.code_departement) return withAlts(one(c.code_departement, 'in', [...deps, ...deps.map((d) => `0${d}`)], `${c.code_departement} = ${deps.join(', ')}`));
    if (t === 'idf' && c.region) return one(c.region, 'contains', 'le-de-France', `${c.region} contient « Île-de-France »`, ['le de France', 'LE-DE-FRANCE']);
    if (c.departement) {
        const noms = t === '94' ? ['Val-de-Marne'] : IDF_DEP_NOMS;
        return t === '94'
            ? one(c.departement, 'contains', 'Val-de-Marne', `${c.departement} contient « Val-de-Marne »`, ['Val de Marne'])
            : one(c.departement, 'in', noms, `${c.departement} parmi les départements franciliens`, [noms.map((n) => n.toUpperCase())]);
    }
    const list = await communesOf(deps);
    if (list && c.code_commune) return one(c.code_commune, 'in', list.map((x) => x.code), `${c.code_commune} parmi les ${list.length} communes (${label})`);
    if (list && c.code_postal) return one(c.code_postal, 'in', [...new Set(list.flatMap((x) => x.codesPostaux || []))], `${c.code_postal} parmi les codes postaux (${label})`);
    if (list && c.commune) {
        const names = list.map((x) => x.nom);
        return one(c.commune, 'in', names, `${c.commune} parmi les communes (${label})`, [names.map((n) => n.toUpperCase()), names.map((n) => n.replace(/-/g, ' ').toUpperCase())]);
    }
    return { filters: [], warning: `Ce fichier n’a pas de colonne de commune, de département ou de région : le filtre ${label} n’a pas pu être appliqué.` };
}

module.exports = { TERRITORIES, LABEL, normTerritory, catalogWhere, territoryColumns, forcedFilters, communesOf, IVRY };
