// Impressions du module Projets : portefeuille (liste affichée), méthode projets et revue trimestrielle DG.
// Le document est construit dans un cadre masqué puis envoyé à la boîte d'impression
// du navigateur (qui permet aussi « Enregistrer au format PDF »).

export const SEUIL_PRIORITAIRE = 70;

export interface ProjetImprimable {
  code: string; titre: string; statut: string; score_total: number;
  date_fin_prevue?: string; chef_projet_display_name?: string; chef_projet_username?: string;
  avancement?: number; service_pilote?: string; service_pilote_label?: string;
}

export interface CritereScoring { critere: string; label: string; poids: number; actif: number; }

const ETATS: Record<string, string> = {
  idee: 'Idée', demande_initiale: 'Demande initiale', etude_dsi: 'Étude DSI',
  arbitrage: 'Arbitrage', planification: 'Planification', en_cours: 'En cours',
  en_recette: 'En recette', en_cloture: 'En clôture', cloture: 'Clôturé',
  en_pause: 'En pause', suspendu: 'Suspendu', refuse: 'Refusé', abandonne: 'Annulé',
};
// Ordre de lecture : ce qui est engagé d'abord, le réservoir d'idées à la fin.
const ORDRE_ETATS = ['arbitrage', 'etude_dsi', 'planification', 'en_cours', 'en_recette', 'en_cloture',
  'demande_initiale', 'en_pause', 'suspendu', 'cloture', 'refuse', 'abandonne', 'idee'];
const ETATS_SANS_RETARD = ['idee', 'cloture', 'refuse', 'abandonne'];

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const dateFr = (d?: string) => d && /^\d{4}-\d{2}-\d{2}/.test(d)
  ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—';

const tableau = (entetes: string[], lignes: string[][], largeurs: string[]) =>
  `<table><colgroup>${largeurs.map(l => `<col style="width:${l}">`).join('')}</colgroup>` +
  `<thead><tr>${entetes.map(e => `<th>${e}</th>`).join('')}</tr></thead>` +
  `<tbody>${lignes.map(l => `<tr>${l.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

const CSS = `
@page{size:A4;margin:14mm 13mm 16mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:10.5pt/1.4 "Segoe UI",Arial,sans-serif;color:#1c2430;margin:0}
.sur{font-size:9pt;letter-spacing:.06em;text-transform:uppercase;color:#5b6778}
h1{font-size:22pt;margin:2mm 0 0;color:#10325c}
.chapo{margin:1mm 0 6mm;color:#5b6778}
h2{font-size:13.5pt;color:#10325c;border-bottom:2px solid #10325c;padding-bottom:1.5mm;margin:7mm 0 3mm;break-after:avoid}
h3{font-size:11pt;color:#10325c;margin:4mm 0 1.5mm;break-after:avoid}
p{margin:0 0 3mm}
ul,ol{margin:0 0 3mm;padding-left:5mm}
.chiffres{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm}
.chiffres div{border:1px solid #d5dce6;border-radius:2mm;padding:3mm 4mm}
.chiffres b{display:block;font-size:19pt;line-height:1.1;color:#10325c}
.chiffres span{font-size:9pt;color:#5b6778}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9.5pt;margin-bottom:3mm}
thead{display:table-header-group}
th{text-align:left;font-weight:600;background:#eef2f7;padding:1.6mm 2mm;border-bottom:1px solid #b9c4d3}
td{padding:1.5mm 2mm;border-bottom:1px solid #e2e7ee;vertical-align:top;overflow-wrap:anywhere}
tr{break-inside:avoid}
.retard{color:#a6431c;font-weight:600}
.note{font-size:8.5pt;color:#5b6778}
.br{break-before:page}
.br>h2:first-child{margin-top:0}
.chiffres.six{grid-template-columns:repeat(3,1fr)}
.chiffres .fort{background:#e8f0fb;border-color:#2a6fc9}
.chiffres .alerte b{color:#a6431c}
.barre{display:flex;align-items:center;margin:1.2mm 0;font-size:9.5pt}
.barre span{width:32mm}.barre i{display:block;height:3.6mm;background:#2a6fc9;border-radius:0 1mm 1mm 0;min-width:1mm}.barre b{margin-left:2mm}
.jauge{position:relative;background:#eef2f7;height:4.4mm;margin-right:7mm}
.jauge i{display:block;height:100%;background:#9dbbe4}.jauge b{position:absolute;right:-6.5mm;top:0;line-height:4.4mm}
.etiquette{display:inline-block;border:1px solid #a6431c;color:#a6431c;border-radius:1mm;padding:0 1.8mm;font-size:8.5pt;white-space:nowrap}
h3 small{font-weight:400;color:#5b6778;margin-left:1.5mm}
.colonnes{columns:2;column-gap:7mm}
.groupe{break-inside:avoid}
.groupe.long{break-inside:auto}
.groupe ul{list-style:none;margin:0;padding:0;font-size:8.5pt;line-height:1.25}
.groupe li{display:flex;gap:2mm;padding:.45mm 0;border-bottom:1px solid #eef2f7}
.groupe li span{color:#5b6778;min-width:6mm}
`;

function imprimer(titre: string, corps: string) {
  const cadre = document.createElement('iframe');
  cadre.setAttribute('aria-hidden', 'true');
  cadre.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  cadre.onload = () => {
    const fenetre = cadre.contentWindow;
    if (!fenetre) return;
    fenetre.onafterprint = () => cadre.remove();
    fenetre.focus();
    fenetre.print();
  };
  cadre.srcdoc = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(titre)}</title>` +
    `<style>${CSS}</style></head><body>${corps}</body></html>`;
  document.body.appendChild(cadre);
}

const entete = (titre: string, chapo: string) =>
  `<div class="sur">Ville d’Ivry-sur-Seine · Direction des systèmes d’information</div>` +
  `<h1>${titre}</h1><p class="chapo">${chapo}</p>`;

export function imprimerPortefeuille(projets: ProjetImprimable[], filtre: boolean) {
  const maintenant = new Date();
  const aujourdhui = maintenant.toLocaleDateString('sv-SE'); // AAAA-MM-JJ, heure locale
  const score = (p: ProjetImprimable) => Math.round(Number(p.score_total) || 0);
  const numero = (p: ProjetImprimable) => esc((p.code || '').replace(/^PROJ-\d{4}-/, ''));
  const etat = (s: string) => esc(ETATS[s] || s);
  const enRetard = (p: ProjetImprimable) =>
    !!p.date_fin_prevue && p.date_fin_prevue.slice(0, 10) < aujourdhui && !ETATS_SANS_RETARD.includes(p.statut);
  const parScore = (a: ProjetImprimable, b: ProjetImprimable) =>
    score(b) - score(a) || (a.titre || '').localeCompare(b.titre || '');

  const idees = projets.filter(p => p.statut === 'idee');
  const engages = projets.filter(p => !['idee', 'cloture', 'refuse', 'abandonne'].includes(p.statut));
  const notes = projets.filter(p => score(p) > 0).sort(parScore);
  const prioritaires = notes.filter(p => score(p) >= SEUIL_PRIORITAIRE);
  const etats = [...ORDRE_ETATS, ...new Set(projets.map(p => p.statut).filter(s => !ORDRE_ETATS.includes(s)))];

  // Page 1 : chiffres clés, répartition par état, projets prioritaires
  let corps = entete('Portefeuille des projets numériques',
    `Situation au ${maintenant.toLocaleDateString('fr-FR')}${filtre ? ' — sélection filtrée' : ''}`);
  corps += `<div class="chiffres six">` + ([
    [projets.length, 'fiches projets', ''],
    [engages.length, 'demandées ou engagées', ''],
    [idees.length, 'idées non lancées', ''],
    [projets.filter(enRetard).length, 'dates de fin dépassées', 'alerte'],
    [notes.length, 'projets notés', ''],
    [prioritaires.length, `prioritaires (score ${SEUIL_PRIORITAIRE} et plus)`, 'fort'],
  ] as const).map(([n, l, c]) => `<div class="${c}"><b>${n}</b><span>${l}</span></div>`).join('') + `</div>`;

  const compte = etats.map(s => ({ s, n: projets.filter(p => p.statut === s).length })).filter(x => x.n);
  const max = Math.max(1, ...compte.map(x => x.n));
  corps += `<h2>Où en sont les projets</h2>` + compte.map(x =>
    `<div class="barre"><span>${etat(x.s)}</span><i style="width:${(x.n / max) * 68}%"></i><b>${x.n}</b></div>`).join('');

  if (prioritaires.length) {
    corps += `<h2>Projets prioritaires</h2>` + tableau(
      ['N°', 'Projet', 'État', 'Score', 'Fin prévue'],
      prioritaires.map(p => [numero(p), esc(p.titre), etat(p.statut), `<b>${score(p)}</b>`, dateFr(p.date_fin_prevue)]),
      ['8%', '52%', '18%', '9%', '13%']);
  }

  // Projets notés, du plus au moins prioritaire
  if (notes.length) {
    corps += `<section class="br"><h2>Projets notés, du plus au moins prioritaire</h2>` + tableau(
      ['N°', 'Projet', 'État', 'Score', 'Avancement'],
      notes.map(p => [numero(p), esc(p.titre), etat(p.statut),
        `<div class="jauge"><i style="width:${Math.min(100, score(p))}%"></i><b>${score(p)}</b></div>`,
        `${Number(p.avancement) || 0} %`]),
      ['7%', '48%', '15%', '18%', '12%']) +
      `<p class="note">Score global sur 100, calculé sur les critères pondérés. Les projets absents de cette liste ne sont pas encore notés.</p></section>`;
  }

  // Projets demandés ou engagés, par état
  if (engages.length) {
    corps += `<section class="br"><h2>Projets demandés ou engagés</h2><p>« En retard » : la date de fin prévue est passée.</p>`;
    for (const s of etats) {
      const groupe = engages.filter(p => p.statut === s).sort(parScore);
      if (!groupe.length) continue;
      corps += `<h3>${etat(s)} <small>${groupe.length}</small></h3>` + tableau(
        ['N°', 'Projet', 'Chef de projet', 'Score', 'Avanc.', 'Fin prévue', ''],
        groupe.map(p => [numero(p), esc(p.titre), esc(p.chef_projet_display_name || p.chef_projet_username || '—'),
          score(p) ? String(score(p)) : '—', `${Number(p.avancement) || 0} %`, dateFr(p.date_fin_prevue),
          enRetard(p) ? '<span class="etiquette">En retard</span>' : '']),
        ['6%', '37%', '19%', '7%', '8%', '12%', '11%']);
    }
    corps += `</section>`;
  }

  // Projets terminés ou écartés
  const termines = projets.filter(p => ['cloture', 'refuse', 'abandonne'].includes(p.statut));
  if (termines.length) {
    corps += `<h2>Projets terminés ou écartés</h2>` + tableau(['N°', 'Projet', 'État'],
      termines.map(p => [numero(p), esc(p.titre), etat(p.statut)]), ['8%', '72%', '20%']);
  }

  // Réservoir d'idées, regroupé par service pilote
  if (idees.length) {
    const groupes = new Map<string, ProjetImprimable[]>();
    for (const p of idees) {
      const cle = p.service_pilote_label || p.service_pilote || 'Sans service';
      groupes.set(cle, [...(groupes.get(cle) || []), p]);
    }
    corps += `<section class="br"><h2>Réservoir d’idées <small>${idees.length}</small></h2>` +
      `<p>Sujets recensés mais non lancés, par service pilote.</p><div class="colonnes">` +
      [...groupes.entries()].sort((a, b) => b[1].length - a[1].length).map(([nom, liste]) =>
        `<div class="groupe${liste.length > 18 ? ' long' : ''}"><h3>${esc(nom)} <small>${liste.length}</small></h3><ul>${liste.sort((a, b) => numero(a).localeCompare(numero(b))).map(p =>
          `<li><span>${numero(p)}</span>${esc(p.titre)}${score(p) ? ` <b>(${score(p)})</b>` : ''}</li>`).join('')}</ul></div>`).join('') +
      `</div></section>`;
  }

  imprimer('Portefeuille des projets numériques', corps);
}

// Repères de notation : plus la note est élevée, plus l'enjeu est fort (donc, pour la
// faisabilité, les dépendances, la complexité et le coût, 5 = le plus difficile ou coûteux).
const REPERES: Record<string, [string, string]> = {
  alignement_strategique: ['Aucun lien affiché', 'Priorité du mandat ou axe du schéma directeur'],
  valeur_metier: ['Confort de quelques agents', 'Gain net pour les habitants ou un service entier'],
  obligation_reglementaire: ['Aucune', 'Obligation avec échéance proche'],
  urgence: ['Peut attendre plus de 2 ans', 'À engager dans les 6 mois'],
  risque_si_non_realise: ['Gêne limitée', 'Arrêt de service, faille ou sanction'],
  impact_transverse: ['Un seul service', 'Plusieurs directions ou toute la ville'],
  faisabilite: ['Solution éprouvée, équipe disponible', 'Solution et ressources incertaines'],
  dependances: ['Autonome', 'Bloqué par d’autres chantiers'],
  complexite: ['Mise en œuvre simple', 'Interfaces, reprise de données, changement lourds'],
  cout_estimatif: ['Faible', 'Élevé, avec charges récurrentes'],
};

export function imprimerMethodoProjets(criteres: CritereScoring[]) {
  const actifs = criteres.filter(c => Number(c.actif) === 1);
  let corps = entete('Méthode de conduite des projets numériques',
    'Version simplifiée pour des chefs de projet qui mènent plusieurs dossiers de front');

  corps += `<h2>Quatre livrables, un plan de communication</h2>`
    + tableau(['Temps du projet', 'Livrable', 'Ce qu’il contient'], [
      ['1. Opportunité', '<b>Note d’opportunité</b>, complétée en <b>charte projet</b> à l’étude', 'Besoin, objectif, bénéfices, acteurs (3 noms), périmètre, coût estimé, calendrier visé, risques ; 2 pages'],
      ['2. Arbitrage', '<b>Note d’arbitrage</b> et décision tracée dans la fiche', 'Score, cas de saisine DG, coût complet, avis DPD/RSSI ; décision, date, conditions'],
      ['3. Réalisation', '<b>Plan projet</b> et <b>journal du projet</b>', 'Lots, jalons, ressources, COPIL ; le journal trace décisions, actions et événements au fil de l’eau'],
      ['4. Clôture', '<b>Bilan de clôture</b>', 'Objectifs atteints, bénéfices réalisés, coût final, écarts, passage en exploitation, retour d’expérience'],
      ['Tout au long', '<b>Plan de communication minimal</b>', 'Une page : qui informer, quand, par quel canal, qui s’en charge (trame au § 8)'],
    ], ['17%', '33%', '50%']);

  corps += `<h2>1. Les six règles du jeu</h2><ol>
<li><b>Un projet, une fiche dans le Hub DSI.</b> C’est la seule source de vérité : pas de version parallèle dans un tableur ou une messagerie.</li>
<li><b>Trois noms avant toute étude</b> : un directeur commanditaire, un chef de projet DSI, un référent métier.</li>
<li><b>Un COPIL pour chaque projet</b>, proportionné à son enjeu. Il décide ; la DSI ne tranche pas seule une question métier.</li>
<li><b>Les documents vivent dans l’espace du projet</b>, jamais en pièce jointe seule ni sur un poste.</li>
<li><b>Une météo sincère, mise à jour toutes les deux semaines.</b> Signaler tôt un retard n’est pas une faute ; le taire en est une.</li>
<li><b>Les métiers sont informés à chaque jalon</b>, sans attendre qu’ils le demandent.</li></ol>`;

  corps += `<h2>2. Le minimum vital du chef de projet</h2>
<p>Un chef de projet de collectivité mène plusieurs dossiers en plus de l’exploitation. La méthode demande peu, mais régulièrement :</p>`
    + tableau(['Quand', 'Quoi', 'Temps'], [
      ['Chaque semaine', 'Mettre à jour tâches, jalons et avancement de chaque projet', '15 min par projet'],
      ['Toutes les 2 semaines', 'Revoir la météo, noter les risques et blocages, préparer la revue de projets', '15 min'],
      ['À chaque COPIL', 'Envoyer l’ordre du jour 5 jours avant, le relevé de décisions sous 48 h, le déposer dans l’espace projet', '1 h'],
      ['Chaque mois', 'Lever les alertes « informations manquantes » signalées par le Hub', '30 min'],
      ['Chaque trimestre', 'Pour un projet DG : vérifier la fiche avant le comité d’arbitrage et de suivi', '30 min'],
    ], ['22%', '60%', '18%']);

  corps += `<h2>3. Cycle de vie et ce qui doit être renseigné</h2>
<p>Le Hub contrôle chaque fiche et affiche une alerte ⚠️ quand une information de base manque pour la phase atteinte (⛔ si elle est bloquante).</p>`
    + tableau(['Étape', 'Ce qui se passe', 'Doit être renseigné à ce stade'], [
      ['1. Demande', 'Le métier exprime le besoin et l’objectif', 'Commanditaire, chef de projet DSI, objectif ; note d’opportunité'],
      ['2. Étude DSI', 'Faisabilité, chiffrage, avis DPD et RSSI', 'Référent métier, bénéfices attendus, coût (investissement et annuel), date de fin visée, notation complète ; note d’opportunité ou charte projet déposée'],
      ['3. Arbitrage', 'Décision par la DSI ou la DG selon le score et les cas de saisine', 'Décision tracée (retenu, sous conditions, différé, refusé) et sa date ; note d’arbitrage'],
      ['4. Planification', 'Découpage, jalons, COPIL constitué', 'Dates de début et de fin, au moins un jalon, COPIL et membres, météo ; plan projet et plan de communication déposés'],
      ['5. Réalisation et recette', 'Travaux, tests, validation par le métier', 'Fiche et journal du projet tenus à jour (au moins une entrée par mois et demi), date de fin non dépassée ; PV de VA puis de VSR'],
      ['6. Clôture', 'Bilan, bénéfices obtenus, passage en exploitation', 'Bénéfices réalisés ; bilan de clôture'],
    ], ['15%', '35%', '50%']) +
    `<p>Une demande courante (matériel, licence, copieur, incident) n’est pas un projet : la DSI la traite sans notation. Un mini-projet n’exige que le socle (noms, objectif, date de fin).</p>`;

  corps += `<h2 class="br">4. Qui fait quoi</h2>` + tableau(['Rôle', 'Responsabilités', 'Ne fait pas'], [
    ['Direction générale', 'Arbitre les projets DG, fixe les priorités entre directions, reçoit chaque trimestre le compte rendu du portefeuille', 'Le suivi au quotidien'],
    ['Directeur commanditaire', 'Porte le besoin et le bénéfice, préside le COPIL, libère les agents de son service, valide la recette, rend compte des bénéfices', 'Déléguer la décision au chef de projet DSI'],
    ['Référent métier', 'Décrit les processus, mobilise les utilisateurs, organise les tests, relaie l’information dans son service', 'Choisir seul la solution technique'],
    ['Chef de projet DSI', 'Cadre, chiffre, planifie, tient la fiche et l’espace documentaire, anime COTECH, prépare le COPIL', 'Arbitrer une question métier ou budgétaire'],
    ['PMO', 'Tient le portefeuille, anime notation et revues, prépare les arbitrages et la revue trimestrielle DG, relance les fiches incomplètes', 'Piloter les projets à la place des chefs de projet'],
    ['DPD et RSSI', 'Avis avant arbitrage sur données personnelles et sécurité', '—'],
    ['Direction des finances', 'Vérifie le coût complet et l’inscription budgétaire', '—'],
  ], ['20%', '55%', '25%']);

  corps += `<h2>5. Notation sur 100</h2>
<p>Chaque critère est noté de 1 à 5 ; le score additionne les valeurs note ÷ 5 × poids. Plus la note est élevée, plus l’enjeu est fort : pour la faisabilité, les dépendances, la complexité et le coût, 5 désigne la situation la plus difficile ou la plus coûteuse. Le chef de projet propose, le métier commente, le comité de portefeuille valide. Les dix critères sont renseignés avant arbitrage.</p>`;
  corps += tableau(['Critère', 'Poids', 'Note 1', 'Note 5'],
    actifs.map(c => [esc(c.label), String(c.poids), esc(REPERES[c.critere]?.[0] || ''), esc(REPERES[c.critere]?.[1] || '')]),
    ['27%', '9%', '30%', '34%']);

  corps += `<h2>6. Projets DG et autres projets</h2>
<p><b>Un projet est « projet DG » dès que son score atteint ${SEUIL_PRIORITAIRE} sur 100.</b> Il l’est aussi, quel que soit le score, dans les cas suivants (à cocher dans la fiche) :</p><ul>
<li>investissement de plus de 100 000 € TTC, ou charge récurrente de plus de 25 000 € par an (détecté automatiquement d’après les coûts saisis) ;</li>
<li>arbitrage entre directions, ou désaccord entre le métier et la DSI ;</li>
<li>engagement du mandat ou impact direct et visible pour les habitants ;</li>
<li>données sensibles à grande échelle, ou intelligence artificielle touchant les usagers ;</li>
<li>création de postes, ou arrêt d’un projet déjà arbitré par la DG.</li></ul>
<p>Le projet DG porte le badge <b>DG</b> dans le portefeuille. La DG l’arbitre en comité d’arbitrage et de suivi, puis en suit l’avancement chaque trimestre. Les autres projets sont arbitrés par la DSI en comité de portefeuille, qui en rend compte à la DG dans la même revue trimestrielle.</p>
<p>Cinq questions guident toute décision : cap (mandat, schéma directeur), obligation et risque, bénéfice mesurable, coût complet sur 5 ans, capacité à faire. Décisions possibles : retenu, retenu sous conditions, différé avec date de réexamen, refusé avec motif. La décision et sa date sont saisies dans la fiche.</p>`;

  corps += `<h2 class="br">7. Instances</h2>` + tableau(['Instance', 'Membres', 'Rythme', 'À quoi elle sert'], [
    ['Comité d’arbitrage et de suivi des projets', 'DG, DSI, PMO', '4 par an', 'Arbitrer les projets DG, suivre leur avancement, recevoir le compte rendu des autres projets, décider de poursuivre, recadrer ou arrêter'],
    ['Comité de portefeuille (DSI)', 'DSI, PMO ; RSSI et DPD au besoin', 'Mensuel', 'Valider les scores, arbitrer sous le seuil, ajuster la charge, préparer le comité DG'],
    ['Revue de projets', 'PMO et chefs de projet', 'Toutes les 2 semaines au plus', 'Avancement, retards, risques, blocages, fiches incomplètes'],
    ['COPIL projet', 'Commanditaire (préside), référent métier, chef de projet DSI ; élu ou DGA pour un projet DG', 'Aux jalons, au moins 2 fois par an', 'Valider périmètre, planning et budget, trancher, prononcer recette et mise en service'],
    ['COTECH projet', 'Chef de projet DSI, référent métier, prestataires', 'Selon le projet', 'Choix techniques et fonctionnels, travaux et tests, préparation du COPIL'],
  ], ['22%', '24%', '16%', '38%']) +
    `<p>Le COPIL est obligatoire pour tout projet. Pour un projet hors DG, un COPIL léger suffit : 30 minutes aux jalons, éventuellement accolé à une réunion de direction. Il est créé dans le volet Gouvernance de la fiche avec ses membres.</p>`;

  corps += `<h2>8. Communiquer avec les métiers : le plan de communication minimal</h2>
<p>Chaque projet dépose, dès la planification, un plan de communication d’une page. Il reprend au moins les cinq moments ci-dessous, en précisant pour chacun le public, le canal (courriel, intranet, réunion de service, affichage) et la date. Le commanditaire signe les messages qui engagent sa direction.</p>` + tableau(['Moment', 'Message', 'Par qui, vers qui'], [
    ['Lancement', 'Pourquoi le projet, ce qui va changer, calendrier, qui contacter', 'Commanditaire, vers les agents concernés'],
    ['Après chaque COPIL', 'Relevé de décisions sous 48 h, déposé dans l’espace projet', 'Chef de projet DSI, vers les membres du COPIL et le référent'],
    ['Avant la mise en service', 'Date, formation, assistance, ce qui s’arrête (J-15 puis J-2)', 'Référent métier, vers les utilisateurs'],
    ['Après la mise en service', 'Premier bilan et réponses aux questions (J+30)', 'Référent métier et chef de projet DSI'],
    ['Chaque trimestre', 'Lettre du portefeuille : décisions de la DG, projets lancés et livrés', 'PMO, vers les directions'],
  ], ['20%', '50%', '30%']) +
    `<p>Les membres d’un projet ont accès à son espace dans le Hub (tâches, documents, décisions) : y renvoyer plutôt que diffuser des pièces jointes.</p>`;

  corps += `<h2>9. Documentation centralisée</h2>
<p>Tout document de projet est déposé dans l’espace documentaire du projet, <b>sous son type normalisé</b> (et non un type saisi à la main), avec ses versions : c’est ce qui permet au Hub de vérifier qu’il est présent. Le kit minimal :</p>`
    + tableau(['Phase', 'Document', 'Obligatoire'], [
      ['Demande', 'Note d’opportunité (type « Fiche de demande »)', 'Oui'], ['Étude DSI', 'Charte projet (2 pages : objectif, périmètre, acteurs, coût, calendrier, risques)', 'Oui'],
      ['Arbitrage', 'Note d’arbitrage', 'Oui'], ['Planification', 'Plan projet ; plan de communication minimal', 'Oui ; oui'],
      ['Tout au long', 'Journal du projet (volet Journal de la fiche) ; comptes rendus de COPIL et de COTECH', 'Oui ; conseillé'], ['Recette', 'PV de VA, PV de VSR', 'Oui'],
      ['Clôture', 'Bilan de clôture ; documentations fonctionnelle, technique, d’exploitation', 'Oui ; conseillé'],
    ], ['18%', '64%', '18%']);

  corps += `<p class="note">Méthode proposée par la DSI. Édition du ${new Date().toLocaleDateString('fr-FR')}.</p>`;
  imprimer('Méthode de conduite des projets numériques', corps);
}

// ── Revue trimestrielle de la Direction générale ──────────────────────────────

export interface ProjetRevue extends ProjetImprimable {
  id: number; meteo?: string; est_dg?: boolean; raisons_dg?: string[];
  completude?: { niveau: string; manques: { code: string; libelle: string; gravite: string }[] };
  decision_arbitrage?: string; date_arbitrage?: string; commentaire_arbitrage?: string;
  budget_investissement?: number | string | null; cout_annuel?: number | string | null;
  commanditaire_display_name?: string; commanditaire_username?: string;
  est_regroupement?: boolean; is_mini_projet?: boolean;
}

const DECISIONS: Record<string, string> = {
  retenu: 'Retenu', retenu_conditions: 'Retenu sous conditions', differe: 'Différé', refuse: 'Refusé',
};
const METEO: Record<string, string> = { soleil: '☀️', nuageux: '⛅', orage: '⛈️' };
const eur = (v: unknown) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? '—'
  : `${(Number(v) / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} k€`);

export function imprimerRevueTrimestrielleDG(projets: ProjetRevue[]) {
  const maintenant = new Date();
  const auj = maintenant.toLocaleDateString('sv-SE');
  const trimestre = Math.floor(maintenant.getMonth() / 3) + 1;
  const debutTrimestre = new Date(maintenant.getFullYear(), (trimestre - 1) * 3, 1).toLocaleDateString('sv-SE');
  // Décisions « depuis le dernier comité » : sur les 3 derniers mois glissants
  const ilYa3Mois = new Date(maintenant.getFullYear(), maintenant.getMonth() - 3, maintenant.getDate()).toLocaleDateString('sv-SE');

  const score = (p: ProjetRevue) => Math.round(Number(p.score_total) || 0);
  const numero = (p: ProjetRevue) => esc((p.code || '').replace(/^PROJ-\d{4}-/, ''));
  const etat = (s: string) => esc(ETATS[s] || s);
  const enRetard = (p: ProjetRevue) => !!p.date_fin_prevue && p.date_fin_prevue.slice(0, 10) < auj && !ETATS_SANS_RETARD.includes(p.statut) && p.statut !== 'en_pause';
  const nomCommanditaire = (p: ProjetRevue) => esc(p.commanditaire_display_name || p.commanditaire_username || '—');
  const alerte = (p: ProjetRevue) => {
    const n = p.completude?.manques.length || 0;
    return n ? `<span class="etiquette" title="${esc(p.completude!.manques.map(m => m.libelle).join(' ; '))}">${n} info${n > 1 ? 's' : ''} manquante${n > 1 ? 's' : ''}</span>` : '';
  };

  const suivis = projets.filter(p => !['idee', 'cloture', 'refuse', 'abandonne'].includes(p.statut) && !p.est_regroupement);
  const dg = suivis.filter(p => p.est_dg);
  const autres = suivis.filter(p => !p.est_dg);
  const aArbitrer = dg.filter(p => ['demande_initiale', 'etude_dsi', 'arbitrage'].includes(p.statut) && !p.decision_arbitrage)
    .sort((a, b) => score(b) - score(a));
  const decisions = projets.filter(p => p.decision_arbitrage && p.date_arbitrage && p.date_arbitrage.slice(0, 10) >= ilYa3Mois)
    .sort((a, b) => (b.date_arbitrage || '').localeCompare(a.date_arbitrage || ''));
  const dgEngages = dg.filter(p => !aArbitrer.includes(p)).sort((a, b) => score(b) - score(a));
  const attention = suivis.filter(p => p.meteo === 'orage' || enRetard(p));
  const incomplets = suivis.filter(p => (p.completude?.manques.length || 0) > 0);
  const livres = projets.filter(p => ['en_cloture', 'cloture'].includes(p.statut));

  let corps = entete(`Revue trimestrielle des projets — T${trimestre} ${maintenant.getFullYear()}`,
    `Comité d’arbitrage et de suivi des projets · situation au ${maintenant.toLocaleDateString('fr-FR')}`);
  corps += `<div class="chiffres six">` + ([
    [dg.length, 'projets DG suivis', 'fort'],
    [aArbitrer.length, 'arbitrages demandés à la DG', aArbitrer.length ? 'alerte' : ''],
    [decisions.length, 'décisions des 3 derniers mois', ''],
    [autres.length, 'autres projets (arbitrage DSI)', ''],
    [attention.length, 'projets en difficulté ou en retard', attention.length ? 'alerte' : ''],
    [incomplets.length, 'fiches incomplètes', incomplets.length ? 'alerte' : ''],
  ] as const).map(([n, l, c]) => `<div class="${c}"><b>${n}</b><span>${l}</span></div>`).join('') + `</div>`;

  corps += `<h2>1. Arbitrages demandés à la Direction générale</h2>`;
  corps += aArbitrer.length ? tableau(['N°', 'Projet', 'Commanditaire', 'Score', 'Invest. / an', 'Pourquoi la DG', 'Décision'],
    aArbitrer.map(p => [numero(p), `${esc(p.titre)}<br>${alerte(p)}`, nomCommanditaire(p), `<b>${score(p)}</b>`,
      `${eur(p.budget_investissement)} / ${eur(p.cout_annuel)}`, esc((p.raisons_dg || []).join(' ; ')),
      '☐ Retenu<br>☐ Sous conditions<br>☐ Différé<br>☐ Refusé']),
    ['6%', '24%', '15%', '7%', '13%', '20%', '15%'])
    : `<p>Aucun projet DG n’attend d’arbitrage.</p>`;
  corps += `<p class="note">Cinq questions : cap (mandat, schéma directeur), obligation et risque, bénéfice mesurable, coût complet sur 5 ans, capacité à faire. Un projet dont la fiche est incomplète peut être différé jusqu’à ce qu’elle soit complétée.</p>`;

  corps += `<h2>2. Décisions prises depuis le dernier comité</h2>`;
  corps += decisions.length ? tableau(['N°', 'Projet', 'Instance', 'Décision', 'Date', 'Conditions, motif, réexamen'],
    decisions.map(p => [numero(p), esc(p.titre), p.est_dg ? 'DG' : 'DSI', esc(DECISIONS[p.decision_arbitrage!] || p.decision_arbitrage),
      dateFr(p.date_arbitrage), esc(p.commentaire_arbitrage || '')]),
    ['6%', '30%', '9%', '16%', '11%', '28%'])
    : `<p>Aucune décision tracée dans les fiches sur la période.</p>`;

  corps += `<section class="br"><h2>3. Avancement des projets DG</h2>`;
  corps += dgEngages.length ? tableau(['N°', 'Projet', 'État', 'Météo', 'Avanc.', 'Fin prévue', 'Chef de projet', 'Alerte'],
    dgEngages.map(p => [numero(p), esc(p.titre), etat(p.statut), METEO[p.meteo || ''] || '—', `${Number(p.avancement) || 0} %`,
      enRetard(p) ? `<span class="retard">${dateFr(p.date_fin_prevue)}</span>` : dateFr(p.date_fin_prevue),
      esc(p.chef_projet_display_name || p.chef_projet_username || '—'), alerte(p)]),
    ['6%', '27%', '12%', '7%', '8%', '11%', '15%', '14%'])
    : `<p>Aucun projet DG engagé.</p>`;
  corps += `</section>`;

  corps += `<h2>4. Compte rendu des autres projets (arbitrés par la DSI)</h2>`;
  const parEtat = ORDRE_ETATS.map(s => ({ s, n: autres.filter(p => p.statut === s).length })).filter(x => x.n);
  const max = Math.max(1, ...parEtat.map(x => x.n));
  corps += parEtat.map(x => `<div class="barre"><span>${etat(x.s)}</span><i style="width:${(x.n / max) * 68}%"></i><b>${x.n}</b></div>`).join('');
  corps += tableau(['N°', 'Projet', 'État', 'Météo', 'Avanc.', 'Fin prévue', 'Score'],
    autres.sort((a, b) => ORDRE_ETATS.indexOf(a.statut) - ORDRE_ETATS.indexOf(b.statut) || score(b) - score(a)).map(p => [
      numero(p), esc(p.titre), etat(p.statut), METEO[p.meteo || ''] || '—', `${Number(p.avancement) || 0} %`,
      enRetard(p) ? `<span class="retard">${dateFr(p.date_fin_prevue)}</span>` : dateFr(p.date_fin_prevue), score(p) ? String(score(p)) : '—']),
    ['6%', '40%', '14%', '7%', '9%', '13%', '11%']);
  if (livres.length) corps += `<p><b>Projets livrés ou en clôture :</b> ${livres.map(p => esc(p.titre)).join(', ')}.</p>`;

  corps += `<section class="br"><h2>5. Points d’attention</h2>`;
  corps += attention.length ? tableau(['N°', 'Projet', 'Arbitrage', 'Signal', 'Chef de projet'],
    attention.map(p => [numero(p), esc(p.titre), p.est_dg ? 'DG' : 'DSI',
      [p.meteo === 'orage' ? '⛈️ météo en difficulté' : '', enRetard(p) ? `fin prévue dépassée (${dateFr(p.date_fin_prevue)})` : ''].filter(Boolean).join(' ; '),
      esc(p.chef_projet_display_name || p.chef_projet_username || '—')]),
    ['6%', '40%', '10%', '26%', '18%'])
    : `<p>Aucun projet en difficulté ni en retard.</p>`;

  corps += `<h2>6. Qualité des fiches projets</h2>`;
  const freq = new Map<string, { libelle: string; n: number }>();
  for (const p of suivis) for (const m of p.completude?.manques || []) {
    const f = freq.get(m.code) || { libelle: m.libelle.replace(/\s*\(.*\)$/, ''), n: 0 };
    f.n++; freq.set(m.code, f);
  }
  corps += `<p>${suivis.length - incomplets.length} fiches complètes sur ${suivis.length} projets suivis.</p>`;
  if (freq.size) corps += tableau(['Information manquante', 'Projets'],
    [...freq.values()].sort((a, b) => b.n - a.n).slice(0, 8).map(f => [esc(f.libelle), String(f.n)]), ['80%', '20%']);
  corps += `</section>`;
  corps += `<p class="note">Document préparé par le PMO à partir du Hub DSI. Projets DG : score ≥ ${SEUIL_PRIORITAIRE}/100 ou cas de saisine. Édition du ${maintenant.toLocaleDateString('fr-FR')} (trimestre commencé le ${dateFr(debutTrimestre)}).</p>`;

  imprimer(`Revue trimestrielle des projets T${trimestre} ${maintenant.getFullYear()}`, corps);
}
