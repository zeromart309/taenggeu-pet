import type { LanguagePreference } from '../i18n';

export type { LanguagePreference } from '../i18n';

export type Zone = 'head' | 'cheek' | 'belly' | 'feet';
export type ThemePreference = 'system' | 'light' | 'dark';
export type KeyboardLayoutId = '65' | '75' | '108';
export type CameraPresetId =
  | 'classic-desk'
  | 'front-closeup'
  | 'front-left'
  | 'front-right'
  | 'corner-peek'
  | 'side-left'
  | 'side-right'
  | 'back-view'
  | 'top-down'
  | 'low-angle';
export type BodyVariantId = 'regular';
export type PostureId = 'standing' | 'sitting' | 'auto';
export type SoundProfileId = 'cream' | 'walnut' | 'thock';
export type CursorSkinMode = 'follow-pet' | 'preset';
export type CursorPresetId =
  | 'classic-fresh-cursor'
  | 'baked-cool-cursor'
  | 'sauna-cozy-cursor';
export type ExpressionId =
  | 'auto'
  | 'idle'
  | 'closed'
  | 'happy'
  | 'cozy'
  | 'surprised'
  | 'shy'
  | 'grumpy'
  | 'heart'
  | 'broken-heart'
  | 'sad'
  | 'focused'
  | 'thirsty'
  | 'gulp';

export type WorkshopSlotId =
  | 'body_finish'
  | 'shell'
  | 'face'
  | 'headwear'
  | 'eyewear'
  | 'keyboard';

export interface WorkshopSlotSelection {
  bodyFinish: string | null;
  shell: string | null;
  face: string | null;
  headwear: string | null;
  eyewear: string | null;
  keyboard: string | null;
}

export interface AppSettings {
  mouseTheme?: string | null;
  x: number | null;
  y: number | null;
  displayId: string | null;
  scale: number;
  onboardingCompleted: boolean;
  onboardingShown: boolean;
  petScale: number;
  theme: ThemePreference;
  autoUpdateCheck: boolean;
  updateCheckHours: 0 | 1 | 6 | 24;
  language: LanguagePreference;
  keyboardVolume: number;
  interactionVolume: number;
  soundProfile: SoundProfileId;
  soundEnabled: boolean;
  opacity: number;
  keyboardScale: number;
  mouseScale: number;
  mouseGap: number;
  alwaysOnTop: boolean;
  clickThrough: boolean;
  showMouseClickHints: boolean;
  showMouseWheelHints: boolean;
  showKeyBubbles: boolean;
  keyboardHorizontal: boolean;
  positionLocked: boolean;
  globalInputEnabled: boolean;
  privacyPasswordGuard: boolean;
  powerSaveFullscreen: boolean;
  hideOnFullscreen: boolean;
  musicHeadphones: boolean;
  audioBeat: boolean;
  taeyeonStars: boolean;
  skinDirectory: string | null;
  keyboardLayout: KeyboardLayoutId;
  cameraPreset: CameraPresetId;
  customCameraOrbit?: import('../engine/cameraPresets').CameraOrbit | null;
  bodyVariant: BodyVariantId;
  posture: PostureId;
  activePreset: string;
  slots: WorkshopSlotSelection;
  tints: Record<string, Record<string, string>>;
  fpsCap: number;
  cursorEnabled: boolean;
  cursorSkinMode: CursorSkinMode;
  cursorPresetId: string;
  cursorSize: number;
}

export interface CursorRgbaFrame {
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
  rgba: number[];
}

export interface BakedCursorPack {
  signature: string;
  name: string;
  size: number;
  companionFrames: Partial<Record<'idle' | 'pressed' | 'dragging' | 'typing' | 'sleep', number[][]>>;
  extraRoleFrames: Record<string, CursorRgbaFrame[]>;
  arrowFrames: CursorRgbaFrame[];
  handFrames: CursorRgbaFrame[];
  waitFrames: CursorRgbaFrame[];
  appStartingFrames: CursorRgbaFrame[];
}

export interface PermissionStatus {
  bundled?: boolean;
  askedInput?: boolean;
  askedAx?: boolean;
  hookActive?: boolean;
  inputMonitoring: boolean;
  accessibility: boolean;
  ready: boolean;
  platform: string;
}

export interface PowerSavePayload {
  active: boolean;
  reason: string | null;
}

export type InputEvent =
  | { kind: 'keyDown'; vk: number; repeat: boolean }
  | { kind: 'keyUp'; vk: number }
  | { kind: 'mouseDown'; button: string }
  | { kind: 'mouseUp'; button: string }
  | { kind: 'mouseWheel'; delta: number }
  | { kind: 'mouseMove'; nx: number; ny: number }
  | { kind: 'privacyTyping' };

export type PetAnimationState = 'idle' | 'typing' | 'petting' | 'privacy' | 'sleep';

export interface InstalledWorkshopPack {
  manifest: {
    schemaVersion: string;
    packId: string;
    name: string;
    author: string;
    version: string;
    description: string;
    parts: Array<{ partId: string; slot: WorkshopSlotId; entry: string }>;
    presets: string[];
  };
  rootDir: string;
  skins?: Array<{ presetId: string; name?: string; slots: WorkshopSlotSelection & { body_finish?: string } }>;
}
