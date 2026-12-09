/**
 * Enquête de satisfaction (publique, sans connexion : accès par jeton).
 * Monté sur /api/tickets-satisfaction.
 */
const express = require('express');
const router = express.Router();
const svc = require('./services/satisfaction.service');

// Garde-fou simple contre les abus : 30 requêtes / minute / adresse IP.
const hits = new Map();
router.use((req, res, next) => {
    const now = Date.now();
    const k = req.ip || 'x';
    const list = (hits.get(k) || []).filter((t) => now - t < 60000);
    list.push(now);
    hits.set(k, list);
    if (hits.size > 5000) hits.clear();
    if (list.length > 30) return res.status(429).json({ message: 'Trop de requêtes, réessayez dans une minute.' });
    next();
});

router.get('/:token', async (req, res) => {
    try {
        const s = await svc.getByToken(req.params.token);
        if (!s) return res.status(404).json({ message: 'Lien invalide ou expiré.' });
        res.json({ ticket_id: s.ticket_id, title: s.title, satisfied: s.satisfied, comment: s.comment, responded: !!s.responded_at });
    } catch (e) { res.status(500).json({ message: 'Erreur' }); }
});

router.post('/:token', async (req, res) => {
    try {
        const ok = await svc.respond(req.params.token, { satisfied: req.body?.satisfied, comment: req.body?.comment });
        if (!ok) return res.status(400).json({ message: 'Réponse invalide ou lien expiré.' });
        res.json({ message: 'Merci pour votre réponse.' });
    } catch (e) { res.status(500).json({ message: 'Erreur' }); }
});

module.exports = router;
