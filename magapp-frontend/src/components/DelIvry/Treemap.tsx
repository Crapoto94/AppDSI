import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Home } from 'lucide-react';
import { fmtTaille, fmtNb } from './commun';

/** Nœud de la carte : valeur = surface (octets ou nombre), enfants pour descendre. */
export interface Noeud {
  nom: string;
  valeur: number;
  octets: number;
  nombre: number;
  couleur: string;
  enfants?: Noeud[];
  cle: string;
  info?: string;
}

interface Rect { x: number; y: number; w: number; h: number; n: Noeud }

// Disposition « squarified » (Bruls, Huijsen, van Wijk) : rectangles aussi proches du carré que possible.
function disposer(noeuds: Noeud[], x: number, y: number, w: number, h: number): Rect[] {
  const total = noeuds.reduce((s, n) => s + n.valeur, 0);
  if (!total || w <= 0 || h <= 0) return [];
  const echelle = (w * h) / total;
  const items = noeuds.map((n) => ({ n, a: n.valeur * echelle }));
  const out: Rect[] = [];
  let ligne: typeof items = [];
  const pire = (l: typeof items, cote: number) => {
    const s = l.reduce((t, i) => t + i.a, 0);
    let max = 0, min = Infinity;
    for (const i of l) { max = Math.max(max, i.a); min = Math.min(min, i.a); }
    return Math.max((cote * cote * max) / (s * s), (s * s) / (cote * cote * min));
  };
  const poser = (l: typeof items) => {
    const s = l.reduce((t, i) => t + i.a, 0);
    if (w >= h) {
      const lw = s / h; let yy = y;
      for (const i of l) { const ih = i.a / lw; out.push({ x, y: yy, w: lw, h: ih, n: i.n }); yy += ih; }
      x += lw; w -= lw;
    } else {
      const lh = s / w; let xx = x;
      for (const i of l) { const iw = i.a / lh; out.push({ x: xx, y, w: iw, h: lh, n: i.n }); xx += iw; }
      y += lh; h -= lh;
    }
  };
  for (const it of items) {
    const cote = Math.min(w, h);
    if (!ligne.length || pire([...ligne, it], cote) <= pire(ligne, cote)) ligne.push(it);
    else { poser(ligne); ligne = [it]; }
  }
  if (ligne.length) poser(ligne);
  return out;
}

/** Garde les 60 plus gros enfants, le reste regroupé (la carte reste lisible). */
function visibles(n: Noeud): Noeud[] {
  const e = [...(n.enfants || [])].filter((x) => x.valeur > 0).sort((a, b) => b.valeur - a.valeur);
  if (e.length <= 60) return e;
  const reste = e.slice(59);
  return [...e.slice(0, 59), {
    nom: `(${reste.length} autres)`, cle: `${n.cle}/…autres`, couleur: '#94a3b8',
    valeur: reste.reduce((s, x) => s + x.valeur, 0), octets: reste.reduce((s, x) => s + x.octets, 0), nombre: reste.reduce((s, x) => s + x.nombre, 0),
    enfants: reste,
  }];
}

export default function Treemap({ racine, hauteur = 460, selection, onSelection, auQuai }: {
  racine: Noeud; hauteur?: number; selection: Noeud | null; onSelection: (n: Noeud | null, chemin: Noeud[]) => void; auQuai?: (n: Noeud) => boolean;
}) {
  const [chemin, setChemin] = useState<Noeud[]>([racine]);
  const boite = useRef<HTMLDivElement>(null);
  const [largeur, setLargeur] = useState(900);
  // Nouvelle carte (après « Vider le quai », changement de filtre) : on reste dans le dossier ouvert s'il existe encore.
  useEffect(() => {
    setChemin((avant) => {
      const c = [racine];
      for (const n of avant.slice(1)) {
        const suivant = c[c.length - 1].enfants?.find((x) => x.cle === n.cle);
        if (!suivant) break;
        c.push(suivant);
      }
      return c;
    });
  }, [racine]);
  useEffect(() => {
    const el = boite.current; if (!el) return;
    const ro = new ResizeObserver(() => setLargeur(el.clientWidth));
    ro.observe(el); setLargeur(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const courant = chemin[chemin.length - 1];
  const rects = useMemo(() => disposer(visibles(courant), 0, 0, largeur, hauteur), [courant, largeur, hauteur]);
  const entrer = (n: Noeud) => { if (n.enfants?.length) { const c = [...chemin, n]; setChemin(c); onSelection(null, c); } };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', fontSize: '0.8rem', marginBottom: 8, color: '#475569' }}>
        {chemin.map((n, i) => (
          <span key={n.cle} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {i > 0 && <ChevronRight size={14} color="#94a3b8" />}
            <button onClick={() => { const c = chemin.slice(0, i + 1); setChemin(c); onSelection(null, c); }}
              style={{ border: 'none', background: i === chemin.length - 1 ? '#e0f2fe' : 'none', borderRadius: 6, padding: '2px 6px', cursor: 'pointer', fontWeight: i === chemin.length - 1 ? 700 : 500, color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {i === 0 && <Home size={13} />}{n.nom}
            </button>
          </span>
        ))}
        <span style={{ marginLeft: 'auto', color: '#64748b' }}>{fmtTaille(courant.octets)} · {fmtNb(courant.nombre)} éléments</span>
      </div>
      <div ref={boite} style={{ position: 'relative', width: '100%', height: hauteur, background: '#f1f5f9', borderRadius: 10, overflow: 'hidden' }}>
        {rects.map((r) => {
          const sel = selection?.cle === r.n.cle;
          const quai = auQuai?.(r.n);
          const grand = r.w > 70 && r.h > 34;
          return (
            <div key={r.n.cle} title={`${r.n.nom}\n${fmtTaille(r.n.octets)} · ${fmtNb(r.n.nombre)} éléments${r.n.info ? `\n${r.n.info}` : ''}\n${r.n.enfants?.length ? 'Double-clic pour entrer' : ''}`}
              onClick={() => onSelection(sel ? null : r.n, chemin)}
              onDoubleClick={() => entrer(r.n)}
              style={{
                position: 'absolute', left: r.x, top: r.y, width: Math.max(0, r.w - 2), height: Math.max(0, r.h - 2), margin: 1,
                background: quai ? 'repeating-linear-gradient(45deg,#475569,#475569 6px,#64748b 6px,#64748b 12px)' : r.n.couleur,
                opacity: selection && !sel ? 0.75 : 1, outline: sel ? '3px solid #0f172a' : 'none', outlineOffset: -3,
                borderRadius: 4, cursor: 'pointer', overflow: 'hidden', color: '#fff', padding: grand ? '4px 6px' : 0, boxSizing: 'border-box',
                fontSize: r.w > 160 ? '0.8rem' : '0.7rem', lineHeight: 1.2, textShadow: '0 1px 2px rgba(0,0,0,0.35)',
              }}>
              {grand && <>
                <div style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.n.nom}</div>
                <div style={{ opacity: 0.9 }}>{fmtTaille(r.n.octets)}{r.n.enfants?.length ? ' ▸' : ''}</div>
              </>}
            </div>
          );
        })}
        {!rects.length && <div style={{ padding: 30, color: '#64748b', textAlign: 'center' }}>Rien à afficher ici.</div>}
      </div>
    </div>
  );
}
