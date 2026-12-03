// The cloud deck and the night sky, drawn on a dome in front of the
// atmospheric-scattering sky.
//
// Clouds sit on a layer a couple of kilometres up. Each pixel finds where its
// view ray meets the layer, builds billowing cumulus from warped fractal
// noise, then marches a few steps toward the sun through the same noise so
// the cloud shades itself: bright, warm tops, blue-grey bellies, and a silver
// lining on edges seen against the sun. Toward the horizon the deck thins and
// melts into the haze. At night the dome also draws the sky itself: a deep
// gradient, a field of stars and the moon.

import * as THREE from 'three';

const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const frag = /* glsl */ `
uniform vec3 uSun, uSunCol, uZenith, uHorizon;
uniform float uCover, uDensity, uTime, uNight, uOvercast, uBright;
varying vec3 vDir;

float h21(vec2 p) {
  vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 6; i++) { s += a * vn(p); p = r * p * 2.03 + 11.7; a *= 0.5; }
  return s;
}
// cloud density at a point on the layer, 0..1
float cloud(vec2 p) {
  vec2 w = vec2(fbm(p * 0.5 + uTime * 0.01), fbm(p * 0.5 + 5.2 - uTime * 0.008));
  float n = fbm(p + w * 1.2 + vec2(uTime * 0.02, 0.0));
  // fine detail eats into the edges, so the cloud reads as billows, not a blur
  float det = fbm(p * 5.2 + w * 2.0 - uTime * 0.03);
  n -= (1.0 - n) * (det - 0.35) * 0.6;
  float lo = 1.0 - uCover - 0.02;
  float c = smoothstep(lo, lo + 0.15 + uOvercast * 0.3, n);
  return c * c * (1.6 - 0.6 * c);
}

void main() {
  vec3 d = normalize(vDir);
  vec3 col = vec3(0.0);
  float alpha = 0.0;

  // night: the dome is the sky
  if (uNight > 0.5) {
    float hz = pow(1.0 - max(d.y, 0.0), 3.0);
    col = mix(uZenith, uHorizon, hz);
    // stars, fewer near the horizon haze
    vec2 sp = vec2(atan(d.z, d.x) * 180.0, d.y * 300.0);
    vec2 cell = floor(sp);
    float r = h21(cell);
    vec2 o = fract(sp) - 0.5 - (vec2(h21(cell + 3.1), h21(cell + 7.7)) - 0.5) * 0.7;
    float star = step(0.985, r) * smoothstep(0.12, 0.0, length(o)) * smoothstep(0.02, 0.25, d.y);
    float tw = 0.6 + 0.4 * sin(uTime * (2.0 + r * 5.0) + r * 40.0);
    col += vec3(0.85, 0.9, 1.0) * star * tw * (0.4 + 1.6 * pow(h21(cell + 1.3), 6.0)) * uBright * 3.0;
    // the moon, with a glow in the haze around it
    float m = dot(d, uSun);
    col += uSunCol * smoothstep(0.99955, 0.9997, m) * uBright * 40.0;
    col += uSunCol * pow(max(m, 0.0), 120.0) * uBright * 0.6;
    alpha = 1.0;
  }

  if (d.y > 0.0) {
    float H = 2.2;
    float t = H / max(d.y, 0.035);
    vec2 p = d.xz * t * 0.85;
    float c = cloud(p);
    if (c > 0.002) {
      // light reaching this point through the cloud toward the sun
      vec2 sd = normalize(uSun.xz + 1e-4) * 0.09;
      float occ = 0.0;
      for (int i = 1; i <= 4; i++) occ += cloud(p + sd * float(i));
      float light = exp(-occ * 1.1 * uDensity) * (1.0 - uOvercast * 0.55);
      float mu = dot(d, uSun);
      // forward scattering: edges glow when the sun is behind them
      float silver = pow(max(mu, 0.0), 10.0) * (1.0 - c) * 2.5;
      // a low sun lights the deck from below in saturated orange and pink,
      // strongest toward the sun, while the shaded sides go cool violet
      float low = (1.0 - smoothstep(0.03, 0.4, uSun.y)) * (1.0 - uOvercast);
      vec3 warmCol = mix(vec3(1.0, 0.62, 0.42), vec3(1.0, 0.46, 0.5), smoothstep(0.15, 0.0, uSun.y));
      vec3 sunC = mix(uSunCol, warmCol, low * 0.85);
      float glow = 1.0 + low * (1.5 + 2.6 * pow(max(mu, 0.0), 4.0));
      vec3 lit = sunC * uBright * (1.25 + silver) * glow;
      vec3 shade = mix(uZenith, uHorizon, 0.5) * 0.9 + uSunCol * uBright * 0.08;
      shade = mix(shade, vec3(0.42, 0.38, 0.55) * uBright * 1.1, low * 0.6);
      vec3 cc = mix(shade, lit, light);
      // thinner, hazier deck toward the horizon
      float fade = smoothstep(0.0, 0.16, d.y);
      float hz = smoothstep(0.35, 0.0, d.y);
      cc = mix(cc, uHorizon * 1.05, hz * 0.7);
      float a = c * fade * mix(0.9, 1.0, uOvercast);
      col = mix(col, cc, a);
      alpha = max(alpha, a);
    }
  }
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class CloudDome {
  constructor() {
    this.uniforms = {
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunCol: { value: new THREE.Color(1, 1, 1) },
      uZenith: { value: new THREE.Color(0.2, 0.3, 0.5) },
      uHorizon: { value: new THREE.Color(0.6, 0.7, 0.8) },
      uCover: { value: 0.3 },
      uDensity: { value: 1 },
      uTime: { value: 0 },
      uNight: { value: 0 },
      uOvercast: { value: 0 },
      uBright: { value: 1 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert,
      fragmentShader: frag,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    this.mesh = this.make();
  }

  make(radius = 15000) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), this.material);
    m.frustumCulled = false;
    m.renderOrder = -1;
    m.userData.noAO = true;
    m.onBeforeRender = (r, s, cam) => m.position.copy(cam.position);
    return m;
  }

  update(t) {
    this.uniforms.uTime.value = t;
  }
}
