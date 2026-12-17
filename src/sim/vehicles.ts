import { CELL, FREE, GH, GW, W, H, idx, lineDist, type GameMap, type Pt } from './map';
import { Pathfinder } from './path';
import { damageDoor, damageSolid } from './solid';
import { dist, type World } from './world';
import type { Survivor, Vehicle } from './types';

/** Wider vehicles need wider gaps, so each size gets its own copy of the nav grid with obstacles grown. */
export class Nav {
  car: Pathfinder; bike: Pathfinder; road = new Uint8Array(GW * GH); private wide: Uint8Array; private slim: Uint8Array;
  constructor(private m: GameMap) {
    this.wide = new Uint8Array(GW * GH); this.slim = new Uint8Array(GW * GH);
    for (let i = 0; i < this.road.length; i++) { const p = { x: (i % GW + 0.5) * CELL, y: (Math.floor(i / GW) + 0.5) * CELL }; if (m.roads.some((r) => r.kind !== 'path' && lineDist(p, r.pts) < r.w / 2 + 0.3) || m.bridges.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < 3)) this.road[i] = 1; }
    this.grow(0, 0, GW - 1, GH - 1);
    this.car = new Pathfinder({ ...m, grid: this.wide }, this.road); this.bike = new Pathfinder({ ...m, grid: this.slim }, this.road);
  }
  private grow(x0: number, y0: number, x1: number, y1: number) {
    for (let y = Math.max(0, y0); y <= Math.min(GH - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(GW - 1, x1); x++) {
      let car = FREE, bike = FREE;
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const X = x + a, Y = y + b, d = a * a + b * b; if (d > 4) continue; if (X < 0 || Y < 0 || X >= GW || Y >= GH || this.m.grid[Y * GW + X] !== FREE || this.m.inside[Y * GW + X] >= 0) { car = 2; if (d <= 1) bike = 2; } }
      this.wide[y * GW + x] = car; this.slim[y * GW + x] = bike;
    }
  }
  refresh(x: number, y: number, r: number) { this.grow(Math.floor((x - r) / CELL), Math.floor((y - r) / CELL), Math.ceil((x + r) / CELL), Math.ceil((y + r) / CELL)); }
  of(v: Vehicle) { return isCar(v) ? this.car : this.bike; }
}

export const VEHICLES = {
  hatchback: { car: true, road: 12, grass: 5, use: 0.022, noise: 22, seats: 4, tank: 18, tough: 0.8, about: 'Small, thrifty and fairly quiet, but fragile' },
  estate: { car: true, road: 11, grass: 5.5, use: 0.03, noise: 26, seats: 5, tank: 25, tough: 1, about: 'A bit of everything' },
  pickup: { car: true, road: 10.5, grass: 8, use: 0.042, noise: 32, seats: 5, tank: 35, tough: 1.8, about: 'Tough and good off-road, but loud and thirsty' },
  van: { car: true, road: 9, grass: 4.5, use: 0.036, noise: 28, seats: 8, tank: 30, tough: 1.4, about: 'Slow, but the whole group fits' },
  motorbike: { car: false, road: 14, grass: 7.5, use: 0.012, noise: 25, seats: 2, tank: 10, tough: 0.7, about: 'Very fast. No protection at all' },
  bicycle: { car: false, road: 6.2, grass: 4.2, use: 0, noise: 0, seats: 1, tank: 0, tough: 0.6, about: 'Silent and needs no fuel, but tiring' },
} as const;
export const isCar = (v: Vehicle) => VEHICLES[v.kind].car;
/** The only three states a vehicle can be in. */
export const status = (v: Vehicle): 'working' | 'broken' | 'out of fuel' => v.broken ? 'broken' : v.tank && v.fuel <= 0 ? 'out of fuel' : 'working';

export function addVehicle(w: World, kind: Vehicle['kind'], name: string, x: number, y: number, dir: number, fuel: number, camp = false) {
  const d = VEHICLES[kind], nav = d.car ? w.nav.car : w.nav.bike, p = nav.nearestFree(x, y, 14) ?? { x, y };
  const v: Vehicle = { id: w.nextId++, kind, broken: false, name, look: w.rng.int(0, 99), x: p.x, y: p.y, px: p.x, py: p.y, dir, speed: 0, fuel, tank: d.tank, hp: 100, seats: d.seats, riders: [], goal: null, path: null, leave: false, pump: null, ram: null, noiseT: 0, camp };
  w.vehicles.push(v); return v;
}
export function enter(w: World, s: Survivor, v: Vehicle): string {
  if (v.broken) return 'It\'s broken. It needs two pieces of scrap.'; if (v.riders.length >= v.seats) return 'No room.'; if (v.riders.length === 0 && s.child) return 'I can\'t reach the pedals.';
  if (!isCar(v) && s.leg) return 'Not with this leg.';
  v.riders.push(s.id); s.vehicle = v.id; s.path = null; s.action = null; if (v.camp && w.camp && s.faction === 'squad') { v.camp = false; w.camp.relation -= 45; w.note(`You took ${w.camp.name}'s truck. They won't forget it.`, 'bad', v); if (w.camp.relation < -50) w.declareWar(); }
  v.ram = null; return v.tank && v.fuel <= 0 ? 'The tank is empty.' : '';
}
export function leave(w: World, s: Survivor) {
  const v = w.vehicles.find((q) => q.id === s.vehicle); s.vehicle = null; if (!v) return; const i = v.riders.indexOf(s.id); v.riders = v.riders.filter((q) => q !== s.id);
  const a = v.dir + Math.PI / 2 + (i % 2) * Math.PI, p = w.path.nearestFree(v.x + Math.cos(a) * 1.7, v.y + Math.sin(a) * 1.7) ?? v; s.x = s.px = p.x; s.y = s.py = p.y; s.thinkT = 0;
}

export function vehicleTick(w: World, dt: number) {
  for (const v of w.vehicles) {
    v.px = v.x; v.py = v.y; const d = VEHICLES[v.kind], riders = v.riders.map((i) => w.survivor(i)).filter((s): s is Survivor => !!s);
    if (v.hp <= 0) v.broken = true;
    if (v.broken && riders.length) { w.note(`The ${v.name.toLowerCase()} broke down!`, 'bad', v); w.fx.push({ type: 'boom', x: v.x, y: v.y }); for (const s of riders) { leave(w, s); if (!isCar(v)) w.hurt(s, 6, null); } v.speed = 0; continue; }
    if (!riders.length) { v.speed = 0; v.goal = null; v.path = null; continue; }
    const pump = v.pump === null ? undefined : w.pumps[v.pump];
    if (pump && dist(pump, v) < 4.5 && v.tank) { v.goal = null; const n = Math.min(4 * dt, pump.litres, v.tank - v.fuel); v.fuel += n; pump.litres -= n; if (v.fuel >= v.tank - 0.05 || pump.litres <= 0.01) { w.note(pump.litres <= 0.01 ? 'That pump is dry now.' : `The ${v.name.toLowerCase()} is full.`, 'good', v); v.pump = null; } }
    if (v.ram) ram(w, v, riders, dt);
    else if (!v.goal) v.speed = Math.max(0, v.speed - 14 * dt);
    else if (v.tank && v.fuel <= 0) { if (v.speed > 0.5 || v.path === null) w.note(`The ${v.name.toLowerCase()} is out of fuel.`, 'bad', v); v.goal = null; v.speed = 0; v.path = []; }
    else {
      if (!v.path) { v.path = w.nav.of(v).find(v.x, v.y, v.goal.x, v.goal.y, 1, 90000); if (!v.path) { w.say(riders[0], 'We can\'t drive there.'); v.goal = null; if (v.leave) for (const s of riders) leave(w, s); v.leave = false; continue; } }
      const onRoad = w.nav.road[idx(v.x, v.y)] === 1, rest = v.path.reduce((n, p, i) => n + dist(p, i ? v.path![i - 1] : v), 0), want = Math.min(onRoad ? d.road : d.grass, 2 + rest * 1.6), next = v.path[0];
      let turn = next ? Math.atan2(next.y - v.y, next.x - v.x) - v.dir : 0; turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      const top = want * (1 - Math.min(0.7, Math.abs(turn) * 0.45)) * (w.weather.kind === 'rain' ? 0.85 : 1); v.speed += Math.max(-16 * dt, Math.min(7 * dt, top - v.speed));
      let step = v.speed * dt; v.hp -= step * (onRoad ? 0.006 : 0.025) / d.tough; v.fuel = Math.max(0, v.fuel - step * d.use);
      while (step > 0 && v.path.length) { const p = v.path[0], q = dist(v, p), s = Math.min(step, q); if (q > 0.001) { v.x += ((p.x - v.x) / q) * s; v.y += ((p.y - v.y) / q) * s; } step -= s; if (q - s < 0.02) v.path.shift(); else break; }
      v.dir += turn * Math.min(1, dt * 9);
      if (!v.path.length) { v.path = null; v.goal = null; if (v.leave) { for (const s of riders) leave(w, s); v.leave = false; } }
    }
    if (v.tank && (v.noiseT -= dt) <= 0 && (v.speed > 0.5 || v.goal)) { v.noiseT = 1; w.noise(v.x, v.y, d.noise, true); } else if (!v.tank) for (const s of riders) s.rest = Math.max(0, s.rest - dt * 0.12);
    if (v.speed > 3.5) for (const z of w.zombies) if (!z.dead && dist(z, v) < (d.car ? 1.5 : 0.8)) {
      if (z.stagger > 0.5) continue;
      if (d.car) { w.hurt(z, 40 + v.speed * 8, riders[0]); v.hp -= (z.type === 'brute' ? 22 : 4) / d.tough; v.speed *= 0.8; z.stagger = 1; }
      else { v.hp -= 8; v.speed *= 0.35; z.stagger = 1; if (w.rng.chance(v.kind === 'motorbike' ? 0.4 : 0.25)) { w.note(`${riders[0].name} crashed the ${v.name.toLowerCase()}!`, 'bad', v); for (const s of riders) { leave(w, s); w.hurt(s, 12, null); if (w.rng.chance(0.2) && !s.leg) w.breakLeg(s); } v.goal = null; v.path = null; v.speed = 0; break; } }
      const a = Math.atan2(z.y - v.y, z.x - v.x), q = w.path.nearestFree(z.x + Math.cos(a) * 0.9, z.y + Math.sin(a) * 0.9, 2); if (q) { z.x = q.x; z.y = q.y; }
    }
    // Deer and people in the road are left alone: drivers brake for the living.
    v.x = Math.max(1, Math.min(W - 1, v.x)); v.y = Math.max(1, Math.min(H - 1, v.y)); for (const s of riders) { s.x = v.x; s.y = v.y; }
  }
}
/** Straight at it, foot down. What gives first depends on speed, weight and what the wall is made of. */
function ram(w: World, v: Vehicle, riders: Survivor[], dt: number) {
  const d = VEHICLES[v.kind], t = v.ram!, q = dist(v, t); v.path = null; v.goal = null; if (q < 0.6 || (v.tank && v.fuel <= 0)) { v.ram = null; return; }
  const a = Math.atan2(t.y - v.y, t.x - v.x); v.dir = a; v.speed = Math.min(d.road, v.speed + 9 * dt); const s = v.speed * dt, nx = v.x + Math.cos(a) * s, ny = v.y + Math.sin(a) * s; v.fuel = Math.max(0, v.fuel - s * d.use);
  const nose = [-0.6, 0, 0.6].map((o) => idx(nx + Math.cos(a) * (d.car ? 1.3 : 0.5) - Math.sin(a) * o, ny + Math.sin(a) * (d.car ? 1.3 : 0.5) + Math.cos(a) * o)), hit = nose.find((i) => i < 0 || w.map.grid[i] !== FREE);
  if (hit !== undefined) {
    const force = v.speed * v.speed * (d.car ? 2.4 * d.tough : 0.35), solid = hit >= 0 ? w.map.solidAt[hit] : -1, door = hit >= 0 ? w.map.doorAt[hit] : -1; let through = false;
    if (hit >= 0 && w.map.grid[hit] > 2 && door >= 0) through = damageDoor(w, door, force * 1.5); else if (solid >= 0) through = damageSolid(w, solid, force, null);
    w.fx.push({ type: 'debris', x: v.x + Math.cos(a) * 1.6, y: v.y + Math.sin(a) * 1.6, wood: solid >= 0 && w.map.solids[solid].mat === 'wood' }); w.noise(v.x, v.y, 30);
    v.hp -= (force / (through ? 11 : 6)) / d.tough; for (const r of riders) { if (!d.car || v.speed > 9) w.hurt(r, d.car ? 3 : 14, null); r.fear = Math.min(100, r.fear + 5); }
    if (through) v.speed *= 0.55; else { v.speed = 0; v.ram = null; const b = w.nav.of(v).nearestFree(v.x - Math.cos(a) * 1.2, v.y - Math.sin(a) * 1.2, 6); if (b) { v.x = b.x; v.y = b.y; } }
    return;
  }
  v.x = nx; v.y = ny;
}
export const nearestPump = (w: World, p: Pt) => w.pumps.reduce((b, q, i) => dist(q, p) < dist(w.pumps[b], p) ? i : b, 0);
