/**
 * Tâches automatiques propres à certains formulaires/demandes normalisées qui
 * ne passent pas (ou pas seulement) par le bloc « Tâches à réaliser » du
 * form-builder : boîte mail partagée, ligne/téléphone portable, prêt de
 * matériel. Les tâches sont affectées à un GROUPE de techniciens, liées au
 * ticket, et notifiées comme toute tâche assignée.
 *
 * Best-effort : un groupe introuvable/vide ne doit jamais annuler la demande.
 */
const { randomUUID } = require('crypto');
const { pgDb } = require('../../../shared/database');
const { oneBusinessDayBefore, answerDate } = require('../../../shared/business-days');
const tasksController = require('../../tasks/tasks.controller');
const labelService = require('./onboarding-task-label.service');

/** Groupe cible : préférence au paramétrage du formulaire, puis recherche par nom. */
async function findGroup(patterns = [], fallbackGroupId = null) {
    if (fallbackGroupId) {
        const group = await pgDb.get(
            'SELECT id, name FROM hub_tickets.technician_groups WHERE id = ? AND is_active = true',
            [fallbackGroupId]
        );
        if (group) return group;
    }
    for (const pattern of patterns) {
        const group = await pgDb.get(
            `SELECT id, name FROM hub_tickets.technician_groups
              WHERE is_active = true AND name ILIKE ? ORDER BY id LIMIT 1`,
            [`%${pattern}%`]
        );
        if (group) return group;
    }
    return null;
}

/** Crée une tâche de groupe liée à un ticket (une ligne par membre du groupe). */
async function createAutomaticTask({
    groupPatterns = [], fallbackGroupId = null, description, echeance = null,
    ticketId, ticketTitle = null, createdBy = 'request_form',
}) {
    try {
        const group = await findGroup(groupPatterns, fallbackGroupId);
        if (!group) return { ok: false, error: `Aucun groupe actif trouvé (${groupPatterns.join(', ')})` };
        const members = await pgDb.all(
            `SELECT u.username FROM hub_tickets.technician_group_members tgm
               JOIN hub.users u ON u.id = tgm.user_id
              WHERE tgm.group_id = ? AND u.username IS NOT NULL`,
            [group.id]
        );
        if (!members.length) return { ok: false, error: `Le groupe "${group.name}" n'a aucun membre` };

        const isTeamTask = members.length > 1;
        const teamGroupId = isTeamTask ? randomUUID() : null;
        const createdIds = [];
        for (const m of members) {
            const result = await pgDb.run(
                `INSERT INTO hub.user_tasks
                   (username, description, echeance, statut, is_team_task, team_group_id, team_group_name,
                    created_by, context_source, context_id, context_title, priority, is_public)
                 VALUES (?, ?, ?, 'a_faire', ?, ?, ?, ?, 'ticket', ?, ?, 'normale', false)`,
                [m.username, description, echeance || null, isTeamTask, teamGroupId, group.name,
                 createdBy, ticketId, ticketTitle || null]
            );
            createdIds.push(result.lastID);
        }
        try {
            await tasksController.notifyTaskAssignment({
                targets: members.map((m) => m.username),
                creatorUsername: createdBy,
                description,
                echeance: echeance || null,
                isTeamTask,
                contextTitle: ticketTitle || null,
                contextSource: 'ticket',
                contextId: ticketId,
            });
        } catch (e) { console.error('[special-form-tasks] notify failed:', e.message); }
        try {
            await pgDb.run(
                `INSERT INTO hub_tickets.ticket_history (ticket_id, user_id, action, field_name, old_value, new_value, comment)
                 VALUES (?, NULL, 'auto_task_created', NULL, NULL, NULL, ?)`,
                [ticketId, `Tâche "${description}" créée pour le groupe "${group.name}"`]
            );
        } catch (e) { console.error('[special-form-tasks] history log failed:', e.message); }
        return { ok: true, ids: createdIds, group: group.name, description, echeance: echeance || null };
    } catch (e) {
        console.error('[special-form-tasks] createAutomaticTask failed:', e.message);
        return { ok: false, error: e.message };
    }
}

/**
 * « Demande de boite mail partagée » :
 *  - création de la boîte (pas d'échéance : aucune date de traitement dans le formulaire) ;
 *  - si `datefin` est renseignée : archivage/suppression de la boîte à cette date.
 *    `datefin` est la date de fin de validité d'une boîte provisoire (élections,
 *    festival, commission…), pas une date de création. Cf. BPMN
 *    backend/modules/bpmn/templates/boite-mail-partagee.bpmn.
 */
async function boitePartagee({ answers = {}, ticketId, ticketTitle, suffix = '', fallbackGroupId = null }) {
    const results = [];
    results.push(await createAutomaticTask({
        groupPatterns: ['Messagerie', 'Administratif', 'Support et D_ploiement'],
        fallbackGroupId,
        description: `Créer la boîte mail partagée${suffix}`,
        ticketId, ticketTitle,
    }));
    const datefin = answerDate(answers.datefin);
    if (datefin) {
        results.push(await createAutomaticTask({
            groupPatterns: ['Messagerie', 'Administratif', 'Support et D_ploiement'],
            fallbackGroupId,
            description: `Archiver la boîte mail partagée${suffix}`,
            echeance: datefin,
            ticketId, ticketTitle,
        }));
    }
    return results;
}

/** « Demande de ligne et/ou téléphone portable » : préparation de la ligne. */
async function ligneMobile({ ticketId, ticketTitle, suffix = '', fallbackGroupId = null, echeance = null }) {
    return [await createAutomaticTask({
        groupPatterns: ['T_l phone', 'T_l phonie', 'Support et D_ploiement'],
        fallbackGroupId,
        description: `Préparer la ligne / le téléphone portable${suffix}`,
        echeance,
        ticketId, ticketTitle,
    })];
}

/**
 * « Prêt de matériel » (module externe, hors /request-forms/:id/submit) :
 *  - préparation à J-1 ouvré avant le début du prêt ;
 *  - suivi du retour à la date de fin du prêt.
 */
async function pretMateriel({ ticketId, ticketTitle, direction = null, nomDemandeur = null, start_date, end_date }) {
    const suffix = labelService.suffixForAgent({ directionRaw: direction, displayName: nomDemandeur });
    return [
        await createAutomaticTask({
            groupPatterns: ['Support et D_ploiement'],
            description: `Préparer le matériel${suffix}`,
            echeance: oneBusinessDayBefore(start_date),
            ticketId, ticketTitle, createdBy: 'prets',
        }),
        await createAutomaticTask({
            groupPatterns: ['Support et D_ploiement'],
            description: `Suivre le retour du matériel${suffix}`,
            echeance: answerDate(end_date),
            ticketId, ticketTitle, createdBy: 'prets',
        }),
    ];
}

module.exports = { createAutomaticTask, boitePartagee, ligneMobile, pretMateriel };
