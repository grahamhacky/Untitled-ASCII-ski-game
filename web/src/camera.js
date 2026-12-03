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
    let dist = (5.0 + clamp(speed, 0, 25) * 0.07) * this.distance;
    let height = 1.75 + clamp(speed, 0, 25) * 0.025;
    if (sk.mode === 'air') {
      dist += 0.8;
      height += 0.5;
    }
    if (crashed) {
      dist = 6.5;
      height = 2.6;
    }
    // the camera sits behind and above, but never inside the snow
    const want = target.clone().addScaledVector(this.dir, -dist);
    want.y += height;
    // vertical lag makes jumps feel big; tighter horizontally
    const hk = k(crashed ? 2.5 : 7);
    const vk = k(sk.mode === 'air' ? 2.2 : 6);
    this.pos.x = lerp(this.pos.x, want.x, hk);
    this.pos.z = lerp(this.pos.z, want.z, hk);
    this.pos.y = lerp(this.pos.y, want.y, vk);
    const gh = this.course.H(this.pos.x, this.pos.z) + 0.7;
    if (this.pos.y < gh) this.pos.y = lerp(this.pos.y, gh, k(20));
    // look slightly ahead of the rider
    const lookT = target.clone().addScaledVector(this.dir, crashed ? 0 : 3.5);
    lookT.y += crashed ? 0 : -0.2;
    this.look.lerp(lookT, k(crashed ? 4 : 10));
    this.fov = lerp(this.fov, 56 + clamp(speed - 8, 0, 20) * 0.55, k(2));
    this.shake = Math.max(0, this.shake - dt * 2.4);
    this.apply(time);
  }

  // slow orbit for the title screen
  updateOrbit(dt, center, time) {
    this.orbit += dt;
    // a slow drift across the front of the rider, low and a little below,
    // framing them against the start arch and the sky
    const a = -0.9 + Math.sin(this.orbit * 0.06) * 0.35;
    const r = 7.5;
    const x = center.x + Math.sin(a) * r;
    const z = center.z - Math.cos(a) * r;
    const y = this.course.H(x, z) + 1.25;
    this.pos.set(x, y, z);
    // aim left of the rider so they sit right of centre, clear of the menu
    const toC = new THREE.Vector3(center.x - x, 0, center.z - z).normalize();
    const right = new THREE.Vector3(-toC.z, 0, toC.x);
    this.look.set(center.x, center.y + 1.6, center.z).addScaledVector(right, -2.6);
    this.fov = 46;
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
    c.lookAt(this.look);
    if (Math.abs(c.fov - this.fov) > 0.05) {
      c.fov = this.fov;
      c.updateProjectionMatrix();
    }
  }
}
