import { Dwg_Error, LibreDwg } from '@mlightcad/libredwg-web';
import createModule from 'pafta-wasm';
import { drawingBuffers } from './packed';
import { makeDrawing } from './geometry';
import type { Drawing, Layer, Part } from './protocol';
import { installLazyBlocks, installLeanEntities } from './lazy-blocks';
import { failure, type Format, type Phase, type Reason, type WorkerEvent } from './protocol';

declare const self: EventTarget & {
  onmessage: ((event: MessageEvent<{ size: number; format: Format }>) => void) | null;
  postMessage(message: WorkerEvent, transfer?: Transferable[]): void;
};

const supportedDwg = new Set(['AC1012', 'AC1014', 'AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032']);
let finished = false;
let heartbeat: ReturnType<typeof setInterval>;
function stop(message: Extract<WorkerEvent, { type: 'error' }>) {
  if (finished) return;
  finished = true;
  clearInterval(heartbeat);
  self.postMessage(message);
}

// Table rows already sent to the viewer; parts carry only rows appended since.
const sent = { styles: 0, layerSets: 0, strings: 0 };
function send(drawing: Drawing, layers: Layer[], progressed: number, done: boolean) {
  if (finished) return;
  if (done) {
    finished = true;
    clearInterval(heartbeat);
  }
  const part: Part = {
    done, chunks: drawing.chunks, layers, itemCount: drawing.itemCount, progress: progressed,
    styles: drawing.styles.slice(sent.styles),
    layerSets: drawing.layerSets.slice(sent.layerSets).map((set) => set.names),
    strings: drawing.strings.slice(sent.strings),
    extents: drawing.extents, skipped: { ...drawing.skipped }, rendered: { ...drawing.rendered },
    units: drawing.units, version: drawing.version,
  };
  sent.styles = drawing.styles.length;
  sent.layerSets = drawing.layerSets.length;
  sent.strings = drawing.strings.length;
  const buffers = drawingBuffers(drawing);
  drawing.chunks = [];
  self.postMessage({ type: 'part', part }, buffers);
}

self.addEventListener('unhandledrejection', (event) => {
  event.preventDefault();
  stop(failure((event as PromiseRejectionEvent).reason, 'unknown'));
});

function progress(phase: Phase, version?: string) {
  self.postMessage({ type: 'progress', phase, version });
}

type DwgReadResult = { data: number; error: number };
const critical = Dwg_Error.CLASSESNOTFOUND | Dwg_Error.SECTIONNOTFOUND | Dwg_Error.PAGENOTFOUND |
  Dwg_Error.INTERNALERROR | Dwg_Error.INVALIDDWG;

async function readDrawing(module: Awaited<ReturnType<typeof createModule>>, response: Response,
  format: Format, size: number, parsing: () => void) {
  const path = format === 'DWG' ? '/pafta.dwg' : '/pafta.dxf';
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== size) throw new Error('Dosya boyutu değişti.');
  const header = new TextDecoder().decode(bytes.subarray(0, format === 'DWG' ? 6 : 8192));
  const version = header.match(/AC\d{4}/)?.[0] ?? (format === 'DWG' ? header.replace(/[^ -~]/g, '?') : undefined);
  progress('read', version);
  if (format === 'DWG' && (!version || !supportedDwg.has(version))) {
    return { version, error: 'unsupported' as const };
  }
  // MEMFS takes ownership of the response bytes and can serve LibreDWG's file reads directly.
  module.FS.writeFile(path, bytes, { canOwn: true });
  try {
    parsing();
    progress('parse', version);
    const result = (format === 'DWG' ? module.dwg_read_file(path) : module.dxf_read_file(path)) as DwgReadResult;
    return { ...result, version };
  } finally {
    module.FS.unlink(path);
  }
}

self.onmessage = async ({ data: { size, format } }) => {
  self.onmessage = null;
  heartbeat = setInterval(() => self.postMessage({ type: 'heartbeat' }), 1000);
  let fallback: Reason = 'unknown';
  try {
    progress('wasm');
    const module = await createModule({
      locateFile: (name) => new URL(name, location.href).href,
      onAbort: (error) => stop(failure(error, fallback)),
    });
    fallback = 'read';
    progress('read');
    const response = await fetch('./drawing.cad', { cache: 'no-store' });
    if (!response.ok) throw new Error('Dosya okunamadı (HTTP ' + response.status + ').');
    const read = await readDrawing(module, response, format, size, () => { fallback = 'corrupt'; });
    if (read.error === 'unsupported') {
      stop({ type: 'error', reason: 'unsupported', detail: String(read.version ?? 'DWG') });
      return;
    }
    const { data: pointer, error, version } = read;
    // LibreDWG's DXF importer can return usable geometry with error flags.
    const fatal = Dwg_Error.OUTOFMEM | (format === 'DWG' ? critical | Dwg_Error.IOERROR : 0);
    if (!pointer || (error & fatal)) {
      // A partial failed parse may contain incomplete native objects. The worker owns its heap.
      stop({ type: 'error', reason: error & Dwg_Error.OUTOFMEM ? 'memory' : 'corrupt', detail: 'LibreDWG ' + error });
      return;
    }

    fallback = 'corrupt';
    progress('convert', version);
    const objectCount = module.dwg_get_num_objects(pointer);
    if (objectCount > 2_000_000) {
      stop({ type: 'error', reason: 'complex', detail: objectCount + ' DWG/DXF nesnesi' });
      return;
    }
    const parser = LibreDwg.createByWasmInstance(module);
    installLazyBlocks();
    installLeanEntities();
    const { database, stats } = parser.convertEx(pointer);
    const drawingVersion = version ?? database.header.ACADVER ?? format;
    progress('geometry', drawingVersion);
    // This worker owns the entire native heap. Its termination releases the heap in one step.
    // Large drawings stream: the viewer shows the first parts while the rest is still converting.
    const drawing = makeDrawing(database, drawingVersion, stats.unknownEntityCount, stats.invalidMeshCount,
      (partial, layers, progressed) => send(partial, layers(), progressed, false));
    if (format === 'DXF' && error & critical) drawing.skipped.DXF_KISMI_OKUMA = error;
    send(drawing, drawing.layers, 1, true);
  } catch (error) {
    stop(failure(error, fallback));
  }
};
