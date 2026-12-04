// Snow effects: spray, powder clouds and lumps of snow from the skis, ski
// tracks pressed into the snow (yours and earlier skiers'), wind-blown snow,
// breath vapour and falling snow around the camera.

import * as THREE from 'three';
import { clamp, lerp, mulberry32 } from './util.js';

// --- particles -----------------------------------------------------------------

const particleVert = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aShade;
varying float vAlpha;
varying float vShade;
uniform float uScale;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = aSize * uScale / -mvPosition.z;
  vAlpha = aAlpha;
  vShade = aShade;
  #include <fog_vertex>
}`;

const particleFrag = /* glsl */ `
varying float vAlpha;
varying float vShade;
uniform vec3 uSun;
uniform vec3 uSky;
uniform float uSoft;
#include <fog_pars_fragment>
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  if (r > 1.0) discard;
  float a = pow(1.0 - r, uSoft) * vAlpha;
  // a little self-shading: the lower side of each puff is in its own shadow
  float lit = 0.75 + 0.25 * (0.5 - d.y);
  vec3 col = mix(uSky, uSun, vShade * lit);
  gl_FragColor = vec4(col, a);
  #include <fog_fragment>
}`;

class ParticlePool {
  constructor(max, soft, sunCol, skyCol) {
    this.max = max;
    this.n = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grav = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aShade = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('aSize', this.aSize);
    g.setAttribute('aAlpha', this.aAlpha);
    g.setAttribute('aShade', this.aShade);
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uScale: { value: 600 }, uSun: { value: sunCol.clone() }, uSky: { value: skyCol.clone() }, uSoft: { value: soft } },
      ]),
      vertexShader: particleVert,
      fragmentShader: particleFrag,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.shade = new Float32Array(max);
  }

  emit(x, y, z, vx, vy, vz, life, s0, s1, a0, drag = 1.5, grav = 6, shade = 1) {
    let i;
    if (this.n < this.max) i = this.n++;
    else i = Math.floor(Math.random() * this.max);
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = 0;
    this.maxLife[i] = life;
    this.size0[i] = s0;
    this.size1[i] = s1;
    this.alpha0[i] = a0;
    this.drag[i] = drag;
    this.grav[i] = grav;
    this.shade[i] = shade;
  }

  update(dt, ground) {
    let w = 0;
    const P = this.aPos.array;
    const S = this.aSize.array;
    const A = this.aAlpha.array;
    const SH = this.aShade.array;
    for (let i = 0; i < this.n; i++) {
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) continue;
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= k;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt;
      this.vel[i * 3 + 2] *= k;
      let x = this.pos[i * 3] + this.vel[i * 3] * dt;
      let y = this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt;
      let z = this.pos[i * 3 + 2] + this.vel[i * 3 + 2] * dt;
      if (ground) {
        const gh = ground(x, z);
        if (y < gh) {
          y = gh;
          this.vel[i * 3 + 1] = 0;
          this.vel[i * 3] *= 0.5;
          this.vel[i * 3 + 2] *= 0.5;
        }
      }
      // compact: copy into slot w
      if (w !== i) {
        this.vel[w * 3] = this.vel[i * 3];
        this.vel[w * 3 + 1] = this.vel[i * 3 + 1];
        this.vel[w * 3 + 2] = this.vel[i * 3 + 2];
        this.life[w] = this.life[i];
        this.maxLife[w] = this.maxLife[i];
        this.size0[w] = this.size0[i];
        this.size1[w] = this.size1[i];
        this.alpha0[w] = this.alpha0[i];
        this.drag[w] = this.drag[i];
        this.grav[w] = this.grav[i];
        this.shade[w] = this.shade[i];
      }
      this.pos[w * 3] = x;
      this.pos[w * 3 + 1] = y;
      this.pos[w * 3 + 2] = z;
      const t = this.life[w] / this.maxLife[w];
      P[w * 3] = x;
      P[w * 3 + 1] = y;
      P[w * 3 + 2] = z;
      S[w] = lerp(this.size0[w], this.size1[w], Math.sqrt(t));
      A[w] = this.alpha0[w] * (1 - t) * clamp(t * 12, 0, 1);
      SH[w] = this.shade[w];
      w++;
    }
    this.n = w;
    this.points.geometry.setDrawRange(0, w);
    this.aPos.needsUpdate = true;
    this.aSize.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.aShade.needsUpdate = true;
  }
}

// --- tracks ----------------------------------------------------------------------
//
// Each ski (and a sliding body) leaves a ribbon on the snow. The ribbon is not
// painted on: its shader treats the middle as a groove pressed into the snow
// and the edges as the low berm the ski pushed aside, and lights that relief
// with a real slope, so the track reads as a dent from any angle. Groomed
// hardpack takes a shallow, glazed print; powder a deep trench.

const trackVert = /* glsl */ `
attribute vec3 aSide;
attribute vec4 aTr;
varying vec3 vSideW;
varying vec4 vTr;
varying vec3 vNW;`;

const trackFrag = /* glsl */ `
varying vec3 vSideW;
varying vec4 vTr;
varying vec3 vNW;
// relief across the ribbon: r is 0 on the centre line and 1 at the groove
// edge, the berm sits just outside it
float trackH(float r) {
  // a flat, pressed floor with firm walls
  float groove = -(1.0 - smoothstep(0.68, 1.02, r));
  float berm = 0.35 * exp(-pow((r - 1.16) / 0.17, 2.0));
  return groove + berm;
}`;

class Tracks {
  constructor(max, opts = {}) {
    this.max = max;
    this.slots = opts.slots || 3;
    // each edge of the ribbon sits on the snow under it, so a track across a
    // slope is tilted with the slope, not buried in it
    this.H = opts.H;
    this.pos = new Float32Array(max * 4 * 3);
    this.nrm = new Float32Array(max * 4 * 3);
    this.side = new Float32Array(max * 4 * 3);
    this.tr = new Float32Array(max * 4 * 4);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) {
      const a = i * 4;
      // counter-clockwise from above, so the ribbon faces up
      idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6);
    }
    const g = new THREE.BufferGeometry();
    const dyn = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(opts.static ? THREE.StaticDrawUsage : THREE.DynamicDrawUsage);
    this.aPos = dyn(this.pos, 3);
    this.aNrm = dyn(this.nrm, 3);
    this.aSide = dyn(this.side, 3);
    this.aTr = dyn(this.tr, 4);
    g.setAttribute('position', this.aPos);
    g.setAttribute('normal', this.aNrm);
    g.setAttribute('aSide', this.aSide);
    g.setAttribute('aTr', this.aTr);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    this.geo = g;
    this.mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + trackVert)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSideW = aSide;\nvTr = aTr;\nvNW = normal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + trackFrag)
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
float trR = abs(vTr.x) * 1.9;
float trD = vTr.z;
float deep = clamp(trD / 0.06, 0.0, 1.0);
// packed snow at the bottom of the groove sees less sky; fresh crumbs on the berm are bright
float inG = 1.0 - smoothstep(0.85, 1.05, trR);
diffuseColor.rgb = vec3(0.93, 0.95, 0.985);
diffuseColor.rgb *= mix(1.0, mix(0.8, 0.97, smoothstep(0.0, 1.0, trR)), inG * (0.35 + 0.65 * deep));
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.94, 0.97, 1.03), inG * deep);
// the floor hides the corduroy it flattened; the berm only shades the edge
diffuseColor.a = vTr.y * (1.0 - smoothstep(1.3, 1.75, trR)) * mix(0.55, 1.0, inG);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
// a ski glazes the hardpack it slides over
roughnessFactor = mix(0.66, 0.42 + 0.22 * deep, inG);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
{
  float e = 0.03;
  float dhdr = (trackH(trR + e) - trackH(max(trR - e, 0.0))) / (trR + e - max(trR - e, 0.0));
  // slope across the ribbon in metres per metre
  float slope = dhdr * trD / max(vTr.w, 0.01) * sign(vTr.x);
  vec3 wn = normalize(normalize(vNW) - normalize(vSideW) * slope);
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
}`
        );
    };
    this.mat.customProgramCacheKey = () => 'senje-tracks-v2';
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
    this.head = 0;
    this.count = 0;
    this.last = new Array(this.slots).fill(null);
  }

  // add a segment for slot i from its last point to p. side is the unit
  // vector across the track, width the half-width of the groove, depth how
  // far it is pressed in (metres), n the snow normal there.
  add(i, p, side, width, alpha, depth, n, minStep = 0.3) {
    const prev = this.last[i];
    const W = width * 1.9;
    const cur = { x: p.x, y: p.y, z: p.z, sx: side.x * W, sz: side.z * W, ux: side.x, uz: side.z, nx: n.x, ny: n.y, nz: n.z, a: alpha, d: depth, w: width };
    if (this.H) {
      cur.yl = this.H(p.x - cur.sx, p.z - cur.sz) + 0.012;
      cur.yr = this.H(p.x + cur.sx, p.z + cur.sz) + 0.012;
      cur.y = this.H(p.x, p.z) + 0.012;
    }
    if (prev) {
      const dx = cur.x - prev.x;
      const dz = cur.z - prev.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minStep * minStep) return;
      if (d2 > 9) {
        this.last[i] = cur;
        return;
      }
      const k = this.head;
      const P = this.pos;
      const N = this.nrm;
      const S = this.side;
      const T = this.tr;
      const put = (v, q, s) => {
        const o = (k * 4 + v) * 3;
        P[o] = q.x + q.sx * s;
        P[o + 1] = s < 0 ? (q.yl ?? q.y) : (q.yr ?? q.y);
        P[o + 2] = q.z + q.sz * s;
        N[o] = q.nx;
        N[o + 1] = q.ny;
        N[o + 2] = q.nz;
        S[o] = q.ux;
        S[o + 1] = 0;
        S[o + 2] = q.uz;
        const t = (k * 4 + v) * 4;
        T[t] = s;
        T[t + 1] = q.a;
        T[t + 2] = q.d;
        T[t + 3] = q.w;
      };
      put(0, prev, -1);
      put(1, prev, 1);
      put(2, cur, -1);
      put(3, cur, 1);
      this.head = (this.head + 1) % this.max;
      this.count = Math.min(this.max, this.count + 1);
      this.dirty = true;
    }
    this.last[i] = cur;
  }

  cut(i) {
    this.last[i] = null;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    for (const a of [this.aPos, this.aNrm, this.aSide, this.aTr]) a.needsUpdate = true;
    this.geo.setDrawRange(0, this.count * 6);
  }

  clear() {
    this.tr.fill(0);
    this.count = 0;
    this.head = 0;
    this.last.fill(null);
    this.dirty = true;
    this.flush();
  }
}

// Earlier skiers' tracks: sweeping turns down the piste and through the
// powder at the sides, kept clear of the park features and rails.
function oldTracks(course, count) {
  const R = mulberry32((course.def.seed || 1) * 31 + 7);
  const segs = [];
  const paths = [];
  for (let k = 0; k < count; k++) {
    const len = 70 + R() * 260;
    const s0 = 10 + R() * Math.max(10, course.finishS - len);
    const powder = R() < 0.35;
    const hw = course.halfWidth;
    const base = powder ? (R() < 0.5 ? -1 : 1) * (hw + 2 + R() * 10) : (R() - 0.5) * hw * 1.6;
    const lam = powder ? 9 + R() * 8 : 14 + R() * 18;
    const amp = powder ? 1.5 + R() * 2.5 : 2 + R() * 6;
    const ph = R() * 6.28;
    const age = 0.45 + R() * 0.45;
    const skid = R() < 0.25;
    paths.push({ s0, len, base, lam, amp, ph, age, skid, powder });
    segs.push(Math.ceil(len / 0.5) * 2);
  }
  return { paths, total: segs.reduce((a, b) => a + b, 0) };
}

function buildOldTracks(course, count) {
  const { paths, total } = oldTracks(course, count);
  const t = new Tracks(Math.max(1, total), { static: true, slots: 2, H: (x, z) => course.H(x, z) });
  const n = { x: 0, y: 1, z: 0 };
  const railNear = (s, v) => course.rails.some((r) => s > r.s0 - 4 && s < r.s1 + 4 && Math.abs(v - r.v) < 2.5);
  for (const P of paths) {
    t.cut(0);
    t.cut(1);
    for (let s = P.s0; s < P.s0 + P.len; s += 0.5) {
      const k = (s - P.s0) / P.lam;
      const off = Math.sin(k * Math.PI * 2 + P.ph) * P.amp;
      const v = P.base + off;
      const cx = course.centerX(s);
      // heading from the derivative of the path
      const dv = Math.cos(k * Math.PI * 2 + P.ph) * P.amp * ((Math.PI * 2) / P.lam) + course.centerDX(s);
      const l = Math.hypot(dv, 1);
      const fx = dv / l;
      const fz = -1 / l;
      const side = { x: -fz, z: fx };
      const ends = Math.min(1, (s - P.s0) / 6, (P.s0 + P.len - s) / 6);
      for (let i = 0; i < 2; i++) {
        const sg = i === 0 ? 1 : -1;
        const x = cx + v + side.x * 0.13 * sg;
        const z = -s + side.z * 0.13 * sg;
        const y = course.H(x, z);
        // skip the features, the rails and anything steep
        if (Math.abs(y - course.terrain(x, z)) > 0.03 || railNear(s, v)) {
          t.cut(i);
          continue;
        }
        course.normal(x, z, n);
        if (n.y < 0.8) {
          t.cut(i);
          continue;
        }
        const soft = course.softness(x, z);
        // the outside ski digs in on the turn: skids leave a wider smear
        const turn = Math.abs(Math.sin(k * Math.PI * 2 + P.ph));
        const w = 0.05 + soft * 0.035 + (P.skid ? turn * 0.06 : 0);
        const depth = 0.012 + soft * 0.06;
        t.add(i, { x, y: y + 0.01, z }, side, w, P.age * clamp(ends, 0, 1), depth, n, 0.45);
      }
    }
  }
  t.flush();
  return t;
}

// --- snow clods --------------------------------------------------------------------
//
// Lumps of packed snow thrown up by a hockey stop, a hard landing or a crash.
// They tumble, bounce once or twice and settle on the snow, then slowly sink.

class Clods {
  constructor(max, course) {
    this.max = max;
    this.course = course;
    this.n = 0;
    this.p = new Float32Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.r = new Float32Array(max * 3);
    this.w = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const pa = geo.attributes.position;
    const R = mulberry32(404);
    // lumpy, not round: push each corner in or out (shared corners stay together)
    const seen = new Map();
    for (let i = 0; i < pa.count; i++) {
      const key = `${pa.getX(i).toFixed(3)},${pa.getY(i).toFixed(3)},${pa.getZ(i).toFixed(3)}`;
      if (!seen.has(key)) seen.set(key, 0.72 + R() * 0.5);
      const k = seen.get(key);
      pa.setXYZ(i, pa.getX(i) * k, pa.getY(i) * k * 0.8, pa.getZ(i) * k);
    }
    geo.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xf2f5fa, roughness: 0.85 }), max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.vs = new THREE.Vector3();
    this.vp = new THREE.Vector3();
  }

  emit(x, y, z, vx, vy, vz, size) {
    let i;
    if (this.n < this.max) i = this.n++;
    else i = Math.floor(Math.random() * this.max);
    this.p.set([x, y, z], i * 3);
    this.v.set([vx, vy, vz], i * 3);
    this.r.set([Math.random() * 6, Math.random() * 6, Math.random() * 6], i * 3);
    this.w.set([(Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14], i * 3);
    this.size[i] = size;
    this.life[i] = 0;
    this.maxLife[i] = 4 + Math.random() * 5;
  }

  update(dt) {
    const c = this.course;
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) continue;
      const o = i * 3;
      const P = this.p;
      const Vv = this.v;
      Vv[o + 1] -= 9.81 * dt;
      const k = Math.exp(-0.6 * dt);
      Vv[o] *= k;
      Vv[o + 2] *= k;
      P[o] += Vv[o] * dt;
      P[o + 1] += Vv[o + 1] * dt;
      P[o + 2] += Vv[o + 2] * dt;
      const sz = this.size[i];
      const gh = c.H(P[o], P[o + 2]) + sz * 0.45;
      if (P[o + 1] < gh) {
        P[o + 1] = gh;
        if (Vv[o + 1] < -1.2) {
          Vv[o + 1] *= -0.22;
          Vv[o] *= 0.55;
          Vv[o + 2] *= 0.55;
        } else {
          // sliding to a stop
          Vv[o + 1] = 0;
          const f = Math.exp(-5 * dt);
          Vv[o] *= f;
          Vv[o + 2] *= f;
        }
        for (let a = 0; a < 3; a++) this.w[o + a] *= Math.exp(-6 * dt);
      }
      for (let a = 0; a < 3; a++) this.r[o + a] += this.w[o + a] * dt;
      if (w !== i) {
        for (let a = 0; a < 3; a++) {
          P[w * 3 + a] = P[o + a];
          Vv[w * 3 + a] = Vv[o + a];
          this.r[w * 3 + a] = this.r[o + a];
          this.w[w * 3 + a] = this.w[o + a];
        }
        this.size[w] = sz;
        this.life[w] = this.life[i];
        this.maxLife[w] = this.maxLife[i];
      }
      // settle into the snow over the last second and a half
      const left = this.maxLife[w] - this.life[w];
      const s = sz * clamp(left / 1.5, 0, 1);
      const ow = w * 3;
      this.q.setFromEuler(this.e.set(this.r[ow], this.r[ow + 1], this.r[ow + 2]));
      this.m.compose(this.vp.set(P[ow], P[ow + 1] - sz * (1 - clamp(left / 1.5, 0, 1)) * 0.6, P[ow + 2]), this.q, this.vs.set(s, s, s));
      this.mesh.setMatrixAt(w, this.m);
      w++;
    }
    this.n = w;
    this.mesh.count = w;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.n = 0;
    this.mesh.count = 0;
  }
}

// --- falling snow -----------------------------------------------------------------

class Snowfall {
  constructor(count, intensity) {
    this.count = count;
    this.box = 46;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.box;
      pos[i * 3 + 1] = (Math.random() - 0.5) * this.box;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.box;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: this.box }, uScale: { value: 600 }, uAlpha: { value: 0.85 * intensity } },
      vertexShader: /* glsl */ `
        uniform float uTime; uniform vec3 uCam; uniform float uBox; uniform float uScale;
        varying float vFade;
        void main() {
          vec3 p = position;
          float seed = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
          p.y -= uTime * (1.1 + seed * 0.8);
          p.x += sin(uTime * 0.7 + seed * 40.0) * 0.6 + uTime * 0.6;
          p.z += cos(uTime * 0.5 + seed * 30.0) * 0.5;
          // wrap the box around the camera
          p = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5 + uCam;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = -mv.z;
          gl_PointSize = clamp(uScale * (0.035 + seed * 0.03) / d, 1.0, 14.0);
          vFade = smoothstep(0.4, 2.5, d) * (1.0 - smoothstep(uBox * 0.3, uBox * 0.5, d));
        }`,
      fragmentShader: /* glsl */ `
        uniform float uAlpha; varying float vFade;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          gl_FragColor = vec4(vec3(0.97, 0.98, 1.0), (1.0 - r * r) * uAlpha * vFade);
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
  }

  update(t, cam) {
    this.mat.uniforms.uTime.value = t;
    this.mat.uniforms.uCam.value.copy(cam.position);
  }
}

// --- the effects manager ------------------------------------------------------------

const OLD_TRACKS = { 1500: 10, 2600: 22, 4000: 34, 6000: 46 };

export class Effects {
  constructor(scene, course, light, quality) {
    this.course = course;
    const sun = light.sunColor.clone().multiplyScalar(1.0);
    const sky = light.skyColor.clone().multiplyScalar(0.85);
    this.spray = new ParticlePool(quality.particles, 1.6, sun, sky);
    this.mist = new ParticlePool(Math.floor(quality.particles / 3), 2.6, sun, sky);
    this.spray.mat.uniforms.uScale.value = 520;
    this.mist.mat.uniforms.uScale.value = 520;
    scene.add(this.spray.points, this.mist.points);
    this.tracks = new Tracks(quality.tracks, { H: (x, z) => course.H(x, z) });
    scene.add(this.tracks.mesh);
    this.old = buildOldTracks(course, OLD_TRACKS[quality.particles] ?? 24);
    scene.add(this.old.mesh);
    this.clods = new Clods(Math.round(quality.particles / 11), course);
    scene.add(this.clods.mesh);
    if (course.def.snowfall > 0) {
      this.snow = new Snowfall(quality.snowflakes, course.def.snowfall);
      scene.add(this.snow.points);
    }
    this.emitAcc = 0;
    this.clodAcc = 0;
    this.chipAcc = 0;
    this.ground = (x, z) => course.H(x, z);
    this.n = { x: 0, y: 1, z: 0 };
    // a steady breeze per course, with gusts that lift loose snow off the surface
    const a = ((course.def.seed || 0) % 360) * (Math.PI / 180);
    this.wind = { x: Math.cos(a), z: Math.sin(a), k: 2.5 + (course.def.snowfall || 0) * 5 };
    this.gust = 0;
    this.gustT = 3 + Math.random() * 4;
    this.breathT = 1;
  }

  setScale(h) {
    // point sizes are in pixels, so they follow the drawing buffer height
    this.spray.mat.uniforms.uScale.value = h * 0.72;
    this.mist.mat.uniforms.uScale.value = h * 0.72;
    if (this.snow) this.snow.mat.uniforms.uScale.value = h * 0.83;
  }

  burst(p, n, speed, up, size = 0.12, mist = true) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.spray.emit(p.x, p.y + 0.05, p.z, Math.cos(a) * s, up * (0.4 + Math.random() * 0.8), Math.sin(a) * s, 0.5 + Math.random() * 0.6, size, size * 2.2, 0.9, 2.2, 7);
    }
    if (mist) {
      for (let i = 0; i < n / 4; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = speed * 0.4 * Math.random();
        this.mist.emit(p.x, p.y + 0.2, p.z, Math.cos(a) * s, up * 0.25 * Math.random(), Math.sin(a) * s, 1.2 + Math.random() * 1.2, 0.6, 2.6, 0.32, 1.6, 0.6);
      }
    }
  }

  // lumps of snow thrown from p, carrying some of the rider's speed
  throwClods(p, n, vx, vz, spread, up, size = 0.035) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = spread * Math.random();
      this.clods.emit(p.x + (Math.random() - 0.5) * 0.3, p.y + 0.06, p.z + (Math.random() - 0.5) * 0.3, vx + Math.cos(a) * s, up * (0.4 + Math.random() * 0.8), vz + Math.sin(a) * s, size * (0.5 + Math.random()));
    }
  }

  update(dt, t, sk, rider, camera) {
    const c = this.course;
    const n = this.n;
    // spray from the skis while carving, skidding or riding powder
    if (sk.mode === 'ground' && rider.mode === 'anim') {
      const spd = sk.speed;
      const soft = c.softness(sk.pos.x, sk.pos.z);
      const rate = (sk.skid * 120 + Math.abs(sk.edge) * 40 + soft * 70 + sk.brake * 170) * clamp(spd / 14, 0, 1.4);
      this.emitAcc += rate * dt;
      const vx = sk.vel.x;
      const vz = sk.vel.z;
      const inv = 1 / Math.max(0.1, Math.hypot(vx, vz));
      // the outside of the turn throws the snow
      const sideSign = sk.edge >= 0 ? -1 : 1;
      const sx = -vz * inv * sideSign;
      const sz = vx * inv * sideSign;
      while (this.emitAcc > 1) {
        this.emitAcc -= 1;
        const which = Math.random() < 0.5 ? 0 : 1;
        const p = rider.skiContact(which);
        const tail = rider.skiTips[which * 2 + 1];
        const q = p.lerp(tail, Math.random() * 0.8);
        const throwK = 2 + sk.skid * 5 + sk.brake * 4;
        this.spray.emit(
          q.x + (Math.random() - 0.5) * 0.2,
          q.y + 0.03,
          q.z + (Math.random() - 0.5) * 0.2,
          vx * 0.55 + sx * throwK * Math.random() + (Math.random() - 0.5),
          0.8 + Math.random() * (1.5 + sk.skid * 2.5 + soft * 2),
          vz * 0.55 + sz * throwK * Math.random() + (Math.random() - 0.5),
          0.45 + Math.random() * 0.5,
          0.05 + Math.random() * 0.05,
          0.16 + Math.random() * 0.12,
          0.9,
          1.8,
          8
        );
        if (Math.random() < 0.18 + soft * 0.45) {
          // powder hangs in the air behind the rider
          const up = 0.4 + Math.random() * (0.6 + soft * 1.6);
          this.mist.emit(q.x, q.y + 0.15, q.z, vx * (0.4 - soft * 0.2) + sx * 1.5, up, vz * (0.4 - soft * 0.2) + sz * 1.5, 1 + Math.random() * (1 + soft), 0.35, 1.6 + soft * 1.4, 0.22 + soft * 0.16, 1.4, 0.15);
        }
      }
      // hockey stops and hard skids rip up lumps of hardpack
      this.clodAcc += (sk.brake * 26 + Math.max(0, sk.skid - 0.5) * 14) * clamp(spd / 10, 0, 1.2) * dt;
      while (this.clodAcc > 1) {
        this.clodAcc -= 1;
        const q = rider.skiContact(Math.random() < 0.5 ? 0 : 1);
        const throwK = 2.5 + sk.brake * 3;
        this.clods.emit(q.x, q.y + 0.05, q.z, vx * 0.6 + sx * throwK * (0.5 + Math.random()), 1 + Math.random() * 2.2, vz * 0.6 + sz * throwK * (0.5 + Math.random()), 0.018 + Math.random() * 0.03);
      }
      // the skis press their tracks into the snow
      const side = { x: -vz * inv, z: vx * inv };
      for (let i = 0; i < 2; i++) {
        const p = rider.skiContact(i);
        c.normal(p.x, p.z, n);
        p.y = c.H(p.x, p.z) + 0.01;
        const w = 0.05 + soft * 0.035 + sk.skid * 0.06 + sk.brake * 0.22;
        const depth = 0.016 + soft * 0.07 + sk.compress * 0.01 - sk.brake * 0.006;
        this.tracks.add(i, p, side, w, clamp(0.86 + soft * 0.14, 0, 0.98), Math.max(0.006, depth), n);
      }
    } else {
      this.tracks.cut(0);
      this.tracks.cut(1);
    }
    // grinding: little chips of ice off the edges
    if (sk.mode === 'rail' && rider.mode === 'anim') {
      this.chipAcc += (12 + sk.speed * 2) * dt;
      while (this.chipAcc > 1) {
        this.chipAcc -= 1;
        const q = rider.skiContact(Math.random() < 0.5 ? 0 : 1);
        this.spray.emit(q.x, q.y, q.z, sk.vel.x * 0.5 + (Math.random() - 0.5) * 2, 0.6 + Math.random() * 1.4, sk.vel.z * 0.5 + (Math.random() - 0.5) * 2, 0.3 + Math.random() * 0.3, 0.03, 0.06, 0.9, 1.5, 8);
      }
    }
    // crash: puffs where the body hits, lumps thrown up, and a trench where it slides
    if (rider.mode === 'ragdoll') {
      for (const { p, v } of rider.takeImpacts()) {
        // a hard slam throws a bigger cloud and more lumps
        const k = Math.min(1, v / 9);
        this.burst(p, 10 + Math.round(k * 22), 2.5 + k * 3, 2.5 + k * 2, 0.14 + k * 0.08, true);
        this.throwClods(p, 4 + Math.round(k * 8), 0, 0, 2.5 + k * 2, 3, 0.04);
      }
      const P = rider.world[0];
      const pv = rider.prevWorld[0];
      const gh = c.H(P.x, P.z);
      const vx = (P.x - pv.x) / Math.max(dt, 1e-3);
      const vz = (P.z - pv.z) / Math.max(dt, 1e-3);
      const sp = Math.hypot(vx, vz);
      if (P.y - gh < 0.22 && sp > 0.8) {
        c.normal(P.x, P.z, n);
        this.tracks.add(2, { x: P.x, y: gh + 0.012, z: P.z }, { x: -vz / sp, z: vx / sp }, 0.2, 0.9, 0.06, n, 0.2);
      } else this.tracks.cut(2);
    } else this.tracks.cut(2);
    this.updateAmbient(dt, t, sk, rider, camera);
    this.tracks.flush();
    this.spray.update(dt, this.ground);
    this.mist.update(dt, null);
    this.clods.update(dt);
    if (this.snow) this.snow.update(t, camera);
  }

  // wind lifting snow off the surface around the camera, and the rider's breath
  updateAmbient(dt, t, sk, rider, camera) {
    const c = this.course;
    const W = this.wind;
    this.gustT -= dt;
    if (this.gustT <= 0) {
      this.gust = 2 + Math.random() * 2.5;
      this.gustT = this.gust + 4 + Math.random() * 7;
      this.gustK = 0.5 + Math.random() * 0.5;
    }
    if (this.gust > 0 && dt > 0) {
      this.gust -= dt;
      const env = Math.sin(clamp(this.gust / 3, 0, 1) * Math.PI);
      const rate = 90 * this.gustK * env * (0.6 + W.k * 0.1);
      let acc = rate * dt + Math.random();
      while (acc > 1) {
        acc -= 1;
        // a sheet of fine snow streaming low over the surface, upwind of the camera
        const r = 4 + Math.random() * 26;
        const a = Math.random() * Math.PI * 2;
        const x = camera.position.x + Math.cos(a) * r - W.x * 6;
        const z = camera.position.z + Math.sin(a) * r - W.z * 6;
        const y = c.H(x, z) + 0.05;
        if (Math.abs(y - camera.position.y) > 25) continue;
        const sp = W.k * (1.2 + Math.random()) * this.gustK;
        this.mist.emit(x, y, z, W.x * sp, 0.15 + Math.random() * 0.35, W.z * sp, 1.6 + Math.random() * 1.6, 0.25, 1.8 + Math.random() * 1.6, 0.16, 0.25, -0.02);
      }
    }
    // breath: a short puff of vapour in front of the face every couple of seconds
    if (rider.mode === 'anim' && rider.bodyQuat && dt > 0) {
      this.breathT -= dt * (1 + clamp(sk.speed / 25, 0, 0.8));
      if (this.breathT <= 0) {
        this.breathT = 2.2 + Math.random() * 0.8;
        const h = rider.headPos;
        const f = new THREE.Vector3(0, -0.25, 1).applyQuaternion(rider.bodyQuat).normalize();
        const vx = sk.vel.x;
        const vy = sk.vel.y;
        const vz = sk.vel.z;
        for (let i = 0; i < 4; i++) {
          this.mist.emit(h.x + f.x * 0.16, h.y - 0.05 + f.y * 0.16, h.z + f.z * 0.16, vx * 0.92 + f.x * 0.7 + (Math.random() - 0.5) * 0.2, vy * 0.92 + f.y * 0.7 + 0.1, vz * 0.92 + f.z * 0.7 + (Math.random() - 0.5) * 0.2, 0.7 + Math.random() * 0.5, 0.05, 0.32, 0.2, 2.4, -0.05);
        }
      }
    }
  }

  // snow kicked off the lip by the tails as the rider leaves it
  onTakeoff(sk, rider, popped) {
    const n = popped ? 26 : 14;
    for (let i = 0; i < 2; i++) {
      const tail = rider.skiTips[i * 2 + 1];
      for (let k = 0; k < n / 2; k++) {
        this.spray.emit(tail.x, tail.y, tail.z, sk.vel.x * 0.35 + (Math.random() - 0.5) * 1.6, 0.5 + Math.random() * 1.6, sk.vel.z * 0.35 + (Math.random() - 0.5) * 1.6, 0.4 + Math.random() * 0.4, 0.05, 0.16, 0.85, 2, 7);
      }
      this.mist.emit(tail.x, tail.y + 0.1, tail.z, sk.vel.x * 0.3, 0.5, sk.vel.z * 0.3, 1.2, 0.4, 1.8, 0.18, 1.6, 0.2);
    }
  }

  onLand(sk, rider, impact) {
    const soft = this.course.softness(sk.pos.x, sk.pos.z);
    const n = Math.min(130, 24 + impact * 10 + soft * 40);
    for (let i = 0; i < 2; i++) this.burst(rider.skiContact(i), n / 2, 1.2 + impact * 0.35, 1.5 + impact * 0.25 + soft * 1.5, 0.1 + soft * 0.05, true);
    // a low ring of powder rolling out from the impact
    const p = sk.pos;
    const ring = Math.round(10 + impact * 2.5 + soft * 16);
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2 + Math.random() * 0.3;
      const s = 1.5 + impact * 0.25 + Math.random();
      this.mist.emit(p.x + Math.cos(a) * 0.3, p.y + 0.1, p.z + Math.sin(a) * 0.3, sk.vel.x * 0.45 + Math.cos(a) * s, 0.25 + Math.random() * 0.5, sk.vel.z * 0.45 + Math.sin(a) * s, 1.2 + Math.random() * 1.2, 0.4, 2.2 + soft * 1.2, 0.24 + soft * 0.1, 1.8, 0.15);
    }
    if (impact > 5) this.throwClods(p, Math.min(14, Math.round(impact * 0.8)), sk.vel.x * 0.5, sk.vel.z * 0.5, 2.2, 1.5 + impact * 0.12, 0.03);
  }

  onCrash(sk) {
    this.burst(sk.pos, 90, 4, 4.5, 0.16, true);
    this.throwClods(sk.pos, 16, sk.vel.x * 0.35, sk.vel.z * 0.35, 3.5, 4, 0.045);
  }

  reset() {
    this.tracks.clear();
    this.clods.clear();
  }
}
