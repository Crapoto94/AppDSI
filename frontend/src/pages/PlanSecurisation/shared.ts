export interface Lien { objectif: number; niveau: 'principal' | 'contributif'; justification: string | null }
export interface Chantier {
  id: number; titre: string; description: string | null; statut: string; priorite: string; avancement: number;
  responsable: string | null; date_debut: string | null; date_echeance: string | null; prochaine_etape: string | null;
  date_prochain_jalon: string | null; blocages: string | null; updated_at: string; updated_by: string | null;
  objectifs: Lien[]; nb_suivis: number; lead_entite: string | null; entites: string[];
  roles: Record<string, string>; indicateurs: Indicateur[];
}
export interface Objectif { numero: number; pilier: string; titre: string; entites: string }
export interface Referentiel { nom: string; version: string; date: string; statut: string; url: string; avertissement: string }
export interface Indicateur { libelle: string; cible: string | null; frequence: string | null; methode: string | null; valeur: string | null; date_mesure: string | null }
export interface Entite { code: string; label: string }
export interface Agent { nom: string; entite: string }
export interface PlanData { chantiers: Chantier[]; objectifs: Objectif[]; referentiel: Referentiel; entites: Entite[]; agents: Agent[] }
export interface Suivi { id: number; texte: string; statut: string | null; avancement: number | null; auteur: string | null; created_at: string }

export const STATUTS: Record<string, { label: string; color: string; bg: string }> = {
  brouillon: { label: 'Brouillon (à valider)', color: '#9d174d', bg: '#fce7f3' },
  a_lancer: { label: 'À lancer', color: '#475569', bg: '#f1f5f9' },
  en_etude: { label: 'En étude', color: '#6b21a8', bg: '#f3e8ff' },
  planifie: { label: 'Planifié', color: '#1e40af', bg: '#dbeafe' },
  en_cours: { label: 'En cours', color: '#854d0e', bg: '#fef9c3' },
  en_pause: { label: 'En pause', color: '#9a3412', bg: '#ffedd5' },
  termine: { label: 'Terminé', color: '#16a34a', bg: '#dcfce7' },
  abandonne: { label: 'Abandonné', color: '#64748b', bg: '#e2e8f0' },
};

export const PRIORITES: Record<string, { label: string; color: string }> = {
  critique: { label: 'Critique', color: '#991b1b' },
  haute: { label: 'Haute', color: '#c2410c' },
  moyenne: { label: 'Moyenne', color: '#1e40af' },
  basse: { label: 'Basse', color: '#64748b' },
};

export const COUVERTURES = {
  principal: { label: 'Couvert par le plan', color: '#16a34a', bg: '#dcfce7' },
  contributif: { label: 'Couverture partielle', color: '#854d0e', bg: '#fef9c3' },
  aucun: { label: 'Non couvert', color: '#991b1b', bg: '#fee2e2' },
};

export const fmtDate = (d?: string | null) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('fr-FR') : '—');

const today = () => new Date().toLocaleDateString('sv-SE');
/** Un chantier compte dans le plan s'il est validé (hors brouillon) et non abandonné. */
export const isPlanned = (c: Chantier) => c.statut !== 'brouillon' && c.statut !== 'abandonne';
const isOpen = (c: Chantier) => isPlanned(c) && c.statut !== 'termine';
export const isLate = (c: Chantier) => isOpen(c) && !!c.date_echeance && c.date_echeance < today();
export const isMilestonePassed = (c: Chantier) => isOpen(c) && !!c.date_prochain_jalon && c.date_prochain_jalon < today();

export function stats(chantiers: Chantier[]) {
  const actifs = chantiers.filter(isPlanned);
  return {
    total: actifs.length,
    enCours: actifs.filter(c => c.statut === 'en_cours').length,
    termines: actifs.filter(c => c.statut === 'termine').length,
    enRetard: actifs.filter(isLate).length,
    bloques: actifs.filter(c => isOpen(c) && c.blocages).length,
    avancement: actifs.length ? Math.round(actifs.reduce((s, c) => s + c.avancement, 0) / actifs.length) : 0,
  };
}

/** Couverture d'un objectif par les chantiers validés et non abandonnés, brouillons exclus (« prévu au plan », et non « objectif atteint »). */
export function couverture(objectif: number, chantiers: Chantier[]) {
  const lies = chantiers
    .filter(isPlanned)
    .flatMap(c => c.objectifs.filter(o => o.objectif === objectif).map(o => ({ chantier: c, lien: o })));
  const niveau: keyof typeof COUVERTURES = lies.some(l => l.lien.niveau === 'principal') ? 'principal' : lies.length ? 'contributif' : 'aucun';
  return { niveau, lies };
}

const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const entitesDe = (c: Chantier) => [...new Set([...(c.lead_entite ? [c.lead_entite] : []), ...(c.entites ?? [])])];

/** Recherche sans accents sur l'intitulé, le pilote, les entités concernées et leurs agents. */
export function matches(c: Chantier, query: string, entites: Entite[], agents: Agent[]) {
  const codes = entitesDe(c);
  const texte = plain([
    c.titre, c.responsable ?? '',
    ...entites.filter(e => codes.includes(e.code)).map(e => e.label),
    ...agents.filter(a => codes.includes(a.entite)).map(a => a.nom),
  ].join(' | '));
  return plain(query).split(/\s+/).filter(Boolean).every(mot => texte.includes(mot));
}
