# VELOCITY — Alpine Grand Prix

A complete, browser-native 3D bicycle racing game. Eight riders, a 1.21 km alpine road circuit, three sectors, slipstreams, power slides, changing bike setups, a full race weekend loop and an original synthesised soundtrack — all built from code with Three.js and Web Audio. No external 3D models, textures or music files were downloaded.

**▶ Play online:** <https://mdtamizuddin.github.io/velocity-alpine-grand-prix/>

![VELOCITY main menu](screenshots/menu.png)

## Play it

Open the live game in your browser: **<https://mdtamizuddin.github.io/velocity-alpine-grand-prix/>**

Or run it locally:

```bash
npm install
npm run dev
# open http://localhost:5173
```

For a production build:

```bash
npm run build
npm run preview
# open http://localhost:4173
```

A recent desktop Chrome, Edge or Firefox with WebGL 2 and hardware acceleration is recommended. The game also runs on touch devices with an on-screen control layout.

## The race weekend

- **3 laps by default** (2 / 3 / 5 selectable), **8 riders**, three rival difficulty levels: Rookie, Pro and Elite.
- **Alpine circuit “Lago di Velo”** — 1.21 km, 3D spline road with climbing and descending sections, a fast start straight, a downhill right-hander, a valley sweep, a tight lakeside hairpin, a climb through the village and a quick final chicane.
- **Start procedure** — grid positions, a 3-2-1-GO countdown, a red-to-green start gantry and a sweeping hero camera that settles into the chase view.
- **Three sectors per lap** — checkpoint arches and HUD progress dots. All three checkpoints must be crossed before the finish line counts the lap.
- **Finish line, lap timing, fastest-lap tracking and a full classification table**, including projected times for riders still on course when you cross the line.
- **Best lap** is saved in `localStorage` and carried across sessions.

### Controls

| Action | Keys |
| --- | --- |
| Accelerate | `W` / `↑` |
| Brake | `S` / `↓` |
| Steer | `A` `D` / `←` `→` |
| Sprint | `Shift` (hold; also pedals) |
| Power slide | `Space` while steering at speed |
| Cycle camera | `C` — Chase › Close › Cinematic trackside |
| Reset onto the tarmac | `R` |
| Pause | `P` / `Esc` |
| Mute | `M` |
| Confirm / continue | `Enter` |

On phones and tablets: steering buttons on the left, PEDAL / BRAKE / SPRINT / SLIDE on the right, and a pause button under the lap panel. Button taps and holds use pointer events.

### Riding tips

- **Brake before the apex.** The bike has a grip-limited cornering speed; at full speed the steering is deliberately wide. The amber `BRAKE · LEFT/RIGHT` HUD callout warns you when the next bend needs scrubbing speed.
- **Use the slipstream.** Sitting within roughly 2–11 m behind a rival reduces drag, raises your effective top speed and cuts sprint-energy drain by 30%. The `SLIPSTREAM` pill lights up when you are in the draft.
- **Sprint energy is finite.** Sprinting drains the bar; when it empties you are “exhausted” until you recover about a sixth of the bar. Recovery is slower while braking hard or riding off the asphalt.
- **Power slides rotate faster** but scrub speed and widen your line. A slide is a tool for the hairpin, not a free cornering button.
- **Keep it on the road.** The kerbs are safe; grass and gravel cost a lot of speed, and touching the timber fence / advertising boards kills momentum.
- **Save something for the final lap.** Rivals attack on the last lap and the last 200 m of every lap.

### Machines

| Bike | Character | Speed | Accel | Handling | Stamina |
| --- | --- | --- | --- | --- | --- |
| **AERIS RS** — Aero Race | Fastest top end, deep-section wheels, calm and efficient | 95 | 82 | 86 | 80 |
| **VENTO SL** — Sprint | Explosive acceleration, best sprint multiplier, sharper edge | 89 | 96 | 82 | 72 |
| **MONTIS ENDURO** — Endurance | Best cornering grip and stamina recovery, relaxed geometry | 89 | 84 | 94 | 95 |

Stats feed directly into the physics: top speed, acceleration, sprint multiplier, steering authority, cornering grip and stamina economy. You can test all three against the same field with the bot-driven test race (`npm test`).

## Screenshots

| | |
| --- | --- |
| ![Garage](screenshots/garage.png) | ![Countdown](screenshots/countdown.png) |
| **Bike garage** — choose a machine and see it change on the grid. | **Grid intro** — lamps count down and the camera sweeps around your rider. |
| ![Race](screenshots/race.png) | ![Cinematic camera](screenshots/cinematic.png) |
| **Chase camera** — full race HUD, drafting pack and the start straight. | **Trackside cinematic** — optional TV-style cuts around the circuit. |
| ![Drift](screenshots/drift.png) | ![Results](screenshots/results.png) |
| **Power slide** — tyre smoke, slip angle and the slide indicator. | **Results** — victory, lap times, top speed and final classification. |

More in [`screenshots/`](screenshots/), including a mobile set in [`screenshots/mobile/`](screenshots/mobile/).

## Feature checklist

- **Procedural 3D bicycle & cyclist models** — tube-built frame (top tube, down tube, head tube, chain/seat stays, fork), deep-section rims, 20-spoke wheels, hubs, disc rotors, cassette, chain, chainring, cranks, counter-rotating pedals, dropped bars, brake hoods, saddle, bottle, rear light, race-number bib. Riders have articulated two-bone IK legs that follow the pedals, arms that stay locked to the hoods, a jointed torso, animated head, helmet details and a team kit that changes with bike/rival.
- **Smooth cycling animation** — freewheeling wheels, cranks that stop when coasting, out-of-the-saddle sprinting with body rock, breathing idle, drift slip angle, rider lean derived from lateral acceleration, road-slope pitch.
- **Physics** — grip-limited bicycle steering model, aerodynamic + rolling drag, slope acceleration, off-road drag, braking, freewheel coasting, stamina depletion/exhaustion/recovery, drafting, power slides, barrier contacts, rider-to-rider bump collisions, wrong-way detection and soft respawn.
- **AI riders** — pure-pursuit steering along a pre-computed racing line, curvature-and-braking-distance speed planning, personal preferred lines, overtaking-lane commitment, traffic pacing, sprint tactics, finish-line kick, stamina, rubber-banding and safe cool-down laps after finishing.
- **Track & collision system** — closed centripetal Catmull-Rom spline sampled at 1,100 points, nearest-point queries with local hints, signed lateral offset, gates/checkpoints, kerbs on corners, grid boxes, chequered start line.
- **World** — sculpted 960 m valley terrain with a carved lake, jetty and rowing boat, a ring of snow-dusted alpine peaks and foothills, layered sky dome with sun halo, drifting cloud sprites, hot-air balloon, circling birds, up to 740 instanced pine/leaf trees, 230 bushes, rocks, wildflowers, reeds, a 6-row covered grandstand with a procedural crowd, seven chalets/hotel/café, a chapel, team tents and bus, start/finish gantry with working lamps, three checkpoint arches, sponsor boarding, continuous timber fencing, feather flags, bunting, lamp posts and hay bales. Roughly 360 spectators in total.
- **Atmosphere & rendering** — ACES filmic tone mapping, PBR materials, a custom sky-based PMREM environment, directional sun shadows that follow the action, fog, HDR bloom (High tier), vignette, speed-line overlay while sprinting/sliding, tyre smoke, gravel dust, edge-impact puffs and finish-line confetti.
- **Camera** — dynamic chase camera with speed FOV, corner swing and collision feedback; Close chase; 12 trackside cinematic cameras with long-lens zoom; slow menu/garage presentation orbits; countdown sweep; finish-line orbit. Shake feeds from bumps, barriers, off-road rumble and slides.
- **HUD** — live position and gap, lap counter, race timer, sector progress bar, minimap with rider markers and checkpoint pulses, digital + dial speedometer, cadence, segmented sprint-energy bar with low/empty states, status pills (brake callout, slipstream, power slide, off-track, sprinting), wrong-way warning, camera label, lap splits and toast notifications.
- **Audio** — two original synthwave loops (menu 84 BPM, race 116 BPM), synthesised entirely from oscillators/noise and rendered once to Ogg/MP3. Real-time layers for tyre roar, wind, gravel, skid, freewheel ticking and crowd ambience. UI blips, countdown beeps, checkpoint chimes, lap/final-lap stings, collision thumps, edge scrapes and a finish fanfare.
- **Menus & flow** — loading screen with progress/tips, main menu, live race setup (laps/rivals), bike garage, help manual, pause panel, results and restart/quit loops. Keyboard, mouse and touch.
- **Responsive layout** — dedicated breakpoints for desktop, small laptops, tablets and phones, plus a coarse-pointer touch layer.

## Architecture

```
index.html              UI shell: loading, menu, garage, HUD, pause, results, help, touch controls
src/
  main.js               boot + loading progress, font readiness, exposes window.__VELO__ for tooling
  game.js               state machine, renderer/composer, input, UI binding, race loop, particles, results
  config.js             bikes, rivals, difficulty, grid, track/world constants
  track.js              Catmull-Rom circuit, frames, curvature, racing line, nearest-point queries
  world.js              sky, lights, terrain, road, lake, mountains, structures, vegetation, crowd, weather
  props.js              reusable procedural structures (gantry, arches, grandstand, houses, chapel, bus, crowd)
  textures.js           procedural canvas textures (asphalt, grass, gravel, wood, signs, flags, banners, clouds…)
  bike.js               procedural bicycle + articulated cyclist model and animation rig
  sim.js                pure gameplay simulation: physics, AI, drafting, gear/gates, results (no DOM)
  camera.js             camera rig: chase/close/cinematic/menu/garage/countdown/finish
  hud.js                canvas speedometer & minimap + DOM telemetry
  particles.js          pooled smoke/dust sprites and instanced confetti
  audio.js              Web Audio engine + offline synth soundtrack generator
  utils.js, style.css   math/helpers and the complete responsive interface style
public/audio/           rendered soundtrack loops (menu.*, race.*)
tests/sim.mjs           19 deterministic simulation/gameplay tests (no browser)
tests/e2e.mjs           browser end-to-end test covering the whole game loop
tools/                  soundtrack renderer and screenshot capture scripts
```

### Quality tiers

The game picks a sensible default from the detected WebGL renderer and pointer type:

- **High** — HDR pipeline with UnrealBloom, 4× MSAA composer target, 2048 shadow map, full terrain/vegetation density. Chosen automatically for discrete-class GPUs; force it with `?quality=high`.
- **Medium** — direct ACES rendering with native MSAA, 1536 shadows, slightly fewer clouds/motes. Default on integrated GPUs and tablets. Stable 60 fps on the integrated Radeon in the test environment.
- **Low** — direct rendering, pixel ratio 1, 1024 shadows, lower terrain mesh density. Default on phones/software GL, or `?quality=low`.

### Technical notes

- Physics runs at a fixed **90 Hz** inside an accumulator while rendering runs at display refresh rate. The same `RaceSim` class is used by the browser and by the Node test suite.
- Hot-loop track queries use a cached previous index plus local search, falling back to a global scan only when the rider is far away.
- AI corner planning accounts for braking distance and the bike’s grip limit, not just current curvature, which is why they brake into corners like riders instead of oscillating at a target speed.
- The soundtrack is generated by the synth engine in `src/audio.js`. The shipped Ogg/MP3 assets were rendered from that code; if they are missing, the engine falls back to rendering the loops at runtime.
- All textures and signs are drawn to canvases at boot; the whole world builds in roughly half a second on a typical desktop.

## Testing

```bash
npm test              # 19 simulation & gameplay-logic tests, no browser required
npm run dev           # terminal 1
npm run test:e2e      # terminal 2 — full browser flow using Chrome + Playwright-core
```

`tests/sim.mjs` covers track queries, full AI-only races across all three difficulty levels, acceleration, braking, steering, sprinting, exhaustion/recovery, drifting, off-road and barrier physics, wrong-way detection, drafting detection, full bot-driven Pro races on all three bikes, results classification and 3-lap races.

`tests/e2e.mjs` covers the menu, help modal, garage (bike selection + persistence), race setup, the real 3-second countdown and start gantry lamps, driving/sprinting/steering/sliding, HUD updates, cameras, respawn, pause/auto-pause/resume, mute, finish cinematic, results, race again, restart, quit, garage-from-results, launch from the garage and console health. It uses hardware GL flags for Chrome; if your Chrome lives elsewhere set `CHROME_PATH`, and point it at a preview server with `VELOCITY_URL=http://127.0.0.1:4173`.

The audio can be regenerated after modifying the synth:

```bash
npm run dev
npm run tools:audio     # renders public/audio/menu.ogg|mp3 and race.ogg|mp3 via headless Chrome + ffmpeg
node tools/capture-screenshots.mjs high 1920 1080
```

## Credits & licences

- Game design, code, procedural models, textures, UI and soundtrack: original work for this project.
- [Three.js](https://threejs.org/) (MIT) for WebGL rendering and post-processing.
- Fonts: [Barlow Condensed](https://fonts.google.com/specimen/Barlow+Condensed) and [Inter](https://fonts.google.com/specimen/Inter), bundled via `@fontsource` (SIL Open Font License).
- Vite for bundling and the dev server; Playwright-core for browser tests.

No network connection is needed at runtime. Everything you see and hear is generated by the code in this repository.
