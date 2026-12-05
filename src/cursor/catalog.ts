import type {
  AppSettings,
  CursorPresetId,
  WorkshopSlotSelection,
} from '../state/types';

export interface CursorSkinPreset {
  id: CursorPresetId;
  i18nKey: string;
  pointerFillHex: string;
  pointerOutlineHex: string;
  accentHex: string;
  slots: WorkshopSlotSelection;
  tints: Record<string, Record<string, string>>;
}

const freshPointerColors = {
  pointerFillHex: '#986019',
  pointerOutlineHex: '#fff0bc',
};

const bakedPointerColors = {
  pointerFillHex: '#a65028',
  pointerOutlineHex: '#ffe2c2',
};

export const BUILTIN_CURSOR_PRESETS: CursorSkinPreset[] = [
  {
    id: 'classic-fresh-cursor',
    i18nKey: 'cursorPresetClassicFresh',
    ...freshPointerColors,
    accentHex: '#f5d76e',
    slots: {
      bodyFinish: 'fresh-ivory',
      shell: 'yellow-jagged-shell',
      face: 'official-omega',
      headwear: null,
      eyewear: null,
      keyboard: null,
    },
    tints: {},
  },
  {
    id: 'baked-cool-cursor',
    i18nKey: 'cursorPresetBakedCool',
    ...bakedPointerColors,
    accentHex: '#e7a96f',
    slots: {
      bodyFinish: 'baked-caramel',
      shell: 'baked-caramel-shell',
      face: 'official-omega',
      headwear: 'polka-dot-cap',
      eyewear: 'round-sunglasses',
      keyboard: null,
    },
    tints: {},
  },
  {
    id: 'sauna-cozy-cursor',
    i18nKey: 'cursorPresetSaunaCozy',
    pointerFillHex: '#a44e62',
    pointerOutlineHex: '#ffebec',
    accentHex: '#f7df9c',
    slots: {
      bodyFinish: 'fresh-ivory',
      shell: 'yellow-jagged-shell',
      face: 'official-omega',
      headwear: 'sauna-yangmeori',
      eyewear: null,
      keyboard: null,
    },
    tints: {},
  },
  {
    id: 'jagged-shell-cursor',
    i18nKey: 'cursorPresetJaggedShell',
    pointerFillHex: '#8e651d',
    pointerOutlineHex: '#fff3d1',
    accentHex: '#fde68a',
    slots: {
      bodyFinish: 'fresh-ivory',
      shell: 'yellow-jagged-shell',
      face: 'official-omega',
      headwear: 'polka-dot-cap',
      eyewear: null,
      keyboard: null,
    },
    tints: {},
  },
];

export interface ResolvedCursorAppearance {
  id: string;
  name: string;
  pointerFillHex: string;
  pointerOutlineHex: string;
  accentHex: string;
  slots: WorkshopSlotSelection;
  tints: Record<string, Record<string, string>>;
}

export function normalizeCursorPresetId(raw: string | undefined): CursorPresetId {
  const match = BUILTIN_CURSOR_PRESETS.find((preset) => preset.id === raw);
  return match ? match.id : 'classic-fresh-cursor';
}

export function resolveCursorAppearance(
  settings: Pick<
    AppSettings,
    'cursorSkinMode' | 'cursorPresetId' | 'activePreset' | 'slots' | 'tints'
  >,
): ResolvedCursorAppearance {
  if (settings.cursorSkinMode === 'follow-pet') {
    const isBaked = settings.slots.bodyFinish === 'baked-caramel';
    const shellId = settings.slots.shell;
    const shellTint = shellId ? settings.tints[shellId]?.shell : undefined;
    return {
      id: `follow-${settings.activePreset || 'custom'}`,
      name: `Taenggeu (${settings.activePreset || 'custom'})`,
      ...(isBaked ? bakedPointerColors : freshPointerColors),
      accentHex: shellTint ?? (isBaked ? '#e7a96f' : '#f5d76e'),
      slots: { ...settings.slots, keyboard: null },
      tints: settings.tints,
    };
  }

  const preset =
    BUILTIN_CURSOR_PRESETS.find((item) => item.id === settings.cursorPresetId) ??
    BUILTIN_CURSOR_PRESETS[0];

  return {
    id: preset.id,
    name: `Taenggeu ${preset.id}`,
    pointerFillHex: preset.pointerFillHex,
    pointerOutlineHex: preset.pointerOutlineHex,
    accentHex: preset.accentHex,
    slots: { ...preset.slots },
    tints: preset.tints,
  };
}
