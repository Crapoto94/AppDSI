// MagApp « Chatbot data.gouv » (BETA) : questions en français sur l'open data de l'État, IA locale.
const express = require('express');
const cron = require('node-cron');
const { authenticateJWT, authenticateAdmin } = require('../../shared/middleware');
const catalog = require('./catalog');
const chat = require('./chat');
const ai = require('./ai');

const router = express.Router();

// Numéro de version (historique généré par scripts/gen-module-changelog.js) ; détail réservé aux administrateurs
router.get('/version', authenticateJWT, (req, res) => {
    let h = { version: '0.1.0', date: '', releases: [] };
    try { h = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'version-history.json'), 'utf8')); } catch { /* pas encore généré */ }
    const admin = ['admin', 'superadmin'].includes(req.user.role);
    res.json({ version: h.version, date: h.date, admin, releases: admin ? h.releases : [] });
});

// GET /api/datagouv/catalog?q=&limit=&offset=&sort=relevance|recent|popular&fresh=1 — liste des jeux en cache + fraîcheur
router.get('/catalog', authenticateJWT, async (req, res) => {
    try {
        const [list, status] = await Promise.all([
            catalog.search(String(req.query.q || ''), {
                limit: req.query.limit, offset: req.query.offset, sort: String(req.query.sort || 'relevance'), freshOnly: req.query.fresh === '1',
                territory: req.query.territory ? String(req.query.territory) : null,
            }),
            catalog.status(),
        ]);
        res.json({ ...list, status });
    } catch (e) {
        console.error('[DataGouv] catalogue :', e.message);
        res.status(500).json({ message: 'Erreur lors de la lecture du catalogue en cache' });
    }
});

router.get('/status', authenticateJWT, async (req, res) => {
    try { res.json(await catalog.status()); } catch (e) { res.status(500).json({ message: e.message }); }
});

// POST /api/datagouv/refresh — rafraîchissement manuel du cache (admin), en tâche de fond
router.post('/refresh', authenticateAdmin, (req, res) => {
    catalog.refresh({ force: true }).catch((e) => console.error('[DataGouv] rafraîchissement :', e.message));
    res.status(202).json({ message: 'Rafraîchissement du catalogue lancé' });
});

// GET /api/datagouv/models — modèles locaux et choix par étape (admin)
router.get('/models', authenticateAdmin, async (req, res) => {
    try { res.json(await ai.describeModels()); } catch (e) { res.status(503).json({ message: e.message }); }
});

// POST /api/datagouv/chat { question, history, context, keep_dataset }
router.post('/chat', authenticateJWT, async (req, res) => {
    try {
        res.json(await chat.ask(req.body || {}));
    } catch (e) {
        console.error('[DataGouv] chat :', e.message);
        res.status(e.status || 500).json({ message: e.message || 'Erreur du chatbot data.gouv' });
    }
});

// POST /api/datagouv/export { dataset_id, resource_id, query, title } — export Excel du résultat.
// La requête est ré-exécutée sur l'API tabulaire de data.gouv.fr : le fichier ne contient que des données
// data.gouv (rien ne vient du navigateur ni de l'IA), avec une feuille « Source » (jeu, fichier, fraîcheur, requête).
router.post('/export', authenticateJWT, async (req, res) => {
    try {
        const XLSX = require('xlsx');
        const mcp = require('./mcp');
        const { dataset_id, resource_id, query, title } = req.body || {};
        if (!/^[\w-]{8,64}$/.test(String(resource_id || ''))) return res.status(400).json({ message: 'Fichier non précisé' });
        const prof = await mcp.profile(resource_id);
        if (!prof) return res.status(400).json({ message: 'Fichier non interrogeable par l’API tabulaire' });
        const result = await mcp.query(resource_id, query || {}, prof); // même requête, mêmes lignes que la réponse affichée
        const ds = dataset_id ? await catalog.get(dataset_id).catch(() => null) : null;
        const cat = await catalog.status().catch(() => null);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(result.rows), 'Données');
        const f = ds ? ds.freshness : null;
        const source = [
            ['Titre', title || ds?.title || ''],
            ['Jeu de données', ds?.title || dataset_id || ''],
            ['Producteur', ds?.organization || ''],
            ['Page data.gouv.fr', ds?.url || ''],
            ['Dernière mise à jour du jeu', ds?.last_modified ? new Date(ds.last_modified).toLocaleDateString('fr-FR') : ''],
            ['Fréquence déclarée', f?.frequency_label || ''],
            ['Liste des jeux mise en cache le', cat?.last_refresh?.finished_at ? new Date(cat.last_refresh.finished_at).toLocaleDateString('fr-FR') : ''],
            ['Requête (API tabulaire data.gouv.fr)', result.url],
            ['Lignes exportées', result.rows.length],
            ['Extrait le', new Date().toLocaleString('fr-FR')],
            ['Avertissement', 'Données lues telles quelles dans data.gouv.fr (licence du producteur) ; aucune valeur produite par l’IA.'],
        ];
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(source), 'Source');
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        const name = `datagouv-${String(title || ds?.title || 'export').normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)}.xlsx`;
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
        res.send(buf);
    } catch (e) {
        console.error('[DataGouv] export :', e.message);
        res.status(500).json({ message: `Export impossible : ${e.message}` });
    }
});

// POST /api/datagouv/coverage — analyse de couverture territoriale par l'IA locale (admin), en tâche de fond, 500 jeux au plus
router.post('/coverage', authenticateAdmin, (req, res) => {
    require('./coverage').analyze({ max: 500 }).catch((e) => console.error('[DataGouv] couverture :', e.message));
    res.status(202).json({ message: 'Analyse de couverture lancée (500 jeux au plus)' });
});

// Nuit : import du catalogue (export de la veille) à 2 h, puis analyse de la couverture territoriale
// par l'IA locale jusqu'à 6 h 30 (jeux nouveaux ou modifiés d'abord, reprise la nuit suivante).
async function nightly() {
    try { await catalog.refresh(); } catch (e) { console.error('[DataGouv] rafraîchissement nocturne :', e.message); }
    const until = new Date(); until.setHours(6, 30, 0, 0);
    if (until.getTime() <= Date.now()) return;
    try { await require('./coverage').analyze({ until }); } catch (e) { console.error('[DataGouv] couverture nocturne :', e.message); }
}
cron.schedule('0 2 * * *', () => { nightly(); }, { timezone: 'Europe/Paris' });
// Au démarrage : import si le cache est vide ou date de plus d'un jour (sans analyse IA, réservée à la nuit).
setTimeout(async () => {
    try {
        const s = await catalog.status();
        const last = s.last_refresh?.finished_at ? new Date(s.last_refresh.finished_at).getTime() : 0;
        if (!s.datasets || Date.now() - last > 26 * 3600 * 1000) await catalog.refresh();
    } catch (e) { console.error('[DataGouv] rafraîchissement initial :', e.message); }
}, 90 * 1000);

module.exports = router;
