import { NativeModule, requireNativeModule } from 'expo';
import { File, Paths } from 'expo-file-system';
import { ImportError, maxBytes, type Incoming } from './library';

declare class Inbox extends NativeModule<{ onDocument: () => void }> {
  deviceInfo(): string;
  logDiagnostic(diagnostic: string): void;
  copyDiagnostic(diagnostic: string): void;
  take(): Promise<Incoming | null>;
  stage(uri: string, name: string): Promise<Incoming>;
}

export const inbox = requireNativeModule<Inbox>('PaftaInbox');

// A cloud provider can block inside openInputStream or read. Return control to
// the UI even if the provider finishes after our staging deadline.
async function withImportDeadline<T extends Incoming | null>(operation: Promise<T>): Promise<T> {
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation.then((file) => {
        if (expired && file?.uri.startsWith(Paths.cache.uri)) {
          try { new File(file.uri).delete(); } catch { /* The cache entry is already gone. */ }
        }
        return file;
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(new Error('provider timeout'));
        }, 45_000);
      }),
    ]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const reason = detail.includes('provider timeout') ? 'timeout' : detail.includes('size') ? 'size' : 'read';
    inbox.logDiagnostic('Dosya sağlayıcısı · ' + reason);
    throw new ImportError(reason === 'timeout' ? 'Dosya okunurken zaman aşımına uğradı.'
      : reason === 'size' ? 'En fazla 30 MB büyüklüğünde dosya açılabilir.' : 'Dosya okunamadı.');
  } finally {
    clearTimeout(timer);
  }
}

export function takeIncomingFile() {
  return withImportDeadline(inbox.take());
}

export function stagePickedFile(file: Incoming) {
  if (file.size !== undefined && file.size > maxBytes) {
    throw new ImportError('En fazla 30 MB büyüklüğünde dosya açılabilir.');
  }
  return withImportDeadline(inbox.stage(file.uri, file.name));
}
