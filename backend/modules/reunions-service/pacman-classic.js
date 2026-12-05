// =====================================================================
//  PAC-MAN (version arcade classique) — jeu de poursuite multijoueur
//  des pauses de réunion.
//
//  Labyrinthe authentique 28×31 adapté de masonicGIT/pacman (mapPacman,
//  lui-même repris par armin-reichert/pacman-javafx) : 244 gommes,
//  4 super-gommes, maison des fantômes, tunnel horizontal.
//
//  Règles du multijoueur :
//  - Les 3 premiers joueurs sont les mangeurs : Pac-Man, Mme Pac-Man et
//    Bébé Pac-Man (rôle « pac ») ; les places libres sont tenues par l'IA.
//  - Les suivants contrôlent les fantômes classiques : Blinky (rouge),
//    Pinky (rose), Inky (cyan), Clyde (orange), puis des extras (jusqu'à 8).
//  - Des fantômes automatiques complètent l'équipe à 4.
//  - Un mangeur perd après 2 morts ; attrapé, il clignote (bouche qui
//    s'ouvre) avant de réapparaître à sa case de départ. Un fantôme mangé
//    pendant une super-gomme perd une vie et retourne à la maison (3 vies).
//  - Fin : tous les mangeurs éliminés, plus aucun fantôme, ou fin du temps.
//
//  Mécaniques classiques :
//  - Ciblage propre à chaque fantôme (Pinky vise 4 cases devant Pac-Man,
//    Inky combine Blinky et Pac-Man, Clyde fuit quand il est trop près).
//  - Alternance dispersion / poursuite, demi-tour à chaque super-gomme.
//  - Fruits successifs (cerise, fraise, orange, pomme…) sous la maison.
//  - Labyrinthe vidé = niveau suivant : remise en place et accélération.
// =====================================================================

const TICK_MS = 140;
const PAC_SPEED = 1.0;         // cases par tick pour les mangeurs
const BASE_GHOST_SPEED = 0.72; // part des ticks où un fantôme avance
const MAX_GHOST_SPEED = 0.94;
const FRIGHT_SPEED = 0.45;
const MIN_GHOSTS = 4;
const MAX_GHOSTS = 8;
const MAX_EATERS = 3;          // Pac-Man, Mme Pac-Man, Bébé Pac-Man
const EATER_LIVES = 2;         // il perd après 2 morts
const GHOST_LIVES = 3;
const DEATH_MS = 1400;         // clignotement de Pac-Man avant réapparition
const RELEASE_GAP_MS = 2200;   // écart entre deux sorties de la maison
const RESPAWN_WAIT_MS = 2600;  // attente à la maison après avoir été mangé
const PAC_INVULNERABLE_MS = 1600;
const EAT_COMBO = [200, 400, 800, 1600];
const LEVEL_BONUS = 500;

// Alternance dispersion / poursuite des fantômes (ms) ; la dernière poursuite dure.
const PHASES = [
  { mode: 'scatter', ms: 7000 }, { mode: 'chase', ms: 20000 },
  { mode: 'scatter', ms: 7000 }, { mode: 'chase', ms: 20000 },
  { mode: 'scatter', ms: 5000 }, { mode: 'chase', ms: Infinity },
];

// Fruits classiques, dans l'ordre des niveaux.
const FRUITS = [
  { kind: 'cherry', label: 'Cerise', points: 100 },
  { kind: 'strawberry', label: 'Fraise', points: 300 },
  { kind: 'orange', label: 'Orange', points: 500 },
  { kind: 'apple', label: 'Pomme', points: 700 },
  { kind: 'melon', label: 'Melon', points: 1000 },
  { kind: 'galaxian', label: 'Galaxian', points: 2000 },
  { kind: 'bell', label: 'Cloche', points: 3000 },
  { kind: 'key', label: 'Clé', points: 5000 },
];
const FRUIT_AT = [70, 170];   // gommes mangées déclenchant un fruit
const FRUIT_MS = 9500;
const FRUIT_CELL = { r: 17, c: 13 }; // sous la maison des fantômes

const DIRS = {
  up:    { dr: -1, dc: 0 },
  left:  { dr: 0, dc: -1 },
  down:  { dr: 1, dc: 0 },
  right: { dr: 0, dc: 1 },
};
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };

// Labyrinthe arcade classique 28×31 : '#' mur, '.' gomme, 'o' super-gomme,
// '=' porte de la maison, ' ' couloir vide. La maison (r 13-15, c 11-16) est
// ouverte pour que les fantômes germent puis sortent par la porte.
const MAZE = [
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
  '      .   #      #   .      ',
  '######.## #      # ##.######',
  '######.## ######## ##.######',
  '######.##          ##.######',
  '######.## ######## ##.######',
  '######.## ######## ##.######',
  '#............##............#',
  '#.####.#####.##.#####.####.#',
  '#.####.#####.##.#####.####.#',
  '#o..##.......  .......##..o#',
  '###.##.##.########.##.##.###',
  '###.##.##.########.##.##.###',
  '#......##....##....##......#',
  '#.##########.##.##########.#',
  '#.##########.##.##########.#',
  '#..........................#',
  '############################',
];

const PAC_START = { r: 23, c: 13 };

// Mangeurs : Pac-Man, Mme Pac-Man et Bébé Pac-Man (jusqu'à 3 joueurs).
const EATERS = [
  { type: 'pac',  name: 'Pac-Man',       color: '#ffff00', start: { r: 23, c: 13 } },
  { type: 'mrs',  name: 'Mme Pac-Man',   color: '#ff9ec7', start: { r: 23, c: 12 } },
  { type: 'baby', name: 'Bébé Pac-Man',  color: '#7cf07c', start: { r: 23, c: 14 } },
];

// Fantômes : identité, couleur, coin de dispersion et case de départ.
const GHOSTS = [
  { type: 'blinky', name: 'Blinky', color: '#ef4444', start: { r: 11, c: 13 }, corner: { r: -3, c: 28 - 3 } },
  { type: 'pinky',  name: 'Pinky',  color: '#f472b6', start: { r: 14, c: 13 }, corner: { r: -3, c: 2 } },
  { type: 'inky',   name: 'Inky',   color: '#22d3ee', start: { r: 14, c: 12 }, corner: { r: 31 + 1, c: 28 - 1 } },
  { type: 'clyde',  name: 'Clyde',  color: '#fb923c', start: { r: 14, c: 15 }, corner: { r: 31 + 1, c: 0 } },
];
const EXTRA_COLORS = ['#a78bfa', '#4ade80', '#facc15', '#f87171'];

class PacmanClassicGame {
  constructor(players = [], opts = {}) {
    this.W = MAZE[0].length;
    this.H = MAZE.length;
    this.duration = (opts.seconds || 150) * 1000;
    this.tickMs = TICK_MS;
    this.level = 1;
    this.startTime = Date.now();
    this.buildMaze();
    this.resetPhases(this.startTime);

    const list = [...players];
    this.entities = [];

    // Les 3 premiers joueurs sont les mangeurs (Pac-Man, Mme, Bébé) ; les
    // suivants (jusqu'à 8) sont des fantômes. Les places de mangeur restées
    // libres sont tenues par l'ordinateur pour que les 3 personnages existent.
    const eaterPlayers = list.slice(0, MAX_EATERS);
    const ghostPlayers = list.slice(MAX_EATERS, MAX_EATERS + MAX_GHOSTS);

    for (let i = 0; i < MAX_EATERS; i++) {
      if (eaterPlayers[i]) this.entities.push(this.makeEater(eaterPlayers[i], i, false));
      else this.entities.push(this.makeEater({ id: `bot-eater-${i + 1}`, name: EATERS[i].name }, i, true));
    }

    // Fantômes joueurs (4 identités classiques puis des extras).
    ghostPlayers.forEach((p, i) => this.entities.push(this.makeGhost(p, i, false)));

    // Fantômes automatiques pour compléter à 4.
    let ghostCount = this.entities.filter((e) => e.role === 'ghost').length;
    let botIndex = 0;
    while (ghostCount < MIN_GHOSTS) {
      this.entities.push(this.makeGhost({ id: `bot-${botIndex + 1}` }, ghostCount, true));
      ghostCount++;
      botIndex++;
    }

    this.scheduleReleases(this.startTime);

    this.maxLives = Math.max(EATER_LIVES, GHOST_LIVES);
    this.scorePac = 0;
    this.frightenedUntil = 0;
    this.eatCombo = 0;
    this.status = 'playing';
    this.tickCount = 0;
    this.events = [];
    this.fruit = null;
    this.fruitSpawned = 0;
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
  }

  wrapC(c) { return (c + this.W) % this.W; }
  inHouse(r, c) { return r >= 13 && r <= 15 && c >= 11 && c <= 16; }
  isWall(r, c) {
    if (r < 0 || r >= this.H) return true;
    return this.wall[r][this.wrapC(c)];
  }
  ent(id) { return this.entities.find((e) => e.id === id); }

  canMove(e, dir, now = Date.now()) {
    const d = DIRS[dir];
    if (!d) return false;
    const r = e.r + d.dr, c = this.wrapC(e.c + d.dc);
    if (this.isWall(r, c)) return false;
    if (this.door[r][c]) return e.role === 'ghost' && dir === 'up';
    return true;
  }

  // ------------------------------------------------------------------
  //  Joueurs
  // ------------------------------------------------------------------
  makeEater(p, index, bot) {
    const def = EATERS[index] || EATERS[0];
    return {
      id: p.id, name: p.name || def.name, username: p.username || null, role: 'pac', pacType: def.type, bot,
      color: def.color, ghostType: null,
      r: def.start.r, c: def.start.c, start: { ...def.start }, prev: { ...def.start }, from: { ...def.start },
      speed: 0, plan: null, dir: 'left', nextDir: null, invUntil: 0, releaseAt: 0, move: 0, leaving: false,
      dyingUntil: 0, lives: EATER_LIVES, score: 0, eliminated: false,
    };
  }

  makeGhost(p, index, bot) {
    const def = GHOSTS[index];
    const type = def ? def.type : `extra${index - GHOSTS.length + 1}`;
    const color = def ? def.color : EXTRA_COLORS[(index - GHOSTS.length) % EXTRA_COLORS.length];
    const start = def ? def.start : { r: 14, c: 13 };
    return {
      id: p.id, name: p.name || (def ? def.name : `Fantôme ${index + 1}`), username: p.username || null, role: 'ghost', pacType: null, bot,
      color, ghostType: type, corner: def ? def.corner : { r: 31 + 1, c: 0 },
      r: start.r, c: start.c, start: { ...start }, prev: { ...start }, from: { ...start },
      speed: 0, plan: null, dir: null, nextDir: null, invUntil: 0, releaseAt: 0, move: 0,
      leaving: true, dyingUntil: 0,
      lives: GHOST_LIVES, score: 0, eliminated: false,
    };
  }

  scheduleReleases(now) {
    const ghosts = this.entities.filter((e) => e.role === 'ghost' && !e.eliminated)
      .sort((a, b) => Number(a.bot) - Number(b.bot));
    ghosts.forEach((g, i) => { g.releaseAt = now + 600 + i * RELEASE_GAP_MS; });
  }

  addPlayer(p) {
    if (this.status !== 'playing' || this.ent(p.id)) return;
    const now = Date.now();
    // 1) Reprendre d'abord une place de mangeur tenue par l'ordinateur.
    const botEater = this.entities.find((e) => e.role === 'pac' && e.bot);
    if (botEater) {
      botEater.bot = false;
      botEater.id = p.id;
      botEater.name = p.name || botEater.name;
      botEater.username = p.username || null;
      botEater.lives = EATER_LIVES;
      botEater.score = 0;
      botEater.eliminated = false;
      botEater.dyingUntil = 0;
      this.respawn(botEater, now);
      botEater.invUntil = now + PAC_INVULNERABLE_MS;
      return;
    }
    // 2) Sinon reprendre un fantôme automatique.
    const botGhost = this.entities.find((e) => e.role === 'ghost' && e.bot);
    if (botGhost) {
      botGhost.bot = false;
      botGhost.id = p.id;
      botGhost.name = p.name || botGhost.name;
      botGhost.username = p.username || null;
      botGhost.lives = GHOST_LIVES;
      botGhost.score = 0;
      botGhost.eliminated = false;
      botGhost.r = 14; botGhost.c = 13; botGhost.prev = { r: 14, c: 13 }; botGhost.from = { r: 14, c: 13 };
      botGhost.dir = null; botGhost.nextDir = null; botGhost.move = 0; botGhost.plan = null;
      botGhost.leaving = true; botGhost.releaseAt = now + RESPAWN_WAIT_MS;
      return;
    }
    // 3) Sinon créer un nouveau fantôme tant qu'il en reste de la place (jusqu'à 8).
    const ghostCount = this.entities.filter((e) => e.role === 'ghost').length;
    if (ghostCount < MAX_GHOSTS) {
      const g = this.makeGhost(p, ghostCount, false);
      g.releaseAt = now + RESPAWN_WAIT_MS;
      this.entities.push(g);
    }
  }

  removePlayer(id) {
    const e = this.ent(id);
    if (!e) return;
    // Un mangeur humain qui part est repris par l'ordinateur pour garder les 3.
    if (e.role === 'pac' && !e.bot) {
      e.bot = true;
      e.id = `bot-eater-leave-${id}`;
      e.name = (EATERS.find((d) => d.type === e.pacType) || EATERS[0]).name;
      e.username = null;
      return;
    }
    e.eliminated = true;
    e.leaving = false;
    this.checkEnd();
  }

  setDir(id, dir) {
    const e = this.ent(id);
    if (!e || e.eliminated || e.bot || !DIRS[dir]) return;
    if (e.role === 'ghost' && e.dir && OPPOSITE[dir] === e.dir) return; // demi-tour interdit
    e.nextDir = dir;
  }

  respawn(e, now) {
    if (e.role === 'pac') {
      const s = e.start || PAC_START;
      e.r = s.r; e.c = s.c; e.prev = { ...s }; e.from = { ...s };
      e.dir = 'left'; e.nextDir = null; e.move = 0; e.plan = null; e.dyingUntil = 0;
    } else {
      const home = { r: 14, c: 13 };
      e.r = home.r; e.c = home.c; e.prev = { ...home }; e.from = { ...home };
      e.dir = null; e.nextDir = null; e.move = 0; e.plan = null;
      e.leaving = true; e.releaseAt = now + RESPAWN_WAIT_MS;
    }
  }

  isDying(e, now) { return e.role === 'pac' && e.dyingUntil > now; }

  /** Un mangeur est attrapé : il perd une vie et clignote avant de repartir. */
  startDeath(e, now) {
    e.lives = Math.max(0, e.lives - 1);
    e.dyingUntil = now + DEATH_MS;
    e.dir = null; e.nextDir = null; e.move = 0; e.plan = null;
    e.prev = { r: e.r, c: e.c }; e.from = { r: e.r, c: e.c };
  }

  nearestEater(g) {
    const now = Date.now();
    const eaters = this.entities.filter((e) => e.role === 'pac' && !e.eliminated && !this.isDying(e, now));
    if (!eaters.length) return null;
    let best = eaters[0], bestD = Infinity;
    for (const p of eaters) {
      const d = (g.r - p.r) ** 2 + (g.c - p.c) ** 2;
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  /** Déplacement automatique d'un mangeur : il se dirige vers la gomme la plus proche. */
  chooseEaterBotDir(e, now) {
    const W = this.W, H = this.H;
    const queue = [{ r: e.r, c: e.c, dir: null }];
    const seen = new Set([`${e.r},${e.c}`]);
    while (queue.length) {
      const cur = queue.shift();
      if (cur.dir && (this.dot[cur.r][cur.c] || this.power[cur.r][cur.c])) return cur.dir;
      for (const d of Object.keys(DIRS)) {
        const nr = cur.r + DIRS[d].dr, nc = this.wrapC(cur.c + DIRS[d].dc);
        if (nr < 0 || nr >= H) continue;
        if (this.wall[nr][nc] || this.door[nr][nc]) continue;
        const key = `${nr},${nc}`;
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ r: nr, c: nc, dir: cur.dir || d });
      }
    }
    const open = Object.keys(DIRS).filter((d) => this.canMove(e, d, now) && d !== OPPOSITE[e.dir]);
    return open[0] || Object.keys(DIRS).find((d) => this.canMove(e, d, now)) || null;
  }

  // ------------------------------------------------------------------
  //  Sortie de la maison des fantômes
  // ------------------------------------------------------------------
  /** Direction à suivre pour sortir de la maison (jusqu'à la rangée 8). */
  leaveDir(e) {
    if (e.r >= 13) {
      if (e.c < 13) return 'right';
      if (e.c > 14) return 'left';
      return 'up';
    }
    if (e.r === 12) return 'up';
    if (e.r === 11) {
      if (e.c === 13) return 'left';
      if (e.c === 14) return 'right';
      if (e.c < 12) return 'right';
      if (e.c > 15) return 'left';
      return 'up';
    }
    if (e.r === 10 || e.r === 9) return 'up';
    return null;
  }

  // ------------------------------------------------------------------
  //  Intelligence des fantômes classiques
  // ------------------------------------------------------------------
  resetPhases(now) { this.phaseIndex = 0; this.phaseEndsAt = now + PHASES[0].ms; }

  phaseMode(now) {
    while (now >= this.phaseEndsAt && this.phaseIndex < PHASES.length - 1) {
      this.phaseIndex++;
      this.phaseEndsAt += PHASES[this.phaseIndex].ms;
    }
    return PHASES[this.phaseIndex].mode;
  }

  scatterTarget(g) { return g.corner || { r: 0, c: 0 }; }

  chaseTarget(g, pac) {
    if (!pac) return this.scatterTarget(g);
    const dir = DIRS[pac.dir || 'left'];
    const ahead = (n) => ({ r: pac.r + dir.dr * n, c: pac.c + dir.dc * n });
    switch (g.ghostType) {
      case 'blinky': return { r: pac.r, c: pac.c };
      case 'pinky': return ahead(4);
      case 'inky': {
        const blinky = this.entities.find((e) => e.role === 'ghost' && e.ghostType === 'blinky' && !e.eliminated && !e.leaving);
        const p = ahead(2);
        if (!blinky) return p;
        return { r: p.r * 2 - blinky.r, c: p.c * 2 - blinky.c };
      }
      case 'clyde': {
        const near = (g.r - pac.r) ** 2 + (g.c - pac.c) ** 2 < 64;
        return near ? this.scatterTarget(g) : { r: pac.r, c: pac.c };
      }
      default: return { r: pac.r, c: pac.c };
    }
  }

  chooseGhostDir(g, now, frightened) {
    if (g.leaving) return this.leaveDir(g);
    const open = Object.keys(DIRS).filter((d) => this.canMove(g, d, now));
    if (!open.length) return null;
    const forward = open.filter((d) => d !== OPPOSITE[g.dir]);
    const choices = forward.length ? forward : open;
    if (choices.length <= 1) return choices[0];
    if (frightened) return choices[Math.floor(Math.random() * choices.length)];

    const pac = this.nearestEater(g);
    const target = this.phaseMode(now) === 'scatter' ? this.scatterTarget(g) : this.chaseTarget(g, pac);
    let best = choices[0], bestD = Infinity;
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
  frightMs() { return Math.max(2500, 7000 - (this.level - 1) * 700); }

  tick() {
    if (this.status !== 'playing') return;
    const now = Date.now();
    this.events = this.events.filter((ev) => now - ev.at < 1500);
    if (now - this.startTime > this.duration) return this.end('timeup');
    const frightened = now < this.frightenedUntil;
    if (!frightened) this.eatCombo = 0;
    if (this.fruit && now > this.fruit.until) this.fruit = null;

    for (const e of this.entities) {
      if (e.eliminated) continue;

      // Mangeur mort : il clignote sur place puis réapparaît après le délai.
      if (e.role === 'pac' && e.dyingUntil) {
        if (now < e.dyingUntil) {
          e.prev = { r: e.r, c: e.c }; e.from = { r: e.r, c: e.c }; e.move = 0; e.speed = 0;
          continue;
        }
        this.respawn(e, now);
        e.invUntil = now + PAC_INVULNERABLE_MS;
        continue;
      }

      // Un fantôme encore dans la maison patiente jusqu'à son tour de sortie.
      if (e.role === 'ghost' && e.leaving && this.inHouse(e.r, e.c) && now < e.releaseAt) {
        e.prev = { r: e.r, c: e.c }; e.from = { r: e.r, c: e.c }; e.move = 0; e.nextDir = null;
        continue;
      }
      e.prev = { r: e.r, c: e.c };
      e.speed = e.role !== 'ghost' ? PAC_SPEED : frightened ? FRIGHT_SPEED : this.ghostSpeed();
      e.move += e.speed;
      if (e.move < 1) continue;

      if (e.role === 'ghost') {
        if (e.leaving) {
          e.nextDir = this.leaveDir(e);
        } else if (e.bot) {
          e.nextDir = e.plan && e.plan !== OPPOSITE[e.dir] && this.canMove(e, e.plan, now) ? e.plan : this.chooseGhostDir(e, now, frightened);
        } else if (this.inHouse(e.r, e.c) && now >= e.releaseAt && !e.nextDir) {
          e.nextDir = 'up';
        }
      } else if (e.bot) {
        e.nextDir = this.chooseEaterBotDir(e, now);
        e.plan = e.nextDir;
      }

      if (e.nextDir && this.canMove(e, e.nextDir, now)) e.dir = e.nextDir;
      if (e.dir && this.canMove(e, e.dir, now)) {
        const d = DIRS[e.dir];
        e.r += d.dr;
        e.c = this.wrapC(e.c + d.dc);
        e.from = { ...e.prev };
        e.move -= 1;
        if (e.role === 'ghost' && e.leaving && e.r <= 8) e.leaving = false;
      } else {
        e.from = { r: e.r, c: e.c };
        e.move = Math.max(0, 1 - e.speed);
        if (e.role === 'ghost' && this.inHouse(e.r, e.c)) e.dir = null;
      }
      if (e.role === 'ghost' && e.bot) e.plan = e.leaving ? this.leaveDir(e) : this.chooseGhostDir(e, now, frightened);
      if (e.role === 'pac') this.eat(e, now);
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
      // Demi-tour des fantômes (automatiques et pilotés) quand une super-gomme est mangée.
      for (const g of this.entities) {
        if (g.role !== 'ghost' || !g.dir || g.eliminated || g.leaving || this.inHouse(g.r, g.c)) continue;
        g.dir = OPPOSITE[g.dir];
        g.nextDir = this.canMove(g, g.dir, now) ? g.dir : null;
        g.plan = g.nextDir;
      }
    }
    const eaten = this.dotsTotal - this.dotsLeft;
    if (this.fruitSpawned < FRUIT_AT.length && eaten >= FRUIT_AT[this.fruitSpawned]) {
      this.fruitSpawned++;
      const f = FRUITS[Math.min(this.level - 1, FRUITS.length - 1)];
      this.fruit = { ...f, r: FRUIT_CELL.r, c: FRUIT_CELL.c, until: now + FRUIT_MS };
    }
    if (this.fruit && this.fruit.r === e.r && this.fruit.c === e.c) {
      this.gain(e, this.fruit.points);
      this.events.push({ type: 'bonus', r: e.r, c: e.c, at: now, name: e.name, points: this.fruit.points, label: this.fruit.label });
      this.fruit = null;
    }
  }

  gain(e, points) { e.score += points; if (e.role === 'pac') this.scorePac += points; }

  collisions(now, frightened) {
    const eaters = this.entities.filter((e) => e.role === 'pac' && !e.eliminated && !this.isDying(e, now));
    const ghosts = this.entities.filter((e) => e.role === 'ghost' && !e.eliminated);
    for (const g of ghosts) {
      if (g.eliminated) continue;
      if (this.inHouse(g.r, g.c)) continue; // fantômes encore dans la maison : intouchables
      for (const pac of eaters) {
        if (pac.eliminated || this.isDying(pac, now)) continue;
        const crossed = g.r === pac.prev.r && g.c === pac.prev.c && pac.r === g.prev.r && pac.c === g.prev.c;
        if (!((g.r === pac.r && g.c === pac.c) || crossed)) continue;
        if (frightened && !g.leaving) {
          const points = EAT_COMBO[Math.min(this.eatCombo, EAT_COMBO.length - 1)];
          this.eatCombo++;
          this.gain(pac, points);
          this.events.push({ type: 'ghost_eaten', r: g.r, c: g.c, at: now, points });
          if (!g.bot) g.lives--;
          this.respawn(g, now);
          if (g.lives <= 0) { g.eliminated = true; this.events.push({ type: 'eliminated', r: g.r, c: g.c, at: now, name: g.name }); }
          break; // fantôme renvoyé à la maison : plus de contact possible
        } else if (now > pac.invUntil) {
          this.events.push({ type: 'pac_caught', r: pac.r, c: pac.c, at: now, name: pac.name });
          g.score += 500;
          this.startDeath(pac, now);
          if (pac.lives <= 0) { pac.eliminated = true; this.events.push({ type: 'eliminated', r: pac.r, c: pac.c, at: now, name: pac.name }); }
        }
      }
    }
    this.checkEnd();
  }

  nextLevel(now) {
    for (const p of this.entities) if (p.role === 'pac' && !p.eliminated) this.gain(p, LEVEL_BONUS);
    this.level++;
    this.buildMaze();
    this.frightenedUntil = 0;
    this.eatCombo = 0;
    this.fruit = null;
    this.fruitSpawned = 0;
    for (const e of this.entities) {
      if (e.eliminated) continue;
      this.respawn(e, now);
      e.move = 0;
      if (e.role === 'pac') e.invUntil = now + PAC_INVULNERABLE_MS;
    }
    this.scheduleReleases(now);
    this.resetPhases(now);
    this.events.push({ type: 'level', r: 14, c: 13, at: now, level: this.level });
  }

  nextStep(e, now) {
    if (e.eliminated) return null;
    if (e.role === 'pac' && e.dyingUntil && now < e.dyingUntil) return null;
    if (e.role === 'ghost' && e.leaving && this.inHouse(e.r, e.c) && now < e.releaseAt) return null;
    if (e.role === 'ghost' && e.leaving) {
      const d = this.leaveDir(e);
      return d && this.canMove(e, d, now) ? d : null;
    }
    if (e.bot) return e.plan && this.canMove(e, e.plan, now) ? e.plan : null;
    if (e.nextDir && this.canMove(e, e.nextDir, now) && !(e.role === 'ghost' && e.dir && OPPOSITE[e.nextDir] === e.dir)) return e.nextDir;
    return e.dir && this.canMove(e, e.dir, now) ? e.dir : null;
  }

  checkEnd() {
    if (!this.entities.some((e) => e.role === 'pac' && !e.eliminated)) return this.end('ghostwin');
    if (!this.entities.some((e) => e.role === 'ghost' && !e.eliminated)) return this.end('pacwin');
  }

  end(result) { if (this.status === 'playing') { this.status = result; this.endedAt = Date.now(); } }

  ranking() {
    return this.entities
      .filter((e) => !e.bot)
      .map((e) => ({ id: e.id, name: e.name, username: e.username, role: e.role, pacType: e.pacType || null, score: e.score, lives: e.lives, eliminated: e.eliminated }))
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
        id: e.id, name: e.name, role: e.role, pacType: e.pacType || null, r: e.r, c: e.c, pr: e.from.r, pc: e.from.c, p: Math.round(e.move * 1000) / 1000, v: e.speed, nd: this.nextStep(e, now), dir: e.dir,
        color: e.color, ghostType: e.ghostType, bot: e.bot, inv: e.invUntil > now, home: e.role === 'ghost' && e.leaving,
        dying: this.isDying(e, now), dyingMs: e.dyingUntil > now ? e.dyingUntil - now : 0,
        lives: e.lives, score: e.score, eliminated: e.eliminated,
      })),
      events: this.events.map((ev) => ({ type: ev.type, r: ev.r, c: ev.c, at: ev.at, age: now - ev.at, name: ev.name || null, points: ev.points || null, label: ev.label || null, level: ev.level || null })),
      fruit: this.fruit ? { kind: this.fruit.kind, label: this.fruit.label, points: this.fruit.points, r: this.fruit.r, c: this.fruit.c } : null,
      frightened, frightenedMs: frightened ? this.frightenedUntil - now : 0,
      maxLives: this.maxLives,
      scorePac: this.scorePac,
      dotsLeft: this.dotsLeft,
      timeLeft: Math.max(0, Math.ceil((this.duration - (now - this.startTime)) / 1000)),
      status: this.status,
      ranking: ended ? this.ranking() : null,
      me: me ? { id: me.id, role: me.role, pacType: me.pacType || null, color: me.color, lives: me.lives, eliminated: me.eliminated } : null,
    };
  }
}

module.exports = { PacmanClassicGame, MAZE };
