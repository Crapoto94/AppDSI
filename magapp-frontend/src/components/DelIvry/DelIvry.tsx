import { useEffect, useState, type ReactNode } from 'react';
import { X, Mail, ShieldCheck, Monitor, FolderOpen, ArrowLeft, Container, AlertTriangle, Server } from 'lucide-react';
import MailMenage from './MailMenage';
import { MailRgpd } from './Rgpd';
import Poste from './Poste';
import ModuleVersion from '../../ep/ModuleVersion';
import { api, agent, styles, type EtatAgent } from './commun';

// Del-Ivry (BETA) : ménage et analyse RGPD de la boîte mail, du poste et du lecteur I: de l'agent connecté.
// Boîte mail : serveur AppDSI (Microsoft Graph, uniquement la boîte de l'agent connecté).
// Poste et I: : agent Del-Ivry installé sur le poste et lancé par VibeConnect dans la session de l'agent.

type Vue = 'accueil' | 'mail-menage' | 'mail-rgpd' | 'poste' | 'i';
interface InfoIrs { source: string | null; raison?: string; poste?: { nom: string; os?: string; vu?: string }; materiel?: Record<string, unknown> | null; logicielsBases?: { nom: string; version: string }[]; nbLogiciels?: number }

const TITRES: Record<Vue, string> = {
  accueil: 'Del-Ivry', 'mail-menage': 'Ménage de ma boîte mail', 'mail-rgpd': 'RGPD : ma boîte mail',
  poste: 'Mon ordinateur : ménage et RGPD', i: 'Mon lecteur I: : ménage et RGPD',
};

function Choix({ icone, fond, titre, texte, onClick, desactive, note }: { icone: ReactNode; fond: string; titre: string; texte: string; onClick: () => void; desactive?: boolean; note?: string }) {
  return (
    <button onClick={onClick} disabled={desactive} style={{ ...styles.carte, textAlign: 'left', cursor: desactive ? 'not-allowed' : 'pointer', opacity: desactive ? 0.55 : 1, display: 'flex', gap: 14, alignItems: 'flex-start', transition: 'all .2s' }}
      onMouseOver={(e) => { if (!desactive) e.currentTarget.style.boxShadow = '0 8px 20px -8px rgba(0,120,164,.35)'; }} onMouseOut={(e) => { e.currentTarget.style.boxShadow = 'none'; }}>
      <div style={{ width: 52, height: 52, minWidth: 52, borderRadius: 14, background: fond, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{icone}</div>
      <div>
        <div style={{ fontWeight: 800, fontSize: '1rem', color: '#1e293b' }}>{titre}</div>
        <div style={{ fontSize: '0.83rem', color: '#64748b', marginTop: 4 }}>{texte}</div>
        {note && <div style={{ fontSize: '0.75rem', color: '#b45309', marginTop: 6 }}>{note}</div>}
      </div>
    </button>
  );
}

export default function DelIvry({ onClose }: { onClose: () => void }) {
  const [vue, setVue] = useState<Vue>('accueil');
  const [local, setLocal] = useState<EtatAgent | null>(null);
  const [localErreur, setLocalErreur] = useState('');
  const [irs, setIrs] = useState<InfoIrs | null>(null);

  useEffect(() => {
    agent<EtatAgent>('/etat').then((e) => {
      setLocal(e);
      api<InfoIrs>(`/poste?hote=${encodeURIComponent(e.poste)}`).then(setIrs).catch((x) => setIrs({ source: null, raison: (x as Error).message }));
    }).catch(() => setLocalErreur('L’agent Del-Ivry ne répond pas sur ce poste. Il est lancé par VibeConnect à l’ouverture de session : si le problème persiste, contactez la DSI.'));
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && vue === 'accueil') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [vue, onClose]);

  const iPresent = !!local?.cibles?.i?.present;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: '#f1f5f9', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', background: 'linear-gradient(90deg,#0f3d56,#0078a4)', color: '#fff' }}>
        {vue !== 'accueil' && <button onClick={() => setVue('accueil')} style={{ border: 'none', background: 'rgba(255,255,255,.15)', color: '#fff', borderRadius: 8, padding: 6, cursor: 'pointer', display: 'flex' }} title="Retour"><ArrowLeft size={18} /></button>}
        <Container size={24} />
        <div>
          <div style={{ fontWeight: 800, fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            {TITRES[vue]} <span style={{ background: '#f59e0b', color: '#1e293b', fontSize: '0.6rem', fontWeight: 800, padding: '1px 6px', borderRadius: 6 }}>BETA</span>
            <ModuleVersion url="/api/del-ivry/version" title="Del-Ivry" />
          </div>
          {vue === 'accueil' && <div style={{ fontSize: '0.78rem', opacity: 0.85 }}>Faites le ménage et repérez les données personnelles, avant que d'autres ne le fassent pour vous.</div>}
        </div>
        <button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'rgba(255,255,255,.15)', color: '#fff', borderRadius: 8, padding: 6, cursor: 'pointer', display: 'flex' }} title="Fermer"><X size={20} /></button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: 20 }}>
        <div style={{ maxWidth: 1400, margin: '0 auto' }}>
          {vue === 'accueil' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 16 }}>
                <Choix icone={<Mail size={26} color="#0078a4" />} fond="#e0f2fe" titre="Faire le ménage dans ma boîte mail"
                  texte="Une carte de votre boîte : quels expéditeurs, dossiers, années prennent la place. Posez ce qui ne sert plus sur le quai de déchargement." onClick={() => setVue('mail-menage')} />
                <Choix icone={<ShieldCheck size={26} color="#b91c1c" />} fond="#fee2e2" titre="Analyse RGPD de ma boîte mail"
                  texte="Repère les messages et pièces jointes qui contiennent des RIB, cartes bancaires, n° de sécurité sociale, données de santé ou listes de personnes." onClick={() => setVue('mail-rgpd')} />
                <Choix icone={<Monitor size={26} color="#7c3aed" />} fond="#ede9fe" titre="Mon ordinateur : ménage et RGPD"
                  texte="Carte du disque C: (vos fichiers séparés du système), gros fichiers, doublons, bases de données et documents contenant des données personnelles."
                  onClick={() => setVue('poste')} desactive={!local} note={!local ? 'Agent Del-Ivry du poste indisponible' : undefined} />
                <Choix icone={<FolderOpen size={26} color="#16a34a" />} fond="#dcfce7" titre="Mon lecteur I: : ménage et RGPD"
                  texte="La même analyse sur votre espace réseau personnel I:. Les fichiers jetés vont dans un dossier « Quai de déchargement » du lecteur, récupérable."
                  onClick={() => setVue('i')} desactive={!local || !iPresent} note={!local ? 'Agent Del-Ivry du poste indisponible' : !iPresent ? 'Lecteur I: non connecté sur ce poste' : undefined} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 16 }}>
                <div style={styles.carte}>
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}><Container size={18} color="#475569" /> Le quai de déchargement</div>
                  <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                    Rien n'est supprimé directement. Vous posez sur le quai ce que vous voulez jeter, vous vérifiez, puis vous le videz :
                    les messages vont dans « Éléments supprimés », les fichiers du poste dans la corbeille Windows, ceux du lecteur I: dans <i>I:\Quai de déchargement</i>. Vous pouvez toujours les récupérer.
                  </div>
                </div>
                <div style={styles.carte}>
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}><Server size={18} color="#475569" /> Mon poste</div>
                  {localErreur && <div style={{ fontSize: '0.8rem', color: '#b45309', display: 'flex', gap: 6 }}><AlertTriangle size={16} style={{ flexShrink: 0 }} />{localErreur}</div>}
                  {local && <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                    <b>{local.poste}</b> · session {local.utilisateur} · agent Del-Ivry {local.version}<br />
                    {irs?.source ? <>
                      Vu par Studio IRS{irs.poste?.os ? ` : ${irs.poste.os}` : ''}{irs.nbLogiciels ? ` · ${irs.nbLogiciels} logiciels` : ''}
                      {!!irs.logicielsBases?.length && <><br />Logiciels de bases de données : {irs.logicielsBases.map((b) => `${b.nom}${b.version ? ' ' + b.version : ''}`).join(', ')}</>}
                    </> : irs ? <span style={{ color: '#94a3b8' }}>Studio IRS : {irs.raison}</span> : null}
                  </div>}
                </div>
              </div>
            </div>
          )}
          {vue === 'mail-menage' && <MailMenage />}
          {vue === 'mail-rgpd' && <MailRgpd />}
          {vue === 'poste' && <Poste cible="poste" titre="Analyse de mon ordinateur (C:)" />}
          {vue === 'i' && <Poste cible="i" titre="Analyse de mon lecteur I:" />}
        </div>
      </div>
    </div>
  );
}
