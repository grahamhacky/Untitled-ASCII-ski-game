// Rider physics. Plain numbers only, so it runs headless in tests.
//
// Yaw convention: a yaw of 0 points straight down the fall line (-z) and a
// positive yaw turns toward +x. forward(yaw) = (sin yaw, 0, -cos yaw).

import { clamp, lerp, sign, wrapPI, snapErr, DEG, TAU } from './util.js';

export const G = 9.81;
const DT = 1 / 120;

const SIDECUT = 15.5; // sidecut radius of a park ski (m)
const SIDECUT_BOARD = 7.6; // a park snowboard carves much tighter
const MAX_EDGE = 1.0; // radians of edge angle at full input
const MU_HARD = 0.042; // groomed snow
const MU_SOFT = 0.11; // powder
const EDGE_HARD = 1.05;
const EDGE_SOFT = 0.6;
const DRAG = (0.5 * 1.225 * 0.5) / 78; // 1/2 rho CdA / m

const MAX_SPIN = 9.2; // rad/s, about 530 deg/s
const MAX_FLIP = 6.6; // rad/s, about 380 deg/s

export const GRABS = ['Mute', 'Safety', 'Tail', 'Japan', 'Truck Driver'];

const BUTTER_RATE = 5.4; // rad/s of a full butter
const TWEAK_T = 0.7; // a grab held this long is tweaked out

const fwd = (yaw) => ({ x: Math.sin(yaw), y: 0, z: -Math.cos(yaw) });
const yawOf = (x, z) => Math.atan2(x, -z);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

export class Skier {
  constructor(course) {
    this.course = course;
    this.events = [];
    this.board = false; // snowboard instead of skis
    this.reset(4, 0, 9);
  }

  reset(s, v, speed = 8, keepStats = false) {
    const c = this.course;
    const x = c.centerX(s) + v;
    const z = -s;
    const dirx = c.centerDX(s);
    const yaw = yawOf(dirx, -1);
    this.pos = { x, y: c.H(x, z), z };
    const f = fwd(yaw);
    const n = c.normal(x, z);
    // along the surface
    const fy = -(n.x * f.x + n.z * f.z) / n.y;
    const l = Math.hypot(f.x, fy, f.z);
    this.vel = { x: (f.x / l) * speed, y: (fy / l) * speed, z: (f.z / l) * speed };
    this.mode = 'ground';
    this.heading = yaw;
    this.sw = false;
    this.edge = 0;
    this.grip = 1;
    this.skid = 0;
    this.brake = 0;
    this.tuck = 0;
    this.lean = 0;
    this.leanV = 0;
    this.compress = 0; // leg compression from impacts, 0..1
    this.charge = 0;
    this.chargeSpin = 0;
    this.press = 0; // -1 tail press .. +1 nose press
    this.pressDist = 0;
    this.butter = 0; // body rotation on the snow while pressing (rad)
    this.butterRate = 0;
    this.butterPeak = 0;
    this.jumpHeld = false;
    this.air = null;
    this.rail = null;
    this.railCD = 0;
    this.crash = null;
    this.landFx = 0;
    this.groundT = 1;
    this.safe = [];
    this.safeT = 0;
    this.time = 0;
    this.stuckT = 0;
    if (!keepStats) {
      this.maxSpeed = 0;
    }
  }

  get speed() {
    return Math.hypot(this.vel.x, this.vel.y, this.vel.z);
  }

  get s() {
    return -this.pos.z;
  }

  bodyYaw() {
    if (this.mode === 'air') return this.air.bodyYaw0 + this.air.spin;
    if (this.mode === 'rail') return this.rail.bodyYaw;
    return this.heading + (this.sw ? Math.PI : 0) + this.butter;
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  step(input, dt) {
    // fixed substeps keep lips and rails exact at any frame rate
    let t = dt;
    while (t > 1e-6) {
      const h = Math.min(DT, t);
      this.tick(input, h);
      t -= h;
    }
  }

  tick(inp, dt) {
    this.time += dt;
    this.railCD = Math.max(0, this.railCD - dt);
    this.landFx = Math.max(0, this.landFx - dt);
    if (this.mode === 'crash') return this.tickCrash(inp, dt);
    if (this.mode === 'rail') return this.tickRail(inp, dt);
    if (this.mode === 'air') return this.tickAir(inp, dt);
    return this.tickGround(inp, dt);
  }

  // --- ground ---------------------------------------------------------------

  tickGround(inp, dt) {
    const c = this.course;
    const p = this.pos;
    const n = c.normal(p.x, p.z);
    const soft = c.softness(p.x, p.z);
    const spd = this.speed;
    const turn = inp.steer;
    this.groundT += dt;

    // edge angle follows the input
    const brake = inp.brake ? 1 : 0;
    this.brake = lerp(this.brake, brake, 1 - Math.exp(-8 * dt));
    // while pressed onto one end the stick spins a butter instead of carving
    const pressing = Math.abs(this.press) > 0.6;
    let edgeT = turn * MAX_EDGE * (pressing ? 0.25 : 1);
    this.edge += clamp(edgeT - this.edge, -7 * dt, 7 * dt);

    const ce = Math.max(0.34, Math.abs(Math.cos(this.edge)));
    const radius = (this.board ? SIDECUT_BOARD : SIDECUT) * ce;
    let muE = lerp(EDGE_HARD, EDGE_SOFT, soft);
    const maxLat = muE * G * n.y;
    let omega = 0;
    let hold = 1;
    if (Math.abs(this.edge) > 0.01 && spd > 0.5) {
      const o0 = spd / radius;
      omega = Math.min(o0, maxLat / spd, 2.6);
      hold = clamp(omega / o0, 0, 1);
      this.heading += sign(this.edge) * omega * dt;
    } else if (spd <= 0.5) {
      this.heading += turn * 1.8 * dt;
    }
    // pivot while braking so a hockey stop can steer
    if (brake && spd > 1) this.heading += turn * 1.2 * dt;
    this.grip = hold;

    // ski axis on the surface
    let f = fwd(this.heading);
    let fn = dot(f, n);
    f = { x: f.x - n.x * fn, y: f.y - n.y * fn, z: f.z - n.z * fn };
    let fl = Math.hypot(f.x, f.y, f.z) || 1;
    f = { x: f.x / fl, y: f.y / fl, z: f.z / fl };
    // side = f x n
    const side = { x: f.y * n.z - f.z * n.y, y: f.z * n.x - f.x * n.z, z: f.x * n.y - f.y * n.x };

    let vF = dot(this.vel, f);
    let vS = dot(this.vel, side);
    // velocity already leaving the snow (over a lip) is kept, not ironed flat
    const vN = Math.max(0, dot(this.vel, n));
    // riding backwards: the skis are twin tips, travel just runs the other way
    // the heading follows the actual travel so carving is the same switch

    // the edge kills side slip, a washed ski keeps some
    let gripK = lerp(14, 2.2, 1 - hold);
    gripK = lerp(gripK, 1.2, this.brake);
    vS *= Math.exp(-gripK * dt);

    // gravity along the slope
    let ax = 0;
    let ay = -G;
    let az = 0;
    const gn = ay * n.y;
    ax -= n.x * gn;
    ay -= n.y * gn;
    az -= n.z * gn;

    let mu = lerp(MU_HARD, MU_SOFT, soft);
    mu = lerp(mu, 0.62, this.brake);
    if (Math.abs(vF) > 0.3) {
      const k = mu * G * n.y * sign(vF) + (1 - hold) * 0.12 * G * n.y * sign(vF);
      ax -= f.x * k;
      ay -= f.y * k;
      az -= f.z * k;
    } else if (this.brake) {
      vF *= Math.exp(-6 * dt);
    }
    // braking side scrub
    vS *= Math.exp(-this.brake * 3 * dt);

    this.tuck = lerp(this.tuck, inp.tuck ? 1 : 0, 1 - Math.exp(-5 * dt));
    let cd = lerp(1, 0.55, this.tuck) * lerp(1, 1.7, this.brake) * lerp(1, 1.25, this.charge);
    const dk = DRAG * cd * spd;
    ax -= this.vel.x * dk;
    ay -= this.vel.y * dk;
    az -= this.vel.z * dk;

    this.vel = {
      x: f.x * vF + side.x * vS + n.x * vN + ax * dt,
      y: f.y * vF + side.y * vS + n.y * vN + ay * dt,
      z: f.z * vF + side.z * vS + n.z * vN + az * dt,
    };

    // keep heading aligned with travel when riding backwards on the skis
    if (vF < -0.5) {
      this.heading += Math.PI;
      this.sw = !this.sw;
    }

    // never fully stall on the course
    if (spd < 2.4 && !this.brake && n.y < 0.999) {
      this.vel.x += f.x * 2.2 * dt;
      this.vel.y += f.y * 2.2 * dt;
      this.vel.z += f.z * 2.2 * dt;
    }

    this.skid = clamp((1 - hold) * 1.8 + this.brake * clamp(spd / 8, 0, 1.2) + Math.abs(this.edge) * 0.35 * clamp(spd / 20, 0, 1), 0, 1.5);
    this.updateLean(turn, dt);

    // presses: hold the tail grab (or the Japan grab) on the snow to sit back
    // on the tails or lean onto the noses
    const pressT = inp.grab === 2 ? -1 : inp.grab === 3 ? 1 : 0;
    this.press = lerp(this.press, pressT, 1 - Math.exp(-9 * dt));
    if (Math.abs(this.press) > 0.6 && spd > 2) this.pressDist += spd * dt;
    else if (pressT === 0) this.endPress();
    if (this.tickButter(turn, pressT, spd, dt)) return;

    // pop
    if (inp.jump) {
      if (!this.jumpHeld) this.charge = 0;
      this.charge = Math.min(1, this.charge + dt / 0.38);
      this.chargeSpin = lerp(this.chargeSpin, turn, 1 - Math.exp(-6 * dt));
    }
    if (!inp.jump && this.jumpHeld && this.groundT > 0.08) {
      // springing off a loaded tail or nose pops higher
      const loaded = Math.abs(this.press) > 0.6 ? 0.9 : 0;
      const pop = 2.3 + this.charge * 2.6 + loaded;
      this.vel.x += n.x * pop;
      this.vel.y += n.y * pop;
      this.vel.z += n.z * pop;
      this.takeoff(true);
      this.jumpHeld = false;
      this.charge = 0;
      return this.integrateAir(inp, dt);
    }
    if (!inp.jump) this.charge = Math.max(0, this.charge - dt * 4);
    this.jumpHeld = inp.jump;

    this.move(dt, n);
    if (this.mode !== 'ground') return;

    this.compress *= Math.exp(-5 * dt);
    this.checkProps();
    if (this.mode !== 'ground') return;
    if (this.tryRail(inp)) return;
    this.trackSafe(dt, n);
    this.maxSpeed = Math.max(this.maxSpeed, this.speed);

    // stuck in a hole or stopped facing up the hill
    if (this.speed < 1.2 && !inp.brake) {
      this.stuckT += dt;
      if (this.stuckT > 2.5) this.respawn();
    } else this.stuckT = 0;
  }

  updateLean(turn, dt) {
    const target = -turn * 0.9 * clamp(this.speed / 15, 0.25, 1);
    this.leanV += (target - this.lean) * 160 * dt - this.leanV * 18 * dt;
    this.lean = clamp(this.lean + this.leanV * dt, -1.2, 1.2);
  }

  // move along the surface, leaving it at lips
  move(dt, n) {
    const c = this.course;
    const p = this.pos;
    const nx = p.x + this.vel.x * dt;
    const nz = p.z + this.vel.z * dt;
    const ny = p.y + this.vel.y * dt;
    const gh = c.H(nx, nz);
    if (ny <= gh + 0.002) {
      const n2 = c.normal(nx, nz);
      const into = -dot(this.vel, n2);
      p.x = nx;
      p.z = nz;
      p.y = gh;
      if (into > 0) {
        this.vel.x += n2.x * into;
        this.vel.y += n2.y * into;
        this.vel.z += n2.z * into;
        // the legs absorb transitions
        this.compress = clamp(this.compress + into * 0.08, 0, 1);
        if (into > 15) return this.doCrash('impact', 'Slammed into the transition');
      }
      if (n2.y < 0.42 && this.speed > 3) return this.doCrash('wall', 'Hit a wall');
    } else {
      const gap = ny - gh;
      const n2 = c.normal(nx, nz);
      const vn = dot(this.vel, n2);
      if (gap < 0.03 && vn < 0.9) {
        // small rollers keep the skis on the snow; a lip that throws the
        // rider away from the surface does not
        p.x = nx;
        p.z = nz;
        p.y = gh;
        this.vel.x -= n2.x * vn;
        this.vel.y -= n2.y * vn;
        this.vel.z -= n2.z * vn;
      } else {
        p.x = nx;
        p.y = ny;
        p.z = nz;
        this.takeoff(false);
      }
    }
  }

  // report a held press once it ends
  endPress() {
    if (this.pressDist > 1.5) this.emit('press', { nose: this.press > 0, dist: this.pressDist });
    this.pressDist = 0;
  }

  takeoff(popped) {
    // popping off a pressed tail is an ollie, off the nose a nollie
    const ollie = popped && Math.abs(this.press) > 0.6 ? (this.press > 0 ? 'nollie' : 'ollie') : null;
    // a butter carries its rotation into the air
    const butterRate = this.butterRate;
    const bodyYaw0 = this.heading + (this.sw ? Math.PI : 0) + this.butter;
    const butterSpin = Math.abs(butterRate) > 1.5;
    this.butter = 0;
    this.butterRate = 0;
    this.butterPeak = 0;
    // a press survives the little hops over rollers; a real air ends it
    if (popped) {
      this.endPress();
      this.press = 0;
    }
    this.mode = 'air';
    this.air = {
      t: 0,
      bodyYaw0,
      spin: 0,
      spinRate: (popped ? this.chargeSpin * MAX_SPIN * 0.7 : this.chargeSpin * MAX_SPIN * 0.5) + butterRate * 0.9,
      ollie,
      butter: butterSpin,
      tweak: 0,
      spinOnDir: 0,
      flip: 0,
      flipRate: 0,
      grab: -1,
      grabAmt: 0,
      grabs: [],
      grabT: 0,
      startY: this.pos.y,
      maxH: 0,
      fromRail: false,
      sw0: this.sw,
      popped,
      tilt: 0,
    };
    this.chargeSpin = 0;
    this.charge = 0;
    this.emit('takeoff', { popped });
  }

  // --- air ------------------------------------------------------------------

  tickAir(inp, dt) {
    const a = this.air;
    a.t += dt;
    // spin: torque from input, momentum carries, release lets it settle
    const turn = inp.steer;
    if (Math.abs(turn) > 0.1) {
      a.spinRate += turn * 26 * dt;
      a.spinRate = clamp(a.spinRate, -MAX_SPIN, MAX_SPIN);
    } else {
      a.spinRate *= Math.exp(-1.6 * dt);
      // settle toward the nearest half turn once the spin has slowed
      if (Math.abs(a.spinRate) < 3.2) {
        // the nearest half turn that lines the skis up with the travel
        const travel = yawOf(this.vel.x, this.vel.z);
        const rel = a.bodyYaw0 + a.spin - travel;
        const target = a.spin - (rel - Math.round(rel / Math.PI) * Math.PI);
        a.spinRate += (target - a.spin) * 14 * dt;
        a.spinRate *= Math.exp(-3 * dt);
      }
    }
    if (a.grab >= 0) a.spinRate *= Math.exp(-0.25 * dt);
    a.spin += a.spinRate * dt;

    // flips: down for a backflip, up for a frontflip
    const fl = inp.flip;
    if (Math.abs(fl) > 0.1) {
      a.flipRate += fl * 17 * dt;
      a.flipRate = clamp(a.flipRate, -MAX_FLIP, MAX_FLIP);
    } else {
      a.flipRate *= Math.exp(-1.2 * dt);
      if (Math.abs(a.flipRate) < 2.6) {
        const target = Math.round(a.flip / TAU) * TAU;
        a.flipRate += (target - a.flip) * 10 * dt;
        a.flipRate *= Math.exp(-2.5 * dt);
      }
    }
    a.flip += a.flipRate * dt;
    // an off-axis lean appears when spin and flip are mixed
    const corky = clamp(Math.abs(a.spinRate) / MAX_SPIN, 0, 1) * clamp(Math.abs(a.flipRate) / MAX_FLIP, 0, 1);
    a.tilt = lerp(a.tilt, corky * 0.6 * sign(a.spinRate * a.flipRate || 1), 1 - Math.exp(-4 * dt));

    // grabs
    const g = inp.grab;
    if (g >= 0 && a.t > 0.06) {
      if (a.grab !== g) {
        // switching straight from one grab to another keeps the first
        if (a.grab >= 0 && a.grabT > 0.12) a.grabs.push(this.grabEntry(a));
        a.grab = g;
        a.grabT = 0;
      }
      a.grabT += dt;
      a.grabAmt = Math.min(1, a.grabAmt + dt / 0.16);
      // hold it longer and the grab gets tweaked out
      a.tweak = lerp(a.tweak, a.grabT > TWEAK_T * 0.6 ? 1 : 0, 1 - Math.exp(-4 * dt));
    } else {
      a.tweak = lerp(a.tweak, 0, 1 - Math.exp(-8 * dt));
      if (a.grab >= 0 && a.grabT > 0.12) a.grabs.push(this.grabEntry(a));
      if (a.grabAmt <= 0) a.grab = -1;
      a.grabAmt = Math.max(0, a.grabAmt - dt / 0.14);
      if (a.grabAmt <= 0 && a.grab >= 0 && a.grabT <= 0.12) a.grab = -1;
      if (a.grabAmt <= 0) a.grab = -1;
      a.grabT = a.grab >= 0 ? a.grabT : 0;
    }
    this.updateLean(0, dt);
    this.compress *= Math.exp(-4 * dt);
    this.integrateAir(inp, dt);
  }

  grabEntry(a) {
    const q = { type: a.grab, t: a.grabT, tweak: a.grabT >= TWEAK_T };
    a.grabT = 0;
    return q;
  }

  // butters: pressed onto the nose or tail, the stick spins the body around
  // that end. It settles on the nearest half turn; let go of the press while
  // sideways and the downhill edge catches. Returns true if it crashed.
  tickButter(turn, pressT, spd, dt) {
    const pressing = Math.abs(this.press) > 0.6 && spd > 1.2;
    if (pressing && Math.abs(turn) > 0.25) {
      this.butterRate = lerp(this.butterRate, turn * BUTTER_RATE, 1 - Math.exp(-7 * dt));
    } else {
      const target = Math.round(this.butter / Math.PI) * Math.PI;
      // without the press the skis snap round faster, or catch
      const k = pressing ? 9 : 16;
      this.butterRate = lerp(this.butterRate, (target - this.butter) * k, 1 - Math.exp(-12 * dt));
    }
    this.butter += this.butterRate * dt;
    this.butterPeak = Math.max(this.butterPeak, Math.abs(this.butter));
    const off = Math.abs(this.butter - Math.round(this.butter / Math.PI) * Math.PI);
    if (!pressing && pressT === 0 && off > 0.7 && spd > 3) {
      this.butter = 0;
      this.butterRate = 0;
      this.butterPeak = 0;
      this.doCrash('butter', 'Caught an edge');
      return true;
    }
    // settled on a half turn: fold it into the stance and report it
    if (Math.abs(this.butterRate) < 0.4 && off < 0.06 && this.butterPeak > 0.4) {
      const halves = Math.round(this.butter / Math.PI);
      if (halves % 2) this.sw = !this.sw;
      if (halves !== 0) this.emit('butter', { deg: Math.abs(halves) * 180, nose: this.press > 0 });
      this.butter = 0;
      this.butterRate = 0;
      this.butterPeak = 0;
    }
    return false;
  }

  integrateAir(inp, dt) {
    const c = this.course;
    const p = this.pos;
    const spd = this.speed;
    const cd = this.air && this.air.grab >= 0 ? 1.25 : 1;
    const dk = DRAG * cd * spd;
    this.vel.x -= this.vel.x * dk * dt;
    this.vel.z -= this.vel.z * dk * dt;
    this.vel.y -= (G + this.vel.y * dk) * dt;
    const nx = p.x + this.vel.x * dt;
    const ny = p.y + this.vel.y * dt;
    const nz = p.z + this.vel.z * dt;
    const gh = c.H(nx, nz);
    p.x = nx;
    p.z = nz;
    if (this.air) this.air.maxH = Math.max(this.air.maxH, ny - gh);
    if (ny <= gh && this.vel.y <= 0.5) {
      p.y = gh;
      this.land();
      return;
    }
    p.y = Math.max(ny, gh);
    this.checkProps();
    if (this.mode === 'air' && this.vel.y < 1.5) this.tryRail(inp);
  }

  land() {
    const c = this.course;
    const a = this.air;
    const n = c.normal(this.pos.x, this.pos.z);
    const into = Math.max(0, -dot(this.vel, n));
    // remove the normal component
    const vn = dot(this.vel, n);
    this.vel.x -= n.x * vn;
    this.vel.y -= n.y * vn;
    this.vel.z -= n.z * vn;

    const travel = yawOf(this.vel.x, this.vel.z);
    const body = a.bodyYaw0 + a.spin;
    const spd = Math.hypot(this.vel.x, this.vel.z);
    const yawErr = spd > 1.5 ? snapErr(wrapPI(body - travel), Math.PI) : 0;
    const flipErr = snapErr(a.flip, TAU);
    const stillGrab = a.grab >= 0 && a.grabAmt > 0.6;
    if (a.grab >= 0 && a.grabT > 0.12) a.grabs.push(this.grabEntry(a));

    const yawD = yawErr / DEG;
    const flipD = flipErr / DEG;
    let quality = 'clean';
    let crash = null;
    if (flipD > 70) crash = ['flip', a.flipRate > 0 ? 'Over-rotated' : 'Under-rotated'];
    else if (yawD > 58) crash = ['spin', 'Landed sideways'];
    else if (into > 14.5) crash = ['impact', 'Flat landing'];
    else if (stillGrab && a.t > 0.3 && into > 3) crash = ['grab', 'Still holding the grab'];
    else if (yawD > 26 || flipD > 34 || into > 10.5) quality = 'sketchy';
    else if (yawD < 10 && flipD < 15 && into < 7.2) quality = 'perfect';

    // body facing after the landing sets switch or regular
    const facing = wrapPI(body - travel);
    const sw = Math.abs(facing) > Math.PI / 2;

    const air = {
      time: a.t,
      spin: a.spin,
      flip: a.flip,
      grabs: a.grabs.slice(),
      height: a.maxH,
      fromRail: a.fromRail,
      sw0: a.sw0,
      sw1: sw,
      popped: a.popped,
      quality,
      impact: into,
      yawErr: yawD,
      flipErr: flipD,
      tilt: a.tilt,
      ollie: a.ollie,
      butter: a.butter,
      spinOnDir: a.spinOnDir,
      board: this.board,
    };
    if (crash) {
      this.mode = 'ground';
      this.air = null;
      this.emit('land', { air, crash: true });
      this.doCrash(crash[0], crash[1], air);
      return;
    }
    // the legs and the snow take some speed
    const keep = quality === 'sketchy' ? 0.82 : quality === 'perfect' ? 0.99 : 0.95;
    const k = keep - Math.min(0.15, into * 0.006);
    this.vel.x *= k;
    this.vel.y *= k;
    this.vel.z *= k;
    // the skis line up with the travel on contact
    this.heading = travel;
    this.sw = sw;
    this.butter = 0;
    this.butterRate = 0;
    this.butterPeak = 0;
    this.mode = 'ground';
    this.air = null;
    this.groundT = 0;
    if (a.t > 0.35) {
      this.endPress();
      this.press = 0;
    }
    this.compress = clamp(this.compress + 0.25 + into * 0.06, 0, 1);
    this.landFx = 0.4;
    this.emit('land', { air, crash: false, impact: into, quality });
  }

  // --- rails ----------------------------------------------------------------

  tryRail(inp) {
    if (this.railCD > 0) return false;
    const c = this.course;
    const p = this.pos;
    const s = -p.z;
    for (let ri = 0; ri < c.rails.length; ri++) {
      const r = c.rails[ri];
      if (s < r.s0 - 3 || s > r.s1 + 3) continue;
      if (this.lastRail === ri && this.railCD > 0) continue;
      for (const g of r.segs) {
        // closest point in the horizontal plane
        const hx = g.b.x - g.a.x;
        const hz = g.b.z - g.a.z;
        const hl2 = hx * hx + hz * hz;
        let t = ((p.x - g.a.x) * hx + (p.z - g.a.z) * hz) / hl2;
        if (t < 0 || t > 1) continue;
        const qx = g.a.x + hx * t;
        const qz = g.a.z + hz * t;
        const qy = g.a.y + (g.b.y - g.a.y) * t;
        const lat = Math.hypot(p.x - qx, p.z - qz);
        if (lat > r.halfW + 0.2) continue;
        const dy = p.y - qy;
        if (dy < -0.3 || dy > 0.32) continue;
        const along = dot(this.vel, g.d);
        if (along < 1.5) continue;
        this.lockRail(ri, g.s0 + t * g.L, along);
        return true;
      }
    }
    return false;
  }

  lockRail(ri, d, along) {
    const c = this.course;
    const r = c.rails[ri];
    const P = c.railPoint(r, d);
    const railYaw = yawOf(P.seg.d.x, P.seg.d.z);
    const body = this.bodyYaw();
    const rel = wrapPI(body - railYaw);
    const q = Math.round(rel / (Math.PI / 2));
    const stance = ((q % 4) + 4) % 4; // 0 forward, 1 slide right, 2 switch, 3 slide left
    const err = Math.abs(rel - q * (Math.PI / 2));
    const wasAir = this.mode === 'air';
    const spinOn = wasAir ? this.air.spin : 0;
    const grabs = wasAir ? this.air.grabs : [];
    this.mode = 'rail';
    this.air = null;
    this.rail = {
      ri,
      d,
      v: along,
      stance,
      bodyYaw: railYaw + q * (Math.PI / 2),
      bal: clamp(wrapPI(rel - q * (Math.PI / 2)) * 1.2, -0.5, 0.5),
      balV: 0,
      t: 0,
      dist: 0,
      wob: Math.random() * 100,
      err,
      spinOn,
      press: 0,
      pressD: 0,
    };
    this.butter = 0;
    this.butterRate = 0;
    this.butterPeak = 0;
    this.lastRail = ri;
    this.compress = clamp(this.compress + 0.3, 0, 1);
    this.charge = 0;
    this.emit('railOn', { kind: r.kind, stance, spinOn, fromAir: wasAir, grabs });
    this.placeOnRail();
  }

  placeOnRail() {
    const c = this.course;
    const r = c.rails[this.rail.ri];
    const P = c.railPoint(r, this.rail.d);
    this.pos.x = P.x;
    this.pos.y = P.y + (r.kind === 'box' ? 0.0 : 0.0);
    this.pos.z = P.z;
    const d = P.seg.d;
    this.vel = { x: d.x * this.rail.v, y: d.y * this.rail.v, z: d.z * this.rail.v };
    this.rail.seg = P.seg;
    this.rail.yaw = yawOf(d.x, d.z);
  }

  tickRail(inp, dt) {
    const c = this.course;
    const R = this.rail;
    const r = c.rails[R.ri];
    R.t += dt;
    const g = R.seg || c.railPoint(r, R.d).seg;
    const sliding = R.stance === 1 || R.stance === 3;
    const mu = { box: 0.07, wide: 0.075, log: 0.12, tube: 0.06 }[r.kind] ?? 0.05;
    let a = -G * g.d.y - mu * G * Math.sqrt(Math.max(0, 1 - g.d.y * g.d.y)) * (sliding ? 1.25 : 1);
    a -= DRAG * R.v * R.v;
    R.v += a * dt;
    R.d += R.v * dt;
    R.dist += Math.abs(R.v * dt);

    // balance: an inverted pendulum, nudged by the bar's chatter
    R.wob += dt;
    const chatter = Math.sin(R.wob * 7.3) * 0.6 + Math.sin(R.wob * 3.1 + 1.7) * 0.8 + Math.sin(R.wob * 13.7) * 0.3;
    const unstable = ({ rail: 1.25, log: 1.35, tube: 1.05, wide: 0.62 }[r.kind] ?? 0.85) * (1 + R.err * 1.5);
    const steer = inp.steer;
    R.balV += (R.bal * 3.2 * unstable + chatter * 0.9 * unstable - steer * 6.2 - R.balV * 1.8) * dt;
    R.bal += R.balV * dt;
    this.lean = lerp(this.lean, -R.bal * 0.8, 1 - Math.exp(-10 * dt));
    this.compress *= Math.exp(-4 * dt);
    // nose and tail presses on the bar: harder to balance, worth more
    const pT = inp.grab === 2 ? -1 : inp.grab === 3 ? 1 : 0;
    R.press = lerp(R.press, pT, 1 - Math.exp(-9 * dt));
    if (Math.abs(R.press) > 0.6) {
      R.pressD += Math.abs(R.v * dt) * sign(R.press);
      R.balV += chatter * 0.35 * unstable * dt;
    }

    if (Math.abs(R.bal) >= 1) {
      this.leaveRail(false);
      this.doCrash('rail', 'Lost balance on the ' + ({ box: 'box', log: 'log', tube: 'tube', wide: 'ledge' }[r.kind] || 'rail'));
      return;
    }
    // pop off the bar
    if (inp.jump) {
      this.charge = Math.min(1, this.charge + dt / 0.25);
      this.chargeSpin = lerp(this.chargeSpin, steer, 1 - Math.exp(-6 * dt));
    }
    if (!inp.jump && this.jumpHeld) {
      this.leaveRail(true);
      this.jumpHeld = false;
      return;
    }
    this.jumpHeld = inp.jump;

    if (R.d >= r.len) {
      this.leaveRail(false);
      return;
    }
    if (R.v < 0.6) {
      this.leaveRail(false);
      this.vel.x += Math.cos(R.yaw) * 1.2 * sign(R.bal || 1);
      return;
    }
    this.placeOnRail();
  }

  leaveRail(popped) {
    const R = this.rail;
    const r = this.course.rails[R.ri];
    // a press held for most of the slide names it
    const press = Math.abs(R.pressD) > R.dist * 0.5 ? (R.pressD > 0 ? 'nose' : 'tail') : null;
    this.emit('railOff', { kind: r.kind, stance: R.stance, dist: R.dist, time: R.t, spinOn: R.spinOn, bal: R.bal, press, board: this.board });
    const bodyYaw = R.bodyYaw;
    this.mode = 'air';
    this.rail = null;
    this.railCD = 0.35;
    this.pos.y += 0.04;
    if (popped) this.vel.y += 2.6 + this.charge * 1.4;
    else this.vel.y += 0.4;
    this.air = {
      t: 0,
      bodyYaw0: bodyYaw,
      spin: 0,
      spinRate: this.chargeSpin * MAX_SPIN * 0.6,
      flip: 0,
      flipRate: 0,
      grab: -1,
      grabAmt: 0,
      grabs: [],
      grabT: 0,
      startY: this.pos.y,
      maxH: 0,
      fromRail: true,
      sw0: false,
      popped,
      tilt: 0,
      ollie: null,
      butter: false,
      tweak: 0,
      // spinning out the opposite way to the spin on is a pretzel
      spinOnDir: Math.abs(R.spinOn) > 2.2 ? sign(R.spinOn) : 0,
    };
    this.charge = 0;
    this.chargeSpin = 0;
    // the travel-relative facing decides whether a sideways slide needs to
    // come back around before the snow
  }

  // --- collisions, crashes, respawn -------------------------------------------

  checkProps() {
    if (this.checkRailHit()) return;
    const c = this.course;
    const p = this.pos;
    for (const { o, kind } of c.propsNear(p.z)) {
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const rr = o.radius + 0.3;
      if (dx * dx + dz * dz > rr * rr) continue;
      if (kind === 'tree' && p.y < o.y + 7 * o.s) {
        return this.doCrash('tree', 'Hit a tree');
      }
      if (kind === 'rock' && p.y < o.y + 0.8 * o.s) {
        return this.doCrash('rock', 'Hit a rock');
      }
    }
  }

  // running into a rail, box or log below its top (not riding onto it) is a
  // slam: the body hits the bar and goes over it
  checkRailHit() {
    if (this.railCD > 0 || this.speed < 3) return false;
    const c = this.course;
    const p = this.pos;
    const s = -p.z;
    for (const r of c.rails) {
      if (s < r.s0 - 1 || s > r.s1 + 1) continue;
      for (const g of r.segs) {
        const hx = g.b.x - g.a.x;
        const hz = g.b.z - g.a.z;
        const t = ((p.x - g.a.x) * hx + (p.z - g.a.z) * hz) / (hx * hx + hz * hz);
        if (t < 0 || t > 1) continue;
        const qx = g.a.x + hx * t;
        const qz = g.a.z + hz * t;
        const qy = g.a.y + (g.b.y - g.a.y) * t;
        if (Math.hypot(p.x - qx, p.z - qz) > r.halfW + 0.1) continue;
        const above = qy - p.y;
        if (above > 0.34 && above < 1.3) {
          this.doCrash('rail', r.kind === 'log' ? 'Hit the log' : 'Slammed the rail');
          return true;
        }
      }
    }
    return false;
  }

  doCrash(kind, reason, air = null) {
    if (this.mode === 'crash') return;
    this.mode = 'crash';
    this.press = 0;
    this.pressDist = 0;
    this.butter = 0;
    this.butterRate = 0;
    this.butterPeak = 0;
    this.crash = { kind, reason, t: 0, vel: { ...this.vel } };
    this.air = null;
    this.rail = null;
    this.emit('crash', { kind, reason, speed: this.speed, air });
  }

  tickCrash(inp, dt) {
    const C = this.crash;
    C.t += dt;
    // a crude body for when no ragdoll is attached (tests); the renderer's
    // ragdoll overrides pos while it runs
    if (!this.ragdollDriven) {
      C.vel.y -= G * dt;
      this.pos.x += C.vel.x * dt;
      this.pos.y += C.vel.y * dt;
      this.pos.z += C.vel.z * dt;
      const gh = this.course.H(this.pos.x, this.pos.z);
      if (this.pos.y < gh) {
        this.pos.y = gh;
        C.vel.x *= 0.96;
        C.vel.z *= 0.96;
        C.vel.y = 0;
      }
    }
    // the speedometer (and anything reading the velocity) follows the
    // sliding body, not the speed at the moment of the crash
    if (this.ragdollDriven && dt > 0) {
      if (C.last) {
        const k = Math.min(1, dt * 6);
        const vx = (this.pos.x - C.last.x) / dt;
        const vy = (this.pos.y - C.last.y) / dt;
        const vz = (this.pos.z - C.last.z) / dt;
        if (vx * vx + vy * vy + vz * vz < 80 * 80) {
          this.vel = { x: this.vel.x + (vx - this.vel.x) * k, y: this.vel.y + (vy - this.vel.y) * k, z: this.vel.z + (vz - this.vel.z) * k };
        }
      }
      C.last = { x: this.pos.x, y: this.pos.y, z: this.pos.z };
    }
    if (C.t > 3.2 || (C.t > 1.0 && inp.jumpPressed)) this.respawn();
  }

  trackSafe(dt, n) {
    this.safeT += dt;
    if (this.safeT < 0.25) return;
    this.safeT = 0;
    const c = this.course;
    const flat = Math.abs(c.H(this.pos.x, this.pos.z) - c.terrain(this.pos.x, this.pos.z)) < 0.05;
    if (!flat || n.y < 0.9 || this.speed < 4) return;
    const v = this.pos.x - c.centerX(this.s);
    if (Math.abs(v) > c.halfWidth - 4) return;
    this.safe.push({ s: this.s, v, speed: this.speed, t: this.time });
    if (this.safe.length > 60) this.safe.shift();
  }

  respawn() {
    const now = this.time;
    let pick = null;
    for (let i = this.safe.length - 1; i >= 0; i--) {
      if (now - this.safe[i].t > 2.5) {
        pick = this.safe[i];
        break;
      }
    }
    if (!pick) pick = this.safe[0] || { s: Math.max(4, this.s - 30), v: 0, speed: 8 };
    // pull back to a clear spot that is not in front of a feature lip
    let s = pick.s;
    let v = pick.v;
    for (let k = 0; k < 40 && !this.course.clearOfFeatures(s, v, 2); k++) s -= 4;
    const t = this.time;
    const safe = this.safe.filter((q) => q.s < s);
    this.reset(Math.max(4, s), v, Math.max(8, Math.min(14, pick.speed * 0.8)), true);
    this.safe = safe;
    this.time = t;
    this.railCD = 0.5;
    this.emit('respawn');
  }
}
