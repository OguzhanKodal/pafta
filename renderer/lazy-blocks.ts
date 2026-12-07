// Pafta patch for LibreDWG's JS converter.
// The stock converter turns every block definition into JS objects up front. Real drawings can hold
// thousands of rarely used blocks (one site plan: 9,478 blocks, ~464k nested entities), which cost
// ~9 s and ~700 MB of JS heap before anything is drawn. Here only *Model_Space and *Paper_Space convert
// eagerly; every other block converts its entities on first access (when an INSERT or DIMENSION reaches
// it). The Dwg_Data pointer must stay alive until geometry is built; free it afterwards.
import { LibreDwgConverter } from 'pafta-libredwg-converter';
import { LibreEntityConverter } from 'pafta-libredwg-entity-converter';

type Library = {
  dwg_entity_block_header_get_block(item: number): { name?: string } | undefined;
  dwg_entity_block_header_get_preview(item: number): Uint8Array | undefined;
};
type Converter = {
  libredwg: Library;
  convertEntities(obj: number, owner: string): unknown[];
  convertOrphanOwnedEntities(data: number, obj: number, owner: string, ownerless: boolean): unknown[];
};
type BlockRecord = { name: string; entities: unknown[] };
type Patched = Converter & {
  convertBlockRecord(this: Converter, item: number, obj: number): BlockRecord;
  paftaLazy?: boolean;
};

const proto = LibreDwgConverter.prototype as unknown as Patched;
// Non-empty so the stock code skips its fallback walk over the block's owned entities.
const placeholder: unknown[] = [null];

function eager(name: string) {
  const upper = name.toUpperCase();
  return upper.startsWith('*MODEL_SPACE') || upper.startsWith('*PAPER_SPACE');
}

// Block previews are never shown; skip their hex conversion while a block record converts.
function withoutPreview<T>(lib: Library, run: () => T) {
  const preview = lib.dwg_entity_block_header_get_preview;
  lib.dwg_entity_block_header_get_preview = () => undefined;
  try {
    return run();
  } finally {
    lib.dwg_entity_block_header_get_preview = preview;
  }
}

export function installLazyBlocks() {
  if (proto.paftaLazy) return;
  proto.paftaLazy = true;
  const original = proto.convertBlockRecord;
  proto.convertBlockRecord = function (item, obj) {
    const lib = this.libredwg;
    const name = lib.dwg_entity_block_header_get_block(item)?.name ?? '';
    if (eager(name)) return withoutPreview(lib, () => original.call(this, item, obj));
    const { convertEntities, convertOrphanOwnedEntities } = this;
    this.convertEntities = () => placeholder;
    this.convertOrphanOwnedEntities = () => [];
    let record: BlockRecord;
    try {
      record = withoutPreview(lib, () => original.call(this, item, obj));
    } finally {
      this.convertEntities = convertEntities;
      this.convertOrphanOwnedEntities = convertOrphanOwnedEntities;
    }
    // Most blocks in real drawings are inserted once (anonymous blocks), so converted entities are not
    // kept by default; a block reached a second time keeps them to avoid converting it again.
    let entities: unknown[] | undefined;
    let reads = 0;
    Object.defineProperty(record, 'entities', {
      enumerable: true,
      configurable: true,
      get: () => {
        if (entities) return entities;
        const converted = withoutPreview(lib, () => original.call(this, item, obj).entities);
        if (++reads > 1) entities = converted;
        return converted;
      },
    });
    return record;
  };
}

type EntityLibrary = {
  dwg_dynapi_entity_data(entity: number, field: string): unknown;
  dwg_ptr_to_point2d_array(pointer: number, size: number): { x: number; y: number }[];
  dwg_ptr_to_double_array(pointer: number, size: number): number[];
  dwg_object_entity_get_color_object(entity: number): { method: number; index: number; rgb: number; name?: string };
  dwg_object_entity_get_handle_object(entity: number): { value: unknown };
  dwg_object_entity_get_invisible(entity: number): number;
};
type EntityConverter = { libredwg: EntityLibrary; getLayerName(entity: number): string; paftaLean?: boolean };

/**
 * The stock common-attribute reader also decodes xdata, owner/dictionary handles, line type, line weight
 * and line-type scale for every entity. Pafta draws none of those, and on large drawings that work is a
 * large share of conversion time. Keep only what geometry.ts reads (plus the handle used for de-duplication).
 */
export function installLeanEntities() {
  const proto = LibreEntityConverter.prototype as unknown as EntityConverter & {
    getCommonAttrs(this: EntityConverter, entity: number): object;
    convertLWPolyline(this: EntityConverter, entity: number, common: object): object;
  };
  if (proto.paftaLean) return;
  proto.paftaLean = true;
  proto.getCommonAttrs = function (entity) {
    const lib = this.libredwg;
    const color = lib.dwg_object_entity_get_color_object(entity);
    const handle = lib.dwg_object_entity_get_handle_object(entity);
    const truecolor = color.method === 0xc2 || ((color.rgb >>> 24) & 0xff) === 0xc2;
    return {
      handle: (handle.value as { toString(radix: number): string }).toString(16).toUpperCase(),
      layer: this.getLayerName(entity),
      color: truecolor ? color.rgb & 0x00ffffff : undefined,
      colorIndex: color.index,
      isVisible: !lib.dwg_object_entity_get_invisible(entity),
    };
  };
  // LWPOLYLINE is usually the most common entity. Read only the fields geometry.ts uses
  // (widths, thickness and constant width are not drawn).
  proto.convertLWPolyline = function (entity, common) {
    const lib = this.libredwg;
    const field = (name: string) => lib.dwg_dynapi_entity_data(entity, name);
    const count = Number(field('num_points')) || 0;
    const points = count ? lib.dwg_ptr_to_point2d_array(field('points') as number, count) : [];
    const bulgeCount = Number(field('num_bulges')) || 0;
    const bulges = bulgeCount ? lib.dwg_ptr_to_double_array(field('bulges') as number, bulgeCount) : [];
    return {
      type: 'LWPOLYLINE',
      ...common,
      numberOfVertices: count,
      flag: field('flag'),
      elevation: field('elevation'),
      extrusionDirection: field('extrusion'),
      vertices: points.map((point, index) => ({ id: index, x: point.x, y: point.y, bulge: bulges[index] ?? 0 })),
    };
  };
}
