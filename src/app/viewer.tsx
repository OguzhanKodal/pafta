import { MaterialCommunityIcons } from '@expo/vector-icons';
import { EncodingType, readAsStringAsync } from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';
import type { Command, Event, Layer } from '../../renderer/protocol';
import { drawingFile, getRecent, saveThumbnail, type Recent } from '../library';
import { canvasDark, canvasLight, mint, usePalette } from '../theme';
import { IconButton, Sheet } from '../ui';

const page = 'file:///android_asset/pafta/index.html';
const step = 192 * 1024;
const units: Record<number, string> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm',
  7: 'km', 8: 'µin', 9: 'mil', 10: 'yd', 11: 'Å', 12: 'nm', 13: 'µm', 14: 'dm' };
const decimal = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 4 });
type Load = { status: 'start' | 'transfer' | 'parse' | 'draw' | 'loaded' | 'error'; fraction?: number; message?: string };
type Measurement = Extract<Event, { type: 'measurement' }>;

export default function ViewerRoute() {
  const params = useLocalSearchParams<{ id: string }>();
  return <Viewer key={params.id} id={params.id} />;
}

function Viewer({ id }: { id: string }) {
  const web = useRef<WebView<object>>(null);
  const alive = useRef(true);
  const sent = useRef(-1);
  const palette = usePalette();
  const { top, bottom } = useSafeAreaInsets();
  const [recent, setRecent] = useState<Recent>();
  const [ready, setReady] = useState(false);
  const [load, setLoad] = useState<Load>({ status: 'start' });
  const [light, setLight] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [measuring, setMeasuring] = useState(false);
  const [measure, setMeasure] = useState<Measurement>();
  const loaded = load.status === 'loaded';
  const failed = load.status === 'error';
  const glass = light ? '#FFFFFFEB' : '#21282EF0';
  const border = light ? '#D3DDD5' : '#353F45';
  const ink = light ? '#23332E' : '#EFF5F1';
  const action = light ? '#196C57' : mint;

  useEffect(() => {
    alive.current = true;
    void getRecent(id).then((item) => {
      if (!alive.current) return;
      if (item) setRecent(item);
      else setLoad({ status: 'error', message: 'Çizim cihazda bulunamadı.' });
    });
    return () => { alive.current = false; };
  }, [id]);

  function send(command: Command) {
    web.current?.injectJavaScript('window.pafta.command(' + JSON.stringify(command) + ');true;');
  }

  useEffect(() => {
    if (ready && recent) {
      web.current?.injectJavaScript('window.pafta.command(' + JSON.stringify({
        type: 'begin', size: recent.size, format: recent.format,
      } satisfies Command) + ');true;');
    }
  }, [ready, recent]);

  useEffect(() => {
    if (load.status === 'loaded' || load.status === 'error') return;
    const timeout = setTimeout(() => {
      setLoad({ status: 'error', message: 'Çizim hazırlanırken zaman aşımı oluştu.' });
    }, 120_000);
    return () => clearTimeout(timeout);
  }, [load.status]);

  function fit() {
    send({ type: 'fit', top: top + 62, bottom: bottom + 79 });
  }

  async function transfer(offset: number) {
    if (!recent || offset <= sent.current || offset >= recent.size) return;
    sent.current = offset;
    if (offset === 0 || offset % (step * 4) === 0) {
      setLoad({ status: 'transfer', fraction: offset / recent.size });
    }
    try {
      const data = await readAsStringAsync(drawingFile(recent.id).uri, {
        encoding: EncodingType.Base64, position: offset, length: Math.min(step, recent.size - offset),
      });
      if (alive.current) send({ type: 'chunk', offset, data });
    } catch {
      if (alive.current) setLoad({ status: 'error', message: 'Çizim dosyasının tamamı okunamadı.' });
    }
  }

  function onMessage(event: WebViewMessageEvent) {
    let message: Event;
    try { message = JSON.parse(event.nativeEvent.data); } catch { return; }
    switch (message.type) {
      case 'ready':
        setReady(true);
        fit();
        break;
      case 'ack':
        void transfer(message.offset);
        break;
      case 'progress':
        setLoad({ status: message.phase });
        break;
      case 'loaded':
        setLayers(message.layers);
        setLoad({ status: 'loaded' });
        console.info('[Pafta]', message.version, message.rendered, message.skipped);
        if (recent) {
          try { saveThumbnail(recent.id, message.thumbnail); } catch { /* The drawing remains available. */ }
        }
        break;
      case 'measurement':
        setMeasure(message);
        void Haptics.selectionAsync();
        break;
      case 'error':
        setLoad({ status: 'error', message: message.reason === 'empty'
          ? 'Çizimde görüntülenebilir nesne bulunamadı.' : 'Bu çizim okunamadı.' });
        break;
    }
  }

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  function toggleLayer(layer: Layer, visible: boolean) {
    setLayers((all) => all.map((item) => item.name === layer.name ? { ...item, visible } : item));
    send({ type: 'layer', name: layer.name, visible });
    void Haptics.selectionAsync();
  }

  const statusText = load.status === 'transfer'
    ? 'Dosya yükleniyor… %' + Math.round((load.fraction ?? 0) * 100)
    : load.status === 'parse' ? 'Çizim okunuyor…' : load.status === 'draw' ? 'Çizim hazırlanıyor…' : 'Görüntüleyici açılıyor…';
  const measurementText = measure?.distance !== undefined
    ? decimal.format(measure.distance) + ' ' + (units[measure.units ?? 0] ?? 'çizim birimi')
    : measure?.count === 1 ? 'İkinci noktayı seçin' : 'İlk noktayı seçin';

  return (
    <View style={[view.root, { backgroundColor: light ? canvasLight : canvasDark }]}>
      <StatusBar style={(sheet ? palette.dark : !light) ? 'light' : 'dark'} />
      {!failed && <WebView<object> ref={web} source={{ uri: page }} originWhitelist={['file://*']}
        onShouldStartLoadWithRequest={(request) => request.url === page}
        javaScriptEnabled allowFileAccess allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false} domStorageEnabled={false}
        cacheEnabled={false} setSupportMultipleWindows={false} overScrollMode="never"
        onMessage={onMessage} onError={() => setLoad({ status: 'error', message: 'Görüntüleyici başlatılamadı.' })}
        onRenderProcessGone={() => setLoad({ status: 'error', message: 'Bu çizim için yeterli bellek yok.' })}
        style={{ backgroundColor: light ? canvasLight : canvasDark }} />}
      <View style={[view.top, { top: top + 8 }]} pointerEvents="box-none">
        <View style={[view.buttonGlass, { backgroundColor: glass, borderColor: border }]}>
          <IconButton label="Geri" icon="arrow-left" color={ink} onPress={back} />
        </View>
        {!!recent && <View style={[view.titleGlass, { backgroundColor: glass, borderColor: border }]}>
          <Text numberOfLines={1} style={[view.file, { color: ink }]}>{recent.name}</Text>
          <Text style={[view.format, { color: action }]}>{recent.format}</Text>
        </View>}
      </View>
      {!loaded && <View style={view.loading} pointerEvents="box-none">
        <View accessible accessibilityLiveRegion="polite" style={[view.loadingBubble, { backgroundColor: glass, borderColor: border }]}>
          {failed ? <MaterialCommunityIcons name="file-alert-outline" size={27} color={action} />
            : <ActivityIndicator color={action} />}
          <Text style={[view.loadingText, { color: ink }]}>{failed ? load.message : statusText}</Text>
          {load.status === 'transfer' && <View style={[view.progress, { backgroundColor: border }]}>
            <View style={{ width: Math.round((load.fraction ?? 0) * 100) + '%', height: 3, backgroundColor: action }} />
          </View>}
        </View>
      </View>}
      {loaded && <View style={[view.toolsArea, { bottom: bottom + 14 }]} pointerEvents="box-none">
        {measuring && <View style={[view.measurePill, { backgroundColor: glass, borderColor: border }]}>
          <MaterialCommunityIcons name="ruler" color={action} size={18} />
          <Text accessibilityLiveRegion="polite" style={[view.measureText, { color: ink }]}>{measurementText}</Text>
        </View>}
        <View style={[view.toolbar, { backgroundColor: glass, borderColor: border }]}>
          <IconButton label="Ekrana sığdır" icon="fit-to-screen-outline" color={ink} onPress={() => {
            fit(); void Haptics.selectionAsync();
          }} />
          <IconButton label="Katmanlar" icon="layers-triple-outline" color={ink} active={sheet} onPress={() => {
            setSheet(true); void Haptics.selectionAsync();
          }} />
          <IconButton label={light ? 'Koyu zemin' : 'Açık zemin'} icon={light ? 'weather-night' : 'white-balance-sunny'}
            color={ink} onPress={() => {
              send({ type: 'theme', light: !light });
              setLight(!light);
              void Haptics.selectionAsync();
            }} />
          <View style={[view.divider, { backgroundColor: border }]} />
          <IconButton label="Mesafe ölç" icon="ruler" color={measuring ? action : ink} active={measuring} onPress={() => {
            send({ type: 'measure', enabled: !measuring });
            setMeasuring(!measuring);
            setMeasure(undefined);
            void Haptics.selectionAsync();
          }} />
        </View>
      </View>}
      {sheet && <Sheet title="Katmanlar" palette={palette} onClose={() => setSheet(false)}>
        <Text style={[view.layerSummary, { color: palette.muted }]}>
          {layers.filter((layer) => layer.visible).length} / {layers.length} görünür
        </Text>
        <FlatList data={layers} keyExtractor={(layer) => layer.name} style={view.layerList}
          ListEmptyComponent={<Text style={{ color: palette.muted }}>Katman bulunamadı.</Text>}
          renderItem={({ item }) =>
            <View style={[view.layerRow, { borderColor: palette.border }]}>
              <Pressable style={view.layerTextGroup} onPress={() => toggleLayer(item, !item.visible)}
                android_ripple={{ color: palette.ripple }}>
                <View style={[view.swatch, { backgroundColor: item.color, borderColor: palette.border }]} />
                <Text numberOfLines={1} style={[view.layerName, { color: palette.text }]}>{item.name}</Text>
              </Pressable>
              <Switch accessibilityLabel={item.name} value={item.visible} onValueChange={(visible) => toggleLayer(item, visible)}
                trackColor={{ true: palette.accent, false: palette.border }} thumbColor={item.visible ? '#F3FFF9' : palette.muted} />
            </View>} />
      </Sheet>}
    </View>
  );
}

const view = StyleSheet.create({
  root: { flex: 1 },
  top: { position: 'absolute', left: 13, right: 13, flexDirection: 'row', gap: 8, alignItems: 'center' },
  buttonGlass: { borderRadius: 15, borderWidth: 1 },
  titleGlass: { flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: '78%', borderWidth: 1, borderRadius: 16, minHeight: 40, paddingHorizontal: 12 },
  file: { flexShrink: 1, fontWeight: '600', fontSize: 13 },
  format: { fontFamily: 'monospace', fontWeight: '700', fontSize: 11 },
  toolsArea: { position: 'absolute', left: 8, right: 8, alignItems: 'center', gap: 9 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, padding: 5, borderWidth: 1, elevation: 7 },
  divider: { height: 23, width: 1 },
  measurePill: { flexDirection: 'row', gap: 8, paddingVertical: 10, paddingHorizontal: 13, alignItems: 'center', borderWidth: 1, borderRadius: 14 },
  measureText: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  loadingBubble: { minWidth: 210, maxWidth: '80%', borderRadius: 20, borderWidth: 1, padding: 20, gap: 12, alignItems: 'center' },
  loadingText: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  progress: { width: '100%', height: 3, borderRadius: 3, overflow: 'hidden' },
  layerSummary: { fontSize: 13, marginBottom: 11 },
  layerList: { flexGrow: 0 },
  layerRow: { flexDirection: 'row', alignItems: 'center', minHeight: 50, borderTopWidth: StyleSheet.hairlineWidth },
  layerTextGroup: { flex: 1, alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 49 },
  swatch: { width: 16, height: 16, borderRadius: 5, borderWidth: 1 },
  layerName: { flex: 1, fontSize: 15, fontWeight: '500' },
});
