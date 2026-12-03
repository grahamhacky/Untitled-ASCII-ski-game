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
      } else {
        // twill: fine diagonal ribs and a seam down the middle of the tile
        val = Math.sin((u + v) * Math.PI * 2 * 48) * 0.12 + Math.exp(-Math.pow((u - 0.5) * 60, 2)) * -0.4;
      }
      // the weave itself
      val += Math.sin(u * Math.PI * 2 * 96) * Math.sin(v * Math.PI * 2 * 96) * 0.04 + grain[y * size + x] * 0.25;
      h[y * size + x] = val;
    }
  }
  fabricTex[kind] = heightToNormalTexture(h, size, kind === 'quilt' ? 9 : 14);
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

// The snow shader adds three things to the standard material: a second, larger
// scale of normal detail to break up tiling, sun glints, and a cool tint where
// the surface faces away from the sky.
export function makeSnowMaterial(sunDir) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.6,
    metalness: 0,
    normalMap: snowNormal(),
    normalScale: new THREE.Vector2(0.2, 0.2),
  });
  mat.userData.sunDir = { value: sunDir.clone() };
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
}`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // a second, broader octave of the same detail, rotated, to hide the repeat
  vec2 uv2 = vWPos.xz * vec2(0.083, 0.071) + vec2(0.37, 0.11);
  uv2 = mat2(0.8, -0.6, 0.6, 0.8) * uv2;
  vec3 n2 = texture2D(normalMap, uv2).xyz * 2.0 - 1.0;
  // powder carries broader, wind-shaped relief than the groomed piste
  n2.xy *= normalScale * mix(0.7, 1.9, vSoft);
  normal = normalize(normal + tbn * vec3(n2.xy, 0.0));

  // work in world space for the procedural relief below
  vec3 wn = inverseTransformDirection(normal, viewMatrix);
  float groomed = 1.0 - smoothstep(0.15, 0.6, vSoft);
  // groomer corduroy: fine ridges down the fall line, faded out before they
  // alias in the distance
  float period = 0.055;
  float ph = vWPos.x / period + vnoise(vWPos.xz * vec2(0.6, 0.05)) * 3.0;
  float aa = fwidth(ph);
  // ridges are a little uneven in height and soften where skiers have worn them
  float worn = smoothstep(0.35, 0.8, vnoise(vWPos.xz * vec2(0.25, 0.08)));
  float cord = cos(ph * 6.2831853) * (1.0 - smoothstep(0.15, 0.45, aa)) * (0.6 + 0.4 * vnoise(vWPos.xz * vec2(3.0, 0.4))) * (1.0 - worn * 0.75);
  // the seam between two groomer passes every ~4.6 m
  float lane = vWPos.x / 4.6 + vnoise(vec2(vWPos.z * 0.01, 3.1)) * 0.6;
  float seam = exp(-pow(fract(lane) - 0.5, 2.0) * 260.0);
  float seamFade = 1.0 - smoothstep(0.02, 0.2, fwidth(lane));
  wn.x += (cord * 0.085 + seam * seamFade * 0.06 * sign(fract(lane) - 0.5)) * groomed;
  // soft wind ripples on the powder, oriented across the slope
  float rip = vnoise(vec2(vWPos.x * 0.35, vWPos.z * 1.6)) + vnoise(vec2(vWPos.x * 0.9, vWPos.z * 3.4)) * 0.5;
  float ripD = vnoise(vec2(vWPos.x * 0.35, (vWPos.z + 0.08) * 1.6)) + vnoise(vec2(vWPos.x * 0.9, (vWPos.z + 0.08) * 3.4)) * 0.5;
  wn.z += (ripD - rip) * 1.6 * vSoft * (1.0 - smoothstep(25.0, 60.0, length(cameraPosition - vWPos)));
  normal = normalize((viewMatrix * vec4(normalize(wn), 0.0)).xyz);
}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  // large, soft variations in brightness: wind-packed, older and fresher snow
  float m = vnoise(vWPos.xz * 0.045) * 0.6 + vnoise(vWPos.xz * 0.17) * 0.4;
  diffuseColor.rgb *= mix(0.94, 1.02, m);
  // groomed snow is a touch denser and greyer than fresh powder
  diffuseColor.rgb *= mix(0.97, 1.0, vSoft);
}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  // glints: tiny facets catching the sun, flickering as the view moves
  vec3 V = normalize(cameraPosition - vWPos);
  float dist = length(cameraPosition - vWPos);
  vec3 cell = floor(vWPos * 26.0);
  float r = hash13(cell);
  float r2 = hash13(cell + floor(V * 14.0) + 17.0);
  float spark = step(0.9955, r) * step(0.5, r2);
  vec3 tint = mix(vec3(1.0, 0.98, 0.94), vec3(0.8, 0.9, 1.0) + 0.2 * vec3(hash13(cell + 3.0), hash13(cell + 5.0), 1.0), step(0.7, r2));
  vec3 wN = inverseTransformDirection(normal, viewMatrix);
  float sunlit = clamp(dot(wN, uSunDir), 0.0, 1.0);
  float fade = 1.0 - smoothstep(6.0, 46.0, dist);
  totalEmissiveRadiance += tint * spark * sunlit * fade * 22.0;
}`
      );
  };
  mat.customProgramCacheKey = () => 'senje-snow-v3';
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
