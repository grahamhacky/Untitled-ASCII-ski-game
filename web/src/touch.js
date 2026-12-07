// On-screen controls for phones and tablets.
//
// The left half of the screen is a floating stick: put a thumb down anywhere
// there and it becomes the centre, so the stick is always under the thumb.
// Left and right steer and spin; up tucks and throws frontflips, down brakes
// and throws backflips, the same as the keyboard and a pad's left stick.
// On the right, a big Pop button (hold to crouch, let go to pop) sits inside
// an arc of five grab buttons named for the grabs they do. Two grab buttons
// held together make the combination grab, as on a pad. Pause and camera
// buttons sit at the top.
//
// The buttons drive the same key codes the keyboard does, so everything
// downstream (holds, presses, combos, menus) works unchanged; the stick feeds
// Input an analog value like a pad's stick.

import { GRAB_NAMES } from './gear.js';

const GRAB_KEYS = ['KeyJ', 'KeyK', 'KeyL', 'KeyI', 'KeyU'];
const STICK_R = 58; // px of thumb travel for full lock
const DEAD = 0.1;

const ICON = {
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  camera:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.4-2h5.8l1.4 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  top: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// Safari (iPhone and iPad) ignores user-scalable=no and zooms the page on a
// double tap or a pinch, which leaves a game stuck half off the screen. This
// stops both, and if the page is ever zoomed anyway it snaps back to 1:1.
function lockZoom(controls) {
  const noDefault = { passive: false };
  // the play area and the on-screen controls never pan, zoom or scroll the page
  // (pointer events still fire, so the stick and buttons keep working)
  const stop = (e) => e.cancelable && e.preventDefault();
  controls.addEventListener('touchstart', stop, noDefault);
  controls.addEventListener('touchmove', stop, noDefault);
  const view = document.getElementById('view');
  if (view) {
    view.addEventListener('touchstart', stop, noDefault);
    view.addEventListener('touchmove', stop, noDefault);
  }
  // pinches anywhere
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, stop, noDefault);
  document.addEventListener('touchmove', (e) => e.touches.length > 1 && stop(e), noDefault);
  // double taps anywhere else (menus): swallow the second tap's zoom, but
  // still press whatever button it landed on
  let last = 0;
  document.addEventListener(
    'touchend',
    (e) => {
      const now = e.timeStamp;
      if (now - last < 320 && e.touches.length === 0 && e.cancelable) {
        e.preventDefault();
        const hit = e.target instanceof Element ? e.target.closest('button, [role="button"], a, label, input') : null;
        if (hit && !controls.contains(hit)) hit.click();
      }
      last = now;
    },
    noDefault
  );
  // already zoomed (from before this loaded, or by the browser's own UI):
  // rewriting the viewport tag makes Safari reset the scale
  const meta = document.querySelector('meta[name="viewport"]');
  const reset = () => {
    const vv = window.visualViewport;
    if (!meta || !vv || vv.scale <= 1.01) return;
    const c = meta.getAttribute('content');
    meta.setAttribute('content', c.replace(/,?\s*maximum-scale=[^,]*/, '') + ', maximum-scale=1.0001');
    requestAnimationFrame(() => meta.setAttribute('content', c));
  };
  window.visualViewport?.addEventListener('resize', reset);
  addEventListener('orientationchange', () => setTimeout(reset, 300));
  reset();
}

export class TouchControls {
  constructor(input) {
    this.input = input;
    this.visible = false;
    this.gear = null;
    this.stick = { id: null, ox: 0, oy: 0 };
    const el = document.createElement('div');
    el.id = 'touch';
    el.className = 'off';
    el.innerHTML = `
      <div class="tc-zone"></div>
      <div class="tc-stick idle"><div class="tc-base"><i></i><i></i></div><div class="tc-knob"></div></div>
      <div class="tc-top">
        <button class="tc-round" data-k="KeyR" aria-label="Back to the top">${ICON.top}</button>
        <button class="tc-round" data-k="KeyC" aria-label="Change camera">${ICON.camera}</button>
        <button class="tc-round" data-k="Escape" aria-label="Pause">${ICON.pause}</button>
      </div>
      <div class="tc-pad">
        ${GRAB_KEYS.map((k, i) => `<button class="tc-grab g${i}" data-k="${k}" data-hold="1"><span></span></button>`).join('')}
        <button class="tc-pop" data-k="Space" data-hold="1"><span>Pop</span><em>hold</em></button>
      </div>`;
    document.body.appendChild(el);
    this.el = el;
    // held upright, a phone asks to be turned sideways (shown by CSS in portrait)
    const rot = document.createElement('div');
    rot.id = 'rotate';
    rot.innerHTML = `<div class="rot-card"><svg viewBox="0 0 64 64" aria-hidden="true"><rect x="20" y="6" width="24" height="52" rx="5" fill="none" stroke="currentColor" stroke-width="3"/><rect x="28" y="50" width="8" height="2.5" rx="1.2" fill="currentColor"/></svg><i></i><b>Turn sideways</b><span>SENJE Freestyle plays in landscape. Rotate your phone to ride.</span></div>`;
    document.body.appendChild(rot);
    this.zone = el.querySelector('.tc-zone');
    this.stickEl = el.querySelector('.tc-stick');
    this.knob = el.querySelector('.tc-knob');
    this.grabLabels = [...el.querySelectorAll('.tc-grab span')];
    this.bindStick();
    el.querySelectorAll('button[data-k]').forEach((b) => this.bindButton(b));
    // no long-press menus, text selection or callouts on the controls
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    lockZoom(el);
    this.setGear('ski');
  }

  setGear(gear) {
    if (gear === this.gear) return;
    this.gear = gear;
    const names = GRAB_NAMES[gear === 'board' ? 'board' : 'ski'];
    this.grabLabels.forEach((s, i) => (s.textContent = names[i]));
  }

  setVisible(on) {
    if (on === this.visible) return;
    this.visible = on;
    this.el.classList.toggle('off', !on);
    if (!on) this.releaseAll();
  }

  releaseAll() {
    this.stick.id = null;
    this.input.touch.x = 0;
    this.input.touch.y = 0;
    this.stickEl.classList.add('idle');
    this.knob.style.transform = '';
    this.el.querySelectorAll('button.down').forEach((b) => {
      b.classList.remove('down');
      this.input.keys.delete(b.dataset.k);
    });
  }

  bindStick() {
    const z = this.zone;
    const place = (x, y) => {
      this.stickEl.style.left = `${x}px`;
      this.stickEl.style.top = `${y}px`;
    };
    z.addEventListener('pointerdown', (e) => {
      if (this.stick.id !== null) return;
      e.preventDefault();
      this.stick.id = e.pointerId;
      this.stick.ox = e.clientX;
      this.stick.oy = e.clientY;
      z.setPointerCapture?.(e.pointerId);
      place(e.clientX, e.clientY);
      this.stickEl.classList.remove('idle');
      this.move(e.clientX, e.clientY);
    });
    z.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stick.id) return;
      e.preventDefault();
      this.move(e.clientX, e.clientY);
    });
    const end = (e) => {
      if (e.pointerId !== this.stick.id) return;
      this.stick.id = null;
      this.input.touch.x = 0;
      this.input.touch.y = 0;
      this.knob.style.transform = '';
      this.stickEl.classList.add('idle');
      this.stickEl.style.left = '';
      this.stickEl.style.top = '';
    };
    z.addEventListener('pointerup', end);
    z.addEventListener('pointercancel', end);
    z.addEventListener('lostpointercapture', end);
  }

  move(x, y) {
    let dx = x - this.stick.ox;
    let dy = y - this.stick.oy;
    const d = Math.hypot(dx, dy);
    // past full lock the centre follows the thumb, so swinging back the other
    // way responds at once instead of crossing a dead stretch first
    if (d > STICK_R) {
      const k = (d - STICK_R) / d;
      this.stick.ox += dx * k;
      this.stick.oy += dy * k;
      dx -= dx * k;
      dy -= dy * k;
      this.stickEl.style.left = `${this.stick.ox}px`;
      this.stickEl.style.top = `${this.stick.oy}px`;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const shape = (v) => {
      const a = Math.abs(v);
      return a < DEAD ? 0 : Math.sign(v) * Math.min(1, (a - DEAD) / (1 - DEAD));
    };
    this.input.touch.x = shape(dx / STICK_R);
    this.input.touch.y = shape(dy / STICK_R);
    this.input.markTouch();
  }

  bindButton(b) {
    const code = b.dataset.k;
    const hold = !!b.dataset.hold;
    let id = null;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (id !== null) return;
      id = e.pointerId;
      b.setPointerCapture?.(e.pointerId);
      b.classList.add('down');
      this.input.markTouch();
      this.input.pressed.add(code);
      if (hold) this.input.keys.add(code);
      if (navigator.vibrate) navigator.vibrate(hold ? 6 : 10);
    });
    const up = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      b.classList.remove('down');
      if (hold) this.input.keys.delete(code);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
    // taps must not turn into clicks on whatever is underneath once the HUD hides
    b.addEventListener('click', (e) => e.preventDefault());
  }
}
