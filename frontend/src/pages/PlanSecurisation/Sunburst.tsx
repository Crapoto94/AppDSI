import { useState } from 'react';
import { STATUTS, PRIORITES, COUVERTURES, couverture } from './shared';
import type { Chantier, Objectif } from './shared';

/**
 * Vue radiale « lecture NIS2 » : centre = couverture globale, puis piliers ReCyF, objectifs (couleur = couverture par
 * l'ensemble du plan) et chantiers retenus par les filtres (couleur = statut). Un chantier rattaché à plusieurs
 * objectifs apparaît sous chacun d'eux.
 */
interface Props {
  objectifs: Objectif[];
  chantiers: Chantier[]; // tous : base de la couverture
  visibles: Chantier[];  // retenus par les filtres : anneau extérieur
  onOpen: (c: Chantier) => void;
}

const PILIERS: Record<string, string> = { Gouvernance: '#4338ca', Protection: '#0f766e', 'Défense': '#b45309', 'Résilience': '#7e22ce' };
const STATUT_FILL: Record<string, string> = {
  brouillon: '#f9a8d4', a_lancer: '#cbd5e1', en_etude: '#c4b5fd', planifie: '#93c5fd',
  en_cours: '#fcd34d', en_pause: '#fdba74', termine: '#4ade80', abandonne: '#94a3b8',
};
const C = 380;

const point = (r: number, a: number) => `${C + r * Math.sin(a)},${C - r * Math.cos(a)}`;
function arc(r0: number, r1: number, a0: number, a1: number) {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${point(r1, a0)} A${r1},${r1} 0 ${large} 1 ${point(r1, a1)} L${point(r0, a1)} A${r0},${r0} 0 ${large} 0 ${point(r0, a0)} Z`;
}
/** Texte orienté le long du rayon, toujours lisible de gauche à droite. */
function radial(r: number, a: number) {
  const deg = (a * 180) / Math.PI;
  return `translate(${point(r, a)}) rotate(${deg < 180 ? deg - 90 : deg + 90})`;
}
const short = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

interface Info { titre: string; lignes: string[] }

export default function Sunburst({ objectifs, chantiers, visibles, onOpen }: Props) {
  const [info, setInfo] = useState<Info | null>(null);

  // Angle d'un objectif proportionnel au nombre de chantiers affichés (au moins une part).
  const groups = Object.keys(PILIERS).map(pilier => ({
    pilier,
    objectifs: objectifs.filter(o => o.pilier === pilier).map(o => {
      const lies = visibles.flatMap(c => c.objectifs.filter(l => l.objectif === o.numero).map(lien => ({ chantier: c, lien })));
      return { ...o, lies, poids: Math.max(1, lies.length), niveau: couverture(o.numero, chantiers).niveau };
    }),
  }));
  const total = groups.reduce((s, g) => s + g.objectifs.reduce((t, o) => t + o.poids, 0), 0) || 1;
  const unit = (2 * Math.PI) / total;

  const layout = groups.reduce<{ end: number; items: { pilier: string; a0: number; a1: number; objectifs: ((typeof groups)[number]['objectifs'][number] & { a0: number; a1: number })[] }[] }>(
    (acc, g) => {
      const a0 = acc.end;
      const items = g.objectifs.map((o, i) => {
        const start = a0 + g.objectifs.slice(0, i).reduce((t, x) => t + x.poids, 0) * unit;
        return { ...o, a0: start, a1: start + o.poids * unit };
      });
      const a1 = items.length ? items[items.length - 1].a1 : a0;
      return { end: a1, items: [...acc.items, { pilier: g.pilier, a0, a1, objectifs: items }] };
    }, { end: 0, items: [] }).items;

  const couverts = objectifs.filter(o => couverture(o.numero, chantiers).niveau === 'principal').length;
  const sector = { stroke: '#fff', strokeWidth: 1.5 };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start', marginTop: 12 }}>
      <div style={{ flex: '1 1 560px', maxWidth: 760, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 8 }}>
        <svg viewBox={`0 0 ${C * 2} ${C * 2}`} style={{ width: '100%', display: 'block' }} role="img" aria-label="Chantiers par pilier et objectif ReCyF" onMouseLeave={() => setInfo(null)}>
          <text x={C} y={C - 6} textAnchor="middle" fontSize={34} fontWeight={800} fill="#0f172a">{couverts}/{objectifs.length}</text>
          <text x={C} y={C + 18} textAnchor="middle" fontSize={13} fill="#64748b">objectifs couverts</text>

          {layout.map(g => (
            <g key={g.pilier}>
              <path d={arc(80, 150, g.a0, g.a1)} fill={PILIERS[g.pilier]} {...sector}
                onMouseEnter={() => setInfo({ titre: g.pilier, lignes: g.objectifs.map(o => `${o.numero}. ${o.titre} — ${COUVERTURES[o.niveau].label.toLowerCase()}`) })} />
              <text transform={radial(115, (g.a0 + g.a1) / 2)} textAnchor="middle" dominantBaseline="middle" fontSize={11.5} fontWeight={700} fill="#fff" pointerEvents="none">{g.pilier}</text>

              {g.objectifs.map(o => (
                <g key={o.numero}>
                  <path d={arc(150, 215, o.a0, o.a1)} fill={COUVERTURES[o.niveau].bg} {...sector}
                    onMouseEnter={() => setInfo({ titre: `Objectif ${o.numero} — ${o.titre}`, lignes: [`${g.pilier} · ${o.entites}`, COUVERTURES[o.niveau].label, ...o.lies.map(l => `${l.chantier.titre} (${l.lien.niveau})`)] })} />
                  <text transform={radial(182, (o.a0 + o.a1) / 2)} textAnchor="middle" dominantBaseline="middle" fontSize={13} fontWeight={800} fill={COUVERTURES[o.niveau].color} pointerEvents="none">{o.numero}</text>

                  {o.lies.map(({ chantier, lien }, i) => {
                    const a0 = o.a0 + i * unit;
                    return (
                      <g key={chantier.id} style={{ cursor: 'pointer' }} onClick={() => onOpen(chantier)}
                        onMouseEnter={() => setInfo({ titre: chantier.titre, lignes: [
                          `${STATUTS[chantier.statut]?.label} · priorité ${PRIORITES[chantier.priorite]?.label.toLowerCase()} · ${chantier.avancement} %`,
                          `Objectif ${o.numero} (${lien.niveau}) — ${o.titre}`,
                          ...(lien.justification ? [lien.justification] : []),
                        ] })}>
                        <path d={arc(215, 370, a0, a0 + unit)} fill={STATUT_FILL[chantier.statut]} fillOpacity={lien.niveau === 'principal' ? 1 : 0.5} {...sector} />
                        <text transform={radial(292, a0 + unit / 2)} textAnchor="middle" dominantBaseline="middle" fontSize={10.5} fill="#0f172a" pointerEvents="none">{short(chantier.titre, 27)}</text>
                      </g>
                    );
                  })}
                </g>
              ))}
            </g>
          ))}
        </svg>
      </div>

      <div style={{ flex: '1 1 260px', display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12.5 }}>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, minHeight: 90 }}>
          {info ? (
            <>
              <strong style={{ color: '#0f172a' }}>{info.titre}</strong>
              {info.lignes.map((l, i) => <div key={i} style={{ color: '#475569', marginTop: 4 }}>{l}</div>)}
            </>
          ) : <span style={{ color: '#94a3b8' }}>Survoler un secteur pour le détail ; cliquer sur un chantier pour l'ouvrir.</span>}
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, color: '#475569' }}>
          <strong>Du centre vers l'extérieur</strong>
          <div>Piliers → objectifs ReCyF → chantiers (teinte claire : contribution).</div>
          <div style={{ marginTop: 8 }}>La couleur d'un objectif tient compte de tous les chantiers validés, quels que soient les filtres ; les brouillons ne comptent pas.</div>
          <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {Object.values(COUVERTURES).map(c => <span key={c.label} style={{ background: c.bg, color: c.color, borderRadius: 6, padding: '1px 7px', fontWeight: 700 }}>{c.label}</span>)}
          </div>
          <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {Object.entries(STATUTS).map(([k, v]) => <span key={k}><span style={{ color: STATUT_FILL[k] }}>■</span> {v.label}</span>)}
          </div>
        </div>
      </div>
    </div>
  );
}
