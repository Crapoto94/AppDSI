// Onglet « Plan de l'application » de la fiche projet : copie, en LECTURE SEULE, du plan projet envoyé par l'application
// rattachée (contrat « projet ↔ Hub » v1, socle VibeCore). Le plan vit dans l'application ; le Hub ne le modifie pas.
// Frise simple et Gantt détaillé en mois relatifs (M0, M1…) tant que la date de lancement n'est pas fixée, en dates ensuite.
// Accessibilité : chaque visuel a un résumé textuel et un tableau équivalent ; l'état est donné par le texte ET la couleur.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppWindow, ExternalLink, FileText, FolderOpen, KeyRound, Link2, Trash2 } from 'lucide-react';

type EtatEtape = 'a_faire' | 'en_cours' | 'fait' | 'bloque' | null;
interface Phase { ordre: number | null; titre: string | null; decalage_mois: number | null; duree_mois: number | null; jalon: string | null; jalon_decision: string | null }
interface Etape { phase_ordre: number | null; numero: string | null; titre: string | null; livrable: string | null; responsable: string | null; instance: string | null; etat: EtatEtape; decalage_mois: number | null; duree_mois: number | null; date_prevue: string | null; date_reelle: string | null }
interface Instance { nom: string | null; role: string | null; composition: string | null; frequence: string | null; frequence_mois: number | null }
interface Reunion { instance: string | null; mois: number | null; date_reunion: string | null; ordre_du_jour: string | null }
interface Arbitrage { numero: string | null; intitule: string | null; instance: string | null; echeance: string | null; etat: string | null; decision: string | null }
interface Risque { intitule: string | null; probabilite: string | null; impact: string | null; etat: string | null }
interface Communication { moment: string | null; action: string | null; cible: string | null; etat: string | null }
type StatutDemande = 'nouvelle' | 'en_attente' | 'a_confirmer' | 'integree' | 'refusee';
interface Demande { numero: string | null; date_demande: string | null; source: string | null; demande: string | null; reponse: string | null; statut: StatutDemande; reference: string | null }
interface Plan {
  contrat: number;
  application: { code: string; nom: string; version: string | null; url: string | null };
  genere_le: string | null; lancement: string | null;
  synthese: { avancement: number | null; phase_en_cours: string | null; prochain_jalon: string | null; arbitrages_ouverts: number | null; etapes_bloquees: number | null } | null;
  phases: Phase[]; etapes: Etape[]; instances: Instance[]; reunions: Reunion[]; arbitrages: Arbitrage[]; risques: Risque[]; communication: Communication[];
  demandes?: Demande[];   // registre des demandes du métier : absent des copies envoyées par un socle plus ancien
}
interface Cle { id: number; name: string; key_prefix: string; is_active: boolean; last_used_at: string | null; rattache_par?: string | null; rattache_le?: string | null; projet_id?: number | null; projet_code?: string | null; projet_titre?: string | null }
interface Copie { id: number; application_code: string; application_nom: string | null; version_plan: string | null; genere_le: string | null; recu_le: string }
interface Reponse { cles: Cle[]; copies: Copie[]; copie: Copie | null; plan: Plan | null }
interface DocApp { id: number; application_code: string; application_nom: string | null; chemin: string; titre: string | null; categorie: string; categorie_libelle: string; version: number; recu_le: string; document_id: number; folder_id: number | null; fichier_original: string | null; fichier_taille: number | null }

const ETATS_ETAPE: Record<string, { libelle: string; symbole: string; couleur: string }> = {
  a_faire: { libelle: 'À faire', symbole: '○', couleur: '#94a3b8' },
  en_cours: { libelle: 'En cours', symbole: '▶', couleur: '#2563eb' },
  fait: { libelle: 'Fait', symbole: '✓', couleur: '#16a34a' },
  bloque: { libelle: 'Bloqué', symbole: '⛔', couleur: '#dc2626' },
};
const etatEtape = (e: EtatEtape) => ETATS_ETAPE[e || ''] || { libelle: 'État non précisé', symbole: '?', couleur: '#cbd5e1' };
const LIBELLES_ETATS: Record<string, string> = {
  ouvert: 'Ouvert', decide: 'Décidé', abandonne: 'Abandonné', actif: 'Actif', maitrise: 'Maîtrisé', clos: 'Clos',
  a_faire: 'À faire', en_cours: 'En cours', fait: 'Fait',
};
// Statut d'une demande du métier : libellé ET symbole (jamais la seule couleur).
const STATUTS_DEMANDE: Record<StatutDemande, { libelle: string; symbole: string; couleur: string }> = {
  nouvelle: { libelle: 'Nouvelle', symbole: '●', couleur: '#2563eb' },
  en_attente: { libelle: 'En attente', symbole: '⏸', couleur: '#b45309' },
  a_confirmer: { libelle: 'À confirmer', symbole: '?', couleur: '#7c3aed' },
  integree: { libelle: 'Intégrée', symbole: '✓', couleur: '#15803d' },
  refusee: { libelle: 'Refusée', symbole: '✕', couleur: '#b91c1c' },
};
const statutDemande = (s: string | null | undefined) => STATUTS_DEMANDE[(s || 'nouvelle') as StatutDemande] || STATUTS_DEMANDE.nouvelle;
const COULEURS_PHASES = ['#6366f1', '#0891b2', '#7c3aed', '#0d9488', '#c2410c', '#be185d', '#4d7c0f', '#1d4ed8'];

const num = (v: number | null | undefined) => (typeof v === 'number' && isFinite(v) ? v : 0);
const dateFr = (s?: string | null) => (s ? new Date(s.length <= 10 ? `${s}T00:00:00` : s).toLocaleDateString('fr-FR') : '—');
const dateHeureFr = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

/** Ajoute des mois (fractionnaires possibles) à une date AAAA-MM-JJ — même règle que le Hub (fin de mois bornée). */
function ajouterMois(iso: string, mois: number): Date {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const entiers = Math.trunc(mois);
  const jour = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + entiers);
  d.setUTCDate(Math.min(jour, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  const reste = mois - entiers;
  if (reste) d.setUTCDate(d.getUTCDate() + Math.round(reste * 30));
  return d;
}
/** Mois relatifs entre le lancement et une date fixée. */
const moisDepuis = (lancement: string, iso: string) => (new Date(`${iso.slice(0, 10)}T00:00:00Z`).getTime() - new Date(`${lancement.slice(0, 10)}T00:00:00Z`).getTime()) / (30.44 * 86400000);

const carte: React.CSSProperties = { background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, marginBottom: 16 };
const th: React.CSSProperties = { textAlign: 'left', padding: '6px 8px', borderBottom: '2px solid #e2e8f0', fontSize: 12, color: '#475569', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '6px 8px', borderBottom: '1px solid #f1f5f9', fontSize: 13, color: '#1e293b', verticalAlign: 'top' };
const h3: React.CSSProperties = { margin: '0 0 12px', fontSize: 16, color: '#0f172a' };
const bouton = (actif: boolean): React.CSSProperties => ({ padding: '7px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', border: '1px solid', borderColor: actif ? '#2563eb' : '#cbd5e1', background: actif ? '#eff6ff' : 'white', color: actif ? '#1d4ed8' : '#334155' });

interface Props { projetId: number; token: string | null; peutRegler: boolean; onOuvrirDossier?: (folderId: number | null) => void }

const PlanApplication: React.FC<Props> = ({ projetId, token, peutRegler, onOuvrirDossier }) => {
  const [data, setData] = useState<Reponse | null>(null);
  const [erreur, setErreur] = useState('');
  const [copieId, setCopieId] = useState<number | null>(null);
  const [vue, setVue] = useState<'frise' | 'gantt'>('frise');
  const [clesDispo, setClesDispo] = useState<Cle[]>([]);
  const [cleChoisie, setCleChoisie] = useState('');
  const [message, setMessage] = useState('');
  const [documents, setDocuments] = useState<DocApp[]>([]);
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const charger = useCallback(async () => {
    try {
      const r = await fetch(`/api/projets/${projetId}/plan-applicatif${copieId ? `?copie=${copieId}` : ''}`, { headers });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Lecture impossible');
      setData(j); setErreur('');
    } catch (e) { setErreur((e as Error).message); }
  }, [projetId, copieId, headers]);

  const chargerCles = useCallback(async () => {
    if (!peutRegler) return;
    try {
      const r = await fetch('/api/projets/admin/cles-applications', { headers });
      if (r.ok) setClesDispo(await r.json());
    } catch { /* sans effet : la liste reste vide */ }
  }, [peutRegler, headers]);

  useEffect(() => { charger(); }, [charger]);
  useEffect(() => { chargerCles(); }, [chargerCles]);
  useEffect(() => {
    fetch(`/api/projets/${projetId}/documents-applicatifs`, { headers })
      .then(r => (r.ok ? r.json() : [])).then(d => setDocuments(Array.isArray(d) ? d : [])).catch(() => {});
  }, [projetId, headers]);

  // Ouverture du fichier sans jeton dans l'adresse : téléchargement authentifié puis affichage local.
  const ouvrirDocument = async (d: DocApp) => {
    const r = await fetch(`/api/projets/explorateur/fichiers/${d.document_id}/fichier`, { headers });
    if (!r.ok) { setMessage('Document indisponible'); return; }
    const url = URL.createObjectURL(await r.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const rattacher = async () => {
    if (!cleChoisie) return;
    const r = await fetch(`/api/projets/${projetId}/cles-applications`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key_id: Number(cleChoisie) }) });
    const j = await r.json().catch(() => ({}));
    setMessage(r.ok ? 'Clé rattachée : l’application peut maintenant envoyer son plan.' : (j.error || 'Rattachement impossible'));
    setCleChoisie('');
    charger(); chargerCles();
  };
  const detacher = async (c: Cle) => {
    if (!window.confirm(`Détacher la clé « ${c.name} » ? L’application ne pourra plus envoyer son plan ; les copies déjà reçues restent consultables.`)) return;
    const r = await fetch(`/api/projets/${projetId}/cles-applications/${c.id}`, { method: 'DELETE', headers });
    const j = await r.json().catch(() => ({}));
    setMessage(r.ok ? `Clé « ${c.name} » détachée.` : (j.error || 'Détachement impossible'));
    charger(); chargerCles();
  };

  if (erreur) return <div role="alert" style={{ ...carte, color: '#b91c1c' }}>{erreur}</div>;
  if (!data) return <div role="status" style={{ padding: 24, color: '#64748b' }}>Chargement du plan de l’application…</div>;
  const { plan, copies, copie, cles } = data;

  return (
    <div>
      <section style={carte} aria-labelledby="plan-app-liaison">
        <h2 id="plan-app-liaison" style={{ ...h3, display: 'flex', alignItems: 'center', gap: 8 }}><KeyRound size={18} aria-hidden="true" /> Application rattachée</h2>
        <p style={{ margin: '0 0 10px', fontSize: 13, color: '#475569' }}>
          Le plan projet vit dans l’application : elle en envoie une copie au Hub après chaque modification et chaque nuit. Cet onglet l’affiche en lecture seule.
        </p>
        {cles.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 8px' }}>Aucune clé d’API rattachée à ce projet.</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 8px' }}>
            {cles.map(c => (
              <li key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '6px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13 }}>
                <Link2 size={14} aria-hidden="true" />
                <strong>{c.name}</strong>
                <code style={{ fontSize: 12, color: '#64748b' }}>{c.key_prefix}…</code>
                <span style={{ color: c.is_active ? '#15803d' : '#b91c1c' }}>{c.is_active ? 'Active' : 'Désactivée'}</span>
                <span style={{ color: '#64748b' }}>Dernière utilisation : {dateHeureFr(c.last_used_at)}</span>
                {peutRegler && (
                  <button type="button" onClick={() => detacher(c)} aria-label={`Détacher la clé ${c.name}`} style={{ marginLeft: 'auto', border: '1px solid #fecaca', background: 'white', color: '#b91c1c', borderRadius: 6, padding: '4px 8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Trash2 size={13} aria-hidden="true" /> Détacher
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {peutRegler && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div>
              <label htmlFor="plan-app-cle" style={{ display: 'block', fontSize: 12, color: '#475569', marginBottom: 4 }}>Clé d’API de l’application</label>
              <select id="plan-app-cle" value={cleChoisie} onChange={e => setCleChoisie(e.target.value)} style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13, minWidth: 240, maxWidth: '100%' }}>
                <option value="">— Choisir une clé —</option>
                {clesDispo.filter(c => c.projet_id !== projetId).map(c => (
                  <option key={c.id} value={c.id} disabled={!!c.projet_id || !c.is_active}>
                    {c.name} ({c.key_prefix}…){c.projet_id ? ` — déjà rattachée à ${c.projet_code || ''} ${c.projet_titre || ''}` : ''}{!c.is_active ? ' — désactivée' : ''}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" onClick={rattacher} disabled={!cleChoisie} style={{ ...bouton(true), opacity: cleChoisie ? 1 : 0.5 }}>Rattacher la clé</button>
            <span style={{ fontSize: 12, color: '#64748b' }}>Les clés se créent dans Administration › Clés API.</span>
          </div>
        )}
        {message && <p role="status" style={{ margin: '8px 0 0', fontSize: 13, color: '#1e40af' }}>{message}</p>}
      </section>

      <section style={carte} aria-labelledby="plan-app-documents">
        <h2 id="plan-app-documents" style={{ ...h3, display: 'flex', alignItems: 'center', gap: 8 }}><FileText size={18} aria-hidden="true" /> Documentation de l’application</h2>
        {documents.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>Aucun document reçu de l’application.</p>
        ) : (<>
          <p style={{ margin: '0 0 8px', fontSize: 13, color: '#475569' }}>
            Documents envoyés par l’application et rangés dans l’onglet Documents (dossier « Documentation de l’application »). Ils sont en lecture seule dans le Hub : l’application en envoie une nouvelle version quand ils changent.
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <caption style={{ textAlign: 'left', fontSize: 12, color: '#64748b', paddingBottom: 6 }}>{documents.length} document(s) reçu(s)</caption>
              <thead><tr><th scope="col" style={th}>Titre</th><th scope="col" style={th}>Catégorie</th><th scope="col" style={th}>Version</th><th scope="col" style={th}>Reçu le</th><th scope="col" style={th}>Actions</th></tr></thead>
              <tbody>{documents.map(d => (
                <tr key={d.id}>
                  <td style={td}><strong>{d.titre || d.chemin}</strong><div style={{ fontSize: 11, color: '#64748b' }}>{d.chemin}{documents.some(x => x.application_code !== d.application_code) ? ` — ${d.application_nom || d.application_code}` : ''}</div></td>
                  <td style={td}>{d.categorie_libelle}</td>
                  <td style={td}>v{d.version}</td>
                  <td style={td}>{dateHeureFr(d.recu_le)}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button type="button" onClick={() => ouvrirDocument(d)} aria-label={`Ouvrir ${d.titre || d.chemin} (nouvelle fenêtre)`} style={{ ...bouton(false), padding: '4px 8px', fontSize: 12, marginRight: 6 }}>Ouvrir</button>
                    {onOuvrirDossier && (
                      <button type="button" onClick={() => onOuvrirDossier(d.folder_id)} aria-label={`Voir ${d.titre || d.chemin} dans les documents du projet`} style={{ ...bouton(false), padding: '4px 8px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <FolderOpen size={13} aria-hidden="true" /> Voir dans les documents
                      </button>
                    )}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>)}
      </section>

      {!plan || !copie ? (
        <div style={{ ...carte, color: '#64748b', textAlign: 'center' }}>Aucune copie du plan n’a encore été reçue de l’application.</div>
      ) : (
        <PlanLecture plan={plan} copie={copie} copies={copies} onCopie={id => setCopieId(id)} vue={vue} setVue={setVue} />
      )}
    </div>
  );
};

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface LectureProps { plan: Plan; copie: Copie; copies: Copie[]; onCopie: (id: number | null) => void; vue: 'frise' | 'gantt'; setVue: (v: 'frise' | 'gantt') => void }

const PlanLecture: React.FC<LectureProps> = ({ plan, copie, copies, onCopie, vue, setVue }) => {
  const lancement = plan.lancement;
  const libMois = useCallback((m: number) => {
    if (lancement) return ajouterMois(lancement, m).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    return `M${Number.isInteger(m) ? m : m.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}`;
  }, [lancement]);

  // Position d'une étape : une date prévue fixée l'emporte sur le calcul (fin de l'étape) quand le lancement est connu.
  const bornes = useCallback((e: Etape) => {
    const duree = num(e.duree_mois);
    if (lancement && e.date_prevue) { const fin = moisDepuis(lancement, e.date_prevue); return { debut: Math.max(0, fin - duree), fin }; }
    return { debut: num(e.decalage_mois), fin: num(e.decalage_mois) + duree };
  }, [lancement]);

  const demandes = useMemo(() => (Array.isArray(plan.demandes) ? plan.demandes : []), [plan.demandes]);
  const compteDemandes = useMemo(() => {
    const c: Partial<Record<StatutDemande, number>> = {};
    for (const d of demandes) { const k = (STATUTS_DEMANDE[d.statut] ? d.statut : 'nouvelle'); c[k] = (c[k] || 0) + 1; }
    return c;
  }, [demandes]);
  const phases = useMemo(() => [...plan.phases].sort((a, b) => num(a.ordre) - num(b.ordre)), [plan.phases]);

  // Réunions des comités : celles transmises, sinon déduites de la périodicité (frequence_mois) sur la durée du plan.
  const total = useMemo(() => {
    const fins = [
      ...phases.map(p => num(p.decalage_mois) + num(p.duree_mois)),
      ...plan.etapes.map(e => bornes(e).fin),
      ...plan.reunions.map(r => (lancement && r.date_reunion ? moisDepuis(lancement, r.date_reunion) : num(r.mois))),
    ];
    return Math.max(1, Math.ceil(Math.max(0, ...fins)));
  }, [phases, plan.etapes, plan.reunions, bornes, lancement]);

  const reunionsParInstance = useMemo(() => {
    const out: { nom: string; reunions: { mois: number; libelle: string; ordre_du_jour: string | null; deduite: boolean }[] }[] = [];
    for (const i of plan.instances) {
      const nom = i.nom || 'Instance';
      const transmises = plan.reunions.filter(r => (r.instance || '') === nom).map(r => {
        const m = lancement && r.date_reunion ? moisDepuis(lancement, r.date_reunion) : num(r.mois);
        return { mois: m, libelle: r.date_reunion ? dateFr(r.date_reunion) : libMois(m), ordre_du_jour: r.ordre_du_jour, deduite: false };
      });
      let reunions = transmises;
      if (!transmises.length && i.frequence_mois && i.frequence_mois > 0) {
        reunions = [];
        for (let m = i.frequence_mois; m <= total && reunions.length < 60; m += i.frequence_mois) reunions.push({ mois: m, libelle: libMois(m), ordre_du_jour: null, deduite: true });
      }
      out.push({ nom, reunions: reunions.sort((a, b) => a.mois - b.mois) });
    }
    // Réunions d'une instance non décrite dans la liste des instances
    const connues = new Set(plan.instances.map(i => i.nom || 'Instance'));
    const orphelines = plan.reunions.filter(r => !connues.has(r.instance || ''));
    if (orphelines.length) out.push({ nom: 'Autres réunions', reunions: orphelines.map(r => { const m = lancement && r.date_reunion ? moisDepuis(lancement, r.date_reunion) : num(r.mois); return { mois: m, libelle: r.date_reunion ? dateFr(r.date_reunion) : libMois(m), ordre_du_jour: r.ordre_du_jour, deduite: false }; }) });
    return out;
  }, [plan.instances, plan.reunions, lancement, libMois, total]);

  const pct = (m: number) => `${Math.max(0, Math.min(100, (m / total) * 100))}%`;
  const graduations = useMemo(() => {
    const pas = total <= 12 ? 1 : total <= 24 ? 2 : total <= 48 ? 3 : 6;
    const t: number[] = []; for (let m = 0; m <= total; m += pas) t.push(m); return t;
  }, [total]);
  const s = plan.synthese;
  const jalons = phases.filter(p => p.jalon);

  const axe = (
    <div style={{ position: 'relative', height: 20, borderBottom: '1px solid #e2e8f0', marginBottom: 4 }} aria-hidden="true">
      {graduations.map(m => <span key={m} style={{ position: 'absolute', left: pct(m), transform: 'translateX(-50%)', fontSize: 10, color: '#64748b', whiteSpace: 'nowrap' }}>{libMois(m)}</span>)}
    </div>
  );
  const LABEL_W = 220;

  return (
    <div>
      {/* En-tête : application, copie affichée, historique */}
      <section style={carte} aria-labelledby="plan-app-titre">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <AppWindow size={20} color="#2563eb" aria-hidden="true" />
          <h2 id="plan-app-titre" style={{ margin: 0, fontSize: 17, color: '#0f172a' }}>Plan de {plan.application.nom}{plan.application.version ? ` (version ${plan.application.version})` : ''}</h2>
          {plan.application.url && (
            <a href={plan.application.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, color: '#1d4ed8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              Ouvrir l’application <ExternalLink size={13} aria-hidden="true" /><span style={{ position: 'absolute', left: -9999 }}>(nouvelle fenêtre)</span>
            </a>
          )}
          <span style={{ marginLeft: 'auto', fontSize: 12, padding: '3px 8px', borderRadius: 6, background: '#f1f5f9', color: '#475569' }}>Lecture seule</span>
        </div>
        <p style={{ margin: '8px 0 0', fontSize: 13, color: '#475569' }}>
          Dernière copie reçue le <strong>{dateHeureFr(copies[0]?.recu_le)}</strong>
          {copie.id !== copies[0]?.id && <> · copie affichée : <strong>{dateHeureFr(copie.recu_le)}</strong></>}
          {' · '}{lancement ? <>Lancement (M0) fixé au <strong>{dateFr(lancement)}</strong></> : <>Dates non fixées : planning exprimé en mois depuis le lancement (M0)</>}
        </p>
        {copies.length > 1 && (
          <div style={{ marginTop: 8 }}>
            <label htmlFor="plan-app-copie" style={{ fontSize: 12, color: '#475569', marginRight: 6 }}>Copie affichée</label>
            <select id="plan-app-copie" value={copie.id} onChange={e => onCopie(Number(e.target.value) === copies[0].id ? null : Number(e.target.value))} style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 13, maxWidth: '100%' }}>
              {copies.map((c, i) => <option key={c.id} value={c.id}>{dateHeureFr(c.recu_le)} — {c.application_nom || c.application_code}{c.version_plan ? ` v${c.version_plan}` : ''}{i === 0 ? ' (la plus récente)' : ''}</option>)}
            </select>
          </div>
        )}
      </section>

      {/* Synthèse */}
      <section style={carte} aria-labelledby="plan-app-synthese">
        <h3 id="plan-app-synthese" style={h3}>Où en est-on ?</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          {[
            ['Avancement', s?.avancement != null ? `${s.avancement} %` : '—'],
            ['Phase en cours', s?.phase_en_cours || '—'],
            ['Prochain jalon', s?.prochain_jalon || '—'],
            ['Arbitrages ouverts', s?.arbitrages_ouverts != null ? String(s.arbitrages_ouverts) : '—'],
            ['Étapes bloquées', s?.etapes_bloquees != null ? String(s.etapes_bloquees) : '—'],
          ].map(([l, v]) => (
            <div key={l} style={{ background: '#f8fafc', borderRadius: 10, padding: '10px 12px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: 11, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.3 }}>{l}</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a', marginTop: 2 }}>{v}</div>
            </div>
          ))}
        </div>
        {s?.avancement != null && (
          <div role="progressbar" aria-valuenow={s.avancement} aria-valuemin={0} aria-valuemax={100} aria-label="Avancement du plan" style={{ height: 8, background: '#e2e8f0', borderRadius: 4, marginTop: 12, overflow: 'hidden' }}>
            <div style={{ width: `${Math.min(100, Math.max(0, s.avancement))}%`, height: '100%', background: '#2563eb' }} />
          </div>
        )}
      </section>

      {/* Frise / Gantt */}
      <section style={carte} aria-labelledby="plan-app-planning">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <h3 id="plan-app-planning" style={{ ...h3, margin: 0 }}>Planning</h3>
          <div role="group" aria-label="Choix de la vue du planning" style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button type="button" aria-pressed={vue === 'frise'} onClick={() => setVue('frise')} style={bouton(vue === 'frise')}>Frise simple</button>
            <button type="button" aria-pressed={vue === 'gantt'} onClick={() => setVue('gantt')} style={bouton(vue === 'gantt')}>Gantt détaillé</button>
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          {vue === 'frise' ? (
            <div role="img" aria-label={`Frise du plan sur ${total} mois : ${phases.length} phase(s), ${jalons.length} jalon(s), ${reunionsParInstance.reduce((n, i) => n + i.reunions.length, 0)} réunion(s) de comités. Le détail figure dans le tableau qui suit.`} style={{ minWidth: 640 }}>
              <div style={{ display: 'flex' }}>
                <div style={{ width: LABEL_W, flexShrink: 0 }} />
                <div style={{ flex: 1 }}>{axe}</div>
              </div>
              {/* Phases */}
              <div style={{ display: 'flex', alignItems: 'center', minHeight: 40 }}>
                <div style={{ width: LABEL_W, flexShrink: 0, fontSize: 12, fontWeight: 700, color: '#334155' }}>Phases</div>
                <div style={{ flex: 1, position: 'relative', height: 34 }}>
                  {phases.map((p, i) => (
                    <div key={i} title={`${p.titre} : ${libMois(num(p.decalage_mois))} → ${libMois(num(p.decalage_mois) + num(p.duree_mois))}`}
                      style={{ position: 'absolute', left: pct(num(p.decalage_mois)), width: `calc(${pct(num(p.duree_mois))} - 2px)`, top: 4, height: 26, background: COULEURS_PHASES[i % COULEURS_PHASES.length], color: 'white', borderRadius: 6, fontSize: 11, fontWeight: 600, padding: '0 6px', display: 'flex', alignItems: 'center', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                      {p.titre}
                    </div>
                  ))}
                </div>
              </div>
              {/* Jalons */}
              <div style={{ display: 'flex', alignItems: 'flex-start', minHeight: 44 }}>
                <div style={{ width: LABEL_W, flexShrink: 0, fontSize: 12, fontWeight: 700, color: '#334155', paddingTop: 4 }}>Jalons</div>
                <div style={{ flex: 1, position: 'relative', height: 44 }}>
                  {jalons.map((p, i) => {
                    const m = num(p.decalage_mois) + num(p.duree_mois);
                    return (
                      <div key={i} title={`${p.jalon} — ${libMois(m)}`} style={{ position: 'absolute', left: pct(m), transform: 'translateX(-50%)', top: 2, display: 'flex', flexDirection: 'column', alignItems: 'center', maxWidth: 120 }}>
                        <span style={{ width: 11, height: 11, background: '#ea580c', transform: 'rotate(45deg)', borderRadius: 2 }} />
                        <span style={{ fontSize: 10, color: '#7c2d12', marginTop: 4, textAlign: 'center', lineHeight: 1.15, overflow: 'hidden', maxHeight: 24 }}>{(p.jalon || '').split(':')[0]}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
              {/* Comités */}
              {reunionsParInstance.map((inst, k) => (
                <div key={k} style={{ display: 'flex', alignItems: 'center', minHeight: 26, borderTop: '1px dashed #f1f5f9' }}>
                  <div style={{ width: LABEL_W, flexShrink: 0, fontSize: 12, color: '#334155', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={inst.nom}>{inst.nom}</div>
                  <div style={{ flex: 1, position: 'relative', height: 22 }}>
                    {inst.reunions.map((r, j) => (
                      <span key={j} title={`${inst.nom} — ${r.libelle}${r.deduite ? ' (selon la périodicité)' : ''}${r.ordre_du_jour ? ` : ${r.ordre_du_jour}` : ''}`}
                        style={{ position: 'absolute', left: pct(r.mois), top: 5, width: 12, height: 12, transform: 'translateX(-50%)', borderRadius: '50%', background: r.deduite ? 'white' : '#0f766e', border: '2px solid #0f766e' }} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div role="img" aria-label={`Gantt détaillé : ${plan.etapes.length} étape(s) réparties en ${phases.length} phase(s) sur ${total} mois. Le détail figure dans le tableau qui suit.`} style={{ minWidth: 720 }}>
              <div style={{ display: 'flex' }}>
                <div style={{ width: LABEL_W, flexShrink: 0 }} />
                <div style={{ flex: 1 }}>{axe}</div>
              </div>
              {phases.map((p, i) => {
                const etapes = plan.etapes.filter(e => e.phase_ordre === p.ordre);
                const finPhase = num(p.decalage_mois) + num(p.duree_mois);
                const couleur = COULEURS_PHASES[i % COULEURS_PHASES.length];
                return (
                  <div key={i}>
                    <div style={{ display: 'flex', alignItems: 'center', minHeight: 28, background: '#f8fafc', borderTop: '1px solid #e2e8f0' }}>
                      <div style={{ width: LABEL_W, flexShrink: 0, fontSize: 12, fontWeight: 700, color: '#0f172a', padding: '0 6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={p.titre || ''}>{p.titre}</div>
                      <div style={{ flex: 1, position: 'relative', height: 24 }}>
                        <div style={{ position: 'absolute', left: pct(num(p.decalage_mois)), width: pct(num(p.duree_mois)), top: 9, height: 6, background: couleur, borderRadius: 3 }} />
                        {p.jalon && <span title={`${p.jalon} — ${libMois(finPhase)}`} style={{ position: 'absolute', left: pct(finPhase), top: 6, width: 11, height: 11, background: '#ea580c', transform: 'translateX(-50%) rotate(45deg)', borderRadius: 2 }} />}
                      </div>
                    </div>
                    {etapes.map((e, j) => {
                      const b = bornes(e); const st = etatEtape(e.etat);
                      return (
                        <div key={j} style={{ display: 'flex', alignItems: 'center', minHeight: 26, borderTop: '1px solid #f8fafc' }}>
                          <div style={{ width: LABEL_W, flexShrink: 0, fontSize: 12, color: '#334155', padding: '0 6px 0 16px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={`${e.numero || ''} ${e.titre || ''}`}>{e.numero} {e.titre}</div>
                          <div style={{ flex: 1, position: 'relative', height: 24 }}>
                            <div title={`${e.titre} — ${st.libelle} — ${libMois(b.debut)} → ${libMois(b.fin)}`}
                              style={{ position: 'absolute', left: pct(b.debut), width: `max(${pct(b.fin - b.debut)}, 6px)`, top: 4, height: 16, background: st.couleur, borderRadius: 4, opacity: e.etat === 'fait' ? 0.75 : 1 }} />
                            <span style={{ position: 'absolute', left: `calc(${pct(b.fin)} + 4px)`, top: 4, fontSize: 11, color: '#334155', whiteSpace: 'nowrap' }}>{st.symbole} {st.libelle}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Légende : chaque couleur est doublée d'un symbole et d'un libellé */}
        <ul style={{ display: 'flex', gap: 14, flexWrap: 'wrap', listStyle: 'none', padding: 0, margin: '12px 0 0', fontSize: 12, color: '#475569' }}>
          {vue === 'gantt' && Object.values(ETATS_ETAPE).map(e => <li key={e.libelle}><span aria-hidden="true" style={{ display: 'inline-block', width: 12, height: 12, background: e.couleur, borderRadius: 3, verticalAlign: 'middle', marginRight: 4 }} />{e.symbole} {e.libelle}</li>)}
          <li><span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, background: '#ea580c', transform: 'rotate(45deg)', verticalAlign: 'middle', marginRight: 6 }} />Jalon (losange)</li>
          {vue === 'frise' && <>
            <li><span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: '#0f766e', verticalAlign: 'middle', marginRight: 4 }} />Réunion prévue (rond plein)</li>
            <li><span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', border: '2px solid #0f766e', verticalAlign: 'middle', marginRight: 4 }} />Réunion déduite de la périodicité (rond vide)</li>
          </>}
        </ul>

        {/* Tableau équivalent (accessibilité) */}
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#1d4ed8' }}>Afficher le planning sous forme de tableau</summary>
          <div style={{ overflowX: 'auto', marginTop: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <caption style={{ textAlign: 'left', fontSize: 12, color: '#64748b', paddingBottom: 6 }}>Étapes du plan par phase {lancement ? '(dates calculées depuis le lancement)' : '(mois comptés depuis le lancement M0)'}</caption>
              <thead><tr><th scope="col" style={th}>Phase</th><th scope="col" style={th}>N°</th><th scope="col" style={th}>Étape</th><th scope="col" style={th}>Début</th><th scope="col" style={th}>Fin</th><th scope="col" style={th}>État</th><th scope="col" style={th}>Responsable</th><th scope="col" style={th}>Instance</th><th scope="col" style={th}>Livrable</th></tr></thead>
              <tbody>
                {phases.map((p, i) => (
                  <React.Fragment key={i}>
                    <tr><th scope="row" colSpan={3} style={{ ...td, fontWeight: 700, background: '#f8fafc', textAlign: 'left' }}>{p.titre}</th><td style={{ ...td, background: '#f8fafc' }}>{libMois(num(p.decalage_mois))}</td><td style={{ ...td, background: '#f8fafc' }}>{libMois(num(p.decalage_mois) + num(p.duree_mois))}</td><td colSpan={4} style={{ ...td, background: '#f8fafc' }}>{p.jalon ? `Jalon : ${p.jalon}` : ''}{p.jalon_decision ? ` — décision : ${p.jalon_decision}` : ''}</td></tr>
                    {plan.etapes.filter(e => e.phase_ordre === p.ordre).map((e, j) => { const b = bornes(e); return (
                      <tr key={j}><td style={td} /><td style={td}>{e.numero}</td><td style={td}>{e.titre}</td><td style={td}>{libMois(b.debut)}</td><td style={td}>{e.date_prevue ? dateFr(e.date_prevue) : libMois(b.fin)}{e.date_reelle ? ` (réalisée le ${dateFr(e.date_reelle)})` : ''}</td><td style={td}>{etatEtape(e.etat).libelle}</td><td style={td}>{e.responsable}</td><td style={td}>{e.instance}</td><td style={td}>{e.livrable}</td></tr>
                    ); })}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            {reunionsParInstance.some(i => i.reunions.length) && (
              <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12 }}>
                <caption style={{ textAlign: 'left', fontSize: 12, color: '#64748b', paddingBottom: 6 }}>Réunions des comités</caption>
                <thead><tr><th scope="col" style={th}>Instance</th><th scope="col" style={th}>Quand</th><th scope="col" style={th}>Ordre du jour</th></tr></thead>
                <tbody>{reunionsParInstance.flatMap((inst, k) => inst.reunions.map((r, j) => (
                  <tr key={`${k}-${j}`}><td style={td}>{inst.nom}</td><td style={td}>{r.libelle}{r.deduite ? ' (selon la périodicité)' : ''}</td><td style={td}>{r.ordre_du_jour || '—'}</td></tr>
                )))}</tbody>
              </table>
            )}
          </div>
        </details>
      </section>

      {/* Comités et composition */}
      <section style={carte} aria-labelledby="plan-app-comites">
        <h3 id="plan-app-comites" style={h3}>Comités et composition</h3>
        {plan.instances.length === 0 ? <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>Aucune instance décrite.</p> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            {plan.instances.map((i, k) => (
              <article key={k} style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12 }}>
                <h4 style={{ margin: 0, fontSize: 14, color: '#0f172a' }}>{i.nom}</h4>
                {i.frequence && <p style={{ margin: '4px 0 0', fontSize: 12, color: '#0f766e' }}>Fréquence : {i.frequence}</p>}
                {i.role && <p style={{ margin: '6px 0 0', fontSize: 13, color: '#334155', whiteSpace: 'pre-line' }}>{i.role}</p>}
                {i.composition && (<>
                  <p style={{ margin: '8px 0 2px', fontSize: 12, fontWeight: 700, color: '#475569' }}>Composition</p>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#1e293b' }}>
                    {i.composition.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map((l, j) => <li key={j}>{l}</li>)}
                  </ul>
                </>)}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Arbitrages */}
      {plan.arbitrages.length > 0 && (
        <section style={carte} aria-labelledby="plan-app-arbitrages">
          <h3 id="plan-app-arbitrages" style={h3}>Arbitrages</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th scope="col" style={th}>N°</th><th scope="col" style={th}>Intitulé</th><th scope="col" style={th}>Instance</th><th scope="col" style={th}>Échéance</th><th scope="col" style={th}>État</th><th scope="col" style={th}>Décision</th></tr></thead>
              <tbody>{plan.arbitrages.map((a, k) => <tr key={k}><td style={td}>{a.numero}</td><td style={td}>{a.intitule}</td><td style={td}>{a.instance}</td><td style={td}>{a.echeance}</td><td style={td}>{LIBELLES_ETATS[a.etat || ''] || '—'}</td><td style={td}>{a.decision || '—'}</td></tr>)}</tbody>
            </table>
          </div>
        </section>
      )}

      {/* Risques */}
      <section style={carte} aria-labelledby="plan-app-risques">
        <h3 id="plan-app-risques" style={h3}>Risques</h3>
        {plan.risques.length === 0 ? <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>Aucun risque transmis.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th scope="col" style={th}>Risque</th><th scope="col" style={th}>Probabilité</th><th scope="col" style={th}>Impact</th><th scope="col" style={th}>État</th></tr></thead>
              <tbody>{plan.risques.map((r, k) => <tr key={k}><td style={td}>{r.intitule}</td><td style={td}>{r.probabilite || '—'}</td><td style={td}>{r.impact || '—'}</td><td style={td}>{LIBELLES_ETATS[r.etat || ''] || '—'}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </section>

      {/* Demandes du métier */}
      <section style={carte} aria-labelledby="plan-app-demandes">
        <h3 id="plan-app-demandes" style={h3}>Demandes du métier</h3>
        {demandes.length === 0 ? <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>Aucune demande transmise.</p> : (
          <>
            <ul aria-label="Nombre de demandes par statut" style={{ listStyle: 'none', padding: 0, margin: '0 0 12px', display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
              <li style={{ padding: '2px 8px', borderRadius: 12, background: '#f1f5f9', color: '#0f172a' }}>Total : {demandes.length}</li>
              {(Object.keys(STATUTS_DEMANDE) as StatutDemande[]).filter(k => compteDemandes[k]).map(k => (
                <li key={k} style={{ padding: '2px 8px', borderRadius: 12, border: `1px solid ${STATUTS_DEMANDE[k].couleur}`, color: STATUTS_DEMANDE[k].couleur }}>
                  <span aria-hidden="true">{STATUTS_DEMANDE[k].symbole} </span>{STATUTS_DEMANDE[k].libelle} : {compteDemandes[k]}
                </li>
              ))}
            </ul>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <caption style={{ position: 'absolute', left: -9999 }}>Registre des demandes du métier et réponses apportées par le projet</caption>
                <thead><tr><th scope="col" style={th}>N°</th><th scope="col" style={th}>Date</th><th scope="col" style={th}>Demande</th><th scope="col" style={th}>Réponse</th><th scope="col" style={th}>Statut</th><th scope="col" style={th}>Référence</th></tr></thead>
                <tbody>{demandes.map((d, k) => {
                  const st = statutDemande(d.statut);
                  return (
                    <tr key={k}>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>{d.numero || '—'}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>{dateFr(d.date_demande)}</td>
                      <td style={{ ...td, whiteSpace: 'pre-wrap' }}>{d.demande || '—'}{d.source ? <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Source : {d.source}</div> : null}</td>
                      <td style={{ ...td, whiteSpace: 'pre-wrap' }}>{d.reponse || '—'}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap', color: st.couleur, fontWeight: 600 }}><span aria-hidden="true">{st.symbole} </span>{st.libelle}</td>
                      <td style={td}>{d.reference || '—'}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Communication */}
      {plan.communication.length > 0 && (
        <section style={carte} aria-labelledby="plan-app-communication">
          <h3 id="plan-app-communication" style={h3}>Plan de communication</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th scope="col" style={th}>Moment</th><th scope="col" style={th}>Action</th><th scope="col" style={th}>Cible</th><th scope="col" style={th}>État</th></tr></thead>
              <tbody>{plan.communication.map((c, k) => <tr key={k}><td style={td}>{c.moment}</td><td style={td}>{c.action}</td><td style={td}>{c.cible}</td><td style={td}>{LIBELLES_ETATS[c.etat || ''] || '—'}</td></tr>)}</tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};

export default PlanApplication;
