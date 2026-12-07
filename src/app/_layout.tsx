import { Stack, router, usePathname } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { inbox, takeIncomingFile } from '../inbox';
import { importDrawing, ImportError } from '../library';
import { usePalette } from '../theme';

export default function Layout() {
  const palette = usePalette();
  const pathname = usePathname();
  const route = useRef(pathname);
  useEffect(() => { route.current = pathname; }, [pathname]);
  const busy = useRef(false);
  const pending = useRef(false);
  const openIncoming = useCallback(async () => {
    pending.current = true;
    if (busy.current) return;
    busy.current = true;
    try {
      while (pending.current) {
        pending.current = false;
        try {
          let file = await takeIncomingFile();
          let showingViewer = route.current === '/viewer';
          while (file) {
            const recent = await importDrawing(file);
            const destination = { pathname: '/viewer' as const, params: { id: recent.id } };
            if (showingViewer) router.setParams(destination.params);
            else router.push(destination);
            showingViewer = true;
            file = await takeIncomingFile();
          }
        } catch (error) {
          const reason = error instanceof ImportError ? error.message
            : 'Paylaşılan dosya okunamadı.';
          Alert.alert('Dosya açılamadı', reason);
        }
      }
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    const subscription = inbox.addListener('onDocument', openIncoming);
    void openIncoming();
    return () => subscription.remove();
  }, [openIncoming]);

  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.page }, animation: 'fade_from_bottom' }} />;
}
