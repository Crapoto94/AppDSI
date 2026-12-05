import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Socket } from 'socket.io-client';
import axios from 'axios';
import {
    Car, Check, ChevronLeft, Flag, Gamepad2, Hourglass, Info, Maximize2,
    Play, RotateCw, Trophy, Users, User, X,
} from 'lucide-react';

/**
 * Mario Kart 64 multijoueur des pauses de réunion.
 *
 * Le jeu (MarioKart64JS, patché par le backend) est auto-hébergé sous /api/mk64/game/ et
 * affiché dans une iframe : chaque joueur voit sa propre vue, en plein écran,
 * et le lobby du jeu affiche les noms réels des connectés. Les réglages
 * (2 à 8 joueurs, circuit, personnage) sont partagés avec tous les écrans de la
 * réunion via le socket des réunions.
 */

const GAME_PATH = '/api/mk64/game/';
const PLAYER_COUNTS = [2, 3, 4, 5, 6, 7, 8] as const;

const TRACKS = [
    ['luigi', 'Luigi Raceway'],
    ['moomoo', 'Moo Moo Farm'],
    ['koopa', 'Koopa Troopa Beach'],
    ['kalimari', 'Kalimari Desert'],
    ['toad', 'Toad’s Turnpike'],
    ['frappe', 'Frappe Snowland'],
    ['choco', 'Choco Mountain'],
    ['mario', 'Mario Raceway'],
    ['wario', 'Wario Stadium'],
    ['sherbet', 'Sherbet Land'],
    ['royal', 'Royal Raceway'],
    ['bowser', 'Bowser’s Castle'],
    ['dk', 'DK’s Jungle Parkway'],
    ['yoshi', 'Yoshi Valley'],
    ['banshee', 'Banshee Boardwalk'],
    ['rainbow', 'Rainbow Road'],
] as const;

const CHARACTERS = [
    ['mario', 'Mario', '#ef4444'],
    ['luigi', 'Luigi', '#22c55e'],
    ['peach', 'Peach', '#f9a8d4'],
    ['toad', 'Toad', '#60a5fa'],
    ['yoshi', 'Yoshi', '#4ade80'],
    ['donkeykong', 'Donkey Kong', '#b45309'],
    ['wario', 'Wario', '#eab308'],
    ['bowser', 'Bowser', '#dc2626'],
] as const;

const CHAR_LABEL: Record<string, string> = Object.fromEntries(CHARACTERS.map(([id, label]) => [id, label]));

interface RoomPlayer { id: number; name: string; char: string; username?: string | null; ready?: boolean; bot?: boolean }
interface RoomState {
    meetingId: string; status: 'idle' | 'waiting' | 'starting' | 'racing';
    code: string | null; max: number; course: string | null; countdown: number;
    test?: boolean; players: RoomPlayer[];
}

interface GameSetup { players: number; track: string; char: string; cc: string }

const DEFAULT_SETUP: GameSetup = { players: 2, track: 'mario', char: 'mario', cc: '150' };

function clampPlayers(n: unknown) {
    const v = Number(n) || 2;
    return Math.min(8, Math.max(2, v));
}

export default function MarioKartPause({
    socket, meetingId, token, playerName, allowed = true, onClose,
}: {
    socket?: Socket | null;
    meetingId: number;
    token?: string | null;
    playerName: string;
    allowed?: boolean;
    onClose: () => void;
}) {
    const [setup, setSetup] = useState<GameSetup>(DEFAULT_SETUP);
    const [launched, setLaunched] = useState(false);
    const [testMode, setTestMode] = useState(false);
    const [room, setRoom] = useState<RoomState | null>(null);
    const iframeRef = useRef<HTMLIFrameElement>(null);

    // Réglage partagé avec les autres écrans de la réunion.
    useEffect(() => {
        if (!socket) return;
        const onSetup = (p: Partial<GameSetup> & { meetingId?: number }) => {
            if (Number(p?.meetingId) !== Number(meetingId)) return;
            setSetup({
                players: clampPlayers(p.players),
                track: String(p.track || DEFAULT_SETUP.track),
                char: String(p.char || DEFAULT_SETUP.char),
                cc: ['50', '100', '150', 'extra'].includes(String(p.cc)) ? String(p.cc) : DEFAULT_SETUP.cc,
            });
        };
        socket.on('rs_mariokart_setup', onSetup);
        socket.emit('rs_mariokart_join', { meetingId });
        return () => { socket.off('rs_mariokart_setup', onSetup); };
    }, [socket, meetingId]);

    const share = useCallback((next: GameSetup) => {
        socket?.emit('rs_mariokart_setup', { meetingId, ...next });
    }, [socket, meetingId]);

    const change = (patch: Partial<GameSetup>) => {
        const next = { ...setup, ...patch };
        setSetup(next);
        share(next);
    };

    // Suivi des connectés (noms réels) via le lobby du jeu.
    useEffect(() => {
        if (!launched || !token) return;
        let alive = true;
        const load = async () => {
            try {
                const r = await axios.get(`/api/mk64/rooms/${meetingId}`, {
                    headers: { Authorization: `Bearer ${token}` },
                });
                if (alive) setRoom(r.data);
            } catch { /* le lobby n'est pas encore prêt */ }
        };
        load();
        const timer = setInterval(load, 2000);
        return () => { alive = false; clearInterval(timer); };
    }, [launched, meetingId, token]);

    const lobbyUrl = useMemo(() => {
        const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        return `${proto}://${window.location.host}/api/mk64/mp?token=${encodeURIComponent(token || '')}`;
    }, [token]);

    const gameSrc = useMemo(() => {
        const q = new URLSearchParams({
            track: setup.track,
            char: setup.char,
            cc: setup.cc,
            // En test solo : Grand Prix + karts IA pour compléter la grille.
            mode: testMode ? 'mario_gp' : 'vs',
            players: String(setup.players),
            meeting: String(meetingId),
            player: playerName,
            test: testMode ? '1' : '0',
            lobby: lobbyUrl,
        });
        return `${GAME_PATH}?${q.toString()}`;
    }, [setup, meetingId, playerName, lobbyUrl, testMode]);

    const start = (withTestBots = false) => {
        setTestMode(withTestBots);
        share(setup);
        setLaunched(true);
    };

    const reloadGame = () => {
        try { iframeRef.current?.contentWindow?.location.reload(); } catch { /* ignore */ }
    };

    const fullscreen = () => {
        try { iframeRef.current?.requestFullscreen?.(); } catch { /* ignore */ }
    };

    const players = room?.players || [];
    const status = room?.status === 'waiting'
        ? (room.countdown >= 0 ? `Démarrage dans ${room.countdown} s` : 'En attente de joueurs')
        : room?.status === 'starting' ? 'Chargement du circuit…'
            : room?.status === 'racing' ? 'Course en cours'
                : 'Connexion au lobby…';

    return (
        <div className="rsv-modal-overlay"
            style={{ zIndex: 1600 }}
            onClick={e => { if (!launched && e.target === e.currentTarget) onClose(); }}>
            <div className="rsv-modal" style={{ maxWidth: launched ? 1200 : 860, width: launched ? 'min(98vw, 1200px)' : 'min(98vw, 860px)' }}>
                <div className="rsv-modal-head" style={{ background: 'linear-gradient(135deg,#fef2f2,#fee2e2)' }}>
                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#991b1b', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Car size={18} /> Pause — Mario Kart 64 multijoueur
                    </h3>
                    <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
                        {launched && (
                            <>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 800, color: '#991b1b', fontSize: '.8rem', background: '#fff', borderRadius: 999, padding: '3px 9px' }}>
                                    <Users size={13} /> {players.length}/{setup.players}
                                </span>
                                <button onClick={reloadGame} title="Recharger le jeu" style={iconBtn}><RotateCw size={16} /></button>
                                <button onClick={fullscreen} title="Plein écran" style={iconBtn}><Maximize2 size={16} /></button>
                                <button onClick={() => setLaunched(false)} title="Revenir aux réglages" style={iconBtn}><ChevronLeft size={16} /></button>
                            </>
                        )}
                        <button onClick={onClose} style={iconBtn}><X size={18} /></button>
                    </div>
                </div>

                {!launched ? (
                    <div className="rsv-modal-body" style={{ display: 'grid', gap: 14 }}>
                        {!allowed ? (
                            <div style={{ display: 'grid', gap: 10, justifyItems: 'center', padding: '2rem', color: '#64748b', textAlign: 'center' }}>
                                <Hourglass size={40} color="#f59e0b" />
                                Attendez que le maître du temps mette la réunion sur la pause.
                            </div>
                        ) : (
                            <>
                                <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '.85rem 1rem' }}>
                                    <Info size={20} color="#0ea5e9" style={{ flex: '0 0 auto', marginTop: 1 }} />
                                    <div style={{ fontSize: '.85rem', color: '#475569', lineHeight: 1.55 }}>
                                        Chacun joue sur <b>son propre écran</b>. Tous les joueurs de la réunion doivent utiliser
                                        le <b>même nombre de joueurs</b> ; le réglage ci-dessous est partagé en direct.
                                        Le lobby du jeu affiche les noms des connectés.
                                    </div>
                                </div>

                                <div>
                                    <div style={label}>Nombre de joueurs</div>
                                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                        {PLAYER_COUNTS.map(n => (
                                            <button key={n} onClick={() => change({ players: n })}
                                                style={pill(setup.players === n, '#dc2626')}>{n}</button>
                                        ))}
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                                    <div>
                                        <div style={label}><Flag size={13} style={{ verticalAlign: -2 }} /> Circuit</div>
                                        <select value={setup.track} onChange={e => change({ track: e.target.value })} style={select}>
                                            {TRACKS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <div style={label}><Gamepad2 size={13} style={{ verticalAlign: -2 }} /> Moteur</div>
                                        <select value={setup.cc} onChange={e => change({ cc: e.target.value })} style={select}>
                                            <option value="50">50 cc</option>
                                            <option value="100">100 cc</option>
                                            <option value="150">150 cc</option>
                                            <option value="extra">Extra (miroir)</option>
                                        </select>
                                    </div>
                                </div>

                                <div>
                                    <div style={label}><User size={13} style={{ verticalAlign: -2 }} /> Personnage</div>
                                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                        {CHARACTERS.map(([id, label, color]) => (
                                            <button key={id} onClick={() => change({ char: id })}
                                                style={{
                                                    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '.42rem .65rem',
                                                    borderRadius: 9, cursor: 'pointer', fontWeight: 700, fontSize: '.8rem',
                                                    border: setup.char === id ? `2px solid ${color}` : '1.5px solid #e2e8f0',
                                                    background: setup.char === id ? `${color}18` : '#fff',
                                                    color: setup.char === id ? '#0f172a' : '#475569',
                                                }}>
                                                <span style={{ width: 10, height: 10, borderRadius: 999, background: color }} />
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div style={{ fontSize: '.76rem', color: '#94a3b8', lineHeight: 1.5 }}>
                                    Le circuit est choisi par le premier joueur ; les autres sont automatiquement rechargés dessus.
                                    La course démarre 30 s après le premier inscrit, ou dès que le nombre de joueurs est atteint.
                                    Jeu fan-made — Mario Kart 64 © Nintendo. Résultats non enregistrés dans le classement des pauses.
                                </div>

                                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                                    <button onClick={() => start(false)} style={primaryBtn}><Play size={16} /> Lancer la partie</button>
                                    <button onClick={() => start(true)} style={secondaryBtn}><Gamepad2 size={16} /> Tester seul (IA)</button>
                                    <span style={{ fontSize: '.76rem', color: '#94a3b8' }}>
                                        Le jeu s'ouvre dans cette fenêtre ; cliquez dedans pour activer le clavier.
                                        En mode test, des karts IA complètent la course pour tester sans attendre d'autres joueurs.
                                    </span>
                                </div>
                            </>
                        )}
                    </div>
                ) : (
                    <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '.55rem .9rem', background: '#0f172a', color: '#e2e8f0', borderBottom: '1px solid #1e293b' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: '.82rem' }}>
                                {room?.status === 'racing' ? <Trophy size={15} color="#fbbf24" /> : <Users size={15} color="#93c5fd" />}
                                {status}
                            </span>
                            {room?.test && (
                                <span style={{ background: '#312e81', border: '1px solid #6366f1', color: '#c7d2fe', borderRadius: 999, padding: '2px 8px', fontSize: '.72rem', fontWeight: 800 }}>
                                    Mode test — IA
                                </span>
                            )}
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: 1, minWidth: 180 }}>
                                {players.length === 0 && <span style={{ fontSize: '.78rem', color: '#64748b' }}>Aucun joueur connecté pour l'instant…</span>}
                                {players.map(p => (
                                    <span key={p.id} title={p.username || ''} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: p.bot ? '#312e81' : '#1e293b', border: p.bot ? '1px solid #6366f1' : '1px solid #334155', borderRadius: 999, padding: '2px 8px', fontSize: '.74rem' }}>
                                        <User size={11} color={p.bot ? '#c4b5fd' : '#93c5fd'} />
                                        <b style={{ fontWeight: 700 }}>{p.name}</b>
                                        <span style={{ color: '#94a3b8' }}>{CHAR_LABEL[p.char] || p.char}</span>
                                        {p.ready && <Check size={11} color="#4ade80" />}
                                    </span>
                                ))}
                            </div>
                            <span style={{ fontSize: '.7rem', color: '#64748b' }}>Cliquez dans le jeu pour le clavier · Échap pour quitter une course</span>
                        </div>
                        <div style={{ height: '74vh', minHeight: 420, background: '#000' }}>
                            <iframe
                                ref={iframeRef}
                                src={gameSrc}
                                title="Mario Kart 64 multijoueur"
                                allow="autoplay; fullscreen; gamepad"
                                onLoad={() => { try { iframeRef.current?.contentWindow?.focus(); } catch { /* ignore */ } }}
                                style={{ width: '100%', height: '100%', border: 'none', display: 'block', background: '#000' }}
                            />
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

const iconBtn: CSSProperties = { display: 'grid', placeItems: 'center', width: 30, height: 30, borderRadius: 8, border: '1px solid #fecaca', background: '#fff', color: '#991b1b', cursor: 'pointer' };
const label: CSSProperties = { fontSize: '.78rem', fontWeight: 800, color: '#334155', marginBottom: 6 };
const select: CSSProperties = { width: '100%', padding: '.5rem .6rem', borderRadius: 8, border: '1.5px solid #cbd5e1', background: '#fff', fontSize: '.85rem', color: '#0f172a' };
const primaryBtn: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '.6rem 1.1rem', borderRadius: 9, background: '#dc2626', color: '#fff', border: 'none', fontWeight: 800, cursor: 'pointer', fontSize: '.88rem' };
const secondaryBtn: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '.6rem 1rem', borderRadius: 9, background: '#fff', color: '#334155', border: '1.5px solid #cbd5e1', fontWeight: 700, cursor: 'pointer', fontSize: '.85rem' };
const pill = (active: boolean, color: string): CSSProperties => ({
    minWidth: 40, padding: '.45rem .6rem', borderRadius: 9, cursor: 'pointer', fontWeight: 800,
    border: active ? `2px solid ${color}` : '1.5px solid #e2e8f0',
    background: active ? `${color}18` : '#fff', color: active ? '#0f172a' : '#475569',
});
