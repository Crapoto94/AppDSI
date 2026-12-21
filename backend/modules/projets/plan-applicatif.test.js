// Tests du contrat « projet ↔ Hub » (partie sans base de données).
// Lancer : node --test backend/modules/projets/plan-applicatif.test.js
const test = require('node:test');
const assert = require('node:assert');
const { normaliserPlan, ajouterMois, jalonsDates, HISTORIQUE_MAX } = require('./plan-applicatif');

const exemple = () => ({
    contrat: 1,
    application: { code: 'VibeArchives', nom: 'VibeArchives', version: '0.1', url: 'https://archives.ivry.local' },
    genere_le: '2026-12-21T10:00:00Z',
    lancement: null,
    synthese: { avancement: 11, phase_en_cours: 'Initialisation', prochain_jalon: 'J0', arbitrages_ouverts: 12, etapes_bloquees: 0, inconnu: 'x' },
    phases: [{ ordre: 0, titre: 'Initialisation', decalage_mois: 0, duree_mois: 1, jalon: 'J0 : feu vert', jalon_decision: null }],
    etapes: [{ phase_ordre: 0, numero: '0.1', titre: 'Note', livrable: 'Note', responsable: 'DSI', instance: 'COPIL', etat: 'fait', decalage_mois: 0, duree_mois: 1, date_prevue: null, date_reelle: '2026-12-21', secret: 'ignoré' }],
    instances: [{ nom: 'Comité de pilotage', role: '…', composition: 'DGS (présidence)\nDSI', frequence: 'Trimestrielle', frequence_mois: 3 }],
    reunions: [{ instance: 'Comité de pilotage', mois: 3, date_reunion: null, ordre_du_jour: '…' }],
    arbitrages: [{ numero: 'AR-01', intitule: '…', instance: '…', echeance: '…', etat: 'ouvert', decision: null }],
    risques: [{ intitule: '…', probabilite: 'Forte', impact: 'Fort', etat: 'actif' }],
    communication: [{ moment: '…', action: '…', cible: '…', etat: 'a_faire' }],
    champ_futur: { a: 1 },
});

test('un plan conforme est accepté et normalisé', () => {
    const { plan, erreur } = normaliserPlan(exemple(), 'vibearchives');
    assert.equal(erreur, undefined);
    assert.equal(plan.application.code, 'vibearchives');
    assert.equal(plan.lancement, null);
    assert.equal(plan.etapes[0].etat, 'fait');
    assert.equal(plan.instances[0].composition, 'DGS (présidence)\nDSI');
    assert.equal(plan.reunions[0].mois, 3);
});

test('les champs inconnus sont ignorés', () => {
    const { plan } = normaliserPlan(exemple());
    assert.equal(plan.champ_futur, undefined);
    assert.equal(plan.synthese.inconnu, undefined);
    assert.equal(plan.etapes[0].secret, undefined);
});

test('contrat absent ou différent de 1 : refus', () => {
    const b = exemple(); delete b.contrat;
    assert.equal(normaliserPlan(b).statut, 400);
    assert.equal(normaliserPlan({ ...exemple(), contrat: 2 }).statut, 400);
});

test('un tableau attendu qui n’en est pas un : refus ; absent : tableau vide', () => {
    assert.match(normaliserPlan({ ...exemple(), etapes: 'x' }).erreur, /etapes/);
    const b = exemple(); delete b.risques;
    assert.deepEqual(normaliserPlan(b).plan.risques, []);
});

test('corps non objet, lancement invalide, application sans code : refus', () => {
    assert.equal(normaliserPlan(null).statut, 400);
    assert.equal(normaliserPlan([1]).statut, 400);
    assert.equal(normaliserPlan({ ...exemple(), lancement: 'demain' }).statut, 400);
    assert.equal(normaliserPlan({ ...exemple(), application: {} }).statut, 400);
    assert.equal(normaliserPlan({ ...exemple(), application: {} }, 'cle').plan.application.code, 'cle');
});

test('plan trop volumineux : 413', () => {
    const b = exemple();
    b.risques = Array.from({ length: 900 }, () => ({ intitule: 'x'.repeat(1500) }));
    assert.equal(normaliserPlan(b).statut, 413);
});

test('un état inconnu devient null', () => {
    const b = exemple(); b.etapes[0].etat = 'termine';
    assert.equal(normaliserPlan(b).plan.etapes[0].etat, null);
});

test('mois relatifs → dates quand le lancement est fixé', () => {
    assert.equal(ajouterMois('2027-01-15', 0), '2027-01-15');
    assert.equal(ajouterMois('2027-01-15', 3), '2027-04-15');
    assert.equal(ajouterMois('2027-01-01', 0.5), '2027-01-16');
    assert.equal(ajouterMois('2027-11-01', 2), '2028-01-01');
    assert.equal(ajouterMois('2027-01-31', 1), '2027-02-28');
    const { plan } = normaliserPlan({ ...exemple(), lancement: '2027-01-04' });
    assert.deepEqual(jalonsDates(plan), [{ titre: 'J0 : feu vert', date_jalon: '2027-02-04', atteint: 1, phase: 'Initialisation' }]);
    assert.deepEqual(jalonsDates(normaliserPlan(exemple()).plan), []);
});

test('historique limité à 20 copies', () => assert.equal(HISTORIQUE_MAX, 20));
