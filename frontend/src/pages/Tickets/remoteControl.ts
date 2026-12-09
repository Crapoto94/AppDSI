import axios from 'axios';

// Fonctions partagées de la prise en main à distance (RemoteControlAction, components/RemoteControlIcon).

export interface Poste {
  id: string;
  name: string;
  fqdn?: string;
  os?: string;
  status?: string;
  lastSeenAt?: string | null;
}

/** Session ouverte par IRS : lien de visionneuse à usage unique (60 s) et origine de la plateforme à vérifier. */
export interface Session { poste: Poste; control: boolean; reason: string; ticketId?: string | number | null; logId: number | null; viewerUrl: string; origin: string }

/** Administrateur du DSIHub (même règle que isAdminLike côté serveur). */
export function isHubAdmin(user: { role?: string; username?: string } | null | undefined): boolean {
  const login = (user?.username || '').toLowerCase();
  return !!user && (['admin', 'superadmin'].includes(user.role || '') || login === 'admin' || login === 'adminhub');
}

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

/** Demande la session à IRS, au nom de l'agent connecté (consentement de l'utilisateur, inscription au registre). */
export async function startRemoteSession(p: Poste, control: boolean, reason: string, ticketId?: string | number | null): Promise<Session> {
  const r = await axios.post(`/api/tickets/auto-actions/studio-irs/postes/${p.id}/session`,
    { control, reason: reason.trim(), hostName: p.name, ticketId: ticketId || null }, { headers: auth() });
  return { poste: p, control, reason, ticketId: ticketId || null, logId: r.data.logId ?? null, viewerUrl: r.data.viewerUrl, origin: r.data.origin };
}

/**
 * Ouvre la prise en main dans une nouvelle fenêtre (page /tickets/prise-en-main), qui demande elle-même la session
 * à IRS : la fenêtre est ouverte pendant le clic, sans être bloquée par le navigateur.
 */
export function openRemoteWindow(p: Poste, control: boolean, reason: string, ticketId?: string | number | null) {
  const q = new URLSearchParams({ host: p.id, name: p.name, control: control ? '1' : '0' });
  if (p.os) q.set('os', p.os);
  if (reason.trim()) q.set('reason', reason.trim());
  if (ticketId) q.set('ticket', String(ticketId));
  const w = window.open(`/tickets/prise-en-main?${q}`, `prise-en-main-${p.id}`,
    `popup,width=${Math.min(1600, screen.availWidth)},height=${Math.min(1000, screen.availHeight)}`);
  if (!w) throw new Error('Le navigateur a bloqué l’ouverture de la fenêtre : autorisez les fenêtres pour le DSIHub.');
  w.focus();
}

/**
 * Remonte l'état de la visionneuse au registre (sans bloquer l'affichage en cas d'échec). `keepalive` : l'appel
 * part même si la fenêtre est en train de se fermer.
 */
export function reportRemoteState(logId: number | null, etat: { status?: string; consent?: string; error?: string }) {
  if (!logId) return;
  fetch(`/api/tickets/auto-actions/studio-irs/sessions/${logId}/etat`, {
    method: 'POST', keepalive: true,
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify(etat),
  }).catch(() => {});
}
