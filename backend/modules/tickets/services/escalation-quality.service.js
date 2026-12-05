/**
 * KPI « tickets escaladés sans qualification SSD ni appel tracé ».
 *
 * Sert à mesurer (et justifier) la règle « pas d'escalade sans qualification par le SSD ».
 *
 * Périmètre SSD (support / service desk) : membres du groupe technicien par défaut
 * (technician_groups.is_default) + « Équipe support » (escalade_config type support_agent).
 * Composition ACTUELLE des groupes : un agent arrivé ou parti en cours de période est
 * compté selon son appartenance d'aujourd'hui.
 *
 * Escalade (hub_tickets.ticket_history) : PREMIÈRE affectation du ticket, depuis `from`,
 *  - à un groupe autre que le groupe par défaut (action assigned_group), ou
 *  - à un technicien qui n'est pas du SSD (action assigned).
 *
 * Acteur d'une ligne d'historique : résolu par `username` (fiable) puis par `user_id`
 * (certains chemins du code écrivent un id qui n'est pas celui de hub.users).
 *
 * Qualifié par le SSD : avant l'escalade, un agent SSD a renseigné ou modifié la catégorie,
 * la sous-catégorie, la priorité, l'impact, l'urgence, le logiciel ou le type,
 * OU le ticket a été créé par un agent SSD (saisie avec formulaire).
 *
 * Appel tracé : action call_logged (bouton « 📞 Appel ») par un agent SSD avant l'escalade, OU
 * un suivi écrit par un agent SSD avant l'escalade dont le texte évoque un appel
 * (appel, rappel, téléphone, NRP, messagerie vocale, injoignable…). Heuristique :
 * l'appel réellement passé mais non noté n'est pas vu.
 */
const { pgDb } = require('../../../shared/database');

const DEFAULT_FROM = '2026-06-01';

function buildBaseCte() {
    return `
WITH ssd AS (
  SELECT u.id, lower(u.email) AS email FROM hub.users u WHERE u.id IN (
    SELECT m.user_id FROM hub_tickets.technician_group_members m
      JOIN hub_tickets.technician_groups g ON g.id = m.group_id
     WHERE g.is_default AND g.is_active
    UNION
    SELECT user_id FROM hub_tickets.escalade_config WHERE type = 'support_agent' AND user_id IS NOT NULL)
), h AS (
  SELECT h.ticket_id, h.action, h.field_name, h.new_value, h.created_at, COALESCE(uu.id, ui.id) AS actor_id
    FROM hub_tickets.ticket_history h
    LEFT JOIN hub.users uu ON h.username IS NOT NULL AND lower(uu.username) = lower(h.username)
    LEFT JOIN hub.users ui ON h.username IS NULL AND ui.id = h.user_id
   WHERE h.created_at >= $1::date
), esc_ev AS (
  SELECT h.* FROM h
   WHERE (h.action = 'assigned_group'
          AND h.new_value NOT IN (SELECT id::text FROM hub_tickets.technician_groups WHERE is_default))
      OR (h.action = 'assigned' AND h.new_value ~ '^\\d+$'
          AND h.new_value::int NOT IN (SELECT id FROM ssd))
), first_esc AS (
  SELECT DISTINCT ON (ticket_id) * FROM esc_ev ORDER BY ticket_id, created_at
), base AS (
  SELECT f.ticket_id, f.created_at, f.actor_id,
    (f.actor_id IN (SELECT id FROM ssd)) AS by_ssd,
    (f.actor_id IS NULL) AS by_system,
    (EXISTS (SELECT 1 FROM h q WHERE q.ticket_id = f.ticket_id AND q.created_at <= f.created_at
               AND q.actor_id IN (SELECT id FROM ssd)
               AND ((q.action = 'updated' AND q.field_name IN ('category_id','subcategory_id','priority','impact','urgency','software_id'))
                    OR q.action = 'type_changed'))
     OR EXISTS (SELECT 1 FROM h q WHERE q.ticket_id = f.ticket_id AND q.action = 'created'
               AND q.actor_id IN (SELECT id FROM ssd))) AS qualified,
    -- Appel tracé avec le bouton « 📞 Appel » (action call_logged), par un agent SSD
    (EXISTS (SELECT 1 FROM h q WHERE q.ticket_id = f.ticket_id AND q.created_at <= f.created_at
               AND q.action = 'call_logged' AND q.actor_id IN (SELECT id FROM ssd))
    -- ou suivi SSD qui mentionne un appel ; ticket_followups.date_creation est en heure
    -- locale, l'historique en UTC : marge de 2 h.
    OR EXISTS (SELECT 1 FROM hub_tickets.ticket_followups fu
             WHERE fu.ticket_id = f.ticket_id AND fu.date_creation >= $1::date
               AND fu.date_creation <= f.created_at + interval '2 hour'
               AND lower(fu.author_email) IN (SELECT email FROM ssd)
               AND fu.content ~* '(appel|rappel|téléphon|au tél|NRP|messagerie vocale|injoignable|joint)')) AS called
    FROM first_esc f
    JOIN hub_tickets.tickets t ON t.glpi_id = f.ticket_id
   WHERE COALESCE(t.status, 0) <> 8
)`;
}

const n = (v) => Number(v) || 0;

async function getEscalationsWithoutQualification({ from } = {}) {
    const start = /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? from : DEFAULT_FROM;
    const cte = buildBaseCte();
    const BAD = '(NOT qualified AND NOT called)';

    const [tot, byMonth, byAgent, byActor] = await Promise.all([
        pgDb.get(`${cte}
            SELECT count(*) AS escalated,
                   count(*) FILTER (WHERE by_ssd) AS escalated_by_ssd,
                   count(*) FILTER (WHERE qualified) AS qualified,
                   count(*) FILTER (WHERE called) AS called,
                   count(*) FILTER (WHERE ${BAD}) AS without_qualif_nor_call,
                   count(*) FILTER (WHERE by_ssd AND ${BAD}) AS without_qualif_nor_call_by_ssd
              FROM base`, [start]),
        pgDb.all(`${cte}
            SELECT to_char(created_at, 'YYYY-MM') AS month,
                   count(*) AS escalated,
                   count(*) FILTER (WHERE ${BAD}) AS without_qualif_nor_call,
                   count(*) FILTER (WHERE by_ssd) AS escalated_by_ssd,
                   count(*) FILTER (WHERE by_ssd AND ${BAD}) AS without_qualif_nor_call_by_ssd
              FROM base GROUP BY 1 ORDER BY 1`, [start]),
        pgDb.all(`${cte}
            SELECT u.id AS user_id, u.displayname AS agent,
                   count(*) AS escalated,
                   count(*) FILTER (WHERE NOT qualified) AS not_qualified,
                   count(*) FILTER (WHERE NOT called) AS no_call,
                   count(*) FILTER (WHERE ${BAD}) AS without_qualif_nor_call
              FROM base b JOIN hub.users u ON u.id = b.actor_id
             WHERE by_ssd GROUP BY 1, 2 ORDER BY 6 DESC, 3 DESC`, [start]),
        pgDb.all(`${cte}
            SELECT CASE WHEN by_system THEN 'systeme' WHEN by_ssd THEN 'ssd' ELSE 'hors_ssd' END AS actor,
                   count(*) AS escalated,
                   count(*) FILTER (WHERE ${BAD}) AS without_qualif_nor_call
              FROM base GROUP BY 1 ORDER BY 2 DESC`, [start]),
    ]);

    return {
        from: start,
        totals: {
            escalated: n(tot?.escalated),
            escalated_by_ssd: n(tot?.escalated_by_ssd),
            qualified: n(tot?.qualified),
            called: n(tot?.called),
            without_qualif_nor_call: n(tot?.without_qualif_nor_call),
            without_qualif_nor_call_by_ssd: n(tot?.without_qualif_nor_call_by_ssd),
        },
        by_month: byMonth.map(r => ({
            month: r.month,
            escalated: n(r.escalated),
            without_qualif_nor_call: n(r.without_qualif_nor_call),
            escalated_by_ssd: n(r.escalated_by_ssd),
            without_qualif_nor_call_by_ssd: n(r.without_qualif_nor_call_by_ssd),
        })),
        by_agent: byAgent.map(r => ({
            user_id: r.user_id, agent: r.agent,
            escalated: n(r.escalated), not_qualified: n(r.not_qualified),
            no_call: n(r.no_call), without_qualif_nor_call: n(r.without_qualif_nor_call),
        })),
        by_actor: byActor.map(r => ({ actor: r.actor, escalated: n(r.escalated), without_qualif_nor_call: n(r.without_qualif_nor_call) })),
        method: "Première escalade de chaque ticket (groupe hors SSD ou technicien hors SSD) ; qualifié = catégorie/sous-catégorie/priorité/impact/urgence/logiciel/type renseigné par un agent SSD avant l'escalade, ou ticket créé par un agent SSD ; appel = appel tracé avec le bouton « 📞 Appel » par un agent SSD avant l'escalade, ou suivi SSD antérieur mentionnant un appel.",
    };
}

module.exports = { getEscalationsWithoutQualification };
