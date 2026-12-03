// Keyboard and gamepad. Produces one plain input object per frame.

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();
    this.invertFlip = false;
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      this.pressed.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    this.padPrev = {};
    this.usingPad = false;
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
    let grab = -1;
    if (this.down('KeyJ', 'ShiftLeft')) grab = 0;
    if (this.down('KeyK')) grab = 1;
    if (this.down('KeyL')) grab = 2;
    if (this.down('KeyI')) grab = 3;
    if (this.down('KeyU')) grab = 4;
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
    };

    const p = this.pad();
    if (p) {
      const ax = p.axes;
      const b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
      const bv = (i) => (p.buttons[i] ? p.buttons[i].value : 0);
      const dz = (v) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
      const lx = dz(ax[0] || 0);
      const ly = dz(ax[1] || 0);
      if (lx || ly || p.buttons.some((x) => x.pressed)) this.usingPad = true;
      if (Math.abs(lx) > Math.abs(steer)) steer = lx;
      if (b(14)) steer = -1;
      if (b(15)) steer = 1;
      if (Math.abs(ly) > Math.abs(flip)) flip = ly;
      if (b(12)) flip = -1;
      if (b(13)) flip = 1;
      tuck = tuck || ly < -0.6 || b(12);
      brake = brake || ly > 0.6 || b(13);
      jump = jump || b(0);
      if (b(2)) grab = 0; // X / Square
      if (b(3)) grab = 1; // Y / Triangle
      if (b(1)) grab = 2; // B / Circle
      if (b(4) || bv(6) > 0.4) grab = 3; // LB / LT
      if (b(5) || bv(7) > 0.4) grab = 4; // RB / RT
      const edge = (i) => b(i) && !this.padPrev[i];
      jumpPressed = jumpPressed || edge(0);
      nav.confirm = nav.confirm || edge(0);
      nav.back = nav.back || edge(1);
      nav.pause = nav.pause || edge(9);
      nav.restart = nav.restart || edge(8);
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
    return { steer: Math.max(-1, Math.min(1, steer)), flip, tuck, brake, jump, jumpPressed, grab, nav };
  }
}
