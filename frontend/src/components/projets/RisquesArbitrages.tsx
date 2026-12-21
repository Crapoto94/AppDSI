import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Pencil, X } from 'lucide-react';

// Onglet « Risques et suivi » de la fiche projet : risques, arbitrages, actions de communication et demandes du métier,
// saisis dans le Hub ou synchronisés depuis le pilotage d'une application Vibe (marqués 🔄, en lecture seule : ils se
// modifient dans l'application).

type Genre = 'risques' | 'arbitrages' | 'communication' | 'demandes';
type Element = Record<string, string | number | null> & { id: number; source: string | null };
interface Etat { label: string; bg: string; fg: string }
interface Champ { cle: string; label: string; large?: boolean; long?: boolean; type?: 'date'; aide?: string; largeur?: number }
interface Section {
  genre: Genre; titre: string; icone: string; ajout: string; vide: string; obligatoire: string; etat: string;
  etats: Record<string, Etat>; ouverts: string[]; champs: Champ[];
  colonnes: { label: string; rendu: (x: Element) => React.ReactNode }[];
}

const E = (label: string, bg: string, fg: string): Etat => ({ label, bg, fg });
const txt = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
const dateFr = (v: unknown) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('fr-FR') : '—');
const Sous: React.FC<{ libelle: string; valeur: unknown; couleur?: string }> = ({ libelle, valeur, couleur }) => valeur
  ? <div style={{ fontSize: '12px', color: couleur || '#475569', marginTop: '2px', whiteSpace: 'pre-wrap' }}>{libelle} : {String(valeur)}</div> : null;
const Synchro: React.FC<{ source: string | null }> = ({ source }) => source
  ? <span title={`Synchronisé depuis ${source.replace(/^app:/, '')} : se modifie dans l'application`} style={{ fontSize: '11px', marginLeft: '6px' }}>🔄<span style={{ position: 'absolute', left: '-9999px' }}>Synchronisé depuis {source.replace(/^app:/, '')}</span></span>
  : null;

const SECTIONS: Section[] = [
  {
    genre: 'risques', titre: 'Risques', icone: '⚠️', ajout: 'Risque', vide: 'Aucun risque', obligatoire: 'intitule', etat: 'etat',
    etats: { actif: E('Actif', '#fee2e2', '#991b1b'), maitrise: E('Maîtrisé', '#fef3c7', '#92400e'), clos: E('Clos', '#e2e8f0', '#475569') },
    ouverts: ['actif', 'maitrise'],
    champs: [{ cle: 'intitule', label: 'Intitulé', large: true }, { cle: 'probabilite', label: 'Probabilité', aide: 'Faible, moyenne, forte', largeur: 150 },
      { cle: 'impact', label: 'Impact', aide: 'Faible, moyen, fort', largeur: 150 }, { cle: 'mesures', label: 'Mesures prévues', long: true }],
    colonnes: [
      { label: 'Risque', rendu: x => <>{x.intitule}<Synchro source={x.source} /><Sous libelle="Mesures" valeur={x.mesures} /></> },
      { label: 'Probabilité', rendu: x => txt(x.probabilite) },
      { label: 'Impact', rendu: x => txt(x.impact) },
    ],
  },
  {
    genre: 'arbitrages', titre: 'Arbitrages', icone: '⚖️', ajout: 'Arbitrage', vide: 'Aucun arbitrage', obligatoire: 'intitule', etat: 'etat',
    etats: { ouvert: E('Ouvert', '#dbeafe', '#1e40af'), decide: E('Décidé', '#dcfce7', '#166534'), abandonne: E('Abandonné', '#e2e8f0', '#475569') },
    ouverts: ['ouvert'],
    champs: [{ cle: 'numero', label: 'Numéro', largeur: 90 }, { cle: 'intitule', label: 'Intitulé', large: true }, { cle: 'instance', label: 'Instance', largeur: 170 },
      { cle: 'echeance', label: 'Échéance', largeur: 120 }, { cle: 'decision', label: 'Décision', long: true }],
    colonnes: [
      { label: 'N°', rendu: x => txt(x.numero) },
      { label: 'Arbitrage', rendu: x => <>{x.intitule}<Synchro source={x.source} /><Sous libelle="Décision" valeur={x.decision} couleur="#166534" /></> },
      { label: 'Instance', rendu: x => txt(x.instance) },
      { label: 'Échéance', rendu: x => txt(x.echeance) },
    ],
  },
  {
    genre: 'communication', titre: 'Communication', icone: '📣', ajout: 'Action', vide: 'Aucune action de communication', obligatoire: 'action', etat: 'etat',
    etats: { a_faire: E('À faire', '#f1f5f9', '#334155'), en_cours: E('En cours', '#dbeafe', '#1e40af'), fait: E('Faite', '#dcfce7', '#166534') },
    ouverts: ['a_faire', 'en_cours'],
    champs: [{ cle: 'moment', label: 'Moment', largeur: 170 }, { cle: 'action', label: 'Action', large: true }, { cle: 'cible', label: 'Public visé', largeur: 200 }],
    colonnes: [
      { label: 'Moment', rendu: x => txt(x.moment) },
      { label: 'Action', rendu: x => <>{x.action}<Synchro source={x.source} /></> },
      { label: 'Public visé', rendu: x => txt(x.cible) },
    ],
  },
  {
    genre: 'demandes', titre: 'Demandes du métier', icone: '📝', ajout: 'Demande', vide: 'Aucune demande', obligatoire: 'demande', etat: 'statut',
    etats: { nouvelle: E('Nouvelle', '#dbeafe', '#1e40af'), en_attente: E('En attente', '#fef3c7', '#92400e'), a_confirmer: E('À confirmer', '#ede9fe', '#5b21b6'),
      integree: E('Intégrée', '#dcfce7', '#166534'), refusee: E('Refusée', '#e2e8f0', '#475569') },
    ouverts: ['nouvelle', 'en_attente', 'a_confirmer'],
    champs: [{ cle: 'numero', label: 'Numéro', largeur: 90 }, { cle: 'date_demande', label: 'Date', type: 'date' }, { cle: 'demandeur', label: 'Demandeur', largeur: 200 },
      { cle: 'reference', label: 'Référence', largeur: 160 }, { cle: 'demande', label: 'Demande', long: true }, { cle: 'reponse', label: 'Réponse apportée', long: true }],
    colonnes: [
      { label: 'N°', rendu: x => txt(x.numero) },
      { label: 'Date', rendu: x => dateFr(x.date_demande) },
      { label: 'Demande', rendu: x => <><span style={{ whiteSpace: 'pre-wrap' }}>{x.demande}</span><Synchro source={x.source} /><Sous libelle="Réponse" valeur={x.reponse} couleur="#166534" /><Sous libelle="Référence" valeur={x.reference} /></> },
      { label: 'Demandeur', rendu: x => txt(x.demandeur) },
    ],
  },
];

const champStyle: React.CSSProperties = { padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px', background: 'white' };
const labelStyle: React.CSSProperties = { fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' };
const carte: React.CSSProperties = { background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden', marginBottom: '16px' };
const entete: React.CSSProperties = { padding: '14px 18px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' };
const th: React.CSSProperties = { textAlign: 'left', padding: '8px 12px', fontSize: '12px', color: '#475569', fontWeight: 700, borderBottom: '1px solid #e2e8f0', background: '#f8fafc' };
const td: React.CSSProperties = { padding: '8px 12px', fontSize: '13px', color: '#1e293b', borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' };
const cache: React.CSSProperties = { position: 'absolute', left: '-9999px' };

const Pastille: React.FC<{ etat: string; etats: Record<string, Etat> }> = ({ etat, etats }) => {
  const e = etats[etat] || E(etat, '#f1f5f9', '#334155');
  return <span style={{ padding: '2px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: 700, background: e.bg, color: e.fg, whiteSpace: 'nowrap' }}>{e.label}</span>;
};

const RisquesArbitrages: React.FC<{ projetId: number; token: string | null }> = ({ projetId, token }) => {
  const [donnees, setDonnees] = useState<Record<Genre, Element[]>>({ risques: [], arbitrages: [], communication: [], demandes: [] });
  const [erreur, setErreur] = useState<string | null>(null);
  const [form, setForm] = useState<{ genre: Genre; id: number | null; v: Record<string, string> } | null>(null);
  const [filtre, setFiltre] = useState<'ouverts' | 'tous'>('ouverts');
  const [version, setVersion] = useState(0);
  const [charge, setCharge] = useState(false);
  const charger = () => setVersion(v => v + 1);

  const headers = useCallback(() => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }), [token]);
  useEffect(() => {
    let actif = true;
    const h = { Authorization: `Bearer ${token}` };
    Promise.all(SECTIONS.map(s => fetch(`/api/projets/${projetId}/${s.genre}`, { headers: h }).then(x => x.json())))
      .then(listes => {
        if (!actif) return;
        const d = { risques: [], arbitrages: [], communication: [], demandes: [] } as Record<Genre, Element[]>;
        SECTIONS.forEach((s, i) => { if (Array.isArray(listes[i])) d[s.genre] = listes[i]; });
        setDonnees(d);
        setCharge(true);
      })
      .catch(() => { if (actif) setErreur('Impossible de charger les risques et le suivi du projet.'); });
    return () => { actif = false; };
  }, [projetId, token, version]);

  const enregistrer = async () => {
    if (!form) return;
    setErreur(null);
    const r = await fetch(`/api/projets/${projetId}/${form.genre}${form.id ? `/${form.id}` : ''}`, { method: form.id ? 'PUT' : 'POST', headers: headers(), body: JSON.stringify(form.v) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setErreur(d.error || 'Enregistrement impossible.'); return; }
    setForm(null); charger();
  };
  const supprimer = async (s: Section, x: Element) => {
    if (!window.confirm(`Supprimer « ${String(x[s.obligatoire]).slice(0, 80)} » ?`)) return;
    const r = await fetch(`/api/projets/${projetId}/${s.genre}/${x.id}`, { method: 'DELETE', headers: headers() });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) setErreur(d.error || 'Suppression impossible.');
    charger();
  };
  const valeurs = (s: Section, x?: Element) => {
    const v: Record<string, string> = { [s.etat]: x ? String(x[s.etat] ?? '') : Object.keys(s.etats)[0] };
    for (const c of s.champs) v[c.cle] = x && x[c.cle] !== null && x[c.cle] !== undefined ? String(x[c.cle]) : '';
    return v;
  };

  if (!charge && !erreur) return <p role="status" style={{ padding: '18px', color: '#64748b', fontSize: '13px' }}>Chargement des risques et du suivi…</p>;

  const tous = SECTIONS.flatMap(s => donnees[s.genre]);
  const nbSynchro = tous.filter(x => x.source).length;
  const source = tous.find(x => x.source)?.source;

  const formulaire = (s: Section) => form && form.genre === s.genre && (
    <div style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end' }}>
      {s.champs.map(c => (
        <label key={c.cle} style={{ ...labelStyle, ...(c.long ? { flexBasis: '100%' } : c.large ? { flex: 1, minWidth: '220px' } : {}) }}>
          {c.label}{c.cle === s.obligatoire ? ' (obligatoire)' : ''}
          {c.long
            ? <textarea rows={2} value={form.v[c.cle] || ''} required={c.cle === s.obligatoire} onChange={e => setForm({ ...form, v: { ...form.v, [c.cle]: e.target.value } })} style={{ ...champStyle, resize: 'vertical' }} />
            : <input type={c.type || 'text'} value={form.v[c.cle] || ''} placeholder={c.aide} required={c.cle === s.obligatoire} onChange={e => setForm({ ...form, v: { ...form.v, [c.cle]: e.target.value } })} style={{ ...champStyle, ...(c.largeur ? { width: `${c.largeur}px` } : {}) }} />}
        </label>
      ))}
      <label style={labelStyle}>État
        <select value={form.v[s.etat]} onChange={e => setForm({ ...form, v: { ...form.v, [s.etat]: e.target.value } })} style={champStyle}>
          {Object.entries(s.etats).map(([k, e]) => <option key={k} value={k}>{e.label}</option>)}
        </select>
      </label>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button onClick={enregistrer} disabled={!form.v[s.obligatoire]?.trim()} style={{ padding: '7px 16px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, fontSize: '13px', opacity: form.v[s.obligatoire]?.trim() ? 1 : 0.5 }}>Enregistrer</button>
        <button onClick={() => setForm(null)} style={{ padding: '7px 16px', background: 'white', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', color: '#334155' }}>Annuler</button>
      </div>
    </div>
  );

  return (
    <div>
      {nbSynchro > 0 && source && (
        <div role="note" style={{ background: '#eff6ff', borderRadius: '10px', border: '1px solid #bfdbfe', padding: '12px 16px', marginBottom: '16px', fontSize: '13px', color: '#1e3a8a' }}>
          <strong>🔄 {nbSynchro} élément(s) synchronisé(s) depuis {source.replace(/^app:/, '')}.</strong> Ils viennent du pilotage de l'application, s'y modifient et reviennent ici à chaque synchronisation. Vous pouvez ajouter les vôtres à côté.
        </div>
      )}
      {erreur && (
        <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '8px', padding: '10px 14px', marginBottom: '12px', fontSize: '13px', display: 'flex', justifyContent: 'space-between' }}>
          {erreur}
          <button aria-label="Fermer le message" onClick={() => setErreur(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#991b1b' }}><X size={14} /></button>
        </div>
      )}
      <div role="group" aria-label="Filtre" style={{ display: 'flex', gap: '6px', marginBottom: '12px' }}>
        {(['ouverts', 'tous'] as const).map(f => (
          <button key={f} aria-pressed={filtre === f} onClick={() => setFiltre(f)}
            style={{ padding: '5px 12px', borderRadius: '8px', border: '1px solid', borderColor: filtre === f ? '#2563eb' : '#cbd5e1', background: filtre === f ? '#eff6ff' : 'white', color: filtre === f ? '#1d4ed8' : '#334155', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
            {f === 'ouverts' ? 'En cours seulement' : 'Tout afficher'}
          </button>
        ))}
      </div>

      {SECTIONS.map(s => {
        const liste = donnees[s.genre];
        const vus = filtre === 'tous' ? liste : liste.filter(x => s.ouverts.includes(String(x[s.etat])));
        return (
          <section key={s.genre} style={carte} aria-labelledby={`titre-${s.genre}`}>
            <div style={entete}>
              <h3 id={`titre-${s.genre}`} style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#334155' }}>{s.icone} {s.titre} ({vus.length}{filtre === 'ouverts' ? ` sur ${liste.length}` : ''})</h3>
              <button onClick={() => setForm({ genre: s.genre, id: null, v: valeurs(s) })}
                style={{ padding: '6px 12px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 700, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <Plus size={14} /> {s.ajout}
              </button>
            </div>
            {formulaire(s)}
            {vus.length === 0 ? <p style={{ padding: '18px', margin: 0, color: '#64748b', fontSize: '13px', textAlign: 'center' }}>{s.vide}{filtre === 'ouverts' ? ' en cours' : ''}</p> : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <caption style={cache}>{s.titre} du projet</caption>
                  <thead><tr>
                    {s.colonnes.map(c => <th key={c.label} scope="col" style={th}>{c.label}</th>)}
                    <th scope="col" style={th}>État</th>
                    <th scope="col" style={th}><span style={cache}>Actions</span></th>
                  </tr></thead>
                  <tbody>
                    {vus.map(x => (
                      <tr key={x.id}>
                        {s.colonnes.map(c => <td key={c.label} style={td}>{c.rendu(x)}</td>)}
                        <td style={td}><Pastille etat={String(x[s.etat])} etats={s.etats} /></td>
                        <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {!x.source && (<>
                            <button aria-label={`Modifier « ${String(x[s.obligatoire]).slice(0, 60)} »`} onClick={() => setForm({ genre: s.genre, id: x.id, v: valeurs(s, x) })} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: '2px' }}><Pencil size={14} /></button>
                            <button aria-label={`Supprimer « ${String(x[s.obligatoire]).slice(0, 60)} »`} onClick={() => supprimer(s, x)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: '2px' }}><Trash2 size={14} /></button>
                          </>)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
};

export default RisquesArbitrages;
