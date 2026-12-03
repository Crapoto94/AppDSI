import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

interface SousProjet { id: number; code: string; titre: string; avancement: number; projet_parent_id?: number | null; date_archivage?: string | null }

// Projets rattachés à un regroupement, archivés compris
const SousProjets: React.FC<{ projetId: number; token: string | null }> = ({ projetId, token }) => {
  const [liste, setListe] = useState<SousProjet[] | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const lire = (suite: string) => fetch(`/api/projets${suite}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => (Array.isArray(d) ? d as SousProjet[] : [])).catch(() => []);
    Promise.all([lire(''), lire('?archives=1')])
      .then(([ouverts, archives]) => setListe([...ouverts, ...archives].filter(p => p.projet_parent_id === projetId)));
  }, [projetId, token]);

  return (
    <div style={{ background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '20px' }}>
      <h3 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>🗂️ Projets regroupés{liste ? ` (${liste.length})` : ''}</h3>
      {liste?.map(p => (
        <button type="button" key={p.id} onClick={() => navigate(`/projets/${p.id}`)}
          style={{ display: 'flex', gap: '12px', width: '100%', textAlign: 'left', padding: '8px 0', border: 'none', borderBottom: '1px solid #f1f5f9', background: 'white', cursor: 'pointer', fontSize: '13px' }}>
          <span style={{ color: '#94a3b8' }}>{p.code}</span>
          <span style={{ flex: 1, fontWeight: 600, color: '#1e293b' }}>{p.titre}</span>
          <span style={{ color: '#64748b' }}>{p.date_archivage ? 'Archivé' : `${p.avancement} %`}</span>
        </button>
      ))}
      {liste && !liste.length && <p style={{ margin: 0, fontSize: '13px', color: '#94a3b8' }}>Aucun projet rattaché. Rattachez-en depuis leur fiche (« Projet parent »).</p>}
    </div>
  );
};

export default SousProjets;
