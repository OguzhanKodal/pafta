import { NativeModule, requireNativeModule } from 'expo';
import { ImportError, maxBytes, type Incoming } from './library';

declare class Inbox extends NativeModule<{ onDocument: () => void }> {
  take(): Promise<Incoming | null>;
  stage(uri: string, name: string): Promise<Incoming>;
}

export const inbox = requireNativeModule<Inbox>('PaftaInbox');

export async function stagePickedFile(file: Incoming) {
  if (file.size !== undefined && file.size > maxBytes) {
    throw new ImportError('En fazla 30 MB büyüklüğünde dosya açılabilir.');
  }
  try {
    return await inbox.stage(file.uri, file.name);
  } catch (error) {
    if (error instanceof Error && error.message.includes('size')) {
      throw new ImportError('En fazla 30 MB büyüklüğünde dosya açılabilir.');
    }
    throw error;
  }
}
