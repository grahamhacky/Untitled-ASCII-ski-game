// Sky, sun, image-based lighting and fog. The fog colour is measured from the
// rendered sky at the horizon so the distance haze always matches it.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { DEG, lerp, clamp } from './util.js';
import { ATMO } from './world.js';
import { CloudDome } from './sky.js';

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
    // every cloud is drawn by the dome below; the sky shader's own soft
    // cloud layer would only smear a blurry blob over it
    if (u.cloudCoverage) {
      u.cloudCoverage.value = 0;
      u.cloudDensity.value = 0;
    }
    const night = !!def.night;
    const overcast = def.overcast || 0;
    sky.visible = !night;
    this.sky = sky;
    scene.add(sky);

    // sun colour warms as it drops toward the horizon; at night the moon
    // stands in for it, cold and faint
    const warm = clamp(1 - def.sun.elev / 40, 0, 1);
    this.sunColor = night
      ? new THREE.Color().setRGB(0.62, 0.72, 1.0)
      : new THREE.Color().setRGB(1, lerp(0.96, 0.8, warm), lerp(0.9, 0.62, warm));
    const snowK = def.snowfall ? (def.snowfall > 1.5 ? 0.5 : 0.75) : 1;
    const sunI = night ? 0.5 : lerp(9.5, 7.0, warm) * snowK * (1 - overcast * 0.8);
    const sun = new THREE.DirectionalLight(this.sunColor, sunI);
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
    envSky.visible = !night;
    // a white snowfield below the horizon so the ground bounce is right
    const groundMat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.9, 0.95, 1.05) });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 32).rotateX(-Math.PI / 2), groundMat);
    ground.position.y = -8;
    envScene.add(envSky, ground);

    // the haze takes the colour of the sky at the horizon
    let fogCol;
    const dome = new CloudDome();
    const U = dome.uniforms;
    if (night) {
      fogCol = new THREE.Color().setRGB(0.05, 0.065, 0.1);
      U.uZenith.value.setRGB(0.008, 0.014, 0.04);
      U.uHorizon.value.copy(fogCol);
      U.uBright.value = 0.12;
      groundMat.color.setRGB(0.03, 0.035, 0.05);
    } else {
      fogCol = this.sampleHorizon(envScene);
      U.uHorizon.value.copy(fogCol);
      U.uZenith.value.copy(fogCol).multiply(new THREE.Color().setRGB(0.5, 0.68, 1.0));
      if (overcast > 0) {
        // under a lid of cloud the light is grey, not blue
        const g = new THREE.Color().setScalar((fogCol.r + fogCol.g + fogCol.b) / 3);
        U.uZenith.value.lerp(g.clone().multiplyScalar(0.8), overcast);
        U.uHorizon.value.lerp(g, overcast * 0.85);
      }
      U.uBright.value = (fogCol.r + fogCol.g + fogCol.b) / 3 * lerp(1.5, 0.95, overcast);
    }
    U.uSun.value.copy(this.sunDir);
    U.uSunCol.value.copy(this.sunColor);
    U.uCover.value = def.clouds ?? 0.3;
    U.uOvercast.value = overcast;
    U.uDensity.value = lerp(1.0, 1.6, overcast);
    U.uNight.value = night ? 1 : 0;
    this.dome = dome;
    scene.add(dome.mesh);
    envScene.add(dome.make(800));
    // overcast light comes from the whole sky instead of the sun
    if (overcast > 0) fogCol.lerp(new THREE.Color().setScalar((fogCol.r + fogCol.g + fogCol.b) / 3), 0.85 * overcast);

    this.envRT = pmrem.fromScene(envScene, 0, 0.1, 2000);
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = (def.snowfall ? 0.8 : 0.72) * (1 + overcast * 0.9) * (night ? 1.4 : 1);
    pmrem.dispose();

    this.skyColor = fogCol.clone();
    scene.fog = new THREE.FogExp2(fogCol, def.fog);
    this.fogBase = def.fog;
    scene.background = null;
    ATMO.uSunDirW.value.copy(this.sunDir);
    const fl = (fogCol.r + fogCol.g + fogCol.b) / 3;
    ATMO.uSunScat.value.copy(this.sunColor).multiplyScalar(night ? 0 : fl * (def.snowfall ? 0.4 : 1.0) * (1 - overcast) * lerp(0.5, 1.0, clamp(def.sun.elev / 25, 0, 1)));
  }

  update(t) {
    this.dome.update(t);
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
