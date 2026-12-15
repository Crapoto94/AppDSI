// Statistiques de téléphonie de la hotline (CCD Alcatel / CCSupervisor).
// Import du rapport Excel « Pilote - Detailed_Report » (activité pilote, une ligne par jour)
// dans hub_tickets.hotline_daily, puis agrégats pour la page /tickets/stats.
const XLSX = require('xlsx');
const { pool } = require('../../../shared/pg_db');

const MONTHS = {
    janvier: 1, fevrier: 2, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7,
    aout: 8, août: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, décembre: 12,
};

// Index des colonnes de la feuille Detailed_report (bloc « Activité Pilote », une ligne par jour).
const COLS = {
    received: 2, state_open: 3, state_blocked: 4, state_rvg: 5, direct: 6, indirect: 7,
    served: 8, efficiency: 9, served_no_wait: 10, served_wait: 11,
    served_lt5: 12, served_lt15: 13, served_lt30: 14, served_lt60: 15, served_gt60: 16, avg_wait_served: 17,
    abandoned: 18, abandoned_presentation: 19, abandoned_parking: 20,
    abandoned_lt5: 21, abandoned_lt15: 22, abandoned_lt30: 23, abandoned_lt60: 24, abandoned_gt60: 25,
    rejected: 26, dissuaded: 27, redirected: 28, redirected_out_acd: 29, rerouted: 30, remote_gt: 31,
    service_quality: 32, efficiency2: 33,
    avg_handle: 34, avg_talk: 35, avg_wrapup: 36, avg_hold: 37, avg_ring: 38, avg_wait: 39, max_wait: 40,
};
const INT_FIELDS = ['received', 'state_open', 'state_blocked', 'state_rvg', 'direct', 'indirect', 'served',
    'served_no_wait', 'served_wait', 'served_lt5', 'served_lt15', 'served_lt30', 'served_lt60', 'served_gt60',
    'abandoned', 'abandoned_presentation', 'abandoned_parking', 'abandoned_lt5', 'abandoned_lt15', 'abandoned_lt30',
    'abandoned_lt60', 'abandoned_gt60', 'rejected', 'dissuaded', 'redirected', 'redirected_out_acd', 'rerouted', 'remote_gt'];
const SEC_FIELDS = ['avg_wait_served', 'avg_handle', 'avg_talk', 'avg_wrapup', 'avg_hold', 'avg_ring', 'avg_wait', 'max_wait'];
const PCT_FIELDS = ['service_quality'];
const ALL_FIELDS = [...INT_FIELDS, ...SEC_FIELDS, ...PCT_FIELDS];

let tablesReady = false;
async function ensureTables() {
    if (tablesReady) return;
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.hotline_daily (
        pilot_number VARCHAR(20) NOT NULL,
        pilot_name VARCHAR(100),
        day DATE NOT NULL,
        ${INT_FIELDS.map(f => `${f} INTEGER NOT NULL DEFAULT 0`).join(',\n        ')},
        ${SEC_FIELDS.map(f => `${f} INTEGER`).join(',\n        ')},
        service_quality NUMERIC(5,1),
        import_id INTEGER,
        PRIMARY KEY (pilot_number, day)
      )`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hub_tickets.hotline_imports (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(255),
        pilot_number VARCHAR(20),
        pilot_name VARCHAR(100),
        period_from DATE,
        period_to DATE,
        days_count INTEGER,
        received_total INTEGER,
        imported_by VARCHAR(255),
        imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
    tablesReady = true;
}

const norm = (s) => String(s == null ? '' : s).trim();
const toInt = (v) => {
    const s = norm(v).replace(/\s/g, '');
    if (!s) return 0;
    const n = parseInt(s, 10);
    return Number.isFinite(n) ? n : 0;
};
const toSec = (v) => {
    const s = norm(v);
    const m = s.match(/^(\d+):(\d{2}):(\d{2})$/);
    if (!m) return null;
    return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]);
};
const toPct = (v) => {
    const s = norm(v).replace('%', '').replace(',', '.');
    if (!s) return null;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
};
const pad2 = (n) => String(n).padStart(2, '0');

/** Analyse le classeur et renvoie { pilotName, pilotNumber, periodFrom, periodTo, days: [...] }. */
function parseWorkbook(buffer) {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const ws = wb.Sheets['Detailed_report'] || wb.Sheets[wb.SheetNames.find(n => /detailed/i.test(n))];
    if (!ws) throw new Error('Feuille « Detailed_report » introuvable : est-ce bien un rapport « Pilote - Detailed_Report » du CCSupervisor ?');
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });

    // Pilote : « Pilote : Hot-line 14 (2988) »
    let pilotName = '', pilotNumber = '';
    const pilotLine = rows.slice(0, 10).map(r => norm(r[0])).find(s => /^Pilote\s*:/i.test(s));
    if (pilotLine) {
        const m = pilotLine.match(/^Pilote\s*:\s*(.*?)\s*\((\d+)\)\s*$/i);
        if (m) { pilotName = m[1]; pilotNumber = m[2]; } else pilotName = pilotLine.replace(/^Pilote\s*:\s*/i, '');
    }
    // Période : feuille CCSInfo (j/m/a début en colonnes F-H, fin en I-K)
    let startY = null, startM = null, periodFrom = null, periodTo = null;
    const info = wb.Sheets['CCSInfo'] ? XLSX.utils.sheet_to_json(wb.Sheets['CCSInfo'], { header: 1, raw: false, defval: '' })[0] : null;
    if (info) {
        if (!pilotName) pilotName = norm(info[1]);
        if (!pilotNumber) pilotNumber = norm(info[2]);
        const [d1, m1, y1, d2, m2, y2] = [5, 6, 7, 8, 9, 10].map(i => parseInt(info[i], 10));
        if (y1 && m1 && d1) { startY = y1; startM = m1; periodFrom = `${y1}-${pad2(m1)}-${pad2(d1)}`; }
        if (y2 && m2 && d2) periodTo = `${y2}-${pad2(m2)}-${pad2(d2)}`;
    }
    if (!startY) {
        // Repli : « De 0:00 à 24:00, du 2 au 30 Novembre  2026 »
        const line = rows.slice(0, 10).map(r => norm(r[0])).find(s => /\b(19|20)\d{2}\b/.test(s)) || '';
        const y = line.match(/\b((?:19|20)\d{2})\b/);
        const mo = Object.keys(MONTHS).find(k => line.toLowerCase().includes(k));
        if (y) startY = +y[1];
        if (mo) startM = MONTHS[mo];
    }
    if (!startY) throw new Error("Impossible de déterminer l'année de la période du rapport.");
    if (!pilotNumber) pilotNumber = pilotName || 'inconnu';

    // En-tête : ligne contenant « Appels reçus (total) » en colonne C
    const hdr = rows.findIndex(r => /Appels reçus \(total\)/i.test(norm(r[COLS.received])));
    if (hdr < 0) throw new Error('En-tête « Appels reçus (total) » introuvable dans la feuille Detailed_report.');
    if (!/Appels servis/i.test(norm(rows[hdr][COLS.served])) || !/Abandons/i.test(norm(rows[hdr][COLS.abandoned]))) {
        throw new Error("Structure de colonnes inattendue (Appels servis / Abandons) : le format du rapport a changé.");
    }

    const days = [];
    for (let i = hdr + 1; i < rows.length; i++) {
        const label = norm(rows[i][1]);
        if (/^Totaux/i.test(label)) break; // le bloc est répété plus bas pour l'impression
        const m = label.match(/^Le\s+(\d{1,2})\s+([^\s\d]+)/i);
        if (!m) continue;
        const month = MONTHS[m[2].toLowerCase()];
        if (!month) continue;
        const year = (startM && month < startM) ? startY + 1 : startY;
        const r = rows[i];
        const hasData = norm(r[COLS.received]) !== '';
        if (!hasData) continue; // jour sans activité (week-end, férié)
        const d = { day: `${year}-${pad2(month)}-${pad2(+m[1])}` };
        for (const f of INT_FIELDS) d[f] = toInt(r[COLS[f]]);
        for (const f of SEC_FIELDS) d[f] = toSec(r[COLS[f]]);
        d.service_quality = toPct(r[COLS.service_quality]);
        days.push(d);
    }
    if (!days.length) throw new Error('Aucune ligne journalière (« Le N Mois ») trouvée : seul le rapport détaillé par jour est pris en charge.');
    if (!periodFrom) periodFrom = days[0].day;
    if (!periodTo) periodTo = days[days.length - 1].day;
    return { pilotName, pilotNumber, periodFrom, periodTo, days };
}

async function importWorkbook(buffer, { filename, username } = {}) {
    await ensureTables();
    const parsed = parseWorkbook(buffer);
    const received = parsed.days.reduce((s, d) => s + d.received, 0);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const imp = await client.query(
            `INSERT INTO hub_tickets.hotline_imports (filename, pilot_number, pilot_name, period_from, period_to, days_count, received_total, imported_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [filename || null, parsed.pilotNumber, parsed.pilotName, parsed.periodFrom, parsed.periodTo, parsed.days.length, received, username || null]);
        const importId = imp.rows[0].id;
        // Ré-import d'une même période : on remplace les jours de la période (y compris ceux devenus vides)
        await client.query('DELETE FROM hub_tickets.hotline_daily WHERE pilot_number = $1 AND day BETWEEN $2 AND $3',
            [parsed.pilotNumber, parsed.periodFrom, parsed.periodTo]);
        const cols = ['pilot_number', 'pilot_name', 'day', ...ALL_FIELDS, 'import_id'];
        const ph = cols.map((_, i) => `$${i + 1}`).join(',');
        const upd = [...ALL_FIELDS, 'pilot_name', 'import_id'].map(c => `${c} = EXCLUDED.${c}`).join(', ');
        for (const d of parsed.days) {
            await client.query(
                `INSERT INTO hub_tickets.hotline_daily (${cols.join(',')}) VALUES (${ph})
                 ON CONFLICT (pilot_number, day) DO UPDATE SET ${upd}`,
                [parsed.pilotNumber, parsed.pilotName, d.day, ...ALL_FIELDS.map(f => d[f]), importId]);
        }
        await client.query('COMMIT');
        return { import_id: importId, pilot_name: parsed.pilotName, pilot_number: parsed.pilotNumber,
            period_from: parsed.periodFrom, period_to: parsed.periodTo, days: parsed.days.length, received };
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
}

async function getStats({ from, to, pilot } = {}) {
    await ensureTables();
    const pilots = (await pool.query(
        `SELECT pilot_number, MAX(pilot_name) AS pilot_name, to_char(MIN(day),'YYYY-MM-DD') AS first_day,
                to_char(MAX(day),'YYYY-MM-DD') AS last_day, COUNT(*)::int AS days
           FROM hub_tickets.hotline_daily GROUP BY pilot_number ORDER BY pilot_number`)).rows;
    const pilotNumber = pilot || (pilots[0] && pilots[0].pilot_number) || null;
    const months = pilotNumber ? (await pool.query(
        `SELECT to_char(date_trunc('month', day),'YYYY-MM') AS month,
                COUNT(*)::int AS days, SUM(received)::int AS received, SUM(served)::int AS served,
                SUM(abandoned)::int AS abandoned, SUM(redirected)::int AS redirected,
                ROUND(SUM(avg_talk::numeric * served) / NULLIF(SUM(served) FILTER (WHERE avg_talk IS NOT NULL),0))::int AS avg_talk,
                ROUND(SUM(avg_wait::numeric * received) / NULLIF(SUM(received) FILTER (WHERE avg_wait IS NOT NULL),0))::int AS avg_wait,
                ROUND(SUM(service_quality * received) / NULLIF(SUM(received) FILTER (WHERE service_quality IS NOT NULL),0), 1)::float AS service_quality
           FROM hub_tickets.hotline_daily WHERE pilot_number = $1
          GROUP BY 1 ORDER BY 1`, [pilotNumber])).rows : [];
    const params = [pilotNumber];
    let where = 'pilot_number = $1';
    if (from) { params.push(from); where += ` AND day >= $${params.length}`; }
    if (to) { params.push(to); where += ` AND day <= $${params.length}`; }
    const daily = pilotNumber ? (await pool.query(
        `SELECT to_char(day,'YYYY-MM-DD') AS day, ${ALL_FIELDS.join(', ')}
           FROM hub_tickets.hotline_daily WHERE ${where} ORDER BY day`, params)).rows
        .map(r => ({ ...r, service_quality: r.service_quality == null ? null : Number(r.service_quality) })) : [];
    const imports = (await pool.query(
        `SELECT id, filename, pilot_name, pilot_number, to_char(period_from,'YYYY-MM-DD') AS period_from,
                to_char(period_to,'YYYY-MM-DD') AS period_to, days_count, received_total, imported_by, imported_at
           FROM hub_tickets.hotline_imports ORDER BY imported_at DESC LIMIT 20`)).rows;
    return { pilot: pilotNumber, pilots, months, daily, imports };
}

module.exports = { parseWorkbook, importWorkbook, getStats, ensureTables };
