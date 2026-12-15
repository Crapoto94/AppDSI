import React, { useState, Fragment } from 'react';
import axios from 'axios';
import { useAuth } from '../../contexts/AuthContext';
import { formatDate as formatDateParis, formatTime } from '../../utils/datetime';
import UserHoverCard from '../../components/tickets/UserHoverCard';
import AgentPresenceBadge from '../../components/AgentPresenceBadge';
import DsiPresenceBadge from '../../components/DsiPresenceBadge';

// Le \n de « En cours » est volontaire : la pastille est en white-space: pre-line, il donne
// un retour à la ligne après « En cours » — ces deux statuts sont les plus longs et
// faisaient déborder la colonne Statut (voir le badge, plus bas dans le rendu des lignes).
const STATUS_NAMES: Record<number, string> = {
  1: 'Nouveau', 2: 'En cours\n(Attribué)', 3: 'En cours\n(Planifié)',
  4: 'En attente', 5: 'Résolu', 6: 'Clos', 7: 'Clos', 8: 'Rejeté'
};

const STATUS_COLORS: Record<number, string> = {
  1: '#6366f1', 2: '#8b5cf6', 3: '#f59e0b',
  4: '#f97316', 5: '#22c55e', 6: '#64748b', 7: '#64748b', 8: '#ef4444'
};

// priority 2=Basse -> 1 dot, 3=Normale -> 2, 4=Haute -> 3, 5=Tres haute -> 4
const PRIORITY_COLORS: Record<number, string> = {
  2: '#22c55e',
  3: '#f59e0b',
  4: '#f97316',
  5: '#ef4444',
};

const IMPACT_LABELS: Record<number, { icon: string; label: string; color: string }> = {
  2: { icon: '👤', label: '1 utilisateur', color: '#64748b' },
  3: { icon: '👥', label: 'Groupe de travail', color: '#3b82f6' },
  4: { icon: '🏢', label: 'Service / Direction', color: '#6366f1' },
  5: { icon: '🌍', label: 'Global', color: '#ef4444' },
};

// Infobulle de la pastille « Appels » de la liste : combien d'appels ont été tracés sur le
// ticket et qui a été joint en dernier. Colonnes fournies par la requête de liste
// (LEFT JOIN LATERAL sur hub_tickets.ticket_history, action « call_logged »).
function callPillTitle(data: {
  calls_count?: number | string | null;
  last_call_name?: string | null;
  last_call_number?: string | null;
  last_call_at?: string | Date | null;
}): string {
  const n = Number(data.calls_count) || 0;
  if (!n) return 'Aucun appel tracé';
  const name = data.last_call_name ? String(data.last_call_name).trim() : '';
  const number = data.last_call_number ? String(data.last_call_number).trim() : '';
  const qui = name || number ? `dernier : ${[name, number].filter(Boolean).join(' au ')}` : '';
  let quand = '';
  if (data.last_call_at) {
    const d = new Date(data.last_call_at);
    if (!Number.isNaN(d.getTime())) {
      quand = d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    }
  }
  return [`${n} appel${n > 1 ? 's' : ''}`, qui, quand].filter(Boolean).join(' — ');
}

function PriorityDots({ priorityId }: { priorityId: number }) {
  const activeDots = Math.max(0, Math.min(4, (priorityId || 3) - 1));
  const color = PRIORITY_COLORS[priorityId] || '#64748b';
  return (
    <div style={{ display: 'flex', gap: 3, justifyContent: 'center', alignItems: 'center' }}>
      {[1, 2, 3, 4].map(i => (
        <div key={i} style={{
          width: 8, height: 8, borderRadius: '50%',
          background: i <= activeDots ? color : '#e2e8f0',
          transition: 'background 0.15s'
        }} />
      ))}
    </div>
  );
}

// ── Modal de création de groupe ────────────────────────────────────
function GroupModal({ selectedIds, onClose, onCreated }: {
  selectedIds: number[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function create() {
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      await axios.post('/api/tickets/groups', {
        ticket_ids: selectedIds,
        name: name.trim() || undefined,
      }, { headers: { Authorization: `Bearer ${token}` } });
      onCreated();
    } catch (e: any) {
      setError(e.response?.data?.message || 'Erreur lors de la création du groupe');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000
    }}>
      <div style={{
        background: '#fff', borderRadius: 16, padding: 28, width: 440,
        boxShadow: '0 20px 60px rgba(0,0,0,0.2)'
      }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
          <span style={{ fontSize: 22 }}>🔗</span>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
            Grouper {selectedIds.length} tickets
          </h3>
        </div>

        <div style={{
          background: '#f8fafc', borderRadius: 8, padding: 12, marginBottom: 16,
          display: 'flex', flexWrap: 'wrap', gap: 6
        }}>
          {selectedIds.map(id => (
            <span key={id} style={{
              padding: '3px 10px', borderRadius: 20, background: '#e0e7ff',
              color: '#4f46e5', fontSize: 12, fontWeight: 600
            }}>#{id}</span>
          ))}
        </div>

        <div style={{ marginBottom: 20 }}>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
            Nom du groupe <span style={{ fontWeight: 400, color: '#94a3b8' }}>(optionnel)</span>
          </label>
          <input
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder={`Groupe du ${new Date().toLocaleDateString('fr-FR')}`}
            autoFocus
            style={{
              width: '100%', padding: '9px 12px', border: '1.5px solid #e2e8f0',
              borderRadius: 8, fontSize: 14, boxSizing: 'border-box',
              outline: 'none'
            }}
            onKeyDown={e => e.key === 'Enter' && create()}
          />
        </div>

        {error && (
          <div style={{
            background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8,
            padding: '10px 14px', marginBottom: 16, color: '#dc2626', fontSize: 13
          }}>{error}</div>
        )}

        <p style={{ fontSize: 12, color: '#64748b', margin: '0 0 20px' }}>
          ℹ️ Les actions (commentaires, changements de statut, assignations) seront propagées à tous les tickets du groupe.
        </p>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button onClick={onClose}
            style={{ padding: '9px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff', cursor: 'pointer', fontSize: 14 }}>
            Annuler
          </button>
          <button onClick={create} disabled={loading}
            style={{
              padding: '9px 22px', border: 'none', borderRadius: 8, cursor: loading ? 'default' : 'pointer',
              background: '#6366f1', color: '#fff', fontWeight: 600, fontSize: 14,
              opacity: loading ? 0.7 : 1
            }}>
            {loading ? 'Création...' : '🔗 Grouper'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Composant principal ────────────────────────────────────────────
type SortDir = 'asc' | 'desc';

const SORT_FIELDS: Record<string, (t: any) => any> = {
  id:         t => t.id ?? 0,
  title:      t => (t.title || '').toLowerCase(),
  status:     t => t.status?.id ?? 99,
  priority:   t => t.priority?.id ?? 0,
  impact:     t => t.impact?.id ?? 0,
  type:       t => String(t.type || ''),
  comments:   t => t.followups_count ?? 0,
  tasks:      t => t.tasks_count ?? 0,
  observers:  t => t.observer_count ?? 0,
  active:     t => t.active_days ?? -1,
  requester:  t => (t.requester_name || '').toLowerCase(),
  technician: t => (t.assignee_group_name || t.technician_name || 'zzz').toLowerCase(),
  date:        t => t.date_creation || '',
  date_solved: t => t.date_solved || '',
  date_closed: t => t.date_closed || '',
};

export default function TicketList({
  tickets,
  loading,
  onRefresh,
  sortKey,
  sortDir,
  onSort,
  categories = [],
  activeCategory,
  activeSubcategory,
  onCategoryFilter,
  activeFilter,
  }: {
  tickets: any[];
  loading: boolean;
  onRefresh?: () => void;
  sortKey?: string;
  sortDir?: 'asc' | 'desc';
  onSort?: (key: string, dir: 'asc' | 'desc') => void;
  categories?: any[];
  activeCategory?: number | null;
  activeSubcategory?: number | null;
  onCategoryFilter?: (categoryId: number | null, subcategoryId: number | null) => void;
  activeFilter?: string | null;
}) {
  const { user } = useAuth();
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const localSortKey = sortKey ?? null;
  const localSortDir = sortDir ?? 'asc' as SortDir;

  const isSupervisor = ['superviseur', 'supervisor', 'admin', 'superadmin'].includes(user?.role?.toLowerCase() || '');

  // Ne pas remplacer la table par "Chargement..." → overlay subtil pour éviter le "tremblement"
  const showLoadingOverlay = loading && tickets.length > 0;

  function toggleSelect(id: number, e: React.MouseEvent) {
    e.stopPropagation();
    const s = new Set(selectedIds);
    s.has(id) ? s.delete(id) : s.add(id);
    setSelectedIds(s);
  }

  function toggleAll() {
    if (selectedIds.size === tickets.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(tickets.map(t => t.id)));
    }
  }

  function afterGroupCreated() {
    setShowGroupModal(false);
    setSelectedIds(new Set());
    if (onRefresh) onRefresh();
    else window.location.reload();
  }

  async function handleBulkDelete() {
    setDeleting(true);
    try {
      const token = localStorage.getItem('token');
      await axios.delete('/api/tickets/bulk', {
        data: { ticket_ids: Array.from(selectedIds) },
        headers: { Authorization: `Bearer ${token}` }
      });
      setSelectedIds(new Set());
      setShowDeleteConfirm(false);
      if (onRefresh) onRefresh();
      else window.location.reload();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de la suppression');
    } finally {
      setDeleting(false);
    }
  }

  function handleSort(key: string) {
    if (onSort) {
      // Si onSort est fourni, l'utiliser pour le tri serveur
      if (localSortKey === key) {
        onSort(key, localSortDir === 'asc' ? 'desc' : 'asc');
      } else {
        onSort(key, 'asc');
      }
    }
  }

  // Utiliser les tickets reçus (supposément déjà triés par le serveur)
  const filteredTickets = tickets.filter(t => String(t.type) !== '3' || activeFilter === 'problems' || t.linked_tickets?.length > 0);

  // ── Construire les relations parent-enfant pour affichage groupé ──
  const childIds = new Set<number>();
  const parentChildren = new Map<number, any[]>();

  // Chaque groupe (bundle) : chef = ticket le plus récemment créé (date_creation max)
  const bundleFirstTicket = new Map<number, number>();

  filteredTickets.forEach(t => {
    // Problème : afficher les tickets liés
    if (t.linked_tickets?.length > 0) {
      parentChildren.set(t.id, t.linked_tickets);
      t.linked_tickets.forEach((c: any) => childIds.add(c.ticket_id));
    }

    // Groupe (bundle) : le chef est le ticket créé le plus récemment
    if (t.bundle?.members?.length > 0) {
      const allInGroup = [
        { id: t.id, date_creation: t.date_creation },
        ...t.bundle.members.map((m: any) => ({ id: m.ticket_id, date_creation: m.date_creation }))
      ];
      const chefId = allInGroup.reduce((best, cur) =>
        new Date(cur.date_creation) > new Date(best.date_creation) ? cur : best
      ).id;
      bundleFirstTicket.set(t.bundle.id, chefId);
    }
  });

  // Marquer comme enfant les membres non-premiers de chaque groupe,
  // seulement si le ticket "premier" est aussi présent dans les résultats filtrés.
  // Si le premier est absent (filtré ou sur une autre page), le membre s'affiche en standalone.
  const filteredIdSet = new Set(filteredTickets.map(t => t.id));
  filteredTickets.forEach(t => {
    if (t.bundle?.members?.length > 0) {
      const firstId = bundleFirstTicket.get(t.bundle.id);
      if (firstId && t.id !== firstId && filteredIdSet.has(firstId)) {
        childIds.add(t.id);
      }
    }
  });

  // Associer les membres du groupe au premier ticket
  filteredTickets.forEach(t => {
    if (t.bundle?.members?.length > 0) {
      const firstId = bundleFirstTicket.get(t.bundle.id);
      if (firstId && t.id === firstId) {
        parentChildren.set(t.id, t.bundle.members);
      }
    }
  });

  // Filtrer les tickets enfants du rendu principal
  const sortedTickets = filteredTickets.filter(t => !childIds.has(t.id));

  const allSelected = tickets.length > 0 && selectedIds.size === tickets.length;
  const someSelected = selectedIds.size > 0 && !allSelected;

  return (
    <>
      <style>{`
        @keyframes livePulseRow { 0%,100%{opacity:1;box-shadow:0 0 0 0 rgba(34,197,94,0.4)} 50%{opacity:0.85;box-shadow:0 0 0 3px rgba(34,197,94,0)} }
        @keyframes loadingShimmer { 0%{background-position:200% 0} 100%{background-position:-200% 0} }
      `}</style>
      <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #e2e8f0', overflowX: 'auto', position: 'relative' }}>
        {(!loading || tickets.length > 0) ? (
        <>
        {showLoadingOverlay && (
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, zIndex: 10, background: 'linear-gradient(90deg, #6366f1, #a78bfa, #6366f1)', backgroundSize: '200% 100%', animation: 'loadingShimmer 1.2s ease infinite', borderRadius: '12px 12px 0 0' }} />
        )}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, minWidth: 1200 }}>
          <thead>
            <tr style={{ borderBottom: '2px solid #e2e8f0', background: '#f8fafc' }}>
              <th style={thStyle}>
                <input
                  type="checkbox"
                  checked={allSelected}
                  ref={el => { if (el) el.indeterminate = someSelected; }}
                  onChange={toggleAll}
                  style={{ cursor: 'pointer' }}
                />
              </th>
              {([
                { key: 'id',         label: '#',          align: 'center' },
                { key: 'title',      label: 'Titre',      align: 'left'   },
                { key: 'status',     label: 'Statut',     align: 'center' },
                { key: 'priority',   label: 'Priorité',   align: 'center' },
                { key: 'impact',     label: 'Impact',     align: 'center' },
                { key: 'software',   label: 'Logiciel',   align: 'center' },
                { key: 'type',       label: 'Type',       align: 'center' },
                { key: 'indicators', label: 'Indicateurs', align: 'center' },
                { key: 'requester',  label: 'Demandeur',  align: 'left'   },
                { key: 'source',     label: 'Source',     align: 'center' },
                { key: 'technician', label: 'Technicien', align: 'left'   },
                { key: 'date',       label: 'Créé',      align: 'center' },
                { key: 'date_solved', label: 'Résolu',     align: 'center' },
                { key: 'date_closed', label: 'Fermé',      align: 'center' },
              ] as const).map(col => {
                const active = localSortKey === col.key;
                const icon = active ? (localSortDir === 'asc' ? ' ↑' : ' ↓') : '';
                return (
                  <th
                    key={col.key}
                    onClick={() => handleSort(col.key)}
                    style={{
                      ...thStyle,
                      textAlign: col.align,
                      cursor: 'pointer',
                      userSelect: 'none',
                      color: active ? '#6366f1' : '#64748b',
                      background: active ? '#f0f0ff' : undefined,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {col.label}{icon}
                    {!active && <span style={{ color: '#cbd5e1', marginLeft: 2, fontSize: 10 }}>⇅</span>}
                  </th>
                );
              })}
            </tr>
          </thead>
          {sortedTickets.length === 0 && (
            <tbody><tr><td colSpan={15} style={{ textAlign: 'center', padding: 40, color: '#94a3b8' }}>Aucun ticket trouvé</td></tr></tbody>
          )}
          <tbody>
          {(() => {
            // Construire la liste d'affichage avec métadonnées de groupe
            const displayRows: Array<{
              kind: 'parent' | 'child';
              data: any;
              parentId?: number;
              isGroup: boolean;
              isFirstInGroup?: boolean;
              isLastInGroup?: boolean;
            }> = [];

            sortedTickets.forEach(t => {
              const children = parentChildren.get(t.id) || [];
              const isGroup = children.length > 0;
              displayRows.push({
                kind: 'parent',
                data: t,
                isGroup,
                isFirstInGroup: isGroup,
                isLastInGroup: !isGroup,
              });
              children.forEach((c: any, i: number) => {
                displayRows.push({
                  kind: 'child',
                  data: c,
                  parentId: t.id,
                  isGroup: true,
                  isFirstInGroup: false,
                  isLastInGroup: i === children.length - 1,
                });
              });
            });

            // Marquer les isFirstInGroup/isLastInGroup pour les parents sans enfants
            displayRows.forEach((r, i) => {
              if (!r.isGroup) {
                r.isFirstInGroup = true;
                r.isLastInGroup = true;
              }
            });

            return displayRows.map((row, idx) => {
              const { kind, data, parentId, isGroup, isFirstInGroup, isLastInGroup } = row;
              const isChild = kind === 'child';
              const isSelected = selectedIds.has(data.id);
              const hasProblem = String(data.type) === '3' || !!data.bundle?.problem_ticket_id;

              // Normaliser les champs pour les lignes enfants (données JSON simplifiées)
              const sId = isChild ? (typeof data.status === 'object' ? data.status?.id : data.status) : data.status?.id;
              const pId = isChild ? (typeof data.priority === 'object' ? data.priority?.id : data.priority) : data.priority?.id;
              const iId = isChild ? (typeof data.impact === 'object' ? data.impact?.id : data.impact) : data.impact?.id;

              const BORDER_COLOR = '#c7d2fe';
              const rowStyle: React.CSSProperties = {
                borderTop: isFirstInGroup && isGroup ? `2px solid ${BORDER_COLOR}` : undefined,
                borderBottom: isLastInGroup && isGroup ? `2px solid ${BORDER_COLOR}` : (isChild ? '1px solid #e0e7ff' : '1px solid #f1f5f9'),
                borderLeft: isGroup ? `2px solid ${BORDER_COLOR}` : undefined,
                borderRight: isGroup ? `2px solid ${BORDER_COLOR}` : undefined,
                cursor: 'pointer',
                background: isSelected ? '#eef2ff' : isChild ? '#f8faff' : hasProblem ? '#ede9fe' : data.is_live ? '#f0fdf4' : (data.is_vip && data.is_elu) ? '#dcfce7' : data.is_vip ? '#fef9c3' : undefined,
                transition: 'background 0.1s',
              };

              return (
                <Fragment key={isChild ? `child-${parentId}-${data.ticket_id}` : data.id}>
                  {/* Espacement avant un groupe */}
                  {isFirstInGroup && isGroup && (
                    <tr style={{ background: 'transparent' }}>
                      <td colSpan={15} style={{ padding: 0, borderBottom: 'none', height: 6 }} />
                    </tr>
                  )}
                  {/* En-tête du groupe */}
                  {isFirstInGroup && isGroup && (
                    <tr style={{ background: 'transparent' }}>
                      <td colSpan={15} style={{ padding: '4px 16px 2px', borderBottom: 'none', fontSize: 11, fontWeight: 600, color: '#6366f1', textAlign: 'left' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          🔗 Groupe
                          {data.bundle?.name && <span style={{ color: '#818cf8' }}>— {data.bundle.name}</span>}
                        </span>
                      </td>
                    </tr>
                  )}
                  <tr style={rowStyle}
                    onClick={() => window.location.href = isChild ? `/tickets/${data.ticket_id}` : `/tickets/${data.id}`}
                    onMouseDown={e => { if (e.button === 1 && !(e.target as HTMLElement).closest('a')) { e.preventDefault(); window.open(isChild ? `/tickets/${data.ticket_id}` : `/tickets/${data.id}`, '_blank'); } }}>

                    {/* Checkbox */}
                    <td style={tdStyle} onClick={e => { if (!isChild) { toggleSelect(data.id, e); } }}>
                      {isChild ? null : (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {}}
                          style={{ cursor: 'pointer' }}
                        />
                      )}
                    </td>

                    {/* ID + VIP + Groupe + SLA */}
                    <td style={{ ...tdStyle, fontFamily: 'monospace', fontWeight: 600, color: isChild ? '#818cf8' : '#6366f1', fontSize: isChild ? 12 : undefined }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                        {isChild && <span style={{ fontSize: 11, color: '#a5b4fc' }}>└─</span>}
                        {!isChild && data.is_vip && <span title={data.is_elu ? 'Demandeur ÉLU' : 'Demandeur VIP'} style={{ fontSize: 11 }}>{data.is_elu ? '🏛️' : '⭐'}</span>}
                        {!isChild && data.bundle && (
                          <span
                            title={`Groupe : ${data.bundle.name}`}
                            style={{
                              fontSize: 11, cursor: 'default',
                              background: '#e0e7ff', color: '#4f46e5',
                              borderRadius: 4, padding: '1px 4px', fontFamily: 'sans-serif'
                            }}>
                            🔗
                          </span>
                        )}
                        {!isChild && data.sla_status === 'breached' && <span title="SLA dépassé" style={{ fontSize: 13, color: '#ef4444' }}>⚠️</span>}
                        {!isChild && data.sla_status === 'warning' && <span title="SLA en alerte" style={{ fontSize: 13, color: '#f59e0b' }}>⚠️</span>}
                        {!isChild && (() => {
                          const created = data.date_creation ? new Date(data.date_creation) : null;
                          const isNew = created && (Date.now() - created.getTime()) < 15 * 60 * 1000;
                          return isNew ? <span title="Nouveau ticket" style={{ fontSize: 9, fontWeight: 700, color: '#fff', background: '#22c55e', borderRadius: 8, padding: '1px 5px', marginRight: 2 }}>NEW</span> : null;
                        })()}
                        {isChild ? data.ticket_id : data.id}
                      </div>
                    </td>

                    {/* Titre + Catégorie */}
                    <td style={{ ...tdStyle, textAlign: 'left', maxWidth: 300, padding: 0 }}>
                      <a
                        href={isChild ? `/tickets/${data.ticket_id}` : `/tickets/${data.id}`}
                        onClick={e => e.stopPropagation()}
                        style={{ display: 'block', padding: '12px 16px', textDecoration: 'none', color: 'inherit' }}
                      >
                        <div style={{ fontWeight: isChild ? 400 : 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6, fontSize: isChild ? 13 : undefined }}>
                          {isChild && (
                            <span style={{ color: '#a5b4fc', fontSize: 11, flexShrink: 0 }}>↳ Lié </span>
                          )}
                          {!isChild && data.is_live && (
                            <span style={{
                              flexShrink: 0, fontSize: 10, fontWeight: 800,
                              background: '#22c55e', color: '#fff',
                              borderRadius: 6, padding: '1px 6px', letterSpacing: '0.05em',
                              animation: 'livePulseRow 2s infinite',
                            }}>LIVE</span>
                          )}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{data.title}</span>
                        </div>
                        {!isChild && (data.category_name || data.subcategory_name) && (
                          <div style={{ fontSize: 12, color: '#64748b', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {data.category_name && <span>{data.category_name}</span>}
                            {data.category_name && data.subcategory_name && <span> / </span>}
                            {data.subcategory_name && <span>{data.subcategory_name}</span>}
                          </div>
                        )}
                      </a>
                    </td>

                    {/* Statut */}
                    <td style={tdStyle}>
                      <span
                        title={sId === 4 && data.waiting_reason ? `Motif : ${data.waiting_reason}` : undefined}
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          padding: isChild ? '2px 8px' : '3px 10px', borderRadius: 20,
                          fontSize: isChild ? 11 : 12, fontWeight: 600,
                          whiteSpace: 'pre-line', // voir STATUS_NAMES : « En cours » / « (Attribué) »
                          background: (STATUS_COLORS[sId] || '#64748b') + '20',
                          color: STATUS_COLORS[sId] || '#64748b',
                          cursor: sId === 4 && data.waiting_reason ? 'help' : 'default',
                        }}>
                        {STATUS_NAMES[sId] || 'Inconnu'}
                      </span>
                      {[5, 6, 7].includes(sId) && (data.resolved_by_name || data.resolved_by_system) && (
                        <div title={`Résolu par ${data.resolved_by_name || 'le système (action automatique)'}`}
                          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, marginTop: 3, fontSize: 10.5, color: '#64748b' }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 120 }}>par {data.resolved_by_name || 'Système'}</span>
                          {data.resolved_by_name && <DsiPresenceBadge name={data.resolved_by_name} size={10} />}
                        </div>
                      )}
                    </td>

                    {/* Priorité */}
                    <td style={tdStyle}>
                      <PriorityDots priorityId={pId} />
                    </td>

                    {/* Impact */}
                    <td style={tdStyle}>
                      {iId ? (
                        <span title={IMPACT_LABELS[iId]?.label} style={{ fontSize: isChild ? 13 : 15 }}>
                          {IMPACT_LABELS[iId]?.icon || '—'}
                        </span>
                      ) : <span style={{ color: '#94a3b8', fontSize: 12 }}>—</span>}
                    </td>

                    {/* Logiciel */}
                    <td style={tdStyle}>
                      {data.software_name ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                          <span style={{
                            display: 'inline-block', padding: '3px 10px', borderRadius: 20,
                            fontSize: isChild ? 11 : 12, fontWeight: 500,
                            background: '#e0e7ff',
                            color: '#4f46e5',
                            maxWidth: 150,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }} title={data.software_name}>
                            💾 {data.software_name}
                          </span>
                          {data.project_manager_name && (
                            <span style={{
                              fontSize: 10, color: '#64748b', whiteSpace: 'nowrap',
                              maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis'
                            }} title={data.project_manager_name}>
                              👤 {data.project_manager_name}
                            </span>
                          )}
                        </div>
                      ) : <span style={{ color: '#94a3b8', fontSize: 12 }}>—</span>}
                    </td>

                    {/* Type */}
                    <td style={tdStyle}>
                      <span style={{
                        fontSize: isChild ? 11 : 12,
                        color: String(data.type) === '3' ? '#7c3aed' : '#64748b',
                        fontWeight: String(data.type) === '3' ? 700 : 400,
                      }}>
                        {data.type_label || (String(data.type) === '2' ? 'Demande' : String(data.type) === '3' ? 'Problème' : 'Incident')}
                      </span>
                    </td>

                    {/* Indicateurs compacts */}
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      {isChild ? (
                        <span style={{ color: '#94a3b8', fontSize: 12 }}>—</span>
                      ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center' }}>
                        {/* Deux rangées pour ne pas voler de largeur au titre : ce qui se traite
                            (commentaires, tâches, appels) en haut, ce qui qualifie le suivi
                            (observateurs, jours actifs réels) en bas. */}
                        <div style={{ display: 'flex', gap: 3, justifyContent: 'center', alignItems: 'center' }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          minWidth: 20, height: 20, borderRadius: 10, padding: '0 5px',
                          fontSize: 10, fontWeight: 600,
                          background: (data.followups_count || 0) > 0 ? '#e0f2fe' : '#f1f5f9',
                          color: (data.followups_count || 0) > 0 ? '#0284c7' : '#94a3b8'
                        }} title="Commentaires">
                          💬{data.followups_count || 0}
                        </span>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          minWidth: 20, height: 20, borderRadius: 10, padding: '0 5px',
                          fontSize: 10, fontWeight: 600,
                          background: (data.tasks_count || 0) > 0 ? '#fef3c7' : '#f1f5f9',
                          color: (data.tasks_count || 0) > 0 ? '#d97706' : '#94a3b8'
                        }} title="Tâches">
                          ✓{data.tasks_count || 0}
                        </span>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          minWidth: 20, height: 20, borderRadius: 10, padding: '0 5px',
                          fontSize: 10, fontWeight: 600,
                          background: (data.calls_count || 0) > 0 ? '#f0fdfa' : '#f1f5f9',
                          color: (data.calls_count || 0) > 0 ? '#0f766e' : '#94a3b8'
                        }} title={callPillTitle(data)}>
                          📞{data.calls_count || 0}
                        </span>
                        </div>
                        <div style={{ display: 'flex', gap: 3, justifyContent: 'center', alignItems: 'center' }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          minWidth: 20, height: 20, borderRadius: 10, padding: '0 5px',
                          fontSize: 10, fontWeight: 600,
                          background: (data.observer_count || 0) > 0 ? '#ede9fe' : '#f1f5f9',
                          color: (data.observer_count || 0) > 0 ? '#7c3aed' : '#94a3b8'
                        }} title="Observateurs">
                          👁{data.observer_count || 0}
                        </span>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          minWidth: 20, height: 20, borderRadius: 10, padding: '0 5px',
                          fontSize: 10, fontWeight: 600,
                          background: data.active_days != null && data.active_days > 0 ? '#f0fdf4' : '#f1f5f9',
                          color: data.active_days != null && data.active_days > 0 ? '#16a34a' : '#94a3b8'
                        }} title={data.active_days != null
                          ? `Âge actif : ${data.active_days < 1 ? '<1' : Math.round(data.active_days)} j (traitement réel, hors périodes « En attente »)`
                          : 'Jours actifs'}>
                          {data.active_days != null
                            ? data.active_days < 1 ? '<1j' : `${Math.round(data.active_days)}j`
                            : '?'}
                        </span>
                        </div>
                      </div>
                      )}
                    </td>

                    {/* Demandeur */}
                    <td style={{ ...tdStyle, textAlign: 'left', maxWidth: 200 }}>
                      <div style={{ fontSize: isChild ? 12 : 13, color: '#1e293b', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {isChild ? `#${data.ticket_id}` : (
                          <>
                            <UserHoverCard email={data.email_alt || data.requester_email || data.requester_email_22}>
                              {data.requester_name || 'Anonyme'}
                            </UserHoverCard>
                            {' '}
                            <AgentPresenceBadge email={data.email_alt || data.requester_email || data.requester_email_22} name={data.requester_name} />
                            <DsiPresenceBadge email={data.email_alt || data.requester_email || data.requester_email_22} name={data.requester_name} />
                          </>
                        )}
                      </div>
                      <div style={{ fontSize: isChild ? 11 : 11, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {isChild ? '' : (data.requester_service || data.requester_email || '')}
                      </div>
                    </td>

                    {/* Source */}
                    <td style={{ ...tdStyle, fontSize: 12, color: '#64748b' }}>
                      {isChild ? (
                        <span style={{ color: '#94a3b8' }}>—</span>
                      ) : (
                        (() => {
                          const src = data.source || '';
                          if (src === 'glpi') return <span style={{ color: '#6366f1', fontWeight: 600 }}>GLPI</span>;
                          if (src === 'email' || src === 'mail') return <span style={{ color: '#16a34a', fontWeight: 600 }}>Email</span>;
                          if (src === 'magapp') return <span style={{ color: '#d946ef', fontWeight: 600 }}>Magapp</span>;
                          if (src === 'hub') return <span style={{ color: '#64748b', fontWeight: 600 }}>Hub</span>;
                          if (/^t[ée]l[ée]phone$/i.test(src)) return <span style={{ color: '#b45309', fontWeight: 600 }}>Téléphone</span>;
                          if (src) return <span>{src}</span>;
                          return <span style={{ color: '#94a3b8' }}>—</span>;
                        })()
                      )}
                    </td>

                    {/* Technicien */}
                    <td style={{ ...tdStyle, textAlign: 'left', maxWidth: 160 }}>
                      {isChild ? (
                        <span style={{ fontSize: 12, color: '#94a3b8' }}>—</span>
                      ) : (
                        (data.assignee_group_name || data.technician_name) ? (
                          <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
                            {data.assignee_group_name && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, color: '#6366f1', fontWeight: 500 }}>
                                <span style={{ fontSize: 12 }}>👥</span>
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>{data.assignee_group_name}</span>
                              </span>
                            )}
                            {data.technician_name && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, color: '#0284c7', fontWeight: 500 }}>
                                <span style={{ fontSize: 12 }}>🔧</span>
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>{data.technician_name}</span>
                                <DsiPresenceBadge email={data.technician_email} name={data.technician_name} username={data.technician_username} size={11} />
                              </span>
                            )}
                          </span>
                        ) : (
                          <span style={{ fontSize: 12, color: '#94a3b8' }}>—</span>
                        )
                      )}
                    </td>

                    {/* Date */}
                    <td style={{ ...tdStyle, fontSize: isChild ? 11 : 12, color: '#64748b' }}>
                      {data.date_creation ? (
                        <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 1 }}>
                          <span>{formatDateParis(data.date_creation)}</span>
                          <span style={{ fontSize: 11, color: '#94a3b8' }}>{formatTime(data.date_creation)}</span>
                        </span>
                      ) : ''}
                    </td>

                    {/* Résolu le */}
                    <td style={{ ...tdStyle, fontSize: isChild ? 11 : 12, color: data.date_solved ? '#16a34a' : '#d1d5db' }}>
                      {data.date_solved ? (
                        <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 1, alignItems: 'center' }}>
                          <span>{formatDateParis(data.date_solved)}</span>
                          {/* Auteur de la résolution (historique) : bien plus utile que la
                              seule date quand plusieurs mains se sont succédé sur le ticket. */}
                          {(data.resolved_by_name || data.resolved_by_system) && (
                            <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 500 }}>
                              {data.resolved_by_name || 'Système'}
                            </span>
                          )}
                        </span>
                      ) : '—'}
                    </td>

                    {/* Fermé le */}
                    <td style={{ ...tdStyle, fontSize: isChild ? 11 : 12, color: data.date_closed ? '#6366f1' : '#d1d5db' }}>
                      {data.date_closed ? (
                        <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 1, alignItems: 'center' }}>
                          <span>{formatDateParis(data.date_closed)}</span>
                          {/* La clôture automatique n'a pas d'utilisateur : « Système ». */}
                          {(data.closed_by_name || data.closed_by_system) && (
                            <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 500 }}>
                              {data.closed_by_name || 'Système'}
                            </span>
                          )}
                        </span>
                      ) : '—'}
                    </td>
                  </tr>
                  {/* Espacement après un groupe */}
                  {isLastInGroup && isGroup && (
                    <tr style={{ background: 'transparent' }}>
                      <td colSpan={15} style={{ padding: 0, borderBottom: 'none', height: 6 }} />
                    </tr>
                  )}
                </Fragment>
              );
            });
          })()}
          </tbody>
        </table>
        </>) : (
          <div style={{ textAlign: 'center', padding: 40, color: '#64748b' }}>Chargement...</div>
        )}
      </div>

      {/* ── Barre d'action flottante (sélection) ─────────────────── */}
      {selectedIds.size > 0 && (
        <div style={{
          position: 'fixed', bottom: 28, left: '50%', transform: 'translateX(-50%)',
          background: '#1e293b', color: '#fff', borderRadius: 16,
          padding: '14px 24px', display: 'flex', alignItems: 'center', gap: 16,
          boxShadow: '0 8px 32px rgba(0,0,0,0.3)', zIndex: 1000,
          fontSize: 14, fontWeight: 500, userSelect: 'none',
        }}>
          <span style={{ color: '#cbd5e1' }}>
            {selectedIds.size} ticket{selectedIds.size > 1 ? 's' : ''} sélectionné{selectedIds.size > 1 ? 's' : ''}
          </span>
          <div style={{ width: 1, height: 22, background: '#475569' }} />
          {selectedIds.size >= 2 && (
            <button
              onClick={() => setShowGroupModal(true)}
              style={{
                padding: '7px 18px', borderRadius: 10, border: 'none', cursor: 'pointer',
                background: '#6366f1', color: '#fff', fontWeight: 600, fontSize: 13,
                display: 'flex', alignItems: 'center', gap: 6
              }}>
              🔗 Grouper ces {selectedIds.size} tickets
            </button>
          )}
          {isSupervisor && (
            <button
              onClick={() => setShowDeleteConfirm(true)}
              style={{
                padding: '7px 18px', borderRadius: 10, border: 'none', cursor: 'pointer',
                background: '#ef4444', color: '#fff', fontWeight: 600, fontSize: 13,
                display: 'flex', alignItems: 'center', gap: 6
              }}>
              🗑️ Supprimer {selectedIds.size > 1 ? `ces ${selectedIds.size} tickets` : 'ce ticket'}
            </button>
          )}
          <button
            onClick={() => setSelectedIds(new Set())}
            style={{
              padding: '7px 14px', borderRadius: 10, border: '1px solid #475569',
              cursor: 'pointer', background: 'transparent', color: '#94a3b8',
              fontSize: 13
            }}>
            Annuler
          </button>
        </div>
      )}

      {/* ── Modal de groupe ───────────────────────────────────────── */}
      {showGroupModal && (
        <GroupModal
          selectedIds={Array.from(selectedIds)}
          onClose={() => setShowGroupModal(false)}
          onCreated={afterGroupCreated}
        />
      )}

      {/* ── Modal de confirmation de suppression ──────────────────── */}
      {showDeleteConfirm && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000
        }}>
          <div style={{
            background: '#fff', borderRadius: 16, padding: 28, width: 440,
            boxShadow: '0 20px 60px rgba(0,0,0,0.2)'
          }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
              <div style={{ width: 40, height: 40, borderRadius: '50%', background: '#fef2f2', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>🗑️</div>
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#1e293b' }}>
                  Confirmer la suppression
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: '#64748b' }}>
                  Cette action est irréversible
                </p>
              </div>
            </div>
            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '12px 16px', marginBottom: 20 }}>
              <p style={{ margin: 0, fontSize: 14, color: '#dc2626' }}>
                Vous êtes sur le point de supprimer <strong>{selectedIds.size} ticket{selectedIds.size > 1 ? 's' : ''}</strong>.
                Les tickets seront marqués comme <strong>Rejeté</strong>.
              </p>
              <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {Array.from(selectedIds).map(id => (
                  <span key={id} style={{ padding: '2px 10px', borderRadius: 20, background: '#fee2e2', color: '#dc2626', fontSize: 12, fontWeight: 600 }}>#{id}</span>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setShowDeleteConfirm(false)} disabled={deleting}
                style={{ padding: '9px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff', cursor: 'pointer', fontSize: 14 }}>
                Annuler
              </button>
              <button onClick={handleBulkDelete} disabled={deleting}
                style={{
                  padding: '9px 22px', border: 'none', borderRadius: 8,
                  background: deleting ? '#fca5a5' : '#ef4444', color: '#fff',
                  fontWeight: 700, fontSize: 14, cursor: deleting ? 'default' : 'pointer'
                }}>
                {deleting ? 'Suppression...' : `🗑️ Supprimer ${selectedIds.size} ticket${selectedIds.size > 1 ? 's' : ''}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const thStyle: React.CSSProperties = {
  padding: '12px 16px', textAlign: 'center', fontWeight: 600, fontSize: 12, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px'
};
const tdStyle: React.CSSProperties = {
  padding: '12px 16px', textAlign: 'center', verticalAlign: 'middle'
};
