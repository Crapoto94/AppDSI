import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { ScreenShare, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { RemoteViewer } from '../pages/Tickets/RemoteControlAction';
import { isHubAdmin, startRemoteSession, type Session } from '../pages/Tickets/remoteControl';

// Icône de prise en main à distance, à placer juste après un nom de PC (/parc, /tickets). Réservée aux administrateurs.
//   écran coloré, cliquable       → poste connu de Studio IRS et en ligne : prise en main possible
//   écran gris                    → poste connu de Studio IRS mais éteint
//   écran coloré + croix rouge    → poste inconnu de Studio IRS (pas d'agent) mais qui répond au ping
//   écran gris + croix rouge      → poste inconnu de Studio IRS et qui ne répond pas au ping
// Les états sont demandés par lots (GET /api/tickets/auto-actions/studio-irs/etat) et gardés 1 min en mémoire.
interface Etat {
  studio: boolean;
  online?: boolean;
  hostId?: string;
  name?: string;
  os?: string;
  lastSeenAt?: string | null;
  pingable?: boolean | null;
  studioErreur?: string | null;
}

const cache = new Map<string, { at: number; etat: Etat | null }>();
const enCours = new Map<string, Promise<Etat | null>>();
const file: { nom: string; resolve: (e: Etat | null) => void }[] = [];
let minuteur = 0;

function lancerLot() {
  minuteur = 0;
  const lot = file.splice(0, 50);
  if (file.length) minuteur = window.setTimeout(lancerLot, 0);
  axios.get('/api/tickets/auto-actions/studio-irs/etat', {
    params: { noms: lot.map(x => x.nom).join(',') },
    headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
  }).then(r => {
    for (const x of lot) { const e = r.data?.[x.nom] ?? null; cache.set(x.nom, { at: Date.now(), etat: e }); x.resolve(e); }
  }).catch(() => { for (const x of lot) { cache.set(x.nom, { at: Date.now(), etat: null }); x.resolve(null); } })
    .finally(() => { for (const x of lot) enCours.delete(x.nom); });
}

function etatDe(nom: string): Promise<Etat | null> {
  const c = cache.get(nom);
  if (c && Date.now() - c.at < 60_000) return Promise.resolve(c.etat);
  const p0 = enCours.get(nom);
  if (p0) return p0;
  const p = new Promise<Etat | null>(resolve => {
    file.push({ nom, resolve });
    if (!minuteur) minuteur = window.setTimeout(lancerLot, 80);
  });
  enCours.set(nom, p);
  return p;
}

export default function RemoteControlIcon({ name, size = 15 }: { name?: string | null; size?: number }) {
  const { user } = useAuth();
  const admin = isHubAdmin(user);
  const nom = String(name || '').trim();
  const [etat, setEtat] = useState<Etat | null | undefined>(undefined);
  const [demande, setDemande] = useState(false);
  const [live, setLive] = useState<Session | null>(null);

  useEffect(() => {
    if (!admin || !nom) return;
    let actif = true;
    etatDe(nom).then(e => { if (actif) setEtat(e); });
    return () => { actif = false; };
  }, [admin, nom]);

  if (!admin || !nom || !etat) return null;

  const pret = etat.studio && etat.online;
  const gris = etat.studio ? !etat.online : !etat.pingable;
  const croix = !etat.studio;
  const titre = etat.studio
    ? (etat.online ? `Prendre la main sur ${etat.name || nom} (Studio IRS, en ligne)`
      : `${etat.name || nom} : connu de Studio IRS mais éteint${etat.lastSeenAt ? ` (vu le ${new Date(etat.lastSeenAt).toLocaleString('fr-FR')})` : ''}`)
    : `${nom} : inconnu de Studio IRS (pas d'agent installé)${etat.studioErreur ? ` — Studio IRS : ${etat.studioErreur}` : ''} — ${etat.pingable ? 'répond au ping' : etat.pingable === false ? 'ne répond pas au ping' : 'ping impossible depuis le serveur'}`;

  return (
    <>
      <span title={titre} role={pret ? 'button' : undefined}
        onClick={e => { e.stopPropagation(); if (pret) setDemande(true); }}
        style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', marginLeft: 6, verticalAlign: 'middle', cursor: pret ? 'pointer' : 'help', flexShrink: 0 }}>
        <ScreenShare size={size} color={gris ? '#94a3b8' : pret ? '#16a34a' : '#2563eb'} strokeWidth={2.2} />
        {croix && (
          <span style={{ position: 'absolute', right: -4, bottom: -3, background: '#fff', borderRadius: '50%', lineHeight: 0 }}>
            <X size={Math.max(9, Math.round(size * 0.62))} color="#dc2626" strokeWidth={3.5} />
          </span>
        )}
      </span>
      {demande && etat.hostId && createPortal(
        <Demande poste={{ id: etat.hostId, name: etat.name || nom, os: etat.os }}
          onCancel={() => setDemande(false)} onStarted={s => { setDemande(false); setLive(s); }} />, document.body)}
      {live && createPortal(<RemoteViewer s={live} onClose={() => setLive(null)} />, document.body)}
    </>
  );
}

/** Confirmation avant la prise en main : mode (contrôle / observation) et motif inscrit au registre. */
function Demande({ poste, onCancel, onStarted }: { poste: { id: string; name: string; os?: string }; onCancel: () => void; onStarted: (s: Session) => void }) {
  const [observe, setObserve] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { onStarted(await startRemoteSession(poste, !observe, reason)); }
    catch (e: unknown) { setError((axios.isAxiosError(e) && e.response?.data?.message) || 'Impossible de démarrer la prise en main.'); setBusy(false); }
  };
  return (
    <div onClick={e => { e.stopPropagation(); onCancel(); }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, width: 440, maxWidth: '100%', padding: '20px 22px', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
        <div style={{ fontWeight: 700, fontSize: 16, color: '#0f172a' }}>🖥️ Prendre la main sur {poste.name}</div>
        {poste.os && <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>{poste.os}</div>}
        <input autoFocus value={reason} onChange={e => setReason(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !busy) void go(); }}
          placeholder="Motif (ex. n° de ticket) — inscrit au registre"
          style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, margin: '14px 0 10px', outline: 'none' }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#475569', cursor: 'pointer' }}>
          <input type="checkbox" checked={observe} onChange={e => setObserve(e.target.checked)} /> Observation seule (sans clavier ni souris)
        </label>
        <div style={{ fontSize: 12, color: '#64748b', marginTop: 10 }}>L'utilisateur du poste devra accepter la demande affichée sur son écran.</div>
        {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '8px 12px', color: '#dc2626', fontSize: 12, marginTop: 10 }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button onClick={onCancel} style={{ padding: '7px 14px', borderRadius: 6, border: '1px solid #e2e8f0', background: '#fff', cursor: 'pointer', fontSize: 13, color: '#64748b' }}>Annuler</button>
          <button onClick={go} disabled={busy} style={{ padding: '7px 14px', borderRadius: 6, border: 'none', background: '#0f172a', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 700, opacity: busy ? 0.6 : 1 }}>
            {busy ? 'Connexion…' : observe ? 'Observer' : 'Prendre la main'}
          </button>
        </div>
      </div>
    </div>
  );
}
