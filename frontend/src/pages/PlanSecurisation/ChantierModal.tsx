import { useEffect, useState } from 'react';
import axios from 'axios';
import { Trash2, X } from 'lucide-react';
import { STATUTS, PRIORITES, fmtDate } from './shared';
import type { Chantier, Objectif, Lien, Suivi, Entite, Agent, Indicateur } from './shared';

interface Props {
  chantier: Chantier | null; // null : nouveau chantier
  objectifs: Objectif[];
  entites: Entite[];
  agents: Agent[];
  token: string | null;
  onClose: () => void;
  onSaved: () => void;
}

const label: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#475569' };
const input: React.CSSProperties = { border: '1px solid #cbd5e1', borderRadius: 8, padding: '7px 9px', fontSize: 13, fontFamily: 'inherit', fontWeight: 400, color: '#1e293b', background: '#fff' };
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 };

export default function ChantierModal({ chantier, objectifs, entites, agents, token, onClose, onSaved }: Props) {
  const [form, setForm] = useState({
    titre: chantier?.titre ?? '',
    description: chantier?.description ?? '',
    statut: chantier?.statut ?? 'a_lancer',
    priorite: chantier?.priorite ?? 'moyenne',
    avancement: chantier?.avancement ?? 0,
    responsable: chantier?.responsable ?? '',
    date_debut: chantier?.date_debut ?? '',
    date_echeance: chantier?.date_echeance ?? '',
    prochaine_etape: chantier?.prochaine_etape ?? '',
    date_prochain_jalon: chantier?.date_prochain_jalon ?? '',
    blocages: chantier?.blocages ?? '',
    commentaire: '',
    lead_entite: chantier?.lead_entite ?? '',
  });
  const [liens, setLiens] = useState<Lien[]>(chantier?.objectifs ?? []);
  const [concernes, setConcernes] = useState<string[]>(chantier?.entites ?? []);
  const [roles, setRoles] = useState<Record<string, string>>(chantier?.roles ?? {});
  const [indicateurs, setIndicateurs] = useState<Indicateur[]>(chantier?.indicateurs ?? []);
  const setIndicateur = (i: number, k: keyof Indicateur, v: string) => setIndicateurs(l => l.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const [suivis, setSuivis] = useState<Suivi[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const headers = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!chantier) return;
    axios.get(`/api/securisation/chantiers/${chantier.id}/suivis`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setSuivis(r.data)).catch(() => setError('Historique indisponible.'));
  }, [chantier, token]);

  const set = (k: keyof typeof form, v: string | number) => setForm(f => ({ ...f, [k]: v }));
  const setLien = (n: number, patch: Partial<Lien>) => setLiens(l => l.map(x => (x.objectif === n ? { ...x, ...patch } : x)));

  const run = async (action: () => Promise<unknown>) => {
    setSaving(true);
    setError('');
    try {
      await action();
      onSaved();
    } catch (e) {
      setError((axios.isAxiosError(e) && e.response?.data?.message) || 'Enregistrement impossible.');
      setSaving(false);
    }
  };

  const save = () => {
    const body = { ...form, entites: concernes, roles, indicateurs, objectifs: liens };
    run(() => chantier
      ? axios.put(`/api/securisation/chantiers/${chantier.id}`, body, { headers })
      : axios.post('/api/securisation/chantiers', body, { headers }));
  };

  const remove = () => {
    if (!chantier || !window.confirm(`Supprimer définitivement « ${chantier.titre} » et son historique ?`)) return;
    run(() => axios.delete(`/api/securisation/chantiers/${chantier.id}`, { headers }));
  };

  const field = (k: 'responsable' | 'date_debut' | 'date_echeance' | 'date_prochain_jalon', title: string, type = 'text') => (
    <label style={label}>{title}<input type={type} style={input} value={form[k]} onChange={e => set(k, e.target.value)} /></label>
  );
  const area = (k: 'description' | 'prochaine_etape' | 'blocages' | 'commentaire', title: string, rows = 2) => (
    <label style={label}>{title}<textarea rows={rows} style={{ ...input, resize: 'vertical' }} value={form[k]} onChange={e => set(k, e.target.value)} /></label>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 14, width: 'min(820px, 100%)', maxHeight: '92vh', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px', borderBottom: '1px solid #e2e8f0' }}>
          <strong style={{ fontSize: 16, color: '#0f172a' }}>{chantier ? 'Suivi du chantier' : 'Nouveau chantier'}</strong>
          <button type="button" onClick={onClose} aria-label="Fermer" style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={18} /></button>
        </div>

        <div style={{ overflowY: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={label}>Intitulé<input style={input} value={form.titre} onChange={e => set('titre', e.target.value)} /></label>
          {area('description', 'Description', 3)}
          <div style={grid}>
            <label style={label}>Statut
              <select style={input} value={form.statut} onChange={e => { set('statut', e.target.value); if (e.target.value === 'termine') set('avancement', 100); }}>
                {Object.entries(STATUTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label style={label}>Priorité
              <select style={input} value={form.priorite} onChange={e => set('priorite', e.target.value)}>
                {Object.entries(PRIORITES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label style={label}>Avancement : {form.avancement} %
              <input type="range" min={0} max={100} step={1} value={form.avancement} onChange={e => set('avancement', Number(e.target.value))} />
            </label>
            {field('responsable', 'Responsable / pilote')}
            {field('date_debut', 'Début', 'date')}
            {field('date_echeance', 'Échéance', 'date')}
            {field('date_prochain_jalon', 'Date du prochain jalon', 'date')}
          </div>
          <label style={label}>Entité en lead
            <select style={input} value={form.lead_entite} onChange={e => set('lead_entite', e.target.value)}>
              <option value="">— À définir —</option>
              {entites.map(e => <option key={e.code} value={e.code}>{e.label}</option>)}
            </select>
          </label>
          <div style={label}>Entités concernées
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 4 }}>
              {entites.map(e => (
                <label key={e.code} title={agents.filter(a => a.entite === e.code).map(a => a.nom).join(', ')} style={{ fontWeight: 400, color: '#1e293b' }}>
                  <input type="checkbox" checked={concernes.includes(e.code) || form.lead_entite === e.code} disabled={form.lead_entite === e.code}
                    onChange={ev => setConcernes(c => (ev.target.checked ? [...c, e.code] : c.filter(x => x !== e.code)))} /> {e.label}
                </label>
              ))}
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginTop: 8 }}>Rôle de chaque entité concernée</div>
            {entites.filter(e => e.code === form.lead_entite || concernes.includes(e.code)).map(e => (
              <div key={e.code} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 8 }}>
                <div style={{ color: '#1e293b' }}>{e.label}{e.code === form.lead_entite && <span style={{ marginLeft: 6, color: '#4338ca' }}>· LEAD</span>}</div>
                <textarea rows={2} aria-label={`Rôle : ${e.label}`} placeholder="Ce que cette entité doit faire sur ce chantier" value={roles[e.code] ?? ''}
                  onChange={ev => setRoles(r => ({ ...r, [e.code]: ev.target.value }))} style={{ ...input, width: '100%', boxSizing: 'border-box', resize: 'vertical', margin: '4px 0' }} />
                <div style={{ fontWeight: 400, fontSize: 11, color: '#94a3b8' }}>{agents.filter(a => a.entite === e.code).map(a => a.nom).join(', ') || 'aucun agent rattaché'}</div>
              </div>
            ))}
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>Indicateurs de contrôle</div>
            {indicateurs.map((ind, i) => {
              const cell = (k: keyof Indicateur, title: string, type = 'text') => (
                <label style={label}>{title}<input type={type} style={input} value={ind[k] ?? ''} onChange={e => setIndicateur(i, k, e.target.value)} /></label>
              );
              return (
                <div key={i} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, marginBottom: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {cell('libelle', 'Indicateur')}
                  <label style={label}>Méthode d’obtention<textarea rows={2} style={{ ...input, resize: 'vertical' }} value={ind.methode ?? ''} onChange={e => setIndicateur(i, 'methode', e.target.value)} /></label>
                  <div style={grid}>
                    {cell('cible', 'Cible')}
                    {cell('frequence', 'Fréquence')}
                    {cell('valeur', 'Dernière valeur')}
                    {cell('date_mesure', 'Mesurée le', 'date')}
                  </div>
                  <button type="button" onClick={() => setIndicateurs(l => l.filter((_, j) => j !== i))} style={{ alignSelf: 'flex-end', border: 'none', background: 'none', cursor: 'pointer', color: '#991b1b', fontSize: 12 }}>Retirer l’indicateur</button>
                </div>
              );
            })}
            <button type="button" onClick={() => setIndicateurs(l => [...l, { libelle: '', cible: '', frequence: '', methode: '', valeur: '', date_mesure: '' }])} style={{ ...input, cursor: 'pointer' }}>+ Ajouter un indicateur</button>
          </div>
          {area('prochaine_etape', 'Prochaine étape')}
          {area('blocages', 'Points de blocage / risques')}
          {area('commentaire', 'Ajouter un point de suivi (conservé dans l’historique)')}

          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>Objectifs ANSSI (ReCyF) concernés</div>
            {liens.slice().sort((a, b) => a.objectif - b.objectif).map(l => (
              <div key={l.objectif} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, marginBottom: 6 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span style={{ flex: 1, fontSize: 12.5 }}><strong>{l.objectif}.</strong> {objectifs.find(o => o.numero === l.objectif)?.titre}</span>
                  <select style={{ ...input, padding: '4px 6px', fontSize: 12 }} value={l.niveau} onChange={e => setLien(l.objectif, { niveau: e.target.value as Lien['niveau'] })}>
                    <option value="principal">Principal</option>
                    <option value="contributif">Contributif</option>
                  </select>
                  <button type="button" onClick={() => setLiens(x => x.filter(y => y.objectif !== l.objectif))} aria-label="Retirer" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#991b1b' }}><X size={15} /></button>
                </div>
                <input style={{ ...input, width: '100%', boxSizing: 'border-box', marginTop: 6, fontSize: 12 }} placeholder="Dans quel cadre le chantier intervient" value={l.justification ?? ''} onChange={e => setLien(l.objectif, { justification: e.target.value })} />
              </div>
            ))}
            <select style={{ ...input, width: '100%' }} value="" onChange={e => { const n = Number(e.target.value); if (n) setLiens(l => [...l, { objectif: n, niveau: 'principal', justification: '' }]); }}>
              <option value="">+ Rattacher à un objectif…</option>
              {objectifs.filter(o => !liens.some(l => l.objectif === o.numero)).map(o => <option key={o.numero} value={o.numero}>{o.numero}. {o.titre}</option>)}
            </select>
          </div>

          {suivis.length > 0 && (
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>Historique</div>
              {suivis.map(s => (
                <div key={s.id} style={{ borderLeft: '3px solid #c7d2fe', padding: '2px 10px', marginBottom: 8, fontSize: 12.5 }}>
                  <div style={{ color: '#94a3b8', fontSize: 11 }}>
                    {fmtDate(s.created_at)} · {s.auteur}{s.statut ? ` · ${STATUTS[s.statut]?.label ?? s.statut}` : ''}{s.avancement != null ? ` · ${s.avancement} %` : ''}
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{s.texte}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '12px 18px', borderTop: '1px solid #e2e8f0' }}>
          {chantier && (
            <button type="button" disabled={saving} onClick={remove} style={{ ...input, cursor: 'pointer', color: '#991b1b', display: 'flex', alignItems: 'center', gap: 6 }}><Trash2 size={14} /> Supprimer</button>
          )}
          <span style={{ flex: 1, color: '#991b1b', fontSize: 12 }}>{error}</span>
          <button type="button" onClick={onClose} style={{ ...input, cursor: 'pointer' }}>Annuler</button>
          <button type="button" disabled={saving || !form.titre.trim()} onClick={save} style={{ ...input, cursor: 'pointer', background: '#4338ca', borderColor: '#4338ca', color: '#fff', fontWeight: 600, opacity: saving || !form.titre.trim() ? 0.6 : 1 }}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}
