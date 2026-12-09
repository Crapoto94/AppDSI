import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useAuth } from '../../contexts/AuthContext';
import { isHubAdmin, openRemoteWindow, reportRemoteState, startRemoteSession, type Poste, type Session } from './remoteControl';

// Action « Prise en main à distance » : recherche un poste Windows suivi par IRS et ouvre la session DANS le DSIHub,
// selon le guide « Prise en main IRS intégrée » : le serveur du DSIHub appelle l'API externe IRS avec la clé dédiée
// (Tickets → Administration → ⚙️ Paramètres) en transmettant le nom de l'agent connecté, puis la visionneuse IRS
// s'affiche dans un cadre. IRS garde la main sur le consentement de l'utilisateur du poste, le bandeau et le journal.
// La prise en main s'ouvre dans une nouvelle fenêtre (/tickets/prise-en-main). Ouverte à tous dans /tickets
// (`everyone`), réservée aux administrateurs ailleurs (/fast) ; chaque demande est inscrite au registre
// (hub.remote_control_log), consultable par les administrateurs.
export default function RemoteControlAction({ everyone = false }: { everyone?: boolean }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [registre, setRegistre] = useState(false);
  const [postes, setPostes] = useState<Poste[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
    const [observe, setObserve] = useState(false);
  const [reason, setReason] = useState('');

  // Recherche côté IRS (nom, FQDN, IP, dernier utilisateur, n° de série…), à partir de 2 caractères.
  useEffect(() => {
    if (!open || registre) return;
    const q = query.trim();
    if (q.length < 2) { setPostes([]); setLoading(false); return; }
    setLoading(true); setError('');
    const t = window.setTimeout(async () => {
      try {
        const r = await axios.get('/api/tickets/auto-actions/studio-irs/postes', { params: { q }, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
        setPostes(r.data || []);
      } catch (e: unknown) {
        setPostes([]);
        setError((axios.isAxiosError(e) && e.response?.data?.message) || 'Recherche des postes IRS impossible.');
      } finally { setLoading(false); }
    }, 300);
    return () => window.clearTimeout(t);
  }, [query, open, registre]);

  const show = () => { setOpen(true); setQuery(''); setPostes([]); setError(''); };

  const start = (p: Poste) => {
    setError('');
    try { openRemoteWindow(p, !observe, reason); setOpen(false); }
    catch (e: unknown) { setError(e instanceof Error ? e.message : 'Impossible d’ouvrir la fenêtre de prise en main.'); }
  };
  const admin = isHubAdmin(user);

  const found = [...postes].sort((a, b) => (a.status === 'online' ? 0 : 1) - (b.status === 'online' ? 0 : 1) || a.name.localeCompare(b.name));

  if (!everyone && !admin) return null;

  return (
    <>
      <button onClick={show}
        style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', cursor: 'pointer', textAlign: 'left', width: '100%' }}
        onMouseEnter={e => (e.currentTarget.style.borderColor = '#fbbf24')}
        onMouseLeave={e => (e.currentTarget.style.borderColor = '#e2e8f0')}>
        <span style={{ fontSize: 28, lineHeight: 1 }}>🖥️</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>Prise en main à distance</div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Affiche et contrôle l'écran d'un poste Windows suivi par IRS, directement dans le DSIHub (avec l'accord de l'utilisateur).</div>
        </div>
      </button>

      {open && createPortal(
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 16, width: 600, maxWidth: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '18px 22px', borderBottom: '1px solid #f1f5f9' }}>
              <div style={{ flex: 1, fontWeight: 700, fontSize: 16, color: '#0f172a' }}>{registre ? '📋 Registre des prises en main' : '🖥️ Prise en main à distance'}</div>
              {admin && <button onClick={() => setRegistre(r => !r)}
                style={{ background: 'none', border: '1px solid #e2e8f0', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12, color: '#475569' }}>
                {registre ? '← Postes' : '📋 Registre'}
              </button>}
              <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, color: '#94a3b8' }}>✕</button>
            </div>
            {registre ? <Registre /> : <div style={{ padding: '16px 22px', overflowY: 'auto' }}>
              <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="🔍 Nom du poste, IP, utilisateur… (2 caractères min.)"
                style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, marginBottom: 10, outline: 'none' }} />
              <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Motif (facultatif, ex. n° de ticket) — inscrit au registre du DSIHub"
                style={{ width: '100%', boxSizing: 'border-box', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 12, marginBottom: 10, outline: 'none' }} />
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#475569', marginBottom: 10, cursor: 'pointer' }}>
                <input type="checkbox" checked={observe} onChange={e => setObserve(e.target.checked)} />
                Observation seule (voir l'écran sans clavier ni souris)
              </label>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
                La demande est faite à votre nom ; l'utilisateur du poste doit l'accepter. Seuls les postes en ligne (point vert) peuvent être pris en main.
              </div>
              {loading && <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8' }}>Recherche…</div>}
              {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 14px', color: '#dc2626', fontSize: 13, marginBottom: 10 }}>{error}</div>}
              {!loading && !error && query.trim().length >= 2 && found.length === 0 && <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8', fontSize: 13 }}>Aucun poste Windows trouvé.</div>}
              {!loading && found.map(p => {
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
                    <button onClick={() => start(p)} disabled={!online}
                      title={online ? '' : 'Poste hors ligne : l’agent IRS ne répond pas'}
                      style={{ padding: '6px 12px', borderRadius: 6, border: 'none', background: online ? '#0f172a' : '#cbd5e1', color: '#fff', fontSize: 12, fontWeight: 700, cursor: online ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap' }}>
                      {observe ? 'Observer' : 'Prendre la main'}
                    </button>
                  </div>
                );
              })}
            </div>}
          </div>
        </div>,
        document.body,
      )}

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

// ── Visionneuse IRS dans un cadre (étape 3 du guide d'intégration) ───────────────────────────────────────────
// Le lien est à usage unique et valable 60 s. La visionneuse envoie son état par postMessage ; seuls les messages
// venant de l'origine de la plateforme IRS et marqués « irs-remote-control » sont pris en compte. Retirer le cadre
// ferme la connexion : IRS clôt et journalise la session (il n'y a pas d'appel séparé pour terminer).
type Status = 'connecting' | 'live' | 'closed' | 'error';
type Consent = '' | 'pending' | 'granted' | 'denied' | 'expired' | 'not_required';
const CONSENT_TEXT: Record<string, string> = {
  pending: "En attente de l'accord de l'utilisateur du poste…",
  granted: "Accord donné par l'utilisateur, affichage de l'écran…",
  denied: "L'utilisateur a refusé la prise en main.",
  expired: "L'utilisateur n'a pas répondu : la demande a expiré.",
  not_required: 'Aucune session ouverte sur le poste : affichage direct.',
};

export function RemoteViewer({ s: initial, onClose }: { s: Session; onClose: () => void }) {
  const [s, setS] = useState(initial);
  const [status, setStatus] = useState<Status>('connecting');
  const [consent, setConsent] = useState<Consent>('');
  const [frame, setFrame] = useState(true);
  const [relance, setRelance] = useState('');
  const [bloque, setBloque] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const etat = useRef({ status: 'connecting' as Status, consent: '' as Consent, fini: false });

  const fermeture = useRef<{ logId: number | null; timer: number } | null>(null);

  useEffect(() => {
    // En développement, React (StrictMode) démonte puis remonte l'effet aussitôt : la fin de session n'est donc
    // signalée qu'après un court délai, annulé si l'effet repart pour la même session.
    if (fermeture.current?.logId === s.logId) { window.clearTimeout(fermeture.current.timer); fermeture.current = null; }
    etat.current = { status: 'connecting', consent: '', fini: false };
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== s.origin || e.data?.source !== 'irs-remote-control') return;
      const st = e.data.status as Status | undefined;
      const c = (e.data.consent ?? '') as Consent;
      const avant = etat.current;
      setBloque(false);
      if (st && st !== avant.status) { setStatus(st); reportRemoteState(s.logId, { status: st, consent: c || undefined }); }
      else if (c && c !== avant.consent) reportRemoteState(s.logId, { consent: c });
      if (c !== avant.consent) setConsent(c);
      etat.current = { ...avant, status: st || avant.status, consent: c };
      // Refus, expiration ou « Terminer » dans la visionneuse : on retire le cadre (fin de session côté IRS).
      if (c === 'denied' || c === 'expired' || st === 'closed' || st === 'error') { etat.current.fini = true; setFrame(false); }
    };
    window.addEventListener('message', onMessage);
    // Fenêtre fermée par l'agent : la session se termine (les minuteurs ne s'exécutent plus à ce stade).
    const onPageHide = () => { if (!etat.current.fini) { etat.current.fini = true; reportRemoteState(s.logId, { status: 'closed' }); } };
    window.addEventListener('pagehide', onPageHide);
    // Aucun message de la visionneuse après 12 s : le navigateur a très probablement refusé le cadre
    // (adresse du DSIHub non déclarée côté IRS, ou certificat de la plateforme non reconnu).
    const garde = window.setTimeout(() => {
      if (etat.current.status === 'connecting' && !etat.current.consent) setBloque(true);
    }, 12_000);
    return () => {
      window.clearTimeout(garde);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', onPageHide);
      // Fermeture du cadre par l'agent : la session est terminée.
      if (!etat.current.fini) {
        const logId = s.logId;
        fermeture.current = { logId, timer: window.setTimeout(() => reportRemoteState(logId, { status: 'closed' }), 300) };
      }
    };
  }, [s]);

  const close = () => { if (document.fullscreenElement) document.exitFullscreen?.(); onClose(); };
  const toggleFullscreen = () => { if (!document.fullscreenElement) rootRef.current?.requestFullscreen?.(); else document.exitFullscreen?.(); };
  // Le lien est à usage unique : relancer = nouvel appel à IRS (étape 2).
  const relancer = async () => {
    setRelance('…');
    try {
      const nouvelle = await startRemoteSession(s.poste, s.control, s.reason, s.ticketId);
      setStatus('connecting'); setConsent(''); setFrame(true); setRelance(''); setBloque(false);
      setS(nouvelle);
    }
    catch (e: unknown) { setRelance((axios.isAxiosError(e) && e.response?.data?.message) || 'Impossible de relancer la prise en main.'); }
  };

  const refus = consent === 'denied' || consent === 'expired';
  const statusText = status === 'live' ? 'En direct'
    : refus ? CONSENT_TEXT[consent]
    : status === 'connecting' ? (consent ? CONSENT_TEXT[consent] : 'Ouverture de la session…')
    : status === 'closed' ? 'Session terminée.'
    : 'Lien expiré ou déjà utilisé, poste injoignable ou connexion coupée.';

  return (
    <div ref={rootRef} style={{ position: 'fixed', inset: 0, zIndex: 10001, display: 'flex', flexDirection: 'column', background: '#000' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 12px', background: '#0f172a', borderBottom: '1px solid #1e293b', flexShrink: 0, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc' }}>🖥️ {s.poste.name}</span>
        <span style={{ padding: '2px 7px', borderRadius: 4, fontSize: 10, fontWeight: 700, background: s.control ? '#fef3c7' : '#e2e8f0', color: s.control ? '#92400e' : '#334155' }}>
          {s.control ? 'CONTRÔLE' : 'OBSERVATION'}
        </span>
        <span style={{ fontSize: 12, color: status === 'live' ? '#4ade80' : status === 'error' || refus ? '#f87171' : '#cbd5e1' }}>{statusText}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button onClick={toggleFullscreen} style={barBtn}>⛶ Plein écran</button>
          <button onClick={close} style={{ ...barBtn, color: '#fca5a5', borderColor: '#7f1d1d' }}>⏹ Fermer</button>
        </div>
      </div>
      {bloque && frame && (
        <div style={{ background: '#7f1d1d', color: '#fee2e2', fontSize: 12.5, padding: '8px 14px', lineHeight: 1.5, flexShrink: 0 }}>
          ⚠️ La visionneuse IRS ne répond pas. Si le cadre ci-dessous indique « a refusé de se connecter », l'adresse du DSIHub
          (<code>{window.location.origin}</code>) n'est pas déclarée côté IRS : l'administrateur IRS doit l'ajouter aux applications
          autorisées à afficher la visionneuse. Sinon, vérifiez que ce navigateur reconnaît le certificat de {s.origin}.
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex' }}>
        {frame ? (
          <iframe key={s.viewerUrl} src={s.viewerUrl} title={`Prise en main de ${s.poste.name}`} allow="fullscreen"
            style={{ flex: 1, width: '100%', minWidth: 0, minHeight: 640, border: 0, background: '#000' }} />
        ) : (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#cbd5e1', textAlign: 'center', padding: 24 }}>
            <div style={{ fontSize: 40 }}>{refus ? '🚫' : status === 'closed' ? '⏹' : '⚠️'}</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#f8fafc' }}>{statusText}</div>
            {refus && <div style={{ fontSize: 13, maxWidth: 460 }}>Si l'utilisateur est absent du poste, passez directement par IRS.</div>}
            {relance && relance !== '…' && <div style={{ fontSize: 13, color: '#fca5a5', maxWidth: 460 }}>{relance}</div>}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {status !== 'closed' && <button onClick={relancer} disabled={relance === '…'} style={{ ...barBtn, color: '#f8fafc' }}>{relance === '…' ? 'Relance…' : '↻ Relancer'}</button>}
              <button onClick={close} style={{ ...barBtn, color: '#f8fafc' }}>Fermer</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const barBtn: React.CSSProperties = {
  height: 28, padding: '0 10px', borderRadius: 6, border: '1px solid #334155', background: 'transparent',
  color: '#cbd5e1', fontSize: 12, fontWeight: 600, cursor: 'pointer',
};
