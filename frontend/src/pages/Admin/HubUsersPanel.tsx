import React, { useState } from 'react';
import { Edit2, Search, ShieldCheck, ShieldAlert, Trash2, UserPlus, Users } from 'lucide-react';
import AgentPresenceBadge from '../../components/AgentPresenceBadge';

export interface HubUser {
  id: number;
  username: string;
  role: string;
  is_approved: number;
  last_activity: string | null;
  service_code: string | null;
  service_complement: string | null;
  email?: string | null;
  displayName?: string | null;
  authorized_tiles?: number[];
}

interface Props<U extends HubUser> {
  /** Tous les comptes (pour les compteurs). */
  users: U[];
  /** Comptes correspondant à la recherche (filtrage fait par Admin.tsx). */
  filteredUsers: U[];
  tiles: { id: number; title: string }[];
  searchTerm: string;
  onSearchChange: (value: string) => void;
  onAdd: () => void;
  onEdit: (user: U) => void;
  onDelete: (id: number) => void;
  formatActivityDate: (date?: string | null) => string;
}

type QuickFilter = 'all' | 'approved' | 'pending' | 'admins';

const ROLE_LABELS: Record<string, { label: string; tone: string }> = {
  superadmin: { label: 'Super administrateur', tone: 'red' },
  admin: { label: 'Administrateur', tone: 'amber' },
  user: { label: 'Utilisateur', tone: 'gray' },
  magapp: { label: "Magasin d'apps", tone: 'blue' },
  finances: { label: 'Finances', tone: 'green' },
  compta: { label: 'Comptabilité', tone: 'green' },
  readonly: { label: 'Lecture seule', tone: 'gray' },
};

const isAdminRole = (role: string) => role === 'admin' || role === 'superadmin';

const initials = (user: HubUser) => {
  const source = (user.displayName || user.username || '').trim();
  if (!source) return '??';
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : source.substring(0, 2)).toUpperCase();
};

const MAX_CHIPS = 3;

/**
 * Onglet « Utilisateurs » : un seul panneau — titre, filtres rapides (qui portent
 * les compteurs), recherche et création sur la même ligne, puis le tableau.
 */
function HubUsersPanel<U extends HubUser>({ users, filteredUsers, tiles, searchTerm, onSearchChange, onAdd, onEdit, onDelete, formatActivityDate }: Props<U>) {
  const [quick, setQuick] = useState<QuickFilter>('all');

  const counts: Record<QuickFilter, number> = {
    all: users.length,
    approved: users.filter(u => u.is_approved === 1).length,
    pending: users.filter(u => u.is_approved !== 1).length,
    admins: users.filter(u => isAdminRole(u.role)).length,
  };

  const rows = filteredUsers.filter(u => {
    if (quick === 'approved') return u.is_approved === 1;
    if (quick === 'pending') return u.is_approved !== 1;
    if (quick === 'admins') return isAdminRole(u.role);
    return true;
  });

  const filters: { key: QuickFilter; label: string }[] = [
    { key: 'all', label: 'Tous' },
    { key: 'approved', label: 'Approuvés' },
    { key: 'pending', label: 'En attente' },
    { key: 'admins', label: 'Administrateurs' },
  ];

  const isFiltered = quick !== 'all' || searchTerm.trim() !== '';

  return (
    <section className="hub-panel">
      <div className="hub-panel-head no-border">
        <div className="hub-panel-titles">
          <h2 className="hub-panel-title">
            <Users size={18} color="#2563eb" />
            Comptes utilisateurs
            <span className="hub-count">
              {isFiltered ? `${rows.length} sur ${users.length}` : users.length}
            </span>
          </h2>
          <p className="hub-panel-desc">Rôle, approbation et accès aux tuiles de chaque compte.</p>
        </div>
        <div className="hub-panel-actions">
          <button className="hub-btn hub-btn-primary" onClick={onAdd}>
            <UserPlus size={16} /> Nouvel utilisateur
          </button>
        </div>
      </div>

      <div className="hub-panel-head" style={{ paddingTop: 0 }}>
        <div className="hub-seg" role="group" aria-label="Filtrer les comptes">
          {filters.map(f => (
            <button
              key={f.key}
              type="button"
              className={`hub-seg-btn ${quick === f.key ? 'on' : ''}`}
              aria-pressed={quick === f.key}
              onClick={() => setQuick(f.key)}
            >
              {f.label}
              <span className="hub-seg-n">{counts[f.key]}</span>
            </button>
          ))}
        </div>
        <div className="hub-search">
          <Search size={16} />
          <input
            className="hub-input"
            type="text"
            placeholder="Nom, identifiant, e-mail, service…"
            aria-label="Rechercher un utilisateur"
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>

      <div className="hub-table-wrap">
        <table className="hub-table">
          <thead>
            <tr>
              <th>Utilisateur</th>
              <th>Service</th>
              <th>Rôle</th>
              <th>Statut</th>
              <th>Accès aux tuiles</th>
              <th>Dernière activité</th>
              <th className="hub-col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7}>
                  <div className="hub-empty">
                    <Users size={28} />
                    <strong>Aucun utilisateur ne correspond.</strong>
                    <span>Modifiez la recherche ou le filtre pour élargir la liste.</span>
                  </div>
                </td>
              </tr>
            )}
            {rows.map(user => {
              const admin = isAdminRole(user.role);
              const role = ROLE_LABELS[user.role] || { label: user.role, tone: 'gray' };
              const userTiles = tiles.filter(t => user.authorized_tiles?.includes(t.id));
              const displayName = user.displayName || user.username;
              const identLine = [user.displayName ? user.username : null, user.email].filter(Boolean).join(' · ');
              const protectedAccount = user.username === 'admin' || user.username === 'adminhub';
              return (
                <tr key={user.id}>
                  <td>
                    <div className="hub-person">
                      <div className={`hub-avatar ${admin ? 'admin' : user.is_approved !== 1 ? 'pending' : ''}`}>{initials(user)}</div>
                      <div className="hub-person-text">
                        <span className="hub-person-main">
                          <span className="hub-ellipsis" title={user.username}>{displayName}</span>
                          <AgentPresenceBadge email={user.email} name={displayName} />
                        </span>
                        {identLine && <span className="hub-person-sub" title={identLine}>{identLine}</span>}
                      </div>
                    </div>
                  </td>
                  <td>
                    {user.service_code ? (
                      <div className="hub-person-text">
                        <span style={{ fontWeight: 600, color: '#334155' }}>{user.service_code}</span>
                        {user.service_complement && (
                          <span className="hub-person-sub" style={{ maxWidth: 200 }} title={user.service_complement}>{user.service_complement}</span>
                        )}
                      </div>
                    ) : (
                      <span className="hub-muted">—</span>
                    )}
                  </td>
                  <td><span className={`hub-badge ${role.tone}`}>{role.label}</span></td>
                  <td>
                    {user.is_approved === 1 ? (
                      <span className="hub-badge green"><ShieldCheck size={12} /> Approuvé</span>
                    ) : (
                      <span className="hub-badge amber"><ShieldAlert size={12} /> En attente</span>
                    )}
                  </td>
                  <td>
                    {admin ? (
                      <span className="hub-badge violet"><ShieldCheck size={12} /> Accès complet</span>
                    ) : userTiles.length === 0 ? (
                      <span className="hub-muted">Aucun accès</span>
                    ) : (
                      <div className="hub-chips" style={{ maxWidth: 300 }}>
                        {userTiles.slice(0, MAX_CHIPS).map(t => (
                          <span key={t.id} className="hub-chip" title={t.title}>{t.title}</span>
                        ))}
                        {userTiles.length > MAX_CHIPS && (
                          <span className="hub-chip more" title={userTiles.slice(MAX_CHIPS).map(t => t.title).join(', ')}>
                            +{userTiles.length - MAX_CHIPS}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }} className={user.last_activity ? undefined : 'hub-muted'}>
                    {formatActivityDate(user.last_activity)}
                  </td>
                  <td className="hub-col-actions">
                    <div className="hub-row-actions">
                      <button className="hub-iconbtn edit" title="Modifier le compte" aria-label={`Modifier ${displayName}`} onClick={() => onEdit(user)}>
                        <Edit2 size={16} />
                      </button>
                      <button
                        className="hub-iconbtn danger"
                        title={protectedAccount ? 'Compte protégé : suppression impossible' : 'Supprimer le compte'}
                        aria-label={`Supprimer ${displayName}`}
                        onClick={() => onDelete(user.id)}
                        disabled={protectedAccount}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default HubUsersPanel;
