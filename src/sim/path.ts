import { CELL, DOOR, FREE, GH, GW, LOW, WALL, WINDOW, idx, type GameMap, type Pt } from './map';

/** A* over the nav grid. Buffers are reused between searches and invalidated with a stamp. */
export class Pathfinder {
  private g = new Float32Array(GW * GH);
  private from = new Int32Array(GW * GH);
  private stamp = new Uint32Array(GW * GH);
  private done = new Uint32Array(GW * GH);
  private run = 0;
  private heap: number[] = [];
  private key = new Float32Array(GW * GH);
  /** @param road when given, cells off the road cost more */
  constructor(private m: GameMap, private road?: Uint8Array) {}

  private push(i: number) {
    const h = this.heap, k = this.key; let c = h.length; h.push(i);
    while (c > 0) { const p = (c - 1) >> 1; if (k[h[p]] <= k[i]) break; h[c] = h[p]; c = p; }
    h[c] = i;
  }
  private pop() {
    const h = this.heap, k = this.key, top = h[0], last = h.pop()!;
    if (h.length) {
      let p = 0;
      for (;;) {
        let c = 2 * p + 1; if (c >= h.length) break;
        if (c + 1 < h.length && k[h[c + 1]] < k[h[c]]) c++;
        if (k[h[c]] >= k[last]) break;
        h[p] = h[c]; p = c;
      }
      h[p] = last;
    }
    return top;
  }

  nearestFree(x: number, y: number, max = 8): Pt | null {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    let best: Pt | null = null, bd = Infinity;
    for (let r = 0; r <= max && !best; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const X = cx + dx, Y = cy + dy;
      if (X < 0 || Y < 0 || X >= GW || Y >= GH || this.m.grid[Y * GW + X] !== FREE) continue;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = { x: (X + 0.5) * CELL, y: (Y + 0.5) * CELL }; }
    }
    return best;
  }

  /** @param doorCost extra cost for passing a closed door (zombies have to break it) */
  find(ax: number, ay: number, bx: number, by: number, doorCost: number, limit = 60000): Pt[] | null {
    const { grid } = this.m;
    const a = this.walk(ax, ay) ? { x: ax, y: ay } : this.nearestFree(ax, ay);
    const b = this.walk(bx, by) ? { x: bx, y: by } : this.nearestFree(bx, by);
    if (!a || !b) return null;
    const s = idx(a.x, a.y), e = idx(b.x, b.y), ex = e % GW, ey = Math.floor(e / GW), run = ++this.run;
    this.heap.length = 0;
    this.g[s] = 0; this.stamp[s] = run; this.from[s] = -1; this.key[s] = 0; this.push(s);
    let n = 0;
    while (this.heap.length) {
      const i = this.pop();
      if (this.done[i] === run) continue;
      this.done[i] = run;
      if (i === e) return this.trace(e, a, b);
      if (++n > limit) return null;
      const x = i % GW, y = (i - x) / GW;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= GW || Y >= GH) continue;
        const j = Y * GW + X, v = grid[j];
        if (v === WALL || v === LOW || this.done[j] === run) continue;
        // Only the dead go through unbroken glass.
        if (v === WINDOW && doorCost < 5 && this.m.doors[this.m.doorAt[j]].hp > 0) continue;
        if (dx && dy && (!this.open(i + dx) || !this.open(i + dy * GW))) continue;
        let c = dx && dy ? 1.414 : 1;
        if (v === DOOR || v === WINDOW) { const d = this.m.doors[this.m.doorAt[j]]; if (d.hp > 0) c += doorCost * (doorCost < 5 ? 1 : (Math.max(0.15, Math.min(6, d.hp / 100)) + d.boards * 0.9) * (v === WINDOW ? 1.6 : 1)); }
        // Prefer a little distance from walls: looks natural and avoids snagging.
        if (grid[j + 1] || grid[j - 1] || grid[j + GW] || grid[j - GW]) c += 0.35;
        if (this.road && !this.road[j]) c *= 1.9;
        const g = this.g[i] + c;
        if (this.stamp[j] === run && g >= this.g[j]) continue;
        this.g[j] = g; this.stamp[j] = run; this.from[j] = i;
        const hx = Math.abs(X - ex), hy = Math.abs(Y - ey);
        this.key[j] = g + (Math.max(hx, hy) + 0.414 * Math.min(hx, hy)) * 1.05;
        this.push(j);
      }
    }
    return null;
  }
  private open(i: number) { const v = this.m.grid[i]; return v === FREE || v === DOOR || v === WINDOW; }
  private walk(x: number, y: number) { const i = idx(x, y); return i >= 0 && this.open(i); }

  private trace(e: number, a: Pt, b: Pt): Pt[] {
    const raw: Pt[] = [];
    for (let i = e; i !== -1; i = this.from[i]) raw.push({ x: (i % GW + 0.5) * CELL, y: (Math.floor(i / GW) + 0.5) * CELL });
    raw.reverse(); raw[raw.length - 1] = b;
    // Straighten: skip every waypoint we can walk to directly.
    const out: Pt[] = []; let at = a, i = 0;
    while (i < raw.length) {
      let k = Math.min(raw.length - 1, i + (this.road ? 7 : 24));
      while (k > i && !this.walkLine(at.x, at.y, raw[k].x, raw[k].y)) k--;
      out.push(raw[k]); at = raw[k]; i = k + 1;
    }
    return out;
  }
  /** True when a person can walk the straight line. Doors are skipped so they stay waypoints. */
  walkLine(x: number, y: number, x2: number, y2: number) {
    const d = Math.hypot(x2 - x, y2 - y), n = Math.ceil(d / 0.2), nx = d ? (-(y2 - y) / d) * 0.22 : 0, ny = d ? ((x2 - x) / d) * 0.22 : 0;
    for (let i = 1; i <= n; i++) {
      const px = x + ((x2 - x) * i) / n, py = y + ((y2 - y) * i) / n;
      const p = idx(px + nx, py + ny), q = idx(px - nx, py - ny);
      if (p < 0 || q < 0 || this.m.grid[p] !== FREE || this.m.grid[q] !== FREE) return false;
    }
    return true;
  }
}

export function sightLine(m: GameMap, x: number, y: number, x2: number, y2: number) {
  const n = Math.ceil(Math.hypot(x2 - x, y2 - y) / 0.35);
  for (let i = 1; i < n; i++) {
    const c = idx(x + ((x2 - x) * i) / n, y + ((y2 - y) * i) / n);
    if (c < 0 || m.grid[c] === WALL) return false;
    if (m.grid[c] === DOOR) { const d = m.doors[m.doorAt[c]]; if (d.hp > 0 && d.openT <= 0) return false; }
  }
  return true;
}
