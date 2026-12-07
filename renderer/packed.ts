import type { Bounds, Chunk, Drawing, Matrix, Point } from './protocol';
import { Primitive } from './protocol';

export function emptyBounds(): Bounds {
  return [Infinity, Infinity, -Infinity, -Infinity];
}

export function include(bounds: Bounds, x: number, y: number) {
  if (x < bounds[0]) bounds[0] = x;
  if (y < bounds[1]) bounds[1] = y;
  if (x > bounds[2]) bounds[2] = x;
  if (y > bounds[3]) bounds[3] = y;
}

export function union(bounds: Bounds, other: Bounds) {
  include(bounds, other[0], other[1]);
  include(bounds, other[2], other[3]);
}

const chunkSize = 256;

function grow(buffer: Float32Array<ArrayBuffer>, length: number) {
  if (length <= buffer.length) return buffer;
  const next = new Float32Array(Math.max(length, buffer.length * 2));
  next.set(buffer);
  return next;
}

export class GeometryWriter {
  private itemBounds = new Float64Array(chunkSize * 4);
  private items = new Uint32Array(chunkSize * 3);
  private coordinates = new Float32Array(512);
  private ends: number[] = [];
  private text: number[] = [];
  private textInfo: number[] = [];
  private bounds = emptyBounds();
  private scratch = new Float64Array(128);
  private localEnds: number[] = [];
  private coordinateCount = 0;
  private size = 0;
  readonly usedLayers = new Set<string>();
  private readonly stringIds = new Map<string, number>();

  constructor(private readonly drawing: Drawing) {}

  plot(style: number, paths: Point[][], closed: boolean, fill: boolean, [a, b, c, d, e, f]: Matrix) {
    const localEnds = this.localEnds;
    localEnds.length = 0;
    let used = 0;
    let scratch = this.scratch;
    const bounds = emptyBounds();
    for (const path of paths) {
      const capacity = used + path.length * 2;
      if (capacity > scratch.length) {
        const next = new Float64Array(Math.max(capacity, scratch.length * 2));
        next.set(scratch);
        this.scratch = scratch = next;
      }
      let end = used;
      for (const p of path) {
        const x = a * p.x + c * p.y + e;
        const y = b * p.x + d * p.y + f;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        scratch[end++] = x;
        scratch[end++] = y;
      }
      if (end - used < 4) continue;
      for (let i = used; i < end; i += 2) include(bounds, scratch[i], scratch[i + 1]);
      used = end;
      localEnds.push(end);
    }
    if (!used) return 0;
    if (!Number.isFinite(Math.fround(bounds[2] - bounds[0])) || !Number.isFinite(Math.fround(bounds[3] - bounds[1]))) {
      return 0;
    }
    const start = this.coordinateCount;
    const coordinates = this.coordinates = grow(this.coordinates, start + used);
    const [x, y] = bounds;
    for (let i = 0; i < used; i += 2) {
      coordinates[start + i] = scratch[i] - x;
      coordinates[start + i + 1] = scratch[i + 1] - y;
    }
    for (const end of localEnds) this.ends.push(start + end);
    this.coordinateCount += used;
    this.add(style, fill ? Primitive.Fill : closed ? Primitive.ClosedStroke : Primitive.Stroke, this.ends.length, bounds);
    return used / 2;
  }

  label(style: number, content: string, lines: string[], [a, b, c, d, e, f]: Matrix, height: number,
    align: number, baseline: number, bounds: Bounds) {
    const scale = height / 100;
    const transform = [a * scale, b * scale, -c * scale, -d * scale, e - bounds[0], f - bounds[1]];
    if (!transform.every((value) => Number.isFinite(Math.fround(value)))) return;
    let stringId = this.stringIds.get(content);
    if (stringId === undefined) {
      stringId = this.drawing.strings.length;
      this.stringIds.set(content, stringId);
      this.drawing.strings.push(lines);
    }
    const index = this.textInfo.length / 2;
    this.textInfo.push(align | (baseline << 2), stringId);
    this.text.push(...transform);
    this.add(style, Primitive.Text, index, bounds);
  }

  private add(style: number, kind: Primitive, end: number, bounds: Bounds) {
    const i = this.size;
    this.items[i * 3] = style;
    this.items[i * 3 + 1] = kind;
    this.items[i * 3 + 2] = end;
    this.itemBounds.set(bounds, i * 4);
    union(this.bounds, bounds);
    const layerSet = this.drawing.layerSets[this.drawing.styles[style].layerSet];
    if (layerSet.bounds[0] === Infinity) for (const name of layerSet.names) this.usedLayers.add(name);
    union(layerSet.bounds, bounds);
    this.drawing.itemCount++;
    if (++this.size === chunkSize) this.flush();
  }

  private flush() {
    if (!this.size) return;
    const chunk: Chunk = {
      bounds: this.bounds,
      itemBounds: this.size === chunkSize ? this.itemBounds : this.itemBounds.slice(0, this.size * 4),
      items: this.size === chunkSize ? this.items : this.items.slice(0, this.size * 3),
      coordinates: this.coordinates.slice(0, this.coordinateCount),
      ends: Uint32Array.from(this.ends),
      text: Float32Array.from(this.text),
      textInfo: Uint32Array.from(this.textInfo),
    };
    this.drawing.chunks.push(chunk);
    union(this.drawing.bounds, chunk.bounds);
    this.size = this.coordinateCount = 0;
    this.bounds = emptyBounds();
    this.itemBounds = new Float64Array(chunkSize * 4);
    this.items = new Uint32Array(chunkSize * 3);
    this.ends.length = this.text.length = this.textInfo.length = 0;
    // Release the staging buffer for oversized standalone primitives.
    if (this.coordinates.length > 32_768) this.coordinates = new Float32Array(512);
  }

  /** Closes the current (possibly partial) chunk so it can be streamed. */
  flushPending() {
    this.flush();
  }

  finish() {
    this.flush();
    return this.usedLayers;
  }
}

export function drawingBuffers(drawing: Drawing): Transferable[] {
  return drawing.chunks.flatMap((chunk) => [chunk.itemBounds.buffer, chunk.items.buffer,
    chunk.coordinates.buffer, chunk.ends.buffer, chunk.text.buffer, chunk.textInfo.buffer]);
}
