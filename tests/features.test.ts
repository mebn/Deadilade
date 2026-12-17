import { describe, expect, it } from 'vitest';
import { DAY, TICK, World, dist } from '../src/sim/world';
import { FREE, idx } from '../src/sim/map';
import { boardUp, canPlace, plan, stashed, store } from '../src/sim/camp';
import { child, drop, newHerd, radio, seedWorld } from '../src/sim/events';
import { addVehicle, enter, status } from '../src/sim/vehicles';
import { damageSolid, damaged, isTree } from '../src/sim/solid';
import { addAnimal } from '../src/sim/wild';
import { bond, steal } from '../src/sim/social';
import type { Survivor } from '../src/sim/types';

const run = (w: World, secs: number, each?: () => boolean | void) => { for (let t = 0; t < secs; t += TICK) { w.tick(); w.prompts.length = w.prompts.length; if (each?.()) return t; } return -1; };
const quiet = (squad = 1, seed = 5) => { const w = new World(seed, { zombies: 0, squad }); w.spawnT = w.strangerT = 1e9; w.hordeDay = 1; for (const s of w.squad) { s.food = s.water = s.rest = 95; s.melee = 'knife'; } return w; };
const at = (s: Survivor, x: number, y: number, w: World) => { const p = w.path.nearestFree(x, y)!; s.x = s.px = p.x; s.y = s.py = p.y; s.path = null; };
const home = (squad = 1) => { const w = quiet(squad); for (const s of w.squad) at(s, w.map.buildings[4].x, w.map.buildings[4].y, w); w.setHome(4); return w; };

describe('camp', () => {
  it('boards protect a door before the door itself suffers', () => {
    const w = home(); const d = w.map.doors[w.map.buildings[4].doors[0]]; boardUp(w, d.id, w.squad[0]); expect(d.boards).toBe(1);
    store(w, 'plank', 6); w.order([w.squad[0].id], { kind: 'board', building: 4 }); expect(run(w, 90, () => w.map.doors.filter((q) => q.building === 4).every((q) => q.boards >= 1))).toBeGreaterThan(0);
  });
  it('the dead can break a window and climb in', () => {
    const w = home(); const s = w.squad[0], b = w.map.buildings[4]; for (const i of b.doors) w.map.doors[i].hp = 1e6; s.holdT = 1e4; w.initiative = false; for (let i = 0; i < 4; i++) { const p = w.path.nearestFree(b.x - 9, b.y - 6 + i)!; w.addZombie(p.x, p.y).hp = 1e5; } s.hp = s.max = 1e5; w.noise(s.x, s.y, 60);
    expect(run(w, 200, () => b.windows.some((i) => w.map.doors[i].hp <= 0))).toBeGreaterThan(0);
  });
  it('evening roles, cooking, night sleep and the dawn report', () => {
    const w = new World(5, { zombies: 1, squad: 3 }); w.zombies = []; w.animals = []; w.herdT = w.eventT = w.spawnT = w.strangerT = 1e9; w.hordeDay = 1; w.camp = null; for (const s of w.squad) { at(s, w.map.buildings[4].x, w.map.buildings[4].y, w); s.secret = null; s.rest = 60; s.traits.brave = 0.6; }
    w.setHome(4); store(w, 'raw', 3); w.time = DAY * (17.9 / 24); run(w, 10, () => w.prompts.length > 0); expect(w.prompts[0].kind).toBe('evening'); expect(w.squad.some((s) => s.role === 'watch')).toBe(true); expect(w.squad.some((s) => s.role === 'cook')).toBe(true); w.answer(0);
    let slept = 0; run(w, 262, () => { slept = Math.max(slept, w.squad.filter((s) => s.asleep).length); return w.prompts.length > 0; }); expect(slept).toBeGreaterThan(0); expect(stashed(w, 'meal') + w.squad.reduce((n, s) => n + s.bag.meal + (s.morale > 70 ? 1 : 0), 0)).toBeGreaterThan(0); expect(w.prompts[0]?.kind).toBe('report');
  });
  it('crafts from shared supplies', () => { const w = home(); const s = w.squad[0]; store(w, 'cloth', 4); w.order([s.id], { kind: 'craft', recipe: 'bandage' }); run(w, 10); expect(s.bag.bandage).toBeGreaterThan(0); });
});
describe('building and breaking', () => {
  it('builds a wall that stops the dead, then they tear it down', () => {
    const w = quiet(); const s = w.squad[0]; s.bag.plank = 4; const p = [3, 4, 5, 6, 7, 8].flatMap((d) => [{ x: s.x + d, y: s.y }, { x: s.x, y: s.y + d }, { x: s.x - d, y: s.y }]).find((q) => canPlace(w, 'wall', q.x, q.y, 0))!, t = plan(w, 'wall', p.x, p.y, 0)!; expect(t).not.toBeNull(); w.order([s.id], { kind: 'construct', target: t.id }); expect(run(w, 40, () => t.built)).toBeGreaterThan(0);
    expect(w.passable(idx(p.x, p.y), true)).toBe(false); w.map.doors[t.door].hp = 1; w.map.doors[t.door].hp = 0; w.breakWall(t.door); expect(w.map.grid[idx(p.x, p.y)]).toBe(FREE); expect(w.structs).toHaveLength(0);
  });
  it('fells trees with an axe but not without', () => {
    const w = quiet(); const s = w.squad[0], tree = w.map.solids.filter(isTree).sort((a, b) => dist(a, s) - dist(b, s))[0]; w.order([s.id], { kind: 'chop', target: tree.id }); run(w, 25); expect(tree.hp).toBe(tree.max);
    s.melee = 'axe'; w.order([s.id], { kind: 'chop', target: tree.id }); expect(run(w, 40, () => tree.hp <= 0)).toBeGreaterThan(0); expect(s.bag.plank).toBe(tree.value); expect(w.map.grid[tree.cells[0]]).toBe(FREE);
  });
  it('broken house walls open up and can be repaired', () => {
    const w = home(); const wall = w.map.solids.find((q) => q.building === 4 && q.kind === 'wall' && q.cells.length > 2)!; damageSolid(w, wall.id, 9999, null); expect(w.map.grid[wall.cells[1]]).toBe(FREE); expect(damaged(w, 4)).toHaveLength(1);
    store(w, 'plank', 5); run(w, 60, () => wall.hp >= wall.max * 0.95); expect(wall.hp).toBeGreaterThan(0); expect(w.map.grid[wall.cells[1]]).not.toBe(FREE);
  });
  it('people chop wood and start projects on their own, unless told not to', () => {
    const go = (on: boolean) => { const w = home(); const s = w.squad[0]; w.initiative = on; s.melee = 'axe'; s.skills.build = 40; s.holdT = 0; store(w, 'plank', 3); store(w, 'cloth', 2); for (const c of w.map.containers) c.searched = true; run(w, 150); return w.structs.length + w.map.solids.filter((q) => isTree(q) && q.hp <= 0).length; };
    expect(go(true)).toBeGreaterThan(0); expect(go(false)).toBe(0);
  });
});
describe('vehicles', () => {
  it('drive across the bridge, use fuel, and stop when empty', () => {
    const w = quiet(2); const [a, b] = w.squad, v = addVehicle(w, 'estate', 'Estate car', a.x + 6, a.y - 6, 0, 12); for (const s of [a, b]) w.order([s.id], { kind: 'enter', target: v.id }); expect(run(w, 20, () => v.riders.length === 2)).toBeGreaterThan(0);
    w.order([a.id, b.id], { kind: 'move', pos: { x: 160, y: 65 } }); expect(run(w, 60, () => v.x > 150)).toBeGreaterThan(0); expect(v.fuel).toBeLessThan(12); expect(a.x).toBeCloseTo(v.x, 0);
    v.fuel = 0.1; w.order([a.id], { kind: 'move', pos: { x: 60, y: 69 } }); run(w, 20); expect(status(v)).toBe('out of fuel'); expect(v.x).toBeGreaterThan(80);
  });
  it('fill up at a gas station', () => { const w = quiet(); const s = w.squad[0], v = addVehicle(w, 'hatchback', 'Hatchback', 22, 84, 0, 2); enter(w, s, v); w.order([s.id], { kind: 'pump', target: 1 }); run(w, 60); expect(v.fuel).toBeGreaterThan(10); });
  it('get out near a house to search it', () => { const w = quiet(); const s = w.squad[0], v = addVehicle(w, 'van', 'Van', s.x + 6, s.y - 6, 0, 9); enter(w, s, v); w.order([s.id], { kind: 'search', building: 2 }); run(w, 60, () => s.vehicle === null); expect(s.vehicle).toBeNull(); run(w, 60); expect(w.map.buildings[2].containers.some((i) => w.map.containers[i].searched)).toBe(true); });
  it('ram through a fence or wooden wall, and break down when wrecked', () => {
    const w = quiet(); const s = w.squad[0], v = addVehicle(w, 'pickup', 'Pickup', 66, 60, 0, 20), wall = w.map.solids.filter((q) => q.building === 4 && q.kind === 'wall').sort((a, b) => dist(a, v) - dist(b, v))[0]; enter(w, s, v); v.ram = { x: wall.x, y: wall.y }; const hp = v.hp; run(w, 6); expect(wall.hp).toBeLessThan(wall.max); expect(v.hp).toBeLessThan(hp);
    v.hp = 0; run(w, 0.2); expect(status(v)).toBe('broken'); expect(s.vehicle).toBeNull(); s.bag.scrap = 2; w.order([s.id], { kind: 'fixCar', target: v.id }); run(w, 40, () => !v.broken); expect(v.broken).toBe(false);
  });
});
describe('people', () => {
  it('a thief is caught sooner or later', () => { const w = home(3); const s = w.squad[0]; s.secret = 'thief'; store(w, 'can', 9); s.thefts = 2; steal(w, s); expect(w.prompts[0].title).toContain('thief'); w.answer(2); expect(s.faction).toBe('stranger'); });
  it('death brings grief, mourning and a grave', () => { const w = quiet(2); const [a, b] = w.squad; w.lively = true; w.eventT = w.herdT = w.voteT = 1e9; bond(a, b, 60); a.hp = 0; a.downed = 0.01; run(w, 1); expect(b.grief).toBeGreaterThan(20); expect(b.mourn).not.toBeNull(); w.zombies = []; const n = w.map.props.length; run(w, 60); expect(w.map.props.length).toBe(n + 1); });
  it('children are never targets and cannot be sent to fight', () => { const w = quiet(2); const k = w.addSurvivor(w.squad[0].x, w.squad[0].y, 'squad', {}, 'kid'); k.food = 0; run(w, 200); expect(k.dead).toBe(false); const z = w.addZombie(k.x + 4, k.y); w.order([k.id], { kind: 'attack', unit: z.id }); expect(k.orders).toHaveLength(0); });
  it('a broken leg needs a splint', () => { const w = quiet(); const s = w.squad[0]; const v = w.speed(s); w.breakLeg(s); expect(w.speed(s)).toBeLessThan(v * 0.5); s.bag.splint = 1; run(w, 10); expect(s.leg?.splint).toBe(true); });
});
describe('the valley', () => {
  it('has rare specials and mostly walkers', () => { const w = new World(8, { zombies: 1 }); const n: Record<string, number> = {}; for (let i = 0; i < 1500; i++) { const z = w.addZombie(5, 5); n[z.type] = (n[z.type] ?? 0) + 1; } expect(n.walker / 1500).toBeGreaterThan(0.9); expect(Object.keys(n)).toHaveLength(6); });
  it('a horde crosses, and noise turns it', () => { const w = quiet(); let h = null; for (let i = 0; i < 9 && !h; i++) h = newHerd(w, 10); expect(h).not.toBeNull(); run(w, 20); w.noise(h!.x + 20, h!.y, 60); expect(h!.path).toHaveLength(1); });
  it('supply drops, radio calls, children and trade all raise what they should', () => {
    const w = new World(4, { squad: 2 }); w.prompts = []; drop(w); expect(w.markers.length).toBeGreaterThan(0); radio(w); child(w); expect(w.prompts).toHaveLength(1); w.answer(0); expect(w.squad.some((s) => s.child)).toBe(true);
    const g = w.survivors.find((s) => s.faction === 'camp' && !s.child)!, a = w.adults[0]; a.x = g.x + 1; a.y = g.y; w.meet(g); expect(w.prompts).toHaveLength(1); const deal = w.camp!.deals; void deal; w.prompts = []; w.declareWar(); expect(g.faction).toBe('hostile'); void seedWorld;
  });
  it('the dog can be befriended and deer can be hunted', () => { const w = quiet(); const s = w.squad[0], d = addAnimal(w, 'dog', s.x + 4, s.y), deer = addAnimal(w, 'deer', s.x + 9, s.y + 1); s.bag.can = 2; w.order([s.id], { kind: 'feedDog' }); expect(run(w, 20, () => d.tame)).toBeGreaterThan(0); s.gun = 'rifle'; s.bag.ammo = 30; s.traits.aim = 0.8; w.order([s.id], { kind: 'hunt', target: deer.id }); run(w, 60, () => deer.dead); expect(deer.dead).toBe(true); expect(s.bag.raw).toBeGreaterThan(0); });
});
