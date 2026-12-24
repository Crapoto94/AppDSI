import axios from 'axios';

/**
 * Le serveur refuse-t-il la session gardée sur ce poste ?
 *
 * Le magasin affichait l'identité mémorisée sans vérifier le jeton : s'il n'était plus accepté (clé du serveur changée,
 * jeton absent), le nom restait affiché mais des tuiles (Entretiens professionnels, Mes congés…) disparaissaient sans message.
 * Seule une réponse explicite du serveur (401 / 403) compte : panne, délai dépassé ou réseau coupé ne déconnectent personne.
 */
export async function sessionRefusee(): Promise<boolean> {
  const token = localStorage.getItem('token') || '';
  if (!token) return true;
  try {
    await axios.get('/api/auth/me', { headers: { Authorization: `Bearer ${token}` }, timeout: 5000 });
    return false;
  } catch (e) {
    const status = axios.isAxiosError(e) ? e.response?.status : undefined;
    if (status !== 401 && status !== 403) return false;
    // Un autre onglet vient peut-être de se reconnecter : son jeton neuf ne doit pas être effacé.
    return (localStorage.getItem('token') || '') === token;
  }
}

/** Oublie la session refusée. Le choix « Se déconnecter » (magapp_sso_off) n'est pas modifié. */
export function oublierSession(): void {
  for (const cle of ['token', 'user', 'magapp_user']) localStorage.removeItem(cle);
  sessionStorage.removeItem('magapp_user');
}
