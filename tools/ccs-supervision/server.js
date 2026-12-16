'use strict';
/*
 * Supervision CCD Alcatel (OXE) en lecture seule.
 *
 * Se connecte au PABX comme le client « A4400 Call Center Supervisor » (port 2538),
 * ouvre une session de supervision, décode la configuration et les états, et les
 * expose dans une page web locale (http://localhost:5190).
 *
 * SÉCURITÉ : le protocole permet aussi de MODIFIER la configuration (type 1 / sous-commande 3,
 * vu lors d'un renommage d'agent). Ce client n'envoie QUE les messages de la liste blanche
 * ALLOWED_OUT ci-dessous ; toute autre émission est refusée.
 */
const net = require('net');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOSTS = (process.env.CCS_HOSTS || '10.203.100.203,10.203.203.203').split(',').map(s => s.trim()).filter(Boolean);
const PORT_PABX = Number(process.env.CCS_PORT || 2538);
const HTTP_PORT = Number(process.env.PORT || 5190);
const STATION = (process.env.CCS_STATION || os.hostname()).toUpperCase();
const LOG_DIR = path.join(__dirname, 'logs');

const MAGIC = Buffer.from([0x21, 0x84, 0x48, 0x12]);
// Seuls messages que le client a le droit d'émettre (type:sous-commande)
const ALLOWED_OUT = new Set(['4:1', '4:9', '1:1', '5:2', '4:2']);

const KIND = { 0x0e: 'agent', 0x0d: 'groupe', 0x0c: 'file', 0x0a: 'pilote', 0x18: 'svi', 0x15: 'superviseur', 0x22: 'poste' };
const AGENT_STATE = { 3: 'logoff', 4: 'connexion', 5: 'libre', 6: 'retrait' };
const PILOT_STATE = { 0: 'ferme', 1: 'ouvert', 2: 'bloque' };
const GROUP_STATE = { 1: 'disponible', 2: 'indisponible' };

// ---------------------------------------------------------------- état
const state = {
  connection: { status: 'déconnecté', host: null, since: null, error: null, station: STATION },
  serverTime: null,        // horloge PABX (s)
  serverTimeAt: null,      // Date.now() à la réception
  objects: {},             // id -> { id, kind, name, ... }
  events: [],              // journal (les plus récents en dernier)
  calls: new Map(),        // n° d'appel -> appel (journal du jour, persisté dans logs/appels-*.jsonl)
  unknownCodes: {},        // codes d'état non encore identifiés
  snapshotAt: null,
};
let version = 0;
const listeners = new Set();
function changed() {
  version++;
  for (const res of listeners) res.write(`data: ${version}\n\n`);
}

// ---------------------------------------------------------------- journal brut (pour décoder la suite)
fs.mkdirSync(LOG_DIR, { recursive: true });
function rawLog(dir, type, sub, body) {
  if (type === 6 || ((type === 3 || type === 4) && sub === 2)) return; // horloge, keepalive
  const day = new Date().toISOString().slice(0, 10);
  const line = JSON.stringify({ t: new Date().toISOString(), dir, type, sub, len: body.length, hex: body.toString('hex') });
  fs.appendFile(path.join(LOG_DIR, `ccs-${day}.jsonl`), line + '\n', () => {});
}

// ---------------------------------------------------------------- utilitaires binaires
const u16 = (b, o) => b.readUInt16LE(o);
const u32 = (b, o) => b.readUInt32LE(o);
function cstr(b, o) {
  let e = o;
  while (e < b.length && b[e] !== 0) e++;
  return { s: b.toString('latin1', o, e), next: e + 1 };
}

// ---------------------------------------------------------------- décodage
function walkRecords(b, start) {
  const recs = [];
  let r = start;
  while (r + 6 <= b.length) {
    const ln = u16(b, r);
    if (ln < 6 || r + ln > b.length) return { ok: false, recs };
    recs.push({ kind: u16(b, r + 2), id: u16(b, r + 4), body: b.subarray(r + 6, r + ln) });
    r += ln;
  }
  return { ok: r === b.length, recs };
}

function parseRecord({ kind, id, body }) {
  const prev = state.objects[id] || {};
  const name = cstr(body, 0);
  const o = { ...prev, id, kindCode: kind, kind: KIND[kind] || `type_${kind.toString(16)}`, name: name.s.trim() };
  if (kind === 0x0e && body.length > name.next + 8) {
    o.poste = cstr(body, name.next + 8).s;
    const bl = body.length;
    if (bl >= 21) {
      o.groupeDefaut = u16(body, bl - 21);
      const cur = u16(body, bl - 19);
      o.groupeConnecte = cur === 0xffff ? null : cur;
    }
  }
  if (kind === 0x0d) o.membresRaw = body;
  state.objects[id] = o;
}

function resolveGroupMembers() {
  const agentIds = new Set(Object.values(state.objects).filter(o => o.kind === 'agent').map(o => o.id));
  for (const g of Object.values(state.objects)) {
    if (g.kind !== 'groupe' || !g.membresRaw) continue;
    const b = g.membresRaw;
    let best = [];
    for (let p = cstr(b, 0).next; p + 2 <= b.length; p++) {
      const n = u16(b, p);
      if (n < 1 || n > 300 || p + 2 + n * 3 > b.length || n <= best.length) continue;
      const ids = [];
      for (let k = 0; k < n; k++) ids.push(u16(b, p + 2 + k * 3));
      if (ids.every(x => agentIds.has(x))) best = ids;
    }
    g.membres = best;
    delete g.membresRaw;
  }
}

function parseConfig(b) {
  let found = null;
  for (let s = 0; s < 80 && !found; s++) {
    const w = walkRecords(b, s);
    if (w.ok && w.recs.length > 5) found = w.recs;
  }
  if (!found) return console.warn('[ccs] configuration non décodée');
  found.forEach(parseRecord);
  resolveGroupMembers();
  console.log(`[ccs] configuration : ${found.length} objets`);
}

function parseObjectUpdate(b) {
  // 01 00 | enregistrement(s)
  const w = walkRecords(b, 2);
  w.recs.forEach(parseRecord);
  if (w.recs.some(r => r.kind === 0x0d)) resolveGroupMembers();
}

function parseSnapshot(b) {
  let r = 0;
  while (r + 4 <= b.length) {
    const rl = u16(b, r), id = u16(b, r + 2);
    if (rl < 4 || r + rl > b.length) break;
    const o = state.objects[id];
    if (o && o.kind === 'agent' && rl >= 17) {
      const code = b[r + 10];
      const ts = u32(b, r + 13);
      o.snapLogged = code !== 0x0e;
      if (AGENT_RT[code]) setAgentRt(o, code, null, ts);
      o.derniereActivite = ts > 1.5e9 && ts < 2.2e9 ? ts : null;
    }
    r += rl;
  }
  state.snapshotAt = Date.now();
}

// ---------------------------------------------------------------- temps réel (0:4)
// Liste d'enregistrements (longueur u16, id u16, …).
//   Pilote (20 o) : @4 appels présents u16 (accueil / message de fermeture), @6 appels en guide/dissuasion u16,
//                   @10 appels en file d'attente u16, @12 appels servis en cours u16,
//                   @18 appels arrivés depuis la dernière minute u16 (remis à zéro chaque minute)
//                   (@10/@12 déduits de l'appel 0x136464 du 16/12 : 10 s en file, puis pris par un agent)
//   Agent (16 o)  : @4 0x10, @5 n° d'appel u32, @9 code d'état, @12 horodatage
//                   codes vus : 0x00 connecté, 0x0e log off, 0x10 sonnerie, 0x18 en communication,
//                   0x04 en communication (appel distribué par la file)
const AGENT_RT = { 0x10: 'sonnerie', 0x18: 'communication', 0x04: 'communication' };
const nowPabx = () => state.serverTime == null ? Math.round(Date.now() / 1000)
  : state.serverTime + Math.round((Date.now() - state.serverTimeAt) / 1000);
function setAgentRt(o, code, callId, ts) {
  o.rtCode = code;
  o.appel = AGENT_RT[code] ? { etat: AGENT_RT[code], callId, depuis: ts } : null;
  if (!AGENT_RT[code] && ![0x00, 0x0e].includes(code)) state.unknownCodes[`agent_rt:0x${code.toString(16)}`] = (state.unknownCodes[`agent_rt:0x${code.toString(16)}`] || 0) + 1;
}
function parseRealtime(b) {
  let r = 0, touched = false;
  while (r + 4 <= b.length) {
    const ln = u16(b, r), id = u16(b, r + 2);
    if (ln < 4 || r + ln > b.length) break;
    const o = state.objects[id];
    if (o && o.kind === 'pilote' && ln === 20) {
      const n = u16(b, r + 4) + u16(b, r + 6);
      if (o.enCours !== n) { o.enCours = n; touched = true; }
      const att = u16(b, r + 10);
      if (o.attente !== att) {
        // début de l'attente = premier appel entré en file (horloge PABX si disponible)
        if (att && !o.attente) o.attenteDepuis = nowPabx();
        if (!att) o.attenteDepuis = null;
        o.attente = att;
        touched = true;
      }
    } else if (o && o.kind === 'agent' && ln === 16 && b[r + 4] === 0x10) {
      setAgentRt(o, b[r + 9], u32(b, r + 5), u32(b, r + 12));
      touched = true;
    }
    r += ln;
  }
  return touched;
}

// ---------------------------------------------------------------- appels
// Enregistrements de 80 octets (1:2 = nouvel appel en direct, 1:5 = appels récents envoyés à l'ouverture) :
//   @0 n° d'appel u32 · @12 horodatage u32 · @18 parcours (identifiants u16, terminé par 0) · @42 statut u16 · @60 appelant (8 car.)
const CALL_REC = 80;
const callsFile = () => path.join(LOG_DIR, `appels-${new Date().toISOString().slice(0, 10)}.jsonl`);

function loadCalls() {
  try {
    for (const line of fs.readFileSync(callsFile(), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const c = JSON.parse(line);
      state.calls.set(c.callId, c);
    }
    console.log(`[ccs] ${state.calls.size} appel(s) du jour rechargé(s)`);
  } catch { /* pas encore de fichier */ }
}

function classify(pathIds) {
  const objs = pathIds.map(id => state.objects[id] || {});
  if (objs.some(o => o.kind === 'svi' || /dissu/i.test(o.name || ''))) return 'dissuasion';
  const pilot = objs.find(o => o.kind === 'pilote');
  if (pilot && pilot.etat === 'ferme') return 'ferme';
  if (pilot && pilot.etat === 'bloque') return 'bloque';
  if (objs.some(o => o.kind === 'groupe' || o.kind === 'file')) return 'distribue';
  return pilot ? 'non_distribue' : 'inconnu';
}

function applyCalls(b) {
  for (let r = 0; r + CALL_REC <= b.length; r += CALL_REC) applyCall(b.subarray(r, r + CALL_REC));
}

function applyCall(b) {
  const callId = u32(b, 0);
  const ts = u32(b, 12);
  const ids = [];
  for (let p = 18; p + 2 <= 42; p += 2) {
    const id = u16(b, p);
    if (!id || id === 0xffff) break;
    ids.push(id);
  }
  if (!ids.length) return;
  const appelant = b.toString('latin1', 60, 68).replace(/\0.*$/, '').trim() || null;
  const prev = state.calls.get(callId);
  if (prev && prev.path.length >= ids.length) { // déjà connu (fichier du jour ou doublon)
    const p0 = state.objects[ids[0]];
    if (p0 && (!p0.dernierAppel || p0.dernierAppel.ts <= prev.ts)) p0.dernierAppel = prev;
    return;
  }
  const names = ids.map(id => (state.objects[id] || {}).name || `#${id}`);
  const motif = prev && prev.motif !== 'distribue' && prev.motif !== 'inconnu' ? prev.motif : classify(ids);
  const call = {
    callId, ts, path: ids, names, pilote: ids[0], piloteNom: names[0], statut: u16(b, 42), appelant, motif,
    horsOuverture: !['distribue', 'inconnu'].includes(motif), vuLe: prev ? prev.vuLe : Date.now(),
  };
  state.calls.set(callId, call);
  fs.appendFile(callsFile(), JSON.stringify(call) + '\n', () => {});
  const first = state.objects[ids[0]];
  if (first && (!first.dernierAppel || first.dernierAppel.ts <= ts)) first.dernierAppel = call;
  if (!prev) {
    state.events.push({ ts, id: ids[0], ids, name: names[0], kind: 'appel', etat: 'appel', motif, detail: names.slice(1).join(' → '), live: true });
    console.log(`[ccs] appel ${callId} ${names.join(' → ')} [${motif}]`);
  }
}

// size = 10 (journal initial 1:3) ou 11 (changements en direct 1:4)
function applyEvents(b, live, size = 10) {
  for (let j = 0; j + size <= b.length; j += size) {
    const ts = u32(b, j), id = u16(b, j + 4), val = u16(b, j + 6), extra = u16(b, j + 8);
    const o = state.objects[id] || (state.objects[id] = { id, kind: 'inconnu', name: `#${id}` });
    o.code = val;
    // L'entrée de 00:00:0x est la remise à zéro quotidienne du journal, pas un vrai changement
    const d = new Date(ts * 1000);
    o.depuis = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() < 10 ? null : ts;
    let label;
    if (o.kind === 'agent') {
      label = AGENT_STATE[val];
      if (extra && extra !== 0xffff) o.groupeEvt = extra;
      if (val === 3) { o.groupeEvt = null; o.appel = null; }
    } else if (o.kind === 'pilote') label = PILOT_STATE[val];
    else if (o.kind === 'groupe') label = GROUP_STATE[val];
    if (!label) state.unknownCodes[`${o.kind}:${val}`] = (state.unknownCodes[`${o.kind}:${val}`] || 0) + 1;
    o.etat = label || `code_${val}`;
    if (o.depuis) state.events.push({ ts, id, name: o.name, kind: o.kind, code: val, etat: o.etat, groupe: extra || null, live });
  }
  if (state.events.length > 500) state.events.splice(0, state.events.length - 500);
}

// ---------------------------------------------------------------- client PABX
let sock = null, buf = Buffer.alloc(0), keepalive = null, hostIdx = 0, reconnectTimer = null, snapshotDone = false, ackSent = false;

function send(type, sub, payload = Buffer.alloc(0)) {
  if (!ALLOWED_OUT.has(`${type}:${sub}`)) throw new Error(`Émission interdite ${type}:${sub} (lecture seule)`);
  const h = Buffer.alloc(12);
  MAGIC.copy(h, 0);
  h.writeUInt16LE(type, 4); h.writeUInt16LE(sub, 6); h.writeUInt32LE(payload.length, 8);
  rawLog('out', type, sub, payload);
  sock.write(Buffer.concat([h, payload]));
}

function stationZ() { return Buffer.from(STATION + '\0', 'latin1'); }

function onMessage(type, sub, body) {
  rawLog('in', type, sub, body);
  const key = `${type}:${sub}`;
  switch (key) {
    case '3:1': // bonjour du serveur -> bonjour client (version 10.15.94)
      send(4, 1, Buffer.concat([Buffer.from([0x0a, 0, 0x0f, 0, 0x5e, 0, 0x14, 0]), stationZ(), Buffer.from([0, 0])]));
      break;
    case '3:7':
      send(4, 9, Buffer.concat([Buffer.from([0xff, 0xff, 0x03, 0]), stationZ()]));
      break;
    case '3:11': // session acceptée -> demande de l'image complète
      state.connection.status = 'connecté';
      state.connection.error = null;
      send(4, 2);
      send(1, 1);
      changed();
      break;
    case '0:1': parseConfig(body); changed(); break;
    case '0:2': parseObjectUpdate(body); changed(); break;
    case '0:3': parseSnapshot(body); changed(); break;
    case '0:4': if (parseRealtime(body)) changed(); break;
    case '1:3':
      applyEvents(body, snapshotDone);
      // Comme le CCS : accusé de réception après le journal initial, qui déclenche l'envoi des états (0:3)
      if (!snapshotDone && !ackSent) { ackSent = true; send(5, 2); }
      changed();
      break;
    case '1:4': applyEvents(body, true, 11); changed(); break;
    case '1:2':
    case '1:5': applyCalls(body); changed(); break;
    case '1:1': // fin de l'image initiale
      snapshotDone = true;
      console.log('[ccs] image initiale reçue');
      changed();
      break;
    case '6:2':
      if (body.length >= 4) { state.serverTime = u32(body, 0); state.serverTimeAt = Date.now(); }
      break;
    case '7:2':
      console.warn('[ccs] erreur serveur :', body.toString('latin1').replace(/\0/g, ''));
      break;
    default:
      break;
  }
}

function onData(chunk) {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 12) {
    if (!buf.subarray(0, 4).equals(MAGIC)) {
      const i = buf.indexOf(MAGIC, 1);
      console.warn('[ccs] désynchronisation, octets ignorés :', i < 0 ? buf.length : i);
      buf = i < 0 ? Buffer.alloc(0) : buf.subarray(i);
      continue;
    }
    const len = u32(buf, 8);
    if (buf.length < 12 + len) break;
    const type = u16(buf, 4), sub = u16(buf, 6), body = buf.subarray(12, 12 + len);
    buf = buf.subarray(12 + len);
    try { onMessage(type, sub, body); } catch (e) { console.error('[ccs] message', type, sub, e.message); }
  }
}

function connect() {
  clearTimeout(reconnectTimer);
  const host = HOSTS[hostIdx % HOSTS.length];
  state.connection = { ...state.connection, status: 'connexion…', host };
  snapshotDone = false;
  ackSent = false;
  buf = Buffer.alloc(0);
  changed();
  console.log(`[ccs] connexion à ${host}:${PORT_PABX} (poste ${STATION})`);
  sock = net.connect({ host, port: PORT_PABX, timeout: 15000 });
  sock.on('connect', () => {
    sock.setTimeout(0);
    state.connection.since = Date.now();
    keepalive = setInterval(() => { try { send(4, 2); } catch {} }, 30000);
  });
  sock.on('data', onData);
  sock.on('timeout', () => sock.destroy(new Error('délai de connexion dépassé')));
  sock.on('error', e => { state.connection.error = e.message; });
  sock.on('close', () => {
    clearInterval(keepalive);
    console.log('[ccs] connexion fermée', state.connection.error || '');
    state.connection.status = 'déconnecté';
    if (!snapshotDone) hostIdx++; // essayer l'autre PABX si la session n'a pas abouti
    changed();
    reconnectTimer = setTimeout(connect, 15000);
  });
}

function resync() {
  if (sock) sock.destroy();
  else connect();
}

// ---------------------------------------------------------------- HTTP
function publicState() {
  const objs = Object.values(state.objects);
  const pick = k => objs.filter(o => o.kind === k);
  return {
    version,
    connection: state.connection,
    serverTime: state.serverTime == null ? null : nowPabx(),
    groupes: pick('groupe').map(g => ({ id: g.id, name: g.name, etat: g.etat, code: g.code, depuis: g.depuis, membres: g.membres || [] })),
    pilotes: pick('pilote').map(p => ({
      id: p.id, name: p.name, etat: p.etat, code: p.code, depuis: p.depuis, dernierAppel: p.dernierAppel || null, enCours: p.enCours || 0,
      attente: p.attente || 0, attenteDepuis: p.attenteDepuis || null,
    })),
    files: pick('file').map(f => ({ id: f.id, name: f.name })),
    agents: pick('agent').map(a => ({
      id: a.id, name: a.name, poste: a.poste, etat: a.etat || (a.snapLogged ? 'connecte' : 'logoff'), code: a.code,
      depuis: a.depuis || a.derniereActivite || null, groupe: a.groupeEvt || a.groupeConnecte || null, groupeDefaut: a.groupeDefaut,
      derniereActivite: a.derniereActivite || null, appel: a.appel || null,
    })),
    events: state.events.slice(-80).reverse(),
    appels: [...state.calls.values()].sort((a, b) => b.ts - a.ts || b.callId - a.callId).slice(0, 300),
    unknownCodes: state.unknownCodes,
  };
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/api/state') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(publicState()));
  }
  if (url === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`data: ${version}\n\n`);
    listeners.add(res);
    req.on('close', () => listeners.delete(res));
    return;
  }
  if (url === '/api/resync' && req.method === 'POST') {
    resync();
    res.writeHead(204); return res.end();
  }
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  }
  res.writeHead(404); res.end();
});

server.listen(HTTP_PORT, '127.0.0.1', () => {
  console.log(`[ccs] interface : http://localhost:${HTTP_PORT}`);
  loadCalls();
  connect();
});
