import type { KeyboardLayoutId } from '../../state/types';
import { mapDeskPointerToStage } from '../deskPointer';
import { DESK_BASE_SCALE, normalizeMouseGap } from '../stage';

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
    caseColor: '#f6f3ec',
    bezelColor: '#e6e1d6',
    lightCap: '#ffffff',
    lightCapSide: '#ede9df',
    accentCap: '#fbecc2',
    accentCapSide: '#eedb9e',
    ink: '#847161',
    accentInk: '#7c6548',
    mouseDome: '#fbf9f4',
    mouseShell: '#fbedc4',
    mouseWheelWell: '#b3a697',
    mouseAccent: '#fae59c',
  },
  'walnut-65': {
    caseColor: '#986c4d',
    bezelColor: '#7a543b',
    lightCap: '#fcf8ef',
    lightCapSide: '#eae0cf',
    accentCap: '#ebc085',
    accentCapSide: '#d6a564',
    ink: '#7d5d49',
    accentInk: '#5c412e',
    mouseDome: '#faf0e3',
    mouseShell: '#ecc288',
    mouseWheelWell: '#8f7868',
    mouseAccent: '#ecc288',
  },
  'dark-geek': {
    caseColor: '#353944',
    bezelColor: '#292c36',
    lightCap: '#4b5160',
    lightCapSide: '#3a3f4c',
    accentCap: '#fae39c',
    accentCapSide: '#e4c772',
    ink: '#f3ede0',
    accentInk: '#5d5139',
    mouseDome: '#4b5160',
    mouseShell: '#fae39c',
    mouseWheelWell: '#363a46',
    mouseAccent: '#fae39c',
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

interface Point {
  x: number;
  y: number;
}

function roundedQuad(points: readonly Point[], radius: number): Path2D {
  const path = new Path2D();
  const [first, second, third, fourth] = points;
  path.moveTo((first.x + second.x) / 2, (first.y + second.y) / 2);
  for (const [corner, next] of [[second, third], [third, fourth], [fourth, first], [first, second]]) {
    path.arcTo(corner.x, corner.y, next.x, next.y, radius);
  }
  path.closePath();
  return path;
}

function fillShaded(
  ctx: CanvasRenderingContext2D,
  path: Path2D,
  color: string,
  gradient: CanvasGradient,
  stops: ReadonlyArray<readonly [number, string]>,
): void {
  ctx.fillStyle = color;
  ctx.fill(path);
  for (const [position, tint] of stops) gradient.addColorStop(position, tint);
  ctx.fillStyle = gradient;
  ctx.fill(path);
}

function contactShadow(
  ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const shadow = ctx.createRadialGradient(0, 0, 0.35, 0, 0, 1);
  shadow.addColorStop(0, 'rgba(45, 33, 23, 0.13)');
  shadow.addColorStop(0.65, 'rgba(45, 33, 23, 0.06)');
  shadow.addColorStop(1, 'rgba(45, 33, 23, 0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

const COMPACT_WIDTH_UNITS = 16.2;
const FULL_WIDTH_UNITS = 21.5;
const TRAY_EDGE_UNITS = 0.55;
const FULL_LAYOUT_FACTOR = 0.96;
const MOUSE_RADIUS_UNITS = 1.95;
// Gap in mouse-radius units, excluding the body width.
const DEFAULT_MOUSE_GAP = 0.24;
const MOUSE_BODY_HALF_WIDTH = 0.85;
const MOUSE_TRAVEL_X = 0.18;
const MOUSE_EDGE_CLEARANCE = 0.94;
const MOUSE_SHADOW_X = 0.06;
const MOUSE_SHADOW_WIDTH = 1.04;
const MOUSE_SHADOW_DEPTH = 0.68;
const MOUSE_SHADOW_Y = 0.28;
const MOUSE_TRAVEL_Y = 0.33;
const MOUSE_Y_ANCHOR = 0.55;
const TRAY_SHADOW_WIDTH = 0.54;
const TRAY_SHADOW_DEPTH = 0.54;
const TRAY_SHADOW_Y = 0.18;
const CHASSIS_HEIGHT = 0.11;
const TRAY_DEPTH_PADDING = 0.36;
const TRAY_PERSPECTIVE_DEPTH = 3.2;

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
  const depthNorm = ny / TRAY_PERSPECTIVE_DEPTH; // -1 back (near pet) .. +1 front (near viewer)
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
  private totalWidthUnits = COMPACT_WIDTH_UNITS;
  private totalRows = 5;
  private keyboardScale = DESK_BASE_SCALE;
  private mouseScale = DESK_BASE_SCALE;
  private mouseGap = 1;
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

  setDeskScale(keyboardScale: number, mouseScale: number, mouseGap: number): void {
    this.keyboardScale = DESK_BASE_SCALE * clampDeskScale(keyboardScale);
    this.mouseScale = DESK_BASE_SCALE * clampDeskScale(mouseScale);
    this.mouseGap = normalizeMouseGap(mouseGap);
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
    const widthUnits = full ? FULL_WIDTH_UNITS : COMPACT_WIDTH_UNITS;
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
    const offset = mapDeskPointerToStage(nx, ny);
    this.pointerNX = offset.x;
    this.pointerNY = offset.y;
  }

  isAnimating(): boolean {
    if (this.leftBtn.press > 0.02 || this.rightBtn.press > 0.02 || Math.abs(this.wheelVelocity) > 0.25) {
      return true;
    }
    if (Math.abs(this.mouseOffsetX - this.pointerNX) > 0.03 || Math.abs(this.mouseOffsetY - this.pointerNY) > 0.03) {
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

  private mouseRestOffset(): number {
    return MOUSE_BODY_HALF_WIDTH + DEFAULT_MOUSE_GAP * this.mouseGap;
  }

  getDeskGeometry(mouseUnitPx: number, skew: number) {
    const unitPx = mouseUnitPx * (this.layout === '108' ? FULL_LAYOUT_FACTOR : 1);
    const scaledUnitPx = unitPx * this.keyboardScale;
    const halfWidth = (this.totalWidthUnits + TRAY_EDGE_UNITS) * scaledUnitPx / 2;
    const halfDepth = this.totalRows / 2 + TRAY_DEPTH_PADDING;
    const fullRows = MAIN.length + 1;
    const fullHalfDepth = fullRows / 2 + TRAY_DEPTH_PADDING;
    const fullScaledUnitPx = mouseUnitPx * FULL_LAYOUT_FACTOR * this.keyboardScale;
    const mouseR = mouseUnitPx * MOUSE_RADIUS_UNITS * this.mouseScale;
    const mouseFrontExtent = MOUSE_TRAVEL_Y + Math.max(
      1,
      MOUSE_SHADOW_Y + MOUSE_SHADOW_DEPTH,
    );
    const calcFrontDepth = (rows: number, scalePx: number) => Math.max(
      (rows * 0.72 + 0.55) * scalePx * (TRAY_SHADOW_Y + TRAY_SHADOW_DEPTH),
      ((rows / 2 + TRAY_DEPTH_PADDING) * 0.72 + CHASSIS_HEIGHT) * scalePx,
      mouseR * mouseFrontExtent - Math.min(scalePx, mouseUnitPx * 1.15) * MOUSE_Y_ANCHOR,
    );
    const mouseLeftExtent = MOUSE_SHADOW_WIDTH - MOUSE_SHADOW_X;
    const horizontalBounds = (width: number, depth: number) => {
      const frontEdge = width * (1 + depth / TRAY_PERSPECTIVE_DEPTH * skew);
      return {
        left: Math.max(
          width + mouseR * (this.mouseRestOffset() + MOUSE_TRAVEL_X + mouseLeftExtent),
          frontEdge + mouseR * (MOUSE_EDGE_CLEARANCE + mouseLeftExtent),
        ),
        right: Math.max(frontEdge, 2 * width * TRAY_SHADOW_WIDTH),
      };
    };
    const bounds = horizontalBounds(halfWidth, halfDepth);
    const fullHalfWidth = (FULL_WIDTH_UNITS + TRAY_EDGE_UNITS) * fullScaledUnitPx / 2;
    const fullBounds = horizontalBounds(fullHalfWidth, fullHalfDepth);
    const maxBackDepth = fullHalfDepth * fullScaledUnitPx * 0.72;
    const maxFrontDepth = calcFrontDepth(fullRows, fullScaledUnitPx);

    return {
      unitPx,
      ...bounds,
      // Fit all layouts to the same stage scale so changing layouts keeps the mouse size.
      maxWidth: fullBounds.left + fullBounds.right,
      backDepth: halfDepth * scaledUnitPx * 0.72,
      frontDepth: calcFrontDepth(this.totalRows, scaledUnitPx),
      maxBackDepth,
      maxFrontDepth,
    };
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
    skew: number,
    mouseUnitPx: number,
  ): void {
    const colors = THEMES[this.theme];
    const unitPx = baseUnitPx * this.keyboardScale;
    const trayW = (this.totalWidthUnits + TRAY_EDGE_UNITS) * unitPx;
    const trayD = (this.totalRows * 0.72 + 0.55) * unitPx;

    const halfWidth = (this.totalWidthUnits + TRAY_EDGE_UNITS) / 2;
    const halfDepth = this.totalRows / 2 + TRAY_DEPTH_PADDING;
    const project = (nx: number, ny: number): Point => projectTrayPoint(trayCx, trayCy, unitPx, nx, ny, skew);
    const corners = (x: number, y: number, w: number, d: number, elevation = 0): Point[] =>
      [[x - w, y - d], [x + w, y - d], [x + w, y + d], [x - w, y + d]].map(([nx, ny]) => {
        const point = project(nx, ny);
        return { x: point.x, y: point.y - elevation };
      });
    const [backLeft, backRight, frontRight, frontLeft] = corners(0, 0, halfWidth, halfDepth);
    const chassisHeight = unitPx * CHASSIS_HEIGHT;

    ctx.save();
    contactShadow(ctx, trayCx, trayCy + trayD * TRAY_SHADOW_Y, trayW * TRAY_SHADOW_WIDTH, trayD * TRAY_SHADOW_DEPTH);
    const baseShell = roundedQuad(corners(0, 0, halfWidth, halfDepth, -chassisHeight), unitPx * 0.27);
    fillShaded(ctx, baseShell, colors.caseColor,
      ctx.createLinearGradient(0, backLeft.y, 0, frontLeft.y + chassisHeight), [
        [0, 'rgba(60,48,38,0.06)'],
        [1, 'rgba(60,48,38,0.11)'],
      ]);

    const deck = roundedQuad([backLeft, backRight, frontRight, frontLeft], unitPx * 0.27);
    fillShaded(ctx, deck, colors.caseColor, ctx.createLinearGradient(0, backLeft.y, 0, frontLeft.y), [
      [0, 'rgba(255,255,255,0.18)'],
      [1, 'rgba(255,255,255,0)'],
    ]);

    const plate = roundedQuad(corners(0, 0, halfWidth - 0.18, halfDepth - 0.19), unitPx * 0.18);
    ctx.fillStyle = colors.bezelColor;
    ctx.fill(plate);

    for (const k of [...this.keys].reverse()) {
      const center = project(k.nx, k.ny);
      const halfCap = k.wUnits / 2;
      const lift = unitPx * (0.065 - k.press * 0.045);
      const base = roundedQuad(corners(k.nx, k.ny, halfCap - 0.08, 0.39), unitPx * 0.11);
      const top = roundedQuad(corners(k.nx, k.ny, halfCap - 0.095, 0.37, lift), unitPx * 0.10);

      ctx.fillStyle = k.accent ? colors.accentCapSide : colors.lightCapSide;
      ctx.fill(base);
      ctx.fillStyle = k.accent ? colors.accentCap : colors.lightCap;
      ctx.fill(top);

      if (k.press > 0) {
        ctx.save();
        ctx.clip(top);
        ctx.translate(center.x, center.y - lift);
        ctx.scale((halfCap - 0.06) * unitPx, unitPx * 0.38);
        const glow = ctx.createRadialGradient(0, -0.14, 0, 0, 0, 1.2);
        glow.addColorStop(0, colors.mouseAccent);
        glow.addColorStop(1, 'rgba(250,229,156,0.06)');
        ctx.globalAlpha *= k.press * 0.85;
        ctx.fillStyle = glow;
        ctx.fillRect(-1.2, -1.2, 2.4, 2.4);
        ctx.restore();
      }

      if (unitPx >= 8.5) {
        ctx.save();
        ctx.translate(center.x, center.y - lift);
        ctx.rotate(Math.PI);
        ctx.fillStyle = k.accent ? colors.accentInk : colors.ink;
        ctx.font = `600 ${Math.max(6, Math.round(unitPx * (k.label.length > 2 ? 0.26 : 0.33)))}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(k.label, 0, 0, (k.wUnits - 0.25) * unitPx);
        ctx.restore();
      }
    }
    ctx.restore();

    const mouseR = mouseUnitPx * MOUSE_RADIUS_UNITS * this.mouseScale;
    const mouseBaseY = trayCy - Math.min(unitPx, mouseUnitPx * 1.15) * MOUSE_Y_ANCHOR;
    const toTrayNy = (y: number) =>
      Math.max(-halfDepth, Math.min(halfDepth, (y - trayCy) / (unitPx * 0.72)));
    const mouseBaseX = project(-halfWidth, toTrayNy(mouseBaseY)).x - mouseR * this.mouseRestOffset();
    const mouseX = Math.max(-1, Math.min(1, this.mouseOffsetX));
    const mouseY = Math.max(-1, Math.min(1, this.mouseOffsetY));
    const my = mouseBaseY + mouseY * mouseR * MOUSE_TRAVEL_Y;
    const mouseRowLeftX = project(-halfWidth, toTrayNy(my + mouseR * 0.35)).x;
    const mx = Math.min(
      mouseBaseX + mouseX * mouseR * MOUSE_TRAVEL_X,
      mouseRowLeftX - mouseR * MOUSE_EDGE_CLEARANCE,
    );

    this.drawCuteMouse(ctx, mx, my, mouseR, colors);
  }

  private drawCuteMouse(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    r: number,
    colors: ThemeColors,
  ): void {
    contactShadow(ctx, mx + r * MOUSE_SHADOW_X, my + r * MOUSE_SHADOW_Y,
      r * MOUSE_SHADOW_WIDTH, r * MOUSE_SHADOW_DEPTH);
    ctx.save();
    ctx.translate(mx, my);
    ctx.scale(r, r);

    const pebble = new Path2D();
    pebble.moveTo(0, -1);
    pebble.bezierCurveTo(0.55, -1.01, 0.84, -0.70, 0.85, -0.11);
    pebble.bezierCurveTo(0.88, 0.45, 0.63, 1, 0, 1);
    pebble.bezierCurveTo(-0.63, 1, -0.88, 0.45, -0.85, -0.11);
    pebble.bezierCurveTo(-0.84, -0.70, -0.55, -1.01, 0, -1);
    pebble.closePath();

    const domeLight = ctx.createRadialGradient(-0.27, -0.42, 0.06, -0.16, -0.24, 1.32);
    fillShaded(ctx, pebble, colors.mouseDome, domeLight, [
      [0, 'rgba(255,255,255,0.18)'],
      [0.65, 'rgba(255,255,255,0)'],
      [1, 'rgba(69,54,44,0.05)'],
    ]);
    ctx.clip(pebble);

    const crack = new Path2D();
    crack.moveTo(-0.88, -0.57);
    for (const [x, y, nextX, nextY] of [
      [-0.64, -0.42, -0.36, -0.66],
      [-0.36, -0.66, 0, -0.44],
      [0, -0.44, 0.36, -0.66],
      [0.36, -0.66, 0.64, -0.42],
      [0.64, -0.42, 0.88, -0.57],
    ]) {
      crack.arcTo(x, y, nextX, nextY, 0.024);
    }
    crack.lineTo(0.88, -0.57);

    const shell = new Path2D(crack);
    shell.lineTo(1, -1.06);
    shell.lineTo(-1, -1.06);
    shell.closePath();
    fillShaded(ctx, shell, colors.mouseShell, ctx.createRadialGradient(-0.24, -0.78, 0.08, 0, -0.68, 0.95), [
      [0, 'rgba(255,255,255,0.16)'],
      [0.7, 'rgba(255,255,255,0)'],
      [1, 'rgba(102,64,21,0.05)'],
    ]);

    const seamSegments = [
      [-1, this.rightBtn.press],
      [1, this.leftBtn.press],
    ] as const;
    for (const [side, press] of seamSegments) {
      const drop = press * 0.032;
      ctx.save();
      ctx.scale(side, 1);
      const panelSeam = new Path2D();
      panelSeam.moveTo(0, 0.11);
      panelSeam.bezierCurveTo(0.32, 0.11, 0.62, 0.21 + drop, 0.82, 0.38 + drop);
      const panel = new Path2D(panelSeam);
      panel.lineTo(1, 1.12);
      panel.lineTo(0, 1.12);
      panel.closePath();

      if (press > 0) {
        ctx.save();
        ctx.clip(panel);
        ctx.globalAlpha *= press * 0.42;
        const glow = ctx.createRadialGradient(0.40, 0.41 + drop, 0.02, 0.40, 0.41 + drop, 0.58);
        glow.addColorStop(0, colors.mouseAccent);
        glow.addColorStop(1, 'rgba(250,229,156,0)');
        ctx.fillStyle = glow;
        ctx.fill(panel);
        ctx.restore();
      }
      ctx.lineWidth = 0.013;
      ctx.strokeStyle = 'rgba(73,58,45,0.12)';
      ctx.stroke(panelSeam);
      ctx.restore();
    }

    ctx.lineWidth = 0.013;
    ctx.strokeStyle = 'rgba(73,58,45,0.13)';
    ctx.beginPath();
    ctx.moveTo(0, 0.11);
    ctx.lineTo(0, 0.96);
    ctx.stroke();

    const well = new Path2D();
    well.roundRect(-0.125, 0.30, 0.25, 0.51, 0.125);
    ctx.fillStyle = colors.mouseWheelWell;
    ctx.fill(well);

    const wheel = new Path2D();
    wheel.roundRect(-0.078, 0.385, 0.156, 0.35, 0.078);
    ctx.fillStyle = colors.mouseAccent;
    ctx.fill(wheel);
    ctx.clip(wheel);
    for (let i = 0; i < 4; i++) {
      const angle = i * Math.PI / 2 + this.wheelPhase;
      const visibility = Math.cos(angle);
      if (visibility <= 0) continue;
      const y = 0.56 + Math.sin(angle) * 0.155;
      ctx.beginPath();
      ctx.moveTo(-0.048, y);
      ctx.lineTo(0.048, y);
      ctx.lineWidth = 0.014;
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(160,125,65,${visibility * 0.16})`;
      ctx.stroke();
    }

    ctx.restore();
  }
}
