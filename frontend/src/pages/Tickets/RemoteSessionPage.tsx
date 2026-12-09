import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { RemoteViewer } from './RemoteControlAction';
import { startRemoteSession, type Session } from './remoteControl';

// Fenêtre de prise en main (/tickets/prise-en-main?host=…&name=…&control=1&reason=…&ticket=…), ouverte par
// openRemoteWindow(). Elle demande la session à IRS au chargement puis affiche la visionneuse sur toute la fenêtre ;
// à la fin, le commentaire avec la durée est posté dans le ticket par le serveur.
export default function RemoteSessionPage() {
  const params = new URLSearchParams(window.location.search);
  const host = params.get('host') || '';
  const name = params.get('name') || host;
  const control = params.get('control') !== '0';
  const reason = params.get('reason') || '';
  const ticket = params.get('ticket');
  const [s, setS] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const demandee = useRef(false); // une seule demande, même si React (StrictMode) relance l'effet

  useEffect(() => {
    document.title = `Prise en main — ${name}`;
    if (demandee.current || !host) return;
    demandee.current = true;
    startRemoteSession({ id: host, name, os: params.get('os') || undefined }, control, reason, ticket)
      .then(setS)
      .catch((e: unknown) => setError((axios.isAxiosError(e) && e.response?.data?.message) || 'Impossible de démarrer la prise en main.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (s) return <RemoteViewer s={s} onClose={() => window.close()} />;
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#0f172a', color: '#e2e8f0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, textAlign: 'center', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ fontSize: 40 }}>{error || !host ? '⚠️' : '⏳'}</div>
      <div style={{ fontSize: 16, fontWeight: 600 }}>🖥️ {name || 'Prise en main'}</div>
      <div style={{ fontSize: 14, color: error || !host ? '#fca5a5' : '#cbd5e1', maxWidth: 520 }}>
        {!host ? 'Poste non précisé.' : error || 'Demande de prise en main envoyée à IRS…'}
      </div>
      {(error || !host) && (
        <button onClick={() => window.close()} style={{ marginTop: 8, height: 30, padding: '0 14px', borderRadius: 6, border: '1px solid #334155', background: 'transparent', color: '#f8fafc', fontWeight: 600, cursor: 'pointer' }}>
          Fermer
        </button>
      )}
    </div>
  );
}
