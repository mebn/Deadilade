import type { Rng } from './rng';

export type ItemId = 'can' | 'snack' | 'stale' | 'meal' | 'veg' | 'raw' | 'water' | 'pills' | 'bandage' | 'splint' | 'ammo' | 'plank' | 'scrap' | 'cloth' | 'alcohol' | 'seeds' | 'filter' | 'molotov' | 'trap' | 'alarm' | 'fuel';
export type Melee = 'fists' | 'knife' | 'bat' | 'spear' | 'axe';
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
  meal: { name: 'Hot meal', icon: '🍲', hint: 'Very filling, and lifts the mood', weight: 1 },
  veg: { name: 'Vegetables', icon: '🥕', hint: 'Fine raw, better cooked', weight: 0.5 },
  raw: { name: 'Raw meat', icon: '🍖', hint: 'Cook it first, or risk getting sick', weight: 1 },
  splint: { name: 'Splint', icon: '🦯', hint: 'Lets a broken leg heal', weight: 0.5 },
  plank: { name: 'Planks', icon: '🪵', hint: 'For barricades, fires and crafting', weight: 0.75 },
  scrap: { name: 'Scrap metal', icon: '🔩', hint: 'For crafting', weight: 0.5 },
  cloth: { name: 'Cloth', icon: '🧵', hint: 'For crafting', weight: 0.25 },
  alcohol: { name: 'Strong alcohol', icon: '🍾', hint: 'For firebombs. Not for drinking', weight: 0.5 },
  seeds: { name: 'Seeds', icon: '🌱', hint: 'For a garden bed. Ready in about two days', weight: 0.1 },
  filter: { name: 'Water filter', icon: '🧪', hint: 'Carry it to drink river water safely', weight: 0.5 },
  molotov: { name: 'Molotov', icon: '🔥', hint: 'Throw it. Burns anyone, and houses too', weight: 0.75 },
  trap: { name: 'Bear trap', icon: '🪤', hint: 'Place on the ground. Holds one zombie', weight: 1 },
  fuel: { name: 'Fuel can', icon: '⛽', hint: 'Five litres for a car or motorbike', weight: 1.5 },
  alarm: { name: 'Alarm clock', icon: '⏰', hint: 'Throw it. Rings after a few seconds and draws the dead', weight: 0.5 },
};
export const ITEM_IDS = Object.keys(ITEMS) as ItemId[];
export const CAPACITY = 18;
export const MATERIALS: ItemId[] = ['plank', 'scrap', 'cloth', 'alcohol', 'seeds', 'fuel'];
export const FOODS: ItemId[] = ['meal', 'can', 'snack', 'veg', 'stale', 'raw'];
/** Things that are used by pointing at a spot on the ground. */
export const AIMED: ItemId[] = ['molotov', 'trap', 'alarm'];
export type RecipeId = 'bandage' | 'splint' | 'spear' | 'trap' | 'molotov' | 'filter' | 'alarm' | 'hook';
export const RECIPES: Record<RecipeId, { name: string; need: Partial<Record<ItemId, number>>; secs: number }> = {
  bandage: { name: 'Bandage', need: { cloth: 2 }, secs: 3 }, splint: { name: 'Splint', need: { plank: 1, cloth: 1 }, secs: 4 }, spear: { name: 'Spear', need: { plank: 1, scrap: 1 }, secs: 6 },
  trap: { name: 'Bear trap', need: { scrap: 3 }, secs: 7 }, molotov: { name: 'Molotov', need: { alcohol: 1, cloth: 1 }, secs: 3 }, filter: { name: 'Water filter', need: { cloth: 2, scrap: 1 }, secs: 6 },
  alarm: { name: 'Alarm clock', need: { scrap: 2 }, secs: 5 }, hook: { name: 'Hook hand', need: { scrap: 2, cloth: 1 }, secs: 8 },
};
export type SkillId = 'medic' | 'build' | 'shoot' | 'fight' | 'scavenge' | 'cook';
export const SKILLS: Record<SkillId, string> = { medic: 'Medicine', build: 'Building', shoot: 'Shooting', fight: 'Fighting', scavenge: 'Scavenging', cook: 'Cooking' };

export const MELEE: Record<Melee, { name: string; dmg: number; cd: number; range: number; blade: boolean; twoHanded: boolean; rank: number }> = {
  fists: { name: 'Fists', dmg: 9, cd: 0.6, range: 1.1, blade: false, twoHanded: false, rank: 0 },
  knife: { name: 'Knife', dmg: 22, cd: 0.6, range: 1.2, blade: true, twoHanded: false, rank: 1 },
  bat: { name: 'Bat', dmg: 30, cd: 0.8, range: 1.5, blade: false, twoHanded: false, rank: 2 },
  spear: { name: 'Spear', dmg: 38, cd: 0.9, range: 2.3, blade: false, twoHanded: true, rank: 2.5 },
  axe: { name: 'Axe', dmg: 48, cd: 1.0, range: 1.5, blade: true, twoHanded: true, rank: 3 },
};
export const GUNS: Record<Gun, { name: string; dmg: number; cd: number; range: number; noise: number; twoHanded: boolean; rank: number }> = {
  pistol: { name: 'Pistol', dmg: 34, cd: 0.75, range: 14, noise: 30, twoHanded: false, rank: 1 },
  shotgun: { name: 'Shotgun', dmg: 85, cd: 1.4, range: 10, noise: 42, twoHanded: true, rank: 2 },
  rifle: { name: 'Rifle', dmg: 70, cd: 1.3, range: 26, noise: 46, twoHanded: true, rank: 3 },
};
export const isMelee = (id: string): id is Exclude<Melee, 'fists'> => id !== 'fists' && id in MELEE;
export const isGun = (id: string): id is Gun => id in GUNS;
export const lootName = (id: LootId) => isMelee(id) ? MELEE[id].name : isGun(id) ? GUNS[id].name : ITEMS[id].name;

export const emptyBag = (): Bag => Object.fromEntries(ITEM_IDS.map((i) => [i, 0])) as Bag;
export const bagWeight = (b: Bag) => ITEM_IDS.reduce((n, i) => n + b[i] * ITEMS[i].weight, 0);

export interface Stack { id: LootId; n: number }
type Entry = [LootId, weight: number, min: number, max: number];
const T = {
  kitchen: [['can', 5, 1, 2], ['snack', 4, 1, 2], ['stale', 4, 1, 2], ['water', 5, 1, 2], ['knife', 1.2, 1, 1], ['alcohol', 1.2, 1, 1], ['cloth', 1, 1, 2]],
  home: [['snack', 3, 1, 1], ['bandage', 3, 1, 2], ['pills', 1.5, 1, 1], ['ammo', 1.5, 3, 6], ['bat', 1, 1, 1], ['water', 2, 1, 1], ['pistol', 0.35, 1, 1], ['cloth', 4, 1, 3], ['plank', 2, 1, 2], ['scrap', 1.5, 1, 2], ['seeds', 1.2, 1, 2], ['alarm', 1, 1, 1], ['alcohol', 0.8, 1, 1]],
  shop: [['can', 6, 1, 3], ['snack', 5, 1, 3], ['water', 6, 1, 3], ['stale', 2, 1, 2], ['bandage', 1, 1, 1], ['alcohol', 2, 1, 2], ['seeds', 1.5, 1, 2], ['cloth', 1, 1, 2]],
  medical: [['pills', 6, 1, 2], ['bandage', 7, 1, 3], ['water', 2, 1, 1], ['cloth', 2, 1, 2], ['splint', 1.5, 1, 1]],
  guns: [['ammo', 7, 6, 14], ['pistol', 2.5, 1, 1], ['shotgun', 1.4, 1, 1], ['rifle', 1.1, 1, 1], ['bandage', 1, 1, 2]],
  work: [['axe', 2, 1, 1], ['bat', 1, 1, 1], ['ammo', 1, 3, 6], ['snack', 2, 1, 1], ['water', 2, 1, 2], ['bandage', 1, 1, 1], ['can', 1.5, 1, 1], ['plank', 9, 2, 4], ['scrap', 6, 1, 3], ['trap', 1, 1, 1], ['fuel', 3, 1, 1]],
  hunter: [['rifle', 1.2, 1, 1], ['ammo', 4, 4, 10], ['axe', 2, 1, 1], ['can', 3, 1, 2], ['knife', 1.5, 1, 1], ['trap', 2.5, 1, 1], ['raw', 2, 1, 2]],
  bunker: [['can', 6, 3, 5], ['water', 5, 2, 4], ['ammo', 6, 12, 20], ['rifle', 3, 1, 1], ['shotgun', 2, 1, 1], ['pills', 4, 2, 3], ['bandage', 3, 2, 4]],
  drop: [['can', 6, 2, 4], ['water', 5, 2, 3], ['ammo', 5, 8, 14], ['pills', 3, 1, 2], ['bandage', 4, 2, 3], ['pistol', 1.5, 1, 1], ['rifle', 1, 1, 1]],
} satisfies Record<string, Entry[]>;
export type LootTable = keyof typeof T;

export function rollLoot(rng: Rng, table: LootTable): Stack[] {
  const entries = T[table] as Entry[];
  const out: Stack[] = [];
  // About one container in five is empty; the rest hold one to three finds.
  const rolls = table === 'bunker' || table === 'drop' ? 5 : rng.chance(0.16) ? 0 : rng.pick([1, 2, 2, 3, 3]);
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
