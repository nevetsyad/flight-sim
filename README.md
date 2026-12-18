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

Cruise is about 110 kt. Stall is about 55 kt clean / 48 kt with landing flaps. The two crossing runways have edge lights and PAPI; the HUD calls downwind, base, and final.

## Tests

Run the headless physics/control regression suite with Node.js:

```sh
npm ci
npm test
```

The harness uses Three.js for math but stubs WebGL, so it does not replace browser playtesting.
