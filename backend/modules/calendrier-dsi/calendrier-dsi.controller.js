const { pool } = require('../../shared/pg_db');

let sendMailFn = null;

function pad2(n) { return String(n).padStart(2, '0'); }

function formatDateStr(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function getDatesInRange(debutStr, finStr) {
  const dates = [];
  const d = new Date(debutStr + 'T00:00:00');
  const end = new Date(finStr + 'T00:00:00');
  while (d <= end) {
    dates.push(formatDateStr(d));
    d.setDate(d.getDate() + 1);
  }
  return dates;
}

function getDatesForDayOfWeek(debut, fin, dayOfWeek) {
  const dates = [];
  const start = new Date(debut + 'T00:00:00');
  const end = new Date(fin + 'T00:00:00');
  const d = new Date(start);
  while (d <= end) {
    if (d.getDay() === dayOfWeek) {
      dates.push(formatDateStr(d));
    }
    d.setDate(d.getDate() + 1);
  }
  return dates;
}

function periodeLabel(code) {
  if (!code) return '';
  const normalized = code.toUpperCase().trim();
  if (['MATIN', 'M', 'AM'].includes(normalized)) return 'matin';
  if (['APRES-MIDI', 'APRES MIDI', 'APRESMIDI', 'PM', 'APM'].includes(normalized)) return 'apres-midi';
  if (['JOURNEE', 'JOUR', 'J'].includes(normalized)) return '';
  return '';
}

function computePeriodes(typjourDeb, typjourFin, hrDeb, hrFin) {
  // Returns array of periode strings: ['matin'], ['apres-midi'], or ['matin', 'apres-midi'] (full day -> '')
  const deb = (typjourDeb || '').toUpperCase().trim();
  const fin = (typjourFin || '').toUpperCase().trim();

  // Case 1: explicit Matin/Apres-midi
  if (deb === 'MATIN' && fin === 'MATIN') return ['matin'];
  if (deb === 'APRES MIDI' || deb === 'APRES-MIDI') return ['apres-midi'];
  if (fin === 'APRES MIDI' || fin === 'APRES-MIDI') return ['matin', 'apres-midi']; // Matin -> Apres midi = full day
  if (deb === 'MATIN') {
    if (fin === 'APRES MIDI' || fin === 'APRES-MIDI' || fin === '') return ['matin', 'apres-midi'];
    if (fin === 'MATIN') return ['matin'];
    return ['matin', 'apres-midi']; // default to full day
  }

  // Case 2: Heure - use actual times
  if (deb === 'HEURE' || fin === 'HEURE') {
    // Heures reçues en texte « HH:MM » (miroir alimenté par l'API) ou en Date
    const heure = (v) => {
      if (v instanceof Date) return [v.getHours(), v.getMinutes()];
      const m = String(v || '').match(/(\d{1,2}):(\d{2})/);
      return m ? [Number(m[1]), Number(m[2])] : [12, 0];
    };
    const [startHour] = heure(hrDeb);
    const [endHour, endMinutes] = heure(hrFin);

    const startsMorning = startHour < 12;
    const endsAfternoon = endHour > 12 || (endHour === 12 && endMinutes > 0);

    if (startsMorning && endsAfternoon) return ['matin', 'apres-midi'];
    if (startsMorning && !endsAfternoon) return ['matin'];
    if (!startsMorning) return ['apres-midi'];
    return ['matin', 'apres-midi']; // fallback
  }

  // Default: full day
  return ['matin', 'apres-midi'];
}

/**
 * Demi-journées d'une demande pour UN jour de la période. Sur plusieurs jours, « Matin/Après-midi »
 * ne vaut que pour le premier (début) et le dernier (fin) : les jours intermédiaires sont entiers.
 */
function periodesDuJour(date, startDate, endDate, typjourDeb, typjourFin, hrDeb, hrFin) {
  if (startDate === endDate) return computePeriodes(typjourDeb, typjourFin, hrDeb, hrFin);
  if (date === startDate && /^APRES/i.test(String(typjourDeb || '').trim())) return ['apres-midi'];
  if (date === endDate && /^MATIN$/i.test(String(typjourFin || '').trim())) return ['matin'];
  return ['matin', 'apres-midi'];
}

/**
 * Absence déposée en heures sur une journée (4 h au plus) : elle ne vaut pas une demi-journée.
 * Renvoie « 08:30 – 09:30 », sinon null.
 */
function plageHoraire(startDate, endDate, row) {
  if (startDate !== endDate) return null;
  const heure = (t) => String(t || '').trim().toLowerCase() === 'heure';
  if (!heure(row.TPS_DMDA_TYPJOUR_DEB) || !heure(row.TPS_DMDA_TYPJOUR_FIN)) return null;
  const minutes = (v) => { const m = String(v || '').match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const debut = minutes(row.TPS_DMDA_HR_DEBUT);
  const fin = minutes(row.TPS_DMDA_HR_FIN);
  if (debut == null || fin == null || fin <= debut || fin - debut > 240) return null;
  return `${String(row.TPS_DMDA_HR_DEBUT).trim()} – ${String(row.TPS_DMDA_HR_FIN).trim()}`;
}

const CATEGORY_COLORS = {
  absence: '#E30613',
  teletravail: '#003366',
  deploiement: '#4CAF50',
  reunion: '#9C27B0',
  hotline: '#22c55e'
};

// Mois pour parser les dates SEDIT au format "Wed Jun 03 2026 ..." sans fuseau
const JS_MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };

let genIdCounter = -1;

function nextGenId() {
  return genIdCounter--;
}

async function getDemabsEventsForRange(debut, fin) {
  const demabsEvents = [];
  try {
    const demabsResult = await pool.query(`
          SELECT DISTINCT a.username, TRIM(a.nom) as nom, a.email, a.matricule,
             d."TPS_DMDA_DT_DEBUT", d."TPS_DMDA_DT_FIN",
             d."TPS_DMDA_TYPE", d."TPS_DMDA_CHRONO",
             d."TPS_DMDA_TYPJOUR_DEB", d."TPS_DMDA_TYPJOUR_FIN",
             d."TPS_DMDA_HR_DEBUT", d."TPS_DMDA_HR_FIN",
             d."TPS_DMDA_ETAT"
      FROM hub_calendrier.agents_dsi a
      JOIN oracle.rh_tps_demabs d ON TRIM(a.matricule) = TRIM(d."RH_AGENT_MATRICULE")
      WHERE a.matricule IS NOT NULL AND a.matricule != ''
        AND d."TPS_DMDA_DT_DEBUT" IS NOT NULL
        AND (d."TPS_DMDA_SUPPR" IS NULL OR TRIM(d."TPS_DMDA_SUPPR") = '0')
    `);

    const MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
    const parseJsDate = (d) => {
      if (!d) return null;
      if (d instanceof Date) {
        return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      }
      if (typeof d === 'string') {
        // Format "Wed Jun 03 2026 00:00:00 GMT+0200 (...)" → on parse les composants
        // directement (PAS via new Date().toISOString() qui décale d'un jour en
        // fuseau positif : minuit CEST → 22h UTC la veille).
        const m = d.match(/(\w{3}) (\w{3}) (\d{1,2}) (\d{4})/);
        if (m && MONTHS[m[2]]) {
          return `${m[4]}-${MONTHS[m[2]]}-${String(m[3]).padStart(2, '0')}`;
        }
        return d.split('T')[0];
      }
      return null;
    };

    const typeLabels = { '1': 'Congé / RTT / absence', '2': 'Maladie', '3': 'Maternité', '4': 'PAT', '5': 'Sans solde', '6': 'Formation', '7': 'Convenance', '8': 'Autorisation absence' };

    const seenKeys = new Set();

    for (const row of demabsResult.rows) {
      const startDate = parseJsDate(row.TPS_DMDA_DT_DEBUT);
      const endDate = parseJsDate(row.TPS_DMDA_DT_FIN) || startDate;
      if (!startDate) continue;
      if (endDate < debut || startDate > fin) continue;

      const dates = getDatesInRange(
        startDate > debut ? startDate : debut,
        endDate < fin ? endDate : fin
      );
      if (dates.length === 0) continue;

      const typeNum = String(row.TPS_DMDA_TYPE || '').trim();
      const typeLabel = typeLabels[typeNum] || `Type ${typeNum}`;
      const etat = String(row.TPS_DMDA_ETAT || '').trim();
      const chrono = String(row.TPS_DMDA_CHRONO || '').trim();
      const etatLabel = etat === 'A' ? 'En attente' : etat === 'E' ? 'En cours' : '';
      const isPending = etat === 'A' || etat === 'E';

      for (const date of dates) {
        const periodes = periodesDuJour(date, startDate, endDate, row.TPS_DMDA_TYPJOUR_DEB, row.TPS_DMDA_TYPJOUR_FIN, row.TPS_DMDA_HR_DEBUT, row.TPS_DMDA_HR_FIN);
        const periode = periodes.length === 2 ? '' : periodes[0] || '';
        const periodeStr = periode === 'matin' ? 'Matin' : periode === 'apres-midi' ? 'Après-midi' : '';
        const description = `${typeLabel}${plageHoraire(startDate, endDate, row) ? ' (' + plageHoraire(startDate, endDate, row) + ')' : periodeStr ? ' (' + periodeStr + ')' : ''}${chrono ? ' - ' + chrono : ''}${etatLabel ? ' ⏳ ' + etatLabel : ''}`;
        const horaire = plageHoraire(startDate, endDate, row);
        const dedupeKey = `${row.username}|${date}|${horaire || periode}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        demabsEvents.push({
          date,
          categorie: 'absence',
          periode,
          titre: row.nom,
          description,
          agent_username: row.username,
          agent_nom: row.nom,
          agent_email: row.email || '',
          couleur: CATEGORY_COLORS.absence,
          source: 'demabs',
          horaire,
          pending: isPending,
          demabs_id: null
        });
      }
    }
  } catch (err) {
    console.error('[Calendrier DSI] getDemabsEventsForRange error:', err.message);
  }
  return demabsEvents;
}

/**
 * Absences saisies dans SEDIT RH hors demandes de congés (maladie, ASA, garde d'enfant…),
 * affichées SANS motif (« Absent ») et en lecture seule, journée entière, jours ouvrés seulement.
 * Source : hub_calendrier.absences_sedit (cf. shared/rh-api-sync.js).
 */
async function getSeditAbsenceEventsForRange(debut, fin) {
  const out = [];
  try {
    const list = await require('../../shared/rh-api-sync').absencesSedit(debut, fin);
    if (!list.length) return out;
    const agents = await pool.query(`SELECT username, TRIM(nom) AS nom, email, TRIM(matricule) AS matricule
                                       FROM hub_calendrier.agents_dsi WHERE COALESCE(TRIM(matricule), '') <> ''`);
    const byMat = new Map(agents.rows.map((a) => [a.matricule, a]));
    const seen = new Set();
    for (const abs of list) {
      const a = byMat.get(String(abs.matricule).trim());
      if (!a) continue;
      const from = abs.debut > debut ? abs.debut : debut;
      const to = abs.fin < fin ? abs.fin : fin;
      for (const date of getDatesInRange(from, to)) {
        const wd = new Date(`${date}T12:00:00`).getDay();
        if (wd === 0 || wd === 6) continue;
        const key = `${a.username}|${date}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          date, categorie: 'absence', periode: '', titre: a.nom, description: 'Absent (SEDIT RH)',
          agent_username: a.username, agent_nom: a.nom, agent_email: a.email || '',
          couleur: CATEGORY_COLORS.absence, source: 'sedit-absence', horaire: null, pending: false,
        });
      }
    }
  } catch (err) {
    console.error('[Calendrier DSI] absences SEDIT RH :', err.message);
  }
  return out;
}

/** Ajoute les absences SEDIT RH aux événements, sauf si l'agent a déjà une absence ce jour-là. */
async function addSeditAbsences(events, debut, fin) {
  // Une absence d'une demi-journée seulement n'empêche pas d'afficher la journée entière SEDIT RH.
  const absentDays = new Set(events.filter((e) => e.categorie === 'absence' && e.agent_username && !e.periode && !e.horaire)
    .map((e) => `${e.agent_username}|${String(e.date).slice(0, 10)}`));
  for (const se of await getSeditAbsenceEventsForRange(debut, fin)) {
    if (absentDays.has(`${se.agent_username}|${se.date}`)) continue;
    events.push({ id: nextGenId(), ...se, created_by: 'auto-rh', created_at: null, generated: true });
  }
}

async function getEventsForDate(date) {
  // Get manual events for this date (handle timezone offset - dates can be stored as UTC-2h from display date)
  const result = await pool.query(
    `SELECT id, date::text as date, categorie, periode, titre, description, agent_username, agent_nom, agent_email, couleur, created_by, created_at FROM hub_calendrier.evenements WHERE date::date = $1 OR date::date = ($1::date - interval '1 day') ORDER BY categorie, periode`,
    [date]
  );
  genIdCounter = -1;

  // Parse date string and calculate previous day for timezone-offset filtering
  const [year, month, day] = date.split('-').map(Number);
  const prevDate = new Date(year, month - 1, day - 1);
  const prevDay = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}-${String(prevDate.getDate()).padStart(2, '0')}`;

  // Keep all events from query - dedup will handle timezone-offset duplicates
  const events = result.rows;

  // Get all agents with their TT days and absences
  const agentsResult = await pool.query(`
    SELECT a.username, TRIM(a.nom) as nom, a.email,
      COALESCE((SELECT json_agg(t.jour_semaine ORDER BY t.jour_semaine) FROM hub_calendrier.agents_tt_days t WHERE t.agent_username = a.username), '[]') as tt_fixed_days,
      COALESCE(json_agg(json_build_object('id', ap.id, 'jour_semaine', ap.jour_semaine, 'periode', ap.periode)) FILTER (WHERE ap.id IS NOT NULL), '[]') as absences
    FROM hub_calendrier.agents_dsi a
    LEFT JOIN hub_calendrier.absences_permanentes ap ON a.username = ap.agent_username
    GROUP BY a.username
  `);

  // Build set of existing manual events
  const manualKeys = new Set();
  for (const row of result.rows) {
    if (row.agent_username) {
      // Use the actual event date, not the query parameter date
      const eventDate = row.date.split('T')[0];
      manualKeys.add(`${row.agent_username}|${eventDate}|${row.categorie}|${row.periode || ''}`);
      if (row.periode === '') {
        manualKeys.add(`${row.agent_username}|${eventDate}|${row.categorie}|matin`);
        manualKeys.add(`${row.agent_username}|${eventDate}|${row.categorie}|apres-midi`);
      }
    }
  }

  // Create date object and calculate day of week
  const dateObj = new Date(year, month - 1, day);
  const dayOfWeek = dateObj.getDay(); // Use same convention as getDatesForDayOfWeek (0=Sun, 1=Mon, etc)

  // Add generated TT events
  for (const agent of agentsResult.rows) {
    const ttDays = agent.tt_fixed_days || [];
    if (ttDays.includes(dayOfWeek)) {
      if (!manualKeys.has(`${agent.username}|${date}|teletravail|`)) {
        events.push({
          id: nextGenId(),
          date,
          categorie: 'teletravail',
          periode: '',
          titre: agent.nom,
          description: 'TT fixe',
          agent_username: agent.username,
          agent_nom: agent.nom,
          agent_email: agent.email || '',
          couleur: CATEGORY_COLORS.teletravail,
          created_by: 'auto',
          created_at: null,
          generated: true
        });
      }
    }
  }

  // Add generated absence events
  for (const agent of agentsResult.rows) {
    const absences = agent.absences || [];
    for (const abs of absences) {
      if (abs.jour_semaine === dayOfWeek) {
        if (!manualKeys.has(`${agent.username}|${date}|absence|${abs.periode}`)) {
          events.push({
            id: nextGenId(),
            date,
            categorie: 'absence',
            periode: (abs.periode || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === 'journee' ? '' : (abs.periode || '').trim(),
            titre: agent.nom,
            description: `Absence permanente ${(abs.periode || '').trim()}`,
            agent_username: agent.username,
            agent_nom: agent.nom,
            agent_email: agent.email || '',
            couleur: CATEGORY_COLORS.absence,
            created_by: 'auto',
            created_at: null,
            generated: true
          });
        }
      }
    }
  }

  // Add demabs (RH absence) events - only for this specific date
  const demabsEvts = await getDemabsEventsForRange(date, date);
  for (const de of demabsEvts) {
    const dedupeKey = `${de.agent_username}|${de.date}|absence|${de.periode || ''}`;
    if (!manualKeys.has(dedupeKey)) {
      events.push({
        id: nextGenId(),
        ...de,
        created_by: de.pending ? 'auto-rh-pending' : 'auto-rh',
        created_at: null,
        generated: true
      });
      manualKeys.add(dedupeKey);
    }
  }

  // Absences SEDIT RH (maladie, ASA…), sans motif
  await addSeditAbsences(events, date, date);

  // Add dedicated maintenance table events
  try {
    const maintTable = await pool.query(`
      SELECT m.name, a.name as app_name FROM magapp.maintenances m
      JOIN magapp.apps a ON m.app_id = a.id
      WHERE m.start_date::date <= $1::date AND m.end_date::date >= $1::date
    `, [date]);
    for (const m of maintTable.rows) {
      events.push({
        id: nextGenId(), date, categorie: 'maintenance', periode: '', titre: `[${m.app_name}] ${m.name}`,
        description: `Maintenance ${m.app_name}`, agent_username: null, agent_nom: null,
        agent_email: null, couleur: CATEGORY_COLORS.maintenance || '#FF9800',
        created_by: 'auto', created_at: null, generated: true
      });
    }
  } catch (e) {}

  // Add hotline events
  try {
    const hlEvts = await getHotlineEventsForDate(date);
    for (const hl of hlEvts) {
      events.push(hl);
    }
  } catch (e) {}

  // Final dedup pass: remove timezone-offset duplicates
  // Sort by date DESC so events from requested date come first, then dedup
  const sorted = events.slice().sort((a, b) => {
    const dateA = a.date.split('T')[0];
    const dateB = b.date.split('T')[0];
    return dateB.localeCompare(dateA); // DESC - later dates first
  });

  const finalKeys = new Set();
  const deduped = sorted.filter(e => {
    // Include periode in teletravail key so matin+apres-midi events are kept separately;
    // timezone-offset duplicates (same periode, different date) are still collapsed because
    // sort is DESC so the requested-date version always comes first.
    const k = e.categorie === 'teletravail'
      ? `${e.agent_username || ''}|${e.categorie}|${e.periode || ''}`
      : `${e.agent_username || ''}|${e.titre || ''}|${e.categorie}|${e.periode || ''}`;
    if (finalKeys.has(k)) return false;
    finalKeys.add(k);
    return true;
  });

  // Filter to keep only events from the requested date (or that have a version on the requested date)
  const requestedDateEvents = new Set();
  deduped.forEach(e => {
    const eventDate = e.date.split('T')[0];
    if (eventDate === date) {
      requestedDateEvents.add(`${e.agent_username || ''}|${e.categorie}`);
    }
  });

  const filtered = deduped.filter(e => {
    const eventDate = e.date.split('T')[0];
    // Keep if event is from requested date, OR if it's a teletravail and has a version on requested date
    if (eventDate === date) return true;
    if (e.categorie === 'teletravail' && requestedDateEvents.has(`${e.agent_username || ''}|${e.categorie}`)) {
      return false; // Skip the timezone-offset version since we have the requested date version
    }
    return false; // Skip events from previous day that don't have a requested date version
  });

  // Merge teletravail matin+apres-midi pairs into a single journée-entière event
  const ttByAgent = {};
  const nonTt = [];
  for (const e of filtered) {
    if (e.categorie === 'teletravail') {
      const key = e.agent_username || e.titre || '';
      if (!ttByAgent[key]) ttByAgent[key] = [];
      ttByAgent[key].push(e);
    } else {
      nonTt.push(e);
    }
  }
  const mergedTt = [];
  for (const evts of Object.values(ttByAgent)) {
    const hasMatin = evts.some(e => e.periode === 'matin');
    const hasApressMidi = evts.some(e => e.periode === 'apres-midi');
    if (hasMatin && hasApressMidi) {
      mergedTt.push({ ...evts[0], periode: '' });
    } else {
      mergedTt.push(...evts);
    }
  }
  return [...nonTt, ...mergedTt];
}

function getWeekNumber(d) {
  const temp = new Date(d.valueOf());
  const dayNum = (d.getDay() + 6) % 7;
  temp.setDate(temp.getDate() - dayNum + 3);
  const firstThursday = temp.valueOf();
  temp.setMonth(0, 1);
  if (temp.getDay() !== 4) {
    temp.setMonth(0, 1 + ((4 - temp.getDay()) + 7) % 7);
  }
  return 1 + Math.ceil((firstThursday - temp.valueOf()) / 604800000);
}

async function getHotlineEventsForDate(date) {
  const events = [];
  try {
    const [year, month, day] = date.split('-').map(Number);
    const dateObj = new Date(year, month - 1, day);
    const dayOfWeek = dateObj.getDay();
    if (dayOfWeek === 0 || dayOfWeek === 6) return events;
    const weekNum = getWeekNumber(dateObj);
    const isEven = weekNum % 2 === 0;

    // Load all overrides for this date (including override-only)
    const allOverrides = await pool.query(
      `SELECT o.agent_username, a.nom, a.email, o.active, o.periode FROM hub_calendrier.hotline_overrides o
       LEFT JOIN hub_calendrier.agents_dsi a ON a.username = o.agent_username
       WHERE o.date = $1`,
      [date]
    );
    const overrideMap = {};
    for (const ov of allOverrides.rows) {
      const key = `${ov.agent_username}|${ov.periode || ''}`;
      overrideMap[key] = ov;
    }

    const defaults = await pool.query(
      `SELECT d.agent_username, a.nom, a.email, d.jour_semaine, d.semaine_type, d.periode
       FROM hub_calendrier.agents_hotline_defaults d
       JOIN hub_calendrier.agents_dsi a ON a.username = d.agent_username
       WHERE d.jour_semaine = $1 AND (d.semaine_type = 'les2' OR (d.semaine_type = 'paire' AND $2) OR (d.semaine_type = 'impaire' AND NOT $2))`,
      [dayOfWeek, isEven]
    );

    // Generate from defaults (skip if override active=false)
    for (const row of defaults.rows) {
      const periode = row.periode === 'journee' ? '' : row.periode;
      const key = `${row.agent_username}|${periode}`;
      const ov = overrideMap[key];
      if (ov !== undefined && !ov.active) continue;
      events.push({
        id: nextGenId(),
        date,
        categorie: 'hotline',
        periode: periode,
        titre: 'HL',
        description: 'Hotline',
        agent_username: row.agent_username,
        agent_nom: row.nom,
        agent_email: row.email || '',
        couleur: '#22c55e',
        created_by: 'auto-hotline',
        created_at: null,
        generated: true
      });
    }

    // Override-only hotline (active=true, no matching default)
    for (const ov of allOverrides.rows) {
      if (!ov.active) continue;
      let matchedDefault = false;
      for (const row of defaults.rows) {
        const periode = row.periode === 'journee' ? '' : row.periode;
        if (row.agent_username === ov.agent_username && periode === (ov.periode || '')) { matchedDefault = true; break; }
      }
      if (matchedDefault) continue;
      events.push({
        id: nextGenId(),
        date,
        categorie: 'hotline',
        periode: ov.periode || '',
        titre: 'HL',
        description: 'Hotline',
        agent_username: ov.agent_username,
        agent_nom: ov.nom,
        agent_email: ov.email || '',
        couleur: '#22c55e',
        created_by: 'auto-hotline',
        created_at: null,
        generated: true
      });
    }
  } catch (e) {
    console.error('[Calendrier DSI] getHotlineEventsForDate error:', e.message);
  }
  return events;
}

async function getCumulTeletravail(req, res) {
    try {
      const { debut, fin } = req.query;
      if (!debut || !fin) {
        return res.status(400).json({ message: 'Paramètres debut et fin requis' });
      }

      const [agentsResult, eventsResult] = await Promise.all([
        pool.query(`
          SELECT a.username, TRIM(a.nom) as nom, a.email,
                 COALESCE(a.service, '') as service,
                 COALESCE((SELECT json_agg(t.jour_semaine ORDER BY t.jour_semaine) FROM hub_calendrier.agents_tt_days t WHERE t.agent_username = a.username), '[]') as tt_fixed_days
          FROM hub_calendrier.agents_dsi a
        `),
        pool.query(`
          SELECT date::text as date, periode, agent_username
          FROM hub_calendrier.evenements
          WHERE categorie = 'teletravail'
            AND agent_username IS NOT NULL AND agent_username != ''
            AND date >= $1 AND date <= $2
        `, [debut, fin])
      ]);

      // Manual event keys (same logic as getEvenements : a full-day event also blocks AM/PM)
      const manualKeys = new Set();
      for (const row of eventsResult.rows) {
        manualKeys.add(`${row.agent_username}|${row.date}|teletravail|${row.periode || ''}`);
        if (row.periode === '') {
          manualKeys.add(`${row.agent_username}|${row.date}|teletravail|matin`);
          manualKeys.add(`${row.agent_username}|${row.date}|teletravail|apres-midi`);
        }
      }

      // List of months between debut and fin
      const moisList = [];
      const startDate = new Date(debut + 'T00:00:00');
      const endDate = new Date(fin + 'T00:00:00');
      const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
      while (cursor <= endDate) {
        moisList.push(`${cursor.getFullYear()}-${pad2(cursor.getMonth() + 1)}`);
        cursor.setMonth(cursor.getMonth() + 1);
      }

      const agents = agentsResult.rows.map(agent => {
        const days = {}; // date -> Set(periode)
        const byMois = {};
        for (const m of moisList) byMois[m] = { effectif: 0, declarer: 0 };

        // Date-specific events
        for (const e of eventsResult.rows) {
          if (e.agent_username !== agent.username) continue;
          if (!days[e.date]) days[e.date] = new Set();
          days[e.date].add(e.periode || '');
        }

        // Fixed TT days (full day) - skipped when a manual teletravail event exists that day
        for (const day of agent.tt_fixed_days || []) {
          const dates = getDatesForDayOfWeek(debut, fin, day);
          for (const date of dates) {
            if (manualKeys.has(`${agent.username}|${date}|teletravail|`)) continue;
            if (!days[date]) days[date] = new Set();
            days[date].add('');
          }
        }

        for (const [date, periodes] of Object.entries(days)) {
          const mois = date.slice(0, 7);
          if (!byMois[mois]) continue;
          let jourEffectif = 0;
          if (periodes.has('')) jourEffectif = 1;
          else {
            if (periodes.has('matin')) jourEffectif += 0.5;
            if (periodes.has('apres-midi')) jourEffectif += 0.5;
          }
          byMois[mois].effectif += jourEffectif;
          byMois[mois].declarer += 1;
        }

        // Cap : maximum 8 jours déclarés par mois
        for (const m of moisList) {
          byMois[m].declarer = Math.min(byMois[m].declarer, 8);
        }

        return {
          username: agent.username,
          nom: agent.nom,
          email: agent.email || '',
          service: agent.service,
          totalEffectif: moisList.reduce((s, m) => s + byMois[m].effectif, 0),
          totalDeclarer: moisList.reduce((s, m) => s + byMois[m].declarer, 0),
          mois: moisList.map(m => ({ mois: m, effectif: byMois[m].effectif, declarer: byMois[m].declarer }))
        };
      });

      const groups = {};
      for (const a of agents) {
        const s = a.service || '';
        if (!groups[s]) groups[s] = [];
        groups[s].push(a);
      }

      const services = Object.entries(groups)
        .sort(([a], [b]) => a.localeCompare(b, 'fr'))
        .map(([service, ags]) => ({
          service,
          agents: ags.sort((x, y) => x.nom.localeCompare(y.nom, 'fr'))
        }));

      res.json({ mois: moisList, services });
    } catch (error) {
      console.error('[Calendrier DSI] getCumulTeletravail error:', error);
      res.status(500).json({ message: 'Erreur lors du calcul du cumul', error: error.message });
    }
}

async function buildRangeEvents(debut, fin) {
      const [dbResult, agentsResult, appsResult, maintTableResult] = await Promise.all([
        pool.query(
          `SELECT id, date::text as date, categorie, periode, titre, description, agent_username, agent_nom, agent_email, couleur, created_by, created_at FROM hub_calendrier.evenements WHERE date >= $1 AND date <= $2 ORDER BY date, categorie`,
          [debut, fin]
        ),
        pool.query(`
    SELECT a.username, TRIM(a.nom) as nom, a.email,
            COALESCE((SELECT json_agg(t.jour_semaine ORDER BY t.jour_semaine) FROM hub_calendrier.agents_tt_days t WHERE t.agent_username = a.username), '[]') as tt_fixed_days,
            COALESCE(json_agg(json_build_object('id', ap.id, 'jour_semaine', ap.jour_semaine, 'periode', ap.periode)) FILTER (WHERE ap.id IS NOT NULL), '[]') as absences
          FROM hub_calendrier.agents_dsi a
          LEFT JOIN hub_calendrier.absences_permanentes ap ON a.username = ap.agent_username
          GROUP BY a.username
        `),
        pool.query(`
          SELECT name, maintenance_start::date::text as maintenance_start, maintenance_end::date::text as maintenance_end
          FROM magapp.apps
          WHERE maintenance_start IS NOT NULL
            AND maintenance_start::date <= $2
            AND (maintenance_end IS NULL OR maintenance_end::date >= $1)
          ORDER BY name
        `, [debut, fin]),
        pool.query(`
          SELECT m.name, a.name as app_name, m.start_date::date::text as maintenance_start, m.end_date::date::text as maintenance_end
          FROM magapp.maintenances m
          JOIN magapp.apps a ON m.app_id = a.id
          WHERE m.start_date::date <= $2::date
            AND m.end_date::date >= $1::date
          ORDER BY m.name
        `, [debut, fin])
      ]);

      const events = [...dbResult.rows];
      genIdCounter = -1;

      // Build set of existing manual events to avoid duplicate generated events
      // Key includes periode so a manual AM event coexists with a virtual PM one
      const manualKeys = new Set();
      for (const row of dbResult.rows) {
        if (row.agent_username) {
          manualKeys.add(`${row.agent_username}|${row.date}|${row.categorie}|${row.periode || ''}`);
          // A full-day (periode '') manual event also blocks both AM and PM virtual events
          if (row.periode === '') {
            manualKeys.add(`${row.agent_username}|${row.date}|${row.categorie}|matin`);
            manualKeys.add(`${row.agent_username}|${row.date}|${row.categorie}|apres-midi`);
          }
        }
      }

      for (const agent of agentsResult.rows) {
        // Fixed TT day events (multiple days per agent) — generate as full-day
        const ttDays = agent.tt_fixed_days || [];
        for (const day of ttDays) {
          const dates = getDatesForDayOfWeek(debut, fin, day);
          for (const date of dates) {
            if (!manualKeys.has(`${agent.username}|${date}|teletravail|`)) {
              events.push({
                id: nextGenId(),
                date,
                categorie: 'teletravail',
                periode: '',
                titre: agent.nom,
                description: 'TT fixe',
                agent_username: agent.username,
                agent_nom: agent.nom,
                agent_email: agent.email || '',
                couleur: CATEGORY_COLORS.teletravail,
                created_by: 'auto',
                created_at: null,
                generated: true
              });
            }
          }
        }

        // Permanent absence events
        const absences = agent.absences || [];
        for (const abs of absences) {
          const dates = getDatesForDayOfWeek(debut, fin, abs.jour_semaine);
          for (const date of dates) {
            if (manualKeys.has(`${agent.username}|${date}|absence|${abs.periode}`)) continue;
            events.push({
              id: nextGenId(),
              date,
              categorie: 'absence',
            periode: (abs.periode || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === 'journee' ? '' : (abs.periode || '').trim(),
              titre: agent.nom,
              description: `Absence permanente ${(abs.periode || '').trim()}`,
              agent_username: agent.username,
              agent_nom: agent.nom,
              agent_email: agent.email || '',
              couleur: CATEGORY_COLORS.absence,
              created_by: 'auto',
              created_at: null,
              generated: true
            });
          }
        }
      }

      // Demabs (RH absence) events for linked agents — read directly from oracle.rh_tps_demabs
      // Dates are stored as JS toString text, so we filter in JS not SQL
      try {
        const demabsResult = await pool.query(`
      SELECT DISTINCT a.username, TRIM(a.nom) as nom, a.email, a.matricule,
                 d."TPS_DMDA_DT_DEBUT", d."TPS_DMDA_DT_FIN",
                 d."TPS_DMDA_TYPE", d."TPS_DMDA_CHRONO",
                 d."TPS_DMDA_TYPJOUR_DEB", d."TPS_DMDA_TYPJOUR_FIN",
                 d."TPS_DMDA_HR_DEBUT", d."TPS_DMDA_HR_FIN",
                 d."TPS_DMDA_ETAT"
           FROM hub_calendrier.agents_dsi a
           JOIN oracle.rh_tps_demabs d ON TRIM(a.matricule) = TRIM(d."RH_AGENT_MATRICULE")
           WHERE a.matricule IS NOT NULL AND a.matricule != ''
             AND d."TPS_DMDA_DT_DEBUT" IS NOT NULL
             AND (d."TPS_DMDA_SUPPR" IS NULL OR TRIM(d."TPS_DMDA_SUPPR") = '0')
        `);

        const parseJsDate = (d) => {
          if (!d) return null;
          if (d instanceof Date) {
            return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
          }
          if (typeof d === 'string') {
            const m = d.match(/(\w{3}) (\w{3}) (\d{1,2}) (\d{4})/);
            if (m && JS_MONTHS[m[2]]) { return `${m[4]}-${JS_MONTHS[m[2]]}-${String(m[3]).padStart(2,'0')}`; }
            return d.split('T')[0];
          }
          return null;
        };

        for (const de of demabsResult.rows) {
          const startDate = parseJsDate(de.TPS_DMDA_DT_DEBUT);
          const endDate = parseJsDate(de.TPS_DMDA_DT_FIN) || startDate;
          if (!startDate) continue;

          // Only include if the absence overlaps the visible range
          if (endDate < debut || startDate > fin) continue;

          const dates = getDatesInRange(
            startDate > debut ? startDate : debut,
            endDate < fin ? endDate : fin
          );
          if (dates.length === 0) continue;

          const typeNum = String(de.TPS_DMDA_TYPE || '').trim();
          const etat = String(de.TPS_DMDA_ETAT || '').trim();
          const chrono = String(de.TPS_DMDA_CHRONO || '').trim();

          // Type 1=congé annuel, 2=maladie, etc.
          const typeLabels = { '1': 'Congé / RTT / absence', '2': 'Maladie', '3': 'Maternité', '4': 'PAT', '5': 'Sans solde', '6': 'Formation', '7': 'Convenance', '8': 'Autorisation absence' };
          const typeLabel = typeLabels[typeNum] || `Type ${typeNum}`;

          // ETAT: T=Validé, A=En attente, E=En cours
          const etatLabel = etat === 'A' ? 'En attente' : etat === 'E' ? 'En cours' : '';
          const isPending = etat === 'A' || etat === 'E';

          for (const date of dates) {
            const periodes = periodesDuJour(date, startDate, endDate, de.TPS_DMDA_TYPJOUR_DEB, de.TPS_DMDA_TYPJOUR_FIN, de.TPS_DMDA_HR_DEBUT, de.TPS_DMDA_HR_FIN);
            const periode = periodes.length === 2 ? '' : periodes[0] || '';
            const periodeStr = periode === 'matin' ? 'Matin' : periode === 'apres-midi' ? 'Après-midi' : '';
            const description = `${typeLabel}${plageHoraire(startDate, endDate, de) ? ' (' + plageHoraire(startDate, endDate, de) + ')' : periodeStr ? ' (' + periodeStr + ')' : ''}${chrono ? ' - ' + chrono : ''}${etatLabel ? ' ⏳ ' + etatLabel : ''}`;
            const horaire = plageHoraire(startDate, endDate, de);
            const dedupeKey = `${de.username}|${date}|absence|${horaire || periode}`;
            if (!manualKeys.has(dedupeKey)) {
              events.push({
                id: nextGenId(),
                date,
                categorie: 'absence',
                periode: periode,
                titre: de.nom,
                description: description,
                agent_username: de.username,
                agent_nom: de.nom,
                agent_email: de.email || '',
                couleur: CATEGORY_COLORS.absence,
                created_by: isPending ? 'auto-rh-pending' : 'auto-rh',
                created_at: null,
                generated: true,
                source: 'demabs',
                horaire,
                pending: isPending
              });
              manualKeys.add(dedupeKey);
            }
          }
        }
      } catch (err) {
        console.error('[Calendrier DSI] demabs query error:', err.message);
      }

      // Absences SEDIT RH (maladie, ASA…), sans motif
      await addSeditAbsences(events, debut, fin);

      // Maintenance events from app store legacy fields (one per day in range)
      for (const app of appsResult.rows) {
        const start = app.maintenance_start > debut ? app.maintenance_start : debut;
        const end = app.maintenance_end && app.maintenance_end < fin ? app.maintenance_end : fin;
        const maintDates = getDatesInRange(start, end);
        for (const date of maintDates) {
          events.push({
            id: nextGenId(),
            date,
            categorie: 'maintenance',
            periode: '',
            titre: app.name,
            description: app.maintenance_end ? `Maintenance jusqu'au ${app.maintenance_end}` : 'Maintenance programmée',
            agent_username: null,
            agent_nom: null,
            agent_email: null,
            couleur: CATEGORY_COLORS.maintenance || '#FF9800',
            created_by: 'auto',
            created_at: null,
            generated: true
          });
        }
      }

      // Maintenance events from dedicated maintenance table
      for (const m of maintTableResult.rows) {
        const start = m.maintenance_start > debut ? m.maintenance_start : debut;
        const end = m.maintenance_end && m.maintenance_end < fin ? m.maintenance_end : fin;
        const maintDates = getDatesInRange(start, end);
        for (const date of maintDates) {
          events.push({
            id: nextGenId(),
            date,
            categorie: 'maintenance',
            periode: '',
            titre: `[${m.app_name}] ${m.name}`,
            description: `Maintenance ${m.app_name}`,
            agent_username: null,
            agent_nom: null,
            agent_email: null,
            couleur: CATEGORY_COLORS.maintenance || '#FF9800',
            created_by: 'auto',
            created_at: null,
            generated: true,
            source: 'maintenance-table'
          });
        }
      }

      // O365 calendar events
      try {
        const o365Ctrl = require('../o365-calendar/o365-calendar.controller');
        const o365Events = await o365Ctrl.getEventsForDateRange(debut, fin);
        console.log('[Calendrier DSI] O365 events found:', o365Events.length, 'for range', debut, '-', fin, o365Events.map(e => ({ date: e.date, titre: e.titre })));
        events.push(...o365Events);
      } catch (e) {
        console.error('[Calendrier DSI] O365 events error (non-blocking):', e.message);
      }

      // Hotline events
      try {
        const hlDefaults = await pool.query(
          `SELECT d.agent_username, a.nom, a.email, d.jour_semaine, d.semaine_type, d.periode
           FROM hub_calendrier.agents_hotline_defaults d
           JOIN hub_calendrier.agents_dsi a ON a.username = d.agent_username`
        );

        const allHlUsernames = [...new Set(hlDefaults.rows.map(r => r.agent_username))];
        // Also include any override-only agents (no defaults but have overrides)
        const hlOverrides = await pool.query(
          `SELECT o.agent_username, a.nom, a.email, o.date::text as date, o.active, o.periode FROM hub_calendrier.hotline_overrides o
           LEFT JOIN hub_calendrier.agents_dsi a ON a.username = o.agent_username
           WHERE o.date >= $1 AND o.date <= $2`,
          [debut, fin]
        );
        for (const ov of hlOverrides.rows) {
          if (!allHlUsernames.includes(ov.agent_username)) allHlUsernames.push(ov.agent_username);
        }

        const overrideMap = {};
        for (const ov of hlOverrides.rows) {
          if (!overrideMap[ov.agent_username]) overrideMap[ov.agent_username] = {};
          if (!overrideMap[ov.agent_username][ov.date]) overrideMap[ov.agent_username][ov.date] = {};
          overrideMap[ov.agent_username][ov.date][ov.periode || ''] = ov;
        }

        const hlDates = getDatesInRange(debut, fin);
        for (const hlDate of hlDates) {
          const [y, m, d] = hlDate.split('-').map(Number);
          const dateObj = new Date(y, m - 1, d);
          const dayOfWeek = dateObj.getDay();
          if (dayOfWeek === 0 || dayOfWeek === 6) continue;
          const weekNum = getWeekNumber(dateObj);
          const isEven = weekNum % 2 === 0;

          // Generate events from default rules (checking overrides for disable)
          for (const row of hlDefaults.rows) {
            if (row.jour_semaine !== dayOfWeek) continue;
            if (row.semaine_type !== 'les2' && (row.semaine_type === 'paire') !== isEven) continue;

            const dayOv = overrideMap[row.agent_username]?.[hlDate];
            const defaultPeriode = row.periode === 'journee' ? '' : row.periode;
            const perOv = dayOv?.[defaultPeriode];

            // Skip if this default is explicitly disabled (suppressed)
            if (perOv !== undefined && !perOv.active) continue;

            const key = `${row.agent_username}|${hlDate}|hotline|${row.periode === 'journee' ? '' : row.periode}`;
            if (!manualKeys.has(key)) {
              events.push({
                id: nextGenId(),
                date: hlDate,
                categorie: 'hotline',
                periode: row.periode === 'journee' ? '' : row.periode,
                titre: 'HL',
                description: 'Hotline',
                agent_username: row.agent_username,
                agent_nom: row.nom,
                agent_email: row.email || '',
                couleur: '#22c55e',
                created_by: 'auto-hotline',
                created_at: null,
                generated: true
              });
            }
          }

          // Override-only hotline (active=true on a date where no default rule applies)
          for (const ovRow of hlOverrides.rows) {
            if (ovRow.date !== hlDate || !ovRow.active) continue;
            const ovPeriode = ovRow.periode || '';
            // Check if this override already matched a default (event already generated above)
            let matchedDefault = false;
            for (const row of hlDefaults.rows) {
              if (row.agent_username !== ovRow.agent_username) continue;
              if (row.jour_semaine !== dayOfWeek) continue;
              if (row.semaine_type !== 'les2' && (row.semaine_type === 'paire') !== isEven) continue;
              if (ovPeriode !== '' && row.periode !== 'journee' && row.periode !== ovPeriode) continue;
              const dayOv = overrideMap[row.agent_username]?.[hlDate];
              if (dayOv?.[''] !== undefined && !dayOv[''].active) continue;
              const perOv = dayOv?.[row.periode === 'journee' ? '' : row.periode];
              if (perOv !== undefined && !perOv.active) continue;
              matchedDefault = true;
              break;
            }
            if (matchedDefault) continue;

            const key = `${ovRow.agent_username}|${hlDate}|hotline|${ovPeriode}`;
            if (!manualKeys.has(key)) {
              events.push({
                id: nextGenId(),
                date: hlDate,
                categorie: 'hotline',
                periode: ovPeriode,
                titre: 'HL',
                description: 'Hotline',
                agent_username: ovRow.agent_username,
                agent_nom: ovRow.nom,
                agent_email: ovRow.email || '',
                couleur: '#22c55e',
                created_by: 'auto-hotline',
                created_at: null,
                generated: true
              });
            }
          }
        }
      } catch (e) {
        console.error('[Calendrier DSI] hotline events error:', e.message);
      }

      events.sort((a, b) => a.date.localeCompare(b.date) || a.categorie.localeCompare(b.categorie));

      return events;
}

const STATUS_PRIORITY = { absence: 3, deplacement: 2, teletravail: 1 };
const STATUS_LABELS = { absent: 'Absent', deplacement: 'En déplacement', teletravail: 'En télétravail', present: 'Présent' };
const SOON_ABSENT_MIN_DAYS = 3;

function nextBusinessDayStr(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return formatDateStr(d);
}

async function getAgentsStatus(req, res) {
  try {
    const today = req.query.date || formatDateStr(new Date());
    const rangeEnd = formatDateStr(new Date(new Date(today + 'T00:00:00').getTime() + 90 * 86400000));

    const [agentsRes, events] = await Promise.all([
      pool.query(`SELECT username, TRIM(nom) as nom, email FROM hub_calendrier.agents_dsi`),
      buildRangeEvents(today, rangeEnd)
    ]);

    const byAgent = {};
    for (const e of events) {
      if (!e.agent_username) continue;
      if (!byAgent[e.agent_username]) byAgent[e.agent_username] = [];
      byAgent[e.agent_username].push(e);
    }

    const results = agentsRes.rows.map(agent => {
      const agentEvents = byAgent[agent.username] || [];
      const todayEvents = agentEvents.filter(e => e.date === today && !e.horaire);

      let chosenCat = null;
      for (const e of todayEvents) {
        if (STATUS_PRIORITY[e.categorie] && (!chosenCat || STATUS_PRIORITY[e.categorie] > STATUS_PRIORITY[chosenCat])) {
          chosenCat = e.categorie;
        }
      }
      const status = chosenCat === 'absence' ? 'absent' : chosenCat === 'deplacement' ? 'deplacement' : chosenCat === 'teletravail' ? 'teletravail' : 'present';

      let absentUntil = null;
      if (status === 'absent') {
        const absenceDates = new Set(agentEvents.filter(e => e.categorie === 'absence' && !e.horaire).map(e => e.date));
        let cursor = new Date(today + 'T00:00:00');
        let last = today;
        for (let i = 0; i < 90; i++) {
          const next = new Date(cursor);
          next.setDate(next.getDate() + 1);
          const nextStr = formatDateStr(next);
          if (absenceDates.has(nextStr)) {
            last = nextStr;
            cursor = next;
          } else {
            break;
          }
        }
        absentUntil = last;
      }

      let soonAbsent = false;
      let soonAbsentFrom = null;
      let soonAbsentUntil = null;
      if (status !== 'absent') {
        const absenceDates = new Set(agentEvents.filter(e => e.categorie === 'absence' && !e.horaire).map(e => e.date));
        const startCandidate = nextBusinessDayStr(today);
        if (absenceDates.has(startCandidate)) {
          let cursor = new Date(startCandidate + 'T00:00:00');
          let last = startCandidate;
          let count = 1;
          for (let i = 0; i < 90; i++) {
            const next = new Date(cursor);
            next.setDate(next.getDate() + 1);
            const nextStr = formatDateStr(next);
            if (absenceDates.has(nextStr)) {
              last = nextStr;
              cursor = next;
              count++;
            } else {
              break;
            }
          }
          if (count >= SOON_ABSENT_MIN_DAYS) {
            soonAbsent = true;
            soonAbsentFrom = startCandidate;
            soonAbsentUntil = last;
          }
        }
      }

      return {
        username: agent.username,
        nom: agent.nom,
        email: agent.email || '',
        status,
        label: STATUS_LABELS[status],
        absent_until: absentUntil,
        soon_absent: soonAbsent,
        soon_absent_from: soonAbsentFrom,
        soon_absent_until: soonAbsentUntil
      };
    });

    res.json(results);
  } catch (error) {
    console.error('[Calendrier DSI] getAgentsStatus error:', error);
    res.status(500).json({ message: 'Erreur lors de la récupération du statut des agents', error: error.message });
  }
}

module.exports = {
  setSendMail: (fn) => { sendMailFn = fn; },
  getEventsForDate,
  getCumulTeletravail,

  getEvenements: async (req, res) => {
    try {
      const { debut, fin } = req.query;
      if (!debut || !fin) {
        return res.status(400).json({ message: 'Paramètres debut et fin requis' });
      }
      const events = await buildRangeEvents(debut, fin);
      res.json(events);
    } catch (error) {
      console.error('[Calendrier DSI] getEvenements error:', error);
      res.status(500).json({ message: 'Erreur lors de la récupération', error: error.message });
    }
  },

  getAgentsStatus,

  createEvenement: async (req, res) => {
    try {
      const { date, categorie, periode, titre, description, agent_username, agent_nom, agent_email, couleur } = req.body;
      if (!date || !categorie || !titre) {
        return res.status(400).json({ message: 'Champs requis : date, categorie, titre' });
      }
      const validCategories = ['absence', 'teletravail', 'deplacement', 'deploiement', 'hotline', 'maintenance', 'reunion', 'absence_justifier', 'conge_previsionnel', 'asa'];
      if (!validCategories.includes(categorie)) {
        return res.status(400).json({ message: 'Catégorie invalide' });
      }
      const result = await pool.query(
        `INSERT INTO hub_calendrier.evenements (date, categorie, periode, titre, description, agent_username, agent_nom, agent_email, couleur, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, date::text as date, categorie, periode, titre, description, agent_username, agent_nom, agent_email, couleur, created_by, created_at`,
        [date, categorie, periode || '', titre, description || '', agent_username || null, agent_nom || null, agent_email || null, couleur || '', req.user.username]
      );
      res.json(result.rows[0]);
    } catch (error) {
      console.error('[Calendrier DSI] createEvenement error:', error);
      res.status(500).json({ message: "Erreur lors de la création", error: error.message });
    }
  },

  updateEvenement: async (req, res) => {
    try {
      const { id } = req.params;
      const { date, categorie, periode, titre, description, agent_username, agent_nom, agent_email, couleur, updateSeries } = req.body;
      if (updateSeries) {
        // Ancien comportement supprimé : il modifiait TOUS les événements de l'agent portant le
        // même titre (ex. tous ses « Télétravail »). On ne met à jour que l'événement ciblé.
        const result = await pool.query(
          `UPDATE hub_calendrier.evenements SET categorie = $1, periode = $2, titre = $3, description = $4, agent_username = $5, agent_nom = $6, agent_email = $7, couleur = $8 WHERE id = $9`,
          [categorie, periode || '', titre, description || '', agent_username || null, agent_nom || null, agent_email || null, couleur || '', id]
        );
        if (result.rowCount === 0) return res.status(404).json({ message: 'Événement non trouvé' });
      } else {
        const result = await pool.query(
          `UPDATE hub_calendrier.evenements SET date = $1, categorie = $2, periode = $3, titre = $4, description = $5, agent_username = $6, agent_nom = $7, agent_email = $8, couleur = $9 WHERE id = $10 RETURNING id, date::text as date, categorie, periode, titre, description, agent_username, agent_nom, agent_email, couleur, created_by, created_at`,
          [date, categorie, periode || '', titre, description || '', agent_username || null, agent_nom || null, agent_email || null, couleur || '', id]
        );
        if (result.rowCount === 0) return res.status(404).json({ message: 'Événement non trouvé' });
      }
      res.json({ message: 'Mis à jour' });
    } catch (error) {
      console.error('[Calendrier DSI] updateEvenement error:', error);
      res.status(500).json({ message: 'Erreur lors de la mise à jour', error: error.message });
    }
  },

  deleteEvenement: async (req, res) => {
    try {
      const { id } = req.params;
      const { deleteSeries } = req.query;
      let wantSeries = deleteSeries === 'true';
      if (wantSeries) {
        // Le télétravail n'a jamais de série : toujours un jour / demi-journée unitaire
        const cat = await pool.query('SELECT categorie FROM hub_calendrier.evenements WHERE id = $1', [id]);
        if (cat.rows[0]?.categorie === 'teletravail') wantSeries = false;
      }
      if (wantSeries) {
        const evt = await pool.query('SELECT agent_username, titre, categorie, periode, date, agent_email FROM hub_calendrier.evenements WHERE id = $1', [id]);
        if (evt.rowCount === 0) return res.status(404).json({ message: 'Événement non trouvé' });
        const { agent_username, titre, categorie, periode, date, agent_email } = evt.rows[0];

        // Find all events of this type (same agent, title, category) - NO periode filter
        const allEventsQuery = agent_username
          ? 'SELECT id, date, periode FROM hub_calendrier.evenements WHERE agent_username = $1 AND titre = $2 AND categorie = $3 ORDER BY date, periode'
          : 'SELECT id, date, periode FROM hub_calendrier.evenements WHERE agent_email = $1 AND titre = $2 AND categorie = $3 ORDER BY date, periode';
        const allEventsParams = agent_username ? [agent_username, titre, categorie] : [agent_email, titre, categorie];
        const allEvents = await pool.query(allEventsQuery, allEventsParams);

        // Period order: empty string ('') = full day, 'matin' = morning, 'apres-midi' = afternoon
        const periodOrder = { 'matin': 1, '': 2, 'apres-midi': 3 };

        // Find the series: continuous chain of events (matin -> apres-midi -> next day matin -> etc)
        let seriesIds = new Set();
        const targetDateStr = new Date(date).toISOString().split('T')[0];

        // Find the target event in the list
        let targetIdx = -1;
        for (let i = 0; i < allEvents.rows.length; i++) {
          const eventDateStr = new Date(allEvents.rows[i].date).toISOString().split('T')[0];
          if (eventDateStr === targetDateStr && (allEvents.rows[i].periode || '') === (periode || '')) {
            targetIdx = i;
            break;
          }
        }

        if (targetIdx >= 0) {
          // Go backwards to find series start
          let j = targetIdx;
          while (j > 0) {
            const currDateStr = new Date(allEvents.rows[j].date).toISOString().split('T')[0];
            const prevDateStr = new Date(allEvents.rows[j-1].date).toISOString().split('T')[0];
            const currPeriod = allEvents.rows[j].periode || '';
            const prevPeriod = allEvents.rows[j-1].periode || '';

            const currDate = new Date(currDateStr);
            const prevDate = new Date(prevDateStr);
            const daysDiff = Math.floor((currDate - prevDate) / (1000 * 60 * 60 * 24));

            // Check if this is a valid continuation backwards
            // Valid backwards: same day + period before current, OR previous day last period + current day first period
            let isValidContinuation = false;
            if (daysDiff === 0) {
              // Same day: periode must be after in reverse order (apres-midi before matin, etc)
              isValidContinuation = (periodOrder[prevPeriod] > periodOrder[currPeriod]);
            } else if (daysDiff === 1) {
              // Previous day: should end with latest period, current day starts with earliest
              isValidContinuation = (periodOrder[prevPeriod] === 3 && periodOrder[currPeriod] === 1) ||
                                   (periodOrder[prevPeriod] === 2); // full day connects to next day
            }
            if (!isValidContinuation) break;
            j--;
          }

          // Go forwards to find series end
          let seriesStart = j;
          j = targetIdx;
          while (j < allEvents.rows.length - 1) {
            const currDateStr = new Date(allEvents.rows[j].date).toISOString().split('T')[0];
            const nextDateStr = new Date(allEvents.rows[j+1].date).toISOString().split('T')[0];
            const currPeriod = allEvents.rows[j].periode || '';
            const nextPeriod = allEvents.rows[j+1].periode || '';

            const currDate = new Date(currDateStr);
            const nextDate = new Date(nextDateStr);
            const daysDiff = Math.floor((nextDate - currDate) / (1000 * 60 * 60 * 24));

            // Check if this is a valid continuation forwards
            let isValidContinuation = false;
            if (daysDiff === 0) {
              // Same day: current period must be before next (matin before apres-midi, etc)
              isValidContinuation = (periodOrder[currPeriod] < periodOrder[nextPeriod]);
            } else if (daysDiff === 1) {
              // Next day: current should be latest period, next starts with earliest
              isValidContinuation = (periodOrder[currPeriod] === 3 && periodOrder[nextPeriod] === 1) ||
                                   (periodOrder[currPeriod] === 2); // full day
            }
            if (!isValidContinuation) break;
            j++;
          }

          // Collect all IDs in the series
          for (let k = seriesStart; k <= j; k++) {
            seriesIds.add(allEvents.rows[k].id);
          }
        }

        // Delete only events in this series
        let result;
        if (seriesIds.size > 0) {
          const idList = Array.from(seriesIds);
          const placeholders = idList.map((_, i) => `$${i + 1}`).join(',');
          result = await pool.query(
            `DELETE FROM hub_calendrier.evenements WHERE id IN (${placeholders})`,
            idList
          );
        } else {
          result = await pool.query('DELETE FROM hub_calendrier.evenements WHERE id = $1', [id]);
        }
        res.json({ message: `Série supprimée (${result.rowCount} événements)` });
      } else {
        const result = await pool.query('DELETE FROM hub_calendrier.evenements WHERE id = $1', [id]);
        if (result.rowCount === 0) return res.status(404).json({ message: 'Événement non trouvé' });
        res.json({ message: 'Événement supprimé' });
      }
    } catch (error) {
      console.error('[Calendrier DSI] deleteEvenement error:', error);
      res.status(500).json({ message: 'Erreur lors de la suppression', error: error.message });
    }
  },

  listHotlineAgents: async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT DISTINCT agent_username FROM hub_calendrier.agents_hotline_defaults`
      );
      res.json(result.rows.map(r => r.agent_username));
    } catch (error) {
      console.error('[Calendrier DSI] listHotlineAgents error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  getHotlineCount: async (req, res) => {
    try {
      const { date, periode } = req.params;
      const periodeVal = periode === 'full' ? '' : periode;

      // Get hotlines for this date/period using same logic as getHotlineEventsForDate
      const [year, month, day] = date.split('-').map(Number);
      const dateObj = new Date(year, month - 1, day);
      const dayOfWeek = dateObj.getDay();
      if (dayOfWeek === 0 || dayOfWeek === 6) return res.json({ total: 0, available: 0 });

      const weekNum = getWeekNumber(dateObj);
      const isEven = weekNum % 2 === 0;

      // Get hotline defaults and overrides
      const defaults = await pool.query(
        `SELECT d.agent_username, a.nom, d.periode
         FROM hub_calendrier.agents_hotline_defaults d
         JOIN hub_calendrier.agents_dsi a ON a.username = d.agent_username
         WHERE d.jour_semaine = $1 AND (d.semaine_type = 'les2' OR (d.semaine_type = 'paire' AND $2) OR (d.semaine_type = 'impaire' AND NOT $2))`,
        [dayOfWeek, isEven]
      );

      const allOverrides = await pool.query(
        `SELECT o.agent_username, a.nom, o.active, o.periode FROM hub_calendrier.hotline_overrides o
         LEFT JOIN hub_calendrier.agents_dsi a ON a.username = o.agent_username
         WHERE o.date = $1`,
        [date]
      );

      const overrideMap = {};
      for (const ov of allOverrides.rows) {
        const key = `${ov.agent_username}|${ov.periode || ''}`;
        overrideMap[key] = ov;
      }

      // Collect hotlines for this period (using Set to avoid duplicates)
      const hotlineAgentsSet = new Set();
      for (const row of defaults.rows) {
        const defaultPeriode = row.periode === 'journee' ? '' : row.periode;
        // A 'journee' (empty string) hotline applies to both 'matin' and 'apres-midi'
        if (defaultPeriode !== '' && defaultPeriode !== periodeVal) continue;

        // Check if override disables this
        const key = `${row.agent_username}|${defaultPeriode}`;
        const ov = overrideMap[key];
        if (ov !== undefined && !ov.active) continue; // Skipped by override
        hotlineAgentsSet.add(row.agent_username);
      }

      // Add override-only hotlines
      for (const ov of allOverrides.rows) {
        if (!ov.active) continue;
        const ovPeriode = ov.periode || '';
        // A 'journee' (empty string) override applies to both 'matin' and 'apres-midi'
        if (ovPeriode !== '' && ovPeriode !== periodeVal) continue;

        let matchedDefault = false;
        for (const row of defaults.rows) {
          const defaultPeriode = row.periode === 'journee' ? '' : row.periode;
          if (row.agent_username === ov.agent_username && defaultPeriode === ovPeriode) {
            matchedDefault = true;
            break;
          }
        }
        if (!matchedDefault) hotlineAgentsSet.add(ov.agent_username);
      }

      // Get absences from evenements (manual + auto-rh marked)
      const absences = await pool.query(
        `SELECT DISTINCT agent_username FROM hub_calendrier.evenements
         WHERE date = $1
         AND (categorie IN ('absence', 'absence_justifier', 'teletravail', 'conge_previsionnel', 'asa')
              OR created_by IN ('auto-rh', 'auto-rh-pending'))
         AND (periode = $2 OR periode = '')`,
        [date, periodeVal]
      );

      const absentSet = new Set(absences.rows.map(r => r.agent_username));

      // ALSO get absences from demabs (oracle.rh_tps_demabs)
      // Note: Dates in rh_tps_demabs are stored as JS Date toString, need parsing
      try {
        const demabsAbsences = await pool.query(`
          SELECT a.username, d."TPS_DMDA_DT_DEBUT", d."TPS_DMDA_DT_FIN",
                 d."TPS_DMDA_TYPJOUR_DEB", d."TPS_DMDA_TYPJOUR_FIN",
                 d."TPS_DMDA_HR_DEBUT", d."TPS_DMDA_HR_FIN"
          FROM hub_calendrier.agents_dsi a
          JOIN oracle.rh_tps_demabs d ON TRIM(a.matricule) = TRIM(d."RH_AGENT_MATRICULE")
          WHERE a.matricule IS NOT NULL AND a.matricule != ''
            AND d."TPS_DMDA_DT_DEBUT" IS NOT NULL
            AND (d."TPS_DMDA_SUPPR" IS NULL OR TRIM(d."TPS_DMDA_SUPPR") = '0')
        `);

        // Parse dates and check if they cover the requested date/period
        const parseJsDate = (d) => {
          if (!d) return null;
          if (d instanceof Date) {
            return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
          }
          if (typeof d === 'string') {
            const m = d.match(/(\w{3}) (\w{3}) (\d{1,2}) (\d{4})/);
            if (m && JS_MONTHS[m[2]]) { return `${m[4]}-${JS_MONTHS[m[2]]}-${String(m[3]).padStart(2,'0')}`; }
            return d.split('T')[0];
          }
          return null;
        };

        for (const row of demabsAbsences.rows) {
          const startDate = parseJsDate(row.TPS_DMDA_DT_DEBUT);
          const endDate = parseJsDate(row.TPS_DMDA_DT_FIN) || startDate;
          if (!startDate) continue;
          if (endDate < date || startDate > date) continue; // Not in date range
          if (plageHoraire(startDate, endDate, row)) continue; // quelques heures : reste disponible pour la hotline

          // Check periode: if it covers the requested period, add to absent set
          const jour = periodesDuJour(date, startDate, endDate, row.TPS_DMDA_TYPJOUR_DEB, row.TPS_DMDA_TYPJOUR_FIN, row.TPS_DMDA_HR_DEBUT, row.TPS_DMDA_HR_FIN);
          const covers = jour.length === 2 ? '' : jour[0];

          // Add if full day (periode '') or specific period matches
          if (covers === '' || covers === periodeVal) {
            absentSet.add(row.username);
          }
        }
      } catch (demabsErr) {
        console.warn('[Calendrier DSI] demabs query warning:', demabsErr.message);
      }

      const hotlineAgents = Array.from(hotlineAgentsSet);
      const available = hotlineAgents.filter(a => !absentSet.has(a));

      console.log(`[Calendrier DSI] getHotlineCount ${date} ${periodeVal}: hotlines=${JSON.stringify(Array.from(hotlineAgentsSet))}, absents=${JSON.stringify(Array.from(absentSet))}, available=${available.length}`);

      res.json({
        total: hotlineAgents.length,
        available: available.length,
        absent: hotlineAgents.length - available.length
      });
    } catch (error) {
      console.error('[Calendrier DSI] getHotlineCount error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  getHotlineDefaults: async (req, res) => {
    try {
      const { agent_username } = req.params;
      const result = await pool.query(
        `SELECT id, jour_semaine, semaine_type, periode FROM hub_calendrier.agents_hotline_defaults WHERE agent_username = $1 ORDER BY jour_semaine, periode`,
        [agent_username]
      );
      res.json(result.rows);
    } catch (error) {
      console.error('[Calendrier DSI] getHotlineDefaults error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  saveHotlineDefaults: async (req, res) => {
    try {
      const { agent_username } = req.params;
      const { rules } = req.body;
      await pool.query('DELETE FROM hub_calendrier.agents_hotline_defaults WHERE agent_username = $1', [agent_username]);
      for (const r of rules) {
        await pool.query(
          `INSERT INTO hub_calendrier.agents_hotline_defaults (agent_username, jour_semaine, semaine_type, periode) VALUES ($1, $2, $3, $4)`,
          [agent_username, r.jour_semaine, r.semaine_type || 'les2', r.periode || 'journee']
        );
      }
      res.json({ message: 'Règles hotline enregistrées' });
    } catch (error) {
      console.error('[Calendrier DSI] saveHotlineDefaults error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  toggleHotlineOverride: async (req, res) => {
    try {
      const { agent_username, date, active, periode } = req.body;
      const activeBool = active !== false;
      const periodeVal = periode || '';
      const existing = await pool.query(
        `SELECT id FROM hub_calendrier.hotline_overrides WHERE agent_username = $1 AND date = $2 AND periode = $3`,
        [agent_username, date, periodeVal]
      );
      if (existing.rowCount > 0) {
        await pool.query(
          `UPDATE hub_calendrier.hotline_overrides SET active = $1 WHERE id = $2`,
          [activeBool, existing.rows[0].id]
        );
        res.json({ message: 'Override mis à jour', active: activeBool, periode: periodeVal });
      } else {
        await pool.query(
          `INSERT INTO hub_calendrier.hotline_overrides (agent_username, date, active, periode) VALUES ($1, $2, $3, $4)`,
          [agent_username, date, activeBool, periodeVal]
        );
        res.json({ message: 'Override ajouté', active: activeBool, periode: periodeVal });
      }
    } catch (error) {
      console.error('[Calendrier DSI] toggleHotlineOverride error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  getHotlineOverrides: async (req, res) => {
    try {
      const { agent_username } = req.params;
      const result = await pool.query(
        `SELECT id, date::text as date, active, periode FROM hub_calendrier.hotline_overrides WHERE agent_username = $1 ORDER BY date, periode`,
        [agent_username]
      );
      res.json(result.rows);
    } catch (error) {
      console.error('[Calendrier DSI] getHotlineOverrides error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  getVacances: async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT id, date_debut::text as date_debut, date_fin::text as date_fin, label, type, created_by, created_at FROM hub_calendrier.vacances ORDER BY date_debut`
      );
      res.json(result.rows);
    } catch (error) {
      console.error('[Calendrier DSI] getVacances error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  addVacance: async (req, res) => {
    try {
      const { date_debut, date_fin, label, type } = req.body;
      if (!date_debut || !label) return res.status(400).json({ message: 'Date début et label requis' });
      const result = await pool.query(
        `INSERT INTO hub_calendrier.vacances (date_debut, date_fin, label, type) VALUES ($1, $2, $3, $4) RETURNING id, date_debut::text as date_debut, date_fin::text as date_fin, label, type`,
        [date_debut, date_fin || date_debut, label, type || 'ferie']
      );
      res.json(result.rows[0]);
    } catch (error) {
      console.error('[Calendrier DSI] addVacance error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  deleteVacance: async (req, res) => {
    try {
      const { id } = req.params;
      await pool.query(`DELETE FROM hub_calendrier.vacances WHERE id = $1`, [id]);
      res.json({ message: 'Supprimé' });
    } catch (error) {
      console.error('[Calendrier DSI] deleteVacance error:', error);
      res.status(500).json({ message: 'Erreur', error: error.message });
    }
  },

  sendDailyCalendar: async (req, res) => {
    try {
      const { recipients, date } = req.body;
      if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
        return res.status(400).json({ message: 'Au moins un destinataire requis' });
      }
      if (!date) {
        return res.status(400).json({ message: 'Une date est requise' });
      }

      const events = await getEventsForDate(date);
      const ttEvents = events.filter(e => e.categorie === 'teletravail');
      console.log(`[sendDailyCalendar] Date: ${date}, Total TT events: ${ttEvents.length}`);
      ttEvents.forEach(e => console.log(`  - ${e.agent_username}: ${e.agent_nom}`));
      const formattedDate = new Date(date).toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

      // Get hotlines for this date
      const [year, month, day] = date.split('-').map(Number);
      const dateObj = new Date(year, month - 1, day);
      const dayOfWeek = dateObj.getDay();
      const weekNum = getWeekNumber(dateObj);
      const isEven = weekNum % 2 === 0;

      const hotlineDefaults = await pool.query(
        `SELECT d.agent_username, a.nom, d.periode FROM hub_calendrier.agents_hotline_defaults d
         JOIN hub_calendrier.agents_dsi a ON a.username = d.agent_username
         WHERE d.jour_semaine = $1 AND (d.semaine_type = 'les2' OR (d.semaine_type = 'paire' AND $2) OR (d.semaine_type = 'impaire' AND NOT $2))
         ORDER BY a.nom`,
        [dayOfWeek, isEven]
      );

      const hotlineOverrides = await pool.query(
        `SELECT agent_username, active, periode FROM hub_calendrier.hotline_overrides
         WHERE date = $1 AND active = false
         ORDER BY agent_username`,
        [date]
      );

      const overrideMap = {};
      for (const ov of hotlineOverrides.rows) {
        const key = `${ov.agent_username}|${ov.periode || ''}`;
        overrideMap[key] = ov;
      }

      const hotlineEvents = [];
      for (const h of hotlineDefaults.rows) {
        const periode = h.periode === 'journee' ? '' : h.periode;
        const key = `${h.agent_username}|${periode}`;
        if (!overrideMap[key]) {
          hotlineEvents.push({
            agent_nom: h.nom,
            periode: periode,
            agent_username: h.agent_username
          });
        }
      }

      // Group events by category, splitting absence into manual and RH
      const byCategory = {};
      const rhAbsences = [];
      const manualAbsences = [];
      const CATEGORY_LABELS = {
        absence: 'Absents',
        teletravail: 'Télétravailleurs',
        deploiement: 'Déploiements',
        maintenance: 'Maintenances',
        reunion: 'Réunions importantes'
      };
      const CATEGORY_COLORS = {
        absence: '#E30613',
        teletravail: '#003366',
        deploiement: '#4CAF50',
        maintenance: '#FF9800',
        reunion: '#9C27B0'
      };

      for (const evt of events) {
        if (evt.categorie === 'absence' && (evt.source === 'demabs' || evt.source === 'sedit-absence' || evt.created_by === 'auto-rh' || evt.created_by === 'auto-rh-pending')) {
          rhAbsences.push(evt);
        } else if (evt.categorie === 'absence') {
          manualAbsences.push(evt);
        } else {
          if (!byCategory[evt.categorie]) byCategory[evt.categorie] = [];
          byCategory[evt.categorie].push(evt);
        }
      }

      let html = `
        <html>
          <head>
            <meta charset="UTF-8">
            <style>
              body { font-family: Arial, sans-serif; color: #333; margin: 0; padding: 20px; background: #f8fafc; }
              .container { max-width: 800px; margin: 0 auto; background: white; padding: 30px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
              h1 { color: #0f172a; border-bottom: 3px solid #0f172a; padding-bottom: 15px; margin-bottom: 30px; text-align: center; }
              .category-section { margin-bottom: 30px; }
              .category-header { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-radius: 8px; margin-bottom: 15px; font-weight: 700; color: white; }
              .category-item { padding: 12px 16px; background: #f8fafc; border-left: 4px solid #ccc; border-radius: 4px; margin-bottom: 10px; }
              .item-name { font-weight: 600; color: #0f172a; font-size: 0.95rem; }
              .item-period { color: #64748b; font-size: 0.85rem; margin-top: 4px; }
              .item-desc { color: #475569; font-size: 0.85rem; margin-top: 4px; font-style: italic; }
              .empty-day { text-align: center; color: #94a3b8; font-style: italic; padding: 40px 20px; }
            </style>
          </head>
          <body>
            <div class="container">
              <h1>📅 Calendrier du ${formattedDate}</h1>
      `;

      // Hotline section
      if (hotlineEvents.length > 0) {
        html += '<div class="category-section"><div class="category-header" style="background-color: #22c55e">☎️ Agents Hotline (' + hotlineEvents.length + ')</div>';
        for (const h of hotlineEvents) {
          const periodLabel = h.periode ? ` - ${h.periode === 'matin' ? 'Matin' : 'Après-midi'}` : ' - Journée entière';
          html += '<div class="category-item"><div class="item-name">Hotline' + periodLabel + '</div><div class="item-period">👤 ' + h.agent_nom + '</div></div>';
        }
        html += '</div>';
      }

      if (events.length === 0) {
        html += '<div class="empty-day">✅ Aucun événement prévu pour cette journée</div>';
      } else {
        // Manual absences section
        if (manualAbsences.length > 0) {
          html += `
            <div class="category-section">
              <div class="category-header" style="background-color: ${CATEGORY_COLORS.absence}">
                ❌ Absences saisies (${manualAbsences.length})
              </div>
          `;
          for (const evt of manualAbsences) {
            const periodLabel = evt.periode ? ` - ${evt.periode === 'matin' ? 'Matin' : 'Après-midi'}` : ' - Journée entière';
            html += `
              <div class="category-item">
                <div class="item-name">${evt.titre}${periodLabel}</div>
                ${evt.agent_nom ? `<div class="item-period">👤 ${evt.agent_nom}</div>` : ''}
                ${evt.description ? `<div class="item-desc">${evt.description}</div>` : ''}
              </div>
            `;
          }
          html += '</div>';
        }

        // RH absences section
        if (rhAbsences.length > 0) {
          // Final dedup by visible content (titre + periode)
          const rhKeys = new Set();
          const uniqueRh = rhAbsences.filter(e => {
            const k = `${e.titre || ''}|${e.periode || ''}`;
            if (rhKeys.has(k)) return false;
            rhKeys.add(k);
            return true;
          });
          const validated = uniqueRh.filter(e => !e.pending);
          const pending = uniqueRh.filter(e => e.pending);
          html += `
            <div class="category-section">
              <div class="category-header" style="background-color: ${CATEGORY_COLORS.absence}">
                🏥 Absences RH${validated.length > 0 ? ` (${validated.length} validée${validated.length > 1 ? 's' : ''})` : ''}${pending.length > 0 ? ` (${pending.length} en attente)` : ''}
              </div>
          `;
            for (const evt of uniqueRh) {
              const periodLabel = evt.periode ? ` - ${evt.periode === 'matin' ? 'Matin' : 'Après-midi'}` : ' - Journée entière';
              const badge = evt.pending ? '<span style="background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:4px;font-size:0.75rem;margin-left:8px">⏳ En attente</span>' : '<span style="background:#dcfce7;color:#166534;padding:2px 8px;border-radius:4px;font-size:0.75rem;margin-left:8px">✅ Validé</span>';
              html += `
                <div class="category-item" style="${evt.pending ? 'border-left-color: #f59e0b; background: #fffbeb;' : ''}">
                  <div class="item-name">${evt.titre}${periodLabel}${badge}</div>
                  ${evt.agent_nom ? `<div class="item-period">👤 ${evt.agent_nom}</div>` : ''}
                </div>
              `;
            }
          html += '</div>';
        }

        const categoryOrder = ['teletravail', 'deploiement', 'maintenance', 'reunion'];
        for (const cat of categoryOrder) {
          if (byCategory[cat]) {
            const catEvents = byCategory[cat];
            const bgColor = CATEGORY_COLORS[cat];
            html += `
              <div class="category-section">
                <div class="category-header" style="background-color: ${bgColor}">
                  ${cat === 'teletravail' ? '💻' : cat === 'deploiement' ? '🔧' : cat === 'maintenance' ? '⚙️' : '📢'}
                  ${CATEGORY_LABELS[cat]} (${catEvents.length})
                </div>
            `;
            for (const evt of catEvents) {
              const periodLabel = evt.periode ? ` - ${evt.periode === 'matin' ? 'Matin' : 'Après-midi'}` : ' - Journée entière';
              html += `
                <div class="category-item">
                  <div class="item-name">${evt.titre}${periodLabel}</div>
                  ${evt.agent_nom ? `<div class="item-period">👤 ${evt.agent_nom}</div>` : ''}
                  ${evt.description ? `<div class="item-desc">${evt.description}</div>` : ''}
                </div>
              `;
            }
            html += '</div>';
          }
        }
      }

      html += `
            </div>
          </body>
        </html>
      `;

      // Send to each recipient
      if (!sendMailFn) {
        return res.status(500).json({ message: 'Service email non configuré' });
      }

      let sent = 0;
      let failed = 0;
      for (const recipient of recipients) {
        try {
          await sendMailFn(recipient, `Calendrier DSI - ${formattedDate}`, html);
          sent++;
        } catch (err) {
          console.error(`[Calendrier DSI] Erreur envoi à ${recipient}:`, err);
          failed++;
        }
      }

      res.json({ message: `Calendrier envoyé à ${sent} destinataire(s)${failed > 0 ? `, ${failed} échec(s)` : ''}` });
    } catch (error) {
      console.error('[Calendrier DSI] sendDailyCalendar error:', error);
      res.status(500).json({ message: 'Erreur lors de l\'envoi', error: error.message });
    }
  }
};
