// ---------------------------------------------------------------------------
// VELOCITY — simulation / gameplay-logic tests (no browser required)
//   node tests/sim.mjs
// ---------------------------------------------------------------------------
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { RaceSim } from '../src/sim.js';
import { Track } from '../src/track.js';
import { BIKES, DIFFICULTIES, MAX_LAT, ROAD_HALF, WHEELBASE } from '../src/config.js';
import { angleDelta, clamp, mulberry32 } from '../src/utils.js';

const DT = 1 / 90;
const track = new Track();
const results = [];
let failures = 0;

function test(name, fn) {
  const t0 = performance.now();
  try {
    fn();
    const ms = performance.now() - t0;
    results.push({ name, ok: true, ms });
    console.log(`  ✓ ${name} (${ms.toFixed(0)} ms)`);
  } catch (err) {
    failures++;
    results.push({ name, ok: false, ms: performance.now() - t0 });
    console.log(`  ✗ ${name}`);
    console.log(String(err && err.stack ? err.stack : err).split('\n').slice(0, 4).join('\n'));
  }
}

const NEUTRAL = { throttle: false, brake: false, steer: 0, sprint: false, drift: false };

// ---------------------------------------------------------------------------
// A tidy computer-controlled rider used to prove the player's bike physics
// can complete a full race. Mirrors the in-game AI logic but sends keyboard-
// style input through the same RaceSim.step() path as a human.
// ---------------------------------------------------------------------------
function makeBot() {
  return {
    rng: mulberry32(7777),
    cooldown: 1.5,
    sprintLeft: 0,
    avoidDir: 0,
    avoidId: null,
    traffic: true,
  };
}

function botInputs(sim, bot) {
  const p = sim.player;
  const st = p.stats;
  const fx = Math.sin(p.heading);
  const fz = Math.cos(p.heading);
  const rx = Math.cos(p.heading);
  const rz = -Math.sin(p.heading);
  let block = null;
  let bAhead = 1e9;
  let bSide = 0;
  if (bot.traffic) {
    for (const o of sim.racers) {
      if (o === p) continue;
      const dx = o.pos.x - p.pos.x;
      const dz = o.pos.z - p.pos.z;
      const ahead = dx * fx + dz * fz;
      const side = dx * rx + dz * rz;
      if (ahead > -0.4 && ahead < 12 && Math.abs(side) < 1.7 && ahead < bAhead) {
        block = o;
        bAhead = ahead;
        bSide = side;
      }
    }
  }

  // Speed planning: brake early enough for the sharpest upcoming bend.
  let target = st.topSpeed;
  for (let d = 2; d <= 52; d += 2) {
    const c = Math.abs(track.curvatureAt(p.s + d));
    if (c > 0.003) {
      const vc = Math.sqrt(7.2 * st.grip * 0.955 / c);
      const va = Math.sqrt(vc * vc + 2 * 4.8 * d);
      if (va < target) target = va;
    }
  }

  const cornerAhead = track.maxCurvatureAhead(p.s, 10, 44) < 0.012;
  bot.cooldown -= DT;
  bot.sprintLeft -= DT;
  const finale = track.length - p.s < 170 && p.lapsCompleted >= sim.laps - 1;
  if (bot.sprintLeft > 0) {
    if (p.stamina < 7 || p.exhausted) bot.sprintLeft = 0;
  } else if (bot.cooldown <= 0 && p.stamina > 35 && p.speed > 8 && (cornerAhead || finale)) {
    if (finale) {
      bot.sprintLeft = 2.8;
      bot.cooldown = 1.0;
    } else {
      bot.sprintLeft = 1.8 + bot.rng() * 1.3;
      bot.cooldown = 3.2 + bot.rng() * 2.5;
    }
  }
  const sprint = bot.sprintLeft > 0 && p.stamina > 0;
  if (sprint) target = Math.min(target, st.topSpeed * st.sprintMult * 0.995);

  let targetLat = track.racingLineAt(p.s + clamp(p.speed * 0.5, 5, 11));
  if (block) {
    let dir = bot.avoidDir;
    if (!dir || bot.avoidId !== block.id) {
      dir = block.lateral > 1.25 ? -1 : block.lateral < -1.25 ? 1 : bSide >= 0 ? -1 : 1;
      if (Math.abs(bSide) < 0.25) dir = bot.rng() < 0.5 ? -1 : 1;
      bot.avoidDir = dir;
      bot.avoidId = block.id;
    }
    targetLat = clamp(block.lateral + dir * 2.35, -5.2, 5.2);
    if (bAhead < 5.2 && Math.abs(bSide) < 1.05) target = Math.min(target, Math.max(2, block.speed + 0.05));
  } else {
    bot.avoidDir = 0;
    bot.avoidId = null;
  }

  const look = clamp(p.speed * 0.52 + 4.8, 6.5, 18.5);
  const pt = track.posAt(p.s + look, targetLat);
  const desired = Math.atan2(pt.x - p.pos.x, pt.z - p.pos.z);
  const alpha = angleDelta(desired, p.heading);
  const yawMax = 1.15 * st.handling;
  const maxAngle = Math.min(0.55, Math.atan((yawMax * WHEELBASE) / Math.max(p.speed, 1.2)));
  const steer = clamp(
    Math.atan((2 * Math.sin(alpha) * WHEELBASE) / look) / Math.max(maxAngle, 0.02),
    -1,
    1
  );
  let throttle = p.speed < target - 0.1;
  let brake = p.speed > target + 0.4;
  if (block && bAhead < 5.2 && Math.abs(bSide) < 1.05 && p.speed > target + 0.1) {
    brake = true;
    throttle = false;
  }
  if (brake) throttle = false;
  return { throttle, brake, steer, sprint: sprint && throttle && !brake, drift: false };
}

function runBotRace({ difficulty = 'pro', bike = 'aeris', laps = 2, traffic = true, maxSeconds = 280, seed = 20261215 } = {}) {
  const sim = new RaceSim(track, { laps, difficulty, playerBikeId: bike, seed });
  sim.start();
  const bot = makeBot();
  bot.traffic = traffic;
  const p = sim.player;
  let t = 0;
  let offroadSteps = 0;
  let sprintSteps = 0;
  let topSpeed = 0;
  let driftSteps = 0;
  while (!sim.finished && t < maxSeconds) {
    sim.step(DT, botInputs(sim, bot));
    t += DT;
    if (p.offroad) offroadSteps++;
    if (p.sprinting) sprintSteps++;
    if (p.drifting) driftSteps++;
    topSpeed = Math.max(topSpeed, p.speed * 3.6);
  }
  return { sim, player: p, time: t, offroadSteps, sprintSteps, driftSteps, topSpeed };
}

function runAIField({ difficulty = 'pro', laps = 2, maxSeconds = 280 } = {}) {
  const sim = new RaceSim(track, { laps, difficulty, seed: 424242 });
  sim.start();
  const finished = [];
  let t = 0;
  let offroadSteps = 0;
  while (t < maxSeconds && finished.length < sim.racers.length - 1) {
    sim.step(DT, NEUTRAL);
    t += DT;
    for (const r of sim.racers) {
      if (r.isPlayer) continue;
      if (r.offroad) offroadSteps++;
      if (r.finished && !finished.includes(r)) finished.push(r);
    }
  }
  return { sim, finished, time: t, offroadSteps };
}

// ===========================================================================
console.log('\nTRACK');
test('circuit is a closed, ~1.2 km alpine lap with all three sectors', () => {
  assert.ok(track.length > 1100 && track.length < 1350, `unexpected length ${track.length}`);
  assert.equal(track.count, 1100);
  const first = track.samples[0].p;
  const last = track.samples[track.count - 1].p;
  assert.ok(first.distanceTo(last) < 2.0, 'track seam is not closed');
  assert.equal(track.checkpointS.length, 3);
  assert.ok(track.checkpointS[0] > 250 && track.checkpointS[2] < track.length - 250);
  assert.ok(Math.max(...track.curvature.map(Math.abs)) > 0.04, 'no real corners found');
  assert.ok(track.bounds.maxY - track.bounds.minY > 8, 'circuit should climb and descend');
});

test('nearest-point queries on the track are consistent', () => {
  for (const s of [0, 137, 500, 900, track.length - 25]) {
    const p = track.posAt(s, 2.2);
    const f = track.frameAt(s);
    const q = track.locate(p.x, p.z, -1);
    assert.ok(Math.abs(q.s - s) < 2.5, `s mismatch at ${s}: ${q.s}`);
    assert.ok(Math.abs(Math.abs(q.lateral) - 2.2) < 0.2, `lateral mismatch at ${s}: ${q.lateral}`);
    assert.ok(Math.abs(q.centerY - f.y) < 0.15);
  }
});

// ===========================================================================
console.log('\nAI RACING');
test('a full AI field completes 2 laps cleanly on Pro', () => {
  const { sim, finished, offroadSteps } = runAIField({ difficulty: 'pro', laps: 2 });
  assert.equal(finished.length, 7, 'all seven AI riders should finish');
  const totalRacerSteps = 7 * (sim.raceTime / DT);
  assert.ok(offroadSteps / totalRacerSteps < 0.01, `AI spent too long off-road: ${offroadSteps} steps`);
  for (const r of finished) {
    assert.equal(r.lapsCompleted, 2);
    assert.equal(r.lapTimes.length, 2);
    assert.equal(r.nextCheckpoint, -1);
    assert.ok(r.finishTime > 150 && r.finishTime < 230, `${r.short} finish time ${r.finishTime}`);
    assert.ok(r.lapTimes.every((x) => x > 70 && x < 115), `${r.short} lap split out of range`);
    assert.ok(r.lapTimes[1] < r.lapTimes[0], 'second lap should be faster than the standing-start lap');
    assert.ok(r.bestLap <= Math.min(...r.lapTimes) + 1e-9);
  }
  // The pack should stay reasonably tight so every race feels like a race.
  const times = finished.map((r) => r.finishTime);
  assert.ok(Math.max(...times) - Math.min(...times) < 20, 'AI pack spread too wide');
});

test('difficulty tiers produce clearly different AI pace', () => {
  const avg = (diff) => {
    const { finished } = runAIField({ difficulty: diff, laps: 2 });
    return finished.reduce((a, r) => a + r.finishTime, 0) / finished.length;
  };
  const rookie = avg('rookie');
  const pro = avg('pro');
  const elite = avg('elite');
  console.log(`      average 2-lap finish: rookie ${rookie.toFixed(1)}s · pro ${pro.toFixed(1)}s · elite ${elite.toFixed(1)}s`);
  assert.ok(rookie > pro + 8, 'rookie should be meaningfully slower than pro');
  assert.ok(pro > elite + 2, 'elite should be meaningfully faster than pro');
});

test('AI riders race each other: positions change and laps are counted', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro', seed: 999 });
  sim.start();
  let t = 0;
  let sawOrderChange = false;
  let initialOrder = sim.racers.filter((r) => !r.isPlayer).map((r) => r.id).join(',');
  let lapEvents = 0;
  while (t < 200) {
    sim.step(DT, NEUTRAL);
    t += DT;
    const order = sim.racers
      .filter((r) => !r.isPlayer)
      .slice()
      .sort((a, b) => b.raceDist - a.raceDist)
      .map((r) => r.id)
      .join(',');
    if (order !== initialOrder) sawOrderChange = true;
    for (const r of sim.racers) if (r.lapsCompleted >= 1) lapEvents = Math.max(lapEvents, r.lapsCompleted);
    if (sim.racers.every((r) => r.isPlayer || r.finished)) break;
  }
  assert.ok(sawOrderChange, 'AI order never changed');
  assert.ok(lapEvents >= 1, 'no AI completed a lap');
  assert.ok(sim.racers.filter((r) => !r.isPlayer).every((r) => r.position >= 1 && r.position <= 8));
});

// ===========================================================================
console.log('\nPLAYER PHYSICS');
test('throttle accelerates, wheels/race distance advance, stamina is full', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro', playerBikeId: 'aeris' });
  sim.start();
  const p = sim.player;
  const s0 = p.s;
  for (let i = 0; i < 90 * 2; i++) sim.step(DT, { ...NEUTRAL, throttle: true });
  assert.ok(p.speed > 4.5, `speed after 2s: ${p.speed}`);
  assert.ok(p.pedaling);
  assert.ok(track.deltaS(p.s, s0) > 3, 'player did not move along the circuit');
  assert.ok(Math.abs(p.stamina - 100) < 0.01);
  assert.equal(p.position, 5, 'player should keep grid position when everyone else is stationary');
});

test('braking scrubs speed quickly and cannot reverse', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro' });
  sim.start();
  const p = sim.player;
  for (let i = 0; i < 90 * 4; i++) sim.step(DT, { ...NEUTRAL, throttle: true });
  const fast = p.speed;
  for (let i = 0; i < 90 * 1.2; i++) sim.step(DT, { ...NEUTRAL, brake: true });
  assert.ok(fast > 7, `should reach speed first (${fast})`);
  assert.ok(p.speed < fast * 0.45, `braking too weak: ${fast} -> ${p.speed}`);
  for (let i = 0; i < 90 * 6; i++) sim.step(DT, { ...NEUTRAL, brake: true });
  assert.equal(p.speed, 0, 'speed should never go negative');
});

test('steering right/left turns the bike in the expected direction', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro' });
  sim.start();
  const p = sim.player;
  for (let i = 0; i < 90 * 2; i++) sim.step(DT, { ...NEUTRAL, throttle: true });
  const h0 = p.heading;
  for (let i = 0; i < 25; i++) sim.step(DT, { ...NEUTRAL, throttle: true, steer: 1 });
  const h1 = p.heading;
  assert.ok(h1 > h0 + 0.015, `steering right should increase heading (${h0} -> ${h1})`);
  assert.ok(p.steer > 0.5, 'steer input should register');
  for (let i = 0; i < 70; i++) sim.step(DT, { ...NEUTRAL, throttle: true, steer: -1 });
  assert.ok(p.heading < h1 - 0.08, 'steering left should reduce heading');
});

test('sprint boosts acceleration, drains stamina, and recovers when released', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro', playerBikeId: 'aeris' });
  sim.start();
  const p = sim.player;
  const sim2 = new RaceSim(track, { laps: 2, difficulty: 'pro', playerBikeId: 'aeris' });
  sim2.start();
  const p2 = sim2.player;
  for (let i = 0; i < 90 * 3; i++) {
    sim.step(DT, { ...NEUTRAL, throttle: true, sprint: true });
    sim2.step(DT, { ...NEUTRAL, throttle: true });
  }
  assert.ok(p.speed > p2.speed + 0.9, `sprint should be faster (${p.speed.toFixed(2)} vs ${p2.speed.toFixed(2)})`);
  assert.ok(p.stamina < 75, `sprint should cost stamina (${p.stamina.toFixed(1)})`);
  assert.ok(p.sprinting);
  const before = p.stamina;
  for (let i = 0; i < 90 * 3; i++) sim.step(DT, { ...NEUTRAL, throttle: true });
  assert.ok(p.stamina > before + 15, 'stamina should regenerate when not sprinting');
  assert.ok(!p.exhausted);
});

test('stamina exhaustion disables sprint until partially recovered', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro', playerBikeId: 'aeris' });
  sim.start();
  const p = sim.player;
  let t = 0;
  while (!p.exhausted && t < 25) {
    sim.step(DT, { ...NEUTRAL, throttle: true, sprint: true });
    t += DT;
  }
  assert.ok(p.exhausted, 'rider should eventually empty the tank');
  assert.ok(p.stamina <= 0.01 && !p.sprinting);
  for (let i = 0; i < 90 * 0.6; i++) sim.step(DT, { ...NEUTRAL, throttle: true, sprint: true });
  assert.ok(!p.sprinting, 'sprint must stay locked while exhausted');
  for (let i = 0; i < 90 * 3.5; i++) sim.step(DT, { ...NEUTRAL, throttle: true });
  assert.ok(!p.exhausted && p.stamina > 16, 'rider should recover after backing off');
});

test('power slide rotates faster than normal steering and scrubs speed', () => {
  // Normal cornering vs drifting, identical speeds and steering input.
  const make = () => {
    const sim = new RaceSim(track, { laps: 2, difficulty: 'pro' });
    sim.start();
    const p = sim.player;
    // Put the rider up to speed on the start straight, then teleport to the
    // straight centreline so AI traffic cannot interfere.
    p.speed = 13;
    const f = track.frameAt(60);
    const pos = track.posAt(60, 0);
    p.pos.x = pos.x;
    p.pos.z = pos.z;
    p.heading = f.heading;
    p.s = f.s;
    p.prevS = f.s;
    p.idx = Math.floor(f.s / track.ds);
    p.lateral = 0;
    p.raceDist = 60;
    for (const r of sim.racers) {
      if (!r.isPlayer) {
        // Park the AI far behind on another part of the lap.
        const q = track.posAt(250, 0);
        r.pos.x = q.x;
        r.pos.z = q.z;
        r.speed = 0;
        r.raceDist = -500;
      }
    }
    return { sim, p };
  };
  const a = make();
  const b = make();
  let h0a = a.p.heading;
  let h0b = b.p.heading;
  for (let i = 0; i < 26; i++) {
    a.sim.step(DT, { ...NEUTRAL, throttle: true, steer: 1 });
    b.sim.step(DT, { ...NEUTRAL, throttle: true, steer: 1, drift: true });
  }
  const normalYaw = angleDelta(a.p.heading, h0a);
  const driftYaw = angleDelta(b.p.heading, h0b);
  assert.ok(b.p.drifting, 'drift flag should be active');
  assert.ok(Math.abs(b.p.slip) > 0.1, `drift slip angle too small: ${b.p.slip}`);
  assert.ok(driftYaw > normalYaw * 1.15, `drift should rotate faster (${driftYaw.toFixed(3)} vs ${normalYaw.toFixed(3)})`);
  assert.ok(b.p.speed < a.p.speed - 0.1, `drift should scrub speed (${b.p.speed.toFixed(2)} vs ${a.p.speed.toFixed(2)})`);
  // Releasing Space straightens the bike back up.
  for (let i = 0; i < 40; i++) b.sim.step(DT, { ...NEUTRAL, throttle: true });
  assert.equal(b.p.drifting, false);
  assert.ok(Math.abs(b.p.slip) < 0.05, 'slip angle should settle after a slide');
});

test('off-road grass slows the bike and barrier contact clamps lateral position', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro' });
  sim.start();
  const p = sim.player;
  p.speed = 12;
  const f = track.frameAt(120);
  const pos = track.posAt(120, 7.8);
  p.pos.x = pos.x;
  p.pos.z = pos.z;
  p.heading = f.heading;
  p.s = f.s;
  p.prevS = f.s;
  p.raceDist = 120;
  p.idx = Math.floor(f.s / track.ds);
  p.lateral = 7.8;
  for (let i = 0; i < 60; i++) sim.step(DT, { ...NEUTRAL, throttle: true });
  assert.ok(p.offroad, 'rider beyond the white line should be flagged off-road');
  assert.ok(p.speed < 9.5, `off-road speed should be suppressed (${p.speed.toFixed(2)})`);
  assert.ok(Math.abs(p.lateral) <= MAX_LAT + 0.02, `barrier violated: lateral ${p.lateral}`);

  // Now keep steering into the barrier: it must never let the bike leave.
  for (let i = 0; i < 180; i++) sim.step(DT, { ...NEUTRAL, throttle: true, steer: 1 });
  assert.ok(Math.abs(p.lateral) <= MAX_LAT + 0.03, `bike escaped the barrier: lateral ${p.lateral}`);
});

test('wrong-way detection triggers when turning around', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro' });
  sim.start();
  const p = sim.player;
  const f = track.frameAt(80);
  p.speed = 3;
  p.heading = f.heading + Math.PI;
  for (const r of sim.racers) if (!r.isPlayer) { r.pos.x += 50; r.raceDist = -999; }
  for (let i = 0; i < 25; i++) sim.step(DT, { ...NEUTRAL, throttle: true });
  assert.ok(p.wrongWay, 'wrong-way flag should be set');
  sim.respawnRacer(p);
  assert.equal(p.wrongWay, false, 'respawn should clear wrong-way state');
  assert.ok(Math.abs(p.lateral) < ROAD_HALF);
});

test('slipstream drafting is detected behind a rival and absent when clear', () => {
  const sim = new RaceSim(track, { laps: 2, difficulty: 'pro', playerBikeId: 'aeris' });
  sim.start();
  const p = sim.player;
  const target = sim.byId.lukas;
  const f = track.frameAt(100);
  const leadPos = track.posAt(100, 0);
  const chasePos = track.posAt(94.5, 0.4);
  target.pos.x = leadPos.x;
  target.pos.z = leadPos.z;
  target.heading = f.heading;
  target.s = f.s;
  target.speed = 12;
  target.raceDist = 100;
  target.lateral = 0;
  p.pos.x = chasePos.x;
  p.pos.z = chasePos.z;
  p.heading = f.heading;
  p.s = f.s;
  p.speed = 12;
  p.raceDist = 94.5;
  p.lateral = 0.4;
  for (const r of sim.racers) {
    if (r !== target && !r.isPlayer) {
      const q = track.posAt(500 + r.gridIndex * 4, 0);
      r.pos.x = q.x;
      r.pos.z = q.z;
      r.speed = 0;
      r.raceDist = -500;
    }
  }
  sim.step(DT, { ...NEUTRAL, throttle: true });
  assert.ok(p.drafting, 'player should be drafting 5.5 m behind the lead rider');
  p.raceDist = 300;
  p.pos.x = track.posAt(300, 0).x;
  p.pos.z = track.posAt(300, 0).z;
  target.raceDist = 100;
  target.pos.x = leadPos.x;
  target.pos.z = leadPos.z;
  sim.step(DT, { ...NEUTRAL, throttle: true });
  assert.equal(p.drafting, false, 'no draft when far away');
});

// ===========================================================================
console.log('\nFULL RACE LOOP (bot-driven player)');
for (const bike of ['aeris', 'vento', 'montis']) {
  test(`${bike} completes a 2-lap Pro race through the real input/physics path`, () => {
    const { sim, player, time, offroadSteps, sprintSteps, topSpeed } = runBotRace({
      difficulty: 'pro',
      bike,
      laps: 2,
      traffic: true,
    });
    assert.ok(player.finished, `${bike} bot did not finish within the limit (t=${time.toFixed(1)})`);
    assert.equal(sim.finished, true);
    assert.equal(player.lapsCompleted, 2);
    assert.equal(player.lapTimes.length, 2);
    assert.equal(sim.results.length, 8);
    assert.equal(sim.getPlayerLap(), 2);
    assert.ok(player.bestLap > 70 && player.bestLap < 110, `best lap ${player.bestLap}`);
    assert.ok(offroadSteps < 220, `too many off-road steps: ${offroadSteps}`);
    assert.ok(sprintSteps > 90 * 15, `bot should use the sprint (${(sprintSteps / 90).toFixed(1)}s)`);
    assert.ok(topSpeed > 45, `top speed too low: ${topSpeed}`);
    // Results must be a clean permutation with the player in the list.
    const order = sim.results.map((r) => r.position);
    assert.deepEqual(order, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(sim.results.filter((r) => r.position === 1).length, 1);
    assert.equal(sim.results.filter((r) => r.isPlayer).length, 1);
    assert.ok(sim.playerResult && sim.playerResult.position === player.position);
    assert.ok(sim.results[0].time <= sim.playerResult.time || sim.playerResult.position > 1);
    const bestAI = Math.min(...sim.results.filter((r) => !r.isPlayer).map((r) => r.time));
    console.log(
      `      ${bike}: ${player.position}${ordinalSuffix(player.position)} of 8 · ${time.toFixed(1)}s · best lap ${player.bestLap.toFixed(2)}s · top ${topSpeed.toFixed(0)} km/h · fastest rival ${bestAI.toFixed(1)}s (${sim.results.filter((r) => !r.isPlayer && r.estimated).length} projected)`
    );
  });
}

test('results classification is sorted by time and gaps are consistent', () => {
  const { sim } = runBotRace({ difficulty: 'pro', bike: 'aeris', laps: 2, traffic: true });
  let prev = 0;
  for (const r of sim.results) {
    assert.ok(r.time >= prev - 1e-6, 'results not sorted');
    prev = r.time;
    if (r.position === 1) assert.equal(r.gap, 0);
    else assert.ok(Math.abs(r.gap - (r.time - sim.results[0].time)) < 1e-6);
    assert.ok(r.estimated === false || r.estimated === true);
  }
  const exact = sim.results.filter((r) => !r.estimated);
  assert.ok(exact.some((r) => r.isPlayer), 'player time must be exact');
});

test('a 3-lap race gives players who finish before the field a full classification', () => {
  const { sim, player } = runBotRace({ difficulty: 'rookie', bike: 'vento', laps: 3, traffic: true, maxSeconds: 380 });
  assert.ok(player.finished, 'bot should finish the 3-lap race');
  assert.equal(player.lapsCompleted, 3);
  assert.equal(player.lapTimes.length, 3);
  assert.equal(sim.results.length, 8);
  assert.ok(player.bestLap > 70 && player.bestLap < 120);
});

// ===========================================================================
// tiny local ordinal suffix helper so the test log doesn't import DOM utilities
function ordinalSuffix(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return 'th';
  return ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
}

console.log('\n────────────────────────────────────────');
if (failures === 0) {
  console.log(`ALL ${results.length} TESTS PASSED`);
} else {
  console.log(`${failures} of ${results.length} TESTS FAILED`);
  process.exitCode = 1;
}
