import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { FileText } from 'lucide-react';

/**
 * Deux rendus distincts pour un serveur de la cartographie :
 *  - « déclaré » : seulement décrit dans la carto (aucun hôte Studio IRS) → contour pointillé, estompé, icône document ;
 *  - « vu » : hôte supervisé par Studio IRS → contour plein, point d'état (en ligne / hors ligne / charge ≥ 90 %)
 *    et date de dernière remontée.
 * Les statuts viennent de GET /api/carto/irs/statuts (une requête partagée, gardée 60 s).
 */
export type IrsStatut = {
  statut: 'vu' | 'absent' | 'sans_agent'; mode: string;
  hostname?: string; status?: string; last_seen_at?: string | null; tenant_name?: string | null; alerte?: string | null;
};
export const SERVEURS = ['logical_server', 'physical_server'];

/** Statuts par id d'objet ; INDISPONIBLE si Studio IRS (ou la route) ne répond pas : rien n'est alors affiché comme « absent ». */
export const INDISPONIBLE = 'indisponible' as const;
export type IrsStatuts = Record<string, IrsStatut> | typeof INDISPONIBLE;
let cache: { at: number; token: string; p: Promise<IrsStatuts> } | null = null;
const corrections = new Map<string, IrsStatut>();
const abonnes = new Set<() => void>();
/** À appeler après un rattachement : tous les rendus se relisent. */
export const oublierStatuts = () => { cache = null; corrections.clear(); abonnes.forEach((f) => f()); };
/** La fiche (onglet Studio IRS) a lu le statut à jour d'un serveur : tous les rendus s'alignent dessus. */
export const fixerStatut = (id: number, s: IrsStatut) => {
  const k = String(id); const prec = corrections.get(k);
  if (prec && JSON.stringify(prec) === JSON.stringify(s)) return;
  corrections.set(k, s); abonnes.forEach((f) => f());
};

export function useIrsStatuts(token: string | null | undefined, actif = true) {
  const [statuts, setStatuts] = useState<IrsStatuts | null>(null);
  const [tour, setTour] = useState(0);
  useEffect(() => { const f = () => setTour((x) => x + 1); abonnes.add(f); return () => { abonnes.delete(f); }; }, []);
  useEffect(() => {
    if (!actif || !token) return;
    if (!cache || cache.token !== token || Date.now() - cache.at > 60000) {
      cache = {
        at: Date.now(), token,
        p: axios.get('/api/carto/irs/statuts', { headers: { Authorization: `Bearer ${token}` } }).then((r) => (r.data && typeof r.data === 'object' ? r.data : INDISPONIBLE))
          .catch(() => { if (cache) cache.at = Date.now() - 50000; return INDISPONIBLE; }), // nouvel essai dans 10 s
      };
    }
    let vivant = true;
    cache.p.then((x) => { if (vivant) setStatuts(x === INDISPONIBLE ? x : corrections.size ? { ...x, ...Object.fromEntries(corrections) } : x); });
    return () => { vivant = false; };
  }, [token, actif, tour]);
  return statuts;
}

/** Statut d'un objet : null si ce n'est pas un serveur, si les statuts ne sont pas chargés, si Studio IRS est
 *  indisponible ou si le serveur est inconnu de la réponse — jamais « absent » par défaut. */
export function statutDe(statuts: IrsStatuts | null, o: { id: number; type: string; archived?: boolean }): IrsStatut | null {
  if (!statuts || statuts === INDISPONIBLE || !SERVEURS.includes(o.type) || o.archived) return null;
  return statuts[String(o.id)] || null;
}

export const ilYa = (v?: string | null) => {
  if (!v) return '';
  const min = (Date.now() - new Date(v).getTime()) / 60000;
  if (min < 2) return "à l'instant";
  if (min < 60) return `il y a ${Math.round(min)} min`;
  if (min < 48 * 60) return `il y a ${Math.round(min / 60)} h`;
  return `il y a ${Math.round(min / 1440)} j`;
};

/** Couleur du point d'état d'un serveur vu : rouge (charge ≥ 90 %), ambre (hors ligne), vert (en ligne). */
export const couleurEtat = (s: IrsStatut) => (s.alerte ? '#dc2626' : s.status === 'online' ? '#16a34a' : '#f59e0b');
export function infoBulle(s: IrsStatut | null): string | undefined {
  if (!s) return undefined;
  if (s.statut === 'vu') {
    const etat = s.alerte ? `charge élevée (${s.alerte})` : s.status === 'online' ? 'en ligne' : 'hors ligne';
    return `Vu dans Studio IRS — hôte ${s.hostname}${s.tenant_name ? ` (${s.tenant_name})` : ''}, ${etat}, dernière remontée le ${s.last_seen_at ? new Date(s.last_seen_at).toLocaleString('fr-FR') : '—'}`;
  }
  return s.statut === 'sans_agent'
    ? 'Déclaré dans la cartographie — ne porte pas d\'agent Studio IRS (hyperviseur, appliance…)'
    : 'Déclaré dans la cartographie seulement — aucun hôte Studio IRS ne lui correspond';
}

/** Point d'état (serveur vu). */
export function Point({ s, taille = 8 }: { s: IrsStatut; taille?: number }) {
  const c = couleurEtat(s);
  return <span style={{ display: 'inline-block', width: taille, height: taille, borderRadius: '50%', background: c, boxShadow: `0 0 0 2px ${c}33`, flexShrink: 0 }} />;
}

/** Marque compacte à placer devant le nom d'un serveur dans une liste ou un nœud. */
export function MarqueIrs({ s, date = false }: { s: IrsStatut | null; date?: boolean }) {
  if (!s) return null;
  if (s.statut !== 'vu') return <FileText size={11} color="#94a3b8" style={{ flexShrink: 0 }} aria-label="déclaré" />;
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Point s={s} />{date && <span style={{ fontSize: 10.5, color: '#64748b', fontWeight: 400 }}>{ilYa(s.last_seen_at)}</span>}</span>;
}

/** Style d'une boîte (nœud de graphe, carte) : plein pour un serveur vu, pointillé et estompé pour un serveur déclaré. */
export function styleBoite(s: IrsStatut | null, couleur: string, epaisseur = 1.5): React.CSSProperties {
  if (!s) return {};
  return s.statut === 'vu'
    ? { border: `${epaisseur}px solid ${couleur}` }
    : { border: `${epaisseur}px dashed #94a3b8`, opacity: 0.72, background: '#f8fafc' };
}
/** Attributs SVG équivalents (schémas de domaine). */
export function styleSvg(s: IrsStatut | null): React.SVGProps<SVGRectElement> {
  if (!s) return {};
  return s.statut === 'vu' ? {} : { strokeDasharray: '4 3', opacity: 0.72 };
}

/** Badge texte « Vu dans Studio IRS · il y a 3 min » / « Déclaré seulement ». */
/** s : undefined = chargement, null = statut indisponible. */
export function IrsBadge({ s, court = false }: { s?: IrsStatut | null; court?: boolean }) {
  const pill = (fg: string, bg: string, extra: React.CSSProperties = {}): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 5, borderRadius: 999, padding: '1px 8px', fontSize: 11, fontWeight: 700, color: fg, background: bg, whiteSpace: 'nowrap', ...extra });
  if (s === undefined) return <span style={pill('#94a3b8', '#f8fafc')}>Studio IRS …</span>;
  if (!s) return <span style={pill('#94a3b8', '#f8fafc')} title="Statut Studio IRS non disponible pour l'instant">Studio IRS indisponible</span>;
  if (s.statut !== 'vu') {
    return (
      <span style={pill('#475569', '#fff', { border: '1px dashed #94a3b8' })} title={infoBulle(s)}>
        <FileText size={11} /> {s.statut === 'sans_agent' ? (court ? 'Déclaré, sans agent' : 'Déclaré — sans agent') : (court ? 'Déclaré' : 'Déclaré seulement (absent de Studio IRS)')}
      </span>
    );
  }
  const c = couleurEtat(s);
  return (
    <span style={pill(c === '#16a34a' ? '#166534' : c === '#dc2626' ? '#991b1b' : '#92400e', c === '#16a34a' ? '#dcfce7' : c === '#dc2626' ? '#fee2e2' : '#fef3c7', { border: `1px solid ${c}` })} title={infoBulle(s)}>
      <Point s={s} taille={7} /> {court ? 'Vu' : 'Vu dans Studio IRS'} · {s.alerte ? `${s.alerte}, ` : s.status !== 'online' ? 'hors ligne, ' : ''}{ilYa(s.last_seen_at)}
    </span>
  );
}

/** Légende des deux rendus. */
export function LegendeIrs({ style }: { style?: React.CSSProperties }) {
  const boite = (st: React.CSSProperties): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 8px', borderRadius: 6, fontSize: 11.5, background: '#fff', ...st });
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 11.5, color: '#475569', ...style }}>
      <strong style={{ fontSize: 11.5 }}>Serveurs :</strong>
      <span style={boite({ border: '1.5px solid #10b981' })}><Point s={{ statut: 'vu', mode: '', status: 'online' }} /> vu dans Studio IRS (en ligne)</span>
      <span style={boite({ border: '1.5px solid #10b981' })}><Point s={{ statut: 'vu', mode: '', status: 'offline' }} /> vu, hors ligne</span>
      <span style={boite({ border: '1.5px solid #10b981' })}><Point s={{ statut: 'vu', mode: '', status: 'online', alerte: 'x' }} /> vu, charge ≥ 90 %</span>
      <span style={boite({ border: '1.5px dashed #94a3b8', opacity: 0.72, background: '#f8fafc' })}><FileText size={11} color="#94a3b8" /> déclaré dans la carto seulement</span>
    </div>
  );
}
