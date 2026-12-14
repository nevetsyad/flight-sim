# Flight Sim

A browser-based single-engine propeller flight simulator.

## Play

Open the live GitHub Pages site or serve `index.html` locally. The simulator loads Three.js from a CDN, so an internet connection is required.

## Controls

- **W/↑, S/↓** pitch down/up; **A/←, D/→** roll left/right; **Q/E** rudder
- **Shift/Ctrl** throttle up/down, **Space** brakes
- **F** flaps, **G** landing gear
- **C** switch camera, **M** toggle engine sound, **R** reset, **P** pause, **H** toggle help

Takeoff: hold throttle, then hold **S/↓** to rotate near 75 kt. Throttle alone will not lift the plane off the runway.

## Tests

Run the headless physics/control regression suite with Node.js:

```sh
npm ci
npm test
```

The harness uses Three.js for math but stubs WebGL, so it does not replace browser playtesting.
