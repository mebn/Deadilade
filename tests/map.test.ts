import { describe, expect, it } from 'vitest';
import { FREE, GW, flood, idx, makeMap } from '../src/sim/map';
import { Pathfinder } from '../src/sim/path';

describe('map', () => {
  for (const seed of [1, 7, 42, 999]) it(`every place and container can be reached (seed ${seed})`, () => {
    const m = makeMap(seed), seen = flood(m, m.spawn);
    const bad = m.containers.filter((c) => c.ax === c.x && c.ay === c.y || !seen[idx(c.ax, c.ay)]).map((c) => `${c.label} @ ${m.buildings[c.building]?.name ?? 'outdoors'}`);
    expect(bad).toEqual([]);
    for (const d of m.doors.filter((q) => q.kind === 'door')) expect(d.cells.length, `door of ${m.buildings[d.building].name}`).toBeGreaterThan(1);
    for (const b of m.buildings) for (const bed of b.beds) expect(seen[idx(bed.x, bed.y)], `bed in ${b.name}`).toBe(1);
    for (const d of m.doors.filter((q) => q.kind === 'door')) expect(d.cells.some((c) => seen[c]), `door ${d.id} ${m.buildings[d.building].name}`).toBe(true);
    expect(m.riverBanks.length).toBeGreaterThan(20);
  });
  it('houses are sealed when doors are shut', () => {
    const m = makeMap(3);
    // Flood from outside treating doors as walls must never get indoors.
    const shut = { ...m, grid: m.grid.map((v) => v === 3 ? 1 : v) }, seen = flood(shut, m.spawn);
    const leaks = new Set<string>();
    seen.forEach((v, i) => { if (v && m.inside[i] >= 0 && m.grid[i] === FREE) {
      // Cells on the outer skin of a rotated wall count as inside by centre; ignore those hugging it.
      const nb = [i - 1, i + 1, i - GW, i + GW, i - 2, i + 2, i - 2 * GW, i + 2 * GW];
      if (nb.every((j) => m.inside[j] === m.inside[i])) leaks.add(m.buildings[m.inside[i]].name);
    } });
    expect([...leaks]).toEqual([]);
  });
  it('finds a long route across the bridge quickly', () => {
    const m = makeMap(3), p = new Pathfinder(m), t = performance.now();
    expect(p.find(m.spawn.x, m.spawn.y, m.buildings.find((b) => b.kind === 'warehouse')!.x, m.buildings.find((b) => b.kind === 'warehouse')!.y, 1)).not.toBeNull();
    expect(performance.now() - t).toBeLessThan(150);
  });
});
