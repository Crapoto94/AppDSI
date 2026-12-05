/**
 * Build du jeu Mario Kart 64 (MarioKart64JS) auto-hébergé par AppDSI.
 *
 * Le code du jeu (open source, dépôt public) n'est pas versionné dans AppDSI :
 * ce script le clone dans backend/mk64-src, applique les patchs AppDSI puis
 * produit backend/mk64-static, servi par Express sur /play.
 *
 * Les assets Nintendo ne sont PAS copiés ni versionnés : les routes /play/mk64,
 * /play/mk64-hd, /play/wii et /play/title3d sont proxifiées à l'exécution vers
 * le site officiel du jeu (voir server.js).
 *
 * Usage : node backend/scripts/build-mk64-game.js [--fresh]
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const BACKEND = path.join(__dirname, '..');
const SRC = path.join(BACKEND, 'mk64-src');
const OUT = path.join(BACKEND, 'mk64-static');
const REPO = 'https://github.com/AgentiLoop/MarioKart64JS.git';

function run(cmd, cwd = SRC) {
    console.log(`\n$ ${cmd}`);
    execSync(cmd, { cwd, stdio: 'inherit', shell: true });
}

function patch(file, replacements) {
    const full = path.join(SRC, file);
    let src = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
    for (const [from, to] of replacements) {
        if (src.includes(to)) continue; // déjà appliqué
        if (!src.includes(from)) {
            throw new Error(`Motif introuvable dans ${file} :\n${from.slice(0, 160)}`);
        }
        src = src.replace(from, to);
    }
    for (let attempt = 0; ; attempt++) {
        try { fs.writeFileSync(full, src); return; }
        catch (e) {
            if (attempt >= 5) throw e;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
        }
    }
}

function applyPatches() {
    // 1) Nom réel du joueur + identifiant de réunion lus dans l'URL de l'iframe.
    patch('src/main.js', [[
        "const params = new URLSearchParams(location.search);\nconst trackId = params.get('track');",
        "const params = new URLSearchParams(location.search);\n" +
        "// AppDSI : nom réel du joueur et identifiant de réunion, fournis par l'iframe.\n" +
        "const PLAYER_NAME = String(params.get('player') || '').replace(/\\s+/g, ' ').trim().slice(0, 24);\n" +
        "const MEETING_ID = String(params.get('meeting') || '').slice(0, 48);\n" +
        "const trackId = params.get('track');",
    ]]);

    // 1b) Mode test : remplir la course avec des karts IA quand on teste seul.
    patch('src/main.js', [[
        "const MEETING_ID = String(params.get('meeting') || '').slice(0, 48);\nconst trackId = params.get('track');",
        "const MEETING_ID = String(params.get('meeting') || '').slice(0, 48);\n" +
        "const TEST_MODE = params.get('test') === '1' || params.get('test') === 'true';\n" +
        "const trackId = params.get('track');",
    ]]);

    // 2) Jusqu'à 8 joueurs en ligne (8 places sur la grille et 8 personnages).
    patch('src/main.js', [[
        'const MAX_ONLINE_KARTS = 4;',
        'const MAX_ONLINE_KARTS = 8;',
    ]]);

    // 2b) En mode test, les IA complètent exactement le nombre de joueurs choisi.
    patch('src/main.js', [[
        "  while (raceMode !== 'vs' && seats.length < MAX_ONLINE_KARTS && free.length) seats.push({ id: `c${seats.length + 1}`, c: free.shift(), cpu: true });",
        "  const seatCap = TEST_MODE ? PLAYERS_WANTED : MAX_ONLINE_KARTS;\n" +
        "  while (raceMode !== 'vs' && seats.length < seatCap && free.length) seats.push({ id: `c${seats.length + 1}`, c: free.shift(), cpu: true });",
    ]]);

    // 3) Chaque joueur voit uniquement sa propre vue, en plein écran (pas de split).
    patch('src/main.js', [[
        "  setViews(karts.filter(k => !k.cpu));   // every human player's view, in grid order, like the console's split screen",
        "  setViews([player]);   // AppDSI : chaque joueur ne voit que son propre écran, en plein écran",
    ]]);

    // 4) Le hello transmet le vrai nom et la réunion au lobby AppDSI.
    patch('src/main.js', [[
        "  else net.quickMatch({ name: NAMES[playerChar] || playerChar, course: trackDef.id, char: playerChar, players: PLAYERS_WANTED, mode: raceMode });",
        "  else net.quickMatch({ name: PLAYER_NAME || NAMES[playerChar] || playerChar, course: trackDef.id, char: playerChar, players: PLAYERS_WANTED, mode: raceMode, meeting: MEETING_ID });",
    ]]);
    patch('src/main.js', [[
        "  else net.quickMatch({ name: PLAYER_NAME || NAMES[playerChar] || playerChar, course: trackDef.id, char: playerChar, players: PLAYERS_WANTED, mode: raceMode, meeting: MEETING_ID });",
        "  else net.quickMatch({ name: PLAYER_NAME || NAMES[playerChar] || playerChar, course: trackDef.id, char: playerChar, players: PLAYERS_WANTED, mode: raceMode, meeting: MEETING_ID, test: TEST_MODE ? '1' : '' });",
    ]]);
    patch('src/net.js', [[
        "  quickMatch({ name, course, char, players, mode }) {\n" +
        "    this._connect({ t: 'hello', name, version: VERSION, course, char, players, mode });\n" +
        "  }",
        "  quickMatch({ name, course, char, players, mode, meeting }) {\n" +
        "    this._connect({ t: 'hello', name, version: VERSION, course, char, players, mode, meeting });\n" +
        "  }",
    ]]);
    patch('src/net.js', [[
        "  quickMatch({ name, course, char, players, mode, meeting }) {\n" +
        "    this._connect({ t: 'hello', name, version: VERSION, course, char, players, mode, meeting });\n" +
        "  }",
        "  quickMatch({ name, course, char, players, mode, meeting, test }) {\n" +
        "    this._connect({ t: 'hello', name, version: VERSION, course, char, players, mode, meeting, test });\n" +
        "  }",
    ]]);

    // 5) Le lobby affiche les noms réels des connectés, avec leur personnage.
    patch('src/main.js', [[
        "    d.textContent = `P${p.id}  ${NAMES[chars.get(p.id)].toUpperCase()}${p.id === net.myId ? ' (YOU)' : ''}`;",
        "    const character = NAMES[chars.get(p.id)].toUpperCase();\n" +
        "    const who = (p.name && String(p.name).trim()) ? String(p.name).trim() : character;\n" +
        "    d.textContent = `P${p.id}  ${who}${who.toUpperCase() !== character ? ` · ${character}` : ''}${p.id === net.myId ? ' (YOU)' : ''}`;",
    ]]);

    // 6) Le rechargement vers le circuit de l'hôte conserve l'identité.
    patch('src/main.js', [[
        "      location.search = `?track=${m.course}&char=${playerChar}${ccParam ? `&cc=${ccParam}` : ''}&mode=${raceMode}&players=${PLAYERS_WANTED}&room=${m.code}&you=${m.you}`;",
        "      location.search = `?track=${m.course}&char=${playerChar}${ccParam ? `&cc=${ccParam}` : ''}&mode=${raceMode}&players=${PLAYERS_WANTED}&room=${m.code}&you=${m.you}&player=${encodeURIComponent(PLAYER_NAME)}&meeting=${encodeURIComponent(MEETING_ID)}`;",
    ]]);
    patch('src/main.js', [[
        "&room=${m.code}&you=${m.you}&player=${encodeURIComponent(PLAYER_NAME)}&meeting=${encodeURIComponent(MEETING_ID)}`;",
        "&room=${m.code}&you=${m.you}&player=${encodeURIComponent(PLAYER_NAME)}&meeting=${encodeURIComponent(MEETING_ID)}&test=${TEST_MODE ? '1' : '0'}`;",
    ]]);
}

function main() {
    const fresh = process.argv.includes('--fresh');
    if (fresh && fs.existsSync(SRC)) fs.rmSync(SRC, { recursive: true, force: true });

    if (!fs.existsSync(path.join(SRC, '.git'))) {
        fs.mkdirSync(BACKEND, { recursive: true });
        run(`git clone --depth 1 --recurse-submodules=no ${REPO} "${SRC}"`, BACKEND);
    }

    applyPatches();

    if (!fs.existsSync(path.join(SRC, 'node_modules'))) {
        run('npm install --no-audit --no-fund');
    }

    run('npx vite build --base=/api/mk64/game/');

    fs.rmSync(OUT, { recursive: true, force: true });
    fs.cpSync(path.join(SRC, 'dist'), OUT, { recursive: true });
    console.log(`\nBuild Mario Kart 64 prêt : ${OUT}`);
}

main();
