import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { AudioEngine } from './audio.js';
import { createRiderModel } from './bike.js';
import { CameraRig, CAMERA_MODE_LABELS } from './camera.js';
import {
  BIKES,
  BIKE_BY_ID,
  DIFFICULTIES,
  LAP_OPTIONS,
  RACER_Y_OFFSET,
} from './config.js';
import { Hud } from './hud.js';
import { Particles } from './particles.js';
import { RaceSim } from './sim.js';
import { Track } from './track.js';
import { formatGap, formatTime, nextFrame, ordinal } from './utils.js';
import { World } from './world.js';

const STORAGE = {
  bike: 'velocity.bike',
  laps: 'velocity.laps',
  difficulty: 'velocity.difficulty',
  bestLap: 'velocity.bestLap',
  muted: 'velocity.muted',
};

const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ShiftLeft', 'ShiftRight', 'Space', 'KeyC', 'KeyR', 'KeyP', 'KeyM', 'Escape', 'Enter',
]);

function loadSetting(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw == null ? fallback : raw;
  } catch (e) {
    return fallback;
  }
}
function saveSetting(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch (e) {
    /* private mode / disabled storage */
  }
}

/** Pick a sensible default quality tier for the current GPU. */
function detectAutoQuality(isCoarse) {
  if (isCoarse) return 'low';
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return 'low';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    if (/swiftshader|llvmpipe|software/i.test(renderer)) return 'low';
    if (/geforce|nvidia|rtx|gtx|quadro|radeon rx|radeon pro|apple m\d|intel\(r\) arc/i.test(renderer)) {
      return 'high';
    }
    return 'medium';
  } catch (e) {
    return 'medium';
  }
}

export class Game {
  constructor() {
    this.app = document.getElementById('app');
    this.canvas = document.getElementById('game-canvas');
    this.state = 'loading';
    this.time = 0;
    this.lastFrame = 0;
    this.acc = 0;
    this.started = false;
    this.loopBound = (now) => this._frame(now);
    this.keys = new Set();
    this.virtualKeys = new Set();
    this.helpOpen = false;
    this.finishElapsed = 0;
    this.resultsShown = false;
    this.resultsDelay = 1.7;
    this.countdownElapsed = 0;
    this._countdownStage = 3;
    this.goTimer = 0;
    this.accumulator = 0;
    this.playerTopSpeed = 0;
    this.wrongWayCooldown = 0;
    this.skidAcc = 0;
    this.dustAcc = 0;
    this._edgeFlash = 0;

    // Persisted preferences.
    const q = new URLSearchParams(window.location.search).get('quality');
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.quality = ['low', 'medium', 'high'].includes(q) ? q : detectAutoQuality(coarse);
    const bikeId = loadSetting(STORAGE.bike, 'aeris');
    this.selectedBike = BIKE_BY_ID[bikeId] ? bikeId : 'aeris';
    const laps = parseInt(loadSetting(STORAGE.laps, '3'), 10);
    this.selectedLaps = LAP_OPTIONS.includes(laps) ? laps : 3;
    const diff = loadSetting(STORAGE.difficulty, 'pro');
    this.selectedDifficulty = DIFFICULTIES[diff] ? diff : 'pro';
    const storedBest = parseFloat(loadSetting(STORAGE.bestLap, ''));
    this.bestLap = Number.isFinite(storedBest) && storedBest > 0 ? storedBest : null;
    this.muted = loadSetting(STORAGE.muted, '0') === '1';

    this.audio = new AudioEngine();
    this.audio.muted = this.muted;
    this.audio.setMuted(this.muted);
    this.focusVec = new THREE.Vector3();
    this.tempVec = new THREE.Vector3();
    this.audioScene = 'menu';
  }

  // -------------------------------------------------------------------------
  _dpr() {
    const d = window.devicePixelRatio || 1;
    if (this.quality === 'low') return 1;
    if (this.quality === 'medium') return Math.min(d, 1.35);
    return Math.min(d, 1.8);
  }

  async init(onProgress = () => {}) {
    const report = (p, label) => onProgress(p, label);
    const perf = {};
    let perfMark = performance.now();
    const mark = (name) => {
      const now = performance.now();
      perf[name] = Math.round(now - perfMark);
      perfMark = now;
    };
    report(4, 'WARMING THE ENGINE');
    await nextFrame();

    // --- Renderer, scene, camera -----------------------------------------
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this._dpr());
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.08, 2600);
    this.camera.position.set(0, 3, 10);
    mark('renderer');

    // Kick off the offline music render while we build the world.
    const audioPromise = this.audio.prepare();

    // --- Track & world ----------------------------------------------------
    this.track = new Track();
    mark('track');
    report(10, 'SCULPTING THE ALPINE VALLEY');
    await nextFrame();
    this.world = new World({
      scene: this.scene,
      renderer: this.renderer,
      track: this.track,
      quality: this.quality,
    });
    mark('world');
    report(46, 'PAVING THE ALPINE CIRCUIT');
    await nextFrame();

    // --- Race simulation & riders ----------------------------------------
    this.sim = new RaceSim(this.track, {
      laps: this.selectedLaps,
      difficulty: this.selectedDifficulty,
      playerBikeId: this.selectedBike,
    });
    this.playerModel = null;
    for (const r of this.sim.racers) this._createRacerVisual(r);
    mark('riders');
    report(60, 'FITTING CARBON & RIDERS');
    await nextFrame();

    // --- Post-processing --------------------------------------------------
    this._setupPost();
    mark('post');
    report(66, 'FOCUSING THE CAMERAS');
    await nextFrame();

    // --- Camera, HUD, particles -------------------------------------------
    this.cameraRig = new CameraRig(this.camera, this.world, this.track);
    this.hud = new Hud(this.track);
    this.particles = new Particles(this.scene);
    this._cacheDom();
    this._bindUI();
    this._bindInput();
    this._bindResize();
    this.audio.setScene('menu');
    this._refreshSettingsUI();
    mark('ui');
    report(76, 'MIXING THE SYMPHONY');
    await nextFrame();

    // --- Wait for audio synths --------------------------------------------
    await audioPromise;
    mark('audioWait');
    report(90, 'WARMING THE TYRES');
    await nextFrame();

    // Initial grid presentation.
    this.sim.reset();
    for (const r of this.sim.racers) {
      r.visual.group.visible = true;
      this._syncVisualNow(r);
    }
    this.cameraRig.snapForPhase('menu', this.sim.player);

    // Volume button state.
    this._syncSoundButtons();
    mark('grid');

    window.addEventListener('blur', () => this._autoPause());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this._autoPause();
    });

    report(96, 'SETTING THE GRID');
    await nextFrame();
    this.bootPerf = perf;
  }

  _cacheDom() {
    const id = (x) => document.getElementById(x);
    this.dom = {
      start: id('btn-start'),
      garageBtn: id('btn-garage'),
      garageCard: id('btn-garage-card'),
      soundMenu: id('btn-sound-menu'),
      helpMenu: id('btn-help-menu'),
      lapsSelect: id('laps-select'),
      difficultySelect: id('difficulty-select'),
      menuBikeName: id('menu-bike-name'),
      menuBikeSeries: id('menu-bike-series'),
      menuBikeChip: id('menu-bike-chip'),
      menuBikeStats: id('menu-bike-stats'),
      bestTimeLabel: id('best-time-label'),
      garageBack: id('btn-garage-back'),
      garageMenu: id('btn-garage-menu'),
      garageRace: id('btn-garage-race'),
      bikeCards: id('bike-cards'),
      gName: id('garage-selected-name'),
      gSeries: id('garage-selected-series'),
      gDesc: id('garage-selected-desc'),
      gChip: id('garage-selected-chip'),
      gStats: id('garage-stats'),
      gWeight: id('garage-weight'),
      gGear: id('garage-gear'),
      helpModal: id('help-modal'),
      btnHelpClose: id('btn-help-close'),
      resume: id('btn-resume'),
      restart: id('btn-restart'),
      quit: id('btn-quit'),
      pauseSound: id('btn-pause-sound'),
      helpPause: id('btn-help-pause'),
      touchPause: id('btn-touch-pause'),
      resultsAgain: id('btn-results-again'),
      resultsGarage: id('btn-results-garage'),
      resultsMenu: id('btn-results-menu'),
      resultsTitle: id('results-title'),
      resultsKicker: id('results-kicker'),
      resultsSub: id('results-sub'),
      resultsPosition: id('results-position'),
      resultsPositionTotal: id('results-position-total'),
      resultsPlace: document.querySelector('.results-place'),
      resultsTotalTime: id('results-total-time'),
      resultsFastestLap: id('results-fastest-lap'),
      resultsTopSpeed: id('results-top-speed'),
      resultsBike: id('results-bike'),
      resultsLapList: id('results-lap-list'),
      resultsTableBody: id('results-table-body'),
      classificationNote: document.querySelector('.classification-note'),
      helpModalEl: id('help-modal'),
    };
  }

  _setupPost() {
    // The bloom-based HDR pipeline is reserved for the "high" tier; medium
    // and low render directly with the renderer's native MSAA, which is much
    // friendlier to integrated GPUs while keeping ACES tone mapping.
    this.usePost = this.quality === 'high';
    if (!this.usePost) {
      this.composer = null;
      return;
    }
    const dpr = this._dpr();
    const w = window.innerWidth;
    const h = window.innerHeight;
    const samples = this.quality === 'high' ? 4 : 2;
    const rt = new THREE.WebGLRenderTarget(Math.max(2, Math.floor(w * dpr)), Math.max(2, Math.floor(h * dpr)), {
      type: THREE.HalfFloatType,
      samples,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      // Bloom is inherently low-frequency, so render its blur pyramid at a
      // fraction of the canvas resolution. Big FPS win, no visible loss.
      new THREE.Vector2(Math.max(64, Math.round(w * 0.68)), Math.max(64, Math.round(h * 0.68))),
      this.quality === 'high' ? 0.17 : 0.14,
      0.48,
      1.0
    );
    this.outputPass = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
  }

  // -------------------------------------------------------------------------
  // Rider visuals
  // -------------------------------------------------------------------------
  _createRacerVisual(r) {
    const model = createRiderModel(r.visualSpec, {
      number: r.number,
      accentCss: r.accentCss,
      anisotropy: this.world ? this.world.anisotropy : 4,
    });
    model.group.rotation.order = 'YXZ';
    model.group.visible = true;
    this.scene.add(model.group);
    r.visual = model;
    this._syncVisualNow(r);
    if (r.isPlayer) this.playerModel = model;
  }

  _rebuildPlayerVisual() {
    const r = this.sim.player;
    if (r.visual) {
      this.scene.remove(r.visual.group);
      r.visual.dispose();
    }
    this._createRacerVisual(r);
    r.visual.group.visible = true;
    this._syncVisualNow(r);
  }

  _syncVisualNow(r) {
    if (!r.visual) return;
    const g = r.visual.group;
    g.position.set(r.pos.x, r.centerY + RACER_Y_OFFSET, r.pos.z);
    g.rotation.order = 'YXZ';
    g.rotation.set(-Math.atan(r.slope) * 0.9, r.heading + r.slip, 0);
    r.visual.leanGroup.rotation.z = -r.lean;
    r.visual.update(0.016, {
      speed: 0,
      pedaling: false,
      sprinting: false,
      braking: false,
      steer: 0,
    });
  }

  _updateVisual(r, dt, active) {
    if (!r.visual || !r.visual.group.visible) return;
    const g = r.visual.group;
    g.position.set(r.pos.x, r.centerY + RACER_Y_OFFSET, r.pos.z);
    g.rotation.order = 'YXZ';
    g.rotation.set(-Math.atan(r.slope) * 0.9, r.heading + r.slip, 0);
    r.visual.leanGroup.rotation.z = -r.lean;
    const frozen = this.state === 'finished' || !active;
    r.visual.update(dt, {
      speed: frozen ? 0 : r.speed,
      pedaling: frozen ? false : r.pedaling,
      sprinting: frozen ? false : r.sprinting,
      braking: frozen ? false : r.braking,
      steer: frozen ? 0 : r.steer,
    });
  }

  _updateIdleVisuals(dt) {
    for (const r of this.sim.racers) {
      if (!r.visual || !r.visual.group.visible) continue;
      r.visual.update(dt, { speed: 0, pedaling: false, sprinting: false, braking: false, steer: 0 });
    }
  }

  // -------------------------------------------------------------------------
  // UI helpers
  // -------------------------------------------------------------------------
  _statRow(label, value) {
    return `<div class="mini-stat"><span>${label}</span><div class="bar"><i style="width:${value}%"></i></div><b>${value}</b></div>`;
  }

  _buildBikeCards() {
    this.dom.bikeCards.innerHTML = BIKES.map((bike, i) => {
      const r = bike.rating;
      return `
        <button class="bike-card" type="button" data-bike="${bike.id}" style="--bike-color:${bike.colorCss}" aria-label="Select ${bike.name}">
          <span class="bike-card-top"><span class="bike-index">0${i + 1} / 03</span><span class="bike-radio"></span></span>
          <span class="bike-card-head"><span><h4>${bike.name}</h4><span class="bike-card-series">${bike.series}</span></span><span class="bike-card-chip"></span></span>
          <span class="bike-card-stats">
            <span class="bike-card-stat">SPD <span class="bar"><i style="width:${r.speed}%"></i></span><b>${r.speed}</b></span>
            <span class="bike-card-stat">ACC <span class="bar"><i style="width:${r.accel}%"></i></span><b>${r.accel}</b></span>
            <span class="bike-card-stat">HDL <span class="bar"><i style="width:${r.handling}%"></i></span><b>${r.handling}</b></span>
            <span class="bike-card-stat">STA <span class="bar"><i style="width:${r.stamina}%"></i></span><b>${r.stamina}</b></span>
          </span>
        </button>`;
    }).join('');
  }

  _updateBikeUI() {
    const bike = BIKE_BY_ID[this.selectedBike] || BIKES[0];
    this.dom.bikeCards.querySelectorAll('.bike-card').forEach((card) => {
      card.classList.toggle('active', card.dataset.bike === bike.id);
    });
    this.dom.gName.textContent = bike.name;
    this.dom.gSeries.textContent = bike.series;
    this.dom.gDesc.textContent = bike.description;
    this.dom.gChip.style.background = bike.colorCss;
    this.dom.gWeight.textContent = `${bike.weight.toFixed(1)} KG`;
    this.dom.gGear.textContent = bike.gear;
    const rows = [
      ['SPEED', bike.rating.speed],
      ['ACCELERATION', bike.rating.accel],
      ['HANDLING', bike.rating.handling],
      ['STAMINA', bike.rating.stamina],
    ];
    const html = rows.map(([l, v]) => this._statRow(l, v)).join('');
    this.dom.gStats.innerHTML = html;
    this.dom.menuBikeName.textContent = bike.name;
    this.dom.menuBikeSeries.textContent = bike.series;
    this.dom.menuBikeChip.style.background = bike.colorCss;
    this.dom.menuBikeStats.innerHTML = html;
  }

  _updateBestLabels() {
    const val = this.bestLap ? formatTime(this.bestLap) : '--:--.--';
    this.dom.bestTimeLabel.innerHTML = `BEST LAP <b>${val}</b>`;
  }

  _refreshSettingsUI() {
    this.dom.lapsSelect.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.laps) === this.selectedLaps);
    });
    this.dom.difficultySelect.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.difficulty === this.selectedDifficulty);
    });
    this.dom.difficultySelect.title = DIFFICULTIES[this.selectedDifficulty].blurb;
    this._buildBikeCards();
    this._updateBikeUI();
    this._updateBestLabels();
  }

  _syncSoundButtons() {
    this.dom.soundMenu.classList.toggle('sound-muted', this.muted);
    this.dom.soundMenu.setAttribute('aria-pressed', String(this.muted));
    this.dom.pauseSound.textContent = this.muted ? 'SOUND: OFF' : 'SOUND: ON';
  }

  _blurActive() {
    const ae = document.activeElement;
    if (ae && typeof ae.blur === 'function' && ae !== document.body) ae.blur();
  }

  _bindUI() {
    this.dom.start.addEventListener('click', () => this.startCountdown());
    this.dom.garageBtn.addEventListener('click', () => this.openGarage());
    this.dom.garageCard.addEventListener('click', () => this.openGarage());
    this.dom.soundMenu.addEventListener('click', () => this.toggleSound());
    this.dom.helpMenu.addEventListener('click', () => this.openHelp());
    this.dom.helpPause.addEventListener('click', () => this.openHelp());

    this.dom.lapsSelect.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-laps]');
      if (!btn) return;
      const laps = Number(btn.dataset.laps);
      if (!LAP_OPTIONS.includes(laps)) return;
      this.selectedLaps = laps;
      this.sim.setLaps(laps);
      saveSetting(STORAGE.laps, laps);
      this._refreshLapsUI();
    });
    this.dom.difficultySelect.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-difficulty]');
      if (!btn) return;
      const diff = btn.dataset.difficulty;
      if (!DIFFICULTIES[diff]) return;
      this.selectedDifficulty = diff;
      this.sim.setDifficulty(diff);
      saveSetting(STORAGE.difficulty, diff);
      this._refreshSettingsUI();
    });

    this.dom.garageBack.addEventListener('click', () => this.enterMenu());
    this.dom.garageMenu.addEventListener('click', () => this.enterMenu());
    this.dom.garageRace.addEventListener('click', () => this.startCountdown());
    this.dom.bikeCards.addEventListener('click', (e) => {
      const card = e.target.closest('[data-bike]');
      if (!card) return;
      this.selectBike(card.dataset.bike, true);
    });

    this.dom.btnHelpClose.addEventListener('click', () => this.closeHelp());
    this.dom.helpModalEl.addEventListener('click', (e) => {
      if (e.target.closest('[data-close-help]')) this.closeHelp();
    });

    this.dom.resume.addEventListener('click', () => this.resumeGame());
    this.dom.restart.addEventListener('click', () => this.startCountdown());
    this.dom.quit.addEventListener('click', () => this.enterMenu());
    this.dom.pauseSound.addEventListener('click', () => this.toggleSound());
    this.dom.touchPause.addEventListener('click', () => this.pauseGame());
    this.dom.resultsAgain.addEventListener('click', () => this.startCountdown());
    this.dom.resultsGarage.addEventListener('click', () => this.openGarage());
    this.dom.resultsMenu.addEventListener('click', () => this.enterMenu());

    // Global UI feedback: unlock on the first gesture, then hover / click ticks.
    window.addEventListener('pointerdown', (e) => {
      if (e.target.closest && e.target.closest('#help-modal')) return;
      this.audio.unlock();
    }, { capture: true });
    window.addEventListener('keydown', () => this.audio.unlock(), { capture: true, passive: true });
    document.addEventListener('click', (e) => {
      const btn = e.target.closest ? e.target.closest('button') : null;
      if (!btn || btn.disabled) return;
      this.audio.uiClick();
    }, true);
    document.addEventListener('pointerover', (e) => {
      const btn = e.target.closest ? e.target.closest('button') : null;
      if (btn && btn !== this._hoverBtn) {
        this._hoverBtn = btn;
        if (this.audio.ready) this.audio.uiHover();
      }
    });
    document.addEventListener('pointerout', (e) => {
      if (this._hoverBtn && !this._hoverBtn.contains(e.relatedTarget)) this._hoverBtn = null;
    });
  }

  _refreshLapsUI() {
    this.dom.lapsSelect.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.laps) === this.selectedLaps);
    });
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------
  _bindInput() {
    window.addEventListener('keydown', (e) => this._onKeyDown(e));
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.virtualKeys.clear();
    });

    const touchButtons = document.querySelectorAll('#touch-controls [data-touch]');
    touchButtons.forEach((btn) => {
      const key = btn.dataset.touch;
      const release = (ev) => {
        if (ev) ev.preventDefault();
        this.virtualKeys.delete(key);
        btn.classList.remove('active');
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.audio.unlock();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch (err) {
          /* synthetic / cancelled pointers may not be capturable */
        }
        this.virtualKeys.add(key);
        btn.classList.add('active');
      });
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    });
  }

  _isRacingLike() {
    return this.state === 'racing' || this.state === 'paused';
  }

  _onKeyDown(e) {
    const code = e.code;
    const onButton = e.target && e.target.closest && e.target.closest('button');

    if (this.helpOpen) {
      if (code === 'Escape' || code === 'Enter') {
        e.preventDefault();
        this.closeHelp();
      }
      return;
    }

    if (code === 'Space' && onButton && !this._isRacingLike()) {
      // Let keyboard users activate the focused button.
      return;
    }
    if (code === 'Enter' && onButton && (this.state === 'menu' || this.state === 'garage')) {
      return;
    }

    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code) &&
      (this.state === 'racing' || this.state === 'countdown' || this.state === 'paused')
    ) {
      e.preventDefault();
    }

    if (GAME_KEYS.has(code)) this.keys.add(code);
    if (e.repeat) return;

    switch (code) {
      case 'Escape':
      case 'KeyP':
        if (this.state === 'racing') this.pauseGame();
        else if (this.state === 'paused') this.resumeGame();
        else if (this.state === 'garage') this.enterMenu();
        else if (this.state === 'finished' && this.resultsShown) this.enterMenu();
        break;
      case 'KeyC':
        if (this.state === 'racing') {
          this.cameraRig.cycleMode();
          this.audio.uiToggle ? this.audio.uiToggle() : this.audio.uiSelect();
        }
        break;
      case 'KeyR':
        if (this.state === 'racing' && !this.sim.finished) this.sim.respawnRacer(this.sim.player);
        break;
      case 'KeyM':
        this.toggleSound();
        break;
      case 'Enter':
        if (this.state === 'paused') this.resumeGame();
        else if (this.state === 'finished' && this.resultsShown) this.startCountdown();
        break;
      default:
        break;
    }
  }

  _input() {
    const down = (code) => this.keys.has(code) || this.virtualKeys.has(code);
    const throttle = down('KeyW') || down('ArrowUp') || down('throttle');
    const brake = down('KeyS') || down('ArrowDown') || down('brake');
    const left = down('KeyA') || down('ArrowLeft') || down('left');
    const right = down('KeyD') || down('ArrowRight') || down('right');
    const sprint = down('ShiftLeft') || down('ShiftRight') || down('sprint');
    const drift = down('Space') || down('drift');
    return {
      throttle,
      brake,
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      sprint,
      drift,
    };
  }

  _clearKeys() {
    this.keys.clear();
    this.virtualKeys.clear();
    document.querySelectorAll('#touch-controls .touch-btn.active').forEach((b) => b.classList.remove('active'));
  }

  // -------------------------------------------------------------------------
  // State transitions
  // -------------------------------------------------------------------------
  enterMenu() {
    this._blurActive();
    this._clearKeys();
    this.closeHelp(true);
    this.state = 'menu';
    this.app.dataset.state = 'menu';
    this.app.dataset.results = 'hidden';
    this._resultsVisibilityReset();
    this.sim.reset();
    this.sim.started = false;
    this.showAllVisuals(true);
    for (const r of this.sim.racers) this._syncVisualNow(r);
    this.cameraRig.setMode('chase');
    this.cameraRig.snapForPhase('menu', this.sim.player);
    this.cameraRig.initialised = false;
    this.hud.hideCountdown();
    this.hud.resetRace();
    this._setStartLights(0);
    this.particles.clear();
    this._setFx(false, false);
    this.audio.setScene('menu');
    this.audio.setEnergy(0);
    this._updateBikeUI();
    this._updateBestLabels();
    this._refreshLapsUI();
    this.finishElapsed = 0;
    this.resultsShown = false;
    this.goTimer = 0;
  }

  openGarage() {
    if (this.helpOpen) this.closeHelp(true);
    this._blurActive();
    this._clearKeys();
    this.state = 'garage';
    this.app.dataset.state = 'garage';
    this.app.dataset.results = 'hidden';
    this._resultsVisibilityReset();
    this.sim.reset();
    this.sim.started = false;
    this.showAllVisuals(false);
    this._updateBikeUI();
    this.cameraRig.setMode('chase');
    this.cameraRig.snapForPhase('garage', this.sim.player);
    this.cameraRig.initialised = false;
    this.audio.setScene('menu');
    this.audio.setEnergy(0);
    this.particles.clear();
    this._setFx(false, false);
    this.hud.resetRace();
    this._setStartLights(0);
    this._lastGarageBike = this.selectedBike;
  }

  startCountdown() {
    if (this.state === 'countdown' || this.state === 'racing') return;
    if (this.helpOpen) this.closeHelp(true);
    this._blurActive();
    this._clearKeys();
    this.audio.unlock();
    this.state = 'countdown';
    this.app.dataset.state = 'countdown';
    this.app.dataset.results = 'hidden';
    this._resultsVisibilityReset();
    this.sim.reset();
    this.sim.started = false;
    this.showAllVisuals(true);
    for (const r of this.sim.racers) this._syncVisualNow(r);
    this.cameraRig.setMode('chase');
    this.cameraRig.initialised = false;
    this.cameraRig.snapNeeded = true;
    this.cameraRig.cineSpot = null;
    this.hud.resetRace();
    this.particles.clear();
    this._setFx(false, false);
    this.countdownElapsed = 0;
    this._countdownStage = 3;
    this.goTimer = 0;
    this.accumulator = 0;
    this.finishElapsed = 0;
    this.resultsShown = false;
    this.playerTopSpeed = 0;
    this.wrongWayCooldown = 0;
    this.skidAcc = 0;
    this.dustAcc = 0;
    this._goShown = false;
    this.audio.setScene('countdown');
    this.audio.setEnergy(0);
    const sub = `${this.sim.laps} LAPS  ·  ${this.sim.racers.length} RIDERS  ·  ${DIFFICULTIES[this.selectedDifficulty].label}`;
    this.hud.showCountdown('3', 'GET READY', sub, false);
    this._setStartLights(1);
    this.audio.countdownBeep(3);
    this.lastFrame = performance.now();
  }

  beginRace() {
    if (this.state !== 'countdown') return;
    this.state = 'racing';
    this.app.dataset.state = 'racing';
    this.sim.start();
    this.audio.setScene('race');
    this.audio.countdownBeep(0);
    this.audio.setEnergy(0);
    this.hud.showCountdown('GO!', 'PEDALS DOWN', 'FIND THE SLIPSTREAM · SAVE YOUR SPRINT', true);
    this._setStartLights(3, true);
    this.goTimer = 0.95;
    this.accumulator = 0;
    this.lastFrame = performance.now();
  }

  /** Debug / E2E helper. */
  skipCountdown() {
    if (this.state !== 'countdown') return;
    this.countdownElapsed = 3;
    this.beginRace();
  }

  pauseGame() {
    if (this.state !== 'racing') return;
    this._blurActive();
    this._clearKeys();
    this.state = 'paused';
    this.app.dataset.state = 'paused';
    this.audio.setScene('pause');
    this._setFx(false, false);
    this._syncSoundButtons();
  }

  resumeGame() {
    if (this.state !== 'paused') return;
    this._blurActive();
    this._clearKeys();
    this.state = 'racing';
    this.app.dataset.state = 'racing';
    this.audio.setScene('race');
    this.accumulator = 0;
    this.lastFrame = performance.now();
  }

  _autoPause() {
    if (this.state === 'racing') this.pauseGame();
  }

  forceFinishPlayer() {
    if (this.state !== 'racing') return;
    this.sim.forceFinishPlayer();
    this.finishRace();
  }

  finishRace() {
    if (this.state === 'finished') return;
    this._blurActive();
    this._clearKeys();
    this.state = 'finished';
    this.app.dataset.state = 'finished';
    this.app.dataset.results = 'hidden';
    this.finishElapsed = 0;
    this.resultsShown = false;
    this._resultsVisibilityReset();
    this.goTimer = 0;
    this.hud.hideCountdown();
    this._setFx(false, false);
    this.audio.setScene('race');
    this.audio.setEnergy(0.8);
    this.audio.finishFanfare();
    this.cameraRig.cineSpot = null;
    this.cameraRig.initialised = true;
    this.cameraRig.addShake(0.12);

    const p = this.sim.player;
    if (p.bestLap && (this.bestLap == null || p.bestLap < this.bestLap)) {
      this.bestLap = p.bestLap;
      saveSetting(STORAGE.bestLap, this.bestLap.toFixed(3));
      this._updateBestLabels();
    }

    // Celebration confetti around the finish line.
    this.tempVec.set(p.pos.x, p.centerY + 1.2, p.pos.z);
    this.particles.spawnConfetti(this.tempVec, 220);
  }

  _resultsVisibilityReset() {
    // nothing by default; noted for clarity of state transitions
  }

  _populateResults() {
    const sim = this.sim;
    const pr = sim.playerResult;
    const p = sim.player;
    if (!pr) return;
    const pos = pr.position;
    const total = sim.racers.length;
    const bike = BIKE_BY_ID[sim.playerBikeId] || BIKES[0];
    const diffLabel = DIFFICULTIES[this.selectedDifficulty].label;
    let title = 'RACE COMPLETE';
    let kicker = 'ALPINE GRAND PRIX · CLASSIFIED';
    let placeClass = '';
    if (pos === 1) {
      title = 'VICTORY';
      kicker = 'ALPINE GRAND PRIX · RACE WINNER';
      placeClass = 'win';
    } else if (pos <= 3) {
      title = 'PODIUM FINISH';
      kicker = 'ALPINE GRAND PRIX · TOP THREE';
      placeClass = 'podium';
    }
    this.dom.resultsTitle.textContent = title;
    this.dom.resultsKicker.textContent = kicker;
    this.dom.resultsSub.textContent = `${sim.laps} LAP${sim.laps > 1 ? 'S' : ''} · ${(sim.totalDistance / 1000).toFixed(2)} KM · ${diffLabel} RIVALS`;
    this.dom.resultsPosition.textContent = String(pos);
    this.dom.resultsPositionTotal.textContent = ordinal(pos).slice(-2).toUpperCase();
    this.dom.resultsPlace.classList.remove('win', 'podium');
    if (placeClass) this.dom.resultsPlace.classList.add(placeClass);
    this.dom.resultsTotalTime.textContent = formatTime(pr.time);
    this.dom.resultsFastestLap.textContent = p.bestLap ? formatTime(p.bestLap) : '--:--.--';
    this.dom.resultsTopSpeed.textContent = `${Math.round(this.playerTopSpeed)} KM/H`;
    this.dom.resultsBike.textContent = bike.name;

    this.dom.resultsLapList.innerHTML = p.lapTimes
      .map((t, i) => {
        const best = p.bestLap != null && Math.abs(t - p.bestLap) < 0.005;
        return `<span class="lap-chip ${best ? 'best' : ''}">LAP ${i + 1}<b>${formatTime(t)}</b></span>`;
      })
      .join('');

    const anyEstimated = sim.results.some((r) => r.estimated);
    if (this.dom.classificationNote) {
      this.dom.classificationNote.textContent = anyEstimated ? 'Final order · ≈ projected time' : 'Official times';
    }

    this.dom.resultsTableBody.innerHTML = sim.results
      .map((r) => {
        const suffix = r.isPlayer ? '<span class="rider-sub" style="color:var(--lime)">YOU</span>' : '';
        return `
          <tr class="${r.isPlayer ? 'is-player' : ''}">
            <td class="pos-cell">${r.position}</td>
            <td>
              <div class="rider-cell">
                <span class="rider-swatch" style="--rider-color:${r.accentCss || '#d4ff3f'}"></span>
                <div class="rider-names">
                  <span class="rider-name">${r.name}</span>
                  <span class="rider-sub">${r.country} · #${r.number}</span>
                </div>
              </div>
            </td>
            <td class="team-cell">${r.team}</td>
            <td class="num time-cell">${r.estimated ? '≈ ' : ''}${formatTime(r.time)}</td>
            <td class="num gap-cell">${r.position === 1 ? '—' : formatGap(r.gap)}</td>
          </tr>`;
      })
      .join('');
  }

  showResults() {
    if (this.resultsShown) return;
    this.resultsShown = true;
    this._populateResults();
    this.app.dataset.results = 'visible';
    this.audio.setScene('results');
    this._blurActive();
  }

  toggleSound() {
    this.muted = !this.muted;
    this.audio.setMuted(this.muted);
    this._syncSoundButtons();
    saveSetting(STORAGE.muted, this.muted ? '1' : '0');
    if (!this.muted) this.audio.unlock();
    this.audio.uiSelect();
  }

  selectBike(bikeId, userInitiated = false) {
    if (!BIKE_BY_ID[bikeId] || bikeId === this.selectedBike) return;
    this.selectedBike = bikeId;
    this.sim.setPlayerBike(bikeId);
    this._rebuildPlayerVisual();
    saveSetting(STORAGE.bike, bikeId);
    this._updateBikeUI();
    if (userInitiated) this.audio.uiSelect();
  }

  openHelp() {
    this.helpOpen = true;
    this.dom.helpModalEl.classList.add('open');
    this.audio.uiClick();
  }

  closeHelp(silent = false) {
    if (!this.helpOpen) return;
    this.helpOpen = false;
    this.dom.helpModalEl.classList.remove('open');
    if (!silent) this.audio.uiBack();
  }

  showAllVisuals(all) {
    for (const r of this.sim.racers) {
      if (!r.visual) continue;
      r.visual.group.visible = all ? true : r.isPlayer;
    }
  }

  _setFx(sprint, slide) {
    this.app.classList.toggle('fx-sprint', !!sprint);
    this.app.classList.toggle('fx-slide', !!slide);
  }

  /** Drive the start-gantry lamps: red lamps count down, then all green. */
  _setStartLights(count = 0, green = false) {
    const gantry = this.world && this.world.gantry;
    if (!gantry || !gantry.userData.lights) return;
    const lights = gantry.userData.lights;
    for (let i = 0; i < lights.length; i++) {
      const mat = lights[i];
      const on = i < count;
      if (green) {
        mat.color.setHex(on ? 0x1dff5c : 0x112217);
        mat.emissive.setHex(0x22ff60);
        mat.emissiveIntensity = on ? 4.4 : 0.04;
      } else {
        mat.color.setHex(on ? 0xff2a26 : 0x1a1818);
        mat.emissive.setHex(0xff2a22);
        mat.emissiveIntensity = on ? 4.4 : 0.04;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Frame loop
  // -------------------------------------------------------------------------
  start() {
    if (this.started) return;
    this.started = true;
    this.enterMenu();
    this.lastFrame = performance.now();
    requestAnimationFrame(this.loopBound);
  }

  _frame(now) {
    requestAnimationFrame(this.loopBound);
    const raw = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const dt = Math.min(Math.max(raw, 0), 0.05);
    this.time += dt;
    this._update(dt);
    this._render();
  }

  _render() {
    // The sky dome and sun halo live at infinity, so keep them centred on the
    // camera each frame.
    this.world.sky.position.copy(this.camera.position);
    this.world.sunGlow.position.copy(this.camera.position).addScaledVector(this.world.sunDir, 1600);
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  _update(dt) {
    const sim = this.sim;
    const player = sim.player;
    if (!player) return;

    this.focusVec.set(player.pos.x, player.centerY + 0.7, player.pos.z);

    switch (this.state) {
      case 'menu':
      case 'garage': {
        this._updateIdleVisuals(dt);
        this.world.update(dt, this.focusVec);
        this.cameraRig.update(dt, { phase: this.state, player, time: this.time });
        this.audio.update(dt, { active: false, speed: 0 });
        break;
      }
      case 'countdown': {
        this._updateCountdown(dt);
        this._updateIdleVisuals(dt);
        this.world.update(dt, this.focusVec);
        this.cameraRig.update(dt, {
          phase: 'countdown',
          player,
          time: this.time,
          countdownElapsed: this.countdownElapsed,
        });
        this.hud.update(dt, {
          sim,
          player,
          phase: 'countdown',
          cameraMode: this.cameraRig.mode,
          time: this.time,
        });
        this.audio.update(dt, { active: false, speed: 0 });
        break;
      }
      case 'racing': {
        const input = this._input();
        this.accumulator += dt;
        const step = 1 / 90;
        let iter = 0;
        while (this.accumulator >= step && iter < 6) {
          sim.step(step, input);
          this.accumulator -= step;
          iter++;
          if (sim.finished) break;
        }
        if (iter >= 6) this.accumulator = Math.min(this.accumulator, step);
        if (this.goTimer > 0) {
          this.goTimer -= dt;
          if (this.goTimer <= 0) {
            this.hud.hideCountdown();
            this._setStartLights(0, true);
          }
        }
        this.playerTopSpeed = Math.max(this.playerTopSpeed, player.speed * 3.6);

        // Events raised by the simulation since last frame.
        const events = sim.drainEvents();
        for (const ev of events) this._handleEvent(ev);

        if (sim.finished) {
          this._spawnRideParticles(dt);
          this.particles.update(dt);
          this.finishRace();
          this.world.update(dt, this.focusVec);
          this._updateVisualsForState(dt);
          this.cameraRig.update(dt, { phase: 'finished', player, time: this.time, finishElapsed: this.finishElapsed });
          this.hud.update(dt, { sim, player, phase: 'finished', cameraMode: this.cameraRig.mode, time: this.time });
          this.audio.update(dt, { active: false, speed: 0 });
          break;
        }

        this._updateRideFx(dt);
        this._spawnRideParticles(dt);
        this.particles.update(dt);
        this._updateVisualsForState(dt);
        this.world.update(dt, this.focusVec);
        this.cameraRig.update(dt, {
          phase: 'racing',
          player,
          time: this.time,
        });
        this.audio.update(dt, {
          active: true,
          speed: player.speed,
          offroad: player.offroad,
          drifting: player.drifting,
          pedaling: player.pedaling,
          sprinting: player.sprinting,
        });
        this.hud.update(dt, {
          sim,
          player,
          phase: 'racing',
          cameraMode: this.cameraRig.mode,
          time: this.time,
        });
        break;
      }
      case 'paused': {
        this.world.update(dt, this.focusVec);
        this.cameraRig.update(dt, { phase: 'paused', player, time: this.time });
        this.hud.update(dt, {
          sim,
          player,
          phase: 'paused',
          cameraMode: this.cameraRig.mode,
          time: this.time,
        });
        this.audio.update(dt, { active: false, speed: 0 });
        break;
      }
      case 'finished': {
        this.finishElapsed += dt;
        this.particles.update(dt);
        this._updateVisualsForState(dt);
        this.world.update(dt, this.focusVec);
        this.cameraRig.update(dt, {
          phase: 'finished',
          player,
          time: this.time,
          finishElapsed: this.finishElapsed,
        });
        this.hud.update(dt, {
          sim,
          player,
          phase: 'finished',
          cameraMode: this.cameraRig.mode,
          time: this.time,
        });
        this.audio.update(dt, { active: false, speed: 0 });
        if (!this.resultsShown && this.finishElapsed >= this.resultsDelay) this.showResults();
        break;
      }
      default:
        break;
    }
  }

  _updateVisualsForState(dt) {
    for (const r of this.sim.racers) {
      if (!r.visual || !r.visual.group.visible) continue;
      this._updateVisual(r, dt, this.state === 'racing');
    }
  }

  _updateCountdown(dt) {
    this.countdownElapsed += dt;
    let stage = 3;
    if (this.countdownElapsed >= 2) stage = 1;
    else if (this.countdownElapsed >= 1) stage = 2;
    if (stage !== this._countdownStage && this.countdownElapsed < 3) {
      this._countdownStage = stage;
      const sub = `${this.sim.laps} LAPS  ·  ${this.sim.racers.length} RIDERS  ·  ${DIFFICULTIES[this.selectedDifficulty].label}`;
      this.hud.showCountdown(String(stage), 'GET READY', sub, false);
      this._setStartLights(4 - stage);
      this.audio.countdownBeep(stage);
    }
    if (this.countdownElapsed >= 3) this.beginRace();
  }

  _handleEvent(ev) {
    switch (ev.type) {
      case 'checkpoint':
        this.audio.checkpoint();
        this.hud.toast({
          title: `CHECKPOINT ${ev.index} / 3`,
          sub: 'SECTOR CLEARED',
          icon: `0${ev.index}`,
          duration: 1700,
        });
        break;
      case 'lap': {
        this.audio.lap();
        const record = ev.best && (this.bestLap == null || ev.lapTime < this.bestLap);
        if (record) {
          this.bestLap = ev.lapTime;
          saveSetting(STORAGE.bestLap, this.bestLap.toFixed(3));
          this._updateBestLabels();
        }
        this.hud.toast({
          title: `LAP ${ev.lap} COMPLETE`,
          sub: `${formatTime(ev.lapTime)}${record ? '  ·  NEW BEST LAP' : ev.best ? '  ·  PERSONAL BEST' : ''}`,
          icon: 'LAP',
          tone: record ? 'toast--best' : '',
          duration: 2400,
        });
        break;
      }
      case 'finalLap':
        this.audio.finalLap();
        this.audio.setEnergy(1);
        this.hud.toast({
          title: 'FINAL LAP',
          sub: 'EVERYTHING YOU HAVE LEFT',
          icon: '!',
          tone: 'toast--big',
          duration: 2900,
        });
        break;
      case 'edge':
        this.audio.edgeHit(ev.strength || 0.4);
        this.cameraRig.addShake(0.1 + 0.25 * (ev.strength || 0.4));
        this._edgeDust(ev.strength || 0.4);
        break;
      case 'bump':
        this.audio.collision(ev.strength || 0.3);
        this.cameraRig.addShake(0.16 + 0.32 * (ev.strength || 0.3));
        break;
      case 'respawn':
        this.audio.respawn();
        this.cameraRig.addShake(0.08);
        break;
      case 'finish':
        // finishRace() handles the fanfare and presentation once the step loop returns.
        break;
      default:
        break;
    }
  }

  _updateRideFx(dt) {
    const p = this.sim.player;
    const sprintFx = p.sprinting && p.speed > 4;
    const slideFx = p.drifting;
    this._setFx(sprintFx, slideFx);

    // Wrong-way audio reminder.
    this.wrongWayCooldown -= dt;
    if (p.wrongWay && p.speed > 0.5) {
      if (this.wrongWayCooldown <= 0) {
        this.audio.wrongWay();
        this.wrongWayCooldown = 1.9;
      }
    } else {
      this.wrongWayCooldown = Math.min(this.wrongWayCooldown, 0);
    }
  }

  _rearWheelPosition(lateralJitter = 0) {
    const p = this.sim.player;
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    const rx = Math.cos(p.heading);
    const rz = -Math.sin(p.heading);
    this.tempVec.set(
      p.pos.x - fx * 0.52 + rx * lateralJitter,
      p.centerY + RACER_Y_OFFSET + 0.13,
      p.pos.z - fz * 0.52 + rz * lateralJitter
    );
    return { fx, fz };
  }

  _spawnRideParticles(dt) {
    const p = this.sim.player;
    if (!p || p.finished) return;
    const sliding = p.drifting && p.speed > 5;
    const offroad = p.offroad && p.speed > 4;
    if (sliding && !p.offroad) {
      this.skidAcc += dt * 34;
      while (this.skidAcc >= 1) {
        this.skidAcc -= 1;
        const { fx, fz } = this._rearWheelPosition((Math.random() - 0.5) * 0.35);
        this.particles.spawnSkid(this.tempVec, fx, fz);
      }
    } else if (this.skidAcc > 0) {
      this.skidAcc = 0;
    }
    if (offroad) {
      this.dustAcc += dt * (p.speed > 9 ? 30 : 20);
      while (this.dustAcc >= 1) {
        this.dustAcc -= 1;
        this._rearWheelPosition((Math.random() - 0.5) * 0.5);
        const fx = Math.sin(p.heading);
        const fz = Math.cos(p.heading);
        this.particles.spawnDust(this.tempVec, fx, fz);
      }
    } else if (this.dustAcc > 0) {
      this.dustAcc = 0;
    }
  }

  _edgeDust(strength) {
    const p = this.sim.player;
    const rx = Math.cos(p.heading);
    const rz = -Math.sin(p.heading);
    const side = Math.sign(p.lateral) || 1;
    this.tempVec.set(p.pos.x + rx * side * 0.55, p.centerY + RACER_Y_OFFSET + 0.2, p.pos.z + rz * side * 0.55);
    this.particles.spawnEdgeBurst(this.tempVec);
    // Slight bounce feedback via camera is handled by addShake in the event.
    void strength;
  }

  // -------------------------------------------------------------------------
  // Resize
  // -------------------------------------------------------------------------
  _bindResize() {
    let raf = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => this._resize());
    });
  }

  _resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = this._dpr();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    if (this.composer) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(w, h);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
