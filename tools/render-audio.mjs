// One-off build tool: renders the two original soundtrack loops in headless
// Chrome and writes Ogg Vorbis + MP3 assets into public/audio.
// Usage: node tools/render-audio.mjs
import { chromium } from 'playwright-core';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'audio');
const tmpDir = join(root, 'tools', '.audio-tmp');
mkdirSync(outDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });
const url = process.env.VELOCITY_URL || 'http://127.0.0.1:5173';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome-stable',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
page.on('console', (m) => console.log('[page]', m.text()));
await page.goto(`${url}/tools/render-audio.html`, { waitUntil: 'load' });
await page.waitForFunction(() => window.rendererReady === true, null, { timeout: 30000 });
for (const kind of ['menu', 'race']) {
  const t0 = Date.now();
  const res = await page.evaluate((k) => window.renderTrack(k), kind);
  console.log(`${kind}: rendered ${res.duration.toFixed(2)}s in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const wavPath = join(tmpDir, `${kind}.wav`);
  writeFileSync(wavPath, Buffer.from(res.wav, 'base64'));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wavPath, '-codec:a', 'libvorbis', '-q:a', '6', join(outDir, `${kind}.ogg`)]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', '192k', join(outDir, `${kind}.mp3`)]);
}
rmSync(tmpDir, { recursive: true, force: true });
await browser.close();
console.log('Soundtrack assets written to', outDir);
