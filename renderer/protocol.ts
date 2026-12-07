export type Point = { x: number; y: number };
export type Matrix = [number, number, number, number, number, number];
export type Bounds = [number, number, number, number];
export type Layer = { name: string; color: string; visible: boolean };
export type Style = { layers: string[]; color: string };
export type Plot = Style & { kind: 'stroke' | 'fill'; paths: number[][]; closed: boolean; bounds: Bounds };
export type Label = Style & {
  kind: 'text'; lines: string[]; transform: Matrix; height: number; width: number;
  align: 'left' | 'center' | 'right'; baseline: 'top' | 'middle' | 'bottom' | 'alphabetic'; bounds: Bounds;
};
export type Drawing = {
  items: (Plot | Label)[]; layers: Layer[]; skipped: Record<string, number>;
  rendered: Record<string, number>; bounds: Bounds; units: number; version: string;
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
      bounds: Bounds; version: string; thumbnail: string }
  | { type: 'measurement'; count: number; distance?: number; units?: number }
  | Failure;

export type Format = 'DWG' | 'DXF';
export type Phase = 'start' | 'read' | 'wasm' | 'parse' | 'convert' | 'geometry' | 'draw';
export type Reason = 'unsupported' | 'corrupt' | 'memory' | 'timeout' | 'renderer' | 'read' | 'empty' | 'complex' | 'unknown';
export type Progress = { type: 'progress'; phase: Phase; version?: string };
export type Failure = { type: 'error'; reason: Reason; detail: string };
export type WorkerEvent = Progress | Failure | { type: 'heartbeat' } | { type: 'drawing'; drawing: Drawing };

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
