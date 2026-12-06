import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, PackagePlus, Database, Copy, FileWarning, Map as MapIcon, HardDrive, FolderOpen, ExternalLink, X } from 'lucide-react';
import Treemap, { type Noeud } from './Treemap';
import Quai, { type Lot } from './Quai';
import ArrierePlan from './ArrierePlan';
import { Niveau, Constat, Legende } from './Rgpd';
import { Filtres, Reglage, Choix } from './Filtres';
import { agent, couleurDe, fmtTaille, fmtNb, fmtDuree, fmtDerniere, styles, type ResultatRgpd, type DerniereAnalyse } from './commun';

interface NoeudArbre { n: string; p?: string; s: number; c: number; t?: Record<string, [number, number]>; e?: NoeudArbre[]; k?: string; fichiersDe?: string }
interface Donnees {
  cible: string; nom: string; racine: string; corbeille: boolean; expert: string[]; date: string;
  arbre: NoeudArbre; utilOctets: number; utilFichiers: number;
  categories: [string, { s: number; c: number }][]; ages: [string, { s: number; c: number }][];
  gros: [string, number, number][]; doublons: { nom: string; s: number; chemins: string[]; perdu: number }[]; perduTotal: number; nbDoublons: number;
  bases: { p: string; s: number; m: number; cl: string | null; type: string }[];
  basesIgnorees?: number;
  serveurs?: { moteur: string; donnees: string | null; s: number | null; service: string | null; etat: string | null }[];
  index: [string, number, number, string][];
  rgpd: (ResultatRgpd & { p: string; s: number; m: number })[];
}
interface Analyse { etat: 'aucune' | 'en cours' | 'terminé' | 'erreur'; phase?: string; fichiers?: number; dossiers?: number; octets?: number; rgpdFaits?: number; rgpdTotal?: number; rgpdAbandons?: number; duree?: number; erreur?: string; refus?: number; donnees?: Donnees; derniere?: DerniereAnalyse | null; erreurRelance?: string;
  debit?: { type: 'local' | 'réseau'; mode: 'local' | 'bureau' | 'lent'; latence?: number | null; limite: number; capacite?: number | null } }
type Onglet = 'carte' | 'gros' | 'doublons' | 'rgpd' | 'bases';
const PHASES: Record<string, string> = { inventaire: 'Inventaire des fichiers', 'fichiers OneDrive': 'Repérage des fichiers OneDrive restés dans le nuage (jamais téléchargés)', 'bases de données': 'Recherche des bases de données', doublons: 'Recherche des doublons', 'analyse RGPD': 'Lecture des documents (RGPD)' };

const dossierDe = (p: string) => p.slice(0, p.lastIndexOf('\\'));
const nomDe = (p: string) => p.slice(p.lastIndexOf('\\') + 1);
// Clé « dossier|type » d'un groupe de fichiers de la carte (« I:\ » et « I: » désignent la même racine).
const cleGroupe = (dossier: string, type: string) => `${dossier.toLowerCase().replace(/\\+$/, '')}|${type}`;

export default function Poste({ cible, titre }: { cible: 'poste' | 'i'; titre: string }) {
  const [a, setA] = useState<Analyse>({ etat: 'aucune' });
  const [erreur, setErreur] = useState('');
  const [onglet, setOnglet] = useState<Onglet>('carte');
  const [expert, setExpert] = useState(false);
  const [selection, setSelection] = useState<Noeud | null>(null);
  const [cheminSel, setCheminSel] = useState<Noeud[]>([]);
  const [quai, setQuai] = useState<Map<string, { libelle: string; chemins: string[] }>>(new Map());
  // Onglet « Données personnelles » : filtre par type de donnée et par niveau, ouverture des fichiers.
  const [typesFiltre, setTypesFiltre] = useState<Set<string>>(new Set());
  const [niveauFiltre, setNiveauFiltre] = useState(0);
  const [avisOuvrir, setAvisOuvrir] = useState('');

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
  const basesUtil = useMemo(() => (d?.bases || []).filter((b) => !b.cl || !d?.expert.includes(b.cl)), [d]);
  const estExpert = useCallback((cat: string) => !!d?.expert.includes(cat), [d]);
  const tailles = useMemo(() => new Map((d?.index || []).map((f) => [f[0], f[1]])), [d]);
  // Fichiers de chaque groupe « dossier + type » de la carte (un groupe d'un seul fichier est affiché sous son nom).
  const parGroupe = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const f of d?.index || []) { const k = cleGroupe(dossierDe(f[0]), f[3]); const l = m.get(k); if (l) l.push(f[0]); else m.set(k, [f[0]]); }
    return m;
  }, [d]);

  const racine = useMemo<Noeud | null>(() => {
    if (!d) return null;
    const utile = (t?: Record<string, [number, number]>) => Object.entries(t || {}).reduce((x, [k, [s, c]]) => (estExpert(k) ? x : [x[0] + s, x[1] + c]), [0, 0]);
    const dominante = (t?: Record<string, [number, number]>) => Object.entries(t || {}).sort((x, y) => y[1][0] - x[1][0])[0]?.[0] || '';
    const conv = (n: NoeudArbre, cle: string): Noeud => {
      const [us, uc] = n.k ? (estExpert(n.k) ? [0, 0] : [n.s, n.c]) : utile(n.t);
      const octets = expert ? n.s : us, nombre = expert ? n.c : uc;
      const cat = n.k || dominante(n.t);
      // Un seul fichier de ce type dans le dossier : la case porte le nom du fichier, pas « 1 fichier · type ».
      const seul = n.fichiersDe && n.k && n.c === 1 ? parGroupe.get(cleGroupe(n.fichiersDe, n.k)) : undefined;
      const fichier = seul?.length === 1 ? seul[0] : undefined;
      return {
        nom: fichier ? nomDe(fichier) : n.n, cle, octets, nombre, valeur: octets,
        couleur: n.k === 'petits' ? '#94a3b8' : estExpert(cat) ? '#64748b' : couleurDe(cat),
        info: fichier ? `Fichier · ${n.k}` : n.k && n.k !== 'petits' ? `Type : ${n.k}` : n.p,
        enfants: n.e?.length ? n.e.map((x, i) => conv(x, `${cle}/${i}:${x.n}`)) : undefined,
      };
    };
    return conv(d.arbre, 'r');
  }, [d, expert, estExpert, parGroupe]);

  // Retrouver le nœud d'arbre d'origine pour en tirer la liste des fichiers.
  const fichiersDuNoeud = (cle: string): { chemins: string[]; libelle: string; fichier?: string } => {
    if (!d) return { chemins: [], libelle: '' };
    let n: NoeudArbre = d.arbre;
    for (const part of cle.split('/').slice(1)) { const i = Number(part.split(':')[0]); n = n.e![i]; }
    if (n.fichiersDe && n.k) {
      const ch = parGroupe.get(cleGroupe(n.fichiersDe, n.k)) || [];
      return { chemins: ch, libelle: ch.length === 1 ? ch[0] : `${n.fichiersDe} · ${n.k}`, fichier: ch.length === 1 && n.c === 1 ? ch[0] : undefined };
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
  const typesRgpd = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of d?.rgpd || []) for (const t of r.types) m.set(t, (m.get(t) || 0) + 1);
    return [...m].sort((x, y) => y[1] - x[1]);
  }, [d]);
  const rgpdFiltre = useMemo(() => (d?.rgpd || []).filter((r) => (!niveauFiltre || r.niveau === niveauFiltre) && (!typesFiltre.size || r.types.some((t) => typesFiltre.has(t)))), [d, niveauFiltre, typesFiltre]);
  const basculerType = (t: string) => { const n = new Set(typesFiltre); if (n.has(t)) n.delete(t); else n.add(t); setTypesFiltre(n); };
  const ouvrir = async (chemin: string, mode: 'fichier' | 'dossier') => {
    setAvisOuvrir('');
    try { await agent('/ouvrir', { cible, chemin, mode }); setAvisOuvrir(mode === 'fichier' ? `« ${nomDe(chemin)} » s'ouvre sur votre poste.` : `Le dossier s'ouvre dans l'Explorateur, « ${nomDe(chemin)} » sélectionné.`); }
    catch (x) { setAvisOuvrir((x as Error).message); }
  };
  const lots: Lot[] = [...quai].map(([cle, l]) => ({ cle, libelle: l.libelle, nombre: l.chemins.length, octets: l.chemins.reduce((s, p) => s + tailleDe(p), 0) }));
  const vider = async () => {
    const chemins = [...new Map([...quai.values()].flatMap((l) => l.chemins).map((p) => [p.toLowerCase(), p])).values()];
    const r = await agent<{ corbeille: number; echecs: number; ou: string }>('/quai/vider', { cible, chemins, attendu: chemins.length });
    setQuai(new Map()); setSelection(null);
    await suivre(); // l'agent a déjà retiré les fichiers partis de ses résultats : écran à jour tout de suite
    return `${fmtNb(r.corbeille)} fichier${r.corbeille > 1 ? 's' : ''} envoyé${r.corbeille > 1 ? 's' : ''} vers ${r.ou}${r.echecs ? ` (${r.echecs} n'ont pas pu être déplacés : ouverts ou protégés)` : ''}. La carte et les listes sont à jour.`;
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
        {a.debit && (
          <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: 6 }}
            title="Del-Ivry tourne en priorité basse et limite ses lectures pour ne pas ralentir votre poste ni votre connexion.">
            {a.debit.type === 'local'
              ? `Lecture du disque limitée à ${fmtTaille(a.debit.limite)}/s, en priorité basse : votre poste reste utilisable.`
              : a.debit.mode === 'lent'
                ? `Connexion lente détectée (télétravail ?${a.debit.latence != null ? `, ${a.debit.latence} ms` : ''}) : lecture de I: limitée à ${fmtTaille(a.debit.limite)}/s pour ne pas saturer votre connexion.`
                : `Lecture de I: limitée à ${fmtTaille(a.debit.limite)}/s pour ne pas encombrer le réseau.`}
          </div>
        )}
        <ArrierePlan duree={cible === 'poste' ? 'souvent 10 à 20 minutes' : 'parfois plus longue sur un lecteur réseau'} />
        {a.derniere && <div style={{ color: '#64748b', fontSize: '0.8rem', marginTop: 10 }}>{fmtDerniere(a.derniere)} : elle sera remplacée quand la nouvelle sera finie (et gardée si celle-ci échoue).</div>}
      </div>
    );
  }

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
          <div><div style={{ fontSize: '0.72rem', color: '#64748b' }}>Bases de données</div><div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{fmtNb(basesUtil.length)}</div>{!!d.serveurs?.length && <div style={{ fontSize: '0.72rem', color: '#64748b' }}>+ {d.serveurs.length} serveur{d.serveurs.length > 1 ? 's' : ''}</div>}</div>
          <div style={{ marginLeft: 'auto', textAlign: 'right', fontSize: '0.72rem', color: '#64748b' }}>
            {d.racine} · dernière analyse complète le {new Date(d.date).toLocaleString('fr-FR')}<br />
            {a.erreurRelance && <span style={{ color: '#b91c1c' }}>La nouvelle analyse a échoué ({a.erreurRelance}) : résultat précédent affiché.<br /></span>}
            {!!a.rgpdAbandons && <>{fmtNb(a.rgpdAbandons)} document{a.rgpdAbandons > 1 ? 's' : ''} trop long{a.rgpdAbandons > 1 ? 's' : ''} à lire, non analysé{a.rgpdAbandons > 1 ? 's' : ''}<br /></>}
            <button onClick={lancer} style={{ ...styles.bouton, padding: '4px 10px', marginTop: 4 }}><RefreshCw size={13} /> Relancer</button>
          </div>
        </div>
        <div style={{ ...styles.carte, padding: 0 }}>
          <Filtres vue={cible}>
            <Reglage titre="Afficher">
              <Choix valeur={onglet} onChange={(v) => setOnglet(v)} options={[
                ['carte', <><MapIcon size={14} /> Carte</>],
                ['gros', <><HardDrive size={14} /> Gros fichiers</>],
                ['doublons', <><Copy size={14} /> Doublons ({fmtNb(d.nbDoublons)})</>],
                ['rgpd', <><FileWarning size={14} /> Données personnelles ({fmtNb(d.rgpd.length)})</>],
                ['bases', <><Database size={14} /> Bases de données ({fmtNb(basesUtil.length + (d.serveurs?.length || 0))})</>],
              ]} />
            </Reglage>
            {(onglet === 'carte' || onglet === 'gros') && (
              <Reglage titre="Fichiers">
                <Choix valeur={expert} onChange={(m) => { setExpert(m); setSelection(null); }} options={[[false, 'Mes fichiers'], [true, 'Tout (mode expert)']]} />
              </Reglage>
            )}
            {onglet === 'rgpd' && <>
              <Reglage titre="Niveau">
                <Choix valeur={niveauFiltre} onChange={setNiveauFiltre} options={[[0, 'Tous les niveaux'], [3, 'Sensible'], [2, 'Personnel'], [1, 'À vérifier']]} />
              </Reglage>
              <Reglage titre="Type de donnée">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {typesRgpd.map(([t, n]) => {
                    const actif = typesFiltre.has(t);
                    return <button key={t} onClick={() => basculerType(t)} title={actif ? 'Retirer ce filtre' : 'Ne montrer que les documents contenant ce type de donnée'}
                      style={{ border: `1px solid ${actif ? '#0078a4' : '#cbd5e1'}`, background: actif ? '#0078a4' : '#f8fafc', color: actif ? '#fff' : '#334155', borderRadius: 999, padding: '2px 8px', fontSize: '0.72rem', cursor: 'pointer', fontWeight: actif ? 700 : 500 }}>
                      {t} <span style={{ opacity: 0.75 }}>{fmtNb(n)}</span></button>;
                  })}
                </div>
              </Reglage>
              {(typesFiltre.size > 0 || niveauFiltre > 0) && <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.75rem', color: '#475569' }}>
                <span>{fmtNb(rgpdFiltre.length)} document{rgpdFiltre.length > 1 ? 's' : ''} affiché{rgpdFiltre.length > 1 ? 's' : ''}</span>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <button onClick={() => { setTypesFiltre(new Set()); setNiveauFiltre(0); }} style={{ ...styles.bouton, padding: '2px 8px', fontSize: '0.72rem' }}><X size={12} /> Tout afficher</button>
                  {ajouterBtn(`rgpd-filtre:${niveauFiltre}:${[...typesFiltre].sort().join('|')}`, `Données personnelles : ${[...typesFiltre].join(', ') || 'niveau filtré'} (${rgpdFiltre.length})`, rgpdFiltre.map((r) => r.p))}
                </div>
              </div>}
            </>}
          </Filtres>
          <div style={{ padding: 14 }}>
            {onglet === 'carte' && <>
              {expert && <div style={{ color: '#64748b', fontSize: '0.8rem', marginBottom: 8 }}>En gris : système, applications, caches et outils — à ne pas toucher.</div>}
              <Treemap racine={racine} hauteur={Math.max(460, window.innerHeight - 380)} selection={selection} onSelection={(n, c) => { setSelection(n); setCheminSel(c); }} />
              {selection && (() => {
                const f = fichiersDuNoeud(selection.cle);
                return (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10, background: '#f8fafc', borderRadius: 10, padding: 10 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>{[...cheminSel.slice(1).map((x) => x.nom), selection.nom].join(' › ')}</div>
                      <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{f.fichier ? `${fmtTaille(selection.octets)} · fichier ${f.fichier}` : `${fmtTaille(selection.octets)} · ${fmtNb(selection.nombre)} fichiers${f.chemins.length ? ` · ${fmtNb(f.chemins.length)} déplaçables` : ''}`}</div>
                      {avisOuvrir && f.fichier && <div style={{ fontSize: '0.75rem', color: '#0f5f80', marginTop: 2 }}>{avisOuvrir}</div>}
                    </div>
                    {f.fichier && <>
                      <button onClick={() => ouvrir(f.fichier!, 'fichier')} title="Ouvrir le fichier" style={{ ...styles.bouton, padding: '3px 8px', fontSize: '0.75rem' }}><ExternalLink size={13} /> Ouvrir</button>
                      <button onClick={() => ouvrir(f.fichier!, 'dossier')} title="Ouvrir le dossier qui le contient (Explorateur)" style={{ ...styles.bouton, padding: '3px 8px', fontSize: '0.75rem' }}><FolderOpen size={13} /> Dossier</button>
                    </>}
                    {f.chemins.length ? ajouterBtn(selection.cle, f.libelle, f.chemins) : <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Rien de déplaçable ici (système ou application)</span>}
                  </div>
                );
              })()}
            </>}
            {onglet === 'gros' && (
              <div style={{ maxHeight: 'max(520px, calc(100vh - 330px))', overflowY: 'auto' }}>
                <table style={styles.table}>
                  <thead><tr><th style={styles.th}>Fichier</th><th style={styles.th}>Taille</th><th style={styles.th}>Modifié</th><th style={styles.th}></th></tr></thead>
                  <tbody>{d.gros.filter(([p]) => expert || tailles.has(p)).map(([p, s, m]) => (
                    <tr key={p}><td style={{ ...styles.td, wordBreak: 'break-all' }}><b>{nomDe(p)}</b><div style={{ color: '#64748b' }}>{dossierDe(p)}</div></td><td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{fmtTaille(s)}</td><td style={styles.td}>{new Date(m).toLocaleDateString('fr-FR')}</td><td style={styles.td}>{ajouterBtn(`gros:${p}`, nomDe(p), [p])}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {onglet === 'doublons' && (
              <div style={{ maxHeight: 'max(520px, calc(100vh - 330px))', overflowY: 'auto' }}>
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

                {avisOuvrir && <div style={{ fontSize: '0.78rem', color: '#0f172a', background: '#e0f2fe', borderRadius: 8, padding: '6px 10px', marginBottom: 8 }}>{avisOuvrir}</div>}
                <div style={{ maxHeight: 'max(520px, calc(100vh - 330px))', overflowY: 'auto' }}>
                  <table style={styles.table}>
                    <thead><tr><th style={styles.th}>Niveau</th><th style={styles.th}>Document</th><th style={styles.th}>Constat</th><th style={styles.th}></th></tr></thead>
                    <tbody>{rgpdFiltre.slice(0, 2000).map((r) => (
                      <tr key={r.p}><td style={styles.td}><Niveau n={r.niveau} /></td>
                        <td style={{ ...styles.td, wordBreak: 'break-all', maxWidth: 360 }}><b>{nomDe(r.p)}</b><div style={{ color: '#64748b' }}>{dossierDe(r.p)} · {fmtTaille(r.s)} · {new Date(r.m).toLocaleDateString('fr-FR')}</div></td>
                        <td style={styles.td}><Constat r={r} /></td>
                        <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                            <button onClick={() => ouvrir(r.p, 'fichier')} title="Ouvrir le document pour vérifier son contenu" style={{ ...styles.bouton, padding: '3px 8px', fontSize: '0.75rem' }}><ExternalLink size={13} /> Ouvrir</button>
                            <button onClick={() => ouvrir(r.p, 'dossier')} title="Ouvrir le dossier qui le contient (Explorateur)" style={{ ...styles.bouton, padding: '3px 8px', fontSize: '0.75rem' }}><FolderOpen size={13} /> Dossier</button>
                            {ajouterBtn(`rgpd:${r.p}`, `${nomDe(r.p)} (RGPD)`, [r.p])}
                          </div></td></tr>
                    ))}</tbody>
                  </table>
                  {!!d.rgpd.length && !rgpdFiltre.length && <div style={{ padding: 20, color: '#64748b', textAlign: 'center' }}>Aucun document pour ce filtre.</div>}
                  {!d.rgpd.length && <div style={{ padding: 20, color: '#16a34a', textAlign: 'center' }}>Aucune donnée personnelle repérée dans les documents.</div>}
                </div>
              </div>
            )}
            {onglet === 'bases' && (
              <div style={{ maxHeight: 'max(520px, calc(100vh - 330px))', overflowY: 'auto' }}>
                <div style={{ fontSize: '0.8rem', color: '#475569', marginBottom: 8 }}>
                  Vos bases de données : fichiers Access, SQLite, dBase, archives Outlook… repérés par leur signature, quel que soit leur nom, et serveurs de bases installés sur ce poste.
                  Les bases internes des logiciels (navigateur, Teams, Windows…) ne sont pas listées{d.basesIgnorees ? ` (${fmtNb(d.basesIgnorees)} écartées)` : ''}.
                </div>
                {!!d.serveurs?.length && (
                  <div style={{ marginBottom: 14 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: 6, color: '#1e293b' }}>Serveurs de bases de données sur ce poste</div>
                    <table style={styles.table}>
                      <thead><tr><th style={styles.th}>Moteur</th><th style={styles.th}>Service</th><th style={styles.th}>État</th><th style={styles.th}>Données</th><th style={styles.th}>Taille</th></tr></thead>
                      <tbody>{d.serveurs.map((x, i) => (
                        <tr key={i}>
                          <td style={{ ...styles.td, fontWeight: 600, whiteSpace: 'nowrap' }}>{x.moteur}</td>
                          <td style={styles.td}>{x.service || '—'}</td>
                          <td style={styles.td}>{x.etat || '—'}</td>
                          <td style={{ ...styles.td, wordBreak: 'break-all' }}>{x.donnees || 'dossier non accessible'}</td>
                          <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{x.s != null ? fmtTaille(x.s) : '—'}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
                <table style={styles.table}>
                  <thead><tr><th style={styles.th}>Type</th><th style={styles.th}>Fichier</th><th style={styles.th}>Taille</th><th style={styles.th}>Modifié</th><th style={styles.th}></th></tr></thead>
                  <tbody>{basesUtil.map((b) => (
                    <tr key={b.p}>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap', fontWeight: 600 }}>{b.type}</td>
                      <td style={{ ...styles.td, wordBreak: 'break-all' }}><b>{nomDe(b.p)}</b><div style={{ color: '#64748b' }}>{dossierDe(b.p)}</div></td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{fmtTaille(b.s)}</td>
                      <td style={styles.td}>{new Date(b.m).toLocaleDateString('fr-FR')}</td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{!b.type.includes('non téléchargé') && <button onClick={() => ouvrir(b.p, 'dossier')} title="Ouvrir le dossier qui la contient" style={{ ...styles.bouton, padding: '3px 8px', fontSize: '0.75rem' }}><FolderOpen size={13} /> Dossier</button>}</td>
                    </tr>
                  ))}</tbody>
                </table>
                {!basesUtil.length && !d.serveurs?.length && <div style={{ padding: 20, color: '#16a34a', textAlign: 'center' }}>Aucune base de données personnelle trouvée.</div>}
                {avisOuvrir && <div style={{ fontSize: '0.78rem', color: '#0f172a', background: '#e0f2fe', borderRadius: 8, padding: '6px 10px', marginTop: 8 }}>{avisOuvrir}</div>}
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
