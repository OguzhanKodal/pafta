import { MaterialCommunityIcons } from '@expo/vector-icons';
import { type ComponentProps, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Palette } from './theme';

export type Glyph = ComponentProps<typeof MaterialCommunityIcons>['name'];
export function IconButton({ label, icon, color, active, disabled, onPress }: {
  label: string; icon: Glyph; color: string; active?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active, disabled }}
      disabled={disabled} onPress={onPress} android_ripple={{ color: '#8CE6CA44', borderless: false }}
      style={[ui.iconButton, active && ui.active, disabled && ui.disabled]}>
      <MaterialCommunityIcons name={icon} size={23} color={color} />
    </Pressable>
  );
}

export function Sheet({ title, palette, children, onClose }: {
  title: string; palette: Palette; children: ReactNode; onClose: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  return (
    <Modal transparent visible animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={ui.modal}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Kapat" onPress={onClose} />
        <View style={[ui.sheet, { backgroundColor: palette.panel, paddingBottom: bottom + 14 }]}>
          <View style={[ui.grip, { backgroundColor: palette.border }]} />
          <View style={ui.sheetHeader}>
            <Text accessibilityRole="header" style={[ui.sheetTitle, { color: palette.text }]}>{title}</Text>
            <IconButton icon="close" label="Kapat" color={palette.muted} onPress={onClose} />
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

const ui = StyleSheet.create({
  iconButton: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  active: { backgroundColor: '#8CE6CA28' },
  disabled: { opacity: 0.36 },
  modal: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#080E10A0' },
  sheet: { maxHeight: '78%', borderTopLeftRadius: 29, borderTopRightRadius: 29, paddingHorizontal: 20, paddingTop: 10 },
  grip: { width: 34, height: 4, borderRadius: 4, alignSelf: 'center', marginBottom: 7 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  sheetTitle: { fontSize: 22, letterSpacing: -0.4, fontWeight: '700', flex: 1 },
});
