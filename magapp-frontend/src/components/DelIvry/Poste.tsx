import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Loader2, RefreshCw, PackagePlus, Database, Copy, FileWarning, Map as MapIcon, HardDrive } from 'lucide-react';
import Treemap, { type Noeud } from './Treemap';
import Quai, { type Lot } from './Quai';
import { Niveau, Constat, Legende } from './Rgpd';
import { agent, couleurDe, fmtTaille, fmtNb, fmtDuree, styles, type ResultatRgpd } from './commun';

interface NoeudArbre { n: string; p?: string; s: number; c: number; t?: Record<string, [number, number]>; e?: NoeudArbre[]; k?: string; fichiersDe?: string }
interface Donnees {
  cible: string; nom: string; racine: string; corbeille: boolean; expert: string[]; date: string;
  arbre: NoeudArbre; utilOctets: number; utilFichiers: number;
  categories: [string, { s: number; c: number }][]; ages: [string, { s: number; c: number }][];
  gros: [string, number, number][]; doublons: { nom: string; s: number; chemins: string[]; perdu: number }[]; perduTotal: number; nbDoublons: number;
  bases: { p: string; s: number; m: number; cl: string | null; type: string }[];
  index: [string, number, number, string][];
  rgpd: (ResultatRgpd & { p: string; s: number; m: number })[];
}
interface Analyse { etat: 'aucune' | 'en cours' | 'terminé' | 'erreur'; phase?: string; fichiers?: number; dossiers?: number; octets?: number; rgpdFaits?: number; rgpdTotal?: number; rgpdAbandons?: number; duree?: number; erreur?: string; refus?: number; donnees?: Donnees }
type Onglet = 'carte' | 'gros' | 'doublons' | 'rgpd' | 'bases';
const PHASES: Record<string, string> = { inventaire: 'Inventaire des fichiers', 'bases de données': 'Recherche des bases de données', doublons: 'Recherche des doublons', 'analyse RGPD': 'Lecture des documents (RGPD)' };

const dossierDe = (p: string) => p.slice(0, p.lastIndexOf('\\'));
const nomDe = (p: string) => p.slice(p.lastIndexOf('\\') + 1);

export default function Poste({ cible, titre }: { cible: 'poste' | 'i'; titre: string }) {
  const [a, setA] = useState<Analyse>({ etat: 'aucune' });
  const [erreur, setErreur] = useState('');
  const [onglet, setOnglet] = useState<Onglet>('carte');
  const [expert, setExpert] = useState(false);
  const [selection, setSelection] = useState<Noeud | null>(null);
  const [cheminSel, setCheminSel] = useState<Noeud[]>([]);
  const [quai, setQuai] = useState<Map<string, { libelle: string; chemins: string[] }>>(new Map());

  const suivre = useCallback(async () => {
    try {
      let e = await agent<Analyse>(`/analyse?cible=${cible}`);
      if (e.etat === 'terminé') e = await agent<Analyse>(`/analyse?cible=${cible}&donnees=1`);
      setA(e);
    } catch (x) { setErreur((x as Error).message); }
  }, [cible]);
  useEffect(() => { suivre(); }, [suivre]);
  useEffect(() => {
    if (a.etat !== 'en cours') return;
    const t = setInterval(suivre, 2500);
    return () => clearInterval(t);
  }, [a.etat, suivre]);
  const lancer = async () => {
    setErreur(''); setQuai(new Map()); setSelection(null);
    try { await agent('/analyse', { cible, rgpd: true }); setA({ etat: 'en cours' }); setTimeout(suivre, 500); } catch (x) { setErreur((x as Error).message); }
  };

  const d = a.donnees;
  const estExpert = useCallback((cat: string) => !!d?.expert.includes(cat), [d]);
  const tailles = useMemo(() => new Map((d?.index || []).map((f) => [f[0], f[1]])), [d]);

  const racine = useMemo<Noeud | null>(() => {
    if (!d) return null;
    const utile = (t?: Record<string, [number, number]>) => Object.entries(t || {}).reduce((x, [k, [s, c]]) => (estExpert(k) ? x : [x[0] + s, x[1] + c]), [0, 0]);
    const dominante = (t?: Record<string, [number, number]>) => Object.entries(t || {}).sort((x, y) => y[1][0] - x[1][0])[0]?.[0] || '';
    const conv = (n: NoeudArbre, cle: string): Noeud => {
      const [us, uc] = n.k ? (estExpert(n.k) ? [0, 0] : [n.s, n.c]) : utile(n.t);
      const octets = expert ? n.s : us, nombre = expert ? n.c : uc;
      const cat = n.k || dominante(n.t);
      return {
        nom: n.n, cle, octets, nombre, valeur: octets,
        couleur: n.k === 'petits' ? '#94a3b8' : estExpert(cat) ? '#64748b' : couleurDe(cat),
        info: n.k && n.k !== 'petits' ? `Type : ${n.k}` : n.p,
        enfants: n.e?.length ? n.e.map((x, i) => conv(x, `${cle}/${i}:${x.n}`)) : undefined,
      };
    };
    return conv(d.arbre, 'r');
  }, [d, expert, estExpert]);

  // Retrouver le nœud d'arbre d'origine pour en tirer la liste des fichiers.
  const fichiersDuNoeud = (cle: string): { chemins: string[]; libelle: string } => {
    if (!d) return { chemins: [], libelle: '' };
    let n: NoeudArbre = d.arbre;
    for (const part of cle.split('/').slice(1)) { const i = Number(part.split(':')[0]); n = n.e![i]; }
    if (n.fichiersDe && n.k) {
      const ch = d.index.filter((f) => f[3] === n.k && dossierDe(f[0]).toLowerCase() === n.fichiersDe!.toLowerCase()).map((f) => f[0]);
      return { chemins: ch, libelle: `${n.fichiersDe} · ${n.k}` };
    }
    if (!n.p) return { chemins: [], libelle: '' };
    const pre = n.p.toLowerCase().replace(/\\?$/, '\\');
    return { chemins: d.index.filter((f) => !estExpert(f[3]) && f[0].toLowerCase().startsWith(pre)).map((f) => f[0]), libelle: n.p };
  };
  const ajouter = (cle: string, libelle: string, chemins: string[]) => {
    if (!chemins.length) return;
    const q = new Map(quai); q.set(cle, { libelle, chemins }); setQuai(q);
  };
  const surQuai = useMemo(() => new Set([...quai.values()].flatMap((l) => l.chemins.map((c) => c.toLowerCase()))), [quai]);
  const tailleDe = (p: string) => tailles.get(p) ?? d?.gros.find((g) => g[0] === p)?.[1] ?? d?.doublons.find((x) => x.chemins.includes(p))?.s ?? 0;
  const lots: Lot[] = [...quai].map(([cle, l]) => ({ cle, libelle: l.libelle, nombre: l.chemins.length, octets: l.chemins.reduce((s, p) => s + tailleDe(p), 0) }));
  const vider = async () => {
    const chemins = [...new Map([...quai.values()].flatMap((l) => l.chemins).map((p) => [p.toLowerCase(), p])).values()];
    const r = await agent<{ corbeille: number; echecs: number; ou: string }>('/quai/vider', { cible, chemins, attendu: chemins.length });
    setQuai(new Map());
    return `${fmtNb(r.corbeille)} fichier${r.corbeille > 1 ? 's' : ''} envoyé${r.corbeille > 1 ? 's' : ''} vers ${r.ou}${r.echecs ? ` (${r.echecs} n'ont pas pu être déplacés : ouverts ou protégés)` : ''}. Relancez l'analyse pour voir le résultat.`;
  };

  if (erreur && a.etat === 'aucune') return <div style={{ ...styles.carte, color: '#b91c1c' }}>{erreur}</div>;
  if (a.etat === 'aucune' || a.etat === 'erreur') {
    return (
      <div style={{ ...styles.carte, textAlign: 'center', padding: 40 }}>
        <HardDrive size={30} color="#0078a4" />
        <div style={{ fontSize: '1rem', fontWeight: 700, margin: '8px 0' }}>{titre}</div>
        <div style={{ color: '#64748b', fontSize: '0.85rem', marginBottom: 16, maxWidth: 620, marginInline: 'auto' }}>
          L'agent Del-Ivry de votre poste fait l'inventaire de vos fichiers, cherche les doublons et les bases de données, puis lit vos documents bureautiques pour repérer les données personnelles (listes de personnes, RIB, cartes bancaires, santé…). Rien ne quitte votre poste.
        </div>
        {(erreur || a.erreur) && <div style={{ color: '#b91c1c', marginBottom: 12, fontSize: '0.85rem' }}>{erreur || a.erreur}</div>}
        <button onClick={lancer} style={styles.boutonPrimaire}><RefreshCw size={16} /> Lancer l'analyse</button>
      </div>
    );
  }
  if (a.etat === 'en cours' || !d || !racine) {
    return (
      <div style={{ ...styles.carte, textAlign: 'center', padding: 40 }}>
        <Loader2 size={28} className="spin" color="#0078a4" />
        <div style={{ marginTop: 10, fontWeight: 600 }}>{PHASES[a.phase || ''] || 'Analyse'}…</div>
        <div style={{ color: '#64748b', fontSize: '0.85rem', marginTop: 4 }}>
          {fmtNb(a.fichiers || 0)} fichiers · {fmtNb(a.dossiers || 0)} dossiers · {fmtTaille(a.octets || 0)}
          {a.phase === 'analyse RGPD' && ` · documents lus ${fmtNb(a.rgpdFaits || 0)} / ${fmtNb(a.rgpdTotal || 0)}`} · {fmtDuree(a.duree || 0)}
        </div>
      </div>
    );
  }

  const ongletBouton = (k: Onglet, icone: ReactNode, label: string) => <button onClick={() => setOnglet(k)} style={{ ...styles.onglet(onglet === k), display: 'inline-flex', alignItems: 'center', gap: 6 }}>{icone}{label}</button>;
  const ajouterBtn = (cle: string, libelle: string, chemins: string[]) => {
    const deja = chemins.every((c) => surQuai.has(c.toLowerCase()));
    return <button disabled={deja} onClick={() => ajouter(cle, libelle, chemins)} title="Mettre au quai" style={{ ...styles.bouton, padding: '3px 8px', fontSize: '0.75rem', opacity: deja ? 0.4 : 1 }}><PackagePlus size={13} /> {deja ? 'Au quai' : 'Quai'}</button>;
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 300px', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        <div style={{ ...styles.carte, display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center', padding: 12 }}>
          <div><div style={{ fontSize: '0.72rem', color: '#64748b' }}>Mes fichiers</div><div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{fmtTaille(d.utilOctets)}</div><div style={{ fontSize: '0.72rem', color: '#64748b' }}>{fmtNb(d.utilFichiers)} fichiers</div></div>
          <div><div style={{ fontSize: '0.72rem', color: '#64748b' }}>Doublons</div><div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{fmtTaille(d.perduTotal)}</div><div style={{ fontSize: '0.72rem', color: '#64748b' }}>{fmtNb(d.nbDoublons)} groupes</div></div>
          <div><div style={{ fontSize: '0.72rem', color: '#64748b' }}>Données personnelles</div><div style={{ fontWeight: 800, fontSize: '1.1rem', color: d.rgpd.some((r) => r.niveau === 3) ? '#b91c1c' : '#1e293b' }}>{fmtNb(d.rgpd.length)}</div><div style={{ fontSize: '0.72rem', color: '#64748b' }}>dont {fmtNb(d.rgpd.filter((r) => r.niveau === 3).length)} sensibles</div></div>
          <div><div style={{ fontSize: '0.72rem', color: '#64748b' }}>Bases de données</div><div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{fmtNb(d.bases.length)}</div></div>
          <div style={{ marginLeft: 'auto', textAlign: 'right', fontSize: '0.72rem', color: '#64748b' }}>
            {d.racine} · analysé le {new Date(d.date).toLocaleString('fr-FR')}<br />
            {!!a.rgpdAbandons && <>{fmtNb(a.rgpdAbandons)} document{a.rgpdAbandons > 1 ? 's' : ''} trop long{a.rgpdAbandons > 1 ? 's' : ''} à lire, non analysé{a.rgpdAbandons > 1 ? 's' : ''}<br /></>}
            <button onClick={lancer} style={{ ...styles.bouton, padding: '4px 10px', marginTop: 4 }}><RefreshCw size={13} /> Relancer</button>
          </div>
        </div>
        <div style={{ ...styles.carte, padding: 0 }}>
          <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', flexWrap: 'wrap' }}>
            {ongletBouton('carte', <MapIcon size={15} />, 'Carte')}
            {ongletBouton('gros', <HardDrive size={15} />, 'Gros fichiers')}
            {ongletBouton('doublons', <Copy size={15} />, `Doublons (${fmtNb(d.nbDoublons)})`)}
            {ongletBouton('rgpd', <FileWarning size={15} />, `Données personnelles (${fmtNb(d.rgpd.length)})`)}
            {ongletBouton('bases', <Database size={15} />, `Bases de données (${fmtNb(d.bases.length)})`)}
          </div>
          <div style={{ padding: 14 }}>
            {onglet === 'carte' && <>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8, fontSize: '0.8rem' }}>
                <div style={{ display: 'flex', border: '1px solid #cbd5e1', borderRadius: 8, overflow: 'hidden' }}>
                  {[false, true].map((m) => <button key={String(m)} onClick={() => { setExpert(m); setSelection(null); }} style={{ padding: '6px 10px', border: 'none', background: expert === m ? '#0078a4' : '#fff', color: expert === m ? '#fff' : '#334155', cursor: 'pointer', fontSize: '0.8rem' }}>{m ? 'Tout (mode expert)' : 'Mes fichiers'}</button>)}
                </div>
                {expert && <span style={{ color: '#64748b' }}>En gris : système, applications, caches et outils — à ne pas toucher.</span>}
              </div>
              <Treemap racine={racine} selection={selection} onSelection={(n, c) => { setSelection(n); setCheminSel(c); }} />
              {selection && (() => {
                const f = fichiersDuNoeud(selection.cle);
                return (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10, background: '#f8fafc', borderRadius: 10, padding: 10 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>{[...cheminSel.slice(1).map((x) => x.nom), selection.nom].join(' › ')}</div>
                      <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{fmtTaille(selection.octets)} · {fmtNb(selection.nombre)} fichiers{f.chemins.length ? ` · ${fmtNb(f.chemins.length)} déplaçables` : ''}</div>
                    </div>
                    {f.chemins.length ? ajouterBtn(selection.cle, f.libelle, f.chemins) : <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Rien de déplaçable ici (système ou application)</span>}
                  </div>
                );
              })()}
            </>}
            {onglet === 'gros' && (
              <div style={{ maxHeight: 520, overflowY: 'auto' }}>
                <table style={styles.table}>
                  <thead><tr><th style={styles.th}>Fichier</th><th style={styles.th}>Taille</th><th style={styles.th}>Modifié</th><th style={styles.th}></th></tr></thead>
                  <tbody>{d.gros.filter(([p]) => expert || tailles.has(p)).map(([p, s, m]) => (
                    <tr key={p}><td style={{ ...styles.td, wordBreak: 'break-all' }}><b>{nomDe(p)}</b><div style={{ color: '#64748b' }}>{dossierDe(p)}</div></td><td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{fmtTaille(s)}</td><td style={styles.td}>{new Date(m).toLocaleDateString('fr-FR')}</td><td style={styles.td}>{ajouterBtn(`gros:${p}`, nomDe(p), [p])}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {onglet === 'doublons' && (
              <div style={{ maxHeight: 520, overflowY: 'auto' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, fontSize: '0.8rem', color: '#475569' }}>
                  Pour chaque groupe, Del-Ivry garde le premier exemplaire et propose de mettre les copies au quai.
                  <button style={{ ...styles.bouton, padding: '4px 10px', marginLeft: 'auto' }} onClick={() => {
                    const ch = d.doublons.flatMap((x) => x.chemins.slice(1)).filter((p) => tailles.has(p));
                    ajouter('doublons:tous', `Copies de ${fmtNb(d.doublons.length)} groupes de doublons`, ch);
                  }}><PackagePlus size={14} /> Toutes les copies</button>
                </div>
                <table style={styles.table}>
                  <thead><tr><th style={styles.th}>Fichier</th><th style={styles.th}>Exemplaires</th><th style={styles.th}>Place perdue</th><th style={styles.th}></th></tr></thead>
                  <tbody>{d.doublons.map((x) => (
                    <tr key={x.chemins[0]}>
                      <td style={{ ...styles.td, wordBreak: 'break-all' }}><b>{x.nom}</b> <span style={{ color: '#64748b' }}>({fmtTaille(x.s)})</span>{x.chemins.map((p, i) => <div key={p} style={{ color: i ? '#64748b' : '#16a34a' }}>{i ? '⧉' : '✓ gardé'} {dossierDe(p)}</div>)}</td>
                      <td style={styles.td}>{x.chemins.length}</td><td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{fmtTaille(x.perdu)}</td>
                      <td style={styles.td}>{ajouterBtn(`doublon:${x.chemins[0]}`, `Copies de ${x.nom}`, x.chemins.slice(1))}</td>
                    </tr>
                  ))}</tbody>
                </table>
                {d.nbDoublons > d.doublons.length && <div style={{ fontSize: '0.78rem', color: '#64748b', padding: 8 }}>Les {fmtNb(d.doublons.length)} groupes qui font perdre le plus de place sont affichés.</div>}
              </div>
            )}
            {onglet === 'rgpd' && (
              <div>
                <div style={{ marginBottom: 8 }}><Legende /></div>
                <div style={{ maxHeight: 520, overflowY: 'auto' }}>
                  <table style={styles.table}>
                    <thead><tr><th style={styles.th}>Niveau</th><th style={styles.th}>Document</th><th style={styles.th}>Constat</th><th style={styles.th}></th></tr></thead>
                    <tbody>{d.rgpd.slice(0, 2000).map((r) => (
                      <tr key={r.p}><td style={styles.td}><Niveau n={r.niveau} /></td>
                        <td style={{ ...styles.td, wordBreak: 'break-all', maxWidth: 360 }}><b>{nomDe(r.p)}</b><div style={{ color: '#64748b' }}>{dossierDe(r.p)} · {fmtTaille(r.s)} · {new Date(r.m).toLocaleDateString('fr-FR')}</div></td>
                        <td style={styles.td}><Constat r={r} /></td>
                        <td style={styles.td}>{ajouterBtn(`rgpd:${r.p}`, `${nomDe(r.p)} (RGPD)`, [r.p])}</td></tr>
                    ))}</tbody>
                  </table>
                  {!d.rgpd.length && <div style={{ padding: 20, color: '#16a34a', textAlign: 'center' }}>Aucune donnée personnelle repérée dans les documents.</div>}
                </div>
              </div>
            )}
            {onglet === 'bases' && (
              <div style={{ maxHeight: 520, overflowY: 'auto' }}>
                <div style={{ fontSize: '0.8rem', color: '#475569', marginBottom: 8 }}>Fichiers de bases de données trouvés (repérés par leur signature, quel que soit leur nom). Les bases des applications (navigateur, Teams…) sont en gris : à ne pas toucher.</div>
                <table style={styles.table}>
                  <thead><tr><th style={styles.th}>Type</th><th style={styles.th}>Fichier</th><th style={styles.th}>Taille</th><th style={styles.th}>Modifié</th></tr></thead>
                  <tbody>{d.bases.filter((b) => expert || !b.cl || !estExpert(b.cl)).map((b) => (
                    <tr key={b.p} style={{ color: b.cl && estExpert(b.cl) ? '#94a3b8' : undefined }}>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap', fontWeight: 600 }}>{b.type}</td>
                      <td style={{ ...styles.td, wordBreak: 'break-all' }}>{b.p}</td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{fmtTaille(b.s)}</td>
                      <td style={styles.td}>{new Date(b.m).toLocaleDateString('fr-FR')}</td>
                    </tr>
                  ))}</tbody>
                </table>
                {!expert && d.bases.some((b) => b.cl && estExpert(b.cl)) && <div style={{ fontSize: '0.75rem', color: '#64748b', padding: 8 }}>Passez en « Tout (mode expert) » dans l'onglet Carte pour voir aussi les {fmtNb(d.bases.filter((b) => b.cl && estExpert(b.cl)).length)} bases des applications.</div>}
              </div>
            )}
          </div>
        </div>
      </div>
      <Quai lots={lots} retirer={(cle) => { const q = new Map(quai); q.delete(cle); setQuai(q); }} vider={vider}
        destination={d.corbeille ? 'la corbeille de Windows' : `le dossier « Quai de déchargement » de ${d.racine}`} />
    </div>
  );
}
