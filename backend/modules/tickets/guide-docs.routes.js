// Guide du support (/tickets/guide) : lecture et modification en ligne des
// fichiers Markdown du dossier « Process tickets ».
//
// Les fichiers du dépôt restent la version de référence (livrée avec le code).
// Une modification faite depuis /admin/tickets est enregistrée en base
// (hub_tickets.guide_docs) et prime sur le fichier ; chaque enregistrement est
// historisé (hub_tickets.guide_docs_history). « Revenir au fichier » supprime la
// version en base. On n'écrit jamais dans le dossier monté : un fichier modifié
// sur le serveur bloquerait le `git pull` du déploiement.
const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const { authenticateJWT } = require('../../shared/middleware');
const { authenticateTicketAdmin } = require('./middleware/ticket-permissions');
const { pgDb } = require('../../shared/database');

// Dossier « Process tickets » : surcharge, dépôt (dev), montage Docker.
const DIR_CANDIDATES = [
    process.env.PROCESS_TICKETS_DIR,
    path.join(__dirname, '..', '..', '..', 'Process tickets'),
    '/app/process-tickets',
].filter(Boolean);

function docsDir() {
    for (const d of DIR_CANDIDATES) {
        try { if (fs.statSync(d).isDirectory()) return d; } catch (_) { /* suivant */ }
    }
    return null;
}

// Nom de fichier .md simple, sans chemin : rien hors du dossier.
const NAME_RE = /^[\w .()'-]+\.md$/i;
function safeName(name) {
    const n = String(name || '');
    return NAME_RE.test(n) && path.basename(n) === n ? n : null;
}

function readFileDoc(name) {
    const dir = docsDir();
    if (!dir) return null;
    try {
        const p = path.join(dir, name);
        return { content: fs.readFileSync(p, 'utf-8'), mtime: fs.statSync(p).mtime };
    } catch (_) { return null; }
}

let tablesReady = null;
function ensureTables() {
    if (!tablesReady) {
        tablesReady = (async () => {
            await pgDb.run(`
                CREATE TABLE IF NOT EXISTS hub_tickets.guide_docs (
                    name VARCHAR(255) PRIMARY KEY,
                    content TEXT NOT NULL,
                    updated_by VARCHAR(255),
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )`);
            await pgDb.run(`
                CREATE TABLE IF NOT EXISTS hub_tickets.guide_docs_history (
                    id SERIAL PRIMARY KEY,
                    name VARCHAR(255) NOT NULL,
                    content TEXT NOT NULL,
                    action VARCHAR(20) NOT NULL DEFAULT 'save',
                    saved_by VARCHAR(255),
                    saved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )`);
            await pgDb.run('CREATE INDEX IF NOT EXISTS idx_guide_docs_history_name ON hub_tickets.guide_docs_history(name, saved_at DESC)');
        })().catch(e => { tablesReady = null; throw e; });
    }
    return tablesReady;
}

const who = req => req.user?.username || req.user?.email || null;

// Liste : fichiers .md du dossier + documents présents seulement en base.
router.get('/guide-docs', authenticateTicketAdmin, async (req, res) => {
    try {
        await ensureTables();
        const dir = docsDir();
        const files = dir ? fs.readdirSync(dir).filter(f => /\.md$/i.test(f) && safeName(f)) : [];
        const rows = await pgDb.all('SELECT name, updated_by, updated_at FROM hub_tickets.guide_docs');
        const byName = new Map(rows.map(r => [r.name, r]));
        const names = [...new Set([...files, ...rows.map(r => r.name)])].sort();
        res.json({
            dir_found: !!dir,
            docs: names.map(name => {
                const r = byName.get(name);
                const f = files.includes(name) ? readFileDoc(name) : null;
                return {
                    name,
                    in_repo: !!f,
                    file_mtime: f?.mtime || null,
                    overridden: !!r,
                    updated_by: r?.updated_by || null,
                    updated_at: r?.updated_at || null,
                };
            }),
        });
    } catch (e) { res.status(500).json({ message: e.message }); }
});

// Contenu effectif (base sinon fichier) : lu par la visionneuse du guide.
router.get('/guide-docs/:name', authenticateJWT, async (req, res) => {
    try {
        const name = safeName(req.params.name);
        if (!name) return res.status(400).json({ message: 'Nom de document invalide' });
        await ensureTables();
        const row = await pgDb.get('SELECT content, updated_by, updated_at FROM hub_tickets.guide_docs WHERE name = $1', [name]);
        const file = readFileDoc(name);
        if (!row && !file) return res.status(404).json({ message: 'Document introuvable' });
        res.json({
            name,
            content: row ? row.content : file.content,
            source: row ? 'db' : 'file',
            updated_by: row?.updated_by || null,
            updated_at: row?.updated_at || file?.mtime || null,
            file_content: req.query.with_file === '1' && file ? file.content : undefined,
        });
    } catch (e) { res.status(500).json({ message: e.message }); }
});

router.put('/guide-docs/:name', authenticateTicketAdmin, async (req, res) => {
    try {
        const name = safeName(req.params.name);
        if (!name) return res.status(400).json({ message: 'Nom de document invalide' });
        const content = req.body?.content;
        if (typeof content !== 'string') return res.status(400).json({ message: 'Contenu manquant' });
        if (content.length > 2 * 1024 * 1024) return res.status(413).json({ message: 'Document trop volumineux (2 Mo max)' });
        await ensureTables();
        // Conflit : quelqu'un a enregistré depuis l'ouverture de l'éditeur.
        const current = await pgDb.get('SELECT updated_at, updated_by FROM hub_tickets.guide_docs WHERE name = $1', [name]);
        const base = req.body?.base_updated_at;
        if (current && base !== undefined && base !== null
            && new Date(current.updated_at).getTime() !== new Date(base).getTime()) {
            return res.status(409).json({ message: `Modifié entre-temps par ${current.updated_by || 'un autre administrateur'} : rechargez avant d'enregistrer.` });
        }
        const user = who(req);
        const row = await pgDb.get(`
            INSERT INTO hub_tickets.guide_docs (name, content, updated_by, updated_at)
            VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
            ON CONFLICT (name) DO UPDATE SET content = EXCLUDED.content, updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP
            RETURNING updated_at, updated_by`, [name, content, user]);
        await pgDb.run('INSERT INTO hub_tickets.guide_docs_history (name, content, action, saved_by) VALUES ($1, $2, $3, $4)',
            [name, content, 'save', user]);
        res.json({ ok: true, source: 'db', updated_at: row.updated_at, updated_by: row.updated_by });
    } catch (e) { res.status(500).json({ message: e.message }); }
});

// Revenir à la version du dépôt : la version en base est supprimée (gardée dans l'historique).
router.delete('/guide-docs/:name', authenticateTicketAdmin, async (req, res) => {
    try {
        const name = safeName(req.params.name);
        if (!name) return res.status(400).json({ message: 'Nom de document invalide' });
        if (!readFileDoc(name)) return res.status(400).json({ message: "Ce document n'existe pas dans le dépôt : impossible d'y revenir." });
        await ensureTables();
        const row = await pgDb.get('SELECT content FROM hub_tickets.guide_docs WHERE name = $1', [name]);
        if (row) {
            await pgDb.run('INSERT INTO hub_tickets.guide_docs_history (name, content, action, saved_by) VALUES ($1, $2, $3, $4)',
                [name, row.content, 'revert', who(req)]);
            await pgDb.run('DELETE FROM hub_tickets.guide_docs WHERE name = $1', [name]);
        }
        res.json({ ok: true, source: 'file' });
    } catch (e) { res.status(500).json({ message: e.message }); }
});

router.get('/guide-docs/:name/history', authenticateTicketAdmin, async (req, res) => {
    try {
        const name = safeName(req.params.name);
        if (!name) return res.status(400).json({ message: 'Nom de document invalide' });
        await ensureTables();
        const rows = await pgDb.all(`
            SELECT id, action, saved_by, saved_at, length(content) AS size
            FROM hub_tickets.guide_docs_history WHERE name = $1 ORDER BY saved_at DESC, id DESC LIMIT 100`, [name]);
        res.json(rows);
    } catch (e) { res.status(500).json({ message: e.message }); }
});

router.get('/guide-docs/:name/history/:id', authenticateTicketAdmin, async (req, res) => {
    try {
        const name = safeName(req.params.name);
        if (!name) return res.status(400).json({ message: 'Nom de document invalide' });
        await ensureTables();
        const row = await pgDb.get('SELECT id, content, action, saved_by, saved_at FROM hub_tickets.guide_docs_history WHERE name = $1 AND id = $2',
            [name, parseInt(req.params.id, 10)]);
        if (!row) return res.status(404).json({ message: 'Version introuvable' });
        res.json(row);
    } catch (e) { res.status(500).json({ message: e.message }); }
});

module.exports = router;
