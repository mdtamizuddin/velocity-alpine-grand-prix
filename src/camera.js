import * as THREE from 'three';
import { clamp, damp, easeInOutCubic, easeOutCubic, lerp } from './utils.js';

const MODES = ['chase', 'close', 'cinematic'];
export const CAMERA_MODE_LABELS = {
  chase: 'CHASE CAM',
  close: 'CLOSE CAM',
  cinematic: 'CINEMATIC',
};

const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();

/**
 * Dynamic third-person camera with a chase cam, close cam, trackside
 * cinematic cuts, a garage presentation orbit and a sweeping race intro.
 */
export class CameraRig {
  constructor(camera, world, track) {
    this.camera = camera;
    this.world = world;
    this.track = track;
    this.mode = 'chase';
    this.modes = MODES;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.fov = 60;
    this.fovTarget = 60;
    this.shake = 0;
    this.time = 0;
    this.initialised = false;
    this.lastPhase = null;
    this.menuAngle = 1.28;
    this.garageAngle = 1.22;
    this.introDuration = 2.25;
    this.cineSpot = null;
    this.cineSpotIndex = -1;
    this.copySideOffset = 0;
    this.snapNeeded = true;
    this.modeChangedAt = -10;
    this._logicalFov = 60;
  }

  setMode(mode) {
    if (!this.modes.includes(mode)) return;
    if (mode === this.mode) return;
    this.mode = mode;
    this.cineSpot = null;
    this.cineSpotIndex = -1;
    this.modeChangedAt = this.time;
    if (mode !== 'cinematic') this.snapNeeded = true;
  }

  cycleMode() {
    const i = this.modes.indexOf(this.mode);
    this.setMode(this.modes[(i + 1) % this.modes.length]);
    return this.mode;
  }

  addShake(amount) {
    this.shake = Math.max(this.shake, amount);
  }

  snapForPhase(phase, racer) {
    this.lastPhase = phase;
    this.initialised = false;
    this.snapNeeded = true;
  }

  _racerFrame(racer) {
    const h = racer.heading;
    _f.set(Math.sin(h), 0, Math.cos(h));
    _r.set(Math.cos(h), 0, -Math.sin(h));
    return h;
  }

  _orbitPoint(racer, angle, radius, height, out) {
    const h = racer.heading;
    _f.set(Math.sin(h), 0, Math.cos(h));
    _r.set(Math.cos(h), 0, -Math.sin(h));
    out.set(
      racer.pos.x - _f.x * Math.cos(angle) * radius + _r.x * Math.sin(angle) * radius,
      racer.centerY + height,
      racer.pos.z - _f.z * Math.cos(angle) * radius + _r.z * Math.sin(angle) * radius
    );
    return out;
  }

  _chaseTargets(racer, state, outPos, outLook, dt = 1 / 60) {
    const h = racer.heading;
    _f.set(Math.sin(h), 0, Math.cos(h));
    _r.set(Math.cos(h), 0, -Math.sin(h));
    let dist;
    let height;
    let lookAhead;
    let lookHeight;
    if (this.mode === 'close') {
      dist = 3.65 + clamp(racer.speed - 10, 0, 8) * 0.035;
      height = 1.56;
      lookAhead = 3.4 + racer.speed * 0.08;
      lookHeight = 1.05;
    } else {
      dist = 5.15 + clamp(racer.speed - 8, 0, 10) * 0.055 + (state.sprinting ? 0.25 : 0);
      height = 2.05 + (state.sprinting ? -0.05 : 0);
      lookAhead = 3.9 + racer.speed * 0.11;
      lookHeight = 1.22;
    }
    // Subtle outside swing in corners gives the chase cam some life.
    const desiredSide = -(racer.steer || 0) * (this.mode === 'close' ? 0.55 : 0.95);
    this.copySideOffset = damp(this.copySideOffset, desiredSide, 3.0, dt);
    const driftSwing = racer.drifting ? -Math.sign(racer.steer || 0) * 0.5 : 0;
    const side = this.copySideOffset + driftSwing;
    const sideWeight = lerp(1, 0.35, clamp(racer.speed / 20, 0, 1));

    outPos.set(
      racer.pos.x - _f.x * dist + _r.x * side * sideWeight,
      racer.centerY + height,
      racer.pos.z - _f.z * dist + _r.z * side * sideWeight
    );
    outLook.set(
      racer.pos.x + _f.x * lookAhead + _r.x * side * 0.25,
      racer.centerY + lookHeight,
      racer.pos.z + _f.z * lookAhead + _r.z * side * 0.25
    );
  }

  _pickCineSpot(racer) {
    const spots = this.world.cameraSpots;
    if (!spots.length) return null;
    const L = this.track.length;
    // Prefer a camera the rider is approaching from 14–70 m away.
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < spots.length; i++) {
      const d = (((spots[i].s - racer.s) % L) + L) % L;
      if (d > 9 && d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    if (best == null) best = 0;
    this.cineSpotIndex = best;
    this.cineSpot = spots[best];
    return this.cineSpot;
  }

  _cineAhead(racer, spot) {
    const L = this.track.length;
    return (((spot.s - racer.s) % L) + L) % L;
  }

  _updateCinematic(racer, dt) {
    const spots = this.world.cameraSpots;
    if (!spots.length) {
      this._updateChase(racer, dt, 1.0, true);
      return;
    }
    if (!this.cineSpot) this._pickCineSpot(racer);
    let ahead = this._cineAhead(racer, this.cineSpot);
    // Cut to the next camera once we have comfortably passed this one.
    if (ahead > this.track.length * 0.5) {
      const passed = this.track.length - ahead;
      if (passed > 5.5) this._pickCineSpot(racer);
    }
    if (!this.cineSpot) {
      this._updateChase(racer, dt, 1.0, true);
      return;
    }
    ahead = this._cineAhead(racer, this.cineSpot);
    const spot = this.cineSpot;
    _targetPos.copy(spot.pos);
    _targetLook.set(racer.pos.x, racer.centerY + 0.95, racer.pos.z);
    _f.set(Math.sin(racer.heading), 0, Math.cos(racer.heading));
    _targetLook.addScaledVector(_f, 0.5);

    // Immediate cuts with a fast, zooming lens.
    this.pos.lerp(_targetPos, 1 - Math.exp(-30 * dt));
    this.look.copy(_targetLook);
    const far = Math.min(ahead, 140);
    const zoomFov = clamp(27 + far * 0.2, 28, 48);
    this.fov = damp(this.fov, zoomFov, 8, dt);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
    this._applyFov();
  }

  _updateChase(racer, dt, rateMul = 1, snap = false) {
    const state = { sprinting: racer.sprinting };
    this._chaseTargets(racer, state, _targetPos, _targetLook, dt);
    if (snap || !this.initialised) {
      this.pos.copy(_targetPos);
      this.look.copy(_targetLook);
      this.initialised = true;
    } else {
      const kp = 1 - Math.exp(-5.4 * rateMul * dt);
      const kl = 1 - Math.exp(-8.2 * rateMul * dt);
      this.pos.lerp(_targetPos, kp);
      this.look.lerp(_targetLook, kl);
    }
    // Avoid sinking below the road surface.
    const minY = racer.centerY + 0.85;
    if (this.pos.y < minY) this.pos.y = minY;
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
    const speedNorm = clamp((racer.speed - 6) / 12, 0, 1);
    const base = this.mode === 'close' ? 67 : 62;
    this.fovTarget =
      base +
      speedNorm * 3.4 +
      (racer.sprinting ? 3.4 : 0) +
      (racer.drafting ? 1.4 : 0) +
      (racer.drifting ? 3.0 : 0);
    this.fov = damp(this.fov, this.fovTarget, 3.2, dt);
    this._applyFov();
  }

  _applyFov() {
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  _applyShake(racer, dt) {
    let amplitude = this.shake;
    if (racer && racer.offroad) {
      amplitude = Math.max(amplitude, 0.035 * clamp(racer.speed / 12, 0, 1));
    }
    if (racer && racer.drifting) {
      amplitude = Math.max(amplitude, 0.022 * clamp(racer.speed / 12, 0, 1));
    }
    if (amplitude < 0.0005) return;
    const t = this.time;
    const ox = (Math.sin(t * 47.3) + Math.sin(t * 29.1 + 1.3) * 0.6) * amplitude;
    const oy = (Math.sin(t * 39.7 + 2.1) + Math.sin(t * 61.3) * 0.5) * amplitude;
    const oz = Math.sin(t * 53.9 + 0.7) * amplitude * 0.35;
    this.camera.position.x += ox;
    this.camera.position.y += oy;
    this.camera.position.z += oz;
    this.shake *= Math.exp(-6.5 * dt);
    if (this.shake < 0.0005) this.shake = 0;
  }

  update(dt, ctx) {
    this.time += dt;
    const { phase, player, time, countdownElapsed = 0 } = ctx;
    const phaseChanged = phase !== this.lastPhase;
    this.lastPhase = phase;

    if (phase === 'menu') {
      const angle = this.menuAngle + 0.2 * Math.sin(time * 0.11);
      this._orbitPoint(player, angle, 6.7, 2.05, _targetPos);
      _targetLook.set(player.pos.x, player.centerY + 1.02, player.pos.z);
      _f.set(Math.sin(player.heading), 0, Math.cos(player.heading));
      _targetLook.addScaledVector(_f, 0.35);
      if (this.snapNeeded || !this.initialised) {
        this.pos.copy(_targetPos);
        this.look.copy(_targetLook);
        this.fov = 40;
        this.initialised = true;
        this.snapNeeded = false;
      } else {
        this.pos.lerp(_targetPos, 1 - Math.exp(-3.2 * dt));
        this.look.lerp(_targetLook, 1 - Math.exp(-6 * dt));
        this.fov = damp(this.fov, 40, 2.4, dt);
      }
      this.camera.position.copy(this.pos);
      this.camera.lookAt(this.look);
      this._applyFov();
      this._applyShake(null, dt);
      return;
    }

    if (phase === 'garage') {
      const angle = this.garageAngle + 0.12 * Math.sin(time * 0.22);
      this._orbitPoint(player, angle, 3.55, 1.22, _targetPos);
      _targetLook.set(player.pos.x, player.centerY + 0.98, player.pos.z);
      _f.set(Math.sin(player.heading), 0, Math.cos(player.heading));
      _targetLook.addScaledVector(_f, 0.18);
      if (phaseChanged) {
        // Let the camera glide into the garage; no hard cut.
        this.snapNeeded = false;
      }
      if (!this.initialised) {
        this.pos.copy(_targetPos);
        this.look.copy(_targetLook);
        this.fov = 36;
        this.initialised = true;
      } else {
        this.pos.lerp(_targetPos, 1 - Math.exp(-4.2 * dt));
        this.look.lerp(_targetLook, 1 - Math.exp(-7 * dt));
        this.fov = damp(this.fov, 36, 2.6, dt);
      }
      this.camera.position.copy(this.pos);
      this.camera.lookAt(this.look);
      this._applyFov();
      this._applyShake(null, dt);
      return;
    }

    if (!player) return;

    if (phase === 'countdown') {
      const tt = clamp(countdownElapsed / this.introDuration, 0, 1);
      const e = easeInOutCubic(tt);
      // Sweep from a low hero angle around the rider to the chase position.
      const angle = lerp(1.42, 0.0, easeOutCubic(tt));
      const radius = lerp(4.35, 5.15, e);
      const height = lerp(1.12, 2.05, e);
      this._orbitPoint(player, angle, radius, height, _targetPos);
      _f.set(Math.sin(player.heading), 0, Math.cos(player.heading));
      _targetLook.set(player.pos.x, player.centerY + lerp(0.92, 1.22, e), player.pos.z);
      _targetLook.addScaledVector(_f, lerp(0.1, 3.9, e));
      this.pos.copy(_targetPos);
      this.look.copy(_targetLook);
      this.camera.position.copy(this.pos);
      this.camera.lookAt(this.look);
      this.fov = lerp(44, 62, e);
      this.fovTarget = 62;
      this.camera.fov = this.fov;
      this.fovTarget = this.fov;
      this.camera.updateProjectionMatrix();
      this.initialised = true;
      this.copySideOffset = 0;
      this._applyShake(null, dt);
      return;
    }

    if (phase === 'finished') {
      const angle = 1.12 + (ctx.finishElapsed || 0) * 0.26;
      this._orbitPoint(player, angle, 8.3, 2.55, _targetPos);
      _targetLook.set(player.pos.x, player.centerY + 1.05, player.pos.z);
      if (phaseChanged || !this.initialised) {
        this.snapNeeded = false;
      }
      if (!this.initialised) {
        this.pos.copy(_targetPos);
        this.look.copy(_targetLook);
      } else {
        this.pos.lerp(_targetPos, 1 - Math.exp(-2.4 * dt));
        this.look.lerp(_targetLook, 1 - Math.exp(-5 * dt));
      }
      this.fov = damp(this.fov, 48, 2.2, dt);
      this.camera.position.copy(this.pos);
      this.camera.lookAt(this.look);
      this._applyFov();
      this._applyShake(null, dt);
      return;
    }

    // Racing and paused states.
    if (this.mode === 'cinematic') {
      if (phase === 'paused') {
        // Hold the current shot.
        this.camera.position.copy(this.pos);
        this.camera.lookAt(this.look);
        this._applyFov();
        return;
      }
      this._updateCinematic(player, dt);
      this._applyShake(null, dt);
      return;
    }

    if (this.snapNeeded) {
      this.pos.copy(_targetPos);
      this.snapNeeded = false;
      this._updateChase(player, dt, 1.0, true);
    } else {
      this._updateChase(player, dt, phase === 'paused' ? 0.55 : 1.0, false);
    }
    this._applyShake(player, dt);
  }
}
