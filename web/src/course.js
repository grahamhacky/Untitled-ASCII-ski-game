// The mountain. Everything here is plain numbers so the physics can be tested
// in node: the height of the snow anywhere, the park features shaped into it,
// the rails above it and the trees and rocks around it.
//
// World axes: x is across the hill, y is up, and the fall line runs toward -z.
// "s" is distance down the course (s = -z) and "v" is the offset from the
// course centre line, which meanders gently so the run never feels like a ramp.

import { Noise2, mulberry32, clamp, lerp, sstep, smooth, DEG } from './util.js';

// difficulty follows trail signs: 1 green circle, 2 blue square,
// 3 black diamond, 4 double black diamond
export const RATINGS = ['', 'Beginner', 'Intermediate', 'Advanced', 'Expert'];

export const COURSES = [
  {
    id: 'park',
    medals: [20000, 50000, 95000],
    name: 'Sunrise Park',
    sub: 'Butter mounds, wide boxes, tubes and small kickers. Where everyone starts.',
    difficulty: 1,
    seed: 1207,
    length: 1350,
    slopes: [[0, 8], [300, 8.5], [700, 8.5], [1000, 9.5], [1350, 8]],
    sun: { elev: 15, azim: -58 },
    time: 'Early morning',
    turbidity: 3.2,
    rayleigh: 1.4,
    fog: 0.00055,
    snowfall: 0,
    halfWidth: 38,
    trees: 1.0,
    style: 'park',
  },
  {
    id: 'jib',
    medals: [20000, 50000, 90000],
    name: 'Jib Garden',
    sub: 'Under the lights: rails, tubes, ledges and up-boxes in every shape, a spine and a step-up.',
    difficulty: 2,
    seed: 5150,
    length: 1250,
    slopes: [[0, 8.5], [300, 9], [700, 8.5], [1000, 9.5], [1250, 8]],
    sun: { elev: 32, azim: -96 },
    time: 'Night session, floodlit',
    turbidity: 2,
    rayleigh: 1,
    fog: 0.0005,
    snowfall: 0,
    night: 1,
    clouds: 0.18,
    exposure: 0.42,
    halfWidth: 46,
    trees: 1.1,
    style: 'jib',
  },
  {
    id: 'terrace',
    medals: [30000, 75000, 140000],
    name: 'Summit Terraces',
    sub: 'Terraces cut into the glacier. Every tier offers a small, medium and big line: pick your size.',
    difficulty: 2,
    seed: 6060,
    length: 1300,
    slopes: [[0, 12], [150, 14], [600, 14.5], [1050, 14], [1300, 11]],
    sun: { elev: 30, azim: 142 },
    time: 'Late morning, 3,000 m',
    turbidity: 1.8,
    rayleigh: 0.7,
    fog: 0.00035,
    snowfall: 0,
    halfWidth: 46,
    trees: 0.2,
    style: 'terrace',
  },
  {
    id: 'slope',
    medals: [30000, 70000, 130000],
    name: 'Glacier Slopestyle',
    sub: 'A contest line: rail garden, gap jump, step-down, spine, a tier and a big table.',
    difficulty: 3,
    seed: 7722,
    length: 1500,
    slopes: [[0, 10], [380, 10], [600, 12], [1100, 12.5], [1500, 10]],
    sun: { elev: 52, azim: -20 },
    time: 'High noon, 3,200 m',
    turbidity: 1.6,
    rayleigh: 0.55,
    fog: 0.0003,
    snowfall: 0,
    halfWidth: 42,
    trees: 0.35,
    style: 'slope',
  },
  {
    id: 'pro',
    medals: [30000, 75000, 140000],
    name: 'Pro Line',
    sub: 'Handrails, a step-up, a gap, kinked rails and big tables to a step-down finish.',
    difficulty: 3,
    seed: 4242,
    length: 1550,
    slopes: [[0, 10], [400, 11], [900, 10.5], [1250, 11.5], [1550, 9.5]],
    sun: { elev: 38, azim: -32 },
    time: 'Midday',
    turbidity: 2.2,
    rayleigh: 0.9,
    fog: 0.00045,
    snowfall: 0,
    halfWidth: 40,
    trees: 0.8,
    style: 'pro',
  },
  {
    id: 'bc',
    medals: [20000, 50000, 95000],
    name: 'Pillow Basin',
    sub: 'Off the map: pillow stacks, cliff bands, wind lips and fallen logs in fresh snow.',
    difficulty: 4,
    seed: 9311,
    length: 1600,
    slopes: [[0, 12], [350, 15], [800, 13], [1200, 16], [1600, 12]],
    sun: { elev: 7.5, azim: -78 },
    time: 'Golden hour, light snowfall',
    turbidity: 6.5,
    rayleigh: 2.2,
    fog: 0.0014,
    snowfall: 1,
    halfWidth: 46,
    trees: 1.8,
    style: 'bc',
  },
  {
    id: 'bigair',
    medals: [30000, 70000, 130000],
    name: 'Big Air',
    sub: 'Steep in-run, a gap, a step-down, an XL spine and two mega kickers. Go huge.',
    difficulty: 4,
    seed: 3141,
    length: 1320,
    slopes: [[0, 13], [250, 14], [600, 13.5], [900, 14.5], [1150, 14], [1320, 11]],
    sun: { elev: 24, azim: 48 },
    time: 'Afternoon',
    turbidity: 2.6,
    rayleigh: 1.1,
    fog: 0.0005,
    snowfall: 0,
    halfWidth: 46,
    trees: 0.7,
    style: 'bigair',
  },
];

// --- feature profiles -------------------------------------------------------

// A jump is built as a 1D profile over the base slope, sampled every 10 cm,
// then widened with sloped snow sides. Angles are relative to horizontal; the
// base slope is folded in when the shape is built so lips and landings have
// the angles a park crew would cut.
function buildJump(o, slope) {
  const a = slope * DEG;
  const step = 0.1;
  const pts = [];
  // approach transition: constant-curvature, from riding the base to the lip
  const lipRel = (o.lip + slope) * DEG;
  let I = 0;
  const N = 60;
  for (let i = 0; i < N; i++) I += Math.tan(lipRel * (i + 0.5) / N) / N;
  const Lr = o.h / I;
  const prof = [];
  const push = (u, p) => prof.push([u, p]);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    // integrate tan(phi) for the height at t
    let y = 0;
    for (let k = 0; k < i; k++) y += Math.tan(lipRel * (k + 0.5) / N) * (Lr / N);
    push(t * Lr, y);
  }
  let u = Lr;
  let p = o.h;
  if (o.kind === 'gap') {
    // a knife-edge lip that falls straight away: wind lips, step-downs
    const back = o.back ?? 2.2;
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      push(u + t * back, o.h * (1 - smooth(t)));
    }
    u += back;
    p = 0;
  } else {
    // lip back face onto the table
    const drop = o.lipDrop ?? 0.45;
    const deckH = o.h - drop + (o.deckRise ?? 0);
    for (let i = 1; i <= 8; i++) {
      const t = i / 8;
      push(u + t * 1.2, lerp(o.h, deckH, smooth(t)));
    }
    u += 1.2;
    p = deckH;
    // deck: parallel to the base slope plus an optional tilt
    const deckSlope = Math.tan((o.deckTilt ?? 0) * DEG);
    const D = o.deck;
    // a gap jump has its table dug out between the lip and the knuckle
    const dig = o.gapDepth ?? 0;
    const nD = dig ? 24 : 10;
    for (let i = 1; i <= nD; i++) {
      const t = i / nD;
      const trench = dig ? -dig * Math.pow(Math.sin(Math.PI * t), 0.7) : 0;
      push(u + t * D, p + deckSlope * t * D + trench);
    }
    u += D;
    p += deckSlope * D;
    // knuckle and landing: steeper than the base by (land - slope)
    const landRel = Math.max(4, o.land - slope) * DEG;
    const kn = 3.0;
    let ang = -Math.atan(deckSlope);
    for (let i = 1; i <= 15; i++) {
      const t = i / 15;
      const ph = lerp(ang, landRel, smooth(t));
      p -= Math.tan(ph) * (kn / 15);
      u += kn / 15;
      push(u, p);
    }
    // the landing runs its full length, dug below the base slope if needed,
    // so a rider who overshoots the sweet spot still meets a steep landing
    const run = o.landLen ?? Math.max(4, (p + 0.5) / Math.tan(landRel));
    push(u + run, p - run * Math.tan(landRel));
    u += run;
    p -= run * Math.tan(landRel);
    // run-out: a slope-continuous Hermite curve from the landing back to the
    // base, so riders who overshoot meet a flattening, not a wall
    const m0 = -Math.tan(landRel);
    const ro = Math.max(16, Math.abs(p) * 11);
    const p0 = p;
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const h00 = 2 * t * t * t - 3 * t * t + 1;
      const h10 = t * t * t - 2 * t * t + t;
      push(u + t * ro, h00 * p0 + h10 * ro * m0);
    }
    u += ro;
    p = 0;
  }
  // resample uniformly
  const len = u;
  const n = Math.ceil(len / step) + 1;
  const arr = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const uu = i * step;
    while (j < prof.length - 2 && prof[j + 1][0] < uu) j++;
    const [u0, p0] = prof[j];
    const [u1, p1] = prof[j + 1];
    const t = u1 > u0 ? clamp((uu - u0) / (u1 - u0), 0, 1) : 0;
    arr[i] = lerp(p0, p1, t);
  }
  return { arr, step, len, Lr, lipU: Lr };
}

// --- shared jump presets -----------------------------------------------------

const JUMPS = {
  XS: { h: 0.8, lip: 16, deck: 3, land: 26, landLen: 9, w: 5.5, size: 'S', label: 'Mini kicker' },
  S: { h: 1.25, lip: 20, deck: 5, land: 30, landLen: 13, w: 6, size: 'S', label: 'Small kicker' },
  M: { h: 1.8, lip: 23, deck: 7, land: 32, landLen: 16, w: 7, size: 'M', label: 'Medium kicker' },
  L: { h: 2.5, lip: 25, deck: 10, land: 33, landLen: 20, w: 8, tableW: 13, size: 'L', label: 'Large kicker' },
  XL: { h: 3.3, lip: 28, deck: 14, land: 34, landLen: 25, deckRise: 0.4, w: 9, tableW: 15, size: 'XL', label: 'XL kicker' },
  MEGA: { h: 4.3, lip: 30, deck: 19, land: 36, landLen: 33, deckRise: 0.8, w: 12, tableW: 20, size: 'XXL', label: 'Mega kicker' },
  SPINE_S: { h: 0.75, lip: 15, deck: 0, lipDrop: 0.05, land: 24, landLen: 6, w: 6, size: 'S', label: 'Mini spine' },
  SPINE_M: { h: 1.4, lip: 20, deck: 0, lipDrop: 0.05, land: 30, landLen: 11, w: 9, size: 'M', label: 'Spine' },
  SPINE_L: { h: 2.3, lip: 23, deck: 0, lipDrop: 0.05, land: 34, landLen: 24, w: 10, size: 'L', label: 'Big spine' },
  STEPUP_S: { h: 1.0, lip: 22, deck: 5, deckRise: 0.7, land: 28, landLen: 10, w: 6.5, size: 'S', label: 'Step-up' },
  STEPUP_L: { h: 2.0, lip: 27, deck: 7, deckRise: 1.3, land: 32, landLen: 16, w: 8, tableW: 12, size: 'L', label: 'Step-up' },
  GAP_L: { h: 2.3, lip: 25, deck: 10, gapDepth: 1.9, land: 33, landLen: 20, w: 8, tableW: 13, size: 'L', label: 'Gap jump' },
  GAP_XL: { h: 2.9, lip: 26, deck: 13, gapDepth: 2.4, land: 34, landLen: 23, w: 9, tableW: 15, size: 'XL', label: 'Gap jump' },
  STEPDN_M: { h: 1.6, lip: 21, deck: 6, deckRise: -0.9, land: 30, landLen: 14, w: 7, size: 'M', label: 'Step-down' },
  STEPDN_L: { h: 2.5, lip: 24, deck: 9, deckRise: -1.5, land: 33, landLen: 19, w: 8, tableW: 13, size: 'L', label: 'Step-down' },
};

// --- the course -------------------------------------------------------------

export class Course {
  constructor(def) {
    this.def = def;
    this.noise = new Noise2(def.seed);
    this.noise2 = new Noise2(def.seed * 7 + 3);
    this.rnd = mulberry32(def.seed);
    this.length = def.length;
    this.halfWidth = def.halfWidth;
    this.startS = 0;
    this.finishS = def.length;
    this.feats = [];
    this.rails = [];
    this.trees = [];
    this.rocks = [];
    this.markers = [];
    this.buildBase();
    this.buildFeatures();
    this.indexFeatures();
    this.buildRails();
    this.indexFeatures();
    this.buildProps();
  }

  // --- base slope ---------------------------------------------------------
  slopeAt(s) {
    const sl = this.def.slopes;
    if (s <= sl[0][0]) return s < -40 ? 3 : lerp(3, sl[0][1], sstep(-40, 0, s));
    if (s >= this.finishS + 20) return lerp(sl[sl.length - 1][1], 1.5, sstep(this.finishS + 20, this.finishS + 90, s));
    for (let i = 0; i < sl.length - 1; i++) {
      if (s < sl[i + 1][0]) {
        const t = smooth((s - sl[i][0]) / (sl[i + 1][0] - sl[i][0]));
        return lerp(sl[i][1], sl[i + 1][1], t);
      }
    }
    return sl[sl.length - 1][1];
  }

  buildBase() {
    this.s0 = -400;
    this.s1 = this.finishS + 400;
    const n = this.s1 - this.s0 + 1;
    this.base = new Float32Array(n);
    let y = 0;
    for (let i = 0; i < n; i++) {
      const s = this.s0 + i;
      this.base[i] = y;
      y -= Math.tan(this.slopeAt(s + 0.5) * DEG);
    }
    // put the start gate at y = 0
    const off = this.base[-this.s0];
    for (let i = 0; i < n; i++) this.base[i] -= off;
  }

  baseAt(s) {
    let f = s - this.s0;
    if (f < 0) f = 0;
    const max = this.base.length - 1;
    if (f >= max) return this.base[max] - (f - max) * 0.05;
    const i = Math.floor(f);
    const t = f - i;
    return this.base[i] + (this.base[i + 1] - this.base[i]) * t;
  }

  centerX(s) {
    const k = this.def.style === 'bc' ? 1.35 : 1;
    return k * (22 * Math.sin(s * 0.0029 + 0.7) + 9 * Math.sin(s * 0.0071 + 2.1));
  }

  // derivative of the centre line, for orienting things along the course
  centerDX(s) {
    return (this.centerX(s + 1) - this.centerX(s - 1)) * 0.5;
  }

  // ground type: 0 groomed piste, 1 deep powder
  softness(x, z) {
    const s = -z;
    const v = Math.abs(x - this.centerX(s));
    const w = this.halfWidth;
    const bc = this.def.style === 'bc' ? 0.55 : 0;
    return clamp(bc + sstep(w - 6, w + 8, v), 0, 1);
  }

  // terrain without the park features
  terrain(x, z) {
    const s = -z;
    const c = this.centerX(s);
    const v = x - c;
    const av = Math.abs(v);
    const w = this.halfWidth;
    const N = this.noise;
    let y = this.baseAt(s);
    // the piste is a shallow dish, the sides climb into the trees
    y += 0.0012 * v * v;
    const out = Math.max(0, av - w);
    y += Math.pow(out, 1.3) * 0.05 + out * 0.03;
    // groomer undulation, larger off piste
    const offK = sstep(w - 8, w + 20, av);
    const bc = this.def.style === 'bc';
    const ampPiste = bc ? 0.85 : 0.28;
    y += N.fbm(x * 0.028, s * 0.022, 3) * lerp(ampPiste, 3.2, offK);
    y += this.noise2.n(x * 0.11, s * 0.09) * lerp(bc ? 0.16 : 0.05, 0.45, offK);
    // big ridges far out frame the run
    if (av > w + 30) y += N.ridged(x * 0.006, s * 0.006, 4) * (av - w - 30) * 0.22;
    // start plateau and finish run-out are flattened
    return y;
  }

  // full snow surface height
  H(x, z) {
    let y = this.terrain(x, z);
    const s = -z;
    const b = this.fBuckets[Math.floor((s - this.s0) / 10)];
    if (b) {
      const v = x - this.centerX(s);
      // features never stack: the tallest build-up and the deepest cut win
      let up = 0;
      let dn = 0;
      for (let i = 0; i < b.length; i++) {
        const h = this.featH(this.feats[b[i]], s, v);
        if (h > up) up = h;
        else if (h < dn) dn = h;
      }
      y += up + dn;
    }
    return y;
  }

  normal(x, z, out) {
    const e = 0.12;
    const hx = this.H(x + e, z) - this.H(x - e, z);
    const hz = this.H(x, z + e) - this.H(x, z - e);
    let nx = -hx;
    let ny = 2 * e;
    let nz = -hz;
    const l = Math.hypot(nx, ny, nz);
    out = out || { x: 0, y: 0, z: 0 };
    out.x = nx / l;
    out.y = ny / l;
    out.z = nz / l;
    return out;
  }

  // centre-line height of a feature along its length (jumps, gaps and ramps)
  carvedP(f, u) {
    if (f.type === 'ramp') {
      if (u < 0 || u > f.u1) return 0;
      if (u < f.len) return f.h * smooth(u / f.len);
      return f.h * (1 - smooth(clamp((u - f.len) / 1.2, 0, 1)));
    }
    const pr = f.prof;
    const fi = u / pr.step;
    if (fi < 0 || fi >= pr.arr.length - 1) return 0;
    const i = Math.floor(fi);
    return pr.arr[i] + (pr.arr[i + 1] - pr.arr[i]) * (fi - i);
  }

  // half width of a carved feature: the kicker, then the table behind it
  carvedHW(f, u) {
    if (f.type === 'ramp') return f.w * 0.5;
    const kw = f.w * 0.5;
    if (f.type === 'gap') return kw;
    const lw = f.landW * 0.5;
    return lerp(kw, lw, sstep(f.prof.lipU - 0.1, f.prof.lipU + 0.35, u));
  }

  // how far a carved wall leans out from top to bottom: kickers and tables
  // are cut close to vertical, the low ride-on ramps for rails are bevelled
  carvedSide(f) {
    return f.type === 'ramp' ? 0.45 : 0.12;
  }

  // the snow surface the terrain mesh draws: carved features are drawn as
  // their own solids, so only what is dug into the slope is kept here
  Hrender(x, z) {
    let y = this.terrain(x, z);
    const s = -z;
    const b = this.fBuckets[Math.floor((s - this.s0) / 10)];
    if (b) {
      const v = x - this.centerX(s);
      let up = 0;
      let dn = 0;
      for (let i = 0; i < b.length; i++) {
        const f = this.feats[b[i]];
        const h = this.featH(f, s, v);
        if (h > up && !f.carved) up = h;
        else if (h < dn) dn = h;
      }
      y += up + dn;
    }
    return y;
  }

  featH(f, s, v) {
    const u = s - f.s;
    if (u < f.u0 || u > f.u1) return 0;
    const dv = v - f.v;
    switch (f.type) {
      case 'jump':
      case 'gap': {
        const pr = f.prof;
        const fi = u / pr.step;
        if (fi < 0 || fi >= pr.arr.length - 1) return 0;
        const i = Math.floor(fi);
        const t = fi - i;
        const p = pr.arr[i] + (pr.arr[i + 1] - pr.arr[i]) * t;
        if (p === 0) return 0;
        // width grows from the kicker to the landing
        const kw = f.w * 0.5;
        const lw = f.landW * 0.5;
        let hw, side;
        if (f.carved) {
          // carved by the park crew: a solid block with cut walls. The render
          // mesh in carve.js uses the same outline, so what you see is what
          // you hit.
          hw = this.carvedHW(f, u);
          side = p > 0 ? this.carvedSide(f) : 2 + -p * 3.5;
        } else if (f.tableW) {
          // a square-cut table: the kicker is cut into the front of a block
          // of snow as wide as the landing, and the walls are near vertical
          hw = u < pr.lipU - 0.1 ? kw : lerp(kw, lw, sstep(pr.lipU - 0.1, pr.lipU + 0.7, u));
          // built-up snow has walls; a landing dug below the slope is graded
          // out into a wide bowl so it never reads as a trench
          side = p > 0 ? 0.55 + p * 0.38 : 2 + -p * 3.5;
        } else {
          hw = u < pr.lipU ? kw : lerp(kw, lw, sstep(pr.lipU, pr.lipU + 10, u));
          side = 0.9 + Math.abs(p) * (p > 0 ? 0.95 : 1.5);
        }
        const a = Math.abs(dv);
        if (a <= hw) return p;
        if (a >= hw + side) return 0;
        const k = 1 - (a - hw) / side;
        return p * smooth(k);
      }
      case 'roller': {
        const lw = f.w * 0.5;
        const a = Math.abs(dv);
        const lat = a < lw ? 1 : a > lw + 6 ? 0 : smooth(1 - (a - lw) / 6);
        const ph = u / f.wave;
        const env = sstep(0, 0.5, ph) * sstep(f.count, f.count - 0.5, ph);
        return f.amp * 0.5 * (1 - Math.cos(ph * Math.PI * 2)) * env * lat;
      }
      case 'ramp': {
        // ride-on ramp for a rail or a box
        const hw = f.w * 0.5;
        const a = Math.abs(dv);
        const sd = f.carved ? this.carvedSide(f) : 1.2;
        const lat = a < hw ? 1 : a > hw + sd ? 0 : smooth(1 - (a - hw) / sd);
        return this.carvedP(f, u) * lat;
      }
      case 'mound': {
        // a pillow or a butter mound: a dome of snow
        const d = Math.hypot(u, dv * f.squash) / f.r;
        if (d >= 1) return 0;
        return f.h * smooth(1 - d * d);
      }
      case 'cliff': {
        // the snow builds up over a long approach and falls off a rock band
        const hw = f.w * 0.5;
        const a = Math.abs(dv);
        const lat = a < hw ? 1 : a > hw + 14 ? 0 : smooth(1 - (a - hw) / 14);
        let p;
        if (u < 0) p = f.h * smooth(clamp(1 + u / f.run, 0, 1));
        else p = f.h * (1 - sstep(0, f.face, u));
        // a steep landing apron below the face that rolls back out
        if (u > f.face) {
          const k = u - f.face;
          const A = f.h * 0.75;
          p -= k < 22 ? A * smooth(k / 22) : A * (1 - smooth(clamp((k - 22) / 22, 0, 1)));
        }
        return p * lat;
      }
    }
    return 0;
  }

  // --- placement ------------------------------------------------------------

  addJump(s, v, o) {
    const slope = this.slopeAt(s);
    const prof = buildJump(o, slope);
    const f = {
      type: o.kind === 'gap' ? 'gap' : 'jump',
      s,
      v,
      w: o.w,
      landW: o.tableW || (o.kind === 'gap' ? o.w * 1.3 : o.w * 1.6),
      tableW: o.kind === 'gap' ? 0 : o.tableW || 0,
      prof,
      u0: 0,
      u1: prof.len,
      size: o.size,
      lip: o.lip,
      h: o.h,
      deck: o.deck ?? 0,
      label: o.label,
      clear: o.kind === 'gap' ? 45 : 12,
      // park features are cut by hand; backcountry hits stay natural
      carved: this.def.style !== 'bc',
    };
    if (f.carved && f.type === 'jump' && !f.tableW) f.tableW = f.landW = o.w * 1.5;
    this.feats.push(f);
    return f;
  }

  addRamp(s, v, w, h, len) {
    const f = { type: 'ramp', s, v, w, h, len, u0: 0, u1: len + 1.3, carved: this.def.style !== 'bc' };
    this.feats.push(f);
    return f;
  }

  addRollers(s, v, w, amp, wave, count) {
    const f = { type: 'roller', s, v, w, amp, wave, count, u0: 0, u1: wave * count };
    this.feats.push(f);
    return f;
  }

  // squash < 1 stretches the mound across the slope
  addMound(s, v, r, h, squash = 1) {
    const f = { type: 'mound', s, v, r, h, squash, w: (2 * r) / squash, u0: -r, u1: r, clear: 4 };
    this.feats.push(f);
    return f;
  }

  addCliff(s, v, w, h) {
    const f = { type: 'cliff', s, v, w, h, run: 40, face: 1.4, u0: -40, u1: 47, clear: 10 };
    this.feats.push(f);
    return f;
  }

  // a jib: rail, box or log. The path is given in course coordinates
  // (u along the course from s, v across, r height above the base line).
  // The ride-on ramp under the start is added here too.
  addJib(s, v, kind, shape, len) {
    const pts = [];
    const slope = this.slopeAt(s);
    const t = Math.tan(slope * DEG);
    const startH = kind === 'log' ? 0.55 : 0.58;
    const add = (u, rel) => pts.push([u, rel]);
    // rel = height above the base line at s+u, before the ramp
    switch (shape) {
      case 'flat': // parallel to the slope
        add(0, startH);
        add(len, startH);
        break;
      case 'down': // steeper than the slope; starts higher
        add(0, startH + 0.55);
        add(len, startH + 0.55 - len * Math.tan(5 * DEG));
        break;
      case 'kink': {
        const a = len * 0.32;
        const b = len * 0.36;
        const c = len - a - b;
        const rise = a * t; // flat section rises relative to the slope
        add(0, startH);
        add(a, startH + rise);
        add(a + b, startH + rise - b * (Math.tan((slope + 9) * DEG) - t));
        add(a + b + c, startH + rise - b * (Math.tan((slope + 9) * DEG) - t));
        break;
      }
      case 'rainbow': {
        const n = 14;
        for (let i = 0; i <= n; i++) {
          const k = i / n;
          add(k * len, startH + Math.sin(k * Math.PI) * 0.75);
        }
        break;
      }
      case 'handrail': { // long and steep, like a stair rail
        add(0, startH + 1.1);
        add(len, startH + 1.1 - len * Math.tan(9 * DEG));
        break;
      }
      case 'dkink': { // down, flat, down
        const a = len * 0.33;
        const b = len * 0.34;
        const d = Math.tan((slope + 8) * DEG) - t;
        add(0, startH + 0.9);
        add(a, startH + 0.9 - a * d);
        add(a + b, startH + 0.9 - a * d + b * t);
        add(len, startH + 0.9 - a * d + b * t - (len - a - b) * d);
        break;
      }
      case 'up': { // rises against the slope, then runs flat
        const a = len * 0.4;
        add(0, startH);
        add(a, startH + a * (t + Math.tan(3 * DEG)));
        add(len, startH + a * (t + Math.tan(3 * DEG)));
        break;
      }
      case 'downflat': {
        const a = len * 0.45;
        const d = Math.tan(6 * DEG);
        add(0, startH + 0.75);
        add(a, startH + 0.75 - a * d);
        add(len, startH + 0.75 - a * d);
        break;
      }
      case 'flatdown': {
        const a = len * 0.45;
        const rise = a * t;
        add(0, startH);
        add(a, startH + rise);
        add(len, startH + rise - (len - a) * (Math.tan((slope + 6) * DEG) - t));
        break;
      }
    }
    const rampLen = kind === 'log' ? 2.6 : 3.4;
    const rampH = kind === 'log' ? 0.32 : 0.5;
    const w = kind === 'box' ? 1.5 : kind === 'wide' ? 2.1 : kind === 'tube' ? 1.5 : 1.2;
    const ramp = this.addRamp(s - rampLen, v, w, rampH, rampLen);
    this.feats_pendingJibs = this.feats_pendingJibs || [];
    this.feats_pendingJibs.push({ s, v, kind, shape, pts, len, ramp });
  }

  buildFeatures() {
    const st = this.def.style;
    const R = this.rnd;
    if (st === 'park') this.layoutPark(R);
    else if (st === 'pro') this.layoutPro(R);
    else if (st === 'jib') this.layoutJib(R);
    else if (st === 'slope') this.layoutSlope(R);
    else if (st === 'bigair') this.layoutBigAir(R);
    else if (st === 'terrace') this.layoutTerrace(R);
    else this.layoutBackcountry(R);
  }

  // Lay a line row by row. Each row is a list of items side by side:
  //   ['k', preset, v]            kicker / spine / step-up / gap from JUMPS
  //   ['j', kind, shape, len, v]  rail, box, tube, ledge or log
  //   ['r', v, width, amp, wave, count]  rollers
  //   ['m', v, radius, height, ds]       mound (butter pad or pillow)
  //   ['t', [[size, v], ...]]     a tier of side-by-side kickers
  // `gap` is the flat run between rows.
  runLine(s, rows, R, gap = 34, stop = this.finishS - 70) {
    for (const row of rows) {
      if (s > stop) break;
      let len = 22;
      for (const it of row) {
        const jit = (R() - 0.5) * 1.5;
        switch (it[0]) {
          case 'k': {
            const o = typeof it[1] === 'string' ? JUMPS[it[1]] : it[1];
            // a table's cut wall must never stand in the fall line through
            // the middle: either the feature is centred or it clears it
            let v = it[2] + jit;
            const hw = (o.tableW || o.w * 1.5) / 2;
            if (Math.abs(v) > 0.6 && Math.abs(v) < hw + 2.5) v = Math.abs(v) < hw * 0.6 ? jit * 0.3 : Math.sign(v) * (hw + 2.5);
            const j = this.addJump(s, v, o);
            len = Math.max(len, j.prof.len);
            break;
          }
          case 'j':
            this.addJib(s + 4, it[4] + jit * 0.6, it[1], it[2], it[3]);
            len = Math.max(len, it[3] + 8);
            break;
          case 'r':
            this.addRollers(s, it[1], it[2], it[3], it[4], it[5]);
            len = Math.max(len, it[4] * it[5]);
            break;
          case 'm':
            this.addMound(s + (it[4] || 0) + it[2], it[1] + jit, it[2], it[3], it[5] ?? 1);
            len = Math.max(len, (it[4] || 0) + it[2] * 2);
            break;
          case 't':
            len = Math.max(len, this.addTier(s, it[1], R));
            break;
        }
      }
      s += len + gap + R() * 8;
    }
    return s;
  }

  // green circle: everything is small, wide and forgiving, and it grows
  // slowly from butter mounds to a medium kicker
  layoutPark(R) {
    this.runLine(
      55,
      [
        [['m', -16, 3.2, 0.55], ['m', 0, 3.6, 0.7, 6], ['m', 16, 3.2, 0.55, 12]],
        [['j', 'wide', 'flat', 9, -13], ['r', 3, 10, 0.7, 9, 3], ['j', 'tube', 'flat', 8, 17]],
        [['k', 'XS', 0], ['j', 'box', 'flat', 9, -18], ['m', 18, 3, 0.6]],
        [['k', 'SPINE_S', -10], ['j', 'wide', 'flat', 11, 12]],
        [['j', 'box', 'rainbow', 9, -15], ['k', 'S', 4], ['m', 20, 2.6, 0.5, 4]],
        [['r', -12, 9, 0.85, 9, 4], ['j', 'tube', 'flat', 10, 14]],
        [['k', 'XS', -16], ['k', 'S', 0], ['j', 'wide', 'downflat', 11, 17]],
        [['j', 'box', 'flatdown', 10, -12], ['k', 'STEPUP_S', 12]],
        [['j', 'rail', 'flat', 8, -15], ['j', 'wide', 'flat', 14, 0], ['j', 'tube', 'rainbow', 9, 16]],
        [['m', -14, 3.4, 0.8], ['m', -4, 3, 0.65, 9], ['k', 'S', 13]],
        [['r', 0, 14, 0.9, 10, 5]],
        [['j', 'tube', 'down', 10, -14], ['k', 'SPINE_S', 3], ['j', 'box', 'down', 10, 17]],
        [['k', 'S', -11], ['k', 'M', 11]],
        [['j', 'wide', 'kink', 12, -16], ['j', 'rail', 'flat', 10, 0], ['m', 16, 3.2, 0.7]],
        [['k', 'XS', -15], ['k', 'M', 3], ['j', 'box', 'flat', 11, 19]],
      ],
      R,
      32
    );
  }

  layoutPro(R) {
    this.addJib(60, -12, 'rail', 'kink', 13);
    this.addJib(60, 12, 'box', 'rainbow', 12);
    this.runLine(
      110,
      [
        [['k', 'M', -12], ['k', 'L', 10]],
        [['j', 'rail', 'handrail', 14, -17], ['j', 'tube', 'down', 13, 0], ['j', 'wide', 'dkink', 14, 17]],
        [['k', 'STEPUP_L', 0]],
        [['k', 'GAP_L', -6], ['j', 'box', 'down', 12, 22]],
        [['r', 10, 12, 1.1, 11, 3], ['j', 'rail', 'flat', 18, -16]],
        [['k', 'SPINE_M', 0], ['j', 'tube', 'rainbow', 12, 21]],
        [['k', 'XL', 0]],
        [['j', 'rail', 'dkink', 15, -14], ['j', 'box', 'flatdown', 13, 4], ['j', 'rail', 'up', 10, 20]],
        [['k', 'STEPDN_L', 0]],
        [['k', 'L', -14], ['k', 'XL', 13]],
        [['j', 'wide', 'downflat', 13, -12], ['j', 'rail', 'kink', 15, 12]],
      ],
      R,
      40,
      this.finishS - 140
    );
    // the closer: a step-down gap over the finish flats
    this.addJump(this.finishS - 70, 0, { kind: 'gap', h: 2.4, lip: 24, w: 10, back: 3, size: 'XL', label: 'Step-down' });
  }

  // blue square, under the lights: lanes of jibs that never repeat a row,
  // broken up by a spine, a step-up and a field of mounds
  layoutJib(R) {
    this.runLine(
      65,
      [
        [['j', 'rail', 'flat', 9, -24], ['j', 'tube', 'flat', 10, -8], ['j', 'wide', 'flat', 11, 8], ['j', 'box', 'rainbow', 10, 24]],
        [['j', 'rail', 'down', 11, -15], ['j', 'box', 'kink', 12, 1], ['j', 'tube', 'rainbow', 11, 17]],
        [['k', 'SPINE_S', -13], ['r', 3, 9, 0.8, 8, 3], ['k', 'SPINE_S', 19]],
        [['j', 'rail', 'handrail', 12, -26], ['j', 'wide', 'downflat', 12, -9], ['j', 'rail', 'dkink', 14, 8], ['j', 'tube', 'down', 11, 25]],
        [['j', 'box', 'flatdown', 12, -20], ['k', 'S', 0], ['j', 'rail', 'up', 10, 20]],
        [['j', 'rail', 'kink', 13, -11], ['j', 'box', 'flat', 16, 11]],
        [['m', -18, 2.6, 0.7], ['m', -6, 2.8, 0.8, 7], ['m', 6, 2.6, 0.7, 2], ['m', 18, 2.8, 0.8, 8]],
        [['j', 'tube', 'flatdown', 12, -24], ['j', 'rail', 'rainbow', 11, -8], ['j', 'wide', 'kink', 12, 9], ['j', 'rail', 'down', 13, 26]],
        [['j', 'box', 'down', 11, -20], ['k', 'STEPUP_S', 3]],
        [['j', 'rail', 'dkink', 15, -13], ['j', 'tube', 'kink', 13, 13]],
        [['j', 'wide', 'flat', 14, -20], ['j', 'rail', 'handrail', 13, 0], ['j', 'box', 'rainbow', 11, 20]],
        [['k', 'SPINE_M', 0]],
        [['j', 'rail', 'flatdown', 13, -16], ['j', 'tube', 'up', 10, 0], ['j', 'rail', 'flat', 18, 16]],
        [['j', 'box', 'dkink', 14, -21], ['j', 'wide', 'rainbow', 12, 0], ['j', 'rail', 'kink', 14, 21]],
      ],
      R,
      26,
      this.finishS - 80
    );
  }

  // a contest course: rail section up top, then the jump line
  layoutSlope(R) {
    const rails = [
      [['rail', 'handrail', 13, -18], ['box', 'flat', 12, 0], ['rail', 'dkink', 15, 18]],
      [['rail', 'kink', 14, -18], ['tube', 'down', 12, 0], ['box', 'rainbow', 12, 18]],
      [['wide', 'flatdown', 13, -18], ['rail', 'down', 14, 0], ['rail', 'up', 11, 18]],
    ];
    let s = 70;
    for (const row of rails) {
      let longest = 0;
      for (const [kind, shape, len, v] of row) {
        this.addJib(s, v, kind, shape, len);
        longest = Math.max(longest, len);
      }
      s += longest + 36;
    }
    s += 45;
    const line = [
      // gap jump: the table is dug out, clear it or fall in
      { h: 2.3, lip: 25, deck: 10, gapDepth: 1.9, land: 33, landLen: 20, w: 8, tableW: 13, size: 'L', label: 'Gap jump' },
      // step-down: the landing sits well below the lip
      { h: 2.5, lip: 24, deck: 9, deckRise: -1.5, land: 33, landLen: 19, w: 8, tableW: 13, size: 'L', label: 'Step-down' },
      { h: 1.4, lip: 20, deck: 0, lipDrop: 0.05, land: 30, landLen: 11, w: 9, size: 'M', label: 'Spine' },
      // a tier of three: medium either side of a big one
      'tier',
      { h: 3.2, lip: 28, deck: 15, land: 34, landLen: 25, w: 9, tableW: 15, size: 'XL', label: 'Big table' },
      { h: 2.9, lip: 26, deck: 13, gapDepth: 2.4, land: 34, landLen: 23, w: 9, tableW: 15, size: 'XL', label: 'Gap jump' },
    ];
    for (const o of line) {
      if (s > this.finishS - 150) break;
      if (o === 'tier') {
        s += this.addTier(s, [['M', -14], ['XL', 0], ['M', 14]], R) + 30;
        continue;
      }
      const j = this.addJump(s, (R() - 0.5) * 6, o);
      // a side hit next to the big ones
      if (o.size === 'XL') this.addJib(s + 8, 25, 'box', 'down', 12);
      s += j.prof.len + 36 + R() * 10;
    }
    this.addJump(this.finishS - 70, 0, { kind: 'gap', h: 2.6, lip: 25, w: 12, back: 3, size: 'XL', label: 'Step-down' });
  }

  // double black: every hit is a different kind of big
  layoutBigAir(R) {
    this.addRollers(55, 0, 18, 1.2, 12, 3);
    this.runLine(
      120,
      [
        [['k', 'L', -15], ['j', 'rail', 'handrail', 14, 16]],
        [['k', 'GAP_XL', 0]],
        [['k', 'SPINE_L', -12], ['j', 'tube', 'down', 14, 20]],
        [['k', 'MEGA', 0]],
        [['k', 'STEPDN_L', -14], ['k', 'XL', 14]],
        [['k', 'MEGA', 0]],
      ],
      R,
      48,
      this.finishS - 120
    );
  }

  // kicker sizes for square-cut contest tiers
  static TIER = {
    S: { h: 1.6, lip: 20, deck: 7, land: 32, landLen: 26, w: 6, size: 'S', label: 'Small kicker' },
    M: { h: 2.2, lip: 23, deck: 10, land: 33, landLen: 28, w: 7, size: 'M', label: 'Medium kicker' },
    L: { h: 2.8, lip: 26, deck: 13, land: 34, landLen: 29, w: 8, size: 'L', label: 'Large kicker' },
    XL: { h: 3.4, lip: 28, deck: 15, land: 34, landLen: 27, deckRise: 0.4, w: 9, size: 'XL', label: 'XL kicker' },
    XXL: { h: 4.0, lip: 30, deck: 18, land: 35, landLen: 31, deckRise: 0.7, w: 10, size: 'XXL', label: 'Mega kicker' },
  };

  // one tier of a jump line: kickers side by side whose tables meet, so the
  // tier reads as one terrace of snow with a step between the lanes.
  // Returns the length of the tier along the course.
  addTier(s, lanes, R, gap = 14) {
    let len = 0;
    for (let i = 0; i < lanes.length; i++) {
      const [k, v] = lanes[i];
      // each table reaches halfway to its neighbours
      const l = i > 0 ? Math.abs(v - lanes[i - 1][1]) : Math.abs(lanes[i + 1]?.[1] - v) || gap;
      const r = i < lanes.length - 1 ? Math.abs(lanes[i + 1][1] - v) : l;
      const tableW = Math.min(l, r);
      const o = { ...Course.TIER[k], tableW, tier: true };
      const j = this.addJump(s + (R() - 0.5) * 1.5, v, o);
      len = Math.max(len, j.prof.len);
    }
    return len;
  }

  // blue square: terraces that always offer three sizes, but no two tiers
  // are alike: a jib terrace, spines, a step-up, a gap tier
  layoutTerrace(R) {
    this.addRollers(55, 0, 20, 1.0, 11, 3);
    this.addJib(70, -24, 'wide', 'flat', 11);
    this.addJib(70, 24, 'tube', 'down', 12);
    this.runLine(
      130,
      [
        [['t', [['S', -14], ['M', 0], ['S', 14]]]],
        [['j', 'box', 'flat', 12, -18], ['j', 'rail', 'kink', 13, 0], ['j', 'wide', 'downflat', 12, 18]],
        [['k', 'SPINE_S', -16], ['k', 'SPINE_M', 0], ['k', 'STEPUP_S', 16]],
        [['t', [['M', -15], ['L', 0], ['S', 15]]]],
        [['k', 'GAP_L', 0], ['j', 'tube', 'flat', 12, -24], ['j', 'rail', 'down', 12, 24]],
        [['t', [['S', -16], ['M', 0], ['L', 16]]]],
        [['k', 'STEPDN_M', -14], ['k', 'STEPDN_L', 12]],
        [['t', [['M', -16], ['XL', 0], ['M', 16]]]],
      ],
      R,
      40,
      this.finishS - 170
    );
  }

  // double black, off the map: a hand-picked sequence of natural terrain
  layoutBackcountry(R) {
    const lip = (h, w, label = 'Wind lip') => ({ kind: 'gap', h, lip: 21 + R() * 5, w, back: 2.6, size: h > 1.7 ? 'L' : 'M', label });
    // a stack of pillows stepping down the fall line, offset side to side
    const pillows = (s, v, n) => {
      for (let i = 0; i < n; i++) {
        const r = 3.2 + R() * 1.8;
        this.addMound(s + i * 9.5, v + (i % 2 ? 4 : -4) + (R() - 0.5) * 3, r, 1.5 + R() * 1.1, 0.85 + R() * 0.3);
      }
      return n * 9.5 + 8;
    };
    let s = 100;
    const seq = [
      () => { this.addJump(s, -6, lip(1.3, 12)); return 75; },
      () => pillows(s, 12, 4) + 40,
      () => { this.addCliff(s, -10, 16, 2.6); this.addJib(s + 46, 12, 'log', 'flat', 9); return 100; },
      () => { this.addRollers(s, 0, 16, 1.6, 12, 4); this.addJump(s + 58, 8, lip(1.8, 8, 'Natural kicker')); return 120; },
      () => pillows(s, -14, 5) + 30,
      () => { this.addJib(s, 6, 'log', 'down', 9); this.addJib(s + 24, -8, 'log', 'flat', 8); return 60; },
      () => { this.addCliff(s, 8, 22, 3.8); return 95; },
      () => { const a = pillows(s, 16, 3); pillows(s + 6, -12, 3); return a + 34; },
      () => { this.addJump(s, 0, lip(2.0, 14)); return 85; },
      () => { this.addCliff(s, -12, 18, 4.6); this.addJib(s + 52, 14, 'log', 'flat', 8); return 110; },
      () => pillows(s, 2, 6) + 30,
      () => { this.addRollers(s, -6, 14, 1.4, 11, 3); this.addJump(s + 50, -6, lip(1.5, 10)); return 100; },
    ];
    for (const f of seq) {
      if (s > this.finishS - 90) break;
      s += f() + R() * 25;
    }
  }

  indexFeatures() {
    const nb = Math.ceil((this.s1 - this.s0) / 10) + 2;
    this.fBuckets = new Array(nb);
    this.feats.forEach((f, i) => {
      const a = Math.floor((f.s + f.u0 - this.s0) / 10);
      const b = Math.floor((f.s + f.u1 - this.s0) / 10);
      for (let k = Math.max(0, a); k <= Math.min(nb - 1, b); k++) {
        (this.fBuckets[k] = this.fBuckets[k] || []).push(i);
      }
    });
  }

  // world position of course coordinates
  toWorld(s, v, y) {
    return { x: this.centerX(s) + v, y, z: -s };
  }

  buildRails() {
    for (const j of this.feats_pendingJibs || []) {
      const rel0 = j.pts[0][1];
      const base0 = this.baseAt(j.s);
      const groundAt = (s) => this.H(this.centerX(s) + j.v, -s);
      // the bar starts just above the top of its ride-on ramp, then follows
      // its designed shape relative to the slope
      const start = groundAt(j.s - 0.05) + 0.05;
      const P = j.pts.map(([u, rel]) => ({ s: j.s + u, top: start + (this.baseAt(j.s + u) - base0) + (rel - rel0) }));
      // it must clear the snow everywhere along it; if a bump is in the way,
      // the whole thing and its ramp go up together
      let lift = 0;
      for (let i = 0; i < P.length - 1; i++) {
        for (let k = 0; k <= 10; k++) {
          const t = k / 10;
          const s = lerp(P[i].s, P[i + 1].s, t);
          if (s < j.s + 1.4) continue;
          const top = lerp(P[i].top, P[i + 1].top, t);
          const need = groundAt(s) + 0.3 - top;
          if (need > lift) lift = need;
        }
      }
      if (lift > 0 && j.ramp) {
        // a taller ramp gets longer so it stays a ride-on, not a launcher
        const R = j.ramp;
        R.h += lift;
        const top = R.s + R.len;
        R.len = Math.max(R.len, R.h * 5.5);
        R.s = top - R.len;
        R.u1 = R.len + 1.3;
      }
      const pts = P.map((q) => this.toWorld(q.s, j.v, q.top + lift));
      // segment table
      const segs = [];
      let acc = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const L = Math.hypot(dx, dy, dz);
        segs.push({ a, b, L, d: { x: dx / L, y: dy / L, z: dz / L }, s0: acc });
        acc += L;
      }
      const halfW = { box: 0.24, log: 0.17, tube: 0.2, wide: 0.45 }[j.kind] ?? 0.03;
      this.rails.push({ kind: j.kind, shape: j.shape, pts, segs, len: acc, halfW, s0: j.s, s1: j.s + j.len, v: j.v, ramp: j.ramp });
    }
  }

  // point on a rail at distance d from its start
  railPoint(r, d, out) {
    out = out || { x: 0, y: 0, z: 0 };
    let sg = r.segs[r.segs.length - 1];
    for (const g of r.segs) {
      if (d <= g.s0 + g.L) {
        sg = g;
        break;
      }
    }
    const t = clamp(d - sg.s0, 0, sg.L);
    out.x = sg.a.x + sg.d.x * t;
    out.y = sg.a.y + sg.d.y * t;
    out.z = sg.a.z + sg.d.z * t;
    out.seg = sg;
    return out;
  }

  // keep props away from anything you can ride
  clearOfFeatures(s, v, pad) {
    for (const f of this.feats) {
      if (s > f.s + f.u0 - pad && s < f.s + f.u1 + (f.clear || 0) + pad) {
        const w = (f.landW || f.w || 10) * 0.5 + 6 + pad;
        if (Math.abs(v - f.v) < w) return false;
      }
    }
    for (const r of this.rails) {
      if (s > r.s0 - 36 - pad && s < r.s1 + 8 + pad && Math.abs(v - r.v) < 4 + pad) return false; // long approach lane
    }
    return true;
  }

  buildProps() {
    const R = mulberry32(this.def.seed + 99);
    const w = this.halfWidth;
    const dens = this.def.trees;
    const bc = this.def.style === 'bc';
    const N = this.noise2;
    for (let s = -260; s < this.finishS + 300; s += 3.2) {
      for (let v = -230; v <= 230; v += 3.2) {
        const av = Math.abs(v);
        const jv = v + (R() - 0.5) * 3.2;
        const js = s + (R() - 0.5) * 3.2;
        let p;
        if (av < w - 2) {
          // inside the run: only in the backcountry, and never on a line
          if (!bc || av < 7) continue;
          p = 0.012 * dens;
          if (!this.clearOfFeatures(js, jv, 10)) continue;
        } else {
          const edge = sstep(w - 2, w + 18, av);
          p = (0.035 + 0.12 * edge) * dens;
        }
        // clumped stands with clearings
        const cl = clamp(N.fbm(js * 0.018, jv * 0.018, 3) * 1.6 + 0.55, 0, 1.4);
        if (R() > p * cl * cl * 1.6) continue;
        if (js > -30 && js < 30 && av < w + 8) continue; // start area
        if (js > this.finishS - 30 && av < w + 20) continue; // finish arena
        const x = this.centerX(js) + jv;
        const z = -js;
        const y = this.H(x, z);
        const sc = R.range(0.7, 1.45) * (av < w + 10 ? 0.9 : 1.08);
        this.trees.push({ x, y, z, s: sc, r: R() * Math.PI * 2, k: Math.floor(R() * 3), radius: 0.55 * sc, snow: R() });
      }
      // boulders
      if (R() < (bc ? 0.42 : 0.2)) {
        const side = R() < 0.5 ? -1 : 1;
        const v = side * (w + R.range(-2, 60));
        if (bc || Math.abs(v) > w - 3) {
          const x = this.centerX(s) + v;
          const z = -s;
          if (this.clearOfFeatures(s, v, 6)) {
            const sc = R.range(0.6, 2.6);
            this.rocks.push({ x, y: this.H(x, z), z, s: sc, r: R() * 6.28, radius: 0.95 * sc, k: Math.floor(R() * 4) });
          }
        }
      }
    }
    // rock bands on cliff faces
    for (const f of this.feats) {
      if (f.type !== 'cliff') continue;
      for (let dv = -f.w * 0.5 - 2; dv <= f.w * 0.5 + 2; dv += 1.7) {
        const s = f.s + 0.8 + R() * 0.6;
        const v = f.v + dv;
        const x = this.centerX(s) + v;
        const y = this.H(x, -s);
        this.rocks.push({ x, y: y + f.h * 0.35, z: -s, s: f.h * 0.42 + R() * 0.5, r: R() * 6.28, radius: 0, k: Math.floor(R() * 4), face: true });
      }
    }
    // spatial buckets for collisions, every 8 m of s
    this.propBuckets = new Map();
    const add = (o, kind) => {
      const k = Math.floor(-o.z / 8);
      for (let d = -1; d <= 1; d++) {
        const key = k + d;
        if (!this.propBuckets.has(key)) this.propBuckets.set(key, []);
        this.propBuckets.get(key).push({ o, kind });
      }
    };
    this.trees.forEach((t) => add(t, 'tree'));
    this.rocks.forEach((r) => r.radius > 0 && add(r, 'rock'));
  }

  propsNear(z) {
    return this.propBuckets.get(Math.floor(-z / 8)) || [];
  }
}
