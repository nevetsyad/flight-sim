import fs from 'node:fs';
import * as THREE from 'three';
import { createFlightSim, AOA_STALL, AOA_STALL_FLAP, RUNWAYS, HANGARS, TREE_OBSTACLES, runwayAt, papiWhiteCount } from '../src/sim.js';
import { pointerStick, gamepadStick } from '../src/controls.js';

const elem = () => ({ style: {}, textContent: '', getContext: () => ({}) });
const elems = {};
globalThis.document = { getElementById: id => (elems[id] ??= elem()), createElement: () => elem() };

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const api = createFlightSim(document, {});
let nowMs = 0;

let fails = 0;
const check = (name, ok, extra='') => { console.log((ok ? 'PASS' : 'FAIL') + ': ' + name + (extra ? ' — ' + extra : '')); if (!ok) fails++; };

check('page and tests share createFlightSim', page.includes("from './src/sim.js'") && page.includes('createFlightSim') && !page.includes('function step('));
check('page imports mouse and gamepad controls', page.includes("from './src/controls.js'") && page.includes('pointerStick') && page.includes('gamepadStick'));
const pointerFull = pointerStick(150, -150), pointerCenter = pointerStick(4, 3);
check('mouse drag maps to normalized pitch and roll', pointerFull.pitch > 0.98 && pointerFull.roll > 0.98 && pointerFull.yaw === 0);
check('mouse drag deadzone recenters', pointerCenter.pitch === 0 && pointerCenter.roll === 0);
const padAxes = gamepadStick([{ connected: true, axes: [0.53, -0.48, 0.15] }]);
check('gamepad maps left stick to pitch/roll and right X to rudder', padAxes && padAxes.roll > 0.4 && padAxes.pitch > 0.4 && padAxes.yaw > 0);
check('centered gamepad leaves keyboard controls available', gamepadStick([{ connected: true, axes: [0, 0, 0] }]) === null);
const cameraPresent = page.slice(page.indexOf('present({dt,speed,engineOut,fwd,up}') );
check('chase camera levels horizon and cockpit camera follows bank',
  cameraPresent.indexOf('camera.up.set(0,1,0)') < cameraPresent.indexOf('camera.up.copy(up)') &&
  cameraPresent.includes('chase view keeps a world-level horizon') && cameraPresent.includes('cockpit view banks with the aircraft'));
check('help states the flight envelope and runway pattern cues',
  page.includes('Cruise is about 145 kts') && page.includes('50 kts clean / 42 kts with landing flaps') && page.includes('Two crossing runways') && page.includes('downwind, base, and final'));
check('field defines two usable crosswind runways', RUNWAYS.length===2 && runwayAt(100,100)?.id==='09/27' && runwayAt(0,180)?.id==='36/18');
check('rendered scenery uses shared runway, tree, and hangar data',
  page.includes('RUNWAYS, HANGARS, TREE_OBSTACLES') && page.includes('papiWhiteCount') && page.includes('updatePapis()') && page.includes('papiLamps'));
check('PAPI colors encode high/on/low glide paths', papiWhiteCount(4)===4 && papiWhiteCount(3.3)===3 && papiWhiteCount(3)===2 && papiWhiteCount(2.6)===1 && papiWhiteCount(2.4)===0);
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
check('liftoff speed plausible (70-95 kts)', vTakeoff > 70 && vTakeoff < 95, `${vTakeoff.toFixed(0)} kts`);

// 2) full throttle, rotate at 75 kt, then stick free. The climb is excess thrust.
api.reset();
api.WIND.baseSpeed = 0;
api.S.throttle = 1;
let lifted = false;
for (let i = 0; i < 25 * 60 && !lifted; i++) {
  const ias = api.S.vel.length() * 1.94384;
  api.keys.KeyS = api.S.onGround && ias >= 75;
  api.step(1 / 60); nowMs += 16.7;
  if (!api.S.onGround && !api.S.crashed) lifted = true;
}
api.keys.KeyS = false;
for (let i = 0; i < 20 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
api.WIND.baseSpeed = 4;
check('climbs with full throttle hands-off', lifted && api.S.pos.y > 40 && !api.S.crashed && !api.S.onGround,
  `alt ${(api.S.pos.y * 3.28).toFixed(0)} ft`);
check('still climbing', !api.S.crashed && api.S.vel.y > 0.3, `vs ${(api.S.vel.y * 196.85).toFixed(0)} fpm`);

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
api.S.pos.set(0, 15, 200);
api.S.vel.set(0, -2.5, -55); // gentle descent onto the clear 36/18 runway
api.S.onGround = false;
for (let i = 0; i < 60 * 60 && !api.S.crashed; i++) { api.step(1 / 60); nowMs += 16.7; }
check('gentle landing survives', !api.S.crashed && api.S.onGround, `y=${api.S.pos.y.toFixed(2)}`);

// 6) idle glide must descend. A powered cruise is what holds altitude.
api.reset();
api.WIND.baseSpeed = 0;
api.S.pos.set(0, 400, 0);
api.S.vel.set(0, 0, -50);
api.S.onGround = false;
api.S.throttle = 0;
api.S.gearDown = false;
const glideY = api.S.pos.y;
for (let i = 0; i < 15 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
const glideUp = new THREE.Vector3(0, 1, 0).applyQuaternion(api.S.quat);
check('idle glide descends without flipping', api.S.pos.y < glideY - 30 && glideUp.y > 0.7 && !api.S.crashed,
  `Δalt ${((api.S.pos.y - glideY) * 3.28).toFixed(0)} ft`);
api.reset();
api.WIND.baseSpeed = 0;
api.S.pos.set(0, 800, 0);
api.S.vel.set(0, 0, -56);
api.S.onGround = false;
api.S.throttle = 0.75;
api.S.gearDown = false;
const cruiseY = api.S.pos.y;
for (let i = 0; i < 20 * 60; i++) { api.step(1 / 60); nowMs += 16.7; }
const cruiseKt = api.S.vel.length() * 1.94384;
api.WIND.baseSpeed = 4;
check('75% power cruises near 145 kt', Math.abs(api.S.pos.y - cruiseY) < 40 && cruiseKt > 132 && cruiseKt < 160 && !api.S.crashed,
  `${cruiseKt.toFixed(0)} kt, Δalt ${((api.S.pos.y - cruiseY) * 3.28).toFixed(0)} ft`);

// 6b) top speed: full power in a dive builds well past the old ~125 kt ceiling
api.reset(); api.WIND.baseSpeed = 0;
api.S.pos.set(0, 2500, 0); api.S.vel.set(0, -12, -70); api.S.onGround = false;
api.S.throttle = 1; api.S.gearDown = false;
let vmax = 0;
for (let i = 0; i < 90 * 60; i++) { api.step(1 / 60); nowMs += 16.7; vmax = Math.max(vmax, api.S.vel.length()); }
check('full power dive reaches high speed', vmax * 1.94384 > 150, `vmax ${(vmax * 1.94384).toFixed(0)} kts`);
api.WIND.baseSpeed = 4;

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
check('wind affects flight (drift with strong wind)', windDrift > 1.5, `drift ${windDrift.toFixed(1)}m`);

// 8) 1g stall: nose level, flight path at the stall angle, no thrust.
// The old check recorded the slowest speed during a departure (both ~18 kt).
function oneGStallKt(flaps) {
  const aoa = flaps ? AOA_STALL_FLAP : AOA_STALL;
  for (let kts = 40; kts <= 70; kts++) {
    api.reset();
    api.WIND.baseSpeed = 0;
    api.S.pos.set(0, 1500, 0);
    api.S.onGround = false;
    api.S.throttle = 0;
    api.S.gearDown = false;
    api.S.flaps = flaps ? 'land' : 'off';
    api.S.quat.identity();
    const speed = kts / 1.94384;
    api.S.vel.set(0, -speed * Math.sin(aoa), -speed * Math.cos(aoa));
    const vy0 = api.S.vel.y;
    api.step(1 / 60);
    if ((api.S.vel.y - vy0) * 60 >= -1) return kts;
  }
  return 99;
}
const stallClean = oneGStallKt(false);
const stallFlaps = oneGStallKt(true);
api.WIND.baseSpeed = 4;
check('flaps lower the 1g stall by at least 5 kt',
  stallClean >= 48 && stallClean <= 60 && stallFlaps >= 40 && stallFlaps <= 52 && stallClean - stallFlaps >= 5,
  `clean ${stallClean} kt, flaps ${stallFlaps} kt`);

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
api.WIND.baseSpeed = 0; // isolate the landing from leftover wind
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
api.WIND.baseSpeed = 4;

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
api.reset();
api.WIND.baseSpeed = 0;
api.S.throttle = 0.75;
api.S.pos.set(0, 500, 0);
api.S.vel.set(0, 0, -55);
api.S.onGround = false;
const fuel0 = api.S.fuel;
for (let i = 0; i < 60 * 60; i++) api.step(1 / 60);
const enduranceMin = fuel0 / (fuel0 - api.S.fuel);
api.WIND.baseSpeed = 4;
check('75% fuel lasts 20-40 min', enduranceMin > 20 && enduranceMin < 40, `${enduranceMin.toFixed(1)} min`);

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

// Keyboard axes ramp, while a held full throw still reaches the analog full-stick response.
function firstRollKick(useKeyboard) {
  api.reset(); api.WIND.baseSpeed=0; api.S.pos.set(0,500,0); api.S.vel.set(0,0,-70);
  api.S.onGround=false; api.S.gearDown=false;
  if(useKeyboard){api.keys.KeyD=true;api.step(1/60);api.keys.KeyD=false;}
  else api.step(1/60,{pitch:0,roll:1,yaw:0});
  return Math.abs(api.S.omega.z);
}
const keyKick=firstRollKick(true),analogKick=firstRollKick(false);
check('keyboard roll ramps in instead of snapping',keyKick>0&&keyKick<analogKick*0.2,
  `first tick ${keyKick.toFixed(3)} vs full-stick ${analogKick.toFixed(3)}`);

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

// 22) the page's 50ms frame cap must not diverge from a 60fps cruise.
// Before substeps this departed and crashed within 8s.
function cruiseAt(dt) {
  api.reset();
  api.WIND.baseSpeed = 0;
  api.S.pos.set(0, 600, 0);
  api.S.vel.set(0, 0, -75);
  api.S.onGround = false;
  api.S.throttle = 0.75;
  api.S.gearDown = false;
  const n = Math.round(8 / dt);
  for (let i = 0; i < n; i++) api.step(dt);
  const finite = [api.S.pos.x, api.S.pos.y, api.S.pos.z, api.S.vel.x, api.S.vel.y, api.S.vel.z, api.S.quat.x, api.S.quat.w].every(Number.isFinite);
  return { y: api.S.pos.y, spd: api.S.vel.length(), crashed: api.S.crashed, onGround: api.S.onGround, finite };
}
const cruise60 = cruiseAt(1 / 60);
const cruise20 = cruiseAt(0.05);
check('20fps cruise stays airborne and finite', cruise20.finite && !cruise20.crashed && !cruise20.onGround && cruise20.y > 100,
  `alt ${(cruise20.y * 3.28084).toFixed(0)} ft`);
check('20fps cruise stays within 2 m and 1 m/s of 60fps', Math.abs(cruise20.y - cruise60.y) < 2 && Math.abs(cruise20.spd - cruise60.spd) < 1,
  `Δalt ${((cruise20.y - cruise60.y) * 3.28084).toFixed(1)} ft, Δspd ${((cruise20.spd - cruise60.spd) * 1.94384).toFixed(2)} kt`);

// 23) turns, stall recovery, loop, and roll. Stick is continuous; keys stay ±1.
const fwdOf = () => new THREE.Vector3(0, 0, -1).applyQuaternion(api.S.quat);
const upOf = () => new THREE.Vector3(0, 1, 0).applyQuaternion(api.S.quat);
const rightOf = () => new THREE.Vector3(1, 0, 0).applyQuaternion(api.S.quat);
const bankDeg = () => Math.atan2(rightOf().y, upOf().y) * 180 / Math.PI;
const headDeg = (v) => (Math.atan2(v.x, -v.z) * 180 / Math.PI + 360) % 360;
const wrapDeg = (d) => { let x = d; while (x > 180) x -= 360; while (x < -180) x += 360; return x; };
function cruiseSetup() {
  api.reset();
  api.WIND.baseSpeed = 0;
  api.S.pos.set(0, 1000, 0);
  api.S.vel.set(0, 0, -58);
  api.S.onGround = false;
  api.S.gearDown = false;
  api.S.throttle = 0.75;
  api.S.quat.identity();
  for (let i = 0; i < 60; i++) api.step(1 / 60);
}
function rollTo(target, sign) {
  for (let i = 0; i < 240; i++) {
    const b = bankDeg();
    if (sign > 0 ? b <= target : b >= target) return;
    api.step(1 / 60, { pitch: 0, roll: sign, yaw: 0 });
  }
}
cruiseSetup();
rollTo(-30, 1);
const heldBank = bankDeg();
for (let i = 0; i < 4 * 60; i++) api.step(1 / 60);
check('a 30° bank is still banked 4s later', heldBank < -20 && bankDeg() < -10 && upOf().y > 0.7,
  `bank ${heldBank.toFixed(0)}° → ${bankDeg().toFixed(0)}°`);

function turnDelta(sign) {
  cruiseSetup();
  rollTo(sign > 0 ? -30 : 30, sign);
  const nose0 = headDeg(fwdOf());
  const vel0 = headDeg(api.S.vel);
  for (let i = 0; i < 8 * 60; i++) api.step(1 / 60, { pitch: 0.05, roll: 0, yaw: 0 });
  return {
    nose: wrapDeg(headDeg(fwdOf()) - nose0),
    vel: wrapDeg(headDeg(api.S.vel) - vel0),
    up: upOf().y,
    crashed: api.S.crashed,
  };
}
const turnR = turnDelta(1);
const turnL = turnDelta(-1);
check('right bank turns nose and velocity right', turnR.nose > 25 && turnR.vel > 25 && turnR.up > 0.75 && !turnR.crashed,
  `nose ${turnR.nose.toFixed(0)}° vel ${turnR.vel.toFixed(0)}°`);
check('left bank turns nose and velocity left', turnL.nose < -25 && turnL.vel < -25 && turnL.up > 0.75 && !turnL.crashed,
  `nose ${turnL.nose.toFixed(0)}° vel ${turnL.vel.toFixed(0)}°`);

api.reset();
api.WIND.baseSpeed = 0;
api.S.pos.set(0, 800, 0);
api.S.vel.set(0, 8, -32);
api.S.onGround = false;
api.S.throttle = 0;
api.S.gearDown = true;
api.S.quat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4);
const stallY = api.S.pos.y;
let stallUp = 1;
for (let i = 0; i < 6 * 60; i++) {
  api.step(1 / 60, { pitch: 1, roll: 0, yaw: 0 });
  stallUp = Math.min(stallUp, upOf().y);
}
check('low-speed full aft stalls and descends, stays upright', api.S.pos.y < stallY - 15 && stallUp > 0.5 && !api.S.crashed,
  `Δalt ${((api.S.pos.y - stallY) * 3.28).toFixed(0)} ft, min up ${stallUp.toFixed(2)}`);
api.S.throttle = 1;
for (let i = 0; i < 3 * 60; i++) api.step(1 / 60, { pitch: -0.4, roll: 0, yaw: 0 });
for (let i = 0; i < 8 * 60 && (fwdOf().y < 0.02 || api.S.vel.y < -2); i++) {
  api.step(1 / 60, { pitch: 0.3, roll: 0, yaw: 0 });
}
check('power, unload, and a gentle pull recover upright', upOf().y > 0.8 && fwdOf().y > -0.15 && api.S.vel.length() > 40 && !api.S.crashed,
  `up ${upOf().y.toFixed(2)} nose ${fwdOf().y.toFixed(2)} ias ${(api.S.vel.length() * 1.94).toFixed(0)} kt`);

function maneuver(speed, stick, seconds) {
  api.reset();
  api.WIND.baseSpeed = 0;
  api.S.pos.set(0, 1500, 0);
  api.S.vel.set(0, 0, -speed);
  api.S.onGround = false;
  api.S.throttle = 1;
  api.S.gearDown = false;
  api.S.quat.identity();
  let minUp = 1, maxNose = -2, sawInverted = false, uprightAgain = false, maxJump = 0, upAtRoll = null;
  let prev = api.S.quat.clone();
  let prevBank = Math.atan2(rightOf().y, upOf().y), unwrapped = 0;
  for (let i = 0; i < seconds * 60; i++) {
    api.step(1 / 60, stick);
    const jump = prev.angleTo(api.S.quat) * 180 / Math.PI;
    if (jump > maxJump) maxJump = jump;
    prev = api.S.quat.clone();
    const u = upOf().y, n = fwdOf().y;
    minUp = Math.min(minUp, u);
    maxNose = Math.max(maxNose, n);
    if (u < -0.5) sawInverted = true;
    if (sawInverted && u > 0.8) uprightAgain = true;
    const b = Math.atan2(rightOf().y, upOf().y);
    let d = b - prevBank;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    unwrapped += d;
    prevBank = b;
    if (upAtRoll == null && Math.abs(unwrapped) >= Math.PI * 2) upAtRoll = u;
    if (api.S.crashed) break;
  }
  return { minUp, maxNose, sawInverted, uprightAgain, maxJump, unwrapped, upAtRoll, crashed: api.S.crashed, up: upOf().y };
}
const loop = maneuver(78, { pitch: 1, roll: 0, yaw: 0 }, 12);
check('high-speed pull completes a loop without an attitude jump',
  loop.sawInverted && loop.uprightAgain && loop.maxNose > 0.85 && loop.maxJump < 20 && !loop.crashed,
  `minUp ${loop.minUp.toFixed(2)} maxJump ${loop.maxJump.toFixed(1)}°`);
for (const roll of [1, -1]) {
  const spun = maneuver(75, { pitch: 0.04, roll, yaw: 0 }, 6);
  const deg = spun.unwrapped * 180 / Math.PI;
  check(roll > 0 ? 'right aileron completes a roll' : 'left aileron completes a roll',
    Math.abs(deg) > 330 && Math.sign(deg) === -Math.sign(roll) && spun.maxJump < 20 && spun.upAtRoll > 0.5 && !spun.crashed,
    `${deg.toFixed(0)}° up at 360 ${spun.upAtRoll == null ? 'n/a' : spun.upAtRoll.toFixed(2)}`);
}

// 24) tailwheel, crosswind, grass, gear on the ground
function noseDeg() {
  return Math.asin(Math.max(-1, Math.min(1, new THREE.Vector3(0, 0, -1).applyQuaternion(api.S.quat).y))) * 180 / Math.PI;
}
api.reset();
api.WIND.baseSpeed = 0;
for (let i = 0; i < 120; i++) api.step(1 / 60);
const restNose = noseDeg();
const restWing = new THREE.Vector3(1, 0, 0).applyQuaternion(api.S.quat).y;
check('tailwheel sits tail-down and wings-level', restNose > 8 && restNose < 18 && Math.abs(restWing) < 0.05,
  `nose ${restNose.toFixed(1)}° wing ${restWing.toFixed(3)}`);
api.S.vel.set(0, 0, -18);
api.S.throttle = 0.5;
for (let i = 0; i < 90; i++) api.step(1 / 60, { pitch: -1, roll: 0, yaw: 0 });
check('forward stick and speed raise the tail', noseDeg() < 4, `nose ${noseDeg().toFixed(1)}°`);

api.reset();
api.WIND.baseSpeed = 0;
api.S.pos.set(0, 1.05, 0);
api.S.vel.set(0, 0, -30);
api.S.onGround = true;
api.S.throttle = 0.6;
for (let i = 0; i < 120; i++) api.step(1 / 60, { pitch: 0, roll: 0, yaw: 1 });
check('rudder at takeoff speed changes the ground track', Math.abs(api.S.pos.x) > 4 && api.S.onGround,
  `x ${api.S.pos.x.toFixed(1)} m`);

function crosswindRoll(dir, pilot) {
  api.reset();
  api.WIND.baseSpeed = 10;
  api.WIND.baseDir = dir;
  api.S.throttle = 1;
  let maxX = 0, at70 = -1;
  for (let i = 0; i < 20 * 60; i++) {
    const yaw = pilot ? Math.max(-1, Math.min(1, api.S.pos.x * 0.08 + api.S.vel.x * 0.2)) : 0;
    api.step(1 / 60, { pitch: 0, roll: 0, yaw });
    maxX = Math.max(maxX, Math.abs(api.S.pos.x));
    // The stronger engine reaches 70 kt sooner, so drift is measured over a
    // fixed window after reach-speed instead of the whole roll.
    if (at70 < 0 && api.S.vel.length() * 1.94384 >= 70) at70 = i;
    if (at70 >= 0 && i >= at70 + 6 * 60) break;
  }
  return { maxX, ias: api.S.vel.length() * 1.94384, onGround: api.S.onGround };
}
for (const dir of [Math.PI / 2, -Math.PI / 2]) {
  const held = crosswindRoll(dir, true);
  const bare = crosswindRoll(dir, false);
  const side = dir > 0 ? 'from the left' : 'from the right';
  check(`20 kt crosswind ${side} is held with rudder`, held.maxX < 3 && held.ias >= 68 && held.onGround,
    `max |x| ${held.maxX.toFixed(2)} m at ${held.ias.toFixed(0)} kt`);
  check(`20 kt crosswind ${side} drifts with no rudder, and the roll is not killed`,
    bare.maxX > 4 && bare.ias >= 68 && bare.onGround,
    `max |x| ${bare.maxX.toFixed(1)} m at ${bare.ias.toFixed(0)} kt`);
}

api.reset();
api.WIND.baseSpeed = 0;
api.S.pos.set(80, 1.05, 0); // open grass, clear of the nearby hangar row
api.S.vel.set(0, 0, -35);
api.S.onGround = true;
api.S.throttle = 1;
for (let i = 0; i < 180; i++) api.step(1 / 60);
check('grass is extra resistance, not a speed kill', api.S.vel.length() > 25 && api.S.onGround,
  `${(api.S.vel.length() * 1.94384).toFixed(0)} kt`);

api.reset();
api.WIND.baseSpeed = 0;
api.S.gearDown = false;
api.step(1 / 60);
const gearProp = api.S.propBroken;
api.S.throttle = 1;
let gearUpOff = false;
for (let i = 0; i < 15 * 60; i++) {
  api.step(1 / 60);
  if (!api.S.onGround && !api.S.crashed) { gearUpOff = true; break; }
}
api.WIND.baseSpeed = 4;
check('gear up on the ground breaks the prop and stays down', gearProp && !gearUpOff && api.S.onGround,
  `prop ${gearProp} airborne ${gearUpOff}`);

// 25) phase-6 flight instruments: high AoA warns regardless of speed; low-AoA
// slow flight does not warn merely because airspeed is below the stall speed.
api.reset(); api.WIND.baseSpeed=0; api.S.pos.set(0,900,0); api.S.vel.set(0,0,-60);
api.S.onGround=false; api.S.gearDown=false; api.S.throttle=0;
api.S.quat.setFromAxisAngle(new THREE.Vector3(1,0,0),0.32);
api.step(1/60);
check('high-speed high-AoA flight triggers the stall warning',
  api.S.vel.length()*1.94384>100 && elems.warn.textContent==='STALL',
  `${(api.S.vel.length()*1.94384).toFixed(0)} kt, ${elems.hAoa.textContent}`);

api.reset(); api.WIND.baseSpeed=0; api.S.pos.set(0,900,0);
const diveAngle=-55*Math.PI/180, diveSpeed=25;
api.S.vel.set(0,diveSpeed*Math.sin(diveAngle),-diveSpeed*Math.cos(diveAngle));
api.S.onGround=false; api.S.gearDown=false; api.S.throttle=0;
api.S.quat.setFromAxisAngle(new THREE.Vector3(1,0,0),diveAngle);
api.step(1/60);
check('slow unloaded dive does not trigger the stall warning',
  api.S.vel.length()*1.94384<55 && elems.warn.textContent!=='STALL',
  `${(api.S.vel.length()*1.94384).toFixed(0)} kt, ${elems.hAoa.textContent}`);

api.reset(); api.WIND.baseSpeed=0; api.S.pos.set(0,900,0); api.S.vel.set(7,0,-30);
api.S.onGround=false; api.S.gearDown=false; api.S.throttle=0;
api.S.quat.setFromAxisAngle(new THREE.Vector3(0,0,1),-0.35);
api.step(1/60);
check('attitude indicator moves with pitch and bank',
  elems.aiHorizon.style.transform.includes('translateY(') && /rotate\(-\d/.test(elems.aiHorizon.style.transform),
  elems.aiHorizon.style.transform);
check('slip ball and numeric sideslip respond to airflow',
  elems.slipBall.style.left !== '50%' && elems.hSlip.textContent !== '+0.0°',
  `ball ${elems.slipBall.style.left}, slip ${elems.hSlip.textContent}`);
api.reset();
check('reset restores neutral attitude and slip instruments',
  elems.slipBall.style.left==='50%' && elems.hSlip.textContent==='+0.0°' && elems.aiHorizon.style.transform.endsWith('rotate(0deg)'),
  elems.aiHorizon.style.transform);

// 26) phase-7 world: circuit callouts work for both strips, and solid objects crash.
api.reset(); api.WIND.baseSpeed=0;
api.S.onGround=false; api.S.quat.identity(); api.S.vel.set(0,0,-50);
api.S.pos.set(0,api.groundHeight(0,300)+160,300);
check('callout identifies runway 36 final', api.patternCallout()==='RWY 36 FINAL', api.patternCallout());
api.step(1/60);
check('approach callout is published to the HUD', elems.hPattern.textContent==='RWY 36 FINAL', elems.hPattern.textContent);

api.S.pos.set(300,api.groundHeight(300,300)+180,300);
api.S.quat.setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI/2); // westbound across base toward RWY 36 final
check('callout identifies runway 36 base', api.patternCallout()==='RWY 36 BASE', api.patternCallout());

api.S.pos.set(500,api.groundHeight(500,300)+300,300);
api.S.quat.setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI); // southbound downwind for runway 36
check('callout identifies runway 36 downwind', api.patternCallout()==='RWY 36 DOWNWIND', api.patternCallout());

api.S.pos.set(-200,api.groundHeight(-200,100)+150,100);
api.S.quat.setFromAxisAngle(new THREE.Vector3(0,1,0),-Math.PI/2); // eastbound final for runway 09
check('callout identifies runway 09 final on the crosswind strip', api.patternCallout()==='RWY 09 FINAL', api.patternCallout());

api.reset(); api.WIND.baseSpeed=0;
api.S.onGround=false; api.S.pos.set(46,30,-60); api.S.vel.set(0,0,0);
api.step(1/60);
check('hangar collision respects obstacle height', !api.S.crashed);

api.reset(); api.WIND.baseSpeed=0;
api.S.onGround=false; api.S.pos.set(HANGARS[0].x,6,HANGARS[0].z); api.S.vel.set(0,0,0);
api.step(1/60);
check('hangar is a solid collision obstacle', api.S.crashed && api.S.collision?.kind==='hangar', api.S.collision?.name||'no collision');

const testTree=TREE_OBSTACLES.find(t=>Math.abs(t.x)>300||Math.abs(t.z)>300);
api.reset(); api.WIND.baseSpeed=0;
api.S.onGround=false; api.S.pos.set(testTree.x,testTree.ground+5,testTree.z); api.S.vel.set(0,0,0);
api.step(1/60);
check('instanced tree position is a solid collision obstacle', api.S.crashed && api.S.collision?.kind==='tree', api.S.collision?.name||'no collision');
api.reset();
check('world reset clears approach callout', elems.hPattern.textContent==='ON GROUND', elems.hPattern.textContent);

console.log(fails === 0 ? '\nALL TESTS PASSED' : `\n${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
