# Flight Sim

A browser-based single-engine propeller flight simulator.

## Play

Play at <https://nevetsyad.github.io/flight-sim/> or serve `index.html` locally. The simulator loads Three.js from a CDN, so an internet connection is required.

## Controls

- **W/↑, S/↓** pitch down/up; **A/←, D/→** roll left/right; **Q/E** rudder
- **Shift/Ctrl** throttle up/down, **Space** brakes
- **F** flaps, **G** landing gear
- **C** switch camera, **M** toggle engine sound, **R** reset, **P** pause, **H** toggle help
- **Mouse** click-drag on the canvas for pitch/roll; release to center
- **Gamepad** left stick X/Y for roll/pitch, right-stick X for rudder

Takeoff: hold throttle, then hold **S/↓** to rotate near 75 kt. Throttle alone will not lift the plane off the runway.

Cruise is about 145 kt. Stall is about 50 kt clean / 42 kt with landing flaps. The two crossing runways have edge lights and PAPI; the HUD calls downwind, base, and final.

## Damage model

Damage is per-part: prop/nose, both wings, tailplane, main gear legs, and the tailwheel each accumulate independently. Torn gear pulls the rollout toward the dead side; a dead wing rolls you toward it and costs lift; a destroyed tail cripples pitch authority. Of all damage effects, only both wings off ends the flight outright — a broken prop fades thrust, torn gear drags the rollout, and everything else degrades performance rather than ending it. The HUD's DAMAGE panel shows each part green→yellow→orange→red with a percentage (✕ when destroyed); the GEAR cell reports the worse leg. R repairs every part.

## Tests

Run the headless physics/control regression suite with Node.js:

```sh
npm ci
npm test
```

The harness uses Three.js for math but stubs WebGL, so it does not replace browser playtesting.
