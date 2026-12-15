import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Loader2, Lock, RotateCcw, Send, ShieldCheck, Sparkles } from 'lucide-react';

interface Angle { key: string; label: string; }
interface Job { status: 'running' | 'completed' | 'error'; step?: string | null; result?: string; error?: string; partialText?: string; model?: string; truncated?: boolean; tokensReceived?: number; }
interface Message { role: 'user' | 'assistant'; content: string; error?: boolean; }

const POLL_MS = 2000;
const MAX_TEXT = 1000;

/**
 * Assistant IA du signataire INTERNE : analyse du ou des documents sous l'angle
 * choisi (préprompt), puis questions / réponses avec conservation du contexte.
 * L'IA interne de la Ville répond uniquement d'après le texte du document, avec
 * des références page / paragraphe (cf. backend/modules/parapheur/parapheur-ai.js).
 * Rien n'est conservé après la session.
 */
export default function SignerAiAnalysis({ token, authToken, documents }: {
  token: string;
  authToken: string;
  documents: { id: number; original_name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [angles, setAngles] = useState<Angle[]>([]);
  const [angle, setAngle] = useState<string>('synthese');
  const [consigne, setConsigne] = useState('');
  const [docIds, setDocIds] = useState<Set<number>>(() => new Set(documents.map(d => d.id)));
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<Job | null>(null);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ model?: string; truncated?: boolean }>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const headers = { Authorization: `Bearer ${authToken}` };

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  useEffect(() => {
    if (!open || angles.length) return;
    fetch(`/api/parapheur/public/${token}/ai-analysis/angles`, { headers })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.angles) setAngles(d.angles); })
      .catch(() => { /* la consigne libre reste possible */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Garde le dernier message visible pendant la génération.
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending?.partialText]);

  const poll = (jobId: string) => {
    timer.current = setTimeout(async () => {
      try {
        const r = await fetch(`/api/parapheur/public/${token}/ai-analysis/jobs/${jobId}`, { headers });
        const d: Job & { message?: string } = await r.json();
        if (!r.ok) throw new Error(d.message || 'Analyse introuvable');
        if (d.status === 'running') { setPending(d); poll(jobId); return; }
        setPending(null);
        if (d.status === 'completed') {
          setMessages(m => [...m, { role: 'assistant', content: d.result || '' }]);
          setMeta({ model: d.model, truncated: d.truncated });
        } else {
          setMessages(m => [...m, { role: 'assistant', content: d.error || "Échec de l'analyse", error: true }]);
        }
      } catch (e: unknown) {
        setPending(null);
        setError(e instanceof Error ? e.message : 'Erreur');
      }
    }, POLL_MS);
  };

  const post = async (url: string, body: unknown) => {
    const r = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message || 'Requête impossible');
    return d;
  };

  const launch = async () => {
    setError(null);
    if (!angle && !consigne.trim()) { setError('Choisissez un angle ou précisez votre demande.'); return; }
    if (documents.length > 1 && docIds.size === 0) { setError('Cochez au moins un document.'); return; }
    const label = [angles.find(a => a.key === angle)?.label, consigne.trim()].filter(Boolean).join(' — ');
    setMessages([{ role: 'user', content: `Analyse : ${label}` }]);
    setPending({ status: 'running', step: 'Démarrage' });
    try {
      const d = await post(`/api/parapheur/public/${token}/ai-analysis`, { angle: angle || null, consigne: consigne.trim(), documentIds: Array.from(docIds) });
      setConversationId(d.conversationId);
      poll(d.jobId);
    } catch (e: unknown) {
      setPending(null);
      setMessages([]);
      setError(e instanceof Error ? e.message : 'Erreur');
    }
  };

  const sendQuestion = async () => {
    const q = question.trim();
    if (!q || !conversationId || pending) return;
    setError(null);
    setQuestion('');
    setMessages(m => [...m, { role: 'user', content: q }]);
    setPending({ status: 'running', step: 'Réponse en cours' });
    try {
      const d = await post(`/api/parapheur/public/${token}/ai-analysis/${conversationId}/messages`, { question: q });
      poll(d.jobId);
    } catch (e: unknown) {
      setPending(null);
      setError(e instanceof Error ? e.message : 'Erreur');
    }
  };

  const reset = () => {
    if (timer.current) clearTimeout(timer.current);
    setConversationId(null); setMessages([]); setPending(null); setError(null); setQuestion(''); setMeta({});
  };

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} style={openBtn}>
        <Sparkles size={16} /> Analyser le document et poser des questions à l'IA locale (conforme RGPD)
        <span style={{ fontWeight: 600, color: '#6d28d9', fontSize: 12 }}>(facultatif)</span>
      </button>
    );
  }

  const started = messages.length > 0;

  return (
    <div style={{ background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 12, padding: 18, marginTop: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h2 style={{ fontSize: 15, fontWeight: 800, color: '#6b21a8', margin: 0, display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
          <Sparkles size={16} /> Assistant IA du document
        </h2>
        {started && <button onClick={reset} disabled={!!pending} style={linkBtn}><RotateCcw size={12} /> Nouvelle analyse</button>}
        <button onClick={() => setOpen(false)} disabled={!!pending} style={linkBtn}>Masquer</button>
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '8px 0 6px', padding: '8px 12px', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 9, fontSize: 12, color: '#065f46' }}>
        <ShieldCheck size={16} style={{ marginTop: 1, flexShrink: 0 }} />
        <span>
          <strong>Analyse IA locale — conforme RGPD.</strong> Le traitement est réalisé par une IA hébergée sur les serveurs de la Ville : le document et vos questions ne sont transmis à aucun service extérieur, et rien n'est conservé après votre session.
        </span>
      </div>
      <p style={{ fontSize: 12, color: '#7e22ce', margin: '0 0 12px', display: 'flex', alignItems: 'flex-start', gap: 5 }}>
        <Lock size={12} style={{ marginTop: 2, flexShrink: 0 }} />
        <span>Les réponses s'appuient sur le seul texte du document, avec la page et le paragraphe. Elles ne remplacent pas votre lecture.</span>
      </p>

      {!started && (
        <>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', margin: '0 0 6px' }}>Sous quel angle analyser le document ?</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {angles.map(a => (
              <button key={a.key} type="button" onClick={() => setAngle(angle === a.key ? '' : a.key)} style={{ ...chip, ...(angle === a.key ? chipOn : {}) }}>
                {a.label}
              </button>
            ))}
          </div>
          <textarea
            value={consigne}
            onChange={e => setConsigne(e.target.value.slice(0, MAX_TEXT))}
            rows={2}
            placeholder="Précisez votre demande (facultatif) : ex. « vérifier la durée d'engagement et les conditions de résiliation »…"
            style={textarea}
          />
          {documents.length > 1 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', margin: '8px 0 0' }}>
              {documents.map(d => (
                <label key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#475569', cursor: 'pointer' }}>
                  <input type="checkbox" checked={docIds.has(d.id)} onChange={() => setDocIds(prev => { const n = new Set(prev); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); return n; })} />
                  {d.original_name}
                </label>
              ))}
            </div>
          )}
          <button onClick={launch} style={{ ...launchBtn, marginTop: 12 }}><Sparkles size={15} /> Lancer l'analyse</button>
        </>
      )}

      {started && (
        <>
          <div ref={threadRef} style={{ maxHeight: 520, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 2px' }}>
            {messages.map((m, i) => m.role === 'user'
              ? <div key={i} style={userBubble}>{m.content}</div>
              : <div key={i} className="markdown-body" style={{ ...aiBubble, ...(m.error ? errBubble : {}) }}><ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown></div>)}
            {pending && (
              <div style={aiBubble}>
                {pending.partialText
                  ? <div className="markdown-body"><ReactMarkdown remarkPlugins={[remarkGfm]}>{pending.partialText}</ReactMarkdown></div>
                  : null}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#7e22ce' }}>
                  <Loader2 size={13} className="spin" /> {pending.step || 'En cours…'}{pending.tokensReceived ? ` · ${pending.tokensReceived} jetons` : ''}
                </div>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'flex-end' }}>
            <textarea
              value={question}
              onChange={e => setQuestion(e.target.value.slice(0, MAX_TEXT))}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQuestion(); } }}
              rows={2}
              disabled={!conversationId}
              placeholder="Posez une question sur le document (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)…"
              style={{ ...textarea, flex: 1 }}
            />
            <button onClick={sendQuestion} disabled={!!pending || !question.trim() || !conversationId} title="Envoyer"
              style={{ ...launchBtn, padding: '10px 14px', opacity: (pending || !question.trim()) ? 0.6 : 1, cursor: (pending || !question.trim()) ? 'default' : 'pointer' }}>
              <Send size={15} />
            </button>
          </div>
          {meta.model && (
            <p style={{ fontSize: 11, color: '#94a3b8', margin: '6px 0 0' }}>
              Réponses générées par {meta.model}{meta.truncated ? ' — document long : seule une partie du texte a pu être transmise à l\'IA' : ''}. Vérifiez toujours dans le document aux pages citées.
            </p>
          )}
        </>
      )}

      {error && <div style={{ marginTop: 10, padding: '9px 12px', background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 8, fontSize: 12 }}>{error}</div>}
    </div>
  );
}

const openBtn: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, width: '100%', marginTop: 18, padding: '12px 16px', background: '#faf5ff', border: '1px dashed #c084fc', borderRadius: 12, color: '#6b21a8', fontWeight: 800, fontSize: 13, cursor: 'pointer', flexWrap: 'wrap' };
const chip: React.CSSProperties = { padding: '5px 11px', borderRadius: 999, border: '1px solid #d8b4fe', background: '#fff', color: '#6b21a8', fontSize: 12, fontWeight: 600, cursor: 'pointer' };
const chipOn: React.CSSProperties = { background: '#7c3aed', borderColor: '#7c3aed', color: '#fff' };
const launchBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 16px', background: '#7c3aed', color: '#fff', border: 'none', borderRadius: 9, fontWeight: 800, fontSize: 13, cursor: 'pointer' };
const linkBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, border: 'none', background: 'none', color: '#7e22ce', fontSize: 12, fontWeight: 600, cursor: 'pointer' };
const textarea: React.CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid #d8b4fe', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box', background: '#fff' };
const userBubble: React.CSSProperties = { alignSelf: 'flex-end', maxWidth: '85%', background: '#7c3aed', color: '#fff', borderRadius: '12px 12px 2px 12px', padding: '8px 12px', fontSize: 13, whiteSpace: 'pre-wrap' };
const aiBubble: React.CSSProperties = { alignSelf: 'flex-start', maxWidth: '95%', background: '#fff', border: '1px solid #e9d5ff', borderRadius: '12px 12px 12px 2px', padding: '10px 14px', fontSize: 13, color: '#1e293b', lineHeight: 1.6 };
const errBubble: React.CSSProperties = { background: '#fef2f2', borderColor: '#fecaca', color: '#b91c1c' };
