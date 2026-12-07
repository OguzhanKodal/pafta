import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: process.env.PAFTA_BROWSER ?? 'chrome' });
const folder = 'test-data';
const files = process.argv.slice(2);
const samples = files.length ? files : (await readdir(folder)).filter((name) => /\.(dwg|dxf)$/i.test(name));
assert(samples.length, 'Download the LibreDWG fixtures first.');
const results = [];
let failures = 0;

const context = await browser.newContext({ viewport: { width: 440, height: 675 }, deviceScaleFactor: 2, offline: true });
await mkdir('reports', { recursive: true });
try {
  for (const name of samples) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
    });
    try {
      await page.addInitScript(() => {
        window.paftaReports = [];
        window.addEventListener('pafta-event', (event) => window.paftaReports.push(event.detail));
      });
      await page.goto(pathToFileURL(resolve('renderer/generated/index.html')).href);
      await page.waitForFunction(() => window.paftaReports.some((event) => event.type === 'ready'), undefined, { timeout: 8000 });
      const buffer = await readFile(resolve(folder, name));
      const start = Date.now();
      const send = (command) => page.evaluate((value) => window.pafta.command(value), command);
      await send({ type: 'begin', size: buffer.length, format: name.toLowerCase().endsWith('.dwg') ? 'DWG' : 'DXF' });
      for (let offset = 0; offset < buffer.length; offset += 196608) {
        await send({ type: 'chunk', offset, data: buffer.subarray(offset, offset + 196608).toString('base64') });
      }
      await page.waitForFunction(() => window.paftaReports.some((e) => e.type === 'loaded' || e.type === 'error'), undefined, { timeout: 40_000 });
      const elapsedMs = Date.now() - start;
      const { thumbnail, ...event } = await page.evaluate(() => window.paftaReports.at(-1));
      assert.equal(event.type, 'loaded', JSON.stringify({ event, errors }));
      assert(thumbnail.startsWith('data:image/'));
      await page.screenshot({ path: 'reports/chrome-' + name.replace('.', '-') + '.png' });
      const painted = await page.evaluate(() => {
        const canvas = document.querySelector('canvas');
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] !== 14 || pixels[i + 1] !== 15 || pixels[i + 2] !== 18) count++;
        }
        return count;
      });
      assert(painted > 80, 'The canvas must contain drawing pixels, found ' + painted);
      results.push({ name, bytes: buffer.length, elapsedMs, painted, ...event });
      console.log(name, event.version, painted + ' drawing pixels', elapsedMs + ' ms');
      if (name === samples[0]) {
        const count = () => page.evaluate(() => window.paftaReports.filter((e) => e.type === 'measurement').length);
        await send({ type: 'theme', light: true });
        await send({ type: 'measure', enabled: true });
        await page.mouse.click(200, 300);
        await page.mouse.click(280, 365);
        assert.equal(await count(), 2);
        assert(await page.evaluate(() => window.paftaReports.at(-1).distance > 0));
        await page.screenshot({ path: 'reports/chrome-light-measure.png' });
      }
    } catch (error) {
      failures++;
      results.push({ name, error: String(error), browserMessages: errors });
      console.error(name, String(error), errors);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await writeFile('reports/renderer-results.json', JSON.stringify(results, null, 2) + '\n');
}
process.exitCode = failures ? 1 : 0;
