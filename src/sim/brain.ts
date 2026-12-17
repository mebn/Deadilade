import { GUNS, MELEE, type ItemId } from './items';
import { idx, type Container, type Pt } from './map';
import { dist, type World } from './world';
import { campThoughts, fromOrder2 } from './brain2';
import { foodInStash, stashed } from './camp';
import type { Action, ActionKind, Order, Survivor } from './types';

/**
 * A survivor's brain. Every third of a second each survivor lists what they could do, scores it with
 * their own traits, needs, fears and knowledge, and picks the best. Player orders are just one more
 * candidate with a big score, which is why a terrified survivor may ignore them.
 */
export const LABEL: Record<ActionKind, string> = {
  idle: 'Look around', move: 'Follow order', hold: 'Hold position', flee: 'Run away', melee: 'Fight up close', shoot: 'Shoot', loot: 'Search for supplies', eat: 'Eat', drink: 'Drink',
  drinkAt: 'Go and drink', sleep: 'Sleep', bandage: 'Stop the bleeding', pills: 'Take antibiotics', revive: 'Save a friend', share: 'Share supplies', regroup: 'Stay with the group',
  cutArm: 'Cut off own arm', askCut: 'Ask a friend to cut', cutFriend: 'Cut off friend\'s arm', hideBite: 'Hide the bite', denyBite: 'Shrug off the bite', lastStand: 'Last stand', leave: 'Leave the group', greet: 'Talk to survivors', depart: 'Move on',
  goHome: 'Get home before dark', watch: 'Keep watch', cook: 'Cook', board: 'Barricade', construct: 'Build', craft: 'Make something', mourn: 'Stay with the dead', sulk: 'Give up', console: 'Comfort a friend', bury: 'Bury the dead', place: 'Set a trap', throw: 'Throw', ring: 'Ring the bell', carAlarm: 'Set off an alarm', fish: 'Fish', hunt: 'Hunt', harvest: 'Harvest',
  douse: 'Fight the fire', saveDog: 'Save the dog', feedDog: 'Befriend the dog', patrol: 'Patrol', stow: 'Store supplies', fetch: 'Get supplies', sit: 'Sit by the fire', steal: 'Sneak some food', raid: 'Raid', enter: 'Get in', pump: 'Fill a fuel can', refuel: 'Refuel', siphon: 'Siphon fuel', fixCar: 'Repair the vehicle', splint: 'Splint the leg', chop: 'Chop wood', repair: 'Repair', plan: 'Start a project',
};
/** Things that take a decisive moment and should not be dropped because another score crept past. */
const COMMITTED = new Set<ActionKind>(['cutArm', 'askCut', 'cutFriend', 'revive', 'bandage', 'eat', 'drink', 'pills', 'construct', 'board', 'repair', 'cook', 'craft', 'chop', 'console']);

export function think(w: World, s: Survivor) {
  const c = candidates(w, s), cur = s.action;
  if (cur) {
    const same = c.find((a) => a.key === cur.key);
    if (same) same.score += COMMITTED.has(cur.kind) && cur.running ? 0.45 : 0.08;
  }
  c.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  s.thoughts = c.filter((a) => { const l = a.order ? 'Follow order' : LABEL[a.kind]; return !seen.has(l) && seen.add(l); }).slice(0, 4).map((a) => ({ label: a.order ? 'Follow order' : LABEL[a.kind], score: a.score }));
  const best = c[0];
  if (cur && cur.key === best.key) { cur.score = best.score; cur.why = best.why; cur.pos = best.pos ?? cur.pos; return; }
  // Say it out loud when the order loses to something else, so autonomy never looks like a bug.
  if (s.orders.length && !best.order && cur?.order && s.faction === 'squad' && best.why && !s.say) w.say(s, best.why);
  s.action = best; s.path = null; s.goal = null; s.stuck = 0; s.pathT = 0;
}

const low = (v: number) => (1 - v / 100) ** 2;

export function candidates(w: World, s: Survivor): Action[] {
  const out: Action[] = [], { traits: t, bag } = s;
  const add = (kind: ActionKind, score: number, why: string, x: Partial<Action> = {}) => { out.push({ kind, key: `${kind}:${x.unit ?? ''}:${x.container ?? ''}:${x.target ?? ''}:${x.order ? 'o' : ''}`, score, why, order: false, t: 0, running: false, ...x }); };
  const mates = w.survivors.filter((o) => o !== s && !o.dead && o.faction === s.faction && (s.faction === 'squad' || o.group === s.group));
  const near = s.threats[0], foe = near && w.byId.get(near.id), calm = s.danger < 0.12;
  campThoughts(w, s, add, mates, calm);
  const crowd = s.threats.filter((q) => q.d < 4.5).length, ammo = !!s.gun && bag.ammo > 0 && w.canUse(s, s.gun);
  const doomed = !!s.bite && s.knowsBites && (s.bite.infection > 55 || s.bite.part === 'torso' || s.bite.part === 'leg');

  add('idle', 0.05, '');

  // --- danger ---
  if (near && foe) {
    const weak = 1 - s.hp / s.max;
    let flee = (s.child ? 0.9 : 0) + s.danger * (1.15 - 0.65 * t.brave) + weak * s.danger * 0.6 + (s.panic ? 0.85 : 0);
    if (s.fleeT > 0) flee += 0.15;
    // With a wall behind you, running on the spot is how people die: fight a way out instead.
    const inside = w.map.inside[idx(s.x, s.y)] >= 0, cornered = near.d < 1.6 && w.arms(s) > 0 && !s.child && (inside || s.threats.filter((q) => q.d < 2.2).length > 2); if (cornered) flee -= 0.35;
    if (s.danger > 0.14) add('flee', flee, s.panic ? 'I have to get out!' : 'Too dangerous. Falling back!');
    const arm = MELEE[s.melee], reach = near.d < 1.8 ? 6 : 2.2 + t.brave * 4;
    if (near.d < reach && w.arms(s) > 0 && !s.child) {
      let m = 0.5 + 0.25 * t.brave + arm.rank * 0.05 - Math.max(0, crowd - 1) * 0.2 - weak * 0.3 - (s.panic ? 0.4 : 0);
      if (near.d < 1.5) m += 0.3; if (cornered) m += 0.45;
      // Somebody who runs slower than their hunter has nothing to lose by turning round.
      if (near.d < 1.2 && crowd > 2) m += 0.25;
      if (m > 0) add('melee', m, crowd > 1 ? 'I\'ll hold them off!' : 'I\'ve got this one.', { unit: near.id });
    }
    if (ammo) {
      const g = GUNS[s.gun!], target = s.threats.find((q) => q.d < g.range * 0.85);
      if (target && (!w.holdFire || s.faction !== 'squad' || target.d < 2.5 || s.danger > 0.9)) add('shoot', 0.72 + Math.min(0.35, s.danger * 0.3) - (s.panic ? 0.35 : 0) - (target.d > 11 && foe.kind === 'zombie' ? 0.45 : 0), 'Taking the shot.', { unit: target.id });
    }
    if (doomed && (t.brave + t.loyal) / 2 > 0.45 && near.d < 10 && w.arms(s) > 0) add('lastStand', 1.35, 'I\'m already dead. Go! I\'ll hold them!', { unit: near.id });
  }

  // --- wounds ---
  const bite = s.bite;
  if (s.bleed > 0.15) add('bandage', (bag.bandage ? 0.82 : 0.66) + Math.min(0.35, s.bleed * 0.12) - s.danger * 0.5 - (near && near.d < 3.5 ? 0.7 : 0), bag.bandage ? 'I\'m bleeding. Patching it up.' : 'Tearing up my shirt to stop the blood.');
  if (bite && s.faction !== 'zombie') {
    const onArm = bite.part.endsWith('arm'), scared = near && near.d < 6 ? 1 : s.danger > 0.35 ? 0.5 : 0, rush = bite.infection / 140;
    if (!s.knowsBites) { if (!bite.plan) add('denyBite', 0.9, 'Just a bite. I\'ve had worse.'); }
    else {
      if (onArm && bite.infection < 60 && s.stopT <= 0) {
        // Pulling back from a plan to hide it takes the infection getting visibly worse.
        const second = bite.plan === 'hide' ? 0.35 : 0, will = 0.45 + 0.6 * t.brave + rush - scared - second - (s.hp < 35 ? 0.2 : 0);
        if (w.hasBlade(s)) add('cutArm', will + 0.12, `The ${bite.part} has to go. Now.`);
        const friend = mates.filter((m) => w.hasBlade(m) && !m.downed && !m.asleep && dist(m, s) < 30).sort((a, b) => dist(a, s) - dist(b, s) - ((s.bonds[a.id] ?? 0) - (s.bonds[b.id] ?? 0)) * 0.1)[0];
        if (friend) add('askCut', 0.5 + 0.35 * t.loyal + (s.bonds[friend.id] ?? 0) / 250 + rush - scared - second, `${friend.name}, you have to cut it off!`, { unit: friend.id });
        if (!w.hasBlade(s) && !friend && !second) { const k = nearestLoot(w, s, 45); if (k) add('loot', 0.75, 'I need a blade. Quickly!', { container: k.id }); }
      }
      if (!bite.plan) add('hideBite', 0.3 + (1 - t.loyal) * 0.45 + (1 - t.brave) * 0.35 + (1 - s.trust / 100) * 0.2, 'It\'s... just a scratch. I\'m fine.');
      if (doomed && bite.infection > 70 && t.loyal > 0.5 && s.faction === 'squad') add('leave', 0.95, 'I can feel it. I won\'t do this to you.');
    }
  }
  if (s.request !== null) {
    const p = w.survivor(s.request);
    if (!p?.bite || dist(p, s) > 30) s.request = null;
    else if (w.hasBlade(s)) add('cutFriend', 0.75 + 0.3 * t.kind + (s.bonds[p.id] ?? 0) / 300 - s.danger * 0.5, `Hold still, ${p.name}. Look away.`, { unit: p.id });
  }
  for (const m of mates) if (m.downed && !s.child && dist(m, s) < 35) add('revive', 0.72 + 0.35 * t.loyal + (s.bonds[m.id] ?? 0) / 400 - s.danger * (0.75 - 0.5 * t.brave) - dist(m, s) * 0.006, `Hang on, ${m.name}!`, { unit: m.id });

  // --- body ---
  const food: ItemId | null = bag.can && s.food < 55 ? 'can' : bag.snack ? 'snack' : bag.can ? 'can' : bag.stale ? 'stale' : null, better: ItemId | null = bag.meal ? 'meal' : food ?? (bag.veg ? 'veg' : bag.raw && s.food < 12 ? 'raw' : null);
  if (better && s.food < 60 && s.danger < 0.5 && better !== food) add('eat', low(s.food) * 1.25 + (better === 'meal' ? 0.12 : -0.05), better === 'meal' ? 'Something warm. Finally.' : better === 'raw' ? 'I don\'t care any more. I\'m eating it.' : 'Crunchy.', { item: better });
  else if (food && s.food < 60 && s.danger < 0.5) { const bad = food === 'stale' ? 0.22 : 0; const v = low(s.food) * 1.25 - bad; if (v > 0.1) add('eat', v, food === 'stale' ? 'Smells off... but I\'m starving.' : 'I need to eat something.', { item: food }); }
  if (s.water < 60 && s.danger < 0.5) {
    if (bag.water) add('drink', low(s.water) * 1.3, 'I need some water.', { item: 'water' });
    else if (s.water < 42) {
      const well = w.map.well, bank = w.map.riverBanks.reduce<Pt | null>((b, p) => !b || dist(p, s) < dist(b, s) ? p : b, null), dw = dist(well, s), db = bank ? dist(bank, s) : 999;
      // The river is closer but dirty, so only the desperate or careless choose it over the well.
      const river = bank && db + 45 < dw; add('drinkAt', low(s.water) * 1.15 + (s.water < 12 ? 0.35 : w.hour > 15 && w.hour < 19 && s.water < 70 && s.danger < 0.1 ? 0.22 : 0), river ? 'The river will have to do.' : 'I\'m going to the well for water.', { pos: river ? bank! : well, dirty: !!river });
    }
  }
  if (s.ill && s.ill.sev > 25 && bag.pills && !s.ill.treated) add('pills', 0.6 + s.ill.sev / 300, 'I\'m burning up. Taking something for it.', { item: 'pills' });
  if (s.asleep ? s.rest < 98 : s.rest < 32) {
    if (s.danger < 0.2) add('sleep', s.asleep ? Math.max(0.55, low(s.rest)) : s.rest < 4 && s.water > 8 ? 1.3 : low(s.rest) * 1.05, s.rest < 4 ? 'I can\'t... keep my eyes open...' : 'I have to lie down.', { pos: bed(w, s) ?? undefined });
  }
  if (calm) for (const m of mates) {
    if (m.downed || dist(m, s) > 12 || (s.bonds[m.id] ?? 0) < -20) continue;
    const item: ItemId | null = m.food < 35 && !m.bag.can && !m.bag.snack && bag.can + bag.snack > 1 ? (bag.snack ? 'snack' : 'can') : m.water < 35 && !m.bag.water && bag.water > 1 ? 'water'
      : m.bleed > 0.8 && !m.bag.bandage && bag.bandage ? 'bandage' : m.ill && m.ill.sev > 35 && !m.ill.treated && !m.bag.pills && bag.pills && !s.ill ? 'pills' : m.gun && !m.bag.ammo && !s.gun && bag.ammo ? 'ammo' : null;
    if (item) add('share', 0.3 + 0.35 * t.kind - 0.15 * t.greed, `Here, ${m.name}. You need this more.`, { unit: m.id, item });
  }

  // --- what I was told ---
  const o = s.orders[0];
  if (o && s.faction === 'squad') { const a = fromOrder(w, s, o) ?? fromOrder2(w, s, o); if (a) add(a.kind!, 0.82 + s.trust * 0.0022 - (w.leader !== null && w.leader !== s.id ? 0.22 : 0) - (s.panic ? 0.5 : 0) - (s.rest < 8 ? 0.2 : 0), '', { ...a, order: true, key: `order:${JSON.stringify(o)}:${a.container ?? ''}` }); else { s.orders.shift(); s.holdT = 12; } }
  if (s.holdT > 0 && calm) add('hold', 0.22, '');

  // --- what I would like ---
  if (calm && !o) {
    const hungry = s.food < 40 && !bag.can && !bag.snack, dry = s.water < 40 && !bag.water, need = hungry || dry;
    const homeward = s.faction === 'squad' && w.stash && w.night, short = s.faction === 'squad' && w.initiative && w.home !== null && s.hp > 60 && s.rest > 45 && dist(w.map.buildings[w.home], s) < 45 && (stashed(w, 'plank') < 6 || foodInStash(w) < w.squad.length * 2), k = homeward && !need ? null : nearestLoot(w, s, s.faction === 'squad' ? (need ? 60 : short ? 40 : 13) : 70);
    if (k && s.faction !== 'camp' && !s.child && (need || s.hp > 55 || s.faction !== 'squad' || w.home === null)) add('loot', need ? 0.42 + 0.3 * low(Math.min(s.food, s.water)) : 0.12 + 0.14 * t.greed + (s.faction === 'squad' ? 0 : 0.1), hungry ? 'I\'m hungry. There must be food somewhere.' : dry ? 'We need water. I\'ll look around.' : 'Might be something useful in here.', { container: k.id });
    if (s.faction === 'squad' && mates.length) { const c = mates.reduce((b, m) => dist(m, s) < dist(b, s) ? m : b); if (dist(c, s) > 16 && s.holdT <= 0) add('regroup', 0.16 + (1 - t.brave) * 0.1, 'I don\'t like being out here alone.', { unit: c.id }); }
    if (s.faction === 'squad' && s.trust < 12 && !s.child) add('leave', 0.5, 'I\'m done taking orders from you.');
  }
  if (s.faction === 'stranger') {
    const p = w.squad.find((q) => !q.downed && dist(q, s) < 14 && w.sees(s, q, 14));
    if (p && !s.met && calm) add('greet', 0.7, s.mood === 'hostile' ? 'Hey there, friends...' : 'Hey! Don\'t shoot! I\'m alive!', { unit: p.id });
    if (s.stayT <= 0) add('depart', 0.35, 'Time to move on.');
  }
  return out;
}

function fromOrder(w: World, s: Survivor, o: Order): Partial<Action> | null {
  switch (o.kind) {
    case 'move': return { kind: 'move', pos: o.pos };
    case 'drinkAt': return { kind: 'drinkAt', pos: o.pos, dirty: o.dirty };
    case 'sleep': return s.rest > 97 ? null : { kind: 'sleep', pos: o.pos ?? bed(w, s) ?? undefined };
    case 'loot': return { kind: 'loot', container: o.container };
    case 'search': {
      const k = w.map.buildings[o.building].containers.map((i) => w.map.containers[i]).filter((c) => !c.stash && !(c.lock && !w.keys.has(c.lock)) && free(w, s, c)).sort((a, b) => dist(a, s) - dist(b, s))[0];
      return k ? { kind: 'loot', container: k.id } : null;
    }
    case 'attack': { const u = w.byId.get(o.unit); if (!u || u.dead || u.faction === 'squad') return null; const g = s.gun && s.bag.ammo > 0 && w.canUse(s, s.gun) && (!w.holdFire || u.kind === 'survivor'); return { kind: g ? 'shoot' : 'melee', unit: u.id }; }
    case 'revive': { const u = w.survivor(o.unit); return u?.downed ? { kind: 'revive', unit: u.id } : null; }
    default: return null;
  }
}

/** Not yet searched (or has something I want), and nobody else is on it. */
function free(w: World, s: Survivor, c: Container) {
  if (c.searched && !c.items.some((k) => w.wants(s, k))) return false;
  return !w.survivors.some((o) => o !== s && !o.dead && o.faction === s.faction && o.action?.kind === 'loot' && o.action.container === c.id);
}
function nearestLoot(w: World, s: Survivor, range: number): Container | null {
  let best: Container | null = null, bd = range; const here = w.map.inside[idx(s.x, s.y)];
  for (const c of w.map.containers) {
    if ((c.searched && !c.corpse) || c.stash || c.lock || (c.camp && s.faction === 'squad')) continue;
    const d = dist(c, s) + (c.building !== here ? 5 : 0);
    if (d < bd && (!c.searched || c.items.length) && free(w, s, c)) { bd = d; best = c; }
  }
  return best;
}
export function bed(w: World, s: Survivor): Pt | null {
  let best: Pt | null = null, bd = 45;
  for (const b of [...w.map.buildings.filter((q) => !w.burnt.has(q.id)), { beds: w.structs.filter((t) => t.kind === 'bed' && t.built) as Pt[], id: -1 }]) for (const p of b.beds) {
    const d = dist(p, s) - (w.home !== null && b.id === w.home ? 20 : 0); if (d < bd && !w.survivors.some((o) => o !== s && !o.dead && o.action?.kind === 'sleep' && o.action.pos && dist(o.action.pos, p) < 0.5)) { bd = d; best = p; }
  }
  return best;
}
