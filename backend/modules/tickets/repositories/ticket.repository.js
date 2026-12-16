const { pgDb, pool } = require('../../../shared/database');
const { toParisSql, toDbParisTimestamp, naiveDbTimestampToUtcIso } = require('../../../shared/utils');

// ── Normalisation des horodatages ───────────────────────────────────────────
// Les colonnes date_* de hub_tickets.tickets sont des `timestamp without time zone`
// qui portent l'HEURE DE PARIS (convention historique GLPI, cf. toParisSql).
//  • à l'écriture : toDbParisTimestamp() garantit qu'on ne stocke jamais un ISO UTC
//    brut (c'était le cas de date_solved dans setSolution → ticket #45884 résolu
//    affiché 1 h trop tôt) ;
//  • à la lecture : naiveDbTimestampToUtcIso() réexpose un instant UTC explicite, que le
//    front affiche en Europe/Paris. Sans cela, le pilote interprétait la valeur dans
//    le fuseau du process (UTC en conteneur → 1 h de décalage).
const TICKET_DATE_FIELDS = ['date_creation', 'date_mod', 'date_solved', 'date_closed'];

function normalizeTicketDates(ticket) {
    if (!ticket) return ticket;
    const out = { ...ticket };
    for (const field of TICKET_DATE_FIELDS) {
        if (out[field] !== undefined) out[field] = naiveDbTimestampToUtcIso(out[field]);
    }
    const normalizeEmbedded = (list) => Array.isArray(list)
        ? list.map(t => (t && typeof t === 'object' && t.date_creation !== undefined
            ? { ...t, date_creation: naiveDbTimestampToUtcIso(t.date_creation) }
            : t))
        : list;
    if (out.bundle_members) out.bundle_members = normalizeEmbedded(out.bundle_members);
    if (out.problem_linked_tickets) out.problem_linked_tickets = normalizeEmbedded(out.problem_linked_tickets);
    return out;
}

// ── Série journalière des KPI ───────────────────────────────────────────────
// Reconstruit l'état des tickets jour par jour à partir de trois sources :
//   • hub_tickets.tickets       → date_creation / date_solved / date_closed + statut courant
//   • hub_tickets.ticket_history → changements de statut tracés par l'application
//   • le statut courant du ticket, qui fait autorité pour « aujourd'hui »
//
// Pourquoi ne pas se contenter des dates de la table tickets ?
// Les tickets synchronisés depuis GLPI ne passent pas par ticket_history et
// n'ont pas toujours de date_solved / date_closed : la seule façon fiable de
// savoir si un ticket était « ouvert » hier est de reconstruire la chronologie
// de son statut. Le dernier segment de chaque ticket est recalé sur son statut
// courant — sans cela, les tickets resynchronisés resteraient « Nouveau » depuis
// leur création et le reconstruction des stocks serait fausse.
//
// Le tableau kpi_history n'était alimenté que par un cron nocturne (23h55)
// qui ne se déclenchait pas : la table est restée vide et les « moy 60j »
// affichaient 0. La série est donc recalculée à la volée, et la table n'est
// plus qu'un cache (peuplé par le backfill) pour les consumers SQL directs.
const DAILY_SERIES_SQL = `
WITH params AS (
    -- « aujourd'hui » en heure de Paris : la base est en UTC alors que les
    -- horodatages saisis par les agents (date_creation, date_solved…) sont
    -- des timestamps naïfs en heure locale française.
    SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::date AS today
),
days AS (
    SELECT generate_series(p.today - $1::int, p.today, '1 day'::interval)::date AS d
    FROM params p
),
tk AS (
    SELECT glpi_id, status, priority, type, is_vip, date_creation, date_solved, date_closed, total_waiting_seconds, time_spent_seconds
    FROM hub_tickets.tickets
    WHERE status <> 8
),
hist_win AS (
    -- tickets ayant eu un changement de statut pendant la fenêtre
    SELECT DISTINCT h.ticket_id
    FROM hub_tickets.ticket_history h
    WHERE h.action = 'status_changed'
      AND h.created_at >= ((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::date - $1::int)::timestamptz
),
tk_win AS (
    -- Tickets susceptibles d'avoir un état « actif » sur la fenêtre.
    -- Les ~37 000 tickets historiques clos avant la fenêtre n'ont aucun effet
    -- sur les stocks du jour : les exclure ici divise par 15 le volume de la
    -- chronologie reconstruite.
    SELECT t.* FROM tk t, params p
    WHERE t.status IN (1,2,3,4,5)
       OR t.date_solved  >= (p.today - $1::int)
       OR t.date_closed  >= (p.today - $1::int)
       OR t.glpi_id IN (SELECT ticket_id FROM hist_win)
),
ev AS (
    -- création du ticket → statut 1 (Nouveau)
    SELECT glpi_id AS ticket_id, date_creation AS ts, 1 AS st, 0 AS rk
      FROM tk_win WHERE date_creation IS NOT NULL
    UNION ALL
    -- changements de statut tracés par l'application (horodatage converti en
    -- heure de Paris pour être comparable aux timestamps naïfs des tickets)
    SELECT h.ticket_id, (h.created_at AT TIME ZONE 'Europe/Paris')::timestamp, h.new_value::int, 1
      FROM hub_tickets.ticket_history h
     WHERE h.action = 'status_changed' AND h.new_value IS NOT NULL
    UNION ALL
    -- résolution datée (synchronisation GLPI + formulaire « solution »)
    SELECT glpi_id, date_solved, 5, 2 FROM tk_win WHERE date_solved IS NOT NULL
    UNION ALL
    -- clôture datée
    SELECT glpi_id, date_closed, 6, 3 FROM tk_win WHERE date_closed IS NOT NULL
),
ev_day AS (
    -- un seul état retenu par ticket et par jour : le plus récent de la journée
    SELECT DISTINCT ON (ticket_id, d) ticket_id, d, st
    FROM (SELECT ticket_id, ts::date AS d, ts, st, rk FROM ev) e
    ORDER BY ticket_id, d, ts DESC, rk DESC
),
seg AS (
    SELECT ticket_id, d AS from_d, st,
           LEAD(d) OVER (PARTITION BY ticket_id ORDER BY d) AS to_d
    FROM ev_day
),
seg_anchor AS (
    -- le dernier segment reflète le statut courant (source de vérité).
    -- Seuls les segments qui recoupent la fenêtre sont conservés : sans ce
    -- filtre, la jointure jours × segments balaie 2,7 M de combinaisons.
    SELECT a.ticket_id, a.from_d, a.to_d, a.st
    FROM (
        SELECT s.ticket_id, s.from_d, s.to_d,
               CASE WHEN s.to_d IS NULL THEN t.status ELSE s.st END AS st
        FROM seg s
        JOIN tk_win t ON t.glpi_id = s.ticket_id
        WHERE s.from_d <= (SELECT today FROM params)
          AND (s.to_d IS NULL OR s.to_d > (SELECT today - $1::int FROM params))
    ) a
    WHERE a.st IN (1,2,3,4,5)
),
state AS (
    SELECT dd.d AS snapshot_date, s.ticket_id, s.st,
           t.priority, t.type, t.is_vip, t.date_creation, t.total_waiting_seconds
    FROM days dd
    JOIN seg_anchor s ON s.from_d <= dd.d AND (s.to_d IS NULL OR dd.d < s.to_d)
    JOIN tk_win t ON t.glpi_id = s.ticket_id
    WHERE s.st IN (1,2,3,4,5)
),
stocks AS (
    SELECT d.d AS snapshot_date,
           COUNT(st.ticket_id) FILTER (WHERE st.st IN (1,2,3))::int AS open,
           COUNT(st.ticket_id) FILTER (WHERE st.st = 1)::int AS new,
           COUNT(st.ticket_id) FILTER (WHERE st.st IN (2,3))::int AS in_progress,
           COUNT(st.ticket_id) FILTER (WHERE st.st = 4)::int AS waiting,
           COUNT(st.ticket_id) FILTER (WHERE st.st IN (1,2,3) AND st.priority = 5)::int AS critical_open,
           COUNT(st.ticket_id) FILTER (WHERE st.st IN (1,2,3) AND st.type::text = '1')::int AS open_incident,
           COUNT(st.ticket_id) FILTER (WHERE st.st IN (1,2,3) AND st.type::text = '2')::int AS open_request,
           COUNT(st.ticket_id) FILTER (WHERE st.st IN (1,2,3,4,5) AND st.type::text = '3')::int AS problems,
           COUNT(st.ticket_id) FILTER (WHERE st.st IN (1,2,3) AND st.is_vip = true)::int AS vip_total,
           COALESCE(AVG(EXTRACT(EPOCH FROM (d.d::timestamp - st.date_creation)))
                    FILTER (WHERE st.st IN (1,2,3)), 0)::int AS avg_age_open_seconds,
           COALESCE(AVG(COALESCE(st.total_waiting_seconds, 0))
                    FILTER (WHERE st.st IN (1,2,3)), 0)::int AS avg_waiting_seconds_active
    FROM days d
    LEFT JOIN state st ON st.snapshot_date = d.d
    GROUP BY d.d
),
created_day AS (
    SELECT date_creation::date AS d, COUNT(*)::int AS c FROM tk WHERE date_creation IS NOT NULL GROUP BY 1
),
resolved_day AS (
    SELECT date_solved::date AS d, COUNT(*)::int AS c FROM tk WHERE date_solved IS NOT NULL GROUP BY 1
),
closed_day AS (
    SELECT date_closed::date AS d, COUNT(*)::int AS c FROM tk WHERE date_closed IS NOT NULL GROUP BY 1
),
resolved_week AS (
    SELECT date_trunc('week', date_solved::date) AS wk,
           COALESCE(AVG(COALESCE(NULLIF(time_spent_seconds, 0),
                                 EXTRACT(EPOCH FROM (date_solved - date_creation)) - COALESCE(total_waiting_seconds, 0))), 0)::int AS avg_active,
           COUNT(*)::int AS n
    FROM tk WHERE date_solved IS NOT NULL GROUP BY 1
),
in_progress_day AS (
    SELECT (h.created_at AT TIME ZONE 'Europe/Paris')::date AS d, COUNT(DISTINCT h.ticket_id)::int AS c
    FROM hub_tickets.ticket_history h
    WHERE h.action = 'status_changed' AND h.new_value = '3' GROUP BY 1
),
waiting_day AS (
    SELECT (h.created_at AT TIME ZONE 'Europe/Paris')::date AS d, COUNT(DISTINCT h.ticket_id)::int AS c
    FROM hub_tickets.ticket_history h
    WHERE h.action = 'status_changed' AND h.new_value = '4' GROUP BY 1
),
sla_breached_day AS (
    -- Dépassements de SLA : chaque franchissement de deadline est journalisé par
    -- sla.service.checkSLAs (action 'sla_breached', une ligne par deadline
    -- franchie). COUNT(DISTINCT ticket_id) : un ticket qui dépasse sa deadline
    -- de 1re réponse ET celle de résolution le même jour ne compte qu'une fois.
    SELECT (h.created_at AT TIME ZONE 'Europe/Paris')::date AS d, COUNT(DISTINCT h.ticket_id)::int AS c
    FROM hub_tickets.ticket_history h
    WHERE h.action = 'sla_breached' GROUP BY 1
),
base AS (
    SELECT
        (SELECT COUNT(*)::int FROM tk t, params p WHERE t.date_creation::date < (p.today - $1::int)) AS total_base,
        (SELECT COUNT(*)::int FROM tk t, params p WHERE t.date_solved IS NOT NULL AND t.date_solved::date < (p.today - $1::int)) AS resolved_base,
        (SELECT COUNT(*)::int FROM tk t, params p WHERE t.date_closed IS NOT NULL AND t.date_closed::date < (p.today - $1::int)) AS closed_base
),
cum AS (
    SELECT d.d AS snapshot_date,
           b.total_base   + SUM(COALESCE(fc.c, 0)) OVER (ORDER BY d.d) AS total,
           b.resolved_base + SUM(COALESCE(fr.c, 0)) OVER (ORDER BY d.d) AS resolved,
           b.closed_base   + SUM(COALESCE(fcl.c, 0)) OVER (ORDER BY d.d) AS closed
    FROM days d
    CROSS JOIN base b
    LEFT JOIN created_day fc  ON fc.d  = d.d
    LEFT JOIN resolved_day fr ON fr.d  = d.d
    LEFT JOIN closed_day fcl  ON fcl.d = d.d
)
SELECT to_char(s.snapshot_date, 'YYYY-MM-DD') AS snapshot_date,
       (EXTRACT(DOW FROM s.snapshot_date) NOT IN (0, 6)) AS is_business_day,
       c.total::int, s.open, s.new, s.in_progress, s.waiting, s.critical_open,
       c.resolved::int, c.closed::int, s.problems, s.vip_total,
       s.open_incident, s.open_request,
       s.avg_age_open_seconds, s.avg_waiting_seconds_active,
       COALESCE(rw.avg_active, 0)::int AS avg_active_seconds_week,
       COALESCE(rw.n, 0)::int AS resolved_week_count,
       COALESCE(fc.c, 0)::int AS created_day,
       COALESCE(fr.c, 0)::int AS resolved_day,
       COALESCE(fcl.c, 0)::int AS closed_day,
       COALESCE(fip.c, 0)::int AS in_progress_day,
       COALESCE(fw.c, 0)::int AS waiting_day,
       COALESCE(sbd.c, 0)::int AS sla_breached_day
FROM stocks s
JOIN cum c ON c.snapshot_date = s.snapshot_date
LEFT JOIN created_day fc   ON fc.d  = s.snapshot_date
LEFT JOIN resolved_day fr  ON fr.d  = s.snapshot_date
LEFT JOIN closed_day fcl   ON fcl.d = s.snapshot_date
LEFT JOIN in_progress_day fip ON fip.d = s.snapshot_date
LEFT JOIN waiting_day fw   ON fw.d  = s.snapshot_date
LEFT JOIN sla_breached_day sbd ON sbd.d = s.snapshot_date
LEFT JOIN resolved_week rw ON rw.wk = date_trunc('week', s.snapshot_date)
ORDER BY s.snapshot_date
`;

// Fenêtre maximale reconstruite : les moyennes « 60 j » et l'historique KPI
// (30 j par défaut) se calent sur la même série, recalculée au maximum une
// fois par minute.
const DAILY_SERIES_WINDOW = 60;
const DAILY_SERIES_TTL_MS = 60 * 1000;
let dailySeriesCache = null;

// ── Attente cumulée par ticket ──────────────────────────────────────────────
// CTE partagée par la tuile « Attente moy. » et sa répartition en barres :
// somme des intervalles passés en statut 4, reconstruits depuis l'historique
// (l'intervalle en cours est borné à maintenant). Toute évolution du calcul
// doit rester alignée avec wait_iv/wait_days de DAILY_SERIES_SQL.
const WAITING_TOTALS_CTE = `
    h AS (
        SELECT ticket_id,
               (created_at AT TIME ZONE 'Europe/Paris')::timestamp AS ts,
               new_value,
               LEAD((created_at AT TIME ZONE 'Europe/Paris')::timestamp)
                   OVER (PARTITION BY ticket_id ORDER BY created_at) AS next_ts
        FROM hub_tickets.ticket_history
        WHERE action = 'status_changed' AND new_value IS NOT NULL
    ),
    waits AS (
        SELECT ticket_id,
               SUM(GREATEST(0, EXTRACT(EPOCH FROM (
                   LEAST(
                       COALESCE(next_ts, (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::timestamp),
                       (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::timestamp
                   ) - ts
               ))))::double precision AS wait_s
        FROM h
        WHERE new_value = '4'
        GROUP BY ticket_id
    )
`;

// ── Expressions SQL réutilisées pour le filtre « demandeur » ─────────────────
// e-mail résolu (email_alt fait foi, sinon GLPI champ 22) — de chaque côté
// de la comparaison on TRIM pour tolérer les espaces résiduels.
const REQUESTER_EMAIL_EXPR = `LOWER(COALESCE(NULLIF(TRIM(t.email_alt), ''), NULLIF(TRIM(t.requester_email_22), '')))`;
// nom du demandeur tel que saisi dans le ticket (« DUBURCQ Kevin », « EIsmar »…).
// Pas de résolution via hub.users : elle coûterait ~750 ms par requête (sous-
// requête corrélée sur les 38 k tickets) alors que l'égalité sur le login AD
// (requester_login) couvre déjà les tickets saisis sous forme de login.
const REQUESTER_NAME_EXPR = `LOWER(t.requester_name)`;
// partie locale de l'e-mail (avant @), pour comparer avec un login AD.
const REQUESTER_LOCAL_EXPR = `LOWER(COALESCE(SPLIT_PART(${REQUESTER_EMAIL_EXPR}, '@', 1), ''))`;

// « DUBURCQ Kevin » → ['duburcq', 'kevin'] (jetons ≥ 3 car. : on ignore les
// particules et initiales qui créeraient des faux positifs).
function tokenizeRequesterName(name) {
    if (!name) return [];
    return [...new Set(String(name).normalize('NFC').toLowerCase().split(/[\s,]+/)
        .map(s => s.trim()).filter(s => s.length >= 3))];
}

// Auteur d'une étape du cycle de vie (résolution, clôture), lu dans ticket_history.
//  • résolution : l'application trace l'action « solved » (formulaire Solution) ou un
//    status_changed → 5 (changement de statut manuel) ;
//  • clôture : status_changed → 6.
// Une ligne sans user_id ni username est une action du système (clôture automatique) :
// l'interface affiche alors « Système » au lieu de laisser la place vide.
const historyAuthorLateral = (alias, condition) => `
     LEFT JOIN LATERAL (
         SELECT COALESCE(un.displayName, uid.displayName, h.username) AS ${alias}_by_name,
                (h.user_id IS NULL AND h.username IS NULL) AS ${alias}_by_system
         FROM hub_tickets.ticket_history h
         LEFT JOIN hub.users un ON h.username IS NOT NULL AND LOWER(un.username) = LOWER(h.username)
         LEFT JOIN hub.users uid ON h.username IS NULL AND h.user_id = uid.id
         WHERE h.ticket_id = t.glpi_id AND ${condition}
         ORDER BY h.created_at DESC
         LIMIT 1
     ) ${alias} ON true`;
const RESOLVED_AUTHOR_JOIN = historyAuthorLateral('resolved',
    "(h.action = 'solved' OR (h.action = 'status_changed' AND h.field_name = 'status' AND h.new_value = '5'))");
const CLOSED_AUTHOR_JOIN = historyAuthorLateral('closed',
    "(h.action = 'status_changed' AND h.field_name = 'status' AND h.new_value = '6')");

// Nom affiché du demandeur. GLPI renseigne parfois le login dans requester_name
// (« NDjarouane » au lieu de « Nora DJAROUANE ») : dans ce cas on cherche un « Prénom
// NOM », dans cet ordre — la fiche hub.users de la personne par identifiant
// (comportement historique), puis par e-mail, puis le cache des noms résolus dans
// l'Active Directory (hub_tickets.requester_names, alimenté en tâche de fond par
// services/requester-names.service.js).
// Quand le nom est déjà écrit (« Masson Martin »), on ne le remplace que si le cache
// contient exactement les mêmes mots : seule la casse ou l'ordre des mots changent.
// Les deux branches ne lisent qu'une clé en base — l'Active Directory n'est jamais
// interrogé d'ici, Postgres seul répond de l'affichage.

// Clé « mêmes mots » d'un nom : minuscules, puis accents et ponctuation retirés, et mots
// rangés dans l'ordre alphabétique. « Masson Martin », « Martin MASSON » et
// « MASSON Martin » donnent la même clé ; « Gilles DETIMMERMAN-RUEL » et
// « AHAMADA Houssein » n'ont rien à voir. Elle sert à ne remplacer un nom déjà écrit que
// lorsqu'il désigne la même personne : l'e-mail du ticket est souvent celui de l'agent
// qui l'a saisi au téléphone, et son nom à lui ne doit jamais écraser celui de l'appelant.
const clesDeMots = (expr) => `
        (SELECT string_agg(regexp_replace(mot, '[^a-z0-9]', '', 'g'), '|' ORDER BY mot)
           FROM unnest(string_to_array(
                    translate(lower(${expr}), 'àâäéèêëïîôöùûüçœ', 'aaaeeeeiioouuuco'), ' ')) AS mot
          WHERE regexp_replace(mot, '[^a-z0-9]', '', 'g') <> '')`;
const EMAIL_DU_TICKET = `LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22))`;

const REQUESTER_NAME_SELECT = `
           CASE
             WHEN t.requester_name ~ '\\s' THEN COALESCE(
                   (SELECT NULLIF(TRIM(rn2.nom), '') FROM hub_tickets.requester_names rn2
                     WHERE rn2.email = ${EMAIL_DU_TICKET}
                       AND ${clesDeMots('rn2.nom')} = ${clesDeMots('t.requester_name')} LIMIT 1),
                   t.requester_name)
             ELSE COALESCE(
                    NULLIF((SELECT hu.displayName FROM hub.users hu
                             WHERE LOWER(hu.username) = LOWER(t.requester_name)
                               AND hu.displayName IS NOT NULL AND hu.displayName != '' LIMIT 1), ''),
                    (SELECT NULLIF(TRIM(hu_mail.displayName), '') FROM hub.users hu_mail
                      WHERE LOWER(hu_mail.email) = ${EMAIL_DU_TICKET} LIMIT 1),
                    (SELECT NULLIF(TRIM(rn.nom), '') FROM hub_tickets.requester_names rn
                      WHERE rn.email = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22)) LIMIT 1),
                    t.requester_name
                  )
           END AS requester_name,`;

// Version allégée : supprime les agrégations JSON lourdes (history_count/waiting_reason/bundle members)
// ET les sous-requêtes coûteuses par ticket (auteurs résolu/clos, appels, compteurs tâches/obs/suivis).
// Ces champs sont complétés en 2e passe par /tickets/batch-details (enrichWithDetails côté front).
// Utilisée pour le 1er chargement afin d'afficher la liste immédiatement.
const LITE_BASE_SELECT = `
SELECT t.*,
           NULL::text AS content,
           NULL::text AS solution,
           COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22) AS requester_email_resolved,${REQUESTER_NAME_SELECT}
           ta.technician_id, tga.group_id,
           tca.category_id as assigned_category_id,
           ts.label as status_label,
           tu.displayName as technician_name,
           tu.email as technician_email,
           tu.username as technician_username,
           tg2.name as assignee_group_name,
           tp.status as technician_status,
           mu.service_code as requester_service_code,
           mu.service_complement as requester_service,
           tgm_sub.bundle_id,
           tgm_sub.bundle_name,
           tgm_sub.bundle_problem_ticket_id,
           ma.name as software_name,
           ma.project_manager_name as project_manager_name,
           tc.name as category_name,
           tsc.name as subcategory_name,
           (SELECT vu.is_elu FROM hub_tickets.vip_users vu
            WHERE LOWER(vu.email) = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22)) LIMIT 1) as requester_is_elu,
           tsla.sla_status
     FROM hub_tickets.tickets t
     LEFT JOIN LATERAL (
         SELECT technician_id FROM hub_tickets.ticket_assignments
         WHERE ticket_id = t.glpi_id AND technician_id IS NOT NULL
         ORDER BY (is_primary = true) DESC, technician_id ASC
         LIMIT 1
     ) ta ON true
     LEFT JOIN hub_tickets.technician_profiles tp ON ta.technician_id = tp.user_id
     LEFT JOIN hub.users tu ON ta.technician_id = tu.id
     LEFT JOIN LATERAL (
         SELECT group_id FROM hub_tickets.ticket_assignments
         WHERE ticket_id = t.glpi_id AND group_id IS NOT NULL
         ORDER BY (is_primary = true) DESC
         LIMIT 1
     ) tga ON true
     LEFT JOIN hub_tickets.technician_groups tg2 ON tga.group_id = tg2.id
     LEFT JOIN LATERAL (SELECT email, service_code, service_complement FROM magapp.users WHERE LOWER(email) = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22)) LIMIT 1) mu ON true
     LEFT JOIN LATERAL (SELECT category_id FROM hub_tickets.ticket_category_assignments WHERE ticket_id = t.glpi_id LIMIT 1) tca ON true
     LEFT JOIN hub_tickets.ticket_status ts ON t.status = ts.id
     LEFT JOIN LATERAL (
         SELECT
             tgm.group_id AS bundle_id,
             tg.name AS bundle_name,
             tg.problem_ticket_id AS bundle_problem_ticket_id
         FROM hub_tickets.ticket_group_members tgm
         LEFT JOIN hub_tickets.ticket_groups tg ON tg.id = tgm.group_id
         WHERE tgm.ticket_id = t.glpi_id
         LIMIT 1
     ) tgm_sub ON true
     LEFT JOIN magapp.apps ma ON t.software_id = ma.id
     LEFT JOIN hub_tickets.ticket_categories tc ON t.category_id = tc.id
     LEFT JOIN hub_tickets.ticket_categories tsc ON t.subcategory_id = tsc.id
     LEFT JOIN LATERAL (
         SELECT ts2.sla_status
         FROM hub_tickets.ticket_sla ts2
         JOIN hub_tickets.sla_definitions sd2 ON ts2.sla_definition_id = sd2.id AND sd2.is_active = true
         WHERE ts2.ticket_id = t.glpi_id
         LIMIT 1
     ) tsla ON true
`;

const BASE_SELECT = `
SELECT t.*,
           -- Email demandeur fiable : GLPI champ 22 (requester_email_22) contient parfois
           -- l'email du technicien ; le champ 34 (email_alt) porte alors le vrai demandeur.
           COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22) AS requester_email_resolved,
           -- Résout le displayName du demandeur si requester_name est un login
           ${REQUESTER_NAME_SELECT}
           ta.technician_id, tga.group_id,
           tca.category_id as assigned_category_id,
           ts.label as status_label,
           tu.displayName as technician_name,
           tu.email as technician_email,
           tu.username as technician_username,
           tg2.name as assignee_group_name,
           tp.status as technician_status,
           mu.service_code as requester_service_code,
           mu.service_complement as requester_service,
            tgm_sub.bundle_id,
            tgm_sub.bundle_name,
            tgm_sub.bundle_problem_ticket_id,
            tgm_sub.bundle_members,
            problem_sub.problem_linked_tickets,
           ma.name as software_name,
           ma.project_manager_name as project_manager_name,
           tc.name as category_name,
           tsc.name as subcategory_name,
             (SELECT vu.is_elu FROM hub_tickets.vip_users vu
              WHERE LOWER(vu.email) = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22)) LIMIT 1) as requester_is_elu,
             (SELECT COUNT(*) FROM hub_tickets.observers o WHERE o.ticket_id = t.glpi_id AND o.is_active = 1) as observer_count,
            (SELECT COUNT(*) FROM hub_tickets.ticket_history h WHERE h.ticket_id = t.glpi_id) as history_count,
            (SELECT COUNT(*) FROM hub_tickets.ticket_followups tf WHERE tf.ticket_id = t.glpi_id) as followups_count,
            COALESCE(calls.calls_count, 0) as calls_count,
            calls.last_call_name, calls.last_call_number, calls.last_call_at,
-- Tâches : une tâche d'équipe est stockée sur UNE LIGNE PAR MEMBRE
           -- (même team_group_id). Compter les lignes gonfle donc la pastille
           -- (ticket 45309 : 23 lignes = 3 tâches réelles). On déduplique sur le
           -- groupe, comme le fait l'UI (displayTasks / activityItems).
           (SELECT COUNT(*) FROM (
                SELECT 1 FROM hub.user_tasks ut
                WHERE ut.context_source = 'ticket' AND ut.context_id = t.glpi_id AND ut.statut NOT IN ('terminé', 'sans_objet')
                GROUP BY COALESCE('team-' || ut.team_group_id::text, 'id-' || ut.id::text)
            ) utc) as tasks_count,
             (SELECT h2.comment FROM hub_tickets.ticket_history h2
              WHERE h2.ticket_id = t.glpi_id AND h2.action = 'status_changed' AND h2.new_value = '4'
              ORDER BY h2.created_at DESC LIMIT 1) as waiting_reason,
             tsla.sla_status,
             resolved.resolved_by_name, resolved.resolved_by_system,
             closed.closed_by_name, closed.closed_by_system
     FROM hub_tickets.tickets t
     -- Appels tracés depuis la fiche (bouton « 📞 Appel », action « call_logged » du journal) :
     -- la pastille « Appels » de la liste. Une seule passe sur idx_th_ticket(ticket_id) donne
     -- le nombre et le dernier correspondant (metadata posée par qualification.service).
     LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS calls_count,
                (array_agg(h_call.metadata ->> 'called_name' ORDER BY h_call.created_at DESC))[1] AS last_call_name,
                (array_agg(h_call.metadata ->> 'called_number' ORDER BY h_call.created_at DESC))[1] AS last_call_number,
                MAX(h_call.created_at) AS last_call_at
           FROM hub_tickets.ticket_history h_call
          WHERE h_call.ticket_id = t.glpi_id AND h_call.action = 'call_logged'
     ) calls ON true
-- Technicien principal : une seule ligne par ticket (évite les doublons quand
     -- plusieurs techniciens/membres de groupe sont affectés au même ticket).
     LEFT JOIN LATERAL (
         SELECT technician_id FROM hub_tickets.ticket_assignments
         WHERE ticket_id = t.glpi_id AND technician_id IS NOT NULL
         ORDER BY (is_primary = true) DESC, technician_id ASC
         LIMIT 1
     ) ta ON true
     LEFT JOIN hub_tickets.technician_profiles tp ON ta.technician_id = tp.user_id
     LEFT JOIN hub.users tu ON ta.technician_id = tu.id
     -- Groupe assigné : récupéré depuis n'importe quelle ligne d'assignation du ticket
     -- (la transposition des groupes insère avec is_primary = false, donc hors du JOIN ta ci-dessus)
     LEFT JOIN LATERAL (
         SELECT group_id FROM hub_tickets.ticket_assignments
         WHERE ticket_id = t.glpi_id AND group_id IS NOT NULL
         ORDER BY (is_primary = true) DESC
         LIMIT 1
     ) tga ON true
     LEFT JOIN hub_tickets.technician_groups tg2 ON tga.group_id = tg2.id
      LEFT JOIN LATERAL (SELECT email, service_code, service_complement FROM magapp.users WHERE LOWER(email) = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22)) LIMIT 1) mu ON true
      LEFT JOIN LATERAL (SELECT category_id FROM hub_tickets.ticket_category_assignments WHERE ticket_id = t.glpi_id LIMIT 1) tca ON true
     LEFT JOIN hub_tickets.ticket_status ts ON t.status = ts.id
      LEFT JOIN LATERAL (
          SELECT
              tgm.group_id AS bundle_id,
              tg.name AS bundle_name,
              tg.problem_ticket_id AS bundle_problem_ticket_id,
              (SELECT COALESCE(json_agg(json_build_object('ticket_id', m.ticket_id, 'title', mt.title, 'status', mt.status, 'priority', mt.priority, 'type', mt.type, 'date_creation', mt.date_creation, 'impact', mt.impact, 'source', mt.source)), '[]'::json)
               FROM hub_tickets.ticket_group_members m
               JOIN hub_tickets.tickets mt ON mt.glpi_id = m.ticket_id
               WHERE m.group_id = tgm.group_id
                 AND m.ticket_id != tgm.ticket_id) AS bundle_members
          FROM hub_tickets.ticket_group_members tgm
          LEFT JOIN hub_tickets.ticket_groups tg ON tg.id = tgm.group_id
          WHERE tgm.ticket_id = t.glpi_id
          LIMIT 1
      ) tgm_sub ON true
      LEFT JOIN LATERAL (
          SELECT
              COALESCE(json_agg(json_build_object('ticket_id', m.ticket_id, 'title', mt.title, 'status', mt.status, 'priority', mt.priority, 'type', mt.type, 'date_creation', mt.date_creation, 'impact', mt.impact, 'source', mt.source)), '[]'::json) AS problem_linked_tickets
          FROM hub_tickets.ticket_groups tg
          JOIN hub_tickets.ticket_group_members m ON m.group_id = tg.id
          JOIN hub_tickets.tickets mt ON mt.glpi_id = m.ticket_id
          WHERE tg.problem_ticket_id = t.glpi_id
      ) problem_sub ON true AND t.type = '3'
     LEFT JOIN magapp.apps ma ON t.software_id = ma.id
     LEFT JOIN hub_tickets.ticket_categories tc ON t.category_id = tc.id
     LEFT JOIN hub_tickets.ticket_categories tsc ON t.subcategory_id = tsc.id
      LEFT JOIN LATERAL (
          SELECT ts2.sla_status
          FROM hub_tickets.ticket_sla ts2
          JOIN hub_tickets.sla_definitions sd2 ON ts2.sla_definition_id = sd2.id AND sd2.is_active = true
          WHERE ts2.ticket_id = t.glpi_id
          LIMIT 1
      ) tsla ON true${RESOLVED_AUTHOR_JOIN}${CLOSED_AUTHOR_JOIN}
`;

module.exports = {
    async findById(id) {
        const row = await pgDb.get(`${BASE_SELECT} WHERE t.glpi_id = $1`, [id]);
        return normalizeTicketDates(row);
    },

    async findAll(filters = {}, pagination = { page: 1, limit: 25, sort: 'date_creation', order: 'desc' }, user = null) {
        const conditions = [];
        const params = [];
        let idx = 1;

        if (filters.status_in) {
            const ids = filters.status_in.split(',').map(Number).filter(n => !isNaN(n));
            if (ids.length) {
                conditions.push(`t.status IN (${ids.map(() => `$${idx++}`).join(',')})`);
                params.push(...ids);
            }
        } else if (filters.status) {
            conditions.push(`t.status = $${idx++}`);
            params.push(parseInt(filters.status));
        }
        if (filters.priority) {
            conditions.push(`t.priority = $${idx++}`);
            params.push(parseInt(filters.priority));
        }
        if (filters.technician_id) {
            // Sous-requête : indépendante du JOIN ta (is_primary), matche toute affectation tech.
            conditions.push(`t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE technician_id = $${idx++})`);
            params.push(parseInt(filters.technician_id));
        }
        if (filters.group_id) {
            // Les groupes sont insérés avec is_primary = false (hors du JOIN ta) → sous-requête obligatoire.
            conditions.push(`t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE group_id = $${idx++})`);
            params.push(parseInt(filters.group_id));
        }
        if (filters.type) {
            conditions.push(`t.type = $${idx++}`);
            params.push(String(filters.type));
        }
        if (filters.search) {
            conditions.push(`(t.title ILIKE $${idx} OR t.content ILIKE $${idx} OR t.glpi_id::text ILIKE $${idx})`);
            params.push(`%${filters.search}%`);
            idx++;
        }
        if (filters.my) {
            conditions.push(`t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE technician_id = $${idx++})`);
            params.push(parseInt(filters.my));
        }
        if (filters.my_username) {
            // LIMIT 1 : certains comptes ont un doublon hub.users pour le même username
            // (variantes de casse) — sans ça, la sous-requête scalaire lève "more than
            // one row returned by a subquery used as an expression".
            conditions.push(`t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE technician_id = (SELECT id FROM hub.users WHERE LOWER(username) = LOWER($${idx++}) LIMIT 1))`);
            params.push(filters.my_username);
        }
        if (filters.requester_email) {
            conditions.push(`${REQUESTER_EMAIL_EXPR} = LOWER($${idx++})`);
            params.push(String(filters.requester_email).trim());
        } else if (filters.requester_name || filters.requester_login) {
            // Compte AD sans attribut mail : impossible de filtrer par e-mail.
            // On retombe sur le nom complet (tous les jetons doivent être
            // présents, ordre indifférent) ou sur le login AD (égalité stricte),
            // ce qui couvre aussi les tickets saisis sous forme de login.
            const alternatives = [];
            const login = String(filters.requester_login || '').trim().toLowerCase();
            if (login) {
                alternatives.push(`LOWER(t.requester_name) = $${idx}`);
                params.push(login); idx++;
                alternatives.push(`${REQUESTER_LOCAL_EXPR} = $${idx}`);
                params.push(login); idx++;
            }
            const tokens = tokenizeRequesterName(filters.requester_name);
            if (tokens.length) {
                alternatives.push(tokens.map(tok => {
                    const p = `%${tok}%`;
                    const clause = `(${REQUESTER_NAME_EXPR} LIKE $${idx} OR ${REQUESTER_LOCAL_EXPR} LIKE $${idx})`;
                    params.push(p); idx++;
                    return clause;
                }).join(' AND '));
            }
            if (alternatives.length) conditions.push(`(${alternatives.join(' OR ')})`);
        }
        if (filters.exclude_id) {
            conditions.push(`t.glpi_id != $${idx++}`);
            params.push(parseInt(filters.exclude_id));
        }
        if (filters.unassigned) {
            conditions.push(`t.glpi_id NOT IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE technician_id IS NOT NULL)`);
        }
        if (filters.vip) {
            conditions.push('t.is_vip = true');
        }
        if (filters.category_id === 'none' || filters.no_category === '1' || filters.no_category === 'true') {
            // "Sans catégorie" : aucun rattachement de catégorie
            conditions.push(`t.category_id IS NULL`);
        } else if (filters.category_id) {
            conditions.push(`t.category_id = $${idx++}`);
            params.push(parseInt(filters.category_id));
        }
        if (filters.subcategory_id) {
            conditions.push(`t.subcategory_id = $${idx++}`);
            params.push(parseInt(filters.subcategory_id));
        }
        if (filters.software_id) {
            conditions.push(`t.software_id = $${idx++}`);
            params.push(parseInt(filters.software_id));
        }
        if (filters.favorites && user) {
            conditions.push(`t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_favorites WHERE user_id = $${idx++})`);
            params.push(user.id);
        }
        if (filters.sla_breached) {
            // Sous-requête autonome : le CTE n'a pas besoin du LEFT JOIN tsla complexe.
            conditions.push(`t.glpi_id IN (SELECT ts2.ticket_id FROM hub_tickets.ticket_sla ts2 JOIN hub_tickets.sla_definitions sd2 ON ts2.sla_definition_id = sd2.id AND sd2.is_active = true WHERE ts2.sla_status IN ('warning', 'breached'))`);
        }
        // Tickets résolus un jour donné (YYYY-MM-DD, heure de Paris : date_solved
        // est un timestamp naïf en heure de Paris). Rejetés (8) exclus.
        if (filters.solved_on && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.solved_on))) {
            conditions.push(`t.date_solved::date = $${idx++}::date AND COALESCE(t.status, 0) <> 8`);
            params.push(String(filters.solved_on));
        }
        if (filters.date_from) {
            conditions.push(`t.date_creation >= $${idx++}`);
            params.push(filters.date_from);
        }
        if (filters.date_to) {
            conditions.push(`t.date_creation <= $${idx++}`);
            params.push(filters.date_to);
        }
        if (filters.is_live === 'true' || filters.is_live === '1') {
            conditions.push(`t.is_live = true`);
        } else if (filters.is_live === 'false' || filters.is_live === '0') {
            conditions.push(`t.is_live IS NOT TRUE`);
        }

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

        const allowedSorts = ['priority', 'date_creation', 'date_mod', 'date_solved', 'date_closed', 'status', 'type', 'importance'];
        let sortCol = pagination.sort;
        let sortExpr;
        if (sortCol === 'importance') {
            sortExpr = '(COALESCE(t.impact, 0) + COALESCE(t.priority, 0) + CASE WHEN t.is_vip THEN 2 ELSE 0 END)';
        } else if (allowedSorts.includes(sortCol)) {
            sortExpr = `t.${sortCol}`;
        } else {
            sortExpr = 't.date_creation';
        }
        const sortDir = pagination.order === 'asc' ? 'ASC' : 'DESC';
        // « Résolu » / « Fermé » : on trie UNIQUEMENT sur cette date — aucun critère
        // secondaire (le nom du technicien affiché sous la date ne doit pas peser).
        // Ces colonnes sont vides pour les tickets encore ouverts : on les renvoie en
        // fin de liste dans les deux sens (par défaut Postgres les mettrait en tête en DESC).
        const sortClause = (sortCol === 'date_solved' || sortCol === 'date_closed')
            ? `t.${sortCol} ${sortDir} NULLS LAST`
            : `${sortExpr} ${sortDir}`;

        // COUNT : requête légère sur hub_tickets.tickets uniquement (indexes seuls).
        // Le LEFT JOIN tsla n'est plus nécessaire car sla_breached est désormais une sous-requête.
        const countSql = `SELECT COUNT(*) as total FROM hub_tickets.tickets t ${where}`;
        const totalResult = await pgDb.get(countSql, params);
        const total = parseInt(totalResult?.total || 0);

        const offset = (pagination.page - 1) * pagination.limit;
        // CTE two-pass : 1) récupère les N IDs avec indexes (rapide),
        // 2) enrichit seulement ces N lignes avec BASE_SELECT (sous-requêtes × 25 au lieu de × total).
        const cte = `WITH page_ids AS (
          SELECT t.glpi_id FROM hub_tickets.tickets t
          ${where}
          ORDER BY ${sortClause}
          LIMIT $${idx++} OFFSET $${idx++}
        )`;
        params.push(pagination.limit, offset);
        const idWhere = `WHERE t.glpi_id IN (SELECT glpi_id FROM page_ids)`;
        const selectBlock = pagination.lite ? LITE_BASE_SELECT : BASE_SELECT;
        const sql = `${cte} ${selectBlock} ${idWhere} ORDER BY ${sortClause}`;

        const rows = await pgDb.all(sql, params);

        return {
            data: rows.map(normalizeTicketDates),
            pagination: {
                page: pagination.page,
                limit: pagination.limit,
                total,
                totalPages: Math.ceil(total / pagination.limit),
            }
        };
    },

    async findBatchDetails(ids) {
        if (!ids || ids.length === 0) return [];
        const { rows } = await pool.query(`
            SELECT
                t.glpi_id,
                tgm_sub.bundle_members,
                problem_sub.problem_linked_tickets,
                (SELECT h2.comment FROM hub_tickets.ticket_history h2
                 WHERE h2.ticket_id = t.glpi_id AND h2.action = 'status_changed' AND h2.new_value = '4'
                 ORDER BY h2.created_at DESC LIMIT 1) AS waiting_reason,
                (SELECT COUNT(*) FROM hub_tickets.ticket_history h WHERE h.ticket_id = t.glpi_id) AS history_count,
                (SELECT COUNT(*) FROM hub_tickets.observers o WHERE o.ticket_id = t.glpi_id AND o.is_active = 1) AS observer_count,
                (SELECT COUNT(*) FROM hub_tickets.ticket_followups tf WHERE tf.ticket_id = t.glpi_id) AS followups_count,
                (SELECT COUNT(*) FROM (
                     SELECT 1 FROM hub.user_tasks ut
                     WHERE ut.context_source = 'ticket' AND ut.context_id = t.glpi_id AND ut.statut NOT IN ('terminé', 'sans_objet')
                     GROUP BY COALESCE('team-' || ut.team_group_id::text, 'id-' || ut.id::text)
                 ) utc) AS tasks_count,
                COALESCE(calls.calls_count, 0) AS calls_count,
                calls.last_call_name, calls.last_call_number, calls.last_call_at,
                resolved.resolved_by_name, resolved.resolved_by_system,
                closed.closed_by_name, closed.closed_by_system
            FROM hub_tickets.tickets t
            LEFT JOIN LATERAL (
                SELECT COUNT(*)::int AS calls_count,
                       (array_agg(h_call.metadata ->> 'called_name' ORDER BY h_call.created_at DESC))[1] AS last_call_name,
                       (array_agg(h_call.metadata ->> 'called_number' ORDER BY h_call.created_at DESC))[1] AS last_call_number,
                       MAX(h_call.created_at) AS last_call_at
                  FROM hub_tickets.ticket_history h_call
                 WHERE h_call.ticket_id = t.glpi_id AND h_call.action = 'call_logged'
            ) calls ON true
            LEFT JOIN LATERAL (
                SELECT (
                    SELECT COALESCE(json_agg(json_build_object(
                        'ticket_id', m.ticket_id, 'title', mt.title, 'status', mt.status,
                        'priority', mt.priority, 'type', mt.type, 'date_creation', mt.date_creation,
                        'impact', mt.impact, 'source', mt.source
                    )), '[]'::json)
                    FROM hub_tickets.ticket_group_members m
                    JOIN hub_tickets.tickets mt ON mt.glpi_id = m.ticket_id
                    WHERE m.group_id = tgm.group_id AND m.ticket_id != tgm.ticket_id
                ) AS bundle_members
                FROM hub_tickets.ticket_group_members tgm
                WHERE tgm.ticket_id = t.glpi_id
                LIMIT 1
            ) tgm_sub ON true
            LEFT JOIN LATERAL (
                SELECT COALESCE(json_agg(json_build_object(
                    'ticket_id', m.ticket_id, 'title', mt.title, 'status', mt.status,
                    'priority', mt.priority, 'type', mt.type, 'date_creation', mt.date_creation,
                    'impact', mt.impact, 'source', mt.source
                )), '[]'::json) AS problem_linked_tickets
                FROM hub_tickets.ticket_groups tg
                JOIN hub_tickets.ticket_group_members m ON m.group_id = tg.id
                JOIN hub_tickets.tickets mt ON mt.glpi_id = m.ticket_id
                WHERE tg.problem_ticket_id = t.glpi_id
            ) problem_sub ON true AND t.type = '3'${RESOLVED_AUTHOR_JOIN}${CLOSED_AUTHOR_JOIN}
            WHERE t.glpi_id = ANY($1::int[])
        `, [ids]);
        return rows.map(t => ({
            ...t,
            bundle_members: Array.isArray(t.bundle_members)
                ? t.bundle_members.map(m => (m && m.date_creation !== undefined
                    ? { ...m, date_creation: naiveDbTimestampToUtcIso(m.date_creation) } : m))
                : t.bundle_members,
            problem_linked_tickets: Array.isArray(t.problem_linked_tickets)
                ? t.problem_linked_tickets.map(m => (m && m.date_creation !== undefined
                    ? { ...m, date_creation: naiveDbTimestampToUtcIso(m.date_creation) } : m))
                : t.problem_linked_tickets,
        }));
    },

    async create(data) {
        // Check for duplicate: same title + requester within 2 minutes
        // date_creation est naïf en heure de Paris : comparer à NOW() (UTC) élargissait
        // la fenêtre de 1 h en hiver / 2 h en été et provoquait de faux doublons.
        // Un ticket « déjà résolu » est souvent créé après coup (parfois en série pour
        // documentation) : la détection de doublon à 2 minutes ne s'applique pas.
        if (!data.already_resolved && data.title && data.requester_email) {
            const dup = await pgDb.get(
                `SELECT glpi_id FROM hub_tickets.tickets WHERE title = $1 AND requester_email_22 = $2 AND date_creation > $3::timestamp - INTERVAL '2 minutes' LIMIT 1`,
                [data.title, data.requester_email, toParisSql()]
            );
            if (dup) {
                console.log('[TICKET] Duplicate detected: title=%s email=%s existing_id=%d', data.title, data.requester_email, dup.glpi_id);
                return dup.glpi_id;
            }
        }

        // Atomic ID generation using sequence
        const seqResult = await pgDb.get(`SELECT nextval('hub_tickets.ticket_id_seq') as next_id`);
        const id = seqResult.next_id;

        await pgDb.run(`
            INSERT INTO hub_tickets.tickets
                (glpi_id, title, content, status, priority, urgency, impact,
                 type, category, date_creation, date_mod, date_solved, source,
                 requester_name, requester_email_22, location, solution, is_vip,
                 resolution_method, knowledge_article, category_id, subcategory_id, software_id,
                 requester_phone, time_spent_seconds)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $23, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $24)
        `, [
            id, data.title, data.content || '', data.status || 1,
            data.priority || 3, data.urgency || 3, data.impact || 2,
            String(data.type || 1), data.category || '',
            data.date_creation ? toDbParisTimestamp(data.date_creation) : toParisSql(), data.source || 'hub',
            data.requester_name || '', data.requester_email || '',
            data.location || '', data.solution || '', !!data.is_vip,
            data.resolution_method || null, data.knowledge_article || null,
            data.category_id || null, data.subcategory_id || null, data.software_id || null,
            data.requester_phone || null,
            data.date_solved ? toDbParisTimestamp(data.date_solved) : null,
            data.time_spent_seconds != null ? data.time_spent_seconds : null
        ]);

        return id;
    },

    async update(id, data) {
        const fields = [];
        const params = [];
        let idx = 1;

        for (const key of ['title', 'content', 'priority', 'urgency', 'impact', 'type', 'category', 'location', 'solution', 'is_vip', 'resolution_method', 'knowledge_article', 'category_id', 'subcategory_id', 'software_id', 'requester_name', 'requester_email_22', 'email_alt', 'requester_phone', 'time_spent_seconds']) {
            if (data[key] !== undefined) {
                fields.push(`${key} = $${idx++}`);
                params.push(data[key]);
            }
        }
        if (data.status !== undefined) {
            fields.push(`status = $${idx++}`);
            params.push(data.status);
        }

        fields.push(`date_mod = $${idx++}`);
        params.push(toParisSql());

        // Les dates de résolution / clôture sont calculées par l'appelant
        // lorsqu'il rejoue un événement daté (clôture automatique rétroactive) :
        // une valeur explicite prime sur l'horodatage du jour.
        if (data.date_solved !== undefined) {
            fields.push(`date_solved = $${idx++}`);
            params.push(toDbParisTimestamp(data.date_solved));
        } else if (data.status === 5) {
            fields.push(`date_solved = $${idx++}`);
            params.push(toParisSql());
        }
        if (data.date_closed !== undefined) {
            fields.push(`date_closed = $${idx++}`);
            params.push(toDbParisTimestamp(data.date_closed));
        } else if (data.status === 6) {
            fields.push(`date_closed = $${idx++}`);
            params.push(toParisSql());
        }

        if (fields.length === 0) return;

        params.push(id);
        await pgDb.run(
            `UPDATE hub_tickets.tickets SET ${fields.join(', ')} WHERE glpi_id = $${idx}`,
            params
        );

        // Ticket résolu/clos → demande liée (rencontres budgétaires) en « terminé »
        // + commentaire de clôture reporté dans son suivi. Jamais bloquant.
        if (data.status === 5 || data.status === 6) {
            try { await require('../../rencontres/ticket-sync').syncDemandeFromTicket(id); }
            catch (e) { console.error('[TICKET] sync demande rencontres:', e.message); }
        }
    },

    async softDelete(id) {
        await pgDb.run(
            `UPDATE hub_tickets.tickets SET status = 8, date_mod = $1 WHERE glpi_id = $2`,
            [toParisSql(), id]
        );
    },

    // ── Auto-fermeture des tickets résolus ─────────────────────────────────
    // Un ticket « résolu » (statut 5) porte sa date de résolution dans
    // date_solved. Cette date peut disparaître : la resynchronisation GLPI
    // écrase la ligne du ticket avec les valeurs du miroir GLPI (dont
    // date_solved vide et un statut qui n'est pas 5/6/7) — le ticket reste
    // alors au statut 5 sans date, donc jamais éligible à la clôture.
    //
    // L'historique du ticket, lui, n'est jamais écrasé : il conserve le
    // moment réel de la résolution (action « solved » ou passage au statut 5).
    // On s'en sert pour restaurer les dates manquantes.
    //
    // Attention aux fuseaux : ticket_history.created_at est un timestamptz
    // (instant exact) et tickets.date_* des timestamps naïfs en heure de Paris.
    // « AT TIME ZONE 'Europe/Paris' » sur un timestamptz donne le timestamp
    // naïf correspondant, directement comparable aux dates des tickets.
    async repairMissingResolvedDates() {
        const { rows } = await pool.query(`
            UPDATE hub_tickets.tickets t
               SET date_solved = src.resolved_at
              FROM (
                    SELECT t2.glpi_id,
                           COALESCE(hs.solved_at, h5.st5_at) AT TIME ZONE 'Europe/Paris' AS resolved_at
                      FROM hub_tickets.tickets t2
                      LEFT JOIN LATERAL (
                          SELECT max(h.created_at) AS solved_at
                            FROM hub_tickets.ticket_history h
                           WHERE h.ticket_id = t2.glpi_id AND h.action = 'solved'
                      ) hs ON true
                      LEFT JOIN LATERAL (
                          SELECT max(h.created_at) AS st5_at
                            FROM hub_tickets.ticket_history h
                           WHERE h.ticket_id = t2.glpi_id
                             AND h.action = 'status_changed'
                             AND h.field_name = 'status' AND h.new_value = '5'
                      ) h5 ON true
                     WHERE t2.status = 5 AND t2.date_solved IS NULL
                   ) src
             WHERE t.glpi_id = src.glpi_id AND src.resolved_at IS NOT NULL
            RETURNING t.glpi_id, t.date_solved
        `);
        return rows;
    },

    /**
     * Tickets résolus depuis plus de `days` jours, avec la date de clôture
     * théorique (date de résolution + délai), plafonnée à maintenant.
     *
     * La date de résolution retenue est, par ordre de préférence :
     *   1. tickets.date_solved            (date canonique)
     *   2. historique « solved »          (résolution faite dans l'application)
     *   3. historique « passage en 5 »
     *   4. tickets.date_mod               (dernière modification de la fiche)
     *
     * Les dates sont renvoyées en chaînes (et non en objets Date) pour éviter
     * toute conversion implicite par le pilote : elles sont stockées en heure
     * de Paris (due_at) et en UTC (due_at_utc, pour l'historique).
     */
    async findResolvedTicketsToClose(days) {
        const { rows } = await pool.query(`
            SELECT s.glpi_id,
                   to_char(s.resolved_at, 'YYYY-MM-DD HH24:MI:SS') AS resolved_at,
                   to_char(s.due_at,        'YYYY-MM-DD HH24:MI:SS') AS due_at,
                   to_char((s.due_at AT TIME ZONE 'Europe/Paris'), 'YYYY-MM-DD HH24:MI:SS') || '+00' AS due_at_utc
              FROM (
                    SELECT t.glpi_id,
                           COALESCE(t.date_solved,
                                    hs.solved_at AT TIME ZONE 'Europe/Paris',
                                    h5.st5_at   AT TIME ZONE 'Europe/Paris',
                                    t.date_mod) AS resolved_at,
                           LEAST(COALESCE(t.date_solved,
                                          hs.solved_at AT TIME ZONE 'Europe/Paris',
                                          h5.st5_at   AT TIME ZONE 'Europe/Paris',
                                          t.date_mod)
                                 + ($1 * INTERVAL '1 day'),
                                 (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')) AS due_at
                      FROM hub_tickets.tickets t
                      LEFT JOIN LATERAL (
                          SELECT max(h.created_at) AS solved_at
                            FROM hub_tickets.ticket_history h
                           WHERE h.ticket_id = t.glpi_id AND h.action = 'solved'
                      ) hs ON true
                      LEFT JOIN LATERAL (
                          SELECT max(h.created_at) AS st5_at
                            FROM hub_tickets.ticket_history h
                           WHERE h.ticket_id = t.glpi_id
                             AND h.action = 'status_changed'
                             AND h.field_name = 'status' AND h.new_value = '5'
                      ) h5 ON true
                     WHERE t.status = 5
                   ) s
             WHERE s.resolved_at IS NOT NULL
               AND s.resolved_at < (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris') - ($1 * INTERVAL '1 day')
             ORDER BY s.resolved_at
        `, [days]);
        return rows;
    },

    async getDashboardStats(filters = {}) {
        // Construit un WHERE optionnel à partir des mêmes filtres que la liste.
        const esc = (v) => String(v).replace(/'/g, "''");
        const conds = [];
        if (filters.category_id === 'none') {
            conds.push(`t.category_id IS NULL`);
        } else if (filters.category_id) {
            conds.push(`t.category_id = ${parseInt(filters.category_id, 10)}`);
        }
        if (filters.subcategory_id) conds.push(`t.subcategory_id = ${parseInt(filters.subcategory_id, 10)}`);
        if (filters.software_id) conds.push(`t.software_id = ${parseInt(filters.software_id, 10)}`);
        if (filters.group_id) conds.push(`t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE group_id = ${parseInt(filters.group_id, 10)})`);
        if (filters.technician_id) conds.push(`t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE technician_id = ${parseInt(filters.technician_id, 10)})`);
        if (filters.requester_email) {
            conds.push(`${REQUESTER_EMAIL_EXPR} = LOWER('${esc(String(filters.requester_email).trim())}')`);
        } else if (filters.requester_name || filters.requester_login) {
            // Même repli que findAll (cf. tokenizeRequesterName) : les KPI
            // filtrées doivent suivre exactement le même périmètre que la liste.
            const alternatives = [];
            const login = String(filters.requester_login || '').trim().toLowerCase();
            if (login) {
                alternatives.push(`LOWER(t.requester_name) = '${esc(login)}'`);
                alternatives.push(`${REQUESTER_LOCAL_EXPR} = '${esc(login)}'`);
            }
            const tokens = tokenizeRequesterName(filters.requester_name);
            if (tokens.length) {
                alternatives.push(tokens.map(tok => {
                    const p = `%${esc(tok)}%`;
                    return `(${REQUESTER_NAME_EXPR} LIKE '${p}' OR ${REQUESTER_LOCAL_EXPR} LIKE '${p}')`;
                }).join(' AND '));
            }
            if (alternatives.length) conds.push(`(${alternatives.join(' OR ')})`);
        }
        if (filters.search) {
            const s = esc(filters.search);
            conds.push(`(t.title ILIKE '%${s}%' OR CAST(t.glpi_id AS TEXT) ILIKE '%${s}%')`);
        }
        const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
        const stats = await pgDb.get(`
            SELECT
                COUNT(*) as total,
                COUNT(*) FILTER (WHERE status = 1) as new,
                -- incident = tout nouveau ticket qui n'est pas une demande explicite
                -- (inclut les tickets live non classés, type NULL) → inc + dem = new
                COUNT(*) FILTER (WHERE status = 1 AND type::text IS DISTINCT FROM '2') as new_incident,
                COUNT(*) FILTER (WHERE status = 1 AND type::text = '2') as new_request,
                COUNT(*) FILTER (WHERE status IN (1,2,3)) as open,
                COUNT(*) FILTER (WHERE status = 5) as resolved,
                COUNT(*) FILTER (WHERE status = 6) as closed,
                COUNT(*) FILTER (WHERE status IN (2,3)) as in_progress,
                COUNT(*) FILTER (WHERE priority = 5 AND status IN (1,2,3)) as critical_open,
                COUNT(*) FILTER (WHERE status = 4) as waiting,
                COUNT(*) FILTER (WHERE type::text = '1') as total_incident,
                COUNT(*) FILTER (WHERE type::text = '2') as total_request,
                COUNT(*) FILTER (WHERE status IN (1,2,3) AND type::text = '1') as open_incident,
                COUNT(*) FILTER (WHERE status IN (1,2,3) AND type::text = '2') as open_request,
                COUNT(*) FILTER (WHERE status IN (2,3) AND type::text = '1') as in_progress_incident,
                COUNT(*) FILTER (WHERE status IN (2,3) AND type::text = '2') as in_progress_request,
                COUNT(*) FILTER (WHERE status = 4 AND type::text = '1') as waiting_incident,
                COUNT(*) FILTER (WHERE status = 4 AND type::text = '2') as waiting_request,
                COUNT(*) FILTER (WHERE priority = 5 AND status IN (1,2,3) AND type::text = '1') as critical_incident,
                COUNT(*) FILTER (WHERE priority = 5 AND status IN (1,2,3) AND type::text = '2') as critical_request,
                COUNT(*) FILTER (WHERE status = 5 AND type::text = '1') as resolved_incident,
                COUNT(*) FILTER (WHERE status = 5 AND type::text = '2') as resolved_request,
                COUNT(*) FILTER (WHERE status = 6 AND type::text = '1') as closed_incident,
                COUNT(*) FILTER (WHERE status = 6 AND type::text = '2') as closed_request,
                COUNT(*) FILTER (WHERE is_vip = true) as vip_total,
                COUNT(*) FILTER (WHERE type::text = '3' AND status IN (1,2,3,4,5)) as problems,
                COUNT(*) FILTER (WHERE tsla.sla_status = 'breached' AND tsla.sla_definition_id IN (SELECT id FROM hub_tickets.sla_definitions WHERE is_active = true)) as sla_breached,
                COUNT(*) FILTER (WHERE tsla.sla_status = 'warning' AND tsla.sla_definition_id IN (SELECT id FROM hub_tickets.sla_definitions WHERE is_active = true)) as sla_warning
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_sla tsla ON tsla.ticket_id = t.glpi_id
            ${whereClause}
        `);
        return stats;
    },

    async getMyStats(username) {
        return pgDb.get(`
            SELECT
                COUNT(*) as total,
                COUNT(*) FILTER (WHERE t.status IN (1,2,3)) as active,
                COUNT(*) FILTER (WHERE t.status IN (2,3)) as in_progress,
                COUNT(*) FILTER (WHERE t.status = 4) as waiting,
                COUNT(*) FILTER (WHERE t.priority = 5 AND t.status IN (1,2,3)) as critical
            FROM hub_tickets.tickets t
            JOIN hub_tickets.ticket_assignments ta ON t.glpi_id = ta.ticket_id
            WHERE ta.technician_id = (SELECT id FROM hub.users WHERE LOWER(username) = LOWER($1) LIMIT 1)
        `, [username]);
    },

    async getDashboardUserCounts(user, options = {}) {
        const requesterEmail = user?.email || '';
        const username = user?.username || '';
        // Statuts inclus dans les compteurs : alignés sur les toggles "clos & résolus" /
        // "rejetés" de la liste, pour que les badges des boutons de filtre correspondent
        // à ce que la liste affiche réellement une fois le filtre cliqué.
        const statusIn = [1, 2, 3, 4];
        if (options.showResolved) statusIn.push(5, 6);
        if (options.showRejected) statusIn.push(8);
        // COUNT(DISTINCT t.glpi_id) : le LEFT JOIN sur ticket_assignments duplique les
        // lignes (un ticket peut avoir plusieurs assignations) ; sans DISTINCT, les
        // compteurs sont gonflés et incohérents avec la liste filtrée.
        return pgDb.get(`
            SELECT
                COUNT(DISTINCT t.glpi_id) FILTER (WHERE ta.technician_id = (SELECT id FROM hub.users WHERE LOWER(username) = LOWER($1) LIMIT 1)) as assigned_to_me,
                COUNT(DISTINCT t.glpi_id) FILTER (WHERE LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22)) = LOWER($2)) as requested_by_me,
                COUNT(DISTINCT t.glpi_id) FILTER (WHERE t.is_vip = true) as vip
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_assignments ta ON t.glpi_id = ta.ticket_id
            WHERE t.status IN (${statusIn.join(',')})
        `, [username, requesterEmail]);
    },

    async getTimeStats() {
        // L'attente est reconstruite depuis ticket_history (mêmes règles que la
        // série journalière) : cumul des intervalles en statut 4, intervalle en
        // cours inclus. La moyenne ne porte que sur les tickets actifs ayant
        // déjà attendu (dénominateur = tickets avec au moins un passage en 4).
        // La colonne tickets.total_waiting_seconds n'est pas utilisée ici : elle
        // n'est renseignée que pour une poignée de tickets (à la sortie du
        // statut 4) et ignore l'attente en cours.
        return pgDb.get(`
            WITH ${WAITING_TOTALS_CTE}
            SELECT
                COALESCE(AVG(w.wait_s)
                         FILTER (WHERE t.status IN (1,2,3,4)
                                   AND w.wait_s IS NOT NULL), 0)::integer as avg_waiting_seconds_active,
                COALESCE(
                    AVG(
                        COALESCE(
                            NULLIF(t.time_spent_seconds, 0),
                            EXTRACT(EPOCH FROM (
                                COALESCE(t.date_solved, (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris'))
                                - t.date_creation
                            )) - COALESCE(t.total_waiting_seconds, 0)
                        )
                    ) FILTER (WHERE t.date_creation IS NOT NULL), 0
                )::integer as avg_active_seconds_resolved_week,
                COALESCE(
                    AVG(
                        EXTRACT(EPOCH FROM ((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris') - t.date_creation))
                    ) FILTER (WHERE t.status IN (1,2,3) AND t.date_creation IS NOT NULL), 0
                )::integer as avg_age_open_seconds
            FROM hub_tickets.tickets t
            LEFT JOIN waits w ON w.ticket_id = t.glpi_id
            WHERE t.status IN (1,2,3,4,5)
        `);
    },

    async getResolvedWeekTimeStats() {
        return pgDb.get(`
            SELECT
                COUNT(*) as resolved_count,
                COALESCE(
                    AVG(
                        COALESCE(
                            NULLIF(time_spent_seconds, 0),
                            EXTRACT(EPOCH FROM (
                                COALESCE(date_solved, date_closed, (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris'))
                                - date_creation
                            )) - COALESCE(total_waiting_seconds, 0)
                        )
                    ) FILTER (WHERE date_creation IS NOT NULL), 0
                )::integer as avg_active_seconds_week
            FROM hub_tickets.tickets
            WHERE status = 5
              AND date_solved >= DATE_TRUNC('week', CURRENT_TIMESTAMP)::date
        `);
    },

    async saveKpiSnapshot(data) {
        await pool.query(`
            INSERT INTO hub_tickets.kpi_history (
                snapshot_date, total, open, new, in_progress, waiting, critical_open,
                resolved, closed, problems, vip_total, open_incident, open_request,
                avg_age_open_seconds, avg_waiting_seconds_active,
                avg_active_seconds_week, resolved_week_count
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
            ON CONFLICT (snapshot_date) DO UPDATE SET
                total = EXCLUDED.total,
                open = EXCLUDED.open,
                new = EXCLUDED.new,
                in_progress = EXCLUDED.in_progress,
                waiting = EXCLUDED.waiting,
                critical_open = EXCLUDED.critical_open,
                resolved = EXCLUDED.resolved,
                closed = EXCLUDED.closed,
                problems = EXCLUDED.problems,
                vip_total = EXCLUDED.vip_total,
                open_incident = EXCLUDED.open_incident,
                open_request = EXCLUDED.open_request,
                avg_age_open_seconds = EXCLUDED.avg_age_open_seconds,
                avg_waiting_seconds_active = EXCLUDED.avg_waiting_seconds_active,
                avg_active_seconds_week = EXCLUDED.avg_active_seconds_week,
                resolved_week_count = EXCLUDED.resolved_week_count
        `, [
            data.snapshot_date,
            data.total || 0, data.open || 0, data.new || 0, data.in_progress || 0, data.waiting || 0,
            data.critical_open || 0, data.resolved || 0, data.closed || 0, data.problems || 0, data.vip_total || 0,
            data.open_incident || 0, data.open_request || 0,
            data.avg_age_open_seconds || 0, data.avg_waiting_seconds_active || 0,
            data.avg_active_seconds_week || 0, data.resolved_week_count || 0,
        ]);
    },

    // ── Série journalière (source de vérité des KPI) ─────────────────────────
    // Recalculée à la volée : la table kpi_history n'était alimentée que par un
    // cron nocturne qui ne se déclenchait pas (table restée vide).
    async getDailyTicketSeries(days = 60) {
        const now = Date.now();
        if (dailySeriesCache && dailySeriesCache.at > now - DAILY_SERIES_TTL_MS) {
            const rows = dailySeriesCache.rows;
            return rows.slice(Math.max(0, rows.length - days));
        }
        // Le plan de reconstruction est estimé « coûteux » par PostgreSQL (les
        // cardinalités des CTE sont pessimistes : generate_series est toujours
        // estimé à 1 000 lignes) : la compilation JIT des expressions, alors
        // déclenchée, coûte à elle seule plus d'une seconde pour un gain nul
        // (2 500 ms → 180 ms). On la désactive pour cette seule requête.
        const client = await pool.connect();
        let rows;
        try {
            await client.query('BEGIN');
            await client.query('SET LOCAL jit = off');
            const res = await client.query(DAILY_SERIES_SQL, [DAILY_SERIES_WINDOW]);
            rows = res.rows;
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }
        dailySeriesCache = { at: now, rows };
        return rows.slice(Math.max(0, rows.length - days));
    },

    async getKpiHistory(days = 30) {
        return this.getDailyTicketSeries(days);
    },

    async backfillKpiHistory(days = 30) {
        // Persiste la série recalculée dans kpi_history (cache pour les
        // consommateurs SQL directs et l'admin). Les colonnes absentes de la
        // table sont ignorées ; « new » est ajouté par la migration.
        const rows = await this.getDailyTicketSeries(days);
        if (!rows.length) return 0;
        const payload = rows.map(r => ({
            snapshot_date: r.snapshot_date,
            total: r.total, open: r.open, new: r.new,
            in_progress: r.in_progress, waiting: r.waiting,
            critical_open: r.critical_open, resolved: r.resolved, closed: r.closed,
            problems: r.problems, vip_total: r.vip_total,
            open_incident: r.open_incident, open_request: r.open_request,
            avg_age_open_seconds: r.avg_age_open_seconds,
            avg_waiting_seconds_active: r.avg_waiting_seconds_active,
            avg_active_seconds_week: r.avg_active_seconds_week,
            resolved_week_count: r.resolved_week_count,
        }));
        await pool.query(`
            INSERT INTO hub_tickets.kpi_history (
                snapshot_date, total, open, new, in_progress, waiting, critical_open,
                resolved, closed, problems, vip_total, open_incident, open_request,
                avg_age_open_seconds, avg_waiting_seconds_active,
                avg_active_seconds_week, resolved_week_count
            )
            SELECT x.snapshot_date, x.total, x.open, x.new, x.in_progress, x.waiting, x.critical_open,
                   x.resolved, x.closed, x.problems, x.vip_total, x.open_incident, x.open_request,
                   x.avg_age_open_seconds, x.avg_waiting_seconds_active,
                   x.avg_active_seconds_week, x.resolved_week_count
            FROM jsonb_to_recordset($1::jsonb) AS x(
                snapshot_date date, total int, open int, new int, in_progress int, waiting int,
                critical_open int, resolved int, closed int, problems int, vip_total int,
                open_incident int, open_request int, avg_age_open_seconds int,
                avg_waiting_seconds_active int, avg_active_seconds_week int, resolved_week_count int)
            ON CONFLICT (snapshot_date) DO UPDATE SET
                total = EXCLUDED.total,
                open = EXCLUDED.open,
                new = EXCLUDED.new,
                in_progress = EXCLUDED.in_progress,
                waiting = EXCLUDED.waiting,
                critical_open = EXCLUDED.critical_open,
                resolved = EXCLUDED.resolved,
                closed = EXCLUDED.closed,
                problems = EXCLUDED.problems,
                vip_total = EXCLUDED.vip_total,
                open_incident = EXCLUDED.open_incident,
                open_request = EXCLUDED.open_request,
                avg_age_open_seconds = EXCLUDED.avg_age_open_seconds,
                avg_waiting_seconds_active = EXCLUDED.avg_waiting_seconds_active,
                avg_active_seconds_week = EXCLUDED.avg_active_seconds_week,
                resolved_week_count = EXCLUDED.resolved_week_count
        `, [JSON.stringify(payload)]);
        return rows.length;
    },

    async getDailyMetricsWithRollingAverage() {
        // Indicateurs « X auj. | moy 60j » des tuiles du tableau de bord.
        //
        // Les deux termes se comparent toujours le même flux (créations,
        // passages en cours, passages en attente, résolutions) : « aujourd'hui »
        // face à la moyenne journalière du même flux sur les jours ouvrés.
        //
        // Sources retenues (et pourquoi) :
        //   • créations   → tickets.date_creation       (source complète)
        //   • résolutions  → tickets.date_solved         (source complète)
        //   • en cours     → ticket_history status_changed → 3
        //   • en attente   → ticket_history status_changed → 4
        // L'ancienne version lisait « status_changed → 5 » pour les résolutions :
        // or l'application trace les résolutions en action 'solved' et jamais en
        // status_changed 5 (8 occurrences dans tout l'historique), ce qui
        // affichait « 0 résolu » même quand des tickets venaient d'être résolus.
        const series = await this.getDailyTicketSeries(DAILY_SERIES_WINDOW);
        if (!series.length) {
            return {
                today_created: 0, avg_created_60d: 0,
                today_in_progress: 0, avg_in_progress_60d: 0,
                today_waiting: 0, avg_waiting_60d: 0,
                today_resolved: 0, avg_resolved_60d: 0,
                today_closed: 0, avg_closed_60d: 0,
                biz_days_count: 0,
                window_days: DAILY_SERIES_WINDOW,
            };
        }
        // La dernière ligne de la série est « aujourd'hui » (CURRENT_DATE côté DB).
        const today = series[series.length - 1];
        const biz = series.filter(r => r.is_business_day);
        const avg = (key) => (biz.length
            ? Math.round(biz.reduce((sum, r) => sum + (r[key] || 0), 0) / biz.length)
            : 0);
        return {
            today_created: today.created_day || 0,
            avg_created_60d: avg('created_day'),
            today_in_progress: today.in_progress_day || 0,
            avg_in_progress_60d: avg('in_progress_day'),
            today_waiting: today.waiting_day || 0,
            avg_waiting_60d: avg('waiting_day'),
            today_resolved: today.resolved_day || 0,
            avg_resolved_60d: avg('resolved_day'),
            today_closed: today.closed_day || 0,
            avg_closed_60d: avg('closed_day'),
            biz_days_count: biz.length,
            // Durée de la fenêtre de référence (jours calendaires) : l'affichage
            // la présente comme une durée (« moy 2 mois ») plutôt que comme un
            // compte de jours ouvrés.
            window_days: DAILY_SERIES_WINDOW,
        };
    },

    // ── Évolution mensuelle des modes de soumission (champ « source ») ──────────
    // Les sources historiques de GLPI (texte libre) et celles de l'application (mail, hub, magapp, live) sont regroupées
    // en catégories lisibles. Tickets rejetés (statut 8) exclus ; mois sans ticket présents (valeur 0).
    async getSourceEvolution({ months = 12, group_id } = {}) {
        const n = Math.max(1, Math.min(parseInt(months, 10) || 12, 60));
        const groupId = /^\d+$/.test(String(group_id ?? '')) ? parseInt(group_id, 10) : null;
        const grpAnd = groupId ? ` AND t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE group_id = ${groupId})` : '';
        const CATS = [
            { key: 'mail_collecteur', label: 'E-mail (collecteur)', color: '#4f46e5' },
            { key: 'mail_utilisateur', label: 'E-mail (utilisateur)', color: '#a5b4fc' },
            { key: 'telephone', label: 'Téléphone', color: '#f59e0b' },
            { key: 'hub', label: 'DSI Hub', color: '#16a34a' },
            { key: 'magapp', label: 'MagApp', color: '#d946ef' },
            { key: 'chat', label: 'Chat en direct', color: '#0891b2' },
            { key: 'formulaire', label: 'Formulaire', color: '#3b82f6' },
            { key: 'direct', label: 'En direct (oral)', color: '#92400e' },
            { key: 'autres', label: 'Autres / inconnu', color: '#94a3b8' },
        ];
        const rows = await pgDb.all(`
            SELECT TO_CHAR(DATE_TRUNC('month', t.date_creation), 'YYYY-MM') AS month,
                   CASE
                     WHEN LOWER(TRIM(COALESCE(t.source, ''))) IN ('par messagerie collecteur', 'mail') THEN 'mail_collecteur'
                     WHEN LOWER(TRIM(t.source)) = 'par messagerie utilisateur' THEN 'mail_utilisateur'
                     WHEN LOWER(TRIM(t.source)) IN ('téléphone', 'telephone') THEN 'telephone'
                     WHEN LOWER(TRIM(t.source)) = 'hub' THEN 'hub'
                     WHEN LOWER(TRIM(t.source)) = 'magapp' THEN 'magapp'
                     WHEN LOWER(TRIM(t.source)) = 'live' THEN 'chat'
                     WHEN LOWER(TRIM(t.source)) IN ('formulaire', 'formcreator') THEN 'formulaire'
                     WHEN LOWER(TRIM(t.source)) = 'direct (oral)' THEN 'direct'
                     ELSE 'autres'
                   END AS cat,
                   COUNT(*)::int AS n
              FROM hub_tickets.tickets t
             WHERE t.status::int <> 8
               AND t.date_creation >= DATE_TRUNC('month', CURRENT_DATE) - ($1::int - 1) * INTERVAL '1 month'${grpAnd}
             GROUP BY 1, 2`, [n]);
        const monthList = await pgDb.all(`
            SELECT TO_CHAR(d, 'YYYY-MM') AS month, TO_CHAR(d, 'TMmon YYYY') AS label
              FROM generate_series(DATE_TRUNC('month', CURRENT_DATE) - ($1::int - 1) * INTERVAL '1 month', DATE_TRUNC('month', CURRENT_DATE), INTERVAL '1 month') d
             ORDER BY d`, [n]);
        const byMonth = new Map(monthList.map(m => [m.month, { month: m.month, label: m.label, total: 0 }]));
        const totals = {};
        for (const r of rows) {
            const m = byMonth.get(r.month);
            if (!m) continue;
            m[r.cat] = (m[r.cat] || 0) + r.n;
            m.total += r.n;
            totals[r.cat] = (totals[r.cat] || 0) + r.n;
        }
        const categories = CATS.filter(c => totals[c.key]).map(c => ({ ...c, total: totals[c.key] }));
        const data = [...byMonth.values()].map(m => { for (const c of categories) m[c.key] = m[c.key] || 0; return m; });
        return { months: n, categories, data };
    },

    /**
     * Nombre de tickets résolus un jour donné (même définition que « Résolus auj. »),
     * réparti entre le support (SSD) et les autres agents.
     *
     * Auteur de la résolution : dernière action « solved » ou passage manuel à
     * Résolu/Clos tracé dans ticket_history ; à défaut (ticket sans historique),
     * le technicien attribué. SSD = membres actifs du groupe « Support et
     * Déploiement », hors agents écartés du KPI par agent présent (chef de
     * service…). Tout le reste, auteur inconnu compris, est compté en « Autre » :
     * SSD + Autre = total.
     */
    async countResolvedOn(date) {
        const { SUPPORT_GROUP_NAME, EXCLUDED_AGENTS } = require('../services/closures-per-agent.service');
        const { rows } = await pool.query(`
            WITH sup AS (
                SELECT DISTINCT LOWER(p.username) AS u
                  FROM hub_tickets.technician_groups g
                  JOIN hub_tickets.technician_group_members m ON m.group_id = g.id
                  JOIN hub_tickets.technician_profiles p ON p.user_id = m.user_id
                 WHERE g.name = $2 AND g.is_active AND p.username IS NOT NULL
                   AND LOWER(p.username) <> ALL($3::text[])
            ),
            tk AS (
                SELECT t.glpi_id, t.type
                  FROM hub_tickets.tickets t
                 WHERE t.date_solved::date = $1::date AND COALESCE(t.status, 0) <> 8
            ),
            res AS (
                SELECT DISTINCT ON (h.ticket_id) h.ticket_id, LOWER(h.username) AS u
                  FROM hub_tickets.ticket_history h
                  JOIN tk ON tk.glpi_id = h.ticket_id
                 WHERE h.username IS NOT NULL
                   AND (h.action = 'solved' OR (h.action = 'status_changed' AND h.new_value IN ('5', '6')))
                 ORDER BY h.ticket_id, h.created_at DESC
            ),
            tech AS (
                SELECT DISTINCT ON (a.ticket_id) a.ticket_id, LOWER(u.username) AS u
                  FROM hub_tickets.ticket_assignments a
                  JOIN tk ON tk.glpi_id = a.ticket_id
                  JOIN hub.users u ON u.id = a.technician_id
                 ORDER BY a.ticket_id, a.assigned_at DESC NULLS LAST
            )
            SELECT COUNT(*)::int AS count,
                   COUNT(*) FILTER (WHERE tk.type::text = '1')::int AS incidents,
                   COUNT(*) FILTER (WHERE tk.type::text = '2')::int AS requests,
                   COUNT(*) FILTER (WHERE COALESCE(res.u, tech.u) IN (SELECT u FROM sup))::int AS ssd
              FROM tk
              LEFT JOIN res  ON res.ticket_id  = tk.glpi_id
              LEFT JOIN tech ON tech.ticket_id = tk.glpi_id`,
            [date, SUPPORT_GROUP_NAME, [...EXCLUDED_AGENTS]]);
        const row = rows[0] || {};
        const count = row.count || 0;
        const ssd = row.ssd || 0;
        return { date, count, incidents: row.incidents || 0, requests: row.requests || 0, ssd, other: count - ssd };
    },

    async getDurationBuckets() {
        const bucketSelect = `
                COUNT(*) FILTER (WHERE s < 86400)::int AS lt_1d,
                COUNT(*) FILTER (WHERE s >= 86400 AND s < 604800)::int AS d1_1w,
                COUNT(*) FILTER (WHERE s >= 604800 AND s < 2592000)::int AS w1_1m,
                COUNT(*) FILTER (WHERE s >= 2592000 AND s < 7776000)::int AS m1_3m,
                COUNT(*) FILTER (WHERE s >= 7776000)::int AS gt_3m`;
        const [age, waiting] = await Promise.all([
            // Âge des tickets ouverts : même périmètre que avg_age_open_seconds.
            pgDb.get(`
                SELECT ${bucketSelect}
                FROM (
                    SELECT EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - date_creation)) AS s
                    FROM hub_tickets.tickets
                    WHERE status IN (1,2,3) AND date_creation IS NOT NULL
                ) x
            `),
            // Attente cumulée : même périmètre que la moyenne de la tuile
            // (tickets actifs ayant déjà attendu).
            pgDb.get(`
                WITH ${WAITING_TOTALS_CTE}
                SELECT ${bucketSelect}
                FROM (
                    SELECT w.wait_s AS s
                    FROM hub_tickets.tickets t
                    JOIN waits w ON w.ticket_id = t.glpi_id
                    WHERE t.status IN (1,2,3,4)
                ) x
            `),
        ]);
        const toArray = (r) => [
            r?.lt_1d || 0, r?.d1_1w || 0, r?.w1_1m || 0, r?.m1_3m || 0, r?.gt_3m || 0,
        ];
        return { age: toArray(age), waiting: toArray(waiting) };
    },

    // ── Stats pilotage ────────────────────────────────────────
    async getTicketsStats(filters = {}) {
        // Plage de dates optionnelle (année / mois / période glissante) appliquée à tous les KPI.
        const isoDate = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s)) ? s.slice(0, 10) : null;
        const from = isoDate(filters.from);
        const to = isoDate(filters.to);
        const range = !!(from && to);
        // Filtre groupe optionnel (id numérique validé → pas d'injection)
        const groupId = /^\d+$/.test(String(filters.group_id ?? '')) ? parseInt(filters.group_id, 10) : null;
        // Conditions composables (dates validées en YYYY-MM-DD, group_id entier → pas d'injection)
        const dateAnd = range ? ` AND t.date_creation >= '${from} 00:00:00' AND t.date_creation <= '${to} 23:59:59'` : '';
        const grpAnd = groupId ? ` AND t.glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE group_id = ${groupId})` : '';
        const grpBare = groupId ? ` AND glpi_id IN (SELECT ticket_id FROM hub_tickets.ticket_assignments WHERE group_id = ${groupId})` : '';
        const filtAnd = dateAnd + grpAnd; // date + groupe (SANS exclusion des rejetés)
        // Tous les KPI excluent les tickets rejetés (statut 8), sauf la répartition/tendance par statut.
        const dcAnd = ` AND t.status::int <> 8` + filtAnd;
        const dcWhere = ` WHERE t.status::int <> 8` + filtAnd;
        // Variante date+groupe sans exclusion des rejetés (répartition par statut → compte les rejetés)
        const dcWhereDateOnly = filtAnd ? ` WHERE 1=1${filtAnd}` : '';

        const statusDist = await pgDb.all(`
            SELECT COALESCE(s.label, 'Inconnu') as name, COUNT(*)::int as value
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_status s ON t.status::integer = s.id${dcWhereDateOnly}
            GROUP BY s.label, t.status ORDER BY value DESC
        `);

        const typeDist = await pgDb.all(`
            SELECT
                CASE t.type::text
                    WHEN '1' THEN 'Incident'
                    WHEN '2' THEN 'Demande'
                    WHEN '3' THEN 'Problème'
                    ELSE 'Autre'
                END as name,
                COUNT(*)::int as value
            FROM hub_tickets.tickets t${dcWhere}
            GROUP BY t.type ORDER BY value DESC
        `);

        const priorityDist = await pgDb.all(`
            SELECT t.priority::int as priority, COUNT(*)::int as value
            FROM hub_tickets.tickets t
            WHERE t.status NOT IN ('5','6','8')${dcAnd}
            GROUP BY t.priority ORDER BY t.priority DESC
        `);

        // Tendance mensuelle :
        //  - barres = tickets CRÉÉS dans le mois, ventilés par état actuel (empilés)
        //  - ligne "resolved" = tickets RÉSOLUS/CLÔTURÉS dans le mois (par date_solved),
        //    indépendant des créations (peut dépasser le nombre de créations).
        const monthlyTrend = await pgDb.all(`
            WITH months AS (
                SELECT TO_CHAR(d, 'YYYY-MM') AS month, TO_CHAR(d, 'Mon YYYY') AS label
                FROM generate_series(
                    DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months',
                    DATE_TRUNC('month', CURRENT_DATE),
                    INTERVAL '1 month'
                ) d
            ),
            created AS (
                SELECT TO_CHAR(DATE_TRUNC('month', date_creation), 'YYYY-MM') AS month,
                    COUNT(*)::int AS created,
                    COUNT(*) FILTER (WHERE status::int = 1)::int      AS nouveau,
                    COUNT(*) FILTER (WHERE status::int IN (2,3))::int AS en_cours,
                    COUNT(*) FILTER (WHERE status::int = 4)::int      AS en_attente,
                    COUNT(*) FILTER (WHERE status::int = 5)::int      AS resolu,
                    COUNT(*) FILTER (WHERE status::int = 6)::int      AS clos,
                    COUNT(*) FILTER (WHERE status::int = 8)::int      AS rejete
                FROM hub_tickets.tickets
                WHERE date_creation >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months'${grpBare}
                GROUP BY 1
            ),
            solved AS (
                SELECT TO_CHAR(DATE_TRUNC('month', date_solved), 'YYYY-MM') AS month,
                    COUNT(*)::int AS resolved
                FROM hub_tickets.tickets
                WHERE date_solved IS NOT NULL AND status::int IN (5,6)
                  AND date_solved >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months'${grpBare}
                GROUP BY 1
            )
            SELECT m.month, m.label,
                COALESCE(c.created, 0)    AS created,
                COALESCE(c.nouveau, 0)    AS nouveau,
                COALESCE(c.en_cours, 0)   AS en_cours,
                COALESCE(c.en_attente, 0) AS en_attente,
                COALESCE(c.resolu, 0)     AS resolu,
                COALESCE(c.clos, 0)       AS clos,
                COALESCE(c.rejete, 0)     AS rejete,
                COALESCE(s.resolved, 0)   AS resolved
            FROM months m
            LEFT JOIN created c ON c.month = m.month
            LEFT JOIN solved s ON s.month = m.month
            ORDER BY m.month ASC
        `);

        const weeklyCreated = await pgDb.all(`
            SELECT
                DATE_TRUNC('week', t.date_creation)::date as week_start,
                COUNT(*)::int as count
            FROM hub_tickets.tickets t
            WHERE t.date_creation >= CURRENT_DATE - INTERVAL '90 days' AND t.status::int <> 8
            GROUP BY DATE_TRUNC('week', t.date_creation)
            ORDER BY week_start ASC
        `);

        const categoryDist = await pgDb.all(`
            SELECT
                COALESCE(c.full_path, c.name, 'Sans catégorie') as name,
                COUNT(*)::int as count
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_categories c ON t.category_id = c.id${dcWhere}
            GROUP BY c.full_path, c.name ORDER BY count DESC LIMIT 15
        `);

        // Répartition par groupe assigné (toute ligne d'assignation avec un groupe)
        const groupDist = await pgDb.all(`
            SELECT g.id as group_id, g.name, COUNT(DISTINCT t.glpi_id)::int as count
            FROM hub_tickets.ticket_assignments ta
            JOIN hub_tickets.technician_groups g ON ta.group_id = g.id
            JOIN hub_tickets.tickets t ON ta.ticket_id = t.glpi_id
            WHERE 1=1${dcAnd}
            GROUP BY g.id, g.name
            ORDER BY count DESC
        `);

        const topRequesters = await pgDb.all(`
            SELECT
                t.requester_email_22 as email,
                t.requester_name as name,
                COUNT(*)::int as count
            FROM hub_tickets.tickets t
            WHERE t.requester_email_22 IS NOT NULL AND t.requester_email_22 != ''${dcAnd}
            GROUP BY t.requester_email_22, t.requester_name
            ORDER BY count DESC LIMIT 10
        `);

        const techAssignments = await pgDb.all(`
            SELECT
                u.displayName as name,
                u.username,
                COUNT(*)::int as count
            FROM hub_tickets.ticket_assignments ta
            JOIN hub.users u ON ta.technician_id = u.id
            JOIN hub_tickets.tickets t ON ta.ticket_id = t.glpi_id
            WHERE t.status IN ('1','2','3','4','5')${dcAnd}
            GROUP BY u.displayName, u.username
            ORDER BY count DESC LIMIT 15
        `);

        // Temps de résolution : courbe QUOTIDIENNE sur les 30 derniers jours (par date de résolution).
        // Temps ouvré = délai création→résolution MOINS le temps passé "en attente".
        const resolutionTimeTrend = await pgDb.all(`
            SELECT
                TO_CHAR(t.date_solved::date, 'DD/MM') as month,
                ROUND(AVG(
                    GREATEST(EXTRACT(EPOCH FROM (t.date_solved - t.date_creation)) - COALESCE(t.total_waiting_seconds, 0), 0) / 3600.0
                )::numeric, 1)::float as avg_hours,
                COUNT(*)::int as solved_count
            FROM hub_tickets.tickets t
            WHERE t.status IN ('5','6') AND t.date_solved IS NOT NULL
              AND t.date_solved >= CURRENT_DATE - INTERVAL '30 days'
            GROUP BY t.date_solved::date
            ORDER BY t.date_solved::date ASC
        `);

        const backlogAging = await pgDb.all(`
            SELECT
                CASE
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '1 day'  THEN '< 1j'
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '3 days' THEN '1-3j'
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '7 days' THEN '3-7j'
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '14 days' THEN '1-2 sem'
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '30 days' THEN '2-4 sem'
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '90 days' THEN '1-3 mois'
                    ELSE '3+ mois'
                END as range,
                CASE
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '1 day'  THEN 0
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '3 days' THEN 1
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '7 days' THEN 2
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '14 days' THEN 3
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '30 days' THEN 4
                    WHEN AGE(CURRENT_DATE, t.date_creation::date) < INTERVAL '90 days' THEN 5
                    ELSE 6
                END as sort_order,
                COUNT(*)::int as count
            FROM hub_tickets.tickets t
            -- Indicateur GLOBAL : tous les tickets ouverts (1-4), sans filtre de période ni groupe.
            WHERE t.status IN ('1','2','3','4')
            GROUP BY range, sort_order
            ORDER BY sort_order ASC
        `);

        const hourlyDist = await pgDb.all(`
            SELECT
                EXTRACT(HOUR FROM t.date_creation)::int as hour,
                COUNT(*)::int as count
            FROM hub_tickets.tickets t
            WHERE t.date_creation >= ${range ? `'${from} 00:00:00'` : `CURRENT_DATE - INTERVAL '12 months'`}${range ? ` AND t.date_creation <= '${to} 23:59:59'` : ''} AND t.status::int <> 8
            GROUP BY EXTRACT(HOUR FROM t.date_creation)
            ORDER BY hour ASC
        `);

        const slaOverview = await pgDb.all(`
            SELECT
                CASE ts.sla_status
                    WHEN 'ok' THEN 'OK'
                    WHEN 'warning' THEN 'Avertissement'
                    WHEN 'breached' THEN 'Violé'
                    ELSE 'Non défini'
                END as name,
                COUNT(*)::int as value
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_sla ts ON ts.ticket_id = t.glpi_id
                AND ts.sla_definition_id IN (SELECT id FROM hub_tickets.sla_definitions WHERE is_active = true)
            WHERE t.status IN ('1','2','3','4','5')${dcAnd}
            GROUP BY ts.sla_status ORDER BY value DESC
        `);

        const overview = await pgDb.get(`
            SELECT
                COUNT(*)::int as total,
                COUNT(*) FILTER (WHERE t.status IN ('1','2','3'))::int as open,
                COUNT(*) FILTER (WHERE t.status IN ('2','3'))::int as in_progress,
                COUNT(*) FILTER (WHERE t.status = '5')::int as resolved,
                COUNT(*) FILTER (WHERE t.status = '6')::int as closed,
                COUNT(*) FILTER (WHERE t.status = '4')::int as waiting,
                COUNT(*) FILTER (WHERE t.priority = '5' AND t.status IN ('1','2','3'))::int as critical_open,
                COUNT(*) FILTER (WHERE t.is_vip = true AND t.status IN ('1','2','3','4','5'))::int as vip_open,
                COUNT(*) FILTER (WHERE ts.sla_status = 'breached' AND ts.sla_definition_id IN (SELECT id FROM hub_tickets.sla_definitions WHERE is_active = true))::int as sla_breached,
                COUNT(*) FILTER (WHERE t.type::text = '1')::int as total_incidents,
                COUNT(*) FILTER (WHERE t.type::text = '2')::int as total_requests,
                COUNT(*) FILTER (WHERE t.type::text = '3' AND t.status IN ('1','2','3','4','5'))::int as open_problems
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_sla ts ON ts.ticket_id = t.glpi_id${dcWhere}
        `);

        // Reopened tickets = tickets with status 1/2/3 that were previously solved/closed
        const reopenedResult = await pgDb.get(`
            SELECT COUNT(*)::int as count
            FROM hub_tickets.ticket_history h
            WHERE h.new_value IN ('1','2','3')
              AND h.old_value IN ('5','6')
              AND h.field_name = 'status'
              AND h.created_at >= ${range ? `'${from} 00:00:00'` : `CURRENT_DATE - INTERVAL '30 days'`}${range ? ` AND h.created_at <= '${to} 23:59:59'` : ''}
        `);

        // Avg resolution time for tickets resolved this month
        const avgTimes = await pgDb.get(`
            SELECT
                ROUND(AVG(EXTRACT(EPOCH FROM (t.date_solved - t.date_creation)) / 3600.0)::numeric, 1)::float as avg_resolution_hours,
                ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(t.date_solved, t.date_closed) - t.date_creation)) / 3600.0)::numeric, 1)::float as avg_closure_hours
            FROM hub_tickets.tickets t
            WHERE t.status IN ('5','6') AND t.date_solved IS NOT NULL
              AND t.date_solved >= ${range ? `'${from} 00:00:00'` : `DATE_TRUNC('month', CURRENT_DATE)`}${range ? ` AND t.date_solved <= '${to} 23:59:59'` : ''}
        `);

        const weeklyComparison = await pgDb.get(`
            WITH weeks AS (
                SELECT
                    COUNT(*) FILTER (WHERE DATE_TRUNC('week', date_creation) = DATE_TRUNC('week', CURRENT_DATE))::int as this_week,
                    COUNT(*) FILTER (WHERE DATE_TRUNC('week', date_creation) = DATE_TRUNC('week', CURRENT_DATE - INTERVAL '7 days'))::int as last_week
                FROM hub_tickets.tickets t
                WHERE t.date_creation >= DATE_TRUNC('week', CURRENT_DATE - INTERVAL '7 days') AND t.status::int <> 8
            )
            SELECT this_week, last_week,
                CASE WHEN last_week > 0 THEN ROUND((this_week::numeric - last_week) / last_week * 100, 1)::float ELSE NULL END as change_pct
            FROM weeks
        `);

        // Top logiciels
        const topSoftwares = await pgDb.all(`
            SELECT
                a.name as software,
                COUNT(*)::int as count,
                ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(t.date_solved, CURRENT_TIMESTAMP) - t.date_creation)) / 3600.0)::numeric, 1)::float as avg_resolution_hours
            FROM hub_tickets.tickets t
            LEFT JOIN magapp.apps a ON t.software_id = a.id
            WHERE t.status IN ('1','2','3','4','5','6')${dcAnd}
            GROUP BY a.name
            ORDER BY count DESC LIMIT 12
        `);

        // Top demandeurs (top 15)
        const topRequestersExtended = await pgDb.all(`
            SELECT
                t.requester_email_22 as email,
                t.requester_name as name,
                COUNT(*)::int as total_count,
                COUNT(*) FILTER (WHERE t.status IN ('1','2','3','4','5'))::int as open_count,
                ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(t.date_solved, CURRENT_TIMESTAMP) - t.date_creation)) / 3600.0)::numeric, 1)::float as avg_resolution_hours
            FROM hub_tickets.tickets t
            WHERE t.requester_email_22 IS NOT NULL AND t.requester_email_22 != ''${dcAnd}
            GROUP BY t.requester_email_22, t.requester_name
            ORDER BY total_count DESC LIMIT 15
        `);

        // Performance par technicien (résolution)
        const technicianPerformance = await pgDb.all(`
            SELECT
                u.displayName as name,
                u.username,
                COUNT(*)::int as tickets_count,
                COUNT(*) FILTER (WHERE t.status IN ('5','6'))::int as resolved_count,
                ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(t.date_solved, CURRENT_TIMESTAMP) - t.date_creation)) / 3600.0)::numeric, 1)::float as avg_resolution_hours,
                ROUND((COUNT(*) FILTER (WHERE t.status IN ('5','6'))::numeric / COUNT(*)) * 100, 1)::float as resolution_rate
            FROM hub_tickets.ticket_assignments ta
            JOIN hub.users u ON ta.technician_id = u.id
            JOIN hub_tickets.tickets t ON ta.ticket_id = t.glpi_id
            WHERE (ta.is_primary = true OR ta.is_primary IS NULL)${dcAnd}
            GROUP BY u.displayName, u.username
            HAVING COUNT(*) >= 3
            ORDER BY avg_resolution_hours ASC LIMIT 12
        `);

        // Distribution VIP par priorité
        const vipByPriority = await pgDb.all(`
            SELECT
                t.priority::int as priority,
                COUNT(*)::int as count
            FROM hub_tickets.tickets t
            WHERE t.is_vip = true AND t.status IN ('1','2','3','4','5')${dcAnd}
            GROUP BY t.priority
            ORDER BY t.priority DESC
        `);

        // Tickets par statut sur 12 mois
        const statusTrend = await pgDb.all(`
            SELECT
                TO_CHAR(DATE_TRUNC('month', t.date_creation), 'YYYY-MM') as month,
                TO_CHAR(DATE_TRUNC('month', t.date_creation), 'MMM YY') as label,
                COUNT(*) FILTER (WHERE t.status IN ('1','2','3','4','5'))::int as open,
                COUNT(*) FILTER (WHERE t.status IN ('5','6'))::int as resolved,
                COUNT(*) FILTER (WHERE t.status = '8')::int as rejected
            FROM hub_tickets.tickets t
            WHERE t.date_creation >= CURRENT_DATE - INTERVAL '12 months'
            GROUP BY DATE_TRUNC('month', t.date_creation), label, month
            ORDER BY month ASC
        `);

        // Incidents vs Demandes par semaine (90 jours)
        const incidentVsRequestTrend = await pgDb.all(`
            SELECT
                DATE_TRUNC('week', t.date_creation)::date as week_start,
                COUNT(*) FILTER (WHERE t.type::text = '1')::int as incidents,
                COUNT(*) FILTER (WHERE t.type::text = '2')::int as requests
            FROM hub_tickets.tickets t
            WHERE t.date_creation >= CURRENT_DATE - INTERVAL '90 days' AND t.status::int <> 8
            GROUP BY DATE_TRUNC('week', t.date_creation)
            ORDER BY week_start ASC
        `);

        // Observers (top tickets being observed)
        const topObservers = await pgDb.all(`
            SELECT
                COALESCE(o.name, o.login, o.email, 'Inconnu') as name,
                o.login as username,
                COUNT(DISTINCT o.ticket_id)::int as observed_count
            FROM hub_tickets.observers o
            WHERE o.is_active = 1
            GROUP BY o.name, o.login, o.email
            ORDER BY observed_count DESC LIMIT 10
        `);

        // Temps de résolution OUVRÉ moyen par catégorie, en JOURS.
        // Temps ouvré = (date_solved - date_creation) MOINS le temps passé "en attente".
        const categoryPerformance = await pgDb.all(`
            SELECT
                COALESCE(c.full_path, c.name, 'Sans catégorie') as category,
                COUNT(*)::int as count,
                ROUND(AVG(GREATEST(EXTRACT(EPOCH FROM (t.date_solved - t.date_creation)) - COALESCE(t.total_waiting_seconds, 0), 0) / 86400.0)::numeric, 1)::float as avg_resolution_days
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_categories c ON t.category_id = c.id
            WHERE t.status IN ('5','6') AND t.date_solved IS NOT NULL${dcAnd}
            GROUP BY c.full_path, c.name
            ORDER BY count DESC LIMIT 12
        `);

        // Tendance QUOTIDIENNE (jours ouvrés) sur la fenêtre sélectionnée (défaut 30 derniers jours),
        // + comparaison sur la période précédente de même durée (ligne pointillée côté front).
        const dFrom = range ? `'${from}'::date` : `(CURRENT_DATE - INTERVAL '29 days')::date`;
        const dTo = range ? `'${to}'::date` : `CURRENT_DATE`;
        const dailyTrend = await pgDb.all(`
            WITH bounds AS (SELECT ${dFrom} AS dfrom, ${dTo} AS dto),
            n AS (SELECT (dto - dfrom + 1) AS span FROM bounds),
            days AS (
                SELECT gs::date AS day
                FROM bounds, generate_series(bounds.dfrom, bounds.dto, INTERVAL '1 day') gs
                WHERE EXTRACT(DOW FROM gs) NOT IN (0, 6)
            ),
            cur AS (
                SELECT t.date_creation::date AS d, COUNT(*)::int AS c
                FROM hub_tickets.tickets t, bounds
                WHERE t.status::int <> 8
                  AND t.date_creation::date BETWEEN bounds.dfrom AND bounds.dto${grpAnd}
                GROUP BY 1
            ),
            prev AS (
                SELECT (t.date_creation::date + (SELECT span FROM n)) AS d, COUNT(*)::int AS c
                FROM hub_tickets.tickets t, bounds, n
                WHERE t.status::int <> 8
                  AND t.date_creation::date BETWEEN (bounds.dfrom - n.span) AND (bounds.dto - n.span)${grpAnd}
                GROUP BY 1
            )
            SELECT TO_CHAR(days.day, 'YYYY-MM-DD') AS date,
                   TO_CHAR(days.day, 'DD/MM') AS label,
                   COALESCE(cur.c, 0) AS created,
                   COALESCE(prev.c, 0) AS created_prev
            FROM days
            LEFT JOIN cur ON cur.d = days.day
            LEFT JOIN prev ON prev.d = days.day
            ORDER BY days.day ASC
        `);

        // ── Tendance adaptative ───────────────────────────────────────────────
        //  • Fenêtre ≤ 92 j  → granularité QUOTIDIENNE : histogramme des créés,
        //    ligne verte des résolus DU JOUR, fond aplati = créés 28 j auparavant
        //    (même jour de semaine, comparaison à 4 semaines).
        //  • Fenêtre > 92 j  → granularité MENSUELLE : idem, fond = mois précédent.
        //  • Vue "Tout"      → mensuelle : aire des créés + ligne verte des résolus (sans comparaison).
        let trend;
        if (range) {
            const spanDays = Math.round((new Date(to + 'T00:00:00Z') - new Date(from + 'T00:00:00Z')) / 86400000) + 1;
            if (spanDays <= 92) {
                const data = await pgDb.all(`
                    WITH days AS (
                        SELECT gs::date AS d FROM generate_series('${from}'::date, '${to}'::date, INTERVAL '1 day') gs
                    ),
                    cr AS (SELECT t.date_creation::date d, COUNT(*) n FROM hub_tickets.tickets t WHERE t.status::int <> 8${grpAnd} GROUP BY 1),
                    rs AS (SELECT t.date_solved::date d, COUNT(*) n FROM hub_tickets.tickets t WHERE t.date_solved IS NOT NULL${grpAnd} GROUP BY 1),
                    base AS (
                        SELECT COUNT(*) n FROM hub_tickets.tickets t
                        WHERE t.status::int <> 8 AND t.date_creation::date < '${from}'::date
                          AND (t.date_solved IS NULL OR t.date_solved::date >= '${from}'::date)${grpAnd}
                    )
                    SELECT TO_CHAR(days.d,'DD/MM') AS label, TO_CHAR(days.d,'YYYY-MM-DD') AS bucket,
                           COALESCE(cr.n,0)::int AS created,
                           COALESCE(rs.n,0)::int AS resolved,
                           COALESCE(cmp.n,0)::int AS compare,
                           ((SELECT n FROM base) + SUM(COALESCE(cr.n,0) - COALESCE(rs.n,0)) OVER (ORDER BY days.d))::int AS open
                    FROM days
                    LEFT JOIN cr ON cr.d = days.d
                    LEFT JOIN rs ON rs.d = days.d
                    LEFT JOIN cr cmp ON cmp.d = days.d - 28
                    ORDER BY days.d
                `);
                trend = { granularity: 'day', compare: true, compareLabel: 'Créés (il y a 28 j)', data };
            } else {
                const data = await pgDb.all(`
                    WITH months AS (
                        SELECT gs::date AS m FROM generate_series(DATE_TRUNC('month','${from}'::date), DATE_TRUNC('month','${to}'::date), INTERVAL '1 month') gs
                    ),
                    cr AS (SELECT DATE_TRUNC('month',t.date_creation)::date m, COUNT(*) n FROM hub_tickets.tickets t WHERE t.status::int <> 8${grpAnd} GROUP BY 1),
                    rs AS (SELECT DATE_TRUNC('month',t.date_solved)::date m, COUNT(*) n FROM hub_tickets.tickets t WHERE t.date_solved IS NOT NULL${grpAnd} GROUP BY 1),
                    base AS (
                        SELECT COUNT(*) n FROM hub_tickets.tickets t
                        WHERE t.status::int <> 8 AND t.date_creation < DATE_TRUNC('month','${from}'::date)
                          AND (t.date_solved IS NULL OR t.date_solved >= DATE_TRUNC('month','${from}'::date))${grpAnd}
                    )
                    SELECT TO_CHAR(months.m,'Mon YYYY') AS label, TO_CHAR(months.m,'YYYY-MM') AS bucket,
                           COALESCE(cr.n,0)::int AS created,
                           COALESCE(rs.n,0)::int AS resolved,
                           COALESCE(cmp.n,0)::int AS compare,
                           ((SELECT n FROM base) + SUM(COALESCE(cr.n,0) - COALESCE(rs.n,0)) OVER (ORDER BY months.m))::int AS open
                    FROM months
                    LEFT JOIN cr ON cr.m = months.m
                    LEFT JOIN rs ON rs.m = months.m
                    LEFT JOIN cr cmp ON cmp.m = months.m - INTERVAL '1 month'
                    ORDER BY months.m
                `);
                trend = { granularity: 'month', compare: true, compareLabel: 'Créés (mois précédent)', data };
            }
        } else {
            const data = await pgDb.all(`
                WITH bounds AS (
                    SELECT DATE_TRUNC('month', MIN(date_creation)) mn, DATE_TRUNC('month', NOW()) mx
                    FROM hub_tickets.tickets WHERE date_creation IS NOT NULL
                ),
                months AS (
                    SELECT gs::date AS m FROM bounds, generate_series(bounds.mn, bounds.mx, INTERVAL '1 month') gs
                )
                ,
                cr AS (SELECT DATE_TRUNC('month',t.date_creation)::date m, COUNT(*) n FROM hub_tickets.tickets t WHERE t.status::int <> 8${grpAnd} GROUP BY 1),
                rs AS (SELECT DATE_TRUNC('month',t.date_solved)::date m, COUNT(*) n FROM hub_tickets.tickets t WHERE t.date_solved IS NOT NULL${grpAnd} GROUP BY 1)
                SELECT TO_CHAR(months.m,'Mon YYYY') AS label, TO_CHAR(months.m,'YYYY-MM') AS bucket,
                       COALESCE(cr.n,0)::int AS created,
                       COALESCE(rs.n,0)::int AS resolved,
                       (SUM(COALESCE(cr.n,0) - COALESCE(rs.n,0)) OVER (ORDER BY months.m))::int AS open
                FROM months
                LEFT JOIN cr ON cr.m = months.m
                LEFT JOIN rs ON rs.m = months.m
                ORDER BY months.m
            `);
            trend = { granularity: 'month', compare: false, data };
        }

        // Moyenne de tickets résolus par jour :
        //  - période : résolus dans la plage / nb de jours de la plage
        //  - global (pas de plage) : total résolus / nb de jours depuis le 1er résolu
        let resolvedAvgPerDay = 0;
        if (range) {
            const r = await pgDb.get(`SELECT COUNT(*)::int AS c FROM hub_tickets.tickets t
                WHERE t.status::int IN (5,6) AND t.date_solved >= '${from} 00:00:00' AND t.date_solved <= '${to} 23:59:59'${grpAnd}`);
            const days = Math.max(1, Math.round((new Date(to) - new Date(from)) / 86400000) + 1);
            resolvedAvgPerDay = Math.round(((r?.c || 0) / days) * 10) / 10;
        } else {
            const r = await pgDb.get(`SELECT COUNT(*)::int AS c, MIN(t.date_solved)::date AS mind FROM hub_tickets.tickets t
                WHERE t.status::int IN (5,6) AND t.date_solved IS NOT NULL${grpAnd}`);
            const span = r?.mind ? Math.max(1, Math.round((Date.now() - new Date(r.mind)) / 86400000) + 1) : 1;
            resolvedAvgPerDay = Math.round(((r?.c || 0) / span) * 10) / 10;
        }

        const byDirection = await pgDb.all(`
            SELECT
                COALESCE(NULLIF(mu.service_code, ''), 'Non renseigné') AS direction,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE t.type::text = '1')::int AS incidents,
                COUNT(*) FILTER (WHERE t.type::text = '2')::int AS demandes,
                COUNT(*) FILTER (WHERE t.status::int IN (1,2,3,4))::int AS en_cours,
                COUNT(*) FILTER (WHERE t.status::int IN (5,6))::int AS resolus,
                ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(t.date_solved, (NOW() AT TIME ZONE 'Europe/Paris')) - t.date_creation)) / 3600)::numeric, 1)::float AS avg_resolution_hours
            FROM hub_tickets.tickets t
            LEFT JOIN LATERAL (
                SELECT service_code, service_complement
                FROM magapp.users
                WHERE LOWER(email) = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22))
                LIMIT 1
            ) mu ON true
            WHERE t.status::int <> 8${filtAnd}
            GROUP BY mu.service_code
            ORDER BY total DESC
            LIMIT 30
        `);

        const byServiceDirection = await pgDb.all(`
            SELECT
                COALESCE(NULLIF(mu.service_complement, ''), mu.service_code, 'Non renseigné') AS service,
                COALESCE(NULLIF(mu.service_code, ''), '—') AS service_code,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE t.type::text = '1')::int AS incidents,
                COUNT(*) FILTER (WHERE t.type::text = '2')::int AS demandes,
                COUNT(*) FILTER (WHERE t.status::int IN (1,2,3,4))::int AS en_cours,
                COUNT(*) FILTER (WHERE t.status::int IN (5,6))::int AS resolus,
                ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(t.date_solved, (NOW() AT TIME ZONE 'Europe/Paris')) - t.date_creation)) / 3600)::numeric, 1)::float AS avg_resolution_hours
            FROM hub_tickets.tickets t
            LEFT JOIN LATERAL (
                SELECT service_code, service_complement
                FROM magapp.users
                WHERE LOWER(email) = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22))
                LIMIT 1
            ) mu ON true
            WHERE t.status::int <> 8${filtAnd}
            GROUP BY mu.service_complement, mu.service_code
            ORDER BY total DESC
            LIMIT 50
        `);

        return {
            overview,
            resolvedAvgPerDay,
            trend,
            dailyTrend,
            statusDistribution: statusDist,
            typeDistribution: typeDist,
            priorityDistribution: priorityDist,
            monthlyTrend,
            weeklyCreated,
            categoryDistribution: categoryDist,
            groupDistribution: groupDist,
            topRequesters,
            topRequestersExtended,
            technicianAssignments: techAssignments,
            technicianPerformance,
            resolutionTimeTrend,
            backlogAging,
            slaOverview,
            hourlyDistribution: hourlyDist,
            reopened30d: reopenedResult?.count || 0,
            avgResolutionHours: avgTimes?.avg_resolution_hours || 0,
            avgClosureHours: avgTimes?.avg_closure_hours || 0,
            weeklyComparison,
            topSoftwares,
            vipByPriority,
            statusTrend,
            incidentVsRequestTrend,
            topObservers,
            categoryPerformance,
            byDirection,
            byServiceDirection,
        };
    },
};

// Série journalière brute (aussi utilisée par services/backlog-history.service.js).
module.exports.DAILY_SERIES_SQL = DAILY_SERIES_SQL;
