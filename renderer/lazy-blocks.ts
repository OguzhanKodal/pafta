// Pafta patch for LibreDWG's JS converter.
// The stock converter turns every block definition into JS objects up front. Real drawings can hold
// thousands of rarely used blocks (one site plan: 9,478 blocks, ~464k nested entities), which cost
// ~9 s and ~700 MB of JS heap before anything is drawn. Here only *Model_Space and *Paper_Space convert
// eagerly; every other block converts its entities on first access (when an INSERT or DIMENSION reaches
// it). The Dwg_Data pointer must stay alive until geometry is built; free it afterwards.
import { LibreDwgConverter } from 'pafta-libredwg-converter';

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
    let entities: unknown[] | undefined;
    Object.defineProperty(record, 'entities', {
      enumerable: true,
      configurable: true,
      get: () => (entities ??= withoutPreview(lib, () => original.call(this, item, obj).entities)),
    });
    return record;
  };
}
