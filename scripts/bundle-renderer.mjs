import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const output = 'renderer/generated';
const native = process.argv[2] ?? 'android/app/src/main/assets/pafta';
const upstream = resolve('node_modules/@mlightcad/libredwg-web/wasm');
const common = { bundle: true, minify: true, target: 'chrome100', platform: 'browser', format: 'iife',
  logLevel: 'warning', write: false };

const [wasm, html, worker, viewer] = await Promise.all([
  readFile(resolve(upstream, 'libredwg-web.wasm')),
  readFile('renderer/index.html'),
  build({
    ...common, entryPoints: ['renderer/parser.ts'], external: ['node:module'],
    // The worker supplies a same-origin URL to Emscripten.
    define: { 'import.meta.url': '""' },
    plugins: [{
      name: 'wasm-glue',
      setup(builder) {
        builder.onResolve({ filter: /^pafta-wasm$/ }, () => ({ path: resolve(upstream, 'libredwg-web.js') }));
        // Use the package's unbundled ESM so LibreDwg and the converter share one module graph;
        // renderer/lazy-blocks.ts patches the converter prototype.
        builder.onResolve({ filter: /^@mlightcad\/libredwg-web$/ }, () => ({ path: resolve(upstream, '../lib/index.js') }));
        builder.onResolve({ filter: /^pafta-libredwg-converter$/ }, () => ({ path: resolve(upstream, '../lib/converter/converter.js') }));
        builder.onResolve({ filter: /^pafta-libredwg-entity-converter$/ }, () => ({ path: resolve(upstream, '../lib/converter/entityConverter.js') }));
      },
    }],
  }),
  build({ ...common, entryPoints: ['renderer/viewer.ts'] }),
]);

const files = {
  'parser.js': worker.outputFiles[0].contents,
  'libredwg-web.wasm': wasm,
  'viewer.js': viewer.outputFiles[0].contents,
  'index.html': html,
};

async function install(folder) {
  await mkdir(folder, { recursive: true });
  for (const [name, data] of Object.entries(files)) {
    const target = join(folder, name);
    const temporary = target + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, data);
    await rename(temporary, target);
  }
}

if (process.argv[2] || await access('android/app').then(() => true, () => false)) await install(native);
await install(output);
