/**
 * Supervision externe — vue globale du SI, lue dans Studio IRS (API externe, lecture seule).
 *
 * Deux lectures, partagées par tous les indicateurs et gardées 15 s :
 *   - /dashboard/summary : compteurs de Studio IRS (sauvegardes, vSphere, Docker, bases,
 *     alertes, incidents, vulnérabilités, correctifs, conformité…) ;
 *   - /hosts : hôtes supervisés, pour séparer SERVEURS (Windows Server + Linux) et
 *     POSTES DE TRAVAIL (Windows 10/11) et compter ceux qui sont en ligne.
 *
 * Publiés : compteurs, noms des serveurs hors ligne et date de dernière vue — jamais d'IP,
 * d'adresse MAC, d'utilisateur ni de numéro de série.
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
            const [resume, hotes] = await Promise.all([studioIrs.read(row, 'dashboard/summary'), studioIrs.read(row, 'hosts')]);
            if (!resume || typeof resume !== 'object' || !Array.isArray(hotes)) throw new Error('Réponse inattendue de Studio IRS');
            cache = { at: Date.now(), lu_le: new Date().toISOString(), resume, hotes };
            return cache;
        })().finally(() => { enCours = null; });
    }
    return enCours;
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
            windows: parOs('windows'), linux: parOs('linux'), serveurs_hors_ligne: hors },
    };
}

function postes({ hotes, lu_le }) {
    const p = hotes.filter((h) => !estServeur(h));
    const enLigne = p.filter((h) => h.status === 'online').length;
    const parcs = {};
    for (const h of p) {
        const k = h.tenant_name || 'Autre';
        parcs[k] = parcs[k] || { parc: k, total: 0, en_ligne: 0 };
        parcs[k].total++;
        if (h.status === 'online') parcs[k].en_ligne++;
    }
    const w10 = p.filter((h) => /windows 10/i.test(h.os_name || '')).length;
    const w11 = p.filter((h) => /windows 11/i.test(h.os_name || '')).length;
    // Un poste éteint est normal (soir, week-end, congés) : le feu ne dépend pas du nombre en ligne.
    // Orange s'il reste des postes sous Windows 10 (fin de support Microsoft).
    const feu = !p.length ? 'gris' : w10 ? 'orange' : 'vert';
    const parts = [`${enLigne}/${p.length} postes allumés`];
    if (w10) parts.push(`${w10} encore sous Windows 10`);
    return {
        id: 'postes', libelle: 'Postes de travail', source: 'studio_irs', feu, resume: parts.join(' · '), donnees_du: lu_le,
        details: { total: p.length, en_ligne: enLigne, hors_ligne: p.length - enLigne, pct_en_ligne: pct(enLigne, p.length),
            windows_11: w11, windows_10: w10, parcs: Object.values(parcs).sort((a, b) => b.total - a.total) },
    };
}

function sauvegardes({ resume: r, lu_le }) {
    const ok = nb(r.backups?.success_24h), ko = nb(r.backups?.failed_24h);
    const vOk = nb(r.veeamone?.jobs_ok), vKo = nb(r.veeamone?.jobs_failed);
    const total = ok + ko;
    // Rouge : un job Veeam en échec, ou plus de 25 % des sauvegardes des dernières 24 h en échec.
    const feu = !total && !(vOk + vKo) ? 'gris' : vKo || (total && ko / total > 0.25) ? 'rouge' : ko ? 'orange' : 'vert';
    const parts = [`${ok}/${total} sauvegardes réussies sur 24 h`];
    if (ko) parts.push(`${ko} en échec`);
    if (vOk + vKo) parts.push(`Veeam : ${vOk}/${vOk + vKo} jobs OK`);
    return {
        id: 'sauvegardes', libelle: 'Sauvegardes', source: 'studio_irs', feu, resume: parts.join(' · '), donnees_du: lu_le,
        details: { reussies_24h: ok, echecs_24h: ko, pct_reussite_24h: pct(ok, total), veeam_jobs_ok: vOk, veeam_jobs_echec: vKo },
    };
}

function virtualisation({ resume: r, lu_le }) {
    const vms = nb(r.vsphere?.vms_total), off = nb(r.vsphere?.vms_off);
    const ct = nb(r.docker?.total), run = nb(r.docker?.running), stop = nb(r.docker?.stopped), ko = nb(r.docker?.unhealthy);
    // Une VM ou un conteneur arrêté peut l'être volontairement : seuls les conteneurs « unhealthy » colorent.
    const feu = !vms && !ct ? 'gris' : ko ? 'orange' : 'vert';
    const parts = [`${vms - off}/${vms} VM allumées`, `${run}/${ct} conteneurs actifs`];
    if (ko) parts.push(`${ko} conteneur(s) en mauvaise santé`);
    return {
        id: 'virtualisation', libelle: 'Virtualisation et conteneurs', source: 'studio_irs', feu, resume: parts.join(' · '), donnees_du: lu_le,
        details: { vm_total: vms, vm_allumees: vms - off, vm_eteintes: off, conteneurs_total: ct, conteneurs_actifs: run, conteneurs_arretes: stop, conteneurs_en_mauvaise_sante: ko },
    };
}

function basesDeDonnees({ resume: r, lu_le }) {
    const t = nb(r.databases?.total), down = nb(r.databases?.down);
    return {
        id: 'bases_de_donnees', libelle: 'Bases de données', source: 'studio_irs',
        feu: !t ? 'gris' : down ? 'rouge' : 'vert',
        resume: `${t - down}/${t} bases joignables${down ? ` · ${down} injoignable(s)` : ''}`, donnees_du: lu_le,
        details: { total: t, joignables: t - down, injoignables: down },
    };
}

function securite({ resume: r, lu_le }) {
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
    // Rouge : incident critique ouvert ou événement SIEM critique. Orange : alerte critique active.
    const feu = d.incidents_critiques || d.evenements_siem_critiques ? 'rouge' : d.alertes_critiques ? 'orange' : 'vert';
    const parts = [];
    if (d.incidents_critiques) parts.push(`${d.incidents_critiques} incident(s) critique(s)`);
    parts.push(`${d.alertes_critiques} alertes critiques`, `${d.vulnerabilites_critiques} vulnérabilités critiques`, `conformité ${d.score_conformite} %`);
    return { id: 'securite', libelle: 'Sécurité', source: 'studio_irs', feu, resume: parts.join(' · '), donnees_du: lu_le, details: d };
}

const CALCULS = { serveurs, postes, sauvegardes, virtualisation, bases_de_donnees: basesDeDonnees, securite };
const LIBELLES = { serveurs: 'Serveurs', postes: 'Postes de travail', sauvegardes: 'Sauvegardes', virtualisation: 'Virtualisation et conteneurs', bases_de_donnees: 'Bases de données', securite: 'Sécurité' };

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

module.exports = { indicateursSi, IDS_SI: Object.keys(CALCULS) };
