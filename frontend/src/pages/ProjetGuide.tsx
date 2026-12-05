import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import Header from '../components/Header';
import { GuideMarkdown, GUIDE_PAGE_CSS, buildToc } from './Tickets/TicketGuide';
// Documents de référence de la méthode projets, dans le dossier « Process projets »
// à la racine du dépôt (autorisé dans vite.config.ts → server.fs.allow, copié dans
// l'image Docker du frontend). Même visionneuse que le guide du support (/tickets/guide).
// Les gabarits des livrables sont en annexe de la méthode (ancienne adresse /projets/guide/trames redirigée).
import methodeMd from '../../../Process projets/PROJETS-METHODE.md?raw';
import noteDgMd from '../../../Process projets/PROJETS-NOTE-DG.md?raw';
import noteDocx from '../../../Process projets/NOTE-DG-GOUVERNANCE-PROJETS-v5.docx?url';
import notePdf from '../../../Process projets/NOTE-DG-GOUVERNANCE-PROJETS-v5.pdf?url';

const DOCS = {
  methode: { path: '/projets/guide', label: 'Méthode projets', icon: '📘', md: methodeMd },
  note: { path: '/projets/guide/note-dg', label: 'Note à la Direction générale', icon: '🏛️', md: noteDgMd },
} as const;
type DocKey = keyof typeof DOCS;

const lienTelechargement: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8,
  border: '1px solid #cbd5e1', background: '#fff', color: '#1f3c78', fontSize: 13, fontWeight: 600, textDecoration: 'none',
};

export default function ProjetGuide() {
  const location = useLocation();
  const current: DocKey = location.pathname.startsWith(DOCS.note.path) ? 'note' : 'methode';
  const md = DOCS[current].md;
  const toc = useMemo(() => buildToc(md), [md]);
  const [active, setActive] = useState('');

  // Défilement vers l'ancre à l'ouverture et à chaque changement
  useEffect(() => {
    const id = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!id) { window.scrollTo(0, 0); return; }
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
  }, [location.pathname, location.hash]);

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

  if (location.pathname.startsWith('/projets/guide/trames')) return <Navigate to="/projets/guide#annexes" replace />;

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
          {current === 'note' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
              <a href={notePdf} target="_blank" rel="noopener noreferrer" style={lienTelechargement}>📄 Note (PDF)</a>
              <a href={noteDocx} download="NOTE-DG-GOUVERNANCE-PROJETS-v5.docx" style={lienTelechargement}>📝 Version Word</a>
            </div>
          )}
          <GuideMarkdown md={md} />
        </article>
        <aside className="tg-aside" aria-label="Sommaire">
          <header>
            <Link to="/portefeuille-projets" style={{ fontSize: 12, color: '#0369a1', textDecoration: 'none' }}>← Retour au portefeuille</Link>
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
