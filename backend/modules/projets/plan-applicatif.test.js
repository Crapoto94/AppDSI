// Tests du contrat « projet ↔ Hub » (partie sans base de données).
// Lancer : node --test backend/modules/projets/plan-applicatif.test.js
const test = require('node:test');
const assert = require('node:assert');
const { normaliserPlan, ajouterMois, jalonsDates, HISTORIQUE_MAX, LIBELLES_DEMANDES, ETATS } = require('./plan-applicatif');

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

// ─── Documentation de l'application (contrat § 5) ───
const { normaliserDocument, statutDepot, sha256, cheminSur, estDocumentApplication, DOC_TAILLE_MAX } = require('./plan-applicatif');

const docExemple = (contenu = '# Manifeste\n') => {
    const buffer = Buffer.from(contenu, 'utf8');
    return {
        contrat: 1, application: { code: 'vibearchives', nom: 'VibeArchives', version: '0.3' },
        chemin: 'MANIFEST.md', titre: "Manifeste de l'application", categorie: 'manifeste', type_mime: 'text/markdown',
        sha256: sha256(buffer), contenu_base64: buffer.toString('base64'),
    };
};

test('document conforme : décodé, empreinte vérifiée', () => {
    const { doc, erreur } = normaliserDocument(docExemple());
    assert.equal(erreur, undefined);
    assert.equal(doc.nom_fichier, 'MANIFEST.md');
    assert.equal(doc.buffer.toString('utf8'), '# Manifeste\n');
    assert.equal(doc.categorie, 'manifeste');
    assert.equal(doc.type_mime, 'text/markdown');
});

test('empreinte différente du contenu : refus', () => {
    const b = docExemple(); b.sha256 = sha256(Buffer.from('autre chose'));
    const r = normaliserDocument(b);
    assert.equal(r.statut, 400);
    assert.match(r.erreur, /Empreinte/);
});

test('empreinte, base64, chemin et contrat invalides : refus', () => {
    assert.equal(normaliserDocument({ ...docExemple(), sha256: 'abc' }).statut, 400);
    assert.equal(normaliserDocument({ ...docExemple(), contenu_base64: '@@@@' }).statut, 400);
    assert.equal(normaliserDocument({ ...docExemple(), contrat: 2 }).statut, 400);
    for (const c of ['../secret', 'a/../../b', '/etc/passwd', 'C:/x', 'a/./b', '']) assert.equal(normaliserDocument({ ...docExemple(), chemin: c }).statut, 400, c);
    assert.equal(cheminSur('a//b'), 'a/b');
    assert.equal(cheminSur('DIP\\00-vision\\VISION.md'), 'DIP/00-vision/VISION.md');
});

test('catégorie inconnue → autre ; type MIME invalide → application/octet-stream ; titre par défaut = nom du fichier', () => {
    const { doc } = normaliserDocument({ ...docExemple(), categorie: 'divers', type_mime: 'pas un type', titre: '' });
    assert.equal(doc.categorie, 'autre');
    assert.equal(doc.type_mime, 'application/octet-stream');
    assert.equal(doc.titre, 'MANIFEST.md');
});

test('document de plus de 20 Mo : 413 (sans décoder)', () => {
    const b = docExemple(); b.contenu_base64 = 'A'.repeat(Math.ceil((DOC_TAILLE_MAX + 10) / 3) * 4);
    assert.equal(normaliserDocument(b).statut, 413);
});

test('statut du dépôt : cree, version, inchange', () => {
    const h = sha256(Buffer.from('x'));
    assert.equal(statutDepot(null, h), 'cree');
    assert.equal(statutDepot({ sha256: h }, h), 'inchange');
    assert.equal(statutDepot({ sha256: sha256(Buffer.from('y')) }, h), 'version');
});

test('repérage des documents envoyés par une application', () => {
    assert.equal(estDocumentApplication({ metadata: { source: 'application' } }), true);
    assert.equal(estDocumentApplication({ metadata: {} }), false);
    assert.equal(estDocumentApplication(null), false);
});

test('demandes du métier : absentes (ancien socle) → liste vide', () => {
    assert.deepEqual(normaliserPlan(exemple()).plan.demandes, []);
    assert.deepEqual(normaliserPlan({ ...exemple(), demandes: null }).plan.demandes, []);
    assert.match(normaliserPlan({ ...exemple(), demandes: 'x' }).erreur, /demandes/);
});

test('demandes du métier : normalisation, statut inconnu → nouvelle, date invalide → null', () => {
    const { plan } = normaliserPlan({ ...exemple(), demandes: [
        { numero: 'DA-01', date_demande: '2026-12-18', source: 'Service des archives', demande: 'Reproduire le menu des 5 C', reponse: 'Intégré au menu', statut: 'integree', reference: 'MANIFEST § 3', secret: 'x' },
        { numero: 'DA-02', date_demande: 'hier', demande: '…', statut: 'acceptee' },
        { numero: 'DA-03' },
    ] });
    assert.deepEqual(plan.demandes[0], { numero: 'DA-01', date_demande: '2026-12-18', source: 'Service des archives', demande: 'Reproduire le menu des 5 C', reponse: 'Intégré au menu', statut: 'integree', reference: 'MANIFEST § 3' });
    assert.equal(plan.demandes[1].date_demande, null);
    assert.equal(plan.demandes[1].statut, 'nouvelle');
    assert.equal(plan.demandes[2].statut, 'nouvelle');
    assert.equal(plan.demandes[2].reponse, null);
    for (const s of ETATS.demandes) assert.ok(LIBELLES_DEMANDES[s]);
});

test('demandes du métier : textes tronqués', () => {
    const { plan } = normaliserPlan({ ...exemple(), demandes: [{ numero: 'N'.repeat(50), source: 's'.repeat(500), demande: 'd'.repeat(5000), reponse: 'r'.repeat(5000), reference: 'f'.repeat(400), statut: 'en_attente' }] });
    const d = plan.demandes[0];
    assert.equal(d.numero.length, 30);
    assert.equal(d.source.length, 300);
    assert.equal(d.demande.length, 4000);
    assert.equal(d.reponse.length, 4000);
    assert.equal(d.reference.length, 300);
    assert.equal(d.statut, 'en_attente');
});
