'use strict';
/*
 * Client de supervision CCD Alcatel (OXE) en LECTURE SEULE.
 *
 * Se connecte au PABX comme le client « A4400 Call Center Supervisor » (port 2538), ouvre une session
 * de supervision et décode configuration, états, files d'attente et appels. Repris de l'outil local
 * tools/ccs-supervision (décodage établi le 16/12/2026, voir les commentaires de chaque message).
 *
 * Le PABX n'accepte la session que sous le nom de poste déclaré pour le profil de supervision
 * (PO25201, profil « hotline ») et une seule session par poste : la connexion coupe le CCS du même poste.
 *
 * SÉCURITÉ : le protocole permet aussi de MODIFIER la configuration (type 1 / sous-commande 3, vu lors
 * d'un renommage d'agent). Ce client n'envoie QUE les messages de la liste blanche ALLOWED_OUT.
 *
 * Événements émis (pour l'enregistrement en base) :
 *   'connexion'  { status, host, error }
 *   'evenement'  { ts, objetId, type, code, etat, groupeId }      journal du PABX (1:3 à l'ouverture, 1:4 en direct)
 *   'phase'      { ts, agentId, callId, phase, code }              phases d'appel d'un agent (temps réel 0:4)
 *   'file'       { fileId, nbAttente, attenteMaxS }                file d'attente (à chaque changement)
 *   'pilote'     { piloteId, presents, guide, f2, f3, servis, arrivesMinute }
 *   'appel'      appel terminé (1:2) ou récent (1:5)
 *   'objets'     configuration décodée
 *   'changed'    l'état public a changé
 */
const net = require('net');
const { EventEmitter } = require('events');

const MAGIC = Buffer.from([0x21, 0x84, 0x48, 0x12]);
// Seuls messages que le client a le droit d'émettre (type:sous-commande)
const ALLOWED_OUT = new Set(['4:1', '4:9', '1:1', '5:2', '4:2']);

const KIND = { 0x0e: 'agent', 0x0d: 'groupe', 0x0c: 'file', 0x0a: 'pilote', 0x18: 'svi', 0x15: 'superviseur', 0x22: 'poste' };
const AGENT_STATE = { 3: 'logoff', 4: 'connexion', 5: 'libre', 6: 'retrait' };
const PILOT_STATE = { 0: 'ferme', 1: 'ouvert', 2: 'bloque' };
const GROUP_STATE = { 1: 'disponible', 2: 'indisponible' };
// Phases d'un appel côté agent (temps réel 0:4, code @9) :
//   0x03 appel de la file présenté (sonne) · 0x10 sonnerie · 0x04 / 0x18 / 0x12 en communication
//   0x16 raccroché puis 0x09 post-appel (30 à 60 s selon le centre de contact), puis 0x00 libre · 0x0e log off.
//   Règle : un n° d'appel non nul = agent occupé par cet appel.
const AGENT_RT = { 0x03: 'sonnerie', 0x10: 'sonnerie', 0x18: 'communication', 0x04: 'communication', 0x12: 'communication', 0x16: 'postappel', 0x09: 'postappel' };
const CALL_REC = 80;

const u16 = (b, o) => b.readUInt16LE(o);
const u32 = (b, o) => b.readUInt32LE(o);
function cstr(b, o) {
    let e = o;
    while (e < b.length && b[e] !== 0) e++;
    return { s: b.toString('latin1', o, e), next: e + 1 };
}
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

class CcdClient extends EventEmitter {
    constructor({ hosts, port = 2538, station }) {
        super();
        this.hosts = hosts;
        this.port = port;
        this.station = String(station || '').toUpperCase();
        this.state = {
            connection: { status: 'déconnecté', host: null, since: null, error: null, station: this.station },
            serverTime: null, serverTimeAt: null,
            objects: {}, events: [], calls: new Map(), unknownCodes: {},
        };
        this.sock = null; this.buf = Buffer.alloc(0); this.keepalive = null; this.hostIdx = 0;
        this.reconnectTimer = null; this.snapshotDone = false; this.ackSent = false; this.stopped = true;
    }

    nowPabx() {
        const s = this.state;
        return s.serverTime == null ? Math.round(Date.now() / 1000) : s.serverTime + Math.round((Date.now() - s.serverTimeAt) / 1000);
    }

    // ------------------------------------------------------------ configuration
    parseRecord({ kind, id, body }) {
        const prev = this.state.objects[id] || {};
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
        this.state.objects[id] = o;
    }

    resolveGroupMembers() {
        const objs = this.state.objects;
        const agentIds = new Set(Object.values(objs).filter(o => o.kind === 'agent').map(o => o.id));
        for (const g of Object.values(objs)) {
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

    parseConfig(b) {
        let found = null;
        for (let s = 0; s < 80 && !found; s++) {
            const w = walkRecords(b, s);
            if (w.ok && w.recs.length > 5) found = w.recs;
        }
        if (!found) return console.warn('[CCD] configuration non décodée');
        found.forEach(r => this.parseRecord(r));
        this.resolveGroupMembers();
        this.reclassifyCalls();
        this.emit('objets', Object.values(this.state.objects));
    }

    parseObjectUpdate(b) {
        const w = walkRecords(b, 2); // 01 00 | enregistrement(s)
        w.recs.forEach(r => this.parseRecord(r));
        if (w.recs.some(r => r.kind === 0x0d)) this.resolveGroupMembers();
        if (w.recs.length) this.emit('objets', w.recs.map(r => this.state.objects[r.id]));
    }

    // ------------------------------------------------------------ états
    // Fiche d'état de l'ouverture de session (0:3), une par agent : @6 n° d'appel, @10 code, @13 horodatage
    parseSnapshot(b) {
        let r = 0;
        while (r + 4 <= b.length) {
            const rl = u16(b, r), id = u16(b, r + 2);
            if (rl < 4 || r + rl > b.length) break;
            const o = this.state.objects[id];
            if (o && o.kind === 'agent' && rl >= 17) {
                const code = b[r + 10], ts = u32(b, r + 13);
                o.snapLogged = code !== 0x0e;
                this.setAgentRt(o, code, u32(b, r + 6), ts);
                o.derniereActivite = ts > 1.5e9 && ts < 2.2e9 ? ts : null;
            }
            r += rl;
        }
    }

    setAgentRt(o, code, callId, ts) {
        o.rtCode = code;
        const enLigne = code !== 0x0e && (callId || AGENT_RT[code]);
        const etat = AGENT_RT[code] || 'communication';
        const prev = o.appel;
        // l'heure reste celle du début de la phase même si le code change dans la phase
        const depuis = prev && prev.callId === (callId || null) && prev.etat === etat ? prev.depuis : ts;
        o.appel = enLigne ? { etat, callId: callId || null, depuis } : null;
        const phase = enLigne ? etat : (code === 0x0e ? 'logoff' : 'libre');
        const cid = enLigne ? (callId || null) : null;
        if (o.dernierePhase !== phase || o.derniereCallId !== cid) {
            o.dernierePhase = phase;
            o.derniereCallId = cid;
            this.emit('phase', { ts: depuis, agentId: o.id, callId: cid, phase, code });
        }
        if (!AGENT_RT[code] && ![0x00, 0x0e].includes(code)) {
            const k = `agent_rt:0x${code.toString(16)}`;
            this.state.unknownCodes[k] = (this.state.unknownCodes[k] || 0) + 1;
        }
    }

    // Temps réel (0:4) : liste d'enregistrements (longueur u16, id u16, …)
    //   Pilote (20 o) : @4 appels présents sur le pilote (accueil, débordement quand bloqué, message de fermeture),
    //                   @6 en guide / dissuasion, @8 / @10 appel en attente puis présenté (à confirmer), @12 servis en cours,
    //                   @18 arrivés depuis la dernière minute
    //   File (27 o)   : @4 attente du plus ancien appel (s), @6 nombre d'appels en attente — renvoyée toutes les 2 s
    //   Agent (16 o)  : @4 0x10, @5 n° d'appel u32, @9 code d'état, @12 horodatage
    parseRealtime(b) {
        let r = 0, touched = false;
        while (r + 4 <= b.length) {
            const ln = u16(b, r), id = u16(b, r + 2);
            if (ln < 4 || r + ln > b.length) break;
            const o = this.state.objects[id];
            if (o && o.kind === 'pilote' && ln === 20) {
                const c = { presents: u16(b, r + 4), guide: u16(b, r + 6), f2: u16(b, r + 8), f3: u16(b, r + 10), servis: u16(b, r + 12), arrivesMinute: u16(b, r + 18) };
                const key = JSON.stringify(c);
                if (o.compteursKey !== key) {
                    o.compteursKey = key;
                    o.enCours = c.presents + c.guide;
                    o.compteurs = c;
                    this.emit('pilote', { piloteId: id, ...c });
                    touched = true;
                }
            } else if (o && o.kind === 'file' && ln === 27) {
                const att = u16(b, r + 6), duree = u16(b, r + 4);
                const depuis = att ? this.nowPabx() - duree : null;
                if (o.attente !== att) this.emit('file', { fileId: id, nbAttente: att, attenteMaxS: duree });
                if (o.attente !== att || o.attenteDepuis !== depuis) { o.attente = att; o.attenteDepuis = depuis; touched = true; }
                // dernière attente vue : date l'abandon d'un appel perdu en file (la fin d'appel arrive avant la file vidée)
                if (att) o.derniereAttente = { n: att, duree, at: Date.now() };
            } else if (o && o.kind === 'agent' && ln === 16 && b[r + 4] === 0x10) {
                this.setAgentRt(o, b[r + 9], u32(b, r + 5), u32(b, r + 12));
                touched = true;
            }
            r += ln;
        }
        return touched;
    }

    // ------------------------------------------------------------ appels
    // Fiche de 80 o (1:2 = appel terminé, 1:5 = appels récents à l'ouverture) :
    //   @0 n° d'appel u32 · @12 horodatage de fin u32 · @18 parcours (identifiants u16, terminé par 0) · @42 statut u16 · @60 appelant (8 car.)
    classify(pathIds) {
        const objs = pathIds.map(id => this.state.objects[id] || {});
        if (objs.some(o => o.kind === 'svi' || /dissu/i.test(o.name || ''))) return 'dissuasion';
        const pilot = objs.find(o => o.kind === 'pilote');
        if (pilot && pilot.etat === 'ferme') return 'ferme';
        if (pilot && pilot.etat === 'bloque') return 'bloque';
        // arrivé jusqu'à un agent = distribué ; arrêté dans la file ou le groupe = l'appelant a raccroché en attendant
        if (objs.some(o => o.kind === 'agent')) return 'distribue';
        if (objs.some(o => o.kind === 'groupe' || o.kind === 'file')) return 'perdu_file';
        return pilot ? 'non_distribue' : 'inconnu';
    }

    static isHorsOuverture(motif) { return !['distribue', 'inconnu', 'perdu_file'].includes(motif); }

    reclassifyCalls() {
        for (const c of this.state.calls.values()) {
            if (!['distribue', 'inconnu'].includes(c.motif)) continue;
            const m = this.classify(c.path);
            if (m === 'inconnu' || m === c.motif) continue;
            c.motif = m;
            c.horsOuverture = CcdClient.isHorsOuverture(m);
            this.emit('appel', c);
        }
    }

    attenteAvantAbandon(ids) {
        const f = ids.map(id => this.state.objects[id]).find(o => o && o.kind === 'file');
        const d = f && f.derniereAttente;
        if (!d || Date.now() - d.at > 10000) return null;
        return { secondes: d.duree + Math.round((Date.now() - d.at) / 1000), approx: d.n > 1 };
    }

    applyCalls(b) {
        for (let r = 0; r + CALL_REC <= b.length; r += CALL_REC) this.applyCall(b.subarray(r, r + CALL_REC));
    }

    applyCall(b) {
        const callId = u32(b, 0), ts = u32(b, 12);
        const ids = [];
        for (let p = 18; p + 2 <= 42; p += 2) {
            const id = u16(b, p);
            if (!id || id === 0xffff) break;
            ids.push(id);
        }
        if (!ids.length) return;
        const appelant = b.toString('latin1', 60, 68).replace(/\0.*$/, '').trim() || null;
        const key = `${callId}:${ts}`;
        const prev = this.state.calls.get(callId);
        if (prev && prev.ts === ts && prev.path.length >= ids.length) { // déjà connu (rechargé de la base ou doublon)
            const p0 = this.state.objects[ids[0]];
            if (p0 && (!p0.dernierAppel || p0.dernierAppel.ts <= prev.ts)) p0.dernierAppel = prev;
            return;
        }
        const names = ids.map(id => (this.state.objects[id] || {}).name || `#${id}`);
        const motif = this.classify(ids);
        const call = {
            callId, ts, path: ids, names, pilote: ids[0], piloteNom: names[0], statut: u16(b, 42), appelant, motif,
            horsOuverture: CcdClient.isHorsOuverture(motif), vuLe: Date.now(), key,
        };
        if (motif === 'perdu_file') call.attente = this.attenteAvantAbandon(ids);
        this.state.calls.set(callId, call);
        const first = this.state.objects[ids[0]];
        if (first && (!first.dernierAppel || first.dernierAppel.ts <= ts)) first.dernierAppel = call;
        this.state.events.push({ ts, id: ids[0], ids, name: names[0], kind: 'appel', etat: 'appel', motif, detail: names.slice(1).join(' → ') });
        this.emit('appel', call);
    }

    // Journal (1:3 initial : enregistrements de 10 o ; 1:4 en direct : 11 o) : ts u32, id u16, valeur u16, extra u16
    applyEvents(b, size = 10) {
        for (let j = 0; j + size <= b.length; j += size) {
            const ts = u32(b, j), id = u16(b, j + 4), val = u16(b, j + 6), extra = u16(b, j + 8);
            const o = this.state.objects[id] || (this.state.objects[id] = { id, kind: 'inconnu', name: `#${id}` });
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
            if (!label) this.state.unknownCodes[`${o.kind}:${val}`] = (this.state.unknownCodes[`${o.kind}:${val}`] || 0) + 1;
            o.etat = label || `code_${val}`;
            if (o.depuis) {
                this.state.events.push({ ts, id, name: o.name, kind: o.kind, code: val, etat: o.etat, groupe: extra || null });
                this.emit('evenement', { ts, objetId: id, type: o.kind, code: val, etat: o.etat, groupeId: extra && extra !== 0xffff ? extra : null });
            }
        }
        if (this.state.events.length > 500) this.state.events.splice(0, this.state.events.length - 500);
    }

    // ------------------------------------------------------------ session
    send(type, sub, payload = Buffer.alloc(0)) {
        if (!ALLOWED_OUT.has(`${type}:${sub}`)) throw new Error(`Émission interdite ${type}:${sub} (lecture seule)`);
        const h = Buffer.alloc(12);
        MAGIC.copy(h, 0);
        h.writeUInt16LE(type, 4); h.writeUInt16LE(sub, 6); h.writeUInt32LE(payload.length, 8);
        this.sock.write(Buffer.concat([h, payload]));
    }

    stationZ() { return Buffer.from(this.station + '\0', 'latin1'); }

    changed() { this.emit('changed'); }

    onMessage(type, sub, body) {
        switch (`${type}:${sub}`) {
            case '3:1': // bonjour du serveur -> bonjour client (version 10.15.94)
                this.send(4, 1, Buffer.concat([Buffer.from([0x0a, 0, 0x0f, 0, 0x5e, 0, 0x14, 0]), this.stationZ(), Buffer.from([0, 0])]));
                break;
            case '3:7':
                this.send(4, 9, Buffer.concat([Buffer.from([0xff, 0xff, 0x03, 0]), this.stationZ()]));
                break;
            case '3:11': // réponse d'ouverture : 0x0001 = acceptée, 0xffff = refusée (poste non déclaré pour la supervision)
                if (body.length >= 2 && u16(body, 0) === 0xffff) {
                    this.state.connection.error = `session refusée par le PABX pour le poste ${this.station}`;
                    this.setStatus('refusé');
                    break;
                }
                this.state.connection.error = null;
                this.setStatus('connecté');
                this.send(4, 2);
                this.send(1, 1);
                break;
            case '0:1': this.parseConfig(body); this.changed(); break;
            case '0:2': this.parseObjectUpdate(body); this.changed(); break;
            case '0:3': this.parseSnapshot(body); this.changed(); break;
            case '0:4': if (this.parseRealtime(body)) this.changed(); break;
            case '1:3':
                this.applyEvents(body);
                // Comme le CCS : accusé de réception après le journal initial, qui déclenche l'envoi des états (0:3)
                if (!this.snapshotDone && !this.ackSent) { this.ackSent = true; this.send(5, 2); }
                this.changed();
                break;
            case '1:4': this.applyEvents(body, 11); this.changed(); break;
            case '1:2':
            case '1:5': this.applyCalls(body); this.changed(); break;
            case '1:1': this.snapshotDone = true; this.changed(); break;
            case '6:2':
                if (body.length >= 4) { this.state.serverTime = u32(body, 0); this.state.serverTimeAt = Date.now(); }
                break;
            case '7:2':
                console.warn('[CCD] erreur serveur :', body.toString('latin1').replace(/\0/g, ''));
                break;
            default: break;
        }
    }

    setStatus(status) {
        const c = this.state.connection;
        c.status = status;
        this.emit('connexion', { status, host: c.host, error: c.error });
        this.changed();
    }

    onData(chunk) {
        this.buf = Buffer.concat([this.buf, chunk]);
        while (this.buf.length >= 12) {
            if (!this.buf.subarray(0, 4).equals(MAGIC)) {
                const i = this.buf.indexOf(MAGIC, 1);
                this.buf = i < 0 ? Buffer.alloc(0) : this.buf.subarray(i);
                continue;
            }
            const len = u32(this.buf, 8);
            if (this.buf.length < 12 + len) break;
            const type = u16(this.buf, 4), sub = u16(this.buf, 6), body = this.buf.subarray(12, 12 + len);
            this.buf = this.buf.subarray(12 + len);
            try { this.onMessage(type, sub, body); } catch (e) { console.error('[CCD] message', type, sub, e.message); }
        }
    }

    connect() {
        clearTimeout(this.reconnectTimer);
        if (this.stopped) return;
        const host = this.hosts[this.hostIdx % this.hosts.length];
        this.state.connection = { ...this.state.connection, host, station: this.station };
        this.snapshotDone = false; this.ackSent = false; this.buf = Buffer.alloc(0);
        this.setStatus('connexion…');
        const sock = this.sock = net.connect({ host, port: this.port, timeout: 15000 });
        sock.on('connect', () => {
            sock.setTimeout(0);
            this.state.connection.since = Date.now();
            this.keepalive = setInterval(() => { try { this.send(4, 2); } catch { /* socket fermée */ } }, 30000);
        });
        sock.on('data', d => this.onData(d));
        sock.on('timeout', () => sock.destroy(new Error('délai de connexion dépassé')));
        sock.on('error', e => { this.state.connection.error = e.message; });
        sock.on('close', () => {
            clearInterval(this.keepalive);
            if (this.sock !== sock) return;
            this.sock = null;
            if (!this.snapshotDone) this.hostIdx++; // essayer l'autre PABX si la session n'a pas abouti
            if (this.state.connection.status !== 'refusé') this.setStatus('déconnecté');
            if (!this.stopped) this.reconnectTimer = setTimeout(() => this.connect(), this.state.connection.status === 'refusé' ? 300000 : 15000);
        });
    }

    start() { this.stopped = false; this.connect(); }

    stop() {
        this.stopped = true;
        clearTimeout(this.reconnectTimer);
        clearInterval(this.keepalive);
        if (this.sock) { const s = this.sock; this.sock = null; s.destroy(); }
        this.setStatus('arrêté');
    }

    resync() { if (this.sock) this.sock.destroy(); else this.connect(); }

    // ------------------------------------------------------------ état public (affiché par la tuile)
    publicState() {
        const objs = Object.values(this.state.objects);
        const pick = k => objs.filter(o => o.kind === k);
        return {
            connection: this.state.connection,
            serverTime: this.state.serverTime == null ? null : this.nowPabx(),
            groupes: pick('groupe').map(g => ({ id: g.id, name: g.name, etat: g.etat, code: g.code, depuis: g.depuis, membres: g.membres || [] })),
            pilotes: pick('pilote').map(p => ({ id: p.id, name: p.name, etat: p.etat, code: p.code, depuis: p.depuis, dernierAppel: p.dernierAppel || null, enCours: p.enCours || 0 })),
            files: pick('file').map(f => ({ id: f.id, name: f.name, attente: f.attente || 0, attenteDepuis: f.attenteDepuis || null })),
            agents: pick('agent').map(a => ({
                id: a.id, name: a.name, poste: a.poste, etat: a.etat || (a.snapLogged ? 'connecte' : 'logoff'), code: a.code,
                depuis: a.depuis || a.derniereActivite || null, groupe: a.groupeEvt || a.groupeConnecte || null, groupeDefaut: a.groupeDefaut,
                derniereActivite: a.derniereActivite || null, appel: a.appel || null,
            })),
            events: this.state.events.slice(-80).reverse(),
            unknownCodes: this.state.unknownCodes,
        };
    }
}

module.exports = { CcdClient };
