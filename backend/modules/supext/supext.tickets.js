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
 * Feu : vert (information, sans seuil tant que la DSI n'en a pas fixé) ; gris si la base est illisible.
 * Publiés : des nombres seulement — aucun titre, nom, e-mail ni contenu de ticket.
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
        // Alias préfixés « n_ » : la couche pgDb réécrit certains mots nus (ex. « backlog » → « hub.backlog »).
        const d = Object.fromEntries(Object.entries(r || {}).map(([k, v]) => [k.replace(/^n_/, ''), Number(v) || 0]));
        return {
            ...base, feu: 'vert', donnees_du: new Date().toISOString(),
            resume: `${d.majeurs} ticket(s) majeur(s) · ${d.backlog} en backlog`,
            details: d,
        };
    } catch (e) {
        console.warn('[supext] tickets illisibles :', e.message);
        return { ...base, feu: 'gris', resume: 'État inconnu : base des tickets illisible.', donnees_du: null, details: { source: 'indisponible' } };
    }
}

module.exports = { indicateurTickets };
