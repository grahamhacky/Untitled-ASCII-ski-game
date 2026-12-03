// Everything built on the hill by people: rails, boxes, logs, painted lip
// lines, marker poles, the start and finish arches and a working chairlift.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, lerp, clamp } from './util.js';
import { barkNormal } from './snow.js';

function bannerTexture(text, sub, bg, fg) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = fg;
  g.font = '600 86px "Inter", "Helvetica Neue", Arial, sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  if (g.letterSpacing !== undefined) g.letterSpacing = '18px';
  g.fillText(text, c.width / 2, sub ? 66 : 82);
  if (sub) {
    g.font = '500 30px "Inter", "Helvetica Neue", Arial, sans-serif';
    if (g.letterSpacing !== undefined) g.letterSpacing = '10px';
    g.globalAlpha = 0.75;
    g.fillText(sub, c.width / 2, 126);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// a ribbon laid on the snow, used for painted lip and knuckle lines
function snowStrip(course, f, u, width, depth, color) {
  const segs = 24;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const v = f.v + lerp(-width / 2, width / 2, i / segs);
    for (const du of [-depth / 2, depth / 2]) {
      const s = f.s + u + du;
      const x = course.centerX(s) + v;
      const z = -s;
      pos.push(x, course.H(x, z) + 0.02, z);
    }
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({ color, roughness: 0.75, transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })
  );
  m.receiveShadow = true;
  return m;
}

export function buildPark(course, scene, quality) {
  const group = new THREE.Group();
  group.name = 'park';
  scene.add(group);
  const R = mulberry32(course.def.seed + 3);

  const steel = new THREE.MeshStandardMaterial({ color: 0xb9bec4, metalness: 1, roughness: 0.28 });
  const paintedRail = [
    new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.6, roughness: 0.38 }),
    new THREE.MeshStandardMaterial({ color: 0xe0a21a, metalness: 0.4, roughness: 0.42 }),
    steel,
  ];
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x2b2e33, metalness: 0.8, roughness: 0.5 });
  const boxTop = new THREE.MeshStandardMaterial({ color: 0xe9ecef, metalness: 0, roughness: 0.32 });
  const boxSides = [
    new THREE.MeshStandardMaterial({ color: 0xc23a22, roughness: 0.55, metalness: 0.2 }),
    new THREE.MeshStandardMaterial({ color: 0x1f4d8f, roughness: 0.55, metalness: 0.2 }),
    new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.6, metalness: 0.2 }),
  ];
  const bark = new THREE.MeshStandardMaterial({ color: 0x5b4636, roughness: 0.95, normalMap: barkNormal(), normalScale: new THREE.Vector2(1.6, 1.6) });
  const snowCap = new THREE.MeshStandardMaterial({ color: 0xf2f5f9, roughness: 0.7 });

  for (const r of course.rails) {
    const pts = r.pts.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    if (r.kind === 'rail') {
      const path = new THREE.CurvePath();
      for (let i = 0; i < pts.length - 1; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
      const tubeSegs = Math.max(8, Math.round(r.len * 4));
      const tube = new THREE.TubeGeometry(path, tubeSegs, 0.032, 12, false);
      const m = new THREE.Mesh(tube, R.pick(paintedRail));
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
      addPosts(r, 0.024, darkSteel);
      // end caps
      for (const p of [pts[0], pts[pts.length - 1]]) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.033, 12, 8), m.material);
        cap.position.copy(p);
        group.add(cap);
      }
    } else if (r.kind === 'box') {
      const top = [];
      const sides = [];
      for (const sg of r.segs) {
        const a = new THREE.Vector3(sg.a.x, sg.a.y, sg.a.z);
        const b = new THREE.Vector3(sg.b.x, sg.b.y, sg.b.z);
        const dir = b.clone().sub(a);
        const L = dir.length();
        dir.normalize();
        const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
        const up = new THREE.Vector3().crossVectors(right, dir).normalize();
        const basis = new THREE.Matrix4().makeBasis(right, up, dir);
        const mid = a.clone().add(b).multiplyScalar(0.5);
        // top plate
        const tp = new THREE.BoxGeometry(r.halfW * 2 + 0.02, 0.03, L + 0.01);
        tp.applyMatrix4(basis);
        tp.translate(mid.x, mid.y - 0.015, mid.z);
        top.push(tp);
        // body down into the snow
        const depth = 0.55;
        const bd = new THREE.BoxGeometry(r.halfW * 2 - 0.02, depth, L);
        bd.translate(0, -depth / 2 - 0.03, 0);
        bd.applyMatrix4(basis);
        bd.translate(mid.x, mid.y, mid.z);
        sides.push(bd);
      }
      const tm = new THREE.Mesh(mergeGeometries(top), boxTop);
      const sm = new THREE.Mesh(mergeGeometries(sides), R.pick(boxSides));
      for (const m of [tm, sm]) {
        m.castShadow = true;
        m.receiveShadow = true;
        group.add(m);
      }
    } else {
      // a felled trunk with a cap of snow
      const path = new THREE.CurvePath();
      for (let i = 0; i < pts.length - 1; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
      const rad = 0.24;
      const tube = new THREE.TubeGeometry(path, Math.max(8, Math.round(r.len * 3)), rad, 14, false);
      // knots and taper
      const p = tube.attributes.position;
      const uv = tube.attributes.uv;
      for (let i = 0; i < p.count; i++) uv.setXY(i, uv.getX(i) * r.len * 1.5, uv.getY(i) * 2);
      const center = (d) => course.railPoint(r, d);
      const lg = new THREE.Mesh(tube, bark);
      lg.position.y = -rad + 0.02;
      lg.castShadow = true;
      lg.receiveShadow = true;
      group.add(lg);
      const capG = new THREE.TubeGeometry(path, Math.max(8, Math.round(r.len * 3)), rad * 0.62, 10, false);
      const cp = capG.attributes.position;
      for (let i = 0; i < cp.count; i++) cp.setY(i, cp.getY(i) + rad * 0.32 - rad + 0.02);
      capG.computeVertexNormals();
      const cap = new THREE.Mesh(capG, snowCap);
      cap.scale.set(1, 1, 1);
      cap.receiveShadow = true;
      group.add(cap);
      // stubs of broken branches
      for (let d = 1; d < r.len - 1; d += 1.3 + R() * 1.5) {
        const c = center(d);
        const st = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.45, 6), bark);
        st.position.set(c.x, c.y - rad + 0.02, c.z);
        st.rotation.set(R() * 1.2 - 0.6, R() * 6, R() < 0.5 ? 1.3 : -1.3);
        st.translateY(0.3);
        st.castShadow = true;
        group.add(st);
      }
      void p;
    }
  }

  function addPosts(r, rad, mat) {
    const geos = [];
    for (let d = 0.35; d < r.len; d += 2.2) {
      const p = course.railPoint(r, Math.min(d, r.len - 0.2));
      const gy = course.H(p.x, p.z);
      const h = p.y - gy + 0.4;
      if (h < 0.1) continue;
      const g = new THREE.CylinderGeometry(rad, rad, h, 8);
      g.translate(p.x, p.y - h / 2 - 0.02, p.z);
      geos.push(g);
      // foot plate along the rail, sitting in the snow
      const plate = new THREE.BoxGeometry(0.06, 0.03, 0.5);
      plate.rotateY(Math.atan2(p.seg.d.x, p.seg.d.z));
      plate.translate(p.x, gy - 0.005, p.z);
      geos.push(plate);
    }
    if (!geos.length) return;
    const m = new THREE.Mesh(mergeGeometries(geos.map((g) => g.toNonIndexed())), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // painted lip lines and knuckle lines so features read at speed
  const lipBlue = 0x2a5fd6;
  const knuckle = 0x2d8a5a;
  for (const f of course.feats) {
    if (f.type === 'jump' || f.type === 'gap') {
      if (course.def.style !== 'bc') group.add(snowStrip(course, f, f.prof.lipU - 0.12, f.w * 0.92, 0.22, lipBlue));
      if (f.type === 'jump') {
        const kn = f.prof.lipU + 1.2 + f.deck + 1.2;
        group.add(snowStrip(course, f, kn, f.w * 1.2, 0.18, knuckle));
      }
    }
    if (f.type === 'ramp') {
      group.add(snowStrip(course, f, f.len - 0.4, f.w * 0.9, 0.14, lipBlue));
    }
  }

  // marker poles: piste edges and feature flanks
  const poleGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.7, 8);
  poleGeo.translate(0, 0.85, 0);
  const poleMats = [new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.5 }), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5 })];
  const poles = [];
  for (let s = 20; s < course.finishS; s += 22) {
    for (const side of [-1, 1]) {
      const v = side * (course.halfWidth - 1 + R() * 2);
      const x = course.centerX(s) + v;
      if (!course.clearOfFeatures(s, v, 1)) continue;
      poles.push({ x, z: -s, k: (Math.floor(s / 22) + (side > 0 ? 1 : 0)) % 2 });
    }
  }
  for (const f of course.feats) {
    if (f.type !== 'jump' || course.def.style === 'bc' || f.tableW) continue;
    for (const side of [-1, 1]) {
      const s = f.s + f.prof.lipU - 0.5;
      const v = f.v + side * (f.w / 2 + 1.6 + f.h);
      poles.push({ x: course.centerX(s) + v, z: -s, k: 0 });
    }
  }
  for (const k of [0, 1]) {
    const list = poles.filter((p) => p.k === k);
    const im = new THREE.InstancedMesh(poleGeo, poleMats[k], list.length);
    const m = new THREE.Matrix4();
    list.forEach((p, i) => {
      m.makeRotationZ((R() - 0.5) * 0.08);
      m.setPosition(p.x, course.H(p.x, p.z) - 0.1, p.z);
      im.setMatrixAt(i, m);
    });
    im.castShadow = true;
    group.add(im);
  }

  buildContestDressing(course, group, R);

  // start and finish arches
  const arch = (s, text, sub, bg) => {
    const g = new THREE.Group();
    const cx = course.centerX(s);
    const w = course.halfWidth * 0.62;
    const y = course.H(cx, -s);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.5, metalness: 0.5 });
    for (const side of [-1, 1]) {
      const px = cx + side * w;
      const gy = course.H(px, -s);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 7.5, 0.5), postMat);
      post.position.set(px, gy + 3.75, -s);
      post.castShadow = true;
      g.add(post);
    }
    const tex = bannerTexture(text, sub, bg, '#ffffff');
    const bm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
    const tex2 = tex.clone();
    tex2.wrapS = THREE.RepeatWrapping;
    tex2.repeat.x = -1;
    tex2.offset.x = 1;
    const bm2 = new THREE.MeshStandardMaterial({ map: tex2, roughness: 0.6 });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(w * 2 + 0.5, 1.6, 0.25), [postMat, postMat, postMat, postMat, bm, bm2]);
    banner.position.set(cx, y + 6.6, -s);
    banner.castShadow = true;
    g.add(banner);
    group.add(g);
  };
  arch(2, 'SENJE', course.def.name.toUpperCase(), '#14161a');
  arch(course.finishS, 'FINISH', 'SENJE FREESTYLE', '#d9481c');

  // safety fence around the finish arena
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0xff5a14, roughness: 0.7, transparent: true, opacity: 0.88, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    const pos = [];
    const idx = [];
    let n = 0;
    for (let s = course.finishS - 60; s <= course.finishS + 90; s += 2) {
      const v = side * (course.halfWidth + 3 + (s - course.finishS) * 0.08);
      const x = course.centerX(s) + v;
      const y = course.H(x, -s);
      pos.push(x, y + 0.05, -s, x, y + 1.1, -s);
      if (n > 0) {
        const a = (n - 1) * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      n++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, fenceMat);
    m.castShadow = true;
    group.add(m);
  }

  const lift = buildLift(course, group, R);
  return { group, update: (t) => lift.update(t) };
}

// --- chairlift ---------------------------------------------------------------

function buildLift(course, group, R) {
  const side = course.def.style === 'bc' ? -1 : 1;
  const off = side * (course.halfWidth + 24);
  const towers = [];
  for (let s = -60; s < course.finishS + 120; s += 110) {
    const x = course.centerX(s) + off;
    const y = course.H(x, -s);
    towers.push(new THREE.Vector3(x, y + 11, -s));
  }
  const steel = new THREE.MeshStandardMaterial({ color: 0x8b9098, metalness: 0.85, roughness: 0.42 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.6, roughness: 0.5 });
  const geos = [];
  const darkGeos = [];
  for (const t of towers) {
    const gy = t.y - 11;
    const pole = new THREE.CylinderGeometry(0.28, 0.4, 11.5, 10);
    pole.translate(t.x, gy + 5.75, t.z);
    geos.push(pole);
    const arm = new THREE.BoxGeometry(5.2, 0.35, 0.35);
    arm.translate(t.x, t.y + 0.3, t.z);
    geos.push(arm);
    for (const dx of [-2.3, 2.3]) {
      const sheave = new THREE.BoxGeometry(0.3, 0.45, 2.2);
      sheave.translate(t.x + dx, t.y, t.z);
      darkGeos.push(sheave);
    }
    const base = new THREE.CylinderGeometry(0.8, 0.9, 0.6, 12);
    base.translate(t.x, gy + 0.1, t.z);
    darkGeos.push(base);
  }
  const tm = new THREE.Mesh(mergeGeometries(geos.map((g) => g.toNonIndexed())), steel);
  const dm = new THREE.Mesh(mergeGeometries(darkGeos.map((g) => g.toNonIndexed())), dark);
  tm.castShadow = dm.castShadow = true;
  group.add(tm, dm);

  // two cable lines with sag between towers
  const lines = [-2.3, 2.3].map((dx) => {
    const pts = [];
    for (let i = 0; i < towers.length - 1; i++) {
      const a = towers[i];
      const b = towers[i + 1];
      for (let k = 0; k < 12; k++) {
        const t = k / 12;
        const sag = Math.sin(t * Math.PI) * 1.6;
        pts.push(new THREE.Vector3(lerp(a.x, b.x, t) + dx, lerp(a.y, b.y, t) - sag, lerp(a.z, b.z, t)));
      }
    }
    const last = towers[towers.length - 1];
    pts.push(new THREE.Vector3(last.x + dx, last.y, last.z));
    return pts;
  });
  for (const pts of lines) {
    const curve = new THREE.CatmullRomCurve3(pts);
    const g = new THREE.TubeGeometry(curve, pts.length * 2, 0.03, 5, false);
    group.add(new THREE.Mesh(g, dark));
  }
  // cumulative lengths for moving chairs along each line
  const paths = lines.map((pts) => {
    const acc = [0];
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + pts[i].distanceTo(pts[i - 1]));
    return { pts, acc, len: acc[acc.length - 1] };
  });
  const chairGeo = (() => {
    const parts = [];
    const hanger = new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6);
    hanger.translate(0, -1.2, 0);
    parts.push(hanger);
    const seat = new THREE.BoxGeometry(1.9, 0.1, 0.55);
    seat.translate(0, -2.45, 0.08);
    parts.push(seat);
    const back = new THREE.BoxGeometry(1.9, 0.6, 0.08);
    back.translate(0, -2.15, -0.2);
    parts.push(back);
    const bar = new THREE.BoxGeometry(1.9, 0.04, 0.04);
    bar.translate(0, -1.95, 0.55);
    parts.push(bar);
    return mergeGeometries(parts.map((g) => g.toNonIndexed()));
  })();
  const chairMat = new THREE.MeshStandardMaterial({ color: 0x1d4f91, roughness: 0.5, metalness: 0.4 });
  const spacing = 24;
  const count = Math.floor(paths[0].len / spacing);
  const chairs = new THREE.InstancedMesh(chairGeo, chairMat, count * 2);
  chairs.castShadow = true;
  chairs.frustumCulled = false;
  group.add(chairs);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const sample = (path, d) => {
    d = ((d % path.len) + path.len) % path.len;
    let lo = 0;
    let hi = path.acc.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (path.acc[mid] < d) lo = mid;
      else hi = mid;
    }
    const t = (d - path.acc[lo]) / (path.acc[hi] - path.acc[lo] || 1);
    return p.lerpVectors(path.pts[lo], path.pts[hi], t);
  };
  const update = (time) => {
    const speed = 2.3;
    for (let li = 0; li < 2; li++) {
      const path = paths[li];
      const dir = li === 0 ? 1 : -1;
      for (let i = 0; i < count; i++) {
        const d = i * spacing + dir * time * speed;
        sample(path, d);
        const yaw = Math.atan2(path.pts[1].x - path.pts[0].x, path.pts[1].z - path.pts[0].z) + (dir < 0 ? Math.PI : 0);
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw + Math.PI / 2);
        m.compose(p, q, one);
        chairs.setMatrixAt(li * count + i, m);
      }
    }
    chairs.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { update };
}

// --- contest dressing for square-cut tables ----------------------------------

function signTexture(bg, fg, w, h, text, size) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = fg;
  g.font = `italic 800 ${size}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + size * 0.05);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Blue paint on the lip corners, pennant flags on the corners, A-frame signs
// along the deck edges and a branded cube beside each tier: the things that
// make a contest line read from the top.
function buildContestDressing(course, group, R) {
  const tables = course.feats.filter((f) => f.type === 'jump' && f.tableW);
  if (!tables.length) return;
  const at = (s, v, lift = 0) => {
    const x = course.centerX(s) + v;
    return new THREE.Vector3(x, course.H(x, -s) + lift, -s);
  };
  const yaw = (s) => -Math.atan(course.centerDX(s));
  // a neighbouring table in the same tier covers this edge
  const covered = (f, v) => tables.some((g) => g !== f && Math.abs(g.s - f.s) < 6 && Math.abs(v - g.v) < g.tableW * 0.5 + 0.5);

  const paint = [];
  const flags = [];
  const signs = [];
  const cubes = [];
  const seenTier = new Set();
  for (const f of tables) {
    const lipS = f.s + f.prof.lipU;
    const kn = f.prof.lipU + 1.2 + f.deck;
    for (const side of [-1, 1]) {
      // painted corner squares on the lip and its pennants
      paint.push({ s: lipS - 0.35, v: f.v + side * (f.w * 0.5 - 0.35) });
      flags.push({ s: lipS - 0.2, v: f.v + side * (f.w * 0.5 + 0.15), side });
      // A-frame signs on the deck edge near the knuckle, outer edges only
      const ev = f.v + side * (f.tableW * 0.5 - 1.1);
      if (!covered(f, f.v + side * (f.tableW * 0.5 + 0.8))) signs.push({ s: f.s + kn - 2.5, v: ev });
    }
    // one cube per tier, on the snow outside the terrace
    const key = Math.round(f.s / 20);
    if (!seenTier.has(key)) {
      seenTier.add(key);
      const row = tables.filter((g) => Math.abs(g.s - f.s) < 6);
      const outer = Math.max(...row.map((g) => g.v + g.tableW * 0.5));
      cubes.push({ s: f.s + f.prof.lipU - 6, v: outer + 3.5 + R() * 2, r: (R() - 0.5) * 0.5 });
    }
  }

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  const inst = (geo, mat, list, place, shadow = true) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => {
      const [p, ry, rz] = place(it);
      e.set(0, ry, rz || 0);
      q.setFromEuler(e);
      m4.compose(p, q, one);
      im.setMatrixAt(i, m4);
    });
    im.castShadow = shadow;
    im.receiveShadow = true;
    group.add(im);
  };

  // paint: thin slabs that follow the lip surface
  const paintMat = new THREE.MeshStandardMaterial({ color: 0x1f5fe0, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  inst(new THREE.BoxGeometry(0.7, 0.04, 0.7), paintMat, paint, (it) => [at(it.s, it.v, 0.0), yaw(it.s)], false);

  // flags: a thin pole and a blue pennant swung off it
  const poleGeo = new THREE.CylinderGeometry(0.018, 0.022, 1.3, 6);
  poleGeo.translate(0, 0.65, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.4, metalness: 0.6 });
  inst(poleGeo, poleMat, flags, (it) => [at(it.s, it.v, -0.1), yaw(it.s)]);
  const pen = new THREE.BufferGeometry();
  pen.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.3, 0, 0, 0.98, 0, 0.42, 1.16, 0], 3));
  pen.computeVertexNormals();
  const penMat = new THREE.MeshStandardMaterial({ color: 0x2b63d9, roughness: 0.8, side: THREE.DoubleSide });
  inst(pen, penMat, flags, (it) => [at(it.s, it.v, -0.1), yaw(it.s) + (it.side > 0 ? Math.PI * 0.5 : Math.PI * 0.5) + (R() - 0.5) * 0.5]);

  // A-frame signs: a triangular prism with the course mark on both faces
  const signTex = signTexture('#1f5fe0', '#ffffff', 512, 160, 'SENJE', 118);
  signTex.wrapS = THREE.RepeatWrapping;
  signTex.repeat.set(3, 1);
  const signGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.25, 3, 1);
  signGeo.rotateZ(Math.PI / 2);
  signGeo.rotateX(Math.PI);
  const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.65 });
  inst(signGeo, signMat, signs, (it) => [at(it.s, it.v, 0.18), yaw(it.s)]);

  // cubes: a big branded box sitting beside each tier
  const cubeTex = signTexture('#1f5fe0', '#ffffff', 256, 256, 'SENJE', 74);
  const cubeGeo = new THREE.BoxGeometry(1.7, 1.7, 1.7);
  cubeGeo.translate(0, 0.78, 0);
  const cubeMat = new THREE.MeshStandardMaterial({ map: cubeTex, roughness: 0.7 });
  inst(cubeGeo, cubeMat, cubes, (it) => [at(it.s, it.v), yaw(it.s) + it.r]);
}
