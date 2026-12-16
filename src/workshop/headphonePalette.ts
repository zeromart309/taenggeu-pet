import type { BuiltinSlotPart } from './catalog';
import type { WorkshopSlotSelection } from '../state/types';

export const HEADPHONE_PART_ID = 'music-headphones';
export const HEADPHONE_CHANNELS = [
  { id: 'shell', material: 'Warm cocoa headphone shell', label: '外壳' },
  { id: 'cushion', material: 'Dark headphone cushions', label: '耳垫' },
  { id: 'accent', material: 'Custard ear cup inlay', label: '饰片' },
] as const;

const palettes = {
  'classic-fresh-taenggeu': { shell: '#fff4de', cushion: '#ecd7b5', accent: '#ffbf42' },
  'baked-egg-official': { shell: '#97572e', cushion: '#252325', accent: '#392b26' },
  'sauna-yangmeori': { shell: '#be8050', cushion: '#e6d1ad', accent: '#fff0d0' },
  'winter-collar': { shell: '#203b63', cushion: '#edf6ff', accent: '#bdd8f1' },
  'weekend-scarf': { shell: '#f39dbb', cushion: '#fff4df', accent: '#ffdbe7' },
  'patchwork-egg': { shell: '#302f34', cushion: '#20483e', accent: '#923448' },
  'gingham-wrap': { shell: '#cb3541', cushion: '#fff5e6', accent: '#ffdfd6' },
  'pingu-hood': { shell: '#23232b', cushion: '#fff8e9', accent: '#ff973c' },
};

// Match the actual outfit so saved workshop copies keep their automatic colors.
export function headphonePart(slots: WorkshopSlotSelection) {
  const hat = slots.headwear;
  const palette = hat && Object.hasOwn(palettes, hat)
    ? palettes[hat as keyof typeof palettes]
    : slots.shell === 'patchwork-egg' ? palettes['patchwork-egg']
    : slots.bodyFinish === 'baked-caramel' ? palettes['baked-egg-official']
    : palettes['classic-fresh-taenggeu'];
  const tintChannels: NonNullable<BuiltinSlotPart['tintChannels']> = HEADPHONE_CHANNELS.map(
    ({ id, label }) => ({ id, label, defaultHex: palette[id] }),
  );
  return { partId: HEADPHONE_PART_ID, slot: 'headphones' as const, tintChannels };
}
