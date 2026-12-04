// SENJE Freestyle: game loop, course loading and the state machine that runs
// the title, the drop-in, the run, pause and results.

import * as THREE from 'three';
import { COURSES, Course } from './course.js';
import { Skier } from './skier.js';
import { Scorer } from './tricks.js';
import { TerrainBuilder, buildBackdrop } from './terrain.js';
import { buildProps } from './props.js';
import { buildCarved } from './carve.js';
import { buildPark } from './park.js';
import { Atmosphere } from './atmosphere.js';
import { Post } from './post.js';
import { Rider } from './rider.js';
import { Effects } from './fx.js';
import { SpeedLines } from './speedlines.js';
import { TouchControls } from './touch.js';
import { ChaseCam } from './camera.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { UI, pb, medalFor } from './ui.js';
import { clamp, lerp } from './util.js';
import { DEFAULT_LOOK, normalizeLook } from './gear.js';
import { ATMO, patchScene, FarShadow } from './world.js';
import { resolveEnv } from './env.js';
import { buildFloodlights } from './floodlights.js';

const QUALITY = {
  low: { treeNear: 40, treeMid: 180, far: 0, pom: 0, ao: 0, pr: 0.75, shadowMap: 1024, shadowSize: 26, terrainRes: 0.95, treeTiers: 5, treeKeep: 0.45, particles: 1500, tracks: 3000, snowflakes: 2500, bloom: false, msaa: 0 },
  medium: { treeNear: 55, treeMid: 220, far: 2048, pom: 10, ao: 0, pr: 1, shadowMap: 2048, shadowSize: 30, terrainRes: 0.72, treeTiers: 6, treeKeep: 0.7, particles: 2600, tracks: 5000, snowflakes: 4000, bloom: true, msaa: 4 },
  high: { treeNear: 75, treeMid: 260, far: 4096, pom: 14, ao: 1, pr: 1.5, shadowMap: 4096, shadowSize: 34, terrainRes: 0.55, treeTiers: 7, treeKeep: 1, particles: 4000, tracks: 8000, snowflakes: 6000, bloom: true, msaa: 4 },
  ultra: { treeNear: 100, treeMid: 320, far: 4096, pom: 20, ao: 2, pr: 2, shadowMap: 4096, shadowSize: 30, terrainRes: 0.42, treeTiers: 8, treeKeep: 1, particles: 6000, tracks: 12000, snowflakes: 9000, bloom: true, msaa: 8 },
};
const LEVELS = ['low', 'medium', 'high', 'ultra'];
const STORE = 'senje-freestyle-v1';
// a touch screen with no fine pointer: a phone or tablet
const TOUCH_FIRST = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;

const defaults = { sky: 'course', weather: 'course', quality: 'high', camera: 1, invert: false, fps: false, volume: 0.8, rumble: true, gear: 'ski', stance: 'regular', poles: true, look: null };

function loadSave() {
  let s = {};
  try {
    s = JSON.parse(localStorage.getItem(STORE) || '{}');
  } catch {
    s = {};
  }
  const settings = { ...defaults, ...(s.settings || {}) };
  // phones and tablets start on a lighter preset the first time; it can be
  // raised in Settings like anywhere else
  if (!(s.settings && s.settings.quality) && TOUCH_FIRST) settings.quality = 'medium';
  // older saves picked one of four outfits; carry that over as a look
  // the kit was restyled in look version 2: older saves start from the new default
  if (!settings.look || (settings.lookV || 1) < 2) settings.look = { ...DEFAULT_LOOK };
  settings.lookV = 2;
  settings.look = normalizeLook(settings.look);
  delete settings.outfit;
  return { settings, best: s.best || {} };
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

class Game {
  constructor() {
    this.save = loadSave();
    this.settings = this.save.settings;
    this.canvas = document.getElementById('view');
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 0.25;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = r;
    this.camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.12, 16000);
    this.input = new Input();
    this.input.invertFlip = this.settings.invert;
    this.audio = new Audio();
    this.audio.volume = this.settings.volume;
    this.ui = new UI(this.audio);
    this.ui.gear = this.settings.gear;
    this.input.rumbleOn = this.settings.rumble;
    this.input.onDevice = (pad, style) => this.ui.setDevice(pad, style);
    this.touch = new TouchControls(this.input);
    this.input.onTouch = (on) => this.ui.setTouch(on);
    if (TOUCH_FIRST) this.input.markTouch();
    this.input.onConnect = (on, name) => {
      this.setNotice(on ? `${name} connected` : `${name} disconnected`, 3);
      if (on) this.input.rumble(0.3, 0.5, 160);
    };
    this.railBuzz = 0;
    this.state = 'loading';
    this.courseIndex = 0;
    this.time = 0;
    this.runTime = 0;
    this.fps = 60;
    this.flash = 0;
    this.notice = '';
    this.noticeT = 0;
    this.banner = null;
    addEventListener('resize', () => this.resize());
    addEventListener('keydown', (e) => {
      if (e.code === 'KeyF') this.toggleFullscreen();
    });
    const unlock = () => this.audio.unlock();
    addEventListener('pointerdown', unlock);
    addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'ride') this.pause();
    });
    this.last = performance.now();
    this.loop = this.loop.bind(this);
  }

  get q() {
    return QUALITY[this.settings.quality] || QUALITY.high;
  }

  persist() {
    try {
      localStorage.setItem(STORE, JSON.stringify({ settings: this.settings, best: this.save.best }));
    } catch {
      /* private browsing */
    }
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.();
  }

  resize() {
    const pr = Math.min(devicePixelRatio || 1, this.q.pr);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    if (this.post) this.post.setSize(innerWidth, innerHeight);
    if (this.fx) this.fx.setScale(this.renderer.getDrawingBufferSize(new THREE.Vector2()).y);
  }

  // --- course loading ------------------------------------------------------------

  disposeWorld() {
    if (!this.scene) return;
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k].dispose();
          m.dispose();
        }
      }
    });
    if (this.atmo) this.atmo.dispose();
    if (this.far) this.far.dispose();
    this.far = null;
    if (this.post) this.post.dispose();
    this.scene = null;
  }

  // soft: switching course from the select screen, which stays up while the
  // new mountain is built behind it. A newer load supersedes an older one.
  async load(index, soft = false) {
    const token = (this.loadToken = (this.loadToken || 0) + 1);
    const stale = () => token !== this.loadToken;
    soft = soft && !!this.ui.titleEl;
    this.softLoading = soft;
    this.state = 'loading';
    if (!soft) this.ui.closeViews();
    this.ui.showHud(false);
    const def = COURSES[index];
    const say = (p, stage) => this.ui.loading(p, stage, def, soft);
    say(0, 'Shaping the mountain');
    await nextFrame();
    if (stale()) return;
    this.disposeWorld();
    this.courseIndex = index;
    const q = this.q;
    this.resize();
    const scene = new THREE.Scene();
    this.scene = scene;
    const env = resolveEnv(def, this.settings);
    const course = new Course(env);
    this.course = course;
    this.atmo = new Atmosphere(this.renderer, scene, env, q);
    this.renderer.toneMappingExposure = env.exposure;
    say(0.06, 'Shaping the mountain');
    await nextFrame();
    if (stale()) return;
    const tb = new TerrainBuilder(course, scene, this.atmo.sunDir, q);
    this.terrain = tb;
    let t0 = performance.now();
    while (tb.buildNext()) {
      if (performance.now() - t0 > 30) {
        say(0.06 + 0.6 * (tb.built / tb.total), 'Shaping the mountain');
        await nextFrame();
        if (stale()) return;
        t0 = performance.now();
      }
    }
    say(0.68, 'Raising the ridges');
    await nextFrame();
    if (stale()) return;
    buildBackdrop(course, scene);
    say(0.76, 'Planting the forest');
    await nextFrame();
    if (stale()) return;
    const props = buildProps(course, scene, q);
    this.props = props;
    say(0.86, 'Building the park');
    await nextFrame();
    if (stale()) return;
    this.park = buildPark(course, scene, q);
    buildFloodlights(course, scene, env);
    const carved = buildCarved(course, tb.material, q);
    scene.add(carved);
    this.rider = new Rider(scene, course, this.riderOpts());
    this.fx = new Effects(scene, course, this.atmo, q);
    this.speedLines = new SpeedLines(scene);
    this.skier = new Skier(course);
    this.scorer = new Scorer();
    this.applyGear(false);
    this.chase = new ChaseCam(this.camera, course);
    this.chase.distance = this.settings.camera;
    patchScene(scene);
    if (q.far) {
      say(0.9, 'Casting the shadows');
      await nextFrame();
      if (stale()) return;
      props.userData.lod(null);
      this.far = new FarShadow(this.renderer, scene, this.atmo.sunDir, [props, this.park.group, carved], q.far);
    }
    this.post = new Post(this.renderer, scene, this.camera, q);
    this.resize();
    say(0.95, 'Waxing the skis');
    await nextFrame();
    if (stale()) return;
    // compile shaders up front so the first seconds do not stutter
    this.skier.reset(4, 0, 0);
    this.rider.update(this.skier, this.input.read(), 1 / 60, 0);
    this.chase.updateOrbit(0, this.titleCenter(), 0);
    try {
      await this.renderer.compileAsync(scene, this.camera);
    } catch {
      /* older drivers: compile lazily */
    }
    say(1, 'Ready');
    await nextFrame();
    if (stale()) return;
    this.ui.loaded();
    this.softLoading = false;
    this.toTitle(soft);
    if (this.pendingRide) {
      this.pendingRide = false;
      this.startRun();
    }
  }

  // speed blur streams from the point ahead of the rider's travel
  updateMotionBlur(dt) {
    const riding = this.state === 'ride' || this.state === 'lift';
    const sk = this.skier;
    const v = sk.vel;
    const spd = Math.hypot(v.x, v.y, v.z);
    const want = riding && !this.settings.noBlur ? clamp((spd - 7) / 19, 0, 1) : 0;
    this.blurAmt = (this.blurAmt || 0) + (want - (this.blurAmt || 0)) * Math.min(1, dt * 4);
    const p = this._fp || (this._fp = new THREE.Vector3());
    if (spd > 0.5) p.set(v.x / spd, v.y / spd, v.z / spd).multiplyScalar(60).add(this.camera.position);
    else this.camera.getWorldDirection(p).multiplyScalar(60).add(this.camera.position);
    p.project(this.camera);
    const fx = p.z < 1 ? clamp(p.x * 0.5 + 0.5, -0.2, 1.2) : 0.5;
    const fy = p.z < 1 ? clamp(p.y * 0.5 + 0.5, -0.2, 1.2) : 0.5;
    this.post.motion(fx, fy, this.blurAmt);
  }

  riderOpts() {
    const s = this.settings;
    return { gear: s.gear, stance: s.stance, poles: s.poles, look: s.look };
  }

  // skis or snowboard: physics, trick names, the HUD and the model all follow
  applyGear(rebuild = true) {
    const board = this.settings.gear === 'board';
    if (this.skier) this.skier.board = board;
    if (this.scorer) {
      this.scorer.gear = this.settings.gear;
      this.scorer.goofy = this.settings.stance === 'goofy';
    }
    this.ui.gear = this.settings.gear;
    if (rebuild && this.rider) this.rider.setConfig(this.riderOpts());
  }

  // rebuilding the figure takes a few milliseconds, so rapid changes coalesce
  queueRiderRebuild() {
    clearTimeout(this.rebuildT);
    this.rebuildT = setTimeout(() => this.applyGear(true), 70);
  }

  openLocker() {
    if (this.state !== 'title' || this.ui.focus) return;
    this.showcase = true;
    this.ui.locker(
      this.settings,
      () => {
        this.queueRiderRebuild();
        this.persist();
      },
      () => {
        this.showcase = false;
        this.persist();
      }
    );
  }

  titleCenter() {
    const p = this.skier.pos;
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  // --- states ---------------------------------------------------------------------

  toTitle(keepUi = false) {
    this.state = 'title';
    this.skier.reset(4, 0, 0);
    this.fx.reset();
    this.ui.showHud(false);
    if (keepUi && this.ui.titleEl) return;
    this.ui.title(this.courseIndex, this.save.best, {
      select: (i) => this.selectCourse(i),
      ride: () => {
        // a course still loading behind the select screen starts when ready
        if (this.state === 'loading' || this.selTimer) {
          this.pendingRide = true;
          if (this.selTimer) {
            clearTimeout(this.selTimer);
            this.selTimer = 0;
            this.load(this.wantCourse, true);
          }
          return;
        }
        this.startRun();
      },
      settings: () => this.openSettings(() => {}, true),
      controls: () => this.ui.controls(() => {}),
      locker: () => this.openLocker(),
    });
  }

  // browsing courses is instant; the mountain is rebuilt once the choice settles
  selectCourse(i) {
    if (!(this.state === 'title' || (this.state === 'loading' && this.softLoading))) return;
    if (i === this.ui.titleSel) return;
    this.audio.tick();
    this.ui.titleSelect(i);
    this.wantCourse = i;
    clearTimeout(this.selTimer);
    this.selTimer = 0;
    if (i === this.courseIndex && this.state === 'title') return;
    this.selTimer = setTimeout(() => {
      this.selTimer = 0;
      this.load(i, true);
    }, 380);
  }

  // a freeride session: no clock and no finish line. Ride to the bottom, take
  // the lift and drop in again; the score keeps building across laps.
  startRun() {
    this.audio.unlock();
    this.ui.closeViews();
    this.ui.clearFeed();
    this.scorer.reset();
    this.fx.reset();
    this.runTime = 0;
    this.lap = 1;
    this.banner = null;
    this.best = this.save.best[this.course.def.id] || 0;
    this.medalGot = medalFor(this.course.def, 0);
    this.dropIn();
    this.state = 'ride';
    this.ui.showHud(true);
  }

  // put the rider at the top, already moving, with the camera behind
  dropIn() {
    this.skier.reset(4, 0, 6.5);
    this.skier.events.length = 0;
    this.fx.tracks.cut(0);
    this.fx.tracks.cut(1);
    const d = { x: Math.sin(this.skier.heading), z: -Math.cos(this.skier.heading) };
    this.chase.snap(new THREE.Vector3(this.skier.pos.x, this.skier.pos.y + 1, this.skier.pos.z), new THREE.Vector3(d.x, 0, d.z));
    this.ui.countdown('DROP IN');
    clearTimeout(this.dropT);
    this.dropT = setTimeout(() => this.ui.countdown(null), 900);
  }

  // bottom of the run, or a request to go back up: bank the combo, fade, drop in
  lift(reason = 'bottom') {
    if (this.state !== 'ride') return;
    const banked = this.scorer.bank();
    this.recordBest();
    this.state = 'lift';
    this.liftT = 0;
    this.lap += 1;
    this.ui.fade(true);
    this.banner = { text: reason === 'bottom' ? 'Back to the top' : 'Taking the lift', sub: `Run ${this.lap}  ·  ${Math.round(this.scorer.score).toLocaleString('en-US')} points${banked ? `  ·  +${banked.toLocaleString('en-US')}` : ''}`, t: 0, bad: false };
  }

  recordBest() {
    const id = this.course.def.id;
    if (this.scorer.score > (this.save.best[id] || 0)) {
      this.save.best[id] = Math.round(this.scorer.score);
      this.persist();
    }
  }

  pause() {
    if (this.state !== 'ride') return;
    this.state = 'paused';
    this.ui.pause({
      resume: () => this.resume(),
      top: () => {
        this.resume();
        this.lift('menu');
      },
      restart: () => {
        this.ui.closeViews();
        this.startRun();
      },
      summary: () => this.showResults(),
      settings: () => this.openSettings(() => this.pauseMenuAgain()),
      controls: () => this.ui.controls(() => {}),
      quit: () => {
        this.ui.closeViews();
        this.toTitle();
      },
    }, this);
  }

  pauseMenuAgain() {
    if (this.needsRebuild) return;
  }

  resume() {
    this.ui.closeViews();
    this.state = 'ride';
    this.last = performance.now();
  }

  openSettings(after, fromTitle = false) {
    const before = this.settings.quality + '|' + this.settings.sky + '|' + this.settings.weather;
    this.ui.settings(
      this.settings,
      (key, v) => {
        if (key === 'volume') this.audio.setVolume(v);
        if (key === 'invert') this.input.invertFlip = v;
        if (key === 'rumble') {
          this.input.rumbleOn = v;
          if (v) this.input.rumble(0.4, 0.6, 180);
        }
        if (key === 'camera' && this.chase) this.chase.distance = v;
        if (key === 'gear' || key === 'stance' || key === 'poles') this.queueRiderRebuild();
        this.persist();
      },
      () => {
        this.persist();
        if (this.settings.quality + '|' + this.settings.sky + '|' + this.settings.weather !== before) {
          this.load(this.courseIndex);
          return;
        }
        after();
      },
      fromTitle ? { locker: () => setTimeout(() => this.openLocker(), 200) } : {}
    );
  }

  // the session summary, opened from the pause menu; riding can carry on
  showResults() {
    this.state = 'results';
    this.scorer.bank();
    const prevBest = this.best || 0;
    const score = this.scorer.score;
    const newBest = score > prevBest;
    this.recordBest();
    this.ui.showHud(false);
    this.ui.results(
      { score, prevBest, newBest, stats: this.scorer.stats, topSpeed: this.skier.maxSpeed, runs: this.lap, course: this.course.def.name, def: this.course.def },
      {
        keep: () => {
          this.ui.closeViews();
          this.ui.showHud(true);
          this.state = 'ride';
          this.last = performance.now();
        },
        again: () => this.startRun(),
        next: () => {
          this.ui.closeViews();
          this.load((this.courseIndex + 1) % COURSES.length).then(() => {});
        },
        quit: () => {
          this.ui.closeViews();
          this.toTitle();
        },
      }
    );
  }

  setNotice(text, t = 4) {
    this.notice = text;
    this.noticeT = t;
  }

  // --- frame ------------------------------------------------------------------------

  loop(now) {
    requestAnimationFrame(this.loop);
    const real = (now - this.last) / 1000;
    this.last = now;
    const dt = clamp(real, 0, 1 / 20);
    if (real > 0) this.fps = this.fps * 0.95 + (1 / Math.max(real, 1e-3)) * 0.05;
    // the on-screen controls show while riding on a touch screen, and never over a menu
    this.touch.setGear(this.settings.gear);
    this.touch.setVisible(this.input.usingTouch && (this.state === 'ride' || this.state === 'lift') && !this.ui.focus);
    if (this.state === 'loading' || !this.scene) {
      // the select screen keeps working while a course builds behind it
      if (this.softLoading && this.ui.titleEl) {
        this.ui.titleNav(this.input.read().nav);
        this.input.endFrame();
      }
      return;
    }
    this.time += dt;
    const inp = this.input.read();
    const nav = inp.nav;

    // menus first
    if (this.ui.focus) {
      if (nav.back && this.ui.closeTop && document.querySelector('.overlay .rows, .overlay .controls-grid')) {
        this.ui.closeTop();
        this.ui.closeTop = null;
      } else if (nav.back && this.state === 'paused') {
        this.resume();
      } else this.ui.nav(nav);
    } else if (this.state === 'title') {
      this.ui.titleNav(nav);
    }

    switch (this.state) {
      case 'title':
        this.rider.update(this.skier, inp, dt, this.time);
        this.showcaseK = lerp(this.showcaseK || 0, this.showcase ? 1 : 0, 1 - Math.exp(-4 * dt));
        this.chase.updateOrbit(dt, this.titleCenter(), this.time, this.showcaseK);
        break;
      case 'ride':
        this.ride(inp, dt);
        break;
      case 'lift':
        // the screen fades out, the rider is carried back up, it fades in
        this.liftT += dt;
        if (this.liftT >= 0.45 && !this.lifted) {
          this.lifted = true;
          this.dropIn();
          this.ui.fade(false);
        }
        this.ride({ steer: 0, flip: 0, tuck: false, brake: !this.lifted && this.skier.mode === 'ground', jump: false, jumpPressed: false, grab: -1 }, dt);
        if (this.liftT > 0.9) {
          this.lifted = false;
          this.state = 'ride';
        }
        break;
      case 'paused':
      case 'results':
        break;
    }
    if (this.state === 'ride' && nav.pause) this.pause();
    if (this.state === 'ride' && nav.restart) this.lift('menu');
    if (this.state === 'ride' && nav.camera && this.chase) {
      const opts = [[0.85, 'Close'], [1, 'Normal'], [1.25, 'Wide']];
      const at = opts.findIndex(([v]) => v === this.settings.camera);
      const [v, name] = opts[(at + 1) % opts.length];
      this.settings.camera = v;
      this.chase.distance = v;
      this.persist();
      this.setNotice(`Camera: ${name}`, 1.6);
    }

    // shared per-frame work
    if (this.state !== 'paused') {
      this.fx.update(this.state === 'results' ? 0 : dt, this.time, this.skier, this.rider, this.camera);
      this.park.update(this.time);
    }
    this.atmo.update(this.time);
    this.atmo.follow(new THREE.Vector3(this.skier.pos.x, this.skier.pos.y, this.skier.pos.z));
    ATMO.uNearC.value.copy(this.atmo.sun.target.position);
    ATMO.uNearR.value = this.atmo.shadowSize;
    ATMO.uFogH.value = this.camera.position.y;
    this.props.userData.lod(this.camera.position);
    this.audio.update(this.skier, this.state === 'ride' || this.state === 'lift');
    if (this.noticeT > 0) {
      this.noticeT -= dt;
      if (this.noticeT <= 0) this.notice = '';
    }
    if (this.state === 'ride' || this.state === 'lift') {
      this.scorer.update(this.state === 'ride' ? dt : 0, this.skier);
      // medals are score goals for the session
      const got = medalFor(this.course.def, this.scorer.score);
      if (got > this.medalGot) {
        this.medalGot = got;
        this.setNotice(`${['Bronze', 'Silver', 'Gold'][got]} medal reached`, 3);
        this.audio.chime(true);
        this.recordBest();
      }
      if (this.banner) {
        this.banner.t += dt;
        if (this.banner.t > 3) this.banner = null;
      }
      this.ui.updateHud(this);
    }
    this.flash = Math.max(0, this.flash - dt * 3);
    this.updateMotionBlur(dt);
    if (this.speedLines && this.state !== 'paused') {
      const on = (this.state === 'ride' || this.state === 'lift') && !this.settings.noBlur && this.skier.mode !== 'crash';
      this.speedLines.update(dt, this.camera, this.skier.vel, on);
    }
    this.post.draw(this.time, this.flash * 0.6);
    this.input.endFrame();
  }

  ride(inp, dt) {
    const sk = this.skier;
    const i = inp;
    this.runTime += dt;
    sk.step(i, dt);
    for (const e of sk.events) this.onEvent(e);
    sk.events.length = 0;
    // a steady buzz through the skis while grinding, stronger off balance
    if (sk.mode === 'rail') {
      this.railBuzz -= dt;
      if (this.railBuzz <= 0) {
        this.railBuzz = 0.1;
        const off = Math.abs(sk.rail ? sk.rail.bal : 0);
        this.input.rumble(0.04 + off * 0.3, 0.2 + off * 0.3, 120);
      }
    } else this.railBuzz = 0;
    this.rider.update(sk, i, dt, this.time);
    this.chase.lookIn = this.state === 'ride' ? this.input.look : { x: 0, y: 0 };
    this.chase.update(dt, sk, this.rider, this.time);
    if (this.state === 'ride' && sk.s >= this.course.finishS && sk.mode !== 'crash') this.lift('bottom');
  }

  onEvent(e) {
    const sk = this.skier;
    this.scorer.onEvent(e);
    this.rider.onEvent(e);
    switch (e.type) {
      case 'takeoff':
        this.fx.onTakeoff(sk, this.rider, e.popped);
        if (e.popped) {
          this.audio.pop();
          this.input.rumble(0, 0.35, 70);
        }
        break;
      case 'land':
        if (e.crash) break;
        this.audio.thump(e.impact);
        {
          const k = clamp(e.impact / 14, 0, 1);
          this.input.rumble(0.2 + k * 0.7, 0.35 + k * 0.5, 90 + k * 160);
        }
        this.fx.onLand(sk, this.rider, e.impact);
        this.chase.shake = Math.max(this.chase.shake, clamp(e.impact / 13, 0, 0.9));
        if (e.quality === 'perfect' && e.air.time > 0.6) this.audio.chime(true);
        break;
      case 'railOn':
        this.audio.railOn(e.kind);
        this.input.rumble(0.35, 0.6, 90);
        this.fx.burst(sk.pos, 8, 1, 1, 0.08, false);
        break;
      case 'crash':
        this.audio.crash();
        this.input.rumble(1, 1, 480);
        this.fx.onCrash(sk);
        this.chase.shake = 1;
        this.flash = 0.25;
        if (this.scorer.banner) this.scorer.banner.hint = this.input.usingPad ? `${pb('a')} to ride on` : 'Space to ride on';
        break;
      case 'respawn':
        this.fx.tracks.cut(0);
        this.fx.tracks.cut(1);
        this.scorer.banner = null;
        {
          const d = new THREE.Vector3(Math.sin(sk.heading), 0, -Math.cos(sk.heading));
          this.chase.snap(new THREE.Vector3(sk.pos.x, sk.pos.y + 1, sk.pos.z), d);
        }
        break;
    }
  }

  async start() {
    this.resize();
    requestAnimationFrame(this.loop);
    // the fonts are built into the page; wait for them so the signs painted
    // into textures while the course builds use them too
    if (document.fonts) {
      const faces = ['800 40px "Barlow Condensed"', 'italic 800 40px "Barlow Condensed"', 'italic 900 40px "Barlow Condensed"', '600 40px "Inter"', '500 40px "Inter"', '700 40px "Inter"'];
      await Promise.race([Promise.all(faces.map((f) => document.fonts.load(f).catch(() => null))), new Promise((r) => setTimeout(r, 1500))]);
    }
    await this.load(0);
  }
}

const game = new Game();
window.__senje = game;
game.start().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading');
  if (el) el.querySelector('.stage').textContent = 'Could not start: ' + (err && err.message ? err.message : err);
});
