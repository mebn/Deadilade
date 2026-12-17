import type { Rng } from './rng';

export type ItemId = 'can' | 'snack' | 'stale' | 'water' | 'pills' | 'bandage' | 'ammo';
export type Melee = 'fists' | 'knife' | 'bat' | 'axe';
export type Gun = 'pistol' | 'shotgun' | 'rifle';
export type LootId = ItemId | Exclude<Melee, 'fists'> | Gun;
export type Bag = Record<ItemId, number>;

export const ITEMS: Record<ItemId, { name: string; icon: string; hint: string; weight: number }> = {
  can: { name: 'Canned food', icon: '🥫', hint: 'Filling and safe', weight: 1 },
  snack: { name: 'Snack', icon: '🍫', hint: 'A small bite', weight: 0.5 },
  stale: { name: 'Stale food', icon: '🥩', hint: 'Filling, but may make you sick', weight: 1 },
  water: { name: 'Clean water', icon: '💧', hint: 'Safe to drink', weight: 1 },
  pills: { name: 'Antibiotics', icon: '💊', hint: 'Cures sickness. Does not stop a bite', weight: 0.25 },
  bandage: { name: 'Bandage', icon: '🩹', hint: 'Stops bleeding and heals a little', weight: 0.25 },
  ammo: { name: 'Ammo', icon: '🔸', hint: 'Fits every gun', weight: 0.05 },
};
export const ITEM_IDS = Object.keys(ITEMS) as ItemId[];
export const CAPACITY = 14;

export const MELEE: Record<Melee, { name: string; dmg: number; cd: number; range: number; blade: boolean; twoHanded: boolean; rank: number }> = {
  fists: { name: 'Fists', dmg: 9, cd: 0.6, range: 1.1, blade: false, twoHanded: false, rank: 0 },
  knife: { name: 'Knife', dmg: 22, cd: 0.6, range: 1.2, blade: true, twoHanded: false, rank: 1 },
  bat: { name: 'Bat', dmg: 30, cd: 0.8, range: 1.5, blade: false, twoHanded: false, rank: 2 },
  axe: { name: 'Axe', dmg: 48, cd: 1.0, range: 1.5, blade: true, twoHanded: true, rank: 3 },
};
export const GUNS: Record<Gun, { name: string; dmg: number; cd: number; range: number; noise: number; twoHanded: boolean; rank: number }> = {
  pistol: { name: 'Pistol', dmg: 34, cd: 0.75, range: 14, noise: 30, twoHanded: false, rank: 1 },
  shotgun: { name: 'Shotgun', dmg: 85, cd: 1.4, range: 10, noise: 42, twoHanded: true, rank: 2 },
  rifle: { name: 'Rifle', dmg: 70, cd: 1.3, range: 26, noise: 46, twoHanded: true, rank: 3 },
};
export const isMelee = (id: string): id is Exclude<Melee, 'fists'> => id === 'knife' || id === 'bat' || id === 'axe';
export const isGun = (id: string): id is Gun => id in GUNS;
export const lootName = (id: LootId) => isMelee(id) ? MELEE[id].name : isGun(id) ? GUNS[id].name : ITEMS[id].name;

export const emptyBag = (): Bag => ({ can: 0, snack: 0, stale: 0, water: 0, pills: 0, bandage: 0, ammo: 0 });
export const bagWeight = (b: Bag) => ITEM_IDS.reduce((n, i) => n + b[i] * ITEMS[i].weight, 0);

export interface Stack { id: LootId; n: number }
type Entry = [LootId, weight: number, min: number, max: number];
const T = {
  kitchen: [['can', 5, 1, 2], ['snack', 4, 1, 2], ['stale', 4, 1, 2], ['water', 5, 1, 2], ['knife', 1.2, 1, 1]],
  home: [['snack', 3, 1, 1], ['bandage', 3, 1, 2], ['pills', 1.5, 1, 1], ['ammo', 1.5, 3, 6], ['bat', 1, 1, 1], ['water', 2, 1, 1], ['pistol', 0.35, 1, 1]],
  shop: [['can', 6, 1, 3], ['snack', 5, 1, 3], ['water', 6, 1, 3], ['stale', 2, 1, 2], ['bandage', 1, 1, 1]],
  medical: [['pills', 6, 1, 2], ['bandage', 7, 1, 3], ['water', 2, 1, 1]],
  guns: [['ammo', 7, 6, 14], ['pistol', 2.5, 1, 1], ['shotgun', 1.4, 1, 1], ['rifle', 1.1, 1, 1], ['bandage', 1, 1, 2]],
  work: [['axe', 2, 1, 1], ['bat', 1, 1, 1], ['ammo', 1, 3, 6], ['snack', 2, 1, 1], ['water', 2, 1, 2], ['bandage', 1, 1, 1], ['can', 1.5, 1, 1]],
  hunter: [['rifle', 1.2, 1, 1], ['ammo', 4, 4, 10], ['axe', 2, 1, 1], ['can', 3, 1, 2], ['knife', 1.5, 1, 1]],
} satisfies Record<string, Entry[]>;
export type LootTable = keyof typeof T;

export function rollLoot(rng: Rng, table: LootTable): Stack[] {
  const entries = T[table] as Entry[];
  const out: Stack[] = [];
  // About one container in five is empty; the rest hold one to three finds.
  const rolls = rng.chance(0.2) ? 0 : rng.pick([1, 1, 2, 2, 3]);
  const total = entries.reduce((n, e) => n + e[1], 0);
  for (let i = 0; i < rolls; i++) {
    let r = rng.next() * total;
    const e = entries.find((x) => (r -= x[1]) <= 0) ?? entries[0];
    const had = out.find((s) => s.id === e[0]);
    if (had) { if (!isMelee(e[0]) && !isGun(e[0])) had.n += rng.int(e[2], e[3]); }
    else out.push({ id: e[0], n: rng.int(e[2], e[3]) });
  }
  return out;
}
