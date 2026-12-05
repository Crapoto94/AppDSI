import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { DOCS, GUIDE_IMAGE_NAMES, GUIDE_PAGE_CSS, GuideMarkdown } from './TicketGuide';

// Onglet « 📘 Guide » de /admin/tickets : consulter et modifier les fichiers
// Markdown du guide du support (dossier « Process tickets »).
// Enregistrer crée une version en base qui prime sur le fichier du dépôt ;
// « Revenir au fichier » la supprime. Tout est historisé.

interface DocInfo {
  name: string;
  in_repo: boolean;
  overridden: boolean;
  updated_by: string | null;
  updated_at: string | null;
}
interface HistoryRow { id: number; action: 'save' | 'revert'; saved_by: string | null; saved_at: string; size: number }

const API = '/api/tickets/admin/guide-docs';
const auth = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
const fmt = (d?: string | null) => d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '';
const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } }; message?: string })?.response?.data?.message
  || (e as { message?: string })?.message || 'Erreur';

const viewerPath = (name: string) => Object.values(DOCS).find(d => d.file === name)?.path;

const tbBtn: React.CSSProperties = {
  padding: '4px 9px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff',
  cursor: 'pointer', fontSize: 12, color: '#334155', minWidth: 30,
};
const actBtn = (bg: string, color = '#fff'): React.CSSProperties => ({
  padding: '7px 14px', border: 'none', borderRadius: 8, background: bg, color,
  cursor: 'pointer', fontSize: 13, fontWeight: 600,
});

export default function GuideDocsEditor() {
  const [docs, setDocs] = useState<DocInfo[]>([]);
  const [listError, setListError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [saved, setSaved] = useState('');            // contenu au dernier chargement / enregistrement
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ source: 'db' | 'file'; updated_by: string | null; updated_at: string | null } | null>(null);
  const [view, setView] = useState<'split' | 'edit' | 'preview'>('split');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [historyView, setHistoryView] = useState<{ id: number; content: string; label: string } | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const dirty = content !== saved;

  const loadList = useCallback(async () => {
    try {
      const r = await axios.get(API, auth());
      setDocs(r.data.docs || []);
      setListError(r.data.dir_found ? '' : 'Dossier « Process tickets » introuvable sur le serveur : seuls les documents enregistrés en base sont listés.');
    } catch (e) { setListError(errMsg(e)); }
  }, []);
  useEffect(() => { loadList(); }, [loadList]);

  const openDoc = useCallback(async (name: string) => {
    setBusy(true); setMsg(null); setHistory(null); setHistoryView(null);
    try {
      const r = await axios.get(`${API}/${encodeURIComponent(name)}?with_file=1`, auth());
      setSelected(name);
      setContent(r.data.content); setSaved(r.data.content);
      setFileContent(r.data.file_content ?? null);
      setMeta({ source: r.data.source, updated_by: r.data.updated_by, updated_at: r.data.updated_at });
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); }
    finally { setBusy(false); }
  }, []);

  const select = (name: string) => {
    if (name === selected) return;
    if (dirty && !window.confirm('Modifications non enregistrées : les abandonner ?')) return;
    openDoc(name);
  };

  const save = useCallback(async () => {
    if (!selected || !dirty || busy) return;
    setBusy(true); setMsg(null);
    try {
      const r = await axios.put(`${API}/${encodeURIComponent(selected)}`, {
        content,
        base_updated_at: meta?.source === 'db' ? meta.updated_at : null,
      }, auth());
      setSaved(content);
      setMeta({ source: 'db', updated_by: r.data.updated_by, updated_at: r.data.updated_at });
      setMsg({ ok: true, text: 'Enregistré : la visionneuse du guide affiche cette version.' });
      setHistory(null);
      loadList();
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); }
    finally { setBusy(false); }
  }, [selected, dirty, busy, content, meta, loadList]);

  const revert = async () => {
    if (!selected) return;
    if (!window.confirm(`Revenir au fichier du dépôt pour ${selected} ?\nLa version modifiée en ligne reste consultable dans l'historique.`)) return;
    setBusy(true); setMsg(null);
    try {
      await axios.delete(`${API}/${encodeURIComponent(selected)}`, auth());
      await openDoc(selected);
      setMsg({ ok: true, text: 'Version du dépôt rétablie.' });
      loadList();
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); setBusy(false); }
  };

  const loadHistory = async () => {
    if (!selected) return;
    if (history) { setHistory(null); setHistoryView(null); return; }
    try { setHistory((await axios.get(`${API}/${encodeURIComponent(selected)}/history`, auth())).data); }
    catch (e) { setMsg({ ok: false, text: errMsg(e) }); }
  };
  const showVersion = async (h: HistoryRow) => {
    if (!selected) return;
    try {
      const r = await axios.get(`${API}/${encodeURIComponent(selected)}/history/${h.id}`, auth());
      setHistoryView({ id: h.id, content: r.data.content, label: `${h.action === 'revert' ? 'Version remplacée par le fichier' : 'Version'} du ${fmt(h.saved_at)}${h.saved_by ? ` — ${h.saved_by}` : ''}` });
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); }
  };

  const download = () => {
    if (!selected) return;
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: selected });
    a.click(); URL.revokeObjectURL(url);
  };

  // Ctrl+S / Cmd+S
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && selected) { e.preventDefault(); save(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save, selected]);

  // Quitter la page avec des modifications non enregistrées
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  // ── Barre d'outils : insertion autour de la sélection ──────────────────────
  const apply = (fn: (sel: string) => { text: string; selFrom?: number; selTo?: number }) => {
    const ta = taRef.current;
    if (!ta) return;
    const { selectionStart: a, selectionEnd: b } = ta;
    const r = fn(content.slice(a, b));
    const next = content.slice(0, a) + r.text + content.slice(b);
    setContent(next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(a + (r.selFrom ?? r.text.length), a + (r.selTo ?? r.text.length));
    });
  };
  const wrap = (left: string, right = left, placeholder = 'texte') => apply(sel => {
    const inner = sel || placeholder;
    return { text: left + inner + right, selFrom: left.length, selTo: left.length + inner.length };
  });
  const linePrefix = (prefix: string) => {
    const ta = taRef.current;
    if (!ta) return;
    const start = content.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    const end = ta.selectionEnd;
    const block = content.slice(start, end);
    const next = block.split('\n').map(l => prefix + l).join('\n');
    setContent(content.slice(0, start) + next + content.slice(end));
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(start, start + next.length); });
  };
  const insert = (text: string) => apply(() => ({ text }));

  const tools: { label: string; title: string; run: () => void }[] = [
    { label: 'H2', title: 'Titre de partie', run: () => linePrefix('## ') },
    { label: 'H3', title: 'Sous-titre', run: () => linePrefix('### ') },
    { label: 'B', title: 'Gras', run: () => wrap('**') },
    { label: 'I', title: 'Italique', run: () => wrap('*') },
    { label: '`', title: 'Code', run: () => wrap('`', '`', 'code') },
    { label: '• Liste', title: 'Liste à puces', run: () => linePrefix('- ') },
    { label: '1. Liste', title: 'Liste numérotée', run: () => linePrefix('1. ') },
    { label: '❝', title: 'Encadré (citation)', run: () => linePrefix('> ') },
    { label: '🔗', title: 'Lien', run: () => apply(sel => ({ text: `[${sel || 'texte'}](#ancre)`, selFrom: (sel || 'texte').length + 3, selTo: (sel || 'texte').length + 9 })) },
    { label: '⚓', title: 'Ancre (cible de lien)', run: () => insert('<a id="nouvelle-ancre"></a>\n') },
    { label: '▦ Tableau', title: 'Tableau', run: () => insert('\n| Colonne 1 | Colonne 2 |\n|---|---|\n| … | … |\n') },
    { label: '―', title: 'Séparateur', run: () => insert('\n---\n') },
  ];

  const lines = content ? content.split('\n').length : 0;
  const current = docs.find(d => d.name === selected);

  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
      <style>{GUIDE_PAGE_CSS}</style>

      {/* Liste des fichiers */}
      <div style={{ width: 260, flexShrink: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: '#1e293b', marginBottom: 4 }}>📘 Fichiers du guide</div>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10, lineHeight: 1.45 }}>
          Dossier « Process tickets ». Une modification enregistrée ici prime sur le fichier du dépôt.
        </div>
        {listError && <div style={{ fontSize: 12, color: '#b45309', background: '#fffbeb', padding: 8, borderRadius: 6, marginBottom: 8 }}>{listError}</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {docs.map(d => (
            <button key={d.name} type="button" onClick={() => select(d.name)} style={{
              textAlign: 'left', padding: '8px 10px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
              border: `1px solid ${d.name === selected ? '#6366f1' : '#e2e8f0'}`,
              background: d.name === selected ? '#eef2ff' : '#fff', color: '#1e293b',
            }}>
              <div style={{ fontWeight: 600, wordBreak: 'break-word' }}>{d.name}</div>
              <div style={{ fontSize: 11, color: d.overridden ? '#b45309' : '#64748b', marginTop: 2 }}>
                {d.overridden ? `✏️ Modifié en ligne · ${fmt(d.updated_at)}${d.updated_by ? ` · ${d.updated_by}` : ''}` : 'Version du dépôt'}
                {!d.in_repo && ' · absent du dépôt'}
                {viewerPath(d.name) && ' · affiché dans le guide'}
              </div>
            </button>
          ))}
          {!docs.length && !listError && <div style={{ fontSize: 13, color: '#94a3b8' }}>Chargement…</div>}
        </div>
      </div>

      {/* Éditeur */}
      <div style={{ flex: 1, minWidth: 0 }}>
        {!selected ? (
          <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8', border: '1px dashed #cbd5e1', borderRadius: 10 }}>
            Choisissez un fichier à gauche pour le consulter ou le modifier.
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 15, color: '#1e293b', marginRight: 'auto' }}>
                {selected} {dirty && <span style={{ color: '#dc2626', fontSize: 12, fontWeight: 600 }}>● non enregistré</span>}
                <div style={{ fontSize: 12, fontWeight: 400, color: '#64748b' }}>
                  {meta?.source === 'db'
                    ? `Version modifiée en ligne — ${fmt(meta.updated_at)}${meta.updated_by ? ` par ${meta.updated_by}` : ''}`
                    : 'Version du fichier du dépôt'} · {lines} lignes
                </div>
              </div>
              <div style={{ display: 'inline-flex', border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
                {(['edit', 'split', 'preview'] as const).map(v => (
                  <button key={v} type="button" onClick={() => setView(v)} style={{
                    padding: '6px 10px', border: 'none', cursor: 'pointer', fontSize: 12,
                    background: view === v ? '#6366f1' : '#fff', color: view === v ? '#fff' : '#475569',
                  }}>{v === 'edit' ? 'Éditeur' : v === 'split' ? 'Côte à côte' : 'Aperçu'}</button>
                ))}
              </div>
              {viewerPath(selected) && <a href={viewerPath(selected)} target="_blank" rel="noreferrer" style={{ ...actBtn('#f1f5f9', '#334155'), textDecoration: 'none' }}>👁️ Voir dans le guide</a>}
              <button type="button" onClick={loadHistory} style={actBtn('#f1f5f9', '#334155')}>🕘 Historique</button>
              <button type="button" onClick={download} style={actBtn('#f1f5f9', '#334155')}>⬇️ .md</button>
              {meta?.source === 'db' && current?.in_repo && (
                <button type="button" onClick={revert} disabled={busy} style={actBtn('#fef3c7', '#92400e')}>↩️ Revenir au fichier</button>
              )}
              <button type="button" onClick={() => { if (window.confirm('Abandonner les modifications ?')) setContent(saved); }} disabled={!dirty || busy}
                style={{ ...actBtn('#f1f5f9', '#334155'), opacity: dirty ? 1 : 0.5 }}>Annuler</button>
              <button type="button" onClick={save} disabled={!dirty || busy} title="Ctrl+S"
                style={{ ...actBtn('#16a34a'), opacity: dirty && !busy ? 1 : 0.5 }}>{busy ? '…' : '💾 Enregistrer'}</button>
            </div>

            {msg && (
              <div style={{ fontSize: 13, padding: '8px 12px', borderRadius: 8, marginBottom: 8,
                background: msg.ok ? '#dcfce7' : '#fee2e2', color: msg.ok ? '#166534' : '#991b1b' }}>{msg.text}</div>
            )}

            {meta?.source === 'db' && fileContent !== null && fileContent !== saved && (
              <div style={{ fontSize: 12, padding: '6px 12px', borderRadius: 8, marginBottom: 8, background: '#fffbeb', color: '#92400e' }}>
                Le fichier du dépôt diffère de cette version : une mise à jour livrée avec le code ne sera visible
                qu'après « Revenir au fichier » (pensez à reporter vos modifications).
              </div>
            )}

            {history && (
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, marginBottom: 10, background: '#f8fafc' }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Historique des enregistrements</div>
                {!history.length && <div style={{ fontSize: 12, color: '#94a3b8' }}>Aucun enregistrement : ce fichier n'a jamais été modifié en ligne.</div>}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {history.map(h => (
                    <button key={h.id} type="button" onClick={() => showVersion(h)} style={{
                      ...tbBtn, background: historyView?.id === h.id ? '#eef2ff' : '#fff',
                    }}>
                      {h.action === 'revert' ? '↩️' : '💾'} {fmt(h.saved_at)}{h.saved_by ? ` · ${h.saved_by}` : ''}
                    </button>
                  ))}
                </div>
                {historyView && (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <span style={{ fontSize: 12, color: '#475569', marginRight: 'auto' }}>{historyView.label}</span>
                      <button type="button" style={actBtn('#6366f1')} onClick={() => {
                        if (!dirty || window.confirm('Remplacer le texte en cours par cette version ?')) {
                          setContent(historyView.content); setHistoryView(null);
                          setMsg({ ok: true, text: 'Version chargée dans l’éditeur : enregistrez pour la rétablir.' });
                        }
                      }}>Charger dans l'éditeur</button>
                      <button type="button" style={actBtn('#f1f5f9', '#334155')} onClick={() => setHistoryView(null)}>Fermer</button>
                    </div>
                    <pre style={{ maxHeight: 240, overflow: 'auto', fontSize: 12, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6, padding: 8, whiteSpace: 'pre-wrap' }}>{historyView.content}</pre>
                  </div>
                )}
              </div>
            )}

            {view !== 'preview' && (
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6, alignItems: 'center' }}>
                {tools.map(t => <button key={t.label} type="button" title={t.title} onClick={t.run} style={tbBtn}>{t.label}</button>)}
                {GUIDE_IMAGE_NAMES.length > 0 && (
                  <select value="" onChange={e => { if (e.target.value) insert(`\n![Description](images/${e.target.value})\n`); }}
                    style={{ ...tbBtn, padding: '4px 6px' }} title="Insérer une image du dossier images/">
                    <option value="">🖼️ Image…</option>
                    {GUIDE_IMAGE_NAMES.map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                )}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: view === 'split' ? 'minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1fr)', gap: 12 }}>
              {view !== 'preview' && (
                <textarea
                  ref={taRef}
                  value={content}
                  onChange={e => setContent(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Tab') { e.preventDefault(); insert('  '); }
                  }}
                  spellCheck
                  lang="fr"
                  style={{
                    width: '100%', height: '70vh', resize: 'vertical', boxSizing: 'border-box',
                    fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: 13, lineHeight: 1.55,
                    padding: 12, border: '1px solid #cbd5e1', borderRadius: 8, color: '#0f172a', background: '#fcfcfd',
                  }}
                />
              )}
              {view !== 'edit' && (
                <div className="ge-preview tg-page" style={{
                  height: '70vh', overflowY: 'auto', boxSizing: 'border-box', padding: '16px 24px',
                  border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff',
                }}>
                  <GuideMarkdown md={content} />
                </div>
              )}
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
              Markdown (tableaux, HTML simple et ancres <code>&lt;a id="…"&gt;</code> acceptés) · Ctrl+S pour enregistrer ·
              les images viennent du dossier <code>images/</code> du dépôt.
            </div>
          </>
        )}
      </div>
    </div>
  );
}
