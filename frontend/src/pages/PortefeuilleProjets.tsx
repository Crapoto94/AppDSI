import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { FolderOpen, Plus, Search, Download, Printer, ChevronDown, FileSpreadsheet, Settings, Users, UserCog, CalendarRange, ClipboardList, ScrollText, Archive, ArrowLeft, X, BookOpen } from 'lucide-react';
import Header from '../components/Header';
import CreerProjetModal from '../components/projets/CreerProjetModal';
import ClotureProjetModal from '../components/projets/ClotureProjetModal';
import { useADSearch } from '../utils/useADSearch';
import { useAuth } from '../contexts/AuthContext';
import { isSuperAdmin, isAdminLike } from '../utils/roles';
import AgentPresenceBadge from '../components/AgentPresenceBadge';
import { imprimerPortefeuille, imprimerMethodoProjets, imprimerRevueTrimestrielleDG } from '../utils/printProjets';

interface Projet {
  id: number; code: string; titre: string; statut: string; description?: string;
  niveau_projet: string; service_pilote: string; priorite: number;
  score_total: number; avancement: number; meteo: string; date_modification: string;
  nb_roles: number; nb_documents: number; nb_reunions: number;
  nb_taches_en_retard: number; nb_jalons_en_retard: number;
  commanditaire_username?: string;   chef_projet_username?: string;
  chef_projet_display_name?: string;
  user_est_intervenant?: boolean;
  projet_parent_id?: number; app_names?: string;
  date_archivage?: string;
  is_mini_projet?: boolean;
  pret_cloture?: boolean;
  est_regroupement?: boolean;
  est_vibecoding?: boolean;
  vue_discrete?: boolean;
  vue_rattachement?: boolean;
  pause_motif?: string; pause_conditions?: string; annulation_motif?: string;
  service_pilote_label?: string;
  // Gouvernance (méthode projets) : calculés par l'API
  est_dg?: boolean; raisons_dg?: string[];
  completude?: { niveau: 'ok' | 'warning' | 'critique'; manques: { code: string; libelle: string; gravite: string }[] };
  decision_arbitrage?: string; date_arbitrage?: string; commentaire_arbitrage?: string;
  budget_investissement?: number | string; cout_annuel?: number | string;
  date_fin_prevue?: string; chef_projet_metier_display_name?: string; commanditaire_display_name?: string;
}

interface Stats {
  total: number; score_moyen: number; alertes_documentaires: number;
  alertes_retard: number;
  par_statut: { statut: string; count: number }[];
  par_service: { service_pilote: string; count: number }[];
  par_niveau: { niveau_projet: string; count: number }[];
  par_priorite: { priorite: number; count: number }[];
}

const STATUT_LABELS: Record<string, string> = {
  idee: 'Idée', demande_initiale: 'Demande initiale', etude_dsi: 'Étude DSI',
  arbitrage: 'Arbitrage', planification: 'Planification', en_cours: 'En cours',
  en_recette: 'En recette', en_cloture: 'En clôture', cloture: 'Clôturé',
  refuse: 'Refusé', suspendu: 'Suspendu', abandonne: 'Annulé', en_pause: 'En pause'
};

const STATUT_COLORS: Record<string, string> = {
  idee: '#94a3b8', demande_initiale: '#f59e0b', etude_dsi: '#3b82f6',
  arbitrage: '#8b5cf6', planification: '#06b6d4', en_cours: '#22c55e',
  en_recette: '#14b8a6', en_cloture: '#f97316', cloture: '#64748b',
  refuse: '#ef4444', suspendu: '#eab308', abandonne: '#6b7280', en_pause: '#a855f7'
};

// Filtres, tri et regroupement conservés d'une visite à l'autre (confort propre au poste)
const CLE_FILTRES = 'portefeuille-projets.filtres';
function lireFiltres(): Record<string, any> {
  try {
    return JSON.parse(localStorage.getItem(CLE_FILTRES) || '{}') || {};
  } catch {
    return {};
  }
}

// Barre d'outils : styles communs des boutons secondaires, des listes de filtre et des sélecteurs segmentés
const boutonStyle: React.CSSProperties = { height: '38px', padding: '0 14px', background: 'white', color: '#334155', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' };
const selectStyle: React.CSSProperties = { height: '38px', padding: '0 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', background: 'white', cursor: 'pointer', maxWidth: '220px' };

type EntreeMenu = { label: string; icone: React.ReactNode; action: () => void; disabled?: boolean };

// Bouton ouvrant un menu d'actions (fermé par un clic à l'extérieur ou la touche Échap)
const MenuActions: React.FC<{ label: string; icone: React.ReactNode; entrees: EntreeMenu[] }> = ({ label, icone, entrees }) => {
  const [ouvert, setOuvert] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const clic = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOuvert(false); };
    const touche = (e: KeyboardEvent) => { if (e.key === 'Escape') setOuvert(false); };
    document.addEventListener('mousedown', clic);
    document.addEventListener('keydown', touche);
    return () => { document.removeEventListener('mousedown', clic); document.removeEventListener('keydown', touche); };
  }, [ouvert]);
  if (!entrees.length) return null;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" aria-haspopup="menu" aria-expanded={ouvert} onClick={() => setOuvert(o => !o)} style={boutonStyle}>
        {icone} {label} <ChevronDown size={14} />
      </button>
      {ouvert && (
        <div role="menu" style={{ position: 'absolute', right: 0, top: 'calc(100% + 4px)', zIndex: 30, minWidth: '240px', background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', boxShadow: '0 10px 25px rgba(15,23,42,0.12)', padding: '4px' }}>
          {entrees.map(e => (
            <button key={e.label} type="button" role="menuitem" disabled={e.disabled} onClick={() => { setOuvert(false); e.action(); }}
              style={{ ...boutonStyle, width: '100%', border: 'none', justifyContent: 'flex-start', opacity: e.disabled ? 0.5 : 1 }}>
              {e.icone} {e.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// Choix exclusif présenté en boutons accolés, précédé de son intitulé
const Segments = <T extends string>({ titre, valeur, options, onChange }: { titre: string; valeur: T; options: [T, string][]; onChange: (v: T) => void }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
    <span style={{ fontSize: '12px', fontWeight: 600, color: '#64748b' }}>{titre}</span>
    <div role="group" aria-label={titre} style={{ display: 'flex', background: '#f1f5f9', borderRadius: '8px', padding: '3px', gap: '2px' }}>
      {options.map(([val, label]) => (
        <button key={val} type="button" aria-pressed={valeur === val} onClick={() => onChange(val)} style={{
          padding: '6px 12px', borderRadius: '6px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: 600,
          background: valeur === val ? 'white' : 'transparent', color: valeur === val ? '#2563eb' : '#64748b',
          boxShadow: valeur === val ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
        }}>{label}</button>
      ))}
    </div>
  </div>
);

const PortefeuilleProjets: React.FC = () => {
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const [memo] = useState(lireFiltres);
  const [projetsBruts, setProjets] = useState<Projet[]>([]);
  // Périmètre d'arbitrage : projets relevant de la DG (score ≥ 70 ou cas de saisine) ou des autres
  const [perimetre, setPerimetre] = useState<'' | 'dg' | 'autres'>(memo.perimetre ?? '');
  const [incompletsSeuls, setIncompletsSeuls] = useState<boolean>(memo.incompletsSeuls ?? false);
  const projets = useMemo(() => projetsBruts.filter(p =>
    (perimetre === 'dg' ? p.est_dg : perimetre === 'autres' ? !p.est_dg : true) &&
    (!incompletsSeuls || (p.completude?.manques.length || 0) > 0)
  ), [projetsBruts, perimetre, incompletsSeuls]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [filtreStatut, setFiltreStatut] = useState<string>(memo.filtreStatut ?? '');
  const [filtreService, setFiltreService] = useState<string>(memo.filtreService ?? '');
  const [filtreNiveau, setFiltreNiveau] = useState<string>(memo.filtreNiveau ?? '');
  const [filtreChefProjet, setFiltreChefProjet] = useState<string>(memo.filtreChefProjet ?? '');
  const [recherche, setRecherche] = useState<string>(memo.recherche ?? '');
  const [sortColumn, setSortColumn] = useState<string>(memo.sortColumn ?? 'date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(memo.sortDir ?? 'desc');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [projetACloturer, setProjetACloturer] = useState<Projet | null>(null);
  const [favoris, setFavoris] = useState<number[]>([]);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [showPmoModal, setShowPmoModal] = useState(false);
  const [pmoView, setPmoView] = useState<'' | 'mine' | 'agents'>(memo.pmoView ?? '');
  const [groupMode, setGroupMode] = useState<'implication' | 'chef_projet' | 'service'>(memo.groupMode ?? 'implication');
  const [showAgentsModal, setShowAgentsModal] = useState(false);
  const [voirArchives, setVoirArchives] = useState<boolean>(memo.voirArchives ?? false);
  const [vibeSeul, setVibeSeul] = useState<boolean>(memo.vibeSeul ?? false);
  const isPMO = user?.est_pmo || isAdminLike(user);

  useEffect(() => {
    if (!memo.groupMode && user?.est_pmo && !isAdminLike(user)) setGroupMode('service');
  }, [user, memo]);

  useEffect(() => {
    try {
      localStorage.setItem(CLE_FILTRES, JSON.stringify({
        filtreStatut, filtreService, filtreNiveau, filtreChefProjet, recherche, sortColumn, sortDir, pmoView, voirArchives, vibeSeul, perimetre, incompletsSeuls,
        // tant que l'utilisateur n'a rien choisi, la vue par défaut reste libre
        groupMode: groupMode === 'implication' && !memo.groupMode ? undefined : groupMode,
      }));
    } catch { /* stockage indisponible : les filtres ne sont simplement pas conservés */ }
  }, [filtreStatut, filtreService, filtreNiveau, filtreChefProjet, recherche, sortColumn, sortDir, pmoView, voirArchives, vibeSeul, perimetre, incompletsSeuls, groupMode, memo]);

  const fetchProjets = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (filtreStatut) params.set('statut', filtreStatut);
      if (filtreService) params.set('service_pilote', filtreService);
      if (filtreNiveau) params.set('niveau', filtreNiveau);
      if (filtreChefProjet) params.set('chef_projet', filtreChefProjet);
      if (recherche) params.set('q', recherche);
      if (sortColumn) params.set('tri', sortColumn);
      if (pmoView) params.set('pmo_view', pmoView);
      if (voirArchives) params.set('archives', '1');
      if (vibeSeul) params.set('vibecoding', '1');

      const url = `/api/projets?${params.toString()}`;

      const [res, resStats] = await Promise.all([
        fetch(url, { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/projets/stats', { headers: { Authorization: `Bearer ${token}` } })
      ]);
      const data = await res.json();
      const dataStats = await resStats.json();
      if (Array.isArray(data)) setProjets(data);
      setStats(dataStats);
    } catch (e) {
      console.error('Erreur chargement projets:', e);
    } finally {
      setLoading(false);
    }
  }, [token, filtreStatut, filtreService, filtreNiveau, filtreChefProjet, recherche, sortColumn, pmoView, voirArchives, vibeSeul]);

  const fetchFavoris = useCallback(async () => {
    try {
      const r = await fetch('/api/projets/favoris', { headers: { Authorization: `Bearer ${token}` } });
      const d = await r.json();
      if (Array.isArray(d)) setFavoris(d);
    } catch {}
  }, [token]);

  const toggleFavori = async (projetId: number, estFavori: boolean) => {
    if (estFavori) {
      await fetch(`/api/projets/${projetId}/favoris`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      setFavoris(favoris.filter(id => id !== projetId));
    } else {
      await fetch(`/api/projets/${projetId}/favoris`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      setFavoris([...favoris, projetId]);
    }
  };

  const archiverProjet = async (p: Projet) => {
    const sortir = !!p.date_archivage;
    if (!sortir && !p.est_regroupement) { setProjetACloturer(p); return; }
    if (!window.confirm(sortir ? `Sortir « ${p.titre} » des archives ?` : `Archiver le regroupement « ${p.titre} » ?`)) return;
    try {
      const r = await fetch(`/api/projets/${p.id}/${sortir ? 'desarchiver' : 'archiver'}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        alert(d.error || 'Action impossible.');
        return;
      }
      fetchProjets();
    } catch (e) {
      console.error('Erreur archivage projet:', e);
      alert('Action impossible.');
    }
  };

  useEffect(() => { fetchProjets(); }, [fetchProjets]);
  useEffect(() => { fetchFavoris(); }, [fetchFavoris]);

  const username = user?.username || '';
  const niveauImplication = (p: Projet) => {
    if (p.commanditaire_username?.toLowerCase() === username.toLowerCase()) return 0;
    if (p.chef_projet_username?.toLowerCase() === username.toLowerCase()) return 1;
    if (p.user_est_intervenant) return 2;
    return 3;
  };

  const projetMap: Record<number, Projet> = {};
  const childrenMap: Record<number, Projet[]> = {};
  for (const p of projets) {
    projetMap[p.id] = p;
    if (p.projet_parent_id) {
      if (!childrenMap[p.projet_parent_id]) childrenMap[p.projet_parent_id] = [];
      childrenMap[p.projet_parent_id].push(p);
    }
  }

  // Implication dans un lot (projet + sous-projets) : la plus forte de ses membres. Un parent dont
  // je ne pilote qu'un sous-projet se classe ainsi dans « mes projets », et non dans « Autres ».
  const implicationDuLot = (p: Projet, vus: Set<number> = new Set()): number => {
    if (vus.has(p.id)) return 3;
    vus.add(p.id);
    return (childrenMap[p.id] || []).reduce((min, c) => Math.min(min, implicationDuLot(c, vus)), niveauImplication(p));
  };
  // Dans un tel lot, les sous-projets qui ne me concernent pas sont affichés en retrait.
  const sousProjetsEnRetrait = (roots: Projet[]) => {
    const vue: Record<number, Projet[]> = { ...childrenMap };
    const parcourir = (parent: Projet, vus: Set<number>) => {
      if (vus.has(parent.id)) return;
      vus.add(parent.id);
      const enfants = childrenMap[parent.id] || [];
      vue[parent.id] = enfants.map(c => (implicationDuLot(c) === 3 ? { ...c, vue_discrete: true } : c));
      enfants.forEach(c => parcourir(c, vus));
    };
    roots.filter(r => niveauImplication(r) === 3 && implicationDuLot(r) < 3).forEach(r => parcourir(r, new Set()));
    return vue;
  };

  const projetsTries = [...projets].sort((a, b) => {
    // Ordre par défaut (aucune colonne explicitement choisie) : favoris d'abord,
    // puis niveau d'implication, puis date. Dès qu'une colonne est sélectionnée
    // (Météo, Statut, Priorité, Avancement…), on trie PUREMENT par cette colonne
    // pour que le tri soit pleinement effectif, y compris dans les vues groupées.
    if (sortColumn === 'date') {
      const aFav = favoris.includes(a.id) ? -1 : 0;
      const bFav = favoris.includes(b.id) ? -1 : 0;
      if (aFav !== bFav) return aFav - bFav;
      const impA = niveauImplication(a);
      const impB = niveauImplication(b);
      if (impA !== impB) return impA - impB;
      const cmpDate = (a.date_modification || '').localeCompare(b.date_modification || '');
      return sortDir === 'asc' ? cmpDate : -cmpDate;
    }
    let cmp = 0;
    switch (sortColumn) {
      case 'titre':
        cmp = (a.titre || '').localeCompare(b.titre || '');
        break;
      case 'chef_projet':
        cmp = (a.chef_projet_display_name || a.chef_projet_username || '').localeCompare(b.chef_projet_display_name || b.chef_projet_username || '');
        break;
      case 'meteo': {
        const order: Record<string, number> = { soleil: 0, nuageux: 1, orage: 2 };
        cmp = (order[a.meteo] ?? -1) - (order[b.meteo] ?? -1);
        break;
      }
      case 'statut':
        cmp = Object.keys(STATUT_LABELS).indexOf(a.statut) - Object.keys(STATUT_LABELS).indexOf(b.statut);
        break;
      case 'service_pilote':
        cmp = (a.service_pilote || '').localeCompare(b.service_pilote || '');
        break;
      case 'priorite':
        cmp = (a.priorite || 0) - (b.priorite || 0);
        break;
      case 'score':
        cmp = (a.score_total || 0) - (b.score_total || 0);
        break;
      case 'avancement':
        cmp = (a.avancement || 0) - (b.avancement || 0);
        break;
      case 'alertes':
        cmp = ((a.nb_taches_en_retard || 0) + (a.nb_jalons_en_retard || 0) + (a.completude?.manques.length || 0)) - ((b.nb_taches_en_retard || 0) + (b.nb_jalons_en_retard || 0) + (b.completude?.manques.length || 0));
        break;
      default:
        cmp = (a.date_modification || '').localeCompare(b.date_modification || '');
    }
    // Égalités (ex. même météo) : ordre déterministe par titre puis id.
    if (cmp === 0) cmp = (a.titre || '').localeCompare(b.titre || '') || (a.id - b.id);
    return sortDir === 'asc' ? cmp : -cmp;
  });

  // Compute parent_title for display (only for orphans whose parent is not in the list)
  const projetParentTitles: Record<number, string> = {};
  for (const p of projets) {
    if (p.projet_parent_id && !projetMap[p.projet_parent_id]) {
      const parent = projets.find(x => x.id === p.projet_parent_id);
      if (parent) projetParentTitles[p.id] = `${parent.code} — ${parent.titre}`;
    }
  }

  const servicesList = [...new Set([...projets.map(p => p.service_pilote), ...(filtreService ? [filtreService] : [])])].sort();
  const chefsMap = new Map<string, string>();
  projets.forEach(p => { if (p.chef_projet_username) chefsMap.set(p.chef_projet_username, p.chef_projet_display_name || p.chef_projet_username); });
  if (filtreChefProjet && !chefsMap.has(filtreChefProjet)) chefsMap.set(filtreChefProjet, filtreChefProjet);
  const chefsList = [...chefsMap.entries()].sort((a, b) => a[1].localeCompare(b[1]));

  const handleSort = (column: string) => {
    if (sortColumn === column) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDir('desc');
    }
  };

  const SortIcon = ({ column }: { column: string }) => {
    if (sortColumn !== column) return <span style={{ marginLeft: '4px', color: '#cbd5e1' }}>↕</span>;
    return <span style={{ marginLeft: '4px', color: '#2563eb' }}>{sortDir === 'asc' ? '▲' : '▼'}</span>;
  };

  const meteoLabel = (m?: string) => m === 'soleil' ? 'Soleil' : m === 'nuageux' ? 'Nuageux' : m === 'orage' ? 'Orage' : '';
  const fmtDateExport = (d?: string) => {
    if (!d) return '';
    const date = new Date(d);
    return isNaN(date.getTime()) ? '' : date.toLocaleDateString('fr-FR');
  };

  const handleExportExcel = () => {
    // On exporte les projets racines ; les sous-projets sont ajoutés en colonnes sur la même ligne que leur parent.
    const rootItems = projetsTries.filter(p => !(p.projet_parent_id && projetMap[p.projet_parent_id]));
    const maxChildren = rootItems.reduce((max, p) => Math.max(max, (childrenMap[p.id] || []).length), 0);

    const baseHeaders = ['Code', 'Titre', 'Description', 'Chef de projet', 'Statut', 'Service', 'Priorité', 'Score', 'Avancement (%)', 'Météo', 'Alertes', 'Dernière modification'];
    const childHeaders: string[] = [];
    const colsPerChild = 5;
    for (let i = 1; i <= maxChildren; i++) {
      childHeaders.push(`Sous-projet ${i}`, `Description SP${i}`, `Statut SP${i}`, `Chef de projet SP${i}`, `Avancement SP${i} (%)`);
    }
    const headers = [...baseHeaders, ...childHeaders];

    const rows = rootItems.map(p => {
      const row: (string | number)[] = [
        p.code, p.titre, p.description || '', p.chef_projet_display_name || p.chef_projet_username || '',
        STATUT_LABELS[p.statut] || p.statut || '', p.service_pilote_label || p.service_pilote || '',
        p.priorite || 0, p.score_total || 0, p.avancement || 0, meteoLabel(p.meteo),
        (p.nb_taches_en_retard || 0) + (p.nb_jalons_en_retard || 0), fmtDateExport(p.date_modification)
      ];
      const children = childrenMap[p.id] || [];
      for (let i = 0; i < maxChildren; i++) {
        const c = children[i];
        row.push(
          c ? c.titre : '',
          c ? (c.description || '') : '',
          c ? (STATUT_LABELS[c.statut] || c.statut || '') : '',
          c ? (c.chef_projet_display_name || c.chef_projet_username || '') : '',
          c ? (c.avancement || 0) : ''
        );
      }
      return row;
    });

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    ws['!cols'] = headers.map((h, i) => {
      if (i === 1) return { wch: 42 }; // Titre
      if (i === 2) return { wch: 50 }; // Description
      if (childHeaders.length && i >= baseHeaders.length) {
        const posInChild = (i - baseHeaders.length) % colsPerChild;
        if (posInChild === 0) return { wch: 36 }; // Sous-projet N
        if (posInChild === 1) return { wch: 50 }; // Description SPN
      }
      return { wch: Math.max(h.length + 2, 14) };
    });
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: headers.length - 1 } }) };

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Projets');
    const date = new Date().toISOString().split('T')[0];
    XLSX.writeFile(wb, `portefeuille_projets_${date}.xlsx`);
  };

  const handlePrintPortefeuille = () => {
    imprimerPortefeuille(projetsTries, !!(filtreStatut || filtreService || filtreNiveau || filtreChefProjet || recherche || pmoView || voirArchives || vibeSeul || perimetre || incompletsSeuls));
  };

  // Revue trimestrielle DG : sur l'ensemble du portefeuille chargé, sans les filtres DG / infos manquantes
  const handlePrintRevueDG = () => imprimerRevueTrimestrielleDG(projetsBruts);

  const handlePrintMethodo = async () => {
    try {
      const r = await fetch('/api/projets/criteres-scoring', { headers: { Authorization: `Bearer ${token}` } });
      const criteres = await r.json();
      if (!r.ok || !Array.isArray(criteres)) throw new Error(criteres?.error || `HTTP ${r.status}`);
      imprimerMethodoProjets(criteres);
    } catch (e) {
      console.error('Erreur impression méthode projets:', e);
      alert('Impossible de préparer la méthode projets. Réessayez dans un instant.');
    }
  };

  const thStyle = (col: string) => ({
    padding: '10px 16px',
    textAlign: col === 'meteo' || col === 'priorite' || col === 'score' || col === 'avancement' || col === 'alertes' || col === 'favoris' ? 'center' as const : 'left' as const,
    color: sortColumn === col ? '#2563eb' : '#475569',
    fontWeight: '700' as const,
    fontSize: '11px',
    textTransform: 'uppercase' as const,
    cursor: 'pointer',
    userSelect: 'none' as const,
    background: sortColumn === col ? '#eff6ff' : 'transparent',
    whiteSpace: 'nowrap' as const,
  });

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc' }}>
      <Header />
      {projetACloturer && (
        <ClotureProjetModal projetId={projetACloturer.id} titre={projetACloturer.titre} token={token} onClose={() => setProjetACloturer(null)}
          onCloture={() => { setProjetACloturer(null); fetchProjets(); }} />
      )}
      <div className="container" style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontSize: '22px', fontWeight: '800', color: '#1e293b', flex: 1 }}>
            📁 Portefeuille Projets
          </h1>
          <MenuActions label="Exporter" icone={<Download size={16} />} entrees={[
            { label: 'Export Excel', icone: <FileSpreadsheet size={16} />, action: handleExportExcel },
            { label: 'Imprimer le portefeuille', icone: <Printer size={16} />, action: handlePrintPortefeuille, disabled: loading },
            { label: 'Imprimer la méthode projets', icone: <Printer size={16} />, action: handlePrintMethodo },
            { label: 'Imprimer la revue trimestrielle DG', icone: <Printer size={16} />, action: handlePrintRevueDG, disabled: loading || voirArchives },
          ]} />
          <MenuActions label="Gestion" icone={<Settings size={16} />} entrees={[
            ...(isPMO ? [{ label: 'Administration générale', icone: <Settings size={16} />, action: () => setShowAdminModal(true) }] : []),
            ...(user?.est_pmo ? [{ label: 'Liste de mes agents', icone: <Users size={16} />, action: () => setShowAgentsModal(true) }] : []),
            ...(isSuperAdmin(user) ? [{ label: 'Gestion des PMO', icone: <UserCog size={16} />, action: () => setShowPmoModal(true) }] : []),
          ]} />
          <button onClick={() => setShowCreateModal(true)} style={{ ...boutonStyle, padding: '0 18px', background: '#2563eb', color: 'white', border: '1px solid #2563eb', fontWeight: 700, fontSize: '14px' }}>
            <Plus size={18} /> Nouveau projet
          </button>
        </div>

        {/* Accès aux autres vues */}
        <nav aria-label="Vues des projets" style={{ display: 'flex', gap: '4px', marginBottom: '20px', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px', flexWrap: 'wrap' }}>
          {([
            ['/planning-general', 'Planning général', <CalendarRange size={16} />],
            ['/projets-log', 'Journal général', <ScrollText size={16} />],
            ['/projets/guide', 'Guide de la méthode', <BookOpen size={16} />],
            ...(isPMO ? [['/revue-de-projets', 'Revue de projets', <ClipboardList size={16} />]] : []),
          ] as [string, string, React.ReactNode][]).map(([chemin, label, icone]) => (
            <button key={chemin} onClick={() => navigate(chemin)} style={{ ...boutonStyle, border: 'none', background: 'transparent', color: '#475569' }}>
              {icone} {label}
            </button>
          ))}
        </nav>

        {!voirArchives && projetsBruts.length > 0 && (() => {
          const suivis = projetsBruts.filter(p => !['idee', 'cloture', 'refuse', 'abandonne'].includes(p.statut) && !p.est_regroupement);
          const dg = suivis.filter(p => p.est_dg);
          const aArbitrer = dg.filter(p => ['demande_initiale', 'etude_dsi', 'arbitrage'].includes(p.statut) && !p.decision_arbitrage);
          const incomplets = suivis.filter(p => (p.completude?.manques.length || 0) > 0);
          const bloquants = suivis.filter(p => p.completude?.niveau === 'critique');
          const carte = (titre: string, valeur: number, couleur: string, action: () => void, aide: string) => (
            <button onClick={action} title={aide} style={{ textAlign: 'left', background: 'white', borderRadius: '10px', padding: '12px 16px', border: '1px solid #e2e8f0', borderLeft: `4px solid ${couleur}`, cursor: 'pointer', font: 'inherit' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>{titre}</div>
              <div style={{ fontSize: '24px', fontWeight: 800, color: couleur }}>{valeur}</div>
            </button>
          );
          return (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', marginBottom: '12px' }}>
              {carte('Projets DG', dg.length, '#7c3aed', () => { setPerimetre('dg'); setIncompletsSeuls(false); }, 'Score ≥ 70 ou cas de saisine de la DG — cliquer pour filtrer')}
              {carte('À arbitrer par la DG', aArbitrer.length, aArbitrer.length ? '#b45309' : '#16a34a', () => { setPerimetre('dg'); setIncompletsSeuls(false); }, 'Projets DG en demande, étude ou arbitrage sans décision tracée')}
              {carte('Infos manquantes', incomplets.length, incomplets.length ? '#d97706' : '#16a34a', () => { setPerimetre(''); setIncompletsSeuls(true); }, 'Projets suivis auxquels il manque des informations de base — cliquer pour filtrer')}
              {carte('Dont bloquants', bloquants.length, bloquants.length ? '#dc2626' : '#16a34a', () => { setPerimetre(''); setIncompletsSeuls(true); }, 'Commanditaire, chef de projet, référent métier, notation, coût, décision DG, COPIL d’un projet DG ou date de fin dépassée')}
            </div>
          );
        })()}

        {stats && typeof stats.total === 'number' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '20px' }}>
            <div style={{ background: 'white', borderRadius: '10px', padding: '16px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '600', textTransform: 'uppercase' }}>Total projets</div>
              <div style={{ fontSize: '28px', fontWeight: '800', color: '#1e293b' }}>{stats.total}</div>
            </div>
            <div style={{ background: 'white', borderRadius: '10px', padding: '16px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '600', textTransform: 'uppercase' }}>Score moyen</div>
              <div style={{ fontSize: '28px', fontWeight: '800', color: (stats.score_moyen || 0) >= 50 ? '#16a34a' : '#d97706' }}>{stats.score_moyen || 0}/100</div>
            </div>
            <div style={{ background: 'white', borderRadius: '10px', padding: '16px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '600', textTransform: 'uppercase' }}>Alertes docs</div>
              <div style={{ fontSize: '28px', fontWeight: '800', color: (stats.alertes_documentaires || 0) > 0 ? '#dc2626' : '#16a34a' }}>{stats.alertes_documentaires || 0}</div>
            </div>
            <div style={{ background: 'white', borderRadius: '10px', padding: '16px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '600', textTransform: 'uppercase' }}>En retard</div>
              <div style={{ fontSize: '28px', fontWeight: '800', color: (stats.alertes_retard || 0) > 0 ? '#dc2626' : '#16a34a' }}>{stats.alertes_retard || 0}</div>
            </div>
            {(stats.par_statut || []).filter((s: any) => s.statut === 'en_cours').map((s: any) => (
              <div key={s.statut} style={{ background: 'white', borderRadius: '10px', padding: '16px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '600', textTransform: 'uppercase' }}>En cours</div>
                <div style={{ fontSize: '28px', fontWeight: '800', color: '#22c55e' }}>{s.count}</div>
              </div>
            ))}
          </div>
        )}

        {/* Filtres */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: '200px' }}>
            <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            <input value={recherche} onChange={e => setRecherche(e.target.value)} placeholder="Rechercher un projet..." aria-label="Rechercher un projet" style={{ width: '100%', height: '38px', padding: '0 12px 0 36px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', outline: 'none' }} />
          </div>
          <select aria-label="Statut" value={filtreStatut} onChange={e => setFiltreStatut(e.target.value)} style={selectStyle}>
            <option value="">Tous statuts</option>
            {Object.entries(STATUT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select aria-label="Service" value={filtreService} onChange={e => setFiltreService(e.target.value)} style={selectStyle}>
            <option value="">Tous services</option>
            {servicesList.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select aria-label="Niveau" value={filtreNiveau} onChange={e => setFiltreNiveau(e.target.value)} style={selectStyle}>
            <option value="">Tous niveaux</option>
            <option value="mineur">Mineur</option>
            <option value="standard">Standard</option>
            <option value="structurant">Structurant</option>
          </select>
          {isPMO && (
            <select aria-label="Chef de projet" value={filtreChefProjet} onChange={e => setFiltreChefProjet(e.target.value)} style={selectStyle}>
              <option value="">Tous chefs de projet</option>
              {chefsList.map(([u, label]) => <option key={u} value={u}>{label}</option>)}
            </select>
          )}
          <button aria-pressed={incompletsSeuls} onClick={() => setIncompletsSeuls(v => !v)} title="Projets auxquels il manque des informations de base" style={{ ...boutonStyle, borderColor: incompletsSeuls ? '#d97706' : '#e2e8f0', background: incompletsSeuls ? '#fffbeb' : 'white', color: incompletsSeuls ? '#b45309' : '#475569' }}>
            ⚠️ Infos manquantes
          </button>
          <button aria-pressed={vibeSeul} onClick={() => setVibeSeul(v => !v)} style={{ ...boutonStyle, borderColor: vibeSeul ? '#be185d' : '#e2e8f0', background: vibeSeul ? '#fdf2f8' : 'white', color: vibeSeul ? '#be185d' : '#475569' }}>
            ✨ Vibecoding
          </button>
          <button aria-pressed={voirArchives} onClick={() => setVoirArchives(v => !v)} style={{ ...boutonStyle, borderColor: voirArchives ? '#2563eb' : '#e2e8f0', background: voirArchives ? '#eff6ff' : 'white', color: voirArchives ? '#2563eb' : '#475569' }}>
            {voirArchives ? <><ArrowLeft size={16} /> Projets actifs</> : <><Archive size={16} /> Archives</>}
          </button>
          {(filtreStatut || filtreService || filtreNiveau || filtreChefProjet || recherche || vibeSeul || perimetre || incompletsSeuls) && (
            <button onClick={() => { setFiltreStatut(''); setFiltreService(''); setFiltreNiveau(''); setFiltreChefProjet(''); setRecherche(''); setVibeSeul(false); setPerimetre(''); setIncompletsSeuls(false); }}
              style={{ ...boutonStyle, borderColor: '#fecaca', background: '#fef2f2', color: '#b91c1c' }}>
              <X size={16} /> Effacer les filtres
            </button>
          )}
        </div>

        {/* Périmètre affiché et regroupement */}
        <div style={{ display: 'flex', gap: '16px', marginBottom: '16px', flexWrap: 'wrap', justifyContent: 'space-between' }}>
          {user?.est_pmo ? (
            <Segments<'' | 'mine' | 'agents'> titre="Afficher" valeur={pmoView} onChange={setPmoView}
              options={[['', 'Tous les projets'], ['mine', 'Mes projets'], ['agents', 'Ceux de mes agents']]} />
          ) : <span />}
          <Segments<'' | 'dg' | 'autres'> titre="Arbitrage" valeur={perimetre} onChange={setPerimetre}
            options={[['', 'Tous'], ['dg', 'Projets DG'], ['autres', 'Autres projets']]} />
          <Segments<'implication' | 'chef_projet' | 'service'> titre="Regrouper par" valeur={groupMode} onChange={setGroupMode}
            options={[['implication', 'Implication'], ['chef_projet', 'Chef de projet'], ['service', 'Service']]} />
        </div>

        {voirArchives && (
          <div style={{ padding: '10px 16px', marginBottom: '12px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', color: '#1e40af', fontSize: '13px', fontWeight: 600 }}>
            🗄️ Archives : projets clôturés ({projets.length})
          </div>
        )}

        {loading ? (
          <p style={{ color: '#94a3b8', textAlign: 'center', padding: '60px' }}>Chargement...</p>
        ) : projets.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '80px 20px', background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <FolderOpen size={48} color="#cbd5e1" style={{ marginBottom: '16px' }} />
            <p style={{ color: '#94a3b8', fontSize: '16px' }}>Aucun projet trouvé.</p>
          </div>
        ) : groupMode === 'chef_projet' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {(() => {
              const grouped: Record<string, Projet[]> = {};
              const parentDe = (p: Projet) => (p.projet_parent_id && projetMap[p.projet_parent_id]) || null;
              for (const p of projetsTries) {
                // Un regroupement (ou un parent vu par ses sous-projets) apparaît au-dessus d'eux, pas dans une rubrique à lui
                if ((p.est_regroupement || p.vue_rattachement) && projetsTries.some(c => c.projet_parent_id === p.id)) continue;
                if (p.vue_discrete && parentDe(p)) continue;
                const key = p.chef_projet_display_name || p.chef_projet_username || '__none__';
                if (!grouped[key]) grouped[key] = [];
                grouped[key].push(p);
              }
              const keys = Object.keys(grouped).sort((a, b) => {
                if (a === '__none__') return 1;
                if (b === '__none__') return -1;
                return a.localeCompare(b);
              });
              return keys.map(key => {
                const projets = grouped[key];
                // Un sous-projet se range sous son parent ; les autres sous-projets du même parent suivent, en retrait
                const items: { projet: Projet; isChild: boolean }[] = [];
                const ici = new Set(projets.map(p => p.id));
                const poses = new Set<number>();
                const poser = (p: Projet, isChild: boolean) => {
                  if (poses.has(p.id)) return;
                  poses.add(p.id);
                  items.push({ projet: p, isChild });
                  projets.filter(x => x.projet_parent_id === p.id).forEach(x => poser(x, true));
                };
                for (const p of projets) {
                  if (p.projet_parent_id && ici.has(p.projet_parent_id)) continue; // posé avec son parent
                  const groupe = parentDe(p);
                  if (!groupe) { poser(p, false); continue; }
                  if (poses.has(groupe.id)) continue;
                  poses.add(groupe.id);
                  items.push({ projet: groupe, isChild: false });
                  projets.filter(x => x.projet_parent_id === groupe.id).forEach(x => poser(x, true));
                  projetsTries.filter(x => x.projet_parent_id === groupe.id && !ici.has(x.id)).forEach(x => items.push({ projet: { ...x, vue_discrete: true }, isChild: true }));
                }
                projets.forEach(p => poser(p, false)); // par sécurité : aucun projet ne doit disparaître
                const chefLabel = key === '__none__' ? '— Non assigné' : key;
                return (
                  <div key={key}>
                    <div style={{ padding: '10px 16px', fontSize: '13px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase', background: '#f8fafc', borderBottom: '2px solid #e2e8f0', borderRadius: '8px 8px 0 0' }}>
                      👨‍💼 {chefLabel} ({projets.length})
                    </div>
                    <div style={{ background: 'white', borderRadius: '0 0 8px 8px', overflow: 'hidden', border: '1px solid #e2e8f0', borderTop: 'none' }}>
                      <ProjetTable onArchive={archiverProjet} items={items} favoris={favoris} projetMap={projetMap} projetParentTitles={projetParentTitles} childrenMap={childrenMap} thStyle={thStyle} SortIcon={SortIcon} handleSort={handleSort} navigate={navigate} toggleFavori={toggleFavori} />
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        ) : groupMode === 'service' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {(() => {
              const grouped: Record<string, { label: string; projets: Projet[] }> = {};
              for (const p of projetsTries) {
                const key = p.service_pilote || '__none__';
                if (!grouped[key]) grouped[key] = { label: p.service_pilote_label || p.service_pilote || '— Sans service', projets: [] };
                grouped[key].projets.push(p);
              }
              const keys = Object.keys(grouped).sort((a, b) => {
                if (a === '__none__') return 1;
                if (b === '__none__') return -1;
                return (grouped[a].label || '').localeCompare(grouped[b].label || '');
              });
              return keys.map(key => {
                const { label, projets: grpProjets } = grouped[key];
                // Sous-projets affichés dans la cellule du parent (nestChildren) → on ne liste que les parents
                const items = grpProjets.filter(p => !(p.projet_parent_id && projetMap[p.projet_parent_id])).map(p => ({ projet: p, isChild: false } as const));
                if (items.length === 0) return null;
                return (
                  <div key={key}>
                    <div style={{ padding: '10px 16px', fontSize: '13px', fontWeight: '700', color: '#475569', background: '#f1f5f9', borderBottom: '2px solid #cbd5e1', borderRadius: '8px 8px 0 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ color: '#2563eb' }}>🏢</span>
                      <span>{label}</span>
                      <span style={{ marginLeft: 'auto', fontWeight: '500', color: '#94a3b8', fontSize: '12px' }}>{items.length} projet{items.length > 1 ? 's' : ''}</span>
                    </div>
                    <div style={{ background: 'white', borderRadius: '0 0 8px 8px', overflow: 'hidden', border: '1px solid #e2e8f0', borderTop: 'none' }}>
                      <ProjetTable onArchive={archiverProjet} items={items} favoris={favoris} projetMap={projetMap} projetParentTitles={projetParentTitles} childrenMap={childrenMap} thStyle={thStyle} SortIcon={SortIcon} handleSort={handleSort} navigate={navigate} toggleFavori={toggleFavori} nestChildren />
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {([[-1, '⭐ Mes projets favoris'], [0, '🏆 En tant que commanditaire'], [1, '👨‍💼 En tant que chef de projet'], [2, '📋 Projets dans lesquels j\'ai un rôle'], [3, '📁 Autres projets']] as [number, string][]).map(([niveau, label]) => {
              const rootItems = projetsTries.filter(p => {
                const imp = implicationDuLot(p);
                if (niveau === -1) {
                  if (!favoris.includes(p.id)) return false;
                  if (p.projet_parent_id && favoris.includes(p.projet_parent_id)) return false;
                  return true;
                }
                if (p.projet_parent_id && projetMap[p.projet_parent_id]) return false;
                return imp === niveau;
              });
              if (rootItems.length === 0) return null;
              // Sous-projets affichés dans la cellule du parent (nestChildren)
              const items = rootItems.map(p => ({ projet: p, isChild: false } as const));
              return (
                <div key={niveau}>
                  <div style={{ padding: '10px 16px', fontSize: '13px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase', background: '#f8fafc', borderBottom: '2px solid #e2e8f0', borderRadius: '8px 8px 0 0', marginTop: niveau > 0 ? '12px' : 0 }}>
                    {label} ({items.length})
                  </div>
                  <div style={{ background: 'white', borderRadius: niveau > 0 ? '0 0 8px 8px' : '0', overflow: 'hidden', border: '1px solid #e2e8f0', borderTop: 'none' }}>
                    <ProjetTable onArchive={archiverProjet} items={items} favoris={favoris} projetMap={projetMap} projetParentTitles={projetParentTitles} childrenMap={sousProjetsEnRetrait(rootItems)} thStyle={thStyle} SortIcon={SortIcon} handleSort={handleSort} navigate={navigate} toggleFavori={toggleFavori} nestChildren />
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <CreerProjetModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onCreated={(id) => { setShowCreateModal(false); navigate(`/projets/${id}`); }}
          token={token}
        />
      </div>

      {/* Modale Admin générale */}
      {showAdminModal && (
        <AdminGeneraleModal token={token} onClose={() => setShowAdminModal(false)} />
      )}

      {/* Modale Gestion des PMO */}
      {showPmoModal && (
        <GestionPmoModal token={token} onClose={() => setShowPmoModal(false)} />
      )}

      {/* Modale Mes Agents (pour PMO) */}
      {showAgentsModal && (
        <MesAgentsModal token={token} onClose={() => setShowAgentsModal(false)} />
      )}
    </div>
  );
};

interface ProjetTableProps {
  items: { projet: Projet; isChild: boolean }[];
  favoris: number[];
  projetMap: Record<number, Projet>;
  projetParentTitles: Record<number, string>;
  childrenMap: Record<number, Projet[]>;
  thStyle: (col: string) => React.CSSProperties;
  SortIcon: React.FC<{ column: string }>;
  handleSort: (column: string) => void;
  navigate: (path: string) => void;
  toggleFavori: (projetId: number, estFavori: boolean) => void;
  nestChildren?: boolean;
  onArchive: (projet: Projet) => void;
}
const ProjetTable: React.FC<ProjetTableProps> = ({ items, favoris, navigate, toggleFavori, thStyle, SortIcon, handleSort, childrenMap, nestChildren, onArchive }) => {
  // Vues groupées « sous le parent » : chaque sous-projet a sa propre ligne, avec toutes ses colonnes.
  const lignes: { projet: Projet; niveau: number }[] = [];
  const ajouter = (projet: Projet, niveau: number, vus: Set<number>) => {
    if (vus.has(projet.id)) return;
    vus.add(projet.id);
    lignes.push({ projet, niveau });
    if (nestChildren) (childrenMap[projet.id] || []).forEach(c => ajouter(c, niveau + 1, vus));
  };
  items.forEach(({ projet, isChild }) => ajouter(projet, isChild ? 1 : 0, new Set<number>()));
  // Bandes alternées façon tableur : une couleur par projet, partagée avec ses sous-projets.
  let bande = -1;
  const bandes = lignes.map(l => (l.niveau === 0 || bande < 0 ? ++bande : bande) % 2);
  return (
  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
    <thead>
      <tr style={{ background: '#e2e8f0', borderBottom: '2px solid #94a3b8' }}>
        <th style={thStyle('titre')} onClick={() => handleSort('titre')}>Projet <SortIcon column="titre" /></th>
        <th style={thStyle('chef_projet')} onClick={() => handleSort('chef_projet')}>Chef de projet <SortIcon column="chef_projet" /></th>
        <th style={thStyle('meteo')} onClick={() => handleSort('meteo')}>Météo <SortIcon column="meteo" /></th>
        <th style={thStyle('statut')} onClick={() => handleSort('statut')}>Statut <SortIcon column="statut" /></th>
        <th style={thStyle('service_pilote')} onClick={() => handleSort('service_pilote')}>Service <SortIcon column="service_pilote" /></th>
        <th style={thStyle('priorite')} onClick={() => handleSort('priorite')}>Priorité <SortIcon column="priorite" /></th>
        <th style={thStyle('score')} onClick={() => handleSort('score')}>Score <SortIcon column="score" /></th>
        <th style={thStyle('avancement')} onClick={() => handleSort('avancement')}>Avancement <SortIcon column="avancement" /></th>
        <th style={thStyle('alertes')} onClick={() => handleSort('alertes')}>⚠️ <SortIcon column="alertes" /></th>
        <th style={{ padding: '10px 16px', textAlign: 'center', cursor: 'default', width: '40px', color: '#475569', fontWeight: '700', fontSize: '11px', textTransform: 'uppercase' }}>⭐</th>
      </tr>
    </thead>
    <tbody>
      {lignes.map(({ projet: p, niveau }, index) => {
        // Sous-projet : ligne allégée, on n'affiche que ce qui est renseigné.
        const sous = niveau > 0;
        const cellule: React.CSSProperties = { padding: sous ? '5px 16px' : '12px 16px' };
        const termine = Number(p.avancement) >= 100;
        // Fond vert à 100 %, violet en pause, sinon la bande du projet (les favoris gardent leur étoile)
        const enPause = p.statut === 'en_pause';
        const fond = termine ? '#dcfce7' : enPause ? '#f5f3ff' : bandes[index] ? '#dbe7f6' : '#f4f8fd';
        const fondSurvol = termine ? '#bbf7d0' : enPause ? '#ede9fe' : '#c7dbf2';
        return (
        <tr key={p.id} onClick={() => navigate(`/projets/${p.id}`)} title={p.vue_discrete ? 'Autre sous-projet du même projet parent' : undefined}
          style={{ borderBottom: '1px solid #b9cde8', cursor: 'pointer', background: fond, opacity: p.vue_discrete ? 0.55 : 1 }}
          onMouseEnter={e => (e.currentTarget.style.background = fondSurvol)}
          onMouseLeave={e => (e.currentTarget.style.background = fond)}>
          <td style={cellule}>
            <div style={{ fontWeight: sous ? 500 : 700, color: '#1e293b', fontSize: sous ? '12px' : '13px', paddingLeft: `${niveau * 20}px`, display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              {/* flèche et titre solidaires : un titre long passe à la ligne à côté de la flèche, pas en dessous */}
              <span>{niveau > 0 && <span style={{ marginRight: '12px', color: '#94a3b8' }}>↳</span>}{p.titre}</span>
              {p.est_dg && (
                <span title={`Projet DG : arbitré et suivi par la Direction générale\n${(p.raisons_dg || []).join('\n')}`}
                  style={{ fontSize: '10px', fontWeight: 800, padding: '1px 6px', borderRadius: '4px', background: '#7c3aed', color: 'white', whiteSpace: 'nowrap', letterSpacing: '.04em' }}>DG</span>
              )}
              {p.est_vibecoding && <span style={{ fontSize: '10px', fontWeight: '700', padding: '1px 6px', borderRadius: '10px', background: '#fdf2f8', color: '#be185d', border: '1px solid #fbcfe8', whiteSpace: 'nowrap' }}>✨ vibecoding</span>}
              {p.is_mini_projet && !sous && (
                <span style={{ fontSize: '10px', fontWeight: '600', padding: '1px 6px', borderRadius: '4px', background: '#f0fdf4', color: '#16a34a', border: '1px solid #bbf7d0' }}>mini</span>
              )}
            </div>
            {p.app_names && <div style={{ fontSize: '10px', color: '#2563eb', marginTop: '2px', paddingLeft: `${niveau * 20}px` }}>📱 {p.app_names}</div>}
          </td>
          <td style={{ ...cellule, color: '#475569', fontSize: sous ? '12px' : '13px', display: 'flex', alignItems: 'center', gap: 6 }}>
            {p.chef_projet_display_name || p.chef_projet_username || '—'}
            {(p.chef_projet_display_name || p.chef_projet_username) && <AgentPresenceBadge name={p.chef_projet_display_name || p.chef_projet_username} size={11} />}
          </td>
          <td style={{ ...cellule, textAlign: 'center', fontSize: sous ? '14px' : '18px' }}>
            {p.meteo === 'soleil' ? '☀️' : p.meteo === 'nuageux' ? '⛅' : p.meteo === 'orage' ? '⛈️' : sous ? null : '➖'}
          </td>
          <td style={cellule}>
            <span title={p.statut === 'en_pause' && p.pause_motif ? `Motif : ${p.pause_motif}\nRéouverture : ${p.pause_conditions}` : p.statut === 'abandonne' ? p.annulation_motif : undefined}
              style={{ padding: '2px 8px', borderRadius: '5px', fontSize: '11px', fontWeight: '600', background: `${STATUT_COLORS[p.statut] || '#94a3b8'}20`, color: STATUT_COLORS[p.statut] || '#94a3b8' }}>
              {p.est_regroupement && !p.date_archivage ? '—' : STATUT_LABELS[p.statut] || p.statut}
            </span>
          </td>
          <td style={{ ...cellule, color: '#475569', fontSize: '13px' }}>{sous ? null : p.service_pilote}</td>
          <td style={{ ...cellule, textAlign: 'center' }}>
            {p.priorite > 0 ? (
              <span style={{ color: '#334155', fontSize: '13px', whiteSpace: 'nowrap' }} title={`Priorité ${Math.min(p.priorite, 5)} sur 5`}>{'★'.repeat(Math.min(p.priorite, 5))}</span>
            ) : sous ? null : <span style={{ color: '#cbd5e1' }}>—</span>}
          </td>
          {/* Les mini-projets ne sont pas notés */}
          <td style={{ ...cellule, textAlign: 'center', fontWeight: '700', color: p.score_total >= 50 ? '#16a34a' : p.score_total >= 30 ? '#d97706' : '#dc2626', fontSize: '13px' }}>{p.is_mini_projet || p.est_regroupement || (sous && !p.score_total) ? null : p.score_total}</td>
          <td style={cellule}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <div style={{ flex: 1, height: '5px', background: '#e2e8f0', borderRadius: '3px', overflow: 'hidden' }}>
                <div style={{ width: `${p.avancement}%`, height: '100%', background: p.avancement >= 80 ? '#22c55e' : p.avancement >= 40 ? '#3b82f6' : '#f59e0b', borderRadius: '3px' }} />
              </div>
              <span style={{ fontSize: '11px', fontWeight: '600', color: '#64748b', minWidth: '30px' }}>{p.avancement}%</span>
              {!p.vue_discrete && (p.date_archivage || p.pret_cloture) && (
                <button onClick={e => { e.stopPropagation(); onArchive(p); }}
                  title={p.date_archivage ? 'Sortir des archives' : 'Clôturer le projet et l’archiver'}
                  style={{ padding: '2px 8px', fontSize: '11px', fontWeight: 700, borderRadius: '5px', cursor: 'pointer', whiteSpace: 'nowrap', border: '1px solid #16a34a', background: p.date_archivage ? 'white' : '#16a34a', color: p.date_archivage ? '#16a34a' : 'white' }}>
                  {p.date_archivage ? 'Désarchiver' : 'Clôturer'}
                </button>
              )}
            </div>
          </td>
          <td style={{ ...cellule, textAlign: 'center', whiteSpace: 'nowrap' }}>
            {(p.completude?.manques.length || 0) > 0 && !p.vue_discrete && (
              <span title={`Informations manquantes :\n• ${p.completude!.manques.map(m => m.libelle).join('\n• ')}`}
                style={{ display: 'inline-block', marginRight: '4px', fontSize: '11px', fontWeight: 700, padding: '1px 6px', borderRadius: '10px', cursor: 'help',
                  background: p.completude!.niveau === 'critique' ? '#fee2e2' : '#fef9c3', color: p.completude!.niveau === 'critique' ? '#991b1b' : '#854d0e' }}>
                {p.completude!.niveau === 'critique' ? '⛔' : 'ℹ'} {p.completude!.manques.length}
              </span>
            )}
            {(p.nb_taches_en_retard > 0 || p.nb_jalons_en_retard > 0) ? (
              <span style={{ fontSize: '14px', cursor: 'pointer' }} title={
                (p.nb_taches_en_retard > 0 ? `${p.nb_taches_en_retard} tâche(s)` : '') +
                (p.nb_taches_en_retard > 0 && p.nb_jalons_en_retard > 0 ? ' et ' : '') +
                (p.nb_jalons_en_retard > 0 ? `${p.nb_jalons_en_retard} jalon(s)` : '') +
                ' en retard'
              }>⚠️</span>
            ) : sous ? null : <span style={{ color: '#e2e8f0' }}>—</span>}
          </td>
          <td style={{ ...cellule, textAlign: 'center' }}>
            <span onClick={e => { e.stopPropagation(); toggleFavori(p.id, favoris.includes(p.id)); }} style={{ cursor: 'pointer', fontSize: '16px' }}>
              {favoris.includes(p.id) ? '⭐' : '☆'}
            </span>
          </td>
        </tr>
        );
      })}
    </tbody>
  </table>
  );
};

interface AdminModalProps { token: string | null; onClose: () => void; }
const AdminGeneraleModal: React.FC<AdminModalProps> = ({ token, onClose }) => {
  const [scoringConfig, setScoringConfig] = useState<any[]>([]);
  const [docTypes, setDocTypes] = useState<any[]>([]);
  const [tab, setTab] = useState('scoring');
  const [loading, setLoading] = useState(true);

  const [pmoUsers, setPmoUsers] = useState<any[]>([]);
  const pmoAd = useADSearch(token);
  const [expandedPmo, setExpandedPmo] = useState<string | null>(null);
  const [pmoAssignments, setPmoAssignments] = useState<any[]>([]);
  const [orgUnits, setOrgUnits] = useState<{ directions: any[]; services: any[]; secteurs: any[] }>({ directions: [], services: [], secteurs: [] });
  const [selectedOrgType, setSelectedOrgType] = useState<'service' | 'secteur' | 'direction'>('service');
  const [selectedOrgCode, setSelectedOrgCode] = useState('');
  const [savingAssign, setSavingAssign] = useState(false);
  const [loadingAssign, setLoadingAssign] = useState(false);

  const [chefsProjets, setChefsProjets] = useState<any[]>([]);
  const cpAd = useADSearch(token);
  const [expandedCp, setExpandedCp] = useState<string | null>(null);
  const [cpSelectedService, setCpSelectedService] = useState('');
  const [cpSaving, setCpSaving] = useState(false);

  const loadPmos = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/pmo/list', { headers: { Authorization: `Bearer ${token}` } });
      const data = await r.json();
      if (Array.isArray(data)) setPmoUsers(data);
    } catch (e) { console.error('Erreur chargement PMO:', e); }
  }, [token]);

  const loadOrgUnits = useCallback(async () => {
    try {
      const r = await fetch('/api/projets/pmo/org-units', { headers: { Authorization: `Bearer ${token}` } });
      const data = await r.json();
      if (data?.directions) setOrgUnits(data);
    } catch {}
  }, [token]);

  const loadChefsProjets = useCallback(async () => {
    try {
      const r = await fetch('/api/projets/admin/chefs-projets', { headers: { Authorization: `Bearer ${token}` } });
      const data = await r.json();
      if (Array.isArray(data)) setChefsProjets(data);
    } catch {}
  }, [token]);

  const loadPmoAssignments = useCallback(async (username: string) => {
    setLoadingAssign(true);
    try {
      const r = await fetch(`/api/projets/pmo/agents?pmo_username=${encodeURIComponent(username)}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await r.json();
      if (Array.isArray(data)) setPmoAssignments(data);
    } catch {}
    setLoadingAssign(false);
  }, [token]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      fetch('/api/projets/admin/scoring-config', { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.json()).then(d => { if (Array.isArray(d)) setScoringConfig(d); }).catch(() => {}),
      fetch('/api/projets/admin/types-documentaires', { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.json()).then(d => { if (Array.isArray(d)) setDocTypes(d); }).catch(() => {}),
      loadPmos(),
      loadOrgUnits(),
      loadChefsProjets(),
    ]).finally(() => setLoading(false));
  }, [token, loadPmos, loadOrgUnits, loadChefsProjets]);

  const saveScoring = async () => {
    await fetch('/api/projets/admin/scoring-config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ criteres: scoringConfig })
    });
  };
  const saveDocTypes = async () => {
    await fetch('/api/projets/admin/types-documentaires', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ types: docTypes })
    });
  };

  const togglePmo = async (username: string, isPmo: boolean) => {
    try {
      await fetch('/api/admin/pmo/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ username, is_pmo: isPmo })
      });
      await loadPmos();
    } catch (e) { console.error('Erreur toggle PMO:', e); }
  };

  const expandPmo = async (username: string) => {
    if (expandedPmo === username) {
      setExpandedPmo(null);
      return;
    }
    setExpandedPmo(username);
    await loadPmoAssignments(username);
  };

  const getOrgLabel = (a: any) => {
    if (a.service_code) {
      const s = orgUnits.services.find(x => x.code === a.service_code);
      return `Service : ${s?.label || a.service_code}`;
    }
    if (a.secteur_code) {
      const s = orgUnits.secteurs.find(x => x.code === a.secteur_code);
      return `Secteur : ${s?.label || a.secteur_code}`;
    }
    if (a.direction_code) {
      const d = orgUnits.directions.find(x => x.code === a.direction_code);
      return `Direction : ${d?.label || a.direction_code}`;
    }
    return '—';
  };

  const addOrgAssignment = async () => {
    if (!selectedOrgCode || !expandedPmo) return;
    setSavingAssign(true);
    try {
      const body: any = {};
      if (selectedOrgType === 'service') body.service_code = selectedOrgCode;
      else if (selectedOrgType === 'secteur') body.secteur_code = selectedOrgCode;
      else body.direction_code = selectedOrgCode;
      await fetch(`/api/projets/pmo/agents?pmo_username=${encodeURIComponent(expandedPmo)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      });
      setSelectedOrgCode('');
      await loadPmoAssignments(expandedPmo);
    } catch {} finally { setSavingAssign(false); }
  };

  const removeAssignment = async (id: number) => {
    if (!expandedPmo) return;
    await fetch(`/api/projets/pmo/agents/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    await loadPmoAssignments(expandedPmo);
  };

  const registerCp = async (username: string) => {
    setCpSaving(true);
    try {
      await fetch('/api/projets/admin/chefs-projets/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ chef_projet_username: username })
      });
      await loadChefsProjets();
    } catch {} finally { setCpSaving(false); }
  };

  const addCpService = async (chefUsername: string) => {
    if (!cpSelectedService) return;
    setCpSaving(true);
    try {
      await fetch('/api/projets/admin/chefs-projets/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ chef_projet_username: chefUsername, service_code: cpSelectedService })
      });
      setCpSelectedService('');
      await loadChefsProjets();
    } catch {} finally { setCpSaving(false); }
  };

  const removeCpService = async (id: number) => {
    await fetch(`/api/projets/admin/chefs-projets/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    await loadChefsProjets();
  };

  const orgAssignments = pmoAssignments.filter(a => a.service_code || a.secteur_code || a.direction_code);
  const orgOptions = selectedOrgType === 'service' ? orgUnits.services
    : selectedOrgType === 'secteur' ? orgUnits.secteurs
    : orgUnits.directions;

  if (loading) return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ background: 'white', borderRadius: '16px', width: '90%', maxWidth: '700px', maxHeight: '90vh', overflow: 'auto', padding: '40px', textAlign: 'center', color: '#94a3b8' }}>Chargement...</div>
    </div>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
      <div style={{ background: 'white', borderRadius: '16px', width: '95%', maxWidth: '800px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 25px 50px rgba(0,0,0,0.2)' }}>
        <div style={{ padding: '18px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '800', color: '#1e293b' }}>⚙️ Administration générale</h2>
          <button onClick={onClose} style={{ background: '#f1f5f9', border: 'none', cursor: 'pointer', width: '32px', height: '32px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>
          </button>
        </div>
        <div style={{ display: 'flex', gap: '2px', borderBottom: '2px solid #e2e8f0', padding: '0 24px' }}>
          {[
            { key: 'scoring', label: '📊 Scoring' },
            { key: 'docTypes', label: '📄 Types docs' },
            { key: 'pmo', label: '👥 PMO' },
            { key: 'chefs', label: '👤 Chefs de projet' }
          ].map(t => (
            <button key={t.key} onClick={() => setTab(t.key)} style={{
              padding: '10px 18px', border: 'none', borderBottom: tab === t.key ? '2px solid #2563eb' : '2px solid transparent',
              background: tab === t.key ? '#eff6ff' : 'transparent', cursor: 'pointer', fontWeight: tab === t.key ? '700' : '500',
              color: tab === t.key ? '#2563eb' : '#64748b', fontSize: '13px', marginBottom: '-2px'
            }}>{t.label}</button>
          ))}
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
          {tab === 'scoring' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
                <button onClick={saveScoring} style={{ padding: '7px 16px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: '600', fontSize: '13px' }}>💾 Enregistrer</button>
              </div>
              {scoringConfig.map((c: any, i: number) => (
                <div key={c.critere} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
                  <span style={{ minWidth: '180px', fontSize: '13px', color: '#1e293b', fontWeight: '500' }}>{c.label}</span>
                  <input value={c.poids} onChange={e => { const n = [...scoringConfig]; n[i] = { ...n[i], poids: parseInt(e.target.value) || 0 }; setScoringConfig(n); }}
                    type="number" min="0" max="100" style={{ width: '60px', padding: '5px 8px', borderRadius: '4px', border: '1px solid #e2e8f0', fontSize: '13px', textAlign: 'center' }} />
                  <span style={{ fontSize: '12px', color: '#94a3b8' }}>%</span>
                  <label style={{ marginLeft: 'auto', fontSize: '12px', color: '#64748b', cursor: 'pointer' }}>
                    <input type="checkbox" checked={c.actif} onChange={e => { const n = [...scoringConfig]; n[i] = { ...n[i], actif: e.target.checked ? 1 : 0 }; setScoringConfig(n); }} /> Actif
                  </label>
                </div>
              ))}
              <div style={{ marginTop: '12px', padding: '10px 14px', background: '#f8fafc', borderRadius: '8px', fontSize: '12px', color: '#64748b' }}>
                Total : {scoringConfig.reduce((s: number, c: any) => s + (c.poids || 0), 0)}/100
              </div>
            </div>
          )}
          {tab === 'docTypes' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
                <button onClick={saveDocTypes} style={{ padding: '7px 16px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: '600', fontSize: '13px' }}>💾 Enregistrer</button>
              </div>
              {docTypes.map((t: any, i: number) => (
                <div key={t.code} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
                  <span style={{ minWidth: '120px', fontSize: '12px', color: '#94a3b8' }}>{t.code}</span>
                  <input value={t.label} onChange={e => { const n = [...docTypes]; n[i] = { ...n[i], label: e.target.value }; setDocTypes(n); }} style={{ flex: 1, padding: '5px 8px', borderRadius: '4px', border: '1px solid #e2e8f0', fontSize: '13px' }} />
                  <label style={{ fontSize: '12px', color: '#64748b', cursor: 'pointer' }}>
                    <input type="checkbox" checked={t.obligatoire} onChange={e => { const n = [...docTypes]; n[i] = { ...n[i], obligatoire: e.target.checked ? 1 : 0 }; setDocTypes(n); }} /> Obligatoire
                  </label>
                </div>
              ))}
            </div>
          )}
          {tab === 'pmo' && (
            <div>
              <div style={{ marginBottom: '16px', position: 'relative' }}>
                <input value={pmoAd.query} onChange={e => pmoAd.setQuery(e.target.value)} placeholder="Rechercher un utilisateur AD à désigner PMO..."
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', outline: 'none', boxSizing: 'border-box' }} />
                {pmoAd.searching && <span style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', fontSize: '12px', color: '#94a3b8' }}>...</span>}
                {pmoAd.results.length > 0 && (
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', marginTop: '4px', zIndex: 10, maxHeight: '200px', overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                    {pmoAd.results.map((u: any) => (
                      <div key={u.username} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                        <div>
                          <span style={{ fontSize: '13px', color: '#1e293b' }}>{u.displayName || u.username}</span>
                          <div style={{ fontSize: '11px', color: '#94a3b8' }}>{u.email}{u.service ? ` — ${u.service}` : ''}</div>
                        </div>
                        <button onClick={() => togglePmo(u.username, true)} style={{ padding: '4px 10px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '11px' }}>Désigner PMO</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ fontSize: '13px', fontWeight: '700', color: '#64748b', marginBottom: '8px', textTransform: 'uppercase' }}>PMO ({pmoUsers.length})</div>
              {pmoUsers.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: '13px' }}>Aucun PMO désigné.</p>
              ) : pmoUsers.map((u: any) => (
                <div key={u.id} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', marginBottom: '8px', overflow: 'hidden' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: expandedPmo === u.username ? '#f8fafc' : 'white', cursor: 'pointer' }}
                    onClick={() => expandPmo(u.username)}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#94a3b8', transition: 'transform 0.15s', transform: expandedPmo === u.username ? 'rotate(90deg)' : 'none' }}>▶</span>
                      <span style={{ fontSize: '14px', fontWeight: '600', color: '#1e293b' }}>{u.username}</span>
                      <span style={{ fontSize: '11px', color: '#64748b' }}>{u.displayName || ''}</span>
                    </div>
                    <button onClick={e => { e.stopPropagation(); togglePmo(u.username, false); }}
                      style={{ padding: '4px 10px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '11px' }}>Retirer</button>
                  </div>
                  {expandedPmo === u.username && (
                    <div style={{ padding: '12px 14px 14px 36px', borderTop: '1px solid #e2e8f0', background: '#fafbfc' }}>
                      <OrgUnitTreePicker
                        directions={orgUnits.directions}
                        services={orgUnits.services}
                        secteurs={orgUnits.secteurs}
                        selectedOrgType={selectedOrgType}
                        selectedOrgCode={selectedOrgCode}
                        onChange={(type, code) => { setSelectedOrgType(type); setSelectedOrgCode(code); }}
                        disabled={savingAssign}
                      />
                      <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end' }}>
                        <button onClick={addOrgAssignment} disabled={!selectedOrgCode || savingAssign}
                          style={{ padding: '7px 14px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '12px', opacity: !selectedOrgCode ? 0.5 : 1, whiteSpace: 'nowrap' }}>Ajouter</button>
                      </div>
                      <div style={{ fontSize: '12px', fontWeight: '700', color: '#64748b', marginBottom: '6px' }}>Services / Directions attribués</div>
                      {loadingAssign ? (
                        <p style={{ color: '#94a3b8', fontSize: '12px' }}>Chargement...</p>
                      ) : orgAssignments.length === 0 ? (
                        <p style={{ color: '#94a3b8', fontSize: '12px' }}>Aucune unité organisationnelle.</p>
                      ) : orgAssignments.map((a: any) => (
                        <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', borderRadius: '6px', background: 'white', border: '1px solid #e2e8f0', marginBottom: '4px' }}>
                          <span style={{ fontSize: '12px', color: '#1e293b' }}>{getOrgLabel(a)}</span>
                          <button onClick={() => removeAssignment(a.id)}
                            style={{ padding: '3px 8px', background: '#fee2e2', color: '#b91c1c', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: '600', fontSize: '10px' }}>Retirer</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {tab === 'chefs' && (
            <div>
              <div style={{ marginBottom: '16px', position: 'relative' }}>
                <input value={cpAd.query} onChange={e => cpAd.setQuery(e.target.value)} placeholder="Rechercher un utilisateur AD..."
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', outline: 'none', boxSizing: 'border-box' }} />
                {cpAd.searching && <span style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', fontSize: '12px', color: '#94a3b8' }}>...</span>}
                {cpAd.results.length > 0 && (
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', marginTop: '4px', zIndex: 10, maxHeight: '200px', overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                    {cpAd.results.map((u: any) => {
                      const already = chefsProjets.some(c => c.chef_projet_username.toLowerCase() === u.username.toLowerCase());
                      return (
                        <div key={u.username} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                          <div>
                            <span style={{ fontSize: '13px', color: '#1e293b' }}>{u.displayName || u.username}</span>
                            <div style={{ fontSize: '11px', color: '#94a3b8' }}>{u.email}{u.service ? ` — ${u.service}` : ''}</div>
                          </div>
                          {!already && (
                            <button onClick={async () => {
                              await registerCp(u.username);
                              cpAd.setQuery(''); cpAd.clearResults();
                            }} disabled={cpSaving} style={{ padding: '4px 10px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '11px', opacity: cpSaving ? 0.5 : 1 }}>Ajouter</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div style={{ fontSize: '13px', fontWeight: '700', color: '#64748b', marginBottom: '8px', textTransform: 'uppercase' }}>Chefs de projet ({chefsProjets.length})</div>
              {chefsProjets.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: '13px' }}>Aucun chef de projet enregistré.</p>
              ) : chefsProjets.map((c: any) => (
                <div key={c.chef_projet_username} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', marginBottom: '8px', overflow: 'hidden' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: expandedCp === c.chef_projet_username ? '#f8fafc' : 'white', cursor: 'pointer' }}
                    onClick={() => setExpandedCp(expandedCp === c.chef_projet_username ? null : c.chef_projet_username)}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#94a3b8', transition: 'transform 0.15s', transform: expandedCp === c.chef_projet_username ? 'rotate(90deg)' : 'none' }}>▶</span>
                      <span style={{ fontSize: '14px', fontWeight: '600', color: '#1e293b' }}>{c.chef_projet_username}</span>
                      <span style={{ fontSize: '11px', color: '#64748b' }}>{c.displayName || ''}</span>
                    </div>
                  </div>
                  {expandedCp === c.chef_projet_username && (
                    <div style={{ padding: '12px 14px 14px 36px', borderTop: '1px solid #e2e8f0', background: '#fafbfc' }}>
                      <OrgUnitTreePicker
                        directions={orgUnits.directions}
                        services={orgUnits.services}
                        secteurs={orgUnits.secteurs}
                        selectedOrgType="service"
                        selectedOrgCode={cpSelectedService}
                        onChange={(_type, code) => setCpSelectedService(code)}
                        disabled={cpSaving}
                        showTypeTabs={false}
                      />
                      <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end' }}>
                        <button onClick={() => addCpService(c.chef_projet_username)} disabled={!cpSelectedService || cpSaving}
                          style={{ padding: '7px 14px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '12px', opacity: !cpSelectedService ? 0.5 : 1, whiteSpace: 'nowrap' }}>Ajouter</button>
                      </div>
                      <div style={{ fontSize: '12px', fontWeight: '700', color: '#64748b', marginBottom: '6px' }}>Services ({c.services.length})</div>
                      {c.services.length === 0 ? (
                        <p style={{ color: '#94a3b8', fontSize: '12px' }}>Aucun service assigné.</p>
                      ) : c.services.map((s: any) => {
                        const svcLabel = orgUnits.services.find((x: any) => x.code === s.service_code)?.label || s.service_code;
                        return (
                          <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', borderRadius: '6px', background: 'white', border: '1px solid #e2e8f0', marginBottom: '4px' }}>
                            <span style={{ fontSize: '12px', color: '#1e293b' }}>{svcLabel}</span>
                            <button onClick={() => removeCpService(s.id)}
                              style={{ padding: '3px 8px', background: '#fee2e2', color: '#b91c1c', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: '600', fontSize: '10px' }}>Retirer</button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface GestionPmoModalProps { token: string | null; onClose: () => void; }
const GestionPmoModal: React.FC<GestionPmoModalProps> = ({ token, onClose }) => {
  const [pmoUsers, setPmoUsers] = useState<any[]>([]);
  const ad = useADSearch(token);
  const [loading, setLoading] = useState(true);

  const fetchPmos = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/pmo/list', { headers: { Authorization: `Bearer ${token}` } });
      const data = await r.json();
      if (Array.isArray(data)) setPmoUsers(data);
    } catch (e) {
      console.error('Erreur chargement PMO:', e);
    }
  }, [token]);

  useEffect(() => {
    setLoading(true);
    fetchPmos().finally(() => setLoading(false));
  }, [fetchPmos]);

  const togglePmo = async (username: string, isPmo: boolean) => {
    try {
      await fetch('/api/admin/pmo/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ username, is_pmo: isPmo })
      });
      await fetchPmos();
    } catch (e) {
      console.error('Erreur toggle PMO:', e);
    }
  };

  if (loading) return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ background: 'white', borderRadius: '16px', width: '90%', maxWidth: '500px', maxHeight: '90vh', overflow: 'auto', padding: '40px', textAlign: 'center', color: '#94a3b8' }}>Chargement...</div>
    </div>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
      <div style={{ background: 'white', borderRadius: '16px', width: '95%', maxWidth: '500px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 25px 50px rgba(0,0,0,0.2)' }}>
        <div style={{ padding: '18px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '800', color: '#1e293b' }}>👥 Gestion des PMO</h2>
          <button onClick={onClose} style={{ background: '#f1f5f9', border: 'none', cursor: 'pointer', width: '32px', height: '32px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>
          </button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
          <div style={{ marginBottom: '16px', position: 'relative' }}>
            <input value={ad.query} onChange={e => ad.setQuery(e.target.value)} placeholder="Rechercher un utilisateur AD..." style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', background: 'white', outline: 'none', boxSizing: 'border-box' }} />
            {ad.searching && <span style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', fontSize: '12px', color: '#94a3b8' }}>...</span>}
            {ad.results.length > 0 && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', marginTop: '4px', zIndex: 10, maxHeight: '200px', overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                {ad.results.map((u: any) => (
                  <div key={u.username} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                    <div>
                      <span style={{ fontSize: '13px', color: '#1e293b' }}>{u.displayName || u.username}</span>
                      <div style={{ fontSize: '11px', color: '#94a3b8' }}>{u.email}{u.service ? ` — ${u.service}` : ''}</div>
                    </div>
                    <button onClick={() => togglePmo(u.username, true)} style={{ padding: '4px 10px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '11px' }}>Désigner PMO</button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ fontSize: '13px', fontWeight: '700', color: '#64748b', marginBottom: '8px', textTransform: 'uppercase' }}>PMO actuels ({pmoUsers.length})</div>
          {pmoUsers.length === 0 ? (
            <p style={{ color: '#94a3b8', fontSize: '13px' }}>Aucun PMO désigné.</p>
          ) : (
            pmoUsers.map((u: any) => (
              <div key={u.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                <span style={{ fontSize: '13px', color: '#1e293b' }}>{u.username}</span>
                <button onClick={() => togglePmo(u.username, false)} style={{ padding: '4px 10px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '11px' }}>Retirer</button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

interface MesAgentsModalProps { token: string | null; onClose: () => void; }
const MesAgentsModal: React.FC<MesAgentsModalProps> = ({ token, onClose }) => {
  const [assignments, setAssignments] = useState<any[]>([]);
  const [orgUnits, setOrgUnits] = useState<{ directions: any[]; services: any[]; secteurs: any[] }>({ directions: [], services: [], secteurs: [] });
  const [tab, setTab] = useState<'direct' | 'org'>('direct');
  const agentAd = useADSearch(token);
  const [selectedOrgType, setSelectedOrgType] = useState<'service' | 'secteur' | 'direction'>('service');
  const [selectedOrgCode, setSelectedOrgCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([
      fetch('/api/projets/pmo/agents', { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.json()).then(d => { if (Array.isArray(d)) setAssignments(d); }).catch(() => {}),
      fetch('/api/projets/pmo/org-units', { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.json()).then(d => { if (d?.directions) setOrgUnits(d); }).catch(() => {})
    ]);
    setLoading(false);
  }, [token]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const addDirect = async (username: string) => {
    setSaving(true);
    try {
      await fetch('/api/projets/pmo/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ agent_username: username })
      });
      agentAd.setQuery(''); agentAd.clearResults();
      await fetchAll();
    } catch {} finally { setSaving(false); }
  };

  const addOrg = async () => {
    if (!selectedOrgCode) return;
    setSaving(true);
    try {
      const body: any = {};
      if (selectedOrgType === 'service') body.service_code = selectedOrgCode;
      else if (selectedOrgType === 'secteur') body.secteur_code = selectedOrgCode;
      else body.direction_code = selectedOrgCode;
      await fetch('/api/projets/pmo/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      });
      setSelectedOrgCode('');
      await fetchAll();
    } catch {} finally { setSaving(false); }
  };

  const remove = async (id: number) => {
    await fetch(`/api/projets/pmo/agents/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    await fetchAll();
  };

  const directAssignments = assignments.filter(a => a.agent_username && !a.service_code && !a.secteur_code && !a.direction_code);
  const orgAssignments = assignments.filter(a => a.service_code || a.secteur_code || a.direction_code);

  const getOrgLabel = (a: any) => {
    if (a.service_code) {
      const s = orgUnits.services.find(x => x.code === a.service_code);
      return `Service : ${s?.label || a.service_code}`;
    }
    if (a.secteur_code) {
      const s = orgUnits.secteurs.find(x => x.code === a.secteur_code);
      return `Secteur : ${s?.label || a.secteur_code}`;
    }
    if (a.direction_code) {
      const d = orgUnits.directions.find(x => x.code === a.direction_code);
      return `Direction : ${d?.label || a.direction_code}`;
    }
    return '—';
  };

  const orgOptions = selectedOrgType === 'service' ? orgUnits.services
    : selectedOrgType === 'secteur' ? orgUnits.secteurs
    : orgUnits.directions;

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
      <div style={{ background: 'white', borderRadius: '16px', width: '95%', maxWidth: '600px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 25px 50px rgba(0,0,0,0.2)' }}>
        <div style={{ padding: '18px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '800', color: '#1e293b' }}>🧑‍🤝‍🧑 Mes agents</h2>
          <button onClick={onClose} style={{ background: '#f1f5f9', border: 'none', cursor: 'pointer', width: '32px', height: '32px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>
          </button>
        </div>
        <div style={{ display: 'flex', gap: '2px', borderBottom: '2px solid #e2e8f0', padding: '0 24px' }}>
          {[['direct', '👤 Agents directs'], ['org', '🏢 Unités org.']].map(([k, l]) => (
            <button key={k} onClick={() => setTab(k as 'direct' | 'org')} style={{
              padding: '10px 18px', border: 'none', borderBottom: tab === k ? '2px solid #2563eb' : '2px solid transparent',
              background: tab === k ? '#eff6ff' : 'transparent', cursor: 'pointer', fontWeight: tab === k ? '700' : '500',
              color: tab === k ? '#2563eb' : '#64748b', fontSize: '13px', marginBottom: '-2px'
            }}>{l}</button>
          ))}
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
          {loading ? <p style={{ color: '#94a3b8', textAlign: 'center' }}>Chargement...</p> : (
            <>
              {tab === 'direct' && (
                <>
                  <div style={{ marginBottom: '16px', position: 'relative' }}>
                    <input value={agentAd.query} onChange={e => agentAd.setQuery(e.target.value)} placeholder="Rechercher un agent AD..."
                      style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '14px', outline: 'none', boxSizing: 'border-box' }} />
                    {agentAd.searching && <span style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', fontSize: '12px', color: '#94a3b8' }}>...</span>}
                    {agentAd.results.length > 0 && (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', marginTop: '4px', zIndex: 10, maxHeight: '200px', overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                        {agentAd.results.map((u: any) => (
                          <div key={u.username} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                            <div>
                              <span style={{ fontSize: '13px', color: '#1e293b' }}>{u.displayName || u.username}</span>
                              <div style={{ fontSize: '11px', color: '#94a3b8' }}>{u.email}{u.service ? ` — ${u.service}` : ''}</div>
                            </div>
                            <button onClick={() => addDirect(u.username)} disabled={saving}
                              style={{ padding: '4px 10px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '11px' }}>Ajouter</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: '#64748b', marginBottom: '8px', textTransform: 'uppercase' }}>Agents désignés ({directAssignments.length})</div>
                  {directAssignments.length === 0 ? (
                    <p style={{ color: '#94a3b8', fontSize: '13px' }}>Aucun agent direct.</p>
                  ) : directAssignments.map((a: any) => (
                    <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                      <span style={{ fontSize: '13px', color: '#1e293b' }}>{a.agent_username}</span>
                      <button onClick={() => remove(a.id)} style={{ padding: '4px 10px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '11px' }}>Retirer</button>
                    </div>
                  ))}
                </>
              )}
              {tab === 'org' && (
                <>
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                    <select value={selectedOrgType} onChange={e => { setSelectedOrgType(e.target.value as any); setSelectedOrgCode(''); }}
                      style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '13px', background: 'white' }}>
                      <option value="service">Service</option>
                      <option value="secteur">Secteur</option>
                      <option value="direction">Direction</option>
                    </select>
                    <select value={selectedOrgCode} onChange={e => setSelectedOrgCode(e.target.value)}
                      style={{ flex: 1, padding: '8px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '13px', background: 'white' }}>
                      <option value="">-- Choisir --</option>
                      {orgOptions.map((o: any) => <option key={o.code} value={o.code}>{o.label}</option>)}
                    </select>
                    <button onClick={addOrg} disabled={!selectedOrgCode || saving}
                      style={{ padding: '8px 14px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '13px', opacity: !selectedOrgCode ? 0.5 : 1 }}>Ajouter</button>
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: '#64748b', marginBottom: '8px', textTransform: 'uppercase' }}>Unités assignées ({orgAssignments.length})</div>
                  {orgAssignments.length === 0 ? (
                    <p style={{ color: '#94a3b8', fontSize: '13px' }}>Aucune unité organisationnelle.</p>
                  ) : orgAssignments.map((a: any) => (
                    <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                      <span style={{ fontSize: '13px', color: '#1e293b' }}>{getOrgLabel(a)}</span>
                      <button onClick={() => remove(a.id)} style={{ padding: '4px 10px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '11px' }}>Retirer</button>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================
// SELECTEUR D'UNITÉ ORGANISATIONNELLE EN ARBRE
// ============================================
interface OrgUnitTreePickerProps {
  directions: { code: string; label: string }[];
  services: { code: string; label: string; direction_code: string }[];
  secteurs: { code: string; label: string; service_code: string }[];
  selectedOrgType: 'service' | 'secteur' | 'direction';
  selectedOrgCode: string;
  onChange: (type: 'service' | 'secteur' | 'direction', code: string) => void;
  disabled?: boolean;
  showTypeTabs?: boolean;
}

const OrgUnitTreePicker: React.FC<OrgUnitTreePickerProps> = ({
  directions, services, secteurs,
  selectedOrgType, selectedOrgCode, onChange, disabled, showTypeTabs
}) => {
  const [search, setSearch] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [expandedSvcs, setExpandedSvcs] = useState<Set<string>>(new Set());

  const s = search.toLowerCase().trim();
  const hasSearch = s.length > 0;

  const toggleDir = (code: string) => {
    const next = new Set(expandedDirs);
    if (next.has(code)) next.delete(code); else next.add(code);
    setExpandedDirs(next);
  };
  const toggleSvc = (code: string) => {
    const next = new Set(expandedSvcs);
    if (next.has(code)) next.delete(code); else next.add(code);
    setExpandedSvcs(next);
  };

  const svcsByDir = useMemo(() => {
    const map: Record<string, typeof services> = {};
    for (const svc of services) {
      const dk = svc.direction_code || '';
      if (!map[dk]) map[dk] = [];
      map[dk].push(svc);
    }
    return map;
  }, [services]);

  const sectsBySvc = useMemo(() => {
    const map: Record<string, typeof secteurs> = {};
    for (const sect of secteurs) {
      const sk = sect.service_code || '';
      if (!map[sk]) map[sk] = [];
      map[sk].push(sect);
    }
    return map;
  }, [secteurs]);

  const dirOK = (d: typeof directions[0]) => {
    if (!hasSearch) return true;
    const match = d.label.toLowerCase().includes(s) || d.code.toLowerCase().includes(s);
    if (match) return true;
    const svcs = svcsByDir[d.code] || [];
    return svcs.some(svc =>
      svc.label.toLowerCase().includes(s) || svc.code.toLowerCase().includes(s) ||
      (selectedOrgType === 'secteur' && (sectsBySvc[svc.code] || []).some(sx =>
        sx.label.toLowerCase().includes(s) || sx.code.toLowerCase().includes(s)
      ))
    );
  };

  const svcOK = (svc: typeof services[0]) => {
    if (!hasSearch) return true;
    if (svc.label.toLowerCase().includes(s) || svc.code.toLowerCase().includes(s)) return true;
    if (selectedOrgType === 'secteur') {
      return (sectsBySvc[svc.code] || []).some(sx =>
        sx.label.toLowerCase().includes(s) || sx.code.toLowerCase().includes(s)
      );
    }
    return false;
  };

  const sectOK = (sect: typeof secteurs[0]) => {
    if (!hasSearch) return true;
    return sect.label.toLowerCase().includes(s) || sect.code.toLowerCase().includes(s);
  };

  const tabStyle = (active: boolean) => ({
    padding: '6px 12px', border: 'none', borderBottom: active ? '2px solid #2563eb' : '2px solid transparent',
    background: active ? '#eff6ff' : 'transparent', cursor: 'pointer', fontWeight: active ? '700' : '500',
    color: active ? '#2563eb' : '#64748b', fontSize: '12px', marginBottom: '-2px', flex: 1
  } as React.CSSProperties);

  const selectedStyle = (active: boolean) => ({
    display: 'flex', alignItems: 'center', gap: '6px', padding: '5px 10px', borderRadius: '6px',
    cursor: disabled ? 'default' : 'pointer', fontSize: '12px',
    background: active ? '#dbeafe' : 'transparent',
    color: active ? '#1d4ed8' : '#1e293b',
    fontWeight: active ? '600' : '400',
    border: 'none', width: '100%', textAlign: 'left' as const
  });

  const renderDir = (d: typeof directions[0]) => {
    if (!dirOK(d)) return null;
    const svcs = svcsByDir[d.code] || [];
    const visibleSvcs = svcs.filter(svcOK);
    if (selectedOrgType === 'direction') {
      return (
        <div key={d.code} style={{ marginBottom: '2px' }}>
          <button style={selectedStyle(selectedOrgCode === d.code)} onClick={() => !disabled && onChange('direction', d.code)}>
            <span style={{ fontSize: '14px' }}>📁</span> {d.label}
          </button>
        </div>
      );
    }
    const isExpanded = hasSearch || expandedDirs.has(d.code);
    return (
      <div key={d.code} style={{ marginBottom: '4px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '4px 8px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: '600', color: '#475569', background: '#f8fafc', border: '1px solid #e2e8f0' }}
          onClick={() => toggleDir(d.code)}>
          <span style={{ fontSize: '10px', color: '#94a3b8', transition: 'transform 0.15s', transform: isExpanded ? 'rotate(90deg)' : 'none' }}>▶</span>
          <span style={{ fontSize: '14px' }}>📁</span> {d.label}
        </div>
        {isExpanded && (
          <div style={{ marginLeft: '16px', marginTop: '4px', borderLeft: '2px solid #e2e8f0', paddingLeft: '8px' }}>
            {visibleSvcs.length === 0 && <div style={{ padding: '4px 8px', fontSize: '11px', color: '#94a3b8' }}>Aucun service</div>}
            {visibleSvcs.map(svc => {
              if (selectedOrgType === 'service') {
                return (
                  <div key={svc.code} style={{ marginBottom: '2px' }}>
                    <button style={selectedStyle(selectedOrgCode === svc.code)} onClick={() => !disabled && onChange('service', svc.code)}>
                      <span style={{ fontSize: '12px' }}>📄</span> {svc.label}
                    </button>
                  </div>
                );
              }
              // secteur mode: service is expandable
              const sects = sectsBySvc[svc.code] || [];
              const visibleSects = sects.filter(sectOK);
              const svcExpanded = hasSearch || expandedSvcs.has(svc.code);
              return (
                <div key={svc.code} style={{ marginBottom: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', color: '#64748b' }}
                    onClick={() => toggleSvc(svc.code)}>
                    <span style={{ fontSize: '10px', color: '#94a3b8', transition: 'transform 0.15s', transform: svcExpanded ? 'rotate(90deg)' : 'none' }}>▶</span>
                    <span style={{ fontSize: '12px' }}>📂</span> {svc.label}
                  </div>
                  {svcExpanded && (
                    <div style={{ marginLeft: '16px', borderLeft: '2px solid #e2e8f0', paddingLeft: '8px' }}>
                      {visibleSects.length === 0 && <div style={{ padding: '4px 8px', fontSize: '11px', color: '#94a3b8' }}>Aucun secteur</div>}
                      {visibleSects.map(sect => (
                        <div key={sect.code} style={{ marginBottom: '2px' }}>
                          <button style={selectedStyle(selectedOrgCode === sect.code)} onClick={() => !disabled && onChange('secteur', sect.code)}>
                            <span style={{ fontSize: '12px' }}>🔹</span> {sect.label}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const showTabs = showTypeTabs !== false;
  return (
    <div>
      {showTabs && (
        <div style={{ display: 'flex', gap: '2px', borderBottom: '2px solid #e2e8f0', marginBottom: '8px' }}>
          {(['service', 'secteur', 'direction'] as const).map(t => (
            <button key={t} style={tabStyle(selectedOrgType === t)} onClick={() => !disabled && onChange(t, '')}>
              {t === 'service' ? 'Service' : t === 'secteur' ? 'Secteur' : 'Direction'}
            </button>
          ))}
        </div>
      )}

      {selectedOrgType !== 'direction' && (
        <input value={search} onChange={e => setSearch(e.target.value)}
          placeholder="Rechercher par nom partiel..."
          style={{ width: '100%', padding: '6px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '12px', outline: 'none', boxSizing: 'border-box', marginBottom: '8px' }} />
      )}

      <div style={{ maxHeight: '220px', overflowY: 'auto' }}>
        {selectedOrgType === 'direction' ? (
          directions.length === 0 ? <p style={{ fontSize: '12px', color: '#94a3b8' }}>Aucune direction</p> :
          directions.map(d => (
            <div key={d.code} style={{ marginBottom: '2px' }}>
              <button style={selectedStyle(selectedOrgCode === d.code)} onClick={() => !disabled && onChange('direction', d.code)}>
                <span style={{ fontSize: '14px' }}>📁</span> {d.label}
              </button>
            </div>
          ))
        ) : (
          directions.filter(dirOK).length === 0
            ? <p style={{ fontSize: '12px', color: '#94a3b8' }}>Aucun résultat</p>
            : directions.filter(dirOK).map(renderDir)
        )}
      </div>
    </div>
  );
};

export default PortefeuilleProjets;
