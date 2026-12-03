// Snow and rock surface materials. The normal detail is generated at start-up
// from tileable noise, and the snow shader adds view-dependent glints that
// only appear where the sun can reach.

import * as THREE from 'three';
import { mulberry32 } from './util.js';

// tileable value-noise height field, several octaves
function tileNoise(size, seed, octaves, persistence = 0.5, first = 0) {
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

function heightToNormalTexture(h, size, strength, extra) {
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
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace(
        '#include <fog_vertex>',
        '#include <fog_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos;
uniform vec3 uSunDir;
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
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
  n2.xy *= normalScale * 0.7;
  normal = normalize(normal + tbn * vec3(n2.xy, 0.0));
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
  float spark = step(0.9965, r) * step(0.55, r2);
  vec3 wN = inverseTransformDirection(normal, viewMatrix);
  float sunlit = clamp(dot(wN, uSunDir), 0.0, 1.0);
  float fade = 1.0 - smoothstep(6.0, 46.0, dist);
  totalEmissiveRadiance += vec3(1.0, 0.98, 0.94) * spark * sunlit * fade * 22.0;
}`
      );
  };
  mat.customProgramCacheKey = () => 'senje-snow-v2';
  return mat;
}
