#!/usr/bin/env node
/**
 * Outil de maintenance de la vue « Par secteur d'activité » (schémas de domaine).
 * À lancer depuis le dossier backend :
 *
 *   node modules/carto/tools/secteurs-tool.js coherence          rapport de cohérence global (JSON)
 *   node modules/carto/tools/secteurs-tool.js rematch [user]     relance le rapprochement automatique (garde les rattachements manuels)
 *   node modules/carto/tools/secteurs-tool.js reanalyze          réanalyse les diapositives stockées (zones, badges) sans toucher aux rattachements
 *   node modules/carto/tools/secteurs-tool.js matches            liste boîte par boîte : rattachement et meilleures suggestions
 *   node modules/carto/tools/secteurs-tool.js import <dossier>   importe les .pptx « Cartographie domaine … » d'un dossier (reprise uniquement)
 *
 * Voir docs/CARTO-SECTEURS-TACHES.md (décisions et tâches restantes).
 */
const path = require('path');
const fs = require('fs');
process.chdir(path.join(__dirname, '../../..'));
require('dotenv').config({ path: path.join(__dirname, '../../../../.env'), quiet: true });
const database = require('../../../shared/database');
const { ensureSchema } = require('../carto.schema');
const P = require('../carto.pptx');
const S = require('../carto.secteurs');

const fakeRes = (done) => { const r = { status: () => r, json: (x) => done(x) }; return r; };

(async () => {
    const [cmd, arg] = process.argv.slice(2);
    if (typeof database.setupDb === 'function') await database.setupDb();
    await ensureSchema();
    const { pool } = database;
    switch (cmd) {
        case 'coherence':
            await S.coherence({}, fakeRes((x) => console.log(JSON.stringify(x, null, 1))));
            break;
        case 'rematch':
            console.log(await S.rematch(arg || 'outil'));
            break;
        case 'reanalyze': {
            const rows = (await pool.query('SELECT id, domain, slide, analysis FROM carto.schemas WHERE source_file IS NOT NULL')).rows;
            for (const r of rows) {
                const a = P.analyzeSlide({ ...r.slide, title: '' });
                await pool.query('UPDATE carto.schemas SET analysis = $1 WHERE id = $2', [a, r.id]);
                console.log(r.domain, a.nodes.length, 'boîtes', a.flows.length, 'flux');
            }
            break;
        }
        case 'matches': {
            const apps = (await pool.query(`SELECT id, name, type, attrs->>'editor' AS editor FROM carto.objects WHERE type IN ('application','service') AND NOT archived`)).rows;
            const byId = new Map((await pool.query('SELECT id, name FROM carto.objects')).rows.map((a) => [a.id, a.name]));
            for (const s of (await pool.query('SELECT domain, analysis, mapping FROM carto.schemas ORDER BY sort')).rows) {
                console.log(`\n== ${s.domain}`);
                const r = P.matchNodes(s.analysis.nodes, apps, s.domain);
                for (const n of s.analysis.nodes) {
                    const m = s.mapping[n.el];
                    const sg = (r.suggestions[n.el] || []).slice(0, 3).map((x) => `${byId.get(x.id)}:${x.score}`).join(', ');
                    console.log(`${m ? (m.manual ? 'M ' : 'A ') : '- '}${n.zone.padEnd(7)} ${n.lines.slice(0, 2).join(' / ').slice(0, 55).padEnd(56)}${m ? '=> ' + byId.get(m.object_id) : ''}${!m && sg ? '   [' + sg + ']' : ''}`);
                }
            }
            break;
        }
        case 'import': {
            if (!arg) throw new Error('Dossier des PowerPoint attendu');
            for (const f of fs.readdirSync(arg).filter((x) => /\.pptx$/i.test(x))) {
                console.log(f, JSON.stringify(await S.importPptx(fs.readFileSync(path.join(arg, f)), f, 'outil')));
            }
            break;
        }
        default:
            console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
    }
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
