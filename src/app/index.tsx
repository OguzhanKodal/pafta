import { MaterialCommunityIcons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, Image, Linking, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { stagePickedFile } from '../inbox';
import { importDrawing, ImportError, listRecents, removeRecent, sizeLabel, thumbnail, touchRecent, type Recent } from '../library';
import { usePalette } from '../theme';
import { IconButton, Sheet } from '../ui';

const dates = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });

export default function Home() {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const [recents, setRecents] = useState<Recent[]>([]);
  const [busy, setBusy] = useState(false);
  const [about, setAbout] = useState(false);
  const opening = useRef(false);
  const refresh = useCallback(() => { void listRecents().then(setRecents); }, []);
  useFocusEffect(refresh);

  function view(recent: Recent) {
    void Haptics.selectionAsync();
    touchRecent(recent);
    router.push({ pathname: '/viewer', params: { id: recent.id } });
  }

  async function pick() {
    if (opening.current) return;
    opening.current = true;
    void Haptics.selectionAsync();
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: false });
      if (result.canceled) return;
      setBusy(true);
      const staged = await stagePickedFile(result.assets[0]);
      view(await importDrawing(staged));
    } catch (error) {
      Alert.alert('Dosya açılamadı', error instanceof ImportError ? error.message : 'Dosya okunamadı.');
    } finally {
      opening.current = false;
      setBusy(false);
    }
  }

  function remove(recent: Recent) {
    void Haptics.selectionAsync();
    Alert.alert('Son açılanlardan kaldır', recent.name, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Kaldır', style: 'destructive', onPress: () => { removeRecent(recent.id); refresh(); } },
    ]);
  }

  return (
    <View style={[home.page, { backgroundColor: palette.page, paddingTop: insets.top }]}>
      <StatusBar style={palette.dark ? 'light' : 'dark'} />
      <View style={home.header}>
        <View style={[home.mark, { backgroundColor: palette.dark ? '#233B35' : '#DFEBE2' }]}>
          <MaterialCommunityIcons name="floor-plan" size={29} color={palette.accent} />
        </View>
        <Text style={[home.wordmark, { color: palette.text }]}>Pafta</Text>
        <IconButton label="Hakkında" icon="information-outline" color={palette.muted} onPress={() => setAbout(true)} />
      </View>
      <FlatList data={recents} keyExtractor={(recent) => recent.id} contentContainerStyle={[
        home.content, { paddingBottom: insets.bottom + 24 },
      ]} ListHeaderComponent={
        <>
          <View style={home.intro}>
            <Text accessibilityRole="header" style={[home.title, { color: palette.text }]}>Çizimlerinizi açın.</Text>
            <Text style={[home.subtitle, { color: palette.muted }]}>DWG ve DXF çizimlerini çevrimdışı görüntüleyin.</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
            onPress={() => { void pick(); }} android_ripple={{ color: palette.ripple }}
            style={[home.primary, { backgroundColor: palette.accent }]}>
            {busy ? <ActivityIndicator color={palette.onAccent} /> :
              <MaterialCommunityIcons name="folder-open-outline" color={palette.onAccent} size={25} />}
            <Text style={[home.primaryLabel, { color: palette.onAccent }]}>{busy ? 'Dosya hazırlanıyor…' : 'Dosya aç'}</Text>
            <MaterialCommunityIcons name="arrow-top-right" color={palette.onAccent} size={22} />
          </Pressable>
          <View style={home.sectionHeader}>
            <Text accessibilityRole="header" style={[home.sectionTitle, { color: palette.text }]}>Son açılanlar</Text>
            {!!recents.length && <Text style={[home.count, { color: palette.subtle }]}>{recents.length}</Text>}
          </View>
        </>
      } ListEmptyComponent={
        <View style={[home.empty, { borderColor: palette.border, backgroundColor: palette.surface }]}>
          <MaterialCommunityIcons name="file-cad-box" size={30} color={palette.accent} />
          <Text style={[home.emptyTitle, { color: palette.text }]}>Henüz çizim yok</Text>
          <Text style={[home.emptyText, { color: palette.muted }]}>Açtığınız dosyalar burada görünür.</Text>
        </View>
      } renderItem={({ item }) => {
        const uri = thumbnail(item.id);
        return (
          <Pressable accessibilityRole="button" accessibilityLabel={item.name}
            accessibilityHint="Kaldırmak için basılı tutun" onPress={() => view(item)} onLongPress={() => remove(item)}
            android_ripple={{ color: palette.ripple }}
            style={[home.row, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={home.preview}>
              {uri ? <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" /> :
                <MaterialCommunityIcons name="file-cad-box" color="#8CE6CA" size={27} />}
            </View>
            <View style={home.rowLabel}>
              <Text numberOfLines={1} style={[home.fileName, { color: palette.text }]}>{item.name}</Text>
              <Text numberOfLines={1} style={[home.fileMeta, { color: palette.muted }]}>{item.format} · {sizeLabel(item.size)} · {dates.format(item.opened)}</Text>
            </View>
            <MaterialCommunityIcons name="chevron-right" color={palette.subtle} size={23} />
          </Pressable>
        );
      }} />
      {about && <Sheet title="Hakkında" palette={palette} onClose={() => setAbout(false)}>
        <Text style={[home.aboutName, { color: palette.text }]}>Pafta</Text>
        <Text style={[home.aboutText, { color: palette.muted }]}>Sürüm {Constants.expoConfig?.version ?? '1.0.0'}</Text>
        <Text style={[home.aboutText, { color: palette.text }]}>Android için çevrimdışı DWG ve DXF görüntüleyici.</Text>
        <Pressable accessibilityRole="link" onPress={() => {
          void Linking.openURL('https://nuvedigital.com').catch(() => Alert.alert('Bağlantı açılamadı'));
        }} android_ripple={{ color: palette.ripple }} style={home.credit}>
          <Text style={[home.creditText, { color: palette.accent }]}>Powered by Nüve Dijital</Text>
          <MaterialCommunityIcons name="arrow-top-right" size={18} color={palette.accent} />
        </Pressable>
      </Sheet>}
    </View>
  );
}

const home = StyleSheet.create({
  page: { flex: 1 },
  header: { height: 69, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: { width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  wordmark: { fontSize: 23, fontWeight: '800', letterSpacing: -0.7, flex: 1 },
  content: { paddingHorizontal: 22 },
  intro: { paddingTop: 31, paddingBottom: 24, gap: 9 },
  title: { fontSize: 36, letterSpacing: -1.8, fontWeight: '800' },
  subtitle: { fontSize: 15, lineHeight: 22, maxWidth: 285 },
  primary: { borderRadius: 19, overflow: 'hidden', minHeight: 63, paddingHorizontal: 17, flexDirection: 'row', alignItems: 'center', gap: 12 },
  primaryLabel: { fontSize: 17, fontWeight: '700', flex: 1 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'space-between', marginTop: 35, marginBottom: 13 },
  sectionTitle: { fontSize: 19, fontWeight: '700', letterSpacing: -0.35 },
  count: { fontSize: 14, fontVariant: ['tabular-nums'] },
  empty: { borderWidth: 1, borderRadius: 18, alignItems: 'center', paddingVertical: 28, paddingHorizontal: 15, gap: 5 },
  emptyTitle: { fontSize: 15, fontWeight: '700', marginTop: 4 },
  emptyText: { fontSize: 13, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 78, borderWidth: 1, borderRadius: 17, padding: 9, marginBottom: 8, gap: 11, overflow: 'hidden' },
  preview: { width: 64, height: 51, borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#11171B' },
  rowLabel: { flex: 1, gap: 4 },
  fileName: { fontSize: 14, fontWeight: '600' },
  fileMeta: { fontSize: 12 },
  aboutName: { fontSize: 28, fontWeight: '800' },
  aboutText: { fontSize: 15, marginTop: 8, lineHeight: 22 },
  credit: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 56, marginTop: 8 },
  creditText: { fontSize: 15, fontWeight: '700' },
});
