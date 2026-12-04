// Chase camera. It follows the direction of travel rather than the rider's
// body, so spins and flips rotate in front of a steady frame.

import * as THREE from 'three';
import { clamp, lerp } from './util.js';

export class ChaseCam {
  constructor(camera, course) {
    this.cam = camera;
    this.course = course;
    this.dir = new THREE.Vector3(0, 0, -1);
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.shake = 0;
    this.distance = 1;
    this.mode = 'chase';
    this.orbit = 0;
    this.fov = 58;
    this.lift = 0;
    // right-stick look: the input set each frame, and the smoothed offsets
    this.lookIn = { x: 0, y: 0 };
    this.lookYaw = 0;
    this.lookPitch = 0;
    // speed feel: high-frequency chatter through the skis, and a roll that
    // leans the horizon into the turn
    this.vib = 0;
    this.roll = 0;
  }

  snap(target, dir) {
    this.dir.copy(dir).setY(0).normalize();
    this.pos.copy(target).addScaledVector(this.dir, -6).add(new THREE.Vector3(0, 2.4, 0));
    this.look.copy(target).addScaledVector(this.dir, 4);
    this.apply(0);
  }

  update(dt, sk, rider, time) {
    const k = (r) => 1 - Math.exp(-r * dt);
    const crashed = sk.mode === 'crash';
    const target = crashed ? rider.com.clone() : new THREE.Vector3(sk.pos.x, sk.pos.y + 1.0, sk.pos.z);
    // direction: horizontal velocity, kept steady at low speed
    const v = new THREE.Vector3(sk.vel.x, 0, sk.vel.z);
    const spd = v.length();
    if (!crashed && spd > 1.5) {
      v.normalize();
      this.dir.lerp(v, k(sk.mode === 'air' ? 1.4 : 3.2)).normalize();
    }
    const speed = sk.speed;
    // fast: the camera tucks in low and close behind the rider while the
    // lens widens, so the snow rushes past at the edges of the frame
    const fast = clamp((speed - 8) / 22, 0, 1);
    let dist = (3.9 - fast * 0.55) * this.distance;
    let height = 1.45 - fast * 0.3;
    if (sk.mode === 'air') {
      dist += 0.9;
      height += 0.45;
    }
    if (crashed) {
      // close in on the wipeout, framed low so the banner never covers it
      dist = 3.4 * this.distance;
      height = 1.7;
    }
    // right-stick look swings the camera around the rider and springs back
    this.lookYaw = lerp(this.lookYaw, -this.lookIn.x * 2.2, k(6));
    this.lookPitch = lerp(this.lookPitch, this.lookIn.y * 0.9, k(6));
    const ca = Math.cos(this.lookYaw);
    const sa = Math.sin(this.lookYaw);
    const back = new THREE.Vector3(-this.dir.x * ca + this.dir.z * sa, 0, -this.dir.z * ca - this.dir.x * sa);
    // the camera sits behind and above, but never inside the snow
    const want = target.clone().addScaledVector(back, dist);
    want.y += height + this.lookPitch * dist * 0.6;
    // vertical lag makes jumps feel big; tighter horizontally
    // a looser follow at speed lets the rider pull away a little when they
    // accelerate and the camera catch up when they slow
    const hk = k(crashed ? 6 : 7 - fast * 2.2 + Math.abs(this.lookIn.x) * 4);
    const vk = k(sk.mode === 'air' ? 2.2 : 6);
    this.pos.x = lerp(this.pos.x, want.x, hk);
    this.pos.z = lerp(this.pos.z, want.z, hk);
    this.pos.y = lerp(this.pos.y, want.y, vk);
    const gh = this.course.H(this.pos.x, this.pos.z) + 0.7;
    if (this.pos.y < gh) this.pos.y = lerp(this.pos.y, gh, k(20));
    // look slightly ahead of the rider
    const lookT = target.clone().addScaledVector(this.dir, crashed ? 0 : 3.5);
    lookT.y += crashed ? 0.75 : -0.2;
    this.look.lerp(lookT, k(crashed ? 4 : 10));
    this.fov = lerp(this.fov, 56 + Math.pow(fast, 1.15) * 22 + (sk.mode === 'air' ? fast * 3 : 0), k(2.6));
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const ground = sk.mode === 'ground' && !crashed;
    const chatter = ground ? Math.pow(clamp((speed - 10) / 18, 0, 1), 1.6) * (0.5 + 0.5 * Math.min(1, sk.skid || 0) + Math.abs(sk.edge || 0) * 0.4) : sk.mode === 'rail' ? 0.45 : 0;
    this.vib = lerp(this.vib, chatter, k(6));
    this.roll = lerp(this.roll, crashed ? 0 : sk.mode === 'ground' ? clamp(sk.lean || 0, -1, 1) * 0.07 * (0.4 + fast) : 0, k(3));
    this.apply(time);
  }

  // slow orbit for the title screen
  // close blends in the locker's showcase: a tight, slow turn around the
  // rider, framed to the right of the panel
  updateOrbit(dt, center, time, close = 0) {
    this.orbit += dt;
    this.roll = 0;
    this.vib = 0;
    this.showT = (this.showT || 0) + dt * close;
    // a slow drift across the front of the rider, low and a little below,
    // framing them against the start arch and the sky
    const a = -0.9 + Math.sin(this.orbit * 0.06) * 0.35 + close * (0.5 + Math.sin(this.showT * 0.22) * 1.25);
    const r = 7.5 + (4.6 - 7.5) * close;
    const x = center.x + Math.sin(a) * r;
    const z = center.z - Math.cos(a) * r;
    const y = this.course.H(x, z) + 1.25 - close * 0.15;
    this.pos.set(x, y, z);
    // aim just left of the rider so they sit in the gap between the course
    // list and the course card; in the showcase they sit right of the panel
    const toC = new THREE.Vector3(center.x - x, 0, center.z - z).normalize();
    const right = new THREE.Vector3(-toC.z, 0, toC.x);
    this.look.set(center.x, center.y + 1.6 - close * 0.72, center.z).addScaledVector(right, -0.5 - close * 0.3);
    this.fov = 46 - close * 4;
    this.apply(time);
  }

  apply(time) {
    const c = this.cam;
    c.position.copy(this.pos);
    if (this.shake > 0) {
      const s = this.shake * this.shake * 0.25;
      c.position.x += Math.sin(time * 61) * s;
      c.position.y += Math.sin(time * 53 + 1.3) * s;
      c.position.z += Math.sin(time * 47 + 2.1) * s;
    }
    if (this.vib > 0.001) {
      // layered noise, not a sine: snow chatter has no single frequency
      const v = this.vib * 0.012;
      c.position.x += (Math.sin(time * 71.3) * 0.5 + Math.sin(time * 133.7 + 1.1) * 0.3 + Math.sin(time * 37.9 + 2.3) * 0.2) * v;
      c.position.y += (Math.sin(time * 83.1 + 0.4) * 0.5 + Math.sin(time * 151.3 + 2.9) * 0.3 + Math.sin(time * 29.3) * 0.2) * v * 1.4;
    }
    c.lookAt(this.look);
    if (this.roll) c.rotateZ(this.roll);
    if (Math.abs(c.fov - this.fov) > 0.05) {
      c.fov = this.fov;
      c.updateProjectionMatrix();
    }
  }
}
