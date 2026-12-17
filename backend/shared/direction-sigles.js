/**
 * Sigles (acronymes) des directions de la Ville — référentiel partagé.
 *
 * Historiquement tenu dans backend/modules/assistant-finances/referentiel.js
 * pour l'assistant finances. Factorisé ici pour pouvoir l'utiliser aussi
 * quand on habille les tâches créées automatiquement (arrivée d'agent) :
 * aucune source RH ne porte de sigle (RH Studio / SEDIT RH renvoient un
 * libellé complet et un code de gestion), c'est donc la seule source de
 * sigles fiable de l'application.
 *
 * Établi d'après l'organigramme RH (oracle.rh_v_extract_dsi) et FI.SERVICEFI
 * (novembre 2026). À compléter ici quand l'organisation change ou qu'un sigle
 * manque. « codes » : codes Sedit, « XX* » = tout ce qui commence par XX.
 * Ceci ne donne AUCUN droit : le périmètre de l'agent s'applique toujours ensuite.
 */
const DIRECTIONS = [
    { nom: 'Direction des Systèmes d’Information', sigles: ['DSI', 'DSIN', 'DIRSI'], codes: ['BF*'], noms: ['systemes d information', 'systeme d information', 'informatique'] },
    { nom: 'Direction de la Communication', sigles: ['DCOM', 'DIRCOM', 'DCO'], codes: ['BP*'], noms: ['communication'] },
    { nom: 'Direction des Ressources Humaines', sigles: ['DRH', 'DIRRH'], codes: ['BC*'], noms: ['ressources humaines', 'rh', 'personnel'] },
    { nom: 'Direction des Services Financiers', sigles: ['DSF', 'DF', 'DFIN', 'DIRFIN'], codes: ['BE1', 'BE2', 'BE3'], noms: ['services financiers', 'finances', 'financiere'] },
    { nom: 'Direction Générale des Services', sigles: ['DGS'], codes: ['BB1*', 'BB5', 'BB6', 'DGS'], noms: ['generale des services', 'generale'] },
    { nom: 'Direction Générale des Services Techniques', sigles: ['DGST'], codes: ['BB1DGST', 'DGA_ST'], noms: ['generale des services techniques'] },
    { nom: 'Direction de la Scolarité, des Accueils de Loisirs et de l’Éducation', sigles: ['DSALE', 'DSAL', 'DSCO', 'DASCO', 'DSE'], codes: ['BG*'], noms: ['scolarite', 'scolaire', 'education', 'accueils de loisirs', 'enseignement'] },
    { nom: 'Direction de la Culture', sigles: ['DCULT', 'DCUL', 'DC', 'DAC'], codes: ['BH*'], noms: ['culture', 'affaires culturelles', 'culturelle'] },
    { nom: 'Direction de la Santé', sigles: ['DSAN', 'DSANTE'], codes: ['BJ2', 'BJ4', 'BJ5', 'BJ7', 'BJ8'], noms: ['sante'] },
    { nom: 'Direction du CCAS', sigles: ['CCAS', 'DCCAS'], codes: ['BJ1', 'BJ12', 'BJ14', 'BJ3', 'J*'], noms: ['ccas', 'action sociale'] },
    { nom: 'Direction du Développement Urbain', sigles: ['DDU', 'DIRDU'], codes: ['BL*'], noms: ['developpement urbain', 'urbanisme'] },
    { nom: 'Direction des Bâtiments Communaux', sigles: ['DBC', 'DBAT', 'DIRBAT'], codes: ['BM*'], noms: ['batiments communaux', 'batiments', 'batiment'] },
    { nom: 'Direction des Espaces Publics', sigles: ['DEP', 'DESP'], codes: ['BN*', 'BB4'], noms: ['espaces publics', 'espace public'] },
    { nom: 'Direction Démocratie et Action Citoyenne', sigles: ['DDAC', 'DDEMOC'], codes: ['BR*'], noms: ['democratie', 'action citoyenne', 'citoyennete'] },
    { nom: 'Direction des Actions et Prestations aux Familles', sigles: ['DAPF', 'DPF', 'DFAM'], codes: ['BS*'], noms: ['actions et prestations familles', 'prestations familles', 'familles', 'famille'] },
    { nom: 'Direction des Sports', sigles: ['DS', 'DSPORT', 'DSPORTS', 'DIRSPORT'], codes: ['BT*'], noms: ['sports', 'sport'] },
    { nom: 'Direction de la Jeunesse', sigles: ['DJ', 'DJEUN', 'DJEUNESSE'], codes: ['BU*'], noms: ['jeunesse'] },
    { nom: 'Direction des Affaires Juridiques et de la Commande Publique', sigles: ['DAJCP', 'DAJ', 'DAJC', 'DCP', 'DJUR'], codes: ['DAJCP', 'AFFJUR', 'BB2', 'BB3', 'BE4', 'BE5'], noms: ['affaires juridiques', 'juridique', 'commande publique'] },
];

/** Clé de comparaison : minuscules, sans accents ni ponctuation (espaces normalisés). */
function normKey(v) {
    return String(v ?? '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[’']/g, ' ')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/** Libellé de direction privé du préfixe « Direction (générale) de … ». */
function shortDirection(nk) {
    return nk
        .replace(/^direction\s+generale\s+des\s+/, '')
        .replace(/^direction\s+(?:de la|de l|des|du|de|d)\s+/, '')
        .replace(/^direction\s+/, '')
        .trim();
}

/**
 * Résout un libellé / code de direction vers son sigle canonique.
 * Accepte : le sigle lui-même (« DSI »), le libellé complet RH (« Direction des
 * Systèmes d'Information », voire « Systèmes d'Information ») ou un code Sedit
 * (« BF », « BF9 », « BE1 »). Renvoie null si la direction n'est pas connue du
 * référentiel (l'appelant peut alors afficher le libellé brut en repli).
 */
function sigleForDirection(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return null;
    const k = normKey(s);
    if (!k) return null;
    const sk = shortDirection(k);

    // 1) Déjà un sigle connu (insensible à la casse).
    for (const d of DIRECTIONS) {
        if (d.sigles.some((sigle) => normKey(sigle) === k)) return d.sigles[0];
    }

    // 2) Libellé complet ou libellé sans le préfixe « Direction de … ».
    for (const d of DIRECTIONS) {
        const full = normKey(d.nom);
        const short = shortDirection(full);
        if (k === full || sk === short) return d.sigles[0];
        if (short.length >= 5 && (k.includes(short) || short.includes(k))) return d.sigles[0];
        for (const fragment of d.noms || []) {
            const nf = normKey(fragment);
            // Égalité même pour un fragment court (« RH » -> DRH) ; containment
            // seulement au-delà de 5 caractères pour éviter les faux positifs.
            if (nf === k || nf === sk || (nf.length >= 5 && (k.includes(nf) || nf.includes(k)))) return d.sigles[0];
        }
    }

    // 3) Code Sedit exact ou préfixe (« BF* » couvre BF, BF6, BF9…).
    const up = s.toUpperCase();
    for (const d of DIRECTIONS) {
        for (const code of d.codes) {
            if (code.endsWith('*') ? up.startsWith(code.slice(0, -1)) : up === code) return d.sigles[0];
        }
    }
    return null;
}

module.exports = { DIRECTIONS, normKey, shortDirection, sigleForDirection };
