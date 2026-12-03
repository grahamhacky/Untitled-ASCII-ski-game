// Trees and rocks. Each is generated once as a handful of variants and drawn
// instanced, split into stretches of the run so the camera and the shadow
// map only ever process what is nearby.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, Noise2, clamp, lerp } from './util.js';
import { barkNormal, rockNormal } from './snow.js';

const STRETCH = 80;

// --- conifer -----------------------------------------------------------------

function coniferGeometry(seed, opts) {
  const R = mulberry32(seed);
  const N = new Noise2(seed);
  const parts = [];
  const height = opts.height;
  // trunk
  const trunk = new THREE.CylinderGeometry(0.07, 0.2, height * 0.55, 8, 4);
  trunk.translate(0, height * 0.27, 0);
  paint(trunk, [0.2, 0.14, 0.1]);
  parts.push(trunk);
  // branch tiers, from wide at the bottom to a spire at the top
  const tiers = opts.tiers;
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1);
    const y0 = lerp(height * 0.16, height * 0.86, Math.pow(k, 0.92));
    const rad = lerp(opts.radius, 0.28, Math.pow(k, 0.85)) * (0.9 + R() * 0.2);
    const h = lerp(height * 0.24, height * 0.16, k);
    const segs = 22;
    const g = new THREE.BufferGeometry();
    const pos = [];
    const col = [];
    const idx = [];
    // apex
    pos.push(0, y0 + h, 0);
    col.push(0, 0, 0);
    const ring = (rr, yy, jag, droop) => {
      const start = pos.length / 3;
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2 + t * 0.7;
        // alternate branch tips and gaps, with noise
        const tip = i % 2 === 0 ? 1 : 1 - jag;
        const n = N.n(Math.cos(a) * 2 + t * 3, Math.sin(a) * 2) * 0.25;
        const r = rr * (tip + n);
        pos.push(Math.cos(a) * r, yy - (i % 2 === 0 ? droop : 0) + n * 0.2, Math.sin(a) * r);
        col.push(0, 0, 0);
      }
      return start;
    };
    const mid = ring(rad * 0.55, y0 + h * 0.45, 0.25, h * 0.08);
    const outer = ring(rad, y0, 0.4, h * 0.22);
    const under = ring(rad * 0.35, y0 + h * 0.05, 0.1, 0);
    for (let i = 0; i < segs; i++) {
      const i1 = (i + 1) % segs;
      idx.push(0, mid + i1, mid + i);
      idx.push(mid + i, mid + i1, outer + i);
      idx.push(mid + i1, outer + i1, outer + i);
      // underside back to the trunk
      idx.push(outer + i, outer + i1, under + i);
      idx.push(outer + i1, under + i1, under + i);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // foliage reads better with normals bent outward from the trunk
    const p = g.attributes.position;
    const nn = g.attributes.normal;
    const c = g.attributes.color;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const l = Math.hypot(x, (y - y0) * 0.6, z) || 1;
      const bx = lerp(nn.getX(i), x / l, 0.55);
      const by = lerp(nn.getY(i), ((y - y0) * 0.6) / l + 0.35, 0.55);
      const bz = lerp(nn.getZ(i), z / l, 0.55);
      const bl = Math.hypot(bx, by, bz);
      nn.setXYZ(i, bx / bl, by / bl, bz / bl);
      // snow sits on the upper faces; inner needles are darker
      const outerK = clamp(Math.hypot(x, z) / rad, 0, 1);
      const up = nn.getY(i);
      const snow = clamp((up - 0.35) * 2.2, 0, 1) * opts.snow * (0.55 + 0.45 * N.n(x * 3 + 5, z * 3 + t) + 0.45) * (i < 1 + segs ? 1 : 0.8);
      let r = lerp(0.05, 0.11, outerK);
      let gg = lerp(0.1, 0.19, outerK);
      let b = lerp(0.08, 0.12, outerK);
      if (y < y0 + h * 0.06 && Math.hypot(x, z) < rad * 0.5) {
        r *= 0.5;
        gg *= 0.5;
        b *= 0.5;
      }
      const sn = clamp(snow, 0, 1);
      c.setXYZ(i, lerp(r, 0.93, sn), lerp(gg, 0.95, sn), lerp(b, 0.98, sn));
    }
    parts.push(g.toNonIndexed());
  }
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)).map(stripUV), false);
  merged.computeBoundingSphere();
  return merged;
}

function stripUV(g) {
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.attributes.position);
  out.setAttribute('normal', g.attributes.normal || g.computeVertexNormals() || g.attributes.normal);
  out.setAttribute('color', g.attributes.color);
  return out;
}

function paint(g, rgb) {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = rgb[0];
    c[i * 3 + 1] = rgb[1];
    c[i * 3 + 2] = rgb[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
}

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
  const treeVariants = [
    coniferGeometry(11, { height: 9, radius: 2.3, tiers: quality.treeTiers, snow: 0.9 }),
    coniferGeometry(23, { height: 11.5, radius: 2.6, tiers: quality.treeTiers + 1, snow: 0.6 }),
    coniferGeometry(37, { height: 7.5, radius: 2.0, tiers: quality.treeTiers - 1, snow: 1.0 }),
  ];
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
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
  for (const [key, list] of buckets) {
    const k = ((key % 4) + 4) % 4;
    const mesh = new THREE.InstancedMesh(treeVariants[k], treeMat, list.length);
    list.forEach((t, i) => {
      e.set((R() - 0.5) * 0.06, t.r, (R() - 0.5) * 0.06);
      q.setFromEuler(e);
      sc.set(t.s * (0.9 + R() * 0.2), t.s, t.s * (0.9 + R() * 0.2));
      m4.compose(v3.set(t.x, t.y - 0.4, t.z), q, sc);
      mesh.setMatrixAt(i, m4);
      const l = 0.85 + R() * 0.3;
      tint.setRGB(l, l * (0.97 + R() * 0.06), l);
      mesh.setColorAt(i, tint);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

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
