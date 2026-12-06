/**
 * Del-Ivry : boîte mail de l'agent connecté, par Microsoft Graph (application o365_settings).
 *
 * Sécurité : la boîte lue est TOUJOURS celle de l'utilisateur du jeton (req.user.email), jamais un
 * paramètre de la requête. Les résultats restent en mémoire du serveur, par agent, et ne sont ni
 * journalisés ni écrits en base. L'analyse RGPD ne garde aucune valeur trouvée (au plus un exemple masqué).
 */
'use strict';
const axios = require('axios');
const https = require('https');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { getSqlite, pgDb } = require('../../shared/database');
const path = require('path');
const { Worker } = require('worker_threads');
const { analyserTexte, conclure, EXTENSIONS_ANALYSEES } = require('./detecteurs');
const { notifier, ANALYSE_LONGUE_MS } = require('./del-ivry.notifier');

// Pièces jointes analysées dans un fil séparé (del-ivry.worker.js), une à la fois et 30 s au plus chacune :
// le serveur reste disponible quel que soit le document. Rend undefined si le document est abandonné.
const DELAI_PJ = 30000;
let fil = null, filN = 0, filFile = Promise.resolve();
function nouveauFil() {
    fil = new Worker(path.join(__dirname, 'del-ivry.worker.js'));
    fil.unref();
    fil.on('error', () => { fil = null; });
    fil.on('exit', () => { fil = null; });
}
function analyserPieceJointe(nom, buf) {
    const tache = filFile.then(() => new Promise((ok) => {
        if (!fil) nouveauFil();
        const id = ++filN, w = fil;
        const fin = (v) => { clearTimeout(minuterie); w.off('message', recu); ok(v); };
        const recu = (m) => { if (m.id === id) fin(m.resultat); };
        const minuterie = setTimeout(() => { w.terminate().catch(() => {}); if (fil === w) fil = null; fin(undefined); }, DELAI_PJ);
        w.on('message', recu);
        const copie = new Uint8Array(buf.length); copie.set(buf);
        w.postMessage({ id, nom, buf: copie }, [copie.buffer]);
    }));
    filFile = tache.catch(() => {});
    return tache;
}

const GRAPH = 'https://graph.microsoft.com/v1.0';
const SELECT = 'id,subject,receivedDateTime,hasAttachments,parentFolderId,from,isRead';
const EXPAND_TAILLE = "singleValueExtendedProperties($filter=id eq 'Long 0x0E08')";
const PARALLELES = 4; // Exchange limite à 4 requêtes simultanées par boîte
const sessions = new Map(); // email -> { carte, rgpd }

function optionsHttp() {
    const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy || null;
    return proxy ? { httpsAgent: new HttpsProxyAgent(proxy), proxy: false } : { httpsAgent: new https.Agent({ keepAlive: true }) };
}

async function reglages() {
    const db = getSqlite();
    const s = db ? await db.get('SELECT * FROM o365_settings WHERE id = 1') : null;
    if (!s || !s.is_enabled || !s.client_id || !s.client_secret || !s.tenant_id) throw Object.assign(new Error('Microsoft 365 n’est pas configuré dans AppDSI'), { status: 503 });
    return s;
}

const jetons = { valeur: null, fin: 0, roles: [] };
async function jeton() {
    if (jetons.valeur && Date.now() < jetons.fin - 60000) return jetons.valeur;
    const s = await reglages();
    const r = await axios.post(`https://login.microsoftonline.com/${s.tenant_id}/oauth2/v2.0/token`,
        new URLSearchParams({ client_id: s.client_id, client_secret: s.client_secret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }).toString(),
        { ...optionsHttp(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    jetons.valeur = r.data.access_token;
    jetons.fin = Date.now() + r.data.expires_in * 1000;
    jetons.obtenu = Date.now();
    try { jetons.roles = JSON.parse(Buffer.from(jetons.valeur.split('.')[1], 'base64url').toString()).roles || []; } catch { jetons.roles = []; }
    return jetons.valeur;
}
// Les droits accordés dans Entra ID n'apparaissent que dans un nouveau jeton : s'il manque Mail.ReadWrite, on en
// redemande un (au plus une fois par minute) au lieu d'attendre l'expiration du jeton en cache (jusqu'à une heure).
async function droits() {
    await jeton();
    if (!jetons.roles.includes('Mail.ReadWrite') && Date.now() - jetons.obtenu > 60000) { jetons.valeur = null; await jeton(); }
    return jetons.roles;
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
async function graph(chemin, { methode = 'GET', corps, prefer = [], binaire = false } = {}) {
    const url = chemin.startsWith('https://') ? chemin : GRAPH + chemin;
    for (let essai = 0; ; essai++) {
        const headers = { Authorization: `Bearer ${await jeton()}`, Prefer: ['IdType="ImmutableId"', ...prefer].join(', ') };
        try {
            const r = await axios({ method: methode, url, data: corps, headers, timeout: 120000, responseType: binaire ? 'arraybuffer' : 'json', maxContentLength: 64 * 1024 * 1024, ...optionsHttp() });
            return r.data;
        } catch (e) {
            const st = e.response?.status;
            if (st === 401 && essai < 1) { jetons.valeur = null; continue; }
            if ([429, 503, 504].includes(st) && essai < 8) { await dormir((Number(e.response.headers['retry-after']) || 5) * 1000); continue; }
            if (!st && essai < 3) { await dormir(2000); continue; }
            const msg = e.response?.data?.error?.message || e.message;
            throw Object.assign(new Error(msg), { status: st || 502, graph: true });
        }
    }
}
const q = (o) => new URLSearchParams(o).toString().replace(/\+/g, '%20');
const boite = (email) => `/users/${encodeURIComponent(email)}`;

function domaine(adr) {
    const hote = adr.slice(adr.lastIndexOf('@') + 1);
    const p = hote.split('.');
    if (p.length <= 2) return hote;
    const deux = p.slice(-2).join('.');
    return ['gouv.fr', 'asso.fr', 'com.fr', 'co.uk'].includes(deux) ? p.slice(-3).join('.') : deux;
}
function objetNorm(s) {
    let o = (s || '').trim();
    for (let i = 0; i < 5; i++) o = o.replace(/^\s*(re|tr|fw|fwd|réf|ref|aw|wg)\s*(\[\d+\])?\s*:\s*/i, '');
    return o.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 120) || '(sans objet)';
}

async function dossiersDe(email) {
    const exclus = new Set();
    for (const nom of ['deleteditems', 'junkemail', 'outbox', 'conversationhistory', 'syncissues', 'recoverableitemsdeletions']) {
        try { exclus.add((await graph(`${boite(email)}/mailFolders/${nom}?$select=id`)).id); } catch { /* absent */ }
    }
    const dossiers = [];
    async function lister(chemin, parent) {
        for (let u = `${chemin}?${q({ $top: '250', $select: 'id,displayName,totalItemCount,childFolderCount' })}`; u;) {
            const p = await graph(u);
            for (const d of p.value) {
                if (exclus.has(d.id)) continue;
                d.chemin = parent ? `${parent}/${d.displayName}` : d.displayName;
                dossiers.push(d);
                if (d.childFolderCount > 0) await lister(`${boite(email)}/mailFolders/${encodeURIComponent(d.id)}/childFolders`, d.chemin);
            }
            u = p['@odata.nextLink'];
        }
    }
    await lister(`${boite(email)}/mailFolders`, '');
    return dossiers;
}

// Tranches de lecture : un dossier entier, ou une tranche de dates pour les gros dossiers.
function tranches(dossiers, depuis) {
    const annee = new Date().getFullYear();
    const taches = [];
    for (const d of dossiers) {
        if (!d.totalItemCount) continue;
        if (depuis) { taches.push({ d, filtre: `receivedDateTime ge ${depuis.toISOString()}` }); continue; }
        if (d.totalItemCount < 5000) { taches.push({ d, filtre: null }); continue; }
        taches.push({ d, filtre: `receivedDateTime lt ${annee - 9}-01-01T00:00:00Z` });
        for (let a = annee - 9; a <= annee; a++) taches.push({ d, filtre: `receivedDateTime ge ${a}-01-01T00:00:00Z and receivedDateTime lt ${a + 1}-01-01T00:00:00Z` });
        taches.push({ d, filtre: `receivedDateTime ge ${annee + 1}-01-01T00:00:00Z` });
    }
    return taches;
}
async function enParallele(taches, f) {
    let i = 0;
    await Promise.all(Array.from({ length: PARALLELES }, async () => { while (i < taches.length) await f(taches[i++]); }));
}
function session(email) {
    const k = email.toLowerCase();
    if (!sessions.has(k)) sessions.set(k, {});
    return sessions.get(k);
}

// ------------------------------------------------------------------ Ménage : carte de la boîte

function lancerCarte(email, username) {
    const s = session(email);
    if (s.carte?.etat === 'en cours') return s.carte;
    const c = s.carte = { etat: 'en cours', faits: 0, total: 0, debut: Date.now() };
    (async () => {
        const dossiers = await dossiersDe(email);
        c.total = dossiers.reduce((x, d) => x + d.totalItemCount, 0);
        const tables = { dossiers: dossiers.map((d) => d.chemin), exp: [], dom: [], obj: [] };
        const index = { exp: new Map(), dom: new Map(), obj: new Map() };
        const ref = (k, v) => { let i = index[k].get(v); if (i === undefined) { i = tables[k].length; tables[k].push(v); index[k].set(v, i); } return i; };
        const idxDossier = new Map(dossiers.map((d, i) => [d.id, i]));
        const lignes = [], ids = [];
        await enParallele(tranches(dossiers), async ({ d, filtre }) => {
            const p0 = { $select: SELECT, $expand: EXPAND_TAILLE, $top: '1000' };
            if (filtre) p0.$filter = filtre;
            for (let u = `${boite(email)}/mailFolders/${encodeURIComponent(d.id)}/messages?${q(p0)}`; u;) {
                const p = await graph(u);
                for (const m of p.value) {
                    let exp = (m.from?.emailAddress?.address || '').toLowerCase() || '(inconnu)';
                    let dom = exp === '(inconnu)' ? exp : domaine(exp);
                    if (exp.startsWith('/o=')) { exp = `${exp.split('/cn=').pop().replace(/^[0-9a-f]{32}-/, '')} (adresse Exchange interne)`; dom = domaine(email); }
                    lignes.push([idxDossier.get(m.parentFolderId) ?? idxDossier.get(d.id), ref('exp', exp), ref('dom', dom), ref('obj', objetNorm(m.subject)),
                        Number(m.singleValueExtendedProperties?.[0]?.value || 0), Math.floor(Date.parse(m.receivedDateTime) / 86400000), m.hasAttachments ? 1 : 0, m.isRead ? 1 : 0]);
                    ids.push(m.id);
                }
                c.faits = lignes.length;
                u = p['@odata.nextLink'];
            }
        });
        Object.assign(c, { etat: 'terminé', tables, lignes, ids, faits: lignes.length, fin: Date.now() });
        archiver(username, 'menage', c.fin, chiffresCarte(c));
        if (c.fin - c.debut > ANALYSE_LONGUE_MS) {
            notifier(username, { cle: `mail-menage:${c.debut}`, vue: 'mail-menage', titre: 'Del-Ivry : la carte de votre boîte mail est prête',
                texte: `${lignes.length.toLocaleString('fr-FR')} messages analysés. Ouvrez Del-Ivry pour faire le ménage.` });
        }
    })().catch((e) => Object.assign(c, { etat: 'erreur', erreur: e.message }));
    return c;
}

function etatCarte(email, avecDonnees) {
    const c = session(email).carte;
    if (!c) return { etat: 'aucune' };
    const base = { etat: c.etat, faits: c.faits, total: c.total, erreur: c.erreur, duree: Math.round(((c.fin || Date.now()) - c.debut) / 1000) };
    if (avecDonnees && c.etat === 'terminé') return { ...base, boite: email, tables: c.tables, lignes: c.lignes };
    return base;
}

/**
 * Quai de déchargement → « Éléments supprimés » (récupérables). indices = rangs des messages dans la carte.
 * attendu = nombre affiché à l'agent : refus si la liste reçue ne correspond pas.
 */
async function viderQuai(email, indices, attendu) {
    const c = session(email).carte;
    if (!c || c.etat !== 'terminé') throw Object.assign(new Error('Relancez l’analyse de la boîte avant de vider le quai'), { status: 409 });
    const uniques = [...new Set((indices || []).filter((i) => Number.isInteger(i) && i >= 0 && i < c.ids.length))];
    if (!uniques.length || uniques.length !== attendu) throw Object.assign(new Error('Le contenu du quai a changé : vérifiez la sélection'), { status: 409 });
    const roles = await droits();
    if (!roles.includes('Mail.ReadWrite')) {
        throw Object.assign(new Error('Lecture seule : l’application Microsoft 365 d’AppDSI a le droit Mail.Read, pas Mail.ReadWrite. ' +
            'Le déplacement vers « Éléments supprimés » sera possible quand la DSI aura accordé Mail.ReadWrite (en limitant l’application aux boîtes concernées).'), { status: 403 });
    }
    let faits = 0;
    const echecs = [];
    const partis = new Set();
    for (let i = 0; i < uniques.length; i += 20) { // lots de 20, l'un après l'autre (limite de 4 requêtes simultanées par boîte)
        const lot = uniques.slice(i, i + 20);
        const rep = await graph('/$batch', { methode: 'POST', corps: { requests: lot.map((k, n) => ({ id: String(n), method: 'POST', url: `${boite(email)}/messages/${encodeURIComponent(c.ids[k])}/move`, headers: { 'Content-Type': 'application/json', Prefer: 'IdType="ImmutableId"' }, body: { destinationId: 'deleteditems' } })) } });
        for (const r of rep.responses || []) {
            if (r.status < 300) { faits++; partis.add(lot[Number(r.id)]); } else echecs.push(r.body?.error?.message || `HTTP ${r.status}`);
        }
    }
    // Les messages partis sont retirés de la carte : l'écran est à jour sans relancer l'analyse.
    if (partis.size) {
        const garder = (_, k) => !partis.has(k);
        c.lignes = c.lignes.filter(garder);
        c.ids = c.ids.filter(garder);
        c.faits = c.lignes.length;
    }
    return { deplaces: faits, echecs: echecs.length, erreur: echecs[0] };
}

// ------------------------------------------------------------------ Analyse RGPD du contenu

function lancerRgpd(email, mois, username) {
    const s = session(email);
    if (s.rgpd?.etat === 'en cours') return s.rgpd;
    const depuis = new Date(); depuis.setMonth(depuis.getMonth() - mois);
    const r = s.rgpd = { etat: 'en cours', mois, faits: 0, total: 0, pjFaites: 0, pjTotal: 0, resultats: [], debut: Date.now() };
    (async () => {
        const dossiers = await dossiersDe(email);
        const nomDossier = new Map(dossiers.map((d) => [d.id, d.chemin]));
        const pieces = [];
        await enParallele(tranches(dossiers, depuis), async ({ d, filtre }) => {
            const p0 = { $select: 'id,subject,receivedDateTime,from,hasAttachments,parentFolderId,body,webLink', $top: '50', $filter: filtre };
            for (let u = `${boite(email)}/mailFolders/${encodeURIComponent(d.id)}/messages?${q(p0)}`; u;) {
                const p = await graph(u, { prefer: ['outlook.body-content-type="text"'] });
                for (const m of p.value) {
                    r.faits++;
                    const res = conclure(analyserTexte(`${m.subject || ''}\n${m.body?.content || ''}`));
                    const entree = { id: m.id, lien: m.webLink || null, date: m.receivedDateTime, de: m.from?.emailAddress?.address || '', objet: m.subject || '(sans objet)', dossier: nomDossier.get(m.parentFolderId) || d.chemin, corps: res, pj: [] };
                    if (res) r.resultats.push(entree);
                    if (m.hasAttachments) pieces.push(entree);
                }
                u = p['@odata.nextLink'];
            }
        });
        r.total = r.faits;
        // Pièces jointes bureautiques (au plus 3 000 fichiers de moins de 15 Mo).
        const aLire = [];
        await enParallele(pieces, async (e) => {
            try {
                const l = await graph(`${boite(email)}/messages/${encodeURIComponent(e.id)}/attachments?$select=id,name,size,isInline`);
                for (const a of l.value || []) {
                    const ext = String(a.name || '').toLowerCase().split('.').pop();
                    if (!a.isInline && a['@odata.type'] === '#microsoft.graph.fileAttachment' && EXTENSIONS_ANALYSEES.includes(ext) && a.size < 15 * 1024 * 1024 && aLire.length < 3000) aLire.push({ e, a });
                }
            } catch { /* message disparu */ }
        });
        r.pjTotal = aLire.length;
        await enParallele(aLire, async ({ e, a }) => {
            try {
                const buf = Buffer.from(await graph(`${boite(email)}/messages/${encodeURIComponent(e.id)}/attachments/${encodeURIComponent(a.id)}/$value`, { binaire: true }));
                const res = await analyserPieceJointe(a.name, buf);
                if (res === undefined) { r.pjAbandonnees = (r.pjAbandonnees || 0) + 1; }
                if (res) { e.pj.push({ nom: a.name, taille: a.size, ...res }); if (!e.corps && !r.resultats.includes(e)) r.resultats.push(e); }
            } catch { /* illisible */ }
            r.pjFaites++;
        });
        for (const e of r.resultats) e.niveau = Math.max(e.corps?.niveau || 0, ...e.pj.map((p) => p.niveau));
        r.resultats.sort((a, b) => b.niveau - a.niveau || (b.date > a.date ? 1 : -1));
        Object.assign(r, { etat: 'terminé', fin: Date.now() });
        archiver(username, 'rgpd', r.fin, chiffresRgpd(r));
        if (r.fin - r.debut > ANALYSE_LONGUE_MS) {
            const sensibles = r.resultats.filter((e) => e.niveau >= 3).length;
            notifier(username, { cle: `mail-rgpd:${r.debut}`, vue: 'mail-rgpd', titre: 'Del-Ivry : l’analyse RGPD de votre boîte mail est prête',
                texte: `${r.resultats.length.toLocaleString('fr-FR')} message(s) à regarder${sensibles ? `, dont ${sensibles} avec des données sensibles` : ''}.` });
        }
    })().catch((e) => Object.assign(r, { etat: 'erreur', erreur: e.message }));
    return r;
}

function etatRgpd(email) {
    const r = session(email).rgpd;
    if (!r) return { etat: 'aucune' };
    return {
        etat: r.etat, mois: r.mois, faits: r.faits, total: r.total, pjFaites: r.pjFaites, pjTotal: r.pjTotal, pjAbandonnees: r.pjAbandonnees || 0, erreur: r.erreur,
        duree: Math.round(((r.fin || Date.now()) - r.debut) / 1000),
        resultats: r.etat === 'terminé' ? r.resultats.map(({ id, ...x }) => x) : undefined,
    };
}

// Dernière analyse de chaque agent gardée en base (date et compteurs seulement) : le tableau de bord la montre
// même après un redémarrage du serveur, quand le détail (en mémoire) n'est plus disponible.
function chiffresCarte(c) {
    let octets = 0, nonLus = 0, avecPj = 0;
    for (const l of c.lignes) { octets += l[4]; if (!l[7]) nonLus++; if (l[6]) avecPj++; }
    return { messages: c.lignes.length, octets, nonLus, avecPj };
}
function chiffresRgpd(r) {
    const niveaux = { 1: 0, 2: 0, 3: 0 }, types = {};
    for (const e of r.resultats) {
        niveaux[e.niveau] = (niveaux[e.niveau] || 0) + 1;
        for (const t of new Set([...(e.corps?.types || []), ...e.pj.flatMap((p) => p.types || [])])) types[t] = (types[t] || 0) + 1;
    }
    return { mois: r.mois, messages: r.total, vigilances: r.resultats.length, sensibles: niveaux[3], niveaux, types };
}
function archiver(username, analyse, fin, chiffres) {
    if (!username) return;
    // pgDb.all et non pgDb.run : run ajoute « RETURNING id » aux INSERT, et cette table n'a pas de colonne id.
    pgDb.all(`INSERT INTO magapp.del_ivry_mail (username, nature, fin, chiffres) VALUES ($1, $2, to_timestamp($3 / 1000.0), $4)
              ON CONFLICT (username, nature) DO UPDATE SET fin = EXCLUDED.fin, chiffres = EXCLUDED.chiffres`, [username, analyse, fin, JSON.stringify(chiffres)])
        .catch((e) => console.error('[DEL-IVRY] archive mail :', e.message));
}
async function archives(username) {
    if (!username) return {};
    try {
        const lignes = await pgDb.all(`SELECT nature, EXTRACT(EPOCH FROM fin) * 1000 AS fin, chiffres FROM magapp.del_ivry_mail WHERE username = $1`, [username]);
        return Object.fromEntries((lignes || []).map((l) => [l.nature, { fin: Math.round(Number(l.fin)), chiffres: typeof l.chiffres === 'string' ? JSON.parse(l.chiffres) : l.chiffres }]));
    } catch (e) { console.error('[DEL-IVRY] lecture archive mail :', e.message); return {}; }
}

/** Chiffres du tableau de bord Del-Ivry pour la boîte de l'agent : analyse en mémoire, sinon la dernière gardée en base. */
async function resumeMail(email, username) {
    const out = resumeMemoire(email);
    if (out.carte?.etat === 'terminé' && out.rgpd?.etat === 'terminé') return out;
    const arch = await archives(username);
    if (out.carte?.etat !== 'terminé' && out.carte?.etat !== 'en cours' && arch.menage) out.carte = { etat: 'terminé', fin: arch.menage.fin, archive: true, ...arch.menage.chiffres };
    if (out.rgpd?.etat !== 'terminé' && out.rgpd?.etat !== 'en cours' && arch.rgpd) out.rgpd = { etat: 'terminé', fin: arch.rgpd.fin, archive: true, ...arch.rgpd.chiffres };
    if (out.carte?.etat === 'en cours' && arch.menage) out.carte.precedente = arch.menage.fin;
    if (out.rgpd?.etat === 'en cours' && arch.rgpd) out.rgpd.precedente = arch.rgpd.fin;
    return out;
}

function resumeMemoire(email) {
    const s = session(email);
    const out = { carte: null, rgpd: null };
    const c = s.carte;
    if (c) {
        out.carte = { etat: c.etat, fin: c.fin || null };
        if (c.etat === 'terminé') {
            let octets = 0, nonLus = 0, avecPj = 0, plusVieux = Infinity;
            const parExp = new Map(), parDossier = new Map();
            for (const l of c.lignes) {
                octets += l[4]; if (!l[7]) nonLus++; if (l[6]) avecPj++; if (l[5] < plusVieux) plusVieux = l[5];
                const e = parExp.get(l[1]) || [0, 0]; e[0] += l[4]; e[1]++; parExp.set(l[1], e);
                const d = parDossier.get(l[0]) || [0, 0]; d[0] += l[4]; d[1]++; parDossier.set(l[0], d);
            }
            const top = (m, noms) => [...m].sort((x, y) => y[1][0] - x[1][0]).slice(0, 5).map(([k, [o, n]]) => [noms[k], o, n]);
            const ans = Math.floor((Date.now() / 86400000 - plusVieux) / 365);
            const ages = { "moins d'1 an": 0, '1 à 3 ans': 0, '3 à 5 ans': 0, 'plus de 5 ans': 0 };
            const auj = Date.now() / 86400000;
            for (const l of c.lignes) { const a = (auj - l[5]) / 365; ages[a < 1 ? "moins d'1 an" : a < 3 ? '1 à 3 ans' : a < 5 ? '3 à 5 ans' : 'plus de 5 ans'] += l[4]; }
            Object.assign(out.carte, { messages: c.lignes.length, octets, nonLus, avecPj, ancienneteAns: Number.isFinite(ans) ? ans : null,
                topExpediteurs: top(parExp, c.tables.exp), topDossiers: top(parDossier, c.tables.dossiers), ages: Object.entries(ages) });
        }
    }
    const r = s.rgpd;
    if (r) {
        out.rgpd = { etat: r.etat, fin: r.fin || null, mois: r.mois };
        if (r.etat === 'terminé') {
            const niveaux = { 1: 0, 2: 0, 3: 0 }, types = {};
            for (const e of r.resultats) {
                niveaux[e.niveau] = (niveaux[e.niveau] || 0) + 1;
                for (const t of new Set([...(e.corps?.types || []), ...e.pj.flatMap((p) => p.types || [])])) types[t] = (types[t] || 0) + 1;
            }
            Object.assign(out.rgpd, { messages: r.total, vigilances: r.resultats.length, sensibles: niveaux[3], niveaux, types });
        }
    }
    return out;
}

module.exports = { lancerCarte, etatCarte, viderQuai, lancerRgpd, etatRgpd, droits, resumeMail };
