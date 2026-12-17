import { monitorPet, windowsRendering } from '../windowsRendering';
import type { Policy } from '../renderPolicy';
import { HatchShell } from './HatchShell';
import { FrameClock } from './FrameClock';
import { FocusBase } from './FocusBase';
import { getCameraPresetSpec, type CameraOrbit } from '../cameraPresets';
import { PET_BASE_SCALE } from '../stage';
import { HatchDesk } from './hatchDesk';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import freshGlbUrl from '../../../assets/models/taenggeu-fresh.glb?url';
import bakedGlbUrl from '../../../assets/models/taenggeu-baked-egg.glb?url';
import bakedNakedGlbUrl from '../../../assets/models/taenggeu-baked-naked.glb?url';
import shellPartUrl from '../../../assets/models/parts/yellow-jagged-shell.glb?url';
import headphonesUrl from '../../../assets/models/parts/music-headphones.glb?url';
import type {
  AppSettings,
  CameraPresetId,
  ExpressionId,
  PetAnimationState,
  PostureId,
  SoundProfileId,
} from '../../state/types';
import type { InteractiveHitResult, TaenggeuStage } from '../stage';
import { PetStateMachine, type AudioBeat, type FocusMotion, type MusicMode, type PetStateSnapshot, type Zone } from '../../state/petStateMachine';
import { BUILTIN_PARTS } from '../../workshop/catalog';
import { HEADPHONE_CHANNELS, HEADPHONE_PART_ID, headphonePart } from '../../workshop/headphonePalette';
import { SoundFx } from '../audio/soundFx';
import { ParticleFx } from './ParticleFx';
import { KeyboardStage, keyBubbleLabel } from './KeyboardStage';

export class TaenggeuScene implements TaenggeuStage {
  private readonly container: HTMLElement;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private policy?: Policy;
  private monitor?: ReturnType<typeof monitorPet>;
  private antialias = true;
  private shadowDue = 0;
  private readonly shadowFloor: THREE.Mesh;
  private renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls | null = null;
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly isOrbitStage: boolean;
  private readonly loader = new GLTFLoader();
  private readonly desk = new HatchDesk();
  private readonly keyboard: KeyboardStage;
  private readonly particles = new ParticleFx();
  private readonly sound: SoundFx;
  private readonly useSoundPreferences: boolean;
  private readonly crown = new THREE.Vector3(0, 1.18, -.18);
  private crownAnchor?: THREE.Object3D;
  private expressions: Array<THREE.Object3D | undefined> = [];
  private eyePivots: Array<{ pivot: THREE.Group; baseY: number }> = [];
  private eyeLookX = 0;
  private eyeLookY = 0;
  private bodyLookX = 0;
  private bodyLookY = 0;
  private cheeks: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
  private readonly footBaseY = new WeakMap<THREE.Object3D, number>();
  private standFeet: THREE.Object3D[] = [];
  private sitFeet: THREE.Object3D[] = [];
  private sitDrop = 0.075;
  private posture: PostureId = 'standing';
  private postureBlend = 0;
  private forcedExpression: ExpressionId = 'auto';
  private blush = 0;
  private latestSettings?: AppSettings;
  private orbitGoal?: CameraOrbit;
  private cameraPreset?: CameraPresetId;
  private readonly stateMachine = new PetStateMachine();

  private readonly characterSlot = new THREE.Group();
  private readonly characterBounds = new THREE.Box3();
  private readonly fittedCharacterBounds = new THREE.Box3();
  private activeModelRoot: THREE.Object3D | null = null;
  private bodyGroup: THREE.Object3D | null = null;

  private headphonesLoadingFor: THREE.Object3D | undefined;
  private headphones: THREE.Object3D | undefined;
  private headphoneAnchor?: THREE.Group;
  private extraHeadwear: THREE.Object3D | null = null;
  private extraEyewear: THREE.Object3D | null = null;
  private extraShell: THREE.Object3D | null = null;

  private readonly clock = new FrameClock(() => this.frameCap(),
    (now, elapsed) => this.drawFrame(now, elapsed));
  private readonly wakeControls = () => this.clock.wake();
  private phase = 0;
  private nextProjection = 0;
  private paused = false;
  private pausedAt = 0;
  private disposed = false;
  private lastSnapshot: PetStateSnapshot | null = null;
  private lastExpression = 'idle';
  private lastHitZone: Zone | null = null;
  private lastHitHeight: number | null = null;
  private globalPointer?: { x: number; y: number; time: number };
  private windowDragging = false;
  private localPointer?: { x: number; y: number; time: number };
  private localVelocity = { x: 0, y: 0 };
  private loadSeq = 0;
  private currentSettingsKey = '';
  private readonly raycaster = new THREE.Raycaster();
  private readonly rayNdc = new THREE.Vector2();

  constructor(container: HTMLElement, opts: { canvas?: HTMLCanvasElement; orbit?: boolean; soundPreferences?: boolean }) {
    this.container = container;
    this.useSoundPreferences = opts.soundPreferences ?? false;
    this.sound = new SoundFx(this.useSoundPreferences);
    this.isOrbitStage = Boolean(opts.orbit);
    this.keyboard = new KeyboardStage(() => this.fitStage(), this.isOrbitStage);
    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(32, w / h, 0.1, 40);

    this.renderer = this.makeRenderer(true, w, h, opts.canvas);
    if (!opts.canvas) {
      container.appendChild(this.renderer.domElement);
    }

    if (opts.orbit) {
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.addEventListener('change', this.wakeControls);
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

    const hemi = new THREE.HemisphereLight(0xffffff, 0xf3ede4, 2.1);
    const key = new THREE.DirectionalLight(0xfffaf2, 1.85);
    key.position.set(2.4, 4.4, 4.0);
    key.castShadow = true;
    const shadowSize = this.isOrbitStage ? 1024 : 512;
    key.shadow.mapSize.set(shadowSize, shadowSize);
    if (!this.isOrbitStage) Object.assign(key.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.bias = -0.0006;
    const fill = new THREE.DirectionalLight(0xfffdf9, 0.95);
    fill.position.set(-2.6, 1.8, 3.8);
    const rim = new THREE.DirectionalLight(0xfff1d8, 0.55);
    rim.position.set(-2.4, 2.5, -2.4);
    this.scene.add(hemi, key, fill, rim);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.ShadowMaterial({ opacity: 0.18 }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.shadowFloor = floor;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.characterSlot.position.set(0, 0, -0.18);
    this.scene.add(this.characterSlot);
    this.desk.add(this.keyboard.group);
    this.scene.add(this.desk, this.particles.group);
    this.bindCanvas();
    if (windowsRendering && container.id === 'pet-stage-host') {
      this.monitor = monitorPet(() => this.renderer.getContext(), policy => this.configure(policy),
        () => ({ cap: this.frameCap(), saving: !!this.lastSnapshot?.powerSaveActive }));
    }
    this.clock.start();
  }

  private frameCap() {
    return Math.min(this.latestSettings?.fpsCap ?? 60, this.policy?.active ?? 60);
  }

  private makeRenderer(antialias: boolean, w: number, h: number, canvas?: HTMLCanvasElement) {
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias,
      alpha: true,
      powerPreference: 'low-power',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    this.particles.preload(renderer);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    return renderer;
  }

  private bindCanvas() {
    this.renderer.domElement.addEventListener('pointermove', this.onLocalPointer);
    this.renderer.domElement.addEventListener('pointerleave', this.resetPointer);
    this.renderer.domElement.addEventListener('pointerdown', this.onLocalMouseDown);
    this.renderer.domElement.addEventListener('wheel', this.onLocalWheel, { passive: true });

    this.renderer.domElement.addEventListener('webglcontextrestored', this.restored);
  }

  private readonly restored = () => this.monitor?.refresh();

  private configure(policy: Policy) {
    // MSAA is immutable once WebGL owns the canvas. Preserve the scene, camera,
    // animations and DOM styling across a replacement of the drawing surface.
    if (this.antialias !== policy.aa) {
      const old = this.renderer;
      const size = old.getSize(this.viewport);
      try {
        this.renderer = this.makeRenderer(policy.aa, size.x, size.y);
        this.antialias = policy.aa;
      } catch {
        // Keep the live context if the driver refuses a second one.
        this.renderer = old;
      }
      if (old !== this.renderer) {
        const canvas = this.renderer.domElement;
        canvas.className = old.domElement.className;
        canvas.classList.remove('dragging');
        canvas.style.cssText = old.domElement.style.cssText;
        this.controls?.disconnect();
        old.domElement.replaceWith(canvas);
        this.controls?.connect(canvas);
        this.bindCanvas();
        this.scene.traverse(node => {
          if (node instanceof THREE.DirectionalLight) {
            node.shadow.map?.dispose();
            node.shadow.map = null;
          }
        });
        old.dispose();
        old.forceContextLoss();
      }
    }
    this.policy = policy;
    const ratio = Math.min(window.devicePixelRatio || 1, policy.dpr);
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    const shadows = this.renderer.shadowMap;
    this.shadowFloor.visible = shadows.enabled = policy.shadows !== 'off';
    shadows.autoUpdate = policy.shadows === 'live';
    shadows.needsUpdate = true;
    this.shadowDue = 0;
    if (this.particles.limit !== policy.particles) this.particles.clear();
    this.particles.limit = policy.particles;
    this.clock.wake(true);
  }

  private strokingEnabled = false;
  private lastStrokeZone: Zone | null = null;
  private strokeCount = 0;
  private readonly bodyRay = new THREE.Raycaster();

  public setStrokingEnabled(enabled: boolean): void {
    this.strokingEnabled = enabled;
    if (!enabled) this.stateMachine.cancelStroke();
  }

  private readonly onLocalPointer = (event: PointerEvent) => {
    const now = performance.now();
    const previous = this.localPointer;
    const dt = previous ? (now - previous.time) / 1000 : 0;
    this.localPointer = { x: event.screenX, y: event.screenY, time: now };
    this.localVelocity = previous && dt > 0 && dt < .15
      ? { x: (event.screenX - previous.x) / dt, y: (event.screenY - previous.y) / dt }
      : { x: 0, y: 0 };
    if (!this.globalPointer || now - this.globalPointer.time > 250) {
      if (this.globalPointer) this.stateMachine.resetPointerTracking();
      this.globalPointer = undefined;
      if (this.windowDragging) this.setDragging(true, this.localVelocity.x, this.localVelocity.y);
      const bounds = this.renderer.domElement.getBoundingClientRect();
      this.updatePointer((event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height);
    }
    if (this.hatch || !this.strokingEnabled || event.buttons || event.pointerType !== 'mouse' || this.windowDragging
      || this.latestSettings?.clickThrough || this.stateMachine.isPrivacyActive()) {
      this.stateMachine.cancelStroke();
      return;
    }
    const hit = this.bodyHit(event);
    if (hit) this.sampleStroke(hit.zone, event.clientX, event.clientY, hit.height);
    else this.stateMachine.onStroke(null, event.clientX, event.clientY, performance.now());
  };

  private readonly resetPointer = () => {
    this.stateMachine.cancelStroke();
    this.localPointer = undefined;
    if (this.globalPointer && performance.now() - this.globalPointer.time <= 250) return;
    this.stateMachine.resetPointerTracking();
    this.updatePointer(.5, .5);
    this.stateMachine.resetPointerTracking();
  };

  private readonly onLocalMouseDown = () => {
    this.clock.wake();
    this.stateMachine.cancelStroke();
    this.stateMachine.onActivity();
  };

  private readonly onLocalWheel = (event: WheelEvent) => this.triggerMouseWheel(event.deltaY);

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public hitTestInteractive(clientX: number, clientY: number): InteractiveHitResult {
    const bounds = this.renderer.domElement.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) {
      return { hit: false, target: null, meshName: null };
    }
    const nx = ((clientX - bounds.left) / bounds.width) * 2 - 1;
    const ny = -((clientY - bounds.top) / bounds.height) * 2 + 1;
    if (nx < -1 || nx > 1 || ny < -1 || ny > 1) {
      return { hit: false, target: null, meshName: null };
    }
    this.rayNdc.set(nx, ny);
    this.raycaster.setFromCamera(this.rayNdc, this.camera);
    const roots: THREE.Object3D[] = [this.characterSlot];
    if (this.shell) roots.push(...this.shell.surfaces);
    if (this.desk.visible && !this.hatch) roots.push(this.keyboard.group);
    const hits = this.raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      if (!this.isObjectVisibleInHierarchy(hit.object)) continue;
      if (this.isOverlayMaterial(hit.object)) continue;
      const target = !this.isDescendantOf(hit.object, this.keyboard.group)
        ? 'character'
        : this.keyboard.isMouseObject(hit.object)
          ? 'mouse'
          : 'keyboard';
      return {
        hit: true,
        target,
        meshName: hit.object.name || null,
      };
    }
    return { hit: false, target: null, meshName: null };
  }

  private isObjectVisibleInHierarchy(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  private isOverlayMaterial(obj: THREE.Object3D): boolean {
    const mesh = obj as THREE.Mesh;
    const mat = mesh.material;
    if (!mat) return false;
    const materials = Array.isArray(mat) ? mat : [mat];
    return materials.every((m) => m.transparent && !m.depthWrite && m.opacity < 0.05);
  }

  private isDescendantOf(obj: THREE.Object3D, ancestor: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parent;
    }
    return false;
  }

  public getKeyBubbleLabel(vk: number, macOS: boolean): string | undefined {
    return keyBubbleLabel(vk, macOS);
  }

  private readonly musicView = new THREE.Matrix4();
  private readonly musicProjection = new THREE.Matrix4();
  private readonly anchorPoint = new THREE.Vector3();

  public getMusicAnchor(): { x: number; y: number } {
    const crown = this.getFeedbackAnchor();
    if (!this.activeModelRoot) return crown;
    // Sample the visible silhouette, including tilted headwear and headphones.
    // Projecting box corners would leave extra space above rounded accessories.
    const view = this.musicView.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const projection = this.musicProjection;
    const point = this.anchorPoint;
    let top = -Infinity;
    this.activeModelRoot.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh)) return;
      const positions = mesh.geometry.attributes.position;
      projection.multiplyMatrices(view, mesh.matrixWorld);
      const stride = Math.ceil(positions.count / 512);
      for (let i = 0; i < positions.count; i += stride) {
        point.fromBufferAttribute(positions, i).applyMatrix4(projection);
        top = Math.max(top, point.y);
      }
    });
    return { x: crown.x, y: Number.isFinite(top) ? (1 - top) / 2 : crown.y };
  }

  public getFeedbackAnchor(target?: { kind: 'mouse' } | { kind: 'key'; vk: number }): { x: number; y: number } {
    if (target?.kind === 'mouse') {
      const point = this.keyboard.getMouseWorldPosition();
      point.project(this.camera);
      return {
        x: THREE.MathUtils.clamp((point.x + 1) / 2, .14, .86),
        y: THREE.MathUtils.clamp((1 - point.y) / 2, .14, .88),
      };
    }
    if (target?.kind === 'key') {
      const point = this.keyboard.getKeyWorldPosition(target.vk);
      point.project(this.camera);
      return {
        x: THREE.MathUtils.clamp((point.x + 1) / 2, .12, .88),
        y: THREE.MathUtils.clamp((1 - point.y) / 2, .14, .86),
      };
    }
    const point = this.anchorPoint.copy(this.crown);
    this.crownAnchor?.getWorldPosition(point);
    point.project(this.camera);
    return {
      x: THREE.MathUtils.clamp((point.x + 1) / 2, .24, .76),
      y: THREE.MathUtils.clamp((1 - point.y) / 2, .18, .8),
    };
  }

  public setCameraPreset(preset: CameraPresetId, force = false): void {
    this.clock.wake();
    const spec = getCameraPresetSpec(preset);
    if (!force && this.cameraPreset === spec.id) return;
    this.orbitGoal = undefined;
    this.cameraPreset = spec.id;
    const target = new THREE.Vector3(...spec.target);
    this.camera.position.set(...spec.position);
    if (this.controls) {
      this.controls.target.copy(target);
      this.controls.update();
    } else {
      this.camera.lookAt(target);
    }
    this.syncKeyboardLayout();
    this.fitStage();
  }

  public readonly supportsOrbit = true;

  public getCameraOrbit(): CameraOrbit {
    const { target } = getCameraPresetSpec(this.cameraPreset);
    const offset = this.camera.position.clone().sub(new THREE.Vector3(...target));
    return { yaw: Math.atan2(offset.x, offset.z), pitch: Math.atan2(offset.y, Math.hypot(offset.x, offset.z)) };
  }

  public setCameraOrbit(orbit: CameraOrbit, immediate = false): void {
    this.clock.wake();
    this.orbitGoal = orbit;
    if (immediate) this.stepOrbit(1);
  }

  private stepOrbit(dt: number): void {
    if (!this.orbitGoal) return;
    const current = this.getCameraOrbit();
    const delta = this.orbitGoal.yaw - current.yaw;
    const dy = Math.atan2(Math.sin(delta), Math.cos(delta));
    const dp = this.orbitGoal.pitch - current.pitch;
    const settled = Math.hypot(dy, dp) < .0005 || dt >= 1;
    const weight = settled ? 1 : 1 - Math.exp(-18 * dt);
    const yaw = current.yaw + dy * weight;
    const pitch = current.pitch + dp * weight;
    const spec = getCameraPresetSpec(this.cameraPreset);
    const target = new THREE.Vector3(...spec.target);
    const radius = new THREE.Vector3(...spec.position).distanceTo(target);
    this.camera.position.setFromSphericalCoords(radius, Math.PI / 2 - pitch, yaw).add(target);
    this.controls?.target.copy(target);
    this.camera.lookAt(target);
    this.syncKeyboardLayout();
    this.fitStage();
    if (settled) this.orbitGoal = undefined;
  }

  private syncKeyboardLayout(): void {
    if (!this.latestSettings) return;
    const { keyboardLayout, keyboardHorizontal } = this.latestSettings;
    const viewerYaw = this.getCameraOrbit().yaw;
    this.keyboard.setLayout(keyboardLayout, keyboardHorizontal, viewerYaw);
  }

  public resetCameraView(): void {
    this.setCameraPreset(this.cameraPreset ?? 'classic-desk', true);
  }

  public setAutoRotate(enabled: boolean): void {
    this.clock.wake();
    if (!this.controls) return;
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = 1.6;
  }

  private fitStage(): void {
    this.camera.zoom = 1;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    const deskBounds = this.keyboard.getFramingBounds();
    const point = new THREE.Vector3();
    let extent = 1;
    const fittedCharacterBounds = this.fittedCharacterBounds.copy(this.characterBounds);
    if (!fittedCharacterBounds.isEmpty()) {
      fittedCharacterBounds.min.multiplyScalar(this.characterSlot.scale.x).add(this.characterSlot.position);
      fittedCharacterBounds.max.multiplyScalar(this.characterSlot.scale.x).add(this.characterSlot.position);
    }
    for (const bounds of [deskBounds, fittedCharacterBounds]) {
      if (bounds.isEmpty()) continue;
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) {
            point.set(x, y, z).project(this.camera);
            extent = Math.max(extent, Math.abs(point.x) / .94, Math.abs(point.y) / .94);
          }
        }
      }
    }
    this.camera.zoom = 1 / extent;
    this.camera.updateProjectionMatrix();
  }

  public resize(): void {
    if (this.paused || this.disposed) return;
    this.clock.wake();
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.fitStage();
    this.renderer.setSize(w, h, false);
  }

  public setPrivacy(active: boolean): void {
    this.clock.wake();
    this.stateMachine.setPrivacy(active);
    if (active) this.clearPrivateInput();
  }

  public setPowerSave(active: boolean): void {
    this.clock.wake();
    this.stateMachine.setPowerSave(active);
  }

  public setPaused(paused: boolean): void {
    if (this.disposed || this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.pausedAt = performance.now();
      this.clock.stop();
      this.keyboard.clearInput();
      this.particles.clear();
      this.globalPointer = this.localPointer = undefined;
      this.windowDragging = false;
      this.stateMachine.suspend();
      return;
    }
    this.stateMachine.resume((performance.now() - this.pausedAt) / 1000);
    this.resize();
    this.clock.start();
  }

  public setDragging(dragging: boolean, vx?: number, vy?: number): void {
    this.clock.wake();
    this.windowDragging = dragging;
    const recentPointer = this.localPointer && performance.now() - this.localPointer.time < 100;
    this.stateMachine.setDragging(
      dragging,
      vx ?? (recentPointer ? this.localVelocity.x : 0),
      vy ?? (recentPointer ? this.localVelocity.y : 0),
    );
  }

  private wearHeadphones = true;

  public setAudioBeat(pulse: AudioBeat | null): void {
    if (pulse) this.clock.wake();
    this.stateMachine.setAudioBeat(pulse);
  }

  public setMusicPlaying(playing: boolean, stars = false, headphones = true): void {
    this.wearHeadphones = headphones;
    this.setMusicMode(playing ? (stars ? 'taeyeon' : 'normal') : 'off');
  }

  public setMusicMode(mode: MusicMode, bpm?: number): void {
    this.clock.wake();
    if (this.isOrbitStage && mode !== 'off') this.stateMachine.onActivity();
    this.stateMachine.setMusic(mode, bpm);
    if (this.wearHeadphones && this.stateMachine.musicPlaying) void this.loadHeadphones();
  }

  private async loadHeadphones(): Promise<void> {
    const anchor = this.headphoneAnchor;
    if (!anchor || this.headphones || this.headphonesLoadingFor === anchor) return;
    this.headphonesLoadingFor = anchor;
    try {
      const { scene } = await this.loader.loadAsync(headphonesUrl);
      if (this.headphoneAnchor !== anchor) {
        this.disposeObjectTree(scene);
        return;
      }
      this.headphones = scene;
      scene.visible = false;
      this.enableShadows(scene);
      this.mountAtAnchor(anchor, scene);
      if (this.latestSettings) this.applyHeadphoneTints(this.latestSettings);
      this.captureCharacterBounds();
      this.fitStage();
    } catch (error) {
      console.error(error);
    } finally {
      if (this.headphonesLoadingFor === anchor) this.headphonesLoadingFor = undefined;
    }
  }

  public setForcedPreview(state: PetAnimationState | null): void {
    this.clock.wake();
    this.stateMachine.setForcedPreview(state);
    if (state === 'privacy') this.clearPrivateInput();
  }

  private clearPrivateInput(): void {
    this.keyboard.clearInput();
    this.particles.clear();
    this.clock.wake(true);
  }

  public setPosture(posture: PostureId): void {
    this.clock.wake();
    this.posture = posture;
  }

  public setDeskScale(keyboardScale: number, mouseScale: number, mouseGap: number): void {
    this.clock.wake();
    this.keyboard.setDeskScale(keyboardScale, mouseScale, mouseGap);
    this.fitStage();
  }

  public setSoundProfile(profile: SoundProfileId): void {
    this.sound.setProfile(profile);
  }

  public setForcedExpression(expr: ExpressionId): void {
    this.clock.wake();
    this.forcedExpression = expr;
    this.stateMachine.setExpressionPreview(expr !== 'auto');
  }

  public triggerKeyDown(vk: number, repeat = false): void {
    if (this.paused || this.disposed || this.stateMachine.isPrivacyActive()) return;
    this.clock.wake();
    const res = this.keyboard.pressByVk(vk, repeat);
    this.stateMachine.onKeyDown(res.side);
    this.particles.keyDown(res.target);
    this.sound.play('key', res.side);
  }

  public triggerKeyUp(vk: number): void {
    this.clock.wake();
    this.keyboard.releaseByVk(vk);
  }

  public triggerMouseMove(nx: number, ny: number): void {
    if (this.policy?.mouse === false && !this.windowDragging) return;
    const now = performance.now();
    const previous = this.globalPointer;
    if (!previous) this.stateMachine.resetPointerTracking();
    this.globalPointer = { x: nx, y: ny, time: now };
    const dt = previous ? (now - previous.time) / 1000 : 0;
    if (this.windowDragging && previous && dt > 0 && dt < .15) {
      this.setDragging(true, (nx - previous.x) * screen.width / dt, (ny - previous.y) * screen.height / dt);
    }
    this.updatePointer(nx, ny);
  }

  private updatePointer(nx: number, ny: number): void {
    if (this.stateMachine.isPrivacyActive()) return;
    if (!this.lastSnapshot?.powerSaveActive) this.clock.wake();
    this.stateMachine.onPointerMove(nx, ny);
    this.keyboard.pulseMouse(nx, ny, false);
  }

  public triggerMouseDown(button = 'left'): void {
    if (this.stateMachine.isPrivacyActive()) return;
    this.clock.wake();
    this.stateMachine.onActivity();
    this.keyboard.mouseDown(button);
    if (button === 'middle') this.particles.wheel(this.keyboard.wheelAnchor);
    this.sound.play('mouse');
  }

  public triggerMouseUp(button = 'left'): void {
    this.clock.wake();
    this.keyboard.mouseUp(button);
  }

  public triggerMouseWheel(delta: number): void {
    if (this.stateMachine.isPrivacyActive()) return;
    this.clock.wake();
    this.stateMachine.onActivity();
    this.keyboard.mouseWheel(delta);
    if (Number.isFinite(delta) && delta !== 0) {
      this.particles.wheel(this.keyboard.wheelAnchor);
      this.sound.play('sparkle');
    }
  }

  public triggerMouseClick(): void {
    this.triggerMouseDown('left');
    this.triggerMouseUp('left');
  }

  private focusBase?: FocusBase;
  public focusHud?: TaenggeuStage['focusHud'];
  private readonly focusCenter = new THREE.Vector3();
  private readonly focusSize = new THREE.Vector3();
  private readonly viewport = new THREE.Vector2();

  private projectFocusFrame() {
    const body = this.bodyGroup?.getObjectByName('BodyMesh');
    if (!(body instanceof THREE.Mesh)) return;
    // GLTF bounding spheres may use the full box diagonal, leaving a large halo gap.
    if (!body.geometry.boundingBox) body.geometry.computeBoundingBox();
    const box: THREE.Box3 = body.geometry.boundingBox;
    const size = box.getSize(this.focusSize);
    const diameter = Math.max(size.x, size.y, size.z) * body.matrixWorld.getMaxScaleOnAxis();
    const center = box.getCenter(this.focusCenter).applyMatrix4(body.matrixWorld)
      .applyMatrix4(this.camera.matrixWorldInverse);
    const { x: width, y: height } = this.renderer.getSize(this.viewport);
    const radius = diameter * .5 * height * this.camera.projectionMatrix.elements[5] / (-2 * center.z);
    center.applyMatrix4(this.camera.projectionMatrix);
    this.focusHud?.position((1 + center.x) * width / 2, (1 - center.y) * height / 2, radius, width, height);
  }

  private projectWelcome() {
    if (!this.welcomePosition || !this.activeModelRoot) return;
    const { x: width, y: height } = this.renderer.getSize(this.viewport);
    const view = this.musicView.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const matrix = this.musicProjection;
    const point = this.anchorPoint;
    const bounds = (roots: THREE.Object3D[], desk = false) => {
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      const include = () => {
        point.applyMatrix4(matrix);
        const x = (1 + point.x) * width / 2, y = (1 - point.y) * height / 2;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      };
      for (const root of roots) root.traverseVisible(mesh => {
        if (!(mesh instanceof THREE.Mesh) || this.isOverlayMaterial(mesh)) return;
        matrix.multiplyMatrices(view, mesh.matrixWorld);
        const geometry = mesh.geometry;
        if (desk || mesh instanceof THREE.InstancedMesh) {
          // Conservative corners for the many individual keycaps.
          const shape = mesh instanceof THREE.InstancedMesh ? mesh : geometry;
          if (!shape.boundingBox) shape.computeBoundingBox();
          const { min, max } = shape.boundingBox!;
          for (let i = 0; i < 8; i++) {
            point.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z);
            include();
          }
        } else {
          const vertices = geometry.attributes.position;
          const stride = Math.max(1, Math.ceil(vertices.count / 2048));
          for (let i = 0; i < vertices.count; i += stride) {
            point.fromBufferAttribute(vertices, i);
            include();
          }
        }
      });
      return left <= right ? { left, right, top, bottom } : undefined;
    };
    const egg = bounds([this.activeModelRoot, ...(this.shell?.surfaces ?? [])]);
    if (egg) this.welcomePosition(egg, this.desk.visible ? bounds([this.desk], true) : undefined, width, height);
  }

  public setFocused(active: boolean): void {
    if (this.stateMachine.focused === active) return;
    this.clock.wake();
    this.stateMachine.onActivity();
    this.stateMachine.focused = active;
  }

  public playFocusMotion(motion: FocusMotion | null): void {
    this.clock.wake();
    if (!this.stateMachine.playFocusMotion(motion)) return;
    if (motion === 'complete') this.sound.play('celebrate');
    if (motion === 'stretch-done') this.sound.play('pet');
    if (motion === 'eyes-done') this.sound.play('cheek');
  }

  private bodyHit(target: PointerEvent) {
    const body = this.bodyGroup?.getObjectByName('BodyMesh');
    if (!(body instanceof THREE.Mesh)) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ray = this.bodyRay;
    ray.setFromCamera(new THREE.Vector2(
      2 * (target.clientX - rect.left) / rect.width - 1,
      1 - 2 * (target.clientY - rect.top) / rect.height,
    ), this.camera);
    const feet = [...this.standFeet, ...this.sitFeet].filter(foot => foot.visible);
    const hit = ray.intersectObjects([body, ...feet], false)[0];
    if (!hit) return;
    if (hit.object !== body) return { zone: 'feet' as const, height: null };
    const geometry = body.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const height = geometry.boundingBox.getParameter(body.worldToLocal(hit.point), new THREE.Vector3()).y;
    const zone: Zone = height > .64 ? 'head' : height > .39 ? 'cheek' : 'belly';
    return { zone, height };
  }

  public welcomePosition?: TaenggeuStage['welcomePosition'];
  public onHeadStroke?: () => void;

  private hatchState?: TaenggeuStage['hatch'];
  public get hatch() { return this.hatchState; }
  public set hatch(value: TaenggeuStage['hatch']) {
    this.hatchState = value;
    this.clock.wake();
  }
  private shell?: HatchShell;

  private updateHatch(now: number, lift: number) {
    const root = this.activeModelRoot;
    if (!root) return;
    if (!this.hatch) {
      if (this.shell) {
        this.shell.dispose();
        this.shell = undefined;
        root.visible = true;
      }
      return;
    }
    if (!this.shell) {
      const body = root.getObjectByName('BodyMesh');
      if (!(body instanceof THREE.Mesh)) return;
      this.shell = new HatchShell(body, root.getObjectByName('Slot_Shell'));
      this.scene.add(this.shell.group, this.shell.shadow);
    }
    const { phase, start, reduced } = this.hatch;
    root.visible = this.shell.update(phase, (now - start) / 1000, reduced, lift, this.camera, this.hatch.gift);
  }

  public revealDesk(reduced: boolean): void {
    this.clock.wake();
    this.desk.reveal(performance.now(), reduced);
  }

  public playShellTap(): void {
    this.sound.play('shell');
  }

  public sampleStroke(zone: Zone, x: number, y: number, height: number | null = null): void {
    this.clock.wake();
    if (!this.strokingEnabled || this.latestSettings?.clickThrough) return;
    if (!this.stateMachine.onStroke(zone, x, y, performance.now())) return;
    this.lastStrokeZone = this.lastHitZone = zone;
    this.lastHitHeight = height;
    this.strokeCount++;
    if (zone === 'head') this.onHeadStroke?.();
    this.sound.play(zone === 'feet' ? 'tickle' : zone === 'head' ? 'pet' : 'cheek');
  }

  public triggerDirectPet(target?: PointerEvent | Zone): void {
    this.clock.wake();
    const hit = typeof target === 'object' ? this.bodyHit(target) : { zone: target ?? 'head', height: null };
    if (!hit) return;
    const { zone, height } = hit;
    this.lastHitZone = zone;
    this.lastHitHeight = height;
    if (this.stateMachine.onDirectPet(zone)) {
      this.sound.play(zone === 'feet' ? 'tickle' : zone === 'head' ? 'pet' : zone === 'cheek' ? 'cheek' : 'bubble');
    }
  }

  public triggerIdleGesture(gesture: 0 | 1 | 2 | 3): boolean {
    this.clock.wake();
    return this.stateMachine.triggerIdleGesture(gesture);
  }

  public playSound(
    kind: 'cheek' | 'bubble' | 'sparkle' | 'key' | 'mouse' | 'pet' | 'grumpy' | 'surprised',
    side: -1 | 1 = 1,
  ): void {
    this.sound.play(kind, side);
  }

  public getDevTelemetry() {
    return {
      frames: this.clock.stats,
      focusMotion: this.lastSnapshot?.focusMotion,
      musicMode: this.lastSnapshot?.musicMode ?? 'off',
      musicBpm: this.lastSnapshot?.musicBpm,
      musicPaused: this.lastSnapshot?.musicBeat === null,
      headphones: this.headphones?.visible ?? false,
      state: this.lastSnapshot?.state ?? 'idle',
      expression: this.lastExpression,
      moodOverride: this.lastSnapshot?.moodOverride ?? null,
      idleGesture: this.lastSnapshot?.idleGesture ?? 'none',
      yawning: this.lastSnapshot?.yawning ?? false,
      idleSeconds: this.lastSnapshot?.idleSeconds ?? 0,
      strokeCount: this.strokeCount,
      lastStrokeZone: this.lastStrokeZone,
      lastHitZone: this.lastHitZone,
      lastHitHeight: this.lastHitHeight,
      soundProfile: this.sound.getProfile(),
    };
  }

  public async applySettings(settings: AppSettings): Promise<void> {
    this.clock.wake();
    if (settings.clickThrough) this.stateMachine.cancelStroke();
    this.latestSettings = settings;
    if (this.useSoundPreferences) {
      this.sound.configure(settings);
      this.sound.setEnabled(settings.soundEnabled);
    }
    this.posture = settings.posture ?? 'standing';
    this.characterSlot.scale.setScalar(PET_BASE_SCALE * (settings.petScale ?? 1));
    this.setCameraPreset(settings.cameraPreset);
    this.syncKeyboardLayout();
    this.setDeskScale(settings.keyboardScale ?? 1, settings.mouseScale ?? 1, settings.mouseGap);

    const { bodyFinish, shell, headwear, eyewear } = settings.slots;
    const modelKey = JSON.stringify([bodyFinish, shell, headwear, eyewear]);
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
      : freshGlbUrl;

    try {
      await this.loadModel(settings, seq, baseUrl, hasBakedFull, isBakedBase);
    } catch (error) {
      if (seq !== this.loadSeq) return;
      this.currentSettingsKey = '';
      throw error;
    }
  }

  private async loadModel(
    settings: AppSettings, seq: number, baseUrl: string,
    hasBakedFull: boolean, isBakedBase: boolean,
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
    const normScale = 1.18 / height;
    root.scale.setScalar(normScale);
    root.position.y = -box.min.y * normScale;

    this.enableShadows(root);
    this.characterSlot.add(root);
    this.activeModelRoot = root;
    this.bodyGroup = root.getObjectByName('BodyGroup') ?? root;
    this.crownAnchor = root.getObjectByName('Anchor_HeadTop');
    if (this.crownAnchor) {
      this.headphoneAnchor = new THREE.Group();
      this.headphoneAnchor.name = 'Anchor_Headphones';
      this.crownAnchor.add(this.headphoneAnchor);
      if (settings.slots.headwear && settings.slots.headwear !== 'winter-collar') {
        this.headphoneAnchor.scale.set(1.08, 1.14, 1);
        this.headphoneAnchor.position.y = 0.055;
      }
    }
    this.expressions = ['Idle', 'Closed', 'Happy', 'Cozy', 'Surprised', 'Shy', 'Grumpy', 'Heart', 'BrokenHeart', 'Sad', 'Focused', 'Thirsty', 'Gulp'].map((state) =>
      root.getObjectByName(`Expr_${state}`),
    );
    // Pair sleepy crescents with the existing round mouth for a yawn.
    const yawn = this.expressions[4]?.getObjectByName('SurprisedMouth')?.clone();
    if (yawn && this.expressions[3]) {
      yawn.name = 'YawnMouth';
      yawn.visible = false;
      this.expressions[3].add(yawn);
    }
    this.eyePivots = [];
    this.cheeks = [];
    this.standFeet = [];
    this.sitFeet = [];
    this.sitDrop = typeof root.userData.sitDrop === 'number' ? root.userData.sitDrop : 0.084;
    root.updateMatrixWorld(true);
    for (const side of ['Left', 'Right']) {
      this.wrapCenteredEyePivot(this.expressions[0]?.getObjectByName(`Eye${side}`));
      this.wrapCenteredEyePivot(this.expressions[10]?.getObjectByName(`FocusedEye${side}`));
      this.wrapCenteredEyePivot(this.expressions[4]?.getObjectByName(`RoundEye${side}`));
      const stand = root.getObjectByName(`Foot${side}`);
      if (stand) this.standFeet.push(stand);
      const sit = root.getObjectByName(`SitFoot${side}`);
      if (sit) this.sitFeet.push(sit);
      for (const foot of [stand, sit]) {
        if (foot) this.footBaseY.set(foot, foot.position.y);
      }
      const cheek = root.getObjectByName(`CheekBlush${side}`);
      if (!(cheek instanceof THREE.Mesh) || !(cheek.material instanceof THREE.MeshStandardMaterial)) continue;
      cheek.castShadow = false;
      cheek.material.transparent = true;
      cheek.material.depthWrite = false;
      cheek.material.opacity = 0;
      this.cheeks.push(cheek);
    }

    if (hasBakedFull) {
      this.registerTint(this.crownAnchor, settings.slots.headwear);
      this.registerTint(root.getObjectByName('Anchor_EyeBridge'), settings.slots.eyewear);
    }

    // Keep the fitted bounds independent of the current animation pose.
    this.captureCharacterBounds();
    this.applyTints(this.latestSettings ?? settings);
    this.fitStage();
    await this.syncModularParts(settings, seq, hasBakedFull, isBakedBase);
    if (seq === this.loadSeq) {
      this.characterSlot.updateWorldMatrix(true, true);
      const accessoryBounds = new THREE.Box3();
      for (const part of [this.extraShell, this.extraHeadwear, this.extraEyewear]) {
        if (part) accessoryBounds.expandByObject(part);
      }
      if (!accessoryBounds.isEmpty()) {
        const { position, scale } = this.characterSlot;
        accessoryBounds.min.sub(position).divideScalar(scale.x);
        accessoryBounds.max.sub(position).divideScalar(scale.x);
        accessoryBounds.max.y += 0.08;
        this.characterBounds.union(accessoryBounds);
      }
      this.applyTints(this.latestSettings ?? settings);
      this.shell?.dispose();
      this.shell = undefined;
      root.visible = true;
      this.fitStage();
      if (this.wearHeadphones && this.stateMachine.musicPlaying) void this.loadHeadphones();
    }
  }

  private captureCharacterBounds(): void {
    // Cache the model in slot units so subsequent size changes need no scene traversal.
    this.characterBounds.setFromObject(this.characterSlot);
    const { position, scale } = this.characterSlot;
    if (this.characterBounds.isEmpty()) return;
    this.characterBounds.min.sub(position).divideScalar(scale.x);
    this.characterBounds.max.sub(position).divideScalar(scale.x);
    this.characterBounds.max.y += 0.08;
  }

  private wrapCenteredEyePivot(eye: THREE.Object3D | undefined): void {
    const parent = eye?.parent;
    if (!eye || !parent) return;
    const center = new THREE.Box3().setFromObject(eye).getCenter(new THREE.Vector3());
    parent.worldToLocal(center);
    const pivot = new THREE.Group();
    pivot.name = `${eye.name}_Pivot`;
    pivot.position.copy(center);
    parent.add(pivot);
    eye.position.sub(center);
    pivot.add(eye);
    this.eyePivots.push({ pivot, baseY: center.y });
  }

  private mountAtAnchor(anchor: THREE.Object3D, part: THREE.Object3D): void {
    part.position.set(0, 0, 0);
    part.rotation.set(0, 0, 0);
    part.scale.setScalar(1);
    anchor.add(part);
  }

  private registerTint(root: THREE.Object3D | undefined, partId: string | null): void {
    if (!root || !partId) return;
    const channels = BUILTIN_PARTS.find((part) => part.partId === partId)?.tintChannels;
    if (!channels?.length) return;
    root.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
      const channel = channels.find(c => !c.materialName || c.materialName === mesh.material.name);
      if (!channel) return;
      mesh.userData.tint = { partId, channel, base: mesh.material.color.clone(), textured: Boolean(mesh.material.map) };
    });
  }

  private applyHeadphoneTints(settings: AppSettings): void {
    if (!this.headphones) return;
    const channels = headphonePart(settings.slots).tintChannels;
    const overrides = settings.tints[HEADPHONE_PART_ID];
    this.headphones.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
      const channel = HEADPHONE_CHANNELS.find(({ material }) => material === mesh.material.name);
      if (!channel) return;
      const hex = overrides?.[channel.id];
      const fallback = channels.find(({ id }) => id === channel.id)!.defaultHex;
      mesh.material.color.set(hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback);
    });
  }

  public applyTints(settings: AppSettings): void {
    this.clock.wake();
    if (settings.clickThrough) this.stateMachine.cancelStroke();
    this.latestSettings = settings;
    const keyboard = settings.slots.keyboard ?? 'cream-65';
    this.keyboard.setTheme(keyboard, settings.tints[keyboard]);
    this.applyHeadphoneTints(settings);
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
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
          // Reduce unlit-env sheen attenuation so matte white plush matches official doll brightness
          if (mat instanceof THREE.MeshPhysicalMaterial && mat.sheen > 0) {
            mat.sheen = 0.16;
            mat.roughness = Math.min(mat.roughness, 0.86);
          }
          if (mat.name === 'fresh plush') {
            mat.color.setHex(0xffffff);
          } else if (mat.name === 'fresh shell plush') {
            mat.color.setHex(0xfde8b4);
          }
        }
      }
    });
  }

  private async syncModularParts(
    settings: AppSettings,
    seq: number,
    hasBakedFull: boolean,
    isBakedBase: boolean,
  ): Promise<void> {
    if (!this.activeModelRoot) return;
    const root = this.activeModelRoot;

    // Attach Blender-generated workshop accessories at identity on their named anchors
    const headAnchor = root.getObjectByName('Anchor_HeadTop') ?? this.bodyGroup ?? root;
    const eyeAnchor = root.getObjectByName('Anchor_EyeBridge') ?? this.bodyGroup ?? root;
    const shellSlot = root.getObjectByName('Slot_Shell') ?? root;

    const headwear = BUILTIN_PARTS.find(part => part.slot === 'headwear' && part.partId === settings.slots.headwear);
    if (headwear?.modelUrl && !hasBakedFull) {
      const hat = await this.loader.loadAsync(headwear.modelUrl);
      if (seq !== this.loadSeq) {
        this.disposeObjectTree(hat.scene);
        return;
      }
      this.enableShadows(hat.scene);
      this.registerTint(hat.scene, settings.slots.headwear);
      this.extraHeadwear = hat.scene;
      this.mountAtAnchor(headAnchor, this.extraHeadwear);
    }

    const eyewear = BUILTIN_PARTS.find(part => part.slot === 'eyewear' && part.partId === settings.slots.eyewear);
    if (eyewear?.modelUrl && !hasBakedFull) {
      const gl = await this.loader.loadAsync(eyewear.modelUrl);
      if (seq !== this.loadSeq) {
        this.disposeObjectTree(gl.scene);
        return;
      }
      this.enableShadows(gl.scene);
      gl.scene.traverse(mesh => {
        if (mesh instanceof THREE.Mesh && mesh.material.transparent) {
          mesh.castShadow = false;
          mesh.material.depthWrite = false;
          mesh.material.side = THREE.FrontSide;
        }
      });
      this.registerTint(gl.scene, settings.slots.eyewear);
      this.extraEyewear = gl.scene;
      this.mountAtAnchor(eyeAnchor, this.extraEyewear);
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
      const shell = BUILTIN_PARTS.find(part => part.slot === 'shell' && part.partId === settings.slots.shell);
      if (
        shell?.modelUrl ||
        settings.slots.shell === 'yellow-jagged-shell' ||
        settings.slots.shell === 'baked-caramel-shell'
      ) {
        const sh = await this.loader.loadAsync(shell?.modelUrl ?? shellPartUrl);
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
        this.mountAtAnchor(shellSlot, this.extraShell);
      }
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
    this.shell?.dispose();
    this.shell = undefined;
    for (const extra of [this.extraHeadwear, this.extraEyewear, this.extraShell]) {
      if (extra) {
        extra.parent?.remove(extra);
        this.disposeObjectTree(extra);
      }
    }
    this.headphones = undefined;
    this.headphoneAnchor = undefined;
    this.extraHeadwear = null;
    this.extraEyewear = null;
    this.extraShell = null;

    if (this.activeModelRoot) {
      this.characterSlot.remove(this.activeModelRoot);
      this.disposeObjectTree(this.activeModelRoot);
      this.activeModelRoot = null;
    }
    this.bodyGroup = null;
    this.crownAnchor = undefined;
    this.expressions = [];
    this.eyePivots = [];
    this.cheeks = [];
    this.standFeet = [];
    this.sitFeet = [];
  }

  private drawFrame(now: number, elapsed: number): number {
    const cap = this.frameCap();
    // Keep real time for inactivity and audio expiry, limit only visual phase jumps.
    const musicDt = Math.min(elapsed, Math.max(.05, 1 / cap));
    const snap = this.stateMachine.step(elapsed, this.stateMachine.musicPlaying, musicDt);
    if (snap.focusMotion === 'water-done' && snap.moodOverride === 'cozy'
        && this.lastSnapshot?.moodOverride === 'gulp') this.sound.play('bubble');
    this.lastSnapshot = snap;
    const isPrivacy = snap.state === 'privacy';
    const isSleep = snap.state === 'sleep';
    const listening = this.stateMachine.musicPlaying && !isPrivacy;
    const petting = snap.state === 'petting';
    const hotTyping = snap.state === 'typing' && snap.typingHeat > .6;
    const posture = this.posture === 'auto' ? snap.recommendedPosture : this.posture;
    const sitGoal = posture === 'sitting' ? 1 : 0;
    const expression = isPrivacy ? 'closed'
      : this.forcedExpression !== 'auto' ? this.forcedExpression
      : isSleep ? 'closed'
      : snap.moodOverride ?? snap.musicExpression ?? (snap.blinking ? 'closed' : petting || hotTyping ? 'cozy' : 'idle');
    this.lastExpression = expression;
    const blushGoal = { idle: 0, closed: 0, happy: .76, cozy: .64, surprised: .08, shy: .82, grumpy: .07, heart: .85, 'broken-heart': .16, sad: .13, focused: .62, thirsty: .98, gulp: .75 }[expression];
    const interacting =
      (this.hatch && now - this.hatch.start < 1250) || this.controls?.autoRotate || this.orbitGoal || (snap.musicBeat !== null && !snap.powerSaveActive) || snap.focusMotion || snap.state === 'typing' || petting || snap.dragging ||
      snap.moodOverride === 'surprised' || snap.moodOverride === 'grumpy' || expression === 'broken-heart' || snap.idleSeconds < .45 ||
      snap.blinkClose > .01 || snap.idleGesture !== 'none' || Math.abs(this.eyeLookX - snap.gazeTargetX) > .015 ||
      Math.abs(this.eyeLookY - snap.gazeTargetY) > .015 || Math.abs(this.bodyLookY - snap.gazeTargetY) > .015 ||
      Math.abs(this.bodyLookX - snap.gazeTargetX) > .015 ||
      Math.abs(this.postureBlend - sitGoal) > .01 || Math.abs(this.blush - blushGoal) > .025 ||
      Math.abs(snap.dragTiltX) + Math.abs(snap.dragTiltZ) > .01;
    const dt = Math.min(elapsed, .08);
    this.phase += dt;
    const t = this.phase;
    if (this.headphones) this.headphones.visible = listening && this.wearHeadphones;
    this.keyboard.step(Math.min(dt, .05));
    if (snap.justTriggeredSurprised) this.sound.play('surprised');
    if (snap.justTriggeredGrumpy) this.sound.play('grumpy');

    const expressionIndex = ['idle', 'closed', 'happy', 'cozy', 'surprised', 'shy', 'grumpy', 'heart', 'broken-heart', 'sad', 'focused', 'thirsty', 'gulp'].indexOf(expression);
    const visibleExpression = this.expressions[expressionIndex] ?? this.expressions[0];
    for (const group of this.expressions) {
      if (group) group.visible = group === visibleExpression;
    }
    if (expression === 'cozy') {
      const smile = visibleExpression?.getObjectByName('CozySmile');
      const yawn = visibleExpression?.getObjectByName('YawnMouth');
      if (smile && yawn) {
        smile.visible = !snap.yawning;
        yawn.visible = snap.yawning;
      }
    }
    this.blush = THREE.MathUtils.damp(this.blush, blushGoal, 9, dt);
    for (const cheek of this.cheeks) {
      cheek.visible = this.blush > .008;
      cheek.material.opacity = this.blush;
    }

    this.postureBlend = THREE.MathUtils.damp(
      this.postureBlend,
      sitGoal,
      10,
      dt,
    );
    if (this.sitFeet.length) {
      const standScale = Math.max(0.001, 1 - this.postureBlend);
      const sitScale = Math.max(0.001, this.postureBlend);
      for (const [i, foot] of this.standFeet.entries()) {
        foot.position.y = this.footBaseY.get(foot)! + .073 * Math.max(0, i ? -snap.footKick : snap.footKick);
        foot.visible = this.postureBlend < 0.96;
        foot.scale.setScalar(standScale);
      }
      for (const [i, foot] of this.sitFeet.entries()) {
        foot.position.y = this.footBaseY.get(foot)! + .073 * Math.max(0, i ? -snap.footKick : snap.footKick);
        foot.visible = this.postureBlend > 0.04;
        foot.scale.setScalar(sitScale);
      }
    }

    if (this.bodyGroup) {
      // Dual-layer damped gaze: eyes lead softly before the egg leans to follow
      this.eyeLookX = THREE.MathUtils.damp(this.eyeLookX, snap.gazeTargetX, 15, dt);
      this.eyeLookY = THREE.MathUtils.damp(this.eyeLookY, snap.gazeTargetY, 15, dt);
      this.bodyLookX = THREE.MathUtils.damp(this.bodyLookX, snap.gazeTargetX, 6.8, dt);
      this.bodyLookY = THREE.MathUtils.damp(this.bodyLookY, snap.gazeTargetY, 6.8, dt);

      const blinkSquish = expression === 'focused' ? snap.blinkClose * .86 : expression === 'idle' ? Math.max(snap.blinkClose * .84, snap.dozeClose * .36) : 0;
      const eyeScaleY = Math.max(0.12, 1 - blinkSquish);
      const eyeScaleX = 1 + blinkSquish * .10;
      for (const { pivot, baseY } of this.eyePivots) {
        pivot.rotation.y = this.eyeLookX * .12;
        pivot.rotation.x = -this.eyeLookY * .09;
        pivot.position.y = baseY + this.eyeLookY * .0038;
        pivot.scale.set(eyeScaleX, eyeScaleY, 1);
      }

      const leanX = isPrivacy ? .2 : snap.state === 'typing' ? .09 : isSleep ? .14 : 0;
      const leanZ = snap.state === 'typing' ? snap.activeSide * -0.04 : Math.sin(t * 1.1) * 0.014;

      const dizzy = !snap.focusMotion && snap.moodOverride === 'surprised';
      const grumpy = snap.moodOverride === 'grumpy';
      const hurt = expression === 'broken-heart';
      const wobble = hurt ? Math.sin(t * 22) * .023 : dizzy ? Math.sin(t * 15) * .19 : grumpy ? Math.sin(t * 34) * .032 : 0;

      this.bodyGroup.rotation.x = THREE.MathUtils.damp(
        this.bodyGroup.rotation.x,
        leanX + snap.musicNod - this.bodyLookY * .085 + snap.idleTiltX + snap.dragTiltX,
        9,
        dt,
      );
      this.bodyGroup.rotation.y = THREE.MathUtils.damp(
        this.bodyGroup.rotation.y,
        this.bodyLookX * .15 + snap.idleTiltY + wobble * .4,
        7.5,
        dt,
      );
      this.bodyGroup.rotation.z = THREE.MathUtils.damp(
        this.bodyGroup.rotation.z,
        leanZ + snap.musicSway - this.bodyLookX * .055 + snap.dragTiltZ + snap.roll + wobble,
        dizzy || grumpy || hurt ? 24 : 9,
        dt,
      );

      // Keep seated shell cleanly kissing Y=0 even while leaning forward/sideways
      const sitTiltLift =
        (Math.abs(this.bodyGroup.rotation.x) * .11 + Math.abs(this.bodyGroup.rotation.z) * .07) *
        this.postureBlend;
      this.bodyGroup.position.y = -this.sitDrop * this.postureBlend + sitTiltLift + snap.lift;
    }

    this.crownAnchor?.getWorldPosition(this.crown);
    if (this.particles.limit) this.particles.step(dt, snap, this.crown, !!this.hatch);
    this.stepOrbit(dt);
    this.controls?.update(dt);
    if (this.focusHud && this.activeModelRoot && !isPrivacy) {
      if (!this.focusBase) {
        this.focusBase = new FocusBase();
        this.scene.add(this.focusBase.mesh);
      }
      this.focusBase.mesh.visible = true;
      this.focusBase.update(this.characterSlot, this.focusHud.progress(), !this.stateMachine.focused);
    } else if (this.focusBase) {
      this.focusBase.mesh.visible = false;
    }
    this.updateHatch(now, snap.lift);
    this.desk.renderFrame(!!this.hatch, now, () => {
      // Keep saved headwear intact while the temporary Christmas hat is on screen.
      const crown = this.crownAnchor;
      const hideCrown = crown?.visible && this.shell?.wearingHat;
      if (hideCrown) crown.visible = false;
      try {
        if (this.policy?.shadows === 'cached' && now >= this.shadowDue) {
          this.renderer.shadowMap.needsUpdate = true;
          this.shadowDue = now + (interacting ? (this.policy.mode === 'balanced' ? 80 : 250) : 1000);
        }
        this.renderer.render(this.scene, this.camera);
        this.monitor?.rendered();
        if (this.welcomePosition && (now >= this.nextProjection || interacting)) {
          this.projectWelcome();
          this.nextProjection = now + 80;
        }
      } finally {
        if (hideCrown) crown.visible = true;
      }
    });
    if (this.focusHud) this.projectFocusFrame();
    if (this.policy) {
      if (snap.powerSaveActive && this.policy.mode !== 'original' && !this.hatch && this.activeModelRoot) return 0;
      if (interacting) return cap;
      if (snap.powerSaveActive) return 15;
      if (isSleep || isPrivacy) return this.policy.sleep;
      return this.particles.hasActiveParticles() ? cap : this.policy.idle;
    }
    if (interacting) return 60;
    if (snap.powerSaveActive) return 15;
    if (isSleep || isPrivacy) return 20;
    return this.particles.hasActiveParticles() ? 60 : 24;
  }

  public dispose(): void {
    this.disposed = true;
    this.monitor?.dispose();
    this.clock.stop();
    this.controls?.removeEventListener('change', this.wakeControls);
    this.resizeObserver?.disconnect();
    this.loadSeq++;
    this.particles.dispose();
    this.keyboard.dispose();
    this.sound.dispose();
    this.controls?.dispose();
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.restored);
    this.renderer.domElement.removeEventListener('pointermove', this.onLocalPointer);
    this.renderer.domElement.removeEventListener('pointerleave', this.resetPointer);
    this.renderer.domElement.removeEventListener('pointerdown', this.onLocalMouseDown);
    this.renderer.domElement.removeEventListener('wheel', this.onLocalWheel);
    this.disposeCurrentModel();
    if (this.focusBase) this.disposeObjectTree(this.focusBase.mesh);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.renderer.domElement.remove();
    }
  }
}
