/**
 * Récapitulatifs quotidiens des tickets, envoyés par mail une fois par jour
 * (/tickets/admin → Déclencheurs → Récapitulatifs quotidiens).
 *
 *  - opened_today     : tickets créés aujourd'hui ;
 *  - still_open_today : tickets créés aujourd'hui et toujours non résolus à
 *                       l'heure d'envoi (Nouveau, En cours, En attente : 1 à 4) ;
 *  - resolved_today   : tickets résolus aujourd'hui (date_solved), quelle que
 *                       soit leur date de création.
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
                 WHERE a.ticket_id = t.glpi_id) AS groups
          FROM hub_tickets.tickets t
         WHERE COALESCE(t.status, 0) <> 8 AND ${def.where}
         ORDER BY ${def.order}, t.glpi_id`, [date]);
    return rows;
}

function buildMail(key, date, tickets, appUrl) {
    const def = RECAPS[key];
    const n = tickets.length;
    const dateFr = date.split('-').reverse().join('/');
    const incidents = tickets.filter((t) => String(t.type) === '1').length;
    const requests = tickets.filter((t) => String(t.type) === '2').length;
    const timeCol = key === 'resolved_today' ? 'Résolu à' : 'Créé à';
    const th = (s) => `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid #e2e8f0;font-size:12px;color:#475569">${s}</th>`;
    const td = (s) => `<td style="padding:6px 8px;border-bottom:1px solid #f1f5f9;font-size:12px;vertical-align:top">${s}</td>`;
    const rows = tickets.map((t) => `<tr>
        ${td(`<a href="${esc(appUrl)}/tickets/${t.glpi_id}" style="color:#4f46e5;text-decoration:none">#${t.glpi_id}</a>`)}
        ${td(esc(hhmm(key === 'resolved_today' ? t.date_solved : t.date_creation)))}
        ${td(esc(t.title))}
        ${td(esc(typeLabel(t.type)))}
        ${td(esc(STATUS_LABELS[t.status] || t.status))}
        ${td(esc(t.requester_name))}
        ${td(esc([t.technicians, t.groups].filter(Boolean).join(' · ') || '—'))}
    </tr>`).join('');
    const subject = `${def.label} — ${dateFr} : ${n} ticket${n > 1 ? 's' : ''}`;
    const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#1e293b">
        <h2 style="margin:0 0 4px 0;font-size:18px">${esc(def.label)} — ${dateFr}</h2>
        <p style="margin:0 0 12px 0;color:#64748b;font-size:13px">${esc(def.description)}.</p>
        <p style="margin:0 0 16px 0;font-size:14px"><strong style="font-size:22px">${n}</strong> ticket${n > 1 ? 's' : ''}
           ${n ? `<span style="color:#64748b">(${incidents} incident${incidents > 1 ? 's' : ''} · ${requests} demande${requests > 1 ? 's' : ''})</span>` : ''}</p>
        ${n ? `<table cellspacing="0" style="border-collapse:collapse;width:100%">
            <tr>${th('N°')}${th(timeCol)}${th('Titre')}${th('Type')}${th('Statut')}${th('Demandeur')}${th('Attribué à')}</tr>${rows}
        </table>` : '<p style="color:#64748b;font-size:13px">Aucun ticket.</p>'}
        <p style="margin-top:16px;font-size:11px;color:#94a3b8">Envoi automatique DSI Hub — paramétrage dans Tickets › Administration › Déclencheurs.</p>
    </div>`;
    return { subject, html, count: n };
}

async function sendRecap(key, sendMail, { date, recipients } = {}) {
    await ensureSchema();
    const day = date || parisNow().date;
    const cfg = (await list()).find((r) => r.key === key);
    const to = cleanRecipients(recipients || cfg?.recipients);
    if (!to.length) throw Object.assign(new Error('Aucun destinataire'), { status: 400 });
    const tickets = await fetchTickets(key, day);
    const mail = buildMail(key, day, tickets, await getAppBaseUrl());
    for (const r of to) {
        await sendMail(r.email, mail.subject, mail.html, [], 'ticket');
    }
    return { count: mail.count, recipients: to.length };
}

/** Appelé chaque minute : envoie les récaps actifs dont l'heure est passée. */
async function runDue(sendMail) {
    await ensureSchema();
    const now = parisNow();
    const { rows } = await pool.query(`SELECT * FROM hub_tickets.daily_recaps WHERE is_active`);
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
            console.error(`[DAILY RECAP] ${r.key} :`, e.message);
        }
    }
}

module.exports = { RECAPS, list, update, sendRecap, runDue, fetchTickets };
