import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Socket } from 'socket.io-client';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Gamepad2, Hourglass, Play, Trophy, X } from 'lucide-react';
import GameLeaderboard from './GameLeaderboard';

type Dir = 'up' | 'down' | 'left' | 'right';
type Role = 'mr' | 'mrs' | 'ghost';

interface Entity {
    id: string; name: string; role: Role; r: number; c: number; dir: Dir | null;
    color: string | null; bot: boolean; inv: boolean; lives: number; score: number; eliminated: boolean;
}
interface State { w: number; h: number; grid: string[]; entities: Entity[]; frightened: boolean; timeLeft: number; status: string }
interface Snapshot {
    meetingId: number; itemId: number; status: 'lobby' | 'playing' | 'done';
    state: State | null; lobby: { id: string; name: string }[];
}

const CELL = 17;
const KEYS: Record<string, Dir> = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    z: 'up', s: 'down', q: 'left', d: 'right',
};
const ROLE_LABEL: Record<Role, string> = { mr: 'Mr Pac-Man', mrs: 'Mme Pac-Man', ghost: 'Fantôme' };
const ANGLE: Record<Dir, number> = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };

function draw(ctx: CanvasRenderingContext2D, st: State, myId: string) {
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, st.w * CELL, st.h * CELL);
    st.grid.forEach((row, r) => row.split('').forEach((ch, c) => {
        const x = c * CELL, y = r * CELL;
        if (ch === '#') { ctx.fillStyle = '#1d4ed8'; ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2); }
        else if (ch === '.' || ch === 'o') {
            ctx.fillStyle = '#fde68a';
            ctx.beginPath(); ctx.arc(x + CELL / 2, y + CELL / 2, ch === 'o' ? 5 : 2, 0, Math.PI * 2); ctx.fill();
        }
    }));
    for (const e of st.entities) {
        if (e.eliminated) continue;
        const x = e.c * CELL + CELL / 2, y = e.r * CELL + CELL / 2, rad = CELL / 2;
        ctx.globalAlpha = e.inv ? 0.5 : 1;
        if (e.role === 'ghost') {
            ctx.fillStyle = st.frightened ? '#3b82f6' : e.color || '#ff2e88';
            ctx.beginPath(); ctx.arc(x, y - 1, rad, Math.PI, 0); ctx.lineTo(x + rad, y + rad); ctx.lineTo(x + rad / 2, y + rad - 3);
            ctx.lineTo(x, y + rad); ctx.lineTo(x - rad / 2, y + rad - 3); ctx.lineTo(x - rad, y + rad); ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.fillRect(x - 5, y - 4, 3, 4); ctx.fillRect(x + 2, y - 4, 3, 4);
        } else {
            const a = ANGLE[e.dir || 'right'];
            ctx.fillStyle = e.role === 'mr' ? '#facc15' : '#f9a8d4';
            ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, rad + 1, a + 0.6, a - 0.6 + Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (e.id === myId) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, rad + 4, 0, Math.PI * 2); ctx.stroke(); }
    }
}

export default function PacmanPause({ socket, meetingId, itemId, playerName, allowed = true, onClose }: {
    socket: Socket | null; meetingId: number; itemId: number; playerName: string; allowed?: boolean; onClose: () => void;
}) {
    const [snap, setSnap] = useState<Snapshot | null>(null);
    const [blocked, setBlocked] = useState('');
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const onCloseRef = useRef(onClose);
    useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

    useEffect(() => {
        if (!socket || !allowed) return;
        const mine = (p: { meetingId?: number; itemId?: number }) => Number(p?.meetingId) === meetingId && Number(p?.itemId) === itemId;
        const onSnap = (p: Snapshot) => { if (mine(p)) { setBlocked(''); setSnap(p); } };
        const onBlocked = (p: Snapshot & { message?: string }) => { if (mine(p)) setBlocked(p.message || 'Attendez la pause.'); };
        const onClosed = (p: Snapshot) => { if (Number(p?.meetingId) === meetingId) onCloseRef.current(); };
        socket.on('rs_pacman', onSnap);
        socket.on('rs_pacman_blocked', onBlocked);
        socket.on('rs_pacman_closed', onClosed);
        socket.emit('pacman_join', { meetingId, itemId, name: playerName });
        return () => {
            socket.emit('pacman_leave', { meetingId, itemId });
            socket.off('rs_pacman', onSnap);
            socket.off('rs_pacman_blocked', onBlocked);
            socket.off('rs_pacman_closed', onClosed);
        };
    }, [socket, meetingId, itemId, playerName, allowed]);

    const move = useCallback((dir: Dir) => { socket?.emit('pacman_move', { meetingId, itemId, dir }); }, [socket, meetingId, itemId]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const dir = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
            if (!dir) return;
            e.preventDefault();
            move(dir);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [move]);

    const myId = socket?.id || '';
    const state = snap?.state || null;
    useEffect(() => {
        const ctx = canvasRef.current?.getContext('2d');
        if (ctx && state) draw(ctx, state, myId);
    }, [state, myId]);

    const me = state?.entities.find(e => e.id === myId) || null;
    // Toujours dans l'ordre des points (fantômes automatiques exclus).
    const scores = (state?.entities || []).filter(e => !e.bot).sort((a, b) => b.score - a.score);
    const start = () => socket?.emit('pacman_start', { meetingId, itemId, name: playerName });

    const scoreList = (
        <div style={{ minWidth: 220, flex: '0 1 280px' }}>
            {scores.map((p, i) => (
                <div key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '.4rem .55rem', borderRadius: 8, marginBottom: 5, background: p.id === myId ? '#1e3a8a' : '#1e293b', color: '#f8fafc', fontSize: '.8rem', opacity: p.eliminated ? 0.55 : 1 }}>
                    <span style={{ width: 18, color: '#94a3b8', fontWeight: 800 }}>{i + 1}</span>
                    <span style={{ flex: 1, fontWeight: 700 }}>{p.id === myId ? 'Vous' : p.name}</span>
                    <span style={{ color: '#94a3b8', fontSize: '.68rem' }}>{ROLE_LABEL[p.role]} · {'♥'.repeat(Math.max(0, p.lives))}</span>
                    <span style={{ color: '#fbbf24', fontWeight: 800 }}>{p.score}</span>
                </div>
            ))}
        </div>
    );

    return (
        <div className="rsv-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="rsv-modal" style={{ maxWidth: 900, width: 'min(98vw, 900px)' }}>
                <div className="rsv-modal-head" style={{ background: 'linear-gradient(135deg,#fffbeb,#fef3c7)' }}>
                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#92400e', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Gamepad2 size={18} /> Pause — Pac-Man multijoueur
                    </h3>
                    <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#92400e' }}><X size={18} /></button>
                </div>
                <div className="rsv-modal-body" style={{ background: '#0f172a', minHeight: 380 }}>
                    {(!allowed || blocked) ? (
                        <div style={{ display: 'grid', gap: 10, justifyItems: 'center', padding: '2rem', color: '#cbd5e1', textAlign: 'center' }}>
                            <Hourglass size={40} color="#fbbf24" />
                            {blocked || 'Attendez que le maître du temps mette la réunion sur la pause.'}
                        </div>
                    ) : !snap ? (
                        <div style={{ color: '#cbd5e1' }}>Connexion au jeu…</div>
                    ) : snap.status === 'playing' && state ? (
                        <div>
                            <div style={{ textAlign: 'center', color: '#e2e8f0', fontSize: '.85rem', marginBottom: 8 }}>
                                {me ? <>Vous êtes <b style={{ color: me.color || '#facc15' }}>{ROLE_LABEL[me.role]}</b>{me.eliminated ? ' (éliminé)' : ' (entouré en blanc)'}</> : 'Spectateur'} · ⏱ {state.timeLeft}s
                            </div>
                            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'flex-start' }}>
                                <div>
                                    <canvas ref={canvasRef} width={state.w * CELL} height={state.h * CELL} style={{ maxWidth: '100%', borderRadius: 8, display: 'block' }} />
                                    <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginTop: 8 }}>
                                        {([['left', ArrowLeft], ['up', ArrowUp], ['down', ArrowDown], ['right', ArrowRight]] as const).map(([dir, Icon]) => (
                                            <button key={dir} onClick={() => move(dir)} style={{ width: 46, height: 40, borderRadius: 9, border: '1px solid #475569', background: '#1e293b', color: '#f8fafc', display: 'grid', placeItems: 'center', cursor: 'pointer' }}><Icon size={16} /></button>
                                        ))}
                                    </div>
                                    <div style={{ color: '#64748b', fontSize: '.7rem', textAlign: 'center', marginTop: 6 }}>Flèches ou ZQSD · les fantômes ne font pas demi-tour</div>
                                </div>
                                {scoreList}
                            </div>
                        </div>
                    ) : (
                        <div style={{ display: 'grid', gap: 14, justifyItems: 'center', padding: '1rem 0' }}>
                            {snap.status === 'done' ? (
                                <>
                                    <Trophy size={40} color="#fbbf24" />
                                    <div style={{ color: '#f8fafc', fontWeight: 900 }}>Partie terminée</div>
                                    {scoreList}
                                </>
                            ) : (
                                <>
                                    <div style={{ color: '#e2e8f0', fontWeight: 800 }}>{snap.lobby.length} joueur(s) prêt(s) : {snap.lobby.map(p => p.name).join(', ')}</div>
                                    <div style={{ color: '#64748b', fontSize: '.78rem', textAlign: 'center' }}>Deux joueurs sont Mr et Mme Pac-Man, les suivants sont des fantômes.</div>
                                </>
                            )}
                            <button onClick={start} style={startBtn}><Play size={15} /> {snap.status === 'done' ? 'Nouvelle partie' : 'Lancer la partie'}</button>
                            <GameLeaderboard socket={socket} refreshKey={snap.status} />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

const startBtn: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 7, padding: '.55rem 1rem', borderRadius: 9,
    background: '#22c55e', color: '#052e16', border: 'none', fontWeight: 800, cursor: 'pointer', fontSize: '.85rem',
};
