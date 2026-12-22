const fs = require('fs');
const journalAuto = require('./journal-auto');
const gouvernance = require('./gouvernance');
const path = require('path');
const { pgDb, getSqlite, pool } = require('../../shared/database');
const { logMouchard } = require('../../shared/utils');
const storage = require('../../shared/storage');
const { isSuperAdmin } = require('../../shared/middleware');

const MODULE = 'projets';

let sendMailFn = null;
const setSendMail = (fn) => { sendMailFn = fn; };

// ============================================
// UTILITAIRES
// ============================================

async function estPMO(username) {
    try {
        const db = getSqlite();
        if (!db) return false;
        const user = await db.get('SELECT u.id FROM user_tiles ut JOIN users u ON u.id = ut.user_id WHERE ut.tile_id = 24 AND u.username = ?', [username]);
        return !!user;
    } catch { return false; }
}

async function isAdminOrPMO(user) {
    if (isSuperAdmin(user) || user?.role === 'admin') return true;
    return estPMO(user?.username);
}

// Retourne la liste de codes services dans le périmètre d'un PMO (via ses affectations org)
async function getPmoServiceCodes(pmoUsername) {
    try {
        const assignments = await pgDb.all(
            `SELECT service_code, secteur_code, direction_code FROM projets.pmo_assignments WHERE LOWER(pmo_username) = LOWER($1)`,
            [pmoUsername]
        );
        const serviceCodes = new Set();
        for (const a of assignments) {
            if (a.service_code) {
                serviceCodes.add(a.service_code.toLowerCase());
            } else if (a.secteur_code) {
                try {
                    const svcs = await pgDb.all(
                        `SELECT DISTINCT "SERVICE" as code FROM oracle.rh_siim_organigramme WHERE "SECTEUR" = $1 AND "SERVICE" IS NOT NULL AND "SERVICE" != ''`,
                        [a.secteur_code]
                    );
                    for (const s of svcs) if (s.code) serviceCodes.add(s.code.toLowerCase());
                } catch {}
            } else if (a.direction_code) {
                try {
                    const svcs = await pgDb.all(
                        // Certains services (ex. BF8 « Bureau des projets ») n'existent dans l'organigramme que
                        // comme AFFECT, avec SERVICE vide : on les inclut en plus des SERVICE renseignés.
                        `SELECT DISTINCT "SERVICE" as code FROM oracle.rh_siim_organigramme WHERE "DIRECTION" = $1 AND "SERVICE" IS DISTINCT FROM "DIRECTION" AND "SERVICE" IS NOT NULL AND "SERVICE" != ''
                         UNION
                         SELECT DISTINCT "AFFECT" as code FROM oracle.rh_siim_organigramme WHERE "DIRECTION" = $1 AND "SERVICE" IS NULL AND "AFFECT" IS NOT NULL AND "AFFECT" != '' AND "AFFECT" != "DIRECTION"`,
                        [a.direction_code]
                    );
                    for (const s of svcs) if (s.code) serviceCodes.add(s.code.toLowerCase());
                } catch {}
            }
        }
        return Array.from(serviceCodes);
    } catch { return []; }
}

// Retourne tous les usernames d'agents assignés à un PMO (direct + unités org + chefs de projet)
async function getPmoAgentUsernames(pmoUsername) {
    try {
        const assignments = await pgDb.all(
            `SELECT agent_username, service_code, secteur_code, direction_code FROM projets.pmo_assignments WHERE LOWER(pmo_username) = LOWER($1)`,
            [pmoUsername]
        );
        const usernames = new Set();
        const db = getSqlite();

        // Helper: resolve chef de projet usernames for a list of service codes
        const addChefsByServices = async (serviceCodes) => {
            if (serviceCodes.length === 0) return;
            const cpRows = await pgDb.all(
                `SELECT DISTINCT chef_projet_username FROM projets.chef_projet_services WHERE LOWER(service_code) = ANY($1)`,
                [serviceCodes.map(s => s.toLowerCase())]
            );
            for (const r of cpRows) {
                if (r.chef_projet_username) usernames.add(r.chef_projet_username.toLowerCase());
            }
        };

        for (const a of assignments) {
            if (a.agent_username) usernames.add(a.agent_username.toLowerCase());
            if ((a.service_code || a.secteur_code || a.direction_code) && db) {
                let rows = [];
                let serviceCodesForChefs = [];
                if (a.service_code) {
                    rows = await db.all('SELECT username FROM users WHERE LOWER(service_code) = LOWER(?)', [a.service_code]);
                    serviceCodesForChefs = [a.service_code];
                } else if (a.secteur_code) {
                    try {
                        const services = await pgDb.all(
                            `SELECT DISTINCT "SERVICE" as service_code FROM oracle.rh_siim_organigramme WHERE "SECTEUR" = $1`,
                            [a.secteur_code]
                        );
                        for (const svc of services) {
                            const users = await db.all('SELECT username FROM users WHERE LOWER(service_code) = LOWER(?)', [svc.service_code]);
                            rows = rows.concat(users);
                            serviceCodesForChefs.push(svc.service_code);
                        }
                    } catch {}
                } else if (a.direction_code) {
                    try {
                        const services = await pgDb.all(
                            `SELECT DISTINCT "SERVICE" as service_code FROM oracle.rh_siim_organigramme WHERE "DIRECTION" = $1 AND "SERVICE" IS NOT NULL AND "SERVICE" IS DISTINCT FROM "DIRECTION"
                             UNION
                             SELECT DISTINCT "AFFECT" as service_code FROM oracle.rh_siim_organigramme WHERE "DIRECTION" = $1 AND "SERVICE" IS NULL AND "AFFECT" IS NOT NULL AND "AFFECT" != '' AND "AFFECT" != "DIRECTION"`,
                            [a.direction_code]
                        );
                        for (const svc of services) {
                            const users = await db.all('SELECT username FROM users WHERE LOWER(service_code) = LOWER(?)', [svc.service_code]);
                            rows = rows.concat(users);
                            serviceCodesForChefs.push(svc.service_code);
                        }
                    } catch {}
                }
                for (const r of rows) if (r.username) usernames.add(r.username.toLowerCase());
                // Also resolve chefs de projet assigned to these services
                await addChefsByServices(serviceCodesForChefs);
            }
        }
        return Array.from(usernames);
    } catch { return []; }
}

async function genererCodeProjet() {
    const annee = new Date().getFullYear();
    const dernier = await pgDb.get(
        `SELECT code FROM projets WHERE code LIKE $1 ORDER BY id DESC LIMIT 1`,
        [`PROJ-${annee}-%`]
    );
    let num = 1;
    if (dernier) {
        const match = dernier.code.match(/-(\d+)$/);
        if (match) num = parseInt(match[1]) + 1;
    }
    return `PROJ-${annee}-${String(num).padStart(3, '0')}`;
}

// dateEntree (optionnel) : date métier de l'événement (ex. date de la réunion) ; à défaut, maintenant.
async function ajouterJournal(projetId, typeEntree, message, details, username, dateEntree = null) {
    await pgDb.run(
        `INSERT INTO projet_journal (projet_id, type_entree, message, details, username, date_entree) VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamp, CURRENT_TIMESTAMP))`,
        [projetId, typeEntree, message, details ? JSON.stringify(details) : null, username, dateEntree]
    );
}

async function creerNotification(projetId, destinataire, typeNotification, message) {
    const existing = await pgDb.get(
        `SELECT id FROM projet_notifications WHERE projet_id = $1 AND destinataire_username = $2 AND type_notification = $3 AND message = $4 AND envoye = 0`,
        [projetId, destinataire, typeNotification, message]
    );
    if (existing) return;
    await pgDb.run(
        `INSERT INTO projet_notifications (projet_id, destinataire_username, type_notification, message) VALUES ($1, $2, $3, $4)`,
        [projetId, destinataire, typeNotification, message]
    );
}

async function envoyerNotifications(projetId) {
    const notifs = await pgDb.all(
        `SELECT * FROM projet_notifications WHERE projet_id = $1 AND envoye = 0`,
        [projetId]
    );
    if (!sendMailFn) return;
    for (const n of notifs) {
        try {
            const sujet = `[Portefeuille Projets] ${n.message}`;
            await sendMailFn(n.destinataire_username, sujet, `<p>${n.message}</p>`);
            await pgDb.run(
                `UPDATE projet_notifications SET envoye = 1, date_envoi = CURRENT_TIMESTAMP WHERE id = $1`,
                [n.id]
            );
        } catch (e) {
            await pgDb.run(
                `UPDATE projet_notifications SET erreur = $1 WHERE id = $2`,
                [e.message, n.id]
            );
        }
    }
}

async function getControlesCompletude(projetId, statutCible) {
    const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [projetId]);
    if (!projet) return [];

    const typesGlobaux = await pgDb.all('SELECT * FROM projet_types_documentaires WHERE actif = 1 ORDER BY ordre');
    const projetAttendus = await pgDb.all('SELECT * FROM projet_attendus WHERE projet_id = $1', [projetId]);

    // Fusion : les attendus projet écrasent les globaux
    const typesEffectifs = typesGlobaux.map(t => {
        const pa = projetAttendus.find(a => a.type_code === t.code);
        if (pa) {
            return { ...t, obligatoire: pa.obligatoire, phase_concernee: pa.phase_concernee || t.phase_concernee };
        }
        return t;
    });

    const controles = [];
    for (const type of typesEffectifs) {
        if (type.obligatoire === 0) continue;
        // Ne vérifier que si la phase correspond
        if (statutCible && type.phase_concernee && type.phase_concernee !== statutCible) continue;
        const docs = await pgDb.all(
            `SELECT d.id, d.type_documentaire, COUNT(v.id) as nb_versions,
                    BOOL_OR(v.est_version_courante = 1) as a_version_active
             FROM projet_documents d
             LEFT JOIN projet_versions_document v ON v.document_id = d.id
             WHERE d.projet_id = $1 AND d.type_documentaire = $2
             GROUP BY d.id, d.type_documentaire`,
            [projetId, type.code]
        );
        const present = docs.some(d => d.nb_versions > 0 && d.a_version_active);
        controles.push({
            type: type.code,
            label: type.label,
            obligatoire: true,
            present,
            statut: present ? 'ok' : 'manquant'
        });
    }
    return controles;
}

function getStatutLabel(statut) {
    const labels = {
        'idee': 'Idée',
        'demande_initiale': 'Demande initiale',
        'etude_dsi': 'Étude DSI',
        'arbitrage': 'Arbitrage',
        'planification': 'Planification',
        'en_cours': 'En cours',
        'en_recette': 'En recette',
        'en_cloture': 'En clôture',
        'cloture': 'Clôturé',
        'refuse': 'Refusé',
        'suspendu': 'Suspendu',
        'abandonne': 'Annulé',
        'en_pause': 'En pause'
    };
    return labels[statut] || statut;
}

// ============================================
// CRUD PROJETS
// ============================================

// Reformate un nom "NOM Prénom" en "Prénom Nom" (les tokens tout en majuscules
// sont considérés comme le nom de famille). Laisse intact si indéterminable.
function formatPrenomNom(name) {
    if (!name) return name;
    const tokens = String(name).trim().split(/\s+/);
    if (tokens.length < 2) return name;
    const isUpper = (t) => t.replace(/[-']/g, '').length >= 2 && t === t.toLocaleUpperCase('fr') && /[A-ZÀ-Þ]/.test(t);
    const nom = tokens.filter(isUpper);
    const prenom = tokens.filter(t => !isUpper(t));
    if (nom.length && prenom.length) return [...prenom, ...nom].join(' ');
    return name;
}

// Résout chef_projet_display_name depuis l'annuaire (hub.users) par login et
// normalise tous les chefs de projet en "Prénom Nom".
async function resolveChefDisplayNames(projets) {
    try {
        const usernames = [...new Set(projets.map(p => p.chef_projet_username).filter(Boolean).map(u => String(u).toLowerCase()))];
        const nameMap = {};
        if (usernames.length) {
            const { rows } = await pool.query('SELECT LOWER(username) AS u, displayname FROM hub.users WHERE LOWER(username) = ANY($1)', [usernames]);
            for (const r of rows) if (r.displayname) nameMap[r.u] = r.displayname;
        }
        for (const p of projets) {
            const u = p.chef_projet_username ? String(p.chef_projet_username).toLowerCase() : null;
            const resolved = (u && nameMap[u]) || p.chef_projet_display_name || p.chef_projet_username || null;
            if (resolved) p.chef_projet_display_name = formatPrenomNom(resolved);
        }
    } catch (e) {
        console.error('[Projets] resolveChefDisplayNames:', e.message);
    }
    return projets;
}

// ---- Phases et avancement ----
// Phases du fil d'Ariane, dans l'ordre. Les autres statuts (pause, suspendu, refusé, abandonné) sont « hors phase ».
const PHASES = ['idee', 'demande_initiale', 'etude_dsi', 'arbitrage', 'planification', 'en_cours', 'en_recette', 'en_cloture', 'cloture'];
const HORS_PHASE = ['en_pause', 'suspendu', 'refuse', 'abandonne'];

// Phases activées pour un projet (« Clôturé » l'est toujours)
const phasesActives = (etapesDesactivees) => PHASES.filter(p => p === 'cloture' || !etapesDesactivees?.has(p));

// Phase où se trouve le projet ; hors phase, celle qu'il a quittée
const phaseDe = (p) => PHASES.includes(p.statut) ? p.statut : (PHASES.includes(p.statut_precedent) ? p.statut_precedent : null);

// Phases voisines de celle du projet parmi les phases activées
function voisines(phase, actives) {
    const rang = PHASES.indexOf(phase);
    return {
        precedente: [...actives].reverse().find(p => PHASES.indexOf(p) < rang) || null,
        suivante: actives.find(p => PHASES.indexOf(p) > rang) || null,
    };
}

// Avancement = position de la phase dans le fil d'Ariane (première = 0 %, « Clôturé » = 100 %)
function avancementDePhase(phase, actives) {
    if (phase === 'cloture') return 100;
    const rang = PHASES.indexOf(phase);
    return Math.round(actives.filter(p => PHASES.indexOf(p) < rang).length * 100 / (actives.length - 1 || 1));
}

async function etapesDesactiveesParProjet() {
    const lignes = await pgDb.all('SELECT projet_id, etape FROM projet_etapes WHERE actif = 0');
    const parProjet = new Map();
    for (const l of lignes) {
        if (!parProjet.has(l.projet_id)) parProjet.set(l.projet_id, new Set());
        parProjet.get(l.projet_id).add(l.etape);
    }
    return parProjet;
}

// Calcule à la lecture, pour chaque projet :
//  - avancement : d'après la phase (saisi à la main pour un mini-projet, qui n'a pas de fil d'Ariane), même s'il a
//    des sous-projets ; seul un regroupement prend la moyenne des siens (récursivement, visibles ou non) ;
//  - pret_cloture : le projet et ses sous-projets sont arrivés à la dernière étape avant « Clôturé ».
async function appliquerAvancementSousProjets(projets) {
    const tous = await pgDb.all('SELECT id, projet_parent_id, avancement, statut, statut_precedent, is_mini_projet, est_regroupement, date_archivage FROM projets');
    const desactivees = await etapesDesactiveesParProjet();
    const enfants = new Map();
    const parId = new Map(tous.map(p => [p.id, p]));
    for (const p of tous) {
        if (!p.projet_parent_id) continue;
        if (!enfants.has(p.projet_parent_id)) enfants.set(p.projet_parent_id, []);
        enfants.get(p.projet_parent_id).push(p.id);
    }
    const propre = (p) => {
        const phase = p && !p.is_mini_projet ? phaseDe(p) : null;
        return phase ? avancementDePhase(phase, phasesActives(desactivees.get(p.id))) : Number(p?.avancement) || 0;
    };
    const calculer = (id, vus) => {
        const fils = (enfants.get(id) || []).filter(f => !vus.has(f));
        const p = parId.get(id);
        if (!p?.est_regroupement) return propre(p);
        if (fils.length === 0) return 0; // pas de vie propre : seuls ses projets comptent
        const suivants = new Set([...vus, id]);
        return fils.reduce((somme, f) => somme + calculer(f, suivants), 0) / fils.length;
    };
    const auBout = (p) => {
        if (p.est_regroupement) return true;
        if (p.is_mini_projet) return (Number(p.avancement) || 0) >= 100;
        if (!PHASES.includes(p.statut)) return false;
        return p.statut === 'cloture' || voisines(p.statut, phasesActives(desactivees.get(p.id))).suivante === 'cloture';
    };
    const pret = (id, vus) => {
        const p = parId.get(id);
        if (!p || !auBout(p)) return false;
        const suivants = new Set([...vus, id]);
        // Un sous-projet archivé, refusé ou abandonné ne retient pas la clôture
        const fils = (enfants.get(id) || []).filter(f => !suivants.has(f));
        // Un regroupement se clôture quand chacun de ses projets l'a été
        if (p.est_regroupement && !fils.length) return false;
        return fils.every(f => {
            const s = parId.get(f);
            return s.date_archivage || ['refuse', 'abandonne'].includes(s.statut) || (!p.est_regroupement && pret(f, suivants));
        });
    };
    for (const p of projets) {
        const nb = (enfants.get(p.id) || []).length;
        p.nb_sous_projets = nb;
        if (parId.has(p.id)) {
            p.avancement = Math.round(calculer(p.id, new Set()));
            p.pret_cloture = pret(p.id, new Set());
        }
    }
    return projets;
}

// Le chef de projet voit aussi les autres sous-projets d'un projet parent (regroupement ou non) où il en a au moins un ;
// ils sont marqués « vue_discrete » pour être affichés en retrait.
async function ajouterProjetsDuMemeRegroupement(projets, username, archives) {
    const moi = String(username).toLowerCase();
    const tous = await pgDb.all('SELECT id, projet_parent_id, est_regroupement, date_archivage, chef_projet_username, responsable_dsi_username FROM projets');
    const roles = await pgDb.all(`SELECT projet_id FROM projet_roles WHERE LOWER(username) = $1 AND role = 'chef_projet'`, [moi]);
    const miensParRole = new Set(roles.map(r => r.projet_id));
    const parId = new Map(tous.map(p => [p.id, p]));
    const regroupements = new Set(tous
        .filter(p => miensParRole.has(p.id) || [p.chef_projet_username, p.responsable_dsi_username].some(u => String(u || '').toLowerCase() === moi))
        .map(p => p.projet_parent_id)
        .filter(id => parId.has(id)));
    const visibles = new Set(projets.map(p => p.id));
    const ids = tous
        .filter(p => regroupements.has(p.projet_parent_id) && !visibles.has(p.id) && (archives === null || !!p.date_archivage === archives))
        .map(p => p.id);
    if (!ids.length) return projets;
    const autres = await lireProjetsParIds(ids, username);
    projets.push(...autres.map(p => ({ ...p, vue_discrete: true })));
    return projets;
}

// Lignes de liste pour des projets ajoutés hors du filtre de visibilité
async function lireProjetsParIds(ids, username) {
    return await pgDb.all(`
        SELECT p.*,
               (SELECT COUNT(*) FROM projet_roles pr WHERE pr.projet_id = p.id) as nb_roles,
               (SELECT COUNT(*) FROM projet_documents pd WHERE pd.projet_id = p.id) as nb_documents,
               (SELECT COUNT(*) FROM projet_reunions pr2 WHERE pr2.projet_id = p.id) as nb_reunions,
               0 as nb_taches_en_retard, 0 as nb_jalons_en_retard,
               (SELECT STRING_AGG(ma.name, ', ') FROM projet_applications pa JOIN magapp.apps ma ON ma.id = pa.app_id WHERE pa.projet_id = p.id) as app_names,
               EXISTS (SELECT 1 FROM projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = LOWER($2)) as user_est_intervenant
        FROM projets p
        WHERE p.id = ANY($1)
    `, [ids, username]);
}

// Qui voit un projet voit aussi les projets auxquels il est rattaché, même sans y avoir de rôle
async function ajouterRegroupementsParents(projets, username, archives) {
    const tous = await pgDb.all('SELECT id, projet_parent_id, est_regroupement, date_archivage FROM projets');
    const parId = new Map(tous.map(p => [p.id, p]));
    const visibles = new Set(projets.map(p => p.id));
    const aAjouter = new Set();
    for (const projet of projets) {
        const vus = new Set();
        for (let id = projet.projet_parent_id; id && !vus.has(id); id = parId.get(id)?.projet_parent_id) {
            vus.add(id);
            const parent = parId.get(id);
            // archives : true ou false limite aux parents archivés ou non ; null les prend tous
            if (parent && !visibles.has(id) && (archives === null || !!parent.date_archivage === archives)) aAjouter.add(id);
        }
    }
    if (!aAjouter.size) return projets;
    // « vue_rattachement » : présent seulement parce qu'un de ses sous-projets est visible
    projets.push(...(await lireProjetsParIds([...aAjouter], username)).map(p => ({ ...p, vue_rattachement: true })));
    return projets;
}

const getAll = async (req, res) => {
    try {
        const { statut, service_pilote, niveau, priorite, chef_projet, q, tri, pmo_view } = req.query;
        const username = req.user.username;
        const isAdmin = isSuperAdmin(req.user);
        const isPMO = await estPMO(username);

        let conditions = [];
        let params = [];
        let paramIdx = 1;

        if (isAdmin) {
            // admin voit tout
        } else if (isPMO && pmo_view === 'agents') {
            const agentUsernames = await getPmoAgentUsernames(username);
            if (agentUsernames.length === 0) {
                conditions.push('1=0');
            } else {
                conditions.push(`(
                    LOWER(p.created_by_username) = ANY($${paramIdx})
                    OR EXISTS (SELECT 1 FROM projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = ANY($${paramIdx}))
                    OR EXISTS (SELECT 1 FROM projet_visibilite pv WHERE pv.projet_id = p.id AND LOWER(pv.username) = ANY($${paramIdx}))
                    OR LOWER(p.commanditaire_username) = ANY($${paramIdx})
                    OR LOWER(p.chef_projet_username) = ANY($${paramIdx})
                    OR LOWER(p.responsable_dsi_username) = ANY($${paramIdx})
                    OR LOWER(p.representant_metier_username) = ANY($${paramIdx})
                    OR LOWER(p.dpo_username) = ANY($${paramIdx})
                )`);
                params.push(agentUsernames);
                paramIdx++;
            }
        } else if (isPMO && !pmo_view) {
            // Vue par défaut PMO : union du périmètre org + agents directs
            let pmoServiceCodes = await getPmoServiceCodes(username);
            if (pmoServiceCodes.length === 0 && req.user.service_code) {
                pmoServiceCodes = [req.user.service_code.toLowerCase()];
            }
            const agentUsernames = await getPmoAgentUsernames(username);

            if (pmoServiceCodes.length > 0 && agentUsernames.length > 0) {
                conditions.push(`(
                    LOWER(p.service_pilote) = ANY($${paramIdx})
                    OR LOWER(p.chef_projet_username) = ANY($${paramIdx + 1})
                )`);
                params.push(pmoServiceCodes, agentUsernames);
                paramIdx += 2;
            } else if (pmoServiceCodes.length > 0) {
                conditions.push(`LOWER(p.service_pilote) = ANY($${paramIdx++})`);
                params.push(pmoServiceCodes);
            } else if (agentUsernames.length > 0) {
                conditions.push(`LOWER(p.chef_projet_username) = ANY($${paramIdx++})`);
                params.push(agentUsernames);
            } else {
                conditions.push('1=0');
            }
        } else {
            // Utilisateur standard ou PMO en vue "mine"
            conditions.push(`(
                LOWER(p.created_by_username) = LOWER($${paramIdx++})
                OR EXISTS (SELECT 1 FROM projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = LOWER($${paramIdx-1}))
                OR EXISTS (SELECT 1 FROM projet_visibilite pv WHERE pv.projet_id = p.id AND LOWER(pv.username) = LOWER($${paramIdx-1}))
                OR LOWER(p.commanditaire_username) = LOWER($${paramIdx-1})
                OR LOWER(p.chef_projet_username) = LOWER($${paramIdx-1})
                OR LOWER(p.responsable_dsi_username) = LOWER($${paramIdx-1})
                OR LOWER(p.representant_metier_username) = LOWER($${paramIdx-1})
                OR LOWER(p.dpo_username) = LOWER($${paramIdx-1})
            )`);
            params.push(username);
        }

        // Les projets archivés ne figurent que dans la vue « Archives »
        conditions.push(req.query.archives === '1' ? 'p.date_archivage IS NOT NULL' : 'p.date_archivage IS NULL');
        if (req.query.vibecoding === '1') conditions.push('p.est_vibecoding = TRUE');
        if (statut) { conditions.push(`p.statut = $${paramIdx++}`); params.push(statut); }
        if (service_pilote) { conditions.push(`p.service_pilote = $${paramIdx++}`); params.push(service_pilote); }
        if (niveau) { conditions.push(`p.niveau_projet = $${paramIdx++}`); params.push(niveau); }
        if (priorite) { conditions.push(`p.priorite = $${paramIdx++}`); params.push(parseInt(priorite)); }
        if (chef_projet) { conditions.push(`LOWER(p.chef_projet_username) = LOWER($${paramIdx++})`); params.push(chef_projet); }
        if (q) { conditions.push(`(p.titre ILIKE $${paramIdx} OR p.code ILIKE $${paramIdx} OR p.description ILIKE $${paramIdx})`); params.push(`%${q}%`); paramIdx++; }

        const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';
        const orderBy = tri === 'score' ? 'p.score_total DESC' : tri === 'priorite' ? 'p.priorite DESC' : tri === 'statut' ? 'p.statut' : 'p.date_modification DESC';

        const userCheckParam = params.length + 1;

        const projets = await pgDb.all(`
            SELECT p.*,
                   (SELECT COUNT(*) FROM projet_roles pr WHERE pr.projet_id = p.id) as nb_roles,
                   (SELECT COUNT(*) FROM projet_documents pd WHERE pd.projet_id = p.id) as nb_documents,
                   (SELECT COUNT(*) FROM projet_reunions pr2 WHERE pr2.projet_id = p.id) as nb_reunions,
                   (SELECT COUNT(*) FROM projet_taches pt WHERE pt.projet_id = p.id AND pt.statut != 'terminee' AND pt.date_fin IS NOT NULL AND pt.date_fin <= (NOW() AT TIME ZONE 'Europe/Paris')::date) as nb_taches_en_retard,
                   (SELECT COUNT(*) FROM projet_jalons pj WHERE pj.projet_id = p.id AND pj.atteint = 0 AND pj.date_jalon <= (NOW() AT TIME ZONE 'Europe/Paris')::date) as nb_jalons_en_retard,
                   EXISTS (SELECT 1 FROM projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = LOWER($${userCheckParam})) as user_est_intervenant,
                   (SELECT STRING_AGG(ma.name, ', ') FROM projet_applications pa JOIN magapp.apps ma ON ma.id = pa.app_id WHERE pa.projet_id = p.id) as app_names,
                   (SELECT DISTINCT "SERVICE_L" FROM oracle.rh_siim_organigramme WHERE LOWER("SERVICE") = LOWER(p.service_pilote) LIMIT 1) as service_pilote_label
            FROM projets p
            ${where}
            ORDER BY ${orderBy}
        `, [...params, username]);

        await ajouterRegroupementsParents(projets, username, req.query.archives === '1');
        if (![statut, service_pilote, niveau, priorite, chef_projet, q, req.query.vibecoding].some(Boolean)) {
            await ajouterProjetsDuMemeRegroupement(projets, username, req.query.archives === '1');
            await ajouterRegroupementsParents(projets, username, req.query.archives === '1');
        }
        await resolveChefDisplayNames(projets);
        await appliquerAvancementSousProjets(projets);
        await gouvernance.enrichir(pgDb, projets);
        res.json(projets);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getMesProjets = async (req, res) => {
    try {
        const username = req.user.username;
        const isPMO = await estPMO(username);

        let query, params;
        if (isPMO) {
            query = `
                SELECT p.*,
                       (SELECT COUNT(*) FROM projet_roles pr WHERE pr.projet_id = p.id) as nb_roles,
                       (SELECT COUNT(*) FROM projet_documents pd WHERE pd.projet_id = p.id) as nb_documents,
                       (SELECT COUNT(*) FROM projet_reunions pr2 WHERE pr2.projet_id = p.id) as nb_reunions,
                       (SELECT COUNT(*) FROM projet_taches pt WHERE pt.projet_id = p.id AND pt.statut != 'terminee' AND pt.date_fin IS NOT NULL AND pt.date_fin <= (NOW() AT TIME ZONE 'Europe/Paris')::date) as nb_taches_en_retard,
                       (SELECT COUNT(*) FROM projet_jalons pj WHERE pj.projet_id = p.id AND pj.atteint = 0 AND pj.date_jalon <= (NOW() AT TIME ZONE 'Europe/Paris')::date) as nb_jalons_en_retard,
                       EXISTS (SELECT 1 FROM projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = LOWER($1)) as user_est_intervenant,
                       (SELECT STRING_AGG(ma.name, ', ') FROM projet_applications pa JOIN magapp.apps ma ON ma.id = pa.app_id WHERE pa.projet_id = p.id) as app_names
                FROM projets p
                ORDER BY p.date_modification DESC
            `;
            params = [username];
        } else {
            query = `
                SELECT p.*,
                       (SELECT COUNT(*) FROM projet_roles pr WHERE pr.projet_id = p.id) as nb_roles,
                       (SELECT COUNT(*) FROM projet_documents pd WHERE pd.projet_id = p.id) as nb_documents,
                       (SELECT COUNT(*) FROM projet_reunions pr2 WHERE pr2.projet_id = p.id) as nb_reunions,
                       (SELECT COUNT(*) FROM projet_taches pt WHERE pt.projet_id = p.id AND pt.statut != 'terminee' AND pt.date_fin IS NOT NULL AND pt.date_fin <= (NOW() AT TIME ZONE 'Europe/Paris')::date) as nb_taches_en_retard,
                       (SELECT COUNT(*) FROM projet_jalons pj WHERE pj.projet_id = p.id AND pj.atteint = 0 AND pj.date_jalon <= (NOW() AT TIME ZONE 'Europe/Paris')::date) as nb_jalons_en_retard,
                       EXISTS (SELECT 1 FROM projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = LOWER($1)) as user_est_intervenant,
                       (SELECT STRING_AGG(ma.name, ', ') FROM projet_applications pa JOIN magapp.apps ma ON ma.id = pa.app_id WHERE pa.projet_id = p.id) as app_names
                FROM projets p
                WHERE LOWER(p.created_by_username) = LOWER($1)
                   OR EXISTS (SELECT 1 FROM projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = LOWER($1))
                   OR EXISTS (SELECT 1 FROM projet_visibilite pv WHERE pv.projet_id = p.id AND LOWER(pv.username) = LOWER($1))
                   OR LOWER(p.commanditaire_username) = LOWER($1)
                   OR LOWER(p.chef_projet_username) = LOWER($1)
                   OR LOWER(p.responsable_dsi_username) = LOWER($1)
                   OR LOWER(p.representant_metier_username) = LOWER($1)
                   OR LOWER(p.dpo_username) = LOWER($1)
                ORDER BY p.date_modification DESC
            `;
            params = [username];
        }
        const projets = await pgDb.all(query, params);
        await ajouterRegroupementsParents(projets, username, null);
        await ajouterProjetsDuMemeRegroupement(projets, username, null);
        await resolveChefDisplayNames(projets);
        await appliquerAvancementSousProjets(projets);
        await gouvernance.enrichir(pgDb, projets);
        res.json(projets);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getById = async (req, res) => {
    try {
        const { id } = req.params;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });

        const services = await pgDb.all('SELECT * FROM projet_services WHERE projet_id = $1', [id]);
        const roles = await pgDb.all('SELECT * FROM projet_roles WHERE projet_id = $1 ORDER BY role, username', [id]);
        const visibilite = await pgDb.all('SELECT * FROM projet_visibilite WHERE projet_id = $1', [id]);

        const documents = await pgDb.all(`
            SELECT d.*,
                   (SELECT v.version FROM projet_versions_document v WHERE v.document_id = d.id AND v.est_version_courante = 1) as version_courante,
                   (SELECT v.id FROM projet_versions_document v WHERE v.document_id = d.id AND v.est_version_courante = 1) as version_courante_id,
                   (SELECT v.fichier_original FROM projet_versions_document v WHERE v.document_id = d.id AND v.est_version_courante = 1) as fichier_nom_original,
                   (SELECT COUNT(*) FROM projet_versions_document v WHERE v.document_id = d.id) as nb_versions
            FROM projet_documents d
            WHERE d.projet_id = $1
            ORDER BY d.date_creation DESC
        `, [id]);

        // Parent project info
        let projetParent = null;
        if (projet.projet_parent_id) {
            projetParent = await pgDb.get('SELECT id, code, titre FROM projets WHERE id = $1', [projet.projet_parent_id]);
        }
        // Applications
        const applications = await pgDb.all(
            `SELECT pa.*, ma.name as app_name, ma.url as app_url, ma.icon as app_icon
             FROM projet_applications pa
             LEFT JOIN magapp.apps ma ON ma.id = pa.app_id
             WHERE pa.projet_id = $1 ORDER BY ma.name`,
            [id]
        );

        await appliquerAvancementSousProjets([projet]);
        await gouvernance.enrichir(pgDb, [projet]);

        // Plan de l'application : une clé d'API rattachée ou une copie reçue → l'onglet « Plan de l'application » s'affiche
        let aPlanApplicatif = false;
        try {
            const r = await pool.query(
                `SELECT EXISTS (SELECT 1 FROM projets.projet_cles_applications WHERE projet_id = $1)
                     OR EXISTS (SELECT 1 FROM projets.projet_plans_applicatifs WHERE projet_id = $1) AS a`, [id]);
            aPlanApplicatif = !!r.rows[0]?.a;
        } catch { /* tables pas encore créées */ }

        res.json({ ...projet, services, roles, visibilite, documents, projet_parent: projetParent, applications, a_plan_applicatif: aPlanApplicatif });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const create = async (req, res) => {
    try {
        const {
            titre, description, niveau_projet, service_pilote, services_associes,
            commanditaire_username, chef_projet_username, responsable_dsi_username,
            representant_metier_username, dpo_username,
            date_debut_prevue, date_fin_prevue, priorite, meteo,
            equipe, parties_prenantes, pour_info,
            projet_parent_id, app_ids, is_mini_projet, est_regroupement, est_vibecoding
        } = req.body;
        const username = req.user.username;

        if (!titre || !service_pilote) {
            return res.status(400).json({ error: 'Titre et service pilote sont obligatoires' });
        }

        const code = await genererCodeProjet();

        const result = await pgDb.run(`
            INSERT INTO projets (code, titre, description, niveau_projet, service_pilote,
                commanditaire_username, chef_projet_username, responsable_dsi_username,
                representant_metier_username, dpo_username,
                date_debut_prevue, date_fin_prevue, priorite, meteo,
                created_by_username, modified_by_username, projet_parent_id, is_mini_projet)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15, $16, $17)
        `, [code, titre, description || '', niveau_projet || 'standard', service_pilote,
            commanditaire_username || null, chef_projet_username || null, responsable_dsi_username || null,
            representant_metier_username || null, dpo_username || null,
            date_debut_prevue || null, date_fin_prevue || null, priorite || 0,
            meteo || 'neutre',
            username,
            projet_parent_id || null,
            is_mini_projet && !est_regroupement ? true : false]);

        const projetId = result.lastID;
        await enregistrerGouvernance(projetId, req.body);
        if (est_vibecoding) await pgDb.run('UPDATE projets SET est_vibecoding = TRUE WHERE id = $1', [projetId]);
        if (est_regroupement) await pgDb.run('UPDATE projets SET est_regroupement = TRUE WHERE id = $1', [projetId]);

        if (Array.isArray(app_ids)) {
            for (const appId of app_ids) {
                await pgDb.run('INSERT INTO projet_applications (projet_id, app_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [projetId, appId]);
            }
        }

        if (Array.isArray(services_associes)) {
            for (const svc of services_associes) {
                await pgDb.run('INSERT INTO projet_services (projet_id, service_code) VALUES ($1, $2)', [projetId, svc]);
            }
        }

        const addRole = async (projetId, usernameRole, role) => {
            if (!usernameRole) return;
            await pgDb.run(
                'INSERT INTO projet_roles (projet_id, username, role) VALUES ($1, $2, $3) ON CONFLICT (projet_id, username, role) DO NOTHING',
                [projetId, usernameRole, role]
            );
        };

        if (Array.isArray(equipe)) {
            for (const membre of equipe) await addRole(projetId, membre, 'equipe_projet');
        }
        if (Array.isArray(parties_prenantes)) {
            for (const pp of parties_prenantes) await addRole(projetId, pp, 'partie_prenante');
        }
        if (Array.isArray(pour_info)) {
            for (const pi of pour_info) await addRole(projetId, pi, 'pour_info');
        }

        // Auto-créer comité "Équipe Projets" avec les membres de l'équipe
        if (Array.isArray(equipe) && equipe.length > 0) {
            const comiteResult = await pgDb.run(
                `INSERT INTO projet_comites (projet_id, nom, role) VALUES ($1, $2, $3)`,
                [projetId, 'Équipe Projets', 'comite_pilotage']
            );
            const comiteId = comiteResult.lastID;
            for (const membreUsername of equipe) {
                if (!membreUsername) continue;
                // Try to get display info from AD/users
                let nom = membreUsername, prenom = '', email = '';
                try {
                    const db = getSqlite();
                    if (db) {
                        const u = await db.get('SELECT username, email FROM users WHERE LOWER(username) = LOWER(?)', [membreUsername]);
                        if (u) { email = u.email || ''; }
                    }
                } catch {}
                await pgDb.run(
                    `INSERT INTO projet_comites_membres (comite_id, nom, ad_username, email) VALUES ($1, $2, $3, $4)`,
                    [comiteId, nom, membreUsername, email || null]
                );
            }
        }

        await ajouterJournal(projetId, 'creation', `Projet ${code} créé`, { titre, service_pilote }, username);

        res.status(201).json({ id: projetId, code, message: 'Projet créé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Coût, cas de saisine de la DG et décision d'arbitrage (méthode projets).
// Seules les clés présentes dans le corps sont modifiées ; une valeur vide efface.
async function enregistrerGouvernance(id, body) {
    const sets = [], vals = [];
    const montant = (v) => {
        if (v === null || v === undefined || String(v).trim() === '') return null;
        const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
        return isNaN(n) ? null : n;
    };
    const texte = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
    const champs = {
        budget_investissement: montant, cout_annuel: montant,
        saisine_dg_motifs: (v) => texte((Array.isArray(v) ? v : String(v || '').split(',')).filter(m => gouvernance.MOTIFS_DG[String(m).trim()]).join(',')),
        decision_arbitrage: (v) => (gouvernance.DECISIONS[v] ? v : null),
        date_arbitrage: texte, commentaire_arbitrage: texte,
    };
    for (const [cle, conv] of Object.entries(champs)) {
        if (!Object.prototype.hasOwnProperty.call(body, cle)) continue;
        vals.push(conv(body[cle]));
        sets.push(`${cle} = $${vals.length}`);
    }
    if (!sets.length) return;
    vals.push(id);
    await pgDb.run(`UPDATE projets SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
}

const update = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            titre, description, niveau_projet, statut, service_pilote,
            commanditaire_username, chef_projet_username, responsable_dsi_username,
            representant_metier_username, dpo_username,
            date_debut_prevue, date_fin_prevue, date_debut_reelle, date_fin_reelle,
            priorite, risque_global, satisfaction_metier, meteo,
            benefices_attendus, benefices_realises, notes_internes,
            commanditaire_display_name, chef_projet_display_name, chef_projet_metier_display_name,
            dpd_requis, rssi_requis, projet_parent_id,
            services_associes
        } = req.body;
        const username = req.user.username;

        const existant = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!existant) return res.status(404).json({ error: 'Projet non trouvé' });
        if (statut !== undefined && statut !== null && statut !== existant.statut) {
            return res.status(400).json({ error: 'Le statut se change par les actions de phase du projet.' });
        }
        // Avancement calculé d'après la phase : saisie prise en compte pour un mini-projet seulement
        const avancement = existant.is_mini_projet ? req.body.avancement : null;

        // Rattachement : la clé absente conserve le parent, null le retire.
        const changeParent = Object.prototype.hasOwnProperty.call(req.body, 'projet_parent_id');
        const nouveauParent = changeParent && projet_parent_id ? Number(projet_parent_id) : null;
        if (nouveauParent) {
            if ((await idsAvecSousProjets(id)).includes(nouveauParent)) {
                return res.status(400).json({ error: 'Un projet ne peut pas être rattaché à lui-même ni à l’un de ses sous-projets.' });
            }
            const parent = await pgDb.get('SELECT id FROM projets WHERE id = $1', [nouveauParent]);
            if (!parent) return res.status(400).json({ error: 'Projet parent introuvable.' });
        }

        await pgDb.run(`
            UPDATE projets SET
                titre = COALESCE($1, titre),
                description = COALESCE($2, description),
                niveau_projet = COALESCE($3, niveau_projet),
                statut = COALESCE($4, statut),
                service_pilote = COALESCE($5, service_pilote),
                commanditaire_username = COALESCE($6, commanditaire_username),
                chef_projet_username = COALESCE($7, chef_projet_username),
                responsable_dsi_username = COALESCE($8, responsable_dsi_username),
                representant_metier_username = COALESCE($9, representant_metier_username),
                dpo_username = COALESCE($10, dpo_username),
                date_debut_prevue = COALESCE($11, date_debut_prevue),
                date_fin_prevue = COALESCE($12, date_fin_prevue),
                date_debut_reelle = COALESCE($13, date_debut_reelle),
                date_fin_reelle = COALESCE($14, date_fin_reelle),
                priorite = COALESCE($15, priorite),
                risque_global = COALESCE($16, risque_global),
                avancement = COALESCE($17, avancement),
                satisfaction_metier = COALESCE($18, satisfaction_metier),
                benefices_attendus = COALESCE($19, benefices_attendus),
                benefices_realises = COALESCE($20, benefices_realises),
                notes_internes = COALESCE($21, notes_internes),
                meteo = COALESCE($22, meteo),
                commanditaire_display_name = COALESCE($23, commanditaire_display_name),
                chef_projet_display_name = COALESCE($24, chef_projet_display_name),
                chef_projet_metier_display_name = COALESCE($25, chef_projet_metier_display_name),
                dpd_requis = COALESCE($26, dpd_requis),
                rssi_requis = COALESCE($27, rssi_requis),
                modified_by_username = $28,
                date_modification = CURRENT_TIMESTAMP
            WHERE id = $29
        `, [titre, description, niveau_projet, statut, service_pilote,
            commanditaire_username, chef_projet_username, responsable_dsi_username,
            representant_metier_username, dpo_username,
            date_debut_prevue, date_fin_prevue, date_debut_reelle, date_fin_reelle,
            priorite, risque_global, avancement, satisfaction_metier,
            benefices_attendus, benefices_realises, notes_internes,
            meteo,
            commanditaire_display_name || null, chef_projet_display_name || null, chef_projet_metier_display_name || null,
            dpd_requis !== undefined ? (dpd_requis ? 1 : 0) : null,
            rssi_requis !== undefined ? (rssi_requis ? 1 : 0) : null,
            username, id]);

        await enregistrerGouvernance(id, req.body);

        if (req.body.chef_projet_metier_username) {
            await pgDb.run('UPDATE projets SET chef_projet_metier_username = $1 WHERE id = $2', [req.body.chef_projet_metier_username, id]);
        }

        if (changeParent) {
            await pgDb.run('UPDATE projets SET projet_parent_id = $1 WHERE id = $2', [nouveauParent, id]);
        }

        if (Array.isArray(services_associes)) {
            await pgDb.run('DELETE FROM projet_services WHERE projet_id = $1', [id]);
            for (const svc of services_associes) {
                await pgDb.run('INSERT INTO projet_services (projet_id, service_code) VALUES ($1, $2)', [id, svc]);
            }
        }

        await ajouterJournal(id, 'modification', `Projet ${existant.code} modifié`, null, username);

        res.json({ message: 'Projet mis à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const remove = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        const { pool } = require('../../shared/database');
        const isAdmin = req.user?.role === 'superadmin' || req.user?.role === 'admin';
        const isPMO = await estPMO(username);
        if (!isAdmin && !isPMO) return res.status(403).json({ error: 'Accès refusé' });

        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });

        // Supprimer aussi les sous-projets
        const enfants = await pgDb.all('SELECT id FROM projets WHERE projet_parent_id = $1', [id]);
        for (const e of enfants) {
            await pgDb.run('DELETE FROM projet_notifications WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_journal WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_reunions WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_indicateurs WHERE projet_id = $1', [e.id]);
            const docs = await pgDb.all('SELECT id FROM projet_documents WHERE projet_id = $1', [e.id]);
            for (const doc of docs) await pgDb.run('DELETE FROM projet_versions_document WHERE document_id = $1', [doc.id]);
            await pgDb.run('DELETE FROM projet_documents WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_scores WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_transitions WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_visibilite WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_roles WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_services WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_etapes WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_applications WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_taches WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_jalons WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_groupes_taches WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_attendus WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_comites WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_dependances WHERE projet_id = $1', [e.id]);
            await pgDb.run('DELETE FROM projet_favoris WHERE projet_id = $1', [e.id]);
            // Supprimer les tâches personnelles liées au sous-projet
            await pool.query('DELETE FROM hub.user_tasks WHERE context_source IN ($1, $2) AND context_id = $3',
                ['projet', 'projet_standalone', e.id]);
            await pgDb.run('DELETE FROM projets WHERE id = $1', [e.id]);
        }

        await pgDb.run('DELETE FROM projet_notifications WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_journal WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_reunions WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_indicateurs WHERE projet_id = $1', [id]);
        const docs = await pgDb.all('SELECT id FROM projet_documents WHERE projet_id = $1', [id]);
        for (const doc of docs) await pgDb.run('DELETE FROM projet_versions_document WHERE document_id = $1', [doc.id]);
        await pgDb.run('DELETE FROM projet_documents WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_scores WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_transitions WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_visibilite WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_roles WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_services WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_etapes WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_applications WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_taches WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_jalons WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_groupes_taches WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_attendus WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_comites WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_dependances WHERE projet_id = $1', [id]);
        await pgDb.run('DELETE FROM projet_favoris WHERE projet_id = $1', [id]);
        // Supprimer les tâches personnelles liées au projet
        await pool.query('DELETE FROM hub.user_tasks WHERE context_source IN ($1, $2) AND context_id = $3',
            ['projet', 'projet_standalone', id]);
        await pgDb.run('DELETE FROM projets WHERE id = $1', [id]);

        res.json({ message: `Projet ${projet.code} et ses sous-projets supprimés` });
    } catch (error) {
        console.error('[DELETE PROJET]', error.message);
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// WORKFLOW / TRANSITIONS
// ============================================

// Ce que l'utilisateur peut faire sur les phases d'un projet :
//  PMO ou administrateur : n'importe quelle phase ; chef de projet : phase suivante ou précédente.
async function droitsWorkflow(user, projet) {
    const moi = String(user.username).toLowerCase();
    const estPmo = isSuperAdmin(user) || user.role === 'admin' || !!(await estPMO(user.username));
    const estCp = [projet.chef_projet_username, projet.responsable_dsi_username].some(u => String(u || '').toLowerCase() === moi)
        || !!(await pgDb.get(`SELECT 1 AS x FROM projet_roles WHERE projet_id = $1 AND LOWER(username) = $2 AND role = 'chef_projet'`, [projet.id, moi]));

    const lignes = await pgDb.all('SELECT etape FROM projet_etapes WHERE projet_id = $1 AND actif = 0', [projet.id]);
    const phases = phasesActives(new Set(lignes.map(l => l.etape)));
    const enPhase = PHASES.includes(projet.statut);
    const phase = phaseDe(projet) || phases[0];
    const { precedente, suivante } = enPhase ? voisines(phase, phases) : { precedente: null, suivante: null };
    const reprise = enPhase ? null : phase;

    let autorises = [];
    if (!projet.date_archivage && !projet.est_regroupement) {
        const horsPhase = HORS_PHASE.filter(s => s !== 'abandonne'); // l'annulation a sa propre action
        if (estPmo) autorises = [...phases, ...horsPhase];
        else if (estCp) autorises = [precedente, suivante, reprise, 'en_pause', 'refuse'];
        autorises = [...new Set(autorises)].filter(s => s && s !== projet.statut);
    }
    return { est_pmo: estPmo, est_cp: estCp, phases, phase, precedente, suivante, reprise, autorises };
}

const getTransitionsPossibles = async (req, res) => {
    try {
        const { id } = req.params;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });

        const { autorises, ...droits } = await droitsWorkflow(req.user, projet);
        const transitions = [];
        for (const statut of autorises) {
            const controles = await getControlesCompletude(id, statut);
            transitions.push({
                statut,
                label: getStatutLabel(statut),
                controles,
                alertes: controles.filter(c => !c.present)
            });
        }
        res.json({ statut_actuel: projet.statut, ...droits, transitions });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Projet et tous ses sous-projets (identifiants)
async function idsAvecSousProjets(id) {
    const tous = await pgDb.all('SELECT id, projet_parent_id FROM projets');
    const ids = [Number(id)];
    for (let i = 0; i < ids.length; i++) {
        for (const p of tous) {
            if (p.projet_parent_id === ids[i] && !ids.includes(p.id)) ids.push(p.id);
        }
    }
    return ids;
}

async function peutArchiver(user, projet) {
    if (isSuperAdmin(user) || user.role === 'admin') return true;
    if ((projet.chef_projet_username || '').toLowerCase() === String(user.username).toLowerCase()) return true;
    return !!(await estPMO(user.username));
}

// ---- Processus de clôture ----
// Points que le chef de projet atteste avant la clôture (dans un premier temps, cochés à la main)
const POINTS_CLOTURE = [
    { cle: 'documentation_ok', libelle: 'Toute la documentation du projet est présente' },
    { cle: 'reunion_ok', libelle: 'La réunion de clôture a eu lieu et son compte rendu est disponible' },
    { cle: 'exploitation_ok', libelle: "Tous les processus d'exploitation sont rédigés et partagés" },
];

function pointsDeClotureManquants(cloture) {
    const manquants = POINTS_CLOTURE.filter(p => !Number(cloture?.[p.cle])).map(p => `à cocher « ${p.libelle} »`);
    if (!String(cloture?.commentaire || '').trim()) manquants.push('commentaire de clôture à renseigner');
    return manquants;
}

async function lireCrCloture(projetId, documentId) {
    if (!documentId) return null;
    return await pgDb.get(
        `SELECT d.id AS document_id, v.id AS version_id, v.version, v.fichier_original AS nom, v.depose_par_username AS depose_par
           FROM projet_documents d JOIN projet_versions_document v ON v.document_id = d.id
          WHERE d.id = $1 AND d.projet_id = $2 AND v.est_version_courante = 1`,
        [documentId, projetId]
    ) || null;
}

// État du processus : saisie en cours, compte rendu déposé et éléments d'aide à la vérification
const getCloture = async (req, res) => {
    try {
        const { id } = req.params;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        await appliquerAvancementSousProjets([projet]);
        const cloture = await pgDb.get('SELECT * FROM projet_cloture WHERE projet_id = $1', [id]);
        const documentsManquants = (await getControlesCompletude(id, null)).filter(c => !c.present).map(c => c.label);
        const reunions = await pgDb.all(
            `SELECT r.id, r.titre, r.date_reunion, pr.type_gouvernance FROM projet_reunions pr
               JOIN hub_rencontres.rencontres_reunions r ON r.id = pr.reunion_id WHERE pr.projet_id = $1 ORDER BY r.date_reunion DESC`,
            [id]
        );
        res.json({
            points: POINTS_CLOTURE,
            saisie: cloture || null,
            cr: await lireCrCloture(id, cloture?.cr_document_id),
            avancement: Number(projet.avancement) || 0,
            pret: !!projet.pret_cloture,
            archive: !!projet.date_archivage,
            peut_modifier: !projet.date_archivage && !!(await peutArchiver(req.user, projet)),
            aides: { documents_manquants: documentsManquants, reunions }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Vérifie le droit et que le projet est encore ouvert ; répond et retourne null sinon
async function projetACloturer(req, res) {
    const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [req.params.id]);
    if (!projet) { res.status(404).json({ error: 'Projet non trouvé' }); return null; }
    if (!(await peutArchiver(req.user, projet))) { res.status(403).json({ error: 'Seuls le chef de projet, un PMO ou un administrateur peuvent préparer la clôture.' }); return null; }
    if (projet.date_archivage) { res.status(400).json({ error: 'Ce projet est déjà archivé.' }); return null; }
    return projet;
}

const enregistrerCloture = async (req, res) => {
    try {
        if (!(await projetACloturer(req, res))) return;
        const { id } = req.params;
        const b = req.body || {};
        await pgDb.run(
            `INSERT INTO projet_cloture (projet_id, documentation_ok, reunion_ok, exploitation_ok, commentaire, modifie_par_username)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (projet_id) DO UPDATE SET documentation_ok = $2, reunion_ok = $3, exploitation_ok = $4, commentaire = $5,
                 modifie_par_username = $6, date_modification = CURRENT_TIMESTAMP`,
            [id, b.documentation_ok ? 1 : 0, b.reunion_ok ? 1 : 0, b.exploitation_ok ? 1 : 0, String(b.commentaire || '').trim().slice(0, 4000), req.user.username]
        );
        res.json({ message: 'Préparation de la clôture enregistrée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Compte rendu de la réunion de clôture : rangé dans les documents du projet ; un nouveau dépôt crée une nouvelle version
const deposerCrCloture = async (req, res) => {
    try {
        if (!(await projetACloturer(req, res))) return;
        if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
        const { id } = req.params;
        const username = req.user.username;
        if (req.file.originalname) req.file.originalname = storage.fixUploadName(req.file.originalname);

        const cloture = await pgDb.get('SELECT cr_document_id FROM projet_cloture WHERE projet_id = $1', [id]);
        let did = (await lireCrCloture(id, cloture?.cr_document_id))?.document_id;
        if (!did) {
            did = (await pgDb.run(
                `INSERT INTO projet_documents (projet_id, type_documentaire, type_vrac, created_by_username) VALUES ($1, 'cr_cloture', 1, $2)`,
                [id, username]
            )).lastID;
        }
        const nb = await pgDb.get('SELECT COUNT(*) AS n FROM projet_versions_document WHERE document_id = $1', [did]);
        const version = `v${Number(nb?.n || 0) + 1}.0`;
        const saved = await storage.saveFile(MODULE, id, req.file);
        await pgDb.run('UPDATE projet_versions_document SET est_version_courante = 0 WHERE document_id = $1', [did]);
        await pgDb.run(
            `INSERT INTO projet_versions_document (document_id, version, fichier_nom, fichier_original, fichier_taille, fichier_type, est_version_courante, depose_par_username, file_path) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8)`,
            [did, version, saved.filename, req.file.originalname, req.file.size, req.file.mimetype, username, saved.dbPath]
        );
        await pgDb.run(
            `INSERT INTO projet_cloture (projet_id, cr_document_id, modifie_par_username) VALUES ($1, $2, $3)
             ON CONFLICT (projet_id) DO UPDATE SET cr_document_id = $2, modifie_par_username = $3, date_modification = CURRENT_TIMESTAMP`,
            [id, did, username]
        );
        try {
            const docsService = require('../../shared/documents.service');
            await docsService.registerExternalUpload({
                module: 'projets', entityType: 'cr_cloture', entityId: id, title: req.file.originalname, filename: saved.filename,
                originalName: req.file.originalname, mimetype: req.file.mimetype, size: req.file.size, storageRef: saved.dbPath,
                metadata: { projet_id: id, legacy_document_id: did }, uploadedBy: username,
            });
        } catch (e) { console.warn('[DOCS] register failed:', e.message); }
        await ajouterJournal(id, 'document_depose', `Compte rendu de clôture déposé : ${req.file.originalname}`, { document_id: did, version, type: 'Compte rendu de clôture' }, username);
        res.status(201).json({ message: 'Compte rendu déposé', cr: await lireCrCloture(id, did) });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Clôture + archivage d'un projet arrivé en phase de clôture (ses sous-projets suivent) : l'avancement passe à 100 %
const archiver = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        if (!(await peutArchiver(req.user, projet))) {
            return res.status(403).json({ error: 'Seuls le chef de projet, un PMO ou un administrateur peuvent clôturer ce projet.' });
        }
        if (projet.date_archivage) return res.status(400).json({ error: 'Ce projet est déjà archivé.' });
        await appliquerAvancementSousProjets([projet]);
        if (!projet.pret_cloture) {
            return res.status(400).json({ error: projet.est_regroupement
                ? 'Un regroupement se clôture une fois tous ses projets clôturés.'
                : projet.is_mini_projet
                ? `Clôture possible à 100 % d'avancement (actuellement ${Number(projet.avancement) || 0} %).`
                : 'Clôture possible depuis la phase « Clôture », pour le projet et ses sous-projets.' });
        }
        const cloture = await pgDb.get('SELECT * FROM projet_cloture WHERE projet_id = $1', [id]);
        const manquants = projet.est_regroupement ? [] : pointsDeClotureManquants(cloture);
        if (manquants.length) {
            return res.status(400).json({ error: `Processus de clôture incomplet : ${manquants.join(' ; ')}.`, manquants });
        }
        await pgDb.run('UPDATE projet_cloture SET valide_par_username = $1, date_validation = CURRENT_TIMESTAMP WHERE projet_id = $2', [username, id]);

        for (const pid of await idsAvecSousProjets(id)) {
            const p = await pgDb.get('SELECT id, statut, date_archivage FROM projets WHERE id = $1', [pid]);
            if (!p || p.date_archivage) continue;
            await pgDb.run(
                `UPDATE projets SET statut_precedent = statut, statut = 'cloture', avancement = 100, date_archivage = CURRENT_TIMESTAMP,
                    archive_par_username = $1, date_modification = CURRENT_TIMESTAMP, modified_by_username = $1 WHERE id = $2`,
                [username, pid]
            );
            await pgDb.run(
                `INSERT INTO projet_transitions (projet_id, statut_avant, statut_apres, username, commentaire) VALUES ($1, $2, $3, $4, $5)`,
                [pid, p.statut, 'cloture', username, 'Clôture et archivage']
            );
            await ajouterJournal(pid, 'changement_statut', 'Projet clôturé et archivé', { avant: p.statut, apres: 'cloture' }, username);
        }
        res.json({ message: 'Projet clôturé et archivé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Sortie des archives : le projet et ses sous-projets retrouvent leur statut d'avant clôture
const desarchiver = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        if (!(await peutArchiver(req.user, projet))) {
            return res.status(403).json({ error: 'Seuls le chef de projet, un PMO ou un administrateur peuvent désarchiver ce projet.' });
        }
        for (const pid of await idsAvecSousProjets(id)) {
            const p = await pgDb.get('SELECT id, date_archivage FROM projets WHERE id = $1', [pid]);
            if (!p || !p.date_archivage) continue;
            await pgDb.run(
                `UPDATE projets SET statut = COALESCE(statut_precedent, statut), date_archivage = NULL, archive_par_username = NULL,
                    date_modification = CURRENT_TIMESTAMP, modified_by_username = $1 WHERE id = $2`,
                [username, pid]
            );
            await ajouterJournal(pid, 'changement_statut', 'Projet sorti des archives', null, username);
        }
        res.json({ message: 'Projet désarchivé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const effectuerTransition = async (req, res) => {
    try {
        const { id } = req.params;
        const { statut_cible, commentaire } = req.body;
        const username = req.user.username;

        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });

        if (statut_cible === 'cloture') {
            return res.status(400).json({ error: 'La clôture se fait par le processus de clôture (bouton « Clôturer » du projet).' });
        }
        if (projet.est_regroupement) return res.status(400).json({ error: 'Un regroupement de projets n’a pas de phase.' });
        if (projet.date_archivage) return res.status(400).json({ error: 'Projet archivé : désarchivez-le pour changer son statut.' });
        const droits = await droitsWorkflow(req.user, projet);
        if (!droits.est_pmo && !droits.est_cp) {
            return res.status(403).json({ error: 'Seuls le chef de projet, un PMO ou un administrateur peuvent changer la phase.' });
        }
        if (!droits.autorises.includes(statut_cible)) {
            return res.status(400).json({ error: `Passage de « ${getStatutLabel(projet.statut)} » à « ${getStatutLabel(statut_cible)} » non autorisé.` });
        }

        const motif = String(req.body.motif || '').trim().slice(0, 2000);
        const conditions = String(req.body.conditions || '').trim().slice(0, 2000);
        if (statut_cible === 'en_pause' && (!motif || !conditions)) {
            return res.status(400).json({ error: 'La mise en pause demande un motif et des conditions de réouverture.' });
        }

        const ancienStatut = projet.statut;
        // D'un état hors phase à un autre, on garde la dernière phase connue
        const precedent = PHASES.includes(ancienStatut) || PHASES.includes(statut_cible) ? ancienStatut : projet.statut_precedent;
        const phase = phaseDe({ statut: statut_cible, statut_precedent: precedent });
        const avancement = !projet.is_mini_projet && phase ? avancementDePhase(phase, droits.phases) : null;
        await pgDb.run(
            `UPDATE projets SET statut = $1, statut_precedent = $2, avancement = COALESCE($3, avancement), date_modification = CURRENT_TIMESTAMP, modified_by_username = $4 WHERE id = $5`,
            [statut_cible, precedent, avancement, username, id]
        );
        if (statut_cible === 'en_pause') {
            await pgDb.run('UPDATE projets SET pause_motif = $1, pause_conditions = $2 WHERE id = $3', [motif, conditions, id]);
        }

        await pgDb.run(
            `INSERT INTO projet_transitions (projet_id, statut_avant, statut_apres, username, commentaire) VALUES ($1, $2, $3, $4, $5)`,
            [id, ancienStatut, statut_cible, username, statut_cible === 'en_pause' ? `Motif : ${motif} — Réouverture : ${conditions}` : commentaire || null]
        );

        const msg = `Changement de statut : ${getStatutLabel(ancienStatut)} → ${getStatutLabel(statut_cible)}`;
        await ajouterJournal(id, 'changement_statut', statut_cible === 'en_pause' ? `${msg}. Motif : ${motif}. Réouverture : ${conditions}` : msg, { avant: ancienStatut, apres: statut_cible }, username);

        const roles = await pgDb.all('SELECT username FROM projet_roles WHERE projet_id = $1', [id]);
        for (const role of roles) {
            await creerNotification(id, role.username, 'changement_statut', msg + ` — ${projet.code}`);
        }
        await envoyerNotifications(id);

        res.json({ message: `Transition effectuée : ${getStatutLabel(ancienStatut)} → ${getStatutLabel(statut_cible)}` });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Annulation : raison obligatoire, le projet (et ses sous-projets) part aux archives
const annuler = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        const droits = await droitsWorkflow(req.user, projet);
        if (!droits.est_pmo && !droits.est_cp) {
            return res.status(403).json({ error: 'Seuls le chef de projet, un PMO ou un administrateur peuvent annuler ce projet.' });
        }
        if (projet.date_archivage) return res.status(400).json({ error: 'Ce projet est déjà archivé.' });
        const motif = String(req.body?.motif || '').trim().slice(0, 2000);
        if (!motif) return res.status(400).json({ error: 'La raison de l’annulation est obligatoire.' });

        for (const pid of await idsAvecSousProjets(id)) {
            const p = await pgDb.get('SELECT id, statut, statut_precedent, date_archivage FROM projets WHERE id = $1', [pid]);
            if (!p || p.date_archivage) continue;
            // On garde la phase atteinte : c'est elle que retrouve le projet s'il sort des archives
            await pgDb.run(
                `UPDATE projets SET statut = 'abandonne', statut_precedent = $1, annulation_motif = $2, date_archivage = CURRENT_TIMESTAMP,
                    archive_par_username = $3, date_modification = CURRENT_TIMESTAMP, modified_by_username = $3 WHERE id = $4`,
                [phaseDe(p) || p.statut, motif, username, pid]
            );
            await pgDb.run(
                `INSERT INTO projet_transitions (projet_id, statut_avant, statut_apres, username, commentaire) VALUES ($1, $2, 'abandonne', $3, $4)`,
                [pid, p.statut, username, motif]
            );
            await ajouterJournal(pid, 'changement_statut', `Projet annulé et archivé. Raison : ${motif}`, { avant: p.statut, apres: 'abandonne' }, username);
        }
        const roles = await pgDb.all('SELECT username FROM projet_roles WHERE projet_id = $1', [id]);
        for (const role of roles) {
            await creerNotification(id, role.username, 'changement_statut', `Projet annulé — ${projet.code}`);
        }
        await envoyerNotifications(id);
        res.json({ message: 'Projet annulé et archivé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getControles = async (req, res) => {
    try {
        const { id } = req.params;
        const { statut_cible } = req.query;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });

        const cible = statut_cible || projet.statut;
        const controles = await getControlesCompletude(id, cible);
        res.json({ projet_id: id, statut: cible, controles });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// ROLES
// ============================================

const ajouterRole = async (req, res) => {
    try {
        const { id } = req.params;
        const { username: targetUser, role, display_name, email } = req.body;
        const username = req.user.username;

        if (!targetUser || !role) return res.status(400).json({ error: 'Username et rôle sont obligatoires' });

        await pgDb.run(
            `INSERT INTO projet_roles (projet_id, username, role, display_name, email, ajoute_par_username) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (projet_id, username, role) DO NOTHING`,
            [id, targetUser, role, display_name || null, email || null, username]
        );

        const projet = await pgDb.get('SELECT code FROM projets WHERE id = $1', [id]);
        await ajouterJournal(id, 'partie_prenante_ajoutee', `${targetUser} ajouté comme ${role}`, { username: targetUser, role }, username);
        await creerNotification(id, targetUser, 'partie_prenante_ajoutee', `Vous avez été ajouté comme ${role} au projet ${projet.code}`);
        await envoyerNotifications(id);

        res.status(201).json({ message: 'Rôle ajouté' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerRole = async (req, res) => {
    try {
        const { id, roleId } = req.params;
        const username = req.user.username;

        const role = await pgDb.get('SELECT * FROM projet_roles WHERE id = $1 AND projet_id = $2', [roleId, id]);
        if (!role) return res.status(404).json({ error: 'Rôle non trouvé' });

        await pgDb.run('DELETE FROM projet_roles WHERE id = $1', [roleId]);

        const projet = await pgDb.get('SELECT code FROM projets WHERE id = $1', [id]);
        await ajouterJournal(id, 'partie_prenante_retiree', `${role.username} retiré (${role.role})`, { username: role.username, role: role.role }, username);

        res.json({ message: 'Rôle supprimé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// VISIBILITÉ
// ============================================

const ajouterVisibilite = async (req, res) => {
    try {
        const { id } = req.params;
        const { username: targetUser, display_name } = req.body;

        await pgDb.run(
            `INSERT INTO projet_visibilite (projet_id, username, display_name) VALUES ($1, $2, $3) ON CONFLICT (projet_id, username) DO NOTHING`,
            [id, targetUser, display_name || null]
        );
        res.status(201).json({ message: 'Visibilité ajoutée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerVisibilite = async (req, res) => {
    try {
        const { id, vid } = req.params;
        await pgDb.run('DELETE FROM projet_visibilite WHERE id = $1 AND projet_id = $2', [vid, id]);
        res.json({ message: 'Visibilité supprimée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// DOCUMENTS + VERSIONNING
// ============================================

const DOCUMENTS_DIR = path.join(__dirname, '..', '..', 'file_projets');

const creerDocument = async (req, res) => {
    try {
        const { id } = req.params;
        const { type_documentaire, phase_concernee, description, est_attendu, est_contractuel, url, type_vrac } = req.body;
        const username = req.user.username;

        const result = await pgDb.run(
            `INSERT INTO projet_documents (projet_id, type_documentaire, phase_concernee, description, est_attendu, est_contractuel, url, type_vrac, created_by_username) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [id, type_documentaire, phase_concernee || null, description || null, est_attendu ? 1 : 0, est_contractuel ? 1 : 0, url || null, type_vrac ? 1 : 0, username]
        );

        res.status(201).json({ id: result.lastID, message: 'Document créé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const updateDocumentType = async (req, res) => {
    try {
        const { id, did } = req.params;
        const { type_documentaire, type_vrac } = req.body;
        if (!type_documentaire) return res.status(400).json({ error: 'type_documentaire requis' });
        await pgDb.run(
            'UPDATE projet_documents SET type_documentaire = $1, type_vrac = $2 WHERE id = $3 AND projet_id = $4',
            [type_documentaire, type_vrac ? 1 : 0, did, id]
        );
        res.json({ message: 'Document mis à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerDocument = async (req, res) => {
    try {
        const { id, did } = req.params;
        const doc = await pgDb.get('SELECT * FROM projet_documents WHERE id = $1 AND projet_id = $2', [did, id]);
        if (!doc) return res.status(404).json({ error: 'Document non trouvé' });
        if (await docApplication(did, id)) return res.status(403).json({ error: MSG_DOC_APPLICATION });
        const versions = await pgDb.all('SELECT * FROM projet_versions_document WHERE document_id = $1', [did]);
        for (const v of versions) {
            try {
                const storagePath = v.file_path
                    || (storage.isStoragePath(v.fichier_nom) ? v.fichier_nom : null);
                if (storagePath) {
                    await storage.deleteFile(storagePath);
                } else {
                    // Legacy path
                    const chemin = path.join(DOCUMENTS_DIR, v.fichier_nom);
                    if (fs.existsSync(chemin)) fs.unlinkSync(chemin);
                }
            } catch {}
        }
        await pgDb.run('DELETE FROM projet_versions_document WHERE document_id = $1', [did]);
        await pgDb.run('DELETE FROM projet_documents WHERE id = $1 AND projet_id = $2', [did, id]);
        res.json({ message: 'Document supprimé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const uploadVersion = async (req, res) => {
    try {
        const { id, did } = req.params;
        const username = req.user.username;

        if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });

        if (!fs.existsSync(DOCUMENTS_DIR)) {
            fs.mkdirSync(DOCUMENTS_DIR, { recursive: true });
        }

        const doc = await pgDb.get('SELECT * FROM projet_documents WHERE id = $1 AND projet_id = $2', [did, id]);
        if (!doc) return res.status(404).json({ error: 'Document non trouvé' });
        if (await docApplication(did, id)) return res.status(403).json({ error: MSG_DOC_APPLICATION });

        const versionCourante = await pgDb.get(
            'SELECT version FROM projet_versions_document WHERE document_id = $1 AND est_version_courante = 1',
            [did]
        );

        let newVersion = 'v1.0';
        if (versionCourante) {
            await pgDb.run(
                'UPDATE projet_versions_document SET est_version_courante = 0 WHERE document_id = $1',
                [did]
            );
            const match = versionCourante.version.match(/v(\d+)\.(\d+)/);
            if (match) {
                const majeur = parseInt(match[1]);
                const mineur = parseInt(match[2]);
                newVersion = `v${majeur}.${mineur + 1}`;
            }
        }

        // Corrige l'encodage et sauvegarde via storage
        if (req.file && req.file.originalname) req.file.originalname = storage.fixUploadName(req.file.originalname);
        const saved = await storage.saveFile(MODULE, id, req.file);

        await pgDb.run(`
            INSERT INTO projet_versions_document (document_id, version, fichier_nom, fichier_original, fichier_taille, fichier_type, commentaire, est_version_courante, depose_par_username, file_path)
            VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9)
        `, [did, newVersion, saved.filename, req.file.originalname, req.file.size, req.file.mimetype, req.body.commentaire || null, username, saved.dbPath]);

        // Dual-write hub_docs (viewer central)
        try {
            const docsService = require('../../shared/documents.service');
            await docsService.registerExternalUpload({
                module: 'projets',
                entityType: 'documentation',
                entityId: id,
                title: doc.type_documentaire || req.file.originalname,
                filename: saved.filename,
                originalName: req.file.originalname,
                mimetype: req.file.mimetype,
                size: req.file.size,
                storageRef: saved.dbPath,
                metadata: { projet_id: id, type_documentaire: doc.type_documentaire, legacy_document_id: did },
                versionMetadata: { legacy_version_label: newVersion, commentaire: req.body.commentaire || null },
                uploadedBy: username,
            });
        } catch (e) { console.warn('[DOCS] register failed:', e.message); }

        if (req.body.journal === 'true') {
            await ajouterJournal(id, 'document_depose', `Version ${newVersion} de ${doc.type_documentaire} déposée`, { document_id: did, version: newVersion, type: doc.type_documentaire }, username);
        }

        res.status(201).json({ version: newVersion, message: 'Version déposée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const uploadVersionsVrac = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'Aucun fichier' });

        if (!fs.existsSync(DOCUMENTS_DIR)) fs.mkdirSync(DOCUMENTS_DIR, { recursive: true });

        const results = [];
        for (const file of req.files) {
            const docResult = await pgDb.run(
                `INSERT INTO projet_documents (projet_id, type_documentaire, type_vrac, created_by_username) VALUES ($1, 'documentation_en_vrac', 1, $2)`,
                [id, username]
            );
            const did = docResult.lastID;
            // Corrige l'encodage et sauvegarde via storage
            if (file && file.originalname) file.originalname = storage.fixUploadName(file.originalname);
            const saved = await storage.saveFile(MODULE, id, file);
            await pgDb.run(
                `INSERT INTO projet_versions_document (document_id, version, fichier_nom, fichier_original, fichier_taille, fichier_type, est_version_courante, depose_par_username, file_path) VALUES ($1, 'v1.0', $2, $3, $4, $5, 1, $6, $7)`,
                [did, saved.filename, file.originalname, file.size, file.mimetype, username, saved.dbPath]
            );

            // Dual-write hub_docs (viewer central)
            try {
                const docsService = require('../../shared/documents.service');
                await docsService.registerExternalUpload({
                    module: 'projets',
                    entityType: 'vrac',
                    entityId: id,
                    title: file.originalname,
                    filename: saved.filename,
                    originalName: file.originalname,
                    mimetype: file.mimetype,
                    size: file.size,
                    storageRef: saved.dbPath,
                    metadata: { projet_id: id, legacy_document_id: did },
                    uploadedBy: username,
                });
            } catch (e) { console.warn('[DOCS] register failed:', e.message); }
            results.push({ id: did, nom: file.originalname });
        }
        res.status(201).json({ count: results.length, documents: results });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getDocuments = async (req, res) => {
    try {
        const { id } = req.params;
        const documents = await pgDb.all(`
            SELECT d.*,
                   (SELECT v.version FROM projet_versions_document v WHERE v.document_id = d.id AND v.est_version_courante = 1) as version_courante,
                   (SELECT v.id FROM projet_versions_document v WHERE v.document_id = d.id AND v.est_version_courante = 1) as version_courante_id,
                   (SELECT v.fichier_original FROM projet_versions_document v WHERE v.document_id = d.id AND v.est_version_courante = 1) as fichier_nom_original,
                   (SELECT COUNT(*) FROM projet_versions_document v WHERE v.document_id = d.id) as nb_versions
            FROM projet_documents d
            WHERE d.projet_id = $1
            ORDER BY d.date_creation DESC
        `, [id]);
        res.json(documents);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getDocumentDetail = async (req, res) => {
    try {
        const { id, did } = req.params;
        const doc = await pgDb.get('SELECT * FROM projet_documents WHERE id = $1 AND projet_id = $2', [did, id]);
        if (!doc) return res.status(404).json({ error: 'Document non trouvé' });

        const versions = await pgDb.all(
            'SELECT * FROM projet_versions_document WHERE document_id = $1 ORDER BY date_depot DESC',
            [did]
        );

        res.json({ ...doc, versions });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const telechargerVersion = async (req, res) => {
    try {
        const { id, did, vid } = req.params;
        const version = await pgDb.get('SELECT * FROM projet_versions_document WHERE id = $1 AND document_id = $2', [vid, did]);
        if (!version) return res.status(404).json({ error: 'Version non trouvée' });

        const originalName = version.fichier_original;
        // Défaut : inline (prévisualisation navigateur). Forcer DL via ?mode=attachment.
        const disposition = req.query.mode === 'attachment' ? 'attachment' : 'inline';

        // Chemin de stockage unifié : file_path (nouveau), ou fichier_nom si c'est déjà un chemin storage/.
        const storagePath = version.file_path
            || (storage.isStoragePath(version.fichier_nom) ? version.fichier_nom : null);

        if (storagePath) {
            const f = await storage.getFileForServe(storagePath);
            if (!f) return res.status(404).json({ error: 'Fichier introuvable' });
            res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(originalName)}"`);
            res.type(version.fichier_type || path.extname(originalName) || 'application/octet-stream');
            if (f.absolutePath) return res.sendFile(f.absolutePath);
            return res.send(f.buffer);
        }

        // Repli legacy : fichier local dans DOCUMENTS_DIR.
        const filePath = path.join(DOCUMENTS_DIR, version.fichier_nom);
        if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Fichier introuvable' });
        res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(originalName)}"`);
        res.type(version.fichier_type || path.extname(originalName) || 'application/octet-stream');
        res.sendFile(filePath);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getControlesDocuments = async (req, res) => {
    try {
        const { id } = req.params;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });

        const controles = await getControlesCompletude(id, projet.statut);
        res.json(controles);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// SCORING
// ============================================

const enregistrerScore = async (req, res) => {
    try {
        const { id } = req.params;
        const { critere, note, justification } = req.body;
        const username = req.user.username;

        if (!critere || note < 1 || note > 5) {
            return res.status(400).json({ error: 'Critère requis et note entre 1 et 5' });
        }

        await pgDb.run(`
            INSERT INTO projet_scores (projet_id, critere, note, justification, note_par_username)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (projet_id, critere) DO UPDATE SET note = $3, justification = $4, note_par_username = $5, date_notation = CURRENT_TIMESTAMP
        `, [id, critere, note, justification || null, username]);

        const scores = await pgDb.all('SELECT * FROM projet_scores WHERE projet_id = $1', [id]);
        const config = await pgDb.all('SELECT * FROM projet_scoring_config WHERE actif = 1');
        let scoreTotal = 0;
        for (const c of config) {
            const s = scores.find(s => s.critere === c.critere);
            if (s) {
                scoreTotal += (s.note / 5) * c.poids;
            }
        }
        await pgDb.run('UPDATE projets SET score_total = $1, date_modification = CURRENT_TIMESTAMP WHERE id = $2', [Math.round(scoreTotal), id]);

        res.json({ score: Math.round(scoreTotal), message: 'Score enregistré' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getScores = async (req, res) => {
    try {
        const { id } = req.params;
        const scores = await pgDb.all('SELECT * FROM projet_scores WHERE projet_id = $1', [id]);
        const config = await pgDb.all('SELECT * FROM projet_scoring_config WHERE actif = 1 ORDER BY ordre');
        const configAvecScore = config.map(c => {
            const s = scores.find(sc => sc.critere === c.critere);
            return { ...c, note: s ? s.note : null, justification: s ? s.justification : null, date_notation: s ? s.date_notation : null };
        });
        res.json({ config: configAvecScore, scores });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getScoreCalcule = async (req, res) => {
    try {
        const { id } = req.params;
        const projet = await pgDb.get('SELECT score_total FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        res.json({ score: projet.score_total, max: 100 });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// RÉUNIONS LIÉES
// ============================================

const lierReunion = async (req, res) => {
    try {
        const { id } = req.params;
        const { reunion_id, type_gouvernance, comite_id } = req.body;
        const username = req.user.username;

        if (!reunion_id) return res.status(400).json({ error: 'reunion_id requis' });

        await pgDb.run(
            `INSERT INTO projet_reunions (projet_id, reunion_id, type_gouvernance, comite_id) VALUES ($1, $2, $3, $4) ON CONFLICT (projet_id, reunion_id) DO UPDATE SET type_gouvernance = $3, comite_id = $4`,
            [id, reunion_id, type_gouvernance || null, comite_id || null]
        );

        const [projet, reunion, comite] = await Promise.all([
            pgDb.get('SELECT code FROM projets WHERE id = $1', [id]),
            pgDb.get('SELECT titre, date_reunion FROM hub_rencontres.rencontres_reunions WHERE id = $1', [reunion_id]),
            comite_id ? pgDb.get('SELECT nom FROM projet_comites WHERE id = $1', [comite_id]) : Promise.resolve(null)
        ]);

        const dateStr = reunion?.date_reunion ? new Date(reunion.date_reunion).toLocaleDateString('fr-FR') : '';
        const comiteStr = comite ? ` · ${comite.nom}` : '';
        const msg = `📅 Réunion liée : ${reunion?.titre || '#' + reunion_id}${dateStr ? ' (' + dateStr + ')' : ''}${comiteStr}`;
        await ajouterJournal(id, 'reunion_liee', msg, { reunion_id, type_gouvernance, comite_id, reunion_titre: reunion?.titre }, username, reunion?.date_reunion || null);

        res.status(201).json({ message: 'Réunion liée au projet' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const delierReunion = async (req, res) => {
    try {
        const { id, rid } = req.params;
        await pgDb.run('DELETE FROM projet_reunions WHERE projet_id = $1 AND reunion_id = $2', [id, rid]);
        res.json({ message: 'Réunion déliée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// GET /api/projets/:id/revues — revues de projets (comités PMO) ayant traité ce projet.
const getRevuesLiees = async (req, res) => {
    try {
        const { id } = req.params;
        const revues = await pgDb.all(`
            SELECT r.id, r.titre, r.date_revue, r.lieu, r.statut, rp.commentaire,
                   COUNT(DISTINCT part.id) as participant_count
            FROM hub_rencontres.revue_projets rp
            JOIN hub_rencontres.revues r ON r.id = rp.revue_id
            LEFT JOIN hub_rencontres.revue_participants part ON part.revue_id = r.id
            WHERE rp.projet_id = $1
            GROUP BY r.id, rp.commentaire
            ORDER BY r.date_revue DESC
        `, [id]);
        res.json(revues);
    } catch (error) {
        console.error('Erreur GET projet revues:', error);
        res.status(500).json({ error: error.message });
    }
};

const getReunionsLiees = async (req, res) => {
    try {
        const { id } = req.params;
        const liens = await pgDb.all(
            'SELECT * FROM projet_reunions WHERE projet_id = $1',
            [id]
        );

        if (liens.length === 0) return res.json([]);

        const reunionIds = liens.map(l => l.reunion_id);
        const placeholders = reunionIds.map((_, i) => `$${i + 1}`).join(',');

        const reunions = await pgDb.all(`
            SELECT r.*,
                   COUNT(DISTINCT p.id) as participant_count,
                   COUNT(DISTINCT a.id) as attachment_count
            FROM hub_rencontres.rencontres_reunions r
            LEFT JOIN hub_rencontres.reunion_participants p ON r.id = p.reunion_id
            LEFT JOIN hub_rencontres.reunion_attachments a ON r.id = a.reunion_id
            WHERE r.id IN (${placeholders})
            GROUP BY r.id
            ORDER BY r.date_reunion DESC
        `, reunionIds);

        // Get committee names
        const comiteIds = liens.filter(l => l.comite_id).map(l => l.comite_id);
        const comites = comiteIds.length > 0 ? await pgDb.all(
            `SELECT id, nom FROM projet_comites WHERE id IN (${comiteIds.map((_, i) => `$${i + 1}`).join(',')})`,
            comiteIds
        ) : [];

        const result = reunions.map(r => {
            const lien = liens.find(l => l.reunion_id === r.id);
            const comite = lien?.comite_id ? comites.find(c => c.id === lien.comite_id) : null;
            return { ...r, type_gouvernance: lien ? lien.type_gouvernance : null, comite_id: lien ? lien.comite_id : null, comite_nom: comite?.nom || null, lien_id: lien ? lien.id : null };
        });

        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// TÂCHES AGRÉGÉES (réunions + standalone)
// ============================================

const getTachesAgregees = async (req, res) => {
    try {
        const { id } = req.params;

        // 1. Récupérer toutes les réunions liées au projet
        const liens = await pgDb.all('SELECT * FROM projet_reunions WHERE projet_id = $1', [id]);

        let meetingTasks = [];
        if (liens.length > 0) {
            const reunionIds = liens.map(l => l.reunion_id);
            const placeholders = reunionIds.map((_, i) => `$${i + 1}`).join(',');
            const reunions = await pgDb.all(`
                SELECT id, titre, liste_taches FROM hub_rencontres.rencontres_reunions
                WHERE id IN (${placeholders})
            `, reunionIds);

            // Construire une map reunion_id -> lien
            const lienMap = {};
            for (const l of liens) lienMap[l.reunion_id] = l;

            for (const r of reunions) {
                let tasks = [];
                try { tasks = JSON.parse(r.liste_taches || '[]'); } catch (e) {}
                // Récupérer le nom du comité associé
                const lien = lienMap[r.id];
                let comiteNom = null;
                if (lien && lien.comite_id) {
                    const comite = await pgDb.get('SELECT nom FROM projet_comites WHERE id = $1', [lien.comite_id]);
                    comiteNom = comite ? comite.nom : null;
                }
                for (let idx = 0; idx < tasks.length; idx++) {
                    const t = tasks[idx];
                    meetingTasks.push({
                        id: `m-${r.id}-${idx}`,
                        tache: t.tache || '',
                        responsable: t.responsable || '',
                        echeance: t.echeance || null,
                        statut: t.statut || 'a_faire',
                        notes: t.notes || [],
                        source: 'reunion',
                        reunion_id: r.id,
                        reunion_titre: r.titre,
                        comite_nom: comiteNom
                    });
                }
            }
        }

        // 2. Récupérer les tâches standalone (avec fallback si table inexistante)
        let standaloneTasks = [];
        try {
            standaloneTasks = await pgDb.all(`
                SELECT id, tache, responsable, responsable_username, echeance, statut, notes, created_at, created_by_username
                FROM projet_taches_standalone
                WHERE projet_id = $1
                ORDER BY created_at DESC
            `, [id]);
        } catch (e) {
            standaloneTasks = [];
        }

        const standaloneMapped = standaloneTasks.map(t => {
            let notes = [];
            try { notes = JSON.parse(t.notes || '[]'); } catch (e) {}
            return {
                id: `s-${t.id}`,
                tache: t.tache,
                responsable: t.responsable || '',
                responsable_username: t.responsable_username || '',
                echeance: t.echeance || null,
                statut: t.statut || 'a_faire',
                notes: notes || [],
                source: 'standalone',
                reunion_id: null,
                reunion_titre: null,
                comite_nom: null,
                created_by_username: t.created_by_username || '',
                _db_id: t.id
            };
        });

        // 3. Récupérer les tâches issues des revues de projets
        let revueTasks = [];
        try {
            const revueTaches = await pgDb.all(`
                SELECT rt.id, rt.titre, rt.statut, rt.created_at, rt.responsable, rt.echeance, rt.notes, r.date_revue, r.titre as revue_titre
                FROM hub_rencontres.revue_taches rt
                JOIN hub_rencontres.revues r ON r.id = rt.revue_id
                WHERE rt.projet_id = $1
                ORDER BY rt.created_at DESC
            `, [id]);
            revueTasks = revueTaches.map(t => {
                let notes = [];
                try { notes = JSON.parse(t.notes || '[]'); } catch (e) {}
                return {
                    id: `revue-${t.id}`,
                    tache: t.titre,
                    responsable: t.responsable || '',
                    echeance: t.echeance || null,
                    statut: t.statut || 'a_faire',
                    notes,
                    source: 'revue',
                    reunion_id: null,
                    reunion_titre: null,
                    comite_nom: null,
                    revue_date: t.date_revue,
                    revue_titre: t.revue_titre
                };
            });
        } catch (e) {
            revueTasks = [];
        }

        const allTasks = [...meetingTasks, ...standaloneMapped, ...revueTasks];
        res.json(allTasks);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterTacheStandalone = async (req, res) => {
    try {
        const { id } = req.params;
        const { tache, responsable, responsable_username, echeance, statut } = req.body;
        const username = req.user?.username || '';
        if (!tache || !tache.trim()) return res.status(400).json({ error: 'La tâche est obligatoire' });

        const inserted = await pgDb.get(
            'INSERT INTO projet_taches_standalone (projet_id, tache, responsable, responsable_username, echeance, statut, created_by_username) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
            [id, tache.trim(), responsable || '', responsable_username || '', echeance || null, statut || 'a_faire', username]
        );
        res.status(201).json(inserted);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const updateTacheStandalone = async (req, res) => {
    try {
        const { id, tid } = req.params;
        const { tache, responsable, responsable_username, echeance, statut } = req.body;

        const existing = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1 AND projet_id = $2', [tid, id]);
        if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });

        await pgDb.run(
            'UPDATE projet_taches_standalone SET tache = $1, responsable = $2, responsable_username = $3, echeance = $4, statut = $5 WHERE id = $6',
            [tache || existing.tache, responsable !== undefined ? responsable : existing.responsable, responsable_username !== undefined ? responsable_username : (existing.responsable_username || ''), echeance !== undefined ? echeance : existing.echeance, statut || existing.statut, tid]
        );
        const updated = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1', [tid]);
        if (statut) await require('../rencontres/ticket-sync').syncDemandeFromTask(Number(tid));
        if (statut) await journalAuto.journaliserTache({ projetId: parseInt(id, 10), key: `st:${tid}`, statut: updated.statut, description: updated.tache, username: req.user?.username, responsable: updated.responsable, notesRef: { kind: 'standalone', id: Number(tid) } });
        res.json(updated);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerTacheStandalone = async (req, res) => {
    try {
        const { id, tid } = req.params;
        const existing = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1 AND projet_id = $2', [tid, id]);
        if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
        await pgDb.run('DELETE FROM projet_taches_standalone WHERE id = $1', [tid]);
        res.json({ message: 'Tâche supprimée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// ACQUITTER UNE TÂCHE AGRÉGÉE
// ============================================

const acquitterTacheAgregee = async (req, res) => {
    try {
        const { id, taskId } = req.params;
        const { tache, responsable, echeance, statut } = req.body;

        if (taskId.startsWith('m-')) {
            const parts = taskId.split('-');
            const reunionId = parseInt(parts[1], 10);
            const taskIndex = parseInt(parts[2], 10);

            const reunion = await pgDb.get('SELECT liste_taches FROM hub_rencontres.rencontres_reunions WHERE id = $1', [reunionId]);
            if (!reunion) return res.status(404).json({ error: 'Réunion non trouvée' });

            let tasks = [];
            try { tasks = JSON.parse(reunion.liste_taches || '[]'); } catch (e) {}
            if (taskIndex < 0 || taskIndex >= tasks.length) return res.status(404).json({ error: 'Tâche non trouvée' });

            if (tache !== undefined) tasks[taskIndex].tache = tache;
            if (responsable !== undefined) tasks[taskIndex].responsable = responsable;
            if (echeance !== undefined) tasks[taskIndex].echeance = echeance || null;
            if (statut !== undefined) tasks[taskIndex].statut = statut;

            await pgDb.run(
                'UPDATE hub_rencontres.rencontres_reunions SET liste_taches = $1 WHERE id = $2',
                [JSON.stringify(tasks), reunionId]
            );
            if (statut !== undefined) await journalAuto.journaliserTacheReunion({ reunionId, index: taskIndex, statut, username: req.user?.username, projetId: parseInt(id, 10) });
            return res.json({ message: 'Tâche mise à jour', task: tasks[taskIndex] });
        } else if (taskId.startsWith('s-')) {
            const dbId = parseInt(taskId.substring(2), 10);
            const existing = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1 AND projet_id = $2', [dbId, id]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });

            const fields = [];
            const values = [];
            let idx = 1;
            if (tache !== undefined) { fields.push('tache = $' + idx++); values.push(tache); }
            if (responsable !== undefined) { fields.push('responsable = $' + idx++); values.push(responsable); }
            if (echeance !== undefined) { fields.push('echeance = $' + idx++); values.push(echeance || null); }
            if (statut !== undefined) { fields.push('statut = $' + idx++); values.push(statut); }
            values.push(dbId);

            if (fields.length > 0) {
                await pgDb.run(
                    'UPDATE projet_taches_standalone SET ' + fields.join(', ') + ' WHERE id = $' + idx,
                    values
                );
            }
            const updated = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1', [dbId]);
            if (statut !== undefined) await require('../rencontres/ticket-sync').syncDemandeFromTask(dbId);
            if (statut !== undefined) await journalAuto.journaliserTache({ projetId: parseInt(id, 10), key: `st:${dbId}`, statut: updated.statut, description: updated.tache, username: req.user?.username, responsable: updated.responsable, notesRef: { kind: 'standalone', id: dbId } });
            return res.json({ message: 'Tâche mise à jour', task: updated });
        } else if (taskId.startsWith('revue-')) {
            const dbId = parseInt(taskId.substring(6), 10);
            const existing = await pgDb.get('SELECT * FROM hub_rencontres.revue_taches WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });

            const fields = [];
            const values = [];
            let idx = 1;
            if (tache !== undefined) { fields.push('titre = $' + idx++); values.push(tache); }
            if (responsable !== undefined) { fields.push('responsable = $' + idx++); values.push(responsable || null); }
            if (echeance !== undefined) { fields.push('echeance = $' + idx++); values.push(echeance || null); }
            if (statut !== undefined) { fields.push('statut = $' + idx++); values.push(statut); }
            values.push(dbId);

            if (fields.length > 0) {
                await pgDb.run(
                    'UPDATE hub_rencontres.revue_taches SET ' + fields.join(', ') + ' WHERE id = $' + idx,
                    values
                );
            }
            const updated = await pgDb.get('SELECT * FROM hub_rencontres.revue_taches WHERE id = $1', [dbId]);
            if (statut !== undefined && updated.projet_id) await journalAuto.journaliserTache({ projetId: updated.projet_id, key: `rv:${dbId}`, statut: updated.statut, description: updated.titre, username: req.user?.username, responsable: updated.responsable, notesRef: { kind: 'revue', id: dbId } });
            return res.json({ message: 'Tâche mise à jour', task: updated });
        }

        return res.status(400).json({ error: 'Format de tâche invalide' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerTacheAgregee = async (req, res) => {
    try {
        const { taskId } = req.params;

        if (taskId.startsWith('m-')) {
            const parts = taskId.split('-');
            const reunionId = parseInt(parts[1], 10);
            const taskIndex = parseInt(parts[2], 10);

            const reunion = await pgDb.get('SELECT liste_taches FROM hub_rencontres.rencontres_reunions WHERE id = $1', [reunionId]);
            if (!reunion) return res.status(404).json({ error: 'Réunion non trouvée' });

            let tasks = [];
            try { tasks = JSON.parse(reunion.liste_taches || '[]'); } catch (e) {}
            if (taskIndex < 0 || taskIndex >= tasks.length) return res.status(404).json({ error: 'Tâche non trouvée' });

            tasks.splice(taskIndex, 1);
            await pgDb.run(
                'UPDATE hub_rencontres.rencontres_reunions SET liste_taches = $1 WHERE id = $2',
                [JSON.stringify(tasks), reunionId]
            );
            return res.json({ message: 'Tâche supprimée de la réunion' });
        } else if (taskId.startsWith('s-')) {
            const dbId = parseInt(taskId.substring(2), 10);
            const existing = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            await pgDb.run('DELETE FROM projet_taches_standalone WHERE id = $1', [dbId]);
            return res.json({ message: 'Tâche supprimée' });
        } else if (taskId.startsWith('revue-')) {
            const dbId = parseInt(taskId.substring(6), 10);
            const existing = await pgDb.get('SELECT * FROM hub_rencontres.revue_taches WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            await pgDb.run('DELETE FROM hub_rencontres.revue_taches WHERE id = $1', [dbId]);
            return res.json({ message: 'Tâche supprimée' });
        }
        return res.status(400).json({ error: 'Format de tâche invalide' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// NOTES SUR TÂCHES
// ============================================

const ajouterNoteTache = async (req, res) => {
    try {
        const { id, taskId } = req.params;
        const { content, type } = req.body;
        const username = req.user?.username || 'inconnu';

        if (!content || !content.trim()) return res.status(400).json({ error: 'Contenu obligatoire' });

        res.on('finish', () => {
            if (res.statusCode === 201) require('../mentions/mentions.service').notifyMentions({
                content: content, actor: req.user, source: 'projet', entityId: id,
                title: `Tâche du projet #${id}`, link: `/projets/${id}`
            });
        });

        const note = { id: Date.now(), type: type || 'comment', content: content.trim(), created_at: new Date().toISOString(), created_by: username };

        if (taskId.startsWith('m-')) {
            const parts = taskId.split('-');
            const reunionId = parseInt(parts[1], 10);
            const taskIndex = parseInt(parts[2], 10);

            const reunion = await pgDb.get('SELECT liste_taches FROM hub_rencontres.rencontres_reunions WHERE id = $1', [reunionId]);
            if (!reunion) return res.status(404).json({ error: 'Réunion non trouvée' });

            let tasks = [];
            try { tasks = JSON.parse(reunion.liste_taches || '[]'); } catch (e) {}
            if (taskIndex < 0 || taskIndex >= tasks.length) return res.status(404).json({ error: 'Tâche non trouvée' });

            if (!tasks[taskIndex].notes) tasks[taskIndex].notes = [];
            tasks[taskIndex].notes.push(note);
            await pgDb.run(
                'UPDATE hub_rencontres.rencontres_reunions SET liste_taches = $1 WHERE id = $2',
                [JSON.stringify(tasks), reunionId]
            );
            return res.status(201).json(note);
        } else if (taskId.startsWith('s-')) {
            const dbId = parseInt(taskId.substring(2), 10);
            const existing = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });

            let notes = [];
            try { notes = JSON.parse(existing.notes || '[]'); } catch (e) {}
            notes.push(note);
            await pgDb.run(
                'UPDATE projet_taches_standalone SET notes = $1 WHERE id = $2',
                [JSON.stringify(notes), dbId]
            );
            return res.status(201).json(note);
        } else if (taskId.startsWith('revue-')) {
            const dbId = parseInt(taskId.substring(6), 10);
            const existing = await pgDb.get('SELECT * FROM hub_rencontres.revue_taches WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            let notes = [];
            try { notes = JSON.parse(existing.notes || '[]'); } catch (e) {}
            notes.push(note);
            await pgDb.run(
                'UPDATE hub_rencontres.revue_taches SET notes = $1 WHERE id = $2',
                [JSON.stringify(notes), dbId]
            );
            return res.status(201).json(note);
        }
        return res.status(400).json({ error: 'Format de tâche invalide' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterNoteFichier = async (req, res) => {
    try {
        const { id, taskId } = req.params;
        const username = req.user?.username || 'inconnu';
        if (!req.file) return res.status(400).json({ error: 'Fichier requis' });

        if (req.file.originalname) req.file.originalname = storage.fixUploadName(req.file.originalname);
        const saved = await storage.saveFile('taches-notes', taskId, req.file);

        const note = {
            id: Date.now(), type: 'file', content: saved.filename,
            file_path: saved.dbPath,
            filename: req.file.originalname, size: req.file.size, mimetype: req.file.mimetype,
            created_at: new Date().toISOString(), created_by: username
        };

        // Dual-write hub_docs (viewer central)
        try {
            const docsService = require('../../shared/documents.service');
            await docsService.registerExternalUpload({
                module: 'projets',
                entityType: 'task_note',
                entityId: taskId,
                title: req.file.originalname,
                filename: saved.filename,
                originalName: req.file.originalname,
                mimetype: req.file.mimetype,
                size: req.file.size,
                storageRef: saved.dbPath,
                metadata: { projet_id: id, task_id: taskId },
                uploadedBy: username,
            });
        } catch (e) { console.warn('[DOCS] register failed:', e.message); }

        const addNoteToArray = (notes) => { notes.push(note); return notes; };

        if (taskId.startsWith('m-')) {
            const parts = taskId.split('-');
            const reunionId = parseInt(parts[1], 10);
            const taskIndex = parseInt(parts[2], 10);
            const reunion = await pgDb.get('SELECT liste_taches FROM hub_rencontres.rencontres_reunions WHERE id = $1', [reunionId]);
            if (!reunion) return res.status(404).json({ error: 'Réunion non trouvée' });
            let tasks = [];
            try { tasks = JSON.parse(reunion.liste_taches || '[]'); } catch (e) {}
            if (taskIndex < 0 || taskIndex >= tasks.length) return res.status(404).json({ error: 'Tâche non trouvée' });
            if (!tasks[taskIndex].notes) tasks[taskIndex].notes = [];
            addNoteToArray(tasks[taskIndex].notes);
            await pgDb.run('UPDATE hub_rencontres.rencontres_reunions SET liste_taches = $1 WHERE id = $2', [JSON.stringify(tasks), reunionId]);
            return res.status(201).json(note);
        } else if (taskId.startsWith('s-')) {
            const dbId = parseInt(taskId.substring(2), 10);
            const existing = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            let notes = [];
            try { notes = JSON.parse(existing.notes || '[]'); } catch (e) {}
            addNoteToArray(notes);
            await pgDb.run('UPDATE projet_taches_standalone SET notes = $1 WHERE id = $2', [JSON.stringify(notes), dbId]);
            return res.status(201).json(note);
        } else if (taskId.startsWith('revue-')) {
            const dbId = parseInt(taskId.substring(6), 10);
            const existing = await pgDb.get('SELECT * FROM hub_rencontres.revue_taches WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            let notes = [];
            try { notes = JSON.parse(existing.notes || '[]'); } catch (e) {}
            addNoteToArray(notes);
            await pgDb.run('UPDATE hub_rencontres.revue_taches SET notes = $1 WHERE id = $2', [JSON.stringify(notes), dbId]);
            return res.status(201).json(note);
        }
        return res.status(400).json({ error: 'Format de tâche invalide' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const telechargerNoteFichier = async (req, res) => {
    try {
        const { id, taskId, noteIdx } = req.params;
        let note = null;

        if (taskId.startsWith('m-')) {
            const parts = taskId.split('-');
            const reunionId = parseInt(parts[1], 10);
            const taskIndex = parseInt(parts[2], 10);
            const reunion = await pgDb.get('SELECT liste_taches FROM hub_rencontres.rencontres_reunions WHERE id = $1', [reunionId]);
            if (!reunion) return res.status(404).json({ error: 'Réunion non trouvée' });
            let tasks = [];
            try { tasks = JSON.parse(reunion.liste_taches || '[]'); } catch (e) {}
            if (taskIndex < 0 || taskIndex >= tasks.length) return res.status(404).json({ error: 'Tâche non trouvée' });
            if (!tasks[taskIndex].notes) return res.status(404).json({ error: 'Aucune note' });
            note = tasks[taskIndex].notes[parseInt(noteIdx)];
        } else if (taskId.startsWith('s-')) {
            const dbId = parseInt(taskId.substring(2), 10);
            const existing = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            let notes = [];
            try { notes = JSON.parse(existing.notes || '[]'); } catch (e) {}
            note = notes[parseInt(noteIdx)];
        } else if (taskId.startsWith('revue-')) {
            const dbId = parseInt(taskId.substring(6), 10);
            const existing = await pgDb.get('SELECT * FROM hub_rencontres.revue_taches WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            let notes = [];
            try { notes = JSON.parse(existing.notes || '[]'); } catch (e) {}
            note = notes[parseInt(noteIdx)];
        }

        if (!note || note.type !== 'file') return res.status(404).json({ error: 'Fichier non trouvé' });

        // Défaut : inline (prévisualisation navigateur). Forcer DL via ?mode=attachment.
        const disposition = req.query.mode === 'attachment' ? 'attachment' : 'inline';
        const storagePath = note.file_path
            || (storage.isStoragePath(note.content) ? note.content : null);

        if (storagePath) {
            const f = await storage.getFileForServe(storagePath);
            if (!f) return res.status(404).json({ error: 'Fichier introuvable sur le stockage' });
            res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(note.filename)}"`);
            res.type(note.mimetype || path.extname(note.filename) || 'application/octet-stream');
            if (f.absolutePath) return res.sendFile(f.absolutePath);
            return res.send(f.buffer);
        }

        // Fallback legacy
        const filePath = path.join(__dirname, '..', '..', 'file_notes_taches', note.content);
        if (!require('fs').existsSync(filePath)) return res.status(404).json({ error: 'Fichier introuvable sur le disque' });
        res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(note.filename)}"`);
        res.type(note.mimetype || path.extname(note.filename) || 'application/octet-stream');
        res.sendFile(filePath);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerNoteTache = async (req, res) => {
    try {
        const { id, taskId, noteIdx } = req.params;
        const idx = parseInt(noteIdx, 10);

        const deleteNoteFile = async (note) => {
            if (!note || note.type !== 'file') return;
            const sp = note.file_path || (storage.isStoragePath(note.content) ? note.content : null);
            if (sp) { try { await storage.deleteFile(sp); } catch (e) {} }
            else if (note.content) {
                const fp = path.join(__dirname, '..', '..', 'file_notes_taches', note.content);
                try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (e) {}
            }
        };

        if (taskId.startsWith('m-')) {
            const parts = taskId.split('-');
            const reunionId = parseInt(parts[1], 10);
            const taskIndex = parseInt(parts[2], 10);

            const reunion = await pgDb.get('SELECT liste_taches FROM hub_rencontres.rencontres_reunions WHERE id = $1', [reunionId]);
            if (!reunion) return res.status(404).json({ error: 'Réunion non trouvée' });

            let tasks = [];
            try { tasks = JSON.parse(reunion.liste_taches || '[]'); } catch (e) {}
            if (taskIndex < 0 || taskIndex >= tasks.length) return res.status(404).json({ error: 'Tâche non trouvée' });

            if (!tasks[taskIndex].notes || idx < 0 || idx >= tasks[taskIndex].notes.length) return res.status(404).json({ error: 'Note non trouvée' });

            await deleteNoteFile(tasks[taskIndex].notes[idx]);
            tasks[taskIndex].notes.splice(idx, 1);
            await pgDb.run(
                'UPDATE hub_rencontres.rencontres_reunions SET liste_taches = $1 WHERE id = $2',
                [JSON.stringify(tasks), reunionId]
            );
            return res.json({ message: 'Note supprimée' });
        } else if (taskId.startsWith('s-')) {
            const dbId = parseInt(taskId.substring(2), 10);
            const existing = await pgDb.get('SELECT * FROM projet_taches_standalone WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });

            let notes = [];
            try { notes = JSON.parse(existing.notes || '[]'); } catch (e) {}
            if (idx < 0 || idx >= notes.length) return res.status(404).json({ error: 'Note non trouvée' });
            await deleteNoteFile(notes[idx]);
            notes.splice(idx, 1);
            await pgDb.run(
                'UPDATE projet_taches_standalone SET notes = $1 WHERE id = $2',
                [JSON.stringify(notes), dbId]
            );
            return res.json({ message: 'Note supprimée' });
        } else if (taskId.startsWith('revue-')) {
            const dbId = parseInt(taskId.substring(6), 10);
            const existing = await pgDb.get('SELECT * FROM hub_rencontres.revue_taches WHERE id = $1', [dbId]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            let notes = [];
            try { notes = JSON.parse(existing.notes || '[]'); } catch (e) {}
            if (idx < 0 || idx >= notes.length) return res.status(404).json({ error: 'Note non trouvée' });
            await deleteNoteFile(notes[idx]);
            notes.splice(idx, 1);
            await pgDb.run(
                'UPDATE hub_rencontres.revue_taches SET notes = $1 WHERE id = $2',
                [JSON.stringify(notes), dbId]
            );
            return res.json({ message: 'Note supprimée' });
        }
        return res.status(400).json({ error: 'Format de tâche invalide' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// JOURNAL
// ============================================

const getJournal = async (req, res) => {
    try {
        const { id } = req.params;
        const { type_entree, limit: limite } = req.query;

        let conditions = ['j.projet_id = $1'];
        let params = [id];
        let paramIdx = 2;

        if (type_entree) {
            conditions.push(`j.type_entree = $${paramIdx++}`);
            params.push(type_entree);
        }

        const where = 'WHERE ' + conditions.join(' AND ');
        const limit = limite ? parseInt(limite) : 100;

        const entries = await pgDb.all(`
            SELECT j.*
            FROM projet_journal j
            ${where}
            ORDER BY j.date_entree DESC
            LIMIT $${paramIdx}
        `, [...params, limit]);

        res.json(await journalAuto.enrichirEntrees(entries));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Planning général : agrège tâches + jalons des projets dont l'utilisateur est
// responsable. Superadmin = tous ; PMO = projets de son périmètre ; sinon chef
// de projet = ses projets (chef_projet_username).
const getPlanningGlobal = async (req, res) => {
    try {
        const username = req.user.username;
        const isAdmin = isSuperAdmin(req.user);
        const isPMO = await estPMO(username);
        let projIds = [];

        if (isAdmin) {
            const rows = await pgDb.all('SELECT id FROM projets');
            projIds = rows.map(r => r.id);
        } else if (isPMO) {
            const agents = await getPmoAgentUsernames(username);
            const lower = [...new Set([username, ...agents].map(a => String(a).toLowerCase()))];
            const { rows } = await pool.query(
                `SELECT DISTINCT p.id FROM projets p
                 WHERE LOWER(p.chef_projet_username) = ANY($1)
                    OR LOWER(p.created_by_username) = ANY($1)
                    OR EXISTS (SELECT 1 FROM projets.projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = ANY($1))`,
                [lower]
            );
            projIds = rows.map(r => r.id);
        } else {
            const rows = await pgDb.all('SELECT id FROM projets WHERE LOWER(chef_projet_username) = LOWER($1)', [username]);
            projIds = rows.map(r => r.id);
        }

        if (projIds.length === 0) return res.json({ taches: [], jalons: [], projets: [] });
        const ph = projIds.map((_, i) => `$${i + 1}`).join(',');
        const taches = await pgDb.all(`SELECT t.*, p.titre AS projet_titre, p.code AS projet_code FROM projet_taches t JOIN projets p ON p.id = t.projet_id WHERE t.projet_id IN (${ph}) ORDER BY t.date_debut`, projIds);
        const jalons = await pgDb.all(`SELECT j.*, p.titre AS projet_titre, p.code AS projet_code FROM projet_jalons j JOIN projets p ON p.id = j.projet_id WHERE j.projet_id IN (${ph}) ORDER BY j.date_jalon`, projIds);
        const projets = await pgDb.all(`SELECT id, code, titre, chef_projet_username, chef_projet_display_name FROM projets WHERE id IN (${ph}) ORDER BY titre`, projIds);
        // Jalons des plans envoyés par les applications rattachées (seulement quand leur date de lancement est fixée).
        const jalonsApps = await require('./plan-applicatif').jalonsPourPlanning(projIds);
        res.json({ taches, jalons: [...jalons, ...jalonsApps], projets });
    } catch (error) {
        console.error('[Projets] getPlanningGlobal:', error.message);
        res.status(500).json({ error: error.message });
    }
};

// Renvoie les IDs de projets visibles par l'utilisateur (mêmes règles que getAll).
async function getVisibleProjetIds(user) {
    const username = user.username;
    if (isSuperAdmin(user)) {
        const rows = await pgDb.all('SELECT id FROM projets');
        return rows.map(r => r.id);
    }
    const isPMO = await estPMO(username);
    if (isPMO) {
        let pmoServiceCodes = await getPmoServiceCodes(username);
        if (pmoServiceCodes.length === 0 && user.service_code) pmoServiceCodes = [user.service_code.toLowerCase()];
        const agents = (await getPmoAgentUsernames(username)).map(a => String(a).toLowerCase());
        const conds = []; const params = [];
        if (pmoServiceCodes.length) { params.push(pmoServiceCodes); conds.push(`LOWER(p.service_pilote) = ANY($${params.length})`); }
        if (agents.length) { params.push(agents); conds.push(`LOWER(p.chef_projet_username) = ANY($${params.length})`); }
        params.push(username.toLowerCase());
        conds.push(`(LOWER(p.created_by_username) = $${params.length}
            OR LOWER(p.chef_projet_username) = $${params.length}
            OR EXISTS (SELECT 1 FROM projets.projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = $${params.length})
            OR EXISTS (SELECT 1 FROM projets.projet_visibilite pv WHERE pv.projet_id = p.id AND LOWER(pv.username) = $${params.length}))`);
        const { rows } = await pool.query(`SELECT p.id FROM projets.projets p WHERE ${conds.join(' OR ')}`, params);
        return rows.map(r => r.id);
    }
    const { rows } = await pool.query(`
        SELECT p.id FROM projets.projets p WHERE
            LOWER(p.created_by_username) = LOWER($1)
            OR EXISTS (SELECT 1 FROM projets.projet_roles pr WHERE pr.projet_id = p.id AND LOWER(pr.username) = LOWER($1))
            OR EXISTS (SELECT 1 FROM projets.projet_visibilite pv WHERE pv.projet_id = p.id AND LOWER(pv.username) = LOWER($1))
            OR LOWER(p.commanditaire_username) = LOWER($1)
            OR LOWER(p.chef_projet_username) = LOWER($1)
            OR LOWER(p.responsable_dsi_username) = LOWER($1)
            OR LOWER(p.representant_metier_username) = LOWER($1)
            OR LOWER(p.dpo_username) = LOWER($1)`, [username]);
    return rows.map(r => r.id);
}

// Journal global : agrégation des journaux des projets visibles par l'utilisateur, triés par date.
const getJournalGlobal = async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 500, 2000);
        const type_entree = req.query.type_entree;
        const isAdmin = isSuperAdmin(req.user);
        const conditions = [];
        const params = [];
        if (!isAdmin) {
            const ids = await getVisibleProjetIds(req.user);
            if (ids.length === 0) return res.json([]);
            params.push(ids); conditions.push(`j.projet_id = ANY($${params.length})`);
        }
        if (type_entree) { params.push(type_entree); conditions.push(`j.type_entree = $${params.length}`); }
        const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
        params.push(limit);
        const { rows } = await pool.query(`
            SELECT j.*, p.code AS projet_code, p.titre AS projet_titre,
                   (SELECT displayname FROM hub.users WHERE LOWER(username) = LOWER(j.username) LIMIT 1) AS username_displayname
            FROM projets.projet_journal j
            JOIN projets.projets p ON p.id = j.projet_id
            ${where}
            ORDER BY j.date_entree DESC
            LIMIT $${params.length}
        `, params);
        res.json(rows);
    } catch (error) {
        console.error('[Projets] getJournalGlobal:', error.message);
        res.status(500).json({ error: error.message });
    }
};

const ajouterEntreeJournal = async (req, res) => {
    try {
        const { id } = req.params;
        const { type_entree, message, details, date_entree } = req.body;
        const username = req.user.username;

        if (!type_entree || !message) {
            return res.status(400).json({ error: 'Type et message requis' });
        }

        res.on('finish', () => {
            if (res.statusCode === 201) require('../mentions/mentions.service').notifyMentions({
                content: message, actor: req.user, source: 'projet', entityId: id,
                title: `Journal du projet #${id}`, link: `/projets/${id}`
            });
        });
        let details_obj = details ? JSON.stringify(details) : null;

        // Si un fichier est joint, on le dépose dans l'espace documentaire du projet
        // (même mécanisme qu'un dépôt en vrac : projet_documents + projet_versions_document
        // + enregistrement central hub_docs), plutôt que de le stocker "à part" dans le
        // journal où il n'était ni visible dans l'onglet Documents ni téléchargeable.
        if (req.file) {
            if (req.file.originalname) req.file.originalname = storage.fixUploadName(req.file.originalname);
            const docResult = await pgDb.run(
                `INSERT INTO projet_documents (projet_id, type_documentaire, type_vrac, created_by_username) VALUES ($1, 'journal', 1, $2)`,
                [id, username]
            );
            const did = docResult.lastID;
            const saved = await storage.saveFile(MODULE, id, req.file);
            await pgDb.run(
                `INSERT INTO projet_versions_document (document_id, version, fichier_nom, fichier_original, fichier_taille, fichier_type, est_version_courante, depose_par_username, file_path) VALUES ($1, 'v1.0', $2, $3, $4, $5, 1, $6, $7)`,
                [did, saved.filename, req.file.originalname, req.file.size, req.file.mimetype, username, saved.dbPath]
            );
            try {
                const docsService = require('../../shared/documents.service');
                await docsService.registerExternalUpload({
                    module: 'projets',
                    entityType: 'journal',
                    entityId: id,
                    title: req.file.originalname,
                    filename: saved.filename,
                    originalName: req.file.originalname,
                    mimetype: req.file.mimetype,
                    size: req.file.size,
                    storageRef: saved.dbPath,
                    metadata: { projet_id: id, legacy_document_id: did },
                    uploadedBy: username,
                });
            } catch (e) { console.warn('[DOCS] register failed:', e.message); }

            // Même forme que les entrées 'document_depose' : le frontend sait ouvrir
            // n'importe quelle entrée de journal dont les détails portent un document_id.
            details_obj = JSON.stringify({ document_id: did, version: 'v1.0', type: req.file.originalname });
        }

        const entryDate = date_entree ? date_entree : new Date().toISOString().split('T')[0];

        const result = await pgDb.run(
            `INSERT INTO projet_journal (projet_id, type_entree, message, details, username, date_entree) VALUES ($1, $2, $3, $4, $5, $6)`,
            [id, type_entree, message, details_obj, username, entryDate]
        );

        res.status(201).json({ id: result.lastID, message: 'Entrée ajoutée au journal' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const modifierEntreeJournal = async (req, res) => {
    try {
        const { id, journalId } = req.params;
        const { type_entree, message, date_entree, remove_attachment } = req.body;
        if (!message || !message.trim()) return res.status(400).json({ error: 'Message requis' });

        const entry = await pgDb.get('SELECT username, details FROM projet_journal WHERE id = $1 AND projet_id = $2', [journalId, id]);
        if (!entry) return res.status(404).json({ error: 'Entrée du journal non trouvée' });

        const isOwner = entry.username && entry.username.toLowerCase() === req.user.username.toLowerCase();
        if (!isOwner && !(await isAdminOrPMO(req.user))) {
            return res.status(403).json({ error: 'Vous ne pouvez modifier que vos propres entrées de journal.' });
        }

        const username = req.user.username;
        let detailsObj = null;
        try { detailsObj = entry.details ? JSON.parse(entry.details) : null; } catch { detailsObj = null; }

        // Suppression de la PJ existante : demandée explicitement, ou implicite quand on
        // dépose un nouveau fichier (une seule PJ par entrée, comme à la création).
        const wantsRemoval = remove_attachment === 'true' || remove_attachment === true;
        if ((wantsRemoval || req.file) && detailsObj?.document_id) {
            try {
                await pgDb.run('DELETE FROM projet_versions_document WHERE document_id = $1', [detailsObj.document_id]);
                await pgDb.run('DELETE FROM projet_documents WHERE id = $1 AND projet_id = $2', [detailsObj.document_id, id]);
            } catch (e) { console.warn('[JOURNAL] suppression PJ existante échouée:', e.message); }
            detailsObj = null;
        }

        // Dépôt d'une nouvelle PJ (même mécanisme que la création — cf. ajouterEntreeJournal).
        if (req.file) {
            if (req.file.originalname) req.file.originalname = storage.fixUploadName(req.file.originalname);
            const docResult = await pgDb.run(
                `INSERT INTO projet_documents (projet_id, type_documentaire, type_vrac, created_by_username) VALUES ($1, 'journal', 1, $2)`,
                [id, username]
            );
            const did = docResult.lastID;
            const saved = await storage.saveFile(MODULE, id, req.file);
            await pgDb.run(
                `INSERT INTO projet_versions_document (document_id, version, fichier_nom, fichier_original, fichier_taille, fichier_type, est_version_courante, depose_par_username, file_path) VALUES ($1, 'v1.0', $2, $3, $4, $5, 1, $6, $7)`,
                [did, saved.filename, req.file.originalname, req.file.size, req.file.mimetype, username, saved.dbPath]
            );
            try {
                const docsService = require('../../shared/documents.service');
                await docsService.registerExternalUpload({
                    module: 'projets',
                    entityType: 'journal',
                    entityId: id,
                    title: req.file.originalname,
                    filename: saved.filename,
                    originalName: req.file.originalname,
                    mimetype: req.file.mimetype,
                    size: req.file.size,
                    storageRef: saved.dbPath,
                    metadata: { projet_id: id, legacy_document_id: did },
                    uploadedBy: username,
                });
            } catch (e) { console.warn('[DOCS] register failed:', e.message); }
            detailsObj = { document_id: did, version: 'v1.0', type: req.file.originalname };
        }

        await pgDb.run(
            `UPDATE projet_journal SET type_entree = COALESCE($1, type_entree), message = $2, date_entree = COALESCE($3, date_entree), details = $4 WHERE id = $5`,
            [type_entree || null, message, date_entree || null, detailsObj ? JSON.stringify(detailsObj) : null, journalId]
        );
        res.json({ message: 'Entrée mise à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerEntreeJournal = async (req, res) => {
    try {
        const { id, journalId } = req.params;

        const entry = await pgDb.get('SELECT username FROM projet_journal WHERE id = $1 AND projet_id = $2', [journalId, id]);
        if (!entry) return res.status(404).json({ error: 'Entrée du journal non trouvée' });

        const isOwner = entry.username && entry.username.toLowerCase() === req.user.username.toLowerCase();
        if (!isOwner && !(await isAdminOrPMO(req.user))) {
            return res.status(403).json({ error: 'Vous ne pouvez supprimer que vos propres entrées de journal.' });
        }

        const result = await pgDb.run(
            `DELETE FROM projet_journal WHERE id = $1 AND projet_id = $2`,
            [journalId, id]
        );

        if (result.changes === 0) {
            return res.status(404).json({ error: 'Entrée du journal non trouvée' });
        }

        res.json({ message: 'Entrée supprimée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// INDICATEURS
// ============================================

const getIndicateurs = async (req, res) => {
    try {
        const { id } = req.params;
        const indicateurs = await pgDb.all(
            'SELECT * FROM projet_indicateurs WHERE projet_id = $1 ORDER BY date_saisie DESC',
            [id]
        );
        res.json(indicateurs);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterIndicateur = async (req, res) => {
    try {
        const { id } = req.params;
        const { type_indicateur, valeur, commentaire } = req.body;
        const username = req.user.username;

        if (!type_indicateur || !valeur) {
            return res.status(400).json({ error: 'Type et valeur requis' });
        }

        const result = await pgDb.run(
            `INSERT INTO projet_indicateurs (projet_id, type_indicateur, valeur, saisi_par_username, commentaire) VALUES ($1, $2, $3, $4, $5)`,
            [id, type_indicateur, valeur, username, commentaire || null]
        );

        res.status(201).json({ id: result.lastID, message: 'Indicateur ajouté' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// STATISTIQUES PORTEFEUILLE
// ============================================

const getStats = async (req, res) => {
    try {
        const [total, parStatut, parService, parNiveau, parPriorite] = await Promise.all([
            pgDb.get('SELECT COUNT(*) as total FROM projets'),
            pgDb.all('SELECT statut, COUNT(*) as count FROM projets GROUP BY statut ORDER BY count DESC'),
            pgDb.all('SELECT service_pilote, COUNT(*) as count FROM projets GROUP BY service_pilote ORDER BY count DESC'),
            pgDb.all('SELECT niveau_projet, COUNT(*) as count FROM projets GROUP BY niveau_projet'),
            pgDb.all('SELECT priorite, COUNT(*) as count FROM projets GROUP BY priorite ORDER BY priorite DESC')
        ]);

        const scoreMoyen = await pgDb.get('SELECT AVG(score_total) as moyenne FROM projets WHERE score_total > 0');
        const alerteDocs = await pgDb.get(`
            SELECT COUNT(*) as count FROM projets WHERE id IN (
                SELECT p.id FROM projets p
                WHERE NOT EXISTS (
                    SELECT 1 FROM projet_documents d
                    JOIN projet_versions_document v ON v.document_id = d.id AND v.est_version_courante = 1
                    JOIN projet_types_documentaires t ON t.code = d.type_documentaire
                    WHERE d.projet_id = p.id AND (t.phase_concernee IS NULL OR t.phase_concernee = p.statut) AND t.obligatoire = 1
                )
            )
        `);
        const alertesRetard = await pgDb.get(`
            SELECT COUNT(*) as count FROM projets WHERE id IN (
                SELECT DISTINCT pt.projet_id FROM projet_taches pt WHERE pt.statut != 'terminee' AND pt.date_fin IS NOT NULL AND pt.date_fin <= (NOW() AT TIME ZONE 'Europe/Paris')::date
                UNION
                SELECT DISTINCT pj.projet_id FROM projet_jalons pj WHERE pj.atteint = 0 AND pj.date_jalon <= (NOW() AT TIME ZONE 'Europe/Paris')::date
            )
        `);

        res.json({
            total: total.total,
            par_statut: parStatut,
            par_service: parService,
            par_niveau: parNiveau,
            par_priorite: parPriorite,
            score_moyen: scoreMoyen ? Math.round(scoreMoyen.moyenne || 0) : 0,
            alertes_documentaires: alerteDocs.count,
            alertes_retard: alertesRetard.count
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// ADMIN - Scoring config
// ============================================

const getScoringConfig = async (req, res) => {
    try {
        const config = await pgDb.all('SELECT * FROM projet_scoring_config ORDER BY ordre');
        res.json(config);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const updateScoringConfig = async (req, res) => {
    try {
        const { criteres } = req.body;
        if (!Array.isArray(criteres)) return res.status(400).json({ error: 'Liste de critères requise' });

        await pgDb.run('DELETE FROM projet_scoring_config');
        for (let i = 0; i < criteres.length; i++) {
            const c = criteres[i];
            await pgDb.run(
                'INSERT INTO projet_scoring_config (critere, label, poids, actif, ordre) VALUES ($1, $2, $3, $4, $5)',
                [c.critere, c.label, c.poids || 10, c.actif !== false ? 1 : 0, i]
            );
        }

        res.json({ message: 'Configuration scoring mise à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getTypesDocumentaires = async (req, res) => {
    try {
        const types = await pgDb.all('SELECT * FROM projet_types_documentaires ORDER BY ordre');
        res.json(types);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const updateTypesDocumentaires = async (req, res) => {
    try {
        const { types } = req.body;
        if (!Array.isArray(types)) return res.status(400).json({ error: 'Liste de types requise' });

        await pgDb.run('DELETE FROM projet_types_documentaires');
        for (let i = 0; i < types.length; i++) {
            const t = types[i];
            await pgDb.run(
                'INSERT INTO projet_types_documentaires (code, label, phase_concernee, obligatoire, ordre, actif) VALUES ($1, $2, $3, $4, $5, $6)',
                [t.code, t.label, t.phase_concernee || null, t.obligatoire ? 1 : 0, i, t.actif !== false ? 1 : 0]
            );
        }

        res.json({ message: 'Types documentaires mis à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// NOTIFICATIONS (admin)
// ============================================

const getNotifications = async (req, res) => {
    try {
        const { id } = req.params;
        const notifs = await pgDb.all(
            'SELECT * FROM projet_notifications WHERE projet_id = $1 ORDER BY date_creation DESC LIMIT 100',
            [id]
        );
        res.json(notifs);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// PLANNING / TÂCHES
// ============================================

const getTaches = async (req, res) => {
    try {
        const { id } = req.params;
        const includeChildren = req.query.include_children === '1' || req.query.include_children === 'true';
        let ids = [id];
        if (includeChildren) {
            ids = await idsAvecSousProjets(id);
        }
        const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
        const taches = await pgDb.all(
            `SELECT t.*, p.titre AS projet_titre, (t.projet_id <> $${ids.length + 1}) AS est_sous_projet
             FROM projet_taches t JOIN projets p ON p.id = t.projet_id
             WHERE t.projet_id IN (${placeholders})
             ORDER BY t.ordre, t.date_debut`,
            [...ids, id]
        );
        res.json(taches);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterTache = async (req, res) => {
    try {
        const { id } = req.params;
        const { titre, description, date_debut, date_fin, statut, responsable_username, couleur, groupe_id } = req.body;
        if (!titre) return res.status(400).json({ error: 'Titre requis' });
        const colonnes = ['projet_id', 'titre', 'description', 'date_debut', 'date_fin', 'statut', 'responsable_username', 'couleur'];
        const valeurs = [id, titre, description || null, date_debut || null, date_fin || null, statut || 'a_faire', responsable_username || null, couleur || '#3b82f6'];
        if (groupe_id) {
            colonnes.push('groupe_id');
            valeurs.push(groupe_id);
        }
        const placeholders = valeurs.map((_, i) => `$${i + 1}`);
        const result = await pgDb.run(
            `INSERT INTO projet_taches (${colonnes.join(', ')}) VALUES (${placeholders.join(', ')})`,
            valeurs
        );
        res.status(201).json({ id: result.lastID });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const updateTache = async (req, res) => {
    try {
        const { id, tacheId } = req.params;
        { const m = await require('./synchro-applicatif').verrou(pgDb, 'projet_taches', tacheId); if (m) return res.status(409).json({ error: m }); }
        const { titre, description, date_debut, date_fin, statut, responsable_username, couleur, ordre, groupe_id } = req.body;
        const sets = [];
        const vals = [];
        if (titre !== undefined) { sets.push(`titre = $${vals.length + 1}`); vals.push(titre); }
        if (description !== undefined) { sets.push(`description = $${vals.length + 1}`); vals.push(description); }
        if (date_debut !== undefined) { sets.push(`date_debut = $${vals.length + 1}`); vals.push(date_debut || null); }
        if (date_fin !== undefined) { sets.push(`date_fin = $${vals.length + 1}`); vals.push(date_fin || null); }
        if (statut !== undefined) { sets.push(`statut = $${vals.length + 1}`); vals.push(statut); }
        if (responsable_username !== undefined) { sets.push(`responsable_username = $${vals.length + 1}`); vals.push(responsable_username || null); }
        if (couleur !== undefined) { sets.push(`couleur = $${vals.length + 1}`); vals.push(couleur); }
        if (ordre !== undefined) { sets.push(`ordre = $${vals.length + 1}`); vals.push(ordre); }
        if (groupe_id !== undefined) { sets.push(`groupe_id = $${vals.length + 1}`); vals.push(groupe_id || null); }
        if (sets.length === 0) return res.status(400).json({ error: 'Aucun champ à mettre à jour' });
        vals.push(tacheId, id);
        await pgDb.run(
            `UPDATE projet_taches SET ${sets.join(', ')} WHERE id = $${vals.length - 1} AND projet_id = $${vals.length}`,
            vals
        );
        if (statut !== undefined) {
            const t = await pgDb.get('SELECT titre, statut, responsable_username FROM projet_taches WHERE id = $1 AND projet_id = $2', [tacheId, id]);
            if (t) await journalAuto.journaliserTache({ projetId: parseInt(id, 10), key: `pt:${tacheId}`, statut: t.statut, description: t.titre, username: req.user?.username, responsable: t.responsable_username });
        }
        res.json({ message: 'Tâche mise à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerTache = async (req, res) => {
    try {
        const { id, tacheId } = req.params;
        { const m = await require('./synchro-applicatif').verrou(pgDb, 'projet_taches', tacheId); if (m) return res.status(409).json({ error: m }); }
        await pgDb.run('DELETE FROM projet_taches WHERE id = $1 AND projet_id = $2', [tacheId, id]);
        res.json({ message: 'Tâche supprimée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// PLANNING / JALONS
// ============================================

const getJalons = async (req, res) => {
    try {
        const { id } = req.params;
        const includeChildren = req.query.include_children === '1' || req.query.include_children === 'true';
        let ids = [id];
        if (includeChildren) {
            ids = await idsAvecSousProjets(id);
        }
        const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
        const jalons = await pgDb.all(
            `SELECT j.*, p.titre AS projet_titre, (j.projet_id <> $${ids.length + 1}) AS est_sous_projet
             FROM projet_jalons j JOIN projets p ON p.id = j.projet_id
             WHERE j.projet_id IN (${placeholders})
             ORDER BY j.date_jalon`,
            [...ids, id]
        );
        res.json(jalons);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterJalon = async (req, res) => {
    try {
        const { id } = req.params;
        const { titre, description, date_jalon, type, groupe_id } = req.body;
        if (!titre || !date_jalon) return res.status(400).json({ error: 'Titre et date requis' });
        const colonnes = ['projet_id', 'titre', 'description', 'date_jalon', 'type'];
        const valeurs = [id, titre, description || null, date_jalon, type || 'jalon'];
        if (groupe_id) { colonnes.push('groupe_id'); valeurs.push(groupe_id); }
        const placeholders = valeurs.map((_, i) => `$${i + 1}`);
        const result = await pgDb.run(
            `INSERT INTO projet_jalons (${colonnes.join(', ')}) VALUES (${placeholders.join(', ')})`,
            valeurs
        );
        res.status(201).json({ id: result.lastID });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const updateJalon = async (req, res) => {
    try {
        const { id, jalonId } = req.params;
        { const m = await require('./synchro-applicatif').verrou(pgDb, 'projet_jalons', jalonId); if (m) return res.status(409).json({ error: m }); }
        const { titre, description, date_jalon, type, atteint, groupe_id } = req.body;
        const sets = [];
        const vals = [];
        if (titre !== undefined) { sets.push(`titre = $${vals.length + 1}`); vals.push(titre); }
        if (description !== undefined) { sets.push(`description = $${vals.length + 1}`); vals.push(description); }
        if (date_jalon !== undefined) { sets.push(`date_jalon = $${vals.length + 1}`); vals.push(date_jalon); }
        if (type !== undefined) { sets.push(`type = $${vals.length + 1}`); vals.push(type); }
        if (atteint !== undefined) { sets.push(`atteint = $${vals.length + 1}`); vals.push(atteint); }
        if (groupe_id !== undefined) { sets.push(`groupe_id = $${vals.length + 1}`); vals.push(groupe_id || null); }
        if (sets.length === 0) return res.status(400).json({ error: 'Aucun champ à mettre à jour' });
        vals.push(jalonId, id);
        await pgDb.run(
            `UPDATE projet_jalons SET ${sets.join(', ')} WHERE id = $${vals.length - 1} AND projet_id = $${vals.length}`,
            vals
        );
        res.json({ message: 'Jalon mis à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerJalon = async (req, res) => {
    try {
        const { id, jalonId } = req.params;
        { const m = await require('./synchro-applicatif').verrou(pgDb, 'projet_jalons', jalonId); if (m) return res.status(409).json({ error: m }); }
        await pgDb.run('DELETE FROM projet_jalons WHERE id = $1 AND projet_id = $2', [jalonId, id]);
        res.json({ message: 'Jalon supprimé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// PLANNING / GROUPES DE TÂCHES
// ============================================

const getGroupesTaches = async (req, res) => {
    try {
        const { id } = req.params;
        const groupes = await pgDb.all('SELECT * FROM projet_groupes_taches WHERE projet_id = $1 ORDER BY ordre', [id]);
        res.json(groupes);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterGroupeTaches = async (req, res) => {
    try {
        const { id } = req.params;
        const { titre, couleur } = req.body;
        if (!titre) return res.status(400).json({ error: 'Titre requis' });
        const result = await pgDb.run(
            `INSERT INTO projet_groupes_taches (projet_id, titre, couleur) VALUES ($1, $2, $3)`,
            [id, titre, couleur || '#e2e8f0']
        );
        res.status(201).json({ id: result.lastID });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerGroupeTaches = async (req, res) => {
    try {
        const { id, groupeId } = req.params;
        { const m = await require('./synchro-applicatif').verrou(pgDb, 'projet_groupes_taches', groupeId); if (m) return res.status(409).json({ error: m }); }
        await pgDb.run('UPDATE projet_taches SET groupe_id = NULL WHERE groupe_id = $1 AND projet_id = $2', [groupeId, id]);
        await pgDb.run('DELETE FROM projet_groupes_taches WHERE id = $1 AND projet_id = $2', [groupeId, id]);
        res.json({ message: 'Groupe supprimé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// FAVORIS
// ============================================

const getFavoris = async (req, res) => {
    try {
        const username = req.user.username;
        const favoris = await pgDb.all('SELECT projet_id FROM projet_favoris WHERE username = $1', [username]);
        res.json(favoris.map(f => f.projet_id));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterFavori = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        await pgDb.run('INSERT INTO projet_favoris (projet_id, username) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, username]);
        res.json({ message: 'Favori ajouté' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerFavori = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        await pgDb.run('DELETE FROM projet_favoris WHERE projet_id = $1 AND username = $2', [id, username]);
        res.json({ message: 'Favori retiré' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterFavoriBody = async (req, res) => {
    try {
        const { projet_id } = req.body;
        const username = req.user.username;
        await pgDb.run('INSERT INTO projet_favoris (projet_id, username) VALUES ($1, $2) ON CONFLICT DO NOTHING', [projet_id, username]);
        res.json({ message: 'Favori ajouté' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerFavoriBody = async (req, res) => {
    try {
        const { projet_id } = req.body;
        const username = req.user.username;
        await pgDb.run('DELETE FROM projet_favoris WHERE projet_id = $1 AND username = $2', [projet_id, username]);
        res.json({ message: 'Favori retiré' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// DÉPENDANCES
// ============================================

const getDependances = async (req, res) => {
    try {
        const { id } = req.params;
        const deps = await pgDb.all('SELECT * FROM projet_dependances WHERE projet_id = $1', [id]);
        // Enrichir avec les titres
        const taches = await pgDb.all('SELECT id, titre FROM projet_taches WHERE projet_id = $1', [id]);
        const jalons = await pgDb.all('SELECT id, titre FROM projet_jalons WHERE projet_id = $1', [id]);
        const lookup = {};
        for (const t of taches) { lookup[`tache_${t.id}`] = t.titre; }
        for (const j of jalons) { lookup[`jalon_${j.id}`] = j.titre; }
        const result = deps.map(d => ({
            ...d,
            source_label: lookup[`${d.source_type}_${d.source_id}`] || '?',
            depend_label: lookup[`${d.depend_type}_${d.depend_id}`] || '?'
        }));
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterDependance = async (req, res) => {
    try {
        const { id } = req.params;
        const { source_type, source_id, depend_type, depend_id } = req.body;
        if (!source_type || !source_id || !depend_type || !depend_id) {
            return res.status(400).json({ error: 'source_type, source_id, depend_type, depend_id requis' });
        }
        if (source_type === depend_type && source_id === depend_id) {
            return res.status(400).json({ error: 'Une tâche ne peut pas dépendre d\'elle-même' });
        }
        // Vérifier que les entités existent
        if (source_type === 'tache') {
            const e = await pgDb.get('SELECT id FROM projet_taches WHERE id = $1 AND projet_id = $2', [source_id, id]);
            if (!e) return res.status(404).json({ error: 'Tâche source introuvable' });
        } else {
            const e = await pgDb.get('SELECT id FROM projet_jalons WHERE id = $1 AND projet_id = $2', [source_id, id]);
            if (!e) return res.status(404).json({ error: 'Jalon source introuvable' });
        }
        if (depend_type === 'tache') {
            const e = await pgDb.get('SELECT id FROM projet_taches WHERE id = $1 AND projet_id = $2', [depend_id, id]);
            if (!e) return res.status(404).json({ error: 'Tâche dépendance introuvable' });
        } else {
            const e = await pgDb.get('SELECT id FROM projet_jalons WHERE id = $1 AND projet_id = $2', [depend_id, id]);
            if (!e) return res.status(404).json({ error: 'Jalon dépendance introuvable' });
        }
        await pgDb.run(
            'INSERT INTO projet_dependances (projet_id, source_type, source_id, depend_type, depend_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
            [id, source_type, source_id, depend_type, depend_id]
        );
        res.status(201).json({ message: 'Dépendance ajoutée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerDependance = async (req, res) => {
    try {
        const { id, depId } = req.params;
        await pgDb.run('DELETE FROM projet_dependances WHERE id = $1 AND projet_id = $2', [depId, id]);
        res.json({ message: 'Dépendance supprimée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const verifierDependances = async (req, res) => {
    try {
        const { id } = req.params;
        const deps = await pgDb.all('SELECT * FROM projet_dependances WHERE projet_id = $1', [id]);
        const taches = await pgDb.all('SELECT * FROM projet_taches WHERE projet_id = $1', [id]);
        const jalons = await pgDb.all('SELECT * FROM projet_jalons WHERE projet_id = $1', [id]);
        const alerts = [];

        for (const d of deps) {
            // Trouver la source (ce qui dépend)
            let source = null;
            if (d.source_type === 'tache') source = taches.find(t => t.id === d.source_id);
            else source = jalons.find(j => j.id === d.source_id);
            let depend = null;
            if (d.depend_type === 'tache') depend = taches.find(t => t.id === d.depend_id);
            else depend = jalons.find(j => j.id === d.depend_id);

            if (!source || !depend) continue;

            if (d.depend_type === 'tache' && depend.statut !== 'terminee') {
                alerts.push({
                    message: `"${source.titre || source.titre}" dépend de "${depend.titre || depend.titre}" qui n'est pas terminée`,
                    source: `${d.source_type}_${d.source_id}`,
                    severity: 'warning'
                });
                if (source.date_debut && depend.date_fin && new Date(source.date_debut) < new Date(depend.date_fin)) {
                    alerts.push({
                        message: `"${source.titre}" commence avant la fin de "${depend.titre}" (${new Date(depend.date_fin).toLocaleDateString('fr-FR')})`,
                        source: `${d.source_type}_${d.source_id}`,
                        severity: 'error'
                    });
                }
            }
            if (d.depend_type === 'jalon' && !depend.atteint) {
                alerts.push({
                    message: `"${source.titre || source.titre}" dépend du jalon "${depend.titre}" qui n'est pas atteint`,
                    source: `${d.source_type}_${d.source_id}`,
                    severity: 'warning'
                });
            }
        }
        res.json({ dependances: deps, alertes: alerts });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// PROJET - Attendus documentaires par projet
// ============================================

const getAttendus = async (req, res) => {
    try {
        const { id } = req.params;
        const globaux = await pgDb.all('SELECT * FROM projet_types_documentaires ORDER BY ordre');
        const projetAttendus = await pgDb.all('SELECT * FROM projet_attendus WHERE projet_id = $1', [id]);
        const result = globaux.map(g => {
            const pa = projetAttendus.find(a => a.type_code === g.code);
            return {
                ...g,
                attendu_pour_ce_projet: pa ? 1 : 0,
                obligatoire_projet: pa ? pa.obligatoire : 0,
                phase_projet: pa ? pa.phase_concernee : g.phase_concernee
            };
        });
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const setAttendus = async (req, res) => {
    try {
        const { id } = req.params;
        const { attendus } = req.body;
        if (!Array.isArray(attendus)) return res.status(400).json({ error: 'attendus requis' });
        await pgDb.run('DELETE FROM projet_attendus WHERE projet_id = $1', [id]);
        for (const a of attendus) {
            await pgDb.run(
                'INSERT INTO projet_attendus (projet_id, type_code, obligatoire, phase_concernee) VALUES ($1, $2, $3, $4)',
                [id, a.code, a.obligatoire ? 1 : 0, a.phase_concernee || null]
            );
        }
        res.json({ message: 'Attendus mis à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// COMITÉS
// ============================================

const getComites = async (req, res) => {
    try {
        const { id } = req.params;
        const comites = await pgDb.all('SELECT * FROM projet_comites WHERE projet_id = $1 ORDER BY date_creation', [id]);
        for (const c of comites) {
            c.membres = await pgDb.all('SELECT * FROM projet_comites_membres WHERE comite_id = $1 ORDER BY nom', [c.id]);
            // Add linked meetings
            const liens = await pgDb.all('SELECT reunion_id FROM projet_reunions WHERE projet_id = $1 AND comite_id = $2', [id, c.id]);
            if (liens.length > 0) {
                const ids = liens.map(l => l.reunion_id);
                // Use hub_rencontres schema for meetings
                const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
                c.reunions = await pgDb.all(`SELECT id, titre, date_reunion FROM hub_rencontres.rencontres_reunions WHERE id IN (${placeholders}) ORDER BY date_reunion DESC`, ids);
            } else {
                c.reunions = [];
            }
        }
        res.json(comites);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterComite = async (req, res) => {
    try {
        const { id } = req.params;
        const { nom, role, frequence, responsable_username } = req.body;
        if (!nom) return res.status(400).json({ error: 'Nom requis' });
        const result = await pgDb.run(
            'INSERT INTO projet_comites (projet_id, nom, role, frequence, responsable_username) VALUES ($1, $2, $3, $4, $5)',
            [id, nom, role || null, frequence || null, responsable_username || null]
        );
        res.status(201).json({ id: result.lastID });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const updateComite = async (req, res) => {
    try {
        const { id, comiteId } = req.params;
        { const m = await require('./synchro-applicatif').verrou(pgDb, 'projet_comites', comiteId); if (m) return res.status(409).json({ error: m }); }
        const { nom, role, frequence, responsable_username } = req.body;
        await pgDb.run(
            'UPDATE projet_comites SET nom = COALESCE($1, nom), role = COALESCE($2, role), frequence = COALESCE($3, frequence), responsable_username = COALESCE($4, responsable_username) WHERE id = $5 AND projet_id = $6',
            [nom, role, frequence, responsable_username, comiteId, id]
        );
        res.json({ message: 'Comité mis à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerComite = async (req, res) => {
    try {
        const { id, comiteId } = req.params;
        { const m = await require('./synchro-applicatif').verrou(pgDb, 'projet_comites', comiteId); if (m) return res.status(409).json({ error: m }); }
        await pgDb.run('DELETE FROM projet_comites WHERE id = $1 AND projet_id = $2', [comiteId, id]);
        res.json({ message: 'Comité supprimé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterMembreComite = async (req, res) => {
    try {
        const { id, comiteId } = req.params;
        const { prenom, nom, email, societe, fonction, telephone, ad_username, role } = req.body;
        if (!nom) return res.status(400).json({ error: 'Nom requis' });
        const result = await pgDb.run(
            'INSERT INTO projet_comites_membres (comite_id, prenom, nom, email, societe, fonction, telephone, ad_username, role) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
            [comiteId, prenom || null, nom, email || null, societe || null, fonction || null, telephone || null, ad_username || null, role || null]
        );
        res.status(201).json({ id: result.lastID });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerMembreComite = async (req, res) => {
    try {
        const { id, comiteId, membreId } = req.params;
        { const m = await require('./synchro-applicatif').verrou(pgDb, 'projet_comites_membres', membreId); if (m) return res.status(409).json({ error: m }); }
        await pgDb.run('DELETE FROM projet_comites_membres WHERE id = $1 AND comite_id = $2', [membreId, comiteId]);
        res.json({ message: 'Membre supprimé' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// ÉTAPES PROJET
// ============================================

const ETAPES_PAR_DEFAUT = ['idee','demande_initiale','etude_dsi','arbitrage','planification','en_cours','en_recette','en_cloture','cloture'];

const getEtapes = async (req, res) => {
    try {
        const { id } = req.params;
        const etapes = await pgDb.all('SELECT * FROM projet_etapes WHERE projet_id = $1 ORDER BY ordre', [id]);
        if (etapes.length === 0) {
            for (let i = 0; i < ETAPES_PAR_DEFAUT.length; i++) {
                await pgDb.run(
                    'INSERT INTO projet_etapes (projet_id, etape, actif, ordre) VALUES ($1, $2, 1, $3) ON CONFLICT DO NOTHING',
                    [id, ETAPES_PAR_DEFAUT[i], i]
                );
            }
            const etapes = await pgDb.all('SELECT * FROM projet_etapes WHERE projet_id = $1 ORDER BY ordre', [id]);
            return res.json(etapes);
        }
        res.json(etapes);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const toggleEtape = async (req, res) => {
    try {
        const { id } = req.params;
        const { etape, actif } = req.body;
        if (!etape) return res.status(400).json({ error: 'etape requis' });
        await pgDb.run(
            'INSERT INTO projet_etapes (projet_id, etape, actif, ordre) VALUES ($1, $2, $3, $4) ON CONFLICT (projet_id, etape) DO UPDATE SET actif = $3',
            [id, etape, actif ? 1 : 0, ETAPES_PAR_DEFAUT.indexOf(etape)]
        );
        res.json({ message: 'Étape mise à jour' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// APPLICATIONS
// ============================================

const getApplications = async (req, res) => {
    try {
        const { id } = req.params;
        const apps = await pgDb.all(
            `SELECT pa.*, ma.name as app_name, ma.url as app_url, ma.icon as app_icon
             FROM projet_applications pa
             LEFT JOIN magapp.apps ma ON ma.id = pa.app_id
             WHERE pa.projet_id = $1
             ORDER BY ma.name`,
            [id]
        );
        res.json(apps);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const ajouterApplication = async (req, res) => {
    try {
        const { id } = req.params;
        const { app_id } = req.body;
        if (!app_id) return res.status(400).json({ error: 'app_id requis' });
        await pgDb.run(
            'INSERT INTO projet_applications (projet_id, app_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [id, app_id]
        );
        res.status(201).json({ message: 'Application liée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const supprimerApplication = async (req, res) => {
    try {
        const { id, appId } = req.params;
        await pgDb.run('DELETE FROM projet_applications WHERE projet_id = $1 AND app_id = $2', [id, appId]);
        res.json({ message: 'Application déliée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const searchApps = async (req, res) => {
    try {
        const q = req.query.q || '';
        if (q.length < 2) return res.json([]);
        const apps = await pgDb.all(
            'SELECT id, name, url, icon FROM magapp.apps WHERE LOWER(name) LIKE $1 ORDER BY name LIMIT 20',
            [`%${q.toLowerCase()}%`]
        );
        res.json(apps);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getCompteurs = async (req, res) => {
    try {
        const { id } = req.params;
        const counts = await pgDb.get(`
            SELECT
                (SELECT COUNT(*) FROM projet_taches_standalone WHERE projet_id = $1 AND statut != 'terminee') +
                (SELECT COUNT(*) FROM hub_rencontres.revue_taches WHERE projet_id = $1 AND statut != 'terminee') +
                (SELECT COALESCE(COUNT(*), 0)
                 FROM projet_reunions pr
                 JOIN hub_rencontres.rencontres_reunions rr ON rr.id = pr.reunion_id
                 CROSS JOIN LATERAL jsonb_array_elements(
                     CASE WHEN rr.liste_taches IS NOT NULL AND rr.liste_taches != ''
                          THEN rr.liste_taches::jsonb ELSE '[]'::jsonb END
                 ) AS t
                 WHERE pr.projet_id = $1
                   AND (t->>'statut' IS NULL OR t->>'statut' != 'terminee')) as taches_actives,
                (SELECT COUNT(*) FROM projet_documents WHERE projet_id = $1 AND (type_vrac IS NULL OR type_vrac = 0)) as documents,
                (SELECT COUNT(*) FROM projet_reunions WHERE projet_id = $1) as reunions,
                (SELECT COUNT(*) FROM projet_journal WHERE projet_id = $1) as journal,
                (SELECT COUNT(*) FROM projet_indicateurs WHERE projet_id = $1) as indicateurs
        `, [id]);
        res.json(counts);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// MINI-PROJET
// ============================================

const toggleMiniProjet = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        const isAdmin = isSuperAdmin(req.user);
        const isPMO = await estPMO(username);
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        const canToggle = isAdmin || isPMO || projet.chef_projet_username === username || projet.created_by_username === username;
        if (!canToggle) return res.status(403).json({ error: 'Accès refusé' });
        const newVal = !projet.is_mini_projet;
        await pgDb.run(`UPDATE projets SET is_mini_projet = $1, date_modification = CURRENT_TIMESTAMP WHERE id = $2`, [newVal, id]);
        await ajouterJournal(id, 'modification', `Projet ${newVal ? 'converti en mini-projet' : 'reconverti en projet standard'}`, null, username);
        res.json({ is_mini_projet: newVal });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Bascule « regroupement de projets » (sans phase, avancement ni clôture propres)
const toggleRegroupement = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        const autorise = isSuperAdmin(req.user) || req.user.role === 'admin' || await estPMO(username)
            || projet.chef_projet_username === username || projet.created_by_username === username;
        if (!autorise) return res.status(403).json({ error: 'Accès refusé' });
        if (projet.date_archivage) return res.status(400).json({ error: 'Projet archivé : désarchivez-le d’abord.' });
        const valeur = !projet.est_regroupement;
        await pgDb.run(`UPDATE projets SET est_regroupement = $1, is_mini_projet = CASE WHEN $1 THEN FALSE ELSE is_mini_projet END, date_modification = CURRENT_TIMESTAMP WHERE id = $2`, [valeur, id]);
        await ajouterJournal(id, 'modification', valeur ? 'Projet défini comme regroupement de projets' : 'Le projet n’est plus un regroupement', null, username);
        res.json({ est_regroupement: valeur });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Marque « vibecoding » d'un projet
const toggleVibecoding = async (req, res) => {
    try {
        const { id } = req.params;
        const username = req.user.username;
        const projet = await pgDb.get('SELECT * FROM projets WHERE id = $1', [id]);
        if (!projet) return res.status(404).json({ error: 'Projet non trouvé' });
        const droits = await droitsWorkflow(req.user, projet);
        if (!droits.est_pmo && !droits.est_cp && projet.created_by_username !== username) return res.status(403).json({ error: 'Accès refusé' });
        const valeur = !projet.est_vibecoding;
        await pgDb.run('UPDATE projets SET est_vibecoding = $1, date_modification = CURRENT_TIMESTAMP WHERE id = $2', [valeur, id]);
        await ajouterJournal(id, 'modification', valeur ? 'Projet marqué « vibecoding »' : 'Marque « vibecoding » retirée', null, username);
        res.json({ est_vibecoding: valeur });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// PMO AGENTS
// ============================================

const getPmoAgents = async (req, res) => {
    try {
        const pmoUsername = req.query.pmo_username || req.user.username;
        const assignments = await pgDb.all(
            `SELECT * FROM projets.pmo_assignments WHERE LOWER(pmo_username) = LOWER($1) ORDER BY created_at DESC`,
            [pmoUsername]
        );
        res.json(assignments);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const addPmoAgent = async (req, res) => {
    try {
        const pmoUsername = req.query.pmo_username || req.user.username;
        const { agent_username, service_code, secteur_code, direction_code } = req.body;
        if (!agent_username && !service_code && !secteur_code && !direction_code) {
            return res.status(400).json({ error: 'Au moins un type d\'assignation requis' });
        }
        const result = await pgDb.run(
            `INSERT INTO projets.pmo_assignments (pmo_username, agent_username, service_code, secteur_code, direction_code) VALUES ($1, $2, $3, $4, $5)`,
            [pmoUsername, agent_username || null, service_code || null, secteur_code || null, direction_code || null]
        );
        res.status(201).json({ id: result.lastID, message: 'Agent assigné' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const removePmoAgent = async (req, res) => {
    try {
        const { assignmentId } = req.params;
        await pgDb.run(`DELETE FROM projets.pmo_assignments WHERE id = $1`, [assignmentId]);
        res.json({ message: 'Assignation supprimée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const getOrgUnits = async (req, res) => {
    try {
        const rows = await pgDb.all(`
            SELECT
                "DIRECTION" as direction_code, "DIRECTION_L" as direction_label,
                "SERVICE" as service_code, "SERVICE_L" as service_label,
                "SECTEUR" as secteur_code, "SECTEUR_L" as secteur_label
            FROM oracle.rh_siim_organigramme
            WHERE "DIRECTION" IS NOT NULL AND "DIRECTION" != ''
            ORDER BY "DIRECTION_L", "SERVICE_L", "SECTEUR_L"
        `);
        // Build deduplicated hierarchy
        const directions = new Map(), services = new Map(), secteurs = new Map();
        for (const r of rows) {
            if (r.direction_code && !directions.has(r.direction_code))
                directions.set(r.direction_code, { code: r.direction_code, label: r.direction_label || r.direction_code });
            if (r.service_code && !services.has(r.service_code))
                services.set(r.service_code, { code: r.service_code, label: r.service_label || r.service_code, direction_code: r.direction_code });
            if (r.secteur_code && !secteurs.has(r.secteur_code))
                secteurs.set(r.secteur_code, { code: r.secteur_code, label: r.secteur_label || r.secteur_code, service_code: r.service_code });
        }
        res.json({
            directions: Array.from(directions.values()),
            services: Array.from(services.values()),
            secteurs: Array.from(secteurs.values())
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// USER → SERVICES AUTORISÉS
// ============================================

const getUserServices = async (req, res) => {
    try {
        const rows = await pgDb.all(`
            SELECT DISTINCT "SERVICE" as code, "SERVICE_L" as label
            FROM oracle.rh_siim_organigramme
            WHERE "SERVICE" IS NOT NULL AND "SERVICE" != ''
              AND "DIRECTION" IN (SELECT "DIRECTION" FROM oracle.rh_siim_organigramme WHERE "SERVICE" = 'BF1')
            ORDER BY "SERVICE_L"
        `);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const batchUpdateServicePilote = async (req, res) => {
    try {
        // Mise à jour du service_pilote des projets existants à partir de chef_projet_services
        const projects = await pgDb.all(`
            SELECT id, code, chef_projet_username, service_pilote
            FROM projets
            WHERE chef_projet_username IS NOT NULL
        `);
        let updated = 0;
        for (const p of projects) {
            const cpSvcs = await pgDb.all(
                `SELECT service_code FROM projets.chef_projet_services WHERE LOWER(chef_projet_username) = LOWER($1) AND service_code IS NOT NULL`,
                [p.chef_projet_username]
            );
            if (cpSvcs.length === 1 && cpSvcs[0].service_code !== p.service_pilote) {
                await pgDb.run(
                    `UPDATE projets.projets SET service_pilote = $1, date_modification = CURRENT_TIMESTAMP WHERE id = $2`,
                    [cpSvcs[0].service_code, p.id]
                );
                updated++;
            }
        }
        res.json({ message: `${updated} projet(s) mis à jour` });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// CHEFS DE PROJET → SERVICES
// ============================================

const listChefsProjets = async (req, res) => {
    try {
        const rows = await pgDb.all(`
            SELECT cps.*, u.displayName
            FROM projets.chef_projet_services cps
            LEFT JOIN hub.users u ON LOWER(u.username) = LOWER(cps.chef_projet_username)
            ORDER BY cps.chef_projet_username, cps.service_code NULLS FIRST
        `);
        // Group by chef de projet
        const chefs = new Map();
        for (const r of rows) {
            if (!chefs.has(r.chef_projet_username)) {
                chefs.set(r.chef_projet_username, {
                    chef_projet_username: r.chef_projet_username,
                    displayName: r.displayName || null,
                    services: []
                });
            }
            if (r.service_code) {
                chefs.get(r.chef_projet_username).services.push({
                    id: r.id,
                    service_code: r.service_code,
                    created_at: r.created_at
                });
            }
        }
        res.json(Array.from(chefs.values()));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const registerChefProjet = async (req, res) => {
    try {
        const { chef_projet_username } = req.body;
        if (!chef_projet_username) {
            return res.status(400).json({ error: 'chef_projet_username requis' });
        }
        const result = await pgDb.run(
            `INSERT INTO projets.chef_projet_services (chef_projet_username, service_code) VALUES ($1, NULL)`,
            [chef_projet_username]
        );
        res.status(201).json({ id: result.lastID, message: 'Chef de projet enregistré' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const addChefProjetService = async (req, res) => {
    try {
        const { chef_projet_username, service_code } = req.body;
        if (!chef_projet_username || !service_code) {
            return res.status(400).json({ error: 'chef_projet_username et service_code requis' });
        }
        const result = await pgDb.run(
            `INSERT INTO projets.chef_projet_services (chef_projet_username, service_code) VALUES ($1, $2)`,
            [chef_projet_username, service_code]
        );
        res.status(201).json({ id: result.lastID, message: 'Service assigné au chef de projet' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const removeChefProjetService = async (req, res) => {
    try {
        const { id } = req.params;
        await pgDb.run(`DELETE FROM projets.chef_projet_services WHERE id = $1`, [id]);
        res.json({ message: 'Assignation supprimée' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ============================================
// EXPLORATEUR DE DOCUMENTS (dossiers/sous-dossiers, typage libre)
// ============================================
// Calqué sur le module Documents de l'appli "mandat" (C:\dev\mandat\backend\modules\
// documents) : navigation par dossiers, glisser-déposer (fichiers ou dossier entier),
// dépôt d'un .zip qui recrée l'arborescence, renommage, versions automatiques par nom
// de fichier, métadonnées libres définies par projet, aperçus intégrés (pdf/image côté
// front direct ; .msg/.docx/.xlsx/.pptx via ces routes).
//
// AJOUTÉ À CÔTÉ de projet_documents/projet_versions_document existants (colonnes
// folder_id/metadata/display_name/deleted_at ajoutées en ALTER, jamais en remplacement)
// : un document créé par l'ANCIEN système (onglets Documents/Contractuels/Vrac) reste
// visible ici, à la racine (folder_id NULL) — rien n'est supprimé ni migré de force.
// Nouveau document créé ici : type_documentaire = 'documentation_en_vrac' (catégorie
// générique déjà utilisée par le dépôt en vrac existant), son vrai "type" vit dans les
// métadonnées libres (projet_metadata_fields), pas dans l'ancien champ figé.

const EXPLORER_DOC_TYPE = 'documentation_en_vrac';

// Documents envoyés par une application rattachée (contrat « projet ↔ Hub » § 5) : la source reste l'application,
// ils sont en LECTURE SEULE dans le Hub (ni renommage, ni déplacement, ni suppression, ni nouvelle version manuelle).
const MSG_DOC_APPLICATION = 'Document envoyé par l’application rattachée au projet : lecture seule dans le Hub. Modifiez-le dans l’application, qui en enverra une nouvelle version.';
async function docApplication(docId, projetId) {
    const d = await pgDb.get(`SELECT metadata FROM projets.projet_documents WHERE id = $1${projetId ? ' AND projet_id = $2' : ''}`, projetId ? [docId, projetId] : [docId]);
    return !!d && d.metadata?.source === 'application';
}

function explorerBaseName(originalName) {
    const ext = path.extname(originalName);
    return ext ? originalName.slice(0, -ext.length) : originalName;
}

async function explorerFindOrCreateFolder(projetId, parentId, nom, author) {
    const params = [projetId, nom];
    let clause = 'parent_id IS NULL';
    if (parentId) { params.push(parentId); clause = `parent_id = $${params.length}`; }
    const existing = await pgDb.get(
        `SELECT * FROM projets.projet_folders WHERE projet_id = $1 AND nom = $2 AND ${clause}`,
        params
    );
    if (existing) return existing;
    return pgDb.get(
        `INSERT INTO projets.projet_folders (projet_id, parent_id, nom, created_by) VALUES ($1, $2, $3, $4) RETURNING *`,
        [projetId, parentId || null, nom.trim(), author || null]
    );
}

/** Résout (en créant au besoin) la chaîne de sous-dossiers d'un chemin relatif
 * ("A/B/C") — partagé entre le dépôt de zip et le dépôt d'un dossier glissé-déposé.
 * `cache` (Map) doit être fourni par l'appelant et réutilisé sur tout un lot de fichiers. */
async function explorerResolveFolderPath(projetId, rootFolderId, dirParts, author, cache) {
    let currentPath = '';
    let parentId = rootFolderId;
    for (const part of dirParts) {
        currentPath = currentPath ? `${currentPath}/${part}` : part;
        if (cache.has(currentPath)) { parentId = cache.get(currentPath); continue; }
        const folder = await explorerFindOrCreateFolder(projetId, parentId, part, author);
        cache.set(currentPath, folder.id);
        parentId = folder.id;
    }
    return parentId;
}

/** Dépose un fichier — si un document actif du même nom existe déjà dans le même
 * dossier, ce dépôt en devient une NOUVELLE VERSION (l'ancienne reste archivée dans
 * projet_versions_document, son fichier jamais supprimé) plutôt qu'un second document. */
async function explorerCreateDocument({ projetId, folderId, file, originalName, author }) {
    const folderClause = folderId ? `folder_id = $2` : `folder_id IS NULL`;
    const params = folderId ? [projetId, folderId, originalName] : [projetId, originalName];
    const existing = await pgDb.get(
        `SELECT d.id, d.folder_id,
                (SELECT v.id FROM projets.projet_versions_document v WHERE v.document_id = d.id AND v.est_version_courante = 1) as current_version_id,
                (SELECT MAX(v.version::int) FROM projets.projet_versions_document v WHERE v.document_id = d.id AND v.version ~ '^\\d+$') as max_version
         FROM projets.projet_documents d
         WHERE d.projet_id = $1 AND ${folderClause} AND LOWER(d.display_name) = LOWER($${params.length})
           AND d.deleted_at IS NULL`,
        params
    );
    if (existing && await docApplication(existing.id)) throw new Error(`« ${originalName} » : ${MSG_DOC_APPLICATION}`);

    const saved = await storage.saveFile(MODULE, projetId, file);
    const newVersionNum = existing ? String((existing.max_version || 1) + 1) : '1';

    if (existing) {
        if (existing.current_version_id) {
            await pgDb.run(`UPDATE projets.projet_versions_document SET est_version_courante = 0 WHERE id = $1`, [existing.current_version_id]);
        }
        await pgDb.run(
            `INSERT INTO projets.projet_versions_document (document_id, version, fichier_nom, fichier_original, fichier_taille, fichier_type, est_version_courante, depose_par_username, file_path)
             VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8)`,
            [existing.id, newVersionNum, saved.filename, originalName, file.size, file.mimetype, author, saved.dbPath]
        );
        const document = await pgDb.get(`SELECT * FROM projets.projet_documents WHERE id = $1`, [existing.id]);
        return { document, isNewVersion: true };
    }

    const docResult = await pgDb.run(
        `INSERT INTO projets.projet_documents (projet_id, folder_id, type_documentaire, type_vrac, display_name, created_by_username)
         VALUES ($1, $2, $3, 1, $4, $5)`,
        [projetId, folderId || null, EXPLORER_DOC_TYPE, explorerBaseName(originalName), author]
    );
    const documentId = docResult.lastID;
    await pgDb.run(
        `INSERT INTO projets.projet_versions_document (document_id, version, fichier_nom, fichier_original, fichier_taille, fichier_type, est_version_courante, depose_par_username, file_path)
         VALUES ($1, '1', $2, $3, $4, $5, 1, $6, $7)`,
        [documentId, saved.filename, originalName, file.size, file.mimetype, author, saved.dbPath]
    );
    try {
        const docsService = require('../../shared/documents.service');
        await docsService.registerExternalUpload({
            module: 'projets', entityType: 'documentation', entityId: projetId,
            title: originalName, filename: saved.filename, originalName, mimetype: file.mimetype, size: file.size,
            storageRef: saved.dbPath, metadata: { projet_id: projetId, legacy_document_id: documentId }, uploadedBy: author,
        });
    } catch (e) { console.warn('[EXPLORER] hub_docs register failed:', e.message); }
    const document = await pgDb.get(`SELECT * FROM projets.projet_documents WHERE id = $1`, [documentId]);
    return { document, isNewVersion: false };
}

/** multer/busboy décode le nom de fichier en latin1 par défaut. */
function explorerFixFilename(name) {
    try { return Buffer.from(name, 'latin1').toString('utf8'); } catch { return name; }
}

const getExplorerFolders = async (req, res) => {
    try {
        const { id } = req.params;
        const rows = await pgDb.all(`SELECT * FROM projets.projet_folders WHERE projet_id = $1 ORDER BY nom ASC`, [id]);
        res.json(rows);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const createExplorerFolder = async (req, res) => {
    try {
        const { id } = req.params;
        const { nom, parent_id } = req.body || {};
        if (!nom || !nom.trim()) return res.status(400).json({ error: 'Nom de dossier requis' });
        const folder = await pgDb.get(
            `INSERT INTO projets.projet_folders (projet_id, parent_id, nom, created_by) VALUES ($1, $2, $3, $4) RETURNING *`,
            [id, parent_id || null, nom.trim(), req.user.username]
        );
        res.status(201).json(folder);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const getExplorerFolderPath = async (req, res) => {
    try {
        const chain = [];
        let current = req.params.folderId ? parseInt(req.params.folderId, 10) : null;
        while (current) {
            const folder = await pgDb.get(`SELECT id, nom, parent_id FROM projets.projet_folders WHERE id = $1`, [current]);
            if (!folder) break;
            chain.unshift({ id: folder.id, nom: folder.nom });
            current = folder.parent_id;
        }
        res.json(chain);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const deleteExplorerFolder = async (req, res) => {
    try {
        const { id, folderId } = req.params;
        const owned = await pgDb.get(`SELECT id FROM projets.projet_folders WHERE id = $1 AND projet_id = $2`, [folderId, id]);
        if (!owned) return res.status(404).json({ error: 'Dossier introuvable' });
        const docsApp = await pgDb.get(
            `WITH RECURSIVE sub AS (
                 SELECT id FROM projets.projet_folders WHERE id = $1
                 UNION ALL
                 SELECT f.id FROM projets.projet_folders f JOIN sub ON f.parent_id = sub.id
             )
             SELECT COUNT(*)::int AS n FROM projets.projet_documents
             WHERE folder_id IN (SELECT id FROM sub) AND deleted_at IS NULL AND metadata->>'source' = 'application'`,
            [folderId]
        );
        if (docsApp && docsApp.n > 0) return res.status(403).json({ error: `Ce dossier contient ${docsApp.n} document(s) envoyé(s) par l’application rattachée : il ne peut pas être supprimé depuis le Hub.` });

        // Sous-arbre complet (récursif) — fichiers à effacer du stockage avant de couper
        // la ligne (le ON DELETE CASCADE des FK nettoie folders/documents/versions en base).
        const versions = await pgDb.all(
            `WITH RECURSIVE sub AS (
                 SELECT id FROM projets.projet_folders WHERE id = $1
                 UNION ALL
                 SELECT f.id FROM projets.projet_folders f JOIN sub ON f.parent_id = sub.id
             )
             SELECT v.file_path FROM projets.projet_versions_document v
             JOIN projets.projet_documents d ON d.id = v.document_id
             WHERE d.folder_id IN (SELECT id FROM sub) AND v.file_path IS NOT NULL`,
            [folderId]
        );
        await pgDb.run(`DELETE FROM projets.projet_folders WHERE id = $1`, [folderId]);
        for (const v of versions) { try { await storage.deleteFile(v.file_path); } catch (e) {} }
        res.status(204).end();
    } catch (error) { res.status(500).json({ error: error.message }); }
};

/** Applique une métadonnée à TOUS les documents d'un dossier, y compris ses
 * sous-dossiers (récursif) — utilisé par la sélection multiple de l'explorateur
 * pour "typer" un dossier entier en un clic plutôt que document par document. */
const bulkSetFolderMetadata = async (req, res) => {
    try {
        const { id, folderId } = req.params;
        const { cle, valeur } = req.body || {};
        if (!cle) return res.status(400).json({ error: 'Champ (cle) requis' });
        const owned = await pgDb.get(`SELECT id FROM projets.projet_folders WHERE id = $1 AND projet_id = $2`, [folderId, id]);
        if (!owned) return res.status(404).json({ error: 'Dossier introuvable' });
        const patch = JSON.stringify({ [cle]: valeur || '' });
        const result = await pgDb.run(
            `WITH RECURSIVE sub AS (
                 SELECT id FROM projets.projet_folders WHERE id = $1
                 UNION ALL
                 SELECT f.id FROM projets.projet_folders f JOIN sub ON f.parent_id = sub.id
             )
             UPDATE projets.projet_documents
             SET metadata = metadata || $3::jsonb
             WHERE projet_id = $2 AND deleted_at IS NULL AND folder_id IN (SELECT id FROM sub)
               AND COALESCE(metadata->>'source', '') <> 'application'`,
            [folderId, id, patch]
        );
        res.json({ ok: true, updated: result.changes });
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const getExplorerDocuments = async (req, res) => {
    try {
        const { id } = req.params;
        const folderId = req.query.folder_id ? parseInt(req.query.folder_id, 10) : null;
        const clause = folderId ? 'd.folder_id = $2' : 'd.folder_id IS NULL';
        const params = folderId ? [id, folderId] : [id];
        const rows = await pgDb.all(
            `SELECT d.id, d.projet_id, d.folder_id, d.metadata, d.created_by_username, d.date_creation,
                    COALESCE(d.display_name, v.fichier_original) as display_name,
                    v.id as version_id, v.version, v.fichier_original as original_name, v.fichier_taille as size_bytes,
                    v.fichier_type as mime_type, v.depose_par_username as uploaded_by, v.date_depot as created_at,
                    v.file_missing,
                    (SELECT COUNT(*) FROM projets.projet_versions_document v2 WHERE v2.document_id = d.id) as version_count
             FROM projets.projet_documents d
             JOIN projets.projet_versions_document v ON v.document_id = d.id AND v.est_version_courante = 1
             WHERE d.projet_id = $1 AND ${clause} AND d.deleted_at IS NULL
             ORDER BY display_name ASC`,
            params
        );
        res.json(rows.map(r => ({ ...r, metadata: r.metadata || {} })));
    } catch (error) { res.status(500).json({ error: error.message }); }
};

/** Dépôt de fichiers — éventuellement avec un chemin relatif par fichier (`paths`,
 * tableau JSON parallèle à `files`) pour reconstituer l'arborescence d'un DOSSIER
 * glissé-déposé depuis l'explorateur du système d'exploitation. */
const uploadExplorerFiles = async (req, res) => {
    try {
        const { id } = req.params;
        if (!req.files?.length) return res.status(400).json({ error: 'Aucun fichier reçu' });
        const rootFolderId = req.body.folder_id ? parseInt(req.body.folder_id, 10) : null;
        const author = req.user.username;

        let paths = null;
        if (req.body.paths) {
            try {
                paths = JSON.parse(req.body.paths);
                if (!Array.isArray(paths) || paths.length !== req.files.length) paths = null;
            } catch { paths = null; }
        }

        const folderCache = new Map();
        const created = [];
        for (let i = 0; i < req.files.length; i++) {
            const file = req.files[i];
            let folderId = rootFolderId;
            let originalName = explorerFixFilename(file.originalname);

            if (paths) {
                const parts = String(paths[i] || '').split('/').filter(Boolean);
                const fileName = parts.pop();
                if (fileName) originalName = fileName;
                if (parts.length) folderId = await explorerResolveFolderPath(id, rootFolderId, parts, author, folderCache);
            }

            const { document } = await explorerCreateDocument({ projetId: id, folderId, file, originalName, author });
            created.push(document);
        }
        res.status(201).json(created);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

/** Dépôt d'un .zip : recrée l'arborescence de dossiers, un document par fichier. */
const uploadExplorerZip = async (req, res) => {
    try {
        const { id } = req.params;
        if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
        const rootFolderId = req.body.folder_id ? parseInt(req.body.folder_id, 10) : null;
        const author = req.user.username;

        const AdmZip = require('adm-zip');
        let zip;
        try { zip = new AdmZip(req.file.buffer); }
        catch (err) { return res.status(400).json({ error: `Zip invalide : ${err.message}` }); }

        const folderCache = new Map();
        const created = [];
        const entries = zip.getEntries().filter(e => !e.isDirectory);
        for (const entry of entries) {
            const parts = entry.entryName.split('/').filter(Boolean);
            const fileName = parts.pop();
            if (!fileName) continue;
            const folderId = await explorerResolveFolderPath(id, rootFolderId, parts, author, folderCache);
            const buffer = entry.getData();
            const { document } = await explorerCreateDocument({
                projetId: id, folderId, author, originalName: fileName,
                file: { buffer, size: buffer.length, mimetype: null, originalname: fileName },
            });
            created.push(document);
        }
        res.status(201).json({ created: created.length, documents: created });
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const patchExplorerDocument = async (req, res) => {
    try {
        const { id, docId } = req.params;
        const { display_name, metadata, folder_id } = req.body || {};
        if (await docApplication(docId, id)) return res.status(403).json({ error: MSG_DOC_APPLICATION });
        const sets = []; const params = [];
        if (display_name !== undefined) { params.push(display_name.trim()); sets.push(`display_name = $${params.length}`); }
        if (metadata !== undefined) { params.push(JSON.stringify(metadata)); sets.push(`metadata = $${params.length}::jsonb`); }
        if (folder_id !== undefined) { params.push(folder_id || null); sets.push(`folder_id = $${params.length}`); }
        if (!sets.length) {
            const row = await pgDb.get(`SELECT * FROM projets.projet_documents WHERE id = $1 AND projet_id = $2`, [docId, id]);
            return res.json(row);
        }
        params.push(docId, id);
        const row = await pgDb.get(
            `UPDATE projets.projet_documents SET ${sets.join(', ')} WHERE id = $${params.length - 1} AND projet_id = $${params.length} RETURNING *`,
            params
        );
        if (!row) return res.status(404).json({ error: 'Document introuvable' });
        res.json(row);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const listExplorerVersions = async (req, res) => {
    try {
        const { id, docId } = req.params;
        const doc = await pgDb.get(`SELECT id FROM projets.projet_documents WHERE id = $1 AND projet_id = $2`, [docId, id]);
        if (!doc) return res.status(404).json({ error: 'Document introuvable' });
        const rows = await pgDb.all(
            `SELECT * FROM projets.projet_versions_document WHERE document_id = $1 ORDER BY id DESC`,
            [docId]
        );
        res.json(rows);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const deleteExplorerDocument = async (req, res) => {
    try {
        const { id, docId } = req.params;
        if (await docApplication(docId, id)) return res.status(403).json({ error: MSG_DOC_APPLICATION });
        const row = await pgDb.get(
            `UPDATE projets.projet_documents SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $1
             WHERE id = $2 AND projet_id = $3 AND deleted_at IS NULL RETURNING *`,
            [req.user.username, docId, id]
        );
        if (!row) return res.status(404).json({ error: 'Document introuvable' });
        res.status(204).end();
    } catch (error) { res.status(500).json({ error: error.message }); }
};

/** Charge la version courante d'un document accessible (pas de contrôle d'appartenance
 * fin ici : même périmètre d'accès que le reste du module projets, cf. authenticateJWT). */
async function loadExplorerFile(docId) {
    const row = await pgDb.get(
        `SELECT v.*, d.projet_id FROM projets.projet_versions_document v
         JOIN projets.projet_documents d ON d.id = v.document_id
         WHERE v.document_id = $1 AND v.est_version_courante = 1 AND d.deleted_at IS NULL`,
        [docId]
    );
    if (!row || !row.file_path) return null;
    const f = await storage.getFileForServe(row.file_path);
    if (!f) return null;
    return { row, ...f };
}

/** Copier/coller — duplique le fichier (version courante) d'un ou plusieurs documents
 * vers un dossier cible, comme de nouveaux documents indépendants (métadonnées
 * conservées, historique de versions repartant à '1' ; le document source n'est pas
 * modifié). Si le dossier cible contient déjà un document du même nom, le dépôt
 * devient une nouvelle version de celui-ci (même règle que pour un dépôt normal). */
const copyExplorerDocuments = async (req, res) => {
    try {
        const { id } = req.params;
        const { document_ids, folder_id } = req.body || {};
        if (!Array.isArray(document_ids) || !document_ids.length) return res.status(400).json({ error: 'document_ids requis' });
        if (folder_id) {
            const owned = await pgDb.get(`SELECT id FROM projets.projet_folders WHERE id = $1 AND projet_id = $2`, [folder_id, id]);
            if (!owned) return res.status(404).json({ error: 'Dossier de destination introuvable' });
        }
        const created = [];
        for (const docId of document_ids) {
            const source = await pgDb.get(`SELECT metadata FROM projets.projet_documents WHERE id = $1 AND projet_id = $2 AND deleted_at IS NULL`, [docId, id]);
            const loaded = await loadExplorerFile(docId);
            if (!source || !loaded) continue;
            const buffer = loaded.buffer || await fs.promises.readFile(loaded.absolutePath);
            const originalName = loaded.row.fichier_original;
            const file = { buffer, originalname: originalName, mimetype: loaded.row.fichier_type, size: loaded.row.fichier_taille };
            const { document } = await explorerCreateDocument({ projetId: id, folderId: folder_id || null, file, originalName, author: req.user.username });
            // Une copie d'un document envoyé par une application devient un document ordinaire du Hub (modifiable).
            const meta = { ...(source.metadata || {}) };
            if (meta.source === 'application') ['source', 'application', 'application_nom', 'chemin', 'categorie', 'sha256'].forEach(k => delete meta[k]);
            if (Object.keys(meta).length) {
                await pgDb.run(`UPDATE projets.projet_documents SET metadata = $1::jsonb WHERE id = $2`, [JSON.stringify(meta), document.id]);
            }
            created.push(document);
        }
        res.status(201).json(created);
    } catch (error) { res.status(500).json({ error: `Copie impossible : ${error.message}` }); }
};

const serveExplorerFile = async (req, res) => {
    try {
        const loaded = await loadExplorerFile(req.params.docId);
        if (!loaded) return res.status(404).json({ error: 'Fichier introuvable' });
        const disposition = req.query.download ? 'attachment' : 'inline';
        res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(loaded.row.fichier_original)}`);
        res.type(loaded.row.fichier_type || path.extname(loaded.row.fichier_original) || 'application/octet-stream');
        if (loaded.absolutePath) return res.sendFile(loaded.absolutePath);
        return res.send(loaded.buffer);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const serveExplorerVersionFile = async (req, res) => {
    try {
        const version = await pgDb.get(`SELECT * FROM projets.projet_versions_document WHERE id = $1`, [req.params.versionId]);
        if (!version || !version.file_path) return res.status(404).json({ error: 'Version introuvable' });
        const f = await storage.getFileForServe(version.file_path);
        if (!f) return res.status(404).json({ error: 'Fichier introuvable' });
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`v${version.version}_${version.fichier_original}`)}`);
        res.type(version.fichier_type || path.extname(version.fichier_original) || 'application/octet-stream');
        if (f.absolutePath) return res.sendFile(f.absolutePath);
        return res.send(f.buffer);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const previewExplorerMsg = async (req, res) => {
    try {
        const loaded = await loadExplorerFile(req.params.docId);
        if (!loaded) return res.status(404).json({ error: 'Fichier introuvable' });
        const { parseEmailBuffer } = require('../../shared/msg_parser');
        const buffer = loaded.buffer || fs.readFileSync(loaded.absolutePath);
        res.json(await parseEmailBuffer(buffer, loaded.row.fichier_original, loaded.row.fichier_type));
    } catch (error) { res.status(500).json({ error: `Lecture du message impossible : ${error.message}` }); }
};

const previewExplorerMsgAttachment = async (req, res) => {
    try {
        const loaded = await loadExplorerFile(req.params.docId);
        if (!loaded) return res.status(404).json({ error: 'Fichier introuvable' });
        const { extractEmailAttachment } = require('../../shared/msg_parser');
        const buffer = loaded.buffer || fs.readFileSync(loaded.absolutePath);
        const att = await extractEmailAttachment(buffer, loaded.row.fichier_original, loaded.row.fichier_type, parseInt(req.params.idx, 10));
        if (!att) return res.status(404).json({ error: 'Pièce jointe introuvable' });
        const disposition = req.query.download ? 'attachment' : 'inline';
        res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(att.fileName)}`);
        res.type(path.extname(att.fileName) || 'application/octet-stream');
        res.send(Buffer.from(att.content));
    } catch (error) { res.status(500).json({ error: `Extraction impossible : ${error.message}` }); }
};

const previewExplorerDocx = async (req, res) => {
    try {
        const loaded = await loadExplorerFile(req.params.docId);
        if (!loaded) return res.status(404).json({ error: 'Fichier introuvable' });
        const officePreview = require('../../shared/office_preview');
        const buffer = loaded.buffer || fs.readFileSync(loaded.absolutePath);
        res.json(await officePreview.previewDocx(buffer));
    } catch (error) { res.status(500).json({ error: `Aperçu impossible : ${error.message}` }); }
};

// ONLYOFFICE_CALLBACK_URL (dédiée, distincte d'APP_BASE_URL) : le moteur et le
// backend sont conteneurs voisins sur le même réseau Docker (app-network) — on
// les fait se parler en direct, en HTTP interne, plutôt que de faire sortir ces
// appels par le domaine public HTTPS (dsihub.ivry.local), dont le certificat
// auto-signé n'est pas dans le magasin de confiance du conteneur OnlyOffice et
// ferait échouer le téléchargement (DEPTH_ZERO_SELF_SIGNED_CERT). APP_BASE_URL
// reste réservé aux liens PUBLICS (emails, tâches...), jamais réutilisé ici.
function sansPointFinalLocal(s) { return String(s || '').replace(/\/+$/, ''); }
function onlyofficeBackendUrl(req) {
    return sansPointFinalLocal(process.env.ONLYOFFICE_CALLBACK_URL || process.env.APP_BASE_URL || process.env.APP_URL || `${req.protocol}://${req.get('host')}`);
}

/** Config d'éditeur OnlyOffice (lecture seule) pour prévisualiser un .docx — repli
 * sur previewExplorerDocx (mammoth) côté front si OnlyOffice n'est pas configuré. */
const previewExplorerOnlyOffice = async (req, res) => {
    try {
        const onlyoffice = require('../../shared/onlyoffice');
        const cfg = await onlyoffice.getConfig();
        if (!cfg) return res.status(503).json({ error: 'OnlyOffice non configuré (voir /admin/infra)' });
        const loaded = await loadExplorerFile(req.params.docId);
        if (!loaded) return res.status(404).json({ error: 'Fichier introuvable' });

        // Le moteur OnlyOffice va chercher le document lui-même (requête serveur à
        // serveur) : l'URL doit donc être absolue et joignable PAR LE MOTEUR, pas
        // seulement par le navigateur de l'agent. On réutilise le jeton déjà validé
        // pour CETTE requête (header ou ?token=) plutôt que d'en émettre un nouveau.
        const rawToken = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim() || String(req.query.token || '');
        const fileUrl = `${onlyofficeBackendUrl(req)}/api/projets/explorateur/fichiers/${req.params.docId}/fichier?token=${encodeURIComponent(rawToken)}`;

        const built = onlyoffice.buildViewConfig(cfg, {
            cle: `projet-doc-${req.params.docId}-v${loaded.row.id}`,
            nom: loaded.row.fichier_original,
            url: fileUrl,
            utilisateur: req.user ? { id: req.user.username, nom: req.user.displayName || req.user.username } : undefined,
        });
        res.json(built);
    } catch (error) { res.status(500).json({ error: `OnlyOffice indisponible : ${error.message}` }); }
};

/** Config d'éditeur OnlyOffice EN ÉDITION — l'agent modifie le document dans le
 * navigateur ; à l'enregistrement, le moteur rappelle onlyofficeCallback ci-dessous
 * avec le fichier à jour, qui devient une nouvelle version (jamais un écrasement). */
const previewExplorerOnlyOfficeEdit = async (req, res) => {
    try {
        const onlyoffice = require('../../shared/onlyoffice');
        const cfg = await onlyoffice.getConfig();
        if (!cfg) return res.status(503).json({ error: 'OnlyOffice non configuré (voir /admin/infra)' });
        const loaded = await loadExplorerFile(req.params.docId);
        if (!loaded) return res.status(404).json({ error: 'Fichier introuvable' });
        if (!onlyoffice.estPriseEnCharge(loaded.row.fichier_original)) {
            return res.status(400).json({ error: "Ce type de fichier n'est pas modifiable en ligne" });
        }

        const rawToken = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim() || String(req.query.token || '');
        const backendUrl = onlyofficeBackendUrl(req);
        const fileUrl = `${backendUrl}/api/projets/explorateur/fichiers/${req.params.docId}/fichier?token=${encodeURIComponent(rawToken)}`;
        // Clé unique par SESSION d'édition (pas seulement par version) : évite que
        // le moteur ne réutilise un cache d'édition périmé d'une session précédente.
        const cle = `projet-doc-edit-${req.params.docId}-v${loaded.row.id}-${Date.now()}`;
        const callbackUrl = `${backendUrl}/api/projets/explorateur/fichiers/${req.params.docId}/onlyoffice-callback`;

        const built = onlyoffice.buildEditConfig(cfg, {
            cle,
            nom: loaded.row.fichier_original,
            url: fileUrl,
            callbackUrl,
            utilisateur: req.user ? { id: req.user.username, nom: req.user.displayName || req.user.username } : undefined,
        });
        res.json(built);
    } catch (error) { res.status(500).json({ error: `OnlyOffice indisponible : ${error.message}` }); }
};

/** Rappel du moteur OnlyOffice à la sauvegarde (statuts MustSave=2, Corrupted=3,
 * ClosedNoChanges=4, MustForceSave=6 — cf. doc ONLYOFFICE "editorConfig.callbackUrl").
 * Authentifié par le JWT du MOTEUR (pas celui de nos agents) : jamais derrière
 * authenticateJWT/authenticateJWTQuery. Toujours répondre {error:0}, y compris en
 * cas de souci de notre côté — sinon le moteur ré-essaie indéfiniment. */
const onlyofficeCallback = async (req, res) => {
    try {
        const onlyoffice = require('../../shared/onlyoffice');
        const cfg = await onlyoffice.getConfig();
        if (!cfg || !cfg.jwtSecret) return res.json({ error: 0 });
        const verif = onlyoffice.verifierRappel(req, cfg.jwtSecret);
        if (!verif.ok) { console.warn('[ONLYOFFICE CALLBACK] jeton invalide:', verif.code); return res.json({ error: 0 }); }

        const body = req.body || {};
        // 2 = prêt à enregistrer (agent a cliqué "Enregistrer") ; 6 = enregistrement
        // forcé (autosave) — les autres statuts (édition en cours, fermeture sans
        // changement, erreur) n'appellent pas de sauvegarde de notre côté.
        if (body.status === 2 || body.status === 6) {
            if (!body.url || !onlyoffice.estUrlDeConfiance(cfg, body.url)) {
                console.warn('[ONLYOFFICE CALLBACK] URL de rappel hors du moteur, ignorée:', body.url);
                return res.json({ error: 0 });
            }
            const { docId } = req.params;
            const doc = await pgDb.get(`SELECT * FROM projets.projet_documents WHERE id = $1 AND deleted_at IS NULL`, [docId]);
            const currentVersion = await pgDb.get(`SELECT * FROM projets.projet_versions_document WHERE document_id = $1 AND est_version_courante = 1`, [docId]);
            if (doc && doc.metadata?.source === 'application') {
                console.warn(`[ONLYOFFICE CALLBACK] document ${docId} envoyé par une application : lecture seule, enregistrement ignoré`);
            } else if (doc && currentVersion) {
                const axios = require('axios');
                const downloadUrl = onlyoffice.versUrlInterne(cfg, body.url);
                const response = await axios.get(downloadUrl, {
                    headers: { Authorization: `Bearer ${verif.jeton}` },
                    responseType: 'arraybuffer', timeout: 60000, maxContentLength: 200 * 1024 * 1024,
                });
                const buffer = Buffer.from(response.data);
                const saved = await storage.saveFile(MODULE, doc.projet_id, { buffer, originalname: currentVersion.fichier_original });
                const maxVersion = await pgDb.get(
                    `SELECT MAX(version::int) as m FROM projets.projet_versions_document WHERE document_id = $1 AND version ~ '^\\d+$'`,
                    [docId]
                );
                const newVersionNum = String((maxVersion && maxVersion.m ? maxVersion.m : 1) + 1);
                await pgDb.run(`UPDATE projets.projet_versions_document SET est_version_courante = 0 WHERE id = $1`, [currentVersion.id]);
                const author = (Array.isArray(body.users) && body.users[0] && (body.users[0].name || body.users[0].id)) || 'onlyoffice';
                await pgDb.run(
                    `INSERT INTO projets.projet_versions_document (document_id, version, fichier_nom, fichier_original, fichier_taille, fichier_type, est_version_courante, depose_par_username, file_path)
                     VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8)`,
                    [docId, newVersionNum, saved.filename, currentVersion.fichier_original, buffer.length, currentVersion.fichier_type, author, saved.dbPath]
                );
            }
        }
        res.json({ error: 0 });
    } catch (error) {
        console.error('[ONLYOFFICE CALLBACK] échec:', error.message);
        res.json({ error: 0 });
    }
};

const previewExplorerXlsx = async (req, res) => {
    try {
        const loaded = await loadExplorerFile(req.params.docId);
        if (!loaded) return res.status(404).json({ error: 'Fichier introuvable' });
        const officePreview = require('../../shared/office_preview');
        const buffer = loaded.buffer || fs.readFileSync(loaded.absolutePath);
        res.json(officePreview.previewXlsx(buffer));
    } catch (error) { res.status(500).json({ error: `Aperçu impossible : ${error.message}` }); }
};

const previewExplorerPptx = async (req, res) => {
    try {
        const loaded = await loadExplorerFile(req.params.docId);
        if (!loaded) return res.status(404).json({ error: 'Fichier introuvable' });
        const officePreview = require('../../shared/office_preview');
        const buffer = loaded.buffer || fs.readFileSync(loaded.absolutePath);
        res.json(officePreview.previewPptx(buffer));
    } catch (error) { res.status(500).json({ error: `Aperçu impossible : ${error.message}` }); }
};

const getExplorerMetadataFields = async (req, res) => {
    try {
        const { id } = req.params;
        const rows = await pgDb.all(`SELECT * FROM projets.projet_metadata_fields WHERE projet_id = $1 ORDER BY ordre ASC, id ASC`, [id]);
        // Champ virtuel "Type de document" : ses options viennent EN DIRECT du
        // paramétrage global "Types documentaires attendus" (projet_types_documentaires,
        // cf. getTypesDocumentaires/getAttendus) — seule source de vérité pour ces
        // libellés, jamais une copie figée. N'existe pas comme ligne en base (id
        // négatif, non supprimable depuis l'explorateur).
        const typesGlobaux = await pgDb.all(`SELECT label FROM projet_types_documentaires WHERE actif = 1 ORDER BY ordre`);
        const champTypeDocument = {
            id: -1, projet_id: parseInt(id, 10), cle: 'type_documentaire', libelle: '📋 Type de document',
            type: 'liste', options: typesGlobaux.map(t => t.label), ordre: -1, is_builtin: true,
        };
        res.json([champTypeDocument, ...rows]);
    } catch (error) { res.status(500).json({ error: error.message }); }
};

const createExplorerMetadataField = async (req, res) => {
    try {
        const { id } = req.params;
        const { cle, libelle, type, options, ordre } = req.body || {};
        if (!cle || !cle.trim() || !libelle || !libelle.trim()) return res.status(400).json({ error: 'Clé et libellé requis' });
        if (type && !['texte', 'date', 'liste'].includes(type)) return res.status(400).json({ error: 'Type invalide (texte, date, ou liste)' });
        const field = await pgDb.get(
            `INSERT INTO projets.projet_metadata_fields (projet_id, cle, libelle, type, options, ordre) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [id, cle.trim(), libelle.trim(), type || 'texte', options ? JSON.stringify(options) : null, ordre || 0]
        );
        res.status(201).json(field);
    } catch (error) {
        if (String(error.message).includes('duplicate key')) return res.status(409).json({ error: 'Cette clé existe déjà' });
        res.status(500).json({ error: error.message });
    }
};

const deleteExplorerMetadataField = async (req, res) => {
    try {
        const { id, fieldId } = req.params;
        const result = await pgDb.run(`DELETE FROM projets.projet_metadata_fields WHERE id = $1 AND projet_id = $2`, [fieldId, id]);
        if (!result.changes) return res.status(404).json({ error: 'Champ introuvable' });
        res.status(204).end();
    } catch (error) { res.status(500).json({ error: error.message }); }
};

module.exports = {
    setSendMail,
    getAll, getMesProjets, getById, create, update, remove,
    getTransitionsPossibles, effectuerTransition, getControles,
    ajouterRole, supprimerRole,
    ajouterVisibilite, supprimerVisibilite,
    creerDocument, updateDocumentType, supprimerDocument, uploadVersion, uploadVersionsVrac, getDocuments, getDocumentDetail, telechargerVersion, getControlesDocuments,
    archiver, desarchiver, getCloture, enregistrerCloture, deposerCrCloture,
    enregistrerScore, getScores, getScoreCalcule,
    lierReunion, delierReunion, getReunionsLiees, getRevuesLiees,
    getJournal, getJournalGlobal, getPlanningGlobal, ajouterEntreeJournal, modifierEntreeJournal, supprimerEntreeJournal,
    getIndicateurs, ajouterIndicateur,
    getStats,
    getScoringConfig, updateScoringConfig, getTypesDocumentaires, updateTypesDocumentaires,
    getNotifications,
    getTaches, ajouterTache, updateTache, supprimerTache,
    getJalons, ajouterJalon, updateJalon, supprimerJalon,
    getGroupesTaches, ajouterGroupeTaches, supprimerGroupeTaches,
    getFavoris, ajouterFavori, supprimerFavori, ajouterFavoriBody, supprimerFavoriBody,
    getDependances, ajouterDependance, supprimerDependance, verifierDependances,
    getAttendus, setAttendus,
    getComites, ajouterComite, updateComite, supprimerComite,
    getTachesAgregees, ajouterTacheStandalone, updateTacheStandalone, supprimerTacheStandalone, acquitterTacheAgregee, supprimerTacheAgregee, ajouterNoteTache, ajouterNoteFichier, telechargerNoteFichier, supprimerNoteTache,
    ajouterMembreComite, supprimerMembreComite,
    getEtapes, toggleEtape,
    getApplications, ajouterApplication, supprimerApplication, searchApps,
    getCompteurs,
    toggleMiniProjet,
    toggleRegroupement,
    toggleVibecoding,
    annuler,
    getPmoAgents, addPmoAgent, removePmoAgent, getOrgUnits,
    listChefsProjets, registerChefProjet, addChefProjetService, removeChefProjetService,
    getUserServices, batchUpdateServicePilote,
    getExplorerFolders, createExplorerFolder, deleteExplorerFolder, getExplorerFolderPath, bulkSetFolderMetadata,
    getExplorerDocuments, uploadExplorerFiles, uploadExplorerZip, patchExplorerDocument, copyExplorerDocuments,
    listExplorerVersions, deleteExplorerDocument,
    serveExplorerFile, serveExplorerVersionFile,
    previewExplorerMsg, previewExplorerMsgAttachment, previewExplorerDocx, previewExplorerXlsx, previewExplorerPptx,
    previewExplorerOnlyOffice, previewExplorerOnlyOfficeEdit, onlyofficeCallback,
    getExplorerMetadataFields, createExplorerMetadataField, deleteExplorerMetadataField,
    ajouterJournal,
};
