import type { BuiltinSlotPart } from './catalog';
import type { WorkshopSlotSelection } from '../state/types';

export const HEADPHONE_PART_ID = 'music-headphones';
export const HEADPHONE_CHANNELS = [
  { id: 'shell', material: 'Warm cocoa headphone shell', label: '外壳' },
  { id: 'cushion', material: 'Dark headphone cushions', label: '耳垫' },
  { id: 'accent', material: 'Custard ear cup inlay', label: '饰片' },
] as const;

const fresh = { shell: '#e7dac0', cushion: '#cdb99a', accent: '#f5e2a8' };
const baked = { shell: '#7c4a26', cushion: '#45312a', accent: '#e7b98f' };

export function headphonePart(bodyFinish: WorkshopSlotSelection['bodyFinish']): BuiltinSlotPart {
  const palette = bodyFinish === 'baked-caramel' ? baked : fresh;
  return {
    partId: HEADPHONE_PART_ID,
    slot: 'headwear',
    displayName: '听歌耳机',
    tintChannels: HEADPHONE_CHANNELS.map(({ id, label }) => ({
      id,
      label,
      defaultHex: palette[id],
    })),
  };
}
