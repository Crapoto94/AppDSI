import React, { useEffect, useState } from 'react';

export interface ProjetParent { id: number; code: string; titre: string; service_pilote?: string; est_regroupement?: boolean; projet_parent_id?: number | null }

// Choix du projet de rattachement : tous les projets visibles sont listés (regroupements en tête), la saisie les filtre
const ChoixProjetParent: React.FC<{ token: string | null; exclure?: number; autoFocus?: boolean; onChoisir: (p: ProjetParent) => void }> = ({ token, exclure, autoFocus, onChoisir }) => {
  const [projets, setProjets] = useState<ProjetParent[] | null>(null);
  const [saisie, setSaisie] = useState('');

  useEffect(() => {
    fetch('/api/projets', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => setProjets(Array.isArray(d) ? d : [])).catch(() => setProjets([]));
  }, [token]);

  // Un projet ne se rattache ni à lui-même ni à l'un de ses sous-projets
  const interdits = new Set<number>(exclure ? [exclure] : []);
  for (let ajoute = true; ajoute;) {
    ajoute = false;
    for (const p of projets || []) {
      if (p.projet_parent_id && interdits.has(p.projet_parent_id) && !interdits.has(p.id)) { interdits.add(p.id); ajoute = true; }
    }
  }
  const filtre = saisie.trim().toLowerCase();
  const liste = (projets || [])
    .filter(p => !interdits.has(p.id) && `${p.code} ${p.titre}`.toLowerCase().includes(filtre))
    .sort((a, b) => Number(!!b.est_regroupement) - Number(!!a.est_regroupement) || a.titre.localeCompare(b.titre, 'fr'));

  return (
    <div>
      <input autoFocus={autoFocus} value={saisie} onChange={e => setSaisie(e.target.value)} placeholder="Filtrer par titre ou code..." aria-label="Filtrer les projets de rattachement"
        style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box' }} />
      <div style={{ border: '1px solid #e2e8f0', borderRadius: '6px', marginTop: '4px', maxHeight: '200px', overflow: 'auto', background: 'white', textAlign: 'left' }}>
        {liste.map(p => (
          <button type="button" key={p.id} onClick={() => onChoisir(p)}
            style={{ display: 'block', width: '100%', textAlign: 'left', padding: '7px 10px', cursor: 'pointer', border: 'none', borderBottom: '1px solid #f1f5f9', background: 'white', fontSize: '13px' }}>
            <span style={{ fontWeight: 600, color: '#1e293b' }}>{p.est_regroupement ? '🗂️ ' : ''}{p.titre}</span>
            <span style={{ display: 'block', fontSize: '11px', color: '#94a3b8' }}>{p.code}{p.service_pilote ? ` · ${p.service_pilote}` : ''}{p.est_regroupement ? ' · Regroupement' : ''}</span>
          </button>
        ))}
        {!liste.length && <div style={{ padding: '8px 10px', fontSize: '12px', color: '#94a3b8' }}>{projets ? 'Aucun projet' : 'Chargement...'}</div>}
      </div>
    </div>
  );
};

export default ChoixProjetParent;
