import { MaterialCommunityIcons } from '@expo/vector-icons';
import { requireNativeView } from 'expo';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View, type NativeSyntheticEvent, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { loadTimeout, type Command, type Event, type Failure, type Layer, type Phase, type Reason } from '../../renderer/protocol';
import { inbox } from '../inbox';
import { getRecent, saveThumbnail, type Recent } from '../library';
import { canvasDark, canvasLight, mint, usePalette } from '../theme';
import { IconButton, Sheet } from '../ui';

type BrowserRef = { send(command: string): Promise<void> };
type BrowserProps = ViewProps & {
  ref: React.Ref<BrowserRef>;
  drawingId: string;
  onMessage(event: NativeSyntheticEvent<{ data: string }>): void;
  onFailure(event: NativeSyntheticEvent<Pick<Failure, 'reason' | 'detail'>>): void;
};
const DrawingView = requireNativeView<BrowserProps>('PaftaInbox');
const phases: Record<Phase, string> = {
  start: 'Görüntüleyici açılıyor', read: 'Dosya okunuyor', wasm: 'Çizim motoru başlatılıyor',
  parse: 'Çizim okunuyor', convert: 'Nesneler dönüştürülüyor',
  geometry: 'Çizim geometrisi hazırlanıyor', draw: 'Çizim ekrana yerleştiriliyor',
};
const errors: Record<Reason, string> = {
  unsupported: 'Desteklenmeyen DWG sürümü',
  corrupt: 'Çizim dosyası bozuk veya eksik.',
  memory: 'Bu çizim için bellek yetmedi.',
  renderer: 'Görüntüleyici beklenmedik şekilde kapandı.',
  timeout: 'Çizim açılırken zaman aşımına uğradı.',
  read: 'Çizim dosyası okunamadı.',
  empty: 'Görüntülenebilir çizim nesnesi bulunamadı.',
  complex: 'Bu çizim görüntülemek için fazla karmaşık.',
  unknown: 'Çizim açılırken bir hata oluştu.',
};
const units: Record<number, string> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm',
  7: 'km', 8: 'µin', 9: 'mil', 10: 'yd', 11: 'Å', 12: 'nm', 13: 'µm', 14: 'dm' };
function elapsedSince(start: number) {
  return Math.round(performance.now() - start);
}

function isLimited(skipped: Record<string, number>) {
  return !!(skipped.GEOMETRI_SINIRI || skipped.DXF_KISMI_OKUMA || skipped.YUKLEME_KESILDI);
}

/** Adds newly streamed layers; keeps the visibility the user already chose for known ones. */
function mergeLayers(current: Layer[], incoming: Layer[]) {
  const known = new Map(current.map((layer) => [layer.name, layer]));
  return incoming.map((layer) => known.get(layer.name) ?? layer);
}

const decimal = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 4 });
type Measurement = Extract<Event, { type: 'measurement' }>;

export default function ViewerRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DrawingSession key={id} id={id} />;
}

function DrawingSession({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  return <Viewer key={attempt} id={id} retry={() => setAttempt((value) => value + 1)} />;
}

function Viewer({ id, retry }: { id: string; retry(): void }) {
  const web = useRef<BrowserRef>(null);
  const started = useRef(0);
  const phase = useRef<Phase>('start');
  const version = useRef<string | undefined>(undefined);
  const result = useRef<'loading' | 'loaded' | 'error'>('loading');
  const palette = usePalette();
  const { top, bottom } = useSafeAreaInsets();
  const [recent, setRecent] = useState<Recent>();
  const recentRef = useRef<Recent | undefined>(undefined);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [currentPhase, setPhase] = useState<Phase>('start');
  const [elapsed, setElapsed] = useState(0);
  const [problem, setProblem] = useState<{ message: string; diagnostic: string }>();
  const [details, setDetails] = useState(false);
  const [copied, setCopied] = useState(false);
  const [limited, setLimited] = useState(false);
  // Share of a large drawing still streaming in after it is first shown (undefined when complete).
  const [streaming, setStreaming] = useState<number>();
  const [light, setLight] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [measuring, setMeasuring] = useState(false);
  const [measure, setMeasure] = useState<Measurement>();
  const loaded = status === 'loaded';
  const failed = status === 'error';
  const glass = light ? '#FFFFFFEB' : '#21282EF0';
  const border = light ? '#D3DDD5' : '#353F45';
  const ink = light ? '#23332E' : '#EFF5F1';
  const action = light ? '#196C57' : mint;

  const fail = useCallback(({ reason, detail }: Pick<Failure, 'reason' | 'detail'>, item = recentRef.current) => {
    if (result.current === 'error') return;
    result.current = 'error';
    const header = version.current ?? item?.version;
    const diagnostic = [
      'Pafta ' + (Constants.expoConfig?.version ?? '?'),
      'Android ' + (Platform.OS === 'android' ? Platform.constants.Release : '?') + ' (API ' + Platform.Version + ')',
      'Cihaz: ' + inbox.deviceInfo(),
      'Dosya: ' + (item ? item.size + ' bayt (' + item.format + ')' : '—'),
      'Sürüm: ' + (header ?? '—'),
      'Aşama: ' + phases[phase.current],
      'Süre: ' + Math.round(performance.now() - started.current) + ' ms',
      'Hata: ' + reason + ' · ' + detail.slice(0, 700),
    ].join('\n');
    inbox.logDiagnostic(diagnostic);
    setSheet(false);
    setProblem({ diagnostic, message: reason === 'unsupported' && header ? errors[reason] + ' (' + header + ').' : errors[reason] });
    setStatus('error');
  }, []);

  useEffect(() => {
    let active = true;
    started.current = performance.now();
    void getRecent(id).then((item) => {
      if (!active) return;
      if (item) {
        recentRef.current = item;
        setRecent(item);
      } else fail({ reason: 'read', detail: 'Çizim cihazda bulunamadı.' });
    }, (error) => {
      if (active) fail({ reason: 'read', detail: String(error) });
    });
    return () => { active = false; };
  }, [id, fail]);

  useEffect(() => {
    if (status !== 'loading') return;
    const interval = setInterval(() => setElapsed(Math.floor((performance.now() - started.current) / 1000)), 250);
    // The native UI deadline still runs when the WebView thread is unavailable.
    const budget = recent ? loadTimeout(recent.size) + 10_000 : 10_000;
    const remaining = Math.max(0, budget - (performance.now() - started.current));
    const timeout = setTimeout(() => {
      if (result.current === 'loading') fail({ reason: 'timeout', detail: 'Görüntüleyici süresi doldu (' + budget + ' ms).' });
    }, remaining);
    return () => { clearInterval(interval); clearTimeout(timeout); };
  }, [status, recent, fail]);

  function send(command: Command) {
    void web.current?.send(JSON.stringify(command)).catch((error) => {
      if (result.current === 'loading') fail({ reason: 'unknown', detail: String(error) });
    });
  }

  function fit() {
    send({ type: 'fit', top: top + 62, bottom: bottom + 79 });
  }

  function onMessage({ nativeEvent }: NativeSyntheticEvent<{ data: string }>) {
    if (result.current === 'error') return;
    let message: Event;
    try { message = JSON.parse(nativeEvent.data); } catch { return; }
    switch (message.type) {
      case 'ready':
        if (!recent) return;
        fit();
        send({ type: 'open', size: recent.size, format: recent.format });
        break;
      case 'progress':
        phase.current = message.phase;
        if (message.version) version.current = message.version;
        setPhase(message.phase);
        break;
      case 'loaded':
        result.current = 'loaded';
        setLayers(message.layers);
        setLimited(isLimited(message.skipped));
        setStreaming(message.done ? undefined : message.progress);
        setStatus('loaded');
        inbox.logDiagnostic('Çizim açıldı · ' + message.version + ' · ' +
          elapsedSince(started.current) + ' ms · ' + (message.done ? 'tam' : 'akış') +
          ' · ' + JSON.stringify(message.skipped));
        if (message.done) storeThumbnail(message.thumbnail);
        break;
      case 'update':
        if (message.layers.length) setLayers((current) => mergeLayers(current, message.layers));
        if (isLimited(message.skipped)) setLimited(true);
        setStreaming(message.done ? undefined : message.progress);
        if (message.done) {
          inbox.logDiagnostic('Çizim tamamlandı · ' + elapsedSince(started.current) + ' ms · ' +
            JSON.stringify(message.skipped));
          if (message.thumbnail) storeThumbnail(message.thumbnail);
        }
        break;
      case 'measurement':
        setMeasure(message);
        void Haptics.selectionAsync();
        break;
      case 'error':
        fail(message);
        break;
    }
  }

  function storeThumbnail(thumbnail: string) {
    if (!recent || !thumbnail) return;
    try { saveThumbnail(recent.id, thumbnail); } catch { /* The drawing remains available. */ }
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

  const measurementText = measure?.distance !== undefined
    ? decimal.format(measure.distance) + ' ' + (units[measure.units ?? 0] ?? 'çizim birimi')
    : measure?.count === 1 ? 'İkinci noktayı seçin' : 'İlk noktayı seçin';

  return (
    <View style={[view.root, { backgroundColor: light ? canvasLight : canvasDark }]}>
      <StatusBar style={(sheet ? palette.dark : !light) ? 'light' : 'dark'} />
      {!failed && !!recent && <DrawingView ref={web} drawingId={recent.id} style={view.root}
        onMessage={onMessage} onFailure={({ nativeEvent }) => fail(nativeEvent)} />}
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
        <View accessibilityLiveRegion="polite" style={[view.loadingBubble, { backgroundColor: glass, borderColor: border }]}>
          {failed ? <MaterialCommunityIcons name="file-alert-outline" size={27} color={action} />
            : <ActivityIndicator color={action} />}
          <Text style={[view.loadingText, { color: ink }]}>{failed ? problem?.message : phases[currentPhase] + '…'}</Text>
          {failed && problem ? <>
            <View style={view.actions}>
              <Pressable accessibilityRole="button" onPress={retry} style={view.action}>
                <Text style={[view.actionText, { color: action }]}>Tekrar dene</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={back} style={view.action}>
                <Text style={[view.actionText, { color: ink }]}>Geri</Text>
              </Pressable>
            </View>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }}
              onPress={() => setDetails(!details)} style={view.action}>
              <Text style={{ color: ink }}>Ayrıntılar {details ? '▴' : '▾'}</Text>
            </Pressable>
            {details && <>
              <ScrollView style={view.details}>
                <Text selectable style={[view.diagnostic, { color: ink }]}>{problem.diagnostic}</Text>
              </ScrollView>
              <Pressable accessibilityRole="button" onPress={() => {
                inbox.copyDiagnostic(problem.diagnostic);
                setCopied(true);
              }} style={view.action}>
                <Text style={[view.actionText, { color: action }]}>{copied ? 'Kopyalandı' : 'Kopyala'}</Text>
              </Pressable>
            </>}
          </> : <>
            <Text style={{ color: ink }}>{elapsed} sn</Text>
            {elapsed >= 3 && <Pressable accessibilityRole="button" onPress={back} style={view.action}>
              <Text style={[view.actionText, { color: action }]}>İptal</Text>
            </Pressable>}
          </>}
        </View>
      </View>}
      {loaded && <View style={[view.toolsArea, { bottom: bottom + 14 }]} pointerEvents="box-none">
        {streaming !== undefined && <View style={[view.measurePill, view.streamPill, { backgroundColor: glass, borderColor: border }]}>
          <ActivityIndicator size="small" color={action} />
          <Text style={[view.measureText, { color: ink }]}>Çizim tamamlanıyor · %{Math.round(streaming * 100)}</Text>
        </View>}
        {limited && streaming === undefined && <View style={[view.measurePill, { backgroundColor: glass, borderColor: border }]}>
          <Text style={[view.measureText, { color: ink }]}>Çizim kısmen gösteriliyor</Text>
        </View>}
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
  streamPill: { paddingVertical: 8 },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  loadingBubble: { minWidth: 210, maxWidth: '80%', borderRadius: 20, borderWidth: 1, padding: 20, gap: 12, alignItems: 'center' },
  loadingText: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 5 },
  action: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  actionText: { fontSize: 14, fontWeight: '700' },
  details: { alignSelf: 'stretch', maxHeight: 190 },
  diagnostic: { fontFamily: 'monospace', fontSize: 11 },
  layerSummary: { fontSize: 13, marginBottom: 11 },
  layerList: { flexGrow: 0 },
  layerRow: { flexDirection: 'row', alignItems: 'center', minHeight: 50, borderTopWidth: StyleSheet.hairlineWidth },
  layerTextGroup: { flex: 1, alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 49 },
  swatch: { width: 16, height: 16, borderRadius: 5, borderWidth: 1 },
  layerName: { flex: 1, fontSize: 15, fontWeight: '500' },
});
