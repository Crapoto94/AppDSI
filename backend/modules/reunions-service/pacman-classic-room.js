/** Pac-Man (arcade classique) des pauses de réunion : une salle par pause, comme Tetris et Glouton. */
const { PacmanClassicGame } = require('./pacman-classic');
const { recordWin } = require('./game-wins');

const rooms = new Map(); // `${meetingId}:${itemId}` -> { meetingId, itemId, lobby, game, timer }

const playersOf = (room) => [...room.lobby.values()];

function snapshot(room) {
    const st = room.game?.publicState() || null;
    return {
        meetingId: room.meetingId,
        itemId: room.itemId,
        status: !st ? 'lobby' : st.status === 'playing' ? 'playing' : 'done',
        state: st,
        lobby: playersOf(room).map(p => ({ id: p.id, name: p.name })),
    };
}

const emit = (io, room) => io.to(`rs:${room.meetingId}`).emit('rs_pacman_classic', snapshot(room));

function stopTimer(room) {
    if (room.timer) { clearInterval(room.timer); room.timer = null; }
}

/** Fin de partie (une seule fois) : la victoire est enregistrée avant l'envoi du résultat. */
async function finish(io, room) {
    if (!room.timer) return;
    stopTimer(room);
    await recordWin('pacman_classic', room.meetingId, room.game.ranking());
    emit(io, room);
}

function closeMeeting(io, meetingId, message) {
    for (const [key, room] of rooms) {
        if (Number(room.meetingId) !== Number(meetingId)) continue;
        if (room.timer) {
            stopTimer(room);
            recordWin('pacman_classic', room.meetingId, room.game.ranking());
        }
        rooms.delete(key);
        io.to(`rs:${room.meetingId}`).emit('rs_pacman_classic_closed', { meetingId: room.meetingId, itemId: room.itemId, message });
    }
}

function handleConnection(io, socket, { isPauseActive, pauseRemainingSeconds, PAUSE_WAIT_MESSAGE }) {
    const parse = (data) => {
        const meetingId = parseInt(data?.meetingId, 10);
        const itemId = parseInt(data?.itemId, 10);
        return meetingId && itemId ? { meetingId, itemId, key: `${meetingId}:${itemId}` } : null;
    };

    const join = async (data) => {
        const ids = parse(data);
        if (!ids) return null;
        if (!(await isPauseActive(ids.meetingId, ids.itemId, socket))) {
            socket.emit('rs_pacman_classic_blocked', { ...ids, message: PAUSE_WAIT_MESSAGE });
            return null;
        }
        let room = rooms.get(ids.key);
        if (!room) {
            room = { meetingId: ids.meetingId, itemId: ids.itemId, lobby: new Map(), game: null, timer: null, starting: false };
            rooms.set(ids.key, room);
        }
        const name = String(data.name || room.lobby.get(socket.id)?.name || socket.user?.displayName || socket.user?.username || 'Participant').slice(0, 40);
        const player = { id: socket.id, name, username: String(socket.user?.username || '').toLowerCase() };
        room.lobby.set(socket.id, player);
        if (room.timer) room.game.addPlayer(player);
        socket.data.pacmanClassicRooms = (socket.data.pacmanClassicRooms || new Set()).add(ids.key);
        return room;
    };

    socket.on('pacman_classic_join', async (data) => {
        const room = await join(data);
        if (room) emit(io, room);
    });

    socket.on('pacman_classic_start', async (data) => {
        const room = await join(data);
        if (!room || room.timer || room.starting) return;
        room.starting = true;
        const seconds = await pauseRemainingSeconds(room.meetingId, room.itemId);
        room.starting = false;
        room.game = new PacmanClassicGame(playersOf(room), { seconds });
        room.timer = setInterval(() => {
            room.game.tick();
            if (room.game.status !== 'playing') finish(io, room);
            else emit(io, room);
        }, room.game.tickMs);
        emit(io, room);
    });

    socket.on('pacman_classic_move', (data) => {
        const ids = parse(data);
        if (ids) rooms.get(ids.key)?.game?.setDir(socket.id, String(data.dir || ''));
    });

    const leave = (key) => {
        const room = rooms.get(key);
        socket.data.pacmanClassicRooms?.delete(key);
        if (!room || !room.lobby.delete(socket.id)) return;
        if (room.timer) {
            room.game.removePlayer(socket.id);
            if (room.game.status !== 'playing') finish(io, room);
        }
        if (room.lobby.size === 0) { stopTimer(room); rooms.delete(key); return; }
        emit(io, room);
    };

    socket.on('pacman_classic_leave', (data) => { const ids = parse(data); if (ids) leave(ids.key); });
    socket.on('disconnect', () => { for (const key of [...(socket.data.pacmanClassicRooms || [])]) leave(key); });
}

module.exports = { handleConnection, closeMeeting };
