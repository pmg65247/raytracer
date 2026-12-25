#!/usr/bin/env node
// Renders the README gallery with the real tracer. A headless Chromium opens
// the static site and steps the live WebGL engine sample by sample until each
// preset converges, then saves the canvas as a PNG.
//
// This is a developer tool only; the site itself has no build step.
//
//   npm install
//   npx playwright install chromium
//   npm run render-demos
//
// The README gallery uses the defaults: 1440x900 at 160 samples per pixel.
// Optional: RAYTRACER_SAMPLES=256 npm run render-demos

import http from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'renders');
const VIEWPORT = { width: 1440, height: 900 };
const SAMPLES = Number(process.env.RAYTRACER_SAMPLES || 160);
const BATCH = 4;

const SHOTS = [
  { preset: 'sunset', file: 'sunset-suite.png' },
  { preset: 'museum', file: 'museum-morning.png' },
  { preset: 'nocturne', file: 'neon-nocturne.png' },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function startServer() {
  const server = http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
      const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const file = path.resolve(ROOT, relative);
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
        response.writeHead(403);
        response.end('Forbidden');
        return;
      }
      const body = await readFile(file);
      response.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end('Not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  const server = await startServer();
  const port = server.address().port;
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });

  let failed = false;
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    page.on('pageerror', (error) => console.error('[page error]', error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') console.error('[browser]', message.text());
    });

    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__raytracer && window.__raytracer.ready);

    const fatal = await page.evaluate(() => {
      const node = document.getElementById('fatal');
      return node && !node.hidden ? document.getElementById('fatalDetail').textContent : null;
    });
    if (fatal) throw new Error(`The renderer did not start:\n${fatal}`);

    await mkdir(OUT_DIR, { recursive: true });

    for (const shot of SHOTS) {
      process.stdout.write(`Rendering ${shot.file} (${shot.preset}, ${SAMPLES} spp)\n`);
      const started = Date.now();

      const known = await page.evaluate((preset) => window.__raytracer.setPreset(preset), shot.preset);
      if (!known) throw new Error(`Preset not found: ${shot.preset}`);
      await page.evaluate((samples) => window.__raytracer.setTarget(samples), SAMPLES);

      // Step the tracer directly. This avoids headless browsers throttling
      // requestAnimationFrame, and is much faster than taking screenshots.
      let state = await page.evaluate(() => window.__raytracer.getState());
      let lastLogged = -1;
      while (!state.converged) {
        await page.evaluate((batch) => window.__raytracer.advance(batch), BATCH);
        state = await page.evaluate(() => window.__raytracer.getState());
        const pct = Math.floor((state.samples / SAMPLES) * 25) * 4;
        if (pct !== lastLogged) {
          lastLogged = pct;
          process.stdout.write(`  ${String(Math.min(state.samples, SAMPLES)).padStart(String(SAMPLES).length)} / ${SAMPLES} samples\n`);
        }
      }

      const dataUrl = await page.evaluate(() => window.__raytracer.capturePNG());
      if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) {
        throw new Error('The canvas did not return a PNG image.');
      }

      const outPath = path.join(OUT_DIR, shot.file);
      await writeFile(outPath, Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64'));
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`  saved ${path.relative(ROOT, outPath)} (${state.width}x${state.height}, ${state.samples} spp, ${seconds}s)`);
    }

    console.log('Done.');
  } catch (error) {
    failed = true;
    console.error(`\nDemo render failed: ${error.message}`);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
  if (failed) process.exitCode = 1;
}

main();
