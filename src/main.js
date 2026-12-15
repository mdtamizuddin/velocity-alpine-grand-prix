import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import '@fontsource/barlow-condensed/900.css';
import '@fontsource/barlow-condensed/700-italic.css';
import '@fontsource/barlow-condensed/800-italic.css';
import '@fontsource/barlow-condensed/900-italic.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './style.css';
import { Game } from './game.js';
import { nextFrame } from './utils.js';

const TIPS = [
  'Tip: Tuck in behind a rival to save energy for the sprint.',
  'Tip: Brake before the apex, then get back on the pedals early.',
  'Tip: Shift + W empties your sprint energy — save some for the final lap.',
  'Tip: Hold Space while steering to swing the bike through a tight hairpin.',
  'Tip: Three sectors per lap. Miss one and your lap will not count.',
  'Tip: Press C mid-race to cut to the trackside cinematic cameras.',
  'Tip: The fastest line runs wide on entry, tight at the apex, wide on exit.',
  'Tip: Touch the barriers and you lose momentum. Keep it tidy.',
];

const bar = document.getElementById('loading-bar');
const pct = document.getElementById('loading-percent');
const status = document.getElementById('loading-status');
const tip = document.getElementById('loading-tip');

let tipIndex = Math.floor(Math.random() * TIPS.length);
tip.textContent = TIPS[tipIndex];
const tipTimer = window.setInterval(() => {
  if (!status || status.textContent.includes('UNABLE')) return;
  tipIndex = (tipIndex + 1) % TIPS.length;
  if (tip) {
    tip.style.opacity = '0';
    window.setTimeout(() => {
      tip.textContent = TIPS[tipIndex];
      tip.style.opacity = '1';
    }, 220);
  }
}, 3800);
if (tip) {
  tip.style.transition = 'opacity 0.22s ease';
}

function setProgress(percent, label) {
  const p = Math.max(0, Math.min(100, Math.round(percent)));
  if (bar) bar.style.width = `${p}%`;
  if (pct) pct.textContent = `${p}%`;
  if (label && status) status.textContent = label;
}

async function boot() {
  try {
    // Make sure the display fonts are ready before any canvas textures or HUD
    // graphics are generated with them.
    if (document.fonts && document.fonts.load) {
      try {
        await Promise.all([
          document.fonts.load('italic 900 120px "Barlow Condensed"'),
          document.fonts.load('700 48px "Barlow Condensed"'),
          document.fonts.load('600 24px "Barlow Condensed"'),
          document.fonts.load('600 20px "Inter"'),
        ]);
        await document.fonts.ready;
      } catch (e) {
        /* Font metrics fallback is acceptable. */
      }
    }

    setProgress(2, 'WAKING THE ALPINE VALLEY');
    await nextFrame();
    const game = new Game();
    window.__VELO_GAME__ = game;
    await game.init((p, label) => setProgress(p, label));
    setProgress(100, 'GRID IS SET · LIGHTS OUT SOON');
    await nextFrame();
    await new Promise((r) => window.setTimeout(r, 260));
    game.start();
    window.__VELO__ = game;
    window.clearInterval(tipTimer);
    // Keep the game reachable for tooling and debugging.
    window.__VELO_API__ = {
      startRace: () => game.startCountdown(),
      skipCountdown: () => game.skipCountdown(),
      finish: () => game.forceFinishPlayer(),
      pause: () => game.pauseGame(),
      resume: () => game.resumeGame(),
      menu: () => game.enterMenu(),
      garage: () => game.openGarage(),
      bike: (id) => game.selectBike(id, true),
    };

    const canvas = document.getElementById('game-canvas');
    canvas.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      console.warn('[velocity] WebGL context lost');
    });
  } catch (err) {
    console.error('[velocity] boot failed', err);
    if (bar) bar.style.width = '100%';
    if (bar) bar.style.background = 'linear-gradient(90deg,#ff5b2e,#ff4757)';
    if (pct) pct.textContent = '!';
    if (status) status.textContent = 'UNABLE TO START THE RACE';
    if (tip) {
      tip.style.opacity = '1';
      tip.textContent =
        'This game needs WebGL 2. Try enabling hardware acceleration in your browser, updating your graphics drivers, or opening the page in a recent version of Chrome, Edge or Firefox.';
    }
  }
}

boot();
