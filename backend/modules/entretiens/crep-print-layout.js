/**
 * Mise en page imprimée du CREP : géométrie des cadres de texte libre et mesure exacte de ce qui y tient.
 *
 * Source unique pour :
 *  - le rendu PDF (crep-pdf.service.js) : position/taille des cadres, découpage en lignes, réduction de la police ;
 *  - le contrôle serveur (aucun commentaire ne doit être tronqué à l'impression : validation refusée sinon) ;
 *  - le formulaire de saisie (magapp-frontend/src/ep/crepPrintFit.ts), qui reçoit la géométrie via l'entretien
 *    (`crep_print_layout`) et mesure avec les mêmes métriques Helvetica (crepPrintMetrics.ts, généré par
 *    tools/gen-crep-print-metrics.js à partir de ce module).
 *
 * Compter les caractères ne suffit pas : un retour à la ligne consomme une ligne entière, la largeur dépend des lettres.
 * On mesure donc le texte comme pdf-lib le dessine (Helvetica, encodage WinAnsi, crénage compris) et on le découpe
 * comme le PDF le fait. Un texte « tient » s'il s'affiche entièrement, au besoin en réduisant la police jusqu'à MIN_SIZE.
 */
const { Font, Encodings, FontNames } = require('@pdf-lib/standard-fonts');

const W = 595.28;
const MX = 30;
const CW = W - 2 * MX;
const K = 0.92;             // Helvetica est un peu plus large que Calibri : les tailles nominales sont réduites d'autant
const LINE = 1.18;          // interligne (multiple de la taille nominale)
const MAX_SIZE = 10;        // taille nominale de départ des textes libres (≈ 9,2 pt imprimés)
const MIN_SIZE = 7;         // taille nominale minimale, ≈ 6,4 pt imprimés (au-delà, le texte ne tient plus)
const STEP = 0.5;
const PADDING = 4;

// ── Mesure (identique à StandardFontEmbedder.widthOfTextAtSize de pdf-lib) ──
let _font = null;
const font = () => (_font || (_font = Font.load(FontNames.Helvetica)));
const enc = Encodings.WinAnsi;

/** Caractère imprimable tel quel ? (sinon le PDF le remplace par « ? ») */
const encodable = (ch) => enc.canEncodeUnicodeCodePoint(ch.codePointAt(0));

/** Texte tel que le PDF le dessine : espaces insécables et tabulations → espace, retours chariot supprimés, caractères hors WinAnsi → « ? ». */
// Espace insécable (U+00A0) : imprimée comme une espace ordinaire
const NBSP = new RegExp(String.fromCharCode(160), 'g');
function safeText(text) {
    let out = '';
    for (const ch of String(text ?? '').replace(NBSP, ' ').replace(/\t/g, ' ').replace(/\r/g, '')) {
        out += ch === '\n' || encodable(ch) ? ch : '?';
    }
    return out;
}

/** Largeur (pt) d'une ligne déjà assainie, à la taille nominale `size`. */
function widthOf(size, text) {
    const f = font();
    const names = Array.from(text).map(ch => enc.encodeUnicodeCodePoint(ch.codePointAt(0)).name);
    let total = 0;
    for (let i = 0; i < names.length; i++) {
        total += (f.getWidthOfGlyph(names[i]) || 250) + (f.getXAxisKerningForPair(names[i], names[i + 1]) || 0);
    }
    return total * ((size * K) / 1000);
}

/**
 * Coupe d'un mot trop long : plus grand préfixe (au moins 2 caractères, sinon 1) qui tient sur la ligne.
 * Recherche par dichotomie (la largeur croît avec le préfixe : chaque caractère ajoute au moins 62/1000 em, crénage compris).
 */
function cutPoint(w, size, maxW, measure) {
    let lo = 2, hi = w.length - 1, best = 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (measure(size, w.slice(0, mid)) <= maxW) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best;
}

/**
 * Découpage en lignes (même algorithme que le PDF) : chaque retour à la ligne ouvre une ligne, les mots passent à la ligne,
 * un mot plus long que la ligne est coupé. `measure(size, text)` permet au PDF d'utiliser la police pdf-lib.
 */
function wrapLines(text, size, maxW, measure = widthOf) {
    const lines = [];
    for (const para of safeText(text).split('\n')) {
        if (para.trim() === '') { lines.push(''); continue; }
        let line = '';
        for (const word of para.split(' ')) {
            const test = line ? `${line} ${word}` : word;
            if (measure(size, test) <= maxW) { line = test; continue; }
            if (line) lines.push(line);
            let w = word;
            while (measure(size, w) > maxW && w.length > 1) {
                const cut = cutPoint(w, size, maxW, measure);
                lines.push(w.slice(0, cut));
                w = w.slice(cut);
            }
            line = w;
        }
        lines.push(line);
    }
    return lines;
}

/**
 * Ajustement d'un texte dans un cadre : police réduite par pas de 0,5 jusqu'à ce qu'il tienne (ou jusqu'au minimum).
 * Renvoie { size, lines, maxLines, fits, used, capacity } — `used`/`capacity` : lignes à la taille minimale (jauge de place).
 */
function fitInfo(text, spec, measure = widthOf) {
    const maxSize = spec.maxSize || MAX_SIZE, minSize = spec.minSize || MIN_SIZE, padding = spec.padding ?? PADDING;
    const innerW = spec.w - 2 * padding, innerH = spec.h - 2 * padding;
    const value = `${spec.prefix || ''}${String(text ?? '')}`.trim();
    const capacity = Math.max(1, Math.floor(innerH / (minSize * LINE)));
    if (!value) return { size: maxSize, lines: [], maxLines: capacity, fits: true, used: 0, capacity };
    let size = maxSize;
    let lines = wrapLines(value, size, innerW, measure);
    while (size > minSize && lines.length * size * LINE > innerH) {
        size -= STEP;
        lines = wrapLines(value, size, innerW, measure);
    }
    const maxLines = Math.max(1, Math.floor(innerH / (size * LINE)));
    const used = size === minSize ? lines.length : wrapLines(value, minSize, innerW, measure).length;
    return { size, lines, maxLines, fits: lines.length <= maxLines, used, capacity };
}

// ── Géométrie des cadres (coordonnées « top » depuis le haut de la page, en points) ──
const OBJ_COLS = [215, 250, 70];
const OBJ_HEAD_TOP = 428, OBJ_ROW_H = 58;
const OBS_TOP = OBJ_HEAD_TOP + 24 + 4 * OBJ_ROW_H + 6;
const HALF = CW / 2;
const FUT_TOP = 280, FUT_ROW_H = 78;
const FORM_TOP = FUT_TOP + 4 * FUT_ROW_H + 8 + 18, FORM_ROW_H = 60, FORM_LABEL_W = 150;

/** Page 2 : la grille d'appréciation est de hauteur variable (selon le modèle) ; l'appréciation générale prend la place restante. */
function grilleLayout(groups) {
    const labW = 300;
    let top = 68 + 30;
    const rows = [];
    for (const g of groups) {
        const gr = { title: g.title || null, titleTop: null, items: [] };
        if (g.title) { top += 8; gr.titleTop = top; top += 14; }
        for (const it of g.items) {
            const n = wrapLines(it.label, 9, labW - 10).length;
            const rh = it.lead ? 34 : (n > 1 ? 30 : 22);
            gr.items.push({ item: it, top, h: rh });
            top += rh;
        }
        rows.push(gr);
    }
    top += 10;
    const titleTop = top;
    top += 20;
    return { labW, rows, titleTop, apprTop: top, apprH: 806 - top };
}

const LABELS = {
    missions: 'Rappel des missions de l’agent·e',
    observations_complementaires: 'Observations complémentaires',
    appreciation_generale: 'Appréciation générale sur l’exercice des missions',
    objectifs_service: 'Rappel des objectifs du service / de la direction',
    'formations.obligatoires': 'Formations obligatoires',
    'formations.metiers': 'Autres formations métiers',
    'formations.parcours': 'Formations liées à l’accompagnement des parcours',
    evolution: 'Évolution des missions et/ou de carrière',
    mobilite: 'Mobilité',
    obs_agent_conditions: 'Observations de l’agent·e sur les conditions de travail',
    obs_agent_entretien: 'Observations de l’agent·e sur l’entretien',
    visa_autorite: 'Observations et visa de l’autorité territoriale',
};

/**
 * Cadres de texte libre du CREP imprimé, par chemin de champ (« objectifs_ecoules.0.observations »…).
 * Chaque cadre : { page, x, top, w, h, prefix?, label }. `groups` : grille du modèle de l'entretien (groupsOf(cdef)).
 */
function printBoxes(groups, flags = {}) {
    const b = {};
    const add = (path, page, x, top, w, h, extra = {}) => { b[path] = { page, x, top, w, h, label: LABELS[path] || '', ...extra }; };
    add('missions', 1, MX + 6, 312, CW - 12, 74);
    for (let i = 0; i < 4; i++) {
        const top = OBJ_HEAD_TOP + 24 + i * OBJ_ROW_H;
        add(`objectifs_ecoules.${i}.objectif`, 1, MX, top, OBJ_COLS[0], OBJ_ROW_H, { prefix: `${i + 1}. `, label: `Objectif ${i + 1} de l’année écoulée` });
        add(`objectifs_ecoules.${i}.observations`, 1, MX + OBJ_COLS[0], top, OBJ_COLS[1], OBJ_ROW_H, { label: `Observations sur l’objectif ${i + 1} de l’année écoulée` });
    }
    add('observations_complementaires', 1, MX, OBS_TOP + 18, CW, 810 - (OBS_TOP + 18));
    const g = grilleLayout(groups);
    add('appreciation_generale', 2, MX, g.apprTop, CW, g.apprH);
    if (flags.objectifs_service !== false) add('objectifs_service', 3, MX, 80, CW, 150);
    for (let i = 0; i < 4; i++) {
        const top = FUT_TOP + i * FUT_ROW_H;
        add(`objectifs_futurs.${i}.descriptif`, 3, MX, top, HALF, FUT_ROW_H, { prefix: `${i + 1}. `, label: `Objectif ${i + 1} de l’année à venir (descriptif)` });
        add(`objectifs_futurs.${i}.moyens`, 3, MX + HALF, top, HALF, FUT_ROW_H, { label: `Objectif ${i + 1} de l’année à venir (moyens et échéances)` });
    }
    ['obligatoires', 'metiers', 'parcours'].forEach((k, i) => add(`formations.${k}`, 3, MX + FORM_LABEL_W, FORM_TOP + i * FORM_ROW_H, CW - FORM_LABEL_W, FORM_ROW_H));
    add('evolution', 4, MX, 82, CW, 62);
    add('mobilite', 4, MX, 168, CW, 62);
    add('obs_agent_conditions', 4, MX, 270, CW, 118);
    add('obs_agent_entretien', 4, MX, 428, CW, 118);
    add('visa_autorite', 4, MX, 660, CW, 70);
    return b;
}

const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

/**
 * Commentaires qui ne tiendraient pas dans leur cadre imprimé (ils seraient tronqués).
 * `only` : restreint le contrôle à certains chemins (ex. les 2 observations de l'agent).
 */
function overflows(crep, groups, flags = {}, only = null) {
    const boxes = printBoxes(groups, flags);
    const out = [];
    for (const [path, spec] of Object.entries(boxes)) {
        if (only && !only.includes(path)) continue;
        const info = fitInfo(getPath(crep, path), spec);
        if (!info.fits) out.push({ path, label: spec.label, used: info.used, capacity: info.capacity });
    }
    return out;
}

/** Messages lisibles (listes « rubriques à corriger »). */
const overflowMessages = (list) => list.map(o => `${o.label} : texte trop long pour le cadre imprimé (${o.used} lignes pour ${o.capacity} au maximum) — raccourcissez-le pour qu’il s’imprime en entier`);

/**
 * Contrôle serveur pour un entretien : messages des commentaires qui ne tiendraient pas à l'impression
 * (grille et options du modèle de CREP de l'entretien). Liste vide si tout s'imprime en entier.
 */
function overflowsFor(crep, cdef, only = null) {
    const { groupsOf } = require('./crep.definition');
    return overflowMessages(overflows(crep || {}, groupsOf(cdef), (cdef && cdef.flags) || {}, only));
}

/** Géométrie transmise au formulaire (seules les dimensions utiles à la mesure). */
function clientLayout(cdef) {
    const { groupsOf } = require('./crep.definition');
    const boxes = printBoxes(groupsOf(cdef), (cdef && cdef.flags) || {});
    return {
        k: K, line: LINE, max_size: MAX_SIZE, min_size: MIN_SIZE, step: STEP, padding: PADDING,
        boxes: Object.fromEntries(Object.entries(boxes).map(([p, s]) => [p, { w: s.w, h: s.h, ...(s.prefix ? { prefix: s.prefix } : {}) }])),
    };
}

module.exports = {
    W, MX, CW, K, LINE, MAX_SIZE, MIN_SIZE, PADDING,
    OBJ_COLS, OBJ_HEAD_TOP, OBJ_ROW_H, OBS_TOP, HALF, FUT_TOP, FUT_ROW_H, FORM_TOP, FORM_ROW_H, FORM_LABEL_W,
    safeText, widthOf, wrapLines, fitInfo, grilleLayout, printBoxes, overflows, overflowMessages, overflowsFor, clientLayout, encodable,
};
