// Del-Ivry : outils communs (formats, accès à l'API AppDSI et à l'agent local du poste).
import type { CSSProperties } from 'react';

export const fmtTaille = (o: number): string => {
  if (!o) return '0 o';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(o) / Math.log(1024)));
  return `${(o / 1024 ** i).toLocaleString('fr-FR', { maximumFractionDigits: i >= 3 ? 1 : 0 })} ${u[i]}`;
};
export const fmtNb = (n: number): string => n.toLocaleString('fr-FR');
export const fmtDuree = (s: number): string => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`);
export const fmtJour = (jour: number): string => new Date(jour * 864e5).toLocaleDateString('fr-FR');

/** API AppDSI (boîte mail de l'agent connecté, infos Studio IRS). */
export async function api<T>(chemin: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`/api/del-ivry${chemin}`, {
    method: options.method || 'GET',
    headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || `Erreur ${r.status}`);
  return j as T;
}

/** Agent Del-Ivry du poste (lancé par VibeConnect dans la session de l'agent) : 127.0.0.1 uniquement. */
export const AGENT = 'http://127.0.0.1:47810';
export async function agent<T>(chemin: string, body?: unknown): Promise<T> {
  const r = await fetch(`${AGENT}${chemin}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Del-Ivry': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || `Erreur ${r.status}`);
  return j as T;
}

export interface EtatAgent {
  version: string; poste: string; utilisateur: string;
  cibles: Record<string, { nom: string; racine: string; present: boolean; analyse: string | null; derniere?: DerniereAnalyse | null }>;
}
/** Dernière analyse complète d'une cible (gardée par l'agent, même après redémarrage). */
export interface DerniereAnalyse {
  fin: number; vigilances: number | null; sensibles: number | null; rgpd: boolean;
  utilOctets?: number; utilFichiers?: number; perduTotal?: number; nbDoublons?: number; gros?: number; grosOctets?: number; bases?: number;
  categories?: [string, number, number][]; ages?: [string, number, number][]; niveaux?: Record<string, number>; types?: Record<string, number>;
}
export const fmtDerniere = (x?: DerniereAnalyse | null) => {
  if (!x?.fin) return 'Jamais analysé sur ce poste';
  const d = new Date(x.fin);
  const v = x.vigilances == null ? '' : ` · ${x.vigilances} vigilance${x.vigilances > 1 ? 's' : ''}${x.sensibles ? ` dont ${x.sensibles} sensible${x.sensibles > 1 ? 's' : ''}` : ''}`;
  return `Dernière analyse complète : ${d.toLocaleDateString('fr-FR')} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}${v}`;
};

/** Niveau RGPD : 1 = à vérifier, 2 = données personnelles, 3 = données sensibles. */
export const NIVEAUX: Record<number, { label: string; couleur: string; fond: string }> = {
  1: { label: 'À vérifier', couleur: '#92400e', fond: '#fef3c7' },
  2: { label: 'Personnel', couleur: '#9a3412', fond: '#ffedd5' },
  3: { label: 'Sensible', couleur: '#991b1b', fond: '#fee2e2' },
};

export interface TexteRgpd {
  iban: number; carte: number; nir: number; mdp: number; courriels: number; telephones: number; sante: number; art9: string[]; exemples: string[];
}
export interface ResultatRgpd {
  niveau: number; types: string[];
  listes?: { feuille: string; lignes: number; colonnes: string[]; niveau: number }[];
  texte?: TexteRgpd;
  /** Pourquoi le document est signalé (phrases en clair, sans les valeurs trouvées). */
  raisons?: string[];
}

const PALETTE = ['#0078a4', '#16a34a', '#d97706', '#7c3aed', '#db2777', '#0891b2', '#65a30d', '#dc2626', '#4f46e5', '#ca8a04', '#0d9488', '#9333ea'];
export function couleurDe(cle: string): string {
  let h = 0;
  for (let i = 0; i < cle.length; i++) h = (h * 31 + cle.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}

export const styles = {
  bouton: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', color: '#1e293b', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' } as CSSProperties,
  boutonPrimaire: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, border: 'none', background: '#0078a4', color: '#fff', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer' } as CSSProperties,
  boutonDanger: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, border: 'none', background: '#b91c1c', color: '#fff', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer' } as CSSProperties,
  carte: { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 16 } as CSSProperties,
  table: { width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' } as CSSProperties,
  th: { textAlign: 'left', padding: '6px 8px', borderBottom: '2px solid #e2e8f0', color: '#475569', fontWeight: 700, position: 'sticky', top: 0, background: '#f8fafc' } as CSSProperties,
  td: { padding: '5px 8px', borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' } as CSSProperties,
  onglet: (actif: boolean): CSSProperties => ({ padding: '8px 14px', border: 'none', borderBottom: actif ? '3px solid #0078a4' : '3px solid transparent', background: 'none', fontWeight: actif ? 700 : 500, color: actif ? '#0078a4' : '#475569', cursor: 'pointer', fontSize: '0.88rem' }),
};
