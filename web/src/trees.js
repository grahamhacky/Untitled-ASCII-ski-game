// Snow-laden spruce. Each tree is built the way a tree artist builds one for a
// game: a dark core, then whorls of branch cards textured with procedurally
// drawn fronds (a stem, side shoots and thousands of needles), curtains of
// hanging branchlets under the lower boughs, and clumps of snow resting on top
// of the branches. Cards are cut out with alpha-to-coverage when multisampling
// is on, and shaded with normals bent away from the trunk so the crown reads
// as a soft volume, with light glowing through the needles against the sun.
//
// Two levels of detail: the full tree near the camera, and a lighter one with
// fewer, larger cards for the forest further away.

import * as THREE from 'three';
import { mulberry32, clamp, lerp } from './util.js';
import { barkNormal } from './snow.js';

const ATLAS = 1024;
const CELL = ATLAS / 2;
const SOLID = [1 - 36 / ATLAS, 36 / ATLAS];

// --- textures -----------------------------------------------------------------

let atlasTex = null;

function needleColor(R, light) {
  const k = 0.75 + R() * 0.5;
  const r = (24 + R() * 16) * k * light;
  const g = (44 + R() * 26) * k * light;
  const b = (32 + R() * 14) * k * light;
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

// a flat spray of shoots, attached at the left edge and reaching right
function drawFrond(ctx, ox, oy, seed) {
  const R = mulberry32(seed);
  const cy = oy + CELL / 2;
  ctx.lineCap = 'round';
  const stem = (t) => [ox + 8 + t * (CELL - 20), cy + Math.sin(t * 5 + seed) * 6 * t];
  // side shoots
  const shoots = [];
  for (let t = 0.04; t < 0.96; t += 0.045 + R() * 0.02) {
    for (const side of [-1, 1]) {
      const len = (CELL * 0.48) * Math.pow(1 - t, 0.55) * (0.75 + R() * 0.35) + 14;
      const ang = side * (0.75 + R() * 0.3);
      shoots.push([t, len, ang]);
    }
  }
  // needles first in a dark under-layer, then lighter ones on top
  for (const pass of [0, 1]) {
    for (const [t, len, ang] of shoots) {
      const [sx, sy] = stem(t);
      const dx = Math.cos(ang * 0.8), dy = Math.sin(ang);
      const nx = dx / Math.hypot(dx, dy), ny = dy / Math.hypot(dx, dy);
      const steps = Math.max(4, Math.floor(len / 3.2));
      for (let i = 0; i < steps; i++) {
        const u = i / steps;
        // shoots curl slightly toward the tip of the branch
        const px = sx + nx * len * u + u * u * 10;
        const py = sy + ny * len * u;
        for (const sd of [-1, 1]) {
          const a = Math.atan2(ny, nx) + sd * (0.9 + R() * 0.35) - 0.25;
          const nl = (pass ? 8 : 11) + R() * 5 - u * 3;
          ctx.strokeStyle = needleColor(R, pass ? 1.25 : 0.7);
          ctx.lineWidth = pass ? 1.6 : 2.4;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.cos(a) * nl, py + Math.sin(a) * nl);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = 'rgb(52,40,30)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + nx * len, sy + ny * len);
      ctx.stroke();
    }
  }
  // the main stem
  ctx.strokeStyle = 'rgb(58,44,32)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let t = 0; t <= 1; t += 0.05) {
    const [x, y] = stem(t);
    if (t === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

// clumps of snow resting along a branch
function drawSnow(ctx, ox, oy, seed, amount) {
  const R = mulberry32(seed);
  const cy = oy + CELL / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, CELL, CELL);
  ctx.clip();
  // snow settles only where there are needles to hold it
  ctx.globalCompositeOperation = 'source-atop';
  const n = Math.round(420 * amount);
  for (let i = 0; i < n; i++) {
    const t = Math.pow(R(), 0.7);
    const x = ox + 10 + t * (CELL - 30);
    const spread = (1 - t * 0.7) * CELL * 0.26;
    const y = cy + (R() + R() - 1) * spread;
    const r = (4 + R() * 13) * (1 - t * 0.45);
    const g = ctx.createRadialGradient(x - r * 0.2, y - r * 0.35, r * 0.1, x, y, r);
    const l = 236 + R() * 16;
    g.addColorStop(0, `rgba(${l},${l + 2},${l + 4},1)`);
    g.addColorStop(0.7, `rgba(${l - 14},${l - 8},${l},0.95)`);
    g.addColorStop(1, `rgba(${l - 30},${l - 20},${l - 6},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, r * (1.3 + R() * 0.7), r, (R() - 0.5) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // a few lumps piled on the stem itself, standing proud of the needles
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 26 * amount; i++) {
    const t = R() * 0.85;
    const x = ox + 16 + t * (CELL - 40);
    const y = cy + (R() - 0.5) * 18;
    const r = (6 + R() * 9) * (1 - t * 0.4);
    ctx.fillStyle = `rgba(${240 + R() * 12},${244 + R() * 10},250,1)`;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.5, r, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// a curtain of branchlets hanging from a bough along the top edge
function drawCurtain(ctx, ox, oy, seed) {
  const R = mulberry32(seed);
  ctx.lineCap = 'round';
  for (let x = ox + 10; x < ox + CELL - 10; x += 7 + R() * 7) {
    const len = CELL * (0.45 + R() * 0.5);
    const sway = (R() - 0.5) * 30;
    const steps = Math.floor(len / 3.4);
    for (let i = 0; i < steps; i++) {
      const u = i / steps;
      const px = x + sway * u * u;
      const py = oy + 6 + len * u;
      for (const sd of [-1, 1]) {
        const a = Math.PI / 2 + sd * (1.0 + R() * 0.4);
        const nl = 7 + R() * 5;
        ctx.strokeStyle = needleColor(R, 0.8 + R() * 0.5);
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a) * nl, py + Math.sin(a) * nl);
        ctx.stroke();
      }
    }
  }
  ctx.strokeStyle = 'rgb(56,42,30)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(ox + 4, oy + 6);
  ctx.lineTo(ox + CELL - 4, oy + 8);
  ctx.stroke();
}

const CUT = 0.42;

function dilate(d, size, passes) {
  for (let pass = 0; pass < passes; pass++) {
    const src = new Uint8ClampedArray(d);
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const i = (y * size + x) * 4;
        if (src[i + 3] > 8) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (const o of [-4, 4, -size * 4, size * 4]) {
          if (src[i + o + 3] > 8) {
            r += src[i + o];
            g += src[i + o + 1];
            b += src[i + o + 2];
            n++;
          }
        }
        if (n) {
          d[i] = r / n;
          d[i + 1] = g / n;
          d[i + 2] = b / n;
          d[i + 3] = 9;
        }
      }
    }
  }
  // the marker alpha only guided the passes; filled texels are transparent
  for (let i = 3; i < d.length; i += 4) if (d[i] === 9) d[i] = 0;
  return d;
}

function downsample(d, size) {
  const h = size >> 1;
  const o = new Uint8ClampedArray(h * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < h; x++) {
      let r = 0, g = 0, b = 0, a = 0, ur = 0, ug = 0, ub = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = ((y * 2 + dy) * size + x * 2 + dx) * 4;
        const al = d[i + 3];
        r += d[i] * al;
        g += d[i + 1] * al;
        b += d[i + 2] * al;
        a += al;
        ur += d[i];
        ug += d[i + 1];
        ub += d[i + 2];
      }
      const j = (y * h + x) * 4;
      if (a > 0) {
        o[j] = r / a;
        o[j + 1] = g / a;
        o[j + 2] = b / a;
      } else {
        o[j] = ur / 4;
        o[j + 1] = ug / 4;
        o[j + 2] = ub / 4;
      }
      o[j + 3] = a / 4;
    }
  }
  return o;
}

function quadCoverage(d, size, scale = [1, 1, 1, 1]) {
  const h = size >> 1;
  const cov = [0, 0, 0, 0];
  const cut = CUT * 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const q = (y < h ? 0 : 2) + (x < h ? 0 : 1);
      if (d[(y * size + x) * 4 + 3] * scale[q] > cut) cov[q]++;
    }
  }
  return cov.map((c) => c / (h * h));
}

function preserveCoverage(d, size, target) {
  const scale = [1, 1, 1, 1];
  for (let q = 0; q < 4; q++) {
    let lo = 0.5, hi = 6;
    for (let it = 0; it < 14; it++) {
      const mid = (lo + hi) / 2;
      const s = [1, 1, 1, 1];
      s[q] = mid;
      if (quadCoverage(d, size, s)[q] < target[q]) lo = mid;
      else hi = mid;
    }
    scale[q] = (lo + hi) / 2;
  }
  const h = size >> 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const q = (y < h ? 0 : 2) + (x < h ? 0 : 1);
      const i = (y * size + x) * 4 + 3;
      d[i] = Math.min(255, d[i] * scale[q]);
    }
  }
}

// quadrants: 0 bare frond, 1 frond with some snow, 2 laden frond, 3 hanging curtain
function atlas() {
  if (atlasTex) return atlasTex;
  const c = document.createElement('canvas');
  c.width = c.height = ATLAS;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, ATLAS, ATLAS);
  drawFrond(ctx, 0, 0, 3);
  drawFrond(ctx, CELL, 0, 8);
  drawSnow(ctx, CELL, 0, 5, 0.45);
  drawFrond(ctx, 0, CELL, 21);
  drawSnow(ctx, 0, CELL, 9, 1);
  drawCurtain(ctx, CELL, CELL, 13);
  // a solid patch for the core and trunk, which share the material
  ctx.fillStyle = 'rgb(150,150,150)';
  ctx.fillRect(ATLAS - 72, ATLAS - 72, 72, 72);
  const img = ctx.getImageData(0, 0, ATLAS, ATLAS);
  const level0 = dilate(new Uint8ClampedArray(img.data), ATLAS, 6);
  // the mip chain is built here rather than by the GPU: colour is averaged by
  // alpha so cut-outs never pick up dark fringes, and alpha is rescaled per
  // quadrant so each level covers as much as the full-size image does. With
  // plain mipmaps alpha-tested foliage thins out and dissolves with distance.
  const mips = [new ImageData(level0, ATLAS, ATLAS)];
  const target = quadCoverage(level0, ATLAS);
  let cur = level0;
  for (let size = ATLAS; size > 1; ) {
    const half = size >> 1;
    const next = downsample(cur, size);
    if (half >= 2) preserveCoverage(next, half, target);
    mips.push(new ImageData(next, half, half));
    cur = next;
    size = half;
  }
  const t = new THREE.Texture(c);
  t.mipmaps = mips;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  atlasTex = t;
  return t;
}

// uv rectangle of a quadrant (canvas y runs down, uv v runs up)
function quad(q) {
  const u0 = (q % 2) * 0.5;
  const v0 = q < 2 ? 0.5 : 0;
  return [u0 + 0.004, v0 + 0.004, u0 + 0.496, v0 + 0.496];
}

// --- geometry -------------------------------------------------------------------

class Builder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.uv = [];
    this.idx = [];
  }
  vert(p, n, c, u, v) {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.col.push(c[0], c[1], c[2]);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }
  // a strip of quads between two rows of points
  strip(rowsA, rowsB, normals, cols, uvA, uvB) {
    const base = this.pos.length / 3;
    for (let i = 0; i < rowsA.length; i++) {
      this.vert(rowsA[i], normals[i], cols[i], uvA[i][0], uvA[i][1]);
      this.vert(rowsB[i], normals[i], cols[i], uvB[i][0], uvB[i][1]);
    }
    for (let i = 0; i < rowsA.length - 1; i++) {
      const a = base + i * 2;
      this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const UP = new THREE.Vector3(0, 1, 0);

function spruce(seed, o) {
  const R = mulberry32(seed);
  const B = new Builder();
  const H = o.height;
  const base = H * 0.1;
  const whorlStep = o.step * (H / 9);
  // crown radius at a height
  const reach = (y) => o.radius * Math.pow(clamp(1 - (y - base) / (H - base), 0, 1), 0.92);

  // dark core so the crown is never see-through, rough and lumpy
  {
    const rings = o.coreRings ?? 7, segs = o.coreSegs ?? 9;
    const rows = [];
    for (let r = 0; r <= rings; r++) {
      const k = r / rings;
      const y = lerp(base * 0.6, H * 0.97, k);
      const rr = reach(y) * 0.5 + 0.06;
      const row = [];
      for (let s = 0; s <= segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const j = 1 + (R() - 0.5) * 0.3;
        row.push(new THREE.Vector3(Math.cos(a) * rr * j, y + (R() - 0.5) * 0.2, Math.sin(a) * rr * j));
      }
      rows.push(row);
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const p = [rows[r][s], rows[r][s + 1], rows[r + 1][s + 1], rows[r + 1][s]];
        const b = B.pos.length / 3;
        for (const q of p) {
          const n = new THREE.Vector3(q.x, 0.4 * Math.max(0.3, reach(q.y)), q.z).normalize();
          const dk = lerp(0.6, 1, r / rings);
          B.vert(q, n, [0.05 * dk, 0.085 * dk, 0.06 * dk], SOLID[0], SOLID[1]);
        }
        B.idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
      }
    }
  }
  // trunk
  {
    const segs = 7;
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * Math.PI * 2, a1 = ((s + 1) / segs) * Math.PI * 2;
      const r0 = 0.17 * (H / 9), r1 = 0.05;
      const b = B.pos.length / 3;
      const ps = [
        new THREE.Vector3(Math.cos(a0) * r0, -0.6, Math.sin(a0) * r0),
        new THREE.Vector3(Math.cos(a1) * r0, -0.6, Math.sin(a1) * r0),
        new THREE.Vector3(Math.cos(a1) * r1, H * 0.7, Math.sin(a1) * r1),
        new THREE.Vector3(Math.cos(a0) * r1, H * 0.7, Math.sin(a0) * r1),
      ];
      for (const q of ps) B.vert(q, new THREE.Vector3(q.x, 0.1, q.z).normalize(), [0.3, 0.21, 0.15], SOLID[0], SOLID[1]);
      B.idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    }
  }

  const fr = [quad(0), quad(1), quad(2)];
  // bare, dusted or laden, by how much snow the tree holds and how high
  const pick = (h) => {
    const r = R() * (0.6 + h * 0.4);
    return r < o.snow * 0.45 ? fr[2] : r < o.snow * 0.9 ? fr[1] : fr[0];
  };
  const curQ = quad(3);
  let a0 = R() * Math.PI * 2;
  const tmp = new THREE.Vector3();
  for (let y = base; y < H - 0.5; y += whorlStep * (0.85 + R() * 0.3)) {
    const h = (y - base) / (H - base);
    const L = reach(y) + 0.25;
    const n = Math.max(3, Math.round(o.branches * (1 - h * 0.35)));
    a0 += 2.4;
    for (let b = 0; b < n; b++) {
      const a = a0 + (b / n) * Math.PI * 2 + (R() - 0.5) * 0.6;
      const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const len = L * (0.85 + R() * 0.3);
      // low boughs sag and turn up at the tip, high ones reach upward
      const sag = lerp(0.42, 0.05, h) * len;
      const lift = lerp(0.12, 0.35, h) * len;
      const roll = (R() - 0.5) * 0.7;
      const side = new THREE.Vector3().crossVectors(d, UP).normalize();
      side.applyAxisAngle(d, roll);
      const width = len * o.width;
      const segs = o.segs;
      const out = new THREE.Vector3(d.x, 0.45, d.z).normalize();
      const center = (t) =>
        new THREE.Vector3(d.x * len * t, y + lift * t - sag * t * t + sag * 0.6 * Math.pow(t, 4) * (1 - h), d.z * len * t);
      // the branch card
      {
        const q = pick(h);
        const A = [], Bv = [], N = [], C = [], UA = [], UB = [];
        for (let i = 0; i <= segs; i++) {
          const t = i / segs;
          const c = center(t);
          const w = width * (0.55 + 0.45 * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5));
          A.push(c.clone().addScaledVector(side, -w * 0.5));
          Bv.push(c.clone().addScaledVector(side, w * 0.5));
          const cn = tmp.crossVectors(side, d).normalize();
          if (cn.y < 0) cn.negate();
          N.push(cn.clone().multiplyScalar(0.4).add(out).normalize());
          // shadowed toward the trunk and in the lower crown
          const ao = lerp(0.45, 1.05, Math.pow(t, 0.7)) * lerp(0.72, 1.0, h);
          C.push([ao, ao, ao]);
          const u = lerp(q[0], q[2], t);
          UA.push([u, q[1]]);
          UB.push([u, q[3]]);
        }
        B.strip(A, Bv, N, C, UA, UB);
      }
      // a second spray crossing the first gives the bough depth from the side
      if (o.cross) {
        const q = fr[(R() * 2) | 0];
        const side2 = side.clone().applyAxisAngle(d, 1.35 + (R() - 0.5) * 0.4);
        const A = [], Bv = [], N = [], C = [], UA = [], UB = [];
        for (let i = 0; i <= segs; i++) {
          const t = i / segs;
          const c = center(t);
          const w = width * 0.6 * (0.55 + 0.45 * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5));
          A.push(c.clone().addScaledVector(side2, -w * 0.5));
          Bv.push(c.clone().addScaledVector(side2, w * 0.5));
          N.push(out.clone());
          const ao = lerp(0.4, 0.95, Math.pow(t, 0.7)) * lerp(0.7, 1.0, h);
          C.push([ao, ao, ao]);
          const u = lerp(q[0], q[2], t);
          UA.push([u, q[1]]);
          UB.push([u, q[3]]);
        }
        B.strip(A, Bv, N, C, UA, UB);
      }
      // a curtain of branchlets hanging below the lower boughs
      if (o.curtain && h < 0.75 && R() < 0.85) {
        const A = [], Bv = [], N = [], C = [], UA = [], UB = [];
        const hang = len * lerp(0.42, 0.2, h);
        const cs = Math.max(2, segs - 1);
        for (let i = 0; i <= cs; i++) {
          const t = lerp(0.18, 0.95, i / cs);
          const c = center(t);
          c.y -= 0.03;
          A.push(c.clone());
          Bv.push(c.clone().add(new THREE.Vector3(d.x * 0.08, -hang, d.z * 0.08)));
          N.push(out.clone());
          const ao = lerp(0.3, 0.6, t) * lerp(0.7, 1, h);
          C.push([ao, ao, ao]);
          const u = lerp(curQ[0], curQ[2], i / cs);
          UA.push([u, curQ[3]]);
          UB.push([u, curQ[1]]);
        }
        B.strip(A, Bv, N, C, UA, UB);
      }
    }
  }
  // the leader at the very top: two crossed cards standing up
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI * 0.5 + 0.3;
    const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const q = fr[k];
    const A = [], Bv = [], N = [], C = [], UA = [], UB = [];
    for (let i = 0; i <= 2; i++) {
      const t = i / 2;
      const c = new THREE.Vector3(0, H - 1.1 + t * 1.3, 0);
      const w = 0.55 * (1 - t * 0.7);
      A.push(c.clone().addScaledVector(side, -w * 0.5));
      Bv.push(c.clone().addScaledVector(side, w * 0.5));
      N.push(new THREE.Vector3(side.z, 0.6, -side.x).normalize());
      C.push([1, 1, 1]);
      const u = lerp(q[0], q[2], t);
      UA.push([u, q[1]]);
      UB.push([u, q[3]]);
    }
    B.strip(A, Bv, N, C, UA, UB);
  }
  return B.geometry();
}

// --- material -------------------------------------------------------------------

let foliageMat = null;
let foliageDepth = null;

function materials(msaa) {
  const map = atlas();
  if (!foliageMat || foliageMat.alphaToCoverage !== !!msaa) {
    const m = new THREE.MeshStandardMaterial({
      map,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0,
      side: THREE.DoubleSide,
      alphaTest: CUT,
      alphaToCoverage: !!msaa,
    });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader
        // keep the bent normals on both faces of a card
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;'))
        // sunlight glowing through the needles when looking toward the sun
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
// needles are matte and tiny: no glassy sheen when a card is seen edge-on
reflectedLight.directSpecular *= 0.25;
reflectedLight.indirectSpecular *= 0.12;
#if NUM_DIR_LIGHTS > 0
{
  vec3 Ld = directionalLights[0].direction;
  float back = pow(max(dot(-geometryViewDir, Ld), 0.0), 4.0);
  float green = 1.0 - smoothstep(0.35, 0.6, diffuseColor.r);
  reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.7, 1.0, 0.45) * directionalLights[0].color * back * 0.45 * green;
}
#endif`
        );
    };
    m.customProgramCacheKey = () => 'senje-spruce-v2';
    foliageMat = m;
    foliageDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5, side: THREE.DoubleSide });
  }
  return { mat: foliageMat, depth: foliageDepth };
}

// variants: [hi, lo, far] geometries
export function sprucePairs(quality) {
  const hiB = quality.treeTiers >= 7 ? 6 : 5;
  const defs = [
    { seed: 11, height: 9, radius: 2.3, snow: 0.85 },
    { seed: 23, height: 11.5, radius: 2.55, snow: 0.55 },
    { seed: 37, height: 7.5, radius: 2.05, snow: 0.95 },
  ];
  return defs.map((d) => [
    spruce(d.seed, { ...d, step: 0.42, branches: hiB, width: 0.72, segs: 3, curtain: true, cross: true }),
    spruce(d.seed, { ...d, step: 0.85, branches: 4, width: 0.95, segs: 2, curtain: false, cross: true, coreRings: 5, coreSegs: 7 }),
    spruce(d.seed, { ...d, step: 1.6, branches: 3, width: 1.2, segs: 1, curtain: false, coreRings: 3, coreSegs: 6 }),
  ]);
}

export function spruceMaterials(quality) {
  return materials(quality.msaa);
}

export function trunkBark() {
  return barkNormal();
}
