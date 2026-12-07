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
  | { type: 'begin'; size: number; format: 'DWG' | 'DXF' }
  | { type: 'chunk'; offset: number; data: string }
  | { type: 'fit'; top: number; bottom: number }
  | { type: 'theme'; light: boolean }
  | { type: 'layer'; name: string; visible: boolean }
  | { type: 'measure'; enabled: boolean };
export type Event =
  | { type: 'ready' }
  | { type: 'ack'; offset: number }
  | { type: 'progress'; phase: 'parse' | 'draw' }
  | { type: 'loaded'; layers: Layer[]; rendered: Drawing['rendered']; skipped: Drawing['skipped'];
      bounds: Bounds; version: string; thumbnail: string }
  | { type: 'measurement'; count: number; distance?: number; units?: number }
  | { type: 'error'; reason: 'format' | 'parse' | 'empty' };
