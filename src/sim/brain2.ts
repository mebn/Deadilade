import { FOODS, MATERIALS, type ItemId, type RecipeId } from './items';
import { FREE, idx, type Pt, type Solid } from './map';
import { BUILDS, atCamp, canPlace, count, fireNear, foodInStash, has, ingredients, kitchen, openings, plan, stashed, surplus, weakest } from './camp';
import { VEHICLES } from './vehicles';
import { damaged, isTree, standBy } from './solid';
import { dist, type World } from './world';
import type { Action, ActionKind, BuildId, Order, Survivor } from './types';

export type Add = (kind: ActionKind, score: number, why: string, x?: Partial<Action>) => void;

/** Camp life, projects, grief, secrets and the wild: everything beyond staying alive this minute. */
export function campThoughts(w: World, s: Survivor, add: Add, mates: Survivor[], calm: boolean) {
  const t = s.traits, o = s.orders[0], squad = s.faction === 'squad', free = calm && !o;
  if (s.leg && !s.leg.splint && s.bag.splint) add('splint', 0.85 - s.danger, 'This will have to hold.', { item: 'splint' });
  if (s.mourn && calm && !s.child) add('mourn', 0.88, `I'm not leaving ${s.mourn.name}. Not yet.`, { pos: { x: s.mourn.x, y: s.mourn.y } });
  if (s.sulkT > 0 && calm) add('sulk', 1, '');
  if (s.revenge !== null) { const e = w.survivor(s.revenge); if (e && dist(e, s) < 22 && w.sees(s, e, 22)) { e.faction = e.faction === 'camp' || e.faction === 'stranger' ? 'hostile' : e.faction; add(s.gun && s.bag.ammo ? 'shoot' : 'melee', 1.15, `${e.name}. This is for what you did.`, { unit: e.id }); } else if (!e) s.revenge = null; }
  if (s.faction === 'camp') { const p = s.post; if (p && dist(p, s) > 11) add('patrol', 0.3, '', { pos: p }); else if (calm && w.rng.chance(0.12)) { const q = p && w.path.nearestFree(p.x + w.rng.range(-11, 11), p.y + w.rng.range(-9, 9)); if (q) add('patrol', 0.12, '', { pos: q }); } return; }
  if (s.faction === 'hostile') { const q = s.post ?? w.squad[0]; if (q && !s.threats.length) add('raid', 0.35, 'Find the food. Quick.', { pos: { x: q.x, y: q.y } }); return; }
  if (!squad) return;
  for (const m of mates) if ((m.mourn || m.sulkT > 0) && calm && dist(m, s) < 25 && (s.bonds[m.id] ?? 0) > -10 && !s.mourn && s.sulkT <= 0) add('console', 0.36 + t.kind * 0.35, `Come on, ${m.name}. I'm here.`, { unit: m.id });
  const dog = w.dog; if (dog?.tame && dog.downed > 0 && dist(dog, s) < 30) add('saveDog', 0.95 + t.kind * 0.3, `${dog.name}! No! I'm coming!`); else if (dog && !dog.tame && free && dist(dog, s) < 9 && FOODS.some((i) => s.bag[i] > 0)) add('feedDog', 0.3 + t.kind * 0.2, 'Hey, you. Are you hungry?');
  const base = w.home !== null ? w.map.buildings[w.home] : w.stash; if (!base) return;
  const indoors = w.home !== null && w.map.inside[idx(s.x, s.y)] === w.home, away = !indoors && dist(base, s) > (w.home !== null ? 3 : 8), night = w.night || w.hour >= 18;
  if (w.burning && w.burning.building === w.home && dist(base, s) < 30) add('douse', 0.7 + t.loyal * 0.3, 'Water! Get water on it!', { pos: door(w, w.home) });
  if (!free || s.holdT > 0) return;
  // --- evening and night at home ---
  if (night && away && s.role !== 'watch') add('goHome', 0.46, 'It\'s getting dark. I\'m heading home.', { pos: w.stash ? { x: w.stash.ax, y: w.stash.ay } : { x: base.x, y: base.y } });
  // Hurt people look after themselves: home, bed, and no heroics.
  if (s.hp < 55 && !indoors && w.home !== null && dist(base, s) < 120) add('goHome', 0.44 + (55 - s.hp) / 250, 'I need to rest up at home.', { pos: w.stash ? { x: w.stash.ax, y: w.stash.ay } : { x: base.x, y: base.y } });
  if (s.hp < 60 && indoors && s.bleed <= 0 && s.water > 25 && s.food > 15) add('sleep', 0.4 + (s.asleep ? 0.12 : 0), 'I\'ll lie down until it stops hurting.', { pos: w.bedFor(s) ?? undefined });
  if (s.child) return;
  if (s.role === 'watch' && night) { const tower = w.structs.find((q) => q.kind === 'tower' && q.built && dist(q, base) < 40); add('watch', s.rest < 8 ? 0.2 : 0.62, 'I\'ll take the watch.', { pos: tower ? { x: tower.x, y: tower.y } : w.home !== null ? door(w, w.home) : { x: base.x, y: base.y } }); }
  // Nothing to do out here by day either: go back and make the place better.
  if (!night && w.initiative && dist(base, s) > 16) add('goHome', 0.15, 'Nothing more here. I\'ll see what needs doing at home.', { pos: w.stash ? { x: w.stash.ax, y: w.stash.ay } : { x: base.x, y: base.y } });
  const near = dist(base, s) < 45; if (!near) return;
  if (w.stash && atCamp(w, s) && surplus(s) > 3) add('stow', 0.3, 'Putting this with the rest.');
  if (w.stash && s.food < 55 && !FOODS.some((i) => s.bag[i] > 0)) { const i = (['meal', 'can', 'snack', 'veg', 'stale'] as ItemId[]).find((k) => stashed(w, k) > 0); if (i) add('fetch', 0.4 + (1 - s.food / 100) ** 2 * 0.6, 'There\'s food at home.', { item: i }); }
  if (w.stash && s.water < 55 && !s.bag.water && stashed(w, 'water') > 0) add('fetch', 0.42 + (1 - s.water / 100) ** 2 * 0.6 + (s.water < 15 ? 0.5 : 0), 'I\'ll get some water from the supplies.', { item: 'water' });
  if (w.stash && s.bleed > 0.5 && !s.bag.bandage && stashed(w, 'bandage') > 0) add('fetch', 0.95, 'I need a bandage.', { item: 'bandage' });
  if (w.stash && s.gun && s.bag.ammo < 4 && stashed(w, 'ammo') > 0) add('fetch', 0.32, 'Out of rounds.', { item: 'ammo' });
  const barrel = w.structs.find((q) => q.kind === 'collector' && q.built && q.amount >= 2 && dist(q, s) < 40); if (barrel && s.water < 60 && !s.bag.water) add('harvest', 0.55, 'The rain barrel has water.', { target: barrel.id });
  const ripe = w.structs.find((q) => q.kind === 'garden' && q.built && q.t <= 0 && dist(q, s) < 45); if (ripe) add('harvest', 0.3, 'Look at that. Real vegetables.', { target: ripe.id });
  if ((s.role === 'cook' && night || foodInStash(w) > 2 && s.skills.cook > 10 && w.hour > 16) && ingredients(w, s).some((i) => i !== 'can' || s.role === 'cook') && kitchen(w, s) && stashed(w, 'meal') < w.squad.length * 2) add('cook', s.role === 'cook' ? 0.5 : 0.24, 'I\'ll make us something warm.', { pos: kitchen(w, s)! });
  if (s.secret === 'thief' && w.night && foodInStash(w) > 0 && s.thefts < w.day && mates.every((m) => m.asleep || dist(m, s) > 9) && s.food < 92) add('steal', 0.64 + t.greed * 0.1, '');
  // --- feeding the camp: what was in the houses runs out, the river and the woods do not ---
  if (w.initiative && !night && s.hp > 70 && s.rest > 35 && foodInStash(w) < w.squad.length * 3 && s.bag.raw < 4) {
    const short = foodInStash(w) < w.squad.length ? 0.12 : 0, others = mates.filter((m) => m.action?.kind === 'fish' || m.action?.kind === 'hunt').length;
    if (others < 2) { const a = s.gun && s.bag.ammo > 3 && w.canUse(s, s.gun) ? w.animals.filter((q) => !q.dead && q.species === 'deer' && dist(q, base) < 50 && dist(q, s) < 45).sort((p, q) => dist(p, s) - dist(q, s))[0] : undefined; if (a) add('hunt', 0.26 + short, 'There are deer about. We could eat properly.', { target: a.id });
      if (w.arms(s) > 0) { const bank = w.map.riverBanks.reduce<Pt | null>((b, p) => (!b || dist(p, base) < dist(b, base) ? p : b), null); if (bank && dist(bank, base) < 75) add('fish', 0.24 + short + (s.traits.brave < 0.5 ? 0.02 : 0), 'I\'ll see if anything is biting.', { pos: bank }); } }
  }
  // --- work: told to by role, or simply because it needs doing ---
  const keen = (s.role === 'build' ? 0.22 : 0) + w.level(s, 'build') * 0.025 + (t.loyal - 0.5) * 0.1 + (s.morale - 50) / 500 - (s.rest < 30 ? 0.15 : 0);
  if (w.arms(s) > 0 && (w.initiative || s.role === 'build')) {
    const site = w.structs.filter((q) => !q.built && dist(q, s) < 45 && has(w, s, q.progress > 0 ? {} : BUILDS[q.kind as BuildId].need) && !busy(w, s, 'construct', q.id)).sort((a, b) => dist(a, s) - dist(b, s))[0]; if (site) add('construct', 0.34 + keen, `I'll get started on the ${BUILDS[site.kind as BuildId].name.toLowerCase()}.`, { target: site.id });
    const fix = damaged(w, w.home, base).filter((j) => !busy(w, s, 'repair', j.id))[0]; if (fix && count(w, s, 'plank') > 0) add('repair', 0.36 + keen, 'That needs fixing before dark.', { target: fix.id, pos: { x: fix.x, y: fix.y }, item: fix.kind === 'door' ? 'plank' : 'scrap' });
    const weak = w.home !== null ? weakest(w, w.home) : undefined; if (weak && weak.boards < (s.role === 'build' ? 3 : 1) && count(w, s, 'plank') > 1 && (w.hour > 14 || night) && !busy(w, s, 'board', weak.id)) add('board', 0.3 + keen, weak.kind === 'door' ? 'Bracing the door.' : 'Those windows make me nervous.', { target: weak.id, pos: { x: weak.x, y: weak.y } });
    if (!night && s.hp > 65 && s.melee === 'axe' && w.canUse(s, 'axe') && count(w, s, 'plank') < 8 && s.rest > 35) { const tree = nearest(w, s, base, isTree); if (tree) add('chop', 0.25 + keen, 'We need wood. That one will do.', { target: tree.id, pos: standBy(w, tree, s) }); }
    if (!night && count(w, s, 'scrap') < 2 && s.rest > 40) { const junk = nearest(w, s, base, (q) => q.kind === 'wreck' || q.kind === 'barrel'); if (junk) add('chop', 0.19 + keen, 'There\'s good metal in that.', { target: junk.id, pos: standBy(w, junk, s) }); }
    if (w.projectT <= 0 && !night && s.rest > 40 && keen > -0.02) { const p = idea(w, s, base); if (p) add('plan', 0.29 + keen, '', { recipe: p.kind as unknown as RecipeId, pos: p.pos }); else w.projectT = 60; }
    if (count(w, s, 'bandage') < 1 && has(w, s, { cloth: 2 })) add('craft', 0.22, 'We\'re out of bandages. I can make some.', { recipe: 'bandage' }); const lame = [s, ...mates].find((m) => m.leg && !m.leg.splint); if (lame && !s.bag.splint && has(w, s, { plank: 1, cloth: 1 })) add('craft', 0.5 + t.kind * 0.2, `I'll make a splint for ${lame === s ? 'this leg' : lame.name}.`, { recipe: 'splint' });
  }
  if (night && s.role !== 'watch' && (w.hour > 21.5 || w.hour < 5) && s.rest < 92) add('sleep', 0.3 + (s.role === 'rest' ? 0.12 : 0), 'I\'m turning in.', { pos: w.bedFor(s) ?? undefined });
  const light = fireNear(w, base, 25); if (night && light && dist(light, s) > 2.5) add('sit', 0.2, '', { pos: { x: light.x, y: light.y }, target: light.id });
}
const busy = (w: World, s: Survivor, k: ActionKind, id: number) => w.survivors.some((o) => o !== s && o.action?.kind === k && o.action.target === id);
export function door(w: World, b: number): Pt { const h = w.map.buildings[b], d = w.map.doors[h.doors[0]], p = w.path.nearestFree(d.x + (h.x - d.x) * 0.28, d.y + (h.y - d.y) * 0.28, 4); return p ?? { x: h.x, y: h.y }; }
function nearest(w: World, s: Survivor, near: Pt, ok: (q: Solid) => boolean) { let best: Solid | null = null, bd = 34; for (const q of w.map.solids) if (ok(q) && q.hp > 0) { const d = dist(q, near) + dist(q, s) * 0.3; if (d < bd && !busy(w, s, 'chop', q.id)) { bd = d; best = q; } } return best; }

/** What would make this place better? People only plan useful things near home, off the road and clear of doors. */
export function idea(w: World, s: Survivor, base: Pt): { kind: BuildId; pos: Pt } | null {
  if (w.structs.some((q) => !q.built)) return null; const n = (k: BuildId) => w.structs.filter((q) => q.kind === k && dist(q, base) < 40).length, beds = w.home !== null ? w.map.buildings[w.home].beds.length : 0, want: BuildId[] = [];
  if (!n('collector')) want.push('collector'); if (stashed(w, 'seeds') + s.bag.seeds > 0 && n('garden') < 3) want.push('garden'); if (!n('campfire') && w.hour > 15) want.push('campfire'); if (n('bed') + beds < w.adults.length) want.push('bed'); if (n('spikes') < 4 && w.day > 1) want.push('spikes'); if (!n('workbench')) want.push('workbench'); if (!n('tower') && w.day > 2) want.push('tower');
  for (const kind of want) {
    if (!has(w, s, BUILDS[kind].need)) continue;
    for (let i = 0; i < 24; i++) { const a = w.rng.range(0, 6.28), r = w.rng.range(5, 13), p = { x: base.x + Math.cos(a) * r, y: base.y + Math.sin(a) * r }, c = idx(p.x, p.y); if (c < 0 || w.map.grid[c] !== FREE || w.nav.road[c] || (w.home !== null && openings(w, w.home).some((d) => d.kind === 'door' && dist(d, p) < (kind === 'spikes' ? 0 : 2.6))) || !canPlace(w, kind, p.x, p.y, 0)) continue; return { kind, pos: p }; }
  }
  return null;
}
export const startProject = (w: World, s: Survivor, kind: BuildId, p: Pt) => { w.projectT = 70; const t = plan(w, kind, p.x, p.y, Math.round(w.rng.range(0, 3)) * 0.79); if (t) { w.say(s, `I'm going to build ${kind === 'spikes' ? 'some' : 'a'} ${BUILDS[kind].name.toLowerCase()}.`, 4); w.note(`${s.name} is building ${kind === 'spikes' ? '' : 'a '}${BUILDS[kind].name.toLowerCase()}.`, 'info', t); } };

/** Turn a player's order into an action, or null when it is finished. */
export function fromOrder2(w: World, s: Survivor, o: Order): Partial<Action> | null {
  switch (o.kind) {
    case 'board': { const d = weakest(w, o.building); if (!d || count(w, s, 'plank') < 1) { if (d) w.say(s, 'I need planks for that.'); return null; } const i = openings(w, o.building).filter((q) => q.boards <= 2 && !busy(w, s, 'board', q.id)).sort((a, b) => a.boards - b.boards)[0] ?? d; return { kind: 'board', target: i.id, pos: { x: i.x, y: i.y } }; }
    case 'repair': { const j = damaged(w, o.building < 0 ? null : o.building, o.at, 3).filter((q) => !busy(w, s, 'repair', q.id))[0]; if (!j) return null; if (count(w, s, 'plank') < 1) { w.say(s, 'I need planks for that.'); return null; } return { kind: 'repair', target: j.id, pos: { x: j.x, y: j.y }, item: j.kind === 'door' ? 'plank' : 'scrap' }; }
    case 'harvest': return w.structs.some((t) => t.id === o.target) ? { kind: 'harvest', target: o.target } : null;
    case 'chop': { const q = w.map.solids[o.target]; return q && q.hp > 0 ? { kind: 'chop', target: q.id, pos: standBy(w, q, s) } : null; }
    case 'craft': return has(w, s, {}) ? { kind: 'craft', recipe: o.recipe } : null;
    case 'place': case 'throw': return s.bag[o.item] > 0 ? { kind: o.kind, item: o.item, pos: o.pos } : null;
    case 'ring': return { kind: 'ring', pos: w.map.bell }; case 'carAlarm': return { kind: 'carAlarm', container: o.container, pos: w.map.containers[o.container] };
    case 'fish': return { kind: 'fish', pos: o.pos }; case 'hunt': { const a = w.animals.find((q) => q.id === o.target); return a && !a.dead ? { kind: 'hunt', target: a.id } : null; } case 'feedDog': return w.dog && !w.dog.tame ? { kind: 'feedDog' } : null;
    case 'cook': { const p = kitchen(w, s); if (!p || !ingredients(w, s).length) { w.say(s, p ? 'There\'s nothing to cook.' : 'I need a fire to cook on.'); return null; } return { kind: 'cook', pos: p }; } case 'stow': return w.stash ? { kind: 'stow' } : null;
    case 'enter': case 'refuel': case 'siphon': case 'fixCar': return s.vehicle === null && w.vehicles.some((v) => v.id === o.target) ? { kind: o.kind, target: o.target } : null;
    case 'pump': return { kind: 'pump', target: o.target }; case 'construct': { const q = w.structs.find((x) => x.id === o.target); if (!q || q.built) return null; if (q.progress <= 0 && !has(w, s, BUILDS[q.kind as BuildId].need)) { w.say(s, 'We don\'t have the materials yet.'); return null; } return { kind: 'construct', target: q.id }; }
  }
  return null;
}
export { MATERIALS, VEHICLES };
