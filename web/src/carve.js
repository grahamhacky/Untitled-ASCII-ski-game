// Carved park features. The physics treats kickers, tables, step-downs and
// rail ramps as part of the height field, but a height field cannot draw a
// cut wall: its triangles smear into a slope a grid cell wide. So every carved
// feature is drawn here as its own solid of snow, sampled from the same
// profile and outline the physics uses, with a groomed top, a small rounded
// edge where the cutter left it, and near vertical walls with their own
// cut-snow texture. The terrain mesh leaves these out (Course.Hrender).

import * as THREE from 'three';
import { clamp, sstep } from './util.js';
import { cutWallNormal } from './snow.js';

let wallMat = null;
function wallMaterial() {
  if (wallMat) return wallMat;
  wallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0,
    normalMap: cutWallNormal(),
    normalScale: new THREE.Vector2(0.55, 0.55),
  });
  return wallMat;
}

export function buildCarved(course, snowMat, quality) {
  const group = new THREE.Group();
  group.name = 'carved';
  const res = quality.terrainRes;
  const du = clamp(res * 0.28, 0.12, 0.3);
  const colStep = clamp(res * 0.7, 0.3, 0.7);
  const bevel = 0.06;
  for (const f of course.feats) {
    if (!f.carved) continue;
    const m = buildFeature(course, f, du, colStep, bevel, snowMat);
    if (m) group.add(...m);
  }
  return group;
}

function buildFeature(c, f, du, colStep, bevel, snowMat) {
  // the stretch of the feature that stands above the slope
  let uA = Infinity;
  let uB = -Infinity;
  for (let u = 0; u <= f.u1; u += 0.05) {
    if (c.carvedP(f, u) > 0.004) {
      uA = Math.min(uA, u);
      uB = Math.max(uB, u);
    }
  }
  if (!(uB > uA)) return null;
  uA = Math.max(0, uA - 0.1);
  uB = Math.min(f.u1, uB + 0.1);
  // rows: even spacing, packed tight where the outline steps out at the lip
  const rows = [];
  for (let u = uA; u < uB; u += du) rows.push(u);
  rows.push(uB);
  if (f.type === 'jump') {
    const l = f.prof.lipU;
    for (let k = 0; k <= 12; k++) rows.push(l - 0.2 + k * 0.05);
  }
  rows.sort((a, b) => a - b);
  for (let i = rows.length - 1; i > 0; i--) if (rows[i] - rows[i - 1] < 0.02) rows.splice(i, 1);

  const side = c.carvedSide(f);
  let maxHW = 0;
  for (const u of rows) maxHW = Math.max(maxHW, c.carvedHW(f, u));
  const nIn = Math.max(4, Math.ceil((maxHW * 2) / colStep));
  // columns across the top: inner grid, then the rounded edge each side
  const ts = [];
  for (let k = 0; k <= nIn; k++) ts.push(-1 + (2 * k) / nIn);
  const nc = ts.length + 2;
  const nr = rows.length;

  const tPos = new Float32Array(nr * nc * 3);
  const tCol = new Float32Array(nr * nc * 3);
  const tUv = new Float32Array(nr * nc * 2);
  const tSoft = new Float32Array(nr * nc);
  // walls: four vertices per side per row (edge top, edge, foot, buried)
  const wPos = new Float32Array(nr * 2 * 3 * 3);
  const wCol = new Float32Array(nr * 2 * 3 * 3);
  const wUv = new Float32Array(nr * 2 * 3 * 2);
  const along = [0, 0];
  const prevEdge = [null, null];

  for (let i = 0; i < nr; i++) {
    const u = rows[i];
    const s = f.s + u;
    const cx = c.centerX(s);
    const z = -s;
    const p = c.carvedP(f, u);
    const hw = c.carvedHW(f, u);
    const up = p > 0.004;
    const topAt = (v) => {
      const x = cx + f.v + v;
      // the same surface the physics rides: the slope, anything dug into
      // it (a neighbour's landing), plus this feature
      const g = c.Hrender(x, z);
      return up ? g + p : g - 0.06;
    };
    // inner grid, stopping short of the edge by the bevel
    const inner = Math.max(0.05, hw - bevel);
    let k = 0;
    const put = (v, y, shade) => {
      const o = (i * nc + k) * 3;
      const x = cx + f.v + v;
      tPos[o] = x;
      tPos[o + 1] = y;
      tPos[o + 2] = z;
      // groomed snow, a touch brighter on the worn lip and the rounded edge
      tCol[o] = 0.905 * shade;
      tCol[o + 1] = 0.93 * shade;
      tCol[o + 2] = 0.96 * shade;
      tUv[(i * nc + k) * 2] = x * 0.42;
      tUv[(i * nc + k) * 2 + 1] = z * 0.42;
      tSoft[i * nc + k] = 0;
      k++;
    };
    const edgeY = (sgn) => topAt(sgn * hw) - (up ? bevel * 0.75 : 0);
    put(-hw, edgeY(-1), 1.02);
    for (const t of ts) put(t * inner, topAt(t * inner), 1);
    put(hw, edgeY(1), 1.02);

    // walls from the rounded edge down into the snow, leaning out by `side`
    for (let sd = 0; sd < 2; sd++) {
      const sgn = sd === 0 ? -1 : 1;
      const xTop = cx + f.v + sgn * hw;
      const yTop = edgeY(sgn);
      const xFoot = cx + f.v + sgn * (hw + side);
      const ground = c.Hrender(xFoot, z);
      const yFoot = up ? Math.min(ground, yTop) : yTop;
      const pts = [
        [xTop, yTop],
        [xFoot, yFoot],
        [xFoot, yFoot - 0.35],
      ];
      // distance along the outline, so the drag marks stay vertical
      const e = [xTop, z];
      if (prevEdge[sd]) along[sd] += Math.hypot(e[0] - prevEdge[sd][0], e[1] - prevEdge[sd][1]);
      prevEdge[sd] = e;
      for (let q = 0; q < 3; q++) {
        const o = ((i * 2 + sd) * 3 + q) * 3;
        wPos[o] = pts[q][0];
        wPos[o + 1] = pts[q][1];
        wPos[o + 2] = z;
        // contact shade: the foot of a wall sits in its own shadow
        const hAbove = Math.max(0, pts[q][1] - ground);
        const ao = 0.72 + 0.26 * sstep(0, 1.4, hAbove);
        wCol[o] = 0.9 * ao;
        wCol[o + 1] = 0.935 * ao;
        wCol[o + 2] = 0.985 * ao;
        const ou = ((i * 2 + sd) * 3 + q) * 2;
        wUv[ou] = along[sd] * 0.45;
        wUv[ou + 1] = pts[q][1] * 0.45;
      }
    }
  }

  // top surface
  const tIdx = [];
  for (let i = 0; i < nr - 1; i++) {
    for (let j = 0; j < nc - 1; j++) {
      const a = i * nc + j;
      const b = a + 1;
      const d = a + nc;
      const e = d + 1;
      tIdx.push(a, b, d, b, e, d);
    }
  }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
  top.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
  top.setAttribute('uv', new THREE.BufferAttribute(tUv, 2));
  top.setAttribute('aSoft', new THREE.BufferAttribute(tSoft, 1));
  top.setIndex(tIdx);
  top.computeVertexNormals();
  fixUp(top);

  // walls: left side faces -x, right side +x
  const wIdx = [];
  for (let i = 0; i < nr - 1; i++) {
    for (let sd = 0; sd < 2; sd++) {
      for (let q = 0; q < 2; q++) {
        const a = (i * 2 + sd) * 3 + q;
        const b = a + 1;
        const d = ((i + 1) * 2 + sd) * 3 + q;
        const e = d + 1;
        if (sd === 0) wIdx.push(a, d, b, b, d, e);
        else wIdx.push(a, b, d, b, e, d);
      }
    }
  }
  const wall = new THREE.BufferGeometry();
  wall.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
  wall.setAttribute('color', new THREE.BufferAttribute(wCol, 3));
  wall.setAttribute('uv', new THREE.BufferAttribute(wUv, 2));
  wall.setIndex(wIdx);
  wall.computeVertexNormals();

  const mTop = new THREE.Mesh(top, snowMat);
  const mWall = new THREE.Mesh(wall, wallMaterial());
  for (const m of [mTop, mWall]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
  }
  return [mTop, mWall];
}

// top normals always point up, even where a face is steep
function fixUp(g) {
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) {
    if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  }
}
