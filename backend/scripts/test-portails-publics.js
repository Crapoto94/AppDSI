/**
 * Portails publics : contrôle des règles et du filtre complet (Express + Socket.IO), sans base ni API Ville réelles.
 * Lancer : node backend/scripts/test-portails-publics.js
 */
const assert = require('assert');
const http = require('http');
const path = require('path');
const sh = (f) => path.join(__dirname, '..', 'shared', f);
const faux = (f, exports) => { const id = require.resolve(sh(f)); require.cache[id] = { id, filename: id, loaded: true, exports }; };

// Adresses de documentation (RFC 5737) et pays inventés.
const PAYS = { '203.0.113.10': 'FR', '203.0.113.11': 'NL', '203.0.113.12': 'RE', '203.0.113.13': '' };
let droit = true, appels = 0;
const table = { }; const journal = [];
faux('database.js', { pgDb: {
    get: async (sql, p) => {
        if (sql.includes('INTO hub.portails_publics')) { table[p[0]] = p[1]; return {}; }
        if (sql.includes('INTO hub.portails_acces')) { journal.push(p); return {}; }
        return { base_url: 'https://api.exemple/api/v1/ai', api_key: 'essai', enabled: true };
    },
    all: async (sql) => (sql.includes('SELECT code, etranger') ? Object.entries(table).map(([code, etranger]) => ({ code, etranger })) : []),
    run: async (sql) => { assert.ok(!/INSERT/.test(sql), 'pgDb.run ajoute RETURNING id'); },
} });
faux('apm_ha.js', { apmFetch: async (base, chemin) => {
    appels++; assert.equal(base, 'https://api.exemple');
    const ip = decodeURIComponent(chemin.split('/').pop());
    return droit ? { ok: true, status: 200, json: async () => ({ data: { countryCode: PAYS[ip] } }) } : { ok: false, status: 403, json: async () => ({}) };
} });
faux('middleware.js', { authenticateAdmin: (req, res, next) => { if (!req.headers.authorization) return res.status(401).json({}); req.user = { username: 'essai' }; next(); } });

const R = require('../modules/portails-publics/portails.regles');
const S = require('../modules/portails-publics/portails.service');
const routes = require('../modules/portails-publics/portails.routes');

(async () => {
    // Règles
    for (const ip of ['10.103.130.5', '192.168.1.1', '172.16.0.1', '127.0.0.1', '::1', '::ffff:10.0.0.1', 'fd00::1', 'n’importe quoi', '']) assert.equal(R.publique(ip), false, ip);
    for (const ip of ['203.0.113.10', '172.32.0.1', '2001:db8::1', '::ffff:203.0.113.10']) assert.equal(R.publique(ip), true, ip);
    assert.equal(R.ipCliente('203.0.113.11, 10.0.0.2', '10.0.0.3'), '203.0.113.11');
    assert.equal(R.ipCliente('203.0.113.10, 203.0.113.11, 10.0.0.2', '10.0.0.3'), '203.0.113.11', 'adresse inventée par le client ignorée');
    assert.equal(R.ipCliente('', '::ffff:10.0.0.3'), '10.0.0.3');
    assert.equal(R.portailDe({ host: 'chat.ivry94.fr:443' }), 'chat');
    assert.equal(R.portailDe({ host: '10.0.0.9:5175', 'x-forwarded-host': 'faux.exemple, CHAT.ivry94.fr' }), 'chat');
    assert.equal(R.portailDe({ host: 'dsihub.ivry.local' }), null);

    // Filtre complet
    const express = require('express');
    const app = express();
    app.use('/api/portails-publics', routes.verification);
    app.use(S.garde);
    app.use(express.json());
    app.use('/api/admin/portails-publics', routes.admin);
    app.get('/api/live/public-config', (req, res) => res.json({ ok: true }));
    app.all('/api/live/guest-login', (req, res) => res.json({ ok: true }));
    const serveur = http.createServer(app);
    const { Server } = require('socket.io');
    const io = new Server(serveur, { allowRequest: S.autoriserSocket });
    await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
    const demande = (chemin, headers = {}, method = 'GET', corps) => new Promise((ok, ko) => {
        const q = http.request({ port: serveur.address().port, host: '127.0.0.1', path: chemin, method, headers: { ...headers, ...(corps ? { 'Content-Type': 'application/json' } : {}) } }, (r) => {
            let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => ok({ code: r.statusCode, texte: t }));
        });
        q.on('error', ko); q.end(corps ? JSON.stringify(corps) : undefined);
    });
    const chat = (ip, chemin = '/api/live/guest-login') => demande(chemin, { host: 'chat.ivry94.fr', 'x-forwarded-for': `${ip}, 10.0.0.2` });
    const socket = '/socket.io/?EIO=4&transport=polling';
    const verif = (code, ip) => demande(`/api/portails-publics/verifier/${code}`, { host: 'portail-verification', 'x-client-ip': ip });

    assert.equal((await chat('203.0.113.10')).code, 200, 'France');
    assert.equal((await chat('203.0.113.12')).code, 200, 'outre-mer');
    const nl = await chat('203.0.113.11');
    assert.equal(nl.code, 403, 'Pays-Bas'); assert.match(nl.texte, /réservé aux connexions depuis la France/);
    assert.match(nl.texte, /only available from France/, 'refus aussi en anglais');
    const page = await chat('203.0.113.11', '/api/live/public-config');
    assert.equal(page.code, 200); const vu = JSON.parse(page.texte);
    assert.equal(vu.ok, undefined, 'aucun réglage réel transmis'); assert.equal(vu.live_enabled, false);
    assert.match(vu.chat_name, /depuis l’étranger.*outside France/, 'la page dit pourquoi, dans les deux langues');
    assert.equal((await chat('203.0.113.13')).code, 200, 'pays inconnu : admis');
    assert.equal((await demande('/api/live/public-config', { host: 'chat.ivry.local', 'x-forwarded-for': '203.0.113.11' })).code, 200, 'chat interne non filtré');
    assert.equal((await chat('10.1.2.3')).code, 200, 'adresse interne');
    assert.equal((await chat('203.0.113.10', socket)).code, 200, 'Socket.IO France');
    assert.equal((await chat('203.0.113.11', socket)).code, 403, 'Socket.IO Pays-Bas');
    assert.equal((await demande(socket, { host: 'dsihub.ivry.local' })).code, 200, 'Socket.IO interne');

    // Question du relais : réglage propre à chaque portail
    assert.equal((await verif('chat', '203.0.113.11')).code, 401);
    assert.equal((await verif('chat', '203.0.113.10')).code, 204);
    assert.equal((await verif('mcp', '203.0.113.11')).code, 204, 'MCP ouvert à l’étranger au départ');
    assert.equal((await verif('inconnu', '203.0.113.11')).code, 204);
    assert.equal((await verif('chat', 'pas une adresse')).code, 204);

    // Réglage
    const admin = { host: 'dsihub.ivry.local', authorization: 'Bearer essai' };
    assert.equal((await demande('/api/admin/portails-publics/chat', { host: 'x' }, 'PUT', { etranger: true })).code, 401, 'réglage protégé');
    assert.equal((await demande('/api/admin/portails-publics/chat', admin, 'PUT', { etranger: 'oui' })).code, 400);
    assert.equal((await demande('/api/admin/portails-publics/rien', admin, 'PUT', { etranger: true })).code, 404);
    assert.equal((await demande('/api/admin/portails-publics/chat', admin, 'PUT', { etranger: true })).code, 200);
    assert.equal((await chat('203.0.113.11')).code, 200, 'étranger autorisé');
    await demande('/api/admin/portails-publics/mcp', admin, 'PUT', { etranger: false });
    assert.equal((await verif('mcp', '203.0.113.11')).code, 401, 'MCP fermé à l’étranger');
    await demande('/api/admin/portails-publics/chat', admin, 'PUT', { etranger: false });
    assert.equal((await chat('203.0.113.11')).code, 403);
    assert.ok(appels <= 5, `pays demandé une seule fois par adresse (${appels} appels)`);
    assert.ok(journal.some((p) => p[1] === '203.0.113.11' && p[2] === true && p[3] === 'NL'), 'refus journalisé');

    // Droit absent : personne n'est bloqué, l'écran le dit
    droit = false;
    assert.equal((await chat('203.0.113.99')).code, 200);
    const e = JSON.parse((await demande('/api/admin/portails-publics', admin)).texte);
    assert.equal(e.verification.ok, false); assert.match(e.verification.erreur, /reputation_ip/);
    io.close(); serveur.close();
    console.log('Portails publics : tous les contrôles sont réussis');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
