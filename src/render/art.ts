import { CanvasSource, Rectangle, Texture } from 'pixi.js';
import type { Animal, Figure, Struct, VehicleKind, ZType } from '../sim/types';
import { H, W, inPoly, toWorld, type Building, type Furniture, type GameMap, type Prop, type Pt } from '../sim/map';
import { Rng } from '../sim/rng';

/** All art is painted in code at start-up: low resolution, hard pixels, warm summer light. */
export const PPM = 20, K = 0.75, ZK = 0.72; // pixels per metre, ground squash, height squash
export const SUN = { x: 0.95, y: -0.3 };   // where a one-metre-tall thing throws its shadow
export const sx = (x: number) => x * PPM;
export const sy = (y: number, z = 0) => y * PPM * K - z * PPM * ZK;

export type Ctx = CanvasRenderingContext2D;
export const canvas = (w: number, h: number): [HTMLCanvasElement, Ctx] => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return [c, c.getContext('2d', { willReadFrequently: true })!]; };
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const shade = (hex: string, k: number) => { const c = rgb(hex).map((v) => Math.max(0, Math.min(255, Math.round(v * k)))); return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join(''); };
const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };

/** Crisp pixels: snap soft canvas edges to fully on or off, and optionally add a dark outline and grain. */
function crisp(c: HTMLCanvasElement, outline = false, grain = 0) {
  const g = c.getContext('2d')!, im = g.getImageData(0, 0, c.width, c.height), d = im.data, w = c.width, a = new Uint8Array(w * c.height);
  for (let i = 0; i < a.length; i++) {
    a[i] = d[i * 4 + 3] > 110 ? 1 : 0; d[i * 4 + 3] = a[i] * 255;
    if (grain && a[i]) { const n = (Math.random() - 0.5) * grain; d[i * 4] += n; d[i * 4 + 1] += n; d[i * 4 + 2] += n; }
  }
  if (outline) for (let i = 0; i < a.length; i++) if (!a[i] && ((i % w && a[i - 1]) || ((i + 1) % w && a[i + 1]) || a[i - w] || a[i + w])) { d[i * 4] = 28; d[i * 4 + 1] = 27; d[i * 4 + 2] = 34; d[i * 4 + 3] = 200; }
  g.putImageData(im, 0, 0);
}

/** Packs many small pictures onto shared pages so they draw in few batches. */
export class Atlas {
  private x = 0; private y = 0; private rowH = 0; private g!: Ctx; private src: CanvasSource | null = null; private size = 2048;
  add(c: HTMLCanvasElement): Texture {
    if (this.x + c.width + 2 > this.size) { this.x = 0; this.y += this.rowH + 2; this.rowH = 0; }
    if (!this.src || this.y + c.height + 2 > this.size) { const [p, g] = canvas(this.size, this.size); this.g = g; this.src = new CanvasSource({ resource: p, scaleMode: 'nearest' }); this.x = this.y = this.rowH = 0; }
    this.g.drawImage(c, this.x, this.y); this.src.update();
    const t = new Texture({ source: this.src, frame: new Rectangle(this.x, this.y, c.width, c.height) });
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
    const l = s * 0.55 + (hm[hi] - 0.6) * 60 + (Math.random() < 0.12 ? -13 : Math.random() < 0.1 ? 12 : 0); let r = 112 + l, gg = 140 + l, bb = 66 + l * 0.6;
    const dry = Math.max(0, Math.min(0.75, (0.47 - ba[hi]) * 5)); r += (166 - r) * dry; gg += (158 - gg) * dry; bb += (88 - bb) * dry;
    if (b > 0) { const k = Math.min(0.75, b * 1.1); r += (148 - r) * k; gg += (122 - gg) * k; bb += (84 - bb) * k; }
    d[i] = r; d[i + 1] = gg; d[i + 2] = bb; d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  g.setTransform(PPM, 0, 0, PPM * K, 0, 0); g.lineCap = g.lineJoin = 'round';
  const dots = (x: number, y: number, r: number, count: number, col: string[], size = 0.09, pow = 0.8) => { for (let i = 0; i < count; i++) { const a = R() * 6.283, q = Math.pow(R(), pow) * r; g.fillStyle = col[Math.floor(R() * col.length)]; const s = size * (0.5 + R()); g.fillRect(x + Math.cos(a) * q, y + Math.sin(a) * q, s * 1.3, s * 1.3); } };

  // Tufts and wild flowers, thicker in some meadows than others.
  for (let i = 0; i < 15000; i++) { const x = R() * W, y = R() * H; g.fillStyle = ['#5c7d38', '#86a64e', '#4e6d33', '#9db45c'][i % 4]; g.fillRect(x, y, 0.06, 0.2); g.fillRect(x + 0.1, y + 0.04, 0.06, 0.16); }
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
    trace(g, r.pts); g.lineWidth = r.w; g.strokeStyle = dirt ? 'rgba(150,120,80,.88)' : 'rgba(182,158,116,.95)'; g.stroke(); g.lineWidth = r.w * 0.8; g.strokeStyle = dirt ? 'rgba(134,104,68,.4)' : 'rgba(196,174,132,.6)'; g.stroke();
    for (const o of dirt ? [-0.75, 0.75] : [-hw * 0.62, -hw * 0.2, hw * 0.2, hw * 0.62]) { const q = offset(r.pts, o, wob(0.22)); g.setLineDash([3 + R() * 6, 0.6 + R() * 1.6, 1 + R() * 4, 0.5 + R()]); g.lineDashOffset = R() * 9; trace(g, q); g.lineWidth = 0.4; g.strokeStyle = dirt ? 'rgba(98,74,46,.5)' : 'rgba(136,112,76,.5)'; g.stroke(); g.setLineDash([1 + R() * 2, 1.5 + R() * 3, 0.5 + R(), 2 + R() * 3]); trace(g, offset(r.pts, o + 0.3, wob(0.16))); g.lineWidth = 0.16; g.strokeStyle = 'rgba(222,204,164,.5)'; g.stroke(); g.setLineDash([]); }
    for (let i = 1; i < r.pts.length; i++) for (let k = 0; k < 5; k++) { const a = r.pts[i - 1], b = r.pts[i], t = R(), l = Math.hypot(b.x - a.x, b.y - a.y), o = (R() - 0.5) * r.w * 1.05, x = a.x + (b.x - a.x) * t + ((b.y - a.y) / l) * o, y = a.y + (b.y - a.y) * t - ((b.x - a.x) / l) * o; g.fillStyle = k === 0 && dirt ? `rgba(104,132,60,${0.3 + R() * 0.4})` : `rgba(${R() < 0.5 ? '210,188,146' : '150,124,84'},${0.12 + R() * 0.3})`; g.beginPath(); g.ellipse(x, y, 0.5 + R() * 1.6, 0.15 + R() * 0.4, Math.atan2(b.y - a.y, b.x - a.x), 0, 6.3); g.fill(); }
    for (let i = 1; i < r.pts.length; i++) { const a = r.pts[i - 1], b = r.pts[i]; dots((a.x + b.x) / 2, (a.y + b.y) / 2, hw * 1.05, 60, ['rgba(224,208,172,.6)', 'rgba(116,98,72,.5)', 'rgba(150,142,128,.5)'], 0.1, 0.6); }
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
    if (p.type === 'pine') { const h = pineH(p.v); s.beginPath(); s.ellipse(p.x, p.y, 0.8, 0.6, 0, 0, 6.3); s.fill(); line(h * 0.95, 2, 0.1); } else if (p.type === 'bare') { line(2.6, 0.4, 0.4); const t = 3.1; s.beginPath(); s.ellipse(p.x + SUN.x * t, p.y + SUN.y * t, 2, 1.5, -0.3, 0, 6.3); s.fill(); } else if (p.type === 'pole') line(6, 0.16, 0.1); else if (p.type === 'fence') { s.lineWidth = 0.1; for (const h of [0.4, 0.75]) { s.beginPath(); s.moveTo(p.x + SUN.x * h, p.y + SUN.y * h); s.lineTo(p.x2! + SUN.x * h, p.y2! + SUN.y * h); s.stroke(); } for (const t of [0, 0.5]) { const x = p.x + (p.x2! - p.x) * t, y = p.y + (p.y2! - p.y) * t; s.beginPath(); s.moveTo(x, y); s.lineTo(x + SUN.x, y + SUN.y); s.stroke(); } }
    else { const z = DIM[p.type]; if (z) hull(corners({ x: p.x, y: p.y, w: z[0], h: z[1], rot: p.rot }), z[2] * 0.9); else line(p.type === 'hedgehog' ? 1 : 0.6, 0.7, 0.3); }
  }
  const si = s.getImageData(0, 0, cw, ch), sd = si.data; for (let i = 0; i < sd.length; i += 4) if (sd[i + 3] > 100) { sd[i] = 24; sd[i + 1] = 38; sd[i + 2] = 40; sd[i + 3] = 96; } else sd[i + 3] = 0; s.putImageData(si, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(sc, 0, 0); g.setTransform(PPM, 0, 0, PPM * K, 0, 0);

  // Indoor floors (seen when a roof is lifted).
  for (const b of m.buildings) { g.save(); g.translate(b.x, b.y); g.rotate(b.rot); g.translate(-b.w / 2, -b.h / 2); const tile = ['clinic', 'shop', 'gas', 'school'].includes(b.kind), bare = ['barn', 'warehouse'].includes(b.kind);
    g.fillStyle = tile ? '#a9aca6' : bare ? '#77695a' : '#8a6a4b'; g.fillRect(0, 0, b.w, b.h);
    if (tile) for (let x = 0; x < b.w; x++) for (let y = 0; y < b.h; y++) { g.fillStyle = (x + y) % 2 ? '#b8bab3' : '#9da19c'; g.fillRect(x, y, Math.min(1, b.w - x), Math.min(1, b.h - y)); }
    else for (let y = 0; y < b.h; y += 0.4) { g.fillStyle = shade(bare ? '#77695a' : '#8a6a4b', 0.86 + R() * 0.26); g.fillRect(0, y, b.w, 0.36); }
    if (b.kind === 'house' || b.kind === 'cabin' || b.kind === 'hunter') { g.fillStyle = ['#7d3b35', '#3f5a66', '#6d6338'][b.id % 3]; g.fillRect(b.w * 0.15, b.h * 0.28, 2.6, 1.9); g.strokeStyle = 'rgba(230,214,180,.7)'; g.lineWidth = 0.12; g.strokeRect(b.w * 0.15 + 0.2, b.h * 0.28 + 0.2, 2.2, 1.5); } if (b.kind === 'church') { g.fillStyle = '#7b2f30'; g.fillRect(b.w / 2 - 0.7, 6, 1.4, b.h - 6); } g.restore(); }
  for (const t of m.props) if (t.type === 'tank' || t.type === 'wreck') dots(t.x, t.y, 3.6, 260, ['rgba(40,36,34,.5)', 'rgba(70,62,56,.4)'], 0.16, 0.9);

  const fin = g.getImageData(0, 0, cw, ch), f = fin.data; for (let i = 0; i < f.length; i += 4) { const k = (Math.random() - 0.5) * 13; f[i] += k; f[i + 1] += k; f[i + 2] += k; } g.putImageData(fin, 0, 0);
  return c;
}

// ---------- solid things ----------
const DIM: Partial<Record<Prop['type'], [number, number, number]>> = { crate: [0.9, 0.9, 0.8], wreck: [3.9, 1.8, 1.3], tank: [5.6, 3, 2], logs: [4.4, 1.8, 1.3], hay: [1.6, 1.4, 1.2], tent: [3, 2.2, 1.6], well: [1.6, 1.6, 1.4], pump: [0.7, 0.7, 1.5] };
const pineH = (v: number) => 4.2 + (v % 10) * 0.28;
type P3 = [number, number, number];
/** A small canvas with a world-space origin, for drawing upright things. */
class Pen {
  c: HTMLCanvasElement; g: Ctx;
  constructor(public r: number, public up: number, down = r) { [this.c, this.g] = canvas(r * 2 * PPM + 4, (r + down) * PPM * K + up * PPM * ZK + 4); }
  get ax() { return this.r * PPM + 2; } get ay() { return this.r * PPM * K + this.up * PPM * ZK + 2; }
  p(v: P3): [number, number] { return [this.ax + sx(v[0]), this.ay + sy(v[1], v[2])]; }
  poly(v: P3[], fill: string) { const g = this.g; g.fillStyle = g.strokeStyle = fill; g.lineWidth = 0.6; g.beginPath(); v.forEach((q) => g.lineTo(...this.p(q))); g.closePath(); g.fill(); g.stroke(); }
  line(a: P3, b: P3, w: number, col: string) { const g = this.g; g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(...this.p(a)); g.lineTo(...this.p(b)); g.stroke(); }
  box(cx: number, cy: number, w: number, h: number, rot: number, z0: number, z1: number, col: string, top?: string) {
    const c = Math.cos(rot), s = Math.sin(rot), q = ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as const).map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
    for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], nx = b[1] - a[1], ny = -(b[0] - a[0]), l = Math.hypot(nx, ny); if (ny <= 0.001) continue; this.poly([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], shade(col, 0.72 - (nx / l) * 0.2)); }
    this.poly(q.map((p) => [p[0], p[1], z1] as P3), top ?? shade(col, 1.1));
  }
  done(a: Atlas, outline = false, grain = 10): Pic { crisp(this.c, outline, grain); return { tex: a.add(this.c), ax: this.ax, ay: this.ay }; }
}

const cache = new Map<string, Pic>();
export function propPic(a: Atlas, p: Prop): Pic {
  const rot = Math.round((p.rot * 180) / Math.PI / 10) * 10, v = p.type === 'fence' ? `${(p.x2! - p.x).toFixed(1)},${(p.y2! - p.y).toFixed(1)},${p.v % 3}` : p.type === 'pine' ? p.v % 10 : p.v % 4, key = `${p.type}|${rot}|${v}`, had = cache.get(key); if (had) return had;
  const rng = new Rng(p.v * 31 + 7), R = () => rng.next(), r = (rot * Math.PI) / 180; let pen: Pen, out = false;
  switch (p.type) {
    case 'pine': {
      const h = pineH(p.v % 10), g = (pen = new Pen(1.9, h + 0.4, 0.9)).g; pen.line([0, 0, 0], [0, 0, 1], 4, '#4a3a2e');
      for (let t = 0; t < 1; t += 0.035) { const z = 0.55 + t * (h - 0.55), tier = 1 - ((t * 6) % 1) * 0.36, w = (1 - t) * 1.45 * tier + 0.06, n = Math.ceil(w * 26); for (let i = 0; i < n; i++) { const u = (R() * 2 - 1) * w, f = R(), [x, y] = pen.p([u, (R() - 0.3) * w * 0.5, z - Math.abs(u) * 0.34]); const lit = -u / w * 0.5 + 0.35; g.fillStyle = f < 0.1 + lit * 0.6 ? (R() < 0.6 ? '#6f9a4a' : '#87ad55') : ['#2f5233', '#3b653a', '#27452e', '#4a7841'][Math.floor(R() * 4)]; g.fillRect(x | 0, y | 0, 2, R() < 0.5 ? 2 : 1); } } break;
    }
    case 'bare': { // a broad leafy tree
      const g = (pen = new Pen(2.4, 6, 0.6)).g; pen.line([0, 0, 0], [0, 0, 2.4], 5, '#5d4632'); pen.line([-0.06, 0, 0], [-0.06, 0, 2.2], 1.6, '#80634a'); pen.line([0, 0, 1.6], [0.7, 0, 2.7], 2.4, '#5d4632');
      const tone = [['#3f6a2f', '#568339', '#76a146', '#98bd58'], ['#4a7031', '#658d3a', '#8aa945', '#aec55f'], ['#35602f', '#4a7a3c', '#669850', '#86b264'], ['#57702c', '#788e37', '#9fac48', '#c3c766']][p.v % 4], blobs = Array.from({ length: 9 }, (_, i) => [Math.cos(i * 0.9) * (i ? 1.05 : 0) * (0.7 + R() * 0.4), 3.7 + Math.sin(i * 0.9) * (i ? 0.95 : 0) * (0.7 + R() * 0.4), 0.75 + R() * 0.35]);
      for (const [x, z, q] of blobs) for (let i = 0; i < 260; i++) { const a = R() * 6.3, d = Math.sqrt(R()) * q, X = x + Math.cos(a) * d, Z = z + Math.sin(a) * d, lit = (-(X) * 0.35 + (Z - 3.7) * 0.5) / 1.4 + ((-(X - x) + (Z - z)) / q) * 0.22 + 0.45 + (R() - 0.5) * 0.35, [px, py] = pen.p([X, 0, Z]); g.fillStyle = tone[Math.max(0, Math.min(3, Math.floor(lit * 4)))]; g.fillRect(px | 0, py | 0, 3, 2); } break; }
    case 'bush': { const g = (pen = new Pen(0.9, 1)).g; for (let i = 0; i < 150; i++) { const a = R() * 3.14, q = Math.sqrt(R()), [x, y] = pen.p([Math.cos(a) * q * 0.7, 0, Math.sin(a) * q * 0.7]); g.fillStyle = i % 23 === 0 ? (p.v % 2 ? '#d4556a' : '#f1ead2') : q * Math.sin(a) > 0.45 ? '#86aa4d' : ['#466f33', '#5b863c', '#3a5d2e'][i % 3]; g.fillRect(x | 0, y | 0, 2, 1); } break; }
    case 'rock': { pen = new Pen(0.9, 1); pen.poly([[-0.6, 0.2, 0], [0.6, 0.25, 0], [0.5, 0, 0.5], [0, 0, 0.75], [-0.5, 0, 0.45]], '#7a7f86'); pen.poly([[0.1, 0.25, 0], [0.6, 0.25, 0], [0.5, 0, 0.5], [0.05, 0, 0.7]], '#5b6069'); pen.poly([[-0.5, 0, 0.46], [0, 0, 0.78], [0.5, 0, 0.52], [0.1, 0, 0.56]], '#a3a69f'); out = true; break; }
    case 'fence': { const x = p.x2! - p.x, y = p.y2! - p.y, l = Math.hypot(x, y); pen = new Pen(l + 0.2, 1.1); const c = '#9a7d58'; for (const z of [0.4, 0.75]) pen.line([0, 0, z], [x, y, z + (p.v % 3 === 0 ? -0.12 : 0)], 1.6, shade(c, 0.85)); for (const t of [0, 0.5, 1]) { pen.line([x * t, y * t, 0], [x * t, y * t, 0.95], 2.2, c); } break; }
    case 'hedgehog': { pen = new Pen(1.2, 1.5); for (const [a, q] of [[0, 1], [2.1, 1], [4.2, 1]]) { const x = Math.cos(r + a) * 0.8, y = Math.sin(r + a) * 0.8; pen.line([-x, -y, 0.05], [x, y, 1.15 * q], 3, '#55402f'); pen.line([-x * 0.2, -y * 0.2, 0.75], [x, y, 1.2], 1, '#b9a48c'); } break; }
    case 'barrel': { pen = new Pen(0.6, 1.1); const col = ['#7a4032', '#3f5f6b', '#6b6a3c', '#555'][p.v % 4]; for (let z = 0; z < 0.85; z += 0.05) { const [x, y] = pen.p([0, 0, z]); pen.g.fillStyle = z % 0.3 < 0.06 ? shade(col, 0.6) : col; pen.g.beginPath(); pen.g.ellipse(x, y, 6, 4, 0, 0, 6.3); pen.g.fill(); } const [x, y] = pen.p([0, 0, 0.9]); pen.g.fillStyle = shade(col, 1.35); pen.g.beginPath(); pen.g.ellipse(x, y, 5, 3, 0, 0, 6.3); pen.g.fill(); out = true; break; }
    case 'crate': pen = new Pen(0.9, 1.1); pen.box(0, 0, 0.9, 0.9, r, 0, 0.75, '#8e7046'); pen.box(0, 0, 0.6, 0.6, r, 0.75, 0.78, '#8e7046', '#b59260'); out = true; break;
    case 'wreck': { const col = ['#7b4a3a', '#4f6470', '#77714e', '#6a6f73'][p.v % 4]; pen = new Pen(2.4, 1.8); pen.box(0, 0, 3.9, 1.7, r, 0.15, 0.75, col, shade(col, 1.05)); pen.box(-0.2 * Math.cos(r), -0.2 * Math.sin(r), 2, 1.5, r, 0.75, 1.3, '#2c3238', shade(col, 1.15)); pen.box(-0.2 * Math.cos(r), -0.2 * Math.sin(r), 1.5, 1.1, r, 1.3, 1.34, col, shade(col, 1.3)); pen.box(1.4 * Math.cos(r), 1.4 * Math.sin(r), 0.8, 1.2, r, 0.75, 0.78, '#6b4632', shade('#6b4632', 1.15)); out = true; break; }
    case 'tank': { const c = Math.cos(r), s = Math.sin(r); pen = new Pen(3.8, 2.8); for (const q of [-1.15, 1.15]) pen.box(-s * q, c * q, 5.4, 0.7, r, 0, 0.85, '#2d2c29'); pen.box(0, 0, 5.2, 1.9, r, 0.5, 1.15, '#4f5b45'); pen.box(-0.3 * c, -0.3 * s, 2.4, 1.8, r + 0.3, 1.15, 1.85, '#56634b'); pen.line([0.8 * c, 0.8 * s, 1.5], [3.4 * c, 3.4 * s, 1.35], 3.5, '#3c4536'); pen.box(-0.4 * c, -0.4 * s, 1.5, 1.2, r + 0.3, 1.85, 1.92, '#465239', '#66744f'); out = true; break; }
    case 'logs': { pen = new Pen(2.6, 1.8); const c = Math.cos(r), s = Math.sin(r); for (const [o, z] of [[-0.6, 0.2], [0, 0.2], [0.6, 0.2], [-0.3, 0.6], [0.3, 0.6], [0, 1]]) { const a: P3 = [-2 * c - s * o, -2 * s + c * o, z], b: P3 = [2 * c - s * o, 2 * s + c * o, z]; pen.line(a, b, 8, '#6b5039'); pen.line([a[0], a[1], z + 0.14], [b[0], b[1], z + 0.14], 2.4, z > 0.5 ? '#a98560' : '#85664a'); pen.line(b, b, 5.4, '#c09a6a'); } out = true; break; }
    case 'hay': pen = new Pen(1.3, 1.6); pen.box(0, 0, 1.6, 1.3, r, 0, 1.05, '#b79a54'); pen.box(0, 0, 1.3, 1, r, 1.05, 1.1, '#b79a54', '#dcc06d'); out = true; break;
    case 'grave': pen = new Pen(0.6, 1.2); pen.box(0, 0, 0.6, 0.2, 0.1, 0, 0.85, '#8a8e95'); pen.box(0, 0, 0.6, 0.2, 0.1, 0.85, 0.92, '#7c8a6a', '#8fa06f'); out = true; break;
    case 'pole': pen = new Pen(1, 6.6); pen.line([0, 0, 0], [0, 0, 6], 3, '#54443a'); pen.line([-0.7, 0, 5.5], [0.7, 0, 5.5], 2.4, '#4a3c33'); for (const x of [-0.6, 0.6]) pen.line([x, 0, 5.5], [x, 0, 5.75], 2, '#c6d0d4'); break;
    case 'well': { pen = new Pen(1.4, 3); pen.box(0, 0, 1.6, 1.6, 0, 0, 0.8, '#8d9096', '#24343e'); for (const x of [-0.7, 0.7]) pen.line([x, 0, 0.8], [x, 0, 2], 3, '#614b38'); pen.poly([[-1.1, 0.8, 1.9], [1.1, 0.8, 1.9], [1.1, 0, 2.5], [-1.1, 0, 2.5]], '#b0603f'); pen.poly([[-1.1, 0.8, 1.9], [1.1, 0.8, 1.9], [1.1, 0.75, 1.78], [-1.1, 0.75, 1.78]], '#5b4636'); pen.line([0, 0.2, 1.5], [0, 0.2, 1], 1, '#c9b48a'); out = true; break; }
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
    case 'fridge': b(w, h, 0, 1.6, '#dcdfdf'); break;
    case 'medcab': b(w, h, 0, 1.5, '#e4e6e4'); b(0.35, 0.12, 1.5, 1.52, '#c0392b', 0, 0, '#c0392b'); b(0.12, 0.35, 1.5, 1.53, '#c0392b', 0, 0, '#c0392b'); break;
    case 'bed': { b(w, h, 0, 0.35, '#6b4e38'); b(w - 0.1, h - 0.1, 0.35, 0.5, '#e3e0d6'); b(w * 0.66, h - 0.08, 0.5, 0.56, ['#8c3f3a', '#3f6275', '#6f7d48'][f.building % 3], w * 0.16); b(w * 0.2, h * 0.66, 0.5, 0.64, '#f3f1ea', -w * 0.37); break; }
    case 'sofa': b(w, h, 0, 0.45, '#6f5a7a'); b(w > h ? w : 0.25, w > h ? 0.25 : h, 0.45, 0.85, '#62506d', w > h ? 0 : -w / 2 + 0.12, w > h ? -h / 2 + 0.12 : 0); break;
    case 'table': b(w * 0.85, h * 0.8, 0, 0.65, '#59422f'); b(w, h, 0.65, 0.75, '#9a7650'); break;
    case 'shelf': { const cols = ['#b5533c', '#d8b24a', '#4f7f8c', '#7d9a58', '#c9c5b8']; b(w, h, 0, 1.3, '#7d6146'); const n = Math.floor(Math.max(w, h) / 0.32); for (let i = 0; i < n; i++) { const t = (i + 0.5) / n - 0.5; b(0.22, 0.22, 1.3, 1.5, cols[(i * 7 + f.building) % 5], w > h ? t * w : 0, w > h ? 0 : t * h); } break; }
    case 'crate': b(w, h, 0, 0.8, '#97774a'); b(w * 0.7, h * 0.7, 0.8, 0.83, '#b08f5d'); break;
    case 'locker': b(w, h, 0, 1.7, '#5f7480'); break;
    case 'counter': b(w, h, 0, 0.9, '#7b5c40', 0, 0, '#b89468'); break;
    case 'pew': b(w, h, 0, 0.45, '#6e4d33'); b(w, 0.14, 0.45, 0.9, '#7d5a3c', 0, h / 2); break;
    case 'hay': b(w, h, 0, 1, '#bd9f58'); break;
    case 'altar': b(w, h, 0, 0.95, '#d9d4c5'); b(0.1, 0.1, 0.95, 1.7, '#c9a13f'); b(0.45, 0.1, 1.35, 1.45, '#c9a13f'); break;
    case 'machine': b(w, h, 0, 0.9, '#54646a'); b(w * 0.4, h * 0.7, 0.9, 1.5, '#b4793a', w * 0.22); b(w * 0.45, 0.16, 0.9, 1.35, '#c9ced0', -w * 0.2); break;
    default: b(w, h, 0, f.type === 'wardrobe' ? 1.7 : 1.2, '#775338');
  }
  return pen.done(a, true, 8);
}

// ---------- buildings from outside ----------
function ridge(b: Building) { const long = b.w >= b.h, rise = Math.min(b.w, b.h) * (b.kind === 'church' ? 0.46 : 0.3); return long ? { long, rise, a: { x: 0, y: b.h / 2 }, b: { x: b.w, y: b.h / 2 } } : { long, rise, a: { x: b.w / 2, y: 0 }, b: { x: b.w / 2, y: b.h } }; }
export function housePic(a: Atlas, b: Building): Pic {
  const rng = new Rng(b.id * 97 + 3), R = () => rng.next(), r = ridge(b), pen = new Pen(Math.hypot(b.w, b.h) / 2 + 0.8, b.height + r.rise + (b.kind === 'church' ? 6 : 1.4));
  const q = (x: number, y: number, z: number): P3 => { const p = toWorld(b, x, y); return [p.x - b.x, p.y - b.y, z]; };
  const C = [[0, 0], [b.w, 0], [b.w, b.h], [0, b.h]];
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = C[i], [x2, y2] = C[(i + 1) % 4], A = q(x1, y1, 0), B = q(x2, y2, 0), ny = -(B[0] - A[0]), nx = B[1] - A[1], l = Math.hypot(nx, ny); if (ny <= 0.01) continue;
    const col = shade(b.wall, 0.74 - (nx / l) * 0.2), at = (t: number, z: number): P3 => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, z];
    const gable = (i % 2 === 1) === r.long;
    pen.poly(gable ? [at(0, 0), at(1, 0), at(1, b.height), at(0.5, b.height + r.rise), at(0, b.height)] : [at(0, 0), at(1, 0), at(1, b.height), at(0, b.height)], col);
    const stone = b.kind === 'church' || b.kind === 'clinic' || b.kind === 'police' || b.kind === 'gas';
    if (stone) for (let k = 0; k < l * b.height * 2.5; k++) { const t = R() * 0.95, z = Math.floor(R() * b.height * 3) / 3; pen.line(at(t, z + 0.1), at(t + 0.4 / l, z + 0.1), 1.4, shade(col, 0.88 + R() * 0.2)); }
    else for (let z = 0.25; z < b.height; z += 0.27) pen.line(at(0, z), at(1, z), 0.8, shade(col, 0.84));
    pen.line(at(0, 0.04), at(1, 0.04), 2.4, mix(col, '#4d6530', 0.7));
    for (const o of b.openings) {
      const along = Math.abs((o.x - x1) * (y2 - y1) - (o.y - y1) * (x2 - x1)) < 0.05; if (!along || o.kind === 'gap') continue;
      const t = Math.hypot(o.x - x1, o.y - y1) / l, hw = o.len / 2 / l;
      if (o.kind === 'door') { pen.poly([at(t - hw, 0), at(t + hw, 0), at(t + hw, 2.1), at(t - hw, 2.1)], shade(col, 1.35)); pen.poly([at(t - hw * 0.82, 0), at(t + hw * 0.82, 0), at(t + hw * 0.82, 1.95), at(t - hw * 0.82, 1.95)], '#4a3226'); pen.line(at(t, 0), at(t, 1.9), 1, '#2d1f19'); }
      else { pen.poly([at(t - hw * 1.12, 0.8), at(t + hw * 1.12, 0.8), at(t + hw * 1.12, 1.95), at(t - hw * 1.12, 1.95)], '#e8e4da'); pen.poly([at(t - hw * 0.9, 0.92), at(t + hw * 0.9, 0.92), at(t + hw * 0.9, 1.83), at(t - hw * 0.9, 1.83)], '#2b3640'); pen.line(at(t, 0.92), at(t, 1.83), 1.2, '#e8e4da'); pen.line(at(t - hw * 0.6, 1.6), at(t - hw * 0.2, 1.75), 1, '#8fa8b8'); pen.line(at(t - hw * 1.12, 0.78), at(t + hw * 1.12, 0.78), 1.8, '#f2eddf');
        if (!stone && b.kind !== 'barn' && b.kind !== 'warehouse' && R() < 0.7) for (let k = -1; k <= 1; k += 0.25) { const p = at(t + hw * k, 0.7); pen.line(p, p, 3, R() < 0.5 ? '#5d8a3c' : ['#d5566a', '#f0cf4a', '#e98a3f'][Math.floor(R() * 3)]); } }
    }
  }
  // Roof: two slopes, far one first, tiled, weathered and mossy in places.
  const e = 0.5, ez = b.height - e * 0.45, rz = b.height + r.rise;
  const slopes = (r.long ? [[[-e, -e], [b.w + e, -e], [b.w + e, b.h / 2], [-e, b.h / 2]], [[-e, b.h + e], [b.w + e, b.h + e], [b.w + e, b.h / 2], [-e, b.h / 2]]] : [[[-e, -e], [-e, b.h + e], [b.w / 2, b.h + e], [b.w / 2, -e]], [[b.w + e, -e], [b.w + e, b.h + e], [b.w / 2, b.h + e], [b.w / 2, -e]]]).map((v) => v.map(([x, y], i) => q(x, y, i < 2 ? ez : rz)));
  slopes.sort((u, v) => u[0][1] + u[1][1] - v[0][1] - v[1][1]);
  slopes.forEach((v) => {
    const at = (t: number, u: number): P3 => [0, 1, 2].map((k) => (v[0][k] * (1 - t) + v[1][k] * t) * (1 - u) + (v[3][k] * (1 - t) + v[2][k] * t) * u) as P3, len = Math.hypot(v[1][0] - v[0][0], v[1][1] - v[0][1]), out = [(v[0][0] + v[1][0]) / 2 - (v[2][0] + v[3][0]) / 2, (v[0][1] + v[1][1]) / 2 - (v[2][1] + v[3][1]) / 2], lit = 0.9 - (out[0] / Math.hypot(out[0], out[1])) * 0.14;
    const tile = shade(b.roof, lit * 1.3); pen.poly(v, tile);
    const spots = Array.from({ length: 3 }, () => [R(), R() * 0.7, 0.04 + R() * 0.1]), rows = 13, n = Math.ceil(len / 0.42);
    for (let k = 0; k < rows; k++) for (let i = 0; i < n; i++) { const t = (i + (k % 2) / 2) / n, u = k / rows, moss = spots.some(([a, c2, rr]) => Math.hypot((t - a) * 1.6, (u - c2) * 0.6) < rr) && R() < 0.6, c = moss ? shade('#7d8a48', lit * (0.9 + R() * 0.25)) : shade(tile, 0.86 + R() * 0.3), t2 = Math.min(1, t + 0.94 / n); if (t < 1) pen.poly([at(t, u), at(t2, u), at(t2, u + 0.86 / rows), at(t, u + 0.86 / rows)], c); }
    for (let k = 0; k < rows; k++) pen.line(at(0, k / rows), at(1, k / rows), 0.8, shade(tile, 0.68));
    pen.line(at(0, 0), at(1, 0), 2, mix(b.roof, '#f0e6cf', 0.5));
  });
  pen.line(q(r.long ? -e : b.w / 2, r.long ? b.h / 2 : -e, rz), q(r.long ? b.w + e : b.w / 2, r.long ? b.h / 2 : b.h + e, rz), 2.6, shade(b.roof, 1.75));
  if (b.kind === 'church') { const [x, y] = q(b.w / 2, b.h - 2.2, 0); pen.box(x, y, 3, 3, b.rot, b.height + 0.6, b.height + 4, '#d2cbba'); const z = b.height + 4, t = [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]].map(([u, v]) => { const c = Math.cos(b.rot), s = Math.sin(b.rot); return [x + u * c - v * s, y + u * s + v * c, z] as P3; }), top: P3 = [x, y, z + 3.2]; for (const i of [0, 3, 1, 2]) pen.poly([t[i], t[(i + 1) % 4], top], ['#56616c', '#444e59', '#8a98a3', '#6d7a86'][i]); pen.line(top, [x, y, z + 4.2], 2, '#c9a13f'); pen.line([x - 0.3, y, z + 3.85], [x + 0.3, y, z + 3.85], 2, '#c9a13f'); }
  else if (['house', 'cabin', 'hunter', 'school'].includes(b.kind)) { const [x, y] = q(b.w * 0.75, b.h * 0.36, 0); pen.box(x, y, 0.8, 0.8, b.rot, b.height, rz + 0.75, '#8c5546'); pen.box(x, y, 0.9, 0.9, b.rot, rz + 0.75, rz + 0.86, '#6f4337', '#3a2a26'); }
  if (b.kind === 'shop' || b.kind === 'gas' || b.kind === 'clinic') { const o = b.openings[0], top = b.kind !== 'gas', [x, y] = q(o.x, top ? b.h / 2 : b.h / 2, 0), col = b.kind === 'clinic' ? '#c44536' : '#2f7a66'; if (b.kind === 'clinic') { pen.box(x, y, 2.2, 2.2, b.rot, rz - 0.4, rz - 0.3, '#f5f6f4', '#f5f6f4'); pen.box(x, y, 1.6, 0.5, b.rot, rz - 0.3, rz - 0.28, col, col); pen.box(x, y, 0.5, 1.6, b.rot, rz - 0.3, rz - 0.28, col, col); } else { const A = q(b.w * 0.12, b.h + 0.1, b.height - 0.9), B = q(b.w * 0.88, b.h + 0.1, b.height - 0.9); pen.poly([A, B, [B[0], B[1], b.height - 0.15], [A[0], A[1], b.height - 0.15]], col); for (let k = 0.12; k < 0.9; k += 0.09) { const p: P3 = [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, b.height - 0.72]; pen.line(p, [p[0], p[1], p[2] + 0.32], 2, '#f2e6c9'); } } }
  return pen.done(a, false, 14);
}

// ---------- people ----------
export const CELLW = 40, CELLH = 46, DIRS = 8;
export const POSE = { idle: 0, walk: 1, act: 5, crouch: 6, lie: 7 } as const;
export interface Look { skin: string; hair: string; coat: string; legs: string; hat: string | null; pack: string | null; zombie: boolean; noL: boolean; noR: boolean; weapon: 'none' | 'blade' | 'bat' | 'gun' | 'long' | 'spear'; figure: Figure; style: number; hook: boolean; type: ZType }
const pick = <T,>(xs: T[], n: number) => xs[((n % xs.length) + xs.length) % xs.length];
export function survivorLook(seed: number, figure: Figure): Omit<Look, 'noL' | 'noR' | 'weapon' | 'zombie' | 'hook' | 'type'> {
  return { figure, style: seed % 7, skin: pick(['#e9bd98', '#d9a27a', '#a8714c', '#7c5136', '#f0cba9'], seed), hair: pick(['#3a2a20', '#8a5a2e', '#c9a35a', '#1f1d22', '#7d7a78', '#9b4a2c'], seed >> 2), coat: pick(['#c8553d', '#e0a43b', '#3f7d8c', '#5f8a4a', '#8a5a92', '#d0764a', '#3d5fa0', '#b23a55'], seed >> 1), legs: pick(['#3d4554', '#5a4a3c', '#2f3a3a', '#4b4560'], seed >> 3), hat: pick([null, figure === 'woman' ? null : '#c8473d', '#f0e6d2', null, '#37506b', '#7d8f4a'], seed >> 4), pack: pick(['#6b5638', '#4b5b44', null, '#74402f'], seed >> 5) };
}
export function zombieLook(v: number, figure: Figure, type: ZType): Look {
  const base = plainDead(v, figure); if (type === 'sprinter') return { ...base, type, coat: '#8c3b34', legs: '#26292f', skin: '#a9b48f' }; if (type === 'screamer') return { ...base, type, coat: '#c9c7b8', legs: '#c9c7b8', skin: '#c3c9b4', hair: '#26231f', style: 1 }; if (type === 'bloater') return { ...base, type, coat: '#6f7a3c', skin: '#8fa04a' }; if (type === 'brute') return { ...base, type, coat: '#2c3440', legs: '#23282f', hat: '#1e242c' }; return { ...base, type };
}
function plainDead(v: number, figure: Figure): Look { return { figure, style: v * 3 + 1, hook: false, type: 'walker', skin: pick(['#8fa37a', '#9aa58c', '#7d9480', '#a3a487'], v), hair: pick(['#3b3b33', '#55503f', '#2d302c'], v), coat: pick(['#5d6157', '#6d5a50', '#4c5a66', '#74705c', '#59484f', '#3f4d45'], v), legs: pick(['#3c3d3a', '#4a4038', '#34404a'], v), hat: null, pack: null, zombie: true, noL: v === 4, noR: false, weapon: 'none' }; }

export function sheet(k: Look): CanvasSource {
  const [c, g] = canvas(CELLW * DIRS, CELLH * 8); g.lineCap = 'round'; g.lineJoin = 'round';
  for (let d = 0; d < DIRS; d++) for (let pose = 0; pose < 8; pose++) person(g, d * CELLW + CELLW / 2, pose * CELLH + CELLH - 10, (d / DIRS) * Math.PI * 2, pose, k);
  crisp(c, true, 9); return new CanvasSource({ resource: c, scaleMode: 'nearest' });
}
/** A tiny jointed figure, projected like the rest of the world, so all eight directions come for free. */
function person(g: Ctx, ox: number, oy: number, dir: number, pose: number, k: Look) {
  const lie = pose === POSE.lie, cr = pose === POSE.crouch, act = pose === POSE.act, fx = Math.cos(dir), fy = Math.sin(dir), step = pose >= 1 && pose <= 4 ? Math.sin(((pose - 1) / 4) * Math.PI * 2 + 0.6) : 0, bob = pose >= 1 && pose <= 4 ? Math.abs(step) * 0.06 : 0;
  // f = forwards, r = to the right, z = up (metres). Lying down tips the body backwards onto the ground.
  const kid = k.figure === 'kid', size = kid ? 0.7 : k.type === 'brute' ? 1.22 : k.figure === 'woman' ? 0.95 : 1, crawl = k.type === 'crawler', wide = k.type === 'bloater' ? 1.75 : k.type === 'brute' ? 1.35 : k.figure === 'woman' ? 0.84 : 1;
  const P = (f: number, r: number, z: number): [number, number, number] => { f *= size; r *= size * Math.min(1.4, wide); z *= size;
    if (crawl && !lie) { const t = z; z = 0.16 + (t > 1.4 ? 0.14 : 0); f = t - 0.9 + f * 0.6; } if (lie) { const t = z; z = 0.18 + Math.max(0, f) * 0.5; f = 0.8 - t; } const x = fx * f - fy * r, y = fy * f + fx * r; return [ox + x * PPM, oy + y * PPM * K - z * PPM * ZK, y]; };
  const parts: { y: number; d: () => void }[] = [];
  const limb = (a: [number, number, number], b: [number, number, number], w: number, col: string, bias = 0) => parts.push({ y: (a[2] + b[2]) / 2 + bias, d: () => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); } });
  const low = cr ? 0.35 : 0, hip = 0.72 - low + bob, sh = 1.28 - low + bob, lean = k.zombie ? 0.14 : cr ? 0.25 : pose >= 1 && pose <= 4 ? 0.08 : 0;
  for (const s of [-1, 1]) { const f = step * s * 0.34; limb(P(0, s * 0.13, hip), P(f + (cr ? (s > 0 ? 0.3 : -0.1) : 0), s * 0.15, 0.06 + (step * s > 0.2 ? 0.07 : 0)), 4.4, k.legs, -0.05); limb(P(f + (cr ? (s > 0 ? 0.3 : -0.1) : 0), s * 0.15, 0.05), P(f + 0.1 + (cr ? (s > 0 ? 0.3 : -0.1) : 0), s * 0.15, 0.04), 4, '#262329', -0.05); }
  const a = P(lean * 0.3, 0, hip + 0.04), b = P(lean, 0, sh);
  parts.push({ y: (a[2] + b[2]) / 2, d: () => { g.strokeStyle = shade(k.coat, 0.78); g.lineWidth = 10.5 * size * wide; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); g.strokeStyle = k.coat; g.lineWidth = 7.6 * size * wide; g.beginPath(); g.moveTo(a[0] - 1.2, a[1] - 0.5); g.lineTo(b[0] - 1.2, b[1] - 0.5); g.stroke(); if (k.figure === 'woman' && !lie && !crawl && k.style % 3 === 0 && k.type !== 'brute') { const h = P(lean * 0.2, 0, hip - 0.22); g.fillStyle = shade(k.coat, 0.86); g.beginPath(); g.moveTo(a[0] - 4, a[1] - 2); g.lineTo(a[0] + 4, a[1] - 2); g.lineTo(h[0] + 6.2, h[1]); g.lineTo(h[0] - 6.2, h[1]); g.fill(); }
    if (k.type === 'brute') { g.strokeStyle = '#59636f'; g.lineWidth = 3; g.beginPath(); g.moveTo(b[0] - 5, b[1] + 4); g.lineTo(b[0] + 5, b[1] + 4); g.stroke(); }
    if (k.zombie && !kid) { g.fillStyle = '#6e2a26'; g.fillRect(b[0] - 2, b[1] + 3, 3, 4); } } });
  if (k.pack) limb(P(-0.26, 0, hip + 0.18), P(-0.24, 0, sh - 0.08), 8, k.pack, -0.02);
  const hands: [number, number, number][] = [];
  for (const s of [-1, 1]) {
    const S = P(lean, s * 0.27, sh - 0.06); if ((s < 0 ? k.noL : k.noR) && k.hook) { const e = P(lean + 0.12, s * 0.33, sh - 0.42), t = P(lean + 0.24, s * 0.33, sh - 0.36); limb(S, e, 3.6, k.coat, 0.03); limb(e, t, 1.8, '#d3dade', 0.07); continue; } if (s < 0 ? k.noL : k.noR) { limb(S, P(lean, s * 0.3, sh - 0.2), 4.2, '#e4dccb'); limb(P(lean, s * 0.31, sh - 0.24), P(lean, s * 0.31, sh - 0.25), 3.4, '#8c2f2a', 0.02); continue; }
    const two = k.weapon === 'long' || k.weapon === 'spear', one = k.weapon === 'gun' || k.weapon === 'blade' || k.weapon === 'bat';
    const Hh = k.zombie ? (act ? P(0.75, s * 0.12, sh - 0.02) : P(0.5, s * 0.2, sh - 0.12 + step * s * 0.08)) : cr ? P(0.5, s * 0.12, 0.45) : act ? (two || (one && s > 0) ? P(0.5, two ? 0.08 + s * 0.06 : 0.12, sh - 0.1) : k.weapon === 'none' ? P(s > 0 ? 0.62 : 0.2, s * 0.14, sh - 0.12) : P(0.22, s * 0.28, sh - 0.35)) : two ? P(0.3, s * 0.16, hip + 0.16) : P(-step * s * 0.22 + 0.06, s * 0.33, hip + 0.04);
    const E: [number, number, number] = [S[0] + (Hh[0] - S[0]) * 0.42, S[1] + (Hh[1] - S[1]) * 0.42, S[2] + (Hh[2] - S[2]) * 0.42]; limb(E, Hh, 3.2, shade(k.skin, 0.92), 0.025); limb(S, E, 4, shade(k.coat, 0.9), 0.03); limb(Hh, Hh, 3.6, k.skin, 0.06); hands[s < 0 ? 0 : 1] = Hh;
  }
  const hand = hands[1] ?? hands[0];
  if (hand && k.weapon !== 'none' && !cr && !lie) {
    const gun = k.weapon === 'gun' || k.weapon === 'long', l = k.weapon === 'spear' ? 1.15 : k.weapon === 'long' ? 0.8 : k.weapon === 'gun' ? 0.34 : k.weapon === 'bat' ? 0.75 : 0.45, R0 = hands[1] ? 0.1 : -0.1;
    const tip = act || k.weapon === 'long' || k.weapon === 'spear' ? P(act ? 0.5 + l : 0.3 + l * 0.7, act ? R0 : -0.28, act ? sh - 0.08 : hip + 0.5) : P(0.16, hands[1] ? 0.38 : -0.38, gun ? hip - 0.22 : hip - l * 0.8);
    limb(hand, tip, k.weapon === 'bat' ? 3.2 : 2.3, gun ? '#2b2d33' : k.weapon === 'bat' || k.weapon === 'spear' ? '#b98a52' : '#c9d1d6', 0.1); if (k.weapon === 'long') limb(hand, [(hand[0] + tip[0]) / 2, (hand[1] + tip[1]) / 2, hand[2]], 3, '#6e4a2e', 0.11);
  }
  // Oversized head: most of the charm at this scale.
  const hz = sh + 0.3, h = P(lean + (k.zombie ? 0.1 : 0.03), k.zombie ? 0.05 : 0, hz), face = P(lean + 0.16, 0, hz - 0.03), eye = [P(lean + 0.24, -0.09, hz), P(lean + 0.24, 0.09, hz)];
  parts.push({ y: h[2] + 0.12, d: () => {
    const disc = (x: number, y: number, r: number, col: string) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 6.3); g.fill(); };
    const hs = kid ? 0.86 : 1, long = k.figure === 'woman' && k.style % 4 < 2 || kid && k.style % 3 === 0, back = P(lean - 0.2, 0, hz - 0.22);
    if (long && !lie) { g.fillStyle = k.hair; g.beginPath(); g.ellipse(back[0], back[1], 5, 5.6, 0, 0, 6.3); g.fill(); } else if (k.figure === 'woman' && k.style % 4 === 2) disc(back[0], back[1] - 4, 2.8, k.hair); else if (k.figure === 'woman' && k.style % 4 === 3) { const t = P(lean - 0.42, 0, hz - 0.2); g.strokeStyle = k.hair; g.lineWidth = 2.8; g.beginPath(); g.moveTo(h[0], h[1] - 1); g.lineTo(t[0], t[1]); g.stroke(); }
    const bald = k.figure === 'man' && k.style === 5; disc(h[0], h[1], 5.3 * hs, k.hat ?? (bald ? k.skin : k.hair)); disc(face[0], face[1] + 0.9, 4 * hs, k.skin); if (k.figure === 'man' && k.style % 3 === 1 && fy > -0.5) { g.fillStyle = k.hair; g.beginPath(); g.ellipse(face[0] + fx, face[1] + 3.2, 3.4, 2.2, 0, 0, 6.3); g.fill(); } if (k.type === 'screamer' && fy > -0.4) disc(face[0] + fx * 2, face[1] + 2.6, 1.7, '#2a1216');
    if (k.hat) { g.fillStyle = k.hat; g.beginPath(); g.ellipse(h[0], h[1] - 2.2, 5.2, 3.6, 0, 0, 6.3); g.fill(); if (fy > -0.5) { g.strokeStyle = shade(k.hat, 0.7); g.lineWidth = 2; g.beginPath(); g.moveTo(h[0] + fx * 3 - fy * 3, h[1] - 1 + fy * 3 + fx * 1.5); g.lineTo(h[0] + fx * 6 + fy * 2, h[1] - 0.6 + fy * 3.4 - fx * 0.5); g.stroke(); } } else if (!bald) { g.fillStyle = k.hair; g.beginPath(); g.ellipse(h[0] - fx * 0.8, h[1] - 2.8, 5, 3, 0, 0, 6.3); g.fill(); }
    if (fy > -0.35 && !lie) for (const q of eye) { g.fillStyle = k.zombie ? '#f3e27a' : '#1e1a1c'; g.fillRect(Math.round(q[0] - 0.5), Math.round(q[1] + 0.2), 1.4, 1.8); }
  } });
  parts.sort((p, q) => p.y - q.y).forEach((p) => p.d());
}
export const softDot = (r: number, col: string) => { const [c, g] = canvas(r * 2, r * 2), q = g.createRadialGradient(r, r, 0, r, r, r); q.addColorStop(0, col); q.addColorStop(1, col.replace(/[\d.]+\)$/, '0)')); g.fillStyle = q; g.fillRect(0, 0, r * 2, r * 2); return c; };
export { inPoly };

// ---------- vehicles ----------
const PAINT = ['#b8473a', '#3f6f9c', '#d9b24c', '#e4e0d4', '#4e7a52', '#7d8a94', '#c9763a', '#3d4450'];
const vcache = new Map<string, Pic>(); export const VDIRS = 24;
/** Each vehicle is a handful of boxes seen from any of 24 headings. */
export function vehiclePic(a: Atlas, kind: VehicleKind, look: number, d: number, broken: boolean): Pic {
  const key = `${kind}|${look % 8}|${d}|${broken}`, had = vcache.get(key); if (had) return had; const r = (d / VDIRS) * Math.PI * 2, c = Math.cos(r), s = Math.sin(r), col = broken ? mix(PAINT[look % 8], '#5c4a3c', 0.55) : PAINT[look % 8], glass = broken ? '#1c2126' : '#4c6a7a', bike = kind === 'motorbike' || kind === 'bicycle', pen = new Pen(bike ? 1.3 : 2.9, bike ? 1.4 : 2.4);
  const parts: [number, () => void][] = [], box = (f: number, q: number, w: number, h: number, z0: number, z1: number, k: string, top?: string) => parts.push([z0 * 4 + f * s + q * c, () => pen.box(f * c - q * s, f * s + q * c, w, h, r, z0, z1, k, top)]), at = (f: number, q: number, z: number): P3 => [f * c - q * s, f * s + q * c, z];
  if (bike) { const m = kind === 'motorbike', ring = (f: number) => { const pts = Array.from({ length: 13 }, (_, i) => at(f + Math.cos(i * 0.524) * 0.32, 0, 0.34 + Math.sin(i * 0.524) * 0.32)); for (let i = 1; i < 13; i++) pen.line(pts[i - 1], pts[i], m ? 3 : 1.6, '#25272c'); }; ring(-0.55); ring(0.55); if (m) { pen.box(0, 0, 0.9, 0.3, r, 0.4, 0.75, col); pen.box(-0.35 * c, -0.35 * s, 0.6, 0.28, r, 0.75, 0.83, '#26262a'); } else { pen.line(at(-0.55, 0, 0.34), at(0, 0, 0.75), 1.6, col); pen.line(at(0, 0, 0.75), at(0.45, 0, 0.75), 1.6, col); pen.line(at(0, 0, 0.35), at(0.45, 0, 0.75), 1.6, col); pen.box(-0.1 * c, -0.1 * s, 0.3, 0.16, r, 0.82, 0.88, '#33261e'); } pen.line(at(0.55, 0, 0.34), at(0.45, 0, 0.95), 2, '#8b9299'); pen.line(at(0.45, -0.28, 0.98), at(0.45, 0.28, 0.98), 2, '#2b2d33'); }
  else {
    const L = { hatchback: 3.4, estate: 4.3, pickup: 4.6, van: 4.7 }[kind as 'van'], wd = kind === 'van' ? 1.9 : 1.75, lift = kind === 'pickup' ? 0.32 : 0.2; for (const f of [-L * 0.32, L * 0.32]) for (const q of [-wd / 2 + 0.1, wd / 2 - 0.1]) box(f, q, 0.65, 0.22, 0, 0.5, '#1f2125');
    box(0, 0, L, wd, lift, lift + 0.6, col, shade(col, 1.12)); const z = lift + 0.6;
    if (kind === 'van') { box(-0.35, 0, L * 0.82, wd - 0.06, z, 1.95, col, shade(col, 1.2)); box(L * 0.335, 0, 0.12, wd - 0.2, z + 0.2, 1.7, glass); } else if (kind === 'pickup') { box(0.45, 0, 1.5, wd - 0.15, z, 1.5, glass, shade(col, 1.2)); box(-1.35, 0, 1.6, wd - 0.35, z - 0.05, z, '#2f2c2a', '#4a423a'); } else { const w = kind === 'estate' ? 2.6 : 1.9; box(kind === 'estate' ? -0.55 : -0.4, 0, w, wd - 0.2, z, z + 0.52, glass, shade(col, 1.2)); if (kind === 'estate') for (const q of [-0.5, 0.5]) box(-0.55, q, 2, 0.06, z + 0.56, z + 0.6, '#9aa1a6'); }
    parts.sort((p, q) => p[0] - q[0]).forEach((p) => p[1]()); for (const q of [-0.6, 0.6]) if (s > -0.5) pen.line(at(L / 2, q, lift + 0.4), at(L / 2, q * 1.15, lift + 0.4), 2, broken ? '#5a5a52' : '#fff0b8'); if (s < 0.4) for (const q of [-0.65, 0.65]) pen.line(at(-L / 2, q, lift + 0.42), at(-L / 2, q * 1.1, lift + 0.42), 2, '#c23b2e'); if (broken) pen.line(at(L * 0.2, -0.3, z + 0.02), at(L * 0.42, 0.4, z + 0.02), 1.5, '#17181a');
  }
  const p = pen.done(a, true, 8); vcache.set(key, p); return p;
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
  crisp(c, true, 8); return new CanvasSource({ resource: c, scaleMode: 'nearest' });
}
export function stumpPic(a: Atlas): Pic { const pen = new Pen(0.5, 0.6); pen.line([0, 0, 0], [0, 0, 0.25], 6, '#5d4632'); const [x, y] = pen.p([0, 0, 0.3]); pen.g.fillStyle = '#d0a874'; pen.g.beginPath(); pen.g.ellipse(x, y, 3.6, 2.5, 0, 0, 6.3); pen.g.fill(); return pen.done(a, true, 4); }
export function rubblePic(a: Atlas, col: string): Pic { const pen = new Pen(1.2, 0.8), r = new Rng(col.length + col.charCodeAt(1)); for (let i = 0; i < 26; i++) { const x = r.range(-0.95, 0.95), y = r.range(-0.6, 0.6); pen.box(x, y, r.range(0.12, 0.4), r.range(0.1, 0.25), r.range(0, 3), 0, r.range(0.08, 0.3), shade(col, r.range(0.7, 1.1))); } return pen.done(a, true, 8); }
