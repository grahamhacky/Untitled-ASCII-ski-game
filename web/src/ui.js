// DOM interface: loading, title and course select, HUD, pause, settings,
// controls and results. Every view can be driven by mouse, keyboard or pad.

import { COURSES } from './course.js';
import { OUTFITS } from './rider.js';
import { GRABS } from './skier.js';

const $ = (sel, root = document) => root.querySelector(sel);
const h = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};
const fmt = (n) => Math.round(n).toLocaleString('en-US');

// controller button labels per family, keyed by the standard-mapping role
const PAD_LABELS = {
  xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', start: 'Menu', select: 'View', ls: 'L', rs: 'R', r3: 'R3' },
  ps: { a: '\u2715', b: '\u25CB', x: '\u25A1', y: '\u25B3', lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', start: 'Options', select: 'Create', ls: 'L', rs: 'R', r3: 'R3' },
  nintendo: { a: 'B', b: 'A', x: 'Y', y: 'X', lb: 'L', rb: 'R', lt: 'ZL', rt: 'ZR', start: '+', select: '\u2212', ls: 'L', rs: 'R', r3: 'R3' },
};
let padStyle = 'xbox';
const FACE = new Set(['a', 'b', 'x', 'y']);
// a controller button chip; its label follows the connected controller
export const pb = (role) => `<span class="pb${FACE.has(role) ? ' face f-' + role : ''}${role === 'ls' || role === 'rs' ? ' stick' : ''}" data-b="${role}">${PAD_LABELS[padStyle][role]}</span>`;
const kb = (k) => `<span class="kbd">${k}</span>`;
const fmtTime = (t) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};

export class UI {
  constructor(audio) {
    this.audio = audio;
    this.root = document.body;
    this.focus = null; // {items, index}
    this.views = [];
    this.buildHud();
  }

  // show controller or keyboard prompts everywhere, with the right labels
  setDevice(pad, style) {
    padStyle = PAD_LABELS[style] ? style : 'xbox';
    document.body.classList.toggle('pad', !!pad);
    document.body.dataset.pad = padStyle;
    for (const e of document.querySelectorAll('.pb[data-b]')) e.textContent = PAD_LABELS[padStyle][e.dataset.b];
  }

  // --- loading ---------------------------------------------------------------
  loading(p, stage) {
    let el = $('#loading');
    if (!el) {
      el = h(`<div id="loading"><div class="mark">SENJE</div><div class="bar"><i></i></div><div class="stage label"></div></div>`);
      this.root.appendChild(el);
    }
    el.classList.remove('fade', 'hidden');
    $('.bar i', el).style.width = `${Math.round(p * 100)}%`;
    $('.stage', el).textContent = stage;
  }

  loaded() {
    const el = $('#loading');
    if (!el) return;
    el.classList.add('fade');
    setTimeout(() => el.classList.add('hidden'), 650);
  }

  // --- generic focus handling for keyboard and pad --------------------------------
  setFocus(items, index = 0) {
    this.focus = items.length ? { items, index } : null;
    this.paintFocus();
  }

  paintFocus() {
    if (!this.focus) return;
    this.focus.items.forEach((it, i) => it.el.classList.toggle('focus', i === this.focus.index));
  }

  nav(n) {
    const f = this.focus;
    if (!f) return false;
    let used = false;
    if (n.down) {
      f.index = (f.index + 1) % f.items.length;
      used = true;
    }
    if (n.up) {
      f.index = (f.index - 1 + f.items.length) % f.items.length;
      used = true;
    }
    const it = f.items[f.index];
    if (n.left && it.left) {
      it.left();
      used = true;
    }
    if (n.right && it.right) {
      it.right();
      used = true;
    }
    if (n.confirm && it.activate) {
      it.activate();
      used = true;
    }
    if (used) {
      this.audio.tick();
      this.paintFocus();
    }
    return used;
  }

  closeViews() {
    for (const v of this.views) v.remove();
    this.views = [];
    this.focus = null;
  }

  // --- title -------------------------------------------------------------------
  title(sel, bests, on) {
    this.closeViews();
    const el = h(`
      <div id="title">
        <div class="col">
          <h1 class="wordmark">SENJE</h1>
          <div class="wordmark-sub"><i></i><span>FREESTYLE</span></div>
          <div class="courses"></div>
          <div class="actions">
            <button class="btn primary" data-a="ride">Drop in</button>
            <button class="btn" data-a="settings">Settings</button>
            <button class="btn" data-a="controls">Controls</button>
          </div>
          <div class="hint-line k-only"><kbd>↑</kbd><kbd>↓</kbd> choose a course &nbsp; <kbd>Enter</kbd> drop in</div>
          <div class="hint-line p-only">${pb('ls')} choose a course &nbsp; ${pb('a')} select &nbsp; ${pb('b')} back</div>
        </div>
        <div></div>
      </div>`);
    const list = $('.courses', el);
    COURSES.forEach((c, i) => {
      const best = bests[c.id] || 0;
      const row = h(`
        <div class="course${i === sel ? ' sel' : ''}">
          <span class="idx">0${i + 1}</span>
          <span class="name">${c.name}</span>
          <span class="best num">${best ? fmt(best) : '—'}</span>
          <div class="meta">
            <span class="diff">${[1, 2, 3].map((d) => `<b class="${d <= c.difficulty ? 'on' : ''}"></b>`).join('')}</span>
            <span>${c.sub}</span>
          </div>
        </div>`);
      row.addEventListener('click', () => {
        if (i === this.titleSel) on.ride();
        else on.select(i);
      });
      list.appendChild(row);
    });
    this.titleSel = sel;
    el.querySelectorAll('[data-a]').forEach((b) =>
      b.addEventListener('click', () => {
        this.audio.tick();
        on[b.dataset.a]();
      })
    );
    this.root.appendChild(el);
    this.views.push(el);
    this.titleEl = el;
    this.titleOn = on;
    this.focus = null;
  }

  titleSelect(i) {
    this.titleSel = i;
    if (!this.titleEl) return;
    this.titleEl.querySelectorAll('.course').forEach((r, k) => r.classList.toggle('sel', k === i));
  }

  titleNav(n) {
    if (!this.titleEl || this.focus) return;
    const N = COURSES.length;
    if (n.down) this.titleOn.select((this.titleSel + 1) % N);
    if (n.up) this.titleOn.select((this.titleSel - 1 + N) % N);
    if (n.confirm) this.titleOn.ride();
  }

  // --- settings ------------------------------------------------------------------
  settings(s, onChange, onClose) {
    const el = h(`
      <div class="overlay"><div class="panel">
        <div class="label">Settings</div>
        <h2>Ride setup</h2>
        <div class="rows"></div>
        <div class="note">Graphics changes rebuild the mountain, which takes a moment. Your best scores are kept on this device.</div>
        <div class="actions"><button class="btn primary" data-a="close">Done</button></div>
      </div></div>`);
    const rows = $('.rows', el);
    const items = [];
    const seg = (label, key, opts) => {
      const r = h(`<div class="row"><div class="k">${label}</div><div><div class="seg"></div></div></div>`);
      const sg = $('.seg', r);
      const paint = () => sg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', opts[i][0] === s[key]));
      opts.forEach(([v, name]) => {
        const b = h(`<button>${name}</button>`);
        b.addEventListener('click', () => {
          s[key] = v;
          paint();
          onChange(key, v);
          this.audio.tick();
        });
        sg.appendChild(b);
      });
      paint();
      rows.appendChild(r);
      const step = (d) => {
        const i = opts.findIndex((o) => o[0] === s[key]);
        const j = Math.max(0, Math.min(opts.length - 1, i + d));
        if (j !== i) {
          s[key] = opts[j][0];
          paint();
          onChange(key, s[key]);
        }
      };
      items.push({ el: r, left: () => step(-1), right: () => step(1) });
    };
    seg('Graphics', 'quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']]);
    // outfit swatches
    {
      const r = h(`<div class="row"><div class="k">Outfit</div><div class="swatches"></div></div>`);
      const sw = $('.swatches', r);
      const paint = () => sw.querySelectorAll('.swatch').forEach((b, i) => b.classList.toggle('on', i === s.outfit));
      OUTFITS.forEach((o, i) => {
        const hex = '#' + o.jacket.toString(16).padStart(6, '0');
        const hex2 = '#' + o.pants.toString(16).padStart(6, '0');
        const b = h(`<button class="swatch" title="${o.name}"><i style="background:linear-gradient(180deg, ${hex} 0 58%, ${hex2} 58% 100%)"></i></button>`);
        b.addEventListener('click', () => {
          s.outfit = i;
          paint();
          onChange('outfit', i);
          this.audio.tick();
        });
        sw.appendChild(b);
      });
      paint();
      rows.appendChild(r);
      items.push({
        el: r,
        left: () => {
          s.outfit = (s.outfit + OUTFITS.length - 1) % OUTFITS.length;
          paint();
          onChange('outfit', s.outfit);
        },
        right: () => {
          s.outfit = (s.outfit + 1) % OUTFITS.length;
          paint();
          onChange('outfit', s.outfit);
        },
      });
    }
    seg('Camera', 'camera', [[0.85, 'Close'], [1, 'Normal'], [1.25, 'Wide']]);
    seg('Flip controls', 'invert', [[false, 'S = Backflip'], [true, 'W = Backflip']]);
    seg('Controller rumble', 'rumble', [[true, 'On'], [false, 'Off']]);
    seg('Frame counter', 'fps', [[false, 'Off'], [true, 'On']]);
    {
      const r = h(`<div class="row"><div class="k">Volume</div><div><input type="range" min="0" max="1" step="0.05"></div></div>`);
      const inp = $('input', r);
      inp.value = s.volume;
      inp.addEventListener('input', () => {
        s.volume = +inp.value;
        onChange('volume', s.volume);
      });
      rows.appendChild(r);
      items.push({
        el: r,
        left: () => {
          s.volume = Math.max(0, +(s.volume - 0.1).toFixed(2));
          inp.value = s.volume;
          onChange('volume', s.volume);
        },
        right: () => {
          s.volume = Math.min(1, +(s.volume + 0.1).toFixed(2));
          inp.value = s.volume;
          onChange('volume', s.volume);
        },
      });
    }
    const close = () => {
      el.remove();
      this.views = this.views.filter((v) => v !== el);
      this.focus = this.prevFocus || null;
      this.paintFocus();
      onClose();
    };
    const done = $('[data-a="close"]', el);
    done.addEventListener('click', close);
    items.push({ el: done, activate: close });
    el.addEventListener('click', (e) => e.target === el && close());
    this.root.appendChild(el);
    this.views.push(el);
    this.prevFocus = this.focus;
    this.setFocus(items, 0);
    this.closeTop = close;
  }

  controls(onClose) {
    const pad = kb;
    const rows = [
      ['Steer / spin', `${pad('A')} ${pad('D')}`, `${pb('ls')} left / right`],
      ['Tuck / frontflip', `${pad('W')}`, `${pb('ls')} up`],
      ['Brake / backflip', `${pad('S')}`, `${pb('ls')} down`],
      ['Crouch and pop', `hold ${pad('Space')}`, `hold ${pb('a')}`],
      ['Pre-wind a spin', `${pad('Space')} + ${pad('A')}/${pad('D')}`, `${pb('a')} + ${pb('ls')}`],
      [`${GRABS[0]} grab`, `${pad('J')} or ${pad('Shift')}`, pb('x')],
      [`${GRABS[1]} grab`, pad('K'), pb('y')],
      [`${GRABS[2]} grab`, pad('L'), pb('b')],
      [`${GRABS[3]} grab`, pad('I'), `${pb('lb')} or ${pb('lt')}`],
      [`${GRABS[4]}`, pad('U'), `${pb('rb')} or ${pb('rt')}`],
      ['Balance on rails', `${pad('A')} ${pad('D')}`, `${pb('ls')} left / right`],
      ['Look around', '', `${pb('rs')}`],
      ['Change camera', pad('C'), pb('r3')],
      ['Restart run', pad('R'), pb('select')],
      ['Pause', pad('Esc'), pb('start')],
      ['Fullscreen', pad('F'), ''],
    ];
    const el = h(`
      <div class="overlay"><div class="panel">
        <div class="label">Controls</div>
        <h2>How to ride</h2>
        <div class="controls-grid">${rows
          .map(([a, k, p]) => `<div class="ctl"><span>${a}</span><span class="keys">${k ? `<span class="k-only">${k}</span>` : ''}${p ? `<span class="p-only">${p}</span>` : '<span class="p-only dim">keyboard</span>'}</span></div>`)
          .join('')}</div>
        <div class="note"><span class="k-only">Hold Space</span><span class="p-only">Hold ${pb('a')}</span> to load up and release at the lip for more height. Spins and flips keep their momentum: let go early to settle the rotation before you land, and release any grab first. Land with your skis pointing along your direction of travel, forwards or switch. On a rail, keep the needle in the middle with <span class="k-only">A and D</span><span class="p-only">the left stick</span>. Tricks you link without stopping build a combo multiplier; a crash loses the combo.</div>
        <div class="actions"><button class="btn primary" data-a="close">Got it</button></div>
      </div></div>`);
    const close = () => {
      el.remove();
      this.views = this.views.filter((v) => v !== el);
      this.focus = this.prevFocus || null;
      this.paintFocus();
      onClose();
    };
    const b = $('[data-a="close"]', el);
    b.addEventListener('click', close);
    el.addEventListener('click', (e) => e.target === el && close());
    this.root.appendChild(el);
    this.views.push(el);
    this.prevFocus = this.focus;
    this.setFocus([{ el: b, activate: close }]);
    this.closeTop = close;
  }

  // a small vertical menu inside a panel
  menu(label, title, buttons, extraHtml = '') {
    const el = h(`
      <div class="overlay"><div class="panel">
        <div class="label">${label}</div>
        <h2>${title}</h2>
        ${extraHtml}
        <div class="actions"></div>
      </div></div>`);
    const act = $('.actions', el);
    const items = [];
    buttons.forEach(([name, fn, primary]) => {
      const b = h(`<button class="btn${primary ? ' primary' : ''}">${name}</button>`);
      b.addEventListener('click', () => {
        this.audio.tick();
        fn();
      });
      act.appendChild(b);
      items.push({ el: b, activate: fn });
    });
    this.root.appendChild(el);
    this.views.push(el);
    this.setFocus(items, 0);
    // buttons sit side by side: left/right also move
    for (const it of items) {
      it.left = () => {
        this.focus.index = (this.focus.index - 1 + items.length) % items.length;
      };
      it.right = () => {
        this.focus.index = (this.focus.index + 1) % items.length;
      };
    }
    return el;
  }

  pause(on) {
    this.closeViews();
    this.menu('Paused', 'Take a breath', [
      ['Resume', on.resume, true],
      ['Restart run', on.restart],
      ['Settings', on.settings],
      ['Controls', on.controls],
      ['Courses', on.quit],
    ]);
  }

  results(r, on) {
    this.closeViews();
    const st = r.stats;
    const html = `
      <div class="results">
        <div class="big num">${fmt(r.score)}${r.newBest ? '<span class="tag">NEW BEST</span>' : ''}</div>
        <div class="label" style="margin-top:12px">Previous best ${r.prevBest ? fmt(r.prevBest) : '—'}</div>
        <div class="stats">
          <div class="stat wide"><div class="label">Best trick</div><div class="v">${st.bestTrick ? `${st.bestTrick.text} <span class="label">${fmt(st.bestTrick.pts)}</span>` : '—'}</div></div>
          <div class="stat"><div class="label">Best combo</div><div class="v num">${fmt(st.bestCombo)}</div></div>
          <div class="stat"><div class="label">Tricks</div><div class="v num">${st.tricks}</div></div>
          <div class="stat"><div class="label">Perfect landings</div><div class="v num">${st.perfect}</div></div>
          <div class="stat"><div class="label">Biggest air</div><div class="v num">${st.bestAir.toFixed(2)} s</div></div>
          <div class="stat"><div class="label">Longest grind</div><div class="v num">${st.longestRail.toFixed(1)} m</div></div>
          <div class="stat"><div class="label">Top speed</div><div class="v num">${Math.round(r.topSpeed * 3.6)} km/h</div></div>
          <div class="stat"><div class="label">Time</div><div class="v num">${fmtTime(r.time)}</div></div>
          <div class="stat"><div class="label">Wipeouts</div><div class="v num">${st.wipeouts}</div></div>
          <div class="stat"><div class="label">Course</div><div class="v">${r.course}</div></div>
        </div>
      </div>`;
    this.menu('Run complete', r.course, [
      ['Ride again', on.again, true],
      ['Next course', on.next],
      ['Courses', on.quit],
    ], html);
  }

  // --- HUD -------------------------------------------------------------------------
  buildHud() {
    const el = h(`
      <div id="hud" class="off">
        <div class="progress"><i></i><b></b></div>
        <div class="tl"><div class="label">Senje freestyle</div><div class="crs"></div><div class="time num"></div></div>
        <div class="tr"><div class="label">Score</div><div class="score num">0</div><div class="best num"></div></div>
        <div class="bl"><div><span class="spd num">0</span><span class="unit">KM/H</span></div><div class="sub num"></div></div>
        <div class="br">
          <div class="k-only"><span class="kbd">Space</span> hold to pop &nbsp; <span class="kbd">A</span><span class="kbd">D</span> spin &nbsp; <span class="kbd">W</span><span class="kbd">S</span> flip</div>
          <div class="k-only"><span class="kbd">J</span><span class="kbd">K</span><span class="kbd">L</span><span class="kbd">I</span><span class="kbd">U</span> grabs &nbsp; <span class="kbd">C</span> camera &nbsp; <span class="kbd">Esc</span> pause</div>
          <div class="p-only">${pb('a')} hold to pop &nbsp; ${pb('ls')} spin and flip &nbsp; ${pb('rs')} look</div>
          <div class="p-only">${pb('x')}${pb('y')}${pb('b')}${pb('lb')}${pb('rb')} grabs &nbsp; ${pb('r3')} camera &nbsp; ${pb('start')} pause</div>
        </div>
        <div class="combo"><div class="pts num"></div><div class="timer"><i></i></div><div class="feed"></div><div class="live"></div></div>
        <div class="banner"></div>
        <div class="balance hidden"><div class="track"><div class="needle"></div></div><div class="label">Balance</div></div>
        <div class="countdown hidden"></div>
        <div class="notice"></div>
        <div class="fps hidden"></div>
      </div>`);
    this.root.appendChild(el);
    this.hud = el;
    this.hudEls = {
      prog: $('.progress i', el),
      progMark: $('.progress b', el),
      crs: $('.crs', el),
      time: $('.time', el),
      score: $('.score', el),
      best: $('.best', el),
      spd: $('.spd', el),
      sub: $('.sub', el),
      hint: $('.br', el),
      pts: $('.combo .pts', el),
      timer: $('.combo .timer', el),
      timerBar: $('.combo .timer i', el),
      feed: $('.feed', el),
      live: $('.live', el),
      banner: $('.banner', el),
      balance: $('.balance', el),
      needle: $('.needle', el),
      count: $('.countdown', el),
      notice: $('.notice', el),
      fps: $('.fps', el),
    };
    this.feedIds = new Map();
    this.lastBanner = null;
    this.hudCache = {};
  }

  showHud(on) {
    this.hud.classList.toggle('off', !on);
  }

  setText(key, el, v) {
    if (this.hudCache[key] !== v) {
      this.hudCache[key] = v;
      el.textContent = v;
    }
  }

  updateHud(g) {
    const E = this.hudEls;
    const sk = g.skier;
    const sc = g.scorer;
    const prog = Math.max(0, Math.min(1, sk.s / g.course.finishS));
    E.prog.style.width = `${prog * 100}%`;
    E.progMark.style.left = `${prog * 100}%`;
    this.setText('crs', E.crs, g.course.def.name);
    this.setText('time', E.time, fmtTime(g.runTime));
    this.setText('score', E.score, fmt(sc.score));
    this.setText('best', E.best, g.best ? `BEST ${fmt(g.best)}` : '');
    this.setText('spd', E.spd, String(Math.round(sk.speed * 3.6)));
    this.setText('sub', E.sub, `${Math.round(sk.s)} / ${Math.round(g.course.finishS)} M   ·   ${sc.stats.tricks} TRICKS`);
    E.hint.classList.toggle('off', g.runTime > 25);

    // combo
    if (sc.chain.length) {
      const m = sc.mult;
      this.setText('pts', E.pts, '');
      E.pts.innerHTML = `${fmt(sc.chainPts)}${m > 1 ? `<span class="mult">× ${m}</span>` : ''}`;
      E.timer.style.visibility = 'visible';
      E.timerBar.style.width = `${(1 - sc.comboT) * 100}%`;
    } else {
      if (this.hudCache.ptsEmpty !== true) {
        E.pts.innerHTML = '';
        this.hudCache.ptsEmpty = true;
      }
      E.timer.style.visibility = 'hidden';
    }
    if (sc.chain.length) this.hudCache.ptsEmpty = false;
    // trick feed
    const live = new Set();
    for (const f of sc.feed) {
      live.add(f.id);
      let el = this.feedIds.get(f.id);
      if (!el) {
        const q = f.quality === 'perfect' ? '<span class="q perfect">PERFECT</span>' : f.quality === 'sketchy' ? '<span class="q sketchy">SKETCHY</span>' : '';
        el = h(`<div class="trick"><span>${f.text}</span><span class="p">+${fmt(f.pts)}</span>${q}</div>`);
        E.feed.appendChild(el);
        this.feedIds.set(f.id, el);
      }
      if (f.t > 2.0) el.classList.add('out');
    }
    for (const [id, el] of this.feedIds) {
      if (!live.has(id)) {
        el.remove();
        this.feedIds.delete(id);
      }
    }
    // live readout while a trick is happening
    let liveText = '';
    if (sk.mode === 'air' && sk.air.t > 0.25) {
      const deg = Math.round((Math.abs(sk.air.spin) * 180) / Math.PI / 10) * 10;
      const fl = (sk.air.flip / (Math.PI * 2)).toFixed(1);
      const parts = [];
      if (deg >= 90) parts.push(`${deg}°`);
      if (Math.abs(sk.air.flip) > 0.8) parts.push(`${fl > 0 ? 'back' : 'front'} ${Math.abs(fl)}`);
      if (sk.air.grab >= 0) parts.push(GRABS[sk.air.grab]);
      liveText = parts.join('  ·  ');
    } else if (sk.mode === 'rail') {
      liveText = `${sc.railLive ? ['50-50', 'Lipslide', 'Switch 50-50', 'Boardslide'][sc.railLive.stance] : ''}  ${sk.rail.dist.toFixed(1)} m`;
    }
    this.setText('live', E.live, liveText);

    // balance
    E.balance.classList.toggle('hidden', sk.mode !== 'rail');
    if (sk.mode === 'rail') E.needle.style.left = `${50 + Math.max(-1, Math.min(1, sk.rail.bal)) * 50}%`;

    // banner
    const b = sc.banner || g.banner;
    if (b !== this.lastBanner) {
      this.lastBanner = b;
      E.banner.innerHTML = b ? `<div class="t ${b.bad ? 'bad' : ''}">${b.text}</div><div class="s">${b.sub || ''}</div>${b.hint ? `<div class="h">${b.hint}</div>` : ''}` : '';
    }

    this.setText('notice', E.notice, g.notice || '');
    E.fps.classList.toggle('hidden', !g.settings.fps);
    if (g.settings.fps) this.setText('fps', E.fps, `${g.fps.toFixed(0)} FPS`);
  }

  countdown(text) {
    const E = this.hudEls;
    if (!text) {
      E.count.classList.add('hidden');
      this.hudCache.count = null;
      return;
    }
    E.count.classList.remove('hidden');
    if (this.hudCache.count !== text) {
      this.hudCache.count = text;
      E.count.textContent = text;
      // restart the animation
      E.count.style.animation = 'none';
      void E.count.offsetWidth;
      E.count.style.animation = '';
    }
  }

  clearFeed() {
    for (const el of this.feedIds.values()) el.remove();
    this.feedIds.clear();
    this.lastBanner = undefined;
  }
}
