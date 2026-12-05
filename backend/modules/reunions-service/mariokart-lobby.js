/**
 * Lobby multijoueur du jeu de pause Mario Kart 64 (MarioKart64JS auto-hébergé).
 *
 * Le client MarioKart64JS parle un petit protocole WebSocket (même contrat que
 * le lobby Cloudflare du projet d'origine) : « hello » pour rejoindre une
 * partie, « ready » une fois sur le circuit, « sig » pour relayer l'échange
 * WebRTC. Les karts roulent ensuite en pair-à-pair ; ce serveur ne sert qu'à
 * l'appariement et à la signalisation.
 *
 * Différences AppDSI :
 *  - les parties sont isolées par réunion (`meeting`) ;
 *  - jusqu'à 8 joueurs (8 personnages / 8 places sur la grille) ;
 *  - l'identité réelle (nom) est conservée et exposée à l'interface ;
 *  - la connexion exige un JWT valide (passé dans l'URL du lobby).
 */
const { WebSocketServer } = require('ws');
const jwt = require('jsonwebtoken');
const { SECRET_KEY } = require('../../shared/config');

const MAX_ROOM_PLAYERS = 8;
const AUTO_START_SECS = 30;
const READY_TIMEOUT_MS = 45_000;
const SIGNAL_GRACE_MS = 30 * 60_000;

const rooms = new Map(); // code -> room
const members = new Map(); // ws -> member
let wss = null;

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);

function freshCode() {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (;;) {
        let s = '';
        for (let i = 0; i < 4; i++) s += abc[Math.floor(Math.random() * abc.length)];
        if (!rooms.has(s)) return s;
    }
}

const CHAR_NAMES = {
    mario: 'Mario', luigi: 'Luigi', peach: 'Peach', toad: 'Toad',
    yoshi: 'Yoshi', donkeykong: 'Donkey Kong', wario: 'Wario', bowser: 'Bowser',
};
const CHAR_ORDER = Object.keys(CHAR_NAMES);

/** Personnages attribués automatiquement, dans l'ordre d'arrivée (pas de choix). */
function playersOf(room) {
    const used = new Set();
    const list = room.members.map(p => {
        let c = CHAR_ORDER.includes(p.char) ? p.char : '';
        if (!c || used.has(c)) c = CHAR_ORDER.find(x => !used.has(x)) || CHAR_ORDER[0];
        used.add(c);
        return { id: p.id, name: p.name, char: c };
    });
    return list.sort((a, b) => a.id - b.id);
}

/** Joueurs simulés (mode test) : complètent le lobby/la grille jusqu'à 8. */
function botsOf(room) {
    if (!room.test) return [];
    const used = new Set(playersOf(room).map(p => p.char));
    const free = CHAR_ORDER.filter(c => !used.has(c));
    const count = Math.max(0, Math.min(room.max, MAX_ROOM_PLAYERS) - room.members.length);
    return free.slice(0, count).map((c, i) => ({
        id: 100 + i + 1,
        name: `IA ${CHAR_NAMES[c]}`,
        char: c,
        bot: true,
    }));
}

/** Liste affichée dans le lobby : vrais connectés + IA simulées en mode test. */
function displayPlayers(room) {
    return [...playersOf(room), ...botsOf(room)];
}

function send(m, o) {
    if (!m?.ws) return;
    try { m.ws.send(JSON.stringify(o)); } catch { drop(m.ws); }
}

function broadcastRoom(room) {
    const countdown = room.deadline ? Math.max(0, Math.ceil((room.deadline - Date.now()) / 1000)) : -1;
    const players = displayPlayers(room);
    const host = Math.min(...room.members.map(p => p.id));
    // max = nombre réel de joueurs présents : le lobby n'affiche pas de places vides.
    for (const p of room.members) send(p, { t: 'room', code: room.code, you: p.id, host, players, countdown, max: players.length });
}

function startMsg(room, p) {
    return { t: 'start', code: room.code, you: p.id, players: displayPlayers(room), course: room.course, seed: room.seed };
}

/** Relais TURN optionnel pour les réseaux qui bloquent le pair-à-pair direct. */
function iceServers() {
    const urls = String(process.env.MK64_TURN_URLS || '').split(',').map(u => u.trim()).filter(Boolean);
    const user = process.env.MK64_TURN_USER;
    const cred = process.env.MK64_TURN_CRED;
    return urls.length && user && cred ? [{ urls, username: user, credential: cred }] : [];
}

function schedule(room) {
    clearTimeout(room.timer);
    if (room.started || !room.deadline) return;
    room.timer = setTimeout(() => {
        if (!rooms.has(room.code) || room.started) return;
        if (Date.now() >= room.deadline) {
            if (room.members.length >= (room.test ? 1 : 2)) return start(room);
            room.deadline = Date.now() + AUTO_START_SECS * 1000;
        }
        broadcastRoom(room);
        schedule(room);
    }, 1000);
}

function start(room) {
    clearTimeout(room.timer);
    room.started = true;
    room.startedAt = Date.now();
    room.seed = Math.floor(Math.random() * 2147483647);
    for (const p of room.members) send(p, startMsg(room, p));
    room.timer = setTimeout(() => go(room), READY_TIMEOUT_MS);
}

function checkReady(room) {
    if (room.members.every(p => p.ready)) go(room);
}

async function go(room) {
    clearTimeout(room.timer);
    if (room.go) return;
    for (const p of room.members.filter(p => !p.ready)) {
        if (p.ws) { try { p.ws.close(1000, 'not ready'); } catch {} members.delete(p.ws); }
        p.ws = null;
    }
    room.members = room.members.filter(p => p.ready);
    if (room.members.length === 0) { rooms.delete(room.code); return; }
    room.go = true;
    const players = playersOf(room);
    for (const p of room.members) send(p, { t: 'go', players, ice: iceServers() });
    room.timer = setTimeout(() => {
        for (const p of [...room.members]) { if (p.ws) { try { p.ws.close(1000, 'signaling done'); } catch {} drop(p.ws); } }
    }, SIGNAL_GRACE_MS);
}

function drop(ws) {
    const c = ws && members.get(ws);
    if (!c) return;
    members.delete(ws);
    c.ws = null;
    const room = c.room && rooms.get(c.room);
    if (!room) return;
    // Entre « start » et « go », un joueur recharge la page : on garde sa place.
    if (room.started && !room.go) return;
    room.members = room.members.filter(p => p !== c);
    if (room.members.length === 0) {
        clearTimeout(room.timer);
        rooms.delete(room.code);
        return;
    }
    if (!room.started) {
        broadcastRoom(room);
        schedule(room);
    }
}

function hello(c, m) {
    c.name = clean(m.name, 24) || 'Joueur';
    c.char = clean(m.char, 12);
    c.meeting = clean(m.meeting, 48);
    const version = clean(m.version, 16);
    const mode = clean(m.mode, 16) || 'vs';
    const test = m.test === '1' || m.test === 'true' || m.test === true;

    // Le nombre de joueurs n'est plus choisi : une seule salle ouverte par
    // réunion/mode, capacité 8, et la course démarre avec les présents à la fin
    // du compte à rebours.
    let room = null;
    let blocked = null;
    for (const r of rooms.values()) {
        if (r.meeting !== c.meeting || r.version !== version || r.mode !== mode) continue;
        if (!r.started && r.members.length < r.max) { room = r; break; }
        blocked = blocked || r;
    }
    if (!room && blocked) {
        send(c, { t: 'error', message: blocked.started ? 'Partie déjà en cours.' : 'Partie complète (8 joueurs maximum).' });
        return;
    }
    if (!room) {
        room = {
            code: freshCode(), max: MAX_ROOM_PLAYERS, mode, version, meeting: c.meeting, test,
            course: clean(m.course, 40), seed: 0, members: [],
            started: false, go: false, deadline: 0, timer: null, created: Date.now(), startedAt: 0,
        };
        rooms.set(room.code, room);
    }
    const used = new Set(room.members.map(p => p.id));
    c.id = 1;
    while (used.has(c.id)) c.id++;
    c.room = room.code;
    room.members.push(c);
    // Chaque nouvel arrivant relance le compte à rebours.
    room.deadline = Date.now() + (room.test ? 3000 : AUTO_START_SECS * 1000);
    broadcastRoom(room);
    schedule(room);
}

function rejoin(c, m) {
    const room = rooms.get(clean(m.room, 8));
    const slot = room && room.started && !room.go && room.members.find(p => p.id === Number(m.id));
    if (!slot) return send(c, { t: 'error', message: 'Room is gone.' });
    if (slot.ws) { try { slot.ws.close(1000, 'rejoined'); } catch {} members.delete(slot.ws); }
    slot.ws = c.ws;
    slot.ready = false;
    members.set(c.ws, slot);
    send(slot, startMsg(room, slot));
}

function onMessage(ws, raw) {
    const c = members.get(ws);
    if (!c) return;
    if (typeof raw !== 'string' || raw.length > 16384) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello' && !c.room) return hello(c, m);
    if (m.t === 'rejoin' && !c.room) return rejoin(c, m);
    const room = c.room && rooms.get(c.room);
    if (!room) return;
    if (m.t === 'ready') {
        if (room.started && !room.go) { c.ready = true; checkReady(room); }
    } else if (m.t === 'sig') {
        const to = room.members.find(p => p.id === m.to);
        if (to) send(to, { t: 'sig', from: c.id, data: m.data });
    }
}

/** État de la partie d'une réunion, pour l'interface (noms des connectés). */
function getRoomState(meetingId) {
    const id = String(meetingId);
    let room = null;
    for (const r of rooms.values()) {
        if (String(r.meeting) !== id) continue;
        if (!room || (r.startedAt || r.created) > (room.startedAt || room.created)) room = r;
    }
    if (!room) return { meetingId: id, status: 'idle', code: null, max: 0, course: null, countdown: -1, test: false, players: [] };
    const real = room.members.map(p => ({ id: p.id, name: p.name, char: p.char, username: p.username || null, ready: !!p.ready }));
    const bots = botsOf(room);
    return {
        meetingId: id,
        status: room.started ? (room.go ? 'racing' : 'starting') : 'waiting',
        code: room.code,
        max: room.max,
        course: room.course,
        countdown: room.deadline ? Math.max(0, Math.ceil((room.deadline - Date.now()) / 1000)) : -1,
        test: !!room.test,
        players: [...real, ...bots],
    };
}

function verifyToken(token) {
    try { return jwt.verify(token, SECRET_KEY); } catch { return null; }
}

function attach(httpServer) {
    wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
    wss.on('connection', (ws, req) => {
        const user = req._mk64User || {};
        const m = { ws, id: 0, name: '', char: '', meeting: '', room: null, ready: false, username: String(user.username || '').toLowerCase() };
        members.set(ws, m);
        ws.on('message', data => onMessage(ws, String(data)));
        ws.on('close', () => drop(ws));
        ws.on('error', () => drop(ws));
    });

    httpServer.on('upgrade', (req, socket, head) => {
        let pathname = '';
        try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { return; }
        if (pathname !== '/api/mk64/mp') return; // laisse Socket.IO gérer ses propres upgrades
        const url = new URL(req.url, 'http://localhost');
        const token = url.searchParams.get('token') || '';
        const user = verifyToken(token);
        if (!user) {
            socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
        }
        req._mk64User = user;
        wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
    });
}

module.exports = { attach, getRoomState };
