import { useColorScheme } from 'react-native';

export const mint = '#8CE6CA';
export const canvasDark = '#0E0F12';
export const canvasLight = '#F3F4F1';
export function usePalette() {
  const dark = useColorScheme() === 'dark';
  return dark ? {
    dark, page: '#101316', surface: '#191E21', panel: '#1A2124', border: '#30393D', text: '#F0F5F1',
    muted: '#A7B5B0', subtle: '#768882', accent: mint, onAccent: '#102723', ripple: '#506664',
  } : {
    dark, page: '#F3F5F1', surface: '#FFFFFF', panel: '#FFFFFF', border: '#DDE5DE', text: '#172522',
    muted: '#4D605A', subtle: '#546B62', accent: '#176955', onAccent: '#F2FFF8', ripple: '#B9D5CA',
  };
}
export type Palette = ReturnType<typeof usePalette>;
