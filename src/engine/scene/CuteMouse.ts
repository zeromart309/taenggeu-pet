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
  shellHex: number;
  accentHex: number;
  wheelDarkHex: number;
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

function makeWheelSparkleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 58);
  grad.addColorStop(0, 'rgba(255, 248, 210, 0.92)');
  grad.addColorStop(0.32, 'rgba(255, 226, 122, 0.56)');
  grad.addColorStop(0.66, 'rgba(255, 212, 92, 0.18)');
  grad.addColorStop(1, 'rgba(255, 212, 92, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = '#d47b12';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  const drawStar = (cx: number, cy: number, outer: number, inner: number) => {
    ctx.fillStyle = 'rgba(255, 252, 232, 0.98)';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const angle = (i * Math.PI) / 4;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
  };

  drawStar(64, 64, 35, 11);
  drawStar(103, 26, 17, 6);
  drawStar(26, 99, 13, 5);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class CuteEggMouse {
  readonly group = new THREE.Group();
  private modelRoot: THREE.Object3D | null = null;
  private domeMats: THREE.MeshStandardMaterial[] = [];
  private shellMats: THREE.MeshStandardMaterial[] = [];
  private wheelMats: THREE.MeshStandardMaterial[] = [];
  private wellMats: THREE.MeshStandardMaterial[] = [];
  private wheelNode: THREE.Object3D | null = null;
  private wheelBaseY = 0;
  private wheelGlow = 0;
  private wheelGlowDir = 1;
  private wheelPulsePhase = 0;
  private readonly wheelSparkleTex = makeWheelSparkleTexture();
  private readonly wheelSparkleMat = new THREE.SpriteMaterial({
    map: this.wheelSparkleTex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly wheelSparkle = new THREE.Sprite(this.wheelSparkleMat);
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
    this.wheelSparkle.visible = false;
    this.wheelSparkle.renderOrder = 10;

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
      // The GLB pivot is the axle. A sprite follows its travel without tilting with the wheel.
      this.wheelNode?.add(this.wheelSparkle);
      const leftNode = this.modelRoot.getObjectByName('MouseLeftBtn');
      const rightNode = this.modelRoot.getObjectByName('MouseRightBtn');

      if (domeNode) this.domeMats = collectStandardMaterials(domeNode, true);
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
    this.buttonRestColor.setHex(theme.domeHex);

    for (const mat of this.domeMats) mat.color.setHex(theme.domeHex);
    for (const mat of this.shellMats) mat.color.setHex(theme.shellHex);
    for (const mat of this.wellMats) mat.color.setHex(theme.wheelDarkHex);
    for (const mat of this.wheelMats) {
      mat.color.setHex(0xf6d365);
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

  onWheel(delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    const normalized = Math.abs(delta) > 15 ? delta / 40 : delta;
    this.wheelSpin = THREE.MathUtils.clamp(this.wheelSpin + normalized * 0.44, -10, 10);
    this.wheelGlowDir = delta > 0 ? -1 : 1;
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
    this.wheelGlow = Math.max(0, this.wheelGlow - dt * 2.4);
    const glow = Math.max(this.wheelGlow, middlePress * 0.95);
    for (const mat of this.wheelMats) {
      mat.emissiveIntensity = glow * 0.95;
    }
    if (glow > 0.02) {
      this.wheelPulsePhase += dt * (glow * 3.8 + 1.2) * this.wheelGlowDir;
      this.wheelSparkle.visible = true;
      const scale = 0.42 + (1 - glow) * 0.16;
      this.wheelSparkle.scale.setScalar(scale);
      this.wheelSparkleMat.rotation = this.wheelPulsePhase;
      this.wheelSparkleMat.opacity = glow * 0.92;
    } else {
      this.wheelSparkle.visible = false;
      this.wheelSparkleMat.opacity = 0;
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
    this.wheelSparkle.removeFromParent();
    this.wheelSparkleMat.dispose();
    this.wheelSparkleTex.dispose();
    if (this.modelRoot) {
      this.disposeTree(this.modelRoot);
      this.modelRoot = null;
    }
  }
}
