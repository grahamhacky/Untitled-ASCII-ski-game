// Sky, sun, image-based lighting and fog. The fog colour is measured from the
// rendered sky at the horizon so the distance haze always matches it.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { DEG, lerp, clamp } from './util.js';
import { ATMO } from './world.js';

export class Atmosphere {
  constructor(renderer, scene, def, quality) {
    this.renderer = renderer;
    this.scene = scene;
    const elev = def.sun.elev * DEG;
    const azim = def.sun.azim * DEG;
    // azimuth measured from the fall line (-z), positive toward +x
    this.sunDir = new THREE.Vector3(Math.sin(azim) * Math.cos(elev), Math.sin(elev), -Math.cos(azim) * Math.cos(elev)).normalize();
    // the sun mostly behind and to the side of the rider looks best; keep as set

    const sky = new Sky();
    sky.scale.setScalar(20000);
    const u = sky.material.uniforms;
    u.turbidity.value = def.turbidity;
    u.rayleigh.value = def.rayleigh;
    u.mieCoefficient.value = 0.0045;
    u.mieDirectionalG.value = 0.82;
    u.sunPosition.value.copy(this.sunDir);
    if (u.cloudCoverage) {
      u.cloudCoverage.value = def.snowfall ? 0.62 : 0.32;
      u.cloudDensity.value = def.snowfall ? 0.55 : 0.4;
      u.cloudScale.value = 0.00018;
      u.cloudSpeed.value = 0.00001;
      u.cloudElevation.value = 0.5;
    }
    this.sky = sky;
    scene.add(sky);

    // sun colour warms as it drops toward the horizon
    const warm = clamp(1 - def.sun.elev / 40, 0, 1);
    this.sunColor = new THREE.Color().setRGB(1, lerp(0.96, 0.8, warm), lerp(0.9, 0.62, warm));
    const sun = new THREE.DirectionalLight(this.sunColor, lerp(9.5, 7.0, warm) * (def.snowfall ? 0.75 : 1));
    sun.castShadow = true;
    const S = quality.shadowSize;
    sun.shadow.mapSize.set(quality.shadowMap, quality.shadowMap);
    const cam = sun.shadow.camera;
    cam.left = -S;
    cam.right = S;
    cam.top = S;
    cam.bottom = -S;
    cam.near = 1;
    cam.far = 400;
    sun.shadow.bias = -0.00025;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 3;
    sun.shadow.blurSamples = 12;
    this.sun = sun;
    this.shadowSize = S;
    scene.add(sun);
    scene.add(sun.target);

    // environment light from the sky itself
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(1000);
    for (const k of Object.keys(u)) {
      if (envSky.material.uniforms[k] && u[k].value !== undefined) {
        const v = u[k].value;
        envSky.material.uniforms[k].value = v && v.clone ? v.clone() : v;
      }
    }
    // a white snowfield below the horizon so the ground bounce is right
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(400, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.9, 0.95, 1.05) })
    );
    ground.position.y = -8;
    envScene.add(envSky, ground);
    this.envRT = pmrem.fromScene(envScene, 0, 0.1, 2000);
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = def.snowfall ? 0.8 : 0.72;
    pmrem.dispose();

    // fog: sample the horizon of the rendered sky
    const fogCol = this.sampleHorizon(envScene);
    this.skyColor = fogCol.clone();
    scene.fog = new THREE.FogExp2(fogCol, def.fog);
    this.fogBase = def.fog;
    scene.background = null;
    ATMO.uSunDirW.value.copy(this.sunDir);
    const fl = (fogCol.r + fogCol.g + fogCol.b) / 3;
    ATMO.uSunScat.value.copy(this.sunColor).multiplyScalar(fl * (def.snowfall ? 0.4 : 1.0) * lerp(0.5, 1.0, clamp(def.sun.elev / 25, 0, 1)));
  }

  sampleHorizon(envScene) {
    const r = this.renderer;
    const rt = new THREE.WebGLCubeRenderTarget(16, { type: THREE.HalfFloatType });
    const cc = new THREE.CubeCamera(0.1, 3000, rt);
    envScene.add(cc);
    const prev = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;
    cc.update(r, envScene);
    r.toneMapping = prev;
    const acc = new THREE.Color(0, 0, 0);
    let n = 0;
    const buf = new Uint16Array(16 * 4);
    for (const face of [0, 1, 4, 5]) {
      // the row just above the horizon (rows run top to bottom in a cube face)
      try {
        r.readRenderTargetPixels(rt, 0, 7, 16, 1, buf, face);
        for (let i = 0; i < 16; i++) {
          acc.r += THREE.DataUtils.fromHalfFloat(buf[i * 4]);
          acc.g += THREE.DataUtils.fromHalfFloat(buf[i * 4 + 1]);
          acc.b += THREE.DataUtils.fromHalfFloat(buf[i * 4 + 2]);
          n++;
        }
      } catch (e) {
        // reading half floats is not supported everywhere
      }
    }
    rt.dispose();
    if (!n || !isFinite(acc.r) || acc.r + acc.g + acc.b <= 0) return new THREE.Color().setRGB(0.55, 0.62, 0.72);
    acc.multiplyScalar(1 / n);
    // the haze is a touch brighter and less saturated than the sky band
    const l = (acc.r + acc.g + acc.b) / 3;
    acc.lerp(new THREE.Color(l, l, l), 0.2);
    return acc.multiplyScalar(0.82);
  }

  // keep the shadow map centred on the rider, snapped to whole texels so the
  // edges do not crawl as the camera moves
  follow(target) {
    const S = this.shadowSize;
    const texel = (2 * S) / this.sun.shadow.mapSize.x;
    const d = this.sunDir;
    // light space basis
    const z = d.clone();
    const x = new THREE.Vector3(0, 1, 0).cross(z).normalize();
    const y = z.clone().cross(x);
    const lx = Math.round(target.dot(x) / texel) * texel;
    const ly = Math.round(target.dot(y) / texel) * texel;
    const lz = target.dot(z);
    const c = x.multiplyScalar(lx).add(y.multiplyScalar(ly)).add(z.multiplyScalar(lz));
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(d, 180);
    this.sun.target.updateMatrixWorld();
  }

  dispose() {
    this.envRT.dispose();
  }
}
