/**
 * Comptes d'une application (administrateur, service, API…) : type, identifiant, mot de passe.
 *
 * Sécurité :
 *  - mot de passe chiffré au repos (AES-256-GCM, shared/secretbox, usage « carto-comptes ») ;
 *  - jamais renvoyé dans les listes : il n'est déchiffré qu'à la demande (POST …/reveal) ;
 *  - lecture, consultation et modification réservées à ceux qui peuvent modifier la fiche
 *    (administrateurs de la cartographie, chef de projet de l'application) ;
 *  - chaque consultation et chaque modification est tracée dans le journal de la fiche.
 */
const { pool } = require('../../shared/database');
const { createSecretBox } = require('../../shared/secretbox');
const { SECRET_KEY, PREVIOUS_SECRET_KEYS } = require('../../shared/config');

const box = createSecretBox(SECRET_KEY, 'carto-comptes', PREVIOUS_SECRET_KEYS);
const KINDS = ['Administrateur', 'Service', 'API', 'Base de données', 'Test', 'Autre'];
const q = (sql, params) => pool.query(sql, params);
const err = (res, e) => { console.error('[carto/comptes]', e.message || e); res.status(500).json({ message: e.message || String(e) }); };
const pub = (r) => ({ id: r.id, object_id: r.object_id, kind: r.kind, login: r.login, has_secret: !!r.secret, url: r.url, notes: r.notes, updated_at: r.updated_at, updated_by: r.updated_by });

module.exports = (ctrl) => {
    /** Objet et droit d'accès aux comptes (= droit de modifier la fiche). */
    async function guard(req, res, objectId) {
        const a = await ctrl.access(req);
        const o = (await q('SELECT * FROM carto.objects WHERE id = $1', [objectId])).rows[0];
        if (!o) { res.status(404).json({ message: 'Objet introuvable' }); return null; }
        if (!(await ctrl.canEditObject(a, o))) { res.status(403).json({ message: 'Comptes réservés aux administrateurs de la cartographie et au chef de projet de l\'application.' }); return null; }
        return { a, o };
    }
    async function accountOf(req, res) {
        const acc = (await q('SELECT * FROM carto.accounts WHERE id = $1', [req.params.accountId])).rows[0];
        if (!acc) { res.status(404).json({ message: 'Compte introuvable' }); return null; }
        const g = await guard(req, res, acc.object_id);
        return g ? { ...g, acc } : null;
    }
    const clean = (b) => ({
        kind: KINDS.includes(b.kind) ? b.kind : 'Autre',
        login: String(b.login || '').trim().slice(0, 200),
        url: b.url ? String(b.url).trim().slice(0, 500) : null,
        notes: b.notes ? String(b.notes).slice(0, 2000) : null,
    });

    return {
        kinds: (req, res) => res.json(KINDS),

        list: async (req, res) => {
            try {
                const g = await guard(req, res, req.params.id); if (!g) return;
                res.json((await q('SELECT * FROM carto.accounts WHERE object_id = $1 ORDER BY kind, lower(login)', [g.o.id])).rows.map(pub));
            } catch (e) { err(res, e); }
        },

        create: async (req, res) => {
            try {
                const g = await guard(req, res, req.params.id); if (!g) return;
                const c = clean(req.body || {});
                if (!c.login) return res.status(400).json({ message: 'L\'identifiant est obligatoire.' });
                const r = (await q(`INSERT INTO carto.accounts (object_id, kind, login, secret, url, notes, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$7) RETURNING *`,
                    [g.o.id, c.kind, c.login, req.body.password ? box.chiffre(String(req.body.password)) : null, c.url, c.notes, g.a.username])).rows[0];
                await ctrl.journal(g.o.id, 'update', `Compte ajouté : ${c.kind} « ${c.login} »`, g.a.username);
                res.json(pub(r));
            } catch (e) { err(res, e); }
        },

        /** Modifie un compte ; le mot de passe n'est remplacé que s'il est fourni (password: '' = effacer). */
        update: async (req, res) => {
            try {
                const g = await accountOf(req, res); if (!g) return;
                const c = clean({ ...g.acc, ...req.body });
                if (!c.login) return res.status(400).json({ message: 'L\'identifiant est obligatoire.' });
                const pw = req.body.password;
                const secret = pw === undefined ? g.acc.secret : pw === '' ? null : box.chiffre(String(pw));
                const r = (await q(`UPDATE carto.accounts SET kind=$1, login=$2, secret=$3, url=$4, notes=$5, updated_at=now(), updated_by=$6 WHERE id=$7 RETURNING *`,
                    [c.kind, c.login, secret, c.url, c.notes, g.a.username, g.acc.id])).rows[0];
                await ctrl.journal(g.o.id, 'update', `Compte modifié : ${c.kind} « ${c.login} »${pw !== undefined ? ' (mot de passe changé)' : ''}`, g.a.username);
                res.json(pub(r));
            } catch (e) { err(res, e); }
        },

        remove: async (req, res) => {
            try {
                const g = await accountOf(req, res); if (!g) return;
                await q('DELETE FROM carto.accounts WHERE id = $1', [g.acc.id]);
                await ctrl.journal(g.o.id, 'update', `Compte supprimé : ${g.acc.kind} « ${g.acc.login} »`, g.a.username);
                res.json({ ok: true });
            } catch (e) { err(res, e); }
        },

        /** Déchiffre le mot de passe (consultation tracée). */
        reveal: async (req, res) => {
            try {
                const g = await accountOf(req, res); if (!g) return;
                await ctrl.journal(g.o.id, 'note', `Mot de passe consulté : ${g.acc.kind} « ${g.acc.login} »`, g.a.username);
                res.set('Cache-Control', 'no-store');
                res.json({ password: box.dechiffre(g.acc.secret) });
            } catch (e) { err(res, e); }
        },
    };
};
