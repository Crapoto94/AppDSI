import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';

type Cle = 'documentation_ok' | 'reunion_ok' | 'exploitation_ok';
interface Etat {
  points: { cle: Cle; libelle: string }[];
  saisie: (Partial<Record<Cle, number>> & { commentaire?: string }) | null;
  cr: { document_id: number; version_id: number; version: string; nom: string } | null;
  avancement: number;
  pret: boolean;
  archive: boolean;
  peut_modifier: boolean;
  aides: { documents_manquants: string[]; reunions: { id: number; titre: string; date_reunion?: string; type_gouvernance?: string }[] };
}

const bouton: React.CSSProperties = { padding: '9px 16px', borderRadius: '8px', border: '1px solid #e2e8f0', background: 'white', cursor: 'pointer', fontWeight: 600, fontSize: '13px', color: '#334155', display: 'inline-flex', alignItems: 'center', gap: '6px' };
const aide: React.CSSProperties = { margin: '4px 0 0 26px', fontSize: '12px', color: '#64748b' };

// Processus de clôture d'un projet : le chef de projet coche les points vérifiés, commente et dépose le compte rendu, puis clôture
const ClotureProjetModal: React.FC<{ projetId: number; titre: string; token: string | null; onClose: () => void; onCloture: () => void }> = ({ projetId, titre, token, onClose, onCloture }) => {
  const [etat, setEtat] = useState<Etat | null>(null);
  const [coches, setCoches] = useState<Record<Cle, boolean>>({ documentation_ok: false, reunion_ok: false, exploitation_ok: false });
  const [commentaire, setCommentaire] = useState('');
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');
  const [occupe, setOccupe] = useState(false);

  const appeler = useCallback(async (chemin: string, options: RequestInit = {}) => {
    const r = await fetch(`/api/projets/${projetId}${chemin}`, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Action impossible.');
    return d;
  }, [projetId, token]);

  // `reprendreSaisie` : false après un dépôt de fichier, pour ne pas écraser ce qui est en cours de saisie
  const charger = useCallback(async (reprendreSaisie = true) => {
    try {
      const d: Etat = await appeler('/cloture');
      setEtat(d);
      if (reprendreSaisie) {
        setCoches({ documentation_ok: !!d.saisie?.documentation_ok, reunion_ok: !!d.saisie?.reunion_ok, exploitation_ok: !!d.saisie?.exploitation_ok });
        setCommentaire(d.saisie?.commentaire || '');
      }
    } catch (e) { setErreur((e as Error).message); }
  }, [appeler]);

  useEffect(() => { charger(); }, [charger]);
  useEffect(() => {
    const touche = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', touche);
    return () => document.removeEventListener('keydown', touche);
  }, [onClose]);

  const executer = async (action: () => Promise<void>) => {
    setErreur(''); setMessage(''); setOccupe(true);
    try { await action(); } catch (e) { setErreur((e as Error).message); } finally { setOccupe(false); }
  };
  const enregistrer = () => appeler('/cloture', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...coches, commentaire }) });
  const deposer = (fichier: File) => executer(async () => {
    const corps = new FormData();
    corps.append('file', fichier);
    await appeler('/cloture/compte-rendu', { method: 'POST', body: corps });
    await charger(false);
    setMessage('Compte rendu déposé.');
  });

  const toutCoche = !!etat && etat.points.every(p => coches[p.cle]);
  const reste = !etat ? '' : !toutCoche ? 'Tous les points doivent être cochés.' : !commentaire.trim() ? 'Le commentaire est obligatoire.' : !etat.pret ? 'Le projet et ses sous-projets doivent être en phase « Clôture » (mini-projet : 100 %).' : '';
  const modifiable = !!etat?.peut_modifier;

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
      <div role="dialog" aria-modal="true" aria-label="Clôture du projet" onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: '12px', width: '100%', maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', padding: '20px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '16px' }}>
          <div style={{ flex: 1 }}>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#1e293b' }}>Clôture du projet</h2>
            <div style={{ fontSize: '13px', color: '#64748b' }}>{titre}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" style={{ ...bouton, border: 'none', padding: '4px' }}><X size={18} /></button>
        </div>

        {!etat ? (!erreur && <p style={{ color: '#94a3b8' }}>Chargement...</p>) : (
          <>
            {etat.points.map(p => (
              <div key={p.cle} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px', marginBottom: '8px' }}>
                <label style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', fontSize: '14px', fontWeight: 600, color: '#1e293b', cursor: modifiable ? 'pointer' : 'default' }}>
                  <input type="checkbox" checked={coches[p.cle]} disabled={!modifiable} onChange={e => setCoches(c => ({ ...c, [p.cle]: e.target.checked }))} style={{ marginTop: '3px' }} />
                  {p.libelle}
                </label>

                {p.cle === 'documentation_ok' && (
                  <div style={{ ...aide, color: etat.aides.documents_manquants.length ? '#b45309' : '#64748b' }}>
                    {etat.aides.documents_manquants.length ? `Documents obligatoires non déposés : ${etat.aides.documents_manquants.join(', ')}` : 'Aucun document obligatoire manquant détecté.'}
                  </div>
                )}

                {p.cle === 'reunion_ok' && (
                  <div style={aide}>
                    {etat.aides.reunions.length
                      ? <>Réunions liées au projet : {etat.aides.reunions.slice(0, 4).map(r => `${r.titre}${r.date_reunion ? ` (${new Date(r.date_reunion).toLocaleDateString('fr-FR')})` : ''}`).join(' ; ')}{etat.aides.reunions.length > 4 && ` ; et ${etat.aides.reunions.length - 4} autres`}</>
                      : 'Aucune réunion n’est liée à ce projet.'}
                    <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      {etat.cr && (
                        <a href={`/api/projets/${projetId}/documents/${etat.cr.document_id}/versions/${etat.cr.version_id}/view?mode=inline&token=${token}`} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#2563eb', fontWeight: 600 }}>
                          <FileText size={14} /> {etat.cr.nom} ({etat.cr.version})
                        </a>
                      )}
                      {modifiable && (
                        <label style={{ ...bouton, padding: '6px 12px', fontSize: '12px' }}>
                          <Upload size={14} /> {etat.cr ? 'Remplacer le compte rendu' : 'Déposer le CR de clôture'}
                          <input type="file" disabled={occupe} onChange={e => { const f = e.target.files?.[0]; if (f) deposer(f); e.target.value = ''; }} style={{ display: 'none' }} />
                        </label>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}

            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', margin: '12px 0 4px' }} htmlFor="commentaire-cloture">Commentaire du chef de projet *</label>
            <textarea id="commentaire-cloture" value={commentaire} disabled={!modifiable} onChange={e => setCommentaire(e.target.value)} rows={4} maxLength={4000}
              placeholder="Bilan, points restant à suivre, lieu de partage des processus d’exploitation..." style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontFamily: 'inherit' }} />
          </>
        )}

        {erreur && <p role="alert" style={{ color: '#b91c1c', fontSize: '13px' }}>{erreur}</p>}
        {message && <p role="status" style={{ color: '#15803d', fontSize: '13px' }}>{message}</p>}

        {etat && modifiable && (
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', alignItems: 'center', marginTop: '16px', flexWrap: 'wrap' }}>
            {reste && <span style={{ flex: 1, fontSize: '12px', color: '#64748b' }}>{reste}</span>}
            <button type="button" disabled={occupe} style={bouton} onClick={() => executer(async () => { await enregistrer(); setMessage('Saisie enregistrée.'); })}>Enregistrer</button>
            <button type="button" disabled={occupe || !!reste} style={{ ...bouton, background: '#16a34a', borderColor: '#16a34a', color: 'white', fontWeight: 700, opacity: occupe || reste ? 0.5 : 1 }}
              onClick={() => {
                if (!window.confirm('Clôturer ce projet et l’archiver ? Ses sous-projets suivront.')) return;
                executer(async () => { await enregistrer(); await appeler('/archiver', { method: 'POST' }); onCloture(); });
              }}>
              Clôturer et archiver
            </button>
          </div>
        )}
        {etat && !modifiable && <p style={{ fontSize: '12px', color: '#64748b' }}>{etat.archive ? 'Projet archivé : consultation seule.' : 'Seuls le chef de projet, un PMO ou un administrateur peuvent préparer la clôture.'}</p>}
      </div>
    </div>
  );
};

export default ClotureProjetModal;
