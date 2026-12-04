// DOM interface: loading, course select, HUD, pause, settings, controls and
// results. Every view can be driven by mouse, keyboard or pad.
//
// The look is broadcast sport graphics: condensed display type, slanted chips
// in the accent colour and dark glass panels that sit over the 3D scene.

import { COURSES, Course, RATINGS } from './course.js';
import { grabName, GRAB_NAMES, PALETTE, LENSES, JACKET_STYLES, PANTS_FITS, HEADWEAR, HANDS, GRAPHICS, PRESETS, SKINS, FACES, normalizeLook } from './gear.js';
import { SKIES, WEATHER } from './env.js';

const $ = (sel, root = document) => root.querySelector(sel);

// set by the desktop app's preload script; absent in a browser
const DESKTOP = typeof window !== 'undefined' ? window.senjeDesktop : null;

// trail rating symbol, as on a mountain sign: green circle, blue square,
// black diamond, double black diamond
const RATING_COL = ['', '#25b35a', '#2f6fe8', '#0f1114', '#0f1114'];
function ratingIcon(level, size = 16) {
  const c = RATING_COL[level] || RATING_COL[1];
  // dark symbols get a thin light rim so they read on the dark glass
  const rim = level >= 3 ? ' stroke="rgba(255,255,255,0.85)" stroke-width="1.1"' : '';
  const dia = (x) => `<path d="M${x} 1.5 L${x + 6} 8 L${x} 14.5 L${x - 6} 8 Z" fill="${c}"${rim}/>`;
  let body;
  if (level <= 1) body = `<circle cx="8" cy="8" r="6.5" fill="${c}"/>`;
  else if (level === 2) body = `<rect x="2" y="2" width="12" height="12" fill="${c}"/>`;
  else if (level === 3) body = dia(8);
  else body = dia(7) + dia(17);
  const w = level >= 4 ? 24 : 16;
  return `<svg class="rate" viewBox="0 0 ${w} 16" width="${(size * w) / 16}" height="${size}" aria-label="${RATINGS[level]}">${body}</svg>`;
}
const h = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const pad2 = (n) => String(n).padStart(2, '0');

// controller button labels per family, keyed by the standard-mapping role
const PAD_LABELS = {
  xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', start: 'Menu', select: 'View', ls: 'L', rs: 'R', r3: 'R3' },
  ps: { a: '✕', b: '○', x: '□', y: '△', lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', start: 'Options', select: 'Create', ls: 'L', rs: 'R', r3: 'R3' },
  nintendo: { a: 'B', b: 'A', x: 'Y', y: 'X', lb: 'L', rb: 'R', lt: 'ZL', rt: 'ZR', start: '+', select: '−', ls: 'L', rs: 'R', r3: 'R3' },
};
let padStyle = 'xbox';
const FACE = new Set(['a', 'b', 'x', 'y']);
// a controller button chip; its label follows the connected controller
export const pb = (role) => `<span class="pb${FACE.has(role) ? ' face f-' + role : ''}${role === 'ls' || role === 'rs' ? ' stick' : ''}" data-b="${role}">${PAD_LABELS[padStyle][role]}</span>`;
const kb = (k) => `<span class="kbd">${k}</span>`;
// a prompt that shows the key or the pad button, whichever is in use
const prompt = (key, role) => `<span class="k-only">${kb(key)}</span><span class="p-only">${pb(role)}</span>`;

// full screen, turned sideways where the browser allows locking it
function goFullscreen() {
  const de = document.documentElement;
  if (document.fullscreenElement) return;
  const p = de.requestFullscreen ? de.requestFullscreen({ navigationUI: 'hide' }) : null;
  if (p && p.then) p.then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
}

const MEDALS = ['Bronze', 'Silver', 'Gold'];
export function medalFor(def, score) {
  const m = def.medals || [1e9, 1e9, 1e9];
  let got = -1;
  for (let i = 0; i < 3; i++) if (score >= m[i]) got = i;
  return got;
}
const medalDot = (i, cls = '') => (i >= 0 ? `<i class="medal m${i} ${cls}" title="${MEDALS[i]}"></i>` : `<i class="medal none ${cls}"></i>`);

const TIPS = [
  'Hold pop through the transition and release right at the lip for the most height.',
  'Let go of spins early. Rotation keeps its momentum and settles into the landing.',
  'Release your grab before you land, or the landing will throw you.',
  'Linking tricks within a couple of seconds builds a combo multiplier.',
  'On a rail, keep the balance needle in the middle. Small corrections win.',
  'Gap jumps have the table dug out. Carry speed or you fall into the gap.',
  'Step-downs land lower than they take off. Expect a longer, faster flight.',
  'Switch landings count. Land backwards and ride away clean.',
];

// summary of a course for the select screen, built once per course
const courseInfo = new Map();
function infoFor(i) {
  if (courseInfo.has(i)) return courseInfo.get(i);
  const def = COURSES[i];
  const c = new Course(def);
  let kickers = 0;
  let drops = 0;
  let biggest = 0;
  for (const f of c.feats) {
    if (f.type === 'jump' || f.type === 'gap') {
      kickers++;
      biggest = Math.max(biggest, f.h);
    }
    if (f.type === 'cliff') drops++;
  }
  const info = { def, c, kickers, drops, jibs: c.rails.length, biggest, map: courseMap(c), vert: Math.round(c.baseAt(0) - c.baseAt(c.finishS)) };
  courseInfo.set(i, info);
  return info;
}

// a top-down plan of the course
function courseMap(c) {
  const W = 420;
  const H = 96;
  const L = c.finishS;
  const X = (s) => (s / L) * W;
  const span = c.halfWidth * 1.15;
  const Y = (v) => H / 2 + (v / span) * (H / 2 - 6);
  // the piste band follows the centre line
  const top = [];
  const bot = [];
  for (let s = 0; s <= L; s += L / 60) {
    const cx = c.centerX(s) - c.centerX(0);
    top.push(`${X(s).toFixed(1)},${Y(cx * 0.25 - c.halfWidth).toFixed(1)}`);
    bot.unshift(`${X(s).toFixed(1)},${Y(cx * 0.25 + c.halfWidth).toFixed(1)}`);
  }
  let marks = '';
  for (const f of c.feats) {
    const x = X(f.s);
    const y = Y(f.v);
    if (f.type === 'jump' || f.type === 'gap') {
      const r = 2.5 + f.h * 1.6;
      marks += `<path class="mk-jump${f.type === 'gap' ? ' gap' : ''}" d="M${(x - r * 0.6).toFixed(1)},${(y - r).toFixed(1)} L${(x + r * 0.9).toFixed(1)},${y.toFixed(1)} L${(x - r * 0.6).toFixed(1)},${(y + r).toFixed(1)} Z"/>`;
    } else if (f.type === 'cliff') {
      marks += `<rect class="mk-cliff" x="${(x - 1.5).toFixed(1)}" y="${(Y(f.v - f.w / 2)).toFixed(1)}" width="3" height="${((f.w / span) * (H / 2 - 6)).toFixed(1)}"/>`;
    } else if (f.type === 'roller') {
      marks += `<path class="mk-roll" d="M${x.toFixed(1)},${y.toFixed(1)} q2,-3 4,0 t4,0 t4,0"/>`;
    }
  }
  for (const r of c.rails) {
    marks += `<line class="mk-rail ${r.kind}" x1="${X(r.s0).toFixed(1)}" y1="${Y(r.v).toFixed(1)}" x2="${X(r.s1).toFixed(1)}" y2="${Y(r.v).toFixed(1)}"/>`;
  }
  return `
    <svg class="map" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <polygon class="piste" points="${top.join(' ')} ${bot.join(' ')}"/>
      <line class="startline" x1="1" y1="8" x2="1" y2="${H - 8}"/><line class="finishline" x1="${W - 1}" y1="8" x2="${W - 1}" y2="${H - 8}"/>
      ${marks}
    </svg>`;
}

export class UI {
  constructor(audio) {
    this.audio = audio;
    this.root = document.body;
    // the menus are laid out for 1280 x 720 and up; in a smaller window
    // everything scales down together so nothing falls off the screen
    const fit = () => {
      // (phones in landscape are short: let the menus shrink further there)
      const z = Math.max(innerHeight < 500 ? 0.4 : 0.6, Math.min(1, innerWidth / 1280, innerHeight / 720));
      const de = document.documentElement;
      de.style.setProperty('--uiz', z.toFixed(3));
      const w = innerWidth / z;
      de.classList.toggle('ui-narrow', w <= 1180);
      de.classList.toggle('ui-tiny', w <= 820);
    };
    fit();
    addEventListener('resize', fit);
    this.focus = null; // {items, index}
    this.views = [];
    this.buildHud();
  }

  // touch screens: on-screen controls in play, touch hints in the menus
  setTouch(on) {
    document.body.classList.toggle('touch', !!on);
    if (this.titleEl) this.titleEl.querySelector('[data-a="fullscreen"]')?.classList.toggle('hidden', !on || !document.fullscreenEnabled);
  }

  // show controller or keyboard prompts everywhere, with the right labels
  setDevice(pad, style) {
    padStyle = PAD_LABELS[style] ? style : 'xbox';
    document.body.classList.toggle('pad', !!pad);
    document.body.dataset.pad = padStyle;
    for (const e of document.querySelectorAll('.pb[data-b]')) e.textContent = PAD_LABELS[padStyle][e.dataset.b];
  }

  // --- loading -----------------------------------------------------------------
  // full-screen on first load; when switching courses from the select screen,
  // the select screen stays and only its card shows progress
  loading(p, stage, def, soft) {
    if (soft && this.titleEl) {
      this.titleLoading(p, stage);
      return;
    }
    let el = $('#loading');
    if (!el) {
      el = h(`
        <div id="loading">
          <div class="ld-mark"><span>SENJE</span><i></i><em>Freestyle</em></div>
          <div class="ld-body">
            <div class="ld-course"></div>
            <div class="ld-when"></div>
            <div class="ld-bar"><i></i></div>
            <div class="ld-row"><span class="ld-stage"></span><span class="ld-pct num"></span></div>
            <div class="ld-tip"></div>
          </div>
        </div>`);
      this.root.appendChild(el);
    }
    if (el.classList.contains('hidden') || el.classList.contains('fade')) {
      $('.ld-tip', el).textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    }
    el.classList.remove('fade', 'hidden');
    if (def) {
      $('.ld-course', el).innerHTML = `${ratingIcon(def.difficulty || 1, 22)}<span>${def.name}</span>`;
      $('.ld-when', el).textContent = `${def.time}  ·  ${def.length} m`;
    }
    $('.ld-bar i', el).style.width = `${Math.round(p * 100)}%`;
    $('.ld-stage', el).textContent = stage;
    $('.ld-pct', el).textContent = `${Math.round(p * 100)}%`;
  }

  loaded() {
    const el = $('#loading');
    document.body.classList.remove('switching');
    if (this.titleEl) this.titleEl.classList.remove('busy');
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
    this.titleEl = null;
    if (this.countUp) cancelAnimationFrame(this.countUp);
  }

  // --- course select ---------------------------------------------------------------
  title(sel, bests, on) {
    this.closeViews();
    this.bests = bests;
    const el = h(`
      <div id="title">
        <div class="t-left">
          <div class="brand">
            <h1 class="wordmark">SENJE</h1>
            <div class="wordmark-sub"><i></i><span>Freestyle</span></div>
          </div>
          <div class="t-label"><span>Choose your park</span><span class="num">${pad2(COURSES.length)} courses</span></div>
          <div class="courses"></div>
          <div class="t-foot">
            <button class="btn ghost" data-a="settings">${prompt('Esc', 'start')}<span>Settings</span></button>
            <button class="btn ghost" data-a="locker">${prompt('E', 'y')}<span>Locker</span></button>
            <button class="btn ghost" data-a="controls">${prompt('R', 'select')}<span>Controls</span></button>
            ${DESKTOP ? '<button class="btn ghost" data-a="exit"><span>Quit game</span></button>' : ''}
            <button class="btn ghost t-btn${document.body.classList.contains('touch') && document.fullscreenEnabled ? '' : ' hidden'}" data-a="fullscreen"><span>Full screen</span></button>
          </div>
        </div>
        <div class="t-card">
          <div class="c-top"><span class="c-idx num"></span><span class="c-diff"></span></div>
          <h2 class="c-name"></h2>
          <div class="c-when"></div>
          <p class="c-sub"></p>
          <div class="c-stats"></div>
          <div class="c-map"></div>
          <div class="c-legend"><span><i class="lg-jump"></i>Kicker</span><span><i class="lg-gap"></i>Gap / drop</span><span><i class="lg-rail"></i>Rail / box</span><span><i class="lg-cliff"></i>Cliff</span></div>
          <div class="c-medals"></div>
          <div class="c-load"><i></i></div>
          <button class="btn primary drop" data-a="ride"><span>Drop in</span>${prompt('Enter', 'a')}</button>
        </div>
      </div>`);
    const list = $('.courses', el);
    COURSES.forEach((c, i) => {
      const best = bests[c.id] || 0;
      const row = h(`
        <button class="course">
          <span class="idx num">${pad2(i + 1)}</span>
          <span class="nm">${c.name}</span>
          <span class="dif">${ratingIcon(c.difficulty, 13)}</span>
          <span class="bst num">${medalDot(medalFor(c, best))}${best ? fmt(best) : '—'}</span>
        </button>`);
      row.addEventListener('click', () => {
        if (i === this.titleSel) on.ride();
        else on.select(i);
      });
      list.appendChild(row);
    });
    el.querySelectorAll('[data-a]').forEach((b) =>
      b.addEventListener('click', () => {
        this.audio.tick();
        if (b.dataset.a === 'exit') DESKTOP.quit();
        else if (b.dataset.a === 'fullscreen') goFullscreen();
        else on[b.dataset.a]();
      })
    );
    this.root.appendChild(el);
    this.views.push(el);
    this.titleEl = el;
    this.titleOn = on;
    this.focus = null;
    this.titleSelect(sel);
  }

  titleSelect(i) {
    this.titleSel = i;
    const el = this.titleEl;
    if (!el) return;
    el.querySelectorAll('.course').forEach((r, k) => r.classList.toggle('sel', k === i));
    const info = infoFor(i);
    const d = info.def;
    const best = (this.bests && this.bests[d.id]) || 0;
    const card = $('.t-card', el);
    $('.c-idx', card).textContent = `Course ${pad2(i + 1)} / ${pad2(COURSES.length)}`;
    $('.c-diff', card).innerHTML = `${ratingIcon(d.difficulty, 16)}<span class="dlabel">${RATINGS[d.difficulty]}</span>`;
    $('.c-name', card).textContent = d.name;
    $('.c-when', card).textContent = d.time;
    $('.c-sub', card).textContent = d.sub;
    const stats = [
      ['Length', `${fmt(d.length)}<small>m</small>`],
      ['Vertical', `${fmt(info.vert)}<small>m</small>`],
      ['Kickers', info.kickers],
      [info.drops ? 'Drops' : 'Jibs', info.drops ? info.drops : info.jibs],
    ];
    $('.c-stats', card).innerHTML = stats.map(([k, v]) => `<div><span>${k}</span><b class="num">${v}</b></div>`).join('');
    $('.c-map', card).innerHTML = info.map;
    const m = d.medals;
    const got = medalFor(d, best);
    $('.c-medals', card).innerHTML = `
      <div class="cm-best"><span>Your best</span><b class="num">${best ? fmt(best) : '—'}</b></div>
      <div class="cm-row">${m.map((v, k) => `<div class="cm ${k <= got ? 'got' : ''}">${medalDot(k)}<span>${MEDALS[k]}</span><b class="num">${fmt(v)}</b></div>`).join('')}</div>`;
    // restart the card's entrance so a new course reads as a change
    card.classList.remove('enter');
    void card.offsetWidth;
    card.classList.add('enter');
  }

  titleLoading(p) {
    if (!this.titleEl) return;
    this.titleEl.classList.toggle('busy', p < 1);
    document.body.classList.toggle('switching', p < 1);
    $('.c-load i', this.titleEl).style.width = `${Math.round(p * 100)}%`;
  }

  titleNav(n) {
    if (!this.titleEl || this.focus) return;
    const N = COURSES.length;
    if (n.down) this.titleOn.select((this.titleSel + 1) % N);
    if (n.up) this.titleOn.select((this.titleSel - 1 + N) % N);
    if (n.confirm) this.titleOn.ride();
    else if (n.pause) this.titleOn.settings();
    else if (n.restart) this.titleOn.controls();
    else if (n.locker && this.titleOn.locker) this.titleOn.locker();
  }

  // --- panels ----------------------------------------------------------------------
  panel(cls, inner) {
    const el = h(`<div class="overlay ${cls}"><div class="panel">${inner}</div></div>`);
    this.root.appendChild(el);
    this.views.push(el);
    return el;
  }

  closer(el, onClose) {
    return () => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 180);
      this.views = this.views.filter((v) => v !== el);
      this.focus = this.prevFocus || null;
      this.paintFocus();
      onClose();
    };
  }

  // --- settings ------------------------------------------------------------------
  settings(s, onChange, onClose, opts = {}) {
    const el = this.panel(
      'settings',
      `
        <div class="p-head"><span class="kicker">Settings</span><h2>Ride setup</h2></div>
        <div class="rows"></div>
        <div class="note">Sky, weather and graphics changes rebuild the mountain, which takes a moment. Best scores and settings are kept on this device.</div>
        <div class="actions"><button class="btn primary" data-a="close"><span>Done</span>${prompt('Esc', 'b')}</button></div>`
    );
    const rows = $('.rows', el);
    const items = [];
    const section = (name) => rows.appendChild(h(`<div class="sec">${name}</div>`));
    const seg = (label, key, opts, hint = '') => {
      const r = h(`<div class="row"><div class="k">${label}${hint ? `<small>${hint}</small>` : ''}</div><div><div class="seg"></div></div></div>`);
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
    // a choice from a long list: arrows either side of the current name
    const cycle = (label, key, opts, hint = '') => {
      const r = h(`<div class="row"><div class="k">${label}${hint ? `<small>${hint}</small>` : ''}</div><div><div class="cyc"><button class="cb" data-d="-1" aria-label="Previous">&#8249;</button><span class="cv"></span><button class="cb" data-d="1" aria-label="Next">&#8250;</button></div></div></div>`);
      const paint = () => {
        const o = opts.find((x) => x[0] === s[key]) || opts[0];
        $('.cv', r).textContent = o[1];
      };
      const step = (d) => {
        let i = opts.findIndex((o) => o[0] === s[key]);
        if (i < 0) i = 0;
        i = (i + d + opts.length) % opts.length;
        s[key] = opts[i][0];
        paint();
        onChange(key, s[key]);
        this.audio.tick();
      };
      r.querySelectorAll('.cb').forEach((b) => b.addEventListener('click', () => step(+b.dataset.d)));
      paint();
      rows.appendChild(r);
      items.push({ el: r, left: () => step(-1), right: () => step(1) });
    };
    section('Sky and weather');
    cycle('Sky', 'sky', SKIES.map((k) => [k.id, k.name]), 'Light and time of day');
    cycle('Weather', 'weather', WEATHER.map((k) => [k.id, k.name]), 'Clear skies or falling snow');
    section('Graphics');
    seg('Quality', 'quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], 'High and Ultra add contact shading');
    seg('Frame counter', 'fps', [[false, 'Off'], [true, 'On']]);
    section('Rider');
    seg('Equipment', 'gear', [['ski', 'Skis'], ['board', 'Snowboard']], 'Changes the tricks and grabs too');
    seg('Stance', 'stance', [['regular', 'Regular'], ['goofy', 'Goofy']], 'Snowboard: which foot leads');
    seg('Ski poles', 'poles', [[true, 'On'], [false, 'Off']], 'Skis only');
    if (opts.locker) {
      const r = h(`<div class="row"><div class="k">Look<small>Jacket, pants, headwear and colours</small></div><div><button class="btn ghost small"><span>Open the locker</span></button></div></div>`);
      const go = () => {
        this.audio.tick();
        close();
        opts.locker();
      };
      $('button', r).addEventListener('click', go);
      rows.appendChild(r);
      items.push({ el: r, activate: go });
    }
    section('Camera and controls');
    seg('Camera', 'camera', [[0.85, 'Close'], [1, 'Normal'], [1.25, 'Wide']]);
    seg('Flip controls', 'invert', [[false, 'S = Backflip'], [true, 'W = Backflip']]);
    seg('Controller rumble', 'rumble', [[true, 'On'], [false, 'Off']]);
    section('Sound');
    {
      const r = h(`<div class="row"><div class="k">Volume<small class="vol num"></small></div><div><input type="range" min="0" max="1" step="0.05"></div></div>`);
      const inp = $('input', r);
      const paint = () => {
        inp.value = s.volume;
        inp.style.setProperty('--fill', `${s.volume * 100}%`);
        $('.vol', r).textContent = `${Math.round(s.volume * 100)}%`;
      };
      inp.addEventListener('input', () => {
        s.volume = +inp.value;
        paint();
        onChange('volume', s.volume);
      });
      paint();
      rows.appendChild(r);
      const step = (d) => {
        s.volume = Math.max(0, Math.min(1, +(s.volume + d).toFixed(2)));
        paint();
        onChange('volume', s.volume);
      };
      items.push({ el: r, left: () => step(-0.1), right: () => step(0.1) });
    }
    const close = this.closer(el, onClose);
    const done = $('[data-a="close"]', el);
    done.addEventListener('click', close);
    items.push({ el: done, activate: close });
    el.addEventListener('click', (e) => e.target === el && close());
    this.prevFocus = this.focus;
    this.setFocus(items, 0);
    this.closeTop = close;
  }

  controls(onClose) {
    const G = GRAB_NAMES[this.gear === 'board' ? 'board' : 'ski'];
    // what each row is on the touch screen: the stick, Pop, and the grab
    // buttons, which are labelled with their grab names
    const T = {
      'Steer / spin': 'Stick left / right',
      'Tuck / frontflip': 'Stick up',
      'Brake / backflip': 'Stick down',
      'Crouch and pop': 'Hold Pop',
      'Pre-wind a spin': 'Pop + stick',
      'Balance on rails': 'Stick left / right',
      'Tail press (snow or rail)': `Hold ${G[2]}`,
      'Nose press (snow or rail)': `Hold ${G[3]}`,
      Butter: 'Press + stick',
      'Ollie / nollie': 'Pop out of a press',
      [G[0]]: G[0],
      [G[1]]: G[1],
      [G[2]]: G[2],
      [G[3]]: G[3],
      [G[4]]: G[4],
      [G[5]]: `${G[0]} + ${G[1]}`,
      [G[6]]: `${G[1]} + ${G[2]}`,
      [G[7]]: `${G[0]} + ${G[2]}`,
      [G[8]]: `${G[2]} + ${G[3]}`,
      [G[9]]: `${G[3]} + ${G[4]}`,
      [G[10]]: `${G[0]} + ${G[4]}`,
      'Change camera': 'Camera button',
      'Back to the top': 'Arrow button',
      Pause: 'Pause button',
      Fullscreen: 'Full screen, on the title',
    };
    const rows = [
      ['Riding', null],
      ['Steer / spin', `${kb('A')} ${kb('D')}`, `${pb('ls')} left / right`],
      ['Tuck / frontflip', kb('W'), `${pb('ls')} up`],
      ['Brake / backflip', kb('S'), `${pb('ls')} down`],
      ['Crouch and pop', `hold ${kb('Space')}`, `hold ${pb('a')}`],
      ['Pre-wind a spin', `${kb('Space')} + ${kb('A')}/${kb('D')}`, `${pb('a')} + ${pb('ls')}`],
      ['Balance on rails', `${kb('A')} ${kb('D')}`, `${pb('ls')} left / right`],
      ['Tail press (snow or rail)', `hold ${kb('L')}`, `hold ${pb('b')}`],
      ['Nose press (snow or rail)', `hold ${kb('I')}`, `hold ${pb('lb')}`],
      ['Butter', `press + ${kb('A')}/${kb('D')}`, `press + ${pb('ls')}`],
      ['Ollie / nollie', `pop out of a press`, `pop out of a press`],
      [`Grabs (${this.gear === 'board' ? 'snowboard' : 'skis'})`, null],
      [G[0], `${kb('J')} or ${kb('Shift')}`, pb('x')],
      [G[1], kb('K'), pb('y')],
      [G[2], kb('L'), pb('b')],
      [G[3], kb('I'), `${pb('lb')} or ${pb('lt')}`],
      [G[4], kb('U'), `${pb('rb')} or ${pb('rt')}`],
      ['Combo grabs: hold two', null],
      [G[5], `${kb('J')} + ${kb('K')}`, `${pb('x')} + ${pb('y')}`],
      [G[6], `${kb('K')} + ${kb('L')}`, `${pb('y')} + ${pb('b')}`],
      [G[7], `${kb('J')} + ${kb('L')}`, `${pb('x')} + ${pb('b')}`],
      [G[8], `${kb('L')} + ${kb('I')}`, `${pb('b')} + ${pb('lb')}`],
      [G[9], `${kb('I')} + ${kb('U')}`, `${pb('lb')} + ${pb('rb')}`],
      [G[10], `${kb('J')} + ${kb('U')}`, `${pb('x')} + ${pb('rb')}`],
      ['Camera and menus', null],
      ['Look around', '', pb('rs')],
      ['Change camera', kb('C'), pb('r3')],
      ['Back to the top', kb('R'), pb('select')],
      ['Pause', kb('Esc'), pb('start')],
      ['Fullscreen', kb('F'), ''],
    ];
    const el = this.panel(
      'controls',
      `
        <div class="p-head"><span class="kicker">Controls</span><h2>How to ride</h2></div>
        <div class="controls-grid">${rows
          .map(([a, k, p]) =>
            k === null
              ? `<div class="ctl-sec">${a}</div>`
              : `<div class="ctl"><span>${a}</span><span class="keys">${k ? `<span class="k-only">${k}</span>` : '<span class="k-only dim">pad only</span>'}${p ? `<span class="p-only">${p}</span>` : '<span class="p-only dim">keyboard</span>'}${T[a] ? `<span class="t-only">${T[a]}</span>` : '<span class="t-only dim">pad only</span>'}</span></div>`
          )
          .join('')}</div>
        <div class="tips">
          <div><b>Pop</b><span><span class="k-only">Hold Space</span><span class="p-only">Hold ${pb('a')}</span><span class="t-only">Hold Pop</span> through the transition and release at the lip for more height.</span></div>
          <div><b>Rotate</b><span>Spins and flips keep their momentum. Let go early so they settle before you land, and release any grab first. Hold a grab longer to tweak it.</span></div>
          <div><b>Butter</b><span>Hold a press and steer to spin on the snow. Keep the press until it comes round, or the edge catches. Pop out of it to carry the spin into the air.</span></div>
          <div><b>Land</b><span>Skis along your direction of travel, forwards or switch. Linked tricks build a combo; a crash loses it.</span></div>
        </div>
        <div class="actions"><button class="btn primary" data-a="close"><span>Got it</span>${prompt('Esc', 'b')}</button></div>`
    );
    const close = this.closer(el, onClose);
    const b = $('[data-a="close"]', el);
    b.addEventListener('click', close);
    el.addEventListener('click', (e) => e.target === el && close());
    this.prevFocus = this.focus;
    this.setFocus([{ el: b, activate: close }]);
    this.closeTop = close;
  }

  // --- locker: the rider's gear and look ---------------------------------------------
  // s is the settings object; s.look is edited in place. onChange(key) fires
  // after every change so the rider can be rebuilt live behind the panel.
  locker(s, onChange, onClose) {
    s.look = normalizeLook(s.look);
    const TABS = [
      ['gear', 'Gear'],
      ['presets', 'Presets'],
      ['jacket', 'Jacket'],
      ['pants', 'Pants'],
      ['head', 'Head'],
      ['extras', 'Extras'],
    ];
    let tab = 'gear';
    const el = h(`
      <div class="overlay locker">
        <div class="panel lk">
          <div class="p-head"><span class="kicker">Locker</span><h2>Your rider</h2></div>
          <div class="lk-tabs"></div>
          <div class="rows lk-rows"></div>
          <div class="actions">
            <button class="btn primary" data-a="close"><span>Done</span>${prompt('Esc', 'b')}</button>
            <button class="btn ghost" data-a="random"><span>Shuffle look</span></button>
          </div>
        </div>
      </div>`);
    this.root.appendChild(el);
    this.views.push(el);
    if (this.titleEl) this.titleEl.classList.add('under');
    const tabsEl = $('.lk-tabs', el);
    const rows = $('.lk-rows', el);
    const hex = (v) => '#' + v.toString(16).padStart(6, '0');
    const L = () => s.look;
    let items = [];
    const changed = (key) => onChange(key);

    const tabsItem = {
      el: tabsEl,
      left: () => switchTab(-1),
      right: () => switchTab(1),
    };
    TABS.forEach(([id, name]) => {
      const b = h(`<button data-t="${id}">${name}</button>`);
      b.addEventListener('click', () => {
        tab = id;
        this.audio.tick();
        build(0);
      });
      tabsEl.appendChild(b);
    });
    const switchTab = (d) => {
      const i = TABS.findIndex((t) => t[0] === tab);
      tab = TABS[(i + d + TABS.length) % TABS.length][0];
      build(0);
    };

    // a segmented choice bound to an object key
    const seg = (label, obj, key, opts, hint = '', after) => {
      const r = h(`<div class="row"><div class="k">${label}${hint ? `<small>${hint}</small>` : ''}</div><div><div class="seg"></div></div></div>`);
      const sg = $('.seg', r);
      const paint = () => sg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', opts[i][0] === obj()[key]));
      const set = (v) => {
        obj()[key] = v;
        paint();
        changed(key);
        if (after) after();
      };
      opts.forEach(([v, name]) => {
        const b = h(`<button>${name}</button>`);
        b.addEventListener('click', () => {
          set(v);
          this.audio.tick();
        });
        sg.appendChild(b);
      });
      paint();
      rows.appendChild(r);
      const step = (d) => {
        const i = opts.findIndex((o) => o[0] === obj()[key]);
        const j = Math.max(0, Math.min(opts.length - 1, i + d));
        if (j !== i) set(opts[j][0]);
      };
      items.push({ el: r, left: () => step(-1), right: () => step(1) });
    };

    // a colour row: a strip of swatches from a palette
    const colours = (label, key, list = PALETTE) => {
      const r = h(`<div class="row col"><div class="k">${label}<small class="cname"></small></div><div class="chips"></div></div>`);
      const box = $('.chips', r);
      const paint = () => {
        const v = L()[key];
        box.querySelectorAll('.chip').forEach((b, i) => b.classList.toggle('on', list[i].hex === v));
        const c = list.find((p) => p.hex === v);
        $('.cname', r).textContent = c ? c.name : '';
      };
      const set = (v) => {
        L()[key] = v;
        paint();
        changed(key);
      };
      list.forEach((c) => {
        const b = h(`<button class="chip${c.camo ? ' camo' : ''}" title="${c.name}" style="--c:${hex(c.hex)}"></button>`);
        b.addEventListener('click', () => {
          set(c.hex);
          this.audio.tick();
        });
        box.appendChild(b);
      });
      paint();
      rows.appendChild(r);
      const step = (d) => {
        let i = list.findIndex((c) => c.hex === L()[key]);
        i = (i + d + list.length) % list.length;
        set(list[i].hex);
      };
      items.push({ el: r, left: () => step(-1), right: () => step(1) });
    };

    const presets = () => {
      const r = h(`<div class="presets"></div>`);
      PRESETS.forEach((p) => {
        const l = p.look;
        const b = h(`
          <button class="preset">
            <i class="pv"><b style="background:${hex(l.headColor)}"></b><b style="background:${hex(l.jacket)}"></b><b style="background:${hex(l.pants)}"></b></i>
            <span>${p.name}</span>
          </button>`);
        const apply = () => {
          s.look = { ...p.look };
          this.audio.tick();
          changed('look');
          paintPresets();
        };
        b.addEventListener('click', apply);
        r.appendChild(b);
        items.push({ el: b, activate: apply });
      });
      const paintPresets = () =>
        r.querySelectorAll('.preset').forEach((b, i) => {
          const l = PRESETS[i].look;
          b.classList.toggle('on', Object.keys(l).every((k) => l[k] === L()[k]));
        });
      paintPresets();
      rows.appendChild(r);
    };

    const build = (focusAt) => {
      rows.innerHTML = '';
      items = [tabsItem];
      tabsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
      const S = () => s;
      if (tab === 'gear') {
        seg('Equipment', S, 'gear', [['ski', 'Skis'], ['board', 'Snowboard']], '', () => build(1));
        seg('Stance', S, 'stance', [['regular', 'Regular'], ['goofy', 'Goofy']], s.gear === 'board' ? 'Which foot leads' : 'Snowboard only');
        if (s.gear !== 'board') seg('Ski poles', S, 'poles', [[true, 'On'], [false, 'Off']]);
        seg(s.gear === 'board' ? 'Board graphic' : 'Ski graphic', L, 'art', GRAPHICS, 'Ink line art or a bold stripe');
        colours(L().art === 'ink' ? 'Ink colour' : 'Graphic colour', 'gearColor');
      } else if (tab === 'presets') {
        presets();
      } else if (tab === 'jacket') {
        seg('Cut', L, 'jacketStyle', JACKET_STYLES, 'Shell, anorak, puffer or sweatshirt');
        colours('Main colour', 'jacket');
        colours('Trim colour', 'jacket2');
        seg('Hood', L, 'hood', [[false, 'Down'], [true, 'Up']]);
      } else if (tab === 'pants') {
        seg('Fit', L, 'fit', PANTS_FITS, 'Balloon gathers into an ankle cuff');
        colours('Colour', 'pants');
      } else if (tab === 'head') {
        seg('Headwear', L, 'head', HEADWEAR, '', () => build(1));
        colours(L().head === 'beanie' ? 'Beanie colour' : 'Helmet colour', 'headColor');
        colours('Goggle lens', 'lens', LENSES);
        colours('Skin tone', 'skin', SKINS);
        seg('Face', L, 'face', FACES, 'Open to the cold, or a gaiter pulled up to the goggles');
      } else if (tab === 'extras') {
        seg('Hands', L, 'hands', HANDS);
        colours(L().hands === 'mitts' ? 'Mitt leather' : 'Gloves', 'gloves');
        seg('Backpack', L, 'pack', [[false, 'Off'], [true, 'On']], 'Uses the trim colour');
      }
      this.setFocus(items, Math.min(focusAt, items.length - 1));
    };

    const close = () => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 180);
      this.views = this.views.filter((v) => v !== el);
      if (this.titleEl) this.titleEl.classList.remove('under');
      this.focus = null;
      this.closeTop = null;
      onClose();
    };
    $('[data-a="close"]', el).addEventListener('click', () => {
      this.audio.tick();
      close();
    });
    $('[data-a="random"]', el).addEventListener('click', () => {
      const pick = (a) => a[Math.floor(Math.random() * a.length)];
      const col = () => pick(PALETTE).hex;
      s.look = {
        jacketStyle: pick(JACKET_STYLES)[0],
        jacket: col(),
        jacket2: col(),
        pants: col(),
        fit: pick(['baggy', 'huge', 'balloon', 'balloon']),
        head: pick(HEADWEAR)[0],
        hands: pick(HANDS)[0],
        art: pick(GRAPHICS)[0],
        hood: Math.random() < 0.35,
        headColor: col(),
        lens: pick(LENSES).hex,
        gloves: col(),
        pack: Math.random() < 0.3,
        gearColor: col(),
        skin: s.look ? s.look.skin : SKINS[2].hex,
        face: Math.random() < 0.25 ? 'gaiter' : 'open',
      };
      this.audio.tick();
      changed('look');
      build(this.focus ? this.focus.index : 0);
    });
    this.prevFocus = null;
    this.closeTop = close;
    build(1);
    return close;
  }

  // a vertical menu of big buttons, used by pause and results
  menuList(el, buttons) {
    const act = $('.menu', el);
    const items = [];
    buttons.forEach(([name, fn, primary, sub]) => {
      const b = h(`<button class="mbtn${primary ? ' primary' : ''}"><span>${name}</span>${sub ? `<small>${sub}</small>` : ''}</button>`);
      b.addEventListener('click', () => {
        this.audio.tick();
        fn();
      });
      act.appendChild(b);
      items.push({ el: b, activate: fn });
    });
    this.setFocus(items, 0);
  }

  pause(on, g) {
    this.closeViews();
    const sc = g.scorer;
    const def = g.course.def;
    const prog = Math.max(0, Math.min(1, g.skier.s / g.course.finishS));
    const el = this.panel(
      'pause',
      `
        <div class="p-head"><span class="kicker">Paused</span><h2>${def.name}</h2></div>
        <div class="snap">
          <div><span>Score</span><b class="num">${fmt(sc.score)}</b></div>
          <div><span>Run</span><b class="num">${g.lap || 1}</b></div>
          <div><span>Tricks</span><b class="num">${sc.stats.tricks}</b></div>
          <div><span>Down the run</span><b class="num">${Math.round(prog * 100)}%</b></div>
        </div>
        <div class="menu"></div>
        <div class="p-hint"><span class="k-only">${kb('Esc')} resume</span><span class="p-only">${pb('b')} resume</span></div>`
    );
    this.menuList(el, [
      ['Resume', on.resume, true],
      ['Back to the top', on.top],
      ['Session summary', on.summary],
      ['New session', on.restart],
      ['Settings', on.settings],
      ['Controls', on.controls],
      ['Back to courses', on.quit],
      ...(DESKTOP ? [['Quit to desktop', () => DESKTOP.quit()]] : []),
    ]);
  }

  results(r, on) {
    this.closeViews();
    const st = r.stats;
    const def = r.def;
    const got = medalFor(def, r.score);
    const next = got < 2 ? def.medals[got + 1] : 0;
    const el = this.panel(
      'results',
      `
        <div class="r-grid">
          <div class="r-main">
            <span class="kicker">Session  ·  ${r.runs} ${r.runs === 1 ? 'run' : 'runs'}</span>
            <h2>${def.name}</h2>
            <div class="r-score num">0</div>
            <div class="r-tags">${r.newBest ? '<span class="tag hot">New best</span>' : ''}<span class="tag">Previous best ${r.prevBest ? fmt(r.prevBest) : '—'}</span></div>
            <div class="r-medal">
              ${got >= 0 ? `<i class="medal big m${got}"></i><div><b>${MEDALS[got]} medal</b><span>${next ? `${fmt(next - r.score)} more for ${MEDALS[got + 1]}` : 'Top of the podium'}</span></div>` : `<i class="medal big none"></i><div><b>No medal</b><span>${fmt(def.medals[0] - r.score)} more for Bronze</span></div>`}
            </div>
            <div class="menu"></div>
          </div>
          <div class="r-side">
            <div class="r-best"><span>Best trick</span><b>${st.bestTrick ? st.bestTrick.text : '—'}</b>${st.bestTrick ? `<em class="num">+${fmt(st.bestTrick.pts)}</em>` : ''}</div>
            <div class="r-stats">
              ${[
                ['Best combo', fmt(st.bestCombo)],
                ['Tricks', st.tricks],
                ['Perfect landings', st.perfect],
                ['Biggest air', `${st.bestAir.toFixed(2)} s`],
                ['Longest grind', `${st.longestRail.toFixed(1)} m`],
                ['Top speed', `${Math.round(r.topSpeed * 3.6)} km/h`],
                ['Runs', r.runs],
                ['Wipeouts', st.wipeouts],
              ]
                .map(([k, v]) => `<div><span>${k}</span><b class="num">${v}</b></div>`)
                .join('')}
            </div>
          </div>
        </div>`
    );
    this.menuList(el, [
      ['Keep riding', on.keep, true],
      ['New session', on.again],
      ['Next course', on.next, false, COURSES[(COURSES.indexOf(def) + 1) % COURSES.length].name],
      ['Back to courses', on.quit],
    ]);
    // count the score up
    const out = $('.r-score', el);
    const t0 = performance.now();
    const dur = 1100;
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      out.textContent = fmt(r.score * (1 - Math.pow(1 - k, 3)));
      if (k < 1) this.countUp = requestAnimationFrame(tick);
    };
    this.countUp = requestAnimationFrame(tick);
  }

  // --- HUD -------------------------------------------------------------------------
  buildHud() {
    const el = h(`
      <div id="hud" class="off">
        <div class="progress"><div class="ticks"></div><i></i><b></b></div>
        <div class="tl">
          <div class="chip"><span class="crs"></span></div>
          <div class="time num"></div>
        </div>
        <div class="tr">
          <div class="label">Score</div>
          <div class="score num">0</div>
          <div class="target"><div class="tbar"><i></i></div><span class="tnext num"></span></div>
        </div>
        <div class="bl">
          <svg class="gauge" viewBox="0 0 120 120" aria-hidden="true">
            <path class="g-track" d="M 22.6 97.4 A 53 53 0 1 1 97.4 97.4"/>
            <path class="g-fill" d="M 22.6 97.4 A 53 53 0 1 1 97.4 97.4"/>
          </svg>
          <div class="g-read"><span class="spd num">0</span><span class="unit">km/h</span></div>
          <div class="sub num"></div>
        </div>
        <div class="br">
          <div class="k-only">${kb('Space')} hold to pop &nbsp; ${kb('A')}${kb('D')} spin &nbsp; ${kb('W')}${kb('S')} flip</div>
          <div class="k-only">${kb('J')}${kb('K')}${kb('L')}${kb('I')}${kb('U')} grabs &nbsp; ${kb('C')} camera &nbsp; ${kb('Esc')} pause</div>
          <div class="p-only">${pb('a')} hold to pop &nbsp; ${pb('ls')} spin and flip &nbsp; ${pb('rs')} look</div>
          <div class="p-only">${pb('x')}${pb('y')}${pb('b')}${pb('lb')}${pb('rb')} grabs &nbsp; ${pb('r3')} camera &nbsp; ${pb('start')} pause</div>
        </div>
        <div class="combo">
          <div class="pts num"></div>
          <div class="timer"><i></i></div>
          <div class="live"></div>
          <div class="feed"></div>
        </div>
        <div class="banner"></div>
        <div class="balance hidden"><div class="track"><span class="zone"></span><div class="needle"></div></div><div class="label">Balance</div></div>
        <div class="countdown hidden"></div>
        <div class="notice"></div>
        <div class="fps hidden"></div>
      </div>`);
    this.root.appendChild(el);
    this.hud = el;
    this.hudEls = {
      ticks: $('.progress .ticks', el),
      prog: $('.progress i', el),
      progMark: $('.progress b', el),
      crs: $('.crs', el),
      time: $('.time', el),
      score: $('.score', el),
      tbar: $('.tbar i', el),
      tnext: $('.tnext', el),
      gauge: $('.g-fill', el),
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
    this.gaugeLen = 0;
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

  // feature ticks along the progress bar, once per course
  hudCourse(c) {
    if (this.hudCourseRef === c) return;
    this.hudCourseRef = c;
    let html = '';
    for (const f of c.feats) {
      if (f.type === 'jump' || f.type === 'gap' || f.type === 'cliff') html += `<i class="tk j" style="left:${((f.s / c.finishS) * 100).toFixed(2)}%"></i>`;
    }
    for (const r of c.rails) html += `<i class="tk r" style="left:${((r.s0 / c.finishS) * 100).toFixed(2)}%;width:${(((r.s1 - r.s0) / c.finishS) * 100).toFixed(2)}%"></i>`;
    this.hudEls.ticks.innerHTML = html;
  }

  updateHud(g) {
    const E = this.hudEls;
    const sk = g.skier;
    const sc = g.scorer;
    const def = g.course.def;
    this.hudCourse(g.course);
    const prog = Math.max(0, Math.min(1, sk.s / g.course.finishS));
    E.prog.style.width = `${prog * 100}%`;
    E.progMark.style.left = `${prog * 100}%`;
    this.setText('crs', E.crs, def.name);
    this.setText('time', E.time, `Run ${g.lap || 1}`);
    this.setText('score', E.score, fmt(sc.score));
    // medal target: progress toward the next medal
    const got = medalFor(def, sc.score);
    const goal = got < 2 ? def.medals[got + 1] : def.medals[2];
    const from = got >= 0 ? def.medals[got] : 0;
    const k = got >= 2 ? 1 : Math.max(0, Math.min(1, (sc.score - from) / (goal - from)));
    E.tbar.style.width = `${k * 100}%`;
    const tKey = `${got}|${g.best}`;
    if (this.hudCache.tKey !== tKey) {
      this.hudCache.tKey = tKey;
      E.tbar.className = got < 2 ? `m${got + 1}` : 'm2';
      E.tnext.innerHTML = got < 2 ? `${medalDot(got + 1, 'sm')}${fmt(goal)}` : `${medalDot(2, 'sm')}Gold`;
    }
    // speed gauge: 0 to 100 km/h over the arc
    const kmh = sk.speed * 3.6;
    if (!this.gaugeLen) this.gaugeLen = E.gauge.getTotalLength ? E.gauge.getTotalLength() : 250;
    const gk = Math.max(0, Math.min(1, kmh / 100));
    const gq = Math.round(gk * 200) / 200;
    if (this.hudCache.g !== gq) {
      this.hudCache.g = gq;
      E.gauge.style.strokeDasharray = `${(gq * this.gaugeLen).toFixed(1)} ${this.gaugeLen.toFixed(1)}`;
    }
    this.setText('spd', E.spd, String(Math.round(kmh)));
    this.setText('sub', E.sub, `${Math.round(sk.s)} / ${Math.round(g.course.finishS)} m`);
    E.hint.classList.toggle('off', g.runTime > 25);

    // combo
    if (sc.chain.length) {
      const m = sc.mult;
      const key = `${Math.round(sc.chainPts)}|${m}`;
      if (this.hudCache.pts !== key) {
        this.hudCache.pts = key;
        E.pts.innerHTML = `<span>${fmt(sc.chainPts)}</span>${m > 1 ? `<span class="mult">× ${m}</span>` : ''}`;
      }
      E.timer.style.visibility = 'visible';
      E.timerBar.style.width = `${(1 - sc.comboT) * 100}%`;
    } else {
      if (this.hudCache.pts !== '') {
        E.pts.innerHTML = '';
        this.hudCache.pts = '';
      }
      E.timer.style.visibility = 'hidden';
    }
    // trick feed
    const live = new Set();
    for (const f of sc.feed) {
      live.add(f.id);
      let el = this.feedIds.get(f.id);
      if (!el) {
        const q = f.quality === 'perfect' ? '<span class="q perfect">Perfect</span>' : f.quality === 'sketchy' ? '<span class="q sketchy">Sketchy</span>' : '';
        el = h(`<div class="trick"><span class="tn">${f.text}</span><span class="p num">+${fmt(f.pts)}</span>${q}</div>`);
        E.feed.prepend(el);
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
      const fl = sk.air.flip / (Math.PI * 2);
      const parts = [];
      if (deg >= 90) parts.push(`${deg}`);
      if (Math.abs(fl) > 0.13) parts.push(`${fl > 0 ? 'Back' : 'Front'} ${Math.abs(fl).toFixed(1)}`);
      if (sk.air.grab >= 0) parts.push((sk.air.tweak > 0.6 ? 'Tweaked ' : '') + grabName(this.gear, sk.air.grab));
      liveText = parts.join('  /  ');
    } else if (sk.mode === 'ground' && Math.abs(sk.butter) > 0.5) {
      liveText = `${sk.press > 0 ? 'Nose' : 'Tail'} Butter  ${Math.round((Math.abs(sk.butter) * 180) / Math.PI / 10) * 10}`;
    } else if (sk.mode === 'ground' && Math.abs(sk.press) > 0.6 && sk.pressDist > 0.5) {
      liveText = `${sk.press > 0 ? 'Nose' : 'Tail'} Press  ${sk.pressDist.toFixed(1)} m`;
    } else if (sk.mode === 'rail') {
      const pr = Math.abs(sk.rail.press) > 0.6 ? (sk.rail.press > 0 ? 'Nose ' : 'Tail ') : '';
      const st = sc.railLive ? ['50-50', 'Lipslide', 'Switch 50-50', 'Boardslide'][sc.railLive.stance] : '';
      liveText = `${pr && (sc.railLive?.stance ?? 0) % 2 === 0 ? pr + 'Press' : pr + st}  ${sk.rail.dist.toFixed(1)} m`;
    }
    this.setText('live', E.live, liveText);
    E.live.classList.toggle('on', !!liveText);

    // balance
    E.balance.classList.toggle('hidden', sk.mode !== 'rail');
    if (sk.mode === 'rail') {
      const b = Math.max(-1, Math.min(1, sk.rail.bal));
      E.needle.style.left = `${50 + b * 50}%`;
      E.balance.classList.toggle('warn', Math.abs(b) > 0.6);
    }

    // banner
    const b = sc.banner || g.banner;
    if (b !== this.lastBanner) {
      this.lastBanner = b;
      E.banner.innerHTML = b ? `<div class="t ${b.bad ? 'bad' : ''}"><span>${b.text}</span></div><div class="s">${b.sub || ''}</div>${b.hint ? `<div class="h">${b.hint}</div>` : ''}` : '';
    }

    this.setText('notice', E.notice, g.notice || '');
    E.notice.classList.toggle('on', !!g.notice);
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
      E.count.innerHTML = `<span>${text}</span>`;
      E.count.classList.toggle('go', text.length > 1);
      // restart the animation
      E.count.style.animation = 'none';
      void E.count.offsetWidth;
      E.count.style.animation = '';
    }
  }

  // a soft white-out between laps
  fade(on) {
    if (!this.fadeEl) {
      this.fadeEl = h('<div class="lift-fade"></div>');
      this.root.appendChild(this.fadeEl);
    }
    this.fadeEl.classList.toggle('on', on);
  }

  clearFeed() {
    for (const el of this.feedIds.values()) el.remove();
    this.feedIds.clear();
    this.lastBanner = undefined;
  }
}
