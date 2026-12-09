import axios from 'axios';

// Fonctions partagées de la prise en main à distance (RemoteControlAction, components/RemoteControlIcon).

export interface Poste {
  id: string;
  name: string;
  fqdn?: string;
  os?: string;
  status?: string;
  lastSeenAt?: string | null;
  url?: string;
}

export interface Session { poste: Poste; control: boolean; session: string; wsPath: string }

/** Administrateur du DSIHub (même règle que isAdminLike côté serveur). */
export function isHubAdmin(user: { role?: string; username?: string } | null | undefined): boolean {
  const login = (user?.username || '').toLowerCase();
  return !!user && (['admin', 'superadmin'].includes(user.role || '') || login === 'admin' || login === 'adminhub');
}

/** Demande la session à Studio IRS (consentement de l'utilisateur, inscription au registre). */
export async function startRemoteSession(p: Poste, control: boolean, reason: string): Promise<Session> {
  const tk = localStorage.getItem('token');
  const r = await axios.post(`/api/tickets/auto-actions/studio-irs/postes/${p.id}/session`,
    { control, reason: reason.trim(), hostName: p.name }, { headers: { Authorization: `Bearer ${tk}` } });
  return { poste: p, control, session: r.data.session, wsPath: r.data.wsPath };
}
