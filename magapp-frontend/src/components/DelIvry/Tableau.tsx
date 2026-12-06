import { type ReactNode } from 'react';
import { Mail, ShieldCheck, Monitor, FolderOpen, HardDrive, Copy, ShieldAlert, Container, RefreshCw, ArrowRight, Sparkles, HelpCircle } from 'lucide-react';
import { fmtTaille, fmtNb, styles, NIVEAUX, type EtatAgent, type DerniereAnalyse } from './commun';

// Tableau de bord Del-Ivry : les chiffres des dernières analyses (poste, lecteur I:, boîte mail).
// Les chiffres du poste et de I: viennent de l'agent local (ils ne quittent pas le poste) ;
// ceux de la boîte mail, du serveur AppDSI (analyses gardées en mémoire le temps de la session du serveur).

export type VueDelIvry = 'tableau' | 'assistant' | 'aide' | 'mail-menage' | 'mail-rgpd' | 'poste' | 'i' | 'quai' | 'dpo-postes' | 'dpo-serveurs';

export interface ResumeMail {
  carte: null | { etat: string; fin: number | null; archive?: boolean; precedente?: number; messages?: number; octets?: number; nonLus?: number; avecPj?: number; ancienneteAns?: number | null;
    topExpediteurs?: [string, number, number][]; topDossiers?: [string, number, number][]; ages?: [string, number][] };
  rgpd: null | { etat: string; fin: number | null; archive?: boolean; precedente?: number; mois: number; messages?: number; vigilances?: number; sensibles?: number; niveaux?: Record<string, number>; types?: Record<string, number> };
}

export const date = (t?: number | null) => (t ? `${new Date(t).toLocaleDateString('fr-FR')} à ${new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '');

/** Tuile chiffrée ; avec onClick, elle filtre la liste en dessous (actif = filtre en cours). */
export function Tuile({ icone, couleur, valeur, label, sous, onClick, actif, titre }: { icone: ReactNode; couleur: string; valeur: string; label: string; sous?: string; onClick?: () => void; actif?: boolean; titre?: string }) {
  return (
    <div onClick={onClick} title={titre} role={onClick ? 'button' : undefined}
      style={{ ...styles.carte, padding: 14, borderLeft: `4px solid ${couleur}`, display: 'flex', gap: 12, alignItems: 'center',
        ...(onClick ? { cursor: 'pointer' } : {}), ...(actif ? { background: '#f0f9ff', boxShadow: `0 0 0 2px ${couleur}` } : {}) }}>
      <div style={{ color: couleur }}>{icone}</div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#0f172a', lineHeight: 1.1 }}>{valeur}</div>
        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155' }}>{label}</div>
        {sous && <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{sous}</div>}
      </div>
    </div>
  );
}

/** Barres horizontales libellées (une seule teinte : la longueur porte la valeur). */
export function Barres({ lignes, format, couleur = '#0078a4' }: { lignes: [string, number, string?][]; format: (n: number) => string; couleur?: string }) {
  const max = Math.max(1, ...lignes.map((l) => l[1]));
  if (!lignes.length) return <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Rien à afficher.</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {lignes.map(([nom, v, info]) => (
        <div key={nom} style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 38%) 1fr auto', gap: 8, alignItems: 'center', fontSize: '0.78rem' }}>
          <div title={nom} style={{ color: '#334155', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{nom}</div>
          <div style={{ background: '#f1f5f9', borderRadius: 4, height: 10 }}><div style={{ width: `${Math.max(2, (v / max) * 100)}%`, height: '100%', background: couleur, borderRadius: 4 }} /></div>
          <div style={{ color: '#0f172a', fontWeight: 600, whiteSpace: 'nowrap' }}>{format(v)}{info ? <span style={{ color: '#94a3b8', fontWeight: 400 }}> · {info}</span> : null}</div>
        </div>
      ))}
    </div>
  );
}

function Source({ icone, fond, titre, etat, fin, lignes, action, onAction, desactive, note }: {
  icone: ReactNode; fond: string; titre: string; etat: string | null; fin?: number | null; lignes: string[]; action: string; onAction: () => void; desactive?: boolean; note?: string;
}) {
  return (
    <div style={{ ...styles.carte, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{ width: 38, height: 38, borderRadius: 10, background: fond, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{icone}</div>
        <div style={{ fontWeight: 800, color: '#1e293b' }}>{titre}</div>
      </div>
      <div style={{ fontSize: '0.75rem', color: etat === 'en cours' ? '#0078a4' : fin ? '#0f5f80' : '#94a3b8', fontWeight: 600 }}>
        {etat === 'en cours' ? (note || 'Analyse en cours…') : fin ? `Dernière analyse complète : ${date(fin)}` : note || 'Pas encore analysé'}
      </div>
      <div style={{ fontSize: '0.8rem', color: '#475569', flex: 1 }}>{lignes.map((l) => <div key={l}>{l}</div>)}</div>
      <button onClick={onAction} disabled={desactive} style={{ ...styles.bouton, justifyContent: 'center', opacity: desactive ? 0.5 : 1, cursor: desactive ? 'not-allowed' : 'pointer' }}>{action} <ArrowRight size={14} /></button>
    </div>
  );
}

export default function Tableau({ etat, mail, charger, aller, assistant }: { etat: EtatAgent | null; mail: ResumeMail | null; charger: () => void; aller: (v: VueDelIvry) => void; assistant: ReactNode }) {

  const c: DerniereAnalyse | null | undefined = etat?.cibles?.poste?.derniere;
  const i: DerniereAnalyse | null | undefined = etat?.cibles?.i?.derniere;
  const iPresent = !!etat?.cibles?.i?.present;
  const mc = mail?.carte?.etat === 'terminé' ? mail.carte : null;
  const mr = mail?.rgpd?.etat === 'terminé' ? mail.rgpd : null;
  const vide = !c?.fin && !i?.fin && !mc && !mr;

  // Totaux toutes sources confondues.
  const vigilances = (c?.vigilances || 0) + (i?.vigilances || 0) + (mr?.vigilances || 0);
  const sensibles = (c?.sensibles || 0) + (i?.sensibles || 0) + (mr?.sensibles || 0);
  const types: Record<string, number> = {};
  for (const t of [c?.types, i?.types, mr?.types]) for (const [k, n] of Object.entries(t || {})) types[k] = (types[k] || 0) + n;
  const niveaux = [3, 2, 1].map((n) => [NIVEAUX[n].label, (c?.niveaux?.[n] || 0) + (i?.niveaux?.[n] || 0) + (mr?.niveaux?.[n] || 0)] as [string, number]);
  const recuperable = (c?.perduTotal || 0) + (i?.perduTotal || 0);

  const sources = (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 14 }}>
      <Source icone={<Monitor size={20} color="#7c3aed" />} fond="#ede9fe" titre="Mon ordinateur" etat={etat?.cibles?.poste?.analyse ?? null} fin={c?.fin}
        lignes={c?.fin ? [`${fmtTaille(c.utilOctets || 0)} de fichiers personnels`, `${fmtNb(c.nbDoublons || 0)} doublons (${fmtTaille(c.perduTotal || 0)})`, c.rgpd ? `${fmtNb(c.vigilances || 0)} vigilances RGPD` : 'RGPD non analysé'] : ['Fichiers, doublons, gros fichiers, bases de données et données personnelles du disque C:.']}
        action={c?.fin ? 'Voir le détail' : 'Analyser'} onAction={() => aller('poste')} desactive={!etat} note={!etat ? 'Agent Del-Ivry indisponible' : undefined} />
      <Source icone={<FolderOpen size={20} color="#16a34a" />} fond="#dcfce7" titre="Mon lecteur I:" etat={etat?.cibles?.i?.analyse ?? null} fin={i?.fin}
        lignes={i?.fin ? [`${fmtTaille(i.utilOctets || 0)} de fichiers`, `${fmtNb(i.nbDoublons || 0)} doublons (${fmtTaille(i.perduTotal || 0)})`, i.rgpd ? `${fmtNb(i.vigilances || 0)} vigilances RGPD` : 'RGPD non analysé'] : ['La même analyse sur votre espace réseau personnel.']}
        action={i?.fin ? 'Voir le détail' : 'Analyser'} onAction={() => aller('i')} desactive={!etat || !iPresent} note={!etat ? 'Agent Del-Ivry indisponible' : !iPresent ? 'Lecteur I: non connecté' : undefined} />
      <Source icone={<Mail size={20} color="#0078a4" />} fond="#e0f2fe" titre="Ma boîte mail : ménage" etat={mail?.carte?.etat ?? null} fin={mc?.fin}
        lignes={mc ? [`${fmtNb(mc.messages || 0)} messages · ${fmtTaille(mc.octets || 0)}`, `${fmtNb(mc.avecPj || 0)} avec pièces jointes`, `${fmtNb(mc.nonLus || 0)} non lus`] : ['Qui et quoi prend de la place dans votre boîte.']}
        action={mc ? (mc.archive ? 'Relancer l’analyse' : 'Voir la carte') : 'Analyser'} onAction={() => aller('mail-menage')} note={mail?.carte?.precedente ? `Analyse en cours · précédente : ${date(mail.carte.precedente)}` : undefined} />
      <Source icone={<ShieldCheck size={20} color="#b91c1c" />} fond="#fee2e2" titre="Ma boîte mail : RGPD" etat={mail?.rgpd?.etat ?? null} fin={mr?.fin}
        lignes={mr ? [`${fmtNb(mr.messages || 0)} messages lus (${mr.mois} derniers mois)`, `${fmtNb(mr.vigilances || 0)} messages à surveiller`, `dont ${fmtNb(mr.sensibles || 0)} sensibles`] : ['RIB, santé, n° de sécurité sociale, listes de personnes dans vos messages et pièces jointes.']}
        action={mr ? (mr.archive ? 'Relancer l’analyse' : 'Voir les résultats') : 'Analyser'} onAction={() => aller('mail-rgpd')} />
    </div>
  );

  if (vide) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ ...styles.carte, padding: 24, background: 'linear-gradient(135deg,#f0f9ff,#fff)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}><Sparkles size={22} color="#0078a4" /><div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#0f172a' }}>Bienvenue dans Del-Ivry</div></div>
          <div style={{ fontSize: '0.9rem', color: '#334155', lineHeight: 1.55, maxWidth: 900 }}>
            Del-Ivry vous aide à <b>faire le ménage</b> dans vos données et à <b>repérer les données personnelles</b> que vous conservez (RGPD) :
            dans votre boîte mail, sur votre ordinateur et sur votre lecteur réseau I:.
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 12, marginTop: 16 }}>
            {[
              [<HardDrive key="h" size={18} color="#0078a4" />, '1. Analysez', 'Choisissez une source dans le menu. Une carte montre ce qui prend de la place : dossiers, types de fichiers, expéditeurs, années.'],
              [<ShieldAlert key="s" size={18} color="#b91c1c" />, '2. Repérez', 'Del-Ivry lit vos documents et messages pour signaler les RIB, cartes bancaires, données de santé, n° de sécurité sociale, listes de personnes.'],
              [<Container key="c" size={18} color="#475569" />, '3. Déchargez', 'Posez ce qui ne sert plus sur le quai de déchargement, vérifiez, puis videz-le. Rien n\'est supprimé définitivement : tout reste récupérable.'],
            ].map(([ic, t, x]) => (
              <div key={t as string} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#0f172a', marginBottom: 4 }}>{ic}{t}</div>
                <div style={{ fontSize: '0.8rem', color: '#475569' }}>{x}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 14 }}>
            Les fichiers de votre poste et de I: sont analysés <b>sur votre poste</b> : leur contenu n'en sort pas. Les analyses longues se font en arrière-plan ;
            vous êtes prévenu par la cloche du MagApp quand c'est prêt. Ce tableau de bord se remplit au fur et à mesure de vos analyses.
          </div>
          <button onClick={() => aller('aide')} style={{ ...styles.bouton, marginTop: 12 }}><HelpCircle size={15} /> En savoir plus (aide)</button>
        </div>
        {assistant}
        {sources}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#0f172a' }}>Mon tableau de bord</div>
        <div style={{ fontSize: '0.78rem', color: '#64748b' }}>chiffres des dernières analyses</div>
        <button onClick={() => aller('assistant')} style={{ ...styles.boutonPrimaire, marginLeft: 'auto', padding: '5px 12px', fontSize: '0.8rem' }}><Sparkles size={13} /> Nouvelle analyse (assistant)</button>
        <button onClick={charger} style={{ ...styles.bouton, padding: '4px 10px', fontSize: '0.78rem' }}><RefreshCw size={13} /> Actualiser</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12 }}>
        <Tuile icone={<HardDrive size={24} />} couleur="#7c3aed" valeur={fmtTaille((c?.utilOctets || 0) + (i?.utilOctets || 0))} label="Fichiers (C: et I:)" sous={`${fmtNb((c?.utilFichiers || 0) + (i?.utilFichiers || 0))} fichiers`} />
        <Tuile icone={<Copy size={24} />} couleur="#d97706" valeur={fmtTaille(recuperable)} label="Récupérable (doublons)" sous={`${fmtNb((c?.nbDoublons || 0) + (i?.nbDoublons || 0))} groupes de doublons`} />
        <Tuile icone={<Mail size={24} />} couleur="#0078a4" valeur={mc ? fmtTaille(mc.octets || 0) : '—'} label="Boîte mail" sous={mc ? `${fmtNb(mc.messages || 0)} messages${mc.ancienneteAns != null ? ` · jusqu'à ${mc.ancienneteAns} ans` : ''}` : 'pas encore analysée'} />
        <Tuile icone={<ShieldAlert size={24} />} couleur={sensibles ? '#b91c1c' : '#16a34a'} valeur={fmtNb(vigilances)} label="Vigilances RGPD" sous={`dont ${fmtNb(sensibles)} sensibles`} />
      </div>
      {sources}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(340px,1fr))', gap: 14 }}>
        <div style={styles.carte}>
          <div style={{ fontWeight: 700, marginBottom: 10, color: '#1e293b' }}>Données personnelles par type</div>
          <Barres lignes={Object.entries(types).sort((x, y) => y[1] - x[1]).slice(0, 10)} format={(n) => `${fmtNb(n)} doc.`} couleur="#b91c1c" />
          <div style={{ fontWeight: 700, margin: '14px 0 8px', color: '#1e293b', fontSize: '0.85rem' }}>Par niveau</div>
          <Barres lignes={niveaux} format={(n) => fmtNb(n)} couleur="#9a3412" />
        </div>
        {c?.fin && (
          <div style={styles.carte}>
            <div style={{ fontWeight: 700, marginBottom: 10, color: '#1e293b' }}>Mon ordinateur : place par type de fichier</div>
            <Barres lignes={(c.categories || []).map(([k, s, n]) => [k, s, `${fmtNb(n)} fichiers`])} format={fmtTaille} couleur="#7c3aed" />
            <div style={{ fontWeight: 700, margin: '14px 0 8px', color: '#1e293b', fontSize: '0.85rem' }}>Par ancienneté</div>
            <Barres lignes={(c.ages || []).map(([k, s]) => [k, s])} format={fmtTaille} couleur="#7c3aed" />
          </div>
        )}
        {i?.fin && (
          <div style={styles.carte}>
            <div style={{ fontWeight: 700, marginBottom: 10, color: '#1e293b' }}>Mon lecteur I: : place par type de fichier</div>
            <Barres lignes={(i.categories || []).map(([k, s, n]) => [k, s, `${fmtNb(n)} fichiers`])} format={fmtTaille} couleur="#16a34a" />
            <div style={{ fontWeight: 700, margin: '14px 0 8px', color: '#1e293b', fontSize: '0.85rem' }}>Par ancienneté</div>
            <Barres lignes={(i.ages || []).map(([k, s]) => [k, s])} format={fmtTaille} couleur="#16a34a" />
          </div>
        )}
        {mc && (
          <div style={styles.carte}>
            <div style={{ fontWeight: 700, marginBottom: 10, color: '#1e293b' }}>Ma boîte mail : qui prend de la place</div>
            {mc.archive && <div style={{ fontSize: '0.78rem', color: '#64748b', marginBottom: 8 }}>Le détail par expéditeur demande une nouvelle analyse (les noms ne sont pas conservés).</div>}
            <Barres lignes={(mc.topExpediteurs || []).map(([k, s, n]) => [k, s, `${fmtNb(n)} msg`])} format={fmtTaille} />
            <div style={{ fontWeight: 700, margin: '14px 0 8px', color: '#1e293b', fontSize: '0.85rem' }}>Par ancienneté</div>
            <Barres lignes={(mc.ages || []).map(([k, s]) => [k, s])} format={fmtTaille} />
          </div>
        )}
      </div>
    </div>
  );
}
