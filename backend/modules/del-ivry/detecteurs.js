/**
 * Del-Ivry : détecteurs de données personnelles et sensibles (RGPD).
 *
 * Fichier partagé : le même code tourne dans le backend (analyse de la boîte mail) et dans l'agent
 * local du poste (C:\dev\VibeConnect\DelIvry\detecteurs.cjs, copie à garder identique).
 * Aucune dépendance : lecteur ZIP minimal (docx, xlsx, pptx, odt, ods), extraction de texte, détecteurs.
 *
 * Principe : on décrit ce qu'un document contient (types, nombres, colonnes), on ne recopie jamais
 * les valeurs. Au plus un exemple masqué par type.
 */
'use strict';
const zlib = require('zlib');

// ---------------------------------------------------------------- ZIP minimal
function lireZip(buf) {
    const fichiers = new Map();
    let fin = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { fin = i; break; }
    }
    if (fin < 0) return fichiers;
    const nb = buf.readUInt16LE(fin + 10);
    let p = buf.readUInt32LE(fin + 16);
    for (let k = 0; k < nb && p + 46 <= buf.length; k++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) break;
        const methode = buf.readUInt16LE(p + 10), taille = buf.readUInt32LE(p + 20), brut = buf.readUInt32LE(p + 24);
        const ln = buf.readUInt16LE(p + 28), lx = buf.readUInt16LE(p + 30), lc = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
        const nom = buf.toString('utf8', p + 46, p + 46 + ln);
        p += 46 + ln + lx + lc;
        fichiers.set(nom, () => {
            if (local + 30 > buf.length || brut > 64 * 1024 * 1024) return Buffer.alloc(0);
            const d = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
            const donnees = buf.subarray(d, d + taille);
            return methode === 0 ? donnees : methode === 8 ? zlib.inflateRawSync(donnees, { maxOutputLength: 64 * 1024 * 1024 }) : Buffer.alloc(0);
        });
    }
    return fichiers;
}

const entites = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const sansBalises = (xml) => entites(xml.replace(/<\/(w:p|a:p|text:p|text:h)>/g, '\n').replace(/<(w:tab|text:tab)\/>/g, '\t').replace(/<[^>]+>/g, ''));

// ---------------------------------------------------------------- Tableaux
function feuillesXlsx(zip) {
    const partage = [];
    const ss = zip.get('xl/sharedStrings.xml');
    if (ss) for (const m of ss().toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)) partage.push(entites((m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
    const feuilles = [];
    for (const [nom, lire] of zip) {
        if (!/^xl\/worksheets\/sheet\d+\.xml$/.test(nom)) continue;
        const xml = lire().toString('utf8');
        const lignes = [];
        let nbLignes = 0;
        for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
            nbLignes++;
            if (lignes.length >= 2000) continue;
            const ligne = [];
            for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
                const attrs = c[1], corps = c[2] || '';
                const col = (attrs.match(/r="([A-Z]+)/) || [])[1];
                const idx = col ? [...col].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : ligne.length;
                const v = (corps.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
                let val = '';
                if (/t="s"/.test(attrs) && v !== undefined) val = partage[+v] ?? '';
                else if (/t="inlineStr"/.test(attrs)) val = entites((corps.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1] || '');
                else if (v !== undefined) val = entites(v);
                if (idx < 200) ligne[idx] = val;
            }
            lignes.push(Array.from(ligne, (x) => x ?? ''));
        }
        feuilles.push({ nom: 'Feuille ' + nom.replace(/^.*sheet(\d+)\.xml$/, '$1'), lignes, nbLignes });
    }
    return feuilles;
}
function feuillesOds(xml) {
    const feuilles = [];
    for (const t of xml.matchAll(/<table:table\b[^>]*table:name="([^"]*)"[^>]*>([\s\S]*?)<\/table:table>/g)) {
        const lignes = [];
        let nbLignes = 0;
        for (const r of t[2].matchAll(/<table:table-row\b([^>]*)>([\s\S]*?)<\/table:table-row>/g)) {
            const rep = +((r[1].match(/number-rows-repeated="(\d+)"/) || [])[1] || 1);
            const cellules = [...r[2].matchAll(/<table:table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-cell>)/g)].flatMap((c) => {
                const n = Math.min(+((c[1].match(/number-columns-repeated="(\d+)"/) || [])[1] || 1), 50);
                return Array(n).fill(sansBalises(c[2] || '').trim());
            });
            if (!cellules.some(Boolean)) continue;
            nbLignes += Math.min(rep, 1);
            if (lignes.length < 2000) lignes.push(cellules);
        }
        feuilles.push({ nom: entites(t[1]), lignes, nbLignes });
    }
    return feuilles;
}
function feuilleCsv(texte) {
    const lignesBrutes = texte.split(/\r?\n/).filter((l) => l.trim());
    const tete = lignesBrutes[0] || '';
    const sep = [';', '\t', ',', '|'].sort((a, b) => tete.split(b).length - tete.split(a).length)[0];
    return [{ nom: 'csv', lignes: lignesBrutes.slice(0, 2000).map((l) => l.split(sep).map((x) => x.replace(/^"|"$/g, '').trim())), nbLignes: lignesBrutes.length }];
}

// ---------------------------------------------------------------- Listes nominatives
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const FAMILLES = [
    ['identité', /^(nom|noms|prenom|prenoms|nom prenom|prenom nom|nom de naissance|nom d usage|nom usage|patronyme|civilite|sexe|genre|agent|beneficiaire|usager|eleve|enfant|participant|identite)$/],
    ['naissance', /(date de naissance|^ddn$|^ne le$|^nee le$|^ne e le$|naissance|^age$)/],
    ['coordonnées', /^(adresse|adresse postale|adresse mail|adresse e mail|cp|code postal|ville|commune de residence|telephone|tel|tel portable|tel fixe|portable|mobile|courriel|e mail|mail|email|fixe)$/],
    ['n° de sécurité sociale / pièce d\'identité', /(^nir$|securite sociale|n secu|^secu$|passeport|carte d identite|^cni$|titre de sejour)/],
    ['identifiants', /(matricule|allocataire|n caf|numero caf|n dossier|^ine$|identifiant)/],
    ['banque', /(iban|^rib$|^bic$|coordonnees bancaires|banque)/],
    ['situation', /(situation familiale|enfants|quotient|revenu|ressources|salaire|imposition|^qf$|nationalite|situation)/],
    // En-têtes de colonnes entiers (pas un mot pris au milieu : « Lien d'origine », « Cohésion sociale & santé »).
    ['sensible', /^(etat de sante|sante|handicap|taux d incapacite|mdph|rqth|pathologie|maladie|allergie|allergies|regime alimentaire|traitement medical|suivi medical|religion|confession|syndicat|appartenance syndicale|orientation sexuelle|casier judiciaire|condamnation|origine ethnique|ethnie)$/],
];
const RE_MAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const RE_TEL = /^(\+33\s?|0)[1-9](?:[\s.-]?\d{2}){4}$/;
const RE_DATE = /^(0?[1-9]|[12]\d|3[01])[\/.-](0?[1-9]|1[0-2])[\/.-](19|20)\d{2}$/;

function analyserFeuille(f) {
    if (!f.lignes.length) return null;
    // Ligne d'en-tête : la première des 5 premières qui contient le plus de familles.
    let meilleure = { i: -1, familles: new Map() };
    for (let i = 0; i < Math.min(5, f.lignes.length); i++) {
        const fam = new Map();
        f.lignes[i].forEach((cel, col) => {
            const n = norm(cel);
            if (!n || n.length > 40) return;
            for (const [nom, re] of FAMILLES) if (re.test(n)) { if (!fam.has(nom)) fam.set(nom, []); fam.get(nom).push(col); break; }
        });
        if (fam.size > meilleure.familles.size) meilleure = { i, familles: fam };
    }
    const familles = new Set(meilleure.familles.keys());
    let coordonneesVues = false; // des adresses mail ou des téléphones réellement présents dans une colonne
    // Colonnes reconnues à leur contenu (échantillon de 200 lignes).
    const corps = f.lignes.slice(meilleure.i + 1, meilleure.i + 201);
    const nbCols = Math.max(0, ...corps.map((l) => l.length));
    for (let c = 0; c < nbCols; c++) {
        const vals = corps.map((l) => String(l[c] ?? '').trim()).filter(Boolean);
        if (vals.length < 5) continue;
        const part = (re) => vals.filter((v) => re.test(v)).length / vals.length;
        if (part(RE_MAIL) > 0.6 || part(RE_TEL) > 0.6) { familles.add('coordonnées'); coordonneesVues = true; }
        if (part(RE_DATE) > 0.6 && meilleure.familles.size) familles.add('naissance');
        if (vals.filter((v) => nirValide(v)).length / vals.length > 0.5) familles.add('n° de sécurité sociale / pièce d\'identité');
        if (vals.filter((v) => ibanValide(v)).length / vals.length > 0.5) familles.add('banque');
    }
    const lignes = Math.max(0, f.nbLignes - (meilleure.i + 1));
    // Une liste de PERSONNES : une colonne nom / prénom, ou des adresses mail / téléphones réellement présents.
    // Un tableau d'indicateurs, de sites ou de matériel qui a une colonne « Commune » ou « Santé » n'en est pas une.
    const personnes = familles.has('identité') || coordonneesVues;
    if (!personnes || lignes < 20) return null;
    let niveau = 1;
    if (familles.has('naissance') || familles.has('situation') || familles.has('identifiants')) niveau = 2;
    if (familles.has('n° de sécurité sociale / pièce d\'identité') || familles.has('banque') || familles.has('sensible')) niveau = 3;
    return { feuille: f.nom, lignes, colonnes: [...familles], niveau };
}

// ---------------------------------------------------------------- Détecteurs de texte
function mod97(chaine) {
    let r = 0;
    for (const ch of chaine) r = (r * (ch.length === 2 ? 100 : 10) + Number(ch)) % 97;
    return r;
}
function ibanValide(s) {
    const v = String(s).replace(/[\s-]/g, '').toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return false;
    if (v.startsWith('FR') && v.length !== 27) return false;
    const r = v.slice(4) + v.slice(0, 4);
    return mod97([...r].map((ch) => (/[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch)).join('').split('')) === 1;
}
function luhn(chiffres) {
    let s = 0;
    for (let i = 0; i < chiffres.length; i++) {
        let d = +chiffres[chiffres.length - 1 - i];
        if (i % 2) { d *= 2; if (d > 9) d -= 9; }
        s += d;
    }
    return s % 10 === 0;
}
const CARTES_TEST = new Set(['4242424242424242', '4000056655665556', '4000002500003155', '4000002760003184', '4000000000003220', '4000000000009995', '4000000000000002', '4000000000000077', '4000000000000341', '4000000000000069', '4000000000000127', '4000000000000119', '4000000000000101', '4000000000003063', '4000008260003178', '4111111111111111', '4012888888881881', '4222222222222', '4000000000000010', '5555555555554444', '2223003122003222', '5200828282828210', '5105105105105100', '5454545454545454', '2223000048400011', '378282246310005', '371449635398431', '378734493671000', '6011111111111117', '6011000990139424', '3056930009020004', '36227206271667', '30569309025904', '38520000023237', '3566002020360505', '3530111333300000', '6200000000000005', '4970100000000000', '4970101122334455', '5017670000006700']);
function carteValide(s) {
    const d = String(s).replace(/[\s-]/g, '');
    if (!/^\d{13,19}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
    const ok = (/^4/.test(d) && [13, 16, 19].includes(d.length)) || (/^(5[1-5]|2[2-7])/.test(d) && d.length === 16) || (/^3[47]/.test(d) && d.length === 15);
    return ok && luhn(d);
}
function nirValide(s) {
    const m = String(s).replace(/[\s.]/g, '').toUpperCase().match(/^([12])(\d{2})(0[1-9]|1[0-2]|[2-9]\d)(\d{2}|2A|2B)(\d{3})(\d{3})(\d{2})$/);
    if (!m) return false;
    const corps = (m[1] + m[2] + m[3] + m[4] + m[5] + m[6]).replace('2A', '19').replace('2B', '18');
    return 97 - Number(BigInt(corps) % 97n) === +m[7];
}

const TERMES_SANTE = ['diagnostic medical', 'pathologie', 'traitement medical', 'ordonnance', 'arret maladie', 'arret de travail', 'affection longue duree', 'ald', 'hospitalisation', 'hospitalise', 'mdph', 'rqth', 'handicap', 'inaptitude', 'medecin du travail', 'medecine preventive', 'psychiatr', 'psycholog', 'depression', 'cancer', 'chimiotherapie', 'diabete', 'grossesse', 'certificat medical', 'compte rendu operatoire', 'antecedents', 'allergie', 'accident du travail', 'maladie professionnelle', 'orthophon', 'medicament'];
// « CMPP » (centre médico-psycho-pédagogique) n'est pas dans la liste : pour la Ville, c'est d'abord un service, un site
// (tickets, inventaire, annuaire), pas une information sur la santé de quelqu'un.
const ART9 = {
    syndical: ['delegue syndical', 'deleguee syndicale', 'representant syndical', 'representante syndicale', 'section syndicale', 'decharge syndicale', 'decharge d activite syndicale', 'mandat syndical', 'adhesion syndicale', 'adherent au syndicat', 'adherente au syndicat', 'heures syndicales', 'cotisation syndicale', 'cgt', 'cfdt', 'cftc', 'cfe cgc', 'force ouvriere', 'unsa', 'fsu', 'sud solidaires', 'sud collectivites'],
    religion: ['religion', 'religieu', 'confession', 'culte', 'musulman', 'catholique', 'juif', 'protestant'],
    origine: ['origine ethnique', 'origine raciale', 'ethnie'],
    orientation: ['orientation sexuelle', 'homosexu', 'transgenre'],
    judiciaire: ['casier judiciaire', 'condamnation', 'condamne', 'garde a vue', 'infraction penale'],
};
// « Syndicat » désigne aussi des organismes publics ou privés sans rapport avec l'appartenance syndicale d'une personne :
// syndicat intercommunal (SIPPEREC, SEDIF, SYCTOM…), mixte, de copropriété, d'initiative… Ces mentions sont effacées
// (remplacées par des espaces, positions conservées) avant de compter. Et « syndicat » / « syndical » seuls ne comptent
// que si le texte parle bien de syndicats de salariés (nom d'une organisation, délégué, section, décharge…).
const ORGANISMES_SYNDICAT = /\bsyndicats?\s+(?:[a-z'’-]+\s+){0,3}?(?:inter-?communa|informatique|intercommunau|mixte|inter-?departementa|departementa|des\s+eaux|d\s?['’ ]?\s?energie|de\s+communes|d\s?['’ ]?\s?agglomeration|de\s+copropri|des\s+copropri|des\s+transports|d\s?['’ ]?\s?initiative|de\s+gestion|d\s?['’ ]?\s?etudes|pour\s+la\s+gestion|d\s?['’ ]?\s?assainissement|d\s?['’ ]?\s?electricite|du\s+gaz|funeraire|scolaire|des\s+ordures|de\s+traitement)\w*/g;
const SIGLES_SYNDICAT = /\b(?:siim\s?\d*|sipperec|sigeif|sedif|siaap|syctom|sifurep|sitom|sivom|sivu|smitom|sydeme|syelom|smdo)\b/g;
const INSTANCES_SYNDICAT = /\b(?:comite|bureau|conseil|president|presidente|budget|delegues?\s+au\s+comite)\s+(?:du\s+)?syndica\w*/g;
const effacer = (t, re) => t.replace(re, (m) => ' '.repeat(m.length));

function compterTermes(txtNorm, termes, positions) {
    const trouves = new Map();
    for (const t of termes) {
        const re = new RegExp('\\b' + t.replace(/ /g, '\\s+') + (t.length <= 4 ? '\\b' : ''), 'g');
        let n = 0;
        for (const m of txtNorm.matchAll(re)) { n++; if (positions) positions.push(m.index); }
        if (n) trouves.set(t, n);
    }
    return trouves;
}

// Une donnée de santé (ou d'opinion, de religion…) n'est une donnée personnelle que si elle concerne une personne
// identifiable. On repère donc les personnes nommées dans le texte (civilité + nom, « Nom : », date de naissance,
// matricule, n° de sécurité sociale) et on ne classe « sensible » que les termes trouvés à proximité de l'une d'elles.
const PROXIMITE = 400; // caractères
const MARQUEURS_PERSONNE = [
    ['civilité + nom', /\b(?:M\.|Mme|Mlle|Monsieur|Madame|Mademoiselle|Dr\.?|Docteur)\s+[A-ZÀÂÉÈÊËÎÏÔÙÛÜÇ][A-Za-zÀ-ÿ'’-]{1,}/g],
    ['champ nom / prénom', /\b(?:[Nn]om|NOM|[Pp]r[ée]nom|PR[ÉE]NOM)\s*:\s*[A-ZÀ-Ý]/g],
    ['date de naissance', /\b(?:n[ée]e?\s+le|date\s+de\s+naissance)\s*:?\s*\d{1,2}[\/. -]\d{1,2}[\/. -]\d{2,4}/gi],
    ['matricule', /\bmatricule\s*:?\s*[A-Z]?\d{3,}/gi],
];
// Même longueur que le texte d'origine (positions comparables) : minuscules, sans accents, caractère par caractère.
const replier = (t) => t.toLowerCase().replace(/[^\x00-\x7f]/g, (c) => c.normalize('NFD')[0]);
function personnesDe(t, nirPositions) {
    const positions = [...nirPositions], vus = {};
    for (const [nom, re] of MARQUEURS_PERSONNE) for (const m of t.matchAll(re)) { positions.push(m.index); vus[nom] = (vus[nom] || 0) + 1; }
    if (nirPositions.length) vus['n° de sécurité sociale'] = nirPositions.length;
    return { positions: positions.sort((a, b) => a - b), vus, longueur: t.length };
}
/** Rang de la personne repérée la plus proche (à moins de PROXIMITE caractères), ou -1. personnes est trié. */
function procheDe(pos, personnes) {
    let lo = 0, hi = personnes.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (personnes[m] < pos) lo = m + 1; else hi = m - 1; }
    const apres = lo < personnes.length ? personnes[lo] - pos : Infinity;
    const avant = lo > 0 ? pos - personnes[lo - 1] : Infinity;
    if (Math.min(apres, avant) > PROXIMITE) return -1;
    return apres <= avant ? lo : lo - 1;
}
// Un document parle de données sensibles d'une personne quand ces termes la concernent vraiment :
// une bonne part des occurrences près d'une personne (lettre, certificat, compte rendu individuel), ou plusieurs
// personnes différentes concernées (liste de cas). Un guide général qui cite une fois un auteur ou un ministre ne
// suffit pas : ses dizaines d'occurrences sont, pour l'essentiel, loin de toute personne.
// Et dans un long fichier qui cite des centaines de personnes (export de tickets, annuaire, journal), presque tout le
// texte est « près d'une personne » : être proche ne prouve rien. On compare donc à la part du texte couverte par
// les personnes (« hasard ») : les termes doivent y être nettement plus nombreux (×1,5) que le hasard ne le donnerait.
const PART_MIN = 0.3, PERSONNES_MIN = 3;
function couverture(pers) {
    if (!pers.longueur || !pers.positions.length) return 0;
    let total = 0, fin = -1;
    for (const p of pers.positions) { const a = Math.max(p - PROXIMITE, fin), b = p + PROXIMITE; if (b > a) total += b - a; fin = Math.max(fin, b); }
    return Math.min(1, total / pers.longueur);
}
function lienPersonnes(positions, pers) {
    const proches = positions.map((p) => procheDe(p, pers.positions)).filter((i) => i >= 0);
    const personnes = new Set(proches).size;
    const part = positions.length ? proches.length / positions.length : 0;
    const hasard = pers.couverture ?? (pers.couverture = couverture(pers));
    const auDessus = part >= Math.min(0.9, hasard * 1.5);
    return { lies: proches.length, total: positions.length, personnes, hasard: Math.round(hasard * 100),
        lie: proches.length >= 2 && auDessus && (part >= PART_MIN || personnes >= PERSONNES_MIN) };
}
/** Extrait autour d'une valeur trouvée : la valeur remplacée par [type masqué], chiffres et adresses mail masqués. */
function extrait(t, debut, longueur, nom) {
    const propre = (x) => x.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[adresse]').replace(/\d/g, '•').replace(/\s+/g, ' ');
    const avant = propre(t.slice(Math.max(0, debut - 45), debut)).trimStart();
    const apres = propre(t.slice(debut + longueur, debut + longueur + 30)).trimEnd();
    return `…${avant}[${nom} masqué]${apres}…`;
}
const garderExtrait = (r, cle, x) => { const l = (r.extraits[cle] ??= []); if (l.length < 2) l.push(x); };
const masquer = (v, garder = 3) => { const s = String(v).replace(/\s/g, ''); return s.slice(0, 4) + ' **** ' + s.slice(-garder); };

// ---- Pièces d'identité et documents fiscaux (pratique DLP : motif + validation par clé quand elle existe + mot-clé à
// proximité quand il n'y en a pas, comme Microsoft Purview, 300 caractères). Aucune valeur n'est gardée en clair. ----

/** Clé de contrôle OACI 9303 (bande MRZ) : poids 7-3-1, chiffres = valeur, A-Z = 10-35, « < » = 0. */
function cleMrz(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        const v = c === '<' ? 0 : c >= '0' && c <= '9' ? +c : c.charCodeAt(0) - 55;
        n += v * [7, 3, 1][i % 3];
    }
    return String(n % 10);
}
const champMrz = (champ, cle) => cleMrz(champ) === cle;

/** Bandes MRZ françaises : passeport TD3 (2×44), ancienne CNI (2×36), CNI au format carte TD1 (3×30). Clés vérifiées. */
function mrzValides(t) {
    const out = [];
    const l = t.replace(/\r/g, '').split('\n').map((x) => x.trim().replace(/\s/g, ''));
    for (let i = 0; i + 1 < l.length; i++) {
        const a = l[i], b = l[i + 1];
        // Passeport : ligne 2 = n°(9)+clé, nationalité, naissance(6)+clé, sexe, expiration(6)+clé.
        if (/^P[A-Z<]FRA/.test(a) && a.length === 44 && b.length === 44 &&
            champMrz(b.slice(0, 9), b[9]) && champMrz(b.slice(13, 19), b[19]) && champMrz(b.slice(21, 27), b[27])) out.push({ i, type: 'passeport' });
        // Ancienne CNI (1988-2021) : ligne 2 = n°(12)+clé, prénom, naissance(6)+clé, sexe, clé globale.
        else if (/^IDFRA/.test(a) && a.length === 36 && b.length === 36 &&
            champMrz(b.slice(0, 12), b[12]) && champMrz(b.slice(27, 33), b[33]) && champMrz(a + b.slice(0, 35), b[35])) out.push({ i, type: 'cni' });
        // CNI au format carte (depuis 2021, TD1) : ligne 1 = n°(9)+clé ; ligne 2 = naissance+clé, sexe, expiration+clé.
        else if (/^I[A-Z<]FRA/.test(a) && a.length === 30 && b.length === 30 &&
            champMrz(a.slice(5, 14), a[14]) && champMrz(b.slice(0, 6), b[6]) && champMrz(b.slice(8, 14), b[14])) out.push({ i, type: 'cni' });
    }
    return out;
}

/** Numéro fiscal (SPI, 13 chiffres) : premier chiffre 0 à 3, les 3 derniers = 10 premiers modulo 511 (algorithme DGFiP). */
function numeroFiscalValide(s) {
    const d = String(s).replace(/\s/g, '');
    if (!/^[0-3]\d{12}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
    return Number(d.slice(0, 10)) % 511 === Number(d.slice(10));
}

const pres = (tn, i, n, re) => re.test(tn.slice(Math.max(0, i - 300), i + n + 100));
const MC_CNI = /(carte\s+(nationale\s+)?d\W?identite|\bcni\b|piece\s+d\W?identite|\bid\s+card\b|identity\s+card)/;
const MC_PASSEPORT = /(passeport|passport)/;
const MC_FISCAL = /(numero\s+fiscal|n[°o]?\s*fiscal|\bspi\b|identifiant\s+fiscal|\bnif\b|\btin\b|impots?\.gouv|avis\s+d\W?impo|declaration\s+de\s+revenus|dgfip)/;

function analyserIdentiteFiscal(t, r) {
    const tn = replier(t);
    r.cni = 0; r.passeport = 0; r.mrz = 0; r.fiscal = 0; r.avisImpot = 0;
    const vus = new Set();
    // 1. Bandes MRZ : preuve forte (clés de contrôle), une pièce d'identité scannée ou recopiée.
    const lignes = t.replace(/\r/g, '').split('\n');
    for (const { i, type } of mrzValides(t)) {
        r.mrz++;
        const pos = lignes.slice(0, i).reduce((a, x) => a + x.length + 1, 0);
        r.exemples.mrz ??= lignes[i].trim().slice(0, 5) + '****';
        garderExtrait(r, 'mrz', extrait(t, pos, lignes[i].length, 'bande MRZ ' + (type === 'cni' ? 'de CNI' : 'de passeport')));
    }
    // 2. Passeport français : 2 chiffres, 2 lettres, 5 chiffres (ex. 12AB34567), mot-clé « passeport » à proximité.
    for (const m of t.matchAll(/(?<![\dA-Za-z])\d{2}[A-Z]{2}\d{5}(?![\dA-Za-z])/g)) {
        if (vus.has(m[0]) || !pres(tn, m.index, 9, MC_PASSEPORT)) continue;
        vus.add(m[0]); r.passeport++; r.exemples.passeport ??= m[0].slice(0, 2) + '** *****';
        garderExtrait(r, 'passeport', extrait(t, m.index, 9, 'n° de passeport'));
    }
    // 3. CNI : ancienne (12 caractères : AAMM + département 3 + 5 chiffres) ou nouvelle (9 lettres et chiffres, au moins
    //    un chiffre et une lettre), mot-clé « carte d'identité / CNI » à proximité (pas de clé publique hors MRZ).
    for (const m of t.matchAll(/(?<![\dA-Za-z])(?:\d{2}(?:0[1-9]|1[0-2])[0-9AB][0-9AB]\d\d{5}|(?=[A-Z0-9]{9}(?![\dA-Za-z]))(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{9})(?![\dA-Za-z])/g)) {
        if (vus.has(m[0]) || !pres(tn, m.index, m[0].length, MC_CNI)) continue;
        if (m[0].length === 9 && /^\d{2}[A-Z]{2}\d{5}$/.test(m[0]) && pres(tn, m.index, 9, MC_PASSEPORT)) continue;
        vus.add(m[0]); r.cni++; r.exemples.cni ??= m[0].slice(0, 2) + '*******';
        garderExtrait(r, 'cni', extrait(t, m.index, m[0].length, 'n° de carte d\'identité'));
    }
    // 4. Numéro fiscal : clé modulo 511 vérifiée ET mot-clé fiscal à proximité (13 chiffres seuls = trop de faux positifs).
    for (const m of t.matchAll(/(?<![\d])[0-3]\d(?:\s?\d{2}){2}\s?\d{3}\s?\d{3}\s?\d(?!\d)|(?<!\d)[0-3]\d{12}(?!\d)/g)) {
        const d = m[0].replace(/\s/g, '');
        if (d.length !== 13 || vus.has(d) || !numeroFiscalValide(d) || !pres(tn, m.index, m[0].length, MC_FISCAL)) continue;
        vus.add(d); r.fiscal++; r.exemples.fiscal ??= d.slice(0, 2) + ' ** ** *** *** *';
        garderExtrait(r, 'fiscal', extrait(t, m.index, m[0].length, 'numéro fiscal'));
    }
    // 5. Avis d'imposition (ou de situation déclarative) : au moins 3 marqueurs propres au document de la DGFiP.
    const marques = [/avis\s+d\W?impo(t|sition)/, /avis\s+de\s+situation\s+declarative/, /revenu\s+fiscal\s+de\s+reference/,
        /reference\s+de\s+l\W?avis/, /nombre\s+de\s+parts/, /impot\s+sur\s+le\s+revenu\s+net/, /numero\s+fiscal/, /direction\s+generale\s+des\s+finances\s+publiques|\bdgfip\b/,
        /taxe\s+fonciere|taxe\s+d\W?habitation/, /montant\s+de\s+votre\s+impot|somme\s+a\s+payer/].filter((re) => re.test(tn)).length;
    // Un vrai avis porte des valeurs (montant du revenu fiscal de référence, numéro fiscal valide) ; une notice, un guide ou
    // un prompt qui décrit l'avis cite les mêmes libellés sans valeurs : il n'est pas signalé.
    const valeurs = r.fiscal > 0 || /revenu\s+fiscal\s+de\s+reference\s*:?\s*\d[\d\s.]*\d/.test(tn) || /reference\s+de\s+l\W?avis\s*:?\s*\d{2}\s?\d{2}\s?[0-9a-z]{3}/.test(tn);
    if (marques >= 3 && valeurs) r.avisImpot = marques;
}

// Noms de fichier qui annoncent une pièce d'identité ou un document fiscal (souvent un scan, image ou PDF sans texte,
// que l'analyse du contenu ne peut pas lire). Séparateurs de mots : tout ce qui n'est ni lettre ni chiffre (« CNI_Dupont »).
const NOMS_SENSIBLES = [
    ['pièce d\'identité', 'carte d\'identité', /(^|[^a-z0-9])(cni|cnie|carte[^a-z0-9]*(nationale[^a-z0-9]*)?d[^a-z0-9]*identite|piece[^a-z0-9]*d[^a-z0-9]*identite|id[^a-z0-9]*card)([^a-z0-9]|$)/],
    ['pièce d\'identité', 'passeport', /(^|[^a-z0-9])(passeport|passport)s?([^a-z0-9]|$)/],
    ['pièce d\'identité', 'titre de séjour', /(^|[^a-z0-9])(titre[^a-z0-9]*de[^a-z0-9]*sejour|carte[^a-z0-9]*de[^a-z0-9]*(sejour|resident))([^a-z0-9]|$)/],
    ['pièce d\'identité', 'permis de conduire', /(^|[^a-z0-9])permis[^a-z0-9]*(de[^a-z0-9]*)?conduire([^a-z0-9]|$)/],
    ['NIR', 'carte Vitale', /(^|[^a-z0-9])(carte[^a-z0-9]*vitale|attestation[^a-z0-9]*(de[^a-z0-9]*)?(securite[^a-z0-9]*sociale|droits|vitale))([^a-z0-9]|$)/],
    ['fiscal', 'avis d\'imposition', /(^|[^a-z0-9])(avis[^a-z0-9]*(d[^a-z0-9]*)?(impot|imposition|non[^a-z0-9]*imposition)s?|avis[^a-z0-9]*de[^a-z0-9]*situation[^a-z0-9]*declarative|asdir|declaration[^a-z0-9]*(de[^a-z0-9]*)?revenus?)([^a-z0-9]|$)/],
];

/** Nom de fichier (sans le dossier) qui annonce une pièce d'identité ou un document fiscal : [{ type, quoi }]. */
function analyserNom(nom) {
    const n = replier(String(nom).split(/[\/]/).pop().replace(/\.[^.]*$/, ''));
    return NOMS_SENSIBLES.filter(([, , re]) => re.test(n)).map(([type, quoi]) => ({ type, quoi }));
}

/** Ajoute à une conclusion (ou crée) ce qu'annonce le nom du fichier. Nom seul : niveau 2 (à confirmer en ouvrant le fichier). */
function avecNom(c, nom) {
    const n = analyserNom(nom);
    if (!n.length) return c;
    const quoi = [...new Set(n.map((x) => x.quoi))].join(', ');
    const raison = `Le nom du fichier annonce : ${quoi}. Une copie de pièce d'identité ou un document fiscal est souvent un scan que le contenu ne permet pas de lire.`;
    if (!c) return { niveau: 2, types: [...new Set(n.map((x) => x.type))], listes: [], texte: { parNom: quoi }, parNom: quoi,
        raisons: [raison, 'Niveau retenu : personnel (d\'après le nom seul, à confirmer en ouvrant le fichier).'] };
    for (const x of n) if (!c.types.includes(x.type)) c.types.push(x.type);
    c.parNom = quoi;
    c.raisons.splice(Math.max(0, c.raisons.length - 1), 0, raison);
    return c;
}

/** Analyse un texte. Retourne { iban, carte, nir, mdp, courriels, telephones, sante, art9, exemples }. */
function analyserTexte(texte) {
    const t = String(texte || '').slice(0, 2 * 1024 * 1024);
    const r = { iban: 0, carte: 0, nir: 0, mdp: 0, courriels: 0, telephones: 0, sante: 0, art9: {}, exemples: {}, extraits: {},
        // Pourquoi : termes trouvés, personnes repérées, termes proches d'une personne. santeGeneral / art9General = thème sans personne.
        preuves: { sante: [], art9: {}, personnes: {}, santeLies: 0, art9Lies: {} }, santeGeneral: 0, art9General: {} };
    const nirPos = [];
    const ibans = new Set();
    for (const m of t.matchAll(/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?\b/g)) {
        if (ibanValide(m[0])) { r.iban++; ibans.add(m[0].replace(/[\s-]/g, '')); r.exemples.iban ??= masquer(m[0]); garderExtrait(r, 'iban', extrait(t, m.index, m[0].length, 'IBAN')); }
    }
    const sansLiens = t.replace(/\b(?:https?:\/\/|www\.|mailto:)[^\s<>"')\]]+/gi, (m) => ' '.repeat(m.length));
    const cartesVues = new Set();
    for (const m of sansLiens.matchAll(/(?<![\dA-Za-z\/=_.-])(?:\d{4}([ -])\d{4}\1\d{4}\1\d{4}(?:\1\d{3})?|\d{4}([ -])\d{6}\2\d{5}|\d{13,19})(?![\dA-Za-z\/=_-])/g)) {
        const d = m[0].replace(/[\s-]/g, '');
        if ([...ibans].some((i) => i.includes(d)) || cartesVues.has(d)) continue;
        // Cartes de test publiées par les prestataires de paiement (Stripe, Adyen, PayPal…), ou annoncées comme
        // factices (« test », « fake », « exemple », « sandbox »…) : documentation, pas une vraie carte.
        if (CARTES_TEST.has(d) || /\b(test|tests|fake|factice|fictive?|exemple|example|sample|sandbox|demo|dummy)\b/i.test(sansLiens.slice(Math.max(0, m.index - 150), m.index + m[0].length + 80))) continue;
        if (/^\d+$/.test(m[0]) && !/\b(carte|cb|visa|mastercard|master\s?card|amex|american\s+express|expir|cvv|cvc|cryptogramme|paiement)/i.test(sansLiens.slice(Math.max(0, m.index - 120), m.index + m[0].length + 120))) continue;
        if (carteValide(d)) { cartesVues.add(d); r.carte++; r.exemples.carte ??= masquer(d, 4); garderExtrait(r, 'carte', extrait(t, m.index, m[0].length, 'n° de carte')); }
    }
    for (const m of t.matchAll(/(?<![\dA-Z])[12][ .]?\d{2}[ .]?(?:0[1-9]|1[0-2]|[2-9]\d)[ .]?(?:\d{2}|2[ABab])[ .]?\d{3}[ .]?\d{3}[ .]?\d{2}(?!\d)/g)) {
        const forme = /^[12][ .]\d{2}[ .]\d{2}[ .]\S{2}[ .]\d{3}[ .]\d{3}[ .]\d{2}$/.test(m[0]);
        const annonce = /(securite\s+sociale|\bsecu\b|\bnir\b|\binsee\b|\bn[°o]?\s*ss\b|\bnss\b|immatriculation|vitale|assure\s+social)/.test(replier(t.slice(Math.max(0, m.index - 150), m.index + m[0].length + 40)));
        if ((forme || annonce) && nirValide(m[0])) { r.nir++; nirPos.push(m.index); r.exemples.nir ??= m[0].replace(/\s/g, '').slice(0, 1) + ' ** ** ** *** *** **'; garderExtrait(r, 'nir', extrait(t, m.index, m[0].length, 'n° de sécurité sociale')); }
    }
    analyserIdentiteFiscal(t, r);
    for (const m of t.matchAll(/\b(?:mot de passe|mdp|password|passwd|pwd)\s*[:=]\s*(\S{6,40})/gi)) {
        const v = m[1].replace(/[.,;)]+$/, '');
        if (/^(https?:|www\.|<|\[|\*+$|•+$|x+$)/i.test(v) || /^[a-zà-ÿ'’-]+$/i.test(v) && !/[A-Z].*[a-z]|[a-z].*[A-Z]/.test(v.slice(1))) continue;
        const sortes = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter((re) => re.test(v)).length;
        if (sortes < 2 || /^\d+$/.test(v) || /^[A-Z][a-zà-ÿ]+$/.test(v)) continue;
        r.mdp++; garderExtrait(r, 'mdp', extrait(t, m.index + m[0].length - m[1].length, m[1].length, 'mot de passe'));
    }
    r.courriels = new Set((t.match(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g) || []).map((x) => x.toLowerCase())).size;
    r.telephones = new Set((t.match(/(?<![\d\/=_-])(?:\+33\s?|0)[1-9](?:([\s.-]?)\d{2}(?:\1\d{2}){3})(?![\d\/_-])/g) || []).map((x) => x.replace(/\D/g, '').replace(/^33/, '0'))).size;
    const tn = replier(t);
    const pers = personnesDe(t, nirPos);
    r.preuves.personnes = pers.vus;
    const posSante = [];
    const sante = compterTermes(tn, TERMES_SANTE, posSante);
    const occ = [...sante.values()].reduce((a, b) => a + b, 0);
    if (sante.size >= 3 && occ >= 4) {
        r.preuves.sante = [...sante].sort((a, b) => b[1] - a[1]).slice(0, 8);
        const l = lienPersonnes(posSante, pers);
        r.preuves.santeLies = l.lies; r.preuves.santeLien = l;
        if (l.lie) { r.sante = occ; r.exemples.sante = [...sante.keys()].slice(0, 4).join(', '); }
        else r.santeGeneral = occ;
    }
    const tnSyndical = effacer(effacer(effacer(tn, ORGANISMES_SYNDICAT), SIGLES_SYNDICAT), INSTANCES_SYNDICAT);
    for (const [cat, termes] of Object.entries(ART9)) {
        const pos = [];
        const tr = compterTermes(cat === 'syndical' ? tnSyndical : tn, termes, pos);
        const n = [...tr.values()].reduce((a, b) => a + b, 0);
        if (tr.size >= 2 || n >= 3) {
            r.preuves.art9[cat] = [...tr].sort((a, b) => b[1] - a[1]).slice(0, 6);
            const l = lienPersonnes(pos, pers);
            r.preuves.art9Lies[cat] = l;
            if (l.lie) r.art9[cat] = n; else r.art9General[cat] = n;
        }
    }
    return r;
}

// ---------------------------------------------------------------- PDF (texte simple, approximatif)
// Chaînes « ( … ) » des blocs de texte BT … ET d'un flux PDF, en une seule passe (temps linéaire). Une expression
// régulière sur un gros flux contenant une parenthèse non fermée reparcourt tout le flux à chaque « ( » (temps
// quadratique) : c'est ce qui bloquait le serveur sur certaines pièces jointes.
function chainesPdf(c) {
    const sortie = [];
    const n = c.length;
    let i = 0;
    while (i < n) {
        const bt = c.indexOf('BT', i);
        if (bt < 0) break;
        let et = c.indexOf('ET', bt + 2);
        if (et < 0) et = n;
        let j = bt + 2;
        while (j < et) {
            if (c[j] !== '(') { j++; continue; }
            let prof = 1, k = j + 1;
            const t = [];
            while (k < n && prof > 0) {
                const ch = c[k];
                if (ch === '\\' && k + 1 < n) {
                    const e = c[k + 1];
                    if (e >= '0' && e <= '7') {
                        let o = '', q = k + 1;
                        while (q < n && o.length < 3 && c[q] >= '0' && c[q] <= '7') o += c[q++];
                        t.push(String.fromCharCode(parseInt(o, 8) & 0xff)); k = q; continue;
                    }
                    t.push(e === 'n' || e === 'r' || e === 't' ? ' ' : e === 'b' || e === 'f' ? '' : e); k += 2; continue;
                }
                if (ch === '(') prof++;
                else if (ch === ')' && --prof === 0) break;
                t.push(ch); k++;
            }
            const chaine = t.join('');
            // Du texte : peu d'octets de contrôle, et surtout des lettres, chiffres et espaces (pas une soupe de signes).
            const illisibles = (chaine.match(/[\x00-\x08\x0e-\x1f\x7f-\x9f]/g) || []).length;
            const lisibles = (chaine.match(/[A-Za-z0-9À-ÿ\s]/g) || []).length;
            if (!chaine.length || (illisibles / chaine.length < 0.05 && (chaine.length < 4 || lisibles / chaine.length >= 0.6))) sortie.push(chaine);
            j = k + 1;
            if (j > et) { const e2 = c.indexOf('ET', j); et = e2 < 0 ? n : e2; }
        }
        sortie.push(' ');
        i = et + 2;
    }
    return sortie.join('');
}

function textePdf(buf) {
    const morceaux = [];
    const s = buf.toString('latin1');
    let total = 0;
    for (const m of s.matchAll(/stream\r?\n/g)) {
        const debut = m.index + m[0].length;
        const fin = s.indexOf('endstream', debut);
        if (fin < 0 || fin - debut > 8 * 1024 * 1024) continue;
        let flux = buf.subarray(debut, fin);
        try { flux = zlib.inflateSync(flux); } catch { continue; }
        // Un flux de contenu de page est écrit en opérateurs ASCII (BT … Tf … Tj … ET). Une image, une police ou un
        // profil de couleur compressés sont binaires : les octets « T » et « j » y apparaissent par hasard et
        // donnaient des centaines de milliers de caractères de bruit (fausses adresses, faux numéros).
        const tete = flux.subarray(0, 4096);
        let ascii = 0;
        for (const b of tete) if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127)) ascii++;
        if (!tete.length || ascii / tete.length < 0.9) continue;
        const c = flux.toString('latin1');
        if (!/\bBT\b/.test(c) || !/\bT[Jj]\b/.test(c)) continue;
        morceaux.push(chainesPdf(c));
        morceaux.push('\n');
        total += c.length;
        if (total > 20 * 1024 * 1024) break;
    }
    return morceaux.join(' ');
}

// ---------------------------------------------------------------- Point d'entrée
const EXTENSIONS_ANALYSEES = ['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'odt', 'ods', 'odp', 'csv', 'txt', 'md', 'rtf', 'eml', 'htm', 'html', 'xml', 'json', 'pdf'];

/**
 * Analyse le contenu d'un document. nom sert à choisir le format. Retourne null si rien n'est trouvé,
 * sinon { niveau (1 à 3), types: [...], listes: [...], texte: {...} }.
 */
function analyserDocument(nom, buf) {
    const ext = String(nom).toLowerCase().split('.').pop();
    let texte = '';
    let feuilles = [];
    try {
        if (['docx', 'docm', 'pptx', 'xlsx', 'xlsm', 'odt', 'ods', 'odp'].includes(ext)) {
            const zip = lireZip(buf);
            if (ext.startsWith('xls')) { feuilles = feuillesXlsx(zip); texte = feuilles.map((f) => f.lignes.map((l) => l.join(' \t ')).join('\n')).join('\n'); }
            else if (ext === 'ods') { const c = zip.get('content.xml'); if (c) { const xml = c().toString('utf8'); feuilles = feuillesOds(xml); texte = sansBalises(xml); } }
            else if (ext === 'docx' || ext === 'docm') { const d = zip.get('word/document.xml'); if (d) texte = sansBalises(d().toString('utf8')); }
            else if (ext === 'pptx') texte = [...zip].filter(([n]) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).map(([, l]) => sansBalises(l().toString('utf8'))).join('\n');
            else { const c = zip.get('content.xml'); if (c) texte = sansBalises(c().toString('utf8')); }
        } else if (ext === 'pdf') texte = textePdf(buf);
        else {
            texte = buf.toString('utf8');
            if (texte.includes('\uFFFD')) texte = buf.toString('latin1');
            if (ext === 'csv') feuilles = feuilleCsv(texte);
            if (['htm', 'html', 'xml', 'rtf'].includes(ext)) texte = texte.replace(/<[^>]+>|\\[a-z]+\d* ?/g, ' ');
        }
    } catch { return avecNom(null, nom); }
    return avecNom(conclure(analyserTexte(texte), feuilles.map(analyserFeuille).filter(Boolean)), nom);
}

/** Conclusion commune : niveau et types à partir des détections. */
function conclure(t, listes = []) {
    const types = [];
    if (t.iban) types.push('IBAN');
    if (t.carte) types.push('carte bancaire');
    if (t.nir) types.push('NIR');
    if (t.cni || t.passeport || t.mrz) types.push('pièce d\'identité');
    if (t.fiscal || t.avisImpot) types.push('fiscal');
    if (t.sante) types.push('santé');
    for (const k of Object.keys(t.art9)) types.push(k === 'judiciaire' ? 'judiciaire' : `art. 9 : ${k}`);
    if (t.mdp) types.push('mot de passe');
    if (listes.length) types.push('liste nominative');
    if (t.courriels >= 30) types.push('adresses mail');
    if (t.telephones >= 30) types.push('téléphones');
    let niveau = 0;
    if (listes.length) niveau = Math.max(...listes.map((l) => l.niveau));
    if (t.mdp || t.courriels >= 30 || t.telephones >= 30) niveau = Math.max(niveau, 1);
    if (t.mdp) niveau = Math.max(niveau, 2);
    if (t.iban || t.carte || t.nir || t.cni || t.passeport || t.mrz || t.fiscal || t.avisImpot || t.sante || Object.keys(t.art9).length) niveau = 3;
    // Un thème de santé ou d'opinion qui ne vise personne (guide, procédure, article) n'est pas une donnée personnelle :
    // il ne suffit pas à signaler le document. S'il est signalé pour une autre raison, l'explication le mentionne.
    if (!niveau) return null;
    return { niveau, types, listes, texte: t, raisons: raisons(t, listes, niveau) };
}

const fois = (l) => l.map(([k, n]) => (n > 1 ? `« ${k} » ×${n}` : `« ${k} »`)).join(', ');
/** Explication en clair du classement d'un document (sans aucune valeur trouvée). */
function raisons(t, listes, niveau) {
    const out = [];
    const p = t.preuves || {};
    const pers = Object.entries(p.personnes || {}).map(([k, n]) => `${k} ×${n}`).join(', ');
    const detail = (l) => (!l || !l.total ? '' : !l.lies ? `aucune des ${l.total} occurrences n'est près d'une personne identifiable` : `${l.lies} occurrence${l.lies > 1 ? 's' : ''} sur ${l.total} près d'une personne identifiable, ${l.personnes} personne${l.personnes > 1 ? 's' : ''} différente${l.personnes > 1 ? 's' : ''}`);
    const ou = (cle) => (t.extraits?.[cle]?.length ? ` Trouvé ici : ${t.extraits[cle].map((x) => `« ${x} »`).join(' ; ')}` : '');
    if (t.iban) out.push(`${t.iban} IBAN valide${t.iban > 1 ? 's' : ''} (clé de contrôle vérifiée) : coordonnées bancaires.${ou('iban')}`);
    if (t.carte) out.push(`${t.carte} numéro${t.carte > 1 ? 's' : ''} de carte bancaire valide${t.carte > 1 ? 's' : ''} (contrôle de Luhn).${ou('carte')}`);
    if (t.nir) out.push(`${t.nir} numéro${t.nir > 1 ? 's' : ''} de sécurité sociale valide${t.nir > 1 ? 's' : ''} (clé vérifiée).${ou('nir')}`);
    if (t.mrz) out.push(`${t.mrz} bande${t.mrz > 1 ? 's' : ''} MRZ de pièce d'identité française (clés de contrôle OACI vérifiées) : copie de CNI ou de passeport.${ou('mrz')}`);
    const pi = (n, nom) => `${n} ${nom}${n > 1 ? 's' : ''}`;
    if (t.passeport) out.push(`${pi(t.passeport, 'numéro')} de passeport (format 99AA99999, mot « passeport » à proximité).${ou('passeport')}`);
    if (t.cni) out.push(`${pi(t.cni, 'numéro')} de carte d'identité (mot « carte d'identité » ou « CNI » à proximité).${ou('cni')}`);
    if (t.fiscal) out.push(`${pi(t.fiscal, 'numéro')} fiscal${t.fiscal > 1 ? 'aux' : ''} valide${t.fiscal > 1 ? 's' : ''} (clé modulo 511 vérifiée, contexte fiscal).${ou('fiscal')}`);
    if (t.avisImpot) out.push(`Avis d'imposition ou de situation déclarative (${t.avisImpot} marqueurs propres au document de la DGFiP) : revenus d'un foyer.`);
    if (t.mdp) out.push(`${t.mdp} mot${t.mdp > 1 ? 's' : ''} de passe écrit${t.mdp > 1 ? 's' : ''} en clair.${ou('mdp')}`);
    if (t.sante) out.push(`Termes de santé (${fois(p.sante)}) : ${detail(p.santeLien)} (${pers}). Ils concernent des personnes : donnée de santé, donc sensible.`);
    else if (t.santeGeneral) out.push(`Termes de santé (${fois(p.sante)}) : ${pers ? detail(p.santeLien) : 'aucune personne identifiable dans le texte'}. Le document parle de santé en général, pas d'une personne : ce n'est pas une donnée personnelle.`);
    for (const [k, l] of Object.entries(p.art9 || {})) {
        const nom = k === 'judiciaire' ? 'Termes judiciaires' : `Termes « ${k} » (article 9 du RGPD)`;
        const li = p.art9Lies?.[k];
        if (t.art9[k]) out.push(`${nom} (${fois(l)}) : ${detail(li)} (${pers}). Ils concernent des personnes : donnée sensible.`);
        else out.push(`${nom} (${fois(l)}) : ${li?.lies ? detail(li) : 'aucune personne identifiable à proximité'}. Sujet général, pas une information sur quelqu'un : ce n'est pas une donnée personnelle.`);
    }
    for (const l of listes) out.push(`Tableau${l.feuille ? ` « ${l.feuille} »` : ''} de ${l.lignes} lignes avec des colonnes de type ${l.colonnes.join(', ')} : liste de personnes${l.niveau >= 3 ? ' avec des données sensibles ou des identifiants' : ''}.`);
    if (t.courriels >= 30) out.push(`${t.courriels} adresses mail différentes.`);
    if (t.telephones >= 30) out.push(`${t.telephones} numéros de téléphone différents.`);
    out.push(`Niveau retenu : ${['', 'à vérifier', 'personnel', 'sensible'][niveau]}.`);
    return out;
}

module.exports = { analyserDocument, analyserTexte, conclure, ibanValide, carteValide, nirValide, numeroFiscalValide, mrzValides, analyserNom, avecNom, cleMrz, EXTENSIONS_ANALYSEES };
