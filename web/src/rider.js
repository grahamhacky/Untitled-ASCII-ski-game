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
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function skiTexture(accent) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 1024;
  const g = c.getContext('2d');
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

export const OUTFITS = [
  { name: 'Ember', jacket: 0xa8341a, jacket2: 0x1c1f24, pants: 0x30353d, helmet: 0xe6e4df, lens: 0xff8a33, accent: '#e35a24' },
  { name: 'Glacier', jacket: 0x3d6f9e, jacket2: 0xe4e6e8, pants: 0xd8d6cf, helmet: 0x1c1e22, lens: 0x6fb7ff, accent: '#58a6ff' },
  { name: 'Forest', jacket: 0x3f5a3a, jacket2: 0xc9b98f, pants: 0x1d2024, helmet: 0x2f3337, lens: 0xffc04d, accent: '#d6b25a' },
  { name: 'Mono', jacket: 0xe9e9e6, jacket2: 0x18191b, pants: 0x18191b, helmet: 0x18191b, lens: 0xc8d2e0, accent: '#f2f2f2' },
];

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
];
const RADIUS = [0.14, 0.15, 0.08, 0.13, 0.08, 0.07, 0.06, 0.08, 0.07, 0.06, 0.1, 0.08, 0.08, 0.1, 0.08, 0.08];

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
    this.t = 0;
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

  tick(h) {
    const c = this.course;
    const g = -9.81 * h * h;
    const P = this.p;
    const O = this.o;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      const o = O[i];
      const vx = (p.x - o.x) * 0.998;
      const vy = (p.y - o.y) * 0.998;
      const vz = (p.z - o.z) * 0.998;
      o.copy(p);
      p.x += vx;
      p.y += vy + g;
      p.z += vz;
    }
    for (let it = 0; it < 8; it++) {
      for (let b = 0; b < BONES.length; b++) {
        const [i, j] = BONES[b];
        satisfy(P[i], P[j], this.rest[b], 1);
      }
      for (let l = 0; l < LIMITS.length; l++) {
        const [i, j] = LIMITS[l];
        const d = P[i].distanceTo(P[j]);
        if (d < this.limits[l]) satisfy(P[i], P[j], this.limits[l], 1);
      }
      // the snow
      let contact = 0;
      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        const gh = c.H(p.x, p.z) + RADIUS[i] * 0.7;
        if (p.y < gh) {
          const pen = gh - p.y;
          p.y = gh;
          // friction: pull the old position toward the new one along the surface
          const o = O[i];
          const k = 0.12 + pen * 2;
          o.x = lerp(o.x, p.x, clamp(k, 0, 0.6));
          o.z = lerp(o.z, p.z, clamp(k, 0, 0.6));
          const vy = p.y - o.y;
          if (vy > 0) o.y = p.y - vy * 0.2;
          contact++;
          if (it === 0) {
            const sp = Math.hypot(p.x - o.x, p.z - o.z) / (1 / 120);
            if (sp > 4 && Math.random() < 0.08) this.impacts.push(p.clone());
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
            const o = s.o[i];
            o.x = lerp(o.x, p.x, 0.06);
            o.z = lerp(o.z, p.z, 0.06);
            const vy = p.y - o.y;
            if (vy > 0) o.y = p.y - vy * 0.3;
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

// --- the rider -------------------------------------------------------------------

export class Rider {
  constructor(scene, course, outfitIndex = 0) {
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
    this.mode = 'anim';
    // smoothed pose state
    this.s = {
      crouch: 0.3, tuck: 0, lean: 0, air: 0, grab: -1, grabAmt: 0, tuckAir: 0,
      armT: 0, comp: 0, bal: 0, rail: 0, flip: 0, spin: 0, tilt: 0, brake: 0,
      yaw: 0, upX: 0, upY: 1, upZ: 0, charge: 0, skiYaw: 0, look: 0,
      // one-shot and secondary motion
      pop: 0, landX: 0, landV: 0, flail: 0, flailT: 0, cheer: 0, cheerSide: -1, twist: 0,
      headP: 0, plantL: 0, plantR: 0, lastEdge: 0, press: 0, grabHeld: 0, prep: 0, idle: 0, railHop: 0,
    };
    this.buildMeshes(outfitIndex);
    this.tmp = { q: new THREE.Quaternion(), m: new THREE.Matrix4(), v: new THREE.Vector3(), v2: new THREE.Vector3(), v3: new THREE.Vector3() };
    this.skiWorld = [new THREE.Matrix4(), new THREE.Matrix4()];
    this.skiTips = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
  }

  buildMeshes(oi) {
    const o = OUTFITS[oi % OUTFITS.length];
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
      ski: new THREE.MeshStandardMaterial({ map: skiTexture(o.accent), roughness: 0.38, metalness: 0.1 }),
      binding: new THREE.MeshStandardMaterial({ color: 0x1d1f23, roughness: 0.4, metalness: 0.4 }),
    };
    this.M = M;
    // the body itself: one skinned figure in full kit (body.js)
    this.figure = createBody(J, o);
    for (const m of this.figure.meshes) this.group.add(m);
    this.parts = [];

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
    this.poles = [0, 1].map(() => {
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

  setOutfit(i) {
    for (const m of this.figure.meshes) this.group.remove(m);
    this.figure.dispose();
    for (const b of this.boots) this.group.remove(b);
    for (const s of this.skis) this.group.remove(s);
    for (const p of this.poles) this.group.remove(p);
    this.buildMeshes(i);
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
        if (e.quality === 'sketchy') {
          S.flail = 1;
          S.flailT = 0;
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
      this.placeLooseSkis();
      return;
    }
    if (this.mode === 'ragdoll') {
      this.mode = 'anim';
      this.ragdoll.active = false;
      this.ragdoll.skis = [];
      sk.ragdollDriven = false;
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
    if (sk.mode === 'ground' && sk.speed > 6 && sk.brake < 0.3 && sk.tuck < 0.4) {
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
    S.press = lerp(S.press, sk.mode === 'ground' || sk.mode === 'air' ? sk.press || 0 : 0, k(10));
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
    const bank = air ? 0 : -S.lean * 0.42 * (sk.sw ? -1 : 1);
    const qBank = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), rail ? -S.bal * 0.35 : bank);
    const qFlip = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -S.flip);
    const qTilt = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), S.tilt);
    const q = qAlign.multiply(qYaw).multiply(qBank).multiply(qTilt).multiply(qFlip);
    // rotate around the centre of mass in the air
    const com = air ? 0.85 : 0;
    const M = this.body;
    M.makeRotationFromQuaternion(q);
    const pivot = T.v2.set(0, com, 0).applyQuaternion(q);
    M.setPosition(sk.pos.x - pivot.x + up.x * com, sk.pos.y - pivot.y + up.y * com + (rail ? 0.0 : 0), sk.pos.z - pivot.z + up.z * com);
    this.bodyQuat = q;

    for (let i = 0; i < NJ; i++) this.world[i].copy(this.local[i]).applyMatrix4(M);
    this.placeParts();
    this.updateWind(dt, time);
    this.placePoles(q);
    this.placeSkis();
  }

  // each pole hangs from its hand: in the body frame it trails down and back,
  // in a crash it swings from the strap and never sinks into the snow
  placePoles(q) {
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
    // feet and skis
    const stance = 0.135;
    let lift = air * (0.1 + S.tuckAir * 0.32);
    const g = S.grab;
    const ga = S.grabAmt;
    let fz = 0;
    let feetSpread = stance;
    // grab tweaks of the legs
    if (g === 3) {
      // Japan: knees forward, skis pulled up behind
      lift += ga * 0.18;
      fz -= ga * 0.2;
    } else if (g === 2) {
      // Tail: legs pushed forward so the tails come within reach
      fz += ga * 0.18;
      lift += ga * 0.08;
    } else if (g === 4) {
      lift += ga * 0.2;
      feetSpread += ga * 0.04;
    } else if (g >= 0) {
      lift += ga * 0.14;
    }
    // presses: sitting back on the tails or forward over the noses; the
    // skis pivot on the end that stays on the snow, so the feet rise
    const pr = S.press;
    const prA = Math.abs(pr) * 0.32;
    const pressUp = Math.sin(prA) * 0.86;
    lift += pressUp;
    fz += pr * (1 - Math.cos(prA)) * 0.86;
    L[J.ftL].set(feetSpread, 0.11 + lift, fz);
    L[J.ftR].set(-feetSpread, 0.11 + lift, fz);
    // rail: feet stay close together
    if (S.rail > 0) {
      L[J.ftL].x = lerp(L[J.ftL].x, 0.11, S.rail);
      L[J.ftR].x = lerp(L[J.ftR].x, -0.11, S.rail);
    }

    // pelvis height from the crouch
    const c = clamp(S.crouch + S.landX - S.pop * 0.3 + S.prep * 0.12 - S.idle * 0.18 + S.railHop * 0.1 + Math.abs(S.press) * 0.12, 0, 1.15);
    const legLen = LEN.thigh + LEN.shin;
    const hipH = 0.11 + legLen * (0.97 - c * 0.34 - S.tuck * 0.12) + pressUp * 0.8;
    // hips shift back over the tails in a tail press, forward in a nose press
    const pz = -0.05 - c * 0.08 - S.tuck * 0.04 + S.press * 0.16;
    // lateral angulation: hips move inside the turn
    const px = -S.lean * 0.06;
    L[J.pelvis].set(px, hipH, pz);
    L[J.hipL].set(px + 0.1, hipH - 0.03, pz);
    L[J.hipR].set(px - 0.1, hipH - 0.03, pz);

    // spine: forward lean grows with crouch and tuck; the upper body
    // counter-leans against the bank to stay over the edges
    const flail = S.flail * S.flail;
    const breathe = Math.sin(time * 2.1) * 0.015 * (0.3 + S.idle);
    const fwd = 0.22 + c * 0.5 + S.tuck * 0.55 + air * S.tuckAir * 0.35 + ga * 0.25 - S.pop * 0.18 + S.press * 0.35 + breathe + Math.sin(S.flailT * 7) * 0.12 * flail;
    const side = S.lean * 0.25 - S.bal * 0.3 + Math.sin(S.flailT * 9.5) * 0.22 * flail;
    const spine = new THREE.Vector3(Math.sin(side) * Math.cos(fwd), Math.cos(fwd) * Math.cos(side), Math.sin(fwd));
    L[J.chest].copy(L[J.pelvis]).addScaledVector(spine, 0.36);
    L[J.neck].copy(L[J.chest]).addScaledVector(spine, 0.14);
    // head stays more upright, eyes ahead
    const headDir = new THREE.Vector3(spine.x * 0.4, 1, spine.z * 0.35 + S.headP).normalize();
    L[J.head].copy(L[J.neck]).addScaledVector(headDir, 0.14);

    // shoulder line
    const right = new THREE.Vector3(1, 0, 0).sub(spine.clone().multiplyScalar(spine.x)).normalize();
    L[J.shL].copy(L[J.chest]).addScaledVector(right, 0.2).addScaledVector(spine, 0.02);
    L[J.shR].copy(L[J.chest]).addScaledVector(right, -0.2).addScaledVector(spine, 0.02);
    // upper-body twist about the spine, kept small while a hand is on a ski
    const twist = S.twist * (1 - ga * 0.6);
    const qTw = new THREE.Quaternion().setFromAxisAngle(spine, twist);
    for (const j of [J.chest, J.neck, J.head, J.shL, J.shR]) L[j].sub(L[J.pelvis]).applyQuaternion(qTw).add(L[J.pelvis]);

    // knees
    const tL = L[J.ftL].clone();
    const tR = L[J.ftR].clone();
    ik(L[J.hipL], tL, LEN.thigh, LEN.shin, V(0.15, 0, 1), L[J.knL]);
    ik(L[J.hipR], tR, LEN.thigh, LEN.shin, V(-0.15, 0, 1), L[J.knR]);
    L[J.ftL].copy(tL);
    L[J.ftR].copy(tR);

    // hands
    const sway = Math.sin(time * 1.7) * 0.02;
    const ride = 1 - Math.max(air, S.rail);
    const hl = V(0.33, hipH + 0.06 + c * 0.05 - S.lean * 0.08 + sway, 0.36 + c * 0.1);
    const hr = V(-0.33, hipH + 0.06 + c * 0.05 + S.lean * 0.08 - sway, 0.36 + c * 0.1);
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
    // presses: arms out for balance, forward over a nose press
    if (Math.abs(S.press) > 0.02) {
      const pa = Math.abs(S.press);
      hl.lerp(V(0.5, hipH + 0.3, 0.2 + S.press * 0.25), pa * 0.8);
      hr.lerp(V(-0.5, hipH + 0.3, 0.2 + S.press * 0.25), pa * 0.8);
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
    // grabs: hand to a point on a ski
    if (g >= 0 && ga > 0.01) {
      const skiL = L[J.ftL];
      const skiR = L[J.ftR];
      const at = (foot, dx, dz) => V(foot.x + dx, foot.y - 0.02, foot.z + dz);
      let tl = null;
      let tr = null;
      if (g === 0) tl = at(skiR, -0.02, 0.2); // Mute: left hand to the right ski
      else if (g === 1) tr = at(skiR, -0.07, 0.04); // Safety: right hand, right ski
      else if (g === 2) tr = at(skiR, -0.03, -0.62); // Tail
      else if (g === 3) tl = at(skiL, 0.02, 0.3); // Japan
      else if (g === 4) {
        tl = at(skiL, 0.02, 0.18);
        tr = at(skiR, -0.02, 0.18);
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

    // ski orientation in the local frame
    // a held grab gets tweaked: the skis are pulled further out of line
    const tw = 1 + sstep(0.25, 0.9, S.grabHeld) * 0.7;
    const pitch = (g === 3 ? -0.45 * ga : g === 2 ? 0.35 * ga : g === 0 ? -0.12 * ga : 0) * tw + S.press * 0.32;
    const roll = (g === 3 ? 0.5 * ga : g === 1 ? -0.2 * ga : 0) * tw;
    const cross = (g === 3 ? 0.35 * ga : g === 0 ? 0.12 * ga : g === 1 ? 0.1 * ga : 0) * tw;
    this.skiPose = { pitch, roll, cross };
  }

  // place every body part between its two world joints
  placeParts() {
    this.figure.pose(this.world);
  }

  // airflow over the body from how fast the hips are moving, smoothed
  updateWind(dt, time) {
    if (!this.windV) this.windV = new THREE.Vector3();
    if (dt > 0) {
      const v = this.tmp.v.subVectors(this.prevWorld[J.pelvis], this.world[J.pelvis]).divideScalar(dt);
      if (v.lengthSq() < 60 * 60) this.windV.lerp(v, 1 - Math.exp(-8 * dt));
    }
    this.figure.setWind(this.windV, time);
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
    const prev = this.world.map((p) => {
      const r = p.clone().sub(pelvis);
      const tang = new THREE.Vector3().crossVectors(axis, r).multiplyScalar(spin);
      return p.clone().sub(v.clone().add(tang).multiplyScalar(dt));
    });
    this.ragdoll.start(this.world, prev, dt, new THREE.Vector3(R() * 0.8, 0.8, R() * 0.8));
    this.ragdoll.skis = [];
    // skis release: they keep the rider's speed and tumble on their own
    for (let i = 0; i < 2; i++) {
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
