// Speed lines: faint streaks of blown snow crystals that rush past the camera
// once the rider is going fast. Each streak is a short line laid along the
// rider's velocity, bright at the head and fading to nothing at the tail, so
// with additive blending only the moving glint shows. They are spawned in a
// hollow cylinder around the view ahead and recycled once they pass the
// camera, so the count never changes.

import * as THREE from 'three';
import { clamp } from './util.js';

const N = 180;

export class SpeedLines {
  constructor(scene) {
    this.pos = new Float32Array(N * 6);
    this.col = new Float32Array(N * 6);
    this.p = new Float32Array(N * 3); // head of each streak
    this.k = new Float32Array(N); // brightness of each streak
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.lines = new THREE.LineSegments(g, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 5;
    scene.add(this.lines);
    this.ready = false;
    this.amt = 0;
    this.v = new THREE.Vector3();
    this.f = new THREE.Vector3();
    this.r = new THREE.Vector3();
    this.u = new THREE.Vector3();
  }

  // a new streak somewhere ahead of the camera, off the centre of the view
  spawn(i, cam, ahead) {
    const f = this.f;
    const r = this.r;
    const u = this.u;
    const a = Math.random() * Math.PI * 2;
    const rad = 1.6 + Math.pow(Math.random(), 0.7) * 7;
    const d = ahead ? 8 + Math.random() * 34 : Math.random() * 42;
    const j = i * 3;
    this.p[j] = cam.x + f.x * d + r.x * Math.cos(a) * rad + u.x * Math.sin(a) * rad * 0.7;
    this.p[j + 1] = cam.y + f.y * d + r.y * Math.cos(a) * rad + u.y * Math.sin(a) * rad * 0.7;
    this.p[j + 2] = cam.z + f.z * d + r.z * Math.cos(a) * rad + u.z * Math.sin(a) * rad * 0.7;
    this.k[i] = 0.35 + Math.random() * 0.65;
  }

  // vel: the rider's velocity; on: false hides them (menus, reduced motion)
  update(dt, camera, vel, on) {
    const spd = Math.hypot(vel.x, vel.y, vel.z);
    const want = on ? Math.pow(clamp((spd - 13) / 17, 0, 1), 1.3) : 0;
    this.amt += (want - this.amt) * Math.min(1, dt * 3);
    this.lines.visible = this.amt > 0.01;
    if (!this.lines.visible) {
      this.ready = false;
      return;
    }
    const cam = camera.position;
    camera.getWorldDirection(this.f);
    this.r.crossVectors(this.f, camera.up).normalize();
    this.u.crossVectors(this.r, this.f).normalize();
    if (!this.ready) {
      for (let i = 0; i < N; i++) this.spawn(i, cam, false);
      this.ready = true;
    }
    const v = this.v.set(vel.x, vel.y, vel.z);
    const len = clamp(spd * 0.045, 0.3, 1.6);
    const tx = spd > 0.1 ? -v.x / spd : 0;
    const ty = spd > 0.1 ? -v.y / spd : 0;
    const tz = spd > 0.1 ? -v.z / spd : 0;
    for (let i = 0; i < N; i++) {
      const j = i * 3;
      // the snow in the air is nearly still: the rider moves through it
      const dx = this.p[j] - cam.x;
      const dy = this.p[j + 1] - cam.y;
      const dz = this.p[j + 2] - cam.z;
      const along = dx * this.f.x + dy * this.f.y + dz * this.f.z;
      const far = dx * dx + dy * dy + dz * dz;
      if (along < 0.5 || far > 48 * 48) this.spawn(i, cam, true);
      const o = i * 6;
      this.pos[o] = this.p[j];
      this.pos[o + 1] = this.p[j + 1];
      this.pos[o + 2] = this.p[j + 2];
      this.pos[o + 3] = this.p[j] + tx * len;
      this.pos[o + 4] = this.p[j + 1] + ty * len;
      this.pos[o + 5] = this.p[j + 2] + tz * len;
      // fade in with distance so they never pop, and out right at the lens
      const d = Math.sqrt(far);
      const fade = clamp((44 - d) / 10, 0, 1) * clamp((d - 1.2) / 2.5, 0, 1);
      const c = this.k[i] * fade;
      this.col[o] = c;
      this.col[o + 1] = c;
      this.col[o + 2] = c * 1.06;
      this.col[o + 3] = 0;
      this.col[o + 4] = 0;
      this.col[o + 5] = 0;
    }
    this.lines.geometry.attributes.position.needsUpdate = true;
    this.lines.geometry.attributes.color.needsUpdate = true;
    this.mat.opacity = this.amt * 0.55;
  }

  dispose() {
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    this.mat.dispose();
  }
}
