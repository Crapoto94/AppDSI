import React, { useEffect, useState } from 'react';

const champ: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontFamily: 'inherit', marginBottom: '12px' };
const libelle: React.CSSProperties = { display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '4px' };

// Mise en pause (motif et conditions de réouverture) ou annulation (raison) d'un projet : les saisies sont obligatoires
const MotifProjetModal: React.FC<{ type: 'pause' | 'annulation'; projetId: number; titre: string; token: string | null; onClose: () => void; onFait: () => void }> = ({ type, projetId, titre, token, onClose, onFait }) => {
  const pause = type === 'pause';
  const [motif, setMotif] = useState('');
  const [conditions, setConditions] = useState('');
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  const complet = !!motif.trim() && (!pause || !!conditions.trim());

  useEffect(() => {
    const touche = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', touche);
    return () => document.removeEventListener('keydown', touche);
  }, [onClose]);

  const valider = async (e: React.FormEvent) => {
    e.preventDefault();
    setOccupe(true); setErreur('');
    try {
      const r = await fetch(`/api/projets/${projetId}/${pause ? 'transition' : 'annuler'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(pause ? { statut_cible: 'en_pause', motif, conditions } : { motif })
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Action impossible.');
      onFait();
    } catch (x) { setErreur((x as Error).message); setOccupe(false); }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
      <form role="dialog" aria-modal="true" onSubmit={valider} style={{ background: 'white', borderRadius: '12px', width: '100%', maxWidth: '520px', maxHeight: '90vh', overflowY: 'auto', padding: '20px 24px', textAlign: 'left' }}>
        <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#1e293b' }}>{pause ? 'Mettre le projet en pause' : 'Annuler le projet'}</h2>
        <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '14px' }}>{titre}</div>
        {!pause && <p style={{ fontSize: '13px', color: '#b91c1c', marginTop: 0 }}>Le projet sera archivé comme annulé, avec ses sous-projets.</p>}

        <label style={libelle} htmlFor="motif-projet">{pause ? 'Motif de la pause' : 'Raison de l’annulation'} *</label>
        <textarea id="motif-projet" autoFocus rows={3} maxLength={2000} value={motif} onChange={e => setMotif(e.target.value)} placeholder={pause ? 'Ex. : manque de ressources financières' : ''} style={champ} />
        {pause && (
          <>
            <label style={libelle} htmlFor="conditions-projet">Conditions de réouverture *</label>
            <textarea id="conditions-projet" rows={3} maxLength={2000} value={conditions} onChange={e => setConditions(e.target.value)} placeholder="Ex. : au vote du prochain budget" style={champ} />
          </>
        )}
        {erreur && <p role="alert" style={{ color: '#b91c1c', fontSize: '13px' }}>{erreur}</p>}
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} style={{ padding: '9px 16px', borderRadius: '8px', border: '1px solid #e2e8f0', background: 'white', cursor: 'pointer', fontWeight: 600, fontSize: '13px', color: '#64748b' }}>Fermer</button>
          <button type="submit" disabled={!complet || occupe} style={{ padding: '9px 16px', borderRadius: '8px', border: 'none', background: pause ? '#a855f7' : '#dc2626', color: 'white', cursor: 'pointer', fontWeight: 700, fontSize: '13px', opacity: !complet || occupe ? 0.5 : 1 }}>
            {pause ? 'Mettre en pause' : 'Annuler et archiver'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default MotifProjetModal;
