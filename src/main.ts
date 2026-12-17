import { Application } from 'pixi.js';
import { TICK, World, dist } from './sim/world';
import type { Order } from './sim/types';
import { AIMED, ITEMS, bagWeight, CAPACITY, type ItemId } from './sim/items';
import { atCamp, plan, scrapStruct, unstash } from './sim/camp';
import { leave, status } from './sim/vehicles';
import { toolFor } from './sim/solid';
import { idx } from './sim/map';
import { load, save, thaw } from './save';
import { daySeed, summary } from './ui/story';
import { Renderer, type UiState } from './render/renderer';
import { Hud, type Commands } from './ui/hud';

const app = new Application();
await app.init({ resizeTo: window, antialias: false, background: '#70893f', preference: 'webgl' });
document.getElementById('game')!.append(app.canvas);

const q = new URLSearchParams(location.search), daily = /^\d{4}-\d\d-\d\d$/.test(q.get('daily') ?? '') ? q.get('daily') : null, seed = daily ? daySeed(daily) : Number(q.get('seed')) || Math.floor(Math.random() * 1e6) + 1;
const slot = daily ? `daily-${daily}` : 'village', keep = !q.has('seed'), kept = keep && !q.has('new') ? await load(slot) : null; if (q.has('new')) history.replaceState(null, '', daily ? `?daily=${daily}` : location.pathname);
const world = kept ? thaw(kept.data) : new World(seed), r = new Renderer(app, world), ui: UiState = { selected: new Set(), hover: null, box: null, paused: true, mode: null, cursor: null, target: null };
let acc = 0, speed = kept?.speed ?? 1, hudT = 0, mouse = { x: innerWidth / 2, y: innerHeight / 2, on: false };
const keys = new Set<string>(), live = () => hud.started;

const c: Commands = {
  pause: (v) => { if (!live()) return; ui.paused = v ?? !ui.paused; if (!ui.paused) hud.toast = null; hudT = 0; }, speed: (n) => { speed = n; if (live()) { ui.paused = false; hud.toast = null; } hudT = 0; },
  select: (id, add) => { if (!add) ui.selected.clear(); if (add && ui.selected.has(id)) ui.selected.delete(id); else ui.selected.add(id); hudT = 0; },
  focus: (id) => { const u = world.byId.get(id); if (u) { r.centre(u); ui.selected = new Set([id]); hudT = 0; } }, jump: (x, y) => r.centre({ x, y }),
  use: (id, item) => { const s = world.survivor(id); if (!s) return; if (AIMED.includes(item)) { ui.mode = { kind: 'aim', unit: id, item }; hudT = 0; return; } if (item === 'splint' && !s.leg) return hud.notice(`${s.name}'s legs are fine.`); if (item === 'fuel') return hud.notice('Right-click a vehicle to refuel it.'); if (['plank', 'scrap', 'cloth', 'alcohol', 'seeds', 'filter'].includes(item)) return hud.notice(`${ITEMS[item].hint}.`); if (item === 'ammo') return hud.notice('Right-click to share half the ammo.'); if (item === 'pills' && !s.ill) return hud.notice(`${s.name} isn't sick. Save those.`); world.use(s, item); hudT = 0; },
  give: (id, item) => { const s = world.survivor(id); if (!s) return; const t = world.give(s, item); hud.notice(t ? `${s.name} gave it to ${t.name}.` : 'Nobody close enough with room in their bag.'); hudT = 0; },
  stop: (id) => { world.interrupt(id); ui.paused = false; hudT = 0; }, fire: () => { world.holdFire = !world.holdFire; hudT = 0; },
  respond: (id, v) => { hud.notice(world.respond(id, v)); hudT = 0; }, restart: () => { saving = false; location.search = '?new=1'; },
  choose: (i) => { const m = world.answer(i); hud.notice(m); hudT = 0; }, ctx: (a) => context(a), skip: () => { backlog = 0; }, palette: () => { hud.palette = !hud.palette; ui.mode = null; hudT = 0; }, projects: () => { world.initiative = !world.initiative; hudT = 0; },
  build: (k) => { ui.mode = k ? { kind: 'build', build: k, rot: ui.mode?.kind === 'build' ? ui.mode.rot : 0 } : null; hudT = 0; }, craft: (id, recipe) => { world.order([id], { kind: 'craft', recipe }); hudT = 0; },
  take: (item) => { const s = picked().find((o) => atCamp(world, o)); if (!s) return hud.notice('Select someone who is at home.'); if (bagWeight(s.bag) + ITEMS[item].weight > CAPACITY) return hud.notice(`${s.name} can't carry more.`); s.bag[item] += unstash(world, item, 1); hudT = 0; }, start: () => { ui.paused = false; ui.selected = new Set(world.squad.map((s) => s.id)); hudT = 0; },
};
const hud = new Hud(world, r, c, daily); if (q.has('play')) { hud.started = true; c.start(); }

// ---------- time: the village lives whether or not anyone is looking ----------
let saving = keep, backlog = 0, before = Date.now(), left: { time: number; log: number; dead: number; at: number } | null = null; const LONGEST = 12 * 3600;
const leaving = () => { left ??= { time: world.time, log: world.time, dead: world.dead.length, at: Date.now() }; };
const keepSafe = () => { if (saving && hud.started) void save(slot, world, !ui.paused, speed); };
if (kept) { hud.started = true; ui.paused = !kept.running; if (kept.running) { before = kept.at; left = { time: world.time, log: world.time, dead: world.dead.length, at: kept.at }; } ui.selected = new Set(); const s = world.squad[0]; if (s) r.centre(s); }
/** Moves the village forward by the real time that has passed, working off long absences a slice at a time. */
function advance(budget: number) {
  const now = Date.now(), real = Math.max(0, (now - before) / 1000); before = now; if (ui.paused || !live()) { backlog = 0; return; }
  if (real > 2) { leaving(); backlog = Math.min(LONGEST * speed, backlog + real * speed); } else if (document.hidden) backlog += real * speed; else acc += Math.min(0.1, real) * speed;
  while (acc >= TICK) { world.tick(); acc -= TICK; }
  if (backlog > 0) { const t = performance.now(); while (backlog >= TICK && performance.now() - t < budget) { world.tick(); backlog -= TICK; world.fx.length = 0; } world.alerts.length = 0; if (backlog < TICK) backlog = 0; }
  if (left && !document.hidden && backlog === 0) { if (world.time - left.time > 120) hud.away = summary(world, left); left = null; if (world.squad[0]) r.centre(world.squad[0]); hudT = 0; }
}
// Browsers stop drawing hidden tabs and slow their timers, but not a worker's.
const beat = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 250)'], { type: 'text/javascript' }))); beat.onmessage = () => { if (document.hidden) advance(170); };
document.addEventListener('visibilitychange', () => { if (document.hidden) { leaving(); keepSafe(); } }); addEventListener('pagehide', keepSafe); setInterval(keepSafe, 30000);

const picked = () => [...ui.selected].map((i) => world.survivor(i)).filter((s) => s?.faction === 'squad').map((s) => s!);
const closest = (p: { x: number; y: number }, ok: (s: ReturnType<typeof picked>[number]) => boolean = () => true) => picked().filter((s) => !s.downed && !s.child && ok(s)).sort((a, b) => dist(a, p) - dist(b, p)).slice(0, 1).map((s) => s.id);
const chop = (id: number, queue = false) => { const s = world.map.solids[id], tool = toolFor(s), ids = tool === 'axe' ? closest(s, (o) => o.melee === 'axe' && world.canUse(o, 'axe')) : closest(s); if (!tool) hud.notice('Too solid to break by hand.'); else if (!ids.length) hud.notice('Nobody selected has an axe.'); else world.order(ids, { kind: 'chop', target: id }, queue); };

/** Buttons in the panel for the thing that was clicked. */
function context(a: string) {
  const t = ui.target, ids = picked().map((s) => s.id); if (!t || !live()) return; hudT = 0; const all = (o: Order) => world.order(ids, o);
  if (t.kind === 'building') { const b = world.map.buildings[t.id]; if (a === 'search') all({ kind: 'search', building: b.id }); if (a === 'home') world.setHome(b.id); if (a === 'board' || a === 'repair') all({ kind: a, building: b.id }); if (a === 'lamp') world.homeLit = !world.homeLit; if (a === 'ring') world.order(closest(world.map.bell), { kind: 'ring' }); if (a === 'breach') { const s = picked().find((o) => o.melee === 'axe') ?? picked()[0], wall = world.map.solids.filter((q) => q.building === b.id && q.kind === 'wall' && q.hp > 0).sort((x, y) => dist(x, s) - dist(y, s))[0]; if (wall) chop(wall.id); } }
  if (a === 'cook') world.order(picked().filter((s) => !s.child).sort((x, y) => y.skills.cook - x.skills.cook).slice(0, 1).map((s) => s.id), { kind: 'cook' }); if (a === 'stow') all({ kind: 'stow' });
  if (t.kind === 'vehicle') { const v = t.v; if (a === 'getin') for (const s of picked()) if (s.vehicle !== v.id) world.order([s.id], { kind: 'enter', target: v.id }); if (a === 'getout') for (const s of picked()) if (s.vehicle === v.id) leave(world, s); if (a === 'ram') ui.mode = { kind: 'ram' }; if (a === 'fix' || a === 'refuel' || a === 'siphon') { const id = closest(v); for (const i of id) { const s = world.survivor(i)!; if (s.vehicle !== null) leave(world, s); } world.order(id, { kind: a === 'fix' ? 'fixCar' : a, target: v.id }); } }
  if (t.kind === 'struct') { const s = world.structs.find((q) => q.id === t.id); if (!s) return; if (a === 'construct') all({ kind: 'construct', target: s.id }); if (a === 'harvest') world.order(closest(s), { kind: 'harvest', target: s.id }); if (a === 'repairat') world.order(closest(s), { kind: 'repair', building: -1, at: { x: s.x, y: s.y } }); if (a === 'scrap') { scrapStruct(world, s.id); ui.target = null; } }
  if (t.kind === 'pump') { const v = picked().some((s) => s.vehicle !== null); world.order(v ? ids : closest(world.pumps[t.id]), { kind: 'pump', target: t.id }); } if (t.kind === 'solid') chop(t.id);
  if (t.kind === 'river') { const bank = [...world.map.riverBanks].sort((p, n) => dist(p, t.pos) - dist(n, t.pos))[0]; all(a === 'fish' ? { kind: 'fish', pos: bank } : { kind: 'drinkAt', pos: bank, dirty: true }); }
  if (t.kind === 'container') { if (a === 'loot') world.order(closest(world.map.containers[t.id]), { kind: 'loot', container: t.id }); if (a === 'caralarm') world.order(closest(world.map.containers[t.id]), { kind: 'carAlarm', container: t.id }); }
}
/** A click while placing, throwing or ramming. */
function useMode(x: number, y: number) {
  const m = ui.mode!, p = r.toWorld(x, y); hudT = 0;
  if (m.kind === 'build') { const t = plan(world, m.build, p.x, p.y, m.rot); if (!t) return hud.notice('It doesn\'t fit there.'); const ids = picked().filter((s) => !s.child).map((s) => s.id); if (ids.length) world.order(ids, { kind: 'construct', target: t.id }, true); else hud.notice('Planned. Someone at home will get to it, or select people to build it now.'); if (!['wall', 'gate', 'spikes'].includes(m.build)) ui.mode = null; return; }
  if (m.kind === 'aim') world.order([m.unit], { kind: m.item === 'trap' ? 'place' : 'throw', item: m.item as ItemId, pos: p }); else for (const s of picked()) { const v = world.vehicles.find((q) => q.id === s.vehicle); if (v) v.ram = { ...p }; } ui.mode = null;
}

/** Right-click does the sensible thing for whatever is under the cursor. */
function command(queue: boolean) {
  const ids = [...ui.selected].filter((i) => world.survivor(i)?.faction === 'squad'), h = ui.hover; if (!ids.length || !h || !live()) return;
  const all = (o: Order) => world.order(ids, o, queue), nearest = (p: { x: number; y: number }) => ids.map((i) => world.survivor(i)!).filter((s) => !s.downed).sort((a, b) => dist(a, p) - dist(b, p)).slice(0, 1).map((s) => s.id);
  switch (h.kind) {
    case 'vehicle': { const v = h.v, inside = picked().filter((s) => s.vehicle === v.id), st = status(v), on = closest(v); if (inside.length === ids.length) inside.forEach((s) => leave(world, s)); else if (st === 'broken') world.order(on, { kind: 'fixCar', target: v.id }, queue); else if (st === 'out of fuel' && !inside.length) world.order(on, { kind: 'refuel', target: v.id }, queue); else for (const s of picked()) if (s.vehicle !== v.id) world.order([s.id], { kind: 'enter', target: v.id }, queue); break; }
    case 'animal': if (h.a.species === 'dog') { if (!h.a.tame) world.order(closest(h.a), { kind: 'feedDog' }, queue); } else world.order(closest(h.a, (s) => !!s.gun && s.bag.ammo > 0).length ? closest(h.a, (s) => !!s.gun && s.bag.ammo > 0) : closest(h.a), { kind: 'hunt', target: h.a.id }, queue); break;
    case 'struct': { const t = world.structs.find((q) => q.id === h.id); if (t && !t.built) all({ kind: 'construct', target: t.id }); else if (t && (t.kind === 'garden' && t.t <= 0 || t.kind === 'collector')) world.order(closest(t), { kind: 'harvest', target: t.id }, queue); else if (t) all({ kind: 'move', pos: { x: t.x, y: t.y } }); break; }
    case 'pump': { const driving = picked().some((s) => s.vehicle !== null); world.order(driving ? ids : closest(world.pumps[h.id]), { kind: 'pump', target: h.id }, queue); break; }
    case 'solid': chop(h.id, queue); break;
    case 'ground': { const bed = world.map.buildings.flatMap((b) => b.beds).find((b) => dist(b, h.pos) < 0.9); if (bed) world.order(nearest(bed), { kind: 'sleep', pos: bed }, queue); else all({ kind: 'move', pos: h.pos }); break; }
    case 'building': all({ kind: 'search', building: h.id }); break; case 'container': world.order(nearest(world.map.containers[h.id]), { kind: 'loot', container: h.id }, queue); break;
    case 'well': all({ kind: 'drinkAt', pos: world.map.well, dirty: false }); break; case 'river': { const bank = [...world.map.riverBanks].sort((a, b) => dist(a, h.pos) - dist(b, h.pos))[0]; all({ kind: 'drinkAt', pos: bank, dirty: true }); break; }
    case 'unit': { const u = h.unit; if (u.kind === 'zombie' || u.faction === 'hostile') all({ kind: 'attack', unit: u.id }); else if (u.faction === 'squad') { if (u.downed) world.order(nearest(u), { kind: 'revive', unit: u.id }, queue); else all({ kind: 'move', pos: { x: u.x, y: u.y } }); } else if (u.faction === 'camp') { const s = closest(u).map((i) => world.survivor(i)!)[0]; if (s && dist(s, u) < 12) world.meet(u); else { all({ kind: 'move', pos: { x: u.x, y: u.y } }); hud.notice('Get closer to talk.'); } } else world.encounters.push({ unit: u.id, t: 45, text: u.met ? '"You again. What do you want?"' : '"Easy. I\'m not looking for trouble."' }); }
  }
  hudT = 0;
}

const cv = app.canvas; let drag: { x: number; y: number } | null = null, grab = false;
cv.oncontextmenu = (e) => e.preventDefault(); cv.onpointerleave = () => { mouse.on = false; };
cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); mouse = { x: e.clientX, y: e.clientY, on: true }; ui.hover = r.pick(mouse.x, mouse.y); if (e.button !== 1 && ui.mode) { if (e.button === 0) useMode(e.clientX, e.clientY); else ui.mode = null; hudT = 0; return; } if (e.button === 0) drag = { x: e.clientX, y: e.clientY }; else if (e.button === 1) { grab = true; e.preventDefault(); } else if (e.button === 2) command(e.shiftKey); };
cv.onpointermove = (e) => { if (grab) r.pan(mouse.x - e.clientX, mouse.y - e.clientY); mouse = { x: e.clientX, y: e.clientY, on: true }; if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) ui.box = { x1: drag.x, y1: drag.y, x2: e.clientX, y2: e.clientY }; };
cv.onpointerup = (e) => {
  if (e.button === 1) grab = false; if (e.button !== 0 || !drag) return; const hit = ui.box ? null : r.pick(e.clientX, e.clientY), g = r.toWorld(e.clientX, e.clientY), room = hit && (hit.kind === 'ground' || hit.kind === 'container' && !world.map.containers[hit.id].car) ? world.map.buildings.find((b) => world.map.inside[idx(g.x, g.y)] === b.id) : undefined;
  ui.target = room ? { kind: 'building', id: room.id } : hit && !['ground', 'unit', 'well', 'animal'].includes(hit.kind) ? hit : null; if (!e.shiftKey && !ui.target) ui.selected.clear();
  if (ui.box) { const b = ui.box, [l, t, R, B] = [Math.min(b.x1, b.x2), Math.min(b.y1, b.y2), Math.max(b.x1, b.x2), Math.max(b.y1, b.y2)]; for (const s of world.squad) { const p = r.toScreen(s.x, s.y, 0.7); if (!s.dead && p.x > l && p.x < R && p.y > t && p.y < B) ui.selected.add(s.id); } } else if (hit?.kind === 'unit' && hit.unit.faction === 'squad') ui.selected.add(hit.unit.id);
  ui.box = null; drag = null; hudT = 0;
};
addEventListener('wheel', (e) => { if (!(e.target as HTMLElement).closest?.('#panel,#ctx,#build,.sheet')) r.zoomAt(e.clientX, e.clientY, Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0016)); }, { passive: true });
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey) return; const k = e.key.toLowerCase(); keys.add(k); if (e.repeat) return;
  if (k === 'escape' && hud.close()) { hudT = 0; return; } if (k === ' ') { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); c.pause(); } else if (k === '1' || k === '2' || k === '3') c.speed([1, 2, 4][+k - 1]); else if (k === 'h') c.fire(); else if (k === 'x') world.halt([...ui.selected]); else if (k === 'q') { ui.selected = new Set(world.squad.map((s) => s.id)); hudT = 0; } else if (k === 'b') c.palette(); else if (k === 'r') { if (ui.mode?.kind === 'build') ui.mode.rot = (ui.mode.rot + Math.PI / 8) % Math.PI; } else if (k === 'escape') { if (ui.mode || ui.target || hud.palette) { ui.mode = null; ui.target = null; hud.palette = false; } else ui.selected.clear(); hudT = 0; } else if (k === 'f') { const s = world.survivor([...ui.selected][0]) ?? world.squad[0]; if (s) r.centre(s); }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase())); addEventListener('blur', () => keys.clear());

app.ticker.add((t) => {
  if (document.hidden) return; const dt = Math.min(0.1, t.deltaMS / 1000), v = 720 * dt, go = (a: string, b: string) => keys.has(a) || keys.has(b); if (go('w', 'arrowup')) r.pan(0, -v); if (go('s', 'arrowdown')) r.pan(0, v); if (go('a', 'arrowleft')) r.pan(-v, 0); if (go('d', 'arrowright')) r.pan(v, 0);
  advance(22); hud.behind = backlog > 5 ? backlog : 0;
  for (const a of world.alerts.splice(0)) { hud.toast = { text: a.text, t: 8, unit: a.unit }; hudT = 0; }
  for (const id of ui.selected) if (world.survivor(id)?.faction !== 'squad') ui.selected.delete(id);
  if (mouse.on && !grab) ui.hover = r.pick(mouse.x, mouse.y); else if (!mouse.on) ui.hover = null; ui.cursor = mouse.on ? r.toWorld(mouse.x, mouse.y) : null; const a = Math.min(1, acc / TICK);
  r.update(dt, a, ui); hud.frame(a); if ((hudT -= dt) <= 0) { hudT = 0.15; hud.panels(0.15, ui, speed); }
});
Object.assign(window, { world, r, ui, hud });
