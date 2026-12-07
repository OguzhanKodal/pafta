import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
import createModule from 'pafta-wasm';
import { makeDrawing } from './geometry';

declare const self: {
  paftaWasm: string;
  onmessage: ((event: MessageEvent<{ bytes: ArrayBuffer; format: 'DWG' | 'DXF' }>) => void) | null;
  postMessage(message: unknown): void;
};

self.onmessage = async ({ data: { bytes, format } }) => {
  try {
    const raw = atob(self.paftaWasm);
    const wasmBinary = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) wasmBinary[i] = raw.charCodeAt(i);
    self.paftaWasm = '';
    const parser = LibreDwg.createByWasmInstance(await createModule({ wasmBinary, locateFile: (name) => name }));
    const pointer = parser.dwg_read_data(bytes, Dwg_File_Type[format]);
    if (!pointer) throw new Error('LibreDWG returned no drawing');
    const { database, stats } = (() => {
      try {
        return parser.convertEx(pointer);
      } finally {
        parser.dwg_free(pointer);
      }
    })();
    const header = new TextDecoder().decode(bytes.slice(0, format === 'DWG' ? 6 : 8192));
    const version = header.match(/AC\d{4}/)?.[0] ?? database.header.ACADVER ?? format;
    const drawing = makeDrawing(database, version, stats.unknownEntityCount, stats.invalidMeshCount);
    self.postMessage(drawing);
  } catch (error) {
    console.warn('[Pafta] LibreDWG', error);
    self.postMessage(null);
  }
};
