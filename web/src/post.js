// Post-processing: multisampled HDR render, a restrained bloom for the sun and
// snow glints, and a final grade with vignette and fine grain. Tone mapping and
// sRGB happen in the output pass.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.022 },
    uFlash: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uFocus: { value: new THREE.Vector2(0.5, 0.5) },
    uBlur: { value: 0 },
    uCA: { value: 0.0004 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uVignette, uGrain, uFlash, uBlur, uCA;
    uniform vec2 uRes, uFocus;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 asp = vec2(uRes.x / uRes.y, 1.0);
      vec2 dir = vUv - uFocus;
      float edge = smoothstep(0.12, 0.75, length(dir * asp));
      // motion blur at speed: the world streams away from the point the
      // rider is heading for, the centre of the frame stays sharp
      float amt = uBlur * edge;
      if (amt > 0.002) {
        vec4 acc = c;
        float jit = hash(vUv * uRes + uTime) * 0.5;
        for (int i = 1; i < 8; i++) {
          acc += texture2D(tDiffuse, vUv - dir * amt * ((float(i) + jit) / 8.0));
        }
        c = acc / 8.0;
      }
      // lateral chromatic aberration of a real lens, only toward the corners
      vec2 ca = (vUv - 0.5) * uCA * edge;
      c.r = mix(c.r, texture2D(tDiffuse, vUv + ca).r, 0.85);
      c.b = mix(c.b, texture2D(tDiffuse, vUv - ca).b, 0.85);
      // vignette in linear light, oval to the frame
      vec2 q = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
      float v = smoothstep(0.35, 1.25, length(q));
      c.rgb *= 1.0 - v * uVignette;
      // white flash for big impacts
      c.rgb += vec3(uFlash);
      // grain scaled to luminance so the highlights stay clean
      float g = hash(vUv * uRes + fract(uTime) * 91.7) - 0.5;
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb += g * uGrain * clamp(l, 0.0, 1.0);
      gl_FragColor = c;
    }`,
};

export class Post {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: quality.msaa,
    });
    this.composer = new EffectComposer(renderer, rt);
    this.render = new RenderPass(scene, camera);
    this.composer.addPass(this.render);
    // ground-truth ambient occlusion: contact shading where the rider, trees,
    // rails and features meet the snow. Half resolution on high, full on ultra.
    this.ao = null;
    if (quality.ao) {
      const ao = new GTAOPass(scene, camera, size.x, size.y);
      ao.updateGtaoMaterial({ radius: 1.1, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, distanceFallOff: 1.0, samples: quality.ao > 1 ? 16 : 12 });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      ao.blendIntensity = 0.9;
      const half = quality.ao > 1 ? 1 : 0.5;
      const setSize = ao.setSize.bind(ao);
      ao.setSize = (w, h) => setSize(Math.max(2, Math.round(w * half)), Math.max(2, Math.round(h * half)));
      // alpha-cut foliage would read as solid cards in the AO depth pass
      const hide = ao._overrideVisibility.bind(ao);
      ao._overrideVisibility = () => {
        hide();
        scene.traverse((o) => {
          if (o.userData.noAO && o.visible) {
            o.visible = false;
            ao._visibilityCache.push(o);
          }
        });
      };
      this.ao = ao;
      this.composer.addPass(ao);
    }
    this.bloom = null;
    if (quality.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.28, 0.5, 16);
      this.composer.addPass(this.bloom);
    }
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
    this.setSize(window.innerWidth, window.innerHeight);
  }

  setSize(w, h) {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.grade.uniforms.uRes.value.set(s.x, s.y);
  }

  // focus: where the motion streams from, in uv; amount: 0..1
  motion(fx, fy, amount) {
    this.grade.uniforms.uFocus.value.set(fx, fy);
    this.grade.uniforms.uBlur.value = amount * 0.07;
  }

  draw(time, flash = 0) {
    this.grade.uniforms.uTime.value = time;
    this.grade.uniforms.uFlash.value = flash;
    this.composer.render();
  }

  dispose() {
    this.composer.dispose();
  }
}
