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

// ─── Jours ouvrés, présence et planning hotline (calendrier DSI) ─────────────
const ymdOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseYmd = (s) => new Date(`${s}T12:00:00`);
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymdOf(d); };
const mondayOf = (s) => { const d = parseYmd(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymdOf(d); };
const round = (v, n = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** n) / 10 ** n);
/** Numéro de semaine ISO (même règle que le calendrier DSI pour les semaines paires/impaires). */
function isoWeek(s) {
    const d = parseYmd(s);
    d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
    const jan4 = new Date(d.getFullYear(), 0, 4, 12);
    return 1 + Math.round(((d - jan4) / 86400000 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}

/** Jours fériés (français + jours saisis dans les fériés SLA) des années couvertes. */
async function loadHolidays(fromYear, toYear) {
    const { frenchHolidays } = require('./closures-per-agent.service');
    const set = new Set();
    for (let y = fromYear; y <= toYear; y++) frenchHolidays(y).forEach((d) => set.add(d));
    const r = await pool.query(`SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d FROM hub_tickets.sla_holidays`).catch(() => ({ rows: [] }));
    r.rows.forEach((x) => set.add(x.d));
    return set;
}
const isWorkday = (d, holidays) => { const wd = parseYmd(d).getDay(); return wd !== 0 && wd !== 6 && !holidays.has(d); };

/**
 * Agents de hotline par jour, d'après le calendrier DSI : permanences par défaut
 * (jour de la semaine, semaines paires/impaires, matin/après-midi/journée) corrigées
 * par les modifications ponctuelles (hotline_overrides). Une demi-journée vaut 0,5.
 * Renvoie { since, byDay: Map(date → Map(username → fraction)) } ; `since` est la
 * première date saisie dans le planning hotline : avant, l'information n'existe pas.
 */
async function loadHotlineSchedule(days) {
    const empty = { since: null, byDay: new Map() };
    if (!days.length) return empty;
    let defaults, overrides, since;
    try {
        [defaults, overrides, since] = await Promise.all([
            pool.query(`SELECT LOWER(agent_username) AS u, jour_semaine, semaine_type, periode FROM hub_calendrier.agents_hotline_defaults`),
            pool.query(`SELECT LOWER(agent_username) AS u, to_char(date, 'YYYY-MM-DD') AS d, active, COALESCE(periode, '') AS periode
                          FROM hub_calendrier.hotline_overrides WHERE date BETWEEN $1::date AND $2::date`, [days[0], days[days.length - 1]]),
            pool.query(`SELECT to_char(MIN(date), 'YYYY-MM-DD') AS d FROM hub_calendrier.hotline_overrides`),
        ]);
    } catch (e) {
        console.error('[Hotline] planning hotline du calendrier DSI :', e.message);
        return empty;
    }
    const sinceDay = since.rows[0]?.d || null;
    const ovByDay = new Map();
    for (const o of overrides.rows) {
        if (!ovByDay.has(o.d)) ovByDay.set(o.d, []);
        ovByDay.get(o.d).push(o);
    }
    const frac = (p) => (p === 'matin' || p === 'apres-midi' ? 0.5 : 1);
    const byDay = new Map();
    for (const d of days) {
        if (sinceDay && d < sinceDay) continue;
        const dow = parseYmd(d).getDay();
        const even = isoWeek(d) % 2 === 0;
        const ovs = ovByDay.get(d) || [];
        const ovKey = new Map(ovs.map((o) => [`${o.u}|${o.periode}`, o]));
        const slots = new Set();
        for (const r of defaults.rows) {
            if (Number(r.jour_semaine) !== dow) continue;
            if (!(r.semaine_type === 'les2' || (r.semaine_type === 'paire' && even) || (r.semaine_type === 'impaire' && !even))) continue;
            const periode = r.periode === 'journee' ? '' : r.periode;
            const ov = ovKey.get(`${r.u}|${periode}`);
            if (ov && !ov.active) continue;
            slots.add(`${r.u}|${periode}`);
        }
        for (const o of ovs) if (o.active) slots.add(`${o.u}|${o.periode}`);
        const agents = new Map();
        for (const k of slots) {
            const [u, p] = k.split('|');
            agents.set(u, Math.min(1, (agents.get(u) || 0) + frac(p)));
        }
        byDay.set(d, agents);
    }
    return { since: sinceDay, byDay };
}

/**
 * Tickets créés par jour avec le mode de soumission « Téléphone » (hub_tickets.tickets.source, même
 * regroupement que le graphique d'évolution par source), hors tickets rejetés (statut 8).
 */
async function phoneTicketsByDay(from, to) {
    const m = new Map();
    if (!from || !to) return m;
    try {
        const r = await pool.query(
            `SELECT to_char(t.date_creation::date, 'YYYY-MM-DD') AS d, COUNT(*)::int AS n
               FROM hub_tickets.tickets t
              WHERE LOWER(TRIM(COALESCE(t.source, ''))) IN ('téléphone', 'telephone')
                AND COALESCE(t.status::int, 0) <> 8
                AND t.date_creation::date BETWEEN $1::date AND $2::date
              GROUP BY 1`, [from, to]);
        r.rows.forEach((x) => m.set(x.d, x.n));
    } catch (e) {
        console.error('[Hotline] tickets téléphone :', e.message);
    }
    return m;
}

const statsCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Agents présents (groupe Support, équivalent journée, même règle que le KPI « tickets
 * fermés par agent présent ») et agents de hotline effectivement présents, par jour ouvré.
 */
async function loadStaffing(days) {
    if (!days.length) return { byDay: new Map(), hotlineSince: null };
    const key = `${days[0]}|${days[days.length - 1]}|${days.length}`;
    const hit = statsCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
    const cpa = require('./closures-per-agent.service');
    const from = days[0], to = days[days.length - 1];
    const byDay = new Map();
    let hotlineSince = null;
    try {
        const [data, schedule] = await Promise.all([cpa.loadData(from, to), loadHotlineSchedule(days)]);
        const { supportSet, presence } = cpa.buildPresence(data, from, to);
        hotlineSince = schedule.since;
        for (const d of days) {
            let present = 0;
            for (const u of supportSet) present += presence(u, d);
            const hl = schedule.byDay.get(d);
            let hotline = null;
            if (hl) {
                // Un agent de hotline absent (congé, maladie…) n'a pas tenu la hotline.
                hotline = 0;
                for (const [u, f] of hl) hotline += Math.min(f, presence(u, d));
            }
            byDay.set(d, { present: round(present), hotline: hotline == null ? null : round(hotline) });
        }
    } catch (e) {
        console.error('[Hotline] présence des agents :', e.message);
    }
    const value = { byDay, hotlineSince };
    statsCache.set(key, { at: Date.now(), value });
    return value;
}

/** Agrégat d'un ensemble de jours (sommes et moyennes pondérées). */
function aggregate(rows) {
    const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    const wavg = (k, w) => {
        let s = 0, n = 0;
        for (const r of rows) if (r[k] != null && r[w]) { s += Number(r[k]) * r[w]; n += r[w]; }
        return n ? s / n : null;
    };
    const received = sum('received'), served = sum('served'), phoneTickets = sum('phone_tickets');
    // Ratios sur les seuls jours où l'effectif est connu et non nul.
    const pRows = rows.filter((r) => r.present > 0);
    const present = pRows.reduce((s, r) => s + r.present, 0);
    const pReceived = pRows.reduce((s, r) => s + r.received, 0);
    const hlRows = rows.filter((r) => r.hotline > 0);
    const hotline = hlRows.reduce((s, r) => s + r.hotline, 0);
    const hlReceived = hlRows.reduce((s, r) => s + r.received, 0);
    return {
        days: rows.length, received, served, abandoned: sum('abandoned'), redirected: sum('redirected'),
        avg_talk: wavg('avg_talk', 'served') == null ? null : Math.round(wavg('avg_talk', 'served')),
        avg_wait: wavg('avg_wait', 'received') == null ? null : Math.round(wavg('avg_wait', 'received')),
        service_quality: round(wavg('service_quality', 'received'), 1),
        present: round(present), hotline: hlRows.length ? round(hotline) : null, hotline_days: hlRows.length,
        per_present: present > 0 ? round(pReceived / present, 1) : null,
        // Ratio hotline calculé sur les seuls jours où le planning hotline est connu.
        per_hotline: hotline > 0 ? round(hlReceived / hotline, 1) : null,
        // Temps d'appel cumulé (secondes de conversation) : total, moyenne par jour ouvré, et par technicien
        // SSD présent / agent de hotline et par jour (Σ temps / Σ agent·jours).
        talk_total: sum('talk_total'),
        talk_per_day: rows.length ? Math.round(sum('talk_total') / rows.length) : null,
        talk_per_present: present > 0 ? Math.round(pRows.reduce((s, r) => s + (r.talk_total || 0), 0) / present) : null,
        talk_per_hotline: hotline > 0 ? Math.round(hlRows.reduce((s, r) => s + (r.talk_total || 0), 0) / hotline) : null,
        // Tickets créés avec le mode de soumission « Téléphone » ces jours-là, et part des appels qui donnent un ticket.
        phone_tickets: phoneTickets,
        ticket_rate: received > 0 ? round((phoneTickets / received) * 100, 1) : null,
        ticket_rate_served: served > 0 ? round((phoneTickets / served) * 100, 1) : null,
    };
}

async function getStats({ from, to, pilot } = {}) {
    await ensureTables();
    const pilots = (await pool.query(
        `SELECT pilot_number, MAX(pilot_name) AS pilot_name, to_char(MIN(day),'YYYY-MM-DD') AS first_day,
                to_char(MAX(day),'YYYY-MM-DD') AS last_day, COUNT(*)::int AS days
           FROM hub_tickets.hotline_daily GROUP BY pilot_number ORDER BY pilot_number`)).rows;
    const pilotNumber = pilot || (pilots[0] && pilots[0].pilot_number) || null;
    const imports = (await pool.query(
        `SELECT id, filename, pilot_name, pilot_number, to_char(period_from,'YYYY-MM-DD') AS period_from,
                to_char(period_to,'YYYY-MM-DD') AS period_to, days_count, received_total, imported_by, imported_at
           FROM hub_tickets.hotline_imports ORDER BY imported_at DESC LIMIT 20`)).rows;
    if (!pilotNumber) return { pilot: null, pilots, months: [], weeks: [], daily: [], imports, hotlineSince: null, year: new Date().getFullYear() };

    // Tous les jours du pilote, week-ends et jours fériés exclus (appels hors ouverture de la hotline).
    const all = (await pool.query(
        `SELECT to_char(day,'YYYY-MM-DD') AS day, ${ALL_FIELDS.join(', ')}
           FROM hub_tickets.hotline_daily WHERE pilot_number = $1 ORDER BY day`, [pilotNumber])).rows
        .map(r => ({ ...r, service_quality: r.service_quality == null ? null : Number(r.service_quality) }));
    const holidays = all.length ? await loadHolidays(+all[0].day.slice(0, 4), +all[all.length - 1].day.slice(0, 4)) : new Set();
    const work = all.filter(r => isWorkday(r.day, holidays));

    const staffing = await loadStaffing(work.map(r => r.day));
    const phone = await phoneTicketsByDay(work.length ? work[0].day : null, work.length ? work[work.length - 1].day : null);
    for (const r of work) {
        const s = staffing.byDay.get(r.day) || { present: null, hotline: null };
        r.present = s.present;
        r.hotline = s.hotline;
        r.per_present = r.present > 0 ? round(r.received / r.present, 1) : null;
        r.per_hotline = r.hotline > 0 ? round(r.received / r.hotline, 1) : null;
        r.phone_tickets = phone.get(r.day) || 0;
        // Temps d'appel cumulé du jour = appels servis × durée moyenne de conversation (rapport CCSupervisor).
        r.talk_total = r.avg_talk != null ? Math.round(r.served * r.avg_talk) : 0;
        r.talk_per_present = r.present > 0 ? Math.round(r.talk_total / r.present) : null;
        r.talk_per_hotline = r.hotline > 0 ? Math.round(r.talk_total / r.hotline) : null;
        r.ticket_rate = r.received > 0 ? round((r.phone_tickets / r.received) * 100, 1) : null;
    }

    const group = (keyFn) => {
        const m = new Map();
        for (const r of work) { const k = keyFn(r.day); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
        return m;
    };
    const months = [...group(d => d.slice(0, 7))].map(([month, rows]) => ({ month, ...aggregate(rows) }));
    // Courbe hebdomadaire de l'année en cours (semaines commençant le lundi)
    const year = new Date().getFullYear();
    const weeks = [...group(mondayOf)].filter(([w]) => w.slice(0, 4) === String(year) || addDays(w, 4).slice(0, 4) === String(year))
        .map(([week_start, rows]) => ({ week_start, week: isoWeek(week_start), ...aggregate(rows) }));
    const daily = work.filter(r => (!from || r.day >= from) && (!to || r.day <= to));
    return { pilot: pilotNumber, pilots, months, weeks, daily, imports, hotlineSince: staffing.hotlineSince, year };
}

module.exports = { parseWorkbook, importWorkbook, getStats, ensureTables };
