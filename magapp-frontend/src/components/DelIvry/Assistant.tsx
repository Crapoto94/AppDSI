import { useState, type ReactNode } from 'react';
import { Sparkles, Brush, ShieldAlert, Layers, Monitor, Mail, Server, Check, ArrowLeft, ArrowRight, Loader2 } from 'lucide-react';
import { api, agent, styles, type EtatAgent } from './commun';
import type { VueDelIvry } from './Tableau';

// Assistant Del-Ivry : deux questions simples (« je veux… », « où… »), puis Del-Ivry lance les bonnes analyses.
type But = 'menage' | 'rgpd' | 'les deux';
type Lieu = 'poste' | 'mail' | 'i';

function Choix({ icone, titre, texte, choisi, onClick, desactive, note }: { icone: ReactNode; titre: string; texte: string; choisi: boolean; onClick: () => void; desactive?: boolean; note?: string }) {
  return (
    <button onClick={onClick} disabled={desactive}
      style={{ textAlign: 'left', display: 'flex', gap: 12, alignItems: 'flex-start', padding: 14, borderRadius: 14, cursor: desactive ? 'not-allowed' : 'pointer', opacity: desactive ? 0.5 : 1,
        border: choisi ? '2px solid #0078a4' : '1px solid #e2e8f0', background: choisi ? '#f0f9ff' : '#fff', position: 'relative' }}>
      <div style={{ width: 42, height: 42, minWidth: 42, borderRadius: 12, background: choisi ? '#0078a4' : '#f1f5f9', color: choisi ? '#fff' : '#0078a4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{icone}</div>
      <div>
        <div style={{ fontWeight: 800, color: '#0f172a' }}>{titre}</div>
        <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: 2 }}>{texte}</div>
        {note && <div style={{ fontSize: '0.74rem', color: '#b45309', marginTop: 4 }}>{note}</div>}
      </div>
      {choisi && <Check size={18} color="#0078a4" style={{ position: 'absolute', top: 10, right: 10 }} />}
    </button>
  );
}

export default function Assistant({ local, lance }: { local: EtatAgent | null; lance: (vues: VueDelIvry[]) => void }) {
  const [etape, setEtape] = useState(1);
  const [but, setBut] = useState<But | null>(null);
  const [lieux, setLieux] = useState<Set<Lieu>>(new Set());
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');
  const iPresent = !!local?.cibles?.i?.present;
  const basculer = (l: Lieu) => { const n = new Set(lieux); if (n.has(l)) n.delete(l); else n.add(l); setLieux(n); };
  const menage = but === 'menage' || but === 'les deux';
  const rgpd = but === 'rgpd' || but === 'les deux';

  const NOMS: Record<Lieu, string> = { poste: 'mon ordinateur', mail: 'ma boîte mail', i: 'mon espace individuel sur le serveur (I:)' };
  const plan: string[] = [];
  if (lieux.has('mail') && menage) plan.push('Carte de votre boîte mail : qui et quoi prend de la place');
  if (lieux.has('mail') && rgpd) plan.push('Lecture des messages et pièces jointes des 12 derniers mois pour repérer les données personnelles');
  for (const l of ['poste', 'i'] as Lieu[]) if (lieux.has(l)) plan.push(`${l === 'poste' ? 'Mon ordinateur' : 'Mon lecteur I:'} : ${menage ? 'carte des fichiers, gros fichiers, doublons' : 'inventaire des fichiers'}${rgpd ? ', puis lecture des documents (RGPD)' : ''}`);

  const go = async () => {
    setEnvoi(true); setErreur('');
    const vues: VueDelIvry[] = [];
    try {
      if (lieux.has('mail') && menage) { await api('/mail/carte', { method: 'POST' }); vues.push('mail-menage'); }
      if (lieux.has('mail') && rgpd) { await api('/mail/rgpd', { method: 'POST', body: { mois: 12 } }); vues.push('mail-rgpd'); }
      for (const l of ['poste', 'i'] as const) if (lieux.has(l)) { await agent('/analyse', { cible: l, rgpd }); vues.push(l); }
      lance(vues);
    } catch (x) { setErreur((x as Error).message); } finally { setEnvoi(false); }
  };

  const pas = (n: number, t: string) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: etape >= n ? '#0078a4' : '#94a3b8', fontWeight: etape === n ? 800 : 600, fontSize: '0.8rem' }}>
      <span style={{ width: 22, height: 22, borderRadius: 999, background: etape >= n ? '#0078a4' : '#e2e8f0', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.72rem' }}>{etape > n ? <Check size={13} /> : n}</span>{t}
    </div>
  );

  return (
    <div style={{ ...styles.carte, padding: 22 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}><Sparkles size={20} color="#0078a4" /><div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#0f172a' }}>Que voulez-vous faire ?</div></div>
      <div style={{ fontSize: '0.83rem', color: '#64748b', marginBottom: 14 }}>Deux questions, et Del-Ivry s'occupe du reste. Rien n'est supprimé sans votre accord.</div>
      <div style={{ display: 'flex', gap: 18, marginBottom: 16, flexWrap: 'wrap' }}>{pas(1, 'Je veux…')}{pas(2, 'Où ?')}{pas(3, 'C\'est parti')}</div>

      {etape === 1 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 12 }}>
          <Choix icone={<Brush size={20} />} titre="Faire du ménage" texte="Voir ce qui prend de la place (gros fichiers, doublons, vieux messages) et le jeter." choisi={but === 'menage'} onClick={() => { setBut('menage'); setEtape(2); }} />
          <Choix icone={<ShieldAlert size={20} />} titre="Vérifier mes données personnelles ou sensibles" texte="Repérer les RIB, cartes bancaires, données de santé, n° de sécurité sociale, listes de personnes." choisi={but === 'rgpd'} onClick={() => { setBut('rgpd'); setEtape(2); }} />
          <Choix icone={<Layers size={20} />} titre="Les deux" texte="Le ménage et la vérification des données personnelles, en une fois." choisi={but === 'les deux'} onClick={() => { setBut('les deux'); setEtape(2); }} />
        </div>
      )}

      {etape === 2 && (
        <>
          <div style={{ fontSize: '0.85rem', color: '#334155', marginBottom: 10 }}>Choisissez un ou plusieurs endroits :</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 12 }}>
            <Choix icone={<Monitor size={20} />} titre="Sur mon ordinateur" texte="Le disque C: (vos documents, bureau, téléchargements…)." choisi={lieux.has('poste')} onClick={() => basculer('poste')}
              desactive={!local} note={!local ? 'Agent Del-Ivry indisponible sur ce poste' : undefined} />
            <Choix icone={<Mail size={20} />} titre="Dans ma boîte mail" texte="Vos messages et pièces jointes Microsoft 365." choisi={lieux.has('mail')} onClick={() => basculer('mail')} />
            <Choix icone={<Server size={20} />} titre="Sur mon espace individuel du serveur" texte="Votre lecteur réseau personnel I:." choisi={lieux.has('i')} onClick={() => basculer('i')}
              desactive={!local || !iPresent} note={!local ? 'Agent Del-Ivry indisponible sur ce poste' : !iPresent ? 'Lecteur I: non connecté sur ce poste' : undefined} />
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
            <button onClick={() => setEtape(1)} style={styles.bouton}><ArrowLeft size={15} /> Retour</button>
            <button onClick={() => setEtape(3)} disabled={!lieux.size} style={{ ...styles.boutonPrimaire, opacity: lieux.size ? 1 : 0.5 }}>Suivant <ArrowRight size={15} /></button>
          </div>
        </>
      )}

      {etape === 3 && (
        <>
          <div style={{ fontSize: '0.88rem', color: '#0f172a', marginBottom: 8 }}>
            <b>{but === 'menage' ? 'Faire du ménage' : but === 'rgpd' ? 'Vérifier mes données personnelles' : 'Faire du ménage et vérifier mes données personnelles'}</b> dans {[...lieux].map((l) => NOMS[l]).join(', ')}.
          </div>
          <ul style={{ margin: '0 0 10px 18px', padding: 0, fontSize: '0.83rem', color: '#334155', lineHeight: 1.6 }}>{plan.map((p) => <li key={p}>{p}</li>)}</ul>
          <div style={{ fontSize: '0.78rem', color: '#64748b', marginBottom: 12 }}>
            Selon le volume, cela peut prendre de quelques minutes à une vingtaine de minutes. Les analyses se font en arrière-plan : vous pouvez fermer Del-Ivry, vous serez prévenu par la cloche du MagApp.
          </div>
          {erreur && <div style={{ color: '#b91c1c', fontSize: '0.82rem', marginBottom: 10 }}>{erreur}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => setEtape(2)} style={styles.bouton} disabled={envoi}><ArrowLeft size={15} /> Retour</button>
            <button onClick={go} disabled={envoi} style={styles.boutonPrimaire}>{envoi ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} C'est parti</button>
          </div>
        </>
      )}
    </div>
  );
}
