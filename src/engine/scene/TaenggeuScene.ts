import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import freshGlbUrl from '../../../assets/models/taenggeu-fresh.glb?url';
import giantGlbUrl from '../../../assets/models/taenggeu-giant-30cm.glb?url';
import bakedGlbUrl from '../../../assets/models/taenggeu-baked-egg.glb?url';
import bakedNakedGlbUrl from '../../../assets/models/taenggeu-baked-naked.glb?url';
import shellPartUrl from '../../../assets/models/parts/yellow-jagged-shell.glb?url';
import shellGiantPartUrl from '../../../assets/models/parts/yellow-jagged-shell-giant.glb?url';
import capPartUrl from '../../../assets/models/parts/polka-dot-cap.glb?url';
import capGiantPartUrl from '../../../assets/models/parts/polka-dot-cap-giant.glb?url';
import glassesPartUrl from '../../../assets/models/parts/round-sunglasses.glb?url';
import glassesGiantPartUrl from '../../../assets/models/parts/round-sunglasses-giant.glb?url';
import saunaYangmeoriUrl from '../../../assets/models/parts/sauna-yangmeori.glb?url';
import saunaYangmeoriGiantUrl from '../../../assets/models/parts/sauna-yangmeori-giant.glb?url';
import moodLampUrl from '../../../assets/models/parts/mood-lamp.glb?url';
import type { AppSettings, CameraPresetId, PetAnimationState } from '../../state/types';
import { PetStateMachine } from '../../state/petStateMachine';
import { KeyboardStage } from './KeyboardStage';

export class TaenggeuScene {
  private readonly container: HTMLElement;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls | null = null;
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly isOrbitStage: boolean;
  private readonly loader = new GLTFLoader();
  private readonly keyboard = new KeyboardStage();
  private readonly stateMachine = new PetStateMachine();

  private readonly characterSlot = new THREE.Group();
  private activeModelRoot: THREE.Object3D | null = null;
  private bodyGroup: THREE.Object3D | null = null;

  private extraHeadwear: THREE.Object3D | null = null;
  private extraEyewear: THREE.Object3D | null = null;
  private extraShell: THREE.Object3D | null = null;
  private extraDecor: THREE.Object3D | null = null;

  private clock = new THREE.Clock();
  private rafId = 0;
  private lastRenderMs = 0;
  private targetFps = 60;
  private loadSeq = 0;
  private currentSettingsKey = '';

  constructor(container: HTMLElement, opts: { canvas?: HTMLCanvasElement; orbit?: boolean }) {
    this.container = container;
    this.isOrbitStage = Boolean(opts.orbit);
    const w = Math.max(container.clientWidth, 320);
    const h = Math.max(container.clientHeight, 320);
    this.camera = new THREE.PerspectiveCamera(32, w / h, 0.1, 40);

    this.renderer = new THREE.WebGLRenderer({
      canvas: opts.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'low-power',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (!opts.canvas) {
      container.appendChild(this.renderer.domElement);
    }

    if (opts.orbit) {
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.minDistance = 1.8;
      this.controls.maxDistance = 7.5;
    }

    this.setCameraPreset('classic-desk');

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }

    const hemi = new THREE.HemisphereLight(0xfffdf8, 0xd8cfc2, 1.45);
    const key = new THREE.DirectionalLight(0xfff7ec, 1.35);
    key.position.set(2.8, 4.8, 3.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0006;
    const rim = new THREE.DirectionalLight(0xffe9c8, 0.5);
    rim.position.set(-2.6, 2.5, -2.4);
    this.scene.add(hemi, key, rim);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.ShadowMaterial({ opacity: 0.18 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.characterSlot.position.set(0, 0, -0.18);
    this.scene.add(this.characterSlot);
    this.scene.add(this.keyboard.group);

    this.startLoop();
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public setCameraPreset(preset: CameraPresetId): void {
    const target = new THREE.Vector3(0.14, 0.56, 0.24);
    switch (preset) {
      case 'front-closeup':
        this.camera.position.set(0.0, 1.08, 3.65);
        target.set(0.06, 0.58, 0.15);
        break;
      case 'top-down':
        this.camera.position.set(0.12, 3.35, 2.55);
        target.set(0.12, 0.32, 0.42);
        break;
      case 'corner-peek':
        this.camera.position.set(-1.35, 1.48, 3.55);
        target.set(0.16, 0.56, 0.22);
        break;
      default:
        if (this.isOrbitStage) {
          this.camera.position.set(1.38, 2.02, 4.25);
          target.set(0.14, 0.54, 0.26);
        } else {
          this.camera.position.set(1.52, 1.98, 4.08);
          target.set(0.14, 0.54, 0.24);
        }
        break;
    }
    if (this.controls) {
      this.controls.target.copy(target);
      this.controls.update();
    } else {
      this.camera.lookAt(target);
    }
  }

  public resize(): void {
    const w = Math.max(this.container.clientWidth, 100);
    const h = Math.max(this.container.clientHeight, 100);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public setPrivacy(active: boolean): void {
    this.stateMachine.setPrivacy(active);
  }

  public setPowerSave(active: boolean): void {
    this.stateMachine.setPowerSave(active);
    this.targetFps = active ? 12 : 60;
  }

  public setDragging(dragging: boolean): void {
    this.stateMachine.setDragging(dragging);
  }

  public setForcedPreview(state: PetAnimationState | null): void {
    this.stateMachine.setForcedPreview(state);
  }

  public triggerKeyDown(vk: number): void {
    const res = this.keyboard.pressByVk(vk);
    this.stateMachine.onKeyDown(res.side);
  }

  public triggerMouseMove(nx: number, ny: number): void {
    this.stateMachine.onPointerMove(nx, ny);
    this.keyboard.pulseMouse(nx, ny, false);
  }

  public triggerMouseClick(): void {
    this.keyboard.pulseMouse(0.5, 0.5, true);
  }

  public triggerDirectPet(): void {
    this.stateMachine.onDirectPet();
  }

  public async applySettings(settings: AppSettings): Promise<void> {
    this.setCameraPreset(settings.cameraPreset);
    if (this.keyboard.getLayout() !== settings.keyboardLayout) {
      this.keyboard.rebuild(settings.keyboardLayout);
    }

    const kbSlot = settings.slots.keyboard;
    if (kbSlot === 'walnut-65') this.keyboard.setTheme('walnut-65');
    else if (kbSlot === 'dark-geek') this.keyboard.setTheme('dark-geek');
    else this.keyboard.setTheme('cream-65');

    const modelKey = JSON.stringify({
      preset: settings.activePreset,
      variant: settings.bodyVariant,
      slots: settings.slots,
      tints: settings.tints,
    });
    if (modelKey === this.currentSettingsKey) return;
    this.currentSettingsKey = modelKey;

    const seq = ++this.loadSeq;
    const isBakedBase =
      settings.activePreset === 'baked-egg-official' ||
      settings.slots.bodyFinish === 'baked-caramel';
    const hasBakedFull =
      isBakedBase &&
      settings.slots.headwear === 'polka-dot-cap' &&
      settings.slots.eyewear === 'round-sunglasses';
    const baseUrl = isBakedBase
      ? hasBakedFull
        ? bakedGlbUrl
        : bakedNakedGlbUrl
      : settings.bodyVariant === 'giant-30cm'
        ? giantGlbUrl
        : freshGlbUrl;
    const isGiantBase = baseUrl === giantGlbUrl;

    const gltf = await this.loader.loadAsync(baseUrl);
    if (seq !== this.loadSeq) return;

    this.disposeCurrentModel();
    const root = gltf.scene;
    // Normalize Blender export height (~1.4 units tall) onto stage comfortably
    const box = new THREE.Box3().setFromObject(root);
    const height = Math.max(box.max.y - box.min.y, 0.01);
    const normScale = (isGiantBase ? 1.32 : 1.18) / height;
    root.scale.setScalar(normScale);
    root.position.y = -box.min.y * normScale;

    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    this.characterSlot.add(root);
    this.activeModelRoot = root;
    this.bodyGroup = root.getObjectByName('BodyGroup') ?? root;

    // Handle modular workshop slots against base rig anchors
    await this.syncModularParts(settings, seq, hasBakedFull, isBakedBase, isGiantBase);
  }

  private enableShadows(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
  }

  private async syncModularParts(
    settings: AppSettings,
    seq: number,
    hasBakedFull: boolean,
    isBakedBase: boolean,
    isGiantBase: boolean,
  ): Promise<void> {
    if (!this.activeModelRoot) return;
    const root = this.activeModelRoot;

    // Attach Blender-generated workshop accessories at identity on their named anchors
    const headAnchor = root.getObjectByName('Anchor_HeadTop') ?? this.bodyGroup ?? root;
    const eyeAnchor = root.getObjectByName('Anchor_EyeBridge') ?? this.bodyGroup ?? root;
    const shellSlot = root.getObjectByName('Slot_Shell') ?? root;

    if (settings.slots.headwear === 'polka-dot-cap' && !hasBakedFull) {
      const capGltf = await this.loader.loadAsync(isGiantBase ? capGiantPartUrl : capPartUrl);
      if (seq !== this.loadSeq) return;
      this.enableShadows(capGltf.scene);
      this.extraHeadwear = capGltf.scene;
      headAnchor.add(this.extraHeadwear);
    } else if (settings.slots.headwear === 'sauna-yangmeori') {
      const towelGltf = await this.loader.loadAsync(
        isGiantBase ? saunaYangmeoriGiantUrl : saunaYangmeoriUrl,
      );
      if (seq !== this.loadSeq) return;
      this.enableShadows(towelGltf.scene);
      this.extraHeadwear = towelGltf.scene;
      headAnchor.add(this.extraHeadwear);
    }

    if (settings.slots.eyewear === 'round-sunglasses' && !hasBakedFull) {
      const gl = await this.loader.loadAsync(isGiantBase ? glassesGiantPartUrl : glassesPartUrl);
      if (seq !== this.loadSeq) return;
      this.enableShadows(gl.scene);
      this.extraEyewear = gl.scene;
      eyeAnchor.add(this.extraEyewear);
    }

    const matchesStockShell = isBakedBase
      ? settings.slots.shell === 'baked-caramel-shell'
      : settings.slots.shell === 'yellow-jagged-shell';
    if (!matchesStockShell) {
      for (const child of shellSlot.children) {
        child.visible = false;
      }
      if (
        settings.slots.shell === 'yellow-jagged-shell' ||
        settings.slots.shell === 'baked-caramel-shell'
      ) {
        const sh = await this.loader.loadAsync(isGiantBase ? shellGiantPartUrl : shellPartUrl);
        if (seq !== this.loadSeq) return;
        this.enableShadows(sh.scene);
        if (settings.slots.shell === 'baked-caramel-shell') {
          sh.scene.traverse((child) => {
            if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
              child.material.color.setHex(0xb06424);
            }
          });
        }
        this.extraShell = sh.scene;
        shellSlot.add(this.extraShell);
      }
    }

    if (settings.slots.deskDecor === 'mood-lamp') {
      const lampGltf = await this.loader.loadAsync(moodLampUrl);
      if (seq !== this.loadSeq) return;
      this.enableShadows(lampGltf.scene);
      this.extraDecor = lampGltf.scene;
      this.extraDecor.position.set(-1.35, 0, 0.45);
      this.scene.add(this.extraDecor);
    }
  }

  private disposeObjectTree(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          m?.dispose();
        }
      }
    });
  }

  private disposeCurrentModel(): void {
    for (const extra of [this.extraHeadwear, this.extraEyewear, this.extraShell, this.extraDecor]) {
      if (extra) {
        extra.parent?.remove(extra);
        this.disposeObjectTree(extra);
      }
    }
    this.extraHeadwear = null;
    this.extraEyewear = null;
    this.extraShell = null;
    this.extraDecor = null;

    if (this.activeModelRoot) {
      this.characterSlot.remove(this.activeModelRoot);
      this.disposeObjectTree(this.activeModelRoot);
      this.activeModelRoot = null;
    }
    this.bodyGroup = null;
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const minInterval = 1000 / this.targetFps;
      if (now - this.lastRenderMs < minInterval * 0.85) return;
      this.lastRenderMs = now;

      const dt = Math.min(this.clock.getDelta(), 0.08);
      const t = this.clock.elapsedTime;
      const snap = this.stateMachine.step(dt);
      this.keyboard.step(dt);

      if (this.bodyGroup) {
        const isSleep = snap.state === 'sleep';
        const isPrivacy = snap.state === 'privacy';
        const breath = Math.sin(t * (isSleep ? 1.5 : 2.8)) * (isSleep ? 0.025 : 0.016);
        const bounceY = Math.sin(snap.petBounce * Math.PI) * (snap.state === 'petting' ? 0.14 : 0.03);
        const leanX = isPrivacy ? 0.2 : snap.state === 'typing' ? 0.09 : isSleep ? 0.14 : 0;
        const leanZ = snap.state === 'typing' ? snap.activeSide * -0.04 : Math.sin(t * 1.1) * 0.015;

        this.bodyGroup.position.y = bounceY;
        this.bodyGroup.scale.set(
          1 + breath * 0.4 + snap.petBounce * 0.04 + (isPrivacy ? 0.03 : 0),
          1 - breath - snap.petBounce * 0.04 - (isSleep ? 0.05 : isPrivacy ? 0.06 : 0),
          1 + breath * 0.4 + snap.petBounce * 0.04 + (isPrivacy ? 0.03 : 0),
        );
        this.bodyGroup.rotation.x = THREE.MathUtils.lerp(this.bodyGroup.rotation.x, leanX, Math.min(1, dt * 10));
        this.bodyGroup.rotation.z = THREE.MathUtils.lerp(this.bodyGroup.rotation.z, leanZ, Math.min(1, dt * 10));
      }

      this.controls?.update();
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.disposeCurrentModel();
    this.renderer.dispose();
  }
}
