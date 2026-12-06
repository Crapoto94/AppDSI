import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, PackagePlus } from 'lucide-react';
import Treemap, { type Noeud } from './Treemap';
import Quai, { type Lot } from './Quai';
import ArrierePlan from './ArrierePlan';
import { api, couleurDe, fmtTaille, fmtNb, fmtDuree, fmtJour, styles } from './commun';

// Ligne de la carte : [dossier, expéditeur, domaine, objet, taille, jour, pièce jointe, lu] (indices dans tables).
type Ligne = [number, number, number, number, number, number, number, number];
interface Carte {
  etat: 'aucune' | 'en cours' | 'terminé' | 'erreur'; faits?: number; total?: number; erreur?: string; duree?: number;
  boite?: string; tables?: { dossiers: string[]; exp: string[]; dom: string[]; obj: string[] }; lignes?: Ligne[];
}
type Axe = 'expediteur' | 'dossier' | 'date' | 'objet';
const AXES: Record<Axe, { label: string; niveaux: string[] }> = {
  expediteur: { label: 'Domaine › Expéditeur › Objet', niveaux: ['dom', 'exp', 'obj'] },
  dossier: { label: 'Dossier › Domaine › Expéditeur', niveaux: ['dossier', 'dom', 'exp'] },
  date: { label: 'Année › Mois › Domaine', niveaux: ['annee', 'mois', 'dom'] },
  objet: { label: 'Objet › Expéditeur', niveaux: ['obj', 'exp'] },
};
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

interface NoeudMail extends Noeud { indices: number[] }

export default function MailMenage() {
  const [carte, setCarte] = useState<Carte>({ etat: 'aucune' });
  const [erreur, setErreur] = useState('');
  const [ecriture, setEcriture] = useState<boolean | null>(null);
  const [axe, setAxe] = useState<Axe>('expediteur');
  const [mode, setMode] = useState<'taille' | 'nombre'>('taille');
  const [age, setAge] = useState(0);
  const [pjSeules, setPjSeules] = useState(false);
  const [selection, setSelection] = useState<NoeudMail | null>(null);
  const [quai, setQuai] = useState<Map<string, { libelle: string; indices: number[] }>>(new Map());

  const suivre = useCallback(async () => {
    try {
      let e = await api<Carte>('/mail/carte');
      if (e.etat === 'terminé') e = await api<Carte>('/mail/carte?donnees=1');
      setCarte(e);
      return e.etat;
    } catch (x) { setErreur((x as Error).message); return 'erreur'; }
  }, []);
  useEffect(() => {
    suivre();
    api<{ ecriture: boolean }>('/mail/droits').then((d) => setEcriture(d.ecriture)).catch(() => setEcriture(false));
  }, [suivre]);
  useEffect(() => {
    if (carte.etat !== 'en cours') return;
    const t = setInterval(suivre, 2000);
    return () => clearInterval(t);
  }, [carte.etat, suivre]);

  const lancer = async () => {
    setErreur(''); setQuai(new Map()); setSelection(null);
    try { setCarte(await api<Carte>('/mail/carte', { method: 'POST' })); } catch (x) { setErreur((x as Error).message); }
  };

  const racine = useMemo<NoeudMail | null>(() => {
    if (carte.etat !== 'terminé' || !carte.lignes || !carte.tables) return null;
    const { lignes, tables } = carte;
    const aujourdhui = Math.floor(Date.now() / 864e5);
    const garder: number[] = [];
    for (let i = 0; i < lignes.length; i++) {
      const l = lignes[i];
      if (age && aujourdhui - l[5] < age * 365) continue;
      if (pjSeules && !l[6]) continue;
      garder.push(i);
    }
    const valeurDe = (cle: string, l: Ligne): string => {
      switch (cle) {
        case 'dossier': return tables.dossiers[l[0]] ?? '(dossier inconnu)';
        case 'exp': return tables.exp[l[1]];
        case 'dom': return tables.dom[l[2]];
        case 'obj': return tables.obj[l[3]] || '(sans objet)';
        case 'annee': return String(new Date(l[5] * 864e5).getUTCFullYear());
        default: return MOIS[new Date(l[5] * 864e5).getUTCMonth()];
      }
    };
    const niveaux = AXES[axe].niveaux;
    const construire = (nom: string, cle: string, indices: number[], prof: number): NoeudMail => {
      let octets = 0;
      for (const i of indices) octets += lignes[i][4];
      const n: NoeudMail = { nom, cle, indices, octets, nombre: indices.length, valeur: mode === 'taille' ? octets : indices.length, couleur: couleurDe(cle.split('/')[1] || nom) };
      if (prof < niveaux.length) {
        const groupes = new Map<string, number[]>();
        for (const i of indices) { const v = valeurDe(niveaux[prof], lignes[i]); const g = groupes.get(v); if (g) g.push(i); else groupes.set(v, [i]); }
        n.enfants = [...groupes].map(([v, idx]) => construire(v, `${cle}/${v}`, idx, prof + 1));
      }
      if (prof === niveaux.length || indices.length < 2000) {
        let ancien = Infinity, recent = 0;
        for (const i of indices) { ancien = Math.min(ancien, lignes[i][5]); recent = Math.max(recent, lignes[i][5]); }
        n.info = ancien === Infinity ? '' : `Du ${fmtJour(ancien)} au ${fmtJour(recent)}`;
      }
      return n;
    };
    return construire(carte.boite || 'Ma boîte', 'boite', garder, 0);
  }, [carte, axe, mode, age, pjSeules]);

  const lots: Lot[] = useMemo(() => [...quai].map(([cle, l]) => {
    let octets = 0;
    for (const i of l.indices) octets += carte.lignes?.[i]?.[4] ?? 0;
    return { cle, libelle: l.libelle, octets, nombre: l.indices.length };
  }), [quai, carte.lignes]);
  const surQuai = (cle: string) => [...quai.keys()].some((k) => cle === k || cle.startsWith(k + '/'));
  const poser = (n: NoeudMail, chemin: Noeud[]) => {
    const q = new Map([...quai].filter(([k]) => !k.startsWith(n.cle + '/'))); // le lot englobe ses sous-lots
    const libelle = [...chemin.slice(1).map((x) => x.nom), n.nom].join(' › ');
    q.set(n.cle, { libelle: `${libelle}${age ? ` (plus de ${age} an${age > 1 ? 's' : ''})` : ''}${pjSeules ? ' (avec PJ)' : ''}`, indices: n.indices });
    setQuai(q); setSelection(null);
  };
  const [cheminSel, setCheminSel] = useState<Noeud[]>([]);
  const vider = async () => {
    const indices = [...new Set([...quai.values()].flatMap((l) => l.indices))];
    const r = await api<{ deplaces: number; echecs: number; erreur?: string }>('/mail/quai/vider', { method: 'POST', body: { indices, attendu: indices.length } });
    setQuai(new Map()); setSelection(null);
    await suivre(); // le serveur a retiré les messages partis de la carte : écran à jour tout de suite
    return `${fmtNb(r.deplaces)} message${r.deplaces > 1 ? 's' : ''} déplacé${r.deplaces > 1 ? 's' : ''} dans « Éléments supprimés »${r.echecs ? ` (${r.echecs} échec${r.echecs > 1 ? 's' : ''})` : ''}. La carte est à jour.`;
  };

  if (carte.etat === 'aucune' || carte.etat === 'erreur') {
    return (
      <div style={{ ...styles.carte, textAlign: 'center', padding: 40 }}>
        <div style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 8 }}>Carte de votre boîte mail</div>
        <div style={{ color: '#64748b', fontSize: '0.85rem', marginBottom: 16 }}>Del-Ivry lit la liste de vos messages (expéditeur, objet, taille, date) sans les ouvrir, et vous montre ce qui prend de la place.</div>
        {(erreur || carte.erreur) && <div style={{ color: '#b91c1c', marginBottom: 12, fontSize: '0.85rem' }}>{erreur || carte.erreur}</div>}
        <button onClick={lancer} style={styles.boutonPrimaire}><RefreshCw size={16} /> Analyser ma boîte</button>
      </div>
    );
  }
  if (carte.etat === 'en cours' || !racine) {
    return (
      <div style={{ ...styles.carte, textAlign: 'center', padding: 40 }}>
        <Loader2 size={28} className="spin" color="#0078a4" />
        <div style={{ marginTop: 10, fontWeight: 600 }}>Lecture de la boîte… {fmtNb(carte.faits || 0)} messages</div>
        <div style={{ color: '#64748b', fontSize: '0.8rem' }}>{fmtDuree(carte.duree || 0)}</div>
        {((carte.duree || 0) >= 8 || (carte.faits || 0) > 20000) && <ArrierePlan />}
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 300px', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        <div style={{ ...styles.carte, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: 10 }}>
          <select value={axe} onChange={(e) => { setAxe(e.target.value as Axe); setSelection(null); }} style={{ padding: 6, borderRadius: 8, border: '1px solid #cbd5e1' }}>
            {Object.entries(AXES).map(([k, a]) => <option key={k} value={k}>{a.label}</option>)}
          </select>
          <div style={{ display: 'flex', border: '1px solid #cbd5e1', borderRadius: 8, overflow: 'hidden' }}>
            {(['taille', 'nombre'] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)} style={{ padding: '6px 10px', border: 'none', background: mode === m ? '#0078a4' : '#fff', color: mode === m ? '#fff' : '#334155', cursor: 'pointer', fontSize: '0.8rem' }}>{m === 'taille' ? 'Taille' : 'Nombre'}</button>
            ))}
          </div>
          <select value={age} onChange={(e) => setAge(Number(e.target.value))} style={{ padding: 6, borderRadius: 8, border: '1px solid #cbd5e1' }}>
            <option value={0}>Tous les messages</option>
            {[1, 2, 3, 5, 10].map((a) => <option key={a} value={a}>Plus de {a} an{a > 1 ? 's' : ''}</option>)}
          </select>
          <label style={{ fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: 4 }}><input type="checkbox" checked={pjSeules} onChange={(e) => setPjSeules(e.target.checked)} /> Avec pièce jointe</label>
          <span style={{ marginLeft: 'auto', fontSize: '0.75rem', color: '#64748b' }}>{fmtNb(carte.lignes?.length || 0)} messages lus en {fmtDuree(carte.duree || 0)}</span>
          <button onClick={lancer} style={{ ...styles.bouton, padding: '5px 10px' }}><RefreshCw size={14} /> Relancer</button>
        </div>
        <div style={styles.carte}>
          <Treemap racine={racine} selection={selection} onSelection={(n, c) => { setSelection(n as NoeudMail | null); setCheminSel(c); }} auQuai={(n) => surQuai(n.cle)} />
          <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: 6 }}>Clic : choisir · double-clic : entrer · zones hachurées : déjà sur le quai.</div>
        </div>
        {selection && (
          <div style={{ ...styles.carte, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontWeight: 700 }}>{selection.nom}</div>
              <div style={{ fontSize: '0.8rem', color: '#64748b' }}>{fmtTaille(selection.octets)} · {fmtNb(selection.nombre)} messages{selection.info ? ` · ${selection.info}` : ''}</div>
            </div>
            <button disabled={surQuai(selection.cle)} onClick={() => poser(selection, cheminSel)} style={{ ...styles.boutonPrimaire, opacity: surQuai(selection.cle) ? 0.5 : 1 }}><PackagePlus size={16} /> Mettre au quai</button>
          </div>
        )}
      </div>
      <Quai lots={lots} retirer={(cle) => { const q = new Map(quai); q.delete(cle); setQuai(q); }} vider={vider} destination="« Éléments supprimés » de votre boîte"
        bloque={ecriture === false ? 'Pour l’instant, Del-Ivry n’a que le droit de lecture sur les boîtes (Mail.Read) : le quai se prépare, mais il ne pourra être vidé qu’une fois le droit Mail.ReadWrite accordé par la DSI.' : undefined} />
    </div>
  );
}
