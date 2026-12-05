// Gouvernance des projets (méthode projets) : qui arbitre (DG ou DSI) et quelles
// informations de base manquent à un projet au regard de sa phase.
// Règles partagées par l'API (liste, fiche), le widget du tableau de bord et le
// script d'audit backend/scripts/audit-completude-projets.js.

const SEUIL_DG = 70;
const SEUIL_INVESTISSEMENT = 100000; // € TTC
const SEUIL_COUT_ANNUEL = 25000;     // € par an
const NB_CRITERES = 10;
const JOURS_SANS_MISE_A_JOUR = 45;

// Cas de saisine de la DG quel que soit le score (note DG gouvernance des projets)
const MOTIFS_DG = {
    investissement: 'Investissement > 100 000 € TTC ou charge récurrente > 25 000 €/an',
    transverse: 'Arbitrage entre directions ou désaccord métier / DSI',
    mandat: 'Engagement du mandat ou impact visible pour les habitants',
    donnees_ia: 'Données sensibles à grande échelle ou IA touchant les usagers',
    postes: 'Création de postes',
    arret: 'Arrêt d’un projet déjà arbitré par la DG',
};

const DECISIONS = {
    retenu: 'Retenu',
    retenu_conditions: 'Retenu sous conditions',
    differe: 'Différé',
    refuse: 'Refusé',
};

// Livrables de la méthode, reconnus par leur type normalisé ou, à défaut, par leur intitulé
// (type libre, description ou nom de fichier), car beaucoup de dépôts ont un type saisi à la main.
const LIVRABLES = {
    note_opportunite: { libelle: 'Note d’opportunité ou charte projet', motif: /fiche_demande|charte_projet|opportunit|charte projet|cadrage/i },
    note_arbitrage: { libelle: 'Note d’arbitrage', motif: /note_arbitrage|arbitrage/i },
    plan_projet: { libelle: 'Plan projet', motif: /plan_projet|plan projet|r[ée]tro.?planning|gantt|planning/i },
    plan_communication: { libelle: 'Plan de communication', motif: /plan_communication|plan de com|communication/i },
    bilan_cloture: { libelle: 'Fiche de clôture', motif: /bilan_cloture|bilan|retex|cl[ôo]ture/i },
    dat: { libelle: 'DAT (document d’architecture technique)', motif: /doc_technique|(?<![a-z])DAT(?![a-z])|architecture technique|documentation technique/i },
    dex: { libelle: 'DEX (document d’exploitation)', motif: /doc_exploitation|(?<![a-z])DEX(?![a-z])|d[’']exploitation|fiches? d.exploitation/i },
};
// Entrées de journal écrites par l'équipe (les autres sont automatiques)
const TYPES_JOURNAL_MANUEL = ['note', 'decision', 'action', 'evenement', 'alerte'];

const ORDRE = ['idee', 'demande_initiale', 'etude_dsi', 'arbitrage', 'planification', 'en_cours', 'en_recette', 'en_cloture', 'cloture'];
const HORS_SUIVI = ['idee', 'cloture', 'refuse', 'abandonne'];
const rang = (statut) => ORDRE.indexOf(statut);
const atteint = (statut, phase) => rang(statut) >= rang(phase);

const rempli = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const nombre = (v) => (rempli(v) && !isNaN(Number(v)) ? Number(v) : null);
const motifsDe = (p) => String(p.saisine_dg_motifs || '').split(',').map(s => s.trim()).filter(m => MOTIFS_DG[m]);

// Un projet relève de la DG s'il atteint 70/100 ou s'il entre dans un cas de saisine.
function arbitrage(p) {
    const raisons = [];
    const score = Math.round(Number(p.score_total) || 0);
    if (score >= SEUIL_DG) raisons.push(`Score ${score}/100 (seuil ${SEUIL_DG})`);
    const inv = nombre(p.budget_investissement), fct = nombre(p.cout_annuel);
    const motifs = motifsDe(p);
    if ((inv !== null && inv > SEUIL_INVESTISSEMENT) || (fct !== null && fct > SEUIL_COUT_ANNUEL)) {
        if (!motifs.includes('investissement')) motifs.unshift('investissement');
    }
    for (const m of motifs) raisons.push(MOTIFS_DG[m]);
    return { est_dg: raisons.length > 0, raisons, motifs };
}

// extras : { nb_notes, nb_comites, nb_jalons, docs (texte des documents), nb_journal, date_journal, cloture_validee }
function completude(p, extras = {}) {
    const manques = [];
    const ajoute = (code, libelle, gravite = 'warning') => manques.push({ code, libelle, gravite });
    const s = p.statut;
    if (HORS_SUIVI.includes(s) || p.est_regroupement || p.date_archivage) return { manques, niveau: 'ok' };
    const phase = s === 'en_pause' || s === 'suspendu' ? (p.statut_precedent || 'planification') : s;
    const { est_dg } = arbitrage(p);

    // Socle : dès la demande
    if (!rempli(p.commanditaire_username) && !rempli(p.commanditaire_display_name)) ajoute('commanditaire', 'Directeur commanditaire non désigné', 'critique');
    if (!rempli(p.chef_projet_username) && !rempli(p.chef_projet_display_name)) ajoute('chef_projet', 'Chef de projet DSI non désigné', 'critique');
    if ((p.description || '').trim().length < 30) ajoute('objectif', 'Objectif / description du besoin absent ou trop court');

    if (p.is_mini_projet) {
        // Mini-projet : socle allégé (pas de notation, pas de COPIL)
        if (atteint(phase, 'planification') && !rempli(p.date_fin_prevue)) ajoute('date_fin', 'Date de fin prévue absente');
        return { manques, niveau: niveau(manques) };
    }

    // À l'étude DSI : de quoi arbitrer
    if (atteint(phase, 'etude_dsi')) {
        if (!rempli(p.chef_projet_metier_username) && !rempli(p.chef_projet_metier_display_name)) ajoute('referent_metier', 'Référent / chef de projet métier non désigné', 'critique');
        if (!rempli(p.benefices_attendus)) ajoute('benefices', 'Bénéfices attendus non décrits');
        if (Number(extras.nb_notes || 0) < NB_CRITERES) ajoute('notation', `Notation incomplète (${Number(extras.nb_notes || 0)}/${NB_CRITERES} critères)`, 'critique');
        if (nombre(p.budget_investissement) === null && nombre(p.cout_annuel) === null) ajoute('cout', 'Coût non estimé (investissement et/ou coût annuel)', 'critique');
        if (!rempli(p.date_fin_prevue)) ajoute('date_fin', 'Date de fin prévue absente');
        if (!aLivrable(extras, 'note_opportunite')) ajoute('doc_note_opportunite', 'Note d’opportunité / charte projet non déposée');
    }
    if (atteint(phase, 'planification') && !aLivrable(extras, 'note_arbitrage') && !rempli(p.decision_arbitrage)) {
        ajoute('doc_note_arbitrage', 'Note d’arbitrage non déposée');
    }

    // Après l'arbitrage : la décision doit être tracée
    if (atteint(phase, 'planification') && !rempli(p.decision_arbitrage)) {
        ajoute(est_dg ? 'decision_dg' : 'decision_dsi', est_dg ? 'Décision de la DG non tracée (projet DG)' : 'Décision d’arbitrage DSI non tracée', est_dg ? 'critique' : 'warning');
    }

    // Réalisation : piloter
    if (atteint(phase, 'planification')) {
        if (!rempli(p.date_debut_prevue)) ajoute('date_debut', 'Date de début prévue absente');
        if (Number(extras.nb_jalons || 0) === 0) ajoute('jalons', 'Aucun jalon défini');
        if (Number(extras.nb_comites || 0) === 0) ajoute('copil', 'COPIL non constitué (comité et membres)', est_dg ? 'critique' : 'warning');
        if (!rempli(p.meteo) || p.meteo === 'neutre') ajoute('meteo', 'Météo projet non renseignée');
        if (!aLivrable(extras, 'plan_projet')) ajoute('doc_plan_projet', 'Plan projet non déposé');
        if (!aLivrable(extras, 'plan_communication')) ajoute('doc_plan_com', 'Plan de communication (minimal) non déposé');
    }
    if (atteint(phase, 'en_cours') && s !== 'en_pause' && s !== 'suspendu') {
        const auj = new Date().toISOString().slice(0, 10);
        if (rempli(p.date_fin_prevue) && String(p.date_fin_prevue).slice(0, 10) < auj) ajoute('fin_depassee', 'Date de fin dépassée : replanifier ou clôturer', 'critique');
        const modif = p.date_modification ? new Date(p.date_modification) : null;
        if (modif && (Date.now() - modif.getTime()) / 86400000 > JOURS_SANS_MISE_A_JOUR) ajoute('maj', `Fiche non mise à jour depuis plus de ${JOURS_SANS_MISE_A_JOUR} jours`);
        const dj = extras.date_journal ? new Date(extras.date_journal) : null;
        if (!dj || (Date.now() - dj.getTime()) / 86400000 > JOURS_SANS_MISE_A_JOUR) {
            ajoute('journal', dj ? `Journal du projet sans entrée depuis plus de ${JOURS_SANS_MISE_A_JOUR} jours` : 'Journal du projet jamais alimenté (décisions, actions, événements)');
        }
    }
    if (atteint(phase, 'en_cloture') && !aLivrable(extras, 'bilan_cloture') && !extras.cloture_validee) {
        ajoute('doc_bilan', 'Fiche de clôture non déposée', s === 'en_cloture' ? 'critique' : 'warning');
    }
    // Transfert en exploitation : DAT et DEX, deux documents distincts remis au support et au SIRS
    if (atteint(phase, 'en_cloture') && !extras.cloture_validee) {
        if (!aLivrable(extras, 'dat')) ajoute('doc_dat', 'DAT (document d’architecture technique) non déposé', s === 'en_cloture' ? 'critique' : 'warning');
        if (!aLivrable(extras, 'dex')) ajoute('doc_dex', 'DEX (document d’exploitation et fiches d’exploitation) non déposé', s === 'en_cloture' ? 'critique' : 'warning');
    }
    if (s === 'en_pause' && !rempli(p.pause_conditions)) ajoute('pause', 'Pause sans conditions de réouverture');

    return { manques, niveau: niveau(manques) };
}

function aLivrable(extras, code) {
    return LIVRABLES[code].motif.test(String(extras.docs || ''));
}

function niveau(manques) {
    if (manques.some(m => m.gravite === 'critique')) return 'critique';
    return manques.length ? 'warning' : 'ok';
}

// Compteurs utilisés par completude(), lus en une requête pour une liste de projets
async function lireExtras(db, ids) {
    const extras = new Map();
    const liste = [...new Set(ids.map(Number).filter(Boolean))];
    if (!liste.length) return extras;
    const lignes = await db.all(`
        SELECT p.id,
            (SELECT COUNT(*) FROM projets.projet_scores ps WHERE ps.projet_id = p.id) AS nb_notes,
            (SELECT COUNT(*) FROM projets.projet_comites pc WHERE pc.projet_id = p.id) AS nb_comites,
            (SELECT COUNT(*) FROM projets.projet_jalons pj WHERE pj.projet_id = p.id) AS nb_jalons,
            (SELECT STRING_AGG(d.type_documentaire || ' ' || COALESCE(d.description, '') || ' ' || COALESCE(v.fichier_original, ''), ' | ')
               FROM projets.projet_documents d
               JOIN projets.projet_versions_document v ON v.document_id = d.id
              WHERE d.projet_id = p.id) AS docs,
            (SELECT MAX(j.date_entree) FROM projets.projet_journal j
              WHERE j.projet_id = p.id AND j.type_entree IN (${TYPES_JOURNAL_MANUEL.map(t => `'${t}'`).join(',')})) AS date_journal,
            EXISTS (SELECT 1 FROM projets.projet_cloture c WHERE c.projet_id = p.id AND (c.cr_document_id IS NOT NULL OR c.date_validation IS NOT NULL)) AS cloture_validee
        FROM projets.projets p WHERE p.id IN (${liste.join(',')})`);
    for (const l of lignes) extras.set(Number(l.id), {
        nb_notes: Number(l.nb_notes), nb_comites: Number(l.nb_comites), nb_jalons: Number(l.nb_jalons),
        docs: l.docs || '', date_journal: l.date_journal, cloture_validee: !!l.cloture_validee,
    });
    return extras;
}

// Ajoute est_dg, raisons_dg et completude à chaque projet
async function enrichir(db, projets) {
    const extras = await lireExtras(db, projets.map(p => p.id));
    for (const p of projets) {
        const a = arbitrage(p);
        p.est_dg = a.est_dg;
        p.raisons_dg = a.raisons;
        p.completude = completude(p, extras.get(Number(p.id)) || {});
    }
    return projets;
}

module.exports = { SEUIL_DG, SEUIL_INVESTISSEMENT, SEUIL_COUT_ANNUEL, MOTIFS_DG, DECISIONS, LIVRABLES, arbitrage, completude, enrichir, lireExtras };
