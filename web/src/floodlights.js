// Night sessions: light towers down both sides of the run. Each tower throws
// a cone of warm light across and down the slope. The lighting itself is
// computed in every world material (see world.js), so every tower lights the
// snow, the features and the trees at once without a per-light shadow pass;
// here are the towers, their lamp heads, and the glow around each lamp in the
// night air.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ATMO, FLOOD_MAX } from './world.js';

let haloTex = null;
function halo() {
  if (haloTex) return haloTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,244,225,1)');
  gr.addColorStop(0.08, 'rgba(255,236,205,0.85)');
  gr.addColorStop(0.3, 'rgba(255,222,180,0.22)');
  gr.addColorStop(1, 'rgba(255,210,160,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  haloTex = new THREE.CanvasTexture(c);
  haloTex.colorSpace = THREE.SRGBColorSpace;
  return haloTex;
}

export function buildFloodlights(course, scene, env) {
  ATMO.uFloodN.value = 0;
  if (!env.night) return null;
  const group = new THREE.Group();
  group.name = 'floodlights';
  const stations = Math.floor(FLOOD_MAX / 2);
  const s0 = 20;
  const s1 = course.finishS - 10;
  const step = (s1 - s0) / (stations - 1);
  const poles = [];
  const heads = [];
  const P = ATMO.uFloodP.value;
  const D = ATMO.uFloodD.value;
  let n = 0;
  const H = 16;
  for (let k = 0; k < stations; k++) {
    const s = s0 + k * step;
    for (const side of [-1, 1]) {
      // stagger the two sides so the pools of light overlap down the run
      const ss = s + (side > 0 ? step * 0.5 : 0);
      if (ss > s1) continue;
      const v = side * (course.halfWidth + 5);
      const x = course.centerX(ss) + v;
      const z = -ss;
      const y = course.terrain(x, z);
      const pole = new THREE.CylinderGeometry(0.16, 0.28, H, 8);
      pole.translate(x, y + H / 2 - 0.5, z);
      poles.push(pole);
      const bar = new THREE.BoxGeometry(3.2, 0.18, 0.18);
      bar.translate(x, y + H - 0.4, z);
      poles.push(bar);
      // aim across the run and a little downhill
      const tx = course.centerX(ss + 22) - side * 6;
      const tz = -(ss + 22);
      const ty = course.terrain(tx, tz);
      const lamp = new THREE.Vector3(x, y + H, z);
      const dir = new THREE.Vector3(tx - x, ty - lamp.y, tz - z).normalize();
      for (const o of [-1, 1]) {
        const hd = new THREE.BoxGeometry(1.1, 0.7, 0.22);
        const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir, new THREE.Vector3(0, 1, 0));
        hd.applyMatrix4(m);
        hd.translate(x + o * 1.1, y + H, z);
        heads.push(hd);
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo(), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true, opacity: 0.55 }));
        sp.position.set(x + o * 1.1, y + H, z).addScaledVector(dir, 0.3);
        sp.scale.setScalar(9);
        sp.userData.noAO = true;
        group.add(sp);
      }
      if (n < FLOOD_MAX) {
        P[n].copy(lamp);
        D[n].copy(dir);
        n++;
      }
    }
  }
  ATMO.uFloodN.value = n;
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.7, roughness: 0.5 });
  const poleMesh = new THREE.Mesh(mergeGeometries(poles), steel);
  poleMesh.castShadow = true;
  group.add(poleMesh);
  const lit = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(30, 27, 22), fog: false });
  group.add(new THREE.Mesh(mergeGeometries(heads), lit));
  scene.add(group);
  return group;
}
