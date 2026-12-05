import React, { useState, useEffect } from 'react';
import { X, Search, Plus, User } from 'lucide-react';
import { useADSearch } from '../../utils/useADSearch';
import ChoixProjetParent from './ChoixProjetParent';
import ADSearchField from './ADSearchField';

interface CreerProjetModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (id: number) => void;
  token: string | null;
  projet?: any; // présent : le formulaire modifie ce projet
}

// Cas de saisine de la DG quel que soit le score (backend/modules/projets/gouvernance.js)
const MOTIFS_DG: [string, string][] = [
  ['investissement', 'Investissement > 100 000 € TTC ou charge > 25 000 €/an'],
  ['transverse', 'Arbitrage entre directions ou désaccord métier / DSI'],
  ['mandat', 'Engagement du mandat ou impact visible pour les habitants'],
  ['donnees_ia', 'Données sensibles à grande échelle ou IA touchant les usagers'],
  ['postes', 'Création de postes'],
  ['arret', 'Arrêt d’un projet déjà arbitré par la DG'],
];
const TITRE: React.CSSProperties = { fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' };
const CHAMP: React.CSSProperties = { width: '100%', boxSizing: 'border-box' as const, padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', fontFamily: 'inherit' };

const CreerProjetModal: React.FC<CreerProjetModalProps> = ({ isOpen, onClose, onCreated, token, projet }) => {
  const [form, setForm] = useState({
    titre: projet?.titre || '', description: projet?.description || '', niveau_projet: projet?.niveau_projet || 'standard',
    service_pilote: projet?.service_pilote || '', priorite: Number(projet?.priorite) || 0,
    date_debut_prevue: String(projet?.date_debut_prevue || '').slice(0, 10), date_fin_prevue: String(projet?.date_fin_prevue || '').slice(0, 10),
    risque_global: projet?.risque_global || '', meteo: projet?.meteo || 'neutre', avancement: Number(projet?.avancement) || 0,
    benefices_attendus: projet?.benefices_attendus || '', benefices_realises: projet?.benefices_realises || '', notes_internes: projet?.notes_internes || '',
    dpd_requis: !!projet?.dpd_requis, rssi_requis: !!projet?.rssi_requis,
    is_mini_projet: !!projet?.is_mini_projet, est_regroupement: !!projet?.est_regroupement, est_vibecoding: !!projet?.est_vibecoding,
    // Gouvernance (méthode projets)
    budget_investissement: projet?.budget_investissement ?? '', cout_annuel: projet?.cout_annuel ?? '',
    saisine_dg_motifs: String(projet?.saisine_dg_motifs || '').split(',').filter(Boolean) as string[],
    decision_arbitrage: projet?.decision_arbitrage || '', date_arbitrage: String(projet?.date_arbitrage || '').slice(0, 10),
    commentaire_arbitrage: projet?.commentaire_arbitrage || ''
  });
  const personne = (cle: string) => ({ username: projet?.[`${cle}_username`] || '', display: projet?.[`${cle}_display_name`] || projet?.[`${cle}_username`] || '' });
  const [commanditaire, setCommanditaire] = useState(() => personne('commanditaire'));
  const [chef, setChef] = useState(() => personne('chef_projet'));
  const [chefMetier, setChefMetier] = useState(() => personne('chef_projet_metier'));
  const [erreur, setErreur] = useState('');
  const [servicesAssocies, setServicesAssocies] = useState<string[]>(() => (projet?.services || []).map((s: any) => s.service_code));
  const [nouveauService, setNouveauService] = useState('');
  // Directions et services de la collectivité, pour les services associés
  const [unites, setUnites] = useState<{ code: string; label: string; type: string }[]>([]);
  const [equipe, setEquipe] = useState<{username: string; displayName: string}[]>(() => (projet?.roles || []).filter((r: any) => r.role === 'equipe_projet').map((r: any) => ({ username: r.username, displayName: r.display_name || r.username })));
  const ad = useADSearch(token);
  const [isCreating, setIsCreating] = useState(false);
  const [manuelUsername, setManuelUsername] = useState('');
  const [manuelDisplayName, setManuelDisplayName] = useState('');
  const [projetParentId, setProjetParentId] = useState(String(projet?.projet_parent_id || ''));
  const [projetParentInfo, setProjetParentInfo] = useState<any>(projet?.projet_parent || null);
  const [selectedApps, setSelectedApps] = useState<{id: number; name: string}[]>(() => (projet?.applications || []).map((a: any) => ({ id: a.app_id, name: a.app_name || `App #${a.app_id}` })));
  const [appSearch, setAppSearch] = useState('');
  const [appResults, setAppResults] = useState<any[]>([]);
  const [appSearching, setAppSearching] = useState(false);
  const [userServices, setUserServices] = useState<{ code: string; label: string }[]>([]);
  const [loadingServices, setLoadingServices] = useState(true);

  useEffect(() => {
    if (!isOpen || !token) return;
    setLoadingServices(true);
    fetch('/api/projets/user-services', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data)) {
          setUserServices(data);
          if (data.length === 1 && !projet) setForm(f => ({ ...f, service_pilote: data[0].code }));
          // Ancien service pilote hors DSI : il devient service associé, un service DSI est à choisir
          const ancien = projet?.service_pilote;
          if (ancien && data.length && !data.some((s: any) => s.code === ancien)) {
            setForm(f => ({ ...f, service_pilote: '' }));
            setServicesAssocies(l => (l.includes(ancien) ? l : [...l, ancien]));
          }
        }
      })
      .catch(() => {})
      .finally(() => setLoadingServices(false));
  }, [isOpen, token]);

  const ajouterEquipe = (user: { username: string; displayName: string }) => {
    if (!equipe.find(e => e.username === user.username)) {
      setEquipe([...equipe, { username: user.username, displayName: user.displayName }]);
    }
    ad.setQuery('');
    ad.clearResults();
  };

  const ajouterEquipeManuel = () => {
    if (manuelUsername && !equipe.find(e => e.username === manuelUsername)) {
      setEquipe([...equipe, { username: manuelUsername, displayName: manuelDisplayName || manuelUsername }]);
      setManuelUsername(''); setManuelDisplayName('');
    }
  };

  const retirerEquipe = (u: string) => setEquipe(equipe.filter(e => e.username !== u));

  useEffect(() => {
    if (!isOpen || !token) return;
    fetch('/api/projets/pmo/org-units', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json())
      .then(d => setUnites([
        ...(d.directions || []).map((u: any) => ({ code: u.code, label: u.label, type: 'Direction' })),
        ...(d.services || []).map((u: any) => ({ code: u.code, label: u.label, type: 'Service' })),
      ]))
      .catch(() => {});
  }, [isOpen, token]);

  const sansAccent = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const libelleUnite = (code: string) => unites.find(u => u.code === code)?.label || code;
  const unitesTrouvees = nouveauService.trim().length < 2 ? [] : unites
    .filter(u => !servicesAssocies.includes(u.code) && sansAccent(`${u.label} ${u.code}`).includes(sansAccent(nouveauService.trim())))
    .slice(0, 15);
  const ajouterService = (code: string) => {
    if (!servicesAssocies.includes(code)) setServicesAssocies([...servicesAssocies, code]);
    setNouveauService('');
  };

  const appeler = async (url: string, method: string, corps?: unknown) => {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: corps ? JSON.stringify(corps) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Enregistrement impossible.');
    return d;
  };

  // Champs communs à la création et à la modification
  const champs = () => ({
    titre: form.titre, description: form.description, niveau_projet: form.niveau_projet, service_pilote: form.service_pilote, priorite: form.priorite,
    date_debut_prevue: form.date_debut_prevue || null, date_fin_prevue: form.date_fin_prevue || null,
    risque_global: form.risque_global || null, meteo: form.meteo,
    benefices_attendus: form.benefices_attendus, benefices_realises: form.benefices_realises, notes_internes: form.notes_internes,
    commanditaire_username: commanditaire.username || null, commanditaire_display_name: commanditaire.display || null,
    chef_projet_username: chef.username || null, chef_projet_display_name: chef.display || null,
    chef_projet_metier_username: chefMetier.username || null, chef_projet_metier_display_name: chefMetier.display || null,
    dpd_requis: form.dpd_requis, rssi_requis: form.rssi_requis, services_associes: servicesAssocies,
    budget_investissement: form.budget_investissement === '' ? null : form.budget_investissement,
    cout_annuel: form.cout_annuel === '' ? null : form.cout_annuel,
    saisine_dg_motifs: form.saisine_dg_motifs,
    ...(projet ? {
      decision_arbitrage: form.decision_arbitrage || null, date_arbitrage: form.date_arbitrage || null,
      commentaire_arbitrage: form.commentaire_arbitrage || null,
    } : {})
  });

  const creer = async () => {
    const data = await appeler('/api/projets', 'POST', {
      ...champs(),
      is_mini_projet: form.is_mini_projet, est_regroupement: form.est_regroupement, est_vibecoding: form.est_vibecoding,
      equipe: equipe.map(e => e.username),
      projet_parent_id: projetParentId ? parseInt(projetParentId) : null,
      app_ids: selectedApps.map(a => a.id)
    });
    // La création n'enregistre pas tous les champs : la mise à jour complète le projet
    const complement = { ...champs(), services_associes: undefined };
    await appeler(`/api/projets/${data.id}`, 'PUT', complement);
    return data.id as number;
  };

  const modifier = async () => {
    const base = `/api/projets/${projet.id}`;
    await appeler(base, 'PUT', { ...champs(), avancement: form.is_mini_projet ? form.avancement : undefined, projet_parent_id: projetParentId ? parseInt(projetParentId) : null });
    // Le passage en regroupement retire « mini-projet » : on le traite en premier
    let mini = !!projet.is_mini_projet;
    if (form.est_regroupement !== !!projet.est_regroupement) {
      await appeler(`${base}/toggle-regroupement`, 'PATCH');
      if (form.est_regroupement) mini = false;
    }
    if (form.is_mini_projet !== mini) await appeler(`${base}/toggle-mini`, 'PATCH');
    if (form.est_vibecoding !== !!projet.est_vibecoding) await appeler(`${base}/toggle-vibecoding`, 'PATCH');

    const appsAvant: number[] = (projet.applications || []).map((a: any) => a.app_id);
    for (const a of selectedApps) if (!appsAvant.includes(a.id)) await appeler(`${base}/applications`, 'POST', { app_id: a.id });
    for (const id of appsAvant) if (!selectedApps.some(a => a.id === id)) await appeler(`${base}/applications/${id}`, 'DELETE');

    const equipeAvant: any[] = (projet?.roles || []).filter((r: any) => r.role === 'equipe_projet');
    for (const e of equipe) if (!equipeAvant.some(r => r.username === e.username)) await appeler(`${base}/roles`, 'POST', { username: e.username, role: 'equipe_projet', display_name: e.displayName });
    for (const r of equipeAvant) if (!equipe.some(e => e.username === r.username)) await appeler(`${base}/roles/${r.id}`, 'DELETE');
    return projet.id as number;
  };

  const enregistrer = async () => {
    if (!form.titre || !form.service_pilote) return;
    setIsCreating(true); setErreur('');
    try {
      const id = projet ? await modifier() : await creer();
      onCreated(id); onClose();
    } catch (e) { setErreur((e as Error).message); }
    finally { setIsCreating(false); }
  };

  const searchApps = (q: string) => {
    setAppSearch(q);
    if (q.length < 2) { setAppResults([]); return; }
    setAppSearching(true);
    fetch(`/api/projets/admin/apps/search?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { if (Array.isArray(d)) setAppResults(d); }).catch(() => {}).finally(() => setAppSearching(false));
  };

  const ajouterApp = (app: any) => {
    if (!selectedApps.find(a => a.id === app.id)) setSelectedApps([...selectedApps, { id: app.id, name: app.name }]);
    setAppSearch(''); setAppResults([]);
  };

  const retirerApp = (appId: number) => setSelectedApps(selectedApps.filter(a => a.id !== appId));

  if (!isOpen) return null;

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
      <div style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '700px', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 25px 50px rgba(0,0,0,0.2)' }}>
        <div style={{ padding: '20px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '800', color: '#1e293b' }}>{projet ? 'Modifier le projet' : 'Nouveau projet'}</h2>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '4px' }}><X size={20} /></button>
        </div>
        <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Titre *</label>
            <input value={form.titre} onChange={e => setForm({ ...form, titre: e.target.value })} placeholder="Nom du projet" style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px' }} />
          </div>
          <div>
            <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Description</label>
            <textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} rows={3} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', resize: 'vertical' }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', background: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
            <input type="checkbox" id="is_mini_projet" checked={form.is_mini_projet} onChange={e => setForm({ ...form, is_mini_projet: e.target.checked, est_regroupement: false })} style={{ cursor: 'pointer' }} />
            <label htmlFor="is_mini_projet" style={{ fontSize: '13px', fontWeight: '600', color: '#16a34a', cursor: 'pointer' }}>
              🌱 Mini-projet <span style={{ fontSize: '12px', fontWeight: '400', color: '#64748b' }}>(sans planning Gantt, ni étapes de workflow, ni comités)</span>
            </label>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', background: '#eef2ff', borderRadius: '8px', border: '1px solid #c7d2fe', fontSize: '13px', fontWeight: 600, color: '#4338ca', cursor: 'pointer' }}>
            <input type="checkbox" checked={form.est_regroupement} onChange={e => setForm({ ...form, est_regroupement: e.target.checked, is_mini_projet: false })} />
            <span>🗂️ Regroupement de projets <span style={{ fontSize: '12px', fontWeight: 400, color: '#64748b' }}>(sans phase, avancement ni clôture propres)</span></span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', background: '#fdf2f8', borderRadius: '8px', border: '1px solid #fbcfe8', fontSize: '13px', fontWeight: 600, color: '#be185d', cursor: 'pointer' }}>
            <input type="checkbox" role="switch" checked={form.est_vibecoding} onChange={e => setForm({ ...form, est_vibecoding: e.target.checked })} />
            ✨ Projet de vibecoding
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Niveau</label>
              <select value={form.niveau_projet} onChange={e => setForm({ ...form, niveau_projet: e.target.value })} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white' }}>
                <option value="mineur">Mineur</option>
                <option value="standard">Standard</option>
                <option value="structurant">Structurant</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Service pilote (DSI) *</label>
              {loadingServices ? (
                <div style={{ padding: '9px 12px', fontSize: '13px', color: '#94a3b8' }}>Chargement des services...</div>
              ) : userServices.length === 0 && !form.service_pilote ? (
                <div style={{ padding: '9px 12px', fontSize: '13px', color: '#ef4444', background: '#fef2f2', borderRadius: '8px', border: '1px solid #fecaca' }}>
                  Aucun service attribué — contactez un administrateur
                </div>
              ) : (
                <select value={form.service_pilote} onChange={e => setForm({ ...form, service_pilote: e.target.value })} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white' }}>
                  <option value="">Sélectionner...</option>
                  {userServices.map(s => (
                    <option key={s.code} value={s.code}>{s.label || s.code}</option>
                  ))}
                </select>
              )}
            </div>
          </div>
          <div>
            <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Services associés</label>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
              {servicesAssocies.map(s => (
                <span key={s} style={{ padding: '3px 10px', background: '#eff6ff', color: '#2563eb', borderRadius: '6px', fontSize: '12px', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {libelleUnite(s)} <button onClick={() => setServicesAssocies(servicesAssocies.filter(x => x !== s))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#2563eb', padding: 0, fontSize: '14px' }}>×</button>
                </span>
              ))}
            </div>
            <input value={nouveauService} onChange={e => setNouveauService(e.target.value)} placeholder="Rechercher une direction ou un service…" style={{ width: '100%', padding: '7px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }} />
            {unitesTrouvees.length > 0 && (
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', marginTop: '4px', maxHeight: '200px', overflow: 'auto' }}>
                {unitesTrouvees.map(u => (
                  <div key={`${u.type}-${u.code}`} onClick={() => ajouterService(u.code)}
                    style={{ padding: '7px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9', fontSize: '13px', display: 'flex', justifyContent: 'space-between', gap: '8px' }}
                    onMouseEnter={e => (e.currentTarget.style.background = '#f8fafc')} onMouseLeave={e => (e.currentTarget.style.background = 'white')}>
                    <span>{u.label}</span>
                    <span style={{ color: '#94a3b8', fontSize: '11px', whiteSpace: 'nowrap' }}>{u.type} · {u.code}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Équipe projet</label>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: '10px', top: '15px', color: '#94a3b8' }} />
              <input value={ad.query} onChange={e => ad.setQuery(e.target.value)} placeholder="Rechercher un agent dans l'annuaire..." style={{ width: '100%', padding: '8px 10px 8px 32px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }} />
              {ad.searching && <div style={{ fontSize: '12px', color: '#94a3b8', padding: '4px 0' }}>Recherche en cours...</div>}
              {ad.results.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', marginTop: '4px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 10, maxHeight: '200px', overflow: 'auto' }}>
                  {ad.results.map(u => (
                    <div key={u.username} onClick={() => ajouterEquipe(u)} style={{ padding: '8px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#f8fafc')} onMouseLeave={e => (e.currentTarget.style.background = 'white')}>
                      <div><div style={{ fontWeight: '600', fontSize: '13px', color: '#1e293b' }}>{u.displayName}</div><div style={{ fontSize: '11px', color: '#94a3b8' }}>{u.email} · {u.service || ''}</div></div>
                      <button style={{ padding: '4px 8px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '11px', fontWeight: '600' }}>+</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <details style={{ marginTop: '8px', cursor: 'pointer' }}>
              <summary style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>Ajout manuel</summary>
              <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                <input value={manuelUsername} onChange={e => setManuelUsername(e.target.value)} placeholder="Identifiant (login)" style={{ flex: 1, padding: '7px 12px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '13px' }} />
                <input value={manuelDisplayName} onChange={e => setManuelDisplayName(e.target.value)} placeholder="Nom d'affichage" style={{ flex: 1, padding: '7px 12px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '13px' }} />
                <button onClick={ajouterEquipeManuel} style={{ padding: '7px 14px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '13px' }}><Plus size={14} /></button>
              </div>
            </details>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
              {equipe.map(m => (
                <span key={m.username} style={{ padding: '3px 10px', background: '#f1f5f9', borderRadius: '6px', fontSize: '12px', fontWeight: '600', color: '#475569', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <User size={12} /> {m.displayName || m.username} <button onClick={() => retirerEquipe(m.username)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0, fontSize: '14px' }}>×</button>
                </span>
              ))}
            </div>
          </div>

          {/* Projet parent */}
          <div>
            <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Projet parent</label>
            {projetParentId ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', background: '#f8fafc' }}>
                <span style={{ flex: 1 }}>{projetParentInfo ? `${projetParentInfo.code} — ${projetParentInfo.titre}` : `#${projetParentId}`}</span>
                <button onClick={() => { setProjetParentId(''); setProjetParentInfo(null); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: '2px', fontSize: '14px' }}>✕</button>
              </div>
            ) : (
              <ChoixProjetParent token={token} exclure={projet?.id} onChoisir={p => { setProjetParentId(String(p.id)); setProjetParentInfo(p); }} />
            )}
          </div>

          {/* Applications */}
          <div>
            <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Applications associées</label>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
              {selectedApps.map(app => (
                <span key={app.id} style={{ padding: '3px 10px', background: '#f0fdf4', color: '#16a34a', borderRadius: '6px', fontSize: '12px', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {app.name} <button onClick={() => retirerApp(app.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#16a34a', padding: 0, fontSize: '14px' }}>×</button>
                </span>
              ))}
            </div>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: '10px', top: '11px', color: '#94a3b8' }} />
              <input value={appSearch} onChange={e => searchApps(e.target.value)} placeholder="Rechercher une application (magapp)..." style={{ width: '100%', padding: '7px 10px 7px 32px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }} />
              {appSearching && <div style={{ fontSize: '12px', color: '#94a3b8', padding: '4px 0' }}>Recherche...</div>}
              {appResults.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: '6px', marginTop: '2px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 10, maxHeight: '180px', overflow: 'auto' }}>
                  {appResults.map(a => (
                    <div key={a.id} onClick={() => ajouterApp(a)}
                      style={{ padding: '7px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9', fontSize: '13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#f8fafc')} onMouseLeave={e => (e.currentTarget.style.background = 'white')}>
                      <span style={{ fontWeight: '600' }}>{a.name}</span>
                      <button style={{ padding: '2px 8px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '11px' }}>+</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Début prévu</label>
              <input type="date" value={form.date_debut_prevue} onChange={e => setForm({ ...form, date_debut_prevue: e.target.value })} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px' }} />
            </div>
            <div>
              <label style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Fin prévue</label>
              <input type="date" value={form.date_fin_prevue} onChange={e => setForm({ ...form, date_fin_prevue: e.target.value })} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px' }} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <label><span style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Priorité</span>
              <select value={form.priorite} onChange={e => setForm({ ...form, priorite: Number(e.target.value) })} style={{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', fontFamily: 'inherit' }}>
                <option value="0">Non définie</option><option value="1">★</option><option value="2">★★</option><option value="3">★★★</option><option value="4">★★★★</option><option value="5">★★★★★</option>
              </select>
            </label>
            <label><span style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Risque global</span>
              <select value={form.risque_global} onChange={e => setForm({ ...form, risque_global: e.target.value })} style={{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', fontFamily: 'inherit' }}>
                <option value="">Non défini</option><option value="faible">Faible</option><option value="moyen">Moyen</option><option value="élevé">Élevé</option><option value="critique">Critique</option>
              </select>
            </label>
            <label><span style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Météo</span>
              <select value={form.meteo} onChange={e => setForm({ ...form, meteo: e.target.value })} style={{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', fontFamily: 'inherit' }}>
                <option value="neutre">➖ Neutre</option><option value="soleil">☀️ Soleil</option><option value="nuageux">⛅ Nuageux</option><option value="orage">⛈️ Orage</option>
              </select>
            </label>
          </div>
          {projet && form.is_mini_projet && (
            <label><span style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Avancement %</span>
              <input type="number" min={0} max={100} value={form.avancement} onChange={e => setForm({ ...form, avancement: Number(e.target.value) || 0 })} style={{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', fontFamily: 'inherit' }} />
            </label>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <ADSearchField label="Commanditaire" username={commanditaire.username} display={commanditaire.display} token={token} onSelect={(username, display) => setCommanditaire({ username, display })} onClear={() => setCommanditaire({ username: '', display: '' })} />
            <ADSearchField label="Chef de projet" username={chef.username} display={chef.display} token={token} onSelect={(username, display) => setChef({ username, display })} onClear={() => setChef({ username: '', display: '' })} />
            <ADSearchField label="Chef de projet métier" username={chefMetier.username} display={chefMetier.display} token={token} onSelect={(username, display) => setChefMetier({ username, display })} onClear={() => setChefMetier({ username: '', display: '' })} />
          </div>
          <div style={{ display: 'flex', gap: '20px', fontSize: '13px', color: '#475569' }}>
            <label style={{ display: 'flex', gap: '6px', alignItems: 'center' }}><input type="checkbox" checked={form.dpd_requis} onChange={e => setForm({ ...form, dpd_requis: e.target.checked })} /> DPD requis</label>
            <label style={{ display: 'flex', gap: '6px', alignItems: 'center' }}><input type="checkbox" checked={form.rssi_requis} onChange={e => setForm({ ...form, rssi_requis: e.target.checked })} /> RSSI requis</label>
          </div>

          {!form.est_regroupement && !form.is_mini_projet && (
            <fieldset style={{ border: '1px solid #e9d5ff', borderRadius: '10px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px', margin: 0 }}>
              <legend style={{ fontSize: '12px', fontWeight: 800, color: '#6d28d9', padding: '0 6px' }}>Coût et arbitrage</legend>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <label><span style={TITRE}>Investissement estimé (€ TTC)</span>
                  <input type="number" min={0} step={1000} value={form.budget_investissement} onChange={e => setForm({ ...form, budget_investissement: e.target.value })} placeholder="ex. 45000" style={CHAMP} />
                </label>
                <label><span style={TITRE}>Coût annuel récurrent (€/an)</span>
                  <input type="number" min={0} step={500} value={form.cout_annuel} onChange={e => setForm({ ...form, cout_annuel: e.target.value })} placeholder="licences, maintenance, hébergement" style={CHAMP} />
                </label>
              </div>
              <div>
                <span style={TITRE}>Saisine de la DG quel que soit le score</span>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 16px', fontSize: '12.5px', color: '#475569' }}>
                  {MOTIFS_DG.map(([code, libelle]) => (
                    <label key={code} style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                      <input type="checkbox" checked={form.saisine_dg_motifs.includes(code)}
                        onChange={e => setForm({ ...form, saisine_dg_motifs: e.target.checked ? [...form.saisine_dg_motifs, code] : form.saisine_dg_motifs.filter(m => m !== code) })} />
                      {libelle}
                    </label>
                  ))}
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '4px' }}>Un score de 70/100 ou plus, un investissement de plus de 100 000 € TTC ou un coût récurrent de plus de 25 000 €/an classent aussi le projet en « projet DG ».</div>
              </div>
              {projet && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px', gap: '12px' }}>
                  <label><span style={TITRE}>Décision d’arbitrage</span>
                    <select value={form.decision_arbitrage} onChange={e => setForm({ ...form, decision_arbitrage: e.target.value })} style={CHAMP}>
                      <option value="">— Pas encore arbitré —</option>
                      <option value="retenu">Retenu</option>
                      <option value="retenu_conditions">Retenu sous conditions</option>
                      <option value="differe">Différé (date de réexamen en commentaire)</option>
                      <option value="refuse">Refusé (motif en commentaire)</option>
                    </select>
                  </label>
                  <label><span style={TITRE}>Date de la décision</span>
                    <input type="date" value={form.date_arbitrage} onChange={e => setForm({ ...form, date_arbitrage: e.target.value })} style={CHAMP} />
                  </label>
                  <label style={{ gridColumn: '1 / -1' }}><span style={TITRE}>Conditions, motif ou date de réexamen</span>
                    <textarea rows={2} value={form.commentaire_arbitrage} onChange={e => setForm({ ...form, commentaire_arbitrage: e.target.value })} style={{ ...CHAMP, resize: 'vertical' }} />
                  </label>
                </div>
              )}
            </fieldset>
          )}

          <label><span style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Bénéfices attendus</span>
            <textarea rows={2} value={form.benefices_attendus} onChange={e => setForm({ ...form, benefices_attendus: e.target.value })} style={{ ...{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', fontFamily: 'inherit' }, resize: 'vertical' }} />
          </label>
          <label><span style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Bénéfices réalisés</span>
            <textarea rows={2} value={form.benefices_realises} onChange={e => setForm({ ...form, benefices_realises: e.target.value })} style={{ ...{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', fontFamily: 'inherit' }, resize: 'vertical' }} />
          </label>
          <label><span style={{ fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px', display: 'block' }}>Notes internes</span>
            <textarea rows={2} value={form.notes_internes} onChange={e => setForm({ ...form, notes_internes: e.target.value })} style={{ ...{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', fontFamily: 'inherit' }, resize: 'vertical' }} />
          </label>
          {erreur && <p role="alert" style={{ margin: 0, color: '#b91c1c', fontSize: '13px' }}>{erreur}</p>}
        </div>
        <div style={{ padding: '16px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button onClick={onClose} style={{ padding: '9px 18px', background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontWeight: '600', color: '#64748b' }}>Annuler</button>
          <button onClick={enregistrer} disabled={isCreating || !form.titre || !form.service_pilote} style={{ padding: '9px 18px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: '700', opacity: isCreating || !form.titre || !form.service_pilote ? 0.5 : 1 }}>
            {isCreating ? 'Enregistrement...' : projet ? 'Enregistrer' : 'Créer le projet'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default CreerProjetModal;
