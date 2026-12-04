// The rider: geometry, procedural animation and the ragdoll used for crashes.
//
// Animation works on a skeleton of joint positions. In normal riding those are
// solved in the rider's local frame (+Z forward, +Y up, +X to the rider's
// left) with two-bone IK for arms and legs, then moved to the world. During a
// crash the same joints come from a Verlet ragdoll instead. Either way every
// body part is placed between two world-space joints, so the two modes blend
// without any special cases.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, damp, wrapPI, sign, sstep } from './util.js';
import { fabricNormal } from './snow.js';
import { createBody } from './body.js';
import { normalizeLook, lookFromOutfit } from './gear.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// --- geometry helpers ----------------------------------------------------------

// a tapered capsule along +Y from 0 to len, radius r0 at the bottom, r1 at the top
function pill(r0, r1, len, radial = 16, extra = 0) {
  const pts = [];
  const caps = 6;
  for (let i = 0; i <= caps; i++) {
    const a = -Math.PI / 2 + (i / caps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.cos(a) * r0 + 1e-4, Math.sin(a) * r0 - extra));
  }
  for (let i = 0; i <= caps; i++) {
    const a = (i / caps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.cos(a) * r1 + 1e-4, len + Math.sin(a) * r1 + extra));
  }
  const g = new THREE.LatheGeometry(pts, radial);
  g.computeVertexNormals();
  return g;
}

// lathe from a list of [y, r] pairs
function lathe(profile, radial = 20) {
  const pts = profile.map(([y, r]) => new THREE.Vector2(Math.max(1e-4, r), y));
  const g = new THREE.LatheGeometry(pts, radial);
  g.computeVertexNormals();
  return g;
}

function skiGeometry() {
  const L = 1.76;
  const segs = 64;
  const pos = [];
  const uv = [];
  const idx = [];
  const thick = 0.016;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = (t - 0.5) * L;
    const e = Math.abs(t - 0.5) * 2; // 0 centre, 1 ends
    // sidecut and twin tips
    const w = lerp(0.098, 0.122, Math.pow(e, 2.2)) * (e > 0.93 ? lerp(1, 0.55, (e - 0.93) / 0.07) : 1);
    const lift = e > 0.8 ? Math.pow((e - 0.8) / 0.2, 2) * 0.07 : 0;
    const camber = Math.cos((t - 0.5) * Math.PI) * 0.004;
    const y = lift + camber;
    // top-left, top-right, bottom-left, bottom-right
    pos.push(w / 2, y + thick, z, -w / 2, y + thick, z, w / 2, y, z, -w / 2, y, z);
    uv.push(0, t, 0.82, t, 0.95, t, 0.99, t);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 4;
    const b = a + 4;
    // top
    idx.push(a, b, a + 1, a + 1, b, b + 1);
    // bottom
    idx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
    // sides
    idx.push(a, a + 2, b, a + 2, b + 2, b);
    idx.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3);
  }
  // the strips above are wound inward; flip every triangle so the faces point out
  for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Ink topsheet: cream base with hand-drawn line work in one ink colour, a
// school of fish swimming up the ski, halftone moons, a crab and a row of
// small fish near the tail, and the mark at the tip. Original artwork,
// drawn at load time. Covers x 0..w of the canvas, nose at the top.
function drawInk(g, w, h, ink, seed = 1) {
  g.fillStyle = '#efebe1';
  g.fillRect(0, 0, w, h);
  let r = seed * 7919 + 17;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  // paper grain
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(90,80,60,${rnd() * 0.06})`;
    g.fillRect(rnd() * w, rnd() * h, 1, 1);
  }
  g.strokeStyle = ink;
  g.fillStyle = ink;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const fish = (x, y, s, a) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.scale(s, s);
    g.lineWidth = 1.4 / s;
    g.beginPath();
    g.moveTo(-14, 0);
    g.quadraticCurveTo(-2, -7, 12, 0);
    g.quadraticCurveTo(-2, 7, -14, 0);
    g.moveTo(-14, 0);
    g.lineTo(-21, -6);
    g.lineTo(-19, 0);
    g.lineTo(-21, 6);
    g.closePath();
    g.stroke();
    for (let k = -8; k < 8; k += 3) {
      g.beginPath();
      g.moveTo(k, -4);
      g.lineTo(k + 2, 4);
      g.stroke();
    }
    g.beginPath();
    g.arc(7, -1, 1.2, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
  // halftone moons
  const halftone = (cx, cy, rad) => {
    for (let y = -rad; y <= rad; y += 5) {
      for (let x = -rad; x <= rad; x += 5) {
        const d = Math.hypot(x, y) / rad;
        if (d > 1) continue;
        g.beginPath();
        g.arc(cx + x, cy + y, 1.6 * (1 - d * 0.7), 0, Math.PI * 2);
        g.fill();
      }
    }
  };
  // the mark at the nose, reading along the ski
  g.save();
  g.translate(w * 0.5, h * 0.11);
  g.rotate(Math.PI / 2);
  g.font = `italic 800 ${Math.round(w * 0.5)}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('SENJE', 0, 0);
  g.restore();
  halftone(w * 0.35, h * 0.27, w * 0.32);
  // a school of fish spiralling up the forebody
  for (let i = 0; i < 26; i++) {
    const t = i / 26;
    const y = h * (0.2 + t * 0.22);
    const x = w * (0.5 + Math.sin(t * 9 + seed) * 0.28);
    fish(x, y, 0.55 + rnd() * 0.35, -Math.PI / 2 + Math.cos(t * 9 + seed) * 0.6);
  }
  // waist: two small stamp boxes and a dot
  g.lineWidth = 1.5;
  g.strokeRect(w * 0.36, h * 0.48, w * 0.28, w * 0.28);
  g.strokeRect(w * 0.42, h * 0.48 + w * 0.06, w * 0.16, w * 0.16);
  g.beginPath();
  g.arc(w * 0.5, h * 0.53, w * 0.06, 0, Math.PI * 2);
  g.fill();
  // a crab drawn in line
  g.save();
  g.translate(w * 0.5, h * 0.61);
  g.lineWidth = 1.6;
  g.beginPath();
  g.ellipse(0, 0, w * 0.16, w * 0.11, 0, 0, Math.PI * 2);
  g.stroke();
  for (const sx of [1, -1]) {
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      g.moveTo(sx * w * 0.14, (k - 1) * 6);
      g.lineTo(sx * w * 0.3, (k - 1) * 9 + 10);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(sx * w * 0.08, -w * 0.1);
    g.quadraticCurveTo(sx * w * 0.2, -w * 0.3, sx * w * 0.12, -w * 0.38);
    g.stroke();
    g.beginPath();
    g.arc(sx * w * 0.13, -w * 0.42, w * 0.06, 0, Math.PI * 2);
    g.stroke();
  }
  g.restore();
  // tail: a row of fish hung nose-down and a second moon
  for (let i = 0; i < 4; i++) fish(w * (0.2 + i * 0.2), h * 0.76, 0.85, Math.PI / 2);
  halftone(w * 0.6, h * 0.87, w * 0.22);
  g.font = `600 ${Math.round(w * 0.16)}px Inter, Arial, sans-serif`;
  g.textAlign = 'center';
  g.fillText('164', w * 0.3, h * 0.965);
}

function skiTexture(accent, art = 'stripe') {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 1024;
  const g = c.getContext('2d');
  if (art === 'ink') {
    drawInk(g, 104, 1024, accent, 3);
    g.fillStyle = '#c9ccd1';
    g.fillRect(104, 0, 12, 1024);
    g.fillStyle = '#0c0c0d';
    g.fillRect(116, 0, 12, 1024);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }
  // top sheet: dark base, accent band and a fine graphic
  const grd = g.createLinearGradient(0, 0, 0, 1024);
  grd.addColorStop(0, '#16181c');
  grd.addColorStop(0.5, '#22252b');
  grd.addColorStop(1, '#16181c');
  g.fillStyle = grd;
  g.fillRect(0, 0, 104, 1024);
  g.fillStyle = accent;
  g.fillRect(0, 380, 104, 18);
  g.fillRect(0, 626, 104, 18);
  g.globalAlpha = 0.85;
  for (let i = 0; i < 14; i++) {
    g.fillRect(14 + (i % 2) * 40, 420 + i * 14, 36, 5);
  }
  g.globalAlpha = 1;
  g.fillStyle = '#e8e8e8';
  g.font = '700 30px Inter, Arial, sans-serif';
  g.save();
  g.translate(64, 230);
  g.rotate(Math.PI / 2);
  g.textAlign = 'center';
  g.fillText('SENJE', 0, 0);
  g.restore();
  // sidewall and base strips
  g.fillStyle = '#c9ccd1';
  g.fillRect(104, 0, 12, 1024);
  g.fillStyle = '#0c0c0d';
  g.fillRect(116, 0, 12, 1024);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// a twin-tip park snowboard along +Z: waist, rounded tips with kick, camber
const BOARD_L = 1.5;
function boardGeometry() {
  const L = BOARD_L;
  const segs = 72;
  const pos = [];
  const uv = [];
  const idx = [];
  const thick = 0.014;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = (t - 0.5) * L;
    const e = Math.abs(t - 0.5) * 2;
    // sidecut from 25 cm at the waist to 29 cm at the contact points, then a
    // round tip
    let w = lerp(0.25, 0.292, Math.pow(Math.min(e / 0.84, 1), 2));
    if (e > 0.84) w *= Math.sqrt(Math.max(0, 1 - Math.pow((e - 0.84) / 0.165, 2))) * 0.9 + 0.1 * (1 - (e - 0.84) / 0.16);
    w = Math.max(w, 0.02);
    const lift = e > 0.76 ? Math.pow((e - 0.76) / 0.24, 2) * 0.075 : 0;
    const y = lift + Math.cos((t - 0.5) * Math.PI) * 0.005;
    pos.push(w / 2, y + thick, z, -w / 2, y + thick, z, w / 2, y, z, -w / 2, y, z);
    uv.push(0, t, 0.84, t, 0.95, t, 0.99, t);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 4;
    const b = a + 4;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
    idx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
    idx.push(a, a + 2, b, a + 2, b + 2, b);
    idx.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3);
  }
  // the strips above are wound inward; flip every triangle so the faces point out
  for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function boardTexture(accent, base, art = 'stripe') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 1024;
  const g = c.getContext('2d');
  if (art === 'ink') {
    drawInk(g, 215, 1024, accent, 5);
    g.fillStyle = '#c9ccd1';
    g.fillRect(215, 0, 28, 1024);
    g.fillStyle = '#0c0c0d';
    g.fillRect(243, 0, 13, 1024);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }
  // top sheet: a base colour with a bold diagonal graphic and the mark
  g.fillStyle = base;
  g.fillRect(0, 0, 215, 1024);
  g.fillStyle = accent;
  g.save();
  g.beginPath();
  g.rect(0, 0, 215, 1024);
  g.clip();
  for (let i = -4; i < 12; i++) {
    g.save();
    g.translate(0, i * 110);
    g.transform(1, -0.55, 0, 1, 0, 0);
    g.fillRect(-40, 0, 320, i % 3 === 0 ? 46 : 14);
    g.restore();
  }
  g.restore();
  g.fillStyle = 'rgba(0,0,0,0.75)';
  g.fillRect(0, 440, 215, 144);
  g.fillStyle = '#f1efe9';
  g.font = 'italic 800 74px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.save();
  g.translate(108, 512);
  g.rotate(Math.PI / 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('SENJE', 0, 4);
  g.restore();
  // inserts: two clusters of four
  g.fillStyle = 'rgba(200,200,200,0.8)';
  for (const z of [0.33, 0.67]) {
    for (const dz of [-24, 24]) for (const dx of [-20, 20]) {
      g.beginPath();
      g.arc(108 + dx, z * 1024 + dz, 4, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.fillStyle = '#c9ccd1';
  g.fillRect(215, 0, 28, 1024);
  g.fillStyle = '#0c0c0d';
  g.fillRect(243, 0, 13, 1024);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const css = (hex) => '#' + new THREE.Color(hex).getHexString();

// joint indices
const J = {
  pelvis: 0, chest: 1, neck: 2, head: 3,
  shL: 4, elL: 5, haL: 6, shR: 7, elR: 8, haR: 9,
  hipL: 10, knL: 11, ftL: 12, hipR: 13, knR: 14, ftR: 15,
};
const NJ = 16;

const LEN = { thigh: 0.45, shin: 0.46, upper: 0.29, fore: 0.27 };

// two-bone IK: returns the middle joint for a chain a -> mid -> target
function ik(a, target, l1, l2, pole, out) {
  const d = target.clone().sub(a);
  let dist = d.length();
  const maxD = (l1 + l2) * 0.999;
  if (dist > maxD) {
    d.multiplyScalar(maxD / dist);
    target.copy(a).add(d);
    dist = maxD;
  }
  dist = Math.max(dist, Math.abs(l1 - l2) + 1e-3);
  const dir = d.clone().normalize();
  const cosA = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  // bend toward the pole, perpendicular to the chain
  const p = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir)));
  if (p.lengthSq() < 1e-8) p.set(0, 0, 1);
  p.normalize();
  return out.copy(a).add(dir.multiplyScalar(cosA * l1)).add(p.multiplyScalar(sinA * l1));
}

// --- ragdoll ---------------------------------------------------------------------

const BONES = [
  [J.pelvis, J.chest], [J.chest, J.neck], [J.neck, J.head],
  [J.chest, J.shL], [J.chest, J.shR], [J.shL, J.shR],
  [J.shL, J.elL], [J.elL, J.haL], [J.shR, J.elR], [J.elR, J.haR],
  [J.pelvis, J.hipL], [J.pelvis, J.hipR], [J.hipL, J.hipR],
  [J.hipL, J.knL], [J.knL, J.ftL], [J.hipR, J.knR], [J.knR, J.ftR],
  // bracing so the torso keeps its shape
  [J.shL, J.hipL], [J.shR, J.hipR], [J.shL, J.hipR], [J.shR, J.hipL],
  [J.neck, J.shL], [J.neck, J.shR], [J.head, J.chest],
];
// soft limits: these pairs may not come closer than a fraction of rest
const LIMITS = [
  [J.hipL, J.ftL, 0.5], [J.hipR, J.ftR, 0.5], [J.shL, J.haL, 0.35], [J.shR, J.haR, 0.35],
  [J.head, J.pelvis, 0.85], [J.ftL, J.ftR, 0.2], [J.knL, J.knR, 0.15],
  // the spine folds forward more easily than back, and never through the legs
  [J.chest, J.knL, 0.5], [J.chest, J.knR, 0.5], [J.head, J.ftL, 0.45], [J.head, J.ftR, 0.45],
  [J.haL, J.hipL, 0.2], [J.haR, J.hipR, 0.2],
];
// muscle tone: at the moment of the crash the body is tense and only goes
// limp over a second or so, so it tumbles as a body rather than a rope
const TONE = [
  [J.hipL, J.ftL], [J.hipR, J.ftR], [J.shL, J.haL], [J.shR, J.haR], [J.chest, J.head],
  [J.pelvis, J.neck], [J.chest, J.elL], [J.chest, J.elR], [J.pelvis, J.knL], [J.pelvis, J.knR],
];
// contact radius of each joint: the body plus the loft of the baggy clothing
const RADIUS = [0.19, 0.2, 0.1, 0.14, 0.12, 0.1, 0.07, 0.12, 0.1, 0.07, 0.15, 0.14, 0.11, 0.15, 0.14, 0.11];
// inverse masses: the trunk carries the weight, hands and forearms are light,
// boots are heavy
const INV_MASS = [0.45, 0.5, 1.2, 1.1, 0.9, 1.5, 2.4, 0.9, 1.5, 2.4, 0.7, 1.0, 0.9, 0.7, 1.0, 0.9];
// sliding friction of clothing on snow, and how much of a hit bounces back
const MU_BODY = 0.5;
const BOUNCE = 0.18;

class Ragdoll {
  constructor(course) {
    this.course = course;
    this.p = [];
    this.o = [];
    this.rest = [];
    this.skis = [];
    this.active = false;
    this.contact = 0;
    this.impacts = [];
    this.n = new THREE.Vector3();
  }

  start(world, prev, dt, kick) {
    this.active = true;
    this.p = world.map((v) => v.clone());
    this.o = world.map((v, i) => {
      // previous position from the velocity at the moment of the crash
      const vel = v.clone().sub(prev[i]).divideScalar(Math.max(dt, 1e-3));
      vel.add(kick);
      return v.clone().sub(vel.multiplyScalar(1 / 120));
    });
    this.rest = BONES.map(([a, b]) => world[a].distanceTo(world[b]));
    this.limits = LIMITS.map(([a, b, k]) => world[a].distanceTo(world[b]) * k);
    this.tone = TONE.map(([a, b]) => world[a].distanceTo(world[b]));
    // strapped to a board, the feet stay a board's width apart
    this.extra = (this.board ? [[J.ftL, J.ftR], [J.knL, J.ftR], [J.knR, J.ftL]] : []).map(([a, b]) => [a, b, world[a].distanceTo(world[b])]);
    this.t = 0;
    this.hitT = 0;
  }

  addSki(a, b, vel) {
    const s = { p: [a.clone(), b.clone()], o: [], len: a.distanceTo(b), roll: Math.random() * 6 };
    s.o = s.p.map((q) => q.clone().sub(vel.clone().multiplyScalar(1 / 120)));
    this.skis.push(s);
  }

  step(dt) {
    const sub = Math.max(1, Math.round(dt * 120));
    const h = dt / sub;
    for (let k = 0; k < sub; k++) this.tick(h);
    this.t += dt;
  }

  // knees only bend one way: keep each knee in front of the line from hip to
  // foot, where front is the way the pelvis faces
  hinge(P, hip, kn, ft, fwd) {
    const a = P[hip];
    const b = P[ft];
    const k = P[kn];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const L2 = dx * dx + dy * dy + dz * dz || 1e-6;
    const t = ((k.x - a.x) * dx + (k.y - a.y) * dy + (k.z - a.z) * dz) / L2;
    const mx = a.x + dx * t;
    const my = a.y + dy * t;
    const mz = a.z + dz * t;
    const off = (k.x - mx) * fwd.x + (k.y - my) * fwd.y + (k.z - mz) * fwd.z;
    if (off < 0.015) {
      const push = 0.015 - off;
      k.x += fwd.x * push * 0.7;
      k.y += fwd.y * push * 0.7;
      k.z += fwd.z * push * 0.7;
      a.x -= fwd.x * push * 0.15;
      a.y -= fwd.y * push * 0.15;
      a.z -= fwd.z * push * 0.15;
      b.x -= fwd.x * push * 0.15;
      b.y -= fwd.y * push * 0.15;
      b.z -= fwd.z * push * 0.15;
    }
  }

  // push a point out of a capsule from a to b; returns the push normal or null
  capsule(p, o, ax, ay, az, bx, by, bz, r) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const L2 = dx * dx + dy * dy + dz * dz || 1e-6;
    const t = clamp(((p.x - ax) * dx + (p.y - ay) * dy + (p.z - az) * dz) / L2, 0, 1);
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const cz = az + dz * t;
    const ex = p.x - cx;
    const ey = p.y - cy;
    const ez = p.z - cz;
    const d = Math.hypot(ex, ey, ez);
    if (d >= r || d < 1e-5) return false;
    const nx = ex / d;
    const ny = ey / d;
    const nz = ez / d;
    p.x = cx + nx * r;
    p.y = cy + ny * r;
    p.z = cz + nz * r;
    this.collide(p, o, nx, ny, nz, 0.45);
    return true;
  }

  // a contact: kill the velocity into the surface (with a little bounce) and
  // slow the sliding part by Coulomb friction
  collide(p, o, nx, ny, nz, mu) {
    const vx = p.x - o.x;
    const vy = p.y - o.y;
    const vz = p.z - o.z;
    const vn = vx * nx + vy * ny + vz * nz;
    if (vn >= 0) return 0;
    let tx = vx - vn * nx;
    let ty = vy - vn * ny;
    let tz = vz - vn * nz;
    const vt = Math.hypot(tx, ty, tz);
    const slow = vt > 1e-7 ? Math.max(0, 1 - (mu * -vn) / vt) : 0;
    tx *= slow;
    ty *= slow;
    tz *= slow;
    const nvn = -vn * BOUNCE;
    o.x = p.x - (tx + nx * nvn);
    o.y = p.y - (ty + ny * nvn);
    o.z = p.z - (tz + nz * nvn);
    return -vn * 120;
  }

  tick(h) {
    const c = this.course;
    const g = -9.81 * h * h;
    const P = this.p;
    const O = this.o;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      const o = O[i];
      // air drag on a tumbling body is small; most of the slowing is the snow
      const vx = (p.x - o.x) * 0.999;
      const vy = (p.y - o.y) * 0.999;
      const vz = (p.z - o.z) * 0.999;
      o.copy(p);
      p.x += vx;
      p.y += vy + g;
      p.z += vz;
    }
    const toneK = 0.35 * Math.exp(-this.t / 0.7);
    // the way the pelvis faces, for the knee hinges
    const fwd = this.n;
    {
      const hl = P[J.hipL];
      const hr = P[J.hipR];
      const ch = P[J.chest];
      const pe = P[J.pelvis];
      const ax = hl.x - hr.x;
      const ay = hl.y - hr.y;
      const az = hl.z - hr.z;
      const ux = ch.x - pe.x;
      const uy = ch.y - pe.y;
      const uz = ch.z - pe.z;
      // across x up, pointing out of the rider's front
      fwd.set(ay * uz - az * uy, az * ux - ax * uz, ax * uy - ay * ux).normalize();
    }
    // nearby rails and props, gathered once per tick
    const s = -P[J.pelvis].z;
    const rails = this.railsNear || (this.railsNear = []);
    rails.length = 0;
    for (const r of c.rails) if (s > r.s0 - 4 && s < r.s1 + 4) rails.push(r);
    const props = c.propsNear ? c.propsNear(P[J.pelvis].z) : [];
    for (let it = 0; it < 8; it++) {
      for (let b = 0; b < BONES.length; b++) {
        const [i, j] = BONES[b];
        satisfyW(P[i], P[j], this.rest[b], INV_MASS[i], INV_MASS[j], 1);
      }
      for (const [i, j, r] of this.extra) satisfyW(P[i], P[j], r, INV_MASS[i], INV_MASS[j], 1);
      for (let l = 0; l < LIMITS.length; l++) {
        const [i, j] = LIMITS[l];
        const d = P[i].distanceTo(P[j]);
        if (d < this.limits[l]) satisfyW(P[i], P[j], this.limits[l], INV_MASS[i], INV_MASS[j], 1);
      }
      if (toneK > 0.01) {
        for (let l = 0; l < TONE.length; l++) {
          const [i, j] = TONE[l];
          satisfyW(P[i], P[j], this.tone[l], INV_MASS[i], INV_MASS[j], toneK);
        }
      }
      this.hinge(P, J.hipL, J.knL, J.ftL, fwd);
      this.hinge(P, J.hipR, J.knR, J.ftR, fwd);
      // rails, boxes, tubes and logs: a body slammed onto one hangs on it
      for (const r of rails) {
        const rr = Math.max(0.05, r.halfW * 0.85);
        for (const g of r.segs) {
          for (let i = 0; i < P.length; i++) {
            if (this.capsule(P[i], O[i], g.a.x, g.a.y - (r.halfW > 0.1 ? 0.06 : 0), g.a.z, g.b.x, g.b.y - (r.halfW > 0.1 ? 0.06 : 0), g.b.z, rr + RADIUS[i] * 0.75) && it === 0) this.hitT = 0.25;
          }
        }
      }
      // tree trunks and rocks
      for (const { o: q, kind } of props) {
        for (let i = 0; i < P.length; i++) {
          const p = P[i];
          if (kind === 'tree') {
            const tr = q.radius * 0.38 + RADIUS[i];
            if (p.y > q.y + 6 * q.s) continue;
            const dx = p.x - q.x;
            const dz = p.z - q.z;
            const d = Math.hypot(dx, dz);
            if (d < tr && d > 1e-4) {
              p.x = q.x + (dx / d) * tr;
              p.z = q.z + (dz / d) * tr;
              this.collide(p, O[i], dx / d, 0, dz / d, 0.6);
            }
          } else if (kind === 'rock') {
            const cy = q.y + 0.25 * q.s;
            const rr = q.radius * 0.85 + RADIUS[i];
            const dx = p.x - q.x;
            const dy = p.y - cy;
            const dz = p.z - q.z;
            const d = Math.hypot(dx, dy, dz);
            if (d < rr && d > 1e-4) {
              p.x = q.x + (dx / d) * rr;
              p.y = cy + (dy / d) * rr;
              p.z = q.z + (dz / d) * rr;
              this.collide(p, O[i], dx / d, dy / d, dz / d, 0.5);
            }
          }
        }
      }
      // the snow
      let contact = 0;
      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        const gh = c.H(p.x, p.z) + RADIUS[i] * 0.85;
        if (p.y < gh) {
          p.y = gh;
          const nrm = c.normal(p.x, p.z, this.nTmp || (this.nTmp = { x: 0, y: 1, z: 0 }));
          const hit = this.collide(p, O[i], nrm.x, nrm.y, nrm.z, MU_BODY);
          // ploughing through the snow bleeds off speed as well
          O[i].x = p.x - (p.x - O[i].x) * 0.993;
          O[i].z = p.z - (p.z - O[i].z) * 0.993;
          contact++;
          if (it === 0 && hit > 3.5 && (i === J.pelvis || i === J.chest || i === J.head || Math.random() < 0.25)) this.impacts.push({ p: p.clone(), v: hit });
          else if (it === 0) {
            const sp = Math.hypot(p.x - O[i].x, p.z - O[i].z) * 120;
            if (sp > 4 && Math.random() < 0.06) this.impacts.push({ p: p.clone(), v: 0 });
          }
        }
      }
      this.contact = contact;
    }
    // loose skis: a stick that tumbles and slides
    for (const s of this.skis) {
      for (let i = 0; i < 2; i++) {
        const p = s.p[i];
        const o = s.o[i];
        const vx = (p.x - o.x) * 0.997;
        const vy = (p.y - o.y) * 0.997;
        const vz = (p.z - o.z) * 0.997;
        o.copy(p);
        p.x += vx;
        p.y += vy + g;
        p.z += vz;
      }
      for (let it = 0; it < 4; it++) {
        satisfy(s.p[0], s.p[1], s.len, 1);
        for (let i = 0; i < 2; i++) {
          const p = s.p[i];
          const gh = c.H(p.x, p.z) + 0.03;
          if (p.y < gh) {
            p.y = gh;
            const nrm = c.normal(p.x, p.z, this.nTmp || (this.nTmp = { x: 0, y: 1, z: 0 }));
            this.collide(p, s.o[i], nrm.x, nrm.y, nrm.z, 0.12);
          }
        }
      }
      const sp = s.p[0].distanceTo(s.o[0]) * 120;
      s.roll += sp * 0.02;
    }
  }

  get pelvis() {
    return this.p[J.pelvis];
  }
}

function satisfy(a, b, rest, stiff) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const d = Math.hypot(dx, dy, dz) || 1e-6;
  const diff = ((d - rest) / d) * 0.5 * stiff;
  a.x += dx * diff;
  a.y += dy * diff;
  a.z += dz * diff;
  b.x -= dx * diff;
  b.y -= dy * diff;
  b.z -= dz * diff;
}

// the same with masses: the lighter end moves more
function satisfyW(a, b, rest, wa, wb, stiff) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const d = Math.hypot(dx, dy, dz) || 1e-6;
  const k = ((d - rest) / d / (wa + wb)) * stiff;
  a.x += dx * k * wa;
  a.y += dy * k * wa;
  a.z += dz * k * wa;
  b.x -= dx * k * wb;
  b.y -= dy * k * wb;
  b.z -= dz * k * wb;
}

// --- the physical layer ----------------------------------------------------------
// While riding, the upper body is not pinned to the animation: each joint hangs
// off its animated target on a damped spring and is pushed by the target's
// sudden accelerations, so landings, pops, rail slams and edge catches throw
// the chest, head and arms around with real inertia before the muscles (the
// springs) pull them back. Steady loads like a long carve are filtered out.
// [joint, natural frequency (rad/s), damping ratio, max offset (m)]
const FOLLOW = [
  [J.chest, 17, 0.62, 0.07],
  [J.neck, 15, 0.55, 0.09],
  [J.head, 12, 0.5, 0.12],
  [J.shL, 15, 0.58, 0.08],
  [J.shR, 15, 0.58, 0.08],
  [J.elL, 11, 0.45, 0.14],
  [J.elR, 11, 0.45, 0.14],
  [J.haL, 9, 0.4, 0.2],
  [J.haR, 9, 0.4, 0.2],
];
// parent of each followed joint, to keep bone lengths
const CHAIN = [
  [J.pelvis, J.chest], [J.chest, J.neck], [J.neck, J.head],
  [J.chest, J.shL], [J.chest, J.shR], [J.shL, J.elL], [J.elL, J.haL], [J.shR, J.elR], [J.elR, J.haR],
];

class Physical {
  constructor() {
    this.e = Array.from({ length: NJ }, () => new THREE.Vector3()); // offset from target
    this.ev = Array.from({ length: NJ }, () => new THREE.Vector3()); // its velocity
    this.pt = Array.from({ length: NJ }, () => new THREE.Vector3()); // last target
    this.tv = Array.from({ length: NJ }, () => new THREE.Vector3()); // target velocity
    this.slowA = Array.from({ length: NJ }, () => new THREE.Vector3()); // steady accel
    this.len = new Float32Array(CHAIN.length);
    this.ok = false;
    this.a = new THREE.Vector3();
    this.kick = 0;
  }

  reset(W) {
    for (let i = 0; i < NJ; i++) {
      this.e[i].set(0, 0, 0);
      this.ev[i].set(0, 0, 0);
      this.pt[i].copy(W[i]);
      this.tv[i].set(0, 0, 0);
      this.slowA[i].set(0, 0, 0);
    }
    this.ok = true;
  }

  // W holds the animated targets on entry and the physical joints on exit.
  // gain scales how hard accelerations push (lower in the air, where the
  // rider holds the body on purpose); handHold pins the hands for grabs.
  step(W, dt, gain, handHold) {
    if (!this.ok || dt <= 0) return this.reset(W);
    // a teleport (respawn, the lift) snaps back to the animation; riding at
    // any real speed moves the hips far less than this in one frame
    const jump = W[J.pelvis].distanceTo(this.pt[J.pelvis]);
    this.pt[J.pelvis].copy(W[J.pelvis]);
    if (jump > 1.5 + 45 * dt) return this.reset(W);
    for (let c = 0; c < CHAIN.length; c++) this.len[c] = W[CHAIN[c][0]].distanceTo(W[CHAIN[c][1]]);
    const a = this.a;
    const sub = Math.max(1, Math.ceil(dt * 240));
    const h = dt / sub;
    const kick = this.kick;
    this.kick = 0;
    for (const [j, w, z, max] of FOLLOW) {
      const nv = W[j].clone().sub(this.pt[j]).divideScalar(dt);
      a.subVectors(nv, this.tv[j]).divideScalar(dt);
      this.tv[j].copy(nv);
      this.pt[j].copy(W[j]);
      // high-pass: only sudden changes push the body; a held carve or a
      // long fall does not
      this.slowA[j].lerp(a, 1 - Math.exp(-dt / 0.22));
      a.sub(this.slowA[j]);
      if (a.lengthSq() > 2500 * 2500) a.setLength(2500);
      let g = gain;
      if (j === J.haL || j === J.haR || j === J.elL || j === J.elR) g *= 1 - handHold * (j === J.haL || j === J.haR ? 1 : 0.6);
      a.multiplyScalar(-g);
      const e = this.e[j];
      const v = this.ev[j];
      // an impact: the trunk and head are thrown down at once
      if (kick) v.y -= kick * (j === J.head ? 1 : j === J.neck ? 0.8 : j === J.chest ? 0.55 : 0.35);
      for (let k = 0; k < sub; k++) {
        // semi-implicit Euler on the damped spring
        v.x += (a.x - w * w * e.x - 2 * z * w * v.x) * h;
        v.y += (a.y - w * w * e.y - 2 * z * w * v.y) * h;
        v.z += (a.z - w * w * e.z - 2 * z * w * v.z) * h;
        e.x += v.x * h;
        e.y += v.y * h;
        e.z += v.z * h;
      }
      if (e.length() > max) {
        e.setLength(max);
        v.multiplyScalar(0.5);
      }
      W[j].add(e);
    }
    // restore bone lengths down each chain so the skeleton stays whole
    for (let c = 0; c < CHAIN.length; c++) {
      const [p, q] = CHAIN[c];
      const d = W[q].clone().sub(W[p]);
      const L = d.length() || 1e-6;
      W[q].copy(W[p]).addScaledVector(d, this.len[c] / L);
    }
  }
}

// --- the rider -------------------------------------------------------------------

export class Rider {
  // opts: { gear: 'ski' | 'board', stance: 'regular' | 'goofy', poles, look }
  constructor(scene, course, opts = {}) {
    this.scene = scene;
    this.course = course;
    this.group = new THREE.Group();
    this.group.name = 'rider';
    scene.add(this.group);
    this.local = Array.from({ length: NJ }, () => new THREE.Vector3());
    this.world = Array.from({ length: NJ }, () => new THREE.Vector3());
    this.prevWorld = Array.from({ length: NJ }, () => new THREE.Vector3());
    this.body = new THREE.Matrix4();
    this.ragdoll = new Ragdoll(course);
    this.phys = new Physical();
    this.mode = 'anim';
    // smoothed pose state
    this.s = {
      crouch: 0.3, tuck: 0, lean: 0, air: 0, grab: -1, grabAmt: 0, tuckAir: 0,
      armT: 0, comp: 0, bal: 0, rail: 0, flip: 0, spin: 0, tilt: 0, brake: 0,
      yaw: 0, upX: 0, upY: 1, upZ: 0, charge: 0, skiYaw: 0, look: 0,
      // one-shot and secondary motion
      pop: 0, landX: 0, landV: 0, flail: 0, flailT: 0, cheer: 0, cheerSide: -1, twist: 0,
      headP: 0, plantL: 0, plantR: 0, lastEdge: 0, press: 0, grabHeld: 0, prep: 0, idle: 0, railHop: 0,
      stumble: 0,
    };
    this.buildMeshes(Rider.config(opts));
    this.tmp = { q: new THREE.Quaternion(), m: new THREE.Matrix4(), v: new THREE.Vector3(), v2: new THREE.Vector3(), v3: new THREE.Vector3() };
    this.skiWorld = [new THREE.Matrix4(), new THREE.Matrix4()];
    this.skiTips = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
  }

  static config(opts) {
    if (typeof opts === 'number') opts = { look: lookFromOutfit(opts) };
    const gear = opts.gear === 'board' ? 'board' : 'ski';
    return {
      gear,
      goofy: opts.stance === 'goofy',
      poles: gear === 'ski' && opts.poles !== false,
      look: normalizeLook(opts.look),
    };
  }

  get board() {
    return this.cfg.gear === 'board';
  }

  buildMeshes(cfg) {
    this.cfg = cfg;
    const look = cfg.look;
    const o = { jacket: look.jacket, jacket2: look.jacket2, pants: look.pants, helmet: look.headColor, lens: look.lens, accent: css(look.gearColor) };
    this.outfit = o;
    const fabric = (color, rough = 0.82, kind = 'twill', rep = [4, 4], strength = 0.5) => {
      const tex = fabricNormal(kind).clone();
      tex.repeat.set(rep[0], rep[1]);
      tex.needsUpdate = true;
      return new THREE.MeshPhysicalMaterial({
        color, roughness: rough, metalness: 0,
        sheen: 0.45, sheenRoughness: 0.7, sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.25),
        normalMap: tex, normalScale: new THREE.Vector2(strength, strength),
      });
    };
    const M = {
      jacket: fabric(o.jacket, 0.62, 'quilt', [3, 2], 0.9),
      jacket2: fabric(o.jacket2, 0.66, 'quilt', [3, 1], 0.8),
      pants: fabric(o.pants, 0.86, 'twill', [2, 2], 0.6),
      pole: new THREE.MeshStandardMaterial({ color: 0x9ea3aa, metalness: 1, roughness: 0.28 }),
      grip: new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.7 }),
      glove: new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.55 }),
      helmet: new THREE.MeshPhysicalMaterial({ color: o.helmet, roughness: 0.45, clearcoat: 0.4, clearcoatRoughness: 0.5 }),
      lens: new THREE.MeshPhysicalMaterial({ color: o.lens, metalness: 1, roughness: 0.06, envMapIntensity: 1.6 }),
      frame: new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.5 }),
      gaiter: fabric(0x2c2f35, 0.9, 'twill', [3, 1], 0.4),
      boot: new THREE.MeshPhysicalMaterial({ color: 0x2a2d32, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
      buckle: new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 1, roughness: 0.3 }),
      ski: new THREE.MeshStandardMaterial({ map: skiTexture(o.accent, look.art), roughness: 0.38, metalness: 0.1 }),
      binding: new THREE.MeshStandardMaterial({ color: 0x1d1f23, roughness: 0.4, metalness: 0.4 }),
    };
    this.M = M;
    // the body itself: one skinned figure in full kit (body.js)
    this.figure = createBody(J, look);
    for (const m of this.figure.meshes) this.group.add(m);
    this.parts = [];
    this.boots = [];
    this.poles = [];
    this.skis = [];
    this.boardG = null;
    this.ragdoll.board = cfg.gear === 'board';
    if (cfg.gear === 'board') {
      this.buildBoard(M, look);
      return;
    }

    // boots and skis follow the ski frames
    const boot = new RoundedBoxGeometry(0.125, 0.2, 0.31, 3, 0.04);
    boot.translate(0, 0.09, 0.035);
    const cuff = new RoundedBoxGeometry(0.13, 0.12, 0.15, 3, 0.04);
    cuff.translate(0, 0.21, -0.02);
    const buckle = new THREE.BoxGeometry(0.135, 0.012, 0.03);
    this.boots = [0, 1].map(() => {
      const g = new THREE.Group();
      const b = new THREE.Mesh(boot, M.boot);
      const c = new THREE.Mesh(cuff, M.boot);
      b.castShadow = c.castShadow = true;
      g.add(b, c);
      for (const y of [0.14, 0.2, 0.25]) {
        const k = new THREE.Mesh(buckle, M.buckle);
        k.position.set(0, y, 0.06);
        g.add(k);
      }
      g.matrixAutoUpdate = false;
      this.group.add(g);
      return g;
    });
    // poles hang from the wrist straps: grip, shaft, basket, tip
    const poleGeo = mergeGeometries([
      new THREE.CylinderGeometry(0.0085, 0.0085, 1.08, 10).translate(0, -0.62, 0),
      new THREE.CylinderGeometry(0.004, 0.0085, 0.05, 8).translate(0, -1.18, 0),
    ]);
    const gripGeo = mergeGeometries([
      new THREE.CylinderGeometry(0.017, 0.014, 0.15, 14).translate(0, -0.07, 0),
      new THREE.SphereGeometry(0.019, 12, 8).scale(1, 0.6, 1),
    ]);
    const basketGeo = new THREE.CylinderGeometry(0.045, 0.03, 0.012, 16).translate(0, -1.08, 0);
    this.poles = (cfg.poles ? [0, 1] : []).map(() => {
      const g = new THREE.Group();
      const shaft = new THREE.Mesh(poleGeo, M.pole);
      const grip = new THREE.Mesh(gripGeo, M.grip);
      const basket = new THREE.Mesh(basketGeo, M.grip);
      shaft.castShadow = grip.castShadow = basket.castShadow = true;
      g.add(shaft, grip, basket);
      g.matrixAutoUpdate = false;
      this.group.add(g);
      return g;
    });
    const ski = skiGeometry();
    const binding = new RoundedBoxGeometry(0.085, 0.035, 0.42, 2, 0.012);
    binding.translate(0, 0.032, 0.0);
    this.skis = [0, 1].map(() => {
      const g = new THREE.Group();
      const s = new THREE.Mesh(ski, M.ski);
      s.castShadow = true;
      s.receiveShadow = true;
      const b = new THREE.Mesh(binding, M.binding);
      b.castShadow = true;
      g.add(s, b);
      g.matrixAutoUpdate = false;
      this.group.add(g);
      return g;
    });
  }

  // the board, its bindings and soft boots: one rigid group placed between the feet
  buildBoard(M, look) {
    const toe = this.cfg.goofy ? 1 : -1; // which side of the board (+X) the toes point to
    const g = new THREE.Group();
    const deck = new THREE.Mesh(boardGeometry(), new THREE.MeshStandardMaterial({ map: boardTexture(css(look.gearColor), '#17181c', look.art), roughness: 0.32, metalness: 0.08 }));
    deck.castShadow = deck.receiveShadow = true;
    g.add(deck);
    const plateM = new THREE.MeshStandardMaterial({ color: 0x1b1c20, roughness: 0.45, metalness: 0.2 });
    const strapM = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(look.gearColor).multiplyScalar(0.85), roughness: 0.5, clearcoat: 0.3 });
    const bootM = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(look.jacket2).lerp(new THREE.Color(0x222326), 0.55), roughness: 0.72, sheen: 0.3 });
    const soleM = new THREE.MeshStandardMaterial({ color: 0x101012, roughness: 0.9 });
    const laceM = new THREE.MeshStandardMaterial({ color: 0xe4e1da, roughness: 0.8 });
    // in each binding's frame: x across the board (toes toward `toe`), z along
    const plate = new RoundedBoxGeometry(0.29, 0.022, 0.19, 2, 0.008).translate(0, 0.025, 0);
    const disc = new THREE.CylinderGeometry(0.06, 0.06, 0.012, 24).translate(0, 0.02, 0);
    const high = new RoundedBoxGeometry(0.035, 0.22, 0.17, 3, 0.015).translate(-toe * 0.13, 0.15, 0).rotateZ(toe * 0.18);
    const sole = new RoundedBoxGeometry(0.31, 0.03, 0.12, 2, 0.012).translate(toe * 0.025, 0.05, 0);
    const boot = new RoundedBoxGeometry(0.29, 0.1, 0.115, 4, 0.04).translate(toe * 0.02, 0.105, 0);
    const shaft = new RoundedBoxGeometry(0.13, 0.2, 0.125, 4, 0.045).translate(-toe * 0.035, 0.21, 0);
    const lace = new RoundedBoxGeometry(0.11, 0.008, 0.05, 1, 0.003);
    const ankle = new THREE.TorusGeometry(0.075, 0.016, 8, 24, Math.PI).rotateY(Math.PI / 2).translate(-toe * 0.02, 0.16, 0);
    const toeStrap = new THREE.TorusGeometry(0.06, 0.013, 8, 20, Math.PI).rotateY(Math.PI / 2).translate(toe * 0.1, 0.09, 0);
    this.bindings = [];
    for (const side of [1, -1]) {
      const b = new THREE.Group();
      for (const [geo, mat] of [[plate, plateM], [disc, plateM], [high, plateM], [sole, soleM], [boot, bootM], [shaft, bootM], [ankle, strapM], [toeStrap, strapM]]) {
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = true;
        b.add(m);
      }
      for (let k = 0; k < 4; k++) {
        const l = new THREE.Mesh(lace, laceM);
        l.position.set(toe * (0.03 + k * 0.03) , 0.16 - k * 0.012, 0);
        l.rotation.z = toe * -0.5;
        b.add(l);
      }
      // duck stance: front foot +15, back foot -15 degrees
      b.position.set(0, 0.0, side * 0.26);
      b.rotation.y = side * 0.26;
      g.add(b);
      this.bindings.push(b);
    }
    g.matrixAutoUpdate = false;
    this.group.add(g);
    this.boardG = g;
    void M;
  }

  // rebuild for new gear, stance, poles or look
  setConfig(opts) {
    for (const m of this.figure.meshes) this.group.remove(m);
    this.figure.dispose();
    for (const b of this.boots) this.group.remove(b);
    for (const s of this.skis) this.group.remove(s);
    for (const p of this.poles) this.group.remove(p);
    if (this.boardG) this.group.remove(this.boardG);
    this.buildMeshes(Rider.config(opts));
  }

  setOutfit(i) {
    this.setConfig({ ...this.cfg, stance: this.cfg.goofy ? 'goofy' : 'regular', look: lookFromOutfit(i) });
  }

  // --- animation ------------------------------------------------------------------

  // react to what the skier just did: these start the one-shot motions
  onEvent(e) {
    const S = this.s;
    switch (e.type) {
      case 'takeoff':
        S.pop = e.popped ? 1 : 0.55;
        S.plantL = S.plantR = 0;
        break;
      case 'land': {
        if (e.crash) break;
        // the legs soak up the hit and spring back
        S.landV -= 1.1 + Math.min(e.impact, 14) * 0.26;
        S.prep = 0;
        // the head and shoulders keep going down a moment after the legs stop
        this.phys.kick += 0.1 + Math.min(e.impact, 14) * 0.03;
        if (e.quality === 'sketchy') {
          S.flail = 1;
          S.flailT = 0;
          S.stumble = 1;
        }
        const a = e.air;
        const big = a.time > 0.9 && (Math.abs(a.spin) > 5 || Math.abs(a.flip) > 5 || a.grabs.length > 0);
        if (e.quality === 'perfect' && big) {
          S.cheer = 1.7;
          S.cheerSide = Math.random() < 0.5 ? -1 : 1;
        }
        break;
      }
      case 'railOn':
        S.landV -= 1.2;
        S.railHop = 1;
        this.phys.kick += 0.35;
        break;
      case 'railOff':
        S.pop = 0.5;
        break;
    }
  }

  update(sk, input, dt, time) {
    const S = this.s;
    for (let i = 0; i < NJ; i++) this.prevWorld[i].copy(this.world[i]);

    if (sk.mode === 'crash') {
      if (this.mode !== 'ragdoll') this.startRagdoll(sk, dt);
      this.ragdoll.step(dt);
      for (let i = 0; i < NJ; i++) this.world[i].copy(this.ragdoll.p[i]);
      sk.ragdollDriven = true;
      sk.pos.x = this.ragdoll.pelvis.x;
      sk.pos.y = this.ragdoll.pelvis.y - 0.9;
      sk.pos.z = this.ragdoll.pelvis.z;
      this.placeParts();
      this.updateWind(dt, time);
      this.placePoles(null);
      if (this.board) this.placeBoard(false);
      else this.placeLooseSkis();
      return;
    }
    if (this.mode === 'ragdoll') {
      this.mode = 'anim';
      this.ragdoll.active = false;
      this.ragdoll.skis = [];
      sk.ragdollDriven = false;
      this.phys.ok = false;
    }

    const air = sk.mode === 'air';
    const rail = sk.mode === 'rail';
    const k = (rate) => 1 - Math.exp(-rate * dt);

    // pose targets
    let crouch = 0.32 + sk.compress * 0.55 + sk.charge * 0.45 + sk.tuck * 0.25;
    if (air) crouch = 0.25;
    if (rail) crouch = 0.36 + sk.compress * 0.4 + sk.charge * 0.4;
    S.crouch = lerp(S.crouch, clamp(crouch, 0, 1), k(air ? 6 : 12));
    S.tuck = lerp(S.tuck, sk.tuck, k(5));
    S.lean = lerp(S.lean, sk.lean, k(10));
    S.air = lerp(S.air, air ? 1 : 0, k(air ? 5 : 12));
    S.rail = lerp(S.rail, rail ? 1 : 0, k(10));
    S.brake = lerp(S.brake, sk.mode === 'ground' ? sk.brake : 0, k(6));
    S.charge = lerp(S.charge, sk.charge, k(10));
    const a = sk.air;
    const g = air && a.grab >= 0 ? a.grab : -1;
    if (g >= 0) S.grab = g;
    S.grabAmt = lerp(S.grabAmt, air && a ? a.grabAmt : 0, k(18));
    if (S.grabAmt < 0.02 && g < 0) S.grab = -1;
    // tuck in the air when rotating
    const rotating = air ? clamp(Math.abs(a.spinRate) / 7 + Math.abs(a.flipRate) / 5, 0, 1) : 0;
    S.tuckAir = lerp(S.tuckAir, air ? 0.25 + rotating * 0.55 : 0, k(7));
    S.bal = lerp(S.bal, rail ? sk.rail.bal : 0, k(14));
    S.armT += dt * (1 + sk.speed * 0.05);

    // landing: a damped spring on the legs, a little bounce after a big hit
    S.landV += (-150 * S.landX - 15 * S.landV) * dt;
    S.landX = clamp(S.landX + S.landV * dt, -0.15, 0.75);
    // pop: legs snap straight and arms swing up, then it fades
    S.pop = Math.max(0, S.pop - dt * 3.2);
    S.railHop = Math.max(0, S.railHop - dt * 4);
    // sketchy landing: arms windmill for balance
    S.flailT += dt;
    S.flail = Math.max(0, S.flail - dt * 0.85);
    // a fist in the air after a clean, big trick
    S.cheer = Math.max(0, S.cheer - dt);
    if (sk.mode !== 'ground' || sk.brake > 0.3) S.cheer = Math.min(S.cheer, 0.3);
    // upper-body twist: wound against the spin before the pop, leading it in the air
    let tw = 0;
    if (air && a) tw = clamp(a.spinRate / 9, -1, 1) * 0.55;
    else if (!air && !rail) tw = -clamp(sk.chargeSpin, -1, 1) * sk.charge * 0.75 + S.lean * 0.12;
    if (rail) tw = -S.bal * 0.25;
    S.twist = lerp(S.twist, tw, k(air ? 9 : 7));
    // grabs get tweaked harder the longer they are held
    S.grabHeld = air && a && a.grab >= 0 ? S.grabHeld + dt : Math.max(0, S.grabHeld - dt * 4);
    // spotting: the head tucks in a flip, then looks for the landing
    let hp = 0;
    let prep = 0;
    if (air && a) {
      hp = clamp(Math.abs(a.flipRate) / 6, 0, 1) * 0.35;
      const gh = this.course.H(sk.pos.x, sk.pos.z);
      const above = sk.pos.y - gh;
      if (sk.vel.y < -1 && above < 3.5 && Math.abs(a.flipRate) < 3) {
        prep = clamp(1 - above / 3.5, 0, 1);
        hp = Math.max(hp, prep * 0.3);
      }
    }
    S.headP = lerp(S.headP, hp, k(8));
    S.prep = lerp(S.prep, prep, k(10));
    // pole plants at the start of each turn on the groomer
    if (this.poles.length && sk.mode === 'ground' && sk.speed > 6 && sk.brake < 0.3 && sk.tuck < 0.4) {
      const e = sign(sk.edge * 1.0) * (Math.abs(sk.edge) > 0.12 ? 1 : 0);
      if (e !== 0 && e !== S.lastEdge) {
        // the inside hand plants (a positive edge turns to the rider's right)
        if (e > 0) S.plantR = 1;
        else S.plantL = 1;
      }
      if (e !== 0) S.lastEdge = e;
    }
    S.plantL = Math.max(0, S.plantL - dt * 3);
    S.plantR = Math.max(0, S.plantR - dt * 3);
    S.press = lerp(S.press, sk.mode === 'ground' || sk.mode === 'air' ? sk.press || 0 : rail ? sk.rail.press || 0 : 0, k(10));
    // standing nearly still: taller, breathing
    S.idle = lerp(S.idle, sk.mode === 'ground' && sk.speed < 2.5 ? 1 : 0, k(2));

    // orientation: yaw, flip, spin, ground normal
    const n = this.course.normal(sk.pos.x, sk.pos.z);
    if (air) {
      // the body leans back toward vertical in the air
      S.upX = lerp(S.upX, 0, k(3));
      S.upY = lerp(S.upY, 1, k(3));
      S.upZ = lerp(S.upZ, 0, k(3));
    } else if (rail) {
      S.upX = lerp(S.upX, 0, k(12));
      S.upY = lerp(S.upY, 1, k(12));
      S.upZ = lerp(S.upZ, 0, k(12));
    } else {
      S.upX = lerp(S.upX, n.x, k(14));
      S.upY = lerp(S.upY, n.y, k(14));
      S.upZ = lerp(S.upZ, n.z, k(14));
    }
    const yaw = sk.bodyYaw();
    // hockey stop: skis swing across the fall line
    const brakeYaw = S.brake * 1.25 * (sk.edge >= 0 ? 1 : -1);
    const flip = air ? a.flip : 0;
    S.flip = air ? flip : lerp(S.flip, 0, k(10));
    S.tilt = air ? a.tilt : lerp(S.tilt, 0, k(8));

    this.solvePose(sk, time);

    // body matrix: align with the surface, yaw, then flip about the hips
    const T = this.tmp;
    const up = T.v.set(S.upX, S.upY, S.upZ).normalize();
    const qAlign = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), up);
    const qYaw = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI - yaw + brakeYaw);
    // bank into the turn about the forward axis
    const bank = air ? 0 : -S.lean * (this.board ? 0.5 : 0.42) * (sk.sw ? -1 : 1);
    const qBank = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), rail ? -S.bal * 0.35 : bank);
    let qFlip;
    let qTilt;
    if (this.board) {
      // a snowboarder flips heels over head: about the board's length, the
      // direction depending on which way the rider faces
      const faces = (this.cfg.goofy ? -1 : 1) * ((air ? a.sw0 : sk.sw) ? -1 : 1);
      qFlip = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -faces * S.flip);
      qTilt = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), S.tilt);
    } else {
      qFlip = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -S.flip);
      qTilt = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), S.tilt);
    }
    const q = qAlign.multiply(qYaw).multiply(qBank).multiply(qTilt).multiply(qFlip);
    // rotate around the centre of mass in the air
    const com = air ? 0.85 : 0;
    const M = this.body;
    M.makeRotationFromQuaternion(q);
    const pivot = T.v2.set(0, com, 0).applyQuaternion(q);
    // a butter pivots on the pressed end, not the feet
    let bx = 0;
    let bz = 0;
    if (sk.mode === 'ground' && sk.butter) {
      const cz = (sk.press >= 0 ? 1 : -1) * (this.board ? 0.62 : 0.72);
      const y0 = yaw - sk.butter;
      bx = cz * (Math.sin(y0) - Math.sin(yaw));
      bz = -cz * (Math.cos(y0) - Math.cos(yaw));
    }
    M.setPosition(sk.pos.x - pivot.x + up.x * com + bx, sk.pos.y - pivot.y + up.y * com, sk.pos.z - pivot.z + up.z * com + bz);
    this.bodyQuat = q;

    for (let i = 0; i < NJ; i++) this.world[i].copy(this.local[i]).applyMatrix4(M);
    // the physical layer: inertia on the upper body. Strongest on the snow
    // and after a sketchy landing, held back in the air and in grabs.
    S.stumble = Math.max(0, S.stumble - dt * 1.6);
    const gain = (air ? 0.05 : rail ? 0.16 : 0.12) * (1 + S.stumble * 1.8);
    this.phys.step(this.world, dt, gain, Math.max(S.grabAmt, S.rail * 0.3, S.plantL, S.plantR));
    this.placeParts();
    this.updateWind(dt, time);
    this.placePoles(q);
    if (this.board) this.placeBoard(true);
    else this.placeSkis();
  }

  // each pole hangs from its hand: in the body frame it trails down and back,
  // in a crash it swings from the strap and never sinks into the snow
  placePoles(q) {
    if (!this.poles.length) return;
    const W = this.world;
    const S = this.s;
    for (let i = 0; i < 2; i++) {
      const hand = W[i === 0 ? J.haL : J.haR];
      const elbow = W[i === 0 ? J.elL : J.elR];
      const side = i === 0 ? 1 : -1;
      const fore = hand.clone().sub(elbow).normalize();
      let dir;
      if (q) {
        // tucked tight in the air and on rails, planted further back when riding
        const back = lerp(0.5, 0.95, Math.max(S.air, S.tuck));
        const plant = Math.sin((i === 0 ? S.plantL : S.plantR) * Math.PI);
        dir = new THREE.Vector3(side * 0.12, -1, lerp(-back, 0.45, plant)).normalize().applyQuaternion(q);
        dir.addScaledVector(fore, 0.25).normalize();
      } else {
        dir = fore.multiplyScalar(0.6).add(new THREE.Vector3(0, -1, 0)).normalize();
      }
      const top = hand.clone().addScaledVector(fore.lengthSq() > 0 ? hand.clone().sub(elbow).normalize() : dir, 0.06);
      // keep the tip above the snow
      const tip = top.clone().addScaledVector(dir, 1.2);
      const gh = this.course.H(tip.x, tip.z) + 0.02;
      if (tip.y < gh) {
        tip.y = gh;
        dir.copy(tip).sub(top).normalize();
      }
      const m = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir));
      m.setPosition(top);
      this.poles[i].matrix.copy(m);
      this.poles[i].matrixWorldNeedsUpdate = true;
    }
  }

  solvePose(sk, time) {
    const S = this.s;
    const L = this.local;
    const air = S.air;
    const board = this.board;
    // on a board the pose is solved facing the toe edge with the board along
    // the rider's left-right axis; n is the nose side (+X is the rider's left)
    const n = this.cfg.goofy ? -1 : 1;
    const g = S.grab;
    const ga = S.grabAmt;
    // a held grab gets tweaked: pulled further out of line
    const tw = 1 + sstep(0.25, 0.9, S.grabHeld) * 0.7;
    let lift = air * (0.1 + S.tuckAir * 0.32);
    let pressUp = 0;
    const pr = S.press;

    if (!board) {
      // feet and skis
      let fz = 0;
      let feetSpread = 0.135;
      let liftL = 0;
      let liftR = 0;
      // grab tweaks of the legs
      if (g === 3 || g === 9) {
        // Japan: knees forward, skis pulled up behind; Lui Kang kicks one leg out
        lift += ga * 0.18;
        fz -= ga * 0.2;
        if (g === 9) {
          liftR -= ga * 0.22;
          liftL += ga * 0.06;
        }
      } else if (g === 2 || g === 6) {
        // Tail and Blunt: legs pushed forward so the tails come within reach
        fz += ga * (g === 6 ? 0.26 : 0.18);
        lift += ga * (g === 6 ? 0.16 : 0.08);
      } else if (g === 8) {
        // Nose: knees to the chest so the tips are in reach
        lift += ga * 0.28;
        fz += ga * 0.05;
      } else if (g === 4 || g === 5) {
        lift += ga * 0.2;
        feetSpread += ga * 0.04;
      } else if (g >= 0) {
        lift += ga * 0.14;
      }
      // presses: sitting back on the tails or forward over the noses; the
      // skis pivot on the end that stays on the snow, so the feet rise
      const prA = Math.abs(pr) * 0.32;
      pressUp = Math.sin(prA) * 0.86;
      lift += pressUp;
      fz += pr * (1 - Math.cos(prA)) * 0.86;
      L[J.ftL].set(feetSpread, 0.11 + lift + liftL, fz);
      L[J.ftR].set(-feetSpread, 0.11 + lift + liftR, fz);
      // rail: feet stay close together
      if (S.rail > 0) {
        L[J.ftL].x = lerp(L[J.ftL].x, 0.11, S.rail);
        L[J.ftR].x = lerp(L[J.ftR].x, -0.11, S.rail);
      }
    } else {
      // board: feet on the binding discs; a press pivots the board on one end
      const half = 0.26;
      const a2 = Math.abs(pr) * 0.3;
      const pivot = BOARD_L * 0.46;
      // height of a point x along the board (x * n toward the nose)
      const hAt = (x) => (pr ? (pivot - Math.sign(pr) * n * x) * Math.sin(a2) : 0);
      let fF = { y: 0, z: 0 }; // front foot offsets
      let fB = { y: 0, z: 0 }; // back foot
      if (g === 4) {
        // Method: the board is pulled up behind the rider
        lift += ga * 0.2;
        fF.z -= ga * 0.22 * tw;
        fB.z -= ga * 0.22 * tw;
        fF.y += ga * 0.12 * tw;
      } else if (g === 9) {
        // Japan: front knee tucked, nose pulled down behind
        lift += ga * 0.16;
        fF.y += ga * 0.12;
        fF.z -= ga * 0.12 * tw;
      } else if (g === 5 || g === 6) {
        lift += ga * 0.2;
        fF.z -= ga * 0.08;
        fB.z -= ga * 0.08;
      } else if (g === 3) {
        // Nose: front leg tucked, back leg extended (a nose bone with tweak)
        lift += ga * 0.18;
        fF.y += ga * 0.12;
        fB.y -= ga * 0.08 * tw;
      } else if (g === 2 || g === 8) {
        lift += ga * 0.18;
        fB.y += ga * 0.12;
        fF.y -= ga * 0.06 * tw;
      } else if (g === 7) {
        // Crail: back knee drives forward, nose comes up to the hand
        lift += ga * 0.2;
        fB.y += ga * 0.1;
        fF.z += ga * 0.06;
      } else if (g >= 0) {
        lift += ga * 0.2;
      }
      // any grab pulls the board up toward the hands
      lift += ga * 0.2;
      pressUp = Math.min(hAt(half), hAt(-half));
      lift += pressUp * 0.2;
      const front = n > 0 ? J.ftL : J.ftR;
      const back = n > 0 ? J.ftR : J.ftL;
      L[front].set(n * half, 0.11 + lift + hAt(n * half) + fF.y, fF.z);
      L[back].set(-n * half, 0.11 + lift + hAt(-n * half) + fB.y, fB.z);
    }

    // pelvis height from the crouch
    const c = clamp(S.crouch + (board ? 0.1 : 0) + S.landX - S.pop * 0.3 + S.prep * 0.12 - S.idle * 0.18 + S.railHop * 0.1 + Math.abs(S.press) * 0.12, 0, 1.15);
    const legLen = LEN.thigh + LEN.shin;
    const footY = (L[J.ftL].y + L[J.ftR].y) * 0.5;
    const hipH = board
      ? 0.11 + Math.sqrt(Math.max(0.2, (legLen * (0.96 - c * 0.3)) ** 2 - 0.15 * 0.15)) + Math.max(0, footY - 0.11 - lift) * 0.8
      : 0.11 + legLen * (0.97 - c * 0.34 - S.tuck * 0.12) + pressUp * 0.8;
    // hips shift back over the tails in a tail press, forward in a nose press
    const pz = board ? -0.03 - c * 0.06 : -0.05 - c * 0.08 - S.tuck * 0.04 + S.press * 0.16;
    // lateral angulation: hips move inside the turn; on a board, toward the nose in a nose press
    const px = board ? S.press * n * 0.1 : -S.lean * 0.06;
    L[J.pelvis].set(px, hipH, pz);
    L[J.hipL].set(px + 0.1, hipH - 0.03, pz);
    L[J.hipR].set(px - 0.1, hipH - 0.03, pz);

    // spine: forward lean grows with crouch and tuck; the upper body
    // counter-leans against the bank to stay over the edges
    const flail = S.flail * S.flail;
    const breathe = Math.sin(time * 2.1) * 0.015 * (0.3 + S.idle);
    const fwd = (board ? 0.08 : 0.22) + c * (board ? 0.36 : 0.5) + S.tuck * 0.55 + air * S.tuckAir * 0.35 + ga * (board ? 0.45 : 0.25) - S.pop * 0.18 + (board ? 0 : S.press * 0.35) + breathe + Math.sin(S.flailT * 7) * 0.12 * flail;
    const side = (board ? -S.press * n * 0.3 : S.lean * 0.25) - S.bal * 0.3 + Math.sin(S.flailT * 9.5) * 0.22 * flail;
    const spine = new THREE.Vector3(Math.sin(side) * Math.cos(fwd), Math.cos(fwd) * Math.cos(side), Math.sin(fwd));
    L[J.chest].copy(L[J.pelvis]).addScaledVector(spine, 0.36);
    L[J.neck].copy(L[J.chest]).addScaledVector(spine, 0.14);
    // head stays more upright, eyes ahead
    const headDir = new THREE.Vector3(spine.x * 0.4 + (board ? n * 0.18 : 0), 1, spine.z * 0.35 + S.headP).normalize();
    L[J.head].copy(L[J.neck]).addScaledVector(headDir, 0.14);

    // shoulder line
    const right = new THREE.Vector3(1, 0, 0).sub(spine.clone().multiplyScalar(spine.x)).normalize();
    L[J.shL].copy(L[J.chest]).addScaledVector(right, 0.2).addScaledVector(spine, 0.02);
    L[J.shR].copy(L[J.chest]).addScaledVector(right, -0.2).addScaledVector(spine, 0.02);
    // upper-body twist about the spine, kept small while a hand is on a ski;
    // a snowboarder's shoulders open toward the nose
    const twist = S.twist * (1 - ga * 0.6) + (board ? n * 0.45 * (1 - S.rail * 0.5) * (1 - ga * 0.5) : 0);
    const qTw = new THREE.Quaternion().setFromAxisAngle(spine, twist);
    for (const j of [J.chest, J.neck, J.head, J.shL, J.shR]) L[j].sub(L[J.pelvis]).applyQuaternion(qTw).add(L[J.pelvis]);

    // knees: forward over the skis, or toward the toe edge and each other on a board
    const tL = L[J.ftL].clone();
    const tR = L[J.ftR].clone();
    ik(L[J.hipL], tL, LEN.thigh, LEN.shin, board ? V(-0.3, 0, 1) : V(0.15, 0, 1), L[J.knL]);
    ik(L[J.hipR], tR, LEN.thigh, LEN.shin, board ? V(0.3, 0, 1) : V(-0.15, 0, 1), L[J.knR]);
    L[J.ftL].copy(tL);
    L[J.ftR].copy(tR);

    // hands
    const sway = Math.sin(time * 1.7) * 0.02;
    const ride = 1 - Math.max(air, S.rail);
    let hl;
    let hr;
    if (board) {
      // leading arm out over the nose, trailing hand relaxed by the back hip
      const lead = V(n * 0.44, hipH + 0.14 + sway, 0.2);
      const trail = V(-n * 0.3, hipH - 0.02 - sway, 0.16);
      hl = n > 0 ? lead : trail;
      hr = n > 0 ? trail : lead;
      // carving: hands drop toward the inside edge
      hl.z -= S.lean * 0.1;
      hr.z -= S.lean * 0.1;
    } else {
      hl = V(0.33, hipH + 0.06 + c * 0.05 - S.lean * 0.08 + sway, 0.36 + c * 0.1);
      hr = V(-0.33, hipH + 0.06 + c * 0.05 + S.lean * 0.08 - sway, 0.36 + c * 0.1);
      // without poles the hands ride a little wider and lower
      if (!this.poles.length) {
        hl.x += 0.06;
        hr.x -= 0.06;
        hl.z -= 0.06;
        hr.z -= 0.06;
      }
    }
    // tuck: hands together in front of the chin
    hl.lerp(V(0.12, hipH + 0.12, 0.5), S.tuck * ride);
    hr.lerp(V(-0.12, hipH + 0.12, 0.5), S.tuck * ride);
    // rail: arms out for balance, see-sawing with the balance
    if (S.rail > 0) {
      hl.lerp(V(0.62, hipH + 0.32 - S.bal * 0.35, 0.12), S.rail);
      hr.lerp(V(-0.62, hipH + 0.32 + S.bal * 0.35, 0.12), S.rail);
    }
    // air: arms wrap in the direction of the spin
    if (air > 0) {
      const sp = sk.air ? clamp(sk.air.spinRate / 8, -1, 1) : 0;
      hl.lerp(V(0.36 - sp * 0.25, hipH + 0.28, 0.22 + sp * 0.2), air);
      hr.lerp(V(-0.36 - sp * 0.25, hipH + 0.28, 0.22 - sp * 0.2), air);
    }
    // pop charge: hands drop and come forward
    hl.y -= S.charge * 0.12;
    hr.y -= S.charge * 0.12;
    // the pop: arms swing up and forward with the legs
    hl.y += S.pop * 0.28;
    hr.y += S.pop * 0.28;
    hl.z += S.pop * 0.12;
    hr.z += S.pop * 0.12;
    // reaching forward for the landing
    hl.lerp(V(0.34, hipH + 0.22, 0.48), S.prep * 0.7 * (1 - ga));
    hr.lerp(V(-0.34, hipH + 0.22, 0.48), S.prep * 0.7 * (1 - ga));
    // presses and butters: arms out for balance, forward over a nose press
    if (Math.abs(S.press) > 0.02) {
      const pa = Math.abs(S.press);
      if (board) {
        hl.lerp(V(0.55, hipH + 0.25 + S.press * n * 0.1, 0.15), pa * 0.8);
        hr.lerp(V(-0.55, hipH + 0.25 - S.press * n * 0.1, 0.15), pa * 0.8);
      } else {
        hl.lerp(V(0.5, hipH + 0.3, 0.2 + S.press * 0.25), pa * 0.8);
        hr.lerp(V(-0.5, hipH + 0.3, 0.2 + S.press * 0.25), pa * 0.8);
      }
    }
    // pole plants: the hand flicks forward and down
    hl.add(V(0, -0.1, 0.22).multiplyScalar(Math.sin(S.plantL * Math.PI)));
    hr.add(V(0, -0.1, 0.22).multiplyScalar(Math.sin(S.plantR * Math.PI)));
    // arms follow the twisted torso
    hl.sub(L[J.pelvis]).applyQuaternion(qTw).add(L[J.pelvis]);
    hr.sub(L[J.pelvis]).applyQuaternion(qTw).add(L[J.pelvis]);
    // a sketchy landing: both arms windmill
    if (flail > 0.001) {
      const t = S.flailT * 13;
      hl.add(V(0.12, Math.sin(t) * 0.42 + 0.25, Math.cos(t) * 0.3).multiplyScalar(flail));
      hr.add(V(-0.12, Math.sin(t + 2.4) * 0.42 + 0.25, Math.cos(t + 2.4) * 0.3).multiplyScalar(flail));
    }
    // grabs: hands to points on the skis or the board
    if (g >= 0 && ga > 0.01) {
      let tl = null;
      let tr = null;
      if (board) {
        const fy = (L[J.ftL].y + L[J.ftR].y) * 0.5 - 0.07;
        const fz = (L[J.ftL].z + L[J.ftR].z) * 0.5;
        // a point on the board: along (toward the nose), edge +1 toe / -1 heel
        const at = (along, edge) => {
          const t = clamp(along / 0.52 + 0.5, -0.9, 1.9);
          const front = n > 0 ? L[J.ftL] : L[J.ftR];
          const back = n > 0 ? L[J.ftR] : L[J.ftL];
          return V(lerp(back.x, front.x, t), lerp(back.y, front.y, t) - 0.07, fz + edge * 0.15);
        };
        void fy;
        // front hand is the one on the nose side
        const F = (v) => (n > 0 ? (tl = v) : (tr = v));
        const R = (v) => (n > 0 ? (tr = v) : (tl = v));
        if (g === 0) R(at(-0.04, 1)); // Indy
        else if (g === 1) F(at(0.06, -1)); // Melon
        else if (g === 2) R(at(-0.72, 0)); // Tail
        else if (g === 3) F(at(0.72, 0)); // Nose
        else if (g === 4) F(at(0.1, -1)); // Method
        else if (g === 5) R(at(-0.1, -1)); // Stalefish
        else if (g === 6) R(at(0.02, -1)); // Roast Beef
        else if (g === 7) R(at(0.42, 1)); // Crail
        else if (g === 8) F(at(-0.6, 1)); // Seatbelt
        else if (g === 9) F(at(0.22, 1)); // Japan
        else if (g === 10) F(at(0.0, 1)); // Mute
      } else {
        const skiL = L[J.ftL];
        const skiR = L[J.ftR];
        const at = (foot, dx, dz) => V(foot.x + dx, foot.y - 0.02, foot.z + dz);
        if (g === 0) tl = at(skiR, -0.02, 0.2); // Mute: left hand to the right ski
        else if (g === 1) tr = at(skiR, -0.07, 0.04); // Safety: right hand, right ski
        else if (g === 2) tr = at(skiR, -0.03, -0.62); // Tail
        else if (g === 3) tl = at(skiL, 0.02, 0.3); // Japan
        else if (g === 4) {
          tl = at(skiL, 0.02, 0.18);
          tr = at(skiR, -0.02, 0.18);
        } else if (g === 5) {
          // Octograb: both hands, each to the opposite ski
          tl = at(skiR, 0.0, 0.22);
          tr = at(skiL, 0.0, 0.22);
        } else if (g === 6) tr = at(skiR, -0.03, -0.42); // Blunt: up the tail
        else if (g === 7) tl = at(skiR, -0.02, -0.5); // Seatbelt: across to the tail
        else if (g === 8) tr = at(skiR, -0.02, 0.68); // Nose
        else if (g === 9) tl = at(skiL, 0.02, 0.3); // Lui Kang
        else if (g === 10) tr = at(skiL, 0.03, -0.12); // Critical: across, behind the boot
      }
      if (tl) hl.lerp(tl, ga);
      if (tr) hr.lerp(tr, ga);
      // free hand goes up and out
      if (tl && !tr) hr.lerp(V(-0.55, hipH + 0.55, -0.05), ga);
      if (tr && !tl) hl.lerp(V(0.55, hipH + 0.55, -0.05), ga);
    }
    // celebration: a fist pumped into the air, rising fast and easing down
    if (S.cheer > 0) {
      const ck = sstep(1.7, 1.45, S.cheer) * sstep(0, 0.45, S.cheer);
      const pump = Math.sin(time * 9) * 0.04;
      const fy = L[J.head].y + 0.32 + pump;
      if (S.cheerSide > 0) hr.lerp(V(-0.22, fy, 0.12), ck);
      else hl.lerp(V(0.22, fy, 0.12), ck);
    }
    L[J.haL].copy(hl);
    L[J.haR].copy(hr);
    ik(L[J.shL], L[J.haL], LEN.upper, LEN.fore, V(0.6, -0.5, -0.6), L[J.elL]);
    ik(L[J.shR], L[J.haR], LEN.upper, LEN.fore, V(-0.6, -0.5, -0.6), L[J.elR]);

    if (board) {
      // turn the whole rider sideways on the board: their left goes to the
      // nose for a regular stance, their right for goofy
      const qS = this.tmp.q.setFromAxisAngle(V(0, 1, 0), -n * Math.PI / 2);
      for (let i = 0; i < NJ; i++) L[i].applyQuaternion(qS);
      this.skiPose = null;
      return;
    }

    // ski orientation in the local frame
    const pitch = ({ 3: -0.45, 9: -0.45, 2: 0.35, 6: 0.5, 0: -0.12, 7: 0.2, 8: -0.3 }[g] || 0) * ga * tw + S.press * 0.32;
    const roll = ({ 3: 0.5, 9: 0.5, 1: -0.2, 10: -0.3 }[g] || 0) * ga * tw;
    const cross = ({ 3: 0.35, 9: 0.2, 0: 0.12, 1: 0.1, 5: 0.5, 10: 0.25 }[g] || 0) * ga * tw;
    this.skiPose = { pitch, roll, cross };
  }

  // place every body part between its two world joints
  placeParts() {
    this.figure.pose(this.world);
  }

  // airflow over the body from how fast the hips are moving, smoothed
  updateWind(dt, time) {
    if (!this.windV) {
      this.windV = new THREE.Vector3();
      this.hipV = new THREE.Vector3();
      this.sway = new THREE.Vector3();
      this.swayV = new THREE.Vector3();
      this.swayA = new THREE.Vector3();
    }
    if (dt > 0) {
      const v = this.tmp.v.subVectors(this.prevWorld[J.pelvis], this.world[J.pelvis]).divideScalar(dt);
      if (v.lengthSq() < 60 * 60) {
        this.windV.lerp(v, 1 - Math.exp(-8 * dt));
        // loose cloth swings on a soft spring driven by the hips' acceleration
        // (the velocity here is the airflow, the reverse of the motion)
        const acc = this.swayA.subVectors(this.hipV, v).divideScalar(dt);
        this.hipV.copy(v);
        if (acc.lengthSq() > 400 * 400) acc.setLength(400);
        const w = 12;
        const z = 0.32;
        const sub = Math.max(1, Math.ceil(dt * 240));
        const h = dt / sub;
        for (let k = 0; k < sub; k++) {
          this.swayV.x += (-acc.x * 0.16 - w * w * this.sway.x - 2 * z * w * this.swayV.x) * h;
          this.swayV.y += (-acc.y * 0.16 - w * w * this.sway.y - 2 * z * w * this.swayV.y) * h;
          this.swayV.z += (-acc.z * 0.16 - w * w * this.sway.z - 2 * z * w * this.swayV.z) * h;
          this.sway.addScaledVector(this.swayV, h);
        }
        if (this.sway.length() > 0.06) {
          this.sway.setLength(0.06);
          this.swayV.multiplyScalar(0.6);
        }
      } else {
        this.hipV.set(0, 0, 0);
      }
    }
    this.figure.setWind(this.windV, time);
    this.figure.setSway(this.sway);
  }

  placeSkis() {
    const S = this.s;
    const W = this.world;
    const q = this.bodyQuat;
    const sp = this.skiPose || { pitch: 0, roll: 0, cross: 0 };
    for (let i = 0; i < 2; i++) {
      const foot = W[i === 0 ? J.ftL : J.ftR];
      const side = i === 0 ? 1 : -1;
      const ql = new THREE.Quaternion().setFromEuler(new THREE.Euler(sp.pitch, sp.cross * side, sp.roll * side, 'YXZ'));
      const qq = q.clone().multiply(ql);
      const m = new THREE.Matrix4().makeRotationFromQuaternion(qq);
      // the boot sits with the ankle above the binding
      const off = new THREE.Vector3(0, -0.11, 0).applyQuaternion(qq);
      m.setPosition(foot.x + off.x, foot.y + off.y, foot.z + off.z);
      this.skis[i].matrix.copy(m);
      this.skis[i].matrixWorldNeedsUpdate = true;
      const bm = m.clone();
      const boff = new THREE.Vector3(0, 0.022, -0.03).applyQuaternion(qq);
      bm.setPosition(foot.x + off.x + boff.x, foot.y + off.y + boff.y, foot.z + off.z + boff.z);
      this.boots[i].matrix.copy(bm);
      this.boots[i].matrixWorldNeedsUpdate = true;
      this.skiWorld[i].copy(m);
      // tip and tail for track and spray effects
      this.skiTips[i * 2].set(0, 0, 0.88).applyMatrix4(m);
      this.skiTips[i * 2 + 1].set(0, 0, -0.88).applyMatrix4(m);
    }
    void S;
  }

  // the board sits under both feet, so it follows grabs, presses and the ragdoll
  placeBoard(anim) {
    const W = this.world;
    const n = this.cfg.goofy ? -1 : 1;
    const front = W[n > 0 ? J.ftL : J.ftR];
    const back = W[n > 0 ? J.ftR : J.ftL];
    const T = this.tmp;
    const z = T.v.subVectors(front, back).normalize();
    let up;
    if (anim) up = T.v2.set(0, 1, 0).applyQuaternion(this.bodyQuat);
    else {
      up = T.v2.addVectors(W[J.knL], W[J.knR]).sub(front).sub(back).normalize();
    }
    const x = T.v3.crossVectors(up, z).normalize();
    const y = new THREE.Vector3().crossVectors(z, x);
    const m = this.boardG.matrix;
    m.makeBasis(x, y, z);
    m.setPosition(
      (front.x + back.x) * 0.5 - y.x * 0.112,
      (front.y + back.y) * 0.5 - y.y * 0.112,
      (front.z + back.z) * 0.5 - y.z * 0.112
    );
    this.boardG.matrixWorldNeedsUpdate = true;
    this.skiWorld[0].copy(m);
    this.skiWorld[1].copy(m);
    // the two edges stand in for the ski tracks
    const h = BOARD_L * 0.46;
    this.skiTips[0].set(0.1, 0, h).applyMatrix4(m);
    this.skiTips[1].set(0.1, 0, -h).applyMatrix4(m);
    this.skiTips[2].set(-0.1, 0, h).applyMatrix4(m);
    this.skiTips[3].set(-0.1, 0, -h).applyMatrix4(m);
  }

  startRagdoll(sk, dt) {
    this.mode = 'ragdoll';
    const c = sk.crash;
    const v = new THREE.Vector3(c.vel.x, c.vel.y, c.vel.z);
    // a tree or a rock stops the body dead and throws it back
    if (c.kind === 'tree' || c.kind === 'rock') v.set(-v.x * 0.25, 1.5, -v.z * 0.25);
    const R = () => (Math.random() - 0.5) * 2;
    // tumble: a spin about a random horizontal axis through the hips
    const axis = new THREE.Vector3(R(), 0.2 * R(), R()).normalize();
    const spin = 2 + Math.min(6, v.length() * 0.25);
    const pelvis = this.world[J.pelvis];
    // a rail slam stops the shins dead at the bar while the rest keeps going,
    // so the body pitches over it
    const legs = new Set([J.hipL, J.hipR, J.knL, J.knR, J.ftL, J.ftR]);
    const slam = c.kind === 'rail';
    const prev = this.world.map((p, i) => {
      const r = p.clone().sub(pelvis);
      const tang = new THREE.Vector3().crossVectors(axis, r).multiplyScalar(slam ? spin * 0.3 : spin);
      const vi = slam && legs.has(i) ? v.clone().multiplyScalar(i === J.hipL || i === J.hipR ? 0.55 : 0.1) : v;
      return p.clone().sub(vi.clone().add(tang).multiplyScalar(dt));
    });
    this.ragdoll.start(this.world, prev, dt, new THREE.Vector3(R() * 0.8, 0.8, R() * 0.8));
    this.ragdoll.skis = [];
    // skis release: they keep the rider's speed and tumble on their own (a
    // board stays strapped on)
    for (let i = 0; i < (this.board ? 0 : 2); i++) {
      const a = this.skiTips[i * 2].clone();
      const b = this.skiTips[i * 2 + 1].clone();
      const vel = v.clone().multiplyScalar(0.9).add(new THREE.Vector3(R() * 3, 1 + Math.random() * 2, R() * 3));
      this.ragdoll.addSki(a, b, vel);
    }
  }

  placeLooseSkis() {
    const W = this.world;
    for (let i = 0; i < 2; i++) {
      const s = this.ragdoll.skis[i];
      if (!s) continue;
      const a = s.p[0];
      const b = s.p[1];
      const z = b.clone().sub(a).normalize().negate();
      let up = new THREE.Vector3(Math.sin(s.roll), Math.cos(s.roll), 0);
      const x = new THREE.Vector3().crossVectors(up, z).normalize();
      if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
      up = new THREE.Vector3().crossVectors(z, x).normalize();
      const m = new THREE.Matrix4().makeBasis(x, up, z);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      m.setPosition(mid);
      this.skis[i].matrix.copy(m);
      this.skis[i].matrixWorldNeedsUpdate = true;
      // boots stay with the feet, pointing along the shins
      const foot = W[i === 0 ? J.ftL : J.ftR];
      const knee = W[i === 0 ? J.knL : J.knR];
      const yv = knee.clone().sub(foot).normalize();
      const fz = new THREE.Vector3(0, 0, 1).sub(yv.clone().multiplyScalar(yv.z)).normalize();
      const fx = new THREE.Vector3().crossVectors(yv, fz);
      const bm = new THREE.Matrix4().makeBasis(fx, yv, fz);
      bm.setPosition(foot.x - yv.x * 0.09, foot.y - yv.y * 0.09, foot.z - yv.z * 0.09);
      this.boots[i].matrix.copy(bm);
      this.boots[i].matrixWorldNeedsUpdate = true;
    }
  }

  get com() {
    return this.world[J.pelvis];
  }

  get headPos() {
    return this.world[J.head];
  }

  // where the tracks and spray come from
  skiContact(i) {
    return this.skiTips[i * 2].clone().add(this.skiTips[i * 2 + 1]).multiplyScalar(0.5);
  }

  takeImpacts() {
    const r = this.ragdoll.impacts;
    this.ragdoll.impacts = [];
    return r;
  }
}

export { J };
void wrapPI;
void damp;
