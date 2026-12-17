import { portrait } from './portrait';
import { Combat, bloodMark } from './combat';
import { Application, CanvasSource, Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import { H, W, idx, inRect, toLocal, type Building, type Pt } from '../sim/map';
import { GUNS } from '../sim/items';
import type { Survivor, Unit } from '../sim/types';
import { dist, type World } from '../sim/world';
import { status } from '../sim/vehicles';
import { BUILDS, canPlace } from '../sim/camp';
import { doorMax, isTree } from '../sim/solid';
import type { Animal, BuildId, Vehicle } from '../sim/types';
import type { ItemId } from '../sim/items';
import { ANIM_H, ANIM_W, VDIRS, animalSheet, rubblePic, structPic, stumpPic, vehiclePic } from './art';
import { Atlas, CELLH, CELLW, DIRS, FOOT, K, POSE, POSES, PPM, SUN, ZK, canvas, furnPic, housePic, paintGround, propPic, shade, sheet, softDot, survivorLook, sx, sy, zombieLook, type Look, type Pic } from './art';

interface HouseView { b: Building; outside: Sprite; inside: Container[]; open: number }
interface View { body: Sprite; shadow: Sprite; key: string; frames: Texture[]; alpha: number; step: number }
interface Puff { s: Sprite; vx: number; vy: number; t: number; life: number; grow: number; a: number }
export interface UiState { selected: Set<number>; hover: Pick_ | null; box: { x1: number; y1: number; x2: number; y2: number } | null; paused: boolean; mode: Mode | null; cursor: Pt | null; target: Pick_ | null }
/** What the next click on the map will do, when it is not an ordinary order. */
export type Mode = { kind: 'build'; build: BuildId; rot: number } | { kind: 'aim'; unit: number; item: ItemId } | { kind: 'ram' };
export type Pick_ = { kind: 'vehicle'; v: Vehicle } | { kind: 'animal'; a: Animal } | { kind: 'struct'; id: number } | { kind: 'pump'; id: number } | { kind: 'solid'; id: number } | { kind: 'unit'; unit: Unit } | { kind: 'container'; id: number } | { kind: 'building'; id: number } | { kind: 'well' } | { kind: 'river'; pos: Pt } | { kind: 'ground'; pos: Pt };

const put2 = (p: Pic, x: number, y: number) => { const s = new Sprite(p.tex); s.pivot.set(p.ax, p.ay); s.position.set(sx(x), sy(y)); s.zIndex = y; return s; };

export class Renderer {
  cam = { x: 0, y: 0, zoom: 1.3 }; ground!: HTMLCanvasElement;
  private world = new Container(); private floor = new Container(); private shadows = new Container(); private things = new Container({ sortableChildren: true }); private air = new Container(); private marks = new Graphics(); private over = new Graphics(); private rays = new Graphics();
  private motes: { s: Sprite; v: number; z: number }[] = []; private moteBox = new Container();
  private propS: Sprite[] = []; private pieceS: { s: Graphics; solid: number }[] = []; private extra: Container[] = []; private built = -1; private structS = new Map<number, Sprite>(); private carS = new Map<number, Sprite>(); private beasts = new Map<number, { s: Sprite; f: Texture[] }>(); private falling: { s: Sprite; t: number; dir: number }[] = []; private weatherG = new Graphics(); private fog = new Graphics(); private ghost = new Graphics(); private damagedAt = 0;
  private houses: HouseView[] = []; private views = new Map<number, View>(); private sheets = new Map<string, Texture[]>();
  private prints: Sprite[] = []; private printAt = 0; private stains: Sprite[] = []; private stainAt = 0; private puffs: Puff[] = []; private combat: Combat; private rings: { x: number; y: number; r: number; t: number }[] = []; private flashes: { x: number; y: number; t: number }[] = [];
  private atlas = new Atlas(); private tSmoke!: Texture; private tPrint!: Texture; private tBlood!: Texture[]; private tSpark!: Texture;
  private night!: Sprite; private nightC!: HTMLCanvasElement; private nightG!: CanvasRenderingContext2D; private nightSrc!: CanvasSource; private clock = 0; private dropped = new Map<number, Sprite>(); private smokeT = 0;

  constructor(private app: Application, private w: World) {
    const buildings = new Atlas(2);
    const m = w.map; this.ground = paintGround(m);
    this.floor.addChild(new Sprite(new Texture({ source: new CanvasSource({ resource: this.ground, scaleMode: 'linear' }) })));
    const put = (p: Pic, x: number, y: number, z = y) => { const s = new Sprite(p.tex); s.pivot.set(p.ax, p.ay); s.position.set(sx(x), sy(y)); s.zIndex = z; return s; };
    for (const p of m.props) this.addProp(p);
    const poles = m.props.filter(p=>p.type==='pole');
    const cables = new Graphics();
    for(let i=1;i<poles.length;i++){
      const a=poles[i-1], b=poles[i];
      if(dist(a,b)>19) continue;
      for(const side of [-.6,.6]){
        const x1=sx(a.x+side), x2=sx(b.x+side), y1=sy(a.y,5.75), y2=sy(b.y,5.75);
        cables.moveTo(x1,y1).quadraticCurveTo((x1+x2)/2,(y1+y2)/2+22,x2,y2);
      }
    }
    cables.stroke({width:.86,color:0x211c16,alpha:.76});
    this.air.addChild(cables);
    for (const b of m.buildings) {
      const outside = put(housePic(buildings, b), b.x, b.y), inside: Container[] = [];
      for (const f of m.furniture) if (f.building === b.id) { const s = put(furnPic(this.atlas, f), f.x, f.y, f.type === 'bed' ? f.y - 1.2 : f.y); inside.push(s); }
      for (const q of b.pieces) {
        const g = new Graphics(), h = q.kind === 'window' ? 0.7 : 1.15, ny = Math.abs(q.x2 - q.x1) / 0.5, n = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1, ox = (-(q.y2 - q.y1) / n) * 0.13, oy = ((q.x2 - q.x1) / n) * 0.13, s = oy < 0 ? -1 : 1;
        const A = [q.x1 + ox * s, q.y1 + oy * s], B = [q.x2 + ox * s, q.y2 + oy * s], C = [q.x2 - ox * s, q.y2 - oy * s], D = [q.x1 - ox * s, q.y1 - oy * s], P = (v: number[], z: number) => [sx(v[0]), sy(v[1], z)];
        g.poly([...P(A, 0), ...P(B, 0), ...P(B, h), ...P(A, h)]).fill(shade(b.wall, 0.55 + ny * 0.2)); g.poly([...P(A, h), ...P(B, h), ...P(C, h), ...P(D, h)]).fill(q.kind === 'window' ? '#a9c4d2' : '#eae6dc');
        g.zIndex = (q.y1 + q.y2) / 2; inside.push(g); this.pieceS.push({ s: g, solid: q.solid });
      }
      for (const s of inside) { s.visible = false; this.things.addChild(s); } this.things.addChild(outside); this.houses.push({ b, outside, inside, open: 0 });
    }
    const tex = (c: HTMLCanvasElement) => this.atlas.add(c); this.tSmoke = tex(softDot(16, 'rgba(255,255,255,0.8)')); this.tSpark = tex(softDot(12, 'rgba(255,214,120,1)'));
    { const [c, g] = canvas(3, 2); g.fillStyle = '#4b4a2a'; g.fillRect(0, 0, 3, 2); this.tPrint = tex(c); }
    this.tBlood = Array.from({length: 6}, () => bloodMark(this.atlas));
    this.combat = new Combat(this.atlas, this.air, this.floor);
    this.world.addChild(this.floor, this.shadows, this.marks, this.things, this.air, this.rays, this.ghost);
    [this.nightC, this.nightG] = canvas(8, 8); this.nightSrc = new CanvasSource({ resource: this.nightC, scaleMode: 'linear' }); this.night = new Sprite(new Texture({ source: this.nightSrc })); this.night.blendMode = 'multiply';
    const flake = tex((() => { const [c, g] = canvas(2, 2); g.fillStyle = '#fff'; g.fillRect(0, 0, 2, 2); return c; })());
    for (let i = 0; i < 45; i++) { const s = new Sprite(flake), z = 0.5 + Math.random() * 0.6; s.scale.set(z); s.tint = 0xfff4c2; s.alpha = 0.2 + Math.random() * 0.35; s.position.set(Math.random() * 3000, Math.random() * 2000); this.moteBox.addChild(s); this.motes.push({ s, v: 4 + Math.random() * 9, z }); }
    app.stage.addChild(this.world, this.night, this.fog, this.weatherG, this.moteBox, this.over); this.centre(m.spawn);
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
    for (const u of [...this.w.survivors, ...this.w.zombies]) { if (u.dead || !this.w.visible.has(u.id) || (u.kind === 'survivor' && u.vehicle !== null)) continue; const p = this.toScreen(u.x, u.y, (u.kind === 'survivor' && (u.downed || u.asleep)) ? 0.2 : 0.9), d = Math.hypot(p.x - x, (p.y - y) * 0.75); if (d < bd) { bd = d; best = u; } }
    if (best) return { kind: 'unit', unit: best };
    for (const v of this.w.vehicles) { const p = this.toScreen(v.x, v.y, 0.6); if (Math.hypot(p.x - x, (p.y - y) * 1.2) < (v.kind === 'motorbike' || v.kind === 'bicycle' ? 17 : 34) * Math.max(0.6, this.cam.zoom * 0.7)) return { kind: 'vehicle', v }; }
    for (const a of this.w.animals) { if (a.dead || !this.seen(a)) continue; const p = this.toScreen(a.x, a.y, 0.5); if (Math.hypot(p.x - x, p.y - y) < 14 * Math.max(0.8, this.cam.zoom * 0.7)) return { kind: 'animal', a }; }
    const g = this.toWorld(x, y), m = this.w.map, here = m.inside[idx(g.x, g.y)] ?? -1;
    let c = -1, cd = 1.1; for (const k of m.containers) { if (k.building >= 0 && !this.houses[k.building].open) continue; if (k.corpse && !k.items.length) continue; const p = this.toWorld(x, y + 0.5 * ZK * PPM * this.cam.zoom), d = dist(k, p); if (d < cd) { cd = d; c = k.id; } }
    if (c >= 0) return { kind: 'container', id: c };
    for (const h of this.houses) if (!h.open) { const p = this.toWorld(x, y + h.b.height * 0.8 * ZK * PPM * this.cam.zoom); if (inRect(h.b, g.x, g.y) || inRect(h.b, p.x, p.y)) return { kind: 'building', id: h.b.id }; }
    for (const t of this.w.structs) if (dist(t, { x: g.x, y: g.y + 0.3 }) < 1.1) return { kind: 'struct', id: t.id };
    const pump = this.w.pumps.findIndex((p) => dist(p, { x: g.x, y: g.y + 0.5 }) < 1); if (pump >= 0) return { kind: 'pump', id: pump };
    if (dist(g, m.well) < 1.6) return { kind: 'well' }; const i = idx(g.x, g.y); if (i >= 0 && m.water[i] && here < 0) return { kind: 'river', pos: g };
    let so = -1, sd = 1; for (const q of m.solids) if (q.hp > 0 && q.kind !== 'wall' && Math.abs(q.x - g.x) < 3) { const d = dist(q, { x: g.x, y: g.y + (isTree(q) ? 0.5 : 0.2) }) - (q.kind === 'logs' || q.kind === 'wreck' ? 1 : 0); if (d < sd) { sd = d; so = q.id; } } if (so >= 0) return { kind: 'solid', id: so };
    return { kind: 'ground', pos: g };
  }

  // ---------- frame ----------
  private frames(k: Look): Texture[] {
    const key = JSON.stringify(k); let f = this.sheets.get(key); if (f) return f;
    const src = sheet(k); f = []; for (let p = 0; p < POSES; p++) for (let d = 0; d < DIRS; d++) f.push(new Texture({ source: src, frame: new Rectangle(d * CELLW, p * CELLH, CELLW, CELLH) })); this.sheets.set(key, f); return f;
  }
  look(s: Survivor): Look { return { ...survivorLook(s.look, s.figure), zombie: false, hook: s.hook, type: 'walker', noL: s.lost.left, noR: s.lost.right, weapon: s.gun && s.bag.ammo > 0 ? (GUNS[s.gun].twoHanded ? 'long' : 'gun') : s.melee === 'fists' ? 'none' : s.melee === 'knife' ? 'blade' : s.melee === 'spear' ? 'spear' : 'bat' }; }
  private seen(p: Pt) { return this.w.squad.some((s) => dist(s, p) < this.w.sight + 6); }
  portrait(s: Survivor) { return portrait(this.look(s)); }
  private puff(t: Texture, x: number, y: number, z: number, o: Partial<Puff> & { tint?: number; size?: number; add?: boolean }) { if (this.puffs.length > 700) return; const s = new Sprite(t); s.anchor.set(0.5); s.position.set(sx(x), sy(y, z)); s.tint = o.tint ?? 0xffffff; s.scale.set(o.size ?? 0.5); if (o.add) s.blendMode = 'add'; this.air.addChild(s); this.puffs.push({ s, vx: o.vx ?? 0, vy: o.vy ?? 0, t: 0, life: o.life ?? 1, grow: o.grow ?? 0, a: o.a ?? 0.8 }); }
  private stamp(list: Sprite[], at: number, max: number, t: Texture, x: number, y: number, rot: number, a: number, scale = 1) { let s = list[at % max]; if (!s) { s = new Sprite(t); s.anchor.set(0.5); list.push(s); this.floor.addChild(s); } s.texture = t; s.position.set(sx(x), sy(y)); s.rotation = rot; s.alpha = a; s.scale.set(scale); }

  update(dt: number, alpha: number, ui: UiState) {
    const w = this.w, { width, height } = this.app.screen; this.clock += dt; const run = ui.paused ? 0 : dt;
    this.world.scale.set(this.cam.zoom); this.world.position.set(Math.round(-this.cam.x * this.cam.zoom), Math.round(-this.cam.y * this.cam.zoom));
    for (const f of w.fx.splice(0)) {
      if (f.type === 'shot') {
        this.combat.shot(f);
        this.flashes.push({x:f.x,y:f.y,t:.17});
      } else if (f.type === 'blood' || f.type === 'arm') {
        if(f.type==='blood' && f.dir===undefined && w.flames.some(fire=>dist(f,fire)<fire.r)){
          this.combat.embers(f.x,f.y);
          continue;
        }
        const dir = f.type === 'blood' && f.dir !== undefined ? f.dir : Math.random()*Math.PI*2;
        const n = f.type === 'arm' ? 2 : f.n;
        this.combat.blood(f.x,f.y,dir,n,f.type === 'blood' ? f.height ?? 1 : 1);
        for(let i=0;i<Math.min(n,3);i++){
          const d = .19 + Math.random()*.55*i;
          this.stamp(this.stains,this.stainAt++,500,this.tBlood[Math.floor(Math.random()*this.tBlood.length)],
            f.x+Math.cos(dir)*d,f.y+Math.sin(dir)*d,Math.atan2(Math.sin(dir)*K,Math.cos(dir)),.84,i===0 ? .54+n*.1 : .28+Math.random()*.43);
        }
      }
      else if (f.type === 'noise') this.rings.push({ x: f.x, y: f.y, r: f.r, t: 0 });
      else if (f.type === 'dust') for (let i = 0; i < 4; i++) this.puff(this.tSmoke, f.x, f.y, 0.6, { vx: (Math.random() - 0.5) * 20, vy: -8, life: 0.5, size: 0.16, tint: 0xd9cfae, a: 0.7 });
      else if (f.type === 'gas') for (let i = 0; i < 26; i++) this.puff(this.tSmoke, f.x, f.y, 0.5, { vx: (Math.random() - 0.5) * 70, vy: (Math.random() - 0.5) * 45, life: 2.4, size: 0.5, grow: 0.5, tint: 0x9db83c, a: 0.5 });
      else if (f.type === 'boom') {
        this.combat.blast(f.x,f.y);
        this.flashes.push({x:f.x,y:f.y,t:.68});
      }
      else if (f.type === 'debris') for (let i = 0; i < 6; i++) this.puff(this.tSmoke, f.x, f.y, 0.5 + Math.random() * 0.6, { vx: (Math.random() - 0.5) * 50, vy: (Math.random() - 0.6) * 40, life: 0.5, size: 0.11, tint: f.wood ? 0xa07a4c : 0x9a978f, a: 1 });
      else if (f.type === 'fell') { const q = w.map.solids[f.solid], s = this.propS[q.prop]; if (s) this.falling.push({ s, t: 0, dir: Math.random() < 0.5 ? -1 : 1 }); const st = put2(stumpPic(this.atlas), q.x, q.y); this.things.addChild(st); for (let i = 0; i < 12; i++) this.puff(this.tSmoke, q.x, q.y, 2 + Math.random() * 2, { vx: (Math.random() - 0.5) * 60, vy: 10, life: 0.9, size: 0.1, tint: 0x6f9a48, a: 1 }); }
      else if (f.type === 'door') for (let i = 0; i < 14; i++) this.puff(this.tSmoke, f.x, f.y, 0.5 + Math.random(), { vx: (Math.random() - 0.5) * 60, vy: (Math.random() - 0.5) * 40, life: 0.6, size: 0.18, tint: 0x6b4b34, a: 1 });
    }
    // Roofs lift off wherever one of yours is inside.
    const squad = w.squad; for (const h of this.houses) { const open = squad.some((s) => inRect(h.b, s.x, s.y, 0.2)); if (open !== !!h.open) { h.open = open ? 1 : 0; for (const s of h.inside) s.visible = open; } const to = open ? 0 : 1; h.outside.alpha += (to - h.outside.alpha) * Math.min(1, dt * 9); h.outside.visible = h.outside.alpha > 0.03; }
    this.scenery(dt, run, alpha); this.units(dt, run, alpha, ui);
    for (const c of w.map.containers) if (c.corpse || c.stash) { let s = this.dropped.get(c.id); if (!s) { const [cv, g] = canvas(16, 13); g.fillStyle = '#2a2420'; g.fillRect(1, 3, 13, 9); g.fillStyle = '#7a5f3c'; g.fillRect(2, 4, 11, 7); g.fillStyle = '#97794e'; g.fillRect(2, 4, 11, 2); g.fillStyle = '#e0c48a'; g.fillRect(7, 6, 2, 2); s = new Sprite(this.atlas.add(cv)); s.anchor.set(0.5); s.position.set(sx(c.x + 0.3), sy(c.y + 0.3)); this.floor.addChild(s); this.dropped.set(c.id, s); } s.visible = c.stash ? c.building < 0 ? false : !!this.houses[c.building].open : c.items.length > 0; }
    this.smokeT -= run; if (this.smokeT <= 0) { this.smokeT = 0.13; for (const p of w.map.props) { if (p.type === 'tank') this.puff(this.tSmoke, p.x - 0.5, p.y, 2, { vx: 14 + Math.random() * 8, vy: -20 - Math.random() * 8, life: 4.5, size: 0.35, grow: 0.5, tint: 0x3f4046, a: 0.5 }); else if (p.type === 'campfire') this.puff(this.tSmoke, p.x, p.y, 0.7, { vx: 7 + Math.random() * 5, vy: -14, life: 3, size: 0.15, grow: 0.25, tint: 0xd8dde4, a: 0.35 }); } }
    this.puffs = this.puffs.filter((p) => { p.t += run; const k = p.t / p.life; if (k >= 1) { p.s.destroy(); return false; } p.s.x += p.vx * run; p.s.y += p.vy * run; p.s.scale.set(p.s.scale.x + p.grow * run); p.s.alpha = p.a * (1 - k) * Math.min(1, k * 8 + 0.3); return true; });
    this.combat.update(run);
    this.rays.clear();
    this.sky(run, width, height); this.preview(ui); this.markers(run, ui); this.dusk(width, height, run);
    for (const f of this.motes) { f.s.x += (f.v * 0.5 + 6 + Math.sin(this.clock + f.z * 40) * 14) * dt; f.s.y += (f.v * 0.4 + Math.cos(this.clock * 0.7 + f.z * 60) * 9) * dt; if (f.s.y > height) { f.s.y = -4; f.s.x = Math.random() * width; } if (f.s.x > width) f.s.x = -3; }
    this.over.clear(); if (ui.box) { const b = ui.box; this.over.rect(Math.min(b.x1, b.x2), Math.min(b.y1, b.y2), Math.abs(b.x2 - b.x1), Math.abs(b.y2 - b.y1)).fill({ color: 0xe0a43b, alpha: 0.1 }).stroke({ width: 1, color: 0xe0a43b }); }
  }

  private addProp(p: (typeof this.w.map.props)[number]) { const s = put2(propPic(this.atlas, p), p.x, p.y); s.zIndex = p.type === 'fence' ? Math.max(p.y, p.y2!) - 0.3 : p.y; this.things.addChild(s); this.propS.push(s); }
  /** Everything that can be built, broken or driven. Rebuilt only when the simulation says something changed. */
  private scenery(dt: number, run: number, alpha: number) {
    const w = this.w; while (this.propS.length < w.map.props.length) this.addProp(w.map.props[this.propS.length]);
    if (this.built !== w.rebuilt || (this.damagedAt -= dt) < 0) {
      this.built = w.rebuilt; this.damagedAt = 2; for (const s of this.extra) s.destroy(); this.extra = []; const add = (s: Container, b: number) => { (s as Container & { b?: number }).b = b; this.things.addChild(s); this.extra.push(s); };
      for (const q of w.map.solids) { if (q.hp === q.max) { const t = isTree(q) ? this.propS[q.prop] : null; if (t && !t.visible) { t.visible = true; t.alpha = 1; t.rotation = 0; } continue; } if (isTree(q) && q.hp <= 0 && this.propS[q.prop] && !this.falling.some((f) => f.s === this.propS[q.prop])) this.propS[q.prop].visible = false; const s = q.prop >= 0 ? this.propS[q.prop] : null; if (s && !isTree(q)) { s.visible = q.hp > 0; } if (q.kind === 'wall' && q.hp <= 0) { const r = put2(rubblePic(this.atlas, w.map.buildings[q.building].wall), q.x, q.y); r.zIndex = q.y + 0.35; add(r, -1); }
        if (q.kind === 'wall' && q.hp < q.max * 0.6) { const b = w.map.buildings[q.building], ps = b.pieces.filter((p) => p.solid === q.id); if (!ps.length) continue; const l = toLocal(b, q.x, q.y), side = Math.min(l.x, b.w - l.x) < Math.min(l.y, b.h - l.y), k = Math.sign(side ? l.x - b.w / 2 : l.y - b.h / 2), n = side ? { x: Math.cos(b.rot) * k, y: Math.sin(b.rot) * k } : { x: -Math.sin(b.rot) * k, y: Math.cos(b.rot) * k }, A = ps[0], B = ps[ps.length - 1], g = new Graphics() as Graphics & { back?: boolean }, P = (t: number, z: number): [number, number] => [sx(A.x1 + (B.x2 - A.x1) * t + n.x * 0.1), sy(A.y1 + (B.y2 - A.y1) * t + n.y * 0.1, z)];
          if (q.hp <= 0) g.poly([...P(0.04, 0), ...P(0, 0.9), ...P(0.12, 1.5), ...P(0.3, 1.45), ...P(0.45, 1.95), ...P(0.65, 1.7), ...P(0.8, 1.8), ...P(1, 1.1), ...P(0.95, 0)]).fill({ color: 0x1a1513 }).stroke({ width: 1.6, color: 0x0f0c0b }); else g.moveTo(...P(0.2, 0.2)).lineTo(...P(0.45, 0.8)).lineTo(...P(0.35, 1.2)).lineTo(...P(0.65, 1.8)).moveTo(...P(0.45, 0.8)).lineTo(...P(0.8, 0.6)).stroke({ width: 1.5, color: 0x1a1513, alpha: 0.85 });
          g.zIndex = n.y > 0.02 ? Math.max(q.y, b.y) + 0.3 : q.y + 0.1; g.back = n.y <= 0.02; g.renderable = true; add(g, q.building); } }
      for (const p of this.pieceS) { const q = w.map.solids[p.solid]; p.s.renderable = q.hp > 0; p.s.tint = q.hp < q.max * 0.5 ? 0xb09a88 : 0xffffff; }
      for (const d of w.map.doors) {
        if (d.building < 0 || (d.boards <= 0 && d.hp >= doorMax(d) * 0.6)) continue; const b = w.map.buildings[d.building], g = new Graphics(), z0 = d.kind === 'door' ? 0.2 : 0.8, span = d.kind === 'door' ? 1.6 : 1.1, l = (toLocal(b, d.x, d.y)), n = Math.abs(l.x) < 0.1 || Math.abs(l.x - b.w) < 0.1 ? { x: Math.cos(b.rot) * Math.sign(l.x - b.w / 2), y: Math.sin(b.rot) * Math.sign(l.x - b.w / 2) } : { x: -Math.sin(b.rot) * Math.sign(l.y - b.h / 2), y: Math.cos(b.rot) * Math.sign(l.y - b.h / 2) }, x = d.x + n.x * 0.12, y = d.y + n.y * 0.12, P = (t: number, z: number): [number, number] => [sx(x + d.dx * t), sy(y + d.dy * t, z)];
        if (d.hp <= 0) g.poly([...P(-d.len / 2, z0 - 0.1), ...P(d.len / 2, z0 - 0.1), ...P(d.len / 2, z0 + span), ...P(-d.len / 2, z0 + span)]).fill({ color: 0x14100e, alpha: 0.9 }); else if (d.hp < doorMax(d) * 0.6) g.moveTo(...P(-d.len / 3, z0 + 0.1)).lineTo(...P(0, z0 + span * 0.6)).lineTo(...P(d.len / 4, z0 + span)).stroke({ width: 1.4, color: 0x1a1412 });
        for (let i = 0; i < Math.ceil(d.boards); i++) { const z = z0 + span * [0.5, 0.2, 0.8][i], k = (i % 2 ? 0.14 : -0.1); g.moveTo(...P(-d.len / 2 - 0.1, z - k)).lineTo(...P(d.len / 2 + 0.1, z + k)).stroke({ width: 4.4, color: 0x5f4630 }).moveTo(...P(-d.len / 2 - 0.1, z - k + 0.03)).lineTo(...P(d.len / 2 + 0.1, z + k + 0.03)).stroke({ width: 2.8, color: [0xb58f5f, 0xa07c50, 0xc19c6a][i] }); }
        g.zIndex = n.y > 0.02 ? Math.max(d.y, b.y) + 0.4 : d.y + 0.1; (g as Graphics & { back?: boolean }).back = n.y <= 0.02; add(g, d.building);
      }
      for (const [id, s] of this.structS) if (!w.structs.some((t) => t.id === id)) { s.destroy(); this.structS.delete(id); }
    }
    for (const s of this.extra as (Container & { b?: number; back?: boolean })[]) if (s.back && s.b !== undefined && s.b >= 0) s.visible = !!this.houses[s.b].open;
    for (const h of this.houses) h.outside.tint = w.burnt.has(h.b.id) ? 0x5d5049 : w.burning?.building === h.b.id ? 0xffc9a0 : 0xffffff;
    for (const t of w.structs) { const pic = structPic(this.atlas, t); let s = this.structS.get(t.id); if (!s) { s = new Sprite(); this.things.addChild(s); this.structS.set(t.id, s); } s.texture = pic.tex; s.pivot.set(pic.ax, pic.ay); s.position.set(sx(t.x), sy(t.y)); s.zIndex = ['garden', 'trap', 'campfire', 'bed'].includes(t.kind) ? t.y - 0.6 : t.y; s.alpha = t.built ? 1 : 0.65 + t.progress * 0.3; if (t.built && t.door >= 0) { const d = w.map.doors[t.door]; s.tint = d.hp < doorMax(d) * 0.5 ? 0xb49a86 : 0xffffff; } if (t.kind === 'campfire' && t.built && run && Math.random() < dt * 26) this.puff(this.tSpark, t.x + (Math.random() - 0.5) * 0.4, t.y, 0.2, { vx: (Math.random() - 0.4) * 6, vy: -16 - Math.random() * 14, life: 0.55, size: 0.5, grow: -0.6, add: true, a: 0.9, tint: 0xffb45a }); }
    this.combat.flames(run,w.flames);
    if (w.burning && run) { const b = w.map.buildings[w.burning.building]; for (let i = 0; i < 3; i++) { const x = b.x + (Math.random() - 0.5) * b.w * 0.8, y = b.y + (Math.random() - 0.5) * b.h * 0.8, s = Math.random(); this.puff(s < 0.6 ? this.tSpark : this.tSmoke, x, y, 2.2 + Math.random() * 1.6, { vx: 6, vy: -28 - Math.random() * 24, life: s < 0.6 ? 0.7 : 2.6, size: s < 0.6 ? 1 : 0.6, grow: s < 0.6 ? -0.6 : 0.6, add: s < 0.6, tint: s < 0.6 ? 0xff8c3a : 0x35312f, a: s < 0.6 ? 0.9 : 0.5 }); } }
    this.falling = this.falling.filter((f) => { f.t += dt * 1.3; const k = Math.min(1, f.t * f.t); f.s.rotation = f.dir * k * 1.45; f.s.alpha = f.t > 1.2 ? Math.max(0, 1 - (f.t - 1.2) * 1.5) : 1; if (f.t > 2) { f.s.visible = false; return false; } return true; });
    for (const v of w.vehicles) { let s = this.carS.get(v.id); if (!s) { s = new Sprite(); this.things.addChild(s); this.carS.set(v.id, s); } const d = ((Math.round((v.dir / (Math.PI * 2)) * VDIRS) % VDIRS) + VDIRS) % VDIRS, pic = vehiclePic(this.atlas, v.kind, v.look, d, v.broken), x = v.px + (v.x - v.px) * alpha, y = v.py + (v.y - v.py) * alpha; s.texture = pic.tex; s.pivot.set(pic.ax, pic.ay); s.position.set(sx(x), sy(y, v.speed > 2 ? Math.abs(Math.sin(this.clock * 17)) * 0.03 : 0)); s.zIndex = this.depth(x, y) + 0.4; if (run && v.speed > 2 && Math.random() < dt * 22) this.puff(this.tSmoke, x - Math.cos(v.dir) * 1.9, y - Math.sin(v.dir) * 1.9, 0.15, { vx: (Math.random() - 0.5) * 12, vy: -5, life: 1.1, size: 0.2, grow: 0.5, tint: 0xd2bd90, a: 0.5 }); if (run && (v.broken || v.hp < 25) && v.tank && this.seen(v) && Math.random() < dt * 5) this.puff(this.tSmoke, x + Math.cos(v.dir) * 1.2, y + Math.sin(v.dir) * 1.2, 1, { vx: 5, vy: -14, life: 2, size: 0.2, grow: 0.3, tint: 0x55534f, a: 0.4 }); }
    const live = new Set<number>(); for (const a of w.animals) { live.add(a.id); let b = this.beasts.get(a.id); if (!b) { const key = `${a.species}${a.id % 3}`, f = this.sheets.get(key) ?? (() => { const src = animalSheet(a.species, a.id % 3), q: Texture[] = []; for (let r = 0; r < 5; r++) for (let d = 0; d < DIRS; d++) q.push(new Texture({ source: src, frame: new Rectangle(d * ANIM_W, r * ANIM_H, ANIM_W, ANIM_H) })); this.sheets.set(key, q); return q; })(); b = { s: new Sprite(), f }; b.s.pivot.set(ANIM_W / 2, ANIM_H - 8); this.things.addChild(b.s); this.beasts.set(a.id, b); } const x = a.px + (a.x - a.px) * alpha, y = a.py + (a.y - a.py) * alpha, d = ((Math.round((a.dir / (Math.PI * 2)) * DIRS) % DIRS) + DIRS) % DIRS, row = a.dead || a.downed > 0 ? 4 : a.moving ? 1 + (Math.floor(a.stride / 0.4) % 3) : 0; b.s.texture = b.f[row * DIRS + d]; b.s.position.set(sx(x), sy(y)); b.s.zIndex = this.depth(x, y); const ride = a.species === 'dog' && a.tame && w.vehicles.some((v) => v.riders.length && v.x === a.x && v.y === a.y), bi = w.map.inside[idx(x, y)]; b.s.visible = !ride && this.seen(a) && !(bi >= 0 && !this.houses[bi].open); } for (const [id, b] of this.beasts) if (!live.has(id)) { b.s.destroy(); this.beasts.delete(id); }
  }
  private sky(run: number, width: number, height: number) {
    const k = this.w.weather.kind, g = this.weatherG, f = this.fog; g.clear(); f.clear(); void run;
    if (k === 'rain') { const n = Math.round((width * height) / 5200); for (let i = 0; i < n; i++) { const p = (i * 0.618034) % 1, x = ((p * (width + 160) + this.clock * 90) % (width + 160)) - 80, y = (((i * 0.7548) % 1) * height + this.clock * (720 + (i % 7) * 40)) % height; g.moveTo(x, y).lineTo(x - 2.5, y - 15); } g.stroke({ width: 1, color: 0xd6e6ee, alpha: 0.35 }); f.rect(0, 0, width, height).fill({ color: 0x2f4552, alpha: 0.2 }); }
    else if (k === 'fog') { f.rect(0, 0, width, height).fill({ color: 0xd5dcd8, alpha: 0.4 }); for (let i = 0; i < 7; i++) f.ellipse(((i * 310 + this.clock * (9 + i * 2)) % (width + 900)) - 450, ((i * 0.37) % 1) * height, 420, 90).fill({ color: 0xe8ece9, alpha: 0.12 }); }
    else if (k === 'heat') f.rect(0, 0, width, height).fill({ color: 0xffb84a, alpha: 0.09 });
  }
  /** Where the thing being placed, thrown or rammed will land. */
  private preview(ui: UiState) {
    const g = this.ghost; g.clear(); const m = ui.mode; if (!m || !ui.cursor) return; const p = ui.cursor;
    if (m.kind === 'build') { const b = BUILDS[m.build], ok = canPlace(this.w, m.build, p.x, p.y, m.rot), c = Math.cos(m.rot), s = Math.sin(m.rot), q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [p.x + (x * b.w * c) / 2 - (y * b.h * s) / 2, p.y + (x * b.w * s) / 2 + (y * b.h * c) / 2]); g.poly(q.flatMap(([x, y]) => [sx(x), sy(y)])).fill({ color: ok ? 0xf0c766 : 0xd2452f, alpha: 0.45 }).stroke({ width: 1.6, color: ok ? 0xfff2cf : 0xff8a70 }); if (['wall', 'gate', 'tower'].includes(m.build)) g.poly(q.flatMap(([x, y]) => [sx(x), sy(y, m.build === 'tower' ? 2.5 : 1.2)])).stroke({ width: 1, color: ok ? 0xfff2cf : 0xff8a70, alpha: 0.6 }); }
    else { const r = m.kind === 'aim' ? (m.item === 'molotov' ? 2.6 : m.item === 'alarm' ? 1 : 0.6) : 1.2; g.ellipse(sx(p.x), sy(p.y), r * PPM, r * PPM * K).fill({ color: 0xd2452f, alpha: 0.2 }).stroke({ width: 1.6, color: 0xff8a70 }); for (const u of this.w.squad) if (m.kind === 'aim' ? u.id === m.unit : ui.selected.has(u.id) && u.vehicle !== null) g.moveTo(sx(u.x), sy(u.y)).lineTo(sx(p.x), sy(p.y)).stroke({ width: 1, color: 0xff8a70, alpha: 0.7 }); }
  }

  private units(dt: number, run: number, alpha: number, _ui: UiState) {
    const w = this.w, seen = new Set<number>();
    for (const u of [...w.survivors, ...w.zombies]) {
      if (u.kind === 'survivor' && u.deadT > 900) continue;
      let v = this.views.get(u.id);
      if (!v && u.faction !== 'squad' && !w.visible.has(u.id)) continue;
      seen.add(u.id);
      const look: Look = u.kind === 'zombie' ? (u.was ? { ...this.look(u.was), skin: '#93a582', zombie: true, weapon: 'none' } : zombieLook(u.look, u.figure, u.type)) : this.look(u), key = u.kind === 'zombie' ? `z${u.was ? 'w' + u.id : u.look + u.figure + u.type}` : `${u.look}${u.figure}${look.weapon}${look.noL}${look.noR}${look.hook}`;
      if (!v) { const body = new Sprite(), shadow = new Sprite(); body.pivot.set(CELLW / 2, CELLH - FOOT); shadow.pivot.set(CELLW / 2, CELLH - FOOT); shadow.tint = 0x182628; this.things.addChild(body); this.shadows.addChild(shadow); v = { body, shadow, key: '', frames: [], alpha: u.faction === 'squad' ? 1 : 0, step: 0 }; this.views.set(u.id, v); }
      if (v.key !== key) { v.key = key; v.frames = this.frames(look); }
      const lying = u.dead || (u.kind === 'survivor' && (u.downed > 0 || u.asleep)) || (u.kind === 'zombie' && !!u.was && u.stagger > 0.9), a = u.kind === 'survivor' ? u.action : null;
      const shot = a?.kind === 'shoot' || (a?.kind === 'hunt' && (look.weapon === 'long' || look.weapon === 'gun'));
      const collapse = u.kind === 'zombie' && u.dead && u.deadT < .38 && u.type !== 'crawler';
      const pose = collapse ? (u.deadT < .12 ? POSE.flinch : POSE.fall) :
        lying ? POSE.lie :
        u.kind === 'zombie' && u.stagger > .21 && u.stagger <= .45 ? POSE.flinch :
        shot && u.swing > .065 ? POSE.recoil :
        u.swing > 0 && u.swing < .16 && !shot ? POSE.follow :
        u.swing > 0 || shot && u.moving === 0 ? POSE.act : a?.running && ['loot', 'bandage', 'revive', 'cutArm', 'cutFriend', 'eat', 'drink', 'drinkAt', 'mourn', 'sulk', 'craft', 'cook', 'sit', 'harvest', 'fish', 'saveDog', 'feedDog', 'console'].includes(a.kind) && u.moving === 0 ? POSE.crouch : u.moving > 0 ? POSE.walk + (Math.floor(u.stride / (u.kind==='zombie' && u.type!=='sprinter' ? .31 : .42)) % 4) : POSE.idle;
      const riding = u.kind === 'survivor' && u.vehicle !== null ? w.vehicles.find((q) => q.id === u.vehicle) : undefined;
      const d = ((Math.round(((riding?.dir ?? u.dir) / (Math.PI * 2)) * DIRS) % DIRS) + DIRS) % DIRS, t = v.frames[pose * DIRS + d], x = u.px + (u.x - u.px) * alpha, y = u.py + (u.y - u.py) * alpha;
      v.body.texture = riding ? v.frames[POSE.crouch * DIRS + d] : t; v.body.position.set(sx(x), sy(y, riding ? 0.5 : u.kind === 'survivor' && u.action?.kind === 'watch' && w.structs.some((q) => q.kind === 'tower' && q.built && dist(q, u) < 1.4) ? 2.5 : 0)); v.shadow.texture = t; v.shadow.position.copyFrom(v.body.position);
      // Pivot at planted feet. Recovery, stagger and breathing use simulation time.
      const wave = Math.sin(u.stride * 4 + u.id);
      const shamble = u.kind === 'zombie' && !lying && u.type !== 'crawler';
      const kick = shot ? Math.max(0,(u.swing-.03)/.15) : 0;
      const push = shamble ? Math.sin(Math.min(1,u.swing/.35)*Math.PI) * .22 : 0;
      v.body.rotation = collapse ? Math.cos(u.dir)*.32 :
        shamble ? .058*(u.moving ? wave : Math.sin(w.time*2.7+u.id)) :
        -kick*.068*Math.cos(u.dir);
      v.body.scale.y = !lying && !u.moving ? 1 + .014*Math.sin(w.time*3+u.id) : 1;
      v.body.x += sx((push-kick*.08)*Math.cos(u.dir));
      v.body.y += sy((push-kick*.08)*Math.sin(u.dir));
      // The shadow is the figure itself, laid along the ground away from the sun.
      v.shadow.position.copyFrom(v.body.position); v.shadow.skew.set(-Math.atan2(SUN.x, -SUN.y*K), 0); v.shadow.scale.set(1, Math.hypot(SUN.x,SUN.y*K)/ZK);
      const b = w.map.inside[idx(x, y)] ?? -1, hidden = b >= 0 && !this.houses[b].open && u.faction !== 'squad', inCar = !!riding && riding.seats > 2, show = inCar ? 0 : u.dead ? (hidden ? 0 : Math.min(v.alpha, Math.max(0, (100 - u.deadT) / 15))) : !hidden && w.visible.has(u.id) ? 1 : 0;
      v.alpha += (show - v.alpha) * Math.min(1, dt * 7); v.body.alpha = v.alpha; v.shadow.alpha = b >= 0 || (lying && !collapse) ? 0 : v.alpha * 0.61 * (1 - w.dark * 0.7); v.body.visible = v.shadow.visible = v.alpha > 0.02;
      v.body.tint = u.kind === 'survivor' && u.ill && u.ill.sev > 30 ? 0xd2e8c4 : u.dead ? 0x958682 : u.kind === 'zombie' && u.hp < u.max*.48 ? 0xedb3a5 : 0xffffff; v.body.zIndex = lying && b < 0 ? y - 0.5 : this.depth(x, y) + (riding || v.body.y < sy(y) - 20 ? 0.9 : 0);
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
    this.rings = this.rings.filter((r) => { r.t += dt * 1.6; if (r.t < 1) ell(r, r.r * r.t, 0xffffff, (1 - r.t) * 0.17, 1.15); return r.t < 1; });
    for (const s of w.survivors) {
      if (s.dead || s.vehicle !== null || !w.visible.has(s.id)) continue; const sel = ui.selected.has(s.id);
      ell(s, 0.48, s.faction === 'squad' ? (s.downed ? 0xd2452f : s.panic ? 0xf08a3c : 0xf4efe2) : s.faction === 'hostile' ? 0xd2452f : 0x57b0c4, sel ? 1 : 0.5, sel ? 1.5 : 1.1);
      if (sel) { let a: Pt = s; for (const o of s.orders) { const p = w.place(o); if (!p) continue; const c = o.kind === 'attack' ? 0xd2452f : 0xe0a43b; if(o.kind!=='attack' || !s.swing) g.moveTo(sx(a.x), sy(a.y)).lineTo(sx(p.x), sy(p.y)).stroke({ width: 1, color: c, alpha: 0.45 }); ell(p, 0.28, c, 0.9); a = p; } }
      if (s.action?.running && !s.asleep && s.faction === 'squad') g.ellipse(sx(s.x), sy(s.y), 0.7 * PPM, 0.7 * PPM * K).stroke({ width: 1, color: 0xe0a43b, alpha: 0.35 + 0.3 * Math.sin(this.clock * 8) });
    }
    for (const m of w.markers) { const k = 1 + 0.12 * Math.sin(this.clock * 4); ell(m, 1.1 * k, 0xf0c766, 0.8, 2); }
    for (const v of w.vehicles) if (v.riders.some((i) => ui.selected.has(i))) { ell(v, 1.7, 0xf4efe2, 0.9, 2.4); const a = v.path?.at(-1) ?? v.ram; if (a) { g.moveTo(sx(v.x), sy(v.y)).lineTo(sx(a.x), sy(a.y)).stroke({ width: 1, color: 0xe0a43b, alpha: 0.5 }); ell(a, 0.6, v.ram ? 0xd2452f : 0xe0a43b, 0.9); } }
    const h = ui.hover; if (h?.kind === 'vehicle') ell(h.v, 1.9, status(h.v) === 'working' ? 0xffffff : 0xd2452f, 0.9, 2); if (h?.kind === 'animal') ell(h.a, 0.6, 0xffffff, 0.9, 2); if (h?.kind === 'struct') { const t = w.structs.find((q) => q.id === h.id); if (t) ell(t, 1.1, 0xe0a43b, 0.9, 2); } if (h?.kind === 'pump') ell(w.pumps[h.id], 0.8, 0xe0a43b, 0.9, 2); if (h?.kind === 'solid') { const t = w.map.solids[h.id]; ell(t, 0.7, 0xe0a43b, 0.9, 2); if (t.hp < t.max) g.rect(sx(t.x) - 10, sy(t.y) + 8, 20, 3).fill(0x1b1f26).rect(sx(t.x) - 10, sy(t.y) + 8, (20 * t.hp) / t.max, 3).fill(0xe0a43b); }
    if (h?.kind === 'unit') ell(h.unit, 0.62, h.unit.faction === 'zombie' || h.unit.faction === 'hostile' ? 0xd2452f : 0xffffff, 0.9, 2);
    if (h?.kind === 'building') { const b = w.map.buildings[h.id], q = [[0, 0], [b.w, 0], [b.w, b.h], [0, b.h]].map(([x, y]) => { const dx = x - b.w / 2, dy = y - b.h / 2; return [sx(b.x + dx * Math.cos(b.rot) - dy * Math.sin(b.rot)), sy(b.y + dx * Math.sin(b.rot) + dy * Math.cos(b.rot))]; }).flat(); g.poly(q).stroke({ width: 3, color: 0xe0a43b, alpha: 0.9 }); }
    const near = w.squad; this.rays.zIndex = 1;
    for (const c of w.map.containers) { if (c.stash || (c.corpse ? !c.items.length : c.searched)) continue; const open = c.building >= 0 ? this.houses[c.building].open : near.some((s) => dist(s, c) < 16); if (!open) continue; const on = h?.kind === 'container' && h.id === c.id, x = sx(c.x), y = sy(c.y, 1.9) + Math.sin(this.clock * 3 + c.id) * 1.2, r = on ? 5 : 3; this.rays.poly([x, y - r, x + r, y, x, y + r, x - r, y]).fill(on ? 0xffffff : 0xe0a43b).stroke({ width: 0.8, color: 0x2a2018 }); }
  }

  private dusk(width: number, height: number, dt: number) {
    const w = this.w, dark = w.dark, S = 10, cw = Math.ceil(width / S), ch = Math.ceil(height / S), h = w.hour; this.flashes = this.flashes.filter((f) => (f.t -= dt) > 0); this.night.visible = dark > 0.01; if (!this.night.visible) return;
    if (this.nightC.width !== cw || this.nightC.height !== ch) { this.nightC.width = cw; this.nightC.height = ch; this.nightSrc.resize(cw, ch, 1); this.night.texture.frame.width = cw; this.night.texture.frame.height = ch; this.night.texture.updateUvs(); } this.night.setSize(cw * S, ch * S);
    const g = this.nightG, warm = h > 12 ? Math.max(0, 1 - Math.abs(dark - 0.35) / 0.35) : Math.max(0, 1 - Math.abs(dark - 0.5) / 0.5) * 0.6, c = (d: number, wm: number) => Math.round(255 + (d - 255) * dark + wm * warm);
    g.globalCompositeOperation = 'source-over'; g.fillStyle = `rgb(${c(66, 30)},${c(80, -6)},${c(128, -44)})`; g.fillRect(0, 0, cw, ch); g.globalCompositeOperation = 'lighter';
    const glow = (p: Pt, r: number, col: string, a: number) => { const q = this.toScreen(p.x, p.y, 0.6), R = (r * PPM * this.cam.zoom) / S, x = q.x / S, y = q.y / S; if (x < -R || y < -R || x > cw + R || y > ch + R) return; g.save(); g.translate(x, y); g.scale(1, K); const k = g.createRadialGradient(0, 0, 0, 0, 0, R); k.addColorStop(0, `rgba(${col},${a})`); k.addColorStop(0.55, `rgba(${col},${a * 0.45})`); k.addColorStop(1, `rgba(${col},0)`); g.fillStyle = k; g.fillRect(-R, -R, R * 2, R * 2); g.restore(); };
    const f = 0.95 + Math.sin(this.clock * 9) * 0.03 + Math.sin(this.clock * 23) * 0.02; for (const s of w.squad) if (!s.dead) glow(s, s.asleep ? 3 : 9.5, '190,146,84', 0.85 * dark * f); for (const p of w.map.props) if (p.type === 'campfire') glow(p, 9 * f, '220,140,60', 0.8 * dark); else if (p.type === 'tank') glow(p, 5 * f, '200,90,40', 0.5 * dark); for (const t of w.structs) if (t.kind === 'campfire' && t.built) glow(t, 10 * f, '230,146,64', 0.9 * dark); if (w.homeLit && w.home !== null) glow(w.map.buildings[w.home], 11, '230,176,92', 0.85 * dark); if (w.burning) glow(w.map.buildings[w.burning.building], 20 * f, '255,130,50', dark); for (const t of w.flames) glow(t, 8 * f, '255,130,50', dark); for (const v of w.vehicles) if (v.riders.length && v.tank && v.fuel > 0) for (const q of [4, 8, 12]) glow({ x: v.x + Math.cos(v.dir) * q, y: v.y + Math.sin(v.dir) * q }, 3 + q * 0.4, '230,220,170', 0.5 * dark); for (const x of this.flashes) glow(x, 10 + x.t*24, '255,208,132', Math.min(1.4,x.t*9));
    this.nightSrc.update();
  }
}
