import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Link, useLocation } from 'react-router-dom';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import Header from '../../components/Header';
// Les Markdown du dossier « Process tickets » (racine du dépôt, autorisé dans
// vite.config.ts → server.fs.allow) sont embarqués comme version de secours :
// le contenu affiché vient de l'API, qui renvoie la version modifiée dans
// /admin/tickets (onglet Guide) ou, à défaut, le fichier du dépôt.
import guideMd from '../../../../Process tickets/PROCESS-TICKETS-REFERENCE.md?raw';
import itilMd from '../../../../Process tickets/PROCESS-TICKETS-ITIL.md?raw';
import arbitragesMd from '../../../../Process tickets/PROCESS-TICKETS-ARBITRAGES.md?raw';

export const IMAGES = import.meta.glob('../../../../Process tickets/images/*', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const imageUrl = (src?: string) => {
  if (!src) return src;
  const name = src.replace(/^\.?\/?images\//, '');
  const key = Object.keys(IMAGES).find(k => k.endsWith(`/images/${name}`));
  return key ? IMAGES[key] : src;
};

export const DOCS = {
  guide: { path: '/tickets/guide', file: 'PROCESS-TICKETS-REFERENCE.md', label: 'Guide du support', icon: '📘', md: guideMd },
  itil: { path: '/tickets/guide/itil', file: 'PROCESS-TICKETS-ITIL.md', label: 'ITIL en bref', icon: '🎓', md: itilMd },
  arbitrages: { path: '/tickets/guide/arbitrages', file: 'PROCESS-TICKETS-ARBITRAGES.md', label: 'Arbitrages et points ouverts', icon: '🗂️', md: arbitragesMd },
} as const;
type DocKey = keyof typeof DOCS;

// Liens du Markdown → routes de l'application. Les fichiers sources (code, PDF,
// procédure) n'ont pas d'équivalent web : ils sont affichés en texte simple.
function mapHref(href: string | undefined): { to?: string; external?: string } {
  if (!href) return {};
  if (href.startsWith('#')) return { to: href };
  if (/^(mailto:|https?:)/i.test(href)) return { external: href };
  const [file, hash] = href.split('#');
  const doc = Object.values(DOCS).find(d => d.file === file);
  if (doc) return { to: doc.path + (hash ? `#${hash}` : '') };
  return {};
}

// ── Sommaire : titres ## et ### et leur ancre ────────────────────────────────
const slugify = (value: string) => value
  .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
const plain = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').trim();

export interface TocEntry { id: string; text: string; level: 2 | 3 }
export function buildToc(md: string): TocEntry[] {
  const out: TocEntry[] = [];
  let lastAnchor: string | null = null;
  let inCode = false;
  for (const line of md.split(/\r?\n/)) {
    if (line.startsWith('```')) { inCode = !inCode; continue; }
    if (inCode) continue;
    const a = line.match(/^<a id="([^"]+)"><\/a>\s*$/);
    if (a) { lastAnchor = a[1]; continue; }
    const h = line.match(/^(##|###) (.+)$/);
    if (h) {
      const text = plain(h[2]);
      if (text !== 'Sommaire') out.push({ id: lastAnchor || slugify(text), text, level: h[1] === '##' ? 2 : 3 });
      lastAnchor = null;
    } else if (line.trim()) lastAnchor = null;
  }
  return out;
}

// Texte d'un nœud hast (pour donner aux titres sans ancre le même id que le sommaire)
type HastLike = { type?: string; value?: string; children?: HastLike[] };
const nodeText = (n?: HastLike): string => !n ? '' : n.type === 'text' ? (n.value || '') : (n.children || []).map(nodeText).join('');

// ── Arbre de décision (remplace le bloc Mermaid du Markdown) ─────────────────
const box = (bg: string, border: string, color: string): React.CSSProperties => ({
  background: bg, border: `1px solid ${border}`, color, borderRadius: 10,
  padding: '10px 14px', fontSize: 13, lineHeight: 1.4, textAlign: 'center', textDecoration: 'none',
});
const arrow = <div style={{ textAlign: 'center', color: '#94a3b8', fontSize: 16, lineHeight: '18px' }}>↓</div>;
const no = <div style={{ fontSize: 12, color: '#64748b', paddingLeft: 12 }}>↓ non</div>;

function Question({ n, label, sub, yes }: { n: string; label: string; sub?: string; yes: React.ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 56px minmax(0, 1fr)', alignItems: 'center' }}>
      <div style={box('#e0f2fe', '#0284c7', '#0c4a6e')}>
        <strong>{n} · {label}</strong>{sub && <div style={{ fontSize: 12, marginTop: 2 }}>{sub}</div>}
      </div>
      <div style={{ textAlign: 'center', fontSize: 12, fontWeight: 600, color: '#64748b' }}>oui →</div>
      {yes}
    </div>
  );
}

function DecisionTree() {
  return (
    <div style={{ maxWidth: 760, margin: '16px auto 8px', display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={box('#1e3a5f', '#1e3a5f', '#fff')}><strong>📥 Une sollicitation arrive</strong><div style={{ fontSize: 12 }}>appel · mail · chat · Magasin · bureau</div></div>
      {arrow}
      <div style={box('#f1f5f9', '#94a3b8', '#1e293b')}>🔎 <strong>Ticket existant ?</strong> oui : le compléter · non : le créer</div>
      {arrow}
      <Question n="1" label="La sécurité est-elle en jeu ?" sub="compte compromis, hameçonnage, chiffrement, fuite"
        yes={<a href="#fiche-15" style={box('#fee2e2', '#dc2626', '#7f1d1d')}>🔴 <strong>Fiche 15 — Sécurité</strong><br />prévenir le RSSI</a>} />
      {no}
      <Question n="2" label="Le service public est-il gêné ?" sub="2 sites ou plus · logiciel en panne pour tout un service · réseau ou messagerie global"
        yes={<a href="#fiche-16" style={box('#ffedd5', '#ea580c', '#7c2d12')}>🟠 <strong>Fiche 16 — Crise</strong><br />fil Teams « Crise »</a>} />
      {no}
      <Question n="3" label="Plusieurs signalements identiques ?"
        yes={<a href="#fiche-17" style={box('#fef9c3', '#ca8a04', '#713f12')}>🟡 <strong>Fiche 17</strong><br />groupe de tickets ou Problème</a>} />
      {no}
      <div style={box('#e0f2fe', '#0284c7', '#0c4a6e')}><strong>4 · Incident ou demande ?</strong></div>
      {arrow}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', textAlign: 'center' }}>INCIDENT — résoluble au 1er niveau ?</div>
          <a href="#partie-10" style={box('#dcfce7', '#16a34a', '#14532d')}>✅ <strong>oui</strong> : résoudre ou contourner</a>
          <a href="#s-6-1" style={box('#fef9c3', '#ca8a04', '#713f12')}>↗️ <strong>non</strong> : escalader au bon groupe, au plus tard en fin de journée</a>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', textAlign: 'center' }}>DEMANDE</div>
          <a href="#partie-8" style={{ ...box('#ede9fe', '#7c3aed', '#3b0764'), flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>📋 Fiche du cas d'usage (tableau ci-dessous)</a>
        </div>
      </div>
    </div>
  );
}

const heading = (Tag: 'h2' | 'h3'): Components['h2'] => function H({ node, children, ...props }) {
  return <Tag id={props.id || slugify(nodeText(node as HastLike))} {...props}>{children}</Tag>;
};

export const GUIDE_IMAGE_NAMES = Object.keys(IMAGES).map(k => k.split('/images/')[1]).sort();

const mdComponents: Components = {
  a({ node, href, children, ...props }) {
    void node;
    const { to, external } = mapHref(href);
    if (external) return <a href={external} {...props} {...(external.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>;
    if (to?.startsWith('#')) return <a href={to} {...props}>{children}</a>;
    if (to) return <Link to={to}>{children}</Link>;
    if (!href) return <a {...props}>{children}</a>;   // ancre <a id="…">
    return <span title={href}>{children}</span>;      // fichier source : pas de lien web
  },
  pre({ node, children, ...props }) {
    const code = node?.children?.[0] as { properties?: { className?: unknown } } | undefined;
    const cls = code?.properties?.className;
    if (Array.isArray(cls) && cls.includes('language-mermaid')) return <DecisionTree />;
    return <pre {...props}>{children}</pre>;
  },
  img({ node, src, alt, ...props }) {
    void node;
    return <img src={imageUrl(typeof src === 'string' ? src : undefined)} alt={alt || ''} loading="lazy" {...props} />;
  },
  h2: heading('h2'),
  h3: heading('h3'),
};

/** Rendu d'un Markdown du guide (visionneuse et aperçu de l'éditeur). */
export function GuideMarkdown({ md }: { md: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw]} components={mdComponents}>
      {md}
    </ReactMarkdown>
  );
}

/** Styles du rendu, partagés avec l'aperçu de l'éditeur (classe .tg-page). */
export const GUIDE_PAGE_CSS = `
        .tg-page { color: #1e293b; font-size: 15px; line-height: 1.65; }
        .tg-page [id] { scroll-margin-top: 20px; }
        .tg-page h1 { font-size: 28px; margin: 0 0 16px; color: #1f3c78; }
        .tg-page h2 { font-size: 22px; margin: 40px 0 12px; padding-bottom: 6px; border-bottom: 2px solid #e2e8f0; color: #1f3c78; }
        .tg-page h3 { font-size: 18px; margin: 28px 0 10px; color: #1e293b; }
        .tg-page h4 { font-size: 15px; margin: 20px 0 8px; color: #334155; }
        .tg-page blockquote { margin: 12px 0; padding: 10px 16px; background: #f8fafc; border-left: 4px solid #6366f1; border-radius: 6px; color: #334155; }
        .tg-page blockquote p { margin: 4px 0; }
        .tg-page table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 14px; }
        .tg-page th, .tg-page td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; vertical-align: top; }
        .tg-page th { background: #f1f5f9; font-weight: 700; }
        .tg-page code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 13px; }
        .tg-page pre { background: #f1f5f9; padding: 12px 14px; border-radius: 8px; overflow-x: auto; }
        .tg-page pre code { background: none; padding: 0; }
        .tg-page img { display: block; max-width: 100%; height: auto; margin: 16px auto; border: 1px solid #e2e8f0; border-radius: 8px; }
        .tg-page a[href] { color: #4f46e5; }
        .tg-page hr { border: none; border-top: 1px solid #e2e8f0; margin: 28px 0; }
        .tg-page ul, .tg-page ol { padding-left: 24px; }
`;

export default function TicketGuide() {
  const location = useLocation();
  const current: DocKey = location.pathname.startsWith(DOCS.arbitrages.path) ? 'arbitrages'
    : location.pathname.startsWith(DOCS.itil.path) ? 'itil' : 'guide';
  const doc = DOCS[current];
  const [md, setMd] = useState<string>(doc.md);
  const toc = useMemo(() => buildToc(md), [md]);

  // Version en vigueur (base ou fichier) ; le Markdown embarqué reste affiché si l'API échoue.
  useEffect(() => {
    let alive = true;
    setMd(doc.md);
    axios.get(`/api/tickets/admin/guide-docs/${encodeURIComponent(doc.file)}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    }).then(r => { if (alive && typeof r.data?.content === 'string') setMd(r.data.content); })
      .catch(() => { /* version embarquée */ });
    return () => { alive = false; };
  }, [doc]);
  const [active, setActive] = useState<string>('');
  const [canEdit, setCanEdit] = useState(false);

  // Superviseurs et administrateurs tickets : lien vers l'éditeur (/tickets/admin, onglet Guide)
  useEffect(() => {
    axios.get('/api/tickets/my-role', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })
      .then(r => setCanEdit(['supervisor', 'superviseur', 'admin', 'superadmin', 'superadmins'].includes(String(r.data?.role || '').toLowerCase().trim())))
      .catch(() => {});
  }, []);

  // Défilement vers l'ancre (#fiche-16…) à l'ouverture et à chaque changement
  useEffect(() => {
    const id = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!id) { window.scrollTo(0, 0); return; }
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
  }, [location.pathname, location.hash, md]);

  // Section courante surlignée dans le sommaire
  useEffect(() => {
    const els = toc.map(t => document.getElementById(t.id)).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    const onScroll = () => {
      let cur = els[0].id;
      for (const el of els) { if (el.getBoundingClientRect().top < 160) cur = el.id; else break; }
      setActive(cur);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [toc]);

  const go = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.history.replaceState(null, '', `${location.pathname}#${id}`);
  };

  return (
    <div style={{ minHeight: '100vh', background: '#e2e8f0' }}>
      <Header />
      <style>{`
        .tg-layout { display: flex; gap: 20px; align-items: flex-start; max-width: 1340px; margin: 0 auto; padding: 20px; }
        .tg-page { flex: 1; min-width: 0; background: #fff; box-shadow: 0 2px 10px rgba(15, 23, 42, .18); border-radius: 4px; padding: 40px 56px 80px; }
        ${GUIDE_PAGE_CSS}
        .tg-aside { width: 300px; flex-shrink: 0; position: sticky; top: 20px; max-height: calc(100vh - 40px); display: flex; flex-direction: column; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; overflow: hidden; }
        .tg-aside header { padding: 14px 16px; border-bottom: 1px solid #e2e8f0; }
        .tg-tabs { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; }
        .tg-tabs a { padding: 7px 10px; border-radius: 8px; font-size: 13px; font-weight: 600; text-decoration: none; color: #334155; border: 1px solid #e2e8f0; }
        .tg-tabs a.on { background: #1f3c78; border-color: #1f3c78; color: #fff; }
        .tg-toc { flex: 1; overflow-y: auto; padding: 8px; }
        .tg-toc button { display: block; width: 100%; padding: 6px 10px; border: 0; border-radius: 8px; background: none; text-align: left; font: inherit; font-size: 13px; color: #334155; cursor: pointer; }
        .tg-toc button.l3 { padding-left: 24px; font-size: 12px; color: #64748b; }
        .tg-toc button:hover { background: #f1f5f9; }
        .tg-toc button.active { background: #dbeafe; color: #1d4ed8; font-weight: 700; }
        @media (max-width: 960px) {
          .tg-layout { flex-direction: column-reverse; }
          .tg-aside { width: 100%; position: static; max-height: 40vh; }
          .tg-page { padding: 24px 20px 60px; }
        }
      `}</style>
      <div className="tg-layout">
        <article className="tg-page">
          <GuideMarkdown md={md} />
        </article>
        <aside className="tg-aside" aria-label="Sommaire">
          <header>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Link to="/tickets" style={{ fontSize: 12, color: '#0369a1', textDecoration: 'none' }}>← Retour aux tickets</Link>
              {canEdit && <Link to="/tickets/admin?tab=guide" style={{ fontSize: 12, color: '#0369a1', textDecoration: 'none' }} title="Modifier les fichiers du guide">✏️ Modifier</Link>}
            </div>
            <nav className="tg-tabs">
              {(Object.keys(DOCS) as DocKey[]).map(k => (
                <Link key={k} to={DOCS[k].path} className={k === current ? 'on' : ''}>{DOCS[k].icon} {DOCS[k].label}</Link>
              ))}
            </nav>
          </header>
          <div style={{ padding: '10px 16px 0', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: '#94a3b8', textTransform: 'uppercase' }}>Sommaire</div>
          <nav className="tg-toc">
            {toc.map(t => (
              <button key={t.id} type="button" className={`${t.level === 3 ? 'l3' : ''} ${active === t.id ? 'active' : ''}`} onClick={() => go(t.id)}>
                {t.text}
              </button>
            ))}
          </nav>
        </aside>
      </div>
    </div>
  );
}
