/**
 * Portails publics du Hub : accès réservé à la France ou ouvert à l'étranger, réglé portail par portail.
 *
 * Deux points de contrôle, une seule décision (verifier) :
 *  - garde() : toute requête de l'API qui arrive par l'adresse publique d'un portail (et autoriserSocket pour Socket.IO) ;
 *  - GET /api/portails-publics/verifier/:code : demandé par le relais de la DMZ avant de servir une page, le MCP ou la supervision.
 * Pays : API Ville (GET /api/v1/reputation/ip/:ip, droit « reputation_ip » de la clé « apm_ai »), gardé 24 h.
 */
'use strict';
const { pgDb } = require('../../shared/database');
const { apmFetch } = require('../../shared/apm_ha');
const R = require('./portails.regles');

const JOUR = 24 * 3600 * 1000;
const MAX = 5000;
const memoire = new Map();   // ip → { pays, le }
const encours = new Map();
let verification = null;     // dernier résultat de l'API Ville, montré à l'écran
let regles = null;           // { le, valeurs: { code: etranger } }
const defauts = () => Object.fromEntries(R.PORTAILS.map((p) => [p.code, p.etranger]));

async function reglages() {
    if (regles && Date.now() - regles.le < 30000) return regles.valeurs;
    try {
        const lignes = await pgDb.all('SELECT code, etranger FROM hub.portails_publics');
        regles = { le: Date.now(), valeurs: { ...defauts(), ...Object.fromEntries(lignes.map((l) => [l.code, l.etranger])) } };
    } catch { return regles?.valeurs || defauts(); }   // base muette : dernier réglage connu
    return regles.valeurs;
}

async function chercherPays(ip) {
    const ctrl = new AbortController();
    const minuterie = setTimeout(() => ctrl.abort(), 5000);
    try {
        const c = await pgDb.get('SELECT base_url, api_key, header_name, enabled FROM hub.infra_apis WHERE key = ?', ['apm_ai']);
        if (!c || c.enabled === false || !c.base_url || !c.api_key) throw new Error('API Ville non configurée (Admin › API externes)');
        const r = await apmFetch(new URL(c.base_url).origin, `/api/v1/reputation/ip/${encodeURIComponent(ip)}`, {
            signal: ctrl.signal, headers: { [c.header_name || 'X-API-KEY']: c.api_key, Accept: 'application/json' },
        });
        const corps = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(r.status === 403 ? 'Droit « reputation_ip » absent de la clé API Ville du Hub' : (corps.error || `L'API Ville a répondu ${r.status}`));
        const pays = String(corps.data?.countryCode || '').toUpperCase();
        if (verification?.ok === false) console.log('[PORTAILS] pays des adresses de nouveau reconnu');
        verification = { ok: true, le: new Date().toISOString(), erreur: null };
        return { pays: /^[A-Z]{2}$/.test(pays) ? pays : null, le: Date.now() };
    } catch (e) {
        const avant = verification?.ok === false ? verification.erreur : null;
        verification = { ok: false, le: new Date().toISOString(), erreur: String(e.name === 'AbortError' ? 'L’API Ville ne répond pas' : e.message).slice(0, 200) };
        if (verification.erreur !== avant) console.warn('[PORTAILS] pays non reconnu, accès étrangers NON bloqués :', verification.erreur);
        return { pays: memoire.get(ip)?.pays || null, le: Date.now() - JOUR + 60000 };   // nouvel essai dans une minute
    } finally { clearTimeout(minuterie); }
}
function pays(ip) {
    const connu = memoire.get(ip);
    if (connu && Date.now() - connu.le < JOUR) return Promise.resolve(connu.pays);
    if (!encours.has(ip)) {
        encours.set(ip, chercherPays(ip).then((f) => {
            memoire.set(ip, f);
            if (memoire.size > MAX) memoire.delete(memoire.keys().next().value);
            return f.pays;
        }).finally(() => encours.delete(ip)));
    }
    return encours.get(ip);
}

// Journal : une ligne par jour, portail et adresse. Écrit au plus une fois par minute pour une même adresse et une même issue.
const notes = new Map();
function noter(code, ip, p, refus) {
    const cle = `${code}|${ip}|${refus}`;
    const n = notes.get(cle);
    if (n && Date.now() - n.le < 60000) { n.nb++; return; }
    const nb = 1 + (n?.nb || 0);
    notes.delete(cle); notes.set(cle, { le: Date.now(), nb: 0 });
    if (notes.size > MAX) notes.delete(notes.keys().next().value);
    // pgDb.get et non run : run ajoute « RETURNING id » à tout INSERT, et ces tables n'ont pas de colonne id.
    pgDb.get(`INSERT INTO hub.portails_acces (jour, code, ip, refuse, pays, nb) VALUES (CURRENT_DATE, ?, ?, ?, ?, ?)
              ON CONFLICT (jour, code, ip, refuse) DO UPDATE SET nb = hub.portails_acces.nb + EXCLUDED.nb, pays = COALESCE(EXCLUDED.pays, hub.portails_acces.pays), dernier = NOW() RETURNING code`,
    [code, ip, refus, p, nb]).catch(() => {});
}

/** Décision pour un portail et une adresse : { refus, pays }. */
async function verifier(code, ip) {
    if (!R.publique(ip)) return { refus: false, pays: null };
    const [r, p] = await Promise.all([reglages(), pays(ip)]);
    const refus = R.refuser({ ip, pays: p, etranger: r[code] !== false });
    noter(code, ip, p, refus);
    return { refus, pays: p };
}

async function garde(req, res, next) {
    const code = R.portailDe(req.headers);
    if (!code) return next();
    try {
        const { refus } = await verifier(code, R.ipCliente(req.headers['x-forwarded-for'], req.socket.remoteAddress));
        if (refus) {
            res.set('Cache-Control', 'no-store');
            // La page du chat (servie par la DMZ) lit ces réglages : elle dit pourquoi l'accès est refusé, au lieu de « serveur injoignable ».
            if (code === 'chat' && req.method === 'GET' && req.path === '/api/live/public-config') return res.json(R.CHAT_REFUSE);
            return res.status(403).json({ message: R.MESSAGE });
        }
    } catch (e) { console.error('[PORTAILS]', e.message); }
    next();
}
/** Option allowRequest de Socket.IO : ses connexions ne passent pas par Express. */
function autoriserSocket(req, suite) {
    const code = R.portailDe(req.headers);
    if (!code) return suite(null, true);
    verifier(code, R.ipCliente(req.headers['x-forwarded-for'], req.socket.remoteAddress))
        .then(({ refus }) => suite(refus ? 'pays' : null, !refus), () => suite(null, true));
}

async function etat() {
    const r = await reglages();
    const infos = await pgDb.all('SELECT code, modifie_par, modifie_le FROM hub.portails_publics');
    const acces = await pgDb.all(`SELECT code, ip, pays, refuse, nb, dernier FROM hub.portails_acces ORDER BY dernier DESC LIMIT 100`);
    const jours = await pgDb.all(`SELECT code, COUNT(DISTINCT ip) FILTER (WHERE refuse)::int AS refusees, COUNT(DISTINCT ip) FILTER (WHERE NOT refuse)::int AS admises
                                  FROM hub.portails_acces WHERE jour > CURRENT_DATE - 7 GROUP BY code`);
    return {
        verification,
        portails: R.PORTAILS.map((p) => ({
            code: p.code, libelle: p.libelle, adresse: p.adresse, etranger: r[p.code],
            modifie_par: null, modifie_le: null, ...infos.find((i) => i.code === p.code),
            refusees: 0, admises: 0, ...jours.find((j) => j.code === p.code),
        })),
        acces: acces.map((a) => ({ ...a, france: a.pays ? R.FRANCE.includes(a.pays) : null })),
    };
}
async function regler(code, etranger, par) {
    await pgDb.get(`INSERT INTO hub.portails_publics (code, etranger, modifie_par, modifie_le) VALUES (?, ?, ?, NOW())
                    ON CONFLICT (code) DO UPDATE SET etranger = EXCLUDED.etranger, modifie_par = EXCLUDED.modifie_par, modifie_le = NOW() RETURNING code`, [code, etranger, par]);
    regles = null;
}
// Adresses de connexion : 90 jours, puis effacées.
const purger = () => pgDb.run("DELETE FROM hub.portails_acces WHERE jour < CURRENT_DATE - 90").catch(() => {});
function demarrer() { setTimeout(purger, 60000).unref(); setInterval(purger, JOUR).unref(); }

module.exports = { verifier, garde, autoriserSocket, etat, regler, pays, demarrer };
