/**
 * Lecture des schémas « Cartographie Domaine « X » » au format PowerPoint (.pptx).
 *
 * Objectif : reproduire fidèlement la diapositive (formes, couleurs, textes, flèches,
 * images) dans une vue web, puis en déduire la sémantique (boîtes applicatives,
 * catégorie selon la nomenclature DSI, flux et libellés) pour la relier à la carto.
 *
 * Toutes les coordonnées sont exprimées en points (1 pt = 12 700 EMU).
 */
const AdmZip = require('adm-zip');
const { DOMParser } = require('@xmldom/xmldom');

const EMU = 12700;
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// ── Nomenclature DSI (diapositive « Nomenclature », février 2026) ─────────────
const CATEGORIES = [
    { key: 'sujet', label: 'Logiciel ou service du domaine', fill: '#1F497D', fg: '#FFFFFF' },
    { key: 'projet', label: 'Projet ou en cours de déploiement', fill: '#4BACC6', fg: '#FFFFFF' },
    { key: 'obsolete', label: 'Installé, mais plus d\'usage', fill: '#A6A6A6', fg: '#FFFFFF' },
    { key: 'monoposte', label: 'Logiciel monoposte', fill: '#4F6228', fg: '#FFFFFF' },
    { key: 'hors_dsi', label: 'Hors gestion DSI', fill: '#953735', fg: '#FFFFFF' },
    { key: 'tiers', label: 'Logiciel exploité par des tiers', fill: '#7030A0', fg: '#FFFFFF' },
    { key: 'exterieur', label: 'Élément extérieur au SI', fill: '#F8FFD1', fg: '#1F497D' },
    { key: 'transverse', label: 'Élément du SI non spécifique au domaine', fill: '#FFFFFF', fg: '#1F497D' },
];

// ── XML ──────────────────────────────────────────────────────────────────────
const parseXml = (s) => new DOMParser({ onError: () => {} }).parseFromString(s, 'text/xml');
const kids = (el, ns, name) => {
    const out = [];
    if (!el) return out;
    for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && (!name || n.localName === name) && (!ns || n.namespaceURI === ns)) out.push(n);
    }
    return out;
};
const kid = (el, ns, name) => kids(el, ns, name)[0] || null;
/** Chemin d'enfants directs : path(el, 'p:spPr', 'a:xfrm'). */
function path(el, ...steps) {
    let cur = el;
    for (const s of steps) {
        if (!cur) return null;
        const [pfx, name] = s.split(':');
        cur = kid(cur, pfx === 'a' ? NS_A : pfx === 'p' ? NS_P : null, name);
    }
    return cur;
}
const desc = (el, ns, name) => (el ? Array.from(el.getElementsByTagNameNS(ns, name)) : []);
const attrNum = (el, a, def = null) => (el && el.getAttribute(a) !== '' && el.hasAttribute(a) ? Number(el.getAttribute(a)) : def);

// ── Couleurs ────────────────────────────────────────────────────────────────
function hexToRgb(h) { const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2;
    if (max !== min) {
        const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6;
    }
    return [h, s, l];
}
function hslToRgb(h, s, l) {
    if (s === 0) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
const PRESET = { black: '000000', white: 'FFFFFF', red: 'FF0000', blue: '0000FF', green: '008000', yellow: 'FFFF00', gray: '808080', grey: '808080' };

/** Résout un élément couleur DrawingML (srgbClr, schemeClr…) → { color, alpha }. */
function resolveColor(el, theme) {
    if (!el) return null;
    let hex = null;
    const n = el.localName;
    if (n === 'srgbClr') hex = el.getAttribute('val');
    else if (n === 'schemeClr') {
        const v = el.getAttribute('val');
        const map = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
        hex = theme.colors[map[v] || v] || (v === 'phClr' ? null : '000000');
    } else if (n === 'sysClr') hex = el.getAttribute('lastClr') || (el.getAttribute('val') === 'window' ? 'FFFFFF' : '000000');
    else if (n === 'prstClr') hex = PRESET[el.getAttribute('val')] || '000000';
    else if (n === 'scrgbClr') hex = [ 'r', 'g', 'b' ].map((k) => Math.round(Number(el.getAttribute(k)) / 100000 * 255).toString(16).padStart(2, '0')).join('');
    if (!hex) return null;
    let [r, g, b] = hexToRgb(hex);
    let alpha = 1;
    for (const m of kids(el, NS_A)) {
        const v = Number(m.getAttribute('val')) / 100000;
        if (m.localName === 'lumMod' || m.localName === 'lumOff') {
            const [h, s, l] = rgbToHsl(r, g, b);
            const nl = m.localName === 'lumMod' ? l * v : l + v;
            [r, g, b] = hslToRgb(h, s, Math.max(0, Math.min(1, nl)));
        } else if (m.localName === 'shade') { r *= v; g *= v; b *= v; }
        else if (m.localName === 'tint') { r += (255 - r) * (1 - v); g += (255 - g) * (1 - v); b += (255 - b) * (1 - v); }
        else if (m.localName === 'alpha') alpha = v;
    }
    return { color: rgbToHex(r, g, b), alpha };
}
const firstColorChild = (el) => (el ? kids(el, NS_A).find((c) => /Clr$/.test(c.localName)) || null : null);

function readTheme(zip) {
    const theme = { colors: {}, fonts: { major: 'Arial', minor: 'Arial' } };
    const entry = zip.getEntries().find((e) => /^ppt\/theme\/theme\d+\.xml$/.test(e.entryName));
    if (!entry) return theme;
    const doc = parseXml(entry.getData().toString('utf8'));
    const cs = desc(doc, NS_A, 'clrScheme')[0];
    for (const c of kids(cs, NS_A)) {
        const v = firstColorChild(c);
        if (!v) continue;
        theme.colors[c.localName] = v.localName === 'sysClr' ? (v.getAttribute('lastClr') || '000000') : v.getAttribute('val');
    }
    const maj = desc(doc, NS_A, 'majorFont')[0], min = desc(doc, NS_A, 'minorFont')[0];
    if (maj) theme.fonts.major = path(maj, 'a:latin')?.getAttribute('typeface') || 'Arial';
    if (min) theme.fonts.minor = path(min, 'a:latin')?.getAttribute('typeface') || 'Arial';
    return theme;
}

// ── Remplissages, traits ─────────────────────────────────────────────────────
function readFill(spPr, style, ctx) {
    if (spPr) {
        if (kid(spPr, NS_A, 'noFill')) return null;
        const sf = kid(spPr, NS_A, 'solidFill');
        if (sf) { const c = resolveColor(firstColorChild(sf), ctx.theme); return c ? { type: 'solid', ...c } : null; }
        const gf = kid(spPr, NS_A, 'gradFill');
        if (gf) {
            const stops = desc(gf, NS_A, 'gs').map((gs) => ({ pos: Number(gs.getAttribute('pos')) / 100000, ...(resolveColor(firstColorChild(gs), ctx.theme) || { color: '#FFFFFF', alpha: 1 }) }));
            const lin = desc(gf, NS_A, 'lin')[0];
            return { type: 'grad', stops, angle: lin ? Number(lin.getAttribute('ang')) / 60000 : 90 };
        }
        const bf = kid(spPr, NS_A, 'blipFill');
        if (bf) { const img = ctx.image(path(bf, 'a:blip')); return img ? { type: 'image', src: img } : null; }
        if (kid(spPr, NS_A, 'pattFill')) {
            const fg = resolveColor(firstColorChild(path(kid(spPr, NS_A, 'pattFill'), 'a:fgClr')), ctx.theme);
            return fg ? { type: 'solid', ...fg, alpha: (fg.alpha || 1) * 0.5 } : null;
        }
    }
    const fr = style && path(style, 'a:fillRef');
    if (fr && Number(fr.getAttribute('idx')) > 0) { const c = resolveColor(firstColorChild(fr), ctx.theme); return c ? { type: 'solid', ...c } : null; }
    return null;
}

function readLine(spPr, style, ctx, isConnector = false) {
    const ln = spPr && kid(spPr, NS_A, 'ln');
    const lr = style && path(style, 'a:lnRef');
    if (ln && kid(ln, NS_A, 'noFill')) return null;
    let color = null;
    const sf = ln && kid(ln, NS_A, 'solidFill');
    if (sf) color = resolveColor(firstColorChild(sf), ctx.theme);
    else if (lr && Number(lr.getAttribute('idx')) > 0) color = resolveColor(firstColorChild(lr), ctx.theme);
    else if (ln && kid(ln, NS_A, 'gradFill')) color = resolveColor(firstColorChild(desc(ln, NS_A, 'gs')[0]), ctx.theme);
    if (!color) { if (!ln && !isConnector) return null; if (!ln) return null; if (!ln.firstChild && !ln.hasAttribute('w')) return null; color = { color: '#000000', alpha: 1 }; }
    const end = (n) => { const e = ln && kid(ln, NS_A, n); const t = e && e.getAttribute('type'); return t && t !== 'none' ? t : null; };
    return {
        color: color.color, alpha: color.alpha,
        width: ln && ln.hasAttribute('w') ? Number(ln.getAttribute('w')) / EMU : (lr ? 0.75 + Number(lr.getAttribute('idx') || 0) * 0.25 : 0.75),
        dash: (ln && path(ln, 'a:prstDash')?.getAttribute('val')) || null,
        head: end('headEnd'), tail: end('tailEnd'),
    };
}

// ── Géométrie ───────────────────────────────────────────────────────────────
function readAdj(geom) {
    const out = {};
    for (const gd of desc(path(geom, 'a:avLst'), NS_A, 'gd')) {
        const m = /val\s+(-?\d+)/.exec(gd.getAttribute('fmla') || '');
        if (m) out[gd.getAttribute('name')] = Number(m[1]);
    }
    return out;
}

/** Points locaux (repère 0..w, 0..h) d'un connecteur prédéfini. */
function connectorLocal(prst, w, h, adj) {
    const a = (k, d = 50000) => (adj[k] !== undefined ? adj[k] : d) / 100000;
    switch (prst) {
        case 'bentConnector2': return { pts: [[0, 0], [w, 0], [w, h]] };
        case 'bentConnector3': { const x1 = w * a('adj1'); return { pts: [[0, 0], [x1, 0], [x1, h], [w, h]] }; }
        case 'bentConnector4': { const x1 = w * a('adj1'), y2 = h * a('adj2'); return { pts: [[0, 0], [x1, 0], [x1, y2], [w, y2], [w, h]] }; }
        case 'bentConnector5': { const x1 = w * a('adj1'), y2 = h * a('adj2'), x3 = w * a('adj3'); return { pts: [[0, 0], [x1, 0], [x1, y2], [x3, y2], [x3, h], [w, h]] }; }
        case 'curvedConnector3': { const x1 = w * a('adj1'); return { pts: [[0, 0], [x1, 0], [x1, h], [w, h]], curve: true }; }
        default: return { pts: [[0, 0], [w, h]] };
    }
}

function transformPoints(pts, box) {
    const { x, y, w, h, rot = 0, flipH, flipV } = box;
    const cx = w / 2, cy = h / 2, r = (rot * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
    return pts.map(([px, py]) => {
        if (flipH) px = w - px;
        if (flipV) py = h - py;
        const dx = px - cx, dy = py - cy;
        return [round(x + cx + dx * cos - dy * sin), round(y + cy + dx * sin + dy * cos)];
    });
}
const round = (v) => Math.round(v * 10) / 10;

/** Géométrie libre (custGeom) → chemin SVG dans le repère local. */
function custPath(geom, w, h) {
    const parts = [];
    for (const p of desc(geom, NS_A, 'path')) {
        const pw = attrNum(p, 'w', 0) || null, ph = attrNum(p, 'h', 0) || null;
        const sx = pw ? w / pw : 1 / EMU, sy = ph ? h / ph : 1 / EMU;
        const pt = (el) => `${round(Number(el.getAttribute('x')) * sx)},${round(Number(el.getAttribute('y')) * sy)}`;
        for (const c of kids(p, NS_A)) {
            const pts = desc(c, NS_A, 'pt');
            if (c.localName === 'moveTo') parts.push('M' + pt(pts[0]));
            else if (c.localName === 'lnTo') parts.push('L' + pt(pts[0]));
            else if (c.localName === 'cubicBezTo') parts.push('C' + pts.map(pt).join(' '));
            else if (c.localName === 'quadBezTo') parts.push('Q' + pts.map(pt).join(' '));
            else if (c.localName === 'close') parts.push('Z');
        }
    }
    return parts.join(' ');
}

// ── Texte ────────────────────────────────────────────────────────────────────
function readText(txBody, style, ctx, phStyle) {
    if (!txBody) return null;
    const bp = path(txBody, 'a:bodyPr');
    const scale = (() => { const na = bp && kid(bp, NS_A, 'normAutofit'); return na && na.hasAttribute('fontScale') ? Number(na.getAttribute('fontScale')) / 100000 : 1; })();
    const lst = path(txBody, 'a:lstStyle', 'a:lvl1pPr', 'a:defRPr');
    const fontRefColor = style && resolveColor(firstColorChild(path(style, 'a:fontRef')), ctx.theme);
    const paras = [];
    for (const p of kids(txBody, NS_A, 'p')) {
        const pPr = kid(p, NS_A, 'pPr');
        const defR = pPr && kid(pPr, NS_A, 'defRPr');
        const runs = [];
        for (const r of kids(p, NS_A)) {
            if (r.localName === 'br') { runs.push({ t: '\n' }); continue; }
            if (r.localName !== 'r' && r.localName !== 'fld') continue;
            const t = path(r, 'a:t')?.textContent || '';
            if (!t) continue;
            const rPr = kid(r, NS_A, 'rPr');
            const pick = (a) => [rPr, defR, lst, phStyle].map((e) => e && e.hasAttribute(a) ? e.getAttribute(a) : null).find((v) => v !== null);
            const sz = pick('sz');
            const colorEl = [rPr, defR, lst, phStyle].map((e) => e && path(e, 'a:solidFill')).find(Boolean);
            const color = colorEl ? resolveColor(firstColorChild(colorEl), ctx.theme) : fontRefColor;
            const latin = [rPr, defR, lst].map((e) => e && path(e, 'a:latin')?.getAttribute('typeface')).find(Boolean);
            runs.push({
                t, sz: round(((sz ? Number(sz) : 1800) / 100) * scale),
                b: pick('b') === '1' || undefined, i: pick('i') === '1' || undefined,
                u: (pick('u') && pick('u') !== 'none') || undefined,
                color: color ? color.color : undefined,
                font: latin && !latin.startsWith('+') ? latin : undefined,
            });
        }
        const endR = kid(p, NS_A, 'endParaRPr');
        const spc = (n) => { const e = pPr && path(pPr, 'a:' + n); if (!e) return {}; const pct = path(e, 'a:spcPct'), pts = path(e, 'a:spcPts'); return pct ? { pct: Number(pct.getAttribute('val')) / 100000 } : pts ? { pts: Number(pts.getAttribute('val')) / 100 } : {}; };
        const ln = spc('lnSpc'), bef = spc('spcBef'), aft = spc('spcAft');
        const lnRed = (() => { const na = bp && kid(bp, NS_A, 'normAutofit'); return na && na.hasAttribute('lnSpcReduction') ? Number(na.getAttribute('lnSpcReduction')) / 100000 : 0; })();
        paras.push({
            algn: pPr?.getAttribute('algn') || undefined, runs, sz: endR && endR.hasAttribute('sz') ? round(Number(endR.getAttribute('sz')) / 100 * scale) : undefined,
            ln: ln.pct ? round((ln.pct - lnRed) * 100) / 100 : lnRed ? round((1 - lnRed) * 100) / 100 : undefined, lnPts: ln.pts,
            bef: bef.pts, aft: aft.pts,
            marL: pPr && pPr.hasAttribute('marL') ? round(Number(pPr.getAttribute('marL')) / EMU) : undefined,
            marR: pPr && pPr.hasAttribute('marR') ? round(Number(pPr.getAttribute('marR')) / EMU) : undefined,
        });
    }
    if (!paras.some((p) => p.runs.some((r) => r.t.trim()))) return null;
    const ins = (a, d) => (bp && bp.hasAttribute(a) ? Number(bp.getAttribute(a)) / EMU : d);
    return {
        paras,
        anchor: bp?.getAttribute('anchor') || 't',
        vert: bp?.getAttribute('vert') || undefined,
        wrap: bp?.getAttribute('wrap') !== 'none',
        ins: [ins('lIns', 7.2), ins('tIns', 3.6), ins('rIns', 7.2), ins('bIns', 3.6)].map(round),
    };
}
const plainText = (text) => (text ? text.paras.map((p) => p.runs.map((r) => r.t).join('')).filter((s) => s.trim()).map((s) => s.replace(/\s+/g, ' ').trim()) : []);

// ── Parcours de l'arbre de formes ───────────────────────────────────────────
function readXfrm(el) {
    const x = el && kid(el, NS_A, 'xfrm');
    if (!x) return null;
    const off = kid(x, NS_A, 'off'), ext = kid(x, NS_A, 'ext');
    if (!off || !ext) return null;
    const r = {
        x: Number(off.getAttribute('x')) / EMU, y: Number(off.getAttribute('y')) / EMU,
        w: Number(ext.getAttribute('cx')) / EMU, h: Number(ext.getAttribute('cy')) / EMU,
        rot: x.hasAttribute('rot') ? Number(x.getAttribute('rot')) / 60000 : 0,
        flipH: x.getAttribute('flipH') === '1', flipV: x.getAttribute('flipV') === '1',
    };
    const chOff = kid(x, NS_A, 'chOff'), chExt = kid(x, NS_A, 'chExt');
    if (chOff && chExt) {
        r.chX = Number(chOff.getAttribute('x')) / EMU; r.chY = Number(chOff.getAttribute('y')) / EMU;
        r.chW = Number(chExt.getAttribute('cx')) / EMU; r.chH = Number(chExt.getAttribute('cy')) / EMU;
    }
    return r;
}

function applyGroup(box, tf) {
    if (!box) return box;
    let b = { ...box };
    for (let i = tf.length - 1; i >= 0; i--) {
        const g = tf[i];
        const sx = g.chW ? g.w / g.chW : 1, sy = g.chH ? g.h / g.chH : 1;
        b = { ...b, x: g.x + (b.x - (g.chX || 0)) * sx, y: g.y + (b.y - (g.chY || 0)) * sy, w: b.w * sx, h: b.h * sy };
    }
    return b;
}
const roundBox = (b) => ({ x: round(b.x), y: round(b.y), w: round(b.w), h: round(b.h), ...(b.rot ? { rot: round(b.rot) } : {}), ...(b.flipH ? { flipH: true } : {}), ...(b.flipV ? { flipV: true } : {}) });

function walkTree(tree, ctx, out, tf = []) {
    for (const el of kids(tree, NS_P)) {
        const n = el.localName;
        if (n === 'grpSp') {
            const g = readXfrm(path(el, 'p:grpSpPr'));
            walkTree(el, ctx, out, g ? [...tf, g] : tf);
            continue;
        }
        if (n === 'sp' || n === 'cxnSp') {
            const nv = path(el, n === 'sp' ? 'p:nvSpPr' : 'p:nvCxnSpPr');
            const c = path(nv, 'p:cNvPr');
            const ph = path(nv, 'p:nvPr', 'p:ph');
            const spPr = path(el, 'p:spPr');
            const style = path(el, 'p:style');
            let box = readXfrm(spPr);
            let phStyle = null;
            if (ph) {
                const inh = ctx.placeholder(ph);
                if (!box && inh) box = inh.box;
                phStyle = inh && inh.style;
            }
            box = applyGroup(box, tf);
            if (!box) continue;
            const geomEl = path(spPr, 'a:prstGeom');
            const prst = geomEl?.getAttribute('prst') || (path(spPr, 'a:custGeom') ? 'cust' : 'rect');
            const isLine = n === 'cxnSp' || /Connector|^line$/.test(prst);
            const id = 's' + c.getAttribute('id') + (out.idSuffix || '');
            if (isLine) {
                const line = readLine(spPr, style, ctx, true) || { color: '#000000', alpha: 1, width: 0.75 };
                const loc = connectorLocal(prst, box.w, box.h, geomEl ? readAdj(geomEl) : {});
                const cx = n === 'cxnSp' ? path(nv, 'p:cNvCxnSpPr') : null;
                out.elements.push({
                    id, kind: 'line', name: c.getAttribute('name'), points: transformPoints(loc.pts, box), curve: loc.curve || undefined, line,
                    stCxn: cx && path(cx, 'a:stCxn') ? 's' + path(cx, 'a:stCxn').getAttribute('id') : undefined,
                    endCxn: cx && path(cx, 'a:endCxn') ? 's' + path(cx, 'a:endCxn').getAttribute('id') : undefined,
                });
                continue;
            }
            const text = readText(path(el, 'p:txBody'), style, ctx, phStyle);
            const fill = readFill(spPr, style, ctx);
            const line = readLine(spPr, style, ctx);
            if (!fill && !line && !text) continue;
            const adj = geomEl ? readAdj(geomEl) : {};
            out.elements.push({
                id, kind: 'shape', name: c.getAttribute('name'), geom: prst, ...roundBox(box),
                adj: Object.keys(adj).length ? adj : undefined,
                path: prst === 'cust' ? custPath(path(spPr, 'a:custGeom'), box.w, box.h) : undefined,
                fill, line, text, shadow: !!desc(spPr, NS_A, 'outerShdw').length || (style && Number(path(style, 'a:effectRef')?.getAttribute('idx')) > 1) || undefined,
                ph: ph ? (ph.getAttribute('type') || 'body') : undefined,
            });
            continue;
        }
        if (n === 'pic') {
            const c = path(el, 'p:nvPicPr', 'p:cNvPr');
            const box = applyGroup(readXfrm(path(el, 'p:spPr')), tf);
            const src = ctx.image(path(el, 'p:blipFill', 'a:blip'));
            if (box && src) out.elements.push({ id: 's' + c.getAttribute('id'), kind: 'pic', name: c.getAttribute('name'), descr: c.getAttribute('descr') || undefined, src, ...roundBox(box) });
            continue;
        }
        if (n === 'graphicFrame') {
            const box = applyGroup(readXfrm(el) || readXfrm(path(el, 'p:xfrm')), tf);
            const tbl = desc(el, NS_A, 'tbl')[0];
            if (!box || !tbl) continue;
            const rows = desc(tbl, NS_A, 'tr').map((tr) => desc(tr, NS_A, 'tc').map((tc) => plainText(readText(path(tc, 'a:txBody'), null, ctx)).join(' ')));
            out.elements.push({ id: 's' + path(el, 'p:nvGraphicFramePr', 'p:cNvPr').getAttribute('id'), kind: 'table', rows, ...roundBox(box) });
        }
    }
}

// ── Fichier → diapositives ──────────────────────────────────────────────────
function relsOf(zip, partName) {
    const dir = partName.replace(/[^/]+$/, '');
    const relPath = dir + '_rels/' + partName.split('/').pop() + '.rels';
    const e = zip.getEntry(relPath);
    const map = {};
    if (!e) return map;
    const doc = parseXml(e.getData().toString('utf8'));
    for (const r of Array.from(doc.getElementsByTagName('Relationship'))) {
        let target = r.getAttribute('Target');
        if (r.getAttribute('TargetMode') !== 'External') {
            const parts = (dir + target).split('/'); const st = [];
            for (const p of parts) { if (p === '..') st.pop(); else if (p !== '.') st.push(p); }
            target = st.join('/');
        }
        map[r.getAttribute('Id')] = { target, type: r.getAttribute('Type').split('/').pop() };
    }
    return map;
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp' };

function parsePptx(buffer) {
    const zip = new AdmZip(buffer);
    const theme = readTheme(zip);
    const pres = parseXml(zip.readAsText('ppt/presentation.xml'));
    const sz = desc(pres, NS_P, 'sldSz')[0];
    const width = round(Number(sz.getAttribute('cx')) / EMU), height = round(Number(sz.getAttribute('cy')) / EMU);
    const presRels = relsOf(zip, 'ppt/presentation.xml');
    const slideIds = desc(pres, NS_P, 'sldId').map((s) => presRels[s.getAttributeNS(NS_R, 'id')]?.target).filter(Boolean);
    const imgCache = {};

    const slides = slideIds.map((part, idx) => {
        const rels = relsOf(zip, part);
        const doc = parseXml(zip.readAsText(part));
        const layoutPart = Object.values(rels).find((r) => r.type === 'slideLayout')?.target;
        const layoutDoc = layoutPart ? parseXml(zip.readAsText(layoutPart)) : null;
        const masterPart = layoutPart ? Object.values(relsOf(zip, layoutPart)).find((r) => r.type === 'slideMaster')?.target : null;
        const masterDoc = masterPart ? parseXml(zip.readAsText(masterPart)) : null;
        const titleStyle = masterDoc && desc(masterDoc, NS_P, 'titleStyle')[0];

        const findPh = (doc2, ph) => {
            if (!doc2) return null;
            const type = ph.getAttribute('type') || 'body', idxA = ph.getAttribute('idx');
            for (const sp of desc(doc2, NS_P, 'sp')) {
                const p2 = path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph');
                if (!p2) continue;
                const t2 = p2.getAttribute('type') || 'body';
                if ((idxA && p2.getAttribute('idx') === idxA) || (t2 === type && (type === 'title' || type === 'ctrTitle'))) return sp;
            }
            return null;
        };
        const ctx = {
            theme,
            image: (blip) => {
                if (!blip) return null;
                const rid = blip.getAttributeNS(NS_R, 'embed');
                const rel = rels[rid];
                if (!rel) return null;
                if (imgCache[rel.target] !== undefined) return imgCache[rel.target];
                const e = zip.getEntry(rel.target);
                const ext = rel.target.split('.').pop().toLowerCase();
                imgCache[rel.target] = e && MIME[ext] && e.header.size < 400000 ? `data:${MIME[ext]};base64,${e.getData().toString('base64')}` : null;
                return imgCache[rel.target];
            },
            placeholder: (ph) => {
                const sp = findPh(layoutDoc, ph) || findPh(masterDoc, ph);
                const box = sp ? readXfrm(path(sp, 'p:spPr')) : null;
                const type = ph.getAttribute('type');
                const style = type === 'title' || type === 'ctrTitle' ? path(titleStyle, 'a:lvl1pPr', 'a:defRPr') : null;
                return { box, style };
            },
        };
        const out = { elements: [] };
        walkTree(path(doc.documentElement, 'p:cSld', 'p:spTree'), ctx, out);
        const titleEl = out.elements.find((e) => e.ph === 'title' || e.ph === 'ctrTitle')
            || out.elements.filter((e) => e.kind === 'shape' && e.text).sort((a, b) => a.y - b.y).find((e) => /cartograph|nomenclature/i.test(plainText(e.text).join(' ')));
        const title = titleEl ? plainText(titleEl.text).join(' ') : `Diapositive ${idx + 1}`;
        return { index: idx + 1, title, width, height, elements: out.elements };
    });
    return { width, height, slides };
}

// ── Sémantique ──────────────────────────────────────────────────────────────
function colorDist(a, b) { const x = hexToRgb(a.replace('#', '')), y = hexToRgb(b.replace('#', '')); return Math.sqrt((x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2); }

/** Catégorie de nomenclature la plus proche de la couleur de fond d'une boîte. */
function categoryOf(el) {
    const f = el.fill;
    if (!f || f.type !== 'solid') return 'transverse';
    let best = null, bd = Infinity;
    for (const c of CATEGORIES) { const d = colorDist(f.color, c.fill); if (d < bd) { bd = d; best = c.key; } }
    // les tons pastel (portails, décisionnel, modules) restent des éléments du domaine
    if (bd > 90) return colorDist(f.color, '#FFFFFF') < 60 ? 'transverse' : 'sujet';
    return best;
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9@]+/g, ' ').trim();
const contains = (hay, needle) => needle.length >= 3 && (' ' + hay + ' ').includes(' ' + needle + ' ');

/** Domaine dans un titre « Cartographie Domaine « X » ». */
function domainOf(title) {
    const m = /«\s*([^»]+?)\s*»/.exec(title) || /domaine\s+(.+)$/i.exec(title) || /cartograph\w*\s+(.+)$/i.exec(title);
    return (m ? m[1] : title).trim();
}

/**
 * Analyse une diapositive : boîtes (nœuds), flux (connecteurs rattachés aux boîtes
 * les plus proches) et libellés de flux.
 */
function analyzeSlide(slide) {
    const W = slide.width, H = slide.height;
    const shapes = slide.elements.filter((e) => e.kind === 'shape');
    const isBand = (e) => e.w > W * 0.6 || e.h > H * 0.5; // bandeaux, périmètres
    const bands = bandsOf(slide);
    const nodes = [];
    for (const e of shapes) {
        const lines = plainText(e.text);
        if (!lines.length || e.ph) continue;
        if (isBand(e) && !/population/i.test(lines.join(' '))) continue;
        if (!e.fill && !e.line) continue; // texte libre : libellé
        if (/^(DOCUMENT INTERNE|FEVRIER|JANVIER|MARS|AVRIL|MAI|JUIN|JUILLET|AOUT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DECEMBRE|\d{4})/i.test(norm(lines[0]))) continue;
        const all = lines.join(' ');
        const ref = /voir\s+(?:logiciel|progiciel)?[^«"]*[«"]\s*([^»"]+?)\s*[»"]/i.exec(all) || /voir .*domaine\s+[«"]?\s*([^»"]+)/i.exec(all);
        const zone = zoneOf(bands, e.y + e.h / 2);
        nodes.push({
            el: e.id, lines, category: categoryOf(e), zone,
            ref_domain: ref ? ref[1].replace(/[»"]/g, '').trim() : undefined,
            box: [e.x, e.y, e.w, e.h],
        });
    }
    // Icônes SMTP / Reverse proxy posées sur une boîte (images)
    const pics = slide.elements.filter((e) => e.kind === 'pic' && e.w < 48 && e.h < 40);
    const smallest = (x, y, pad = 8) => nodes.filter((n) => x >= n.box[0] - pad && x <= n.box[0] + n.box[2] + pad && y >= n.box[1] - pad && y <= n.box[1] + n.box[3] + pad).sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
    // Référence de chaque pictogramme : l'image posée dans la boîte « Relais SMTP » / « Reverse Proxy » du socle
    const allPics = slide.elements.filter((e) => e.kind === 'pic');
    const refSrc = (re) => {
        const n = nodes.find((x) => re.test(x.lines.join(' ')));
        if (!n) return null;
        const p = allPics.find((q) => q.x + q.w / 2 >= n.box[0] && q.x + q.w / 2 <= n.box[0] + n.box[2] && q.y + q.h / 2 >= n.box[1] && q.y + q.h / 2 <= n.box[1] + n.box[3]);
        return p ? p.src : null;
    };
    const refs = { smtp: refSrc(/relais\s*smtp/i), rp: refSrc(/reverse/i) };
    const badgeType = (src, node) => {
        if (refs.smtp && src === refs.smtp) return 'smtp';
        if (refs.rp && src === refs.rp) return 'rp';
        // pictogramme posé à cheval sur le bord d'un logiciel du SI : seul autre badge de la nomenclature = reverse proxy
        return node.zone !== 'externe' ? 'rp' : null;
    };
    const badgeTypes = {};
    for (const p of pics) {
        const n = smallest(p.x + p.w / 2, p.y + p.h / 2, 14);
        if (!n || /relais\s*smtp|reverse|entra\s*id|active\s*directory/i.test(n.lines.join(' '))) continue; // socle infra : logos
        (n.badges = n.badges || []).push(p.id);
        // un badge est posé à cheval sur le bord de la boîte (les logos, eux, sont à l'intérieur)
        const onEdge = p.x < n.box[0] - 1 || p.y < n.box[1] - 1 || p.x + p.w > n.box[0] + n.box[2] + 1 || p.y + p.h > n.box[1] + n.box[3] + 1;
        const t = onEdge || p.src === refs.smtp ? badgeType(p.src, n) : null;
        if (t) { badgeTypes[p.id] = t; if (t === 'smtp') n.smtp = true; if (t === 'rp') n.internet = true; }
    }

    // Flux
    const byEl = new Map(nodes.map((n) => [n.el, n]));
    const labels = shapes.filter((e) => !e.fill && !e.line && e.text && !e.ph && plainText(e.text).join(' ').length < 60 && !byEl.has(e.id) && !/DOCUMENT INTERNE|externe|interne|Socle Infra/i.test(plainText(e.text).join(' ')));
    const nearestNode = (pt, exclude) => {
        let best = null, bd = 18;
        for (const n of nodes) {
            if (n === exclude) continue;
            const [x, y, w, h] = n.box;
            const dx = Math.max(x - pt[0], 0, pt[0] - (x + w)), dy = Math.max(y - pt[1], 0, pt[1] - (y + h));
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d < bd || (d === bd && best && w * h < best.box[2] * best.box[3])) { bd = d; best = n; }
        }
        return best;
    };
    const segDist = (p, a, b) => {
        const vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2));
        return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
    };
    const flows = [];
    const usedLabels = new Set();
    for (const l of slide.elements.filter((e) => e.kind === 'line')) {
        const a = l.points[0], b = l.points[l.points.length - 1];
        const na = (l.stCxn && byEl.get(l.stCxn)) || nearestNode(a);
        const nb = (l.endCxn && byEl.get(l.endCxn)) || nearestNode(b, na);
        if (!na || !nb || na === nb) continue;
        // libellé : texte libre le plus proche du tracé
        let lab = null, ld = 30;
        for (const t of labels) {
            const c = [t.x + t.w / 2, t.y + t.h / 2];
            let d = Infinity;
            for (let i = 1; i < l.points.length; i++) d = Math.min(d, segDist(c, l.points[i - 1], l.points[i]) - Math.min(t.w, t.h) / 2);
            if (d < ld) { ld = d; lab = t; }
        }
        if (lab) usedLabels.add(lab.id);
        const ln = l.line || {};
        const head = !!ln.head, tail = !!ln.tail;
        const dashed = ln.dash && ln.dash !== 'solid';
        const mode = /dot/i.test(ln.dash || '') && !head && !tail ? 'identification' : dashed ? 'manuel' : head && tail ? 'bidirectionnel' : 'unidirectionnel';
        // sens : la pointe désigne la cible
        const [src, dst] = head && !tail ? [nb, na] : [na, nb];
        flows.push({ el: l.id, from: src.el, to: dst.el, label: lab ? plainText(lab.text).join(' ') : undefined, label_el: lab?.id, mode });
    }
    return { nodes, flows, bands, badgeTypes };
}

/**
 * Bandeaux du schéma : périmètre externe (en haut), « SI externes » (fond bleu clair :
 * SaaS / IaaS) et « SI interne » (fond beige : on premise).
 */
function bandsOf(slide) {
    const W = slide.width, H = slide.height;
    const wide = slide.elements.filter((e) => e.kind === 'shape' && e.w > W * 0.6 && e.h > H * 0.12 && !e.text);
    const saas = wide.filter((e) => e.fill && e.fill.type === 'solid' && colorDist(e.fill.color, '#DBEEF4') < 60).sort((a, b) => a.y - b.y)[0];
    const onprem = wide.filter((e) => e !== saas && e.fill && (e.fill.type === 'image' || e.fill.type === 'grad' || (e.fill.type === 'solid' && colorDist(e.fill.color, '#E8DCC0') < 70))).sort((a, b) => b.y - a.y)[0];
    const top = saas ? saas.y : H * 0.2;
    return { perimeterTop: round(top), onpremTop: round(onprem ? onprem.y : (saas ? saas.y + saas.h : H * 0.5)) };
}
/** Zone d'un point (ordonnée du centre d'une boîte) : externe | saas | onprem. */
function zoneOf(bands, cy) {
    if (cy < bands.perimeterTop) return 'externe';
    return cy < bands.onpremTop ? 'saas' : 'onprem';
}

/** Décompose le texte d'une boîte : fonction, logiciel, éditeur, description. */
function parseBoxText(lines) {
    const all = lines.join(' ');
    const editor = (/\(([^)]{2,40})\)/.exec(all) || [])[1];
    return {
        fonction: lines[0],
        logiciel: (lines[1] || '').replace(/^(Logiciel|Progiciel)\s+/i, '').replace(/\(.*?\)/g, '').trim() || undefined,
        editeur: editor ? editor.trim() : undefined,
        description: lines.slice(2).filter((l) => !/^\(.*\)$/.test(l)).join(' ') || undefined,
    };
}

// ── Rapprochement boîte ↔ fiche de la carto ────────────────────────────────
const STOP = new Set(['LOGICIEL', 'PROGICIEL', 'GESTION', 'DE', 'DES', 'DU', 'LA', 'LE', 'LES', 'ET', 'EN', 'SUR', 'AU', 'AUX', 'A', 'D', 'L', 'MODULE',
    'APPLICATION', 'SERVICE', 'SERVICES', 'PORTAIL', 'LOGICIELS', 'SUIVI', 'VOIR', 'DOMAINE', 'PAR', 'POUR', 'ONLINE', 'LIGNE', 'WEB', 'SITE', 'OUTIL', 'BASE', 'BASES']);
const compact = (s) => norm(s).replace(/ /g, '');
const tokens = (s) => norm(s).split(' ').filter((t) => t.length >= 2 && !STOP.has(t));
const NOT_APP = /^(AUTHENTIFICATION|ENVOI|SYNCHRONISATION|LIBRE OFFICE|FIREFOX|APACHE|IIS)/;

/** Prépare les candidats (applications de la carto) une fois pour toutes. */
function prepareCandidates(apps) {
    const df = new Map();
    const list = apps.filter((a) => !NOT_APP.test(norm(a.name))).map((a) => {
        const clean = a.name.replace(/\[.*?\]|\(.*?\)/g, ' ').replace(/^\s*(module|partenaire|partenanaire)\b\s*:?\s*/i, '');
        const t = tokens(clean);
        new Set(t).forEach((x) => df.set(x, (df.get(x) || 0) + 1));
        const words = norm(clean).split(' ').filter(Boolean);
        return { id: a.id, name: a.name, type: a.type, c: compact(clean), t, first: t[0], words, initials: words.map((w) => w[0]).join(''), editor: compact(a.editor || '') };
    });
    return { list, df };
}

const SOFT_PREFIX = /^\s*(voir|le|la|logiciel|progiciel|service|solution|appli|application|module)\b\s*/i;
/** Nom du logiciel tel qu'écrit dans la boîte (« Logiciel X », 2e ligne, ou libellé unique). */
function softwareOf(lines) {
    const explicit = lines.find((l, i) => i > 0 && /^(voir\s+)?(logiciel|progiciel|solution|service)\b/i.test(l.trim()));
    let raw = explicit || lines.slice(1).map((l) => l.replace(/\(.*?\)/g, ' ').trim()).find(Boolean) || lines[0] || '';
    raw = raw.replace(/\(.*?\)/g, ' ').replace(/[«»"“”‘’]/g, ' ').replace(/\bdomaine\b.*$/i, ' ');
    for (let i = 0; i < 4 && SOFT_PREFIX.test(raw); i++) raw = raw.replace(SOFT_PREFIX, '');
    return raw.trim();
}

/** Score de correspondance (0-100) entre une boîte et chaque candidat, meilleurs en tête. */
function scoreNode(node, cand, domain = '') {
    const domT = norm(domain).split(' ').filter((w) => w.length >= 2 && !STOP.has(w));
    const domAcr = norm(domain).split(' ').filter((w) => w.length >= 3).map((w) => w[0]).join('');
    const inDomain = (a) => a.t.some((x) => x === domAcr || domT.some((d) => d.length >= 5 && x.length >= 5 && d.slice(0, 6) === x.slice(0, 6)));
    const lines = node.lines || [];
    const all = lines.join(' ');
    const parens = [...all.matchAll(/\(([^)]{2,40})\)/g)].map((m) => compact(m[1]));
    const softRaw = softwareOf(lines);
    const soft = compact(softRaw), softW = norm(softRaw).split(' ').filter(Boolean), softT = tokens(softRaw);
    const firstWord = softW[0] ? compact(softW[0]) : '';
    const allT = new Set(tokens(all.replace(/\(.*?\)/g, ' ')));
    const prefixCount = soft.length >= 4 ? cand.list.filter((a) => a.c.startsWith(soft) && a.c !== soft).length : 0;
    const res = [];
    for (const a of cand.list) {
        let sc = 0;
        if (!a.c) continue;
        if (soft && a.c === soft) sc = 100;
        else if (soft.length >= 4 && a.c.startsWith(soft)) sc = prefixCount > 1 ? 72 : 88 - Math.min(10, (a.c.length - soft.length) / 2); // « e.SEDIT » seul : ambigu
        else if (a.c.length >= 4 && soft.startsWith(a.c)) sc = 86;
        else if (a.first && softT.includes(a.first) && (a.t.every((x) => x.length < 3 || allT.has(x)) || (a.first.length >= 5 && (cand.df.get(a.first) || 0) <= 1))) sc = 76;
        else if (firstWord.length >= 4 && !STOP.has(firstWord) && a.c.startsWith(firstWord)) {
            // même racine (ex. « eSEDIT GF » / « e.Sedit Gestion Financière ») : départage par les sigles
            const rest = softW.slice(1).map(compact).filter((x) => x.length >= 2);
            const acr = a.initials.slice(1);
            sc = 68 + (rest.some((r) => acr.includes(r) || a.t.includes(r)) ? 12 : 0);
        } else if (parens.includes(a.c) && a.c.length >= 3) sc = 66; // nom entre parenthèses, ex. « (GIR) »
        else {
            const rare = a.t.filter((x) => (cand.df.get(x) || 0) <= 2 && x.length >= 3);
            const hits = rare.filter((x) => allT.has(x));
            if (hits.length) sc = 45 + 10 * hits.length + (hits.includes(firstWord) ? 6 : 0);
        }
        if (!sc) continue;
        if (a.editor && parens.includes(a.editor)) sc += 8; // éditeur confirmé
        if (a.type !== 'application') sc -= 15;
        if (inDomain(a)) sc += 6; // cohérent avec le domaine du schéma (ex. « RH »)
        res.push({ id: a.id, score: Math.min(100, Math.round(sc)) });
    }
    return res.sort((x, y) => y.score - x.score);
}

/**
 * Rapproche chaque boîte d'une fiche : rattachement automatique si le meilleur
 * candidat est sûr (score ≥ 70 et non ambigu), suggestions sinon.
 */
function matchNodes(nodes, apps, domain = '') {
    const cand = prepareCandidates(apps);
    const mapping = {}, suggestions = {};
    for (const node of nodes) {
        if (node.zone === 'externe' || node.category === 'exterieur') continue;
        const r = scoreNode(node, cand, domain);
        if (!r.length) continue;
        const [a, b] = r;
        if (a.score >= 70 && (!b || a.score - b.score >= 8 || (a.score >= 100 && b.score < 100))) mapping[node.el] = a.id;
        suggestions[node.el] = r.slice(0, 5).filter((x) => x.score >= 40);
    }
    return { mapping, suggestions };
}

/** Rapproche les boîtes du périmètre externe (acteurs) des entités de la carto. */
const USAGERS = /^(POPULATION|PATIENTS?|ELUS?|USAGERS?|HABITANTS?|AGENTS?)$/;
function matchActors(nodes, entities) {
    const cands = entities.map((e) => ({ id: e.id, c: compact(e.name.replace(/^\s*(partenaire|partenanaire)\s*:?\s*/i, '')), t: tokens(e.name.replace(/^\s*(partenaire|partenanaire)\s*:?\s*/i, '')) }));
    const mapping = {}, suggestions = {};
    for (const n of nodes) {
        if (n.zone !== 'externe') continue;
        const txt = n.lines.join(' ');
        const c = compact(txt.replace(/\(.*?\)/g, ' ')), t = tokens(txt);
        const res = [];
        for (const a of cands) {
            let sc = 0;
            if (a.c === compact(txt) || a.c === c) sc = 100;
            else if (c.length >= 4 && a.c.startsWith(c.replace(/\.$/, ''))) sc = 85;
            else if (a.c.length >= 4 && c.startsWith(a.c)) sc = 80;
            else { const hits = a.t.filter((x) => x.length >= 3 && t.some((y) => y === x || (y.length >= 5 && x.startsWith(y)) || (x.length >= 5 && y.startsWith(x)))); if (hits.length) sc = 55 + 12 * hits.length; }
            if (sc) res.push({ id: a.id, score: Math.min(100, sc) });
        }
        res.sort((x, y) => y.score - x.score);
        if (res[0] && res[0].score >= 70 && (!res[1] || res[0].score - res[1].score >= 8)) mapping[n.el] = res[0].id;
        if (res.length) suggestions[n.el] = res.slice(0, 5);
    }
    return { mapping, suggestions };
}
const actorKind = (lines) => (USAGERS.test(norm(lines.join(' '))) ? 'Usagers' : 'Partenaire');

module.exports = { matchActors, actorKind, parsePptx, analyzeSlide, matchNodes, zoneOf, bandsOf, parseBoxText, domainOf, plainText, CATEGORIES, norm };
