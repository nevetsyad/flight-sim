import * as THREE from 'three';

// Dynamics shared by the page and the headless tests. Rendering, audio, and
// input listeners stay outside; pass `fx` to keep visual side effects in the
// same order they ran when this lived in index.html.

export function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}
function smoothstep(a, b, x) {
  x = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return x * x * (3 - 2 * x);
}
export function terrainHeight(x, z) {
  let h = vnoise(x / 1100, z / 1100) * 170 + vnoise(x / 380, z / 380) * 45 + vnoise(x / 120, z / 120) * 10 - 38;
  if (h < 0) h = 0;
  const d = Math.hypot(x, z);
  return h * smoothstep(260, 750, d); // flat around the airfield
}
export const RW = { hw: 18, len: 210 }; // runway half-width / half-length
export const RUNWAYS = [
  { id: '36/18', x: 0, z: 0, axis: 'z', hw: RW.hw, len: RW.len },
  { id: '09/27', x: 0, z: 100, axis: 'x', hw: 14, len: 170 },
];
export const HANGARS = [
  { x: 46, z: -60, width: 18, height: 10, depth: 26 },
  { x: 46, z: -20, width: 18, height: 10, depth: 26 },
  { x: -52, z: 40, width: 22, height: 12, depth: 30 },
];

// Shared deterministic tree placement keeps visual instances and hit testing aligned.
function createTreeObstacles(count = 1400) {
  const trees = [];
  let seed = 1234;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  while (trees.length < count) {
    const x = (rnd() * 2 - 1) * 4200, z = (rnd() * 2 - 1) * 4200;
    const ground = terrainHeight(x, z);
    if (ground < 6 || ground > 95) continue;
    trees.push({ x, z, ground, height: 13, radius: 3.2 });
  }
  return trees;
}
export const TREE_OBSTACLES = createTreeObstacles();

const TREE_GRID_SIZE = 100, AIRFRAME_RADIUS = 5.5;
const treeGrid = new Map();
for (const tree of TREE_OBSTACLES) {
  const key = `${Math.floor(tree.x / TREE_GRID_SIZE)},${Math.floor(tree.z / TREE_GRID_SIZE)}`;
  const bucket = treeGrid.get(key) || [];
  bucket.push(tree);
  treeGrid.set(key, bucket);
}

function runwayLocal(runway, x, z) {
  return runway.axis === 'z'
    ? { along: z - runway.z, across: x - runway.x }
    : { along: x - runway.x, across: z - runway.z };
}
export function runwayAt(x, z, margin = 0) {
  return RUNWAYS.find(runway => {
    const p = runwayLocal(runway, x, z);
    return Math.abs(p.along) <= runway.len && Math.abs(p.across) <= runway.hw + margin;
  }) || null;
}

export function groundHeight(x, z) {
  if (runwayAt(x, z)) return 0;
  return terrainHeight(x, z);
}

export function papiWhiteCount(slopeDegrees) {
  return slopeDegrees > 3.5 ? 4 : slopeDegrees > 3.2 ? 3 : slopeDegrees > 2.8 ? 2 : slopeDegrees > 2.5 ? 1 : 0;
}

export function obstacleCollision(x, y, z) {
  for (const hangar of HANGARS) {
    const ground = terrainHeight(hangar.x, hangar.z);
    if (Math.abs(x - hangar.x) <= hangar.width / 2 + AIRFRAME_RADIUS &&
        Math.abs(z - hangar.z) <= hangar.depth / 2 + AIRFRAME_RADIUS &&
        y + 1.5 >= ground && y - 1.5 <= ground + hangar.height) {
      return { kind: 'hangar', name: 'HANGAR' };
    }
  }
  const minX = Math.floor((x - AIRFRAME_RADIUS - 4) / TREE_GRID_SIZE);
  const maxX = Math.floor((x + AIRFRAME_RADIUS + 4) / TREE_GRID_SIZE);
  const minZ = Math.floor((z - AIRFRAME_RADIUS - 4) / TREE_GRID_SIZE);
  const maxZ = Math.floor((z + AIRFRAME_RADIUS + 4) / TREE_GRID_SIZE);
  for (let gx = minX; gx <= maxX; gx++) for (let gz = minZ; gz <= maxZ; gz++) {
    for (const tree of treeGrid.get(`${gx},${gz}`) || []) {
      const radius = tree.radius + AIRFRAME_RADIUS;
      if ((x - tree.x) ** 2 + (z - tree.z) ** 2 <= radius ** 2 &&
          y + 1.5 >= tree.ground && y - 1.5 <= tree.ground + tree.height) {
        return { kind: 'tree', name: 'TREE' };
      }
    }
  }
  return null;
}

// Light single. q*CL is an acceleration: SM is wing area / mass.
// Light single, tuned punchy: cruise ~135 kt at 75% power, dive top speed ~165 kt,
// 1g stall ~50 kt clean / ~44 kt with flaps.
const RHO = 1.225, SM = 0.014;
const CL0 = 0.20, CLA = 4.8, AOA_TRIM = 0.012; // low trim AoA => level flight settles at a higher speed
export const AOA_STALL = 0.30, AOA_STALL_FLAP = 0.36;
const AOA_WARNING_MARGIN = 0.03;
const FLAP_CL = 0.34;
const CD0 = 0.057, CDI = 0.06;
const THRUST_MAX = 7.0; // m/s^2, about 0.7 g — excess thrust for climb and speed
const ROTATE_V = 38.6;  // 75 kt
const STALL_V = 28.3, GEAR = 1.05, BELLY = 0.58, FUEL_MAX = 250;
const FUEL_RATE = 0.185; // full throttle: ~22 min; 75% is ~30 min

export function createFlightSim(doc, fx = {}) {
  const $ = id => doc.getElementById(id);
  const msgEl = $('msg');
  function msg(t) { msgEl.textContent = t; msgEl.style.display = t ? 'block' : 'none'; }

  const keys = {};
  const WIND = { baseDir: Math.PI * 0.25, baseSpeed: 4, gustT: 0 };
  const S = {
    pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion(),
    omega: new THREE.Vector3(), throttle: 0, onGround: true, crashed: false, pause: false, cam: 0, muted: false,
    fuel: FUEL_MAX, gearDown: true, flaps: 'off', propBroken: false, rotated: false, collision: null,
  };
  const keyAxes = { pitch: 0, roll: 0, yaw: 0 };
  const fwdV = new THREE.Vector3(), upV = new THREE.Vector3(), rightV = new THREE.Vector3(), vDir = new THREE.Vector3();
  function axes() {
    fwdV.set(0, 0, -1).applyQuaternion(S.quat);
    upV.set(0, 1, 0).applyQuaternion(S.quat);
    rightV.set(1, 0, 0).applyQuaternion(S.quat);
  }
  function windAt(t) {
    const dirNoise = vnoise(t * 0.02, 7.3) * 0.6 - 0.3; // slow direction wander ±~17°
    const spdNoise = vnoise(t * 0.05, 3.1) * 2 - 1;     // gusts ±2 m/s around base
    const dir = WIND.baseDir + dirNoise;
    const spd = Math.max(0, WIND.baseSpeed + spdNoise);
    return new THREE.Vector3(Math.sin(dir) * spd, 0, -Math.cos(dir) * spd);
  }
  function reset() {
    for (const k of Object.keys(keys)) keys[k] = false;
    keyAxes.pitch = keyAxes.roll = keyAxes.yaw = 0;
    S.pos.set(0, GEAR, RW.len - 45); S.vel.set(0, 0, 0); S.quat.identity(); S.omega.set(0, 0, 0);
    S.throttle = 0; S.onGround = true; S.crashed = false; S.fuel = FUEL_MAX;
    S.gearDown = true; S.gearAnim = 1; S.flaps = 'off'; S.propBroken = false; S.warnedFuelOut = false; S.rotated = false; S.collision = null;
    $('hFlaps').textContent = 'OFF'; $('hGear').textContent = 'DOWN'; $('hFuel').textContent = '100%'; $('hThr').textContent = '0%'; $('thrBar').style.height = '0%';
    $('hAoa').textContent = '+0.0°'; $('hSlip').textContent = '+0.0°';
    $('aiHorizon').style.transform = 'translate(-50%, -50%) translateY(0px) rotate(0deg)';
    $('slipBall').style.left = '50%';
    $('hPattern').textContent = 'ON GROUND';
    $('warn').textContent = 'STALL'; $('warn').style.display = 'none';
    WIND.gustT = 0; // deterministic wind phase on reset
    fx.onReset?.(); // reset restores broken blades visually too
    msg('');
  }
  // Last flying tick's readout. Presentation runs once per outer step, not per substep.
  const frame = { speed: 0, wind: new THREE.Vector3(), engineOut: false, aoa: 0, beta: 0, pitch: 0, bank: 0 };
  function publishCrashed(dt) {
    fx.presentCrashed?.(dt);
    $('hAlt').textContent = Math.round((S.pos.y - (S.gearDown ? GEAR : BELLY)) * 3.28084);
    $('hVs').textContent = Math.round(S.vel.y * 196.85);
    $('warn').style.display = 'none';
  }
  function publishFlying(dt) {
    fx.beacon?.(WIND.gustT);
    fx.present?.({ dt, speed: frame.speed, wind: frame.wind, engineOut: frame.engineOut, fwd: fwdV, up: upV });
    $('hIas').textContent = Math.round(frame.speed * 1.94384);
    $('hAlt').textContent = Math.round((S.pos.y - (S.gearDown ? GEAR : BELLY)) * 3.28084);
    $('hVs').textContent = Math.round(S.vel.y * 196.85);
    const hdg = (Math.atan2(fwdV.x, -fwdV.z) * 180 / Math.PI + 360) % 360;
    $('hHdg').textContent = String(Math.round(hdg)).padStart(3, '0');
    $('hThr').textContent = Math.round(S.throttle * 100) + '%';
    $('thrBar').style.height = (S.throttle * 100) + '%';
    const fuelPct = Math.round(S.fuel / FUEL_MAX * 100);
    const stallAoA = S.flaps === 'land' ? AOA_STALL_FLAP : AOA_STALL;
    const isStall = !S.onGround && !S.crashed && Math.abs(frame.aoa) >= stallAoA - AOA_WARNING_MARGIN;
    const fuelWarning = S.fuel <= 0 ? 'FUEL OUT — GLIDING' : S.fuel < 20 ? 'LOW FUEL' : '';
    $('warn').textContent = fuelWarning || (isStall ? 'STALL' : '');
    $('warn').style.display = (fuelWarning || isStall) ? 'block' : 'none';
    $('hAoa').textContent = (frame.aoa >= 0 ? '+' : '') + (frame.aoa * 180 / Math.PI).toFixed(1) + '°';
    $('aiHorizon').style.transform = `translate(-50%, -50%) translateY(${frame.pitch * 75}px) rotate(${frame.bank * 180 / Math.PI}deg)`;
    const slip = Math.max(-1, Math.min(1, frame.beta / 0.25));
    $('slipBall').style.left = `${50 + slip * 37}%`;
    $('hSlip').textContent = (frame.beta >= 0 ? '+' : '') + (frame.beta * 180 / Math.PI).toFixed(1) + '°';
    $('hPattern').textContent = patternCallout();
    $('hFuel').textContent = fuelPct + '%';
    $('hFuel').style.color = fuelPct < 20 ? '#ff5555' : fuelPct < 40 ? '#ffcc55' : '#7dffb8';
    const windKts = Math.round(frame.wind.length() * 1.94384);
    const windDirDeg = (Math.atan2(frame.wind.x, -frame.wind.z) * 180 / Math.PI + 360) % 360;
    const windArrow = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][Math.round(windDirDeg / 45) % 8];
    $('hWind').textContent = windArrow + ' ' + windKts + ' kts ' + String(Math.round(windDirDeg)).padStart(3, '0') + '°';
  }
  function patternCallout() {
    if (S.onGround) return 'ON GROUND';
    const agl = S.pos.y - groundHeight(S.pos.x, S.pos.z);
    if (agl < 35 || agl > 700) return 'FIELD';
    axes();
    const finals = [], bases = [], downwinds = [];
    for (const runway of RUNWAYS) for (const end of [-1, 1]) {
      const { along, across } = runwayLocal(runway, S.pos.x, S.pos.z);
      const ahead = end * along - runway.len;
      const approach = runway.axis === 'z'
        ? new THREE.Vector3(0, 0, -end)
        : new THREE.Vector3(-end, 0, 0);
      const crossAxis = runway.axis === 'z'
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 0, 1);
      const target = approach.clone().multiplyScalar(Math.max(0, ahead)).addScaledVector(crossAxis, -across);
      const targetDir = target.lengthSq() > 1 ? target.normalize() : approach;
      const candidate = { runway, end, along, across, ahead, approach, targetDot: fwdV.dot(targetDir), aligned: fwdV.dot(approach), distance: Math.hypot(Math.max(0, ahead), across) };
      const threshold = runway.id.split('/');
      const number = runway.axis === 'z'
        ? threshold[end > 0 ? 0 : 1]
        : threshold[end > 0 ? 1 : 0];
      candidate.label = `RWY ${number}`;
      if (candidate.aligned > 0.82 && Math.abs(across) < 150 && ahead > -80 && ahead < 1200 && agl < 450) finals.push(candidate);
      if (Math.abs(across) >= 110 && Math.abs(across) < 750 && ahead > -100 && ahead < 900 && candidate.targetDot > 0.68 && agl < 450) bases.push(candidate);
      if (Math.abs(across) >= 250 && Math.abs(across) < 1200 && Math.abs(along) < runway.len + 500 && candidate.aligned < -0.72 && agl >= 80 && agl < 650) downwinds.push(candidate);
    }
    if (finals.length) return finals.sort((a, b) => a.distance - b.distance)[0].label + ' FINAL';
    if (bases.length) return bases.sort((a, b) => a.distance - b.distance)[0].label + ' BASE';
    if (downwinds.length) return downwinds.sort((a, b) => a.distance - b.distance)[0].label + ' DOWNWIND';
    return 'FIELD';
  }
  function integrate(dt) {
    if (S.crashed) { // wreck: no control authority — tumble, slide, settle instead of freezing mid-air
      axes();
      S.vel.y -= 9.81 * dt;
      S.pos.addScaledVector(S.vel, dt);
      const ghW = groundHeight(S.pos.x, S.pos.z);
      const wreckClearance = S.gearDown ? GEAR : BELLY;
      if (S.pos.y <= ghW + wreckClearance) {
        S.pos.y = ghW + wreckClearance; if (S.vel.y < 0) S.vel.y *= -0.25;
        S.vel.x *= Math.max(0, 1 - 3 * dt); S.vel.z *= Math.max(0, 1 - 3 * dt);
      }
      S.omega.multiplyScalar(Math.max(0, 1 - 0.8 * dt)); // scalar: multiply() would treat the number as a Vector and NaN out
      const w4c = new THREE.Quaternion(S.omega.x, S.omega.y, S.omega.z, 0);
      const dqc = S.quat.clone().multiply(w4c);
      S.quat.x += dqc.x * 0.5 * dt; S.quat.y += dqc.y * 0.5 * dt; S.quat.z += dqc.z * 0.5 * dt; S.quat.w += dqc.w * 0.5 * dt;
      S.quat.normalize();
      return;
    }
    axes();

    // Keys ramp into a full throw rather than snapping. Mouse/gamepad and tests
    // pass the same normalized [-1, 1] axes through step(dt, stick).
    const targets = {
      pitch: ((keys.KeyS || keys.ArrowDown) ? 1 : 0) - ((keys.KeyW || keys.ArrowUp) ? 1 : 0), // S/↓ nose up
      roll: ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0),
      yaw: (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0),
    };
    if (!frameStick) {
      for (const axis of ['pitch', 'roll', 'yaw']) {
        const rate = targets[axis] === 0 ? 7 : 5;
        const delta = Math.max(-rate * dt, Math.min(rate * dt, targets[axis] - keyAxes[axis]));
        keyAxes[axis] = Math.max(-1, Math.min(1, keyAxes[axis] + delta));
      }
    }
    const pitch = frameStick ? frameStick.pitch : keyAxes.pitch;
    const roll = frameStick ? frameStick.roll : keyAxes.roll;
    const yaw = frameStick ? frameStick.yaw : keyAxes.yaw;
    if (keys.ShiftLeft || keys.ShiftRight) S.throttle = Math.min(1, S.throttle + dt * .5);
    if (keys.ControlLeft || keys.ControlRight) S.throttle = Math.max(0, S.throttle - dt * .5);

    WIND.gustT += dt;
    const wind = windAt(WIND.gustT);
    const airVel = S.vel.clone().sub(wind); // aerodynamic velocity = ground vel - wind
    const speed = airVel.length();
    vDir.copy(speed > 0.5 ? airVel.clone().divideScalar(speed) : fwdV);

    // signed angle of attack (nose above flight path => positive)
    const aoa = Math.atan2(-vDir.dot(upV), Math.max(0.05, vDir.dot(fwdV)));
    const eff = Math.min(1, Math.max(.12, speed / 48)); // control effectiveness scales with airspeed
    const onRw = S.onGround && !!runwayAt(S.pos.x, S.pos.z, 4);
    const onRunway = S.onGround && !!runwayAt(S.pos.x, S.pos.z);
    const flaps = S.flaps === 'land';
    const aoaMax = flaps ? AOA_STALL_FLAP : AOA_STALL;
    if (onRunway && pitch > 0 && speed > ROTATE_V) S.rotated = true; // deliberate rotate near 75 kt
    const flapDrag = flaps ? 0.045 : 0;
    const gearDrag = S.gearDown ? 0.012 : 0;
    // CL = CL0 + CLα·AoA. Past the stall angle, lift falls off and drag rises. No speed-based mush.
    let CL = CL0 + (flaps ? FLAP_CL : 0) + CLA * aoa;
    let sep = 0;
    if (aoa > aoaMax) sep = Math.min(1, (aoa - aoaMax) * 4);
    else if (aoa < -aoaMax) sep = Math.min(1, (-aoaMax - aoa) * 4);
    if (sep > 0) CL *= 1 - 0.75 * sep;
    CL = Math.max(-1.6, Math.min(2.3, CL));

    const q = 0.5 * RHO * speed * speed * SM; // dynamic pressure * S/m
    const lift = q * CL;
    const drag = q * (CD0 + CL * CL * CDI + flapDrag + gearDrag + sep * 0.9);
    // fuel burns with throttle; dry = engine quits (glide)
    if (S.throttle > 0.01 && S.fuel > 0) S.fuel = Math.max(0, S.fuel - dt * S.throttle * FUEL_RATE);
    if (S.fuel <= 0 && !S.warnedFuelOut) { S.warnedFuelOut = true; msg('⛽ FUEL OUT — gliding!'); setTimeout(() => { if (!S.crashed) msg(''); }, 2500); }
    const engineOut = S.fuel <= 0 || S.propBroken;
    const thrust = engineOut ? 0 : S.throttle * THRUST_MAX * (S.onGround ? 1 : Math.max(0.5, 1 - speed / 200));
    // ground effect: extra lift when close to the surface
    const ghNow = groundHeight(S.pos.x, S.pos.z);
    const hAbove = Math.max(0.1, S.pos.y - ghNow - GEAR);
    const groundEffect = hAbove < 3 ? 1 + (3 - hAbove) / 3 * 0.5 : 1; // up to 50% more lift within 3 units
    const rollDamp = onRw ? 8 : 1.5; // wheels keep wings level on the ground; mild damping in air

    const acc = new THREE.Vector3(0, -9.81, 0);
    // lift acts perpendicular to velocity, in the plane of symmetry
    const liftDir = new THREE.Vector3().crossVectors(rightV, vDir);
    if (liftDir.lengthSq() < 0.04) liftDir.copy(upV); else liftDir.normalize();
    // Keep the wheels planted on the runway until the pilot rotates. The simplified
    // lift model gives a sizable trim lift even at zero AoA, so cap it below weight
    // during a no-input ground roll; positive elevator restores full lift for takeoff.
    const runwayLift = S.onGround && !S.rotated ? Math.min(lift * groundEffect, 9.81 * 0.82) : lift * groundEffect;
    acc.addScaledVector(liftDir, runwayLift);
    acc.addScaledVector(vDir, -drag); // drag acts opposite air-relative motion
    acc.addScaledVector(fwdV, thrust);
    // Wind is already in airVel. A second body force would keep accelerating downwind.

    S.vel.addScaledVector(acc, dt);
    S.pos.addScaledVector(S.vel, dt);

    const obstacle = obstacleCollision(S.pos.x, S.pos.y, S.pos.z);
    if (obstacle && !S.crashed) {
      S.crashed = true; S.collision = obstacle;
      S.omega.x -= 1.5 + speed * 0.03;
      fx.dustPuff?.(S.pos.clone());
      msg(`💥 COLLISION WITH ${obstacle.name} — press R to reset`);
    }

    // Moments. Elevator and aileron scale with dynamic pressure, so full aft at low
    // speed loses to the stall nose-down. Dihedral is a sideslip term, not a wing-leveler.
    const beta = Math.atan2(-vDir.dot(rightV), Math.max(0.05, vDir.dot(fwdV))); // + = airflow from the right
    const qEff = Math.min(1.5, Math.max(0.12, q / 22));
    const pitchDamp = 2.4 + speed * 0.02;
    let tOx = pitch * 4.2 * qEff - S.omega.x * pitchDamp;
    // Planted until rotate speed. A held aft stick used to ratchet the nose up early.
    if (onRunway && speed < ROTATE_V && pitch > 0) tOx = -S.omega.x * pitchDamp;
    if (!onRunway) tOx += (AOA_TRIM - aoa) * 1.6 * qEff;
    if (!onRw && aoa > aoaMax) tOx -= (aoa - aoaMax) * 22 * qEff;
    // rudder: works on the ground via wheel steering (below) and in the air; yaw damping keeps it from over-rotating
    let tOy = -yaw * (onRw ? 0.9 : 0.55) * Math.max(eff, 0.3) - S.omega.y * (onRw ? 2 : 1.2);
    // yaw weathervane: the nose follows the relative wind, which is what coordinates a banked turn
    if (!onRw && speed > 10) tOy += beta * 1.2 * Math.min(1, speed / STALL_V);
    let tOz = onRw ? 0 : -roll * 2.6 * qEff - S.omega.z * rollDamp;
    // Sideslip rolls the airplane toward wings-level. The sign is the one that
    // damps a bank instead of tightening it into a spiral.
    if (!onRw) tOz -= beta * 0.6 * qEff;
    const sm = 1 - Math.exp(-5 * dt);
    S.omega.x += (tOx - S.omega.x) * sm;
    S.omega.y += (tOy - S.omega.y) * sm;
    S.omega.z += (tOz - S.omega.z) * sm;

    // integrate attitude quaternion (body-frame rates)
    const w4 = new THREE.Quaternion(S.omega.x, S.omega.y, S.omega.z, 0);
    const dq = S.quat.clone().multiply(w4);
    S.quat.x += dq.x * 0.5 * dt; S.quat.y += dq.y * 0.5 * dt; S.quat.z += dq.z * 0.5 * dt; S.quat.w += dq.w * 0.5 * dt;
    S.quat.normalize();

    // ground interaction
    axes();
    const gh = groundHeight(S.pos.x, S.pos.z);
    const contactClearance = S.gearDown ? GEAR : BELLY;
    if (S.pos.y <= gh + contactClearance) {
      const impactV = S.vel.y;
      S.pos.y = gh + contactClearance;
      // only zero downward velocity; let lift push the plane up
      if (S.vel.y < 0) S.vel.y = 0;
      const wasAir = !S.onGround;
      S.onGround = true;
      if (wasAir) {
        S.rotated = false;
        const impactVy = impactV; // use the pre-impact vertical speed captured above
        // terrain can rise under the plane (landing up a hillside): measure the true closing rate
        // against the ground surface, or a "gentle" descent onto rising ground reads as soft
        // when the plane is actually slamming into the slope
        const backT = 0.25;
        const ghBack = groundHeight(S.pos.x - S.vel.x * backT, S.pos.z - S.vel.z * backT);
        const terrainRise = (gh - ghBack) / backT; // m/s the ground is rising under the plane
        const closingVy = impactV - terrainRise; // vertical speed relative to the ground surface
        const bank = Math.asin(Math.max(-1, Math.min(1, -rightV.y)));
        const pitchAngle = Math.asin(Math.max(-1, Math.min(1, fwdV.y)));
        // wheels-up landing: allowed ONLY if extremely gentle AND nearly level
        const wheelsUp = !S.gearDown;
        const impactVxz = Math.hypot(S.vel.x, S.vel.z);
        // a steep dive into the ground crashes regardless of gear — measure the flight-path
        // angle at impact, not just vertical speed (a pulled-out dive still hits hard)
        const flightPathAngle = Math.atan2(-impactV, Math.max(1, impactVxz)); // descent angle of the velocity vector
        const gentleWheelsUp = wheelsUp && closingVy > -1.0 && Math.abs(bank) < 0.12 && Math.abs(pitchAngle) < 0.15 && speed > 8;
        // a wheels-up touchdown at speed snaps the prop — that IS the belly landing, even if slightly firm
        const propSnap = wheelsUp && closingVy > -5 && Math.abs(bank) < 0.35 && Math.abs(pitchAngle) < 0.4 && speed > 8;
        const steepDive = flightPathAngle > 0.5; // >~29 degrees down
        if (closingVy < -30 || steepDive || (Math.abs(bank) > 0.55 && speed > 12) || fwdV.y < -0.6) {
          S.crashed = true; S.omega.x -= 1.5 + Math.abs(impactVy) * 0.1; fx.dustPuff?.(S.pos.clone()); msg('💥 CRASHED — press R to reset');
        } else if (wheelsUp && !gentleWheelsUp && !propSnap) {
          S.crashed = true; S.omega.x -= 1.5 + Math.abs(impactVy) * 0.1; fx.dustPuff?.(S.pos.clone()); msg('💥 CRASHED (gear up) — press R to reset');
        } else if (wheelsUp && (gentleWheelsUp || propSnap)) {
          // perfect belly landing: sparks, prop snaps, no more takeoff
          S.propBroken = true;
          fx.spawnSparks?.(S.pos.clone());
          msg('✨ BELLY LANDING — PROP BROKEN, no more takeoff');
          setTimeout(() => { if (!S.crashed) msg(''); }, 3000);
        } else if (impactVy < -4) {
          msg('Rough landing!'); setTimeout(() => { if (!S.crashed) msg(''); }, 1800);
          fx.screech?.(); fx.dustPuff?.(S.pos.clone());
        } else {
          fx.screech?.(); fx.dustPuff?.(S.pos.clone()); // normal touchdown feel
        }
      }
    } else if (S.pos.y > gh + contactClearance + 0.5) {
      S.onGround = false;
    }
    if (S.onGround && onRw && speed < ROTATE_V) {
      // Taildragger: tail down at rest, tail rises with speed and forward stick.
      // Aft stick is kept out of the pitch channel until rotate speed, above.
      S.omega.x = 0;
      S.omega.z = 0;
      const fade = Math.min(1, Math.max(0, (speed - 6) / 22));
      const forward = Math.max(0, -pitch);
      const target = 0.22 * (1 - fade) * (1 - 0.85 * forward);
      const pitchNow = Math.asin(Math.max(-1, Math.min(1, fwdV.y)));
      const corr = (target - pitchNow) * Math.min(1, dt * 5);
      if (Math.abs(corr) > 1e-5) {
        S.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), corr)).normalize();
      }
      if (Math.abs(rightV.y) > 1e-4) {
        S.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -rightV.y * Math.min(1, dt * 6))).normalize();
      }
      axes();
    }
    if (S.onGround) {
      // Pavement rolling resistance, plus a mild grass penalty. Not a speed kill.
      let rollAcc = (keys.Space ? 0.6 : 0.03) * 9.81;
      if (!onRunway) rollAcc += 0.08 * 9.81;
      const vxz = Math.hypot(S.vel.x, S.vel.z);
      if (vxz > 1e-4) {
        const decel = Math.min(rollAcc, vxz / Math.max(dt, 1e-4));
        S.vel.x -= S.vel.x / vxz * decel * dt;
        S.vel.z -= S.vel.z / vxz * decel * dt;
      }
      S.vel.y *= Math.max(0, 1 - 5 * dt); // wheels soak up bounce — the plane settles instead of porpoising/hovering
      if (S.throttle < 0.01 && S.vel.lengthSq() < 0.36) S.vel.set(0, 0, 0); // parked: static friction holds it put
      if (S.propBroken) { // belly sliding: fuselage drag bleeds speed fast — no more takeoff
        S.vel.x *= Math.max(0, 1 - 1.2 * dt); S.vel.z *= Math.max(0, 1 - 1.2 * dt);
      }
      // Tailwheel steers the nose and the ground track together. Authority is
      // high at taxi speed and still present at rotate speed, but it is not a spin.
      if (yaw !== 0 && S.vel.lengthSq() > 0.04) {
        const vxzNow = Math.hypot(S.vel.x, S.vel.z);
        const steer = yaw * dt * Math.min(0.8, 8 / Math.max(5, vxzNow));
        const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), steer);
        S.quat.multiply(qy).normalize();
        S.vel.applyQuaternion(qy);
        axes();
      }
      // Gear up while already on the ground is the same as a belly landing.
      if (!S.gearDown && !S.propBroken && !S.crashed) {
        S.propBroken = true;
        fx.spawnSparks?.(S.pos.clone());
        msg('⚙ GEAR UP ON THE GROUND — PROP BROKEN');
      }
    }

    // gear extension is sim state; the meshes themselves are drawn by fx.present
    const gearTarget = S.gearDown ? 1 : 0; // 1 = extended, 0 = retracted
    const targetAnim = S.gearAnim === undefined ? 1 : S.gearAnim;
    S.gearAnim = Math.max(0, Math.min(1, targetAnim + (gearTarget - targetAnim) * Math.min(1, dt * 3))); // smooth retract/extend, clamped to [0,1]
    // Publish attitude and aerodynamic angles from the integrated state for the
    // warning and instruments, rather than treating a low airspeed as a stall.
    axes();
    const displayAirVel = S.vel.clone().sub(wind);
    const displaySpeed = displayAirVel.length();
    const displayDir = displaySpeed > 0.5 ? displayAirVel.divideScalar(displaySpeed) : fwdV;
    frame.speed = displaySpeed;
    frame.aoa = Math.atan2(-displayDir.dot(upV), Math.max(0.05, displayDir.dot(fwdV)));
    frame.beta = Math.atan2(-displayDir.dot(rightV), Math.max(0.05, displayDir.dot(fwdV)));
    frame.pitch = Math.asin(Math.max(-1, Math.min(1, fwdV.y)));
    frame.bank = Math.atan2(rightV.y, upV.y);
    frame.wind.copy(wind);
    frame.engineOut = engineOut;
  }
  // The page caps a frame at 0.05s. One step that long makes the pitch-rate
  // feedback gain exceed 1 and the cruise departs, so integrate at 1/60.
  // A call that is already 1/60 is a single tick: the 60fps suite stays put.
  let frameStick = null;
  function step(dt, stick) {
    frameStick = stick ? {
      pitch: Math.max(-1, Math.min(1, Number.isFinite(stick.pitch) ? stick.pitch : 0)),
      roll: Math.max(-1, Math.min(1, Number.isFinite(stick.roll) ? stick.roll : 0)),
      yaw: Math.max(-1, Math.min(1, Number.isFinite(stick.yaw) ? stick.yaw : 0)),
    } : null;
    if (S.pause || !(dt > 0)) return;
    const startedCrashed = S.crashed;
    const sub = 1 / 60;
    let left = dt;
    for (let i = 0; i < 8 && left > 1e-8; i++) {
      const h = Math.min(sub, left);
      integrate(h);
      left -= h;
      if (!startedCrashed && S.crashed) break;
    }
    if (startedCrashed) publishCrashed(dt);
    else publishFlying(dt);
  }

  reset();
  return { S, keys, WIND, reset, step, windAt, groundHeight, terrainHeight, patternCallout };
}
