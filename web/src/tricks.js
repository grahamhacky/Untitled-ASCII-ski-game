// Trick naming and scoring. The skier reports what happened; this decides what
// it was called, what it was worth and whether the combo survived.

import { grabName } from './gear.js';
import { TAU } from './util.js';

const COMBO_WINDOW = 1.7; // seconds on the snow before a chain is banked

export function spinDegrees(rad, step = 180) {
  const deg = Math.abs(rad) * (180 / Math.PI);
  return Math.round(deg / step) * step;
}

function spinPoints(deg) {
  const n = Math.round(deg / 180);
  if (n <= 0) return 0;
  return 150 * n + 50 * n * (n - 1);
}

// Which way a snowboard spin went. A regular rider faces toward the right of
// the travel, so turning the chest down the hill first (a negative spin) is
// frontside; goofy and switch both mirror that. Riding switch, a frontside
// spin is a cab.
function boardSpinName(air, goofy) {
  const mirrored = !!goofy !== !!(air.sw0 && !air.fromRail);
  const front = (air.spin < 0) !== mirrored;
  if (air.sw0 && !air.fromRail) return front ? 'Cab' : 'Switch Backside';
  return front ? 'Frontside' : 'Backside';
}

function grabList(air, gear) {
  const g = [];
  for (const q of air.grabs) {
    const nm = (q.tweak ? 'Tweaked ' : '') + grabName(gear, q.type);
    if (g[g.length - 1] !== nm) g.push(nm);
  }
  return g;
}

export function nameAir(air, gear = 'ski', goofy = false) {
  const flips = Math.round(Math.abs(air.flip) / TAU);
  const back = air.flip > 0;
  const deg = air.fromRail ? spinDegrees(air.spin, 90) : spinDegrees(air.spin, 180);
  const board = gear === 'board';
  const parts = [];
  const pretzel = air.fromRail && air.spinOnDir && deg >= 180 && Math.sign(air.spin) === -air.spinOnDir;
  if (pretzel) parts.push('Pretzel');
  if (air.ollie && !air.fromRail) parts.push(air.ollie === 'nollie' ? 'Nollie' : 'Ollie');
  else if (air.butter && deg > 0 && !air.fromRail) parts.push('Butter');
  if (board && deg > 0 && !pretzel) {
    const dir = boardSpinName(air, goofy);
    if (dir === 'Cab' || dir === 'Switch Backside') parts.push(dir);
    else if (!(air.sw0 && !air.fromRail)) parts.push(dir);
  } else if (air.sw0 && !air.fromRail) parts.push('Switch');
  let core = '';
  const multi = flips === 2 ? 'Double ' : flips === 3 ? 'Triple ' : flips > 3 ? 'Quad ' : '';
  if (flips > 0 && deg >= 360) {
    core = `${multi}${back ? 'Cork' : 'Misty'} ${deg}`;
  } else if (flips > 0 && deg === 180) {
    core = `${multi}${back ? 'Rodeo' : 'Misty'} 180`;
  } else if (flips > 0) {
    core = `${multi}${back ? 'Backflip' : 'Frontflip'}`;
  } else if (deg > 0) {
    core = `${deg}`;
  }
  if (core) parts.push(core);
  // grabs, merged when the same grab was held twice
  const g = grabList(air, gear);
  if (g.length) parts.push(g.join(' to '));
  else if (!core && !air.ollie) parts.push(air.time > 0.9 ? 'Straight Air' : 'Hop');
  if (air.fromRail && deg > 0) parts.push('Out');
  return parts.join(' ');
}

export function scoreAir(air) {
  const flips = Math.round(Math.abs(air.flip) / TAU);
  const deg = air.fromRail ? spinDegrees(air.spin, 90) : spinDegrees(air.spin, 180);
  let pts = 40 + air.time * 110;
  pts += air.fromRail ? (deg / 90) * 120 : spinPoints(deg);
  pts += flips === 1 ? 700 : flips === 2 ? 1900 : flips >= 3 ? 3600 : 0;
  if (flips > 0 && deg >= 360) pts *= 1.2; // off-axis is harder
  let grabT = 0;
  const kinds = new Set();
  for (const q of air.grabs) {
    grabT += Math.min(2, q.t);
    kinds.add(q.type);
  }
  if (air.grabs.length) pts += 140 * kinds.size + 380 * grabT;
  // combination grabs and tweaks are harder to hold
  for (const q of air.grabs) {
    if (q.type >= 5) pts += 160;
    if (q.tweak) pts += 220;
  }
  if (kinds.size > 1) pts *= 1.15;
  if (air.ollie) pts += 120;
  if (air.butter) pts *= 1.1;
  if (air.fromRail && air.spinOnDir && deg >= 180 && Math.sign(air.spin) === -air.spinOnDir) pts *= 1.3;
  if (air.sw0 && !air.fromRail) pts *= 1.15;
  const mult = air.quality === 'perfect' ? 1.3 : air.quality === 'sketchy' ? 0.55 : 1;
  return Math.round(pts * mult);
}

const STANCE = ['50-50', 'Lipslide', 'Switch 50-50', 'Boardslide'];

export function nameRail(ev) {
  const on = spinDegrees(ev.spinOn || 0, 90);
  const parts = [];
  if (on >= 270) parts.push(`${on} On`);
  if (ev.press && (ev.stance === 0 || ev.stance === 2)) {
    parts.push(`${ev.stance === 2 ? 'Switch ' : ''}${ev.press === 'nose' ? 'Nose' : 'Tail'} Press`);
  } else if (ev.press) {
    parts.push(`${ev.press === 'nose' ? 'Nose' : 'Tail'} ${STANCE[ev.stance]}`);
  } else parts.push(STANCE[ev.stance]);
  if (ev.kind === 'box') parts.push('(Box)');
  if (ev.kind === 'log') parts.push('(Log)');
  if (ev.kind === 'tube') parts.push('(Tube)');
  if (ev.kind === 'wide') parts.push('(Ledge)');
  return parts.join(' ');
}

export function scoreRail(ev) {
  const on = spinDegrees(ev.spinOn || 0, 90);
  let pts = 120 + ev.dist * 48 + (on >= 270 ? on * 1.4 : 0);
  if (ev.stance === 1 || ev.stance === 3) pts *= 1.25;
  if (ev.stance === 2) pts *= 1.15;
  if (ev.press) pts *= 1.3;
  if (ev.kind === 'rail') pts *= 1.2;
  if (ev.kind === 'log') pts *= 1.1;
  if (ev.kind === 'tube') pts *= 1.1;
  if (ev.kind === 'wide') pts *= 0.9;
  return Math.round(pts);
}

export function nameButter(e) {
  return `${e.nose ? 'Nose' : 'Tail'} Butter ${e.deg}`;
}

export function scoreButter(e) {
  const n = Math.round(e.deg / 180);
  return 90 + 160 * n + 60 * n * (n - 1);
}

export class Scorer {
  constructor() {
    this.gear = 'ski';
    this.goofy = false;
    this.reset();
  }

  reset() {
    this.score = 0;
    this.chain = [];
    this.chainPts = 0;
    this.groundT = 0;
    this.feed = []; // recent trick popups {text, pts, quality, t}
    this.stats = { tricks: 0, bestCombo: 0, bestTrick: null, bestAir: 0, longestRail: 0, wipeouts: 0, perfect: 0 };
    this.banner = null;
    this.railLive = null;
  }

  get mult() {
    return Math.min(10, Math.max(1, this.chain.length));
  }

  add(text, pts, quality) {
    this.chain.push({ text, pts });
    this.chainPts += pts;
    this.groundT = 0;
    this.stats.tricks++;
    if (quality === 'perfect') this.stats.perfect++;
    if (!this.stats.bestTrick || pts > this.stats.bestTrick.pts) this.stats.bestTrick = { text, pts };
    this.feed.push({ text, pts, quality, t: 0, id: Math.random() });
    if (this.feed.length > 4) this.feed.shift();
  }

  // feed skier events through here
  onEvent(e) {
    switch (e.type) {
      case 'land': {
        const a = e.air;
        this.stats.bestAir = Math.max(this.stats.bestAir, a.time);
        if (e.crash) return;
        const significant = a.time > 0.55 || a.grabs.length || Math.abs(a.spin) > 2.6 || Math.abs(a.flip) > 3;
        if (!significant && !a.fromRail) return;
        if (!significant && a.fromRail) return;
        this.add(nameAir(a, this.gear, this.goofy), scoreAir(a), a.quality);
        return;
      }
      case 'press': {
        const pts = Math.round(60 + Math.min(e.dist, 30) * 18);
        this.add(`${e.nose ? 'Nose' : 'Tail'} Press`, pts, e.dist > 8 ? 'perfect' : 'clean');
        return;
      }
      case 'butter':
        this.add(nameButter(e), scoreButter(e), e.deg >= 360 ? 'perfect' : 'clean');
        return;
      case 'railOn':
        this.railLive = { kind: e.kind, stance: e.stance, spinOn: e.spinOn };
        this.groundT = 0;
        return;
      case 'railOff': {
        this.railLive = null;
        if (e.dist < 1.2) return;
        this.stats.longestRail = Math.max(this.stats.longestRail, e.dist);
        this.add(nameRail(e), scoreRail(e), Math.abs(e.bal) < 0.3 ? 'perfect' : 'clean');
        return;
      }
      case 'crash':
        this.stats.wipeouts++;
        this.railLive = null;
        if (this.chain.length) {
          this.banner = { text: 'Combo lost', sub: e.reason, t: 0, bad: true };
        } else {
          this.banner = { text: 'Wipeout', sub: e.reason, t: 0, bad: true };
        }
        this.chain = [];
        this.chainPts = 0;
        return;
    }
  }

  update(dt, skier) {
    for (const f of this.feed) f.t += dt;
    this.feed = this.feed.filter((f) => f.t < 2.6);
    if (this.banner) {
      this.banner.t += dt;
      if (this.banner.t > 2.4) this.banner = null;
    }
    // a held press keeps the combo alive
    if (skier.mode === 'ground' && !(Math.abs(skier.press) > 0.6 && skier.pressDist > 0)) this.groundT += dt;
    if (this.chain.length && this.groundT > COMBO_WINDOW && skier.mode === 'ground') this.bank();
  }

  bank() {
    if (!this.chain.length) return 0;
    const total = Math.round(this.chainPts * this.mult);
    this.score += total;
    this.stats.bestCombo = Math.max(this.stats.bestCombo, total);
    if (this.chain.length > 1) this.banner = { text: `${this.chain.length}x Combo`, sub: `+${total.toLocaleString()}`, t: 0, bad: false };
    this.chain = [];
    this.chainPts = 0;
    return total;
  }

  // progress through the combo window, for the HUD
  get comboT() {
    return this.chain.length ? Math.min(1, this.groundT / COMBO_WINDOW) : 0;
  }
}
