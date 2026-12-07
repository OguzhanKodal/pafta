import { Directory, File, Paths } from 'expo-file-system';

import { maxDrawingBytes } from '../renderer/protocol';

export const maxBytes = maxDrawingBytes;
const root = new Directory(Paths.document, 'pafta');
export type Recent = { id: string; name: string; size: number; opened: number; format: 'DWG' | 'DXF'; version?: string };
export type Incoming = { uri: string; name: string; size?: number };
export class ImportError extends Error {}

const entry = (id: string) => new Directory(root, id);
const meta = (id: string) => new File(entry(id), 'drawing.json');
const validId = (id: string) => /^[a-z0-9-]+$/.test(id);
export const drawingFile = (id: string) => new File(entry(id), 'drawing.cad');

export function thumbnail(id: string) {
  const image = new File(entry(id), 'preview.webp');
  return image.exists ? image.uri : undefined;
}

export function saveThumbnail(id: string, data: string) {
  if (!data.startsWith('data:image/webp;base64,') || data.length > 240_000) return;
  new File(entry(id), 'preview.webp').write(data.slice(data.indexOf(',') + 1), { encoding: 'base64' });
}

export async function getRecent(id: string): Promise<Recent | undefined> {
  if (!validId(id)) return;
  try {
    const value: Recent = JSON.parse(await meta(id).text());
    const file = drawingFile(id);
    if (value.id === id && typeof value.name === 'string' && typeof value.opened === 'number' &&
        (value.format === 'DWG' || value.format === 'DXF') && file.exists) {
      return { ...value, size: file.size };
    }
  } catch {
    // A partially imported or removed file has no visible recent entry.
  }
}

export async function listRecents() {
  if (!root.exists) return [];
  const entries = await Promise.all(root.list().filter((file) => file instanceof Directory).map((dir) => getRecent(dir.name)));
  return entries.filter((value) => value !== undefined).sort((a, b) => b.opened - a.opened);
}

export function touchRecent(recent: Recent) {
  meta(recent.id).write(JSON.stringify({ ...recent, opened: Date.now() }));
}

export function removeRecent(id: string) {
  if (validId(id) && entry(id).exists) entry(id).delete();
}

export async function importDrawing(input: Incoming): Promise<Recent> {
  const source = new File(input.uri);
  const suppliedType = input.name.match(/\.(dwg|dxf)$/i)?.[1].toUpperCase();
  try {
    const size = source.size || input.size || 0;
    if (size <= 0) throw new ImportError('Dosya boş veya okunamıyor.');
    if (size > maxBytes) throw new ImportError('En fazla 30 MB büyüklüğünde dosya açılabilir.');
    const handle = source.open();
    const signature = await (async () => {
      try {
        const bytes = await handle.readBytes(4096);
        return String.fromCharCode(...bytes).replace(/^\xEF\xBB\xBF/, '');
      } finally {
        handle.close();
      }
    })();
    const version = (signature.match(/^(?:AC\d{4}|AC1\.\d\d|AC[2-9]\.\d)/) ?? signature.match(/\bAC\d{4}\b/))?.[0];
    const format = /^(?:AC\d{4}|AC1\.\d\d|AC[2-9]\.\d)/.test(signature) ? 'DWG'
      : /^AutoCAD Binary DXF\r\n\x1A/.test(signature) ||
        /(?:^|[\r\n])\s*0\s*[\r\n]+\s*(SECTION|EOF)\s*(?:[\r\n]|$)/i.test(signature) ? 'DXF' : undefined;
    if (!format || (suppliedType && suppliedType !== format)) {
      throw new ImportError('Geçerli bir DWG veya DXF çizimi seçin.');
    }
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    const dir = entry(id);
    dir.create({ intermediates: true });
    const name = input.name.trim().slice(0, 200) || 'Çizim.' + format.toLowerCase();
    const recent: Recent = { id, name, size, opened: Date.now(), format, version };
    try {
      await source.copy(drawingFile(id));
      meta(id).write(JSON.stringify(recent));
      return recent;
    } catch (error) {
      dir.delete();
      throw error;
    }
  } finally {
    if (input.uri.startsWith(Paths.cache.uri) && source.exists) source.delete();
  }
}

export function sizeLabel(size: number) {
  const value = size >= 1024 * 1024 ? size / (1024 * 1024) : size / 1024;
  return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(value) +
    (size >= 1024 * 1024 ? ' MB' : ' KB');
}
