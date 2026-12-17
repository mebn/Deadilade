import { CanvasSource, Rectangle, Texture } from 'pixi.js';
import type { Animal, Figure, Struct, VehicleKind, ZType } from '../sim/types';
import { H, W, inPoly, toWorld, type Building, type Furniture, type GameMap, type Prop, type Pt } from '../sim/map';
import { Rng } from '../sim/rng';

/** All art is painted in code at start-up: orthographic projection in late summer light. */
export const PPM = 20, K = 0.60, ZK = 0.84; // pixels per metre, ground squash, height squash
export const SUN = { x: 1.17, y: -0.68 };   // where a one-metre-tall thing throws its shadow
export const sx = (x: number) => x * PPM;
export const sy = (y: number, z = 0) => y * PPM * K - z * PPM * ZK;

export type Ctx = CanvasRenderingContext2D;
export const canvas = (w: number, h: number): [HTMLCanvasElement, Ctx] => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return [c, c.getContext('2d', { willReadFrequently: true })!]; };
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const shade = (hex: string, k: number) => { const c = rgb(hex).map((v) => Math.max(0, Math.min(255, Math.round(v * k)))); return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join(''); };
const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };

/** Retain subpixel coverage for fine branches and equipment. */
function crisp(c: HTMLCanvasElement, outline = false, grain = 0) {
  const g = c.getContext('2d')!, im = g.getImageData(0, 0, c.width, c.height), d = im.data, w = c.width, a = new Uint8Array(w * c.height);
  for (let i = 0; i < a.length; i++) {
    a[i] = d[i * 4 + 3] > 110 ? 1 : 0;
    if (grain && a[i]) { const n = (Math.random() - 0.5) * grain; d[i * 4] += n; d[i * 4 + 1] += n; d[i * 4 + 2] += n; }
  }
  if (outline) for (let i = 0; i < a.length; i++) if (!a[i] && ((i % w && a[i - 1]) || ((i + 1) % w && a[i + 1]) || a[i - w] || a[i + w])) { d[i * 4] = 28; d[i * 4 + 1] = 27; d[i * 4 + 2] = 34; d[i * 4 + 3] = Math.max(d[i * 4 + 3], 78); }
  g.putImageData(im, 0, 0);
}

/** Packs many small pictures onto shared pages so they draw in few batches. */
export class Atlas {
  constructor(readonly resolution = 1) {}
  private x = 0; private y = 0; private rowH = 0; private g!: Ctx; private src: CanvasSource | null = null; private size = 2048;
  add(c: HTMLCanvasElement): Texture {
    if (this.x + c.width + 2 > this.size) { this.x = 0; this.y += this.rowH + 2; this.rowH = 0; }
    if (!this.src || this.y + c.height + 2 > this.size) { const [p, g] = canvas(this.size, this.size); this.g = g; this.src = new CanvasSource({ resource: p, resolution: this.resolution, scaleMode: 'linear' }); this.x = this.y = this.rowH = 0; }
    this.g.drawImage(c, this.x, this.y); this.src.update();
    const t = new Texture({ source: this.src, frame: new Rectangle(this.x / this.resolution, this.y / this.resolution, c.width / this.resolution, c.height / this.resolution) });
    this.x += c.width + 2; this.rowH = Math.max(this.rowH, c.height); return t;
  }
}
export interface Pic { tex: Texture; ax: number; ay: number } // anchor in pixels

// ---------- ground ----------
function noiseField(rng: Rng) {
  const P = 256, t = new Float32Array(P * P).map(() => rng.next());
  const n = (x: number, y: number) => { const X = Math.floor(x), Y = Math.floor(y), f = x - X, g = y - Y, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), q = (a: number, b: number) => t[((b & 255) << 8) | (a & 255)]; return (q(X, Y) * (1 - u) + q(X + 1, Y) * u) * (1 - v) + (q(X, Y + 1) * (1 - u) + q(X + 1, Y + 1) * u) * v; };
  return (x: number, y: number) => n(x, y) * 0.55 + n(x * 2.1 + 9, y * 2.1) * 0.28 + n(x * 4.7, y * 4.7 + 5) * 0.17;
}
const trace = (g: Ctx, pts: Pt[], dx = 0, dy = 0) => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p.x + dx, p.y + dy) : g.moveTo(p.x + dx, p.y + dy)); };
function offset(pts: Pt[], d: number, wob: () => number): Pt[] { return pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, k = d + wob(); return { x: p.x + ((b.y - a.y) / l) * k, y: p.y - ((b.x - a.x) / l) * k }; }); }

export function paintGround(m: GameMap): HTMLCanvasElement {
  const rng = new Rng(m.seed + 77), cw = W * PPM, ch = H * PPM * K, [c, g] = canvas(cw, ch), n = noiseField(rng), R = () => rng.next();
  // Grass: soft rises lit from the left, with sun-dried patches and bare earth showing through.
  const im = g.createImageData(cw, ch), d = im.data, HW = cw / 2, HH = Math.ceil(ch / 2), hm = new Float32Array((HW + 1) * (HH + 1)), ba = new Float32Array(hm.length);
  for (let y = 0; y <= HH; y++) for (let x = 0; x <= HW; x++) { const wx = (x * 2) / PPM, wy = (y * 2) / PPM / K, i = y * (HW + 1) + x; hm[i] = n(wx * 0.22, wy * 0.22) + 0.22 * n((wx + wy * 0.5) * 0.9, wy * 2.3); ba[i] = n(wx * 0.07 + 40, wy * 0.07 + 11) * 0.7 + n(wx * 0.6, wy * 0.6 + 70) * 0.3; }
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const hi = (y >> 1) * (HW + 1) + (x >> 1), s = (hm[hi + 1] - hm[hi]) * 620, b = Math.max(0, ba[hi] - 0.585) * 5.5 * (0.55 + Math.random() * 0.9), i = (y * cw + x) * 4;
    const l = s * 0.87 + (hm[hi] - 0.5) * 85 + (Math.random() < 0.12 ? -13 : Math.random() < 0.1 ? 12 : 0); let r = 138 + l, gg = 145 + l, bb = 84 + l * 0.72;
    const dry = Math.max(0, Math.min(0.75, (0.47 - ba[hi]) * 5)); r += (214 - r) * dry; gg += (182 - gg) * dry; bb += (117 - bb) * dry;
    if (b > 0) { const k = Math.min(0.75, b * 1.1); r += (148 - r) * k; gg += (122 - gg) * k; bb += (84 - bb) * k; }
    d[i] = r; d[i + 1] = gg; d[i + 2] = bb; d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  g.setTransform(PPM, 0, 0, PPM * K, 0, 0); g.lineCap = g.lineJoin = 'round';
  const dots = (x: number, y: number, r: number, count: number, col: string[], size = 0.09, pow = 0.8) => { for (let i = 0; i < count; i++) { const a = R() * 6.283, q = Math.pow(R(), pow) * r; g.fillStyle = col[Math.floor(R() * col.length)]; const s = size * (0.5 + R()); g.fillRect(x + Math.cos(a) * q, y + Math.sin(a) * q, s * 1.3, s * 1.3); } };

  // Tufts and wild flowers, thicker in some meadows than others.
  for (let i = 0; i < 48000; i++) { const x = R() * W, y = R() * H; g.fillStyle = ['#625f34aa', '#d2bc76bb', '#4e542b99', '#ece09eaa'][i % 4]; for (let j = 0; j < 5; j++) {
      const px = x + R() * .36, py = y + R() * .16;
      g.beginPath(); g.moveTo(px, py); g.lineTo(px + .08, py);
      g.lineTo(px + R() * .22, py - R() * .34); g.fill();
    } }
  for (let i = 0; i < 130; i++) { const x = R() * W, y = R() * H, col = ['#f4f1e4', '#f0cf4a', '#d5627a', '#8d7fd0', '#f4f1e4'][i % 5]; dots(x, y, 1.5 + R() * 3, 8 + R() * 22, [col], 0.1, 0.6); }

  // Field: rows of crop on turned earth.
  g.save(); trace(g, m.field); g.closePath(); g.clip(); g.fillStyle = '#94764d'; g.fillRect(0, 0, W, H);
  for (let k = -70; k < 90; k += 0.95) { g.strokeStyle = '#705636'; g.lineWidth = 0.3; g.setLineDash([2 + R() * 5, 0.3 + R() * 1.1]); g.beginPath(); g.moveTo(40 + k, 105); g.quadraticCurveTo(56 + k, 122, 62 + k, 142); g.stroke(); g.strokeStyle = k % 3 < 1.5 ? '#d3b04c' : '#b9a146'; g.lineWidth = 0.46; g.beginPath(); g.moveTo(40.45 + k, 105); g.quadraticCurveTo(56.45 + k, 122, 62.45 + k, 142); g.stroke(); }
  g.restore(); g.setLineDash([]);

  // Lake: sandy shore, shallow edge, deep middle, lily pads and reeds.
  const L = m.lake, rim = (k: number, a: number) => { const w = k * (1 + 0.04 * Math.sin(a * 3 + 1) + 0.02 * Math.sin(a * 7)); return [L.x + Math.cos(a) * L.rx * w, L.y + Math.sin(a) * L.ry * w] as const; };
  for (const [k, col] of [[1.1, 'rgba(176,154,104,.55)'], [1.05, '#cdb682'], [1, '#79b3ad'], [0.95, '#4f97a3'], [0.82, '#3b8196'], [0.6, '#316f88']] as [number, string][]) { g.fillStyle = col; g.beginPath(); for (let a = 0; a < 6.3; a += 0.1) g.lineTo(...rim(k, a)); g.fill(); }
  for (let i = 0; i < 170; i++) { const a = R() * 6.3, q = Math.sqrt(R()) * 0.88, [x, y] = rim(q, a); g.strokeStyle = 'rgba(190,228,228,.4)'; g.lineWidth = 0.07; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 0.4 + R() * 1.4, y + 0.06); g.stroke(); }
  for (let i = 0; i < 46; i++) { const [x, y] = rim(0.74 + R() * 0.18, 2 + R() * 1.6); g.fillStyle = i % 2 ? '#5f9148' : '#79a851'; g.beginPath(); g.ellipse(x, y, 0.32, 0.28, 0, 0.4, 6.1); g.fill(); if (i % 6 === 0) { g.fillStyle = '#f6dfe6'; g.fillRect(x - 0.1, y - 0.14, 0.2, 0.2); } }
  const reeds = (x: number, y: number) => { for (let k = 0; k < 9; k++) { const q = x + (R() - 0.5) * 1.3, t = y + (R() - 0.5) * 0.7; g.fillStyle = k % 3 ? '#587a35' : '#7b9a48'; g.fillRect(q, t - 0.8 - R() * 0.5, 0.07, 1 + R() * 0.4); if (k % 4 === 0) { g.fillStyle = '#6d4a2a'; g.fillRect(q - 0.02, t - 1.3, 0.11, 0.35); } } };
  for (let i = 0; i < 34; i++) reeds(...rim(1.01, (i % 2 ? 3.4 : 0.6) + R() * 1.5));

  // River: clear water between sandy banks.
  for (const [w, col] of [[10, 'rgba(92,116,56,.45)'], [8.7, '#b39c69'], [8, '#cdb682'], [7.2, '#6fa9a3'], [6.5, '#45899a'], [4.2, '#33738a']] as [number, string][]) { trace(g, m.river); g.lineWidth = w; g.strokeStyle = col; g.stroke(); }
  for (let i = 0; i < 260; i++) { const k = Math.floor(R() * (m.river.length - 1)), p = m.river[k], q = m.river[k + 1], t = R(), o = (R() - 0.5) * 6, l = Math.hypot(q.x - p.x, q.y - p.y), x = p.x + (q.x - p.x) * t + ((q.y - p.y) / l) * o, y = p.y + (q.y - p.y) * t - ((q.x - p.x) / l) * o; if (i % 4 === 0 && Math.abs(o) > 1.8) { g.fillStyle = i % 8 ? '#8d9089' : '#6f9a4c'; g.beginPath(); for (let a = 0; a < 6; a++) g.lineTo(x + Math.cos(a * 1.05) * (0.3 + R() * 0.5), y + Math.sin(a * 1.05) * (0.3 + R() * 0.4)); g.fill(); } else { g.strokeStyle = 'rgba(196,232,232,.45)'; g.lineWidth = 0.07; g.beginPath(); g.moveTo(x, y); g.lineTo(x + ((q.x - p.x) / l) * 0.9, y + ((q.y - p.y) / l) * 0.9); g.stroke(); } }

  for (let k = 3; k < m.river.length - 1; k += 2) { const s = k % 4 < 2 ? 1 : -1, p = offset(m.river, s * 3.7, () => 0)[k]; if (!m.bridges.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < 8)) { reeds(p.x, p.y); reeds(p.x + 0.8, p.y + 1); } }

  // Roads: packed dirt, wheel ruts and grassy verges.
  const wob = (k: number) => () => (R() - 0.5) * k;
  for (const r of [...m.roads].reverse()) {
    if (r.kind === 'path') { trace(g, r.pts); g.lineWidth = r.w; g.strokeStyle = 'rgba(164,138,96,.6)'; g.stroke(); for (let i = 1; i < r.pts.length; i++) { const a = r.pts[i - 1], b = r.pts[i]; for (let t = 0; t < 1; t += 0.12) dots(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, r.w * 0.55, 5, ['rgba(160,134,92,.6)', 'rgba(134,110,74,.5)'], 0.16); } continue; }
    const hw = r.w / 2, dirt = r.kind === 'track';
    for (const s of [-1, 1]) { trace(g, offset(r.pts, s * (hw + 0.35), wob(0.3))); g.lineWidth = 0.9; g.strokeStyle = 'rgba(94,122,54,.5)'; g.stroke(); trace(g, offset(r.pts, s * (hw + 0.05), wob(0.25))); g.lineWidth = 0.4; g.strokeStyle = 'rgba(120,100,66,.5)'; g.stroke(); }
    trace(g, r.pts); g.lineWidth = r.w; g.strokeStyle = dirt ? 'rgba(150,120,80,.88)' : 'rgba(198,166,118,.85)'; g.stroke(); g.lineWidth = r.w * 0.8; g.strokeStyle = dirt ? 'rgba(134,104,68,.4)' : 'rgba(230,195,147,.42)'; g.stroke();
    for (const o of dirt ? [-0.75, 0.75] : [-hw * 0.62, -hw * 0.2, hw * 0.2, hw * 0.62]) { const q = offset(r.pts, o, wob(0.22)); g.setLineDash([3 + R() * 6, 0.6 + R() * 1.6, 1 + R() * 4, 0.5 + R()]); g.lineDashOffset = R() * 9; trace(g, q); g.lineWidth = 0.23; g.strokeStyle = dirt ? 'rgba(98,74,46,.5)' : 'rgba(136,112,76,.5)'; g.stroke(); g.setLineDash([1 + R() * 2, 1.5 + R() * 3, 0.5 + R(), 2 + R() * 3]); trace(g, offset(r.pts, o + 0.3, wob(0.16))); g.lineWidth = 0.16; g.strokeStyle = 'rgba(222,204,164,.5)'; g.stroke(); g.setLineDash([]); }
    for (let i = 1; i < r.pts.length; i++) for (let k = 0; k < 5; k++) { const a = r.pts[i - 1], b = r.pts[i], t = R(), l = Math.hypot(b.x - a.x, b.y - a.y), o = (R() - 0.5) * r.w * 1.05, x = a.x + (b.x - a.x) * t + ((b.y - a.y) / l) * o, y = a.y + (b.y - a.y) * t - ((b.x - a.x) / l) * o; g.fillStyle = k === 0 && dirt ? `rgba(104,132,60,${0.3 + R() * 0.4})` : `rgba(${R() < 0.5 ? '210,188,146' : '150,124,84'},${0.12 + R() * 0.3})`; g.beginPath(); g.ellipse(x, y, 0.5 + R() * 1.6, 0.15 + R() * 0.4, Math.atan2(b.y - a.y, b.x - a.x), 0, 6.3); g.fill(); }
    for (let i = 1; i < r.pts.length; i++) { const a = r.pts[i - 1], b = r.pts[i]; dots((a.x + b.x) / 2, (a.y + b.y) / 2, hw * 1.05, 60, ['rgba(224,208,172,.6)', 'rgba(116,98,72,.5)', 'rgba(150,142,128,.5)'], 0.1, 0.6); }
  }
  // Scuffed gravel shoulders and broken tread impressions.
  for (const road of m.roads) if (road.kind !== 'path') {
    for (const side of [-1, 1]) {
      for (let j = 0; j < 28; j++) {
        const d = side * road.w * (.46 + R() * .18);
        trace(g, offset(road.pts, d, wob(.65)));
        g.setLineDash([.1 + R() * .65, .35 + R() * 1.2]);
        g.lineWidth = .04 + R() * .24;
        g.strokeStyle = j % 3 ? '#89613330' : '#f3d9a74d'; g.stroke();
      }
      for (const lane of [.12,.31]) {
        trace(g, offset(road.pts, side * road.w * lane, wob(.12)));
        g.setLineDash([.055, .15]); g.lineWidth = .21;
        g.strokeStyle = '#53352444'; g.stroke();
      }
      g.setLineDash([]);
    }
  }
  // Village square, trodden bare.
  dots(m.well.x, m.well.y, 6.5, 1900, ['rgba(186,162,118,.6)', 'rgba(164,138,96,.6)', 'rgba(142,118,80,.4)'], 0.22, 0.65);

  for (const b of m.bridges) {
    const stone = b.h > 4; g.save(); g.translate(b.x, b.y); g.rotate(b.rot);
    g.fillStyle = 'rgba(20,32,42,.5)'; g.fillRect(-b.w / 2, b.h / 2, b.w, 1); g.fillStyle = stone ? '#a59c88' : '#7a6248'; g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    if (stone) { g.fillStyle = 'rgba(70,72,78,.6)'; for (const y of [-2, -0.7, 0.7, 2]) g.fillRect(-b.w / 2, y - 0.18, b.w, 0.36); g.fillStyle = '#c3c6ca'; g.fillRect(-b.w / 2, -b.h / 2, b.w, 0.5); g.fillRect(-b.w / 2, b.h / 2 - 0.5, b.w, 0.5); g.fillStyle = '#9a9c98'; for (let x = -b.w / 2; x < b.w / 2; x += 1) { g.fillRect(x, -b.h / 2, 0.08, 0.5); g.fillRect(x, b.h / 2 - 0.5, 0.08, 0.5); } }
    else for (let x = -b.w / 2; x < b.w / 2; x += 0.42) { g.fillStyle = ['#8a7052', '#735b42', '#957c5e'][Math.floor(R() * 3)]; g.fillRect(x, -b.h / 2 + R() * 0.15, 0.36, b.h - R() * 0.2); }
    g.restore();
  }
  // Trenches with timbered walls, like scars in the grass.
  for (const t of m.trenches) { for (const [w, col] of [[3.4, 'rgba(98,82,66,.45)'], [2.6, '#6a5645'], [1.7, '#33291f'], [1.1, '#4a3c2f']] as [number, string][]) { trace(g, offset(t, 0, wob(0.2))); g.lineWidth = w; g.strokeStyle = col; g.stroke(); } for (const s of [-0.85, 0.85]) { trace(g, offset(t, s, wob(0.05))); g.lineWidth = 0.16; g.strokeStyle = '#8b7458'; g.setLineDash([0.5, 0.18]); g.stroke(); g.setLineDash([]); } for (const p of t) dots(p.x, p.y, 2.8, 26, ['#6f5d4c', '#8d7c69', '#584837'], 0.14, 0.4); }
  for (const q of m.craters) { dots(q.x, q.y, q.r * 2.4, q.r * 300, ['rgba(74,60,48,.6)', 'rgba(104,88,72,.5)', 'rgba(54,44,38,.5)'], 0.17, 1.4); g.fillStyle = 'rgba(86,70,56,.75)'; g.beginPath(); g.ellipse(q.x, q.y, q.r, q.r, 0, 0, 6.3); g.fill(); g.fillStyle = '#3b3028'; g.beginPath(); g.ellipse(q.x - 0.12, q.y - 0.12, q.r * 0.72, q.r * 0.7, 0, 0, 6.3); g.fill(); g.fillStyle = '#544538'; g.beginPath(); g.ellipse(q.x + q.r * 0.14, q.y + q.r * 0.16, q.r * 0.46, q.r * 0.42, 0, 0, 6.3); g.fill(); dots(q.x, q.y, q.r, 50, ['#2c241e', '#78654f', '#9c8f80'], 0.13); }

  // Shadows, painted together so overlaps do not double up.
  const [sc, s] = canvas(cw, ch); s.setTransform(PPM, 0, 0, PPM * K, 0, 0); s.fillStyle = s.strokeStyle = '#000'; s.lineCap = 'round';
  const hull = (pts: Pt[], h: number) => { for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s.beginPath(); s.moveTo(a.x, a.y); s.lineTo(b.x, b.y); s.lineTo(b.x + SUN.x * h, b.y + SUN.y * h); s.lineTo(a.x + SUN.x * h, a.y + SUN.y * h); s.fill(); } s.beginPath(); pts.forEach((p) => s.lineTo(p.x + SUN.x * h, p.y + SUN.y * h)); s.fill(); };
  const corners = (b: { x: number; y: number; w: number; h: number; rot: number }) => [[0, 0], [b.w, 0], [b.w, b.h], [0, b.h]].map(([x, y]) => toWorld(b, x, y));
  for (const b of m.buildings) { hull(corners(b), b.height + 0.5); const r = ridge(b), rh = b.height + r.rise; s.beginPath(); for (const p of [toWorld(b, r.a.x, r.a.y), toWorld(b, r.b.x, r.b.y)]) s.lineTo(p.x + SUN.x * rh, p.y + SUN.y * rh); const cs = corners(b).map((p) => ({ x: p.x + SUN.x * b.height, y: p.y + SUN.y * b.height })); for (const p of [toWorld(b, r.a.x, r.a.y), toWorld(b, r.b.x, r.b.y)]) for (let i = 0; i < 4; i++) { s.beginPath(); s.moveTo(p.x + SUN.x * rh, p.y + SUN.y * rh); s.lineTo(cs[i].x, cs[i].y); s.lineTo(cs[(i + 1) % 4].x, cs[(i + 1) % 4].y); s.fill(); } }
  for (const p of m.props) {
    const line = (h: number, w0: number, w1: number) => { for (let t = 0; t < 1; t += 0.04) { s.lineWidth = w0 + (w1 - w0) * t; s.beginPath(); s.moveTo(p.x + SUN.x * h * t, p.y + SUN.y * h * t); s.lineTo(p.x + SUN.x * h * (t + 0.05), p.y + SUN.y * h * (t + 0.05)); s.stroke(); } };
    if (p.type === 'pine') { const h = pineH(p.v); s.beginPath(); s.ellipse(p.x, p.y, 0.8, 0.6, 0, 0, 6.3); s.fill(); line(h, .26, .08);
      for (let j = 0; j < 125; j++) {
        const t = R(), x = p.x + SUN.x*h*t, y = p.y + SUN.y*h*t;
        s.lineWidth = .06 + R()*.24; s.beginPath(); s.moveTo(x,y);
        s.lineTo(x + (R()-.55)*1.6*(1-t), y + (R()-.5)*3.1*(1-t)); s.stroke();
      } } else if (p.type === 'bare') { line(2.6, 0.4, 0.4); const t = 3.1; s.beginPath(); s.ellipse(p.x + SUN.x * t, p.y + SUN.y * t, 2, 1.5, -0.3, 0, 6.3); s.fill(); } else if (p.type === 'pole') line(6, 0.16, 0.1); else if (p.type === 'fence') { s.lineWidth = 0.1; for (const h of [0.4, 0.75]) { s.beginPath(); s.moveTo(p.x + SUN.x * h, p.y + SUN.y * h); s.lineTo(p.x2! + SUN.x * h, p.y2! + SUN.y * h); s.stroke(); } for (const t of [0, 0.5]) { const x = p.x + (p.x2! - p.x) * t, y = p.y + (p.y2! - p.y) * t; s.beginPath(); s.moveTo(x, y); s.lineTo(x + SUN.x, y + SUN.y); s.stroke(); } }
    else { const z = DIM[p.type]; if (z) hull(corners({ x: p.x, y: p.y, w: z[0], h: z[1], rot: p.rot }), z[2] * 0.9); else line(p.type === 'hedgehog' ? 1 : 0.6, 0.7, 0.3); }
  }
  const si = s.getImageData(0, 0, cw, ch), sd = si.data; for (let i = 0; i < sd.length; i += 4) if (sd[i + 3] > 100) { sd[i] = 31; sd[i + 1] = 26; sd[i + 2] = 42; sd[i + 3] = 131; } else sd[i + 3] = 0; s.putImageData(si, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0); g.filter = 'blur(1.2px)'; g.drawImage(sc, 0, 0); g.filter = 'none'; g.setTransform(PPM, 0, 0, PPM * K, 0, 0);

  // Clumps of dry grass collect around tree roots and fence posts.
  for(const p of m.props) if(['pole','fence','pine','bare'].includes(p.type)){
    const radius=p.type==='pine'||p.type==='bare'?1.5:.59;
    for(let i=0;i<52;i++){
      const a=R()*Math.PI*2,d=R()*radius,x=p.x+Math.cos(a)*d,y=p.y+Math.sin(a)*d;
      g.fillStyle=['#473b22ab','#4a5023c0','#9c943ebb','#f1cd7b99'][i%4];
      g.beginPath(); g.moveTo(x,y); g.lineTo(x+.13,y); g.lineTo(x+R()*.23,y-R()*.53);g.fill();
    }
  }
  // Contact shade and loose masonry anchor structures to the ground.
  for (const b of m.buildings) {
    g.save(); g.translate(b.x,b.y); g.rotate(b.rot);
    for (let i = 1; i <= 12; i++) {
      const d = i * .08;
      g.fillStyle = '#2617180f'; g.fillRect(-b.w/2-d,-b.h/2-d,b.w+2*d,b.h+2*d);
    }
    for (let i = 0; i < 80; i++) {
      const side = i % 2 ? -1 : 1, horizontal = i % 4 < 2;
      const x = horizontal ? (R()-.5)*b.w : side*(b.w/2+R()**2*1.6);
      const y = horizontal ? side*(b.h/2+R()**2*1.6) : (R()-.5)*b.h;
      g.save(); g.translate(x,y); g.rotate(R()*2);
      const w = .06+R()**3*.36;
      g.fillStyle='#38281e99'; g.fillRect(.04,-.05,w,w*.64);
      g.fillStyle=i%3 ? '#a48660' : '#dfc8a0'; g.fillRect(0,0,w,w*.53); g.restore();
    }
    g.restore();
  }
  // Indoor floors (seen when a roof is lifted).
  for (const b of m.buildings) { g.save(); g.translate(b.x, b.y); g.rotate(b.rot); g.translate(-b.w / 2, -b.h / 2); const tile = ['clinic', 'shop', 'gas', 'school'].includes(b.kind), bare = ['barn', 'warehouse'].includes(b.kind);
    g.fillStyle = tile ? '#a9aca6' : bare ? '#77695a' : '#8a6a4b'; g.fillRect(0, 0, b.w, b.h);
    if (tile) for (let x = 0; x < b.w; x++) for (let y = 0; y < b.h; y++) { g.fillStyle = (x + y) % 2 ? '#b8bab3' : '#9da19c'; g.fillRect(x, y, Math.min(1, b.w - x), Math.min(1, b.h - y)); }
    else for (let y = 0; y < b.h; y += 0.4) { g.fillStyle = shade(bare ? '#77695a' : '#8a6a4b', 0.86 + R() * 0.26); g.fillRect(0, y, b.w, 0.36); }
    if (b.kind === 'house' || b.kind === 'cabin' || b.kind === 'hunter') { g.fillStyle = ['#7d3b35', '#3f5a66', '#6d6338'][b.id % 3]; g.fillRect(b.w * 0.15, b.h * 0.28, 2.6, 1.9); g.strokeStyle = 'rgba(230,214,180,.7)'; g.lineWidth = 0.12; g.strokeRect(b.w * 0.15 + 0.2, b.h * 0.28 + 0.2, 2.2, 1.5); } if (b.kind === 'church') { g.fillStyle = '#7b2f30'; g.fillRect(b.w / 2 - 0.7, 6, 1.4, b.h - 6); } g.restore(); }
  for (const t of m.props) if (t.type === 'tank' || t.type === 'wreck') dots(t.x, t.y, 3.6, 260, ['rgba(40,36,34,.5)', 'rgba(70,62,56,.4)'], 0.16, 0.9);

  const fin = g.getImageData(0, 0, cw, ch), f = fin.data; for (let i = 0; i < f.length; i += 4) { const k = (Math.random() - 0.5) * 25; f[i] += k; f[i + 1] += k; f[i + 2] += k; } g.putImageData(fin, 0, 0);
  return c;
}

// ---------- solid things ----------
const DIM: Partial<Record<Prop['type'], [number, number, number]>> = { crate: [0.9, 0.9, 0.8], wreck: [3.9, 1.8, 1.3], tank: [5.6, 3, 2], logs: [4.4, 1.8, 1.3], hay: [1.6, 1.4, 1.2], tent: [3, 2.2, 1.6], well: [1.6, 1.6, 1.4], pump: [0.7, 0.7, 1.5] };
const pineH = (v: number) => 4.2 + (v % 10) * 0.28;
type P3 = [number, number, number];
/** A small canvas with a world-space origin, for drawing upright things. */
class Pen {
  c: HTMLCanvasElement; g: Ctx;
  constructor(public r: number, public up: number, down = r, resolution = 1) {
    [this.c, this.g] = canvas(Math.ceil(r * 2 * PPM + 4) * resolution, Math.ceil((r + down) * PPM * K + up * PPM * ZK + 4) * resolution);
    this.g.scale(resolution,resolution);
  }
  get ax() { return this.r * PPM + 2; } get ay() { return this.r * PPM * K + this.up * PPM * ZK + 2; }
  p(v: P3): [number, number] { return [this.ax + sx(v[0]), this.ay + sy(v[1], v[2])]; }
  poly(v: P3[], fill: string) { const g = this.g; g.fillStyle = g.strokeStyle = fill; g.lineWidth = 0.6; g.beginPath(); v.forEach((q) => g.lineTo(...this.p(q))); g.closePath(); g.fill(); g.stroke(); }
  line(a: P3, b: P3, w: number, col: string) { const g = this.g; g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); if(a[0]===b[0] && a[1]===b[1] && a[2]===b[2]){
      g.fillStyle=col; g.arc(...this.p(a),w/2,0,Math.PI*2); g.fill();
    } else { g.moveTo(...this.p(a)); g.lineTo(...this.p(b)); g.stroke(); } }
  box(cx: number, cy: number, w: number, h: number, rot: number, z0: number, z1: number, col: string, top?: string) {
    const c = Math.cos(rot), s = Math.sin(rot), q = ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as const).map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
    for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], nx = b[1] - a[1], ny = -(b[0] - a[0]), l = Math.hypot(nx, ny); if (ny <= 0.001) continue; this.poly([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], shade(col, 0.72 - (nx / l) * 0.2)); }
    this.poly(q.map((p) => [p[0], p[1], z1] as P3), top ?? shade(col, 1.1));
  }
  done(a: Atlas, outline = false, grain = 10): Pic { crisp(this.c, outline, grain); return { tex: a.add(this.c), ax: this.ax, ay: this.ay }; }
}

const cache = new Map<string, Pic>();
export function propPic(a: Atlas, p: Prop): Pic {
  const rot = ['pine','bare','bush'].includes(p.type) ? 0 : Math.round((p.rot * 180) / Math.PI / 10) * 10, v = p.type === 'fence' ? `${(p.x2! - p.x).toFixed(1)},${(p.y2! - p.y).toFixed(1)},${p.v % 3}` : p.type === 'pine' ? p.v % 10 : p.v % 4, key = `${p.type}|${rot}|${v}`, had = cache.get(key); if (had) return had;
  const rng = new Rng(p.v * 31 + 7), R = () => rng.next(), r = (rot * Math.PI) / 180; let pen: Pen, out = false;
  switch (p.type) {
    case 'pine': {
      const h = pineH(p.v % 10);
      pen = new Pen(2, h + .4, 1);
      pen.line([0,0,0], [0,0,h], 4, '#36281d');
      pen.line([-.065,0,0], [-.065,0,h], 1, '#aa8155');
      const tones = ['#162822','#213829','#354d32','#53673a','#7f8745','#aeb45e','#d4c779'];
      for (let tier = 0; tier < 17; tier++) {
        const t = tier/17, z = .95+t*(h-.8);
        for (let j = 0; j < 10; j++) {
          const a = j*.628 + tier*2.4 + R()*.44, dx = Math.cos(a), dy = Math.sin(a);
          const reach = (1.55-t*1.5)*(.55+R()*.48);
          const end: P3 = [dx*reach,dy*reach,z-.32*reach];
          pen.line([0,0,z],end,1.3,'#302c1c');
          for (let k=0;k<34;k++) {
            const f=R(), side=(R()-.5)*.51*(1-f*.65);
            const x=dx*f*reach-dy*side, y=dy*f*reach+dx*side;
            const height=z-.34*f*reach+R()*.22;
            const light = 1.1 + t*1.7 + f*1.5 - dx*1.6 + (R()-.5)*3;
            pen.line([x,y,height-.12],[x+dx*.13,y+dy*.11,height+R()*.13],.65+R()*1.25,tones[Math.max(0, Math.min(6,Math.floor(light)))]);
          }
        }
      }
      break;
    }
    case 'bare': { // a broad leafy tree
      const g = (pen = new Pen(2.4, 6, 0.6)).g; pen.line([0, 0, 0], [0, 0, 2.4], 5, '#5d4632'); pen.line([-0.06, 0, 0], [-0.06, 0, 2.2], 1.6, '#80634a'); pen.line([0, 0, 1.6], [0.7, 0, 2.7], 2.4, '#5d4632');
      const tone = [['#3f6a2f', '#568339', '#76a146', '#98bd58'], ['#4a7031', '#658d3a', '#8aa945', '#aec55f'], ['#35602f', '#4a7a3c', '#669850', '#86b264'], ['#57702c', '#788e37', '#9fac48', '#c3c766']][p.v % 4], blobs = Array.from({ length: 9 }, (_, i) => [Math.cos(i * 0.9) * (i ? 1.05 : 0) * (0.7 + R() * 0.4), 3.7 + Math.sin(i * 0.9) * (i ? 0.95 : 0) * (0.7 + R() * 0.4), 0.75 + R() * 0.35]);
      for (const [x, z, q] of blobs) for (let i = 0; i < 260; i++) { const a = R() * 6.3, d = Math.sqrt(R()) * q, X = x + Math.cos(a) * d, Z = z + Math.sin(a) * d, lit = (-(X) * 0.35 + (Z - 3.7) * 0.5) / 1.4 + ((-(X - x) + (Z - z)) / q) * 0.22 + 0.45 + (R() - 0.5) * 0.35, [px, py] = pen.p([X, 0, Z]); g.fillStyle = tone[Math.max(0, Math.min(3, Math.floor(lit * 4)))]; g.fillRect(px, py, 2.5, 2); g.fillStyle = i%3 ? '#16261466' : '#ffeb9c88'; g.fillRect(px-.5,py-.8,1.6,1.2); } break; }
    case 'bush': { const g = (pen = new Pen(0.9, 1)).g; for (let i = 0; i < 150; i++) { const a = R() * 3.14, q = Math.sqrt(R()), [x, y] = pen.p([Math.cos(a) * q * 0.7, 0, Math.sin(a) * q * 0.7]); g.fillStyle = i % 23 === 0 ? (p.v % 2 ? '#d4556a' : '#f1ead2') : q * Math.sin(a) > 0.45 ? '#86aa4d' : ['#466f33', '#5b863c', '#3a5d2e'][i % 3]; g.fillRect(x | 0, y | 0, 2, 1); } break; }
    case 'rock': { pen = new Pen(0.9, 1); pen.poly([[-0.6, 0.2, 0], [0.6, 0.25, 0], [0.5, 0, 0.5], [0, 0, 0.75], [-0.5, 0, 0.45]], '#7a7f86'); pen.poly([[0.1, 0.25, 0], [0.6, 0.25, 0], [0.5, 0, 0.5], [0.05, 0, 0.7]], '#5b6069'); pen.poly([[-0.5, 0, 0.46], [0, 0, 0.78], [0.5, 0, 0.52], [0.1, 0, 0.56]], '#a3a69f'); out = true; break; }
    case 'fence': { const x = p.x2! - p.x, y = p.y2! - p.y, l = Math.hypot(x, y); pen = new Pen(l + 0.2, 1.1); const c = '#9a7d58'; for (const z of [0.4, 0.75]) pen.line([0, 0, z], [x, y, z + (p.v % 3 === 0 ? -0.12 : 0)], 1.6, shade(c, 0.85)); for (const t of [0, 0.5, 1]) { pen.line([x * t, y * t, 0], [x * t, y * t, 0.95], 2.2, c); } break; }
    case 'hedgehog': { pen = new Pen(1.2, 1.5); for (const [a, q] of [[0, 1], [2.1, 1], [4.2, 1]]) { const x = Math.cos(r + a) * 0.8, y = Math.sin(r + a) * 0.8; pen.line([-x, -y, 0.05], [x, y, 1.15 * q], 3, '#55402f'); pen.line([-x * 0.2, -y * 0.2, 0.75], [x, y, 1.2], 1, '#b9a48c'); } break; }
    case 'barrel': { pen = new Pen(0.6, 1.1); const col = ['#7a4032', '#3f5f6b', '#6b6a3c', '#555555'][p.v % 4]; for (let z = 0; z < 0.85; z += 0.05) { const [x, y] = pen.p([0, 0, z]); pen.g.fillStyle = z % 0.3 < 0.06 ? shade(col, 0.6) : col; pen.g.beginPath(); pen.g.ellipse(x, y, 6, 4, 0, 0, 6.3); pen.g.fill(); } const [x, y] = pen.p([0, 0, 0.9]); pen.g.fillStyle = shade(col, 1.35); pen.g.beginPath(); pen.g.ellipse(x, y, 5, 3, 0, 0, 6.3); pen.g.fill(); out = true; break; }
    case 'crate': {
      pen=new Pen(.92,1.1);
      const at=(x:number,y:number):P3=>[x*Math.cos(r)-y*Math.sin(r),x*Math.sin(r)+y*Math.cos(r),.78];
      pen.box(0,0,.92,.92,r,0,.76,'#997147');
      for(let j=-2;j<=2;j++) pen.line(at(j*.18,-.4),at(j*.18,.4),2.8,j%2?'#bc905c':'#d0a871');
      for(const side of [-1,1]){
        pen.line(at(-.43,side*.4),at(.43,side*.4),2.4,'#805934');
        pen.line(at(side*.31,-.42),at(side*.31,.42),1.6,'#3b3d34');
      }
      pen.line(at(-.15,.12),at(.12,.12),3,'#ecdbb8');
      break;
    }
    case 'wreck': return vehiclePic(a, 'estate', p.v, Math.round(r*VDIRS/(2*Math.PI)), true);
    case 'tank': { const c = Math.cos(r), s = Math.sin(r); pen = new Pen(3.8, 2.8); for (const q of [-1.15, 1.15]) pen.box(-s * q, c * q, 5.4, 0.7, r, 0, 0.85, '#2d2c29'); pen.box(0, 0, 5.2, 1.9, r, 0.5, 1.15, '#4f5b45'); pen.box(-0.3 * c, -0.3 * s, 2.4, 1.8, r + 0.3, 1.15, 1.85, '#56634b'); pen.line([0.8 * c, 0.8 * s, 1.5], [3.4 * c, 3.4 * s, 1.35], 3.5, '#3c4536'); pen.box(-0.4 * c, -0.4 * s, 1.5, 1.2, r + 0.3, 1.85, 1.92, '#465239', '#66744f'); out = true; break; }
    case 'logs': { pen = new Pen(2.6, 1.8); const c = Math.cos(r), s = Math.sin(r); for (const [o, z] of [[-0.6, 0.2], [0, 0.2], [0.6, 0.2], [-0.3, 0.6], [0.3, 0.6], [0, 1]]) { const a: P3 = [-2 * c - s * o, -2 * s + c * o, z], b: P3 = [2 * c - s * o, 2 * s + c * o, z]; pen.line(a, b, 8, '#6b5039'); pen.line([a[0], a[1], z + 0.14], [b[0], b[1], z + 0.14], 2.4, z > 0.5 ? '#a98560' : '#85664a'); pen.line(b, b, 5.4, '#c09a6a'); } out = true; break; }
    case 'hay': pen = new Pen(1.3, 1.6); pen.box(0, 0, 1.6, 1.3, r, 0, 1.05, '#b79a54'); pen.box(0, 0, 1.3, 1, r, 1.05, 1.1, '#b79a54', '#dcc06d'); out = true; break;
    case 'grave': pen = new Pen(0.6, 1.2); pen.box(0, 0, 0.6, 0.2, 0.1, 0, 0.85, '#8a8e95'); pen.box(0, 0, 0.6, 0.2, 0.1, 0.85, 0.92, '#7c8a6a', '#8fa06f'); out = true; break;
    case 'pole': pen = new Pen(1, 6.6); pen.line([0, 0, 0], [0, 0, 6], 3, '#54443a'); pen.line([-.04,0,0],[-.04,0,6],1,'#aa8b64'); pen.line([-0.7, 0, 5.5], [0.7, 0, 5.5], 2.4, '#4a3c33'); for (const x of [-0.6, 0.6]) pen.line([x, 0, 5.5], [x, 0, 5.75], 2, '#c6d0d4'); break;
    case 'well': { pen = new Pen(1.5, 3); pen.box(0, 0, 1.6, 1.6, 0, 0, 0.8, '#8d9096', '#24343e'); for (const x of [-0.7, 0.7]) pen.line([x, 0, 0.8], [x, 0, 2], 3, '#614b38'); pen.poly([[-1.1,-.8,1.9],[1.1,-.8,1.9],[1.1,0,2.5],[-1.1,0,2.5]],'#683726');
      pen.poly([[-1.1, 0.8, 1.9], [1.1, 0.8, 1.9], [1.1, 0, 2.5], [-1.1, 0, 2.5]], '#b0603f'); pen.poly([[-1.1,-.8,1.9],[1.1,-.8,1.9],[1.1,0,2.5],[-1.1,0,2.5]],'#683726');
      pen.poly([[-1.1, 0.8, 1.9], [1.1, 0.8, 1.9], [1.1, 0.75, 1.78], [-1.1, 0.75, 1.78]], '#5b4636'); for(let k=0;k<11;k++)pen.line([k*.2-1,.8,1.9],[k*.2-1,0,2.5],1,'#87432e');
      pen.line([-.78,0,1.34],[.78,0,1.34],3,'#493122');
      pen.line([0, 0.2, 1.5], [0, 0.2, 1], 1, '#c9b48a'); out = true; break; }
    case 'tent': { const col = ['#8a6a3c', '#55694f', '#9a5040', '#5a6b7c'][p.v % 4], c = Math.cos(r), s = Math.sin(r), q = (x: number, y: number, z: number): P3 => [x * c - y * s, x * s + y * c, z]; pen = new Pen(2.1, 2); pen.poly([q(-1.5, -1.1, 0), q(1.5, -1.1, 0), q(1.5, 0, 1.5), q(-1.5, 0, 1.5)], shade(col, 1.15)); pen.poly([q(-1.5, 1.1, 0), q(1.5, 1.1, 0), q(1.5, 0, 1.5), q(-1.5, 0, 1.5)], col); pen.poly([q(1.5, -1.1, 0), q(1.5, 1.1, 0), q(1.5, 0, 1.5)], shade(col, 0.5)); pen.poly([q(-1.5, 0.14, 1.32), q(1.5, 0.14, 1.32), q(1.5, 0, 1.52), q(-1.5, 0, 1.52)], shade(col, 1.4)); out = true; break; }
    case 'campfire': { pen = new Pen(0.8, 1); for (let i = 0; i < 8; i++) { const a = i * 0.79; pen.line([Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0.05], [Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0.1], 3.6, '#6d7077'); } pen.line([-0.3, 0, 0.1], [0.3, 0.1, 0.2], 3, '#3a2a20'); pen.line([0.25, -0.1, 0.1], [-0.2, 0.15, 0.25], 3, '#4b3527'); pen.line([0, 0, 0.2], [0.02, 0, 0.5], 4, '#f0953a'); pen.line([0, 0, 0.2], [0, 0, 0.35], 2.4, '#ffe08a'); break; }
    case 'hatch': pen = new Pen(1.4, 0.9); pen.box(0, 0, 1.8, 1.4, r, 0, 0.35, '#6f746f', '#8a8f88'); pen.box(0, 0, 1.3, 0.9, r, 0.35, 0.42, '#4f5a4c', '#5f6d59'); out = true; break;
    case 'pump': pen = new Pen(0.8, 2); pen.box(0, 0, 0.7, 0.5, r, 0, 1.4, '#a4443a'); pen.box(0, 0, 0.7, 0.5, r, 1.4, 1.48, '#e8e1d0', '#f2ecdd'); out = true; break;
  }
  const pic = pen.done(a, out); cache.set(key, pic); return pic;
}

export function furnPic(a: Atlas, f: Furniture): Pic {
  const r = f.rot, c = Math.cos(r), s = Math.sin(r), pen = new Pen(Math.hypot(f.w, f.h) / 2 + 0.3, 2.2), b = (w: number, h: number, z0: number, z1: number, col: string, ox = 0, oy = 0, top?: string) => pen.box(ox * c - oy * s, ox * s + oy * c, w, h, r, z0, z1, col, top), { w, h } = f;
  switch (f.type) {
    case 'fridge': case 'locker': {
      const col=f.type==='fridge'?'#dddccc':'#657877';
      b(w,h,0,1.6,col);
      b(w-.07,h-.07,1.6,1.63,shade(col,.94));
      for(const side of [-1,1]){
        b(w,.035,1.02,1.06,'#403d33',0,h*.5*side);
        b(.06,.07,.45,.95,'#433c32',-w*.31,h*.5*side);
        for(let i=0;i<3;i++) b(w*.55,.04,1.21+i*.09,1.24+i*.09,'#48493e',0,h*.5*side);
      }
      break;
    }
    case 'medcab': b(w, h, 0, 1.5, '#e4e6e4'); b(0.35, 0.12, 1.5, 1.52, '#c0392b', 0, 0, '#c0392b'); b(0.12, 0.35, 1.5, 1.53, '#c0392b', 0, 0, '#c0392b'); break;
    case 'bed': { b(w, h, 0, 0.35, '#6b4e38'); b(w - 0.1, h - 0.1, 0.35, 0.5, '#e3e0d6'); b(w * 0.66, h - 0.08, 0.5, 0.56, ['#8c3f3a', '#3f6275', '#6f7d48'][f.building % 3], w * 0.16); b(w * 0.2, h * 0.66, 0.5, 0.64, '#f3f1ea', -w * 0.37); break; }
    case 'sofa': b(w, h, 0, 0.45, '#6f5a7a'); b(w > h ? w : 0.25, w > h ? 0.25 : h, 0.45, 0.85, '#62506d', w > h ? 0 : -w / 2 + 0.12, w > h ? -h / 2 + 0.12 : 0); break;
    case 'table': b(w * 0.85, h * 0.8, 0, 0.65, '#59422f'); b(w, h, 0.65, 0.75, '#9a7650');
      b(.4,.26,.75,.77,'#dfcfad',-.21); b(.16,.16,.75,.95,'#586e67',.23,.1);
      b(.12,.12,.95,.97,'#392b20',.23,.1); break;
    case 'shelf': { const cols = ['#b5533c', '#d8b24a', '#4f7f8c', '#7d9a58', '#c9c5b8']; b(w, h, 0, 1.3, '#7d6146'); const n = Math.floor(Math.max(w, h) / 0.32); for (let i = 0; i < n; i++) { const t = (i + 0.5) / n - 0.5; b(0.22, 0.22, 1.3, 1.5, cols[(i * 7 + f.building) % 5], w > h ? t * w : 0, w > h ? 0 : t * h); } break; }
    case 'crate': b(w, h, 0, 0.8, '#97774a'); for(let j=-2;j<=2;j++) b(w*.18,h-.04,.8,.86,'#bf935b',j*w*.2);
      for(const side of [-1,1]) b(.08,h,.86,.89,'#443e31',w*.32*side);
      b(.23,.18,.86,.88,'#e1d3b1'); break;

    case 'counter': b(w, h, 0, 0.9, '#7b5c40', 0, 0, '#b89468'); break;
    case 'pew': b(w, h, 0, 0.45, '#6e4d33'); b(w, 0.14, 0.45, 0.9, '#7d5a3c', 0, h / 2); break;
    case 'hay': b(w, h, 0, 1, '#bd9f58'); break;
    case 'altar': b(w, h, 0, 0.95, '#d9d4c5'); b(0.1, 0.1, 0.95, 1.7, '#c9a13f'); b(0.45, 0.1, 1.35, 1.45, '#c9a13f'); break;
    case 'machine': b(w, h, 0, 0.9, '#54646a'); b(w * 0.4, h * 0.7, 0.9, 1.5, '#b4793a', w * 0.22); b(w * 0.45, 0.16, 0.9, 1.35, '#c9ced0', -w * 0.2); break;
    default: b(w, h, 0, f.type === 'wardrobe' ? 1.7 : 1.2, '#775338');
  }
  return pen.done(a, true, 8);
}

// Parapets, tar seams, rooftop equipment and painted fascia in local metres.
function terrace(pen: Pen, b: Building, q: (x:number,y:number,z:number)=>P3, R:()=>number) {
  const {w,h,height:z,rot}=b;
  const slab=(x:number,y:number,width:number,depth:number,base:number,height:number,color:string,top?:string)=>{
    const p=q(x,y,z);
    pen.box(p[0],p[1],width,depth,rot,z+base,z+base+height,color,top);
  };
  slab(w/2,h/2,w+.18,h+.18,-.12,.19,'#aea184','#b4a183');
  for(let i=1;i<w;i++) pen.line(q(i,0,z+.08),q(i,h,z+.08),.8,'#56473666');
  for(let i=0;i<w*h*4;i++){
    const x=R()*w,y=R()*h;
    pen.line(q(x,y,z+.08),q(x+.08,y,z+.08),R()*2,i%3?'#59462c55':'#fbe7b688');
  }
  const curb=(x:number,y:number,width:number,depth:number)=>{
    slab(x,y,width,depth,.07,.45,'#ad9876','#ead6b0');
    slab(x,y,width+.05,depth+.05,.52,.06,'#50473a','#f7e6bf');
  };
  curb(w/2,.1,w,.24); curb(.1,h/2,.24,h);
  for(const x of (b.kind==='shop'?[w*.2,w*.2+1.65]:[w*.17])){
    const y=h*.25;
    slab(x+.5,y-.29,2.1,1.64,.08,.01,'#564739','#564739');
    slab(x,y,1.45,1.35,.09,.69,'#7c8079','#d6d1bc');
    for(let i=0;i<5;i++) pen.line(q(x-.58,y+.68,z+.21+i*.1),q(x+.58,y+.68,z+.21+i*.1),1,'#252628');
    const p=q(x,y,z+.8);
    pen.line(p,p,15,'#242a29'); pen.line(p,p,11,'#535957');
    for(let i=0;i<6;i++)pen.line(p,q(x+.33*Math.cos(i*1.047),y+.38*Math.sin(i*1.047),z+.8),1,'#131818');
    pen.line(p,p,4,'#999685');
  }
  for(const y of [.44,.49]) pen.line(q(w*.2,h*y,z+.1),q(w*.85,h*y,z+.1),2,'#514539');
  slab(w*.79,h*.28,2.4,1.6,.1,.23,'#463e32','#273536');
  for(let i=-1;i<=1;i++) slab(w*.79+i*.75,h*.28,.68,1.46,.33,.06,'#8a8268','#526668');
  const x=w*.78,y=h*.74;
  if (b.kind==='shop' || b.kind==='gas') {
  slab(x+.64,y-.37,1.45,1.18,.08,.01,'#654e36','#654e36');
  for(let i=0;i<=18;i++){
    const p=q(x,y,z+.1+i*.068);
    pen.line(p,p,19,i===18?'#ca7950':i%7===0?'#523526':'#90462c');
  }
  slab(x,y,.32,.32,1.32,.1,'#655046');
  } else {
    for(let i=0;i<4;i++){
      const tx=w*.21+i*.65, ty=h*.31;
      slab(tx+.27,ty-.17,.95,.8,.08,.04,'#504632');
      slab(tx,ty,.49,.59,.12,.34,'#918f7f','#d4c6a9');
      slab(tx,ty,.33,.41,.46,.03,'#292b2a');
    }
  }
  curb(w-.1,h/2,.24,h); curb(w/2,h-.1,w,.24);
  const clinic=b.kind==='clinic';
  if(clinic){
    slab(w/2,h*.7,3,3,.1,.06,'#eee8d4');
    for(const d of [0,1]) slab(w/2,h*.7,d?.7:2.5,d?2.5:.7,.16,.03,'#ac3124');
  }
  const g=pen.g, [px,py]=pen.p(q(0,h,0));
  g.save(); g.transform(Math.cos(rot),Math.sin(rot)*K,0,1,px,py);
  const width=w*PPM;
  g.fillStyle='#252421'; g.fillRect(width*.17,-39,width*.66,24);
  g.fillStyle=clinic?'#993e2e':'#25443c'; g.fillRect(width*.17,-40,width*.66,22);
  g.strokeStyle='#e3c38c'; g.lineWidth=.8; g.strokeRect(width*.17+2,-38,width*.66-4,18);
  g.fillStyle='#f9e6bd'; g.font='bold 12px sans-serif'; g.textAlign='center';
  g.fillText(b.name.toUpperCase(),width/2,-25,width*.6);
  g.restore();
}

// ---------- buildings from outside ----------
function flatRoof(b: Building) { return ['shop','gas','clinic','police'].includes(b.kind); }
function ridge(b: Building) { const long = b.w >= b.h, rise = flatRoof(b) ? 0 : Math.min(b.w, b.h) * (b.kind === 'church' ? 0.46 : 0.3); return long ? { long, rise, a: { x: 0, y: b.h / 2 }, b: { x: b.w, y: b.h / 2 } } : { long, rise, a: { x: b.w / 2, y: 0 }, b: { x: b.w / 2, y: b.h } }; }
export function housePic(a: Atlas, b: Building): Pic {
  const rng = new Rng(b.id * 97 + 3), R = () => rng.next(), r = ridge(b), pen = new Pen(Math.hypot(b.w, b.h) / 2 + 0.8, b.height + r.rise + (b.kind === 'church' ? 6 : 1.4), undefined, a.resolution);
  const q = (x: number, y: number, z: number): P3 => { const p = toWorld(b, x, y); return [p.x - b.x, p.y - b.y, z]; };
  const C = [[0, 0], [b.w, 0], [b.w, b.h], [0, b.h]];
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = C[i], [x2, y2] = C[(i + 1) % 4], A = q(x1, y1, 0), B = q(x2, y2, 0), ny = -(B[0] - A[0]), nx = B[1] - A[1], l = Math.hypot(nx, ny); if (ny <= 0.01) continue;
    const col = shade(flatRoof(b) ? '#e5d7b8' : b.wall, 1.02 - (nx / l) * 0.4), at = (t: number, z: number): P3 => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, z];
    const gable = (i % 2 === 1) === r.long;
    pen.poly(gable ? [at(0, 0), at(1, 0), at(1, b.height), at(0.5, b.height + r.rise), at(0, b.height)] : [at(0, 0), at(1, 0), at(1, b.height), at(0, b.height)], col);
    const stone = b.kind === 'church' || b.kind === 'clinic' || b.kind === 'police' || b.kind === 'gas';
    if (stone) for (let k = 0; k < l * b.height * 2.5; k++) { const t = R() * 0.95, z = Math.floor(R() * b.height * 3) / 3; pen.line(at(t, z + 0.1), at(t + 0.4 / l, z + 0.1), 1.4, shade(col, 0.88 + R() * 0.2)); }
    else for (let z = 0.25; z < b.height; z += 0.27) pen.line(at(0, z), at(1, z), 0.8, shade(col, 0.84));
    pen.line(at(0, 0.04), at(1, 0.04), 2.4, mix(col, '#4d6530', 0.7));
    const strip = (left: number, right: number, bottom: number, top: number, paint: string) =>
      pen.poly([at(left,bottom),at(right,bottom),at(right,top),at(left,top)],paint);
    strip(0,1,0,.24,'#514738');
    strip(0,1,.24,.31,'#af9b7b');
    for (let j=0;j<l*13;j++) {
      const t=R(), z=R()**3*1.1;
      pen.line(at(t,z),at(t,z+R()*.3),R()*2,'#432a184d');
    }
    for (const edge of [0,1]) {
      pen.line(at(edge,0),at(edge,b.height),3.7,shade(col,.55));
      pen.line(at(edge,.2),at(edge,b.height),1.6,'#ebdbb8');
    }
    if (gable && !flatRoof(b)) {
      for (let j=0;j<6;j++) pen.line(at(.44,b.height+.12*j),at(.56,b.height+.12*j),1.4,'#352c24');
    }
    for (const o of b.openings) {
      const along = Math.abs((o.x - x1) * (y2 - y1) - (o.y - y1) * (x2 - x1)) < 0.05; if (!along || o.kind === 'gap') continue;
      const t = Math.hypot(o.x - x1, o.y - y1) / l, hw = o.len / 2 / l;
      strip(t-hw-.11/l,t+hw+.11/l,o.kind==='door'?0:.61,2.18,'#453a2c');
      if (o.kind === 'door') { pen.poly([at(t - hw, 0), at(t + hw, 0), at(t + hw, 2.1), at(t - hw, 2.1)], shade(col, 1.35)); pen.poly([at(t - hw * 0.82, 0), at(t + hw * 0.82, 0), at(t + hw * 0.82, 1.95), at(t - hw * 0.82, 1.95)], '#4a3226'); for (let j=-.8;j<.8;j+=.24) pen.line(at(t+j*hw,.05),at(t+j*hw,1.94),1, '#251e1a');
        strip(t-hw*.7,t+hw*.7,1.08,1.8,'#171c1e');
        pen.line(at(t+hw*.55,.85),at(t+hw*.72,.85),2,'#dcbb70');
        pen.line(at(t-hw,.04),at(t+hw,.04),3,'#c7b497'); }
      else { pen.poly([at(t - hw * 1.12, 0.8), at(t + hw * 1.12, 0.8), at(t + hw * 1.12, 1.95), at(t - hw * 1.12, 1.95)], '#e8e4da'); pen.poly([at(t - hw * 0.9, 0.92), at(t + hw * 0.9, 0.92), at(t + hw * 0.9, 1.83), at(t - hw * 0.9, 1.83)], '#2b3640'); pen.line(at(t, 0.92), at(t, 1.83), 1.2, '#e8e4da'); pen.line(at(t - hw * 0.6, 1.6), at(t - hw * 0.2, 1.75), 1, '#8fa8b8'); pen.line(at(t - hw * 1.12, 0.78), at(t + hw * 1.12, 0.78), 1.8, '#f2eddf');
        pen.line(at(t-hw,1.36),at(t+hw,1.36),1,'#c6bda8');
        if (!stone && b.kind === 'house') for (const side of [-1,1]) {
          const left=t+side*hw*1.15, right=left+side*.44/l;
          if (right < 0 || right > 1) continue;
          strip(left,right,.79,1.96,'#3b493e');
          for (let j=0;j<7;j++) pen.line(at(left,.9+j*.15),at(right,.9+j*.15),.9,'#818461');
        }
      }
    }
    strip(0,1,b.height-.31,b.height,'#231b1a77');
    if(flatRoof(b)) strip(0,1,b.height-.28,b.height-.12,b.kind==='clinic'?'#9c382b':'#354c48');
  }
  if (flatRoof(b)) {
    terrace(pen,b,q,R);
    return pen.done(a,false,24);
  }
  // Roof: two slopes, far one first, tiled, weathered and mossy in places.
  const e = 0.32, ez = b.height - e * 0.45, rz = b.height + r.rise;
  const slopes = (r.long ? [[[-e, -e], [b.w + e, -e], [b.w + e, b.h / 2], [-e, b.h / 2]], [[-e, b.h + e], [b.w + e, b.h + e], [b.w + e, b.h / 2], [-e, b.h / 2]]] : [[[-e, -e], [-e, b.h + e], [b.w / 2, b.h + e], [b.w / 2, -e]], [[b.w + e, -e], [b.w + e, b.h + e], [b.w / 2, b.h + e], [b.w / 2, -e]]]).map((v) => v.map(([x, y], i) => q(x, y, i < 2 ? ez : rz)));
  slopes.sort((u, v) => u[0][1] + u[1][1] - v[0][1] - v[1][1]);
  slopes.forEach((v) => {
    const at = (t: number, u: number): P3 => [0, 1, 2].map((k) => (v[0][k] * (1 - t) + v[1][k] * t) * (1 - u) + (v[3][k] * (1 - t) + v[2][k] * t) * u) as P3, len = Math.hypot(v[1][0] - v[0][0], v[1][1] - v[0][1]), out = [(v[0][0] + v[1][0]) / 2 - (v[2][0] + v[3][0]) / 2, (v[0][1] + v[1][1]) / 2 - (v[2][1] + v[3][1]) / 2], lit = 0.88 + (-out[0] + out[1]*.55) / Math.hypot(...out) * 0.38;
    const tile = shade(b.roof, lit * 1.3); pen.poly(v, tile);
    const metal = ['warehouse','barn','hunter'].includes(b.kind) || b.id%4===0;
    const rows = metal ? 3 : Math.ceil(Math.hypot(...out)/.3), n = Math.ceil(len/(metal?.63:.36));
    for (let k=0;k<rows;k++) {
      const u=k/rows, top=(k+1)/rows;
      for(let j=0;j<n;j++){
        const left=j/n, right=(j+1)/n;
        const tint=shade(tile,.73+R()*.47);
        pen.poly([at(left,u),at(right,u),at(right,top),at(left,top)],tint);
        pen.line(at(left,u),at(left,top),metal?1.7:.65,shade(tint,.51));
        pen.line(at(left+.06/n,u),at(left+.06/n,top),metal?1.2:.6,shade(tint,1.52));
        if(R()<.25) pen.line(at(left+.5/n,top),at(left+.5/n,top-R()/rows),R()*3,'#452e204f');
      }
      pen.line(at(0,u),at(1,u),1,shade(tile,.51));
      pen.line(at(0,u+.13/rows),at(1,u+.13/rows),.6,shade(tile,1.38));
    }
    for (let j=0;j<8;j++){
      const x=R(),y=R();
      for(let k=0;k<52;k++){
        const t=x+(R()-.5)*.09,u=y+(R()-.5)*.2;
        if(t>0 && t<1 && u>0 && u<1) pen.line(at(t,u),at(t,u),R()*3,k%3?'#443a2299':'#b0a65e99');
      }
    }
    for(const side of [0,1]) pen.line(at(side,0),at(side,1),2.6,'#dfcfab');
    pen.line(at(0,0),at(1,0),3.6,'#322c26');
    pen.line(at(0,.01),at(1,.01),1.4,'#b4a68b');
    if (out[1]>0 && b.kind==='house') {
      for(const x of (b.id%3===0?[.28]:b.id%3===1?[.2,.46]:[.49])){
        const d=.55/len;
        const pane=(a:number,b:number,c:string)=>pen.poly([at(x-a,.5-b),at(x+a,.5-b),at(x+a,.5+b),at(x-a,.5+b)],c);
        pane(d+.012,.164,'#302820'); pane(d,.15,'#d7c6a9'); pane(d-.009,.13,'#233038');
        pen.line(at(x-d,.46),at(x+d,.46),1.6,'#c6b99f');
        pen.line(at(x-d+.01,.6),at(x+d-.01,.6),2.1,'#759098');
      }
    }
  });
  pen.line(q(r.long ? -e : b.w / 2, r.long ? b.h / 2 : -e, rz), q(r.long ? b.w + e : b.w / 2, r.long ? b.h / 2 : b.h + e, rz), 2.6, shade(b.roof, 1.75));
  if (b.kind === 'church') { const [x, y] = q(b.w / 2, b.h - 2.2, 0); pen.box(x, y, 3, 3, b.rot, b.height + 0.6, b.height + 4, '#d2cbba'); const z = b.height + 4;
    for(const dir of [-1,1]){
      const dot:P3=[x+dir*.56,y+1.46,z-1.6];
      pen.line(dot,[dot[0],dot[1],z-.83],7,'#29281f');
      for(let j=0;j<4;j++) pen.line([dot[0]-.2,dot[1],z-1.57+j*.22],[dot[0]+.2,dot[1],z-1.57+j*.22],1,'#686353');
    }
    pen.box(x,y,3.3,3.3,b.rot,z-.18,z,'#847861');
    const t = [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]].map(([u, v]) => { const c = Math.cos(b.rot), s = Math.sin(b.rot); return [x + u * c - v * s, y + u * s + v * c, z] as P3; }), top: P3 = [x, y, z + 3.2]; for (const i of [0, 3, 1, 2]) pen.poly([t[i], t[(i + 1) % 4], top], ['#56616c', '#444e59', '#8a98a3', '#6d7a86'][i]); pen.line(top, [x, y, z + 4.2], 2, '#c9a13f'); pen.line([x - 0.3, y, z + 3.85], [x + 0.3, y, z + 3.85], 2, '#c9a13f'); }
  else if (['house', 'cabin', 'hunter', 'school'].includes(b.kind)) {
    const [x,y]=q(b.w*(r.long?.78:.5),b.h*(r.long?.5:.68),0);
    const roofBase=rz-.38;
    for(let row=0; row<7; row++){
      const bottom=roofBase+row*.18;
      pen.box(x,y,.76,.76,b.rot,bottom,bottom+.18,row%2?'#965239':'#a56447');
      pen.line([x-.31,y+.36,bottom],[x+.31,y+.36,bottom],.5,'#402720');
    }
    pen.box(x,y,.94,.94,b.rot,rz+.88,rz+1.04,'#553e33','#b8a388');
    pen.box(x,y,.56,.56,b.rot,rz+1.04,rz+1.06,'#281f19','#231f19');
  }
  return pen.done(a, false, 14);
}

// ---------- people ----------
export const CELLW = 56, CELLH = 56, FOOT = 16, DIRS = 8;
export const POSE = { idle: 0, walk: 1, act: 5, crouch: 6, lie: 7, recoil: 8, flinch: 9, fall: 10, follow: 11 } as const;
export const POSES = POSE.follow + 1;
export interface Look { skin: string; hair: string; coat: string; legs: string; hat: string | null; pack: string | null; zombie: boolean; noL: boolean; noR: boolean; weapon: 'none' | 'blade' | 'bat' | 'gun' | 'long' | 'spear'; figure: Figure; style: number; hook: boolean; type: ZType }
const pick = <T,>(xs: T[], n: number) => xs[((n % xs.length) + xs.length) % xs.length];
export function survivorLook(seed: number, figure: Figure): Omit<Look, 'noL' | 'noR' | 'weapon' | 'zombie' | 'hook' | 'type'> {
  return { figure, style: seed % 7, skin: pick(['#e9bd98', '#d9a27a', '#a8714c', '#7c5136', '#f0cba9'], seed), hair: pick(['#3a2a20', '#8a5a2e', '#c9a35a', '#1f1d22', '#7d7a78', '#9b4a2c'], seed >> 2), coat: pick(['#aa4932', '#d09939', '#387281', '#6e813f', '#895c50', '#be6943', '#405a73', '#a03429'], seed >> 1), legs: pick(['#3d4554', '#5a4a3c', '#2f3a3a', '#4b4560'], seed >> 3), hat: pick([null, figure === 'woman' ? null : '#c8473d', '#f0e6d2', null, '#37506b', '#7d8f4a'], seed >> 4), pack: pick(['#6b5638', '#4b5b44', null, '#74402f'], seed >> 5) };
}
export function zombieLook(v: number, figure: Figure, type: ZType): Look {
  const base = plainDead(v, figure); if (type === 'sprinter') return { ...base, type, coat: '#8c3b34', legs: '#26292f', skin: '#a9b48f' }; if (type === 'screamer') return { ...base, type, coat: '#c9c7b8', legs: '#c9c7b8', skin: '#c3c9b4', hair: '#26231f', style: 1 }; if (type === 'bloater') return { ...base, type, coat: '#6f7a3c', skin: '#8fa04a' }; if (type === 'brute') return { ...base, type, coat: '#2c3440', legs: '#23282f', hat: '#1e242c' }; return { ...base, type };
}
function plainDead(v: number, figure: Figure): Look { return { figure, style: v * 3 + 1, hook: false, type: 'walker', skin: pick(['#8fa37a', '#9aa58c', '#7d9480', '#a3a487'], v), hair: pick(['#3b3b33', '#55503f', '#2d302c'], v), coat: pick(['#5d6157', '#6d5a50', '#4c5a66', '#74705c', '#59484f', '#3f4d45'], v), legs: pick(['#3c3d3a', '#4a4038', '#34404a'], v), hat: null, pack: null, zombie: true, noL: v === 4, noR: false, weapon: 'none' }; }

export function sheet(k: Look): CanvasSource {
  const [c, g] = canvas(CELLW * DIRS * 2, CELLH * POSES * 2); g.scale(2,2); g.lineCap = 'round'; g.lineJoin = 'round';
  for (let d = 0; d < DIRS; d++) for (let pose = 0; pose < POSES; pose++) person(g, d * CELLW + CELLW / 2, pose * CELLH + CELLH - FOOT, (d / DIRS) * Math.PI * 2, pose, k);
  crisp(c, true, 14); return new CanvasSource({ resource: c, resolution: 2, scaleMode: 'linear' });
}
/** A tiny jointed figure, projected like the rest of the world, so all eight directions come for free. */
function person(g: Ctx, ox: number, oy: number, dir: number, pose: number, k: Look) {
  const lie = pose === POSE.lie, cr = pose === POSE.crouch, act = pose === POSE.act || pose === POSE.recoil, fx = Math.cos(dir), fy = Math.sin(dir), step = pose >= 1 && pose <= 4 ? Math.sin(((pose - 1) / 4) * Math.PI * 2 + 0.6) : 0, bob = pose >= 1 && pose <= 4 ? Math.abs(step) * 0.06 : 0;
  const recoil = pose === POSE.recoil, flinch = pose === POSE.flinch;
  const falling = pose === POSE.fall, follow = pose === POSE.follow;
  const aiming = act && (k.weapon === 'long' || k.weapon === 'gun');
  const sprint = k.type === 'sprinter', heavy = k.type === 'brute';
  // f = forwards, r = to the right, z = up (metres). Lying down tips the body backwards onto the ground.
  const kid = k.figure === 'kid', size = kid ? 0.7 : k.type === 'brute' ? 1.22 : k.figure === 'woman' ? 0.95 : 1, crawl = k.type === 'crawler', wide = k.type === 'bloater' ? 1.75 : k.type === 'brute' ? 1.35 : k.figure === 'woman' ? 0.84 : 1;
  const P = (f: number, r: number, z: number): [number, number, number] => { f *= size; r *= size * Math.min(1.4, wide); z *= size;
    if (falling && !crawl) {
      const t = z;
      z = Math.max(.06, t*.58 + f*.65);
      f = .44 - t*.79 + f*.55;
    }
    if (crawl && !lie) { const t = z; z = 0.16 + (t > 1.4 ? 0.14 : 0); f = t - 0.9 + f * 0.6; } if (lie) { const t = z; z = 0.18 + Math.max(0, f) * 0.5; f = 0.8 - t; } const x = fx * f - fy * r, y = fy * f + fx * r; return [ox + x * PPM, oy + y * PPM * K - z * PPM * ZK, y]; };
  const parts: { y: number; d: () => void }[] = [];
  type Joint = [number,number,number];
  const limb = (a: Joint,b: Joint,w: number,col: string,bias=0) => {
    parts.push({y:(a[2]+b[2])/2+bias,d:()=>{
      const stroke=(width:number,c:string,offset:number)=>{
        g.lineWidth=width; g.strokeStyle=c; g.beginPath();
        g.moveTo(a[0]+offset,a[1]+offset*.5); g.lineTo(b[0]+offset,b[1]+offset*.5); g.stroke();
      };
      const width=w*size;
      stroke(width,shade(col,.52),0);
      stroke(width*.78,col,-width*.11);
      if(width>2) stroke(width*.22,shade(col,1.42),-width*.32);
    }});
  };
  const low = cr ? .35 : aiming ? .09 : flinch ? .13 : 0;
  const hip = .76-low+bob, sh = 1.34-low+bob-(k.zombie && !heavy ? .09 : 0);
  const lean = flinch ? -.27 : recoil ? -.08 : aiming ? .12 : follow ? .22 :
    k.zombie ? (act ? .42 : sprint ? .34 : heavy ? .12 : .19+(k.style%3)*.06+step*.055) :
    cr ? .25 : step ? .1 : .01;
  for (const side of [-1,1]) {
    const stride=step*side, dragging=k.zombie && !sprint && !heavy && side<0;
    const foot=stride*(dragging?.19:sprint?.54:.4)+(cr?(side>0?.34:-.25):aiming?-.21*side:dragging?-.13:0);
    const offset=side*(aiming?.19:.132);
    const knee=P(foot*.48+.09+(cr?.25:0),offset,.4-low*.35);
    const heel=P(foot,offset,.08+Math.max(0,stride)*.115);
    limb(P(0,offset,hip),knee,3.8,k.legs,-.06);
    limb(knee,heel,3.2,k.legs,-.05);
    limb(heel,P(foot+.14,offset,.05+Math.max(0,stride)*.115),3.1,'#291f1a');
    limb(knee,knee,3.3,k.zombie && side===1 ? shade(k.skin,.62) : shade(k.legs,1.24));
    limb(heel,P(foot,offset,.21),3.7,'#342b21',.04);
    if(!k.zombie) limb(P(.02,side*.17,hip-.12),P(.03,side*.17,hip-.23),3,shade(k.legs,1.4),.06);
  }
  const a=P(lean*.3,0,hip+.05), b=P(lean,0,sh);
  limb(a,b,8.3*wide,k.coat);
  limb(P(lean,-.16,sh-.02),P(lean,.16,sh-.02),4.4,k.coat,.015);
  limb(P(lean*.3,-.17,hip+.07),P(lean*.3,.17,hip+.07),2.1,'#352f27',.12);
  if (!k.zombie) {
    for(const side of [-1,1]){
      const x=side*.137;
      limb(P(lean+.06,x,sh+.04),P(lean*.5+.15,x,hip+.16),1.25,'#4b4030',.14);
      limb(P(.12,x,hip+.1),P(.12,x,hip+.17),2.5,'#78674a',.19);
    }
    const vest = k.style%2===0 ? '#454736' : shade(k.coat,.66);
    limb(P(lean+.11,0,sh-.06),P(lean*.5+.15,0,hip+.2),5.8,vest,.1);
    limb(P(lean+.17,0,sh-.02),P(lean*.5+.22,0,hip+.15),.75,'#b1a078',.13);
    for(const side of [-1,1]){
      const x=side*.11;
      limb(P(lean+.16,x,sh-.16),P(lean+.16,x,sh-.24),2.6,shade(vest,1.35),.14);
      limb(P(lean+.19,x,sh-.16),P(lean+.19,x,sh-.16),.95,'#d4ba83',.16);
      limb(P(lean,side*.24,sh-.08),P(lean,side*.24,sh-.14),3.5,shade(k.coat,1.2),.08);
    }
    limb(P(lean,-.135,sh+.02),P(lean,.135,sh+.02),2.25,k.style%2?'#b8a273':'#4e5239',.2);
    if(k.pack){
      limb(P(-.28,-.16,sh),P(-.28,.16,sh),3.6,'#888467',.04);
      for(const side of [-1,1]) limb(P(-.28,side*.1,sh-.07),P(-.28,side*.1,sh+.07),1,'#302b1f',.08);
    }
  } else {
    limb(P(lean+.12,.09,sh),P(lean+.14,.02,sh-.19),2.7,'#6a241d',.13);
    // Torn hems and exposed seams follow the spine through every pose.
    for(let i=0;i<5;i++){
      const side=(i-2)*.076;
      limb(P(.1,side,hip+.13),P(.12,side,hip-.08-((k.style+i*3)%5)*.045),1.7,shade(k.coat,.65+i*.09),.14);
    }
    for(let i=0;i<3;i++)limb(P(lean+.1,-.11,sh-.08-i*.084),P(lean+.14,.04,sh-.16-i*.084),1.1,'#482120',.2);
    if(heavy){
      for(const side of [-1,1]){
        limb(P(lean,side*.1,sh),P(lean,side*.24,sh-.1),5.4,'#58606a',.19);
        limb(P(lean,side*.1,sh+.1),P(lean,side*.24,sh),1.2,'#acaa92',.22);
      }
    } else if(k.type==='bloater'){
      limb(P(lean+.09,0,hip+.21),P(lean+.14,0,hip+.26),13.5,'#92954f',.23);
      for(let j=0;j<5;j++){
        const spot=P(lean+.26,(j-2)*.07,hip+.19+(j%2)*.16);
        limb(spot,spot,2.1,'#514c28',.3);
      }
    } else if(sprint) limb(P(lean,-.2,sh),P(.11,.18,hip),1.35,'#c7af78',.21);
    else if(k.type==='screamer') limb(P(lean,-.13,sh),P(lean,.13,sh),4,'#872f27',.18);
  }
  if(k.pack){
    limb(P(-.22,0,hip+.17),P(-.22,0,sh-.04),6.8,k.pack,.02);
    limb(P(-.36,-.11,sh-.09),P(-.36,.11,sh-.09),2.2,shade(k.pack,1.25),.025);
    limb(P(-.38,0,hip+.22),P(-.38,0,hip+.29),3.8,shade(k.pack,.85),.03);
  }
  const hands: [number, number, number][] = [];
  for (const s of [-1, 1]) {
    const S = P(lean, s * 0.215, sh - 0.06); if ((s < 0 ? k.noL : k.noR) && k.hook) { const e = P(lean + 0.12, s * 0.33, sh - 0.42), t = P(lean + 0.24, s * 0.33, sh - 0.36); limb(S, e, 3.6, k.coat, 0.03); limb(e, t, 1.8, '#d3dade', 0.07); continue; } if (s < 0 ? k.noL : k.noR) { limb(S, P(lean, s * 0.3, sh - 0.2), 4.2, '#e4dccb'); limb(P(lean, s * 0.31, sh - 0.24), P(lean, s * 0.31, sh - 0.25), 3.4, '#8c2f2a', 0.02); continue; }
    const two = k.weapon === 'long' || k.weapon === 'spear';
    const trailing = (k.style%2===0 ? 1 : -1) === s;
    let Hh: Joint;
    if(lie || falling || flinch) Hh=P(.02,s*.52,hip+.22);
    else if(k.zombie){
      if(act) Hh=P(.94,s*.16,sh+.04);
      else if(follow) Hh=P(.62,s*.27,sh-.46);
      else if(sprint) Hh=P(.35-step*s*.4,s*.24,sh-.32-step*s*.2);
      else if(k.type==='screamer') Hh=P(.34,s*.46,sh+.22+step*.09);
      else if(trailing) Hh=P(.16+step*.15,s*.35,hip-.08);
      else Hh=P(.63-step*s*.12,s*.22,sh-.18+step*s*.16);
    } else if(cr) Hh=P(.5,s*.12,.45);
    else if(aiming) Hh=P((k.weapon==='long' && s<0?.69:.43)-(recoil?.12:0),.09+s*.035,sh-.035+(recoil?.085:0));
    else if(follow) Hh=P(.42,s*.2,hip+.02);
    else if(act) Hh=P(s>0 || two?.59:.22,s*.16,sh-(s>0 || two?.07:.31));
    else Hh=two ? P(s>0?.24:.49,s*.09,sh-.22) : P(-step*s*.24+.05,s*.32,hip+.04);
    const E: Joint = [S[0]+(Hh[0]-S[0])*.42, S[1]+(Hh[1]-S[1])*.42+(aiming?4.6:1.35), S[2]+(Hh[2]-S[2])*.42];
    const sleeve=k.zombie && trailing ? k.skin : k.coat;
    limb(E,Hh,heavy?4.7:2.65,k.zombie?shade(k.skin,.77):shade(k.coat,.72),.025);
    limb(S,E,heavy?5:3.72,sleeve,.03);
    if(!k.zombie){
      const cuff: Joint=[E[0]*.28+Hh[0]*.72,E[1]*.28+Hh[1]*.72,Hh[2]];
      limb(cuff,Hh,2.78,'#3c3226',.055);
      if(s===1)limb(E,E,2.3,'#d8ab65',.08);
    } else {
      for(let j=-1;j<=1;j++){
        const finger: Joint=[Hh[0]+fx*2+j,Hh[1]+fy*1.6+j*.68,Hh[2]];
        limb(Hh,finger,.74,'#bdb694',.08);
      }
    }
    limb(Hh,Hh,2.51,k.skin,aiming?.3:.065);
    hands[s<0?0:1]=Hh;
  }
  const hand = hands[1] ?? hands[0];
  if (hand && k.weapon !== 'none' && !cr && !lie) {
    const gun = k.weapon === 'gun' || k.weapon === 'long', l = k.weapon === 'spear' ? .85 : k.weapon === 'long' ? .72 : k.weapon === 'gun' ? 0.34 : k.weapon === 'bat' ? 0.75 : 0.45, R0 = hands[1] ? 0.1 : -0.1;
    const tip = aiming ? P((k.weapon==='gun'?.84:1.2)-(recoil?.11:0),R0,sh-.03+(recoil?.17:0)) :
      follow ? P(.4+l,.1,hip-.21) : act || k.weapon === 'long' || k.weapon === 'spear' ? P(act ? 0.5 + l : 0.3 + l * 0.7, act ? R0 : -0.28, act ? sh - 0.08 : hip + 0.5) : P(0.16, hands[1] ? 0.38 : -0.38, gun ? hip - 0.22 : hip - l * 0.8);
    const along=(t:number):Joint=>[hand[0]+(tip[0]-hand[0])*t,hand[1]+(tip[1]-hand[1])*t,hand[2]];
    if(gun){
      limb(hand,tip,1.5,'#171a1a',.19);
      limb(hand,along(.57),2.7,'#373832',.2);
      if(k.weapon==='long'){
        limb(along(-.42),hand,2.9,'#71452c',.19);
        const mag=along(.28);
        limb(mag,[mag[0],mag[1]+3,mag[2]],1.8,'#202421',.2);
        limb(along(.72),tip,.55,'#918f7d',.22);
        const sight=along(.32);
        limb([sight[0]-2,sight[1]-2,sight[2]],[sight[0]+2,sight[1]-2,sight[2]],1.65,'#282924',.22);
        limb(along(.9),tip,1.96,'#141817',.22);
      }
    } else {
      limb(hand,tip,k.weapon==='bat'?2.4:1.55,k.weapon==='blade'?'#dcd7bc':'#966434',.16);
      if(k.weapon==='spear') limb(along(.85),tip,1.9,'#d7d4be',.18);
    }
  }
  const hz=sh+(k.zombie?.21:aiming?.22:.29);
  const h=P(lean+(k.zombie?.17:aiming?.125:.04),k.zombie?step*.065:0,hz);
  parts.push({y:h[2]+.32,d:()=>{
    const disc=(x:number,y:number,rx:number,ry:number,col:string)=>{
      const light=g.createRadialGradient(x-rx*.45,y-ry*.55,.2,x,y,rx*1.14);
      light.addColorStop(0,shade(col,1.36)); light.addColorStop(.55,col); light.addColorStop(1,shade(col,.47));
      g.fillStyle=light; g.beginPath(); g.ellipse(x,y,rx,ry,0,0,Math.PI*2); g.fill();
    };
    const [x,y]=h, scale=kid?.86:1, hair=k.hat??(k.figure==='man' && k.style===5?k.skin:k.hair);
    g.save(); g.translate(x,y); g.scale(scale,scale);
    if(k.figure==='woman' && k.style%3!==0) disc(-fx*3,-fy*2+1,2.1,3.1,k.hair);
    if(k.zombie)g.rotate((k.style%3-1)*.34+step*.14);
    disc(0,0,3.55,3.9,hair);
    if(fy>-.5){
      disc(fx*1.35,1.25,2.72,3.1,k.skin);
      if(k.figure==='man' && k.style%3===1) disc(fx*1.65,3.1,2.4,1.55,k.hair);
      for(const s of [-1,1]) if(fx*s<.7) {
        if(k.zombie)disc(fx*2.35+s*1.1,1.24,1.16,.93,'#362c21');
        g.fillStyle=k.zombie?'#ead9aa':'#36221a'; g.fillRect(fx*2.35+s*1.1-.48,1.05,1,.65);
      }
      disc(fx*2.65,2.08,.63,.74,k.skin);
    }
    if(k.zombie && fy>-.5) {
      disc(fx*2.1,3.5,1.45,k.type==='screamer'?1.94:.93,'#471816');
      g.fillStyle='#d2c49a';g.fillRect(fx*2.1-1,2.8,1.8,.4);
    }
    disc(-fx*.4,-1.62,3.51,2.67,hair);
    if(k.zombie && !kid) {
      if(k.style%4===1) disc(-fx*1.6,-2.61,1.67,1.34,'#704136');
      else if(k.style%4===0) disc(0,-1.7,3.3,2.52,k.skin);
      else for(let j=0;j<5;j++) disc(j-2,-3.3+(j%2)*.7,.76,1.43,hair);
    } else if(!k.hat) {
      for(let i=-2;i<=2;i++) disc(i*1.04,-1.38-Math.abs(i)*.27,1.02,1.76,shade(hair,1+i*.06));
    }
    if(k.hat) disc(fx*2,-1+fy*1.9,3.77,1.18,k.hat);
    g.restore();
  }});
  parts.sort((p, q) => p.y - q.y).forEach((p) => p.d());
}
export const softDot = (r: number, col: string) => { const [c, g] = canvas(r * 2, r * 2), q = g.createRadialGradient(r, r, 0, r, r, r); q.addColorStop(0, col); q.addColorStop(1, col.replace(/[\d.]+\)$/, '0)')); g.fillStyle = q; g.fillRect(0, 0, r * 2, r * 2); return c; };
export { inPoly };

// ---------- vehicles ----------
const PAINT = ['#b8473a', '#3f6f9c', '#d9b24c', '#e4e0d4', '#4e7a52', '#7d8a94', '#c9763a', '#3d4450'];
const vcache = new Map<string, Pic>(); export const VDIRS = 24;
/** Each vehicle is a handful of boxes seen from any of 24 headings. */
export function vehiclePic(a: Atlas, kind: VehicleKind, look: number, d: number, broken: boolean): Pic {
  const key = `${kind}|${look % 8}|${d}|${broken}`, had = vcache.get(key); if (had) return had; const r = (d / VDIRS) * Math.PI * 2, c = Math.cos(r), s = Math.sin(r), col = broken ? mix(PAINT[look % 8], '#5c4a3c', 0.55) : PAINT[look % 8], glass = broken ? '#1c2126' : '#4c6a7a', bike = kind === 'motorbike' || kind === 'bicycle', pen = new Pen(bike ? 1.3 : 3.65, bike ? 1.4 : 2.4);
  const parts: [number, () => void][] = [], box = (f: number, q: number, w: number, h: number, z0: number, z1: number, k: string, top?: string) => parts.push([z0 * 4 + f * s + q * c, () => pen.box(f * c - q * s, f * s + q * c, w, h, r, z0, z1, k, top)]), at = (f: number, q: number, z: number): P3 => [f * c - q * s, f * s + q * c, z];
  if (bike) { const m = kind === 'motorbike', ring = (f: number) => { const pts = Array.from({ length: 13 }, (_, i) => at(f + Math.cos(i * 0.524) * 0.32, 0, 0.34 + Math.sin(i * 0.524) * 0.32)); for (let i = 1; i < 13; i++) pen.line(pts[i - 1], pts[i], m ? 3 : 1.6, '#25272c'); }; ring(-0.55); ring(0.55); if (m) { pen.box(0, 0, 0.9, 0.3, r, 0.4, 0.75, col); pen.box(-0.35 * c, -0.35 * s, 0.6, 0.28, r, 0.75, 0.83, '#26262a'); } else { pen.line(at(-0.55, 0, 0.34), at(0, 0, 0.75), 1.6, col); pen.line(at(0, 0, 0.75), at(0.45, 0, 0.75), 1.6, col); pen.line(at(0, 0, 0.35), at(0.45, 0, 0.75), 1.6, col); pen.box(-0.1 * c, -0.1 * s, 0.3, 0.16, r, 0.82, 0.88, '#33261e'); } pen.line(at(0.55, 0, 0.34), at(0.45, 0, 0.95), 2, '#8b9299'); pen.line(at(0.45, -0.28, 0.98), at(0.45, 0.28, 0.98), 2, '#2b2d33'); }
  else {
    const L = { hatchback: 3.4, estate: 4.3, pickup: 4.6, van: 4.7 }[kind as 'van'];
    const van=kind==='van', pickup=kind==='pickup', w=van?.95:.87, nose=L/2;
    const z=pickup?.94:.79, top=van?1.98:pickup?1.58:1.39;
    const front=van?1.51:pickup?.96:.44, rear=pickup?-.42:van?-2.13:kind==='estate'?-1.72:-1.26;
    const steel=shade(col,.56), paint=shade(col,1.16);
    const shadow = (x:number,y:number):P3=>{
      const p=at(x,y,0);
      return [p[0]+SUN.x*.8,p[1]+SUN.y*.8,0];
    };
    pen.poly([at(-nose,-w,0),shadow(-nose,-w),shadow(nose,-w),shadow(nose,w),at(nose,w,0),at(-nose,w,0)],'#241f27aa');
    for (const f of [-L*.32,L*.32]) for(const side of [-1,1]) box(f,side*(w-.12),.65,.26,0,.5,'#1f2125');
    box(0,0,L,w*2,.24,z,col,paint);
    box((rear+front)/2,0,front-rear,2*w-.15,z,top,van?col:glass,paint);
    parts.sort((p,q)=>p[0]-q[0]).forEach(p=>p[1]());
    for(const side of [-1,1]){
      const y=side*w, edge=side*(w-.07);
      if(side*c>0){
        pen.line(at(-nose,y,.3),at(nose,y,.3),2,'#262626');
        pen.line(at(-nose,y,z),at(nose,y,z),1,shade(col,1.42));
        for(const x of [-L*.32,L*.32]){
          const [px,py]=pen.p(at(x,y,.32));
          for(const [rad,color] of [[6.2,'#171719'],[3.7,'#52514b'],[2.7,'#a29e8f'],[1.6,'#2b2c2d']] as const){
            pen.g.beginPath();pen.g.fillStyle=color;
            pen.g.ellipse(px,py,rad*Math.abs(c),rad*.85,0,0,Math.PI*2);pen.g.fill();
          }
        }
        const start=van?front-1:rear;
        pen.poly([at(start,edge,z+.04),at(front,edge,z+.04),at(front,edge,top-.08),at(start,edge,top-.08)],'#1e2b30');
        for(const x of [start,front,(start+front)/2]){
          pen.line(at(x,edge,z),at(x,edge,top),2,steel);
          pen.line(at(x,y,.34),at(x,y,z),.75,steel);
          if(x<front) pen.line(at(x+.09,y,z-.13),at(x+.31,y,z-.13),1.6,'#24231e');
        }
        pen.line(at(front,edge,z+.12),at(front+.07,y*1.14,z+.17),3,steel);
      }
      const end=side*nose, x=side>0?front:rear, base=side>0?front+(van?.28:.59):rear-(pickup?.09:.26);
      if(side*s>-.36){
        pen.poly([at(base,-.77,z),at(base,.77,z),at(x,.72,top),at(x,-.72,top)],broken?'#171a1a':'#27393f');
        pen.poly([at(base,-.68,z+.02),at(base,-.41,z+.02),at(x,-.07,top-.04),at(x,-.34,top-.04)],broken?'#403835':'#57717a');
        pen.line(at(x,-.74,top),at(x,.74,top),1.4,paint);
      }
      if(side*s>=0){
        pen.line(at(end,-.84,.34),at(end,.84,.34),2.6,'#242522');
        pen.line(at(end,-.42,.58),at(end,.42,.58),3.7,'#191a18');
        pen.line(at(end,-.17,.42),at(end,.17,.42),1.9,'#d7cdb5');
        for(const y of [-.67,.67])pen.line(at(end,y*.78,.62),at(end,y*1.14,.62),2.6,side<0?'#ab3020':broken?'#968875':'#fff3c6');
      }
      pen.line(at(rear,edge,top),at(front,edge,top),1.4,steel);
      if(van || kind==='estate') pen.line(at(rear+.14,side*.57,top+.02),at(front-.14,side*.57,top+.02),1.6,'#353432');
    }
    if(pickup){
      pen.poly([at(-nose+.11,-.76,z),at(-.52,-.76,z),at(-.52,.76,z),at(-nose+.11,.76,z)],'#342d26');
      for(let i=-3;i<=3;i++)pen.line(at(-nose+.17,i*.19,z),at(-.6,i*.19,z),1.1,'#655342');
    }
    if(broken){
      const rng=new Rng(look+83);
      for(let i=0;i<85;i++){
        const f=rng.next();
        const point=f<.6?at(rear+(front-rear)*rng.next(),rng.next()*1.34-.67,top):at(nose-rng.next()*.85,rng.next()*1.61-.8,z);
        pen.line(point,point,rng.next()*4,i%3?'#46271caa':'#be704399');
      }
      pen.line(at(front,.13,top),at(front+.36,-.16,z+.22),1,'#d2c7af');
    }
  }
  const p = pen.done(a, false, 18); vcache.set(key, p); return p;
}

// ---------- things you build ----------
const scache = new Map<string, Pic>();
export function structPic(a: Atlas, t: Struct): Pic {
  const stage = t.kind === 'garden' && t.built ? (t.t <= 0 ? 3 : t.t < 320 ? 2 : t.t < 650 ? 1 : 0) : t.kind === 'collector' ? (t.amount >= 2 ? 1 : 0) : 0, key = `${t.kind}|${t.built}|${stage}|${t.rot.toFixed(2)}`, had = scache.get(key); if (had) return had; const r = t.rot, c = Math.cos(r), s = Math.sin(r), w = '#93734d', pen = new Pen(1.7, 4.4), at = (f: number, q: number, z: number): P3 => [f * c - q * s, f * s + q * c, z];
  if (!t.built) { const [W2, H2] = ({ wall: [2, 0.4], gate: [2, 0.4], spikes: [2, 1], tower: [1.8, 1.8], garden: [2, 1.4], bed: [1.9, 1], workbench: [1.8, 0.9] } as Record<string, [number, number]>)[t.kind] ?? [1, 1]; for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pen.line(at((x * W2) / 2, (y * H2) / 2, 0), at((x * W2) / 2, (y * H2) / 2, 0.45), 2.2, '#e8c77e'); for (const [p, q] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) pen.line(at((p[0] * W2) / 2, (p[1] * H2) / 2, 0.35), at((q[0] * W2) / 2, (q[1] * H2) / 2, 0.35), 1, '#f4efe2'); }
  else switch (t.kind) {
    case 'wall': case 'gate': { const n = 8; const ps = Array.from({ length: n }, (_, i) => -0.95 + (i * 1.9) / (n - 1)); for (const f of s >= 0 ? ps : ps.reverse()) pen.box(f * c, f * s, 0.25, 0.14, r, 0, 1.25 + ((i) => (i % 2) * 0.12)(Math.round(f * 4)), t.kind === 'gate' ? '#a98a5c' : w); for (const z of [0.4, 0.95]) pen.line(at(-1, 0.1, z), at(1, 0.1, z), 2, shade(w, 0.65)); if (t.kind === 'gate') { pen.line(at(-0.8, 0.11, 0.4), at(0.8, 0.11, 0.95), 2, shade(w, 0.65)); pen.line(at(0.75, 0.14, 0.7), at(0.75, 0.14, 0.7), 3, '#3a3d42'); } break; }
    case 'spikes': for (let i = 0; i < 6; i++) { const f = -0.9 + i * 0.36; pen.line(at(f, -0.35, 0), at(f + 0.1, 0.4, 0.75), 2.6, i % 2 ? w : shade(w, 0.8)); pen.line(at(f + 0.1, 0.4, 0.75), at(f + 0.1, 0.4, 0.75), 1.4, '#e9d9b4'); } pen.line(at(-1, 0, 0.25), at(1, 0, 0.25), 2.4, shade(w, 0.7)); break;
    case 'tower': for (const [x, y] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) pen.line(at(x, y, 0), at(x * 0.85, y * 0.85, 2.5), 3, shade(w, 0.75)); pen.line(at(-0.8, 0.8, 0.4), at(0.75, 0.75, 2), 2, shade(w, 0.65)); pen.box(0, 0, 1.9, 1.9, r, 2.4, 2.55, w, '#b08f63'); for (const [x, y] of [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]]) pen.line(at(x, y, 2.55), at(x, y, 3.2), 2, w); pen.line(at(-0.9, 0.9, 3.1), at(0.9, 0.9, 3.1), 2, w); pen.line(at(0.5, 1, 0), at(0.4, 0.95, 2.5), 1.6, '#c8a872'); pen.line(at(0.8, 1, 0), at(0.7, 0.95, 2.5), 1.6, '#c8a872'); for (let z = 0.3; z < 2.5; z += 0.35) pen.line(at(0.5, 1, z), at(0.75, 1, z), 1.3, '#c8a872'); break;
    case 'campfire': for (let i = 0; i < 9; i++) { const q = i * 0.7; pen.line(at(Math.cos(q) * 0.48, Math.sin(q) * 0.48, 0.05), at(Math.cos(q) * 0.48, Math.sin(q) * 0.48, 0.1), 3.6, '#7b7c7a'); } pen.line(at(-0.3, 0, 0.1), at(0.3, 0.1, 0.2), 3, '#3a2a20'); pen.line(at(0.2, -0.2, 0.1), at(-0.15, 0.2, 0.25), 3, '#54392a'); break;
    case 'workbench': pen.box(0, 0, 1.7, 0.8, r, 0, 0.75, shade(w, 0.8)); pen.box(0, 0, 1.8, 0.9, r, 0.75, 0.85, w, '#b7966a'); pen.box(0.5 * c, 0.5 * s, 0.35, 0.3, r, 0.85, 1.05, '#5f6a72'); pen.line(at(-0.5, -0.1, 0.9), at(-0.1, 0.1, 0.9), 2, '#c0392b'); break;
    case 'collector': { for (let z = 0; z < 1; z += 0.05) { const [x, y] = pen.p([0, 0, z]); pen.g.fillStyle = z % 0.35 < 0.06 ? '#4e5a60' : '#3f7183'; pen.g.beginPath(); pen.g.ellipse(x, y, 8.5, 6, 0, 0, 6.3); pen.g.fill(); } const [x, y] = pen.p([0, 0, 1]); pen.g.fillStyle = '#28404a'; pen.g.beginPath(); pen.g.ellipse(x, y, 8, 5.4, 0, 0, 6.3); pen.g.fill(); if (stage) { pen.g.fillStyle = '#79b9cb'; pen.g.beginPath(); pen.g.ellipse(x, y + 0.6, 6.8, 4.2, 0, 0, 6.3); pen.g.fill(); } break; }
    case 'garden': pen.box(0, 0, 2, 1.4, r, 0, 0.28, shade(w, 0.85), '#5c4430'); for (const f of [-0.65, -0.2, 0.25, 0.7]) for (const q of [-0.4, 0.05, 0.45]) if (stage) { pen.line(at(f, q, 0.28), at(f, q, 0.3 + stage * 0.13), 2 + stage, stage > 2 ? '#5f9a3d' : '#7dae4f'); if (stage === 3) pen.line(at(f + 0.08, q + 0.05, 0.4), at(f + 0.08, q + 0.05, 0.4), 3, (f + q) % 1 > 0.2 ? '#d8542f' : '#e7b13c'); } break;
    case 'bed': pen.box(0, 0, 1.9, 1, r, 0, 0.25, w); pen.box(0, 0, 1.8, 0.9, r, 0.25, 0.4, '#d8d2c0'); pen.box(0.2 * c, 0.2 * s, 1.2, 0.92, r, 0.4, 0.46, '#5d7f8f'); pen.box(-0.7 * c, -0.7 * s, 0.35, 0.6, r, 0.4, 0.52, '#f3efe4'); break;
    case 'crate': pen.box(0, 0, 1, 0.9, r, 0, 0.75, '#8a6b40'); pen.box(0, 0, 1.06, 0.96, r, 0.75, 0.85, '#a5834f', '#bf9b62'); pen.line(at(0, 0.5, 0.6), at(0, 0.5, 0.6), 3, '#d9c27a'); break;
    case 'trap': for (let i = 0; i < 10; i++) { const q = i * 0.63; pen.line(at(Math.cos(q) * 0.32, Math.sin(q) * 0.32, 0.02), at(Math.cos(q) * 0.36, Math.sin(q) * 0.36, 0.18), 1.6, '#4d5358'); } pen.line(at(-0.1, 0, 0.05), at(0.1, 0, 0.05), 4, '#7a8288'); break;
  }
  const p = pen.done(a, t.built, 8); scache.set(key, p); return p;
}

// ---------- animals ----------
export const ANIM_W = 40, ANIM_H = 34;
export function animalSheet(sp: Animal['species'], v: number): CanvasSource {
  const [c, g] = canvas(ANIM_W * DIRS, ANIM_H * 5), col = sp === 'deer' ? ['#a8703c', '#8d5c30', '#e9dcc0'] : sp === 'hare' ? ['#a08b6c', '#877357', '#f2ebdc'] : [pick(['#c98d4b', '#3b3733', '#d8cbb0'], v), pick(['#a36f36', '#2a2724', '#b3a484'], v), '#f2ebdc'], k = sp === 'deer' ? 1 : sp === 'dog' ? 0.68 : 0.42; g.lineCap = 'round';
  for (let d = 0; d < DIRS; d++) for (let f = 0; f < 5; f++) {
    const r = (d / DIRS) * Math.PI * 2, fx = Math.cos(r), fy = Math.sin(r), ox = d * ANIM_W + ANIM_W / 2, oy = f * ANIM_H + ANIM_H - 8, dead = f === 4, st = f < 4 && f > 0 ? Math.sin(f * 2.1) : 0, P = (a: number, b: number, z: number): [number, number, number] => { if (dead) { b += z * 0.8; z = 0.12; } const x = (fx * a - fy * b) * k, y = (fy * a + fx * b) * k; return [ox + x * PPM, oy + y * PPM * K - z * k * PPM * ZK, y]; }, L: [number, () => void][] = [];
    const ln = (a: [number, number, number], b: [number, number, number], w: number, q: string, bias = 0) => L.push([(a[2] + b[2]) / 2 + bias, () => { g.strokeStyle = q; g.lineWidth = Math.max(1.4, w * k); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }]);
    for (const [a, b, s] of [[-0.45, -0.16, 1], [-0.45, 0.16, -1], [0.45, -0.16, -1], [0.45, 0.16, 1]]) ln(P(a, b, 0.65), P(a + st * s * 0.3, b, 0), 3, col[1], -0.05); ln(P(-0.5, 0, 0.85), P(0.45, 0, 0.88), 11, col[0]); ln(P(-0.4, 0, 0.72), P(0.35, 0, 0.74), 5, col[2], 0.01);
    const hz = sp === 'deer' ? 1.5 : 1.15; ln(P(0.45, 0, 0.95), P(0.72, 0, hz), 5, col[0], 0.02); ln(P(0.72, 0, hz), P(0.98, 0, hz - 0.1), 5.5, col[0], 0.05); ln(P(1.02, 0, hz - 0.12), P(1.02, 0, hz - 0.12), 3, '#231c18', 0.08); for (const b of [-0.12, 0.12]) ln(P(0.66, b, hz + 0.1), P(0.6, b * 1.6, hz + (sp === 'hare' ? 0.75 : 0.28)), sp === 'hare' ? 5 : 3, col[1], 0.06); if (sp === 'deer' && v % 2) for (const b of [-0.1, 0.1]) { ln(P(0.66, b, hz + 0.1), P(0.5, b * 4, hz + 0.6), 2, '#d9c8a0', 0.07); ln(P(0.58, b * 2.4, hz + 0.35), P(0.75, b * 4, hz + 0.6), 2, '#d9c8a0', 0.07); } if (sp === 'dog') ln(P(-0.5, 0, 0.95), P(-0.85, 0, 1.25), 3.4, col[0], 0.02); else ln(P(-0.58, 0, 0.9), P(-0.64, 0, 0.94), 5, col[2], 0.02);
    L.sort((a, b) => a[0] - b[0]).forEach((q) => q[1]());
  }
  crisp(c, true, 8); return new CanvasSource({ resource: c, scaleMode: 'linear' });
}
export function stumpPic(a: Atlas): Pic { const pen = new Pen(0.5, 0.6); pen.line([0, 0, 0], [0, 0, 0.25], 6, '#5d4632'); const [x, y] = pen.p([0, 0, 0.3]); pen.g.fillStyle = '#d0a874'; pen.g.beginPath(); pen.g.ellipse(x, y, 3.6, 2.5, 0, 0, 6.3); pen.g.fill(); return pen.done(a, true, 4); }
export function rubblePic(a: Atlas, col: string): Pic { const pen = new Pen(1.2, 0.8), r = new Rng(col.length + col.charCodeAt(1)); for (let i = 0; i < 26; i++) { const x = r.range(-0.95, 0.95), y = r.range(-0.6, 0.6); pen.box(x, y, r.range(0.12, 0.4), r.range(0.1, 0.25), r.range(0, 3), 0, r.range(0.08, 0.3), shade(col, r.range(0.7, 1.1))); } return pen.done(a, true, 8); }
