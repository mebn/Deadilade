import { Rng } from './rng';
import { rollLoot, type LootTable, type Stack } from './items';

/** World units are metres. The nav grid is half-metre cells so buildings can sit at any angle. */
export const W = 190, H = 140, CELL = 0.5;
export const GW = W / CELL, GH = H / CELL;
export const FREE = 0, WALL = 1, LOW = 2, DOOR = 3, WINDOW = 4; // WALL blocks sight, LOW and WINDOW do not

export interface Pt { x: number; y: number }
export type Furn = 'fridge' | 'cupboard' | 'shelf' | 'bed' | 'wardrobe' | 'table' | 'sofa' | 'crate' | 'medcab' | 'locker' | 'counter' | 'pew' | 'hay' | 'altar' | 'machine';
export interface Furniture { type: Furn; x: number; y: number; w: number; h: number; rot: number; building: number; container: number }
export interface Container { id: number; label: string; x: number; y: number; ax: number; ay: number; items: Stack[]; searched: boolean; building: number; corpse: boolean; stash?: boolean; camp?: boolean; car?: boolean; rang?: boolean; lock?: Lock; clue?: Lock }
/** Places that need a key or code, or a noisy break-in. */
export type Lock = 'armoury' | 'basement' | 'bunker';
export interface Door { id: number; x: number; y: number; building: number; kind: 'door' | 'window' | 'wall' | 'gate'; cells: number[]; hp: number; boards: number; openT: number; ax: number; ay: number; dx: number; dy: number; len: number }
/** Anything solid that can be damaged, felled, rammed or repaired. Doors and windows keep their own health. */
export interface Solid { id: number; kind: PropType | 'wall'; mat: 'wood' | 'stone' | 'metal' | 'plant'; x: number; y: number; hp: number; max: number; cells: number[]; prop: number; building: number; value: number }
export interface WallPiece { solid: number; x1: number; y1: number; x2: number; y2: number; kind: 'wall' | 'window' }
export type Kind = 'house' | 'church' | 'shop' | 'clinic' | 'gas' | 'barn' | 'school' | 'police' | 'warehouse' | 'office' | 'cabin' | 'hunter';
export interface Opening { x: number; y: number; len: number; kind: 'door' | 'window' | 'gap' }
export interface Building { id: number; name: string; kind: Kind; x: number; y: number; w: number; h: number; rot: number; openings: Opening[]; pieces: WallPiece[]; doors: number[]; windows: number[]; containers: number[]; beds: Pt[]; roof: string; wall: string; height: number }
export type PropType = 'pine' | 'bare' | 'fence' | 'hedgehog' | 'barrel' | 'crate' | 'wreck' | 'tank' | 'logs' | 'hay' | 'grave' | 'pole' | 'well' | 'tent' | 'campfire' | 'pump' | 'rock' | 'bush' | 'hatch';
export interface Prop { type: PropType; x: number; y: number; rot: number; v: number; x2?: number; y2?: number }
export interface Road { pts: Pt[]; w: number; kind: 'road' | 'track' | 'path' }
export interface GameMap {
  seed: number; grid: Uint8Array; solids: Solid[]; solidAt: Int32Array; inside: Int16Array; doorAt: Int16Array; water: Uint8Array;
  buildings: Building[]; furniture: Furniture[]; containers: Container[]; doors: Door[]; props: Prop[]; roads: Road[];
  river: Pt[]; bridges: { x: number; y: number; w: number; h: number; rot: number }[]; well: Pt; riverBanks: Pt[];
  craters: { x: number; y: number; r: number }[]; trenches: Pt[][]; lake: { x: number; y: number; rx: number; ry: number }; field: Pt[]; spawn: Pt; bell: Pt;
}

export const idx = (x: number, y: number) => {
  const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
  return cx < 0 || cy < 0 || cx >= GW || cy >= GH ? -1 : cy * GW + cx;
};
const deg = Math.PI / 180;
export function toWorld(b: { x: number; y: number; w: number; h: number; rot: number }, lx: number, ly: number): Pt {
  const dx = lx - b.w / 2, dy = ly - b.h / 2, c = Math.cos(b.rot), s = Math.sin(b.rot);
  return { x: b.x + dx * c - dy * s, y: b.y + dx * s + dy * c };
}
export function toLocal(b: { x: number; y: number; w: number; h: number; rot: number }, x: number, y: number): Pt {
  const dx = x - b.x, dy = y - b.y, c = Math.cos(b.rot), s = Math.sin(b.rot);
  return { x: dx * c + dy * s + b.w / 2, y: -dx * s + dy * c + b.h / 2 };
}
export const inRect = (b: { x: number; y: number; w: number; h: number; rot: number }, x: number, y: number, pad = 0) => {
  const l = toLocal(b, x, y);
  return l.x > -pad && l.y > -pad && l.x < b.w + pad && l.y < b.h + pad;
};
export function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
export const lineDist = (p: Pt, pts: Pt[]) => {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(p, pts[i - 1], pts[i]));
  return d;
};
export const inPoly = (p: Pt, poly: Pt[]) => {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
};
/** Catmull-Rom through hand-placed points, so roads and the river bend naturally. */
function smooth(raw: [number, number][]): Pt[] {
  const p = raw.map(([x, y]) => ({ x, y })), out: Pt[] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
    for (let k = 0; k < 8; k++) {
      const t = k / 8, t2 = t * t, t3 = t2 * t;
      const f = (q: 'x' | 'y') => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t2 + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t3);
      out.push({ x: f('x'), y: f('y') });
    }
  }
  out.push(p[p.length - 1]);
  return out;
}

type F = [Furn, number, number, number, number, (LootTable | null)?, string?];
interface Plan { walls: [number, number, number, number][]; open: Opening[]; furn: F[] }
const door = (x: number, y: number, len = 1.8): Opening => ({ x, y, len, kind: 'door' });
const gap = (x: number, y: number, len = 1.8): Opening => ({ x, y, len, kind: 'gap' });
const win = (x: number, y: number, len = 1.2): Opening => ({ x, y, len, kind: 'window' });

/** Floor plans in local metres; furniture x/y is its centre. */
function plan(kind: Kind, w: number, h: number, variant: number): Plan {
  const mx = w * 0.55, my = h * 0.52;
  switch (kind) {
    case 'house': return variant % 2 === 0
      ? {
        walls: [[mx, 0, mx, h], [mx, my, w, my]],
        open: [door(w * 0.27, h), door(mx + 1.5, 0), gap(mx, h * 0.28), gap(mx, h * 0.78), win(w * 0.22, 0), win(0, h * 0.5), win(w, h * 0.26), win(w, h * 0.78)],
        furn: [['fridge', w - 0.7, 0.8, 0.8, 0.8, 'kitchen'], ['cupboard', w - 0.6, my - 1, 0.7, 1.2, 'kitchen'], ['bed', w - 1.3, h - 1.2, 2, 1.4], ['wardrobe', mx + 1.6, my + 0.6, 1.4, 0.6, 'home'], ['sofa', 0.8, h * 0.4, 0.9, 1.9], ['table', w * 0.3, h * 0.42, 1.2, 0.9], ['shelf', 1.4, 0.55, 1.5, 0.5, 'home']],
      }
      : {
        walls: [[0, my, w, my], [w * 0.5, 0, w * 0.5, my]],
        open: [door(w * 0.7, h), door(0, h * 0.75), gap(w * 0.25, my), gap(w * 0.78, my), win(w * 0.25, 0), win(w * 0.75, 0), win(w, h * 0.75), win(w * 0.3, h)],
        furn: [['bed', 1.3, 1.1, 2, 1.4], ['bed', w - 1.3, 1.1, 2, 1.4], ['wardrobe', w * 0.5 - 0.6, my - 1.5, 0.6, 1.2, 'home'], ['wardrobe', w * 0.5 + 0.6, 1.2, 0.6, 1.3, 'home'], ['fridge', w - 0.7, h - 0.8, 0.8, 0.8, 'kitchen'], ['cupboard', w - 0.6, my + 1.1, 0.7, 1.2, 'kitchen'], ['table', w * 0.4, h * 0.75, 1.4, 0.9]],
      };
    case 'cabin': return {
      walls: [], open: [door(w * 0.5, h), win(0, h * 0.5), win(w, h * 0.5), win(w * 0.5, 0)],
      furn: [['bed', 1.3, 1.1, 2, 1.4], ['cupboard', w - 0.6, 1.3, 0.7, 1.3, 'kitchen'], ['crate', 0.8, h - 0.9, 0.9, 0.9, 'home'], ['table', w * 0.62, h * 0.5, 1.1, 0.8]],
    };
    case 'hunter': return {
      walls: [], open: [door(w * 0.4, h), win(0, h * 0.5), win(w, h * 0.5)],
      furn: [['bed', 1.3, 1.1, 2, 1.4], ['locker', w - 0.6, 1.4, 0.7, 1.2, 'hunter', 'Gun rack'], ['crate', w - 0.9, h - 0.9, 0.9, 0.9, 'hunter'], ['cupboard', w * 0.55, 0.55, 1.3, 0.6, 'kitchen']],
    };
    case 'church': return {
      walls: [[0, 4.5, w, 4.5]], open: [door(w / 2, h, 2.2), door(w, 2.2), gap(w / 2, 4.5, 2.6), win(0, 8), win(0, 11.5), win(w, 8), win(w, 11.5)],
      furn: [['altar', w / 2, 6, 1.8, 0.8], ['pew', 2.3, 9, 2.8, 0.6], ['pew', w - 2.3, 9, 2.8, 0.6], ['pew', 2.3, 11, 2.8, 0.6], ['pew', w - 2.3, 11, 2.8, 0.6], ['pew', 2.3, 13, 2.8, 0.6], ['pew', w - 2.3, 13, 2.8, 0.6], ['cupboard', 1.2, 0.7, 1.4, 0.6, 'kitchen', 'Vestry pantry'], ['crate', w - 1.2, 0.9, 0.9, 0.9, 'medical', 'Donation box'], ['bed', 1.5, 3, 2, 1.4]],
    };
    case 'shop': return {
      walls: [[w * 0.68, 0, w * 0.68, h]], open: [door(w * 0.3, 0, 2.2), door(w, h * 0.3), gap(w * 0.68, h * 0.7), win(w * 0.07 + 0.4, 0), win(w * 0.55, 0), win(0, h * 0.5)],
      furn: [['shelf', 1.5, h * 0.42, 0.7, 2.6, 'shop'], ['shelf', 3.8, h * 0.42, 0.7, 2.6, 'shop'], ['shelf', 6.1, h * 0.42, 0.7, 2.6, 'shop'], ['counter', 2.2, h - 1.4, 2.6, 0.7, 'shop'], ['fridge', w * 0.68 - 0.8, h - 0.8, 0.8, 0.8, 'kitchen', 'Drinks fridge'], ['crate', w - 0.9, h - 0.9, 0.9, 0.9, 'shop', 'Stock crate'], ['crate', w - 2.2, h - 0.9, 0.9, 0.9, 'shop', 'Stock crate']],
    };
    case 'clinic': return {
      walls: [[w * 0.4, 0, w * 0.4, h], [w * 0.4, h * 0.5, w, h * 0.5]], open: [door(w * 0.2, 0, 2), door(w, h * 0.25), gap(w * 0.4, h * 0.3), gap(w * 0.4, h * 0.75), win(0, h * 0.5), win(w * 0.7, 0), win(w * 0.7, h), win(w, h * 0.78)],
      furn: [['counter', 1.8, h * 0.55, 2.4, 0.7, 'home', 'Reception desk'], ['medcab', w * 0.6, 0.6, 1.4, 0.6, 'medical', 'Medicine cabinet'], ['medcab', w - 2.6, h * 0.5 - 0.6, 1.4, 0.6, 'medical', 'Medicine cabinet'], ['bed', w - 1.4, h - 1.1, 2, 1.2], ['bed', w - 4.2, h - 1.1, 2, 1.2], ['medcab', w * 0.4 + 2.8, h * 0.5 + 0.6, 1.4, 0.6, 'medical', 'Ward cabinet']],
    };
    case 'gas': return {
      walls: [], open: [door(w * 0.5, h, 2), door(0, h * 0.4), win(w * 0.2, h), win(w * 0.8, h)],
      furn: [['counter', w - 1.2, h * 0.5, 0.7, 2.6, 'home', 'Till'], ['shelf', 3.2, 2.2, 2.4, 0.7, 'shop'], ['fridge', w - 0.8, 0.8, 0.8, 0.8, 'kitchen', 'Drinks fridge'], ['shelf', 6.4, 2.2, 2, 0.7, 'shop']],
    };
    case 'barn': return {
      walls: [], open: [door(w / 2, 0, 2.6), door(w, h * 0.7, 2), win(0, h * 0.4)],
      furn: [['hay', 1.6, 4, 2.2, 1.8], ['hay', 1.6, 6.2, 2.2, 1.8], ['hay', w - 1.6, 5, 2.2, 1.8], ['crate', w - 1, h - 1, 0.9, 0.9, 'work', 'Tool chest'], ['shelf', 2.2, h - 0.7, 2.2, 0.7, 'work', 'Workbench'], ['hay', 4.6, h - 5, 2.2, 1.8]],
    };
    case 'school': return {
      walls: [[0, h * 0.42, w, h * 0.42], [w * 0.33, 0, w * 0.33, h * 0.42], [w * 0.66, 0, w * 0.66, h * 0.42], [w * 0.7, h * 0.42, w * 0.7, h]],
      open: [door(w * 0.3, h, 2.2), door(w, h * 0.72), door(0, h * 0.7), gap(w * 0.17, h * 0.42), gap(w * 0.5, h * 0.42), gap(w * 0.8, h * 0.42), gap(w * 0.7, h * 0.7), win(w * 0.17, 0), win(w * 0.5, 0), win(w * 0.83, 0), win(w * 0.55, h), win(w * 0.12, h)],
      furn: [['table', 2.2, 2, 1.4, 0.8], ['table', 4.4, 2, 1.4, 0.8], ['locker', 0.6, 3.8, 0.6, 1.2, 'home'], ['table', 9, 2.1, 1.4, 0.8], ['shelf', 11.6, 0.6, 1.8, 0.5, 'home', 'Bookshelf'], ['medcab', w - 0.6, 2, 0.6, 1.4, 'medical', 'Nurse\'s cabinet'], ['bed', w - 3, 1.1, 2, 1.2], ['fridge', w - 0.8, h - 0.9, 0.8, 0.8, 'kitchen', 'Canteen fridge'], ['cupboard', w - 2.8, h - 0.6, 1.6, 0.6, 'shop', 'Canteen pantry'], ['locker', 12, h * 0.42 + 0.6, 1.6, 0.6, 'home', 'Lockers'], ['locker', 6.8, h * 0.42 + 0.6, 1.6, 0.6, 'home', 'Lockers']],
    };
    case 'police': return {
      walls: [[w * 0.6, 0, w * 0.6, h]], open: [door(w * 0.3, 0), door(0, h * 0.75), gap(w * 0.6, h * 0.5), win(w * 0.3, h), win(w, h * 0.5)],
      furn: [['counter', w * 0.3, h * 0.5, 2.6, 0.7, 'home', 'Front desk'], ['locker', w - 0.6, 1.2, 0.6, 1.6, 'guns', 'Gun locker'], ['locker', w - 0.6, h - 1.2, 0.6, 1.6, 'guns', 'Evidence locker'], ['shelf', w * 0.6 + 1.4, h - 0.6, 1.4, 0.5, 'home'], ['bed', 1.4, 2.8, 2, 1.2]],
    };
    case 'warehouse': return {
      walls: [[w * 0.74, 0, w * 0.74, h * 0.45], [w * 0.74, h * 0.45, w, h * 0.45]], open: [door(0, h * 0.5, 2.8), door(w * 0.4, h, 2.2), door(w, h * 0.75), gap(w * 0.74, h * 0.25), win(w * 0.25, 0), win(w * 0.5, 0), win(w * 0.88, 0)],
      furn: [['machine', 6, 4, 4, 1.8], ['machine', 11, h - 4.2, 4, 1.8], ['crate', 2, 1.4, 1.2, 1.2, 'work', 'Supply crate'], ['crate', 3.6, 1.4, 1.2, 1.2, 'work', 'Supply crate'], ['crate', 2, h - 1.4, 1.2, 1.2, 'shop', 'Supply crate'], ['shelf', w - 5, h - 0.8, 2.4, 0.7, 'work', 'Tool rack'], ['cupboard', w - 0.7, 1.4, 0.7, 1.4, 'kitchen'], ['sofa', w - 2.6, h * 0.45 - 0.9, 1.9, 0.9]],
    };
    case 'office': return {
      walls: [], open: [door(w * 0.5, 0), win(0, h * 0.5), win(w, h * 0.5)],
      furn: [['table', w * 0.5, h * 0.6, 1.6, 0.8], ['locker', w - 0.6, h - 1.2, 0.6, 1.4, 'work'], ['cupboard', 0.6, h - 1.2, 0.6, 1.4, 'kitchen']],
    };
  }
}

const LABEL: Partial<Record<Furn, string>> = { fridge: 'Fridge', cupboard: 'Cupboard', shelf: 'Shelf', wardrobe: 'Wardrobe', crate: 'Crate', medcab: 'Medicine cabinet', locker: 'Locker', counter: 'Counter' };

type B = [string, Kind, number, number, number, number, number, string, string];
const BUILDINGS: B[] = [
  ['St. Olaf\'s Church', 'church', 81, 50, 10, 18, 12, '#4d5560', '#cfc8b8'],
  ['Corner Shop', 'shop', 59, 78, 12, 9, -12, '#5b6b63', '#b9a27f'],
  ['Clinic', 'clinic', 85, 81, 13, 10, 6, '#59626e', '#d3d4cc'],
  ['Baker\'s House', 'house', 67, 93, 9, 8, 20, '#7a4636', '#b98a62'],
  ['Red House', 'house', 56, 53, 9, 8, -14, '#4e4a4a', '#9a4a3c'],
  ['Crooked House', 'house', 42, 56, 10, 8, 30, '#6b4b3a', '#c2ae84'],
  ['River House', 'house', 99, 53, 9, 8, -20, '#5a5f52', '#8d9a86'],
  ['Yellow House', 'house', 29, 68, 9, 8, -25, '#5d4a42', '#c9a552'],
  ['Gas Station', 'gas', 12, 75, 10, 7, -8, '#68727a', '#c5c8c4'],
  ['Roadside Fuel', 'gas', 166, 84, 10, 7, 6, '#68727a', '#c9b99a'],
  ['Farmhouse', 'house', 24, 108, 11, 9, 8, '#5e3f36', '#a95645'],
  ['Barn', 'barn', 12, 126, 11, 17, -6, '#544a44', '#8b3f34'],
  ['School', 'school', 130, 80, 20, 12, -10, '#6e4a3d', '#c08d5b'],
  ['Teacher\'s House', 'house', 148, 48, 9, 8, 15, '#4b5a5c', '#7f96a0'],
  ['Hilltop House', 'house', 171, 59, 10, 8, 25, '#73503c', '#bda789'],
  ['Police Post', 'police', 178, 90, 10, 8, 10, '#4d5661', '#8fa0ad'],
  ['Sawmill', 'warehouse', 174, 115, 20, 14, -14, '#5c6468', '#8a7a64'],
  ['Foreman\'s Office', 'office', 138, 126, 8, 7, 18, '#6b5a43', '#a08a62'],
  ['Birch Cabin', 'cabin', 131, 14, 7, 6, -18, '#4f3f35', '#8a6a48'],
  ['Pine Cabin', 'cabin', 133, 30, 7, 6, 20, '#4f3f35', '#7a5b3e'],
  ['Lake Cabin', 'cabin', 169, 43, 8, 6, -12, '#5a4436', '#93704b'],
  ['Hunter\'s Lodge', 'hunter', 17, 19, 8, 7, 35, '#453a32', '#6f553c'],
];

export function makeMap(seed: number): GameMap {
  const rng = new Rng(seed);
  const n = GW * GH;
  const m: GameMap = {
    seed, grid: new Uint8Array(n), solids: [], solidAt: new Int32Array(n).fill(-1), inside: new Int16Array(n).fill(-1), doorAt: new Int16Array(n).fill(-1), water: new Uint8Array(n),
    buildings: [], furniture: [], containers: [], doors: [], props: [], well: { x: 72.5, y: 78 }, riverBanks: [], spawn: { x: 49, y: 79 }, bell: { x: 0, y: 0 },
    river: smooth([[118, -4], [112, 20], [119, 42], [113, 66], [101, 88], [97, 112], [105, 144]]),
    roads: [
      { w: 6, kind: 'road', pts: smooth([[-4, 88], [22, 84], [45, 72], [70, 66], [92, 69], [114, 65], [136, 59], [155, 63], [172, 74], [194, 79]]) },
      { w: 4.6, kind: 'road', pts: smooth([[70, 66], [67, 52], [55, 37], [50, 18], [57, -4]]) },
      { w: 4.6, kind: 'road', pts: smooth([[155, 63], [151, 84], [159, 104], [150, 122], [153, 144]]) },
      { w: 3, kind: 'track', pts: smooth([[45, 72], [47, 92], [36, 106], [32, 120], [42, 144]]) },
      { w: 2.8, kind: 'track', pts: smooth([[136, 59], [139, 43], [140, 26], [134, 22]]) },
      { w: 2.6, kind: 'track', pts: smooth([[55, 37], [38, 32], [27, 24]]) },
      { w: 1.5, kind: 'path', pts: smooth([[47, 92], [58, 103], [76, 104], [97.5, 109], [120, 106], [140, 112], [154, 112]]) },
      { w: 1.4, kind: 'path', pts: smooth([[139, 43], [155, 42], [165, 48]]) },
      { w: 1.4, kind: 'path', pts: smooth([[51, 24], [70, 26], [87, 22]]) },
    ],
    bridges: [{ x: 113.4, y: 65.2, w: 15, h: 7, rot: -10 * deg }, { x: 97.4, y: 109, w: 13, h: 2.8, rot: 2 * deg }],
    lake: { x: 161, y: 22, rx: 19, ry: 12 },
    field: [{ x: 50, y: 113 }, { x: 84, y: 110 }, { x: 89, y: 124 }, { x: 80, y: 138 }, { x: 47, y: 137 }],
    trenches: [smooth([[122, 46], [126, 51], [124, 56]]), smooth([[128, 66.5], [131, 69.5], [138, 68], [143, 70.5]])],
    craters: [],
  };
  const set = (x: number, y: number, v: number) => { const i = idx(x, y); if (i >= 0 && (m.grid[i] === FREE || v === WALL || v === DOOR)) m.grid[i] = v; };
  const TOUGH: Partial<Record<PropType, [Solid['mat'], number, number]>> = { pine: ['wood', 110, 4], bare: ['wood', 140, 4], bush: ['plant', 20, 0], fence: ['wood', 45, 1], crate: ['wood', 60, 1], hay: ['plant', 50, 0], logs: ['wood', 160, 8], pole: ['wood', 120, 2], wreck: ['metal', 260, 3], barrel: ['metal', 70, 1], hedgehog: ['metal', 400, 2], grave: ['stone', 120, 0], rock: ['stone', 500, 0], tent: ['plant', 30, 0], pump: ['metal', 150, 1], campfire: ['stone', 80, 0] };
  const addSolid = (kind: Solid['kind'], mat: Solid['mat'], hp: number, value: number, x: number, y: number, prop: number, building: number) => { const s: Solid = { id: m.solids.length, kind, mat, x, y, hp, max: hp, cells: [], prop, building, value }; m.solids.push(s); return s; };
  /** Remember which cells a thing blocks, so they can be freed when it is destroyed. */
  const claim = (s: Solid | null, x: number, y: number, v: number) => { const i = idx(x, y); if (i < 0 || m.grid[i] !== FREE) return; m.grid[i] = v; if (s) { s.cells.push(i); m.solidAt[i] = s.id; } };
  const asSolid = (type: PropType, x: number, y: number) => { const t = TOUGH[type]; return t ? addSolid(type, t[0], t[1], t[2], x, y, m.props.length - 1, -1) : null; };
  const addContainer = (label: string, x: number, y: number, table: LootTable, building: number) => {
    const id = m.containers.length;
    m.containers.push({ id, label, x, y, ax: x, ay: y, items: rollLoot(rng, table), searched: false, building, corpse: false });
    if (building >= 0) m.buildings[building].containers.push(id);
    return id;
  };

  // River: open water, so the two bridges are choke points.
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
    const p = { x: (cx + 0.5) * CELL, y: (cy + 0.5) * CELL };
    if (p.x < 85 || p.x > 132) continue;
    if (lineDist(p, m.river) < 3.6 && !m.bridges.some((b) => inRect(b, p.x, p.y, -0.3))) { m.grid[cy * GW + cx] = LOW; m.water[cy * GW + cx] = 1; }
  }

  const onLake = (p: Pt, k: number) => { const a = Math.atan2((p.y - m.lake.y) / m.lake.ry, (p.x - m.lake.x) / m.lake.rx); return Math.hypot((p.x - m.lake.x) / m.lake.rx, (p.y - m.lake.y) / m.lake.ry) < k * (1 + 0.04 * Math.sin(a * 3 + 1) + 0.02 * Math.sin(a * 7)); };
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) if (onLake({ x: (cx + 0.5) * CELL, y: (cy + 0.5) * CELL }, 1)) { m.grid[cy * GW + cx] = LOW; m.water[cy * GW + cx] = 1; }

  BUILDINGS.forEach(([name, kind, x, y, w, h, rot, roof, wall], id) => {
    const b: Building = { id, name, kind, x, y, w, h, rot: rot * deg, openings: [], pieces: [], doors: [], windows: [], containers: [], beds: [], roof, wall, height: kind === 'church' ? 4.4 : kind === 'barn' || kind === 'warehouse' ? 3.6 : 2.7 };
    m.buildings.push(b);
    const pl = plan(kind, w, h, id);
    b.openings = pl.open;
    const r = Math.hypot(w, h) / 2 + 1;
    for (let yy = y - r; yy < y + r; yy += CELL) for (let xx = x - r; xx < x + r; xx += CELL) {
      const i = idx(xx, yy); if (i < 0) continue;
      const c = { x: (i % GW + 0.5) * CELL, y: (Math.floor(i / GW) + 0.5) * CELL };
      if (inRect(b, c.x, c.y)) m.inside[i] = id;
    }
    const doorFor = new Map<Opening, Door>();
    for (const o of pl.open) if (o.kind !== 'gap') {
      const p = toWorld(b, o.x, o.y), along = o.x === 0 || o.x === w ? b.rot + Math.PI / 2 : b.rot;
      const d: Door = { id: m.doors.length, x: p.x, y: p.y, building: id, kind: o.kind, cells: [], hp: o.kind === 'door' ? 100 : 45, boards: 0, openT: 0, ax: p.x, ay: p.y, dx: Math.cos(along), dy: Math.sin(along), len: o.len };
      m.doors.push(d); (o.kind === 'door' ? b.doors : b.windows).push(d.id); doorFor.set(o, d);
    }
    // Furniture first; walls and doors overwrite it where they touch.
    for (const [type, fx, fy, fw, fh, table, label] of pl.furn) {
      const p = toWorld(b, fx, fy);
      const f: Furniture = { type, x: p.x, y: p.y, w: fw, h: fh, rot: b.rot, building: id, container: -1 };
      if (table) f.container = addContainer(label ?? LABEL[type] ?? 'Box', p.x, p.y, table, id);
      if (type === 'bed') b.beds.push(p);
      else for (let u = 0.15; u < fw; u += 0.25) for (let v = 0.15; v < fh; v += 0.25) { const q = toWorld(f, u, v); set(q.x, q.y, LOW); }
      m.furniture.push(f);
    }
    const walls: [number, number, number, number][] = [[0, 0, w, 0], [w, 0, w, h], [w, h, 0, h], [0, h, 0, 0], ...pl.walls];
    const stone = ['church', 'clinic', 'police', 'gas', 'school'].includes(kind);
    for (const [x1, y1, x2, y2] of walls) {
      const sections: Solid[] = [], section = (t: number) => { const k = Math.floor((t + 0.001) / 1.5), q = toWorld(b, x1 + ux * (k + 0.5) * 1.5, y1 + uy * (k + 0.5) * 1.5); return (sections[k] ??= addSolid('wall', stone ? 'stone' : 'wood', stone ? 950 : 240, 2, q.x, q.y, -1, id)); };
      const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      const at = (t: number) => pl.open.find((o) => Math.abs((o.x - x1) * uy - (o.y - y1) * ux) < 0.05 && Math.abs((o.x - x1) * ux + (o.y - y1) * uy - t) < o.len / 2);
      for (let t = 0; t <= len; t += 0.08) {
        const o = at(t), p = toWorld(b, x1 + ux * t, y1 + uy * t), i = idx(p.x, p.y);
        if (o?.kind === 'gap' || i < 0) continue;
        if (o?.kind === 'door') { if (m.grid[i] !== WALL) { m.grid[i] = DOOR; const d = doorFor.get(o)!; m.doorAt[i] = d.id; if (!d.cells.includes(i)) d.cells.push(i); } }
        else if (o?.kind === 'window') { if (m.grid[i] !== WALL && m.grid[i] !== DOOR) { m.grid[i] = WINDOW; const d = doorFor.get(o)!; m.doorAt[i] = d.id; if (!d.cells.includes(i)) d.cells.push(i); } }
        else if (m.grid[i] !== DOOR && m.grid[i] !== WINDOW && m.grid[i] !== WALL) { m.grid[i] = WALL; const s = section(Math.min(t, len - 0.01)); s.cells.push(i); m.solidAt[i] = s.id; }
      }
      const step = 0.5;
      for (let t = 0; t < len - 0.01; t += step) {
        const e = Math.min(len, t + step), o = at((t + e) / 2);
        if (o && o.kind !== 'window') continue;
        const a = toWorld(b, x1 + ux * t, y1 + uy * t), c = toWorld(b, x1 + ux * e, y1 + uy * e);
        b.pieces.push({ solid: section(t).id, x1: a.x, y1: a.y, x2: c.x, y2: c.y, kind: o ? 'window' : 'wall' });
      }
    }
  });

  const nearRoad = (p: Pt, pad: number) => m.roads.some((r) => lineDist(p, r.pts) < r.w / 2 + pad);
  const nearHouse = (p: Pt, pad: number) => m.buildings.some((b) => inRect(b, p.x, p.y, pad));
  const prop = (type: PropType, x: number, y: number, rot = 0, r = 0.3) => {
    m.props.push({ type, x, y, rot: rot * deg, v: rng.int(0, 99) }); const s = asSolid(type, x, y);
    for (let a = -r; a <= r; a += 0.25) for (let b = -r; b <= r; b += 0.25) if (a * a + b * b <= r * r + 0.01) claim(s, x + a, y + b, LOW);
  };
  const boxProp = (type: PropType, x: number, y: number, rot: number, w: number, h: number) => {
    m.props.push({ type, x, y, rot: rot * deg, v: rng.int(0, 99) }); const s = asSolid(type, x, y);
    const b = { x, y, w, h, rot: rot * deg };
    for (let u = 0.1; u < w; u += 0.25) for (let v = 0.1; v < h; v += 0.25) { const q = toWorld(b, u, v); claim(s, q.x, q.y, LOW); }
  };
  const fence = (pts: [number, number][], gaps: number[] = []) => {
    for (let i = 1; i < pts.length; i++) {
      const [x1, y1] = pts[i - 1], [x2, y2] = pts[i], len = Math.hypot(x2 - x1, y2 - y1), k = Math.round(len / 2);
      for (let s = 0; s < k; s++) {
        const a = { x: x1 + ((x2 - x1) * s) / k, y: y1 + ((y2 - y1) * s) / k }, b = { x: x1 + ((x2 - x1) * (s + 1)) / k, y: y1 + ((y2 - y1) * (s + 1)) / k };
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        // Leave openings where roads cross, at chosen spots, and where time has knocked a section down.
        if (gaps.includes(i * 100 + s) || nearRoad(mid, 1) || nearHouse(mid, 1.5) || rng.chance(0.14)) continue;
        m.props.push({ type: 'fence', x: a.x, y: a.y, x2: b.x, y2: b.y, rot: 0, v: rng.int(0, 99) });
        const sol = asSolid('fence', mid.x, mid.y);
        for (let t = 0; t <= 1; t += 0.1) claim(sol, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, LOW);
      }
    }
  };

  boxProp('well', m.well.x, m.well.y, 0, 1.6, 1.6);
  fence([[49, 112], [85, 108.5], [91, 124], [82, 139]], [105, 106]);
  fence([[35, 46], [50, 45], [51, 60]]); fence([[49, 47], [62, 46]]); fence([[92, 47], [93, 60], [105, 61]]);
  fence([[17, 100], [33, 101]]); fence([[60, 87], [60, 100], [75, 100]]); fence([[164, 52], [180, 55], [178, 67]]);
  fence([[112, 92], [124, 92], [142, 90]]);
  for (let i = 0; i < 12; i++) prop('grave', 89 + (i % 4) * 2.2 + rng.range(-0.3, 0.3), 37.5 + Math.floor(i / 4) * 2.6, rng.range(-8, 8), 0.2);
  for (const [x, y] of [[124, 61], [126.5, 65], [121.5, 70], [119, 58], [130, 54], [141, 65], [116, 72], [104, 71]]) prop('hedgehog', x, y, rng.range(0, 90), 0.4);
  boxProp('tank', 128.5, 47, 28, 5.6, 3);
  for (const [x, y, r] of [[38, 79, 40], [89, 70.6, 8], [62, 34.5, 60], [146, 63, -30], [25, 86.5, -15], [161, 95, 72], [166, 72, 40], [7, 83, -4]]) {
    boxProp('wreck', x, y, r, 3.9, 1.8); m.containers[addContainer('Car boot', x, y, 'home', -1)].car = true;
  }
  boxProp('pump', 11, 81, -8, 0.8, 0.8); boxProp('pump', 15, 80.4, -8, 0.8, 0.8); boxProp('pump', 158.6, 81, 6, 0.8, 0.8); boxProp('pump', 158.2, 84.5, 6, 0.8, 0.8);
  for (const [x, y, r] of [[160, 124, -14], [165, 126, -14], [154, 99, 60], [146, 118, 10], [184, 126, 20]]) boxProp('logs', x, y, r, 4.4, 1.8);
  for (const [x, y, r] of [[58, 118, 20], [70, 126, -35], [61, 131, 60], [77, 116, 5], [23, 119, 0]]) boxProp('hay', x, y, r, 1.6, 1.4);
  for (const [x, y, r] of [[84, 17, -20], [91, 16, 25], [93, 23, 80]]) boxProp('tent', x, y, r, 3, 2.2);
  prop('campfire', 88, 20.5, 0, 0.3);
  for (const [x, y, t, l] of [[86.5, 24, 'kitchen', 'Cool box'], [95, 18.5, 'hunter', 'Camp crate'], [123, 48.5, 'guns', 'Ammo crate'], [135, 66.2, 'guns', 'Ammo crate'], [134, 70.5, 'medical', 'Field medic box'], [147, 124, 'work', 'Tool crate'], [165, 35.5, 'home', 'Fishing box'], [75, 34, 'home', 'Lost backpack']] as [number, number, LootTable, string][]) {
    boxProp('crate', x, y, rng.range(-30, 30), 0.9, 0.9); addContainer(l, x, y, t, -1);
  }
  // Locked places: the police armoury, the school basement, and a bunker in the north-west woods.
  const lock = (id: number, label: string, kind: Lock, table: LootTable) => { const c = m.containers[id]; c.label = label; c.lock = kind; c.items = rollLoot(rng, table); };
  const of = (kind: Kind, label: string) => m.buildings.find((b) => b.kind === kind)!.containers.find((i) => m.containers[i].label === label)!;
  lock(of('police', 'Gun locker'), 'Armoury', 'armoury', 'guns'); m.containers[of('police', 'Armoury')].items.push({ id: 'rifle', n: 1 }, { id: 'ammo', n: 20 });
  lock(of('school', 'Bookshelf'), 'Basement hatch', 'basement', 'drop'); boxProp('hatch', 35.5, 14, 12, 1.8, 1.4); lock(addContainer('Bunker', 35.5, 14, 'bunker', -1), 'Bunker', 'bunker', 'bunker');
  const church = m.buildings.find((b) => b.kind === 'church')!; m.bell = toWorld(church, church.w / 2, church.h - 2.2);
  const hide = m.containers.filter((c) => c.building >= 0 && !c.lock && m.buildings[c.building].kind !== 'warehouse');
  for (const k of ['armoury', 'basement', 'bunker'] as Lock[]) { let c = rng.pick(hide); while (c.clue) c = rng.pick(hide); c.clue = k; }
  for (const [x, y] of [[19, 79.5], [148, 105], [166, 104.5], [183, 105], [9, 79.8], [141, 121.5]]) prop('barrel', x, y, 0, 0.3);
  m.roads[0].pts.forEach((p, i, a) => {
    if (i % 4 !== 2 || i + 1 >= a.length) return;
    const q = a[i + 1], l = Math.hypot(q.x - p.x, q.y - p.y), x = p.x + ((q.y - p.y) / l) * 4.4, y = p.y - ((q.x - p.x) / l) * 4.4;
    if (x > 2 && x < W - 2 && !nearHouse({ x, y }, 0.8) && m.grid[idx(x, y)] === FREE) prop('pole', x, y, 0, 0.2);
  });
  for (const [x, y, r] of [[107, 58, 2], [122, 64, 1.6], [125, 69, 2.3], [133, 63, 1.5], [108, 47, 2.2], [132, 50, 1.7], [138, 72.5, 1.4], [106, 64, 1.5], [87, 63.5, 1.3], [145, 57.5, 1.5], [98, 74, 1.9], [44, 82, 1.4], [156, 71, 1.8]]) m.craters.push({ x, y, r });

  // Woods: each zone has its own density, so there are thickets, clearings and open ground.
  const woods: [number, number, number, number, number][] = [[22, 22, 34, 24, 0.8], [88, 14, 24, 18, 0.5], [150, 18, 45, 24, 0.35], [184, 40, 14, 30, 0.7], [120, 122, 18, 18, 0.75], [100, 130, 14, 18, 0.5], [6, 100, 10, 16, 0.6], [184, 132, 12, 14, 0.6], [76, 98, 12, 9, 0.35], [8, 52, 14, 16, 0.6], [112, 98, 14, 8, 0.4]];
  const placed: Pt[] = [];
  for (let k = 0; k < 5200; k++) {
    const p = { x: rng.range(0.5, W - 0.5), y: rng.range(0.5, H - 0.5) };
    let d = 0.022;
    for (const [x, y, rx, ry, q] of woods) d = Math.max(d, q * (1 - Math.hypot((p.x - x) / rx, (p.y - y) / ry)));
    if (!rng.chance(d) || nearRoad(p, 1.2) || nearHouse(p, 1.8) || lineDist(p, m.river) < 4.6 || inPoly(p, m.field)) continue;
    if (Math.hypot((p.x - m.lake.x) / m.lake.rx, (p.y - m.lake.y) / m.lake.ry) < 1.06 || m.grid[idx(p.x, p.y)] !== FREE) continue;
    if (Math.hypot(p.x - 88, p.y - 20) < 7 || m.trenches.some((t) => lineDist(p, t) < 2) || Math.hypot(p.x - 72, p.y - 77) < 6) continue;
    if (placed.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1.9) || m.containers.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 2.2)) continue;
    placed.push(p);
    const r = rng.next();
    prop(r < 0.68 ? 'pine' : r < 0.85 ? 'bare' : r < 0.94 ? 'bush' : 'rock', p.x, p.y, 0, 0.2);
  }

  // Where to stand to use each container, and where the river can be reached.
  const main = flood(m, m.spawn);
  for (const c of m.containers) {
    let best = Infinity;
    for (let dy = -2.5; dy <= 2.5; dy += CELL) for (let dx = -2.5; dx <= 2.5; dx += CELL) {
      const i = idx(c.x + dx, c.y + dy);
      if (i < 0 || !main[i] || m.grid[i] !== FREE || m.inside[i] !== c.building) continue;
      const x = (i % GW + 0.5) * CELL, y = (Math.floor(i / GW) + 0.5) * CELL, d = Math.hypot(x - c.x, y - c.y);
      if (d < best && clearSight(m, x, y, c.x, c.y)) { best = d; c.ax = x; c.ay = y; }
    }
  }
  // Likewise for boarding up each door and window: from the inside if there is room, else from outside.
  for (const d of m.doors) { let best = Infinity; for (let dy = -2.5; dy <= 2.5; dy += CELL) for (let dx = -2.5; dx <= 2.5; dx += CELL) { const i = idx(d.x + dx, d.y + dy); if (i < 0 || !main[i] || m.grid[i] !== FREE) continue; const x = (i % GW + 0.5) * CELL, y = (Math.floor(i / GW) + 0.5) * CELL, q = Math.hypot(x - d.x, y - d.y) + (m.inside[i] === d.building ? 0 : 1.2); if (q < best) { best = q; d.ax = x; d.ay = y; } } }
  for (let k = 2; k < m.river.length - 1; k++) for (const s of [-1, 1]) {
    const a = m.river[k], b = m.river[k + 1], l = Math.hypot(b.x - a.x, b.y - a.y);
    const x = a.x + (s * (b.y - a.y) * 4.4) / l, y = a.y - (s * (b.x - a.x) * 4.4) / l, i = idx(x, y);
    if (i >= 0 && main[i] && m.grid[i] === FREE && !m.bridges.some((q) => inRect(q, x, y, 1))) m.riverBanks.push({ x, y });
  }
  for (let a = 0; a < 6.28; a += 0.2) { const x = m.lake.x + Math.cos(a) * m.lake.rx * 1.1, y = m.lake.y + Math.sin(a) * m.lake.ry * 1.12, i = idx(x, y); if (i >= 0 && main[i] && m.grid[i] === FREE) m.riverBanks.push({ x, y }); }
  return m;
}

/** Cells reachable on foot from a point, going through doors. */
export function flood(m: GameMap, from: Pt): Uint8Array {
  const seen = new Uint8Array(GW * GH), q = [idx(from.x, from.y)];
  seen[q[0]] = 1;
  while (q.length) {
    const i = q.pop()!, x = i % GW;
    for (const j of [x > 0 ? i - 1 : -1, x < GW - 1 ? i + 1 : -1, i - GW, i + GW]) {
      if (j < 0 || j >= seen.length || seen[j] || m.grid[j] === WALL || m.grid[j] === LOW || m.grid[j] === WINDOW) continue;
      seen[j] = 1; q.push(j);
    }
  }
  return seen;
}
function clearSight(m: GameMap, x: number, y: number, x2: number, y2: number) {
  const n = Math.ceil(Math.hypot(x2 - x, y2 - y) / 0.2);
  for (let i = 1; i < n; i++) if (m.grid[idx(x + ((x2 - x) * i) / n, y + ((y2 - y) * i) / n)] === WALL) return false;
  return true;
}
