import React, { createContext, useContext } from 'react';
import * as Icons from 'lucide-react';
import { MarqueIrs, SERVEURS, infoBulle, statutDe, useIrsStatuts } from './irsRendu';

// ── Types renvoyés par /api/carto ───────────────────────────────────────────
export interface FieldDef { key: string; label: string; kind: string; group?: string; options?: string[]; allowFree?: boolean; help?: string }
export interface TypeDef { key: string; label: string; plural: string; layer: string; icon: string; color: string; mercator?: string; fields: FieldDef[] }
export interface RelDef { kind: string; label: string; inverse: string; from: string[]; to: string[]; single?: boolean; dependency?: string; isFlow?: boolean; fields?: FieldDef[] }
export interface Layer { key: string; label: string; color: string }
export interface Meta {
  layers: Layer[]; levels: { value: number; label: string }[]; types: TypeDef[]; relations: RelDef[];
  completeness: { key: string; label: string }[];
  me: { admin: boolean; cdp_apps: number[]; username: string };
  last_import: { at: string; username: string; stats: any } | null;
}
export interface Obj { id: number; type: string; name: string; attrs: Record<string, any>; archived: boolean; magapp_app_id: number | null; cdp?: string | null; magapp_icon?: string | null }
export interface Link { id: number; kind: string; source_id: number; target_id: number; attrs: Record<string, any> }
export interface Graph { objects: Obj[]; links: Link[]; doc_counts: Record<number, number> }

/** Index du graphe : accès rapide aux objets et aux voisins. */
export class GraphIndex {
  byId = new Map<number, Obj>();
  out = new Map<number, Link[]>();
  inc = new Map<number, Link[]>();
  g: Graph;
  constructor(g: Graph) {
    this.g = g;
    for (const o of g.objects) this.byId.set(o.id, o);
    for (const l of g.links) {
      (this.out.get(l.source_id) || this.out.set(l.source_id, []).get(l.source_id)!).push(l);
      (this.inc.get(l.target_id) || this.inc.set(l.target_id, []).get(l.target_id)!).push(l);
    }
  }
  of(type: string, withArchived = false) { return this.g.objects.filter((o) => o.type === type && (withArchived || !o.archived)); }
  targets(id: number, kind: string) { return (this.out.get(id) || []).filter((l) => l.kind === kind).map((l) => this.byId.get(l.target_id)!).filter(Boolean); }
  sources(id: number, kind: string) { return (this.inc.get(id) || []).filter((l) => l.kind === kind).map((l) => this.byId.get(l.source_id)!).filter(Boolean); }
  blockOf(appId: number) { return this.targets(appId, 'bloc')[0] || null; }
}

// ── Contexte partagé par toutes les vues ────────────────────────────────────
export interface Ctx { meta: Meta; graph: GraphIndex; token: string | null; openObject: (id: number) => void; reload: () => void; typeOf: (k: string) => TypeDef | undefined; relOf: (k: string) => RelDef | undefined }
export const CartoContext = createContext<Ctx | null>(null);
export const useCarto = () => { const c = useContext(CartoContext); if (!c) throw new Error('CartoContext manquant'); return c; };

// ── Helpers d'affichage ─────────────────────────────────────────────────────
export const LEVEL_COLORS = ['#e2e8f0', '#bbf7d0', '#fde68a', '#fdba74', '#fca5a5'];
export const LEVEL_FG = ['#64748b', '#166534', '#854d0e', '#9a3412', '#991b1b'];
export const LEVEL_LABELS = ['—', 'Faible', 'Moyen', 'Fort', 'Très fort'];
export const maxDict = (a: Record<string, any>) => Math.max(0, ...['c', 'i', 'a', 't'].map((k) => Number(a?.['security_need_' + k]) || 0));

export const stripHtml = (s: any) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export function fmtMinutes(v: any) {
  const n = Number(v); if (!n) return '—';
  if (n % 1440 === 0) return `${n / 1440} j`;
  if (n % 60 === 0) return `${n / 60} h`;
  return `${n} min`;
}
export const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleDateString('fr-FR') : '');
export const fmtDateTime = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');

export function TypeIcon({ name, size = 14, color }: { name?: string; size?: number; color?: string }) {
  const I = (Icons as any)[name || 'Circle'] || Icons.Circle;
  return <I size={size} color={color} />;
}

export const hosting = (a: Record<string, any>) => (/saas/i.test(a.type || '') ? 'SaaS' : /premise/i.test(a.type || '') ? 'On Premise' : a.type || 'Non renseigné');

// ── Styles communs ──────────────────────────────────────────────────────────
export const card: React.CSSProperties = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12 };
export const th: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', fontSize: 11, textTransform: 'uppercase', color: '#64748b', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', position: 'sticky', top: 0, zIndex: 1 };
export const td: React.CSSProperties = { padding: '7px 10px', fontSize: 12.5, borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' };
export const input: React.CSSProperties = { padding: '6px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13, background: '#fff' };
export const btn = (primary = false): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 6, border: primary ? 'none' : '1px solid #cbd5e1', borderRadius: 8, background: primary ? '#6d28d9' : '#fff', color: primary ? '#fff' : '#334155', padding: '6px 12px', fontWeight: 600, fontSize: 13, cursor: 'pointer' });
export const pill = (fg: string, bg: string): React.CSSProperties => ({ display: 'inline-block', borderRadius: 999, padding: '1px 8px', fontSize: 11, fontWeight: 700, color: fg, background: bg, whiteSpace: 'nowrap' });
export const linkBtn: React.CSSProperties = { border: 'none', background: 'none', padding: 0, color: '#4338ca', cursor: 'pointer', fontSize: 'inherit', textAlign: 'left', fontWeight: 600 };

export function LevelBadge({ v, title }: { v: number; title?: string }) {
  return <span title={title} style={{ ...pill(LEVEL_FG[v] || '#64748b', LEVEL_COLORS[v] || '#e2e8f0'), minWidth: 22, textAlign: 'center' }}>{v || '—'}</span>;
}

/** Lien cliquable vers la fiche d'un objet. */
export function ObjLink({ o, showIcon = true }: { o: Pick<Obj, 'id' | 'name' | 'type' | 'archived'> | null | undefined; showIcon?: boolean }) {
  const { openObject, typeOf, token } = useCarto();
  // Serveurs : rendu « vu dans Studio IRS » (point d'état) ou « déclaré seulement » (estompé, icône document)
  const statuts = useIrsStatuts(token, !!o && SERVEURS.includes(o.type));
  if (!o) return <span style={{ color: '#94a3b8' }}>—</span>;
  const t = typeOf(o.type);
  const irs = statutDe(statuts, o);
  const declare = !!irs && irs.statut !== 'vu';
  return (
    <button type="button" onClick={() => openObject(o.id)} title={infoBulle(irs)}
      style={{ ...linkBtn, display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: o.archived ? 'line-through' : declare ? 'underline dashed #94a3b8' : 'none', textUnderlineOffset: 3, color: o.archived ? '#94a3b8' : declare ? '#64748b' : '#4338ca', opacity: declare ? 0.85 : 1 }}>
      {irs && <MarqueIrs s={irs} />}
      {showIcon && <TypeIcon name={t?.icon} size={12} color={t?.color} />}{o.name}
    </button>
  );
}

export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: any) => { const s = v === null || v === undefined ? '' : String(v); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(['﻿' + rows.map((r) => r.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); URL.revokeObjectURL(a.href);
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: 30, textAlign: 'center', color: '#94a3b8', fontSize: 13 }}>{children}</div>;
}
