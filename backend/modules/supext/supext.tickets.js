/**
 * Supervision externe — indicateur « Tickets et support » (module Tickets du hub, hub_tickets).
 *
 * Définitions reprises du hub :
 *   - ticket MAJEUR : ce que le MagApp propose à l'agent qui crée un incident
 *     (magapp.controller getHighPriorityIncidents) : incident (type 1) d'urgence ou de priorité
 *     ≥ 5, ni résolu, ni clos, ni rejeté. Le MagApp en affiche 5 ; on les compte tous.
 *   - BACKLOG : l'indicateur « backlog » des statistiques Tickets (ticket.repository, backlogAging) :
 *     tous les tickets ouverts, statuts 1 à 4 (nouveau, en cours, planifié, en attente).
 *
 * Feu : rouge dès qu'un ticket majeur est ouvert, vert sinon ; gris si la base est illisible.
 * Publiés : des nombres, et pour chaque ticket majeur ouvert (details.majeurs_liste) son titre,
 * le nom de son demandeur, sa date d'ouverture et son état — choix explicite de la DSI (7/12/2026).
 * Les 10 derniers tickets créés (details.derniers_tickets), tous statuts : titre, demandeur, date,
 * état et feu — accord de la DSI (8/12/2026), affichage réservé au mode expert de Supext.
 * Ni e-mail, ni description, ni numéro de ticket.
 */
const { pgDb } = require('../../shared/database');

const OUVERTS = `t.status::text IN ('1','2','3','4')`;
const MAJEUR = `t.type::text = '1' AND (t.urgency >= 5 OR t.priority >= 5) AND t.status::text NOT IN ('5','6','7','8')`;

async function indicateurTickets() {
    const base = { id: 'tickets', libelle: 'Tickets et support', source: 'hub_tickets' };
    try {
        const r = await pgDb.get(`
            SELECT
                COUNT(*) FILTER (WHERE ${MAJEUR})::int AS n_majeurs,
                COUNT(*) FILTER (WHERE ${OUVERTS})::int AS n_backlog,
                COUNT(*) FILTER (WHERE ${OUVERTS} AND t.type::text = '1')::int AS n_backlog_incidents,
                COUNT(*) FILTER (WHERE ${OUVERTS} AND t.type::text = '2')::int AS n_backlog_demandes,
                COUNT(*) FILTER (WHERE ${OUVERTS} AND t.date_creation < NOW() - INTERVAL '30 days')::int AS n_backlog_plus_30_jours,
                COUNT(*) FILTER (WHERE t.date_creation >= NOW() - INTERVAL '24 hours')::int AS n_crees_24h,
                COALESCE(FLOOR(EXTRACT(EPOCH FROM (NOW() - MIN(t.date_creation) FILTER (WHERE ${OUVERTS}))) / 86400), 0)::int AS n_plus_ancien_jours
            FROM hub_tickets.tickets t`);
        const liste = await pgDb.all(`
            SELECT t.title AS n_titre,
                   COALESCE(NULLIF((SELECT hu.displayName FROM hub.users hu WHERE LOWER(hu.username) = LOWER(t.requester_name)
                                    AND hu.displayName IS NOT NULL AND hu.displayName != '' LIMIT 1), ''), t.requester_name) AS n_demandeur,
                   t.date_creation AS n_ouvert_le, s.label AS n_etat
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_status s ON s.id::text = t.status::text
            WHERE ${MAJEUR}
            ORDER BY t.date_creation DESC
            LIMIT 50`);
        const derniers = await pgDb.all(`
            SELECT t.title AS n_titre,
                   COALESCE(NULLIF((SELECT hu.displayName FROM hub.users hu WHERE LOWER(hu.username) = LOWER(t.requester_name)
                                    AND hu.displayName IS NOT NULL AND hu.displayName != '' LIMIT 1), ''), t.requester_name) AS n_demandeur,
                   t.date_creation AS n_ouvert_le, s.label AS n_etat,
                   CASE WHEN ${MAJEUR} THEN 'rouge' WHEN ${OUVERTS} THEN 'orange' ELSE 'vert' END AS n_feu
            FROM hub_tickets.tickets t
            LEFT JOIN hub_tickets.ticket_status s ON s.id::text = t.status::text
            ORDER BY t.date_creation DESC NULLS LAST
            LIMIT 10`);
        // Alias préfixés « n_ » : la couche pgDb réécrit certains mots nus (ex. « backlog » → « hub.backlog »).
        const d = Object.fromEntries(Object.entries(r || {}).map(([k, v]) => [k.replace(/^n_/, ''), Number(v) || 0]));
        d.majeurs_liste = liste.map((x) => ({
            titre: x.n_titre || '(sans titre)', demandeur: x.n_demandeur || null,
            ouvert_le: x.n_ouvert_le ? new Date(x.n_ouvert_le).toISOString() : null, etat: x.n_etat || null, feu: 'rouge',
        }));
        // 10 derniers tickets créés, tous statuts : rouge si majeur ouvert, orange si ouvert, vert si traité.
        d.derniers_tickets = derniers.map((x) => ({
            titre: x.n_titre || '(sans titre)', demandeur: x.n_demandeur || null,
            ouvert_le: x.n_ouvert_le ? new Date(x.n_ouvert_le).toISOString() : null, etat: x.n_etat || null,
            feu: x.n_feu || 'vert',
        }));
        return {
            ...base, feu: d.majeurs > 0 ? 'rouge' : 'vert', donnees_du: new Date().toISOString(),
            resume: `${d.majeurs} ticket(s) majeur(s) · ${d.backlog} en backlog`,
            details: d,
        };
    } catch (e) {
        console.warn('[supext] tickets illisibles :', e.message);
        return { ...base, feu: 'gris', resume: 'État inconnu : base des tickets illisible.', donnees_du: null, details: { source: 'indisponible' } };
    }
}

module.exports = { indicateurTickets };
