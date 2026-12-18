import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactQuill, { Quill } from 'react-quill-new';
import 'react-quill-new/dist/quill.snow.css';
import { Maximize2, Minimize2, Trash2 } from 'lucide-react';

type Box = { left: number; top: number; width: number; height: number };

const SIZE_PRESETS: { label: string; pct: number | null; title: string }[] = [
    { label: '25 %', pct: 25, title: 'Un quart de la largeur' },
    { label: '50 %', pct: 50, title: 'La moitié de la largeur' },
    { label: '75 %', pct: 75, title: 'Les trois quarts de la largeur' },
    { label: '100 %', pct: 100, title: 'Toute la largeur' },
    { label: 'Origine', pct: null, title: "Taille d'origine (limitée à la largeur)" },
];

/**
 * Éditeur WYSIWYG des comptes rendus de réunion : texte riche (titres, gras,
 * listes, liens, tableaux) + images insérées par bouton, par copier-coller ou
 * par glisser-déposer (conservées en data URI dans le HTML de l'item).
 * Les pièces jointes (PDF, etc.) sont gérées séparément par l'item.
 *
 * Images : un clic sélectionne l'image (cadre, poignée de redimensionnement,
 * tailles prédéfinies, suppression) ; la largeur est enregistrée dans l'attribut
 * `width` de l'image. Bouton plein écran pour rédiger plus confortablement.
 */
export function ReunionServiceRichEditor({
    value, onChange, placeholder, minHeight = 220,
}: {
    value: string;
    onChange: (html: string) => void;
    placeholder?: string;
    minHeight?: number;
}) {
    const quillRef = useRef<ReactQuill>(null);
    const wrapRef = useRef<HTMLDivElement>(null);
    const [selImg, setSelImg] = useState<HTMLImageElement | null>(null);
    const [box, setBox] = useState<Box | null>(null);
    const [fullscreen, setFullscreen] = useState(false);
    const dragRef = useRef<{ startX: number; startW: number } | null>(null);

    const editor = () => quillRef.current?.getEditor();

    const insertImages = (files: File[]) => {
        files.forEach((file) => {
            const reader = new FileReader();
            reader.onload = () => {
                const q = editor();
                if (!q) return;
                const range = q.getSelection(true);
                const index = range ? range.index : q.getLength();
                if (range?.length) q.deleteText(range.index, range.length, 'user');
                q.insertEmbed(index, 'image', reader.result, 'user');
                q.setSelection(index + 1, 0, 'silent');
            };
            reader.readAsDataURL(file);
        });
    };

    const modules = useMemo(() => ({
        toolbar: {
            container: [
                [{ header: [2, 3, false] }],
                ['bold', 'italic', 'underline', 'strike'],
                [{ list: 'ordered' }, { list: 'bullet' }],
                ['blockquote', 'link', 'image'],
                ['clean'],
            ],
            handlers: {
                image: () => {
                    const input = document.createElement('input');
                    input.type = 'file';
                    input.accept = 'image/*';
                    input.onchange = () => {
                        const file = input.files?.[0];
                        if (file) insertImages([file]);
                    };
                    input.click();
                },
            },
        },
        table: true,
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), []);

    // Collage : Quill 2 insère déjà lui-même une image collée seule (capture d'écran, « copier
    // l'image »). Notre ancien gestionnaire l'insérait une seconde fois → image en double.
    // On n'intervient plus que lorsque le presse-papiers contient une image SANS texte
    // (ex. image copiée depuis Word, dont le HTML pointe vers un fichier local illisible) :
    // en phase de capture, avant Quill, qui ignore alors l'événement (defaultPrevented).
    useEffect(() => {
        const root = editor()?.root as HTMLElement | undefined;
        if (!root) return;
        const handler = (e: ClipboardEvent) => {
            const dt = e.clipboardData;
            const files = Array.from(dt?.files || []).filter((f) => f.type.startsWith('image/'));
            if (!dt || !files.length) return;
            const html = dt.getData('text/html');
            const text = html
                ? (new DOMParser().parseFromString(html, 'text/html').body.textContent || '').trim()
                : (dt.getData('text/plain') || '').trim();
            if (text) return; // contenu mixte texte + images : Quill s'en charge
            e.preventDefault();
            e.stopPropagation();
            insertImages(files.slice(0, 1));
        };
        root.addEventListener('paste', handler, true);
        return () => root.removeEventListener('paste', handler, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Sélection et redimensionnement des images ───────────────────────────
    const measure = useCallback(() => {
        const wrap = wrapRef.current;
        if (!selImg || !wrap || !wrap.contains(selImg)) { setBox(null); return; }
        const w = wrap.getBoundingClientRect();
        const r = selImg.getBoundingClientRect();
        setBox({ left: r.left - w.left, top: r.top - w.top, width: r.width, height: r.height });
    }, [selImg]);

    const imageIndex = (img: HTMLImageElement): number | null => {
        const q = editor();
        const blot = Quill.find(img);
        if (!q || !blot || blot instanceof Quill) return null;
        return q.getIndex(blot);
    };

    const selectImage = (img: HTMLImageElement | null) => {
        setSelImg(img);
        if (!img) return;
        const q = editor();
        const index = imageIndex(img);
        // Sélection Quill sur l'image : Suppr / Retour arrière l'effacent, une frappe la remplace.
        if (q && index != null) q.setSelection(index, 1, 'silent');
    };

    useEffect(() => {
        const root = editor()?.root as HTMLElement | undefined;
        if (!root) return;
        const onClick = (e: MouseEvent) => {
            const t = e.target as HTMLElement;
            if (t && t.tagName === 'IMG') { e.preventDefault(); selectImage(t as HTMLImageElement); } else setSelImg(null);
        };
        root.addEventListener('click', onClick);
        return () => root.removeEventListener('click', onClick);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        measure();
        if (!selImg) return;
        const q = editor();
        const onTextChange = () => { if (!editor()?.root.contains(selImg)) setSelImg(null); else measure(); };
        const onSelection = (range: { index: number; length: number } | null) => {
            if (dragRef.current) return;
            const index = imageIndex(selImg);
            if (!range || index == null || range.index !== index || range.length !== 1) setSelImg(null);
        };
        const onLoad = () => measure();
        q?.on('text-change', onTextChange);
        q?.on('selection-change', onSelection);
        selImg.addEventListener('load', onLoad);
        window.addEventListener('scroll', measure, true);
        window.addEventListener('resize', measure);
        return () => {
            q?.off('text-change', onTextChange);
            q?.off('selection-change', onSelection);
            selImg.removeEventListener('load', onLoad);
            window.removeEventListener('scroll', measure, true);
            window.removeEventListener('resize', measure);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selImg, measure, fullscreen]);

    /** Largeur utile de la zone de saisie (hors marges intérieures). */
    const contentWidth = () => {
        const root = editor()?.root as HTMLElement | undefined;
        if (!root) return 600;
        const cs = getComputedStyle(root);
        return root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    };

    const applyWidth = (img: HTMLImageElement, width: number | null) => {
        const q = editor();
        const index = imageIndex(img);
        if (!q || index == null) return;
        q.formatText(index, 1, { width: width ? String(Math.round(width)) : false, height: false }, 'user');
        q.setSelection(index, 1, 'silent');
        requestAnimationFrame(measure);
    };

    const startDrag = (e: React.MouseEvent) => {
        if (!selImg) return;
        e.preventDefault();
        e.stopPropagation();
        dragRef.current = { startX: e.clientX, startW: selImg.getBoundingClientRect().width };
        const max = contentWidth();
        const onMove = (ev: MouseEvent) => {
            if (!dragRef.current) return;
            const w = Math.max(40, Math.min(max, dragRef.current.startW + ev.clientX - dragRef.current.startX));
            selImg.style.width = `${w}px`; // aperçu pendant le glissement
            measure();
        };
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            const w = selImg.getBoundingClientRect().width;
            selImg.style.width = '';
            dragRef.current = null;
            applyWidth(selImg, w);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const removeImage = () => {
        if (!selImg) return;
        const q = editor();
        const index = imageIndex(selImg);
        if (q && index != null) { q.deleteText(index, 1, 'user'); q.setSelection(index, 0, 'silent'); }
        setSelImg(null);
    };

    // Plein écran de la seule zone d'édition (barre d'outils + texte), en vrai plein écran du
    // navigateur (API Fullscreen) : le reste — modale, titre, pièces jointes, boutons flottants —
    // est masqué, et on revient à l'état précédent (la modale) en sortant. Échap est géré par le
    // navigateur (fullscreenchange) ; sans l'API, repli sur un plein écran dans la fenêtre.
    const toggleFullscreen = () => {
        if (fullscreen) {
            if (document.fullscreenElement) document.exitFullscreen().catch(() => null);
            setFullscreen(false);
        } else {
            wrapRef.current?.requestFullscreen?.().catch(() => null);
            setFullscreen(true);
        }
    };
    useEffect(() => {
        const wrap = wrapRef.current;
        const onChange = () => { if (!document.fullscreenElement) setFullscreen(false); };
        document.addEventListener('fullscreenchange', onChange);
        return () => {
            document.removeEventListener('fullscreenchange', onChange);
            if (wrap && document.fullscreenElement === wrap) document.exitFullscreen().catch(() => null);
        };
    }, []);
    // Hauteur de la zone de texte en plein écran fixée en pixels (hauteur de l'écran moins la barre
    // d'outils) : en plein écran natif, la mise en page en pourcentages / flex de Quill laissait la
    // zone à sa hauteur minimale (le quart supérieur de l'écran).
    useEffect(() => {
        const wrap = wrapRef.current;
        const container = wrap?.querySelector<HTMLElement>('.ql-container');
        if (!wrap || !container) return;
        if (!fullscreen) { container.style.height = ''; return; }
        const fit = () => {
            const toolbar = wrap.querySelector<HTMLElement>('.ql-toolbar');
            const total = document.fullscreenElement === wrap ? window.innerHeight : wrap.clientHeight;
            container.style.height = `${Math.max(200, total - (toolbar?.offsetHeight || 0))}px`;
        };
        fit();
        const raf = requestAnimationFrame(fit);
        const timer = window.setTimeout(fit, 300);
        window.addEventListener('resize', fit);
        document.addEventListener('fullscreenchange', fit);
        return () => {
            cancelAnimationFrame(raf);
            window.clearTimeout(timer);
            window.removeEventListener('resize', fit);
            document.removeEventListener('fullscreenchange', fit);
            container.style.height = '';
        };
    }, [fullscreen]);
    useEffect(() => {
        if (!fullscreen) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setFullscreen(false); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [fullscreen]);
    useEffect(() => { requestAnimationFrame(measure); }, [fullscreen, measure]);

    const currentPct = selImg && box ? Math.round((box.width / contentWidth()) * 100) : null;
    const barAbove = box ? box.top > 40 : true;

    return (
        <>
            {fullscreen && <div className="rs-rich-backdrop" onClick={toggleFullscreen} />}
            <div ref={wrapRef} className={`rs-rich-editor${fullscreen ? ' rs-fs' : ''}`}>
                <style>{`
                    .rs-rich-editor { position: relative; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; overflow: hidden; }
                    .rs-rich-editor .ql-toolbar.ql-snow { border: none; border-bottom: 1px solid #e2e8f0; background: #f8fafc; padding: 4px 44px 4px 8px; }
                    .rs-rich-editor .ql-container.ql-snow { border: none; font-family: inherit; font-size: 14px; }
                    .rs-rich-editor .ql-editor { min-height: ${minHeight}px; line-height: 1.55; color: #1e293b; }
                    .rs-rich-editor .ql-editor.ql-blank::before { font-style: normal; color: #94a3b8; }
                    .rs-rich-editor .ql-editor img { max-width: 100%; height: auto; cursor: pointer; }
                    .rs-rich-editor .rs-fs-btn { position: absolute; top: 5px; right: 6px; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border: 1px solid transparent; border-radius: 6px; background: none; color: #475569; cursor: pointer; z-index: 3; }
                    .rs-rich-editor .rs-fs-btn:hover { background: #e2e8f0; color: #0f172a; }
                    .rs-rich-editor.rs-fs { position: fixed; inset: 3vh 3vw; z-index: 2001; display: flex; flex-direction: column; border-radius: 12px; box-shadow: 0 25px 50px -12px rgba(0,0,0,.35); }
                    .rs-rich-editor.rs-fs .ql-container.ql-snow, .rs-rich-editor:fullscreen .ql-container.ql-snow { position: relative; flex: none; min-height: 0; overflow: hidden; font-size: 15px; }
                    /* index.css impose à tous les éditeurs Quill max-height: 200px et un padding !important : levés en plein écran */
                    .rs-rich-editor.rs-fs .ql-editor, .rs-rich-editor:fullscreen .ql-editor { position: absolute; inset: 0; height: auto; min-height: 0; max-height: none; overflow-y: auto; padding: 24px max(32px, calc((100% - 1000px) / 2)) !important; }
                    .rs-rich-editor:fullscreen { position: fixed; inset: 0; width: 100%; height: 100%; display: flex; flex-direction: column; border-radius: 0; border: none; box-shadow: none; background: #fff; }
                    .rs-rich-editor.rs-fs > .quill, .rs-rich-editor:fullscreen > .quill { flex: 1; min-height: 0; display: flex; flex-direction: column; }
                    .rs-rich-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,.55); z-index: 2000; }
                    .rs-img-frame { position: absolute; border: 2px solid #0078a4; border-radius: 2px; pointer-events: none; z-index: 2; box-sizing: border-box; }
                    .rs-img-handle { position: absolute; right: -7px; bottom: -7px; width: 14px; height: 14px; background: #fff; border: 2px solid #0078a4; border-radius: 3px; cursor: nwse-resize; pointer-events: auto; }
                    .rs-img-size { position: absolute; right: 4px; bottom: 4px; background: rgba(15,23,42,.75); color: #fff; font-size: 11px; padding: 1px 6px; border-radius: 4px; }
                    .rs-img-bar { position: absolute; left: 0; display: flex; gap: 2px; padding: 3px; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; box-shadow: 0 4px 12px rgba(15,23,42,.15); pointer-events: auto; white-space: nowrap; }
                    .rs-img-bar button { border: none; background: none; padding: 3px 7px; border-radius: 5px; font-size: 12px; font-weight: 600; color: #334155; cursor: pointer; display: flex; align-items: center; gap: 4px; }
                    .rs-img-bar button:hover { background: #f1f5f9; }
                    .rs-img-bar button.on { background: #e0f2fe; color: #0369a1; }
                    .rs-img-bar button.danger { color: #b91c1c; }
                    .rs-img-bar button.danger:hover { background: #fef2f2; }
                `}</style>
                <button type="button" className="rs-fs-btn" onClick={toggleFullscreen}
                    title={fullscreen ? 'Quitter le plein écran (Échap)' : 'Plein écran'} aria-label={fullscreen ? 'Quitter le plein écran' : 'Plein écran'}>
                    {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
                <ReactQuill
                    ref={quillRef}
                    theme="snow"
                    value={value || ''}
                    onChange={(html) => onChange(html === '<p><br></p>' ? '' : html)}
                    modules={modules}
                    formats={['header', 'bold', 'italic', 'underline', 'strike', 'list', 'blockquote', 'link', 'image', 'table']}
                    placeholder={placeholder}
                />
                {selImg && box && (
                    <div className="rs-img-frame" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
                        <div className="rs-img-bar" style={barAbove ? { bottom: '100%', marginBottom: 6 } : { top: 6, left: 6 }}
                            onMouseDown={(e) => e.preventDefault()}>
                            {SIZE_PRESETS.map((p) => (
                                <button key={p.label} type="button" title={p.title}
                                    className={p.pct != null && currentPct != null && Math.abs(currentPct - p.pct) <= 2 ? 'on' : ''}
                                    onClick={() => applyWidth(selImg, p.pct == null ? null : (contentWidth() * p.pct) / 100)}>
                                    {p.label}
                                </button>
                            ))}
                            <button type="button" className="danger" title="Supprimer l'image" onClick={removeImage}><Trash2 size={13} /></button>
                        </div>
                        <span className="rs-img-size">{Math.round(box.width)} px</span>
                        <div className="rs-img-handle" title="Glisser pour redimensionner" onMouseDown={startDrag} />
                    </div>
                )}
            </div>
        </>
    );
}

// Rend cliquables les URL (http(s)://… ou www.…) écrites en texte dans le contenu,
// et ouvre tous les liens dans un nouvel onglet. Les liens déjà présents ne sont pas retouchés.
const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+)/gi;
const TRAILING_PUNCT = /[.,;:!?)\]}»]+$/;

function linkifyHtml(html: string): string {
    if (!html || typeof DOMParser === 'undefined') return html || '';
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const root = doc.body.firstElementChild;
    if (!root) return html;

    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) {
        const n = walker.currentNode as Text;
        if (n.parentElement?.closest('a, code, pre')) continue;
        URL_RE.lastIndex = 0;
        if (URL_RE.test(n.data)) textNodes.push(n);
    }

    for (const node of textNodes) {
        const text = node.data;
        const frag = doc.createDocumentFragment();
        let last = 0;
        URL_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = URL_RE.exec(text))) {
            let url = m[1];
            const trail = url.match(TRAILING_PUNCT)?.[0] || '';
            if (trail) url = url.slice(0, -trail.length);
            if (m.index > last) frag.appendChild(doc.createTextNode(text.slice(last, m.index)));
            const a = doc.createElement('a');
            a.href = /^www\./i.test(url) ? `https://${url}` : url;
            a.textContent = url;
            frag.appendChild(a);
            last = m.index + url.length;
        }
        if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
        node.replaceWith(frag);
    }

    root.querySelectorAll('a[href]').forEach(a => {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
    });
    return root.innerHTML;
}

/** Affichage en lecture seule du contenu HTML d'un item (images incluses). */
export function ReunionRichContent({ html, className }: { html: string; className?: string }) {
    const linked = useMemo(() => linkifyHtml(html), [html]);
    return (
        <div className={`rs-rich-content ${className || ''}`}>
            <style>{`
                .rs-rich-content { line-height: 1.6; color: #334155; overflow-wrap: anywhere; }
                .rs-rich-content p { margin: 0 0 .7em; }
                .rs-rich-content ul, .rs-rich-content ol { margin: 0 0 .7em; padding-left: 1.4em; }
                .rs-rich-content ul { list-style: disc; }
                .rs-rich-content ol { list-style: decimal; }
                .rs-rich-content h1, .rs-rich-content h2, .rs-rich-content h3 { color: #111827; line-height: 1.3; margin: 1em 0 .5em; }
                .rs-rich-content h2 { font-size: 1.25em; }
                .rs-rich-content h3 { font-size: 1.1em; }
                .rs-rich-content img { max-width: 100%; height: auto; border-radius: 6px; margin: .4em 0; }
                .rs-rich-content table { border-collapse: collapse; width: 100%; margin: 0 0 1em; font-size: .95em; }
                .rs-rich-content th, .rs-rich-content td { border: 1px solid #e2e8f0; padding: .35em .6em; text-align: left; }
                .rs-rich-content th { background: #f8fafc; }
                .rs-rich-content a { color: #0078a4; text-decoration: underline; }
                .rs-rich-content blockquote { border-left: 3px solid #cbd5e1; margin: 0 0 1em; padding-left: 1em; color: #64748b; }
                .rs-rich-content > :last-child { margin-bottom: 0; }
            `}</style>
            <div dangerouslySetInnerHTML={{ __html: linked }} />
        </div>
    );
}
