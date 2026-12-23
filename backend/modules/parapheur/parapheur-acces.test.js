// Lancer : node --test backend/modules/parapheur/parapheur-acces.test.js
const test = require('node:test'); const assert = require('node:assert'); const express = require('express');
const { creerAcces } = require('./parapheur-acces'); const { creerRouteur, preparer } = require('./parapheur-apps');
const D = { 1: { created_by_username: 'Auteur', emails: ['signe@ivry94.fr'], virement: false }, 2: { created_by_username: 'autre', emails: ['x@ivry94.fr'], virement: true } };
const acces = creerAcces({ charger: async (id) => D[id] || null, delegation: async (a, b) => a === 'signe@ivry94.fr' && b === 'delegue@ivry94.fr', virements: async (u) => u.username === 'budget', isAdminLike: (u) => u.role === 'admin' });
const droits = async (id, u) => { const a = await acces(id, u); return [a.lecture, a.gestion]; };

test('lecture : créateur, signataire, délégataire, administration ; refus pour les autres', async () => {
    assert.deepEqual(await droits(1, { username: 'auteur' }), [true, true]); assert.deepEqual(await droits(1, { username: 'a', role: 'admin' }), [true, true]);
    assert.deepEqual(await droits(1, { username: 'x', email: 'Signe@ivry94.fr' }), [true, false]); assert.deepEqual(await droits(1, { username: 'signe' }), [true, false]);
    assert.deepEqual(await droits(1, { username: 'd', email: 'delegue@ivry94.fr' }), [true, false]);
    assert.deepEqual(await droits(1, { username: 'tiers', email: 'tiers@ivry94.fr' }), [false, false]); assert.deepEqual(await droits(1, {}), [false, false]);
    assert.deepEqual(await droits(1, { scope: 'parapheur_external', email: 'signe@ivry94.fr' }), [false, false]);
});
test('virements de crédits : les agents chargés du budget lisent ces dossiers seulement', async () => { assert.deepEqual(await droits(2, { username: 'budget' }), [true, false]); assert.deepEqual(await droits(1, { username: 'budget' }), [false, false]); });
test('dossier inconnu', async () => { assert.equal((await acces(9, { role: 'admin' })).existe, false); });

const corps = { titre: 'Réponse', application: 'VibeCourrier', demandeur: 'Agent Essai', document: { nom: 'r.pdf', contenu: Buffer.from('%PDF-1.7 essai').toString('base64') }, signataires: [{ email: 'A@ivry94.fr', nom: 'A', type: 'simple', positions: [{ page: 1, x: 10, y: 20, w: 200, h: 62 }] }] };
test('dépôt : contenu contrôlé, options internes ignorées', () => {
    const r = preparer({ ...corps, mail_scope: 'x' }, 'vibecourrier'); assert.equal(r.user.username, 'app:vibecourrier'); assert.equal(r.user.displayName, 'Agent Essai (VibeCourrier)'); assert.equal(r.payload.signataires[0].signatureMode, 'simple'); assert.equal(r.payload.mail_scope, undefined);
    for (const x of [{ titre: '' }, { signataires: [] }, { document: { contenu: Buffer.from('MZ').toString('base64') } }, { signataires: [{ email: 'non', positions: [] }] }]) assert.throws(() => preparer({ ...corps, ...x }, 'app'));
});
test('chaque application ne voit que ses dossiers, et seulement par l’API Ville', async (t) => {
    const annules = []; const service = { dossierPourAcces: async (id) => ({ 1: { created_by_username: 'app:vibecourrier' }, 2: { created_by_username: 'app:autre' } }[id] || null), getDetail: async (id) => ({ id, status: 'en_cours', documents: [], signataires: [{ nom: 'A', email: 'a@x.fr', token: 'SECRET' }] }), listCreated: async (u) => [{ id: 1, message: u }], cancel: async (id) => { annules.push(id); return { success: true }; }, createParapheur: async () => ({ id: 3, reference: 'P3' }), getSignedDocument: async () => ({ buffer: Buffer.from('%PDF-') }) };
    const app = express(); app.use(express.json({ limit: '5mb' })); app.use((req, res, next) => { const k = req.headers['x-cle']; if (k) req.apiKey = { scope: k === 'rw' ? '*' : 'tickets', permissions: 'read_write' }; next(); }); app.use('/p', creerRouteur(service));
    const s = app.listen(0); t.after(() => s.close()); const q = async (u, o = {}, h = { 'x-cle': 'rw', 'x-parapheur-app': 'vibecourrier' }) => { const r = await fetch(`http://127.0.0.1:${s.address().port}/p${u}`, { ...o, headers: { 'content-type': 'application/json', ...h } }); return [r.status, await r.text()]; };
    assert.equal((await q('/1', {}, {}))[0], 403); assert.equal((await q('/1', {}, { 'x-parapheur-app': 'vibecourrier' }))[0], 403); assert.equal((await q('/1', {}, { 'x-cle': 'autre', 'x-parapheur-app': 'vibecourrier' }))[0], 403);
    const [st, txt] = await q('/1'); assert.equal(st, 200); assert.ok(!txt.includes('SECRET') && !txt.includes('a@x.fr')); assert.equal((await q('/2'))[0], 404); assert.equal((await q('/2/annuler', { method: 'POST', body: '{}' }))[0], 404); assert.equal((await q('/2/document/1'))[0], 404);
    assert.equal((await q('/1/annuler', { method: 'POST', body: '{}' }))[0], 200); assert.deepEqual(annules, [1]); assert.equal((await q('/', { method: 'POST', body: JSON.stringify(corps) }))[0], 201); assert.equal((await q('/1/document/1'))[0], 200);
});
