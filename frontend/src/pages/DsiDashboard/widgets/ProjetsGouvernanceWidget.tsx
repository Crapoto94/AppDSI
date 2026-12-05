import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

// Gouvernance du portefeuille (méthode projets) : projets DG, arbitrages DG en attente,
// fiches incomplètes. Même source que la page /portefeuille-projets (est_dg et completude
// sont calculés par l'API, backend/modules/projets/gouvernance.js).

interface ProjetGouv {
  statut: string; est_regroupement?: boolean; est_dg?: boolean; decision_arbitrage?: string; meteo?: string;
  completude?: { niveau: string; manques: unknown[] };
}

export default function ProjetsGouvernanceWidget() {
  const { token } = useAuth();
  const [projets, setProjets] = useState<ProjetGouv[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    axios.get('/api/projets', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setProjets(Array.isArray(r.data) ? r.data : []))
      .catch(e => setError(e.response?.data?.error || e.response?.data?.message || 'Erreur'))
      .finally(() => setLoading(false));
  }, [token]);

  const suivis = projets.filter(p => !['idee', 'cloture', 'refuse', 'abandonne'].includes(p.statut) && !p.est_regroupement);
  const dg = suivis.filter(p => p.est_dg);
  const kpis = [
    { label: 'Projets DG', value: dg.length, sub: 'score ≥ 70 ou saisine DG', color: '#7c3aed' },
    { label: 'À arbitrer par la DG', value: dg.filter(p => ['demande_initiale', 'etude_dsi', 'arbitrage'].includes(p.statut) && !p.decision_arbitrage).length, sub: 'sans décision tracée', color: '#b45309' },
    { label: 'DG en difficulté', value: dg.filter(p => p.meteo === 'orage' || p.completude?.niveau === 'critique').length, sub: 'orage ou manque bloquant', color: '#dc2626' },
    { label: 'Fiches incomplètes', value: suivis.filter(p => (p.completude?.manques.length || 0) > 0).length, sub: `sur ${suivis.length} projets suivis`, color: '#d97706' },
  ];

  return (
    <WidgetWrapper title="Gouvernance des projets" loading={loading} error={error}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, alignContent: 'start', height: '100%' }}>
        {kpis.map(k => (
          <a key={k.label} href="/portefeuille-projets" style={{ textDecoration: 'none', background: '#f8fafc', borderRadius: 8, padding: '8px 10px', borderLeft: `3px solid ${k.color}` }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: k.color }}>{k.value}</div>
            <div style={{ fontSize: 11, color: '#374151', marginTop: 2, fontWeight: 600 }}>{k.label}</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>{k.sub}</div>
          </a>
        ))}
      </div>
    </WidgetWrapper>
  );
}
