import { expect, it } from 'vitest';
import { DAY, World } from '../src/sim/world';

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const DAYS = Number(env.DAYS ?? 10), SEEDS = (env.SEEDS ?? '1,2').split(',').map(Number);
/** Nobody touches anything. The village must never stop, and must not turn into a mass grave either. */
it('a village keeps living for weeks without a player', () => {
  const rows: object[] = [];
  for (const seed of SEEDS) {
    const w = new World(seed); let pop = 0, n = 0, empty = 0, t = performance.now(), last = 0; const joined = () => w.log.filter((l) => l.text.endsWith('joined the group.')).length, causes: Record<string, number> = {};
    while (w.time < DAY * DAYS) { w.tick(); w.fx.length = 0; w.alerts.length = 0; if (w.tickN % 200 === 0) { pop += w.squad.length; n++; if (w.over) empty++; } if (w.tickN === Math.floor((DAY * (DAYS - 1)) / 0.05)) { last = performance.now(); } }
    const now = performance.now(); for (const d of w.dead) if (d.bonds) causes[d.cause] = (causes[d.cause] ?? 0) + 1;
    rows.push({ seed, groups: w.generation, now: w.squad.length, avg: +(pop / n).toFixed(1), empty: `${Math.round((empty / n) * 100)}%`, dead: w.dead.filter((d) => d.faction === 'squad').length, joined: joined(), kills: w.kills, built: w.structs.length, felled: w.map.solids.filter((s) => s.hp <= 0).length, zeds: w.zombies.length, boxes: w.map.containers.length, ms: +((now - t) / w.tickN).toFixed(2), msEnd: +((now - last) / (DAY / 0.05)).toFixed(2), causes: Object.entries(causes).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, k]) => `${k} ${c}`).join('; ') });
    expect(w.encounters.length + w.prompts.length).toBeLessThan(4); expect(w.day).toBeGreaterThanOrEqual(DAYS); expect(empty / n).toBeLessThan(0.5);
  }
  console.table(rows);
}, 900000);
