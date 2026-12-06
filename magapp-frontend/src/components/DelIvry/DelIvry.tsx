import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { X, Mail, ShieldCheck, Monitor, FolderOpen, ArrowLeft, Container, AlertTriangle, Server } from 'lucide-react';
import MailMenage from './MailMenage';
import { MailRgpd } from './Rgpd';
import Poste from './Poste';
import ModuleVersion from '../../ep/ModuleVersion';
import { api, agent, styles, fmtDerniere, type EtatAgent } from './commun';

// Del-Ivry (BETA) : ménage et analyse RGPD de la boîte mail, du poste et du lecteur I: de l'agent connecté.
// Boîte mail : serveur AppDSI (Microsoft Graph, uniquement la boîte de l'agent connecté).
// Poste et I: : agent Del-Ivry installé sur le poste et lancé par VibeConnect dans la session de l'agent.

// Boutons d'en-tête : ceux des autres outils du MagApp.
const btn: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 600, fontSize: 12.5, cursor: 'pointer' };

type Vue = 'accueil' | 'mail-menage' | 'mail-rgpd' | 'poste' | 'i';
interface InfoIrs { source: string | null; raison?: string; poste?: { nom: string; os?: string; vu?: string }; materiel?: Record<string, unknown> | null; logicielsBases?: { nom: string; version: string }[]; nbLogiciels?: number }

const TITRES: Record<Vue, string> = {
  accueil: 'Del-Ivry', 'mail-menage': 'Ménage de ma boîte mail', 'mail-rgpd': 'RGPD : ma boîte mail',
  poste: 'Mon ordinateur : ménage et RGPD', i: 'Mon lecteur I: : ménage et RGPD',
};

function Choix({ icone, fond, titre, texte, onClick, desactive, note, info }: { icone: ReactNode; fond: string; titre: string; texte: string; onClick: () => void; desactive?: boolean; note?: string; info?: string }) {
  return (
    <button onClick={onClick} disabled={desactive} style={{ ...styles.carte, textAlign: 'left', cursor: desactive ? 'not-allowed' : 'pointer', opacity: desactive ? 0.55 : 1, display: 'flex', gap: 14, alignItems: 'flex-start', transition: 'all .2s' }}
      onMouseOver={(e) => { if (!desactive) e.currentTarget.style.boxShadow = '0 8px 20px -8px rgba(0,120,164,.35)'; }} onMouseOut={(e) => { e.currentTarget.style.boxShadow = 'none'; }}>
      <div style={{ width: 52, height: 52, minWidth: 52, borderRadius: 14, background: fond, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{icone}</div>
      <div>
        <div style={{ fontWeight: 800, fontSize: '1rem', color: '#1e293b' }}>{titre}</div>
        <div style={{ fontSize: '0.83rem', color: '#64748b', marginTop: 4 }}>{texte}</div>
        {info && <div style={{ fontSize: '0.75rem', color: '#0f5f80', fontWeight: 600, marginTop: 6 }}>{info}</div>}
        {note && <div style={{ fontSize: '0.75rem', color: '#b45309', marginTop: 6 }}>{note}</div>}
      </div>
    </button>
  );
}

export default function DelIvry({ onClose, vueInitiale }: { onClose: () => void; vueInitiale?: string | null }) {
  // Ouverture depuis une notification : directement sur l'écran de l'analyse terminée.
  const [vue, setVue] = useState<Vue>(() => (vueInitiale && vueInitiale in TITRES ? vueInitiale as Vue : 'accueil'));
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
    // Même cadre que les autres outils du MagApp (Assistant finances, Mes factures) : fenêtre sur fond flouté, en-tête blanc.
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', zIndex: 2100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div style={{ background: '#f8fafc', borderRadius: 18, width: 'min(1400px, 100%)', height: '94vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 25px 60px rgba(15,23,42,.45)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px', background: '#fff', borderBottom: '1px solid #e2e8f0' }}>
        {vue !== 'accueil' && <button type="button" onClick={() => setVue('accueil')} style={btn} title="Retour à l'accueil de Del-Ivry"><ArrowLeft size={15} /> Accueil</button>}
        <Container size={22} color="#0078a4" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 17, color: '#0f172a' }}>
            {TITRES[vue]}
            <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 800, color: '#7c2d12', background: '#ffedd5', borderRadius: 999, padding: '2px 8px' }}>BETA</span>
            <ModuleVersion url="/api/del-ivry/version" title="Del-Ivry" />
          </div>
          <div style={{ fontSize: 11.5, color: '#64748b' }}>
            {vue === 'accueil' ? 'Faites le ménage et repérez les données personnelles de votre boîte mail, de votre ordinateur et de votre lecteur I:'
              : vue.startsWith('mail') ? 'Votre boîte mail Microsoft 365' : local ? `${local.poste} · rien ne quitte votre poste` : ''}
          </div>
        </div>
        <button type="button" style={btn} onClick={onClose} aria-label="Fermer"><X size={16} /></button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: 18 }}>
        <div>
          {vue === 'accueil' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 16 }}>
                <Choix icone={<Mail size={26} color="#0078a4" />} fond="#e0f2fe" titre="Faire le ménage dans ma boîte mail"
                  texte="Une carte de votre boîte : quels expéditeurs, dossiers, années prennent la place. Posez ce qui ne sert plus sur le quai de déchargement." onClick={() => setVue('mail-menage')} />
                <Choix icone={<ShieldCheck size={26} color="#b91c1c" />} fond="#fee2e2" titre="Analyse RGPD de ma boîte mail"
                  texte="Repère les messages et pièces jointes qui contiennent des RIB, cartes bancaires, n° de sécurité sociale, données de santé ou listes de personnes." onClick={() => setVue('mail-rgpd')} />
                <Choix icone={<Monitor size={26} color="#7c3aed" />} fond="#ede9fe" titre="Mon ordinateur : ménage et RGPD"
                  texte="Carte du disque C: (vos fichiers séparés du système), gros fichiers, doublons, bases de données et documents contenant des données personnelles."
                  onClick={() => setVue('poste')} desactive={!local} note={!local ? 'Agent Del-Ivry du poste indisponible' : undefined}
                  info={local ? (local.cibles?.poste?.analyse === 'en cours' ? 'Analyse en cours… ' : '') + fmtDerniere(local.cibles?.poste?.derniere) : undefined} />
                <Choix icone={<FolderOpen size={26} color="#16a34a" />} fond="#dcfce7" titre="Mon lecteur I: : ménage et RGPD"
                  texte="La même analyse sur votre espace réseau personnel I:. Les fichiers jetés vont dans un dossier « Quai de déchargement » du lecteur, récupérable."
                  onClick={() => setVue('i')} desactive={!local || !iPresent} note={!local ? 'Agent Del-Ivry du poste indisponible' : !iPresent ? 'Lecteur I: non connecté sur ce poste' : undefined}
                  info={local && iPresent ? (local.cibles?.i?.analyse === 'en cours' ? 'Analyse en cours… ' : '') + fmtDerniere(local.cibles?.i?.derniere) : undefined} />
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
    </div>
  );
}
