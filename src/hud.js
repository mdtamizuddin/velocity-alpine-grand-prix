import { CAMERA_MODE_LABELS } from './camera.js';
import { LAKE_CENTER, LAKE_RADII } from './track.js';
import { clamp, formatTime } from './utils.js';

const TAU = Math.PI * 2;

export class Hud {
  constructor(track) {
    this.track = track;
    this.el = {};
    const ids = [
      'pos-current', 'pos-total', 'pos-gap', 'lap-current', 'lap-total', 'lap-name', 'race-timer',
      'lap-progress-fill', 'minimap', 'map-sector', 'speedometer', 'speed-value', 'cadence-value',
      'stamina-panel', 'stamina-fill', 'stamina-text', 'pill-draft', 'pill-drift', 'pill-offroad',
      'pill-wrong', 'pill-sprint', 'pill-brake', 'brake-dir', 'warning-banner', 'toast-layer', 'countdown', 'countdown-kicker',
      'countdown-number', 'countdown-sub', 'camera-mode-label', 'lap-splits',
      'pause-pos', 'pause-lap', 'pause-time', 'btn-pause-sound',
    ];
    for (const id of ids) this.el[id] = document.getElementById(id);
    this.speedCtx = this.el['speedometer'].getContext('2d');
    this.mapCtx = this.el['minimap'].getContext('2d');
    this.mapCanvas = this.el['minimap'];
    this.mapBg = document.createElement('canvas');
    this.mapBg.width = this.mapCanvas.width;
    this.mapBg.height = this.mapCanvas.height;
    this._buildMap();
    this._last = {
      speed: -1, stamina: -1, pos: -1, lap: -1, timer: '', gap: '', splitsKey: '', camMode: '',
      sector: '', warning: false, pill: {},
    };
    this._bootTime = 0;
    this._cpDots = [...document.querySelectorAll('.cp-marker')];
    this._pills = {
      draft: this.el['pill-draft'],
      drift: this.el['pill-drift'],
      offroad: this.el['pill-offroad'],
      wrong: this.el['pill-wrong'],
      sprint: this.el['pill-sprint'],
      brake: this.el['pill-brake'],
    };
    this.el['lap-name'].textContent = 'ALPINE CIRCUIT';
  }

  // -------------------------------------------------------------------------
  _buildMap() {
    const track = this.track;
    const canvas = this.mapBg;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const pad = 28;
    const b = track.bounds;
    const xr = b.maxX - b.minX;
    const zr = b.maxZ - b.minZ;
    const scale = Math.min((W - pad * 2) / xr, (H - pad * 2) / zr);
    const offX = (W - xr * scale) / 2 - b.minX * scale;
    const offY = (H - zr * scale) / 2 + b.maxZ * scale;
    this.mapTransform = {
      scale,
      px: (x) => x * scale + offX,
      py: (z) => offY - z * scale,
    };
    const px = this.mapTransform.px;
    const py = this.mapTransform.py;
    ctx.clearRect(0, 0, W, H);

    // Faint topographic grid.
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx < W; gx += 44) {
      ctx.beginPath();
      ctx.moveTo(gx + 0.5, 0);
      ctx.lineTo(gx + 0.5, H);
      ctx.stroke();
    }
    for (let gy = 0; gy < H; gy += 44) {
      ctx.beginPath();
      ctx.moveTo(0, gy + 0.5);
      ctx.lineTo(W, gy + 0.5);
      ctx.stroke();
    }

    // Lake.
    ctx.save();
    ctx.fillStyle = 'rgba(66, 232, 255, 0.1)';
    ctx.strokeStyle = 'rgba(66, 232, 255, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(px(LAKE_CENTER.x), py(LAKE_CENTER.z), LAKE_RADII.x * scale, LAKE_RADII.z * scale, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(66, 232, 255, 0.45)';
    ctx.font = '600 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('LAGO DI VELO', px(LAKE_CENTER.x), py(LAKE_CENTER.z) + 4);
    ctx.restore();

    // Track outline.
    const drawPath = () => {
      ctx.beginPath();
      for (let i = 0; i <= track.count; i += 4) {
        const sm = track.samples[i % track.count];
        const x = px(sm.p.x);
        const y = py(sm.p.z);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    drawPath();
    ctx.strokeStyle = 'rgba(3, 7, 11, 0.9)';
    ctx.lineWidth = 30;
    ctx.stroke();
    drawPath();
    ctx.strokeStyle = 'rgba(158, 172, 185, 0.28)';
    ctx.lineWidth = 19;
    ctx.stroke();
    drawPath();
    ctx.strokeStyle = 'rgba(8, 14, 20, 0.92)';
    ctx.lineWidth = 14;
    ctx.stroke();
    ctx.save();
    ctx.setLineDash([5, 6]);
    drawPath();
    ctx.strokeStyle = 'rgba(245, 241, 230, 0.32)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    // Start / finish bar.
    const f0 = track.frameAt(0);
    const a = track.posAt(0, -8.5);
    const bb = track.posAt(0, 8.5);
    ctx.strokeStyle = '#f5f1e6';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(px(a.x), py(a.z));
    ctx.lineTo(px(bb.x), py(bb.z));
    ctx.stroke();
    ctx.strokeStyle = '#0a0f14';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(px(a.x), py(a.z));
    ctx.lineTo(px(bb.x), py(bb.z));
    ctx.stroke();
    ctx.setLineDash([]);

    // North marker.
    ctx.fillStyle = 'rgba(245, 241, 230, 0.55)';
    ctx.font = '700 15px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('N', W - 16, 26);
    ctx.strokeStyle = 'rgba(245, 241, 230, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(W - 20, 45);
    ctx.lineTo(W - 20, 30);
    ctx.lineTo(W - 25, 37);
    ctx.moveTo(W - 20, 30);
    ctx.lineTo(W - 15, 37);
    ctx.stroke();
    ctx.fillStyle = 'rgba(212, 255, 63, 0.85)';
    ctx.font = 'italic 800 16px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('S/F', px(a.x) - 30, py(a.z) - 12);
    this.mapPoint = (x, z) => ({ x: px(x), y: py(z) });
  }

  // -------------------------------------------------------------------------
  resetRace() {
    this._last = {
      speed: -1, stamina: -1, pos: -1, lap: -1, timer: '', gap: '', splitsKey: '', camMode: '',
      sector: '', warning: false, pill: {},
    };
    this.el['lap-splits'].innerHTML = '';
    this.el['toast-layer'].innerHTML = '';
    this.el['warning-banner'].classList.remove('on');
    this.el['speed-value'].textContent = '0';
    this.el['stamina-fill'].style.width = '100%';
    this.el['stamina-panel'].classList.remove('low', 'empty');
    this.el['stamina-text'].textContent = '100%';
    this.hideCountdown();
    for (const dot of this._cpDots) dot.classList.remove('done');
    for (const key of Object.keys(this._pills)) this._pills[key].classList.remove('on');
    this._drawSpeedo(0);
    this.drawMinimap(null, 0);
  }

  hideHud() {
    /* HUD visibility is driven by #app[data-state]. */
  }

  // -------------------------------------------------------------------------
  showCountdown(text, kicker, sub, isGo = false) {
    const num = this.el['countdown-number'];
    this.el['countdown-kicker'].textContent = kicker;
    num.textContent = text;
    num.classList.toggle('go', isGo);
    this.el['countdown-sub'].textContent = sub || '';
    num.classList.remove('pop');
    // Force a reflow so the pop animation restarts for 3 → 2 → 1.
    void num.offsetWidth;
    num.classList.add('pop');
    this.el['countdown'].classList.add('show');
  }

  hideCountdown() {
    this.el['countdown'].classList.remove('show');
  }

  toast({ title, sub = '', icon = '✓', tone = '', duration = 2400 }) {
    const layer = this.el['toast-layer'];
    const node = document.createElement('div');
    node.className = `toast ${tone}`;
    node.innerHTML = `<span class="toast-icon">${icon}</span><span class="toast-text"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</span>`;
    layer.appendChild(node);
    while (layer.children.length > 3) layer.removeChild(layer.firstChild);
    window.setTimeout(() => {
      node.classList.add('out');
      window.setTimeout(() => node.remove(), 380);
    }, duration);
  }

  // -------------------------------------------------------------------------
  drawMinimap(sim, time) {
    const ctx = this.mapCtx;
    const W = this.mapCanvas.width;
    const H = this.mapCanvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.mapBg, 0, 0);
    if (!sim) return;
    const point = this.mapPoint;

    // Checkpoint pings.
    for (let cp = 1; cp <= 3; cp++) {
      const s = (cp / 4) * this.track.length;
      const p = this.track.posAt(s, 0);
      const { x, y } = point(p.x, p.z);
      const passed = sim.player.nextCheckpoint > cp - 1 || sim.player.nextCheckpoint < 0;
      ctx.beginPath();
      ctx.arc(x, y, 5.5, 0, TAU);
      ctx.fillStyle = passed ? 'rgba(212,255,63,0.95)' : 'rgba(8,14,20,0.85)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = passed ? '#0a0f14' : 'rgba(245,241,230,0.75)';
      ctx.stroke();
    }

    // Rival dots.
    for (const r of sim.racers) {
      if (r.isPlayer) continue;
      const { x, y } = point(r.pos.x, r.pos.z);
      ctx.beginPath();
      ctx.arc(x, y, r.finished ? 3.5 : 4.6, 0, TAU);
      ctx.fillStyle = r.finished ? 'rgba(140,152,164,0.75)' : r.accentCss;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(6,10,14,0.9)';
      ctx.stroke();
    }

    // Player marker.
    const p = sim.player;
    const { x, y } = point(p.pos.x, p.pos.z);
    const pulse = ((time * 1.25) % 1);
    ctx.beginPath();
    ctx.arc(x, y, 7 + pulse * 12, 0, TAU);
    ctx.strokeStyle = `rgba(212,255,63,${0.5 * (1 - pulse)})`;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    // Direction whisker.
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + fx * 15, y - fz * 15);
    ctx.strokeStyle = 'rgba(212,255,63,0.8)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 6.4, 0, TAU);
    ctx.fillStyle = '#d4ff3f';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#0a0f14';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, TAU);
    ctx.fillStyle = '#0a0f14';
    ctx.fill();
  }

  // -------------------------------------------------------------------------
  _drawSpeedo(kmh) {
    const ctx = this.speedCtx;
    const W = 600;
    const H = 600;
    const cx = 300;
    const cy = 322;
    const r = 226;
    const maxSpeed = 90;
    const start = Math.PI * 0.75;
    const sweep = Math.PI * 1.5;
    const clamped = clamp(kmh, 0, maxSpeed);
    const angleFor = (v) => start + (clamp(v, 0, maxSpeed) / maxSpeed) * sweep;

    ctx.clearRect(0, 0, W, H);

    // Gauge dial.
    ctx.save();
    const dial = ctx.createRadialGradient(cx, cy - 40, 30, cx, cy, r + 34);
    dial.addColorStop(0, 'rgba(20, 31, 41, 0.62)');
    dial.addColorStop(0.7, 'rgba(8, 14, 20, 0.62)');
    dial.addColorStop(1, 'rgba(5, 9, 13, 0.78)');
    ctx.fillStyle = dial;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 30, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.stroke();

    // Outer accent arc (ticks).
    ctx.lineCap = 'butt';
    for (let v = 0; v <= maxSpeed; v += 5) {
      const a = angleFor(v);
      const major = v % 10 === 0;
      const r0 = r - (major ? 22 : 12);
      const r1 = r + 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.strokeStyle = major ? 'rgba(245,241,230,0.72)' : 'rgba(245,241,230,0.28)';
      ctx.lineWidth = major ? 4.5 : 2.4;
      ctx.stroke();
      if (major && v % 20 === 0) {
        const lr = r - 50;
        ctx.fillStyle = v >= 80 ? '#ff7d55' : 'rgba(222, 230, 236, 0.8)';
        ctx.font = '700 27px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(v), cx + Math.cos(a) * lr, cy + Math.sin(a) * lr + 1);
      }
    }

    // Background arc.
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r - 34, start, start + sweep);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 12;
    ctx.stroke();

    // High-speed zone tick.
    ctx.beginPath();
    ctx.arc(cx, cy, r - 34, angleFor(78), angleFor(maxSpeed));
    ctx.strokeStyle = 'rgba(255, 91, 46, 0.45)';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Progress arc.
    if (clamped > 0.2) {
      const grad = ctx.createLinearGradient(cx - r, cy + 80, cx + r, cy + 80);
      grad.addColorStop(0, '#a4df16');
      grad.addColorStop(0.55, '#d4ff3f');
      grad.addColorStop(0.84, '#ffe24a');
      grad.addColorStop(1, '#ff7a3a');
      ctx.shadowColor = 'rgba(212, 255, 63, 0.45)';
      ctx.shadowBlur = 24;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 34, start, angleFor(clamped));
      ctx.strokeStyle = grad;
      ctx.lineWidth = 12;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // Inner dark hub for the digital readout.
    const hub = ctx.createRadialGradient(cx, cy - 24, 4, cx, cy, 112);
    hub.addColorStop(0, 'rgba(16, 26, 35, 0.86)');
    hub.addColorStop(1, 'rgba(5, 9, 13, 0.86)');
    ctx.beginPath();
    ctx.arc(cx, cy, 112, 0, TAU);
    ctx.fillStyle = hub;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 102, 0, TAU);
    ctx.strokeStyle = 'rgba(212, 255, 63, 0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Speed marker / needle (sweeps around the outside of the hub).
    const a = angleFor(clamped);
    const n0 = 108;
    const n1 = r - 44;
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    ctx.lineCap = 'round';
    ctx.strokeStyle = clamped > 72 ? '#ff7a46' : '#e6ff7a';
    ctx.lineWidth = 7;
    ctx.shadowColor = clamped > 72 ? 'rgba(255, 91, 46, 0.55)' : 'rgba(212, 255, 63, 0.55)';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.moveTo(cx + nx * n0, cy + ny * n0);
    ctx.lineTo(cx + nx * n1, cy + ny * n1);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(cx + nx * n0, cy + ny * n0, 9, 0, TAU);
    ctx.fillStyle = '#0b1117';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = clamped > 72 ? '#ff7a46' : '#d4ff3f';
    ctx.stroke();
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  update(dt, ctx) {
    const { sim, player, phase, cameraMode, time } = ctx;
    if (!sim || !player) return;
    this._bootTime = time;
    const active = phase === 'racing';

    // Speed.
    const speedKmh = Math.round(player.speed * 3.6);
    if (speedKmh !== this._last.speed) {
      this._last.speed = speedKmh;
      this.el['speed-value'].textContent = String(speedKmh);
    }
    const cadence = player.pedaling ? Math.round(Math.max(2.2, player.speed * 0.72) * 9.5493) : 0;
    const cadenceText = `${cadence} RPM`;
    if (this.el['cadence-value'].textContent !== cadenceText) {
      this.el['cadence-value'].textContent = cadenceText;
    }
    this._drawSpeedo(speedKmh);

    // Stamina.
    const stamina = Math.round(player.stamina);
    if (stamina !== this._last.stamina) {
      this._last.stamina = stamina;
      this.el['stamina-fill'].style.width = `${clamp(player.stamina, 0, 100)}%`;
      this.el['stamina-text'].textContent = `${stamina}%`;
    }
    this.el['stamina-panel'].classList.toggle('low', player.stamina < 32 && !player.exhausted);
    this.el['stamina-panel'].classList.toggle('empty', player.exhausted);

    // Position.
    const pos = player.position;
    if (pos !== this._last.pos) {
      this._last.pos = pos;
      this.el['pos-current'].textContent = String(pos);
    }
    this.el['pos-total'].textContent = `/${sim.racers.length}`;
    let gapText = 'LEADER';
    if (sim.finished && sim.playerResult) {
      gapText = sim.playerResult.position === 1 ? 'WINNER' : `+${sim.playerResult.gap.toFixed(2)}s`;
    } else if (pos > 1) {
      const aheadRacer = sim.standings[pos - 2];
      if (aheadRacer && !aheadRacer.finished) {
        const gapDist = aheadRacer.raceDist - player.raceDist;
        gapText = `+${Math.max(0, gapDist / Math.max(10, player.speed)).toFixed(1)}s`;
      } else {
        gapText = '—';
      }
    }
    if (gapText !== this._last.gap) {
      this._last.gap = gapText;
      this.el['pos-gap'].textContent = gapText;
    }

    // Lap and timer.
    const lap = sim.getPlayerLap();
    if (lap !== this._last.lap) {
      this._last.lap = lap;
      this.el['lap-current'].textContent = String(lap);
    }
    this.el['lap-total'].textContent = String(sim.laps);
    const timerText = formatTime(sim.raceTime);
    if (timerText !== this._last.timer) {
      this._last.timer = timerText;
      this.el['race-timer'].textContent = timerText;
    }
    const prevS = player.prevS;
    const progress = sim.finished ? 1 : clamp(1 - (this.track.length - player.s) / this.track.length, 0, 1);
    this.el['lap-progress-fill'].style.width = `${(progress * 100).toFixed(1)}%`;
    this._cpDots.forEach((dot, i) => {
      dot.classList.toggle('done', player.nextCheckpoint > i || sim.finished);
    });
    let sector;
    if (sim.finished) sector = 'FINISH';
    else if (player.nextCheckpoint >= 3) sector = 'FINISH STRAIGHT';
    else sector = `SECTOR ${player.nextCheckpoint + 1}/3`;
    if (sector !== this._last.sector) {
      this._last.sector = sector;
      this.el['map-sector'].textContent = sector;
    }

    // Status pills.
    // Corner callout: warn the rider early when an upcoming bend needs braking.
    let brakeOn = false;
    let brakeDir = 0;
    if (active && player.speed > 3.5 && !player.offroad && !player.wrongWay) {
      let worst = 0;
      for (let d = 4; d <= 31; d += 3) {
        const c = this.track.curvatureAt(player.s + d);
        if (Math.abs(c) > Math.abs(worst)) worst = c;
      }
      if (Math.abs(worst) > 0.014) {
        const safeSpeed = Math.sqrt(7.2 * (player.stats.grip || 1) * 0.88 / Math.abs(worst));
        if (player.speed > safeSpeed + 1.2) {
          brakeOn = true;
          brakeDir = Math.sign(worst);
        }
      }
    }
    if (this._last.pill.brake !== brakeOn || this._last.brakeDir !== brakeDir) {
      this._last.pill.brake = brakeOn;
      this._last.brakeDir = brakeDir;
      this._pills.brake.classList.toggle('on', brakeOn);
      this._pills.brake.classList.toggle('turn-left', brakeDir < 0);
      this._pills.brake.classList.toggle('turn-right', brakeDir > 0);
      this.el['brake-dir'].textContent = brakeDir < 0 ? 'BRAKE · LEFT' : 'BRAKE · RIGHT';
    }
    const pills = {
      draft: active && player.drafting,
      drift: active && player.drifting,
      offroad: active && player.offroad && !player.wrongWay,
      wrong: false,
      sprint: active && player.sprinting,
    };
    for (const key of Object.keys(pills)) {
      const on = !!pills[key];
      if (this._last.pill[key] !== on) {
        this._last.pill[key] = on;
        this._pills[key].classList.toggle('on', on);
      }
    }
    const warning = active && player.wrongWay;
    if (warning !== this._last.warning) {
      this._last.warning = warning;
      this.el['warning-banner'].classList.toggle('on', warning);
      this.el['warning-banner'].textContent = 'WRONG WAY — TURN AROUND';
    }

    // Camera mode label.
    const camLabel = CAMERA_MODE_LABELS[cameraMode] || 'CHASE CAM';
    if (camLabel !== this._last.camMode) {
      this._last.camMode = camLabel;
      this.el['camera-mode-label'].textContent = camLabel;
    }

    // Lap splits.
    const splitsKey = `${player.lapTimes.length}:${player.lapTimes.map((t) => t.toFixed(1)).join(',')}`;
    if (splitsKey !== this._last.splitsKey) {
      this._last.splitsKey = splitsKey;
      const el = this.el['lap-splits'];
      if (!player.lapTimes.length) {
        el.innerHTML = '';
      } else {
        el.innerHTML = player.lapTimes
          .map((t, i) => {
            const best = player.bestLap != null && Math.abs(t - player.bestLap) < 0.005;
            return `<div class="lap-split-row ${best ? 'best' : ''}"><span>LAP ${i + 1}</span><b>${formatTime(t)}</b></div>`;
          })
          .join('');
      }
    }

    // Minimap.
    this.drawMinimap(sim, time);

    // Pause summary.
    if (phase === 'paused') {
      const metaEls = {
        'pause-pos': `${pos}/${sim.racers.length}`,
        'pause-lap': `${lap} / ${sim.laps}`,
        'pause-time': formatTime(sim.raceTime),
      };
      for (const [id, val] of Object.entries(metaEls)) {
        if (this.el[id] && this.el[id].textContent !== val) this.el[id].textContent = val;
      }
    }
  }
}
