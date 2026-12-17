import { GUNS, ITEM_IDS, MELEE, type ItemId } from './items';
import { H, W, idx, type Pt } from './map';
import { DAY, dist, type World } from './world';
import { act2 } from './act2';
import type { Survivor, Unit } from './types';

/** Carry out the chosen action for one tick. */
export function act(w: World, s: Survivor, dt: number) {
  const a = s.action; if (!a) return;
  const u = a.unit !== undefined ? w.byId.get(a.unit) : undefined;
  const done = (orderToo = true) => { if (a.order && orderToo && s.orders.length) { s.orders.shift(); if (!s.orders.length) s.holdT = 15; } s.action = null; s.thinkT = 0; };
  /** Work on something for `secs`; true once finished. */
  const work = (secs: number) => { a.running = true; a.t += dt; return a.t >= secs; };
  const speak = () => { if (!a.said && a.why) { a.said = true; w.say(s, a.why); } };
  if (a.kind !== 'sleep') s.asleep = false;
  switch (a.kind) {
    case 'idle': case 'hold': if (w.rng.chance(dt * 0.25)) s.dir += w.rng.range(-0.9, 0.9); return;
    case 'move': if (w.goTo(s, a.pos!, 0.35, w.speed(s), dt)) done(); return;
    case 'flee': {
      speak(); s.fleeT = 1.5; a.t -= dt;
      if (a.t <= 0 || !a.pos) { a.pos = refuge(w, s); a.t = 1.1; }
      if (w.goTo(s, a.pos, 0.5, w.speed(s, true), dt)) a.t = 0;
      return;
    }
    case 'lastStand': case 'melee': {
      if (!u || u.dead) return done(); speak(); if (a.kind === 'lastStand') { s.fear = 0; s.panic = false; }
      const m = MELEE[s.melee], d = dist(s, u); if (w.arms(s) === 0) return done();
      if (d > m.range && !w.goTo(s, u, m.range * 0.9, w.speed(s, true), dt)) return;
      face(s, u);
      if (s.cd <= 0) {
        s.cd = m.cd * (w.arms(s) < 2 ? 1.3 : 1) * (s.rest < 15 ? 1.4 : 1); s.swing = 0.3; w.fx.push({ type: 'swing', x: s.x, y: s.y, dir: s.dir });
        if (w.rng.chance(0.82 - s.fear / 400)) { w.train(s, 'fight', 0.5); hit(w, s, u, m.dmg * w.rng.range(0.8, 1.25) * (1 + w.level(s, 'fight') * 0.1) * (s.hook && s.melee === 'fists' ? 2.6 : 1) * (s.revenge === u.id ? 1.4 : 1)); if (s.melee === 'bat' && u.kind === 'zombie' && !u.dead) { const k = 0.5 / Math.max(0.2, d); const p = w.path.nearestFree(u.x + (u.x - s.x) * k, u.y + (u.y - s.y) * k, 1); if (p && w.path.walkLine(u.x, u.y, p.x, p.y)) { u.x = p.x; u.y = p.y; } u.stagger = 0.8; } }
        w.noise(s.x, s.y, 5);
      }
      return;
    }
    case 'shoot': {
      if (!u || u.dead || !s.gun || s.bag.ammo <= 0) return done(!!u?.dead);
      const g = GUNS[s.gun], d = dist(s, u);
      if (d > g.range * 0.85 || !w.sees(s, u, g.range)) { w.goTo(s, u, g.range * 0.6, w.speed(s), dt); return; }
      s.path = null; face(s, u); speak(); a.t += dt;
      if (a.t < 0.35 || s.cd > 0) return;
      s.cd = g.cd * (w.arms(s) < 2 ? 1.5 : 1); s.swing = 0.18; s.bag.ammo--;
      const p = 0.5 + s.traits.aim * 0.5 - (d / g.range) * 0.4 + w.level(s, 'shoot') * 0.05 - s.fear / 350 - (s.ill ? 0.08 : 0) - w.dark * 0.1, ok = w.rng.chance(p);
      w.fx.push({ type: 'shot', gun: s.gun, miss: !ok, x: s.x, y: s.y, x2: u.x + (ok ? 0 : w.rng.range(-1.5, 1.5)), y2: u.y + (ok ? 0 : w.rng.range(-1.5, 1.5)) });
      w.train(s, 'shoot', 0.4); if (ok) hit(w, s, u, g.dmg * w.rng.range(0.85, 1.2));
      if (s.gun === 'shotgun') for (const z of w.zombies) if (z !== u && !z.dead && dist(z, u) < 1.6 && w.rng.chance(0.6)) hit(w, s, z, 45);
      w.noise(s.x, s.y, s.faction === 'camp' ? 12 : g.noise); return;
    }
    case 'loot': {
      const c = w.map.containers[a.container!]; if (!c) return done();
      if (!w.goTo(s, { x: c.ax, y: c.ay }, 0.6, w.speed(s), dt)) { if (!a.order && s.path && a.t === 0) speak(); return; }
      face(s, c); if (c.searched && !c.items.some((k) => w.wants(s, k))) return done();
      if (c.lock && !w.keys.has(c.lock)) { if (c.lock === 'bunker') { w.say(s, 'Locked tight. There must be a key somewhere.', 4); return done(); } if (w.tickN % 26 === 0) { w.noise(s.x, s.y, 26); s.swing = 0.3; } if (!work(16 / (1 + w.level(s, 'build') * 0.2))) return; w.keys.add(c.lock); a.t = 0; }
      if (!work((w.arms(s) === 2 || s.hook ? 1.7 : w.arms(s) === 1 ? 3 : 6) / (1 + w.level(s, 'scavenge') * 0.12))) return;
      const left = c.searched, got = w.take(s, c); w.noise(s.x, s.y, 4);
      w.say(s, got.length ? got.join(', ') : left ? 'Can\'t carry any more.' : w.rng.pick(['Empty.', 'Nothing.', 'Already picked clean.']), 2.2);
      // A building search stays ordered until every container is done.
      return done(s.orders[0]?.kind !== 'search');
    }
    case 'eat': case 'drink': case 'pills': speak(); s.path = null; if (work(a.kind === 'eat' ? 2.5 : 1.5)) { w.use(s, a.item!); done(); } return;
    case 'drinkAt': {
      speak(); if (!w.goTo(s, a.pos!, a.dirty ? 0.7 : 1.9, w.speed(s), dt)) return; face(s, a.pos!);
      if (work(3)) { s.water = 100; while ((!a.dirty || s.bag.filter) && s.bag.water < 2 && w.wants(s, { id: 'water', n: 1 })) s.bag.water++; if (a.dirty && !s.bag.filter && w.rng.chance(0.3)) w.makeIll(s, 'stomach flu'); done(); } return;
    }
    case 'sleep': {
      if (!s.asleep && a.pos && !w.goTo(s, a.pos, 0.45, w.speed(s), dt)) { speak(); return; }
      s.path = null; if (!s.asleep) { s.asleep = true; if (a.pos && (w.map.grid[idx(a.pos.x, a.pos.y)] !== 0)) a.pos = undefined; if (a.pos) { s.x = a.pos.x; s.y = a.pos.y; } } a.running = true; s.fear = Math.max(0, s.fear - dt * 4);
      if (s.rest > 97) { s.asleep = false; done(); } return;
    }
    case 'bandage': speak(); s.path = null; if (work(s.bag.bandage ? 2.2 : 6)) { if (s.bag.bandage) w.use(s, 'bandage'); else { s.bleed = 0; if (w.lively && w.rng.chance(0.2)) w.makeIll(s, 'an infected wound'); } done(); } return;
    case 'revive': {
      if (u?.kind !== 'survivor' || !u.downed) return done(); speak(); if (!w.goTo(s, u, 1, w.speed(s, true), dt)) return; face(s, u);
      if (work(3.4 - w.level(s, 'medic') * 0.4)) { w.train(s, 'medic', 3); w.tell(s, `saved ${u.name}'s life`); w.tell(u, `was saved by ${s.name}`); u.revenge = null; u.downed = 0; u.hp = 25 + w.level(s, 'medic') * 6; u.bleed = 0; u.fear = Math.min(u.fear, 40); u.bonds[s.id] = (u.bonds[s.id] ?? 0) + 35; s.bonds[u.id] = (s.bonds[u.id] ?? 0) + 10; w.say(u, `Thank you, ${s.name}.`); if (s.faction === 'squad') w.note(`${s.name} got ${u.name} back on their feet.`, 'good', u); done(); } return;
    }
    case 'share': { if (u?.kind !== 'survivor' || u.dead) return done(); if (!w.goTo(s, u, 1.3, w.speed(s), dt)) return; face(s, u); speak(); if (work(0.8)) { w.give(s, a.item as ItemId, u); done(); } return; }
    case 'regroup': if (!u || dist(s, u) < 5) return done(); speak(); w.goTo(s, u, 4, w.speed(s), dt); return;

    case 'cutArm': if (!s.bite) return done(); grim(w, s, `${s.name} is about to cut off their own ${s.bite.part}`, speak, a); s.path = null; if (work(5)) w.severed(s, null); return;
    case 'askCut': {
      if (!s.bite || u?.kind !== 'survivor' || u.dead) return done(); grim(w, s, `${s.name} is bitten and wants ${u.name} to cut off their ${s.bite.part}`, speak, a); u.request = s.id;
      a.t += dt; if (a.t > 14 && u.action?.kind !== 'cutFriend') { w.say(u, 'I... I can\'t do it.'); u.request = null; s.traits.brave = Math.min(1, s.traits.brave + 0.25); return done(); }
      w.goTo(s, u, 1.2, w.speed(s), dt); if (dist(s, u) < 2) a.running = true; return;
    }
    case 'cutFriend': { if (u?.kind !== 'survivor' || u.dead || !u.bite) { s.request = null; return done(); } if (!w.goTo(s, u, 1.1, w.speed(s, true), dt)) return; face(s, u); speak(); if (work(3.5)) { w.severed(u, s); s.request = null; done(); } return; }
    case 'hideBite': s.bite!.plan = 'hide'; speak(); return done();
    case 'denyBite': s.bite!.plan = 'deny'; s.bite!.known = true; speak(); if (s.faction === 'squad') w.note(`${s.name} was bitten on the ${s.bite!.part} and doesn't think it matters.`, 'bad', s); w.alert(s, `${s.name} was bitten on the ${s.bite!.part}`); return done();
    case 'leave': case 'depart': {
      speak(); if (a.kind === 'leave' && s.faction === 'squad' && !a.running) { a.running = true; w.note(s.bite ? `${s.name} walked off alone so they wouldn't turn among friends.` : `${s.name} has left the group.`, 'grim', s); s.faction = 'stranger'; s.met = true; s.stayT = 0; s.group = -s.id; s.orders = []; if (!w.adults.length) w.abandon(); return; }
      a.pos ??= [{ x: 1.5, y: s.y }, { x: W - 1.5, y: s.y }, { x: s.x, y: 1.5 }, { x: s.x, y: H - 1.5 }].sort((p, q) => dist(p, s) - dist(q, s))[0];
      if (w.goTo(s, a.pos, 2.5, w.speed(s), dt)) w.remove(s); return;
    }
    case 'greet': {
      if (u?.kind !== 'survivor') return done(); speak(); if (!w.goTo(s, u, 3.2, w.speed(s), dt)) return; face(s, u);
      for (const g of w.survivors) if (g.group === s.group) g.met = true;
      const pack = ITEM_IDS.filter((i) => s.bag[i]).length, hurt = s.hp < 60 || s.food < 45;
      w.encounters.push({ unit: s.id, text: s.mood === 'friendly' ? `"You're the first living people I've seen in days. I'm ${s.name}. I used to be a ${s.job}. Any room for one more?"` : s.mood === 'wary' ? `"That's close enough." ${s.name} looks ${hurt ? 'hungry and worn out' : 'tired but capable'}. "I don't want trouble. Do you?"` : `"Nice little group you've got." ${s.name} smiles a bit too widely and keeps glancing at your bags${pack > 2 ? ', though theirs is full' : ''}.` });
      s.stayT = Math.min(s.stayT, DAY); return done();
    }
    default: return act2(w, s, dt, a, { done, work, speak });
  }
}

function grim(w: World, s: Survivor, text: string, speak: () => void, a: { said?: boolean }) {
  if (!a.said) { speak(); if (s.bite) s.bite.known = true; w.alert(s, text); if (s.faction === 'squad') w.note(`${text}.`, 'grim', s); }
}
const face = (s: Survivor, p: Pt) => { s.dir = Math.atan2(p.y - s.y, p.x - s.x); };
function hit(w: World, s: Survivor, u: Unit, dmg: number) {
  if (u.kind === 'survivor') { w.hurt(u, dmg * 0.5, s); if (!u.downed) u.bleed = Math.max(u.bleed, 0.8); } else w.hurt(u, dmg, s);
}
/** Pick somewhere to run: away from every known threat, reachable, and preferably near friends. */
function refuge(w: World, s: Survivor): Pt {
  let best: Pt = { x: s.x, y: s.y }, top = -Infinity; const foes = s.threats.map((t) => w.byId.get(t.id)).filter((u): u is Unit => !!u);
  const home = s.faction === 'squad' && w.home !== null ? w.map.buildings[w.home] : null, pal = w.survivors.find((o) => o !== s && o.faction === s.faction && !o.dead && !o.downed && dist(o, s) < 25);
  for (let i = 0; i < 16; i++) for (const r of [5, 11]) {
    const p = { x: s.x + Math.cos((i / 8) * Math.PI) * r, y: s.y + Math.sin((i / 8) * Math.PI) * r };
    if (p.x < 2 || p.y < 2 || p.x > W - 2 || p.y > H - 2) continue;
    const q = w.path.nearestFree(p.x, p.y, 2); if (!q) continue;
    let v = w.path.walkLine(s.x, s.y, q.x, q.y) ? 3 : -2;
    for (const f of foes) { v += Math.min(14, dist(f, q)) / Math.sqrt(foes.length); const t = ((f.x - s.x) * (q.x - s.x) + (f.y - s.y) * (q.y - s.y)) / (dist(q, s) * Math.max(0.1, dist(f, s))); if (t > 0.5) v -= 14 * t / Math.max(1, dist(f, s)); }
    if (pal) v -= dist(pal, q) * 0.12;
    if (home && dist(home, s) < 50) v -= dist(home, q) * 0.15;
    if (v > top) { top = v; best = q; }
  }
  return best;
}
