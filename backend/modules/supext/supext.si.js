/**
 * Supervision externe — vue globale du SI, lue dans Studio IRS (API externe, lecture seule).
 *
 * Deux lectures, partagées par tous les indicateurs et gardées 15 s :
 *   - /dashboard/summary : compteurs de Studio IRS (sauvegardes, vSphere, Docker, bases,
 *     alertes, incidents, vulnérabilités, correctifs, conformité…) ;
 *   - /hosts : hôtes supervisés, pour séparer SERVEURS (Windows Server + Linux) et
 *     POSTES DE TRAVAIL (Windows 10/11) et compter ceux qui sont en ligne.
 *
 * Sécurité : en plus des compteurs, la liste des incidents critiques en cours (/incidents) et les
 * vulnérabilités critiques les plus répandues (/vuln), relues toutes les 60 s.
 *
 * Publiés : compteurs, noms des serveurs hors ligne et date de dernière vue — jamais d'IP,
 * d'adresse MAC, d'utilisateur ni de numéro de série. Les titres d'incident sont nettoyés : nom de
 * machine remplacé par « un serveur » / « un poste », identifiants entre crochets et détail retirés.
 */
const { pgDb } = require('../../shared/database');
const studioIrs = require('../../shared/studio_irs');

// 15 s : le tableau de bord doit refléter vite un changement dans Studio IRS (2 lectures par période).
const CACHE_MS = 15 * 1000;
const JOUR = 24 * 3600 * 1000;
let cache = null;
let enCours = null;

async function lire() {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache;
    if (!enCours) {
        enCours = (async () => {
            const row = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']);
            if (!row || row.enabled === false) throw new Error("Studio IRS n'est pas activé (Admin → API externes)");
            // Liste détaillée des bases : le compteur du résumé compte aussi les bases désactivées
            // dans Studio IRS (une base désactivée en échec y apparaît « down »). En cas d'échec, null.
            const bases = studioIrs.read(row, 'read/database/instances').catch((e) => {
                console.warn('[supext] Studio IRS read/database/instances illisible :', e.message);
                return null;
            });
            // NAS Synology et connecteurs (nom du NAS, dernière erreur de collecte). En cas d'échec, null.
            const facultatif = (path) => studioIrs.read(row, path).catch((e) => {
                console.warn(`[supext] Studio IRS ${path} illisible :`, e.message);
                return null;
            });
            const [resume, hotes, listes, instances, synology, connecteurs] = await Promise.all([studioIrs.read(row, 'dashboard/summary'), studioIrs.read(row, 'hosts'), lireListes(row), bases, facultatif('read/synology'), facultatif('read/connectors')]);
            const conteneurs = await facultatif('read/docker/containers');
            if (!resume || typeof resume !== 'object' || !Array.isArray(hotes)) throw new Error('Réponse inattendue de Studio IRS');
            const veeam = await lireVeeam(row, Array.isArray(connecteurs) ? connecteurs : []);
            const vsphere = await lireVsphere(row, Array.isArray(connecteurs) ? connecteurs : []);
            cache = { at: Date.now(), lu_le: new Date().toISOString(), resume, hotes, instances: Array.isArray(instances) ? instances : null,
                synology: Array.isArray(synology) ? synology : null, connecteurs: Array.isArray(connecteurs) ? connecteurs : [], veeam, vsphere,
                conteneurs: Array.isArray(conteneurs) ? conteneurs : null, ...listes };
            return cache;
        })().finally(() => { enCours = null; });
    }
    return enCours;
}

// Inventaire Veeam ONE (jobs, VM protégées, alarmes) : environ 200 Ko, relu toutes les 60 s ; null si illisible.
let veeamCache = null;
async function lireVeeam(row, connecteurs) {
    if (veeamCache && Date.now() - veeamCache.at < LISTES_MS) return veeamCache.data;
    const c = connecteurs.find((x) => x.type === 'veeamone' && x.enabled !== false);
    let data = null;
    if (c) {
        data = await studioIrs.read(row, `read/connectors/${c.id}/veeamone/inventory`).catch((e) => {
            console.warn('[supext] Studio IRS inventaire Veeam ONE illisible :', e.message);
            return null;
        });
    }
    veeamCache = { at: Date.now(), data: data && Array.isArray(data.jobs) ? data : null };
    return veeamCache.data;
}

// Inventaire vSphere (nœuds, clusters, datastores, VM) : relu toutes les 60 s ; null si illisible.
let vsphereCache = null;
async function lireVsphere(row, connecteurs) {
    if (vsphereCache && Date.now() - vsphereCache.at < LISTES_MS) return vsphereCache.data;
    const c = connecteurs.find((x) => x.type === 'vsphere' && x.enabled !== false);
    let data = null;
    if (c) {
        data = await studioIrs.read(row, `read/connectors/${c.id}/vsphere/inventory`).catch((e) => {
            console.warn('[supext] Studio IRS inventaire vSphere illisible :', e.message);
            return null;
        });
    }
    vsphereCache = { at: Date.now(), data: data && Array.isArray(data.hosts) ? data : null };
    return vsphereCache.data;
}

// Listes de sécurité : plus lourdes (jusqu'à 500 vulnérabilités), relues toutes les 60 s.
// En cas d'échec, les compteurs restent publiés sans les listes (null).
const LISTES_MS = 60 * 1000;
let listesCache = null;
async function lireListes(row) {
    if (listesCache && Date.now() - listesCache.at < LISTES_MS) return listesCache;
    const lire = (path, params) => studioIrs.read(row, path, params).catch((e) => {
        console.warn(`[supext] Studio IRS ${path} illisible :`, e.message);
        return null;
    });
    // « new » n'est pas dans l'énumération documentée mais Studio IRS l'utilise (incidents SIEM non pris en charge).
    const [ouverts, nouveaux, enCours, vulns] = await Promise.all([
        lire('incidents', { severity: 'critical', status: 'open', limit: 100 }),
        lire('incidents', { severity: 'critical', status: 'new', limit: 100 }),
        lire('incidents', { severity: 'critical', status: 'in_progress', limit: 100 }),
        lire('vuln', { severity: 'critical', status: 'open', limit: 500 }),
    ]);
    const incidents = [ouverts, nouveaux, enCours].every((l) => l === null) ? null
        : [ouverts, nouveaux, enCours].flatMap((l) => (Array.isArray(l) ? l : []));
    listesCache = { at: Date.now(), incidents, vulns: Array.isArray(vulns) ? vulns : null };
    return listesCache;
}

const ETAT_INCIDENT = { open: 'ouvert', new: 'nouveau', in_progress: 'en cours' };
const IP = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;

/** Titre d'incident publiable : sans détail (après « : »), sans [crochets], sans nom de machine ni IP. */
function titreIncident(i, hotesParId) {
    const h = hotesParId.get(i.host_id);
    let t = String(i.title || i.kind || 'Incident').split('\n')[0];
    const deuxPoints = t.indexOf(' : ');
    if (deuxPoints > 0) t = t.slice(0, deuxPoints);
    t = t.replace(/\[[^\]]*\]/g, '').replace(IP, 'une adresse');
    const quoi = h ? (estServeur(h) ? 'un serveur' : 'un poste') : 'un hôte';
    if (h?.hostname) t = t.split(h.hostname).join(quoi);
    t = t.replace(/ sur (?!un )\S+$/, ` sur ${quoi}`);
    return t.replace(/\s+/g, ' ').trim() || 'Incident critique';
}

const estServeur = (h) => h.os_family === 'linux' || /server/i.test(h.os_name || '');
const nb = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

function serveurs({ hotes, lu_le }) {
    const now = Date.now();
    const srv = hotes.filter(estServeur);
    const hors = srv.filter((h) => h.status !== 'online')
        .map((h) => ({ nom: h.hostname, os: /server/i.test(h.os_name || '') ? 'windows' : 'linux', derniere_vue: h.last_seen_at || null }))
        .sort((a, b) => String(b.derniere_vue).localeCompare(String(a.derniere_vue)));
    const recents = hors.filter((h) => h.derniere_vue && now - new Date(h.derniere_vue).getTime() < JOUR);
    const parOs = (os) => {
        const l = srv.filter((h) => (os === 'linux' ? h.os_family === 'linux' : h.os_family !== 'linux'));
        return { total: l.length, en_ligne: l.filter((h) => h.status === 'online').length };
    };
    // Rouge : un serveur est tombé dans les dernières 24 h (changement d'état). Un serveur arrêté
    // de plus longue date est un état stable (arrêté ou décommissionné) : information, pas un défaut.
    const feu = !srv.length ? 'gris' : recents.length ? 'rouge' : 'vert';
    const parts = [`${srv.length - hors.length}/${srv.length} serveurs en ligne`];
    if (recents.length) parts.push(`${recents.length} tombé(s) depuis moins de 24 h (${recents.map((h) => h.nom).join(', ')})`);
    const anciens = hors.length - recents.length;
    if (anciens) parts.push(`${anciens} arrêté(s) depuis plus de 24 h (information)`);
    return {
        id: 'serveurs', libelle: 'Serveurs', source: 'studio_irs', feu, resume: parts.join(' · '), donnees_du: lu_le,
        details: { total: srv.length, en_ligne: srv.length - hors.length, hors_ligne: hors.length, pct_en_ligne: pct(srv.length - hors.length, srv.length),
            windows: parOs('windows'), linux: parOs('linux'), serveurs_hors_ligne: hors,
            _pourquoi: recents.length ? [`Serveur(s) tombé(s) depuis moins de 24 h : ${recents.map((h) => h.nom).join(', ')}`] : [] },
    };
}

// Chiffres d'un ensemble de postes (parc entier, ville ou écoles).
function chiffresPostes(p) {
    const enLigne = p.filter((h) => h.status === 'online').length;
    return { total: p.length, en_ligne: enLigne, hors_ligne: p.length - enLigne, pct_en_ligne: pct(enLigne, p.length),
        windows_11: p.filter((h) => /windows 11/i.test(h.os_name || '')).length,
        windows_10: p.filter((h) => /windows 10/i.test(h.os_name || '')).length };
}

function postes({ hotes, lu_le }) {
    const p = hotes.filter((h) => !estServeur(h));
    const parcs = {};
    for (const h of p) {
        const k = h.tenant_name || 'Autre';
        parcs[k] = parcs[k] || { parc: k, total: 0, en_ligne: 0 };
        parcs[k].total++;
        if (h.status === 'online') parcs[k].en_ligne++;
    }
    // Parc des écoles (tenant Studio IRS « Ecoles ») et parc de la ville (tous les autres).
    const estEcole = (h) => /^[ée]coles?$/i.test(String(h.tenant_name || '').trim());
    const tout = chiffresPostes(p), ville = chiffresPostes(p.filter((h) => !estEcole(h))), ecoles = chiffresPostes(p.filter(estEcole));
    // Un poste éteint est normal (soir, week-end, congés) : le feu ne dépend pas du nombre en ligne.
    // Orange s'il reste des postes sous Windows 10 (fin de support Microsoft).
    const feu = !p.length ? 'gris' : tout.windows_10 ? 'orange' : 'vert';
    const parts = [`${tout.en_ligne}/${tout.total} postes allumés`];
    if (tout.windows_10) parts.push(`${tout.windows_10} encore sous Windows 10`);
    return {
        id: 'postes', libelle: 'Postes de travail', source: 'studio_irs', feu, resume: parts.join(' · '), donnees_du: lu_le,
        details: {
            ...tout, parcs: Object.values(parcs).sort((a, b) => b.total - a.total),
            _pourquoi: tout.windows_10 ? [`${tout.windows_10} poste(s) encore sous Windows 10, dont le support Microsoft est terminé (ville : ${ville.windows_10}, écoles : ${ecoles.windows_10})`] : [],
            // Séries d'historique par parc (masquées des tuiles : les tuiles suivent le parc choisi).
            ville_en_ligne: ville.en_ligne, ville_total: ville.total, ecoles_en_ligne: ecoles.en_ligne, ecoles_total: ecoles.total,
            // Choix de parc dans Supext : pilote les tuiles chiffrées et les courbes.
            _parcs: {
                choix: [
                    { id: 'total', libelle: 'Total', defaut: false, metric: '', kpis: tout },
                    { id: 'ville', libelle: 'Ville', defaut: true, metric: 'ville_en_ligne', kpis: ville },
                    { id: 'ecoles', libelle: 'Écoles', defaut: true, metric: 'ecoles_en_ligne', kpis: ecoles },
                ],
                pct: { pct_en_ligne: ['en_ligne', 'total'] },
                masquer: ['ville_en_ligne', 'ville_total', 'ecoles_en_ligne', 'ecoles_total'],
            },
        },
    };
}

// Sauvegardes : feu calculé sur Veeam ONE (jobs, VM protégées, alarmes). Le compteur « backups » du
// résumé Studio IRS (source inconnue, non détaillable par l'API) reste publié pour information.
const HEURE = 3600 * 1000;
const rpoHeures = (job) => {
    const m = /RPO\s*(\d+)\s*([HJ])/i.exec(job || '');
    return m ? Number(m[1]) * (m[2].toUpperCase() === 'J' ? 24 : 1) : 24;
};
function sauvegardes({ resume: r, veeam, lu_le }) {
    const ok = nb(r.backups?.success_24h), ko = nb(r.backups?.failed_24h);
    const base = { id: 'sauvegardes', libelle: 'Sauvegardes', source: 'studio_irs', donnees_du: lu_le };
    const irs = { irs_reussies_24h: ok, irs_echecs_24h: ko };
    if (!veeam) {
        // Repli : ancien calcul sur les compteurs du résumé.
        const vOk = nb(r.veeamone?.jobs_ok), vKo = nb(r.veeamone?.jobs_failed);
        const total = ok + ko;
        const feu = !total && !(vOk + vKo) ? 'gris' : vKo || (total && ko / total > 0.25) ? 'rouge' : ko ? 'orange' : 'vert';
        const parts = [`${ok}/${total} sauvegardes réussies sur 24 h`];
        if (ko) parts.push(`${ko} en échec`);
        if (vOk + vKo) parts.push(`Veeam : ${vOk}/${vOk + vKo} jobs OK`);
        return { ...base, feu, resume: parts.join(' · '),
            details: { reussies_24h: ok, echecs_24h: ko, pct_reussite_24h: pct(ok, total), veeam_jobs_ok: vOk, veeam_jobs_echec: vKo } };
    }
    const now = Date.now();
    const jobs = veeam.jobs || [];
    const jobsKo = jobs.filter((j) => /fail|error|échec/i.test(j.status || ''));
    const jobsAvert = jobs.filter((j) => /warn/i.test(j.status || ''));
    // VM en retard : dernière sauvegarde plus vieille que 2 × le RPO de son job (48 h au moins).
    // Rouge si la VM est dans un job « CRITIQUE » et que l'arrêt est récent (moins de 30 jours) ;
    // un arrêt plus ancien est un état installé (VM retirée, exclue ?) : orange, à régulariser.
    const vms = veeam.protected_vms || [];
    const enRetard = [];
    for (const v of vms) {
        const t = v.last_backup_at ? new Date(v.last_backup_at).getTime() : 0;
        const ageH = t ? (now - t) / HEURE : Infinity;
        if (ageH <= Math.max(48, 2 * rpoHeures(v.job_name))) continue;
        const critique = /CRITIQUE/i.test(v.job_name || '') && !/NONCRITIQUE/i.test(v.job_name || '');
        enRetard.push({ nom: v.name, job: v.job_name || null, derniere_sauvegarde: v.last_backup_at || null,
            feu: critique && ageH < 30 * 24 ? 'rouge' : 'orange', critique });
    }
    enRetard.sort((a, b) => String(a.derniere_sauvegarde).localeCompare(String(b.derniere_sauvegarde)));
    // Alarmes Veeam en erreur, non résolues, levées depuis moins de 7 jours.
    const alarmes = (veeam.alarms || [])
        .filter((a) => a.severity === 'error' && now - new Date(a.triggered_at).getTime() < 7 * 24 * HEURE)
        .map((a) => ({ nom: a.name, objet: a.object_type || null, levee_le: a.triggered_at || null, feu: 'orange' }));

    let feu = !jobs.length && !vms.length ? 'gris' : 'vert';
    if (jobsAvert.length || alarmes.length || enRetard.length) feu = 'orange';
    if (jobsKo.length || enRetard.some((v) => v.feu === 'rouge')) feu = 'rouge';
    const aJour = vms.length - enRetard.length;
    const parts = [`Veeam : ${jobs.length - jobsKo.length}/${jobs.length} jobs réussis`, `${aJour}/${vms.length} VM sauvegardées dans leur délai`];
    if (jobsKo.length) parts.push(`${jobsKo.length} job(s) en échec (${jobsKo.map((j) => j.name).join(', ')})`);
    if (enRetard.length) parts.push(`${enRetard.length} VM sans sauvegarde récente`);
    if (alarmes.length) parts.push(`${alarmes.length} alarme(s) Veeam en erreur`);
    return {
        ...base, feu, resume: parts.join(' · '),
        details: {
            veeam_jobs_total: jobs.length, veeam_jobs_ok: jobs.length - jobsKo.length, veeam_jobs_echec: jobsKo.length,
            vm_protegees: vms.length, vm_a_jour: aJour, vm_en_retard: enRetard.length,
            vm_sans_sauvegarde_recente: enRetard, alarmes_veeam: alarmes,
            jobs_en_echec: jobsKo.map((j) => ({ nom: j.name, etat: j.status, dernier_passage: j.last_run_at || null, feu: 'rouge' })),
            ...irs,
            _pourquoi: [
                ...jobsKo.map((j) => `Job Veeam en échec : ${j.name}`),
                ...enRetard.filter((v) => v.feu === 'rouge').map((v) => `VM d'un job critique plus sauvegardée : ${v.nom}`),
                ...jobsAvert.map((j) => `Job Veeam en avertissement : ${j.name}`),
                ...(enRetard.length ? [`${enRetard.length} VM sans sauvegarde depuis plus de 2 fois le délai de leur job (48 h au moins) : ${enRetard.slice(0, 6).map((v) => v.nom).join(', ')}${enRetard.length > 6 ? '…' : ''}`] : []),
                ...alarmes.map((a) => `Alarme Veeam en erreur : ${a.nom}`),
            ],
            _surcharge: { feu_base: !jobs.length && !vms.length ? 'gris' : jobsAvert.length ? 'orange' : 'vert',
                pourquoi_base: jobsAvert.map((j) => `Job Veeam en avertissement : ${j.name}`),
                listes: ['vm_sans_sauvegarde_recente', 'alarmes_veeam', 'jobs_en_echec'] },
        },
    };
}

/** Conteneurs du dernier relevé de chaque hôte : un conteneur recréé laisse dans Studio IRS une ligne
 *  « fantôme » (ancien identifiant, plus jamais revue) qu'il ne faut pas compter ; par nom, le plus récent. */
function conteneursActuels(liste) {
    if (!Array.isArray(liste)) return null;
    const t = (c) => Date.parse(c.last_seen_at || c.updated_at || '') || 0;
    const dernier = new Map();
    for (const c of liste) dernier.set(c.host_id ?? c.hostname, Math.max(dernier.get(c.host_id ?? c.hostname) || 0, t(c)));
    const parNom = new Map();
    for (const c of liste) {
        const max = dernier.get(c.host_id ?? c.hostname) || 0;
        if (max && t(c) < max - 15 * 60000) continue;
        const k = `${c.host_id ?? c.hostname}/${c.name}`;
        if (!parNom.has(k) || t(c) > t(parNom.get(k))) parNom.set(k, c);
    }
    return [...parNom.values()];
}

function virtualisation({ resume: r, lu_le, conteneurs }) {
    const vms = nb(r.vsphere?.vms_total), off = nb(r.vsphere?.vms_off);
    const ct = nb(r.docker?.total), run = nb(r.docker?.running), stop = nb(r.docker?.stopped);
    const actuels = conteneursActuels(conteneurs);
    const malades = actuels ? actuels.filter((c) => c.health === 'unhealthy' || /\(unhealthy\)/.test(c.status || ''))
        .map((c) => ({ nom: c.name, hote: c.hostname || null, etat: c.status || 'unhealthy', feu: 'orange' })) : null;
    // La liste (fantômes écartés) fait foi ; à défaut, le compteur du résumé Studio IRS.
    const ko = malades ? malades.length : nb(r.docker?.unhealthy);
    // Une VM ou un conteneur arrêté peut l'être volontairement : seuls les conteneurs « unhealthy » colorent.
    const feu = !vms && !ct ? 'gris' : ko ? 'orange' : 'vert';
    const parts = [`${vms - off}/${vms} VM allumées`, `${run}/${ct} conteneurs actifs`];
    if (ko) parts.push(`${ko} conteneur(s) en mauvaise santé`);
    return {
        id: 'virtualisation', libelle: 'Virtualisation et conteneurs', source: 'studio_irs', feu, resume: parts.join(' · '), donnees_du: lu_le,
        details: { vm_total: vms, vm_allumees: vms - off, vm_eteintes: off, conteneurs_total: ct, conteneurs_actifs: run, conteneurs_arretes: stop, conteneurs_en_mauvaise_sante: ko,
            ...(malades ? { conteneurs_en_mauvaise_sante_liste: malades } : {}),
            _pourquoi: ko ? [`${ko} conteneur(s) Docker en mauvaise santé (contrôle de santé « unhealthy »)${malades?.length ? ' : ' + malades.map((c) => `${c.nom} sur ${c.hote}`).join(', ') : ''}`] : [] },
    };
}

function basesDeDonnees({ resume: r, instances, lu_le }) {
    const base = { id: 'bases_de_donnees', libelle: 'Bases de données', source: 'studio_irs', donnees_du: lu_le };
    if (!instances) {
        // Repli sur le compteur du résumé (qui compte aussi les bases désactivées).
        const t = nb(r.databases?.total), down = nb(r.databases?.down);
        return { ...base, feu: !t ? 'gris' : down ? 'rouge' : 'vert',
            resume: `${t - down}/${t} bases joignables${down ? ` · ${down} injoignable(s)` : ''}`,
            details: { total: t, joignables: t - down, injoignables: down } };
    }
    // Une base désactivée dans Studio IRS n'est plus surveillée : elle n'est ni comptée ni en défaut.
    const actives = instances.filter((i) => i.enabled !== false);
    const desactivees = instances.length - actives.length;
    const ko = actives.filter((i) => i.up !== true)
        .map((i) => ({ nom: i.name, type: i.type || null, feu: 'rouge', derniere_mesure: i.collected_at || null }));
    const t = actives.length;
    const parts = [`${t - ko.length}/${t} bases joignables`];
    if (ko.length) parts.push(`${ko.length} injoignable(s) (${ko.map((b) => b.nom).join(', ')})`);
    if (desactivees) parts.push(`${desactivees} désactivée(s) dans Studio IRS (non surveillée(s))`);
    return { ...base, feu: !t ? 'gris' : ko.length ? 'rouge' : 'vert', resume: parts.join(' · '),
        details: { total: t, joignables: t - ko.length, injoignables: ko.length, desactivees, bases_injoignables: ko } };
}

// ── NAS Synology ───────────────────────────────────────────────────────────
// Studio IRS met un NAS « critical » dès qu'un disque a des erreurs de lecture irrécupérables
// (unc_errors), compteur cumulé depuis la mise en service, même quand DSM juge le disque normal.
// Pour ne pas afficher de rouge permanent, ces compteurs ne colorent qu'au-delà d'un seuil.
const NAS_ORANGE_PCT = parseFloat(process.env.SUPEXT_NAS_ORANGE_PCT) || 85;      // volume plein à… → orange
const NAS_ROUGE_PCT = parseFloat(process.env.SUPEXT_NAS_ROUGE_PCT) || 95;        // volume plein à… → rouge
const NAS_UNC_ORANGE = parseInt(process.env.SUPEXT_NAS_UNC_ORANGE, 10) || 100;   // erreurs de lecture sur un disque → orange
const NAS_RELEVE_MAX_MS = 60 * 60 * 1000;                                       // relevé plus vieux : NAS non relevé
const RANG = { vert: 0, gris: 1, orange: 2, rouge: 3 };
const pire = (a, b) => (RANG[b] > RANG[a] ? b : a);
const IP_OU_URL = /(https?:\/\/)?\b\d{1,3}(?:\.\d{1,3}){3}(:\d+)?\S*/g;

function unNas(n, connecteur, now) {
    const nom = connecteur?.name || n.hostname || 'NAS';
    const releve = n.collected_at && !String(n.collected_at).startsWith('0001') ? n.collected_at : null;
    const frais = releve && now - new Date(releve).getTime() < NAS_RELEVE_MAX_MS;
    const volumes = (n.volumes || []).map((v) => ({
        nom: v.display_name || v.volume_id, etat: v.status || null,
        pct: v.total_bytes ? Math.round((v.used_bytes / v.total_bytes) * 1000) / 10 : null,
    }));
    const disques = n.disks || [];
    const disquesKo = disques.filter((d) => (d.status && d.status !== 'normal') || (d.smart_status && !['normal', 'ok'].includes(d.smart_status)));
    const erreursLecture = disques.reduce((t, d) => t + (Number(d.unc_errors) || 0), 0);
    const pireDisque = disques.reduce((m, d) => Math.max(m, Number(d.unc_errors) || 0), 0);
    const pctMax = volumes.reduce((m, v) => Math.max(m, v.pct ?? 0), 0);

    let feu = 'vert';
    const motifs = [];
    if (!frais) {
        // Studio IRS ne lit plus ce NAS : défaut de supervision, pas forcément panne du NAS.
        feu = 'orange';
        const err = connecteur?.last_error ? String(connecteur.last_error) : '';
        motifs.push(releve ? `non relevé depuis le ${releve.slice(0, 10)}` : 'jamais relevé par Studio IRS');
        if (err) motifs.push(/auth/i.test(err) && /400|login/i.test(err) ? 'connexion refusée (identifiants)' : /deadline|timeout/i.test(err) ? 'ne répond pas' : 'erreur de connexion');
    }
    // Volumes d'un NAS non relevé : date inconnue, cités pour information sans colorer.
    if (!frais && volumes.length) motifs.push(`dernier remplissage connu ${pctMax} %`);
    for (const v of frais ? volumes : []) {
        if (v.etat && !['normal', 'attention'].includes(v.etat)) { feu = pire(feu, 'rouge'); motifs.push(`volume ${v.nom} ${v.etat}`); }
        else if (v.etat === 'attention') { feu = pire(feu, 'orange'); motifs.push(`volume ${v.nom} à surveiller`); }
        if (v.pct >= NAS_ROUGE_PCT) { feu = pire(feu, 'rouge'); motifs.push(`volume ${v.nom} plein à ${v.pct} %`); }
        else if (v.pct >= NAS_ORANGE_PCT) { feu = pire(feu, 'orange'); motifs.push(`volume ${v.nom} plein à ${v.pct} %`); }
    }
    if (frais && disquesKo.length) { feu = pire(feu, 'rouge'); motifs.push(`${disquesKo.length} disque(s) en défaut`); }
    if (frais && pireDisque >= NAS_UNC_ORANGE) { feu = pire(feu, 'orange'); motifs.push(`un disque cumule ${pireDisque} erreurs de lecture`); }
    // Publié : nom du NAS, modèle, remplissage, nombre de disques — jamais d'adresse IP ni de numéro de série.
    return {
        nom, modele: n.model || null, feu, etat: motifs.join(', ') || 'normal',
        remplissage_pct: volumes.length ? pctMax : null, disques: disques.length || null,
        erreurs_lecture: erreursLecture, derniere_mesure: releve,
    };
}

function nas({ synology, connecteurs, lu_le }) {
    const base = { id: 'nas', libelle: 'NAS (stockage)', source: 'studio_irs', donnees_du: lu_le };
    if (!synology) return { ...base, feu: 'gris', resume: 'État inconnu : la liste des NAS de Studio IRS est illisible.', details: { source: 'indisponible' } };
    const parId = new Map(connecteurs.map((c) => [c.id, c]));
    const now = Date.now();
    const liste = synology
        .filter((n) => parId.get(n.connector_id)?.enabled !== false)
        .map((n) => unNas(n, parId.get(n.connector_id), now))
        .sort((a, b) => RANG[b.feu] - RANG[a.feu] || a.nom.localeCompare(b.nom, 'fr'));
    if (!liste.length) return { ...base, feu: 'gris', resume: 'Aucun NAS supervisé dans Studio IRS.', details: { nas_total: 0, nas: [] } };
    const n = (f) => liste.filter((x) => x.feu === f);
    const feu = liste.reduce((f, x) => pire(f, x.feu), 'vert');
    const parts = [`${n('vert').length}/${liste.length} NAS sans anomalie`];
    if (n('rouge').length) parts.push(`${n('rouge').length} en défaut (${n('rouge').map((x) => x.nom).join(', ')})`);
    if (n('orange').length) parts.push(`${n('orange').length} à surveiller (${n('orange').map((x) => x.nom).join(', ')})`);
    return {
        ...base, feu, resume: parts.join(' · '),
        details: { nas_total: liste.length, nas_ok: n('vert').length, nas_a_surveiller: n('orange').length, nas_en_defaut: n('rouge').length, nas: liste,
            _surcharge: { feu_base: 'vert', listes: ['nas'] } },
    };
}

// Faux positifs connus des règles SIEM de Studio IRS :
// - « suppressions ou renommages en rafale » sur des fichiers temporaires d'Outlook (~xxx.pst.tmp,
//   .ost.tmp) : Outlook les crée puis les efface en compactant une archive PST sur un partage.
const FAUX_POSITIFS = [
    (i) => /suppressions ou renommages en rafale/i.test(i.title || '') && /\.(pst|ost)\.tmp/i.test(i.title || ''),
];
const fauxPositif = (i) => FAUX_POSITIFS.some((f) => f(i));

function securite({ resume: r, lu_le, hotes, incidents, vulns }) {
    const d = {
        alertes_actives: nb(r.alerts?.firing), alertes_critiques: nb(r.alerts?.critical), alertes_avertissement: nb(r.alerts?.warning),
        incidents_ouverts: nb(r.incidents?.open), incidents_critiques: nb(r.incidents?.critical), incidents_soc_ouverts: nb(r.soc?.open_incidents),
        vulnerabilites_critiques: nb(r.vuln?.critical), vulnerabilites_elevees: nb(r.vuln?.high),
        hotes_a_mettre_a_jour: nb(r.patches?.hosts_with_updates), correctifs_en_attente: nb(r.patches?.total_updates),
        score_conformite: Math.round(nb(r.compliance?.avg_score) * 10) / 10, hotes_evalues: nb(r.compliance?.hosts_assessed),
        anomalies_comportement_24h: nb(r.ueba?.anomalies_24h), anomalies_critiques: nb(r.ueba?.critical),
        evenements_siem_critiques: nb(r.siem?.events_critical),
        sla_total: nb(r.sla?.total), sla_en_depassement: nb(r.sla?.breach),
    };
    // Listes (null si Studio IRS ne les a pas fournies) : 20 incidents les plus récents, 10 CVE les plus répandues.
    if (incidents) {
        // Studio IRS range aussi dans ses incidents critiques des alertes d'exploitation (RAM, swap, OOM,
        // erreurs réseau : kind « exploitation ») et des faux positifs connus : seuls les vrais incidents
        // de sécurité comptent ici ; les autres restent chiffrés pour information.
        const techniques = incidents.filter((i) => i.kind && i.kind !== 'security');
        const fauxPositifs = incidents.filter((i) => !techniques.includes(i) && fauxPositif(i));
        incidents = incidents.filter((i) => !techniques.includes(i) && !fauxPositifs.includes(i));
        d.incidents_critiques_studio_irs = d.incidents_critiques;
        d.incidents_critiques = incidents.length;
        d.alertes_techniques_ecartees = techniques.length;
        d.faux_positifs_ecartes = fauxPositifs.length;
        const parId = new Map(hotes.map((h) => [h.id, h]));
        d.incidents_critiques_liste = incidents
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
            .slice(0, 20)
            .map((i) => ({ ref: i.id, nom: titreIncident(i, parId), feu: 'rouge', etat: ETAT_INCIDENT[i.status] || i.status,
                ouvert_le: i.created_at || null, source: i.source === 'siem_event' ? 'SIEM' : i.source === 'alert' ? 'alerte' : i.source || null }));
    }
    if (vulns) {
        const parCve = new Map();
        for (const v of vulns) {
            const e = parCve.get(v.cve_id) || { nom: v.cve_id, logiciel: v.package_name || null, cvss: v.cvss_score ?? null, exploitee: !!v.is_kev, hotes: new Set() };
            e.hotes.add(v.host_id);
            parCve.set(v.cve_id, e);
        }
        d.vulnerabilites_critiques_top = [...parCve.values()]
            .sort((a, b) => b.hotes.size - a.hotes.size || (b.cvss || 0) - (a.cvss || 0))
            .slice(0, 10)
            .map(({ hotes: hs, ...e }) => ({ ...e, nombre_hotes: hs.size, feu: 'rouge' }));
    }
    // Rouge : incident critique ouvert ou événement SIEM critique. Orange : alerte critique active.
    const feu = d.incidents_critiques || d.evenements_siem_critiques ? 'rouge' : d.alertes_critiques ? 'orange' : 'vert';
    // Pour les faux positifs déclarés dans Supext : feu hors incidents, et liste qui le pilote.
    if (incidents) d._surcharge = { feu_base: d.evenements_siem_critiques ? 'rouge' : d.alertes_critiques ? 'orange' : 'vert', listes: ['incidents_critiques_liste'],
        pourquoi_base: [...(d.evenements_siem_critiques ? [`${d.evenements_siem_critiques} événement(s) SIEM critique(s)`] : []),
            ...(d.alertes_critiques ? [`${d.alertes_critiques} alerte(s) critique(s) active(s) dans Studio IRS`] : [])] };
    const parts = [];
    if (d.incidents_critiques) parts.push(`${d.incidents_critiques} incident(s) de sécurité critique(s)`);
    d._pourquoi = [
        ...(d.incidents_critiques ? [`${d.incidents_critiques} incident(s) de sécurité critique(s) non clos dans Studio IRS${d.incidents_critiques_liste ? ' : ' + d.incidents_critiques_liste.map((i) => i.nom).join(' ; ') : ''}`] : []),
        ...(d.evenements_siem_critiques ? [`${d.evenements_siem_critiques} événement(s) SIEM critique(s)`] : []),
        ...(!d.incidents_critiques && !d.evenements_siem_critiques && d.alertes_critiques ? [`${d.alertes_critiques} alerte(s) critique(s) active(s) dans Studio IRS`] : []),
    ];
    parts.push(`${d.alertes_critiques} alertes critiques`, `${d.vulnerabilites_critiques} vulnérabilités critiques`, `conformité ${d.score_conformite} %`);
    return { id: 'securite', libelle: 'Sécurité', source: 'studio_irs', feu, resume: parts.join(' · '), donnees_du: lu_le, details: d };
}

// Hyperviseur (vSphere / VxRail) : nœuds, clusters, charge, datastores.
// Rouge : nœud déconnecté ou éteint, datastore plein (≥ 95 %). Orange : nœud chargé (CPU ou RAM ≥ 90 %),
// datastore ≥ 85 %, HA ou DRS désactivé, cluster qui ne tient plus la perte d'un nœud (RAM), relevé ancien.
const HYP_CHARGE_PCT = Number(process.env.SUPEXT_HYP_CHARGE_PCT) || 90;
const HYP_DS_ORANGE = Number(process.env.SUPEXT_HYP_DS_ORANGE) || 85;
const HYP_DS_ROUGE = Number(process.env.SUPEXT_HYP_DS_ROUGE) || 95;
const court = (n) => String(n || '').split('.')[0];
function hyperviseur({ vsphere: v, lu_le }) {
    const base = { id: 'hyperviseur', libelle: 'Hyperviseur', source: 'studio_irs', donnees_du: lu_le };
    if (!v) return { ...base, feu: 'gris', resume: "État inconnu : l'inventaire vSphere de Studio IRS est illisible.", details: { source: 'indisponible' } };
    const pq = [];
    let feu = 'vert';
    const monte = (f, raison) => { feu = pire(feu, f); pq.push(raison); };
    const noeuds = v.hosts.map((h) => {
        const cpu = h.cpu_cores && h.cpu_mhz ? pct(h.cpu_usage_mhz, h.cpu_cores * h.cpu_mhz) : null;
        const ram = h.memory_mb ? pct(h.memory_usage_mb, h.memory_mb) : null;
        let f = 'vert'; const motifs = [];
        if (h.connection_state !== 'connected') { f = 'rouge'; motifs.push(`nœud ${h.connection_state || 'déconnecté'}`); }
        else if (h.power_state && h.power_state !== 'powered_on') { f = 'rouge'; motifs.push(`nœud ${h.power_state}`); }
        if (cpu >= HYP_CHARGE_PCT) { f = pire(f, 'orange'); motifs.push(`CPU à ${cpu} %`); }
        if (ram >= HYP_CHARGE_PCT) { f = pire(f, 'orange'); motifs.push(`RAM à ${ram} %`); }
        return { nom: court(h.name), modele: h.model || null, cluster: h.cluster || 'hors cluster (témoin)', feu: f,
            etat: motifs.join(', ') || 'normal', cpu_pct: cpu, ram_pct: ram,
            cpu_coeurs: h.cpu_cores || null, cpu_ghz: h.cpu_cores && h.cpu_mhz ? Math.round(h.cpu_cores * h.cpu_mhz / 100) / 10 : null,
            ram_utilisee_go: Math.round((h.memory_usage_mb || 0) / 1024), ram_go: Math.round((h.memory_mb || 0) / 1024),
            vm: (v.vms || []).filter((x) => x.host === h.name && x.power_state === 'powered_on').length,
            derniere_mesure: h.synced_at || null };
    }).sort((a, b) => RANG[b.feu] - RANG[a.feu] || a.nom.localeCompare(b.nom, 'fr'));
    for (const n of noeuds.filter((x) => x.feu !== 'vert')) monte(n.feu, `${n.nom} : ${n.etat}`);
    const datastores = (v.datastores || []).map((d) => {
        const p = d.capacity_gb ? pct(d.capacity_gb - d.free_gb, d.capacity_gb) : null;
        const f = p >= HYP_DS_ROUGE ? 'rouge' : p >= HYP_DS_ORANGE ? 'orange' : 'vert';
        return { nom: d.name, type: d.ds_type || null, capacite_to: Math.round((d.capacity_gb || 0) / 102.4) / 10, remplissage_pct: p, feu: f };
    }).sort((a, b) => b.capacite_to - a.capacite_to);
    for (const d of datastores.filter((x) => x.feu !== 'vert')) monte(d.feu, `datastore ${d.nom} plein à ${d.remplissage_pct} %`);
    // Par cluster : HA, DRS, et marge pour perdre un nœud (la RAM utilisée doit tenir sur les autres nœuds).
    const clusters = (v.clusters || []).map((c) => {
        const hs = v.hosts.filter((h) => h.cluster === c.name && h.connection_state === 'connected');
        const totale = hs.reduce((s, h) => s + (h.memory_mb || 0), 0), utilisee = hs.reduce((s, h) => s + (h.memory_usage_mb || 0), 0);
        const plusGros = Math.max(0, ...hs.map((h) => h.memory_mb || 0));
        const margeGo = Math.round((totale - plusGros - utilisee) / 1024);
        const cpuTot = hs.reduce((s, h) => s + (h.cpu_cores || 0) * (h.cpu_mhz || 0), 0), cpuUt = hs.reduce((s, h) => s + (h.cpu_usage_mhz || 0), 0);
        let f = 'vert'; const motifs = [];
        if (c.ha_enabled === false) { f = 'orange'; motifs.push('HA désactivée'); }
        if (c.drs_enabled === false) { f = 'orange'; motifs.push('DRS désactivé'); }
        if (hs.length > 1 && margeGo < 0) { f = 'orange'; motifs.push(`ne tient plus la perte d'un nœud (il manque ${-margeGo} Go de RAM)`); }
        return { nom: c.name, noeuds: c.num_hosts ?? hs.length, ha: c.ha_enabled !== false, drs: c.drs_enabled !== false,
            cpu_pct: pct(cpuUt, cpuTot), ram_pct: pct(utilisee, totale), marge_perte_noeud_go: margeGo, feu: f, etat: motifs.join(', ') || 'normal' };
    });
    for (const c of clusters.filter((x) => x.feu !== 'vert')) monte(c.feu, `cluster ${c.nom} : ${c.etat}`);
    const releve = v.hosts.map((h) => h.synced_at).filter(Boolean).sort().pop();
    if (!releve || Date.now() - new Date(releve).getTime() > 3600 * 1000) monte('orange', `inventaire vSphere non relevé depuis ${releve ? String(releve).slice(0, 16).replace('T', ' ') : 'toujours'}`);
    const vms = v.vms || [], allumees = vms.filter((x) => x.power_state === 'powered_on').length;
    const snaps = vms.filter((x) => x.snapshot_count > 0).length;
    const ok = noeuds.filter((n) => n.feu !== 'rouge').length;
    const c0 = clusters[0];
    const vsan = datastores.find((d) => /vsan/i.test(d.type || ''));
    const parts = [`${ok}/${noeuds.length} nœuds opérationnels`];
    if (c0) parts.push(`cluster ${c0.ha ? 'HA' : 'sans HA'}${c0.drs ? ' + DRS' : ''} · CPU ${c0.cpu_pct} % · RAM ${c0.ram_pct} %`);
    if (vsan) parts.push(`vSAN ${vsan.remplissage_pct} %`);
    parts.push(`${allumees}/${vms.length} VM allumées`);
    return {
        ...base, feu, resume: parts.join(' · '), donnees_du: releve || lu_le,
        details: {
            noeuds_total: noeuds.length, noeuds_operationnels: ok, clusters_total: clusters.length,
            cpu_cluster_pct: c0?.cpu_pct ?? null, ram_cluster_pct: c0?.ram_pct ?? null, marge_perte_noeud_go: c0?.marge_perte_noeud_go ?? null,
            vsan_pct: vsan?.remplissage_pct ?? null, vm_total: vms.length, vm_allumees: allumees, vm_eteintes: vms.length - allumees,
            vm_avec_snapshot: snaps, noeuds, clusters, datastores, _pourquoi: pq,
        },
    };
}

const CALCULS = { serveurs, postes, sauvegardes, virtualisation, hyperviseur, bases_de_donnees: basesDeDonnees, nas, securite };
const LIBELLES = { serveurs: 'Serveurs', postes: 'Postes de travail', sauvegardes: 'Sauvegardes', virtualisation: 'Virtualisation et conteneurs', hyperviseur: 'Hyperviseur', bases_de_donnees: 'Bases de données', nas: 'NAS (stockage)', securite: 'Sécurité' };

/** Indicateurs de la vue globale ; tous gris si Studio IRS ne répond pas. */
async function indicateursSi() {
    try {
        const d = await lire();
        return Object.values(CALCULS).map((f) => f(d));
    } catch (e) {
        console.warn('[supext] Studio IRS (vue globale) indisponible :', e.message);
        return Object.entries(LIBELLES).map(([id, libelle]) => ({
            id, libelle, source: 'studio_irs', feu: 'gris', resume: 'État inconnu : Studio IRS ne répond pas au DSIHUB.', donnees_du: null, details: { source: 'indisponible' },
        }));
    }
}

// ── Dernier utilisateur connecté d'un poste, d'après l'inventaire de l'agent Studio IRS
// (hosts/{id}/hardware → inventory.last_logon). L'agent ne refait cet inventaire que toutes les quelques heures :
// c'est le DERNIER utilisateur ouvert sur le poste, pas forcément une session encore ouverte. Cache 30 min par poste ;
// les postes pas encore lus le sont en tâche de fond (au plus 4 s d'attente par relevé, 8 lectures à la fois).
const DERNIER_UTILISATEUR_MS = 30 * 60 * 1000;
const dernierUtilisateurCache = new Map(); // id d'hôte → { at, v: { username, collecte_le, vu_le } | null }
let lecturesUtilisateurs = null;

async function lireDerniersUtilisateurs(ids) {
    const row = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['studio_irs']);
    if (!row || row.enabled === false) return;
    for (let i = 0; i < ids.length; i += 8) {
        await Promise.all(ids.slice(i, i + 8).map(async (id) => {
            try {
                const hw = await studioIrs.read(row, `hosts/${id}/hardware`);
                const l = hw?.inventory?.last_logon || {};
                dernierUtilisateurCache.set(id, { at: Date.now(), v: l.username ? { username: String(l.username), collecte_le: hw.collected_at || null, vu_le: l.last_seen || null } : null });
            } catch { dernierUtilisateurCache.set(id, { at: Date.now(), v: null }); }
        }));
    }
}

/** Map id d'hôte → { username, collecte_le, vu_le } (ou null) pour les hôtes demandés, depuis le cache. */
async function derniersUtilisateurs(ids, attenteMs = 4000) {
    const aLire = ids.filter((id) => { const c = dernierUtilisateurCache.get(id); return !c || Date.now() - c.at > DERNIER_UTILISATEUR_MS; });
    if (aLire.length && !lecturesUtilisateurs) {
        lecturesUtilisateurs = lireDerniersUtilisateurs(aLire).catch((e) => console.warn('[supext] derniers utilisateurs Studio IRS :', e.message))
            .finally(() => { lecturesUtilisateurs = null; });
    }
    if (lecturesUtilisateurs) await Promise.race([lecturesUtilisateurs, new Promise((r) => setTimeout(r, attenteMs))]);
    return new Map(ids.map((id) => [id, dernierUtilisateurCache.get(id)?.v ?? null]));
}

module.exports = { indicateursSi, IDS_SI: Object.keys(CALCULS), lire, estServeur, derniersUtilisateurs };
