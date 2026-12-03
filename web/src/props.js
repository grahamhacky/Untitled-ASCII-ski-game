// Trees and rocks. Each is generated once as a handful of variants and drawn
// instanced, split into stretches of the run so the camera and the shadow
// map only ever process what is nearby.

import * as THREE from 'three';
import { mulberry32, Noise2, clamp, lerp } from './util.js';
import { rockNormal } from './snow.js';
import { sprucePairs, spruceMaterials } from './trees.js';

const STRETCH = 80;

// --- rock --------------------------------------------------------------------

function rockGeometry(seed) {
  const N = new Noise2(seed);
  const R = mulberry32(seed);
  const g = new THREE.IcosahedronGeometry(1, 4);
  const p = g.attributes.position;
  const sx = 0.8 + R() * 0.6;
  const sz = 0.8 + R() * 0.6;
  const sy = 0.55 + R() * 0.3;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    const d = 1 + N.fbm(x * 1.6 + 3, y * 1.6 + z * 1.3, 4) * 0.45 + N.ridged(x * 0.9, z * 0.9 + y, 3) * 0.25;
    x *= d * sx;
    y *= d * sy;
    z *= d * sz;
    // faceted planes, like fractured granite
    if (y < -0.2) y = -0.2 + (y + 0.2) * 0.25;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  const nn = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const up = nn.getY(i);
    const y = p.getY(i);
    const v = N.n(p.getX(i) * 4, p.getZ(i) * 4 + y * 3) * 0.06;
    let r = 0.32 + v;
    let gg = 0.31 + v;
    let b = 0.3 + v * 0.8;
    // lichen and wet streaks
    const lichen = clamp(N.n(p.getX(i) * 2.2 + 9, y * 2.2) * 2, 0, 1) * 0.3;
    r = lerp(r, 0.38, lichen);
    gg = lerp(gg, 0.36, lichen);
    b = lerp(b, 0.25, lichen);
    const snow = clamp((up - 0.5) * 3.4 + N.n(p.getX(i) * 3, p.getZ(i) * 3) * 0.8, 0, 1);
    col[i * 3] = lerp(r, 0.94, snow);
    col[i * 3 + 1] = lerp(gg, 0.955, snow);
    col[i * 3 + 2] = lerp(b, 0.985, snow);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // world-ish uv from position
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = p.getX(i) * 0.7 + p.getZ(i) * 0.3;
    uv[i * 2 + 1] = p.getY(i) * 0.8 + p.getZ(i) * 0.4;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// --- placement ---------------------------------------------------------------

export function buildProps(course, scene, quality) {
  const group = new THREE.Group();
  group.name = 'props';
  scene.add(group);
  const pairs = sprucePairs(quality);
  const { mat: treeMat, depth: treeDepth } = spruceMaterials(quality);
  const rockVariants = [rockGeometry(5), rockGeometry(19), rockGeometry(44), rockGeometry(71)];
  const rockMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    normalMap: rockNormal(),
    normalScale: new THREE.Vector2(1.1, 1.1),
  });

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  const tint = new THREE.Color();

  // bucket by stretch of the run and variant
  const keep = quality.treeKeep;
  const buckets = new Map();
  const R = mulberry32(5);
  for (const t of course.trees) {
    if (R() > keep && Math.abs(t.x - course.centerX(-t.z)) > course.halfWidth + 25) continue;
    const key = Math.floor(-t.z / STRETCH) * 4 + t.k;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(t);
  }
  // Three levels of detail. Distant stretches of forest use the lightest tree,
  // nearer stretches the mid one, and the trees right around the camera are
  // pulled out of their stretch into one set of full-detail meshes, rebuilt as
  // the camera moves.
  const stretches = [];
  const all = [];
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const [key, list] of buckets) {
    const k = ((key % 4) + 4) % 4;
    const si = Math.floor(key / 4);
    const [lo, fa] = [1, 2].map((lod) => {
      const mesh = new THREE.InstancedMesh(pairs[k][lod], treeMat, list.length);
      mesh.customDepthMaterial = treeDepth;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.noAO = true;
      return mesh;
    });
    list.forEach((t, i) => {
      e.set((R() - 0.5) * 0.06, t.r, (R() - 0.5) * 0.06);
      q.setFromEuler(e);
      sc.set(t.s * (0.9 + R() * 0.2), t.s, t.s * (0.9 + R() * 0.2));
      m4.compose(v3.set(t.x, t.y - 0.4, t.z), q, sc);
      const l = 0.85 + R() * 0.3;
      tint.setRGB(l, l * (0.97 + R() * 0.06), l * (0.96 + R() * 0.06));
      for (const mesh of [lo, fa]) {
        mesh.setMatrixAt(i, m4);
        mesh.setColorAt(i, tint);
      }
      all.push({ k, x: t.x, z: t.z, m: m4.clone(), c: tint.clone(), lo, fa, i, hi: false });
    });
    for (const mesh of [lo, fa]) {
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
    fa.visible = false;
    stretches.push({ s: (si + 0.5) * STRETCH, lo, fa });
  }
  const CELL = 20;
  const grid = new Map();
  all.forEach((t, id) => {
    const key = Math.floor(t.x / CELL) + ',' + Math.floor(t.z / CELL);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(id);
  });
  const hiR = quality.treeNear ?? 70;
  const cap = Math.max(64, Math.ceil(Math.PI * hiR * hiR * 0.06));
  const his = pairs.map((p) => {
    const mesh = new THREE.InstancedMesh(p[0], treeMat, cap);
    mesh.customDepthMaterial = treeDepth;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.noAO = true;
    mesh.count = 0;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), hiR + 20);
    group.add(mesh);
    return mesh;
  });
  let near = new Set();
  const last = new THREE.Vector3(1e9, 0, 0);
  const midR = quality.treeMid ?? 260;
  // cam: the camera position, or null for the mid trees everywhere
  group.userData.lod = (cam) => {
    const camS = cam ? -cam.z : null;
    for (const st of stretches) {
      const mid = camS == null || Math.abs(st.s - camS) < midR;
      st.lo.visible = mid;
      st.fa.visible = !mid;
    }
    if (cam && cam.distanceToSquared(last) < 9) return;
    if (cam) last.copy(cam);
    const next = new Set();
    if (cam) {
      const c0 = Math.floor((cam.x - hiR) / CELL), c1 = Math.floor((cam.x + hiR) / CELL);
      const r0 = Math.floor((cam.z - hiR) / CELL), r1 = Math.floor((cam.z + hiR) / CELL);
      for (let cx = c0; cx <= c1; cx++) {
        for (let cz = r0; cz <= r1; cz++) {
          const ids = grid.get(cx + ',' + cz);
          if (!ids) continue;
          for (const id of ids) {
            const t = all[id];
            if ((t.x - cam.x) ** 2 + (t.z - cam.z) ** 2 < hiR * hiR) next.add(id);
          }
        }
      }
    }
    const dirty = new Set();
    for (const id of near) {
      if (next.has(id)) continue;
      const t = all[id];
      t.lo.setMatrixAt(t.i, t.m);
      t.fa.setMatrixAt(t.i, t.m);
      dirty.add(t.lo).add(t.fa);
    }
    for (const id of next) {
      if (near.has(id)) continue;
      const t = all[id];
      t.lo.setMatrixAt(t.i, ZERO);
      t.fa.setMatrixAt(t.i, ZERO);
      dirty.add(t.lo).add(t.fa);
    }
    for (const m of dirty) m.instanceMatrix.needsUpdate = true;
    near = next;
    const n = [0, 0, 0];
    for (const id of near) {
      const t = all[id];
      const mesh = his[t.k];
      if (n[t.k] >= cap) continue;
      mesh.setMatrixAt(n[t.k], t.m);
      mesh.setColorAt(n[t.k], t.c);
      n[t.k]++;
    }
    his.forEach((mesh, k) => {
      mesh.count = n[k];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (cam) mesh.boundingSphere.center.copy(cam);
    });
  };
  const rb = new Map();
  for (const r of course.rocks) {
    const key = Math.floor(-r.z / STRETCH) * 4 + r.k;
    if (!rb.has(key)) rb.set(key, []);
    rb.get(key).push(r);
  }
  for (const [key, list] of rb) {
    const k = ((key % 4) + 4) % 4;
    const mesh = new THREE.InstancedMesh(rockVariants[k], rockMat, list.length);
    list.forEach((r, i) => {
      e.set((R() - 0.5) * 0.4, r.r, (R() - 0.5) * 0.4);
      q.setFromEuler(e);
      const s = r.s;
      sc.set(s * (0.9 + R() * 0.3), s * (r.face ? 1.3 : 0.8 + R() * 0.4), s);
      m4.compose(v3.set(r.x, r.y - s * 0.15, r.z), q, sc);
      mesh.setMatrixAt(i, m4);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
