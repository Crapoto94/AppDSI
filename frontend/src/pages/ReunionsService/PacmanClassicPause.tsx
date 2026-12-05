import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, TouchEvent as ReactTouchEvent } from 'react';
import type { Socket } from 'socket.io-client';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Gamepad2, Hourglass, Play, Trophy, Volume2, VolumeX, X } from 'lucide-react';
import GameLeaderboard from './GameLeaderboard';
import { usePacmanMusic, unlockPacmanAudio } from './pacmanMusic';

/**
 * Pac-Man (arcade classique) : jeu de poursuite multijoueur des pauses de réunion.
 * Les 3 premiers joueurs sont les mangeurs (Pac-Man, Mme, Bébé) ; les suivants
 * sont les fantômes (Blinky, Pinky, Inky, Clyde… jusqu'à 8). Le serveur avance
 * case par case ; l'écran interpole pour un déplacement fluide.
 */

type Dir = 'up' | 'down' | 'left' | 'right';
type Role = 'pac' | 'ghost';

type PacType = 'pac' | 'mrs' | 'baby';
interface Entity {
    id: string; name: string; role: Role; pacType: PacType | null; r: number; c: number; pr: number; pc: number; p: number; v: number; nd: Dir | null; dir: Dir | null;
    color: string | null; ghostType: string | null; bot: boolean; inv: boolean; home: boolean; dying: boolean; dyingMs: number; lives: number; score: number; eliminated: boolean;
}
interface GameEvent { type: string; r: number; c: number; age: number; name: string | null; points: number | null; label: string | null; level: number | null }
interface Fruit { kind: string; label: string; points: number; r: number; c: number }
interface RankingRow { id: string; name: string; role: Role; pacType: PacType | null; score: number; lives: number; eliminated: boolean }
interface State {
    w: number; h: number; grid: string[]; tickMs: number; level: number; entities: Entity[]; events: GameEvent[];
    fruit: Fruit | null; frightened: boolean; frightenedMs: number; maxLives: number; scorePac: number; dotsLeft: number; timeLeft: number;
    status: string; ranking: RankingRow[] | null; me: { id: string; role: Role; pacType: PacType | null; color: string | null; lives: number; eliminated: boolean } | null;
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

// Le rendu reprend les proportions et la palette de l'arcade d'origine
// (dépôt masonicGIT/pacman, rendu procédural) : cases de 8 unités, murs en
// traits fins bleus, gommes crème, sprites vectoriels pour Pac-Man et les fantômes.
const UNIT = 8;
const SCALE = CELL / UNIT;
const BG = '#000000';
const WALL_COLOR = '#2121ff';
const PELLET_COLOR = '#ffb8ae';
const DOOR_COLOR = '#ffb8de';
const PAC_COLOR = '#ffff00';
const ARCADE_GHOST: Record<string, string> = {
    blinky: '#ff0000', pinky: '#ffb8ff', inky: '#00ffff', clyde: '#ffb851',
};

// Directions du dépôt : UP=0, LEFT=1, DOWN=2, RIGHT=3 (sens anti-horaire).
const DIR_ENUM: Record<Dir, number> = { up: 0, left: 1, down: 2, right: 3 };

const EATER_LABEL: Record<PacType, string> = { pac: 'Pac-Man', mrs: 'Mme Pac-Man', baby: 'Bébé Pac-Man' };
const EATER_COLOR: Record<PacType, string> = { pac: '#ffff00', mrs: '#ff9ec7', baby: '#7cf07c' };

interface EntityLike { role: Role; pacType: PacType | null; name?: string; color: string | null }

function roleLabel(e: EntityLike) {
    if (e.role === 'pac') return EATER_LABEL[e.pacType || 'pac'];
    return e.name || 'Fantôme';
}
function roleColor(e: EntityLike) {
    return e.role === 'pac' ? EATER_COLOR[e.pacType || 'pac'] : e.color || '#a78bfa';
}

// ---------------------------------------------------------------------------
// Murs : on reporte l'algorithme du dépôt (Map.parseWalls) qui parcourt les
// bords des tuiles-murs et construit des tracés arrondis, dessinés en traits
// fins bleus sur fond noir. Coordonnées calculées en unités « 8 px / case ».
// ---------------------------------------------------------------------------
interface WallPoint { x: number; y: number; cx?: number; cy?: number }

let wallCache: { key: string; paths: WallPoint[][] } | null = null;

function computeWallPaths(tiles: string[]): WallPoint[][] {
    const numRows = tiles.length, numCols = tiles[0].length;
    const T = UNIT;
    const U = 0, D = 2, R = 3;
    const rotL = (d: number) => (d + 1) % 4, rotR = (d: number) => (d + 3) % 4, rotF = (d: number) => (d + 2) % 4;
    const setDir = (d: number) => d === U ? { x: 0, y: -1 } : d === R ? { x: 1, y: 0 } : d === D ? { x: 0, y: 1 } : { x: -1, y: 0 };
    const tunnels: Record<number, { left: number; right: number }> = {};
    const isTunnel = (x: number, y: number) => { const t = tunnels[y]; return !!t && (x < t.left || x > t.right); };
    const getTile = (x: number, y: number): string | undefined => {
        if (x >= 0 && x < numCols && y >= 0 && y < numRows) return tiles[y][x];
        if ((x < 0 || x >= numCols) && (isTunnel(x, y - 1) || isTunnel(x, y + 1))) return '#';
        if (isTunnel(x, y)) return ' ';
        return undefined;
    };
    const isFloor = (x: number, y: number) => { const ch = getTile(x, y); return ch === ' ' || ch === '.' || ch === 'o'; };

    // Tunnels (ligne où les deux bords sont franchissables) : murs prolongés hors carte.
    for (let y = 0; y < numRows; y++) {
        if (isFloor(0, y) && isFloor(numCols - 1, y)) {
            const entrance = (x: number, yy: number, dx: number) => {
                while (!isFloor(x, yy - 1) && !isFloor(x, yy + 1) && isFloor(x, yy)) x += dx;
                return x;
            };
            tunnels[y] = { left: entrance(0, y, 1), right: entrance(numCols - 1, y, -1) };
        }
    }

    const toIndex = (x: number, y: number): number | undefined =>
        (x >= -2 && x < numCols + 2 && y >= 0 && y < numRows) ? (x + 2) + y * (numCols + 4) : undefined;
    const edges: Record<number, boolean> = {};
    for (let y = 0; y < numRows; y++) {
        for (let x = -2; x < numCols + 2; x++) {
            const i = toIndex(x, y);
            if (i === undefined) continue;
            if (getTile(x, y) === '#' && (
                getTile(x - 1, y) !== '#' || getTile(x + 1, y) !== '#' ||
                getTile(x, y - 1) !== '#' || getTile(x, y + 1) !== '#' ||
                getTile(x - 1, y - 1) !== '#' || getTile(x - 1, y + 1) !== '#' ||
                getTile(x + 1, y - 1) !== '#' || getTile(x + 1, y + 1) !== '#'
            )) edges[i] = true;
        }
    }
    const hasEdge = (x: number, y: number) => { const i = toIndex(x, y); return i !== undefined && !!edges[i]; };

    const visited: Record<number, boolean> = {};
    const paths: WallPoint[][] = [];
    const makePath = (tx0: number, ty0: number) => {
        let tx = tx0, ty = ty0;
        let dirEnum: number;
        if (hasEdge(tx + 1, ty)) dirEnum = R;
        else if (hasEdge(tx, ty + 1)) dirEnum = D;
        else return; // tuile isolée 1×1 : ignorée
        let dir = setDir(dirEnum);
        tx += dir.x; ty += dir.y;
        const init = { tx, ty, dirEnum };
        const path: WallPoint[] = [];
        let turn = false, turnAround = false;
        // `pad` persiste d'un appel à l'autre, comme dans le dépôt d'origine.
        let pad = 0;
        const startPoint = (x: number, y: number, de: number): WallPoint => {
            const dv = setDir(de);
            if (!hasEdge(x + dv.y, y - dv.x)) pad = isFloor(x + dv.y, y - dv.x) ? 5 : 0;
            const px = -T / 2 + pad, py = T / 2;
            const a = -de * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
            return { x: (px * c - py * s) + (x + 0.5) * T, y: (px * s + py * c) + (y + 0.5) * T };
        };
        for (let guard = 0; guard < 20000; guard++) {
            const i = toIndex(tx, ty);
            if (i !== undefined) visited[i] = true;
            const point = startPoint(tx, ty, dirEnum);
            if (turn) {
                const last = path[path.length - 1];
                if (dir.x === 0) { point.cx = point.x; point.cy = last.y; }
                else { point.cx = last.x; point.cy = point.y; }
            }
            turn = false; turnAround = false;
            if (hasEdge(tx + dir.y, ty - dir.x)) { dirEnum = rotL(dirEnum); turn = true; }
            else if (hasEdge(tx + dir.x, ty + dir.y)) { /* tout droit */ }
            else if (hasEdge(tx - dir.y, ty + dir.x)) { dirEnum = rotR(dirEnum); turn = true; }
            else { dirEnum = rotF(dirEnum); turnAround = true; }
            dir = setDir(dirEnum);
            path.push(point);
            if (turnAround) {
                path.push(startPoint(tx - dir.x, ty - dir.y, rotF(dirEnum)));
                path.push(startPoint(tx, ty, dirEnum));
            }
            tx += dir.x; ty += dir.y;
            if (tx === init.tx && ty === init.ty && dirEnum === init.dirEnum) { paths.push(path); return; }
        }
    };

    for (let y = 0; y < numRows; y++) {
        for (let x = -2; x < numCols + 2; x++) {
            const i = toIndex(x, y);
            if (i !== undefined && edges[i] && !visited[i]) { visited[i] = true; makePath(x, y); }
        }
    }
    return paths;
}

function getWallPaths(grid: string[]): WallPoint[][] {
    const key = `${grid.length}x${grid[0].length}`;
    if (wallCache && wallCache.key === key) return wallCache.paths;
    const paths = computeWallPaths(grid);
    wallCache = { key, paths };
    return paths;
}

/** Labyrinthe, porte de la maison, gommes et super-gommes. */
function drawMaze(ctx: CanvasRenderingContext2D, st: State, paths: WallPoint[][]) {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, st.w * CELL, st.h * CELL);
    ctx.save();
    ctx.scale(SCALE, SCALE);

    // Murs : tracés vectoriels arrondis, remplis de noir puis contournés de bleu.
    ctx.fillStyle = BG;
    ctx.strokeStyle = WALL_COLOR;
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const path of paths) {
        if (!path.length) continue;
        ctx.beginPath();
        ctx.moveTo(path[0].x, path[0].y);
        for (let j = 1; j < path.length; j++) {
            const p = path[j];
            if (p.cx !== undefined) ctx.quadraticCurveTo(p.cx, p.cy!, p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        }
        const last = path[path.length - 1];
        ctx.quadraticCurveTo(last.x, path[0].y, path[0].x, path[0].y);
        ctx.fill();
        ctx.stroke();
    }

    // Porte de la maison des fantômes (barre rose sur deux cases), au-dessus des murs.
    ctx.fillStyle = DOOR_COLOR;
    for (let r = 0; r < st.h; r++) {
        for (let c = 0; c < st.w - 1; c++) {
            if (st.grid[r][c] === '=' && st.grid[r][c + 1] === '=') ctx.fillRect(c * UNIT, r * UNIT + UNIT - 2, UNIT * 2, 2);
        }
    }

    // Gommes : petits carrés crème ; super-gommes : gros points crème.
    ctx.fillStyle = PELLET_COLOR;
    for (let r = 0; r < st.h; r++) {
        for (let c = 0; c < st.w; c++) {
            const ch = st.grid[r][c];
            if (ch === '.') ctx.fillRect(c * UNIT + 3, r * UNIT + 3, 2, 2);
            else if (ch === 'o') { ctx.beginPath(); ctx.arc(c * UNIT + 4, r * UNIT + 4, 4, 0, Math.PI * 2); ctx.fill(); }
        }
    }
    ctx.restore();
}

/** Pac-Man vectoriel du dépôt (bouche ouverte d'un angle donné, orientée vers la marche). */
function drawPac(ctx: CanvasRenderingContext2D, e: Entity, x: number, y: number, now: number) {
    const dir = e.dir || 'left';
    const type: PacType = e.pacType || 'pac';
    // Mort : la bouche s'ouvre jusqu'à disparaître, en clignotant.
    let angle: number;
    let alpha = 1;
    if (e.dying) {
        const progress = 1 - Math.min(1, Math.max(0, e.dyingMs / 1400));
        angle = Math.min(Math.PI, progress * Math.PI);
        alpha = Math.floor(now / 120) % 2 ? 0.9 : 0.25;
    } else {
        angle = [0, Math.PI / 6, Math.PI / 3, Math.PI / 6][Math.floor(now / 100) % 4];
    }
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, y);
    ctx.scale(SCALE, SCALE);
    if (type === 'baby') ctx.scale(0.72, 0.72);
    ctx.rotate(dir === 'up' ? 3 * Math.PI / 2 : dir === 'left' ? Math.PI : dir === 'down' ? Math.PI / 2 : 0);
    const body = type === 'mrs' ? EATER_COLOR.mrs : type === 'baby' ? EATER_COLOR.baby : PAC_COLOR;
    ctx.beginPath();
    ctx.moveTo(-3, 0);
    ctx.arc(0, 0, 6.5, angle, 2 * Math.PI - angle);
    ctx.closePath();
    ctx.fillStyle = body;
    ctx.fill();
    // Mme Pac-Man : un petit nœud rose sur la tête.
    if (type === 'mrs') {
        ctx.fillStyle = '#e11d48';
        ctx.beginPath(); ctx.ellipse(-1.5, -6.2, 2.1, 1.4, -0.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(1.5, -6.2, 2.1, 1.4, 0.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(0, -6.2, 1.15, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
}

// --- Fantôme vectoriel du dépôt -------------------------------------------------
function ghostHead(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.translate(0.5, 0);
    ctx.moveTo(0, 6);
    ctx.quadraticCurveTo(1.5, 0, 6.5, 0);
    ctx.quadraticCurveTo(11.5, 0, 13, 6);
    ctx.restore();
}
const GHOST_FEET = [
    [13, 13, 11, 11, 9, 13, 8, 13, 8, 11, 5, 11, 5, 13, 4, 13, 2, 11, 0, 13],
    [13, 12, 12, 13, 11, 13, 9, 11, 7, 13, 6, 13, 4, 11, 2, 13, 1, 13, 0, 12],
];
function ghostFeet(ctx: CanvasRenderingContext2D, frame: number) {
    const coords = GHOST_FEET[frame] || GHOST_FEET[0];
    ctx.save();
    ctx.translate(0.5, 0.5);
    for (let i = 0; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
    ctx.restore();
}
function ghostEyes(ctx: CanvasRenderingContext2D, dirEnum: number) {
    const coords = [0, 1, 1, 0, 2, 0, 3, 1, 3, 3, 2, 4, 1, 4, 0, 3];
    ctx.save();
    ctx.translate(2, 3);
    const eyeball = () => {
        ctx.translate(0.5, 0.5);
        ctx.beginPath();
        ctx.moveTo(coords[0], coords[1]);
        for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
        ctx.closePath();
        ctx.fill();
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.translate(-0.5, -0.5);
    };
    if (dirEnum === DIR_ENUM.left) ctx.translate(-1, 0);
    else if (dirEnum === DIR_ENUM.right) ctx.translate(1, 0);
    else if (dirEnum === DIR_ENUM.up) ctx.translate(0, -1);
    else if (dirEnum === DIR_ENUM.down) ctx.translate(0, 1);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.lineJoin = 'round';
    eyeball();
    ctx.translate(6, 0);
    eyeball();
    if (dirEnum === DIR_ENUM.left) ctx.translate(0, 2);
    else if (dirEnum === DIR_ENUM.right) ctx.translate(2, 2);
    else if (dirEnum === DIR_ENUM.up) ctx.translate(1, 0);
    else if (dirEnum === DIR_ENUM.down) ctx.translate(1, 3);
    ctx.fillStyle = '#00f';
    ctx.fillRect(0, 0, 2, 2);
    ctx.translate(-6, 0);
    ctx.fillRect(0, 0, 2, 2);
    ctx.restore();
}
function ghostScaredFace(ctx: CanvasRenderingContext2D, flash: boolean) {
    ctx.strokeStyle = ctx.fillStyle = flash ? '#f00' : '#ff0';
    ctx.fillRect(4, 5, 2, 2);
    ctx.fillRect(8, 5, 2, 2);
    const coords = [1, 10, 2, 9, 3, 9, 4, 10, 5, 10, 6, 9, 7, 9, 8, 10, 9, 10, 10, 9, 11, 9, 12, 10];
    ctx.translate(0.5, 0.5);
    ctx.beginPath();
    ctx.moveTo(coords[0], coords[1]);
    for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.translate(-0.5, -0.5);
}
function drawGhost(ctx: CanvasRenderingContext2D, e: Entity, x: number, y: number, st: State, now: number) {
    const scared = st.frightened && !e.home;
    const blink = scared && st.frightenedMs < 2000 && Math.floor(now / 200) % 2 === 0;
    const color = scared ? (blink ? '#fff' : '#2121ff') : (ARCADE_GHOST[e.ghostType || ''] || e.color || '#ff0000');
    const frame = Math.floor(now / 130) % 2;
    const dirEnum = DIR_ENUM[e.dir || 'down'];
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(SCALE, SCALE);
    ctx.translate(-7, -7);
    ctx.beginPath();
    ghostHead(ctx);
    ghostFeet(ctx, frame);
    ctx.closePath();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.lineWidth = 0.5; ctx.strokeStyle = color; ctx.stroke();
    ctx.lineWidth = 1; ctx.fillStyle = color; ctx.fill();
    if (scared) ghostScaredFace(ctx, blink);
    else ghostEyes(ctx, dirEnum);
    ctx.restore();
}

// --- Fruits vectoriels du dépôt -------------------------------------------------
function drawCherry(ctx: CanvasRenderingContext2D, x: number, y: number) {
    const cherry = (cx: number, cy: number) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.beginPath(); ctx.arc(2.5, 2.5, 3, 0, Math.PI * 2);
        ctx.lineWidth = 1; ctx.strokeStyle = '#000'; ctx.stroke();
        ctx.fillStyle = '#f00'; ctx.fill();
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(1, 3); ctx.lineTo(2, 4); ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.restore();
    };
    ctx.save();
    ctx.translate(x, y);
    cherry(-6, -1);
    cherry(-1, 1);
    ctx.beginPath();
    ctx.moveTo(-3, 0);
    ctx.bezierCurveTo(-1, -2, 2, -4, 5, -5);
    ctx.lineTo(5, -4);
    ctx.bezierCurveTo(3, -4, 1, 0, 1, 2);
    ctx.strokeStyle = '#ff9900'; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
    ctx.restore();
}
function drawStrawberry(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(-1, -4);
    ctx.bezierCurveTo(-3, -4, -5, -3, -5, -1);
    ctx.bezierCurveTo(-5, 3, -2, 5, 0, 6);
    ctx.bezierCurveTo(3, 5, 5, 2, 5, 0);
    ctx.bezierCurveTo(5, -3, 3, -4, 0, -4);
    ctx.fillStyle = '#f00'; ctx.fill(); ctx.strokeStyle = '#f00'; ctx.stroke();
    const spots = [[-4, -1], [-3, 2], [-2, 0], [-1, 4], [0, 2], [0, 0], [2, 4], [2, -1], [3, 1], [4, -2]];
    ctx.fillStyle = '#fff';
    for (const s of spots) { ctx.beginPath(); ctx.arc(s[0], s[1], 0.75, 0, Math.PI * 2); ctx.fill(); }
    ctx.beginPath();
    ctx.moveTo(0, -4); ctx.lineTo(-3, -4); ctx.lineTo(0, -4); ctx.lineTo(-2, -3); ctx.lineTo(-1, -3); ctx.lineTo(0, -4);
    ctx.lineTo(0, -2); ctx.lineTo(0, -4); ctx.lineTo(1, -3); ctx.lineTo(2, -3); ctx.lineTo(0, -4); ctx.lineTo(3, -4);
    ctx.closePath();
    ctx.strokeStyle = '#0f0'; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(0, -5); ctx.lineCap = 'round'; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.restore();
}
function drawOrange(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(-2, -2);
    ctx.bezierCurveTo(-3, -2, -5, -1, -5, 1);
    ctx.bezierCurveTo(-5, 4, -3, 6, 0, 6);
    ctx.bezierCurveTo(3, 6, 5, 4, 5, 1);
    ctx.bezierCurveTo(5, -1, 3, -2, 2, -2);
    ctx.closePath();
    ctx.fillStyle = '#ffcc33'; ctx.fill(); ctx.strokeStyle = '#ffcc33'; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-1, -1);
    ctx.quadraticCurveTo(-1, -2, -2, -2);
    ctx.quadraticCurveTo(-1, -2, -1, -4);
    ctx.quadraticCurveTo(-1, -2, 0, -2);
    ctx.quadraticCurveTo(-1, -2, -1, -1);
    ctx.strokeStyle = '#ff9900'; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-0.5, -4);
    ctx.quadraticCurveTo(0, -5, 1, -5);
    ctx.bezierCurveTo(2, -5, 3, -4, 4, -4);
    ctx.bezierCurveTo(3, -4, 3, -3, 2, -3);
    ctx.bezierCurveTo(1, -3, 1, -4, -0.5, -4);
    ctx.strokeStyle = '#0f0'; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.fillStyle = '#0f0'; ctx.fill();
    ctx.restore();
}
function drawApple(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(-2, -3);
    ctx.bezierCurveTo(-2, -4, -3, -4, -4, -4);
    ctx.bezierCurveTo(-5, -4, -6, -3, -6, 0);
    ctx.bezierCurveTo(-6, 3, -4, 6, -2.5, 6);
    ctx.quadraticCurveTo(-1, 6, -1, 5);
    ctx.bezierCurveTo(-1, 6, 0, 6, 1, 6);
    ctx.bezierCurveTo(3, 6, 5, 3, 5, 0);
    ctx.bezierCurveTo(5, -3, 3, -4, 2, -4);
    ctx.quadraticCurveTo(0, -4, 0, -3);
    ctx.closePath();
    ctx.fillStyle = '#f00'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(-1, -3); ctx.quadraticCurveTo(-1, -5, 0, -5);
    ctx.lineCap = 'round'; ctx.strokeStyle = '#ff9900'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(2, 3); ctx.quadraticCurveTo(3, 3, 3, 1);
    ctx.lineCap = 'round'; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.restore();
}
function drawMelon(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath(); ctx.arc(0, 2, 5.5, 0, Math.PI * 2); ctx.fillStyle = '#7bf331'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(0, -5); ctx.moveTo(2, -5);
    ctx.quadraticCurveTo(-3, -5, -3, -6);
    ctx.strokeStyle = '#69b4af'; ctx.lineCap = 'round'; ctx.stroke();
    ctx.fillStyle = '#69b4af';
    const dark = [0, -2, -1, -1, -2, 0, -3, 1, -4, 2, -3, 3, -2, 4, -1, 5, -2, 6, -3, -1, 1, 7, 2, 6, 3, 5, 2, 4, 1, 3, 0, 2, 1, 1, 2, 0, 3, -1, 3, 1, 4, 2];
    for (let i = 0; i < dark.length; i += 2) { ctx.beginPath(); ctx.arc(dark[i], dark[i + 1], 0.65, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#fff';
    const white = [[0, -3], [-2, -1], [-4, 1], [-3, 3], [1, 0], [-1, 2], [-1, 4], [3, 2], [1, 4]];
    for (const s of white) { ctx.beginPath(); ctx.arc(s[0], s[1], 0.65, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
}
function drawGalaxian(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(-4, -2); ctx.lineTo(4, -2); ctx.lineTo(4, -1); ctx.lineTo(2, 1); ctx.lineTo(1, 0); ctx.lineTo(0, 0);
    ctx.lineTo(0, 5); ctx.lineTo(0, 0); ctx.lineTo(-1, 0); ctx.lineTo(-2, 1); ctx.lineTo(-4, -1); ctx.closePath();
    ctx.lineJoin = 'round'; ctx.strokeStyle = ctx.fillStyle = '#fffa36'; ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -5); ctx.lineTo(-3, -2); ctx.lineTo(-2, -2); ctx.lineTo(-1, -3); ctx.lineTo(0, -3);
    ctx.lineTo(0, -1); ctx.lineTo(0, -3); ctx.lineTo(1, -3); ctx.lineTo(2, -2); ctx.lineTo(3, -2); ctx.closePath();
    ctx.lineJoin = 'round'; ctx.strokeStyle = ctx.fillStyle = '#f00'; ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-5, -4); ctx.lineTo(-5, -1); ctx.lineTo(-2, 2);
    ctx.moveTo(5, -4); ctx.lineTo(5, -1); ctx.lineTo(2, 2);
    ctx.strokeStyle = '#00f'; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.restore();
}
function drawBell(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(-1, -5);
    ctx.bezierCurveTo(-4, -5, -6, 1, -6, 6);
    ctx.lineTo(5, 6);
    ctx.bezierCurveTo(5, 1, 3, -5, 0, -5);
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle = '#fffa37'; ctx.stroke(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-4, 4); ctx.lineTo(-4, 3);
    ctx.moveTo(-3, 1); ctx.quadraticCurveTo(-3, -2, -2, -2);
    ctx.moveTo(-1, -4); ctx.lineTo(0, -4);
    ctx.lineCap = 'round'; ctx.strokeStyle = '#000'; ctx.stroke();
    ctx.beginPath(); ctx.rect(-5.5, 6, 10, 2); ctx.fillStyle = '#68b9fc'; ctx.fill();
    ctx.beginPath(); ctx.rect(-0.5, 6, 2, 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.restore();
}
function drawKey(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(-1, -2); ctx.lineTo(-1, 5);
    ctx.moveTo(0, 6); ctx.quadraticCurveTo(1, 6, 1, 3);
    ctx.moveTo(1, 4); ctx.lineTo(2, 4);
    ctx.moveTo(1, 1); ctx.lineTo(1, -2);
    ctx.moveTo(1, 0); ctx.lineTo(2, 0);
    ctx.lineCap = 'round'; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -6); ctx.quadraticCurveTo(-3, -6, -3, -4); ctx.lineTo(-3, -2); ctx.lineTo(3, -2); ctx.lineTo(3, -4);
    ctx.quadraticCurveTo(3, -6, 0, -6);
    ctx.strokeStyle = ctx.fillStyle = '#68b9fc'; ctx.fill(); ctx.lineJoin = 'round'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(1, -5); ctx.lineTo(-1, -5);
    ctx.lineCap = 'round'; ctx.strokeStyle = '#000'; ctx.stroke();
    ctx.restore();
}
const FRUIT_DRAW: Record<string, (ctx: CanvasRenderingContext2D, x: number, y: number) => void> = {
    cherry: drawCherry, strawberry: drawStrawberry, orange: drawOrange, apple: drawApple,
    melon: drawMelon, galaxian: drawGalaxian, bell: drawBell, key: drawKey,
};
function drawFruit(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number) {
    const fn = FRUIT_DRAW[kind];
    if (!fn) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(SCALE, SCALE);
    fn(ctx, 0, 0);
    ctx.restore();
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
    drawMaze(ctx, st, getWallPaths(st.grid));
    if (st.fruit) {
        drawFruit(ctx, st.fruit.kind, st.fruit.c * CELL + CELL / 2, st.fruit.r * CELL + CELL / 2 + Math.sin(now / 200) * 1.5);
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
    const [soundOn, setSoundOn] = useState(true);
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
    usePacmanMusic(!!playing && soundOn);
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
    const start = () => {
        unlockPacmanAudio();
        socket?.emit('pacman_classic_start', { meetingId, itemId, name: playerName });
    };
    const soundBtn = (
        <button onClick={() => setSoundOn(v => !v)} title={soundOn ? 'Couper la musique' : 'Activer la musique'}
            style={{ background: 'none', border: '1px solid #334155', borderRadius: 8, color: '#e2e8f0', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', padding: 5 }}>
            {soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </button>
    );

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

    const resultLabel = state?.status === 'pacwin' ? 'Les mangeurs ont éliminé tous les fantômes !'
        : state?.status === 'ghostwin' ? 'Les fantômes ont attrapé tous les mangeurs !'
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
                                <span>Score mangeurs <b style={{ color: '#fbbf24' }}>{state.scorePac}</b></span>
                                <span>Gommes restantes <b>{state.dotsLeft}</b></span>
                                <span>⏱ <b>{state.timeLeft}s</b></span>
                                {state.fruit && <span style={{ color: '#fbbf24' }}>{FRUIT_ICON[state.fruit.kind]} {state.fruit.label} : {state.fruit.points} pts</span>}
                                {soundBtn}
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
                                    <div style={{ color: '#94a3b8', fontSize: '.78rem', textAlign: 'center', maxWidth: 560, lineHeight: 1.5 }}>
                                        Les 3 premiers joueurs sont les mangeurs : <b style={{ color: EATER_COLOR.pac }}>Pac-Man</b>,
                                        <b style={{ color: EATER_COLOR.mrs }}> Mme Pac-Man</b> et <b style={{ color: EATER_COLOR.baby }}>Bébé Pac-Man</b>
                                        (les places libres sont tenues par l'ordinateur). Les suivants incarnent les fantômes
                                        Blinky (rouge), Pinky (rose), Inky (cyan), Clyde (orange)… jusqu'à 8. Des fantômes automatiques complètent à 4.
                                        Mangez toutes les gommes pour passer au niveau suivant ; une super-gomme permet de manger les fantômes.
                                        Les fruits classiques (cerise, fraise…) apparaissent sous la maison. 2 vies par mangeur, 3 par fantôme.
                                        Quand un mangeur est attrapé, il clignote avant de repartir.
                                    </div>
                                </>
                            )}
                            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                                <button onClick={start} style={startBtn}><Play size={15} /> {snap.status === 'done' ? 'Nouvelle partie' : 'Lancer la partie'}</button>
                                {soundBtn}
                            </div>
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
