import { ITEMS, RECIPES, type ItemId } from '../sim/items';
import { BUILDS, foodInStash, has, ingredients, openings, priceOf } from '../sim/camp';
import { VEHICLES, status } from '../sim/vehicles';
import { damaged, doorMax, isTree, toolFor } from '../sim/solid';
import { dist, type World } from '../sim/world';
import type { BuildId, Survivor } from '../sim/types';
import type { Pick_ } from '../render/renderer';

/** The panel for whatever was clicked on the map: what it is, what shape it is in and what can be done with it. */
export interface Card { title: string; lines: string[]; bars?: [string, number, string][]; items?: { id: ItemId; n: number }[]; buttons: [string, string, boolean?, string?][] }
const pct = (v: number, m: number) => Math.max(0, Math.min(100, Math.round((v / m) * 100)));

export function describe(w: World, t: Pick_, sel: Survivor[]): Card | null {
  const any = sel.length > 0, axe = sel.some((s) => s.melee === 'axe' && w.canUse(s, 'axe')), can = (need: Partial<Record<ItemId, number>>) => sel.some((s) => has(w, s, need));
  switch (t.kind) {
    case 'building': {
      const b = w.map.buildings[t.id], open = openings(w, b.id), boards = open.filter((d) => d.boards > 0).length, broken = damaged(w, b.id).length, left = b.containers.filter((i) => !w.map.containers[i].searched).length, walls = w.map.solids.filter((s) => s.building === b.id && s.kind === 'wall'), hp = walls.reduce((n, s) => n + s.hp, 0) + open.reduce((n, d) => n + Math.max(0, d.hp), 0), max = walls.reduce((n, s) => n + s.max, 0) + open.reduce((n, d) => n + doorMax(d), 0), mine = w.home === b.id, burnt = w.burnt.has(b.id), stone = walls[0]?.mat === 'stone', near = w.squad.some((s) => dist(s, b) < 30);
      const c: Card = { title: b.name, lines: [burnt ? 'Burned out.' : `${stone ? 'Stone' : 'Wooden'} building${mine ? ', your home' : ''}.`, left ? `${left} place${left > 1 ? 's' : ''} left to search.` : 'Nothing left to search.', `${boards} of ${open.length} doors and windows boarded up.`], bars: [['Condition', pct(hp, max), 'hp']], buttons: [] };
      if (left) c.buttons.push(['search', 'Search it all', any]);
      if (!burnt && !mine) c.buttons.push(['home', 'Make this home', near, near ? '' : 'Someone has to be close by']);
      if (!burnt) c.buttons.push(['board', 'Barricade', any && can({ plank: 1 }), 'Needs planks']); if (broken && !burnt) c.buttons.push(['repair', 'Repair damage', any && can({ plank: 1 }), 'Needs planks']);
      if (!stone && !burnt) c.buttons.push(['breach', 'Chop through the wall', axe, 'Needs an axe']);
      if (mine) { c.buttons.push(['lamp', w.homeLit ? 'Put out the lamps' : 'Light the lamps', true, 'Light keeps spirits up at night, and can be seen from far away'], ['cook', 'Cook a meal', sel.some((s) => !s.child && ingredients(w, s).length > 0), 'Needs something to cook'], ['stow', 'Store supplies', any]); c.items = w.stash?.items.filter((k): k is { id: ItemId; n: number } => k.id in ITEMS) ?? []; c.lines.push(`${foodInStash(w)} food in the supplies.`); }
      if (b.kind === 'church') c.buttons.push(['ring', 'Ring the bell', any, 'Draws every one of the dead in the valley here']); return c;
    }
    case 'vehicle': {
      const v = t.v, d = VEHICLES[v.kind], st = status(v), inside = sel.filter((s) => s.vehicle === v.id), c: Card = { title: v.name, lines: [d.about + '.', `${st[0].toUpperCase()}${st.slice(1)}. ${v.riders.length} of ${v.seats} seats taken.`], bars: [['Condition', Math.max(0, Math.round(v.hp)), 'hp'], ...(v.tank ? [['Fuel', pct(v.fuel, v.tank), 'food'] as [string, number, string]] : [])], buttons: [] };
      if (inside.length) c.buttons.push(['getout', 'Get out', true], ['ram', 'Ram something', st === 'working', 'Drive straight into a wall, fence or door']); if (sel.some((s) => s.vehicle !== v.id)) c.buttons.push(['getin', 'Get in', st !== 'broken', 'It has to be repaired first']);
      if (v.broken || v.hp < 80) c.buttons.push(['fix', 'Repair', can({ scrap: 2 }), 'Needs 2 scrap metal']); if (v.tank) c.buttons.push(['refuel', 'Pour in fuel', can({ fuel: 1 }), 'Needs a fuel can'], ['siphon', 'Siphon fuel', any && v.fuel >= 2, 'Too little left in the tank']); return c;
    }
    case 'struct': {
      const q = w.structs.find((x) => x.id === t.id); if (!q) return null; if (q.kind === 'trap') return { title: 'Bear trap', lines: ['Holds the first of the dead to step in it.'], buttons: [['scrap', 'Remove', true]] };
      const b = BUILDS[q.kind as BuildId], d = q.door >= 0 ? w.map.doors[q.door] : null, c: Card = { title: b.name, lines: [b.hint + '.'], bars: [], buttons: [] };
      if (!q.built) { c.lines = [q.progress > 0 ? 'Half finished.' : `Planned. Needs ${priceOf(b.need)}.`]; c.bars = [['Progress', Math.round(q.progress * 100), 'food']]; c.buttons = [['construct', 'Build it', any && (q.progress > 0 || can(b.need)), `Needs ${priceOf(b.need)}`], ['scrap', 'Cancel', true]]; return c; }
      if (d) { c.bars = [['Condition', pct(d.hp, doorMax(d)), 'hp']]; if (d.hp < doorMax(d) * 0.95) c.buttons.push(['repairat', 'Repair', any && can({ plank: 1 }), 'Needs a plank']); }
      if (q.kind === 'garden') { c.lines = [q.t <= 0 ? 'Ripe.' : 'Still growing.']; if (q.t <= 0) c.buttons.push(['harvest', 'Pick the vegetables', any]); } if (q.kind === 'collector') { c.bars = [['Water', pct(q.amount, 8), 'water']]; c.buttons.push(['harvest', 'Drink and fill a bottle', any && q.amount >= 1]); } if (q.kind === 'campfire') { c.lines = [q.t > 120 ? 'Burning well.' : 'Burning low.']; c.buttons.push(['cook', 'Cook a meal', sel.some((s) => !s.child && ingredients(w, s).length > 0), 'Needs something to cook']); }
      if (q.kind === 'crate') { c.items = w.stash?.items.filter((k): k is { id: ItemId; n: number } => k.id in ITEMS) ?? []; c.buttons.push(['stow', 'Store supplies', any]); } else c.buttons.push(['scrap', 'Take it apart', true, 'Gives half the planks back']); return c;
    }
    case 'pump': { const p = w.pumps[t.id]; return { title: 'Fuel pump', lines: [p.litres > 1 ? `About ${Math.round(p.litres)} litres left.` : 'Dry.'], buttons: [['pump', sel.some((s) => s.vehicle !== null) ? 'Fill the tank' : 'Fill a fuel can', any && p.litres >= 3]] }; }
    case 'solid': { const s = w.map.solids[t.id]; if (s.hp <= 0) return null; const tool = toolFor(s), name = isTree(s) ? 'Tree' : s.kind === 'logs' ? 'Log pile' : s.kind[0].toUpperCase() + s.kind.slice(1); return { title: name, lines: [tool === null ? 'Too solid to break by hand.' : s.value ? `Worth ${s.value} ${s.mat === 'metal' ? 'scrap metal' : `plank${s.value > 1 ? 's' : ''}`}.` : 'Can be cleared away.'], bars: [['Condition', pct(s.hp, s.max), 'hp']], buttons: tool ? [['chop', isTree(s) ? 'Cut it down' : 'Take it apart', tool === 'axe' ? axe : any, 'Needs someone with an axe']] : [] }; }
    case 'river': return { title: 'Water', lines: ['Drinking it untreated may make people sick. A filter makes it safe.'], buttons: [['fish', 'Fish here', any], ['dirty', 'Drink', any]] };
    case 'container': { const c = w.map.containers[t.id]; return c.car && !c.rang ? { title: c.label, lines: ['Its alarm might still work.'], buttons: [['loot', 'Search', any && !c.searched], ['caralarm', 'Set off the alarm', any, 'Loud. Draws the dead here after a few seconds']] } : null; }
  }
  return null;
}
export const recipePrice = (r: keyof typeof RECIPES) => priceOf(RECIPES[r].need);
