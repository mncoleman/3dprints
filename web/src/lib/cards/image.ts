import type { CardSettings } from "./settings";
import type { CardImage, ImageStyle, Pt, Stroke } from "./types";

// Picture -> pen strokes. Pure and dependency-free: it runs on the server to build the G-code and in the
// browser for the live preview, from the same grayscale working copy, so the faint pen lines in the editor
// are the strokes that get drawn.

/** A grayscale picture, one byte per pixel (0 black, 255 white), row by row. */
export interface GrayRaster {
  w: number;
  h: number;
  data: Uint8Array;
}

export const MAX_IMAGES_PER_SIDE = 4;
/** The longest side of the stored working copy, in pixels. */
export const MAX_RASTER_SIDE = 512;
/** Upload size cap. The proxy truncates bodies over 10 MB, so stay well under. */
export const MAX_IMAGE_UPLOAD_BYTES = 8 * 1024 * 1024;
/** Estimated pen time all the pictures on one side may use together (seconds). */
export const SIDE_IMAGE_BUDGET_S = 1500;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function num(v: unknown, fallback: number, lo: number, hi: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.min(hi, Math.max(lo, n));
}

/** Untrusted input -> a safe list of placed pictures (unknown keys dropped, numbers clamped). */
export function sanitizeImages(input: unknown): CardImage[] {
  if (!Array.isArray(input)) return [];
  const out: CardImage[] = [];
  for (const raw of input) {
    if (out.length >= MAX_IMAGES_PER_SIDE) break;
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || !UUID_RE.test(r.id)) continue;
    out.push({
      id: r.id.toLowerCase(),
      x: r3(num(r.x, 0, -400, 400)),
      y: r3(num(r.y, 0, -400, 400)),
      w: r3(num(r.w, 40, 4, 400)),
      h: r3(num(r.h, 40, 4, 400)),
      style: r.style === "shaded" ? "shaded" : "outline",
      detail: Math.round(num(r.detail, 50, 0, 100)),
    });
  }
  return out;
}

// ---------------------------------------------------------------- upload checks (pure)

export type ImageType = "png" | "jpeg" | "webp";

/** Decide the type from the file's magic bytes; the browser's claim is ignored. */
export function sniffImageType(buf: Uint8Array): ImageType | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => buf[i] === b)) return "png";
  const ascii = (a: number, b: number) => String.fromCharCode(...buf.subarray(a, b));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}

/**
 * The declared length must be present and within the cap BEFORE the body is read: the proxy truncates
 * bodies over 10 MB instead of rejecting them.
 */
export function checkUploadLength(header: string | null, max = MAX_IMAGE_UPLOAD_BYTES): { ok: true; length: number } | { ok: false; status: number; error: string } {
  if (header === null || header.trim() === "" || !/^\d+$/.test(header.trim())) {
    return { ok: false, status: 411, error: "The upload has no size" };
  }
  const length = Number(header.trim());
  if (length === 0) return { ok: false, status: 400, error: "That file is empty" };
  if (length > max) return { ok: false, status: 413, error: `Pictures can be at most ${Math.round(max / 1024 / 1024)} MB` };
  return { ok: true, length };
}

/** Wire format for a working copy: width and height (uint16 little endian) then the pixels. */
export function encodeRaster(r: GrayRaster): Uint8Array {
  const out = new Uint8Array(4 + r.data.length);
  out[0] = r.w & 255;
  out[1] = r.w >> 8;
  out[2] = r.h & 255;
  out[3] = r.h >> 8;
  out.set(r.data, 4);
  return out;
}

export function decodeRaster(buf: Uint8Array): GrayRaster | null {
  if (buf.length < 5) return null;
  const w = buf[0] | (buf[1] << 8);
  const h = buf[2] | (buf[3] << 8);
  if (w < 1 || h < 1 || w > MAX_RASTER_SIDE || h > MAX_RASTER_SIDE || buf.length !== 4 + w * h) return null;
  return { w, h, data: buf.slice(4) };
}

// ---------------------------------------------------------------- geometry helpers

function length(st: Stroke): number {
  let l = 0;
  for (let i = 1; i < st.length; i++) l += Math.hypot(st[i][0] - st[i - 1][0], st[i][1] - st[i - 1][1]);
  return l;
}

/** Ramer-Douglas-Peucker on an open polyline. */
function rdp(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a];
    const dx = pts[b][0] - ax;
    const dy = pts[b][1] - ay;
    const len = Math.hypot(dx, dy);
    let far = -1;
    let fd = eps;
    for (let i = a + 1; i < b; i++) {
      const d = len < 1e-9 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > fd) {
        fd = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function simplify(pts: Pt[], eps: number): Pt[] {
  const closed = pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
  if (!closed) return rdp(pts, eps);
  // A loop has no natural ends: split it at the point farthest from the start.
  let far = 1;
  let fd = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const a = rdp(pts.slice(0, far + 1), eps);
  const b = rdp(pts.slice(far), eps);
  return [...a, ...b.slice(1)];
}

/** Clip a polyline to a rectangle (Liang-Barsky per segment). A stroke that leaves and re-enters becomes several. */
export function clipStrokes(strokes: Stroke[], r: { x0: number; y0: number; x1: number; y1: number }): Stroke[] {
  const out: Stroke[] = [];
  for (const st of strokes) {
    let cur: Stroke = [];
    const flush = () => {
      if (cur.length) out.push(cur);
      cur = [];
    };
    if (st.length === 1) {
      const [x, y] = st[0];
      if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) out.push([[x, y]]);
      continue;
    }
    for (let i = 1; i < st.length; i++) {
      const [ax, ay] = st[i - 1];
      const [bx, by] = st[i];
      const dx = bx - ax;
      const dy = by - ay;
      let t0 = 0;
      let t1 = 1;
      const edges: [number, number][] = [[-dx, ax - r.x0], [dx, r.x1 - ax], [-dy, ay - r.y0], [dy, r.y1 - ay]];
      let inside = true;
      for (const [p, q] of edges) {
        if (p === 0) {
          if (q < 0) inside = false;
        } else {
          const t = q / p;
          if (p < 0) t0 = Math.max(t0, t);
          else t1 = Math.min(t1, t);
        }
      }
      if (!inside || t0 > t1) {
        flush();
        continue;
      }
      const p0: Pt = [ax + t0 * dx, ay + t0 * dy];
      const p1: Pt = [ax + t1 * dx, ay + t1 * dy];
      const last = cur[cur.length - 1];
      if (!last || Math.hypot(last[0] - p0[0], last[1] - p0[1]) > 1e-9) {
        flush();
        cur.push(p0);
      }
      cur.push(p1);
      if (t1 < 1) flush();
    }
    flush();
  }
  return out;
}

/** Greedy nearest-neighbour order (either end of a stroke may come first) to cut pen-up travel. */
export function orderStrokes(strokes: Stroke[], from: Pt = [0, 0]): Stroke[] {
  const left = strokes.slice();
  const out: Stroke[] = [];
  let at = from;
  while (left.length) {
    let best = 0;
    let bd = Infinity;
    let rev = false;
    for (let i = 0; i < left.length; i++) {
      const st = left[i];
      const d0 = (st[0][0] - at[0]) ** 2 + (st[0][1] - at[1]) ** 2;
      const e = st[st.length - 1];
      const d1 = (e[0] - at[0]) ** 2 + (e[1] - at[1]) ** 2;
      if (d0 < bd) { bd = d0; best = i; rev = false; }
      if (d1 < bd) { bd = d1; best = i; rev = true; }
    }
    const st = left.splice(best, 1)[0];
    const oriented = rev ? st.slice().reverse() : st;
    out.push(oriented);
    at = oriented[oriented.length - 1];
  }
  return out;
}

/** Same estimate rule as buildGcode: pen-down travel plus a lift and a touch-down per stroke. */
export function estimateSeconds(strokes: Stroke[], s: Pick<CardSettings, "draw_speed" | "z_up" | "z_down" | "z_speed">): number {
  const zPerStroke = (2 * (s.z_up - s.z_down)) / s.z_speed + 2 * 0.3;
  return strokes.reduce((a, st) => a + length(st) / s.draw_speed + zPerStroke, 0);
}

// ---------------------------------------------------------------- working grid

const PX_MM = 0.2;

interface Grid {
  w: number;
  h: number;
  /** 0..255 floats */
  v: Float32Array;
}

/** Resample the stored picture to about one pixel per 0.2 mm of its placed size. */
function toGrid(r: GrayRaster, wMm: number, hMm: number): Grid {
  const w = Math.max(8, Math.min(480, Math.round(wMm / PX_MM)));
  const h = Math.max(8, Math.min(480, Math.round(hMm / PX_MM)));
  const v = new Float32Array(w * h);
  const sx = r.w / w;
  const sy = r.h / h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (sx <= 1 && sy <= 1) {
        // Enlarging: bilinear.
        const fx = Math.min(r.w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
        const fy = Math.min(r.h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const x1 = Math.min(r.w - 1, x0 + 1), y1 = Math.min(r.h - 1, y0 + 1);
        const tx = fx - x0, ty = fy - y0;
        const a = r.data[y0 * r.w + x0] * (1 - tx) + r.data[y0 * r.w + x1] * tx;
        const b = r.data[y1 * r.w + x0] * (1 - tx) + r.data[y1 * r.w + x1] * tx;
        v[y * w + x] = a * (1 - ty) + b * ty;
      } else {
        // Shrinking: average the source pixels under this one.
        const xa = Math.floor(x * sx), xb = Math.max(xa + 1, Math.min(r.w, Math.ceil((x + 1) * sx)));
        const ya = Math.floor(y * sy), yb = Math.max(ya + 1, Math.min(r.h, Math.ceil((y + 1) * sy)));
        let sum = 0;
        for (let yy = ya; yy < yb; yy++) for (let xx = xa; xx < xb; xx++) sum += r.data[yy * r.w + xx];
        v[y * w + x] = sum / ((xb - xa) * (yb - ya));
      }
    }
  }
  return { w, h, v };
}

function blur(g: Grid): Grid {
  const { w, h } = g;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = g.v[y * w + Math.max(0, x - 1)], c = g.v[y * w + x], r = g.v[y * w + Math.min(w - 1, x + 1)];
      tmp[y * w + x] = (l + 2 * c + r) / 4;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = tmp[Math.max(0, y - 1) * w + x], c = tmp[y * w + x], d = tmp[Math.min(h - 1, y + 1) * w + x];
      out[y * w + x] = (u + 2 * c + d) / 4;
    }
  }
  return { w, h, v: out };
}

function otsu(g: Grid): number {
  const hist = new Float64Array(256);
  for (const x of g.v) hist[Math.max(0, Math.min(255, Math.round(x)))]++;
  const total = g.v.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sumB = 0, best = -1, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

// ---------------------------------------------------------------- outline

/** Contours of the picture at one brightness level (marching squares), joined into polylines, in grid pixels. */
function contours(g: Grid, level: number): Pt[][] {
  // One pixel of padding, filled with the picture's background, so a shape touching the edge still closes.
  const border: number[] = [];
  for (let x = 0; x < g.w; x++) border.push(g.v[x], g.v[(g.h - 1) * g.w + x]);
  for (let y = 0; y < g.h; y++) border.push(g.v[y * g.w], g.v[y * g.w + g.w - 1]);
  border.sort((a, b) => a - b);
  const pad = border[Math.floor(border.length / 2)];
  const W = g.w + 2;
  const H = g.h + 2;
  const f = new Float32Array(W * H).fill(pad);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) f[(y + 1) * W + x + 1] = g.v[y * g.w + x];
  const inside = (x: number, y: number) => f[y * W + x] < level;

  // Edge ids: a horizontal edge (x,y)-(x+1,y) is (y*W+x)*2, a vertical edge (x,y)-(x,y+1) is (y*W+x)*2+1.
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const m = (inside(x, y) ? 1 : 0) | (inside(x + 1, y) ? 2 : 0) | (inside(x + 1, y + 1) ? 4 : 0) | (inside(x, y + 1) ? 8 : 0);
      if (m === 0 || m === 15) continue;
      const T = (y * W + x) * 2;
      const B = ((y + 1) * W + x) * 2;
      const L = (y * W + x) * 2 + 1;
      const R = (y * W + x + 1) * 2 + 1;
      const centreIn = (f[y * W + x] + f[y * W + x + 1] + f[(y + 1) * W + x + 1] + f[(y + 1) * W + x]) / 4 < level;
      switch (m) {
        case 1: case 14: link(L, T); break;
        case 2: case 13: link(T, R); break;
        case 3: case 12: link(L, R); break;
        case 4: case 11: link(R, B); break;
        case 6: case 9: link(T, B); break;
        case 7: case 8: link(L, B); break;
        case 5:
          if (centreIn) { link(T, R); link(L, B); } else { link(L, T); link(R, B); }
          break;
        case 10:
          if (centreIn) { link(L, T); link(R, B); } else { link(T, R); link(L, B); }
          break;
      }
    }
  }

  const at = (key: number): Pt => {
    const horizontal = key % 2 === 0;
    const cell = (key - (horizontal ? 0 : 1)) / 2;
    const x = cell % W;
    const y = (cell - x) / W;
    if (horizontal) {
      const a = f[y * W + x], b = f[y * W + x + 1];
      const t = a === b ? 0.5 : (level - a) / (b - a);
      return [x + t - 1 + 0.5, y - 1 + 0.5];
    }
    const a = f[y * W + x], b = f[(y + 1) * W + x];
    const t = a === b ? 0.5 : (level - a) / (b - a);
    return [x - 1 + 0.5, y + t - 1 + 0.5];
  };

  const paths: Pt[][] = [];
  // Open ends first (none in a padded image, but cheap to be safe), then loops.
  const starts = [...adj.keys()].sort((a, b) => (adj.get(a)!.length === 1 ? -1 : 0) - (adj.get(b)!.length === 1 ? -1 : 0));
  for (const k0 of starts) {
    if (!adj.get(k0)?.length) continue;
    const keys = [k0];
    let cur = k0;
    for (;;) {
      const list = adj.get(cur)!;
      if (!list.length) break;
      const next = list.pop()!;
      const back = adj.get(next)!;
      back.splice(back.indexOf(cur), 1);
      keys.push(next);
      cur = next;
    }
    paths.push(keys.map(at));
  }
  return paths;
}

function outlineStrokes(g: Grid, wMm: number, hMm: number, detail: number, coarse: number): Stroke[] {
  const b = blur(g);
  const level = Math.max(8, Math.min(247, otsu(b) + (detail - 50) * 1.2));
  const kx = wMm / g.w;
  const ky = hMm / g.h;
  const eps = (0.08 + (100 - detail) * 0.0025) * coarse;
  const minLen = (0.6 + (100 - detail) * 0.03) * coarse;
  const out: Stroke[] = [];
  for (const path of contours(b, level)) {
    const mm: Pt[] = path.map((p) => [p[0] * kx, p[1] * ky]);
    const s = simplify(mm, eps);
    if (s.length >= 2 && length(s) >= minLen) out.push(s.map((p) => [r3(p[0]), r3(p[1])] as Pt));
  }
  return out;
}

// ---------------------------------------------------------------- shaded

const SHADE_LEVELS = [0.15, 0.35, 0.55, 0.75];
const SHADE_ANGLES = [Math.PI / 4, (3 * Math.PI) / 4, 0, Math.PI / 2];

function shadedStrokes(g: Grid, wMm: number, hMm: number, detail: number, coarse: number): Stroke[] {
  const b = blur(g);
  // Darkness is absolute (white stays bare paper, black is fully inked) so a flat grey shades as grey.
  const dark = new Float32Array(b.v.length);
  for (let i = 0; i < dark.length; i++) dark[i] = Math.max(0, Math.min(1, 1 - b.v[i] / 255));
  const sample = (x: number, y: number) => {
    const fx = Math.min(b.w - 1, Math.max(0, (x / wMm) * b.w - 0.5));
    const fy = Math.min(b.h - 1, Math.max(0, (y / hMm) * b.h - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(b.w - 1, x0 + 1), y1 = Math.min(b.h - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0;
    const a = dark[y0 * b.w + x0] * (1 - tx) + dark[y0 * b.w + x1] * tx;
    const c = dark[y1 * b.w + x0] * (1 - tx) + dark[y1 * b.w + x1] * tx;
    return a * (1 - ty) + c * ty;
  };

  const spacing = (0.8 - (detail / 100) * 0.4) * coarse; // 0.8 mm (light) down to 0.4 mm (dense)
  const step = 0.2;
  const bridge = 0.5 * Math.min(2, coarse); // ink gaps shorter than this are drawn through
  const minRun = 0.6;
  const out: Stroke[] = [];
  SHADE_LEVELS.forEach((thr, li) => {
    const th = SHADE_ANGLES[li];
    const ux = Math.cos(th), uy = Math.sin(th);
    const nx = -uy, ny = ux;
    const corners: Pt[] = [[0, 0], [wMm, 0], [wMm, hMm], [0, hMm]];
    const ns = corners.map((c) => c[0] * nx + c[1] * ny);
    const ts = corners.map((c) => c[0] * ux + c[1] * uy);
    const nMin = Math.min(...ns), nMax = Math.max(...ns);
    const tMin = Math.min(...ts), tMax = Math.max(...ts);
    // Each level is offset a little so the layers do not stack on the same lines.
    let flip = false;
    for (let o = nMin + spacing * (0.5 + li * 0.25); o <= nMax; o += spacing) {
      const runs: [number, number][] = [];
      let start = -1;
      let lastOn = -1;
      for (let t = tMin; t <= tMax; t += step) {
        const x = o * nx + t * ux;
        const y = o * ny + t * uy;
        const on = x >= 0 && x <= wMm && y >= 0 && y <= hMm && sample(x, y) > thr;
        if (on) {
          if (start < 0) start = t;
          else if (t - lastOn > bridge) {
            runs.push([start, lastOn]);
            start = t;
          }
          lastOn = t;
        }
      }
      if (start >= 0) runs.push([start, lastOn]);
      const lineRuns = runs.filter(([a, b2]) => b2 - a >= minRun);
      if (flip) lineRuns.reverse();
      for (const [a, b2] of lineRuns) {
        const p: Pt = [r3(o * nx + a * ux), r3(o * ny + a * uy)];
        const q: Pt = [r3(o * nx + b2 * ux), r3(o * ny + b2 * uy)];
        out.push(flip ? [q, p] : [p, q]);
      }
      flip = !flip;
    }
  });
  return out;
}

// ---------------------------------------------------------------- public

export interface ImageStrokes {
  /** Page-frame strokes, clipped to the margin window and ordered nearest-first. */
  strokes: Stroke[];
  lengthMm: number;
  /** Estimated pen time (seconds). */
  seconds: number;
  /** True when the picture was simplified (wider hatching, short pieces dropped) to fit the time budget. */
  capped: boolean;
}

/** Pen strokes for a picture, in image-local millimetres (0,0 = the picture's top-left), uncapped geometry for the given coarseness. */
function convert(raster: GrayRaster, style: ImageStyle, detail: number, wMm: number, hMm: number, coarse: number): Stroke[] {
  const g = toGrid(raster, wMm, hMm);
  return style === "shaded" ? shadedStrokes(g, wMm, hMm, detail, coarse) : outlineStrokes(g, wMm, hMm, detail, coarse);
}

const CACHE = new WeakMap<GrayRaster, Map<string, { local: Stroke[]; capped: boolean }>>();

/** Convert, simplifying until the estimated pen time fits the budget. */
function fit(raster: GrayRaster, img: CardImage, s: Pick<CardSettings, "draw_speed" | "z_up" | "z_down" | "z_speed">, budgetS: number): { local: Stroke[]; capped: boolean } {
  let coarse = 1;
  let local = convert(raster, img.style, img.detail, img.w, img.h, coarse);
  let capped = false;
  for (let i = 0; i < 8 && estimateSeconds(local, s) > budgetS; i++) {
    coarse *= 1.3;
    capped = true;
    local = convert(raster, img.style, img.detail, img.w, img.h, coarse);
  }
  if (estimateSeconds(local, s) > budgetS) {
    // Last resort: lose the shortest pieces first (never cut the list off, which would leave half a picture).
    capped = true;
    const byLen = local.map((st, i) => ({ i, l: length(st) })).sort((a, b) => b.l - a.l);
    const keep = new Set<number>();
    let t = 0;
    const zPer = estimateSeconds([[[0, 0], [0, 0]]], s);
    for (const { i, l } of byLen) {
      t += l / s.draw_speed + zPer;
      if (t > budgetS) break;
      keep.add(i);
    }
    local = local.filter((_, i) => keep.has(i));
  }
  return { local, capped };
}

/**
 * Convert one placed picture to pen strokes in the page frame. Simplifies until the estimated pen time is
 * within `budgetS` (first by coarsening, last by dropping the shortest pieces), translates to its place,
 * clips to the window and orders nearest-first.
 */
export function imageToStrokes(
  raster: GrayRaster,
  img: CardImage,
  s: Pick<CardSettings, "draw_speed" | "z_up" | "z_down" | "z_speed">,
  window: { x0: number; y0: number; x1: number; y1: number },
  budgetS: number = SIDE_IMAGE_BUDGET_S,
  from: Pt = [0, 0]
): ImageStrokes {
  // Moving a picture only changes where it sits, so the (costly) conversion is remembered per picture and size.
  const key = [img.style, img.detail, img.w, img.h, budgetS, s.draw_speed, s.z_up - s.z_down, s.z_speed].join("|");
  let memo = CACHE.get(raster);
  if (!memo) CACHE.set(raster, (memo = new Map()));
  let hit = memo.get(key);
  if (!hit) {
    hit = fit(raster, img, s, budgetS);
    if (memo.size > 24) memo.clear();
    memo.set(key, hit);
  }
  const { local, capped } = hit;
  const placed: Stroke[] = local.map((st) => st.map((p) => [p[0] + img.x, p[1] + img.y] as Pt));
  const clipped = clipStrokes(placed, window)
    .map((st) => st.map((p) => [r3(p[0]), r3(p[1])] as Pt))
    .filter((st) => st.length >= 2 && length(st) > 0.05);
  const strokes = orderStrokes(clipped, from);
  return { strokes, lengthMm: r3(strokes.reduce((a, st) => a + length(st), 0)), seconds: Math.round(estimateSeconds(strokes, s)), capped };
}
