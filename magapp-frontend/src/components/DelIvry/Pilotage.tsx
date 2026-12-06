import { useCallback, useEffect, useMemo, useState } from 'react';
import { Monitor, ShieldAlert, Clock, HardDrive, Mail, Server, Database, FileWarning, FileSearch, RefreshCw, Loader2, Search, ServerOff, FolderTree, ExternalLink, X } from 'lucide-react';
import { api, fmtNb, fmtTaille, styles, NIVEAUX } from './commun';
import { Tuile, Barres } from './Tableau';

// Pilotage Del-Ivry pour le DPO et le RSSI (superadmins et liste « DPO / RSSI » de /admin/magapp).
// Postes : bilans chiffrés remis par la veille Del-Ivry du MagApp (aucun nom de fichier, aucune valeur trouvée).
// Serveurs : remontées de Studio IRS (disques, bases de données, serveurs de fichiers et dossiers du DFS ; DLP en totaux). Rien sur la sécurité.

interface Bilan { fin: number; vigilances?: number | null; sensibles?: number | null; niveaux?: Record<string, number>; types?: Record<string, number>; utilOctets?: number; perduTotal?: number; nbDoublons?: number }
interface LignePoste { poste: string | null; username: string | null; email: string | null; c: Bilan | null; i: Bilan | null; mail: Bilan | null }
interface DonneesPostes {
  resume: { postes: number; agents: number; analysesC: number; analysesI: number; boitesMail: number; vigilances: number; sensibles: number; niveaux: Record<string, number>; types: Record<string, number>; typesMail: Record<string, number>; octets: number; perdu: number; anciennes: number; aRisque: number };
  postes: LignePoste[];
}
interface Disque { montage: string; total: number; utilise: number; pct: number }
interface LigneServeur {
  id: string; nom: string; os: string; famille: string | null; tenant: string | null; statut: string | null; vu: string | null;
  fichiers: boolean; dfs: string[]; disques: Disque[]; disqueMax: number | null; bases: { nom: string; version: string; source?: string }[];
}
interface DossierDfs { dossier: string; serveur: string; partage: string; volume: string | null; suivi: boolean; statut: string | null; disque: Disque | null }
interface DonneesServeurs {
  source: string | null; raison?: string; enCours?: boolean; avertissement?: string; maj?: number; avancee?: { etape: string; faits: number; total: number; debut: number };
  dlp?: { decouvertes: number | null; fichiersCritiques: number | null } | null; lienStudioIrs?: string | null; dfs?: DossierDfs[]; serveurs?: LigneServeur[];
}
const DFS_IVRY = '\\\\ivry\\ivry$';

const ANCIEN_MS = 90 * 864e5;
const jour = (t?: number | null) => (t ? new Date(t).toLocaleDateString('fr-FR') : '');
const grille = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10 } as const;
const champ = { display: 'flex', alignItems: 'center', gap: 6, border: '1px solid #cbd5e1', borderRadius: 10, padding: '6px 10px', background: '#fff', minWidth: 240 } as const;
const puce = (actif: boolean) => ({ ...styles.bouton, padding: '5px 10px', fontSize: '0.78rem', ...(actif ? { background: '#e0f2fe', borderColor: '#0078a4', color: '#0f5f80' } : {}) });

function Erreur({ texte }: { texte: string }) {
  return <div style={{ ...styles.carte, color: '#b45309', fontSize: '0.85rem' }}>{texte}</div>;
}

/** Une analyse dans la liste des postes : date, puis documents à surveiller et sensibles. */
function Cellule({ b }: { b: Bilan | null }) {
  if (!b) return <span style={{ color: '#cbd5e1' }}>—</span>;
  const ancien = Date.now() - b.fin > ANCIEN_MS;
  return (
    <div>
      <div style={{ color: ancien ? '#b45309' : '#334155', fontWeight: 600 }} title={ancien ? 'Analyse de plus de 90 jours' : undefined}>{jour(b.fin)}</div>
      <div style={{ color: '#64748b' }}>
        {b.vigilances == null ? 'ménage seul' : <>{fmtNb(b.vigilances)} à surveiller{b.sensibles ? <b style={{ color: NIVEAUX[3].couleur }}> · {fmtNb(b.sensibles)} sensible{b.sensibles > 1 ? 's' : ''}</b> : null}</>}
      </div>
    </div>
  );
}

const top = (t: Record<string, number> | undefined, n: number) => Object.entries(t || {}).sort((a, b) => b[1] - a[1]).slice(0, n);

export function PilotagePostes() {
  const [d, setD] = useState<DonneesPostes | null>(null);
  const [erreur, setErreur] = useState('');
  const [q, setQ] = useState('');
  const [filtre, setFiltre] = useState<'tous' | 'vigilances' | 'sensibles' | 'anciens' | 'mail'>('tous');
  const charger = useCallback(() => { setErreur(''); api<DonneesPostes>('/dpo/postes').then(setD).catch((e) => setErreur((e as Error).message)); }, []);
  useEffect(() => { charger(); }, [charger]);

  const lignes = useMemo(() => {
    const t = q.trim().toLowerCase();
    const sens = (p: LignePoste) => (p.c?.sensibles || 0) + (p.i?.sensibles || 0) + (p.mail?.sensibles || 0);
    const derniere = (p: LignePoste) => Math.max(p.c?.fin || 0, p.i?.fin || 0, p.mail?.fin || 0);
    return (d?.postes || [])
      .filter((p) => !t || [p.poste, p.username, p.email].some((x) => String(x || '').toLowerCase().includes(t)))
      .filter((p) => filtre === 'tous' || (filtre === 'sensibles' ? sens(p) > 0
        : filtre === 'vigilances' ? (p.c?.vigilances || 0) + (p.i?.vigilances || 0) + (p.mail?.vigilances || 0) > 0
        : filtre === 'mail' ? !!p.mail : Date.now() - derniere(p) > ANCIEN_MS))
      .sort((a, b) => sens(b) - sens(a) || derniere(b) - derniere(a));
  }, [d, q, filtre]);

  if (erreur) return <Erreur texte={erreur} />;
  if (!d) return <div style={{ color: '#64748b', display: 'flex', gap: 8, alignItems: 'center' }}><Loader2 size={16} className="spin" /> Chargement des bilans…</div>;
  const r = d.resume;
  const niveaux = [3, 2, 1].map((n) => [NIVEAUX[n].label, r.niveaux[n] || 0] as [string, number]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
        Bilans des dernières analyses Del-Ivry, remis par chaque poste quand l'agent ouvre le MagApp. Seulement des nombres : Del-Ivry ne remonte
        ni nom de fichier, ni objet de message, ni valeur trouvée. Un poste apparaît après sa première analyse.
      </div>
      <div style={grille}>
        <Tuile icone={<Monitor size={22} />} couleur="#0078a4" valeur={fmtNb(r.postes)} label="Postes suivis" sous={`${fmtNb(r.agents)} agents · C: ${fmtNb(r.analysesC)} · I: ${fmtNb(r.analysesI)}`} onClick={() => setFiltre('tous')} actif={filtre === 'tous'} titre="Voir tous les postes" />
        <Tuile icone={<Mail size={22} />} couleur="#0891b2" valeur={fmtNb(r.boitesMail)} label="Boîtes mail analysées" onClick={() => setFiltre('mail')} actif={filtre === 'mail'} titre="Agents dont la boîte mail est analysée" />
        <Tuile icone={<FileWarning size={22} />} couleur="#d97706" valeur={fmtNb(r.vigilances)} label="Documents à surveiller" sous={`dont ${fmtNb(r.sensibles)} sensibles`} onClick={() => setFiltre('vigilances')} actif={filtre === 'vigilances'} titre="Postes avec des documents à surveiller" />
        <Tuile icone={<ShieldAlert size={22} />} couleur="#b91c1c" valeur={fmtNb(r.aRisque)} label="Postes ou boîtes avec données sensibles" onClick={() => setFiltre('sensibles')} actif={filtre === 'sensibles'} titre="Postes avec données sensibles" />
        <Tuile icone={<Clock size={22} />} couleur="#64748b" valeur={fmtNb(r.anciennes)} label="Analyses de plus de 90 jours" onClick={() => setFiltre('anciens')} actif={filtre === 'anciens'} titre="Postes à analyser de nouveau" />
        <Tuile icone={<HardDrive size={22} />} couleur="#16a34a" valeur={fmtTaille(r.octets)} label="Fichiers des agents (C: et I:)" sous={`${fmtTaille(r.perdu)} en doublons`} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        <div style={styles.carte}><div style={{ fontWeight: 800, marginBottom: 8 }}>Données personnelles par type (postes et I:)</div><Barres lignes={top(r.types, 10)} format={fmtNb} /></div>
        <div style={styles.carte}><div style={{ fontWeight: 800, marginBottom: 8 }}>Par niveau (postes, I: et boîtes mail)</div><Barres lignes={niveaux} format={fmtNb} couleur="#b91c1c" /></div>
        <div style={styles.carte}><div style={{ fontWeight: 800, marginBottom: 8 }}>Boîtes mail : par type</div><Barres lignes={top(r.typesMail, 10)} format={fmtNb} couleur="#0891b2" /></div>
      </div>
      <div style={styles.carte}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <div style={{ fontWeight: 800, flex: 1 }}>Postes et agents ({fmtNb(lignes.length)})</div>
          <div style={champ}><Search size={14} color="#94a3b8" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Poste ou agent…" style={{ border: 'none', outline: 'none', flex: 1, fontSize: '0.82rem' }} /></div>
          <button style={puce(filtre === 'tous')} onClick={() => setFiltre('tous')}>Tous</button>
          <button style={puce(filtre === 'sensibles')} onClick={() => setFiltre('sensibles')}>Avec données sensibles</button>
          <button style={puce(filtre === 'anciens')} onClick={() => setFiltre('anciens')}>Analyse ancienne</button>
          <button style={{ ...styles.bouton, padding: '5px 10px', fontSize: '0.78rem' }} onClick={charger}><RefreshCw size={13} /> Actualiser</button>
        </div>
        <div style={{ maxHeight: 'max(420px, calc(100vh - 560px))', overflow: 'auto' }}>
          <table style={styles.table}>
            <thead><tr>{['Poste', 'Agent', 'Ordinateur (C:)', 'Lecteur I:', 'Boîte mail', 'Types repérés'].map((h) => <th key={h} style={styles.th}>{h}</th>)}</tr></thead>
            <tbody>
              {lignes.map((p, k) => {
                const types: Record<string, number> = {};
                for (const b of [p.c, p.i, p.mail]) for (const [t, n] of Object.entries(b?.types || {})) types[t] = (types[t] || 0) + n;
                return (
                  <tr key={`${p.poste}-${p.username}-${k}`}>
                    <td style={{ ...styles.td, fontWeight: 700 }}>{p.poste || <span style={{ color: '#94a3b8', fontWeight: 400 }}>boîte mail seule</span>}</td>
                    <td style={styles.td}>{p.username || '—'}{p.email && <div style={{ color: '#94a3b8' }}>{p.email}</div>}</td>
                    <td style={styles.td}><Cellule b={p.c} /></td>
                    <td style={styles.td}><Cellule b={p.i} /></td>
                    <td style={styles.td}><Cellule b={p.mail} /></td>
                    <td style={{ ...styles.td, color: '#475569' }}>{top(types, 4).map(([t, n]) => `${t} ${fmtNb(n)}`).join(' · ') || '—'}</td>
                  </tr>
                );
              })}
              {!lignes.length && <tr><td colSpan={6} style={{ ...styles.td, color: '#94a3b8', fontStyle: 'italic' }}>Aucun poste.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** Jauge d'occupation d'un disque. */
function Jauge({ d }: { d: Disque }) {
  const c = d.pct >= 90 ? '#b91c1c' : d.pct >= 85 ? '#d97706' : '#16a34a';
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '64px 70px auto', gap: 6, alignItems: 'center' }} title={`${fmtTaille(d.utilise)} sur ${fmtTaille(d.total)}`}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.montage}</span>
      <div style={{ background: '#f1f5f9', borderRadius: 4, height: 8 }}><div style={{ width: `${Math.min(100, d.pct)}%`, height: '100%', background: c, borderRadius: 4 }} /></div>
      <span style={{ color: c, fontWeight: 600 }}>{Math.round(d.pct)} %</span>
    </div>
  );
}

type FiltreServeurs = 'tous' | 'horsligne' | 'disques' | 'bases';

export function PilotageServeurs() {
  const [d, setD] = useState<DonneesServeurs | null>(null);
  const [erreur, setErreur] = useState('');
  const [q, setQ] = useState('');
  // Par défaut, seulement les serveurs de fichiers (cibles du DFS, serveurs de l'espace de noms, NAS…).
  const [tous, setTous] = useState(false);
  const [filtre, setFiltre] = useState<FiltreServeurs>('tous');
  const [dlpOuvert, setDlpOuvert] = useState(false);
  const charger = useCallback((rafraichir = false) => {
    setErreur('');
    api<DonneesServeurs>(`/dpo/serveurs${rafraichir ? '?rafraichir=1' : ''}`).then(setD).catch((e) => setErreur((e as Error).message));
  }, []);
  useEffect(() => { charger(); }, [charger]);
  // Collecte Studio IRS en cours : on redemande toutes les 4 s tant qu'elle tourne.
  const enCours = !!d?.enCours;
  useEffect(() => { if (!enCours) return; const t = setInterval(() => charger(), 4000); return () => clearInterval(t); }, [enCours, charger]);

  const perimetre = useMemo(() => (d?.serveurs || []).filter((s) => tous || s.fichiers), [d, tous]);
  const kpi = useMemo(() => ({
    total: perimetre.length, enLigne: perimetre.filter((s) => s.statut === 'online').length,
    disques: perimetre.filter((s) => (s.disqueMax || 0) >= 85).length, bases: perimetre.filter((s) => s.bases.length).length,
    octets: perimetre.reduce((x, s) => x + s.disques.reduce((y, k) => y + (k.utilise || 0), 0), 0),
    capacite: perimetre.reduce((x, s) => x + s.disques.reduce((y, k) => y + (k.total || 0), 0), 0),
  }), [perimetre]);
  const lignes = useMemo(() => {
    const t = q.trim().toLowerCase();
    return perimetre
      .filter((s) => !t || [s.nom, s.os, s.tenant, ...s.dfs, ...s.bases.map((b) => b.nom)].some((x) => String(x || '').toLowerCase().includes(t)))
      .filter((s) => filtre === 'tous' || (filtre === 'disques' ? (s.disqueMax || 0) >= 85 : filtre === 'bases' ? s.bases.length > 0 : s.statut !== 'online'));
  }, [perimetre, q, filtre]);
  // Clic sur une tuile : filtre la liste ; second clic : retire le filtre.
  const basculer = (f: FiltreServeurs) => setFiltre((x) => (x === f ? 'tous' : f));

  if (erreur) return <Erreur texte={erreur} />;
  if (!d) return <div style={{ color: '#64748b', display: 'flex', gap: 8, alignItems: 'center' }}><Loader2 size={16} className="spin" /> Chargement…</div>;
  if (!d.source) return <Erreur texte={d.raison || 'Studio IRS indisponible'} />;
  if (!d.serveurs) {
    const a = d.avancee;
    return (
      <div style={{ ...styles.carte, color: '#0f5f80', display: 'flex', gap: 8, alignItems: 'center' }}>
        <Loader2 size={16} className="spin" />
        Collecte des remontées des serveurs dans Studio IRS (une vingtaine de secondes)…
        {a?.total ? ` ${fmtNb(a.faits)} / ${fmtNb(a.total)} serveurs lus` : a?.etape ? ` ${a.etape}…` : ''}
        {a?.debut ? <span style={{ color: '#94a3b8' }}> · {Math.round((Date.now() - a.debut) / 1000)} s</span> : null}
      </div>
    );
  }
  const quoi = tous ? 'Serveurs' : 'Serveurs de fichiers';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ fontSize: '0.8rem', color: '#64748b', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ flex: 1, minWidth: 260 }}>
          Remontées de Studio IRS : disques et bases de données des serveurs, dossiers du DFS {DFS_IVRY}.
          La recherche de données sensibles dans les fichiers (DLP) n'est donnée par l'API de Studio IRS qu'en totaux, pour tout le parc.
          {d.maj && <> Données du {new Date(d.maj).toLocaleString('fr-FR')}.</>}
        </span>
        <button style={puce(!tous)} onClick={() => { setTous(false); setFiltre('tous'); }}>Serveurs de fichiers</button>
        <button style={puce(tous)} onClick={() => { setTous(true); setFiltre('tous'); }}>Tous les serveurs</button>
        <button style={{ ...styles.bouton, padding: '5px 10px', fontSize: '0.78rem' }} disabled={d.enCours} onClick={() => charger(true)}>
          {d.enCours ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} {d.enCours ? 'Collecte en cours…' : 'Relire Studio IRS'}
        </button>
      </div>
      {d.avertissement && <Erreur texte={d.avertissement} />}
      <div style={grille}>
        <Tuile icone={<Server size={22} />} couleur="#0078a4" valeur={`${fmtNb(kpi.enLigne)} / ${fmtNb(kpi.total)}`} label={`${quoi} en ligne`} onClick={() => setFiltre('tous')} actif={filtre === 'tous'} titre="Voir toute la liste" />
        <Tuile icone={<ServerOff size={22} />} couleur={kpi.total - kpi.enLigne ? '#b91c1c' : '#16a34a'} valeur={fmtNb(kpi.total - kpi.enLigne)} label="Hors ligne" onClick={() => basculer('horsligne')} actif={filtre === 'horsligne'} titre="Serveurs hors ligne" />
        <Tuile icone={<HardDrive size={22} />} couleur={kpi.disques ? '#d97706' : '#16a34a'} valeur={fmtNb(kpi.disques)} label="Disques remplis à 85 % ou plus" sous={`${fmtTaille(kpi.octets)} utilisés sur ${fmtTaille(kpi.capacite)}`} onClick={() => basculer('disques')} actif={filtre === 'disques'} titre="Serveurs dont un disque est presque plein" />
        <Tuile icone={<Database size={22} />} couleur="#7c3aed" valeur={fmtNb(kpi.bases)} label="Avec base de données" onClick={() => basculer('bases')} actif={filtre === 'bases'} titre="Serveurs avec un moteur de base de données" />
        <Tuile icone={<FileSearch size={22} />} couleur="#d97706" valeur={d.dlp?.decouvertes != null ? fmtNb(d.dlp.decouvertes) : '—'} label="DLP : données sensibles découvertes" sous="tout le parc (Studio IRS)" onClick={() => setDlpOuvert((x) => !x)} actif={dlpOuvert} titre="Détail des découvertes DLP" />
        <Tuile icone={<FileWarning size={22} />} couleur="#b91c1c" valeur={d.dlp?.fichiersCritiques != null ? fmtNb(d.dlp.fichiersCritiques) : '—'} label="DLP : fichiers critiques" sous="tout le parc (Studio IRS)" onClick={() => setDlpOuvert((x) => !x)} actif={dlpOuvert} titre="Détail des découvertes DLP" />
      </div>
      {dlpOuvert && (
        <div style={{ ...styles.carte, borderLeft: '4px solid #d97706' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <FileSearch size={18} color="#d97706" />
            <div style={{ fontWeight: 800, flex: 1 }}>Découvertes DLP de Studio IRS</div>
            <button onClick={() => setDlpOuvert(false)} title="Fermer" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8' }}><X size={16} /></button>
          </div>
          <table style={{ ...styles.table, maxWidth: 560, marginBottom: 10 }}>
            <tbody>
              <tr><td style={styles.td}>Données sensibles découvertes dans des fichiers</td><td style={{ ...styles.td, fontWeight: 700, textAlign: 'right' }}>{d.dlp?.decouvertes != null ? fmtNb(d.dlp.decouvertes) : '—'}</td></tr>
              <tr><td style={styles.td}>Fichiers critiques</td><td style={{ ...styles.td, fontWeight: 700, textAlign: 'right', color: '#b91c1c' }}>{d.dlp?.fichiersCritiques != null ? fmtNb(d.dlp.fichiersCritiques) : '—'}</td></tr>
              {d.dlp?.decouvertes && d.dlp?.fichiersCritiques != null ? <tr><td style={styles.td}>Part des découvertes jugées critiques</td><td style={{ ...styles.td, fontWeight: 700, textAlign: 'right' }}>{Math.round((d.dlp.fichiersCritiques / d.dlp.decouvertes) * 100)} %</td></tr> : null}
            </tbody>
          </table>
          <div style={{ fontSize: '0.78rem', color: '#475569', lineHeight: 1.5 }}>
            C'est tout ce que Studio IRS transmet à AppDSI : son API externe (clé en lecture de AppDSI) ne donne que ces deux totaux, pour tout le parc.
            Le détail (serveurs ou postes concernés, types de données, fichiers) ne se consulte que dans l'interface de Studio IRS.
            Pour l'afficher ici, l'éditeur doit ouvrir le DLP dans l'API externe (découvertes par hôte et par type).
          </div>
          {d.lienStudioIrs && <a href={d.lienStudioIrs} target="_blank" rel="noreferrer" style={{ ...styles.bouton, marginTop: 10, textDecoration: 'none', display: 'inline-flex' }}><ExternalLink size={14} /> Ouvrir Studio IRS</a>}
        </div>
      )}
      {!tous && !!d.dfs?.length && (
        <div style={styles.carte}>
          <div style={{ fontWeight: 800, marginBottom: 4, display: 'flex', gap: 8, alignItems: 'center' }}><FolderTree size={18} color="#0078a4" /> Dossiers du DFS {DFS_IVRY}</div>
          <div style={{ fontSize: '0.75rem', color: '#64748b', marginBottom: 8 }}>
            Serveur et partage derrière chaque dossier. Studio IRS donne l'occupation des disques, pas celle des dossiers : le volume est indiqué quand il a été identifié.
            Clic sur un serveur : le retrouver dans la liste.
          </div>
          <table style={styles.table}>
            <thead><tr>{['Dossier', 'Serveur et partage', 'Volume', 'Occupation du volume'].map((h) => <th key={h} style={styles.th}>{h}</th>)}</tr></thead>
            <tbody>
              {d.dfs.map((x) => (
                <tr key={x.dossier}>
                  <td style={{ ...styles.td, fontWeight: 700 }}>{x.dossier}</td>
                  <td style={styles.td}>
                    {x.suivi ? <a href="#" onClick={(e) => { e.preventDefault(); setFiltre('tous'); setQ(x.serveur); }} style={{ color: '#0f5f80', fontWeight: 600 }}>{x.serveur}</a> : <span>{x.serveur}</span>}
                    <span style={{ color: '#64748b' }}> · partage {x.partage}</span>
                    {!x.suivi && <div style={{ color: '#94a3b8' }}>non suivi par Studio IRS</div>}
                  </td>
                  <td style={styles.td}>{x.volume || <span style={{ color: '#cbd5e1' }}>non identifié</span>}</td>
                  <td style={{ ...styles.td, minWidth: 220 }}>
                    {x.disque ? <><Jauge d={x.disque} /><div style={{ color: '#94a3b8' }}>{fmtTaille(x.disque.utilise)} sur {fmtTaille(x.disque.total)}</div></> : <span style={{ color: '#cbd5e1' }}>—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div style={styles.carte}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <div style={{ fontWeight: 800, flex: 1 }}>{quoi} ({fmtNb(lignes.length)})</div>
          <div style={champ}><Search size={14} color="#94a3b8" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Serveur, dossier DFS, base…" style={{ border: 'none', outline: 'none', flex: 1, fontSize: '0.82rem' }} /></div>
          {filtre !== 'tous' && <button style={puce(true)} onClick={() => setFiltre('tous')}>Filtre : {filtre === 'horsligne' ? 'hors ligne' : filtre === 'disques' ? 'disque ≥ 85 %' : 'base de données'} ✕</button>}
        </div>
        <div style={{ maxHeight: 'max(420px, calc(100vh - 520px))', overflow: 'auto' }}>
          <table style={styles.table}>
            <thead><tr>{['Serveur', 'État', 'Disques', 'Bases de données'].map((h) => <th key={h} style={styles.th}>{h}</th>)}</tr></thead>
            <tbody>
              {lignes.map((s) => (
                <tr key={s.id}>
                  <td style={styles.td}>
                    <div style={{ fontWeight: 700 }}>{s.nom}{s.fichiers && tous && <span style={{ marginLeft: 6, fontSize: 10.5, color: '#0f5f80', background: '#e0f2fe', borderRadius: 999, padding: '1px 7px' }}>fichiers</span>}</div>
                    <div style={{ color: '#94a3b8' }}>{s.os}{s.tenant ? ` · ${s.tenant}` : ''}</div>
                    {!!s.dfs.length && <div style={{ color: '#0f5f80' }}>DFS : {s.dfs.join(', ')}</div>}
                  </td>
                  <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                    <span style={{ color: s.statut === 'online' ? '#16a34a' : '#b91c1c', fontWeight: 600 }}>{s.statut === 'online' ? 'en ligne' : s.statut || '?'}</span>
                    {s.vu && <div style={{ color: '#94a3b8' }}>vu le {new Date(s.vu).toLocaleDateString('fr-FR')}</div>}
                  </td>
                  <td style={{ ...styles.td, minWidth: 200 }}>{s.disques.length ? s.disques.map((x) => <Jauge key={x.montage} d={x} />) : <span style={{ color: '#cbd5e1' }}>non remontés</span>}</td>
                  <td style={styles.td}>{s.bases.length ? s.bases.map((b, i) => (
                    <div key={i}>{b.nom} <span style={{ color: '#64748b' }}>{b.version}</span>
                      {b.source && b.source !== 'Studio IRS' && <span title={b.source === 'nom du serveur' ? 'Studio IRS ne voit pas ce moteur : déduit du nom du serveur' : 'Connexion Oracle configurée dans AppDSI'} style={{ marginLeft: 6, fontSize: 10.5, color: '#7c3aed', background: '#f3e8ff', borderRadius: 999, padding: '1px 7px' }}>{b.source}</span>}
                    </div>
                  )) : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                </tr>
              ))}
              {!lignes.length && <tr><td colSpan={4} style={{ ...styles.td, color: '#94a3b8', fontStyle: 'italic' }}>Aucun serveur.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
