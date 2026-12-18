import { useEffect, useRef, useState } from 'react';
import { X, ArrowLeft, Sparkles, Loader2, ScanText } from 'lucide-react';
import PdfAiAssistant from './PdfAiAssistant';
import { installPdfCraftBridge, type AiMode, type PdfCraftBridge } from './pdfCraftBridge';
import { postFormForBlob } from './pdfToolsApi';

const PDFCRAFT_URL = '/pdfcraft/index.html?control';
/** Nombre de pages traitées au plus par l'OCR serveur (cf. makeSearchable, backend). */
const OCR_MAX_PAGES = 30;

interface PdfCraftModalProps {
  /** Ferme l'éditeur (retour à l'écran précédent). */
  onClose: () => void;
  /** Retour direct au magasin d'applications (ferme aussi les modales parentes). Par défaut : onClose. */
  onHome?: () => void;
  /** Nom de l'agent connecté, utilisé comme auteur des nouveaux commentaires. */
  author?: string;
}

/**
 * Masque le bandeau « Rejoindre la communauté » de PdfCraft (dessiné dans le canvas, donc
 * inaccessible en CSS) en cliquant sa croix via l'API de contrôle (?control, même origine).
 * Repère le bouton juste avant le lien Discord situé dans le corps de la page (pas la barre de titre).
 */
function dismissCommunityBanner(frame: HTMLIFrameElement | null, author?: string) {
  let tries = 0;
  let authorSet = !author;
  let languageSet = false;
  const timer = window.setInterval(async () => {
    tries += 1;
    if (tries > 60) { window.clearInterval(timer); return; }
    try {
      const api = (frame?.contentWindow as any)?.pdfcraft;
      if (!api || typeof api.request !== 'function') return;
      // Interface toujours en français dans MagApp (sans cela PdfCraft suit la langue du navigateur).
      // Réglage « language » des Préférences ; le format de valeur attendu n'étant pas documenté,
      // on essaie les écritures usuelles et on s'arrête à la première acceptée.
      if (!languageSet) {
        languageSet = true;
        for (const value of ['fr', 'fr-FR', 'French', 'Français']) {
          try { await api.request('ui.set', { key: 'language', value }); break; } catch { /* valeur suivante */ }
        }
      }
      // Nom porté par les nouveaux commentaires = agent connecté à MagApp.
      if (!authorSet) {
        await api.request('ui.set', { key: 'author', value: author });
        authorSet = true;
      }
      const insp = await api.uiInspect({});
      const widgets: any[] = insp?.widgets || [];
      const isBannerDiscord = (w: any) => w.role === 'Button' && /discord\.gg/.test(w.description || '') && w.rect && w.rect[1] > 100;
      const idx = widgets.findIndex(isBannerDiscord);
      if (idx < 0) { if (tries > 8) window.clearInterval(timer); return; }
      for (let i = idx - 1; i >= 0; i--) {
        if (widgets[i].role === 'Button') {
          await api.request('ui.click', { id: widgets[i].id });
          break;
        }
      }
      window.clearInterval(timer);
    } catch { /* l'éditeur reste utilisable avec le bandeau */ }
  }, 500);
}

/**
 * « Modifier un PDF » : PdfCraft (éditeur PDF open-source, WebAssembly) hébergé en statique
 * dans /pdfcraft/ (public/pdfcraft). Tout s'exécute dans le navigateur : aucun fichier n'est envoyé au serveur.
 */
export default function PdfCraftModal({ onClose, onHome, author }: PdfCraftModalProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [showAi, setShowAi] = useState(false);
  const [aiRequest, setAiRequest] = useState<{ mode: AiMode; nonce: number }>({ mode: 'summary', nonce: 0 });
  const bridgeRef = useRef<PdfCraftBridge | null>(null);
  useEffect(() => () => bridgeRef.current?.dispose(), []);

  // OCR en français (le moteur intégré de PdfCraft Web ne connaît que l'anglais) : le document ouvert
  // est envoyé à l'OCR du serveur (Tesseract « fra »), puis PdfCraft est rouvert sur le résultat
  // via son paramètre `?file=<adresse>` (URL blob de même origine).
  const [frameSrc, setFrameSrc] = useState(PDFCRAFT_URL);
  const [ocrBusy, setOcrBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  useEffect(() => () => { if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current); }, []);

  const runFrenchOcr = async () => {
    if (ocrBusy) return;
    setNotice(null);
    setOcrBusy('Préparation du document…');
    try {
      const file = await bridgeRef.current?.getPdf();
      if (!file) {
        setNotice({ type: 'error', text: "Ouvrez d'abord un PDF dans l'éditeur, puis relancez « Reconnaître le texte »." });
        return;
      }
      setOcrBusy('Reconnaissance du texte en français… (environ quelques secondes par page)');
      const fd = new FormData();
      fd.append('file', file);
      fd.append('lang', 'fra');
      const { blob, headers } = await postFormForBlob('/ocr', fd, 'Échec de la reconnaissance de texte.');
      const total = parseInt(headers.get('x-total-pages') || '0', 10);
      const done = parseInt(headers.get('x-pages-processed') || '0', 10);
      const name = `${file.name.replace(/\.pdf$/i, '')}_ocr.pdf`;
      const url = URL.createObjectURL(new File([blob], name, { type: 'application/pdf' }));
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = url;
      setFrameSrc(`${PDFCRAFT_URL}&file=${encodeURIComponent(url)}`);
      setNotice({
        type: 'ok',
        text: total > done
          ? `Texte reconnu en français sur les ${done} premières pages (sur ${total}). Le document rouvert est cherchable ; pensez à l'enregistrer.`
          : `Texte reconnu en français${done ? ` sur ${done} page${done > 1 ? 's' : ''}` : ''}. Le document rouvert est cherchable ; pensez à l'enregistrer.`,
      });
    } catch (e: any) {
      setNotice({ type: 'error', text: e?.message || 'Échec de la reconnaissance de texte.' });
    } finally {
      setOcrBusy(null);
    }
  };

  // Le pont est installé une fois par chargement de l'iframe : on passe par une ref pour qu'il
  // appelle toujours la dernière version de runFrenchOcr (état ocrBusy à jour).
  const runFrenchOcrRef = useRef(runFrenchOcr);
  runFrenchOcrRef.current = runFrenchOcr;

  const handleFrameLoad = () => {
    dismissCommunityBanner(frameRef.current, author);
    bridgeRef.current?.dispose();
    // Clic sur Résumer / Interroger / Traduire dans le menu natif « Assistant IA » → Mon assistant IA, sur le document ouvert.
    bridgeRef.current = installPdfCraftBridge(frameRef.current, (mode) => {
      setAiRequest((r) => ({ mode, nonce: r.nonce + 1 }));
      setShowAi(true);
    }, () => { runFrenchOcrRef.current(); });
  };
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', zIndex: 2100, display: 'flex' }}>
      <div style={{ background: 'white', width: '100%', height: '100%', overflow: 'hidden', position: 'relative', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 14px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <button
              onClick={onHome ?? onClose}
              title="Revenir au magasin d'applications"
              style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'white', border: '1px solid #cbd5e1', borderRadius: 8, padding: '6px 12px', cursor: 'pointer', color: '#475569', fontSize: '0.85rem', fontWeight: 600 }}
            >
              <ArrowLeft size={16} />
              Retour au magasin d'applications
            </button>
            <strong style={{ color: '#1e293b', fontSize: '0.95rem' }}>Modifier un PDF</strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              onClick={() => setShowAi((v) => !v)}
              title="Résumer, interroger ou traduire un PDF avec l'API IA de la Ville"
              style={{ display: 'flex', alignItems: 'center', gap: 6, background: showAi ? '#ede9fe' : 'white', border: '1px solid #c4b5fd', borderRadius: 8, padding: '6px 12px', cursor: 'pointer', color: '#6d28d9', fontSize: '0.85rem', fontWeight: 700 }}
            >
              <Sparkles size={16} />
              Mon assistant IA
            </button>
            <button
              onClick={onClose}
              title="Fermer"
              style={{ background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '32px', height: '32px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={18} />
            </button>
          </div>
        </div>
        {notice && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', fontSize: '0.85rem',
            background: notice.type === 'ok' ? '#ecfdf5' : '#fef2f2', color: notice.type === 'ok' ? '#065f46' : '#991b1b',
            borderBottom: `1px solid ${notice.type === 'ok' ? '#a7f3d0' : '#fecaca'}` }}>
            <ScanText size={16} />
            <span style={{ flex: 1 }}>{notice.text}</span>
            <button onClick={() => setNotice(null)} title="Masquer" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', display: 'flex' }}><X size={16} /></button>
          </div>
        )}
        {showAi && <PdfAiAssistant onClose={() => setShowAi(false)} getPdf={() => bridgeRef.current?.getPdf() ?? Promise.resolve(null)} request={aiRequest} />}
        <iframe
          ref={frameRef}
          title="Modifier un PDF (PdfCraft)"
          src={frameSrc}
          onLoad={handleFrameLoad}
          allow="clipboard-read; clipboard-write; fullscreen"
          style={{ flex: 1, width: '100%', border: 'none' }}
        />
        {ocrBusy && (
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(15, 23, 42, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 5 }}>
            <div style={{ background: 'white', borderRadius: 14, padding: '22px 28px', display: 'flex', alignItems: 'center', gap: 14, boxShadow: '0 20px 40px rgba(0,0,0,.2)', maxWidth: 460 }}>
              <Loader2 size={28} color="#0e7490" style={{ animation: 'spin 1s linear infinite', flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, color: '#1e293b', marginBottom: 4 }}>Reconnaissance du texte (OCR en français)</div>
                <div style={{ fontSize: '0.85rem', color: '#475569' }}>{ocrBusy}</div>
                <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginTop: 4 }}>{OCR_MAX_PAGES} pages au plus par document.</div>
              </div>
            </div>
            <style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style>
          </div>
        )}
      </div>
    </div>
  );
}
