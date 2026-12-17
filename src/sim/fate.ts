import { FREE, LOW } from './map';
import { rollLoot } from './items';
import { isTree } from './solid';
import { addAnimal } from './wild';
import { makeHome } from './camp';
import { dist, type Choice, type World } from './world';
import type { Survivor } from './types';

/** What keeps the village going when nobody is at the controls: decisions people make for themselves, newcomers, and a valley that slowly recovers. */
const mean = (ss: Survivor[], k: 'kind' | 'greed' | 'brave') => ss.length ? ss.reduce((n, s) => n + s.traits[k], 0) / ss.length : 0.5;

/** Decisions wait a little for the player. Then the group settles them by temperament. */
export function fateTick(w: World, dt: number) {
  for (const p of [...w.prompts]) if ((p.t! -= dt) <= 0) { const i = w.prompts.indexOf(p); if (i < 0) continue; w.prompts.splice(i, 1); const said = p.choices[p.auto?.() ?? 0]?.run(); if (said && !p.own) w.note(said, 'info', w.survivor(p.unit)); }
  for (const e of [...w.encounters]) { e.t = (e.t ?? 14) - dt; if (!w.survivor(e.unit)) w.encounters = w.encounters.filter((q) => q !== e); else if (e.t <= 0) w.note(w.respond(e.unit, temper(w, e.unit)), 'info', w.survivor(e.unit)); }
  if (w.over && (w.emptyT -= dt) <= 0) newcomers(w);
}
function temper(w: World, id: number): Choice {
  const s = w.survivor(id)!, crew = w.adults.filter((q) => dist(q, s) < 25), all = crew.length ? crew : w.adults;
  if (s.mood === 'hostile') return 'ignore'; if (w.squad.length >= 8) return 'ignore'; if (mean(all, 'kind') < 0.3 && mean(all, 'greed') > 0.55) return 'rob';
  return s.mood === 'wary' && all.some((q) => q.bag.can + q.bag.snack + q.bag.water > 1) ? 'gift' : 'recruit';
}
export const kindly = (w: World, at: number) => mean(w.adults, 'kind') > at;

/** The village outlives its people. Some time after the last one is gone, somebody else finds it. */
function newcomers(w: World) {
  const at = w.map.spawn, p = [at, ...w.map.roads.filter((r) => r.kind === 'road').flatMap((r) => [r.pts[0], r.pts[r.pts.length - 1]])].map((q) => w.path.nearestFree(Math.max(3, Math.min(187, q.x)), Math.max(3, Math.min(137, q.y)), 8)).filter((q) => !!q).sort((a, b) => threat(w, a) - threat(w, b))[0]; if (!p) return;
  w.over = false; w.generation++; w.leader = null; const crew: Survivor[] = [];
  for (let i = 0; i < 3; i++) { const s = w.addSurvivor(p.x + i * 0.6, p.y, 'squad'); outfit(w, s, i); crew.push(s); } if (w.rng.chance(0.25)) crew.push(w.addSurvivor(p.x, p.y + 0.6, 'squad', { brave: 0.15 }, 'kid'));
  for (const a of crew) for (const b of crew) if (a !== b) a.bonds[b.id] = w.rng.range(10, 50);
  const names = crew.map((s) => s.name); w.note(`${names.slice(0, -1).join(', ')} and ${names.at(-1)} walk into the valley. Somebody lived here before them.`, 'good', p);
  for (const s of crew) w.tell(s, 'came to the valley');
}
const threat = (w: World, p: { x: number; y: number }) => w.zombies.filter((z) => !z.dead && dist(z, p) < 25).length;
export function outfit(w: World, s: Survivor, i: number) {
  s.trust = w.rng.range(50, 70); s.knowsBites = i !== 2; s.bag.can = 1; s.bag.water = 1; s.bag.bandage = i === 1 ? 2 : 0;
  if (i === 0) { s.melee = 'knife'; s.gun = 'pistol'; s.bag.ammo = 10; } if (i === 1) s.melee = 'bat'; if (i === 2) s.melee = 'axe';
}

/** Before dark, a group with nowhere to go picks the most homely place close by. */
export function settle(w: World) {
  const at = w.adults[0]; if (!at) return; const near = w.map.buildings.filter((b) => !w.burnt.has(b.id) && !['gas', 'church', 'barn', 'warehouse'].includes(b.kind) && dist(b, at) < 75), score = (b: (typeof near)[0]) => dist(b, at) - b.beds.length * 8 + threat(w, b) * 5; const b = near.sort((p, q) => score(p) - score(q))[0]; if (b) makeHome(w, b.id);
}

/** Each dawn the valley recovers a little: travellers leave things behind, animals wander in, trees grow back. */
export function renew(w: World) {
  // The dead drift on: whatever gathered overnight, far from anyone, thins out again.
  let many = w.zombies.filter((z) => !z.dead).length - 56; for (const z of w.zombies) if (many > 0 && !z.dead && z.state !== 'chase' && !w.visible.has(z.id) && w.squad.every((s) => dist(s, z) > 30)) { z.dead = true; z.deadT = 200; many--; }
  const empty = w.map.containers.filter((c) => c.searched && !c.corpse && !c.stash && !c.lock && !c.camp && c.building !== w.home && c.building >= 0 && !w.burnt.has(c.building) && w.squad.every((s) => dist(s, c) > 15));
  for (let i = 0; i < 5 && empty.length; i++) { const c = empty.splice(w.rng.int(0, empty.length - 1), 1)[0]; c.items = rollLoot(w.rng, w.map.buildings[c.building].kind === 'clinic' ? 'medical' : 'home'); if (w.rng.chance(0.5)) c.items.push({ id: 'can', n: 1 }); c.searched = false; }
  for (const [kind, most] of [['deer', 5], ['hare', 9]] as const) if (w.animals.filter((a) => a.species === kind).length < most) { const p = w.randomSpot(30); if (p) addAnimal(w, kind, p.x, p.y); }
  if (!w.dog && w.rng.chance(0.06)) { const p = w.randomSpot(25); if (p) addAnimal(w, 'dog', p.x, p.y); }
  const stumps = w.map.solids.filter((s) => isTree(s) && s.hp <= 0 && [...w.survivors, ...w.zombies, ...w.structs, ...w.vehicles].every((u) => dist(u, s) > 3)); for (let i = 0; i < 2 && stumps.length; i++) { const s = stumps.splice(w.rng.int(0, stumps.length - 1), 1)[0]; if (!s.cells.every((c) => w.map.grid[c] === FREE)) continue; s.hp = s.max; for (const c of s.cells) w.map.grid[c] = LOW; w.nav.refresh(s.x, s.y, 4); w.rebuilt++; }
  for (const p of w.pumps) if (p.litres < 10 && w.rng.chance(0.15)) p.litres += 10;
}
