import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Pencil, X } from 'lucide-react';

// Onglet « Risques et arbitrages » de la fiche projet : saisis dans le Hub, ou synchronisés depuis le pilotage d'une
// application Vibe (marqués 🔄, en lecture seule : ils se modifient dans l'application).

type Genre = 'risques' | 'arbitrages';
interface Risque { id: number; intitule: string; probabilite: string | null; impact: string | null; etat: string; mesures: string | null; source: string | null; }
interface Arbitrage { id: number; numero: string | null; intitule: string; instance: string | null; echeance: string | null; etat: string; decision: string | null; source: string | null; }

const ETATS_RISQUE: Record<string, { label: string; bg: string; fg: string }> = {
  actif: { label: 'Actif', bg: '#fee2e2', fg: '#991b1b' },
  maitrise: { label: 'Maîtrisé', bg: '#fef3c7', fg: '#92400e' },
  clos: { label: 'Clos', bg: '#e2e8f0', fg: '#475569' },
};
const ETATS_ARBITRAGE: Record<string, { label: string; bg: string; fg: string }> = {
  ouvert: { label: 'Ouvert', bg: '#dbeafe', fg: '#1e40af' },
  decide: { label: 'Décidé', bg: '#dcfce7', fg: '#166534' },
  abandonne: { label: 'Abandonné', bg: '#e2e8f0', fg: '#475569' },
};
const VIDE_RISQUE = { intitule: '', probabilite: '', impact: '', etat: 'actif', mesures: '' };
const VIDE_ARBITRAGE = { numero: '', intitule: '', instance: '', echeance: '', etat: 'ouvert', decision: '' };

const champ: React.CSSProperties = { padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px', background: 'white' };
const carte: React.CSSProperties = { background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden', marginBottom: '16px' };
const entete: React.CSSProperties = { padding: '14px 18px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' };
const th: React.CSSProperties = { textAlign: 'left', padding: '8px 12px', fontSize: '12px', color: '#475569', fontWeight: 700, borderBottom: '1px solid #e2e8f0', background: '#f8fafc' };
const td: React.CSSProperties = { padding: '8px 12px', fontSize: '13px', color: '#1e293b', borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' };

const Pastille: React.FC<{ etat: string; table: Record<string, { label: string; bg: string; fg: string }> }> = ({ etat, table }) => {
  const e = table[etat] || { label: etat, bg: '#f1f5f9', fg: '#334155' };
  return <span style={{ padding: '2px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: 700, background: e.bg, color: e.fg, whiteSpace: 'nowrap' }}>{e.label}</span>;
};
const Synchro: React.FC<{ source: string | null }> = ({ source }) => source
  ? <span title={`Synchronisé depuis ${source.replace(/^app:/, '')} : se modifie dans l'application`} style={{ fontSize: '11px', marginLeft: '6px' }}>🔄<span style={{ position: 'absolute', left: '-9999px' }}>Synchronisé depuis {source.replace(/^app:/, '')}</span></span>
  : null;

const RisquesArbitrages: React.FC<{ projetId: number; token: string | null }> = ({ projetId, token }) => {
  const [risques, setRisques] = useState<Risque[]>([]);
  const [arbitrages, setArbitrages] = useState<Arbitrage[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [form, setForm] = useState<{ genre: Genre; id: number | null; v: Record<string, string> } | null>(null);
  const [filtre, setFiltre] = useState<'ouverts' | 'tous'>('ouverts');

  const headers = useCallback(() => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }), [token]);
  const [version, setVersion] = useState(0);
  const charger = () => setVersion(v => v + 1);
  useEffect(() => {
    let actif = true;
    const h = { Authorization: `Bearer ${token}` };
    Promise.all([
      fetch(`/api/projets/${projetId}/risques`, { headers: h }).then(x => x.json()),
      fetch(`/api/projets/${projetId}/arbitrages`, { headers: h }).then(x => x.json()),
    ]).then(([r, a]) => {
      if (!actif) return;
      if (Array.isArray(r)) setRisques(r);
      if (Array.isArray(a)) setArbitrages(a);
    }).catch(() => { if (actif) setErreur('Impossible de charger les risques et arbitrages.'); });
    return () => { actif = false; };
  }, [projetId, token, version]);

  const enregistrer = async () => {
    if (!form) return;
    setErreur(null);
    const url = `/api/projets/${projetId}/${form.genre}${form.id ? `/${form.id}` : ''}`;
    const r = await fetch(url, { method: form.id ? 'PUT' : 'POST', headers: headers(), body: JSON.stringify(form.v) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setErreur(d.error || 'Enregistrement impossible.'); return; }
    setForm(null); charger();
  };
  const supprimer = async (genre: Genre, id: number, intitule: string) => {
    if (!window.confirm(`Supprimer « ${intitule} » ?`)) return;
    const r = await fetch(`/api/projets/${projetId}/${genre}/${id}`, { method: 'DELETE', headers: headers() });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) setErreur(d.error || 'Suppression impossible.');
    charger();
  };

  const risquesVus = filtre === 'tous' ? risques : risques.filter(r => r.etat !== 'clos');
  const arbitragesVus = filtre === 'tous' ? arbitrages : arbitrages.filter(a => a.etat === 'ouvert');
  const nbSynchro = risques.filter(r => r.source).length + arbitrages.filter(a => a.source).length;
  const source = [...risques, ...arbitrages].find(x => x.source)?.source;

  const formulaire = () => form && (
    <div style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end' }}>
      {form.genre === 'arbitrages' && (
        <label style={{ fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>Numéro
          <input value={form.v.numero || ''} onChange={e => setForm({ ...form, v: { ...form.v, numero: e.target.value } })} style={{ ...champ, width: '90px' }} />
        </label>
      )}
      <label style={{ fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px', flex: 1, minWidth: '220px' }}>Intitulé (obligatoire)
        <input value={form.v.intitule || ''} required onChange={e => setForm({ ...form, v: { ...form.v, intitule: e.target.value } })} style={champ} />
      </label>
      {form.genre === 'risques' ? (<>
        <label style={{ fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>Probabilité
          <input value={form.v.probabilite || ''} placeholder="Faible, moyenne, forte" onChange={e => setForm({ ...form, v: { ...form.v, probabilite: e.target.value } })} style={{ ...champ, width: '150px' }} />
        </label>
        <label style={{ fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>Impact
          <input value={form.v.impact || ''} placeholder="Faible, moyen, fort" onChange={e => setForm({ ...form, v: { ...form.v, impact: e.target.value } })} style={{ ...champ, width: '150px' }} />
        </label>
      </>) : (<>
        <label style={{ fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>Instance
          <input value={form.v.instance || ''} onChange={e => setForm({ ...form, v: { ...form.v, instance: e.target.value } })} style={{ ...champ, width: '170px' }} />
        </label>
        <label style={{ fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>Échéance
          <input value={form.v.echeance || ''} onChange={e => setForm({ ...form, v: { ...form.v, echeance: e.target.value } })} style={{ ...champ, width: '120px' }} />
        </label>
      </>)}
      <label style={{ fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>État
        <select value={form.v.etat} onChange={e => setForm({ ...form, v: { ...form.v, etat: e.target.value } })} style={champ}>
          {Object.entries(form.genre === 'risques' ? ETATS_RISQUE : ETATS_ARBITRAGE).map(([k, e]) => <option key={k} value={k}>{e.label}</option>)}
        </select>
      </label>
      <label style={{ fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px', flexBasis: '100%' }}>
        {form.genre === 'risques' ? 'Mesures prévues' : 'Décision'}
        <textarea rows={2} value={(form.genre === 'risques' ? form.v.mesures : form.v.decision) || ''}
          onChange={e => setForm({ ...form, v: { ...form.v, [form.genre === 'risques' ? 'mesures' : 'decision']: e.target.value } })} style={{ ...champ, resize: 'vertical' }} />
      </label>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button onClick={enregistrer} disabled={!form.v.intitule?.trim()} style={{ padding: '7px 16px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, fontSize: '13px', opacity: form.v.intitule?.trim() ? 1 : 0.5 }}>Enregistrer</button>
        <button onClick={() => setForm(null)} style={{ padding: '7px 16px', background: 'white', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', color: '#334155' }}>Annuler</button>
      </div>
    </div>
  );

  const actions = (genre: Genre, x: Risque | Arbitrage, valeurs: Record<string, string>) => x.source ? null : (
    <span style={{ display: 'inline-flex', gap: '4px' }}>
      <button aria-label={`Modifier « ${x.intitule} »`} onClick={() => setForm({ genre, id: x.id, v: valeurs })} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: '2px' }}><Pencil size={14} /></button>
      <button aria-label={`Supprimer « ${x.intitule} »`} onClick={() => supprimer(genre, x.id, x.intitule)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: '2px' }}><Trash2 size={14} /></button>
    </span>
  );
  const bouton = (genre: Genre, libelle: string) => (
    <button onClick={() => setForm({ genre, id: null, v: { ...(genre === 'risques' ? VIDE_RISQUE : VIDE_ARBITRAGE) } })}
      style={{ padding: '6px 12px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 700, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
      <Plus size={14} /> {libelle}
    </button>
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

      <section style={carte} aria-labelledby="titre-risques">
        <div style={entete}>
          <h3 id="titre-risques" style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#334155' }}>⚠️ Risques ({risquesVus.length}{filtre === 'ouverts' ? ` sur ${risques.length}` : ''})</h3>
          {bouton('risques', 'Risque')}
        </div>
        {form?.genre === 'risques' && formulaire()}
        {risquesVus.length === 0 ? <p style={{ padding: '18px', margin: 0, color: '#64748b', fontSize: '13px', textAlign: 'center' }}>Aucun risque {filtre === 'ouverts' ? 'en cours' : ''}</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <caption style={{ position: 'absolute', left: '-9999px' }}>Risques du projet</caption>
              <thead><tr><th scope="col" style={th}>Risque</th><th scope="col" style={th}>Probabilité</th><th scope="col" style={th}>Impact</th><th scope="col" style={th}>État</th><th scope="col" style={th}><span style={{ position: 'absolute', left: '-9999px' }}>Actions</span></th></tr></thead>
              <tbody>
                {risquesVus.map(r => (
                  <tr key={r.id}>
                    <td style={td}>{r.intitule}<Synchro source={r.source} />{r.mesures && <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px', whiteSpace: 'pre-wrap' }}>Mesures : {r.mesures}</div>}</td>
                    <td style={td}>{r.probabilite || '—'}</td>
                    <td style={td}>{r.impact || '—'}</td>
                    <td style={td}><Pastille etat={r.etat} table={ETATS_RISQUE} /></td>
                    <td style={{ ...td, textAlign: 'right' }}>{actions('risques', r, { intitule: r.intitule, probabilite: r.probabilite || '', impact: r.impact || '', etat: r.etat, mesures: r.mesures || '' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={carte} aria-labelledby="titre-arbitrages">
        <div style={entete}>
          <h3 id="titre-arbitrages" style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#334155' }}>⚖️ Arbitrages ({arbitragesVus.length}{filtre === 'ouverts' ? ` sur ${arbitrages.length}` : ''})</h3>
          {bouton('arbitrages', 'Arbitrage')}
        </div>
        {form?.genre === 'arbitrages' && formulaire()}
        {arbitragesVus.length === 0 ? <p style={{ padding: '18px', margin: 0, color: '#64748b', fontSize: '13px', textAlign: 'center' }}>Aucun arbitrage {filtre === 'ouverts' ? 'ouvert' : ''}</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <caption style={{ position: 'absolute', left: '-9999px' }}>Arbitrages du projet</caption>
              <thead><tr><th scope="col" style={th}>N°</th><th scope="col" style={th}>Arbitrage</th><th scope="col" style={th}>Instance</th><th scope="col" style={th}>Échéance</th><th scope="col" style={th}>État</th><th scope="col" style={th}><span style={{ position: 'absolute', left: '-9999px' }}>Actions</span></th></tr></thead>
              <tbody>
                {arbitragesVus.map(a => (
                  <tr key={a.id}>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{a.numero || '—'}</td>
                    <td style={td}>{a.intitule}<Synchro source={a.source} />{a.decision && <div style={{ fontSize: '12px', color: '#166534', marginTop: '2px', whiteSpace: 'pre-wrap' }}>Décision : {a.decision}</div>}</td>
                    <td style={td}>{a.instance || '—'}</td>
                    <td style={td}>{a.echeance || '—'}</td>
                    <td style={td}><Pastille etat={a.etat} table={ETATS_ARBITRAGE} /></td>
                    <td style={{ ...td, textAlign: 'right' }}>{actions('arbitrages', a, { numero: a.numero || '', intitule: a.intitule, instance: a.instance || '', echeance: a.echeance || '', etat: a.etat, decision: a.decision || '' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default RisquesArbitrages;
