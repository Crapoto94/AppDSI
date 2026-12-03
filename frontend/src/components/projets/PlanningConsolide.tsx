import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

interface Element { id: number; projet_id: number; projet_titre: string; titre: string; date_debut?: string; date_fin?: string; date_jalon?: string; statut?: string; atteint?: number; couleur?: string }

const jour = (d: string) => new Date(d).toLocaleDateString('fr-FR');
const LARGEUR_TITRE = 260;

// Planning d'un regroupement : activités et jalons de tous les projets qu'il rassemble, sur une même échelle de temps (consultation)
const PlanningConsolide: React.FC<{ projetId: number; token: string | null }> = ({ projetId, token }) => {
  const [donnees, setDonnees] = useState<{ taches: Element[]; jalons: Element[] } | null>(null);
  const [erreur, setErreur] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const lire = (quoi: string) => fetch(`/api/projets/${projetId}/${quoi}?include_children=1`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { if (!r.ok) throw new Error(); return r.json(); });
    Promise.all([lire('taches'), lire('jalons')])
      .then(([taches, jalons]) => setDonnees({ taches, jalons }))
      .catch(() => setErreur(true));
  }, [projetId, token]);

  if (erreur) return <p role="alert" style={{ color: '#b91c1c' }}>Planning indisponible.</p>;
  if (!donnees) return <p style={{ color: '#94a3b8' }}>Chargement...</p>;

  const tous = [...donnees.taches, ...donnees.jalons];
  if (!tous.length) return <p style={{ color: '#94a3b8' }}>Aucune activité ni jalon dans les projets regroupés.</p>;

  const dates = tous.flatMap(e => [e.date_debut, e.date_fin, e.date_jalon]).filter((d): d is string => !!d).map(d => new Date(d).getTime()).filter(n => !isNaN(n));
  const debut = dates.length ? Math.min(...dates) : Date.now();
  const etendue = Math.max((dates.length ? Math.max(...dates) : debut) - debut, 86400000);
  const position = (d: string) => ((new Date(d).getTime() - debut) / etendue) * 100;
  const aujourdhui = ((Date.now() - debut) / etendue) * 100;

  const projets = [...new Map(tous.map(e => [e.projet_id, e.projet_titre])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr'));

  const ligne = (cle: string, libelle: string, detail: string, retard: boolean, dessin: React.ReactNode) => (
    <div key={cle} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '4px 0', borderBottom: '1px solid #f1f5f9' }}>
      <div title={`${libelle} — ${detail}`} style={{ width: LARGEUR_TITRE, flexShrink: 0, fontSize: '12px', color: retard ? '#dc2626' : '#334155' }}>
        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>{libelle}</div>
        <div style={{ fontSize: '11px', color: retard ? '#dc2626' : '#94a3b8' }}>{detail}{retard ? ' · en retard' : ''}</div>
      </div>
      <div style={{ position: 'relative', flex: 1, height: '18px', margin: '0 8px' }}>
        {aujourdhui >= 0 && aujourdhui <= 100 && <div style={{ position: 'absolute', left: `${aujourdhui}%`, top: -4, bottom: -4, width: 1, background: '#ef4444', opacity: 0.4 }} />}
        {dessin}
      </div>
    </div>
  );
  const minuit = new Date().setHours(0, 0, 0, 0);

  return (
    <div style={{ background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '16px 20px', overflowX: 'auto' }}>
      <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>
        Planning consolidé des projets regroupés{dates.length ? ` — du ${new Date(debut).toLocaleDateString('fr-FR')} au ${new Date(debut + etendue).toLocaleDateString('fr-FR')}` : ''}. Les modifications se font dans chaque projet.
      </div>
      <div style={{ minWidth: 640 }}>
        {projets.map(([id, titre]) => (
          <section key={id} style={{ marginTop: '12px' }}>
            <button type="button" onClick={() => navigate(`/projets/${id}`)} style={{ border: 'none', background: '#f1f5f9', width: '100%', textAlign: 'left', padding: '6px 10px', borderRadius: '6px', fontWeight: 700, fontSize: '13px', color: '#1e293b', cursor: 'pointer' }}>{titre}</button>
            {donnees.taches.filter(t => t.projet_id === id).map(t => {
              const d1 = t.date_debut || t.date_fin, d2 = t.date_fin || t.date_debut;
              return ligne(`t${t.id}`, t.titre, d1 && d2 ? `${jour(d1)} → ${jour(d2)}` : 'sans date', t.statut !== 'terminee' && !!t.date_fin && new Date(t.date_fin).getTime() < minuit,
                d1 && d2 && <div style={{ position: 'absolute', left: `${position(d1)}%`, width: `${Math.max(position(d2) - position(d1), 0.8)}%`, top: 3, height: 12, borderRadius: 4, background: t.couleur || '#3b82f6', opacity: t.statut === 'terminee' ? 0.45 : 1 }} />);
            })}
            {donnees.jalons.filter(j => j.projet_id === id).map(j => ligne(`j${j.id}`, `◆ ${j.titre}`, j.date_jalon ? jour(j.date_jalon) : 'sans date', !j.atteint && !!j.date_jalon && new Date(j.date_jalon).getTime() < minuit,
              j.date_jalon && <div style={{ position: 'absolute', left: `calc(${position(j.date_jalon)}% - 6px)`, top: 3, width: 11, height: 11, transform: 'rotate(45deg)', background: j.atteint ? '#22c55e' : '#f59e0b' }} />))}
          </section>
        ))}
      </div>
    </div>
  );
};

export default PlanningConsolide;
