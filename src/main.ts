import { Application } from 'pixi.js';
import { TICK, World, dist } from './sim/world';
import type { Order } from './sim/types';
import { Renderer, type UiState } from './render/renderer';
import { Hud, type Commands } from './ui/hud';

const app = new Application();
await app.init({ resizeTo: window, antialias: false, background: '#70893f', preference: 'webgl' });
document.getElementById('game')!.append(app.canvas);

const q = new URLSearchParams(location.search), seed = Number(q.get('seed')) || Math.floor(Math.random() * 1e6) + 1;
const world = new World(seed), r = new Renderer(app, world), ui: UiState = { selected: new Set(), hover: null, box: null, paused: true };
let acc = 0, speed = 1, hudT = 0, mouse = { x: innerWidth / 2, y: innerHeight / 2, on: false }, resume = false;
const keys = new Set<string>(), live = () => hud.started && !world.over && world.encounters.length === 0;

const c: Commands = {
  pause: (v) => { if (!live()) return; ui.paused = v ?? !ui.paused; if (!ui.paused) hud.toast = null; hudT = 0; }, speed: (n) => { speed = n; if (live()) { ui.paused = false; hud.toast = null; } hudT = 0; },
  select: (id, add) => { if (!add) ui.selected.clear(); if (add && ui.selected.has(id)) ui.selected.delete(id); else ui.selected.add(id); hudT = 0; },
  focus: (id) => { const u = world.byId.get(id); if (u) { r.centre(u); ui.selected = new Set([id]); hudT = 0; } }, jump: (x, y) => r.centre({ x, y }),
  use: (id, item) => { const s = world.survivor(id); if (!s) return; if (item === 'ammo') return hud.notice('Right-click to share half the ammo.'); if (item === 'pills' && !s.ill) return hud.notice(`${s.name} isn't sick. Save those.`); world.use(s, item); hudT = 0; },
  give: (id, item) => { const s = world.survivor(id); if (!s) return; const t = world.give(s, item); hud.notice(t ? `${s.name} gave it to ${t.name}.` : 'Nobody close enough with room in their bag.'); hudT = 0; },
  stop: (id) => { world.interrupt(id); ui.paused = false; hudT = 0; }, fire: () => { world.holdFire = !world.holdFire; hudT = 0; },
  respond: (id, v) => { hud.notice(world.respond(id, v)); ui.paused = resume; hudT = 0; }, restart: () => { location.search = ''; }, start: () => { ui.paused = false; ui.selected = new Set(world.squad.map((s) => s.id)); hudT = 0; },
};
const hud = new Hud(world, r, c); if (q.has('play')) { hud.started = true; c.start(); }

/** Right-click does the sensible thing for whatever is under the cursor. */
function command(queue: boolean) {
  const ids = [...ui.selected].filter((i) => world.survivor(i)?.faction === 'squad'), h = ui.hover; if (!ids.length || !h || !live()) return;
  const all = (o: Order) => world.order(ids, o, queue), nearest = (p: { x: number; y: number }) => ids.map((i) => world.survivor(i)!).filter((s) => !s.downed).sort((a, b) => dist(a, p) - dist(b, p)).slice(0, 1).map((s) => s.id);
  switch (h.kind) {
    case 'ground': { const bed = world.map.buildings.flatMap((b) => b.beds).find((b) => dist(b, h.pos) < 0.9); if (bed) world.order(nearest(bed), { kind: 'sleep', pos: bed }, queue); else all({ kind: 'move', pos: h.pos }); break; }
    case 'building': all({ kind: 'search', building: h.id }); break; case 'container': world.order(nearest(world.map.containers[h.id]), { kind: 'loot', container: h.id }, queue); break;
    case 'well': all({ kind: 'drinkAt', pos: world.map.well, dirty: false }); break; case 'river': { const bank = [...world.map.riverBanks].sort((a, b) => dist(a, h.pos) - dist(b, h.pos))[0]; all({ kind: 'drinkAt', pos: bank, dirty: true }); break; }
    case 'unit': { const u = h.unit; if (u.kind === 'zombie' || u.faction === 'hostile') all({ kind: 'attack', unit: u.id }); else if (u.faction === 'squad') { if (u.downed) world.order(nearest(u), { kind: 'revive', unit: u.id }, queue); else all({ kind: 'move', pos: { x: u.x, y: u.y } }); } else world.encounters.push({ unit: u.id, text: u.met ? '"You again. What do you want?"' : '"Easy. I\'m not looking for trouble."' }); }
  }
  hudT = 0;
}

const cv = app.canvas; let drag: { x: number; y: number } | null = null, grab = false;
cv.oncontextmenu = (e) => e.preventDefault(); cv.onpointerleave = () => { mouse.on = false; };
cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); mouse = { x: e.clientX, y: e.clientY, on: true }; ui.hover = r.pick(mouse.x, mouse.y); if (e.button === 0) drag = { x: e.clientX, y: e.clientY }; else if (e.button === 1) { grab = true; e.preventDefault(); } else if (e.button === 2) command(e.shiftKey); };
cv.onpointermove = (e) => { if (grab) r.pan(mouse.x - e.clientX, mouse.y - e.clientY); mouse = { x: e.clientX, y: e.clientY, on: true }; if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) ui.box = { x1: drag.x, y1: drag.y, x2: e.clientX, y2: e.clientY }; };
cv.onpointerup = (e) => {
  if (e.button === 1) grab = false; if (e.button !== 0 || !drag) return; if (!e.shiftKey) ui.selected.clear();
  if (ui.box) { const b = ui.box, [l, t, R, B] = [Math.min(b.x1, b.x2), Math.min(b.y1, b.y2), Math.max(b.x1, b.x2), Math.max(b.y1, b.y2)]; for (const s of world.squad) { const p = r.toScreen(s.x, s.y, 0.7); if (!s.dead && p.x > l && p.x < R && p.y > t && p.y < B) ui.selected.add(s.id); } } else { const h = r.pick(e.clientX, e.clientY); if (h.kind === 'unit' && h.unit.faction === 'squad') ui.selected.add(h.unit.id); }
  ui.box = null; drag = null; hudT = 0;
};
addEventListener('wheel', (e) => { if (!(e.target as HTMLElement).closest?.('#panel,.sheet')) r.zoomAt(e.clientX, e.clientY, Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0016)); }, { passive: true });
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey) return; const k = e.key.toLowerCase(); keys.add(k); if (e.repeat) return;
  if (k === ' ') { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); c.pause(); } else if (k === '1' || k === '2' || k === '3') c.speed([1, 2, 4][+k - 1]); else if (k === 'h') c.fire(); else if (k === 'x') world.halt([...ui.selected]); else if (k === 'q') { ui.selected = new Set(world.squad.map((s) => s.id)); hudT = 0; } else if (k === 'escape') { ui.selected.clear(); hudT = 0; } else if (k === 'f') { const s = world.survivor([...ui.selected][0]) ?? world.squad[0]; if (s) r.centre(s); }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase())); addEventListener('blur', () => keys.clear());

app.ticker.add((t) => {
  const dt = Math.min(0.1, t.deltaMS / 1000), v = 720 * dt, go = (a: string, b: string) => keys.has(a) || keys.has(b); if (go('w', 'arrowup')) r.pan(0, -v); if (go('s', 'arrowdown')) r.pan(0, v); if (go('a', 'arrowleft')) r.pan(-v, 0); if (go('d', 'arrowright')) r.pan(v, 0);
  if (!ui.paused && live()) { acc += dt * speed; while (acc >= TICK && live()) { world.tick(); acc -= TICK; } } else acc = Math.min(acc, TICK);
  // Stop the clock for the moments a player would hate to miss.
  for (const a of world.alerts.splice(0)) { hud.toast = { text: a.text, t: 8, unit: a.unit }; ui.paused = true; hudT = 0; }
  if (world.encounters.length && !ui.paused) { resume = false; ui.paused = true; const u = world.byId.get(world.encounters[0].unit); if (u && hud.started) r.centre(u); if (!world.survivor(world.encounters[0].unit)) { world.encounters.shift(); ui.paused = false; } hudT = 0; }
  for (const id of ui.selected) if (world.survivor(id)?.faction !== 'squad') ui.selected.delete(id);
  if (mouse.on && !grab) ui.hover = r.pick(mouse.x, mouse.y); else if (!mouse.on) ui.hover = null; const a = Math.min(1, acc / TICK);
  r.update(dt, a, ui); hud.frame(a); if ((hudT -= dt) <= 0) { hudT = 0.15; hud.panels(0.15, ui, speed); }
});
Object.assign(window, { world, r, ui, hud });
