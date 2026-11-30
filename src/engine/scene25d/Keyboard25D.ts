import type { KeyboardLayoutId } from '../../state/types';
import { mapDeskPointerToStage } from '../deskPointer';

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
const MOUSE_GAP_FACTOR = 1.03;
const MOUSE_TRAVEL_X = 0.18;
const MOUSE_EDGE_CLEARANCE = 0.94;
const MOUSE_SHADOW_X = 0.06;
const MOUSE_SHADOW_WIDTH = 1.04;
const MOUSE_SHADOW_DEPTH = 0.68;
const MOUSE_SHADOW_Y = 0.32;
const MOUSE_TRAVEL_Y = 0.33;
const MOUSE_BASE_THICKNESS = 0.032;
const MOUSE_Y_ANCHOR = 0.55;
const TRAY_SHADOW_WIDTH = 0.55;
const TRAY_SHADOW_DEPTH = 0.58;
const TRAY_SHADOW_Y = 0.20;
const CHASSIS_HEIGHT = 0.16;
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
      1 + MOUSE_BASE_THICKNESS,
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
          width + mouseR * (MOUSE_GAP_FACTOR + MOUSE_TRAVEL_X + mouseLeftExtent),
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
    const footLeft = { x: frontLeft.x + unitPx * 0.17, y: frontLeft.y + chassisHeight };
    const footRight = { x: frontRight.x - unitPx * 0.17, y: footLeft.y };

    ctx.save();
    contactShadow(ctx, trayCx, trayCy + trayD * TRAY_SHADOW_Y, trayW * TRAY_SHADOW_WIDTH, trayD * TRAY_SHADOW_DEPTH);
    const wallStops = [[0, 'rgba(255,255,255,0.12)'], [1, 'rgba(40,30,25,0.18)']] as const;
    for (const wall of [
      [backLeft, frontLeft, footLeft, { x: backLeft.x + unitPx * 0.16, y: backLeft.y + chassisHeight * 0.7 }],
      [frontRight, backRight, { x: backRight.x - unitPx * 0.16, y: backRight.y + chassisHeight * 0.7 }, footRight],
      [frontLeft, frontRight, footRight, footLeft],
    ]) {
      fillShaded(ctx, roundedQuad(wall, unitPx * 0.04), colors.caseColor,
        ctx.createLinearGradient(0, frontLeft.y - unitPx * 0.15, 0, footLeft.y), wallStops);
    }

    const deck = roundedQuad([backLeft, backRight, frontRight, frontLeft], unitPx * 0.27);
    fillShaded(ctx, deck, colors.caseColor, ctx.createLinearGradient(0, backLeft.y, 0, frontLeft.y), [
      [0, 'rgba(255,255,255,0.26)'],
      [0.18, 'rgba(255,255,255,0.10)'],
      [0.91, 'rgba(50,35,26,0.05)'],
      [1, 'rgba(255,255,255,0.14)'],
    ]);

    const plate = roundedQuad(corners(0, 0, halfWidth - 0.18, halfDepth - 0.19), unitPx * 0.18);
    const recess = ctx.createLinearGradient(0, backLeft.y, 0, frontLeft.y);
    fillShaded(ctx, plate, colors.bezelColor, recess, [
      [0, 'rgba(26,22,20,0.22)'],
      [0.14, 'rgba(26,22,20,0.11)'],
      [0.94, 'rgba(26,22,20,0.11)'],
      [1, 'rgba(26,22,20,0.18)'],
    ]);

    for (const k of [...this.keys].reverse()) {
      const center = project(k.nx, k.ny);
      const halfCap = k.wUnits / 2;
      const lift = unitPx * (0.10 - k.press * 0.065);
      const skirtCorners = corners(k.nx, k.ny, halfCap - 0.055, 0.43);
      skirtCorners[0].y -= lift * 0.65;
      skirtCorners[1].y -= lift * 0.65;
      const skirt = roundedQuad(skirtCorners, unitPx * 0.12);
      const top = roundedQuad(corners(k.nx, k.ny, halfCap - 0.105, 0.36, lift), unitPx * 0.105);
      const topY = center.y - lift - unitPx * 0.26;
      const bottomY = center.y + unitPx * 0.31;

      ctx.fillStyle = 'rgba(27,21,19,0.08)';
      ctx.fill(roundedQuad(corners(k.nx, k.ny + 0.02, halfCap - 0.04, 0.44), unitPx * 0.12));
      fillShaded(ctx, skirt, k.accent ? colors.accentCapSide : colors.lightCapSide,
        ctx.createLinearGradient(0, topY, 0, bottomY), [
          [0, 'rgba(255,255,255,0.14)'],
          [0.65, 'rgba(52,37,29,0)'],
          [1, 'rgba(52,37,29,0.13)'],
        ]);
      fillShaded(ctx, top, k.accent ? colors.accentCap : colors.lightCap,
        ctx.createLinearGradient(0, topY, 0, bottomY - lift), [
          [0, 'rgba(255,255,255,0.22)'],
          [0.14, 'rgba(255,255,255,0.05)'],
          [0.68, 'rgba(255,255,255,0)'],
          [1, 'rgba(68,49,28,0.04)'],
        ]);

      if (k.press > 0) {
        ctx.save();
        ctx.clip(top);
        ctx.translate(center.x, center.y - lift);
        ctx.scale((halfCap - 0.06) * unitPx, unitPx * 0.38);
        const glow = ctx.createRadialGradient(0, -0.14, 0, 0, 0, 1.2);
        glow.addColorStop(0, '#ffe07d');
        glow.addColorStop(1, 'rgba(255,224,125,0.06)');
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
        ctx.font = `700 ${Math.max(6, Math.round(unitPx * (k.label.length > 2 ? 0.27 : 0.34)))}px -apple-system, BlinkMacSystemFont, sans-serif`;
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
    const mouseBaseX = project(-halfWidth, toTrayNy(mouseBaseY)).x - mouseR * MOUSE_GAP_FACTOR;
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

    ctx.save();
    ctx.translate(0, MOUSE_BASE_THICKNESS);
    fillShaded(ctx, pebble, '#b9a78a', ctx.createLinearGradient(0, 0.37, 0, 1.03), [
      [0, 'rgba(255,247,226,0.20)'],
      [1, 'rgba(54,41,31,0.15)'],
    ]);
    ctx.restore();

    const domeLight = ctx.createRadialGradient(-0.27, -0.42, 0.06, -0.16, -0.24, 1.32);
    fillShaded(ctx, pebble, colors.mouseDome, domeLight, [
      [0, 'rgba(255,255,255,0.25)'],
      [0.55, 'rgba(255,255,255,0.04)'],
      [0.81, 'rgba(69,54,44,0.04)'],
      [1, 'rgba(69,54,44,0.11)'],
    ]);
    ctx.clip(pebble);

    // The crack has five rounded tips, with the outer tips following the shoulders.
    const crack = new Path2D();
    crack.moveTo(-0.84, -0.57);
    for (const [x, y, nextX, nextY] of [
      [-0.74, -0.39, -0.52, -0.68],
      [-0.52, -0.68, -0.41, -0.45],
      [-0.41, -0.45, -0.19, -0.69],
      [-0.19, -0.69, 0, -0.46],
      [0, -0.46, 0.19, -0.69],
      [0.19, -0.69, 0.41, -0.45],
      [0.41, -0.45, 0.52, -0.68],
      [0.52, -0.68, 0.74, -0.39],
      [0.74, -0.39, 0.84, -0.57],
    ]) {
      crack.arcTo(x, y, nextX, nextY, 0.016);
    }
    crack.lineTo(0.84, -0.57);

    const shell = new Path2D(crack);
    shell.lineTo(1, -1.06);
    shell.lineTo(-1, -1.06);
    shell.closePath();
    ctx.lineWidth = 0.7 / r;
    ctx.strokeStyle = 'rgba(87,58,32,0.18)';
    ctx.stroke(crack);
    fillShaded(ctx, shell, colors.mouseShell, ctx.createRadialGradient(-0.27, -0.79, 0.08, 0, -0.68, 0.93), [
      [0, 'rgba(255,255,255,0.24)'],
      [0.57, 'rgba(255,255,255,0.05)'],
      [1, 'rgba(102,64,21,0.11)'],
    ]);
    ctx.save();
    ctx.clip(shell);
    ctx.translate(0, -0.016);
    ctx.strokeStyle = 'rgba(255,249,210,0.32)';
    ctx.stroke(crack);
    ctx.restore();

    const seamSegments = [
      [-1, this.rightBtn.press],
      [1, this.leftBtn.press],
    ] as const;
    for (const [side, press] of seamSegments) {
      const drop = press * 0.047;
      ctx.save();
      ctx.scale(side, 1);
      const panelSeam = new Path2D();
      panelSeam.moveTo(0, 0.085);
      panelSeam.bezierCurveTo(0.30, 0.085, 0.62, 0.185 + drop, 0.83, 0.40 + drop);
      const panel = new Path2D(panelSeam);
      panel.lineTo(1, 1.12);
      panel.lineTo(0, 1.12);
      panel.closePath();
      const panelShade = ctx.createLinearGradient(0, 0.09, 0, 1);
      panelShade.addColorStop(0, `rgba(255,255,255,${0.16 - press * 0.10})`);
      panelShade.addColorStop(0.76, 'rgba(255,255,255,0)');
      panelShade.addColorStop(1, 'rgba(88,61,40,0.06)');
      ctx.fillStyle = panelShade;
      ctx.fill(panel);

      if (press > 0) {
        ctx.save();
        ctx.clip(panel);
        ctx.globalAlpha *= press * 0.47;
        const glow = ctx.createRadialGradient(0.40, 0.41 + drop, 0.02, 0.40, 0.41 + drop, 0.58);
        glow.addColorStop(0, colors.mouseAccent);
        glow.addColorStop(1, 'rgba(246,211,101,0)');
        ctx.fillStyle = glow;
        ctx.fill(panel);
        ctx.restore();
      }
      ctx.lineWidth = 0.018 + drop * 0.16;
      ctx.strokeStyle = 'rgba(73,58,45,0.26)';
      ctx.stroke(panelSeam);
      ctx.restore();
    }

    ctx.lineWidth = 0.018;
    ctx.strokeStyle = 'rgba(73,58,45,0.28)';
    ctx.beginPath();
    ctx.moveTo(0, 0.085);
    ctx.lineTo(0, 1);
    ctx.stroke();

    const well = new Path2D();
    well.moveTo(0, 0.28);
    well.bezierCurveTo(0.051, 0.33, 0.136, 0.43, 0.135, 0.57);
    well.bezierCurveTo(0.136, 0.70, 0.076, 0.79, 0, 0.83);
    well.bezierCurveTo(-0.076, 0.79, -0.136, 0.70, -0.135, 0.57);
    well.bezierCurveTo(-0.136, 0.43, -0.051, 0.33, 0, 0.28);
    well.closePath();
    fillShaded(ctx, well, colors.mouseWheelWell, ctx.createLinearGradient(0, 0.28, 0.04, 0.83), [
      [0, 'rgba(60,40,24,0.40)'],
      [0.69, 'rgba(60,40,24,0.18)'],
      [1, 'rgba(255,236,191,0.15)'],
    ]);

    const wheel = new Path2D();
    wheel.roundRect(-0.078, 0.385, 0.156, 0.36, 0.078);
    const yolkLight = ctx.createRadialGradient(-0.024, 0.46, 0.012, -0.018, 0.52, 0.24);
    fillShaded(ctx, wheel, '#f6d365', yolkLight, [
      [0, 'rgba(255,250,212,0.66)'],
      [0.47, 'rgba(255,233,154,0.21)'],
      [1, 'rgba(142,92,20,0.36)'],
    ]);
    ctx.clip(wheel);
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4 + this.wheelPhase;
      const visibility = Math.cos(angle);
      if (visibility <= 0) continue;
      const y = 0.565 + Math.sin(angle) * 0.166;
      ctx.beginPath();
      ctx.moveTo(-0.062, y + 0.01);
      ctx.quadraticCurveTo(0, y - 0.013, 0.062, y + 0.01);
      ctx.lineWidth = 0.012;
      ctx.strokeStyle = `rgba(151,101,29,${visibility * 0.26})`;
      ctx.stroke();
    }

    ctx.restore();
  }
}
