import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { Trophy } from 'lucide-react';

interface Row { username: string; name: string; wins: number; tetris: number; pacman: number; pacman_classic?: number }

/** Classement global des victoires aux jeux de pause (Tetris, Glouton et Pac-Man). */
export default function GameLeaderboard({ socket, refreshKey }: { socket: Socket | null; refreshKey?: string }) {
    const [rows, setRows] = useState<Row[]>([]);
    useEffect(() => {
        socket?.emit('games_leaderboard', {}, (r: Row[]) => setRows(Array.isArray(r) ? r : []));
    }, [socket, refreshKey]);

    return (
        <div style={{ width: 'min(100%, 420px)', justifySelf: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fbbf24', fontSize: '.75rem', fontWeight: 800, textTransform: 'uppercase', marginBottom: 6 }}>
                <Trophy size={14} /> Classement global des victoires
            </div>
            {rows.length === 0 && <div style={{ color: '#64748b', fontSize: '.8rem' }}>Aucune victoire pour l'instant (à partir de 2 joueurs).</div>}
            {rows.map((r, i) => (
                <div key={r.username} style={{ display: 'flex', gap: 8, padding: '.35rem .55rem', borderRadius: 8, marginBottom: 4, background: '#1e293b', fontSize: '.8rem', color: '#f8fafc' }}>
                    <span style={{ width: 20, color: '#94a3b8', fontWeight: 800 }}>{i + 1}</span>
                    <span style={{ flex: 1, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name || r.username}</span>
                    <span style={{ color: '#94a3b8', fontSize: '.7rem' }}>Tetris {r.tetris} · Glouton {r.pacman} · Pac-Man {r.pacman_classic || 0}</span>
                    <span style={{ color: '#fbbf24', fontWeight: 900 }}>{r.wins}</span>
                </div>
            ))}
        </div>
    );
}
