import React from 'react';
import { ExternalLink, Info, Link2, Plus, Search, Trash2, X } from 'lucide-react';
import { HubLucideIcon } from './hubAdminUi';
import type { HubTile } from './HubTilesPanel';

export interface HubEditLink {
  id: number;
  tile_id: number;
  label: string;
  url: string;
  is_internal: number;
  isNew?: boolean;
}

export interface HubNewTileForm {
  title: string;
  icon: string;
  description: string;
  status: string;
  is_public: boolean;
}

interface Props<T extends HubTile> {
  /** Tuile en cours d'édition ; null = création. */
  editingTile: T | null;
  setEditingTile: (tile: T) => void;
  newTile: HubNewTileForm;
  setNewTile: (tile: HubNewTileForm) => void;
  editingLinks: HubEditLink[];
  setEditingLinks: (links: HubEditLink[]) => void;
  newLink: { label?: string; url?: string; is_internal?: number };
  setNewLink: (link: { label?: string; url?: string; is_internal?: number }) => void;
  iconSearch: string;
  setIconSearch: (value: string) => void;
  onSave: () => void;
  onClose: () => void;
}

const ICON_LIST = ['Activity','AlertCircle','AlertTriangle','Archive','Award','BarChart','BarChart2','BarChart3','Bell','Book','Bookmark','Box','Brain','Briefcase','Building','Bulb','Bug','Calendar','Camera','Check','CheckCircle','Clock','Code','Command','Copy','Database','Delete','Download','Edit','Edit2','Eye','File','Filter','Folder','FormInput','GitBranch','GitCommit','Globe','Grid','Hash','Heart','Home','Image','Info','Key','Layers','Layout','Link','List','Lock','LogOut','Mail','Menu','MessageSquare','Minus','Monitor','Moon','MoreHorizontal','MoreVertical','Music','Package','PauseCircle','Pencil','Phone','PlayCircle','Plus','PlusCircle','Power','Printer','Protect','Radio','RefreshCw','Repeat','Settings','Share2','Shield','ShieldAlert','ShoppingCart','Smartphone','Star','Sun','Tag','Target','Trash','Trash2','TrendingDown','TrendingUp','Upload','User','Users','Video','Volume2','Wifi','X','Zap'];

/**
 * Modale « Éditer la tuile » / « Créer une tuile » sur deux colonnes : à gauche
 * l'identité de la tuile (titre, statut, description, visibilité, icône), à droite
 * ses liens. Présentation seule : l'enregistrement reste `handleSaveTile` d'Admin.tsx.
 */
function HubTileModal<T extends HubTile>({ editingTile, setEditingTile, newTile, setNewTile, editingLinks, setEditingLinks, newLink, setNewLink, iconSearch, setIconSearch, onSave, onClose }: Props<T>) {
  const currentIcon = editingTile ? editingTile.icon || 'Box' : newTile.icon || 'Box';
  const filteredIcons = ICON_LIST.filter(n => n.toLowerCase().includes(iconSearch.toLowerCase()));
  const setIcon = (name: string) => {
    if (editingTile) {
      setEditingTile({ ...editingTile, icon: name });
    } else {
      setNewTile({ ...newTile, icon: name });
    }
  };
  const canAddLink = !!(newLink.label && newLink.url);
  const addLink = () => {
    if (newLink.label && newLink.url) {
      setEditingLinks([...editingLinks, { id: Math.random(), tile_id: editingTile?.id || 0, label: newLink.label, url: newLink.url, is_internal: newLink.is_internal || 0, isNew: true }]);
      setNewLink({ label: '', url: '', is_internal: 0 });
    }
  };

  return (
    <div className="hub-modal-overlay">
      <div className="hub-modal wide" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="hub-modal-head">
          <div className="hub-person">
            <div className="hub-avatar" style={{ borderRadius: 9, background: '#eff6ff', color: '#2563eb' }}>
              <HubLucideIcon name={currentIcon} size={17} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 className="hub-modal-title">{editingTile ? 'Éditer la tuile' : 'Créer une tuile'}</h3>
              <p className="hub-modal-sub">{editingTile?.title || 'Nouvelle tuile'}</p>
            </div>
          </div>
          <button type="button" className="hub-iconbtn" title="Fermer" aria-label="Fermer" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="hub-modal-body">
          <div className="hub-tile-cols">
            {/* ── Colonne 1 : identité de la tuile ── */}
            <div className="hub-tile-col">
              <h4 className="hub-section-title">Tuile</h4>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 170px', gap: 12 }}>
                <div className="hub-field">
                  <label className="hub-label" htmlFor="hub-tile-title">Titre</label>
                  <input
                    id="hub-tile-title"
                    className="hub-input"
                    type="text"
                    value={editingTile?.title || newTile.title}
                    onChange={(e) => {
                      if (editingTile) {
                        setEditingTile({ ...editingTile, title: e.target.value });
                      } else {
                        setNewTile({ ...newTile, title: e.target.value });
                      }
                    }}
                    placeholder="ex : Gestion budgétaire"
                  />
                </div>
                <div className="hub-field">
                  <label className="hub-label" htmlFor="hub-tile-status">Statut</label>
                  <select
                    id="hub-tile-status"
                    className="hub-select"
                    value={editingTile?.status || newTile.status}
                    onChange={(e) => {
                      if (editingTile) {
                        setEditingTile({ ...editingTile, status: e.target.value as T['status'] });
                      } else {
                        setNewTile({ ...newTile, status: e.target.value });
                      }
                    }}
                  >
                    <option value="active">Actif</option>
                    <option value="inactive">Inactif</option>
                    <option value="soon">Bientôt</option>
                    <option value="maintenance">Maintenance</option>
                  </select>
                </div>
              </div>

              <div className="hub-field">
                <label className="hub-label" htmlFor="hub-tile-desc">Description</label>
                <textarea
                  id="hub-tile-desc"
                  className="hub-textarea"
                  value={editingTile?.description || newTile.description}
                  onChange={(e) => {
                    if (editingTile) {
                      setEditingTile({ ...editingTile, description: e.target.value });
                    } else {
                      setNewTile({ ...newTile, description: e.target.value });
                    }
                  }}
                  placeholder="Description courte de la tuile (ex : Suivi des budgets et engagements)"
                  rows={2}
                />
              </div>

              <label className={`hub-check-card ${(editingTile ? !!editingTile.is_public : !!newTile.is_public) ? 'on' : ''}`}>
                <input
                  type="checkbox"
                  checked={editingTile ? !!editingTile.is_public : !!newTile.is_public}
                  onChange={(e) => {
                    if (editingTile) {
                      setEditingTile({ ...editingTile, is_public: e.target.checked ? 1 : 0 });
                    } else {
                      setNewTile({ ...newTile, is_public: e.target.checked });
                    }
                  }}
                />
                <div style={{ minWidth: 0 }}>
                  <div className="hub-check-main">Tuile publique</div>
                  <div className="hub-check-sub" style={{ whiteSpace: 'normal' }}>Accessible à tous les utilisateurs identifiés, sans autorisation individuelle.</div>
                </div>
              </label>

              <div className="hub-field">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span className="hub-label">Icône <span className="hub-hint">— {currentIcon}</span></span>
                  <div className="hub-search" style={{ width: 200 }}>
                    <Search size={15} />
                    <input
                      className="hub-input"
                      style={{ height: 32 }}
                      type="text"
                      aria-label="Rechercher une icône"
                      value={iconSearch}
                      onChange={e => setIconSearch(e.target.value)}
                      placeholder="Rechercher une icône…"
                    />
                  </div>
                </div>
                <div className="hub-icon-grid">
                  {filteredIcons.map(name => (
                    <button
                      key={name}
                      type="button"
                      className={`hub-icon-cell ${currentIcon === name ? 'on' : ''}`}
                      onClick={() => setIcon(name)}
                      title={name}
                      aria-label={name}
                      aria-pressed={currentIcon === name}
                    >
                      <HubLucideIcon name={name} size={18} />
                    </button>
                  ))}
                  {filteredIcons.length === 0 && <span className="hub-muted" style={{ gridColumn: '1 / -1', padding: 8 }}>Aucune icône ne correspond.</span>}
                </div>
              </div>
            </div>

            {/* ── Colonne 2 : liens ── */}
            <div className="hub-tile-col">
              <h4 className="hub-section-title">
                Liens de la tuile
                <span className="hub-count">{editingLinks.length} lien{editingLinks.length !== 1 ? 's' : ''}</span>
              </h4>

              {editingLinks.length > 0 ? (
                <div className="hub-link-list">
                  {editingLinks.map((link, idx) => (
                    <div key={idx} className={`hub-link-row ${link.isNew ? 'new' : ''}`}>
                      {link.is_internal ? <Link2 size={15} color="#059669" style={{ flexShrink: 0 }} /> : <ExternalLink size={15} color="#ea580c" style={{ flexShrink: 0 }} />}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: '#1e293b' }}>
                          <span className="hub-ellipsis" title={link.label}>{link.label}</span>
                          {link.isNew && <span className="hub-tag" style={{ background: '#fef3c7', color: '#92400e' }}>Nouveau</span>}
                        </div>
                        <div className="hub-check-sub" title={link.url}>
                          {link.is_internal ? 'Interne' : 'Externe'} · {link.url}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="hub-iconbtn danger"
                        onClick={() => setEditingLinks(editingLinks.filter((_, i) => i !== idx))}
                        title="Supprimer ce lien"
                        aria-label={`Supprimer le lien ${link.label}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="hub-empty" style={{ padding: '18px 12px', border: '1px dashed #cbd5e1', borderRadius: 8 }}>
                  <span>Aucun lien pour cette tuile.</span>
                </div>
              )}

              <div className="hub-link-add">
                <span className="hub-label">Ajouter un lien</span>
                <div className="hub-grid-2" style={{ gap: 10 }}>
                  <div className="hub-field">
                    <label className="hub-hint" htmlFor="hub-link-label">Libellé *</label>
                    <input
                      id="hub-link-label"
                      className="hub-input"
                      type="text"
                      placeholder="ex : Gérer le parc"
                      value={newLink.label || ''}
                      onChange={(e) => setNewLink({ ...newLink, label: e.target.value })}
                    />
                  </div>
                  <div className="hub-field">
                    <label className="hub-hint" htmlFor="hub-link-url">URL *</label>
                    <input
                      id="hub-link-url"
                      className="hub-input"
                      type="text"
                      placeholder="ex : /telecom ou https://…"
                      value={newLink.url || ''}
                      onChange={(e) => setNewLink({ ...newLink, url: e.target.value })}
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.82rem', color: '#334155' }}>
                    <input
                      type="checkbox"
                      checked={newLink.is_internal === 1}
                      onChange={(e) => setNewLink({ ...newLink, is_internal: e.target.checked ? 1 : 0 })}
                      style={{ width: 16, height: 16, cursor: 'pointer', accentColor: '#2563eb', margin: 0 }}
                    />
                    <span>
                      Lien interne
                      <span className="hub-hint"> — {newLink.is_internal ? "ouverture dans l'application" : 'ouverture dans un nouvel onglet'}</span>
                    </span>
                  </label>
                  <button
                    type="button"
                    className="hub-btn hub-btn-secondary hub-btn-sm"
                    onClick={addLink}
                    disabled={!canAddLink}
                    title={canAddLink ? undefined : "Remplissez le libellé et l'URL pour ajouter un lien"}
                  >
                    <Plus size={14} /> Ajouter le lien
                  </button>
                </div>
              </div>

              <div className="hub-alert info">
                <Info size={15} />
                <span>Les ajouts et suppressions de liens ne sont enregistrés qu'au clic sur « {editingTile ? 'Mettre à jour' : 'Créer la tuile'} ».</span>
              </div>
            </div>
          </div>
        </div>

        <div className="hub-modal-foot">
          <button type="button" className="hub-btn hub-btn-secondary" onClick={onClose}>Annuler</button>
          <button type="button" className="hub-btn hub-btn-primary" onClick={onSave}>
            {editingTile ? 'Mettre à jour' : 'Créer la tuile'}
          </button>
        </div>

        <style>{`
          .hub-tile-cols { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 24px; }
          .hub-tile-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
          .hub-tile-col > .hub-section-title { margin: 0; }
          .hub-tile-col + .hub-tile-col { border-left: 1px solid #eef2f7; padding-left: 24px; }
          .hub-icon-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(38px, 1fr)); gap: 4px; max-height: 172px; overflow-y: auto; padding: 6px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
          .hub-icon-cell { height: 38px; display: flex; align-items: center; justify-content: center; border: 1px solid transparent; border-radius: 7px; background: transparent; color: #475569; cursor: pointer; padding: 0; }
          .hub-icon-cell:hover { background: #fff; border-color: #cbd5e1; }
          .hub-icon-cell.on { background: #dbeafe; border-color: #2563eb; color: #1d4ed8; }
          .hub-link-list { border: 1px solid #e2e8f0; border-radius: 8px; max-height: 250px; overflow-y: auto; }
          .hub-link-row { display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 12px; border-bottom: 1px solid #f1f5f9; }
          .hub-link-row:last-child { border-bottom: none; }
          .hub-link-row.new { background: #fffbeb; }
          .hub-link-add { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
          @media (max-width: 860px) {
            .hub-tile-cols { grid-template-columns: 1fr; }
            .hub-tile-col + .hub-tile-col { border-left: none; padding-left: 0; border-top: 1px solid #eef2f7; padding-top: 18px; }
          }
        `}</style>
      </div>
    </div>
  );
}

export default HubTileModal;
