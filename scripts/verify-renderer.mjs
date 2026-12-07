import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const baseline = args.includes('--baseline');
const smoke = args.includes('--smoke');
const isolated = baseline || args.includes('--isolated');
const fault = args.find((arg) => arg.startsWith('--fault='))?.split('=')[1];
const assets = baseline ? 'renderer/baseline' : 'renderer/generated';
const files = args.filter((arg) => !arg.startsWith('--'));
const types = {
  'index.html': 'text/html',
  'viewer.js': 'text/javascript',
  'parser.js': 'text/javascript',
  'libredwg-web.wasm': 'application/wasm',
  'drawing.cad': 'application/octet-stream',
};
let drawing;
const server = createServer(async (request, response) => {
  const name = request.url?.slice(1);
  if (!Object.hasOwn(types, name)) {
    response.writeHead(404).end();
    return;
  }
  if (fault === 'wasm' && name === 'libredwg-web.wasm') {
    response.writeHead(404).end();
    return;
  }
  if (fault === 'memory' && name === 'parser.js') {
    response.writeHead(200, { 'Content-Type': types[name] }).end(
      "onmessage = () => { throw new RangeError('WebAssembly.Memory(): Out of memory'); };",
    );
    return;
  }
  if (fault === 'timeout' && name === 'parser.js') {
    response.writeHead(200, { 'Content-Type': types[name] }).end(
      "onmessage = () => { postMessage({ type: 'progress', phase: 'parse' }); while (true) {} };",
    );
    return;
  }
  const path = name === 'drawing.cad' ? drawing : join(assets, name);
  try {
    const info = await stat(path);
    response.writeHead(200, { 'Content-Type': types[name], 'Content-Length': info.size, 'Cache-Control': 'no-store' });
    createReadStream(path).on('error', () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const ps = promisify(execFile);
const round = (n) => Math.round(n * 10) / 10;

async function measure(browser, result, stop) {
  const cdp = await browser.newBrowserCDPSession();
  try {
    while (!stop()) {
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      const pids = processInfo.filter((process) => process.type === 'renderer').map(({ id }) => id);
      if (pids.length) {
        const { stdout } = await ps('ps', ['-o', 'rss=', '-p', pids.join(',')]).catch(() => ({ stdout: '' }));
        const rss = stdout.trim().split(/\s+/).reduce((sum, row) => sum + Number(row), 0);
        result.peakRendererMiB = Math.max(result.peakRendererMiB ?? 0, round(rss / 1024));
      }
      await delay(35);
    }
  } finally {
    await cdp.detach();
  }
}

const samples = files.length ? files.map((name) => name.startsWith('test-data/') ? name : join('test-data', name))
  : (await readdir('test-data', { recursive: true })).filter((name) => /\.(dwg|dxf)$/i.test(name))
    .filter((name) => !(name.startsWith('example_') && /\.dwg$/i.test(name)))
    .filter((name) => !name.startsWith('libredwg/') || /\.dwg$/i.test(name))
    .sort().map((name) => join('test-data', name));
const results = [];
const launch = () => chromium.launch({
  channel: process.env.PAFTA_BROWSER ?? 'chrome',
  args: ['--disable-features=SpareRendererForSitePerProcess', '--enable-precise-memory-info'],
});
let shared;
try {
  assert(samples.length, 'Download the LibreDWG fixtures first.');
  if (!isolated) shared = await launch();
  for (const name of samples) {
    drawing = name;
    const browser = shared ?? await launch();
    const bytes = (await stat(name)).size;
    const format = /\.dwg$/i.test(name) ? 'DWG' : 'DXF';
    const result = { file: relative('test-data', name), bytes };
    let finished = false;
    const measuring = measure(browser, result, () => finished).catch((error) => {
      result.measurementError = String(error);
    });
    let page;
    try {
      page = await browser.newPage({ viewport: { width: 440, height: 675 }, deviceScaleFactor: 2 });
      await page.route('**/*', (route) => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        window.paftaReports = [];
        window.addEventListener('pafta-event', ({ detail }) => {
          window.paftaReports.push({ ...detail, at: performance.now() });
        });
      });
      await page.goto(origin + '/index.html', { timeout: 10_000 });
      await page.waitForFunction(() => window.paftaReports.some((event) => event.type === 'ready'), undefined, { timeout: 8000 });
      if (isolated) {
        // Let the renderer sampler run once after readiness, before sending file bytes.
        await delay(85);
        result.readyRendererMiB = result.peakRendererMiB;
      }
      const start = await page.evaluate(() => performance.now());
      const send = (command) => page.evaluate((value) => window.pafta.command(value), command);
      if (baseline) {
        const buffer = await readFile(name);
        await send({ type: 'begin', size: bytes, format });
        for (let offset = 0; offset < bytes; offset += 196608) {
          await send({ type: 'chunk', offset, data: buffer.subarray(offset, offset + 196608).toString('base64') });
        }
      } else {
        await send({ type: 'open', size: bytes, format });
      }
      await page.waitForFunction(() => window.paftaReports.some((e) => e.type === 'loaded' || e.type === 'error'),
        undefined, { timeout: baseline ? 90_000 : 25_000 + Math.min(30, bytes / 1048576) * 2000 });
      // Large drawings stream: 'loaded' arrives with the first part, then 'update' events until done.
      await page.waitForFunction(() => window.paftaReports.some((e) => e.type === 'error' ||
        (e.type === 'loaded' && e.done) || (e.type === 'update' && e.done)), undefined, { timeout: 180_000 });
      // Let the progressive renderer finish its frames.
      await delay(400);
      const events = await page.evaluate(() => window.paftaReports.map(({ thumbnail, layers, ...event }) => ({
        ...event, thumbnail: !!thumbnail?.startsWith('data:image/'),
      })));
      const phases = events.filter((event) => event.type === 'progress');
      const first = events.find((event) => event.type === 'loaded' || event.type === 'error');
      const last = events.findLast((event) => event.type === 'update' && event.done);
      const outcome = first.type === 'loaded' && last
        ? { ...first, skipped: { ...first.skipped, ...last.skipped }, at: last.at, thumbnail: last.thumbnail } : first;
      const parse = phases.find((event) => event.phase === 'parse');
      const afterParse = phases.find((event) => event.phase === 'convert');
      Object.assign(result, {
        status: outcome.type === 'loaded' ? 'ok' : outcome.reason,
        firstMs: Math.round(first.at - start),
        elapsedMs: Math.round(outcome.at - start),
        parseMs: parse ? Math.round((afterParse?.at ?? outcome.at) - parse.at) : null,
        phase: phases.at(-1)?.phase ?? 'start',
        version: outcome.version ?? [...phases].reverse().find((event) => event.version)?.version,
        detail: outcome.detail,
        limited: !!(outcome.skipped?.GEOMETRI_SINIRI || outcome.skipped?.DXF_KISMI_OKUMA || outcome.skipped?.YUKLEME_KESILDI),
      });
      if (fault) assert.equal(result.status, fault === 'wasm' ? 'unknown' : fault);
      if (smoke) {
        assert.equal(result.status, 'ok', JSON.stringify({ result, errors }));
        assert(outcome.thumbnail);
        await page.screenshot({ path: 'reports/smoke-' + basename(name) + '.png' });
        assert(await page.evaluate(() => {
          const canvas = document.querySelector('canvas');
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let count = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] !== 14 || pixels[i + 1] !== 15 || pixels[i + 2] !== 18) count++;
          }
          return count > 80;
        }));
        await send({ type: 'theme', light: true });
        await send({ type: 'measure', enabled: true });
        await page.mouse.click(200, 300);
        await page.mouse.click(280, 365);
        assert(await page.evaluate(() => window.paftaReports.at(-1).distance > 0));
      }
    } catch (error) {
      result.status = 'harness failure';
      result.detail = String(error);
      process.exitCode = 1;
    } finally {
      finished = true;
      await measuring;
      await page?.close();
      if (!shared) await browser.close();
    }
    results.push(result);
    console.log(JSON.stringify(result));
  }
} finally {
  await shared?.close();
  server.close();
  const kind = fault ? 'fault-' + fault : baseline ? 'baseline' : smoke ? 'smoke' : isolated ? 'memory' : files.length ? 'subset' : 'corpus';
  await writeFile('reports/stability-' + kind + '.json', JSON.stringify(results, null, 2) + '\n');
}
