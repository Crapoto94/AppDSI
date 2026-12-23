// Parapheur ouvert aux applications de la Ville, sans compte ni mot de passe : /api/parapheur-apps.
// L'API Ville (APM) appelle avec sa clé d'écriture et transmet le code de l'application qu'ELLE a identifiée (X-Parapheur-App).
// Une application ne voit et n'annule que les dossiers qu'elle a déposés.
const APP = /^[a-z0-9]{2,40}$/;
const MAX_PDF = 20 * 1024 * 1024;
const erreur = (status, message) => ({ status, message });
const court = (v, n) => String(v ?? '').trim().slice(0, n);

/** Code de l'application, ou null si l'appel ne vient pas de l'API Ville. */
function application(req) {
    const c = String(req.headers['x-parapheur-app'] || '');
    return req.apiKey?.scope === '*' && req.apiKey?.permissions === 'read_write' && APP.test(c) ? c : null;
}

/** Corps reçu → arguments de createParapheur. Une seule personne ou plusieurs ; certificat (P12) ou signature à l'écran. */
function preparer(b = {}, app) {
    const titre = court(b.titre, 300); if (!titre) throw erreur(400, 'titre obligatoire');
    const brut = String(b.document?.contenu || ''); if (!brut || !/^[A-Za-z0-9+/]+={0,2}$/.test(brut)) throw erreur(400, 'document.contenu : PDF en base64 obligatoire');
    const buffer = Buffer.from(brut, 'base64');
    if (buffer.length > MAX_PDF) throw erreur(413, 'Le document dépasse 20 Mo');
    if (!buffer.subarray(0, 1024).includes('%PDF-')) throw erreur(400, 'Seuls les PDF sont acceptés');
    const l = Array.isArray(b.signataires) ? b.signataires : [];
    if (!l.length || l.length > 10) throw erreur(400, 'De 1 à 10 signataires');
    const signataires = l.map((s) => {
        const email = court(s.email, 200).toLowerCase();
        if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/.test(email)) throw erreur(400, 'Adresse de signataire incorrecte');
        const positions = (Array.isArray(s.positions) ? s.positions : []).slice(0, 5).map((p) => ({ documentIndex: 0, page: Number(p.page) || 1, x: Number(p.x), y: Number(p.y), w: Number(p.w), h: Number(p.h) }));
        if (!positions.length || positions.some((p) => ![p.x, p.y, p.w, p.h].every(Number.isFinite))) throw erreur(400, 'Emplacement de signature obligatoire');
        return { email, nom: court(s.nom, 200) || email, title: court(s.qualite, 200) || undefined, signatureMode: s.type === 'securise' ? 'securise' : 'simple', positions };
    });
    const nom = `${court(b.document.nom, 150).replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]/g, '-') || 'document'}.pdf`;
    const appli = court(b.application, 60) || app; const demandeur = court(b.demandeur, 120);
    return {
        files: [{ buffer, originalname: nom, mimetype: 'application/pdf', size: buffer.length }], annexes: [],
        payload: { title: titre, message: court(b.message, 2000), service: court(b.service, 200) || undefined, mode: 'sequentiel', signataires },
        user: { username: `app:${app}`, displayName: demandeur ? `${demandeur} (${appli})` : appli, email: null },
    };
}

/** Ce qu'une application a besoin de savoir, sans jeton, adresse ni journal. */
const etat = (d) => ({
    id: d.id, reference: d.reference, status: d.status,
    documents: d.documents.map((x) => ({ id: x.id, is_annexe: x.is_annexe, has_signed: x.has_signed, has_p12_signature: x.has_p12_signature })),
    signataires: d.signataires.map((s) => ({ nom: s.nom, status: s.status, signed_at: s.signed_at, signed_by_name: s.signed_by_name, rejection_comment: s.rejection_comment })),
});

function creerRouteur(service) {
    const router = require('express').Router();
    const faire = (fn) => async (req, res) => {
        try { await fn(req, res); } catch (e) {
            const s = e?.status || 500; if (s >= 500) console.error('[PARAPHEUR-APPS]', e);
            res.status(s).json({ message: s >= 500 ? 'Le parapheur a rencontré une erreur' : e.message });
        }
    };
    router.use((req, res, next) => { req.app_code = application(req); if (!req.app_code) return res.status(403).json({ message: 'Accès réservé aux applications, par l’API Ville' }); next(); });
    const sien = async (req) => {
        const id = /^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : null; const p = id && await service.dossierPourAcces(id);
        if (!p || p.created_by_username !== `app:${req.app_code}`) throw erreur(404, 'Parapheur introuvable'); return id;
    };
    router.get('/', faire(async (req, res) => res.json((await service.listCreated(`app:${req.app_code}`)).map((p) => ({ id: p.id, reference: p.reference, status: p.status, title: p.title, message: p.message, created_at: p.created_at })))));
    router.post('/', faire(async (req, res) => { const r = await service.createParapheur({ ...preparer(req.body, req.app_code), req }); res.status(201).json({ id: r.id, reference: r.reference }); }));
    router.get('/:id', faire(async (req, res) => res.json(etat(await service.getDetail(await sien(req))))));
    router.get('/:id/document/:docId', faire(async (req, res) => {
        const f = await service.getSignedDocument(await sien(req), parseInt(req.params.docId, 10) || 0, { signed: true }); if (!f) throw erreur(404, 'Document signé introuvable');
        res.type('application/pdf'); if (f.absolutePath) return res.sendFile(f.absolutePath); res.send(f.buffer);
    }));
    router.post('/:id/annuler', faire(async (req, res) => res.json(await service.cancel(await sien(req), `app:${req.app_code}`, req))));
    return router;
}

module.exports = { creerRouteur, preparer, application, etat };
