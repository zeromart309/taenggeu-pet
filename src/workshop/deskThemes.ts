export const deskChannels = {
  base: '底座', main: '主键与鼠标按键', modifier: '功能键与鼠标上盖',
  accent: '点缀键与滚轮', trim: '空格、导航键与尾壳',
};

export type DeskChannel = keyof typeof deskChannels;

export const deskThemes = new Map<string, { name: string; colors: Record<DeskChannel, string> }>([
  ['winter-desk', {
    name: '海军蓝冰霜键鼠',
    colors: { base: '#192e50', main: '#eff8ff', modifier: '#25446e', accent: '#83cafa', trim: '#adcfea' },
  }],
  ['patchwork-desk', {
    name: '拼布撞色键鼠',
    colors: { base: '#312d32', main: '#fff0d5', modifier: '#24554b', accent: '#99273f', trim: '#dfa875' },
  }],
  ['sauna-desk', {
    name: '暖木奶油键鼠',
    colors: { base: '#885137', main: '#eec69a', modifier: '#b47246', accent: '#fff1cb', trim: '#d89960' },
  }],
]);
