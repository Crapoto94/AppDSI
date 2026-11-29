/**
 * Charge restante par groupe ou par service : tickets encore ouverts et tâches à faire, à une
 * date donnée et à une date de référence (pour l'évolution).
 *
 * Rattachement à un groupe :
 *  - ticket : groupe d'affectation ; à défaut, groupe de l'agent affecté ;
 *  - tâche d'équipe : groupe de la tâche (comptée une seule fois) ;
 *  - tâche nominative : groupe de l'agent.
 *
 * Par service : service RH des agents de la DSI ; un groupe prend le service de
 * la majorité de ses membres.
 *
 * Les états passés sont reconstitués à partir des dates de création et de
 * résolution (le groupe retenu est celui de l'affectation actuelle).
 */
const { pool } = require('../../shared/pg_db');

const UNASSIGNED = 'Non affecté';
const OUTSIDE = 'Hors groupes';
const OUTSIDE_DSI = 'Hors DSI';
const SERVICE_LABELS = {
    BF1: 'Direction (rattachement direct)',
    BF6: 'Infrastructure, réseaux, systèmes',
    BF8: 'Bureau des projets',
    BF9: 'Déploiement et support',
};
const TRANSVERSAL = 'RS et Direction';

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * Un agent membre de plusieurs groupes n'est rattaché qu'à un seul : les
 * groupes transverses passent après les autres ; dans la famille SIRS, le
 * sous-groupe s'il est unique, sinon « SIRS ».
 */
function mainGroup(groups) {
    let g = [...new Set(groups)];
    if (g.length > 1) g = g.filter(n => n !== TRANSVERSAL);
    if (g.length > 1) {
        const others = g.filter(n => n !== 'Administratif');
        if (others.length) g = others;
    }
    const sub = g.filter(n => n.startsWith('SIRS - '));
    if (sub.length === 1 && g.every(n => n === 'SIRS' || n === sub[0])) return sub[0];
    if (g.includes('SIRS')) return 'SIRS';
    return g.sort((a, b) => a.localeCompare(b, 'fr'))[0] || OUTSIDE;
}

async function loadAgents() {
    const { rows } = await pool.query(
        `SELECT LOWER(u.username) AS username, u.displayname, g.name AS group_name
           FROM hub_tickets.technician_group_members m
           JOIN hub_tickets.technician_groups g ON g.id = m.group_id AND g.is_active IS NOT FALSE
           JOIN hub.users u ON u.id = m.user_id`);
    const map = new Map();
    for (const r of rows) {
        if (!map.has(r.username)) map.set(r.username, { username: r.username, name: r.displayname || r.username, groups: [] });
        map.get(r.username).groups.push(r.group_name);
    }
    for (const a of map.values()) a.group = mainGroup(a.groups);
    return map;
}

/**
 * Clé (groupe ou service) d'un responsable saisi comme identifiant ou comme nom
 * libre. `agents` : Map identifiant → { name, group }.
 */
function personResolver(agents, outside) {
    const byName = [...agents.values()].map(a => ({
        group: a.group,
        // « KRON Eléna » → nom de famille = mots en capitales.
        last: fold(String(a.name).split(/\s+/).filter(w => w.length > 2 && w === w.toUpperCase()).join(' ')),
    })).filter(a => a.last);
    return (who) => {
        const key = fold(who);
        if (!key) return UNASSIGNED;
        if (agents.has(key)) return agents.get(key).group;
        const hit = byName.find(a => new RegExp(`\\b${a.last}\\b`).test(key));
        return hit ? hit.group : outside;
    };
}

/**
 * Service RH (DSI) de chaque personne : comptes du Hub rapprochés par nom et
 * initiale du prénom, puis agents de la DSI sans compte (identifiant « PNom »).
 */
async function loadServices() {
    const { rows: rh } = await pool.query(
        `SELECT "NOM" AS nom, "PRENOM" AS prenom, "SERVICE" AS code, "SERVICE_L" AS label
           FROM oracle.rh_v_extract_dsi
          WHERE "DIRECTION_L" ILIKE '%SYSTEMES D%INFORMATION%'
            AND ("POSITION_L" LIKE 'Activité%' OR "POSITION_L" LIKE 'Temps partiel%')`);
    const { rows: users } = await pool.query(
        'SELECT LOWER(username) AS username, displayname, service_complement FROM hub.users WHERE username IS NOT NULL');
    const staff = rh.map(r => ({
        last: fold(r.nom).split(/\s+/)[0],
        initials: fold(r.prenom).split(/[\s-]+/).map(w => w[0]),
        name: `${String(r.nom).toUpperCase()} ${fold(r.prenom)}`,
        label: SERVICE_LABELS[r.code] || r.label,
        raw: fold(r.label),
    }));
    const map = new Map();
    for (const u of users) {
        const words = fold(u.displayname).split(/\s+/);
        // Fiche RH de la DSI ; à défaut, service indiqué sur le compte du Hub.
        const hit = staff.find(s => words.includes(s.last)
                && words.some(w => w !== s.last && s.initials.includes(w[0])))
            || staff.find(s => u.service_complement && s.raw === fold(u.service_complement));
        if (hit) map.set(u.username, { username: u.username, name: u.displayname, group: hit.label });
    }
    for (const s of staff) {
        const login = `${s.initials[0] || ''}${s.last}`;
        if (!map.has(login)) map.set(login, { username: login, name: s.name, group: s.label });
    }
    return map;
}

/** Axe de ventilation : comment classer un groupe d'affectation et une personne. */
async function buildAxis(by) {
    const agents = await loadAgents();
    if (by !== 'service') {
        const { rows } = await pool.query('SELECT name FROM hub_tickets.technician_groups WHERE is_active IS NOT FALSE');
        const active = new Set(rows.map(r => r.name));
        return {
            agents,
            ofGroup: (name) => (active.has(name) ? name : null),
            ofPerson: personResolver(agents, OUTSIDE),
        };
    }
    const services = await loadServices();
    const votes = new Map();
    for (const a of agents.values()) {
        const service = services.get(a.username)?.group;
        if (!service) continue;
        for (const name of a.groups) {
            if (!votes.has(name)) votes.set(name, {});
            votes.get(name)[service] = (votes.get(name)[service] || 0) + 1;
        }
    }
    const ofName = new Map([...votes].map(([name, v]) => [name, Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]]));
    return {
        agents,
        ofGroup: (name) => ofName.get(name) || null,
        ofPerson: personResolver(services, OUTSIDE_DSI),
    };
}

/** Tickets ouverts à l'instant `at`. Statuts : 5 résolu, 6 clos, 8 rejeté. */
async function openTickets(at, axis) {
    const { rows } = await pool.query(
        `SELECT t.glpi_id, a.group_name, a.username
           FROM hub_tickets.tickets t
           LEFT JOIN LATERAL (
                SELECT g.name AS group_name, LOWER(u.username) AS username
                  FROM hub_tickets.ticket_assignments ta
                  LEFT JOIN hub_tickets.technician_groups g ON g.id = ta.group_id
                  LEFT JOIN hub.users u ON u.id = ta.technician_id
                 WHERE ta.ticket_id = t.glpi_id
                 ORDER BY ta.is_primary DESC NULLS LAST,
                          (ta.group_id IS NOT NULL) DESC, ta.assigned_at DESC
                 LIMIT 1
           ) a ON TRUE
          WHERE t.date_creation <= $1
            AND t.status <> 8
            AND (t.status NOT IN (5, 6) OR COALESCE(t.date_solved, t.date_closed) > $1)`, [at]);
    return rows.map(r => ({
        group: (r.group_name && axis.ofGroup(r.group_name))
            || (r.username ? axis.ofPerson(r.username) : r.group_name || UNASSIGNED),
    }));
}

/**
 * Tâches du module Tâches restant à faire (à faire + en cours) à l'instant `at`.
 * `updated_at` d'une tâche terminée ou refusée vaut date de fin.
 */
async function openTasks(at, axis) {
    const { rows } = await pool.query(
        `SELECT LOWER(username) AS username, team_group_id::text AS team_id, team_group_name, id
           FROM hub.user_tasks
          WHERE created_at <= $1
            AND (COALESCE(statut, 'a_faire') NOT IN ('terminé', 'terminee', 'terminée', 'refuse')
                 OR updated_at > $1)`, [at]);
    const tasks = new Map();
    for (const r of rows) {
        const key = r.team_id || `id:${r.id}`;
        if (!tasks.has(key)) tasks.set(key, { team: r.team_group_name, members: [] });
        tasks.get(key).members.push(r.username);
    }
    return [...tasks.values()].map(t => {
        const team = t.team && axis.ofGroup(t.team);
        if (team) return { group: team };
        // Tâche nominative (ou ancien nom de groupe) : groupe majoritaire des agents.
        const votes = {};
        for (const u of t.members) {
            const g = axis.ofPerson(u);
            votes[g] = (votes[g] || 0) + 1;
        }
        const ranked = Object.entries(votes).sort((a, b) =>
            isRest(a[0]) - isRest(b[0]) || b[1] - a[1]);
        return { group: ranked[0]?.[0] || UNASSIGNED };
    });
}

/** Tâches de projet (aucune date de fin enregistrée : état actuel uniquement). */
async function openProjectTasks(axis) {
    const { rows } = await pool.query(
        `SELECT DISTINCT ON (projet_id, LOWER(TRIM(titre))) who FROM (
            SELECT projet_id, titre, responsable_username AS who, 1 AS rank FROM projets.projet_taches
             WHERE COALESCE(statut, 'a_faire') IN ('a_faire', 'en_cours')
            UNION ALL
            SELECT projet_id, titre, responsable, 2 FROM hub_rencontres.revue_taches
             WHERE COALESCE(statut, 'a_faire') IN ('a_faire', 'en_cours')
            UNION ALL
            SELECT projet_id, tache, COALESCE(NULLIF(responsable_username, ''), responsable), 3
              FROM projets.projet_taches_standalone
             WHERE COALESCE(statut, 'a_faire') IN ('a_faire', 'en_cours')
         ) x
         ORDER BY projet_id, LOWER(TRIM(titre)), (COALESCE(who, '') = ''), rank`);
    return rows.map(r => ({ group: axis.ofPerson(r.who) }));
}

const isRest = (n) => ([UNASSIGNED, OUTSIDE, OUTSIDE_DSI].includes(n) ? 1 : 0);

function compare(current, previous, extra) {
    const count = (rows) => rows.reduce((m, r) => m.set(r.group, (m.get(r.group) || 0) + 1), new Map());
    const now = count(current);
    const before = count(previous);
    const other = extra ? count(extra) : null;
    const names = new Set([...now.keys(), ...before.keys(), ...(other ? other.keys() : [])]);
    const groups = [...names].map(name => ({
        name,
        current: now.get(name) || 0,
        previous: before.get(name) || 0,
        delta: (now.get(name) || 0) - (before.get(name) || 0),
        ...(other ? { project: other.get(name) || 0 } : {}),
    })).sort((a, b) => isRest(a.name) - isRest(b.name) || b.current - a.current || a.name.localeCompare(b.name, 'fr'));
    return {
        total: current.length,
        previous: previous.length,
        delta: current.length - previous.length,
        ...(extra ? { project_total: extra.length } : {}),
        groups,
    };
}

const endOfDay = (ymd) => new Date(`${ymd}T23:59:59`);
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

/** from = date de référence (défaut : 7 jours avant), to = date de l'état (défaut : maintenant). */
async function groupWorkload({ from, to, by } = {}) {
    const now = new Date();
    const at = isYmd(to) && endOfDay(to) < now ? endOfDay(to) : now;
    const ref = isYmd(from) ? endOfDay(from) : new Date(at.getTime() - 7 * 86400000);
    const axis = await buildAxis(by);
    const [ticketsNow, ticketsRef, tasksNow, tasksRef, projectNow] = await Promise.all([
        openTickets(at, axis),
        openTickets(ref, axis),
        openTasks(at, axis),
        openTasks(ref, axis),
        openProjectTasks(axis),
    ]);
    return {
        at: at.toISOString(),
        ref: ref.toISOString(),
        tickets: compare(ticketsNow, ticketsRef),
        tasks: compare(tasksNow, tasksRef, projectNow),
        agents: [...axis.agents.values()]
            .filter(a => a.groups.length > 1)
            .map(a => ({ name: a.name, group: a.group })),
    };
}

module.exports = { groupWorkload, mainGroup };
