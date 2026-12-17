import type { Survivor } from '../sim/types';
import type { World } from '../sim/world';

/** The graveyard and the daily village live in the browser only. Storage can be missing or full, so every access may fail quietly. */
export interface Grave { name: string; job: string; figure: string; day: number; cause: string; diary: string[]; face: string; seed: number; when: string }
const read = <T>(k: string, or: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? or; } catch { return or; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode or full: the game still works */ } };

export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Everyone who plays on the same date gets the same village. */
export const daySeed = (date: string) => { let h = 2166136261; for (const c of `deadilade ${date}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 999983) + 1; };
export const graves = () => read<Grave[]>('deadilade.graves', []);
export const causeOf = (s: Survivor) => s.bite && s.bite.infection >= 100 ? 'turned' : s.cause;
export function bury(w: World, s: Survivor, face: string) {
  write('deadilade.graves', [{ name: s.name, job: s.job, figure: s.figure, day: w.day, cause: causeOf(s), diary: s.diary.slice(0, 40), face, seed: w.seed, when: today() } satisfies Grave, ...graves()].slice(0, 60));
}
export interface Best { days: number; kills: number }
export const bests = () => read<Record<string, Best>>('deadilade.daily', {});
export function finishDaily(date: string, days: number, kills: number) { const all = bests(), b = all[date]; if (!b || days > b.days || (days === b.days && kills > b.kills)) { all[date] = { days, kills }; write('deadilade.daily', Object.fromEntries(Object.entries(all).sort().slice(-60))); } return all[date]; }

/** What the player missed, put together from the log and the dead. */
export interface Away { from: number; to: number; lines: { time: number; text: string; tone: string }[]; facts: string[] }
export function summary(w: World, since: { time: number; dead: number }): Away {
  const log = w.log.filter((l) => l.time > since.time), lost = w.dead.slice(since.dead).filter((s) => s.faction === 'squad').length, day = (t: number) => Math.floor(t / 480) + 1, joined = log.filter((l) => l.text.endsWith('joined the group.')).length, groups = log.filter((l) => l.text.includes('walk into the valley')).length, facts: string[] = [];
  facts.push(w.squad.length ? `${w.squad.length} ${w.squad.length === 1 ? 'person lives' : 'people live'} here now: ${w.squad.map((s) => s.name).join(', ')}.` : 'Nobody lives here right now.'); if (lost) facts.push(`${lost} died.`); if (joined) facts.push(`${joined} joined.`); if (groups) facts.push(groups === 1 ? 'The village emptied, and new people came.' : `The village emptied ${groups} times, and new people came each time.`);
  const telling = log.filter((l) => l.tone === 'grim' || (l.tone === 'good' && !/healthy again|getting better|leg has healed|is full|brought down|picked \d|sky clears|on the radio|A plane!/.test(l.text)));
  return { from: day(since.time), to: day(w.time), facts, lines: telling.slice(-40) };
}
