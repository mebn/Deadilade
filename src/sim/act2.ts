import { FOODS, ITEMS, MELEE, type ItemId } from './items';
import { BUILDS, atCamp, boardUp, canCraft, cook, count, craft, craftTime, finish, has, ignite, spend, stashed, stow, surplus, unstash } from './camp';
import { startProject } from './brain2';
import { VEHICLES, enter } from './vehicles';
import { damageSolid, mend, standBy, toolFor } from './solid';
import { bond, steal } from './social';
import { idx } from './map';
import { dist, type World } from './world';
import type { Action, BuildId, Survivor } from './types';

interface Kit { done: (orderToo?: boolean) => void; work: (secs: number) => boolean; speak: () => void }
const face = (s: Survivor, p: { x: number; y: number }) => { s.dir = Math.atan2(p.y - s.y, p.x - s.x); };

export function act2(w: World, s: Survivor, dt: number, a: Action, { done, work, speak }: Kit) {
  const u = w.survivor(a.unit), slow = w.arms(s) + (s.hook ? 0.7 : 0) < 1.6 ? 1.8 : 1, hands = slow * (s.morale < 25 ? 1.3 : 1) / (1 + w.level(s, 'build') * 0.12);
  switch (a.kind) {
    case 'goHome': speak(); if (w.goTo(s, a.pos!, 1.5, w.speed(s), dt)) done(); return;
    case 'watch': {
      if (!w.goTo(s, a.pos!, 0.5, w.speed(s), dt)) { speak(); return; } a.running = true; s.dir += Math.sin(w.time * 0.4 + s.id) * dt * 0.9; s.rest = Math.max(0, s.rest - dt * 0.03);
      if (s.rest < 30 && w.rng.chance(dt * 0.006 * (1.6 - s.traits.loyal))) { s.noddedOff = true; s.asleep = true; s.action = { kind: 'sleep', key: 'sleep:::', score: 0.6, why: '', order: false, t: 0, running: true }; return; }
      const foe = w.zombies.find((z) => !z.dead && z.state !== 'wander' && dist(z, s) < 14); if (foe && w.time > (a.t || 0)) { a.t = w.time + 25; w.say(s, 'They\'re coming! Wake up!', 4); for (const o of w.survivors) if (o.faction === 'squad' && o.asleep && dist(o, s) < 20) { o.asleep = false; o.action = null; } if (w.visible.has(foe.id)) w.note(`${s.name} raised the alarm.`, 'bad', foe); } return;
    }
    case 'sit': if (!w.goTo(s, a.pos!, 2.2, w.speed(s), dt)) return; face(s, a.pos!); a.running = true; return;
    case 'cook': { speak(); if (!w.goTo(s, a.pos!, 1.6, w.speed(s), dt)) return; face(s, a.pos!); if (work(9)) { const n = cook(w, s); if (n && w.night) w.nights.push(`${s.name} cooked ${n} hot meals.`); done(); } return; }
    case 'craft': { speak(); if (!a.recipe || !canCraft(w, s, a.recipe)) { w.say(s, 'I don\'t have what I need.'); return done(); } s.path = null; if (work(craftTime(w, s, a.recipe) * slow)) { craft(w, s, a.recipe); done(); } return; }
    case 'splint': speak(); s.path = null; if (work(4)) { w.use(s, 'splint'); done(); } return;
    case 'plan': startProject(w, s, a.recipe as unknown as BuildId, a.pos!); return done();
    case 'construct': {
      const t = w.structs.find((q) => q.id === a.target); if (!t || t.built) return done(); speak(); const b = BUILDS[t.kind as BuildId]; if (!w.goTo(s, t, 1.7, w.speed(s), dt) && dist(s, t) > 2.4) return; s.path = null; face(s, t);
      if (t.progress <= 0) { if (!has(w, s, b.need)) { w.say(s, 'We don\'t have the materials.'); return done(); } spend(w, s, b.need); } a.running = true; t.progress += dt / (b.secs * hands); if (w.tickN % 24 === 0) { w.noise(s.x, s.y, 9); s.swing = 0.25; } if (t.progress >= 1) { finish(w, t, s); done(); } return;
    }
    case 'board': { const d = w.map.doors[a.target!]; if (!d || d.boards > 2 || count(w, s, 'plank') < 1) return done(a.order && s.orders[0]?.kind !== 'board'); speak(); if (!w.goTo(s, { x: d.ax, y: d.ay }, 0.6, w.speed(s), dt)) return; s.path = null; face(s, d); if (w.tickN % 22 === 0) { s.swing = 0.25; w.noise(s.x, s.y, 8); } if (work(4.5 * hands)) { spend(w, s, { plank: 1 }); boardUp(w, d.id, s); done(a.order && s.orders[0]?.kind !== 'board'); } return; }
    case 'repair': { const j = { kind: a.item === 'plank' ? 'door' as const : 'solid' as const, id: a.target!, x: a.pos!.x, y: a.pos!.y }; speak(); if (count(w, s, 'plank') < 1) return done(); const at = j.kind === 'door' && w.map.doors[j.id].building >= 0 ? { x: w.map.doors[j.id].ax, y: w.map.doors[j.id].ay } : standBy(w, a.pos!, s); if (!w.goTo(s, at, 0.6, w.speed(s), dt)) { if (!s.path && s.pathT > 0.9) { w.unreachable.add(`${j.kind}${j.id}`); done(); } return; } s.path = null; face(s, a.pos!); if (w.tickN % 22 === 0) { s.swing = 0.25; w.noise(s.x, s.y, 8); } if (work(5 * hands)) { spend(w, s, { plank: 1 }); mend(w, j, s); done(a.order && s.orders[0]?.kind !== 'repair'); } return; }
    case 'chop': {
      const t = w.map.solids[a.target!]; if (!t || t.hp <= 0) return done(); const tool = toolFor(t); if (!tool || (tool === 'axe' && (s.melee !== 'axe' || !w.canUse(s, 'axe')))) { w.say(s, tool ? 'I need an axe for that.' : 'That won\'t budge.'); return done(); }
      speak(); if (!w.goTo(s, a.pos!, 0.5, w.speed(s), dt)) { if (!s.path && s.pathT > 0.9) done(); return; } face(s, t); a.running = true; if (s.cd > 0) return; s.cd = tool === 'axe' ? 1.05 : 1.2; s.swing = 0.35; s.rest = Math.max(0, s.rest - 0.12); w.noise(s.x, s.y, tool === 'axe' ? 13 : 8); w.fx.push({ type: 'debris', x: t.x, y: t.y, wood: t.mat === 'wood' });
      if (damageSolid(w, t.id, (tool === 'axe' ? 22 : 18) * (1 + w.level(s, 'build') * 0.12), s)) { w.train(s, 'build', 1); w.say(s, t.value ? `${t.value} ${ITEMS[t.mat === 'metal' ? 'scrap' : 'plank'].name.toLowerCase()}.` : 'Cleared.', 2); done(); } return;
    }
    case 'stow': { if (!w.stash) return done(); if (!w.goTo(s, { x: w.stash.ax, y: w.stash.ay }, 1, w.speed(s), dt)) return; if (surplus(s) > 0 && !work(1)) return; stow(w, s); return done(); }
    case 'fetch': { if (!w.stash || !a.item || stashed(w, a.item) < 1) return done(); speak(); if (!w.goTo(s, { x: w.stash.ax, y: w.stash.ay }, 1, w.speed(s), dt)) return; if (work(0.8)) { s.bag[a.item] += unstash(w, a.item, a.item === 'ammo' ? 12 : a.item === 'water' ? 2 : 1); done(); } return; }
    case 'steal': { if (!w.stash) return done(); if (!w.goTo(s, { x: w.stash.ax, y: w.stash.ay }, 1, w.speed(s) * 0.6, dt)) return; if (work(3)) { steal(w, s); done(); } return; }
    case 'harvest': { const t = w.structs.find((q) => q.id === a.target); if (!t) return done(); speak(); if (!w.goTo(s, t, 1.8, w.speed(s), dt)) return; face(s, t); if (!work(2.5)) return; if (t.kind === 'garden') { const n = 3 + (w.level(s, 'cook') > 1 ? 1 : 0); s.bag.veg += n; t.gone = true; w.note(`${s.name} picked ${n} vegetables.`, 'good', t); } else { const n = Math.min(2, Math.floor(t.amount)); t.amount -= n; s.water = Math.min(100, s.water + 40); s.bag.water += Math.max(0, n - 1); } return done(); }
    case 'douse': if (!w.burning) return done(); speak(); if (!w.goTo(s, a.pos!, 2.5, w.speed(s, true), dt)) return; a.running = true; w.burning.t += dt * 1.6; if (w.burning.t > 85) { w.note('The fire is out!', 'good', s); for (const q of w.squad) q.morale = Math.min(100, q.morale + 6); w.burning = null; } return;

    // --- people and feelings ---
    case 'mourn': speak(); if (!w.goTo(s, a.pos!, 1.1, w.speed(s), dt)) return; face(s, a.pos!); a.running = true; if (s.mourn && s.mourn.t < 8 && !w.structs.some((q) => dist(q, a.pos!) < 0.5)) { const body = w.survivors.find((q) => q.dead && q.name === s.mourn!.name); if (body) { body.deadT = 999; w.map.props.push({ type: 'grave', x: body.x, y: body.y, rot: 0, v: 1 }); w.rebuilt++; w.note(`${s.name} buried ${body.name}.`, 'grim', s); w.tell(s, `buried ${body.name}`); s.grief *= 0.55; } s.mourn = null; } return;
    case 'sulk': s.path = null; a.running = true; return;
    case 'console': { if (!u || (!u.mourn && u.sulkT <= 0)) return done(); speak(); if (!w.goTo(s, u, 1.2, w.speed(s), dt)) return; face(s, u); if (work(5)) { if (u.sulkT > 0) { u.sulkT = 0; u.morale = Math.min(100, u.morale + 12); } if (u.mourn) u.mourn.t = Math.min(u.mourn.t, 8.1); bond(s, u, 10); w.say(u, 'Okay. Okay, I\'m coming.'); done(); } return; }
    case 'patrol': if (w.goTo(s, a.pos!, 1.5, w.speed(s) * 0.6, dt)) done(); return;
    case 'raid': { if (!s.path) speak(); const target = w.stash && dist(w.stash, a.pos!) < 12 ? { x: w.stash.ax, y: w.stash.ay } : a.pos!; if (!w.goTo(s, target, 1.2, w.speed(s), dt)) return; if (!work(3)) return; let n = 0; for (const i of FOODS) while (n < 4 && unstash(w, i, 1)) n++; if (w.stash) w.nights.push(`Raiders took ${n} food.`); if (n) w.note(`${s.name} made off with ${n} of your food.`, 'bad', s); s.faction = 'stranger'; s.met = true; s.stayT = 0; s.group = -s.id; return done(); }

    // --- dogs, deer and fish ---
    case 'feedDog': { const d = w.dog; if (!d || d.tame) return done(); speak(); if (!w.goTo(s, d, 1.4, w.speed(s) * 0.7, dt)) return; face(s, d); if (!work(2)) return; const f = (['raw', 'stale', 'can', 'snack', 'meal'] as ItemId[]).find((i) => s.bag[i] > 0); if (!f) { w.say(s, 'I\'ve got nothing to give you. Sorry.'); return done(); } s.bag[f]--; d.tame = true; for (const q of w.squad) q.morale = Math.min(100, q.morale + 12); w.note(`${d.name} the dog has decided to stay with you.`, 'good', d); w.tell(s, `made friends with ${d.name} the dog`); return done(); }
    case 'saveDog': { const d = w.dog; if (!d || d.downed <= 0) return done(); speak(); if (!w.goTo(s, d, 1.1, w.speed(s, true), dt)) return; if (work(3)) { d.downed = 0; d.hp = 35; w.note(`${s.name} saved ${d.name}.`, 'good', d); w.tell(s, `saved ${d.name} the dog`); s.morale = Math.min(100, s.morale + 10); done(); } return; }
    case 'hunt': {
      const t = w.animals.find((q) => q.id === a.target); if (!t || t.dead) return done(); const gun = s.gun && s.bag.ammo > 0 && !w.holdFire && w.canUse(s, s.gun), range = gun ? (s.gun === 'rifle' ? 20 : 11) : 2, d = dist(s, t); a.t += dt; if (a.t > 60) { w.say(s, 'It\'s gone.'); return done(); }
      if (d > range || !w.sees(s, t, range + 1)) { w.goTo(s, t, range * 0.85, d < 24 && gun ? 1.9 : w.speed(s, !gun), dt); return; } s.path = null; face(s, t); if (s.cd > 0) return; s.cd = 1.2; s.swing = 0.2; let hit = w.rng.chance(gun ? 0.45 + s.traits.aim * 0.4 + w.level(s, 'shoot') * 0.06 : 0.5);
      if (gun) { s.bag.ammo--; w.noise(s.x, s.y, s.gun === 'rifle' ? 46 : 32); w.fx.push({ type: 'shot', gun: s.gun ?? undefined, miss: !hit, x: s.x, y: s.y, x2: t.x, y2: t.y }); } else if (s.melee === 'fists') hit = hit && t.species === 'hare';
      if (hit) { t.dead = true; t.t = 0; const n = t.species === 'deer' ? 5 : 1; s.bag.raw += n; w.train(s, 'shoot', 1); w.say(s, 'We eat tonight.'); w.note(`${s.name} brought down a ${t.species}. ${n} meat.`, 'good', t); done(); } return;
    }
    case 'fish': { speak(); if (!w.goTo(s, a.pos!, 0.8, w.speed(s), dt)) return; if (!work(11)) { a.running = true; return; } a.t = 0; if (w.rng.chance(0.42)) { s.bag.raw++; w.say(s, 'Got one!', 2); } else w.say(s, w.rng.pick(['Nothing yet.', 'Just weed.', 'Shh.']), 2); s.morale = Math.min(100, s.morale + 1); if (s.bag.raw >= 4) { w.say(s, 'That\'s plenty.'); done(); } return; }

    // --- noise, traps and fire ---
    case 'ring': { if (!w.goTo(s, a.pos!, 2, w.speed(s), dt)) return; if (work(2)) { w.sounders.push({ x: w.map.bell.x, y: w.map.bell.y, t: 14, delay: 0, r: 85, kind: 'bell', beat: 0 }); w.note(`${s.name} rings the church bell. The whole valley hears it.`, 'bad', s); done(); } return; }
    case 'carAlarm': { const c = w.map.containers[a.container!]; if (!c || c.rang) return done(); if (!w.goTo(s, { x: c.ax, y: c.ay }, 0.8, w.speed(s), dt)) return; if (work(1.2)) { c.rang = true; w.sounders.push({ x: c.x, y: c.y, t: 22, delay: 4, r: 36, kind: 'car', beat: 0 }); w.say(s, 'That should wake them up. Run!'); done(); } return; }
    case 'place': { if (!w.goTo(s, a.pos!, 1.2, w.speed(s), dt)) return; if (!work(2) || !a.item) return; s.bag[a.item]--; w.structs.push({ id: w.nextId++, kind: 'trap', x: a.pos!.x, y: a.pos!.y, rot: 0, built: true, progress: 1, door: -1, container: -1, t: 0, amount: 1, gone: false }); w.rebuilt++; return done(); }
    case 'throw': {
      const p = a.pos!; if (dist(s, p) > 13 || !w.sees(s, p, 14)) { if (w.goTo(s, p, 11, w.speed(s), dt)) return; return; } s.path = null; face(s, p); if (!work(0.5) || !a.item) return; s.bag[a.item]--; s.swing = 0.3;
      if (a.item === 'alarm') w.sounders.push({ x: p.x, y: p.y, t: 22, delay: 3, r: 34, kind: 'alarm', beat: 0 }); else { w.flames.push({ x: p.x, y: p.y, r: 2.6, t: 9 }); w.fx.push({ type: 'boom', x: p.x, y: p.y }); w.noise(p.x, p.y, 20); const b = w.map.buildings.find((q) => dist(q, p) < Math.max(q.w, q.h) / 2 + 2 && (w.map.inside[idx(p.x, p.y)] === q.id || w.rng.chance(0.35))); if (b && !['church', 'clinic', 'police'].includes(b.kind)) ignite(w, b.id); } return done();
    }

    // --- vehicles ---
    case 'enter': case 'refuel': case 'siphon': case 'fixCar': {
      const v = w.vehicles.find((q) => q.id === a.target); if (!v) return done(); if (!w.goTo(s, v, 2.3, w.speed(s), dt)) { if (!s.path && s.pathT > 0.9 && dist(s, v) > 3) done(); return; } s.path = null; face(s, v);
      if (a.kind === 'enter') { if (!work(0.5)) return; const m = enter(w, s, v); if (m) w.say(s, m); if (s.vehicle !== null) { s.orders.shift(); return; } return done(); }
      if (a.kind === 'fixCar') { if (!v.broken && v.hp > 95) { w.say(s, 'She runs fine.'); return done(); } if (!has(w, s, { scrap: 2 })) { w.say(s, 'I need two pieces of scrap.'); return done(); } if (!work(10 * hands)) return; spend(w, s, { scrap: 2 }); v.hp = Math.min(100, Math.max(v.hp, 0) + 70 + w.level(s, 'build') * 6); v.broken = false; w.train(s, 'build', 3); w.note(`${s.name} fixed the ${v.name.toLowerCase()}.`, 'good', v); return done(); }
      if (a.kind === 'refuel') { if (!v.tank || v.fuel > v.tank - 1) { w.say(s, 'It doesn\'t need any.'); return done(); } if (!has(w, s, { fuel: 1 })) { w.say(s, 'I need a fuel can.'); return done(); } if (!work(3)) return; spend(w, s, { fuel: 1 }); v.fuel = Math.min(v.tank, v.fuel + 5); return done(); }
      if (v.fuel < 2) { w.say(s, 'Bone dry.'); return done(); } if (!work(6)) return; v.fuel = Math.max(0, v.fuel - 5); s.bag.fuel++; return done(s.orders.length > 0);
    }
    case 'pump': { const p = w.pumps[a.target!]; if (!p) return done(); if (!w.goTo(s, p, 1.8, w.speed(s), dt)) return; face(s, p); if (p.litres < 3) { w.say(s, 'It\'s dry.'); return done(); } if (s.bag.fuel >= 3) { w.say(s, 'I can\'t carry more cans.'); return done(); } if (!work(3)) return; p.litres = Math.max(0, p.litres - 5); s.bag.fuel++; return done(); }
    default: return done();
  }
}
export { MELEE, VEHICLES, atCamp };
