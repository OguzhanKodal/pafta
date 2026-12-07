import { emptyBounds, union } from './geometry';
import { failure, loadTimeout, maxDrawingBytes } from './protocol';
import type { Bounds, Command, Drawing, Event, Label, Plot, Point, Style, WorkerEvent } from './protocol';

declare global {
  interface Window {
    PaftaBridge?: { postMessage(message: string): void };
    pafta: { command(command: Command): void };
  }
}

const canvas = document.querySelector('canvas')!;
const screen = canvas.getContext('2d', { alpha: false })!;
const dark = '#0E0F12';
const paper = '#F3F4F1';
const mint = '#8CE6CA';
type Cached = Label | (Style & { kind: Plot['kind']; bounds: Bounds; path: Path2D });
type Camera = { x: number; y: number; scale: number };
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
let scene: Drawing | undefined;
let cache: Cached[] = [];
const layerVisibility = new Map<string, boolean>();
let opened = false;
let measuring = false;
let points: Point[] = [];

function emit(event: Event) {
  window.PaftaBridge?.postMessage(JSON.stringify(event));
  window.dispatchEvent(new CustomEvent('pafta-event', { detail: event }));
}

function prep(plot: Plot): Cached {
  const path = new Path2D();
  for (const coordinates of plot.paths) {
    path.moveTo(coordinates[0], coordinates[1]);
    for (let i = 2; i < coordinates.length; i += 2) path.lineTo(coordinates[i], coordinates[i + 1]);
    if (plot.closed) path.closePath();
  }
  return { kind: plot.kind, bounds: plot.bounds, layers: plot.layers, color: plot.color, path };
}

function visible(item: Cached) {
  return item.layers.every((name) => layerVisibility.get(name) !== false);
}

function visibleBounds() {
  const bounds = emptyBounds();
  for (const item of cache) if (visible(item)) union(bounds, item.bounds);
  return bounds.every(Number.isFinite) ? bounds : scene?.bounds;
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

function fit() {
  const bounds = visibleBounds();
  if (!bounds) return;
  Object.assign(view, fitCamera(bounds, width, height, topInset, bottomInset));
  minScale = view.scale / 35;
  maxScale = view.scale * 4096;
  invalidate();
}

function ink(color: string, onLight: boolean) {
  if (/^#(?:000000|ffffff)$/i.test(color)) return onLight ? '#161A1B' : '#E3E8E6';
  // Keep very bright ACI colors legible on paper without discarding their hue.
  if (onLight && (color === '#ffff00' || color === '#00ffff' || color === '#00ff00')) {
    return { '#ffff00': '#8a6800', '#00ffff': '#007d80', '#00ff00': '#147e35' }[color];
  }
  return color;
}

function paint(ctx: CanvasRenderingContext2D, camera: Camera, w: number, h: number, pixelRatio: number,
  onLight: boolean, deadline = Infinity) {
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.fillStyle = onLight ? paper : dark;
  ctx.fillRect(0, 0, w, h);
  const { x, y, scale } = camera;
  ctx.translate(x, y);
  ctx.scale(scale, -scale);
  ctx.lineWidth = 1.15 / scale;
  ctx.lineJoin = 'round';
  const padding = 3;
  const left = (-x - padding) / scale;
  const right = (w - x + padding) / scale;
  const top = (y + padding) / scale;
  const bottom = (y - h - padding) / scale;
  for (let i = 0; i < cache.length; i++) {
    if (deadline !== Infinity && i % 128 === 0 && performance.now() >= deadline) break;
    const item = cache[i];
    const [x0, y0, x1, y1] = item.bounds;
    if (x1 < left || x0 > right || y1 < bottom || y0 > top || !visible(item)) continue;
    const color = ink(item.color, onLight);
    if (item.kind === 'stroke') {
      ctx.strokeStyle = color;
      ctx.stroke(item.path);
    } else if (item.kind === 'fill') {
      ctx.fillStyle = color;
      ctx.fill(item.path, 'evenodd');
    } else if (item.kind === 'text' && item.height * scale >= 2) {
      ctx.save();
      ctx.transform(...item.transform);
      // Keep glyphs upright despite the world-to-canvas Y reflection. Normalize small font sizes.
      ctx.scale(item.height / 100, -item.height / 100);
      ctx.font = '100px sans-serif';
      ctx.fillStyle = color;
      ctx.textAlign = item.align;
      ctx.textBaseline = item.baseline;
      item.lines.forEach((line, index) => ctx.fillText(line, 0, index * 125));
      ctx.restore();
    }
  }
}

function draw() {
  frame = 0;
  paint(screen, view, width, height, density, light, moving && cache.length > 8_000 ? performance.now() + 10 : Infinity);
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

function invalidate() {
  if (!frame) frame = requestAnimationFrame(draw);
}

function redrawDuringGesture() {
  moving = true;
  clearTimeout(settle);
  settle = setTimeout(() => {
    moving = false;
    invalidate();
  }, 120);
  invalidate();
}

function resize() {
  const oldWidth = width;
  const oldHeight = height;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  if (!width || !height) return;
  density = Math.min(devicePixelRatio || 1, cache.length > 8_000 ? 1.5 : 2);
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  view.x += (width - oldWidth) / 2;
  view.y += (height - oldHeight) / 2;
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
  if (!scene || fingers.size >= 2) return;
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
      emit({ type: 'measurement', count: points.length, units: scene?.units,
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
  if (scene) zoom({ x: event.clientX, y: event.clientY }, Math.exp(-event.deltaY * 0.002));
}, { passive: true });

function preview() {
  const thumb = document.createElement('canvas');
  thumb.width = 144;
  thumb.height = 104;
  const context = thumb.getContext('2d');
  const bounds = visibleBounds();
  if (!context || !bounds) return '';
  const ratio = 2;
  const w = thumb.width / ratio;
  const h = thumb.height / ratio;
  // Fit against a scaled viewport so the drawing has room in a compact thumbnail.
  const fitted = fitCamera(bounds, w * 4, h * 4);
  paint(context, { x: fitted.x / 4, y: fitted.y / 4, scale: fitted.scale / 4 }, w, h, ratio, false);
  return thumb.toDataURL('image/webp', 0.7);
}

async function show(drawing: Drawing, pending: () => boolean): Promise<Event> {
  if (!drawing.items.length) {
    return { type: 'error', reason: drawing.skipped.DXF_KISMI_OKUMA ? 'corrupt' : drawing.skipped.GEOMETRI_SINIRI ? 'complex' : 'empty',
      detail: JSON.stringify(drawing.skipped) };
  }
  emit({ type: 'progress', phase: 'draw', version: drawing.version });
  cache = [];
  layerVisibility.clear();
  for (const layer of drawing.layers) layerVisibility.set(layer.name, layer.visible);
  let tick = performance.now();
  for (const item of drawing.items) {
    cache.push(item.kind === 'text' ? item : prep(item));
    if (performance.now() - tick > 9) {
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      if (!pending()) return { type: 'error', reason: 'timeout', detail: 'Canvas hazırlığı' };
      tick = performance.now();
    }
  }
  scene = { ...drawing, items: [] };
  resize();
  fit();
  const skipped = Object.values(drawing.skipped).reduce((sum, n) => sum + n, 0);
  if (skipped) console.info('[Pafta] Atlanan çizim nesneleri', drawing.skipped);
  // Paint the first frame inside the guarded load path.
  if (frame) cancelAnimationFrame(frame);
  draw();
  return { type: 'loaded', layers: drawing.layers, skipped: drawing.skipped, rendered: drawing.rendered,
    version: drawing.version, bounds: drawing.bounds, thumbnail: preview() };
}

function open(message: Extract<Command, { type: 'open' }>) {
  if (opened) return;
  opened = true;
  if (!Number.isSafeInteger(message.size) || message.size <= 0 || message.size > maxDrawingBytes) {
    emit({ type: 'error', reason: 'read', detail: 'Dosya boyutu geçersiz: ' + message.size });
    return;
  }

  let worker: Worker | undefined;
  let pending = true;
  const timeout = setTimeout(() => finish({ type: 'error', reason: 'timeout',
    detail: 'Çizim için ayrılan süre doldu.' }), loadTimeout(message.size));
  function terminate() {
    worker?.terminate();
    worker = undefined;
  }
  function finish(event: Event) {
    if (!pending) return;
    pending = false;
    clearTimeout(timeout);
    clearTimeout(heartbeat);
    terminate();
    window.removeEventListener('unhandledrejection', onRejection);
    if (event.type === 'error') {
      scene = undefined;
      cache = [];
    }
    emit(event);
  }
  const onRejection = (event: PromiseRejectionEvent) => {
    event.preventDefault();
    finish(failure(event.reason, 'unknown'));
  };
  window.addEventListener('unhandledrejection', onRejection);
  // Heartbeats are expected during async startup/I/O. Synchronous WASM phases
  // can block the worker event loop and are governed by the hard deadline.
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  function checkHeartbeat() {
    clearTimeout(heartbeat);
    heartbeat = setTimeout(() => finish({ type: 'error', reason: 'timeout',
      detail: 'Çizim işçisi başlatılamadı veya yanıt vermiyor.' }), 12_000);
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
          emit(data);
          break;
        case 'drawing':
          terminate();
          void show(data.drawing, () => pending).then(finish, (error) => finish(failure(error, 'unknown')));
          break;
        case 'error':
          finish(data);
          break;
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(failure(event.message || 'Çizim işçisi durdu.', 'unknown'));
    };
    worker.onmessageerror = () => finish(failure('Çizim işçisinin yanıtı okunamadı.', 'unknown'));
    worker.postMessage({ size: message.size, format: message.format });
  } catch (error) {
    finish(failure(error, 'unknown'));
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
        invalidate();
        break;
      case 'layer':
        layerVisibility.set(message.name, message.visible);
        invalidate();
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
