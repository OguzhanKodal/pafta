declare module 'pafta-wasm' {
  type Instance = Parameters<typeof import('@mlightcad/libredwg-web').LibreDwg.createByWasmInstance>[0];
  export default function createModule(options: {
    locateFile: (name: string) => string;
    onAbort: (reason: unknown) => void;
  }): Promise<Instance>;
}

declare module 'pafta-libredwg-converter' {
  export class LibreDwgConverter {}
}

declare module 'pafta-libredwg-entity-converter' {
  export class LibreEntityConverter {}
}
