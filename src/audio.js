// ---------------------------------------------------------------------------
// VELOCITY audio engine.
// Everything you hear is synthesised at runtime: no sample downloads.
//  - Two original synthwave loops (menu + race) rendered with OfflineAudioContext
//  - Real-time tyre roar, wind, gravel, skid, freewheel ticking and crowd ambience
//  - UI blips, countdown, checkpoint/lap chimes, collisions and finish fanfare
// ---------------------------------------------------------------------------

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CHORDS = {
  Cm: { bass: 36, pad: [48, 51, 55, 58], tones: [60, 63, 67, 70, 72] },
  Ab: { bass: 32, pad: [44, 48, 51, 55, 58], tones: [56, 60, 63, 67, 70] },
  Eb: { bass: 39, pad: [51, 55, 58, 62], tones: [63, 67, 70, 74, 75] },
  Bb: { bass: 34, pad: [46, 50, 53, 57, 60], tones: [58, 62, 65, 69, 72] },
  Fm: { bass: 41, pad: [41, 44, 48, 51, 55], tones: [65, 68, 72, 75, 79] },
  G: { bass: 43, pad: [43, 47, 50, 53, 57], tones: [55, 59, 62, 65, 69] },
};

const RACE_CHORDS = ['Cm', 'Ab', 'Eb', 'Bb', 'Cm', 'Ab', 'Eb', 'Bb', 'Cm', 'Ab', 'Fm', 'G', 'Cm', 'Ab', 'Eb', 'Bb'];
const MENU_CHORDS = ['Cm', 'Ab', 'Fm', 'G', 'Cm', 'Ab', 'Eb', 'Bb'];

// Eight-bar lead motif (startBeat, MIDI, durationBeats).
const MELODY = [
  [[0, 67, 1.5], [1.5, 72, 0.5], [2, 75, 1.5], [3.5, 74, 0.5]],
  [[0, 75, 1], [1, 72, 1], [2, 68, 1.75], [3.75, 70, 0.25]],
  [[0, 72, 1.5], [1.5, 75, 0.5], [2, 77, 1.5], [3.5, 75, 0.5]],
  [[0, 74, 1], [1, 71, 0.5], [1.5, 67, 1], [2.5, 69, 0.5], [3, 71, 1]],
  [[0, 72, 1], [1, 75, 0.75], [1.75, 77, 0.75], [2.5, 75, 0.5], [3, 74, 0.5], [3.5, 72, 0.5]],
  [[0, 75, 1.5], [1.5, 72, 0.5], [2, 75, 1], [3, 79, 1]],
  [[0, 79, 1], [1, 77, 0.5], [1.5, 75, 0.5], [2, 74, 1], [3, 75, 1]],
  [[0, 74, 1], [1, 70, 1], [2, 72, 0.5], [2.5, 74, 0.5], [3, 77, 1]],
];

function makeImpulse(ctx, seconds = 2.6, decay = 2.4, seed = 91) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buffer = ctx.createBuffer(2, len, sr);
  const rng = mulberry32(seed);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      data[i] = (rng() * 2 - 1) * Math.pow(1 - t, decay) * (0.72 + 0.28 * Math.sin(i * 0.003 + ch));
    }
  }
  return buffer;
}

function makeNoiseBuffer(ctx, seconds = 2.0, seed = 321) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buffer = ctx.createBuffer(1, len, sr);
  const data = buffer.getChannelData(0);
  const rng = mulberry32(seed);
  for (let i = 0; i < len; i++) data[i] = rng() * 2 - 1;
  return buffer;
}

// ---------------------------------------------------------------------------
// Offline music renderer
// ---------------------------------------------------------------------------
export async function renderMusic(kind) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC) return null;
  const isMenu = kind === 'menu';
  const bpm = isMenu ? 84 : 116;
  const beat = 60 / bpm;
  const barDur = beat * 4;
  const chords = isMenu ? MENU_CHORDS : RACE_CHORDS;
  const bars = chords.length;
  const loopDur = bars * barDur;
  const tail = 2.6;
  const sr = 44100;
  const ctx = new OAC(2, Math.ceil((loopDur + tail) * sr), sr);
  const rng = mulberry32(isMenu ? 4451 : 8823);

  const master = ctx.createGain();
  master.gain.value = isMenu ? 0.66 : 0.72;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -17;
  comp.knee.value = 22;
  comp.ratio.value = 3.2;
  comp.attack.value = 0.006;
  comp.release.value = 0.2;
  master.connect(comp);
  comp.connect(ctx.destination);

  const reverb = ctx.createConvolver();
  reverb.buffer = makeImpulse(ctx, 2.8, 2.3, isMenu ? 17 : 29);
  const reverbOut = ctx.createGain();
  reverbOut.gain.value = 0.36;
  reverb.connect(reverbOut);
  reverbOut.connect(master);
  const reverbSend = ctx.createGain();
  reverbSend.gain.value = 1;
  reverbSend.connect(reverb);

  const bus = (dry, wet) => {
    const input = ctx.createGain();
    const d = ctx.createGain();
    d.gain.value = dry;
    input.connect(d);
    d.connect(master);
    if (wet > 0) {
      const w = ctx.createGain();
      w.gain.value = wet;
      input.connect(w);
      w.connect(reverbSend);
    }
    return input;
  };

  const padBus = bus(isMenu ? 0.95 : 0.86, isMenu ? 0.6 : 0.42);
  const bassBus = bus(1.0, 0.04);
  const arpBus = bus(0.82, 0.3);
  const leadBus = bus(0.9, 0.4);
  const drumBus = bus(1.0, 0.08);

  // Shared ping-pong-ish delay for plucks and lead.
  const delay = ctx.createDelay(1.0);
  delay.delayTime.value = beat * 0.75;
  const delayFilter = ctx.createBiquadFilter();
  delayFilter.type = 'lowpass';
  delayFilter.frequency.value = 2800;
  const delayFeedback = ctx.createGain();
  delayFeedback.gain.value = 0.33;
  const delayReturn = ctx.createGain();
  delayReturn.gain.value = 0.36;
  const delaySend = ctx.createGain();
  delaySend.gain.value = 1;
  delaySend.connect(delay);
  delay.connect(delayFilter);
  delayFilter.connect(delayFeedback);
  delayFeedback.connect(delay);
  delayFilter.connect(delayReturn);
  delayReturn.connect(master);
  const delayVerb = ctx.createGain();
  delayVerb.gain.value = 0.28;
  delayFilter.connect(delayVerb);
  delayVerb.connect(reverbSend);

  const noiseBuf = makeNoiseBuffer(ctx, 2.0, 733);

  // Helpers -----------------------------------------------------------------
  const noiseSource = (when, duration) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    src.loopStart = rng() * 1.5;
    src.loopEnd = 2.0;
    src.connect;
    src.start(when, rng() * 1.6, duration + 0.02);
    return src;
  };

  const scheduleTone = (freq, start, dur, opts = {}) => {
    const {
      type = 'sine',
      gain = 0.1,
      attack = 0.005,
      release = 0.08,
      slideTo = null,
      pan = 0,
      destination = null,
      lowpass = null,
      detune = 0,
      sendDelay = 0,
      sendReverb = 0,
    } = opts;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), start + dur);
    osc.detune.value = detune;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + attack);
    env.gain.setValueAtTime(Math.max(0.0002, gain), start + Math.max(attack, dur - release));
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    let tailNode = osc;
    let filter = null;
    if (lowpass) {
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(lowpass[0], start);
      filter.frequency.linearRampToValueAtTime(lowpass[1], start + Math.min(dur, 0.3));
      filter.Q.value = lowpass[2] ?? 0.9;
      osc.connect(filter);
      tailNode = filter;
    } else {
      osc.connect(env);
    }
    if (filter) filter.connect(env);
    let out = env;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      env.connect(p);
      out = p;
    }
    if (destination) out.connect(destination);
    if (sendDelay > 0) {
      const send = ctx.createGain();
      send.gain.value = sendDelay;
      out.connect(send);
      send.connect(delaySend);
    }
    if (sendReverb > 0) {
      const send = ctx.createGain();
      send.gain.value = sendReverb;
      out.connect(send);
      send.connect(reverbSend);
    }
    osc.start(start);
    osc.stop(start + dur + 0.08);
    return { osc, env, out };
  };

  // -----------------------------------------------------------------------
  // PADS
  // -----------------------------------------------------------------------
  if (!isMenu) {
    // Sidechain-style pumping on every beat.
    padBus.gain.setValueAtTime(1, 0);
    for (let b = 0; b < bars * 4; b++) {
      const t = b * beat;
      padBus.gain.setValueAtTime(0.68, t);
      padBus.gain.linearRampToValueAtTime(1.0, t + Math.min(0.26, beat * 0.6));
    }
  }

  chords.forEach((name, bar) => {
    const chord = CHORDS[name];
    const t0 = bar * barDur;
    const dur = barDur - 0.04;
    chord.pad.forEach((m, i) => {
      const freq = midiToFreq(m);
      const pan = [-0.35, 0.25, -0.15, 0.4, 0.0][i % 5];
      const g = isMenu ? 0.036 : 0.03;
      for (const det of [-7, 7]) {
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'triangle' : 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = det + (i % 2 ? 3 : -3);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(g, t0 + 0.32);
        env.gain.setValueAtTime(g, t0 + dur);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + (isMenu ? 1.1 : 0.7));
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.setValueAtTime(isMenu ? 700 : 820, t0);
        filt.frequency.linearRampToValueAtTime(isMenu ? 1500 : 1700, t0 + barDur * 0.55);
        filt.frequency.linearRampToValueAtTime(isMenu ? 800 : 950, t0 + barDur);
        filt.Q.value = 0.6;
        const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        osc.connect(env);
        env.connect(filt);
        if (p) {
          p.pan.value = pan;
          filt.connect(p);
          p.connect(padBus);
        } else {
          filt.connect(padBus);
        }
        osc.start(t0);
        osc.stop(t0 + dur + 1.3);
      }
    });
    // A little upper shimmer in the second half of the race loop / menu hooks.
    if (!isMenu && bar >= 8) {
      chord.tones.slice(1, 4).forEach((m, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = midiToFreq(m + 12);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.011, t0 + 0.6);
        g.gain.setValueAtTime(0.011, t0 + dur);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.9);
        const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        osc.connect(g);
        if (p) {
          p.pan.value = i === 0 ? -0.45 : i === 1 ? 0.4 : 0.05;
          g.connect(p);
          p.connect(padBus);
        } else g.connect(padBus);
        osc.start(t0);
        osc.stop(t0 + dur + 1.0);
      });
    }
  });

  // -----------------------------------------------------------------------
  // BASS
  // -----------------------------------------------------------------------
  const bassOffsetsRace = [0, 0, 12, 0, 0, 7, 12, 7];
  const bassOffsetsMenu = [0, 0, 7, 12, 0, 0, 7, 12];
  chords.forEach((name, bar) => {
    const chord = CHORDS[name];
    const t0 = bar * barDur;
    const barFilter = ctx.createBiquadFilter();
    barFilter.type = 'lowpass';
    barFilter.frequency.setValueAtTime(isMenu ? 360 : 280, t0);
    barFilter.frequency.linearRampToValueAtTime(isMenu ? 520 : 700, t0 + beat * 0.5);
    barFilter.frequency.exponentialRampToValueAtTime(isMenu ? 300 : 300, t0 + barDur);
    barFilter.Q.value = isMenu ? 1.0 : 2.4;
    barFilter.connect(bassBus);

    const offsets = isMenu ? bassOffsetsMenu : bassOffsetsRace;
    const steps = isMenu ? 4 : 8; // quarter notes for menu, eighths for race
    const stepDur = barDur / steps;
    for (let k = 0; k < steps; k++) {
      // Menu plays offsets on every other slot so it stays relaxed.
      const noteOff = offsets[k];
      const start = t0 + k * stepDur;
      const dur = stepDur * (isMenu ? 0.92 : 0.86);
      const accent = isMenu ? (k === 0 ? 1 : 0.72) : (k === 0 ? 1 : k === 2 ? 0.9 : k === 4 ? 0.95 : 0.72);
      const midi = chord.bass + noteOff;
      const freq = midiToFreq(midi);
      const env = ctx.createGain();
      const peak = (isMenu ? 0.1 : 0.135) * accent;
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(peak, start + 0.008);
      env.gain.exponentialRampToValueAtTime(peak * 0.58, start + dur * 0.55);
      env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      for (const [wave, det] of [['sawtooth', -4], ['sine', 4]]) {
        const osc = ctx.createOscillator();
        osc.type = wave;
        osc.frequency.value = freq;
        osc.detune.value = det;
        osc.connect(env);
        osc.start(start);
        osc.stop(start + dur + 0.03);
      }
      env.connect(barFilter);
    }
  });

  // -----------------------------------------------------------------------
  // ARPEGGIATOR
  // -----------------------------------------------------------------------
  const arpPatternA = [0, 2, 1, 3, 2, 4, 3, 2, 0, 2, 1, 3, 2, 4, 3, 1];
  const arpPatternB = [0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 1, 3, 4, 2, 3, 1];
  const arpPatternMenu = [0, 2, 3, 2, 4, 3, 2, 1, 0, 2, 3, 4, 2, 3, 1, 2];
  chords.forEach((name, bar) => {
    const chord = CHORDS[name];
    const t0 = bar * barDur;
    const pattern = isMenu ? arpPatternMenu : bar % 4 < 2 ? arpPatternA : arpPatternB;
    for (let step = 0; step < 16; step++) {
      if (isMenu && step % 2 === 1) continue;
      const t = t0 + step * (barDur / 16);
      const idx = pattern[step];
      const midi = chord.tones[idx % chord.tones.length] + (step >= 8 && !isMenu ? 12 : 0);
      const freq = midiToFreq(midi);
      const accent = step % 4 === 0 ? 1 : step % 2 === 0 ? 0.8 : 0.58;
      const pan = step % 2 === 0 ? -0.32 : 0.32;
      scheduleTone(freq, t, 0.24, {
        type: 'triangle',
        gain: (isMenu ? 0.075 : 0.07) * accent,
        attack: 0.006,
        release: 0.2,
        pan,
        destination: arpBus,
        sendDelay: 0.24,
        lowpass: [1800, isMenu ? 2600 : 3200, 1.4],
      });
    }
  });

  // -----------------------------------------------------------------------
  // LEAD
  // -----------------------------------------------------------------------
  const leadStartBar = isMenu ? 0 : 8;
  for (let b = 0; b < 8; b++) {
    const bar = leadStartBar + b;
    if (bar >= bars) break;
    const t0 = bar * barDur;
    for (const [startBeat, midi, durBeats] of MELODY[b]) {
      const t = t0 + startBeat * beat;
      const dur = durBeats * beat;
      const freq = midiToFreq(midi);
      const common = {
        type: 'sawtooth',
        gain: isMenu ? 0.037 : 0.044,
        attack: 0.022,
        release: 0.22,
        destination: leadBus,
        sendDelay: 0.18,
        sendReverb: 0.16,
        lowpass: [2400, 1150, 1.1],
      };
      scheduleTone(freq, t, dur, { ...common, detune: -7, pan: -0.12 });
      scheduleTone(freq, t, dur, { ...common, detune: 7, pan: 0.12, type: 'square', gain: (isMenu ? 0.037 : 0.044) * 0.55 });
    }
  }

  // -----------------------------------------------------------------------
  // DRUMS
  // -----------------------------------------------------------------------
  const kick = (t, gain = 0.95) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(46, t + 0.13);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    osc.connect(g);
    g.connect(drumBus);
    osc.start(t);
    osc.stop(t + 0.46);
    // Click transient.
    const click = noiseSource(t, 0.035);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.11 * gain, t);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    click.connect(hp);
    hp.connect(cg);
    cg.connect(drumBus);
  };

  const snareFilter = ctx.createBiquadFilter();
  snareFilter.type = 'bandpass';
  snareFilter.frequency.value = 1750;
  snareFilter.Q.value = 0.7;
  snareFilter.connect(drumBus);

  const snare = (t, gain = 0.36) => {
    const src = noiseSource(t, 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    src.connect(g);
    g.connect(snareFilter);
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(185, t);
    body.frequency.exponentialRampToValueAtTime(120, t + 0.09);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.exponentialRampToValueAtTime(gain * 0.65, t + 0.006);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    body.connect(bg);
    bg.connect(drumBus);
    body.start(t);
    body.stop(t + 0.16);
  };

  const hatFilter = ctx.createBiquadFilter();
  hatFilter.type = 'highpass';
  hatFilter.frequency.value = 7600;
  hatFilter.Q.value = 0.7;
  hatFilter.connect(drumBus);

  const hat = (t, open = false, gain = 0.05, pan = 0) => {
    const len = open ? 0.18 : 0.035;
    const src = noiseSource(t, len + 0.03);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(g);
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(hatFilter);
    } else {
      g.connect(hatFilter);
    }
  };

  const crash = (t, gain = 0.16) => {
    const src = noiseSource(t, 1.6);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 4800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.55);
    src.connect(hp);
    hp.connect(g);
    g.connect(drumBus);
  };

  const clapFilter = ctx.createBiquadFilter();
  clapFilter.type = 'bandpass';
  clapFilter.frequency.value = 2300;
  clapFilter.Q.value = 1.2;
  clapFilter.connect(drumBus);
  const clap = (t, gain = 0.14) => {
    for (const d of [0, 0.018, 0.036]) {
      const src = noiseSource(t + d, 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(gain * (d === 0.036 ? 1 : 0.55), t + d + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.09);
      src.connect(g);
      g.connect(clapFilter);
    }
  };

  chords.forEach((name, bar) => {
    const t0 = bar * barDur;
    if (isMenu) {
      // Laid-back menu groove: soft kick, rim clicks and a mellow shaker.
      kick(t0, 0.42);
      kick(t0 + 2 * beat, 0.36);
      for (let s = 0; s < 8; s++) {
        hat(t0 + s * beat * 0.5, false, s % 2 === 0 ? 0.022 : 0.04, s % 2 ? 0.25 : -0.2);
      }
      clap(t0 + beat, 0.055);
      clap(t0 + 3 * beat, 0.07);
      if (bar === 0 || bar === 4) crash(t0, 0.055);
    } else {
      // Driving four-on-the-floor.
      for (let b = 0; b < 4; b++) {
        kick(t0 + b * beat, b === 0 ? 0.98 : 0.9);
      }
      snare(t0 + beat, 0.34);
      snare(t0 + 3 * beat, 0.36);
      clap(t0 + beat, 0.1);
      clap(t0 + 3 * beat, 0.11);
      for (let s = 0; s < 16; s++) {
        const t = t0 + s * (barDur / 16);
        const isOffbeat = s % 4 === 2;
        if (isOffbeat) {
          hat(t, true, 0.075, s % 8 === 2 ? 0.2 : -0.2);
        } else {
          hat(t, false, s % 4 === 0 ? 0.045 : s % 2 === 0 ? 0.035 : 0.022, s % 2 ? 0.15 : -0.15);
        }
      }
      if (bar === 0 || bar === 8 || bar === 12) crash(t0, 0.15);
    }
  });

  // A short drum fill into the second section of the race loop.
  if (!isMenu) {
    const fillStart = 7 * barDur + 2 * beat;
    for (let i = 0; i < 6; i++) {
      snare(fillStart + i * (beat * 0.25), 0.12 + i * 0.035);
    }
  } else {
    // Gentle shaker pickup at the end of each 4-bar phrase.
    for (const b of [3, 7]) {
      const t = (b + 1) * barDur;
      for (let i = 0; i < 4; i++) hat(t - (4 - i) * beat * 0.25, false, 0.03, 0.3);
    }
  }

  // Render and fold the tail into the start so the loop is seamless.
  const rendered = await ctx.startRendering();
  const loopSamples = Math.floor(loopDur * sr);
  const out = new AudioBuffer({ length: loopSamples, numberOfChannels: 2, sampleRate: sr });
  const tailStart = loopSamples;
  for (let ch = 0; ch < 2; ch++) {
    const src = rendered.getChannelData(ch);
    const dst = new Float32Array(loopSamples);
    dst.set(src.subarray(0, Math.min(loopSamples, src.length)));
    for (let i = tailStart; i < src.length; i++) {
      dst[i - tailStart] += src[i];
    }
    // Gentle safety soft-clip.
    for (let i = 0; i < loopSamples; i++) {
      const v = dst[i];
      dst[i] = v > 0.98 ? 0.98 + Math.tanh(v - 0.98) * 0.02 : v < -0.98 ? -0.98 + Math.tanh(v + 0.98) * 0.02 : v;
    }
    out.copyToChannel(dst, ch);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Live engine
// ---------------------------------------------------------------------------
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.prepared = false;
    this.buffers = { menu: null, race: null };
    this.scene = 'menu';
    this.trackKind = null;
    this.energy = 0;
    this.muted = false;
    this.masterVolume = 0.9;
    this.track = null;
    this.oldTracks = [];
    this.noiseBuffer = null;
    this._fwTimer = 0.1;
    this._ambience = null;
  }

  get supported() {
    return !!(window.AudioContext || window.webkitAudioContext);
  }

  async prepare() {
    if (this.prepared) return;
    this.prepared = true;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OAC) return;

    // The two soundtrack loops are rendered ahead of time from the same
    // generator (tools/render-audio.mjs) and shipped as small audio assets.
    // This keeps boot time instant on every device.
    const base = (import.meta.env && import.meta.env.BASE_URL) || '/';
    const tryDecode = async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const arr = await res.arrayBuffer();
      const decoder = new OAC(2, 1, 44100);
      return await decoder.decodeAudioData(arr);
    };
    try {
      const loadTrack = async (name) => {
        // Ogg Vorbis loops gaplessly; MP3 is the broad-compatibility fallback.
        try {
          return await tryDecode(`${base}audio/${name}.ogg`);
        } catch (e) {
          return await tryDecode(`${base}audio/${name}.mp3`);
        }
      };
      const [menu, race] = await Promise.all([loadTrack('menu'), loadTrack('race')]);
      this.buffers.menu = menu;
      this.buffers.race = race;
    } catch (err) {
      console.warn('[audio] pre-rendered music unavailable; synthesising at runtime', err);
      try {
        const [menu, race] = await Promise.all([renderMusic('menu'), renderMusic('race')]);
        this.buffers.menu = menu;
        this.buffers.race = race;
      } catch (err2) {
        console.warn('[audio] music render failed', err2);
      }
    }
  }

  unlock() {
    if (!this.supported) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC({ latencyHint: 'interactive' });
      this.ctx = ctx;

      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0.0001 : this.masterVolume;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 20;
      comp.ratio.value = 4;
      comp.attack.value = 0.005;
      comp.release.value = 0.18;
      this.master.connect(comp);
      comp.connect(ctx.destination);

      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = 0.0001;
      this.musicGain.connect(this.master);

      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.value = 0.95;
      this.sfxGain.connect(this.master);

      this.noiseBuffer = makeNoiseBuffer(ctx, 2.4, 811);
      this._buildAmbience();
      this.ready = true;
      ctx.resume().catch(() => {});
      this._applyMusicLevel(true);
      this._ensureTrack(true);
    } catch (err) {
      console.warn('[audio] unlock failed', err);
      this.ctx = null;
      this.ready = false;
    }
  }

  _connectEnvNode(node, gainNode) {
    // Convenience for future nodes.
    node.connect(gainNode);
  }

  _buildAmbience() {
    const ctx = this.ctx;
    const makeLoop = (type, freq, q, gain = 0, dest = this.sfxGain) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      src.start(0, Math.random() * 1.4);
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(filter);
      filter.connect(g);
      g.connect(dest);
      return { src, filter, gain: g, target: gain };
    };
    const tire = makeLoop('bandpass', 360, 0.65);
    const wind = makeLoop('bandpass', 1200, 0.38);
    const gravel = makeLoop('bandpass', 1900, 0.85);
    const skid = makeLoop('bandpass', 1350, 1.2);
    const crowd = makeLoop('bandpass', 430, 0.32, 0.032, this.master);
    // Slow swell for the crowd.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.17;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.012;
    lfo.connect(lfoGain);
    lfoGain.connect(crowd.gain.gain);
    lfo.start();
    this._ambience = { tire, wind, gravel, skid, crowd };
  }

  _ensureTrack(force = false) {
    if (!this.ctx || !this.ready) return;
    const kind = this.scene === 'menu' || this.scene === 'garage' ? 'menu' : 'race';
    if (!force && kind === this.trackKind) return;
    const buffer = this.buffers[kind];
    this.trackKind = kind;
    if (!buffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (this.track) {
      const old = this.track;
      old.fade.gain.cancelScheduledValues(now);
      old.fade.gain.setValueAtTime(Math.max(0.0001, old.fade.gain.value), now);
      old.fade.gain.linearRampToValueAtTime(0.0001, now + 0.6);
      try {
        old.source.stop(now + 0.75);
      } catch (e) {
        /* already stopped */
      }
      this.oldTracks.push(old);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const fade = ctx.createGain();
    fade.gain.setValueAtTime(0.0001, now);
    fade.gain.linearRampToValueAtTime(1, now + 1.4);
    source.connect(fade);
    fade.connect(this.musicGain);
    source.start(now);
    this.track = { source, fade, kind };
  }

  _applyMusicLevel(immediate = false) {
    if (!this.ctx) return;
    let target;
    switch (this.scene) {
      case 'menu':
      case 'garage':
        target = 0.42;
        break;
      case 'pause':
        target = 0.15;
        break;
      case 'results':
        target = 0.3;
        break;
      case 'countdown':
        target = 0.3;
        break;
      case 'race':
      default:
        target = 0.38 + this.energy * 0.06;
        break;
    }
    const now = this.ctx.currentTime;
    this.musicGain.gain.cancelScheduledValues(now);
    if (immediate) {
      this.musicGain.gain.setValueAtTime(target, now);
    } else {
      this.musicGain.gain.setTargetAtTime(target, now, 0.35);
    }
  }

  setScene(scene) {
    const prev = this.scene;
    this.scene = scene;
    if (!this.ctx) return;
    this._ensureTrack();
    this._applyMusicLevel();
    if (prev !== scene) {
      // Cross-fade the ambience layer between menu and race.
      if (this._ambience) {
        const crowd = this._ambience.crowd;
        const now = this.ctx.currentTime;
        const base = scene === 'race' || scene === 'countdown' || scene === 'pause' ? 0.036 : 0.022;
        crowd.gain.gain.setTargetAtTime(base, now, 0.8);
      }
    }
  }

  setEnergy(v) {
    this.energy = clamp(v, 0, 1);
    this._applyMusicLevel();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(muted ? 0.0001 : this.masterVolume, now, 0.06);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  // -----------------------------------------------------------------------
  // Real-time sound effect primitives
  // -----------------------------------------------------------------------
  tone(freq, dur, opts = {}) {
    if (!this.ctx) return;
    const {
      type = 'sine',
      gain = 0.1,
      slideTo = null,
      delay = 0,
      attack = 0.004,
      pan = 0,
      destination = null,
      curve = 'exp',
    } = opts;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = env;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      env.connect(p);
      out = p;
    }
    osc.connect(env);
    out.connect(destination || this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  noise(dur, opts = {}) {
    if (!this.ctx || !this.noiseBuffer) return;
    const {
      type = 'bandpass',
      freq = 1200,
      q = 0.8,
      gain = 0.1,
      delay = 0,
      attack = 0.003,
      freqEnd = null,
      pan = 0,
    } = opts;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t);
    if (freqEnd) filter.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    filter.Q.value = q;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = env;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      env.connect(p);
      out = p;
    }
    src.connect(filter);
    filter.connect(env);
    out.connect(this.sfxGain);
    src.start(t, Math.random() * 1.8, dur + 0.05);
  }

  // -----------------------------------------------------------------------
  // UI sounds
  // -----------------------------------------------------------------------
  uiHover() {
    this.tone(1040, 0.045, { type: 'sine', gain: 0.022, attack: 0.004 });
  }

  uiClick() {
    this.tone(620, 0.075, { type: 'triangle', gain: 0.065, slideTo: 930 });
    this.tone(1860, 0.045, { type: 'sine', gain: 0.022, delay: 0.02 });
    this.noise(0.045, { type: 'highpass', freq: 3200, q: 0.6, gain: 0.028 });
  }

  uiBack() {
    this.tone(660, 0.09, { type: 'triangle', gain: 0.055, slideTo: 380 });
  }

  uiSelect() {
    this.tone(520, 0.07, { type: 'triangle', gain: 0.055, slideTo: 780 });
    this.tone(1040, 0.12, { type: 'sine', gain: 0.045, delay: 0.055 });
  }

  countdownBeep(step) {
    // step 3, 2, 1 -> short beeps; 0 -> go!
    if (step > 0) {
      this.tone(680, 0.16, { type: 'triangle', gain: 0.17, attack: 0.006 });
      this.tone(1360, 0.12, { type: 'sine', gain: 0.045, attack: 0.005 });
    } else {
      this.tone(1020, 0.5, { type: 'triangle', gain: 0.2, attack: 0.005 });
      this.tone(1530, 0.46, { type: 'sine', gain: 0.08, attack: 0.005 });
      this.tone(765, 0.5, { type: 'sawtooth', gain: 0.035, attack: 0.01 });
      this.noise(0.3, { type: 'highpass', freq: 5000, q: 0.6, gain: 0.06 });
    }
  }

  checkpoint() {
    const notes = [1046.5, 1318.5, 1568];
    notes.forEach((f, i) => {
      this.tone(f, 0.22, { type: 'triangle', gain: 0.075, delay: i * 0.06, attack: 0.004 });
      this.tone(f * 2, 0.12, { type: 'sine', gain: 0.022, delay: i * 0.06 });
    });
  }

  lap() {
    const notes = [784, 987.8, 1174.7, 1568];
    notes.forEach((f, i) => {
      this.tone(f, 0.34, { type: 'triangle', gain: 0.085, delay: i * 0.085, attack: 0.004 });
      this.tone(f * 0.5, 0.25, { type: 'sine', gain: 0.035, delay: i * 0.085 });
    });
    this.noise(0.35, { type: 'highpass', freq: 5200, q: 0.5, gain: 0.035, delay: 0.02 });
  }

  finalLap() {
    const notes = [659.3, 784, 987.8, 1318.5, 1568];
    notes.forEach((f, i) => {
      this.tone(f, 0.26, { type: 'triangle', gain: 0.095, delay: i * 0.075, attack: 0.004 });
      this.tone(f, 0.2, { type: 'sawtooth', gain: 0.022, delay: i * 0.075 });
    });
    this.noise(0.6, { type: 'bandpass', freq: 2600, q: 0.6, gain: 0.055, freqEnd: 5200 });
  }

  finishFanfare() {
    const seq = [
      [523.25, 0.0, 0.18],
      [659.25, 0.16, 0.18],
      [783.99, 0.32, 0.18],
      [1046.5, 0.48, 0.25],
      [1318.5, 0.76, 0.25],
      [1568.0, 1.02, 0.28],
      [2093.0, 1.3, 0.8],
    ];
    seq.forEach(([f, delay, dur]) => {
      this.tone(f, dur, { type: 'triangle', gain: 0.13, delay, attack: 0.004 });
      this.tone(f * 0.5, dur, { type: 'sawtooth', gain: 0.035, delay, attack: 0.01 });
      this.tone(f * 2, dur * 0.7, { type: 'sine', gain: 0.025, delay });
    });
    this.noise(1.2, { type: 'highpass', freq: 4800, q: 0.5, gain: 0.08, delay: 0.02 });
    for (let i = 0; i < 4; i++) {
      this.noise(0.25, { type: 'bandpass', freq: 2400 + i * 300, q: 0.8, gain: 0.045, delay: 1.3 + i * 0.13 });
    }
  }

  collision(strength = 0.5) {
    const s = clamp(strength, 0.1, 1);
    this.tone(120, 0.22, { type: 'sine', gain: 0.18 * s, slideTo: 46, attack: 0.003 });
    this.noise(0.16, { type: 'bandpass', freq: 900, q: 0.6, gain: 0.14 * s });
    this.tone(2400, 0.035, { type: 'square', gain: 0.025 * s, delay: 0.01 });
  }

  edgeHit(strength = 0.5) {
    const s = clamp(strength, 0.1, 1);
    this.noise(0.28, { type: 'bandpass', freq: 1300, q: 1.1, gain: 0.15 * s, freqEnd: 420 });
    this.tone(95, 0.16, { type: 'sine', gain: 0.13 * s, slideTo: 55 });
  }

  wrongWay() {
    this.tone(420, 0.16, { type: 'square', gain: 0.035 });
    this.tone(330, 0.2, { type: 'square', gain: 0.035, delay: 0.19 });
  }

  respawn() {
    this.noise(0.35, { type: 'bandpass', freq: 420, q: 0.7, gain: 0.08, freqEnd: 1900 });
    this.tone(280, 0.25, { type: 'triangle', gain: 0.045, slideTo: 720 });
  }

  _freewheelClick() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 3200;
    filter.Q.value = 3.0;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.035, t + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);
    src.connect(filter);
    filter.connect(env);
    env.connect(this.sfxGain);
    src.start(t, Math.random() * 2, 0.03);
  }

  // -----------------------------------------------------------------------
  // Continuous riding audio
  // -----------------------------------------------------------------------
  update(dt, state = {}) {
    if (!this.ctx || !this._ambience) return;
    const a = this._ambience;
    const active = !!state.active;
    const speed = state.speed || 0;
    const offroad = !!state.offroad;
    const drifting = !!state.drifting;
    const pedaling = !!state.pedaling;
    const sprinting = !!state.sprinting;
    const now = this.ctx.currentTime;
    const sf = clamp(speed / 20, 0, 1.25);
    const tireTarget = active ? (0.025 + sf * 0.12 + (sprinting ? 0.015 : 0)) * (offroad ? 0.25 : 1) : 0;
    const windTarget = active ? Math.pow(clamp(speed / 20, 0, 1.2), 1.65) * 0.2 : 0;
    const gravelTarget = active && offroad ? 0.055 + sf * 0.14 : 0;
    const skidTarget = active && drifting ? clamp(speed / 15, 0, 1) * 0.15 * (offroad ? 0.4 : 1) : 0;
    a.tire.gain.gain.setTargetAtTime(tireTarget, now, 0.09);
    a.wind.gain.gain.setTargetAtTime(windTarget, now, 0.12);
    a.gravel.gain.gain.setTargetAtTime(gravelTarget, now, 0.06);
    a.skid.gain.gain.setTargetAtTime(skidTarget, now, 0.05);

    // Freewheel ticking while coasting.
    if (active && !pedaling && speed > 2.6 && !offroad) {
      this._fwTimer -= dt;
      if (this._fwTimer <= 0) {
        this._freewheelClick();
        this._fwTimer = clamp(0.5 - speed * 0.026, 0.055, 0.4);
      }
    } else {
      this._fwTimer = 0.06;
    }
  }
}
