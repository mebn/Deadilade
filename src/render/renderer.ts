import { Application, CanvasSource, Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import { H, W, idx, inRect, toLocal, type Building, type Pt } from '../sim/map';
import { GUNS } from '../sim/items';
import type { Survivor, Unit } from '../sim/types';
import { dist, type World } from '../sim/world';
import { Atlas, CELLH, CELLW, DIRS, K, POSE, PPM, SUN, ZK, canvas, furnPic, housePic, paintGround, propPic, shade, sheet, softDot, survivorLook, sx, sy, zombieLook, type Look, type Pic } from './art';

interface HouseView { b: Building; outside: Sprite; inside: Container[]; open: number }
interface View { body: Sprite; shadow: Sprite; key: string; frames: Texture[]; alpha: number; step: number }
interface Puff { s: Sprite; vx: number; vy: number; t: number; life: number; grow: number; a: number }
export interface UiState { selected: Set<number>; hover: Pick_ | null; box: { x1: number; y1: number; x2: number; y2: number } | null; paused: boolean }
export type Pick_ = { kind: 'unit'; unit: Unit } | { kind: 'container'; id: number } | { kind: 'building'; id: number } | { kind: 'well' } | { kind: 'river'; pos: Pt } | { kind: 'ground'; pos: Pt };

export class Renderer {
  cam = { x: 0, y: 0, zoom: 1.5 }; ground!: HTMLCanvasElement;
  private world = new Container(); private floor = new Container(); private shadows = new Container(); private things = new Container({ sortableChildren: true }); private air = new Container(); private marks = new Graphics(); private over = new Graphics(); private rays = new Graphics();
  private motes: { s: Sprite; v: number; z: number }[] = []; private moteBox = new Container();
  private houses: HouseView[] = []; private views = new Map<number, View>(); private sheets = new Map<string, Texture[]>(); private looks = new Map<string, CanvasSource>();
  private prints: Sprite[] = []; private printAt = 0; private stains: Sprite[] = []; private stainAt = 0; private puffs: Puff[] = []; private tracers: { x: number; y: number; x2: number; y2: number; t: number }[] = []; private rings: { x: number; y: number; r: number; t: number }[] = []; private flashes: { x: number; y: number; t: number }[] = [];
  private atlas = new Atlas(); private tSmoke!: Texture; private tPrint!: Texture; private tBlood!: Texture[]; private tSpark!: Texture;
  private night!: Sprite; private nightC!: HTMLCanvasElement; private nightG!: CanvasRenderingContext2D; private nightSrc!: CanvasSource; private clock = 0; private dropped = new Map<number, Sprite>(); private smokeT = 0;

  constructor(private app: Application, private w: World) {
    const m = w.map; this.ground = paintGround(m);
    this.floor.addChild(new Sprite(new Texture({ source: new CanvasSource({ resource: this.ground, scaleMode: 'nearest' }) })));
    const put = (p: Pic, x: number, y: number, z = y) => { const s = new Sprite(p.tex); s.pivot.set(p.ax, p.ay); s.position.set(sx(x), sy(y)); s.zIndex = z; return s; };
    for (const p of m.props) this.things.addChild(put(propPic(this.atlas, p), p.x, p.y, p.type === 'fence' ? Math.max(p.y, p.y2!) - 0.3 : p.y));
    for (const b of m.buildings) {
      const outside = put(housePic(this.atlas, b), b.x, b.y), inside: Container[] = [];
      for (const f of m.furniture) if (f.building === b.id) { const s = put(furnPic(this.atlas, f), f.x, f.y, f.type === 'bed' ? f.y - 1.2 : f.y); inside.push(s); }
      for (const q of b.pieces) {
        const g = new Graphics(), h = q.kind === 'window' ? 0.7 : 1.15, ny = Math.abs(q.x2 - q.x1) / 0.5, n = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1, ox = (-(q.y2 - q.y1) / n) * 0.13, oy = ((q.x2 - q.x1) / n) * 0.13, s = oy < 0 ? -1 : 1;
        const A = [q.x1 + ox * s, q.y1 + oy * s], B = [q.x2 + ox * s, q.y2 + oy * s], C = [q.x2 - ox * s, q.y2 - oy * s], D = [q.x1 - ox * s, q.y1 - oy * s], P = (v: number[], z: number) => [sx(v[0]), sy(v[1], z)];
        g.poly([...P(A, 0), ...P(B, 0), ...P(B, h), ...P(A, h)]).fill(shade(b.wall, 0.55 + ny * 0.2)); g.poly([...P(A, h), ...P(B, h), ...P(C, h), ...P(D, h)]).fill(q.kind === 'window' ? '#a9c4d2' : '#eae6dc');
        g.zIndex = (q.y1 + q.y2) / 2; inside.push(g);
      }
      for (const s of inside) { s.visible = false; this.things.addChild(s); } this.things.addChild(outside); this.houses.push({ b, outside, inside, open: 0 });
    }
    const tex = (c: HTMLCanvasElement) => this.atlas.add(c); this.tSmoke = tex(softDot(16, 'rgba(255,255,255,0.8)')); this.tSpark = tex(softDot(12, 'rgba(255,214,120,1)'));
    { const [c, g] = canvas(3, 2); g.fillStyle = '#4b4a2a'; g.fillRect(0, 0, 3, 2); this.tPrint = tex(c); }
    this.tBlood = [0, 1, 2, 3].map(() => { const [c, g] = canvas(16, 12); for (let i = 0; i < 20; i++) { const a = Math.random() * 6.3, r = Math.random() ** 1.6 * 7; g.fillStyle = ['#8c1f1d', '#a32a24', '#6e1717'][i % 3]; const s = r < 3 ? 3 : 1; g.fillRect((8 + Math.cos(a) * r) | 0, (6 + Math.sin(a) * r * 0.75) | 0, s, s); } return tex(c); });
    this.world.addChild(this.floor, this.shadows, this.marks, this.things, this.air, this.rays);
    [this.nightC, this.nightG] = canvas(8, 8); this.nightSrc = new CanvasSource({ resource: this.nightC, scaleMode: 'linear' }); this.night = new Sprite(new Texture({ source: this.nightSrc })); this.night.blendMode = 'multiply';
    const flake = tex((() => { const [c, g] = canvas(2, 2); g.fillStyle = '#fff'; g.fillRect(0, 0, 2, 2); return c; })());
    for (let i = 0; i < 45; i++) { const s = new Sprite(flake), z = 0.5 + Math.random() * 0.6; s.scale.set(z); s.tint = 0xfff4c2; s.alpha = 0.2 + Math.random() * 0.35; s.position.set(Math.random() * 3000, Math.random() * 2000); this.moteBox.addChild(s); this.motes.push({ s, v: 4 + Math.random() * 9, z }); }
    app.stage.addChild(this.world, this.night, this.moteBox, this.over); this.centre(m.spawn);
  }

  // ---------- camera ----------
  toScreen(x: number, y: number, z = 0) { return { x: (sx(x) - this.cam.x) * this.cam.zoom, y: (sy(y, z) - this.cam.y) * this.cam.zoom }; }
  toWorld(x: number, y: number): Pt { return { x: (x / this.cam.zoom + this.cam.x) / PPM, y: (y / this.cam.zoom + this.cam.y) / PPM / K }; }
  centre(p: Pt) { this.cam.x = sx(p.x) - this.app.screen.width / 2 / this.cam.zoom; this.cam.y = sy(p.y) - this.app.screen.height / 2 / this.cam.zoom; this.clamp(); }
  pan(dx: number, dy: number) { this.cam.x += dx / this.cam.zoom; this.cam.y += dy / this.cam.zoom; this.clamp(); }
  zoomAt(x: number, y: number, f: number) { const a = this.cam.zoom, b = Math.max(0.55, Math.min(4, a * f)); this.cam.x += x / a - x / b; this.cam.y += y / a - y / b; this.cam.zoom = b; this.clamp(); }
  private clamp() { const { width, height } = this.app.screen, z = this.cam.zoom, fit = (v: number, view: number, size: number) => view > size ? (size - view) / 2 : Math.max(0, Math.min(size - view, v)); this.cam.x = fit(this.cam.x, width / z, W * PPM); this.cam.y = fit(this.cam.y, height / z, H * PPM * K); }

  // ---------- what is under the cursor ----------
  pick(x: number, y: number): Pick_ {
    let best: Unit | null = null, bd = 17 * Math.max(1, this.cam.zoom * 0.8);
    for (const u of [...this.w.survivors, ...this.w.zombies]) { if (u.dead || !this.w.visible.has(u.id)) continue; const p = this.toScreen(u.x, u.y, (u.kind === 'survivor' && (u.downed || u.asleep)) ? 0.2 : 0.9), d = Math.hypot(p.x - x, (p.y - y) * 0.75); if (d < bd) { bd = d; best = u; } }
    if (best) return { kind: 'unit', unit: best };
    const g = this.toWorld(x, y), m = this.w.map, here = m.inside[idx(g.x, g.y)] ?? -1;
    let c = -1, cd = 1.1; for (const k of m.containers) { if (k.building >= 0 && !this.houses[k.building].open) continue; if (k.corpse && !k.items.length) continue; const p = this.toWorld(x, y + 0.5 * ZK * PPM * this.cam.zoom), d = dist(k, p); if (d < cd) { cd = d; c = k.id; } }
    if (c >= 0) return { kind: 'container', id: c };
    for (const h of this.houses) if (!h.open) { const p = this.toWorld(x, y + h.b.height * 0.8 * ZK * PPM * this.cam.zoom); if (inRect(h.b, g.x, g.y) || inRect(h.b, p.x, p.y)) return { kind: 'building', id: h.b.id }; }
    if (dist(g, m.well) < 1.6) return { kind: 'well' }; const i = idx(g.x, g.y); if (i >= 0 && m.water[i] && here < 0) return { kind: 'river', pos: g };
    return { kind: 'ground', pos: g };
  }

  // ---------- frame ----------
  private frames(k: Look): Texture[] {
    const key = JSON.stringify(k); let f = this.sheets.get(key); if (f) return f;
    const src = sheet(k); this.looks.set(key, src); f = []; for (let p = 0; p < 8; p++) for (let d = 0; d < DIRS; d++) f.push(new Texture({ source: src, frame: new Rectangle(d * CELLW, p * CELLH, CELLW, CELLH) })); this.sheets.set(key, f); return f;
  }
  look(s: Survivor): Look { return { ...survivorLook(s.look), zombie: false, noL: s.lost.left, noR: s.lost.right, weapon: s.gun && s.bag.ammo > 0 ? (GUNS[s.gun].twoHanded ? 'long' : 'gun') : s.melee === 'fists' ? 'none' : s.melee === 'knife' ? 'blade' : 'bat' }; }
  portrait(s: Survivor): HTMLCanvasElement { const f = this.frames(this.look(s))[2]; const [c, g] = canvas(22, 22); g.drawImage((f.source as CanvasSource).resource as HTMLCanvasElement, 2 * CELLW + 9, 1, 22, 22, 0, 0, 22, 22); return c; }
  private puff(t: Texture, x: number, y: number, z: number, o: Partial<Puff> & { tint?: number; size?: number; add?: boolean }) { if (this.puffs.length > 500) return; const s = new Sprite(t); s.anchor.set(0.5); s.position.set(sx(x), sy(y, z)); s.tint = o.tint ?? 0xffffff; s.scale.set(o.size ?? 0.5); if (o.add) s.blendMode = 'add'; this.air.addChild(s); this.puffs.push({ s, vx: o.vx ?? 0, vy: o.vy ?? 0, t: 0, life: o.life ?? 1, grow: o.grow ?? 0, a: o.a ?? 0.8 }); }
  private stamp(list: Sprite[], at: number, max: number, t: Texture, x: number, y: number, rot: number, a: number) { let s = list[at % max]; if (!s) { s = new Sprite(t); s.anchor.set(0.5); list.push(s); this.floor.addChild(s); } s.texture = t; s.position.set(sx(x), sy(y)); s.rotation = rot; s.alpha = a; }

  update(dt: number, alpha: number, ui: UiState) {
    const w = this.w, { width, height } = this.app.screen; this.clock += dt; const run = ui.paused ? 0 : dt;
    this.world.scale.set(this.cam.zoom); this.world.position.set(Math.round(-this.cam.x * this.cam.zoom), Math.round(-this.cam.y * this.cam.zoom));
    for (const f of w.fx.splice(0)) {
      if (f.type === 'shot') { this.tracers.push({ ...f, t: 0.09 }); this.flashes.push({ x: f.x, y: f.y, t: 0.12 }); const a = Math.atan2(f.y2 - f.y, f.x2 - f.x); this.puff(this.tSpark, f.x + Math.cos(a) * 0.9, f.y + Math.sin(a) * 0.9, 1.15, { life: 0.1, size: 0.9, add: true, a: 1 }); for (let i = 0; i < 3; i++) this.puff(this.tSmoke, f.x + Math.cos(a) * 0.9, f.y + Math.sin(a) * 0.9, 1.2, { vx: 8 + Math.random() * 12, vy: -6 - Math.random() * 8, life: 0.9, size: 0.2, grow: 0.5, a: 0.5 }); }
      else if (f.type === 'blood') for (let i = 0; i < f.n; i++) { this.stamp(this.stains, this.stainAt++, 500, this.tBlood[(Math.random() * 4) | 0], f.x + (Math.random() - 0.5) * (0.4 + f.n * 0.25), f.y + (Math.random() - 0.5) * (0.4 + f.n * 0.25), 0, 0.85); }
      else if (f.type === 'arm') { this.stamp(this.stains, this.stainAt++, 500, this.tBlood[0], f.x + 0.5, f.y + 0.4, 1, 1); }
      else if (f.type === 'noise') this.rings.push({ x: f.x, y: f.y, r: f.r, t: 0 });
      else if (f.type === 'door') for (let i = 0; i < 14; i++) this.puff(this.tSmoke, f.x, f.y, 0.5 + Math.random(), { vx: (Math.random() - 0.5) * 60, vy: (Math.random() - 0.5) * 40, life: 0.6, size: 0.18, tint: 0x6b4b34, a: 1 });
    }
    // Roofs lift off wherever one of yours is inside.
    const squad = w.squad; for (const h of this.houses) { const open = squad.some((s) => inRect(h.b, s.x, s.y, 0.2)); if (open !== !!h.open) { h.open = open ? 1 : 0; for (const s of h.inside) s.visible = open; } const to = open ? 0 : 1; h.outside.alpha += (to - h.outside.alpha) * Math.min(1, dt * 9); h.outside.visible = h.outside.alpha > 0.03; }
    this.units(dt, run, alpha, ui);
    for (const c of w.map.containers) if (c.corpse) { let s = this.dropped.get(c.id); if (!s) { const [cv, g] = canvas(16, 13); g.fillStyle = '#2a2420'; g.fillRect(1, 3, 13, 9); g.fillStyle = '#7a5f3c'; g.fillRect(2, 4, 11, 7); g.fillStyle = '#97794e'; g.fillRect(2, 4, 11, 2); g.fillStyle = '#e0c48a'; g.fillRect(7, 6, 2, 2); s = new Sprite(this.atlas.add(cv)); s.anchor.set(0.5); s.position.set(sx(c.x + 0.3), sy(c.y + 0.3)); this.floor.addChild(s); this.dropped.set(c.id, s); } s.visible = c.items.length > 0; }
    this.smokeT -= run; if (this.smokeT <= 0) { this.smokeT = 0.13; for (const p of w.map.props) { if (p.type === 'tank') this.puff(this.tSmoke, p.x - 0.5, p.y, 2, { vx: 14 + Math.random() * 8, vy: -20 - Math.random() * 8, life: 4.5, size: 0.35, grow: 0.5, tint: 0x3f4046, a: 0.5 }); else if (p.type === 'campfire') this.puff(this.tSmoke, p.x, p.y, 0.7, { vx: 7 + Math.random() * 5, vy: -14, life: 3, size: 0.15, grow: 0.25, tint: 0xd8dde4, a: 0.35 }); } }
    this.puffs = this.puffs.filter((p) => { p.t += run; const k = p.t / p.life; if (k >= 1) { p.s.destroy(); return false; } p.s.x += p.vx * run; p.s.y += p.vy * run; p.s.scale.set(p.s.scale.x + p.grow * run); p.s.alpha = p.a * (1 - k) * Math.min(1, k * 8 + 0.3); return true; });
    this.rays.clear(); this.tracers = this.tracers.filter((t) => { t.t -= dt; this.rays.moveTo(sx(t.x), sy(t.y, 1.15)).lineTo(sx(t.x2), sy(t.y2, 0.9)).stroke({ width: 1.2, color: 0xffe9a8, alpha: Math.max(0, t.t / 0.09) }); return t.t > 0; });
    this.markers(dt, ui); this.dusk(width, height, dt);
    for (const f of this.motes) { f.s.x += (f.v * 0.5 + 6 + Math.sin(this.clock + f.z * 40) * 14) * dt; f.s.y += (f.v * 0.4 + Math.cos(this.clock * 0.7 + f.z * 60) * 9) * dt; if (f.s.y > height) { f.s.y = -4; f.s.x = Math.random() * width; } if (f.s.x > width) f.s.x = -3; }
    this.over.clear(); if (ui.box) { const b = ui.box; this.over.rect(Math.min(b.x1, b.x2), Math.min(b.y1, b.y2), Math.abs(b.x2 - b.x1), Math.abs(b.y2 - b.y1)).fill({ color: 0xe0a43b, alpha: 0.1 }).stroke({ width: 1, color: 0xe0a43b }); }
  }

  private units(dt: number, run: number, alpha: number, _ui: UiState) {
    const w = this.w, seen = new Set<number>();
    for (const u of [...w.survivors, ...w.zombies]) {
      if (u.kind === 'survivor' && u.deadT > 900) continue; seen.add(u.id); let v = this.views.get(u.id);
      const look: Look = u.kind === 'zombie' ? (u.was ? { ...this.look(u.was), skin: '#93a582', zombie: true, weapon: 'none' } : zombieLook(u.look)) : this.look(u), key = u.kind === 'zombie' ? `z${u.was ? 'w' + u.id : u.look}` : `${u.look}${look.weapon}${look.noL}${look.noR}`;
      if (!v) { const body = new Sprite(), shadow = new Sprite(); body.pivot.set(CELLW / 2, CELLH - 10); shadow.pivot.set(CELLW / 2, CELLH - 10); shadow.tint = 0x182628; this.things.addChild(body); this.shadows.addChild(shadow); v = { body, shadow, key: '', frames: [], alpha: u.faction === 'squad' ? 1 : 0, step: 0 }; this.views.set(u.id, v); }
      if (v.key !== key) { v.key = key; v.frames = this.frames(look); }
      const lying = u.dead || (u.kind === 'survivor' && (u.downed > 0 || u.asleep)) || (u.kind === 'zombie' && !!u.was && u.stagger > 0.9), a = u.kind === 'survivor' ? u.action : null;
      const pose = lying ? POSE.lie : u.swing > 0 || a?.kind === 'shoot' && u.moving === 0 ? POSE.act : a?.running && ['loot', 'bandage', 'revive', 'cutArm', 'cutFriend', 'eat', 'drink', 'drinkAt'].includes(a.kind) && u.moving === 0 ? POSE.crouch : u.moving > 0 ? POSE.walk + (Math.floor(u.stride / 0.42) % 4) : POSE.idle;
      const d = ((Math.round((u.dir / (Math.PI * 2)) * DIRS) % DIRS) + DIRS) % DIRS, t = v.frames[pose * DIRS + d], x = u.px + (u.x - u.px) * alpha, y = u.py + (u.y - u.py) * alpha;
      v.body.texture = t; v.body.position.set(sx(x), sy(y)); v.shadow.texture = t; v.shadow.position.copyFrom(v.body.position);
      // The shadow is the figure itself, laid along the ground away from the sun.
      if (lying) v.shadow.setFromMatrix(v.body.localTransform.clone().identity()); v.shadow.position.copyFrom(v.body.position); v.shadow.skew.set(-Math.atan2(SUN.x, 0.5), 0); v.shadow.scale.set(1, 0.95);
      const b = w.map.inside[idx(x, y)] ?? -1, hidden = b >= 0 && !this.houses[b].open && u.faction !== 'squad', show = u.dead ? (hidden ? 0 : Math.min(v.alpha, Math.max(0, (100 - u.deadT) / 15))) : !hidden && w.visible.has(u.id) ? 1 : 0;
      v.alpha += (show - v.alpha) * Math.min(1, dt * 7); v.body.alpha = v.alpha; v.shadow.alpha = b >= 0 || lying ? 0 : v.alpha * 0.4 * (1 - w.dark * 0.7); v.body.visible = v.shadow.visible = v.alpha > 0.02;
      v.body.tint = u.kind === 'survivor' && u.ill && u.ill.sev > 30 ? 0xd2e8c4 : u.dead ? 0xb9b4b8 : 0xffffff; v.body.zIndex = lying && b < 0 ? y - 0.5 : this.depth(x, y);
      if (run && u.moving > 0 && b < 0 && Math.floor(u.stride / 0.55) !== v.step) { v.step = Math.floor(u.stride / 0.55); if (v.alpha > 0.4 || u.faction === 'zombie') { const s = v.step % 2 ? 0.13 : -0.13; this.stamp(this.prints, this.printAt++, 1600, this.tPrint, x - Math.sin(u.dir) * s, y + Math.cos(u.dir) * s, Math.atan2(Math.sin(u.dir) * K, Math.cos(u.dir)), 0.2); } }
    }
    for (const [id, v] of this.views) if (!seen.has(id)) { v.body.destroy(); v.shadow.destroy(); this.views.delete(id); }
  }
  /** A turned house is one picture, so decide per person whether they stand in front of it or behind it. */
  private depth(x: number, y: number) {
    let z = y; for (const h of this.houses) { const b = h.b; if (h.open || Math.abs(b.x - x) > 18 || Math.abs(b.y - y) > 18 || inRect(b, x, y)) continue; const l = toLocal(b, x, y), c = Math.cos(b.rot), s = Math.sin(b.rot); const front = (l.y > b.h && c > 0) || (l.y < 0 && -c > 0) || (l.x > b.w && s > 0.02) || (l.x < 0 && -s > 0.02); if (front) z = Math.max(z, b.y + 0.02); else z = Math.min(z, b.y - 0.02); } return z;
  }

  private markers(dt: number, ui: UiState) {
    const g = this.marks, w = this.w; g.clear(); const ell = (p: Pt, r: number, color: number, a = 1, width = 1.6) => g.ellipse(sx(p.x), sy(p.y), r * PPM, r * PPM * K).stroke({ width: width / Math.max(1, this.cam.zoom * 0.7), color, alpha: a });
    this.rings = this.rings.filter((r) => { r.t += dt * 1.6; if (r.t < 1) ell(r, r.r * r.t, 0xffffff, (1 - r.t) * 0.28, 2); return r.t < 1; });
    for (const s of w.survivors) {
      if (s.dead || !w.visible.has(s.id)) continue; const sel = ui.selected.has(s.id);
      ell(s, 0.48, s.faction === 'squad' ? (s.downed ? 0xd2452f : s.panic ? 0xf08a3c : 0xf4efe2) : s.faction === 'hostile' ? 0xd2452f : 0x57b0c4, sel ? 1 : 0.5, sel ? 2.6 : 1.4);
      if (sel) { let a: Pt = s; for (const o of s.orders) { const p = w.place(o); if (!p) continue; const c = o.kind === 'attack' ? 0xd2452f : 0xe0a43b; g.moveTo(sx(a.x), sy(a.y)).lineTo(sx(p.x), sy(p.y)).stroke({ width: 1, color: c, alpha: 0.45 }); ell(p, 0.28, c, 0.9); a = p; } }
      if (s.action?.running && !s.asleep && s.faction === 'squad') g.ellipse(sx(s.x), sy(s.y), 0.7 * PPM, 0.7 * PPM * K).stroke({ width: 1, color: 0xe0a43b, alpha: 0.35 + 0.3 * Math.sin(this.clock * 8) });
    }
    const h = ui.hover; if (h?.kind === 'unit') ell(h.unit, 0.62, h.unit.faction === 'zombie' || h.unit.faction === 'hostile' ? 0xd2452f : 0xffffff, 0.9, 2);
    if (h?.kind === 'building') { const b = w.map.buildings[h.id], q = [[0, 0], [b.w, 0], [b.w, b.h], [0, b.h]].map(([x, y]) => { const dx = x - b.w / 2, dy = y - b.h / 2; return [sx(b.x + dx * Math.cos(b.rot) - dy * Math.sin(b.rot)), sy(b.y + dx * Math.sin(b.rot) + dy * Math.cos(b.rot))]; }).flat(); g.poly(q).stroke({ width: 3, color: 0xe0a43b, alpha: 0.9 }); }
    const near = w.squad; this.rays.zIndex = 1;
    for (const c of w.map.containers) { if (c.corpse ? !c.items.length : c.searched) continue; const open = c.building >= 0 ? this.houses[c.building].open : near.some((s) => dist(s, c) < 16); if (!open) continue; const on = h?.kind === 'container' && h.id === c.id, x = sx(c.x), y = sy(c.y, 1.9) + Math.sin(this.clock * 3 + c.id) * 1.2, r = on ? 5 : 3; this.rays.poly([x, y - r, x + r, y, x, y + r, x - r, y]).fill(on ? 0xffffff : 0xe0a43b).stroke({ width: 0.8, color: 0x2a2018 }); }
  }

  private dusk(width: number, height: number, dt: number) {
    const w = this.w, dark = w.dark, S = 10, cw = Math.ceil(width / S), ch = Math.ceil(height / S), h = w.hour; this.flashes = this.flashes.filter((f) => (f.t -= dt) > 0); this.night.visible = dark > 0.01; if (!this.night.visible) return;
    if (this.nightC.width !== cw || this.nightC.height !== ch) { this.nightC.width = cw; this.nightC.height = ch; this.nightSrc.resize(cw, ch, 1); this.night.texture.frame.width = cw; this.night.texture.frame.height = ch; this.night.texture.updateUvs(); } this.night.setSize(cw * S, ch * S);
    const g = this.nightG, warm = h > 12 ? Math.max(0, 1 - Math.abs(dark - 0.35) / 0.35) : Math.max(0, 1 - Math.abs(dark - 0.5) / 0.5) * 0.6, c = (d: number, wm: number) => Math.round(255 + (d - 255) * dark + wm * warm);
    g.globalCompositeOperation = 'source-over'; g.fillStyle = `rgb(${c(66, 30)},${c(80, -6)},${c(128, -44)})`; g.fillRect(0, 0, cw, ch); g.globalCompositeOperation = 'lighter';
    const glow = (p: Pt, r: number, col: string, a: number) => { const q = this.toScreen(p.x, p.y, 0.6), R = (r * PPM * this.cam.zoom) / S, x = q.x / S, y = q.y / S; if (x < -R || y < -R || x > cw + R || y > ch + R) return; g.save(); g.translate(x, y); g.scale(1, K); const k = g.createRadialGradient(0, 0, 0, 0, 0, R); k.addColorStop(0, `rgba(${col},${a})`); k.addColorStop(0.55, `rgba(${col},${a * 0.45})`); k.addColorStop(1, `rgba(${col},0)`); g.fillStyle = k; g.fillRect(-R, -R, R * 2, R * 2); g.restore(); };
    const f = 0.95 + Math.sin(this.clock * 9) * 0.03 + Math.sin(this.clock * 23) * 0.02; for (const s of w.squad) if (!s.dead) glow(s, s.asleep ? 3 : 9.5, '190,146,84', 0.85 * dark * f); for (const p of w.map.props) if (p.type === 'campfire') glow(p, 9 * f, '220,140,60', 0.8 * dark); else if (p.type === 'tank') glow(p, 5 * f, '200,90,40', 0.5 * dark); for (const x of this.flashes) glow(x, 14, '255,220,150', 0.9);
    this.nightSrc.update();
  }
}
