import { useState } from 'react';
import { CheckCircle2, PenLine, Scale } from 'lucide-react';
import { COLORS, btnGhost, btnPrimary, textarea } from './ui';

/** Lecture incertaine : deux lectures d'une même page ont donné deux valeurs différentes pour un champ. */
export interface Doubt {
  key: string;
  path: string | null;
  champ: string;
  page: number | null;
  valeurs: string[];
  arbitrage: { valeur: string; by?: string; at?: string } | null;
}

/**
 * Différences mot à mot entre deux lectures : plus longue sous-suite commune des mots (la ponctuation reste collée au mot,
 * la casse compte). Renvoie, pour chaque morceau de `a`, s'il diffère de `b`.
 */
function diffWords(a: string, b: string): Array<{ t: string; diff: boolean }> {
  const ta = a.match(/\S+|\s+/g) || [];
  const wa = ta.filter(t => /\S/.test(t));
  const wb = (b.match(/\S+/g) || []);
  // Garde-fou : textes très longs → pas de comparaison (tout affiché normalement)
  if (wa.length * wb.length > 400000) return ta.map(t => ({ t, diff: false }));
  const n = wa.length, m = wb.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = wa[i] === wb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const common = new Array<boolean>(n).fill(false);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (wa[i] === wb[j]) { common[i] = true; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  const out: Array<{ t: string; diff: boolean }> = [];
  let k = 0;
  ta.forEach((t, idx) => {
    if (/\S/.test(t)) { out.push({ t, diff: !common[k] }); k++; return; }
    // Un espace entre deux mots différents est surligné aussi : le passage se lit d'un bloc
    const prev = out[out.length - 1];
    const nextWord = ta.slice(idx + 1).find(x => /\S/.test(x));
    out.push({ t, diff: !!(prev && prev.diff && nextWord !== undefined && !common[k]) });
  });
  return out;
}

/** Texte d'une lecture, passages différents de l'autre lecture surlignés. */
function DiffText({ text, other }: { text: string; other: string }) {
  const parts = diffWords(text, other);
  return <>« {parts.map((p, i) => p.diff
    ? <mark key={i} style={{ background: '#fde047', color: '#7c2d12', fontWeight: 800, borderRadius: 2, padding: '0 1px' }}>{p.t}</mark>
    : <span key={i}>{p.t}</span>)} »</>;
}

const fmt = (d?: string) => { if (!d) return ''; const t = new Date(d); return isNaN(t.getTime()) ? '' : t.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }); };

/**
 * Liste des lectures incertaines à trancher : pour chacune, les deux lectures en boutons (+ « Autre… »).
 * `choix` : valeurs retenues localement (proposition de l'évaluateur, pas encore enregistrée), prioritaires sur l'arbitrage enregistré.
 */
export default function ArbitrageLecture({ doubts, choix = {}, onChoose, busy, bloquant }: {
  doubts: Doubt[];
  choix?: Record<string, string>;
  onChoose: (key: string, valeur: string) => void;
  busy?: boolean;
  bloquant?: boolean;
}) {
  const [autre, setAutre] = useState<Record<string, string | undefined>>({});
  const [modif, setModif] = useState<Record<string, boolean>>({});
  if (!doubts.length) return null;
  const reste = doubts.filter(d => choix[d.key] === undefined && !d.arbitrage).length;
  return (
    <div style={{ border: `2px solid ${reste ? '#f97316' : '#86efac'}`, background: reste ? '#fff7ed' : '#f0fdf4', borderRadius: 10, padding: '10px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 800, fontSize: 13.5, color: reste ? '#9a3412' : '#166534', marginBottom: 4 }}>
        <Scale size={16} /> {reste ? `Lecture incertaine : ${reste} point${reste > 1 ? 's' : ''} à trancher` : 'Lectures incertaines tranchées'}
      </div>
      <div style={{ fontSize: 12, color: '#7c2d12', marginBottom: 8 }}>
        Deux lectures du document ont donné deux textes différents (<mark style={{ background: '#fde047', fontWeight: 800 }}>surligné</mark> = ce qui diffère d’une lecture à l’autre). Regardez le papier et choisissez la bonne valeur.
        {bloquant && reste > 0 && <strong> Tant que ce n’est pas tranché, la lecture ne peut pas être appliquée.</strong>}
      </div>
      {doubts.map(d => {
        const local = choix[d.key];
        const retenue = local !== undefined ? local : d.arbitrage?.valeur;
        const tranche = retenue !== undefined && !modif[d.key];
        return (
          <div key={d.key} style={{ borderTop: `1px solid ${COLORS.border}`, padding: '8px 0' }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: COLORS.text }}>{d.champ}{d.page ? <span style={{ fontWeight: 500, color: COLORS.muted }}> · page {d.page}</span> : null}</div>
            {tranche ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, fontSize: 12.5, color: '#166534' }}>
                <CheckCircle2 size={14} />
                <span>Retenu : « {retenue || '— (rien d’écrit)'} »{local === undefined && d.arbitrage?.by ? <span style={{ color: COLORS.muted }}> — {d.arbitrage.by}{d.arbitrage.at ? `, ${fmt(d.arbitrage.at)}` : ''}</span> : null}</span>
                <button type="button" style={{ ...btnGhost, padding: '1px 8px', fontSize: 11.5, marginLeft: 'auto' }} disabled={busy} title="Reprendre le texte retenu et le corriger à la main"
                  onClick={() => { setModif(m => ({ ...m, [d.key]: true })); setAutre(a => ({ ...a, [d.key]: retenue || '' })); }}><PenLine size={11} /> Corriger</button>
                <button type="button" style={{ ...btnGhost, padding: '1px 8px', fontSize: 11.5 }} disabled={busy} onClick={() => setModif(m => ({ ...m, [d.key]: true }))}>Changer de lecture</button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 5 }}>
                {d.valeurs.slice(0, 2).map((v, i) => (
                  <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'stretch' }}>
                    <button type="button" disabled={busy} title="Retenir cette lecture telle quelle"
                      onClick={() => { onChoose(d.key, v); setModif(m => ({ ...m, [d.key]: false })); setAutre(a => ({ ...a, [d.key]: undefined })); }}
                      style={{ ...btnGhost, flex: 1, justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'pre-wrap', fontSize: 12.5, padding: '6px 10px', background: '#fff' }}>
                      <span style={{ fontWeight: 800, color: '#9a3412', marginRight: 6 }}>Lecture {i + 1}</span>{v ? <span><DiffText text={v} other={d.valeurs[1 - i] || ''} /></span> : <em style={{ color: COLORS.muted }}>— rien d’écrit</em>}
                    </button>
                    <button type="button" disabled={busy} title="Partir de cette lecture et la corriger à la main"
                      onClick={() => setAutre(a => ({ ...a, [d.key]: v }))}
                      style={{ ...btnGhost, fontSize: 11.5, padding: '4px 9px', whiteSpace: 'nowrap', background: '#fff' }}><PenLine size={12} /> Corriger</button>
                  </div>
                ))}
                {autre[d.key] === undefined
                  ? <button type="button" style={{ ...btnGhost, alignSelf: 'flex-start', fontSize: 12, padding: '3px 9px' }} disabled={busy} onClick={() => setAutre(a => ({ ...a, [d.key]: '' }))}><PenLine size={12} /> Saisir le texte à la main…</button>
                  : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, border: '1px solid #fdba74', background: '#fff', borderRadius: 8, padding: 8 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 800, color: '#9a3412' }}>Correction à la main — recopiez le texte tel qu’il est écrit sur le papier</div>
                      <textarea autoFocus style={textarea} rows={Math.min(12, Math.max(3, Math.ceil((autre[d.key] || '').length / 85)))}
                        value={autre[d.key] || ''} onChange={e => setAutre(a => ({ ...a, [d.key]: e.target.value }))} placeholder="Texte tel qu’écrit sur le papier (vide si rien n’est écrit)" />
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        <button type="button" style={btnGhost} disabled={busy} onClick={() => setAutre(a => ({ ...a, [d.key]: undefined }))}>Annuler</button>
                        <button type="button" style={btnPrimary} disabled={busy} onClick={() => { onChoose(d.key, (autre[d.key] || '').trim()); setModif(m => ({ ...m, [d.key]: false })); setAutre(a => ({ ...a, [d.key]: undefined })); }}>Retenir ce texte</button>
                      </div>
                    </div>
                  )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
