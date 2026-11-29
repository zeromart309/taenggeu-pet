import type { BodyVariantId, WorkshopSlotId, WorkshopSlotSelection } from '../state/types';

export interface BuiltinSlotPart {
  partId: string;
  slot: WorkshopSlotId;
  displayName: string;
  modelUrl?: string;
  bodyVariant?: BodyVariantId;
  tintChannels?: Array<{ id: string; label: string; defaultHex: string }>;
}

export interface BuiltinPreset {
  presetId: string;
  name: string;
  description: string;
  bodyVariant: BodyVariantId;
  slots: WorkshopSlotSelection;
}

export const SLOT_LABELS: Record<WorkshopSlotId, string> = {
  body_finish: '蛋体涂装',
  shell: '蛋壳 / 下身',
  face: '五官表情',
  headwear: '头饰 / 帽子',
  eyewear: '眼镜 / 墨镜',
  hand_prop: '手部小道具',
  keyboard: '立体键盘套件',
  desk_decor: '桌面摆件',
};

export const BUILTIN_PARTS: BuiltinSlotPart[] = [
  {
    partId: 'fresh-ivory',
    slot: 'body_finish',
    displayName: 'Fresh 原皮象牙白',
    tintChannels: [{ id: 'body', label: '蛋体主色', defaultHex: '#fbfaf6' }],
  },
  {
    partId: 'baked-caramel',
    slot: 'body_finish',
    displayName: 'Baked Egg 烤蛋焦糖',
    tintChannels: [{ id: 'body', label: '烘烤主色', defaultHex: '#e7b98f' }],
  },
  {
    partId: 'yellow-jagged-shell',
    slot: 'shell',
    displayName: '奶黄锯齿蛋壳',
    tintChannels: [{ id: 'shell', label: '蛋壳色', defaultHex: '#f5e2a8' }],
  },
  {
    partId: 'baked-caramel-shell',
    slot: 'shell',
    displayName: '焦糖烤壳底座',
    tintChannels: [{ id: 'shell', label: '烤壳色', defaultHex: '#a36434' }],
  },
  {
    partId: 'official-omega',
    slot: 'face',
    displayName: '官方 ω 猫嘴 + 泪痣',
  },
  {
    partId: 'polka-dot-cap',
    slot: 'headwear',
    displayName: '官方 #1 波点头巾帽',
    tintChannels: [{ id: 'cap', label: '头巾底色', defaultHex: '#f3dfb4' }],
  },
  {
    partId: 'sauna-yangmeori',
    slot: 'headwear',
    displayName: '汗蒸房羊角毛巾帽',
    tintChannels: [{ id: 'towel', label: '毛巾色', defaultHex: '#f7f1e3' }],
  },
  {
    partId: 'round-sunglasses',
    slot: 'eyewear',
    displayName: '官方 #1 黑圆框墨镜',
    tintChannels: [{ id: 'frame', label: '镜框色', defaultHex: '#1b1a1c' }],
  },
  {
    partId: 'taeng-lightstick',
    slot: 'hand_prop',
    displayName: '迷你应援小手灯',
  },
  {
    partId: 'cream-65',
    slot: 'keyboard',
    displayName: '奶油白键盘',
  },
  {
    partId: 'walnut-65',
    slot: 'keyboard',
    displayName: '烤蛋暖木键盘',
  },
  {
    partId: 'dark-geek',
    slot: 'keyboard',
    displayName: '深夜极客黑金键盘',
  },
  {
    partId: 'mood-lamp',
    slot: 'desk_decor',
    displayName: '泰蛋小夜灯摆件',
  },
];

export const BUILTIN_PRESETS: BuiltinPreset[] = [
  {
    presetId: 'classic-fresh-taenggeu',
    name: 'Fresh 常规白蛋（默认）',
    description: '对齐常规 8cm 公仔比例，纯白蛋白 + 奶黄锯齿底壳 + 官方翘眼角 ω 脸与泪痣',
    bodyVariant: 'regular',
    slots: {
      bodyFinish: 'fresh-ivory',
      shell: 'yellow-jagged-shell',
      face: 'official-omega',
      headwear: null,
      eyewear: null,
      handProp: null,
      keyboard: 'cream-65',
      deskDecor: null,
    },
  },
  {
    presetId: 'baked-egg-official',
    name: 'Baked Egg 墨镜烤蛋 (#1)',
    description: '复刻官方 #1 烤蛋挂件：焦糖烤蛋身 + 波点头巾（含下巴系带结）+ 黑圆框墨镜',
    bodyVariant: 'regular',
    slots: {
      bodyFinish: 'baked-caramel',
      shell: 'baked-caramel-shell',
      face: 'official-omega',
      headwear: 'polka-dot-cap',
      eyewear: 'round-sunglasses',
      handProp: null,
      keyboard: 'walnut-65',
      deskDecor: null,
    },
  },
  {
    presetId: 'giant-30cm-taenggeu',
    name: '30CM 巨大圆胖限定态 (#14)',
    description: '复刻官方 30CM DOLL 宽胖抱枕体态（98.3% 轮廓 IoU）',
    bodyVariant: 'giant-30cm',
    slots: {
      bodyFinish: 'fresh-ivory',
      shell: 'yellow-jagged-shell',
      face: 'official-omega',
      headwear: null,
      eyewear: null,
      handProp: null,
      keyboard: 'cream-65',
      deskDecor: null,
    },
  },
];
