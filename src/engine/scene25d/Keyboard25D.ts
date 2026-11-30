import type { KeyboardLayoutId } from '../../state/types';

type Side = -1 | 1;
type KeyDef = [legend: string, vk: number, width?: number];
export type KeyboardTheme25D = 'cream-65' | 'walnut-65' | 'dark-geek';

interface ThemeColors {
  caseColor: string;
  bezelColor: string;
  lightCap: string;
  lightCapSide: string;
  accentCap: string;
  accentCapSide: string;
  ink: string;
  accentInk: string;
  mouseDome: string;
  mouseShell: string;
  mouseWheelWell: string;
  mouseAccent: string;
}

const THEMES: Record<KeyboardTheme25D, ThemeColors> = {
  'cream-65': {
    caseColor: '#f3eee2',
    bezelColor: '#b7ae9c',
    lightCap: '#ffffff',
    lightCapSide: '#dfd9cc',
    accentCap: '#f7df9c',
    accentCapSide: '#d7bc70',
    ink: '#66513f',
    accentInk: '#62492e',
    mouseDome: '#f7f4ec',
    mouseShell: '#f5e2a8',
    mouseWheelWell: '#4a3e36',
    mouseAccent: '#f6d365',
  },
  'walnut-65': {
    caseColor: '#7c5032',
    bezelColor: '#4c301d',
    lightCap: '#fbf5e8',
    lightCapSide: '#dfd2bc',
    accentCap: '#d99b52',
    accentCapSide: '#b07834',
    ink: '#674735',
    accentInk: '#39281e',
    mouseDome: '#f5e5d1',
    mouseShell: '#d99b52',
    mouseWheelWell: '#4a3e36',
    mouseAccent: '#d99b52',
  },
  'dark-geek': {
    caseColor: '#272a32',
    bezelColor: '#16181d',
    lightCap: '#3a3f4b',
    lightCapSide: '#252932',
    accentCap: '#f6d365',
    accentCapSide: '#cca63d',
    ink: '#f5ecd8',
    accentInk: '#413925',
    mouseDome: '#3a3f4b',
    mouseShell: '#f6d365',
    mouseWheelWell: '#22242c',
    mouseAccent: '#f6d365',
  },
};

const alpha = (text: string): KeyDef[] => [...text].map((letter) => [letter, letter.charCodeAt(0)]);

const MAIN: KeyDef[][] = [
  [['Esc', 27], ...alpha('1234567890'), ['−', 189], ['+', 187], ['Back', 8, 2]],
  [['Tab', 9, 1.5], ...alpha('QWERTYUIOP'), ['[', 219], [']', 221], ['\\', 220, 1.5]],
  [['Caps', 20, 1.75], ...alpha('ASDFGHJKL'), [';', 186], ["'", 222], ['Enter', 13, 2.25]],
  [['Shift', 160, 2.25], ...alpha('ZXCVBNM'), [',', 188], ['.', 190], ['/', 191], ['Shift', 161, 2.75]],
  [
    ['Ctrl', 162, 1.25],
    ['Win', 91, 1.25],
    ['Alt', 164, 1.25],
    ['Space', 32, 5.5],
    ['Alt', 165, 1.25],
    ['Fn', 93, 1.25],
    ['←', 37],
    ['↓', 40],
    ['→', 39],
  ],
];

const FUNCTION: KeyDef[] = [
  ['Esc', 27],
  ...Array.from({ length: 12 }, (_, i): KeyDef => [`F${i + 1}`, 112 + i]),
  ['Del', 46],
  ['Ins', 45],
];
const NAV: Array<KeyDef | undefined> = [['Ins', 45], ['PgUp', 33], ['PgDn', 34], ['↑', 38], ['Home', 36]];
const NUMPAD: KeyDef[][] = [
  [['Num', 144], ['/', 111], ['*', 106], ['−', 109]],
  [['7', 103], ['8', 104], ['9', 105], ['+', 107]],
  [['4', 100], ['5', 101], ['6', 102]],
  [['1', 97], ['2', 98], ['3', 99], ['Ent', 108]],
  [['0', 96, 2], ['.', 110]],
];

const MIN_PRESS_DWELL = 0.065;

interface KeyCap25D {
  vk: number;
  label: string;
  side: Side;
  accent: boolean;
  // Normalized tray coordinates: nx in [-widthUnits/2, +widthUnits/2], ny in [-depthRows/2, +depthRows/2]
  nx: number;
  ny: number;
  wUnits: number;
  press: number;
  held: boolean;
  dwell: number;
}

interface MouseButtonState {
  held: boolean;
  dwell: number;
  press: number;
}

function clampDeskScale(value: number): number {
  return Number.isFinite(value) ? Math.min(1.45, Math.max(0.65, value)) : 1.0;
}

function normalizeVk(vk: number): number {
  return vk === 16 ? 160 : vk === 17 ? 162 : vk === 18 ? 164 : vk;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function roundedPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rad);
}

/**
 * Projects tray-local coordinates onto trapezoidal 2.5D desk screen coordinates.
 * Negative depth is the back edge, and X increases toward viewer-right.
 */
function projectTrayPoint(
  cx: number,
  cy: number,
  unitPx: number,
  nx: number,
  ny: number,
  skew: number,
): { x: number; y: number; scale: number } {
  const depthNorm = ny / 3.2; // -1 back (near pet) .. +1 front (near viewer)
  const persp = 1 + depthNorm * skew;
  return {
    x: cx + nx * unitPx * persp,
    y: cy + ny * unitPx * 0.72,
    scale: persp,
  };
}

export class Keyboard25D {
  private layout: KeyboardLayoutId = '65';
  private theme: KeyboardTheme25D = 'cream-65';
  private keys: KeyCap25D[] = [];
  private readonly fallbackKeys = new Map<number, KeyCap25D>();
  private totalWidthUnits = 16.2;
  private totalRows = 5;
  private keyboardScale = 1.0;
  private mouseScale = 1.0;
  private readonly leftBtn: MouseButtonState = { held: false, dwell: 0, press: 0 };
  private readonly rightBtn: MouseButtonState = { held: false, dwell: 0, press: 0 };
  private wheelPhase = 0;
  private wheelVelocity = 0;
  private pointerNX = 0;
  private pointerNY = 0;
  private mouseOffsetX = 0;
  private mouseOffsetY = 0;

  constructor() {
    this.rebuild('65');
  }

  setTheme(theme: KeyboardTheme25D): void {
    this.theme = theme;
  }

  getLayout(): KeyboardLayoutId {
    return this.layout;
  }

  setDeskScale(keyboardScale: number, mouseScale: number): void {
    this.keyboardScale = clampDeskScale(keyboardScale);
    this.mouseScale = clampDeskScale(mouseScale);
  }

  rebuild(layout: KeyboardLayoutId): void {
    this.layout = layout;
    this.keys = [];
    this.fallbackKeys.clear();
    const full = layout === '108';
    const extraRow = layout !== '65';
    const rows: KeyDef[][] = extraRow
      ? [FUNCTION, [['~', 192], ...MAIN[0].slice(1)], ...MAIN.slice(1)]
      : MAIN;
    const widthUnits = full ? 21.5 : 16.2;
    this.totalWidthUnits = widthUnits;
    this.totalRows = rows.length;

    const leftStart = -widthUnits / 2 + 0.28;

    rows.forEach((rowKeys, rIdx) => {
      const ny = (rows.length - 1) * 0.5 - rIdx;
      let cursor = leftStart;
      for (const [label, vk, w = 1] of rowKeys) {
        const nx = -(cursor + w * 0.5);
        const accent = ['Esc', 'Enter', 'Ent', 'Space', '↑', '↓', '←', '→'].includes(label);
        this.keys.push({
          vk,
          label,
          side: nx < 0 ? -1 : 1,
          accent,
          nx,
          ny,
          wUnits: w,
          press: 0,
          held: false,
          dwell: 0,
        });
        cursor += w;
      }

      const mainRow = rIdx - Number(extraRow);
      const nav = NAV[mainRow];
      if (nav && (nav[1] !== 45 || !extraRow)) {
        const [label, vk, w = 1] = nav;
        const nx = -(leftStart + 15 + w * 0.5);
        this.keys.push({
          vk,
          label,
          side: -1,
          accent: ['↑'].includes(label),
          nx,
          ny,
          wUnits: w,
          press: 0,
          held: false,
          dwell: 0,
        });
      }

      const digits = full ? NUMPAD[mainRow] : undefined;
      if (digits) {
        let numCursor = leftStart + 17;
        for (const [label, vk, w = 1] of digits) {
          const nx = -(numCursor + w * 0.5);
          this.keys.push({
            vk,
            label,
            side: -1,
            accent: label === 'Ent',
            nx,
            ny,
            wUnits: w,
            press: 0,
            held: false,
            dwell: 0,
          });
          numCursor += w;
        }
      }
    });
  }

  pressByVk(vk: number, repeat = false): { side: Side; nx: number; ny: number } {
    const normalized = normalizeVk(vk);
    const fallbackSide: Side = /[12345QWERTASDFGZXCVB]/.test(String.fromCharCode(vk)) ? 1 : -1;
    let key = this.keys.find((item) => item.vk === normalized);
    if (!key) {
      key = this.fallbackKeys.get(normalized);
      if (!key) {
        const candidates = this.keys.filter((item) => item.side === fallbackSide);
        key = candidates[Math.floor(Math.random() * candidates.length)];
        if (key) this.fallbackKeys.set(normalized, key);
      }
    }
    if (!key) {
      const nx = fallbackSide * 4;
      return { side: fallbackSide, nx, ny: 0 };
    }
    key.held = true;
    key.dwell = repeat ? Math.max(key.dwell, MIN_PRESS_DWELL) : MIN_PRESS_DWELL;
    key.press = 1;
    return { side: key.side, nx: key.nx, ny: key.ny };
  }

  releaseByVk(vk: number): void {
    const normalized = normalizeVk(vk);
    let released = false;
    for (const key of this.keys) {
      if (key.vk === normalized) {
        key.held = false;
        released = true;
      }
    }
    if (!released) {
      const fb = this.fallbackKeys.get(normalized);
      if (fb) {
        fb.held = false;
        this.fallbackKeys.delete(normalized);
      }
    }
  }

  clearInput(): void {
    for (const input of [...this.keys, this.leftBtn, this.rightBtn]) {
      input.held = false;
      input.dwell = input.press = 0;
    }
    this.fallbackKeys.clear();
    this.wheelVelocity = this.wheelPhase = 0;
  }

  mouseDown(button = 'left'): void {
    const state = button === 'right' ? this.rightBtn : this.leftBtn;
    state.held = true;
    state.dwell = MIN_PRESS_DWELL;
    state.press = 1;
  }

  mouseUp(button = 'left'): void {
    const state = button === 'right' ? this.rightBtn : this.leftBtn;
    state.held = false;
  }

  mouseWheel(delta: number): void {
    this.wheelVelocity += Math.sign(delta) * Math.min(36, Math.max(8, Math.abs(delta) * 0.25));
  }

  pulseMouse(nx: number, ny: number): void {
    this.pointerNX = nx - 0.5;
    this.pointerNY = ny - 0.5;
  }

  isAnimating(): boolean {
    if (this.leftBtn.press > 0.02 || this.rightBtn.press > 0.02 || Math.abs(this.wheelVelocity) > 0.25) {
      return true;
    }
    if (Math.abs(this.mouseOffsetX - this.pointerNX) > 0.015 || Math.abs(this.mouseOffsetY - this.pointerNY) > 0.015) {
      return true;
    }
    return this.keys.some((k) => k.held || k.dwell > 0 || k.press > 0.02);
  }

  step(dt: number): void {
    for (const k of this.keys) {
      k.dwell = Math.max(0, k.dwell - dt);
      if (k.held || k.dwell > 0) {
        k.press = damp(k.press, 1, 28, dt);
        if (k.press > 0.98) k.press = 1;
      } else {
        k.press = Math.max(0, k.press - dt * 9);
      }
    }
    for (const btn of [this.leftBtn, this.rightBtn]) {
      btn.dwell = Math.max(0, btn.dwell - dt);
      if (btn.held || btn.dwell > 0) {
        btn.press = damp(btn.press, 1, 28, dt);
      } else {
        btn.press = Math.max(0, btn.press - dt * 10);
      }
    }
    this.wheelPhase = (this.wheelPhase + this.wheelVelocity * dt) % (Math.PI * 2);
    this.wheelVelocity *= Math.exp(-10 * dt);
    this.mouseOffsetX = damp(this.mouseOffsetX, this.pointerNX, 12, dt);
    this.mouseOffsetY = damp(this.mouseOffsetY, this.pointerNY, 12, dt);
  }

  projectKeyWorld(
    stageCx: number,
    trayCy: number,
    unitPx: number,
    nx: number,
    ny: number,
    skew: number,
  ): { x: number; y: number } {
    const p = projectTrayPoint(stageCx, trayCy, unitPx * this.keyboardScale, nx, ny, skew);
    return { x: p.x, y: p.y };
  }

  draw(
    ctx: CanvasRenderingContext2D,
    trayCx: number,
    trayCy: number,
    baseUnitPx: number,
    skew = 0.075,
  ): void {
    const colors = THEMES[this.theme];
    const unitPx = baseUnitPx * this.keyboardScale;
    const trayW = (this.totalWidthUnits + 0.55) * unitPx;
    const trayD = (this.totalRows * 0.72 + 0.55) * unitPx;

    // 1. Soft contact shadow + beveled 2.5D keyboard tray
    ctx.save();
    const topLeft = projectTrayPoint(trayCx, trayCy, unitPx, -(this.totalWidthUnits + 0.55) * 0.5, -(this.totalRows * 0.5 + 0.36), skew);
    const topRight = projectTrayPoint(trayCx, trayCy, unitPx, (this.totalWidthUnits + 0.55) * 0.5, -(this.totalRows * 0.5 + 0.36), skew);
    const botRight = projectTrayPoint(trayCx, trayCy, unitPx, (this.totalWidthUnits + 0.55) * 0.5, (this.totalRows * 0.5 + 0.36), skew);
    const botLeft = projectTrayPoint(trayCx, trayCy, unitPx, -(this.totalWidthUnits + 0.55) * 0.5, (this.totalRows * 0.5 + 0.36), skew);

    // Desk shadow
    ctx.fillStyle = 'rgba(42, 30, 20, 0.14)';
    ctx.beginPath();
    ctx.ellipse(trayCx, trayCy + trayD * 0.12 + 8 * this.keyboardScale, trayW * 0.53, trayD * 0.56, 0, 0, Math.PI * 2);
    ctx.fill();

    // Front extruded chassis thickness
    const extrude = Math.max(5, unitPx * 0.42);
    ctx.fillStyle = colors.bezelColor;
    ctx.beginPath();
    ctx.moveTo(botLeft.x, botLeft.y);
    ctx.lineTo(botRight.x, botRight.y);
    ctx.lineTo(botRight.x - 1, botRight.y + extrude);
    ctx.lineTo(botLeft.x + 1, botLeft.y + extrude);
    ctx.closePath();
    ctx.fill();

    // Top deck trapezoid
    ctx.fillStyle = colors.caseColor;
    ctx.strokeStyle = '#3b2a24';
    ctx.lineWidth = Math.max(1.3, unitPx * 0.095);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(topLeft.x, topLeft.y);
    ctx.lineTo(topRight.x, topRight.y);
    ctx.lineTo(botRight.x, botRight.y);
    ctx.lineTo(botLeft.x, botLeft.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner recessed bezel frame
    const pad = unitPx * 0.22;
    ctx.fillStyle = colors.bezelColor;
    ctx.globalAlpha = 0.28;
    roundedPath(
      ctx,
      Math.min(topLeft.x, botLeft.x) + pad,
      topLeft.y + pad * 0.65,
      Math.max(topRight.x, botRight.x) - Math.min(topLeft.x, botLeft.x) - pad * 2,
      botLeft.y - topLeft.y - pad * 1.25,
      unitPx * 0.24,
    );
    ctx.fill();
    ctx.globalAlpha = 1;

    // 2. Keycaps drawn back-to-front (higher -Y first -> lower +Y last)
    const sortedKeys = [...this.keys].sort((a, b) => a.ny - b.ny);
    for (const k of sortedKeys) {
      const proj = projectTrayPoint(trayCx, trayCy, unitPx, k.nx, k.ny, skew);
      const kw = (k.wUnits * unitPx - unitPx * 0.12) * proj.scale;
      const kh = unitPx * (0.58 - k.ny * 0.012) * proj.scale;
      const lift = (1 - k.press) * unitPx * 0.14;
      const x = proj.x - kw * 0.5;
      const y = proj.y - kh * 0.5 - lift;
      const sideDepth = Math.max(2, unitPx * 0.18 * (1 - k.press * 0.65));

      // Keycap skirt
      ctx.fillStyle = k.accent ? colors.accentCapSide : colors.lightCapSide;
      roundedPath(ctx, x, y + sideDepth, kw, kh, unitPx * 0.14);
      ctx.fill();

      // Keycap top
      ctx.fillStyle = k.accent ? colors.accentCap : colors.lightCap;
      ctx.strokeStyle = 'rgba(59, 42, 36, 0.68)';
      ctx.lineWidth = Math.max(0.65, unitPx * 0.055);
      roundedPath(ctx, x, y, kw, kh, unitPx * 0.14);
      ctx.fill();
      ctx.stroke();

      // Light catches the far edge of the tapered top surface.
      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      roundedPath(ctx, x + kw * 0.1, y + kh * 0.09, kw * 0.8, kh * 0.09, kh * 0.045);
      ctx.fill();

      // Legend
      if (unitPx >= 8.5) {
        ctx.fillStyle = k.accent ? colors.accentInk : colors.ink;
        ctx.font = `700 ${Math.max(6, Math.round(unitPx * (k.label.length > 2 ? 0.27 : 0.34)))}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.save();
        ctx.translate(proj.x, y + kh * 0.5);
        ctx.rotate(Math.PI);
        ctx.fillText(k.label, 0, 0, kw * 0.86);
        ctx.restore();
      }

      // Active glow halo
      if (k.press > 0.04) {
        ctx.save();
        ctx.globalAlpha = k.press * 0.85;
        ctx.strokeStyle = '#ffe07d';
        ctx.lineWidth = Math.max(1.5, unitPx * 0.11);
        roundedPath(ctx, x - 1, y - 1, kw + 2, kh + 2, unitPx * 0.16);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 224, 125, 0.28)';
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();

    const mouseR = baseUnitPx * 1.44 * this.mouseScale;
    const mouseBaseX = trayCx - trayW * 0.5 - mouseR * 1.23;
    const mouseBaseY = trayCy - unitPx * 0.45;
    const mx = mouseBaseX + this.mouseOffsetX * baseUnitPx * 1.8;
    const my = mouseBaseY + this.mouseOffsetY * baseUnitPx * 1.3;

    this.drawCuteMouse(ctx, mx, my, mouseR, colors);
  }

  private drawCuteMouse(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    r: number,
    colors: ThemeColors,
  ): void {
    ctx.save();
    ctx.translate(mx, my);

    // Contact shadow
    ctx.fillStyle = 'rgba(42, 30, 20, 0.16)';
    ctx.beginPath();
    ctx.ellipse(0, r * 0.34, r * 1.04, r * 0.76, 0, 0, Math.PI * 2);
    ctx.fill();

    // Base chassis rim
    ctx.fillStyle = colors.bezelColor;
    ctx.beginPath();
    ctx.ellipse(0, r * 0.16, r * 0.96, r * 0.78, 0, 0, Math.PI * 2);
    ctx.fill();

    // Smooth egg dome
    const domeGrad = ctx.createRadialGradient(-r * 0.25, -r * 0.35, r * 0.12, 0, 0, r * 1.1);
    domeGrad.addColorStop(0, '#ffffff');
    domeGrad.addColorStop(0.5, colors.mouseDome);
    domeGrad.addColorStop(1, colors.bezelColor);
    ctx.fillStyle = domeGrad;
    ctx.strokeStyle = '#3b2a24';
    ctx.lineWidth = Math.max(1.2, r * 0.085);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.94, r * 0.82, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // The click end points toward the viewer.
    const drawButton = (sideSign: -1 | 1, press: number) => {
      ctx.save();
      const bx = sideSign * r * 0.42;
      const by = r * 0.31 + press * r * 0.08;
      ctx.fillStyle = press > 0.1 ? colors.mouseAccent : colors.mouseDome;
      ctx.strokeStyle = 'rgba(54, 38, 28, 0.22)';
      ctx.lineWidth = Math.max(0.8, r * 0.05);
      ctx.beginPath();
      ctx.ellipse(bx, by, r * 0.34, r * 0.28, sideSign * -0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (press > 0.06) {
        ctx.fillStyle = `rgba(255, 224, 125, ${press * 0.5})`;
        ctx.fill();
      }
      ctx.restore();
    };
    drawButton(1, this.leftBtn.press);
    drawButton(-1, this.rightBtn.press);

    // Center wheel well + spinning scroll wheel
    ctx.fillStyle = colors.mouseWheelWell;
    roundedPath(ctx, -r * 0.11, r * 0.14, r * 0.22, r * 0.34, r * 0.1);
    ctx.fill();
    ctx.fillStyle = '#f6d365';
    roundedPath(ctx, -r * 0.08, r * 0.17, r * 0.16, r * 0.28, r * 0.08);
    ctx.fill();
    // Wheel spin notch
    const notchOffset = Math.sin(this.wheelPhase) * r * 0.08;
    ctx.fillStyle = '#d0a23b';
    ctx.fillRect(-r * 0.06, r * 0.29 + notchOffset, r * 0.12, Math.max(1.5, r * 0.05));

    // The five shell tips point toward the click end.
    ctx.fillStyle = colors.mouseShell;
    ctx.strokeStyle = '#3b2a24';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, r * 0.045);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.94, r * 0.82, 0, Math.PI + 0.31, Math.PI * 2 - 0.31);
    for (let i = 0; i <= 10; i++) {
      const x = (1 - i / 5) * 0.895;
      ctx.lineTo(x * r, (i % 2 === 0 ? -0.29 : -0.15) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }
}
