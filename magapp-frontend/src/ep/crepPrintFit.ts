/**
 * Place disponible dans les cadres imprimés du CREP : miroir exact de backend/modules/entretiens/crep-print-layout.js.
 * Compter les caractères ne suffit pas (retours à la ligne, lignes courtes, largeur des lettres) : on découpe le texte
 * en lignes comme le PDF, avec les mêmes métriques Helvetica, et on vérifie qu'il tient en réduisant au besoin la police.
 * La géométrie des cadres vient du serveur (`entretien.crep_print_layout`), qui la calcule pour le modèle de CREP de l'entretien.
 */
import { CHARS, KERN, WIDTHS } from './crepPrintMetrics';

export interface CrepPrintLayout {
  k: number; line: number; max_size: number; min_size: number; step: number; padding: number;
  boxes: Record<string, { w: number; h: number; prefix?: string }>;
}

export interface PrintFit {
  /** Le texte s'imprime en entier. */
  fits: boolean;
  /** Lignes occupées / disponibles à la plus petite taille de police autorisée (jauge de place). */
  used: number;
  capacity: number;
  /** Taille de police (nominale) retenue pour l'impression. */
  size: number;
  maxSize: number;
}

const WIDTH = new Map<string, number>();
Array.from(CHARS).forEach((ch, i) => WIDTH.set(ch, WIDTHS[i]));

/** Espace insécable (U+00A0) : imprimée comme une espace ordinaire. */
const NBSP = new RegExp(String.fromCharCode(160), 'g');

function safeText(text: string): string {
  let out = '';
  for (const ch of String(text ?? '').replace(NBSP, ' ').replace(/\t/g, ' ').replace(/\r/g, '')) {
    out += ch === '\n' || WIDTH.has(ch) ? ch : '?';
  }
  return out;
}

function widthOf(size: number, text: string, k: number): number {
  const chars = Array.from(text);
  let total = 0;
  for (let i = 0; i < chars.length; i++) {
    total += (WIDTH.get(chars[i]) ?? 250) + (i + 1 < chars.length ? (KERN[chars[i] + chars[i + 1]] || 0) : 0);
  }
  return total * ((size * k) / 1000);
}

function countLines(text: string, size: number, maxW: number, k: number): number {
  const m = (t: string) => widthOf(size, t, k);
  let n = 0;
  for (const para of safeText(text).split('\n')) {
    if (para.trim() === '') { n++; continue; }
    let line = '';
    for (const word of para.split(' ')) {
      const test = line ? `${line} ${word}` : word;
      if (m(test) <= maxW) { line = test; continue; }
      if (line) n++;
      let w = word;
      while (m(w) > maxW && w.length > 1) {
        // plus grand préfixe qui tient (au moins 2 caractères, sinon 1) : dichotomie, comme crep-print-layout.js
        let lo = 2, hi = w.length - 1, cut = 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (m(w.slice(0, mid)) <= maxW) { cut = mid; lo = mid + 1; } else hi = mid - 1;
        }
        n++;
        w = w.slice(cut);
      }
      line = w;
    }
    n++;
  }
  return n;
}

/** Ajustement d'un texte dans le cadre imprimé `path` (null si le champ n'a pas de cadre connu). */
export function printFit(layout: CrepPrintLayout | null | undefined, path: string, text: string): PrintFit | null {
  const box = layout?.boxes?.[path];
  if (!layout || !box) return null;
  const { k, line, max_size: maxSize, min_size: minSize, step, padding } = layout;
  const innerW = box.w - 2 * padding, innerH = box.h - 2 * padding;
  const capacity = Math.max(1, Math.floor(innerH / (minSize * line)));
  const value = `${box.prefix || ''}${String(text ?? '')}`.trim();
  if (!value) return { fits: true, used: 0, capacity, size: maxSize, maxSize };
  let size = maxSize;
  let n = countLines(value, size, innerW, k);
  while (size > minSize && n * size * line > innerH) {
    size -= step;
    n = countLines(value, size, innerW, k);
  }
  const maxLines = Math.max(1, Math.floor(innerH / (size * line)));
  const used = size === minSize ? n : countLines(value, minSize, innerW, k);
  return { fits: n <= maxLines, used, capacity, size, maxSize };
}

/** Libellés des cadres (mêmes que crep-print-layout.js côté serveur). */
export const PRINT_LABELS: Record<string, string> = {
  missions: 'Rappel des missions de l’agent·e',
  observations_complementaires: 'Observations complémentaires',
  appreciation_generale: 'Appréciation générale sur l’exercice des missions',
  objectifs_service: 'Rappel des objectifs du service / de la direction',
  'formations.obligatoires': 'Formations obligatoires',
  'formations.metiers': 'Autres formations métiers',
  'formations.parcours': 'Formations liées à l’accompagnement des parcours',
  evolution: 'Évolution des missions et/ou de carrière',
  mobilite: 'Mobilité',
  obs_agent_conditions: 'Observations de l’agent·e sur les conditions de travail',
  obs_agent_entretien: 'Observations de l’agent·e sur l’entretien',
  visa_autorite: 'Observations et visa de l’autorité territoriale',
  ...Object.fromEntries([0, 1, 2, 3].flatMap(i => [
    [`objectifs_ecoules.${i}.objectif`, `Objectif ${i + 1} de l’année écoulée`],
    [`objectifs_ecoules.${i}.observations`, `Observations sur l’objectif ${i + 1} de l’année écoulée`],
    [`objectifs_futurs.${i}.descriptif`, `Objectif ${i + 1} de l’année à venir (descriptif)`],
    [`objectifs_futurs.${i}.moyens`, `Objectif ${i + 1} de l’année à venir (moyens et échéances)`],
  ])),
};

/** Chemins des commentaires du CREP qui ne tiendraient pas à l'impression, avec un libellé lisible. */
export function printOverflows(layout: CrepPrintLayout | null | undefined, crep: unknown, only?: string[], labels: Record<string, string> = PRINT_LABELS): string[] {
  if (!layout) return [];
  const out: string[] = [];
  for (const path of Object.keys(layout.boxes)) {
    if (only && !only.includes(path)) continue;
    const v = path.split('.').reduce<unknown>((o, key) => (o == null ? o : (o as Record<string, unknown>)[key]), crep);
    const f = printFit(layout, path, typeof v === 'string' ? v : '');
    if (f && !f.fits) out.push(`${labels[path] || path} : texte trop long pour le cadre imprimé (${f.used} lignes pour ${f.capacity} au maximum) — raccourcissez-le pour qu’il s’imprime en entier`);
  }
  return out;
}
