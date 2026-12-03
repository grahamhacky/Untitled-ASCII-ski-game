// Procedural audio: wind, the hiss and scrape of the skis, rail grinds,
// landings, crashes and a few interface sounds. No samples are loaded.

import { clamp, lerp } from './util.js';

export class Audio {
  constructor() {
    this.ctx = null;
    this.volume = 0.8;
    this.enabled = true;
  }

  // browsers only allow audio after a user gesture
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    this.master.connect(comp).connect(ctx.destination);

    // shared noise buffer
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.985 * b0 + 0.15 * w; // slightly pink
      d[i] = b0 * 0.6 + w * 0.4;
    }
    this.noise = buf;
    const loop = (filterType, freq, q) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.loopStart = Math.random();
      const f = ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start(0, Math.random() * 1.5);
      return { src, f, g };
    };
    this.wind = loop('bandpass', 500, 0.6);
    this.windHi = loop('highpass', 3000, 0.5);
    this.carve = loop('bandpass', 2400, 0.9);
    this.scrape = loop('bandpass', 900, 1.2);
    this.grind = loop('bandpass', 1900, 7);
    this.grindLow = loop('lowpass', 500, 1);
    // metallic ring for rails
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 1430;
    const og = ctx.createGain();
    og.gain.value = 0;
    osc.connect(og).connect(this.master);
    osc.start();
    this.ring = { osc, g: og };
    const ambient = loop('lowpass', 260, 0.5);
    ambient.g.gain.value = 0.05;
    this.ambient = ambient;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  update(sk, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (param, v, tc = 0.08) => param.setTargetAtTime(v, t, tc);
    const spd = active ? sk.speed : 0;
    const s01 = clamp(spd / 22, 0, 1.3);
    // wind rises with speed and with air time
    const airK = sk.mode === 'air' ? 1.25 : 1;
    set(this.wind.g.gain, active ? s01 * s01 * 0.55 * airK : 0.04);
    set(this.wind.f.frequency, 300 + s01 * 900);
    set(this.windHi.g.gain, active ? s01 * s01 * 0.06 : 0.01);
    const ground = active && sk.mode === 'ground';
    const soft = active ? sk.course.softness(sk.pos.x, sk.pos.z) : 0;
    set(this.carve.g.gain, ground ? clamp(spd / 18, 0, 1) * (0.12 + Math.abs(sk.edge) * 0.25) : 0, 0.05);
    set(this.carve.f.frequency, lerp(2600, 1200, soft) + Math.abs(sk.edge) * 600);
    set(this.scrape.g.gain, ground ? clamp(sk.skid * 0.35 + sk.brake * 0.6, 0, 0.8) * clamp(spd / 10, 0, 1) * (1 - soft * 0.6) : 0, 0.04);
    const railing = active && sk.mode === 'rail';
    const k0 = railing ? sk.course.rails[sk.rail.ri].kind : null;
    const kind = k0 === 'tube' ? 'rail' : k0 === 'wide' ? 'box' : k0;
    set(this.grind.g.gain, railing && kind === 'rail' ? 0.38 : railing && kind === 'box' ? 0.12 : 0, 0.03);
    set(this.grind.f.frequency, kind === 'box' ? 1100 : 1900 + (railing ? sk.rail.v * 20 : 0));
    set(this.grindLow.g.gain, railing ? (kind === 'log' ? 0.5 : kind === 'box' ? 0.35 : 0.1) : 0, 0.03);
    set(this.ring.g.gain, railing && kind === 'rail' ? 0.018 : 0, 0.05);
  }

  // one-shots
  thump(strength) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.18);
    const g = ctx.createGain();
    const v = clamp(strength / 12, 0.1, 1) * 0.9;
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.32);
    this.noiseHit(t, 0.22, 1400, v * 0.6, 'lowpass');
  }

  noiseHit(t, dur, freq, vol, type = 'bandpass') {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  pop() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.noiseHit(t, 0.12, 2600, 0.25);
  }

  railOn(kind) {
    if (!this.ctx) return;
    if (kind === 'tube') kind = 'rail';
    if (kind === 'wide') kind = 'box';
    const t = this.ctx.currentTime;
    if (kind === 'rail') {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = 820;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.08, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 2400;
      f.Q.value = 6;
      o.connect(f).connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.3);
    }
    this.noiseHit(t, 0.1, kind === 'log' ? 300 : 900, 0.4, 'lowpass');
  }

  crash() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.thump(14);
    for (let i = 0; i < 4; i++) this.noiseHit(t + i * 0.13 + Math.random() * 0.05, 0.25, 600 + Math.random() * 500, 0.5 - i * 0.1, 'lowpass');
  }

  chime(good = true) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const notes = good ? [784, 1175] : [392];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + i * 0.08);
      g.gain.linearRampToValueAtTime(0.09, t + i * 0.08 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.6);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.08);
      o.stop(t + i * 0.08 + 0.65);
    });
  }

  tick() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.noiseHit(t, 0.03, 4000, 0.12, 'highpass');
  }
}
