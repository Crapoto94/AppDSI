import type { NetworkLink } from './types';

/**
 * Seuils de donnée ancienne :
 *  - en direct (API Liens réseau lue à chaque affichage) : un switch sans information depuis 1 h ;
 *  - en repli sur la base : la synchro quotidienne (04h30) a été manquée au moins une fois.
 */
export const DONNEE_ANCIENNE_MINUTES_LIVE = 60;
export const DONNEE_ANCIENNE_HEURES = 26;

/** Date/heure d'une donnée et son ancienneté (à signaler au-delà du seuil, en minutes). */
export function fraicheur(date?: string | null, seuilMinutes = DONNEE_ANCIENNE_HEURES * 60): { texte: string; ancienne: boolean; heures: number | null } {
  if (!date) return { texte: 'date inconnue', ancienne: true, heures: null };
  const d = new Date(date);
  const heures = (Date.now() - d.getTime()) / 3600000;
  const texte = d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return { texte, ancienne: heures * 60 > seuilMinutes, heures };
}

/** Durée lisible d'un seuil en minutes (« 1 h », « 26 h »). */
export const dureeSeuil = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`);

// Couleur/style d'un lien réseau selon son type et son opérateur.
export function linkStyle(link: NetworkLink): { color: string; weight: number; dashArray?: string } {
  if (link.type === 'OPERATEUR') {
    const c: Record<string, string> = { LINKT: '#f97316', RED: '#ef4444', MOJI: '#8b5cf6' };
    return { color: c[link.operator || ''] || '#64748b', weight: 3, dashArray: '6 6' };
  }
  if (link.type === 'WAN')   return { color: '#3b82f6', weight: 3, dashArray: '8 6' };
  if (link.type === 'LASER') return { color: '#f59e0b', weight: 2, dashArray: '4 3' };
  // FIBRE : ligne pleine verte, épaisseur selon capacité
  const cap = link.capacity || '';
  const weight = cap.includes('40') ? 7 : cap.includes('10') ? 4 : cap.includes('1G') ? 3 : 2;
  return { color: '#16a34a', weight };
}
