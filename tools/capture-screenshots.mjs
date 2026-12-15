// Captures a full set of screenshots from the running dev/preview server.
// Usage: node tools/capture-screenshots.mjs [quality] [width] [height]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'screenshots');
mkdirSync(out, { recursive: true });
const quality = process.argv[2] || 'high';
const width = Number(process.argv[3] || 1440);
const height = Number(process.argv[4] || 900);
const base = process.env.VELOCITY_URL || 'http://127.0.0.1:5173';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome-stable',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', `--window-size=${width},${height}`, '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const issues = [];
page.on('console', (m) => { if (m.type() === 'error') issues.push(m.text()); });
page.on('pageerror', (e) => issues.push(e.message));
const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) });
await page.goto(`${base}/?quality=${quality}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__VELO__ && window.__VELO__.state === 'menu', null, { timeout: 90000 });
await page.waitForTimeout(1900);
await shot('menu');
await page.click('#btn-garage');
await page.waitForTimeout(1200);
await shot('garage');
await page.click('[data-bike="montis"]');
await page.waitForTimeout(900);
await shot('garage-montis');
await page.click('#btn-garage-race');
await page.waitForTimeout(560);
await shot('countdown');
await page.waitForTimeout(2850);
await page.keyboard.down('w');
await page.keyboard.down('Shift');
await page.waitForTimeout(3700);
await shot('race');
await page.waitForTimeout(1700);
await page.keyboard.down('d');
await page.keyboard.down('Space');
await page.waitForTimeout(360);
await shot('drift');
await page.keyboard.up('Space');
await page.keyboard.up('d');
await page.keyboard.up('Shift');
await page.keyboard.up('w');
await page.waitForTimeout(450);
await page.keyboard.press('c');
await page.waitForTimeout(300);
await page.keyboard.press('c');
await page.waitForTimeout(650);
await shot('cinematic');
await page.keyboard.press('c');
await page.waitForTimeout(350);
await page.keyboard.press('p');
await page.waitForTimeout(550);
await shot('pause');
await page.keyboard.press('p');
await page.waitForTimeout(350);
await page.evaluate(() => window.__VELO_API__.finish());
await page.waitForTimeout(950);
await shot('finish');
await page.waitForTimeout(1900);
await shot('results');
console.log(`captured ${quality} ${width}x${height} -> screenshots/{menu,garage,garage-montis,countdown,race,drift,cinematic,pause,finish,results}.png`);
console.log('state:', await page.evaluate(() => window.__VELO__.state), '| console errors:', issues.length ? issues.join(' | ') : 'none');
await browser.close();
