// Synchronisation du plan d'une application Vibe vers les modules NATIFS du projet du Hub (contrat « projet ↔ Hub »).
// À chaque copie reçue (PUT /api/apps/projet/plan), le plan est projeté dans le projet rattaché :
//   phases → groupes d'activités ; étapes → activités (planning et Gantt) ; jalons des phases → jalons ;
//   instances de gouvernance → comités et leurs membres (par fonction) ; réunions → réunions du projet ;
//   risques, arbitrages, communication et demandes du métier → onglet « Risques et suivi » ; synthèse → avancement du projet.
// Les éléments synchronisés portent source = 'app:<code>' et source_ref (clé stable dans le plan) : une nouvelle copie
// les met à jour, crée les nouveaux, retire ceux qui ont disparu du plan, sans jamais toucher aux éléments saisis dans le
// Hub. Ils ne se modifient pas dans le Hub (l'application reste la source) : les routes de modification le refusent.
// Tant que la date de lancement n'est pas fixée, les dates sont calculées depuis un M0 provisoire (premier jour du mois
// de la première synchronisation, conservé) et le Gantt du Hub s'affiche en mois (M0, M1…).

const STATUTS = { a_faire: 'a_faire', en_cours: 'en_cours', fait: 'terminee', bloque: 'bloquee' };
const COULEURS_PHASES = ['#e0e7ff', '#dbeafe', '#dcfce7', '#fef9c3', '#ffedd5', '#fce7f3', '#ede9fe', '#cffafe', '#f1f5f9', '#fee2e2', '#e2e8f0'];

const SQL_COLONNES = `
  ALTER TABLE projets.projet_groupes_taches ADD COLUMN IF NOT EXISTS source TEXT;
  ALTER TABLE projets.projet_groupes_taches ADD COLUMN IF NOT EXISTS source_ref TEXT;
  ALTER TABLE projets.projet_taches ADD COLUMN IF NOT EXISTS source TEXT;
  ALTER TABLE projets.projet_taches ADD COLUMN IF NOT EXISTS source_ref TEXT;
  ALTER TABLE projets.projet_taches ADD COLUMN IF NOT EXISTS mois_debut NUMERIC;
  ALTER TABLE projets.projet_taches ADD COLUMN IF NOT EXISTS mois_fin NUMERIC;
  ALTER TABLE projets.projet_jalons ADD COLUMN IF NOT EXISTS source TEXT;
  ALTER TABLE projets.projet_jalons ADD COLUMN IF NOT EXISTS source_ref TEXT;
  ALTER TABLE projets.projet_jalons ADD COLUMN IF NOT EXISTS mois NUMERIC;
  ALTER TABLE projets.projet_comites ADD COLUMN IF NOT EXISTS source TEXT;
  ALTER TABLE projets.projet_comites ADD COLUMN IF NOT EXISTS source_ref TEXT;
  ALTER TABLE projets.projet_comites_membres ADD COLUMN IF NOT EXISTS source TEXT;
  ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS planning_source TEXT;
  ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS planning_application TEXT;
  ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS planning_reference DATE;
  ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS planning_lancement DATE;
  ALTER TABLE projets.projets ADD COLUMN IF NOT EXISTS planning_synchro_le TIMESTAMPTZ;
  ALTER TABLE hub_rencontres.rencontres_reunions ADD COLUMN IF NOT EXISTS source_ref TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS projet_groupes_taches_source ON projets.projet_groupes_taches (projet_id, source, source_ref) WHERE source IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS projet_taches_source ON projets.projet_taches (projet_id, source, source_ref) WHERE source IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS projet_jalons_source ON projets.projet_jalons (projet_id, source, source_ref) WHERE source IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS projet_comites_source ON projets.projet_comites (projet_id, source, source_ref) WHERE source IS NOT NULL;
`;

let colonnesPretes = false;
async function preparer(client) {
    if (colonnesPretes) return;
    await client.query(SQL_COLONNES);
    colonnesPretes = true;
}

function ajouterMois(dateIso, mois) {
    const d = new Date(`${String(dateIso).slice(0, 10)}T00:00:00Z`);
    if (isNaN(d) || !Number.isFinite(mois)) return null;
    const entiers = Math.trunc(mois);
    const jour = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + entiers);
    const finDeMois = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(jour, finDeMois));
    const reste = mois - entiers;
    if (reste) d.setUTCDate(d.getUTCDate() + Math.round(reste * 30));
    return d.toISOString().slice(0, 10);
}

const premierDuMois = (d = new Date()) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const texte = (v) => (v === null || v === undefined ? '' : String(v).trim());

// Membres d'une instance depuis sa composition (une fonction par ligne, « Fonction : Prénom NOM » quand la personne
// est nommée). Les personnes ne sont nommées que si l'application les nomme (DSI, chef de projet).
function membres(composition) {
    return texte(composition).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 40).map((l) => {
        const m = l.match(/^(.*?)\s*:\s*(.+)$/);
        if (m && m[1] && /[A-ZÀ-Ý]{2,}/.test(m[2])) return { fonction: m[1].slice(0, 200), nom: m[2].slice(0, 200) };
        return { fonction: null, nom: l.slice(0, 200) };   // fonction seule : pas de personne nommée
    });
}

// Plan normalisé → éléments natifs du Hub (pur, sans base). reference : M0 des dates (lancement, ou M0 provisoire).
function construire(plan, reference) {
    const phases = Array.isArray(plan.phases) ? plan.phases : [];
    const etapes = Array.isArray(plan.etapes) ? plan.etapes : [];
    const groupes = phases.map((p, i) => ({
        source_ref: `phase:${p.ordre}`, titre: texte(p.titre) || `Phase ${p.ordre}`, couleur: COULEURS_PHASES[i % COULEURS_PHASES.length], ordre: num(p.ordre),
    }));
    const taches = etapes.map((e, i) => {
        const debutM = num(e.decalage_mois);
        const finM = debutM + Math.max(num(e.duree_mois), 0);
        let dateDebut = ajouterMois(reference, debutM);
        let dateFin = ajouterMois(reference, finM);
        if (plan.lancement && e.date_prevue) { dateFin = String(e.date_prevue).slice(0, 10); if (dateDebut > dateFin) dateDebut = dateFin; }
        const details = [
            e.livrable && `Livrable : ${texte(e.livrable)}`, e.responsable && `Responsable : ${texte(e.responsable)}`,
            e.instance && `Instance : ${texte(e.instance)}`, e.date_reelle && `Réalisée le ${String(e.date_reelle).slice(0, 10)}`,
        ].filter(Boolean);
        return {
            source_ref: `etape:${texte(e.numero) || i}`, groupe_ref: `phase:${e.phase_ordre}`,
            titre: `${texte(e.numero) ? `${texte(e.numero)} ` : ''}${texte(e.titre)}`.slice(0, 300),
            description: details.join('\n') || null, statut: STATUTS[e.etat] || 'a_faire',
            date_debut: dateDebut, date_fin: dateFin, mois_debut: debutM, mois_fin: finM, ordre: i,
        };
    });
    const jalons = phases.filter((p) => texte(p.jalon)).map((p) => {
        const m = num(p.decalage_mois) + num(p.duree_mois);
        const ep = etapes.filter((e) => e.phase_ordre === p.ordre);
        return {
            source_ref: `jalon:${p.ordre}`, groupe_ref: `phase:${p.ordre}`, titre: texte(p.jalon).slice(0, 300),
            description: p.jalon_decision ? `Décision : ${texte(p.jalon_decision)}` : `Fin de la phase « ${texte(p.titre)} »`,
            type: p.jalon_decision ? 'decision' : 'jalon', date_jalon: ajouterMois(reference, m), mois: m,
            atteint: ep.length > 0 && ep.every((e) => e.etat === 'fait') ? 1 : 0,
        };
    });
    const comites = (Array.isArray(plan.instances) ? plan.instances : []).filter((x) => texte(x.nom)).map((x) => ({
        source_ref: `instance:${texte(x.nom).toLowerCase()}`, nom: texte(x.nom).slice(0, 200), role: texte(x.role) || null,
        frequence: texte(x.frequence) || null, membres: membres(x.composition),
    }));
    const reunions = (Array.isArray(plan.reunions) ? plan.reunions : []).map((r, i) => {
        const date = r.date_reunion ? String(r.date_reunion).slice(0, 10) : (r.mois !== null && r.mois !== undefined && r.mois !== '' && Number.isFinite(Number(r.mois)) ? ajouterMois(reference, Number(r.mois)) : null);
        return { source_ref: `reunion:${texte(r.instance).toLowerCase()}:${r.date_reunion || `M${r.mois ?? i}`}`, instance: texte(r.instance) || 'Réunion', date, ordre_du_jour: texte(r.ordre_du_jour) || null };
    }).filter((r) => r.date);
    const risques = (Array.isArray(plan.risques) ? plan.risques : []).filter((x) => texte(x.intitule)).map((x, i) => ({
        source_ref: `risque:${texte(x.intitule).toLowerCase().slice(0, 200)}`, intitule: texte(x.intitule).slice(0, 500),
        probabilite: texte(x.probabilite) || null, impact: texte(x.impact) || null, etat: ['actif', 'maitrise', 'clos'].includes(x.etat) ? x.etat : 'actif', ordre: i,
    }));
    const arbitrages = (Array.isArray(plan.arbitrages) ? plan.arbitrages : []).filter((x) => texte(x.intitule)).map((x, i) => ({
        source_ref: `arbitrage:${texte(x.numero) || texte(x.intitule).toLowerCase().slice(0, 200)}`, numero: texte(x.numero) || null,
        intitule: texte(x.intitule).slice(0, 500), instance: texte(x.instance) || null, echeance: texte(x.echeance) || null,
        etat: ['ouvert', 'decide', 'abandonne'].includes(x.etat) ? x.etat : 'ouvert', decision: texte(x.decision) || null, ordre: i,
    }));
    const communications = (Array.isArray(plan.communication) ? plan.communication : []).filter((x) => texte(x.action)).map((x, i) => ({
        source_ref: `communication:${texte(x.moment).toLowerCase().slice(0, 100)}:${texte(x.action).toLowerCase().slice(0, 150)}`,
        moment: texte(x.moment) || null, action: texte(x.action).slice(0, 500), cible: texte(x.cible) || null,
        etat: ['a_faire', 'en_cours', 'fait'].includes(x.etat) ? x.etat : 'a_faire', ordre: i,
    }));
    const demandes = (Array.isArray(plan.demandes) ? plan.demandes : []).filter((x) => texte(x.demande)).map((x, i) => ({
        source_ref: `demande:${texte(x.numero) || texte(x.demande).toLowerCase().slice(0, 200)}`, numero: texte(x.numero) || null,
        date_demande: /^\d{4}-\d{2}-\d{2}/.test(texte(x.date_demande)) ? texte(x.date_demande).slice(0, 10) : null,
        demandeur: texte(x.source) || null, demande: texte(x.demande), reponse: texte(x.reponse) || null,
        statut: ['nouvelle', 'en_attente', 'a_confirmer', 'integree', 'refusee'].includes(x.statut) ? x.statut : 'nouvelle',
        reference: texte(x.reference) || null, ordre: i,
    }));
    const avancement = plan.synthese && Number.isFinite(Number(plan.synthese.avancement)) ? Math.max(0, Math.min(100, Math.round(Number(plan.synthese.avancement)))) : null;
    return { groupes, taches, jalons, comites, reunions, risques, arbitrages, communications, demandes, avancement };
}

// Valeur comparable entre la base et le plan (DATE lue en date locale par pg, NUMERIC lu en texte).
const comparable = (v) => {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
    if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))) return String(Number(v));
    return String(v);
};

// Met à jour une table d'éléments synchronisés : { creees, modifiees, retirees, ids: Map(source_ref → id) }.
async function upsert(client, table, projetId, source, elements, colonnes) {
    const existants = (await client.query(`SELECT id, source_ref, ${colonnes.join(', ')} FROM projets.${table} WHERE projet_id = $1 AND source = $2`, [projetId, source])).rows;
    const parRef = new Map(existants.map((x) => [x.source_ref, x]));
    const ids = new Map(); let creees = 0; let modifiees = 0;
    for (const el of elements) {
        const ex = parRef.get(el.source_ref);
        const valeurs = colonnes.map((c) => (el[c] === undefined ? null : el[c]));
        if (!ex) {
            const r = await client.query(
                `INSERT INTO projets.${table} (projet_id, source, source_ref, ${colonnes.join(', ')}) VALUES ($1, $2, $3, ${colonnes.map((_, i) => `$${i + 4}`).join(', ')}) RETURNING id`,
                [projetId, source, el.source_ref, ...valeurs]);
            ids.set(el.source_ref, r.rows[0].id); creees += 1;
        } else {
            ids.set(el.source_ref, ex.id);
            const change = colonnes.some((c, i) => comparable(ex[c]) !== comparable(valeurs[i]));
            if (change) {
                await client.query(`UPDATE projets.${table} SET ${colonnes.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [ex.id, ...valeurs]);
                modifiees += 1;
            }
            parRef.delete(el.source_ref);
        }
    }
    const aRetirer = [...parRef.values()].map((x) => x.id);
    if (aRetirer.length) await client.query(`DELETE FROM projets.${table} WHERE id = ANY($1::int[])`, [aRetirer]);
    return { creees, modifiees, retirees: aRetirer.length, ids };
}

// Projette le plan dans le projet ; appelé dans la transaction de réception de la copie. Renvoie le bilan.
async function projeter(client, projet, plan) {
    await preparer(client);
    const source = `app:${plan.application.code}`;
    const p = (await client.query('SELECT planning_reference FROM projets.projets WHERE id = $1', [projet.id])).rows[0] || {};
    const referenceProvisoire = p.planning_reference ? comparable(p.planning_reference) : premierDuMois();
    const reference = plan.lancement || referenceProvisoire;
    const el = construire(plan, reference);

    const g = await upsert(client, 'projet_groupes_taches', projet.id, source, el.groupes, ['titre', 'couleur', 'ordre']);
    const groupeId = (ref) => g.ids.get(ref) || null;
    const t = await upsert(client, 'projet_taches', projet.id, source, el.taches.map((x) => ({ ...x, groupe_id: groupeId(x.groupe_ref) })),
        ['groupe_id', 'titre', 'description', 'statut', 'date_debut', 'date_fin', 'mois_debut', 'mois_fin', 'ordre']);
    const j = await upsert(client, 'projet_jalons', projet.id, source, el.jalons.map((x) => ({ ...x, groupe_id: groupeId(x.groupe_ref) })),
        ['groupe_id', 'titre', 'description', 'type', 'date_jalon', 'mois', 'atteint']);
    const c = await upsert(client, 'projet_comites', projet.id, source, el.comites, ['nom', 'role', 'frequence']);
    await client.query(require('./risques-arbitrages').SQL_CREATION);
    const rq = await upsert(client, 'projet_risques', projet.id, source, el.risques, ['intitule', 'probabilite', 'impact', 'etat', 'ordre']);
    const ar = await upsert(client, 'projet_arbitrages', projet.id, source, el.arbitrages, ['numero', 'intitule', 'instance', 'echeance', 'etat', 'decision', 'ordre']);
    const co = await upsert(client, 'projet_communications', projet.id, source, el.communications, ['moment', 'action', 'cible', 'etat', 'ordre']);
    const de = await upsert(client, 'projet_demandes_metier', projet.id, source, el.demandes, ['numero', 'date_demande', 'demandeur', 'demande', 'reponse', 'statut', 'reference', 'ordre']);
    for (const comite of el.comites) {
        const id = c.ids.get(comite.source_ref);
        await client.query('DELETE FROM projets.projet_comites_membres WHERE comite_id = $1 AND source = $2', [id, source]);
        for (const m of comite.membres) {
            await client.query('INSERT INTO projets.projet_comites_membres (comite_id, nom, fonction, source) VALUES ($1, $2, $3, $4)', [id, m.nom, m.fonction, source]);
        }
    }

    // Réunions : module des réunions du Hub, rattachées au projet avec leur instance.
    const reunionsAvant = (await client.query(
        `SELECT r.id, r.source_ref FROM hub_rencontres.rencontres_reunions r JOIN projets.projet_reunions pr ON pr.reunion_id = r.id
          WHERE pr.projet_id = $1 AND r.source = $2`, [projet.id, source])).rows;
    const reunionsParRef = new Map(reunionsAvant.map((x) => [x.source_ref, x.id]));
    let reunionsCreees = 0;
    for (const r of el.reunions) {
        const titre = `${r.instance} — ${plan.application.nom}`.slice(0, 300);
        const id = reunionsParRef.get(r.source_ref);
        if (id) {
            await client.query('UPDATE hub_rencontres.rencontres_reunions SET titre = $2, date_reunion = $3, ordre_du_jour = $4, updated_at = now() WHERE id = $1', [id, titre, r.date, r.ordre_du_jour]);
            reunionsParRef.delete(r.source_ref);
        } else {
            const n = await client.query(
                `INSERT INTO hub_rencontres.rencontres_reunions (titre, date_reunion, annee, ordre_du_jour, statut, created_by, source, source_ref)
                 VALUES ($1, $2, $3, $4, 'planifiée', $5, $6, $7) RETURNING id`,
                [titre, r.date, Number(r.date.slice(0, 4)), r.ordre_du_jour, source, source, r.source_ref]);
            await client.query('INSERT INTO projets.projet_reunions (projet_id, reunion_id, type_gouvernance, comite_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [projet.id, n.rows[0].id, r.instance, c.ids.get(`instance:${r.instance.toLowerCase()}`) || null]);
            reunionsCreees += 1;
        }
    }
    const reunionsRetirees = [...reunionsParRef.values()];
    if (reunionsRetirees.length) {
        await client.query('DELETE FROM projets.projet_reunions WHERE projet_id = $1 AND reunion_id = ANY($2::int[])', [projet.id, reunionsRetirees]);
        await client.query('DELETE FROM hub_rencontres.rencontres_reunions WHERE id = ANY($1::int[]) AND source = $2', [reunionsRetirees, source]);
    }

    await client.query(
        `UPDATE projets.projets SET planning_source = $2, planning_application = $3, planning_reference = $4, planning_lancement = $5,
                planning_synchro_le = now(), avancement = COALESCE($6, avancement) WHERE id = $1`,
        [projet.id, source, plan.application.nom, referenceProvisoire, plan.lancement || null, el.avancement]);

    const bilan = {
        activites: { creees: t.creees, modifiees: t.modifiees, retirees: t.retirees, total: el.taches.length },
        groupes: { creees: g.creees, modifiees: g.modifiees, retirees: g.retirees, total: el.groupes.length },
        jalons: { creees: j.creees, modifiees: j.modifiees, retirees: j.retirees, total: el.jalons.length },
        comites: { creees: c.creees, modifiees: c.modifiees, retirees: c.retirees, total: el.comites.length },
        reunions: { creees: reunionsCreees, retirees: reunionsRetirees.length, total: el.reunions.length },
        risques: { creees: rq.creees, modifiees: rq.modifiees, retirees: rq.retirees, total: el.risques.length },
        arbitrages: { creees: ar.creees, modifiees: ar.modifiees, retirees: ar.retirees, total: el.arbitrages.length },
        communication: { creees: co.creees, modifiees: co.modifiees, retirees: co.retirees, total: el.communications.length },
        demandes: { creees: de.creees, modifiees: de.modifiees, retirees: de.retirees, total: el.demandes.length },
        avancement: el.avancement,
    };
    const changements = ['activites', 'groupes', 'jalons', 'comites', 'risques', 'arbitrages', 'communication', 'demandes'].reduce((s, k) => s + bilan[k].creees + bilan[k].modifiees + bilan[k].retirees, 0) + reunionsCreees + reunionsRetirees.length;
    if (changements) {
        await client.query(
            `INSERT INTO projets.projet_journal (projet_id, type_entree, message, details, username) VALUES ($1, 'synchro_application', $2, $3, $4)`,
            [projet.id, `Synchronisation depuis ${plan.application.nom} : ${el.taches.length} activité(s), ${el.jalons.length} jalon(s), ${el.comites.length} comité(s), ${el.reunions.length} réunion(s), ${el.risques.length} risque(s), ${el.arbitrages.length} arbitrage(s), ${el.communications.length} action(s) de communication, ${el.demandes.length} demande(s)${el.avancement !== null ? `, avancement ${el.avancement} %` : ''}`,
                JSON.stringify(bilan), source]);
    }
    return bilan;
}

// Refus de modifier dans le Hub un élément synchronisé : renvoie le message d'erreur, ou null si modifiable.
async function verrou(pgDb, table, id) {
    const r = await pgDb.get(`SELECT source FROM ${table} WHERE id = $1`, [id]).catch(() => null);
    if (!r || !r.source) return null;
    return `Élément synchronisé depuis l'application (${String(r.source).replace(/^app:/, '')}) : il se modifie dans l'application, qui renvoie son plan au Hub.`;
}

module.exports = { construire, projeter, preparer, verrou, membres, ajouterMois, SQL_COLONNES };
