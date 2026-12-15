import * as THREE from 'three';
import { TAU, canvasTexture, lerp, makeCanvas, mulberry32, roundRect, valueNoise } from './utils.js';

const DISPLAY_FONT = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif';
const BODY_FONT = '"Inter", Arial, sans-serif';

function addNoise(ctx, w, h, count, rgba, rng, sizeMin = 0.6, sizeMax = 1.8) {
  for (let i = 0; i < count; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const s = lerp(sizeMin, sizeMax, rng());
    ctx.fillStyle = rgba(rng);
    ctx.fillRect(x, y, s, s);
  }
}

export function createAsphaltTexture(anisotropy = 8) {
  const w = 512;
  const h = 1024;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rng = mulberry32(4917);
  ctx.fillStyle = '#34363a';
  ctx.fillRect(0, 0, w, h);

  // Large-format colour variation.
  for (let i = 0; i < 46; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 40 + rng() * 120;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const light = rng() > 0.5;
    g.addColorStop(0, light ? 'rgba(165,158,146,0.06)' : 'rgba(8,9,12,0.11)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Darker wheel tracks where the peloton rides.
  for (const cx of [w * 0.24, w * 0.76]) {
    const g = ctx.createLinearGradient(cx - 65, 0, cx + 65, 0);
    g.addColorStop(0, 'rgba(8,10,13,0)');
    g.addColorStop(0.5, 'rgba(8,10,13,0.24)');
    g.addColorStop(1, 'rgba(8,10,13,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 65, 0, 130, h);
  }
  // Slightly lighter, polished centre.
  const cg = ctx.createLinearGradient(w * 0.42, 0, w * 0.58, 0);
  cg.addColorStop(0, 'rgba(210,215,225,0)');
  cg.addColorStop(0.5, 'rgba(210,215,225,0.055)');
  cg.addColorStop(1, 'rgba(210,215,225,0)');
  ctx.fillStyle = cg;
  ctx.fillRect(w * 0.42, 0, w * 0.16, h);

  // Aggregate speckle.
  addNoise(ctx, w, h, 22000, (r) => {
    const v = Math.floor(70 + r() * 110);
    return `rgba(${v},${v + 2},${v + 5},${0.12 + r() * 0.28})`;
  }, rng, 0.7, 2.2);
  addNoise(ctx, w, h, 2800, (r) => `rgba(12,13,16,${0.15 + r() * 0.3})`, rng, 1.2, 3.4);
  addNoise(ctx, w, h, 900, (r) => `rgba(205,206,200,${0.10 + r() * 0.22})`, rng, 0.8, 2.0);

  // Fine tar seams and cracks (kept away from the tile edge so they loop cleanly).
  ctx.lineCap = 'round';
  for (let i = 0; i < 12; i++) {
    let x = 30 + rng() * (w - 60);
    let y = 40 + rng() * (h - 80);
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = 5 + Math.floor(rng() * 8);
    for (let s = 0; s < steps; s++) {
      x += (rng() - 0.5) * 36;
      y += 8 + rng() * 22;
      x = Math.max(12, Math.min(w - 12, x));
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(10,11,14,${0.22 + rng() * 0.28})`;
    ctx.lineWidth = 0.8 + rng() * 1.4;
    ctx.stroke();
  }
  for (let i = 0; i < 5; i++) {
    const y = 60 + rng() * (h - 120);
    ctx.strokeStyle = 'rgba(10,11,14,0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y + (rng() - 0.5) * 8);
    ctx.stroke();
  }

  const tex = canvasTexture(c, {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy,
  });
  return tex;
}

export function createGravelTexture(anisotropy = 4) {
  const size = 256;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const rng = mulberry32(8821);
  ctx.fillStyle = '#8b8172';
  ctx.fillRect(0, 0, size, size);
  addNoise(ctx, size, size, 7000, (r) => {
    const v = Math.floor(95 + r() * 120);
    return `rgba(${v + 8},${v + 3},${v - 6},${0.25 + r() * 0.45})`;
  }, rng, 1, 3.2);
  addNoise(ctx, size, size, 1800, (r) => `rgba(45,38,28,${0.15 + r() * 0.3})`, rng, 1, 2.6);
  addNoise(ctx, size, size, 500, (r) => `rgba(225,215,195,${0.2 + r() * 0.3})`, rng, 0.8, 2.2);
  return canvasTexture(c, {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy,
  });
}

export function createGrassTexture(anisotropy = 4) {
  const size = 512;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rng = mulberry32(3301);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * TAU;
      const v = (y / size) * TAU;
      const garden = Math.sin(u * 3 + Math.sin(v * 2) * 1.4);
      const blades = Math.sin(u * 17 + v * 5) * Math.sin(v * 23 - u * 7);
      const n = valueNoise(x * 0.045, y * 0.045);
      const l = 186 + garden * 8 + blades * 12 + n * 24 + (rng() - 0.5) * 20;
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.max(0, Math.min(255, l * 1.0));
      img.data[idx + 1] = Math.max(0, Math.min(255, l * 1.05));
      img.data[idx + 2] = Math.max(0, Math.min(255, l * 0.86));
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Little tufts.
  ctx.lineWidth = 1;
  for (let i = 0; i < 2600; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 2 + rng() * 5;
    const light = rng() > 0.55;
    ctx.strokeStyle = light ? 'rgba(245,250,205,0.20)' : 'rgba(35,50,20,0.22)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 3, y - len);
    ctx.stroke();
  }
  return canvasTexture(c, {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy,
  });
}

export function createWaterNormalMap() {
  const size = 256;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const height = (u, v) => {
    const T = TAU;
    return (
      Math.sin(u * T * 3 + Math.cos(v * T * 2) * 1.2) * 0.5 +
      Math.sin(v * T * 5 - u * T * 2 + 1.2) * 0.3 +
      Math.sin((u + v) * T * 7 + 0.4) * 0.16 +
      Math.sin((u - v) * T * 9 + 2.0) * 0.08
    );
  };
  const e = 1 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const dx = (height(u + e, v) - height(u - e, v)) / (2 * e);
      const dy = (height(u, v + e) - height(u, v - e)) / (2 * e);
      const nx = -dx * 0.06;
      const ny = -dy * 0.06;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      img.data[idx] = (nx / len * 0.5 + 0.5) * 255;
      img.data[idx + 1] = (ny / len * 0.5 + 0.5) * 255;
      img.data[idx + 2] = (nz / len * 0.5 + 0.5) * 255;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(c, {
    linear: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
}

export function createWoodTexture() {
  const w = 256;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rng = mulberry32(6022);
  ctx.fillStyle = '#7b5637';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 32) {
    ctx.fillStyle = `rgba(${30 + rng() * 30},${18 + rng() * 18},${8 + rng() * 10},0.28)`;
    ctx.fillRect(x, 0, 2, h);
    ctx.fillStyle = `rgba(255,225,180,${0.03 + rng() * 0.05})`;
    ctx.fillRect(x + 2, 0, 30, h);
  }
  for (let i = 0; i < 280; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const len = 20 + rng() * 90;
    ctx.strokeStyle = `rgba(${rng() > 0.5 ? '40,24,12' : '225,185,135'},${0.08 + rng() * 0.12})`;
    ctx.lineWidth = 0.6 + rng();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + rng() * 4, y + len * 0.3, x - rng() * 4, y + len * 0.6, x, y + len);
    ctx.stroke();
  }
  return canvasTexture(c, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
}

export function createCheckerTexture(cols = 16, rows = 2) {
  const s = 64;
  const c = makeCanvas(cols * s, rows * s);
  const ctx = c.getContext('2d');
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f4f2ea' : '#101418';
      ctx.fillRect(x * s, y * s, s, s);
    }
  }
  return canvasTexture(c);
}

export function createGantrySignTexture() {
  const w = 2048;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0a0f14';
  ctx.fillRect(0, 0, w, h);

  // Checkered end caps.
  const sq = 32;
  for (const side of [0, 1]) {
    for (let y = 0; y < h / sq; y++) {
      for (let x = 0; x < 3; x++) {
        const px = side === 0 ? x * sq : w - (x + 1) * sq;
        ctx.fillStyle = (x + y) % 2 === 0 ? '#f5f1e6' : '#12171d';
        ctx.fillRect(px, y * sq, sq, sq);
      }
    }
  }

  // Lime slash art.
  ctx.save();
  ctx.transform(1, 0, -0.28, 1, 0, 0);
  ctx.fillStyle = '#d4ff3f';
  ctx.fillRect(150, 32, 64, 210);
  ctx.fillRect(232, 32, 20, 210);
  ctx.restore();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f5f1e6';
  ctx.font = `italic 900 176px ${DISPLAY_FONT}`;
  ctx.fillText('VELOCITY', 290, 126);

  const grad = ctx.createLinearGradient(1180, 0, 1930, 0);
  grad.addColorStop(0, '#d4ff3f');
  grad.addColorStop(1, '#ff5b2e');
  ctx.fillStyle = grad;
  ctx.fillRect(1188, 72, 6, 112);
  ctx.fillStyle = '#f5f1e6';
  ctx.font = `700 50px ${DISPLAY_FONT}`;
  ctx.letterSpacing = '5px';
  ctx.fillText('ALPINE GRAND PRIX', 1220, 108);
  ctx.fillStyle = '#9ba7b2';
  ctx.font = `600 31px ${BODY_FONT}`;
  ctx.letterSpacing = '3px';
  ctx.fillText('START  /  FINISH', 1222, 168);
  ctx.fillStyle = '#d4ff3f';
  ctx.font = `700 29px ${BODY_FONT}`;
  ctx.letterSpacing = '2px';
  ctx.fillText('LAGO DI VELO  ·  1.21 KM', 1222, 214);

  ctx.strokeStyle = 'rgba(212,255,63,0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 12, w - 24, h - 24);
  return canvasTexture(c);
}

export function createAdAtlasTexture(anisotropy = 8) {
  const w = 2048;
  const h = 256;
  const pw = 512;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const panels = [
    {
      bg: '#0b1117',
      accent: '#d4ff3f',
      fg: '#f5f1e6',
      title: 'VELOCITY',
      sub: 'ALPINE GRAND PRIX',
      art: 'chevron',
    },
    {
      bg: '#f1ede2',
      accent: '#ff5b2e',
      fg: '#10161d',
      title: 'APEX',
      sub: 'ENERGY SYSTEMS',
      art: 'stripes',
    },
    {
      bg: '#123a52',
      accent: '#42e8ff',
      fg: '#f5f1e6',
      title: 'LAGO',
      sub: 'ALPINE WATER',
      art: 'wave',
    },
    {
      bg: '#ff5b2e',
      accent: '#0b1117',
      fg: '#0b1117',
      title: 'ALPENWERK',
      sub: 'CARBON ENGINEERING',
      art: 'bars',
    },
  ];

  panels.forEach((p, idx) => {
    const x0 = idx * pw;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, 0, pw, h);
    ctx.clip();
    ctx.fillStyle = p.bg;
    ctx.fillRect(x0, 0, pw, h);

    if (p.art === 'chevron') {
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 22;
      ctx.lineCap = 'square';
      for (let k = 0; k < 4; k++) {
        const x = x0 + 30 + k * 58;
        ctx.globalAlpha = 0.9 - k * 0.18;
        ctx.beginPath();
        ctx.moveTo(x, 42);
        ctx.lineTo(x + 56, 128);
        ctx.lineTo(x, 214);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else if (p.art === 'stripes') {
      ctx.fillStyle = p.accent;
      for (let k = 0; k < 5; k++) {
        ctx.save();
        ctx.transform(1, 0, -0.4, 1, 0, 0);
        ctx.fillRect(x0 + pw - 150 + k * 34, 0, 13, h);
        ctx.restore();
      }
    } else if (p.art === 'wave') {
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 7;
      ctx.globalAlpha = 0.75;
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        for (let xx = x0; xx <= x0 + pw; xx += 10) {
          const yy = 40 + k * 58 + Math.sin((xx - x0) * 0.025 + k * 0.9) * 17;
          if (xx === x0) ctx.moveTo(xx, yy);
          else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = p.accent;
      for (let k = 0; k < 3; k++) ctx.fillRect(x0 + 22 + k * 26, 0, 11, h);
    }

    ctx.fillStyle = p.fg;
    ctx.font = `italic 900 132px ${DISPLAY_FONT}`;
    ctx.letterSpacing = '-1px';
    ctx.fillText(p.title, x0 + pw / 2 + 28, 116);
    ctx.fillStyle = p.accent;
    ctx.font = `700 26px ${BODY_FONT}`;
    ctx.letterSpacing = '4px';
    ctx.fillText(p.sub, x0 + pw / 2 + 28, 203);

    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 4;
    ctx.strokeRect(x0 + 2, 2, pw - 4, h - 4);
    ctx.restore();
  });

  const tex = canvasTexture(c, {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    anisotropy,
  });
  return tex;
}

export function createArchBannerTexture(text, sub, bg = '#0a0f14', accent = '#d4ff3f') {
  const w = 1024;
  const h = 192;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // Checker edges
  const sq = 24;
  for (const side of [0, 1]) {
    for (let y = 0; y < h / sq; y++) {
      for (let x = 0; x < 3; x++) {
        const px = side === 0 ? x * sq : w - (x + 1) * sq;
        ctx.fillStyle = (x + y) % 2 === 0 ? '#f4f2ea' : '#141a20';
        ctx.fillRect(px, y * sq, sq, sq);
      }
    }
  }
  ctx.fillStyle = accent;
  ctx.fillRect(90, 30, 8, h - 60);
  ctx.fillRect(w - 98, 30, 8, h - 60);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent;
  ctx.font = `italic 900 116px ${DISPLAY_FONT}`;
  ctx.fillText(text, w / 2, 86);
  ctx.fillStyle = '#f5f1e6';
  ctx.font = `700 25px ${BODY_FONT}`;
  ctx.letterSpacing = '5px';
  ctx.fillText(sub, w / 2, 158);
  return canvasTexture(c);
}

export function createSignTexture(title, subtitle = '', opts = {}) {
  const w = opts.width || 1024;
  const h = opts.height || 256;
  const bg = opts.bg || '#0a0f14';
  const accent = opts.accent || '#d4ff3f';
  const fg = opts.fg || '#f5f1e6';
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(4, h * 0.022);
  ctx.strokeRect(h * 0.055, h * 0.055, w - h * 0.11, h - h * 0.11);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent;
  ctx.font = `italic 900 ${Math.floor(h * (subtitle ? 0.5 : 0.58))}px ${DISPLAY_FONT}`;
  ctx.fillText(title, w / 2, subtitle ? h * 0.43 : h * 0.5);
  if (subtitle) {
    ctx.fillStyle = fg;
    ctx.font = `600 ${Math.floor(h * 0.15)}px ${BODY_FONT}`;
    ctx.letterSpacing = '4px';
    ctx.fillText(subtitle, w / 2, h * 0.76);
  }
  return canvasTexture(c);
}

export function createFeatherFlagTexture(label, bg, accent, fg = '#f5f1e6') {
  const w = 256;
  const h = 1024;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, bg);
  g.addColorStop(1, '#0a0f14');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w, 0);
  ctx.lineTo(w, 160);
  ctx.lineTo(0, 250);
  ctx.closePath();
  ctx.fill();
  // Diagonal racing stripes.
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = fg;
  ctx.lineWidth = 16;
  for (let k = 0; k < 5; k++) {
    ctx.beginPath();
    ctx.moveTo(-60, 900 + k * 34);
    ctx.lineTo(w + 60, 640 + k * 34);
    ctx.stroke();
  }
  ctx.restore();
  // Vertical text.
  ctx.save();
  ctx.translate(w * 0.7, h * 0.58);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fg;
  ctx.font = `italic 900 150px ${DISPLAY_FONT}`;
  ctx.fillText(label, 0, 0);
  ctx.restore();
  ctx.fillStyle = accent;
  ctx.fillRect(26, 320, 12, 540);
  // Small checkered footer.
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 8; x++) {
      ctx.fillStyle = (x + y) % 2 ? '#f5f1e6' : '#11161c';
      ctx.fillRect(x * 32, h - 64 + y * 32, 32, 32);
    }
  }
  return canvasTexture(c);
}

export function createBibTexture(number, accentCss = '#d4ff3f') {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f5f1e6';
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = accentCss;
  ctx.fillRect(0, 0, s, 42);
  ctx.fillStyle = '#0a0f14';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 21px ${BODY_FONT}`;
  ctx.letterSpacing = '3px';
  ctx.fillStyle = '#f5f1e6';
  ctx.fillText('VELOCITY', s / 2, 23);
  ctx.fillStyle = '#0a0f14';
  ctx.font = `italic 900 168px ${DISPLAY_FONT}`;
  ctx.letterSpacing = '-2px';
  ctx.fillText(String(number), s / 2, 142);
  // Pins in the corners.
  for (const [x, y] of [[22, 66], [234, 66], [22, 226], [234, 226]]) {
    ctx.fillStyle = '#aab2b9';
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, TAU);
    ctx.fill();
  }
  return canvasTexture(c);
}

export function createGridTexture() {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, s, s);
  ctx.strokeStyle = 'rgba(245,243,235,0.92)';
  ctx.lineWidth = 10;
  ctx.lineJoin = 'round';
  // Open-topped grid box.
  ctx.beginPath();
  ctx.moveTo(26, 24);
  ctx.lineTo(26, 230);
  ctx.lineTo(230, 230);
  ctx.lineTo(230, 24);
  ctx.stroke();
  ctx.fillStyle = 'rgba(245,243,235,0.9)';
  ctx.font = `italic 800 58px ${DISPLAY_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GRID', 128, 128);
  return canvasTexture(c);
}

export function createCloudTexture(seed = 7) {
  const w = 512;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rng = mulberry32(seed);
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 26; i++) {
    const x = 70 + rng() * (w - 140);
    const y = 150 - Math.abs(rng() - 0.5) * 120 + rng() * 45;
    const r = 34 + rng() * 64;
    const g = ctx.createRadialGradient(x, y - r * 0.2, r * 0.1, x, y, r);
    g.addColorStop(0, 'rgba(255,248,238,0.82)');
    g.addColorStop(0.55, 'rgba(255,246,233,0.42)');
    g.addColorStop(1, 'rgba(255,246,233,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Flatten the base slightly.
  const base = ctx.createLinearGradient(0, 160, 0, 240);
  base.addColorStop(0, 'rgba(255,245,232,0)');
  base.addColorStop(1, 'rgba(255,245,232,0.25)');
  ctx.fillStyle = base;
  ctx.fillRect(0, 160, w, 80);
  return canvasTexture(c);
}

export function createPuffTexture() {
  const s = 128;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.75, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return canvasTexture(c);
}

export function createGlowTexture() {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,250,235,1)');
  g.addColorStop(0.16, 'rgba(255,235,195,0.85)');
  g.addColorStop(0.42, 'rgba(255,190,120,0.28)');
  g.addColorStop(1, 'rgba(255,160,90,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return canvasTexture(c);
}

export function createMountainSignTexture() {
  const c = makeCanvas(512, 512);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);
  ctx.strokeStyle = '#f5f1e6';
  ctx.fillStyle = '#0a0f14';
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.moveTo(40, 470);
  ctx.lineTo(40, 60);
  ctx.lineTo(230, 300);
  ctx.lineTo(370, 150);
  ctx.lineTo(472, 300);
  ctx.lineTo(472, 470);
  ctx.stroke();
  ctx.restore?.();
  return canvasTexture(c);
}

export function createTentTexture(label, bg, accent) {
  const w = 512;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w, 24);
  ctx.fillRect(0, h - 24, w, 24);
  ctx.fillStyle = accent;
  ctx.font = `italic 900 98px ${DISPLAY_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, h / 2 + 4);
  return canvasTexture(c);
}
