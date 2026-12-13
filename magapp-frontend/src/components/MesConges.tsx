import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { CalendarDays, Loader2, X } from 'lucide-react';

// Tuile « Mes congés » de « Mes outils DSI » : fenêtre qui héberge le widget de VibeCongés (<vibe-mes-conges>).
// L'écran (soldes, calendrier, « Faire une demande », « Historique des demandes ») est le code de VibeCongés lui-même, chargé
// depuis son serveur ({api}/widget/mes-conges.js) : une modification de l'écran « Mes congés » de VibeCongés arrive ici dès le
// déploiement de VibeCongés, sans reconstruire le MagApp. Le widget est isolé (Shadow DOM) : nos styles ne le touchent pas.
// Session : le backend du hub (/api/mes-conges/session) demande à VibeCongés un jeton d'une heure pour l'agent connecté,
// limité à SES congés ; le widget en redemande un de lui-même s'il expire pendant que la fenêtre est ouverte.

interface Session { jeton: string; api: string; widget: string }
type ElementConges = HTMLElement & { obtenirJeton?: () => Promise<string | null> };

const scripts = new Map<string, Promise<void>>();
function chargerScript(url: string): Promise<void> {
  if (customElements.get('vibe-mes-conges')) return Promise.resolve();
  let p = scripts.get(url);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url; s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(url); s.remove(); reject(new Error('Le module « Mes congés » de VibeCongés ne se charge pas (serveur injoignable ?).')); };
      document.head.appendChild(s);
    });
    scripts.set(url, p);
  }
  return p;
}

async function demanderSession(): Promise<Session> {
  const token = localStorage.getItem('token') || '';
  const r = await axios.get<Session>('/api/mes-conges/session', { headers: { Authorization: `Bearer ${token}` } });
  return r.data;
}

export default function MesConges({ beta, onClose }: { beta?: boolean; onClose: () => void }) {
  const hote = useRef<HTMLDivElement>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, setChargement] = useState(true);
  const [essai, setEssai] = useState(0);

  useEffect(() => {
    let vivant = true;
    let el: ElementConges | null = null;
    (async () => {
      try {
        const s = await demanderSession();
        await chargerScript(s.widget);
        if (!vivant || !hote.current) return;
        let premier: string | null = s.jeton;   // premier jeton déjà obtenu ; les suivants sont redemandés au hub
        el = document.createElement('vibe-mes-conges') as ElementConges;
        el.setAttribute('api', s.api);
        el.obtenirJeton = async () => {
          if (premier) { const j = premier; premier = null; return j; }
          return (await demanderSession()).jeton;
        };
        hote.current.replaceChildren(el);
        setChargement(false);
      } catch (e) {
        const x = e as { response?: { data?: { message?: string } }; message?: string };
        if (vivant) { setErreur(x.response?.data?.message || x.message || 'Erreur inattendue'); setChargement(false); }
      }
    })();
    return () => { vivant = false; el?.remove(); };
  }, [essai]);

  // Échap ferme la fenêtre (une fenêtre ouverte DANS le widget traite Échap elle-même et ne le laisse pas remonter).
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', zIndex: 2300, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, overflowY: 'auto' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="mes-conges-titre"
        style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 1280, margin: '16px 0', boxShadow: '0 20px 50px rgba(0,0,0,.3)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 20px', borderBottom: '1px solid #e2e8f0' }}>
          <div style={{ width: 36, height: 36, borderRadius: 10, background: '#dbe1ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><CalendarDays size={20} color="#0f2a66" /></div>
          <h2 id="mes-conges-titre" style={{ margin: 0, flex: 1, fontSize: 18, fontWeight: 700, color: '#1e293b', display: 'flex', alignItems: 'center', gap: 8 }}>
            Mes congés
            {beta && <span style={{ background: '#f59e0b', color: '#1e293b', fontSize: '0.55rem', fontWeight: 800, padding: '1px 5px', borderRadius: 6, letterSpacing: '0.05em' }}>BETA</span>}
          </h2>
          <button onClick={onClose} aria-label="Fermer Mes congés" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: 4 }}><X size={20} /></button>
        </div>
        <div style={{ padding: 20 }}>
          {chargement && <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#64748b', justifyContent: 'center', padding: 24 }}><Loader2 size={18} className="spin" />Connexion à VibeCongés…</div>}
          {erreur && (
            <div role="alert" style={{ background: '#fee2e2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 12px', color: '#b91c1c', fontSize: 14, display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ flex: 1 }}>{erreur}</span>
              <button onClick={() => { setErreur(null); setChargement(true); setEssai((n) => n + 1); }} style={{ background: '#fff', border: '1px solid #fca5a5', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', color: '#b91c1c' }}>Réessayer</button>
            </div>
          )}
          <div ref={hote} />
        </div>
      </div>
    </div>
  );
}
