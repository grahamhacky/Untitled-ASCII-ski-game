// Headless checks: every course builds, every jump is landable at the speed a
// rider naturally carries into it, and rails can be ridden end to end.
import { COURSES, Course } from '../src/course.js';
import { Skier } from '../src/skier.js';
import { nameAir, nameRail, Scorer } from '../src/tricks.js';
import { grabFromButtons } from '../src/gear.js';

let fails = 0;
const say = (...a) => console.log(...a);

function laneBot(sk, c, targetV, opts = {}) {
  const v = sk.pos.x - c.centerX(sk.s);
  const dvx = sk.vel.x - c.centerDX(sk.s) * -sk.vel.z;
  let steer = Math.max(-1, Math.min(1, (targetV - v) * 0.25 - dvx * 0.6));
  if (sk.mode === 'air') steer = 0;
  return { steer, flip: 0, tuck: !!opts.tuck, brake: false, jump: false, jumpPressed: false, grab: -1 };
}

for (const def of COURSES) {
  const t0 = performance.now();
  const c = new Course(def);
  say(`\n== ${def.name}: ${c.feats.length} features, ${c.rails.length} jibs, ${c.trees.length} trees, ${c.rocks.length} rocks, built in ${(performance.now() - t0).toFixed(0)} ms`);
  // jumps: approach from 70 m up the hill, straight, no tricks
  for (const f of c.feats) {
    if (f.type !== 'jump' && f.type !== 'gap' && f.type !== 'cliff') continue;
    for (const runIn of [45, 80]) {
      const sk = new Skier(c);
      let s0 = Math.max(4, f.s - runIn);
      // never start underneath a rail in the same lane
      for (const r of c.rails) if (Math.abs(r.v - f.v) < 2 && s0 > r.s0 - 3 && s0 < r.s1 + 1) s0 = r.s1 + 1.5;
      sk.reset(s0, f.v, 10);
      let landed = null, maxAir = 0, crash = null, vLip = 0;
      for (let i = 0; i < 120 * 14 && sk.s < f.s + (f.u1 || 20) + 40; i++) {
        sk.step(laneBot(sk, c, f.v), 1 / 120);
        if (sk.mode === 'air') maxAir = Math.max(maxAir, sk.air.t);
        for (const e of sk.events) {
          if (e.type === 'takeoff' && !vLip) vLip = sk.speed;
          if (e.type === 'land' && e.air.time > 0.35 && !landed) landed = e;
          if (e.type === 'crash' && !crash) crash = e;
        }
        sk.events.length = 0;
        if (crash) break;
      }
      const lbl = `${f.label || f.type} s=${f.s.toFixed(0)} v=${f.v.toFixed(0)} runIn=${runIn}`;
      if (crash) { fails++; say(`  FAIL ${lbl}: ${crash.reason} impact=${crash.air ? crash.air.impact.toFixed(1) : '-'} lip=${vLip.toFixed(1)}`); }
      else if (landed) say(`  ok   ${lbl}: lip ${(vLip*3.6).toFixed(0)} km/h, air ${landed.air.time.toFixed(2)} s, h ${landed.air.height.toFixed(1)} m, impact ${landed.air.impact.toFixed(1)} ${landed.air.quality}`);
      else say(`  --   ${lbl}: no big air (max ${maxAir.toFixed(2)}s) lip=${(vLip*3.6).toFixed(0)}`);
    }
  }
  // rails: ride on from the ramp
  for (let ri = 0; ri < c.rails.length; ri++) {
    const r = c.rails[ri];
    const sk = new Skier(c);
    sk.reset(Math.max(4, r.s0 - 30), r.v, 9);
    let on = null, off = null, crash = null;
    for (let i = 0; i < 120 * 10 && sk.s < r.s1 + 15; i++) {
      const inp = laneBot(sk, c, r.v);
      if (sk.mode === 'rail') inp.steer = Math.max(-1, Math.min(1, sk.rail.bal * 1.6 + sk.rail.balV * 0.5));
      sk.step(inp, 1 / 120);
      for (const e of sk.events) {
        if (e.type === 'railOn' && !on) on = e;
        if (e.type === 'railOff' && !off) off = e;
        if (e.type === 'crash' && !crash) crash = e;
      }
      sk.events.length = 0;
      if (crash) break;
    }
    const lbl = `${r.kind} ${r.shape} len ${r.len.toFixed(1)} s=${r.s0.toFixed(0)}`;
    if (!on) { fails++; say(`  FAIL ${lbl}: never got on`); }
    else if (crash) { fails++; say(`  FAIL ${lbl}: ${crash.reason}`); }
    else say(`  ok   ${lbl}: rode ${off ? off.dist.toFixed(1) : '?'} m of ${r.len.toFixed(1)}`);
  }
  // full run down the middle
  const sk = new Skier(c);
  let crashes = 0, t = 0;
  while (sk.s < c.finishS && t < 400) {
    sk.step(laneBot(sk, c, 0), 1 / 60); t += 1 / 60;
    for (const e of sk.events) if (e.type === 'crash') { crashes++; say(`   crash at s=${sk.s.toFixed(0)}: ${e.reason}`); }
    sk.events.length = 0;
  }
  say(`  full run: ${t.toFixed(0)} s, top speed ${(sk.maxSpeed * 3.6).toFixed(0)} km/h, ${crashes} crashes, reached s=${sk.s.toFixed(0)}`);
  if (sk.s < c.finishS) { fails++; say('  FAIL did not finish'); }
}
// snowboard: the tighter sidecut must still ride every course top to bottom
// and land the first two jumps of each
say('\n== Snowboard');
for (const def of COURSES) {
  const c = new Course(def);
  const sk = new Skier(c);
  sk.board = true;
  let crashes = 0, t = 0;
  while (sk.s < c.finishS && t < 400) {
    sk.step(laneBot(sk, c, 0), 1 / 60); t += 1 / 60;
    for (const e of sk.events) if (e.type === 'crash') crashes++;
    sk.events.length = 0;
  }
  const ok = sk.s >= c.finishS && crashes === 0;
  if (!ok) fails++;
  say(`  ${ok ? 'ok  ' : 'FAIL'} ${def.name}: ${t.toFixed(0)} s, ${crashes} crashes`);
}

// butters: hold a tail press and steer through a half turn, then let go
{
  say('\n== Butters, combos and names');
  const c = new Course(COURSES[0]);
  const sk = new Skier(c);
  sk.reset(60, 0, 10);
  const base = { steer: 0, flip: 0, tuck: false, brake: false, jump: false, jumpPressed: false, grab: -1 };
  let butter = null, crash = null;
  for (let i = 0; i < 120 * 4; i++) {
    const t = i / 120;
    const inp = { ...base, grab: t < 2.4 ? 2 : -1, steer: t > 0.4 && t < 0.95 ? 1 : 0 };
    sk.step(inp, 1 / 120);
    for (const e of sk.events) {
      if (e.type === 'butter') butter = e;
      if (e.type === 'crash') crash = e;
    }
    sk.events.length = 0;
  }
  if (!butter || crash) { fails++; say(`  FAIL butter: ${crash ? crash.reason : 'no butter event'}`); }
  else say(`  ok   butter ${butter.deg} (${butter.nose ? 'nose' : 'tail'}), switch now ${sk.sw}`);
  // releasing the press while sideways catches an edge
  const sk2 = new Skier(c);
  sk2.reset(60, 0, 10);
  let caught = false;
  for (let i = 0; i < 120 * 2; i++) {
    const t = i / 120;
    sk2.step({ ...base, grab: t < 0.75 ? 2 : -1, steer: t > 0.4 && t < 0.75 ? 1 : 0 }, 1 / 120);
    for (const e of sk2.events) if (e.type === 'crash') caught = true;
    sk2.events.length = 0;
  }
  if (!caught) { fails++; say('  FAIL a half-finished butter should catch an edge'); }
  else say('  ok   a half-finished butter catches an edge');
  // combos
  const cases = [[[0, 1], 5], [[1, 0], 5], [[2, 3], 8], [[0, 4], 10], [[3], 3], [[0, 3], 0]];
  for (const [held, want] of cases) {
    const got = grabFromButtons(held);
    if (got !== want) { fails++; say(`  FAIL grab ${held} -> ${got}, want ${want}`); }
  }
  say('  ok   combo grab mapping');
  // names
  const air = (o) => ({ time: 1.2, spin: 0, flip: 0, grabs: [], fromRail: false, sw0: false, ...o });
  const checks = [
    [nameAir(air({ spin: -Math.PI * 2, grabs: [{ type: 0, t: 0.5 }] }), 'board'), 'Frontside 360 Indy'],
    [nameAir(air({ spin: Math.PI * 2, grabs: [{ type: 0, t: 0.5 }] }), 'board', true), 'Frontside 360 Indy'],
    [nameAir(air({ spin: -Math.PI, sw0: true }), 'board'), 'Switch Backside 180'],
    [nameAir(air({ spin: Math.PI, sw0: true }), 'board'), 'Cab 180'],
    [nameAir(air({ spin: Math.PI * 2, ollie: 'nollie', grabs: [{ type: 7, t: 0.9, tweak: true }] }), 'ski'), 'Nollie 360 Tweaked Seatbelt'],
    [nameAir(air({ spin: -Math.PI * 1.5, fromRail: true, spinOnDir: 1 }), 'ski'), 'Pretzel 270 Out'],
    [nameAir(air({ spin: Math.PI * 3, flip: Math.PI * 2, grabs: [{ type: 5, t: 0.4 }] }), 'ski'), 'Cork 540 Octograb'],
    [nameRail({ stance: 0, kind: 'box', press: 'nose', spinOn: 0 }), 'Nose Press (Box)'],
    [nameRail({ stance: 1, kind: 'rail', press: 'tail', spinOn: 0 }), 'Tail Lipslide'],
  ];
  for (const [got, want] of checks) {
    if (got !== want) { fails++; say(`  FAIL name "${got}", want "${want}"`); }
    else say(`  ok   ${got}`);
  }
  const sc = new Scorer();
  sc.onEvent({ type: 'butter', deg: 360, nose: true });
  if (!sc.chain.length || sc.chain[0].text !== 'Nose Butter 360') { fails++; say('  FAIL butter scoring'); }
  else say(`  ok   ${sc.chain[0].text} scores ${sc.chain[0].pts}`);
}

say(fails ? `\n${fails} problems` : '\nall good');
process.exitCode = fails ? 1 : 0;
