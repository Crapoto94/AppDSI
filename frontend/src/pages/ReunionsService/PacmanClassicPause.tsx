import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, TouchEvent as ReactTouchEvent } from 'react';
import type { Socket } from 'socket.io-client';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Gamepad2, Hourglass, Play, Trophy, X } from 'lucide-react';
import GameLeaderboard from './GameLeaderboard';

/**
 * Pac-Man (arcade classique) : jeu de poursuite multijoueur des pauses de réunion.
 * Le premier joueur est Pac-Man, les suivants sont les fantômes (Blinky, Pinky,
 * Inky, Clyde). Le serveur avance case par case ; l'écran interpole pour un
 * déplacement fluide.
 */

type Dir = 'up' | 'down' | 'left' | 'right';
type Role = 'pac' | 'ghost';

interface Entity {
    id: string; name: string; role: Role; r: number; c: number; pr: number; pc: number; p: number; v: number; nd: Dir | null; dir: Dir | null;
    color: string | null; ghostType: string | null; bot: boolean; inv: boolean; home: boolean; lives: number; score: number; eliminated: boolean;
}
interface GameEvent { type: string; r: number; c: number; age: number; name: string | null; points: number | null; label: string | null; level: number | null }
interface Fruit { kind: string; label: string; points: number; r: number; c: number }
interface RankingRow { id: string; name: string; role: Role; score: number; lives: number; eliminated: boolean }
interface State {
    w: number; h: number; grid: string[]; tickMs: number; level: number; entities: Entity[]; events: GameEvent[];
    fruit: Fruit | null; frightened: boolean; frightenedMs: number; maxLives: number; scorePac: number; dotsLeft: number; timeLeft: number;
    status: string; ranking: RankingRow[] | null; me: { id: string; role: Role; color: string | null; lives: number; eliminated: boolean } | null;
}
interface Snapshot {
    meetingId: number; itemId: number; status: 'lobby' | 'playing' | 'done';
    state: State | null; lobby: { id: string; name: string }[];
}

const CELL = 18;
const KEYS: Record<string, Dir> = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    z: 'up', s: 'down', q: 'left', d: 'right',
};
const VEC: Record<Dir, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const FRUIT_ICON: Record<string, string> = {
    cherry: '🍒', strawberry: '🍓', orange: '🍊', apple: '🍎', melon: '🍈', galaxian: '👾', bell: '🔔', key: '🔑',
};

const WALL_FILL = '#0a1266';
const WALL_EDGE = '#3550ff';
const BG = '#000000';
const DOT_COLOR = '#ffe0a8';
const PAC_COLOR = '#fde047';

function roleLabel(e: Entity) {
    if (e.role === 'pac') return 'Pac-Man';
    return e.name || 'Fantôme';
}
function roleColor(e: Entity) {
    return e.role === 'pac' ? PAC_COLOR : e.color || '#a78bfa';
}

/** Murs : blocs pleins, bord lumineux seulement côté couloir, style arcade. */
function drawMaze(ctx: CanvasRenderingContext2D, st: State, now: number) {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, st.w * CELL, st.h * CELL);
    const isWall = (r: number, c: number) => r >= 0 && r < st.h && c >= 0 && c < st.w && st.grid[r][c] === '#';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    st.grid.forEach((row, r) => {
        for (let c = 0; c < row.length; c++) {
            const ch = row[c], x = c * CELL, y = r * CELL;
            if (ch === '#') {
                ctx.fillStyle = WALL_FILL;
                ctx.fillRect(x, y, CELL, CELL);
                ctx.strokeStyle = WALL_EDGE;
                ctx.beginPath();
                const inset = 3;
                if (!isWall(r - 1, c) && r > 0) { ctx.moveTo(x, y + inset); ctx.lineTo(x + CELL, y + inset); }
                if (!isWall(r + 1, c) && r < st.h - 1) { ctx.moveTo(x, y + CELL - inset); ctx.lineTo(x + CELL, y + CELL - inset); }
                if (!isWall(r, c - 1) && c > 0) { ctx.moveTo(x + inset, y); ctx.lineTo(x + inset, y + CELL); }
                if (!isWall(r, c + 1) && c < st.w - 1) { ctx.moveTo(x + CELL - inset, y); ctx.lineTo(x + CELL - inset, y + CELL); }
                ctx.stroke();
            } else if (ch === '=') {
                ctx.fillStyle = '#ffb8ff';
                ctx.fillRect(x, y + CELL / 2 - 2, CELL, 4);
            } else if (ch === '.') {
                ctx.fillStyle = DOT_COLOR;
                ctx.beginPath(); ctx.arc(x + CELL / 2, y + CELL / 2, 2, 0, Math.PI * 2); ctx.fill();
            } else if (ch === 'o') {
                const pulse = 4 + Math.sin(now / 160) * 1.5;
                ctx.fillStyle = '#ffd1ec';
                ctx.beginPath(); ctx.arc(x + CELL / 2, y + CELL / 2, pulse, 0, Math.PI * 2); ctx.fill();
            }
        }
    });
}

/** Pac-Man : disque jaune avec une bouche en coin animée, orientée dans le sens de la marche. */
function drawPac(ctx: CanvasRenderingContext2D, e: Entity, x: number, y: number, now: number) {
    const rad = CELL / 2 + 1;
    const dir = e.dir || 'left';
    const angle = dir === 'right' ? 0 : dir === 'down' ? Math.PI / 2 : dir === 'left' ? Math.PI : -Math.PI / 2;
    const mouth = e.eliminated ? 0 : 0.12 + Math.abs(Math.sin(now / 110)) * 0.32;
    ctx.fillStyle = PAC_COLOR;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, rad, angle + mouth * Math.PI, angle - mouth * Math.PI + Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    // Œil
    const [vx, vy] = VEC[dir];
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.arc(x + vx * 2, y - rad * 0.45 + vy * 2, 1.6, 0, Math.PI * 2);
    ctx.fill();
}

/** Fantôme classique : dôme + bas ondulé, yeux qui suivent la direction. */
function drawGhost(ctx: CanvasRenderingContext2D, e: Entity, x: number, y: number, st: State, now: number) {
    const rad = CELL / 2;
    const blinking = st.frightened && st.frightenedMs < 2000 && Math.floor(now / 200) % 2 === 0;
    const body = st.frightened && !e.home ? (blinking ? '#e2e8f0' : '#1d4ed8') : e.color || '#ef4444';
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(x, y - 1, rad, Math.PI, 0);
    const wave = Math.sin(now / 120) * 1.5;
    ctx.lineTo(x + rad, y + rad - 1);
    for (let i = 0; i < 4; i++) {
        const x1 = x + rad - (i + 0.5) * (rad / 2), x2 = x + rad - (i + 1) * (rad / 2);
        ctx.quadraticCurveTo(x1, y + rad - 5 + (i % 2 ? wave : -wave), x2, y + rad - 1);
    }
    ctx.closePath(); ctx.fill();
    if (st.frightened && !e.home) {
        ctx.fillStyle = blinking ? '#dc2626' : '#fde68a';
        ctx.fillRect(x - 4, y - 3, 2, 2); ctx.fillRect(x + 2, y - 3, 2, 2);
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x - 5, y + 3); ctx.lineTo(x - 2, y + 1); ctx.lineTo(x, y + 3); ctx.lineTo(x + 2, y + 1); ctx.lineTo(x + 5, y + 3); ctx.stroke();
        return;
    }
    const [vx, vy] = VEC[e.dir || 'down'];
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.ellipse(x - 3.5, y - 2, 2.6, 3.3, 0, 0, Math.PI * 2); ctx.ellipse(x + 3.5, y - 2, 2.6, 3.3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath(); ctx.arc(x - 3.5 + vx * 1.3, y - 2 + vy * 1.5, 1.4, 0, Math.PI * 2); ctx.arc(x + 3.5 + vx * 1.3, y - 2 + vy * 1.5, 1.4, 0, Math.PI * 2); ctx.fill();
}

/**
 * Position affichée : le serveur avance case par case, mais transmet l'avance
 * déjà prise vers la case suivante (p, de 0 à 1), la vitesse (v, en cases par
 * tick) et la direction de ce prochain pas (nd). Entre deux états, on fait
 * glisser le personnage vers cette case à vitesse constante.
 */
function displayPos(e: Entity, elapsed: number, tickMs: number, w: number) {
    const v = e.v || 1;
    let k = (e.p || 0) - v + v * Math.min(1.5, elapsed / tickMs);
    if (k >= 0) {
        if (!e.nd) return { r: e.r, c: e.c };
        k = Math.min(0.98, k);
        const [dx, dy] = VEC[e.nd];
        return { r: e.r + dy * k, c: e.c + dx * k };
    }
    const dr = e.r - e.pr;
    let dc = e.c - e.pc;
    if (dc > 1) dc -= w; else if (dc < -1) dc += w; // tunnel
    if (Math.abs(dr) + Math.abs(dc) !== 1) return { r: e.r, c: e.c };
    return { r: e.r + dr * k, c: e.c + dc * k };
}

/** Initiales d'un joueur (2 lettres au plus). */
function initials(name: string) {
    const words = name.replace(/[()]/g, ' ').split(/[\s.'_-]+/).filter(Boolean);
    return words.slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
}

function drawInitials(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
    ctx.font = '800 9px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 6, h = 11;
    const ty = Math.max(h / 2 + 1, y - CELL / 2 - 8);
    ctx.fillStyle = 'rgba(15,23,42,.85)';
    ctx.beginPath(); ctx.roundRect(x - w / 2, ty - h / 2, w, h, 4); ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(text, x, ty + 0.5);
}

/** Image complète ; elapsed = temps écoulé depuis le dernier état reçu. */
function drawFrame(ctx: CanvasRenderingContext2D, st: State, myId: string, now: number, elapsed: number) {
    drawMaze(ctx, st, now);
    if (st.fruit) {
        ctx.font = `${CELL + 2}px "Segoe UI Emoji","Apple Color Emoji",sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(FRUIT_ICON[st.fruit.kind] || '🍒', st.fruit.c * CELL + CELL / 2, st.fruit.r * CELL + CELL / 2 + Math.sin(now / 200) * 1.5);
    }
    const drawn: { e: Entity; x: number; y: number }[] = [];
    const ordered = [...st.entities].sort((a, b) => Number(a.role !== 'ghost') - Number(b.role !== 'ghost'));
    for (const e of ordered) {
        if (e.eliminated) continue;
        const pos = displayPos(e, elapsed, st.tickMs || 140, st.w);
        const x = pos.c * CELL + CELL / 2, y = pos.r * CELL + CELL / 2;
        drawn.push({ e, x, y });
        ctx.globalAlpha = e.inv ? (Math.floor(now / 120) % 2 ? 0.35 : 0.8) : e.home ? 0.6 : 1;
        if (e.role === 'ghost') drawGhost(ctx, e, x, y, st, now);
        else drawPac(ctx, e, x, y, now);
        ctx.globalAlpha = 1;
        if (e.id === myId) {
            ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]);
            ctx.beginPath(); ctx.arc(x, y, CELL / 2 + 5, 0, Math.PI * 2); ctx.stroke();
            ctx.setLineDash([]);
        }
    }
    for (const { e, x, y } of drawn) {
        if (e.bot) continue;
        drawInitials(ctx, initials(e.name), x, y, roleColor(e));
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const ev of st.events) {
        const age = ev.age + elapsed;
        const alpha = Math.max(0, 1 - age / 1500);
        if (!alpha) continue;
        const x = ev.c * CELL + CELL / 2, y = ev.r * CELL + CELL / 2 - age / 60;
        ctx.globalAlpha = alpha;
        if (ev.type === 'level') {
            ctx.font = '900 22px system-ui, sans-serif'; ctx.fillStyle = '#34d399';
            ctx.fillText(`Niveau ${ev.level}`, (st.w * CELL) / 2, (st.h * CELL) / 2 - 40);
        } else if (ev.points) {
            ctx.font = '800 12px system-ui, sans-serif'; ctx.fillStyle = ev.type === 'bonus' ? '#fbbf24' : '#22d3ee';
            ctx.fillText(`+${ev.points}`, x, y);
        } else if (ev.type === 'pac_caught' || ev.type === 'eliminated') {
            ctx.strokeStyle = ev.type === 'eliminated' ? '#f43f5e' : '#fca5a5'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(ev.c * CELL + CELL / 2, ev.r * CELL + CELL / 2, 6 + age / 40, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.globalAlpha = 1;
    }
}

export default function PacmanClassicPause({ socket, meetingId, itemId, playerName, allowed = true, onClose }: {
    socket: Socket | null; meetingId: number; itemId: number; playerName: string; allowed?: boolean; onClose: () => void;
}) {
    const [snap, setSnap] = useState<Snapshot | null>(null);
    const [blocked, setBlocked] = useState('');
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const latest = useRef<{ st: State | null; at: number }>({ st: null, at: 0 });
    const onCloseRef = useRef(onClose);
    useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

    useEffect(() => {
        if (!socket || !allowed) return;
        const mine = (p: { meetingId?: number; itemId?: number }) => Number(p?.meetingId) === meetingId && Number(p?.itemId) === itemId;
        const onSnap = (p: Snapshot) => {
            if (!mine(p)) return;
            latest.current = { st: p.state, at: performance.now() };
            setBlocked(''); setSnap(p);
        };
        const onBlocked = (p: Snapshot & { message?: string }) => { if (mine(p)) setBlocked(p.message || 'Attendez la pause.'); };
        const onClosed = (p: Snapshot) => { if (Number(p?.meetingId) === meetingId) onCloseRef.current(); };
        socket.on('rs_pacman_classic', onSnap);
        socket.on('rs_pacman_classic_blocked', onBlocked);
        socket.on('rs_pacman_classic_closed', onClosed);
        socket.emit('pacman_classic_join', { meetingId, itemId, name: playerName });
        return () => {
            socket.emit('pacman_classic_leave', { meetingId, itemId });
            socket.off('rs_pacman_classic', onSnap);
            socket.off('rs_pacman_classic_blocked', onBlocked);
            socket.off('rs_pacman_classic_closed', onClosed);
        };
    }, [socket, meetingId, itemId, playerName, allowed]);

    const move = useCallback((dir: Dir) => { socket?.emit('pacman_classic_move', { meetingId, itemId, dir }); }, [socket, meetingId, itemId]);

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

    // Glisser du doigt sur le plateau (tablette, téléphone)
    const touch = useRef<{ x: number; y: number } | null>(null);
    const onTouchStart = (e: ReactTouchEvent) => { const p = e.touches[0]; touch.current = { x: p.clientX, y: p.clientY }; };
    const onTouchEnd = (e: ReactTouchEvent) => {
        const s = touch.current, p = e.changedTouches[0];
        touch.current = null;
        if (!s) return;
        const dx = p.clientX - s.x, dy = p.clientY - s.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
        move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    };

    const myId = socket?.id || '';
    const playing = snap?.status === 'playing';
    useEffect(() => {
        if (!playing) return;
        let raf = 0;
        const loop = () => {
            const ctx = canvasRef.current?.getContext('2d');
            const { st, at } = latest.current;
            if (ctx && st) {
                const now = performance.now();
                drawFrame(ctx, st, myId, now, now - at);
            }
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
    }, [playing, myId]);

    const state = snap?.state || null;
    const me = state?.entities.find(e => e.id === myId) || null;
    const scores = (state?.entities || []).filter(e => !e.bot).sort((a, b) => b.score - a.score);
    const start = () => socket?.emit('pacman_classic_start', { meetingId, itemId, name: playerName });

    const scoreList = (
        <div style={{ minWidth: 230, flex: '0 1 290px' }}>
            {scores.map((p, i) => (
                <div key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '.4rem .55rem', borderRadius: 8, marginBottom: 5, background: p.id === myId ? '#312e81' : '#1e293b', color: '#f8fafc', fontSize: '.8rem', opacity: p.eliminated ? 0.55 : 1, borderLeft: `3px solid ${roleColor(p)}` }}>
                    <span style={{ width: 18, color: '#94a3b8', fontWeight: 800 }}>{i + 1}</span>
                    <span style={{ flex: 1, fontWeight: 700 }}>{p.id === myId ? 'Vous' : p.name}</span>
                    <span style={{ color: '#94a3b8', fontSize: '.68rem' }}>{roleLabel(p)} · {'♥'.repeat(Math.max(0, p.lives))}</span>
                    <span style={{ color: '#fbbf24', fontWeight: 800 }}>{p.score}</span>
                </div>
            ))}
        </div>
    );

    const resultLabel = state?.status === 'pacwin' ? 'Pac-Man a mangé tous les fantômes !'
        : state?.status === 'ghostwin' ? 'Les fantômes ont attrapé Pac-Man !'
        : 'Fin du temps de pause';

    return (
        <div className="rsv-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="rsv-modal" style={{ maxWidth: 940, width: 'min(98vw, 940px)' }}>
                <div className="rsv-modal-head" style={{ background: 'linear-gradient(135deg,#fef9c3,#fde68a)' }}>
                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#713f12', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Gamepad2 size={18} /> Pause — Pac-Man (arcade) multijoueur
                    </h3>
                    <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#713f12' }}><X size={18} /></button>
                </div>
                <div className="rsv-modal-body" style={{ background: '#000000', minHeight: 380 }}>
                    {(!allowed || blocked) ? (
                        <div style={{ display: 'grid', gap: 10, justifyItems: 'center', padding: '2rem', color: '#cbd5e1', textAlign: 'center' }}>
                            <Hourglass size={40} color="#fbbf24" />
                            {blocked || 'Attendez que le maître du temps mette la réunion sur la pause.'}
                        </div>
                    ) : !snap ? (
                        <div style={{ color: '#cbd5e1' }}>Connexion au jeu…</div>
                    ) : playing && state ? (
                        <div>
                            <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap', color: '#e2e8f0', fontSize: '.85rem', marginBottom: 8 }}>
                                <span>{me ? <>Vous êtes <b style={{ color: roleColor(me) }}>{roleLabel(me)}</b>{me.eliminated ? ' (éliminé)' : ' (cercle pointillé)'}</> : 'Spectateur'}</span>
                                <span>Niveau <b>{state.level}</b></span>
                                <span>Score Pac-Man <b style={{ color: '#fbbf24' }}>{state.scorePac}</b></span>
                                <span>Gommes restantes <b>{state.dotsLeft}</b></span>
                                <span>⏱ <b>{state.timeLeft}s</b></span>
                                {state.fruit && <span style={{ color: '#fbbf24' }}>{FRUIT_ICON[state.fruit.kind]} {state.fruit.label} : {state.fruit.points} pts</span>}
                            </div>
                            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'flex-start' }}>
                                <div>
                                    <canvas ref={canvasRef} width={state.w * CELL} height={state.h * CELL}
                                        onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
                                        style={{ maxWidth: '100%', borderRadius: 10, display: 'block', boxShadow: '0 0 0 2px #1e3a8a, 0 0 24px rgba(53,80,255,.4)', touchAction: 'none' }} />
                                    <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginTop: 8 }}>
                                        {([['left', ArrowLeft], ['up', ArrowUp], ['down', ArrowDown], ['right', ArrowRight]] as const).map(([dir, Icon]) => (
                                            <button key={dir} onClick={() => move(dir)} style={{ width: 46, height: 40, borderRadius: 9, border: '1px solid #334155', background: '#0f172a', color: '#f8fafc', display: 'grid', placeItems: 'center', cursor: 'pointer' }}><Icon size={16} /></button>
                                        ))}
                                    </div>
                                    <div style={{ color: '#64748b', fontSize: '.7rem', textAlign: 'center', marginTop: 6 }}>Flèches, ZQSD ou glisser</div>
                                </div>
                                {scoreList}
                            </div>
                        </div>
                    ) : (
                        <div style={{ display: 'grid', gap: 14, justifyItems: 'center', padding: '1rem 0' }}>
                            {snap.status === 'done' ? (
                                <>
                                    <Trophy size={40} color="#fbbf24" />
                                    <div style={{ color: '#f8fafc', fontWeight: 900 }}>Partie terminée — {resultLabel}</div>
                                    {state && <div style={{ color: '#94a3b8', fontSize: '.8rem' }}>Niveau atteint : {state.level}</div>}
                                    {scoreList}
                                </>
                            ) : (
                                <>
                                    <div style={{ color: '#e2e8f0', fontWeight: 800 }}>{snap.lobby.length} joueur(s) prêt(s) : {snap.lobby.map(p => p.name).join(', ')}</div>
                                    <div style={{ color: '#94a3b8', fontSize: '.78rem', textAlign: 'center', maxWidth: 540, lineHeight: 1.5 }}>
                                        Le premier joueur est <b style={{ color: PAC_COLOR }}>Pac-Man</b> ; les suivants incarnent les fantômes
                                        Blinky (rouge), Pinky (rose), Inky (cyan) et Clyde (orange). Des fantômes automatiques complètent l'équipe.
                                        Mangez toutes les gommes pour passer au niveau suivant ; une super-gomme permet de manger les fantômes.
                                        Les fruits classiques (cerise, fraise…) apparaissent sous la maison. 3 vies chacun.
                                    </div>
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
