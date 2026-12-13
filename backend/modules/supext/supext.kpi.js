/**
 * Supervision externe — indicateurs complémentaires (12/12/2026) :
 *   - certificats   : certificats TLS des sites et API connus du hub, et certificats d'agents (hub.certificates) ;
 *   - fraicheur     : âge des sources de données (agents et connecteurs Studio IRS, copies GLPI/AD/tickets du hub) ;
 *   - postes_nuit   : postes de travail restés allumés hors des heures ouvrées, avec leur attribution GLPI ;
 *   - comptes_ad    : comptes Active Directory (verrouillés, privilégiés, inactifs).
 *
 * Publiés : des nombres et des listes sans adresse IP ni numéro de série. Pour les comptes AD : des nombres,
 * et le nom des seuls comptes à privilèges inutilisés (demande de la DSI, 12/12/2026 ; mode expert de Supext). Pour les certificats d'agents, ni nom ni
 * e-mail du bénéficiaire : le produit, le service et la date d'expiration.
 * Postes hors horaires : nom du poste, usager GLPI, lieu et adresse mail de l'usager (choix de la DSI, 12/12/2026 ;
 * listes nominatives affichées et exportables en mode expert seulement).
 */
const tls = require('tls');
const net = require('net');
const ldap = require('ldapjs');
const { pgDb, getSqlite } = require('../../shared/database');
const { flattenLDAPEntry } = require('../../shared/utils');

const JOUR = 86400000;
const env = (k) => (process.env[k] || '').trim();
const age = (iso) => (iso ? Date.now() - Date.parse(iso) : Infinity);
const plusGrave = (feux) => (feux.includes('rouge') ? 'rouge' : feux.includes('orange') ? 'orange' : 'vert');
const duree = (ms) => (!Number.isFinite(ms) ? 'jamais' : ms < 3600000 ? `${Math.round(ms / 60000)} min`
    : ms < 2 * JOUR ? `${Math.round(ms / 3600000)} h` : `${Math.round(ms / JOUR)} j`);

function memo(ms, fn) {
    let c = null, p = null;
    return async () => {
        if (c && Date.now() - c.at < ms) return c.v;
        if (!p) p = fn().then((v) => { c = { at: Date.now(), v }; return v; }).finally(() => { p = null; });
        return p;
    };
}

// ═══════════════════════════════ Certificats ═══════════════════════════════
const CERT_ORANGE_J = 30, CERT_ROUGE_J = 7, CERT_LE_ORANGE_J = 10, CERT_ABANDON_J = 30;
// Domaines de la Ville : seuls leurs certificats colorent (un site tiers du catalogue ne dépend pas de la DSI).
const NOS_DOMAINES = (env('SUPEXT_DOMAINES') || 'ivry94.fr,ivry.local').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
// Sites écartés du KPI à la demande de la DSI (12/12/2026) : alertes erronées. Ajout possible par
// SUPEXT_CERTS_IGNORES (noms d'hôte séparés par des virgules).
const CERTS_IGNORES = ['espaceconservatoire.ivry94.fr', 'pelehas-test.ivry.local', ...env('SUPEXT_CERTS_IGNORES').split(',')]
    .map((h) => h.trim().toLowerCase()).filter(Boolean);
const estANous = (h) => !h || net.isIP(h) || NOS_DOMAINES.some((d) => h.toLowerCase() === d || h.toLowerCase().endsWith(`.${d}`));
const echeance = (j) => (j < 0 ? `expiré depuis ${-j} j` : j === 0 ? "expire dans moins d'un jour" : `expire dans ${j} j`);

/** Feu d'un certificat de site :
 *  - site tiers : jamais coloré (information) ;
 *  - expiré depuis plus de 30 j : orange (site sans doute abandonné, à retirer du catalogue) ;
 *  - expiré récemment ou à moins de 7 j : rouge ; à moins de 30 j : orange — 10 j pour Let's Encrypt,
 *    renouvelé automatiquement 30 j avant l'échéance. */
function feuCertificat(hote, j, emetteur) {
    if (!estANous(hote)) return 'vert';
    if (j < -CERT_ABANDON_J) return 'orange';
    if (j < CERT_ROUGE_J) return 'rouge';
    return j < (/let's encrypt/i.test(emetteur || '') ? CERT_LE_ORANGE_J : CERT_ORANGE_J) ? 'orange' : 'vert';
}

/** Sites et API https connus du hub : API déclarées, API métier, catalogue des applications (MagApp). */
async function ciblesTls() {
    const urls = [];
    const ajoute = (nom, u) => { if (/^https:\/\//i.test(u || '')) urls.push({ nom, url: u }); };
    for (const c of await pgDb.all('SELECT key, label, base_url FROM hub.infra_apis WHERE enabled IS NOT FALSE').catch(() => [])) ajoute(c.label || c.key, c.base_url);
    ajoute('API Sedit RH', env('SEDITRH_API_URL'));
    ajoute('API InteractIvry', env('INTERACTIVRY_API_URL'));
    try { const s = await require('../finance/sedit-api.client').getConfig(); ajoute('API Sedit Finances (API Nova)', s.url); } catch { /* non configurée */ }
    for (const a of await pgDb.all('SELECT name, url FROM magapp.apps WHERE url IS NOT NULL').catch(() => [])) ajoute(a.name, a.url);
    const parHote = new Map();
    for (const c of urls) {
        try {
            const u = new URL(c.url);
            const k = `${u.hostname}:${u.port || 443}`;
            if (!parHote.has(k)) parHote.set(k, { noms: [], hote: u.hostname, port: Number(u.port) || 443 });
            if (!parHote.get(k).noms.includes(c.nom)) parHote.get(k).noms.push(c.nom);
        } catch { /* URL invalide */ }
    }
    return [...parHote.values()].filter((c) => !CERTS_IGNORES.includes(c.hote.toLowerCase())).slice(0, 120);
}

function lireCertificat({ hote, port }) {
    return new Promise((resolve) => {
        const s = tls.connect({ host: hote, port, servername: net.isIP(hote) ? undefined : hote, rejectUnauthorized: false, timeout: 5000 }, () => {
            const c = s.getPeerCertificate();
            s.end();
            resolve(c && c.valid_to ? { fin: new Date(c.valid_to), emetteur: c.issuer?.O || c.issuer?.CN || null, auto_signe: c.issuer?.CN === c.subject?.CN && !c.issuer?.O } : null);
        });
        s.on('timeout', () => { s.destroy(); resolve(null); });
        s.on('error', () => resolve(null));
    });
}

async function parLots(items, n, fn) {
    const out = [];
    for (let i = 0; i < items.length; i += n) out.push(...await Promise.all(items.slice(i, i + n).map(fn)));
    return out;
}

const certificatsTls = memo(30 * 60000, async () => {
    const cibles = await ciblesTls();
    const lus = await parLots(cibles, 12, async (c) => ({ c, cert: await lireCertificat(c) }));
    const liste = [], injoignables = [];
    for (const { c, cert } of lus) {
        if (!cert) { injoignables.push(c.noms[0]); continue; }
        const j = Math.floor((cert.fin - Date.now()) / JOUR);
        liste.push({ nom: c.noms.join(', '), hote: net.isIP(c.hote) ? null : c.hote, expire_le: cert.fin.toISOString().slice(0, 10), jours_restants: j,
            emetteur: cert.emetteur, site: estANous(c.hote) ? 'Ville' : 'tiers', feu: feuCertificat(c.hote, j, cert.emetteur) });
    }
    return { liste: liste.sort((a, b) => a.jours_restants - b.jours_restants), injoignables, cibles: cibles.length };
});

async function certificats() {
    const base = { id: 'certificats', libelle: 'Certificats', source: 'dsihub' };
    try {
        const [t, agents] = await Promise.all([certificatsTls(), pgDb.all(`
            SELECT product_label, service_label, expiry_date, renewal_status FROM hub.certificates
             WHERE revoked_at IS NULL AND expiry_date IS NOT NULL AND expiry_date < now()::date + 60
               AND expiry_date >= now()::date - 30 AND coalesce(renewal_status, '') NOT IN ('renouvelé', 'non_renouvelé')
             ORDER BY expiry_date`).catch(() => [])]);
        const ag = agents.map((a) => {
            const j = Math.floor((new Date(a.expiry_date) - Date.now()) / JOUR) + 1;
            return { nom: a.product_label || 'Certificat', service: a.service_label || null, expire_le: new Date(a.expiry_date).toISOString().slice(0, 10),
                jours_restants: j, etat: j < 0 ? 'expiré, non traité' : 'à renouveler', feu: j < CERT_ORANGE_J ? 'orange' : 'vert' };
        });
        const n = (l, f) => l.filter((x) => x.feu === f).length;
        const rouges = n(t.liste, 'rouge'), oranges = n(t.liste, 'orange'), agO = n(ag, 'orange');
        const feu = rouges ? 'rouge' : oranges || agO ? 'orange' : t.liste.length ? 'vert' : 'gris';
        const proche = t.liste.find((x) => x.site === 'Ville' && x.jours_restants >= 0);
        const parts = [`${t.liste.length} certificat(s) de site lus`];
        if (rouges) parts.push(`${rouges} expiré(s) ou expirant sous ${CERT_ROUGE_J} j`);
        if (oranges) parts.push(`${oranges} à surveiller`);
        if (!rouges && !oranges && proche) parts.push(`prochaine échéance : ${proche.nom.split(', ')[0]}, ${echeance(proche.jours_restants)}`);
        if (ag.length) parts.push(`${ag.length} certificat(s) d'agent à renouveler`);
        const pourquoi = [
            ...t.liste.filter((x) => x.feu !== 'vert').map((x) => `${x.nom} : certificat ${echeance(x.jours_restants)} (${x.expire_le})${x.jours_restants < -CERT_ABANDON_J ? ' — site abandonné ? à retirer du catalogue ou à renouveler' : ''}`),
            ...(agO ? [`${agO} certificat(s) d'agent expirent dans moins de ${CERT_ORANGE_J} jours sans renouvellement enregistré`] : []),
        ];
        return { ...base, feu, resume: parts.join(' · '), donnees_du: new Date().toISOString(),
            details: { certificats_sites: t.liste.length, sites_expires_ou_7j: rouges, sites_moins_30j: oranges, sites_injoignables: t.injoignables.length,
                certificats_agents_a_renouveler: ag.length, certificats_sites_liste: t.liste.slice(0, 40), certificats_agents_liste: ag, _pourquoi: pourquoi } };
    } catch (e) {
        console.warn('[supext] certificats :', e.message);
        return { ...base, feu: 'gris', resume: 'État inconnu : certificats illisibles.', donnees_du: null, details: { source: 'indisponible' } };
    }
}

// ═══════════════════════════ Fraîcheur des sources ═════════════════════════
async function fraicheur(si) {
    const base = { id: 'fraicheur', libelle: 'Fraîcheur des sources', source: 'dsihub' };
    const sources = [];
    const ajoute = (nom, quand, orangeMs, rougeMs, detail) => {
        const a = age(quand);
        sources.push({ nom, derniere_mise_a_jour: quand || null, age: duree(a), detail: detail || null,
            feu: a > rougeMs ? 'rouge' : a > orangeMs ? 'orange' : 'vert' });
    };
    try {
        const d = await si.lire().catch(() => null);
        if (d) {
            const vu = d.hotes.map((h) => h.last_seen_at).filter(Boolean).sort().pop();
            ajoute('Studio IRS : remontée des agents', vu, 30 * 60000, 2 * 3600000);
            for (const c of d.connecteurs.filter((x) => x.enabled !== false && (x.last_sync_at || x.last_error))) {
                const err = c.last_error ? String(c.last_error).replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, '[adresse]').slice(0, 140) : null;
                ajoute(`Studio IRS : connecteur ${c.name}`, c.last_sync_at, 2 * 3600000, Infinity, err);
                if (err && sources.at(-1).feu === 'vert') sources.at(-1).feu = 'orange';
            }
        } else sources.push({ nom: 'Studio IRS', derniere_mise_a_jour: null, age: 'injoignable', feu: 'rouge' });
        const q = async (sql) => (await pgDb.get(sql).catch(() => null))?.m || null;
        const iso = (v) => (v ? new Date(v).toISOString() : null);
        // Copies du hub : un retard n'est jamais un incident (orange), mais fausse ce qui s'appuie dessus.
        ajoute('Copie du parc GLPI (DSIHUB)', iso(await q('SELECT max(last_sync) m FROM hub_parc.items')), 2 * JOUR, Infinity);
        ajoute('Copie des tickets GLPI (DSIHUB)', iso(await q('SELECT coalesce(max(last_sync), max(date_mod)) m FROM hub_tickets.tickets')), 2 * 3600000, Infinity);
        const lot = await q('SELECT max(import_batch) m FROM hub_parc.ad_computers');
        const m = /(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(lot || '');
        ajoute('Copie des ordinateurs AD (DSIHUB)', m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}Z` : null, 2 * JOUR, Infinity);
        const feu = plusGrave(sources.map((s) => s.feu));
        const ko = sources.filter((s) => s.feu !== 'vert');
        return { ...base, feu, resume: `${sources.length - ko.length}/${sources.length} sources à jour${ko.length ? ` · en retard ou en erreur : ${ko.map((s) => s.nom.replace(/^Studio IRS : (connecteur )?/, '')).join(', ')}` : ''}`,
            donnees_du: new Date().toISOString(),
            details: { sources_total: sources.length, sources_a_jour: sources.length - ko.length, sources_en_retard: ko.length, sources,
                _pourquoi: ko.map((s) => `${s.nom} : ${s.detail ? `erreur (${s.detail})` : `dernière mise à jour il y a ${s.age}`}`) } };
    } catch (e) {
        console.warn('[supext] fraicheur :', e.message);
        return { ...base, feu: 'gris', resume: 'État inconnu.', donnees_du: null, details: { source: 'indisponible' } };
    }
}

// ═════════════════════════ Postes allumés hors horaires ════════════════════
// Seuils en % du parc de postes (par défaut ; Supext les surcharge depuis son administration).
const HEURE_DEBUT = 7, HEURE_FIN = 20, NUIT_ORANGE_PCT = 10, NUIT_ROUGE_PCT = 20;

/** « 13/12/2026 08:14 » à l'heure de Paris (null si absente ou illisible). */
function dateParis(iso) {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? new Date(t).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '') : null;
}

function heureParis(d = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', hour: 'numeric', hourCycle: 'h23' })
        .formatToParts(d).map((x) => [x.type, x.value]));
    const h = Number(p.hour), we = /sam|dim/i.test(p.weekday);
    return { h, ouvre: !we && h >= HEURE_DEBUT && h < HEURE_FIN, weekend: we };
}

const attributions = memo(30 * 60000, async () => {
    const nom = (v) => (v && typeof v === 'object' ? v.completename || v.name : v) || null;
    const propre = (v) => { const s = nom(v); return s && s !== '0' && s !== '&nbsp;' ? String(s).trim() : null; };
    try {
        const glpi = require('../parc/glpi-client');
        const l = await glpi.getAll('Computer');
        return { source: 'GLPI (direct)', parNom: new Map(l.map((c) => [String(c.name || '').toUpperCase(),
            { usager: propre(c.users_id) || propre(c.contact), contact: propre(c.contact), lieu: propre(c.locations_id), service: propre(c.groups_id) }])) };
    } catch (e) {
        console.warn('[supext] GLPI direct indisponible, copie du hub :', e.message);
        const l = await pgDb.all("SELECT upper(raw->>'name') n, raw->>'contact' c, raw->>'users_id' u, raw->>'locations_id' l, raw->>'groups_id' g FROM hub_parc.items WHERE itemtype = 'Computer'").catch(() => []);
        return { source: 'copie GLPI du DSIHUB', parNom: new Map(l.map((r) => [r.n, { usager: propre(r.u) || propre(r.c), contact: propre(r.c), lieu: propre(r.l), service: propre(r.g) }])) };
    }
});

// ── Adresse mail d'un usager GLPI : table des usagers du hub, puis AD (identifiant ou nom complet),
//    puis déduction « login@IVRY » → login@domaine. Les comptes des écoles n'ont pas d'adresse Ville.
const sansAccent = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim();
const cleNom = (v) => sansAccent(v).split(/\s+/).filter(Boolean).sort().join(' ');

async function indexMails() {
    const parCle = new Map();
    for (const u of await pgDb.all('SELECT key, email FROM hub_parc.usagers WHERE email IS NOT NULL').catch(() => [])) parCle.set(`k:${String(u.key).toLowerCase()}`, u.email);
    try {
        for (const c of await comptesAdBruts()) {
            if (!c.mail) continue;
            if (c.sAMAccountName) parCle.set(`s:${String(c.sAMAccountName).toLowerCase()}`, c.mail);
            if (c.displayName) parCle.set(`n:${cleNom(c.displayName)}`, c.mail);
            if (c.sn && c.givenName) parCle.set(`n:${cleNom(`${c.sn} ${c.givenName}`)}`, c.mail);
        }
    } catch { /* AD indisponible : table du hub et déduction seulement */ }
    return parCle;
}

function mailDe(index, ...valeurs) {
    const { deriveEmailFromUsager } = require('../../shared/ad_helper');
    for (const v of valeurs.filter(Boolean)) {
        const s = String(v).trim();
        const m = index.get(`k:${s.toLowerCase()}`) || (s.includes('@') ? index.get(`s:${s.split('@')[0].toLowerCase()}`) : index.get(`s:${s.toLowerCase()}`))
            || index.get(`n:${cleNom(s)}`);
        if (m) return m;
    }
    for (const v of valeurs.filter(Boolean)) { const d = deriveEmailFromUsager(v); if (d) return d; }
    return null;
}

async function postesNuit(si) {
    const base = { id: 'postes_nuit', libelle: 'Postes allumés hors horaires', source: 'studio_irs' };
    try {
        const d = await si.lire();
        const h = heureParis();
        const parc = d.hotes.filter((x) => !si.estServeur(x));
        const allumes = parc.filter((x) => x.status === 'online');
        const ecoles = allumes.filter((x) => /ecole/i.test(x.tenant_name || '')).length;
        if (h.ouvre) {
            return { ...base, feu: 'vert', resume: `Heures ouvrées · ${allumes.length} postes allumés · relevé hors horaires à partir de ${HEURE_FIN} h`,
                donnees_du: d.lu_le, details: { heures_ouvrees: true, postes_allumes: allumes.length, parc_total: parc.length, ville: allumes.length - ecoles, ecoles,
                    _pourquoi: [] } };
        }
        const [a, mails, derniers] = await Promise.all([attributions(), indexMails(),
            si.derniersUtilisateurs ? si.derniersUtilisateurs(allumes.map((x) => x.id)).catch(() => new Map()) : new Map()]);
        const liste = allumes.map((x) => {
            const k = String(x.hostname || '').toUpperCase();
            const g = a.parNom.get(k) || a.parNom.get(k.split('.')[0]) || {};
            const du = derniers.get(x.id);
            // Pas de feu par poste : un poste allumé n'est pas en défaut à lui seul ; le feu suit la part du parc.
            return { nom: x.hostname, groupe: /ecole/i.test(x.tenant_name || '') ? 'Écoles' : 'Ville', usager: g.usager || 'sans usager GLPI', lieu: g.lieu || null,
                email: g.usager ? mailDe(mails, g.usager, g.contact) : null,
                // Dernier utilisateur ouvert sur le poste (inventaire Studio IRS), pas forcément une session encore ouverte.
                dernier_utilisateur: du?.username || null, collecte_le: dateParis(du?.collecte_le || du?.vu_le) };
        }).sort((p, q) => q.groupe.localeCompare(p.groupe) || String(p.nom).localeCompare(String(q.nom)));
        const pctParc = parc.length ? Math.round((liste.length / parc.length) * 1000) / 10 : 0;
        const feu = pctParc >= NUIT_ROUGE_PCT ? 'rouge' : pctParc >= NUIT_ORANGE_PCT ? 'orange' : 'vert';
        return { ...base, feu, resume: `${liste.length} postes allumés ${h.weekend ? 'le week-end' : `après ${HEURE_FIN} h`}, ${String(pctParc).replace('.', ',')} % du parc (${liste.length - ecoles} Ville, ${ecoles} Écoles) · ${liste.filter((x) => x.usager === 'sans usager GLPI').length} sans usager GLPI`,
            donnees_du: d.lu_le,
            details: { heures_ouvrees: false, postes_allumes: liste.length, parc_total: parc.length, pct_parc: pctParc, ville: liste.length - ecoles, ecoles, sans_usager: liste.filter((x) => x.usager === 'sans usager GLPI').length,
                source_attribution: a.source, postes_allumes_liste: liste,
                _pourquoi: feu === 'vert' ? [] : [`${liste.length} postes allumés hors des heures ouvrées (${HEURE_DEBUT} h – ${HEURE_FIN} h en semaine), soit ${pctParc} % du parc : seuil ${feu === 'rouge' ? `rouge de ${NUIT_ROUGE_PCT}` : `orange de ${NUIT_ORANGE_PCT}`} % atteint`] } };
    } catch (e) {
        console.warn('[supext] postes hors horaires :', e.message);
        return { ...base, feu: 'gris', resume: 'État inconnu : Studio IRS ne répond pas au DSIHUB.', donnees_du: null, details: { source: 'indisponible' } };
    }
}

// ══════════════════════════════ Comptes AD ════════════════════════════════
const AD_INACTIF_J = 90, AD_VERR_ORANGE = 30, AD_VERR_ROUGE = 100;
const filetime = (v) => { const n = Number(v); return n > 0 ? new Date(n / 10000 - 11644473600000) : null; };

function lireComptesAd(cfg) {
    return new Promise((resolve, reject) => {
        const out = [];
        const client = ldap.createClient({ url: `ldap://${cfg.host}:${cfg.port || 389}`, connectTimeout: 10000, timeout: 60000 });
        let fini = false;
        const fin = (err) => { if (fini) return; fini = true; clearTimeout(garde); try { client.destroy(); } catch { /* */ } err ? reject(err) : resolve(out); };
        const garde = setTimeout(() => fin(new Error('délai LDAP dépassé')), 3 * 60000);
        client.on('error', fin);
        client.bind(cfg.bind_dn, cfg.bind_password, (e) => {
            if (e) return fin(e);
            client.search(cfg.base_dn, { scope: 'sub', filter: '(&(objectCategory=person)(objectClass=user))', paged: { pageSize: 500, pagePause: false },
                attributes: ['sAMAccountName', 'mail', 'displayName', 'sn', 'givenName', 'userAccountControl', 'lockoutTime', 'lastLogonTimestamp', 'adminCount', 'whenCreated', 'pwdLastSet'] }, (e2, r) => {
                if (e2) return fin(e2);
                r.on('searchEntry', (en) => { const c = flattenLDAPEntry(en); if (c) out.push(c); });
                r.on('error', (x) => (x && x.name === 'SizeLimitExceededError' ? fin() : fin(x)));
                r.on('end', () => fin());
            });
        });
    });
}

const comptesAdBruts = memo(10 * 60000, async () => {
    const db = getSqlite();
    const cfg = db ? await db.get('SELECT * FROM ad_settings WHERE id = 1') : null;
    if (!cfg || !cfg.host) throw new Error('Active Directory non configuré');
    return lireComptesAd(cfg);
});

async function comptesAd() {
    const base = { id: 'comptes_ad', libelle: 'Comptes Active Directory', source: 'active_directory' };
    try {
        const l = await comptesAdBruts();
        const now = Date.now();
        const quand = (c) => filetime(c.lastLogonTimestamp);
        const cree = (c) => { const m = /^(\d{4})(\d{2})(\d{2})/.exec(c.whenCreated || ''); return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}`) : 0; };
        const actifs = l.filter((c) => !((Number(c.userAccountControl) || 0) & 2));
        const inactif = (c) => { const t = quand(c); return t ? now - t > AD_INACTIF_J * JOUR : now - cree(c) > AD_INACTIF_J * JOUR; };
        const verr = actifs.filter((c) => { const t = filetime(c.lockoutTime); return t && now - t < JOUR; }).length;
        const priv = actifs.filter((c) => String(c.adminCount) === '1');
        const privInactifsListe = priv.filter(inactif).map((c) => {
            const t = quand(c);
            return { nom: c.sAMAccountName || '?', derniere_connexion: t ? t.toISOString().slice(0, 10) : 'jamais', feu: 'orange' };
        }).sort((a, b) => a.derniere_connexion.localeCompare(b.derniere_connexion));
        const privInactifs = privInactifsListe.length;
        const privSansExpiration = priv.filter((c) => (Number(c.userAccountControl) || 0) & 0x10000).length;
        const inactifs = actifs.filter(inactif).length;
        const feu = verr >= AD_VERR_ROUGE ? 'rouge' : verr >= AD_VERR_ORANGE || privInactifs ? 'orange' : 'vert';
        const pourquoi = [];
        if (verr >= AD_VERR_ORANGE) pourquoi.push(`${verr} comptes verrouillés en 24 h (seuil ${verr >= AD_VERR_ROUGE ? AD_VERR_ROUGE : AD_VERR_ORANGE}) : erreurs de mot de passe en série, possible attaque par pulvérisation de mots de passe`);
        if (privInactifs) pourquoi.push(`${privInactifs} compte(s) à privilèges actif(s) mais inutilisé(s) depuis plus de ${AD_INACTIF_J} jours, à désactiver s'ils ne servent plus : ${privInactifsListe.map((c) => `${c.nom} (${c.derniere_connexion === 'jamais' ? 'jamais connecté' : `dernière connexion ${c.derniere_connexion}`})`).join(', ')}`);
        return { ...base, feu, resume: `${actifs.length} comptes actifs · ${verr} verrouillé(s) en 24 h · ${priv.length} à privilèges (${privInactifs} inutilisé(s)) · ${inactifs} inactifs depuis ${AD_INACTIF_J} j`,
            donnees_du: new Date().toISOString(),
            details: { comptes_total: l.length, comptes_actifs: actifs.length, comptes_desactives: l.length - actifs.length, verrouilles_24h: verr,
                comptes_privilegies: priv.length, privilegies_inactifs: privInactifs, privilegies_mdp_sans_expiration: privSansExpiration,
                inactifs_90j: inactifs, privilegies_inactifs_liste: privInactifsListe, _pourquoi: pourquoi } };
    } catch (e) {
        console.warn('[supext] comptes AD :', e.message);
        return { ...base, feu: 'gris', resume: "État inconnu : l'Active Directory ne répond pas au DSIHUB.", donnees_du: null, details: { source: 'indisponible' } };
    }
}

async function indicateursKpi() {
    const si = require('./supext.si');
    // « Fraîcheur des sources » retirée du tableau de bord à la demande de la DSI (12/12/2026) ; fonction conservée.
    return Promise.all([certificats(), postesNuit(si), comptesAd()]);
}

module.exports = { indicateursKpi, IDS_KPI: ['certificats', 'postes_nuit', 'comptes_ad'], heureParis, _certificats: certificats, _fraicheur: fraicheur, _postesNuit: postesNuit, _comptesAd: comptesAd };
