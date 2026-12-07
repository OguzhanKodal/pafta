declare module 'pafta-wasm' {
  type Instance = Parameters<typeof import('@mlightcad/libredwg-web').LibreDwg.createByWasmInstance>[0];
  export default function createModule(options: {
    locateFile: (name: string) => string;
    wasmBinary: Uint8Array<ArrayBuffer>;
  }): Promise<Instance>;
}
