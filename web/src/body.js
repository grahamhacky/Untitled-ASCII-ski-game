// The rider's body: one skinned figure in full freeski kit, built at start-up
// from sculpted cross-sections and driven by the same joints the animation
// and the crash ragdoll already solve.
//
// Every garment is lofted along a chain of rest-pose joints. Each ring of the
// loft is a superellipse with its own width and depth, plus folds: stacking at
// the ankles, bunching behind the knees and inside the elbows, a gathered hem.
// Skin weights blend smoothly across each joint, so knees and elbows bend
// instead of hinging between separate pieces. Pants, jacket and sleeves carry
// a "looseness" attribute that the cloth shader uses to billow and ripple the
// fabric in the airflow: baggy pants flap harder the faster you go.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fabricNormal } from './snow.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));

// piecewise-linear lookup in a table of [key, ...values]
function table(rows, k) {
  if (k <= rows[0][0]) return rows[0].slice(1);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i];
    const b = rows[i + 1];
    if (k <= b[0]) {
      const t = (k - a[0]) / (b[0] - a[0]);
      const s = t * t * (3 - 2 * t);
      return a.slice(1).map((v, j) => v + (b[j + 1] - v) * s);
    }
  }
  return rows[rows.length - 1].slice(1);
}

// --- rest pose and bones -------------------------------------------------------

export function restJoints(J) {
  const r = [];
  r[J.pelvis] = V(0, 0.98, 0);
  r[J.chest] = V(0, 1.34, 0);
  r[J.neck] = V(0, 1.48, 0);
  r[J.head] = V(0, 1.62, 0);
  r[J.shL] = V(0.2, 1.36, 0);
  r[J.elL] = V(0.27, 1.0795, 0);
  r[J.haL] = V(0.31, 0.8105, 0.02);
  r[J.shR] = V(-0.2, 1.36, 0);
  r[J.elR] = V(-0.27, 1.0795, 0);
  r[J.haR] = V(-0.31, 0.8105, 0.02);
  r[J.hipL] = V(0.1, 0.95, 0);
  r[J.knL] = V(0.1, 0.5, 0.02);
  r[J.ftL] = V(0.1, 0.04, 0);
  r[J.hipR] = V(-0.1, 0.95, 0);
  r[J.knR] = V(-0.1, 0.5, 0.02);
  r[J.ftR] = V(-0.1, 0.04, 0);
  return r;
}

function boneDefs(J) {
  // kind: 'across' twists with the shoulder line, 'arm' with the forearm plane
  return [
    { n: 'pelvis', a: J.pelvis, b: J.chest, kind: 'across' },
    { n: 'chest', a: J.chest, b: J.neck, kind: 'across' },
    { n: 'head', a: J.neck, b: J.head, kind: 'across' },
    { n: 'upL', a: J.shL, b: J.elL, kind: 'arm', stretch: true },
    { n: 'foreL', a: J.elL, b: J.haL, kind: 'arm', stretch: true },
    { n: 'handL', a: J.elL, b: J.haL, kind: 'arm', atB: true },
    { n: 'upR', a: J.shR, b: J.elR, kind: 'arm', stretch: true },
    { n: 'foreR', a: J.elR, b: J.haR, kind: 'arm', stretch: true },
    { n: 'handR', a: J.elR, b: J.haR, kind: 'arm', atB: true },
    { n: 'thighL', a: J.hipL, b: J.knL, kind: 'across', stretch: true },
    { n: 'shinL', a: J.knL, b: J.ftL, kind: 'across', stretch: true },
    { n: 'thighR', a: J.hipR, b: J.knR, kind: 'across', stretch: true },
    { n: 'shinR', a: J.knR, b: J.ftR, kind: 'across', stretch: true },
  ];
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _h = new THREE.Vector3();

function bodyFrame(W, J, ctx) {
  ctx.across.subVectors(W[J.shL], W[J.shR]).normalize();
  ctx.up.subVectors(W[J.neck], W[J.pelvis]).normalize();
  ctx.fwd.crossVectors(ctx.across, ctx.up);
  if (ctx.fwd.lengthSq() < 1e-8) ctx.fwd.set(0, 0, 1);
  ctx.fwd.normalize();
}

function boneMatrix(def, W, ctx, out) {
  const A = W[def.a];
  const B = W[def.b];
  _y.subVectors(B, A);
  const len = _y.length() || 1e-4;
  _y.divideScalar(len);
  if (def.kind === 'across') {
    _x.copy(ctx.across).addScaledVector(_y, -ctx.across.dot(_y));
    if (_x.lengthSq() < 1e-6) _x.crossVectors(_y, ctx.fwd);
    _x.normalize();
    _z.crossVectors(_x, _y);
  } else {
    _h.copy(ctx.fwd).multiplyScalar(-1).addScaledVector(ctx.up, -0.5);
    _z.copy(_h).addScaledVector(_y, -_h.dot(_y));
    if (_z.lengthSq() < 1e-6) _z.copy(ctx.up).addScaledVector(_y, -ctx.up.dot(_y));
    _z.normalize();
    _x.crossVectors(_y, _z);
  }
  const sy = def.stretch ? len / def.rest : 1;
  out.makeBasis(_x, _y.multiplyScalar(sy), _z);
  out.setPosition(def.atB ? B : A);
  return out;
}

// --- lofting -----------------------------------------------------------------

// A tube along a polyline of rest-space points. section(d, a, t) returns
// [rx, rz, dx, dz, disp]: half width along the side axis, half depth along
// the front axis, an offset of the centre, and a radial displacement for folds.
// d is the distance along the path, t = d / length, a the angle round the
// ring (0 at the front). weights(d, t, a, p) returns [[bone, w], ...].
function loft(o) {
  const pts = o.path;
  const segL = [];
  let L = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = pts[i].distanceTo(pts[i + 1]);
    segL.push(l);
    L += l;
  }
  const at = (d, out) => {
    d = Math.max(0, Math.min(L, d));
    let acc = 0;
    for (let i = 0; i < segL.length; i++) {
      if (d <= acc + segL[i] || i === segL.length - 1) {
        const t = segL[i] > 0 ? (d - acc) / segL[i] : 0;
        return out.lerpVectors(pts[i], pts[i + 1], Math.min(1, t));
      }
      acc += segL[i];
    }
    return out.copy(pts[pts.length - 1]);
  };
  const rings = Math.max(2, Math.ceil(L / o.step));
  const radial = o.radial;
  const n = o.n || 2;
  const pos = [];
  const uv = [];
  const sIdx = [];
  const sW = [];
  const loose = [];
  const c = new THREE.Vector3();
  const c0 = new THREE.Vector3();
  const c1 = new THREE.Vector3();
  const T = new THREE.Vector3();
  const S = new THREE.Vector3();
  const F = new THREE.Vector3();
  const p = new THREE.Vector3();
  const centers = [];
  for (let i = 0; i <= rings; i++) {
    const d = (i / rings) * L;
    const t = i / rings;
    at(d, c);
    // tangent smoothed over a few centimetres, so bends at joints round off
    at(d - 0.03, c0);
    at(d + 0.03, c1);
    T.subVectors(c1, c0).normalize();
    S.copy(o.side).addScaledVector(T, -o.side.dot(T)).normalize();
    F.crossVectors(T, S);
    if (F.dot(o.front) < 0) F.negate();
    centers.push(c.clone());
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const [rx, rz, dx, dz, disp] = o.section(d, a, t);
      const ex = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / n);
      const ez = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / n);
      p.copy(c)
        .addScaledVector(S, ex * (rx + disp) + dx)
        .addScaledVector(F, ez * (rz + disp) + dz);
      pos.push(p.x, p.y, p.z);
      uv.push(j / radial, o.uvV ? o.uvV(d, t, p) : t);
      const w = o.weights(d, t, a, p);
      pushWeights(sIdx, sW, w);
      loose.push(o.loose ? o.loose(d, t, a, p) : 0);
    }
  }
  const idx = [];
  const rr = radial + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * rr + j;
      const b = a + 1;
      const d2 = a + rr;
      const e = d2 + 1;
      idx.push(a, d2, b, b, d2, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sW, 4));
  g.setAttribute('aLoose', new THREE.Float32BufferAttribute(loose, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  // make sure the outside is the front face
  const mid = Math.floor(rings / 2) * rr;
  const nrm = g.attributes.normal;
  const v0 = new THREE.Vector3().fromBufferAttribute(g.attributes.position, mid);
  const n0 = new THREE.Vector3().fromBufferAttribute(nrm, mid);
  if (n0.dot(v0.sub(centers[Math.floor(rings / 2)])) < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

function pushWeights(sIdx, sW, w) {
  const list = w.filter((e) => e[1] > 1e-4).sort((p, q) => q[1] - p[1]).slice(0, 4);
  let tot = 0;
  for (const e of list) tot += e[1];
  for (let k = 0; k < 4; k++) {
    sIdx.push(list[k] ? list[k][0] : 0);
    sW.push(list[k] ? list[k][1] / tot : 0);
  }
}

// a rigid piece (helmet, glove) built in a bone's own frame, moved to rest
function rigid(geo, bone, restM) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.applyMatrix4(restM[bone]);
  const n = g.attributes.position.count;
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    si[i * 4] = bone;
    sw[i * 4] = 1;
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setAttribute('aLoose', new THREE.BufferAttribute(new Float32Array(n), 1));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'aLoose'].includes(k)) g.deleteAttribute(k);
  return g;
}

// --- printed details on the fabric ------------------------------------------------

const css = (hex) => '#' + new THREE.Color(hex).getHexString();
const shadeCss = (hex, k) => '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

// u runs round the body from the front centre, v up the garment
function jacketMap(o) {
  return canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = css(o.jacket);
    g.fillRect(0, 0, w, h);
    // shoulder yoke in the second colour, dipping lower at the back
    g.fillStyle = css(o.jacket2);
    g.beginPath();
    g.moveTo(0, 0);
    for (let x = 0; x <= w; x += 8) {
      const u = x / w;
      const y = h * (0.2 + 0.07 * (1 - Math.cos(u * Math.PI * 2)) * 0.5);
      g.lineTo(x, y);
    }
    g.lineTo(w, 0);
    g.fill();
    // welt seam under the yoke
    g.strokeStyle = 'rgba(0,0,0,0.25)';
    g.lineWidth = 3;
    g.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const u = x / w;
      const y = h * (0.2 + 0.07 * (1 - Math.cos(u * Math.PI * 2)) * 0.5) + 2;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    // hem band
    g.fillStyle = shadeCss(o.jacket, 0.72);
    g.fillRect(0, h - 34, w, 34);
    // front zip with its storm flap
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.fillRect(0, 0, 5, h);
    g.fillRect(w - 5, 0, 5, h);
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(5, 0, 10, h);
    // chest pocket zip, angled, on the rider's left
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(w * 0.07, h * 0.3);
    g.lineTo(w * 0.15, h * 0.4);
    g.stroke();
    // hand pockets
    g.lineWidth = 4;
    for (const u of [0.11, 0.89]) {
      g.beginPath();
      g.moveTo(w * u, h * 0.62);
      g.lineTo(w * (u + (u < 0.5 ? 0.05 : -0.05)), h * 0.78);
      g.stroke();
    }
    // small logo on the right chest
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.font = 'italic 800 34px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.fillText('SENJE', w * 0.9, h * 0.36);
    // side panels slightly darker for shape
    const grd = g.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0.18, 'rgba(0,0,0,0)');
    grd.addColorStop(0.25, 'rgba(0,0,0,0.12)');
    grd.addColorStop(0.32, 'rgba(0,0,0,0)');
    grd.addColorStop(0.68, 'rgba(0,0,0,0)');
    grd.addColorStop(0.75, 'rgba(0,0,0,0.12)');
    grd.addColorStop(0.82, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
}

function sleeveMap(o) {
  return canvasTex(512, 1024, (g, w, h) => {
    g.fillStyle = css(o.jacket);
    g.fillRect(0, 0, w, h);
    // yoke colour over the shoulder cap, then the cuff
    g.fillStyle = css(o.jacket2);
    g.fillRect(0, h * 0.84, w, h * 0.16);
    g.fillStyle = shadeCss(o.jacket, 0.7);
    g.fillRect(0, 0, w, h * 0.07);
    // seam down the back of the arm
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(w * 0.5 - 2, 0, 4, h);
    // an accent stripe on the upper arm
    g.fillStyle = o.accent;
    g.globalAlpha = 0.9;
    g.fillRect(w * 0.18, h * 0.56, w * 0.06, h * 0.22);
  });
}

function pantsMap(o) {
  return canvasTex(512, 1024, (g, w, h) => {
    g.fillStyle = css(o.pants);
    g.fillRect(0, 0, w, h);
    // v = 0 at the hem (bottom of the canvas is v = 0 after the flip)
    const Y = (v) => h * (1 - v);
    // outer side seam and inner seam
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.fillRect(w * 0.25 - 2, 0, 4, h);
    g.fillRect(w * 0.75 - 2, 0, 4, h);
    // cargo pocket on the outer thigh with its flap
    g.fillStyle = shadeCss(o.pants, 0.86);
    g.fillRect(w * 0.16, Y(0.7), w * 0.18, h * 0.16);
    g.fillStyle = shadeCss(o.pants, 0.74);
    g.fillRect(w * 0.155, Y(0.71), w * 0.19, h * 0.035);
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 2;
    g.strokeRect(w * 0.16, Y(0.7), w * 0.18, h * 0.16);
    // articulated knee panel
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.lineWidth = 3;
    for (const v of [0.46, 0.56]) {
      g.beginPath();
      g.moveTo(w * 0.86, Y(v));
      g.quadraticCurveTo(w, Y(v + 0.02), w * 1.0, Y(v));
      g.moveTo(0, Y(v));
      g.quadraticCurveTo(w * 0.08, Y(v - 0.02), w * 0.14, Y(v));
      g.stroke();
    }
    // reinforced kick patch at the inside hem and the hem band
    g.fillStyle = shadeCss(o.pants, 0.6);
    g.fillRect(w * 0.62, Y(0.09), w * 0.26, h * 0.09);
    g.fillStyle = shadeCss(o.pants, 0.78);
    g.fillRect(0, Y(0.025), w, h * 0.025);
    // a small logo by the outer pocket
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.font = 'italic 800 26px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
    g.save();
    g.translate(w * 0.25, Y(0.42));
    g.rotate(-Math.PI / 2);
    g.textAlign = 'center';
    g.fillText('SENJE', 0, 8);
    g.restore();
  });
}

// --- cloth shader ----------------------------------------------------------------

function clothMaterial(params, wind, key) {
  const m = new THREE.MeshPhysicalMaterial(params);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = wind.uWind;
    sh.uniforms.uTime = wind.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLoose;\nuniform vec3 uWind;\nuniform float uTime;')
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
{
  // airflow over the rider: the windward side is pressed flat, the lee side
  // billows, and ripples run downwind along the loose fabric
  float spd = length(uWind);
  vec3 wd = spd > 0.05 ? uWind / spd : vec3(0.0);
  float k = clamp(spd / 20.0, 0.0, 1.0);
  vec3 nrm = normalize(objectNormal);
  float lee = dot(nrm, wd);
  float ph = dot(transformed, wd) * 17.0 - uTime * (7.0 + spd * 0.55);
  float rip = sin(ph + transformed.y * 9.0) * 0.6 + sin(ph * 1.9 + dot(transformed.xz, vec2(13.0, -11.0))) * 0.4;
  float flap = sin(uTime * (11.0 + spd * 0.35) + transformed.y * 23.0 + transformed.x * 17.0) * 0.5 + 0.5;
  vec3 off = wd * (0.018 + 0.03 * max(lee, 0.0)) * k;
  off += nrm * rip * (0.006 + 0.016 * k) * (0.35 + 0.65 * max(lee, 0.0));
  off += nrm * (flap - 0.5) * 0.01 * k;
  // a little movement even standing still
  off += nrm * sin(uTime * 1.7 + transformed.y * 6.0) * 0.0025;
  transformed += off * aLoose;
}`
      );
  };
  m.customProgramCacheKey = () => 'senje-cloth-' + key;
  return m;
}

// --- the figure -----------------------------------------------------------------

export function createBody(J, outfit) {
  const o = outfit;
  const rest = restJoints(J);
  const defs = boneDefs(J);
  const B = {};
  defs.forEach((d, i) => (B[d.n] = i));
  const ctx = { across: new THREE.Vector3(), up: new THREE.Vector3(), fwd: new THREE.Vector3() };
  bodyFrame(rest, J, ctx);
  const restM = defs.map((d) => {
    d.rest = rest[d.a].distanceTo(rest[d.b]);
    return boneMatrix(d, rest, ctx, new THREE.Matrix4());
  });
  const bones = defs.map(() => {
    const b = new THREE.Bone();
    b.matrixAutoUpdate = false;
    b.matrixWorldAutoUpdate = false;
    return b;
  });
  const skeleton = new THREE.Skeleton(bones, restM.map((m) => m.clone().invert()));

  const wind = { uWind: { value: new THREE.Vector3() }, uTime: { value: 0 } };
  const twill = (rep, k = 0.35) => {
    const t = fabricNormal('twill').clone();
    t.repeat.set(rep[0], rep[1]);
    t.needsUpdate = true;
    return { normalMap: t, normalScale: new THREE.Vector2(k, k) };
  };
  const shell = (map, rep, rough, key) =>
    clothMaterial(
      {
        color: 0xffffff,
        map,
        roughness: rough,
        metalness: 0,
        sheen: 0.35,
        sheenRoughness: 0.75,
        sheenColor: new THREE.Color(0xffffff).multiplyScalar(0.25),
        side: THREE.DoubleSide,
        ...twill(rep),
      },
      wind,
      key
    );
  const M = {
    jacket: shell(jacketMap(o), [10, 10], 0.68, 'jacket'),
    sleeve: shell(sleeveMap(o), [6, 10], 0.68, 'sleeve'),
    pants: shell(pantsMap(o), [6, 14], 0.86, 'pants'),
    gaiter: clothMaterial({ color: 0x2a2d33, roughness: 0.95, ...twill([8, 3], 0.4) }, wind, 'gaiter'),
    glove: new THREE.MeshPhysicalMaterial({ color: 0x18191c, roughness: 0.5, clearcoat: 0.2, clearcoatRoughness: 0.6 }),
    gloveCuff: new THREE.MeshPhysicalMaterial({ color: new THREE.Color(o.jacket2), roughness: 0.8 }),
    helmet: new THREE.MeshPhysicalMaterial({ color: o.helmet, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.6 }),
    helmetTrim: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6 }),
    lens: new THREE.MeshPhysicalMaterial({ color: o.lens, metalness: 1, roughness: 0.05, envMapIntensity: 1.8, clearcoat: 1 }),
    frame: new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.55 }),
    strap: new THREE.MeshStandardMaterial({ color: new THREE.Color(o.accent), roughness: 0.75 }),
  };
  const meshes = [];
  const add = (geo, mat) => {
    const m = new THREE.SkinnedMesh(geo, mat);
    m.bind(skeleton, new THREE.Matrix4());
    m.frustumCulled = false;
    m.castShadow = true;
    m.receiveShadow = true;
    meshes.push(m);
    return m;
  };

  // pants: a seat, then one baggy leg each side that stacks over the boot
  {
    const seat = loft({
      path: [V(0, 1.1, 0), V(0, 0.83, -0.005)],
      side: V(1, 0, 0),
      front: V(0, 0, 1),
      step: 0.012,
      radial: 40,
      n: 2.3,
      section: (d, a, t) => {
        const y = 1.1 - d;
        const [rx, rz, dz] = table([[0.83, 0.05, 0.04, -0.01], [0.86, 0.16, 0.13, -0.01], [0.92, 0.19, 0.15, -0.008], [1.0, 0.187, 0.146, 0], [1.1, 0.178, 0.138, 0.005]], y);
        // a little extra room in the seat
        const back = Math.max(0, -Math.cos(a)) * 0.012 * bump(y, 0.93, 0.06);
        return [rx, rz, 0, dz, back + Math.sin(a * 6 + y * 30) * 0.002];
      },
      weights: (d, t, a, p) => {
        const y = p.y;
        const side = p.x > 0 ? B.thighL : B.thighR;
        const w = 0.55 * sstep(0.98, 0.84, y) * Math.min(1, Math.abs(p.x) / 0.12);
        return [[B.pelvis, 1 - w], [side, w]];
      },
      loose: () => 0.05,
      uvV: (d, t, p) => p.y,
    });
    add(seat, M.pants);
    for (const sgn of [1, -1]) {
      const hip = sgn > 0 ? J.hipL : J.hipR;
      const kn = sgn > 0 ? J.knL : J.knR;
      const ft = sgn > 0 ? J.ftL : J.ftR;
      const th = sgn > 0 ? B.thighL : B.thighR;
      const sh = sgn > 0 ? B.shinL : B.shinR;
      const top = V(rest[hip].x * 0.95, 1.02, 0);
      const hem = V(rest[ft].x, -0.065, 0.018);
      const leg = loft({
        path: [top, rest[hip].clone(), rest[kn].clone(), rest[ft].clone(), hem],
        side: V(sgn, 0, 0),
        front: V(0, 0, 1),
        step: 0.014,
        radial: 36,
        n: 2.1,
        section: (d, a, t) => {
          const y = top.y - d;
          const [r, rz, dz] = table(
            [
              [-0.065, 0.136, 0.172, 0.032],
              [0.0, 0.138, 0.16, 0.024],
              [0.1, 0.136, 0.146, 0.012],
              [0.25, 0.13, 0.138, 0.004],
              [0.4, 0.126, 0.134, 0],
              [0.5, 0.124, 0.134, 0.004],
              [0.62, 0.127, 0.134, 0],
              [0.78, 0.13, 0.136, 0],
              [0.92, 0.124, 0.134, 0],
              [1.02, 0.12, 0.13, 0],
            ],
            y
          );
          // the inside of each leg is cut narrower so the legs do not cross
          const sa = Math.sin(a);
          const inner = sa < 0 ? 0.76 + 0.24 * sstep(0.95, 1.02, y) : 1;
          // folds: stacking at the boot, bunching behind the knee, soft
          // diagonal drape down the thigh
          const stack = sstep(0.36, 0.04, y) * (0.016 * Math.sin(y * 64 + 1.6 * Math.sin(a * 2 + sgn)) * (0.6 + 0.4 * Math.sin(a * 3 + y * 9)));
          const knee = bump(y, 0.5, 0.06) * Math.max(0, -Math.cos(a)) * 0.012 * Math.sin(a * 9 + y * 40);
          const drape = 0.004 * Math.sin(y * 24 + a * 2 * sgn) * sstep(0.95, 0.6, y);
          return [r * inner, rz, 0, dz, stack + knee + drape];
        },
        weights: (d, t, a, p) => {
          const y = p.y;
          const kneeW = sstep(0.57, 0.43, y);
          const pel = 0.6 * sstep(0.93, 1.02, y);
          return [[B.pelvis, pel], [th, (1 - kneeW) * (1 - pel)], [sh, kneeW * (1 - pel)]];
        },
        // the lower leg and the back of the leg move the most
        loose: (d, t, a, p) => {
          const y = p.y;
          return (0.35 + 0.65 * sstep(0.7, 0.1, y)) * (0.75 + 0.25 * Math.max(0, -Math.cos(a))) * sstep(1.0, 0.85, y);
        },
        uvV: (d, t, p) => (p.y + 0.065) / 1.085,
      });
      add(leg, M.pants);
    }
  }

  // jacket: an oversized shell, cut long, with a hood rolled at the back
  {
    const torso = loft({
      path: [V(0, 0.84, 0), V(0, 1.555, 0)],
      side: V(1, 0, 0),
      front: V(0, 0, 1),
      step: 0.01,
      radial: 56,
      n: 2.5,
      section: (d, a, t) => {
        const y = 0.84 + d;
        const [rx, rz, dz] = table(
          [
            [0.84, 0.238, 0.184, 0.005],
            [0.92, 0.232, 0.178, 0.004],
            [1.02, 0.206, 0.16, 0.006],
            [1.14, 0.205, 0.158, 0.012],
            [1.24, 0.214, 0.162, 0.016],
            [1.32, 0.222, 0.152, 0.012],
            [1.38, 0.208, 0.134, 0.004],
            [1.43, 0.165, 0.115, -0.002],
            [1.47, 0.108, 0.1, 0.008],
            [1.51, 0.098, 0.1, 0.016],
            [1.555, 0.096, 0.104, 0.02],
          ],
          y
        );
        // gathered hem and soft folds at the waist where the shell bunches
        const hem = sstep(0.96, 0.84, y) * 0.006 * Math.sin(a * 9 + 0.7);
        const waist = bump(y, 1.04, 0.07) * 0.005 * Math.sin(y * 70 + 2 * Math.sin(a * 3));
        // the shell hangs off the shoulder blades at the back
        const back = Math.max(0, -Math.cos(a)) * 0.01 * bump(y, 1.2, 0.12);
        return [rx, rz, 0, dz, hem + waist + back];
      },
      weights: (d, t, a, p) => {
        const y = p.y;
        const up = sstep(1.12, 1.26, y);
        const head = 0.45 * sstep(1.46, 1.555, y);
        // the front of the hem rides up with the thighs
        const legW = 0.22 * sstep(0.97, 0.84, y) * Math.pow(Math.max(0, Math.cos(a)), 2) * sstep(0, 0.12, Math.abs(p.x));
        const th = p.x > 0 ? B.thighL : B.thighR;
        const body = 1 - legW;
        return [
          [B.pelvis, (1 - up) * body],
          [B.chest, up * body * (1 - head)],
          [B.head, up * body * head],
          [th, legW],
        ];
      },
      loose: (d, t, a, p) => 0.15 + 0.6 * sstep(1.0, 0.84, p.y),
      uvV: (d, t, p) => (p.y - 0.84) / 0.715,
    });
    add(torso, M.jacket);

    // hood rolled up behind the collar
    const hood = new THREE.SphereGeometry(1, 28, 16);
    const hp = hood.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i);
      const y = hp.getY(i);
      const z = hp.getZ(i);
      const f = 1 + 0.08 * Math.sin(x * 9 + y * 5) + 0.05 * Math.sin(z * 11 - x * 4);
      hp.setXYZ(i, x * 0.13 * f, y * 0.07 * f, z * 0.06 * f);
    }
    hood.computeVertexNormals();
    hood.translate(0, 0.075, -0.125);
    add(rigid(hood, B.chest, restM), M.jacket);

    // sleeves from inside the shoulder to over the glove cuff
    for (const sgn of [1, -1]) {
      const sh = sgn > 0 ? J.shL : J.shR;
      const el = sgn > 0 ? J.elL : J.elR;
      const ha = sgn > 0 ? J.haL : J.haR;
      const up = sgn > 0 ? B.upL : B.upR;
      const fo = sgn > 0 ? B.foreL : B.foreR;
      const start = V(0.12 * sgn, 1.385, 0);
      const wrist = rest[ha].clone();
      const dir = wrist.clone().sub(rest[el]).normalize();
      const end = wrist.clone().addScaledVector(dir, 0.03);
      const dShoulder = start.distanceTo(rest[sh]);
      const dElbow = dShoulder + rest[sh].distanceTo(rest[el]);
      const dWrist = dElbow + rest[el].distanceTo(wrist);
      const sleeve = loft({
        path: [start, rest[sh].clone(), rest[el].clone(), wrist, end],
        side: V(sgn, 0, 0),
        front: V(0, 0, 1),
        step: 0.012,
        radial: 28,
        n: 2,
        section: (d, a) => {
          const [r] = table(
            [
              [0, 0.094],
              [dShoulder, 0.09],
              [dShoulder + 0.1, 0.087],
              [dElbow, 0.082],
              [dElbow + 0.12, 0.079],
              [dWrist - 0.03, 0.074],
              [dWrist + 0.03, 0.071],
            ],
            d
          );
          const elbowFold = bump(d, dElbow, 0.05) * 0.009 * Math.sin(a * 5 + d * 60);
          const cuffStack = bump(d, dWrist - 0.02, 0.04) * 0.007 * Math.sin(d * 140 + Math.sin(a * 2) * 2);
          return [r, r * 0.95, 0, 0, elbowFold + cuffStack];
        },
        weights: (d) => {
          const chest = 0.65 * sstep(dShoulder, 0, d);
          const ew = sstep(dElbow - 0.05, dElbow + 0.05, d);
          return [[B.chest, chest], [up, (1 - ew) * (1 - chest)], [fo, ew * (1 - chest)]];
        },
        loose: (d) => 0.18 + 0.3 * sstep(dElbow, dWrist, d),
      });
      add(sleeve, M.sleeve);
    }
  }

  // neck gaiter pulled up to the goggles
  {
    const g = loft({
      path: [V(0, 1.44, 0), V(0, 1.585, 0)],
      side: V(1, 0, 0),
      front: V(0, 0, 1),
      step: 0.008,
      radial: 32,
      n: 2.2,
      section: (d, a) => {
        const y = 1.44 + d;
        const [rx, rz, dz] = table([[1.44, 0.072, 0.074, 0], [1.5, 0.07, 0.078, 0.01], [1.55, 0.078, 0.096, 0.024], [1.585, 0.08, 0.1, 0.028]], y);
        return [rx, rz, 0, dz, 0.0025 * Math.sin(y * 120 + a * 2)];
      },
      weights: (d, t, a, p) => {
        const h = sstep(1.46, 1.52, p.y);
        return [[B.chest, 1 - h], [B.head, h]];
      },
      loose: () => 0.06,
    });
    add(g, M.gaiter);
  }

  // helmet, goggles and strap, in the head bone's frame (origin at the neck,
  // y up through the skull, z forward)
  {
    // H0: goggle line above the neck joint. The kit sits low on the head so
    // the collar meets the gaiter just under the goggles.
    const H0 = 0.125;
    const R = 0.138;
    const shellG = new THREE.SphereGeometry(R, 56, 28, 0, Math.PI * 2, 0, Math.PI * 0.6);
    const sp = shellG.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      let x = sp.getX(i);
      let y = sp.getY(i);
      let z = sp.getZ(i);
      // a freeski lid: flatter crown, longer at the back, squarer sides
      const crown = y / R;
      y *= 1 - 0.1 * Math.max(0, crown - 0.55);
      x *= 0.93 * (1 + 0.03 * (1 - crown));
      z *= z < 0 ? 1.12 : 1.04;
      // two vent channels each side of the centre line on the crown
      const ch = Math.max(0, crown - 0.45) * (Math.exp(-(((x - 0.035) / 0.008) ** 2)) + Math.exp(-(((x + 0.035) / 0.008) ** 2))) * (z > -0.06 ? 1 : 0.4);
      const n = Math.hypot(x, y, z) || 1;
      x -= (x / n) * ch * 0.006;
      y -= (y / n) * ch * 0.006;
      z -= (z / n) * ch * 0.006;
      sp.setXYZ(i, x, y, z);
    }
    shellG.computeVertexNormals();
    shellG.translate(0, H0 + 0.035, -0.01);
    add(rigid(shellG, B.head, restM), M.helmet);
    // a short brim over the goggles
    const brim = new THREE.CylinderGeometry(R * 1.0, R * 1.03, 0.012, 40, 1, false, -0.9, 1.8);
    brim.scale(0.95, 1, 1.12);
    brim.translate(0, H0 + 0.035 + 0.018, -0.006);
    add(rigid(brim, B.head, restM), M.helmet);
    // rubber trim along the lower edge
    const trim = new THREE.TorusGeometry(R * 0.93, 0.0075, 8, 56);
    trim.rotateX(Math.PI / 2);
    trim.scale(1, 1, 1.12);
    trim.translate(0, H0 + 0.035 - R * 0.31, -0.012);
    add(rigid(trim, B.head, restM), M.helmetTrim);
    // ear pads with a chin strap running under the gaiter line
    for (const s2 of [1, -1]) {
      const ear = new THREE.SphereGeometry(0.048, 16, 12);
      ear.scale(0.42, 1, 0.95);
      ear.translate(s2 * 0.124, H0 - 0.035, -0.012);
      add(rigid(ear, B.head, restM), M.helmetTrim);
    }
    // goggles: a deep frame with a foam edge, a toric mirrored lens, outriggers
    const frame = new THREE.CylinderGeometry(0.143, 0.137, 0.084, 48, 2, true, -1.32, 2.64);
    frame.scale(1, 1, 1.12);
    frame.translate(0, H0, 0.006);
    add(rigid(frame, B.head, restM), M.frame);
    const lens = new THREE.SphereGeometry(0.149, 48, 12, Math.PI * 0.5 - 1.14, 2.28, Math.PI * 0.5 - 0.24, 0.48);
    lens.scale(1, 1, 1.1);
    lens.translate(0, H0, 0.006);
    add(rigid(lens, B.head, restM), M.lens);
    for (const s2 of [1, -1]) {
      const out = new RoundedBoxGeometry(0.014, 0.05, 0.03, 2, 0.006);
      out.translate(s2 * 0.142, H0, -0.01);
      add(rigid(out, B.head, restM), M.frame);
    }
    const strap = new THREE.CylinderGeometry(0.142, 0.142, 0.044, 48, 1, true, 1.32, Math.PI * 2 - 2.64);
    strap.scale(0.97, 1, 1.13);
    strap.translate(0, H0 + 0.002, -0.008);
    add(rigid(strap, B.head, restM), M.strap);
  }

  // gloves, closed round the pole grip, with a gauntlet over the sleeve
  for (const sgn of [1, -1]) {
    const bone = sgn > 0 ? B.handL : B.handR;
    // in the hand frame: y runs from the wrist out along the forearm, z
    // points back, x is to the rider's left
    const fist = new RoundedBoxGeometry(0.058, 0.098, 0.088, 4, 0.022);
    fist.translate(0, 0.07, -0.004);
    const knuckles = new RoundedBoxGeometry(0.05, 0.088, 0.03, 3, 0.013);
    knuckles.translate(0.004 * sgn, 0.072, -0.048);
    const thumb = new THREE.CapsuleGeometry(0.014, 0.04, 4, 10);
    thumb.rotateZ(0.5 * sgn);
    thumb.translate(-0.03 * sgn, 0.05, -0.03);
    const gauntlet = new THREE.CylinderGeometry(0.054, 0.046, 0.085, 24, 1, true);
    gauntlet.translate(0, -0.005, 0);
    const glove = mergeGeometries([fist, knuckles, thumb].map((g) => (g.index ? g.toNonIndexed() : g)));
    add(rigid(glove, bone, restM), M.glove);
    add(rigid(gauntlet, bone, restM), M.gloveCuff);
  }

  const mats = [M.jacket, M.sleeve, M.pants, M.gaiter];
  return {
    meshes,
    materials: Object.values(M),
    pose(W) {
      bodyFrame(W, J, ctx);
      for (let i = 0; i < defs.length; i++) {
        boneMatrix(defs[i], W, ctx, bones[i].matrixWorld);
      }
    },
    // airflow over the rider in world space (metres per second)
    setWind(v, time) {
      wind.uWind.value.copy(v);
      wind.uTime.value = time;
    },
    dispose() {
      for (const m of meshes) m.geometry.dispose();
      for (const m of Object.values(M)) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
      void mats;
    },
  };
}
