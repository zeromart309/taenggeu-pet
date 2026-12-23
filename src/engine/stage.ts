import type { CameraOrbit } from './cameraPresets';
import type { AudioBeat, FocusMotion } from '../state/petStateMachine';
import type {
  AppSettings,
  CameraPresetId,
  ExpressionId,
  PetAnimationState,
  PostureId,
  SoundProfileId,
} from '../state/types';

// Rendering multipliers applied at the settings sliders’ 100% position.
export const PET_BASE_SCALE = 0.64;
export const DESK_BASE_SCALE = 0.648;

export function normalizeMouseGap(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0.5, Math.min(1.75, value))
    : 1;
}

export type FeedbackAnchorTarget =
  | { kind: 'mouse' }
  | { kind: 'key'; vk: number };

export type InteractiveHitTarget = 'character' | 'keyboard' | 'mouse';

export interface InteractiveHitResult {
  hit: boolean;
  target: InteractiveHitTarget | null;
  meshName: string | null;
}

export interface WelcomeBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TaenggeuStage {
  focusHud?: {
    position(x: number, y: number, radius: number, width: number, height: number): void;
    progress(): number;
  };
  welcomePosition?: (egg: WelcomeBounds, desk: WelcomeBounds | undefined, width: number, height: number) => void;
  onOutlines?: (regions: number[][][]) => void;
  onHeadStroke?: () => void;
  hatch?: { phase: import('./scene/HatchShell').HatchPhase; gift: boolean; start: number; reduced: boolean };
  revealDesk?(reduced: boolean): void;
  playShellTap(): void;
  getDomElement(): HTMLCanvasElement;
  hitTestInteractive(clientX: number, clientY: number): InteractiveHitResult;
  getKeyBubbleLabel(vk: number, macOS: boolean): string | undefined;
  getMusicAnchor(): { x: number; y: number };
  getFeedbackAnchor(target?: FeedbackAnchorTarget): { x: number; y: number };
  resize(): void;
  setCameraPreset(preset: CameraPresetId, force?: boolean): void;
  readonly supportsOrbit?: boolean;
  getCameraOrbit(): CameraOrbit;
  setCameraOrbit(orbit: CameraOrbit, immediate?: boolean): void;
  resetCameraView(): void;
  setAutoRotate(enabled: boolean): void;
  setPrivacy(active: boolean): void;
  setPowerSave(active: boolean): void;
  setPaused(paused: boolean): void;
  setDragging(dragging: boolean, vx?: number, vy?: number): void;
  setForcedPreview(state: PetAnimationState | null): void;
  setMusicPlaying(playing: boolean, stars?: boolean, headphones?: boolean): void;
  setAudioBeat(pulse: AudioBeat | null): void;
  setPosture(posture: PostureId): void;
  setDeskScale(keyboardScale: number, mouseScale: number, mouseGap: number): void;
  setSoundProfile(profile: SoundProfileId): void;
  setForcedExpression(expr: ExpressionId): void;
  triggerKeyDown(vk: number, repeat?: boolean): void;
  triggerKeyUp(vk: number): void;
  triggerMouseMove(nx: number, ny: number): void;
  triggerMouseDown(button?: string): void;
  triggerMouseUp(button?: string): void;
  triggerMouseWheel(delta: number): void;
  triggerMouseClick(): void;
  setFocused(active: boolean): void;
  celebrateAchievement(animate: boolean, chime: boolean, special: boolean): void;
  playFocusMotion(motion: FocusMotion | null): void;
  setStrokingEnabled(enabled: boolean): void;
  triggerDirectPet(event?: PointerEvent): void;
  applySettings(settings: AppSettings): Promise<void>;
  applyTints(settings: AppSettings): void;
  dispose(): void;
}
