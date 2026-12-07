import { build } from 'esbuild';
import { resolve } from 'node:path';
const upstream = resolve('node_modules/@mlightcad/libredwg-web/wasm');
// Copies the wasm next to the output so the Emscripten glue can find it.
import { copyFile } from 'node:fs/promises';
await copyFile(resolve(upstream, 'libredwg-web.wasm'), 'scripts/libredwg-web.wasm');
await build({ entryPoints: ['scripts/profile-drawing.ts'], bundle: true, platform: 'node', format: 'esm',
  outfile: 'scripts/.profile-drawing.mjs', logLevel: 'error', banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  plugins: [{ name: 'a', setup(b) {
    b.onResolve({ filter: /^@mlightcad\/libredwg-web$/ }, () => ({ path: resolve(upstream, '../lib/index.js') }));
    b.onResolve({ filter: /^pafta-libredwg-converter$/ }, () => ({ path: resolve(upstream, '../lib/converter/converter.js') }));
    b.onResolve({ filter: /^pafta-libredwg-entity-converter$/ }, () => ({ path: resolve(upstream, '../lib/converter/entityConverter.js') }));
  } }], external: ['*.wasm'] });
