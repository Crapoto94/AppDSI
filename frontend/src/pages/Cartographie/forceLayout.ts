/**
 * Placement automatique des nœuds (Fruchterman-Reingold simplifié, déterministe) :
 * suffisant pour quelques centaines de nœuds, sans dépendance supplémentaire.
 * `groups` (facultatif) attire les nœuds d'un même groupe (ex. bloc applicatif) les uns vers les autres.
 */
export function forceLayout(ids: string[], edges: [string, string][], opts: { width?: number; height?: number; iterations?: number; groups?: Record<string, string> } = {}) {
  const n = ids.length;
  const W = opts.width || Math.max(700, Math.sqrt(n) * 170);
  const H = opts.height || Math.max(500, Math.sqrt(n) * 120);
  const k = Math.sqrt((W * H) / Math.max(n, 1)) * 0.9;
  const pos: Record<string, { x: number; y: number }> = {};
  ids.forEach((id, i) => {
    const a = (2 * Math.PI * i) / Math.max(n, 1);
    pos[id] = { x: W / 2 + (W / 2.5) * Math.cos(a), y: H / 2 + (H / 2.5) * Math.sin(a) };
  });
  const iterations = opts.iterations || 300;
  let t = W / 10;
  for (let it = 0; it < iterations; it++) {
    const disp: Record<string, { x: number; y: number }> = {};
    for (const id of ids) disp[id] = { x: 0, y: 0 };
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = ids[i], b = ids[j];
        let dx = pos[a].x - pos[b].x, dy = pos[a].y - pos[b].y;
        let d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        if (d > k * 6) continue;
        const f = (k * k) / d;
        dx /= d; dy /= d;
        disp[a].x += dx * f; disp[a].y += dy * f; disp[b].x -= dx * f; disp[b].y -= dy * f;
        if (opts.groups && opts.groups[a] && opts.groups[a] === opts.groups[b]) {
          const g = (d * d) / k * 0.05;
          disp[a].x -= dx * g; disp[a].y -= dy * g; disp[b].x += dx * g; disp[b].y += dy * g;
        }
      }
    }
    for (const [a, b] of edges) {
      if (!pos[a] || !pos[b] || a === b) continue;
      let dx = pos[a].x - pos[b].x, dy = pos[a].y - pos[b].y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = (d * d) / k;
      dx /= d; dy /= d;
      disp[a].x -= dx * f; disp[a].y -= dy * f; disp[b].x += dx * f; disp[b].y += dy * f;
    }
    for (const id of ids) {
      // légère gravité vers le centre (évite que les composants isolés partent loin)
      disp[id].x += (W / 2 - pos[id].x) * 0.6;
      disp[id].y += (H / 2 - pos[id].y) * 0.6;
      const d = Math.sqrt(disp[id].x ** 2 + disp[id].y ** 2) || 0.01;
      pos[id].x += (disp[id].x / d) * Math.min(d, t);
      pos[id].y += (disp[id].y / d) * Math.min(d, t);
    }
    t *= 0.985;
  }
  return pos;
}
