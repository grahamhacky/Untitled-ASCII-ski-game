// Keyboard, gamepad and touch. Produces one plain input object per frame.

import { grabFromButtons } from './gear.js';

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();
    this.invertFlip = false;
    this.grabOrder = [];
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      this.pressed.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('keydown', () => {
      this.setDevice(false);
      this.setTouch(false);
    });
    addEventListener('mousedown', () => this.setDevice(false));
    // the on-screen stick (touch.js) writes here, -1..1 like a pad's left stick
    this.touch = { x: 0, y: 0 };
    this.usingTouch = false;
    this.onTouch = null; // (usingTouch) when touch play starts or stops
    addEventListener('touchstart', () => this.markTouch(), { passive: true, capture: true });
    this.padPrev = {};
    this.usingPad = false;
    this.padStyle = 'xbox';
    this.rumbleOn = true;
    this.look = { x: 0, y: 0 };
    this.onDevice = null; // (usingPad, style) when the active device changes
    this.onConnect = null; // (connected, name)
    addEventListener('gamepadconnected', (e) => {
      this.padStyle = Input.styleOf(e.gamepad);
      if (this.onConnect) this.onConnect(true, Input.nameOf(e.gamepad));
    });
    addEventListener('gamepaddisconnected', (e) => {
      if (this.onConnect) this.onConnect(false, Input.nameOf(e.gamepad));
      if (!this.pad()) this.setDevice(false);
    });
  }

  static styleOf(p) {
    const id = (p && p.id) || '';
    if (/xbox|xinput|045e/i.test(id)) return 'xbox';
    if (/054c|playstation|dualsense|dualshock|^wireless controller/i.test(id)) return 'ps';
    if (/057e|nintendo|pro controller|joy-con/i.test(id)) return 'nintendo';
    return 'xbox';
  }

  static nameOf(p) {
    const s = Input.styleOf(p);
    return s === 'ps' ? 'PlayStation controller' : s === 'nintendo' ? 'Nintendo controller' : 'Controller';
  }

  markTouch() {
    this.setDevice(false);
    this.setTouch(true);
  }

  setTouch(on) {
    if (on === this.usingTouch) return;
    this.usingTouch = on;
    if (this.onTouch) this.onTouch(on);
  }

  setDevice(pad) {
    if (pad) this.setTouch(false);
    if (pad === this.usingPad) return;
    this.usingPad = pad;
    if (this.onDevice) this.onDevice(pad, this.padStyle);
  }

  // dual-motor rumble where the browser supports it; strong and weak are 0..1
  rumble(strong, weak, ms) {
    if (!this.rumbleOn) return;
    const p = this.pad();
    if (!p) {
      // phones: a short buzz for the big hits only (landings, crashes, slams)
      if (this.usingTouch && navigator.vibrate && Math.max(strong, weak) > 0.35) navigator.vibrate(Math.round(Math.min(ms, 220) * Math.max(strong, weak)));
      return;
    }
    try {
      const a = p.vibrationActuator;
      if (a && a.playEffect) {
        a.playEffect(a.effects && a.effects.includes && !a.effects.includes('dual-rumble') && a.effects.includes('trigger-rumble') ? 'trigger-rumble' : 'dual-rumble', {
          startDelay: 0,
          duration: Math.round(ms),
          strongMagnitude: Math.max(0, Math.min(1, strong)),
          weakMagnitude: Math.max(0, Math.min(1, weak)),
        }).catch(() => {});
      } else if (p.hapticActuators && p.hapticActuators[0] && p.hapticActuators[0].pulse) {
        p.hapticActuators[0].pulse(Math.max(strong, weak), ms);
      }
    } catch {
      /* rumble is optional */
    }
  }

  down(...codes) {
    return codes.some((c) => this.keys.has(c));
  }

  hit(...codes) {
    return codes.some((c) => this.pressed.has(c));
  }

  // call once per frame, after reading
  endFrame() {
    this.pressed.clear();
  }

  pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  read() {
    const k = (...c) => (this.down(...c) ? 1 : 0);
    let steer = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft');
    // S pulls back into a backflip, W throws a frontflip
    let flip = k('KeyS', 'ArrowDown') - k('KeyW', 'ArrowUp');
    let tuck = this.down('KeyW', 'ArrowUp');
    let brake = this.down('KeyS', 'ArrowDown');
    let jump = this.down('Space');
    // every grab button held this frame; two together make a combo grab
    const held = new Set();
    if (this.down('KeyJ', 'ShiftLeft')) held.add(0);
    if (this.down('KeyK')) held.add(1);
    if (this.down('KeyL')) held.add(2);
    if (this.down('KeyI')) held.add(3);
    if (this.down('KeyU')) held.add(4);
    let jumpPressed = this.hit('Space');
    const nav = {
      up: this.hit('ArrowUp', 'KeyW'),
      down: this.hit('ArrowDown', 'KeyS'),
      left: this.hit('ArrowLeft', 'KeyA'),
      right: this.hit('ArrowRight', 'KeyD'),
      confirm: this.hit('Enter', 'NumpadEnter'),
      back: this.hit('Escape'),
      pause: this.hit('Escape', 'KeyP'),
      restart: this.hit('KeyR'),
      camera: this.hit('KeyC'),
      locker: this.hit('KeyE'),
    };

    // the touch stick, like a pad's left stick
    const tx = this.touch.x;
    const ty = this.touch.y;
    if (Math.abs(tx) > Math.abs(steer)) steer = tx;
    if (Math.abs(ty) > Math.abs(flip)) flip = ty;
    tuck = tuck || ty < -0.6;
    brake = brake || ty > 0.6;

    const p = this.pad();
    if (!p) {
      this.look.x = 0;
      this.look.y = 0;
    }
    if (p) {
      const ax = p.axes;
      const b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
      const bv = (i) => (p.buttons[i] ? p.buttons[i].value : 0);
      const dz = (v) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
      const lx = dz(ax[0] || 0);
      const ly = dz(ax[1] || 0);
      const rx = dz(ax[2] || 0);
      const ry = dz(ax[3] || 0);
      this.look.x = rx;
      this.look.y = ry;
      if (lx || ly || rx || ry || p.buttons.some((x) => x.pressed)) {
        this.padStyle = Input.styleOf(p);
        this.setDevice(true);
      }
      if (Math.abs(lx) > Math.abs(steer)) steer = lx;
      if (b(14)) steer = -1;
      if (b(15)) steer = 1;
      if (Math.abs(ly) > Math.abs(flip)) flip = ly;
      if (b(12)) flip = -1;
      if (b(13)) flip = 1;
      tuck = tuck || ly < -0.6 || b(12);
      brake = brake || ly > 0.6 || b(13);
      jump = jump || b(0);
      if (b(2)) held.add(0); // X / Square
      if (b(3)) held.add(1); // Y / Triangle
      if (b(1)) held.add(2); // B / Circle
      if (b(4) || bv(6) > 0.4) held.add(3); // LB / LT
      if (b(5) || bv(7) > 0.4) held.add(4); // RB / RT
      const edge = (i) => b(i) && !this.padPrev[i];
      jumpPressed = jumpPressed || edge(0);
      nav.confirm = nav.confirm || edge(0);
      nav.back = nav.back || edge(1);
      nav.pause = nav.pause || edge(9);
      nav.restart = nav.restart || edge(8);
      nav.locker = nav.locker || edge(3);
      nav.camera = nav.camera || edge(11); // right stick click cycles the camera
      // menu navigation from the stick and d-pad
      const stickEdge = (dir, v) => {
        const was = this.padPrev['s' + dir];
        this.padPrev['s' + dir] = v;
        return v && !was;
      };
      nav.up = nav.up || edge(12) || stickEdge('u', ly < -0.6);
      nav.down = nav.down || edge(13) || stickEdge('d', ly > 0.6);
      nav.left = nav.left || edge(14) || stickEdge('l', lx < -0.6);
      nav.right = nav.right || edge(15) || stickEdge('r', lx > 0.6);
      for (let i = 0; i < p.buttons.length; i++) this.padPrev[i] = b(i);
    }
    if (this.invertFlip) flip = -flip;
    // the button held longest decides a single grab, so pressing a second
    // button mid-grab turns it into the combination
    for (const i of [...this.grabOrder]) if (!held.has(i)) this.grabOrder.splice(this.grabOrder.indexOf(i), 1);
    for (const i of held) if (!this.grabOrder.includes(i)) this.grabOrder.push(i);
    const grab = grabFromButtons(this.grabOrder);
    return { steer: Math.max(-1, Math.min(1, steer)), flip, tuck, brake, jump, jumpPressed, grab, nav };
  }
}
