/**
 * Tickets fermés la semaine dernière (lundi → dimanche) : total, moyenne par
 * jour ouvré, et ratio par agent présent (même calcul que le KPI
 * « tickets fermés par jour et par agent présent »).
 *
 * Usage (depuis backend/) : node scripts/closures-last-week.js [YYYY-MM-DD]
 *   date facultative : un jour de la semaine qui SUIT la semaine voulue (défaut : aujourd'hui).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../shared/pg_db');
const { getClosuresPerAgent } = require('../modules/tickets/services/closures-per-agent.service');

(async () => {
    const to = process.argv[2];
    const r = await getClosuresPerAgent({ to, weeks: 2 });
    const fr = (d) => d.split('-').reverse().join('/');
    for (const g of [r.support, r.others]) {
        const w = g.previousWeek;
        const end = new Date(`${w.week_start}T12:00:00`); end.setDate(end.getDate() + 6);
        const days = g.daily.filter((d) => d.date >= w.week_start && d.closed != null && d.date < r.to && d.date <= end.toISOString().slice(0, 10));
        console.log(`\n${g.label} — semaine du ${fr(w.week_start)}`);
        console.log(`  Tickets fermés           : ${w.closed}`);
        console.log(`  Jours ouvrés             : ${w.days}`);
        console.log(`  Moyenne par jour ouvré   : ${w.days ? (w.closed / w.days).toFixed(1) : '–'}`);
        console.log(`  Agents·jours présents    : ${w.present}  (≈ ${w.days ? (w.present / w.days).toFixed(1) : '–'} agents/jour)`);
        console.log(`  Fermés / agent présent / jour : ${w.ratio ?? '–'}`);
        for (const d of days) console.log(`    ${fr(d.date)} : ${d.closed} fermés, ${d.present} présents → ${d.ratio ?? '–'}`);
    }
    // Repère : toutes les résolutions (date_solved), quel que soit l'auteur — base de la tuile « Résolus ».
    const prev = r.support.previousWeek.week_start;
    const { rows } = await pool.query(`
        SELECT COUNT(*)::int AS n FROM hub_tickets.tickets
         WHERE COALESCE(status, 0) <> 8
           AND date_solved >= $1::date AND date_solved < ($1::date + 7)`, [prev]);
    console.log(`\nToutes résolutions (date_solved, tous auteurs) semaine du ${fr(prev)} : ${rows[0].n}`);
    await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
