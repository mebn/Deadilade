import { CELL, DOOR, FREE, GH, GW, H, W, WINDOW, idx, makeMap, type Container, type GameMap, type Pt } from './map';
import { Pathfinder, sightLine } from './path';
import { Rng } from './rng';
import { CAPACITY, GUNS, ITEMS, ITEM_IDS, MATERIALS, MELEE, SKILLS, bagWeight, emptyBag, isGun, isMelee, lootName, type ItemId, type SkillId, type Stack } from './items';
import { bed, think } from './brain';
import { fateTick, outfit } from './fate';
import { act } from './act';
import type { Animal, Camp, Figure, Fx, Herd, Illness, Limb, LogLine, Marker, Order, Prompt, Sounder, Struct, Survivor, Traits, Unit, Vehicle, Weather, ZType, Zombie } from './types';
import { campTick, makeHome } from './camp';
import { eventTick, meetCamp, seedWorld } from './events';
import { backstory, onDeath, pastWith, socialTick } from './social';
import { animalTick } from './wild';
import { Nav, isCar, vehicleTick } from './vehicles';

export const DAY = 480; // seconds of play per day at 1x, so one hour is 20 seconds
export const TICK = 1 / 20;
const NAMES: Record<Figure, string[]> = {
  woman: ['Mia', 'Elsa', 'Saga', 'Freja', 'Ines', 'Signe', 'Maja', 'Alva', 'Liv', 'Yrsa', 'Astrid', 'Karin', 'Linnea', 'Hedda', 'Siv', 'Ebba'],
  man: ['Jonas', 'Viggo', 'Nils', 'Otto', 'Arvid', 'Leif', 'Hugo', 'Sten', 'Axel', 'Malte', 'Gustav', 'Torsten', 'Emil', 'Olle', 'Rune', 'Anton'],
  kid: ['Tuva', 'Birk', 'Ronja', 'Ebbe', 'Pim', 'Love', 'Noa', 'Tove'],
};
const JOBS = ['baker', 'nurse', 'teacher', 'carpenter', 'student', 'bus driver', 'hunter', 'priest', 'electrician', 'ex-soldier', 'farmer', 'librarian'];
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v: number, a = 0, b = 100) => Math.max(a, Math.min(b, v));

export type Choice = 'recruit' | 'gift' | 'rob' | 'attack' | 'ignore';
export interface Encounter { unit: number; text: string; t?: number }

export class World {
  map: GameMap; rng: Rng; path: Pathfinder;
  time = DAY * (8 / 24); tickN = 0;
  survivors: Survivor[] = []; zombies: Zombie[] = []; dead: Survivor[] = [];
  byId = new Map<number, Unit>();
  visible = new Set<number>();
  fx: Fx[] = []; log: LogLine[] = []; alerts: { unit: number; text: string }[] = []; encounters: Encounter[] = [];
  holdFire = false; /** Nobody is left. The valley carries on, and after a while somebody else arrives. */ over = false; emptyT = 0; generation = 1; kills = 0;
  home: number | null = null; homeLit = false; stash: Container | null = null; structs: Struct[] = []; vehicles: Vehicle[] = []; pumps: { x: number; y: number; litres: number }[] = []; animals: Animal[] = [];
  weather: Weather = { kind: 'clear', t: DAY * 0.5 }; herds: Herd[] = []; sounders: Sounder[] = []; flames: { x: number; y: number; r: number; t: number }[] = []; burning: { building: number; t: number } | null = null; burnt = new Set<number>();
  camp: Camp | null = null; keys = new Set<string>(); prompts: Prompt[] = []; markers: Marker[] = []; leader: number | null = null; nights: string[] = []; nightKills = 0; eveningDay = 0; dawnDay = 1; voteT = DAY * 1.5; eventT = DAY * 0.3; /** May people start useful projects around home by themselves? */ initiative = true; unreachable = new Set<string>(); projectT = 20; herdT = DAY * 0.35; rebuilt = 0;
  nav: Nav; /** Off in small test worlds: no events, animals, rivals or crises. */ lively: boolean;
  nextId = 1; names: Record<Figure, string[]>; spawnT = 5; strangerT: number; hordeDay = -1; searches = 0; private lastDay = 1;

  constructor(public seed: number, opts: { zombies?: number; squad?: number } = {}) {
    this.map = makeMap(seed); this.rng = new Rng(seed ^ 0x5bd1e995); this.path = new Pathfinder(this.map); this.nav = new Nav(this.map); this.lively = opts.zombies !== 0;
    for (const p of this.map.props) if (p.type === 'pump') this.pumps.push({ x: p.x, y: p.y, litres: this.rng.range(25, 60) });
    const mixUp = (a: string[]) => a.map((n) => [this.rng.next(), n] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1]); this.names = { woman: mixUp(NAMES.woman), man: mixUp(NAMES.man), kid: mixUp(NAMES.kid) };
    this.strangerT = this.rng.range(50, 90);
    const n = opts.squad ?? 3;
    for (let i = 0; i < n; i++) {
      const s = this.addSurvivor(this.map.spawn.x + Math.cos(i * 2.1) * 1.4, this.map.spawn.y + Math.sin(i * 2.1) * 1.2, 'squad');
      outfit(this, s, i);
      for (const o of this.survivors) if (o !== s) { const b = this.rng.range(10, 50); o.bonds[s.id] = b; s.bonds[o.id] = b; }
    }
    for (let i = 0; i < (opts.zombies ?? 55); i++) { const p = this.randomSpot(26, this.rng.chance(0.3)); if (p) this.addZombie(p.x, p.y); }
    if (this.lively) seedWorld(this);
    this.note('Day 1. Birdsong, warm grass, and something moving between the houses.', 'info');
  }

  get squad() { return this.survivors.filter((s) => s.faction === 'squad' && !s.dead); }
  get day() { return Math.floor(this.time / DAY) + 1; }
  get hour() { return ((this.time % DAY) / DAY) * 24; }
  /** 0 at noon, 1 in deep night. */
  get dark() { const h = this.hour; return h < 4 || h > 22 ? 1 : h < 6.5 ? (6.5 - h) / 2.5 : h > 19 ? (h - 19) / 3 : 0; }
  get sight() { return (19 - this.dark * 8) * (this.weather.kind === 'fog' ? 0.55 : this.weather.kind === 'rain' ? 0.85 : 1); }
  get night() { return this.hour >= 19 || this.hour < 6; }
  get adults() { return this.squad.filter((s) => !s.child); }
  level(s: Survivor, k: SkillId) { return Math.min(5, Math.floor(Math.sqrt(s.skills[k] / 4))); }
  /** Practice makes better. */
  train(s: Survivor, k: SkillId, n = 1) { const a = this.level(s, k); s.skills[k] += n; if (this.level(s, k) > a && s.faction === 'squad') this.note(`${s.name} is getting better at ${SKILLS[k].toLowerCase()}.`, 'good', s); }
  tell(s: Survivor, text: string) { s.diary.push(`Day ${this.day}: ${text}`); if (s.diary.length > 40) s.diary.splice(1, 1); }
  ask(p: Prompt) { this.prompts.push({ ...p, t: p.t ?? 25 }); }
  answer(i: number): string { const p = this.prompts.shift(); return p?.choices[i]?.run() ?? ''; }
  mark(x: number, y: number, label: string, t = DAY) { this.markers.push({ x, y, label, t }); }
  survivor(id: number | undefined) { const u = id === undefined ? undefined : this.byId.get(id); return u?.kind === 'survivor' && !u.dead ? u : undefined; }

  note(text: string, tone: LogLine['tone'], at?: Pt) { this.log.push({ time: this.time, text, tone, at: at && { x: at.x, y: at.y } }); if (this.log.length > 2500) this.log.shift(); }
  say(s: Survivor, text: string, t = 3.2) { s.say = { text, t }; }
  alert(s: Survivor, text: string) { if (s.faction === 'squad') this.alerts.push({ unit: s.id, text }); }

  // ---------- creation ----------
  private body(x: number, y: number, hp: number) {
    return { id: this.nextId++, x, y, px: x, py: y, dir: this.rng.range(-3, 3), hp, max: hp, path: null, goal: null, pathT: 0, stuck: 0, moving: 0, stride: 0, swing: 0, cd: 0, dead: false, deadT: 0 };
  }
  addZombie(x: number, y: number, was: Survivor | null = null, type?: ZType): Zombie {
    const r = this.rng;
    // Slow walkers are the norm. Specials stay rare, and get a little less rare every day.
    type ??= !was && this.lively && r.chance(Math.min(0.16, 0.05 + this.day * 0.012)) ? r.pick(['sprinter', 'sprinter', 'screamer', 'crawler', 'crawler', 'bloater', 'brute'] as const) : 'walker';
    const speed = { walker: r.range(0.75, 1.45), sprinter: r.range(3.3, 3.9), screamer: 1.3, crawler: 0.7, bloater: 0.7, brute: 1.15 }[type], hp = { walker: r.range(48, 80), sprinter: 45, screamer: 50, crawler: 35, bloater: 130, brute: 260 }[type];
    const z: Zombie = { ...this.body(x, y, hp), kind: 'zombie', faction: 'zombie', figure: was?.figure ?? (type === 'walker' && r.chance(0.12) ? 'kid' : type === 'brute' ? 'man' : r.chance(0.5) ? 'woman' : 'man'), speed, type, herd: 0, screamT: 0, heldT: 0, state: 'wander', target: -1, interest: null, senseT: r.next(), look: r.int(0, 5), stagger: 0, was };
    this.zombies.push(z); this.byId.set(z.id, z); return z;
  }
  addSurvivor(x: number, y: number, faction: Survivor['faction'], traits?: Partial<Traits>, figure: Figure = this.rng.chance(0.5) ? 'woman' : 'man'): Survivor {
    const r = this.rng, name = this.names[figure].pop() ?? `${r.pick(NAMES[figure])} ${this.nextId}`;
    const t: Traits = { brave: r.range(0.1, 0.95), greed: r.range(0.05, 0.95), loyal: r.range(0.15, 0.95), kind: r.range(0.1, 0.95), aim: r.range(0.35, 0.8), ...traits };
    const tags = ([[t.brave > 0.7, 'brave'], [t.brave < 0.32, 'fearful'], [t.greed > 0.75, 'greedy'], [t.loyal > 0.7, 'loyal'], [t.loyal < 0.35, 'loner'], [t.kind > 0.72, 'kind'], [t.kind < 0.3, 'cold'], [t.aim > 0.68, 'sharp shot']] as [boolean, string][]).filter((q) => q[0]).map((q) => q[1]);
    const s: Survivor = {
      ...this.body(x, y, 100), kind: 'survivor', faction, name, look: r.int(0, 9999), traits: t, tags: tags.length ? tags : ['steady'], job: figure === 'kid' ? 'child' : r.pick(JOBS),
      food: r.range(62, 85), water: r.range(62, 85), rest: r.range(70, 92), fear: 0, trust: 50, panic: false, bleed: 0, ill: null, immune: 0, bite: null, lost: { left: false, right: false }, knowsBites: r.chance(0.7),
      bag: emptyBag(), melee: 'fists', gun: null, downed: 0, asleep: false, orders: [], holdT: 0, action: null, thoughts: [], thinkT: r.next() * 0.4,
      threats: [], danger: 0, bonds: {}, request: null, stopT: 0, refusedT: 0, say: null, coughT: r.range(8, 16), fleeT: 0, kills: 0, group: this.nextId, mood: 'friendly', met: false, stayT: DAY * r.range(0.7, 1.4), cause: 'wounds',
      figure, morale: r.range(50, 70), grief: 0, skills: { medic: 0, build: 0, shoot: 0, fight: 0, scavenge: 0, cook: 0 }, role: 'free', secret: this.lively && r.chance(0.35) ? r.pick(['thief', 'ill', 'past'] as const) : null, exposed: false, backstory: [], told: 0, diary: [],
      partner: null, revenge: null, leg: null, hook: false, child: figure === 'kid', noddedOff: false, fixedRole: null, mourn: null, thefts: 0, sulkT: 0, vehicle: null, post: null, spellT: DAY * r.range(0.6, 1.2), sleptT: 0,
    };
    const trade = ({ nurse: 'medic', carpenter: 'build', electrician: 'build', hunter: 'shoot', 'ex-soldier': 'shoot', baker: 'cook', farmer: 'cook', 'bus driver': 'scavenge', student: 'scavenge' } as Record<string, SkillId>)[s.job] ?? r.pick(['scavenge', 'fight', 'cook'] as const);
    if (figure !== 'kid') s.skills[trade] = 18; s.backstory = backstory(r, s);
    this.survivors.push(s); this.byId.set(s.id, s); return s;
  }
  randomSpot(minSquad: number, indoors = false): Pt | null {
    for (let k = 0; k < 60; k++) {
      const i = this.rng.int(0, GW * GH - 1);
      if (this.map.grid[i] !== FREE || (this.map.inside[i] >= 0) !== indoors) continue;
      const p = { x: (i % GW + 0.5) * CELL, y: (Math.floor(i / GW) + 0.5) * CELL };
      if (this.squad.every((s) => dist(s, p) > minSquad)) return p;
    }
    return null;
  }
  private edgeSpot(min: number): Pt | null {
    for (let k = 0; k < 40; k++) {
      const a = this.rng.int(0, 3), p = { x: a === 0 ? 1.2 : a === 1 ? W - 1.2 : this.rng.range(2, W - 2), y: a === 2 ? 1.2 : a === 3 ? H - 1.2 : this.rng.range(2, H - 2) };
      const q = this.path.nearestFree(p.x, p.y, 4);
      if (q && this.squad.every((s) => dist(s, q) > min)) return q;
    }
    return null;
  }
  spawnStrangers(at?: Pt): Survivor[] {
    const p = at ?? this.edgeSpot(22); if (!p) return [];
    const r = this.rng, roll = r.next(), few = this.adults.length < 4 ? 0.12 : 0, mood: Survivor['mood'] = roll < 0.45 + few ? 'friendly' : roll < 0.78 + few ? 'wary' : 'hostile', group = this.nextId, out: Survivor[] = [];
    for (let i = 0, n = r.chance(0.3) ? 2 : 1; i < n; i++) {
      const s = this.addSurvivor(p.x, p.y, 'stranger', mood === 'hostile' ? { kind: r.range(0, 0.25), brave: r.range(0.5, 0.95) } : {});
      s.group = group; s.mood = mood; s.food = r.range(35, 75); s.water = r.range(35, 75); s.melee = r.pick(['fists', 'knife', 'bat', 'knife', 'axe'] as const);
      if (r.chance(mood === 'hostile' ? 0.55 : 0.25)) { s.gun = r.pick(['pistol', 'pistol', 'shotgun'] as const); s.bag.ammo = r.int(3, 9); }
      for (const id of ITEM_IDS) if (id !== 'ammo' && r.chance(0.35)) s.bag[id] = 1;
      out.push(s);
    }
    // Now and then somebody is travelling with a child.
    if (this.lively && mood !== 'hostile' && r.chance(0.2)) { const k = this.addSurvivor(p.x, p.y, 'stranger', { brave: 0.1 }, 'kid'); k.group = group; k.mood = mood; out.push(k); }
    return out;
  }

  // ---------- senses ----------
  sees(a: Pt, b: Pt, range: number) { return dist(a, b) < range && sightLine(this.map, a.x, a.y, b.x, b.y); }
  isEnemy(a: Survivor, b: Unit) { return !b.dead && !(b.kind === 'survivor' && b.child) && !(b.kind === 'zombie' && b.type === 'crawler' && b.state !== 'chase' && dist(a, b) > 5) && (b.kind === 'zombie' || (a.faction === 'hostile' ? b.faction === 'squad' : b.faction === 'hostile')); }
  noise(x: number, y: number, r: number, quiet = false) {
    if (this.weather.kind === 'rain') r *= 0.6;
    if (r > 18) for (const h of this.herds) if (Math.hypot(h.x - x, h.y - y) < r * 1.7) h.path = [{ x, y }];
    if (r > 6 && !quiet) this.fx.push({ type: 'noise', x, y, r });
    for (const z of this.zombies) {
      const d = Math.hypot(z.x - x, z.y - y);
      if (z.dead || d > r || z.state === 'chase') continue;
      const j = d * 0.12; z.state = 'search'; z.interest = { x: x + this.rng.range(-j, j), y: y + this.rng.range(-j, j) }; z.path = null; z.pathT = this.rng.range(0, 0.5);
    }
    for (const s of this.survivors) if (s.asleep && Math.hypot(s.x - x, s.y - y) < r * 0.4) { s.asleep = false; s.action = null; this.say(s, 'What was that?!'); }
  }
  private perceive(s: Survivor) {
    const tower = s.action?.kind === 'watch' && this.structs.some((t) => t.kind === 'tower' && t.built && dist(t, s) < 2), range = s.asleep ? 3 : this.sight + (tower ? 12 : s.action?.kind === 'watch' ? 4 : 0); s.threats = []; let danger = 0;
    const scan = (u: Unit) => {
      if (!this.isEnemy(s, u) || (u.kind === 'survivor' && u.downed > 0)) return;
      const d = dist(s, u); if (d > range || (d > 1.2 && !sightLine(this.map, s.x, s.y, u.x, u.y))) return;
      s.threats.push({ id: u.id, d }); danger += Math.pow(clamp((12 - d) / 12, 0, 1), 1.5) * (u.kind === 'zombie' ? 0.45 : 0.4);
    };
    for (const z of this.zombies) scan(z);
    for (const o of this.survivors) if (o !== s) scan(o);
    s.threats.sort((a, b) => a.d - b.d); s.danger = Math.min(1.5, danger);
  }
  private look() {
    this.visible.clear(); const squad = this.squad;
    for (const u of [...this.zombies, ...this.survivors]) {
      if (u.faction === 'squad') { this.visible.add(u.id); continue; }
      for (const s of squad) if (!s.asleep && !s.downed && this.sees(s, u, this.sight + 3)) { this.visible.add(u.id); break; }
    }
  }

  // ---------- movement ----------
  passable(i: number, zombie: boolean) {
    if (i < 0) return false;
    const v = this.map.grid[i]; if (v === FREE) return true; if (v !== DOOR && v !== WINDOW) return false;
    const d = this.map.doors[this.map.doorAt[i]]; if (v === WINDOW) return d.hp <= 0; return !zombie || d.hp <= 0 || d.openT > 0;
  }
  private tryMove(u: Unit, dx: number, dy: number) {
    const z = u.kind === 'zombie';
    if (this.passable(idx(u.x + dx, u.y + dy), z)) { u.x += dx; u.y += dy; return true; }
    let m = false;
    if (Math.abs(dx) > 1e-4 && this.passable(idx(u.x + dx, u.y), z)) { u.x += dx; m = true; }
    else if (Math.abs(dy) > 1e-4 && this.passable(idx(u.x, u.y + dy), z)) { u.y += dy; m = true; }
    return m;
  }
  stepTo(u: Unit, p: Pt, speed: number, dt: number) {
    const d = dist(u, p); if (d < 0.02) return true;
    const s = Math.min(d, speed * dt), want = Math.atan2(p.y - u.y, p.x - u.x);
    let a = want - u.dir; a = Math.atan2(Math.sin(a), Math.cos(a)); u.dir += a * Math.min(1, dt * 12);
    const ok = this.tryMove(u, ((p.x - u.x) / d) * s, ((p.y - u.y) / d) * s);
    u.moving = speed; u.stride += s; u.stuck = ok ? Math.max(0, u.stuck - dt) : u.stuck + dt * 3;
    return d - s < 0.05;
  }
  /** Walk towards a place, finding a route around obstacles. Returns true when within `range`. */
  goTo(s: Survivor, p: Pt, range: number, speed: number, dt: number) {
    if (dist(s, p) <= range && (range < 1 || sightLine(this.map, s.x, s.y, p.x, p.y))) { s.path = null; return true; }
    s.pathT -= dt;
    if (!s.goal || dist(s.goal, p) > 0.8 || s.stuck > 0.8 || (!s.path && s.pathT <= 0)) {
      s.goal = { x: p.x, y: p.y }; s.path = this.path.find(s.x, s.y, p.x, p.y, 1); s.pathT = 1; s.stuck = 0;
    }
    if (!s.path) return false;
    if (s.path.length && this.stepTo(s, s.path[0], speed, dt)) s.path.shift();
    if (!s.path.length) { s.path = null; if (range < 1) return true; }
    return false;
  }
  speed(s: Survivor, run = false) {
    let v = run ? 4.4 : 3;
    if (s.rest < 15) v *= 0.75; if (s.ill && s.ill.sev > 30) v *= 0.8; if (s.hp < 30) v *= 0.8; if (s.bite && s.bite.infection > 60) v *= 0.8; if (s.bite?.part === 'leg') v *= 0.85;
    if (s.food <= 0 || s.water <= 0) v *= 0.85; if (s.leg) v *= s.leg.splint ? 0.75 : 0.42; if (s.child) v *= 0.95;
    return v;
  }

  // ---------- harm ----------
  arms(s: Survivor) { return 2 - (s.lost.left ? 1 : 0) - (s.lost.right ? 1 : 0); }
  canUse(s: Survivor, id: string) { const a = this.arms(s); if (s.child) return false; return a > 0 && !((isMelee(id) ? MELEE[id].twoHanded : isGun(id) && GUNS[id].twoHanded) && a < 2); }
  hasBlade(s: Survivor) { return MELEE[s.melee].blade; }
  hurt(u: Unit, dmg: number, by: Unit | null) {
    if (u.dead) return;
    if (u.kind === 'zombie' && u.type === 'brute' && dmg < 60) dmg *= 0.55;
    u.hp -= dmg; this.fx.push(u.figure === 'kid' ? { type: 'dust', x: u.x, y: u.y } : { type: 'blood', x: u.x, y: u.y, n: dmg > 25 ? 3 : 1,
      dir: by ? Math.atan2(u.y - by.y, u.x - by.x) : undefined,
      height: u.kind === 'zombie' && u.type === 'crawler' ? .24 : 1.04 });
    if (u.kind === 'zombie') {
      u.stagger = Math.max(u.stagger, dmg > 25 ? 0.45 : 0.15);
      if (by && by.kind === 'survivor' && u.state !== 'chase') { u.state = 'chase'; u.target = by.id; }
      if (u.hp <= 0) { u.dead = true; u.deadT = 0; if (u.type === 'bloater') this.burst(u); if (by?.kind === 'survivor') { by.kills++; if (by.faction === 'squad') { this.kills++; this.nightKills++; if (by.kills === 1) this.tell(by, 'put down their first zombie'); if (u.was) { this.tell(by, `put ${u.was.name} to rest`); by.morale -= 6; } } } }
      return;
    }
    if (u.asleep) { u.asleep = false; u.action = null; }
    if (by?.kind === 'survivor' && u.hp <= 0) u.revenge = u.revenge ?? by.id;
    u.cause = by?.kind === 'survivor' ? `killed by ${by.name}` : by ? (by.was ? `killed by what used to be ${by.was.name}` : 'killed by the dead') : u.cause;
    if (u.hp <= 0 && !u.downed) {
      u.hp = 0; u.downed = 28; u.action = null; u.path = null; this.say(u, 'Help... me...', 5);
      if (u.faction === 'squad') { this.note(`${u.name} is down!`, 'bad', u); this.alert(u, `${u.name} is down`); }
    } else if (u.downed) u.downed -= dmg * 0.5;
  }
  bite(s: Survivor) {
    if (s.bite) { s.bite.infection += 8; return; }
    const r = this.rng.next();
    let part: Limb = r < 0.4 ? 'left arm' : r < 0.8 ? 'right arm' : r < 0.92 ? 'leg' : 'torso';
    if (part === 'left arm' && s.lost.left || part === 'right arm' && s.lost.right) part = 'torso';
    s.bite = { part, infection: 2, plan: null, known: false }; s.fear = clamp(s.fear + 25); s.bleed = Math.max(s.bleed, 1); s.thinkT = 0;
    this.say(s, 'It bit me!');
  }
  severed(s: Survivor, helper: Survivor | null) {
    const b = s.bite; if (!b) return;
    if (b.part === 'left arm') s.lost.left = true; else s.lost.right = true; s.morale -= 15; this.tell(s, helper ? `${helper.name} took their ${b.part} to save them` : `cut off their own ${b.part}`);
    this.note(helper ? `${helper.name} cut off ${s.name}'s ${b.part} to stop the infection.` : `${s.name} cut off their own ${b.part} to stop the infection.`, 'grim', s);
    s.bite = null; s.hp -= 22; s.bleed = 3; s.fear = clamp(s.fear + 20); s.cause = 'bled out after losing an arm'; s.action = null; s.request = null;
    if (s.hp <= 0) { s.hp = 1; }
    const spill: Stack[] = [];
    if (s.gun && !this.canUse(s, s.gun)) { spill.push({ id: s.gun, n: 1 }); s.gun = null; }
    if (s.melee !== 'fists' && !this.canUse(s, s.melee)) { spill.push({ id: s.melee, n: 1 }); s.melee = 'fists'; }
    if (spill.length) this.drop(s, `${s.name}'s dropped gear`, spill);
    this.fx.push({ type: 'arm', x: s.x, y: s.y }); this.fx.push({ type: 'blood', x: s.x, y: s.y, n: 5 }); this.noise(s.x, s.y, 14);
    if (helper) { s.bonds[helper.id] = clamp((s.bonds[helper.id] ?? 0) + 30, -100); }
  }
  makeIll(s: Survivor, name: string) { if (s.ill || s.immune > 0) return; s.ill = { name, sev: 15, treated: false } satisfies Illness; if (s.faction === 'squad') this.note(`${s.name} has come down with ${name}.`, 'bad', s); }
  drop(at: Pt, label: string, items: Stack[]) {
    const p = this.path.nearestFree(at.x, at.y) ?? at;
    const c: Container = { id: this.map.containers.length, label, x: at.x, y: at.y, ax: p.x, ay: p.y, items, searched: false, building: -1, corpse: true };
    this.map.containers.push(c); return c;
  }
  private die(s: Survivor, turn: boolean) {
    s.dead = true; s.action = null; this.dead.push(s); if (s.vehicle !== null) { const v = this.vehicles.find((q) => q.id === s.vehicle); if (v) v.riders = v.riders.filter((i) => i !== s.id); s.vehicle = null; }
    this.tell(s, turn ? 'turned' : s.cause); onDeath(this, s);
    const items: Stack[] = ITEM_IDS.filter((i) => s.bag[i] > 0).map((i) => ({ id: i, n: s.bag[i] }));
    if (s.melee !== 'fists') items.push({ id: s.melee, n: 1 }); if (s.gun) items.push({ id: s.gun, n: 1 });
    if (items.length) this.drop(s, `${s.name}'s belongings`, items);
    const known = s.faction === 'squad' || this.visible.has(s.id);
    if (known) this.note(turn ? `${s.name} turned.` : `${s.name} died: ${s.cause}.`, 'grim', s);
    for (const o of this.survivors) {
      if (o === s || o.dead || o.faction !== s.faction) continue;
      if (dist(o, s) < 20) { o.fear = clamp(o.fear + 20 + (o.bonds[s.id] ?? 0) * 0.2); if (turn && !o.knowsBites) { o.knowsBites = true; this.say(o, 'The bite... the bite did that!', 4); } }
      if (s.faction === 'squad') o.trust = clamp(o.trust - 4);
    }
    if (turn || s.bite || this.rng.chance(0.6)) { const z = this.addZombie(s.x, s.y, s); z.stagger = turn ? 1.5 : 7; z.hp = z.max = 75; s.deadT = 999; }
    if (s.faction === 'squad' && !this.adults.length) { this.note('Nobody is left. The grass grows over the tracks.', 'grim'); this.abandon(); }
  }

  // ---------- items ----------
  wants(s: Survivor, k: Stack) {
    if (isMelee(k.id)) return this.canUse(s, k.id) && MELEE[k.id].rank > MELEE[s.melee].rank;
    if (isGun(k.id)) return this.canUse(s, k.id) && GUNS[k.id].rank > (s.gun ? GUNS[s.gun].rank : 0);
    // Building materials never crowd out food and medicine.
    if (MATERIALS.includes(k.id) && MATERIALS.reduce((n, i) => n + s.bag[i] * ITEMS[i].weight, 0) >= 7) return false;
    return bagWeight(s.bag) + ITEMS[k.id].weight <= (s.child ? 4 : CAPACITY);
  }
  take(s: Survivor, c: Container) {
    const got: string[] = [], rest: Stack[] = [];
    for (const k of c.items) {
      if (!this.wants(s, k)) { rest.push(k); continue; }
      if (isMelee(k.id)) { if (s.melee !== 'fists') rest.push({ id: s.melee, n: 1 }); s.melee = k.id; got.push(lootName(k.id)); }
      else if (isGun(k.id)) { if (s.gun) rest.push({ id: s.gun, n: 1 }); s.gun = k.id; got.push(lootName(k.id)); }
      else {
        let n = 0; while (n < k.n && this.wants(s, k)) { s.bag[k.id]++; n++; }
        if (n < k.n) rest.push({ id: k.id, n: k.n - n });
        got.push(n > 1 ? `${lootName(k.id)} ×${n}` : lootName(k.id));
      }
    }
    if (!c.searched) {
      this.train(s, 'scavenge', 0.6);
      if (c.clue && s.faction === 'squad') { this.keys.add(c.clue); const name = { armoury: 'the police armoury', basement: 'the school basement', bunker: 'the bunker in the north-west woods' }[c.clue]; got.push(`Key to ${name}`); this.note(`${s.name} found a key to ${name}.`, 'good', s); const t = this.map.containers.find((q) => q.lock === c.clue); if (t) this.mark(t.x, t.y, 'Key fits here', DAY * 9); }
      if (c.car && !c.rang && this.rng.chance(0.12)) { c.rang = true; this.sounders.push({ x: c.x, y: c.y, t: 14, delay: 0, r: 34, kind: 'car', beat: 0 }); this.note('A car alarm goes off!', 'bad', c); }
    }
    if (c.camp && this.camp && s.faction === 'squad') this.caughtStealing(s);
    c.items = rest; c.searched = true; return got;
  }
  private caughtStealing(s: Survivor) {
    const seen = this.survivors.some((o) => o.faction === 'camp' && !o.dead && this.sees(o, s, 14)); if (!seen || !this.camp) return;
    this.camp.relation -= 30; this.note(`${this.camp.name} saw ${s.name} stealing from them.`, 'bad', s); if (this.camp.relation < -50) this.declareWar();
  }
  declareWar() { const c = this.camp; if (!c || c.relation <= -100) return; c.relation = -100; for (const s of this.survivors) if (s.faction === 'camp') { s.faction = 'hostile'; s.action = null; } this.note(`${c.name} is at war with you. Expect raids at night.`, 'grim'); }
  /** A bloater goes off: everyone close by may get sick. */
  private burst(z: Zombie) { this.fx.push({ type: 'gas', x: z.x, y: z.y }); this.noise(z.x, z.y, 12); for (const s of this.survivors) if (!s.dead && dist(s, z) < 3.2) { this.say(s, 'Ugh! That smell...'); if (this.rng.chance(0.5)) this.makeIll(s, 'a lung infection'); } }
  use(s: Survivor, item: ItemId): boolean {
    if (s.bag[item] <= 0 || s.downed || !['can', 'snack', 'stale', 'meal', 'veg', 'raw', 'water', 'pills', 'bandage', 'splint'].includes(item) || (item === 'splint' && !s.leg)) return false;
    s.bag[item]--;
    if (item === 'can') s.food = clamp(s.food + 48);
    if (item === 'meal') { s.food = clamp(s.food + 60); s.morale = clamp(s.morale + 12); } if (item === 'veg') s.food = clamp(s.food + 18); if (item === 'raw') { s.food = clamp(s.food + 30); if (this.rng.chance(0.6)) this.makeIll(s, 'food poisoning'); }
    if (item === 'splint' && s.leg) s.leg.splint = true;
    if (item === 'snack') s.food = clamp(s.food + 22);
    if (item === 'stale') { s.food = clamp(s.food + 38); if (this.rng.chance(0.35)) this.makeIll(s, 'food poisoning'); }
    if (item === 'water') s.water = clamp(s.water + 50);
    if (item === 'pills' && s.ill) s.ill.treated = true;
    if (item === 'bandage') { s.bleed = 0; s.hp = Math.min(s.max, s.hp + 12 + this.level(s, 'medic') * 5); this.train(s, 'medic'); }
    return true;
  }
  give(from: Survivor, item: ItemId, to?: Survivor): Survivor | null {
    const t = to ?? this.squad.filter((o) => o !== from && !o.dead && dist(o, from) < 4).sort((a, b) => dist(a, from) - dist(b, from))[0];
    if (!t || from.bag[item] <= 0 || bagWeight(t.bag) + ITEMS[item].weight > CAPACITY) return null;
    const n = item === 'ammo' ? Math.ceil(from.bag.ammo / 2) : 1; from.bag[item] -= n; t.bag[item] += n;
    t.bonds[from.id] = clamp((t.bonds[from.id] ?? 0) + 4, -100); return t;
  }

  // ---------- player commands ----------
  order(ids: number[], o: Order, queue = false) {
    const list = ids.map((i) => this.survivor(i)).filter((s): s is Survivor => !!s && s.faction === 'squad' && !s.downed);
    // People in a vehicle: walking orders steer it, anything else means drive close and get out.
    const driven = new Set<number>();
    for (const s of list) {
      const v = s.vehicle === null ? undefined : this.vehicles.find((q) => q.id === s.vehicle); if (!v) continue;
      const at = o.kind === 'pump' ? this.pumps[o.target] : this.place(o); if (!at || o.kind === 'enter') continue;
      if (!driven.has(v.id)) { driven.add(v.id); v.goal = { x: at.x, y: at.y }; v.path = null; v.pump = o.kind === 'pump' ? o.target : null; v.leave = o.kind !== 'move' && o.kind !== 'pump'; }
      s.orders = v.leave ? [o] : [];
    }
    list.filter((s) => s.vehicle === null).forEach((s, i) => {
      let mine = o;
      if (s.child && o.kind !== 'move' && o.kind !== 'enter' && o.kind !== 'sleep' && o.kind !== 'drinkAt') { this.say(s, 'I\'m too little for that.'); return; }
      if (o.kind === 'move' && list.length > 1) {
        const a = i * 2.4, r = 0.55 * Math.sqrt(i) * 1.6, p = { x: o.pos.x + Math.cos(a) * r, y: o.pos.y + Math.sin(a) * r };
        // Keep everybody on the same side of a wall as the point that was clicked.
        mine = { kind: 'move', pos: this.passable(idx(p.x, p.y), false) && sightLine(this.map, o.pos.x, o.pos.y, p.x, p.y) ? p : o.pos };
      }
      const at = this.place(mine);
      if (at) {
        const crowd = [...this.zombies, ...this.survivors].filter((z) => this.visible.has(z.id) && this.isEnemy(s, z) && dist(z, at) < 8).length;
        const nerve = 0.3 + (this.leader !== null && this.leader !== s.id ? -0.1 : 0) + (s.morale - 50) / 250 + 0.6 * s.traits.brave + s.trust / 250 - s.fear / 180 + (s.refusedT > 0 ? 0.3 : 0);
        if (crowd * 0.13 > nerve) {
          this.say(s, this.rng.pick(['I\'m not going in there.', 'No way. Too many of them.', 'Are you trying to get me killed?']), 4);
          s.refusedT = 8; return;
        }
        if (s.refusedT > 0 && crowd * 0.13 > nerve - 0.3) { s.trust = clamp(s.trust - 5); this.say(s, 'Fine. But this is on you.'); s.refusedT = 0; }
      }
      if (!queue) { s.orders = []; if (s.action && !s.action.running) s.action = null; }
      s.orders.push(mine); s.asleep = false; s.thinkT = 0; s.holdT = 0;
    });
  }
  place(o: Order): Pt | null {
    if (o.kind === 'move' || o.kind === 'drinkAt') return o.pos; if (o.kind === 'sleep') return o.pos;
    if (o.kind === 'place' || o.kind === 'throw' || o.kind === 'fish') return o.pos; if (o.kind === 'board') return this.map.buildings[o.building]; if (o.kind === 'ring') return this.map.bell; if (o.kind === 'carAlarm') return this.map.containers[o.container];
    if (o.kind === 'hunt') return this.animals.find((a) => a.id === o.target) ?? null; if (o.kind === 'feedDog') return this.dog ?? null; if (o.kind === 'craft' || o.kind === 'cook' || o.kind === 'stow') return null;
    if (o.kind === 'enter' || o.kind === 'refuel' || o.kind === 'siphon' || o.kind === 'fixCar') return this.vehicles.find((v) => v.id === o.target) ?? null; if (o.kind === 'pump') return this.pumps[o.target] ?? null; if (o.kind === 'construct') return this.structs.find((t) => t.id === o.target) ?? null;
    if (o.kind === 'loot') return this.map.containers[o.container]; if (o.kind === 'search') return this.map.buildings[o.building];
    if (o.kind === 'chop') return this.map.solids[o.target] ?? null; if (o.kind === 'repair') return o.at ?? this.map.buildings[o.building]; if (o.kind === 'harvest') return this.structs.find((t) => t.id === o.target) ?? null;
    return o.kind === 'attack' || o.kind === 'revive' ? this.byId.get(o.unit) ?? null : null;
  }
  get dog() { return this.animals.find((a) => a.species === 'dog' && !a.dead); }
  setHome(b: number) { makeHome(this, b); }
  halt(ids: number[]) { for (const i of ids) { const s = this.survivor(i); if (s) { s.orders = []; s.path = null; s.holdT = 60; if (s.action && !s.action.running) s.action = null; s.asleep = false; s.thinkT = 0; } } }
  /** Shout at somebody to stop what they are doing. They might not. */
  interrupt(id: number) {
    const s = this.survivor(id); if (!s) return false;
    if (this.rng.next() * 100 > s.trust + 15 - s.fear * 0.2) { this.say(s, this.rng.pick(['No. It has to be now.', 'You don\'t get to decide this.'])); return false; }
    s.stopT = 25; s.action = null; s.thinkT = 0; this.say(s, 'Okay... okay. I\'ll wait.'); return true;
  }
  respond(id: number, c: Choice): string {
    const s = this.survivor(id); this.encounters = this.encounters.filter((e) => e.unit !== id);
    if (!s) return 'They are gone.';
    const group = this.survivors.filter((o) => o.group === s.group && o.faction !== 'squad' && !o.dead), squad = this.squad, near = [...squad].sort((a, b) => dist(a, s) - dist(b, s))[0];
    const turnHostile = () => { for (const g of group) { g.faction = 'hostile'; g.action = null; g.thinkT = 0; } };
    const judge = (n: number) => { for (const q of squad) if (q.traits.kind > 0.5) { q.trust = clamp(q.trust - n * q.traits.kind); this.say(q, 'They didn\'t deserve that.', 4); } };
    for (const g of group) g.met = true; this.encounters = this.encounters.filter((e) => !group.some((g) => g.id === e.unit));
    if (c === 'gift') {
      const giver = squad.filter((q) => q.bag.can + q.bag.snack + q.bag.water > 0 && dist(q, s) < 15).sort((a, b) => dist(a, s) - dist(b, s))[0];
      if (!giver) return 'Nobody nearby has food or water to give.';
      const item: ItemId = giver.bag.can ? 'can' : giver.bag.snack ? 'snack' : 'water'; giver.bag[item]--; s.bag[item]++;
    }
    const past = c === 'recruit' || c === 'gift' ? pastWith(this, s) : 0;
    if (c === 'recruit' || c === 'gift') {
      const p = (s.mood === 'friendly' ? 0.85 : s.mood === 'wary' ? 0.4 : 0.1) + (c === 'gift' ? 0.35 : 0) - Math.max(0, squad.length + group.length - 8) * 0.4 + past;
      if (this.rng.chance(p)) {
        for (const g of group) { g.faction = 'squad'; g.trust = c === 'gift' ? 58 : 45; g.action = null; g.orders = []; for (const q of this.squad) if (q !== g) { g.bonds[q.id] ??= 5; q.bonds[g.id] ??= 5; } this.note(`${g.name} joined the group.`, 'good', g); this.tell(g, 'joined the group'); }
        this.say(s, 'Alright. I\'m with you.'); return `${group.map((g) => g.name).join(' and ')} joined you.`;
      }
      if (s.mood === 'hostile') { turnHostile(); this.say(s, 'Wrong answer. Hand it over!'); return `${s.name} was never going to join. It's a robbery!`; }
      this.say(s, 'I do better alone. Stay safe.'); return `${s.name} turned you down.`;
    }
    if (c === 'rob') {
      judge(16);
      const power = squad.filter((q) => dist(q, s) < 18).reduce((n, q) => n + 1 + (q.gun && q.bag.ammo ? 1 : 0), 0);
      if (s.mood !== 'hostile' && power > group.length * (1 + s.traits.brave * 1.6)) {
        const items: Stack[] = []; for (const g of group) { for (const i of ITEM_IDS) if (g.bag[i]) { items.push({ id: i, n: g.bag[i] }); g.bag[i] = 0; } if (g.gun) { items.push({ id: g.gun, n: 1 }); g.gun = null; } g.trust = 0; g.stayT = 0; }
        if (items.length) { const box = this.drop(s, 'Surrendered goods', items); if (near) near.orders.push({ kind: 'loot', container: box.id }); }
        this.say(s, 'Take it! Just let us go!'); this.note(`You robbed ${s.name}.`, 'grim', s); return items.length ? `${s.name} dropped everything and is leaving.` : `${s.name} had nothing worth taking.`;
      }
      turnHostile(); this.say(s, 'Over my dead body!'); return `${s.name} is fighting back.`;
    }
    if (c === 'attack') { if (s.mood !== 'hostile') judge(28); turnHostile(); for (const q of squad) if (dist(q, s) < 18) this.order([q.id], { kind: 'attack', unit: s.id }); this.note(`You attacked ${s.name}.`, 'grim', s); return `You attacked ${s.name}.`; }
    if (s.mood === 'hostile') { turnHostile(); return `${s.name} follows you with a raised weapon.`; }
    this.say(s, 'Suit yourself.'); return `${s.name} goes their own way.`;
  }

  // ---------- simulation ----------
  tick() {
    const dt = TICK; this.time += dt; this.tickN++; this.searches = 0;
    if (this.day !== this.lastDay) { this.lastDay = this.day; this.note(`Day ${this.day}. ${this.squad.length} still standing.`, 'info'); for (const s of this.squad) s.trust = clamp(s.trust + 3); }
    fateTick(this, dt); this.projectT -= dt; this.spawns(dt); campTick(this, dt); if (this.lively) { socialTick(this, dt); eventTick(this, dt); } animalTick(this, dt); vehicleTick(this, dt);
    for (const u of this.survivors) { u.px = u.x; u.py = u.y; u.moving = 0; }
    for (const u of this.zombies) { u.px = u.x; u.py = u.y; u.moving = 0; }
    for (const s of [...this.survivors]) if (!s.dead) this.live(s, dt);
    for (const z of this.zombies) if (!z.dead) this.shamble(z, dt);
    this.separate(); this.doors(dt);
    if (this.tickN % 4 === 0) this.look();
    for (const u of [...this.zombies, ...this.survivors]) if (u.dead) u.deadT += dt;
    const gone = (u: Unit) => { if (u.dead && u.deadT > 100) { this.byId.delete(u.id); return true; } return false; };
    if (this.tickN % 20 === 0) { this.zombies = this.zombies.filter((z) => !gone(z)); this.survivors = this.survivors.filter((s) => !gone(s)); }
  }

  private live(s: Survivor, dt: number) {
    s.cd -= dt; s.swing = Math.max(0, s.swing - dt); s.stopT -= dt; s.refusedT -= dt; s.holdT -= dt; s.immune -= dt; s.fleeT -= dt; s.stayT -= dt;
    if (s.say && (s.say.t -= dt) <= 0) s.say = null;
    const ease = s.asleep ? 0.45 : 1;
    s.food = clamp(s.food - (100 / (DAY * 1.5)) * ease * dt); s.water = clamp(s.water - (100 / (DAY * 1.15)) * (this.weather.kind === 'heat' ? 1.8 : 1) * ease * dt);
    if (s.faction === 'camp') { s.food = Math.max(s.food, 60); s.water = Math.max(s.water, 60); }
    if (s.leg) { s.leg.t -= dt * (s.leg.splint ? 1 : 0.35); if (s.leg.t <= 0) { s.leg = null; if (s.faction === 'squad') this.note(`${s.name}'s leg has healed.`, 'good'); } }
    s.rest = clamp(s.rest + (s.asleep ? (this.bedNear(s) ? 0.95 : 0.7) : -(100 / (DAY * 1.3)) * (s.moving > 3.6 ? 2 : 1)) * dt);
    if (s.food <= 0) { s.hp -= 0.3 * dt; s.cause = 'starved'; } if (s.water <= 0) { s.hp -= 0.5 * dt; s.cause = 'died of thirst'; }
    if (s.bleed > 0) { s.hp -= s.bleed * 0.6 * dt; s.bleed = Math.max(0, s.bleed - 0.012 * dt); if (s.bleed > 0.5) s.cause = s.cause.startsWith('killed') || s.cause.startsWith('bled') ? s.cause : 'bled out'; if (this.rng.chance(dt * 0.5)) this.fx.push({ type: 'blood', x: s.x, y: s.y, n: 1 }); }
    if (!s.downed && s.bleed <= 0 && s.food > 35 && s.water > 35 && (!s.ill || s.ill.sev < 40)) s.hp = Math.min(s.max, s.hp + (s.asleep ? 0.3 : 0.12) * (this.home !== null && this.map.inside[idx(s.x, s.y)] === this.home ? 2 : 1) * dt);
    if (s.ill) {
      const care = s.food > 50 && s.water > 50 && s.rest > 45;
      s.ill.sev += (s.ill.treated ? -0.8 : care ? -0.1 : 0.14) * dt;
      if (s.ill.sev > 70) { s.hp -= 0.22 * dt; s.cause = `died of ${s.ill.name}`; } s.ill.sev = Math.min(100, s.ill.sev);
      if ((s.coughT -= dt) <= 0) { s.coughT = this.rng.range(10, 20); if (!s.say) this.say(s, '*cough*', 1.4); this.noise(s.x, s.y, 8); }
      for (const o of this.survivors) if (o !== s && !o.dead && !o.ill && dist(o, s) < 2.5 && this.rng.chance(0.0025 * dt)) this.makeIll(o, s.ill.name === 'food poisoning' ? 'stomach flu' : s.ill.name);
      if (s.ill.sev <= 0) { s.ill = null; s.immune = DAY; if (s.faction === 'squad') this.note(`${s.name} is healthy again.`, 'good'); }
    } else if (s.asleep && this.map.inside[idx(s.x, s.y)] < 0 && this.rng.chance(0.004 * dt)) this.makeIll(s, 'a fever');
    if (s.bite) {
      s.bite.infection += 0.6 * dt; if (s.bite.infection > 35 && !s.bite.known && this.rng.chance(dt * 0.015)) { s.bite.known = true; this.note(`Something is wrong with ${s.name}. They have been hiding a bite!`, 'bad', s); this.alert(s, `${s.name} was hiding a bite`); }
      if (s.bite.infection >= 100) { this.die(s, true); return; }
    }
    if (s.child) s.hp = Math.max(s.hp, 12); // children get weak, never worse
    if (s.hp <= 0 && !s.downed) this.hurt(s, 0, null);
    if (s.vehicle !== null && !s.downed) { this.ride(s, dt); return; }
    if (s.downed) { s.downed -= dt; s.threats = []; if (s.downed <= 0) this.die(s, false); return; }
    if ((s.thinkT -= dt) <= 0) { s.thinkT = 0.3 + this.rng.next() * 0.1; this.perceive(s); think(this, s); }
    const friends = s.threats.length ? this.survivors.filter((o) => o !== s && o.faction === s.faction && !o.downed && dist(o, s) < 7).length : 0;
    const aim = clamp(s.danger * 90 * (1.25 - 0.8 * s.traits.brave) - friends * 8);
    s.fear = clamp(s.fear + clamp(aim - s.fear, -5, 28) * dt);
    if (this.night && s.threats.length === 0 && this.nearLight(s)) s.fear = clamp(s.fear - 6 * dt);
    const limit = 45 + 45 * s.traits.brave + (s.morale - 50) * 0.3;
    if (!s.panic && s.fear > limit) { s.panic = true; this.say(s, this.rng.pick(['I can\'t do this!', 'Run! RUN!', 'No no no no!'])); if (s.faction === 'squad') this.note(`${s.name} panicked.`, 'bad', s); }
    else if (s.panic && s.fear < limit - 22) { s.panic = false; this.say(s, 'Okay. Breathe.'); }
    act(this, s, dt);
  }
  bedFor(s: Survivor) { return bed(this, s); }
  nearLight(p: Pt) { return (this.homeLit && this.home !== null && dist(this.map.buildings[this.home], p) < 12) || this.structs.some((t) => t.kind === 'campfire' && t.built && t.t > 0 && dist(t, p) < 8); }
  /** In a vehicle: no walking about, but passengers may shoot. */
  private ride(s: Survivor, dt: number) {
    const v = this.vehicles.find((q) => q.id === s.vehicle); if (!v) { s.vehicle = null; return; }
    s.x = v.x; s.y = v.y; s.dir = v.dir; s.asleep = false; s.path = null;
    if ((s.thinkT -= dt) <= 0) { s.thinkT = 0.35; this.perceive(s); const g = s.gun && s.bag.ammo > 0 && this.canUse(s, s.gun) ? GUNS[s.gun] : null, t = s.threats.find((q) => g && q.d < g.range * 0.8 && q.d > 1.5); s.action = g && t && !this.holdFire && (v.riders[0] !== s.id || v.speed < 1) ? (s.action?.kind === 'shoot' && s.action.unit === t.id ? s.action : { kind: 'shoot', key: 'ride', score: 1, why: '', order: false, unit: t.id, t: 0, running: false }) : null; s.thoughts = [{ label: v.riders[0] === s.id ? 'Drive' : s.action ? 'Shoot' : 'Ride along', score: 1 }]; }
    if (s.action) act(this, s, dt); s.x = v.x; s.y = v.y;
  }
  bedNear(s: Survivor) { if (this.structs.some((t) => t.kind === 'bed' && t.built && dist(t, s) < 1.2)) return true; const b = this.map.inside[idx(s.x, s.y)]; return b >= 0 && this.map.buildings[b].beds.some((p) => dist(p, s) < 1.2); }

  private shamble(z: Zombie, dt: number) {
    z.cd -= dt; z.swing = Math.max(0, z.swing - dt); z.pathT -= dt;
    if (z.heldT > 0) { z.heldT -= dt; return; }
    if ((z.stagger -= dt) > 0) return;
    if ((z.senseT -= dt) <= 0) {
      z.senseT = 0.4; let best: Survivor | null = null, bd = 15 - this.dark * 4;
      for (const s of this.survivors) { if (s.dead || s.child || (s.faction === 'camp' && dist(z, s) > 4)) continue; const d = dist(z, s) * (s.asleep ? 1.8 : s.moving > 3.6 ? 0.8 : 1) + (s.downed ? 2 : 0); if (d < bd && (d < 1.3 || sightLine(this.map, z.x, z.y, s.x, s.y))) { bd = d; best = s; } }
      if (best && z.type === 'crawler' && z.state !== 'chase' && bd > 3.6) best = null;
      if (best) { if (z.state !== 'chase' && z.type === 'crawler') { this.say(best, 'In the grass!!'); z.stagger = 0.2; }
        if (z.type === 'screamer' && this.time > z.screamT) { z.screamT = this.time + 9; z.swing = 1; z.stagger = 1.2; this.noise(z.x, z.y, 38); if (best.faction === 'squad') { best.fear = clamp(best.fear + 8); if (!this.log.slice(-8).some((l) => l.text.startsWith('A screamer') && this.time - l.time < 60)) this.note('A screamer is calling the others!', 'bad', z); } }
        if (z.state !== 'chase' && this.rng.chance(0.25)) this.noise(z.x, z.y, 5.5); z.state = 'chase'; z.target = best.id; z.interest = { x: best.x, y: best.y }; }
      else if (z.state === 'chase') { z.state = 'search'; z.path = null; }
    }
    const t = z.state === 'chase' ? this.survivor(z.target) : undefined;
    if (t) {
      const d = dist(z, t), car = t.vehicle === null ? undefined : this.vehicles.find((v) => v.id === t.vehicle && isCar(v));
      if (car && d < 2) { if (z.cd <= 0) { z.cd = 1.25; z.swing = 0.35; car.hp -= z.type === 'brute' ? 9 : 2; } return; }
      if (d < 1.0 && (d < 0.6 || sightLine(this.map, z.x, z.y, t.x, t.y))) {
        z.dir = Math.atan2(t.y - z.y, t.x - z.x);
        if (z.cd <= 0) {
          z.cd = 1.25; z.swing = 0.35;
          if (this.rng.chance(0.55)) { this.hurt(t, this.rng.range(5, 10) * (z.type === 'brute' ? 2.2 : 1), z); if (!t.leg && !t.downed && this.rng.chance(z.type === 'brute' ? 0.15 : z.type === 'crawler' ? 0.12 : 0.02)) this.breakLeg(t); if (!t.downed) { if (this.rng.chance(0.06)) this.bite(t); else if (this.rng.chance(0.3)) t.bleed = Math.max(t.bleed, 1); } }
        }
        return;
      }
      if (this.zWalk(z, t, dt)) return;
    }
    const goal = t ?? z.interest;
    if (goal && z.state !== 'wander') {
      if (dist(z, goal) < 1.2) { z.state = 'wander'; z.interest = null; z.path = null; return; }
      if (this.zWalk(z, goal, dt)) return;
      if ((!z.path && z.pathT <= 0) || z.pathT < -3 || z.stuck > 1) {
        if (this.searches < 4) { this.searches++; z.path = this.path.find(z.x, z.y, goal.x, goal.y, 12, 14000); z.pathT = z.path ? 1.5 + this.rng.next() : 5; z.stuck = 0; if (!z.path && !t) { z.state = 'wander'; z.interest = null; } }
      }
      this.zFollow(z, z.speed * (t ? 1 : 0.8), dt); return;
    }
    // Wandering: short aimless walks with pauses.
    if (!z.interest) { if (this.rng.chance(dt * 0.18)) z.interest = { x: clamp(z.x + this.rng.range(-8, 8), 1, W - 1), y: clamp(z.y + this.rng.range(-8, 8), 1, H - 1) }; return; }
    if (dist(z, z.interest) < 0.5 || z.stuck > 0.6) { z.interest = null; z.stuck = 0; return; }
    this.stepTo(z, z.interest, z.speed * 0.45, dt);
  }
  breakLeg(s: Survivor) { s.leg = { t: DAY * 1.6, splint: false }; this.say(s, 'My leg! It\'s broken!', 4); if (s.faction === 'squad') this.note(`${s.name} broke a leg. They need a splint.`, 'bad', s); this.tell(s, 'broke a leg'); }
  private zWalk(z: Zombie, p: Pt, dt: number) { if (dist(z, p) > 16 || !this.path.walkLine(z.x, z.y, p.x, p.y)) return false; z.path = null; this.stepTo(z, p, z.type === 'crawler' && dist(z, p) < 3.5 ? 2.4 : z.speed, dt); return true; }
  private zFollow(z: Zombie, v: number, dt: number) {
    if (!z.path?.length) { z.path = null; return; }
    const p = z.path[0], d = Math.max(0.01, dist(z, p)), i = idx(z.x + ((p.x - z.x) / d) * 0.55, z.y + ((p.y - z.y) / d) * 0.55);
    if (i >= 0 && (this.map.grid[i] === DOOR || this.map.grid[i] === WINDOW) && !this.passable(i, true)) {
      const door = this.map.doors[this.map.doorAt[i]]; z.dir = Math.atan2(p.y - z.y, p.x - z.x); z.stuck = 0; z.pathT = Math.max(z.pathT, 0);
      if (z.cd <= 0) { z.cd = 1.1; z.swing = 0.35; let hit = z.type === 'brute' ? 22 : 6; if (door.boards > 0) { const was = Math.ceil(door.boards); door.boards = Math.max(0, door.boards - hit / 90); if (Math.ceil(door.boards) < was) this.rebuilt++; hit = 0; } door.hp -= hit; this.noise(door.x, door.y, 7); if (door.hp <= 0) { this.rebuilt++; if (door.building < 0) this.breakWall(door.id); this.fx.push({ type: 'door', x: door.x, y: door.y }); if (this.squad.some((s) => dist(s, door) < 25)) { const what = door.building < 0 ? `Part of your ${door.kind === 'gate' ? 'gate' : 'wall'} was torn down.` : `A ${door.kind} gave way at ${this.map.buildings[door.building].name}.`; this.note(what, 'bad', door); this.nights.push(what); } } }
      return;
    }
    if (this.stepTo(z, p, v, dt)) z.path.shift();
  }

  breakWall(doorId: number) { const d = this.map.doors[doorId]; for (const c of d.cells) this.map.grid[c] = FREE; const t = this.structs.find((q) => q.door === doorId); if (t) t.gone = true; this.structs = this.structs.filter((q) => !q.gone); this.nav.refresh(d.x, d.y, 3); }

  private grid2 = new Map<number, Unit[]>();
  private separate() {
    const g = this.grid2; g.clear(); const key = (x: number, y: number) => Math.floor(x / 1.5) * 1000 + Math.floor(y / 1.5);
    const all: Unit[] = []; for (const u of this.survivors) if (!u.dead && !u.downed && !u.asleep && u.vehicle === null) all.push(u); for (const u of this.zombies) if (!u.dead) all.push(u);
    for (const u of all) { const k = key(u.x, u.y), c = g.get(k); if (c) c.push(u); else g.set(k, [u]); }
    for (const u of all) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const v of g.get(key(u.x + a * 1.5, u.y + b * 1.5)) ?? []) {
      if (v.id <= u.id) continue;
      let dx = v.x - u.x, dy = v.y - u.y, d = Math.hypot(dx, dy); if (d > 0.62) continue; if (d < 0.01) { dx = 0.1 * ((u.id % 3) - 1); dy = 0.1; d = 0.14; }
      const push = ((0.62 - d) * 0.25) / d; this.tryMove(u, -dx * push, -dy * push); this.tryMove(v, dx * push, dy * push);
    }
  }
  private doors(dt: number) {
    for (const d of this.map.doors) {
      if (d.hp <= 0 || d.kind === 'window' || d.kind === 'wall') continue; const near = (u: Unit, r: number) => !u.dead && Math.abs(u.x - d.x) < 3 && dist(u, d) < r;
      if (this.survivors.some((s) => near(s, 1.25) && s.moving > 0)) { d.openT = 0.6; continue; }
      if (d.openT > 0) { d.openT -= dt; if (d.openT <= 0 && [...this.zombies, ...this.survivors].some((u) => near(u, 1.2))) d.openT = 0.3; }
    }
  }
  private spawns(dt: number) {
    if ((this.spawnT -= dt) <= 0) {
      this.spawnT = this.rng.range(5, 11) * (this.dark > 0.5 ? 0.6 : 1);
      const alive = this.zombies.reduce((n, z) => n + (z.dead ? 0 : 1), 0);
      if (alive < 48 + Math.min(4, this.day) * 4 + this.dark * 12) { const p = this.edgeSpot(25); if (p) { const z = this.addZombie(p.x, p.y), b = this.rng.pick(this.map.buildings); z.state = 'search'; z.interest = { x: b.x + this.rng.range(-12, 12), y: b.y + this.rng.range(-12, 12) }; } }
    }
    if (this.hour > 22.3 && this.hordeDay !== this.day) {
      // Early nights always bring one. Later they come in waves, sized to the group rather than growing for ever.
      this.hordeDay = this.day; if (this.day > 3 && this.rng.chance(0.68)) return; const size = Math.min(5 + this.day * 4, 4 + this.adults.length * 2); const p = this.edgeSpot(35), t = this.squad[0];
      if (p && t) { for (let i = 0; i < size; i++) { const q = this.path.nearestFree(p.x + this.rng.range(-5, 5), p.y + this.rng.range(-5, 5)) ?? p, z = this.addZombie(q.x, q.y); z.state = 'search'; z.interest = { x: t.x + this.rng.range(-9, 9), y: t.y + this.rng.range(-9, 9) }; z.pathT = this.rng.range(0, 3); } this.note('Moaning on the wind. A horde is moving in the dark.', 'bad'); }
    }
    if ((this.strangerT -= dt) <= 0) { this.strangerT = this.rng.range(130, 300) * (this.adults.length < 5 ? 0.6 : 1); if (this.survivors.filter((s) => s.faction !== 'squad' && !s.dead).length < 4) this.spawnStrangers(); }
  }
  meet(s: Survivor) { meetCamp(this, s); }
  remove(s: Survivor) { this.survivors = this.survivors.filter((o) => o !== s); this.byId.delete(s.id); if (s.faction === 'squad' && !this.adults.length) this.abandon(); }
  /** Children left alone are taken in at the Sawmill. */
  abandon() { if (this.over) return; this.over = true; this.emptyT = DAY * this.rng.range(0.4, 0.9); for (const k of this.squad) if (k.child) { this.survivors = this.survivors.filter((o) => o !== k); this.byId.delete(k.id); this.note(`Someone from the Sawmill came for ${k.name}.`, 'info'); } }
}
