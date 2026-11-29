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
import { BUILTIN_PARTS } from '../../workshop/catalog';
import { SoundFx } from '../audio/soundFx';
import { ParticleFx } from './ParticleFx';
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
  private readonly particles = new ParticleFx();
  private readonly sound = new SoundFx();
  private readonly crown = new THREE.Vector3(0, 1.18, -.18);
  private crownAnchor?: THREE.Object3D;
  private expressions: Array<THREE.Object3D | undefined> = [];
  private gazeEyes: THREE.Object3D[] = [];
  private cheeks: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
  private blush = 0;
  private latestSettings?: AppSettings;
  private cameraPreset?: CameraPresetId;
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
    this.scene.add(this.keyboard.group, this.particles.group);
    this.renderer.domElement.addEventListener('pointermove', this.onLocalPointer);
    this.renderer.domElement.addEventListener('pointerleave', this.resetPointer);

    this.startLoop();
  }

  private readonly onLocalPointer = (event: PointerEvent) => {
    const bounds = this.renderer.domElement.getBoundingClientRect();
    this.triggerMouseMove((event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height);
  };

  private readonly resetPointer = () => this.triggerMouseMove(.5, .5);

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public setCameraPreset(preset: CameraPresetId, force = false): void {
    if (!force && this.cameraPreset === preset) return;
    this.cameraPreset = preset;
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
    this.fitStage();
  }

  public resetCameraView(): void {
    this.setCameraPreset(this.cameraPreset ?? 'classic-desk', true);
  }

  public setAutoRotate(enabled: boolean): void {
    if (!this.controls) return;
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = 1.6;
  }

  private fitStage(): void {
    // Keep the keyboard and mouse in view in narrow workshop panels and pet windows.
    this.camera.zoom = 1;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    const keyboard = new THREE.Box3().setFromObject(this.keyboard.group);
    const point = new THREE.Vector3();
    let extent = 1;
    for (const x of [keyboard.min.x, keyboard.max.x]) {
      for (const z of [keyboard.min.z, keyboard.max.z]) {
        point.set(x, keyboard.max.y, z).project(this.camera);
        extent = Math.max(extent, Math.abs(point.x) / .94, Math.abs(point.y) / .94);
      }
    }
    this.camera.zoom = 1 / extent;
    this.camera.updateProjectionMatrix();
  }

  public resize(): void {
    const w = Math.max(this.container.clientWidth, 100);
    const h = Math.max(this.container.clientHeight, 100);
    this.camera.aspect = w / h;
    this.fitStage();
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
    if (this.stateMachine.isPrivacyActive()) return;
    const res = this.keyboard.pressByVk(vk);
    this.stateMachine.onKeyDown(res.side);
    this.particles.keyDown(res.target);
    this.sound.play('key', res.side);
  }

  public triggerMouseMove(nx: number, ny: number): void {
    this.stateMachine.onPointerMove(nx, ny);
    this.keyboard.pulseMouse(nx, ny, false);
  }

  public triggerMouseClick(): void {
    this.keyboard.pulseMouse(0.5, 0.5, true);
    this.sound.play('mouse');
  }

  public triggerDirectPet(): void {
    this.stateMachine.onDirectPet();
    this.sound.play('pet');
  }

  public async applySettings(settings: AppSettings): Promise<void> {
    this.latestSettings = settings;
    this.setCameraPreset(settings.cameraPreset);
    if (this.keyboard.getLayout() !== settings.keyboardLayout) {
      this.keyboard.rebuild(settings.keyboardLayout);
      this.fitStage();
    }

    const kbSlot = settings.slots.keyboard;
    if (kbSlot === 'walnut-65') this.keyboard.setTheme('walnut-65');
    else if (kbSlot === 'dark-geek') this.keyboard.setTheme('dark-geek');
    else this.keyboard.setTheme('cream-65');

    const { bodyFinish, shell, headwear, eyewear, deskDecor } = settings.slots;
    const modelKey = JSON.stringify([settings.bodyVariant, bodyFinish, shell, headwear, eyewear, deskDecor]);
    if (modelKey === this.currentSettingsKey) {
      this.applyTints(settings);
      return;
    }
    this.currentSettingsKey = modelKey;

    const seq = ++this.loadSeq;
    const isBakedBase = bodyFinish === 'baked-caramel';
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

    try {
      await this.loadModel(settings, seq, baseUrl, hasBakedFull, isBakedBase, isGiantBase);
    } catch (error) {
      if (seq !== this.loadSeq) return;
      this.currentSettingsKey = '';
      throw error;
    }
  }

  private async loadModel(
    settings: AppSettings, seq: number, baseUrl: string,
    hasBakedFull: boolean, isBakedBase: boolean, isGiantBase: boolean,
  ): Promise<void> {
    const gltf = await this.loader.loadAsync(baseUrl);
    if (seq !== this.loadSeq) {
      this.disposeObjectTree(gltf.scene);
      return;
    }

    this.disposeCurrentModel();
    const root = gltf.scene;
    // Normalize Blender export height (~1.4 units tall) onto stage comfortably
    const box = new THREE.Box3().setFromObject(root);
    const height = Math.max(box.max.y - box.min.y, 0.01);
    const normScale = (isGiantBase ? 1.32 : 1.18) / height;
    root.scale.setScalar(normScale);
    root.position.y = -box.min.y * normScale;

    this.enableShadows(root);
    this.characterSlot.add(root);
    this.activeModelRoot = root;
    this.bodyGroup = root.getObjectByName('BodyGroup') ?? root;
    this.crownAnchor = root.getObjectByName('Anchor_HeadTop');
    this.expressions = ['Idle', 'Closed', 'Happy'].map((state) => root.getObjectByName(`Expr_${state}`));
    this.gazeEyes = [];
    this.cheeks = [];
    for (const side of ['Left', 'Right']) {
      const eye = this.expressions[0]?.getObjectByName(`Eye${side}`);
      if (eye) this.gazeEyes.push(eye);
      const cheek = root.getObjectByName(`CheekBlush${side}`);
      if (!(cheek instanceof THREE.Mesh) || !(cheek.material instanceof THREE.MeshStandardMaterial)) continue;
      cheek.castShadow = false;
      cheek.material.transparent = true;
      cheek.material.depthWrite = false;
      cheek.material.opacity = 0;
      this.cheeks.push(cheek);
    }

    this.registerTint(root.getObjectByName('BodyMesh'), settings.slots.bodyFinish);
    for (const side of ['Left', 'Right']) {
      this.registerTint(root.getObjectByName(`Foot${side}`), settings.slots.bodyFinish);
    }
    if (hasBakedFull) {
      this.registerTint(this.crownAnchor, settings.slots.headwear);
      this.registerTint(root.getObjectByName('Anchor_EyeBridge'), settings.slots.eyewear);
    }

    // Handle modular workshop slots against base rig anchors
    this.applyTints(this.latestSettings ?? settings);
    await this.syncModularParts(settings, seq, hasBakedFull, isBakedBase, isGiantBase);
    if (seq === this.loadSeq) this.applyTints(this.latestSettings ?? settings);
  }

  private registerTint(root: THREE.Object3D | undefined, partId: string | null): void {
    if (!root || !partId) return;
    const channel = BUILTIN_PARTS.find((part) => part.partId === partId)?.tintChannels?.[0];
    if (!channel) return;
    root.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
      if (partId === 'round-sunglasses' && mesh.name.startsWith('SmokeLens')) return;
      mesh.userData.tint = { partId, channel, base: mesh.material.color.clone(), textured: Boolean(mesh.material.map) };
    });
  }

  public applyTints(settings: AppSettings): void {
    this.latestSettings = settings;
    const selected = new THREE.Color();
    const defaults = new THREE.Color();
    this.activeModelRoot?.traverse((mesh) => {
      const tint = mesh.userData.tint;
      if (!tint || !(mesh instanceof THREE.Mesh)) return;
      const hex = settings.tints[tint.partId]?.[tint.channel.id];
      const color = mesh.material.color as THREE.Color;
      color.copy(tint.base);
      if (!hex || hex.toLowerCase() === tint.channel.defaultHex) return;
      selected.set(hex);
      if (tint.textured) {
        defaults.set(tint.channel.defaultHex);
        selected.setRGB(selected.r / defaults.r, selected.g / defaults.g, selected.b / defaults.b);
        color.multiply(selected);
      } else {
        color.copy(selected);
      }
    });
  }

  private enableShadows(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child.userData.hiddenByDefault) child.visible = false;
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
      if (seq !== this.loadSeq) {
        this.disposeObjectTree(capGltf.scene);
        return;
      }
      this.enableShadows(capGltf.scene);
      this.registerTint(capGltf.scene, settings.slots.headwear);
      this.extraHeadwear = capGltf.scene;
      headAnchor.add(this.extraHeadwear);
    } else if (settings.slots.headwear === 'sauna-yangmeori') {
      const towelGltf = await this.loader.loadAsync(
        isGiantBase ? saunaYangmeoriGiantUrl : saunaYangmeoriUrl,
      );
      if (seq !== this.loadSeq) {
        this.disposeObjectTree(towelGltf.scene);
        return;
      }
      this.enableShadows(towelGltf.scene);
      this.registerTint(towelGltf.scene, settings.slots.headwear);
      this.extraHeadwear = towelGltf.scene;
      headAnchor.add(this.extraHeadwear);
    }

    if (settings.slots.eyewear === 'round-sunglasses' && !hasBakedFull) {
      const gl = await this.loader.loadAsync(isGiantBase ? glassesGiantPartUrl : glassesPartUrl);
      if (seq !== this.loadSeq) {
        this.disposeObjectTree(gl.scene);
        return;
      }
      this.enableShadows(gl.scene);
      this.registerTint(gl.scene, settings.slots.eyewear);
      this.extraEyewear = gl.scene;
      eyeAnchor.add(this.extraEyewear);
    }

    const matchesStockShell = isBakedBase
      ? settings.slots.shell === 'baked-caramel-shell'
      : settings.slots.shell === 'yellow-jagged-shell';
    if (matchesStockShell) {
      this.registerTint(shellSlot, settings.slots.shell);
    } else {
      for (const child of shellSlot.children) {
        child.visible = false;
      }
      if (
        settings.slots.shell === 'yellow-jagged-shell' ||
        settings.slots.shell === 'baked-caramel-shell'
      ) {
        const sh = await this.loader.loadAsync(isGiantBase ? shellGiantPartUrl : shellPartUrl);
        if (seq !== this.loadSeq) {
          this.disposeObjectTree(sh.scene);
          return;
        }
        this.enableShadows(sh.scene);
        if (settings.slots.shell === 'baked-caramel-shell') {
          sh.scene.traverse((child) => {
            if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
              child.material.color.setHex(0xb06424);
            }
          });
        }
        this.registerTint(sh.scene, settings.slots.shell);
        this.extraShell = sh.scene;
        shellSlot.add(this.extraShell);
      }
    }

    if (settings.slots.deskDecor === 'mood-lamp') {
      const lampGltf = await this.loader.loadAsync(moodLampUrl);
      if (seq !== this.loadSeq) {
        this.disposeObjectTree(lampGltf.scene);
        return;
      }
      this.enableShadows(lampGltf.scene);
      this.extraDecor = lampGltf.scene;
      this.extraDecor.position.set(-1.35, 0, 0.45);
      this.scene.add(this.extraDecor);
    }
  }

  private disposeObjectTree(obj: THREE.Object3D): void {
    const textures = new Set<THREE.Texture>();
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          for (const value of Object.values(m ?? {})) {
            if (value instanceof THREE.Texture) textures.add(value);
          }
          m?.dispose();
        }
      }
    });
    for (const texture of textures) texture.dispose();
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
    this.crownAnchor = undefined;
    this.expressions = [];
    this.gazeEyes = [];
    this.cheeks = [];
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const minInterval = 1000 / this.targetFps;
      if (now - this.lastRenderMs < minInterval * 0.85) return;
      this.lastRenderMs = now;

      const dt = Math.min(this.clock.getDelta(), 0.15);
      const t = this.clock.elapsedTime;
      const snap = this.stateMachine.step(dt);
      this.keyboard.step(dt);
      const isPrivacy = snap.state === 'privacy';
      const isSleep = snap.state === 'sleep';
      const hotTyping = snap.state === 'typing' && snap.typingHeat > .6;
      const petting = snap.state === 'petting';
      const expression = isPrivacy || isSleep ? 1 : petting || hotTyping ? 2 : snap.blinking ? 1 : 0;
      for (const [index, group] of this.expressions.entries()) {
        if (group) group.visible = index === expression;
      }
      this.blush = THREE.MathUtils.damp(this.blush, petting ? .72 : isPrivacy ? .52 : hotTyping ? .36 : 0, 9, dt);
      for (const cheek of this.cheeks) {
        cheek.visible = this.blush > .008;
        cheek.material.opacity = this.blush;
      }

      if (this.bodyGroup) {
        const tracksPointer = snap.state === 'idle' || snap.state === 'typing';
        const gazeX = tracksPointer ? THREE.MathUtils.clamp(snap.pointerNX - .5, -.5, .5) : 0;
        const gazeY = tracksPointer ? THREE.MathUtils.clamp(snap.pointerNY - .5, -.5, .5) : 0;
        for (const eye of this.gazeEyes) {
          eye.rotation.y = THREE.MathUtils.damp(eye.rotation.y, gazeX * .048, 12, dt);
          eye.rotation.x = THREE.MathUtils.damp(eye.rotation.x, gazeY * .014, 12, dt);
        }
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
        this.bodyGroup.rotation.x = THREE.MathUtils.damp(this.bodyGroup.rotation.x, leanX + gazeY * .09, 10, dt);
        this.bodyGroup.rotation.y = THREE.MathUtils.damp(this.bodyGroup.rotation.y, gazeX * .13, 8, dt);
        this.bodyGroup.rotation.z = THREE.MathUtils.damp(this.bodyGroup.rotation.z, leanZ - gazeX * .06, 10, dt);
      }

      this.crownAnchor?.getWorldPosition(this.crown);
      this.particles.step(dt, snap, this.crown);
      this.controls?.update();
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.loadSeq++;
    this.particles.dispose();
    this.keyboard.dispose();
    this.sound.dispose();
    this.controls?.dispose();
    this.renderer.domElement.removeEventListener('pointermove', this.onLocalPointer);
    this.renderer.domElement.removeEventListener('pointerleave', this.resetPointer);
    this.disposeCurrentModel();
    this.renderer.dispose();
  }
}
