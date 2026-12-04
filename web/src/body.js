// The rider's body: one skinned figure in full freeski kit, built at start-up
// from sculpted cross-sections and driven by the same joints the animation
// and the crash ragdoll already solve.
//
// Every garment is lofted along a chain of rest-pose joints. Each ring of the
// loft is a superellipse with its own width and depth, plus folds: stacking at
// the ankles, bunching behind the knees and inside the elbows, a gathered hem.
// Skin weights blend smoothly across each joint, so knees and elbows bend
// instead of hinging between separate pieces. Pants, jacket and sleeves carry
// a "looseness" attribute that the cloth shader uses to billow and ripple the
// fabric in the airflow: baggy pants flap harder the faster you go.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fabricNormal } from './snow.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

// piecewise-linear lookup in a table of [key, ...values]
function table(rows, k) {
  if (k <= rows[0][0]) return rows[0].slice(1);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i];
    const b = rows[i + 1];
    if (k <= b[0]) {
      const t = (k - a[0]) / (b[0] - a[0]);
      const s = t * t * (3 - 2 * t);
      return a.slice(1).map((v, j) => v + (b[j + 1] - v) * s);
    }
  }
  return rows[rows.length - 1].slice(1);
}

// --- rest pose and bones -------------------------------------------------------

export function restJoints(J) {
  const r = [];
  r[J.pelvis] = V(0, 0.98, 0);
  r[J.chest] = V(0, 1.34, 0);
  r[J.neck] = V(0, 1.48, 0);
  r[J.head] = V(0, 1.62, 0);
  r[J.shL] = V(0.2, 1.36, 0);
  r[J.elL] = V(0.27, 1.0795, 0);
  r[J.haL] = V(0.31, 0.8105, 0.02);
  r[J.shR] = V(-0.2, 1.36, 0);
  r[J.elR] = V(-0.27, 1.0795, 0);
  r[J.haR] = V(-0.31, 0.8105, 0.02);
  r[J.hipL] = V(0.1, 0.95, 0);
  r[J.knL] = V(0.1, 0.5, 0.02);
  r[J.ftL] = V(0.1, 0.04, 0);
  r[J.hipR] = V(-0.1, 0.95, 0);
  r[J.knR] = V(-0.1, 0.5, 0.02);
  r[J.ftR] = V(-0.1, 0.04, 0);
  return r;
}

function boneDefs(J) {
  // kind: 'across' twists with the shoulder line, 'arm' with the forearm plane
  return [
    { n: 'pelvis', a: J.pelvis, b: J.chest, kind: 'across' },
    { n: 'chest', a: J.chest, b: J.neck, kind: 'across' },
    { n: 'head', a: J.neck, b: J.head, kind: 'across' },
    { n: 'upL', a: J.shL, b: J.elL, kind: 'arm', stretch: true },
    { n: 'foreL', a: J.elL, b: J.haL, kind: 'arm', stretch: true },
    { n: 'handL', a: J.elL, b: J.haL, kind: 'arm', atB: true },
    { n: 'upR', a: J.shR, b: J.elR, kind: 'arm', stretch: true },
    { n: 'foreR', a: J.elR, b: J.haR, kind: 'arm', stretch: true },
    { n: 'handR', a: J.elR, b: J.haR, kind: 'arm', atB: true },
    { n: 'thighL', a: J.hipL, b: J.knL, kind: 'across', stretch: true },
    { n: 'shinL', a: J.knL, b: J.ftL, kind: 'across', stretch: true },
    { n: 'thighR', a: J.hipR, b: J.knR, kind: 'across', stretch: true },
    { n: 'shinR', a: J.knR, b: J.ftR, kind: 'across', stretch: true },
  ];
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _h = new THREE.Vector3();

function bodyFrame(W, J, ctx) {
  ctx.across.subVectors(W[J.shL], W[J.shR]).normalize();
  ctx.up.subVectors(W[J.neck], W[J.pelvis]).normalize();
  ctx.fwd.crossVectors(ctx.across, ctx.up);
  if (ctx.fwd.lengthSq() < 1e-8) ctx.fwd.set(0, 0, 1);
  ctx.fwd.normalize();
}

function boneMatrix(def, W, ctx, out) {
  const A = W[def.a];
  const B = W[def.b];
  _y.subVectors(B, A);
  const len = _y.length() || 1e-4;
  _y.divideScalar(len);
  if (def.kind === 'across') {
    _x.copy(ctx.across).addScaledVector(_y, -ctx.across.dot(_y));
    if (_x.lengthSq() < 1e-6) _x.crossVectors(_y, ctx.fwd);
    _x.normalize();
    _z.crossVectors(_x, _y);
  } else {
    _h.copy(ctx.fwd).multiplyScalar(-1).addScaledVector(ctx.up, -0.5);
    _z.copy(_h).addScaledVector(_y, -_h.dot(_y));
    if (_z.lengthSq() < 1e-6) _z.copy(ctx.up).addScaledVector(_y, -ctx.up.dot(_y));
    _z.normalize();
    _x.crossVectors(_y, _z);
  }
  const sy = def.stretch ? len / def.rest : 1;
  out.makeBasis(_x, _y.multiplyScalar(sy), _z);
  out.setPosition(def.atB ? B : A);
  return out;
}

// --- lofting -----------------------------------------------------------------

// A tube along a polyline of rest-space points. section(d, a, t) returns
// [rx, rz, dx, dz, disp]: half width along the side axis, half depth along
// the front axis, an offset of the centre, and a radial displacement for folds.
// d is the distance along the path, t = d / length, a the angle round the
// ring (0 at the front). weights(d, t, a, p) returns [[bone, w], ...].
function loft(o) {
  const pts = o.path;
  const segL = [];
  let L = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = pts[i].distanceTo(pts[i + 1]);
    segL.push(l);
    L += l;
  }
  const at = (d, out) => {
    d = Math.max(0, Math.min(L, d));
    let acc = 0;
    for (let i = 0; i < segL.length; i++) {
      if (d <= acc + segL[i] || i === segL.length - 1) {
        const t = segL[i] > 0 ? (d - acc) / segL[i] : 0;
        return out.lerpVectors(pts[i], pts[i + 1], Math.min(1, t));
      }
      acc += segL[i];
    }
    return out.copy(pts[pts.length - 1]);
  };
  const rings = Math.max(2, Math.ceil(L / o.step));
  const radial = o.radial;
  const n = o.n || 2;
  const pos = [];
  const uv = [];
  const sIdx = [];
  const sW = [];
  const loose = [];
  const fold = [];
  const crease = [];
  const col = [];
  const c = new THREE.Vector3();
  const c0 = new THREE.Vector3();
  const c1 = new THREE.Vector3();
  const T = new THREE.Vector3();
  const S = new THREE.Vector3();
  const F = new THREE.Vector3();
  const p = new THREE.Vector3();
  const centers = [];
  for (let i = 0; i <= rings; i++) {
    const d = (i / rings) * L;
    const t = i / rings;
    at(d, c);
    // tangent smoothed over a few centimetres, so bends at joints round off
    at(d - 0.03, c0);
    at(d + 0.03, c1);
    T.subVectors(c1, c0).normalize();
    S.copy(o.side).addScaledVector(T, -o.side.dot(T)).normalize();
    F.crossVectors(T, S);
    if (F.dot(o.front) < 0) F.negate();
    centers.push(c.clone());
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const [rx, rz, dx, dz, disp] = o.section(d, a, t);
      const ex = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / n);
      const ez = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / n);
      p.copy(c)
        .addScaledVector(S, ex * (rx + disp) + dx)
        .addScaledVector(F, ez * (rz + disp) + dz);
      pos.push(p.x, p.y, p.z);
      uv.push(j / radial, o.uvV ? o.uvV(d, t, p) : t);
      const w = o.weights(d, t, a, p);
      pushWeights(sIdx, sW, w);
      loose.push(o.loose ? o.loose(d, t, a, p) : 0);
      // bend-driven wrinkles: [joint channel, weight, wave phase, unused]
      const f = o.fold ? o.fold(d, t, a, p) : null;
      if (f) fold.push(f[0], f[1], f[2], 0);
      else fold.push(0, 0, 0, 0);
      // static folds turned inward sit in their own shadow
      crease.push(clamp01(-disp / 0.014));
      if (o.color) col.push(...o.color(d, a, t, p));
    }
  }
  const idx = [];
  const rr = radial + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * rr + j;
      const b = a + 1;
      const d2 = a + rr;
      const e = d2 + 1;
      idx.push(a, d2, b, b, d2, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sW, 4));
  g.setAttribute('aLoose', new THREE.Float32BufferAttribute(loose, 1));
  g.setAttribute('aFold', new THREE.Float32BufferAttribute(fold, 4));
  g.setAttribute('aCrease', new THREE.Float32BufferAttribute(crease, 1));
  if (o.color) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // make sure the outside is the front face
  const mid = Math.floor(rings / 2) * rr;
  const nrm = g.attributes.normal;
  const v0 = new THREE.Vector3().fromBufferAttribute(g.attributes.position, mid);
  const n0 = new THREE.Vector3().fromBufferAttribute(nrm, mid);
  if (n0.dot(v0.sub(centers[Math.floor(rings / 2)])) < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

function pushWeights(sIdx, sW, w) {
  const list = w.filter((e) => e[1] > 1e-4).sort((p, q) => q[1] - p[1]).slice(0, 4);
  let tot = 0;
  for (const e of list) tot += e[1];
  for (let k = 0; k < 4; k++) {
    sIdx.push(list[k] ? list[k][0] : 0);
    sW.push(list[k] ? list[k][1] / tot : 0);
  }
}

// a rigid piece (helmet, glove) built in a bone's own frame, moved to rest
function rigid(geo, bone, restM) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.applyMatrix4(restM[bone]);
  const n = g.attributes.position.count;
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    si[i * 4] = bone;
    sw[i * 4] = 1;
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setAttribute('aLoose', new THREE.BufferAttribute(new Float32Array(n), 1));
  g.setAttribute('aFold', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
  g.setAttribute('aCrease', new THREE.BufferAttribute(new Float32Array(n), 1));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'aLoose', 'aFold', 'aCrease'].includes(k)) g.deleteAttribute(k);
  return g;
}

// --- printed details on the fabric ------------------------------------------------

const css = (hex) => '#' + new THREE.Color(hex).getHexString();
const shadeCss = (hex, k) => '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();

// the camo swatch in the palette prints a woodland pattern instead of a flat colour
const CAMO = 0x5e6044;
function fillBase(g, w, h, hex, seed = 1) {
  g.fillStyle = css(hex);
  g.fillRect(0, 0, w, h);
  if (hex !== CAMO) return;
  let r = seed * 9301 + 49297;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  const cols = ['#3b3d2a', '#7a6f4c', '#2a2b22', '#8c8a62'];
  for (let i = 0; i < 260; i++) {
    g.fillStyle = cols[i % cols.length];
    const x = rnd() * w;
    const y = rnd() * h;
    const rr = (0.025 + rnd() * 0.05) * w;
    g.beginPath();
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      const q = rr * (0.6 + rnd() * 0.6);
      const px = x + Math.cos(a) * q * 1.4;
      const py = y + Math.sin(a) * q;
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
  }
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

// u runs round the body from the front centre, v up the garment
function jacketMap(o) {
  return canvasTex(1024, 1024, (g, w, h) => {
    fillBase(g, w, h, o.jacket, 3);
    // shoulder yoke in the second colour, dipping lower at the back
    g.fillStyle = css(o.jacket2);
    g.beginPath();
    g.moveTo(0, 0);
    for (let x = 0; x <= w; x += 8) {
      const u = x / w;
      const y = h * (0.2 + 0.07 * (1 - Math.cos(u * Math.PI * 2)) * 0.5);
      g.lineTo(x, y);
    }
    g.lineTo(w, 0);
    g.fill();
    // welt seam under the yoke
    g.strokeStyle = 'rgba(0,0,0,0.25)';
    g.lineWidth = 3;
    g.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const u = x / w;
      const y = h * (0.2 + 0.07 * (1 - Math.cos(u * Math.PI * 2)) * 0.5) + 2;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    // hem band
    g.fillStyle = shadeCss(o.jacket, 0.72);
    g.fillRect(0, h - 34, w, 34);
    if (o.style === 'hoodie') {
      // fleece hoodie: kangaroo pocket, a ribbed hem band and an embroidered
      // chest graphic; no zip at all
      g.fillStyle = shadeCss(o.jacket, 0.82);
      g.fillRect(0, h - 70, w, 70);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      for (let x = 0; x < w; x += 7) g.fillRect(x, h - 70, 2, 70);
      g.strokeStyle = 'rgba(0,0,0,0.4)';
      g.lineWidth = 4;
      for (const sx of [1, -1]) {
        const x0 = sx > 0 ? 0 : w;
        g.beginPath();
        g.moveTo(x0, h * 0.62);
        g.lineTo(x0 + sx * w * 0.07, h * 0.62);
        g.quadraticCurveTo(x0 + sx * w * 0.1, h * 0.7, x0 + sx * w * 0.11, h * 0.82);
        g.lineTo(x0 + sx * w * 0.11, h * 0.86);
        g.stroke();
      }
      g.beginPath();
      g.moveTo(0, h * 0.86);
      g.lineTo(w * 0.11, h * 0.86);
      g.moveTo(w, h * 0.86);
      g.lineTo(w * 0.89, h * 0.86);
      g.stroke();
      // chest graphic, centred on the seam at u = 0 so it is drawn twice
      for (const x0 of [0, w]) chestGraphic(g, x0, h * 0.34);
    } else if (o.style === 'anorak') {
      // pullover: a short half zip at the collar and a big kangaroo pocket
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(0, 0, 5, h * 0.3);
      g.fillRect(w - 5, 0, 5, h * 0.3);
      g.fillStyle = shadeCss(o.jacket2, 1);
      for (const [x0, x1] of [[0, 0.1], [0.9, 1]]) g.fillRect(w * x0, h * 0.5, w * (x1 - x0), h * 0.2);
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(w * 0.1, h * 0.5);
      g.lineTo(w * 0.1, h * 0.7);
      g.moveTo(w * 0.9, h * 0.5);
      g.lineTo(w * 0.9, h * 0.7);
      g.moveTo(0, h * 0.5);
      g.lineTo(w * 0.1, h * 0.5);
      g.moveTo(w * 0.9, h * 0.5);
      g.lineTo(w, h * 0.5);
      g.stroke();
      // side zips on the pocket
      g.strokeStyle = 'rgba(0,0,0,0.5)';
      g.lineWidth = 4;
      for (const x of [0.085, 0.915]) {
        g.beginPath();
        g.moveTo(w * x, h * 0.53);
        g.lineTo(w * x, h * 0.67);
        g.stroke();
      }
    } else {
      // front zip with its storm flap
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.fillRect(0, 0, 5, h);
      g.fillRect(w - 5, 0, 5, h);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(5, 0, 10, h);
      // chest pocket zip, angled, on the rider's left
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(w * 0.07, h * 0.3);
      g.lineTo(w * 0.15, h * 0.4);
      g.stroke();
      // hand pockets
      g.lineWidth = 4;
      for (const u of [0.11, 0.89]) {
        g.beginPath();
        g.moveTo(w * u, h * 0.62);
        g.lineTo(w * (u + (u < 0.5 ? 0.05 : -0.05)), h * 0.78);
        g.stroke();
      }
    }
    if (o.style === 'puffer') {
      // stitched baffles
      g.strokeStyle = 'rgba(0,0,0,0.3)';
      g.lineWidth = 3;
      for (let v = 0.22; v < 0.97; v += 0.105) {
        g.beginPath();
        g.moveTo(0, h * v);
        g.lineTo(w, h * v);
        g.stroke();
      }
    }
    // small logo on the right chest (the hoodie has its patch instead)
    g.fillStyle = o.style === 'hoodie' ? 'rgba(0,0,0,0)' : 'rgba(255,255,255,0.85)';
    g.font = 'italic 800 34px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.fillText('SENJE', w * 0.9, h * 0.36);
    // side panels slightly darker for shape
    const grd = g.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0.18, 'rgba(0,0,0,0)');
    grd.addColorStop(0.25, 'rgba(0,0,0,0.12)');
    grd.addColorStop(0.32, 'rgba(0,0,0,0)');
    grd.addColorStop(0.68, 'rgba(0,0,0,0)');
    grd.addColorStop(0.75, 'rgba(0,0,0,0.12)');
    grd.addColorStop(0.82, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
}

// an original embroidered patch: a red flame tag outlined in black with the
// mark in a hand-cut script on top
function chestGraphic(g, cx, cy) {
  g.save();
  g.translate(cx, cy);
  // the jacket wraps a wide canvas round the body; stretch back to true shape
  g.scale(0.62, 1);
  const flame = (k) => {
    g.beginPath();
    g.moveTo(-120 * k, 0);
    for (let i = 0; i <= 12; i++) {
      const x = -120 * k + (i / 12) * 240 * k;
      const up = (i % 2 ? 34 : 14) * k * (1 - Math.abs(i / 12 - 0.5) * 0.9);
      g.lineTo(x + 6 * k, -up);
    }
    for (let i = 12; i >= 0; i--) {
      const x = -120 * k + (i / 12) * 240 * k;
      const dn = (i % 2 ? 30 : 12) * k * (1 - Math.abs(i / 12 - 0.5) * 0.9);
      g.lineTo(x - 6 * k, dn);
    }
    g.closePath();
  };
  g.fillStyle = '#0c0c10';
  flame(1.12);
  g.fill();
  g.fillStyle = '#b3201c';
  flame(1);
  g.fill();
  g.strokeStyle = 'rgba(255,170,150,0.5)';
  g.lineWidth = 2;
  for (let i = -3; i <= 3; i++) {
    g.beginPath();
    g.moveTo(i * 30 - 10, -10);
    g.quadraticCurveTo(i * 30, 0, i * 30 + 12, 12);
    g.stroke();
  }
  g.font = 'italic 800 54px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 9;
  g.strokeStyle = '#0c0c10';
  g.strokeText('SENJE', 0, 2);
  g.fillStyle = '#efece4';
  g.fillText('SENJE', 0, 2);
  g.restore();
}

// goggle strap: black webbing with a white ring mark repeated round it
function strapMap() {
  const t = canvasTex(1024, 64, (g, w, h) => {
    g.fillStyle = '#121316';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#eceae4';
    g.fillStyle = '#eceae4';
    g.lineWidth = 7;
    for (let i = 0; i < 4; i++) {
      const x = (i + 0.5) * (w / 4);
      g.beginPath();
      g.ellipse(x - 70, h / 2, 13, 20, 0, 0, Math.PI * 2);
      g.stroke();
      g.font = '700 26px Inter, Arial, sans-serif';
      g.textBaseline = 'middle';
      g.fillText('SENJE', x - 44, h / 2 + 1);
    }
  });
  return t;
}

// leather work mitts: worn creases and a line-drawn chairlift print
function mittMap(hex) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = css(hex);
    g.fillRect(0, 0, w, h);
    let r = 7;
    const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = `rgba(80,45,10,${0.08 + rnd() * 0.14})`;
      g.lineWidth = 1 + rnd() * 2;
      g.beginPath();
      const x = rnd() * w;
      const y = rnd() * h;
      g.moveTo(x, y);
      g.quadraticCurveTo(x + rnd() * 30 - 15, y + rnd() * 10 - 5, x + rnd() * 40 - 20, y + rnd() * 8 - 4);
      g.stroke();
    }
    g.strokeStyle = 'rgba(25,20,15,0.85)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, h * 0.72);
    for (let x = 0; x <= w; x += 16) g.lineTo(x, h * (0.72 - 0.12 * Math.abs(Math.sin(x * 0.03 + 1)) - 0.06 * Math.sin(x * 0.11)));
    g.stroke();
    g.beginPath();
    g.moveTo(0, h * 0.3);
    g.lineTo(w, h * 0.22);
    g.stroke();
    g.fillStyle = 'rgba(25,20,15,0.85)';
    g.fillRect(w * 0.42, h * 0.27, 2, 26);
    g.fillRect(w * 0.36, h * 0.37, 30, 4);
  });
}

function sleeveMap(o) {
  return canvasTex(512, 1024, (g, w, h) => {
    fillBase(g, w, h, o.jacket, 5);
    // yoke colour over the shoulder cap, then the cuff
    g.fillStyle = css(o.jacket2);
    g.fillRect(0, h * 0.84, w, h * 0.16);
    g.fillStyle = shadeCss(o.jacket, 0.7);
    g.fillRect(0, 0, w, h * 0.07);
    // seam down the back of the arm
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(w * 0.5 - 2, 0, 4, h);
    // an accent stripe on the upper arm
    g.fillStyle = o.accent;
    g.globalAlpha = 0.9;
    if (o.style !== 'hoodie') g.fillRect(w * 0.18, h * 0.56, w * 0.06, h * 0.22);
    g.globalAlpha = 1;
    if (o.style === 'hoodie') {
      // ribbed cuffs in the body colour
      g.fillStyle = css(o.jacket);
      g.fillRect(0, h * 0.84, w, h * 0.16);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      for (let x = 0; x < w; x += 6) g.fillRect(x, h * 0.84, 2, h * 0.16);
    }
    if (o.style === 'puffer') {
      g.strokeStyle = 'rgba(0,0,0,0.3)';
      g.lineWidth = 3;
      for (let v = 0.1; v < 0.84; v += 0.09) {
        g.beginPath();
        g.moveTo(0, h * v);
        g.lineTo(w, h * v);
        g.stroke();
      }
    }
  });
}

function pantsMap(o) {
  return canvasTex(512, 1024, (g, w, h) => {
    fillBase(g, w, h, o.pants, 7);
    if (o.cuff) {
      // balloon pants: a reflective piping line down the outer seam, a small
      // printed mark at the hip and the ribbed elastic cuff
      const Y = (v) => h * (1 - v);
      g.fillStyle = 'rgba(200,205,212,0.55)';
      g.fillRect(w * 0.25 - 2, 0, 4, h);
      g.fillStyle = 'rgba(0,0,0,0.5)';
      for (let x = 0; x < w; x += 6) g.fillRect(x, Y(0.07), 2, h * 0.07);
      g.fillStyle = 'rgba(210,214,220,0.6)';
      g.save();
      g.translate(w * 0.36, Y(0.86));
      for (const [dx, dy] of [[0, 0], [-9, 15], [9, 15], [-18, 30], [0, 30], [18, 30]]) {
        g.beginPath();
        g.moveTo(dx, dy);
        g.lineTo(dx - 8, dy + 13);
        g.lineTo(dx + 8, dy + 13);
        g.closePath();
        g.fill();
      }
      g.restore();
      return;
    }
    // v = 0 at the hem (bottom of the canvas is v = 0 after the flip)
    const Y = (v) => h * (1 - v);
    // outer side seam and inner seam
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.fillRect(w * 0.25 - 2, 0, 4, h);
    g.fillRect(w * 0.75 - 2, 0, 4, h);
    // cargo pocket on the outer thigh with its flap
    g.fillStyle = shadeCss(o.pants, 0.86);
    g.fillRect(w * 0.16, Y(0.7), w * 0.18, h * 0.16);
    g.fillStyle = shadeCss(o.pants, 0.74);
    g.fillRect(w * 0.155, Y(0.71), w * 0.19, h * 0.035);
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 2;
    g.strokeRect(w * 0.16, Y(0.7), w * 0.18, h * 0.16);
    // articulated knee panel
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.lineWidth = 3;
    for (const v of [0.46, 0.56]) {
      g.beginPath();
      g.moveTo(w * 0.86, Y(v));
      g.quadraticCurveTo(w, Y(v + 0.02), w * 1.0, Y(v));
      g.moveTo(0, Y(v));
      g.quadraticCurveTo(w * 0.08, Y(v - 0.02), w * 0.14, Y(v));
      g.stroke();
    }
    // reinforced kick patch at the inside hem and the hem band
    g.fillStyle = shadeCss(o.pants, 0.6);
    g.fillRect(w * 0.62, Y(0.09), w * 0.26, h * 0.09);
    g.fillStyle = shadeCss(o.pants, 0.78);
    g.fillRect(0, Y(0.025), w, h * 0.025);
    // a small logo by the outer pocket
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.font = 'italic 800 26px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
    g.save();
    g.translate(w * 0.25, Y(0.42));
    g.rotate(-Math.PI / 2);
    g.textAlign = 'center';
    g.fillText('SENJE', 0, 8);
    g.restore();
  });
}

// --- cloth shader ----------------------------------------------------------------

function clothMaterial(params, wind, key) {
  const m = new THREE.MeshPhysicalMaterial(params);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = wind.uWind;
    sh.uniforms.uTime = wind.uTime;
    sh.uniforms.uBend = wind.uBend;
    sh.uniforms.uSway = wind.uSway;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aLoose;
attribute vec4 aFold;
attribute float aCrease;
uniform vec3 uWind;
uniform float uTime;
uniform float uBend[6];
uniform vec3 uSway;
varying float vShade;`
      )
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
{
  // airflow over the rider: the windward side is pressed flat, the lee side
  // billows, and ripples run downwind along the loose fabric
  float spd = length(uWind);
  vec3 wd = spd > 0.05 ? uWind / spd : vec3(0.0);
  float k = clamp(spd / 20.0, 0.0, 1.0);
  vec3 nrm = normalize(objectNormal);
  float lee = dot(nrm, wd);
  float ph = dot(transformed, wd) * 17.0 - uTime * (7.0 + spd * 0.55);
  float rip = sin(ph + transformed.y * 9.0) * 0.6 + sin(ph * 1.9 + dot(transformed.xz, vec2(13.0, -11.0))) * 0.4;
  float flap = sin(uTime * (11.0 + spd * 0.35) + transformed.y * 23.0 + transformed.x * 17.0) * 0.5 + 0.5;
  vec3 off = wd * (0.018 + 0.03 * max(lee, 0.0)) * k;
  off += nrm * rip * (0.006 + 0.016 * k) * (0.35 + 0.65 * max(lee, 0.0));
  off += nrm * (flap - 0.5) * 0.01 * k;
  // a little movement even standing still
  off += nrm * sin(uTime * 1.7 + transformed.y * 6.0) * 0.0025;
  // the loose cloth lags the body: it swings on a spring driven by how the
  // rider speeds up, slows down and lands
  off += uSway;
  transformed += off * aLoose;
  // wrinkles that come and go with the joints: bending an elbow, knee or hip
  // bunches the cloth on the inside of the bend into deep folds
  int ch = int(aFold.x + 0.5);
  float bend = ch == 0 ? uBend[0] : ch == 1 ? uBend[1] : ch == 2 ? uBend[2] : ch == 3 ? uBend[3] : ch == 4 ? uBend[4] : uBend[5];
  float fw = aFold.y * bend;
  float wave = sin(aFold.z);
  // sharp troughs, rounded crests, as fabric folds
  float fold = wave > 0.0 ? wave : -pow(-wave, 0.6);
  transformed += nrm * fold * fw * 0.014;
  vShade = clamp(aCrease * 0.85 + max(-fold, 0.0) * fw * 1.25, 0.0, 1.0) - max(fold, 0.0) * fw * 0.12;
}`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vShade;')
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
  // fold cavities: less sky and bounce light reach into a crease
  float creaseAO = 1.0 - clamp(vShade, -0.2, 1.0) * 0.42;
  reflectedLight.indirectDiffuse *= creaseAO;
  reflectedLight.directDiffuse *= mix(1.0, creaseAO, 0.55);
  reflectedLight.indirectSpecular *= creaseAO;`
      );
  };
  m.customProgramCacheKey = () => 'senje-cloth-' + key;
  return m;
}

// --- the figure -----------------------------------------------------------------

// how much room each pants fit gives: thigh, knee and hem scale, extra fold
// depth, how much the cloth moves, how far the crotch drops, and how much the
// inside of each leg is trimmed so the two legs only just meet
const FITS = {
  regular: { t: 1.0, k: 1.0, h: 1.0, st: 1.0, lo: 1.0, drop: 0, inner: 0.76, hem: -0.065 },
  baggy: { t: 1.05, k: 1.15, h: 1.42, st: 1.8, lo: 1.5, drop: 0.04, inner: 0.66, hem: -0.07 },
  huge: { t: 1.1, k: 1.26, h: 1.72, st: 2.5, lo: 2.0, drop: 0.08, inner: 0.6, hem: -0.075 },
  // balloon: full through the thigh and knee, gathered into an elastic cuff
  // that sits on the boot
  balloon: { t: 1.14, k: 1.5, h: 1.0, st: 1.6, lo: 1.6, drop: 0.07, inner: 0.6, hem: 0.0, cuff: 1 },
};
// jacket cuts: body width, hem height, sleeve width, puffer baffles
const CUTS = {
  shell: { w: 1.06, hem: 0.8, sl: 1.14, puff: 0 },
  anorak: { w: 1.15, hem: 0.72, sl: 1.26, puff: 0 },
  puffer: { w: 1.2, hem: 0.84, sl: 1.34, puff: 1 },
  // a hooded sweatshirt: relaxed, hip length on a ribbed waistband, ribbed
  // cuffs, cut low at the neck with the hood lying on the back
  hoodie: { w: 1.03, hem: 0.9, sl: 1.0, puff: 0, fleece: 1, top: 1.44 },
};

export function createBody(J, look) {
  const o = {
    jacket: look.jacket,
    jacket2: look.jacket2,
    pants: look.pants,
    helmet: look.headColor,
    lens: look.lens,
    accent: css(look.gearColor),
    style: look.jacketStyle,
    cuff: look.fit === 'balloon',
  };
  const F = FITS[look.fit] || FITS.baggy;
  const C = CUTS[look.jacketStyle] || CUTS.shell;
  // pants scale from the hip down to the hem
  const legScale = F.cuff
    ? // balloon: swells to the knee and calf, then pulls in hard to the cuff
      (y) => (y > 0.5 ? F.k + (F.t - F.k) * sstep(0.5, 1.0, y) : y > 0.2 ? F.k : 0.88 + (F.k - 0.88) * sstep(0.03, 0.2, y))
    : (y) => (y > 0.5 ? F.k + (F.t - F.k) * sstep(0.5, 1.0, y) : F.h + (F.k - F.h) * sstep(-0.07, 0.5, y));
  const rest = restJoints(J);
  const defs = boneDefs(J);
  const B = {};
  defs.forEach((d, i) => (B[d.n] = i));
  const ctx = { across: new THREE.Vector3(), up: new THREE.Vector3(), fwd: new THREE.Vector3() };
  bodyFrame(rest, J, ctx);
  const restM = defs.map((d) => {
    d.rest = rest[d.a].distanceTo(rest[d.b]);
    return boneMatrix(d, rest, ctx, new THREE.Matrix4());
  });
  const bones = defs.map(() => {
    const b = new THREE.Bone();
    b.matrixAutoUpdate = false;
    b.matrixWorldAutoUpdate = false;
    return b;
  });
  const skeleton = new THREE.Skeleton(bones, restM.map((m) => m.clone().invert()));

  const wind = { uWind: { value: new THREE.Vector3() }, uTime: { value: 0 }, uBend: { value: new Float32Array(6) }, uSway: { value: new THREE.Vector3() } };
  const twill = (rep, k = 0.35, kind = 'twill') => {
    const t = fabricNormal(kind).clone();
    t.repeat.set(rep[0], rep[1]);
    t.needsUpdate = true;
    return { normalMap: t, normalScale: new THREE.Vector2(k, k) };
  };
  // fabric by cut: brushed cotton fleece has a soft nap that catches light
  // at grazing angles; nylon shells are a tighter weave with a faint sheen
  const shell = (map, rep, rough, key, kind = 'twill', fleece = false) =>
    clothMaterial(
      {
        color: 0xffffff,
        map,
        roughness: rough,
        metalness: 0,
        sheen: fleece ? 0.5 : 0.35,
        sheenRoughness: fleece ? 0.92 : 0.75,
        sheenColor: fleece ? new THREE.Color(look.jacket).lerp(new THREE.Color(0xffffff), 0.55).multiplyScalar(0.38) : new THREE.Color(0xffffff).multiplyScalar(0.25),
        side: THREE.DoubleSide,
        ...twill(rep, fleece ? 0.55 : kind === 'ripstop' ? 0.16 : 0.35, kind),
      },
      wind,
      key
    );
  const jk = C.puff ? 'quilt' : C.fleece ? 'fleece' : 'ripstop';
  const M = {
    jacket: shell(jacketMap(o), C.puff ? [10, 10] : C.fleece ? [7, 7] : [16, 16], C.puff ? 0.36 : C.fleece ? 0.97 : 0.68, 'jacket', C.puff ? 'twill' : jk, !!C.fleece),
    sleeve: shell(sleeveMap(o), C.puff ? [6, 10] : C.fleece ? [4, 7] : [9, 16], C.puff ? 0.36 : C.fleece ? 0.97 : 0.68, 'sleeve', C.puff ? 'twill' : jk, !!C.fleece),
    pants: shell(pantsMap(o), [12, 26], 0.82, 'pants', 'ripstop'),
    gaiter: clothMaterial({ color: 0x2a2d33, roughness: 0.95, ...twill([8, 3], 0.4) }, wind, 'gaiter'),
    glove:
      look.hands === 'mitts'
        ? new THREE.MeshPhysicalMaterial({ map: mittMap(look.gloves), roughness: 0.62, sheen: 0.25, sheenRoughness: 0.6, clearcoat: 0.12, clearcoatRoughness: 0.7, ...twill([3, 3], 0.5, 'leather') })
        : new THREE.MeshPhysicalMaterial({ color: look.gloves, roughness: 0.5, clearcoat: 0.2, clearcoatRoughness: 0.6 }),
    knitCuff: new THREE.MeshPhysicalMaterial({ color: 0x15161a, roughness: 1, sheen: 0.4, ...twill([18, 3], 1) }),
    knit: new THREE.MeshPhysicalMaterial({ color: look.headColor, roughness: 1, sheen: 0.6, sheenRoughness: 0.9, sheenColor: new THREE.Color(look.headColor).lerp(new THREE.Color(0xffffff), 0.3), ...twill([24, 8], 0.9) }),
    pack: new THREE.MeshPhysicalMaterial({ color: look.jacket2, roughness: 0.75, sheen: 0.3 }),
    webbing: new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.8 }),
    gloveCuff: new THREE.MeshPhysicalMaterial({ color: new THREE.Color(o.jacket2), roughness: 0.8 }),
    helmet:
      look.head === 'skate'
        ? new THREE.MeshPhysicalMaterial({ color: o.helmet, roughness: 0.78, sheen: 0.15 })
        : new THREE.MeshPhysicalMaterial({ color: o.helmet, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.6 }),
    helmetTrim: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6 }),
    // a mirrored toric lens: a metallic coating over tinted polycarbonate,
    // with the thin-film rainbow of a real mirror finish at grazing angles
    lens: new THREE.MeshPhysicalMaterial({
      color: o.lens,
      metalness: 0.9,
      roughness: 0.17,
      envMapIntensity: 1.7,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      iridescence: 0.55,
      iridescenceIOR: 1.7,
      iridescenceThicknessRange: [260, 620],
    }),
    // moulded TPU frame: soft, slightly satin
    frame: new THREE.MeshPhysicalMaterial({ color: 0x0f1013, roughness: 0.5, clearcoat: 0.2, clearcoatRoughness: 0.5 }),
    foam: new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 1 }),
    strap: new THREE.MeshStandardMaterial({ map: strapMap(), roughness: 0.75 }),
  };
  const meshes = [];
  const add = (geo, mat) => {
    const m = new THREE.SkinnedMesh(geo, mat);
    m.bind(skeleton, new THREE.Matrix4());
    m.frustumCulled = false;
    m.castShadow = true;
    m.receiveShadow = true;
    meshes.push(m);
    return m;
  };

  // pants: a seat, then one baggy leg each side that stacks over the boot
  {
    const seat = loft({
      path: [V(0, 1.1, 0), V(0, 0.83 - F.drop, -0.005)],
      side: V(1, 0, 0),
      front: V(0, 0, 1),
      step: 0.012,
      radial: 40,
      n: 2.3,
      section: (d, a, t) => {
        const y = 1.1 - d;
        const dr = F.drop;
        const [rx, rz, dz] = table([[0.83 - dr, 0.05, 0.04, -0.01], [0.86 - dr, 0.16, 0.13, -0.01], [0.92 - dr * 0.5, 0.19, 0.15, -0.008], [1.0, 0.187, 0.146, 0], [1.1, 0.178, 0.138, 0.005]], y);
        // a little extra room in the seat, a lot more in a baggy fit
        const ws = 1 + (F.t - 1) * sstep(1.1, 0.9, y);
        const back = Math.max(0, -Math.cos(a)) * 0.012 * F.st * bump(y, 0.93 - dr * 0.5, 0.06);
        return [rx * ws, rz * ws, 0, dz, back + Math.sin(a * 6 + y * 30) * 0.002 * F.st];
      },
      weights: (d, t, a, p) => {
        const y = p.y;
        const side = p.x > 0 ? B.thighL : B.thighR;
        const w = 0.55 * sstep(0.98, 0.84, y) * Math.min(1, Math.abs(p.x) / 0.12);
        return [[B.pelvis, 1 - w], [side, w]];
      },
      loose: () => 0.05,
      uvV: (d, t, p) => p.y,
    });
    add(seat, M.pants);
    for (const sgn of [1, -1]) {
      const hip = sgn > 0 ? J.hipL : J.hipR;
      const kn = sgn > 0 ? J.knL : J.knR;
      const ft = sgn > 0 ? J.ftL : J.ftR;
      const th = sgn > 0 ? B.thighL : B.thighR;
      const sh = sgn > 0 ? B.shinL : B.shinR;
      const top = V(rest[hip].x * 0.95, 1.02, 0);
      const hem = V(rest[ft].x, F.hem, 0.018 + (F.h - 1) * 0.03);
      const leg = loft({
        path: [top, rest[hip].clone(), rest[kn].clone(), rest[ft].clone(), hem],
        side: V(sgn, 0, 0),
        front: V(0, 0, 1),
        step: 0.014,
        radial: 36,
        n: 2.1,
        section: (d, a, t) => {
          const y = top.y - d;
          const [r, rz, dz] = table(
            [
              [-0.065, 0.136, 0.172, 0.032],
              [0.0, 0.138, 0.16, 0.024],
              [0.1, 0.136, 0.146, 0.012],
              [0.25, 0.13, 0.138, 0.004],
              [0.4, 0.126, 0.134, 0],
              [0.5, 0.124, 0.134, 0.004],
              [0.62, 0.127, 0.134, 0],
              [0.78, 0.13, 0.136, 0],
              [0.92, 0.124, 0.134, 0],
              [1.02, 0.12, 0.13, 0],
            ],
            y
          );
          // the inside of each leg is cut narrower so the legs do not cross
          const sa = Math.sin(a);
          const inner = sa < 0 ? F.inner + (1 - F.inner) * sstep(0.95, 1.02, y) : 1;
          const k = legScale(y);
          // folds: stacking at the boot, bunching behind the knee, soft
          // diagonal drape down the thigh. Baggier fits fold deeper and
          // break over the boot in big heavy stacks.
          const stack = sstep(0.42, 0.0, y) * (0.016 * F.st * Math.sin(y * (64 - F.st * 6) + 1.6 * Math.sin(a * 2 + sgn)) * (0.6 + 0.4 * Math.sin(a * 3 + y * 9)));
          const knee = bump(y, 0.5, 0.07) * Math.max(0, -Math.cos(a)) * 0.012 * F.st * Math.sin(a * 9 + y * 40);
          const drape = 0.004 * F.st * Math.sin(y * 24 + a * 2 * sgn) * sstep(0.95, 0.6, y);
          // the hem drags at the back over the heel
          const heel = sstep(0.06, -0.07, y) * Math.max(0, -Math.cos(a)) * 0.02 * (F.h - 1);
          // elastic cuff: gathered pleats above a smooth band
          const gather = F.cuff ? bump(y, 0.1, 0.05) * 0.012 * Math.sin(a * 16 + y * 30) + sstep(0.05, 0.01, y) * 0.002 * Math.sin(a * 40) : 0;
          return [r * inner * k, rz * k, 0, dz * k + (k - 1) * 0.012, (F.cuff ? stack * 0.25 : stack) + knee + drape + heel + gather];
        },
        weights: (d, t, a, p) => {
          const y = p.y;
          const kneeW = sstep(0.57, 0.43, y);
          const pel = 0.6 * sstep(0.93, 1.02, y);
          return [[B.pelvis, pel], [th, (1 - kneeW) * (1 - pel)], [sh, kneeW * (1 - pel)]];
        },
        // the lower leg and the back of the leg move the most
        loose: (d, t, a, p) => {
          const y = p.y;
          return F.lo * (0.35 + 0.65 * sstep(0.7, 0.1, y)) * (0.75 + 0.25 * Math.max(0, -Math.cos(a))) * sstep(1.0, 0.85, y);
        },
        uvV: (d, t, p) => (p.y - F.hem) / (1.02 - F.hem),
        // bending the knee bunches the back of the leg; flexing at the hip
        // folds the front of the thigh into the crotch
        fold: (d, t, a, p) => {
          const y = p.y;
          const back = Math.max(0, -Math.cos(a));
          const front = Math.max(0, Math.cos(a));
          const kw = bump(y, 0.5, 0.085) * (0.35 + 0.9 * back) * (0.8 + 0.25 * F.st);
          const hw = bump(y, 0.9, 0.07) * (0.15 + 0.85 * front) * (0.8 + 0.2 * F.st);
          const phase = y * 150 + Math.sin(a * 2 + sgn) * 1.8 + a * 0.6;
          return kw >= hw ? [sgn > 0 ? 2 : 3, kw, phase] : [sgn > 0 ? 4 : 5, hw, y * 110 + a * 1.5];
        },
      });
      add(leg, M.pants);
    }
  }

  // jacket: an oversized shell, cut long, with a hood rolled at the back
  {
    const hemY = C.hem - F.drop * 0.5;
    // the seat of the pants at a height, so the jacket always covers it
    // (above the waistband it no longer matters: the clamp fades out so the
    // chest and shoulders can narrow to the neck)
    const seatR = (y) => table([[0.83 - F.drop, 0.05], [0.86 - F.drop, 0.16], [0.92 - F.drop * 0.5, 0.19], [1.0, 0.187], [1.1, 0.178]], y)[0] * (1 + (F.t - 1) * sstep(1.1, 0.9, y)) * (1 - sstep(1.12, 1.24, y));
    const topY = C.top || 1.555;
    // the sweatshirt body: a ribbed band snug over the pants at the hips, the
    // fleece bloused over it, relaxed through the chest and a crew-height
    // opening round the neck
    const sweatshirt = (y, a) => {
      let [rx, rz, dz] = table(
        [
          [hemY, 0.196, 0.158, 0.006],
          [hemY + 0.06, 0.2, 0.162, 0.006],
          [hemY + 0.11, 0.218, 0.175, 0.007],
          [1.06, 0.2, 0.162, 0.008],
          [1.16, 0.19, 0.156, 0.012],
          [1.26, 0.192, 0.158, 0.016],
          // square shoulders out to the dropped seams, then a short slope in
          // to a crew-height opening that sits at the base of the neck, well
          // below the chin
          [1.33, 0.2, 0.148, 0.012],
          [1.39, 0.206, 0.142, 0.008],
          [1.41, 0.196, 0.132, 0.004],
          [1.424, 0.168, 0.114, 0.0],
          [1.433, 0.128, 0.098, -0.002],
          [topY, 0.068, 0.066, -0.004],
        ],
        y
      );
      rx *= C.w;
      rz *= C.w;
      // never tighter than the pants under it: the band just clears the seat,
      // the bloused fleece above it a little more
      const band = sstep(hemY + 0.075, hemY + 0.05, y);
      const clear = 0.016 + 0.018 * (1 - band);
      rx = Math.max(rx, seatR(y) + clear);
      rz = Math.max(rz, seatR(y) * 0.8 + clear);
      // fleece sags over the band in soft horizontal folds, and creases at the
      // sides of the waist and under the arms
      const blouse = bump(y, hemY + 0.1, 0.035) * (0.006 + 0.004 * Math.sin(a * 7 + 0.4));
      const sag = bump(y, hemY + 0.16, 0.06) * 0.004 * Math.sin(y * 90 + Math.sin(a * 3) * 2);
      const side = bump(y, 1.3, 0.06) * Math.pow(Math.abs(Math.sin(a)), 4) * 0.006 * Math.sin(y * 110);
      // the band itself: tight ribs
      const rib = band * 0.0025 * Math.sin(a * 64);
      // a doubled, rolled edge round the neck opening
      const collar = bump(y, topY - 0.012, 0.012) * 0.008;
      const back = Math.max(0, -Math.cos(a)) * 0.006 * bump(y, 1.2, 0.12);
      return [rx, rz, 0, dz, blouse + sag + side + rib + back + collar];
    };
    const torso = loft({
      path: [V(0, hemY, 0), V(0, topY, 0)],
      side: V(1, 0, 0),
      front: V(0, 0, 1),
      step: 0.01,
      radial: 56,
      n: 2.5,
      section: (d, a, t) => {
        const y = hemY + d;
        if (C.fleece) return sweatshirt(y, a);
        let [rx, rz, dz] = table(
          [
            [hemY, 0.25, 0.192, 0.006],
            [0.84, 0.238, 0.184, 0.005],
            [0.92, 0.232, 0.178, 0.004],
            [1.02, 0.206, 0.16, 0.006],
            [1.14, 0.205, 0.158, 0.012],
            [1.24, 0.214, 0.162, 0.016],
            [1.32, 0.222, 0.152, 0.012],
            [1.38, 0.208, 0.134, 0.004],
            [1.43, 0.165, 0.115, -0.002],
            [1.47, 0.108, 0.1, 0.008],
            [1.51, 0.098, 0.1, 0.016],
            [1.555, 0.096, 0.104, 0.02],
          ],
          y
        );
        // cut big: wider through the body, never tighter than the pants under it
        const wk = 1 + (C.w - 1) * sstep(1.47, 1.36, y);
        rx = Math.max(rx * wk, seatR(y) + 0.022);
        rz = Math.max(rz * wk, seatR(y) * 0.8 + 0.02);
        // gathered hem and soft folds at the waist where the shell bunches
        const hem = sstep(hemY + 0.12, hemY, y) * 0.008 * Math.sin(a * 9 + 0.7);
        const waist = bump(y, 1.04, 0.07) * 0.007 * Math.sin(y * 70 + 2 * Math.sin(a * 3));
        // the shell hangs off the shoulder blades at the back
        const back = Math.max(0, -Math.cos(a)) * 0.012 * bump(y, 1.2, 0.12);
        // puffer baffles: the fill bulges between the stitch lines
        const puff = C.puff ? 0.012 * Math.pow(Math.abs(Math.sin(((y - hemY) / 0.0735) * Math.PI)), 0.6) * sstep(1.45, 1.38, y) : 0;
        return [rx, rz, 0, dz, hem + waist + back + puff];
      },
      weights: (d, t, a, p) => {
        const y = p.y;
        const up = sstep(1.12, 1.26, y);
        const head = 0.45 * sstep(1.46, 1.555, y);
        // the front of the hem rides up with the thighs
        const legW = 0.3 * sstep(0.97, hemY, y) * Math.pow(Math.max(0, Math.cos(a)), 2) * sstep(0, 0.12, Math.abs(p.x));
        const th = p.x > 0 ? B.thighL : B.thighR;
        const body = 1 - legW;
        return [
          [B.pelvis, (1 - up) * body],
          [B.chest, up * body * (1 - head)],
          [B.head, up * body * head],
          [th, legW],
        ];
      },
      loose: (d, t, a, p) =>
        C.fleece
          ? // the waistband holds; the fabric just above it moves
            0.06 + 0.3 * bump(p.y, hemY + 0.12, 0.08) + 0.1 * sstep(1.2, 1.0, p.y)
          : (C.puff ? 0.08 : 0.18) + (C.puff ? 0.3 : 0.75) * sstep(1.0, hemY, p.y),
      uvV: (d, t, p) => (p.y - hemY) / (topY - hemY),
      // crouching rolls the front of the jacket over the belly
      fold: (d, t, a, p) => {
        const front = Math.max(0, Math.cos(a));
        const w = bump(p.y, 1.0, 0.09) * (0.1 + 0.9 * front) * (C.puff ? 0.5 : 0.9);
        return [p.x > 0 ? 4 : 5, w, p.y * 95 + Math.sin(a * 3) * 1.2];
      },
    });
    add(torso, M.jacket);

    // hood rolled up behind the collar (or worn up, built with the headwear)
    if (!C.fleece) {
      const hood = new THREE.SphereGeometry(1, 28, 16);
      const hp = hood.attributes.position;
      for (let i = 0; i < hp.count; i++) {
        const x = hp.getX(i);
        const y = hp.getY(i);
        const z = hp.getZ(i);
        const f = 1 + 0.08 * Math.sin(x * 9 + y * 5) + 0.05 * Math.sin(z * 11 - x * 4);
        hp.setXYZ(i, x * 0.13 * f, y * 0.07 * f, z * 0.06 * f);
      }
      hood.computeVertexNormals();
      hood.translate(0, 0.075, -0.125 - (C.w - 1) * 0.12);
      if (!look.hood) add(rigid(hood, B.chest, restM), M.jacket);
    }
    if (C.fleece && !look.hood) {
      // A sweatshirt's hood worn down. Its opening is a doubled, rolled edge
      // that sits round the base of the neck and crosses over itself at the
      // front; the hood itself lies flat on the upper back as a soft panel
      // with a centre seam. Both are built in rest space on the torso surface.
      const surf = (y, a, out) => {
        const [rx, rz, dx, dz, disp] = sweatshirt(Math.min(y, topY), a);
        const sa = Math.sin(a);
        const ca = Math.cos(a);
        const ex = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / 2.5);
        const ez = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / 2.5);
        return out.set(ex * (rx + disp) + dx, y, ez * (rz + disp) + dz);
      };
      const toChest = restM[B.chest].clone().invert();
      const finish = (pos, uv, idx, loose, ref) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        // outside out: the normal at a reference vertex must face away from the neck
        const nn = geo.attributes.normal;
        const pp = geo.attributes.position;
        const k = ref;
        const out = nn.getX(k) * pp.getX(k) + nn.getZ(k) * pp.getZ(k) + nn.getY(k) * 0.2;
        if (out < 0) {
          for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
          geo.setIndex(idx);
          geo.computeVertexNormals();
        }
        geo.applyMatrix4(toChest);
        const g2 = rigid(geo, B.chest, restM);
        const la = g2.attributes.aLoose;
        for (let i = 0; i < la.count; i++) la.setX(i, loose);
        return g2;
      };
      const P = new THREE.Vector3();
      const Q = new THREE.Vector3();
      const D = new THREE.Vector3();
      const T = new THREE.Vector3();
      const N = new THREE.Vector3();
      const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
      // the rolled edge: high behind the neck, dipping to a crossover at the front
      {
        const RING = 120;
        const SEG = 14;
        const pos = [];
        const uv = [];
        const idx = [];
        const edgeY = (a) => topY - 0.009 - 0.034 * Math.exp(-Math.pow(wrapA(a) / 0.62, 2));
        for (let i = 0; i <= RING; i++) {
          const a = (i / RING) * Math.PI * 2;
          const y = edgeY(a);
          surf(y, a, P);
          // the direction up the torso surface towards the neck, round the ring,
          // and out of the surface
          surf(y + 0.012, a, Q);
          D.subVectors(Q, P);
          if (D.lengthSq() < 1e-8) D.set(0, 1, 0);
          D.normalize();
          surf(edgeY(a + 0.02), a + 0.02, Q);
          T.subVectors(Q, P).normalize();
          N.crossVectors(T, D).normalize();
          if (N.x * P.x + N.z * P.z < 0) N.negate();
          // fuller where the hood's bulk gathers at the back, thinner at the front
          const back = 0.5 - 0.5 * Math.cos(a);
          const wide = 0.013 + 0.005 * back;
          const thick = 0.007 + 0.004 * back;
          // the two ends overlap a little at the front, one over the other
          const lap = 0.003 * Math.exp(-Math.pow(wrapA(a) / 0.12, 2)) * (wrapA(a) > 0 ? 1 : -0.4);
          for (let j = 0; j <= SEG; j++) {
            const t = (j / SEG) * Math.PI * 2;
            // a flattened, rolled section lying along the surface
            const cu = Math.cos(t) * wide;
            const sv = Math.sin(t);
            const cv = (sv > 0 ? sv * thick : sv * 0.002) + lap;
            const x = P.x + D.x * (cu + 0.004) + N.x * (cv + 0.003);
            const yy = P.y + D.y * (cu + 0.004) + N.y * (cv + 0.003);
            const z = P.z + D.z * (cu + 0.004) + N.z * (cv + 0.003);
            pos.push(x, yy, z);
            uv.push(i / RING, 0.86 + 0.06 * (j / SEG));
          }
        }
        const rr = SEG + 1;
        for (let i = 0; i < RING; i++) {
          for (let j = 0; j < SEG; j++) {
            const a0 = i * rr + j;
            idx.push(a0, a0 + rr, a0 + 1, a0 + 1, a0 + rr, a0 + rr + 1);
          }
        }
        add(finish(pos, uv, idx, 0.05, Math.floor(RING / 2) * rr + Math.floor(SEG / 4)), M.jacket);
      }
      // the hood body, lying flat down the upper back
      {
        const NU = 30;
        const NV = 22;
        const pos = [];
        const uv = [];
        const idx = [];
        const y0 = topY - 0.004;
        const drop = 0.25;
        for (let jv = 0; jv <= NV; jv++) {
          const v = jv / NV;
          const y = y0 - v * drop;
          // a shield outline: full width under the collar, rounding to the tip
          const half = 0.95 * Math.pow(Math.max(0, 1 - Math.pow(v, 2.4)), 0.5) + 0.02;
          for (let iu = 0; iu <= NU; iu++) {
            const s2 = (iu / NU) * 2 - 1;
            const a = Math.PI + s2 * half;
            surf(y, a, P);
            // outward from the body
            surf(y, a + 0.01, Q);
            T.subVectors(Q, P).normalize();
            surf(y + 0.01, a, Q);
            D.subVectors(Q, P).normalize();
            N.crossVectors(T, D).normalize();
            if (N.x * P.x + N.z * P.z < 0) N.negate();
            // the bulk of two fabric layers, puffed in the middle and lying
            // flat at the rim, with soft diagonal folds and a seam down the centre
            const across = Math.pow(Math.max(0, 1 - s2 * s2), 0.55);
            const down = Math.pow(Math.max(0, 1 - Math.pow(v, 3)), 0.6) * (0.7 + 0.3 * (1 - v));
            const folds = 0.0035 * Math.sin(s2 * 5.5 + v * 7) * across * down + 0.002 * Math.sin(v * 15 - s2 * 3) * across;
            const seam = -0.004 * Math.exp(-Math.pow(s2 / 0.06, 2)) * down;
            // a doubled, stitched rim that stands proud of the back all round
            const rimK = Math.max(1 - across / 0.35, 0) + Math.max(0, (v - 0.9) / 0.1);
            const h = 0.006 + 0.004 * Math.min(1, rimK) + 0.022 * across * down + folds + seam;
            pos.push(P.x + N.x * h, P.y + N.y * h, P.z + N.z * h);
            uv.push(0.5 + s2 * half * 0.15, 0.5 + 0.35 * (1 - v));
          }
        }
        const rr = NU + 1;
        for (let j = 0; j < NV; j++) {
          for (let i = 0; i < NU; i++) {
            const a0 = j * rr + i;
            idx.push(a0, a0 + rr, a0 + 1, a0 + 1, a0 + rr, a0 + rr + 1);
          }
        }
        add(finish(pos, uv, idx, 0.06, Math.floor(NV / 2) * rr + Math.floor(NU / 2)), M.jacket);
      }
      // drawcords: out of eyelets either side of the crossover, then hanging
      // down the chest, resting on the fleece
      for (const sx of [1, -1]) {
        const pts = [];
        const a0 = sx * 0.21;
        const yTop = topY - 0.009 - 0.034 * Math.exp(-Math.pow(a0 / 0.62, 2)) - 0.004;
        for (let k = 0; k <= 8; k++) {
          const f = k / 8;
          const y = yTop - f * 0.15;
          // the cords swing in a little towards the centre as they fall
          const a = a0 * (1 - 0.18 * f) + sx * 0.02 * Math.sin(f * 3);
          surf(y, a, P);
          const r = Math.hypot(P.x, P.z) || 1;
          pts.push(new THREE.Vector3(P.x + (P.x / r) * 0.006, y, P.z + (P.z / r) * 0.006));
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        const cord = new THREE.TubeGeometry(curve, 24, 0.0036, 7, false);
        cord.applyMatrix4(toChest);
        add(rigid(cord, B.chest, restM), M.gaiter);
        const end = pts[pts.length - 1];
        const dir = new THREE.Vector3().subVectors(end, pts[pts.length - 2]).normalize();
        const tip = new THREE.CylinderGeometry(0.0055, 0.0048, 0.022, 10);
        tip.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().negate())));
        tip.translate(end.x + dir.x * 0.009, end.y + dir.y * 0.009, end.z + dir.z * 0.009);
        tip.applyMatrix4(toChest);
        add(rigid(tip, B.chest, restM), M.frame);
        // metal eyelet where the cord comes out of the hood edge
        const eye = new THREE.TorusGeometry(0.0055, 0.0018, 6, 14);
        surf(yTop + 0.006, a0, P);
        const r = Math.hypot(P.x, P.z) || 1;
        eye.lookAt(new THREE.Vector3(P.x / r, 0.3, P.z / r));
        eye.translate(P.x + (P.x / r) * 0.012, yTop + 0.006, P.z + (P.z / r) * 0.012);
        eye.applyMatrix4(toChest);
        add(rigid(eye, B.chest, restM), M.frame);
      }
    }

    // sleeves from inside the shoulder to over the glove cuff
    for (const sgn of [1, -1]) {
      const sh = sgn > 0 ? J.shL : J.shR;
      const el = sgn > 0 ? J.elL : J.elR;
      const ha = sgn > 0 ? J.haL : J.haR;
      const up = sgn > 0 ? B.upL : B.upR;
      const fo = sgn > 0 ? B.foreL : B.foreR;
      // a sweatshirt's dropped shoulder seam starts lower and further out
      const start = C.fleece ? V(0.12 * sgn, 1.34, 0) : V(0.12 * sgn, 1.385, 0);
      const wrist = rest[ha].clone();
      const dir = wrist.clone().sub(rest[el]).normalize();
      const end = wrist.clone().addScaledVector(dir, 0.03);
      const dShoulder = start.distanceTo(rest[sh]);
      const dElbow = dShoulder + rest[sh].distanceTo(rest[el]);
      const dWrist = dElbow + rest[el].distanceTo(wrist);
      const sleeve = loft({
        path: [start, rest[sh].clone(), rest[el].clone(), wrist, end],
        side: V(sgn, 0, 0),
        front: V(0, 0, 1),
        step: 0.012,
        radial: 28,
        n: 2,
        section: (d, a) => {
          if (C.fleece) {
            // sweatshirt sleeve: relaxed down the arm, the fleece stacking in
            // soft rings above a snug ribbed cuff at the wrist
            const [r] = table(
              [
                [0, 0.06],
                [dShoulder, 0.064],
                [dShoulder + 0.06, 0.068],
                [dShoulder + 0.1, 0.07],
                [dElbow, 0.064],
                [dElbow + 0.1, 0.06],
                [dWrist - 0.09, 0.058],
                [dWrist - 0.055, 0.055],
                [dWrist - 0.04, 0.05],
                [dWrist + 0.03, 0.049],
              ],
              d
            );
            const elbowFold = bump(d, dElbow, 0.05) * 0.006 * Math.sin(a * 5 + d * 60);
            const stack = bump(d, dWrist - 0.08, 0.035) * 0.007 * Math.sin(d * 160 + Math.sin(a * 2) * 2);
            const rib = sstep(dWrist - 0.05, dWrist - 0.04, d) * 0.0018 * Math.sin(a * 48);
            return [r, r * 0.95, 0, 0, elbowFold + stack + rib];
          }
          const [r] = table(
            [
              [0, 0.094],
              [dShoulder, 0.09],
              [dShoulder + 0.1, 0.087],
              [dElbow, 0.082],
              [dElbow + 0.12, 0.079],
              [dWrist - 0.03, 0.074],
              [dWrist + 0.03, 0.071],
            ],
            d
          );
          const elbowFold = bump(d, dElbow, 0.05) * 0.012 * Math.sin(a * 5 + d * 60);
          const cuffStack = bump(d, dWrist - 0.03, 0.05) * 0.01 * Math.sin(d * 140 + Math.sin(a * 2) * 2);
          // oversized sleeves stay roomy down to a gathered cuff
          const k = 1 + (C.sl - 1) * sstep(dWrist + 0.03, dWrist - 0.12, d);
          const puff = C.puff ? 0.008 * Math.pow(Math.abs(Math.sin((d / 0.075) * Math.PI)), 0.6) * sstep(dWrist, dWrist - 0.06, d) : 0;
          return [r * k, r * 0.95 * k, 0, 0, elbowFold + cuffStack + puff];
        },
        weights: (d) => {
          const chest = 0.65 * sstep(dShoulder, 0, d);
          const ew = sstep(dElbow - 0.05, dElbow + 0.05, d);
          return [[B.chest, chest], [up, (1 - ew) * (1 - chest)], [fo, ew * (1 - chest)]];
        },
        loose: (d) => (C.puff ? 0.12 : 0.22) + 0.4 * sstep(dElbow, dWrist, d),
        // the crook of the elbow folds hard when the arm bends
        fold: (d, t, a) => {
          const inner = Math.max(0, Math.cos(a));
          const w = bump(d, dElbow, 0.075) * (0.3 + 0.9 * inner) * (C.puff ? 0.6 : 1);
          return [sgn > 0 ? 0 : 1, w, d * 170 + Math.sin(a * 2) * 1.6];
        },
      });
      add(sleeve, M.sleeve);
    }
  }

  // the head and neck: a sculpted face under the goggles (nose, lips, chin,
  // cheekbones, a jaw that narrows to the chin), ears, and the neck running
  // down into the collar. Skin is lit with a warm sheen at grazing angles,
  // standing in for light scattering under the skin, and the cold puts colour
  // in the nose, cheeks and lips.
  {
    const gaiter = look.face === 'gaiter';
    const skin = new THREE.Color(look.skin ?? 0xd6a07c);
    const pore = fabricNormal('leather').clone();
    pore.repeat.set(9, 7);
    pore.needsUpdate = true;
    M.skin = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.55,
      sheen: 0.45,
      sheenRoughness: 0.42,
      sheenColor: new THREE.Color(0.3, 0.09, 0.06),
      clearcoat: 0.06,
      clearcoatRoughness: 0.5,
      normalMap: pore,
      normalScale: new THREE.Vector2(0.06, 0.06),
    });
    const EY = 1.605; // eye line in the rest pose, the goggles' centre
    const g = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
    const feat = gaiter ? 0 : 1;
    const lipC = new THREE.Color(0x9a4842);
    const coldC = new THREE.Color(0xc4554a);
    const shadeC = skin.clone().multiplyScalar(0.8);
    const head = loft({
      path: [V(0, EY - 0.142, 0), V(0, EY + 0.15, 0)],
      side: V(1, 0, 0),
      front: V(0, 0, 1),
      step: 0.0045,
      radial: 72,
      n: 2.25,
      section: (d, a) => {
        const e = d - 0.142;
        // [eye-relative height, half width, front, back]
        const [rx, zF, zB] = table(
          [
            [-0.142, 0.02, 0.066, 0.034],
            [-0.13, 0.038, 0.08, 0.004],
            [-0.108, 0.052, 0.087, -0.032],
            [-0.08, 0.061, 0.09, -0.058],
            [-0.045, 0.067, 0.092, -0.078],
            [-0.015, 0.072, 0.094, -0.09],
            [0.015, 0.075, 0.096, -0.098],
            [0.05, 0.077, 0.094, -0.102],
            [0.085, 0.073, 0.084, -0.098],
            [0.115, 0.063, 0.066, -0.083],
            [0.135, 0.045, 0.044, -0.06],
            [0.15, 0.016, 0.014, -0.024],
          ],
          e
        );
        const aa = Math.atan2(Math.sin(a), Math.cos(a));
        const front = Math.max(0, Math.cos(a));
        // the nose: a narrow bridge running down to a rounded tip, then a
        // sharp return under it to the upper lip
        const nh = table([[-0.074, 0], [-0.066, 0.013], [-0.055, 0.029], [-0.04, 0.025], [-0.016, 0.014], [0.006, 0.007], [0.024, 0]], e)[0];
        const nw = 0.1 + 0.075 * sstep(-0.004, -0.05, e);
        let disp = nh * g(aa, 0, nw);
        // nostril wings
        for (const sd of [-1, 1]) disp += 0.007 * g(aa, sd * 0.2, 0.07) * g(e, -0.059, 0.011);
        // lips, the line between them and the corners of the mouth
        disp += 0.006 * g(e, -0.083, 0.007) * g(aa, 0, 0.32);
        disp += 0.0065 * g(e, -0.098, 0.0075) * g(aa, 0, 0.28);
        disp -= 0.004 * g(e, -0.0905, 0.0028) * g(aa, 0, 0.3);
        for (const sd of [-1, 1]) disp -= 0.003 * g(aa, sd * 0.33, 0.06) * g(e, -0.091, 0.01);
        // the groove above the chin, then the chin itself
        disp -= 0.004 * g(e, -0.111, 0.006) * g(aa, 0, 0.35);
        disp += 0.01 * g(e, -0.124, 0.013) * g(aa, 0, 0.4);
        // cheekbones, the soft fold from the nose to the mouth, eye sockets
        // and the brow (these last two are under the goggles)
        for (const sd of [-1, 1]) {
          disp += 0.007 * g(aa, sd * 0.72, 0.25) * g(e, -0.014, 0.02);
          disp -= 0.0025 * g(aa, sd * (0.3 + (-0.055 - e) * 1.6), 0.05) * g(e, -0.075, 0.02);
          disp -= 0.009 * g(aa, sd * 0.4, 0.17) * g(e, 0.006, 0.015);
        }
        disp += 0.006 * g(e, 0.032, 0.011) * g(aa, 0, 0.9);
        return [rx, (zF - zB) / 2, 0, (zF + zB) / 2, disp * front * feat];
      },
      color: (d, a) => {
        const e = d - 0.142;
        const aa = Math.atan2(Math.sin(a), Math.cos(a));
        const c = skin.clone();
        if (feat) {
          const lips = g(e, -0.091, 0.0105) * g(aa, 0, 0.29);
          const cold = 0.2 * g(e, -0.054, 0.012) * g(aa, 0, 0.16) + 0.13 * (g(aa, 0.72, 0.3) + g(aa, -0.72, 0.3)) * g(e, -0.025, 0.022);
          c.lerp(coldC, Math.min(0.4, cold));
          c.lerp(lipC, Math.min(0.55, lips * 0.6));
          // a little shadow of stubble and shading under the jaw
          c.lerp(shadeC, 0.5 * sstep(-0.11, -0.14, e) * (1 - g(aa, 0, 0.5)));
        }
        return [c.r, c.g, c.b];
      },
      weights: () => [[B.head, 1]],
    });
    add(head, M.skin);
    // the neck: from inside the collar up under the jaw and the back of the skull
    const neck = loft({
      path: [V(0, 1.39, -0.006), V(0, 1.56, -0.012)],
      side: V(1, 0, 0),
      front: V(0, 0, 1),
      step: 0.008,
      radial: 40,
      n: 2.1,
      section: (d, a) => {
        const y = 1.39 + d;
        const [rx, rz] = table([[1.39, 0.066, 0.062], [1.44, 0.058, 0.056], [1.5, 0.054, 0.056], [1.56, 0.058, 0.064]], y);
        // the windpipe and the cords at the sides of the throat
        const aa = Math.atan2(Math.sin(a), Math.cos(a));
        const throat = 0.004 * g(aa, 0, 0.35) * g(y, 1.465, 0.025) + 0.003 * (g(aa, 0.7, 0.2) + g(aa, -0.7, 0.2)) * g(y, 1.45, 0.05);
        return [rx, rz, 0, 0.004, throat];
      },
      color: () => [skin.r, skin.g, skin.b],
      weights: (d, t, a, p) => {
        const h = sstep(1.44, 1.53, p.y);
        return [[B.chest, 1 - h], [B.head, h]];
      },
    });
    add(neck, M.skin);
    // ears: a curled rim round a hollow bowl, set just behind the jaw
    for (const sd of [1, -1]) {
      const ear = new THREE.SphereGeometry(1, 20, 14);
      const ep = ear.attributes.position;
      for (let i = 0; i < ep.count; i++) {
        const x = ep.getX(i);
        const y = ep.getY(i);
        const z = ep.getZ(i);
        // the outer face is cupped in the middle and rolled at the rim
        const r = Math.hypot(y, z);
        const cup = x > 0 ? 1 - 0.75 * Math.exp(-((r / 0.6) ** 2)) : 1;
        ep.setXYZ(i, x * 0.0105 * cup, y * 0.03 * (y < 0 ? 0.92 : 1), z * 0.019);
      }
      ear.computeVertexNormals();
      if (sd < 0) {
        ear.scale(-1, 1, 1);
        const idx = ear.index.array;
        for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
        ear.computeVertexNormals();
      }
      ear.rotateX(-0.18);
      ear.rotateY(sd * 0.28);
      ear.translate(sd * 0.077, 0.125 - 0.012, -0.018);
      const n = ear.attributes.position.count;
      const ec = new Float32Array(n * 3);
      const earC = skin.clone().lerp(coldC, 0.22);
      for (let i = 0; i < n; i++) ec.set([earC.r, earC.g, earC.b], i * 3);
      ear.setAttribute('color', new THREE.BufferAttribute(ec, 3));
      const r = rigid(ear, B.head, restM);
      add(r, M.skin);
    }
  }
  // neck gaiter pulled up to the goggles, if worn
  if (look.face === 'gaiter') {
    const g = loft({
      path: [V(0, 1.44, 0), V(0, 1.585, 0)],
      side: V(1, 0, 0),
      front: V(0, 0, 1),
      step: 0.008,
      radial: 32,
      n: 2.2,
      section: (d, a) => {
        const y = 1.44 + d;
        const [rx, rz, dz] = table([[1.44, 0.074, 0.076, 0], [1.5, 0.076, 0.084, 0.01], [1.55, 0.084, 0.1, 0.024], [1.585, 0.086, 0.104, 0.028]], y);
        return [rx, rz, 0, dz, 0.0025 * Math.sin(y * 120 + a * 2)];
      },
      weights: (d, t, a, p) => {
        const h = sstep(1.46, 1.52, p.y);
        return [[B.chest, 1 - h], [B.head, h]];
      },
      loose: () => 0.06,
    });
    add(g, M.gaiter);
  }

  // helmet, goggles and strap, in the head bone's frame (origin at the neck,
  // y up through the skull, z forward)
  {
    // H0: goggle line above the neck joint. The kit sits low on the head so
    // the collar meets the gaiter just under the goggles.
    const H0 = 0.125;
    // sized to the head under it: a lid is about 2.5 cm of shell and liner
    const R = 0.124;
    if (look.head === 'beanie') buildBeanie(H0);
    else if (look.head === 'skate') buildSkate(H0, R);
    else buildHelmet(H0, R);
    goggles(H0, look.head === 'beanie' ? 0.118 : 0.128, look.head === 'beanie' ? -0.014 : -0.034);
    if (look.hood) hoodUp(H0, look.head === 'beanie' ? 0.14 : 0.15);
  }

  function buildHelmet(H0, R) {
    const shellG = new THREE.SphereGeometry(R, 56, 28, 0, Math.PI * 2, 0, Math.PI * 0.6);
    const sp = shellG.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      let x = sp.getX(i);
      let y = sp.getY(i);
      let z = sp.getZ(i);
      // a freeski lid: flatter crown, longer at the back, squarer sides
      const crown = y / R;
      y *= 1 - 0.1 * Math.max(0, crown - 0.55);
      x *= 0.93 * (1 + 0.03 * (1 - crown));
      z *= z < 0 ? 1.12 : 1.04;
      // the front edge is cut high so the goggles sit under it, not inside it
      if (z > 0) {
        const w = Math.exp(-Math.pow(Math.atan2(x, z) / 1.0, 4));
        y += (Math.max(y, R * 0.2) - y) * w;
      }
      // two vent channels each side of the centre line on the crown
      const ch = Math.max(0, crown - 0.45) * (Math.exp(-(((x - 0.035) / 0.008) ** 2)) + Math.exp(-(((x + 0.035) / 0.008) ** 2))) * (z > -0.06 ? 1 : 0.4);
      const n = Math.hypot(x, y, z) || 1;
      x -= (x / n) * ch * 0.006;
      y -= (y / n) * ch * 0.006;
      z -= (z / n) * ch * 0.006;
      sp.setXYZ(i, x, y, z);
    }
    shellG.computeVertexNormals();
    shellG.translate(0, H0 + 0.035, -0.01);
    add(rigid(shellG, B.head, restM), M.helmet);
    // a short brim over the goggles
    const brim = new THREE.CylinderGeometry(R * 1.0, R * 1.03, 0.012, 40, 1, false, -0.9, 1.8);
    brim.scale(0.95, 1, 1.12);
    brim.translate(0, H0 + 0.035 + 0.026, -0.006);
    add(rigid(brim, B.head, restM), M.helmet);
    // rubber trim along the lower edge
    const trim = new THREE.TorusGeometry(R * 0.93, 0.0075, 8, 56, Math.PI * 2 - 2.3);
    trim.rotateZ(Math.PI / 2 + 1.15);
    trim.rotateX(Math.PI / 2);
    trim.scale(1, 1, 1.12);
    trim.translate(0, H0 + 0.035 - R * 0.31, -0.012);
    add(rigid(trim, B.head, restM), M.helmetTrim);
    // ear pads with a chin strap running under the gaiter line
    for (const s2 of [1, -1]) {
      const ear = new THREE.SphereGeometry(0.048, 16, 12);
      ear.scale(0.42, 1, 0.95);
      ear.translate(s2 * R * 0.9, H0 - 0.035, -0.012);
      add(rigid(ear, B.head, restM), M.helmetTrim);
    }
  }

  // a round, matte skate-style lid: no brim, deep at the back and over the
  // ears, a row of slot vents and a rubber edge
  function buildSkate(H0, R) {
    const shellG = new THREE.SphereGeometry(R * 1.02, 64, 30, 0, Math.PI * 2, 0, Math.PI * 0.66);
    const sp = shellG.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      let x = sp.getX(i);
      let y = sp.getY(i);
      let z = sp.getZ(i);
      x *= 0.95;
      z *= z < 0 ? 1.1 : 1.05;
      // the brow is cut higher at the front than over the ears and back
      const low = y < 0 ? 1 : 0;
      if (low && z > 0) y += Math.min(-y, 0.03) * Math.max(0, z / R) * 0.9;
      sp.setXYZ(i, x, y, z);
    }
    shellG.computeVertexNormals();
    shellG.translate(0, H0 + 0.038, -0.012);
    add(rigid(shellG, B.head, restM), M.helmet);
    // (round the sides and back only: across the face the goggles sit there)
    const edge = new THREE.TorusGeometry(R * 0.98, 0.006, 8, 64, Math.PI * 2 - 2.3);
    edge.rotateZ(Math.PI / 2 + 1.15);
    edge.rotateX(Math.PI / 2);
    edge.scale(0.95, 1, 1.08);
    edge.translate(0, H0 + 0.038 - R * 0.5, -0.014);
    add(rigid(edge, B.head, restM), M.helmetTrim);
    for (const vx of [-0.05, -0.017, 0.017, 0.05]) {
      const v = new RoundedBoxGeometry(0.012, 0.006, 0.05, 2, 0.003);
      v.rotateX(-0.5);
      // sitting in the shell's surface, only proud of it by a couple of mm
      const sy = Math.sqrt(Math.max(0, (R * 1.02) ** 2 - (vx / 0.95) ** 2 - (0.05 / 1.05) ** 2));
      v.translate(vx, H0 + 0.038 + sy - 0.0015, 0.05);
      add(rigid(v, B.head, restM), M.helmetTrim);
    }
    // a small embossed side badge
    const badge = new RoundedBoxGeometry(0.006, 0.014, 0.04, 2, 0.002);
    badge.translate(R * 0.97, H0 + 0.07, -0.02);
    add(rigid(badge, B.head, restM), M.frame);
  }

  // a ribbed knit beanie with a folded cuff and a pom
  function buildBeanie(H0) {
    // snug over the skull: narrower side to side than front to back
    const R = 0.116;
    const cap = new THREE.SphereGeometry(R, 72, 24, 0, Math.PI * 2, 0, Math.PI * 0.58);
    const cp = cap.attributes.position;
    for (let i = 0; i < cp.count; i++) {
      let x = cp.getX(i);
      let y = cp.getY(i);
      let z = cp.getZ(i);
      const ang = Math.atan2(x, z);
      // ribs running up the crown, fading at the top; a slight slouch at the back
      const rib = 0.0028 * Math.cos(ang * 36) * (1 - Math.pow(y / R, 3));
      const n = Math.hypot(x, y, z) || 1;
      x += (x / n) * rib;
      z += (z / n) * rib;
      y *= 1.12;
      if (z < 0) {
        z *= 1.08;
        y += 0.012 * Math.max(0, -z / R);
      }
      cp.setXYZ(i, x, y, z * 1.06);
    }
    cap.computeVertexNormals();
    cap.scale(0.86, 1, 1);
    cap.translate(0, H0 + 0.035, -0.012);
    add(rigid(cap, B.head, restM), M.knit);
    // folded cuff: a thick ribbed band round the forehead and ears, rounded
    // over at the fold and tucked in underneath so no raw edge shows
    const prof = [];
    const hh = 0.029;
    for (let i = 0; i <= 16; i++) {
      const t = (i / 16) * Math.PI;
      // a stadium section: flat face, round top and bottom
      prof.push(new THREE.Vector2(R * 0.98 + 0.009 * Math.sin(t), -Math.cos(t) * hh));
    }
    const cuff = new THREE.LatheGeometry(prof, 144);
    const fp = cuff.attributes.position;
    for (let i = 0; i < fp.count; i++) {
      const x = fp.getX(i);
      const y = fp.getY(i);
      const z = fp.getZ(i);
      const ang = Math.atan2(x, z);
      // ribs only on the outer face, smoothing out over the fold
      const face = Math.max(0, 1 - Math.pow(Math.abs(y) / hh, 4));
      const k = 1 + 0.012 * Math.cos(ang * 36) * face;
      fp.setXYZ(i, x * k, y, z * k * 1.07);
    }
    cuff.computeVertexNormals();
    cuff.scale(0.86, 1, 1);
    // sits above the goggle frame, which is worn over the beanie
    cuff.translate(0, H0 + 0.072, -0.012);
    add(rigid(cuff, B.head, restM), M.knit);
    // pom: a fluffy ball, rough at the surface
    const pom = new THREE.IcosahedronGeometry(0.042, 3);
    const pp = pom.attributes.position;
    for (let i = 0; i < pp.count; i++) {
      const x = pp.getX(i);
      const y = pp.getY(i);
      const z = pp.getZ(i);
      const k = 1 + 0.16 * Math.sin(x * 160) * Math.sin(y * 170) * Math.sin(z * 150);
      pp.setXYZ(i, x * k, y * k, z * k);
    }
    pom.computeVertexNormals();
    pom.translate(0, H0 + 0.035 + R * 1.12 + 0.03, -0.03);
    add(rigid(pom, B.head, restM), M.knit);
  }

  // the hood worn up over the helmet or beanie, open at the face
  function hoodUp(H0, R) {
    // Built in rest space round the head and down to the jacket's neckline,
    // so it drapes from the crown over the ears to the collar instead of
    // floating as a cap. Two layers of fabric with a turned edge round the
    // face. The crown follows the head; the lower part follows the chest.
    const HY = 1.48 + H0 + 0.04;
    const collarY = (C.top || 1.555) - 0.006;
    const [crx, crz] = C.fleece ? [0.086, 0.084] : [0.114, 0.12];
    const A0 = 1.05;
    const NA = 56;
    const NT = 16;
    const NK = 9;
    const TH = Math.PI * 0.74;
    const outer = [];
    const wts = [];
    const loose = [];
    const uv = [];
    const capAt = (a, th) => {
      const sn = Math.sin(th);
      const cs = Math.cos(th);
      const x0 = Math.sin(a) * sn;
      const z0 = Math.cos(a) * sn;
      const f = 1 + 0.035 * Math.sin(x0 * 14 + cs * 9) + 0.025 * Math.sin(z0 * 17 - cs * 6);
      return [x0 * R * f, HY + cs * R * 1.08 * f + Math.max(0, cs) * 0.012, z0 * R * 1.18 * f - 0.02];
    };
    for (let i = 0; i <= NA; i++) {
      const a = A0 + (i / NA) * (Math.PI * 2 - 2 * A0);
      const rim = capAt(a, TH);
      for (let j = 0; j <= NT + NK; j++) {
        let p;
        let w;
        if (j <= NT) {
          p = capAt(a, (j / NT) * TH);
          w = 1;
        } else {
          // the skirt: from the cap's rim down to just outside the collar,
          // bellied out a little where the fabric hangs
          const t = (j - NT) / NK;
          const e = t * t * (3 - 2 * t);
          const cx = Math.sin(a) * crx;
          const cz = Math.cos(a) * crz - 0.004;
          const r0 = Math.hypot(rim[0], rim[2]) || 1;
          const belly = 0.012 * Math.sin(Math.PI * t);
          p = [
            rim[0] + (cx - rim[0]) * e + (rim[0] / r0) * belly,
            rim[1] + (collarY - rim[1]) * t,
            rim[2] + (cz - rim[2]) * e + (rim[2] / r0) * belly,
          ];
          w = 1 - e;
        }
        outer.push(p);
        wts.push(w);
        loose.push(j > NT ? 0.06 : 0.02);
        uv.push([0.35 + (i / NA) * 0.3, 0.75 - (j / (NT + NK)) * 0.35]);
      }
    }
    const rows = NT + NK + 1;
    // outward normals of the outer layer, for the inner layer's offset
    const idxO = [];
    for (let i = 0; i < NA; i++) {
      for (let j = 0; j < rows - 1; j++) {
        const a0 = i * rows + j;
        idxO.push(a0, a0 + 1, a0 + rows, a0 + 1, a0 + rows + 1, a0 + rows);
      }
    }
    const tmp = new THREE.BufferGeometry();
    tmp.setAttribute('position', new THREE.Float32BufferAttribute(outer.flat(), 3));
    tmp.setIndex(idxO);
    tmp.computeVertexNormals();
    const tn = tmp.attributes.normal;
    // make the outer normals point away from the head
    let dot = 0;
    for (let i = 0; i < outer.length; i += 5) dot += tn.getX(i) * outer[i][0] + tn.getY(i) * (outer[i][1] - HY) + tn.getZ(i) * outer[i][2];
    const flip = dot < 0 ? -1 : 1;
    const T = 0.006;
    const inner = outer.map((p, i) => [p[0] - tn.getX(i) * T * flip, p[1] - tn.getY(i) * T * flip, p[2] - tn.getZ(i) * T * flip]);
    const n = outer.length;
    const pos = [...outer, ...inner];
    const W = [...wts, ...wts];
    const L = [...loose, ...loose];
    const U = [...uv, ...uv];
    const idx = [];
    const tri = (a, b, c) => (flip > 0 ? idx.push(a, b, c) : idx.push(a, c, b));
    for (let k = 0; k < idxO.length; k += 3) {
      tri(idxO[k], idxO[k + 1], idxO[k + 2]);
      // inner layer faces the head
      tri(n + idxO[k], n + idxO[k + 2], n + idxO[k + 1]);
    }
    // the turned edge round the face: join the layers along both front edges
    for (const [col, sgn] of [[0, 1], [NA, -1]]) {
      for (let j = 0; j < rows - 1; j++) {
        const o0 = col * rows + j;
        const o1 = o0 + 1;
        if (sgn > 0) {
          tri(o0, n + o0, o1);
          tri(o1, n + o0, n + o1);
        } else {
          tri(o0, o1, n + o0);
          tri(o1, n + o1, n + o0);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos.flat(), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U.flat(), 2));
    const si = [];
    const sw = [];
    for (const w of W) pushWeights(si, sw, [[B.head, w], [B.chest, 1 - w]]);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.setAttribute('aLoose', new THREE.Float32BufferAttribute(L, 1));
    g.setAttribute('aFold', new THREE.Float32BufferAttribute(new Float32Array(pos.length * 4), 4));
    g.setAttribute('aCrease', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    add(g, M.jacket);
  }

  // zo: how far the goggles sit forward of the head's centre
  function goggles(H0, rad, zo) {
    // A modern cylindrical goggle built on an elliptic cylinder wrapped round
    // the face: a moulded frame with a nose cutout, a toric mirrored lens
    // that stands just proud of it, face foam behind, hinged outriggers and
    // the strap round the back of the helmet.
    const k = rad / 0.128;
    const RX = 0.1289 * k;
    const RZ = 0.1444 * k;
    const PHI = 0.95;
    // a point on the wrap: angle round from the front, height from the eye
    // line, and an offset out of the surface
    const at = (phi, y, off) => [Math.sin(phi) * (RX + off), H0 + y, zo + Math.cos(phi) * (RZ + off)];
    // the outline: a rounded oblong, deeper in the middle, its ends dipping
    // a little onto the cheekbones, with an arch cut for the nose
    const rnd = (s2) => Math.pow(Math.max(0, 1 - Math.pow(Math.abs(s2), 4)), 0.25);
    const mid = (s2) => 0.003 - 0.007 * s2 * s2;
    const hh = (s2) => 0.044 + 0.004 * (1 - s2 * s2);
    const nose = (s2) => 0.034 * Math.exp(-Math.pow(s2 / 0.17, 2));
    const top = (s2, ins) => mid(s2) + hh(s2) * rnd(s2) - ins;
    const bot = (s2, ins) => Math.min(top(s2, ins), mid(s2) - hh(s2) * rnd(s2) + nose(s2) + ins);
    const NS = 72;
    const NT = 14;
    const sAt = (i) => (i / NS) * 2 - 1;
    // a curved panel over the outline (inset by ins), offset off the wrap,
    // bulging forward in the middle by bulge (a toric lens is curved top to bottom too)
    const panel = (ins, off, bulge, phiK) => {
      const pos = [];
      const idx = [];
      for (let i = 0; i <= NS; i++) {
        const s2 = sAt(i);
        const y0 = bot(s2, ins);
        const y1 = top(s2, ins);
        for (let j = 0; j <= NT; j++) {
          const t = j / NT;
          const y = y0 + (y1 - y0) * t;
          const v = (y - mid(0)) / hh(0);
          const b = bulge * Math.max(0, 1 - v * v) * (1 - 0.35 * s2 * s2);
          pos.push(...at(s2 * PHI * phiK, y, off + b));
        }
      }
      for (let i = 0; i < NS; i++) {
        for (let j = 0; j < NT; j++) {
          const a0 = i * (NT + 1) + j;
          idx.push(a0, a0 + NT + 1, a0 + 1, a0 + 1, a0 + NT + 1, a0 + NT + 2);
        }
      }
      return [pos, idx];
    };
    // a wall round the outline between two offsets: the frame's sides, the
    // lens edge, the foam
    const wall = (insA, offA, insB, offB, phiK) => {
      const loop = [];
      for (let i = 0; i <= NS; i++) loop.push([sAt(i), 0]);
      for (let i = NS; i >= 0; i--) loop.push([sAt(i), 1]);
      const pos = [];
      const idx = [];
      for (const [s2, side] of loop) {
        const yA = side ? top(s2, insA) : bot(s2, insA);
        const yB = side ? top(s2, insB) : bot(s2, insB);
        pos.push(...at(s2 * PHI * phiK, yA, offA));
        pos.push(...at(s2 * PHI * phiK, yB, offB));
      }
      for (let i = 0; i < loop.length - 1; i++) {
        const a0 = i * 2;
        idx.push(a0, a0 + 1, a0 + 2, a0 + 2, a0 + 1, a0 + 3);
      }
      return [pos, idx];
    };
    // outward-facing check against the wrap's centre line
    const build = ([pos, idx], outward = true) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const n = g.attributes.normal;
      let dot = 0;
      for (let i = 0; i < n.count; i += 7) {
        const px = pos[i * 3];
        const py = pos[i * 3 + 1] - H0;
        const pz = pos[i * 3 + 2] - zo;
        dot += outward ? n.getX(i) * px + n.getZ(i) * pz : n.getY(i) * Math.sign(py) * 0.2 + n.getX(i) * px + n.getZ(i) * pz;
      }
      if (dot < 0) {
        for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
        g.setIndex(idx);
        g.computeVertexNormals();
      }
      return g;
    };
    // frame: front face (seen as the rim round the lens), and sides that
    // taper back to the foam
    add(rigid(build(panel(0, 0, 0, 1)), B.head, restM), M.frame);
    const side = build(wall(0, 0.0005, 0.003, -0.02, 1));
    // the side wall faces away from the middle of the opening, not the wrap axis
    {
      const pa = side.attributes.position;
      const na = side.attributes.normal;
      let dot = 0;
      for (let i = 0; i < pa.count; i++) dot += na.getY(i) * (pa.getY(i) - H0 - mid(0));
      if (dot < 0) {
        const id = side.index.array;
        for (let i = 0; i < id.length; i += 3) [id[i + 1], id[i + 2]] = [id[i + 2], id[i + 1]];
        side.computeVertexNormals();
      }
    }
    side.computeVertexNormals();
    const sideM = M.frame.clone();
    sideM.side = THREE.DoubleSide;
    add(rigid(side, B.head, restM), sideM);
    // face foam: a soft black band pressed against the face
    const foam = build(wall(0.003, -0.02, 0.005, -0.032, 0.985));
    const foamM = M.foam.clone();
    foamM.side = THREE.DoubleSide;
    add(rigid(foam, B.head, restM), foamM);
    // the lens, inset from the frame edge and standing just proud of it
    add(rigid(build(panel(0.0035, 0.0032, 0.0045, 0.975)), B.head, restM), M.lens);
    // the lens edge, a thin dark band where the polycarbonate meets the frame
    const edge = build(wall(0.0035, 0.0034, 0.0035, 0.0006, 0.975));
    const edgeM = M.frame.clone();
    edgeM.side = THREE.DoubleSide;
    add(rigid(edge, B.head, restM), edgeM);
    // vent slot along the top of the frame, above the lens
    {
      const pos = [];
      const idx = [];
      const N = 40;
      for (let i = 0; i <= N; i++) {
        const s2 = (i / N) * 1.5 - 0.75;
        const y = top(s2, 0.0016);
        pos.push(...at(s2 * PHI, y, 0.0012), ...at(s2 * PHI, y - 0.0016, 0.0012));
      }
      for (let i = 0; i < N; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
      add(rigid(build([pos, idx]), B.head, restM), M.foam);
    }
    // hinged outriggers where the strap clips on
    for (const s2 of [1, -1]) {
      const out = new RoundedBoxGeometry(0.012, 0.042, 0.03, 3, 0.005);
      const phi = s2 * (PHI + 0.06);
      out.rotateY(phi);
      const p = at(phi, mid(1) + 0.001, -0.008);
      out.translate(p[0], p[1], p[2]);
      add(rigid(out, B.head, restM), M.frame);
      const pin = new THREE.CylinderGeometry(0.0045, 0.0045, 0.046, 12);
      const q = at(s2 * (PHI + 0.02), mid(1) + 0.001, -0.004);
      pin.translate(q[0], q[1], q[2]);
      add(rigid(pin, B.head, restM), M.frame);
    }
    // strap: wide elastic round the back of the helmet
    const a0 = PHI + 0.1;
    const strap = new THREE.CylinderGeometry(0.142, 0.142, 0.04, 56, 1, true, a0, Math.PI * 2 - 2 * a0);
    strap.scale((RX - 0.006) / 0.142, 1, (RZ + 0.004) / 0.142);
    strap.translate(0, H0 + mid(1), zo);
    add(rigid(strap, B.head, restM), M.strap);
  }

  // a slim park pack on the back: body, lid, shoulder straps and a sternum strap
  if (look.pack) {
    const back = -(0.162 * C.w + 0.03);
    const bag = new RoundedBoxGeometry(0.27, 0.4, 0.12, 4, 0.045);
    bag.translate(0, -0.15, back - 0.055);
    add(rigid(bag, B.chest, restM), M.pack);
    const lid = new RoundedBoxGeometry(0.25, 0.08, 0.13, 3, 0.03);
    lid.translate(0, 0.035, back - 0.058);
    add(rigid(lid, B.chest, restM), M.webbing);
    const zip = new RoundedBoxGeometry(0.2, 0.012, 0.02, 2, 0.005);
    zip.translate(0, -0.2, back - 0.118);
    add(rigid(zip, B.chest, restM), M.webbing);
    for (const sx of [1, -1]) {
      const st = new THREE.TorusGeometry(0.2, 0.011, 6, 28, Math.PI + 0.55);
      st.rotateZ(0.12);
      st.scale(1, 0.9, 1.6);
      st.rotateY(Math.PI / 2);
      st.scale(1, 1, 0.62 * C.w);
      st.translate(sx * 0.09, -0.1, -0.01);
      add(rigid(st, B.chest, restM), M.webbing);
    }
    const sternum = new RoundedBoxGeometry(0.17, 0.018, 0.012, 2, 0.005);
    sternum.translate(0, -0.06, 0.175 * C.w);
    add(rigid(sternum, B.chest, restM), M.webbing);
  }

  // gloves, closed round the pole grip, with a gauntlet over the sleeve
  for (const sgn of [1, -1]) {
    const bone = sgn > 0 ? B.handL : B.handR;
    // in the hand frame: y runs from the wrist out along the forearm, z
    // points back, x is to the rider's left
    const fist = new RoundedBoxGeometry(0.058, 0.098, 0.088, 4, 0.022);
    fist.translate(0, 0.07, -0.004);
    const knuckles = new RoundedBoxGeometry(0.05, 0.088, 0.03, 3, 0.013);
    knuckles.translate(0.004 * sgn, 0.072, -0.048);
    const thumb = new THREE.CapsuleGeometry(0.014, 0.04, 4, 10);
    thumb.rotateZ(0.5 * sgn);
    thumb.translate(-0.03 * sgn, 0.05, -0.03);
    if (look.hands === 'mitts') {
      // one roomy leather mitt with a fat thumb, and a long knit cuff
      const mitt = new RoundedBoxGeometry(0.068, 0.13, 0.1, 5, 0.032);
      mitt.translate(0, 0.075, -0.012);
      const mthumb = new THREE.CapsuleGeometry(0.019, 0.05, 4, 12);
      mthumb.rotateZ(0.55 * sgn);
      mthumb.translate(-0.034 * sgn, 0.045, -0.02);
      const seam = new RoundedBoxGeometry(0.072, 0.008, 0.104, 2, 0.003);
      seam.translate(0, 0.02, -0.012);
      add(rigid(mergeGeometries([mitt, mthumb].map((g) => (g.index ? g.toNonIndexed() : g))), bone, restM), M.glove);
      add(rigid(seam, bone, restM), M.glove);
      const knit = new THREE.CylinderGeometry(0.05, 0.047, 0.11, 28, 4, true);
      const kp = knit.attributes.position;
      for (let i = 0; i < kp.count; i++) {
        const x = kp.getX(i);
        const z = kp.getZ(i);
        const k = 1 + 0.05 * Math.cos(Math.atan2(x, z) * 14);
        kp.setXYZ(i, x * k, kp.getY(i), z * k);
      }
      knit.computeVertexNormals();
      knit.translate(0, -0.03, -0.004);
      add(rigid(knit, bone, restM), M.knitCuff);
      continue;
    }
    const gauntlet = new THREE.CylinderGeometry(0.054, 0.046, 0.085, 24, 1, true);
    gauntlet.translate(0, -0.005, 0);
    const glove = mergeGeometries([fist, knuckles, thumb].map((g) => (g.index ? g.toNonIndexed() : g)));
    add(rigid(glove, bone, restM), M.glove);
    add(rigid(gauntlet, bone, restM), M.gloveCuff);
  }

  const mats = [M.jacket, M.sleeve, M.pants, M.gaiter];
  return {
    meshes,
    materials: Object.values(M),
    pose(W) {
      // how far each joint is bent, 0 straight to 1 fully folded
      const bendAt = (a, b, c, lo, hi) => {
        _x.subVectors(W[a], W[b]).normalize();
        _y.subVectors(W[c], W[b]).normalize();
        const ang = Math.acos(Math.max(-1, Math.min(1, _x.dot(_y))));
        return clamp01((Math.PI - ang - lo) / (hi - lo));
      };
      const ub = wind.uBend.value;
      ub[0] = bendAt(J.shL, J.elL, J.haL, 0.25, 1.9);
      ub[1] = bendAt(J.shR, J.elR, J.haR, 0.25, 1.9);
      ub[2] = bendAt(J.hipL, J.knL, J.ftL, 0.2, 1.9);
      ub[3] = bendAt(J.hipR, J.knR, J.ftR, 0.2, 1.9);
      ub[4] = bendAt(J.chest, J.hipL, J.knL, 0.25, 1.7);
      ub[5] = bendAt(J.chest, J.hipR, J.knR, 0.25, 1.7);
      bodyFrame(W, J, ctx);
      for (let i = 0; i < defs.length; i++) {
        boneMatrix(defs[i], W, ctx, bones[i].matrixWorld);
      }
    },
    // airflow over the rider in world space (metres per second)
    setWind(v, time) {
      wind.uWind.value.copy(v);
      wind.uTime.value = time;
    },
    // the swing of the loose cloth, metres, in world space
    setSway(v) {
      wind.uSway.value.copy(v);
    },
    dispose() {
      for (const m of meshes) m.geometry.dispose();
      for (const m of Object.values(M)) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
      void mats;
    },
  };
}
