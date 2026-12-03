// Small numeric helpers, a seeded RNG and gradient noise. Kept free of three.js
// so the simulation can run headless in node for tests.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const sstep = (a, b, x) => smooth(clamp((x - a) / (b - a), 0, 1));
export const sign = (v) => (v < 0 ? -1 : v > 0 ? 1 : 0);

// exponential smoothing that is frame-rate independent
export const damp = (a, b, k, dt) => b + (a - b) * Math.exp(-k * dt);

// wrap an angle (radians) to (-PI, PI]
export function wrapPI(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

// distance (radians) from a to the nearest multiple of step
export function snapErr(a, step) {
  const r = a - Math.round(a / step) * step;
  return Math.abs(r);
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.range = (a0, b0) => a0 + (b0 - a0) * f();
  f.pick = (arr) => arr[Math.floor(f() * arr.length) % arr.length];
  return f;
}

// --- 2D gradient noise (Perlin-style, permutation seeded) -------------------

export class Noise2 {
  constructor(seed = 1) {
    const rnd = mulberry32(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
    this.gx = new Float32Array(256);
    this.gy = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const a = rnd() * TAU;
      this.gx[i] = Math.cos(a);
      this.gy[i] = Math.sin(a);
    }
  }

  // roughly -0.7..0.7
  n(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const P = this.perm;
    const a = P[P[X] + Y];
    const b = P[P[X + 1] + Y];
    const c = P[P[X] + Y + 1];
    const d = P[P[X + 1] + Y + 1];
    const gx = this.gx;
    const gy = this.gy;
    const n00 = gx[a] * xf + gy[a] * yf;
    const n10 = gx[b] * (xf - 1) + gy[b] * yf;
    const n01 = gx[c] * xf + gy[c] * (yf - 1);
    const n11 = gx[d] * (xf - 1) + gy[d] * (yf - 1);
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const x1 = n00 + (n10 - n00) * u;
    const x2 = n01 + (n11 - n01) * u;
    return x1 + (x2 - x1) * v;
  }

  fbm(x, y, oct = 4, lac = 2.03, gain = 0.5) {
    let s = 0;
    let amp = 1;
    let f = 1;
    for (let i = 0; i < oct; i++) {
      s += this.n(x * f, y * f) * amp;
      f *= lac;
      amp *= gain;
    }
    return s;
  }

  ridged(x, y, oct = 5) {
    let s = 0;
    let amp = 0.5;
    let f = 1;
    let w = 1;
    for (let i = 0; i < oct; i++) {
      let v = 1 - Math.abs(this.n(x * f, y * f) * 1.4);
      v *= v;
      v *= w;
      w = clamp(v * 1.6, 0, 1);
      s += v * amp;
      f *= 2.1;
      amp *= 0.5;
    }
    return s;
  }
}
