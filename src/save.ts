import { Nav } from './sim/vehicles';
import { Pathfinder } from './sim/path';
import { Rng } from './sim/rng';
import { World } from './sim/world';

/**
 * The whole village is one graph of plain objects, so IndexedDB can store it as it is: shared references, maps and typed arrays included.
 * Only the search grids are rebuilt on load, and open decisions are dropped because they hold functions.
 */
const VERSION = 1;
export interface Saved { version: number; at: number; running: boolean; speed: number; data: Record<string, unknown> }
const open = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('deadilade', 1); r.onupgradeneeded = () => r.result.createObjectStore('villages'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function store<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> { const db = await open(); try { return await new Promise<T>((ok, no) => { const t = db.transaction('villages', mode), r = f(t.objectStore('villages')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); } }

export function freeze(w: World): Record<string, unknown> { const { path, nav, prompts, fx, alerts, ...data } = w as unknown as Record<string, unknown>; void path; void nav; void prompts; void fx; void alerts; return data; }
export function thaw(data: Record<string, unknown>): World {
  const w = Object.assign(Object.create(World.prototype) as World, data, { prompts: [], fx: [], alerts: [] }); w.rng = Object.assign(new Rng(1), data.rng); w.path = new Pathfinder(w.map); w.nav = new Nav(w.map); w.rebuilt++; return w;
}
export async function save(slot: string, w: World, running: boolean, speed: number) { try { await store('readwrite', (s) => s.put({ version: VERSION, at: Date.now(), running, speed, data: freeze(w) } satisfies Saved, slot)); return true; } catch (e) { console.warn('Could not save the village.', e); return false; } }
export async function load(slot: string): Promise<Saved | null> { try { const s = await store('readonly', (q) => q.get(slot) as IDBRequest<Saved | undefined>); return s?.version === VERSION ? s : null; } catch { return null; } }
export async function forget(slot: string) { try { await store('readwrite', (s) => s.delete(slot)); } catch { /* nothing saved, nothing lost */ } }
