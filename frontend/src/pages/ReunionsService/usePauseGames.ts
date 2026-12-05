/** Jeux de pause proposés pendant une réunion (réglage « Admin jeux »). */
import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';

export type PauseGame = 'tetris' | 'pacman' | 'pacmanclassic' | 'mariokart';

export const PAUSE_GAMES: { key: PauseGame; label: string; description: string }[] = [
  { key: 'tetris', label: 'Tetris', description: 'Partie de 2 minutes, multijoueur' },
  { key: 'pacman', label: 'Glouton', description: 'Labyrinthe multijoueur, 2 minutes' },
  { key: 'pacmanclassic', label: 'Pac-Man', description: 'Arcade classique multijoueur' },
  { key: 'mariokart', label: 'Mario Kart', description: 'Mario Kart 64 auto-hébergé, 2 à 8 joueurs' },
];

const ALL: PauseGame[] = PAUSE_GAMES.map(g => g.key);

/** Liste des jeux activés ; tous par défaut (réglage absent ou API indisponible). */
export function usePauseGames(token: string | null | undefined) {
  const [enabled, setEnabled] = useState<PauseGame[]>(ALL);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    axios.get('/api/reunions-service/pause-games', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { if (!cancelled && Array.isArray(r.data?.enabled)) setEnabled(r.data.enabled); })
      .catch(() => { /* garder tous les jeux */ })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [token]);

  /** Active ou désactive un jeu et enregistre (admins du module). */
  const toggle = useCallback(async (game: PauseGame, on: boolean) => {
    const next = on ? ALL.filter(g => g === game || enabled.includes(g)) : enabled.filter(g => g !== game);
    const previous = enabled;
    setEnabled(next);
    try {
      const r = await axios.put('/api/reunions-service/pause-games', { enabled: next }, { headers: { Authorization: `Bearer ${token}` } });
      if (Array.isArray(r.data?.enabled)) setEnabled(r.data.enabled);
    } catch (e) {
      setEnabled(previous);
      throw e;
    }
  }, [enabled, token]);

  return { enabled, loaded, toggle, isEnabled: (g: PauseGame) => enabled.includes(g) };
}
