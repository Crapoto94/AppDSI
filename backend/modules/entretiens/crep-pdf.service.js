/**
 * Génération du PDF du compte-rendu d'entretien professionnel (4 pages A4),
 * reflet du document Excel « CREP catégories A et B » de la DRH.
 * Mise en page fixe : un texte trop long réduit sa taille de police (jusqu'à un minimum). La géométrie des cadres et la mesure
 * du texte viennent de crep-print-layout.js, que le formulaire et le contrôle serveur utilisent aussi : un commentaire accepté
 * à la saisie tient donc toujours dans son cadre. S'il déborde malgré tout (donnée ancienne, import), la troncature est signalée en rouge.
 */
const fs = require('fs');
const path = require('path');
const { PDFDocument, StandardFonts, rgb, degrees } = require('../../shared/lazy').lazy('pdf-lib');
const { LEVELS, normalizeCrep, definitionFor, groupsOf } = require('./crep.definition');
const { N } = require('./crep-form.names');
const L = require('./crep-print-layout');

const W = L.W;
const H = 841.89;
const MX = L.MX;             // marge gauche/droite
const CW = L.CW;             // largeur utile
const BLACK = rgb(0, 0, 0);
const GREY_LINE = rgb(0.6, 0.6, 0.6);
const GREY_FILL = rgb(0.85, 0.85, 0.85);
const BEIGE = rgb(0.83, 0.82, 0.78);
const GREY_TXT = rgb(0.4, 0.4, 0.4);

const pad2 = (n) => String(n).padStart(2, '0');
function fmtDate(v) {
    if (v instanceof Date && !isNaN(v.getTime())) {
        // instant → date du jour à Paris
        const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }).format(v);
        return p;
    }
    const s = String(v || '');
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * @param opts.form  true : PDF « formulaire » (champs AcroForm saisissables hors ligne, prérempli avec le CREP en cours) au lieu du PDF à plat.
 *                   La mise en page est identique : les champs se superposent aux cadres du document imprimé.
 */
async function buildCrepPdf(entretien, annee, opts = {}) {
    const formMode = opts.form === true;
    const formFields = [];   // champs à créer une fois les pages dessinées
    let cdef = null;
    try { cdef = definitionFor(await require('../ep-base/ep-base.service').modeleOfEntretien(entretien)); } catch (e) { /* grille par défaut */ }
    const crep = normalizeCrep(entretien.crep, cdef);
    // Cadres des textes libres : géométrie partagée avec le contrôle de saisie (crep-print-layout.js)
    const B = L.printBoxes(groupsOf(cdef), (cdef && cdef.flags) || {});
    const pdf = await PDFDocument.create();
    pdf.setTitle(`Compte-rendu d'entretien professionnel ${annee || ''}`.trim());
    pdf.setAuthor('DSI Hub - Ville d\'Ivry-sur-Seine');
    const F = {
        // Police sans empattement (équivalent Arial/Calibri). Helvetica est un peu plus large que Calibri : K ajuste les tailles.
        r: await pdf.embedFont(StandardFonts.Helvetica),
        b: await pdf.embedFont(StandardFonts.HelveticaBold),
        i: await pdf.embedFont(StandardFonts.HelveticaOblique),
        bi: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
    };

    let logo = null;
    try { logo = await pdf.embedPng(fs.readFileSync(path.join(__dirname, 'assets', 'logo-ivry.png'))); } catch (e) { /* logo facultatif */ }

    // ── Utilitaires de dessin (coordonnées « top » mesurées depuis le haut de la page) ──
    const safe = (font, text) => L.safeText(text);
    const K = L.K;
    const widthOf = (font, size, t) => font.widthOfTextAtSize(t, size * K);
    const measureWith = (font) => (size, t) => widthOf(font, size, t);
    const wrap = (font, size, text, maxW) => L.wrapLines(text, size, maxW, measureWith(font));

    const draw = (page, text, x, top, { font = F.r, size = 9, color = BLACK, align = 'left', maxW } = {}) => {
        const t = safe(font, text);
        let px = x;
        if (align !== 'left' && maxW) {
            const tw = widthOf(font, size, t);
            px = align === 'center' ? x + (maxW - tw) / 2 : x + maxW - tw;
        }
        page.drawText(t, { x: px, y: H - top - size * 0.8, size: size * K, font, color });
    };

    const rect = (page, x, top, w, h, { stroke = GREY_LINE, fill, lw = 0.6 } = {}) => {
        page.drawRectangle({ x, y: H - top - h, width: w, height: h, ...(stroke ? { borderColor: stroke, borderWidth: lw } : {}), ...(fill ? { color: fill } : {}) });
    };
    const hline = (page, top, x1 = MX, x2 = W - MX, lw = 0.8) => page.drawLine({ start: { x: x1, y: H - top }, end: { x: x2, y: H - top }, thickness: lw, color: BLACK });
    const underline = (page, text, x, top, font, size, align = 'left', maxW) => {
        const tw = widthOf(font, size, safe(font, text));
        const px = align === 'center' && maxW ? x + (maxW - tw) / 2 : x;
        page.drawLine({ start: { x: px, y: H - top - size * 1.0 }, end: { x: px + tw, y: H - top - size * 1.0 }, thickness: 0.6, color: BLACK });
    };

    /** Texte libre dans une zone : taille réduite si besoin (même calcul que le contrôle de saisie) ; troncature signalée en dernier recours. */
    function fitText(page, text, x, top, w, h, { font = F.r, maxSize = L.MAX_SIZE, minSize = L.MIN_SIZE, padding = L.PADDING, color = BLACK, prefix = '' } = {}) {
        const fit = L.fitInfo(text, { w, h, maxSize, minSize, padding, prefix }, measureWith(font));
        if (!fit.lines.length) return;
        const innerW = w - 2 * padding;
        const { size } = fit;
        let lines = fit.lines;
        let cut = false;
        if (!fit.fits) {
            lines = lines.slice(0, fit.maxLines);
            const mark = ' […] TEXTE TRONQUÉ';
            let last = lines[fit.maxLines - 1];
            while (last.length > 0 && widthOf(font, size, last) + widthOf(F.b, size, mark) > innerW) last = last.slice(0, -1);
            lines[fit.maxLines - 1] = last;
            cut = mark;
        }
        lines.forEach((ln, i) => draw(page, ln, x + padding, top + padding + i * size * L.LINE, { font, size, color }));
        if (cut) {
            const last = lines[lines.length - 1];
            draw(page, cut, x + padding + widthOf(font, size, last), top + padding + (lines.length - 1) * size * L.LINE, { font: F.b, size, color: rgb(0.8, 0, 0) });
        }
    }

    const box = (page, text, x, top, w, h, opts = {}) => {
        rect(page, x, top, w, h, { fill: opts.fill });
        if (formMode && opts.field) {
            // Mode formulaire : le cadre reste dessiné, le texte devient un champ saisissable (multiligne sauf indication contraire)
            const inset = opts.fieldInset || 0;
            formFields.push({ kind: 'text', page, name: opts.field, value: String(text ?? ''), x: x + inset, top, w: w - inset, h, multiline: opts.single ? false : true, size: opts.maxSize || L.MAX_SIZE });
            return;
        }
        fitText(page, text, x, top, w, h, opts);
    };

    /** Cadre de texte libre d'un champ du CREP (position et taille issues de crep-print-layout.js). */
    const cbox = (page, path, text, opts = {}) => {
        const b = B[path];
        box(page, text, b.x, b.top, b.w, b.h, { ...opts, prefix: b.prefix });
    };

    const bar = (page, text, top, h = 18, x = MX, w = CW) => {
        rect(page, x, top, w, h, { stroke: BLACK, fill: GREY_FILL, lw: 0.9 });
        draw(page, text, x, top + (h - 9.5) / 2, { font: F.b, size: 9.5, align: 'center', maxW: w });
    };

    // ════════════════════ PAGE 1 ════════════════════
    let page = pdf.addPage([W, H]);
    if (logo) {
        const lw = 70, lh = (logo.height / logo.width) * lw;
        page.drawImage(logo, { x: (W - lw) / 2, y: H - 22 - lh, width: lw, height: lh });
    }
    // Logos propres au modèle (ex. CCAS) : à gauche de celui de la Ville.
    for (const extra of ((cdef && cdef.logos_extra) || []).slice(0, 2)) {
        try {
            const buf = Buffer.from(extra.b64, 'base64');
            const img = extra.mime === 'image/png' ? await pdf.embedPng(buf) : await pdf.embedJpg(buf);
            const eh = 38, ew = Math.min(120, (img.width / img.height) * eh);
            page.drawImage(img, { x: MX + 32, y: H - 22 - eh, width: ew, height: eh });
        } catch (e) { /* logo facultatif */ }
    }
    draw(page, `COMPTE-RENDU D’ENTRETIEN PROFESSIONNEL ${annee || ''}`.trim(), MX, 90, { font: F.b, size: 16, align: 'center', maxW: CW });
    const titreModele = (cdef && cdef.titre) || (cdef && cdef.categorie === 'C' ? 'CATEGORIE C' : 'CATEGORIE A ET B');
    draw(page, titreModele, MX, 110, { font: F.b, size: 12, align: 'center', maxW: CW });
    hline(page, 126);

    const agentNom = `${String(entretien.agent_nom || '').toUpperCase()} ${String(entretien.agent_prenom || '').toUpperCase()}`.trim();
    const ident = [
        ['Agent :', agentNom],
        ['Direction/Service :', entretien.service || entretien.direction || ''],
        ['Fonctions exercées :', entretien.poste || ''],
        ['Grade actuel :', crep.grade || entretien.agent_grade || ''],
    ];
    ident.forEach(([label, value], i) => {
        const top = 136 + i * 15;
        draw(page, label, MX, top, { font: F.b, size: 10, align: 'right', maxW: 110 });
        if (formMode && i === 3) {
            // Grade actuel : seul champ d'identité saisissable (les autres viennent de la base RH)
            formFields.push({ kind: 'text', page, name: N.grade, value: String(value || ''), x: MX + 116, top: top - 2, w: CW - 120, h: 15, multiline: false, size: 10 });
            return;
        }
        draw(page, value, MX + 116, top, { size: 10 });
    });

    // Dates
    const dateCols = [
        { x: MX + 10, w: 150, label: 'Date de convocation :', value: fmtDate(crep.date_convocation || entretien.date_convocation_auto), field: N.date_convocation },
        { x: MX + 190, w: 130, label: 'Date de l\'entretien :', value: fmtDate(crep.date_entretien || entretien.date_entretien), field: N.date_entretien },
        { x: MX + 340, w: 195, label: 'Date de notification agent :', value: fmtDate(crep.date_notification || entretien.crep_sent_at), field: N.date_notification },
    ];
    dateCols.forEach(c => {
        draw(page, c.label, c.x, 206, { font: F.b, size: 9.5 });
        box(page, c.value, c.x, 222, c.w, 24, { size: 10, field: c.field, single: true });
    });
    hline(page, 256, MX, W - MX, 0.6);
    draw(page, 'Nom de l’évaluateur (N+1)', MX + 6, 266, { font: F.b, size: 10 });
    box(page, crep.evaluateur_nom || entretien.evaluator_nom || '', MX + 150, 260, CW - 150, 24, { size: 10, field: N.evaluateur_nom, single: true });
    hline(page, 292, MX, W - MX, 0.6);
    draw(page, 'Rappel des missions de l\'agent :', MX + 6, 298, { font: F.b, size: 10 });
    cbox(page, 'missions', crep.missions, { field: N.missions });
    hline(page, 396);

    draw(page, 'VOLET 1 – BILAN DE L’ANNEE ECOULEE', MX, 404, { font: F.b, size: 13, align: 'center', maxW: CW });

    // Tableau des objectifs
    const cols = L.OBJ_COLS;
    const cx = [MX, MX + cols[0], MX + cols[0] + cols[1]];
    const headTop = L.OBJ_HEAD_TOP;
    ['Rappel des objectifs de travail de l’année écoulée', 'Observations', 'Niveau de réalisation *'].forEach((t, i) => {
        rect(page, cx[i], headTop, cols[i], 24, { stroke: BLACK, fill: GREY_FILL, lw: 0.9 });
        if (i === 2) {
            draw(page, 'Niveau de', cx[i], headTop + 3, { font: F.b, size: 8, align: 'center', maxW: cols[i] });
            draw(page, 'réalisation *', cx[i], headTop + 12, { font: F.b, size: 8, align: 'center', maxW: cols[i] });
        } else {
            draw(page, t, cx[i], headTop + 7, { font: F.b, size: 9.5, align: 'center', maxW: cols[i] });
        }
    });
    const rowH = L.OBJ_ROW_H;
    crep.objectifs_ecoules.forEach((o, i) => {
        const top = headTop + 24 + i * rowH;
        if (formMode) {
            box(page, '', cx[0], top, cols[0], rowH, {});
            draw(page, `${i + 1}.`, cx[0] + 3, top + 4, { size: 9 });
            formFields.push({ kind: 'text', page, name: N.oeObjectif(i), value: o.objectif, x: cx[0] + 14, top: top + 1, w: cols[0] - 15, h: rowH - 2, multiline: true, size: 9 });
            cbox(page, `objectifs_ecoules.${i}.observations`, o.observations, { field: N.oeObservations(i) });
            rect(page, cx[2], top, cols[2], rowH);
            formFields.push({ kind: 'dropdown', page, name: N.oeNiveau(i), value: o.niveau, options: ['', 'A', 'PA', 'NA'], x: cx[2] + 12, top: top + rowH / 2 - 10, w: cols[2] - 24, h: 20, size: 11 });
            return;
        }
        cbox(page, `objectifs_ecoules.${i}.objectif`, o.objectif);
        cbox(page, `objectifs_ecoules.${i}.observations`, o.observations);
        rect(page, cx[2], top, cols[2], rowH);
        if (o.niveau) draw(page, o.niveau, cx[2], top + rowH / 2 - 6, { font: F.b, size: 12, align: 'center', maxW: cols[2] });
    });
    const obsTop = headTop + 24 + 4 * rowH + 6;
    bar(page, 'Observations complémentaires (contexte, faits marquants, acquis professionnels)', obsTop);
    cbox(page, 'observations_complementaires', crep.observations_complementaires, { field: N.observations_complementaires });
    draw(page, '* Atteint (A), Partiellement atteint (PA), Non atteint (NA)', MX, 818, { size: 8.5 });

    // ════════════════════ PAGE 2 ════════════════════
    page = pdf.addPage([W, H]);
    const t2 = 'Appréciation de la valeur professionnelle dans le cadre du bilan de l’année écoulée';
    draw(page, t2, MX, 40, { font: F.b, size: 11.5, align: 'center', maxW: CW });
    underline(page, t2, MX, 40, F.b, 11.5, 'center', CW);

    const labW = 300;
    const lvW = (CW - labW) / 3;
    const lx = (k) => MX + labW + k * lvW;
    let top = 68;
    LEVELS.forEach((lv, k) => {
        rect(page, lx(k), top, lvW, 30, { stroke: BLACK, fill: GREY_FILL, lw: 0.9 });
        const lines = wrap(F.b, 7.5, lv.label, lvW - 6);
        lines.forEach((ln, j) => draw(page, ln, lx(k), top + 15 - (lines.length * 9) / 2 + j * 9, { font: F.b, size: 7.5, align: 'center', maxW: lvW }));
    });
    top += 30;

    const drawCheckRow = (item, rowTop, rowHeight, withLead) => {
        rect(page, MX, rowTop, labW, rowHeight, { stroke: BLACK, lw: 0.7 });
        // case(s)
        for (let k = 0; k < 3; k++) {
            rect(page, lx(k), rowTop, lvW, rowHeight, { stroke: BLACK, lw: 0.7 });
            const bx = lx(k) + lvW / 2 - 4, by = rowTop + rowHeight / 2 - 4;
            if (formMode) {
                // Bouton radio à la place de la case : un seul niveau possible par critère
                formFields.push({ kind: 'radio', page, name: N.valeur(item.key), option: LEVELS[k].key, selected: crep.valeur[item.key], x: bx - 1, top: by - 1, w: 10, h: 10 });
                continue;
            }
            page.drawRectangle({ x: bx, y: H - by - 8, width: 8, height: 8, borderColor: BLACK, borderWidth: 0.8 });
            if (crep.valeur[item.key] === LEVELS[k].key) {
                page.drawLine({ start: { x: bx + 1, y: H - by - 7 }, end: { x: bx + 7, y: H - by - 1 }, thickness: 1.4, color: BLACK });
                page.drawLine({ start: { x: bx + 1, y: H - by - 1 }, end: { x: bx + 7, y: H - by - 7 }, thickness: 1.4, color: BLACK });
            }
        }
        if (withLead && item.lead) {
            // « Sens du service public » en gras souligné, suite en normal
            const rest = item.label.slice(item.lead.length);
            draw(page, item.lead, MX + 5, rowTop + 5, { font: F.b, size: 9 });
            underline(page, item.lead, MX + 5, rowTop + 5, F.b, 9);
            const lw = widthOf(F.b, 9, item.lead) + 3;
            const lines = wrap(F.r, 9, rest, labW - 10 - lw);
            draw(page, lines[0] || '', MX + 5 + lw, rowTop + 5, { size: 9 });
            const remaining = wrap(F.r, 9, lines.slice(1).join(' '), labW - 10);
            remaining.forEach((ln, j) => draw(page, ln, MX + 5, rowTop + 16 + j * 10.5, { size: 9 }));
        } else {
            const lines = wrap(F.r, 9, item.label, labW - 10);
            const startTop = rowTop + rowHeight / 2 - (lines.length * 10.5) / 2 + 1;
            lines.forEach((ln, j) => draw(page, ln, MX + 5, startTop + j * 10.5, { size: 9 }));
        }
    };

    // Hauteurs de lignes de la grille : même calcul que la place réservée à l'appréciation générale (crep-print-layout.js)
    const grille = L.grilleLayout(groupsOf(cdef));
    for (const g of grille.rows) {
        if (g.title) {
            draw(page, g.title, MX + 4, g.titleTop, { font: F.b, size: 9.5 });
            underline(page, g.title, MX + 4, g.titleTop, F.b, 9.5);
        }
        for (const r of g.items) drawCheckRow(r.item, r.top, r.h, !!r.item.lead);
    }

    const t3 = 'Appréciation générale sur l’exercice des missions';
    draw(page, t3, MX, grille.titleTop, { font: F.b, size: 12, align: 'center', maxW: CW });
    underline(page, t3, MX, grille.titleTop, F.b, 12, 'center', CW);
    cbox(page, 'appreciation_generale', crep.appreciation_generale, { field: N.appreciation_generale });
    draw(page, 'L’appréciation de la valeur professionnelle sera prise en compte pour l’avancement de grade et la promotion interne', MX, 814, { font: F.bi, size: 8.5, align: 'center', maxW: CW });

    // ════════════════════ PAGE 3 ════════════════════
    page = pdf.addPage([W, H]);
    const t4 = 'VOLET 2 – ECHANGES SUR LES PERSPECTIVES DE L’ANNEE A VENIR';
    draw(page, t4, MX, 40, { font: F.b, size: 13, align: 'center', maxW: CW });
    underline(page, t4, MX, 40, F.b, 13, 'center', CW);
    if (!cdef || !cdef.flags || cdef.flags.objectifs_service !== false) {
        draw(page, 'Rappel des objectifs du service/de la direction :', MX + 6, 66, { font: F.b, size: 10 });
        cbox(page, 'objectifs_service', crep.objectifs_service, { field: N.objectifs_service });
    }

    bar(page, 'Objectifs individuels de travail de l’année à venir', 242);
    const half = CW / 2;
    rect(page, MX, 260, half, 20, { stroke: BLACK, fill: GREY_FILL, lw: 0.9 });
    rect(page, MX + half, 260, half, 20, { stroke: BLACK, fill: GREY_FILL, lw: 0.9 });
    draw(page, 'Descriptif', MX, 265, { font: F.b, size: 10, align: 'center', maxW: half });
    draw(page, 'Moyens et échéances', MX + half, 265, { font: F.b, size: 10, align: 'center', maxW: half });
    const rh3 = L.FUT_ROW_H;
    crep.objectifs_futurs.forEach((o, i) => {
        const rt = L.FUT_TOP + i * rh3;
        if (formMode) {
            box(page, '', MX, rt, half, rh3, {});
            draw(page, `${i + 1}.`, MX + 3, rt + 4, { size: 9.5 });
            formFields.push({ kind: 'text', page, name: N.ofDescriptif(i), value: o.descriptif, x: MX + 14, top: rt + 1, w: half - 15, h: rh3 - 2, multiline: true, size: 9.5 });
            cbox(page, `objectifs_futurs.${i}.moyens`, o.moyens, { field: N.ofMoyens(i) });
            return;
        }
        cbox(page, `objectifs_futurs.${i}.descriptif`, o.descriptif);
        cbox(page, `objectifs_futurs.${i}.moyens`, o.moyens);
    });
    const ft = L.FUT_TOP + 4 * rh3 + 8;
    bar(page, 'Actions de formation à envisager (Inscriptions à faire ultérieurement)', ft);
    const labelW = L.FORM_LABEL_W;
    const frh = L.FORM_ROW_H;
    [
        ['Formations obligatoires (statutaires et réglementaires)', crep.formations.obligatoires, N.formObligatoires, 'formations.obligatoires'],
        ['Autres formations métiers', crep.formations.metiers, N.formMetiers, 'formations.metiers'],
        ['Formations liées à l’accompagnement des parcours et ou à un projet professionnel', crep.formations.parcours, N.formParcours, 'formations.parcours'],
    ].forEach(([label, value, field, path], i) => {
        const rt = ft + 18 + i * frh;
        rect(page, MX, rt, labelW, frh, { stroke: BLACK, lw: 0.8 });
        const lines = wrap(F.b, 9, label, labelW - 12);
        lines.forEach((ln, j) => draw(page, ln, MX, rt + frh / 2 - (lines.length * 10.5) / 2 + j * 10.5, { font: F.b, size: 9, align: 'center', maxW: labelW }));
        cbox(page, path, value, { field });
    });

    // Mode formulaire : mention dans les cadres que le PDF ne permet pas de remplir (renvoi à la page d'information)
    const lockedNote = (pg, x, top) => {
        draw(pg, 'Cadre non remplissable dans ce PDF : à écrire à la main par l’agent·e, sur la version imprimée.', x, top + 4, { font: F.i, size: 8, align: 'center', maxW: CW, color: GREY_TXT });
        draw(pg, '(voir la page d’information en fin de document)', x, top + 15, { font: F.i, size: 7.5, align: 'center', maxW: CW, color: GREY_TXT });
    };

    // ════════════════════ PAGE 4 ════════════════════
    page = pdf.addPage([W, H]);
    bar(page, 'Perspectives d’évolution en termes de missions, de carrière et de mobilité', 56, 12);
    draw(page, '1. Evolution des missions et/ou de carrière :', MX + 6, 68, { font: F.b, size: 10 });
    cbox(page, 'evolution', crep.evolution, { field: N.evolution });
    draw(page, '2. Mobilité :', MX + 6, 154, { font: F.b, size: 10 });
    cbox(page, 'mobilite', crep.mobilite, { field: N.mobilite });

    const t5 = 'Observations de l’agent sur les conditions de travail et le fonctionnement du service';
    draw(page, t5, MX, 242, { font: F.b, size: 10.5, align: 'center', maxW: CW });
    underline(page, t5, MX, 242, F.b, 10.5, 'center', CW);
    draw(page, '(A remplir par l’agent)', MX, 257, { font: F.i, size: 8.5, align: 'center', maxW: CW });
    cbox(page, 'obs_agent_conditions', formMode ? '' : crep.obs_agent_conditions);
    if (formMode) lockedNote(page, MX, 270);

    const t6 = 'Observations de l’agent sur l’entretien';
    draw(page, t6, MX, 400, { font: F.b, size: 10.5, align: 'center', maxW: CW });
    underline(page, t6, MX, 400, F.b, 10.5, 'center', CW);
    draw(page, '(A remplir par l’agent)', MX, 415, { font: F.i, size: 8.5, align: 'center', maxW: CW });
    cbox(page, 'obs_agent_entretien', formMode ? '' : crep.obs_agent_entretien);
    if (formMode) lockedNote(page, MX, 428);

    // Signatures
    const sigTop = 556, sigH = 80, sw = CW / 2;
    rect(page, MX, sigTop, sw, sigH, { stroke: BLACK, lw: 1.2 });
    rect(page, MX + sw, sigTop, sw, sigH, { stroke: BLACK, lw: 1.2 });
    draw(page, 'DATE ET SIGNATURE DE L’AGENT :', MX + 8, sigTop + 6, { font: F.b, size: 7.5 });
    draw(page, '(Dans les 15 jours suivant la notification par le N+1)', MX + 8, sigTop + 17, { font: F.i, size: 8.5 });
    if (formMode) for (const x0 of [MX, MX + sw]) draw(page, 'Signature manuscrite, après impression (non remplissable)', x0, sigTop + 64, { font: F.i, size: 7.5, align: 'center', maxW: sw, color: GREY_TXT });
    draw(page, 'DATE ET SIGNATURE DE L’ÉVALUATEUR', MX + sw + 8, sigTop + 6, { font: F.b, size: 7.5 });
    draw(page, '(le N+1) :', MX + sw + 8 + widthOf(F.b, 7.5, 'DATE ET SIGNATURE DE L’ÉVALUATEUR') + 8, sigTop + 6, { font: F.i, size: 8.5 });
    // Dates de signature = date de validation par l'agent (les signatures sont apposées par le parapheur)
    const manuscrit = crep.origine === 'manuscrit';
    const signDate = manuscrit ? '' : fmtDate(entretien.crep_agent_validated_at);
    if (manuscrit) {
        // Transcription d'un document papier : pas de signature sur ce document, l'original signé est conservé à part
        for (const x0 of [MX, MX + sw]) {
            draw(page, 'Document original', x0, sigTop + 38, { font: F.b, size: 11, align: 'center', maxW: sw });
            draw(page, 'manuscrit signé', x0, sigTop + 53, { font: F.b, size: 11, align: 'center', maxW: sw });
        }
    }
    if (signDate) {
        draw(page, `Le ${signDate}`, MX, sigTop + 6, { font: F.b, size: 8.5, align: 'right', maxW: sw - 8 });
        draw(page, `Le ${signDate}`, MX + sw, sigTop + 6, { font: F.b, size: 8.5, align: 'right', maxW: sw - 8 });
    }

    draw(page, 'Observations et Visa de l’Autorité Territoriale :', MX + 4, 646, { font: F.b, size: 10 });
    if (formMode) draw(page, 'Réservé à l’autorité territoriale (non remplissable)', MX, 646, { font: F.i, size: 7.5, align: 'right', maxW: CW - 4, color: GREY_TXT });
    rect(page, MX, 660, CW, 70, { stroke: null, fill: BEIGE });
    { const v = B.visa_autorite; fitText(page, crep.visa_autorite, v.x, v.top, v.w, v.h); }

    // Voies de recours (texte réglementaire fixe)
    let rt = 742;
    const line = (txt, font, size = 7.6) => { draw(page, txt, MX + 6, rt, { font, size }); rt += 10.2; };
    draw(page, 'Voies de recours', MX + 6, rt, { font: F.bi, size: 7.8 });
    underline(page, 'Voies de recours', MX + 6, rt, F.bi, 7.8);
    rt += 10.5;
    draw(page, 'Demande de révision du compte rendu :', MX + 6, rt, { font: F.bi, size: 7.8 });
    draw(page, ' Article 7 du décret n°2014-1526 du 16 décembre 2014', MX + 6 + widthOf(F.bi, 7.8, 'Demande de révision du compte rendu :'), rt, { font: F.i, size: 7.6 });
    rt += 10.2;
    line('- auprès de l’autorité territoriale (dans un délai de 15 jours francs après notification du compte rendu)', F.i);
    line('- puis saisine des membres de la CAP compétente (à compter d’un mois après réception de la réponse de l’autorité territoriale)', F.i);
    line('Recours pour excès de pouvoir :', F.bi, 7.8);
    line('Auprès de l’autorité territoriale (recours gracieux) dans un délai de deux mois après réception de la réponse de la CAP', F.i);
    line('Auprès du Tribunal Administratif dans un délai de deux mois à compter de la présente notification', F.bi);

    // Filigrane : ce document n'est pas l'original (transcription numérique d'un manuscrit signé)
    if (manuscrit) {
        const wm = rgb(0.75, 0.1, 0.1);
        const ang = 40 * Math.PI / 180;
        for (const pg of pdf.getPages()) {
            const lines = [['DOCUMENT', 70], ['NON CONTRACTUEL', 50]];
            lines.forEach(([txt, size], k) => {
                const w = F.b.widthOfTextAtSize(txt, size);
                // centre du texte au centre de la page, décalé perpendiculairement à la diagonale pour la 2e ligne
                const off = (k === 0 ? 38 : -32);
                const cx = W / 2 - off * Math.sin(ang), cy = H / 2 + off * Math.cos(ang);
                pg.drawText(txt, { x: cx - (w / 2) * Math.cos(ang), y: cy - (w / 2) * Math.sin(ang), size, font: F.b, color: wm, opacity: 0.16, rotate: degrees(40) });
            });
            const foot = 'Transcription numérique d’un document manuscrit — NON CONTRACTUEL : l’original papier signé fait foi';
            pg.drawText(foot, { x: (W - F.i.widthOfTextAtSize(foot, 7.5)) / 2, y: 14, size: 7.5, font: F.i, color: wm, opacity: 0.85 });
        }
    }

    // Dashcode (QR code) en haut à gauche de chaque page : permet de reconnaître l'entretien et le numéro de page
    // lors de la numérisation en lot des CREP (pages mélangées) — cf. crep-return.service.js. Option de campagne (activé par défaut).
    if (opts.qr !== undefined ? opts.qr !== false : await qrEnabled(entretien)) {
        const pages = pdf.getPages();
        pages.forEach((pg, i) => {
            const label = pageCode(entretien.id, i + 1);
            drawDashcode(pg, label);
        });
    }

    if (formMode) {
        const form = pdf.getForm();
        const groups = new Map();
        const yOf = (f) => H - f.top - f.h;
        for (const f of formFields) {
            if (f.kind === 'text') {
                const tf = form.createTextField(f.name);
                if (f.multiline) tf.enableMultiline();
                tf.setText(safe(F.r, f.value) || undefined);
                tf.addToPage(f.page, { x: f.x + 1, y: yOf(f) + 1, width: f.w - 2, height: f.h - 2, font: F.r, textColor: BLACK, borderWidth: 0 });
                tf.setFontSize(f.size || 9);
            } else if (f.kind === 'dropdown') {
                const dd = form.createDropdown(f.name);
                dd.addOptions(f.options);
                if (f.value) dd.select(f.value);
                dd.addToPage(f.page, { x: f.x, y: yOf(f), width: f.w, height: f.h, font: F.b, textColor: BLACK, borderColor: GREY_LINE, borderWidth: 0.6 });
                dd.setFontSize(f.size || 11);
            } else if (f.kind === 'radio') {
                let rg = groups.get(f.name);
                if (!rg) { rg = form.createRadioGroup(f.name); groups.set(f.name, rg); }
                rg.addOptionToPage(f.option, f.page, { x: f.x, y: yOf(f), width: f.w, height: f.h, borderColor: BLACK, borderWidth: 0.8, textColor: BLACK });
            }
        }
        for (const [, rg] of groups) {
            const sel = formFields.find(f => f.kind === 'radio' && groups.get(f.name) === rg && f.selected === f.option);
            if (sel) rg.select(sel.option);
        }
        // Page d'information (à ne pas imprimer) : pourquoi les commentaires et signatures ne sont pas remplissables
        {
            const ip = pdf.addPage([W, H]);
            draw(ip, 'PAGE D’INFORMATION — NE PAS IMPRIMER', MX, 50, { font: F.b, size: 14, align: 'center', maxW: CW });
            hline(ip, 74);
            draw(ip, 'Pourquoi les 2 cadres de l’agent·e et les signatures ne sont-ils pas remplissables dans ce PDF ?', MX, 92, { font: F.b, size: 10.5 });
            const pts = [
                'Ce PDF sert à renseigner la partie de l’évaluateur·rice (N+1) sans connexion. Les cadres « Observations de l’agent·e » (page 4), les signatures et le visa de l’autorité territoriale ne sont donc volontairement pas modifiables ici.',
                '1. Il faut d’abord téléverser dans l’application ce CREP PDF renseigné (1er téléversement) : l’application reprend la saisie, puis la partie évaluateur est validée.',
                '2. Le CREP est ensuite imprimé (pages 1 à 4 seulement) et remis à l’agent·e.',
                '3. Les commentaires de l’agent·e (conditions de travail, entretien) doivent être écrits par l’agent·e lui-même, à la main, sur la version imprimée.',
                '4. Les signatures de l’agent·e et de l’évaluateur·rice doivent être faites « à la main » sur la version imprimée.',
                '5. Le CREP signé devra ensuite être numérisé, puis téléversé dans l’application (2e téléversement) : l’outil y récupère les 2 cadres de l’agent·e et contrôle les signatures.',
            ];
            let ty = 112;
            for (const [k, t] of pts.entries()) {
                const lines = wrap(F.r, 10, t, CW - 8);
                lines.forEach((ln, j) => draw(ip, ln, MX + 4, ty + j * 13, { size: 10, font: k === 0 ? F.i : F.r }));
                ty += lines.length * 13 + 9;
            }
        }
        // Marqueur d'identification : rattache le PDF à CET entretien (contrôlé à la réimportation)
        const meta = form.createTextField(N.meta);
        meta.setText(formToken(entretien.id));
        meta.addToPage(pdf.getPage(0), { x: 0, y: 0, width: 1, height: 1, hidden: true, borderWidth: 0 });
        pdf.setSubject(`CREP-FORM ${formToken(entretien.id)}`);
        // Pied de page de la 1re page : mode d'emploi (discret, il s'imprime avec le document)
        const note = 'Formulaire DSI Hub : à renseigner dans Adobe Acrobat Reader puis à réimporter dans l’application, ou à imprimer.';
        pdf.getPage(0).drawText(safe(F.i, note), { x: MX, y: 8, size: 6.5, font: F.i, color: rgb(0.45, 0.45, 0.45) });
        form.updateFieldAppearances(F.r);
    }

    return Buffer.from(await pdf.save());
}

/** Option « QR code » de la campagne de l'entretien (activée par défaut, y compris pour un document sans campagne). */
async function qrEnabled(entretien) {
    try {
        if (!entretien || !entretien.campaign_id) return true;
        const { pgDb } = require('../../shared/database');
        const c = await pgDb.get('SELECT qr_code FROM hub_entretiens.campaigns WHERE id = ?', [entretien.campaign_id]);
        return !c || c.qr_code !== false;
    } catch (e) { return true; }
}

/** Code de page : « EPC.<id>.<page>.<signature courte> » (signé : un QR code forgé ou d'un autre système est ignoré). */
function pageCode(id, page, key = require('../../shared/config').SECRET_KEY) {
    const sig = require('crypto').createHmac('sha256', key).update(`ep-crep-page:${id}:${page}`).digest('hex').slice(0, 6);
    return `EPC.${id}.${page}.${sig}`;
}

/** Codes acceptés : clé courante puis anciennes clés (CREP imprimés avant un changement de JWT_SECRET). */
function acceptedPageCodes(id, page) {
    return [pageCode(id, page)].concat(require('../../shared/config').PREVIOUS_SECRET_KEYS.map((k) => pageCode(id, page, k)));
}

/**
 * Lit un code de page ; renvoie { id, page } ou null si le format est invalide.
 * Par défaut la signature doit être celle de cette instance ; en mode tolérant (numérisation en lot), un code bien formé mais signé par une autre
 * instance (autre clé secrète : CREP imprimé depuis un autre serveur) est accepté avec `unverified: true` — l'administrateur vérifie de toute façon le regroupement.
 */
function parsePageCode(text, lenient = false) {
    const m = String(text || '').trim().match(/^EPC\.(\d+)\.(\d+)\.([0-9a-f]{6})$/);
    if (!m) return null;
    const id = Number(m[1]), page = Number(m[2]);
    if (acceptedPageCodes(id, page).includes(m[0])) return { id, page };
    return lenient ? { id, page, unverified: true } : null;
}

/** Dessine le QR code (vectoriel, net à l'impression) dans le coin supérieur gauche, hors de la zone non imprimable des imprimantes. */
function drawDashcode(page, code) {
    const QRCode = require('qrcode');
    const qr = QRCode.create(code, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const size = 44, cell = size / n;     // 44 pt (~15 mm) : lisible même sur un scan de qualité moyenne
    const x0 = 14, top0 = 8, quiet = 3;   // 14 pt (~5 mm) du bord gauche ; zone blanche autour du code
    page.drawRectangle({ x: x0 - quiet, y: H - top0 - size - quiet, width: size + 2 * quiet, height: size + 2 * quiet, color: rgb(1, 1, 1) });
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (qr.modules.get(r, c)) page.drawRectangle({ x: x0 + c * cell, y: H - top0 - (r + 1) * cell, width: cell, height: cell, color: rgb(0, 0, 0) });
    }
}

/** Jeton d'identification du PDF formulaire : « EP<id>.<signature courte> » (HMAC du numéro d'entretien). */
function formToken(id, key = require('../../shared/config').SECRET_KEY) {
    const sig = require('crypto').createHmac('sha256', key).update(`ep-crep-form:${id}`).digest('hex').slice(0, 12);
    return `EP${id}.${sig}`;
}

/** Jetons acceptés à l'import : clé courante puis anciennes clés (formulaires téléchargés avant un changement de JWT_SECRET). */
function acceptedFormTokens(id) {
    return [formToken(id)].concat(require('../../shared/config').PREVIOUS_SECRET_KEYS.map((k) => formToken(id, k)));
}

module.exports = { buildCrepPdf, formToken, acceptedFormTokens, pageCode, parsePageCode };
