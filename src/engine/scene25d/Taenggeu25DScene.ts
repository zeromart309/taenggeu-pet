import { DEFAULT_DESK_SCALE, DEFAULT_PET_SCALE } from '../stage';
import type {
  AppSettings,
  CameraPresetId,
  ExpressionId,
  PetAnimationState,
  PostureId,
  SoundProfileId,
  WorkshopSlotSelection,
} from '../../state/types';
import { PetStateMachine } from '../../state/petStateMachine';
import { SoundFx } from '../audio/soundFx';
import type { TaenggeuStage } from '../stage';
import { Keyboard25D } from './Keyboard25D';
import { ParticleFx25D } from './ParticleFx25D';
import { drawTaenggeu25D, PET_GROUND_OFFSET } from './TaenggeuArt25D';

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

const DEFAULT_SLOTS: WorkshopSlotSelection = {
  bodyFinish: 'fresh-ivory',
  shell: 'yellow-jagged-shell',
  face: 'official-omega',
  headwear: null,
  eyewear: null,
  keyboard: 'cream-65',
};

const PET_TOP_CLEARANCE = 1.15;
const PET_SIDE_CLEARANCE = 1.13;

const CAMERA_FRAMING = {
  'classic-desk': { petX: 0.51, centerY: 0.51, radius: 0.236, deskGap: 0.025, skew: 0.032 },
  'front-closeup': { petX: 0.50, centerY: 0.52, radius: 0.255, deskGap: 0.015, skew: 0.022 },
  'top-down': { petX: 0.51, centerY: 0.50, radius: 0.20, deskGap: 0.13, skew: 0.018 },
  'corner-peek': { petX: 0.55, centerY: 0.51, radius: 0.22, deskGap: 0.03, skew: 0.040 },
} satisfies Record<CameraPresetId, {
  petX: number; centerY: number; radius: number; deskGap: number; skew: number;
}>;

const UNIT_PER_PET_RADIUS = 0.0385 / 0.236;

export class Taenggeu25DScene implements TaenggeuStage {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly isWorkshopStage: boolean;
  private readonly keyboard = new Keyboard25D();
  private privacyRenderPending = false;
  private readonly particles = new ParticleFx25D();
  private readonly sound: SoundFx;
  private readonly useSoundPreferences: boolean;
  private readonly stateMachine = new PetStateMachine();

  private cameraPreset: CameraPresetId = 'classic-desk';
  private petScale = DEFAULT_PET_SCALE;
  private posture: PostureId = 'standing';
  private postureBlend = 0;
  private forcedExpression: ExpressionId = 'auto';
  private blush = 0;
  private keyImpulse = 0;
  private slots: WorkshopSlotSelection = { ...DEFAULT_SLOTS };
  private tints: Record<string, Record<string, string>> = {};
  private fpsCap = 60;

  private eyeLookX = 0;
  private eyeLookY = 0;
  private bodyLookX = 0;
  private bodyLookY = 0;
  private previewYaw = 0;
  private previewPitch = 0;
  private autoRotate = false;
  private orbitDragging = false;
  private orbitDragOrigin?: { x: number; y: number; yaw: number; pitch: number };

  private rafId = 0;
  private windowDragging = false;
  private globalPointer?: { x: number; y: number; time: number };
  private localPointer?: { x: number; y: number; time: number };
  private localVelocity = { x: 0, y: 0 };

  // Current viewport logical layout cache (for particle key projections)
  private viewW = 360;
  private viewH = 360;
  private stageLayout = { trayCx: 180, trayCy: 250, unitPx: 14, skew: 0.032 };
  private crownPos = { x: 180, y: 80, scalePx: 72 };
  private dirtyImmediateRender = true;

  constructor(container: HTMLElement, opts: { canvas?: HTMLCanvasElement; orbit?: boolean; soundPreferences?: boolean }) {
    this.container = container;
    this.useSoundPreferences = opts.soundPreferences ?? false;
    this.sound = new SoundFx(this.useSoundPreferences);
    this.isWorkshopStage = Boolean(opts.orbit);

    const canvas = opts.canvas ?? document.createElement('canvas');
    canvas.className = 'pet-canvas-25d';
    this.canvas = canvas;
    if (!opts.canvas) {
      container.appendChild(canvas);
    }
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    this.ctx = ctx;

    this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }

    this.canvas.addEventListener('pointermove', this.onLocalPointer);
    this.canvas.addEventListener('pointerleave', this.resetPointer);
    this.canvas.addEventListener('pointerdown', this.onLocalMouseDown);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    this.canvas.addEventListener('wheel', this.onLocalWheel, { passive: true });
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.startLoop();
  }

  private readonly onVisibilityChange = () => {
    if (!document.hidden) {
      this.dirtyImmediateRender = true;
    }
  };

  private readonly onLocalPointer = (event: PointerEvent) => {
    const now = performance.now();
    const previous = this.localPointer;
    const dt = previous ? (now - previous.time) / 1000 : 0;
    this.localPointer = { x: event.screenX, y: event.screenY, time: now };
    this.localVelocity =
      previous && dt > 0 && dt < 0.15
        ? { x: (event.screenX - previous.x) / dt, y: (event.screenY - previous.y) / dt }
        : { x: 0, y: 0 };

    if (this.isWorkshopStage && this.orbitDragging && this.orbitDragOrigin) {
      const dx = event.clientX - this.orbitDragOrigin.x;
      const dy = event.clientY - this.orbitDragOrigin.y;
      this.previewYaw = Math.max(-0.55, Math.min(0.55, this.orbitDragOrigin.yaw + dx * 0.0045));
      this.previewPitch = Math.max(-0.35, Math.min(0.35, this.orbitDragOrigin.pitch + dy * 0.004));
      this.dirtyImmediateRender = true;
      return;
    }

    if (this.globalPointer && now - this.globalPointer.time <= 250) return;
    if (this.globalPointer) this.stateMachine.resetPointerTracking();
    this.globalPointer = undefined;
    if (this.windowDragging) this.setDragging(true, this.localVelocity.x, this.localVelocity.y);

    const bounds = this.canvas.getBoundingClientRect();
    this.updatePointer(
      (event.clientX - bounds.left) / Math.max(1, bounds.width),
      (event.clientY - bounds.top) / Math.max(1, bounds.height),
    );
  };

  private readonly resetPointer = () => {
    this.localPointer = undefined;
    if (this.globalPointer && performance.now() - this.globalPointer.time <= 250) return;
    this.stateMachine.resetPointerTracking();
    this.updatePointer(0.5, 0.5);
    this.stateMachine.resetPointerTracking();
  };

  private readonly onLocalMouseDown = (event: PointerEvent) => {
    this.stateMachine.onActivity();
    if (this.isWorkshopStage && event.button === 0) {
      this.orbitDragging = true;
      this.orbitDragOrigin = {
        x: event.clientX,
        y: event.clientY,
        yaw: this.previewYaw,
        pitch: this.previewPitch,
      };
    }
  };

  private readonly onWindowPointerUp = () => {
    this.orbitDragging = false;
    this.orbitDragOrigin = undefined;
  };

  private readonly onLocalWheel = (event: WheelEvent) => this.triggerMouseWheel(event.deltaY);

  public getDomElement(): HTMLCanvasElement {
    return this.canvas;
  }

  public resize(): void {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dirtyImmediateRender = true;
  }

  public setCameraPreset(preset: CameraPresetId, force = false): void {
    if (!force && this.cameraPreset === preset) return;
    this.cameraPreset = preset;
    this.dirtyImmediateRender = true;
  }

  public resetCameraView(): void {
    this.previewYaw = 0;
    this.previewPitch = 0;
    this.dirtyImmediateRender = true;
  }

  public setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled;
    if (!enabled) {
      this.previewYaw = 0;
      this.previewPitch = 0;
    }
    this.dirtyImmediateRender = true;
  }

  public setPrivacy(active: boolean): void {
    this.stateMachine.setPrivacy(active);
    if (active) this.clearPrivateInput();
    this.dirtyImmediateRender = true;
  }

  public setPowerSave(active: boolean): void {
    this.stateMachine.setPowerSave(active);
    this.dirtyImmediateRender = true;
  }

  public setDragging(dragging: boolean, vx?: number, vy?: number): void {
    this.windowDragging = dragging;
    const recentPointer = this.localPointer && performance.now() - this.localPointer.time < 100;
    this.stateMachine.setDragging(
      dragging,
      vx ?? (recentPointer ? this.localVelocity.x : 0),
      vy ?? (recentPointer ? this.localVelocity.y : 0),
    );
  }

  public setForcedPreview(state: PetAnimationState | null): void {
    this.stateMachine.setForcedPreview(state);
    if (state === 'privacy') this.clearPrivateInput();
    this.dirtyImmediateRender = true;
  }

  private clearPrivateInput(): void {
    this.keyboard.clearInput();
    this.keyImpulse = 0;
    const { x, y, scalePx } = this.crownPos;
    this.particles.step(0, this.stateMachine.step(0), x, y, scalePx);
    this.privacyRenderPending = true;
  }

  public setPosture(posture: PostureId): void {
    this.posture = posture;
    this.dirtyImmediateRender = true;
  }

  public setDeskScale(keyboardScale: number, mouseScale: number, mouseGap: number): void {
    this.keyboard.setDeskScale(keyboardScale, mouseScale, mouseGap);
    this.dirtyImmediateRender = true;
  }

  public setSoundProfile(profile: SoundProfileId): void {
    this.sound.setProfile(profile);
  }

  public setForcedExpression(expr: ExpressionId): void {
    this.forcedExpression = expr;
    this.stateMachine.setExpressionPreview(expr !== 'auto');
    this.dirtyImmediateRender = true;
  }

  public triggerKeyDown(vk: number, repeat = false): void {
    if (this.stateMachine.isPrivacyActive()) return;
    const res = this.keyboard.pressByVk(vk, repeat);
    this.stateMachine.onKeyDown(res.side);
    this.keyImpulse = 1;
    const pt = this.keyboard.projectKeyWorld(
      this.stageLayout.trayCx,
      this.stageLayout.trayCy,
      this.stageLayout.unitPx,
      res.nx,
      res.ny,
      this.stageLayout.skew,
    );
    this.particles.keyDown(pt.x, pt.y);
    this.sound.play('key', res.side);
    this.dirtyImmediateRender = true;
  }

  public triggerKeyUp(vk: number): void {
    this.keyboard.releaseByVk(vk);
  }

  public triggerMouseMove(nx: number, ny: number): void {
    const now = performance.now();
    const previous = this.globalPointer;
    if (!previous) this.stateMachine.resetPointerTracking();
    this.globalPointer = { x: nx, y: ny, time: now };
    const dt = previous ? (now - previous.time) / 1000 : 0;
    if (this.windowDragging && previous && dt > 0 && dt < 0.15) {
      this.setDragging(
        true,
        ((nx - previous.x) * screen.width) / dt,
        ((ny - previous.y) * screen.height) / dt,
      );
    }
    this.updatePointer(nx, ny);
  }

  private updatePointer(nx: number, ny: number): void {
    if (this.stateMachine.isPrivacyActive()) return;
    this.stateMachine.onPointerMove(nx, ny);
    this.keyboard.pulseMouse(nx, ny);
  }

  public triggerMouseDown(button = 'left'): void {
    if (this.stateMachine.isPrivacyActive()) return;
    this.stateMachine.onActivity();
    this.keyboard.mouseDown(button);
    this.sound.play('mouse');
    this.dirtyImmediateRender = true;
  }

  public triggerMouseUp(button = 'left'): void {
    this.keyboard.mouseUp(button);
  }

  public triggerMouseWheel(delta: number): void {
    if (this.stateMachine.isPrivacyActive()) return;
    this.stateMachine.onActivity();
    this.keyboard.mouseWheel(delta);
    this.dirtyImmediateRender = true;
  }

  public triggerMouseClick(): void {
    this.triggerMouseDown('left');
    this.triggerMouseUp('left');
  }

  public triggerDirectPet(): void {
    if (this.stateMachine.onDirectPet()) {
      this.sound.play('pet');
      this.dirtyImmediateRender = true;
    }
  }

  public async applySettings(settings: AppSettings): Promise<void> {
    if (this.useSoundPreferences) {
      this.sound.setEnabled(settings.soundEnabled);
    }
    this.posture = settings.posture ?? 'standing';
    this.petScale = settings.petScale ?? DEFAULT_PET_SCALE;
    this.fpsCap = settings.fpsCap || 60;
    this.setCameraPreset(settings.cameraPreset);
    if (this.keyboard.getLayout() !== settings.keyboardLayout) {
      this.keyboard.rebuild(settings.keyboardLayout);
    }
    this.setDeskScale(settings.keyboardScale ?? DEFAULT_DESK_SCALE, settings.mouseScale ?? DEFAULT_DESK_SCALE, settings.mouseGap);

    const kbSlot = settings.slots.keyboard;
    if (kbSlot === 'walnut-65') this.keyboard.setTheme('walnut-65');
    else if (kbSlot === 'dark-geek') this.keyboard.setTheme('dark-geek');
    else this.keyboard.setTheme('cream-65');

    this.slots = { ...settings.slots };
    this.tints = Object.fromEntries(
      Object.entries(settings.tints ?? {}).map(([k, v]) => [k, { ...v }]),
    );
    this.dirtyImmediateRender = true;
  }

  public applyTints(settings: AppSettings): void {
    this.tints = Object.fromEntries(
      Object.entries(settings.tints ?? {}).map(([k, v]) => [k, { ...v }]),
    );
    this.dirtyImmediateRender = true;
  }

  private computeFrameMetrics() {
    const framing = CAMERA_FRAMING[this.cameraPreset];
    const base = Math.min(this.viewW, this.viewH);
    const margin = base * 0.035;
    const baseRadius = base * framing.radius;
    const preferredRadius = baseRadius * this.petScale;
    const preferredUnitPx = baseRadius * UNIT_PER_PET_RADIUS;
    const preferredDesk = this.keyboard.getDeskGeometry(preferredUnitPx, framing.skew);
    const preferredAssemblyHeight =
      preferredRadius * (PET_TOP_CLEARANCE + PET_GROUND_OFFSET)
      + baseRadius * framing.deskGap
      + preferredDesk.maxBackDepth
      + preferredDesk.maxFrontDepth;
    const fit = Math.min(
      1,
      (this.viewW - 2 * margin) / preferredDesk.maxWidth,
      (this.viewW - 2 * margin) / (2 * preferredRadius * PET_SIDE_CLEARANCE),
      (this.viewH - 2 * margin) / preferredAssemblyHeight,
    );
    const petRadius = preferredRadius * fit;
    const mouseUnitPx = preferredUnitPx * fit;
    const desk = this.keyboard.getDeskGeometry(mouseUnitPx, framing.skew);
    const horizontalExtent = petRadius * PET_SIDE_CLEARANCE;
    const petCx = Math.max(
      margin + horizontalExtent,
      Math.min(this.viewW * framing.petX, this.viewW - margin - horizontalExtent),
    );
    const trayCx = Math.max(
      margin + desk.left,
      Math.min(this.viewW * framing.petX + margin, this.viewW - margin - desk.right),
    );
    const groundToTop = petRadius * (PET_TOP_CLEARANCE + PET_GROUND_OFFSET);
    const groundToTray = baseRadius * fit * framing.deskGap + desk.backDepth;
    const groundToBottom = groundToTray + desk.frontDepth;
    const targetGround = this.viewH * framing.centerY
      + (baseRadius * fit * (PET_TOP_CLEARANCE + PET_GROUND_OFFSET) - groundToBottom) * 0.5;
    const ground = Math.max(
      margin + groundToTop,
      Math.min(targetGround, this.viewH - margin - groundToBottom),
    );
    const petCy = ground - petRadius * PET_GROUND_OFFSET;
    const trayCy = ground + groundToTray;

    return { petCx, petCy, petRadius, trayCx, trayCy, unitPx: desk.unitPx, mouseUnitPx, skew: framing.skew };
  }

  private startLoop(): void {
    let lastTick = performance.now();
    let lastRender = lastTick;
    let nextRender = lastTick;
    let nextCappedRender = lastTick;
    let targetFps = 24;

    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (document.hidden) return;

      const capInterval = 1000 / this.fpsCap;
      if (!this.privacyRenderPending && now + 1 < nextCappedRender) return;
      const elapsed = Math.max(0, (now - lastTick) / 1000);
      lastTick = now;
      const snap = this.stateMachine.step(elapsed);
      const isPrivacy = snap.state === 'privacy';
      const isSleep = snap.state === 'sleep';
      const petting = snap.state === 'petting';
      const hotTyping = snap.state === 'typing' && snap.typingHeat > 0.6;
      const posture = this.posture === 'auto' ? snap.recommendedPosture : this.posture;
      const sitGoal = posture === 'sitting' ? 1 : 0;

      const expression = isPrivacy || isSleep
        ? 'closed'
        : this.forcedExpression !== 'auto'
          ? this.forcedExpression
          : snap.moodOverride ?? (snap.blinking ? 'closed' : petting || hotTyping ? 'cozy' : 'idle');

      const blushGoal = {
        idle: 0,
        closed: 0,
        happy: 0.76,
        cozy: 0.64,
        surprised: 0,
        shy: 0.82,
        grumpy: 0,
      }[expression];

      const interacting =
        this.dirtyImmediateRender ||
        this.autoRotate ||
        this.orbitDragging ||
        snap.state === 'typing' ||
        petting ||
        snap.dragging ||
        snap.moodOverride === 'surprised' ||
        snap.moodOverride === 'grumpy' ||
        snap.idleSeconds < 0.45 ||
        snap.blinkClose > 0.01 ||
        this.keyboard.isAnimating() ||
        Math.abs(this.eyeLookX - snap.gazeTargetX) > 0.012 ||
        Math.abs(this.eyeLookY - snap.gazeTargetY) > 0.012 ||
        Math.abs(this.bodyLookX - snap.gazeTargetX) > 0.012 ||
        Math.abs(this.postureBlend - sitGoal) > 0.01 ||
        Math.abs(this.blush - blushGoal) > 0.02 ||
        Math.abs(snap.dragTiltX) + Math.abs(snap.dragTiltZ) > 0.01;

      const animatingParticles = this.particles.hasActiveParticles();

      // Adaptive ultra-low-power frame pacing: 60fps when interacting, 20fps calm idle, 12fps powerSave/sleep
      const desiredFps = Math.min(
        this.fpsCap,
        interacting
          ? 60
          : snap.powerSaveActive
            ? 12
            : isSleep
              ? 14
              : animatingParticles
                ? 36
                : 20,
      );
      targetFps = desiredFps >= targetFps ? desiredFps : damp(targetFps, desiredFps, 6, elapsed);
      const interval = 1000 / Math.min(this.fpsCap, Math.max(10, targetFps));
      const reaction = snap.justTriggeredSurprised || snap.justTriggeredGrumpy;
      if (
        !this.privacyRenderPending &&
        !reaction &&
        now + 1 < Math.min(nextRender, lastRender + interval)
      ) {
        return;
      }

      this.privacyRenderPending = false;
      this.dirtyImmediateRender = false;
      const dt = Math.min((now - lastRender) / 1000, 0.06);
      const t = now / 1000;
      nextRender = Math.max(now + 1, Math.min(nextRender, now) + interval);
      nextCappedRender = Math.max(now + 1, Math.min(nextCappedRender, now) + capInterval);
      lastRender = now;

      this.keyboard.step(dt);
      if (snap.justTriggeredSurprised) this.sound.play('surprised');
      if (snap.justTriggeredGrumpy) this.sound.play('grumpy');

      this.blush = damp(this.blush, blushGoal, 9, dt);
      this.postureBlend = damp(this.postureBlend, sitGoal, 10, dt);

      this.eyeLookX = damp(this.eyeLookX, snap.gazeTargetX, 15, dt);
      this.eyeLookY = damp(this.eyeLookY, snap.gazeTargetY, 15, dt);
      this.bodyLookX = damp(this.bodyLookX, snap.gazeTargetX, 6.8, dt);
      this.bodyLookY = damp(this.bodyLookY, snap.gazeTargetY, 6.8, dt);

      if (this.autoRotate && !this.orbitDragging) {
        this.previewYaw = Math.sin(t * 1.15) * 0.44;
        this.previewPitch = Math.cos(t * 0.85) * 0.08;
      }

      const blinkSquish =
        expression === 'idle' ? Math.max(snap.blinkClose * 0.84, snap.dozeClose * 0.36) : 0;

      const typing = snap.state === 'typing' ? this.keyImpulse : 0;
      this.keyImpulse *= Math.exp(-dt * 11);
      const leanX = isPrivacy ? 0.2 : snap.state === 'typing' ? 0.09 : isSleep ? 0.14 : 0;
      const leanZ = snap.state === 'typing' ? snap.activeSide * (0.028 + typing * 0.085) : Math.sin(t * 1.1) * 0.014;
      const dizzy = snap.moodOverride === 'surprised';
      const grumpy = snap.moodOverride === 'grumpy';
      const wobble = dizzy ? Math.sin(t * 15) * 0.19 : grumpy ? Math.sin(t * 34) * 0.032 : 0;

      const m = this.computeFrameMetrics();
      this.stageLayout = { trayCx: m.trayCx, trayCy: m.trayCy, unitPx: m.unitPx, skew: m.skew };

      this.ctx.clearRect(0, 0, this.viewW, this.viewH);

      const crown = drawTaenggeu25D(this.ctx, {
        cx: m.petCx,
        cy: m.petCy,
        radius: m.petRadius,
        slots: this.slots,
        tints: this.tints,
        expression,
        blinkSquish,
        blush: this.blush,
        postureBlend: this.postureBlend,
        eyeLookX: this.eyeLookX,
        eyeLookY: this.eyeLookY,
        bodyLookX: this.bodyLookX,
        bodyLookY: this.bodyLookY,
        breath: 0,
        squash: 0,
        leanX,
        leanZ,
        dragTiltX: snap.dragTiltX,
        dragTiltZ: snap.dragTiltZ,
        wobble,
        isPrivacy,
        isSleep,
        previewYaw: this.previewYaw,
        previewPitch: this.previewPitch,
      });

      this.keyboard.draw(this.ctx, m.trayCx, m.trayCy, m.unitPx, m.skew, m.mouseUnitPx);

      this.crownPos = { x: crown.crownX, y: crown.crownY, scalePx: m.petRadius * 0.9 };
      this.particles.step(dt, snap, this.crownPos.x, this.crownPos.y, this.crownPos.scalePx);
      this.particles.draw(this.ctx);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.sound.dispose();
    this.canvas.removeEventListener('pointermove', this.onLocalPointer);
    this.canvas.removeEventListener('pointerleave', this.resetPointer);
    this.canvas.removeEventListener('pointerdown', this.onLocalMouseDown);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    this.canvas.removeEventListener('wheel', this.onLocalWheel);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
