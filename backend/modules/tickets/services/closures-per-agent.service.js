/**
 * KPI « tickets fermés par jour et par agent présent ».
 *
 * Deux séries :
 *  - support : agents du support (niveau 1), cf. SUPPORT_GROUP_NAME, hors EXCLUDED_AGENTS ;
 *  - autres  : agents du calendrier DSI hors support ayant fermé au moins un
 *              ticket sur la fenêtre étudiée.
 *
 * Numérateur — fermeture réelle par un agent (hub_tickets.ticket_history) :
 *  - action « solved » (solution fournie), ou passage manuel à Résolu (5) / Clos (6)
 *    depuis un autre statut, avec un utilisateur identifié ;
 *  - la clôture automatique Résolu → Clos (utilisateur NULL) ne compte pas ;
 *  - les tickets supprimés (statut 8, action « deleted ») sont exclus ;
 *  - un ticket compte une fois par agent et par jour.
 *
 * Dénominateur — agents présents en équivalent journée, d'après le calendrier DSI :
 *  - absences saisies (evenements : absence, absence_justifier, conge_previsionnel,
 *    asa), absences permanentes (temps partiel), demandes RH (oracle.rh_tps_demabs),
 *    absences SEDIT RH hors congés — maladie, ASA, garde d'enfant… (hub_calendrier.absences_sedit,
 *    journées entières) ;
 *  - une demi-journée d'absence retire 0,5 ; une absence en heures retire
 *    durée / 7 h ; télétravail et déplacement comptent comme présents ;
 *  - un agent ne compte qu'entre son arrivée et son départ : dates saisies dans la
 *    liste des agents DSI (hub_calendrier.agents_dsi), sinon Studio RH
 *    ("StudioRH"."REF_AGENTS", première arrivée, rattaché par matricule) ;
 *  - week-ends et jours fériés sont exclus.
 *
 * Ratio d'une semaine = Σ fermetures / Σ agents·jours présents (pas une moyenne
 * de ratios journaliers, pour ne pas surpondérer les jours à faible effectif).
 */
const { pool } = require('../../../shared/pg_db');

// Groupe de techniciens qui définit le support (niveau 1).
const SUPPORT_GROUP_NAME = 'Support et Déploiement';
// Membres du groupe écartés des deux séries (ni présents, ni fermetures) :
// chef de service et agent hors activité de support N1.
const EXCLUDED_AGENTS = new Set(['fplichart', 'mbadoud']);
const HOURS_PER_DAY = 7;
const WEEKS = 53;
const CACHE_TTL_MS = 10 * 60 * 1000;

const ABSENCE_CATEGORIES = ['absence', 'absence_justifier', 'conge_previsionnel', 'asa'];
const JS_MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };

const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseYmd = (s) => new Date(`${s}T12:00:00`);
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const mondayOf = (s) => { const d = parseYmd(s); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return ymd(d); };
const round = (v, n = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** n) / 10 ** n);

// Dates de rh_tps_demabs : « YYYY-MM-DD » ou Date.toString() selon l'ancienneté du miroir.
function parseRhDate(v) {
  if (!v) return null;
  if (v instanceof Date) return ymd(v);
  const s = String(v).trim();
  const m = s.match(/(\w{3}) (\w{3}) (\d{1,2}) (\d{4})/);
  if (m && JS_MONTHS[m[2]]) return `${m[4]}-${JS_MONTHS[m[2]]}-${pad2(m[3])}`;
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return iso ? iso[1] : null;
}
const minutesOf = (v) => { const m = String(v || '').match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

// Jours fériés français (fixes + Pâques).
function easterSunday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${pad2(month)}-${pad2(day)}`;
}
function frenchHolidays(y) {
  const easter = easterSunday(y);
  return [`${y}-01-01`, `${y}-05-01`, `${y}-05-08`, `${y}-07-14`, `${y}-08-15`, `${y}-11-01`, `${y}-11-11`, `${y}-12-25`,
    addDays(easter, 1), addDays(easter, 39), addDays(easter, 50)];
}

/**
 * Demi-journées d'absence d'une demande RH pour un jour donné.
 * Renvoie { half: Set('matin'|'apres-midi'), hours: nombre } .
 */
function rhAbsenceForDay(date, start, end, row) {
  const deb = String(row.TPS_DMDA_TYPJOUR_DEB || '').trim().toUpperCase();
  const fin = String(row.TPS_DMDA_TYPJOUR_FIN || '').trim().toUpperCase();
  if (start === end && (deb === 'HEURE' || fin === 'HEURE')) {
    const a = minutesOf(row.TPS_DMDA_HR_DEBUT), b = minutesOf(row.TPS_DMDA_HR_FIN);
    if (a != null && b != null && b > a) return { half: new Set(), hours: (b - a) / 60 };
    return { half: new Set(['matin', 'apres-midi']), hours: 0 };
  }
  if (start === end) {
    if (deb === 'MATIN' && fin === 'MATIN') return { half: new Set(['matin']), hours: 0 };
    if (deb.startsWith('APRES')) return { half: new Set(['apres-midi']), hours: 0 };
    return { half: new Set(['matin', 'apres-midi']), hours: 0 };
  }
  if (date === start && deb.startsWith('APRES')) return { half: new Set(['apres-midi']), hours: 0 };
  if (date === end && fin === 'MATIN') return { half: new Set(['matin']), hours: 0 };
  return { half: new Set(['matin', 'apres-midi']), hours: 0 };
}

const AGENTS_BASE = `SELECT LOWER(TRIM(a.username)) AS u, TRIM(a.nom) AS nom, TRIM(a.matricule) AS matricule`;
const RH_JOIN = `LEFT JOIN LATERAL (
                    SELECT date_premiere_arrivee, date_arrivee, date_depart
                      FROM "StudioRH"."REF_AGENTS" x
                     WHERE TRIM(x.matricule::text) = TRIM(a.matricule)
                     ORDER BY x.date_arrivee DESC NULLS LAST LIMIT 1
                  ) r ON TRUE`;
/** Agents DSI avec leur période d'emploi ; dégrade proprement si une source manque. */
async function loadAgents() {
  const attempts = [
    // 1. saisie manuelle prioritaire, puis Studio RH
    `${AGENTS_BASE},
       to_char(COALESCE(a.date_arrivee, r.date_premiere_arrivee, r.date_arrivee), 'YYYY-MM-DD') AS arrivee,
       to_char(COALESCE(a.date_depart, r.date_depart), 'YYYY-MM-DD') AS depart
       FROM hub_calendrier.agents_dsi a ${RH_JOIN} WHERE a.username IS NOT NULL`,
    // 2. colonnes manuelles absentes (migration pas encore passée)
    `${AGENTS_BASE},
       to_char(COALESCE(r.date_premiere_arrivee, r.date_arrivee), 'YYYY-MM-DD') AS arrivee,
       to_char(r.date_depart, 'YYYY-MM-DD') AS depart
       FROM hub_calendrier.agents_dsi a ${RH_JOIN} WHERE a.username IS NOT NULL`,
    // 3. Studio RH indisponible
    `${AGENTS_BASE}, NULL AS arrivee, NULL AS depart FROM hub_calendrier.agents_dsi a WHERE a.username IS NOT NULL`,
  ];
  let lastErr;
  for (const sql of attempts) {
    try { return await pool.query(sql); } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

/**
 * @param extraAgents anciens agents à compter en plus dans le support (agents partis,
 *   retrouvés par leurs commentaires de tickets et associés à leur matricule RH) :
 *   [{ u, nom, matricule, arrivee, depart }]. Leur présence suit leur période
 *   d'emploi et leurs demandes d'absence RH (rh_tps_demabs, par matricule).
 */
async function loadData(from, to, extraAgents = []) {
  const extraMatricules = extraAgents.map((a) => String(a.matricule || '').trim()).filter(Boolean);
  const [agentsRes, supportRes, closuresRes, eventsRes, permRes, rhRes, holRes, seditAbs] = await Promise.all([
    // Période d'emploi : dates saisies dans la liste des agents DSI, sinon Studio RH (par matricule).
    loadAgents(),
    pool.query(`SELECT DISTINCT LOWER(p.username) AS u
                  FROM hub_tickets.technician_groups g
                  JOIN hub_tickets.technician_group_members m ON m.group_id = g.id
                  JOIN hub_tickets.technician_profiles p ON p.user_id = m.user_id
                 WHERE g.name = $1 AND g.is_active`, [SUPPORT_GROUP_NAME]),
    pool.query(`SELECT to_char((h.created_at AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD') AS d,
                       LOWER(h.username) AS u, COUNT(DISTINCT h.ticket_id)::int AS n
                  FROM hub_tickets.ticket_history h
                  JOIN hub_tickets.tickets t ON t.glpi_id = h.ticket_id
                 WHERE h.username IS NOT NULL
                   AND COALESCE(t.status, 0) <> 8
                   AND (h.action = 'solved'
                        OR (h.action = 'status_changed' AND h.new_value IN ('5', '6')
                            AND COALESCE(h.old_value, '') NOT IN ('5', '6', '8')))
                   AND (h.created_at AT TIME ZONE 'Europe/Paris')::date BETWEEN $1::date AND $2::date
                 GROUP BY 1, 2`, [from, to]),
    pool.query(`SELECT to_char(date, 'YYYY-MM-DD') AS d, LOWER(agent_username) AS u, COALESCE(periode, '') AS periode
                  FROM hub_calendrier.evenements
                 WHERE agent_username IS NOT NULL AND categorie = ANY($3::text[])
                   AND date BETWEEN $1::date AND $2::date`, [from, to, ABSENCE_CATEGORIES]),
    pool.query(`SELECT LOWER(agent_username) AS u, jour_semaine, COALESCE(periode, '') AS periode
                  FROM hub_calendrier.absences_permanentes`),
    pool.query(`SELECT TRIM(d."RH_AGENT_MATRICULE") AS matricule,
                       d."TPS_DMDA_DT_DEBUT", d."TPS_DMDA_DT_FIN",
                       d."TPS_DMDA_TYPJOUR_DEB", d."TPS_DMDA_TYPJOUR_FIN",
                       d."TPS_DMDA_HR_DEBUT", d."TPS_DMDA_HR_FIN"
                  FROM oracle.rh_tps_demabs d
                 WHERE (TRIM(d."RH_AGENT_MATRICULE") IN (SELECT TRIM(a.matricule) FROM hub_calendrier.agents_dsi a WHERE a.matricule IS NOT NULL)
                        OR TRIM(d."RH_AGENT_MATRICULE") = ANY($1::text[]))
                   AND d."TPS_DMDA_DT_DEBUT" IS NOT NULL
                   AND (d."TPS_DMDA_SUPPR" IS NULL OR TRIM(d."TPS_DMDA_SUPPR") = '0')`, [extraMatricules]).catch(() => ({ rows: [] })),
    pool.query(`SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d FROM hub_tickets.sla_holidays`).catch(() => ({ rows: [] })),
    require('../../../shared/rh-api-sync').absencesSedit(from, to).catch(() => []),
  ]);
  // Anciens agents ajoutés au support (s'ils ne sont pas déjà connus, on les ajoute ;
  // s'ils le sont, on complète seulement les dates manquantes).
  const agents = [...agentsRes.rows];
  const byU = new Map(agents.map((a) => [a.u, a]));
  const support = [...supportRes.rows];
  const supportU = new Set(support.map((r) => r.u));
  for (const x of extraAgents) {
    if (!x?.u) continue;
    const cur = byU.get(x.u);
    if (cur) {
      if (!cur.matricule && x.matricule) cur.matricule = x.matricule;
      if (!cur.arrivee && x.arrivee) cur.arrivee = x.arrivee;
      if (!cur.depart && x.depart) cur.depart = x.depart;
    } else {
      const row = { u: x.u, nom: x.nom || x.u, matricule: x.matricule || null, arrivee: x.arrivee || null, depart: x.depart || null };
      agents.push(row); byU.set(x.u, row);
    }
    if (!supportU.has(x.u)) { support.push({ u: x.u }); supportU.add(x.u); }
  }
  return { agents, support, closures: closuresRes.rows, events: eventsRes.rows, perm: permRes.rows, rh: rhRes.rows, holidays: holRes.rows, sedit: seditAbs };
}

/**
 * Jours ouvrés de la fenêtre et présence (équivalent journée, 0 à 1) de chaque agent DSI.
 * Réutilisé par les statistiques de téléphonie de la hotline (appels par agent présent).
 */
function buildPresence(data, from, to) {
  const agents = new Map(data.agents.map((a) => [a.u, a]));
  const byMatricule = new Map(data.agents.filter((a) => a.matricule).map((a) => [a.matricule, a.u]));
  const supportSet = new Set(data.support.map((r) => r.u).filter((u) => agents.has(u) && !EXCLUDED_AGENTS.has(u)));

  // Jours ouvrés de la fenêtre
  const holidays = new Set(data.holidays.map((r) => r.d));
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) frenchHolidays(y).forEach((d) => holidays.add(d));
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = parseYmd(d).getDay();
    if (wd !== 0 && wd !== 6 && !holidays.has(d)) days.push(d);
  }
  const daySet = new Set(days);

  // Absences : clé « u|date » → { half:Set, hours }
  const absence = new Map();
  const slot = (u, d) => { const k = `${u}|${d}`; if (!absence.has(k)) absence.set(k, { half: new Set(), hours: 0 }); return absence.get(k); };
  const addPeriode = (s, p) => { if (p === 'matin' || p === 'apres-midi') s.half.add(p); else { s.half.add('matin'); s.half.add('apres-midi'); } };

  for (const e of data.events) if (daySet.has(e.d) && agents.has(e.u)) addPeriode(slot(e.u, e.d), e.periode);
  for (const p of data.perm) {
    if (!agents.has(p.u)) continue;
    for (const d of days) if (parseYmd(d).getDay() === Number(p.jour_semaine)) addPeriode(slot(p.u, d), p.periode);
  }
  for (const r of data.rh) {
    const u = byMatricule.get(String(r.matricule || '').trim());
    const start = parseRhDate(r.TPS_DMDA_DT_DEBUT);
    const end = parseRhDate(r.TPS_DMDA_DT_FIN) || start;
    if (!u || !start || end < from || start > to) continue;
    for (let d = start < from ? from : start; d <= end && d <= to; d = addDays(d, 1)) {
      if (!daySet.has(d)) continue;
      const a = rhAbsenceForDay(d, start, end, r);
      const s = slot(u, d);
      a.half.forEach((h) => s.half.add(h));
      s.hours += a.hours;
    }
  }
  // Absences SEDIT RH hors congés (maladie, ASA…) : journées entières
  for (const r of data.sedit || []) {
    const u = byMatricule.get(String(r.matricule || '').trim());
    if (!u || !r.debut || (r.fin || r.debut) < from || r.debut > to) continue;
    for (let d = r.debut < from ? from : r.debut; d <= (r.fin || r.debut) && d <= to; d = addDays(d, 1)) {
      if (daySet.has(d)) addPeriode(slot(u, d), '');
    }
  }
  const presence = (u, d) => {
    // Hors période d'emploi (pas encore arrivé, ou parti) : ne compte pas.
    const a = agents.get(u);
    if (a?.arrivee && d < a.arrivee) return 0;
    if (a?.depart && d > a.depart) return 0;
    const s = absence.get(`${u}|${d}`);
    if (!s) return 1;
    const absent = s.half.size * 0.5 + s.hours / HOURS_PER_DAY;
    return Math.max(0, 1 - Math.min(1, absent));
  };
  return { agents, supportSet, days, daySet, holidays, presence };
}

function buildSeries(data, from, to, today, historyStart) {
  const { agents, supportSet, days, presence } = buildPresence(data, from, to);

  // Fermetures par jour et par agent
  const closed = new Map();
  const closers = new Set();
  for (const c of data.closures) {
    if (!agents.has(c.u)) continue; // hors calendrier DSI (admin, comptes de test…)
    closed.set(`${c.u}|${c.d}`, c.n);
    closers.add(c.u);
  }
  const othersSet = new Set([...closers].filter((u) => !supportSet.has(u) && !EXCLUDED_AGENTS.has(u)));

  const groupDef = (key, label, members) => {
    const daily = days.map((d) => {
      if (historyStart && d < historyStart) return { date: d, closed: null, present: null, ratio: null };
      let n = 0, present = 0;
      for (const u of members) { n += closed.get(`${u}|${d}`) || 0; present += presence(u, d); }
      return { date: d, closed: n, present: round(present), ratio: present > 0 ? round(n / present) : null };
    });
    // Agrégation hebdomadaire
    const weeksMap = new Map();
    for (const r of daily) {
      if (r.closed == null) continue; // avant le début de l'historique des fermetures
      const w = mondayOf(r.date);
      if (!weeksMap.has(w)) weeksMap.set(w, { week_start: w, closed: 0, present: 0, days: 0 });
      const x = weeksMap.get(w);
      x.closed += r.closed; x.present += r.present; x.days += 1;
    }
    const weeks = [...weeksMap.values()].map((w) => ({
      ...w, present: round(w.present), ratio: w.present > 0 ? round(w.closed / w.present) : null,
    }));
    const curMonday = mondayOf(today);
    const prevMonday = addDays(curMonday, -7);
    const current = weeks.find((w) => w.week_start === curMonday) || { week_start: curMonday, closed: 0, present: 0, days: 0, ratio: null };
    const previous = weeks.find((w) => w.week_start === prevMonday) || { week_start: prevMonday, closed: 0, present: 0, days: 0, ratio: null };
    const delta = current.ratio != null && previous.ratio != null ? round(current.ratio - previous.ratio) : null;
    const deltaPct = delta != null && previous.ratio ? round((delta / previous.ratio) * 100, 1) : null;
    const trend = delta == null ? 'flat' : Math.abs(deltaPct ?? 0) < 5 ? 'flat' : delta > 0 ? 'up' : 'down';
    const memberList = [...members].map((u) => ({ username: u, nom: agents.get(u)?.nom || u, arrivee: agents.get(u)?.arrivee || null, depart: agents.get(u)?.depart || null })).sort((a, b) => a.nom.localeCompare(b.nom));
    return { key, label, members: memberList, daily, weeks, currentWeek: current, previousWeek: previous, delta, deltaPct, trend };
  };

  return {
    support: groupDef('support', 'Support (niveau 1)', supportSet),
    others: groupDef('others', 'Autres agents', othersSet),
  };
}

const cache = new Map();

/** Calcule les deux séries sur les `weeks` dernières semaines (jusqu'à `to`, défaut aujourd'hui). */
/**
 * @param fullPresence mesure la présence aussi avant le début de l'historique des
 *   fermetures (les fermetures de ces jours-là restent alors à 0, non mesurées :
 *   à l'appelant de les écarter, cf. historyStart dans la réponse).
 */
async function getClosuresPerAgent({ to, weeks = WEEKS, extraAgents = [], fullPresence = false } = {}) {
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(to || '')) ? to : ymd(new Date());
  const nWeeks = Math.min(Math.max(Number(weeks) || WEEKS, 2), 104);
  const from = addDays(mondayOf(today), -7 * (nWeeks - 1));
  const key = `${from}|${today}|${fullPresence ? 1 : 0}|${extraAgents.map((a) => a.u).sort().join(',')}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  const [data, firstHistory] = await Promise.all([
    loadData(from, today, extraAgents),
    pool.query(`SELECT to_char(MIN(created_at AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD') AS d
                  FROM hub_tickets.ticket_history WHERE action = 'solved'`),
  ]);
  const historyStart = firstHistory.rows[0]?.d || null;
  const value = {
    from, to: today,
    historyStart,
    supportGroup: SUPPORT_GROUP_NAME,
    excludedAgents: [...EXCLUDED_AGENTS],
    definition: "Tickets fermés par une action réelle (solution ou passage manuel à Résolu/Clos), hors tickets supprimés, divisés par le nombre d'agents présents (équivalent journée) d'après le calendrier DSI.",
    ...buildSeries(data, from, today, today, fullPresence ? null : historyStart),
  };
  cache.set(key, { at: Date.now(), value });
  return value;
}

module.exports = { getClosuresPerAgent, loadAgents, loadData, buildPresence, frenchHolidays, SUPPORT_GROUP_NAME, EXCLUDED_AGENTS };
