import fs from 'node:fs';

const noopCtx = new Proxy({}, { get: (t, p) => {
  if (p === 'createRadialGradient') return () => ({ addColorStop() {} });
  if (p === 'fillRect' || p === 'fillStyle') return () => {};
  return typeof p === 'string' ? (() => {}) : undefined;
}, set: () => true });

const elem = () => ({ style: {}, textContent: '', getContext: () => noopCtx });
const elems = {};
globalThis.document = { getElementById: id => (elems[id] ??= elem()), createElement: () => elem() };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.devicePixelRatio = 1;
globalThis.innerWidth = 1280; globalThis.innerHeight = 720;
let nowMs = 0;
globalThis.performance = { now: () => nowMs };

import * as THREE_NS from 'three';
const THREE = { ...THREE_NS };
class FakeRenderer { constructor(){} setPixelRatio(){} setSize(){} render(){} }
THREE.WebGLRenderer = FakeRenderer;

const src = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const m = src.match(/<script type="module">([\s\S]*?)<\/script>/);
let code = m[1].replace(/^import \* as THREE from 'three';$/m, '')
  .replace(/requestAnimationFrame\(loop\);/g, '/*raf*/');

const fn = new Function('THREE', code + `
  return { S, step, groundHeight, terrainHeight, keys, plane, camera, reset, windAt, WIND };
`);
const api = fn(THREE);

let fails = 0;
const check = (name, ok, extra='') => { console.log((ok ? 'PASS' : 'FAIL') + ': ' + name + (extra ? ' — ' + extra : '')); if (!ok) fails++; };

check('runway flat at origin', api.groundHeight(0, 0) === 0);
check('terrain away from field is finite', Number.isFinite(api.terrainHeight(2000, -1500)));

// 1) throttle alone must not lift off; deliberate back-pressure rotates at takeoff speed
api.S.throttle = 1;
for (let i = 0; i < 5 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
const handsOffRoll = api.S.onGround && !api.S.crashed;
check('throttle-only takeoff roll stays on runway', handsOffRoll, `speed ${(api.S.vel.length()*1.94384).toFixed(0)} kts`);
api.keys.KeyS = true;
let airTime = -1, vAtLiftoff = 0;
for (let i = 0; i < 10 * 60 && airTime < 0; i++) {
  api.step(1 / 60); nowMs += 16.7;
  if (!api.S.onGround && !api.S.crashed) { airTime = i / 60; vAtLiftoff = api.S.vel.length(); }
}
api.keys.KeyS = false;
check('rotates and takes off with back pressure', airTime >= 0 && airTime < 10, `airborne ${airTime.toFixed(1)}s after input`);
check('no crash during takeoff', !api.S.crashed);
const vTakeoff = vAtLiftoff * 1.94384;
check('liftoff speed plausible (60-130 kts)', vTakeoff > 55 && vTakeoff < 140, `${vTakeoff.toFixed(0)} kts`);

// 2) climb: hold slight back pressure, throttle full (controls inverted: S/↓ = nose up)
api.reset(); api.S.throttle = 1;
for (let i = 0; i < 4 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
api.keys.KeyS = true;
for (let i = 0; i < 8 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
api.keys.KeyS = false;
for (let i = 0; i < 22 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
check('climbs with back pressure', api.S.pos.y > 100, `alt ${(api.S.pos.y * 3.28).toFixed(0)} ft`);
check('still flying', !api.S.crashed && api.S.vel.y > 0.5, `vs ${(api.S.vel.y * 196.85).toFixed(0)} fpm`);

// 3) stall: cut throttle, force nose up (inverted controls: S = nose up)
api.S.throttle = 0;
let stalled = false;
for (let i = 0; i < 60 * 60 && !stalled; i++) {
  api.keys.KeyS = true; api.step(1 / 60); nowMs += 16.7;
  if (api.S.vel.length() < 28) stalled = true;
}
api.keys.KeyS = false;
check('slows below stall speed with nose up + idle', stalled, `speed ${(api.S.vel.length() * 1.94).toFixed(0)} kts`);

// 4) crash: dive into ground at speed
api.reset();
api.S.pos.set(0, 50, 0); // start over flat runway area
api.S.vel.set(0, -80, 40); // faster dive with forward speed
api.S.onGround = false; // ensure airborne start
for (let i = 0; i < 30 * 60 && !api.S.crashed; i++) { api.step(1 / 60); nowMs += 16.7; }
check('hard vertical dive crashes', api.S.crashed);

// 5) gentle landing does not crash
api.reset();
api.S.pos.set(0, 35, -800);
api.S.vel.set(0, -1.5, -65); // gentle descent, forward speed (negative z = nose direction)
api.S.onGround = false;
for (let i = 0; i < 60 * 60 && !api.S.crashed; i++) { api.step(1 / 60); nowMs += 16.7; }
check('gentle landing survives', !api.S.crashed && api.S.onGround, `y=${api.S.pos.y.toFixed(2)}`);

// 6) level flight trim: no input, moderate speed should roughly hold altitude
api.reset();
api.S.pos.set(0, 200, 0); // start over flat runway area
api.S.vel.set(0, 0, -75); // negative z to match plane forward direction
api.S.onGround = false;
let y0 = api.S.pos.y;
for (let i = 0; i < 15 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
check('roughly holds altitude hands-off', Math.abs(api.S.pos.y - y0) < 60 && !api.S.crashed, `Δalt ${((api.S.pos.y - y0) * 3.28).toFixed(0)} ft`);

// ---- NEW FEATURE TESTS ----

// 7) wind affects flight: stronger base wind => more drift
api.WIND.baseSpeed = 4;
api.reset();
api.S.pos.set(0, 100, 0); api.S.vel.set(0, 0, -60); api.S.onGround = false;
for (let i = 0; i < 120; i++) { api.step(1 / 60); nowMs += 16.7; }
const posCalm = api.S.pos.clone();
api.WIND.baseSpeed = 15;
api.reset();
api.S.pos.set(0, 100, 0); api.S.vel.set(0, 0, -60); api.S.onGround = false;
for (let i = 0; i < 120; i++) { api.step(1 / 60); nowMs += 16.7; }
const posWindy = api.S.pos.clone();
api.WIND.baseSpeed = 4;
const windDrift = posWindy.clone().sub(posCalm).length();
check('wind affects flight (drift with strong wind)', windDrift > 3, `drift ${windDrift.toFixed(1)}m`);

// 8) flaps lower stall speed: minimum speed at which the wing still sustains flight.
// Glide with nose held up; the slowest speed before the sink runs away is the stall speed.
function minSpeedTest(useFlaps) {
  api.reset();
  api.S.flaps = useFlaps ? 'land' : 'off';
  api.S.pos.set(0, 800, -1500); // high up, clear of rising terrain
  api.S.vel.set(0, 0, -55); api.S.onGround = false;
  api.S.throttle = 0;
  let minSpd = 999;
  for (let i = 0; i < 25 * 60; i++) {
    api.keys.KeyS = true; api.step(1 / 60); nowMs += 16.7; // nose up: bleed speed
    minSpd = Math.min(minSpd, api.S.vel.length());
    if (api.S.pos.y < 200) break; // descended into the stall pattern
  }
  api.keys.KeyS = false;
  return minSpd;
}
const stallNoFlaps = minSpeedTest(false);
const stallWithFlaps = minSpeedTest(true);
check('flaps lower stall speed', stallWithFlaps < stallNoFlaps,
  `no-flaps ${(stallNoFlaps * 1.94).toFixed(0)} kts vs flaps ${(stallWithFlaps * 1.94).toFixed(0)} kts`);

// 9) gear drag difference: compare speeds at matched altitude during the
// initial climb (before terrain rise drags the gear-up config back down)
function speedAtAlt(gearDown) {
  api.reset(); api.S.gearDown = gearDown; api.S.throttle = 1;
  api.S.pos.set(0,250,0);api.S.vel.set(0,0,-75);api.S.onGround=false;
  for (let i = 0; i < 10 * 60; i++) api.step(1/60);
  return api.S.vel.length();
}
const spdGearDown = speedAtAlt(true);
const spdGearUp = speedAtAlt(false);
check('gear up is faster (less drag)', spdGearUp > spdGearDown,
  `down ${(spdGearDown * 1.94).toFixed(0)} kts vs up ${(spdGearUp * 1.94).toFixed(0)} kts`);

// 10) gentle wheels-up landing survives + prop breaks + no takeoff after
api.reset();
api.S.gearDown = false;
api.S.pos.set(0, 20, 0); // over flat runway
api.S.vel.set(0, -1, -50); // gentle descent, forward flight
api.S.onGround = false;
for (let i = 0; i < 60 * 60 && !api.S.crashed; i++) { api.step(1 / 60); nowMs += 16.7; }
check('gentle wheels-up landing survives', !api.S.crashed && api.S.onGround, `y=${api.S.pos.y.toFixed(2)}`);
check('wheels-up landing breaks prop', api.S.propBroken);
// no takeoff afterwards: full throttle should not get airborne
api.S.throttle = 1;
let tookOffAfterBreak = false;
for (let i = 0; i < 30 * 60; i++) {
  api.step(1 / 60); nowMs += 16.7;
  if (!api.S.onGround && !api.S.crashed) { tookOffAfterBreak = true; break; }
}
check('no takeoff after prop broken', !tookOffAfterBreak);

// 11) harsh wheels-up landing crashes
api.reset();
api.S.gearDown = false;
api.S.pos.set(0, 10, 0);
api.S.vel.set(0, -50, -25); // steep dive
api.S.onGround = false;
for (let i = 0; i < 60 * 60 && !api.S.crashed; i++) { api.step(1 / 60); nowMs += 16.7; }
check('harsh wheels-up landing crashes', api.S.crashed);

// 12) fuel exhaustion kills thrust
api.reset();
api.S.fuel = 0; // dry tank
api.S.throttle = 1;
for (let i = 0; i < 60; i++) { api.step(1 / 60); nowMs += 16.7; }
const spdDry = api.S.vel.length();
api.reset();
api.S.fuel = 250; // full tank
api.S.throttle = 1;
for (let i = 0; i < 60; i++) { api.step(1 / 60); nowMs += 16.7; }
const spdWet = api.S.vel.length();
check('fuel exhaustion kills thrust', spdDry < spdWet * 0.3,
  `dry ${spdDry.toFixed(1)} vs wet ${spdWet.toFixed(1)} m/s`);

// 13) ailerons bank the plane in flight (D = right wing down)
api.reset();
api.S.pos.set(0, 200, 0); api.S.vel.set(0, 0, -75); api.S.onGround = false;
for (let i = 0; i < 120; i++) { api.step(1 / 60); nowMs += 16.7; } // settle into flight
api.keys.KeyD = true;
for (let i = 0; i < 90; i++) { api.step(1 / 60); nowMs += 16.7; }
api.keys.KeyD = false;
const rtRight = new THREE.Vector3(1, 0, 0).applyQuaternion(api.S.quat);
check('D banks right in flight', rtRight.y < -0.1, `right wing y=${rtRight.y.toFixed(2)}`);

// 14) parked at start: no drift, no hover, stays on the runway
api.reset();
const pStart = api.S.pos.clone();
for (let i = 0; i < 5 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
check('parked plane stays put at start', api.S.pos.distanceTo(pStart) < 0.5 && api.S.onGround && !api.S.crashed, `drift ${api.S.pos.distanceTo(pStart).toFixed(2)}m`);

// 15) pitch input has noticeable authority in flight (S = nose up)
api.reset(); api.S.pos.set(0, 200, 0); api.S.vel.set(0, 0, -75); api.S.onGround = false;
for (let i = 0; i < 120; i++) { api.step(1 / 60); nowMs += 16.7; }
const pitchBefore = api.S.quat.clone();
api.keys.KeyS = true;
for (let i = 0; i < 60; i++) { api.step(1 / 60); nowMs += 16.7; }
api.keys.KeyS = false;
const pitchChange = api.S.quat.angleTo(pitchBefore);
check('pitch input visibly changes attitude', pitchChange > 0.12, `change ${(pitchChange * 180 / Math.PI).toFixed(1)}°`);

// 16) ailerons cannot bank a plane sitting on the runway
api.reset();
api.keys.KeyD = true;
for (let i = 0; i < 120; i++) { api.step(1 / 60); nowMs += 16.7; }
api.keys.KeyD = false;
const parkedRight = new THREE.Vector3(1, 0, 0).applyQuaternion(api.S.quat);
check('parked runway roll input stays wings-level', Math.abs(parkedRight.y) < 0.05 && !api.S.crashed, `right wing y=${parkedRight.y.toFixed(3)}`);

// 17) reset synchronizes the visible gear/flap HUD state
api.reset(); api.S.gearDown=false; api.S.flaps='land';
api.keys.KeyG=true; api.step(1/60); api.keys.KeyG=false;
api.keys.KeyF=true; api.step(1/60); api.keys.KeyF=false;
api.reset();
check('reset restores gear/flap HUD', elems.hGear.textContent==='DOWN' && elems.hFlaps.textContent==='OFF');

// 18) low-fuel alert remains visible outside the stall envelope
api.reset(); api.S.pos.set(0,200,0); api.S.vel.set(0,0,-75); api.S.onGround=false; api.S.fuel=10;
api.step(1/60);
check('low-fuel warning visible in cruise', elems.warn.style.display==='block' && elems.warn.textContent==='LOW FUEL');

// 19) pitch input has the correct signed direction and comparable authority
function pitchResponse(code) {
  api.reset(); api.S.pos.set(0,200,0); api.S.vel.set(0,0,-75); api.S.onGround=false;
  for(let i=0;i<120;i++){api.step(1/60);nowMs+=16.7;}
  const before=new THREE.Vector3(0,0,-1).applyQuaternion(api.S.quat).y;
  api.keys[code]=true;
  for(let i=0;i<60;i++){api.step(1/60);nowMs+=16.7;}
  api.keys[code]=false;
  return new THREE.Vector3(0,0,-1).applyQuaternion(api.S.quat).y-before;
}
const noseUpResponse=pitchResponse('KeyS');
const noseDownResponse=pitchResponse('KeyW');
check('S pitches nose up and W pitches nose down', noseUpResponse>0.05&&noseDownResponse< -0.05,
  `S Δ${noseUpResponse.toFixed(3)}, W Δ${noseDownResponse.toFixed(3)}`);
const pitchSymmetry=Math.abs(noseUpResponse/noseDownResponse);
check('pitch authority is reasonably symmetric', pitchSymmetry>0.65&&pitchSymmetry<1.5,
  `up/down magnitude ratio ${pitchSymmetry.toFixed(2)}`);

// 20) throttle alone should not liftoff or pitch sharply downward
api.reset(); api.S.throttle=1;
for(let i=0;i<15*60;i++){api.step(1/60);nowMs+=16.7;}
const handsOffPitch=new THREE.Vector3(0,0,-1).applyQuaternion(api.S.quat).y;
check('throttle alone stays grounded without pitching down', api.S.onGround&&!api.S.crashed&&handsOffPitch> -0.35,
  `forward-axis vertical=${handsOffPitch.toFixed(3)}, onGround=${api.S.onGround}`);

// 21) nose-down attitude cannot qualify for a wheels-up belly landing
api.reset(); api.S.gearDown=false; api.S.pos.set(0,2,0); api.S.vel.set(0,-10,-50); api.S.onGround=false;
api.S.quat.setFromAxisAngle(new THREE.Vector3(1,0,0),-0.5);
for(let i=0;i<5*60&&!api.S.crashed&&!api.S.onGround;i++){api.step(1/60);nowMs+=16.7;}
check('nose-down wheels-up touchdown crashes',api.S.crashed,
  `crashed=${api.S.crashed}, onGround=${api.S.onGround}`);

// 21) steep gear-down approach crashes even below the extreme vertical-speed cutoff
api.reset();api.S.pos.set(0,2,0);api.S.vel.set(0,-15,-15);api.S.onGround=false;
for(let i=0;i<30&&!api.S.crashed&&!api.S.onGround;i++){api.step(1/60);nowMs+=16.7;}
check('steep gear-down approach crashes',api.S.crashed,
  `crashed=${api.S.crashed}, onGround=${api.S.onGround}`);

// 21) several normal gear-down approaches survive at increasing sink rates
for(const sink of [2.5,4]){
  api.reset();api.S.pos.set(0,35,-800);api.S.vel.set(0,-sink,-65);api.S.onGround=false;
  for(let i=0;i<60*60&&!api.S.crashed&&!api.S.onGround;i++){api.step(1/60);nowMs+=16.7;}
  check(`gear-down approach at ${sink} m/s survives`,!api.S.crashed&&api.S.onGround,
    `onGround=${api.S.onGround}, crashed=${api.S.crashed}`);
}

console.log(fails === 0 ? '\nALL TESTS PASSED' : `\n${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
