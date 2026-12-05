import React, { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, ArrowRightLeft, CheckCircle2, Download, EyeOff, Globe, Link2, Mail, Move, Network, Pencil, Plus, RotateCcw, ScanSearch, Trash2, Upload, Workflow, X } from 'lucide-react';
import { useCarto, card, btn, input, ObjLink, Empty, pill } from './shared';
import type { Obj } from './shared';
import ObjectPicker from './ObjectPicker';
import { LegendeIrs, couleurEtat, infoBulle, statutDe, useIrsStatuts } from './irsRendu';

// ── Types renvoyés par /api/carto/secteurs ──────────────────────────────────
interface Run { t: string; sz?: number; b?: boolean; i?: boolean; u?: boolean; color?: string; font?: string }
interface Para { algn?: string; runs: Run[]; sz?: number; ln?: number; lnPts?: number; bef?: number; aft?: number; marL?: number; marR?: number }
interface TextBody { paras: Para[]; anchor: string; vert?: string; wrap: boolean; ins: number[] }
interface Fill { type: 'solid' | 'grad' | 'image'; color?: string; alpha?: number; stops?: { pos: number; color: string; alpha: number }[]; angle?: number; src?: string }
interface LineStyle { color: string; alpha?: number; width: number; dash?: string | null; head?: string | null; tail?: string | null }
interface El {
  id: string; kind: 'shape' | 'line' | 'pic' | 'table'; name?: string; x: number; y: number; w: number; h: number; rot?: number;
  geom?: string; adj?: Record<string, number>; path?: string; fill?: Fill | null; line?: LineStyle | null; text?: TextBody | null; shadow?: boolean; ph?: string;
  points?: [number, number][]; curve?: boolean; src?: string; descr?: string; rows?: string[][];
}
interface SNode { el: string; lines: string[]; category: string; zone: string; ref_domain?: string; box: [number, number, number, number]; badges?: string[]; smtp?: boolean; internet?: boolean }
interface SFlow { el: string; from: string; to: string; label?: string; label_el?: string; mode: string }
interface Override { category?: string; dx?: number; dy?: number; hidden?: boolean; lines?: string[]; added?: boolean; x?: number; y?: number; w?: number; h?: number; from?: string; to?: string; mode?: string; label?: string; internet?: boolean; smtp?: boolean }
interface Coherence {
  apps: number; mapped: number;
  unmapped: { el: string; name: string; soft: string }[];
  actorsUnmapped: { el: string; name: string }[];
  hosting: { el: string; object_id: number; name: string; zone: string; zone_label: string; carto: string | null }[];
  exposure: { el: string; object_id: number; name: string; schema: boolean; carto: string | null }[];
  smtp: SmtpItem[];
  smtpVerify: SmtpItem[];
  drawnNotInData: { el: string; from: string; to: string; source_id: number; target_id: number; label: string; mode: string }[];
  dataNotDrawn: { link_id: number; source_id: number; target_id: number; from: string; to: string; name: string; bidirectional: boolean }[];
}
interface SmtpItem { el: string; object_id: number; name: string; schema: boolean; relay: boolean | null; sends: boolean; verify?: boolean }
interface Schema {
  id: number; domain: string; title: string; document_id: number | null; source_file: string; imported_at: string; imported_by: string; updated_at: string; updated_by: string;
  slide: { width: number; height: number; elements: El[] };
  analysis: { nodes: SNode[]; flows: SFlow[]; bands: { perimeterTop: number; onpremTop: number }; badgeTypes?: Record<string, string> };
  mapping: Record<string, { object_id: number; manual?: boolean }>; overrides: Record<string, Override>;
  suggestions: Record<string, { id: number; score: number }[]>; coherence: Coherence; smtp_apps: number[]; ecosystems: Record<string, number>;
}
interface SchemaSummary { id: number; domain: string; nodes: number; flows: number; mapped: number }
interface Category { key: string; label: string; fill: string; fg: string }
interface GlobalReport {
  domains: { id: number; domain: string; apps: number; mapped: number; unmapped: number; actors: number; hosting: number; exposure: number; smtp: number; smtpVerify: number; drawnNotInData: number; dataNotDrawn: number }[];
  absent: { id: number; name: string; hosting: string | null }[]; total_apps: number; on_schemas: number; hostingUnknown: number;
}
type Filter = 'tout' | 'absentes' | 'incoherences' | 'internet' | 'smtp' | 'ecosystemes';

const MODES: Record<string, string> = { unidirectionnel: 'Flux data unidirectionnel', bidirectionnel: 'Flux data bidirectionnel', manuel: 'Flux data manuel', identification: 'Flux d\'identification' };
const ZONES: Record<string, string> = { externe: 'Périmètre externe (acteur)', saas: 'SI externe — SaaS / IaaS', onprem: 'SI interne — on premise' };
const NON_APP = ['transverse', 'exterieur'];
const RELAY = 'Relais SMTP de la Ville';
const NO_RELAY = "Envoi par l'éditeur (hors relais)";
const UNDEFINED = -1; // pseudo-domaine « À définir » : applications présentes sur aucun schéma
const DATA_COLOR = '#7c3aed';
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const hostingZone = (t?: string | null) => (/premise/i.test(t || '') ? 'onprem' : /saas|h[ée]berg|iaas|paas|mutualis/i.test(t || '') ? 'saas' : null);
const ECO_COLORS = ['#db2777', '#0d9488', '#ea580c', '#7c3aed', '#2563eb', '#65a30d'];

function dashArray(d: string | null | undefined, w: number) {
  const k = Math.max(w, 0.75);
  const m: Record<string, number[]> = { dash: [4, 3], sysDash: [3, 1], sysDot: [1, 1], dot: [1, 2], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1] };
  return d && m[d] ? m[d].map((v) => v * k).join(' ') : undefined;
}
const markerId = (color: string) => `mk-${color.replace('#', '')}`;

function Geometry({ e, fill, stroke }: { e: El; fill: string; stroke: React.SVGProps<SVGElement> }) {
  const p = { fill, ...(stroke as any) };
  if (e.geom === 'ellipse') return <ellipse cx={e.w / 2} cy={e.h / 2} rx={e.w / 2} ry={e.h / 2} {...p} />;
  if (e.geom === 'cust' && e.path) return <path d={e.path} {...p} />;
  if (e.geom === 'roundRect' || e.geom === 'flowChartAlternateProcess') {
    const r = Math.min(e.w, e.h) * ((e.adj?.adj ?? 16667) / 100000);
    return <rect width={e.w} height={e.h} rx={r} ry={r} {...p} />;
  }
  return <rect width={e.w} height={e.h} {...p} />;
}

/** Texte d'une forme : HTML dans un foreignObject (retour à la ligne et alignements comme PowerPoint). */
function ShapeText({ t, w, h, override, fg }: { t: TextBody; w: number; h: number; override?: string[]; fg?: string }) {
  const vertical = t.vert === 'vert270' || t.vert === 'vert';
  const [l, tp, r, b] = t.ins;
  const paras: Para[] = override
    ? override.map((line, i) => ({ algn: 'ctr', runs: [{ t: line, sz: t.paras.flatMap((p) => p.runs)[0]?.sz || 9, b: i === 0, color: fg }] }))
    : t.paras;
  return (
    <foreignObject x={0} y={0} width={w} height={h} style={{ overflow: 'visible', pointerEvents: 'none' }}>
      <div style={{
        width: vertical ? h : w, height: vertical ? w : h, boxSizing: 'border-box', padding: `${tp}px ${r}px ${b}px ${l}px`,
        display: 'flex', flexDirection: 'column', justifyContent: t.anchor === 'ctr' ? 'center' : t.anchor === 'b' ? 'flex-end' : 'flex-start',
        fontFamily: 'Arial, Helvetica, sans-serif', lineHeight: 1.17, fontSize: 0, overflow: 'visible',
        ...(vertical ? { transformOrigin: '0 0', transform: t.vert === 'vert270' ? `translate(0px, ${h}px) rotate(-90deg)` : `translate(${w}px, 0px) rotate(90deg)` } : {}),
      }}>
        {paras.map((p, i) => (
          <div key={i} style={{ fontSize: `${Math.max(...p.runs.map((x) => x.sz || 0), p.sz || 0) || 10}px`, lineHeight: p.lnPts ? `${p.lnPts}px` : p.ln ? 1.17 * p.ln : undefined, marginTop: p.bef, marginBottom: p.aft, paddingLeft: p.marL, paddingRight: p.marR, textAlign: p.algn === 'ctr' ? 'center' : p.algn === 'r' ? 'right' : p.algn === 'just' ? 'justify' : 'left', whiteSpace: t.wrap ? 'pre-wrap' : 'pre', minHeight: p.runs.length ? undefined : `${(p.sz || 10) * 1.1}px` }}>
            {p.runs.map((x, j) => (
              <span key={j} style={{ fontSize: `${x.sz || 10}px`, fontWeight: x.b ? 700 : 400, fontStyle: x.i ? 'italic' : 'normal', textDecoration: x.u ? 'underline' : 'none', color: fg && override ? fg : x.color || '#000', fontFamily: x.font ? `${x.font}, Arial, sans-serif` : undefined }}>{x.t}</span>
            ))}
          </div>
        ))}
      </div>
    </foreignObject>
  );
}

function ShapeEl({ e, cat, lines, gradId }: { e: El; cat?: Category; lines?: string[]; gradId: string }) {
  let fill = 'none';
  let opacity: number | undefined;
  let imgFill: string | undefined;
  if (cat) fill = cat.fill;
  else if (e.fill?.type === 'solid') { fill = e.fill.color!; opacity = e.fill.alpha !== 1 ? e.fill.alpha : undefined; }
  else if (e.fill?.type === 'grad') fill = `url(#${gradId})`;
  else if (e.fill?.type === 'image') imgFill = e.fill.src;
  const stroke = e.line ? { stroke: e.line.color, strokeWidth: e.line.width, strokeDasharray: dashArray(e.line.dash, e.line.width), strokeOpacity: e.line.alpha !== 1 ? e.line.alpha : undefined } : {};
  const rot = e.rot ? `rotate(${e.rot} ${e.w / 2} ${e.h / 2})` : '';
  return (
    <g transform={`translate(${e.x} ${e.y}) ${rot}`}>
      {e.fill?.type === 'grad' && (
        <defs>
          <linearGradient id={gradId} gradientTransform={`rotate(${e.fill.angle ?? 90} .5 .5)`}>
            {e.fill.stops!.map((s, i) => <stop key={i} offset={s.pos} stopColor={s.color} stopOpacity={s.alpha} />)}
          </linearGradient>
        </defs>
      )}
      {imgFill && <image href={imgFill} width={e.w} height={e.h} preserveAspectRatio="none" />}
      <g style={e.shadow && fill !== 'none' ? { filter: 'drop-shadow(1.5px 1.5px 1.2px rgba(0,0,0,.35))' } : undefined} fillOpacity={opacity}>
        <Geometry e={e} fill={imgFill ? 'none' : fill} stroke={stroke as any} />
      </g>
      {e.text && <ShapeText t={e.text} w={e.w} h={e.h} override={lines} fg={cat?.fg} />}
    </g>
  );
}

/** Pastille « Exposé sur Internet » (remplace le pictogramme reverse proxy, peu parlant). */
function InternetBadge({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`} pointerEvents="none">
      <rect x={0} y={0} width={44} height={11} rx={5.5} fill="#0e7490" stroke="#fff" strokeWidth={0.8} />
      <circle cx={6.5} cy={5.5} r={3.4} fill="none" stroke="#fff" strokeWidth={0.7} />
      <ellipse cx={6.5} cy={5.5} rx={1.4} ry={3.4} fill="none" stroke="#fff" strokeWidth={0.6} />
      <line x1={3.1} y1={5.5} x2={9.9} y2={5.5} stroke="#fff" strokeWidth={0.6} />
      <text x={12} y={8} fontSize={6.4} fontWeight={700} fontFamily="Arial" fill="#fff">INTERNET</text>
    </g>
  );
}
function SmtpBadge({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`} pointerEvents="none">
      <rect x={0} y={0} width={30} height={11} rx={5.5} fill="#1d4ed8" stroke="#fff" strokeWidth={0.8} />
      <rect x={3} y={2.8} width={7} height={5.2} fill="none" stroke="#fff" strokeWidth={0.6} />
      <path d="M3 2.8 L6.5 5.6 L10 2.8" fill="none" stroke="#fff" strokeWidth={0.6} />
      <text x={12} y={8} fontSize={6.4} fontWeight={700} fontFamily="Arial" fill="#fff">SMTP</text>
    </g>
  );
}

const linePath = (pts: [number, number][], curve?: boolean) => (curve && pts.length === 4 ? `M${pts[0]} C${pts[1]} ${pts[2]} ${pts[3]}` : 'M' + pts.map((p) => p.join(',')).join(' L'));
function elbow(a: [number, number], b: [number, number], horizontalFirst: boolean): [number, number][] {
  if (Math.abs(a[0] - b[0]) < 2 || Math.abs(a[1] - b[1]) < 2) return [a, b];
  if (horizontalFirst) { const mx = (a[0] + b[0]) / 2; return [a, [mx, a[1]], [mx, b[1]], b]; }
  const my = (a[1] + b[1]) / 2; return [a, [a[0], my], [b[0], my], b];
}
function borderPoint(box: [number, number, number, number], to: [number, number]): [number, number] {
  const [x, y, w, h] = box; const cx = x + w / 2, cy = y + h / 2;
  const dx = to[0] - cx, dy = to[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const s = Math.min(Math.abs(dx) > 0.01 ? w / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 0.01 ? h / 2 / Math.abs(dy) : Infinity);
  return [cx + dx * s, cy + dy * s];
}
const center = (b: [number, number, number, number]): [number, number] => [b[0] + b[2] / 2, b[1] + b[3] / 2];

export default function VueSecteurs() {
  const { token, meta, graph, openObject, reload } = useCarto();
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);
  const canEdit = meta.me.admin || meta.me.cdp_apps.length > 0;
  const irsStatuts = useIrsStatuts(token);
  const [list, setList] = useState<SchemaSummary[] | null>(null);
  const [cats, setCats] = useState<Category[]>([]);
  const [current, setCurrent] = useState<number | null>(() => Number(new URLSearchParams(window.location.search).get('secteur')) || null);
  const [s, setS] = useState<Schema | null>(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [filter, setFilter] = useState<Filter>('tout');
  const [linking, setLinking] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ el: string; sx: number; sy: number; dx: number; dy: number; moved: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [editLines, setEditLines] = useState<string | null>(null);
  const [report, setReport] = useState<GlobalReport | null>(null);
  const [showGlobal, setShowGlobal] = useState(false);
  const [pendingAdd, setPendingAdd] = useState<{ schema: number; obj: Obj } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadList = () => axios.get('/api/carto/secteurs', auth).then((r) => { setList(r.data); if (!current && r.data[0]) setCurrent(r.data[0].id); }).catch((e) => setError(e.response?.data?.message || 'Erreur'));
  const loadReport = () => axios.get('/api/carto/secteurs/coherence', auth).then((r) => setReport(r.data)).catch(() => {});
  const refresh = async (id = current) => { if (!id) return; const r = await axios.get(`/api/carto/secteurs/${id}`, auth); setS(r.data); };
  useEffect(() => {
    if (!token) return;
    loadList(); loadReport();
    axios.get('/api/carto/secteurs/categories', auth).then((r) => setCats(r.data)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useEffect(() => {
    if (!token || !current) return;
    setS(null); setSel(null); setLinking(null);
    const p = new URLSearchParams(window.location.search); p.set('secteur', String(current)); window.history.replaceState(null, '', `?${p}`);
    if (current === UNDEFINED) { loadReport(); return; }
    refresh(current).catch((e) => setError(e.response?.data?.message || 'Erreur'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, token]);
  useEffect(() => { setEditLines(null); }, [sel]);

  const catMap = useMemo(() => Object.fromEntries(cats.map((c) => [c.key, c])), [cats]);

  // ── Modèle affiché = analyse du PowerPoint + modifications ────────────────
  const model = useMemo(() => {
    if (!s) return null;
    const ov = s.overrides || {};
    const nodes = new Map<string, SNode & { ov: Override; added?: boolean }>();
    for (const n of s.analysis.nodes) nodes.set(n.el, { ...n, ov: ov[n.el] || {} });
    for (const [k, v] of Object.entries(ov)) {
      if (k.startsWith('n') && v.added) nodes.set(k, { el: k, lines: v.lines || ['Nouvelle boîte'], category: v.category || 'sujet', zone: 'onprem', box: [v.x || 0, v.y || 0, v.w || 150, v.h || 50], ov: v, added: true });
    }
    const flows: (SFlow & { added?: boolean; hidden?: boolean })[] = [
      ...s.analysis.flows.map((f) => ({ ...f, label: ov[f.el]?.label ?? f.label, mode: ov[f.el]?.mode || f.mode, hidden: ov[f.el]?.hidden })),
      ...Object.entries(ov).filter(([k, v]) => k.startsWith('f') && v.added).map(([k, v]) => ({ el: k, from: v.from!, to: v.to!, label: v.label, mode: v.mode || 'unidirectionnel', added: true, hidden: v.hidden })),
    ];
    const flowByEl = new Map(flows.map((f) => [f.el, f]));
    const labelOwner = new Map<string, SFlow>();
    for (const f of flows) if (f.label_el) labelOwner.set(f.label_el, f);
    const badgeOwner = new Map<string, string>();
    for (const n of nodes.values()) for (const b of n.badges || []) badgeOwner.set(b, n.el);
    return { nodes, flows, flowByEl, labelOwner, badgeOwner };
  }, [s]);

  const save = async (el: string, body: any) => {
    if (!s) return;
    try { await axios.put(`/api/carto/secteurs/${s.id}/nodes/${el}`, body, auth); await refresh(s.id); }
    catch (e: any) { alert(e.response?.data?.message || 'Enregistrement impossible'); }
  };

  // Ajout d'une application du référentiel dans un domaine (depuis le rapport global)
  useEffect(() => {
    if (!pendingAdd || !s || s.id !== pendingAdd.schema) return;
    const o = pendingAdd.obj; setPendingAdd(null);
    if (s.mapping && Object.values(s.mapping).some((m) => m.object_id === o.id)) { alert(`« ${o.name} » figure déjà sur ce schéma.`); return; }
    const [x, y] = freeSlot(hostingZone(o.attrs?.type) === 'saas' ? 'saas' : 'onprem');
    const el = 'n' + Date.now();
    save(el, { object_id: o.id, override: { added: true, x, y, w: 150, h: 40, lines: [o.name.toUpperCase()], category: 'sujet' } }).then(() => { setSel(el); setEdit(true); loadReport(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAdd, s]);

  // ── Déplacement des boîtes ───────────────────────────────────────────────
  const toSvg = (ev: React.PointerEvent) => {
    const svg = svgRef.current!; const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse()); return [p.x, p.y];
  };
  const onNodeDown = (ev: React.PointerEvent, el: string) => {
    ev.stopPropagation();
    if (!edit || linking !== null) return;
    (ev.target as Element).setPointerCapture(ev.pointerId);
    const [x, y] = toSvg(ev); setDrag({ el, sx: x, sy: y, dx: 0, dy: 0, moved: false });
  };
  const onMove = (ev: React.PointerEvent) => {
    if (!drag) return;
    const [x, y] = toSvg(ev); const dx = x - drag.sx, dy = y - drag.sy;
    setDrag({ ...drag, dx, dy, moved: drag.moved || Math.abs(dx) + Math.abs(dy) > 3 });
  };
  const onUp = (el: string) => {
    if (linking) { finishLink(el); return; }
    if (drag && drag.moved && model) {
      const n = model.nodes.get(el)!; const o = n.ov;
      if (n.added) save(el, { override: { ...o, x: (o.x || 0) + drag.dx, y: (o.y || 0) + drag.dy } });
      else save(el, { override: { ...o, dx: (o.dx || 0) + drag.dx, dy: (o.dy || 0) + drag.dy } });
    } else setSel(el);
    setDrag(null);
  };
  const liveDelta = (el: string): [number, number] => {
    const n = model?.nodes.get(el);
    const base: [number, number] = n && !n.added ? [n.ov.dx || 0, n.ov.dy || 0] : [0, 0];
    return drag && drag.el === el ? [base[0] + drag.dx, base[1] + drag.dy] : base;
  };
  const liveBox = (el: string): [number, number, number, number] | null => {
    const n = model?.nodes.get(el); if (!n) return null;
    const [dx, dy] = liveDelta(el);
    return [n.box[0] + dx, n.box[1] + dy, n.box[2], n.box[3]];
  };

  // ── Lecture « métier » d'une boîte ───────────────────────────────────────
  const objOf = (el: string) => (s?.mapping[el] ? graph.byId.get(s.mapping[el].object_id) || null : null);
  const zoneOf = (el: string) => {
    const b = liveBox(el); if (!b || !s) return 'onprem';
    const cy = b[1] + b[3] / 2; const { perimeterTop, onpremTop } = s.analysis.bands;
    return cy < perimeterTop ? 'externe' : cy < onpremTop ? 'saas' : 'onprem';
  };
  const catOf = (n: SNode & { ov: Override }) => n.ov.category || n.category;
  const isApp = (n: SNode & { ov: Override }) => zoneOf(n.el) !== 'externe' && !NON_APP.includes(catOf(n)) && !n.ref_domain;
  const internetOf = (n: SNode & { ov: Override }) => n.ov.internet ?? !!n.internet;
  const smtpOf = (n: SNode & { ov: Override }) => n.ov.smtp ?? !!n.smtp;
  const ecoRoot = (o: Obj | null) => {
    if (!o || !s) return null;
    const parent = s.ecosystems[String(o.id)];
    if (parent) return graph.byId.get(parent) || null;
    return Object.values(s.ecosystems).includes(o.id) ? o : null;
  };
  const ecoColor = (id: number) => ECO_COLORS[id % ECO_COLORS.length];

  // ── Création d'un flux entre deux boîtes : dans les données si les deux sont rattachées ──
  const finishLink = async (to: string) => {
    if (!linking || !s) return;
    const from = linking; setLinking(null);
    if (from === to) return;
    const label = prompt('Intitulé du flux (facultatif) :') ?? '';
    const bidi = confirm('Flux bidirectionnel ? (OK = oui, Annuler = unidirectionnel)');
    const a = objOf(from), b = objOf(to);
    if (a && b) {
      try {
        await axios.post('/api/carto/links', { kind: 'flux', source_id: a.id, target_id: b.id, attrs: { name: label, bidirectional: bidi || undefined, description: `Flux créé sur le schéma du domaine « ${s.domain} ».` } }, auth);
        reload(); await refresh(s.id);
      } catch (e: any) { alert(e.response?.data?.message || 'Création impossible'); }
    } else {
      save('f' + Date.now(), { override: { added: true, from, to, label, mode: bidi ? 'bidirectionnel' : 'unidirectionnel' } });
      alert('Flux ajouté au schéma. Il sera reporté dans les données de la cartographie dès que les deux boîtes seront rattachées à une fiche (contrôle de cohérence).');
    }
  };

  /** Premier emplacement libre (150 × 40) dans la zone SI externes ou SI interne. */
  const freeSlot = (zone: 'saas' | 'onprem'): [number, number] => {
    if (!s || !model) return [40, 300];
    const { perimeterTop, onpremTop } = s.analysis.bands;
    const top = zone === 'saas' ? perimeterTop + 10 : onpremTop + 10;
    const bottom = zone === 'saas' ? onpremTop - 45 : s.slide.height - 85;
    const boxes = [...model.nodes.values()].filter((n) => !n.ov.hidden).map((n) => liveBox(n.el)!);
    const free = (x: number, y: number) => !boxes.some((b) => x < b[0] + b[2] + 6 && x + 150 + 6 > b[0] && y < b[1] + b[3] + 6 && y + 40 + 6 > b[1]);
    for (let y = top; y <= bottom; y += 48) for (let x = 60; x <= s.slide.width - 190; x += 20) if (free(x, y)) return [x, y];
    return [s.slide.width - 190, top];
  };

  const addBox = () => {
    if (!s) return;
    const el = 'n' + Date.now();
    const [x, y] = freeSlot('onprem');
    save(el, { override: { added: true, x, y, w: 160, h: 50, lines: ['FONCTION', 'Logiciel', '(Éditeur)'], category: 'sujet' } });
    setSel(el); setEdit(true);
  };

  const importFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const fd = new FormData(); Array.from(files).forEach((f) => fd.append('files', f));
    setBusy('Import en cours…');
    try {
      const r = await axios.post('/api/carto/secteurs/import', fd, auth);
      alert(r.data.map((x: any) => x.error ? `✗ ${x.file} : ${x.error}` : `✓ ${x.file} : ${x.domains.map((d: any) => `${d.domain} (${d.nodes} boîtes, ${d.mapped} rattachées)`).join(', ') || 'aucune diapositive « Cartographie »'}`).join('\n'));
      await loadList(); await refresh(); loadReport();
    } catch (e: any) { alert(e.response?.data?.message || 'Import impossible'); }
    finally { setBusy(''); if (fileRef.current) fileRef.current.value = ''; }
  };

  const syncFlows = async () => {
    if (!s || !confirm('Créer dans les données de la cartographie tous les flux dessinés sur ce schéma (entre boîtes rattachées) qui n\'y figurent pas encore ?')) return;
    try {
      const r = await axios.post(`/api/carto/secteurs/${s.id}/sync-flows`, {}, auth);
      alert(`${r.data.created} flux créé(s), ${r.data.existing} déjà présent(s).`);
      reload(); await refresh(); loadReport();
    } catch (e: any) { alert(e.response?.data?.message || 'Opération impossible'); }
  };
  const createActors = async (els?: string[]) => {
    if (!s) return;
    try {
      const r = await axios.post(`/api/carto/secteurs/${s.id}/actors`, { els }, auth);
      reload(); await refresh(); loadReport();
      if (!els) alert(`${r.data.created} acteur(s) créé(s), ${r.data.linked} rattaché(s) à un acteur existant.`);
    } catch (e: any) { alert(e.response?.data?.message || 'Opération impossible'); }
  };
  const fixObject = async (object_id: number, field: string, value: any) => {
    try { await axios.post('/api/carto/secteurs/fix', { object_id, field, value }, auth); reload(); await refresh(); loadReport(); }
    catch (e: any) { alert(e.response?.data?.message || 'Mise à jour impossible'); }
  };
  const createDataFlow = async (f: { source_id: number; target_id: number; label?: string; mode: string }) => {
    try {
      await axios.post('/api/carto/links', { kind: 'flux', source_id: f.source_id, target_id: f.target_id, attrs: { name: f.label || '', bidirectional: f.mode === 'bidirectionnel' || undefined, description: `Flux dessiné sur le schéma du domaine « ${s?.domain} ».` } }, auth);
      reload(); await refresh(); loadReport();
    } catch (e: any) { alert(e.response?.data?.message || 'Création impossible'); }
  };
  const deleteDataLinks = async (ids: number[]) => {
    try { for (const id of ids) await axios.delete(`/api/carto/links/${id}`, auth); reload(); await refresh(); loadReport(); }
    catch (e: any) { alert(e.response?.data?.message || 'Suppression impossible'); }
  };
  const dataLinksBetween = (a?: number, b?: number) => (a && b ? graph.g.links.filter((l) => l.kind === 'flux' && ((l.source_id === a && l.target_id === b) || (l.source_id === b && l.target_id === a))) : []);
  const createApp = async (el: string, lines: string[]) => {
    const soft = (lines[1] || lines[0]).replace(/^(Voir\s+)?(Logiciel|Progiciel|Service|Solution)\s+/i, '').replace(/\(.*?\)/g, '').trim() || lines[0];
    const nm = prompt('Nom de l\'application à créer dans le référentiel :', soft);
    if (!nm) return;
    try { const r = await axios.post('/api/carto/objects', { type: 'application', name: nm }, auth); await save(el, { object_id: r.data.id }); reload(); loadReport(); }
    catch (e: any) { alert(e.response?.data?.message || 'Création impossible'); }
  };
  const setEcosystem = async (o: Obj, parent: Obj | null) => {
    try {
      const ex = graph.g.links.filter((l) => l.kind === 'ecosysteme' && l.source_id === o.id);
      for (const l of ex) await axios.delete(`/api/carto/links/${l.id}`, auth);
      if (parent) await axios.post('/api/carto/links', { kind: 'ecosysteme', source_id: o.id, target_id: parent.id }, auth);
      reload(); await refresh();
    } catch (e: any) { alert(e.response?.data?.message || 'Mise à jour impossible'); }
  };

  const downloadSource = async () => {
    if (!s?.document_id) return;
    const r = await axios.get(`/api/carto/documents/${s.document_id}/file`, { ...auth, responseType: 'blob' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = s.source_file || 'schema.pptx'; a.click(); URL.revokeObjectURL(a.href);
  };
  const gotoDomain = (ref: string) => {
    const n = norm(ref);
    const hit = list?.find((d) => norm(d.domain) === n) || list?.find((d) => norm(d.domain).includes(n) || n.includes(norm(d.domain)));
    if (hit) setCurrent(hit.id); else alert(`Domaine « ${ref} » introuvable parmi les schémas importés.`);
  };
  const createDomain = async () => {
    const domain = prompt('Nom du nouveau domaine (ex. DSI) :');
    if (!domain?.trim()) return;
    try { const r = await axios.post('/api/carto/secteurs', { domain }, auth); await loadList(); loadReport(); setCurrent(r.data.id); setEdit(true); }
    catch (e: any) { alert(e.response?.data?.message || 'Création impossible'); }
  };
  const deleteDomain = async () => {
    if (!s || !confirm(`Supprimer le domaine « ${s.domain} » et son schéma ?\nLes fiches du référentiel ne sont pas supprimées ; leurs applications repasseront dans « À définir » si elles ne figurent sur aucun autre domaine.`)) return;
    try { await axios.delete(`/api/carto/secteurs/${s.id}`, auth); setS(null); setCurrent(list?.find((d) => d.id !== s.id)?.id ?? null); await loadList(); loadReport(); }
    catch (e: any) { alert(e.response?.data?.message || 'Suppression impossible'); }
  };
  /** Place l'application d'une boîte sur un autre domaine ; « move » la retire de celui-ci. */
  const sendToDomain = async (el: string, target: number, move: boolean) => {
    const n = model?.nodes.get(el); const o = objOf(el);
    if (!n || !o || !target) return;
    if (move) await save(el, n.added ? { override: null } : { override: { ...n.ov, hidden: true } });
    setSel(null); setPendingAdd({ schema: target, obj: o }); setCurrent(target);
  };

  if (error) return <div style={{ ...card, padding: 14, color: '#991b1b' }}>{error}</div>;
  if (!list) return <Empty>Chargement des schémas…</Empty>;
  if (!list.length) return (
    <div style={{ ...card, padding: 20 }}>
      <Empty>Aucun schéma de domaine importé.{meta.me.admin ? ' Importez les PowerPoint « Cartographie domaine … » de la DSI.' : ' Un administrateur doit importer les PowerPoint de la DSI.'}</Empty>
      {meta.me.admin && <div style={{ textAlign: 'center' }}><button type="button" style={btn(true)} onClick={() => fileRef.current?.click()}><Upload size={14} /> Importer des PowerPoint</button></div>}
      <input ref={fileRef} type="file" accept=".pptx" multiple hidden onChange={(e) => importFiles(e.target.files)} />
    </div>
  );

  const coh = s?.coherence;
  const W = s?.slide.width || 891, H = s?.slide.height || 630;

  // ── Éléments masqués, mis en avant (filtres) ─────────────────────────────
  const hiddenEls = new Set<string>();
  const focus = new Set<string>();
  if (model && s && coh) {
    for (const n of model.nodes.values()) if (n.ov.hidden) { hiddenEls.add(n.el); (n.badges || []).forEach((b) => hiddenEls.add(b)); }
    for (const f of model.flows) if (f.hidden || model.nodes.get(f.from)?.ov.hidden || model.nodes.get(f.to)?.ov.hidden) { hiddenEls.add(f.el); if (f.label_el) hiddenEls.add(f.label_el); }
    const add = (el: string) => { focus.add(el); model.nodes.get(el)?.badges?.forEach((b) => focus.add(b)); };
    const nodesList = [...model.nodes.values()];
    if (filter === 'absentes') coh.unmapped.forEach((u) => add(u.el));
    if (filter === 'incoherences') {
      coh.unmapped.forEach((u) => add(u.el)); coh.actorsUnmapped.forEach((u) => add(u.el));
      [...coh.hosting, ...coh.exposure, ...coh.smtp, ...coh.smtpVerify].forEach((h) => add(h.el));
      coh.drawnNotInData.forEach((f) => { focus.add(f.el); add(f.from); add(f.to); const lf = model.flowByEl.get(f.el); if (lf?.label_el) focus.add(lf.label_el); });
      coh.dataNotDrawn.forEach((f) => { focus.add('L' + f.link_id); add(f.from); add(f.to); });
    }
    if (filter === 'internet') nodesList.filter(internetOf).forEach((n) => add(n.el));
    if (filter === 'smtp') nodesList.filter(smtpOf).forEach((n) => add(n.el));
    if (filter === 'ecosystemes') nodesList.filter((n) => ecoRoot(objOf(n.el))).forEach((n) => add(n.el));
  }
  const dimmed = (id: string) => filter !== 'tout' && !focus.has(id);
  const badgeTypes = s?.analysis.badgeTypes || {};
  const markerColors = new Set<string>(['#000000', DATA_COLOR, '#f59e0b']);
  s?.slide.elements.forEach((e) => e.kind === 'line' && e.line && markerColors.add(e.line.color));

  const flowPoints = (e: El): [number, number][] => {
    const f = model?.flowByEl.get(e.id);
    if (!f || !e.points) return e.points || [];
    const da = liveDelta(f.from), db = liveDelta(f.to);
    if (!da[0] && !da[1] && !db[0] && !db[1]) return e.points;
    const pts = e.points; const first = pts[0], last = pts[pts.length - 1];
    const fb = model!.nodes.get(f.from)!.box; const fc = center(fb);
    const fromIsFirst = Math.hypot(first[0] - fc[0], first[1] - fc[1]) <= Math.hypot(last[0] - fc[0], last[1] - fc[1]);
    const [d1, d2] = fromIsFirst ? [da, db] : [db, da];
    const a: [number, number] = [first[0] + d1[0], first[1] + d1[1]], b: [number, number] = [last[0] + d2[0], last[1] + d2[1]];
    if (pts.length === 2) return [a, b];
    return elbow(a, b, Math.abs(pts[1][1] - pts[0][1]) < 1);
  };

  const renderEl = (e: El) => {
    if (hiddenEls.has(e.id) || !model) return null;
    const node = model.nodes.get(e.id);
    const ownerOfBadge = model.badgeOwner.get(e.id);
    const labelFlow = model.labelOwner.get(e.id);
    // pictogrammes SMTP / reverse proxy : affichés selon l'état (éventuellement modifié) de la boîte
    if (ownerOfBadge && badgeTypes[e.id]) {
      const owner = model.nodes.get(ownerOfBadge)!;
      if (badgeTypes[e.id] === 'rp') return null; // remplacé par la pastille « INTERNET »
      if (badgeTypes[e.id] === 'smtp' && !smtpOf(owner)) return null;
    }
    let d: [number, number] = [0, 0];
    if (node) d = liveDelta(e.id);
    else if (ownerOfBadge) d = liveDelta(ownerOfBadge);
    else if (labelFlow) { const a = liveDelta(labelFlow.from), b = liveDelta(labelFlow.to); d = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
    const dim = (node || ownerOfBadge || labelFlow || e.kind === 'line') && dimmed(node ? e.id : ownerOfBadge || labelFlow?.el || e.id);
    const wrap = (child: React.ReactNode) => <g key={e.id} transform={d[0] || d[1] ? `translate(${d[0]} ${d[1]})` : undefined} opacity={dim ? 0.13 : undefined}>{child}</g>;
    if (e.kind === 'shape') {
      const cat = node?.ov.category && node.ov.category !== node.category ? catMap[node.ov.category] : undefined;
      return wrap(<ShapeEl e={e} cat={cat} lines={node?.ov.lines} gradId={`g-${s!.id}-${e.id}`} />);
    }
    if (e.kind === 'pic') return wrap(<image href={e.src} x={e.x} y={e.y} width={e.w} height={e.h} preserveAspectRatio="none" transform={e.rot ? `rotate(${e.rot} ${e.x + e.w / 2} ${e.y + e.h / 2})` : undefined} />);
    if (e.kind === 'line' && e.line) {
      const f = model.flowByEl.get(e.id);
      const isSel = sel === e.id;
      const notInData = !!coh?.drawnNotInData.some((x) => x.el === e.id);
      const ln = e.line;
      const mode = f && s!.overrides[e.id]?.mode;
      const head = mode ? (mode === 'bidirectionnel' ? 'triangle' : null) : ln.head;
      const tail = mode ? (mode === 'identification' ? null : 'triangle') : ln.tail;
      const pts = flowPoints(e);
      const color = isSel ? '#f59e0b' : filter === 'incoherences' && notInData ? '#ea580c' : ln.color;
      return (
        <g key={e.id} opacity={dim ? 0.13 : undefined}>
          <path d={linePath(pts, e.curve)} fill="none" stroke={color} strokeWidth={isSel ? Math.max(2.5, ln.width * 2) : filter === 'incoherences' && notInData ? 2 : ln.width} strokeOpacity={ln.alpha !== 1 ? ln.alpha : undefined}
            strokeDasharray={dashArray(mode === 'manuel' ? 'dash' : mode === 'identification' ? 'sysDot' : ln.dash, ln.width)}
            markerStart={head ? `url(#${markerId(markerColors.has(color) ? color : '#000000')})` : undefined} markerEnd={tail ? `url(#${markerId(markerColors.has(color) ? color : '#000000')})` : undefined} />
          {f && <path d={linePath(pts, e.curve)} fill="none" stroke="transparent" strokeWidth={8} style={{ cursor: 'pointer' }} onClick={(ev) => { ev.stopPropagation(); setSel(e.id); }} />}
        </g>
      );
    }
    if (e.kind === 'table' && e.rows) return wrap(
      <foreignObject x={e.x} y={e.y} width={e.w} height={e.h}><table style={{ width: '100%', fontSize: 8, borderCollapse: 'collapse' }}><tbody>{e.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={{ border: '1px solid #999', padding: 2 }}>{c}</td>)}</tr>)}</tbody></table></foreignObject>,
    );
    return null;
  };

  const selNode = sel && model ? model.nodes.get(sel) : null;
  const selFlow = sel && model ? model.flowByEl.get(sel) : null;
  const selData = sel && sel.startsWith('L') && coh ? coh.dataNotDrawn.find((x) => 'L' + x.link_id === sel) : null;
  const nodeName = (el: string) => { const n = model?.nodes.get(el); return (n?.ov.lines || n?.lines || ['?'])[0]; };
  const reportOf = (id: number) => report?.domains.find((d) => d.id === id);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Domaines */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {list.map((d) => {
          const r = reportOf(d.id); const issues = r ? r.unmapped + r.actors + r.hosting + r.exposure + r.smtp + r.drawnNotInData + r.dataNotDrawn : 0;
          return (
            <button key={d.id} type="button" onClick={() => setCurrent(d.id)} title={r ? `${r.mapped}/${r.apps} logiciels rattachés · ${issues} point(s) de cohérence` : ''}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: `1px solid ${current === d.id ? '#1F497D' : '#cbd5e1'}`, background: current === d.id ? '#1F497D' : '#fff', color: current === d.id ? '#fff' : '#1e293b', borderRadius: 999, padding: '5px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
              {d.domain}{issues > 0 && <span style={{ ...pill('#fff', '#ea580c'), fontSize: 10, padding: '0 6px' }}>{issues}</span>}
            </button>
          );
        })}
        <button type="button" onClick={() => setCurrent(UNDEFINED)} title="Applications du référentiel présentes sur aucun schéma de domaine"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: `1px dashed ${current === UNDEFINED ? '#7c2d12' : '#ea580c'}`, background: current === UNDEFINED ? '#7c2d12' : '#fff7ed', color: current === UNDEFINED ? '#fff' : '#9a3412', borderRadius: 999, padding: '5px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
          À définir{report && <span style={{ ...pill('#fff', '#ea580c'), fontSize: 10, padding: '0 6px' }}>{report.absent.length}</span>}
        </button>
        {canEdit && <button type="button" style={{ ...btn(), padding: '4px 10px', borderRadius: 999 }} onClick={createDomain} title="Créer un domaine vierge (ex. DSI)"><Plus size={13} /> Domaine</button>}
        <span style={{ flex: 1 }} />
        <button type="button" style={{ ...btn(), background: showGlobal ? '#ede9fe' : '#fff' }} onClick={() => { setShowGlobal(!showGlobal); loadReport(); }}><ScanSearch size={14} /> Cohérence globale</button>
      </div>

      {showGlobal && report && (
        <div style={{ ...card, padding: 12, fontSize: 12.5 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <strong style={{ fontSize: 14, flex: 1 }}>Cohérence globale schémas de domaine ↔ cartographie</strong>
            <span style={{ color: '#64748b' }}>{report.on_schemas} objets du référentiel présents sur au moins un schéma · {report.absent.length} applications absentes de tous les schémas · {report.hostingUnknown} sans hébergement renseigné</span>
            <button type="button" onClick={() => setShowGlobal(false)} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={14} /></button>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>{['Domaine', 'Logiciels rattachés', 'Absents du référentiel', 'Acteurs à rattacher', 'Hébergement', 'Exposition Internet', 'Relais SMTP', 'Flux dessinés absents des données', 'Flux des données non dessinés'].map((h) => <th key={h} style={{ textAlign: 'left', fontSize: 11, color: '#64748b', padding: '4px 6px', borderBottom: '1px solid #e2e8f0' }}>{h}</th>)}</tr></thead>
            <tbody>
              {report.domains.map((d) => (
                <tr key={d.id} onClick={() => setCurrent(d.id)} style={{ cursor: 'pointer', background: d.id === current ? '#f5f3ff' : undefined }}>
                  <td style={{ padding: '4px 6px', fontWeight: 600 }}>{d.domain}</td>
                  <td style={{ padding: '4px 6px' }}>{d.mapped} / {d.apps}</td>
                  {[d.unmapped, d.actors, d.hosting, d.exposure, d.smtp, d.drawnNotInData, d.dataNotDrawn].map((v, i) => <td key={i} style={{ padding: '4px 6px', color: v ? '#c2410c' : '#16a34a', fontWeight: 700 }}>{v || '✓'}{i === 4 && d.smtpVerify ? <span style={{ color: '#a16207', fontWeight: 400, fontSize: 11 }}> +{d.smtpVerify} à vérifier</span> : null}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {report.absent.length > 0 && (
            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Applications du référentiel absentes de tous les schémas ({report.absent.length})</summary>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: 4, marginTop: 6 }}>
                {report.absent.map((a) => (
                  <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0' }}>
                    <span style={{ flex: 1 }}><ObjLink o={graph.byId.get(a.id)} /> <span style={{ color: '#94a3b8', fontSize: 11 }}>{a.hosting || 'hébergement ?'}</span></span>
                    {canEdit && (
                      <select defaultValue="" style={{ ...input, padding: '2px 4px', fontSize: 11.5 }} onChange={(e) => { const sid = Number(e.target.value); const o = graph.byId.get(a.id); if (sid && o) { setPendingAdd({ schema: sid, obj: o }); setCurrent(sid); } e.target.value = ''; }}>
                        <option value="">Placer dans…</option>
                        {list.map((d) => <option key={d.id} value={d.id}>{d.domain}</option>)}
                      </select>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}

      {/* Barre d'outils */}
      {current !== UNDEFINED && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <label style={{ fontSize: 12, color: '#475569' }}>Afficher{' '}
          <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} style={{ ...input, padding: '4px 8px' }}>
            <option value="tout">tout le schéma</option>
            <option value="absentes">uniquement les logiciels absents du référentiel</option>
            <option value="incoherences">les incohérences avec les données</option>
            <option value="internet">les logiciels exposés sur Internet</option>
            <option value="smtp">les logiciels qui envoient des mails (relais SMTP)</option>
            <option value="ecosystemes">les écosystèmes applicatifs</option>
          </select>
        </label>
        <span style={{ flex: 1 }} />
        {busy && <span style={{ fontSize: 12, color: '#6d28d9' }}>{busy}</span>}
        {canEdit && <button type="button" style={{ ...btn(), background: edit ? '#ede9fe' : '#fff' }} onClick={() => { setEdit(!edit); setLinking(null); }}><Move size={14} /> {edit ? 'Mode édition actif' : 'Modifier le schéma'}</button>}
        {canEdit && edit && <button type="button" style={btn()} onClick={addBox}><Plus size={14} /> Logiciel</button>}
        {canEdit && edit && <button type="button" style={{ ...btn(), background: linking !== null ? '#fef3c7' : '#fff' }} onClick={() => setLinking(linking !== null ? null : '')}><ArrowRightLeft size={14} /> {linking !== null ? (linking ? 'Cliquez la boîte d\'arrivée…' : 'Cliquez la boîte de départ…') : 'Flux'}</button>}
        {s?.document_id && <button type="button" style={btn()} onClick={downloadSource} title={s.source_file}><Download size={14} /> PowerPoint source</button>}
        {meta.me.admin && s && !s.document_id && <button type="button" style={{ ...btn(), color: '#991b1b' }} onClick={deleteDomain}><Trash2 size={14} /> Supprimer le domaine</button>}
        {meta.me.admin && <button type="button" style={btn()} onClick={() => fileRef.current?.click()} title="Reprise d'un PowerPoint « Cartographie domaine … » (les rattachements et modifications faites ici sont conservés)"><Upload size={14} /> Importer un PowerPoint</button>}
        <input ref={fileRef} type="file" accept=".pptx" multiple hidden onChange={(e) => importFiles(e.target.files)} />
      </div>}

      {current === UNDEFINED ? (
        <ADefinir report={report} domains={list} canEdit={canEdit} onPlace={(sid, o) => { setPendingAdd({ schema: sid, obj: o }); setCurrent(sid); }} />
      ) : !s || !model || !coh ? <Empty>Chargement du schéma…</Empty> : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: sel ? 'minmax(0,1fr) 340px' : 'minmax(0,1fr)', gap: 10, alignItems: 'start' }}>
            <div style={{ ...card, padding: 6, overflow: 'auto', cursor: linking !== null ? 'crosshair' : undefined }}>
              <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block', userSelect: 'none', background: '#fff' }}
                onPointerMove={onMove} onClick={() => !drag && setSel(null)}>
                <defs>
                  {[...markerColors].map((c) => (
                    <marker key={c} id={markerId(c)} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                      <path d="M0,0 L10,5 L0,10 z" fill={c} />
                    </marker>
                  ))}
                </defs>
                {s.slide.elements.map(renderEl)}

                {/* Boîtes ajoutées dans l'application */}
                {[...model.nodes.values()].filter((n) => n.added && !n.ov.hidden).map((n) => {
                  const b = liveBox(n.el)!; const c = catMap[n.ov.category || 'sujet'] || cats[0];
                  return (
                    <g key={n.el} transform={`translate(${b[0]} ${b[1]})`} opacity={dimmed(n.el) ? 0.13 : undefined}>
                      <rect width={b[2]} height={b[3]} fill={c?.fill || '#1F497D'} stroke="#003166" strokeWidth={0.75} style={{ filter: 'drop-shadow(1.5px 1.5px 1.2px rgba(0,0,0,.35))' }} />
                      <ShapeText t={{ paras: [], anchor: 'ctr', wrap: true, ins: [4, 2, 4, 2] }} w={b[2]} h={b[3]} override={n.lines} fg={c?.fg || '#fff'} />
                    </g>
                  );
                })}

                {/* Flux ajoutés au schéma (boîtes non rattachées) */}
                {model.flows.filter((f) => f.added && !f.hidden).map((f) => {
                  const a = liveBox(f.from), b = liveBox(f.to);
                  if (!a || !b) return null;
                  const p1 = borderPoint(a, center(b)), p2 = borderPoint(b, center(a));
                  const mid: [number, number] = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
                  const isSel = sel === f.el;
                  return (
                    <g key={f.el} opacity={dimmed(f.el) ? 0.13 : undefined}>
                      <path d={linePath([p1, p2])} stroke={isSel ? '#f59e0b' : '#000'} strokeWidth={isSel ? 2.5 : 1} fill="none" strokeDasharray={dashArray(f.mode === 'manuel' ? 'dash' : f.mode === 'identification' ? 'sysDot' : null, 1)}
                        markerEnd={f.mode !== 'identification' ? `url(#${markerId('#000000')})` : undefined} markerStart={f.mode === 'bidirectionnel' ? `url(#${markerId('#000000')})` : undefined} />
                      <path d={linePath([p1, p2])} stroke="transparent" strokeWidth={8} fill="none" style={{ cursor: 'pointer' }} onClick={(ev) => { ev.stopPropagation(); setSel(f.el); }} />
                      {f.label && <text x={mid[0] + 3} y={mid[1] - 3} fontSize={8} fontFamily="Arial" fill="#000">{f.label}</text>}
                    </g>
                  );
                })}

                {/* Flux présents dans les données mais absents du dessin : générés automatiquement */}
                {coh.dataNotDrawn.map((f) => {
                  const a = liveBox(f.from), b = liveBox(f.to);
                  if (!a || !b) return null;
                  const p1 = borderPoint(a, center(b)), p2 = borderPoint(b, center(a));
                  const mid: [number, number] = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
                  const id = 'L' + f.link_id; const isSel = sel === id;
                  return (
                    <g key={id} opacity={dimmed(id) ? 0.13 : undefined}>
                      <path d={linePath([p1, p2])} stroke={isSel ? '#f59e0b' : DATA_COLOR} strokeWidth={isSel ? 2.5 : 1.2} fill="none" strokeDasharray="5 2"
                        markerEnd={`url(#${markerId(DATA_COLOR)})`} markerStart={f.bidirectional ? `url(#${markerId(DATA_COLOR)})` : undefined} />
                      <path d={linePath([p1, p2])} stroke="transparent" strokeWidth={8} fill="none" style={{ cursor: 'pointer' }} onClick={(ev) => { ev.stopPropagation(); setSel(id); }}><title>Flux issu des données de la cartographie{f.name ? ` : ${f.name}` : ''}</title></path>
                      {f.name && <text x={mid[0] + 3} y={mid[1] - 3} fontSize={7.5} fontStyle="italic" fontFamily="Arial" fill={DATA_COLOR}>{f.name.slice(0, 40)}</text>}
                    </g>
                  );
                })}

                {/* Écosystèmes : liaison des composants vers l'application socle */}
                {filter === 'ecosystemes' && [...model.nodes.values()].filter((n) => !n.ov.hidden).map((n) => {
                  const o = objOf(n.el); const root = ecoRoot(o);
                  if (!o || !root || root.id === o.id) return null;
                  const rootEl = Object.entries(s.mapping).find(([, m]) => m.object_id === root.id)?.[0];
                  const a = liveBox(n.el), b = rootEl ? liveBox(rootEl) : null;
                  if (!a || !b) return null;
                  return <path key={'eco' + n.el} d={linePath([center(a), center(b)])} stroke={ecoColor(root.id)} strokeWidth={2} strokeDasharray="2 3" fill="none" pointerEvents="none" opacity={0.8} />;
                })}

                {/* Pastilles et zones cliquables des boîtes */}
                {[...model.nodes.values()].filter((n) => !n.ov.hidden).map((n) => {
                  const b = liveBox(n.el)!; const o = objOf(n.el);
                  const isSel = sel === n.el || linking === n.el;
                  const root = ecoRoot(o);
                  const flagged = filter === 'incoherences' && focus.has(n.el);
                  return (
                    <g key={'hit' + n.el}>
                      {internetOf(n) && !dimmed(n.el) && <InternetBadge x={b[0] + b[2] - 30} y={b[1] - 6} />}
                      {smtpOf(n) && !dimmed(n.el) && !(n.badges || []).some((x) => badgeTypes[x] === 'smtp') && <SmtpBadge x={b[0] - 6} y={b[1] + b[3] - 6} />}
                      {root && filter === 'ecosystemes' && (
                        <g transform={`translate(${b[0]} ${b[1] + b[3] + 1})`} pointerEvents="none">
                          <rect width={Math.min(b[2], 8 + root.name.length * 3.6)} height={9} rx={2} fill={ecoColor(root.id)} />
                          <text x={3} y={6.6} fontSize={6} fontWeight={700} fontFamily="Arial" fill="#fff">{root.id === o!.id ? '◆ ' : '◇ '}{root.name.replace(/^module\s+/i, '').slice(0, 34)}</text>
                        </g>
                      )}
                      {flagged && <rect x={b[0] - 2.5} y={b[1] - 2.5} width={b[2] + 5} height={b[3] + 5} fill="none" stroke="#ea580c" strokeWidth={1.6} strokeDasharray="4 2" rx={3} pointerEvents="none" />}
                      {(() => {
                        // serveur : déclaré seulement (voile + contour pointillé) ou vu dans Studio IRS (point d'état)
                        const st = o ? statutDe(irsStatuts, o) : null;
                        if (!st || dimmed(n.el)) return null;
                        return st.statut === 'vu'
                          ? <circle cx={b[0] + b[2] - 1} cy={b[1] + 1} r={3.6} fill={couleurEtat(st)} stroke="#fff" strokeWidth={1} pointerEvents="none"><title>{infoBulle(st)}</title></circle>
                          : <rect x={b[0]} y={b[1]} width={b[2]} height={b[3]} fill="#f8fafc" fillOpacity={0.45} stroke="#64748b" strokeWidth={1.2} strokeDasharray="4 3" pointerEvents="none" />;
                      })()}
                      <rect x={b[0] - 1.5} y={b[1] - 1.5} width={b[2] + 3} height={b[3] + 3} fill="transparent" rx={2}
                        stroke={isSel ? '#f59e0b' : 'transparent'} strokeWidth={2.5}
                        style={{ cursor: linking !== null ? 'crosshair' : edit ? 'move' : 'pointer' }}
                        onPointerDown={(ev) => onNodeDown(ev, n.el)}
                        onPointerUp={(ev) => { ev.stopPropagation(); if (linking === '') { setLinking(n.el); return; } onUp(n.el); }}
                        onClick={(ev) => ev.stopPropagation()}
                        onDoubleClick={() => { if (o) openObject(o.id); else if (n.ref_domain) gotoDomain(n.ref_domain); }}>
                        <title>{(n.ov.lines || n.lines).join('\n')}{o ? `\n→ fiche : ${o.name}` : '\n→ absent du référentiel'}{n.ref_domain ? `\n→ voir le domaine « ${n.ref_domain} »` : ''}</title>
                      </rect>
                    </g>
                  );
                })}
              </svg>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', padding: '6px 4px 2px', fontSize: 11, color: '#475569', alignItems: 'center' }}>
                {cats.map((c) => <span key={c.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span style={{ width: 12, height: 10, background: c.fill, border: '1px solid #003166' }} />{c.label}</span>)}
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Globe size={12} color="#0e7490" /> exposé sur Internet (reverse proxy)</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Mail size={12} color="#1d4ed8" /> envoie des mails par notre relais SMTP</span>
                <span style={{ color: DATA_COLOR }}>╌▶ flux présent dans les données, non dessiné sur le PowerPoint</span>
                <LegendeIrs />
                <span style={{ flex: 1 }} />
                <span style={{ color: '#94a3b8' }}>Source : {s.source_file} · importé le {new Date(s.imported_at).toLocaleDateString('fr-FR')}{s.updated_by ? ` · modifié par ${s.updated_by} le ${new Date(s.updated_at).toLocaleDateString('fr-FR')}` : ''}</span>
              </div>
            </div>

            {/* Panneau de détail */}
            {sel && (selNode || selFlow || selData) && (
              <div style={{ ...card, padding: 12, fontSize: 12.5, position: 'sticky', top: 10, display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '85vh', overflowY: 'auto' }}>
                <div style={{ display: 'flex', alignItems: 'start', gap: 6 }}>
                  <strong style={{ flex: 1 }}>{selNode ? (selNode.ov.lines || selNode.lines)[0] : selData ? 'Flux issu des données' : 'Flux dessiné'}</strong>
                  <button type="button" onClick={() => setSel(null)} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={14} /></button>
                </div>

                {selNode && (() => {
                  const n = selNode; const o = objOf(n.el); const catKey = catOf(n); const c = catMap[catKey];
                  const zone = zoneOf(n.el); const external = zone === 'externe';
                  const app = isApp(n);
                  const hostRoot = o && !hostingZone(o.attrs?.type) && s.ecosystems[String(o.id)] ? graph.byId.get(s.ecosystems[String(o.id)]) : undefined;
                  const hostType = o ? (o.attrs?.type || hostRoot?.attrs?.type) : undefined;
                  const hz = hostingZone(hostType);
                  const ext = o ? /externe/i.test(o.attrs?.external || '') : false;
                  const sendsMail = o ? s.smtp_apps.includes(o.id) : false;
                  const relay: boolean | null = o?.attrs?.mail_relay ? o.attrs.mail_relay === RELAY : null;
                  const flows = model.flows.filter((f) => !f.hidden && (f.from === n.el || f.to === n.el));
                  const dataFlows = coh.dataNotDrawn.filter((f) => f.from === n.el || f.to === n.el);
                  const sugg = (s.suggestions[n.el] || []).map((x) => ({ o: graph.byId.get(x.id), score: x.score })).filter((x) => x.o);
                  const root = ecoRoot(o);
                  const members = root ? Object.entries(s.ecosystems).filter(([, p]) => p === root.id).map(([cid]) => graph.byId.get(Number(cid))).filter(Boolean) as Obj[] : [];
                  return (
                    <>
                      <div style={{ color: '#475569', whiteSpace: 'pre-line' }}>{(n.ov.lines || n.lines).slice(1).join('\n')}</div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {c && !external && <span style={pill(c.fg === '#FFFFFF' ? '#fff' : c.fg, c.fill)}>{c.label}</span>}
                        <span style={pill('#334155', '#e2e8f0')}>{ZONES[zone]}</span>
                      </div>
                      {n.ref_domain && <button type="button" style={btn()} onClick={() => gotoDomain(n.ref_domain!)}><Link2 size={13} /> Voir le domaine « {n.ref_domain} »</button>}
                      {canEdit && o && app && (
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                          <select id={`dom-${n.el}`} defaultValue="" style={{ ...input, padding: '3px 6px', fontSize: 11.5, flex: 1, minWidth: 120 }}>
                            <option value="">Autre domaine…</option>
                            {list.filter((d) => d.id !== s.id).map((d) => <option key={d.id} value={d.id}>{d.domain}</option>)}
                          </select>
                          <button type="button" style={smallBtn} title="Ajouter aussi ce logiciel sur l'autre domaine" onClick={() => sendToDomain(n.el, Number((document.getElementById(`dom-${n.el}`) as HTMLSelectElement).value), false)}><Plus size={11} /> aussi</button>
                          <button type="button" style={smallBtn} title="Retirer de ce domaine et placer sur l'autre" onClick={() => sendToDomain(n.el, Number((document.getElementById(`dom-${n.el}`) as HTMLSelectElement).value), true)}><Move size={11} /> déplacer</button>
                        </div>
                      )}

                      {/* Rattachement */}
                      <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8 }}>
                        <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>{external ? 'Acteur de la cartographie' : 'Fiche du référentiel'}</div>
                        {o ? <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><ObjLink o={o} /><span style={{ fontSize: 10.5, color: '#94a3b8' }}>({s.mapping[n.el]?.manual ? 'manuel' : 'automatique'})</span></div>
                          : <div style={{ color: '#c2410c' }}>{external ? 'Acteur non rattaché' : app ? 'Absent du référentiel' : 'Non rattaché'}</div>}
                        {!o && sugg.length > 0 && (
                          <div style={{ marginTop: 6 }}>
                            <div style={{ fontSize: 11, color: '#94a3b8' }}>Correspondances probables</div>
                            {sugg.slice(0, 4).map((x) => (
                              <button key={x.o!.id} type="button" disabled={!canEdit} onClick={() => save(n.el, { object_id: x.o!.id })}
                                style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 6, border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', padding: '4px 8px', marginTop: 3, cursor: canEdit ? 'pointer' : 'default', fontSize: 12 }}>
                                <span style={{ flex: 1, textAlign: 'left' }}>{x.o!.name}</span><span style={{ color: x.score >= 70 ? '#16a34a' : '#94a3b8', fontSize: 11 }}>{x.score} %</span>{canEdit && <Link2 size={12} />}
                              </button>
                            ))}
                          </div>
                        )}
                        {canEdit && (
                          <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
                            <ObjectPicker types={external ? ['entity', 'application'] : ['application', 'service', 'module', 'database', 'annuaire', 'entity']} value={o?.id ?? null} placeholder="Rattacher à…" onChange={(x) => save(n.el, { object_id: x?.id ?? null })} />
                            {o && <button type="button" title="Détacher" style={{ border: 'none', background: 'none', cursor: 'pointer' }} onClick={() => save(n.el, { object_id: null })}><X size={14} color="#991b1b" /></button>}
                          </div>
                        )}
                        {canEdit && !o && !external && <button type="button" style={{ ...btn(), marginTop: 6 }} onClick={() => createApp(n.el, n.ov.lines || n.lines)}><Plus size={13} /> Créer la fiche application</button>}
                        {canEdit && !o && external && <button type="button" style={{ ...btn(), marginTop: 6 }} onClick={() => createActors([n.el])}><Plus size={13} /> Créer l'acteur « {n.lines.join(' ')} »</button>}
                      </div>

                      {/* Cohérence avec la fiche */}
                      {o && o.type === 'application' && app && (
                        <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ fontSize: 11, color: '#94a3b8' }}>Cohérence avec la fiche</div>
                          <div>{hz === zone ? <CheckCircle2 size={13} color="#16a34a" /> : <AlertTriangle size={13} color="#c2410c" />} Hébergement : fiche « {hostType || 'non renseigné'} »{hostRoot ? ` (hérité de ${hostRoot.name})` : ''}, schéma {zone === 'saas' ? 'SI externe' : 'SI interne'}
                            {hz !== zone && canEdit && <button type="button" style={{ ...btn(), padding: '2px 8px', marginTop: 4 }} onClick={() => fixObject(o.id, 'type', zone === 'onprem' ? 'On Premise' : 'SaaS')}>Mettre la fiche à « {zone === 'onprem' ? 'On Premise' : 'SaaS'} »</button>}
                            {hz !== zone && hz && <div style={{ fontSize: 11, color: '#64748b' }}>…ou déplacez la boîte dans la zone {hz === 'saas' ? '« SI externes »' : '« SI interne »'}.</div>}
                          </div>
                          {zone === 'onprem' ? (
                            <div>{internetOf(n) === ext ? <CheckCircle2 size={13} color="#16a34a" /> : <AlertTriangle size={13} color="#c2410c" />} Exposition Internet (reverse proxy) : schéma {internetOf(n) ? 'oui' : 'non'}, fiche « {o.attrs?.external || 'non renseignée'} »
                              {internetOf(n) !== ext && canEdit && <button type="button" style={{ ...btn(), padding: '2px 8px', marginTop: 4 }} onClick={() => fixObject(o.id, 'external', internetOf(n) ? 'Interne et Externe' : 'Interne')}>Mettre la fiche à « {internetOf(n) ? 'Interne et Externe' : 'Interne'} »</button>}
                            </div>
                          ) : <div style={{ color: '#64748b' }}><Globe size={13} /> Exposition Internet : sans objet pour un SaaS / IaaS (fiche « {o.attrs?.external || 'non renseignée'} »)</div>}
                          <div>{relay === smtpOf(n) || (relay === null && !smtpOf(n) && !sendsMail) ? <CheckCircle2 size={13} color="#16a34a" /> : relay === null && !smtpOf(n) ? <AlertTriangle size={13} color="#a16207" /> : <AlertTriangle size={13} color="#c2410c" />} Relais SMTP : schéma {smtpOf(n) ? 'oui' : 'non'}, fiche « {o.attrs?.mail_relay || 'non renseigné'} »{sendsMail ? ' · envoie des mails (données Mercator)' : ''}
                            {canEdit && relay !== true && <button type="button" style={{ ...btn(), padding: '2px 8px', marginTop: 4 }} onClick={async () => { await fixObject(o.id, 'smtp', true); if (!smtpOf(n)) save(n.el, { override: { ...n.ov, smtp: true } }); }}>Passe par notre relais</button>}
                            {canEdit && relay !== false && (smtpOf(n) || sendsMail) && <button type="button" style={{ ...btn(), padding: '2px 8px', marginTop: 4, marginLeft: 4 }} onClick={async () => { await fixObject(o.id, 'mail_relay', NO_RELAY); if (smtpOf(n)) save(n.el, { override: { ...n.ov, smtp: false } }); }}>N'y passe pas</button>}
                            {canEdit && relay === true && !smtpOf(n) && <button type="button" style={{ ...btn(), padding: '2px 8px', marginTop: 4 }} onClick={() => save(n.el, { override: { ...n.ov, smtp: true } })}>Ajouter le badge SMTP au schéma</button>}
                          </div>
                        </div>
                      )}

                      {/* Écosystème */}
                      {o && o.type === 'application' && (
                        <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8 }}>
                          <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 4 }}><Network size={11} /> Écosystème applicatif</div>
                          {root ? (
                            <div>{root.id === o.id ? <>Application socle de l'écosystème : {members.map((m, i) => <span key={m.id}>{i ? ', ' : ''}<ObjLink o={m} showIcon={false} /></span>)}</> : <>Composant de l'écosystème <ObjLink o={root} /></>}</div>
                          ) : <div style={{ color: '#94a3b8' }}>Aucun</div>}
                          {canEdit && root?.id !== o.id && (
                            <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
                              <ObjectPicker types={['application']} exclude={[o.id]} value={root && root.id !== o.id ? root.id : null} placeholder="Fait partie de l'écosystème de…" onChange={(x) => setEcosystem(o, x)} />
                            </div>
                          )}
                        </div>
                      )}

                      {(flows.length > 0 || dataFlows.length > 0) && (
                        <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8 }}>
                          <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>Flux ({flows.length + dataFlows.length})</div>
                          {flows.map((f) => {
                            const missing = coh.drawnNotInData.some((x) => x.el === f.el);
                            return (
                              <button key={f.el} type="button" onClick={() => setSel(f.el)} style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', padding: '2px 0', cursor: 'pointer', fontSize: 12 }}>
                                {f.from === n.el ? '→' : '←'}{f.mode === 'bidirectionnel' ? '⇄' : ''} {nodeName(f.from === n.el ? f.to : f.from)}{f.label ? <span style={{ color: '#64748b' }}> — {f.label}</span> : null}
                                {missing && <span style={{ color: '#c2410c', fontSize: 11 }}> · absent des données</span>}
                              </button>
                            );
                          })}
                          {dataFlows.map((f) => (
                            <button key={f.link_id} type="button" onClick={() => setSel('L' + f.link_id)} style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', padding: '2px 0', cursor: 'pointer', fontSize: 12, color: DATA_COLOR }}>
                              {f.from === n.el ? '→' : '←'} {nodeName(f.from === n.el ? f.to : f.from)}{f.name ? ` — ${f.name}` : ''} · issu des données
                            </button>
                          ))}
                        </div>
                      )}

                      {canEdit && (
                        <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {!external && (
                            <label style={{ fontSize: 11.5, color: '#475569' }}>Catégorie (nomenclature)
                              <select value={catKey} onChange={(e) => save(n.el, { override: { ...n.ov, category: e.target.value } })} style={{ ...input, width: '100%', marginTop: 3 }}>
                                {cats.map((c2) => <option key={c2.key} value={c2.key}>{c2.label}</option>)}
                              </select>
                            </label>
                          )}
                          {app && (
                            <>
                              <label style={{ fontSize: 12, display: zone === 'onprem' || internetOf(n) ? undefined : 'none' }}><input type="checkbox" checked={internetOf(n)} onChange={(e) => save(n.el, { override: { ...n.ov, internet: e.target.checked } })} /> Exposé sur Internet (reverse proxy)</label>
                              <label style={{ fontSize: 12 }}><input type="checkbox" checked={smtpOf(n)} onChange={(e) => save(n.el, { override: { ...n.ov, smtp: e.target.checked } })} /> Envoie des mails par notre relais SMTP</label>
                            </>
                          )}
                          {editLines === null ? (
                            <button type="button" style={btn()} onClick={() => setEditLines((n.ov.lines || n.lines).join('\n'))}><Pencil size={13} /> Modifier le texte</button>
                          ) : (
                            <>
                              <textarea value={editLines} onChange={(e) => setEditLines(e.target.value)} rows={4} style={{ ...input, resize: 'vertical' }} />
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button type="button" style={btn(true)} onClick={() => { save(n.el, { override: { ...n.ov, lines: editLines.split('\n') } }); setEditLines(null); }}>Enregistrer</button>
                                <button type="button" style={btn()} onClick={() => setEditLines(null)}>Annuler</button>
                              </div>
                            </>
                          )}
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {!n.added && Object.keys(n.ov).length > 0 && <button type="button" style={btn()} onClick={() => save(n.el, { override: null })} title="Revenir au dessin du PowerPoint"><RotateCcw size={13} /> Original</button>}
                            {n.added
                              ? <button type="button" style={{ ...btn(), color: '#991b1b' }} onClick={() => { if (confirm('Supprimer ce logiciel du schéma ? (la fiche du référentiel n\'est pas supprimée)')) { save(n.el, { override: null }); setSel(null); } }}><Trash2 size={13} /> Supprimer</button>
                              : <button type="button" style={{ ...btn(), color: '#991b1b' }} onClick={() => { if (confirm('Retirer ce logiciel du schéma ? (il reste dans le PowerPoint source et peut être rétabli ; la fiche du référentiel n\'est pas supprimée)')) { save(n.el, { override: { ...n.ov, hidden: true } }); setSel(null); } }}><EyeOff size={13} /> Retirer du schéma</button>}
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}

                {selFlow && (() => {
                  const f = selFlow; const ov = s.overrides[f.el] || {};
                  const oa = objOf(f.from), ob = objOf(f.to);
                  const data = dataLinksBetween(oa?.id, ob?.id);
                  const missing = coh.drawnNotInData.find((x) => x.el === f.el);
                  return (
                    <>
                      <div><button type="button" style={{ ...btn(), padding: '2px 6px' }} onClick={() => setSel(f.from)}>{nodeName(f.from)}</button> {f.mode === 'bidirectionnel' ? '⇄' : '→'} <button type="button" style={{ ...btn(), padding: '2px 6px' }} onClick={() => setSel(f.to)}>{nodeName(f.to)}</button></div>
                      <div><span style={{ color: '#94a3b8' }}>Type :</span> {MODES[f.mode] || f.mode}</div>
                      {f.label && <div><span style={{ color: '#94a3b8' }}>Libellé :</span> {f.label}</div>}
                      <div>
                        {data.length ? <span style={{ color: '#16a34a' }}><CheckCircle2 size={13} /> Présent dans les données : {data.map((l) => l.attrs.name || 'flux').join(', ')}</span>
                          : missing ? <span style={{ color: '#c2410c' }}><AlertTriangle size={13} /> Absent des données de la cartographie</span>
                            : <span style={{ color: '#94a3b8' }}>Rattachez les deux boîtes pour le reporter dans les données.</span>}
                      </div>
                      {missing && canEdit && <button type="button" style={btn(true)} onClick={() => createDataFlow({ source_id: missing.source_id, target_id: missing.target_id, label: f.label, mode: f.mode })}><Workflow size={13} /> Créer ce flux dans les données</button>}
                      {canEdit && (
                        <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <label style={{ fontSize: 11.5, color: '#475569' }}>Type de flux
                            <select value={f.mode} onChange={(e) => save(f.el, { override: { ...ov, mode: e.target.value } })} style={{ ...input, width: '100%', marginTop: 3 }}>
                              {Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          </label>
                          <label style={{ fontSize: 11.5, color: '#475569' }}>Libellé
                            <input defaultValue={f.label || ''} key={f.el} onBlur={(e) => e.target.value !== (f.label || '') && save(f.el, { override: { ...ov, label: e.target.value } })} style={{ ...input, width: '100%', marginTop: 3, boxSizing: 'border-box' }} />
                          </label>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {!f.added && Object.keys(ov).length > 0 && <button type="button" style={btn()} onClick={() => save(f.el, { override: null })}><RotateCcw size={13} /> Original</button>}
                            <button type="button" style={{ ...btn(), color: '#991b1b' }} onClick={async () => {
                              if (!confirm('Supprimer ce flux du schéma ?')) return;
                              if (data.length && confirm(`Ce flux existe aussi dans les données de la cartographie (${data.length}). Le supprimer également des données ?\n(sinon il réapparaîtra en violet, généré depuis les données)`)) await deleteDataLinks(data.map((l) => l.id));
                              await save(f.el, f.added ? { override: null } : { override: { ...ov, hidden: true } }); setSel(null);
                            }}><Trash2 size={13} /> Supprimer</button>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}

                {selData && (() => {
                  const l = graph.g.links.find((x) => x.id === selData.link_id);
                  return (
                    <>
                      <div><ObjLink o={graph.byId.get(selData.source_id)} /> {selData.bidirectional ? '⇄' : '→'} <ObjLink o={graph.byId.get(selData.target_id)} /></div>
                      {selData.name && <div><span style={{ color: '#94a3b8' }}>Intitulé :</span> {selData.name}</div>}
                      {l?.attrs.protocol && <div><span style={{ color: '#94a3b8' }}>Protocole :</span> {l.attrs.protocol}</div>}
                      <div style={{ color: DATA_COLOR, fontSize: 12 }}>Ce flux existe dans les données de la cartographie mais n'est pas dessiné sur le PowerPoint : il est généré automatiquement sur le schéma.</div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" style={btn()} onClick={() => openObject(selData.source_id)}><Pencil size={13} /> Modifier (fiche source)</button>
                        {canEdit && <button type="button" style={{ ...btn(), color: '#991b1b' }} onClick={() => { if (confirm('Supprimer ce flux des données de la cartographie ?')) { deleteDataLinks([selData.link_id]); setSel(null); } }}><Trash2 size={13} /> Supprimer des données</button>}
                      </div>
                    </>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Contrôle de cohérence du domaine */}
          <div style={{ ...card, padding: 12, fontSize: 12.5 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <ScanSearch size={16} color="#6d28d9" /><strong style={{ fontSize: 14, flex: 1 }}>Cohérence du domaine « {s.domain} » avec la cartographie</strong>
              <span style={{ color: '#64748b' }}>{coh.mapped} / {coh.apps} logiciels présents dans le référentiel</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
              <CohSection title="Logiciels absents du référentiel" items={coh.unmapped} render={(u) => {
                const top = (s.suggestions[u.el] || [])[0]; const o = top ? graph.byId.get(top.id) : null;
                return <>
                  <button type="button" style={{ ...linkBtnStyle, flex: 1 }} onClick={() => setSel(u.el)}>{u.name}{u.soft ? <span style={{ color: '#94a3b8', fontWeight: 400 }}> · {u.soft}</span> : null}</button>
                  {canEdit && o && <button type="button" style={smallBtn} title={`Rattacher à ${o.name} (${top.score} %)`} onClick={() => save(u.el, { object_id: o.id })}><Link2 size={11} /> {o.name.slice(0, 18)}</button>}
                  {canEdit && <button type="button" style={smallBtn} onClick={() => createApp(u.el, model.nodes.get(u.el)?.ov.lines || model.nodes.get(u.el)?.lines || [u.name])}><Plus size={11} /> fiche</button>}
                </>;
              }} />
              <CohSection title="Acteurs du périmètre externe à rattacher" items={coh.actorsUnmapped} action={canEdit && coh.actorsUnmapped.length > 0 ? <button type="button" style={smallBtn} onClick={() => createActors()}><Plus size={11} /> Créer les {coh.actorsUnmapped.length} acteurs</button> : null}
                render={(u) => <button type="button" style={{ ...linkBtnStyle, flex: 1 }} onClick={() => setSel(u.el)}>{u.name}</button>} />
              <CohSection title="Hébergement : zone du schéma ≠ fiche" items={coh.hosting} render={(h) => <>
                <button type="button" style={{ ...linkBtnStyle, flex: 1 }} onClick={() => setSel(h.el)}>{h.name}</button>
                <span style={{ fontSize: 11, color: '#64748b' }}>{h.zone === 'saas' ? 'SI externe' : 'SI interne'} / fiche : {h.carto || '—'}</span>
                {canEdit && <button type="button" style={smallBtn} onClick={() => fixObject(h.object_id, 'type', h.zone === 'onprem' ? 'On Premise' : 'SaaS')}>Aligner la fiche</button>}
              </>} />
              <CohSection title="Exposition Internet : badge ≠ fiche" items={coh.exposure} render={(h) => <>
                <button type="button" style={{ ...linkBtnStyle, flex: 1 }} onClick={() => setSel(h.el)}>{h.name}</button>
                <span style={{ fontSize: 11, color: '#64748b' }}>schéma : {h.schema ? 'exposé' : 'non'} / fiche : {h.carto || '—'}</span>
                {canEdit && <button type="button" style={smallBtn} onClick={() => fixObject(h.object_id, 'external', h.schema ? 'Interne et Externe' : 'Interne')}>Aligner la fiche</button>}
              </>} />
              <CohSection title="Relais SMTP : badge ≠ fiche, ou envoi de mails à vérifier" items={[...coh.smtp, ...coh.smtpVerify]} render={(h) => {
                const n = model.nodes.get(h.el);
                const viaRelay = async () => { await fixObject(h.object_id, 'smtp', true); if (n && !h.schema) save(h.el, { override: { ...n.ov, smtp: true } }); };
                const notRelay = async () => { await fixObject(h.object_id, 'mail_relay', NO_RELAY); if (n && h.schema) save(h.el, { override: { ...n.ov, smtp: false } }); };
                return <>
                  <button type="button" style={{ ...linkBtnStyle, flex: 1, color: h.verify ? '#a16207' : linkBtnStyle.color }} onClick={() => setSel(h.el)}>{h.name}</button>
                  <span style={{ fontSize: 11, color: '#64748b' }}>{h.verify ? 'envoie des mails : par notre relais ?' : `badge ${h.schema ? 'oui' : 'non'} / fiche : ${h.relay === null ? 'non renseignée' : h.relay ? 'relais' : 'hors relais'}`}</span>
                  {canEdit && h.relay !== true && <button type="button" style={smallBtn} title="Passe par le relais SMTP de la Ville (fiche + badge)" onClick={viaRelay}>relais</button>}
                  {canEdit && h.relay !== false && <button type="button" style={smallBtn} title="N'utilise pas notre relais (fiche ; badge retiré)" onClick={notRelay}>hors relais</button>}
                  {canEdit && h.relay === true && !h.schema && <button type="button" style={smallBtn} onClick={() => n && save(h.el, { override: { ...n.ov, smtp: true } })}>Ajouter le badge</button>}
                </>;
              }} />
              <CohSection title="Flux dessinés absents des données" items={coh.drawnNotInData} action={canEdit && coh.drawnNotInData.length > 0 ? <button type="button" style={smallBtn} onClick={syncFlows}><Workflow size={11} /> Tout créer</button> : null}
                render={(f) => <>
                  <button type="button" style={{ ...linkBtnStyle, flex: 1 }} onClick={() => setSel(f.el)}>{nodeName(f.from)} {f.mode === 'bidirectionnel' ? '⇄' : '→'} {nodeName(f.to)}{f.label ? <span style={{ color: '#94a3b8', fontWeight: 400 }}> · {f.label}</span> : null}</button>
                  {canEdit && <button type="button" style={smallBtn} onClick={() => createDataFlow(f)}><Plus size={11} /> données</button>}
                </>} />
              <CohSection title="Flux des données non dessinés (générés en violet)" items={coh.dataNotDrawn} render={(f) => (
                <button type="button" style={{ ...linkBtnStyle, flex: 1, color: DATA_COLOR }} onClick={() => setSel('L' + f.link_id)}>{nodeName(f.from)} {f.bidirectional ? '⇄' : '→'} {nodeName(f.to)}{f.name ? ` · ${f.name}` : ''}</button>
              )} />
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 8 }}>
              Règles : une boîte dans « SI interne » est hébergée on premise, dans « SI externes » en SaaS / IaaS ; le badge reverse proxy signifie « exposé sur Internet », le badge SMTP « envoie des mails par notre relais SMTP » ; tout flux des données entre deux logiciels du schéma doit y être visible, et inversement (les échanges internes à un écosystème applicatif sont exclus).
            </div>
          </div>

          {/* Éléments retirés : rétablissement */}
          {canEdit && (() => {
            const hidden = [...model.nodes.values()].filter((n) => n.ov.hidden && !n.added);
            const hiddenFlows = model.flows.filter((f) => f.hidden && !f.added);
            if (!hidden.length && !hiddenFlows.length) return null;
            return (
              <div style={{ ...card, padding: 10, fontSize: 12 }}>
                <strong>Éléments retirés du schéma</strong>{' '}
                {hidden.map((n) => <button key={n.el} type="button" style={{ ...btn(), padding: '2px 8px', margin: 3 }} onClick={() => save(n.el, { override: { ...n.ov, hidden: undefined } })}><RotateCcw size={12} /> {n.lines[0]}</button>)}
                {hiddenFlows.map((f) => <button key={f.el} type="button" style={{ ...btn(), padding: '2px 8px', margin: 3 }} onClick={() => save(f.el, { override: { ...s.overrides[f.el], hidden: undefined } })}><RotateCcw size={12} /> flux {nodeName(f.from)} → {nodeName(f.to)}</button>)}
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}

const linkBtnStyle: React.CSSProperties = { border: 'none', background: 'none', padding: 0, color: '#4338ca', cursor: 'pointer', fontSize: 12.5, textAlign: 'left', fontWeight: 600 };
const smallBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 3, border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff', padding: '1px 6px', fontSize: 11, cursor: 'pointer', whiteSpace: 'nowrap' };

function CohSection<T>({ title, items, render, action }: { title: string; items: T[]; render: (x: T) => React.ReactNode; action?: React.ReactNode }) {
  return (
    <div style={{ border: `1px solid ${items.length ? '#fed7aa' : '#bbf7d0'}`, background: items.length ? '#fffbf5' : '#f0fdf4', borderRadius: 8, padding: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        {items.length ? <AlertTriangle size={13} color="#c2410c" /> : <CheckCircle2 size={13} color="#16a34a" />}
        <strong style={{ flex: 1, fontSize: 12.5 }}>{title} ({items.length})</strong>{action}
      </div>
      <div style={{ maxHeight: 190, overflowY: 'auto' }}>
        {items.map((x, i) => <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0', borderTop: i ? '1px solid #f1f5f9' : undefined }}>{render(x)}</div>)}
      </div>
    </div>
  );
}

/** Pseudo-domaine « À définir » : applications du référentiel présentes sur aucun schéma, à placer dans un domaine. */
function ADefinir({ report, domains, canEdit, onPlace }: { report: GlobalReport | null; domains: SchemaSummary[]; canEdit: boolean; onPlace: (schema: number, o: Obj) => void }) {
  const { graph } = useCarto();
  const [q, setQ] = useState('');
  if (!report) return <Empty>Chargement…</Empty>;
  const items = report.absent.map((a) => ({ ...a, o: graph.byId.get(a.id) })).filter((a) => a.o && (!q || norm(a.name + ' ' + (a.o.attrs?.editor || '')).includes(norm(q))));
  const groups: [string, string, typeof items][] = [
    ['saas', 'SI externes — SaaS / IaaS / hébergé', items.filter((a) => hostingZone(a.hosting) === 'saas')],
    ['onprem', 'SI interne — on premise', items.filter((a) => hostingZone(a.hosting) === 'onprem')],
    ['', 'Hébergement non renseigné', items.filter((a) => !hostingZone(a.hosting))],
  ];
  return (
    <div style={{ ...card, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14 }}>À définir : {report.absent.length} applications du référentiel ne figurent sur aucun schéma de domaine</strong>
        <span style={{ flex: 1 }} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer…" style={{ ...input, width: 220 }} />
      </div>
      <div style={{ fontSize: 12, color: '#64748b' }}>Choisissez un domaine pour y placer l'application : elle est posée dans la zone correspondant à son hébergement, vous pouvez ensuite la déplacer sur le schéma. Pour les outils propres à la DSI, créez un domaine dédié (bouton « + Domaine »).</div>
      {groups.filter(([, , g]) => g.length).map(([k, label, g]) => (
        <div key={k || 'none'}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', margin: '4px 0' }}>{label} ({g.length})</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 6 }}>
            {g.map((a) => (
              <div key={a.id} style={{ border: '1px solid #e2e8f0', borderLeft: `4px solid ${k === 'saas' ? '#4BACC6' : k === 'onprem' ? '#1F497D' : '#cbd5e1'}`, borderRadius: 6, padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: 4, background: '#fff' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ flex: 1, fontWeight: 600, fontSize: 12.5 }}><ObjLink o={a.o} /></span></div>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>{[a.o!.attrs?.editor, a.hosting || 'hébergement ?', a.o!.attrs?.lifecycle].filter(Boolean).join(' · ')}</div>
                {canEdit && (
                  <select defaultValue="" style={{ ...input, padding: '2px 4px', fontSize: 11.5 }} onChange={(e) => { const sid = Number(e.target.value); if (sid) onPlace(sid, a.o!); e.target.value = ''; }}>
                    <option value="">Placer dans le domaine…</option>
                    {domains.map((d) => <option key={d.id} value={d.id}>{d.domain}</option>)}
                  </select>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
