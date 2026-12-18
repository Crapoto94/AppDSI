const { pgDb, getSqlite } = require('../../../shared/database');
const { getAppBaseUrl, getAppBaseUrlSync, getMagappBaseUrl } = require('../../../shared/app_url');

// Les demandeurs suivent leurs tickets dans MagApp (le DSI Hub est réservé à la DSI).
async function magappBase() {
    let base = '';
    try { base = await getMagappBaseUrl(); } catch (e) { /* repli */ }
    if (!base || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(base)) base = 'https://magapp.ivry.local';
    return String(base).replace(/\/+$/, '');
}

module.exports = {
    async trigger(event, context) {
        try {
            // Check if mail is enabled locally in SQLite before doing anything
            const sqlite = getSqlite();
            const mailSettings = await sqlite.get('SELECT global_enable FROM mail_settings WHERE id = 1');
            if (!mailSettings || !mailSettings.global_enable) {
                console.log('[NOTIFICATION] Mail sending disabled locally, skipping trigger');
                return;
            }

            const triggers = await pgDb.all(`
                SELECT nt.*, ntr.recipient_type
                FROM hub_tickets.notification_triggers ntr
                JOIN hub_tickets.notification_templates nt ON ntr.template_slug = nt.slug
                WHERE ntr.event = $1 AND ntr.is_active = true AND nt.is_active = true
            `, [event]);

            if (!triggers.length) return;

            const ticket = await pgDb.get(`
                SELECT t.*, ta.technician_id
                FROM hub_tickets.tickets t
                LEFT JOIN hub_tickets.ticket_assignments ta ON t.glpi_id = ta.ticket_id
                WHERE t.glpi_id = $1
            `, [context.ticket_id]);

            if (!ticket) return;

            // Le demandeur peut être décoché lors de la résolution : on retire alors
            // son adresse de tous les déclencheurs, y compris des copies cochées.
            const skipRequester = event === 'ticket.resolved' && context.send_to_requester === false;
            let requesterEmails = new Set();
            if (skipRequester) {
                const requesterRecipients = await this.getRecipients('requester', ticket, context);
                if (ticket.requester?.email) requesterRecipients.push({ email: ticket.requester.email });
                requesterEmails = new Set(
                    requesterRecipients.map(r => String(r.email || '').toLowerCase()).filter(Boolean)
                );
            }

            // Copies cochées par le technicien lors de la résolution (modale ou zone
            // de réponse) : ajoutées au mail de résolution et dédupliquées des
            // destinataires déjà configurés dans les déclencheurs administrateur.
            let extraRecipients = [];
            if (event === 'ticket.resolved' && (context.cc_observers || context.cc_technicians)) {
                const types = [];
                if (context.cc_observers) types.push('watchers');
                if (context.cc_technicians) types.push('technician');
                for (const type of types) {
                    extraRecipients.push(...await this.getRecipients(type, ticket, context));
                }
            }
            if (skipRequester) {
                extraRecipients = extraRecipients.filter(r => !requesterEmails.has(String(r.email || '').toLowerCase()));
            }

            for (const trigger of triggers) {
                const recipients = await this.getRecipients(trigger.recipient_type, ticket, context);
                for (const r of extraRecipients) {
                    if (!recipients.some(x => x.email?.toLowerCase() === r.email?.toLowerCase())) recipients.push(r);
                }
                // URL publique résolue une seule fois par lot : `{{app_url}}` doit
                // pointer sur le domaine de prod, jamais sur localhost.
                const app_url = await getAppBaseUrl();
                const magapp_url = await magappBase();
                const recipient_type = trigger.recipient_type;
                for (const recipient of recipients) {
                    if (!recipient.email) continue;
                    if (skipRequester && requesterEmails.has(String(recipient.email).toLowerCase())) continue;

                    // Tickets ouverts depuis le DSI Hub, MagApp ou le chat : le demandeur a déjà
                    // vu sa demande à l'écran, on lui envoie un accusé simple (pas de rappel du contenu).
                    let bodyHtml = (event === 'ticket.created' && trigger.recipient_type === 'requester' && this.isAppSource(ticket.source))
                        ? this.simpleCreatedBody({ ticket, recipient, magapp_url })
                        : this.fillTemplate(trigger.body_html, { ...context, ticket, recipient, app_url, magapp_url, recipient_type });
                    const subject = this.fillTemplate(trigger.subject, { ...context, ticket, recipient, app_url, magapp_url, recipient_type });

                    const dup = await pgDb.get(`
                        SELECT id FROM hub_tickets.notification_queue
                        WHERE ticket_id = $1 AND recipient_email = $2 AND subject = $3 AND status IN ('pending', 'sent') AND created_at > NOW() - INTERVAL '1 hour'
                    `, [context.ticket_id, recipient.email, subject]);
                    if (dup) continue;
                    // Mail de résolution au demandeur : enquête de satisfaction (note de 1 à 5 étoiles).
                    if (event === 'ticket.resolved' && trigger.recipient_type === 'requester') {
                        try {
                            const block = await require('./satisfaction.service').createSurveyBlock(context.ticket_id, recipient.email, app_url);
                            bodyHtml = /<\/body>/i.test(bodyHtml) ? bodyHtml.replace(/<\/body>/i, `${block}</body>`) : bodyHtml + block;
                        } catch (e) { console.error('[NOTIFICATION] enquête de satisfaction :', e.message); }
                    }
                    await pgDb.run(`
                        INSERT INTO hub_tickets.notification_queue
                            (ticket_id, recipient_email, recipient_name, subject, body_html, status)
                        VALUES ($1, $2, $3, $4, $5, 'pending')
                    `, [context.ticket_id, recipient.email, recipient.name, subject, bodyHtml]);
                }
            }
        } catch (error) {
            console.error('[NOTIFICATION] Error triggering event:', event, error.message, error.stack);
        }
    },

    async getRecipients(recipientType, ticket, context) {
        const recipients = [];

        switch (recipientType) {
            case 'requester': {
                // Email demandeur fiable : le champ GLPI 22 (requester_email_22) contient
                // parfois l'email du technicien ; email_alt (champ 34) porte alors le vrai
                // demandeur. On applique la même résolution que partout ailleurs (cf. ticket.repository).
                const requesterEmail = (ticket.email_alt && ticket.email_alt.trim())
                    ? ticket.email_alt.trim()
                    : ticket.requester_email_22;
                if (requesterEmail) {
                    recipients.push({ email: requesterEmail, name: ticket.requester_name });
                }
                break;
            }
            case 'technician':
                if (ticket.technician_id) {
                    const tech = await pgDb.get('SELECT email, displayName FROM hub.users WHERE id = $1', [ticket.technician_id]);
                    if (tech?.email) recipients.push({ email: tech.email, name: tech.displayName });
                }
                break;
            case 'supervisor': {
                const supervisors = await pgDb.all(`
                    SELECT DISTINCT u.email, u.displayName
                    FROM hub.users u
                    JOIN hub_tickets.technician_group_members tgm ON u.id = tgm.user_id
                    JOIN hub_tickets.ticket_assignments ta ON ta.group_id = tgm.group_id
                    WHERE ta.ticket_id = $1 AND u.role IN ('supervisor', 'admin', 'superadmin')
                `, [context.ticket_id]);
                recipients.push(...supervisors.filter(s => s.email).map(s => ({ email: s.email, name: s.displayName })));
                break;
            }
            case 'admin': {
                const admins = await pgDb.all(
                    "SELECT email, displayName FROM hub.users WHERE role IN ('admin', 'superadmin') AND email IS NOT NULL"
                );
                recipients.push(...admins.map(a => ({ email: a.email, name: a.displayName })));
                break;
            }
            case 'watchers': {
                const watchers = await pgDb.all(`
                    SELECT DISTINCT u.email, u.displayName
                    FROM hub_tickets.observers o
                    JOIN hub.users u ON o.user_id = u.id
                    WHERE o.ticket_id = $1 AND o.is_active = 1
                `, [context.ticket_id]);
                recipients.push(...watchers.filter(w => w.email).map(w => ({ email: w.email, name: w.displayName })));
                break;
            }
            case 'group': {
                const groupMembers = await pgDb.all(`
                    SELECT DISTINCT u.email, u.displayName
                    FROM hub_tickets.technician_group_members tgm
                    JOIN hub.users u ON tgm.user_id = u.id
                    JOIN hub_tickets.ticket_assignments ta ON ta.group_id = tgm.group_id
                    WHERE ta.ticket_id = $1
                `, [context.ticket_id]);
                recipients.push(...groupMembers.filter(g => g.email).map(g => ({ email: g.email, name: g.displayName })));
                break;
            }
            default:
                if (context.recipient_email) {
                    recipients.push({ email: context.recipient_email, name: context.recipient_name });
                }
        }

        // Déduplication
        const seen = new Set();
        return recipients.filter(r => {
            const key = r.email?.toLowerCase();
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    },

    /** Ticket ouvert depuis une application (DSI Hub, MagApp, chat) plutôt que par mail, téléphone… */
    isAppSource(source) {
        return ['hub', 'magapp', 'live'].includes(String(source || '').trim().toLowerCase());
    },

    simpleCreatedBody({ ticket, recipient, magapp_url }) {
        const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const id = ticket?.glpi_id;
        const isIncident = String(ticket?.type) === '1';
        const kind = isIncident ? 'incident' : 'demande';
        const badge = isIncident
            ? '<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#fef2f2;color:#b91c1c;font-size:12px;font-weight:700">Incident</span>'
            : '<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#eff6ff;color:#1d4ed8;font-size:12px;font-weight:700">Demande</span>';
        return `<p style="margin:0 0 8px 0">${badge}</p>
<h2 style="margin:0 0 16px 0;font-size:20px;line-height:1.35;color:#1e293b">${esc(ticket?.title)}</h2>
<p style="margin:0 0 12px 0">Bonjour ${esc(recipient?.name || 'Utilisateur')},</p>
<p style="margin:0 0 12px 0">Votre ${kind} a bien été ${isIncident ? 'enregistré' : 'enregistrée'} sous le numéro <strong>#${id}</strong>.</p>
<p style="margin:0 0 20px 0">Nos équipes en ont pris connaissance et reviennent vers vous rapidement.</p>
<p style="margin:0"><a href="${magapp_url}/?ticket=${id}" style="display:inline-block;background:#6366f1;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:600">${isIncident ? 'Suivre mon incident' : 'Suivre ma demande'}</a></p>`;
    },

    fillTemplate(template, context) {
        const { ticket, recipient, user, oldStatus, newStatus, solution, sla_data, sla_type, comment } = context;

        const vars = {
            app_name: 'DSI Hub',
            app_url: context.app_url || getAppBaseUrlSync(),
            ticket_id: ticket?.glpi_id || context.ticket_id,
            ticket_title: ticket?.title || '',
            ticket_content: ticket?.content || '',
            priority_label: ({ 2: 'Basse', 3: 'Normale', 4: 'Haute', 5: 'Tres haute' })[ticket?.priority] || 'Normale',
            type_label: ({ 1: 'Incident', 2: 'Demande' })[ticket?.type] || ticket?.type || '',
            status_label: ['Nouveau', 'Assigné', 'En cours', 'En attente', 'En attente', 'Résolu', 'Fermé', 'Rejeté'][(ticket?.status || 1) - 1] || '',
            requester_name: ticket?.requester_name || '',
            recipient_name: recipient?.name || 'Utilisateur',
            assignee_name: recipient?.name || '',
            technician_name: user?.displayName || user?.username || 'Technicien',
            author_name: user?.displayName || user?.username || '',
            old_status: ['Nouveau', 'Assigné', 'En cours', 'En attente', 'En attente', 'Résolu', 'Fermé', 'Rejeté'][(oldStatus || 1) - 1] || '',
            new_status: ['Nouveau', 'Assigné', 'En cours', 'En attente', 'En attente', 'Résolu', 'Fermé', 'Rejeté'][(newStatus || 1) - 1] || '',
            solution_text: solution || ticket?.solution || '',
            sla_type: sla_type === 'first_response' ? '1ère réponse' : 'Résolution',
            sla_deadline: sla_data?.resolution_target || sla_data?.first_response_target || '',
            comment_content: comment?.content || '',
            reopened_by: user?.displayName || user?.username || '',
            reply_url: context.reply_url || '',
            magapp_url: context.magapp_url || '',
            // Lien « voir le ticket » : MagApp pour le demandeur, DSI Hub pour la DSI.
            ticket_url: (context.recipient_type === 'requester' && context.magapp_url)
                ? `${context.magapp_url}/?ticket=${ticket?.glpi_id || context.ticket_id}`
                : `${context.app_url || getAppBaseUrlSync()}/tickets/${ticket?.glpi_id || context.ticket_id}`,
        };

        let result = template;
        for (const [key, value] of Object.entries(vars)) {
            result = result.replaceAll(`{{${key}}}`, String(value ?? ''));
        }
        return result;
    },

    async processQueue(sendMailFn) {
        const pending = await pgDb.all(`
            SELECT * FROM hub_tickets.notification_queue
            WHERE status = 'pending'
            ORDER BY created_at ASC
            LIMIT 20
        `);

        if (pending.length > 0) {
            console.log(`[NOTIFICATION-QUEUE] Processing ${pending.length} items`);
        }

        for (const item of pending) {
            try {
                console.log(`[NOTIFICATION-QUEUE] Sending to ${item.recipient_email}: ${item.subject}`);
                await sendMailFn(item.recipient_email, item.subject, item.body_html, [], 'ticket');
                await pgDb.run(
                    "UPDATE hub_tickets.notification_queue SET status = 'sent', sent_at = $1 WHERE id = $2",
                    [new Date(), item.id]
                );
                await pgDb.run(`
                    INSERT INTO hub_tickets.notification_logs
                        (ticket_id, event, recipient_email, recipient_name, subject, status)
                    VALUES ($1, $2, $3, $4, $5, 'sent')
                `, [item.ticket_id, 'notification_sent', item.recipient_email, item.recipient_name, item.subject]);
                console.log(`[NOTIFICATION-QUEUE] Sent to ${item.recipient_email}: ${item.subject}`);
            } catch (error) {
                await pgDb.run(
                    "UPDATE hub_tickets.notification_queue SET status = 'failed', error_message = $1 WHERE id = $2",
                    [error.message, item.id]
                );
                console.error(`[NOTIFICATION-QUEUE] Failed for ${item.recipient_email}:`, error.message);
            }
        }
    },
};
