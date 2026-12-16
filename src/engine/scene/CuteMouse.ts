import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import mouseGlbUrl from '../../../assets/models/parts/taenggeu-mouse.glb?url';

export interface CuteMouseButtonState {
  held: boolean;
  dwell: number;
  press: number;
}

export interface CuteMouseTheme {
  domeHex: number;
  gingham?: boolean;
  buttonHex?: number;
  shellHex: number;
  accentHex: number;
  wheelDarkHex: number;
  wheelHex?: number;
}

export const CUTE_MOUSE_RADIUS = 0.14;

interface ButtonPart {
  node: THREE.Object3D;
  baseY: number;
  materials: THREE.MeshStandardMaterial[];
}

function collectStandardMaterials(root: THREE.Object3D, clone: boolean): THREE.MeshStandardMaterial[] {
  const seen = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    const next = list.map((mat) => {
      if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;
      let target = seen.get(mat);
      if (!target) {
        target = clone ? mat.clone() : mat;
        seen.set(mat, target);
      }
      return target;
    });
    obj.material = Array.isArray(obj.material) ? next : next[0];
  });
  return [...seen.values()];
}

export class CuteEggMouse {
  readonly group = new THREE.Group();
  private modelRoot: THREE.Object3D | null = null;
  private domeMats: THREE.MeshStandardMaterial[] = [];
  private readonly checkPixels = new Uint8Array(16);
  private checks?: THREE.DataTexture;
  private shellMats: THREE.MeshStandardMaterial[] = [];
  private wheelMats: THREE.MeshStandardMaterial[] = [];
  private wellMats: THREE.MeshStandardMaterial[] = [];
  private wheelNode: THREE.Object3D | null = null;
  private wheelBaseY = 0;
  private wheelGlow = 0;
  private leftPart: ButtonPart | null = null;
  private rightPart: ButtonPart | null = null;
  private readonly buttonRestColor = new THREE.Color(0xf7f4ec);
  private readonly accentColor = new THREE.Color(0xf7df9c);
  private latestTheme: CuteMouseTheme = {
    domeHex: 0xf7f4ec,
    shellHex: 0xf5e2a8,
    accentHex: 0xf7df9c,
    wheelDarkHex: 0x4a3e36,
  };
  private wheelSpin = 0;
  private disposed = false;

  constructor(onReady?: () => void) {
    const loader = new GLTFLoader();
    void loader.loadAsync(mouseGlbUrl).then((gltf) => {
      if (this.disposed) {
        this.disposeTree(gltf.scene);
        return;
      }
      this.modelRoot = gltf.scene;
      this.modelRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });

      const domeNode = this.modelRoot.getObjectByName('MouseDome');
      const shellNode = this.modelRoot.getObjectByName('MouseShell');
      const wheelWellNode = this.modelRoot.getObjectByName('MouseWheelWell');
      this.wheelNode = this.modelRoot.getObjectByName('MouseWheel') ?? null;
      this.wheelBaseY = this.wheelNode?.position.y ?? 0;
      const leftNode = this.modelRoot.getObjectByName('MouseLeftBtn');
      const rightNode = this.modelRoot.getObjectByName('MouseRightBtn');

      if (domeNode) {
        this.domeMats = collectStandardMaterials(domeNode, true);
        // Project the check over the untextured dome and down its curved sides.
        domeNode.traverse(node => {
          if (!(node instanceof THREE.Mesh)) return;
          const pos = node.geometry.getAttribute('position');
          const uv = [];
          for (let i = 0; i < pos.count; i++) {
            uv.push(pos.getX(i) * 11, (pos.getZ(i) - pos.getY(i) * .6) * 11);
          }
          node.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        });
      }
      if (shellNode) this.shellMats = collectStandardMaterials(shellNode, true);
      if (wheelWellNode) this.wellMats = collectStandardMaterials(wheelWellNode, true);
      if (this.wheelNode) this.wheelMats = collectStandardMaterials(this.wheelNode, true);
      if (leftNode) {
        this.leftPart = {
          node: leftNode,
          baseY: leftNode.position.y,
          materials: collectStandardMaterials(leftNode, true),
        };
      }
      if (rightNode) {
        this.rightPart = {
          node: rightNode,
          baseY: rightNode.position.y,
          materials: collectStandardMaterials(rightNode, true),
        };
      }

      this.group.add(this.modelRoot);
      this.applyTheme(this.latestTheme);
      onReady?.();
    }).catch((err) => {
      console.error('Failed to load taenggeu-mouse.glb:', err);
    });
  }

  applyTheme(theme: CuteMouseTheme): void {
    this.latestTheme = theme;
    this.accentColor.setHex(theme.accentHex);
    this.buttonRestColor.setHex(theme.buttonHex ?? theme.domeHex);

    if (theme.gingham) {
      const light = new THREE.Color(theme.buttonHex);
      const dark = new THREE.Color(theme.domeHex);
      const mid = dark.clone().lerp(light, .36);
      this.checks ??= new THREE.DataTexture(this.checkPixels, 2, 2);
      this.checks.wrapS = this.checks.wrapT = THREE.RepeatWrapping;
      [light, mid, mid, dark].forEach(({ r, g, b }, i) => {
        this.checkPixels.set([r * 255, g * 255, b * 255, 255], i * 4);
      });
      this.checks.needsUpdate = true;
    }
    for (const mat of this.domeMats) {
      mat.color.setHex(theme.gingham ? 0xffffff : theme.domeHex);
      const map = theme.gingham ? this.checks! : null;
      if (mat.map !== map) {
        mat.map = map;
        mat.needsUpdate = true;
      }
    }
    for (const mat of this.shellMats) mat.color.setHex(theme.shellHex);
    for (const mat of this.wellMats) mat.color.setHex(theme.wheelDarkHex);
    for (const mat of this.wheelMats) {
      mat.color.setHex(theme.wheelHex ?? 0xf6d365);
      mat.emissive.copy(this.accentColor);
    }
    for (const part of [this.leftPart, this.rightPart]) {
      if (!part) continue;
      for (const mat of part.materials) {
        mat.color.copy(this.buttonRestColor);
        mat.emissive.copy(this.accentColor);
      }
    }
  }

  get wheelAnchor(): THREE.Object3D | null {
    return this.wheelNode;
  }

  onWheel(delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    const normalized = Math.abs(delta) > 15 ? delta / 40 : delta;
    this.wheelSpin = THREE.MathUtils.clamp(this.wheelSpin + normalized * 0.44, -10, 10);
    this.wheelGlow = 1;
  }

  step(
    dt: number,
    left: CuteMouseButtonState,
    right: CuteMouseButtonState,
    middle?: CuteMouseButtonState,
  ): void {
    this.stepButton(left, this.leftPart, dt);
    this.stepButton(right, this.rightPart, dt);
    if (middle) this.stepButton(middle, null, dt);
    const middlePress = middle?.press ?? 0;
    if (this.wheelNode) {
      this.wheelNode.rotation.x += this.wheelSpin * dt * 8.5;
      this.wheelNode.position.y = this.wheelBaseY - middlePress * 0.007;
    }
    this.wheelGlow = Math.max(0, this.wheelGlow - dt / 0.26);
    const glow = Math.max(this.wheelGlow, middlePress * 0.65);
    for (const mat of this.wheelMats) {
      mat.emissiveIntensity = glow * 0.42;
    }
    this.wheelSpin = THREE.MathUtils.damp(this.wheelSpin, 0, 10, dt);
  }

  private stepButton(state: CuteMouseButtonState, part: ButtonPart | null, dt: number): void {
    state.dwell = Math.max(0, state.dwell - dt);
    if (state.held || state.dwell > 0) {
      state.press = THREE.MathUtils.damp(state.press, 1, 28, dt);
      if (state.press > 0.98) state.press = 1;
    } else {
      state.press = Math.max(0, state.press - dt * 10);
    }
    if (!part) return;
    part.node.position.y = part.baseY - state.press * 0.008;
    for (const mat of part.materials) {
      mat.color.copy(this.buttonRestColor).lerp(this.accentColor, state.press * 0.36);
      mat.emissiveIntensity = state.press * 0.45;
    }
  }

  private disposeTree(root: THREE.Object3D): void {
    const textures = new Set<THREE.Texture>();
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        for (const value of Object.values(m ?? {})) {
          if (value instanceof THREE.Texture) textures.add(value);
        }
        m?.dispose();
      }
    });
    for (const tex of textures) tex.dispose();
  }

  dispose(): void {
    this.disposed = true;
    if (!this.domeMats.some(mat => mat.map === this.checks)) this.checks?.dispose();
    if (this.modelRoot) {
      this.disposeTree(this.modelRoot);
      this.modelRoot = null;
    }
  }
}
