import type { BodyVariantId, WorkshopSlotId, WorkshopSlotSelection } from '../state/types';

export interface TintSwatch {
  hex: string;
  name: string;
}

export interface TintChannelSpec {
  id: string;
  label: string;
  defaultHex: string;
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
  keyboard: '立体键盘套件',
  desk_decor: '桌面摆件',
};

export const SLOT_SHORT_LABELS: Record<WorkshopSlotId, string> = {
  body_finish: '蛋体',
  shell: '蛋壳',
  face: '五官',
  headwear: '头饰',
  eyewear: '眼镜',
  keyboard: '键盘',
  desk_decor: '摆件',
};

export const BUILTIN_PARTS: BuiltinSlotPart[] = [
  {
    partId: 'fresh-ivory',
    slot: 'body_finish',
    displayName: 'Fresh 原皮象牙白',
    description: '软绒纯净蛋白底色，保留官方标准比例与双脚质感',
    previewHex: '#fbfaf6',
    tintChannels: [
      {
        id: 'body',
        label: '蛋体主色',
        defaultHex: '#fbfaf6',
        swatches: [
          { hex: '#fbfaf6', name: '原皮象牙白' },
          { hex: '#fff3d6', name: '奶油暖白' },
          { hex: '#fde2e4', name: '蜜桃奶白' },
          { hex: '#e7f0fd', name: '海盐浅蓝' },
          { hex: '#e9f5db', name: '薄荷蛋白' },
        ],
      },
    ],
  },
  {
    partId: 'baked-caramel',
    slot: 'body_finish',
    displayName: 'Baked Egg 烤蛋焦糖',
    description: '焦糖渐变烘烤质感，脱帽自带额头墨镜晒痕彩蛋',
    previewHex: '#e7b98f',
    tintChannels: [
      {
        id: 'body',
        label: '烘烤主色',
        defaultHex: '#e7b98f',
        swatches: [
          { hex: '#e7b98f', name: '官方烤蛋' },
          { hex: '#d8965d', name: '深焙焦糖' },
          { hex: '#f3cfa4', name: '轻烘杏仁' },
          { hex: '#c67d53', name: '泰式奶茶' },
          { hex: '#e5a9a9', name: '莓果烘烤' },
        ],
      },
    ],
  },
  {
    partId: 'yellow-jagged-shell',
    slot: 'shell',
    displayName: '奶黄锯齿蛋壳',
    description: '贴合常规 8cm 与 30cm 轮廓的锯齿碎裂奶黄底壳',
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
          { hex: '#fbcfe8', name: '草莓糖壳' },
          { hex: '#bfdbfe', name: '晴空蓝壳' },
        ],
      },
    ],
  },
  {
    partId: 'baked-caramel-shell',
    slot: 'shell',
    displayName: '焦糖烤壳底座',
    description: '暖棕色烘烤锯齿底壳，与烤蛋皮肤天生一对',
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
    displayName: '官方 ω 猫嘴 + 泪痣',
    description: '含常态眨眼、摸头 >< 弯眼 + 腮红与休眠/隐私闭眼弧',
    previewHex: '#1c1917',
  },
  {
    partId: 'polka-dot-cap',
    slot: 'headwear',
    displayName: '官方 #1 波点头巾帽',
    description: '奶油波点碎蛋壳头巾，含前襟下巴系带结',
    previewHex: '#f3dfb4',
    tintChannels: [
      {
        id: 'cap',
        label: '头巾底色',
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
  {
    partId: 'sauna-yangmeori',
    slot: 'headwear',
    displayName: '汗蒸房羊角毛巾帽',
    description: 'Blender 曲面贴合螺旋双羊角卷，毛圈法线质感无错位',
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
    partId: 'round-sunglasses',
    slot: 'eyewear',
    displayName: '官方 #1 黑圆框墨镜',
    description: '架在额前的复古圆框茶色墨镜，支持双体型贴合',
    previewHex: '#1b1a1c',
    tintChannels: [
      {
        id: 'frame',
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
    description: '象牙白轴体与奶黄大键点缀的清新桌搭套件',
    previewHex: '#f3eee2',
  },
  {
    partId: 'walnut-65',
    slot: 'keyboard',
    displayName: '烤蛋暖木键盘',
    description: '焦糖胡桃底座配暖米键帽与琥珀点缀键',
    previewHex: '#7c5032',
  },
  {
    partId: 'dark-geek',
    slot: 'keyboard',
    displayName: '深夜极客黑金键盘',
    description: '炭黑阳极外壳配黑金键帽，暗色桌搭首选',
    previewHex: '#272a32',
  },
  {
    partId: 'mood-lamp',
    slot: 'desk_decor',
    displayName: '泰蛋小夜灯摆件',
    description: '磨砂硅胶发光小夜灯，带焦糖脸与星星高光弧',
    previewHex: '#fff8ed',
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
      keyboard: 'cream-65',
      deskDecor: null,
    },
  },
];
