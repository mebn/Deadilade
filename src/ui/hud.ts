import { equipment } from "./equipment";
import { AIMED, GUNS, ITEMS, ITEM_IDS, MELEE, RECIPES, SKILLS, bagWeight, CAPACITY, lootName, type ItemId, type RecipeId, type SkillId } from '../sim/items';
import { BUILDS, BUILD_IDS, ROLES, canCraft, has, priceOf } from '../sim/camp';
import { isTree } from '../sim/solid';
import { status } from '../sim/vehicles';
import { describe, recipePrice } from './context';
import { bests, bury, finishDaily, graves, today, type Away } from './story';
import { H, W } from '../sim/map';
import { LABEL } from '../sim/brain';
import type { BuildId, Role, Survivor } from '../sim/types';
import { DAY, dist, type Choice, type World } from '../sim/world';
import type { Pick_, Renderer, UiState } from '../render/renderer';

export interface Commands {
  pause(v?: boolean): void; speed(n: number): void; select(id: number, add: boolean): void; focus(id: number): void; jump(x: number, y: number): void;
  use(id: number, item: ItemId): void; give(id: number, item: ItemId): void; stop(id: number): void; fire(): void; respond(id: number, c: Choice): void; restart(): void; start(): void; choose(i: number): void; ctx(a: string): void; take(item: ItemId): void; build(k: BuildId | null): void; craft(id: number, r: RecipeId): void; palette(): void; projects(): void; skip(): void;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const clock = (t: number) => { const h = ((t % DAY) / DAY) * 24; return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 6) * 10).padStart(2, '0')}`; };
const word = (v: number, a: string, b: string, c: string) => v < 20 ? a : v < 50 ? b : c;

/** What somebody is doing right now, in plain words. */
export function doing(w: World, s: Survivor): string {
  if (s.downed > 0) return `Bleeding out: ${Math.ceil(s.downed)}s left`; if (s.asleep) return 'Sleeping'; if (s.vehicle !== null) { const v = w.vehicles.find((q) => q.id === s.vehicle); return `${v?.riders[0] === s.id ? 'Driving' : 'Riding in'} the ${v?.name.toLowerCase() ?? 'car'}`; } const a = s.action; if (!a) return 'Thinking';
  const c = a.container !== undefined ? w.map.containers[a.container] : null, u = w.byId.get(a.unit ?? -1), who = u ? (u.kind === 'zombie' ? 'the dead' : u.name) : '';
  switch (a.kind) {
    case 'idle': return 'Looking around'; case 'hold': return 'Holding position'; case 'move': return 'Walking as ordered'; case 'flee': return s.panic ? 'Running for their life' : 'Falling back';
    case 'melee': return `Fighting ${who}`; case 'shoot': return `Shooting at ${who}`; case 'loot': return `${a.running ? 'Searching' : 'Heading to'} ${c?.label.toLowerCase() ?? 'supplies'}`; case 'share': return `Bringing supplies to ${who}`;
    case 'revive': return `Saving ${who}`; case 'askCut': return `Begging ${who} for help`; case 'cutFriend': return `Amputating ${who}'s arm`; case 'cutArm': return 'Cutting off their own arm'; case 'regroup': return 'Catching up with the group'; default: return LABEL[a.kind];
  }
}

const TYPES = { walker: 'Walker', sprinter: 'Sprinter: fast', screamer: 'Screamer: calls the others', crawler: 'Crawler: easy to miss', bloater: 'Bloater: keep your distance', brute: 'Brute: very tough' };
const WEATHER = { clear: '', rain: 'Rain', fog: 'Fog', heat: 'Heatwave' };

export class Hud {
  palette = false; away: Away | null = null; behind = 0; private menu = false; private chronicle = false; private tab: 'mind' | 'person' | 'make' = 'mind'; private yard = false; private buried = new Set<number>(); private best: { days: number; kills: number } | null = null;
  private root = document.getElementById('hud')!; private bubbles = document.getElementById('bubbles')!; private html: Record<string, string> = {}; private el: Record<string, HTMLElement> = {}; private faces = new Map<string, string>(); private said = new Map<number, HTMLElement>(); private map!: CanvasRenderingContext2D; private small!: HTMLCanvasElement; private reply: { text: string; t: number } | null = null; started = false; toast: { text: string; t: number; unit: number } | null = null;
  constructor(private w: World, private r: Renderer, private c: Commands, private daily: string | null) {
    for (const s of w.dead) this.buried.add(s.id);
    this.root.innerHTML = ''; for (const k of ['top', 'log', 'panel', 'ctx', 'build', 'squad', 'hint', 'alert', 'offer', 'away', 'modal']) { const d = document.createElement('div'); d.id = k; this.root.append(d); this.el[k] = d; }
    const m = document.createElement('canvas'); m.id = 'map'; m.width = W; m.height = H; m.title = 'Click to look there'; this.root.append(m); this.map = m.getContext('2d')!; this.small = document.createElement('canvas'); this.small.width = W; this.small.height = H; this.small.getContext('2d')!.drawImage(r.ground, 0, 0, W, H);
    const go = (e: PointerEvent) => { const b = m.getBoundingClientRect(); this.c.jump(((e.clientX - b.left) / b.width) * W, ((e.clientY - b.top) / b.height) * H); }; m.onpointerdown = (e) => { m.setPointerCapture(e.pointerId); go(e); }; m.onpointermove = (e) => { if (e.buttons) go(e); };
    this.root.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]'); if (b) this.act(b, e.shiftKey); }; this.root.ondblclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a=select]'); if (b) c.focus(+b.dataset.id!); };
    this.root.oncontextmenu = (e) => { e.preventDefault(); const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a=use]'); if (b) c.give(+b.dataset.id!, b.dataset.v as ItemId); };
  }
  private act(b: HTMLElement, shift: boolean) {
    const id = +(b.dataset.id ?? -1), v = b.dataset.v ?? '';
    switch (b.dataset.a) { case 'pause': this.c.pause(); break; case 'speed': this.c.speed(+v); break; case 'fire': this.c.fire(); break; case 'select': this.c.select(id, shift); break; case 'use': this.c.use(id, v as ItemId); break; case 'give': this.c.give(id, v as ItemId); break; case 'stop': this.c.stop(id); break; case 'focus': this.c.focus(id); break; case 'talk': this.c.respond(id, v as Choice); break; case 'start': this.started = true; this.c.start(); break; case 'again': this.c.restart(); break;
      case 'choose': this.c.choose(+v); break; case 'ctx': this.c.ctx(v); break; case 'take': this.c.take(v as ItemId); break; case 'plan': this.c.build(v as BuildId); break; case 'palette': this.c.palette(); break; case 'projects': this.c.projects(); break; case 'craft': this.c.craft(id, v as RecipeId); break;
      case 'tab': this.tab = v as 'mind'; break; case 'yard': this.yard = !this.yard; break; case 'menu': this.menu = !this.menu; break; case 'chronicle': this.chronicle = !this.chronicle; break; case 'seen': this.away = null; break; case 'skip': this.c.skip(); break; case 'role': { const s = this.w.survivor(id); if (s) { s.fixedRole = v === 'free' ? null : v as Role; s.role = v as Role; s.thinkT = 0; } break; } case 'daily': location.search = `?daily=${today()}`; break; }
  }
  /** Closes whatever is open on top. */
  close() { if (!this.started && !this.yard) return false; const was = this.menu || this.yard || this.chronicle || !!this.away; this.menu = this.yard = this.chronicle = false; this.away = null; return was; }
  notice(text: string) { if (text) this.reply = { text, t: 5 }; }
  private get over() { return this.w.over; }
  private set(k: string, html: string) { if (this.html[k] !== html) { this.html[k] = html; this.el[k].innerHTML = html; } }
  private face(s: Survivor) { const k = JSON.stringify(this.r.look(s)); let u = this.faces.get(k); if (!u) { u = this.r.portrait(s).toDataURL(); this.faces.set(k, u); } return u; }

  /** Panels refresh a few times a second; bubbles follow people every frame. */
  panels(dt: number, ui: UiState, speed: number) {
    const w = this.w, sel = w.squad.filter((s) => ui.selected.has(s.id));
    if (this.reply && (this.reply.t -= dt) <= 0) this.reply = null; if (this.toast && !ui.paused && (this.toast.t -= dt) <= 0) this.toast = null;
    this.set('top', `<div class="clock"><b>Day ${w.day}</b><span>${clock(w.time)}</span>${WEATHER[w.weather.kind] ? `<em>${WEATHER[w.weather.kind]}</em>` : ''}</div><div class="keys"><button data-a="pause" class="${ui.paused ? 'on' : ''}" title="Space">${ui.paused ? 'Paused' : 'Pause'}</button>${[1, 2, 4].map((n, i) => `<button data-a="speed" data-v="${n}" class="${!ui.paused && speed === n ? 'on' : ''}" title="Key ${i + 1}">${n}×</button>`).join('')}</div><button data-a="fire" class="fire ${w.holdFire ? 'warn' : ''}" title="H. Gunshots attract the dead">${w.holdFire ? 'Holding fire' : 'Fire at will'}</button><button data-a="palette" class="${this.palette ? 'on' : ''}" title="Key B">Build</button><button data-a="projects" title="Whether people may build, repair and fetch wood around home without being told">Own projects: ${w.initiative ? 'yes' : 'no'}</button><button data-a="menu" title="Help, log, graveyard, new village">Menu</button>`);
    this.el.log.hidden = this.palette; this.el.build.hidden = !this.palette;
    if (this.palette) this.set('build', `<h2>Build</h2><p class="sub">Pick something, then click the ground. R turns it.</p><div class="plans">${BUILD_IDS.map((k) => { const b = BUILDS[k], ok = w.adults.some((s) => has(w, s, b.need)); return `<button data-a="plan" data-v="${k}" class="${ui.mode?.kind === 'build' && ui.mode.build === k ? 'on' : ''}" title="${b.hint}"><b>${b.name}</b><small class="${ok ? '' : 'lack'}">${priceOf(b.need)}</small></button>`; }).join('')}</div>`);
    this.set('log', w.log.slice(-5).map((l) => `<p class="${l.tone}"><time>${clock(l.time)}</time>${esc(l.text)}</p>`).join(''));
    this.set('squad', w.squad.filter((s) => !s.dead).map((s) => {
      const chips = [s.downed ? ['Down', 'r'] : null, s.panic ? ['Panicking', 'o'] : null, s.bleed > 0.2 ? ['Bleeding', 'r'] : null, s.bite?.known ? [`Bitten: ${s.bite.part}`, 'g'] : s.bite && s.bite.infection > 18 ? ['Acting strange', 'o'] : null, s.ill ? [s.ill.sev > 60 ? 'Very sick' : 'Sick', 'g'] : null, s.leg ? [s.leg.splint ? 'Splinted leg' : 'Broken leg', s.leg.splint ? '' : 'r'] : null, s.mourn || s.grief > 40 ? ['Grieving', ''] : s.morale < 25 ? ['Low spirits', ''] : null, w.leader === s.id ? ['In charge', 'o'] : null, s.lost.left || s.lost.right ? [s.hook ? 'Hook hand' : s.lost.left && s.lost.right ? 'No arms' : 'One arm', ''] : null].filter((x): x is string[] => !!x);
      const drastic = s.action && ['cutArm', 'askCut'].includes(s.action.kind), bar = (v: number, n: string) => `<i class="${n} ${v < 25 ? 'low' : ''}" title="${{ hp: 'Health', food: 'Food', water: 'Water', rest: 'Rest' }[n]} ${Math.round(v)}%"><u style="width:${Math.round(v / 2) * 2}%"></u></i>`;
      return `<div class="card ${ui.selected.has(s.id) ? 'sel' : ''} ${s.downed ? 'down' : ''}" data-a="select" data-id="${s.id}"><img src="${this.face(s)}" alt=""><div class="who"><b>${s.name}</b><span>${esc(doing(w, s))}</span></div><div class="bars">${bar(s.hp, 'hp')}${bar(s.food, 'food')}${bar(s.water, 'water')}${bar(s.rest, 'rest')}</div>${chips.length ? `<div class="chips">${chips.map(([t, c]) => `<em class="${c}">${t}</em>`).join('')}</div>` : ''}${drastic ? `<button data-a="stop" data-id="${s.id}">Tell them to stop</button>` : ''}</div>`;
    }).join(''));
    if (sel.length === 1) {
      const s = sel[0], top = Math.max(0.6, ...s.thoughts.map((t) => t.score)), near = w.squad.some((o) => o !== s && !o.dead && dist(o, s) < 4), friend = w.squad.filter((o) => o !== s).sort((a, b) => (s.bonds[b.id] ?? 0) - (s.bonds[a.id] ?? 0))[0];
      const tabs = `<div class="tabs">${([['mind', 'Mind'], ['person', 'Person'], ['make', 'Make']] as const).map(([k, n]) => `<button data-a="tab" data-v="${k}" class="${this.tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>`, skills = (Object.keys(SKILLS) as SkillId[]).filter((k) => w.level(s, k) > 0).sort((a, b) => s.skills[b] - s.skills[a]), love = w.survivor(s.partner ?? undefined);
      const person = `<dl><dt>Spirits</dt><dd>${word(s.morale, 'Broken', 'Low', s.morale > 75 ? 'High' : 'Fair')}</dd>${love ? `<dt>Together with</dt><dd>${love.name}</dd>` : ''}</dl>${s.child ? '' : `<h3>Night job</h3><div class="jobs">${(Object.keys(ROLES) as Role[]).map((k) => `<button data-a="role" data-id="${s.id}" data-v="${k}" class="${(s.fixedRole ?? 'free') === k ? 'on' : ''}" title="${ROLES[k]}">${{ free: 'Their choice', watch: 'Watch', cook: 'Cook', build: 'Build', rest: 'Rest' }[k]}</button>`).join('')}</div>`}<h3>Good at</h3>${skills.length ? `<ul class="mind short">${skills.map((k) => `<li><span>${SKILLS[k]}</span><i><u style="width:${w.level(s, k) * 20}%"></u></i></li>`).join('')}</ul>` : '<p class="tip">Nothing in particular, yet.</p>'}<h3>Their story</h3>${s.told ? s.backstory.slice(0, s.told).map((t) => `<p class="tale">${esc(t)}</p>`).join('') : '<p class="tip">They haven\'t told anyone. People open up around a campfire.</p>'}${s.diary.length ? `<h3>Since then</h3>${s.diary.slice(-5).map((t) => `<p class="tale">${esc(t)}</p>`).join('')}` : ''}`;
      const make = s.child ? '<p class="tip">Too young for tools.</p>' : `<div class="plans">${(Object.keys(RECIPES) as RecipeId[]).map((k) => `<button data-a="craft" data-id="${s.id}" data-v="${k}" ${canCraft(w, s, k) ? '' : 'disabled'}><b>${RECIPES[k].name}</b><small>${recipePrice(k)}</small></button>`).join('')}</div><p class="tip">Uses what they carry, and the shared supplies when at home.</p>`;
      this.set('panel', `<h2>${s.name}</h2><p class="sub">${s.job}, ${s.tags.join(', ')}</p>${tabs}${this.tab === 'person' ? person : this.tab === 'make' ? make : `<dl><dt>Trusts you</dt><dd>${word(s.trust, 'Barely', 'Somewhat', s.trust > 78 ? 'Completely' : 'Yes')}</dd><dt>Nerves</dt><dd>${s.panic ? 'Gone' : s.fear > 45 ? 'Shaking' : s.fear > 18 ? 'Uneasy' : 'Calm'}</dd>${friend ? `<dt>Closest to</dt><dd>${friend.name}</dd>` : ''}<dt>Knows bites infect</dt><dd>${s.knowsBites ? 'Yes' : 'No'}</dd></dl>
        <h3>On their mind</h3><ul class="mind">${s.thoughts.map((t, i) => `<li class="${i ? '' : 'first'}"><span>${t.label}</span><i><u style="width:${Math.round(Math.min(1, t.score / top) * 25) * 4}%"></u></i></li>`).join('')}</ul>`}
        <h3>Carrying <small>${bagWeight(s.bag).toFixed(0)} of ${CAPACITY}</small></h3><div class="gear"><span>${MELEE[s.melee].name}</span><span>${s.gun ? `${GUNS[s.gun].name}, ${s.bag.ammo} rounds` : 'No gun'}</span></div>
        <div class="bag">${ITEM_IDS.filter((i) => s.bag[i] > 0).map((i) => `<button data-a="use" data-id="${s.id}" data-v="${i}" title="${ITEMS[i].name}. ${ITEMS[i].hint}. ${AIMED.includes(i) ? 'Click, then click the ground' : 'Click to use'}, right-click to give">${equipment(i)}<b>${s.bag[i]}</b></button>`).join('') || '<span class="none">Empty bag</span>'}</div><p class="tip">${near ? 'Click to use, right-click to give to whoever is closest.' : 'Click an item to use it.'}</p>`);
      this.el.panel.hidden = false;
    } else this.el.panel.hidden = true;
    const card = ui.target && describe(w, ui.target, sel); this.el.ctx.hidden = !card; this.el.ctx.classList.toggle('wide', sel.length !== 1);
    if (card) this.set('ctx', `<h2>${esc(card.title)}</h2>${card.lines.map((l) => `<p class="sub">${esc(l)}</p>`).join('')}${(card.bars ?? []).map(([n, v, c]) => `<div class="meter"><span>${n}</span><i class="${c}"><u style="width:${v}%"></u></i></div>`).join('')}<div class="acts">${card.buttons.map(([a, n, on = true, why]) => `<button data-a="ctx" data-v="${a}" ${on ? '' : 'disabled'} title="${esc(why ?? '')}">${n}</button>`).join('')}</div>${card.items ? `<h3>Supplies</h3><div class="bag">${card.items.map((k) => `<button data-a="take" data-v="${k.id}" title="${ITEMS[k.id].name}. Click to take one">${equipment(k.id)}<b>${k.n}</b></button>`).join('') || '<span class="none">Nothing yet</span>'}</div>` : ''}${sel.length ? '' : '<p class="tip">Select someone to do something here.</p>'}`);
    for (const s of w.dead) if (s.faction === 'squad' && !this.buried.has(s.id)) { this.buried.add(s.id); bury(w, s, this.face(s)); }
    if (this.over && this.daily && w.generation === 1 && !this.best) this.best = finishDaily(this.daily, w.day, w.kills);
    this.set('alert', this.reply ? `<div>${esc(this.reply.text)}</div>` : this.toast ? `<div class="big">${esc(this.toast.text)}<button data-a="focus" data-id="${this.toast.unit}">Show me</button></div>` : '');
    const e = w.encounters[0], s = e && w.survivor(e.unit), p = w.prompts[0], best = bests()[today()], left = (t = 0) => `<p class="tip">Leave it, and the group decides in ${Math.max(5, Math.ceil(t / 5) * 5)} seconds.</p>`;
    // Decisions sit in a corner while life goes on around them.
    if (this.started && p) { const u = w.survivor(p.unit); this.set('offer', `${u ? `<img src="${this.face(u)}" alt="">` : ''}<h2>${esc(p.title)}</h2><p>${esc(p.text)}</p><div class="choices">${p.choices.map((q, i) => `<button class="${q.tone ?? ''}" data-a="choose" data-v="${i}">${esc(q.label)}</button>`).join('')}</div>${p.own ? '' : left(p.t)}`); }
    else if (this.started && s) { const known = [s.melee !== 'fists' ? MELEE[s.melee].name.toLowerCase() : '', s.gun ? lootName(s.gun).toLowerCase() : ''].filter(Boolean).join(' and '), n = w.survivors.filter((o) => o.group === s.group && !o.dead).length;
      this.set('offer', `<img src="${this.face(s)}" alt=""><h2>${s.name}${n > 1 ? ' and a companion' : ''}</h2><p>${esc(e.text)} ${known ? `They carry a ${known}.` : 'They look unarmed.'}</p><div class="choices"><button class="main" data-a="talk" data-id="${s.id}" data-v="recruit">Ask them to join</button><button data-a="talk" data-id="${s.id}" data-v="gift">Offer food, then ask</button><button data-a="talk" data-id="${s.id}" data-v="ignore">Let them go</button><button class="bad" data-a="talk" data-id="${s.id}" data-v="rob">Rob them</button><button class="bad" data-a="talk" data-id="${s.id}" data-v="attack">Attack</button></div>${left(e.t ?? 14)}`); }
    else this.set('offer', ''); this.el.offer.hidden = !this.html.offer;
    const line = (l: { time: number; text: string; tone: string }) => `<p class="${l.tone}"><time>Day ${Math.floor(l.time / DAY) + 1}, ${clock(l.time)}</time>${esc(l.text)}</p>`, a = this.away;
    if (this.behind) this.set('away', `<h2>Catching up</h2><p>The village kept going without you. It is day ${w.day}, with ${Math.ceil(this.behind / DAY)} more day${this.behind > DAY ? 's' : ''} to live through.</p><button data-a="skip">Skip the rest</button>`);
    else if (a) this.set('away', `<h2>While you were away</h2><p>${a.from === a.to ? `Still day ${a.to}.` : `Day ${a.from} became day ${a.to}.`} ${a.facts.map(esc).join(' ')}</p>${a.lines.length ? `<div class="lines">${a.lines.map(line).join('')}</div>` : ''}<div class="choices"><button class="main" data-a="seen">Close</button><button data-a="chronicle">Full log</button></div>`);
    else this.set('away', ''); this.el.away.hidden = !this.html.away;
    if (this.yard) this.set('modal', `<div class="sheet yard"><h1>Graveyard</h1><p>Everyone you have lost, kept in this browser.</p>${graves().map((g) => `<details><summary><img src="${esc(g.face)}" alt=""><b>${esc(g.name)}</b><span>${esc(g.job)}. Day ${g.day}, ${esc(g.cause)}</span></summary>${g.diary.length ? g.diary.map((d) => `<p class="tale">${esc(d)}</p>`).join('') : '<p class="tale">Nobody wrote anything down.</p>'}</details>`).join('') || '<p>Nobody yet.</p>'}<button class="main" data-a="yard">Back</button></div>`);
    else if (this.chronicle) this.set('modal', this.html.modal.includes('class="sheet log"') ? this.html.modal : `<div class="sheet log"><h1>Log</h1><div class="lines">${[...w.log].reverse().slice(0, 600).map(line).join('')}</div><button class="main" data-a="chronicle">Back</button></div>`);
    else if (!this.started || this.menu) this.set('modal', `<div class="sheet intro"><h1>Deadilade</h1><p>A few survivors live on in an overrun village in high summer. They think for themselves and keep going whether you watch or not. Step in whenever you like: give orders, and they decide how to carry them out, and sometimes whether to.</p>
      <table><tr><th>Left-click, drag</th><td>Select people</td></tr><tr><th>Right-click</th><td>Walk, search a house, attack, drink, sleep, talk</td></tr><tr><th>Shift</th><td>Queue up orders</td></tr><tr><th>Space</th><td>Pause and plan</td></tr><tr><th>WASD, wheel</th><td>Move and zoom the view</td></tr><tr><th>Left-click a thing</th><td>Houses, vehicles, trees, pumps: see what you can do</td></tr><tr><th>B, then R</th><td>Build, and turn it</td></tr><tr><th>X / H</th><td>Stay put / hold fire</td></tr></table>
      <p>Noise draws the dead. Well water is clean, river water may not be. Giving a refused order again insists, at the cost of trust.</p>${this.started ? `<div class="choices"><button class="main" data-a="menu">Back to the village</button><button data-a="chronicle">Log</button><button data-a="yard">Graveyard</button><button class="bad" data-a="again">Abandon it and start a new village</button></div>` : `<div class="starts"><button class="main" data-a="start">${this.daily ? 'Start the daily village' : 'New village'}</button>${this.daily ? '<span>Built from today\'s date, so it is the same for everyone who plays today.</span>' : `<span>Random, and different every time.</span><button data-a="daily">Daily village</button><span>Built from today's date, the same for everyone who plays today.${best ? ` Your first group's best: day ${best.days}.` : ' Your best result is kept.'}</span>`}</div>${graves().length ? '<button data-a="yard">Graveyard</button>' : ''}`}</div>`);
    else this.set('modal', ''); this.el.modal.hidden = !this.html.modal;
    this.hint(ui, sel); this.minimap();
  }
  private hint(ui: UiState, sel: Survivor[]) {
    const h: Pick_ | null = ui.hover, w = this.w, can = sel.length > 0; let t = ''; const m = ui.mode; if (m) { this.set('hint', `<span>${m.kind === 'build' ? `${BUILDS[m.build].name}: click to place, R to turn` : m.kind === 'aim' ? `${ITEMS[m.item].name}: click where` : 'Click what to drive into'}. Right-click to stop</span>`); return; }
    if (h?.kind === 'unit') { const u = h.unit; t = u.kind === 'zombie' ? `${u.was ? `${u.was.name}, turned` : u.figure === 'kid' ? 'Once a child' : TYPES[u.type]}${can ? '. Right-click to attack' : ''}` : u.faction === 'squad' ? `${u.name}${u.downed && can ? '. Right-click to save them' : ''}` : u.faction === 'hostile' ? `${u.name}, hostile${can ? '. Right-click to attack' : ''}` : u.faction === 'camp' ? `${u.name}, ${w.camp?.name ?? 'camp'}${can ? '. Right-click to talk' : ''}` : `${u.name}, a stranger${can ? '. Right-click to talk' : ''}`; }
    else if (h?.kind === 'container') { const c = w.map.containers[h.id]; t = `${c.label}: ${c.searched || c.corpse ? (c.items.length ? c.items.map((i) => `${lootName(i.id)}${i.n > 1 ? ` ×${i.n}` : ''}`).join(', ') : 'empty') : 'not searched'}${can && (!c.searched || c.items.length) ? '. Right-click to search' : ''}`; }
    else if (h?.kind === 'building') { const b = w.map.buildings[h.id], n = b.containers.filter((i) => !w.map.containers[i].searched).length; t = `${b.name}${n ? `: ${n} place${n > 1 ? 's' : ''} to search` : ': searched'}${b.beds.length ? ', has beds' : ''}${can && n ? '. Right-click to search it all' : ''}`; }
    else if (h?.kind === 'well') t = `Well: clean water${can ? '. Right-click to drink and refill' : ''}`; else if (h?.kind === 'river') t = `Untreated water: may make you sick${can ? '. Right-click to drink' : ''}`;
    else if (h?.kind === 'vehicle') { const st = status(h.v); t = `${h.v.name}: ${st}${can ? st === 'broken' ? '. Right-click to repair' : st === 'out of fuel' ? '. Right-click to refuel' : '. Right-click to get in or out' : ''}`; }
    else if (h?.kind === 'animal') t = h.a.species === 'dog' ? (h.a.tame ? h.a.name : `A stray dog${can ? '. Right-click to offer food' : ''}`) : `${h.a.species === 'deer' ? 'Deer' : 'Hare'}${can ? '. Right-click to hunt' : ''}`;
    else if (h?.kind === 'struct') { const q = w.structs.find((x) => x.id === h.id); t = q ? `${q.kind === 'trap' ? 'Bear trap' : BUILDS[q.kind].name}${q.built ? '' : `, planned${can ? '. Right-click to build' : ''}`}` : ''; } else if (h?.kind === 'pump') t = `Fuel pump: ${w.pumps[h.id].litres > 1 ? 'some left' : 'dry'}${can ? '. Right-click to use' : ''}`;
    else if (h?.kind === 'solid') { const q = w.map.solids[h.id]; t = `${isTree(q) ? 'Tree' : q.kind === 'logs' ? 'Log pile' : q.kind[0].toUpperCase() + q.kind.slice(1)}${can ? `. Right-click to ${isTree(q) ? 'cut it down' : 'break it up'}` : ''}`; }
    else if (!can && this.started && !w.over) t = 'Select someone to give orders'; this.set('hint', t ? `<span>${esc(t)}</span>` : '');
  }
  private minimap() {
    const g = this.map, w = this.w; g.drawImage(this.small, 0, 0);
    g.fillStyle='#0f211eda'; g.fillRect(0,0,W,H);
    g.fillStyle='#9dc6af24';
    for(let i=0;i<W;i+=16) g.fillRect(i,0,1,H);
    for(let j=0;j<H;j+=16) g.fillRect(0,j,W,1);
    for (const b of w.map.buildings) { g.save(); g.translate(b.x, b.y); g.rotate(b.rot); g.fillStyle = b.containers.some((i) => !w.map.containers[i].searched) ? '#958969' : '#505b50'; g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); g.restore(); }
    const dot = (x: number, y: number, c: string, r = 2) => { g.fillStyle = '#1b1f26'; g.fillRect(x - r - 0.5, y - r - 0.5, r * 2 + 1, r * 2 + 1); g.fillStyle = c; g.fillRect(x - r, y - r, r * 2, r * 2); }; for (const z of w.zombies) if (!z.dead && w.visible.has(z.id)) dot(z.x, z.y, '#d2452f', 1.2); for (const s of w.survivors) if (!s.dead && w.visible.has(s.id)) dot(s.x, s.y, s.faction === 'squad' ? '#ffd27a' : s.faction === 'hostile' ? '#ff3b2a' : '#57b0c4');
    for (const v of w.vehicles) if (!v.camp) dot(v.x, v.y, status(v) === 'working' ? '#f4efe2' : '#8b8580', 1.3); if (w.home !== null) { const h = w.map.buildings[w.home]; g.strokeStyle = '#ffd27a'; g.lineWidth = 2; g.strokeRect(h.x - 5, h.y - 5, 10, 10); } for (const k of w.markers) { g.strokeStyle = '#ffe08a'; g.lineWidth = 2; g.beginPath(); g.arc(k.x, k.y, 5, 0, 6.3); g.stroke(); } for (const h of w.herds) if (w.squad.some((s) => dist(s, h) < 70)) { g.fillStyle = '#d2452f66'; g.beginPath(); g.arc(h.x, h.y, 9, 0, 6.3); g.fill(); }
    const a = this.r.toWorld(0, 0), b = this.r.toWorld(innerWidth, innerHeight); g.strokeStyle = '#ffdb91'; g.lineWidth = 1; g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  }
  frame(alpha: number) {
    const w = this.w, live = new Set<number>(), spoken: {x:number,y:number,text:string}[] = [];
    for (const s of w.survivors) { const text = s.say?.text ?? (s.asleep ? 'z z z' : ''); if (!text || s.dead || (s.vehicle !== null && !s.say) || !w.visible.has(s.id)) continue;
      const p = this.r.toScreen(s.px + (s.x - s.px) * alpha, s.py + (s.y - s.py) * alpha, s.asleep || s.downed ? 0.8 : 2.15);
      if (spoken.some(other=>other.text===text && Math.abs(other.x-p.x)<230 && Math.abs(other.y-p.y)<75)) continue;
      while(spoken.some(other=>Math.abs(other.x-p.x)<230 && Math.abs(other.y-p.y)<40)) p.y-=42;
      spoken.push({...p,text});
      live.add(s.id); let d = this.said.get(s.id); if (!d) { d = document.createElement('div'); this.bubbles.append(d); this.said.set(s.id, d); } if (d.textContent !== text) d.textContent = text; d.className = s.faction === 'hostile' ? 'bad' : s.asleep ? 'zz' : ''; d.style.transform = `translate(${Math.round(p.x)}px,${Math.round(p.y)}px) translate(-50%,-100%)`; }
    for (const [id, d] of this.said) if (!live.has(id)) { d.remove(); this.said.delete(id); }
  }
}
