import * as THREE from 'three';
import type { KeyboardLayoutId } from '../../state/types';

interface KeyCapRuntime {
  vkCodes: number[];
  side: -1 | 1;
  mesh: THREE.Mesh;
  baseY: number;
  press: number;
  worldTarget: THREE.Vector3;
}

const LEFT_VKS = new Set([
  0x1b, 0xc0, 0x31, 0x32, 0x33, 0x34, 0x35, 0x09, 0x51, 0x57, 0x45, 0x52, 0x54, 0x14, 0x41, 0x53,
  0x44, 0x46, 0x47, 0xa0, 0x10, 0x5a, 0x58, 0x43, 0x56, 0x42, 0xa2, 0x11, 0xa4, 0x12, 0x5b,
]);

export class KeyboardStage {
  public readonly group = new THREE.Group();
  private readonly chassisMat = new THREE.MeshStandardMaterial({ color: 0xf3eee2, roughness: 0.65 });
  private readonly keyLightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.52 });
  private readonly keyAccentMat = new THREE.MeshStandardMaterial({ color: 0xf7df9c, roughness: 0.52 });
  private readonly mouseMat = new THREE.MeshStandardMaterial({ color: 0xf7f4ec, roughness: 0.55 });
  private readonly mouseMesh: THREE.Mesh;
  private keys: KeyCapRuntime[] = [];
  private currentLayout: KeyboardLayoutId = '65';
  private mousePulse = 0;
  private pointerTarget = new THREE.Vector2(0, 0);

  constructor() {
    this.group.position.set(0, 0.05, 0.92);
    this.group.rotation.x = 0.08;

    const mouseGeo = new THREE.CapsuleGeometry(0.145, 0.13, 8, 16);
    this.mouseMesh = new THREE.Mesh(mouseGeo, this.mouseMat);
    this.mouseMesh.rotation.x = Math.PI / 2;
    this.mouseMesh.scale.set(1, 1, 0.65);
    this.mouseMesh.position.set(1.48, 0.02, 0.04);
    this.mouseMesh.castShadow = true;
    this.group.add(this.mouseMesh);

    this.rebuild('65');
  }

  public setTheme(theme: 'cream-65' | 'walnut-65' | 'dark-geek'): void {
    if (theme === 'walnut-65') {
      this.chassisMat.color.setHex(0x7c5032);
      this.keyLightMat.color.setHex(0xfbf5e8);
      this.keyAccentMat.color.setHex(0xd99b52);
      this.mouseMat.color.setHex(0xebd8be);
    } else if (theme === 'dark-geek') {
      this.chassisMat.color.setHex(0x272a32);
      this.keyLightMat.color.setHex(0x3a3f4b);
      this.keyAccentMat.color.setHex(0xf6d365);
      this.mouseMat.color.setHex(0x323640);
    } else {
      this.chassisMat.color.setHex(0xf3eee2);
      this.keyLightMat.color.setHex(0xffffff);
      this.keyAccentMat.color.setHex(0xf7df9c);
      this.mouseMat.color.setHex(0xf7f4ec);
    }
  }

  public rebuild(layout: KeyboardLayoutId): void {
    this.currentLayout = layout;
    for (const k of this.keys) {
      this.group.remove(k.mesh);
      k.mesh.geometry.dispose();
    }
    this.keys = [];
    const oldChassis = this.group.getObjectByName('kb-chassis');
    if (oldChassis) {
      this.group.remove(oldChassis);
      if (oldChassis instanceof THREE.Mesh) oldChassis.geometry.dispose();
    }

    const cols = layout === '108' ? 18 : layout === '75' ? 15 : 13;
    const rows = layout === '75' ? 5 : 4;
    const pitch = 0.142;
    const width = cols * pitch + 0.18;
    const depth = rows * 0.16 + 0.2;

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(width, 0.12, depth), this.chassisMat);
    chassis.name = 'kb-chassis';
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    this.group.add(chassis);

    this.mouseMesh.position.set(width * 0.5 + 0.28, 0.02, 0.05);

    const rowVks: number[][] = [
      [0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x30, 0xbd, 0xbb, 0x08],
      [0x09, 0x51, 0x57, 0x45, 0x52, 0x54, 0x59, 0x55, 0x49, 0x4f, 0x50, 0xdb, 0xdd],
      [0x14, 0x41, 0x53, 0x44, 0x46, 0x47, 0x48, 0x4a, 0x4b, 0x4c, 0xba, 0xde, 0x0d],
      [0xa0, 0x5a, 0x58, 0x43, 0x56, 0x42, 0x4e, 0x4d, 0xbc, 0xbe, 0xbf, 0xa1, 0x20],
    ];

    const keyGeo = new THREE.BoxGeometry(0.118, 0.055, 0.118);
    const startX = -((cols - 1) * pitch) * 0.5;
    const startZ = -((rows - 1) * 0.155) * 0.5;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (r === rows - 1 && c >= 4 && c <= 7) {
          if (c !== 4) continue;
          const spGeo = new THREE.BoxGeometry(0.52, 0.055, 0.118);
          const sp = new THREE.Mesh(spGeo, this.keyAccentMat);
          const x = startX + 5.5 * pitch;
          const z = startZ + r * 0.155;
          sp.position.set(x, 0.082, z);
          sp.castShadow = true;
          this.group.add(sp);
          this.keys.push({
            vkCodes: [0x20],
            side: 1,
            mesh: sp,
            baseY: 0.082,
            press: 0,
            worldTarget: new THREE.Vector3(x, 0.11, 0.92 + z),
          });
          continue;
        }
        const isAccent = (r === 0 && c === 0) || (r === rows - 1 && c === cols - 1);
        const km = new THREE.Mesh(keyGeo.clone(), isAccent ? this.keyAccentMat : this.keyLightMat);
        const x = startX + c * pitch;
        const z = startZ + r * 0.155;
        km.position.set(x, 0.082, z);
        km.castShadow = true;
        this.group.add(km);
        const vk = rowVks[r % rowVks.length][c % 13];
        this.keys.push({
          vkCodes: [vk],
          side: c < Math.floor(cols / 2) ? -1 : 1,
          mesh: km,
          baseY: 0.082,
          press: 0,
          worldTarget: new THREE.Vector3(x, 0.11, 0.92 + z),
        });
      }
    }
    keyGeo.dispose();
  }

  public getLayout(): KeyboardLayoutId {
    return this.currentLayout;
  }

  public pressByVk(vk: number): { side: -1 | 1; target: THREE.Vector3 } {
    const matched = this.keys.find((k) => k.vkCodes.includes(vk));
    if (matched) {
      matched.press = 1.0;
      return { side: matched.side, target: matched.worldTarget.clone() };
    }
    const side: -1 | 1 = LEFT_VKS.has(vk) ? -1 : 1;
    const pool = this.keys.filter((k) => k.side === side);
    const pick = pool[Math.floor(Math.random() * Math.max(1, pool.length))];
    if (pick) {
      pick.press = 1.0;
      return { side, target: pick.worldTarget.clone() };
    }
    return { side, target: new THREE.Vector3(side * 0.35, 0.12, 0.92) };
  }

  public pulseMouse(nx: number, ny: number, click = false): void {
    this.pointerTarget.set((nx - 0.5) * 0.16, (ny - 0.5) * 0.12);
    if (click) this.mousePulse = 1.0;
  }

  public getMouseHandTarget(): THREE.Vector3 {
    return new THREE.Vector3(
      this.mouseMesh.position.x + this.pointerTarget.x,
      0.16,
      this.group.position.z + this.mouseMesh.position.z + this.pointerTarget.y,
    );
  }

  public step(dt: number): void {
    for (const k of this.keys) {
      k.press = Math.max(0, k.press - dt * 9.0);
      k.mesh.position.y = k.baseY - k.press * 0.032;
    }
    this.mousePulse = Math.max(0, this.mousePulse - dt * 6.5);
    const baseX = this.currentLayout === '108' ? 1.65 : this.currentLayout === '75' ? 1.44 : 1.32;
    this.mouseMesh.position.x = THREE.MathUtils.lerp(
      this.mouseMesh.position.x,
      baseX + this.pointerTarget.x,
      Math.min(1, dt * 12),
    );
    this.mouseMesh.position.z = THREE.MathUtils.lerp(
      this.mouseMesh.position.z,
      0.05 + this.pointerTarget.y,
      Math.min(1, dt * 12),
    );
    this.mouseMesh.position.y = 0.02 - this.mousePulse * 0.015;
  }
}
