// =====================================================================
//  GLOUTON — jeu de poursuite multijoueur des pauses de réunion.
//  Labyrinthe, personnages et bonus propres à AppDSI.
//
//  Règles du multijoueur :
//  - 2 joueurs = M. et Mme Glouton (tirés au sort), les autres = fantômes.
//  - Des fantômes automatiques complètent à 3 quand les joueurs manquent ;
//    un joueur qui arrive en cours de partie prend la place de l'un d'eux.
//  - Les fantômes vont un peu MOINS VITE que les Gloutons et ne font pas demi-tour.
//  - 3 vies par joueur ; un Glouton attrapé perd une vie, un fantôme mangé
//    (pendant une super-gomme) aussi, puis retourne à la maison.
//  - Fin : plus de Glouton, plus de fantôme, ou fin du temps de pause.
//
//  Mécaniques :
//  - Fantômes qui sortent de la maison l'un après l'autre.
//  - Fantômes automatiques à personnalité (chasseur, embusqué, tenaille,
//    timide) qui alternent dispersion et poursuite.
//  - Fantômes mangés en série (200, 400, 800, 1600 points).
//  - Bonus de pause (café, croissant…) deux fois par niveau.
//  - Labyrinthe vidé = niveau suivant : tout est remis en place, les
//    fantômes accélèrent et les super-gommes durent moins longtemps.
// =====================================================================

const TICK_MS = 200;
const BASE_GHOST_SPEED = 0.8;   // part des ticks où un fantôme avance (Glouton : 1)
const MAX_GHOST_SPEED = 0.95;
const FRIGHT_SPEED = 0.5;
const MIN_GHOSTS = 3;
const RELEASE_GAP_MS = 2500;    // écart entre deux sorties de la maison
const RESPAWN_WAIT_MS = 3000;   // attente à la maison après avoir été mangé
const PAC_INVULNERABLE_MS = 1800;
const EAT_COMBO = [200, 400, 800, 1600];
const LEVEL_BONUS = 500;        // par Glouton encore en jeu quand le labyrinthe est vidé

// Alternance dispersion / poursuite des fantômes automatiques (ms) ; la dernière poursuite dure.
const PHASES = [
  { mode: 'scatter', ms: 6000 }, { mode: 'chase', ms: 20000 },
  { mode: 'scatter', ms: 6000 }, { mode: 'chase', ms: 20000 },
  { mode: 'scatter', ms: 4000 }, { mode: 'chase', ms: Infinity },
];

// Bonus de pause : apparaissent sous la maison après 70 puis 170 gommes.
const BONUSES = [
  { kind: 'cafe', label: 'Café', points: 100 },
  { kind: 'croissant', label: 'Croissant', points: 300 },
  { kind: 'cookie', label: 'Cookie', points: 500 },
  { kind: 'donut', label: 'Beignet', points: 700 },
  { kind: 'cake', label: 'Gâteau', points: 1000 },
  { kind: 'trophy', label: 'Trophée', points: 2000 },
];
const BONUS_AT = [70, 170];
const BONUS_MS = 9000;

const DIRS = {
  up:    { dr: -1, dc: 0 },
  left:  { dr: 0, dc: -1 },
  down:  { dr: 1, dc: 0 },
  right: { dr: 0, dc: 1 },
};
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };

const GHOST_COLORS = ['#f43f5e', '#22d3ee', '#fb923c', '#a78bfa', '#4ade80', '#f472b6'];
const PERSONALITIES = ['chasseur', 'embusque', 'tenaille', 'timide'];

// Labyrinthe AppDSI (moitié gauche, la droite est son miroir) :
// '#' mur, '.' gomme, 'o' super-gomme, '=' porte de la maison, ' ' couloir vide.
const HALF_MAZE = [
  '##############',
  '#..........###',
  '#.####.###.###',
  '#o####.###.###',
  '#.####.###.###',
  '#.............',
  '#.####.##.####',
  '#.####.##.####',
  '#......##....#',
  '######.#####.#',
  '######.#####.#',
  '######...     ',
  '######.## ###=',
  '######.## #   ',
  '      .   #   ',
  '######.## #   ',
  '######.## ####',
  '######.##     ',
  '######.#####.#',
  '######.#####.#',
  '#............#',
  '#.####.##.####',
  '#.####.##.####',
  '#o.....##.....',
  '###.##.####.##',
  '###.##.####.##',
  '#......#.....#',
  '#.######.###.#',
  '#.######.###.#',
  '#.............',
  '##############',
];
const MAZE = HALF_MAZE.map((row) => row + [...row].reverse().join(''));

const DOOR_ROW = 12;
const HOUSE = [{ r: 14, c: 13 }, { r: 14, c: 14 }, { r: 14, c: 12 }, { r: 14, c: 15 }, { r: 13, c: 13 }, { r: 13, c: 14 }, { r: 15, c: 13 }, { r: 15, c: 14 }];
const PAC_START = { mr: { r: 23, c: 13 }, mrs: { r: 23, c: 14 } };
const BONUS_CELL = { r: 17, c: 13 };

class PacmanGame {
  constructor(players, opts = {}) {
    this.W = MAZE[0].length;
    this.H = MAZE.length;
    this.duration = (opts.seconds || 150) * 1000;
    this.tickMs = TICK_MS;
    this.level = 1;
    this.startTime = Date.now();
    this.buildMaze();
    this.resetPhases(this.startTime);

    // --- Rôles : 2 Gloutons (M./Mme), le reste en fantômes ---
    const shuffled = [...players].sort(() => Math.random() - 0.5);
    this.entities = [];
    this.ghostCount = 0;
    shuffled.forEach((p, i) => this.entities.push(this.makeEntity(p, i === 0 ? 'mr' : i === 1 ? 'mrs' : 'ghost')));
    while (this.ghostCount < MIN_GHOSTS) {
      const n = this.ghostCount + 1;
      this.entities.push(this.makeEntity({ id: `bot-${n}`, name: `Fantôme ${n}` }, 'ghost', true));
    }
    this.scheduleReleases(this.startTime);

    this.maxLives = 3;
    this.scorePac = 0;          // score cumulé de l'équipe des Gloutons pour le HUD
    this.frightenedUntil = 0;
    this.eatCombo = 0;
    this.status = 'playing';    // playing | pacwin | ghostwin | timeup
    this.tickCount = 0;
    this.events = [];           // effets transitoires (capture, fantôme mangé, bonus, niveau…)
  }

  // ------------------------------------------------------------------
  //  Labyrinthe
  // ------------------------------------------------------------------
  buildMaze() {
    this.wall = []; this.door = []; this.dot = []; this.power = [];
    for (let r = 0; r < this.H; r++) {
      const wr = [], dor = [], dr = [], pr = [];
      for (let c = 0; c < this.W; c++) {
        const ch = MAZE[r][c];
        wr.push(ch === '#');
        dor.push(ch === '=');
        dr.push(ch === '.');
        pr.push(ch === 'o');
      }
      this.wall.push(wr); this.door.push(dor); this.dot.push(dr); this.power.push(pr);
    }
    this.dotsTotal = this.dot.flat().filter(Boolean).length + this.power.flat().filter(Boolean).length;
    this.dotsLeft = this.dotsTotal;
    this.bonus = null;
    this.bonusSpawned = 0;
  }

  wrapC(c) { return (c + this.W) % this.W; }
  inHouse(r, c) { return r >= 13 && r <= 15 && c >= 11 && c <= 16; }
  isWall(r, c) {
    if (r < 0 || r >= this.H) return true;
    return this.wall[r][this.wrapC(c)];
  }
  ent(id) { return this.entities.find((e) => e.id === id); }

  /**
   * Case accessible dans la direction donnée. La porte de la maison ne se
   * franchit que vers le haut, par un fantôme libéré qui est encore dedans.
   */
  canMove(e, dir, now = Date.now()) {
    const d = DIRS[dir];
    const r = e.r + d.dr, c = this.wrapC(e.c + d.dc);
    if (this.isWall(r, c)) return false;
    if (this.door[r][c]) return e.role === 'ghost' && dir === 'up' && now >= e.releaseAt && this.inHouse(e.r, e.c);
    return true;
  }

  // ------------------------------------------------------------------
  //  Joueurs
  // ------------------------------------------------------------------
  makeEntity(p, role, bot = false) {
    let start, color = null, personality = null;
    if (role === 'ghost') {
      start = HOUSE[this.ghostCount % HOUSE.length];
      color = GHOST_COLORS[this.ghostCount % GHOST_COLORS.length];
      personality = PERSONALITIES[this.ghostCount % PERSONALITIES.length];
      this.ghostCount++;
    } else {
      start = PAC_START[role];
    }
    return {
      id: p.id, name: p.name, username: p.username || null, role, bot, color, personality,
      r: start.r, c: start.c, start: { ...start }, prev: { ...start }, from: { ...start }, speed: 0, plan: null,
      dir: null, nextDir: null, invUntil: 0, releaseAt: 0, move: 0,
      lives: 3, score: 0, eliminated: false,
    };
  }

  /** Les fantômes sortent de la maison l'un après l'autre (joueurs d'abord). */
  scheduleReleases(now) {
    const ghosts = this.entities.filter((e) => e.role === 'ghost' && !e.eliminated)
      .sort((a, b) => Number(a.bot) - Number(b.bot));
    ghosts.forEach((g, i) => { g.releaseAt = now + 1000 + i * RELEASE_GAP_MS; });
  }

  /** Arrivée en cours de partie : en fantôme, à la place d'un fantôme automatique s'il y en a. */
  addPlayer(p) {
    if (this.status !== 'playing' || this.ent(p.id)) return;
    const botIdx = this.entities.findIndex((e) => e.bot);
    const slot = botIdx >= 0 ? this.entities.splice(botIdx, 1)[0] : null;
    const g = this.makeEntity(p, 'ghost');
    if (slot) { g.color = slot.color; g.personality = slot.personality; }
    g.releaseAt = Date.now() + RESPAWN_WAIT_MS;
    this.entities.push(g);
  }

  removePlayer(id) {
    const e = this.ent(id);
    if (!e) return;
    e.eliminated = true;
    this.checkEnd();
  }

  // Les fantômes ne peuvent PAS faire demi-tour (tout droit, gauche ou droite).
  setDir(id, dir) {
    const e = this.ent(id);
    if (!e || e.eliminated || e.bot || !DIRS[dir]) return;
    if (e.role === 'ghost' && e.dir && OPPOSITE[dir] === e.dir) return; // demi-tour interdit
    e.nextDir = dir;
  }

  respawn(e, now) {
    e.r = e.start.r; e.c = e.start.c; e.prev = { ...e.start }; e.from = { ...e.start }; e.move = 0; e.dir = null; e.nextDir = null; e.plan = null;
    if (e.role === 'ghost') e.releaseAt = now + RESPAWN_WAIT_MS;
  }

  // ------------------------------------------------------------------
  //  Fantômes automatiques
  // ------------------------------------------------------------------
  resetPhases(now) { this.phaseIndex = 0; this.phaseEndsAt = now + PHASES[0].ms; }

  phaseMode(now) {
    while (now >= this.phaseEndsAt && this.phaseIndex < PHASES.length - 1) {
      this.phaseIndex++;
      this.phaseEndsAt += PHASES[this.phaseIndex].ms;
    }
    return PHASES[this.phaseIndex].mode;
  }

  /** Coin de dispersion propre à chaque personnalité. */
  scatterTarget(g) {
    switch (g.personality) {
      case 'chasseur': return { r: -3, c: this.W - 3 };
      case 'embusque': return { r: -3, c: 2 };
      case 'tenaille': return { r: this.H + 1, c: this.W - 1 };
      default: return { r: this.H + 1, c: 0 };
    }
  }

  /** Case visée en poursuite, selon la personnalité. */
  chaseTarget(g, pacs) {
    const dist2 = (a, b) => (a.r - b.r) ** 2 + (a.c - b.c) ** 2;
    const pac = [...pacs].sort((a, b) => dist2(g, a) - dist2(g, b))[0];
    const ahead = (n) => {
      const d = DIRS[pac.dir || 'left'];
      return { r: pac.r + d.dr * n, c: pac.c + d.dc * n };
    };
    switch (g.personality) {
      case 'chasseur': return { r: pac.r, c: pac.c };
      case 'embusque': return ahead(4);
      case 'tenaille': {
        // À l'opposé du chasseur par rapport à la case située 2 cases devant le Glouton.
        const hunter = this.entities.find((e) => e.role === 'ghost' && e.personality === 'chasseur' && !e.eliminated) || g;
        const p = ahead(2);
        return { r: p.r * 2 - hunter.r, c: p.c * 2 - hunter.c };
      }
      default: // timide : poursuit de loin, file vers son coin quand il est trop près
        return dist2(g, pac) > 64 ? { r: pac.r, c: pac.c } : this.scatterTarget(g);
    }
  }

  botDir(g, now, frightened) {
    const open = Object.keys(DIRS).filter((d) => this.canMove(g, d, now));
    const forward = open.filter((d) => d !== OPPOSITE[g.dir]);
    const choices = forward.length ? forward : open;
    if (choices.length <= 1) return choices[0] || null;
    if (frightened && !this.inHouse(g.r, g.c)) return choices[Math.floor(Math.random() * choices.length)];

    let target;
    if (this.inHouse(g.r, g.c)) target = { r: DOOR_ROW - 1, c: g.c < this.W / 2 ? 13 : 14 };
    else {
      const pacs = this.entities.filter((e) => e.role !== 'ghost' && !e.eliminated);
      if (!pacs.length) return choices[Math.floor(Math.random() * choices.length)];
      target = this.phaseMode(now) === 'scatter' ? this.scatterTarget(g) : this.chaseTarget(g, pacs);
    }
    // À chaque carrefour : la direction qui rapproche le plus de la cible.
    let best = null, bestD = Infinity;
    for (const d of choices) {
      const r = g.r + DIRS[d].dr, c = g.c + DIRS[d].dc;
      const dd = (r - target.r) ** 2 + (c - target.c) ** 2;
      if (dd < bestD) { bestD = dd; best = d; }
    }
    return best;
  }

  // ------------------------------------------------------------------
  //  Boucle de jeu
  // ------------------------------------------------------------------
  ghostSpeed() { return Math.min(MAX_GHOST_SPEED, BASE_GHOST_SPEED + (this.level - 1) * 0.05); }
  frightMs() { return Math.max(3000, 7000 - (this.level - 1) * 1000); }

  tick() {
    if (this.status !== 'playing') return;
    const now = Date.now();
    this.events = this.events.filter((ev) => now - ev.at < 1500);
    if (now - this.startTime > this.duration) return this.end('timeup');
    const frightened = now < this.frightenedUntil;
    if (!frightened) this.eatCombo = 0;
    if (this.bonus && now > this.bonus.until) this.bonus = null;

    for (const e of this.entities) {
      if (e.eliminated) continue;
      // Vitesse en cases par tick ; e.move cumule l'avancée vers la case suivante.
      // L'écran s'en sert pour faire glisser chacun à vitesse constante, sans à-coups.
      e.prev = { r: e.r, c: e.c };
      e.speed = e.role !== 'ghost' ? 1 : frightened ? FRIGHT_SPEED : this.ghostSpeed();
      e.move += e.speed;
      if (e.move < 1) continue;
      if (e.role === 'ghost') {
        // Fantôme automatique : direction décidée dès l'arrivée sur la case précédente (voir plus bas).
        if (e.bot) e.nextDir = e.plan && e.plan !== OPPOSITE[e.dir] && this.canMove(e, e.plan, now) ? e.plan : this.botDir(e, now, frightened);
        else if (this.inHouse(e.r, e.c) && now >= e.releaseAt && !e.nextDir) e.nextDir = 'up';
      }
      if (e.nextDir && this.canMove(e, e.nextDir, now)) e.dir = e.nextDir;
      if (e.dir && this.canMove(e, e.dir, now)) {
        const d = DIRS[e.dir];
        e.r += d.dr;
        e.c = this.wrapC(e.c + d.dc); // tunnel : on ressort de l'autre côté
        e.from = { ...e.prev };
        e.move -= 1;
      } else {
        // Bloqué : immobile, et prêt à repartir au tick suivant.
        e.from = { r: e.r, c: e.c };
        e.move = Math.max(0, 1 - e.speed);
        if (e.role === 'ghost' && this.inHouse(e.r, e.c)) e.dir = null; // dans la maison, un fantôme bloqué peut repartir dans n'importe quel sens
      }
      // Le fantôme automatique choisit sa prochaine case dès qu'il arrive : l'écran sait ainsi où il va.
      if (e.bot) e.plan = this.botDir(e, now, frightened);
      if (e.role !== 'ghost') this.eat(e, now);
    }

    this.collisions(now, frightened);
    if (this.status !== 'playing') return;
    if (this.dotsLeft <= 0) this.nextLevel(now);
    this.tickCount++;
  }

  eat(e, now) {
    if (this.dot[e.r][e.c]) { this.dot[e.r][e.c] = false; this.gain(e, 10); this.dotsLeft--; }
    if (this.power[e.r][e.c]) {
      this.power[e.r][e.c] = false; this.gain(e, 50); this.dotsLeft--;
      this.frightenedUntil = now + this.frightMs();
      this.eatCombo = 0;
      // Les fantômes automatiques font demi-tour quand une super-gomme est mangée.
      for (const g of this.entities) {
        if (!g.bot || !g.dir || g.eliminated || this.inHouse(g.r, g.c)) continue;
        g.dir = OPPOSITE[g.dir];
        g.plan = this.canMove(g, g.dir, now) ? g.dir : null;
      }
    }
    const eaten = this.dotsTotal - this.dotsLeft;
    if (this.bonusSpawned < BONUS_AT.length && eaten >= BONUS_AT[this.bonusSpawned]) {
      this.bonusSpawned++;
      const b = BONUSES[Math.min(this.level - 1, BONUSES.length - 1)];
      this.bonus = { ...b, r: BONUS_CELL.r, c: BONUS_CELL.c, until: now + BONUS_MS };
    }
    if (this.bonus && this.bonus.r === e.r && this.bonus.c === e.c) {
      this.gain(e, this.bonus.points);
      this.events.push({ type: 'bonus', r: e.r, c: e.c, at: now, name: e.name, points: this.bonus.points, label: this.bonus.label });
      this.bonus = null;
    }
  }

  gain(e, points) { e.score += points; this.scorePac += points; }

  collisions(now, frightened) {
    const pacs = this.entities.filter((e) => e.role !== 'ghost' && !e.eliminated);
    const ghosts = this.entities.filter((e) => e.role === 'ghost' && !e.eliminated);
    for (const pac of pacs) {
      for (const g of ghosts) {
        if (g.eliminated || pac.eliminated) continue;
        const crossed = g.r === pac.prev.r && g.c === pac.prev.c && pac.r === g.prev.r && pac.c === g.prev.c;
        if (!((g.r === pac.r && g.c === pac.c) || crossed)) continue;
        if (frightened) {
          // Le Glouton mange le fantôme → le FANTÔME perd une vie et retourne à la maison
          const points = EAT_COMBO[Math.min(this.eatCombo, EAT_COMBO.length - 1)];
          this.eatCombo++;
          this.gain(pac, points);
          this.events.push({ type: 'ghost_eaten', r: g.r, c: g.c, at: now, points });
          if (!g.bot) g.lives--;
          this.respawn(g, now);
          if (g.lives <= 0) { g.eliminated = true; this.events.push({ type: 'eliminated', r: g.r, c: g.c, at: now, name: g.name }); }
        } else if (now > pac.invUntil) {
          // Un fantôme attrape un Glouton → le GLOUTON perd une vie
          this.events.push({ type: 'pac_caught', r: pac.r, c: pac.c, at: now });
          g.score += 500;
          pac.lives--;
          this.respawn(pac, now);
          pac.invUntil = now + PAC_INVULNERABLE_MS;
          if (pac.lives <= 0) { pac.eliminated = true; this.events.push({ type: 'eliminated', r: pac.r, c: pac.c, at: now, name: pac.name }); }
        }
      }
    }
    this.checkEnd();
  }

  /** Labyrinthe vidé : prime aux Gloutons, tout est remis en place et ça accélère. */
  nextLevel(now) {
    for (const p of this.entities) if (p.role !== 'ghost' && !p.eliminated) this.gain(p, LEVEL_BONUS);
    this.level++;
    this.buildMaze();
    this.frightenedUntil = 0;
    this.eatCombo = 0;
    for (const e of this.entities) {
      if (e.eliminated) continue;
      this.respawn(e, now);
      e.move = 0;
      if (e.role !== 'ghost') e.invUntil = now + PAC_INVULNERABLE_MS;
    }
    this.scheduleReleases(now);
    this.resetPhases(now);
    this.events.push({ type: 'level', r: 14, c: 13, at: now, level: this.level });
  }

  /** Direction du prochain pas (pour l'animation à l'écran), null si le personnage va rester sur place. */
  nextStep(e, now) {
    if (e.eliminated) return null;
    if (e.bot) return e.plan && this.canMove(e, e.plan, now) ? e.plan : null;
    if (e.nextDir && this.canMove(e, e.nextDir, now) && !(e.role === 'ghost' && e.dir && OPPOSITE[e.nextDir] === e.dir)) return e.nextDir;
    return e.dir && this.canMove(e, e.dir, now) ? e.dir : null;
  }

  // Fin si plus aucun Glouton OU plus aucun fantôme en jeu
  checkEnd() {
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
        else if (this.door[r][c]) row += '=';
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
      w: this.W, h: this.H, grid, tickMs: this.tickMs, level: this.level,
      entities: this.entities.map((e) => ({
        id: e.id, name: e.name, role: e.role, r: e.r, c: e.c, pr: e.from.r, pc: e.from.c, p: Math.round(e.move * 1000) / 1000, v: e.speed, nd: this.nextStep(e, now), dir: e.dir,
        color: e.color, bot: e.bot, inv: e.invUntil > now, home: e.role === 'ghost' && now < e.releaseAt,
        lives: e.lives, score: e.score, eliminated: e.eliminated,
      })),
      events: this.events.map((ev) => ({ type: ev.type, r: ev.r, c: ev.c, at: ev.at, age: now - ev.at, name: ev.name || null, points: ev.points || null, label: ev.label || null, level: ev.level || null })),
      bonus: this.bonus ? { kind: this.bonus.kind, label: this.bonus.label, points: this.bonus.points, r: this.bonus.r, c: this.bonus.c } : null,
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

module.exports = { PacmanGame, MAZE };
