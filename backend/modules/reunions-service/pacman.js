// =====================================================================
//  PAC-MAN multijoueur des pauses de réunion, porté de
//  C:\dev\AnnivVincent (server/game/pacman.js).
//  - 2 joueurs = Mr & Mme Pac-Man (tirés au sort), les autres = fantômes.
//  - Des fantômes automatiques complètent à 3 quand les joueurs manquent.
//  - Les fantômes vont un peu MOINS VITE que Pac-Man.
//  - 3 vies par joueur ; les fantômes ne font pas demi-tour.
// =====================================================================

const GHOST_SPEED = 0.85;       // part des ticks où un fantôme avance (Pac-Man : 1)
const FRIGHT_SPEED = 0.5;
const MIN_GHOSTS = 3;
const HOUSE = [{ r: 14, c: 13 }, { r: 14, c: 14 }, { r: 14, c: 12 }, { r: 14, c: 15 }, { r: 13, c: 13 }, { r: 13, c: 14 }, { r: 15, c: 13 }, { r: 15, c: 14 }];

const DIRS = {
  up:    { dr: -1, dc: 0 },
  down:  { dr: 1, dc: 0 },
  left:  { dr: 0, dc: -1 },
  right: { dr: 0, dc: 1 },
};
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };

const GHOST_COLORS = ['#ff2e88', '#2effd5', '#ff9a3c', '#7a5cff', '#38ff9c', '#ff5bd0'];

// Labyrinthe classique Pac-Man : '#' mur, '.' gomme, 'o' super-gomme,
// '=' porte de la maison des fantômes (franchissable), ' ' couloir vide.
const CLASSIC_MAZE = [
  '############################',
  '#............##............#',
  '#.####.#####.##.#####.####.#',
  '#o####.#####.##.#####.####o#',
  '#.####.#####.##.#####.####.#',
  '#..........................#',
  '#.####.##.########.##.####.#',
  '#.####.##.########.##.####.#',
  '#......##....##....##......#',
  '######.##### ## #####.######',
  '######.##### ## #####.######',
  '######.##          ##.######',
  '######.## ###==### ##.######',
  '######.## #      # ##.######',
  '          #      #          ',
  '######.## #      # ##.######',
  '######.## ######## ##.######',
  '######.##          ##.######',
  '######.##### ## #####.######',
  '######.##### ## #####.######',
  '#............##............#',
  '#.####.#####.##.#####.####.#',
  '#.####.#####.##.#####.####.#',
  '#o..##................##..o#',
  '###.##.##.########.##.##.###',
  '###.##.##.########.##.##.###',
  '#......##....##....##......#',
  '#.##########.##.##########.#',
  '#.##########.##.##########.#',
  '#..........................#',
  '############################',
];

class PacmanGame {
  constructor(players, opts = {}) {
    this.buildMaze();
    this.duration = (opts.seconds || 150) * 1000;
    this.tickMs = 200;
    this.tunnelRows = new Set([14]); // rangée du tunnel gauche↔droite

    // --- Rôles : 2 Pac-Man (Mr/Mme), le reste en fantômes ---
    const shuffled = [...players].sort(() => Math.random() - 0.5);
    this.entities = [];
    this.ghostCount = 0;
    shuffled.forEach((p, i) => this.entities.push(this.makeEntity(p, i === 0 ? 'mr' : i === 1 ? 'mrs' : 'ghost')));
    while (this.ghostCount < MIN_GHOSTS) {
      const n = this.ghostCount + 1;
      this.entities.push(this.makeEntity({ id: `bot-${n}`, name: `Fantôme ${n}` }, 'ghost', true));
    }

    this.maxLives = 3;
    this.scorePac = 0;          // score cumulé de l'équipe Pac (gommes) pour le HUD
    this.frightenedUntil = 0;
    this.startTime = Date.now();
    this.status = 'playing';    // playing | pacwin | ghostwin | timeup
    this.tickCount = 0;
    this.events = [];           // effets transitoires (capture / fantôme mangé / élimination)
  }

  makeEntity(p, role, bot = false) {
    let start;
    if (role === 'mr') start = { r: 23, c: 13 };
    else if (role === 'mrs') start = { r: 23, c: 14 };
    else start = HOUSE[this.ghostCount % HOUSE.length];
    const color = role === 'ghost' ? GHOST_COLORS[this.ghostCount++ % GHOST_COLORS.length] : null;
    return {
      id: p.id, name: p.name, username: p.username || null, role, bot, color,
      r: start.r, c: start.c, start: { ...start }, prev: { ...start },
      dir: null, nextDir: null, invUntil: 0, move: 0,
      lives: 3, score: 0, eliminated: false,
    };
  }

  /** Arrivée en cours de partie : en fantôme, à la place d'un fantôme automatique s'il y en a. */
  addPlayer(p) {
    if (this.status !== 'playing' || this.ent(p.id)) return;
    const bot = this.entities.findIndex((e) => e.bot);
    if (bot >= 0) this.entities.splice(bot, 1);
    this.entities.push(this.makeEntity(p, 'ghost'));
  }

  removePlayer(id) {
    const e = this.ent(id);
    if (!e) return;
    e.eliminated = true;
    if (!this.entities.some((x) => x.role !== 'ghost' && !x.eliminated)) this.end('ghostwin');
  }

  /** Direction d'un fantôme automatique : plus court chemin vers Pac-Man (fuite s'il est effrayé). */
  botDir(ghost, frightened) {
    const open = Object.keys(DIRS).filter((d) => this.canMove(ghost, d));
    const forward = open.filter((d) => d !== OPPOSITE[ghost.dir]);
    const choices = forward.length ? forward : open;
    const pacs = this.entities.filter((e) => e.role !== 'ghost' && !e.eliminated);
    if (!pacs.length || Math.random() < 0.25) return choices[Math.floor(Math.random() * choices.length)];
    if (frightened) {
      const far = (d) => Math.min(...pacs.map((p) => Math.abs(ghost.r + DIRS[d].dr - p.r) + Math.abs(ghost.c + DIRS[d].dc - p.c)));
      return [...choices].sort((x, y) => far(y) - far(x))[0];
    }
    const seen = new Set([`${ghost.r},${ghost.c}`]);
    const queue = [];
    const push = (r, c, first) => { const k = `${r},${c}`; if (!seen.has(k)) { seen.add(k); queue.push({ r, c, first }); } };
    for (const d of choices) push(ghost.r + DIRS[d].dr, this.wrapC(ghost.c + DIRS[d].dc), d);
    for (let i = 0; i < queue.length; i++) {
      const n = queue[i];
      if (pacs.some((p) => p.r === n.r && p.c === n.c)) return n.first;
      for (const d of Object.values(DIRS)) {
        if (!this.isWall(n.r + d.dr, n.c + d.dc)) push(n.r + d.dr, this.wrapC(n.c + d.dc), n.first);
      }
    }
    return choices[Math.floor(Math.random() * choices.length)];
  }

  // --- Parse le labyrinthe classique en grilles mur / gomme / super-gomme ---
  buildMaze() {
    const M = CLASSIC_MAZE;
    this.H = M.length;
    this.W = M[0].length;
    this.wall = []; this.dot = []; this.power = [];
    for (let r = 0; r < this.H; r++) {
      const wr = [], dr = [], pr = [];
      for (let c = 0; c < this.W; c++) {
        const ch = M[r][c];
        wr.push(ch === '#');
        dr.push(ch === '.');
        pr.push(ch === 'o');
      }
      this.wall.push(wr); this.dot.push(dr); this.power.push(pr);
    }
    this.dotsLeft = this.dot.flat().filter(Boolean).length + this.power.flat().filter(Boolean).length;
  }

  wrapC(c) { return (c + this.W) % this.W; }
  isWall(r, c) {
    if (r < 0 || r >= this.H) return true;
    c = this.wrapC(c);
    return this.wall[r][c];
  }
  ent(id) { return this.entities.find((e) => e.id === id); }

  // Les fantômes ne peuvent PAS faire demi-tour (tout droit, gauche ou droite).
  setDir(id, dir) {
    const e = this.ent(id);
    if (!e || e.eliminated || !DIRS[dir]) return;
    if (e.role === 'ghost' && e.dir && OPPOSITE[dir] === e.dir) return; // demi-tour interdit
    e.nextDir = dir;
  }

  canMove(e, dir) {
    const d = DIRS[dir];
    return !this.isWall(e.r + d.dr, e.c + d.dc);
  }

  respawn(e) {
    e.r = e.start.r; e.c = e.start.c; e.prev = { ...e.start }; e.dir = null; e.nextDir = null;
  }

  tick() {
    if (this.status !== 'playing') return;
    const now = Date.now();
    this.events = this.events.filter((ev) => now - ev.at < 900);
    if (now - this.startTime > this.duration) return this.end('timeup');
    const frightened = now < this.frightenedUntil;

    for (const e of this.entities) {
      if (e.eliminated) continue;
      e.prev = { r: e.r, c: e.c };
      if (e.role === 'ghost') {
        e.move += frightened ? FRIGHT_SPEED : GHOST_SPEED;
        if (e.move < 1) continue;
        e.move -= 1;
        if (e.bot) e.nextDir = this.botDir(e, frightened);
      }
      if (e.nextDir && this.canMove(e, e.nextDir)) e.dir = e.nextDir;
      if (e.dir && this.canMove(e, e.dir)) {
        const d = DIRS[e.dir];
        e.r += d.dr;
        e.c = this.wrapC(e.c + d.dc); // tunnel : on ressort de l'autre côté
      }
      if (e.role !== 'ghost') this.eat(e);
    }

    this.collisions(now, frightened);
    if (this.status !== 'playing') return;
    if (this.dotsLeft <= 0) return this.end('pacwin');
    this.tickCount++;
  }

  eat(e) {
    if (this.dot[e.r][e.c]) { this.dot[e.r][e.c] = false; e.score += 10; this.scorePac += 10; this.dotsLeft--; }
    if (this.power[e.r][e.c]) {
      this.power[e.r][e.c] = false; e.score += 50; this.scorePac += 50; this.dotsLeft--;
      this.frightenedUntil = Date.now() + 7000;
    }
  }

  collisions(now, frightened) {
    const pacs = this.entities.filter((e) => (e.role === 'mr' || e.role === 'mrs') && !e.eliminated);
    const ghosts = this.entities.filter((e) => e.role === 'ghost' && !e.eliminated);
    for (const pac of pacs) {
      for (const g of ghosts) {
        if (g.eliminated || pac.eliminated) continue;
        const crossed = g.r === pac.prev.r && g.c === pac.prev.c && pac.r === g.prev.r && pac.c === g.prev.c;
        if ((g.r === pac.r && g.c === pac.c) || crossed) {
          if (frightened) {
            // Pac mange le fantôme → le FANTÔME perd une vie, renvoyé à la maison
            this.events.push({ type: 'ghost_eaten', r: g.r, c: g.c, at: now });
            pac.score += 200; this.scorePac += 200;
            if (!g.bot) g.lives--;
            this.respawn(g);
            if (g.lives <= 0) { g.eliminated = true; this.events.push({ type: 'eliminated', r: g.r, c: g.c, at: now, name: g.name }); }
          } else if (now > pac.invUntil) {
            // Fantôme attrape un Pac → le PAC perd une vie
            this.events.push({ type: 'pac_caught', r: pac.r, c: pac.c, at: now });
            g.score += 500;
            pac.lives--;
            this.respawn(pac);
            pac.invUntil = now + 1800;
            if (pac.lives <= 0) { pac.eliminated = true; this.events.push({ type: 'eliminated', r: pac.r, c: pac.c, at: now, name: pac.name }); }
          }
        }
      }
    }
    // Fin si plus aucun Pac OU plus aucun fantôme en jeu
    if (!this.entities.some((e) => e.role !== 'ghost' && !e.eliminated)) return this.end('ghostwin');
    if (!this.entities.some((e) => e.role === 'ghost' && !e.eliminated)) return this.end('pacwin');
  }

  end(result) { if (this.status === 'playing') { this.status = result; this.endedAt = Date.now(); } }

  // Classement des joueurs (fantômes automatiques exclus), toujours par points.
  ranking() {
    return this.entities
      .filter((e) => !e.bot)
      .map((e) => ({ id: e.id, name: e.name, username: e.username, role: e.role, score: e.score, lives: e.lives, eliminated: e.eliminated }))
      .sort((a, b) => b.score - a.score);
  }

  publicState(meId = null) {
    const grid = [];
    for (let r = 0; r < this.H; r++) {
      let row = '';
      for (let c = 0; c < this.W; c++) {
        if (this.wall[r][c]) row += '#';
        else if (this.power[r][c]) row += 'o';
        else if (this.dot[r][c]) row += '.';
        else row += ' ';
      }
      grid.push(row);
    }
    const now = Date.now();
    const frightened = now < this.frightenedUntil;
    const me = meId ? this.ent(meId) : null;
    const ended = this.status !== 'playing';
    return {
      w: this.W, h: this.H, grid,
      entities: this.entities.map((e) => ({
        id: e.id, name: e.name, role: e.role, r: e.r, c: e.c, dir: e.dir,
        color: e.color, bot: e.bot, inv: e.invUntil > now,
        lives: e.lives, score: e.score, eliminated: e.eliminated,
      })),
      events: this.events.map((ev) => ({ type: ev.type, r: ev.r, c: ev.c, at: ev.at, age: now - ev.at, name: ev.name || null })),
      frightened, frightenedMs: frightened ? this.frightenedUntil - now : 0,
      maxLives: this.maxLives,
      scorePac: this.scorePac,
      dotsLeft: this.dotsLeft,
      timeLeft: Math.max(0, Math.ceil((this.duration - (now - this.startTime)) / 1000)),
      status: this.status,
      ranking: ended ? this.ranking() : null,
      me: me ? { id: me.id, role: me.role, color: me.color, lives: me.lives, eliminated: me.eliminated } : null,
    };
  }
}

module.exports = { PacmanGame };
