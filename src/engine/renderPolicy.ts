export const preferenceKey = 'taenggeu.windows.render.v1';
export const channelName = 'taenggeu.pet.graphics';
export const options = {
  mode: ['auto', 'original', 'balanced', 'saver', 'minimal'],
  active: ['default', '60', '45', '30', '24'],
  idle: ['default', '24', '15', '10', '5'],
  sleep: ['default', '20', '10', '5', '2'],
  dpr: ['default', '2', '1.5', '1', '0.875', '0.75', '0.5'],
  aa: ['default', 'on', 'off'],
  shadows: ['default', 'live', 'cached', 'off'],
  particles: ['default', 'full', 'few', 'off'],
  mouse: ['default', 'on', 'off'],
  battery: ['off', 'on'],
  remote: ['off', 'on'],
} as const;

export function parsePreferences(raw: string | null) {
  let obj;
  try { obj = JSON.parse(raw || '{}'); } catch { obj = {}; }
  const prefs = Object.fromEntries(Object.entries(options).map(([key, values]) =>
    [key, (values as readonly string[]).includes(obj?.[key]) ? obj[key] : values[0]]
  )) as { -readonly [K in keyof typeof options]: typeof options[K][number] };
  return { ...prefs, apps: typeof obj?.apps === 'string' ? String(obj.apps).slice(0, 512) : '' };
}

export function classify(name: string) {
  if (/\b(swiftshader|warp|microsoft basic render driver|llvmpipe|softpipe|swrast)\b/i.test(name)) return 'software';
  if (/\b(apple m[0-9]+|geforce|quadro|radeon|adreno|mali|nvidia (rtx|titan)|intel.*?\b(uhd|hd graphics|iris|arc|xe))\b/i.test(name)) return 'hardware';
  return 'unknown';
}

export function identify(gl: WebGLRenderingContext): { name: string; kind: ReturnType<typeof classify> } {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    if (typeof name === 'string') return { name, kind: classify(name) };
  } catch { /* Privacy controls may block this extension. */ }
  return { name: '', kind: 'unknown' as const };
}

const presets = {
  original: { active: 60, idle: 24, sleep: 20, dpr: 2, aa: true, shadows: 'live', particles: 16 },
  balanced: { active: 45, idle: 15, sleep: 10, dpr: 1.5, aa: true, shadows: 'cached', particles: 8 },
  saver: { active: 30, idle: 10, sleep: 5, dpr: .875, aa: false, shadows: 'cached', particles: 4 },
  minimal: { active: 24, idle: 5, sleep: 2, dpr: .75, aa: false, shadows: 'off', particles: 0 },
};

export function resolvePolicy(p: ReturnType<typeof parsePreferences>, kind: ReturnType<typeof classify>,
  [battery, remote, app]: boolean[] = [false, false, false]) {
  const trigger = battery && p.battery === 'on' ? 'battery' : remote && p.remote === 'on' ? 'remote'
    : app && p.apps.trim() ? 'apps' : null;
  const mode = p.mode !== 'auto' ? p.mode : trigger || kind === 'software' ? 'saver' : 'original';
  const base = presets[mode];
  return {
    mode, reason: p.mode === 'auto' ? trigger ?? kind : 'manual',
    active: Number(p.active) || base.active, idle: Number(p.idle) || base.idle,
    sleep: Number(p.sleep) || base.sleep, dpr: Number(p.dpr) || base.dpr,
    aa: p.aa === 'default' ? base.aa : p.aa === 'on',
    shadows: p.shadows === 'default' ? base.shadows : p.shadows,
    particles: p.particles === 'default' ? base.particles : { full: 16, few: 4, off: 0 }[p.particles],
    mouse: p.mouse === 'default' ? mode === 'original' : p.mouse === 'on',
  };
}

export type Policy = ReturnType<typeof resolvePolicy>;
export type Report = Pick<Policy, 'mode' | 'reason'> & ReturnType<typeof identify> & {
  version: string; fps: number; resolution: string; cap: number; saving: boolean; aa: boolean;
};
