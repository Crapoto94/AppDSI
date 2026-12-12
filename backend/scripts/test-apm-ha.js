#!/usr/bin/env node
/**
 * Essai de la haute disponibilité de l'API Ville (shared/apm_ha.js), sans réseau ni base :
 * deux faux APM locaux jouent le principal et le secours.
 *   node backend/scripts/test-apm-ha.js
 * Vérifie : secours appris par l'en-tête X-APM-Backends, bascule si le principal est arrêté, 503 → secours même
 * pour un envoi, envoi coupé en cours de route NON rejoué (pas de double mail), retour au principal par la sonde,
 * suivi IA forcé sur un backend.
 */
process.env.NODE_ENV = 'test';
const http = require('http');
const assert = require('assert/strict');
const ha = require('../shared/apm_ha');

function fauxApm(nom) {
    const s = { nom, appels: [], panne: null, annonce: '' };
    s.server = http.createServer((req, res) => {
        s.appels.push(`${req.method} ${req.url}`);
        if (s.panne === 503) { res.writeHead(503); return res.end(); }
        if (s.panne === 'reset') return req.socket.destroy();
        res.writeHead(200, { 'Content-Type': 'application/json', ...(s.annonce ? { 'X-APM-Backends': s.annonce } : {}) });
        res.end(JSON.stringify(req.url === '/api/version' ? { version: '2.4.1' } : { servi_par: nom }));
    });
    return new Promise((r) => s.server.listen(0, '127.0.0.1', () => { s.url = `http://127.0.0.1:${s.server.address().port}`; r(s); }));
}
const fermer = (s) => new Promise((r) => { s.server.closeAllConnections?.(); s.server.close(() => r()); });
const json = async (p) => (await p).json();

(async () => {
    const p = await fauxApm('principal'); const sec = await fauxApm('secours');
    p.annonce = `${p.url},${sec.url}`;
    const etape = (m) => console.log(`  ✔ ${m}`);

    assert.equal((await json(ha.apmFetch(p.url, '/api/v1/ad/user'))).servi_par, 'principal');
    assert.ok(ha.etat()[0].backends.some((b) => b.url === sec.url));
    etape('secours appris par l’en-tête X-APM-Backends');

    p.panne = 503;
    assert.equal((await json(ha.apmFetch(p.url, '/api/v1/mail/send', { method: 'POST', body: '{}' }))).servi_par, 'secours');
    etape('principal en 503 → envoi passé par le secours');

    p.panne = null; await ha.sonder();
    assert.equal(ha.etat()[0].en_secours, false);
    etape('retour au principal dès qu’il répond (sonde)');

    p.panne = 'reset'; const avant = sec.appels.length;
    await assert.rejects(ha.apmFetch(p.url, '/api/v1/mail/send', { method: 'POST', body: '{}' }));
    assert.equal(sec.appels.length, avant, 'le secours ne doit pas recevoir le mail');
    etape('mail coupé en cours d’envoi : pas rejoué sur le secours (pas de double envoi)');
    assert.equal((await json(ha.apmFetch(p.url, '/api/v1/ai/models'))).servi_par, 'secours');
    etape('lecture coupée : rejouée sur le secours');

    p.panne = null; await ha.sonder();
    const port = p.server.address().port; await fermer(p);
    await new Promise((r) => setTimeout(r, 300)); // le hub voit la fermeture des connexions (cas réel : APM arrêté)
    assert.equal((await json(ha.apmFetch(`http://127.0.0.1:${port}`, '/api/v1/sophos/email/x', { method: 'POST', body: '{}' }))).servi_par, 'secours');
    assert.equal(ha.etat()[0].en_secours, true);
    etape('principal arrêté → bascule sur le secours (connexion refusée)');

    await assert.rejects(ha.apmFetch(`http://127.0.0.1:${port}`, '/api/v1/ai/query-progress/q1', {}, { backend: `http://127.0.0.1:${port}` }));
    etape('suivi IA forcé sur son backend : pas de bascule');

    await new Promise((ok) => p.server.listen(port, '127.0.0.1', ok));
    await ha.sonder();
    assert.equal(ha.etat()[0].en_secours, false);
    etape('principal redémarré → retour automatique');
    console.log(`  événements : ${ha.etat()[0].evenements.map((e) => e.type).join(', ')}`);
    await fermer(p); await fermer(sec);
    console.log('OK — haute disponibilité de l’API Ville vérifiée');
    process.exit(0);
})().catch((e) => { console.error('ÉCHEC :', e.message); process.exit(1); });
