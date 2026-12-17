import { CELL, DOOR, FREE, WINDOW, idx, type Container, type Pt } from './map';
import { FOODS, ITEMS, ITEM_IDS, RECIPES, emptyBag, type Bag, type ItemId, type RecipeId } from './items';
import { DAY, dist, type World } from './world';
import type { BuildId, Role, Struct, Survivor } from './types';

/** Things you can build outdoors (or in), what they cost, and how long they take. */
export const BUILDS: Record<BuildId, { name: string; need: Partial<Record<ItemId, number>>; secs: number; w: number; h: number; hp?: number; hint: string }> = {
  wall: { name: 'Wall', need: { plank: 2 }, secs: 6, w: 2, h: 0.5, hp: 190, hint: 'Stops the dead until they smash it. You can shoot over it' },
  gate: { name: 'Gate', need: { plank: 2, scrap: 1 }, secs: 8, w: 2, h: 0.5, hp: 170, hint: 'Your people walk through, the dead do not' },
  spikes: { name: 'Spikes', need: { plank: 2 }, secs: 6, w: 2, h: 1, hint: 'Hurts and slows the dead. Wears out' },
  tower: { name: 'Watchtower', need: { plank: 6, scrap: 2 }, secs: 20, w: 1.8, h: 1.8, hint: 'Whoever keeps watch here sees much further' },
  campfire: { name: 'Campfire', need: { plank: 1 }, secs: 3, w: 1, h: 1, hint: 'Warmth, cooking and talk. Its light attracts the dead' },
  workbench: { name: 'Workbench', need: { plank: 3, scrap: 2 }, secs: 12, w: 1.8, h: 0.9, hint: 'Crafting nearby goes twice as fast' },
  collector: { name: 'Rain barrel', need: { plank: 2, cloth: 1 }, secs: 8, w: 1, h: 1, hint: 'Fills with clean water, quickly when it rains' },
  garden: { name: 'Garden bed', need: { plank: 1, seeds: 1 }, secs: 8, w: 2, h: 1.4, hint: 'Vegetables in about two days' },
  bed: { name: 'Bed', need: { plank: 2, cloth: 2 }, secs: 8, w: 1.9, h: 1, hint: 'Better sleep than the floor' },
  crate: { name: 'Supply crate', need: { plank: 3 }, secs: 8, w: 1, h: 1, hint: 'Shared storage. Makes this spot your camp if you have no home' },
};
export const BUILD_IDS = Object.keys(BUILDS) as BuildId[];
export const ROLES: Record<Role, string> = { free: 'Decide for themselves', watch: 'Keep watch', cook: 'Cook', build: 'Build and repair', rest: 'Rest' };

// ---------- shared supplies ----------
export const atCamp = (w: World, p: Pt) => !!w.stash && (dist(w.stash, p) < 14 || (w.home !== null && w.map.inside[idx(p.x, p.y)] === w.home));
export function count(w: World, s: Survivor, i: ItemId) { return s.bag[i] + (atCamp(w, s) ? stashed(w, i) : 0); }
export const stashed = (w: World, i: ItemId) => w.stash?.items.reduce((n, k) => n + (k.id === i ? k.n : 0), 0) ?? 0;
export const has = (w: World, s: Survivor, need: Partial<Record<ItemId, number>>) => (Object.entries(need) as [ItemId, number][]).every(([i, n]) => count(w, s, i) >= n);
export function unstash(w: World, i: ItemId, n: number) { let got = 0; for (const k of w.stash?.items ?? []) if (k.id === i) { const t = Math.min(k.n, n - got); k.n -= t; got += t; } if (w.stash) w.stash.items = w.stash.items.filter((k) => k.n > 0); return got; }
export function store(w: World, i: ItemId, n: number) { if (!w.stash || n <= 0) return; const k = w.stash.items.find((q) => q.id === i); if (k) k.n += n; else w.stash.items.push({ id: i, n }); }
export function spend(w: World, s: Survivor, need: Partial<Record<ItemId, number>>) { for (const [i, n] of Object.entries(need) as [ItemId, number][]) { const own = Math.min(n, s.bag[i]); s.bag[i] -= own; if (n > own) unstash(w, i, n - own); } }
export const priceOf = (need: Partial<Record<ItemId, number>>) => (Object.entries(need) as [ItemId, number][]).map(([i, n]) => `${n} ${ITEMS[i].name.toLowerCase()}`).join(', ');
export const foodInStash = (w: World) => FOODS.reduce((n, i) => n + stashed(w, i), 0);

function newStash(w: World, at: Pt, label: string, building: number): Container {
  const p = w.path.nearestFree(at.x, at.y) ?? at, c: Container = { id: w.map.containers.length, label, x: at.x, y: at.y, ax: p.x, ay: p.y, items: w.stash?.items ?? [], searched: true, building, corpse: false, stash: true };
  if (w.stash) { w.stash.items = []; w.stash.stash = false; } w.map.containers.push(c); w.stash = c; return c;
}
export function makeHome(w: World, id: number) {
  if (w.home === id || w.burnt.has(id)) return; const b = w.map.buildings[id], spot = b.containers.map((i) => w.map.containers[i]).find((c) => !c.lock), p = spot ? { x: spot.ax, y: spot.ay } : { x: b.x, y: b.y };
  w.home = id; w.homeLit = false; newStash(w, p, 'Shared supplies', id); w.note(`${b.name} is home now.`, 'good', b);
  for (const s of w.squad) w.tell(s, `made a home in ${b.name}`);
}

// ---------- barricades ----------
export const openings = (w: World, b: number) => [...w.map.buildings[b].doors, ...w.map.buildings[b].windows].map((i) => w.map.doors[i]);
export const weakest = (w: World, b: number) => openings(w, b).filter((d) => d.boards <= 2).sort((a, c) => (a.hp > 0 ? 1 : 0) - (c.hp > 0 ? 1 : 0) || a.boards - c.boards)[0];
/** Nail planks over a door or window. Your own people still get through a boarded door. */
export function boardUp(w: World, id: number, by: Survivor) { const d = w.map.doors[id]; d.boards = Math.min(3, Math.ceil(d.boards) + 1); if (d.hp <= 0) d.hp = d.kind === 'door' ? 60 : 30; w.rebuilt++; w.train(by, 'build', 1); }

// ---------- building ----------
export function canPlace(w: World, kind: BuildId, x: number, y: number, rot: number) {
  const b = BUILDS[kind], c = Math.cos(rot), s = Math.sin(rot); if (x < 2 || y < 2 || x > 188 || y > 138) return false;
  for (let u = -b.w / 2 + 0.1; u <= b.w / 2; u += 0.3) for (let v = -b.h / 2 + 0.1; v <= b.h / 2; v += 0.3) { const i = idx(x + u * c - v * s, y + u * s + v * c); if (i < 0 || w.map.grid[i] !== FREE || (w.map.inside[i] >= 0 && !['workbench', 'bed', 'crate'].includes(kind))) return false; }
  return !w.structs.some((t) => dist(t, { x, y }) < (kind === 'wall' || kind === 'gate' ? 0.9 : 1));
}
export function plan(w: World, kind: BuildId, x: number, y: number, rot: number): Struct | null {
  if (!canPlace(w, kind, x, y, rot)) return null; const t: Struct = { id: w.nextId++, kind, x, y, rot, built: false, progress: 0, door: -1, container: -1, t: 0, amount: 0, gone: false }; w.structs.push(t); for (const s of w.squad) s.thinkT = 0; return t;
}
export function finish(w: World, t: Struct, by: Survivor) {
  t.built = true; w.rebuilt++; w.train(by, 'build', 2); const b = BUILDS[t.kind as BuildId], c = Math.cos(t.rot), s = Math.sin(t.rot);
  if (t.kind === 'wall' || t.kind === 'gate') {
    const d = { id: w.map.doors.length, x: t.x, y: t.y, building: -1, kind: t.kind, cells: [] as number[], hp: (b.hp ?? 100) + w.level(by, 'build') * 20, boards: 0, openT: 0, ax: t.x, ay: t.y, dx: c, dy: s, len: 2 } as const, door = { ...d, cells: [] as number[] };
    for (let u = -1.05; u <= 1.05; u += 0.08) { const i = idx(t.x + u * c, t.y + u * s); if (i >= 0 && w.map.grid[i] === FREE) { w.map.grid[i] = t.kind === 'gate' ? DOOR : WINDOW; w.map.doorAt[i] = door.id; door.cells.push(i); } }
    w.map.doors.push(door); t.door = door.id; w.nav.refresh(t.x, t.y, 3);
    for (const u of [...w.survivors, ...w.zombies]) if (!w.passable(idx(u.x, u.y), false)) { const p = w.path.nearestFree(u.x, u.y); if (p) { u.x = p.x; u.y = p.y; } }
  }
  if (t.kind === 'campfire') t.t = DAY * 0.45; if (t.kind === 'garden') t.t = DAY * 2; if (t.kind === 'spikes') t.amount = 12; if (t.kind === 'crate') t.container = newStash(w, t, 'Shared supplies', -1).id;
}
export function scrapStruct(w: World, id: number) {
  const t = w.structs.find((q) => q.id === id); if (!t || t.kind === 'crate' && t.built) return; if (t.door >= 0) w.breakWall(t.door); else { t.gone = true; w.structs = w.structs.filter((q) => q !== t); }
  if (t.built && t.kind !== 'trap') { const p = BUILDS[t.kind].need.plank ?? 0; if (w.stash) store(w, 'plank', Math.floor(p / 2)); else if (w.squad[0]) w.squad[0].bag.plank += Math.floor(p / 2); }
}

// ---------- crafting and cooking ----------
export const canCraft = (w: World, s: Survivor, r: RecipeId) => has(w, s, RECIPES[r].need) && w.arms(s) > 0 && !s.child && (r !== 'hook' || w.adults.some((o) => (o.lost.left || o.lost.right) && !o.hook && dist(o, s) < 12)) && (r !== 'spear' || s.melee !== 'axe');
export const craftTime = (w: World, s: Survivor, r: RecipeId) => (RECIPES[r].secs / (1 + w.level(s, 'build') * 0.15)) * (w.structs.some((t) => t.kind === 'workbench' && t.built && dist(t, s) < 8) ? 0.5 : 1);
export function craft(w: World, s: Survivor, r: RecipeId) {
  if (!canCraft(w, s, r)) return; spend(w, s, RECIPES[r].need); w.train(s, 'build', 1.2);
  if (r === 'spear') { if (w.canUse(s, 'spear')) { if (s.melee === 'bat' || s.melee === 'knife') w.drop(s, 'Left-behind weapon', [{ id: s.melee, n: 1 }]); s.melee = 'spear'; } else w.drop(s, 'Spear', [{ id: 'spear', n: 1 }]); }
  else if (r === 'hook') { const t = w.adults.filter((o) => (o.lost.left || o.lost.right) && !o.hook && dist(o, s) < 12)[0]; if (t) { t.hook = true; t.morale = Math.min(100, t.morale + 20); w.say(t, 'Ha! Look at me. Captain of the village.', 4); w.note(`${s.name} made ${t.name} a hook for a hand.`, 'good', t); w.tell(t, `got a hook hand from ${s.name}`); } }
  else s.bag[r]++; w.say(s, `${RECIPES[r].name}: done.`, 2);
}
export const fireNear = (w: World, p: Pt, r = 14) => w.structs.find((t) => t.kind === 'campfire' && t.built && t.t > 0 && dist(t, p) < r);
/** A stove in the home works as a kitchen; otherwise you need a burning campfire. */
export const kitchen = (w: World, s: Survivor): Pt | null => { const f = fireNear(w, s, 25); if (f) return f; return w.home !== null && w.stash && !w.burnt.has(w.home) ? { x: w.stash.ax, y: w.stash.ay } : null; };
export const ingredients = (w: World, s: Survivor) => (['raw', 'veg', 'stale', 'can'] as ItemId[]).filter((i) => count(w, s, i) > 0);
export function cook(w: World, s: Survivor) {
  let n = 0; for (const i of ['raw', 'veg', 'stale', 'can'] as ItemId[]) while (n < 3 && count(w, s, i) > 0) { spend(w, s, { [i]: 1 }); n++; } if (!n) return 0;
  const made = n + (w.rng.chance(0.25 + w.level(s, 'cook') * 0.15) ? 1 : 0); if (atCamp(w, s)) store(w, 'meal', made); else s.bag.meal += made; w.train(s, 'cook', 2); w.say(s, 'Dinner!'); w.noise(s.x, s.y, 5); return made;
}
export function stow(w: World, s: Survivor) { if (!w.stash) return; for (const i of ITEM_IDS) { const keep = ['can', 'snack', 'water', 'bandage', 'meal'].includes(i) ? 1 : i === 'ammo' ? (s.gun ? 999 : 0) : ['pills', 'filter', 'molotov', 'alarm', 'splint'].includes(i) ? 1 : 0, n = s.bag[i] - keep; if (n > 0) { s.bag[i] -= n; store(w, i, n); } } }
export const surplus = (s: Survivor) => { const b: Bag = { ...emptyBag(), ...s.bag }; return b.plank + b.scrap + b.cloth + b.seeds + b.fuel + b.raw + b.veg + b.stale + Math.max(0, b.can - 1) + Math.max(0, b.water - 1); };

// ---------- the rhythm of the day ----------
export function campTick(w: World, dt: number) {
  for (const t of w.structs) {
    if (!t.built) continue;
    if (t.kind === 'campfire' && t.t > 0) { t.t -= dt * (w.weather.kind === 'rain' ? 4 : 1); if (w.night && w.tickN % 260 === 0) w.noise(t.x, t.y, 24, true); if (t.t <= 0) { t.gone = true; w.rebuilt++; } }
    if (t.kind === 'garden' && t.t > 0) { t.t -= dt * (w.weather.kind === 'rain' ? 1.6 : w.weather.kind === 'heat' ? 0.5 : 1); if (t.t <= 0) w.note('The vegetables are ripe.', 'good', t); }
    if (t.kind === 'collector') t.amount = Math.min(8, t.amount + dt * (w.weather.kind === 'rain' ? 0.05 : 0.004));
    if (t.kind === 'trap' || t.kind === 'spikes') for (const z of w.zombies) if (!z.dead && dist(z, t) < (t.kind === 'trap' ? 0.6 : 1)) {
      if (t.kind === 'trap') { z.heldT = 14; w.hurt(z, 30, null); w.noise(t.x, t.y, 8); t.gone = true; break; }
      if (z.stagger <= 0 && w.rng.chance(dt * 1.2)) { w.hurt(z, 18, null); z.stagger = 0.9; t.amount--; if (t.amount <= 0) { t.gone = true; break; } }
    }
  }
  if (w.structs.some((t) => t.gone)) w.structs = w.structs.filter((t) => !t.gone);
  if (w.homeLit && w.home !== null && w.night && w.tickN % 300 === 0) { const b = w.map.buildings[w.home]; w.noise(b.x, b.y, 26, true); }
  for (const s of w.sounders) { if (s.delay > 0) { s.delay -= dt; continue; } s.t -= dt; if ((s.beat -= dt) <= 0) { s.beat = 1.2; w.noise(s.x, s.y, s.r); } } w.sounders = w.sounders.filter((s) => s.t > 0);
  for (const f of w.flames) { f.t -= dt; for (const u of [...w.zombies, ...w.survivors]) if (!u.dead && !(u.kind === 'survivor' && u.child) && dist(u, f) < f.r && w.rng.chance(dt * 3)) w.hurt(u, u.kind === 'zombie' ? 16 : 5, null); } w.flames = w.flames.filter((f) => f.t > 0);
  if (w.burning) burn(w, dt);
  for (const m of w.markers) m.t -= dt; w.markers = w.markers.filter((m) => m.t > 0); w.weather.t -= dt;
  if (!w.lively) return;
  if (w.hour >= 18 && w.eveningDay < w.day) { w.eveningDay = w.day; w.nightKills = 0; w.nights = []; for (const s of w.squad) { s.noddedOff = false; s.sleptT = 0; } evening(w); }
  if (w.hour >= 6 && w.hour < 12 && w.dawnDay < w.day) { w.dawnDay = w.day; dawn(w); }
}
function evening(w: World) {
  if (!w.stash) { w.note('Evening. It would be good to have somewhere to spend the night: click a house and make it home.', 'bad'); return; }
  const a = w.adults, best = (f: (s: Survivor) => number) => [...a].sort((x, y) => f(y) - f(x))[0];
  for (const s of a) s.role = 'rest'; const guard = best((s) => s.rest + (s.gun ? 25 : 0) + s.traits.loyal * 20 - (s.leg ? 40 : 0)); if (guard && a.length > 1) guard.role = 'watch';
  const others = a.filter((s) => s !== guard).sort((x, y) => y.skills.cook - x.skills.cook); if (others[0] && ingredients(w, others[0]).length) others[0].role = 'cook'; const b = others.filter((s) => s.role === 'rest').sort((x, y) => y.skills.build - x.skills.build)[0]; if (b && stashed(w, 'plank') > 0) b.role = 'build';
  w.ask({ kind: 'evening', title: `Evening of day ${w.day}`, text: 'The light is going. Decide who does what tonight.', choices: [{ label: 'Head home for the night', tone: 'main', run: () => { for (const s of w.squad) { s.orders = []; s.holdT = 0; s.thinkT = 0; } } }, { label: 'Stay out', run: () => { for (const s of w.squad) s.holdT = 60; } }] });
}
function dawn(w: World) {
  const lines: string[] = [], squad = w.squad, slept = squad.filter((s) => s.sleptT > 60).map((s) => s.name), nod = squad.filter((s) => s.noddedOff);
  if (slept.length) lines.push(`Slept: ${slept.join(', ')}.`); const tired = squad.filter((s) => s.rest < 30).map((s) => s.name); if (tired.length) lines.push(`Worn out: ${tired.join(', ')}.`);
  for (const s of nod) lines.push(`${s.name} fell asleep on watch.`); if (w.nightKills) lines.push(`${w.nightKills} of the dead were put down.`); lines.push(...[...new Set(w.nights)].slice(0, 6));
  lines.push(w.stash ? `In the supplies: ${foodInStash(w)} food, ${stashed(w, 'water')} water, ${stashed(w, 'plank')} planks.` : 'You have no home and no shared supplies.');
  for (const s of squad) s.role = 'free'; w.ask({ kind: 'report', title: `Dawn of day ${w.day}`, text: w.nightKills > 6 ? 'It was a bad night. You are still here.' : nod.length ? 'You were lucky.' : 'The birds are back.', lines, choices: [{ label: 'Start the day', tone: 'main', run: () => undefined }] });
}

// ---------- fire ----------
export function ignite(w: World, b: number) { if (w.burning || w.burnt.has(b)) return; w.burning = { building: b, t: 70 }; w.note(`${w.map.buildings[b].name} is on fire!`, 'bad', w.map.buildings[b]); }
function burn(w: World, dt: number) {
  const f = w.burning!, b = w.map.buildings[f.building]; f.t -= dt; if (w.weather.kind === 'rain') f.t += dt * 0.5; if (w.tickN % 100 === 0) w.noise(b.x, b.y, 34, true);
  for (const u of [...w.zombies, ...w.survivors]) if (!u.dead && w.map.inside[idx(u.x, u.y)] === b.id && w.rng.chance(dt * 1.2)) { if (u.kind === 'survivor' && u.child) continue; w.hurt(u, u.kind === 'zombie' ? 14 : 6, null); if (u.kind === 'survivor') { u.cause = 'died in a fire'; if (!u.orders.length && u.faction === 'squad') { u.asleep = false; const d = w.map.doors[b.doors[0]], p = w.path.nearestFree(d.x + (d.x - b.x) * 0.5, d.y + (d.y - b.y) * 0.5); if (p) { u.orders = [{ kind: 'move', pos: p }]; w.say(u, 'Fire! Everybody out!'); } } } }
  if (f.t > 0) return; w.burning = null; w.burnt.add(b.id); w.rebuilt++; for (const d of openings(w, b.id)) { d.hp = 0; d.boards = 0; } for (const i of b.containers) { const c = w.map.containers[i]; if (!c.lock) { c.items = []; c.searched = true; } }
  if (w.home === b.id) { w.home = null; w.homeLit = false; if (w.stash) { w.stash.items = w.stash.items.map((k) => ({ ...k, n: Math.floor(k.n * 0.3) })).filter((k) => k.n > 0); w.stash.stash = false; w.stash = null; } w.note('Your home burned down, with most of the supplies.', 'grim', b); for (const s of w.squad) s.morale -= 20; } else w.note(`${b.name} has burned out.`, 'info', b);
}
export { CELL };
