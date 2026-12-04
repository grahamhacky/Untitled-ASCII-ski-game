// Snow and rock surface materials. The normal detail is generated at start-up
// from tileable noise, and the snow shader adds view-dependent glints that
// only appear where the sun can reach.

import * as THREE from 'three';
import { mulberry32 } from './util.js';

// tileable value-noise height field, several octaves
export function tileNoise(size, seed, octaves, persistence = 0.5, first = 0) {
  const rnd = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let o = first; o < first + octaves; o++) {
    const cells = 4 << o;
    const grid = new Float32Array(cells * cells);
    for (let i = 0; i < grid.length; i++) grid[i] = rnd();
    const k = cells / size;
    for (let y = 0; y < size; y++) {
      const gy = y * k;
      const y0 = Math.floor(gy);
      const fy = gy - y0;
      const sy = fy * fy * (3 - 2 * fy);
      const ya = (y0 % cells) * cells;
      const yb = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const gx = x * k;
        const x0 = Math.floor(gx);
        const fx = gx - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const xa = x0 % cells;
        const xb = (x0 + 1) % cells;
        const a = grid[ya + xa] + (grid[ya + xb] - grid[ya + xa]) * sx;
        const b = grid[yb + xa] + (grid[yb + xb] - grid[yb + xa]) * sx;
        out[y * size + x] += (a + (b - a) * sy) * amp;
      }
    }
    total += amp;
    amp *= persistence;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

export function heightToNormalTexture(h, size, strength, extra) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xl = (x - 1 + size) % size;
      const xr = (x + 1) % size;
      const yu = (y - 1 + size) % size;
      const yd = (y + 1) % size;
      let dx = (h[y * size + xr] - h[y * size + xl]) * strength;
      let dy = (h[yd * size + x] - h[yu * size + x]) * strength;
      if (extra) {
        const e = extra(x, y);
        dx += e[0];
        dy += e[1];
      }
      const l = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      data[i + 1] = ((-dy / l) * 0.5 + 0.5) * 255;
      data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

let snowNormalTex = null;
export function snowNormal() {
  if (snowNormalTex) return snowNormalTex;
  const size = 512;
  // fine grain only: the broad octaves read as blotches at a 2.4 m repeat
  const h = tileNoise(size, 77, 5, 0.6, 2);
  // wind ripples: soft sastrugi stretched across the slope
  const rip = tileNoise(size, 91, 4, 0.5);
  snowNormalTex = heightToNormalTexture(h, size, 7, (x, y) => {
    const r = rip[y * size + x];
    const v = Math.sin((x / size) * Math.PI * 2 * 6 + r * 9) * 0.035;
    return [v * 0.3, v];
  });
  return snowNormalTex;
}

// cloth: quilted baffles for a puffy jacket, a diagonal twill for shell pants
const fabricTex = {};
export function fabricNormal(kind) {
  if (fabricTex[kind]) return fabricTex[kind];
  const size = 256;
  const h = new Float32Array(size * size);
  const grain = tileNoise(size, kind === 'quilt' ? 501 : 733, 3, 0.5, 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      let val;
      if (kind === 'quilt') {
        // four baffles per tile, stitched lines between them
        const b = Math.abs(Math.sin(v * Math.PI * 4));
        val = Math.pow(b, 0.6) * 0.8;
      } else if (kind === 'ripstop') {
        // nylon ripstop: a fine plain weave with a heavier thread grid
        const gx = Math.exp(-Math.pow(((u * 12) % 1) - 0.5, 2) * 260);
        const gy = Math.exp(-Math.pow(((v * 12) % 1) - 0.5, 2) * 260);
        val = Math.max(gx, gy) * 0.38 + Math.sin(u * Math.PI * 2 * 128) * Math.sin(v * Math.PI * 2 * 128) * 0.05;
      } else if (kind === 'fleece') {
        // brushed cotton fleece: knit loops under a soft, fuzzy nap
        const lx = u * 96;
        const ly = v * 128;
        const loop = Math.abs(Math.sin(lx * Math.PI + Math.abs(Math.sin(ly * Math.PI)) * 0.9));
        val = loop * 0.14 + grain[y * size + x] * 0.55;
      } else if (kind === 'leather') {
        // pebbled grain: rounded cells with creased edges between them
        const cx = u * 22;
        const cy = v * 22;
        let best = 9;
        let second = 9;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const ix = Math.floor(cx) + ox;
            const iy = Math.floor(cy) + oy;
            const hsh = Math.sin(((ix + 22) % 22) * 127.1 + ((iy + 22) % 22) * 311.7) * 43758.5453;
            const jx = hsh - Math.floor(hsh);
            const h2 = Math.sin(((ix + 22) % 22) * 269.5 + ((iy + 22) % 22) * 183.3) * 43758.5453;
            const jy = h2 - Math.floor(h2);
            const d = Math.hypot(ix + jx - cx, iy + jy - cy);
            if (d < best) {
              second = best;
              best = d;
            } else if (d < second) second = d;
          }
        }
        val = Math.min(1, (second - best) * 3) * 0.6 + grain[y * size + x] * 0.2;
      } else {
        // twill: fine diagonal ribs and a seam down the middle of the tile
        val = Math.sin((u + v) * Math.PI * 2 * 48) * 0.12 + Math.exp(-Math.pow((u - 0.5) * 60, 2)) * -0.4;
      }
      // the weave itself
      if (kind === 'quilt' || kind === 'twill') val += Math.sin(u * Math.PI * 2 * 96) * Math.sin(v * Math.PI * 2 * 96) * 0.04 + grain[y * size + x] * 0.25;
      h[y * size + x] = val;
    }
  }
  fabricTex[kind] = heightToNormalTexture(h, size, { quilt: 9, ripstop: 10, fleece: 7, leather: 12 }[kind] || 14);
  return fabricTex[kind];
}

let rockNormalTex = null;
export function rockNormal() {
  if (rockNormalTex) return rockNormalTex;
  const size = 256;
  const h = tileNoise(size, 313, 6, 0.62);
  rockNormalTex = heightToNormalTexture(h, size, 26);
  return rockNormalTex;
}

let barkTex = null;
export function barkNormal() {
  if (barkTex) return barkTex;
  const size = 128;
  const h = tileNoise(size, 17, 5, 0.6);
  barkTex = heightToNormalTexture(h, size, 14, (x) => [Math.sin((x / size) * Math.PI * 2 * 9) * 0.5, 0]);
  return barkTex;
}

// The snow shader adds to the standard material: a second, larger scale of
// normal detail to break up tiling, groomer corduroy with real depth (a
// parallax-occlusion march with the ridges shadowing each other in low sun),
// icy scraped patches, sun glints and a cool tint where the surface faces
// away from the sky. `pomSteps` is 0 on low quality, which keeps the flat
// normal-mapped corduroy.
export function makeSnowMaterial(sunDir, pomSteps = 12) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.6,
    metalness: 0,
    normalMap: snowNormal(),
    normalScale: new THREE.Vector2(0.2, 0.2),
  });
  mat.userData.sunDir = { value: sunDir.clone() };
  mat.defines = { POM_STEPS: Math.max(0, Math.round(pomSteps)) };
  const lights = THREE.ShaderChunk.lights_fragment_begin.replace(
    'getDirectionalLightInfo( directionalLight, directLight );',
    'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= pomShadow;'
  );
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = mat.userData.sunDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nattribute float aSoft;\nvarying float vSoft;')
      .replace(
        '#include <fog_vertex>',
        '#include <fog_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSoft = aSoft;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos;
varying float vSoft;
uniform vec3 uSunDir;
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
// groomer corduroy, as a height in 0..1 (1 is a ridge crest). The tiller
// leaves rounded ridges with narrow, sharp-bottomed grooves between them.
const float CORD_P = 0.052;
const float CORD_D = 0.013;
float cordH(float x, float wob) {
  float u = fract(x / CORD_P + wob);
  return pow(max(sin(3.14159265 * u), 0.0), 0.55);
}
float cordSlope(float x, float wob) {
  float u = fract(x / CORD_P + wob);
  float s = max(sin(3.14159265 * u), 0.06);
  return 0.55 * pow(s, -0.45) * cos(3.14159265 * u) * 3.14159265 / CORD_P;
}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// --- relief: where on the corduroy this pixel really sees, and its light
float groomed = 1.0 - smoothstep(0.15, 0.6, vSoft);
float camDist = length(cameraPosition - vWPos);
float cordWob = vnoise(vWPos.xz * vec2(0.6, 0.05)) * 3.0;
float cordPh = vWPos.x / CORD_P + cordWob;
float cordAA = 1.0 - smoothstep(0.09, 0.3, fwidth(cordPh));
// ridges are uneven, and worn soft where skiers have scraped them
float cordWorn = smoothstep(0.35, 0.8, vnoise(vWPos.xz * vec2(0.25, 0.08)));
float cordAmp = (0.6 + 0.4 * vnoise(vWPos.xz * vec2(3.0, 0.4))) * (1.0 - cordWorn * 0.75) * groomed;
vec3 pomP = vWPos;
float pomH = 1.0;
float pomShadow = 1.0;
float pomK = 0.0;
#if POM_STEPS > 0
pomK = cordAmp * cordAA * (1.0 - smoothstep(14.0, 30.0, camDist));
if (pomK > 0.02) {
  vec3 ng = normalize(inverseTransformDirection(vNormal, viewMatrix));
  vec3 V = normalize(cameraPosition - vWPos);
  float depth = CORD_D * pomK;
  float dn = max(dot(V, ng), 0.12);
  // march down through layers until the ray is under the snow
  float layer = 1.0 / float(POM_STEPS);
  float prevD = 0.0;
  float prevS = 0.0;
  float hitT = 0.0;
  for (int i = 1; i <= POM_STEPS; i++) {
    float d = float(i) * layer * depth;
    float t = d / dn;
    float sd = depth * (1.0 - cordH(vWPos.x - V.x * t, cordWob));
    if (d >= sd) {
      // refine between the last two layers
      float a = prevS - prevD;
      float b = sd - d;
      float f = a / max(a - b, 1e-5);
      hitT = mix(prevD, d, f) / dn;
      break;
    }
    prevD = d;
    prevS = sd;
    hitT = t;
  }
  pomP = vWPos - V * hitT;
  pomH = cordH(pomP.x, cordWob);
  // the ridges between this point and the sun cast shadow into the grooves
  vec3 L = normalize(uSunDir);
  float ln = max(dot(L, ng), 0.02);
  float lx = L.x;
  float here = depth * (1.0 - pomH);
  float occl = 0.0;
  float stepL = CORD_P * 0.22 / max(abs(lx), 0.15);
  for (int j = 1; j <= 7; j++) {
    float s = float(j) * stepL;
    float rayD = here - s * ln;
    if (rayD <= 0.0) break;
    float sd = depth * (1.0 - cordH(pomP.x + lx * s, cordWob));
    occl = max(occl, clamp((rayD - sd) / (depth * 0.18), 0.0, 1.0));
  }
  pomShadow = 1.0 - occl * 0.62;
  // snow in the bottom of a groove gets less sky
  diffuseColor.rgb *= mix(1.0, mix(0.86, 1.0, pomH), pomK);
}
#endif
{
  // large, soft variations in brightness: wind-packed, older and fresher snow
  float m = vnoise(vWPos.xz * 0.045) * 0.6 + vnoise(vWPos.xz * 0.17) * 0.4;
  diffuseColor.rgb *= mix(0.94, 1.02, m);
  // groomed snow is a touch denser and greyer than fresh powder
  diffuseColor.rgb *= mix(0.97, 1.0, vSoft);
}
// hardpack scraped to ice in patches: greyer, glassier
float ice = groomed * smoothstep(0.66, 0.84, vnoise(vWPos.xz * vec2(0.11, 0.05)) * 0.7 + vnoise(vWPos.xz * 0.6) * 0.3);
diffuseColor.rgb *= mix(1.0, 0.9, ice);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.22, ice * 0.85);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // a second, broader octave of the same detail, rotated, to hide the repeat
  vec2 uv2 = vWPos.xz * vec2(0.083, 0.071) + vec2(0.37, 0.11);
  uv2 = mat2(0.8, -0.6, 0.6, 0.8) * uv2;
  vec3 n2 = texture2D(normalMap, uv2).xyz * 2.0 - 1.0;
  // powder carries broader, wind-shaped relief than the groomed piste; ice is smooth
  n2.xy *= normalScale * mix(0.7, 1.9, vSoft) * (1.0 - ice * 0.7);
  normal = normalize(normal + tbn * vec3(n2.xy, 0.0));

  // work in world space for the procedural relief below
  vec3 wn = inverseTransformDirection(normal, viewMatrix);
  // corduroy: the true slope of the ridge this pixel sees near the camera,
  // a filtered approximation further out
  float far = cos(cordPh * 6.2831853) * cordAA * cordAmp * 0.085;
  float near = -cordSlope(pomP.x, cordWob) * CORD_D * cordAmp;
  float cordN = mix(far, near, pomK);
  // the seam between two groomer passes every ~4.6 m
  float lane = pomP.x / 4.6 + vnoise(vec2(pomP.z * 0.01, 3.1)) * 0.6;
  float seam = exp(-pow(fract(lane) - 0.5, 2.0) * 260.0);
  float seamFade = 1.0 - smoothstep(0.02, 0.2, fwidth(lane));
  wn.x += cordN * (1.0 - ice * 0.6) + seam * seamFade * 0.06 * sign(fract(lane) - 0.5) * groomed;
  // soft wind ripples on the powder, oriented across the slope
  float rip = vnoise(vec2(vWPos.x * 0.35, vWPos.z * 1.6)) + vnoise(vec2(vWPos.x * 0.9, vWPos.z * 3.4)) * 0.5;
  float ripD = vnoise(vec2(vWPos.x * 0.35, (vWPos.z + 0.08) * 1.6)) + vnoise(vec2(vWPos.x * 0.9, (vWPos.z + 0.08) * 3.4)) * 0.5;
  wn.z += (ripD - rip) * 1.6 * vSoft * (1.0 - smoothstep(25.0, 60.0, camDist));
  normal = normalize((viewMatrix * vec4(normalize(wn), 0.0)).xyz);
}`
      )
      .replace('#include <lights_fragment_begin>', lights)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  // glints: tiny facets catching the sun, flickering as the view moves;
  // ridge crests catch more of them than the shadowed grooves
  vec3 V = normalize(cameraPosition - vWPos);
  vec3 cell = floor(pomP * 26.0);
  float r = hash13(cell);
  float r2 = hash13(cell + floor(V * 14.0) + 17.0);
  float spark = step(0.9955 - ice * 0.004, r) * step(0.5, r2);
  // each glint is a tiny point in its cell, not the whole cell
  vec2 gc = fract(pomP.xz * 26.0) - 0.5 - (vec2(hash13(cell + 7.0), hash13(cell + 11.0)) - 0.5) * 0.6;
  float grad = max(fwidth(pomP.x * 26.0), fwidth(pomP.z * 26.0));
  spark *= 1.0 - smoothstep(0.08 + grad * 0.5, 0.14 + grad * 0.7, length(gc));
  vec3 tint = mix(vec3(1.0, 0.98, 0.94), vec3(0.8, 0.9, 1.0) + 0.2 * vec3(hash13(cell + 3.0), hash13(cell + 5.0), 1.0), step(0.7, r2));
  vec3 wN = inverseTransformDirection(normal, viewMatrix);
  float sunlit = clamp(dot(wN, uSunDir), 0.0, 1.0) * pomShadow;
  float fade = 1.0 - smoothstep(6.0, 46.0, camDist);
  totalEmissiveRadiance += tint * spark * sunlit * fade * 22.0;
}`
      );
  };
  mat.customProgramCacheKey = () => 'senje-snow-v4-' + mat.defines.POM_STEPS;
  return mat;
}

// the face of snow cut with a shovel and a park crew's cutter: vertical drag
// marks, broad scoops where the blade bit in, and the grain of packed snow
let cutWallTex = null;
export function cutWallNormal() {
  if (cutWallTex) return cutWallTex;
  const size = 512;
  const grain = tileNoise(size, 4211, 5, 0.55, 3);
  const jit = tileNoise(size, 977, 3, 0.5, 0);
  const scoop = tileNoise(size, 1313, 2, 0.5, 1);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const j = jit[y * size + x];
      // fine vertical drag lines, wandering a little as the blade moved
      const drag = Math.sin((u + j * 0.03) * Math.PI * 2 * 70) * 0.025 + Math.sin((u + j * 0.05) * Math.PI * 2 * 23) * 0.06;
      // overlapping blade passes: shallow scoops a hand-width wide
      const sc = Math.pow(Math.abs(Math.sin((u * 6 + v * 0.8 + scoop[y * size + x] * 0.6) * Math.PI)), 0.5) * 0.35;
      h[y * size + x] = drag + sc + grain[y * size + x] * 0.45;
    }
  }
  cutWallTex = heightToNormalTexture(h, size, 10);
  return cutWallTex;
}
