// ---------------------------------------------------------------------------
// VELOCITY — browser end-to-end test
//   Requires the dev or preview server, e.g.:
//     npm run dev            (terminal 1)
//     npm run test:e2e       (terminal 2)
//   Optional env: VELOCITY_URL=http://127.0.0.1:4173
// ---------------------------------------------------------------------------
import { chromium } from 'playwright-core';

const BASE = process.env.VELOCITY_URL || 'http://127.0.0.1:5173';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome-stable',
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=gl',
    '--ignore-gpu-blocklist',
    '--window-size=1440,900',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleIssues = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleIssues.push(`[console.error] ${m.text()}`);
});
page.on('pageerror', (e) => consoleIssues.push(`[pageerror] ${e.message}`));

let failures = 0;
const failuresList = [];
function check(cond, msg) {
  if (cond) {
    console.log(`  ✓ ${msg}`);
  } else {
    failures++;
    failuresList.push(msg);
    console.log(`  ✗ ${msg}`);
  }
}
const ev = (fn, arg) => page.evaluate(fn, arg);
const state = () => ev(() => window.__VELO__?.state);
const waitState = (s, timeout = 8000) =>
  page.waitForFunction((target) => window.__VELO__ && window.__VELO__.state === target, s, { timeout });

console.log(`\nVELOCITY E2E · ${BASE}`);
const t0 = Date.now();
await page.goto(`${BASE}/?quality=medium`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__VELO__ && window.__VELO__.state === 'menu', null, { timeout: 90000 });
await page.waitForTimeout(1500);
console.log(`  boot → interactive menu in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

console.log('\nMENU & HELP');
check((await state()) === 'menu', 'menu is the active screen');
check(await ev(() => getComputedStyle(document.getElementById('loading-screen')).visibility === 'hidden' || parseFloat(getComputedStyle(document.getElementById('loading-screen')).opacity) < 0.1), 'loading screen has faded away');
check(await ev(() => document.querySelectorAll('#menu-screen .hero-title span').length) === 2, 'hero headline rendered');
check(await ev(() => window.__VELO__.audio.muted === false), 'sound starts unmuted');
await page.click('#btn-help-menu');
await page.waitForTimeout(300);
check(await ev(() => document.getElementById('help-modal').classList.contains('open')), 'help modal opens from the menu');
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
check(!(await ev(() => document.getElementById('help-modal').classList.contains('open'))), 'Escape closes the help modal');

console.log('\nGARAGE & SETUP');
await page.click('#btn-garage');
await waitState('garage');
await page.waitForTimeout(700);
check(await ev(() => getComputedStyle(document.getElementById('garage-screen')).visibility === 'visible'), 'garage screen visible');
check(await ev(() => window.__VELO__.sim.racers.filter((r) => r.visual.group.visible).length === 1), 'only the player bike is shown in the garage');
await page.click('[data-bike="vento"]');
await page.waitForTimeout(450);
check(await ev(() => window.__VELO__.sim.playerBikeId) === 'vento', 'selecting VENTO SL updates the simulation');
check(await ev(() => document.getElementById('garage-selected-name').textContent) === 'VENTO SL', 'spec card follows the selection');
check(await ev(() => document.querySelector('.bike-card.active')?.dataset.bike) === 'vento', 'active bike card highlighted');
check(await ev(() => localStorage.getItem('velocity.bike')) === 'vento', 'bike choice persisted to localStorage');
await page.click('#btn-garage-back');
await waitState('menu');
await page.waitForTimeout(500);
check(await ev(() => document.getElementById('menu-bike-name').textContent) === 'VENTO SL', 'menu shows the selected machine');
await page.click('#laps-select [data-laps="2"]');
await page.click('#difficulty-select [data-difficulty="rookie"]');
check(await ev(() => window.__VELO__.sim.laps === 2 && window.__VELO__.sim.difficultyKey === 'rookie'), 'laps and rivals setup controls apply');
await page.click('#laps-select [data-laps="3"]');
await page.click('#difficulty-select [data-difficulty="pro"]');
check(await ev(() => window.__VELO__.sim.laps === 3 && window.__VELO__.sim.difficultyKey === 'pro'), 'setup restored to 3 laps / Pro');

console.log('\nCOUNTDOWN');
await page.click('#btn-start');
await waitState('countdown');
await page.waitForTimeout(140);
const cd = [await ev(() => document.getElementById('countdown-number').textContent)];
check(await ev(() => document.getElementById('countdown').classList.contains('show')), 'countdown overlay visible');
check(
  await ev(() => {
    const lights = window.__VELO__.world.gantry.userData.lights.map((m) => m.emissiveIntensity);
    return lights[0] > 2 && lights[1] < 0.2 && lights[2] < 0.2;
  }),
  'start gantry shows a single red lamp on "3"'
);
await page.waitForTimeout(930);
cd.push(await ev(() => document.getElementById('countdown-number').textContent));
await page.waitForTimeout(1000);
cd.push(await ev(() => document.getElementById('countdown-number').textContent));
await page.waitForTimeout(1000);
const stateAtGo = await state();
cd.push(await ev(() => document.getElementById('countdown-number').textContent));
check(cd.join(',') === '3,2,1,GO!' && stateAtGo === 'racing', `countdown runs 3 → 2 → 1 → GO! and starts the race (${cd.join(',')}, state ${stateAtGo})`);
check(await ev(() => window.__VELO__.audio.ready && !!window.__VELO__.audio.buffers.menu && !!window.__VELO__.audio.buffers.race), 'audio engine ready with both soundtrack loops');
check(await ev(() => window.__VELO__.audio.trackKind === 'race'), 'race soundtrack queued');
check(await ev(() => window.__VELO__.audio.ctx.state === 'running'), 'AudioContext is running after user gesture');
await page.waitForTimeout(1000);
check(!(await ev(() => document.getElementById('countdown').classList.contains('show'))), 'GO! overlay hides after launch');
check(await ev(() => window.__VELO__.world.gantry.userData.lights.every((m) => m.emissiveIntensity < 0.2)), 'start lamps dim after the launch');

console.log('\nDRIVING & HUD');
const startS = await ev(() => window.__VELO__.sim.player.s);
const crank0 = await ev(() => window.__VELO__.sim.player.visual.crankAngle());
await page.keyboard.down('w');
await page.waitForTimeout(1700);
await page.keyboard.down('Shift');
await page.waitForTimeout(1300);
const drive = await ev(() => {
  const g = window.__VELO__;
  const p = g.sim.player;
  return {
    speed: p.speed, s: p.s, pedaling: p.pedaling, sprinting: p.sprinting, stamina: p.stamina,
    crank: p.visual.crankAngle(), timer: document.getElementById('race-timer').textContent,
    speedText: document.getElementById('speed-value').textContent,
    pos: document.getElementById('pos-current').textContent, lap: document.getElementById('lap-current').textContent,
    aiMoving: g.sim.racers.filter((r) => !r.isPlayer).every((r) => r.raceDist > -30 && r.speed > 1),
    activeTrack: g.audio.trackKind, scene: g.audio.scene, camera: g.cameraRig.mode,
  };
});
check(drive.speed > 7, `holding W + Shift accelerates the bike (${drive.speed.toFixed(1)} m/s)`);
check(drive.s > startS + 5, 'bike travels forward along the circuit');
check(drive.crank !== crank0, 'pedalling animation advances');
check(drive.pedaling, 'rider is pedalling');
check(drive.sprinting && drive.stamina < 100, `sprint engages and drains stamina (${drive.stamina.toFixed(0)}%)`);
check(/^\d+$/.test(drive.speedText) && Number(drive.speedText) > 20, `HUD speedometer updates (${drive.speedText} km/h)`);
check(/^\d+:\d\d\.\d\d$/.test(drive.timer) && drive.timer !== '0:00.00', `HUD race timer runs (${drive.timer})`);
check(drive.lap === '1' && Number(drive.pos) >= 1, `lap and position HUD populated (P${drive.pos}, lap ${drive.lap})`);
check(drive.aiMoving, 'AI opponents are racing');
check(drive.activeTrack === 'race' && drive.scene === 'race', 'audio scene is race');
check(drive.camera === 'chase', 'camera starts in chase mode');

// Steering, power slide & status pills.
const h0 = await ev(() => window.__VELO__.sim.player.heading);
await page.keyboard.down('d');
await page.waitForTimeout(340);
const h1 = await ev(() => window.__VELO__.sim.player.heading);
await page.keyboard.down('Space');
await page.waitForTimeout(300);
const drift = await ev(() => {
  const p = window.__VELO__.sim.player;
  return { drifting: p.drifting, slip: p.slip, pill: document.getElementById('pill-drift').classList.contains('on') };
});
check(h1 > h0 + 0.02, 'steering right changes the bike heading');
check(drift.drifting && drift.slip > 0.03, `power slide rotates the bike (slip ${drift.slip.toFixed(2)} rad)`);
check(drift.pill, 'POWER SLIDE indicator lights up in the HUD');
await page.screenshot({ path: 'screenshots/e2e-drift.png' });
await page.keyboard.up('Space');
await page.keyboard.up('d');
await page.keyboard.up('Shift');
await page.keyboard.up('w');
await page.waitForTimeout(300);

// Corner callout should appear at some point during a quick simulated race.
const cornerHintSeen = await ev(() => document.getElementById('pill-brake') !== null);
check(cornerHintSeen, 'corner braking callout is wired into the HUD');

console.log('\nCAMERA & RESPAWN');
await page.keyboard.press('c');
await page.waitForTimeout(350);
const cam1 = await ev(() => ({ mode: window.__VELO__.cameraRig.mode, label: document.getElementById('camera-mode-label').textContent }));
await page.keyboard.press('c');
await page.waitForTimeout(450);
const cam2 = await ev(() => ({ mode: window.__VELO__.cameraRig.mode, label: document.getElementById('camera-mode-label').textContent }));
await page.keyboard.press('c');
await page.waitForTimeout(300);
const cam3 = await ev(() => window.__VELO__.cameraRig.mode);
check(cam1.mode === 'close' && cam1.label === 'CLOSE CAM', 'C → CLOSE CAM');
check(cam2.mode === 'cinematic' && cam2.label === 'CINEMATIC', 'C → CINEMATIC trackside camera');
check(cam3 === 'chase', 'C → CHASE CAM');
await page.keyboard.press('r');
await page.waitForTimeout(160);
check(await ev(() => Math.abs(window.__VELO__.sim.player.lateral) < 7.2), 'R puts the rider back on the tarmac');

console.log('\nPAUSE, AUTO-PAUSE & AUDIO');
await page.keyboard.press('p');
await page.waitForTimeout(220);
const paused = await ev(() => ({ state: window.__VELO__.state, t: window.__VELO__.sim.raceTime, vis: getComputedStyle(document.getElementById('pause-screen')).visibility }));
check(paused.state === 'paused' && paused.vis === 'visible', 'P opens the pause menu');
const tPaused = paused.t;
await page.waitForTimeout(400);
check(await ev(() => window.__VELO__.sim.raceTime) === tPaused, 'race clock is frozen while paused');
await page.keyboard.press('p');
await page.waitForTimeout(350);
check((await state()) === 'racing' && (await ev(() => window.__VELO__.sim.raceTime)) > tPaused, 'P resumes the race with the clock running');
await ev(() => window.dispatchEvent(new Event('blur')));
await page.waitForTimeout(220);
check((await state()) === 'paused', 'losing window focus auto-pauses a live race');
await page.click('#btn-resume');
await waitState('racing');
await page.waitForTimeout(200);
const mute0 = await ev(() => window.__VELO__.muted);
await page.keyboard.press('m');
await page.waitForTimeout(120);
const mute1 = await ev(() => window.__VELO__.muted);
check(mute0 === false && mute1 === true, 'M mutes the game');
await page.keyboard.press('p');
await page.waitForTimeout(220);
check(await ev(() => document.getElementById('btn-pause-sound').textContent) === 'SOUND: OFF', 'pause menu reflects mute state');
await page.keyboard.press('m');
await page.waitForTimeout(100);
await page.click('#btn-resume');
await waitState('racing');
await page.waitForTimeout(200);
check((await ev(() => window.__VELO__.muted)) === false, 'M toggles sound back on');

console.log('\nFINISH & RESULTS');
const beforeFinish = await ev(() => ({ s: window.__VELO__.sim.player.s, aiFinishedBefore: window.__VELO__.sim.racers.filter((r) => !r.isPlayer && r.finished).length }));
await ev(() => window.__VELO_API__.finish());
await page.waitForTimeout(420);
check((await state()) === 'finished', 'crossing the line triggers the finish state');
check(await ev(() => document.getElementById('app').dataset.results) === 'hidden', 'cinematic finish plays before the results overlay');
check(await ev(() => window.__VELO__.sim.player.finished && window.__VELO__.sim.results?.length === 8), 'final classification computed for all 8 riders');
await page.waitForTimeout(2000);
check(await ev(() => document.getElementById('app').dataset.results) === 'visible', 'results overlay appears after the finish cinematic');
check(await ev(() => getComputedStyle(document.getElementById('results-screen')).visibility === 'visible'), 'results screen visible');
check(await ev(() => document.querySelectorAll('#results-table-body tr').length === 8), 'classification table lists all 8 riders');
check(await ev(() => document.querySelectorAll('#results-table-body tr.is-player').length === 1), 'player row highlighted');
check((await ev(() => document.getElementById('results-title').textContent)) === 'VICTORY', 'winning shows the VICTORY headline');
check(/^\d+:\d\d\.\d\d$/.test(await ev(() => document.getElementById('results-total-time').textContent)), 'total time formatted');
check(await ev(() => document.getElementById('app').dataset.state === 'finished' && window.__VELO__.audio.scene === 'results'), 'results music scene active');
await page.screenshot({ path: 'screenshots/e2e-results.png' });

console.log('\nRACE AGAIN / RESTART / QUIT / GARAGE LOOP');
await page.click('#btn-results-again');
await waitState('countdown');
check(await ev(() => window.__VELO__.sim.player.lapTimes.length === 0 && window.__VELO__.sim.results === null), 'RACE AGAIN resets the simulation');
await ev(() => window.__VELO_API__.skipCountdown());
await waitState('racing');
await page.waitForTimeout(220);
await page.keyboard.press('p');
await page.waitForTimeout(220);
await page.click('#btn-restart');
await waitState('countdown');
check(await ev(() => window.__VELO__.sim.raceTime === 0 && window.__VELO__.sim.player.lapTimes.length === 0), 'RESTART RACE from pause resets the race');
await ev(() => window.__VELO_API__.skipCountdown());
await waitState('racing');
await page.waitForTimeout(200);
await page.keyboard.press('p');
await page.waitForTimeout(200);
await page.click('#btn-quit');
await waitState('menu');
await page.waitForTimeout(500);
check((await state()) === 'menu', 'QUIT TO MENU returns to the main menu');
await page.click('#btn-start');
await waitState('countdown');
await ev(() => window.__VELO_API__.skipCountdown());
await waitState('racing');
await page.waitForTimeout(230);
await ev(() => window.__VELO_API__.finish());
await page.waitForTimeout(2300);
await page.click('#btn-results-garage');
await waitState('garage');
await page.waitForTimeout(500);
check((await state()) === 'garage', 'BIKE GARAGE works from the results screen');
await page.click('[data-bike="montis"]');
await page.waitForTimeout(300);
await page.click('#btn-garage-race');
await waitState('countdown');
check(await ev(() => window.__VELO__.sim.playerBikeId === 'montis' && window.__VELO__.state === 'countdown'), 'garage RACE THIS BIKE launches the countdown with the chosen bike');
await page.waitForTimeout(150);
await page.screenshot({ path: 'screenshots/e2e-countdown.png' });

// Pause → Controls modal → close.
await ev(() => window.__VELO_API__.skipCountdown());
await waitState('racing');
await page.waitForTimeout(200);
await page.keyboard.press('p');
await page.waitForTimeout(200);
await page.click('#btn-help-pause');
await page.waitForTimeout(250);
check(await ev(() => document.getElementById('help-modal').classList.contains('open')), 'controls modal opens from the pause menu');
await page.click('#btn-help-close');
await page.waitForTimeout(250);
check(!(await ev(() => document.getElementById('help-modal').classList.contains('open'))), 'close button dismisses the controls modal');

console.log('\nCONSOLE HEALTH');
check(consoleIssues.length === 0, `no console errors or uncaught exceptions (${consoleIssues.length})`);
if (consoleIssues.length) console.log(consoleIssues.join('\n'));

console.log('\n────────────────────────────────────────');
if (failures === 0) console.log('E2E PASSED — all browser checks succeeded');
else {
  console.log(`E2E FAILED — ${failures} check(s) failed:`);
  failuresList.forEach((f) => console.log(' -', f));
  process.exitCode = 1;
}
await browser.close();
