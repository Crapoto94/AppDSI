// ─── Noms affichés des demandeurs ─────────────────────────────────────────────
// GLPI renseigne parfois le login dans tickets.requester_name (« NDjarouane » au lieu
// de « Nora DJAROUANE »). hub.users ne tient que les comptes de l'application (une
// cinquantaine de lignes) : ces demandeurs-là restaient affichés en login, alors même
// que la fiche contact au survol, elle, lit l'Active Directory en direct et connaît le
// nom complet. Deux écrans, deux sources, deux résultats.
//
// Ce service rapproche les deux SANS jamais faire attendre l'AD :
//   • la liste et la fiche lisent le cache hub_tickets.requester_names (index sur la
//     clé, une seule lecture par ligne, et seulement pour les noms qui ressemblent à
//     un login — les « Prénom NOM » déjà corrects ne paient rien) ;
//   • la résolution LDAP part EN TÂCHE DE FOND, après que la réponse a été envoyée :
//     un lot d'adresses = une requête, dédupliquée, throttlée, et dont l'échec est
//     mémorisé un moment pour ne pas marteler l'annuaire ;
//   • la fiche contact (/api/ad/user-info) alimente le même cache : nom résolu pour
//     un agent qui survole, nom affiché pour tout le monde à la ouverture suivante.
const { pgDb, getSqlite } = require('../../../shared/database');
const { lookupAdUsersByEmails } = require('../../../shared/ad_helper');

const DOMAINE_ORGANISATION = /^[^@\s]+@ivry94\.fr$/i; // l'AD ne connaît que les comptes de la ville
const PAR_BLOC = 60;              // adresses par requête LDAP (le filtre est un grand « OR »)
const INTERVALLE_MS = 15000;      // au plus un lot de requêtes AD par intervalle
const NEGATIF_RESSAI_MS = 7 * 24 * 3600 * 1000;   // un « inconnu » est réinterrogé après 7 jours
const NEGATIF_APRES_ECHECS = 5;   // après 5 échecs, on laisse passer un mois
const NEGATIF_APRES_ECHECS_MS = 30 * 24 * 3600 * 1000;
const FILE_MAX = 500;             // mémoire de la file d'attente, pour ne pas grossir sans fin

const enFile = new Set();         // adresses en attente de résolution
const enCours = new Set();        // adresses déjà parties, pour éviter les doublons entre deux pages
let dernierLot = 0;
let minuteur = null;
let lance = false;

/** Vrai si ce nom mérite d'être résolu : ni vide, ni déjà un « Prénom NOM ». */
function nomEstUnLogin(nom) {
    const s = String(nom || '').trim();
    return !!s && !/\s/.test(s);
}

/** Vrai si l'adresse est du domaine de la ville (seule l'AD peut la connaître). */
function adresseResolvable(email) {
    const s = String(email || '').trim().toLowerCase();
    return DOMAINE_ORGANISATION.test(s) ? s : null;
}

/**
 * Adresses à résoudre pour une page de tickets : uniquement les lignes dont le nom
 * affiché est resté un login. Une ligne déjà nommée correctement est ignorée — c'est
 * ce qui rend l'appel gratuit pour 93 % des tickets.
 */
function emailsALesolutionner(rows) {
    const sur = [];
    for (const ligne of rows || []) {
        if (!nomEstUnLogin(ligne.requester_name)) continue;
        const email = adresseResolvable(
            ligne.email_alt || ligne.requester_email || ligne.requester_email_22
        );
        if (email && !enCours.has(email) && !enFile.has(email)) sur.push(email);
    }
    return [...new Set(sur)];
}

/** Configuration Active Directory (SQLite), ou null si l'AD n'est pas activé. */
async function configurationAd() {
    const sqlite = getSqlite();
    if (!sqlite) return null;
    const cfg = await sqlite.get('SELECT * FROM ad_settings WHERE id = 1');
    return cfg && cfg.is_enabled ? cfg : null;
}

/**
 * Filtre, parmi des adresses, celles qui meritent réellement un appel AD : celles déjà
 * résolues, et celles déjà refusées récemment, ne coûtent pas une requête.
 */
async function adressesAInterroger(emails) {
    const lignes = await pgDb.all(
        `SELECT email, nom, misses, checked_at FROM hub_tickets.requester_names WHERE email = ANY($1::text[])`,
        [emails]
    );
    const ecartees = new Map(lignes.map(l => [l.email, l]));
    const maintenant = Date.now();
    return emails.filter(email => {
        const connue = ecartees.get(email);
        if (!connue) return true;
        if (String(connue.nom || '').trim()) return false;               // déjà résolue
        const age = maintenant - new Date(connue.checked_at || 0).getTime();
        const delai = (connue.misses || 0) >= NEGATIF_APRES_ECHECS ? NEGATIF_APRES_ECHECS_MS : NEGATIF_RESSAI_MS;
        return age >= delai;                                              // « inconnu » assez ancien
    });
}

/** Enregistre (ou renouvelle) un nom résolu. `nom` vide = résultat négatif. */
async function enregistrer(email, nom, source = 'ad') {
    const adresse = String(email || '').trim().toLowerCase();
    if (!adresse.includes('@')) return false;
    const nomPropre = String(nom || '').trim().slice(0, 200);
    // pgDb.get et non pgDb.run : « run » greffe un « RETURNING id » sur tout INSERT,
    // et cette table n'a pas d'id — sa clé, c'est l'adresse e-mail.
    await pgDb.get(`
        INSERT INTO hub_tickets.requester_names (email, nom, source, misses, checked_at)
        VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
        ON CONFLICT (email) DO UPDATE SET
            nom = EXCLUDED.nom,
            source = EXCLUDED.source,
            misses = CASE WHEN EXCLUDED.nom = ''
                          THEN hub_tickets.requester_names.misses + 1 ELSE 0 END,
            checked_at = CURRENT_TIMESTAMP
    `, [adresse, nomPropre, source, nomPropre ? 0 : 1]);
    return true;
}

/**
 * Résout des adresses dans l'Active Directory et met le cache à jour. Ne lève jamais :
 * c'est une tâche de fond, son échec doit rester silencieux pour l'agent.
 */
async function resoudre(emails) {
    const uniques = [...new Set((emails || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (!uniques.length) return { demandees: 0, trouvees: 0 };
    try {
        const cfg = await configurationAd();
        // AD éteint ou injoignable côté configuration : on n'écrit AUCUN résultat
        // négatif, sinon une panne de config empoisonnerait le cache pour une semaine.
        if (!cfg) return { demandees: uniques.length, trouvees: 0, ad: false };

        const aInterroger = await adressesAInterroger(uniques);
        let trouvees = 0;
        for (let i = 0; i < aInterroger.length; i += PAR_BLOC) {
            const bloc = aInterroger.slice(i, i + PAR_BLOC);
            const resultats = await lookupAdUsersByEmails(bloc, cfg);
            const jointes = new Map(resultats.map(r => [r.email, r.displayName]));
            for (const email of bloc) {
                const nom = jointes.get(email);
                await enregistrer(email, nom || '', nom ? 'ad' : 'ad_absent');
                if (nom) trouvees++;
            }
        }
        if (trouvees) console.log(`[NOMS] ${trouvees}/${aInterroger.length} demandeur(s) nommé(s) via l'AD`);
        return { demandees: aInterroger.length, trouvees };
    } catch (e) {
        console.warn('[NOMS] résolution AD abandonnée :', e.message);
        return { demandees: uniques.length, trouvees: 0, erreur: e.message };
    } finally {
        for (const e of uniques) enCours.delete(e);
    }
}

/** Vide la file : un lot, throttlé. */
async function viderFile() {
    if (!enFile.size) return;
    const lot = [...enFile].slice(0, PAR_BLOC);
    for (const e of lot) enFile.delete(e);
    dernierLot = Date.now();
    await resoudre(lot);
}

function programmerVidange(dansMs) {
    if (minuteur) return;
    minuteur = setTimeout(() => {
        minuteur = null;
        viderFile().catch(() => { /* tâche de fond */ });
    }, Math.max(0, dansMs));
    if (typeof minuteur.unref === 'function') minuteur.unref(); // ne retient pas le process
}

/**
 * Le nom tel que l'annuaire le connaît pour cette adresse, ou `defaut` si on ne l'a pas
 * sous la main. Sert à la création d'un ticket du MagApp, où le nom vient du client : il
 * est arrivé d'y voir « Masson Martin », reconstruit par /api/agents/me, à la place de
 * « MASSON Martin ».
 * Comme pour la liste, l'Active Directory n'est JAMAIS attendu ici : on lit le cache —
 * une lecture d'index — et s'il manque une entrée on la met en file pour la tâche de
 * fond. Le tout premier ticket d'un agent garde donc le nom envoyé par le client, et la
 * règle d'affichage le rattrape dès que le cache est rempli. Postgres en panne, AD éteint
 * ou injoignable : on rend `defaut`, la création n'a rien à savoir.
 */
async function nomCanonique(email, defaut) {
    const adresse = String(email || '').trim().toLowerCase();
    if (!adresse.includes('@')) return defaut;
    try {
        const trouve = await pgDb.get(
            `SELECT nom FROM hub_tickets.requester_names
              WHERE email = $1 AND NULLIF(TRIM(nom), '') IS NOT NULL`, [adresse]);
        if (trouve && trouve.nom) return trouve.nom;
        // Rien (ou rien de positif) en cache : on demande la résolution, en tâche de fond.
        if (DOMAINE_ORGANISATION.test(adresse) && !enCours.has(adresse)) {
            planifier([{ requester_name: adresse, email_alt: adresse }]);
        }
        return defaut;
    } catch (e) {
        console.warn('[NOMS] nomCanonique abandonné :', e.message);
        return defaut;
    }
}

/**
 * À appeler APRÈS avoir envoyé la réponse : prépare la résolution des noms restés en
 * login sur cette page. Ne bloque jamais l'appelant — aucune attente AD sur le chemin.
 */
function planifier(rows) {
    try {
        const emails = emailsALesolutionner(rows);
        if (!emails.length) return emails.length;
        for (const e of emails) {
            if (enFile.size >= FILE_MAX) break;
            enFile.add(e);
        }
        demarrerPlanificateur();
        const reste = dernierLot + INTERVALLE_MS - Date.now();
        if (reste <= 0) {
            // La microtâche laisse l'événement HTTP se terminer avant de partir sur l'AD.
            Promise.resolve().then(viderFile).catch(() => { /* tâche de fond */ });
        } else {
            programmerVidange(reste);
        }
        return emails.length;
    } catch (e) {
        console.warn('[NOMS] planification abandonnée :', e.message);
        return 0;
    }
}

/**
 * Chauffe le cache pour les tickets récents dont le demandeur est encore un login :
 * une fois que quelqu'un a ouvert la liste, les autres n'ont plus rien à attendre.
 */
async function balayage(maxLignes = 200) {
    try {
        const lignes = await pgDb.all(`
            SELECT DISTINCT LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22)) AS email
              FROM hub_tickets.tickets t
             WHERE t.date_creation >= CURRENT_TIMESTAMP - INTERVAL '90 days'
               AND t.requester_name !~ '\\s'
               AND NULLIF(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22), '') IS NOT NULL
               AND LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22)) LIKE '%@ivry94.fr'
               AND NOT EXISTS (
                   SELECT 1 FROM hub_tickets.requester_names rn
                    WHERE rn.email = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22))
                      AND (NULLIF(TRIM(rn.nom), '') IS NOT NULL
                           OR rn.checked_at > CURRENT_TIMESTAMP - INTERVAL '7 days')
              )
             ORDER BY email
             LIMIT $1`, [maxLignes]);
        const emails = lignes.map(l => l.email).filter(Boolean);
        if (!emails.length) return { demande: 0, trouve: 0 };
        return await resoudre(emails);
    } catch (e) {
        console.warn('[NOMS] balayage abandonné :', e.message);
        return { demande: 0, trouve: 0, erreur: e.message };
    }
}

/** Réveil périodique du cache, amorcé à la première demande (et pas au démarrage). */
function demarrerPlanificateur() {
    if (lance) return;
    lance = true;
    const rappel = setInterval(() => {
        if (enFile.size) viderFile().catch(() => { /* tâche de fond */ });
        else balayage(50).catch(() => { /* tâche de fond */ });
    }, 6 * 3600 * 1000);
    if (typeof rappel.unref === 'function') rappel.unref();
}

module.exports = {
    planifier,
    resoudre,
    enregistrer,
    balayage,
    nomCanonique,
    // exposés pour les tests
    emailsALesolutionner,
    nomEstUnLogin,
    adresseResolvable,
};
