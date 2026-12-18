const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));

function normalizedAxis(value, deadzone = 0.06) {
  const x = clamp(Number.isFinite(value) ? value : 0, -1, 1);
  const magnitude = Math.abs(x);
  if (magnitude <= deadzone) return 0;
  return Math.sign(x) * (magnitude - deadzone) / (1 - deadzone);
}

function pointerAxis(pixels, maxPixels, deadzone = 0.05) {
  return normalizedAxis(clamp(pixels / maxPixels, -1, 1), deadzone);
}

// Pointer controls are click-drag: right is right roll, up is nose-up.
export function pointerStick(dx, dy, maxPixels = 150) {
  return {
    pitch: pointerAxis(-dy, maxPixels),
    roll: pointerAxis(dx, maxPixels),
    yaw: 0,
  };
}

// Standard gamepad mapping: left stick X/Y = roll/pitch, right stick X = rudder.
// A centered pad returns null so ramped keyboard input can remain active.
export function gamepadStick(gamepads) {
  if (!gamepads) return null;
  for (const pad of Array.from(gamepads)) {
    if (!pad || pad.connected === false) continue;
    const axes = pad.axes || [];
    const stick = {
      pitch: -normalizedAxis(axes[1] ?? 0),
      roll: normalizedAxis(axes[0] ?? 0),
      yaw: normalizedAxis(axes[2] ?? 0),
    };
    if (Math.max(Math.abs(stick.pitch), Math.abs(stick.roll), Math.abs(stick.yaw)) > 0) return stick;
  }
  return null;
}
