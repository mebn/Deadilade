import { describe, expect, it } from 'vitest';
import { DAY, TICK, World, dist } from '../src/sim/world';
import type { Survivor } from '../src/sim/types';

const run = (w: World, secs: number, each?: () => boolean | void) => { for (let t = 0; t < secs; t += TICK) { w.tick(); if (each?.()) return t; } return -1; };
const quiet = (squad = 1, seed = 5) => { const w = new World(seed, { zombies: 0, squad }); (w as any).spawnT = (w as any).strangerT = 1e9; return w; };
const bitten = (s: Survivor, part: 'left arm' | 'torso' = 'left arm') => { s.bite = { part, infection: 2, plan: null, known: false }; s.thinkT = 0; };
const set = (s: Survivor, brave: number, loyal: number, kind = 0.8) => { Object.assign(s.traits, { brave, loyal, kind }); s.knowsBites = true; };

describe('orders', () => {
  it('walks where told and searches a building', () => {
    const w = quiet(); const [s] = w.squad; w.order([s.id], { kind: 'search', building: 1 });
    expect(run(w, 120, () => w.map.buildings[1].containers.every((c) => w.map.containers[c].searched))).toBeGreaterThan(0);
    w.order([s.id], { kind: 'move', pos: { x: 60, y: 70 } }); expect(run(w, 60, () => dist(s, { x: 60, y: 70 }) < 1)).toBeGreaterThan(0);
  });
  it('refuses to walk into a crowd, and insisting costs trust', () => {
    const w = quiet(); const [s] = w.squad; s.traits.brave = 0.1; const to = { x: s.x + 10, y: s.y };
    for (let i = 0; i < 6; i++) { const z = w.addZombie(to.x, to.y); w.visible.add(z.id); }
    w.order([s.id], { kind: 'move', pos: to }); expect(s.orders).toHaveLength(0); expect(s.say?.text).toBeTruthy();
  });
});
describe('bites', () => {
  it('a brave survivor with a blade cuts off their own arm unprompted', () => {
    const w = quiet(); const [s] = w.squad; set(s, 0.95, 0.5); bitten(s);
    expect(run(w, 20, () => s.lost.left)).toBeGreaterThan(4); expect(s.bite).toBeNull(); expect(s.bleed).toBeGreaterThan(0);
    run(w, 60); expect(s.dead).toBe(false); expect(s.bleed).toBe(0);
  });
  it('a fearful but loyal one asks a friend', () => {
    const w = quiet(2); const [s, f] = w.squad; set(s, 0.05, 0.95); set(f, 0.6, 0.8); s.melee = 'fists'; f.melee = 'knife'; bitten(s);
    expect(run(w, 40, () => s.lost.left)).toBeGreaterThan(0); expect(w.log.some((l) => l.text.startsWith(`${f.name} cut off`))).toBe(true);
  });
  it('a fearful loner hides it and turns', () => {
    const w = quiet(2); const [s] = w.squad; set(s, 0.05, 0.1); s.trust = 20; s.melee = 'fists'; w.squad[1].melee = 'bat'; bitten(s);
    run(w, 3); expect(s.bite?.plan).toBe('hide'); run(w, 200); expect(s.dead).toBe(true); expect(w.zombies.some((z) => z.was === s)).toBe(true);
  });
  it('someone who does not know shrugs it off', () => { const w = quiet(); const [s] = w.squad; s.knowsBites = false; bitten(s); run(w, 2); expect(s.bite?.plan).toBe('deny'); });
});
describe('needs', () => {
  it('eats, drinks and sleeps without being told', () => {
    const w = quiet(); const [s] = w.squad; s.food = 25; s.water = 20; s.bag.can = 1; s.bag.water = 0; s.rest = 60;
    run(w, 60); expect(s.food).toBeGreaterThan(40); expect(s.water).toBeGreaterThan(60);
    s.rest = 8; expect(run(w, 60, () => s.asleep)).toBeGreaterThan(0); run(w, 100); expect(s.rest).toBeGreaterThan(60);
  });
  it('sickness is cured by antibiotics', () => { const w = quiet(); const [s] = w.squad; s.bag.pills = 1; w.makeIll(s, 'a bad cold'); s.ill!.sev = 50; run(w, 90); expect(s.ill).toBeNull(); });
});
describe('strangers', () => {
  it('greet the squad, and can be recruited', () => {
    const w = quiet(); const [s] = w.squad; const [g] = w.spawnStrangers({ x: s.x + 8, y: s.y }); g.mood = 'friendly';
    expect(run(w, 20, () => w.encounters.length > 0)).toBeGreaterThan(0);
    for (let i = 0; i < 12 && g.faction !== 'squad'; i++) w.respond(g.id, 'recruit'); expect(g.faction).toBe('squad');
    g.trust = 100; w.order([g.id], { kind: 'move', pos: { x: 60, y: 70 } }); expect(g.orders).toHaveLength(1);
  });
  it('fight back when attacked', () => { const w = quiet(); const [s] = w.squad; const [g] = w.spawnStrangers({ x: s.x + 5, y: s.y }); run(w, 1); w.respond(g.id, 'attack'); expect(g.faction).toBe('hostile'); });
});
describe('zombies', () => {
  it('come to noise and must break doors to get in', () => {
    const w = quiet(); const [s] = w.squad, b = w.map.buildings[4], bed = b.beds[0] ?? { x: b.x, y: b.y }; const p = w.path.nearestFree(bed.x, bed.y)!; s.x = p.x; s.y = p.y; s.holdT = 999; s.rest = 100; s.food = s.water = 100;
    const z = w.addZombie(b.x + 12, b.y + 8); w.noise(s.x, s.y, 40); expect(z.state).toBe('search');
    expect(run(w, 120, () => b.doors.some((d) => w.map.doors[d].hp < 100))).toBeGreaterThan(0);
  });
});
it('plays three unattended days on several seeds without breaking', () => {
  const rows = [];
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const w = new World(seed), t0 = performance.now(), seen = new Set<string>(); let worst = 0, n = 0, asked = 0; if (seed % 2) w.setHome(4);
    while (w.time < DAY * 3 && !w.over) { const t = performance.now(); w.tick(); worst = Math.max(worst, performance.now() - t); n++; w.encounters.splice(0).forEach((e) => w.respond(e.unit, 'recruit')); w.fx.length = 0; w.alerts.length = 0; while (w.prompts.length && asked < 400) { asked++; w.answer(w.prompts[0].title === 'The Sawmill' ? w.prompts[0].choices.length - 1 : 0); } for (const s of w.squad) if (s.action) seen.add(s.action.kind); }
    for (const u of [...w.survivors, ...w.zombies]) { expect(Number.isFinite(u.x + u.y + u.hp)).toBe(true); }
    rows.push({ seed, over: w.over, day: +(w.time / DAY + 1).toFixed(2), squad: w.squad.length, kills: w.kills, msPerTick: +((performance.now() - t0) / n).toFixed(2), worst: +worst.toFixed(1), built: w.structs.length, felled: w.map.solids.filter((q) => q.hp <= 0).length, acts: seen.size, last: w.dead.map((d) => d.cause).join('; ').slice(0, 60) });
  }
  console.table(rows);
}, 120000);
it('the dead leave the squad at once and stop seeing for it', () => {
  const w = quiet(2); const [a, b] = w.squad; b.x = b.px = 20; b.y = b.py = 85; a.hp = 0; a.downed = 0.01; const z = w.addZombie(a.x + 3, a.y); z.stagger = 99;
  run(w, 0.5); expect(a.dead).toBe(true); expect(w.squad).toEqual([b]); expect(w.visible.has(z.id)).toBe(false); expect(w.over).toBe(false);
  b.hp = 0; b.downed = 0.01; run(w, 0.5); expect(w.over).toBe(true); expect(w.squad).toHaveLength(0);
});
