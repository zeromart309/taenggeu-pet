import { deskThemes, type DeskChannel } from '../../workshop/deskThemes';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { KeyboardLayoutId } from '../../state/types';
import { mapDeskPointerToStage } from '../deskPointer';
import { DESK_BASE_SCALE, normalizeMouseGap } from '../stage';
import {
  CUTE_MOUSE_RADIUS,
  CuteEggMouse,
  type CuteMouseButtonState,
} from './CuteMouse';

type Side = -1 | 1;
type Key = [legend: string, vk: number, width?: number];
type Cap = 'main' | 'accent' | 'modifier' | 'trim' | 'arrow';

function capGroup(label: string, vk: number): Cap {
  if (label === 'Esc' || label === 'Enter') return 'accent';
  if (label === 'Space' || vk >= 37 && vk <= 40) return 'arrow';
  if (['Ins', 'PgUp', 'PgDn', 'Home', 'Del'].includes(label)) return 'trim';
  return label.length > 1 || vk >= 106 && vk <= 111 ? 'modifier' : 'main';
}

function capMaterial() {
  return { surface: new THREE.MeshStandardMaterial({ roughness: .53 }), ink: new THREE.Color() };
}

const PITCH = .142;
const ROW = .155;
const BASE_Y = .075;
const TRAY_HALF_H = .113 / 2;
const DESK_KB_BASE_SCALE = .74;
const FULL_LAYOUT_FACTOR = .94;
const DESK_MOUSE_BASE_SCALE = 1.24;
const MOUSE_TRAVEL_X = .05;
const DEFAULT_MOUSE_GAP = .114;
const MOUSE_TRAVEL_Z = .04;
const MIN_PRESS_DWELL = .065;
const HIGHLIGHT_POOL_SIZE = 16;

const THEMES = {
  'cream-65': [0xf3eee2, 0xffffff, 0xf7df9c, 0xf7f4ec, 0x66513f, 0x62492e],
  'walnut-65': [0x7c5032, 0xfbf5e8, 0xd99b52, 0xebd8be, 0x674735, 0x39281e],
  'dark-geek': [0x272a32, 0x3a3f4b, 0xf6d365, 0x323640, 0xf5ecd8, 0x413925],
};

function deskColor(id: string, tints: Record<string, string>) {
  const desk = deskThemes.get(id);
  return (channel: DeskChannel, fallback: number) => {
    if (!desk) return fallback;
    const hex = /^#[0-9a-f]{6}$/i.test(tints[channel]) ? tints[channel] : desk.colors[channel];
    return parseInt(hex.slice(1), 16);
  };
}

const alpha = (text: string): Key[] => [...text].map((letter) => [letter, letter.charCodeAt(0)]);
const MAIN: Key[][] = [
  [['Esc', 27], ...alpha('1234567890'), ['−', 189], ['+', 187], ['Backspace', 8, 2]],
  [['Tab', 9, 1.5], ...alpha('QWERTYUIOP'), ['[', 219], [']', 221], ['\\', 220, 1.5]],
  [['Caps', 20, 1.75], ...alpha('ASDFGHJKL'), [';', 186], ["'", 222], ['Enter', 13, 2.25]],
  [['Shift', 160, 2.25], ...alpha('ZXCVBNM'), [',', 188], ['.', 190], ['/', 191], ['Shift', 161, 2.75]],
  [['Ctrl', 162, 1.25], ['Win', 91, 1.25], ['Alt', 164, 1.25], ['Space', 32, 5.5],
    ['Alt', 165, 1.25], ['Fn', 93, 1.25], ['←', 37], ['↓', 40], ['→', 39]],
];
const FUNCTION: Key[] = [['Esc', 27], ...Array.from({ length: 12 }, (_, i): Key => [`F${i + 1}`, 112 + i]), ['Del', 46], ['Ins', 45]];
const NAV: Array<Key | undefined> = [['Ins', 45], ['PgUp', 33], ['PgDn', 34], ['↑', 38], ['Home', 36]];
const NUMPAD: Key[][] = [
  [['Num', 144], ['/', 111], ['*', 106], ['−', 109]],
  [['7', 103], ['8', 104], ['9', 105], ['+', 107]],
  [['4', 100], ['5', 101], ['6', 102]],
  [['1', 97], ['2', 98], ['3', 99], ['Enter', 108]],
  [['0', 96, 2], ['.', 110]],
];

const KEY_LABELS = new Map<number, string>(
  [...MAIN.flat(), ...FUNCTION, ...NUMPAD.flat(), ...NAV.flatMap((key) => key ? [key] : [])]
    .map(([label, vk]) => [vk, label]),
);
for (const [vk, label] of [
  [35, 'End'], [92, 'Win'], [145, 'Scroll Lock'], [163, 'Ctrl'], [187, '='],
  [192, '`'], [0x10d, 'Enter'], [0x13f, 'Fn'],
] as const) KEY_LABELS.set(vk, label);

export function keyBubbleLabel(vk: number, macOS: boolean): string | undefined {
  const normalized = normalizeVk(vk);
  if (macOS && (normalized === 91 || normalized === 92)) return '⌘';
  if (macOS && (normalized === 164 || normalized === 165)) return '⌥';
  return KEY_LABELS.get(normalized);
}

interface KeyCapRuntime {
  vk: number;
  side: Side;
  mesh: THREE.Mesh;
  press: number;
  held: boolean;
  dwell: number;
  width: number;
  slope: number;
}

interface HighlightSlot {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
}

function clampDeskScale(value: number): number {
  return Number.isFinite(value) ? Math.min(1.45, Math.max(0.65, value)) : 1.0;
}

function normalizeVk(vk: number): number {
  return vk === 16 ? 160 : vk === 17 ? 162 : vk === 18 ? 164 : vk;
}

function makeHighlightTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  const grad = ctx.createRadialGradient(64, 64, 24, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 244, 196, 0.08)');
  grad.addColorStop(0.68, 'rgba(255, 224, 128, 0.34)');
  grad.addColorStop(1, 'rgba(255, 212, 92, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = 'rgba(255, 232, 146, 0.95)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.roundRect(12, 12, 104, 104, 18);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function capGeometry(width: number, slope: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const positions: number[] = [];
  const indices: number[] = [];
  // Broad base, tapered walls, narrow bevel, and a shallow sculpted top.
  const rings = [[0, .002], [.009, .038], [.016, .046], [.026, .044]];
  for (const [inset, y] of rings) {
    const x = width / 2 - inset;
    const z = .063 - inset;
    for (const [px, pz] of [[-x, -z], [-x, z], [x, z], [x, -z]]) {
      positions.push(px, y + pz * slope, pz);
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < 4; i++) {
      const a = r * 4 + i;
      const b = r * 4 + (i + 1) % 4;
      indices.push(a, b, b + 4, a, b + 4, a + 4);
    }
  }
  indices.push(12, 13, 14, 12, 14, 15);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  const flat = geometry.toNonIndexed();
  geometry.dispose();
  flat.computeVertexNormals();
  return flat;
}

export class KeyboardStage {
  readonly group = new THREE.Group();
  private readonly tray = new THREE.Group();
  private readonly cuteMouse: CuteEggMouse;
  private readonly mouse: THREE.Group;
  private readonly highlightGroup = new THREE.Group();
  private readonly chassis = new THREE.MeshStandardMaterial({ roughness: .65 });
  private readonly bezel = new THREE.MeshStandardMaterial({ roughness: .72 });
  private readonly caps = {
    main: capMaterial(), accent: capMaterial(), modifier: capMaterial(), trim: capMaterial(), arrow: capMaterial(),
  };
  private readonly highlightTex = makeHighlightTexture();
  private readonly highlightPool: HighlightSlot[] = [];
  private readonly legends = new Map<string, THREE.CanvasTexture>();
  private readonly legendGeometry = new THREE.PlaneGeometry(1, 1);
  private readonly fallbackKeys = new Map<number, KeyCapRuntime>();
  private keys: KeyCapRuntime[] = [];
  private currentLayout: KeyboardLayoutId = '65';
  private horizontal = false;
  private trayWidth = 16.2 * PITCH;
  private gingham = false;
  private trayDepth = 5 * ROW + .07;
  private keyboardScale = 1.0;
  private mouseScale = 1.0;
  private mouseGap = 1;
  private mouseBaseX = 0;
  private readonly mouseBaseY = 0;
  private mouseBaseZ = 0;
  private readonly leftBtnState: CuteMouseButtonState = { held: false, dwell: 0, press: 0 };
  private readonly rightBtnState: CuteMouseButtonState = { held: false, dwell: 0, press: 0 };
  private readonly middleBtnState: CuteMouseButtonState = { held: false, dwell: 0, press: 0 };
  private readonly pointerTarget = new THREE.Vector2();

  constructor(onReady?: () => void, private readonly keyShadows = true) {
    this.cuteMouse = new CuteEggMouse(onReady);
    this.mouse = this.cuteMouse.group;
    this.group.position.set(.14, 0, .66);
    this.tray.rotation.y = Math.PI;
    // The native mouse click end is +Z, with its left button at +X.
    this.mouse.rotation.y = 0;

    for (let i = 0; i < HIGHLIGHT_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.highlightTex,
        color: 0xffe07d,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.legendGeometry, mat);
      mesh.visible = false;
      this.highlightPool.push({ mesh });
      this.highlightGroup.add(mesh);
    }

    this.group.add(this.tray, this.mouse);
    this.setTheme('cream-65');
    this.rebuild('65');
  }

  setTheme(id: string, tints: Record<string, string> = {}, mouseId = id): void {
    const desk = deskThemes.get(id);
    const theme = id === 'walnut-65' || id === 'dark-geek' ? id : 'cream-65';
    const [caseColor, light, accent, , ink, accentInk] = THEMES[theme];
    const color = deskColor(id, tints);
    const paint = (group: Cap, hex: number, legacyInk: number) => {
      const { surface, ink } = this.caps[group];
      surface.color.setHex(hex);
      const { r, g, b } = surface.color;
      const luminance = .2126 * r + .7152 * g + .0722 * b;
      ink.setHex(desk ? (luminance > .19 ? 0x241f26 : 0xfffaf1) : legacyInk);
    };
    this.chassis.color.setHex(color('base', caseColor));
    this.bezel.color.copy(this.chassis.color).multiplyScalar(.48);
    paint('main', color('main', light), ink);
    paint('modifier', color('modifier', light), ink);
    paint('accent', color('accent', accent), accentInk);
    paint('trim', color('trim', light), ink);
    paint('arrow', color('trim', accent), accentInk);

    const gingham = id === 'gingham-desk';
    if (gingham !== this.gingham) {
      this.gingham = gingham;
      this.rebuild(this.currentLayout);
    }
    this.setMouseTheme(mouseId, mouseId === id ? tints : {});
  }

  private setMouseTheme(id: string, tints: Record<string, string>): void {
    const desk = deskThemes.get(id);
    const theme = id === 'walnut-65' || id === 'dark-geek' ? id : 'cream-65';
    const [, light, accent] = THEMES[theme];
    const color = deskColor(id, tints);
    this.cuteMouse.applyTheme({
      gingham: id === 'gingham-desk',
      buttonHex: desk ? color('main', light) : undefined,
      domeHex: color('modifier', theme === 'walnut-65' ? 0xf5e5d1 : theme === 'dark-geek' ? light : 0xf7f4ec),
      shellHex: color('trim', theme === 'cream-65' ? 0xf5e2a8 : accent),
      accentHex: color('accent', theme === 'cream-65' ? 0xf6d365 : accent),
      wheelHex: color('accent', 0xf6d365),
      wheelDarkHex: color('base', theme === 'dark-geek' ? 0x22242c : 0x4a3e36),
    });
  }

  public isMouseObject(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur === this.mouse) return true;
      cur = cur.parent;
    }
    return false;
  }

  private legendTexture(label: string): THREE.CanvasTexture {
    const cached = this.legends.get(label);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${label.length > 3 ? 33 : label.length > 1 ? 39 : 48}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 64, 34, 122);
    const map = new THREE.CanvasTexture(canvas);
    this.legends.set(label, map);
    return map;
  }

  private addKey([label, vk, units = 1]: Key, left: number, z: number): void {
    let group = capGroup(label, vk);
    if (this.gingham && group === 'main') {
      const column = Math.round((left + this.trayWidth / 2) / PITCH);
      const row = Math.round((z + this.trayDepth / 2) / ROW);
      group = column % 2 && row % 2 ? 'modifier' : (column + row) % 2 ? 'trim' : 'main';
    }
    const { surface, ink } = this.caps[group];
    const width = units * PITCH - .018;
    const slope = this.horizontal ? 0 : z / ROW * .065;
    const mesh = new THREE.Mesh(capGeometry(width, slope), surface);
    const x = left + units * PITCH / 2;
    mesh.position.set(x, BASE_Y, z);
    // The tray already casts the desktop silhouette. Reserve individual keys for close-ups.
    mesh.castShadow = this.keyShadows;

    const material = new THREE.MeshBasicMaterial({
      color: ink, map: this.legendTexture(label), transparent: true,
      depthWrite: false, toneMapped: false,
    });
    // Share the live theme color so existing legends update with the chassis.
    material.color = ink;
    const legend = new THREE.Mesh(this.legendGeometry, material);
    legend.rotation.x = -Math.PI / 2 - Math.atan(slope);
    legend.scale.set(Math.min(width - .036, label.length > 3 ? .16 : .081), .063, 1);
    legend.position.y = .0446;
    mesh.add(legend);
    this.tray.add(mesh);
    this.keys.push({ vk, side: x < 0 ? 1 : -1, mesh, press: 0, held: false, dwell: 0, width, slope });
  }

  private clearTray(): void {
    this.tray.remove(this.highlightGroup);
    for (const part of this.tray.children) {
      if (part instanceof THREE.Mesh) part.geometry.dispose();
      for (const child of part.children) {
        if (child instanceof THREE.Mesh) child.material.dispose();
      }
    }
    this.tray.clear();
    this.keys = [];
    this.fallbackKeys.clear();
    for (const slot of this.highlightPool) slot.mesh.visible = false;
  }

  private updateDeskTransform(snapMouse = false): void {
    const layoutFactor = this.currentLayout === '108' ? FULL_LAYOUT_FACTOR : 1;
    const effectiveKbScale = this.keyboardScale * DESK_BASE_SCALE * DESK_KB_BASE_SCALE * layoutFactor;
    const effectiveMouseScale = this.mouseScale * DESK_BASE_SCALE * DESK_MOUSE_BASE_SCALE;
    this.tray.scale.setScalar(effectiveKbScale);
    this.tray.position.y = TRAY_HALF_H * effectiveKbScale;
    // Move oversized trays forward to keep the rear edge clear of the sitting feet.
    const cos = Math.abs(Math.cos(this.tray.rotation.y));
    const sin = Math.abs(Math.sin(this.tray.rotation.y));
    const rotatedWidth = this.trayWidth * cos + this.trayDepth * sin;
    const rotatedDepth = this.trayDepth * cos + this.trayWidth * sin;
    const rearClearance = Math.max(0, rotatedDepth - this.trayDepth) * effectiveKbScale / 2;
    this.tray.position.z = Math.max(0, (effectiveKbScale - DESK_KB_BASE_SCALE) * this.trayDepth * .56) + rearClearance;
    this.mouse.scale.setScalar(effectiveMouseScale);
    this.mouseBaseX = -(rotatedWidth * effectiveKbScale * .5 + CUTE_MOUSE_RADIUS * effectiveMouseScale + DEFAULT_MOUSE_GAP * this.mouseGap);
    this.mouseBaseZ = this.tray.position.z + .03;
    if (snapMouse) {
      this.mouse.position.set(this.mouseBaseX + this.mouseTravelX(), this.mouseBaseY, this.mouseBaseZ + this.pointerTarget.y);
    }
  }

  setLayout(layout: KeyboardLayoutId, horizontal: boolean, viewerYaw: number): void {
    const rebuild = layout !== this.currentLayout || horizontal !== this.horizontal;
    const yaw = horizontal ? viewerYaw : Math.PI;
    if (!rebuild && yaw === this.tray.rotation.y) return;
    this.horizontal = horizontal;
    this.tray.rotation.y = yaw;
    if (rebuild) this.rebuild(layout);
    else this.updateDeskTransform(true);
  }

  private rebuild(layout: KeyboardLayoutId): void {
    this.clearTray();
    this.currentLayout = layout;
    const full = layout === '108';
    const extraRow = layout !== '65';
    const rows: Key[][] = extraRow
      ? [FUNCTION, [['~', 192], ...MAIN[0].slice(1)], ...MAIN.slice(1)]
      : MAIN;
    const width = (full ? 21.5 : 16.2) * PITCH;
    this.trayWidth = width;
    const depth = rows.length * ROW + .07;
    this.trayDepth = depth;
    for (const [height, y, inset, material] of [
      [.113, 0, 0, this.chassis], [.022, .057, .045, this.bezel],
    ] as const) {
      const bezel = new THREE.Mesh(new RoundedBoxGeometry(width - inset, height, depth - inset, 2, .023), material);
      bezel.position.y = y;
      bezel.castShadow = bezel.receiveShadow = true;
      this.tray.add(bezel);
    }

    const left = -width / 2 + .035;
    rows.forEach((keys, row) => {
      const z = (row - (rows.length - 1) / 2) * ROW;
      let x = left;
      for (const key of keys) {
        this.addKey(key, x, z);
        x += (key[2] ?? 1) * PITCH;
      }
      const mainRow = row - Number(extraRow);
      const nav = NAV[mainRow];
      if (nav && (nav[1] !== 45 || !extraRow)) this.addKey(nav, left + 15 * PITCH, z);
      const digits = full ? NUMPAD[mainRow] : undefined;
      if (digits) {
        let numX = left + 17 * PITCH;
        for (const key of digits) {
          this.addKey(key, numX, z);
          numX += (key[2] ?? 1) * PITCH;
        }
      }
    });
    this.tray.add(this.highlightGroup);
    this.updateDeskTransform(true);
  }

  getFramingBounds(): THREE.Box3 {
    this.tray.updateWorldMatrix(true, false);
    const bounds = new THREE.Box3();
    for (const part of this.tray.children) {
      if (part !== this.highlightGroup) bounds.expandByObject(part);
    }
    const mouseBounds = new THREE.Box3().setFromObject(this.mouse);
    if (!mouseBounds.isEmpty()) {
      mouseBounds.translate(new THREE.Vector3(
        this.mouseBaseX - this.mouse.position.x,
        0,
        this.mouseBaseZ - this.mouse.position.z,
      ));
      mouseBounds.expandByVector(new THREE.Vector3(MOUSE_TRAVEL_X, 0, MOUSE_TRAVEL_Z));
      bounds.union(mouseBounds);
    }
    return bounds;
  }

  pressByVk(vk: number, repeat = false): { side: Side; target: THREE.Vector3 } {
    const normalized = normalizeVk(vk);
    const fallbackSide: Side = /[12345QWERTASDFGZXCVB]/.test(String.fromCharCode(vk)) ? 1 : -1;
    let key = this.keys.find((item) => item.vk === normalized);
    if (!key) {
      key = this.fallbackKeys.get(normalized);
      if (!key) {
        const candidates = this.keys.filter(({ side }) => side === fallbackSide);
        key = candidates[Math.floor(Math.random() * candidates.length)];
        if (key) this.fallbackKeys.set(normalized, key);
      }
    }
    if (!key) {
      const target = this.tray.localToWorld(new THREE.Vector3(-fallbackSide * .35, BASE_Y, 0));
      return { side: fallbackSide, target };
    }
    key.held = true;
    if (!repeat) key.dwell = MIN_PRESS_DWELL;
    else key.dwell = Math.max(key.dwell, MIN_PRESS_DWELL);
    key.press = 1;
    return { side: key.side, target: key.mesh.getWorldPosition(new THREE.Vector3()) };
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
    for (const key of this.keys) {
      key.held = false;
      key.dwell = key.press = 0;
      key.mesh.position.y = BASE_Y;
    }
    this.fallbackKeys.clear();
    for (const { mesh } of this.highlightPool) mesh.visible = false;
    for (const button of [this.leftBtnState, this.rightBtnState, this.middleBtnState]) {
      button.held = false;
      button.dwell = button.press = 0;
    }
    // Settle the mouse's wheel inertia while preserving its current orientation.
    const wheel = this.mouse.getObjectByName('MouseWheel');
    const wheelAngle = wheel?.rotation.x ?? 0;
    this.cuteMouse.step(10, this.leftBtnState, this.rightBtnState, this.middleBtnState);
    if (wheel) wheel.rotation.x = wheelAngle;
  }

  mouseDown(button = 'left'): void {
    const state = button === 'right'
      ? this.rightBtnState
      : button === 'middle'
        ? this.middleBtnState
        : this.leftBtnState;
    state.held = true;
    state.dwell = MIN_PRESS_DWELL;
    state.press = 1;
  }

  mouseUp(button = 'left'): void {
    const state = button === 'right'
      ? this.rightBtnState
      : button === 'middle'
        ? this.middleBtnState
        : this.leftBtnState;
    state.held = false;
  }

  get wheelAnchor(): THREE.Object3D | null {
    return this.cuteMouse.wheelAnchor;
  }

  mouseWheel(delta: number): void {
    this.cuteMouse.onWheel(delta);
  }

  getMouseWorldPosition(): THREE.Vector3 {
    const pos = new THREE.Vector3();
    this.mouse.updateWorldMatrix(true, false);
    this.mouse.getWorldPosition(pos);
    pos.y += .22;
    return pos;
  }

  getKeyWorldPosition(vk: number): THREE.Vector3 {
    const normalized = normalizeVk(vk);
    const key = this.keys.find((entry) => entry.vk === normalized) ?? this.fallbackKeys.get(normalized);
    const pos = new THREE.Vector3();
    if (key) {
      key.mesh.updateWorldMatrix(true, false);
      key.mesh.getWorldPosition(pos);
      pos.y += .14;
      return pos;
    }
    this.tray.updateWorldMatrix(true, false);
    this.tray.getWorldPosition(pos);
    pos.y += .22;
    return pos;
  }

  private mouseTravelX(): number {
    return Math.min(this.pointerTarget.x, DEFAULT_MOUSE_GAP * this.mouseGap - .005);
  }

  setDeskScale(keyboardScale: number, mouseScale: number, mouseGap: number): void {
    this.keyboardScale = clampDeskScale(keyboardScale);
    this.mouseScale = clampDeskScale(mouseScale);
    this.mouseGap = normalizeMouseGap(mouseGap);
    this.updateDeskTransform(true);
  }

  pulseMouse(nx: number, ny: number, click = false): void {
    const offset = mapDeskPointerToStage(nx, ny);
    this.pointerTarget.set(
      offset.x * MOUSE_TRAVEL_X,
      offset.y * MOUSE_TRAVEL_Z,
    );
    if (click) this.mouseDown('left');
  }

  step(dt: number): void {
    const activeKeys: KeyCapRuntime[] = [];
    for (const k of this.keys) {
      k.dwell = Math.max(0, k.dwell - dt);
      if (k.held || k.dwell > 0) {
        k.press = THREE.MathUtils.damp(k.press, 1, 28, dt);
        if (k.press > .98) k.press = 1;
      } else {
        k.press = Math.max(0, k.press - dt * 9);
      }
      k.mesh.position.y = BASE_Y - k.press * .029;
      if (k.press > .02) activeKeys.push(k);
    }

    if (activeKeys.length > HIGHLIGHT_POOL_SIZE) {
      activeKeys.sort((a, b) => Number(b.held) - Number(a.held) || b.press - a.press);
    }
    for (let i = 0; i < HIGHLIGHT_POOL_SIZE; i++) {
      const slot = this.highlightPool[i];
      const key = activeKeys[i];
      if (!key) {
        slot.mesh.visible = false;
        continue;
      }
      slot.mesh.visible = true;
      slot.mesh.position.set(key.mesh.position.x, key.mesh.position.y + .0452, key.mesh.position.z);
      slot.mesh.rotation.set(-Math.PI / 2 - Math.atan(key.slope), 0, 0);
      slot.mesh.scale.set(Math.max(.06, key.width - .022), .092, 1);
      slot.mesh.material.opacity = key.press * .88;
    }

    this.mouse.position.x = THREE.MathUtils.damp(this.mouse.position.x, this.mouseBaseX + this.mouseTravelX(), 12, dt);
    this.mouse.position.z = THREE.MathUtils.damp(this.mouse.position.z, this.mouseBaseZ + this.pointerTarget.y, 12, dt);
    this.mouse.position.y = this.mouseBaseY;

    this.cuteMouse.step(dt, this.leftBtnState, this.rightBtnState, this.middleBtnState);
  }

  dispose(): void {
    this.clearTray();
    this.cuteMouse.dispose();
    for (const slot of this.highlightPool) slot.mesh.material.dispose();
    for (const material of [this.chassis, this.bezel, ...Object.values(this.caps).map(cap => cap.surface)]) {
      material.dispose();
    }
    this.highlightTex.dispose();
    for (const map of this.legends.values()) map.dispose();
    this.legendGeometry.dispose();
  }
}
