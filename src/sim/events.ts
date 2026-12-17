import { FREE, H, W, idx, type Pt } from './map';
import { ITEMS, rollLoot, type ItemId } from './items';
import { atCamp, count, ignite, spend, stashed, store, unstash } from './camp';
import { addAnimal } from './wild';
import { kindly } from './fate';
import { addVehicle } from './vehicles';
import { DAY, dist, type World } from './world';
import type { Survivor } from './types';

const clamp = (v: number, a = 0, b = 100) => Math.max(a, Math.min(b, v));
export function seedWorld(w: World) {
  const r = w.rng, f = () => (r.chance(0.3) ? 0 : r.range(2, 9));
  for (const p of w.map.props) if (p.type === 'wreck') void p;
  addVehicle(w, 'hatchback', 'Hatchback', 24, 80, 0.1, r.range(2, 5)); addVehicle(w, 'estate', 'Estate car', 142, 76, 1.4, f()); addVehicle(w, 'van', 'Delivery van', 76, 69, -0.1, f()); addVehicle(w, 'pickup', 'Pickup', 34, 112, 1.2, f()).broken = r.chance(0.5);
  addVehicle(w, 'motorbike', 'Motorbike', 152, 55, 0.4, r.range(1, 4)); addVehicle(w, 'bicycle', 'Bicycle', 49, 60, 0.5, 0); addVehicle(w, 'bicycle', 'Bicycle', 164, 47, 2, 0); addVehicle(w, 'hatchback', 'Hatchback', 186, 80, 0.3, f()).broken = true;
  for (let i = 0; i < 5; i++) { const p = w.randomSpot(30); if (p) addAnimal(w, 'deer', p.x, p.y); } for (let i = 0; i < 9; i++) { const p = w.randomSpot(12); if (p) addAnimal(w, 'hare', p.x, p.y); }
  const barn = w.map.buildings.find((b) => b.kind === 'barn')!, d = w.path.nearestFree(barn.x + 10, barn.y - 6); if (d) addAnimal(w, 'dog', d.x, d.y);
  // The sawmill is already taken.
  const mill = w.map.buildings.find((b) => b.kind === 'warehouse')!; for (const z of w.zombies) if (dist(z, mill) < 18) { z.dead = true; z.deadT = 200; }
  w.camp = { name: 'The Sawmill', leader: '', building: mill.id, relation: r.range(-10, 15), met: false, robbed: 0, dealDay: 0, deals: [], raidDay: 0, stores: mill.containers.map((i) => w.map.containers[i]) }; for (const c of w.camp.stores) c.camp = true;
  for (let i = 0; i < 5; i++) settler(w, i === 4 ? 'kid' : undefined); addVehicle(w, 'pickup', 'Sawmill pickup', mill.x - 14, mill.y + 2, 0, 14, true); w.camp.leader = w.survivors.find((s) => s.faction === 'camp')!.name;
}
function settler(w: World, kid?: 'kid') {
  const b = w.map.buildings[w.camp!.building], p = w.path.nearestFree(b.x + w.rng.range(-8, 8), b.y + w.rng.range(-5, 5), 10) ?? b, s = w.addSurvivor(p.x, p.y, 'camp', kid ? { brave: 0.1 } : { brave: w.rng.range(0.5, 0.9) }, kid); s.met = true; s.post = { x: b.x, y: b.y }; s.group = -1; s.secret = null; if (kid) return s;
  s.melee = w.rng.pick(['axe', 'bat', 'spear'] as const); s.gun = w.rng.pick(['rifle', 'shotgun', 'pistol'] as const); s.bag.ammo = 40; return s;
}

export function eventTick(w: World, dt: number) {
  if (w.weather.t <= 0) {
    const k = w.rng.pick(['clear', 'clear', 'clear', 'rain', 'rain', 'fog', 'heat'] as const), next = k === w.weather.kind ? 'clear' : k; w.weather = { kind: next, t: DAY * w.rng.range(0.25, 0.6) };
    w.note({ clear: 'The sky clears.', rain: 'Rain. It drowns out the noise you make.', fog: 'Fog rolls in from the lake. You can barely see.', heat: 'A heatwave. Everyone will need more water.' }[next], next === 'clear' ? 'info' : 'bad');
  }
  herds(w, dt); rivals(w);
  if ((w.eventT -= dt) <= 0 && !w.prompts.length) { w.eventT = DAY * w.rng.range(0.35, 0.7); w.rng.pick([drop, drop, radio, radio, houseFire, child, child])(w); }
}

// ---------- hordes on the move ----------
export function newHerd(w: World, n: number) {
  const road = w.rng.pick(w.map.roads.filter((r) => r.kind === 'road')).pts, pts = (w.rng.chance(0.5) ? road : [...road].reverse()).filter((p) => p.x > 2 && p.y > 2 && p.x < W - 2 && p.y < H - 2); if (w.squad.some((s) => dist(s, pts[0]) < 30)) return null;
  const h = { id: w.nextId++, x: pts[0].x, y: pts[0].y, path: pts.slice(1), size: n }; w.herds.push(h); for (let i = 0; i < n; i++) { const p = w.path.nearestFree(h.x + w.rng.range(-5, 5), h.y + w.rng.range(-5, 5)); if (p) w.addZombie(p.x, p.y).herd = h.id; }
  w.note('A horde is crossing the valley. It is marked on the map. Loud noises may turn it.', 'bad', h); return h;
}
function herds(w: World, dt: number) {
  if ((w.herdT -= dt) <= 0) { w.herdT = DAY * w.rng.range(1.2, 2.4); if (w.herds.length < 2) newHerd(w, Math.min(18, 9 + w.day * 3, 9 + w.adults.length * 2)); }
  for (const h of w.herds) {
    const own = w.zombies.filter((z) => z.herd === h.id && !z.dead); h.size = own.length; const t = h.path[0]; if (t) { const d = dist(h, t), s = 0.85 * dt; if (d < s + 0.2) h.path.shift(); else { h.x += ((t.x - h.x) / d) * s; h.y += ((t.y - h.y) / d) * s; } }
    if (w.tickN % 60 === h.id % 60) for (const z of own) if (z.state !== 'chase' && dist(z, h) > 4) { z.state = 'search'; z.interest = { x: h.x + Math.sin(z.id) * 4, y: h.y + Math.cos(z.id * 1.7) * 4 }; }
    if (!h.path.length) { for (const z of own) { z.herd = 0; const edge = h.x < 4 || h.y < 4 || h.x > W - 4 || h.y > H - 4; if (edge && dist(z, h) < 14 && !w.visible.has(z.id)) { z.dead = true; z.deadT = 200; } } h.size = 0; }
  }
  w.herds = w.herds.filter((h) => h.size > 2);
}

// ---------- things that happen ----------
function openSpot(w: World, min: number, max: number): Pt | null { const c = w.squad[0]; for (let i = 0; i < 80 && c; i++) { const p = w.randomSpot(min); if (p && dist(p, c) < max) return p; } return null; }
export function drop(w: World) {
  const p = openSpot(w, 28, 90); if (!p) return; const c = w.drop(p, 'Supply drop', rollLoot(w.rng, 'drop')); c.items.push({ id: 'can', n: 3 }); w.mark(p.x, p.y, 'Supply drop', DAY * 0.8); w.note('A plane! A crate comes down by parachute. Everything in the valley heard it too.', 'good', p); w.noise(p.x, p.y, 48);
}
export function radio(w: World) {
  const locks = w.map.containers.filter((c) => c.lock && !c.searched && !w.keys.has(c.lock)), l = locks[0] && w.rng.pick(locks);
  if (l && w.rng.chance(0.6)) { const clue = w.map.containers.find((c) => c.clue === l.lock && !c.searched); if (clue) { const b = w.map.buildings[clue.building]; w.mark(b.x, b.y, 'Key somewhere here', DAY * 3); w.note(`A voice on the radio: "...left the key to the ${l.label.toLowerCase()} at ${b.name}, in the ${clue.label.toLowerCase()}..."`, 'good', b); return; } }
  const full = w.map.buildings.filter((b) => b.kind !== 'warehouse' && b.containers.filter((i) => !w.map.containers[i].searched).length > 2); if (full.length) { const b = w.rng.pick(full); store2(w, b.containers); w.mark(b.x, b.y, 'Supplies left here', DAY * 2); w.note(`A voice on the radio: "If anyone is left, we hid what we couldn't carry at ${b.name}."`, 'good', b); }
}
function store2(w: World, ids: number[]) { const c = w.map.containers[w.rng.pick(ids.filter((i) => !w.map.containers[i].searched && !w.map.containers[i].lock))]; c?.items.push({ id: 'can', n: 3 }, { id: 'water', n: 2 }, { id: 'ammo', n: 8 }); }
export function houseFire(w: World) { const far = w.map.buildings.filter((b) => b.id !== w.home && b.kind !== 'warehouse' && !w.burnt.has(b.id) && w.squad.every((s) => dist(s, b) > 25)); if (far.length) ignite(w, w.rng.pick(far).id); }
export function child(w: World) {
  if (w.squad.filter((s) => s.child).length >= 2) return; const a = w.adults[0]; if (!a) return; const p = w.path.nearestFree(a.x + 3, a.y + 2); if (!p) return; const k = w.addSurvivor(p.x, p.y, 'stranger', { brave: 0.15, loyal: 0.8, kind: 0.8 }, 'kid'); k.met = true; k.group = -k.id; k.stayT = DAY; k.food = 30; w.say(k, 'Hello?', 5);
  const feeling = (n: number) => { for (const s of w.adults) { s.morale = clamp(s.morale + n * (0.5 + s.traits.kind)); if (n < 0 && s.traits.kind > 0.5) s.trust = clamp(s.trust + n); } };
  w.ask({ title: `A child, alone`, text: `${k.name} steps out from behind a hedge with a backpack that is far too big. "Are you the good ones?"`, unit: k.id, choices: [
    { label: 'Take them in', tone: 'main', run: () => { k.faction = 'squad'; k.trust = 80; k.stayT = 1e9; feeling(10); w.note(`${k.name} joined the group.`, 'good', k); w.tell(k, 'was taken in by the group'); return `${k.name} takes the nearest hand.`; } },
    { label: 'Give food and send them to the Sawmill', run: () => { const s = w.adults.find((q) => count(w, q, 'can') + count(w, q, 'snack') > 0); if (s) spend(w, s, count(w, s, 'can') ? { can: 1 } : { snack: 1 }); if (w.camp && w.camp.relation > -50) w.camp.relation = clamp(w.camp.relation + 12, -100); k.stayT = 0; return s ? 'The Sawmill will look after them.' : 'You have nothing to give, but you point the way.'; } },
    { label: 'Say no', tone: 'bad', run: () => { k.stayT = 0; feeling(-14); return 'Nobody talks for a long time afterwards.'; } }], auto: () => kindly(w, 0.35) ? 0 : 1 });
}

// ---------- the Sawmill ----------
function rivals(w: World) {
  const c = w.camp; if (!c || w.tickN % 40) return; const folk = w.survivors.filter((s) => (s.faction === 'camp' || (s.faction === 'hostile' && s.group === -1)) && !s.dead);
  if (c.relation <= -100 && w.hour > 12 && w.hour < 13 && w.rng.chance(0.004)) { c.relation = -30; for (const s of folk) s.faction = 'camp'; w.note('The Sawmill is tired of fighting. There is peace, of a sort.', 'good'); }
  if (c.relation > -100 && folk.filter((s) => !s.child).length < 4 && w.hour > 7 && w.hour < 8 && w.rng.chance(0.05)) settler(w);
  if (c.dealDay !== w.day) { c.dealDay = w.day; const pool: [ItemId, number][] = [['can', 1], ['water', 1], ['plank', 1], ['scrap', 1], ['ammo', 6], ['pills', 1], ['bandage', 1], ['fuel', 1], ['seeds', 2], ['cloth', 2]], worth: Partial<Record<ItemId, number>> = { can: 3, water: 2, plank: 1.2, scrap: 1.5, ammo: 0.5, pills: 5, bandage: 3, fuel: 4, seeds: 1.5, cloth: 1 }; c.deals = []; while (c.deals.length < 3) { const a = w.rng.pick(pool)[0], [b, n] = w.rng.pick(pool); if (a === b) continue; c.deals.push({ give: a, gn: Math.max(1, Math.round((worth[b]! * n * (1.15 - c.relation / 400)) / worth[a]!)), get: b, n }); } }
  const base = w.home !== null ? w.map.buildings[w.home] : w.stash;
  if (w.hour > 23 && c.raidDay !== w.day && base) {
    c.raidDay = w.day; const guns = folk.filter((s) => !s.child && !s.downed);
    if (c.relation <= -50 && w.rng.chance(0.6)) { const party = guns.slice(0, Math.min(3, Math.max(1, guns.length - 1))); for (const s of party) { s.faction = 'hostile'; s.post = { x: base.x, y: base.y }; s.action = null; } if (party.length) w.note('Voices outside. The Sawmill has come for your supplies.', 'grim', base); }
    else if (c.relation > 45) { const help = guns.slice(0, 2); for (const s of help) { s.post = { x: base.x, y: base.y }; s.action = null; } if (help.length) w.note(`${help.map((s) => s.name).join(' and ')} from the Sawmill came to help you through the night.`, 'good', base); }
  }
  if (w.hour > 6 && w.hour < 7) { const b = w.map.buildings[c.building]; for (const s of folk) s.post = { x: b.x, y: b.y }; }
}
export function meetCamp(w: World, s: Survivor) {
  const c = w.camp; if (!c || s.faction !== 'camp') return; const r = c.relation, mood = r > 45 ? 'They treat you like neighbours.' : r > 5 ? 'They are friendly enough.' : r > -25 ? 'They keep a hand near their weapons.' : 'They would rather you left.', near = w.adults.filter((q) => dist(q, s) < 14).sort((a, b) => dist(a, s) - dist(b, s))[0];
  if (!near) { w.say(s, 'Come closer if you want to talk.'); return; } c.met = true; const again = () => meetCamp(w, s);
  const trade = c.deals.map((d) => ({ label: `Trade ${d.gn} ${ITEMS[d.give].name.toLowerCase()} for ${d.n} ${ITEMS[d.get].name.toLowerCase()}`, run: () => { const crew = w.adults.filter((q) => dist(q, s) < 20), sum = crew.reduce((n, q) => n + q.bag[d.give], 0); if (sum < d.gn) { again(); return `You only have ${sum} with you.`; } let left = d.gn; for (const q of crew) { const t = Math.min(left, q.bag[d.give]); q.bag[d.give] -= t; left -= t; } near.bag[d.get] += d.n; c.relation = clamp(c.relation + 4, -100); c.deals = c.deals.filter((x) => x !== d); again(); return 'A fair trade.'; } }));
  w.ask({ title: c.name, text: `${s.name === c.leader ? `${s.name} runs this place.` : `${s.name} waves you over.`} ${mood} "${r > 5 ? 'What can we do for you?' : 'Say what you want.'}"`, unit: s.id, choices: [...trade,
    { label: 'Give two food as a gift', run: () => { let n = 0; for (const q of w.adults) for (const i of ['can', 'snack', 'veg', 'raw', 'meal'] as ItemId[]) while (n < 2 && q.bag[i] > 0 && dist(q, s) < 20) { q.bag[i]--; n++; } if (n < 2) return 'You don\'t have two food with you.'; c.relation = clamp(c.relation + 18, -100); if (c.relation > 45) w.note('The Sawmill is your ally now. They may come when the nights are bad.', 'good', s); return 'That will be remembered.'; } },
    ...(r > 20 && w.map.containers.some((q) => q.lock && !w.keys.has(q.lock) && !q.searched) ? [{ label: 'Ask what they know about the area', run: () => { radio(w); return 'They tell you what they have heard.'; } }] : []),
    { label: 'Threaten them for supplies', tone: 'bad' as const, run: () => { c.relation -= 45; const n = w.adults.filter((q) => dist(q, s) < 16 && q.gun).length; if (n >= 3) { near.bag.can += 2; near.bag.ammo += 8; if (c.relation < -50) w.declareWar(); return 'They hand over some food and ammo, and will not forget it.'; } w.declareWar(); return 'They raise their guns.'; } },
    { label: 'Goodbye', tone: 'main' as const, run: () => undefined }], own: true, t: 90, auto: () => 99 });
}
export { FREE, idx, atCamp, stashed, store, unstash };
