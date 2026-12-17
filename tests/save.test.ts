import { expect, it } from 'vitest';
import { World } from '../src/sim/world';
import { freeze, thaw } from '../src/save';

it('a saved village carries on exactly as it would have', () => {
  const a = new World(11); a.setHome(4); for (let i = 0; i < 9000; i++) a.tick(); a.prompts = [];
  const b = thaw(structuredClone(freeze(a))); expect(b.stash).toBe(b.map.containers.find((c) => c.id === a.stash?.id)); expect(b.byId.get(b.squad[0]?.id ?? -1)).toBe(b.squad[0]);
  for (let i = 0; i < 3000; i++) { a.tick(); b.tick(); } expect(b.survivors.map((s) => [s.name, s.x, s.hp])).toEqual(a.survivors.map((s) => [s.name, s.x, s.hp])); expect(b.zombies.length).toBe(a.zombies.length);
}, 60000);
