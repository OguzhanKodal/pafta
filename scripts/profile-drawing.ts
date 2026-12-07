// @ts-nocheck -- Node-only profiling helper; run `node scripts/build-profiler.mjs && node scripts/.profile-drawing.mjs <file.dwg> [--stock]`.
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
import { readFileSync } from 'node:fs';
import { makeDrawing } from '../renderer/geometry';
import { installLazyBlocks } from '../renderer/lazy-blocks';
const mem = () => Math.round(process.memoryUsage().rss / 1048576) + 'MB rss, heap ' + Math.round(process.memoryUsage().heapUsed / 1048576);
const t = () => performance.now();
(async () => {
  const bytes = readFileSync(process.argv[2]);
  let a = t();
  const lib = await LibreDwg.create();
  console.log('wasm', Math.round(t() - a), mem());
  a = t(); const ptr = lib.dwg_read_data(bytes, Dwg_File_Type.DWG); console.log('read', Math.round(t() - a), mem());
  if (!process.argv.includes('--stock')) installLazyBlocks();
  a = t(); const { database, stats } = lib.convertEx(ptr); console.log('convert', Math.round(t() - a), mem());
  const types: Record<string, number> = {};
  for (const e of database.entities) types[e.type] = (types[e.type] ?? 0) + 1;
  console.log('model entities', database.entities.length, JSON.stringify(types));
  console.log('blocks', database.tables.BLOCK_RECORD.entries.length, 'layers', database.tables.LAYER.entries.length);
  console.log('paperspace', database.entities.filter((e: any) => e.isInPaperSpace).length);
  a = t(); const d = makeDrawing(database, 'x', stats.unknownEntityCount, stats.invalidMeshCount); console.log('geometry', Math.round(t() - a), mem());
  let pts = 0; for (const it of d.items) if ('paths' in it) for (const p of it.paths) pts += p.length / 2;
  lib.dwg_free(ptr);
  console.log('items', d.items.length, 'points', pts, 'skipped', JSON.stringify(d.skipped), 'rendered', JSON.stringify(d.rendered));
  a = t(); const s = JSON.stringify(d).length; console.log('json MB', Math.round(s / 1048576), Math.round(t() - a));
})();
