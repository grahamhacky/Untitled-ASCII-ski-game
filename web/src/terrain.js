// Terrain meshes. The run is built as a strip of chunks whose columns follow
// the meandering centre line, dense where you ride and coarse up the valley
// walls. A separate, much larger mesh carries the distant mountains.

import * as THREE from 'three';
import { patchWorldMaterial } from './world.js';
import { clamp, lerp, sstep, Noise2 } from './util.js';
import { makeSnowMaterial, rockNormal } from './snow.js';

const CHUNK = 40;

function buildColumns(halfWidth, res) {
  const cols = [];
  const inner = halfWidth + 10;
  const vmax = 330;
  let v = 0;
  const pos = [0];
  while (v < vmax) {
    let step;
    if (v < inner) step = res;
    else if (v < inner + 40) step = lerp(res, 2.0, (v - inner) / 40);
    else if (v < inner + 120) step = lerp(2.0, 7.0, (v - inner - 40) / 80);
    else step = 9;
    v += step;
    pos.push(Math.min(v, vmax));
  }
  for (let i = pos.length - 1; i > 0; i--) cols.push(-pos[i]);
  for (let i = 0; i < pos.length; i++) cols.push(pos[i]);
  return cols;
}

// snow colour, groomer passes, hollows and exposed rock
function shade(course, x, z, s, v, ny, cav, out) {
  const soft = course.softness(x, z);
  // groomed corduroy passes: faint bands along the run
  const band = Math.sin(v * ((Math.PI * 2) / 4.6) + Math.sin(s * 0.01) * 0.8);
  const groom = (1 - soft) * band * 0.012;
  let r = lerp(0.9, 0.97, soft) + groom;
  let g = lerp(0.925, 0.975, soft) + groom;
  let b = lerp(0.955, 0.99, soft) + groom;
  // hollows hold blue shade and lose sky light
  const c = clamp(cav, -1, 1);
  r -= c * 0.09;
  g -= c * 0.07;
  b -= c * 0.03;
  // steep faces lose their snow
  const rock = sstep(0.72, 0.5, ny);
  if (rock > 0) {
    const n = course.noise2.n(x * 0.3, z * 0.3) * 0.08;
    r = lerp(r, 0.29 + n, rock);
    g = lerp(g, 0.27 + n, rock);
    b = lerp(b, 0.26 + n, rock);
  }
  out[0] = r;
  out[1] = g;
  out[2] = b;
}

export class TerrainBuilder {
  constructor(course, scene, sunDir, quality) {
    this.course = course;
    this.scene = scene;
    this.res = quality.terrainRes;
    this.material = makeSnowMaterial(sunDir, quality.pom ?? 12);
    this.cols = buildColumns(course.halfWidth, this.res);
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);
    this.sStart = -400;
    this.sEnd = course.finishS + 420;
    this.chunks = [];
    for (let s = this.sStart; s < this.sEnd; s += CHUNK) this.chunks.push(s);
    this.built = 0;
  }

  get total() {
    return this.chunks.length;
  }

  // build one chunk; returns false when everything is built
  buildNext() {
    if (this.built >= this.chunks.length) return false;
    const s0 = this.chunks[this.built++];
    this.group.add(this.buildChunk(s0, s0 + CHUNK));
    return this.built < this.chunks.length;
  }

  buildChunk(sA, sB) {
    const c = this.course;
    const cols = this.cols;
    const nc = cols.length;
    const rows = [];
    // rows are slightly denser than the columns; one extra row each side
    // gives seamless normals across chunk borders
    // a whole number of equal steps, so the last real row lands exactly on sB
    // and meets the next chunk without a gap
    const n = Math.max(1, Math.ceil((sB - sA) / (this.res * 0.9)));
    const rs = (sB - sA) / n;
    for (let k = -1; k <= n + 1; k++) rows.push(sA + k * rs);
    const nr = rows.length;
    const P = new Float32Array(nr * nc * 3);
    for (let i = 0; i < nr; i++) {
      const s = rows[i];
      const cx = c.centerX(s);
      for (let j = 0; j < nc; j++) {
        const x = cx + cols[j];
        const z = -s;
        const k = (i * nc + j) * 3;
        P[k] = x;
        P[k + 1] = c.Hrender(x, z);
        P[k + 2] = z;
      }
    }
    // output excludes the guard rows
    const or = nr - 2;
    const pos = new Float32Array(or * nc * 3);
    const nor = new Float32Array(or * nc * 3);
    const col = new Float32Array(or * nc * 3);
    const uv = new Float32Array(or * nc * 2);
    const soft = new Float32Array(or * nc);
    const tmp = [0, 0, 0];
    const at = (i, j, o) => P[(i * nc + j) * 3 + o];
    for (let i = 1; i < nr - 1; i++) {
      for (let j = 0; j < nc; j++) {
        const jl = Math.max(0, j - 1);
        const jr = Math.min(nc - 1, j + 1);
        // tangents across and down
        const ax = at(i, jr, 0) - at(i, jl, 0);
        const ay = at(i, jr, 1) - at(i, jl, 1);
        const az = at(i, jr, 2) - at(i, jl, 2);
        const bx = at(i + 1, j, 0) - at(i - 1, j, 0);
        const by = at(i + 1, j, 1) - at(i - 1, j, 1);
        const bz = at(i + 1, j, 2) - at(i - 1, j, 2);
        // n = b x a (pointing up)
        let nx = by * az - bz * ay;
        let ny = bz * ax - bx * az;
        let nz = bx * ay - by * ax;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l;
        ny /= l;
        nz /= l;
        if (ny < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        // cavity from the local laplacian
        const h = at(i, j, 1);
        const lap = (at(i, jl, 1) + at(i, jr, 1)) * 0.5 - h + ((at(i - 1, j, 1) + at(i + 1, j, 1)) * 0.5 - h);
        const spanX = Math.max(0.3, Math.abs(cols[jr] - cols[jl]) * 0.5);
        const cav = (lap / (spanX * spanX)) * 1.6;
        const o = ((i - 1) * nc + j) * 3;
        const x = at(i, j, 0);
        const z = at(i, j, 2);
        pos[o] = x;
        pos[o + 1] = h;
        pos[o + 2] = z;
        nor[o] = nx;
        nor[o + 1] = ny;
        nor[o + 2] = nz;
        shade(c, x, z, rows[i], cols[j], ny, cav, tmp);
        soft[(i - 1) * nc + j] = c.softness(x, z);
        col[o] = tmp[0];
        col[o + 1] = tmp[1];
        col[o + 2] = tmp[2];
        const u = ((i - 1) * nc + j) * 2;
        uv[u] = x * 0.42;
        uv[u + 1] = z * 0.42;
      }
    }
    const idx = new Uint32Array((or - 1) * (nc - 1) * 6);
    let q = 0;
    for (let i = 0; i < or - 1; i++) {
      for (let j = 0; j < nc - 1; j++) {
        const a = i * nc + j;
        const b = a + 1;
        const d = a + nc;
        const e = d + 1;
        // counter-clockwise seen from above (rows run downhill toward -z)
        idx[q++] = a;
        idx[q++] = b;
        idx[q++] = d;
        idx[q++] = b;
        idx[q++] = e;
        idx[q++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aSoft', new THREE.BufferAttribute(soft, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }
}

// --- distant mountains -------------------------------------------------------

export function buildBackdrop(course, scene) {
  const N = new Noise2(course.def.seed + 5);
  const mid = course.finishS * 0.5;
  const size = 14000;
  const n = 380;
  const geo = new THREE.PlaneGeometry(size, size, n, n);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  const cols = new Float32Array(p.count * 3);
  const covered = new Uint8Array(p.count);
  const sMin = -420;
  const sMax = course.finishS + 420;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i) - mid;
    const s = -z;
    const sc = clamp(s, sMin, sMax);
    const v = x - course.centerX(sc);
    // distance outside the course corridor
    const along = Math.max(0, s - sMax, sMin - s);
    const lat = Math.max(0, Math.abs(v) - 300);
    const d = Math.hypot(along, lat);
    let y = course.baseAt(s) + 0.0012 * Math.min(Math.abs(v), 330) ** 2;
    const out = Math.max(0, Math.abs(v) - course.halfWidth);
    y += Math.pow(Math.min(out, 600), 1.3) * 0.05 + Math.min(out, 600) * 0.03;
    // mountain ranges grow out of the valley walls
    const m = N.ridged(x * 0.00042, z * 0.00042, 6);
    const hills = N.fbm(x * 0.0011, z * 0.0011, 4);
    y += (m * 1700 + hills * 260) * sstep(150, 1800, d);
    // valley floor continues downhill beyond the finish
    if (s > sMax) y -= (s - sMax) * 0.18 * (1 - sstep(300, 1500, lat));
    // tuck well under the detailed terrain (which reaches |v| = 330), and mark
    // the vertices it fully covers so those triangles can be dropped: a sunken
    // surface right under the snow z-fights on low-precision depth buffers
    const inCourse = s > -380 && s < course.finishS + 400;
    const hide = 1 - sstep(325, 350, Math.abs(v));
    if (inCourse) y -= hide * 40;
    covered[i] = Math.abs(v) < 300 && s > -390 && s < course.finishS + 410 ? 1 : 0;
    p.setY(i, y);
  }
  {
    const index = geo.index.array;
    const keep = [];
    for (let t = 0; t < index.length; t += 3) {
      const a = index[t], b = index[t + 1], c = index[t + 2];
      if (covered[a] && covered[b] && covered[c]) continue;
      keep.push(a, b, c);
    }
    geo.setIndex(keep);
  }
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  const startY = course.baseAt(0);
  for (let i = 0; i < p.count; i++) {
    const ny = nrm.getY(i);
    const y = p.getY(i);
    const alt = y - startY;
    // snow everywhere it can stick, rock on the faces, forest low down
    const snow = sstep(0.62, 0.8, ny);
    const forest = sstep(-120, -420, alt) * sstep(0.55, 0.75, ny) * (0.5 + 0.5 * sstep(-0.2, 0.3, N.n(p.getX(i) * 0.004, p.getZ(i) * 0.004)));
    let r = lerp(0.36, 0.95, snow);
    let g = lerp(0.35, 0.965, snow);
    let b = lerp(0.36, 0.99, snow);
    r = lerp(r, 0.16, forest * 0.85);
    g = lerp(g, 0.2, forest * 0.85);
    b = lerp(b, 0.2, forest * 0.85);
    cols[i * 3] = r;
    cols[i * 3 + 1] = g;
    cols[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    normalMap: rockNormal(),
    normalScale: new THREE.Vector2(0.4, 0.4),
  });
  // world-space uv for the normal map
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) * 0.02, p.getZ(i) * 0.02);
  // rock: steep faces show bare, layered stone with snow caught on the ledges
  // and streaked down the gullies; the shading detail is procedural so it holds
  // up at any distance
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBW;\nvarying vec3 vBN;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvBW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvBN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vBW;
varying vec3 vBN;
float bH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bN(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(bH(i), bH(i + vec2(1, 0)), u.x), mix(bH(i + vec2(0, 1)), bH(i + vec2(1, 1)), u.x), u.y);
}
float bF(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * bN(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
float rockMask;
vec3 rockN;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec3 wn = normalize(vBN);
  float steep = 1.0 - wn.y;
  vec2 fl = normalize(wn.xz + 1e-4);
  vec2 q = vec2(dot(vBW.xz, vec2(-fl.y, fl.x)), dot(vBW.xz, fl));
  // gullies: streaks running down the fall line
  float gully = bF(vec2(q.x * 0.03, q.y * 0.004));
  float n1 = bF(vBW.xz * 0.006);
  float n2 = bF(vBW.xz * 0.05 + vBW.y * 0.01);
  rockMask = smoothstep(0.17, 0.3, steep + (n1 - 0.5) * 0.28 - (gully - 0.5) * 0.35);
  // ledges hold snow: the layers of the rock alternate bare and white
  float layer = sin(vBW.y * 0.06 + n1 * 9.0 + n2 * 2.5);
  float ledges = smoothstep(0.7, 0.98, layer) * smoothstep(0.45, 0.7, bF(vBW.xz * 0.012 + 3.7));
  rockMask *= 1.0 - ledges * (1.0 - smoothstep(0.4, 0.65, steep)) * 0.8;
  vec3 rock = mix(vec3(0.085, 0.082, 0.08), vec3(0.24, 0.225, 0.21), clamp(n2 * 1.25 - 0.1 + layer * 0.12, 0.0, 1.0));
  rock = mix(rock, rock * vec3(1.15, 1.0, 0.82), smoothstep(0.55, 0.75, bN(vBW.xz * 0.02)) * 0.5);
  diffuseColor.rgb = mix(diffuseColor.rgb, rock, rockMask);
}`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // fractured stone, from the gradient of the noise across the face
  vec2 p = vBW.xz * 0.035 + vec2(vBW.y * 0.02);
  float e = 0.35;
  float h0 = bF(p), hx = bF(p + vec2(e, 0.0)), hz = bF(p + vec2(0.0, e));
  vec3 wn = inverseTransformDirection(normal, viewMatrix);
  wn.x -= (hx - h0) / e * 1.4 * rockMask;
  wn.z -= (hz - h0) / e * 1.4 * rockMask;
  wn.y += sin(vBW.y * 0.23 + h0 * 11.0) * 0.06 * rockMask;
  normal = normalize((viewMatrix * vec4(normalize(wn), 0.0)).xyz);
}`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.75, rockMask);');
  };
  mat.customProgramCacheKey = () => 'senje-backdrop-v2';
  // aerial perspective for the far ranges: thinner than the valley haze and
  // capped, so the peaks keep their silhouette against the sky
  patchWorldMaterial(mat, { fogScale: 0.35, fogCap: 0.8, farShadow: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.z = -mid;
  mesh.receiveShadow = false;
  mesh.name = 'backdrop';
  scene.add(mesh);
  return mesh;
}
