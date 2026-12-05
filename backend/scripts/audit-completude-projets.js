// Audit de complétude du portefeuille projets (lecture seule).
// Applique les règles de modules/projets/gouvernance.js à tous les projets non archivés
// et écrit un rapport Markdown : projets DG / autres, informations manquantes par projet.
//
//   node backend/scripts/audit-completude-projets.js [fichier-sortie.md]
//
// Sans argument, écrit docs/AUDIT-COMPLETUDE-PROJETS-AAAA-MM-JJ.md.

const path = require('path');
const fs = require('fs');
const { pgDb, pool } = require('../shared/pg_db');
const gouvernance = require('../modules/projets/gouvernance');

const LIBELLES = {
    idee: 'Idée', demande_initiale: 'Demande initiale', etude_dsi: 'Étude DSI', arbitrage: 'Arbitrage',
    planification: 'Planification', en_cours: 'En cours', en_recette: 'En recette', en_cloture: 'En clôture',
    cloture: 'Clôturé', en_pause: 'En pause', suspendu: 'Suspendu', refuse: 'Refusé', abandonne: 'Annulé',
};
const HORS_SUIVI = ['idee', 'cloture', 'refuse', 'abandonne'];
const cellule = (t) => String(t ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

(async () => {
    const projets = await pgDb.all(`SELECT * FROM projets.projets WHERE date_archivage IS NULL ORDER BY score_total DESC, code`);
    await gouvernance.enrichir(pgDb, projets);

    const suivis = projets.filter(p => !HORS_SUIVI.includes(p.statut) && !p.est_regroupement);
    const dg = suivis.filter(p => p.est_dg);
    const autres = suivis.filter(p => !p.est_dg);
    const incomplets = suivis.filter(p => p.completude.manques.length);
    const critiques = suivis.filter(p => p.completude.niveau === 'critique');

    // Fréquence de chaque manque
    const freq = new Map();
    for (const p of suivis) for (const m of p.completude.manques) {
        const f = freq.get(m.code) || { libelle: m.libelle.replace(/\s*\(.*\)$/, ''), n: 0 };
        f.n++; freq.set(m.code, f);
    }

    const date = new Date().toLocaleDateString('fr-FR');
    let md = `# Audit de complétude du portefeuille projets\n\n` +
        `Situation au ${date}. Projets suivis : engagés ou demandés, hors idées, clôturés, refusés, annulés et regroupements.\n` +
        `Règles : \`backend/modules/projets/gouvernance.js\` (méthode de conduite des projets numériques).\n\n` +
        `## Synthèse\n\n| Indicateur | Nombre |\n|---|---|\n` +
        `| Projets suivis | ${suivis.length} |\n| dont projets DG (score ≥ ${gouvernance.SEUIL_DG} ou cas de saisine) | ${dg.length} |\n` +
        `| Projets avec au moins une information manquante | ${incomplets.length} |\n| dont manque bloquant ⛔ | ${critiques.length} |\n` +
        `| Projets complets | ${suivis.length - incomplets.length} |\n\n` +
        `## Informations les plus souvent manquantes\n\n| Information | Projets concernés |\n|---|---|\n` +
        [...freq.values()].sort((a, b) => b.n - a.n).map(f => `| ${cellule(f.libelle)} | ${f.n} |`).join('\n') + '\n\n';

    const section = (titre, liste) => {
        if (!liste.length) return `## ${titre}\n\nAucun.\n\n`;
        return `## ${titre}\n\n| Code | Projet | État | Score | Chef de projet | Alerte | Informations manquantes |\n|---|---|---|---|---|---|---|\n` +
            liste.map(p => `| ${p.code} | ${cellule(p.titre)} | ${LIBELLES[p.statut] || p.statut} | ${Math.round(Number(p.score_total) || 0)} | ${cellule(p.chef_projet_display_name || p.chef_projet_username || '—')} | ${p.completude.niveau === 'critique' ? '⛔' : p.completude.niveau === 'warning' ? '⚠️' : '✅'} | ${p.completude.manques.map(m => cellule(m.libelle)).join(' ; ') || '—'} |`).join('\n') + '\n\n';
    };
    md += section(`Projets DG (${dg.length})`, dg);
    md += section(`Autres projets (${autres.length})`, autres);
    md += `---\n⛔ manque bloquant (commanditaire, chef de projet, référent métier, notation, coût, décision DG, COPIL d'un projet DG, date de fin dépassée) · ⚠️ à compléter.\n`;

    const sortie = process.argv[2] || path.join(__dirname, '..', '..', 'docs', `AUDIT-COMPLETUDE-PROJETS-${new Date().toISOString().slice(0, 10)}.md`);
    fs.writeFileSync(sortie, md, 'utf8');
    console.log(`Rapport écrit : ${sortie}`);
    console.log(`${suivis.length} projets suivis, ${dg.length} DG, ${incomplets.length} incomplets (${critiques.length} bloquants).`);
    await pool.end();
})().catch(async (e) => { console.error(e); try { await pool.end(); } catch { } process.exit(1); });
