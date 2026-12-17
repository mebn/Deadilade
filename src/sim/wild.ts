import { FREE, H, W, idx, type Pt } from './map';
import { dist, type World } from './world';
import type { Animal } from './types';

export function addAnimal(w: World, species: Animal['species'], x: number, y: number): Animal {
  const a: Animal = { id: w.nextId++, species, x, y, px: x, py: y, dir: w.rng.range(-3, 3), hp: species === 'deer' ? 60 : species === 'dog' ? 70 : 15, moving: 0, stride: 0, goal: null, path: null, t: w.rng.range(0, 4), dead: false, tame: false, downed: 0, barkT: 0, name: species === 'dog' ? w.rng.pick(['Sigge', 'Doris', 'Ludde', 'Bella', 'Pontus', 'Knut']) : species === 'deer' ? 'Deer' : 'Hare' };
  w.animals.push(a); return a;
}
function go(w: World, a: Animal, p: Pt, v: number, dt: number) {
  const d = dist(a, p); if (d < 0.2) return true; let q = p;
  if (!w.path.walkLine(a.x, a.y, p.x, p.y)) { if (!a.path || !a.goal || dist(a.goal, p) > 2) { a.path = w.path.find(a.x, a.y, p.x, p.y, 1, 9000); a.goal = { ...p }; } if (!a.path?.length) return true; q = a.path[0]; if (dist(a, q) < 0.25) { a.path.shift(); return false; } } else a.path = null;
  const k = Math.max(0.01, dist(a, q)), s = Math.min(k, v * dt), nx = a.x + ((q.x - a.x) / k) * s, ny = a.y + ((q.y - a.y) / k) * s; if (!w.passable(idx(nx, ny), false)) { a.path = null; a.goal = null; return true; } a.x = nx; a.y = ny; a.dir = Math.atan2(q.y - a.y, q.x - a.x); a.moving = v; a.stride += s; return false;
}
export function animalTick(w: World, dt: number) {
  for (const a of w.animals) {
    a.px = a.x; a.py = a.y; a.moving = 0; if (a.dead) { a.t += dt; continue; } a.t -= dt;
    if (a.species === 'dog') { dog(w, a, dt); continue; }
    // Wild animals bolt from anything on two legs, and from gunshots.
    const near = [...w.survivors, ...w.zombies].filter((u) => !u.dead && dist(u, a) < (u.moving > 3.2 ? 13 : u.moving > 0 ? 8.5 : 5)).sort((p, q) => dist(p, a) - dist(q, a))[0];
    if (near && a.t < 100) { const ang = Math.atan2(a.y - near.y, a.x - near.x) + w.rng.range(-0.5, 0.5), p = w.path.nearestFree(Math.max(2, Math.min(W - 2, a.x + Math.cos(ang) * 16)), Math.max(2, Math.min(H - 2, a.y + Math.sin(ang) * 16))); a.goal = null; a.path = null; if (p) { a.goal = p; a.t = 102.5; } }
    if (a.t > 100 && a.goal) { if (go(w, a, a.goal, 7, dt)) a.t = 3; continue; } if (a.t > 100) a.t = 1;
    if (a.t <= 0) { a.t = w.rng.range(4, 11); const p = { x: a.x + w.rng.range(-6, 6), y: a.y + w.rng.range(-6, 6) }, i = idx(p.x, p.y); a.goal = i >= 0 && w.map.grid[i] === FREE && w.map.inside[i] < 0 && w.path.walkLine(a.x, a.y, p.x, p.y) ? p : null; }
    if (a.goal && go(w, a, a.goal, 1.3, dt)) a.goal = null;
  }
  w.animals = w.animals.filter((a) => !a.dead || a.t < 90);
}
function dog(w: World, a: Animal, dt: number) {
  if (a.downed > 0) { a.downed -= dt; if (a.downed <= 0) { a.dead = true; a.t = 0; w.note(`${a.name} the dog died.`, 'grim', a); for (const s of w.squad) { s.morale = Math.max(0, s.morale - 25); s.grief = Math.min(100, s.grief + 25); w.tell(s, `lost ${a.name} the dog`); } } return; }
  a.hp = Math.min(70, a.hp + dt * 0.2); const foe = w.zombies.filter((z) => !z.dead).reduce<{ z: (typeof w.zombies)[0]; d: number } | null>((b, z) => { const d = dist(z, a); return d < (b?.d ?? 20) ? { z, d } : b; }, null);
  if (!a.tame) { if (a.t <= 0) { a.t = w.rng.range(3, 8); a.goal = { x: a.x + w.rng.range(-5, 5), y: a.y + w.rng.range(-5, 5) }; } if (foe && foe.d < 8) { go(w, a, { x: a.x + (a.x - foe.z.x), y: a.y + (a.y - foe.z.y) }, 5, dt); return; } if (a.goal && w.map.grid[idx(a.goal.x, a.goal.y)] === FREE) go(w, a, a.goal, 1.2, dt); return; }
  const pack = w.squad, lead = [...pack].sort((p, q) => dist(p, a) - dist(q, a))[0]; if (!lead) return;
  // Hears and smells the dead through walls and in the dark, long before people do.
  if (foe && (a.barkT -= dt) <= 0 && foe.d < 18 && !pack.some((s) => w.visible.has(foe.z.id) && !s.asleep)) { a.barkT = 12; w.note(`${a.name} is barking at something.`, 'bad', foe.z); w.mark(foe.z.x, foe.z.y, 'Bark!', 6); w.fx.push({ type: 'noise', x: a.x, y: a.y, r: 9 }); for (const s of pack) if (s.asleep && dist(s, a) < 14) { s.asleep = false; s.action = null; w.say(s, `What is it, ${a.name}?`); } }
  if (foe && foe.d < 5 && a.hp > 25 && lead && dist(lead, a) < 10) { if (foe.d > 0.9) go(w, a, foe.z, 5.5, dt); else if (a.t <= 0) { a.t = 0.9; w.hurt(foe.z, 13, null); foe.z.stagger = 0.5; if (w.rng.chance(0.25)) { a.hp -= w.rng.range(8, 16); if (a.hp <= 0) { a.downed = 45; a.hp = 0; w.note(`${a.name} is hurt!`, 'bad', a); } } } return; }
  const inCar = lead.vehicle !== null; if (inCar) { const v = w.vehicles.find((q) => q.id === lead.vehicle)!; if (v.seats > 1 || dist(v, a) < 12) { if (v.seats > 2) { a.x = v.x; a.y = v.y; } else go(w, a, v, 7, dt); } return; }
  if (dist(lead, a) > 3.2) go(w, a, lead, dist(lead, a) > 8 ? 6 : 3.4, dt); else if (a.t <= 0) { a.t = w.rng.range(2, 6); a.dir += w.rng.range(-1, 1); }
}
