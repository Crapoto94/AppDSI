import { useCallback, useEffect, useMemo, useState } from 'react';
import { Monitor, ShieldAlert, Clock, HardDrive, Mail, Server, Database, Bug, Download, Bell, FileWarning, RefreshCw, Loader2, Search } from 'lucide-react';
import { api, fmtNb, fmtTaille, styles, NIVEAUX } from './commun';
import { Tuile, Barres } from './Tableau';

// Pilotage Del-Ivry pour le DPO et le RSSI (superadmins et liste « DPO / RSSI » de /admin/magapp).
// Postes : bilans chiffrés remis par la veille Del-Ivry du MagApp (aucun nom de fichier, aucune valeur trouvée).
// Serveurs : remontées de Studio IRS (disques, bases de données, mises à jour, vulnérabilités, alertes ; DLP en totaux).

interface Bilan { fin: number; vigilances?: number | null; sensibles?: number | null; niveaux?: Record<string, number>; types?: Record<string, number>; utilOctets?: number; perduTotal?: number; nbDoublons?: number }
interface LignePoste { poste: string | null; username: string | null; email: string | null; c: Bilan | null; i: Bilan | null; mail: Bilan | null }
interface DonneesPostes {
  resume: { postes: number; agents: number; analysesC: number; analysesI: number; boitesMail: number; vigilances: number; sensibles: number; niveaux: Record<string, number>; types: Record<string, number>; typesMail: Record<string, number>; octets: number; perdu: number; anciennes: number; aRisque: number };
  postes: LignePoste[];
}
interface Disque { montage: string; total: number; utilise: number; pct: number }
interface LigneServeur {
  id: string; nom: string; os: string; famille: string | null; tenant: string | null; statut: string | null; vu: string | null; disques: Disque[]; disqueMax: number | null; ram: number | null;
  logiciels: number | null; maj: number | null; bases: { nom: string; version: string; nouvelle: string | null }[]; vulns: Record<string, number> | null; kev: number; alertes: number | null;
}
interface DonneesServeurs {
  source: string | null; raison?: string; enCours?: boolean; avertissement?: string; maj?: number; avancee?: { etape: string; faits: number; total: number; debut: number };
  resume?: { serveurs: number; enLigne: number; disquesPleins: number; octets: number; capacite: number; vulnsCritiques: number; vulnsHautes: number; kev: number; maj: number; avecBases: number; alertes: number; dlp: { decouvertes: number | null; fichiersCritiques: number | null } | null; conformite: number | null };
  serveurs?: LigneServeur[];
}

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
  const [filtre, setFiltre] = useState<'tous' | 'sensibles' | 'anciens'>('tous');
  const charger = useCallback(() => { setErreur(''); api<DonneesPostes>('/dpo/postes').then(setD).catch((e) => setErreur((e as Error).message)); }, []);
  useEffect(() => { charger(); }, [charger]);

  const lignes = useMemo(() => {
    const t = q.trim().toLowerCase();
    const sens = (p: LignePoste) => (p.c?.sensibles || 0) + (p.i?.sensibles || 0) + (p.mail?.sensibles || 0);
    const derniere = (p: LignePoste) => Math.max(p.c?.fin || 0, p.i?.fin || 0, p.mail?.fin || 0);
    return (d?.postes || [])
      .filter((p) => !t || [p.poste, p.username, p.email].some((x) => String(x || '').toLowerCase().includes(t)))
      .filter((p) => filtre === 'tous' || (filtre === 'sensibles' ? sens(p) > 0 : Date.now() - derniere(p) > ANCIEN_MS))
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
        <Tuile icone={<Monitor size={22} />} couleur="#0078a4" valeur={fmtNb(r.postes)} label="Postes suivis" sous={`${fmtNb(r.agents)} agents · C: ${fmtNb(r.analysesC)} · I: ${fmtNb(r.analysesI)}`} />
        <Tuile icone={<Mail size={22} />} couleur="#0891b2" valeur={fmtNb(r.boitesMail)} label="Boîtes mail analysées" />
        <Tuile icone={<FileWarning size={22} />} couleur="#d97706" valeur={fmtNb(r.vigilances)} label="Documents à surveiller" sous={`dont ${fmtNb(r.sensibles)} sensibles`} />
        <Tuile icone={<ShieldAlert size={22} />} couleur="#b91c1c" valeur={fmtNb(r.aRisque)} label="Postes ou boîtes avec données sensibles" />
        <Tuile icone={<Clock size={22} />} couleur="#64748b" valeur={fmtNb(r.anciennes)} label="Analyses de plus de 90 jours" />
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

export function PilotageServeurs() {
  const [d, setD] = useState<DonneesServeurs | null>(null);
  const [erreur, setErreur] = useState('');
  const [q, setQ] = useState('');
  const [filtre, setFiltre] = useState<'tous' | 'disques' | 'vulns' | 'bases' | 'horsligne'>('tous');
  const charger = useCallback((rafraichir = false) => {
    setErreur('');
    api<DonneesServeurs>(`/dpo/serveurs${rafraichir ? '?rafraichir=1' : ''}`).then(setD).catch((e) => setErreur((e as Error).message));
  }, []);
  useEffect(() => { charger(); }, [charger]);
  // Collecte Studio IRS en cours : on redemande toutes les 4 s tant qu'elle tourne.
  const enCours = !!d?.enCours;
  useEffect(() => { if (!enCours) return; const t = setInterval(() => charger(), 4000); return () => clearInterval(t); }, [enCours, charger]);

  const lignes = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (d?.serveurs || [])
      .filter((s) => !t || [s.nom, s.os, s.tenant, ...s.bases.map((b) => b.nom)].some((x) => String(x || '').toLowerCase().includes(t)))
      .filter((s) => filtre === 'tous' || (filtre === 'disques' ? (s.disqueMax || 0) >= 85 : filtre === 'vulns' ? (s.vulns?.critical || 0) > 0 : filtre === 'bases' ? s.bases.length > 0 : s.statut !== 'online'));
  }, [d, q, filtre]);

  if (erreur) return <Erreur texte={erreur} />;
  if (!d) return <div style={{ color: '#64748b', display: 'flex', gap: 8, alignItems: 'center' }}><Loader2 size={16} className="spin" /> Chargement…</div>;
  if (!d.source) return <Erreur texte={d.raison || 'Studio IRS indisponible'} />;
  if (!d.resume) {
    const a = d.avancee;
    return (
      <div style={{ ...styles.carte, color: '#0f5f80', display: 'flex', gap: 8, alignItems: 'center' }}>
        <Loader2 size={16} className="spin" />
        Collecte des remontées des serveurs dans Studio IRS (une à deux minutes)…
        {a?.total ? ` ${fmtNb(a.faits)} / ${fmtNb(a.total)} serveurs lus` : a?.etape ? ` ${a.etape}…` : ''}
        {a?.debut ? <span style={{ color: '#94a3b8' }}> · {Math.round((Date.now() - a.debut) / 1000)} s</span> : null}
      </div>
    );
  }
  const r = d.resume;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ fontSize: '0.8rem', color: '#64748b', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ flex: 1, minWidth: 260 }}>
          Remontées de Studio IRS pour les serveurs (Windows Server et Linux) : disques, bases de données installées, mises à jour, vulnérabilités et alertes.
          La recherche de données sensibles dans les fichiers des serveurs (DLP) n'est donnée par l'API de Studio IRS qu'en totaux.
          {d.maj && <> Données du {new Date(d.maj).toLocaleString('fr-FR')}.</>}
        </span>
        <button style={{ ...styles.bouton, padding: '5px 10px', fontSize: '0.78rem' }} disabled={d.enCours} onClick={() => charger(true)}>
          {d.enCours ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} {d.enCours ? 'Collecte en cours…' : 'Relire Studio IRS'}
        </button>
      </div>
      {d.avertissement && <Erreur texte={d.avertissement} />}
      <div style={grille}>
        <Tuile icone={<Server size={22} />} couleur="#0078a4" valeur={`${fmtNb(r.enLigne)} / ${fmtNb(r.serveurs)}`} label="Serveurs en ligne" />
        <Tuile icone={<HardDrive size={22} />} couleur={r.disquesPleins ? '#d97706' : '#16a34a'} valeur={fmtNb(r.disquesPleins)} label="Disques remplis à 85 % ou plus" sous={`${fmtTaille(r.octets)} utilisés sur ${fmtTaille(r.capacite)}`} />
        <Tuile icone={<FileWarning size={22} />} couleur="#b91c1c" valeur={r.dlp?.fichiersCritiques != null ? fmtNb(r.dlp.fichiersCritiques) : '—'} label="DLP : fichiers critiques" sous={r.dlp?.decouvertes != null ? `${fmtNb(r.dlp.decouvertes)} découvertes (tout le parc)` : 'non fourni'} />
        <Tuile icone={<Database size={22} />} couleur="#7c3aed" valeur={fmtNb(r.avecBases)} label="Serveurs avec base de données" />
        <Tuile icone={<Bug size={22} />} couleur="#b91c1c" valeur={fmtNb(r.vulnsCritiques)} label="Vulnérabilités critiques" sous={`${fmtNb(r.vulnsHautes)} élevées · ${fmtNb(r.kev)} activement exploitées`} />
        <Tuile icone={<Download size={22} />} couleur="#d97706" valeur={fmtNb(r.maj)} label="Mises à jour en attente" sous={r.conformite != null ? `conformité moyenne ${r.conformite} %` : undefined} />
        <Tuile icone={<Bell size={22} />} couleur="#64748b" valeur={fmtNb(r.alertes)} label="Alertes en cours" />
      </div>
      <div style={styles.carte}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <div style={{ fontWeight: 800, flex: 1 }}>Serveurs ({fmtNb(lignes.length)})</div>
          <div style={champ}><Search size={14} color="#94a3b8" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Serveur, système, base…" style={{ border: 'none', outline: 'none', flex: 1, fontSize: '0.82rem' }} /></div>
          {([['tous', 'Tous'], ['disques', 'Disque ≥ 85 %'], ['vulns', 'Vulnérabilité critique'], ['bases', 'Base de données'], ['horsligne', 'Hors ligne']] as const).map(([k, l]) => (
            <button key={k} style={puce(filtre === k)} onClick={() => setFiltre(k)}>{l}</button>
          ))}
        </div>
        <div style={{ maxHeight: 'max(420px, calc(100vh - 520px))', overflow: 'auto' }}>
          <table style={styles.table}>
            <thead><tr>{['Serveur', 'État', 'Disques', 'Bases de données', 'Vulnérabilités', 'Mises à jour', 'Alertes'].map((h) => <th key={h} style={styles.th}>{h}</th>)}</tr></thead>
            <tbody>
              {lignes.map((s) => (
                <tr key={s.id}>
                  <td style={styles.td}><div style={{ fontWeight: 700 }}>{s.nom}</div><div style={{ color: '#94a3b8' }}>{s.os}{s.tenant ? ` · ${s.tenant}` : ''}</div></td>
                  <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                    <span style={{ color: s.statut === 'online' ? '#16a34a' : '#b91c1c', fontWeight: 600 }}>{s.statut === 'online' ? 'en ligne' : s.statut || '?'}</span>
                    {s.vu && <div style={{ color: '#94a3b8' }}>vu le {new Date(s.vu).toLocaleDateString('fr-FR')}</div>}
                  </td>
                  <td style={{ ...styles.td, minWidth: 200 }}>{s.disques.length ? s.disques.map((x) => <Jauge key={x.montage} d={x} />) : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                  <td style={styles.td}>{s.bases.length ? s.bases.map((b, i) => (
                    <div key={i}>{b.nom} <span style={{ color: '#64748b' }}>{b.version}</span>{b.nouvelle && <span style={{ color: '#b45309' }} title="Mise à jour disponible"> → {b.nouvelle}</span>}</div>
                  )) : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                  <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{s.vulns ? <>
                    {s.vulns.critical ? <b style={{ color: '#b91c1c' }}>{fmtNb(s.vulns.critical)} critiques</b> : <span style={{ color: '#16a34a' }}>0 critique</span>}
                    <div style={{ color: '#64748b' }}>{fmtNb(s.vulns.high || 0)} élevées{s.kev ? ` · ${s.kev} exploitées` : ''}</div>
                  </> : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                  <td style={styles.td}>{s.maj == null ? '—' : s.maj ? <span style={{ color: '#b45309', fontWeight: 600 }}>{fmtNb(s.maj)}</span> : <span style={{ color: '#16a34a' }}>à jour</span>}{s.logiciels != null && <div style={{ color: '#94a3b8' }}>{fmtNb(s.logiciels)} logiciels</div>}</td>
                  <td style={styles.td}>{s.alertes == null ? '—' : s.alertes ? <span style={{ color: '#b45309', fontWeight: 600 }}>{fmtNb(s.alertes)}</span> : '0'}</td>
                </tr>
              ))}
              {!lignes.length && <tr><td colSpan={7} style={{ ...styles.td, color: '#94a3b8', fontStyle: 'italic' }}>Aucun serveur.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
