/**
 * Récapitulatifs quotidiens des tickets, envoyés par mail une fois par jour
 * (/tickets/admin → Déclencheurs → Récapitulatifs quotidiens).
 *
 *  - opened_today     : tickets créés aujourd'hui ;
 *  - still_open_today : tickets créés aujourd'hui et toujours non résolus à
 *                       l'heure d'envoi (Nouveau, En cours, En attente : 1 à 4) ;
 *  - resolved_today   : tickets résolus aujourd'hui (date_solved), quelle que
 *                       soit leur date de création, en deux listes : résolus par
 *                       le support (SSD, règles du KPI « Résolus du jour ») et
 *                       résolus par les autres agents, avec l'auteur de chaque
 *                       résolution, la moyenne par agent SSD présent et la
 *                       moyenne de Franck et Mourad (agents écartés du KPI SSD).
 *
 * « Aujourd'hui » = date de Paris : les colonnes date_* de hub_tickets.tickets
 * sont des timestamps naïfs en heure de Paris (cf. ticket.repository.js).
 * Les tickets rejetés (statut 8, suppression logique) sont exclus.
 *
 * Paramètres par récap (table hub_tickets.daily_recaps) : activation, heure
 * d'envoi (HH:MM, heure de Paris) et destinataires [{ username, displayName, email }].
 * L'envoi est vérifié chaque minute ; last_sent_on garantit un seul envoi par
 * jour, même si le serveur redémarre ou tourne en plusieurs instances. Un
 * serveur arrêté à l'heure prévue rattrape l'envoi dans les 2 heures qui suivent.
 *
 * Plusieurs instances partagent la même base PostgreSQL (serveur Docker, postes
 * de développement) mais chacune a ses propres paramètres mail (SQLite) : une
 * instance où l'envoi global est désactivé peut réserver un récap sans pouvoir
 * l'envoyer. Si aucun mail n'est parti, la réservation est donc rendue, pour
 * qu'une autre instance (ou la minute suivante) reprenne l'envoi.
 */
const { pool } = require('../../../shared/database');
const { getAppBaseUrl } = require('../../../shared/app_url');

const RECAPS = {
    opened_today: {
        label: 'Récap ouverts du jour',
        description: 'Tickets créés dans la journée',
        where: `t.date_creation::date = $1::date`,
        order: 't.date_creation',
    },
    still_open_today: {
        label: 'Récap restés ouverts du jour',
        description: "Tickets créés dans la journée et toujours non résolus à l'heure d'envoi",
        where: `t.date_creation::date = $1::date AND t.status IN (1, 2, 3, 4)`,
        order: 't.date_creation',
    },
    resolved_today: {
        label: 'Récap résolus du jour',
        description: 'Tickets résolus dans la journée',
        where: `t.date_solved::date = $1::date`,
        order: 't.date_solved',
    },
};
const KEYS = Object.keys(RECAPS);
const CATCH_UP_MINUTES = 120;

const STATUS_LABELS = { 1: 'Nouveau', 2: 'En cours (attribué)', 3: 'En cours (planifié)', 4: 'En attente', 5: 'Résolu', 6: 'Clos' };
const typeLabel = (t) => (String(t) === '1' ? 'Incident' : String(t) === '2' ? 'Demande' : (t || ''));
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hhmm = (d) => (d ? String(d).slice(11, 16) : '');

/** Date et heure courantes à Paris : { date: 'YYYY-MM-DD', minutes }. */
function parisNow() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
const toMinutes = (t) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

let schemaReady = false;
async function ensureSchema() {
    if (schemaReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS hub_tickets.daily_recaps (
            key VARCHAR(50) PRIMARY KEY,
            is_active BOOLEAN NOT NULL DEFAULT FALSE,
            send_time VARCHAR(5) NOT NULL DEFAULT '18:00',
            recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
            last_sent_on DATE,
            last_sent_count INTEGER,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_by VARCHAR(255)
        )`);
    for (const key of KEYS) {
        await pool.query(`INSERT INTO hub_tickets.daily_recaps (key) VALUES ($1) ON CONFLICT (key) DO NOTHING`, [key]);
    }
    schemaReady = true;
}

async function list() {
    await ensureSchema();
    const { rows } = await pool.query(`SELECT key, is_active, send_time, recipients,
        to_char(last_sent_on, 'YYYY-MM-DD') AS last_sent_on, last_sent_count, updated_by
        FROM hub_tickets.daily_recaps`);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return KEYS.map((key) => ({ ...byKey.get(key), key, label: RECAPS[key].label, description: RECAPS[key].description }));
}

function cleanRecipients(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : [])
        .map((r) => ({
            username: String(r?.username || '').trim(),
            displayName: String(r?.displayName || r?.username || '').trim(),
            email: String(r?.email || '').trim(),
        }))
        .filter((r) => /^[^\s@]+@[^\s@]+$/.test(r.email))
        .filter((r) => { const k = r.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

async function update(key, { is_active, send_time, recipients }, username) {
    if (!RECAPS[key]) throw Object.assign(new Error('Récapitulatif inconnu'), { status: 404 });
    await ensureSchema();
    const sets = [];
    const params = [key, username || null];
    if (is_active !== undefined) { params.push(!!is_active); sets.push(`is_active = $${params.length}`); }
    if (send_time !== undefined) {
        const m = String(send_time).match(/^([01]\d|2[0-3]):([0-5]\d)$/);
        if (!m) throw Object.assign(new Error("Heure d'envoi invalide (HH:MM attendu)"), { status: 400 });
        params.push(send_time); sets.push(`send_time = $${params.length}`);
    }
    if (recipients !== undefined) { params.push(JSON.stringify(cleanRecipients(recipients))); sets.push(`recipients = $${params.length}::jsonb`); }
    if (sets.length) {
        await pool.query(`UPDATE hub_tickets.daily_recaps SET ${sets.join(', ')}, updated_by = $2, updated_at = CURRENT_TIMESTAMP WHERE key = $1`, params);
    }
    return (await list()).find((r) => r.key === key);
}

/** Tickets d'un récapitulatif pour une date de Paris. */
async function fetchTickets(key, date) {
    const def = RECAPS[key];
    const { rows } = await pool.query(`
        SELECT t.glpi_id, t.title, t.status, t.type, t.priority, t.requester_name,
               to_char(t.date_creation, 'YYYY-MM-DD HH24:MI') AS date_creation,
               to_char(t.date_solved, 'YYYY-MM-DD HH24:MI') AS date_solved,
               (SELECT string_agg(DISTINCT COALESCE(NULLIF(u.displayname, ''), u.username), ', ')
                  FROM hub_tickets.ticket_assignments a JOIN hub.users u ON u.id = a.technician_id
                 WHERE a.ticket_id = t.glpi_id) AS technicians,
               (SELECT string_agg(DISTINCT g.name, ', ')
                  FROM hub_tickets.ticket_assignments a JOIN hub_tickets.technician_groups g ON g.id = a.group_id
                 WHERE a.ticket_id = t.glpi_id) AS groups,
               COALESCE(rh.u, ra.u) AS resolver_username,
               COALESCE(NULLIF(ru.displayname, ''), ru.username, COALESCE(rh.u, ra.u)) AS resolver_name
          FROM hub_tickets.tickets t
          -- Auteur de la résolution (mêmes règles que countResolvedOn) : dernière
          -- action « solved » ou passage manuel à Résolu/Clos, sinon dernier technicien attribué.
          LEFT JOIN LATERAL (
                SELECT LOWER(h.username) AS u FROM hub_tickets.ticket_history h
                 WHERE h.ticket_id = t.glpi_id AND h.username IS NOT NULL
                   AND (h.action = 'solved' OR (h.action = 'status_changed' AND h.new_value IN ('5', '6')))
                 ORDER BY h.created_at DESC LIMIT 1) rh ON TRUE
          LEFT JOIN LATERAL (
                SELECT LOWER(u.username) AS u FROM hub_tickets.ticket_assignments a JOIN hub.users u ON u.id = a.technician_id
                 WHERE a.ticket_id = t.glpi_id
                 ORDER BY a.assigned_at DESC NULLS LAST LIMIT 1) ra ON TRUE
          LEFT JOIN LATERAL (
                SELECT u.username, u.displayname FROM hub.users u
                 WHERE LOWER(u.username) = COALESCE(rh.u, ra.u) LIMIT 1) ru ON TRUE
         WHERE COALESCE(t.status, 0) <> 8 AND ${def.where}
         ORDER BY ${def.order}, t.glpi_id`, [date]);
    return rows;
}

const th = (s) => `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid #e2e8f0;font-size:12px;color:#475569">${s}</th>`;
const td = (s) => `<td style="padding:6px 8px;border-bottom:1px solid #f1f5f9;font-size:12px;vertical-align:top">${s}</td>`;
const fmt1 = (v) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }));
const plural = (n, s) => `${n} ${s}${n > 1 ? 's' : ''}`;
const ticketLink = (t, appUrl) => `<a href="${esc(appUrl)}/tickets/${t.glpi_id}" style="color:#4f46e5;text-decoration:none">#${t.glpi_id}</a>`;
const FOOTER = '<p style="margin-top:16px;font-size:11px;color:#94a3b8">Envoi automatique DSI Hub — paramétrage dans Tickets › Administration › Déclencheurs.</p>';

/**
 * Données complémentaires du récap des résolus : périmètre SSD (règles du KPI
 * « Résolus du jour » : membres actifs du groupe support, hors agents écartés)
 * et agents SSD présents ce jour-là (équivalent journée, calendrier DSI).
 */
async function resolvedContext(date) {
    const { SUPPORT_GROUP_NAME, EXCLUDED_AGENTS, getClosuresPerAgent } = require('./closures-per-agent.service');
    const { rows } = await pool.query(`
        SELECT DISTINCT LOWER(p.username) AS u
          FROM hub_tickets.technician_groups g
          JOIN hub_tickets.technician_group_members m ON m.group_id = g.id
          JOIN hub_tickets.technician_profiles p ON p.user_id = m.user_id
         WHERE g.name = $1 AND g.is_active AND p.username IS NOT NULL`, [SUPPORT_GROUP_NAME]);
    const ssd = new Set(rows.map((r) => r.u).filter((u) => !EXCLUDED_AGENTS.has(u)));
    const excludedNames = new Map();
    const ex = await pool.query(`SELECT LOWER(username) AS u, COALESCE(NULLIF(displayname, ''), username) AS name
                                   FROM hub.users WHERE LOWER(username) = ANY($1::text[])`, [[...EXCLUDED_AGENTS]]);
    for (const r of ex.rows) excludedNames.set(r.u, r.name);
    let present = null;
    try {
        const kpi = await getClosuresPerAgent({ to: date, weeks: 2, fullPresence: true });
        const day = kpi.support.daily.find((d) => d.date === date);
        present = day ? day.present : null; // null : week-end ou jour férié
    } catch (e) {
        console.error('[DAILY RECAP] présence SSD :', e.message);
    }
    return { ssd, excluded: [...EXCLUDED_AGENTS], excludedNames, present };
}

/** « NOM Prénom (3), … » : décompte des résolutions par auteur, du plus au moins actif. */
function byResolver(tickets) {
    const m = new Map();
    for (const t of tickets) {
        const name = t.resolver_name || 'Auteur inconnu';
        m.set(name, (m.get(name) || 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([name, n]) => `${esc(name)} (${n})`).join(' · ');
}

function resolvedTable(tickets, appUrl) {
    const rows = tickets.map((t) => `<tr>
        ${td(ticketLink(t, appUrl))}
        ${td(esc(hhmm(t.date_solved)))}
        ${td(esc(t.title))}
        ${td(esc(typeLabel(t.type)))}
        ${td(esc(t.requester_name))}
        ${td(`<strong>${esc(t.resolver_name || 'Auteur inconnu')}</strong>`)}
    </tr>`).join('');
    return `<table cellspacing="0" style="border-collapse:collapse;width:100%">
        <tr>${th('N°')}${th('Résolu à')}${th('Titre')}${th('Type')}${th('Demandeur')}${th('Résolu par')}</tr>${rows}
    </table>`;
}

function buildResolvedMail(date, tickets, appUrl, ctx) {
    const def = RECAPS.resolved_today;
    const n = tickets.length;
    const dateFr = date.split('-').reverse().join('/');
    const ssdTickets = tickets.filter((t) => t.resolver_username && ctx.ssd.has(t.resolver_username));
    const otherTickets = tickets.filter((t) => !(t.resolver_username && ctx.ssd.has(t.resolver_username)));
    const ssdAvg = ctx.present > 0 ? ssdTickets.length / ctx.present : null;
    const perExcluded = ctx.excluded.map((u) => ({
        u, name: ctx.excludedNames.get(u) || u,
        n: tickets.filter((t) => t.resolver_username === u).length,
    }));
    const exTotal = perExcluded.reduce((s, x) => s + x.n, 0);
    const exAvg = perExcluded.length ? exTotal / perExcluded.length : null;
    const exNames = perExcluded.map((x) => x.name.split(' ').slice(-1)[0]).join(' et ');

    const tile = (value, label, detail) => `<td style="padding:10px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;vertical-align:top;width:33%">
        <div style="font-size:22px;font-weight:700;color:#1e293b">${value}</div>
        <div style="font-size:12px;color:#475569;margin-top:2px">${label}</div>
        ${detail ? `<div style="font-size:11px;color:#94a3b8;margin-top:4px">${detail}</div>` : ''}
    </td>`;
    const section = (title, color, list, summary) => `
        <h3 style="margin:22px 0 4px 0;font-size:15px;color:${color}">${title} — ${list.length}</h3>
        ${list.length ? `<p style="margin:0 0 8px 0;font-size:12px;color:#475569">${summary}</p>${resolvedTable(list, appUrl)}`
                      : '<p style="color:#64748b;font-size:13px;margin:0">Aucun ticket.</p>'}`;

    const subject = `${def.label} — ${dateFr} : ${plural(n, 'ticket')} (SSD ${ssdTickets.length} · autres ${otherTickets.length})`;
    const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#1e293b">
        <h2 style="margin:0 0 4px 0;font-size:18px">${esc(def.label)} — ${dateFr}</h2>
        <p style="margin:0 0 14px 0;color:#64748b;font-size:13px">${esc(def.description)} : <strong style="color:#1e293b">${plural(n, 'ticket')}</strong>,
           dont ${ssdTickets.length} par le support (SSD) et ${otherTickets.length} par d'autres agents.</p>
        <table cellspacing="8" style="border-collapse:separate;width:100%;margin:0 -8px"><tr>
            ${tile(ssdTickets.length, 'résolus par le SSD', 'règles du KPI « Résolus du jour »')}
            ${tile(fmt1(ssdAvg), 'tickets résolus par agent SSD présent',
                   ctx.present > 0 ? `${fmt1(ctx.present)} agent${ctx.present > 1 ? 's' : ''} présent${ctx.present > 1 ? 's' : ''} (équivalent journée)` : 'présence non mesurée (jour non ouvré)')}
            ${tile(fmt1(exAvg), `tickets résolus en moyenne par ${esc(exNames)}`, perExcluded.map((x) => `${esc(x.name)} : ${x.n}`).join(' · '))}
        </tr></table>
        ${section('Résolus par le support (SSD)', '#047857', ssdTickets, `Par agent : ${byResolver(ssdTickets)}`)}
        ${section('Résolus par les autres agents', '#4338ca', otherTickets, `Par agent : ${byResolver(otherTickets)}`)}
        <p style="margin-top:18px;font-size:11px;color:#94a3b8">Auteur de la résolution : dernière solution ou passage manuel à Résolu/Clos tracé dans l'historique, à défaut le technicien attribué.
           SSD = membres actifs du groupe « Support et Déploiement », hors ${esc(perExcluded.map((x) => x.name).join(' et '))} (comptés dans les autres agents).
           Moyenne SSD = résolus SSD ÷ agents SSD présents d'après le calendrier DSI.</p>
        ${FOOTER}
    </div>`;
    return { subject, html, count: n };
}

function buildMail(key, date, tickets, appUrl) {
    const def = RECAPS[key];
    const n = tickets.length;
    const dateFr = date.split('-').reverse().join('/');
    const incidents = tickets.filter((t) => String(t.type) === '1').length;
    const requests = tickets.filter((t) => String(t.type) === '2').length;
    const rows = tickets.map((t) => `<tr>
        ${td(ticketLink(t, appUrl))}
        ${td(esc(hhmm(t.date_creation)))}
        ${td(esc(t.title))}
        ${td(esc(typeLabel(t.type)))}
        ${td(esc(STATUS_LABELS[t.status] || t.status))}
        ${td(esc(t.requester_name))}
        ${td(esc([t.technicians, t.groups].filter(Boolean).join(' · ') || '—'))}
    </tr>`).join('');
    const subject = `${def.label} — ${dateFr} : ${plural(n, 'ticket')}`;
    const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#1e293b">
        <h2 style="margin:0 0 4px 0;font-size:18px">${esc(def.label)} — ${dateFr}</h2>
        <p style="margin:0 0 12px 0;color:#64748b;font-size:13px">${esc(def.description)}.</p>
        <p style="margin:0 0 16px 0;font-size:14px"><strong style="font-size:22px">${n}</strong> ticket${n > 1 ? 's' : ''}
           ${n ? `<span style="color:#64748b">(${plural(incidents, 'incident')} · ${plural(requests, 'demande')})</span>` : ''}</p>
        ${n ? `<table cellspacing="0" style="border-collapse:collapse;width:100%">
            <tr>${th('N°')}${th('Créé à')}${th('Titre')}${th('Type')}${th('Statut')}${th('Demandeur')}${th('Attribué à')}</tr>${rows}
        </table>` : '<p style="color:#64748b;font-size:13px">Aucun ticket.</p>'}
        ${FOOTER}
    </div>`;
    return { subject, html, count: n };
}

/** Construit le mail d'un récap (sans l'envoyer). */
async function composeRecap(key, date) {
    const day = date || parisNow().date;
    const tickets = await fetchTickets(key, day);
    const appUrl = await getAppBaseUrl();
    if (key === 'resolved_today') return buildResolvedMail(day, tickets, appUrl, await resolvedContext(day));
    return buildMail(key, day, tickets, appUrl);
}

/**
 * Envoie un récap à chaque destinataire. Un échec sur un destinataire n'empêche
 * pas les suivants ; erreur seulement si aucun mail n'est parti.
 */
async function sendRecap(key, sendMail, { date, recipients } = {}) {
    await ensureSchema();
    const cfg = (await list()).find((r) => r.key === key);
    const to = cleanRecipients(recipients || cfg?.recipients);
    if (!to.length) throw Object.assign(new Error('Aucun destinataire'), { status: 400 });
    const mail = await composeRecap(key, date);
    let sent = 0;
    const errors = [];
    for (const r of to) {
        try { await sendMail(r.email, mail.subject, mail.html, [], 'ticket'); sent++; }
        catch (e) { errors.push(`${r.email} : ${e.message}`); }
    }
    if (!sent) throw new Error(`aucun mail envoyé (${errors.join(' ; ')})`);
    if (errors.length) console.error(`[DAILY RECAP] ${key} : échecs partiels — ${errors.join(' ; ')}`);
    return { count: mail.count, recipients: sent, failed: errors.length };
}

/** Appelé chaque minute : envoie les récaps actifs dont l'heure est passée. */
async function runDue(sendMail) {
    await ensureSchema();
    const now = parisNow();
    const { rows } = await pool.query(`SELECT key, send_time, recipients, to_char(last_sent_on, 'YYYY-MM-DD') AS previous FROM hub_tickets.daily_recaps WHERE is_active`);
    for (const r of rows) {
        const due = toMinutes(r.send_time);
        if (due == null || now.minutes < due || now.minutes - due > CATCH_UP_MINUTES) continue;
        // Réservation atomique de l'envoi du jour (une seule instance l'obtient).
        const claim = await pool.query(`UPDATE hub_tickets.daily_recaps SET last_sent_on = $2::date
            WHERE key = $1 AND last_sent_on IS DISTINCT FROM $2::date RETURNING key`, [r.key, now.date]);
        if (!claim.rowCount) continue;
        try {
            const res = await sendRecap(r.key, sendMail, { date: now.date, recipients: r.recipients });
            await pool.query(`UPDATE hub_tickets.daily_recaps SET last_sent_count = $2 WHERE key = $1`, [r.key, res.count]);
            console.log(`[DAILY RECAP] ${r.key} envoyé (${res.count} tickets, ${res.recipients} destinataires)`);
        } catch (e) {
            // Rien n'est parti (ex. envoi global désactivé sur cette instance) : on rend
            // la réservation pour qu'une autre instance, ou la minute suivante, réessaie.
            await pool.query(`UPDATE hub_tickets.daily_recaps SET last_sent_on = $3::date
                WHERE key = $1 AND last_sent_on = $2::date`, [r.key, now.date, r.previous]).catch(() => {});
            console.error(`[DAILY RECAP] ${r.key} non envoyé, nouvel essai à la minute suivante :`, e.message);
        }
    }
}

module.exports = { RECAPS, list, update, sendRecap, composeRecap, runDue, fetchTickets };
