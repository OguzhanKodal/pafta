export type Point = { x: number; y: number };
export type Matrix = [number, number, number, number, number, number];
export type Bounds = [number, number, number, number];
export type Layer = { name: string; color: string; visible: boolean };
export type Style = { layerSet: number; color: string };
export const textAlign = ['left', 'center', 'right'] as const;
export const textBaseline = ['alphabetic', 'bottom', 'middle', 'top'] as const;
export const enum Primitive {
  Stroke,
  ClosedStroke,
  Fill,
  Text,
}
export type Chunk = {
  bounds: Bounds;
  itemBounds: Float64Array;
  // Three words per item: style, kind, end path index (or text index).
  items: Uint32Array;
  // One exclusive coordinate end per subpath.
  ends: Uint32Array;
  // Coordinates are relative to the minimum corner of each item's world bounds.
  coordinates: Float32Array;
  // Six affine coefficients per label, then style flags and a string table index.
  text: Float32Array;
  textInfo: Uint32Array;
};
export type Drawing = {
  chunks: Chunk[]; itemCount: number; layers: Layer[]; skipped: Record<string, number>;
  layerSets: { names: string[]; bounds: Bounds }[]; styles: Style[]; strings: string[][];
  rendered: Record<string, number>; bounds: Bounds; units: number; version: string; extents?: Bounds;
};
/**
 * Geometry streamed from the worker. Tables (styles, layerSets, strings) carry only entries appended
 * since the previous part; chunks reference indices into the accumulated tables.
 */
export type Part = {
  done: boolean;
  chunks: Chunk[];
  styles: Style[];
  layerSets: string[][];
  strings: string[][];
  layers: Layer[];
  itemCount: number;
  // Planned drawing extents for the first fit (header EXTMIN/EXTMAX when plausible), else undefined.
  extents?: Bounds;
  // Fraction of model-space entities processed, 0..1.
  progress: number;
  skipped: Record<string, number>;
  rendered: Record<string, number>;
  units: number;
  version: string;
};
export type Command =
  | { type: 'open'; size: number; format: Format }
  | { type: 'fit'; top: number; bottom: number }
  | { type: 'theme'; light: boolean }
  | { type: 'layer'; name: string; visible: boolean }
  | { type: 'measure'; enabled: boolean };
export type Event =
  | { type: 'ready' }
  | Progress
  | { type: 'loaded'; layers: Layer[]; rendered: Drawing['rendered']; skipped: Drawing['skipped'];
      bounds: Bounds; version: string; thumbnail: string; done: boolean; progress: number }
  // Sent while the rest of a large drawing streams in after 'loaded', and once more when it is complete.
  | { type: 'update'; layers: Layer[]; skipped: Drawing['skipped']; done: boolean; progress: number; thumbnail?: string }
  | { type: 'measurement'; count: number; distance?: number; units?: number }
  | Failure;

export type Format = 'DWG' | 'DXF';
export type Phase = 'start' | 'read' | 'wasm' | 'parse' | 'convert' | 'geometry' | 'draw';
export type Reason = 'unsupported' | 'corrupt' | 'memory' | 'timeout' | 'renderer' | 'read' | 'empty' | 'complex' | 'unknown';
export type Progress = { type: 'progress'; phase: Phase; version?: string };
export type Failure = { type: 'error'; reason: Reason; detail: string };
export type WorkerEvent = Progress | Failure | { type: 'heartbeat' } | { type: 'part'; part: Part };

export const maxDrawingBytes = 30 * 1024 * 1024;

export function loadTimeout(size: number) {
  const mib = Math.min(maxDrawingBytes, Math.max(0, size)) / (1024 * 1024);
  return Math.ceil(20_000 + mib * 2_000);
}

export function failure(error: unknown, fallback: Reason): Failure {
  const detail = error instanceof Error ? error.message : String(error);
  const memory = /out of (?:wasm |bounds )?memory|allocation failed|cannot (?:enlarge|allocate)|memory (?:allocation|limit)|array buffer allocation|js heap/i;
  return { type: 'error', reason: memory.test(detail) ? 'memory' : fallback, detail };
}
