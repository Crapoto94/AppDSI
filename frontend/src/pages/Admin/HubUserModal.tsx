import React from 'react';
import { CheckCircle2, Save, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import AgentSearch from '../../components/AgentSearch';
import AgentPresenceBadge from '../../components/AgentPresenceBadge';
import type { HubUser } from './HubUsersPanel';

export interface HubNewUserForm {
  username: string;
  password: string;
  role: string;
  service_code: string;
  service_complement: string;
  email: string;
  displayName: string;
  ad_account: boolean;
  authorized_tiles: number[];
}

interface Props<U extends HubUser> {
  /** Compte en cours de modification ; null = création. */
  editingUser: U | null;
  setEditingUser: (user: U) => void;
  newUser: HubNewUserForm;
  setNewUser: React.Dispatch<React.SetStateAction<HubNewUserForm>>;
  editingUserPassword: string;
  setEditingUserPassword: (value: string) => void;
  tiles: { id: number; title: string; is_public?: number; is_module?: number }[];
  canGrantSuperadmin: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

/**
 * Modale de création / modification d'un compte : trois blocs (compte, service,
 * tuiles autorisées), corps défilant et pied fixe avec les actions.
 * Présentation seule : l'état et les enregistrements restent dans Admin.tsx.
 */
function HubUserModal<U extends HubUser>({ editingUser, setEditingUser, newUser, setNewUser, editingUserPassword, setEditingUserPassword, tiles, canGrantSuperadmin, onSubmit, onClose }: Props<U>) {
  const role = editingUser ? editingUser.role : newUser.role;
  const currentTiles = editingUser ? (editingUser.authorized_tiles || []) : (newUser.authorized_tiles || []);
  const restrictedTiles = tiles.filter(t => t.is_public !== 1);
  const selectedCount = restrictedTiles.filter(t => currentTiles.includes(t.id)).length;
  const fullAccess = role === 'admin' || role === 'superadmin';

  const toggleTile = (tileId: number, checked: boolean) => {
    const nextTiles = checked ? [...currentTiles, tileId] : currentTiles.filter(id => id !== tileId);
    if (editingUser) {
      setEditingUser({ ...editingUser, authorized_tiles: nextTiles });
    } else {
      setNewUser({ ...newUser, authorized_tiles: nextTiles });
    }
  };

  return (
    <div className="hub-modal-overlay">
      <div className="hub-modal" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
        <div className="hub-modal-head">
          <div style={{ minWidth: 0 }}>
            <h3 className="hub-modal-title">{editingUser ? 'Modifier le compte' : 'Nouvel utilisateur'}</h3>
            {editingUser && (
              <p className="hub-modal-sub">
                <strong style={{ color: '#334155' }}>{editingUser.displayName || editingUser.username}</strong>
                <AgentPresenceBadge email={editingUser.email} name={editingUser.displayName || editingUser.username} />
                {editingUser.email && <span>{editingUser.email}</span>}
              </p>
            )}
          </div>
          <button type="button" className="hub-iconbtn" title="Fermer" aria-label="Fermer" onClick={onClose}><X size={18} /></button>
        </div>

        <form onSubmit={onSubmit} className="hub-modal-form">
          <div className="hub-modal-body">
            {!editingUser && (
              <div className="hub-field">
                <label className="hub-label">Pré-remplir depuis l'Active Directory <span className="hub-hint">(facultatif)</span></label>
                <AgentSearch
                  placeholder="Rechercher un agent par nom, email ou identifiant…"
                  onSelect={(a) => setNewUser(prev => ({
                    ...prev,
                    username: a.username || prev.username,
                    email: a.email || prev.email,
                    displayName: a.displayName || prev.displayName,
                    service_code: a.direction || prev.service_code,
                    service_complement: a.service || prev.service_complement,
                    ad_account: true,
                    password: '',
                  }))}
                  onClear={() => setNewUser(prev => ({ ...prev, ad_account: false }))}
                />
                <span className="hub-hint" style={newUser.ad_account ? { color: '#0f766e', fontWeight: 600 } : undefined}>
                  {newUser.ad_account
                    ? `Compte AD sélectionné${newUser.displayName ? ` : ${newUser.displayName}` : ''}${newUser.email ? ` (${newUser.email})` : ''} — nom, email et service pré-remplis.`
                    : "Sélectionnez un agent de l'annuaire pour remplir automatiquement son identifiant, son nom, son email et son service."}
                </span>
              </div>
            )}

            <div>
              <h4 className="hub-section-title">Compte</h4>
              <div className="hub-grid-2">
                <div className="hub-field">
                  <label className="hub-label" htmlFor="hub-user-username">Identifiant</label>
                  <input
                    id="hub-user-username"
                    className="hub-input"
                    disabled={!!editingUser}
                    value={editingUser ? editingUser.username : newUser.username}
                    onChange={e => editingUser ? setEditingUser({ ...editingUser, username: e.target.value }) : setNewUser({ ...newUser, username: e.target.value, ...(newUser.ad_account ? { ad_account: false } : {}) })}
                    required
                  />
                </div>
                <div className="hub-field">
                  <label className="hub-label" htmlFor="hub-user-role">Rôle</label>
                  <select
                    id="hub-user-role"
                    className="hub-select"
                    value={role}
                    onChange={e => editingUser ? setEditingUser({ ...editingUser, role: e.target.value }) : setNewUser({ ...newUser, role: e.target.value })}
                  >
                    <option value="user">Utilisateur standard</option>
                    <option value="finances">Direction Finances</option>
                    <option value="compta">Comptabilité</option>
                    <option value="magapp">Magasin d'Apps</option>
                    <option value="admin">Administrateur</option>
                    {canGrantSuperadmin && <option value="superadmin">Super Administrateur</option>}
                  </select>
                </div>

                {!editingUser ? (
                  newUser.ad_account ? (
                    <div className="hub-field span-2">
                      <span className="hub-label">Mot de passe</span>
                      <div className="hub-alert ok">
                        <CheckCircle2 size={15} />
                        <span>Compte Active Directory — l'agent se connecte avec son mot de passe AD, aucun mot de passe local n'est requis.</span>
                      </div>
                    </div>
                  ) : (
                    <div className="hub-field">
                      <label className="hub-label" htmlFor="hub-user-password">Mot de passe</label>
                      <input id="hub-user-password" className="hub-input" type="password" value={newUser.password} onChange={e => setNewUser({ ...newUser, password: e.target.value })} required />
                    </div>
                  )
                ) : (
                  <div className="hub-field">
                    <label className="hub-label" htmlFor="hub-user-password">Nouveau mot de passe</label>
                    <input id="hub-user-password" className="hub-input" type="password" value={editingUserPassword} onChange={e => setEditingUserPassword(e.target.value)} placeholder="••••••••" autoComplete="new-password" />
                    <span className="hub-hint">Laisser vide pour ne pas le changer.</span>
                  </div>
                )}

                {editingUser && (
                  <div className="hub-field">
                    <span className="hub-label">Approbation</span>
                    <div className="hub-seg" role="group" aria-label="Statut d'approbation" style={{ alignSelf: 'flex-start' }}>
                      <button
                        type="button"
                        className={`hub-seg-btn ${editingUser.is_approved === 1 ? 'on' : ''}`}
                        aria-pressed={editingUser.is_approved === 1}
                        style={editingUser.is_approved === 1 ? { color: '#166534' } : undefined}
                        onClick={() => setEditingUser({ ...editingUser, is_approved: 1 })}
                      >
                        <ShieldCheck size={14} /> Approuvé
                      </button>
                      <button
                        type="button"
                        className={`hub-seg-btn ${editingUser.is_approved === 0 ? 'on' : ''}`}
                        aria-pressed={editingUser.is_approved === 0}
                        style={editingUser.is_approved === 0 ? { color: '#92400e' } : undefined}
                        onClick={() => setEditingUser({ ...editingUser, is_approved: 0 })}
                      >
                        <ShieldAlert size={14} /> En attente
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div>
              <h4 className="hub-section-title">Service</h4>
              <div className="hub-grid-2">
                <div className="hub-field">
                  <label className="hub-label" htmlFor="hub-user-service">Code service</label>
                  <input
                    id="hub-user-service"
                    className="hub-input"
                    placeholder="ex : DSI"
                    value={editingUser ? editingUser.service_code || '' : newUser.service_code}
                    onChange={e => editingUser ? setEditingUser({ ...editingUser, service_code: e.target.value }) : setNewUser({ ...newUser, service_code: e.target.value })}
                  />
                </div>
                <div className="hub-field">
                  <label className="hub-label" htmlFor="hub-user-service-comp">Complément service</label>
                  <input
                    id="hub-user-service-comp"
                    className="hub-input"
                    placeholder="Libellé long du service…"
                    value={editingUser ? editingUser.service_complement || '' : newUser.service_complement}
                    onChange={e => editingUser ? setEditingUser({ ...editingUser, service_complement: e.target.value }) : setNewUser({ ...newUser, service_complement: e.target.value })}
                  />
                </div>
              </div>
            </div>

            <div>
              <h4 className="hub-section-title">
                Tuiles autorisées
                <span className="hub-count">{selectedCount} sur {restrictedTiles.length}</span>
              </h4>
              {fullAccess && (
                <div className="hub-alert info" style={{ marginBottom: 10 }}>
                  <ShieldCheck size={15} />
                  <span>Les administrateurs ont accès à toutes les tuiles, quelle que soit la sélection ci-dessous.</span>
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 }}>
                {restrictedTiles.map(tile => {
                  const isAuth = currentTiles.includes(tile.id);
                  return (
                    <label key={tile.id} className={`hub-check-card ${isAuth ? 'on' : ''}`}>
                      <input type="checkbox" checked={!!isAuth} onChange={(e) => toggleTile(tile.id, e.target.checked)} />
                      <span className="hub-check-main" title={tile.title}>{tile.title}</span>
                      {tile.is_module ? <span className="hub-tag module" style={{ marginLeft: 'auto' }}>module</span> : null}
                    </label>
                  );
                })}
                {restrictedTiles.length === 0 && <span className="hub-muted">Aucune tuile à accès restreint.</span>}
              </div>
              <p className="hub-hint" style={{ margin: '8px 0 0' }}>Les tuiles publiques ne figurent pas ici : elles sont ouvertes à tous les utilisateurs identifiés.</p>
            </div>
          </div>

          <div className="hub-modal-foot">
            <button type="button" className="hub-btn hub-btn-secondary" onClick={onClose}>Annuler</button>
            <button type="submit" className="hub-btn hub-btn-primary">
              <Save size={16} /> {editingUser ? 'Sauvegarder le profil' : 'Créer le compte'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default HubUserModal;
