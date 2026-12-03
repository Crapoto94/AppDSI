// Impressions du module Projets : portefeuille (liste affichée) et méthode projets.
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
    'Cycle de vie, rôles, notation, arbitrage et instances');

  corps += `<h2>1. Cycle de vie d’un projet</h2><ol>
<li><b>Idée puis demande initiale</b> : expression du besoin et des objectifs.</li>
<li><b>Étude DSI</b> : faisabilité, chiffrage, données personnelles et sécurité.</li>
<li><b>Arbitrage</b> : décision au vu du score et des cas de saisine.</li>
<li><b>Planification</b> : tâches, jalons, ressources.</li>
<li><b>En cours puis recette</b> : réalisation, tests et validation par le métier.</li>
<li><b>Clôture</b> : bilan, bénéfices obtenus, passage en maintenance.</li></ol>
<p>Une demande courante (matériel, licence, incident) n’est pas un projet : la DSI la traite sans notation.</p>`;

  corps += `<h2>2. Rôles</h2>` + tableau(['Rôle', 'Responsabilités'], [
    ['Directeur commanditaire', 'Porte et priorise les besoins, prépare la rencontre budgétaire, mobilise les utilisateurs, préside le comité de pilotage, valide la recette, rend compte des bénéfices'],
    ['Chef de projet DSI', 'Cadre, chiffre, planifie et pilote la réalisation'],
    ['PMO', 'Tient le portefeuille, anime la notation et les revues, prépare les arbitrages'],
    ['DPD et RSSI', 'Donnent un avis avant arbitrage sur les données personnelles et la sécurité'],
    ['Direction des finances', 'Vérifie le coût complet et l’inscription budgétaire'],
  ], ['28%', '72%']);

  corps += `<h2>3. Notation sur 100</h2>
<p>Chaque critère est noté de 1 à 5 ; le score additionne les valeurs note ÷ 5 × poids. Plus la note est élevée, plus l’enjeu est fort : pour la faisabilité, les dépendances, la complexité et le coût, 5 désigne la situation la plus difficile ou la plus coûteuse. Tous les critères sont renseignés avant arbitrage.</p>`;
  corps += tableau(['Critère', 'Poids', 'Note 1', 'Note 5'],
    actifs.map(c => [esc(c.label), String(c.poids), esc(REPERES[c.critere]?.[0] || ''), esc(REPERES[c.critere]?.[1] || '')]),
    ['27%', '9%', '30%', '34%']);

  corps += `<h2>4. Qui arbitre</h2>
<p><b>La direction générale arbitre les projets dont le score atteint ${SEUIL_PRIORITAIRE} sur 100. En dessous, la DSI arbitre et en rend compte.</b></p>
<p>La direction générale est aussi saisie, quel que soit le score, dans les cas suivants :</p><ul>
<li>investissement de plus de 100 000 € TTC, ou charge récurrente de plus de 25 000 € par an ;</li>
<li>arbitrage entre directions, ou désaccord entre le métier et la DSI ;</li>
<li>engagement politique du mandat ou impact direct et visible pour les habitants ;</li>
<li>données sensibles à grande échelle, ou intelligence artificielle touchant les usagers ;</li>
<li>création de postes, ou arrêt d’un projet déjà arbitré par la direction générale.</li></ul>
<p>Cinq questions guident la décision : cap (mandat, schéma directeur), obligation et risque, bénéfice mesurable, coût complet sur 5 ans, capacité à faire. Décisions possibles : retenu, retenu sous conditions, différé avec date de réexamen, refusé avec motif.</p>
<p>Lors de l’arbitrage, par la DSI comme par la DG, chaque projet est confronté au schéma directeur (SDSI) : axe concerné, place dans la trajectoire et dépendances avec les autres chantiers.</p>`;

  corps += `<h2>5. Comitologie</h2>` + tableau(['Groupe', 'Membres', 'Rythme', 'À quoi il sert'], [
    ['Comité d’arbitrage et de suivi des projets', 'DG, DSI, PMO uniquement', '4 par an', 'Arbitrer les projets relevant de la DG, fixer les priorités, suivre leur avancement et décider de poursuivre, recadrer ou arrêter'],
    ['Comité de portefeuille (comité DSI)', 'DSI et PMO ; RSSI et DPD au besoin', '1 fois par mois', 'Valider les scores, arbitrer sous le seuil, ajuster la charge et le planning, préparer les dossiers du comité d’arbitrage'],
    ['Revue de projets', 'PMO et chefs de projet', 'Au plus 1 fois toutes les 2 semaines', 'Faire le point sur l’avancement, les retards, les risques, les blocages et les actions ; remonter les alertes'],
    ['COPIL projet (proposition)', 'Commanditaire et DSI ; un élu selon le projet', 'Aux jalons', 'Valider périmètre, planning et budget, trancher les difficultés, prononcer la recette et la mise en service'],
    ['COTECH projet (proposition)', 'Définis dans le projet avec le groupe projet', 'Défini dans le projet', 'Instruire les choix techniques et fonctionnels, organiser travaux et tests, préparer les décisions du COPIL'],
  ], ['22%', '23%', '15%', '40%']);

  corps += `<p class="note">Méthode proposée par la DSI, à valider. Édition du ${new Date().toLocaleDateString('fr-FR')}.</p>`;

  imprimer('Méthode de conduite des projets numériques', corps);
}
