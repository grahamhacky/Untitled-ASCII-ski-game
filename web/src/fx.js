// Snow effects: spray and powder clouds from the skis, persistent ski tracks
// carved into the snow, and falling snow around the camera.

import * as THREE from 'three';
import { clamp, lerp } from './util.js';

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

class Tracks {
  constructor(max) {
    this.max = max;
    this.pos = new Float32Array(max * 4 * 3);
    this.alpha = new Float32Array(max * 4);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) {
      const a = i * 4;
      idx.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], i * 6);
    }
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('aAlpha', this.aAlpha);
    const nrm = new Float32Array(max * 4 * 3);
    for (let i = 0; i < max * 4; i++) nrm[i * 3 + 1] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo = g;
    this.mat = new THREE.MeshStandardMaterial({
      color: 0xb9c6d6,
      roughness: 0.9,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    this.mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vTA;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTA = aAlpha;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vTA;')
        .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a *= vTA;');
    };
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.head = 0;
    this.count = 0;
    this.last = [null, null];
  }

  // add a segment for ski i from its last point to (p), lying on the snow
  add(i, p, side, width, alpha) {
    const prev = this.last[i];
    const cur = { x: p.x, y: p.y, z: p.z, sx: side.x * width, sz: side.z * width };
    if (prev) {
      const dx = cur.x - prev.x;
      const dz = cur.z - prev.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 0.09) return;
      if (d2 > 9) {
        this.last[i] = cur;
        return;
      }
      const k = this.head;
      const o = k * 12;
      const P = this.pos;
      P[o] = prev.x - prev.sx;
      P[o + 1] = prev.y;
      P[o + 2] = prev.z - prev.sz;
      P[o + 3] = prev.x + prev.sx;
      P[o + 4] = prev.y;
      P[o + 5] = prev.z + prev.sz;
      P[o + 6] = cur.x - cur.sx;
      P[o + 7] = cur.y;
      P[o + 8] = cur.z - cur.sz;
      P[o + 9] = cur.x + cur.sx;
      P[o + 10] = cur.y;
      P[o + 11] = cur.z + cur.sz;
      const A = this.alpha;
      A[k * 4] = A[k * 4 + 1] = prev.a ?? alpha;
      A[k * 4 + 2] = A[k * 4 + 3] = alpha;
      this.head = (this.head + 1) % this.max;
      this.count = Math.min(this.max, this.count + 1);
      this.dirty = true;
    }
    cur.a = alpha;
    this.last[i] = cur;
  }

  cut(i) {
    this.last[i] = null;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.aPos.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.geo.setDrawRange(0, this.count * 6);
  }

  clear() {
    this.alpha.fill(0);
    this.count = 0;
    this.head = 0;
    this.last = [null, null];
    this.dirty = true;
    this.flush();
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
    this.tracks = new Tracks(quality.tracks);
    scene.add(this.tracks.mesh);
    if (course.def.snowfall > 0) {
      this.snow = new Snowfall(quality.snowflakes, course.def.snowfall);
      scene.add(this.snow.points);
    }
    this.emitAcc = 0;
    this.ground = (x, z) => course.H(x, z);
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

  update(dt, t, sk, rider, camera) {
    const c = this.course;
    // spray from the skis while carving, skidding or riding powder
    if (sk.mode === 'ground' && rider.mode === 'anim') {
      const spd = sk.speed;
      const soft = c.softness(sk.pos.x, sk.pos.z);
      const rate = (sk.skid * 120 + Math.abs(sk.edge) * 40 + soft * 50 + sk.brake * 160) * clamp(spd / 14, 0, 1.4);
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
          0.8 + Math.random() * (1.5 + sk.skid * 2.5),
          vz * 0.55 + sz * throwK * Math.random() + (Math.random() - 0.5),
          0.45 + Math.random() * 0.5,
          0.05 + Math.random() * 0.05,
          0.16 + Math.random() * 0.12,
          0.9,
          1.8,
          8
        );
        if (Math.random() < 0.18 + soft * 0.3) {
          this.mist.emit(q.x, q.y + 0.15, q.z, vx * 0.4 + sx * 1.5, 0.4 + Math.random() * 0.6, vz * 0.4 + sz * 1.5, 1 + Math.random(), 0.35, 1.6 + soft, 0.22 + soft * 0.12, 1.4, 0.2);
        }
      }
      // tracks
      const soft01 = soft;
      for (let i = 0; i < 2; i++) {
        const p = rider.skiContact(i);
        p.y = c.H(p.x, p.z) + 0.012;
        const side = { x: -vz * inv, z: vx * inv };
        const w = 0.05 + soft01 * 0.03 + sk.skid * 0.06 + sk.brake * 0.25;
        this.tracks.add(i, p, side, w, clamp(0.22 + soft01 * 0.4 + sk.skid * 0.2, 0, 0.75));
      }
    } else {
      this.tracks.cut(0);
      this.tracks.cut(1);
    }
    // crash puffs where the body hits the snow
    if (rider.mode === 'ragdoll') {
      for (const p of rider.takeImpacts()) this.burst(p, 10, 2.5, 2.5, 0.14, true);
    }
    this.tracks.flush();
    this.spray.update(dt, this.ground);
    this.mist.update(dt, null);
    if (this.snow) this.snow.update(t, camera);
  }

  onLand(sk, rider, impact) {
    const n = Math.min(110, 20 + impact * 9);
    for (let i = 0; i < 2; i++) this.burst(rider.skiContact(i), n / 2, 1.2 + impact * 0.35, 1.5 + impact * 0.25, 0.1, true);
  }

  onCrash(sk) {
    this.burst(sk.pos, 90, 4, 4.5, 0.16, true);
  }

  reset() {
    this.tracks.clear();
  }
}
