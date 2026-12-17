/**
 * Rattrapage : dates d'arrivée affichées en ISO dans les tickets « Arrivée d'agent ».
 *
 * Contexte
 * --------
 * Le contenu d'un ticket est du HTML figé à la création (hub_tickets.tickets.content).
 * Avant l'ajout de backend/shared/dates-fr.js, les dates y étaient écrites telles
 * quelles (2026-12-21) : champ « Date d'arrivée prévue » paramétré en texte libre,
 * answers du sélecteur de futur arrivant, et bloc « Formulaire complété par
 * l'encadrant » poussé par RH Studio. Les nouvelles demandes sont désormais formatées
 * à la source ; ce script rattrape les tickets déjà créés.
 *
 * Périmètre volontairement étroit : uniquement les tickets rattachés à une soumission
 * du formulaire special_action = 'onboarding_rhstudio' (ou à une fiche d'onboarding
 * RH Studio). Seuls les NOEUDS TEXTE du HTML sont réécrits (jamais les balises,
 * attributs ou liens), et uniquement les valeurs qui sont une date ISO complète.
 *
 * Usage :
 *   node scripts/backfill_dates_arrivee_fr.js             # dry-run (aucune écriture)
 *   node scripts/backfill_dates_arrivee_fr.js --execute   # écriture réelle
 */

const { pool } = require('../shared/database');
const { formatDateFr } = require('../shared/dates-fr');

const isExecute = process.argv.includes('--execute');

const SELECT_SQL = `
    SELECT t.glpi_id, t.title, t.content
    FROM hub_tickets.tickets t
    WHERE EXISTS (
              SELECT 1 FROM hub.request_form_submissions s
                JOIN hub.request_forms f ON f.id = s.form_id
               WHERE s.ticket_id = t.glpi_id AND f.special_action = 'onboarding_rhstudio'
          )
       OR EXISTS (SELECT 1 FROM hub_tickets.ticket_onboarding o WHERE o.ticket_id = t.glpi_id)
    ORDER BY t.glpi_id
`;

const UPDATE_SQL = 'UPDATE hub_tickets.tickets SET content = $1 WHERE glpi_id = $2';

// Date ISO seule, ou avec heure (2026-12-21, 2026-12-21T08:30, 2026-12-21 08:30:00).
// Entourée de gardes : on n'écrase pas un fragment déjà intégré à un autre jeton
// (1926-12-21 dans une référence, une plage 2026-12-21/2027-01-05 reste traitée
// date par date car le séparateur n'est pas un caractère interdit).
const ISO_IN_TEXT = /(?<![\w./-])(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?(?![\w:-])/g;

/** Réécrit uniquement le texte entre balises (les nœuds texte du HTML). */
function reformatHtmlText(html) {
    let replaced = 0;
    const out = String(html ?? '').replace(/>([^<]+)</g, (whole, text) => {
        const fixed = text.replace(ISO_IN_TEXT, (match, y, m, d, hh, mm) => {
            const formatted = formatDateFr(`${y}-${m}-${d}${hh ? ` ${hh}:${mm}` : ''}`);
            if (formatted === match) return match;
            replaced++;
            return formatted;
        });
        return `>${fixed}<`;
    });
    return { content: out, replaced };
}

async function main() {
    const { rows } = await pool.query(SELECT_SQL);
    console.log(`${rows.length} ticket(s) « Arrivée d'agent » analysés — mode ${isExecute ? 'EXÉCUTION' : 'dry-run'}`);

    let tickets = 0;
    let dates = 0;
    for (const row of rows) {
        if (!row.content) continue;
        const { content, replaced } = reformatHtmlText(row.content);
        if (!replaced) continue;
        tickets++;
        dates += replaced;
        console.log(`  #${row.glpi_id} ${String(row.title || '').slice(0, 60)} — ${replaced} date(s)`);
        if (isExecute) await pool.query(UPDATE_SQL, [content, row.glpi_id]);
    }

    console.log(isExecute
        ? `${tickets} ticket(s) mis à jour, ${dates} date(s) convertie(s) en JJ/MM/AAAA (jour).`
        : `${tickets} ticket(s) concerné(s), ${dates} date(s) à convertir. Relancer avec --execute.`);
    await pool.end();
}

main().catch((e) => {
    console.error('Échec du rattrapage :', e.message);
    process.exitCode = 1;
});
