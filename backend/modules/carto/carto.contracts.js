/**
 * Contrats d'une application de la cartographie (module /contrats, table hub_contrats.contrats).
 *
 * Deux sources :
 *  - le lien historique du module contrats : contrats.app_id = application MagApp de la fiche (lecture seule ici) ;
 *  - les liens posés depuis la cartographie (carto.contract_links), plusieurs contrats par application et
 *    plusieurs applications par contrat.
 * Les applications « hors gestion DSI » n'ont pas à être liées à un contrat de la DSI.
 */
const { pool } = require('../../shared/database');

const q = (sql, params) => pool.query(sql, params);
const err = (res, e) => { console.error('[carto/contrats]', e.message || e); res.status(500).json({ message: e.message || String(e) }); };
const COLS = `c.id, c.objet, c.raison_sociale, c.tiers, c.type_contrat, c.marche_contrat, c.date_debut, c.date_fin, c.statut, c.montant_2026, c.prevision_2026, c.app_id`;

module.exports = (ctrl) => ({
    list: async (req, res) => {
        try {
            const o = (await q('SELECT id, name, magapp_app_id, attrs FROM carto.objects WHERE id = $1', [req.params.id])).rows[0];
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            const rows = (await q(`
                SELECT ${COLS}, 'carto' AS source, l.created_by AS linked_by FROM carto.contract_links l JOIN hub_contrats.contrats c ON c.id = l.contrat_id WHERE l.object_id = $1
                UNION ALL
                SELECT ${COLS}, 'contrats' AS source, NULL FROM hub_contrats.contrats c
                 WHERE $2::int IS NOT NULL AND c.app_id = $2 AND NOT EXISTS (SELECT 1 FROM carto.contract_links l WHERE l.object_id = $1 AND l.contrat_id = c.id)
                ORDER BY date_fin DESC NULLS LAST`, [o.id, o.magapp_app_id])).rows;
            // suggestions : contrats dont l'objet, le titulaire ou le tiers évoque le nom ou l'éditeur de l'application
            const words = [o.name, o.attrs?.editor].filter(Boolean).flatMap((x) => String(x).split(/[\s/()+,&-]+/)).map((w) => w.trim()).filter((w) => w.length >= 4 && !/^(module|application|logiciel|gestion|ville|ivry|solutions?|groupe)$/i.test(w));
            const sugg = words.length ? (await q(`
                SELECT ${COLS} FROM hub_contrats.contrats c
                WHERE (${words.map((_, i) => `c.objet ILIKE $${i + 2} OR c.raison_sociale ILIKE $${i + 2} OR c.tiers ILIKE $${i + 2}`).join(' OR ')})
                  AND c.id <> ALL($1::int[]) ORDER BY c.date_fin DESC NULLS LAST LIMIT 8`, [rows.map((r) => r.id), ...words.map((w) => `%${w}%`)])).rows : [];
            res.json({ contracts: rows, suggestions: sugg });
        } catch (e) { err(res, e); }
    },

    search: async (req, res) => {
        try {
            const t = String(req.query.q || '').trim();
            if (t.length < 2) return res.json([]);
            res.json((await q(`SELECT ${COLS} FROM hub_contrats.contrats c WHERE c.objet ILIKE $1 OR c.raison_sociale ILIKE $1 OR c.tiers ILIKE $1 OR c.marche_contrat ILIKE $1 OR c.id::text = $2
                ORDER BY (c.statut = 'actif') DESC, c.date_fin DESC NULLS LAST LIMIT 25`, [`%${t}%`, t])).rows);
        } catch (e) { err(res, e); }
    },

    link: async (req, res) => {
        try {
            const a = await ctrl.access(req);
            const o = (await q('SELECT * FROM carto.objects WHERE id = $1', [req.params.id])).rows[0];
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            if (!(await ctrl.canEditObject(a, o))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier cette application.' });
            const c = (await q('SELECT id, objet, raison_sociale FROM hub_contrats.contrats WHERE id = $1', [req.body.contrat_id])).rows[0];
            if (!c) return res.status(404).json({ message: 'Contrat introuvable' });
            await q('INSERT INTO carto.contract_links (object_id, contrat_id, created_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [o.id, c.id, a.username]);
            await ctrl.journal(o.id, 'link', `Contrat lié : n° ${c.id} ${c.objet} (${c.raison_sociale})`, a.username);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },

    unlink: async (req, res) => {
        try {
            const a = await ctrl.access(req);
            const o = (await q('SELECT * FROM carto.objects WHERE id = $1', [req.params.id])).rows[0];
            if (!o) return res.status(404).json({ message: 'Objet introuvable' });
            if (!(await ctrl.canEditObject(a, o))) return res.status(403).json({ message: 'Vous ne pouvez pas modifier cette application.' });
            const r = await q('DELETE FROM carto.contract_links WHERE object_id = $1 AND contrat_id = $2', [o.id, req.params.contratId]);
            if (r.rowCount) await ctrl.journal(o.id, 'unlink', `Contrat délié : n° ${req.params.contratId}`, a.username);
            res.json({ ok: true });
        } catch (e) { err(res, e); }
    },
});
