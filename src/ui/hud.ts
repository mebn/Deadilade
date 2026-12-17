import { GUNS, ITEMS, ITEM_IDS, MELEE, bagWeight, CAPACITY, lootName, type ItemId } from '../sim/items';
import { H, W } from '../sim/map';
import { LABEL } from '../sim/brain';
import type { Survivor } from '../sim/types';
import { DAY, dist, type Choice, type World } from '../sim/world';
import type { Pick_, Renderer, UiState } from '../render/renderer';

export interface Commands {
  pause(v?: boolean): void; speed(n: number): void; select(id: number, add: boolean): void; focus(id: number): void; jump(x: number, y: number): void;
  use(id: number, item: ItemId): void; give(id: number, item: ItemId): void; stop(id: number): void; fire(): void; respond(id: number, c: Choice): void; restart(): void; start(): void;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const clock = (t: number) => { const h = ((t % DAY) / DAY) * 24; return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 6) * 10).padStart(2, '0')}`; };
const word = (v: number, a: string, b: string, c: string) => v < 20 ? a : v < 50 ? b : c;

/** What somebody is doing right now, in plain words. */
export function doing(w: World, s: Survivor): string {
  if (s.downed > 0) return `Bleeding out: ${Math.ceil(s.downed)}s left`; if (s.asleep) return 'Sleeping'; const a = s.action; if (!a) return 'Thinking';
  const c = a.container !== undefined ? w.map.containers[a.container] : null, u = w.byId.get(a.unit ?? -1), who = u ? (u.kind === 'zombie' ? 'the dead' : u.name) : '';
  switch (a.kind) {
    case 'idle': return 'Looking around'; case 'hold': return 'Holding position'; case 'move': return 'Walking as ordered'; case 'flee': return s.panic ? 'Running for their life' : 'Falling back';
    case 'melee': return `Fighting ${who}`; case 'shoot': return `Shooting at ${who}`; case 'loot': return `${a.running ? 'Searching' : 'Heading to'} ${c?.label.toLowerCase() ?? 'supplies'}`; case 'share': return `Bringing supplies to ${who}`;
    case 'revive': return `Saving ${who}`; case 'askCut': return `Begging ${who} for help`; case 'cutFriend': return `Amputating ${who}'s arm`; case 'cutArm': return 'Cutting off their own arm'; case 'regroup': return 'Catching up with the group'; default: return LABEL[a.kind];
  }
}

export class Hud {
  private root = document.getElementById('hud')!; private bubbles = document.getElementById('bubbles')!; private html: Record<string, string> = {}; private el: Record<string, HTMLElement> = {}; private faces = new Map<string, string>(); private said = new Map<number, HTMLElement>(); private map!: CanvasRenderingContext2D; private small!: HTMLCanvasElement; private reply: { text: string; t: number } | null = null; started = false; toast: { text: string; t: number; unit: number } | null = null;
  constructor(private w: World, private r: Renderer, private c: Commands) {
    this.root.innerHTML = ''; for (const k of ['top', 'log', 'panel', 'squad', 'hint', 'alert', 'modal']) { const d = document.createElement('div'); d.id = k; this.root.append(d); this.el[k] = d; }
    const m = document.createElement('canvas'); m.id = 'map'; m.width = W; m.height = H; m.title = 'Click to look there'; this.root.append(m); this.map = m.getContext('2d')!; this.small = document.createElement('canvas'); this.small.width = W; this.small.height = H; this.small.getContext('2d')!.drawImage(r.ground, 0, 0, W, H);
    const go = (e: PointerEvent) => { const b = m.getBoundingClientRect(); this.c.jump(((e.clientX - b.left) / b.width) * W, ((e.clientY - b.top) / b.height) * H); }; m.onpointerdown = (e) => { m.setPointerCapture(e.pointerId); go(e); }; m.onpointermove = (e) => { if (e.buttons) go(e); };
    this.root.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]'); if (b) this.act(b, e.shiftKey); }; this.root.ondblclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a=select]'); if (b) c.focus(+b.dataset.id!); };
    this.root.oncontextmenu = (e) => { e.preventDefault(); const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a=use]'); if (b) c.give(+b.dataset.id!, b.dataset.v as ItemId); };
  }
  private act(b: HTMLElement, shift: boolean) {
    const id = +(b.dataset.id ?? -1), v = b.dataset.v ?? '';
    switch (b.dataset.a) { case 'pause': this.c.pause(); break; case 'speed': this.c.speed(+v); break; case 'fire': this.c.fire(); break; case 'select': this.c.select(id, shift); break; case 'use': this.c.use(id, v as ItemId); break; case 'give': this.c.give(id, v as ItemId); break; case 'stop': this.c.stop(id); break; case 'focus': this.c.focus(id); break; case 'talk': this.c.respond(id, v as Choice); break; case 'start': this.started = true; this.c.start(); break; case 'again': this.c.restart(); break; }
  }
  notice(text: string) { this.reply = { text, t: 5 }; }
  private set(k: string, html: string) { if (this.html[k] !== html) { this.html[k] = html; this.el[k].innerHTML = html; } }
  private face(s: Survivor) { const k = JSON.stringify(this.r.look(s)); let u = this.faces.get(k); if (!u) { u = this.r.portrait(s).toDataURL(); this.faces.set(k, u); } return u; }

  /** Panels refresh a few times a second; bubbles follow people every frame. */
  panels(dt: number, ui: UiState, speed: number) {
    const w = this.w, sel = w.squad.filter((s) => ui.selected.has(s.id));
    if (this.reply && (this.reply.t -= dt) <= 0) this.reply = null; if (this.toast && !ui.paused && (this.toast.t -= dt) <= 0) this.toast = null;
    this.set('top', `<div class="clock"><b>Day ${w.day}</b><span>${clock(w.time)}</span></div><div class="keys"><button data-a="pause" class="${ui.paused ? 'on' : ''}" title="Space">${ui.paused ? 'Paused' : 'Pause'}</button>${[1, 2, 4].map((n, i) => `<button data-a="speed" data-v="${n}" class="${!ui.paused && speed === n ? 'on' : ''}" title="Key ${i + 1}">${n}×</button>`).join('')}</div><button data-a="fire" class="fire ${w.holdFire ? 'warn' : ''}" title="H. Gunshots attract the dead">${w.holdFire ? 'Holding fire' : 'Fire at will'}</button>`);
    this.set('log', w.log.slice(-5).map((l) => `<p class="${l.tone}"><time>${clock(l.time)}</time>${esc(l.text)}</p>`).join(''));
    this.set('squad', w.squad.filter((s) => !s.dead).map((s) => {
      const chips = [s.downed ? ['Down', 'r'] : null, s.panic ? ['Panicking', 'o'] : null, s.bleed > 0.2 ? ['Bleeding', 'r'] : null, s.bite?.known ? [`Bitten: ${s.bite.part}`, 'g'] : s.bite && s.bite.infection > 18 ? ['Acting strange', 'o'] : null, s.ill ? [s.ill.sev > 60 ? 'Very sick' : 'Sick', 'g'] : null, s.lost.left || s.lost.right ? [s.lost.left && s.lost.right ? 'No arms' : 'One arm', ''] : null].filter((x): x is string[] => !!x);
      const drastic = s.action && ['cutArm', 'askCut'].includes(s.action.kind), bar = (v: number, n: string) => `<i class="${n} ${v < 25 ? 'low' : ''}" title="${{ hp: 'Health', food: 'Food', water: 'Water', rest: 'Rest' }[n]} ${Math.round(v)}%"><u style="width:${Math.round(v / 2) * 2}%"></u></i>`;
      return `<div class="card ${ui.selected.has(s.id) ? 'sel' : ''} ${s.downed ? 'down' : ''}" data-a="select" data-id="${s.id}"><img src="${this.face(s)}" alt=""><div class="who"><b>${s.name}</b><span>${esc(doing(w, s))}</span></div><div class="bars">${bar(s.hp, 'hp')}${bar(s.food, 'food')}${bar(s.water, 'water')}${bar(s.rest, 'rest')}</div>${chips.length ? `<div class="chips">${chips.map(([t, c]) => `<em class="${c}">${t}</em>`).join('')}</div>` : ''}${drastic ? `<button data-a="stop" data-id="${s.id}">Tell them to stop</button>` : ''}</div>`;
    }).join(''));
    if (sel.length === 1) {
      const s = sel[0], top = Math.max(0.6, ...s.thoughts.map((t) => t.score)), near = w.squad.some((o) => o !== s && !o.dead && dist(o, s) < 4), friend = w.squad.filter((o) => o !== s).sort((a, b) => (s.bonds[b.id] ?? 0) - (s.bonds[a.id] ?? 0))[0];
      this.set('panel', `<h2>${s.name}</h2><p class="sub">${s.job}, ${s.tags.join(', ')}</p>
        <dl><dt>Trusts you</dt><dd>${word(s.trust, 'Barely', 'Somewhat', s.trust > 78 ? 'Completely' : 'Yes')}</dd><dt>Nerves</dt><dd>${s.panic ? 'Gone' : s.fear > 45 ? 'Shaking' : s.fear > 18 ? 'Uneasy' : 'Calm'}</dd>${friend ? `<dt>Closest to</dt><dd>${friend.name}</dd>` : ''}<dt>Knows bites infect</dt><dd>${s.knowsBites ? 'Yes' : 'No'}</dd></dl>
        <h3>On their mind</h3><ul class="mind">${s.thoughts.map((t, i) => `<li class="${i ? '' : 'first'}"><span>${t.label}</span><i><u style="width:${Math.round(Math.min(1, t.score / top) * 25) * 4}%"></u></i></li>`).join('')}</ul>
        <h3>Carrying <small>${bagWeight(s.bag).toFixed(0)} of ${CAPACITY}</small></h3><div class="gear"><span>${MELEE[s.melee].name}</span><span>${s.gun ? `${GUNS[s.gun].name}, ${s.bag.ammo} rounds` : 'No gun'}</span></div>
        <div class="bag">${ITEM_IDS.filter((i) => s.bag[i] > 0).map((i) => `<button data-a="use" data-id="${s.id}" data-v="${i}" title="${ITEMS[i].name}. ${ITEMS[i].hint}. Click to use, right-click to give">${ITEMS[i].icon}<b>${s.bag[i]}</b></button>`).join('') || '<span class="none">Empty bag</span>'}</div><p class="tip">${near ? 'Click to use, right-click to give to whoever is closest.' : 'Click an item to use it.'}</p>`);
      this.el.panel.hidden = false;
    } else this.el.panel.hidden = true;
    this.set('alert', this.reply ? `<div>${esc(this.reply.text)}</div>` : this.toast ? `<div class="big">${esc(this.toast.text)}<button data-a="focus" data-id="${this.toast.unit}">Show me</button>${ui.paused ? '<button data-a="pause">Continue</button>' : ''}</div>` : '');
    const e = w.encounters[0], s = e && w.survivor(e.unit);
    if (!this.started) this.set('modal', `<div class="sheet intro"><h1>Deadilade</h1><p>You lead a few survivors through an overrun village in high summer. You give the orders. They decide how to carry them out, and sometimes whether to.</p>
      <table><tr><th>Left-click, drag</th><td>Select people</td></tr><tr><th>Right-click</th><td>Walk, search a house, attack, drink, sleep, talk</td></tr><tr><th>Shift</th><td>Queue up orders</td></tr><tr><th>Space</th><td>Pause and plan</td></tr><tr><th>WASD, wheel</th><td>Move and zoom the view</td></tr><tr><th>X / H</th><td>Stay put / hold fire</td></tr></table>
      <p>Noise draws the dead. Well water is clean. River and lake water may not be. If someone refuses an order, giving it again insists, at the cost of their trust.</p><button class="main" data-a="start">Begin</button></div>`);
    else if (w.over) this.set('modal', `<div class="sheet end"><h1>It's quiet again</h1><p>Your group lasted until day ${w.day}, ${clock(w.time)}, and put down ${w.kills} of the dead.</p><ul>${w.dead.filter((d) => d.faction === 'squad').map((d) => `<li><b>${d.name}</b>, ${d.job}: ${d.bite && d.bite.infection >= 100 ? 'turned' : esc(d.cause)}</li>`).join('')}</ul><button class="main" data-a="again">Try again</button></div>`);
    else if (s) { const known = [s.melee !== 'fists' ? MELEE[s.melee].name.toLowerCase() : '', s.gun ? lootName(s.gun).toLowerCase() : ''].filter(Boolean).join(' and '), n = w.survivors.filter((o) => o.group === s.group && !o.dead).length;
      this.set('modal', `<div class="sheet talk"><img src="${this.face(s)}" alt=""><h2>${s.name}${n > 1 ? ' and a companion' : ''}</h2><p>${esc(e.text)}</p><p class="sub">${known ? `Carrying a ${known}.` : 'Unarmed, as far as you can tell.'}</p><div class="choices"><button class="main" data-a="talk" data-id="${s.id}" data-v="recruit">Ask them to join</button><button data-a="talk" data-id="${s.id}" data-v="gift">Offer food, then ask</button><button data-a="talk" data-id="${s.id}" data-v="ignore">Let them go</button><button class="bad" data-a="talk" data-id="${s.id}" data-v="rob">Rob them</button><button class="bad" data-a="talk" data-id="${s.id}" data-v="attack">Attack</button></div></div>`); }
    else this.set('modal', ''); this.el.modal.hidden = !this.html.modal;
    this.hint(ui, sel); this.minimap();
  }
  private hint(ui: UiState, sel: Survivor[]) {
    const h: Pick_ | null = ui.hover, w = this.w, can = sel.length > 0; let t = '';
    if (h?.kind === 'unit') { const u = h.unit; t = u.kind === 'zombie' ? `${u.was ? `${u.was.name}, turned` : u.speed > 2.5 ? 'Runner' : 'Walker'}${can ? '. Right-click to attack' : ''}` : u.faction === 'squad' ? `${u.name}${u.downed && can ? '. Right-click to save them' : ''}` : u.faction === 'hostile' ? `${u.name}, hostile${can ? '. Right-click to attack' : ''}` : `${u.name}, a stranger${can ? '. Right-click to talk' : ''}`; }
    else if (h?.kind === 'container') { const c = w.map.containers[h.id]; t = `${c.label}: ${c.searched || c.corpse ? (c.items.length ? c.items.map((i) => `${lootName(i.id)}${i.n > 1 ? ` ×${i.n}` : ''}`).join(', ') : 'empty') : 'not searched'}${can && (!c.searched || c.items.length) ? '. Right-click to search' : ''}`; }
    else if (h?.kind === 'building') { const b = w.map.buildings[h.id], n = b.containers.filter((i) => !w.map.containers[i].searched).length; t = `${b.name}${n ? `: ${n} place${n > 1 ? 's' : ''} to search` : ': searched'}${b.beds.length ? ', has beds' : ''}${can && n ? '. Right-click to search it all' : ''}`; }
    else if (h?.kind === 'well') t = `Well: clean water${can ? '. Right-click to drink and refill' : ''}`; else if (h?.kind === 'river') t = `Untreated water: may make you sick${can ? '. Right-click to drink' : ''}`;
    else if (!can && this.started && !w.over) t = 'Select someone to give orders'; this.set('hint', t ? `<span>${esc(t)}</span>` : '');
  }
  private minimap() {
    const g = this.map, w = this.w; g.drawImage(this.small, 0, 0); for (const b of w.map.buildings) { g.save(); g.translate(b.x, b.y); g.rotate(b.rot); g.fillStyle = b.containers.some((i) => !w.map.containers[i].searched) ? '#4a3d38' : '#8b8580'; g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); g.restore(); }
    const dot = (x: number, y: number, c: string, r = 2) => { g.fillStyle = '#1b1f26'; g.fillRect(x - r - 0.5, y - r - 0.5, r * 2 + 1, r * 2 + 1); g.fillStyle = c; g.fillRect(x - r, y - r, r * 2, r * 2); }; for (const z of w.zombies) if (!z.dead && w.visible.has(z.id)) dot(z.x, z.y, '#d2452f', 1.2); for (const s of w.survivors) if (!s.dead && w.visible.has(s.id)) dot(s.x, s.y, s.faction === 'squad' ? '#ffd27a' : s.faction === 'hostile' ? '#ff3b2a' : '#57b0c4');
    const a = this.r.toWorld(0, 0), b = this.r.toWorld(innerWidth, innerHeight); g.strokeStyle = '#1b1f26'; g.lineWidth = 1; g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  }
  frame(alpha: number) {
    const w = this.w, live = new Set<number>();
    for (const s of w.survivors) { const text = s.say?.text ?? (s.asleep ? 'z z z' : ''); if (!text || s.dead || !w.visible.has(s.id)) continue; live.add(s.id); let d = this.said.get(s.id); if (!d) { d = document.createElement('div'); this.bubbles.append(d); this.said.set(s.id, d); } if (d.textContent !== text) d.textContent = text; d.className = s.faction === 'hostile' ? 'bad' : s.asleep ? 'zz' : ''; const p = this.r.toScreen(s.px + (s.x - s.px) * alpha, s.py + (s.y - s.py) * alpha, s.asleep || s.downed ? 0.8 : 2.15); d.style.transform = `translate(${Math.round(p.x)}px,${Math.round(p.y)}px) translate(-50%,-100%)`; }
    for (const [id, d] of this.said) if (!live.has(id)) { d.remove(); this.said.delete(id); }
  }
}
