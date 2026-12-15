// Statistiques de téléphonie de la hotline (import des rapports Excel CCSupervisor).
const express = require('express');
const multer = require('multer');
const { authenticateJWT } = require('../../shared/middleware');
const { authenticateTicketAdmin } = require('./middleware/ticket-permissions');
const service = require('./services/hotline-stats.service');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } });

// GET /api/tickets/hotline/stats?from=AAAA-MM-JJ&to=AAAA-MM-JJ&pilot=2988
router.get('/stats', authenticateJWT, async (req, res) => {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    const from = re.test(String(req.query.from || '')) ? String(req.query.from) : null;
    const to = re.test(String(req.query.to || '')) ? String(req.query.to) : null;
    try {
        res.json(await service.getStats({ from, to, pilot: req.query.pilot ? String(req.query.pilot) : null }));
    } catch (e) {
        console.error('[Hotline] stats:', e);
        res.status(500).json({ message: 'Erreur lors du calcul des statistiques de téléphonie' });
    }
});

// POST /api/tickets/hotline/import (fichier .xlsx/.xlsm « Pilote - Detailed_Report »)
router.post('/import', authenticateTicketAdmin, upload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ message: 'Aucun fichier reçu' });
    if (!/\.(xlsx|xlsm|xls)$/i.test(req.file.originalname || '')) {
        return res.status(400).json({ message: 'Format attendu : fichier Excel (.xlsx, .xlsm, .xls)' });
    }
    try {
        const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        res.json(await service.importWorkbook(req.file.buffer, { filename: name, username: req.user?.username }));
    } catch (e) {
        console.error('[Hotline] import:', e.message);
        res.status(400).json({ message: e.message });
    }
});

module.exports = router;
