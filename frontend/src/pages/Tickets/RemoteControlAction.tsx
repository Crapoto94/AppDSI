import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useAuth } from '../../contexts/AuthContext';
import { isHubAdmin, startRemoteSession, type Poste, type Session } from './remoteControl';

// Action « Prise en main à distance » : liste les postes suivis par Studio IRS et ouvre la session DANS le DSIHub.
// Le backend se connecte à Studio IRS avec un compte de service (Admin → API externes → « Studio IRS — compte de
// prise en main ») et relaie l'écran par websocket (backend/shared/studio_irs_remote.js). Studio IRS et son agent
// gardent la main sur le consentement de l'utilisateur du poste, le bandeau affiché sur le poste et le journal.
// Réservé aux administrateurs du DSIHub ; chaque demande est inscrite au registre (hub.remote_control_log).
export default function RemoteControlAction() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [registre, setRegistre] = useState(false);
  const [postes, setPostes] = useState<Poste[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState('');
  const [observe, setObserve] = useState(false);
  const [reason, setReason] = useState('');
  const [live, setLive] = useState<Session | null>(null);

  const show = async () => {
    setOpen(true); setQuery(''); setError(''); setLoading(true);
    try {
      const tk = localStorage.getItem('token');
      const r = await axios.get('/api/tickets/auto-actions/studio-irs/postes', { headers: { Authorization: `Bearer ${tk}` } });
      setPostes(r.data || []);
    } catch (e: unknown) {
      setPostes([]);
      setError((axios.isAxiosError(e) && e.response?.data?.message) || 'Impossible de charger les postes Studio IRS.');
    } finally { setLoading(false); }
  };

  const start = async (p: Poste) => {
    setStarting(p.id); setError('');
    try {
      setLive(await startRemoteSession(p, !observe, reason));
    } catch (e: unknown) {
      setError((axios.isAxiosError(e) && e.response?.data?.message) || 'Impossible de démarrer la prise en main.');
    } finally { setStarting(''); }
  };

  const q = query.trim().toLowerCase();
  const found = postes.filter(p => !q || `${p.name} ${p.fqdn} ${p.os}`.toLowerCase().includes(q))
    .sort((a, b) => (a.status === 'online' ? 0 : 1) - (b.status === 'online' ? 0 : 1) || a.name.localeCompare(b.name));

  if (!isHubAdmin(user)) return null;

  return (
    <>
      <button onClick={show}
        style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', cursor: 'pointer', textAlign: 'left', width: '100%' }}
        onMouseEnter={e => (e.currentTarget.style.borderColor = '#fbbf24')}
        onMouseLeave={e => (e.currentTarget.style.borderColor = '#e2e8f0')}>
        <span style={{ fontSize: 28, lineHeight: 1 }}>🖥️</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>Prise en main à distance</div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Affiche et contrôle l'écran d'un poste suivi par Studio IRS, directement dans le DSIHub (avec l'accord de l'utilisateur).</div>
        </div>
      </button>

      {open && !live && createPortal(
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 16, width: 600, maxWidth: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '18px 22px', borderBottom: '1px solid #f1f5f9' }}>
              <div style={{ flex: 1, fontWeight: 700, fontSize: 16, color: '#0f172a' }}>{registre ? '📋 Registre des prises en main' : '🖥️ Prise en main à distance'}</div>
              <button onClick={() => setRegistre(r => !r)}
                style={{ background: 'none', border: '1px solid #e2e8f0', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12, color: '#475569' }}>
                {registre ? '← Postes' : '📋 Registre'}
              </button>
              <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, color: '#94a3b8' }}>✕</button>
            </div>
            {registre ? <Registre /> : <div style={{ padding: '16px 22px', overflowY: 'auto' }}>
              <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="🔍 Nom du poste…"
                style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, marginBottom: 10, outline: 'none' }} />
              <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Motif (facultatif, ex. n° de ticket) — inscrit au journal Studio IRS"
                style={{ width: '100%', boxSizing: 'border-box', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 12, marginBottom: 10, outline: 'none' }} />
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#475569', marginBottom: 10, cursor: 'pointer' }}>
                <input type="checkbox" checked={observe} onChange={e => setObserve(e.target.checked)} />
                Observation seule (voir l'écran sans clavier ni souris)
              </label>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
                L'utilisateur du poste doit accepter la demande affichée sur son écran. Seuls les postes en ligne (point vert) peuvent être pris en main.
              </div>
              {loading && <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8' }}>Chargement…</div>}
              {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 14px', color: '#dc2626', fontSize: 13, marginBottom: 10 }}>{error}</div>}
              {!loading && found.length === 0 && !error && <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8', fontSize: 13 }}>Aucun poste trouvé.</div>}
              {found.slice(0, 100).map(p => {
                const online = p.status === 'online';
                return (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 6, opacity: online ? 1 : 0.6 }}>
                    <span title={p.status} style={{ width: 9, height: 9, borderRadius: '50%', flexShrink: 0, background: online ? '#22c55e' : '#cbd5e1' }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{p.name}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>
                        {p.os} · {online ? 'en ligne' : p.status}{p.lastSeenAt ? ` · vu le ${new Date(p.lastSeenAt).toLocaleString('fr-FR')}` : ''}
                      </div>
                    </div>
                    <button onClick={() => start(p)} disabled={!online || !!starting}
                      title={online ? '' : 'Poste hors ligne : l’agent Studio IRS ne répond pas'}
                      style={{ padding: '6px 12px', borderRadius: 6, border: 'none', background: online ? '#0f172a' : '#cbd5e1', color: '#fff', fontSize: 12, fontWeight: 700, cursor: online && !starting ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap' }}>
                      {starting === p.id ? 'Connexion…' : observe ? 'Observer' : 'Prendre la main'}
                    </button>
                  </div>
                );
              })}
              {found.length > 100 && <div style={{ fontSize: 12, color: '#94a3b8' }}>100 premiers postes affichés sur {found.length} : précisez la recherche.</div>}
            </div>}
          </div>
        </div>,
        document.body,
      )}

      {live && createPortal(<RemoteViewer s={live} onClose={() => setLive(null)} />, document.body)}
    </>
  );
}

// ── Registre des prises en main ──────────────────────────────────────────────────────────────────────────────
interface LigneRegistre {
  id: number; started_at: string; displayed_at: string | null; ended_at: string | null;
  operator_username: string; operator_name: string | null; host_name: string | null; host_id: string;
  control: boolean; reason: string | null; consent: string | null; status: string; error: string | null; duree_s: number | null;
}
const STATUTS: Record<string, [string, string, string]> = {
  demandee: ['Demandée', '#e0f2fe', '#075985'], en_attente: ["En attente de l'accord", '#fef3c7', '#92400e'],
  en_cours: ['En cours', '#dcfce7', '#166534'], terminee: ['Terminée', '#f1f5f9', '#334155'],
  refusee: ['Refusée', '#fee2e2', '#991b1b'], expiree: ['Sans réponse', '#fee2e2', '#991b1b'],
  non_ouverte: ['Non ouverte', '#f1f5f9', '#64748b'], interrompue: ['Interrompue', '#fef3c7', '#92400e'],
  echec: ['Échec', '#fee2e2', '#991b1b'],
};
const duree = (sec: number | null) => (sec == null || sec < 0 ? '' : sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')}`);

function Registre() {
  const [rows, setRows] = useState<LigneRegistre[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const t = window.setTimeout(async () => {
      setLoading(true); setError('');
      try {
        const r = await axios.get('/api/tickets/auto-actions/studio-irs/registre', { params: { q }, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
        setRows(r.data || []);
      } catch (e: unknown) { setError((axios.isAxiosError(e) && e.response?.data?.message) || 'Registre indisponible.'); }
      finally { setLoading(false); }
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);
  return (
    <div style={{ padding: '16px 22px', overflowY: 'auto' }}>
      <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Poste ou agent…"
        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, marginBottom: 10, outline: 'none' }} />
      {loading && <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8' }}>Chargement…</div>}
      {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 14px', color: '#dc2626', fontSize: 13 }}>{error}</div>}
      {!loading && !error && rows.length === 0 && <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8', fontSize: 13 }}>Aucune prise en main enregistrée.</div>}
      {rows.map(r => {
        const [lib, bg, fg] = STATUTS[r.status] || [r.status, '#f1f5f9', '#334155'];
        return (
          <div key={r.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 12px', marginBottom: 6, fontSize: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong style={{ color: '#0f172a', fontSize: 13 }}>{r.host_name || r.host_id}</strong>
              <span style={{ color: '#64748b' }}>par {r.operator_name || r.operator_username}</span>
              <span style={{ marginLeft: 'auto', padding: '2px 7px', borderRadius: 4, fontSize: 10, fontWeight: 700, background: bg, color: fg }}>{lib}</span>
            </div>
            <div style={{ color: '#64748b', marginTop: 3 }}>
              {new Date(r.started_at).toLocaleString('fr-FR')} · {r.control ? 'contrôle' : 'observation'}
              {r.ended_at && duree(r.duree_s) ? ` · ${r.displayed_at ? 'durée' : 'après'} ${duree(r.duree_s)}` : ''}
              {r.reason ? ` · motif : ${r.reason}` : ''}
            </div>
            {r.error && <div style={{ color: '#b91c1c', marginTop: 3 }}>{r.error}</div>}
          </div>
        );
      })}
    </div>
  );
}

// ── Visualiseur (même protocole que RemoteControlAgentViewer de Studio IRS) ─────────────────────────────────────
interface Monitor { i: number; label: string; primary: boolean; w: number; h: number }
type Consent = 'pending' | 'granted' | 'denied' | 'expired' | 'not_required' | '';
const CONSENT_TEXT: Record<string, string> = {
  pending: "En attente de l'accord de l'utilisateur du poste…",
  granted: "Accord donné par l'utilisateur, affichage de l'écran…",
  denied: "L'utilisateur a refusé la prise en main.",
  expired: "L'utilisateur n'a pas répondu : la demande a expiré.",
  not_required: 'Aucune session ouverte sur le poste : affichage direct.',
};

export function RemoteViewer({ s, onClose }: { s: Session; onClose: () => void }) {
  const control = s.control;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const dims = useRef({ w: 0, h: 0 });
  const actualRef = useRef(false);
  const [status, setStatus] = useState<'connecting' | 'live' | 'closed' | 'error'>('connecting');
  const [info, setInfo] = useState('');
  const [consent, setConsent] = useState<Consent>('');
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [selMon, setSelMon] = useState(0);
  const [actual, setActual] = useState(false);

  // Mise à l'échelle du canvas dans la fenêtre, proportions de l'écran distant conservées.
  const fit = useCallback(() => {
    const c = canvasRef.current, box = boxRef.current;
    const { w, h } = dims.current;
    if (!c || !box || !w || !h) return;
    const scale = actualRef.current ? 1 : Math.min(box.clientWidth / w, box.clientHeight / h);
    c.style.width = `${Math.max(1, Math.round(w * scale))}px`;
    c.style.height = `${Math.max(1, Math.round(h * scale))}px`;
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(box);
    return () => ro.disconnect();
  }, [fit]);

  useEffect(() => {
    // Ouverture différée : en développement, React (StrictMode) monte deux fois le composant. Sans ce délai, le premier
    // websocket consommait le ticket à usage unique puis était fermé aussitôt (ce qui coupait la session Studio IRS),
    // et le second était refusé : « Connexion interrompue ».
    let ws: WebSocket | null = null;
    const timer = window.setTimeout(() => connect(), 0);
    const connect = () => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sock = new WebSocket(`${proto}//${window.location.host}${s.wsPath}?session=${encodeURIComponent(s.session)}`);
    ws = sock;
    sock.binaryType = 'arraybuffer';
    wsRef.current = sock;
    let opened = false;
    const queue: ArrayBuffer[] = [];
    let waitFull = false, decoding = false, isLive = false;
    const askFull = () => { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: 'keyframe' })); };

    const drawFull = async (data: ArrayBuffer) => {
      const bmp = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }));
      const c = canvasRef.current;
      if (!c) { bmp.close(); return; }
      if (c.width !== bmp.width || c.height !== bmp.height) {
        c.width = bmp.width; c.height = bmp.height; dims.current = { w: bmp.width, h: bmp.height }; fit();
      }
      c.getContext('2d')?.drawImage(bmp, 0, 0);
      bmp.close();
      if (!isLive) { isLive = true; setStatus('live'); }
    };
    // Format « IRV1 » : zones modifiées seulement, chacune un JPEG positionné.
    const drawPartial = async (data: ArrayBuffer) => {
      const c = canvasRef.current;
      if (!c || !isLive) return;
      const dv = new DataView(data);
      const n = dv.getUint16(4);
      let p = 6;
      const parts: { x: number; y: number; blob: Blob }[] = [];
      for (let i = 0; i < n && p + 8 <= data.byteLength; i++) {
        const x = dv.getUint16(p), y = dv.getUint16(p + 2), len = dv.getUint32(p + 4);
        parts.push({ x, y, blob: new Blob([new Uint8Array(data, p + 8, len)], { type: 'image/jpeg' }) });
        p += 8 + len;
      }
      const bmps = await Promise.all(parts.map(pt => createImageBitmap(pt.blob)));
      const ctx = c.getContext('2d');
      bmps.forEach((bmp, i) => { if (ctx) ctx.drawImage(bmp, parts[i].x, parts[i].y); bmp.close(); });
    };
    const drain = async () => {
      decoding = true;
      for (let data = queue.shift(); data; data = queue.shift()) {
        try {
          const h = new Uint8Array(data, 0, 2);
          if (h[0] === 0xff && h[1] === 0xd8) await drawFull(data); else await drawPartial(data);
        } catch { askFull(); }
      }
      decoding = false;
    };

    sock.onopen = () => { opened = true; };
    sock.onclose = () => setStatus(st => (st === 'error' ? st : 'closed'));
    sock.onerror = () => {
      setStatus('error');
      setInfo(i => i || (opened
        ? 'La liaison avec le poste a été coupée.'
        : "La session n'a pas pu être ouverte (ticket expiré ou déjà utilisé). Relancez la prise en main."));
    };
    sock.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'error') { setStatus('error'); setInfo(msg.message || 'Erreur de l’agent Studio IRS'); }
          else if (msg.type === 'consent') setConsent(msg.state);
          else if (msg.type === 'hello') {
            dims.current = { w: msg.width, h: msg.height };
            const c = canvasRef.current;
            if (c) { c.width = msg.width; c.height = msg.height; }
            fit();
            setInfo(msg.username ? `Session de ${msg.username}` : '');
            if (Array.isArray(msg.monitors)) setMonitors(msg.monitors);
            if (typeof msg.monitor === 'number') setSelMon(msg.monitor);
          }
        } catch { /* message illisible ignoré */ }
        return;
      }
      const data = ev.data as ArrayBuffer;
      const head = new Uint8Array(data, 0, Math.min(4, data.byteLength));
      const full = head[0] === 0xff && head[1] === 0xd8;
      if (full) { queue.length = 0; waitFull = false; }
      else if (!(head[0] === 0x49 && head[1] === 0x52 && head[2] === 0x56 && head[3] === 1)) return;
      else if (waitFull) return;
      else if (queue.length >= 30) { queue.length = 0; waitFull = true; askFull(); return; }
      queue.push(data);
      if (!decoding) void drain();
    };
    };
    return () => { window.clearTimeout(timer); ws?.close(); wsRef.current = null; };
  }, [s.session, s.wsPath, fit]);

  const send = (o: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o));
  };

  // Mouvements regroupés : au plus un par image affichée.
  const moveRef = useRef<{ x: number; y: number } | null>(null);
  const rafRef = useRef(0);
  const flushMove = () => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    const p = moveRef.current;
    moveRef.current = null;
    if (p) send({ type: 'move', ...p });
  };
  const queueMove = (p: { x: number; y: number }) => {
    moveRef.current = p;
    if (!rafRef.current) rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; flushMove(); });
  };
  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);

  const toFrame = (e: React.MouseEvent) => {
    const c = canvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return {
      x: Math.max(0, Math.round((e.clientX - r.left) / r.width * dims.current.w)),
      y: Math.max(0, Math.round((e.clientY - r.top) / r.height * dims.current.h)),
    };
  };
  const btn = (b: number) => (b === 2 ? 1 : b === 1 ? 2 : 0); // bouton JS → 0=gauche 1=droit 2=milieu

  // Clavier : capté tant que la souris est sur l'écran distant ou qu'il a le focus (codes virtuels Windows ≈ keyCode).
  useEffect(() => {
    if (!control) return;
    const onKey = (down: boolean) => (e: KeyboardEvent) => {
      if (document.activeElement !== canvasRef.current) return;
      if (e.keyCode) { send({ type: 'key', keycode: e.keyCode, down }); e.preventDefault(); }
    };
    const kd = onKey(true), ku = onKey(false);
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, [control]);

  const events = control ? {
    onMouseMove: (e: React.MouseEvent) => queueMove(toFrame(e)),
    onMouseDown: (e: React.MouseEvent) => { canvasRef.current?.focus(); flushMove(); send({ type: 'down', ...toFrame(e), button: btn(e.button) }); },
    onMouseUp: (e: React.MouseEvent) => { flushMove(); send({ type: 'up', ...toFrame(e), button: btn(e.button) }); },
    onWheel: (e: React.WheelEvent) => { flushMove(); send({ type: 'wheel', ...toFrame(e as unknown as React.MouseEvent), wheel: e.deltaY < 0 ? 1 : -1 }); },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  } : {};

  const selectMonitor = (i: number) => { setSelMon(i); send({ type: 'monitor', monitor: i }); };
  const toggleFullscreen = () => { if (!document.fullscreenElement) rootRef.current?.requestFullscreen?.(); else document.exitFullscreen?.(); };
  const close = () => { wsRef.current?.close(); if (document.fullscreenElement) document.exitFullscreen?.(); onClose(); };

  // Texte d'état : la réponse de l'utilisateur prime sur l'état technique de la liaison.
  const refus = consent === 'denied' || consent === 'expired';
  const statusText = status === 'live' ? (info || 'En direct')
    : refus ? CONSENT_TEXT[consent]
    : status === 'connecting' ? (consent ? CONSENT_TEXT[consent] : 'Demande envoyée au poste, ouverture de la session…')
    : status === 'closed' ? 'Session terminée.'
    : (info || 'Erreur');
  const icone = status === 'error' && !refus ? '⚠️' : refus ? '🚫' : status === 'closed' ? '⏹' : consent === 'pending' ? '🙋' : '⏳';

  return (
    <div ref={rootRef} style={{ position: 'fixed', inset: 0, zIndex: 10001, display: 'flex', flexDirection: 'column', background: '#000' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 12px', background: '#0f172a', borderBottom: '1px solid #1e293b', flexShrink: 0, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc' }}>🖥️ {s.poste.name}</span>
        <span style={{ padding: '2px 7px', borderRadius: 4, fontSize: 10, fontWeight: 700, background: control ? '#fef3c7' : '#e2e8f0', color: control ? '#92400e' : '#334155' }}>
          {control ? 'CONTRÔLE' : 'OBSERVATION'}
        </span>
        <span style={{ fontSize: 12, color: status === 'live' ? '#4ade80' : status === 'error' ? '#f87171' : '#cbd5e1' }}>{statusText}</span>
        {consent && consent !== 'pending' && (
          <span title={CONSENT_TEXT[consent]} style={{ padding: '2px 7px', borderRadius: 4, fontSize: 10, fontWeight: 700,
            background: consent === 'granted' ? '#dcfce7' : consent === 'not_required' ? '#e2e8f0' : '#fee2e2',
            color: consent === 'granted' ? '#166534' : consent === 'not_required' ? '#334155' : '#991b1b' }}>
            {consent === 'granted' ? '✓ Consenti' : consent === 'denied' ? '✗ Refusé' : consent === 'not_required' ? 'Sans utilisateur' : '✗ Expiré'}
          </span>
        )}
        {monitors.length > 1 && (
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }} title="Écran à afficher">
            {monitors.map(m => (
              <button key={m.i} onClick={() => selectMonitor(m.i)} title={`${m.label} — ${m.w}×${m.h}`}
                style={{ ...barBtn, ...(selMon === m.i ? barBtnOn : null) }}>Écran {m.i + 1}{m.primary ? ' ★' : ''}</button>
            ))}
            <button onClick={() => selectMonitor(-1)} style={{ ...barBtn, ...(selMon === -1 ? barBtnOn : null) }}>Tous</button>
          </div>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {control && <button onClick={() => send({ type: 'sas' })} style={barBtn} title="Envoyer Ctrl+Alt+Suppr au poste">⎈ Ctrl+Alt+Suppr</button>}
          <button onClick={() => { actualRef.current = !actualRef.current; setActual(actualRef.current); fit(); }} style={{ ...barBtn, ...(actual ? barBtnOn : null) }}
            title="Afficher l'écran distant pixel pour pixel">Taille réelle</button>
          <button onClick={toggleFullscreen} style={barBtn}>⛶ Plein écran</button>
          <button onClick={close} style={{ ...barBtn, color: '#fca5a5', borderColor: '#7f1d1d' }}>⏹ Terminer</button>
        </div>
      </div>
      <div ref={boxRef} style={{ flex: 1, minHeight: 0, minWidth: 0, overflow: actual ? 'auto' : 'hidden', display: 'flex', position: 'relative' }}>
        {status !== 'live' && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#cbd5e1', textAlign: 'center', padding: 24 }}>
            <div style={{ fontSize: 40 }}>{icone}</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#f8fafc' }}>{statusText}</div>
            {status === 'connecting' && consent === 'pending' && !refus && (
              <div style={{ fontSize: 13, maxWidth: 440 }}>Une demande s'est affichée sur le poste. L'écran apparaîtra dès que l'utilisateur l'accepte ; sans réponse, la demande expire.</div>
            )}
            {(status === 'closed' || status === 'error') && (
              <button onClick={close} style={{ ...barBtn, marginTop: 8, color: '#f8fafc' }}>Fermer</button>
            )}
          </div>
        )}
        <canvas ref={canvasRef} tabIndex={0} {...events}
          style={{ display: 'block', margin: 'auto', flexShrink: 0, outline: 'none', cursor: control ? 'default' : 'not-allowed' }} />
      </div>
    </div>
  );
}

const barBtn: React.CSSProperties = {
  height: 28, padding: '0 10px', borderRadius: 6, border: '1px solid #334155', background: 'transparent',
  color: '#cbd5e1', fontSize: 12, fontWeight: 600, cursor: 'pointer',
};
const barBtnOn: React.CSSProperties = { background: '#fbbf24', color: '#0f172a', borderColor: '#fbbf24' };
