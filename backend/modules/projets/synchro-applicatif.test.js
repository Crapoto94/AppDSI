// Tests de la projection du plan d'une application Vibe dans les modules natifs du projet (partie sans base).
// Lancer : node --test backend/modules/projets/synchro-applicatif.test.js
const test = require('node:test');
const assert = require('node:assert');
const { construire, membres } = require('./synchro-applicatif');

const plan = {
    application: { code: 'vibearchives', nom: 'VibeArchives' },
    lancement: null,
    synthese: { avancement: 11.4 },
    phases: [
        { ordre: 0, titre: 'Initialisation', decalage_mois: 0, duree_mois: 1, jalon: 'J0 : feu vert', jalon_decision: null },
        { ordre: 1, titre: 'Cadrage', decalage_mois: 1, duree_mois: 2, jalon: 'J1 : cadrage validé', jalon_decision: 'COPIL' },
        { ordre: 2, titre: 'Sans jalon', decalage_mois: 3, duree_mois: 1, jalon: null },
    ],
    etapes: [
        { phase_ordre: 0, numero: '0.1', titre: 'Vision', livrable: 'Note', responsable: 'DSI', instance: null, etat: 'fait', decalage_mois: 0, duree_mois: 1 },
        { phase_ordre: 1, numero: '1.1', titre: 'Cadrage', livrable: null, responsable: 'Chef de projet', instance: 'COPIL', etat: 'en_cours', decalage_mois: 1, duree_mois: 1.5 },
        { phase_ordre: 1, numero: '1.2', titre: 'Arbitrage', etat: 'bloque', decalage_mois: 2, duree_mois: 1 },
    ],
    instances: [{ nom: 'Comité de pilotage', role: 'Pilotage', frequence: 'Mensuelle', composition: 'DGS (présidence)\nDirecteur des systèmes d’information : Marc CHEVALIER' }],
    reunions: [{ instance: 'Comité de pilotage', mois: 3, date_reunion: null, ordre_du_jour: 'Point d’étape' }, { instance: 'X', mois: null, date_reunion: null }],
};

test('phases, étapes et jalons deviennent groupes, activités et jalons datés depuis M0', () => {
    const e = construire(plan, '2027-01-01');
    assert.deepStrictEqual(e.groupes.map((g) => g.source_ref), ['phase:0', 'phase:1', 'phase:2']);
    assert.strictEqual(e.taches.length, 3);
    const t = e.taches[1];
    assert.strictEqual(t.source_ref, 'etape:1.1');
    assert.strictEqual(t.groupe_ref, 'phase:1');
    assert.strictEqual(t.titre, '1.1 Cadrage');
    assert.strictEqual(t.statut, 'en_cours');
    assert.strictEqual(t.date_debut, '2027-02-01');
    assert.strictEqual(t.date_fin, '2027-03-16');
    assert.match(t.description, /Responsable : Chef de projet/);
    assert.deepStrictEqual(e.taches.map((x) => x.statut), ['terminee', 'en_cours', 'bloquee']);
    assert.strictEqual(e.jalons.length, 2, 'une phase sans jalon ne crée pas de jalon');
    assert.deepStrictEqual(e.jalons.map((j) => [j.date_jalon, j.atteint, j.type]), [['2027-02-01', 1, 'jalon'], ['2027-04-01', 0, 'decision']]);
    assert.strictEqual(e.avancement, 11);
});

test('les instances deviennent des comités, avec les personnes nommées seulement quand elles le sont', () => {
    const e = construire(plan, '2027-01-01');
    assert.strictEqual(e.comites[0].source_ref, 'instance:comité de pilotage');
    assert.deepStrictEqual(e.comites[0].membres, [
        { fonction: null, nom: 'DGS (présidence)' },
        { fonction: 'Directeur des systèmes d’information', nom: 'Marc CHEVALIER' },
    ]);
    assert.deepStrictEqual(membres('Rôle : sans nom propre'), [{ fonction: null, nom: 'Rôle : sans nom propre' }]);
});

test('les réunions sont datées depuis M0 ; une réunion sans date ni mois est ignorée', () => {
    const e = construire(plan, '2027-01-01');
    assert.strictEqual(e.reunions.length, 1);
    assert.strictEqual(e.reunions[0].date, '2027-04-01');
});

test('avec une date de lancement, la date prévue d’une étape fixe sa fin', () => {
    const e = construire({ ...plan, lancement: '2027-03-15', etapes: [{ ...plan.etapes[0], date_prevue: '2027-03-31' }] }, '2027-03-15');
    assert.strictEqual(e.taches[0].date_debut, '2027-03-15');
    assert.strictEqual(e.taches[0].date_fin, '2027-03-31');
});

test('risques et arbitrages sont repris avec une clé stable ; un état inconnu prend la valeur par défaut', () => {
    const e = construire({ ...plan, risques: [{ intitule: 'Retard GED', probabilite: 'Forte', impact: 'Fort', etat: 'actif' }, { intitule: '' }],
        arbitrages: [{ numero: 'AR-01', intitule: 'Choix du SAE', instance: 'COPIL', echeance: 'M2', etat: 'bizarre', decision: null }] }, '2027-01-01');
    assert.deepStrictEqual(e.risques.map((r) => [r.source_ref, r.etat]), [['risque:retard ged', 'actif']]);
    assert.deepStrictEqual(e.arbitrages.map((a) => [a.source_ref, a.etat, a.instance]), [['arbitrage:AR-01', 'ouvert', 'COPIL']]);
});

test('actions de communication et demandes du métier sont reprises ; date invalide ignorée', () => {
    const e = construire({ ...plan, communication: [{ moment: 'Lancement', action: 'Note aux directions', cible: 'Directions', etat: 'fait' }, { action: '' }],
        demandes: [{ numero: 'D-01', date_demande: 'pas une date', source: 'Service des archives', demande: 'Import CINDOC', reponse: 'Lot 6', statut: 'integree', reference: 'lot 6' }] }, '2027-01-01');
    assert.deepStrictEqual(e.communications.map((c) => [c.source_ref, c.etat]), [['communication:lancement:note aux directions', 'fait']]);
    assert.deepStrictEqual(e.demandes.map((d) => [d.source_ref, d.date_demande, d.demandeur, d.statut]), [['demande:D-01', null, 'Service des archives', 'integree']]);
});
