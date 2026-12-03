// Course-wide lighting that the per-frame shadow map cannot give.
//
// Far shadows: the sun's shadow map follows the rider and covers a few dozen
// metres. Beyond it every tree, rock and park feature used to stand in flat
// light. The sun and everything that casts a shadow are fixed for a course,
// so their shadows are baked once into one large depth map seen from the sun
// and sampled with hardware PCF by every lit material, fading out where the
// sharp near map takes over.
//
// Aerial perspective: the plain distance fog is replaced by height fog with
// sun in-scattering. Haze thickens in the valley below the camera and thins
// toward the peaks, and it glows warm toward the sun.
//
// All patched materials share one set of uniforms, so a course reload only
// updates values and never recompiles.

import * as THREE from 'three';

export const FLOOD_MAX = 32;

export const ATMO = {
  uFloodN: { value: 0 },
  uFloodP: { value: Array.from({ length: FLOOD_MAX }, () => new THREE.Vector3()) },
  uFloodD: { value: Array.from({ length: FLOOD_MAX }, () => new THREE.Vector3(0, -1, 0)) },
  uFloodI: { value: 9500 },
  uFloodCol: { value: new THREE.Color(1.0, 0.9, 0.76) },
  uFarMap: { value: null },
  uFarMat: { value: new THREE.Matrix4() },
  uFarOn: { value: 0 },
  uFarTexel: { value: 1 / 4096 },
  uFarNB: { value: 0.6 },
  uNearC: { value: new THREE.Vector3() },
  uNearR: { value: 30 },
  uSunDirW: { value: new THREE.Vector3(0, 1, 0) },
  uSunScat: { value: new THREE.Color(0, 0, 0) },
  uFogH: { value: 0 },
  uFogFall: { value: 1 / 160 },
};

const PARS = () => /* glsl */ `
uniform sampler2DShadow uFarMap;
uniform mat4 uFarMat;
uniform float uFarOn, uFarTexel, uFarNB, uNearR, uFogH, uFogFall;
uniform vec3 uNearC, uSunDirW, uSunScat;
varying vec3 vAtW;
uniform int uFloodN;
uniform vec3 uFloodP[${FLOOD_MAX}];
uniform vec3 uFloodD[${FLOOD_MAX}];
uniform float uFloodI;
uniform vec3 uFloodCol;
float atFarShadow(vec3 nV) {
  if (uFarOn < 0.5) return 1.0;
  vec3 wn = normalize((vec4(nV, 0.0) * viewMatrix).xyz);
  // fade in where the near map (centred on the rider) runs out
  vec3 d = vAtW - uNearC;
  d -= uSunDirW * dot(d, uSunDirW);
  float fade = smoothstep(uNearR * 0.7, uNearR, length(d));
  if (fade <= 0.0) return 1.0;
  vec4 sc = uFarMat * vec4(vAtW + wn * uFarNB, 1.0);
  if (sc.x <= 0.0 || sc.y <= 0.0 || sc.x >= 1.0 || sc.y >= 1.0 || sc.z >= 1.0) return 1.0;
  sc.z -= 0.00004;
  // 9 bilinear PCF taps on a rotated grid: soft, as real shadows are when
  // the occluder is far from the snow
  float t = uFarTexel * 1.25;
  float s = 0.0;
  s += texture(uFarMap, sc.xyz);
  s += texture(uFarMap, sc.xyz + vec3( t * 0.9,  t * 0.4, 0.0));
  s += texture(uFarMap, sc.xyz + vec3(-t * 0.9, -t * 0.4, 0.0));
  s += texture(uFarMap, sc.xyz + vec3(-t * 0.4,  t * 0.9, 0.0));
  s += texture(uFarMap, sc.xyz + vec3( t * 0.4, -t * 0.9, 0.0));
  s += texture(uFarMap, sc.xyz + vec3( t * 1.4,  t * 1.4, 0.0) * 0.8);
  s += texture(uFarMap, sc.xyz + vec3(-t * 1.4,  t * 1.4, 0.0) * 0.8);
  s += texture(uFarMap, sc.xyz + vec3( t * 1.4, -t * 1.4, 0.0) * 0.8);
  s += texture(uFarMap, sc.xyz + vec3(-t * 1.4, -t * 1.4, 0.0) * 0.8);
  return mix(1.0, s / 9.0, fade);
}
`;

// fog strength and cap are per material (the far ranges take less of it)
function fogChunk(scale, cap) {
  return /* glsl */ `
#ifdef USE_FOG
{
  vec3 rd = vAtW - cameraPosition;
  float dist = length(rd);
  rd /= max(dist, 1e-4);
  // height fog: density falls off exponentially with altitude above the
  // camera; integrate it along the view ray
  float dh = rd.y * dist * uFogFall;
  float hk = exp(-(cameraPosition.y - uFogH) * uFogFall) * (abs(dh) > 1e-3 ? (1.0 - exp(-dh)) / dh : 1.0 - dh * 0.5);
  float od = fogDensity * ${scale.toFixed(3)} * dist * hk;
  float fogF = min(1.0 - exp(-od * od - od * 0.15), ${cap.toFixed(3)});
  // light scattered toward the camera by the haze glows around the sun
  float sd = max(dot(rd, uSunDirW), 0.0);
  vec3 fc = fogColor + uSunScat * (pow(sd, 6.0) * 0.45 + pow(sd, 48.0) * 0.8);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fc, fogF);
}
#endif
`;
}

const BASE_KEY = THREE.Material.prototype.customProgramCacheKey;

// opts.fogScale / opts.fogCap: weaker haze for the distant ranges
export function patchWorldMaterial(mat, opts = {}) {
  if (!mat || mat.userData.atmo) return mat;
  if (!(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return mat;
  mat.userData.atmo = true;
  const prev = mat.onBeforeCompile;
  const ownKey = mat.customProgramCacheKey !== BASE_KEY ? mat.customProgramCacheKey : null;
  const prevSrc = prev.toString();
  const scale = opts.fogScale ?? 1;
  const cap = opts.fogCap ?? 1;
  const shadow = opts.farShadow !== false;
  mat.onBeforeCompile = function (sh, r) {
    prev.call(this, sh, r);
    Object.assign(sh.uniforms, ATMO);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAtW;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvAtW = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);');
    let fs = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + PARS());
    if (fs.includes('#include <lights_fragment_begin>')) fs = fs.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin);
    if (shadow) fs = fs.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= atFarShadow(normal);');
    // floodlights at night: every tower's cone of light, unshadowed
    fs = fs.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
if (uFloodN > 0) {
  vec3 fwN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  vec3 facc = vec3(0.0);
  for (int i = 0; i < ${FLOOD_MAX}; i++) {
    if (i >= uFloodN) break;
    vec3 L = uFloodP[i] - vAtW;
    float d2 = max(dot(L, L), 4.0);
    vec3 Ln = L * inversesqrt(d2);
    float cone = smoothstep(0.62, 0.9, dot(-Ln, uFloodD[i]));
    facc += vec3(cone * max(dot(fwN, Ln), 0.0) / d2);
  }
  reflectedLight.directDiffuse += facc * uFloodI * uFloodCol * BRDF_Lambert(material.diffuseColor);
}`
    );
    fs = fs.replace('#include <fog_fragment>', fogChunk(scale, cap));
    sh.fragmentShader = fs;
  };
  const tag = `|atmo2-${scale}-${cap}-${shadow ? 1 : 0}`;
  mat.customProgramCacheKey = function () {
    return (ownKey ? ownKey.call(this) : prevSrc) + tag;
  };
  mat.needsUpdate = true;
  return mat;
}

export function patchScene(root) {
  root.traverse((o) => {
    if (!o.isMesh || o.userData.noAtmo) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) patchWorldMaterial(m);
  });
}

// --- the baked far shadow map --------------------------------------------------

const depthMat = new THREE.MeshDepthMaterial();

export class FarShadow {
  // casters: objects whose shadows are fixed for the course
  constructor(renderer, scene, sunDir, casters, size) {
    this.size = size;
    const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true });
    const dt = new THREE.DepthTexture(size, size);
    dt.type = THREE.UnsignedIntType;
    dt.compareFunction = THREE.LessEqualCompare;
    dt.minFilter = dt.magFilter = THREE.LinearFilter;
    rt.depthTexture = dt;
    this.rt = rt;

    // light space bounds of everything that casts
    const box = new THREE.Box3();
    for (const c of casters) {
      c.updateMatrixWorld(true);
      box.expandByObject(c);
    }
    const cam = new THREE.OrthographicCamera();
    const z = sunDir.clone().normalize();
    const x = new THREE.Vector3(0, 1, 0).cross(z).normalize();
    const y = z.clone().cross(x);
    cam.up.copy(y);
    const center = box.getCenter(new THREE.Vector3());
    cam.position.copy(center).addScaledVector(z, 6000);
    cam.lookAt(center);
    cam.updateMatrixWorld(true);
    const inv = cam.matrixWorldInverse;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const v = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(inv);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x);
      y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      z0 = Math.min(z0, -v.z); z1 = Math.max(z1, -v.z);
    }
    cam.left = x0 - 2;
    cam.right = x1 + 2;
    cam.bottom = y0 - 2;
    cam.top = y1 + 2;
    cam.near = Math.max(1, z0 - 10);
    cam.far = z1 + 10;
    cam.updateProjectionMatrix();
    this.cam = cam;
    // world units per texel, for the normal offset
    const texel = Math.max(x1 - x0, y1 - y0) / size;

    // render depth only, with nothing but the casters visible
    const hidden = [];
    const keep = new Set();
    for (const c of casters) c.traverse((o) => keep.add(o));
    for (const c of casters) for (let p = c.parent; p; p = p.parent) keep.add(p);
    scene.traverse((o) => {
      if (o.visible && !keep.has(o)) {
        o.visible = false;
        hidden.push(o);
      }
    });
    const swapped = [];
    for (const c of casters) {
      c.traverse((o) => {
        if (!o.isMesh) return;
        if (!o.castShadow) {
          if (o.visible) {
            o.visible = false;
            hidden.push(o);
          }
          return;
        }
        swapped.push([o, o.material]);
        o.material = o.customDepthMaterial || depthMat;
      });
    }
    const prevRT = renderer.getRenderTarget();
    const prevAuto = renderer.shadowMap.autoUpdate;
    const prevFog = scene.fog;
    renderer.shadowMap.autoUpdate = false;
    scene.fog = null;
    ATMO.uFarOn.value = 0;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevAuto;
    scene.fog = prevFog;
    for (const [o, m] of swapped) o.material = m;
    for (const o of hidden) o.visible = true;

    const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    ATMO.uFarMat.value.copy(bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    ATMO.uFarMap.value = dt;
    ATMO.uFarTexel.value = 1 / size;
    ATMO.uFarNB.value = texel * 1.5;
    ATMO.uFarOn.value = 1;
  }

  dispose() {
    if (ATMO.uFarMap.value === this.rt.depthTexture) {
      ATMO.uFarMap.value = null;
      ATMO.uFarOn.value = 0;
    }
    this.rt.depthTexture.dispose();
    this.rt.dispose();
  }
}

export function disableFarShadow() {
  ATMO.uFarMap.value = null;
  ATMO.uFarOn.value = 0;
}
