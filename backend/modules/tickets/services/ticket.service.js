const { pgDb } = require('../../../shared/database');
const ticketRepo = require('../repositories/ticket.repository');
const closureService = require('./closure.service');
const historyRepo = require('../repositories/history.repository');
const slaRepo = require('../repositories/sla.repository');
const groupRepo = require('../repositories/ticket-group.repository');
const notificationService = require('./notification.service');
const assignmentService = require('./assignment.service');
const slaService = require('./sla.service');
const observerRepo = require('../repositories/observer.repository');
const ticketDto = require('../dtos/ticket.dto');
const { normalizeRole } = require('../middleware/ticket-permissions');
const teamsService = require('./teams.service');
const requesterNames = require('./requester-names.service');

function normalizeTicketType(type) {
    if (type === 1 || type === '1' || type === 'incident') return 1;
    if (type === 2 || type === '2' || type === 'request') return 2;
    if (type === 3 || type === '3' || type === 'problem') return 3;
    return type;
}

module.exports = {
    async findAll(filters, pagination, user) {
        const result = await ticketRepo.findAll(filters, pagination, user);
        return {
            data: result.data.map(t => ticketDto.toListDTO(t)),
            pagination: result.pagination,
        };
    },

    async getBatchDetails(ids) {
        const rows = await ticketRepo.findBatchDetails(ids);
        return rows.map(r => ({
            id: r.glpi_id,
            bundle_members: r.bundle_members || [],
            linked_tickets: r.problem_linked_tickets || [],
            waiting_reason: r.waiting_reason || null,
            history_count: parseInt(r.history_count) || 0,
            observer_count: parseInt(r.observer_count) || 0,
            followups_count: parseInt(r.followups_count) || 0,
            tasks_count: parseInt(r.tasks_count) || 0,
            calls_count: parseInt(r.calls_count) || 0,
            last_call_name: r.last_call_name || null,
            last_call_number: r.last_call_number || null,
            last_call_at: r.last_call_at || null,
            resolved_by_name: r.resolved_by_name || null,
            resolved_by_system: r.resolved_by_system === true || r.resolved_by_system === 't',
            closed_by_name: r.closed_by_name || null,
            closed_by_system: r.closed_by_system === true || r.closed_by_system === 't',
        }));
    },

    async findById(id, user) {
        const ticket = await ticketRepo.findById(id);
        if (!ticket) return null;
        return ticketDto.toDTO(ticket);
    },

    async create(data, user, options = {}) {
        // « Ticket déjà résolu » : le problème a été solutionné hors de l'outil et le
        // ticket n'est créé que pour documentation/statistiques. On l'enregistre
        // directement au statut Résolu (5), affecté au créateur, sans passer par le
        // workflow 1 → 5 ni par l'auto-affectation (qui reprendrait la main).
        const alreadyResolved = data.already_resolved === true || data.already_resolved === 'true';
        const RESOLVED_BEFORE_CREATION = 'Ce ticket a été résolu en amont de sa création';
        const solvedAt = alreadyResolved ? new Date() : null;
        const timeSpentMinutes = parseInt(data.time_spent_minutes, 10);
        const timeSpentSeconds = alreadyResolved && Number.isFinite(timeSpentMinutes) && timeSpentMinutes > 0
            ? timeSpentMinutes * 60
            : null;
        const ticketData = {
            ...data,
            type: normalizeTicketType(data.type) || 1,
            requester_name: data.requester_name || user.displayName || user.username,
            requester_email: data.requester_email || user.email,
            requester_phone: data.requester_phone || null,
            ...(alreadyResolved ? {
                status: 5,
                solution: data.solution || RESOLVED_BEFORE_CREATION,
                date_solved: solvedAt,
                time_spent_seconds: timeSpentSeconds
            } : {})
        };

        // Tickets du MagApp : le nom vient du navigateur, où /api/agents/me l'a remis en
        // forme « Nom Prénom » à partir de RH Studio — d'où des « Masson Martin » restés
        // en base à la place du « MASSON Martin » de l'annuaire. On lui préfère la forme
        // du cache ; à défaut on garde ce qu'a envoyé le client et la résolution part en
        // tâche de fond. Jamais d'attente AD sur une création.
        if (String(data.source || '').toLowerCase() === 'magapp') {
            ticketData.requester_name = await requesterNames.nomCanonique(
                ticketData.requester_email, ticketData.requester_name);
        }

        const ticketId = await ticketRepo.create(ticketData);

        // Save phone to user profile for next-time auto-fill
        if (ticketData.requester_phone) {
            try {
                await pgDb.run(
                    `UPDATE hub.users SET requester_phone = $1 WHERE LOWER(username) = LOWER($2)`,
                    [ticketData.requester_phone, user.username]
                );
            } catch (e) { console.error('[TICKET] save phone to user failed:', e.message); }
        }

        try {
            await historyRepo.log(ticketId, user.id, 'created', 'status', null,
                String(ticketData.status || 1),
                alreadyResolved ? 'Ticket créé déjà résolu' : 'Ticket créé',
                user.username);
        }
        catch (e) { console.error('[TICKET] history log failed:', e.message); }

        try { await slaService.applySLA(ticketId, ticketData); }
        catch (e) { console.error('[TICKET] SLA apply failed:', e.message); }

        if (alreadyResolved) {
            // Règle « VIP » conservée : on marque le demandeur VIP si besoin, mais on
            // n'exécute pas les règles d'affectation (Téléphonie notamment).
            try {
                await assignmentService.checkVipRequester({ glpi_id: ticketId, ...ticketData });
            } catch (e) { console.error('[TICKET] VIP check failed:', e.message); }

            // SLA : résolution à l'instant de création. Si un temps passé a été déclaré,
            // la 1re réponse est datée du début réel du travail (création - temps passé) ;
            // sinon on date les deux de la création (traitement immédiat).
            try {
                const sla = await slaRepo.findByTicket(ticketId);
                if (sla) {
                    const firstResponseAt = timeSpentSeconds
                        ? new Date(solvedAt.getTime() - timeSpentSeconds * 1000)
                        : solvedAt;
                    await slaRepo.markResolvedBeforeCreation(ticketId, firstResponseAt, solvedAt);
                }
            } catch (e) { console.error('[TICKET] SLA already-resolved failed:', e.message); }

            // Affectation explicite au créateur avant toute règle automatique.
            try {
                await assignmentService.assign(
                    ticketId,
                    { technician_id: user.id, technician_username: user.username, skipNotification: true },
                    user
                );
            } catch (e) { console.error('[TICKET] assign creator failed:', e.message); }

            // Même instant que date_solved (colonne naïve Paris / historique UTC).
            try {
                await historyRepo.log(ticketId, user.id, 'solved', 'solution', null,
                    ticketData.solution,
                    timeSpentMinutes > 0
                        ? `Résolu en amont de la création — ${timeSpentMinutes} min passées sur le problème`
                        : 'Résolu en amont de la création',
                    user.username, solvedAt);
            } catch (e) { console.error('[TICKET] solved history log failed:', e.message); }
        }

        // skipNotification : utilisé par le formulaire "Arrivée d'agent"
        // (request-forms.controller.js), qui enrichit le contenu du ticket
        // (notice manager + lien formulaire, cf. triggerOnboardingRhStudio)
        // et le statut AVANT de déclencher lui-même cette notification, pour
        // que l'email de confirmation au demandeur reflète ce contenu final
        // plutôt que le contenu brut à la création.
        // Un ticket « déjà résolu » est purement documentaire : ni email de création ni
        // email de résolution ne doivent être envoyés au demandeur.
        if (!options.skipNotification && !alreadyResolved) {
            try { await notificationService.trigger('ticket.created', { ticket_id: ticketId, user }); }
            catch (e) { console.error('[TICKET] notification failed:', e.message); }
        }

        // Ajouter les observateurs si fournis
        if (data.observer_ids && Array.isArray(data.observer_ids)) {
            for (const obs of data.observer_ids) {
                try {
                    let userId = obs.user_id;
                    if (!userId) {
                        const existing = await pgDb.get('SELECT id FROM hub.users WHERE LOWER(username) = LOWER($1)', [obs.username || '']);
                        if (existing) {
                            userId = existing.id;
                        } else {
                            const result = await pgDb.run(
                                'INSERT INTO hub.users (username, displayname, email, role) VALUES ($1, $2, $3, $4) ON CONFLICT (username) DO UPDATE SET displayname = EXCLUDED.displayname RETURNING id',
                                [obs.username || obs.name, obs.name || obs.username, obs.email || '', 'user']
                            );
                            userId = result.lastID || result.id;
                        }
                    }
                    if (userId) {
                        await observerRepo.add(ticketId, userId, { displayName: obs.name, username: obs.username, email: obs.email });
                    }
                } catch (e) {
                    console.error('[TICKET] add observer failed for obs=%j:', { user_id: obs.user_id, username: obs.username }, e.message);
                }
            }
        }

        // Un ticket déjà résolu est documentaire : aucune carte Teams (crise ou
        // résolution) ne doit être publiée.
        if (!alreadyResolved) {
            process.nextTick(async () => {
                try {
                    await teamsService.notifyCrisis(ticketId);
                } catch (e) {
                    console.error('[TEAMS] notify failed:', e.message);
                }
            });
        }

        // Les règles d'auto-affectation sont désactivées pour un ticket déjà résolu :
        // elles pourraient remplacer le créateur par un autre technicien ou un groupe.
        if (!alreadyResolved) {
            process.nextTick(async () => {
                try {
                    await assignmentService.autoAssign({ glpi_id: ticketId, ...ticketData });
                } catch (e) {
                    console.error('[AUTO-ASSIGN]', e.message);
                }
            });
        }

        return ticketId;
    },

    async update(id, data, user) {
        const ticket = await ticketRepo.findById(id);
        if (!ticket) throw new Error('Ticket non trouvé');

        const oldValues = {};
        for (const key of Object.keys(data)) {
            oldValues[key] = ticket[key];
        }

        await ticketRepo.update(id, data);

        // Les champs "demandeur" (nom + email) sont consolidés en un seul événement
        // "requester_changed" au lieu de plusieurs lignes 'updated' séparées.
        const REQUESTER_FIELDS = ['requester_name', 'email_alt', 'requester_email_22'];
        const changedRequesterFields = REQUESTER_FIELDS.filter(
            f => Object.prototype.hasOwnProperty.call(data, f) && oldValues[f] !== data[f]
        );
        if (changedRequesterFields.length > 0) {
            const nameChanged = changedRequesterFields.includes('requester_name');
            const emailChanged = changedRequesterFields.some(f => f !== 'requester_name');

            const parts = [];
            if (nameChanged) parts.push(`Nom : ${oldValues.requester_name || '—'} → ${data.requester_name || '—'}`);
            if (emailChanged) parts.push(`Email : ${oldValues.email_alt || oldValues.requester_email_22 || '—'} → ${data.email_alt || data.requester_email_22 || '—'}`);

            const oldPrimary = nameChanged ? String(oldValues.requester_name || '') : String(oldValues.email_alt || oldValues.requester_email_22 || '');
            const newPrimary = nameChanged ? String(data.requester_name || '') : String(data.email_alt || data.requester_email_22 || '');

            await historyRepo.log(
                id, user.id, 'requester_changed', nameChanged ? 'demandeur' : 'email_demandeur',
                oldPrimary, newPrimary, parts.join(' | '), user.username
            );
        }

        for (const key of Object.keys(data)) {
            if (REQUESTER_FIELDS.includes(key)) continue;
            if (oldValues[key] !== data[key]) {
                await historyRepo.log(id, user.id, 'updated', key, String(oldValues[key] || ''), String(data[key] || ''), null, user.username);
            }
        }

        // Synchroniser les observateurs si fournis
        if (data.observer_ids && Array.isArray(data.observer_ids)) {
            const existing = await observerRepo.findByTicket(id);
            const existingIds = existing.map(o => o.user_id);
            const newIds = data.observer_ids.map(o => o.user_id).filter(Boolean);

            // Supprimer ceux qui ne sont plus dans la liste
            for (const obs of existing) {
                if (!newIds.includes(obs.user_id)) {
                    try { await observerRepo.remove(id, obs.user_id); } catch (e) { console.error('[TICKET] remove observer failed:', e.message); }
                }
            }

            // Ajouter les nouveaux
            for (const obs of data.observer_ids) {
                let userId = obs.user_id;
                if (!userId) {
                    const existing = await pgDb.get('SELECT id FROM hub.users WHERE LOWER(username) = LOWER($1)', [obs.username || '']);
                    if (existing) {
                        userId = existing.id;
                    } else {
                        const result = await pgDb.run(
                            'INSERT INTO hub.users (username, displayname, email, role) VALUES ($1, $2, $3, $4) ON CONFLICT (username) DO UPDATE SET displayname = EXCLUDED.displayname RETURNING id',
                            [obs.username || obs.name, obs.name || obs.username, obs.email || '', 'user']
                        );
                        userId = result.lastID || result.id;
                    }
                }
                if (userId && !existingIds.includes(userId)) {
                    try {
                        await observerRepo.add(id, userId, { displayName: obs.name, username: obs.username, email: obs.email });
                    } catch (e) { console.error('[TICKET] add observer failed for obs=%j:', { user_id: obs.user_id, username: obs.username }, e.message); }
                }
            }
        }

        // Notify Teams if ticket meets crisis criteria
        process.nextTick(async () => {
            try {
                await teamsService.notifyCrisis(id);
            } catch (e) {
                console.error('[TEAMS] notify failed on update:', e.message);
            }
        });
    },

    async setSolution(id, solution, user, options = {}) {
        // Un SEUL instant de référence pour la résolution : la date du ticket
        // (colonne naïve heure de Paris, reconvertie par le repository) et
        // l'événement d'historique (timestamptz) doivent raconter la même chose.
        // Avant, date_solved recevait un ISO UTC brut interprété comme heure de
        // Paris → ticket #45884 affiché résolu 1 h trop tôt par rapport au
        // commentaire/historique de résolution.
        await closureService.assertNoPendingArbitrage(id);
        const solvedAt = new Date();
        // Résolu = statut 5 (sémantique GLPI). La clôture (6) se fait séparément.
        await ticketRepo.update(id, { solution, status: 5, date_solved: solvedAt });

        // Historique et SLA ne doivent JAMAIS empêcher la notification de résolution :
        // on isole chaque étape pour que l'envoi du mail au demandeur survive à leur échec.
        try { await historyRepo.log(id, user.id, 'solved', 'solution', null, solution, 'Solution fournie', user.username, solvedAt); }
        catch (e) { console.error('[TICKET] solved history log failed:', e.message); }

        try {
            const sla = await slaRepo.findByTicket(id);
            if (sla) await slaRepo.updateSlaStatus(sla.id, 'ok');
        } catch (e) { console.error('[TICKET] SLA update on solve failed:', e.message); }

        try {
            await notificationService.trigger('ticket.resolved', {
                ticket_id: id, user, solution,
                send_to_requester: options.send_to_requester !== false && options.send_to_requester !== 'false',
                cc_observers: options.cc_observers === true || options.cc_observers === 'true',
                cc_technicians: options.cc_technicians === true || options.cc_technicians === 'true',
            });
        }
        catch (e) { console.error('[TICKET] ticket.resolved notification failed:', e.message); }

        process.nextTick(async () => {
            try {
                await teamsService.notifyResolved(id);
            } catch (e) {
                console.error('[TEAMS] notifyResolved failed:', e.message);
            }
        });
    },

    async resolveProblem(problemId, autoResolveLinked, solution, user) {
        // 1. Resolve the problem ticket itself
        await this.setSolution(problemId, solution, user);

        const resolved = [];
        const failures = [];

        // 2. Resolve linked tickets if requested
        if (autoResolveLinked) {
            // Collect all tickets to resolve: group siblings + problem-linked tickets
            const toResolve = new Set();

            // 2a. Group siblings (same ticket_group_members group)
            const siblingIds = await groupRepo.getSiblingIds(problemId);
            for (const sid of siblingIds) toResolve.add(sid);

            // 2b. Problem-linked tickets (via problem_ticket_id)
            const linkedTickets = await pgDb.all(`
                SELECT tgm.ticket_id
                FROM hub_tickets.ticket_group_members tgm
                JOIN hub_tickets.ticket_groups tg ON tgm.group_id = tg.id
                WHERE tg.problem_ticket_id = $1
            `, [problemId]);
            for (const row of linkedTickets) toResolve.add(row.ticket_id);

            // 2c. Resolve all collected tickets with the user's solution — les échecs
            // étaient auparavant seulement logués côté serveur (console.error), donc
            // invisibles pour l'agent : "ça s'exécute sans erreur mais rien n'est
            // résolu". On les remonte désormais dans la réponse de l'API.
            for (const ticketId of toResolve) {
                try {
                    await this.setSolution(ticketId, solution, user);
                    resolved.push(ticketId);
                } catch (e) {
                    console.error(`[PROBLEM-RESOLVE] Failed to resolve linked ticket #${ticketId}:`, e.message, e.stack);
                    failures.push({ ticketId, error: e.message });
                }
            }
        }

        return { resolved, failures };
    },

    async softDelete(id, user) {
        const { pool } = require('../../../shared/database');

        // Supprimer les tâches liées à ce ticket
        await pool.query(
            'DELETE FROM hub.user_tasks WHERE context_source = $1 AND context_id = $2',
            ['ticket', id]
        );

        await ticketRepo.softDelete(id);
        await historyRepo.log(id, user.id, 'deleted', 'status', null, '8', 'Ticket supprimé', user.username);
    },

    async getSourceEvolution(opts) {
        return ticketRepo.getSourceEvolution(opts);
    },

    async getTicketsStats(filters) {
        return ticketRepo.getTicketsStats(filters);
    },

    async getDashboardStats(user, filters = {}) {
        const stats = await ticketRepo.getDashboardStats();
        const myStats = await ticketRepo.getMyStats(user.username);
        const userCounts = await ticketRepo.getDashboardUserCounts(user, {
            showResolved: filters.show_resolved,
            showRejected: filters.show_rejected,
        });
        const timeStats = await ticketRepo.getTimeStats();
        const weekStats = await ticketRepo.getResolvedWeekTimeStats();
        // Stats filtrées (selon les filtres actifs de la liste) — affichées à côté du global.
        // show_resolved/show_rejected ne comptent pas comme un "filtre actif" ici : ils ne
        // servent qu'à ajuster les compteurs des boutons ci-dessus.
        const { show_resolved, show_rejected, ...listFilters } = filters || {};
        const hasFilters = Object.values(listFilters).some(v => v !== undefined && v !== null && v !== '');
        const filtered = hasFilters ? await ticketRepo.getDashboardStats(listFilters) : null;
        return {
            ...stats,
            filtered: filtered || null,
            my_tickets: myStats?.total || 0,
            user_counts: userCounts || {},
            avg_waiting_seconds_active: timeStats?.avg_waiting_seconds_active || 0,
            avg_active_seconds_resolved_week: weekStats?.avg_active_seconds_week || 0,
            resolved_week_count: weekStats?.resolved_count || 0,
            avg_age_open_seconds: timeStats?.avg_age_open_seconds || 0,
        };
    },

    async getMyStats(user) {
        return ticketRepo.getMyStats(user.id);
    },

    async saveDailyKpiSnapshot() {
        // La snapshot reprend la série recalculée (source de vérité unique) :
        // les compteurs live et la reconstruction historique ne peuvent pas
        // diverger.
        const series = await ticketRepo.getDailyTicketSeries(60);
        const today = series.length ? series[series.length - 1] : null;
        if (!today) {
            console.warn('[KPI HISTORY] Série journalière vide — snapshot ignoré');
            return;
        }
        await ticketRepo.saveKpiSnapshot({
            snapshot_date: today.snapshot_date,
            total: today.total || 0,
            open: today.open || 0,
            new: today.new || 0,
            in_progress: today.in_progress || 0,
            waiting: today.waiting || 0,
            critical_open: today.critical_open || 0,
            resolved: today.resolved || 0,
            closed: today.closed || 0,
            problems: today.problems || 0,
            vip_total: today.vip_total || 0,
            open_incident: today.open_incident || 0,
            open_request: today.open_request || 0,
            avg_age_open_seconds: today.avg_age_open_seconds || 0,
            avg_waiting_seconds_active: today.avg_waiting_seconds_active || 0,
            avg_active_seconds_week: today.avg_active_seconds_week || 0,
            resolved_week_count: today.resolved_week_count || 0,
        });
        console.log(`[KPI HISTORY] Snapshot sauvegardé pour ${today.snapshot_date}`);
    },

    async getKpiHistory(days = 30) {
        return ticketRepo.getKpiHistory(days);
    },

    async backfillKpiHistory(days = 30) {
        const count = await ticketRepo.backfillKpiHistory(days);
        console.log(`[KPI HISTORY] Rétro-calcul : ${count} snapshots générés sur ${days} jours`);
        return count;
    },

    async getDailyMetrics() {
        return ticketRepo.getDailyMetricsWithRollingAverage();
    },

    async getDurationBuckets() {
        return ticketRepo.getDurationBuckets();
    },
};
