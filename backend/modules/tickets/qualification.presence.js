/**
 * Présence sur la « feuille de qualification » d'un ticket.
 *
 * Signale à l'écran qui consulte la feuille et qui est en train d'y écrire, pour que deux
 * agents du SSD — ou deux onglets du même agent — ne rédigent pas le diagnostic dans leur
 * coin. L'écriture reste conditionnelle côté service (voir qualification.service) : elle
 * refuse 409 une saisie partie d'une base périmée, mais autant s'en apercevoir avant.
 *
 * Rien du contenu du diagnostic ne circule ici : uniquement des noms. Les états sont
 * éphémères et volontairement sans journalisation — la feuille, elle, laisse une ligne
 * dans le journal du ticket à chaque modification.
 *
 * Les handlers sont branchés depuis modules/live/live.socket.js (socket.io est déjà
 * initialisé pour toute l'application, avec le JWT vérifié au handshake).
 */

let ioRef = null;

const rooms = new Map(); // room -> Map<socketId, pair>

const TYPING_TTL_MS = 5000;      // un « en train d'écrire » s'éteint tout seul, au cas où
const TYPING_MIN_GAP_MS = 1200;  // au plus une diffusion par seconde et par poste
const MAX_ROOMS_PER_SOCKET = 8;  // un poste ne suit pas une infinité de tickets

function roomName(ticketId) { return `qualif:${ticketId}`; }

function peersOf(room) {
    const now = Date.now();
    const peers = [];
    const state = rooms.get(room);
    if (state) {
        for (const p of state.values()) {
            peers.push({ username: p.username, displayName: p.displayName, typing: p.typingUntil > now });
        }
    }
    return peers;
}

function broadcast(room) {
    if (!ioRef) return;
    ioRef.to(room).emit('qualif_presence', { ticketId: Number(room.split(':')[1]), viewers: peersOf(room) });
}

function handleConnection(io, socket) {
    ioRef = io;
    const watched = new Set(); // rooms suivies par ce poste, nettoyées à la déconnexion
    const who = {
        username: socket.user?.username || 'anonyme',
        displayName: socket.user?.displayName || socket.user?.displayname || socket.user?.username || 'anonyme',
    };

    function ticketIdOf(payload) {
        const id = Number(payload?.ticketId);
        return Number.isInteger(id) && id > 0 ? id : null;
    }

    /** L'état de ce poste sur ce ticket, s'il s'est bien inscrit d'abord. */
    function peerOf(payload) {
        const id = ticketIdOf(payload);
        if (!id) return null;
        const peer = (rooms.get(roomName(id)) || new Map()).get(socket.id);
        return peer ? { id, room: roomName(id), peer } : null;
    }

    function leave(room) {
        const state = rooms.get(room);
        if (state) {
            const peer = state.get(socket.id);
            if (peer && peer.timer) clearTimeout(peer.timer);
            state.delete(socket.id);
            if (!state.size) rooms.delete(room);
        }
        watched.delete(room);
        socket.leave(room);
        broadcast(room);
    }

    // Un poste qui ouvre la feuille du ticket annonce sa présence ; les autres sont
    // prévenus immédiatement (ils n'attendent pas la première frappe).
    socket.on('qualif_watch', (payload) => {
        const id = ticketIdOf(payload);
        const room = id ? roomName(id) : null;
        if (!room || (watched.size >= MAX_ROOMS_PER_SOCKET && !watched.has(room))) return;
        const state = rooms.get(room) || new Map();
        rooms.set(room, state);
        state.set(socket.id, { ...who, typingUntil: 0, lastBroadcast: 0, timer: null });
        watched.add(room);
        socket.join(room);
        broadcast(room);
    });

    socket.on('qualif_unwatch', (payload) => {
        const id = ticketIdOf(payload);
        if (id) leave(roomName(id));
    });

    // À chaque frappe (côté écran) : on rallume le témoin, sans inonder le réseau.
    socket.on('qualif_typing', (payload) => {
        const found = peerOf(payload);
        if (!found) return; // poste non inscrit : on ignore, personne n'invente des présences
        const { room, peer } = found;
        const now = Date.now();
        peer.typingUntil = now + TYPING_TTL_MS;
        if (peer.timer) clearTimeout(peer.timer);
        // Le témoin s'éteint seul : un onglet fermé ou planté ne laisse pas de « rédige… »
        // accroché pour toujours.
        peer.timer = setTimeout(() => { peer.timer = null; broadcast(room); }, TYPING_TTL_MS);
        if (now - peer.lastBroadcast >= TYPING_MIN_GAP_MS) {
            peer.lastBroadcast = now;
            broadcast(room);
        }
    });

    // Perte du focus : le témoin s'éteint sans attendre l'extinction automatique.
    socket.on('qualif_idle', (payload) => {
        const found = peerOf(payload);
        if (!found) return;
        const { room, peer } = found;
        peer.typingUntil = 0;
        if (peer.timer) { clearTimeout(peer.timer); peer.timer = null; }
        broadcast(room);
    });

    // Un poste qui vient d'enregistrer prévient les autres : ils reliront le diagnostic
    // tout de suite, au lieu d'attendre le prochain retour sur leur onglet. Comme pour le
    // reste, aucun contenu ne transite par ici — le destinataire relit auprès de l'API,
    // qui reste seule juge de ce qui est enregistré.
    socket.on('qualif_updated', (payload) => {
        const id = ticketIdOf(payload);
        if (!id) return;
        const room = roomName(id);
        if (!watched.has(room)) return; // seul un poste qui suit le ticket peut prévenir les autres
        socket.to(room).emit('qualif_updated', { ticketId: id, by: who.username, at: Date.now() });
    });

    socket.on('disconnect', () => {
        for (const room of [...watched]) leave(room);
    });
}

module.exports = { handleConnection };
