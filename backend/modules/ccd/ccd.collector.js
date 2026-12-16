'use strict';
/*
 * Collecteur de la supervision CCD : une seule instance du DSIHUB se connecte au PABX et enregistre tout dans hub_ccd.
 *
 * Dev et production partagent la même base : seule l'instance lancée avec CCD_COLLECTEUR=1 (le serveur Docker)
 * collecte. Les autres instances servent l'affichage à partir de hub_ccd.etat_courant.
 * La collecte peut être suspendue sans redéploiement (paramètre « actif » = 0 dans hub_ccd.settings).
 */
const os = require('os');
const { pool } = require('../../shared/database');
const { CcdClient } = require('./ccd.client');

const INSTANCE = os.hostname();
let client = null;
let snapshotTimer = null;

const enabledByEnv = () => process.env.CCD_COLLECTEUR === '1';
const ts = s => (s == null ? null : new Date(s * 1000));
const log = (...a) => console.log('[CCD]', ...a);
const dbError = (what) => (e) => console.error(`[CCD] enregistrement ${what} :`, e.message);

async function readSettings() {
    const { rows } = await pool.query('SELECT key, value FROM hub_ccd.settings');
    return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

function pathRoles(ids, objects) {
    const byKind = k => { const id = ids.find(i => (objects[i] || {}).kind === k); return id == null ? null : id; };
    return { pilote: byKind('pilote'), file: byKind('file'), groupe: byKind('groupe'), agent: byKind('agent') };
}

// ---------------------------------------------------------------- enregistrement
function wireRecorder(c) {
    c.on('connexion', ({ status, host, error }) => {
        pool.query('INSERT INTO hub_ccd.connexions (statut, hote, erreur, instance) VALUES ($1, $2, $3, $4)', [status, host, error, INSTANCE])
            .catch(dbError('connexion'));
        log(`${status}${host ? ' · ' + host : ''}${error ? ' · ' + error : ''}`);
    });

    c.on('objets', (objs) => {
        for (const o of objs) {
            if (!o || o.kind === 'inconnu') continue;
            pool.query(`
                INSERT INTO hub_ccd.objets (id, type, nom, poste, groupe_defaut, membres) VALUES ($1, $2, $3, $4, $5, $6)
                ON CONFLICT (id) DO UPDATE SET type = EXCLUDED.type, nom = EXCLUDED.nom, poste = EXCLUDED.poste,
                    groupe_defaut = EXCLUDED.groupe_defaut, membres = EXCLUDED.membres, maj_le = NOW()
                WHERE (hub_ccd.objets.type, hub_ccd.objets.nom, hub_ccd.objets.poste, hub_ccd.objets.groupe_defaut, hub_ccd.objets.membres)
                    IS DISTINCT FROM (EXCLUDED.type, EXCLUDED.nom, EXCLUDED.poste, EXCLUDED.groupe_defaut, EXCLUDED.membres)`,
            [o.id, o.kind, o.name || null, o.poste || null, o.groupeDefaut ?? null, o.kind === 'groupe' ? (o.membres || []) : null])
                .catch(dbError('objet'));
        }
    });

    c.on('evenement', (e) => {
        pool.query(`INSERT INTO hub_ccd.evenements (ts, objet_id, type, code, etat, groupe_id) VALUES ($1, $2, $3, $4, $5, $6)
                    ON CONFLICT (ts, objet_id, code) DO NOTHING`, [ts(e.ts), e.objetId, e.type, e.code, e.etat, e.groupeId])
            .catch(dbError('événement'));
    });

    c.on('phase', (p) => {
        pool.query(`INSERT INTO hub_ccd.agent_phases (ts, agent_id, phase, call_id, code) VALUES ($1, $2, $3, $4, $5)
                    ON CONFLICT (agent_id, ts, phase) DO NOTHING`, [ts(p.ts), p.agentId, p.phase, p.callId, p.code])
            .catch(dbError('phase'));
    });

    c.on('file', (f) => {
        pool.query('INSERT INTO hub_ccd.files_mesures (ts, file_id, nb_attente, attente_max_s) VALUES ($1, $2, $3, $4)',
            [ts(c.nowPabx()), f.fileId, f.nbAttente, f.attenteMaxS]).catch(dbError('file'));
    });

    c.on('pilote', (p) => {
        pool.query(`INSERT INTO hub_ccd.pilote_compteurs (ts, pilote_id, presents, guide, f2, f3, servis, arrives_minute)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [ts(c.nowPabx()), p.piloteId, p.presents, p.guide, p.f2, p.f3, p.servis, p.arrivesMinute]).catch(dbError('pilote'));
    });

    c.on('appel', (a) => {
        const r = pathRoles(a.path, c.state.objects);
        pool.query(`
            INSERT INTO hub_ccd.appels (jour, call_id, ts_fin, parcours, noms, pilote_id, file_id, groupe_id, agent_id, motif,
                hors_ouverture, statut, appelant, attente_s, attente_approx)
            VALUES ((to_timestamp($1) AT TIME ZONE 'Europe/Paris')::date, $2, to_timestamp($1), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
            ON CONFLICT (jour, call_id) DO UPDATE SET parcours = EXCLUDED.parcours, noms = EXCLUDED.noms,
                pilote_id = EXCLUDED.pilote_id, file_id = EXCLUDED.file_id, groupe_id = EXCLUDED.groupe_id, agent_id = EXCLUDED.agent_id,
                motif = EXCLUDED.motif, hors_ouverture = EXCLUDED.hors_ouverture,
                attente_s = COALESCE(hub_ccd.appels.attente_s, EXCLUDED.attente_s),
                attente_approx = COALESCE(hub_ccd.appels.attente_approx, EXCLUDED.attente_approx)`,
        [a.ts, a.callId, a.path, a.names, r.pilote, r.file, r.groupe, r.agent, a.motif, a.horsOuverture, a.statut, a.appelant,
            a.attente ? a.attente.secondes : null, a.attente ? a.attente.approx : null]).catch(dbError('appel'));
    });

    // État courant pour l'affichage (au plus une écriture par seconde)
    c.on('changed', () => {
        if (snapshotTimer) return;
        snapshotTimer = setTimeout(() => {
            snapshotTimer = null;
            pool.query(`INSERT INTO hub_ccd.etat_courant (id, data, instance, maj_le) VALUES (1, $1, $2, NOW())
                        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, instance = EXCLUDED.instance, maj_le = NOW()`,
            [JSON.stringify(c.publicState()), INSTANCE]).catch(dbError('état courant'));
        }, 1000);
    });
}

// Appels du jour déjà enregistrés : évite de les compter à nouveau et garde l'attente mesurée
async function loadTodayCalls(c) {
    const { rows } = await pool.query(`
        SELECT call_id, EXTRACT(EPOCH FROM ts_fin)::bigint AS ts, parcours, noms, motif, hors_ouverture, statut, appelant, attente_s, attente_approx,
               EXTRACT(EPOCH FROM recu_le) * 1000 AS recu_ms
        FROM hub_ccd.appels WHERE jour = (NOW() AT TIME ZONE 'Europe/Paris')::date`);
    for (const r of rows) {
        c.state.calls.set(Number(r.call_id), {
            callId: Number(r.call_id), ts: Number(r.ts), path: r.parcours, names: r.noms || [], pilote: r.parcours[0], piloteNom: (r.noms || [])[0],
            statut: r.statut, appelant: r.appelant, motif: r.motif, horsOuverture: r.hors_ouverture, vuLe: Number(r.recu_ms),
            attente: r.attente_s == null ? null : { secondes: r.attente_s, approx: !!r.attente_approx },
        });
    }
    return rows.length;
}

// ---------------------------------------------------------------- cycle de vie
let heartbeat = null;
async function start() {
    if (!enabledByEnv()) { log(`collecte inactive sur cette instance (${INSTANCE}) : CCD_COLLECTEUR n'est pas à 1`); return; }
    if (client) return;
    const s = await readSettings();
    if (s.actif === '0') { log('collecte suspendue (paramètre actif = 0)'); return; }
    const hosts = String(s.hosts || '10.203.100.203').split(',').map(x => x.trim()).filter(Boolean);
    client = new CcdClient({ hosts, port: Number(s.port || 2538), station: s.station || 'PO25201' });
    wireRecorder(client);
    const n = await loadTodayCalls(client).catch(e => { console.error('[CCD] appels du jour non rechargés :', e.message); return 0; });
    log(`collecte démarrée sur ${INSTANCE} (poste ${client.station}, ${n} appel(s) du jour déjà enregistré(s))`);
    client.start();
    // Battement : l'état est réécrit toutes les 10 s même quand rien ne bouge au standard,
    // sinon l'affichage croirait la collecte arrêtée (données figées au-delà de 30 s)
    heartbeat = setInterval(() => { if (client) client.emit('changed'); }, 10000);
}

function stop() {
    if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
    if (!client) return;
    client.stop();
    client.removeAllListeners();
    client = null;
}

async function restart() { stop(); await start(); }

const isCollecting = () => !!client;
const resync = () => { if (client) client.resync(); };

module.exports = { start, stop, restart, resync, isCollecting, INSTANCE, enabledByEnv };
