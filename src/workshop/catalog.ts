import saunaYangmeoriUrl from '../../assets/models/parts/sauna-yangmeori.glb?url';
import capPartUrl from '../../assets/models/parts/polka-dot-cap.glb?url';
import collarUrl from '../../assets/models/parts/winter-collar.glb?url';
import patchworkUrl from '../../assets/models/parts/patchwork-egg.glb?url';
import pinguPreset from '../../skins/presets/official-starter/presets/pingu-hood.json';
import pinguHoodUrl from '../../assets/models/parts/pingu-hood.glb?url';
import pinguShellUrl from '../../assets/models/parts/pingu-shell.glb?url';
import weekendPreset from '../../skins/presets/official-starter/presets/weekend-scarf.json';
import weekendScarfUrl from '../../assets/models/parts/weekend-scarf.glb?url';
import weekendGlassesUrl from '../../assets/models/parts/weekend-glasses.glb?url';
import weekendShellUrl from '../../assets/models/parts/weekend-shell.glb?url';
import ginghamPreset from '../../skins/presets/official-starter/presets/gingham-wrap.json';
import ginghamWrapUrl from '../../assets/models/parts/gingham-wrap.glb?url';
import ginghamShellUrl from '../../assets/models/parts/gingham-shell.glb?url';
import winterGlasses from '../../skins/presets/official-starter/parts/winter-glasses/part.json';
import winterGlassesUrl from '../../assets/models/parts/winter-glasses.glb?url';
import sunglassesUrl from '../../assets/models/parts/round-sunglasses.glb?url';
import saunaPreset from '../../skins/presets/official-starter/presets/sauna-yangmeori.json';
import winterPreset from '../../skins/presets/official-starter/presets/winter-collar.json';
import patchworkPreset from '../../skins/presets/official-starter/presets/patchwork-egg.json';
import { deskChannels, deskThemes, type DeskChannel } from './deskThemes';
import rewards from './rewards.json';
import type { BodyVariantId, ExpressionId, WorkshopSlotId, WorkshopSlotSelection } from '../state/types';

export interface ExpressionMeta {
  id: ExpressionId;
  label: string;
  tag: string;
}

export const BUILTIN_EXPRESSIONS: ExpressionMeta[] = [
  { id: 'auto', label: '自动联动', tag: '智能' },
  { id: 'idle', label: '呆萌常态', tag: '常态' },
  { id: 'cozy', label: '惬意眯眼', tag: '放松' },
  { id: 'happy', label: '开心大笑', tag: '开心' },
  { id: 'surprised', label: '发呆惊讶', tag: '惊讶' },
  { id: 'shy', label: '害羞委屈', tag: '害羞' },
  { id: 'grumpy', label: '傲娇鼓气', tag: '鼓气' },
  { id: 'heart', label: '爱心眼', tag: '心动' },
  { id: 'broken-heart', label: '碎心眼', tag: '心碎' },
  { id: 'thirsty', label: '口渴吐舌', tag: '口渴' },
  { id: 'focused', label: '星芒专注眼', tag: '专注' },
  { id: 'sad', label: '委屈泪眼', tag: '委屈' },
  { id: 'closed', label: '闭眼打盹', tag: '打盹' },
];

export interface TintSwatch {
  hex: string;
  name: string;
}

export interface TintChannelSpec {
  id: string;
  label: string;
  defaultHex: string;
  materialName?: string;
  swatches?: TintSwatch[];
}

export interface BuiltinSlotPart {
  partId: string;
  slot: WorkshopSlotId;
  displayName: string;
  description?: string;
  previewHex?: string;
  modelUrl?: string;
  bodyVariant?: BodyVariantId;
  tintChannels?: TintChannelSpec[];
}

export interface BuiltinPreset {
  presetId: string;
  name: string;
  tag?: string;
  description?: string;
  bodyVariant: BodyVariantId;
  slots: WorkshopSlotSelection;
}

export function withSkinBody(current: WorkshopSlotSelection, preset: BuiltinPreset): WorkshopSlotSelection {
  const { bodyFinish, shell, face } = preset.slots;
  return { ...current, bodyFinish, shell, face };
}

interface PackPresetJson {
  presetId: string;
  name: string;
  bodyVariant: string;
  slots: {
    body_finish: string;
    shell: string | null;
    face: string;
    headwear: string | null;
    eyewear: string | null;
    keyboard: string;
  };
}

function presetFromPack(raw: PackPresetJson): BuiltinPreset {
  const { body_finish, ...parts } = raw.slots;
  return {
    presetId: raw.presetId,
    name: raw.name,
    bodyVariant: 'regular',
    slots: { ...parts, bodyFinish: body_finish },
  };
}

const REWARD_GOALS = new Map(Object.entries(rewards));

export type RewardState = [string[], string[], boolean];
export function wearAccess(ids: string[], signedIn = false) {
  return Object.assign(new Set(ids), { signedIn });
}

export function guestWear(access: ReadonlySet<string> & { signedIn?: boolean }, native: boolean) {
  return native && !access.signedIn;
}

export function isPartLocked(partId: string, collected: ReadonlySet<string>, isTauri: boolean): boolean {
  if (!isTauri || !partId) return false;
  if (guestWear(collected, isTauri)) return !Object.values(BUILTIN_PRESETS[0].slots).includes(partId);
  return REWARD_GOALS.has(partId) && !collected.has(partId);
}

export function lockedPresetPart(
  preset: BuiltinPreset,
  collected: ReadonlySet<string>,
  isTauri: boolean,
): string | undefined {
  if (guestWear(collected, isTauri) && preset.presetId !== BUILTIN_PRESETS[0].presetId) return preset.presetId;
  return Object.values(preset.slots).find((part) => part && isPartLocked(part, collected, isTauri)) ?? undefined;
}

export const SLOT_LABELS: Record<WorkshopSlotId, string> = {
  body_finish: '蛋体涂装',
  shell: '蛋壳',
  face: '表情',
  headwear: '头饰',
  eyewear: '眼镜',
  keyboard: '键盘',
};

export const SLOT_SHORT_LABELS: Record<WorkshopSlotId, string> = {
  body_finish: '蛋体',
  shell: '蛋壳',
  face: '表情',
  headwear: '头饰',
  eyewear: '眼镜',
  keyboard: '键盘',
};

export const BUILTIN_PARTS: BuiltinSlotPart[] = [
  {
    partId: 'fresh-ivory',
    slot: 'body_finish',
    displayName: '象牙白',
    previewHex: '#fbfaf6',
  },
  {
    partId: 'baked-caramel',
    slot: 'body_finish',
    displayName: '焦糖',
    previewHex: '#e7b98f',
  },
  {
    partId: 'yellow-jagged-shell',
    slot: 'shell',
    displayName: '奶黄锯齿蛋壳',
    previewHex: '#f5e2a8',
    tintChannels: [
      {
        id: 'shell',
        label: '蛋壳色',
        defaultHex: '#f5e2a8',
        swatches: [
          { hex: '#f5e2a8', name: '经典奶黄' },
          { hex: '#f6d365', name: '金丝蛋黄' },
          { hex: '#fbfaf6', name: '白玉蛋壳' },
          { hex: '#fbcfe8', name: '草莓粉壳' },
          { hex: '#bfdbfe', name: '晴空蓝壳' },
        ],
      },
    ],
  },
  {
    partId: 'baked-caramel-shell',
    slot: 'shell',
    displayName: '焦糖烤壳',
    previewHex: '#a36434',
    tintChannels: [
      {
        id: 'shell',
        label: '烤壳色',
        defaultHex: '#a36434',
        swatches: [
          { hex: '#a36434', name: '官方焦糖' },
          { hex: '#7c4a26', name: '浓苦黑巧' },
          { hex: '#c98a52', name: '肉桂曲奇' },
          { hex: '#d97706', name: '琥珀蜂蜜' },
          { hex: '#57534e', name: '炭烤灰褐' },
        ],
      },
    ],
  },
  {
    partId: 'official-omega',
    slot: 'face',
    displayName: '经典 ω 表情',
    previewHex: '#1c1917',
  },
  {
    partId: 'polka-dot-cap',
    modelUrl: capPartUrl,
    slot: 'headwear',
    displayName: '波点头巾',
    previewHex: '#f3dfb4',
    tintChannels: [
      {
        id: 'cap',
        label: '头巾色',
        defaultHex: '#f3dfb4',
        swatches: [
          { hex: '#f3dfb4', name: '波点奶油' },
          { hex: '#fde68a', name: '柠檬奶黄' },
          { hex: '#fbcfe8', name: '樱桃粉纱' },
          { hex: '#c7d2fe', name: '雾霾浅蓝' },
          { hex: '#a7f3d0', name: '薄荷奶绿' },
        ],
      },
    ],
  },
  { partId: 'pingu-hood', slot: 'headwear', displayName: '企鹅绒帽', previewHex: '#292832', modelUrl: pinguHoodUrl, tintChannels: [] },
  { partId: 'pingu-shell', slot: 'shell', displayName: '奶白企鹅壳', previewHex: '#fffaf0', modelUrl: pinguShellUrl, tintChannels: [] },
  { partId: 'weekend-scarf', slot: 'headwear', displayName: '粉色系带头巾', previewHex: '#ffbcd4', modelUrl: weekendScarfUrl, tintChannels: [] },
  { partId: 'weekend-glasses', slot: 'eyewear', displayName: '玫粉窄镜', previewHex: '#ffbcd4', modelUrl: weekendGlassesUrl, tintChannels: [] },
  { partId: 'weekend-shell', slot: 'shell', displayName: '草莓奶霜壳', previewHex: '#ffbcd4', modelUrl: weekendShellUrl, tintChannels: [] },
  { partId: 'gingham-wrap', slot: 'headwear', displayName: '红格蝴蝶结包巾', previewHex: '#e52b37', modelUrl: ginghamWrapUrl, tintChannels: [] },
  { partId: 'gingham-shell', slot: 'shell', displayName: '红格野餐壳', previewHex: '#e52b37', modelUrl: ginghamShellUrl, tintChannels: [] },
  { partId: 'winter-collar', modelUrl: collarUrl, slot: 'headwear', displayName: '联名蓝白翻领', previewHex: '#243661', tintChannels: [] },
  { partId: 'patchwork-egg', modelUrl: patchworkUrl, slot: 'shell', displayName: '拼布补丁蛋', previewHex: '#a83251', tintChannels: [] },
  {
    partId: 'sauna-yangmeori',
    modelUrl: saunaYangmeoriUrl,
    slot: 'headwear',
    displayName: '羊角毛巾帽',
    previewHex: '#f7f1e3',
    tintChannels: [
      {
        id: 'towel',
        label: '毛巾色',
        defaultHex: '#f7f1e3',
        swatches: [
          { hex: '#f7f1e3', name: '汗蒸原白' },
          { hex: '#fde68a', name: '鹅黄毛巾' },
          { hex: '#fbcfe8', name: '桃粉毛巾' },
          { hex: '#bae6fd', name: '冰蓝毛巾' },
          { hex: '#d6d3d1', name: '亚麻暖灰' },
        ],
      },
    ],
  },
  {
    partId: winterGlasses.partId,
    slot: 'eyewear',
    displayName: winterGlasses.displayName,
    description: 'description.winter-glasses',
    modelUrl: winterGlassesUrl,
    previewHex: winterGlasses.tintChannels[0].defaultHex,
    tintChannels: winterGlasses.tintChannels,
  },
  {
    partId: 'round-sunglasses',
    modelUrl: sunglassesUrl,
    slot: 'eyewear',
    displayName: '圆框墨镜',
    previewHex: '#1b1a1c',
    tintChannels: [
      {
        id: 'frame',
        materialName: 'Black acetate',
        label: '镜框色',
        defaultHex: '#1b1a1c',
        swatches: [
          { hex: '#1b1a1c', name: '经典酷黑' },
          { hex: '#6b4423', name: '玳瑁焦糖' },
          { hex: '#d99b52', name: '香槟浅金' },
          { hex: '#e11d48', name: '复古酒红' },
          { hex: '#f8fafc', name: '象牙白框' },
        ],
      },
    ],
  },
  {
    partId: 'cream-65',
    slot: 'keyboard',
    displayName: '奶油白键盘',
    previewHex: '#f3eee2',
  },
  {
    partId: 'walnut-65',
    slot: 'keyboard',
    displayName: '烤蛋暖木键盘',
    previewHex: '#7c5032',
  },
  {
    partId: 'dark-geek',
    slot: 'keyboard',
    displayName: '黑金键盘',
    previewHex: '#272a32',
  },
  ...Array.from(deskThemes, ([partId, { name, colors }]): BuiltinSlotPart => ({
    partId, slot: 'keyboard', displayName: name, previewHex: colors.base,
    tintChannels: (Object.keys(deskChannels) as DeskChannel[]).map(id => ({
      id, label: deskChannels[id], defaultHex: colors[id],
    })),
  })),
];

export const BUILTIN_PRESETS: BuiltinPreset[] = [
  {
    presetId: 'classic-fresh-taenggeu',
    name: '水煮蛋',
    bodyVariant: 'regular',
    slots: {
      bodyFinish: 'fresh-ivory',
      shell: 'yellow-jagged-shell',
      face: 'official-omega',
      headwear: null,
      eyewear: null,
      keyboard: 'cream-65',
    },
  },
  {
    presetId: 'baked-egg-official',
    name: '黑皮烤蛋',
    bodyVariant: 'regular',
    slots: {
      bodyFinish: 'baked-caramel',
      shell: 'baked-caramel-shell',
      face: 'official-omega',
      headwear: 'polka-dot-cap',
      eyewear: 'round-sunglasses',
      keyboard: 'walnut-65',
    },
  },
  presetFromPack(saunaPreset),
  presetFromPack(winterPreset),
  presetFromPack(patchworkPreset),
  presetFromPack(pinguPreset),
  presetFromPack(weekendPreset),
  presetFromPack(ginghamPreset),
];
