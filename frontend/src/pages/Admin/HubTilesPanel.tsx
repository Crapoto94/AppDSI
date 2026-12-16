import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Edit2, EyeOff, LayoutGrid, Plus, Puzzle, Trash2, Users } from 'lucide-react';
import TilesAuthorizationPanel from '../../components/TilesAuthorizationPanel';
import { HubLucideIcon } from './hubAdminUi';

export interface HubTileLink {
  id: number;
  tile_id: number;
  label: string;
  url: string;
  is_internal: number;
}

export interface HubTile {
  id: number;
  title: string;
  icon: string;
  description: string;
  links: HubTileLink[];
  status: string;
  sort_order: number;
  is_public?: number;
  is_module?: number;
}

export interface HubAppModule {
  key: string;
  title: string;
  url: string;
  is_visible: boolean;
}

interface Props<T extends HubTile> {
  tiles: T[];
  appModules: HubAppModule[];
  onToggleModule: (key: string, visible: boolean) => void;
  onAddTile: () => void;
  onEditTile: (tile: T) => void;
  onDeleteTile: (id: number) => void;
  onMoveTile: (index: number, direction: 'up' | 'down') => void;
}

type View = 'tiles' | 'modules' | 'access';

const STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: 'Actif', tone: 'green' },
  inactive: { label: 'Inactif', tone: 'gray' },
  soon: { label: 'Bientôt', tone: 'blue' },
  maintenance: { label: 'Maintenance', tone: 'amber' },
};

/** Nom d'icône tel qu'enregistré → nom du composant lucide (1re lettre en majuscule). */
const iconComponentName = (icon?: string | null) => (icon ? icon.charAt(0).toUpperCase() + icon.slice(1) : 'Box');

const MAX_LINKS = 2;

/**
 * Onglet « Configuration Hub » : trois sous-vues au lieu d'un seul long panneau —
 * les tuiles (ordre, statut, liens), les modules affichés sur l'accueil et les
 * autorisations par tuile. Les trois restent montées (seul l'affichage bascule)
 * pour ne pas perdre une sélection d'autorisations non enregistrée.
 */
function HubTilesPanel<T extends HubTile>({ tiles, appModules, onToggleModule, onAddTile, onEditTile, onDeleteTile, onMoveTile }: Props<T>) {
  const [view, setView] = useState<View>('tiles');
  const visibleModules = appModules.filter(m => m.is_visible).length;

  const views: { key: View; label: string; icon: React.ReactNode; count?: string }[] = [
    { key: 'tiles', label: 'Tuiles', icon: <LayoutGrid size={15} />, count: String(tiles.length) },
    { key: 'modules', label: 'Modules affichés', icon: <Puzzle size={15} />, count: `${visibleModules}/${appModules.length}` },
    { key: 'access', label: 'Autorisations par tuile', icon: <Users size={15} /> },
  ];

  return (
    <>
      <div className="hub-seg" role="tablist" aria-label="Configuration du hub" style={{ alignSelf: 'flex-start' }}>
        {views.map(v => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={`hub-seg-btn ${view === v.key ? 'on' : ''}`}
            onClick={() => setView(v.key)}
          >
            {v.icon}
            {v.label}
            {v.count !== undefined && <span className="hub-seg-n">{v.count}</span>}
          </button>
        ))}
      </div>

      {/* ── Tuiles ── */}
      <section className="hub-panel" style={{ display: view === 'tiles' ? undefined : 'none' }}>
        <div className="hub-panel-head">
          <div className="hub-panel-titles">
            <h2 className="hub-panel-title">
              <LayoutGrid size={18} color="#2563eb" />
              Tuiles de la page d'accueil
              <span className="hub-count">{tiles.length}</span>
            </h2>
            <p className="hub-panel-desc">L'ordre du tableau est l'ordre d'affichage sur l'accueil du hub.</p>
          </div>
          <div className="hub-panel-actions">
            <button className="hub-btn hub-btn-primary" onClick={onAddTile}>
              <Plus size={16} /> Ajouter une tuile
            </button>
          </div>
        </div>
        <div className="hub-table-wrap">
          <table className="hub-table">
            <thead>
              <tr>
                <th style={{ width: 96 }}>Ordre</th>
                <th>Tuile</th>
                <th>Liens</th>
                <th>Statut</th>
                <th className="hub-col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {tiles.length === 0 && (
                <tr>
                  <td colSpan={5}>
                    <div className="hub-empty">
                      <LayoutGrid size={28} />
                      <strong>Aucune tuile configurée.</strong>
                      <span>Créez la première avec « Ajouter une tuile ».</span>
                    </div>
                  </td>
                </tr>
              )}
              {tiles.map((tile, index) => {
                const status = STATUS[tile.status] || { label: tile.status, tone: 'gray' };
                const links = tile.links || [];
                return (
                  <tr key={tile.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 22, textAlign: 'right', fontWeight: 600, color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>{index + 1}</span>
                        <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 1 }}>
                          <button className="hub-iconbtn xs" title="Monter" aria-label={`Monter ${tile.title}`} onClick={() => onMoveTile(index, 'up')} disabled={index === 0}><ChevronUp size={14} /></button>
                          <button className="hub-iconbtn xs" title="Descendre" aria-label={`Descendre ${tile.title}`} onClick={() => onMoveTile(index, 'down')} disabled={index === tiles.length - 1}><ChevronDown size={14} /></button>
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="hub-person">
                        <div className="hub-avatar" style={{ borderRadius: 9, background: '#f1f5f9', color: '#334155' }}>
                          <HubLucideIcon name={iconComponentName(tile.icon)} size={17} />
                        </div>
                        <div className="hub-person-text">
                          <span className="hub-person-main">
                            <span className="hub-ellipsis">{tile.title}</span>
                            {tile.is_module ? <span className="hub-tag module">module</span> : null}
                            {tile.is_public ? <span className="hub-tag public">public</span> : null}
                          </span>
                          {tile.description && <span className="hub-person-sub" style={{ maxWidth: 420 }} title={tile.description}>{tile.description}</span>}
                        </div>
                      </div>
                    </td>
                    <td>
                      {links.length > 0 ? (
                        <div className="hub-chips" title={links.map(l => l.label).join('\n')}>
                          {links.slice(0, MAX_LINKS).map((link, idx) => (
                            <span key={idx} className="hub-chip">{link.label}</span>
                          ))}
                          {links.length > MAX_LINKS && <span className="hub-chip more">+{links.length - MAX_LINKS}</span>}
                        </div>
                      ) : (
                        <span className="hub-muted">Aucun lien</span>
                      )}
                    </td>
                    <td><span className={`hub-badge ${status.tone}`}>{status.label}</span></td>
                    <td className="hub-col-actions">
                      <div className="hub-row-actions">
                        <button className="hub-iconbtn edit" title="Éditer la tuile" aria-label={`Éditer ${tile.title}`} onClick={() => onEditTile(tile)}><Edit2 size={16} /></button>
                        {tile.is_module ? (
                          <span className="hub-iconbtn" style={{ visibility: 'hidden' }} aria-hidden="true" />
                        ) : (
                          <button className="hub-iconbtn danger" title="Supprimer la tuile" aria-label={`Supprimer ${tile.title}`} onClick={() => onDeleteTile(tile.id)}><Trash2 size={16} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── Modules de l'application ── */}
      <section className="hub-panel" style={{ display: view === 'modules' ? undefined : 'none' }}>
        <div className="hub-panel-head">
          <div className="hub-panel-titles">
            <h2 className="hub-panel-title">
              <Puzzle size={18} color="#2563eb" />
              Modules de l'application
              <span className="hub-count">{visibleModules} affichés sur {appModules.length}</span>
            </h2>
            <p className="hub-panel-desc">Cochez les modules à afficher sous forme de tuile sur la page d'accueil.</p>
          </div>
        </div>
        <div className="hub-panel-body">
          <div className="hub-alert warn" style={{ marginBottom: 14 }}>
            <EyeOff size={15} />
            <span>Un module décoché est masqué pour tout le monde. Le changement est appliqué dès que la case est cochée ou décochée.</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 8 }}>
            {appModules.map(m => (
              <label key={m.key} className={`hub-check-card ${m.is_visible ? 'on' : ''}`}>
                <input type="checkbox" checked={m.is_visible} onChange={e => onToggleModule(m.key, e.target.checked)} />
                <div style={{ minWidth: 0 }}>
                  <div className="hub-check-main">{m.title}</div>
                  <div className="hub-check-sub">{m.url}</div>
                </div>
              </label>
            ))}
          </div>
          {appModules.length === 0 && <div className="hub-empty"><strong>Aucun module détecté.</strong></div>}
        </div>
      </section>

      {/* ── Autorisations par tuile (composant partagé, inchangé) ── */}
      <section className="hub-panel" style={{ display: view === 'access' ? undefined : 'none', overflow: 'hidden' }}>
        <div style={{ marginBottom: -1 }}>
          <TilesAuthorizationPanel />
        </div>
      </section>
    </>
  );
}

export default HubTilesPanel;
