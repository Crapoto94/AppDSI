import React from 'react';
import * as LucideIcons from 'lucide-react';

/**
 * Vocabulaire visuel commun aux onglets de « Paramétrage Hub » (/admin/hub) :
 * panneaux, en-têtes de panneau, boutons, champs, tableaux, badges, modales.
 * Toutes les classes sont préfixées `hub-` pour ne heurter ni les styles
 * historiques d'Admin.tsx ni ceux d'AdminLayout (`.icon-btn`, `.status-pill`…).
 * Chaque onglet monte <HubAdminStyles /> : il reste ainsi utilisable seul
 * (routes /admin/users, /admin/tiles, /admin/settings, /admin/access-requests).
 */
const CSS = `
.hub-ui { color: #1e293b; font-size: 0.875rem; display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.hub-ui *, .hub-modal-overlay * { box-sizing: border-box; }

/* Panneaux */
.hub-panel { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; box-shadow: 0 1px 2px rgba(15,23,42,0.04); min-width: 0; }
.hub-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; padding: 14px 18px; border-bottom: 1px solid #eef2f7; }
.hub-panel-head.no-border { border-bottom: none; }
.hub-panel-titles { min-width: 0; }
.hub-panel-title { font-size: 1rem; font-weight: 700; color: #0f172a; margin: 0; display: flex; align-items: center; gap: 8px; line-height: 1.3; }
.hub-panel-desc { font-size: 0.8rem; color: #64748b; margin: 2px 0 0; font-weight: 400; line-height: 1.4; }
.hub-panel-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.hub-panel-body { padding: 16px 18px; }
.hub-count { font-size: 0.72rem; font-weight: 700; color: #475569; background: #f1f5f9; border-radius: 999px; padding: 2px 8px; white-space: nowrap; }

/* Boutons */
.hub-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px; padding: 0 14px; border-radius: 8px; border: 1px solid transparent; font-family: inherit; font-size: 0.84rem; font-weight: 600; cursor: pointer; white-space: nowrap; transition: background .15s, border-color .15s, color .15s; text-decoration: none; }
.hub-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.hub-btn-sm { height: 30px; padding: 0 10px; font-size: 0.78rem; }
.hub-btn-primary { background: #2563eb; color: #fff; }
.hub-btn-primary:hover:not(:disabled) { background: #1d4ed8; }
.hub-btn-secondary { background: #fff; color: #334155; border-color: #cbd5e1; }
.hub-btn-secondary:hover:not(:disabled) { background: #f1f5f9; }
.hub-btn-success { background: #16a34a; color: #fff; }
.hub-btn-success:hover:not(:disabled) { background: #15803d; }
.hub-btn-danger { background: #dc2626; color: #fff; }
.hub-btn-danger:hover:not(:disabled) { background: #b91c1c; }
.hub-btn-danger-outline { background: #fff; color: #b91c1c; border-color: #fecaca; }
.hub-btn-danger-outline:hover:not(:disabled) { background: #fef2f2; }
.hub-iconbtn { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; border: none; background: transparent; color: #64748b; cursor: pointer; transition: background .15s, color .15s; padding: 0; }
.hub-iconbtn:hover:not(:disabled) { background: #f1f5f9; color: #0f172a; }
.hub-iconbtn.edit:hover:not(:disabled) { background: #eff6ff; color: #2563eb; }
.hub-iconbtn.danger:hover:not(:disabled) { background: #fef2f2; color: #dc2626; }
.hub-iconbtn:disabled { opacity: 0.3; cursor: not-allowed; }
.hub-iconbtn.xs { width: 22px; height: 22px; border-radius: 6px; }

/* Champs */
.hub-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.hub-field.span-2 { grid-column: 1 / -1; }
.hub-label { font-size: 0.78rem; font-weight: 600; color: #334155; }
.hub-hint { font-size: 0.74rem; color: #64748b; font-weight: 400; line-height: 1.4; }
.hub-input, .hub-select, .hub-textarea { width: 100%; height: 38px; padding: 0 12px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; font-family: inherit; font-size: 0.875rem; font-weight: 400; color: #0f172a; outline: none; transition: border-color .15s, box-shadow .15s; }
.hub-textarea { height: auto; min-height: 76px; padding: 9px 12px; resize: vertical; line-height: 1.45; }
.hub-input:focus, .hub-select:focus, .hub-textarea:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,0.15); }
.hub-input:disabled, .hub-select:disabled { background: #f1f5f9; color: #64748b; cursor: not-allowed; }
.hub-input.mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.82rem; }
.hub-search { position: relative; width: 280px; max-width: 100%; }
.hub-search > svg { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; }
.hub-search > .hub-input { padding-left: 34px; height: 36px; }
.hub-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.hub-section-title { font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; margin: 0 0 10px; display: flex; align-items: center; gap: 8px; }
.hub-check-card { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; cursor: pointer; min-width: 0; transition: border-color .15s, background .15s; }
.hub-check-card:hover { border-color: #cbd5e1; background: #f8fafc; }
.hub-check-card.on { border-color: #93c5fd; background: #eff6ff; }
.hub-check-card input[type="checkbox"] { width: 16px; height: 16px; accent-color: #2563eb; cursor: pointer; flex-shrink: 0; margin: 0; }
.hub-check-main { font-weight: 600; color: #1e293b; font-size: 0.84rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hub-check-sub { font-size: 0.72rem; color: #64748b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Sélecteur segmenté (sous-vues, filtres rapides) */
.hub-seg { display: inline-flex; flex-wrap: wrap; background: #eef2f7; border-radius: 10px; padding: 3px; gap: 2px; }
.hub-seg-btn { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border: none; background: transparent; border-radius: 8px; font-family: inherit; font-size: 0.8rem; font-weight: 600; color: #475569; cursor: pointer; white-space: nowrap; }
.hub-seg-btn:hover { color: #0f172a; }
.hub-seg-btn.on { background: #fff; color: #0f172a; box-shadow: 0 1px 2px rgba(15,23,42,0.12); }
.hub-seg-btn .hub-seg-n { font-size: 0.72rem; font-weight: 700; color: #64748b; background: #e2e8f0; border-radius: 999px; padding: 1px 7px; }
.hub-seg-btn.on .hub-seg-n { background: #dbeafe; color: #1e40af; }

/* Tableaux */
.hub-table-wrap { overflow-x: auto; border-radius: 0 0 12px 12px; }
.hub-table { width: 100%; border-collapse: collapse; text-align: left; }
.hub-table th { padding: 9px 16px; background: #f8fafc; color: #64748b; font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
.hub-table td { padding: 9px 16px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; font-size: 0.85rem; color: #334155; }
.hub-table tbody tr:hover td { background: #f8fafc; }
.hub-table tbody tr:last-child td { border-bottom: none; }
.hub-table th.hub-col-actions, .hub-table td.hub-col-actions { text-align: right; white-space: nowrap; width: 1%; }
.hub-row-actions { display: inline-flex; align-items: center; gap: 2px; }
.hub-muted { color: #94a3b8; }
.hub-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Badges et pastilles */
.hub-badge { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; font-size: 0.74rem; font-weight: 600; white-space: nowrap; line-height: 1.3; }
.hub-badge.green { background: #dcfce7; color: #166534; }
.hub-badge.amber { background: #fef3c7; color: #92400e; }
.hub-badge.red { background: #fee2e2; color: #b91c1c; }
.hub-badge.blue { background: #dbeafe; color: #1e40af; }
.hub-badge.violet { background: #ede9fe; color: #5b21b6; }
.hub-badge.gray { background: #f1f5f9; color: #475569; }
.hub-chip { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 0.74rem; font-weight: 500; background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; white-space: nowrap; max-width: 180px; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
.hub-chip.more { background: #e0e7ff; color: #3730a3; border-color: #c7d2fe; cursor: help; }
.hub-chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.hub-tag { font-size: 0.66rem; font-weight: 700; padding: 1px 6px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.03em; white-space: nowrap; }
.hub-tag.module { background: #eef2ff; color: #4338ca; }
.hub-tag.public { background: #f0fdf4; color: #15803d; }

/* Personnes */
.hub-person { display: flex; align-items: center; gap: 10px; min-width: 0; }
.hub-avatar { width: 34px; height: 34px; border-radius: 50%; background: #e0e7ff; color: #3730a3; font-size: 0.72rem; font-weight: 700; display: flex; align-items: center; justify-content: center; flex-shrink: 0; text-transform: uppercase; }
.hub-avatar.admin { background: #fef3c7; color: #92400e; }
.hub-avatar.pending { background: #f1f5f9; color: #64748b; }
.hub-person-text { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.hub-person-main { display: flex; align-items: center; gap: 6px; font-weight: 600; color: #0f172a; min-width: 0; }
.hub-person-sub { font-size: 0.76rem; color: #64748b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 300px; }

/* États vides, chargement, messages */
.hub-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 36px 16px; color: #94a3b8; text-align: center; font-size: 0.85rem; }
.hub-empty strong { color: #334155; font-size: 0.92rem; font-weight: 600; }
.hub-loading { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 40px 16px; color: #64748b; font-size: 0.85rem; }
.hub-spin { animation: hubSpin 0.9s linear infinite; }
@keyframes hubSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.hub-alert { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 8px; font-size: 0.82rem; line-height: 1.5; border: 1px solid transparent; }
.hub-alert > svg { flex-shrink: 0; margin-top: 2px; }
.hub-alert.warn { background: #fff7ed; border-color: #fed7aa; color: #9a3412; }
.hub-alert.info { background: #eff6ff; border-color: #bfdbfe; color: #1e40af; }
.hub-alert.ok { background: #f0fdf4; border-color: #bbf7d0; color: #166534; }
.hub-alert.error { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }

/* Modales */
.hub-modal-overlay { position: fixed; inset: 0; background: rgba(15,23,42,0.5); z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 20px; color: #1e293b; font-size: 0.875rem; }
.hub-modal { background: #fff; border-radius: 14px; width: 100%; max-width: 720px; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 48px -12px rgba(15,23,42,0.3); }
.hub-modal.wide { max-width: 1060px; }
.hub-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; border-bottom: 1px solid #e2e8f0; flex-shrink: 0; }
.hub-modal-title { font-size: 1.05rem; font-weight: 700; color: #0f172a; margin: 0; line-height: 1.3; }
.hub-modal-sub { font-size: 0.8rem; color: #64748b; margin: 2px 0 0; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.hub-modal-form { display: flex; flex-direction: column; flex: 1; min-height: 0; margin: 0; }
.hub-modal-body { padding: 18px 20px; overflow-y: auto; flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 20px; }
.hub-modal-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 20px; border-top: 1px solid #e2e8f0; background: #f8fafc; flex-shrink: 0; }
.hub-modal-foot .hub-foot-note { margin-right: auto; font-size: 0.76rem; color: #64748b; }

@media (max-width: 760px) {
  .hub-grid-2 { grid-template-columns: 1fr; }
  .hub-search { width: 100%; }
}
`;

/** Feuille de styles commune aux écrans de paramétrage du hub. */
export const HubAdminStyles: React.FC = () => <style>{CSS}</style>;

type IconProps = { size?: number; color?: string };

/** Icône lucide désignée par son nom (repli sur « Box » si le nom est inconnu). */
export const HubLucideIcon: React.FC<{ name?: string | null; size?: number; color?: string }> = ({ name, size = 18, color }) => {
  const registry = LucideIcons as unknown as Record<string, React.ComponentType<IconProps> | undefined>;
  return React.createElement(registry[name || 'Box'] || LucideIcons.Box, { size, color });
};
