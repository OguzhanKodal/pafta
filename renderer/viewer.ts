import { emptyBounds, include, union } from './packed';
import { Primitive, failure, loadTimeout, maxDrawingBytes, textAlign, textBaseline } from './protocol';
import type { Bounds, Chunk, Command, Event, Failure, Part, Point, Style, WorkerEvent } from './protocol';

declare global {
  interface Window {
    PaftaBridge?: { postMessage(message: string): void };
    pafta: { command(command: Command): void };
  }
}

const canvas = document.querySelector('canvas')!;
const screen = canvas.getContext('2d', { alpha: false })!;
// Chunks render progressively into `work`; the screen shows it (moved/scaled during gestures) plus overlays.
const workCanvas = document.createElement('canvas');
const work = workCanvas.getContext('2d', { alpha: false })!;
const dark = '#0E0F12';
const paper = '#F3F4F1';
const mint = '#8CE6CA';
type Camera = { x: number; y: number; scale: number };
type Group = { style: number; fill: boolean; path: Path2D };
type Prepared = {
  chunk: Chunk;
  // Chunk-local origin: paths are built relative to it so Path2D's float32 storage stays precise.
  ox: number; oy: number;
  groups?: Group[];
  texts?: number[];
  // First style in the chunk, used for its level-of-detail dot.
  lead: number;
};
const view: Camera = { x: 0, y: 0, scale: 1 };
let width = 1;
let height = 1;
let density = 1;
let topInset = 0;
let bottomInset = 0;
let minScale = 1e-12;
let maxScale = 1e8;
let frame = 0;
let moving = false;
let settle: ReturnType<typeof setTimeout> | undefined;
let light = false;
let loaded = false;
let complete = false;
let touched = false;
let units = 0;
let chunks: Prepared[] = [];
const styles: Style[] = [];
const layerSets: string[][] = [];
const strings: string[][] = [];
const styleBounds: Bounds[] = [];
let styleVisible = new Uint8Array(0);
let drawingBounds = emptyBounds();
let extents: Bounds | undefined;
const layerVisibility = new Map<string, boolean>();
let opened = false;
let measuring = false;
let points: Point[] = [];
// Progressive render job into `work`.
let job: { camera: Camera; light: boolean; list: number[]; next: number; seen: number } | undefined;
let workCamera: Camera | undefined;

function emit(event: Event) {
  window.PaftaBridge?.postMessage(JSON.stringify(event));
  window.dispatchEvent(new CustomEvent('pafta-event', { detail: event }));
}

function refreshVisibility() {
  const sets = layerSets.map((names) => names.every((name) => layerVisibility.get(name) !== false));
  styleVisible = Uint8Array.from(styles, (style) => sets[style.layerSet] ? 1 : 0);
}

function build(prepared: Prepared) {
  const { items, itemBounds, coordinates, ends } = prepared.chunk;
  const strokes = new Map<number, Group>();
  const groups: Group[] = [];
  const texts: number[] = [];
  let pathIndex = 0;
  for (let i = 0; i < items.length / 3; i++) {
    const style = items[i * 3];
    const kind = items[i * 3 + 1] as Primitive;
    const end = items[i * 3 + 2];
    if (kind === Primitive.Text) {
      texts.push(i);
      continue;
    }
    let group: Group | undefined;
    if (kind === Primitive.Fill) {
      // Fills stay separate so even-odd islands of one hatch never cancel another hatch.
      group = { style, fill: true, path: new Path2D() };
      groups.push(group);
    } else {
      group = strokes.get(style);
      if (!group) {
        group = { style, fill: false, path: new Path2D() };
        strokes.set(style, group);
        groups.push(group);
      }
    }
    const dx = itemBounds[i * 4] - prepared.ox;
    const dy = itemBounds[i * 4 + 1] - prepared.oy;
    const path = group.path;
    for (; pathIndex < end; pathIndex++) {
      const from = pathIndex ? ends[pathIndex - 1] : 0;
      const to = ends[pathIndex];
      path.moveTo(coordinates[from] + dx, coordinates[from + 1] + dy);
      for (let k = from + 2; k < to; k += 2) path.lineTo(coordinates[k] + dx, coordinates[k + 1] + dy);
      if (kind !== Primitive.Stroke) path.closePath();
    }
  }
  prepared.groups = groups;
  prepared.texts = texts;
}

function ingest(part: Part) {
  for (const style of part.styles) {
    styles.push(style);
    styleBounds.push(emptyBounds());
  }
  layerSets.push(...part.layerSets);
  strings.push(...part.strings);
  for (const layer of part.layers) {
    if (!layerVisibility.has(layer.name)) layerVisibility.set(layer.name, layer.visible);
  }
  refreshVisibility();
  const start = chunks.length;
  for (const chunk of part.chunks) {
    const { items, itemBounds } = chunk;
    for (let i = 0; i < items.length / 3; i++) {
      const b = styleBounds[items[i * 3]];
      include(b, itemBounds[i * 4], itemBounds[i * 4 + 1]);
      include(b, itemBounds[i * 4 + 2], itemBounds[i * 4 + 3]);
    }
    union(drawingBounds, chunk.bounds);
    chunks.push({ chunk, ox: chunk.bounds[0], oy: chunk.bounds[1], lead: items[0] ?? 0 });
  }
  units = part.units;
  extents ??= part.extents;
  // New chunks join a running or finished job for the current camera.
  if (job && !moving) {
    for (let i = start; i < chunks.length; i++) if (inView(chunks[i], job.camera)) job.list.push(i);
    invalidate();
  }
}

function visibleBounds() {
  const bounds = emptyBounds();
  for (let i = 0; i < styles.length; i++) if (styleVisible[i]) union(bounds, styleBounds[i]);
  return bounds.every(Number.isFinite) ? bounds : drawingBounds.every(Number.isFinite) ? drawingBounds : undefined;
}

function fitCamera(bounds: Bounds, w: number, h: number, top = 0, bottom = 0): Camera {
  const spanX = bounds[2] - bounds[0];
  const spanY = bounds[3] - bounds[1];
  const innerHeight = Math.max(20, h - top - bottom);
  const scale = Math.min(Math.max(10, w - 46) / (spanX || spanY || 1),
    Math.max(10, innerHeight - 42) / (spanY || spanX || 1));
  return { scale, x: w / 2 - (bounds[0] + spanX / 2) * scale,
    y: top + innerHeight / 2 + (bounds[1] + spanY / 2) * scale };
}

function fitBounds() {
  const actual = visibleBounds();
  // While streaming, header extents describe the whole drawing; fall back to what has arrived.
  if (!complete && extents && actual && overlaps(extents, actual)) {
    const merged: Bounds = [...extents];
    union(merged, actual);
    return merged;
  }
  return actual;
}

function overlaps(a: Bounds, b: Bounds) {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

function fit() {
  const bounds = fitBounds();
  if (!bounds) return;
  Object.assign(view, fitCamera(bounds, width, height, topInset, bottomInset));
  minScale = view.scale / 35;
  maxScale = view.scale * 4096;
  restart();
}

function ink(color: string, onLight: boolean) {
  if (/^#(?:000000|ffffff)$/i.test(color)) return onLight ? '#161A1B' : '#E3E8E6';
  // Keep very bright ACI colors legible on paper without discarding their hue.
  if (onLight && (color === '#ffff00' || color === '#00ffff' || color === '#00ff00')) {
    return { '#ffff00': '#8a6800', '#00ffff': '#007d80', '#00ff00': '#147e35' }[color]!;
  }
  return color;
}

function inView(prepared: Prepared, camera: Camera, w = width, h = height) {
  const [x0, y0, x1, y1] = prepared.chunk.bounds;
  const pad = 3 / camera.scale;
  const left = -camera.x / camera.scale - pad;
  const right = (w - camera.x) / camera.scale + pad;
  const top = camera.y / camera.scale + pad;
  const bottom = (camera.y - h) / camera.scale - pad;
  return !(x1 < left || x0 > right || y1 < bottom || y0 > top);
}

/** Draws one chunk with `camera` (CSS pixels) onto `ctx` whose backing store is `ratio` times larger. */
function drawChunk(ctx: CanvasRenderingContext2D, prepared: Prepared, camera: Camera, ratio: number, onLight: boolean) {
  const { chunk } = prepared;
  const s = camera.scale * ratio;
  const span = Math.max(chunk.bounds[2] - chunk.bounds[0], chunk.bounds[3] - chunk.bounds[1]) * camera.scale;
  if (span < 1.2) {
    // Level of detail: a chunk smaller than a pixel becomes a dot.
    if (!styleVisible[prepared.lead]) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = ink(styles[prepared.lead].color, onLight);
    const px = (camera.x + (chunk.bounds[0] + chunk.bounds[2]) / 2 * camera.scale) * ratio;
    const py = (camera.y - (chunk.bounds[1] + chunk.bounds[3]) / 2 * camera.scale) * ratio;
    ctx.fillRect(px - ratio / 2, py - ratio / 2, ratio, ratio);
    return;
  }
  if (!prepared.groups) build(prepared);
  const ex = (camera.x + prepared.ox * camera.scale) * ratio;
  const ey = (camera.y - prepared.oy * camera.scale) * ratio;
  ctx.setTransform(s, 0, 0, -s, ex, ey);
  ctx.lineWidth = 1.15 * ratio / s;
  for (const group of prepared.groups!) {
    if (!styleVisible[group.style]) continue;
    const color = ink(styles[group.style].color, onLight);
    if (group.fill) {
      ctx.fillStyle = color;
      ctx.fill(group.path, 'evenodd');
    } else {
      ctx.strokeStyle = color;
      ctx.stroke(group.path);
    }
  }
  const texts = prepared.texts!;
  if (!texts.length) return;
  const { text, textInfo, itemBounds, items } = chunk;
  ctx.font = '100px sans-serif';
  for (const i of texts) {
    const style = items[i * 3];
    if (!styleVisible[style]) continue;
    const t = items[i * 3 + 2];
    const a = text[t * 6], b = text[t * 6 + 1], c = text[t * 6 + 2], d = text[t * 6 + 3];
    // Skip glyphs shorter than ~4 px on screen.
    if (Math.hypot(c, d) * 100 * camera.scale < 4) continue;
    const mx = itemBounds[i * 4];
    const my = itemBounds[i * 4 + 1];
    const e = (camera.x + mx * camera.scale) * ratio + s * text[t * 6 + 4];
    const f = (camera.y - my * camera.scale) * ratio - s * text[t * 6 + 5];
    ctx.setTransform(s * a, -s * b, s * c, -s * d, e, f);
    const info = textInfo[t * 2];
    ctx.fillStyle = ink(styles[style].color, onLight);
    ctx.textAlign = textAlign[info & 3];
    ctx.textBaseline = textBaseline[info >> 2];
    const lines = strings[textInfo[t * 2 + 1]];
    for (let line = 0; line < lines.length; line++) ctx.fillText(lines[line], 0, line * 125);
  }
}

function clear(ctx: CanvasRenderingContext2D, onLight: boolean) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = onLight ? paper : dark;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

function restart() {
  if (!loaded) return;
  const camera = { ...view };
  const list: number[] = [];
  for (let i = 0; i < chunks.length; i++) if (inView(chunks[i], camera)) list.push(i);
  job = { camera, light, list, next: 0, seen: chunks.length };
  clear(work, light);
  workCamera = camera;
  invalidate();
}

function step() {
  if (!job || job.next >= job.list.length) return false;
  const deadline = performance.now() + 12;
  while (job.next < job.list.length) {
    drawChunk(work, chunks[job.list[job.next++]], job.camera, density, job.light);
    if (performance.now() >= deadline) break;
  }
  return job.next < job.list.length;
}

function present() {
  screen.setTransform(1, 0, 0, 1, 0, 0);
  if (workCamera && !(workCamera.x === view.x && workCamera.y === view.y && workCamera.scale === view.scale)) {
    // Move the last rendering with the gesture; the full-quality pass follows when the gesture settles.
    clear(screen, light);
    const k = view.scale / workCamera.scale;
    screen.drawImage(workCanvas, (view.x - workCamera.x * k) * density, (view.y - workCamera.y * k) * density,
      workCanvas.width * k, workCanvas.height * k);
  } else {
    screen.drawImage(workCanvas, 0, 0);
  }
  if (!points.length) return;
  screen.setTransform(density, 0, 0, density, 0, 0);
  screen.strokeStyle = light ? '#166952' : mint;
  screen.fillStyle = screen.strokeStyle;
  screen.lineWidth = 1.5;
  const pixels = points.map((p) => ({ x: p.x * view.scale + view.x, y: view.y - p.y * view.scale }));
  if (pixels.length === 2) {
    screen.beginPath();
    screen.moveTo(pixels[0].x, pixels[0].y);
    screen.lineTo(pixels[1].x, pixels[1].y);
    screen.stroke();
  }
  for (const p of pixels) {
    screen.beginPath();
    screen.arc(p.x, p.y, 5, 0, Math.PI * 2);
    screen.fill();
  }
}

function draw() {
  frame = 0;
  const more = !moving && step();
  present();
  if (more) invalidate();
}

function invalidate() {
  if (!frame) frame = requestAnimationFrame(draw);
}

function redrawDuringGesture() {
  moving = true;
  touched = true;
  clearTimeout(settle);
  settle = setTimeout(() => {
    moving = false;
    restart();
  }, 140);
  invalidate();
}

function resize() {
  const oldWidth = width;
  const oldHeight = height;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  if (!width || !height) return;
  density = Math.min(devicePixelRatio || 1, 2);
  canvas.width = workCanvas.width = Math.round(width * density);
  canvas.height = workCanvas.height = Math.round(height * density);
  view.x += (width - oldWidth) / 2;
  view.y += (height - oldHeight) / 2;
  restart();
  invalidate();
}
new ResizeObserver(resize).observe(canvas);
resize();

function zoom(center: Point, ratio: number, previous = center) {
  const next = Math.max(minScale, Math.min(maxScale, view.scale * ratio));
  const change = next / view.scale;
  view.x = center.x - (previous.x - view.x) * change;
  view.y = center.y - (previous.y - view.y) * change;
  view.scale = next;
  redrawDuringGesture();
}

const fingers = new Map<number, Point>();
let start: { p: Point; at: number; moved: boolean } | undefined;
let lastTap: { p: Point; at: number } | undefined;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const pixel = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });
canvas.addEventListener('pointerdown', (event) => {
  if (!loaded || fingers.size >= 2) return;
  const p = pixel(event);
  canvas.setPointerCapture(event.pointerId);
  fingers.set(event.pointerId, p);
  start = fingers.size === 1 ? { p, at: performance.now(), moved: false } : undefined;
});
canvas.addEventListener('pointermove', (event) => {
  const previous = fingers.get(event.pointerId);
  if (!previous) return;
  const next = pixel(event);
  fingers.set(event.pointerId, next);
  if (start && distance(start.p, next) > 6) start.moved = true;
  if (fingers.size === 2) {
    const other = [...fingers.entries()].find(([id]) => id !== event.pointerId)![1];
    zoom(middle(other, next), distance(other, next) / Math.max(1, distance(other, previous)), middle(other, previous));
  } else if (!start || start.moved) {
    view.x += next.x - previous.x;
    view.y += next.y - previous.y;
    redrawDuringGesture();
  }
});
canvas.addEventListener('pointerup', (event) => {
  if (!fingers.delete(event.pointerId)) return;
  const p = pixel(event);
  const at = performance.now();
  if (start && !start.moved && at - start.at < 350) {
    if (measuring) {
      if (points.length === 2) points = [];
      points.push({ x: (p.x - view.x) / view.scale, y: (view.y - p.y) / view.scale });
      emit({ type: 'measurement', count: points.length, units,
        distance: points.length === 2 ? distance(points[0], points[1]) : undefined });
      invalidate();
    } else if (lastTap && at - lastTap.at < 310 && distance(lastTap.p, p) < 32) {
      zoom(p, 2);
      lastTap = undefined;
    } else {
      lastTap = { p, at };
    }
  }
  start = undefined;
});
canvas.addEventListener('pointercancel', (event) => { fingers.delete(event.pointerId); start = undefined; });
canvas.addEventListener('wheel', (event) => {
  if (loaded) zoom({ x: event.clientX, y: event.clientY }, Math.exp(-event.deltaY * 0.002));
}, { passive: true });

function preview() {
  const thumb = document.createElement('canvas');
  thumb.width = 144;
  thumb.height = 104;
  const context = thumb.getContext('2d', { alpha: false });
  const bounds = visibleBounds();
  if (!context || !bounds) return '';
  const ratio = 2;
  const w = thumb.width / ratio;
  const h = thumb.height / ratio;
  // Fit against a scaled viewport so the drawing has room in a compact thumbnail.
  const fitted = fitCamera(bounds, w * 4, h * 4);
  const camera = { x: fitted.x / 4, y: fitted.y / 4, scale: fitted.scale / 4 };
  clear(context, false);
  for (const prepared of chunks) if (inView(prepared, camera, w, h)) drawChunk(context, prepared, camera, ratio, false);
  return thumb.toDataURL('image/webp', 0.7);
}

function emptyReason(part: Part): Failure {
  return { type: 'error', reason: part.skipped.DXF_KISMI_OKUMA ? 'corrupt' : part.skipped.GEOMETRI_SINIRI ? 'complex' : 'empty',
    detail: JSON.stringify(part.skipped) };
}

/** Shows the first streamed part. Returns the 'loaded' event, or a failure for an empty drawing. */
function show(part: Part): Event {
  ingest(part);
  if (!chunks.length) return emptyReason(part);
  emit({ type: 'progress', phase: 'draw', version: part.version });
  loaded = true;
  complete = part.done;
  resize();
  fit();
  if (frame) cancelAnimationFrame(frame);
  draw();
  const skipped = Object.values(part.skipped).reduce((sum, n) => sum + n, 0);
  if (skipped) console.info('[Pafta] Atlanan çizim nesneleri', part.skipped);
  return { type: 'loaded', layers: part.layers, skipped: part.skipped, rendered: part.rendered,
    version: part.version, bounds: drawingBounds, thumbnail: part.done ? preview() : '',
    done: part.done, progress: part.progress };
}

/** Adds a later part; on the last one refits (unless the user already moved) and sends the thumbnail. */
function more(part: Part) {
  ingest(part);
  if (!part.done) {
    emit({ type: 'update', layers: part.layers, skipped: part.skipped, done: false, progress: part.progress });
    return;
  }
  complete = true;
  if (!touched) fit();
  emit({ type: 'update', layers: part.layers, skipped: part.skipped, done: true, progress: 1, thumbnail: preview() });
}

function open(message: Extract<Command, { type: 'open' }>) {
  if (opened) return;
  opened = true;
  if (!Number.isSafeInteger(message.size) || message.size <= 0 || message.size > maxDrawingBytes) {
    emit({ type: 'error', reason: 'read', detail: 'Dosya boyutu geçersiz: ' + message.size });
    return;
  }

  let worker: Worker | undefined;
  // pending: before the first drawing is shown (deadline applies); streaming: later parts still arriving.
  let pending = true;
  let streaming = false;
  const timeout = setTimeout(() => fail({ type: 'error', reason: 'timeout',
    detail: 'Çizim için ayrılan süre doldu.' }), loadTimeout(message.size));
  let stall: ReturnType<typeof setTimeout> | undefined;
  function terminate() {
    worker?.terminate();
    worker = undefined;
    window.removeEventListener('unhandledrejection', onRejection);
  }
  function finish(event: Event) {
    if (!pending) return;
    pending = false;
    clearTimeout(timeout);
    clearTimeout(heartbeat);
    if (event.type === 'error') {
      terminate();
      loaded = false;
      chunks = [];
    }
    emit(event);
  }
  /** Ends streaming. With `note`, the drawing stays partial and the reason is recorded as skipped. */
  function end(note?: string) {
    if (!streaming) return;
    streaming = false;
    clearTimeout(stall);
    terminate();
    if (note) {
      complete = true;
      emit({ type: 'update', layers: [], skipped: { [note]: 1 }, done: true, progress: 1, thumbnail: preview() });
    }
  }
  function fail(event: Failure) {
    if (pending) finish(event);
    else {
      console.warn('[Pafta] Akış kesildi', event.detail);
      end('YUKLEME_KESILDI');
    }
  }
  function watchStall() {
    clearTimeout(stall);
    stall = setTimeout(() => end('YUKLEME_KESILDI'), 90_000);
  }
  const onRejection = (event: PromiseRejectionEvent) => {
    event.preventDefault();
    fail(failure(event.reason, 'unknown'));
  };
  window.addEventListener('unhandledrejection', onRejection);
  // Heartbeats are expected during async startup/I/O. Synchronous WASM phases
  // can block the worker event loop and are governed by the hard deadline.
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  function checkHeartbeat() {
    clearTimeout(heartbeat);
    heartbeat = setTimeout(() => fail({ type: 'error', reason: 'timeout',
      detail: 'Çizim işçisi başlatılamadı veya yanıt vermiyor.' }), 12_000);
  }
  function receive(part: Part) {
    if (pending) {
      const event = show(part);
      if (event.type === 'error' || part.done) {
        finish(event);
        terminate();
        return;
      }
      streaming = true;
      watchStall();
      finish(event);
    } else if (streaming) {
      more(part);
      if (part.done) end();
      else watchStall();
    }
  }
  try {
    checkHeartbeat();
    worker = new Worker(new URL('parser.js', location.href));
    let waitingForIO = true;
    worker.onmessage = ({ data }: MessageEvent<WorkerEvent>) => {
      switch (data.type) {
        case 'heartbeat':
          if (waitingForIO) checkHeartbeat();
          break;
        case 'progress':
          waitingForIO = data.phase === 'wasm' || data.phase === 'read';
          if (waitingForIO) checkHeartbeat();
          else clearTimeout(heartbeat);
          if (pending) emit(data);
          break;
        case 'part':
          try {
            receive(data.part);
          } catch (error) {
            fail(failure(error, 'unknown'));
          }
          break;
        case 'error':
          fail(data);
          break;
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      fail(failure(event.message || 'Çizim işçisi durdu.', 'unknown'));
    };
    worker.onmessageerror = () => fail(failure('Çizim işçisinin yanıtı okunamadı.', 'unknown'));
    worker.postMessage({ size: message.size, format: message.format });
  } catch (error) {
    fail(failure(error, 'unknown'));
  }
}

window.pafta = {
  command(message) {
    switch (message.type) {
      case 'open':
        open(message);
        break;
      case 'fit':
        topInset = message.top;
        bottomInset = message.bottom;
        fit();
        break;
      case 'theme':
        light = message.light;
        restart();
        break;
      case 'layer':
        layerVisibility.set(message.name, message.visible);
        refreshVisibility();
        restart();
        break;
      case 'measure':
        measuring = message.enabled;
        points = [];
        invalidate();
        break;
    }
  },
};
emit({ type: 'ready' });
