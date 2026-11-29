import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { KeyboardLayoutId } from '../../state/types';

type Side = -1 | 1;
type Key = [legend: string, vk: number, width?: number];
type Theme = 'cream-65' | 'walnut-65' | 'dark-geek';

const PITCH = .142;
const ROW = .155;
const BASE_Y = .075;
const THEMES = {
  'cream-65': [0xf3eee2, 0xffffff, 0xf7df9c, 0xf7f4ec, 0x66513f, 0x62492e],
  'walnut-65': [0x7c5032, 0xfbf5e8, 0xd99b52, 0xebd8be, 0x674735, 0x39281e],
  'dark-geek': [0x272a32, 0x3a3f4b, 0xf6d365, 0x323640, 0xf5ecd8, 0x413925],
};

const alpha = (text: string): Key[] => [...text].map((letter) => [letter, letter.charCodeAt(0)]);
const MAIN: Key[][] = [
  [['Esc', 27], ...alpha('1234567890'), ['−', 189], ['+', 187], ['Backspace', 8, 2]],
  [['Tab', 9, 1.5], ...alpha('QWERTYUIOP'), ['[', 219], [']', 221], ['\\', 220, 1.5]],
  [['Caps', 20, 1.75], ...alpha('ASDFGHJKL'), [';', 186], ["'", 222], ['Enter', 13, 2.25]],
  [['Shift', 160, 2.25], ...alpha('ZXCVBNM'), [',', 188], ['.', 190], ['/', 191], ['Shift', 161, 2.75]],
  [['Ctrl', 162, 1.25], ['Win', 91, 1.25], ['Alt', 164, 1.25], ['Space', 32, 5.5],
    ['Alt', 165, 1.25], ['Fn', 93, 1.25], ['←', 37], ['↓', 40], ['→', 39]],
];
const FUNCTION: Key[] = [['~', 192], ...Array.from({ length: 12 }, (_, i): Key => [`F${i + 1}`, 112 + i]), ['Del', 46], ['Ins', 45]];
const NAV: Array<Key | undefined> = [['Ins', 45], ['PgUp', 33], ['PgDn', 34], ['↑', 38], ['Home', 36]];
const NUMPAD: Key[][] = [
  [['Num', 144], ['/', 111], ['*', 106], ['−', 109]],
  [['7', 103], ['8', 104], ['9', 105], ['+', 107]],
  [['4', 100], ['5', 101], ['6', 102]],
  [['1', 97], ['2', 98], ['3', 99], ['Enter', 108]],
  [['0', 96, 2], ['.', 110]],
];

interface KeyCapRuntime {
  vk: number;
  side: Side;
  mesh: THREE.Mesh;
  press: number;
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
  private readonly mouse = new THREE.Group();
  private readonly chassis = new THREE.MeshStandardMaterial({ roughness: .65 });
  private readonly bezel = new THREE.MeshStandardMaterial({ roughness: .72 });
  private readonly light = new THREE.MeshStandardMaterial({ roughness: .53 });
  private readonly accent = new THREE.MeshStandardMaterial({ roughness: .53 });
  private readonly mouseMat = new THREE.MeshStandardMaterial({ roughness: .56 });
  private readonly wheelMat = new THREE.MeshStandardMaterial({ color: 0x49434b, roughness: .88 });
  private readonly ink = [new THREE.Color(), new THREE.Color()];
  private readonly legends = new Map<string, THREE.CanvasTexture>();
  private readonly legendGeometry = new THREE.PlaneGeometry(1, 1);
  private keys: KeyCapRuntime[] = [];
  private currentLayout: KeyboardLayoutId = '65';
  private mouseBaseX = 0;
  private mousePulse = 0;
  private readonly pointerTarget = new THREE.Vector2();

  constructor() {
    this.group.position.set(0, .05, .92);
    this.group.rotation.x = .08;
    const mouseBody = new THREE.Mesh(new THREE.CapsuleGeometry(.136, .13, 8, 16), this.mouseMat);
    mouseBody.rotation.x = Math.PI / 2;
    mouseBody.scale.z = .63;
    mouseBody.castShadow = true;
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(.034, .034, .026, 12), this.wheelMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(0, .073, -.067);
    const seam = new THREE.Mesh(new RoundedBoxGeometry(.007, .014, .11, 2, .003), this.wheelMat);
    seam.position.set(0, .077, -.135);
    this.mouse.add(mouseBody, wheel, seam);
    this.group.add(this.tray, this.mouse);
    this.setTheme('cream-65');
    this.rebuild('65');
  }

  setTheme(theme: Theme): void {
    const [caseColor, light, accent, mouse, ink, accentInk] = THEMES[theme];
    this.chassis.color.setHex(caseColor);
    this.bezel.color.copy(this.chassis.color).multiplyScalar(.48);
    this.light.color.setHex(light);
    this.accent.color.setHex(accent);
    this.mouseMat.color.setHex(mouse);
    this.ink[0].setHex(ink);
    this.ink[1].setHex(accentInk);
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

  private addKey([label, vk, units = 1]: Key, left: number, z: number, row: number, center: number): void {
    const accent = ['Esc', 'Enter', 'Space', '↑', '↓', '←', '→'].includes(label);
    const width = units * PITCH - .018;
    const slope = (row - 2) * .065;
    const mesh = new THREE.Mesh(capGeometry(width, slope), accent ? this.accent : this.light);
    const x = left + units * PITCH / 2;
    mesh.position.set(x, BASE_Y, z);
    mesh.castShadow = true;

    const ink = this.ink[Number(accent)];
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
    this.keys.push({ vk, side: x < center ? -1 : 1, mesh, press: 0 });
  }

  private clearTray(): void {
    for (const part of this.tray.children) {
      if (part instanceof THREE.Mesh) part.geometry.dispose();
      for (const child of part.children) {
        if (child instanceof THREE.Mesh) child.material.dispose();
      }
    }
    this.tray.clear();
    this.keys = [];
  }

  rebuild(layout: KeyboardLayoutId): void {
    this.clearTray();
    this.currentLayout = layout;
    const full = layout === '108';
    const extraRow = layout !== '65';
    const rows = extraRow ? [FUNCTION, ...MAIN] : MAIN;
    const width = (full ? 21.5 : 16.2) * PITCH;
    const depth = rows.length * ROW + .07;
    for (const [height, y, inset, material] of [
      [.113, 0, 0, this.chassis], [.022, .057, .045, this.bezel],
    ] as const) {
      const bezel = new THREE.Mesh(new RoundedBoxGeometry(width - inset, height, depth - inset, 2, .023), material);
      bezel.position.y = y;
      bezel.castShadow = bezel.receiveShadow = true;
      this.tray.add(bezel);
    }

    const left = -width / 2 + .035;
    const center = left + 7.5 * PITCH;
    rows.forEach((keys, row) => {
      const z = (row - (rows.length - 1) / 2) * ROW;
      let x = left;
      for (const key of keys) {
        this.addKey(key, x, z, row, center);
        x += (key[2] ?? 1) * PITCH;
      }
      const mainRow = row - Number(extraRow);
      const nav = NAV[mainRow];
      if (nav && (nav[1] !== 45 || !extraRow)) this.addKey(nav, left + 15 * PITCH, z, row, center);
      const digits = full ? NUMPAD[mainRow] : undefined;
      if (digits) {
        let numX = left + 17 * PITCH;
        for (const key of digits) {
          this.addKey(key, numX, z, row, center);
          numX += (key[2] ?? 1) * PITCH;
        }
      }
    });
    this.mouseBaseX = width / 2 + .24;
    this.mouse.position.set(this.mouseBaseX, .02, .05);
  }

  getLayout(): KeyboardLayoutId {
    return this.currentLayout;
  }

  pressByVk(vk: number): { side: Side; target: THREE.Vector3 } {
    const normalized = vk === 16 ? 160 : vk === 17 ? 162 : vk === 18 ? 164 : vk;
    const fallbackSide: Side = /[12345QWERTASDFGZXCVB]/.test(String.fromCharCode(vk)) ? -1 : 1;
    const matched = this.keys.find((key) => key.vk === normalized);
    const candidates = matched ? [] : this.keys.filter(({ side }) => side === fallbackSide);
    const key = matched ?? candidates[Math.floor(Math.random() * candidates.length)];
    if (!key) return { side: fallbackSide, target: new THREE.Vector3(fallbackSide * .35, .12, .92) };
    key.press = 1;
    return { side: key.side, target: key.mesh.getWorldPosition(new THREE.Vector3()) };
  }

  pulseMouse(nx: number, ny: number, click = false): void {
    this.pointerTarget.set((nx - .5) * .16, (ny - .5) * .12);
    if (click) this.mousePulse = 1;
  }

  step(dt: number): void {
    for (const k of this.keys) {
      k.press = Math.max(0, k.press - dt * 9);
      k.mesh.position.y = BASE_Y - k.press * .029;
    }
    this.mousePulse = Math.max(0, this.mousePulse - dt * 6.5);
    this.mouse.position.x = THREE.MathUtils.damp(this.mouse.position.x, this.mouseBaseX + this.pointerTarget.x, 12, dt);
    this.mouse.position.z = THREE.MathUtils.damp(this.mouse.position.z, .05 + this.pointerTarget.y, 12, dt);
    this.mouse.position.y = .02 - this.mousePulse * .015;
  }

  dispose(): void {
    this.clearTray();
    this.mouse.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    for (const material of [this.chassis, this.bezel, this.light, this.accent, this.mouseMat, this.wheelMat]) {
      material.dispose();
    }
    for (const map of this.legends.values()) map.dispose();
    this.legendGeometry.dispose();
  }
}
