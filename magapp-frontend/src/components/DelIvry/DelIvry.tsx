import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { X, Mail, ShieldCheck, Monitor, FolderOpen, Container, AlertTriangle, LayoutDashboard, Sparkles, HelpCircle, Maximize2, Minimize2, Users, Server } from 'lucide-react';
import MailMenage from './MailMenage';
import { MailRgpd } from './Rgpd';
import Poste from './Poste';
import Tableau, { date, type VueDelIvry, type ResumeMail } from './Tableau';
import QuaiVue from './QuaiVue';
import Assistant from './Assistant';
import Aide from './Aide';
import { PilotagePostes, PilotageServeurs } from './Pilotage';
import { FiltresContexte } from './Filtres';
import ModuleVersion from '../../ep/ModuleVersion';
import { api, agent, type EtatAgent } from './commun';

// Del-Ivry (BETA) : ménage et analyse RGPD de la boîte mail, du poste et du lecteur I: de l'agent connecté.
// Boîte mail : serveur AppDSI (Microsoft Graph, uniquement la boîte de l'agent connecté).
// Poste et I: : agent Del-Ivry installé sur le poste et lancé par VibeConnect dans la session de l'agent.
// Mise en page : menu des actions à gauche, tableau de bord des dernières analyses par défaut.

// Boutons d'en-tête : ceux des autres outils du MagApp.
const btn: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 600, fontSize: 12.5, cursor: 'pointer' };

interface InfoIrs { source: string | null; raison?: string; poste?: { nom: string; os?: string; vu?: string; agent?: string | null }; materiel?: Record<string, unknown> | null; logicielsBases?: { nom: string; version: string; nouvelle?: string | null }[]; nbLogiciels?: number }

const TITRES: Record<VueDelIvry, string> = {
  tableau: 'Mon tableau de bord', assistant: 'Assistant', aide: 'Aide', 'mail-menage': 'Ménage de ma boîte mail', 'mail-rgpd': 'RGPD : ma boîte mail',
  poste: 'Mon ordinateur : ménage et RGPD', i: 'Mon lecteur I: : ménage et RGPD', quai: 'Le quai de déchargement',
  'dpo-postes': 'Pilotage DPO / RSSI : postes', 'dpo-serveurs': 'Pilotage DPO / RSSI : serveurs',
};

function Entree({ icone, libelle, actif, onClick, desactive, note, sous }: { icone: ReactNode; libelle: string; actif: boolean; onClick: () => void; desactive?: boolean; note?: string; sous?: string }) {
  return (
    <button onClick={onClick} disabled={desactive} title={note}
      style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '9px 12px', borderRadius: 10, border: 'none',
        background: actif ? '#e0f2fe' : 'transparent', color: desactive ? '#94a3b8' : actif ? '#0f5f80' : '#334155', fontWeight: actif ? 700 : 600, fontSize: '0.86rem',
        cursor: desactive ? 'not-allowed' : 'pointer', borderLeft: actif ? '3px solid #0078a4' : '3px solid transparent' }}>
      {icone}<span style={{ flex: 1, minWidth: 0 }}>{libelle}{sous && <span style={{ display: 'block', fontSize: 10.5, fontWeight: 500, color: '#94a3b8' }}>{sous}</span>}</span>
    </button>
  );
}

export default function DelIvry({ onClose, vueInitiale }: { onClose: () => void; vueInitiale?: string | null }) {
  // Ouverture depuis une notification : directement sur l'écran de l'analyse terminée.
  const [vue, setVue] = useState<VueDelIvry>(() => (vueInitiale && vueInitiale in TITRES ? vueInitiale as VueDelIvry : 'tableau'));
  // Écrans déjà ouverts : gardés montés pour ne pas perdre le quai en attente quand on passe d'un écran à l'autre.
  const [ouvertes, setOuvertes] = useState<Set<VueDelIvry>>(() => new Set([vue]));
  const [local, setLocal] = useState<EtatAgent | null>(null);
  const [localErreur, setLocalErreur] = useState('');
  const [irs, setIrs] = useState<InfoIrs | null>(null);
  // DPO / RSSI (superadmins et liste de /admin/magapp) : menu de pilotage des postes et des serveurs.
  const [dpo, setDpo] = useState(false);
  useEffect(() => { api<{ dpo?: boolean }>('/access').then((r) => setDpo(!!r.dpo)).catch(() => {}); }, []);
  // État des analyses (poste, I:, boîte mail) : pour le tableau de bord et les dates du menu.
  const [mail, setMail] = useState<ResumeMail | null>(null);
  const charger = useCallback(() => {
    agent<EtatAgent>('/etat').then(setLocal).catch(() => {});
    api<ResumeMail>('/mail/resume').then(setMail).catch(() => setMail({ carte: null, rgpd: null }));
  }, []);
  useEffect(() => { const t = setInterval(charger, 20000); return () => clearInterval(t); }, [charger]);
  useEffect(() => { api<ResumeMail>('/mail/resume').then(setMail).catch(() => setMail({ carte: null, rgpd: null })); }, []);
  const quand = (etat?: string | null, fin?: number | null) => (etat === 'en cours' ? 'analyse en cours…' : fin ? `analysé le ${date(fin)}` : 'jamais analysé');
  const aller = (v: VueDelIvry) => { setVue(v); setOuvertes((o) => (o.has(v) ? o : new Set([...o, v]))); };
  // Analyses lancées par l'assistant : leurs écrans repartent de zéro (ils suivront l'analyse en cours), retour au tableau de bord.
  const lance = (vues: VueDelIvry[]) => { setOuvertes((o) => new Set([...o].filter((v) => !vues.includes(v)))); charger(); setVue('tableau'); setOuvertes((o) => new Set([...o, 'tableau'])); };
  const assistant = <Assistant local={local} lance={lance} />;

  useEffect(() => {
    agent<EtatAgent>('/etat').then((e) => {
      setLocal(e);
      api<InfoIrs>(`/poste?hote=${encodeURIComponent(e.poste)}`).then(setIrs).catch((x) => setIrs({ source: null, raison: (x as Error).message }));
    }).catch(() => setLocalErreur('L’agent Del-Ivry ne répond pas sur ce poste. Il est lancé par VibeConnect à l’ouverture de session : si le problème persiste, contactez la DSI.'));
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  // Plein écran : la fenêtre occupe tout l'écran (et le navigateur passe en plein écran quand il le permet).
  const cadre = useRef<HTMLDivElement>(null);
  const [plein, setPlein] = useState(false);
  useEffect(() => {
    const sync = () => { if (!document.fullscreenElement) setPlein(false); };
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const basculerPlein = () => {
    if (!plein) { setPlein(true); cadre.current?.requestFullscreen?.().catch(() => {}); }
    else { setPlein(false); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
  };
  // Zone des filtres de l'écran actif, dans le menu sous l'action en cours.
  const [zoneFiltres, setZoneFiltres] = useState<HTMLDivElement | null>(null);
  const zone = (v: VueDelIvry) => (vue === v ? <div ref={setZoneFiltres} style={{ margin: '2px 0 8px 18px', padding: '8px 8px 8px 12px', borderLeft: '2px solid #bae6fd' }} /> : null);

  const iPresent = !!local?.cibles?.i?.present;
  const ecran = (v: VueDelIvry, contenu: ReactNode) => (ouvertes.has(v) ? <div key={v} style={{ display: vue === v ? 'block' : 'none' }}>{contenu}</div> : null);
  const titreMenu = (t: string) => <div style={{ fontSize: 10.5, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '.06em', padding: '12px 12px 4px' }}>{t}</div>;

  return (
    // Même cadre que les autres outils du MagApp (Assistant finances, Mes factures) : fenêtre sur fond flouté, en-tête blanc.
    <FiltresContexte.Provider value={{ zone: zoneFiltres, vue }}>
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', zIndex: 2100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: plein ? 0 : 12 }}>
      <div ref={cadre} style={{ background: '#f8fafc', borderRadius: plein ? 0 : 18, width: plein ? '100%' : 'min(1500px, 100%)', height: plein ? '100vh' : '94vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 25px 60px rgba(15,23,42,.45)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px', background: '#fff', borderBottom: '1px solid #e2e8f0' }}>
          <Container size={22} color="#0078a4" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 17, color: '#0f172a' }}>
              Del-Ivry
              <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 800, color: '#7c2d12', background: '#ffedd5', borderRadius: 999, padding: '2px 8px' }}>BETA</span>
              <ModuleVersion url="/api/del-ivry/version" title="Del-Ivry" />
              <span style={{ fontWeight: 600, color: '#64748b', fontSize: 14 }}> · {TITRES[vue]}</span>
            </div>
            <div style={{ fontSize: 11.5, color: '#64748b' }}>Faites le ménage et repérez les données personnelles de votre boîte mail, de votre ordinateur et de votre lecteur I:</div>
          </div>
          <button type="button" style={{ ...btn, ...(vue === 'aide' ? { background: '#e0f2fe', borderColor: '#0078a4', color: '#0f5f80' } : {}) }} onClick={() => aller('aide')} title="À quoi sert Del-Ivry, comment ça marche"><HelpCircle size={15} /> Aide</button>
          <button type="button" style={btn} onClick={basculerPlein} title={plein ? 'Revenir à la fenêtre' : 'Passer en plein écran'}>{plein ? <Minimize2 size={15} /> : <Maximize2 size={15} />} {plein ? 'Réduire' : 'Plein écran'}</button>
          <button type="button" style={btn} onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </div>
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <nav style={{ width: 240, minWidth: 240, background: '#fff', borderRight: '1px solid #e2e8f0', padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 2, overflowY: 'auto' }}>
            <Entree icone={<LayoutDashboard size={17} />} libelle="Tableau de bord" actif={vue === 'tableau'} onClick={() => aller('tableau')} />
            <Entree icone={<Sparkles size={17} />} libelle="Assistant" sous="je veux… où ?" actif={vue === 'assistant'} onClick={() => aller('assistant')} />
            {titreMenu('Boîte mail')}
            <Entree icone={<Mail size={17} />} libelle="Faire le ménage" actif={vue === 'mail-menage'} onClick={() => aller('mail-menage')} sous={quand(mail?.carte?.etat, mail?.carte?.fin)} />
            {zone('mail-menage')}
            <Entree icone={<ShieldCheck size={17} />} libelle="Analyse RGPD" actif={vue === 'mail-rgpd'} onClick={() => aller('mail-rgpd')} sous={quand(mail?.rgpd?.etat, mail?.rgpd?.fin)} />
            {zone('mail-rgpd')}
            {titreMenu('Mes fichiers')}
            <Entree icone={<Monitor size={17} />} libelle="Mon ordinateur" actif={vue === 'poste'} onClick={() => aller('poste')} desactive={!local} sous={local ? quand(local.cibles?.poste?.analyse, local.cibles?.poste?.derniere?.fin) : undefined} note={!local ? 'Agent Del-Ivry du poste indisponible' : undefined} />
            {zone('poste')}
            <Entree icone={<FolderOpen size={17} />} libelle="Mon lecteur I:" actif={vue === 'i'} onClick={() => aller('i')} desactive={!local || !iPresent} sous={local && iPresent ? quand(local.cibles?.i?.analyse, local.cibles?.i?.derniere?.fin) : undefined}
              note={!local ? 'Agent Del-Ivry du poste indisponible' : !iPresent ? 'Lecteur I: non connecté sur ce poste' : undefined} />
            {zone('i')}
            {dpo && <>
              {titreMenu('Pilotage DPO / RSSI')}
              <Entree icone={<Users size={17} />} libelle="Postes" sous="KPI et dernières analyses" actif={vue === 'dpo-postes'} onClick={() => aller('dpo-postes')} />
              <Entree icone={<Server size={17} />} libelle="Serveurs" sous="remontées Studio IRS" actif={vue === 'dpo-serveurs'} onClick={() => aller('dpo-serveurs')} />
            </>}
            {titreMenu('Récupérer')}
            <Entree icone={<Container size={17} />} libelle="Afficher le quai" actif={vue === 'quai'} onClick={() => aller('quai')} />
            <Entree icone={<HelpCircle size={17} />} libelle="Aide" sous="à quoi sert Del-Ivry" actif={vue === 'aide'} onClick={() => aller('aide')} />
            <div style={{ marginTop: 'auto', padding: '12px', fontSize: '0.72rem', color: '#64748b', borderTop: '1px solid #f1f5f9' }}>
              {localErreur && <div style={{ color: '#b45309', display: 'flex', gap: 6 }}><AlertTriangle size={14} style={{ flexShrink: 0 }} />{localErreur}</div>}
              {local && <>
                <b style={{ color: '#334155' }}>{local.poste}</b> · {local.utilisateur}<br />agent Del-Ivry {local.version}
                {irs && <div style={{ marginTop: 4, color: '#94a3b8' }}>
                  {irs.source ? <>
                    agent Studio IRS {irs.poste?.agent || '?'}
                    {irs.poste?.os && <div>{irs.poste.os}{irs.nbLogiciels ? ` · ${irs.nbLogiciels} logiciels` : ''}</div>}
                  </> : `Studio IRS : ${irs.raison}`}
                  {!!irs.logicielsBases?.length && <div style={{ marginTop: 4 }}>Bases de données :
                    {irs.logicielsBases.map((b, i) => (
                      <div key={i} style={{ paddingLeft: 8 }}>
                        {b.nom} <b style={{ color: '#64748b' }}>{b.version}</b>
                        {b.nouvelle && <span style={{ color: '#b45309' }} title="Mise à jour disponible"> → {b.nouvelle}</span>}
                      </div>
                    ))}
                  </div>}
                </div>}
              </>}
            </div>
          </nav>
          <main style={{ flex: 1, overflow: 'auto', padding: 18, minWidth: 0 }}>
            {ecran('tableau', <Tableau etat={local} mail={mail} charger={charger} aller={aller} assistant={assistant} />)}
            {ecran('assistant', assistant)}
            {ecran('mail-menage', <MailMenage />)}
            {ecran('mail-rgpd', <MailRgpd />)}
            {ecran('poste', <Poste cible="poste" titre="Analyse de mon ordinateur (C:)" />)}
            {ecran('i', <Poste cible="i" titre="Analyse de mon lecteur I:" />)}
            {ecran('quai', <QuaiVue local={local} />)}
            {ecran('aide', <Aide aller={aller} />)}
            {dpo && ecran('dpo-postes', <PilotagePostes />)}
            {dpo && ecran('dpo-serveurs', <PilotageServeurs />)}
          </main>
        </div>
      </div>
    </div>
    </FiltresContexte.Provider>
  );
}
