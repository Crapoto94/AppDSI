/**
 * Génère magapp-frontend/src/ep/crepPrintMetrics.ts : largeurs et crénage Helvetica (encodage WinAnsi) utilisés par le PDF du CREP.
 * Le formulaire de saisie mesure ainsi les commentaires exactement comme crep-print-layout.js (et donc comme le PDF).
 *   node backend/modules/entretiens/tools/gen-crep-print-metrics.js
 */
const fs = require('fs');
const path = require('path');
const L = require('../crep-print-layout');

const chars = [];
for (let c = 32; c < 0x2200; c++) { const ch = String.fromCodePoint(c); if (L.encodable(ch)) chars.push(ch); }
// Largeur à la taille 1000/K : entière, égale à la largeur du glyphe en unités de police
const unit = (t) => Math.round(L.widthOf(1000 / L.K, t));
const widths = chars.map(unit);
const kern = {};
for (const a of chars) for (const b of chars) {
    const k = unit(a + b) - unit(a) - unit(b);
    if (k) kern[a + b] = k;
}
const out = `// Fichier généré par backend/modules/entretiens/tools/gen-crep-print-metrics.js — ne pas modifier à la main.
// Métriques Helvetica (unités de police /1000, encodage WinAnsi) du PDF du CREP : largeur de chaque caractère imprimable et crénage des paires.
export const CHARS = ${JSON.stringify(chars.join(''))};
export const WIDTHS: number[] = ${JSON.stringify(widths)};
export const KERN: Record<string, number> = ${JSON.stringify(kern)};
`;
const dest = path.join(__dirname, '..', '..', '..', '..', 'magapp-frontend', 'src', 'ep', 'crepPrintMetrics.ts');
fs.writeFileSync(dest, out);
console.log(`${dest} : ${chars.length} caractères, ${Object.keys(kern).length} paires de crénage, ${out.length} octets`);
