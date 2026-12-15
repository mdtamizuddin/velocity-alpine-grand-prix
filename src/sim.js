import {
  BIKES,
  BIKE_BY_ID,
  DIFFICULTIES,
  GRID_COLUMN,
  GRID_FIRST_S_BACK,
  GRID_ORDER,
  GRID_ROW_GAP,
  MAX_LAT,
  PLAYER_IDENTITY,
  RIVALS,
  ROAD_HALF,
  WHEELBASE,
  buildRiderVisualSpec,
} from './config.js';
import { Vector3 } from 'three';
import {
  angleDelta,
  clamp,
  damp,
  mulberry32,
} from './utils.js';

const G = 9.81;
const GRIP_ACCEL = 7.2; // baseline lateral grip on asphalt (m/s^2)
const BRAKE_DECEL = 7.0;
const MAX_YAW_BASE = 1.15;
const SPRINT_DRAIN_PLAYER = 13.0;
const SPRINT_DRAIN_AI = 11.2;
const STAMINA_REGEN = 8.4;
const DRIFT_YAW_BOOST = 1.5;

function cssFromHex(hex) {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export class RaceSim {
  constructor(track, options = {}) {
    this.track = track;
    this.laps = options.laps ?? 3;
    this.difficultyKey = options.difficulty ?? 'pro';
    this.difficulty = DIFFICULTIES[this.difficultyKey] || DIFFICULTIES.pro;
    this.bikeId = options.playerBikeId ?? 'aeris';
    this.seed = options.seed ?? 20261215;
    this.seedCounter = 0;

    this.racers = [];
    this.events = [];
    this.raceTime = 0;
    this.started = false;
    this.finished = false;
    this.finishCount = 0;
    this.standings = [];
    this.results = null;
    this.playerResult = null;
    this.playerBikeId = BIKE_BY_ID[this.bikeId] ? this.bikeId : BIKES[0].id;

    this._buildRacers();
    this.reset();
  }

  // -------------------------------------------------------------------------
  _createPlayerRacer() {
    const bike = BIKE_BY_ID[this.playerBikeId] || BIKES[0];
    const gridIndex = GRID_ORDER.indexOf('player');
    return {
      ...this._baseRacer(PLAYER_IDENTITY, gridIndex),
      isPlayer: true,
      bikeId: bike.id,
      stats: {
        topSpeed: bike.stats.topSpeed,
        sprintMult: bike.stats.sprint,
        accel: bike.stats.accel,
        handling: bike.stats.handling,
        staminaFactor: bike.stats.stamina,
        grip: bike.stats.grip,
        cornerAccel: GRIP_ACCEL * bike.stats.grip,
      },
      visualSpec: {
        primary: bike.primary,
        secondary: bike.secondary,
        accent: bike.accent,
        tape: bike.tape,
        saddle: bike.saddle,
        skin: PLAYER_IDENTITY.skin,
        wheelDepth: bike.wheelDepth,
        frameStyle: bike.frameStyle,
        torso: bike.torso,
      },
      accentCss: bike.colorCss,
      ai: null,
    };
  }

  _createAIRacer(rival, gridIndex) {
    return {
      ...this._baseRacer(rival, gridIndex),
      isPlayer: false,
      rival,
      bikeId: rival.bikeId,
      visualSpec: buildRiderVisualSpec({
        primary: rival.primary,
        secondary: rival.secondary,
        accent: rival.accent,
        skin: rival.skin,
        bikeId: rival.bikeId,
      }),
      accentCss: cssFromHex(rival.accent),
      ai: null,
    };
  }

  _baseRacer(identity, gridIndex) {
    const row = Math.floor(gridIndex / 2);
    const col = gridIndex % 2;
    return {
      id: identity.id,
      name: identity.name,
      short: identity.short || identity.name,
      country: identity.country,
      team: identity.team,
      number: identity.number,
      gridIndex,
      gridRow: row,
      gridCol: col,
      dir: 0,
      pos: { x: 0, z: 0 },
      heading: 0,
      speed: 0,
      steer: 0,
      lean: 0,
      slip: 0,
      yawRate: 0,
      slope: 0,
      curvature: 0,
      idx: 0,
      s: 0,
      lateral: 0,
      prevS: 0,
      centerY: 0,
      trackHeading: 0,
      raceDist: 0,
      lapsCompleted: 0,
      nextCheckpoint: 0,
      lapTimes: [],
      bestLap: null,
      lapStartTime: 0,
      finished: false,
      finishTime: null,
      finishOrder: -1,
      estFinishTime: null,
      stamina: 100,
      exhausted: false,
      sprinting: false,
      drafting: false,
      drifting: false,
      offroad: false,
      wrongWay: false,
      pedaling: false,
      braking: false,
      control: { throttle: false, brake: false, steer: 0, drift: false },
      lastBumpTime: -99,
      lastEdgeTime: -99,
      lastBumpMagnitude: 0,
      lastEdgeMagnitude: 0,
      stuckTime: 0,
      position: gridIndex + 1,
      _lastDraft: false,
    };
  }

  _buildRacers() {
    // Build in grid order so indices and the starting order line up.
    for (let i = 0; i < GRID_ORDER.length; i++) {
      const id = GRID_ORDER[i];
      if (id === 'player') {
        this.player = this._createPlayerRacer();
        this.racers.push(this.player);
      } else {
        const rival = RIVALS.find((r) => r.id === id);
        if (!rival) continue;
        this.racers.push(this._createAIRacer(rival, i));
      }
    }
    this.player.gridIndex = GRID_ORDER.indexOf('player');
    this.byId = Object.fromEntries(this.racers.map((r) => [r.id, r]));
  }

  setPlayerBike(bikeId) {
    if (!BIKE_BY_ID[bikeId]) return;
    this.playerBikeId = bikeId;
    const bike = BIKE_BY_ID[bikeId];
    const p = this.player;
    p.bikeId = bike.id;
    p.stats = {
      topSpeed: bike.stats.topSpeed,
      sprintMult: bike.stats.sprint,
      accel: bike.stats.accel,
      handling: bike.stats.handling,
      staminaFactor: bike.stats.stamina,
      grip: bike.stats.grip,
      cornerAccel: GRIP_ACCEL * bike.stats.grip,
    };
    p.visualSpec = {
      primary: bike.primary,
      secondary: bike.secondary,
      accent: bike.accent,
      tape: bike.tape,
      saddle: bike.saddle,
      skin: PLAYER_IDENTITY.skin,
      wheelDepth: bike.wheelDepth,
      frameStyle: bike.frameStyle,
      torso: bike.torso,
    };
    p.accentCss = bike.colorCss;
  }

  setLaps(laps) {
    this.laps = clamp(Math.round(laps), 1, 20);
  }

  setDifficulty(key) {
    if (!DIFFICULTIES[key]) return;
    this.difficultyKey = key;
    this.difficulty = DIFFICULTIES[key];
  }

  get totalDistance() {
    return this.laps * this.track.length;
  }

  // -------------------------------------------------------------------------
  _setupAI(r, rng) {
    const diff = this.difficulty;
    const b = r.rival.base;
    const stats = r.stats || (r.stats = {});
    stats.topSpeed = b.cruise * diff.cruise;
    stats.sprintMult = (b.sprint * diff.sprint) / stats.topSpeed;
    stats.accel = b.accel * diff.accel;
    stats.handling = 0.97 + (b.grip - 0.88) * 0.35;
    stats.staminaFactor = b.stamina;
    stats.grip = clamp(b.grip * diff.grip, 0.7, 1.08);
    stats.cornerAccel = GRIP_ACCEL * stats.grip * (diff.corner ?? 0.93);
    r.ai = {
      rng,
      reaction: (r.gridIndex % 3) * 0.035 + 0.08 + rng() * 0.22,
      preferredLat: (rng() * 2 - 1) * 0.78,
      aggression: b.aggression,
      cruiseTop: stats.topSpeed,
      sprintTop: stats.topSpeed * stats.sprintMult,
      accel: stats.accel,
      cornerAccel: stats.cornerAccel,
      targetLateral: r.lateral || 0,
      targetSpeed: 0,
      cornerLimit: 99,
      sprintTimeLeft: 0,
      sprintCooldown: 1.6 + rng() * 2.6,
      decisionTimer: 0.2 + rng() * 0.5,
      sprintCount: 0,
      rubber: 1,
      avoidRiderId: null,
      avoidDir: 0,
      avoidTimer: 0,
      lastLateral: r.lateral || 0,
    };
  }

  reset() {
    this.seedCounter++;
    this.raceTime = 0;
    this.started = false;
    this.finished = false;
    this.finishCount = 0;
    this.results = null;
    this.playerResult = null;
    this.events.length = 0;
    this._bumpCooldown = {};

    const track = this.track;
    const L = this.track.length;
    for (const r of this.racers) {
      const row = Math.floor(r.gridIndex / 2);
      const col = r.gridIndex % 2;
      const gridS = L - GRID_FIRST_S_BACK - row * GRID_ROW_GAP;
      const lat = (col === 0 ? -1 : 1) * GRID_COLUMN;
      const f = track.frameAt(gridS);
      const p = track.posAt(gridS, lat);
      const q = track.locate(p.x, p.z, Math.floor(gridS / track.ds));
      // Look down the road from the grid so riders roll cleanly onto the
      // racing line without drifting toward the barrier on launch.
      const aim = track.posAt(gridS + 26, 0);
      r.pos.x = p.x;
      r.pos.z = p.z;
      r.heading = Math.atan2(aim.x - p.x, aim.z - p.z);
      r.speed = 0;
      r.steer = 0;
      r.lean = 0;
      r.slip = 0;
      r.yawRate = 0;
      r.slope = f.slope;
      r.curvature = f.curvature;
      r.idx = q.idx;
      r.s = q.s;
      r.prevS = q.s;
      r.lateral = q.lateral;
      r.centerY = q.centerY;
      r.trackHeading = q.heading;
      r.raceDist = (q.s >= L * 0.85 ? q.s - L : -((L - q.s) % L));
      r.lapsCompleted = 0;
      r.nextCheckpoint = 0;
      r.lapTimes = [];
      r.bestLap = null;
      r.lapStartTime = 0;
      r.finished = false;
      r.finishTime = null;
      r.finishOrder = -1;
      r.estFinishTime = null;
      r.stamina = 100;
      r.exhausted = false;
      r.sprinting = false;
      r.drafting = false;
      r.drifting = false;
      r.offroad = false;
      r.wrongWay = false;
      r.pedaling = false;
      r.braking = false;
      r.lastBumpTime = -99;
      r.lastEdgeTime = -99;
      r.lastBumpMagnitude = 0;
      r.lastEdgeMagnitude = 0;
      r.stuckTime = 0;
      r.control.throttle = false;
      r.control.brake = false;
      r.control.steer = 0;
      r.control.drift = false;
      r.position = r.gridIndex + 1;
      r._lastDraft = false;
      if (!r.isPlayer) {
        const rng = mulberry32(this.seed + this.seedCounter * 104729 + r.gridIndex * 7919 + 101);
        this._setupAI(r, rng);
      }
    }
    this._computeStandings();
  }

  start() {
    this.started = true;
    this.raceTime = 0;
    for (const r of this.racers) r.lapStartTime = 0;
  }

  // -------------------------------------------------------------------------
  _emit(ev) {
    this.events.push(ev);
    if (this.events.length > 160) this.events.splice(0, this.events.length - 160);
  }

  _updatePlayer(input) {
    const p = this.player;
    if (p.finished) {
      p.control.throttle = false;
      p.control.brake = true;
      p.control.steer = 0;
      p.control.drift = false;
      p.sprinting = false;
      return;
    }
    const inp = input || {};
    const brake = !!inp.brake;
    const wantSprint = !!inp.sprint && !brake;
    const throttle = (!!inp.throttle || wantSprint) && !brake;
    const steer = clamp(inp.steer || 0, -1, 1);
    const drift = !!inp.drift;
    p.sprinting = wantSprint && throttle && !p.exhausted && !drift;
    p.control.throttle = throttle;
    p.control.brake = brake;
    p.control.steer = steer;
    p.control.drift = drift;
  }

  _computeCornerLimit(r) {
    const track = this.track;
    const ai = r.ai;
    const s = r.s;
    let limit = r.sprinting ? ai.sprintTop : ai.cruiseTop;
    const brakeSkill = 4.8;
    for (let d = 2; d <= 52; d += 2) {
      const c = Math.abs(track.curvatureAt(s + d));
      if (c > 0.003) {
        const vCorner = Math.sqrt(ai.cornerAccel / c);
        const vAllowed = Math.sqrt(vCorner * vCorner + 2 * brakeSkill * d);
        if (vAllowed < limit) limit = vAllowed;
      }
    }
    return limit;
  }

  _updateAI(r, dt) {
    const ai = r.ai;
    const track = this.track;
    const L = track.length;
    const rng = ai.rng;

    if (this.raceTime < ai.reaction) {
      r.control.throttle = false;
      r.control.brake = false;
      r.control.steer = 0;
      r.sprinting = false;
      return;
    }

    // Finished riders cool down and cruise.
    if (r.finished) {
      r.sprinting = false;
      r.control.throttle = r.speed < 9.2;
      r.control.brake = r.speed > 10.4;
      const look = 9;
      const pt = track.posAt(r.s + look, 0, _v1);
      const desired = Math.atan2(pt.x - r.pos.x, pt.z - r.pos.z);
      const alpha = angleDelta(desired, r.heading);
      const maxAngle = maxSteerAngle(r.speed, r.stats.handling, false);
      r.control.steer = clamp(Math.atan((2 * Math.sin(alpha) * WHEELBASE) / look) / Math.max(maxAngle, 0.02), -0.8, 0.8);
      r.control.drift = false;
      return;
    }

    // --- Rubber band ------------------------------------------------------
    let rubber = 1;
    if (this.player && !this.player.finished) {
      const gap = r.raceDist - this.player.raceDist;
      const rb = this.difficulty.rubberBand;
      if (gap > 25) rubber -= clamp((gap - 25) / 120, 0, 1) * 0.055 * rb;
      else if (gap < -25) rubber += clamp((-gap - 25) / 120, 0, 1) * 0.048 * rb;
    }
    ai.rubber = rubber;

    const speed = r.speed;
    const s = r.s;
    ai.avoidTimer = Math.max(0, ai.avoidTimer - dt);

    // --- Sprint decisions -------------------------------------------------
    ai.decisionTimer -= dt;
    if (r.sprinting) {
      ai.sprintTimeLeft -= dt;
      if (ai.sprintTimeLeft <= 0 || r.stamina < 6 || r.exhausted) {
        r.sprinting = false;
        ai.sprintCooldown = 2.6 + rng() * 3.8;
      }
    } else if (ai.sprintCooldown > 0) {
      ai.sprintCooldown -= dt;
    } else if (r.stamina > 34 && speed > 8.0) {
      const cornerSoon = track.maxCurvatureAhead(s, 10, 44) > 0.012;
      const distLine = L - r.s;
      const isFinalLap = r.lapsCompleted >= this.laps - 1;
      const nearPlayer =
        this.player && !this.player.finished && Math.abs(r.raceDist - this.player.raceDist) < 30;
      const finale = distLine < 190 && distLine > 2 && (isFinalLap || nearPlayer);
      const straight = !cornerSoon;
      let trigger = false;
      if (straight && ai.decisionTimer <= 0) {
        const chance = 0.2 + ai.aggression * 0.36 + (isFinalLap ? 0.1 : 0);
        ai.decisionTimer = 0.45 + rng() * 0.45;
        trigger = rng() < chance;
      }
      if (finale && r.stamina > 22) trigger = true;
      if (trigger) {
        r.sprinting = true;
        ai.sprintTimeLeft = finale ? 3.6 + rng() * 1.6 : 1.7 + rng() * 1.5;
        ai.sprintCount++;
      }
    }

    // --- Corner speed planning -------------------------------------------
    let cornerLimit = this._computeCornerLimit(r);
    ai.cornerLimit = cornerLimit;

    const baseTop = r.sprinting ? ai.sprintTop : ai.cruiseTop;
    let targetSpeed = Math.min(cornerLimit, baseTop * rubber);
    if (r.offroad) targetSpeed = Math.min(targetSpeed, 9.0);

    // --- Traffic awareness ------------------------------------------------
    const fx = Math.sin(r.heading);
    const fz = Math.cos(r.heading);
    const rx = Math.cos(r.heading);
    const rz = -Math.sin(r.heading);
    let nearest = null;
    let nearestAhead = Infinity;
    let nearestSide = 0;
    for (const o of this.racers) {
      if (o === r) continue;
      const dx = o.pos.x - r.pos.x;
      const dz = o.pos.z - r.pos.z;
      const ahead = dx * fx + dz * fz;
      const side = dx * rx + dz * rz;
      if (ahead > -0.55 && ahead < 12.0 && Math.abs(side) < 1.78) {
        if (ahead < nearestAhead) {
          nearest = o;
          nearestAhead = ahead;
          nearestSide = side;
        }
      }
    }

    let desiredLat = track.racingLineAt(s + clamp(speed * 0.5, 5, 11)) + ai.preferredLat;
    if (nearest) {
      // Commit to a passing lane for a moment so the peloton doesn't weave.
      if (ai.avoidRiderId !== nearest.id || ai.avoidTimer <= 0) {
        let sideChoice;
        if (nearest.lateral > 1.25) sideChoice = -1;
        else if (nearest.lateral < -1.25) sideChoice = 1;
        else if (Math.abs(nearestSide) > 0.3) sideChoice = nearestSide > 0 ? 1 : -1;
        else sideChoice = rng() < 0.5 ? -1 : 1;
        ai.avoidDir = sideChoice;
        ai.avoidRiderId = nearest.id;
        ai.avoidTimer = 1.2 + rng() * 1.1;
      }
      const laneLat = clamp(nearest.lateral + ai.avoidDir * 2.35, -5.2, 5.2);
      // If the preferred lane is pinned against the edge, try the other side.
      const laneShift = laneLat - nearest.lateral;
      if (Math.abs(laneShift) < 1.7) {
        ai.avoidDir = -ai.avoidDir;
      }
      desiredLat = clamp(nearest.lateral + ai.avoidDir * 2.35, -5.2, 5.2) + ai.preferredLat * 0.2;
      // Never ram the rider in front: match their pace until there is daylight.
      if (nearestAhead < 5.2 && Math.abs(nearestSide) < 1.05) {
        targetSpeed = Math.min(targetSpeed, Math.max(2.0, nearest.speed + 0.05));
      } else if (nearestAhead < 2.6) {
        targetSpeed = Math.min(targetSpeed, Math.max(2.0, nearest.speed - 0.1));
      }
    } else {
      ai.avoidRiderId = null;
    }
    desiredLat = clamp(desiredLat, -5.2, 5.2);
    ai.targetLateral = damp(ai.targetLateral, desiredLat, nearest ? 3.6 : 2.2, dt);
    ai.targetSpeed = targetSpeed;
    ai.lastLateral = r.lateral;

    // --- Pure pursuit steering --------------------------------------------
    const look = clamp(speed * 0.52 + 4.8, 6.5, 18.5);
    const pt = track.posAt(s + look, ai.targetLateral, _v1);
    const desired = Math.atan2(pt.x - r.pos.x, pt.z - r.pos.z);
    const alpha = angleDelta(desired, r.heading);
    const maxAngle = maxSteerAngle(speed, r.stats.handling, false);
    const steerCmd = clamp(
      Math.atan((2 * Math.sin(alpha) * WHEELBASE) / look) / Math.max(maxAngle, 0.02),
      -1,
      1
    );

    // --- Pedals and brakes ------------------------------------------------
    // Small offset makes AI coast rather than flicker throttle at the limit.
    if (speed < targetSpeed - 0.25) {
      r.control.throttle = true;
      r.control.brake = false;
    } else if (speed > targetSpeed + 0.55) {
      r.control.throttle = false;
      r.control.brake = true;
    } else {
      r.control.throttle = false;
      r.control.brake = speed > targetSpeed + 0.35;
    }
    // A sprinting rider keeps the power down until the speed limit is reached.
    if (r.sprinting && !r.control.brake && speed < targetSpeed + 0.2) {
      r.control.throttle = true;
    }
    r.control.steer = steerCmd;
    r.control.drift = false;

    // Hard safety: if an AI is somehow stationary for a while, recover it.
    if (r.speed < 0.8 && this.raceTime > ai.reaction + 2.5) {
      r.stuckTime += dt;
      if (r.stuckTime > 2.4) {
        this.respawnRacer(r);
        r.stuckTime = 0;
      }
    } else {
      r.stuckTime = 0;
    }

    // Off-road throttle: ease off and steer gently back.
    if (r.offroad) {
      r.sprinting = false;
    }
  }

  // -------------------------------------------------------------------------
  _integrate(r, dt) {
    if (r.finished && r.isPlayer) {
      // Player is frozen at the finish line by the race loop.
      return;
    }
    const stats = r.stats;
    const inp = r.control;
    const speed0 = r.speed;
    const offroad = Math.abs(r.lateral) > ROAD_HALF - 0.02;
    r.offroad = offroad;

    // Steering input smoothing.
    const steerTarget = clamp(inp.steer || 0, -1, 1);
    const steerRate = Math.abs(steerTarget) < Math.abs(r.steer) ? 7.6 : 4.8;
    r.steer += clamp(steerTarget - r.steer, -steerRate * dt, steerRate * dt);

    const drifting = !!inp.drift && speed0 > 5.0 && Math.abs(r.steer) > 0.18 && !r.finished;
    r.drifting = drifting;
    if (drifting) r.sprinting = false;
    const sprinting = r.sprinting && !r.exhausted && !drifting && !r.finished;
    if (!sprinting) r.sprinting = false;

    // --- Steering geometry / grip-limited yaw rate ------------------------
    const handling = stats.handling || 1;
    const targetYawMax = MAX_YAW_BASE * handling * (drifting ? DRIFT_YAW_BOOST : 1);
    const maxAngle = Math.min(0.55, Math.atan((targetYawMax * WHEELBASE) / Math.max(speed0, 1.2)));
    const yawDemand = (speed0 / WHEELBASE) * Math.tan(r.steer * maxAngle);
    const gripLimit = GRIP_ACCEL * stats.grip * (drifting ? 1.22 : 1) * (offroad ? 0.62 : 1);
    const yawCap = speed0 > 0.4 ? Math.min(targetYawMax, gripLimit / speed0) : targetYawMax;
    const yawRate = clamp(yawDemand, -yawCap, yawCap);
    const newHeading = r.heading + yawRate * dt;

    // --- Longitudinal forces ----------------------------------------------
    const draftAero = r.drafting ? 0.74 : 1.0;
    const dragBase = 0.16 + 0.0018 * speed0 * speed0 * draftAero;
    const extraDrag =
      (offroad ? 1.55 + 0.18 * speed0 : 0) + (drifting ? 1.25 + 0.085 * speed0 : 0);
    const parkingBrake = inp.brake ? BRAKE_DECEL + 0.17 * speed0 : 0;
    const slope = r.slope;
    const topBase =
      stats.topSpeed *
      (sprinting ? stats.sprintMult : 1) *
      (r.drafting ? 1.045 : 1) *
      (offroad ? 0.72 : 1) *
      (r.exhausted ? 0.95 : 1);
    const topEff = topBase + Math.max(0, -slope) * 46;
    const power =
      stats.accel *
      (sprinting ? 1.36 : 1) *
      (r.drafting ? 1.04 : 1) *
      (offroad ? 0.82 : 1) *
      (r.exhausted ? 0.86 : 1);
    const pedaling = !!inp.throttle && !inp.brake;
    let a = 0;
    if (pedaling && speed0 < topEff) {
      a += power * (1 - speed0 / topEff);
    }
    a -= dragBase + extraDrag;
    a -= G * slope * 0.82;
    if (inp.brake) a -= parkingBrake;
    if (offroad && speed0 > 10.5) a -= (speed0 - 10.5) * 2.2;
    let speed = speed0 + a * dt;
    if (speed < 0.02) speed = 0;
    if (speed > 30) speed = 30;

    // --- Stamina ----------------------------------------------------------
    if (sprinting) {
      const drain =
        (r.isPlayer ? SPRINT_DRAIN_PLAYER : SPRINT_DRAIN_AI) /
        stats.staminaFactor *
        (r.drafting ? 0.7 : 1) *
        dt;
      r.stamina = Math.max(0, r.stamina - drain);
      if (r.stamina <= 0) {
        r.exhausted = true;
        r.sprinting = false;
      }
    } else {
      let regenMul = 1;
      if (offroad) regenMul = 0.4;
      else if (inp.brake && speed0 > 8) regenMul = 0.55;
      else if (sprinting === false && pedaling) regenMul = 1;
      r.stamina = Math.min(100, r.stamina + STAMINA_REGEN * stats.staminaFactor * regenMul * dt);
      if (r.exhausted && r.stamina > 16) r.exhausted = false;
    }

    // --- Integrate position ------------------------------------------------
    const fx = Math.sin(newHeading);
    const fz = Math.cos(newHeading);
    r.pos.x += fx * speed * dt;
    r.pos.z += fz * speed * dt;
    r.heading = newHeading;
    r.speed = speed;
    r.pedaling = pedaling && speed > 0.05;
    r.braking = !!inp.brake;
    r.yawRate = yawRate;
    r.lean = damp(r.lean, clamp(Math.atan((speed * yawRate) / G), -0.56, 0.56), 9, dt);
    const slipTarget = drifting ? r.steer * 0.33 * clamp(speed / 11.5, 0.35, 1) : 0;
    r.slip = damp(r.slip, slipTarget, drifting ? 8 : 5.5, dt);

    // --- Track lookup, soft barrier collision -----------------------------
    const track = this.track;
    const prevS = r.s;
    let q = track.locate(r.pos.x, r.pos.z, r.idx, 38);
    if (Math.abs(q.lateral) > MAX_LAT) {
      const sign = Math.sign(q.lateral);
      const over = Math.abs(q.lateral) - MAX_LAT;
      const cx = q.centerX + q.rx * sign * MAX_LAT;
      const cz = q.centerZ + q.rz * sign * MAX_LAT;
      const hd = angleDelta(r.heading, q.heading);
      const outward = Math.sin(hd) * sign;
      if (outward > 0) {
        r.heading -= hd * 0.5 + Math.sign(hd) * 0.015;
        r.speed *= 1 - clamp(0.07 + outward * 0.22, 0, 0.34);
        if (this.raceTime - r.lastEdgeTime > 0.3) {
          r.lastEdgeTime = this.raceTime;
          r.lastEdgeMagnitude = clamp(over * 2 + Math.abs(outward), 0.1, 1);
          if (r.isPlayer) {
            this._emit({ type: 'edge', strength: r.lastEdgeMagnitude, t: this.raceTime });
          }
        }
      }
      r.pos.x = cx;
      r.pos.z = cz;
      q = track.locate(cx, cz, q.idx, 18);
    }
    r.offroad = Math.abs(q.lateral) > ROAD_HALF - 0.02;
    r.idx = q.idx;
    r.s = q.s;
    r.lateral = q.lateral;
    r.centerY = q.centerY;
    r.slope = q.slope;
    r.curvature = q.curvature;
    r.trackHeading = q.heading;
    const cosDiff = Math.cos(angleDelta(r.heading, q.heading));
    r.wrongWay = cosDiff < -0.28 && r.speed > 0.4;

    // Continuous distance: grid starts slightly behind the line (negative).
    const delta = track.deltaS(r.s, prevS);
    if (Math.abs(delta) < 9) r.raceDist += delta;
    else if (Math.abs(delta) < track.length * 0.45) r.raceDist += delta;
    // prevS is used by gate checks.
    r.prevS = prevS;
  }

  // -------------------------------------------------------------------------
  _updateDrafting() {
    const racers = this.racers;
    for (const r of racers) {
      let drafting = false;
      if (r.speed > 4.5 && !r.offroad) {
        const fx = Math.sin(r.heading);
        const fz = Math.cos(r.heading);
        const rx = Math.cos(r.heading);
        const rz = -Math.sin(r.heading);
        for (const o of racers) {
          if (o === r) continue;
          const dx = o.pos.x - r.pos.x;
          const dz = o.pos.z - r.pos.z;
          const ahead = dx * fx + dz * fz;
          if (ahead < 1.8 || ahead > 11.5) continue;
          const side = dx * rx + dz * rz;
          if (Math.abs(side) < 2.0) {
            drafting = true;
            break;
          }
        }
      }
      r.drafting = drafting;
    }
  }

  _resolveCollisions() {
    const racers = this.racers;
    for (let i = 0; i < racers.length; i++) {
      const a = racers[i];
      for (let j = i + 1; j < racers.length; j++) {
        const b = racers[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        const minDist = 1.02;
        if (d2 >= minDist * minDist || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        const overlap = minDist - d;
        // Separate both riders (finished riders are not moved on screen much).
        const aMove = a.finished && a.isPlayer ? 0 : 0.5;
        const bMove = b.finished && b.isPlayer ? 0 : 0.5;
        a.pos.x -= nx * overlap * aMove;
        a.pos.z -= nz * overlap * aMove;
        b.pos.x += nx * overlap * bMove;
        b.pos.z += nz * overlap * bMove;
        const now = this.raceTime;
        const pairKey = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
        if (now - (this._bumpCooldown[pairKey] ?? -99) > 0.45) {
          this._bumpCooldown[pairKey] = now;
          // A wheel overlap costs the rider behind a little momentum, once per
          // contact. The rider in front keeps rolling — no phantom braking.
          const aBehind = a.raceDist < b.raceDist;
          const behind = aBehind ? a : b;
          const front = aBehind ? b : a;
          if (behind.speed > front.speed + 0.25) {
            behind.speed -= Math.min(0.7, (behind.speed - front.speed) * 0.32);
          }
          const strength = clamp(overlap * 3 + Math.abs(a.speed - b.speed) * 0.1, 0.1, 1);
          for (const r of [a, b]) {
            r.lastBumpTime = now;
            r.lastBumpMagnitude = strength;
          }
          if (a.isPlayer || b.isPlayer) {
            this._emit({
              type: 'bump',
              strength,
              otherId: a.isPlayer ? b.id : a.id,
              t: now,
            });
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  _checkGates(r) {
    if (r.finished || r.nextCheckpoint < 0) return;
    const L = this.track.length;
    const prev = r.prevS;
    const cur = r.s;
    const wrapped = cur < prev - 0.001;
    const forward = wrapped || cur > prev + 1e-5;
    if (!forward) return;

    const crossed = (gate) => {
      if (gate === 0) return wrapped;
      if (!wrapped) return prev < gate && cur >= gate;
      // Wrapped through 0: the gate was crossed in the tail of the lap.
      return gate > prev || gate <= cur;
    };

    // Regular checkpoints (0.25, 0.5, 0.75 of a lap).
    while (r.nextCheckpoint < 3) {
      const k = r.nextCheckpoint;
      const gate = (k + 1) * 0.25 * L;
      if (!crossed(gate)) break;
      r.nextCheckpoint = k + 1;
      if (r.isPlayer) this._emit({ type: 'checkpoint', index: k + 1, t: this.raceTime });
    }

    // Finish line: only counts once all three checkpoints are collected.
    if (r.nextCheckpoint === 3 && wrapped) {
      r.lapsCompleted++;
      const lapTime = this.raceTime - r.lapStartTime;
      r.lapTimes.push(lapTime);
      r.lapStartTime = this.raceTime;
      const isBest = r.bestLap == null || lapTime < r.bestLap;
      if (isBest) r.bestLap = lapTime;
      r.nextCheckpoint = 0;
      if (r.isPlayer) {
        this._emit({
          type: 'lap',
          lap: r.lapsCompleted,
          lapTime,
          best: isBest,
          t: this.raceTime,
        });
      }
      if (r.lapsCompleted >= this.laps) {
        this._finishRacer(r);
        return;
      }
      if (r.isPlayer && r.lapsCompleted === this.laps - 1) {
        this._emit({ type: 'finalLap', t: this.raceTime });
      }
    }
  }

  _finishRacer(r) {
    if (r.finished) return;
    r.finished = true;
    r.finishTime = this.raceTime;
    r.finishOrder = this.finishCount++;
    r.nextCheckpoint = -1;
    r.sprinting = false;
    if (r.isPlayer) {
      r.control.throttle = false;
      r.control.brake = true;
      this.finished = true;
      this._finalizeResults();
    }
  }

  _finalizeResults() {
    const total = this.totalDistance;
    const L = this.track.length;
    const entries = [];
    for (const r of this.racers) {
      let time;
      let estimated = false;
      if (r.finished) {
        time = r.finishTime;
      } else {
        estimated = true;
        const remaining = Math.max(0, total - r.raceDist);
        const cruise = r.ai ? r.ai.cruiseTop : r.stats.topSpeed;
        const avg = clamp(cruise * 0.92, 9.0, 15.5);
        time = this.raceTime + remaining / avg;
      }
      r.estFinishTime = time;
      entries.push({ r, time, estimated });
    }
    entries.sort((a, b) => {
      if (a.time !== b.time) return a.time - b.time;
      return b.r.raceDist - a.r.raceDist;
    });
    const winnerTime = entries[0].time;
    this.results = entries.map((e, i) => ({
      position: i + 1,
      racerId: e.r.id,
      isPlayer: e.r.isPlayer,
      name: e.r.name,
      short: e.r.short,
      country: e.r.country,
      team: e.r.team,
      number: e.r.number,
      time: e.time,
      gap: i === 0 ? 0 : e.time - winnerTime,
      estimated: e.estimated,
      laps: e.r.lapsCompleted,
      bestLap: e.r.bestLap,
      lapTimes: e.r.lapTimes.slice(),
      accentCss: e.r.accentCss,
      bikeId: e.r.bikeId,
    }));
    this.playerResult = this.results.find((x) => x.isPlayer);
    // Mirror the final order into the standings.
    this.standings = entries.map((e) => e.r);
    this.standings.forEach((r, i) => {
      r.position = i + 1;
    });
    this._emit({
      type: 'finish',
      position: this.playerResult.position,
      time: this.raceTime,
      t: this.raceTime,
    });
  }

  _computeStandings() {
    const sorted = [...this.racers].sort((a, b) => {
      if (this.finished && this.results) {
        return a.position - b.position;
      }
      if (a.finished && b.finished) return a.finishOrder - b.finishOrder;
      if (a.finished) return -1;
      if (b.finished) return 1;
      if (b.raceDist !== a.raceDist) return b.raceDist - a.raceDist;
      return a.gridIndex - b.gridIndex;
    });
    sorted.forEach((r, i) => {
      r.position = i + 1;
    });
    this.standings = sorted;
  }

  /** Put a racer back on the tarmac at their current position. */
  respawnRacer(r, slowTo = 1.5) {
    const track = this.track;
    const f = track.frameAt(r.s);
    const lat = clamp(r.lateral, -ROAD_HALF + 0.7, ROAD_HALF - 0.7);
    const p = track.posAt(r.s, lat);
    r.pos.x = p.x;
    r.pos.z = p.z;
    r.heading = f.heading;
    r.speed = Math.max(slowTo, Math.min(r.speed * 0.25, 3.0));
    r.steer = 0;
    r.slip = 0;
    r.lean = 0;
    r.sprinting = false;
    r.drifting = false;
    r.offroad = false;
    r.wrongWay = false;
    const q = track.locate(p.x, p.z, r.idx, 40);
    r.idx = q.idx;
    r.s = q.s;
    r.prevS = q.s;
    r.lateral = q.lateral;
    r.centerY = q.centerY;
    r.slope = q.slope;
    r.curvature = q.curvature;
    r.trackHeading = q.heading;
    r.yawRate = 0;
    r.control.steer = 0;
    if (r.isPlayer) this._emit({ type: 'respawn', t: this.raceTime });
  }

  /** Debug / test helper: classify the player as finished right now. */
  forceFinishPlayer() {
    const p = this.player;
    if (p.finished) return;
    p.lapsCompleted = this.laps;
    p.raceDist = this.totalDistance;
    p.finished = true;
    p.finishTime = this.raceTime;
    p.finishOrder = this.finishCount++;
    p.nextCheckpoint = -1;
    p.control.throttle = false;
    p.control.brake = true;
    this.finished = true;
    this._finalizeResults();
  }

  // -------------------------------------------------------------------------
  step(dt, playerInput) {
    if (!this.started || this.finished) return;
    this.raceTime += dt;

    this._updatePlayer(playerInput);
    for (const r of this.racers) {
      if (!r.isPlayer) this._updateAI(r, dt);
    }

    // Integrate every rider.
    for (const r of this.racers) {
      if (r.isPlayer && r.finished) continue;
      this._integrate(r, dt);
    }

    this._updateDrafting();
    this._resolveCollisions();

    // Gate checks use prevS captured during integration. Opponents first, then
    // the player, so a photo finish resolves cleanly in favour of actual times.
    for (const r of this.racers) {
      if (!r.isPlayer && !r.finished) this._checkGates(r);
    }
    if (!this.finished) this._checkGates(this.player);
    if (!this.finished) this._computeStandings();
  }

  // -------------------------------------------------------------------------
  getPlayerLap() {
    const p = this.player;
    if (p.finished) return this.laps;
    return Math.min(p.lapsCompleted + 1, this.laps);
  }

  getPlayerPosition() {
    return this.player.position;
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }
}

// Pure helper shared by AI steering and the safety logic.
function maxSteerAngle(speed, handling = 1, drifting = false) {
  const targetYawMax = MAX_YAW_BASE * handling * (drifting ? DRIFT_YAW_BOOST : 1);
  return Math.min(0.55, Math.atan((targetYawMax * WHEELBASE) / Math.max(speed, 1.2)));
}

const _v1 = new Vector3();
