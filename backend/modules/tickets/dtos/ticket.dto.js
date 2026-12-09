const IMPACT_NAMES = { 2: '1 utilisateur', 3: 'Groupe de travail', 4: 'Service / Direction', 5: 'Global' };

const STATUS_NAMES = {
    1: 'Nouveau', 2: 'Assigné', 3: 'En cours',
    4: 'En attente', 5: 'Résolu',
    6: 'Fermé', 7: 'Fermé', 8: 'Rejeté'
};

const PRIORITY_NAMES = { 2: 'Basse', 3: 'Normale', 4: 'Haute', 5: 'Tres haute' };
const TYPE_NAMES = { 1: 'Incident', 2: 'Demande', 3: 'Problème' };

function computeActiveDays(ticket) {
    if (!ticket || !ticket.date_creation) return null;
    const start = new Date(ticket.date_creation).getTime();
    const end = ticket.date_solved
        ? new Date(ticket.date_solved).getTime()
        : ticket.date_closed
            ? new Date(ticket.date_closed).getTime()
            : Date.now();
    const totalSeconds = (end - start) / 1000;
    const waitingSeconds = ticket.total_waiting_seconds || 0;
    // Ticket « déjà résolu » : le travail réel a eu lieu avant la création, on
    // utilise donc le temps déclaré plutôt que date_solved - date_creation (~0).
    const activeSeconds = ticket.time_spent_seconds != null
        ? Number(ticket.time_spent_seconds)
        : Math.max(0, totalSeconds - waitingSeconds);
    return Math.round(activeSeconds / 86400 * 10) / 10;
}

module.exports = {
    toDTO(ticket) {
        if (!ticket) return null;
        return {
            id: ticket.glpi_id,
            title: ticket.title,
            content: ticket.content,
            status: {
                id: ticket.status,
                label: STATUS_NAMES[ticket.status] || ticket.status_label || 'Inconnu'
            },
            priority: {
                id: ticket.priority,
                label: PRIORITY_NAMES[ticket.priority] || 'Normale'
            },
            urgency: ticket.urgency,
            type: ticket.type,
            type_label: TYPE_NAMES[ticket.type] || TYPE_NAMES[String(ticket.type)] || ticket.type,
            category: ticket.category,
            category_id: ticket.category_id,
            category_name: ticket.category_name || null,
            subcategory_id: ticket.subcategory_id || null,
            subcategory_name: ticket.subcategory_name || null,
            software_id: ticket.software_id || null,
            software_name: ticket.software_name || null,
            project_manager_name: ticket.project_manager_name || null,
            requester: {
                name: ticket.requester_name,
                email: ticket.requester_email_resolved || ticket.requester_email_22,
                phone: ticket.requester_phone || null,
            },
            technician_id: ticket.technician_id,
            technician_name: ticket.technician_name,
            technician_email: ticket.technician_email || null,
            technician_username: ticket.technician_username || null,
            technician_status: ticket.technician_status,
            group_id: ticket.group_id,
            observer_count: ticket.observer_count,
            solution: ticket.solution,
            resolution_method: ticket.resolution_method || null,
            knowledge_article: ticket.knowledge_article || null,
            location: ticket.location || null,
            source: ticket.source,
            impact: { id: ticket.impact, label: IMPACT_NAMES[ticket.impact] || null },
            is_vip: !!ticket.is_vip,
            is_elu: !!ticket.requester_is_elu,
            bundle: ticket.bundle_id ? {
                id: ticket.bundle_id,
                name: ticket.bundle_name,
                problem_ticket_id: ticket.bundle_problem_ticket_id || null,
                members: ticket.bundle_members || [],
            } : null,
            linked_tickets: ticket.problem_linked_tickets || [],
            date_creation: ticket.date_creation,
            date_mod: ticket.date_mod,
            date_solved: ticket.date_solved,
            date_closed: ticket.date_closed,
            // Auteur de la résolution / clôture, lu dans ticket_history (voir
            // historyAuthorLateral). _by_system : événement sans utilisateur, donc
            // action automatique à afficher comme « Système ».
            resolved_by_name: ticket.resolved_by_name || null,
            closed_by_name: ticket.closed_by_name || null,
            resolved_by_system: !!ticket.resolved_by_system,
            closed_by_system: !!ticket.closed_by_system,
            active_days: computeActiveDays(ticket),
            time_spent_seconds: ticket.time_spent_seconds ?? null,
            total_waiting_seconds: ticket.total_waiting_seconds || 0,
            waiting_reason: ticket.waiting_reason || null,
        };
    },

    toListDTO(ticket) {
        if (!ticket) return null;
        return {
            id: ticket.glpi_id,
            title: ticket.title,
            content: ticket.content || null,
            solution: ticket.solution || null,
            status: { id: ticket.status, label: STATUS_NAMES[ticket.status] || ticket.status_label },
            priority: { id: ticket.priority, label: PRIORITY_NAMES[ticket.priority] },
            type: ticket.type,
            type_label: TYPE_NAMES[ticket.type] || TYPE_NAMES[String(ticket.type)] || ticket.type,
            requester_name: ticket.requester_name,
            requester_email: ticket.requester_email_resolved || ticket.requester_email_22,
            requester_phone: ticket.requester_phone || null,
            requester_service: ticket.requester_service || null,
            requester_service_code: ticket.requester_service_code || null,
            technician_id: ticket.technician_id,
            technician_name: ticket.technician_name,
            technician_email: ticket.technician_email || null,
            technician_username: ticket.technician_username || null,
            technician_status: ticket.technician_status,
            group_id: ticket.group_id,
            assignee_group_name: ticket.assignee_group_name || null,
            observer_count: ticket.observer_count,
            history_count: ticket.history_count || 0,
            followups_count: ticket.followups_count || 0,
            tasks_count: ticket.tasks_count || 0,
            location: ticket.location || null,
            source: ticket.source || null,
            impact: { id: ticket.impact, label: IMPACT_NAMES[ticket.impact] || null },
            is_vip: !!ticket.is_vip,
            is_elu: !!ticket.requester_is_elu,
            bundle: ticket.bundle_id ? {
                id: ticket.bundle_id,
                name: ticket.bundle_name,
                problem_ticket_id: ticket.bundle_problem_ticket_id || null,
                members: ticket.bundle_members || [],
            } : null,
            linked_tickets: ticket.problem_linked_tickets || [],
            date_creation: ticket.date_creation,
            date_mod: ticket.date_mod,
            // Dates de fin de vie + auteur, affichés par les colonnes « Résolu » /
            // « Fermé » de la liste. Sans ces champs le DTO les perdait, alors que la
            // liste les attendait : les colonnes restaient vides.
            date_solved: ticket.date_solved || null,
            date_closed: ticket.date_closed || null,
            resolved_by_name: ticket.resolved_by_name || null,
            closed_by_name: ticket.closed_by_name || null,
            resolved_by_system: !!ticket.resolved_by_system,
            closed_by_system: !!ticket.closed_by_system,
            software_id: ticket.software_id || null,
            software_name: ticket.software_name || null,
            project_manager_name: ticket.project_manager_name || null,
            category_id: ticket.category_id || null,
            category_name: ticket.category_name || null,
            subcategory_id: ticket.subcategory_id || null,
            subcategory_name: ticket.subcategory_name || null,
            active_days: computeActiveDays(ticket),
            time_spent_seconds: ticket.time_spent_seconds ?? null,
            total_waiting_seconds: ticket.total_waiting_seconds || 0,
            waiting_reason: ticket.waiting_reason || null,
            sla_status: ticket.sla_status || null,
        };
    },

    toHistoryDTO(entry) {
        return {
            id: entry.id,
            action: entry.action,
            field_name: entry.field_name,
            old_value: entry.old_value,
            new_value: entry.new_value,
            comment: entry.comment,
            user_id: entry.user_id,
            created_at: entry.created_at,
        };
    }
};