/** Portails publics (/api/portails-publics) : vérification pour les relais de la DMZ, réglages (superadministrateur). */
'use strict';
const express = require('express');
const { authenticateAdmin } = require('../../shared/middleware');
const service = require('./portails.service');
const R = require('./portails.regles');

const connu = (code) => R.PORTAILS.some((p) => p.code === code);

// Appelée par nginx (auth_request) : 204 = laisser passer, 401 = refuser. Aucune donnée renvoyée. Jamais relayée vers internet.
const verification = express.Router();
verification.get('/verifier/:code', async (req, res) => {
    if (!connu(req.params.code)) return res.sendStatus(204);
    try {
        const { refus } = await service.verifier(req.params.code, R.normaliser(req.headers['x-client-ip']));
        res.sendStatus(refus ? 401 : 204);
    } catch { res.sendStatus(204); }
});

const admin = express.Router();
admin.use(authenticateAdmin);
admin.get('/', async (req, res) => {
    try { res.json(await service.etat()); } catch (e) { res.status(500).json({ message: e.message }); }
});
// Essai du service qui donne le pays, avec une adresse publique connue (serveur de noms de Google).
admin.post('/essai', async (req, res) => {
    const ip = R.normaliser(req.body?.ip || '8.8.8.8');
    if (!R.publique(ip)) return res.status(400).json({ message: 'Adresse internet attendue (exemple : 8.8.8.8)' });
    const pays = await service.pays(ip);
    res.json({ ip, pays, france: pays ? R.FRANCE.includes(pays) : null });
});
admin.put('/:code', async (req, res) => {
    if (!connu(req.params.code)) return res.status(404).json({ message: 'Portail inconnu' });
    if (typeof req.body?.etranger !== 'boolean') return res.status(400).json({ message: 'Choix attendu : étranger autorisé ou interdit' });
    try {
        await service.regler(req.params.code, req.body.etranger, req.user.username);
        console.log(`[PORTAILS] ${req.params.code} : étranger ${req.body.etranger ? 'autorisé' : 'interdit'} par ${req.user.username}`);
        res.json(await service.etat());
    } catch (e) { res.status(500).json({ message: e.message }); }
});

module.exports = { verification, admin };
