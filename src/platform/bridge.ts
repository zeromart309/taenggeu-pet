import { previewOutfit, previewRewards, tryOn, watchTryOn } from './rewardPreview';
import { normalizeCameraPreset, normalizeOrbit } from '../engine/cameraPresets';
import { normalizeMouseGap } from '../engine/stage';
import { normalizeLanguagePreference } from '../i18n';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { withSkinBody, type BuiltinPreset } from '../workshop/catalog';
import { normalizeCursorPresetId } from '../cursor/catalog';
import type {
  AppSettings,
  BakedCursorPack,
  InputEvent,
  InstalledWorkshopPack,
  PermissionStatus,
  PowerSavePayload,
} from '../state/types';

export const isTauriRuntime =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const SOUND_KEY = 'taenggeu-sound-enabled';
const STORAGE_KEY = 'taenggeu-pet.preview-settings.v1';

export function defaultSettings(): AppSettings {
  return {
    x: null,
    y: null,
    displayId: null,
    scale: 1.0,
    onboardingCompleted: false,
    onboardingShown: false,
    petScale: 1.0,
    theme: 'system',
    autoUpdateCheck: true,
    updateCheckHours: 6,
    language: 'system',
    keyboardVolume: 1,
    interactionVolume: .65,
    soundProfile: 'cream',
    soundEnabled: false,
    opacity: 1.0,
    keyboardScale: 1.0,
    mouseScale: 1.0,
    mouseGap: 1.0,
    alwaysOnTop: true,
    clickThrough: false,
    showMouseClickHints: false,
    showMouseWheelHints: false,
    showKeyBubbles: false,
    keyboardHorizontal: false,
    positionLocked: false,
    globalInputEnabled: true,
    privacyPasswordGuard: true,
    powerSaveFullscreen: true,
    hideOnFullscreen: false,
    musicHeadphones: false,
    audioBeat: false,
    taeyeonStars: true,
    skinDirectory: null,
    keyboardLayout: '65',
    cameraPreset: 'classic-desk',
    bodyVariant: 'regular',
    posture: 'standing',
    activePreset: 'classic-fresh-taenggeu',
    slots: {
      bodyFinish: 'fresh-ivory',
      shell: 'yellow-jagged-shell',
      face: 'official-omega',
      headwear: null,
      eyewear: null,
      keyboard: 'cream-65',
    },
    tints: {},
    fpsCap: 60,
    cursorEnabled: false,
    cursorSkinMode: 'follow-pet',
    cursorPresetId: 'classic-fresh-cursor',
    cursorSize: 40,
  };
}

export function clampCursorSize(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(64, Math.max(24, Math.round(value)))
    : 40;
}

function normalizeCursorSkinMode(value: unknown): AppSettings['cursorSkinMode'] {
  return value === 'preset' ? 'preset' : 'follow-pet';
}

export function clampPetScale(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1.6, Math.max(0.4, value))
    : 1.0;
}

export function clampOpacity(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1.0, Math.max(0.3, value))
    : 1.0;
}

export function normalizeFpsCap(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value <= 30 ? 30 : 60;
}

function normalizeStageSettings(settings: AppSettings): AppSettings {
  settings = previewOutfit(settings);
  return {
    ...settings,
    tints: {},
    scale: clampPetScale(settings.scale),
    petScale: clampDeskScale(settings.petScale),
    keyboardScale: clampDeskScale(settings.keyboardScale),
    mouseScale: clampDeskScale(settings.mouseScale),
    mouseGap: normalizeMouseGap(settings.mouseGap),
    theme: settings.theme === 'dark' || settings.theme === 'light' ? settings.theme : 'system',
    autoUpdateCheck: settings.autoUpdateCheck !== false,
    updateCheckHours: [0, 1, 6, 24].includes(settings.updateCheckHours) ? settings.updateCheckHours : 6,
    language: normalizeLanguagePreference(settings.language),
    keyboardVolume: Number.isFinite(settings.keyboardVolume) ? Math.min(1, Math.max(0, settings.keyboardVolume)) : 1,
    interactionVolume: Number.isFinite(settings.interactionVolume) ? Math.min(1, Math.max(0, settings.interactionVolume)) : .65,
    soundProfile: settings.soundProfile === 'walnut' || settings.soundProfile === 'thock' ? settings.soundProfile : 'cream',
    soundEnabled: settings.soundEnabled === true,
    opacity: clampOpacity(settings.opacity),
    keyboardLayout:
      settings.keyboardLayout === '75' || settings.keyboardLayout === '108'
        ? settings.keyboardLayout
        : '65',
    customCameraOrbit: normalizeOrbit(settings.customCameraOrbit),
    cameraPreset: normalizeCameraPreset(settings.cameraPreset),
    fpsCap: normalizeFpsCap(settings.fpsCap),
    cursorEnabled: settings.cursorEnabled === true,
    cursorSkinMode: normalizeCursorSkinMode(settings.cursorSkinMode),
    cursorPresetId: normalizeCursorPresetId(settings.cursorPresetId),
    cursorSize: clampCursorSize(settings.cursorSize),
  };
}

function clampDeskScale(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1.45, Math.max(0.65, value))
    : 1.0;
}

function normalizePosture(value: unknown): AppSettings['posture'] {
  return value === 'sitting' || value === 'auto' ? value : 'standing';
}

function loadBrowserSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const stored = raw ? JSON.parse(raw) : {};
    const retired = ['cursorKeepTextBeam', 'cursorRestoreOnQuit', 'albumMotion', 'albumSound'];
    if (retired.some(key => Object.hasOwn(stored, key))) {
      for (const key of retired) delete stored[key];
      saveBrowserSettings(stored);
    }
    delete stored.deskProfiles;
    delete stored.renderMode; // Legacy renderer selection.
    const parsed = { ...defaultSettings(), ...stored };
    const legacySound = localStorage.getItem(SOUND_KEY);
    parsed.onboardingShown = stored.onboardingShown ?? (raw !== null || legacySound !== null);
    parsed.onboardingCompleted = stored.onboardingCompleted ?? (raw !== null || legacySound !== null);
    if (legacySound !== null) parsed.soundEnabled = legacySound === 'true';
    parsed.bodyVariant = 'regular';
    parsed.posture = normalizePosture(parsed.posture);
    if (parsed.activePreset === 'giant-30cm-taenggeu') {
      parsed.activePreset = 'classic-fresh-taenggeu';
    }
    return normalizeStageSettings(parsed);
  } catch {
    return defaultSettings();
  }
}

function saveBrowserSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota issues in preview
  }
}

// The WebView stored these switches independently of the native settings.
try {
  localStorage.removeItem('taenggeu.albumMotion');
  localStorage.removeItem('taenggeu.albumSound');
} catch {
  // Storage may be disabled in preview.
}

export async function getSettings(): Promise<AppSettings> {
  if (isTauriRuntime) {
    return normalizeStageSettings(await invoke<AppSettings>('get_settings'));
  }
  return loadBrowserSettings();
}

export type WearSlot = 'headwear' | 'eyewear' | 'keyboard' | 'mouse';

export async function updateAppearance(params: {
  wearSlot?: WearSlot | 'body';
  mouseTheme?: string | null;
  activePreset: string;
  bodyVariant: AppSettings['bodyVariant'];
  posture?: AppSettings['posture'];
  slots: AppSettings['slots'];
  tints: AppSettings['tints'];
  keyboardLayout?: AppSettings['keyboardLayout'];
  cameraPreset?: AppSettings['cameraPreset'];
  keyboardScale?: number;
  mouseScale?: number;
  scale?: number;
  opacity?: number;
  fpsCap?: number;
}): Promise<AppSettings> {
  const scale = params.scale === undefined ? undefined : clampPetScale(params.scale);
  const opacity = params.opacity === undefined ? undefined : clampOpacity(params.opacity);
  const fpsCap = params.fpsCap === undefined ? undefined : normalizeFpsCap(params.fpsCap);
  if (previewRewards) {
    tryOn(params);
    return getSettings();
  }
  if (isTauriRuntime) {
    return normalizeStageSettings(await invoke<AppSettings>('update_appearance', {
      ...params,
      scale,
      opacity,
      fpsCap,
      ...(params.keyboardScale !== undefined
        ? { keyboardScale: clampDeskScale(params.keyboardScale) }
        : {}),
      ...(params.mouseScale !== undefined
        ? { mouseScale: clampDeskScale(params.mouseScale) }
        : {}),
    }));
  }
  const cur = loadBrowserSettings();
  const next: AppSettings = {
    ...cur,
    scale: scale ?? cur.scale,
    opacity: opacity ?? cur.opacity,
    fpsCap: fpsCap ?? cur.fpsCap,
    activePreset: params.activePreset,
    bodyVariant: params.bodyVariant,
    posture: params.posture ? normalizePosture(params.posture) : cur.posture ?? 'standing',
    slots: params.slots,
    mouseTheme: params.mouseTheme,
    tints: {},
    keyboardLayout: params.keyboardLayout ?? cur.keyboardLayout,
    customCameraOrbit: params.cameraPreset && params.cameraPreset !== cur.cameraPreset ? null : cur.customCameraOrbit,
    cameraPreset: params.cameraPreset ?? cur.cameraPreset,
    keyboardScale:
      params.keyboardScale !== undefined
        ? clampDeskScale(params.keyboardScale)
        : cur.keyboardScale,
    mouseScale:
      params.mouseScale !== undefined
        ? clampDeskScale(params.mouseScale)
        : cur.mouseScale,
  };
  saveBrowserSettings(next);
  return next;
}

export type PreferencesPatch = Partial<Pick<AppSettings,
  | 'onboardingShown' | 'onboardingCompleted' | 'petScale' | 'scale' | 'keyboardScale' | 'mouseScale' | 'mouseGap' | 'opacity'
  | 'showMouseClickHints' | 'showMouseWheelHints' | 'showKeyBubbles' | 'keyboardHorizontal' | 'positionLocked'
  | 'customCameraOrbit' | 'cameraPreset' | 'keyboardLayout' | 'posture' | 'fpsCap'
  | 'keyboardVolume' | 'interactionVolume' | 'soundProfile'
  | 'theme' | 'language' | 'soundEnabled' | 'alwaysOnTop' | 'clickThrough' | 'globalInputEnabled'
  | 'autoUpdateCheck' | 'updateCheckHours'
  | 'privacyPasswordGuard' | 'powerSaveFullscreen' | 'hideOnFullscreen' | 'musicHeadphones' | 'audioBeat' | 'taeyeonStars'
  | 'cursorEnabled' | 'cursorSkinMode' | 'cursorPresetId' | 'cursorSize'
>>;

export async function updatePreferences(patch: PreferencesPatch): Promise<AppSettings> {
  if (isTauriRuntime) {
    return normalizeStageSettings(await invoke<AppSettings>('update_preferences', { patch }));
  }
  const next = normalizeStageSettings({ ...loadBrowserSettings(), ...patch });
  if (patch.cameraPreset !== undefined) next.customCameraOrbit = null;
  if (patch.soundEnabled !== undefined) {
    localStorage.setItem(SOUND_KEY, String(next.soundEnabled));
  }
  saveBrowserSettings(next);
  return next;
}

export const settingsDestination = 'taenggeu.settingsDestination';

export type SettingsDestination = 'music' | 'appearance' | 'focus' | 'usage';

export async function openSettings(target?: SettingsDestination): Promise<void> {
  if (isTauriRuntime) {
    // A running settings window receives storage events. A cold one reads the same request at startup.
    if (target) localStorage.setItem(settingsDestination, JSON.stringify({ target, at: Date.now() }));
    await invoke('open_settings');
    return;
  }
  const preview = window.open('about:blank', '_blank');
  if (!preview) throw new Error('Settings popup blocked');
  preview.opener = null;
  preview.location.replace('/settings.html' + (target ? '#' + target : ''));
  await new Promise<void>(resolve => {
    const poll = window.setInterval(() => {
      if (!preview.closed) return;
      clearInterval(poll);
      resolve();
    }, 250);
  });
}

export function presetAppearance(current: AppSettings, preset: BuiltinPreset) {
  return {
    activePreset: preset.presetId,
    bodyVariant: preset.bodyVariant,
    slots: previewRewards ? { ...preset.slots } : withSkinBody(current.slots, preset),
    mouseTheme: previewRewards ? preset.slots.keyboard : current.mouseTheme,
    tints: {},
  };
}

export async function applyBuiltinPreset(preset: BuiltinPreset): Promise<AppSettings> {
  return updateAppearance({ wearSlot: 'body', ...presetAppearance(await getSettings(), preset) });
}

export async function wearPart(wearSlot: WearSlot, id: string | null): Promise<AppSettings> {
  const { activePreset, bodyVariant, slots, mouseTheme } = await getSettings();
  return updateAppearance({
    activePreset, bodyVariant, wearSlot, tints: {},
    slots: wearSlot === 'mouse' ? slots : { ...slots, [wearSlot]: id },
    mouseTheme: wearSlot === 'mouse' ? id : mouseTheme ?? slots.keyboard,
  });
}

export async function getPermissionStatus(): Promise<PermissionStatus> {
  if (isTauriRuntime) {
    return invoke<PermissionStatus>('get_permission_status');
  }
  return {
    inputMonitoring: true,
    accessibility: true,
    ready: true,
    platform: 'web-preview',
  };
}

export function getWindowsAutostart(): Promise<boolean> {
  return invoke('get_windows_autostart');
}

export function setWindowsAutostart(enabled: boolean): Promise<boolean> {
  return invoke('set_windows_autostart', { enabled });
}

export function resetPetPosition(): Promise<void> {
  return invoke('reset_pet_position');
}

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  canInstall: boolean;
  notesSummary: string;
  notesZh?: string | null;
  notesEn?: string | null;
}

export interface UpdateProgress {
  stage: string;
  message: string;
  info: UpdateInfo | null;
}

export function checkForUpdates(): Promise<UpdateInfo> {
  return invoke('check_for_updates');
}

export function getCachedUpdateInfo(): Promise<UpdateInfo | null> {
  return invoke('get_cached_update_info');
}

export function installAvailableUpdate(expectedVersion: string): Promise<void> {
  return invoke('install_available_update', { expectedVersion });
}

export function subscribeUpdateProgress(handler: (progress: UpdateProgress) => void): Promise<UnlistenFn> {
  return listen<UpdateProgress>('taeng-update-progress', ({ payload }) => handler(payload));
}

export function openReleasePage(): Promise<void> {
  return invoke('open_release_page');
}

export function openOfficialWebsite(): Promise<void> {
  return invoke('open_official_website');
}

export async function requestInputPermission(target: string): Promise<PermissionStatus> {
  if (isTauriRuntime) {
    return invoke<PermissionStatus>('request_input_permission', { target });
  }
  return getPermissionStatus();
}

export async function setClickThrough(enabled: boolean): Promise<void> {
  if (isTauriRuntime) {
    await invoke('set_click_through', { enabled });
  }
}

export async function saveWindowPosition(x: number, y: number): Promise<void> {
  if (isTauriRuntime) {
    await invoke('save_window_position', { x, y });
  }
}

export async function startWindowDrag(drag: { x: number; y: number; dx: number; dy: number }): Promise<{ x: number; y: number } | null> {
  if (!isTauriRuntime) return null;
  return invoke('start_pet_drag', { drag });
}

export async function listWorkshopPacks(): Promise<InstalledWorkshopPack[]> {
  if (isTauriRuntime) {
    return invoke<InstalledWorkshopPack[]>('list_workshop_packs');
  }
  return [];
}

export function getSkinDirectory(): Promise<string> {
  return invoke('get_skin_directory');
}

export function changeSkinDirectory(useDefault: boolean, copyExisting: boolean): Promise<string | null> {
  return invoke('change_skin_directory', { useDefault, copyExisting });
}

export function openSkinDirectory(): Promise<void> {
  return invoke('open_skin_directory');
}

export function getWindowsElevationStatus(): Promise<{
  supported: boolean;
  elevated: boolean;
  inProgress: boolean;
}> {
  return invoke('windows_elevation_status');
}

export function restartAsAdministrator(): Promise<void> {
  return invoke('restart_as_administrator');
}

export async function importWorkshopPackBytes(bytes: number[]): Promise<InstalledWorkshopPack> {
  if (isTauriRuntime) {
    return invoke<InstalledWorkshopPack>('import_workshop_pack_bytes', { bytes });
  }
  throw new Error('网页预览暂不解压外部 .taengpack，请在 Tauri 桌面端导入（或使用命令行 pnpm validate:pack 校验）');
}

export async function exportWorkshopPresetBytes(params: {
  presetJson: string;
  packId: string;
  name: string;
}): Promise<number[] | null> {
  if (isTauriRuntime) {
    return invoke<number[]>('export_workshop_preset_bytes', params);
  }
  return null;
}

export async function applyBakedCursorPack(pack: BakedCursorPack): Promise<void> {
  if (isTauriRuntime) {
    await invoke('apply_cursor_pack', { pack });
  }
}

export async function recordCursorFrontendFailure(stage: 'platform' | 'bake' | 'apply'): Promise<void> {
  if (isTauriRuntime) await invoke('record_cursor_frontend_failure', { stage });
}

export async function restoreSystemCursors(): Promise<void> {
  if (isTauriRuntime) {
    await invoke('restore_system_cursors');
  }
}

export async function exportMacosCape(pack: BakedCursorPack): Promise<string> {
  if (isTauriRuntime) {
    return invoke<string>('export_macos_cape', { pack });
  }
  throw new Error('Cape export requires the Tauri desktop app');
}

export async function subscribeRuntimeEvents(handlers: {
  onSettings: (s: AppSettings) => void;
  onPermissionStatus?: (p: PermissionStatus) => void;
  onInput?: (e: InputEvent) => void;
  onPrivacy?: (active: boolean) => void;
  onPowerSave?: (p: PowerSavePayload) => void;
  onPreviewState?: (s: string) => void;
}): Promise<() => void> {
  if (isTauriRuntime) {
    const unsubs: UnlistenFn[] = await Promise.all([
      listen<AppSettings>('taeng-settings', (ev) =>
        handlers.onSettings(normalizeStageSettings(ev.payload)),
      ),
      listen<PermissionStatus>('taeng-permission-status', (ev) =>
        handlers.onPermissionStatus?.(ev.payload),
      ),
      listen<InputEvent>('taeng-input', (ev) => handlers.onInput?.(ev.payload)),
      listen<boolean>('taeng-privacy', (ev) => handlers.onPrivacy?.(ev.payload)),
      listen<PowerSavePayload>('taeng-power-save', (ev) => handlers.onPowerSave?.(ev.payload)),
      listen<string>('taeng-preview-state', (ev) => handlers.onPreviewState?.(ev.payload)),
    ]);
    if (previewRewards) unsubs.push(watchTryOn(() => void getSettings().then(handlers.onSettings)));
    return () => {
      for (const u of unsubs) u();
    };
  }

  // Browser preview mode: sync across tabs & listen to browser keyboard/pointer directly
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === SOUND_KEY || event.key === null) {
      handlers.onSettings(loadBrowserSettings());
    }
  };
  // Storage events cover cross-window updates, including the workshop sound toggle.
  window.addEventListener('storage', onStorage);

  const onKeyDown = (e: KeyboardEvent) => {
    handlers.onInput?.({ kind: 'keyDown', vk: e.keyCode || 0x41, repeat: e.repeat });
  };
  const onPointerMove = (e: PointerEvent) => {
    const nx = e.clientX / Math.max(1, window.innerWidth);
    const ny = e.clientY / Math.max(1, window.innerHeight);
    handlers.onInput?.({ kind: 'mouseMove', nx, ny });
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 2) return;
    handlers.onInput?.({ kind: 'mouseDown', button: e.button === 2 ? 'right' : 'left' });
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerdown', onPointerDown);

  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerdown', onPointerDown);
  };
}
