import { CELL, FREE, GW, LOW, WALL, idx, type Pt, type Solid } from './map';
import { dist, type World } from './world';
import type { Survivor } from './types';

/** Shared rules for things that can be broken and mended. Both functions return true when it gives way. */
export function damageSolid(w: World, id: number, dmg: number, by: Survivor | null): boolean {
  const s = w.map.solids[id]; if (!s || s.hp <= 0) return true; s.hp -= dmg; if (s.hp > 0) return false;
  s.hp = 0; for (const i of s.cells) w.map.grid[i] = FREE; w.nav.refresh(s.x, s.y, 4); w.rebuilt++; w.fx.push(s.kind === 'pine' || s.kind === 'bare' ? { type: 'fell', solid: id } : { type: 'debris', x: s.x, y: s.y, wood: s.mat === 'wood' });
  if (by && s.value) by.bag[s.mat === 'metal' ? 'scrap' : 'plank'] += s.value; return true;
}
export function damageDoor(w: World, id: number, dmg: number): boolean {
  const d = w.map.doors[id]; if (d.hp <= 0) return true; if (d.boards > 0) { const soak = Math.min(dmg, d.boards * 90); d.boards = Math.max(0, d.boards - soak / 90); dmg -= soak; } d.hp -= dmg; w.rebuilt++; if (d.hp > 0) return false; w.fx.push({ type: 'debris', x: d.x, y: d.y, wood: true }); if (d.building < 0) w.breakWall(id); return true;
}
export const doorMax = (d: { kind: string }) => ({ door: 100, window: 45, wall: 190, gate: 170 })[d.kind] ?? 100;

/** Something worth mending near a place: broken walls first, then doors, then your own structures. */
export type Job = { kind: 'solid' | 'door'; id: number; x: number; y: number };
export function damaged(w: World, building: number | null, at?: Pt, r = 18): Job[] {
  const out: Job[] = []; for (const s of w.map.solids) if (s.kind === 'wall' && s.hp < s.max * 0.95 && (building !== null ? s.building === building : at && dist(s, at) < r)) out.push({ kind: 'solid', id: s.id, x: s.x, y: s.y });
  for (const d of w.map.doors) if (d.hp < doorMax(d) * 0.95 && (d.hp > 0 || d.building >= 0) && ((building !== null && d.building === building) || (d.building < 0 && at && dist(d, at) < r))) out.push({ kind: 'door', id: d.id, x: d.x, y: d.y }); return out.filter((j) => !w.unreachable.has(`${j.kind}${j.id}`));
}
export function mend(w: World, j: Job, by: Survivor) {
  const k = 0.35 + w.level(by, 'build') * 0.1; w.train(by, 'build', 1.5); w.rebuilt++;
  if (j.kind === 'door') { const d = w.map.doors[j.id], m = doorMax(d); d.hp = Math.min(m, Math.max(0, d.hp) + m * (k + 0.3)); return; }
  const s = w.map.solids[j.id], was = s.hp <= 0; s.hp = Math.min(s.max, s.hp + Math.max(80, s.max * k)); if (was) { for (const i of s.cells) w.map.grid[i] = s.kind === 'wall' ? WALL : LOW; w.nav.refresh(s.x, s.y, 4); for (const u of [...w.survivors, ...w.zombies]) if (!w.passable(idx(u.x, u.y), false)) { const p = w.path.nearestFree(u.x, u.y); if (p) { u.x = p.x; u.y = p.y; } } }
}
/** What it takes to cut or strip something, or null when it can't be done by hand. */
export function toolFor(s: Solid): 'axe' | 'hands' | null { return s.mat === 'wood' ? 'axe' : s.kind === 'wreck' || s.kind === 'barrel' || s.kind === 'hedgehog' ? 'hands' : s.mat === 'plant' ? 'hands' : null; }
export const isTree = (s: Solid) => s.kind === 'pine' || s.kind === 'bare';
export const standBy = (w: World, s: Pt, from: Pt): Pt => { let best: Pt | null = null, bd = 99; const cx = Math.floor(s.x / CELL), cy = Math.floor(s.y / CELL); for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const i = (cy + y) * GW + cx + x; if (w.map.grid[i] !== FREE) continue; const p = { x: (cx + x + 0.5) * CELL, y: (cy + y + 0.5) * CELL }, d = dist(p, s) * 2 + dist(p, from) * 0.15; if (dist(p, s) > 0.6 && d < bd) { bd = d; best = p; } } return best ?? { x: s.x, y: s.y }; };
