-- Perf indexes for /tickets list (lite) + batch-details
-- Apply manually (psql). For large prod tables, prefer CREATE INDEX CONCURRENTLY
-- (cannot run inside a transaction block).

-- List query: filter by status + order by date_creation DESC (page_ids CTE)
CREATE INDEX IF NOT EXISTS idx_tickets_status_date_creation
    ON hub_tickets.tickets (status, date_creation DESC);

CREATE INDEX IF NOT EXISTS idx_tickets_date_creation_desc
    ON hub_tickets.tickets (date_creation DESC);

-- Assignment lookups (tech/group laterals)
CREATE INDEX IF NOT EXISTS idx_ticket_assignments_ticket_tech
    ON hub_tickets.ticket_assignments (ticket_id, is_primary DESC, technician_id)
    WHERE technician_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ticket_assignments_ticket_group
    ON hub_tickets.ticket_assignments (ticket_id, is_primary DESC, group_id)
    WHERE group_id IS NOT NULL;

-- Category / bundle / SLA lookups
CREATE INDEX IF NOT EXISTS idx_ticket_category_assignments_ticket
    ON hub_tickets.ticket_category_assignments (ticket_id);

CREATE INDEX IF NOT EXISTS idx_ticket_group_members_ticket
    ON hub_tickets.ticket_group_members (ticket_id);

CREATE INDEX IF NOT EXISTS idx_ticket_group_members_group
    ON hub_tickets.ticket_group_members (group_id);

CREATE INDEX IF NOT EXISTS idx_ticket_sla_ticket
    ON hub_tickets.ticket_sla (ticket_id);

-- Requester resolution (email lookups)
CREATE INDEX IF NOT EXISTS idx_magapp_users_lower_email
    ON magapp.users (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_vip_users_lower_email
    ON hub_tickets.vip_users (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_requester_names_email
    ON hub_tickets.requester_names (email);

CREATE INDEX IF NOT EXISTS idx_hub_users_lower_username
    ON hub.users (LOWER(username));

CREATE INDEX IF NOT EXISTS idx_hub_users_lower_email
    ON hub.users (LOWER(email));

-- Batch-details / history-based enrichments
CREATE INDEX IF NOT EXISTS idx_ticket_history_ticket_action_created
    ON hub_tickets.ticket_history (ticket_id, action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ticket_followups_ticket
    ON hub_tickets.ticket_followups (ticket_id);

CREATE INDEX IF NOT EXISTS idx_observers_ticket_active
    ON hub_tickets.observers (ticket_id)
    WHERE is_active = 1;

-- Tasks count (batch-details)
CREATE INDEX IF NOT EXISTS idx_user_tasks_ticket_ctx
    ON hub.user_tasks (context_source, context_id, statut);
