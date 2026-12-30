import { bindSettingsWinter } from './settingsWinter';
import { previewRewards, readRewards } from '../platform/rewardPreview';
import { notifySettings } from './settingsFeedback';
import { bindSettingsSearch } from './settingsSearch';
import { SoundFx } from '../engine/audio/soundFx';
import { bindPortablePreferences, restoreLocal } from './portablePreferences';
import { windowsRendering } from '../engine/windowsRendering';
import { bindRenderSettings } from './renderSettings';
import { mountFocusSettings } from "./focusSettings";
import '../settings.css';
import { enhanceSegments } from './settingsSegments';
import { effectOn } from './badges';
import { bindUsageSettings } from './usageSettings';
import { bindBackupSettings, bindWindowsStorage } from './backupSettings';
import { bindMyTaenggeu } from './myTaenggeu';
import { bindPassportSettings } from './passportSettings';
import { renderReleaseNotesMarkdown } from './releaseNotesMarkdown';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getVersion } from '@tauri-apps/api/app';
import { version as buildVersion } from '../../package.json';
import { applyTranslations, LANGUAGE_NAMES, LANGUAGES, resolveLanguage } from '../i18n';
import { createDesktopTranslator } from '../i18n/desktop';
import {
  applyBuiltinPreset,
  presetAppearance,
  checkForUpdates,
  defaultSettings,
  exportMacosCape,
  restoreSystemCursors,
  getCachedUpdateInfo,
  getPermissionStatus,
  getSettings,
  getWindowsAutostart,
  getWindowsElevationStatus,
  installAvailableUpdate,
  isTauriRuntime,
  settingsDestination,
  openOfficialWebsite,
  openReleasePage,
  requestInputPermission,
  resetPetPosition,
  restartAsAdministrator,
  setWindowsAutostart,
  subscribeRuntimeEvents,
  subscribeUpdateProgress,
  updatePreferences,
  type PreferencesPatch,
  type UpdateInfo,
} from '../platform/bridge';
import { permissionView } from './macPermissions';
import type { AppSettings, PermissionStatus } from '../state/types';
import { bakeCursorPack, CURSOR_FRAME_MS, CURSOR_ROLES, drawCursorPreviewCanvas, type CursorRole } from '../cursor/baker';
import { CURSOR_AVAILABLE, BUILTIN_CURSOR_PRESETS } from '../cursor/catalog';
import { BUILTIN_PRESETS, withSkinBody, lockedPresetPart, wearAccess } from '../workshop/catalog';
import { bindSkinDirectory } from './skinDirectorySettings';
import { createCameraSelector } from './cameraSelector';
import { createSkinPreview } from './skinPreview';
import {
  localizeReleaseNotes,
  markInstalledNotesShown,
  observeInstalledVersion,
  pendingInstalledNotes,
  rememberAvailableRelease,
} from './updateNotes';

type SettingKey = keyof PreferencesPatch;
type ScaleKey = 'keyboardVolume' | 'interactionVolume' | 'scale' | 'petScale' | 'keyboardScale' | 'mouseScale' | 'mouseGap' | 'opacity';
type ToggleKey = 'showMouseClickHints' | 'showMouseWheelHints' | 'showKeyBubbles' | 'keyboardHorizontal'
  | 'positionLocked' | 'clickThrough' | 'alwaysOnTop' | 'soundEnabled' | 'globalInputEnabled'
  | 'privacyPasswordGuard' | 'powerSaveFullscreen' | 'hideOnFullscreen' | 'musicHeadphones' | 'audioBeat'
  | 'cursorEnabled' | 'autoUpdateCheck';

const defaults = defaultSettings();
const nativeVersion = isTauriRuntime ? getVersion().catch((error) => {
  console.error(error);
  return null;
}) : Promise.resolve(null);
const appVersion = nativeVersion.then((version) => version ?? buildVersion);
const controls = document.getElementById('settings-controls')!;
const renderControls: Array<(settings: AppSettings) => void> = [];
let saved = defaults;
let pending: PreferencesPatch = {};
let inFlight: PreferencesPatch | null = null;
let settingsRevision = 0;
const renderFocus = mountFocusSettings();
let language = resolveLanguage(defaults.language);
let translate = createDesktopTranslator(language);
let permissions: PermissionStatus | undefined;
let renderUpdates = () => {};

function bindTabs(onSelect?: (tabId: string) => void): void {
  document.getElementById('tab-cursor')!.hidden = !CURSOR_AVAILABLE;
  const tabs = [...controls.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([hidden])')];
  const pageTitle = document.getElementById('settings-page-title');
  const syncPageTitle = (selected: HTMLButtonElement) => {
    if (!pageTitle) return;
    const key = selected.dataset.i18n ?? selected.querySelector<HTMLElement>('[data-i18n]')?.dataset.i18n;
    if (key) {
      pageTitle.dataset.i18n = key;
      pageTitle.textContent = translate(key);
    }
  };
  const select = (selected: HTMLButtonElement) => {
    const changed = selected.getAttribute('aria-selected') !== 'true';
    for (const tab of tabs) {
      const active = tab === selected;
      tab.tabIndex = active ? 0 : -1;
      tab.setAttribute('aria-selected', String(active));
      document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = !active;
    }
    syncPageTitle(selected);
    if (changed) window.scrollTo(0, 0);
    onSelect?.(selected.id);
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      const next = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowUp: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        ArrowDown: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(tabs[next]);
      tabs[next].focus();
    });
  });
}

function render(): void {
  const settings = { ...saved, ...inFlight, ...pending };
  const nextLanguage = resolveLanguage(settings.language);
  if (document.documentElement.lang !== nextLanguage || language !== nextLanguage) {
    language = nextLanguage;
    translate = createDesktopTranslator(language);
    translatePage();
  }
  document.documentElement.dataset.theme = settings.theme;
  for (const update of renderControls) update(settings);
}

function translatePage(): void {
  document.documentElement.lang = language;
  renderFocus(language);
  applyTranslations(document, translate);
  if (permissions) translatePermissionStatus(permissions);
  renderUpdates();
}

function showError(key: string, error: unknown): void {
  console.error(error);
  notifySettings(translate(key), 'error');
}

async function savePending(): Promise<void> {
  if (inFlight || Object.keys(pending).length === 0) return;
  inFlight = pending;
  pending = {};
  const revision = settingsRevision;
  try {
    const next = await updatePreferences(inFlight);
    if (revision === settingsRevision) saved = next;
  } catch (error) {
    showError('saveError', error);
  } finally {
    inFlight = null;
    render();
    void savePending();
  }
}

function change<K extends SettingKey>(key: K, value: AppSettings[K]): void {
  pending[key] = value;
  render();
  void savePending();
}

function addRange(key: ScaleKey, min: number, max: number, panel = 'size-controls'): void {
  const row = document.createElement('div');
  row.className = 'settings-row settings-range';
  const label = document.createElement('label');
  label.htmlFor = key;
  label.dataset.i18n = key;
  const value = document.createElement('span');
  value.className = 'settings-value';
  value.setAttribute('aria-hidden', 'true');
  const input = document.createElement('input');
  input.id = key;
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.dataset.i18n = 'reset';
  input.addEventListener('input', () => change(key, input.valueAsNumber / 100));
  reset.addEventListener('click', () => change(key, defaults[key]));
  renderControls.push((settings) => {
    reset.setAttribute('aria-label', translate('resetSetting', { setting: translate(key) }));
    const percent = Math.round(settings[key] * 100);
    input.value = String(percent);
    input.style.setProperty('--progress', ((input.valueAsNumber - min) * 100 / (max - min)) + '%');
    value.textContent = `${percent}%`;
    input.setAttribute('aria-valuetext', `${percent}%`);
  });
  row.append(label, value, input, reset);
  document.getElementById(panel)!.append(row);
}

function addSelect<K extends SettingKey>(
  panel: string, key: K, options: ReadonlyArray<readonly [AppSettings[K], string, boolean?]>,
): void {
  const row = document.createElement('div');
  row.className = 'settings-row';
  const label = document.createElement('label');
  label.htmlFor = key;
  label.dataset.i18n = key;
  const select = document.createElement('select');
  select.id = key;
  for (const [value, text, fixed] of options) {
    const option = new Option(text, String(value));
    if (!fixed) option.dataset.i18n = text;
    select.add(option);
  }
  select.addEventListener('change', () => {
    const value = options[select.selectedIndex]?.[0];
    if (value !== undefined) change(key, value);
  });
  row.append(label, select);
  let syncSegments: (() => void) | undefined;
  renderControls.push((settings) => {
    select.value = String(settings[key]);
    if (key === 'theme' || key === 'fpsCap' || (key === 'soundProfile' && settings.soundEnabled)) {
      syncSegments ??= enhanceSegments(select);
      syncSegments();
    }
  });
  document.getElementById(panel)!.append(row);
}

function addToggle(panel: string, key: ToggleKey, name: string, description: string): void {
  const row = document.createElement('label');
  row.className = 'settings-row settings-toggle';
  const copy = document.createElement('span');
  const title = document.createElement('span');
  const hint = document.createElement('small');
  hint.id = `${key}-hint`;
  hint.dataset.i18n = description;
  const compact = panel !== 'feedback-controls' && panel !== 'privacy-controls' && key !== 'audioBeat' && key !== 'clickThrough' && key !== 'autoUpdateCheck';
  hint.hidden = compact;
  if (compact) row.dataset.i18nTitle = description;
  title.id = `${key}-label`;
  title.dataset.i18n = name;
  copy.append(title, hint);
  const input = document.createElement('input');
  input.id = key;
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-labelledby', title.id);
  input.setAttribute('aria-describedby', hint.id);
  input.addEventListener('change', () => change(key, input.checked));
  renderControls.push((settings) => { input.checked = settings[key]; });
  row.append(copy, input);
  document.getElementById(panel)!.append(row);
}

function bindCursorControls(): void {
  const panel = document.getElementById('cursor-controls')!;
  const previewPanel = document.getElementById('cursor-preview-controls')!;
  const section = document.getElementById('cursor-options')!;
  const previewSection = document.getElementById('cursor-preview-section')!;
  const unavailable = document.getElementById('cursor-unavailable')!;
  addToggle(panel.id, 'cursorEnabled', 'cursorEnabled', 'cursorEnabledHint');
  addSelect(panel.id, 'cursorSkinMode', [['follow-pet', 'cursorFollowPet'], ['preset', 'cursorPreset']]);
  addSelect(panel.id, 'cursorPresetId', BUILTIN_CURSOR_PRESETS.map(({ id, i18nKey }) => [id, i18nKey]));
  addSelect(panel.id, 'cursorSize', [24, 32, 40, 48, 56, 64].map((size) => [size, `${size} px`, true]));

  const advancedDetails = document.createElement('details');
  advancedDetails.className = 'settings-details';
  const advancedSummary = document.createElement('summary');
  advancedSummary.dataset.i18n = 'advancedTools';
  const advancedBody = document.createElement('div');
  advancedBody.className = 'settings-details-body';
  const advancedPanel = document.createElement('div');
  advancedPanel.className = 'settings-panel';
  advancedPanel.id = 'cursor-advanced-controls';
  advancedBody.append(advancedPanel);
  advancedDetails.append(advancedSummary, advancedBody);
  previewSection.after(advancedDetails);

  const preview = document.createElement('canvas');
  preview.width = preview.height = 96;
  preview.setAttribute('aria-hidden', 'true');
  const previewRow = document.createElement('div');
  previewRow.className = 'settings-row';
  const previewLabel = document.createElement('label');
  previewLabel.htmlFor = 'cursor-preview-role';
  previewLabel.dataset.i18n = 'cursorPreviewRole';
  const roleSelect = document.createElement('select');
  roleSelect.id = previewLabel.htmlFor;
  for (const role of CURSOR_ROLES) {
    const option = new Option('', role);
    option.dataset.i18n = `cursorRole${role}`;
    roleSelect.add(option);
  }
  previewRow.append(previewLabel, roleSelect);
  previewPanel.append(previewRow);
  const previewStage = document.createElement('div');
  previewStage.className = 'cursor-preview-stage';
  previewStage.append(preview);
  previewPanel.append(previewStage);
  let previewSettings = saved;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let previewStart = performance.now();
  let previewTimer: number | undefined;
  const renderPreview = () => {
    if (previewSection.closest("[hidden]") || document.hidden) return;
    const role = roleSelect.value as CursorRole;
    drawCursorPreviewCanvas(preview, previewSettings, role, reducedMotion.matches ? 0 : performance.now() - previewStart);
  };
  roleSelect.addEventListener('change', () => {
    previewStart = performance.now();
    renderPreview();
  });
  let inView = false;
  function schedulePreview() {
    clearInterval(previewTimer);
    if (!inView || document.hidden) return;
    renderPreview();
    if (!reducedMotion.matches) previewTimer = window.setInterval(renderPreview, CURSOR_FRAME_MS);
  }
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    schedulePreview();
  }).observe(preview);
  document.addEventListener('visibilitychange', schedulePreview);
  reducedMotion.addEventListener('change', schedulePreview);
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.dataset.i18n = 'cursorRestore';
  const cape = document.createElement('button');
  cape.type = 'button';
  cape.dataset.i18n = 'cursorExportCape';
  const diagnostics = document.createElement('button');
  diagnostics.type = 'button';
  diagnostics.dataset.i18n = 'cursorExportDiagnostics';
  const cursorStatus = document.createElement('p');
  cursorStatus.className = 'cursor-export-status';
  cursorStatus.setAttribute('role', 'status');
  cursorStatus.hidden = true;
  const actions = document.createElement('div');
  actions.className = 'settings-row cursor-actions';
  actions.append(reset, cape, diagnostics);
  advancedPanel.append(actions, cursorStatus);

  const run = (button: HTMLButtonElement, action: () => Promise<void>) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await action();
      } catch (error) {
        showError('cursorError', error);
      } finally {
        button.disabled = false;
      }
    });
  };
  let cursorError: string | undefined;
  let diagnosticsName: string | undefined;
  run(reset, async () => {
    await restoreSystemCursors();
    cursorError = undefined;
    render();
  });
  run(diagnostics, async () => {
    diagnosticsName = await invoke<string>('export_cursor_diagnostics');
    render();
  });
  void listen<string>('taeng-cursor-error', ({ payload }) => {
    cursorError = payload;
    render();
  }).catch(console.error);
  void listen('taeng-cursor-applied', () => {
    cursorError = undefined;
    render();
  }).catch(console.error);
  const exportStatus = document.createElement('p');
  exportStatus.className = 'cursor-export-status';
  exportStatus.setAttribute('role', 'status');
  exportStatus.hidden = true;
  advancedPanel.append(exportStatus);
  let exportedFilename: string | undefined;
  run(cape, async () => {
    exportStatus.hidden = true;
    exportedFilename = undefined;
    exportedFilename = await exportMacosCape(await bakeCursorPack(saved, 'cape'));
    render();
  });
  renderControls.push((settings) => {
    const platform = permissions?.platform;
    const supported = platform === 'windows' || platform === 'macos';
    section.hidden = !supported;
    previewSection.hidden = !supported;
    advancedDetails.hidden = !supported;
    unavailable.hidden = supported;
    exportStatus.hidden = !exportedFilename;
    if (exportedFilename) exportStatus.textContent = translate('cursorExportedCape', { filename: exportedFilename });
    cape.hidden = platform !== 'macos';
    diagnostics.hidden = platform !== 'windows';
    cursorStatus.hidden = !cursorError && !diagnosticsName;
    cursorStatus.textContent = [
      cursorError ? `${translate('cursorError')} ${cursorError}` : '',
      diagnosticsName ? translate('cursorExportedCape', { filename: diagnosticsName }) : '',
    ].filter(Boolean).join(' ');
    document.getElementById('cursorPresetId')!.closest<HTMLElement>('.settings-row')!.hidden = settings.cursorSkinMode !== 'preset';
    previewSettings = settings;
    renderPreview();
  });
}

function renderPermissions(status: PermissionStatus): void {
  permissions = status;
  document.getElementById('permissions-section')!.hidden = status.platform !== 'macos';
  if (status.platform === 'windows') {
    if (document.getElementById('windows-storage')!.hidden) {
      renderControls.push(bindWindowsStorage(key => translate(key)));
    }
    void loadAutostart();
    void loadAdministratorAction();
  }
  render();
  translatePermissionStatus(status);
  renderUpdates();
}

function translatePermissionStatus(status: PermissionStatus): void {
  if (status.platform !== 'macos') return;
  for (const target of ['input_monitoring', 'accessibility'] as const) {
    const button = document.querySelector<HTMLButtonElement>(`[data-permission="${target}"]`)!;
    const view = permissionView(status, target, saved.globalInputEnabled);
    button.dataset.i18n = view.button;
    button.textContent = translate(view.button);
    button.hidden = !status.bundled;
    const hint = target === 'input_monitoring' ? 'welcomeInput' : 'welcomePrivacy';
    document.getElementById(target.replace('_', '-') + '-status')!.textContent =
      translate(hint) + ' ' + translate(view.message);
  }
}

let autostartLoaded = false;
let administratorActionLoaded = false;

async function loadAdministratorAction(): Promise<void> {
  if (administratorActionLoaded) return;
  administratorActionLoaded = true;
  try {
    const status = await getWindowsElevationStatus();

    const row = document.createElement('div');
    row.className = 'settings-row';
    const label = document.createElement('span');
    label.dataset.i18n = !status.supported ? 'permissionUnknown' : status.elevated ? 'runningAsAdministrator' : 'normalMode';
    label.textContent = translate(label.dataset.i18n);
    row.append(label);
    if (status.supported && !status.elevated) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.i18n = 'restartAsAdministrator';
      button.textContent = translate('restartAsAdministrator');
      button.disabled = status.inProgress;
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await restartAsAdministrator();
        } catch (error) {
          if (error !== 'cancelled' && error !== 'inProgress') showError('administratorRestartError', error);
        } finally {
          button.disabled = false;
        }
      });
      row.append(button);
    }
    document.getElementById('general-controls')!.append(row);
    if (!status.elevated) {
      const hint = document.createElement('small');
      hint.className = 'settings-help';
      hint.dataset.i18n = 'restrictedInput';
      hint.textContent = translate('restrictedInput');
      row.after(hint);
    }
  } catch (error) {
    administratorActionLoaded = false;
    console.error(error);
  }
}

async function loadAutostart(): Promise<void> {
  if (autostartLoaded) return;
  autostartLoaded = true;
  try {
    const row = document.createElement('label');
    row.className = 'settings-row settings-toggle';
    const label = document.createElement('span');
    label.textContent = translate('autostart');
    label.dataset.i18n = 'autostart';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.id = 'autostart';
    input.checked = await getWindowsAutostart();
    input.addEventListener('change', async () => {
      const enabled = input.checked;
      input.disabled = true;
      try {
        input.checked = await setWindowsAutostart(enabled);
      } catch (error) {
        input.checked = !enabled;
        showError('autostartError', error);
      } finally {
        input.disabled = false;
      }
    });
    row.append(label, input);
    document.getElementById('general-controls')!.append(row);
    label.textContent = translate('autostart');
  } catch (error) {
    autostartLoaded = false;
    showError('autostartReadError', error);
  }
}

async function bindAbout(): Promise<void> {
  if (isTauriRuntime) {
    const links = [
      ['official-website', openOfficialWebsite, 'websiteError'],
      ['release-website', openReleasePage, 'releaseError'],
    ] as const;
    for (const [id, open, errorKey] of links) {
      document.getElementById(id)!.addEventListener('click', (event) => {
        event.preventDefault();
        void open().catch((error) => showError(errorKey, error));
      });
    }
  }
  const version = await appVersion;
  document.getElementById('app-version')!.textContent = `v${version}`;
  const sidebarVersion = document.getElementById('sidebar-version');
  if (sidebarVersion) {
    sidebarVersion.textContent = previewRewards ? 'DEV · ALL' : `v${version}`;
    sidebarVersion.hidden = false;
  }
}

function bindSettingsReset(): void {
  // Keep consent, onboarding, position, outfit and account data outside the reset.
  const keys = [
    'scale', 'petScale', 'keyboardScale', 'mouseScale', 'mouseGap', 'opacity',
    'showMouseClickHints', 'showMouseWheelHints', 'showKeyBubbles', 'keyboardHorizontal',
    'positionLocked', 'clickThrough', 'alwaysOnTop', 'cameraPreset', 'keyboardLayout', 'posture',
    'fpsCap', 'theme', 'language', 'soundEnabled', 'keyboardVolume', 'interactionVolume',
    'autoUpdateCheck', 'updateCheckHours',
    'soundProfile', 'powerSaveFullscreen', 'hideOnFullscreen', 'musicHeadphones', 'audioBeat',
    'taeyeonStars', 'cursorEnabled', 'cursorSkinMode', 'cursorPresetId', 'cursorSize',
  ] as const satisfies readonly (keyof PreferencesPatch)[];
  const dialog = document.querySelector<HTMLDialogElement>('#reset-settings-dialog')!;
  const open = document.querySelector<HTMLButtonElement>('#reset-settings')!;
  const cancel = document.querySelector<HTMLButtonElement>('#cancel-reset-settings')!;
  const confirm = document.querySelector<HTMLButtonElement>('#confirm-reset-settings')!;
  renderControls.push(() => {
    open.disabled = !!inFlight || Object.keys(pending).length > 0;
  });
  open.onclick = () => dialog.showModal();
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (confirm.disabled) event.preventDefault(); };
  confirm.onclick = async () => {
    confirm.disabled = cancel.disabled = true;
    const revision = settingsRevision;
    const patch = Object.fromEntries(keys
      .filter(key => saved[key] !== defaults[key] || (key === 'cameraPreset' && saved.customCameraOrbit))
      .map(key => [key, defaults[key]]));
    try {
      if (Object.keys(patch).length) {
        const next = await updatePreferences(patch);
        if (revision === settingsRevision) saved = next;
      }
      restoreLocal({});
      window.dispatchEvent(new Event('taenggeu:option-edit'));
      render();
      dialog.close();
      notifySettings(translate('settingsResetDone'), 'success');
    } catch (error) {
      showError('saveError', error);
    } finally {
      confirm.disabled = cancel.disabled = false;
    }
  };
}

function bindMaintenance(): void {
  document.getElementById('position-row')!.hidden = false;
  const reset = document.querySelector<HTMLButtonElement>('#reset-position')!;
  reset.addEventListener('click', async () => {
    reset.disabled = true;
    try {
      await resetPetPosition();
      notifySettings(translate('positionResetDone'), 'success');
    } catch (error) {
      showError('resetPositionError', error);
    } finally {
      reset.disabled = false;
    }
  });
  void bindUpdates();
}

const updateCheckErrors = new Map([
  ['update.check.busy', 'updateCheckBusy'],
  ['update.check.timeout', 'updateCheckTimeout'],
  ['update.check.network', 'updateCheckNetwork'],
  ['update.check.tls', 'updateCheckTls'],
  ['update.check.metadata', 'updateCheckMetadata'],
  ['update.check.endpoint', 'updateCheckEndpoint'],
  ['update.check.local', 'updateCheckLocal'],
]);

const installErrors = new Map([
  ['update.check.busy', 'updateCheckBusy'],
  ['update.install.manifest', 'updateManifestError'],
  ['update.install.changed', 'updateChanged'],
  ['update.install.manual', 'updateManual'],
  ['update.install.location', 'updateLocation'],
  ['update.install.windowsLocation', 'updateWindowsLocation'],
  ['update.install.privilege', 'updatePrivilege'],
  ['update.install.storage', 'updateStorage'],
  ['update.install.download', 'updateDownloadError'],
  ['update.install.digest', 'updateDigestError'],
  ['update.install.signature', 'updateSignatureError'],
  ['update.install.launch', 'updateLaunchError'],
  ['update.install.locked', 'updateLocked'],
  ['update.install.cancelled', 'updateCancelled'],
  ['update.install.replace', 'updateReplaceError'],
]);

function installFailure(error: unknown): string {
  return (typeof error === 'string' && installErrors.get(error)) || 'updateInstallError';
}

async function bindUpdates(): Promise<void> {
  document.getElementById('update-actions')!.hidden = false;
  const check = document.querySelector<HTMLButtonElement>('#check-update')!;
  const install = document.querySelector<HTMLButtonElement>('#install-update')!;
  const shortcut = document.querySelector<HTMLButtonElement>('#sidebar-update')!;
  const release = document.querySelector<HTMLButtonElement>('#open-release')!;
  const confirm = document.querySelector<HTMLDialogElement>('#confirm-update')!;
  const confirmForm = confirm.querySelector('form')!;
  const confirmTitle = document.getElementById('confirm-update-title')!;
  const confirmAction = confirm.querySelector<HTMLButtonElement>('button[value="proceed"]')!;
  const confirmCancel = confirm.querySelector<HTMLButtonElement>('button[value="cancel"]')!;
  const confirmMessage = document.getElementById('confirm-update-message')!;
  const status = document.getElementById('update-status')!;
  const notes = document.getElementById('update-notes')!;
  const notesLabel = document.getElementById('update-notes-label')!;
  const notesText = document.getElementById('update-notes-text')!;
  const installStages = new Map([
    ['downloading', 'updateDownloading'],
    ['verifying', 'updateVerifying'],
    ['installing', 'updateInstalling'],
    ['restarting', 'updateRestarting'],
  ]);
  let info: UpdateInfo | null = null;
  let statusKey = '';
  let httpStatus = '';
  let checking = false;
  let installing = false;
  let dialog: { mode: 'install' | 'download'; release: UpdateInfo }
    | { mode: 'installed'; notes: NonNullable<ReturnType<typeof pendingInstalledNotes>> }
    | null = null;
  let installedVersion: string | null = null;
  let revision = 0;

  const isMac = () => permissions?.platform === 'macos';
  const installable = () => info?.hasUpdate && info.canInstall === true
    && (isMac() || permissions?.platform === 'windows');

  renderUpdates = () => {
    status.textContent = statusKey
      ? translate(statusKey, { version: info?.latestVersion ?? '', status: httpStatus })
      : '';
    const installLabel = translate('installUpdateAndRestart');
    install.textContent = installLabel;
    check.disabled = checking || installing;
    install.hidden = !installable();
    install.disabled = check.disabled;
    shortcut.hidden = !info?.hasUpdate;
    shortcut.disabled = check.disabled;
    shortcut.textContent = installing ? status.textContent : translate(installable() ? 'updateAndRestart' : 'openReleasePage');
    shortcut.title = info?.hasUpdate ? translate('updateAvailable', { version: info.latestVersion }) : '';
    release.hidden = !info?.hasUpdate;
    release.disabled = check.disabled;
    const activeDialog = dialog;
    if (!activeDialog) return;
    const installed = activeDialog.mode === 'installed';
    const actionLabel = activeDialog.mode === 'install' ? installLabel : translate('openReleasePage');
    confirm.dataset.mode = activeDialog.mode;
    confirmTitle.textContent = installed
      ? `${translate('releaseNotes')} · v${installedVersion}`
      : translate('updateAvailable', { version: activeDialog.release.latestVersion });
    confirmMessage.hidden = activeDialog.mode !== 'install';
    confirmMessage.textContent = activeDialog.mode === 'install'
      ? translate(isMac() ? 'confirmMacUpdate' : 'confirmUpdate', { version: activeDialog.release.latestVersion })
      : '';
    notesLabel.hidden = installed;
    notesText.setAttribute('aria-labelledby', installed ? confirmTitle.id : notesLabel.id);
    const markdown = localizeReleaseNotes(installed ? activeDialog.notes : activeDialog.release, language);
    if (notesText.dataset.language !== language || !confirm.open) {
      renderReleaseNotesMarkdown(notesText, markdown);
      notesText.dataset.language = language;
      notesText.scrollTop = 0;
    }
    notes.hidden = !notesText.hasChildNodes();
    confirmAction.textContent = actionLabel;
    confirmAction.hidden = installed;
    confirmCancel.textContent = translate(installed ? 'dismiss' : 'cancelUpdate');
  };

  const openDialog = () => {
    renderUpdates();
    confirm.showModal();
  };

  const showInstalledNotes = () => {
    if (!installedVersion || dialog || checking || installing) return;
    const installedNotes = pendingInstalledNotes(installedVersion, info);
    if (!installedNotes) return;
    dialog = { mode: 'installed', notes: installedNotes };
    openDialog();
    markInstalledNotesShown(installedVersion);
  };

  const showResult = (result: UpdateInfo) => {
    revision++;
    info = result;
    rememberAvailableRelease(result);
    statusKey = result.hasUpdate ? 'updateAvailable' : 'upToDate';
    renderUpdates();
    showInstalledNotes();
  };

  check.addEventListener('click', async () => {
    if (checking || installing) return;
    revision++;
    checking = true;
    statusKey = 'checking';
    renderUpdates();
    try {
      showResult(await checkForUpdates());
    } catch (error) {
      const code = typeof error === 'string' ? error : '';
      httpStatus = /^update\.check\.http\.([345][0-9]{2})$/.exec(code)?.[1] ?? '';
      statusKey = httpStatus ? 'updateCheckHttp' : updateCheckErrors.get(code) ?? 'updateError';
    } finally {
      checking = false;
      renderUpdates();
      if (statusKey !== 'updateAvailable' && statusKey !== 'upToDate') notifySettings(status.textContent ?? '', 'error');
      showInstalledNotes();
    }
  });
  const confirmAvailable = (mode: 'install' | 'download') => {
    if (checking || installing || dialog || !info?.hasUpdate || (mode === 'install' && !installable())) return;
    dialog = { mode, release: info };
    openDialog();
  };
  release.addEventListener('click', () => confirmAvailable('download'));
  install.addEventListener('click', () => confirmAvailable('install'));
  shortcut.addEventListener('click', () => confirmAvailable(installable() ? 'install' : 'download'));
  const finishConfirmation = async (proceed: boolean) => {
    const confirmed = dialog;
    dialog = null;
    confirm.close();
    if (!confirmed || confirmed.mode === 'installed' || !proceed
      || checking || installing || !info?.hasUpdate || info.latestVersion !== confirmed.release.latestVersion) {
      showInstalledNotes();
      return;
    }
    if (confirmed.mode === 'download') {
      void openReleasePage().catch((error) => showError('releaseError', error));
      showInstalledNotes();
      return;
    }
    if (!installable()) {
      showInstalledNotes();
      return;
    }
    installing = true;
    statusKey = 'updatePreparing';
    renderUpdates();
    try {
      await installAvailableUpdate(confirmed.release.latestVersion);
      statusKey = 'updateRestarting';
    } catch (error) {
      installing = false;
      statusKey = installFailure(error);
    }
    renderUpdates();
    if (!installing) notifySettings(status.textContent ?? '', 'error');
    showInstalledNotes();
  };
  confirmForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void finishConfirmation(event.submitter === confirmAction);
  });
  confirm.addEventListener('cancel', (event) => {
    event.preventDefault();
    void finishConfirmation(false);
  });

  renderUpdates();
  void nativeVersion.then((version) => {
    if (!version) return;
    installedVersion = version;
    observeInstalledVersion(version);
    renderUpdates();
    showInstalledNotes();
  });

  const cacheRevision = revision;
  try {
    await subscribeUpdateProgress(({ stage, message, info: result }) => {
      if (installing) {
        const progressKey = installStages.get(stage);
        if (stage === 'error') {
          statusKey = installFailure(message);
        } else if (progressKey) {
          statusKey = progressKey;
        } else {
          return;
        }
        renderUpdates();
      } else if (!checking && result && (stage === 'available' || stage === 'up-to-date')) {
        showResult(result);
      }
    });
  } catch (error) {
    console.error(error);
  }

  try {
    const cached = await getCachedUpdateInfo();
    if (cached && revision === cacheRevision && !info && !checking) showResult(cached);
  } catch (error) {
    console.error(error);
  }

  const consumeTrayRequest = async () => {
    if (!await invoke<boolean>('take_tray_update_request')) return;
    document.getElementById('tab-systemTab')!.click();
    check.scrollIntoView({ block: 'center' });
    if (checking || installing) return;
    if (!permissions) await refreshPermissions();
    if (dialog?.mode === 'installed') await finishConfirmation(false);
    if (dialog || checking || installing) return;
    if (info?.hasUpdate) confirmAvailable(installable() ? 'install' : 'download');
    else check.click();
  };
  try {
    await listen('taeng-tray-update', () => void consumeTrayRequest().catch(console.error));
    await consumeTrayRequest();
  } catch (error) {
    console.error(error);
  }
}

async function refreshPermissions(): Promise<void> {
  try {
    renderPermissions(await getPermissionStatus());
  } catch (error) {
    showError('permissionsReadError', error);
  }
}

async function bootstrap(): Promise<void> {
  void bindAbout().catch(console.error);
  let onAppearanceVisibility = (_visible: boolean) => {};
  bindTabs((tabId) => onAppearanceVisibility(tabId === 'tab-appearance'));
  let collected = wearAccess([]);
  const passport = bindPassportSettings((key) => translate(key), () => collected);
  renderControls.push(passport.render);
  bindPortablePreferences(key=>translate(key));
  if (isTauriRuntime) {
    renderControls.push(bindUsageSettings(key => translate(key), () => saved, async preset => {
      const [, ids, member] = await readRewards();
      if (lockedPresetPart(preset, wearAccess(ids, member), isTauriRuntime)) throw new Error('Reward is no longer available');
      const revision = settingsRevision;
      const next = await applyBuiltinPreset(preset);
      if (revision === settingsRevision) saved = next;
      render();
    }), bindBackupSettings((key) => translate(key)));
  } else if (import.meta.env.DEV && new URLSearchParams(location.search).has('rewardDemo')) {
    const { demoUsage } = await import('./rewardDemo');
    renderControls.push(bindUsageSettings(key => translate(key), () => saved, async preset => {
      saved = { ...saved, activePreset: preset.presetId, bodyVariant: preset.bodyVariant, slots: withSkinBody(saved.slots, preset), tints: {} };
      render();
    }, demoUsage));
    requestAnimationFrame(() => document.getElementById('my-achievements')!.scrollIntoView());
  }
  addRange('scale', 40, 160, 'appearance-controls');
  addRange('petScale', 65, 145);
  addRange('keyboardScale', 65, 145);
  addRange('mouseScale', 65, 145);
  addRange('mouseGap', 50, 175);
  addRange('opacity', 30, 100, 'appearance-controls');

  addSelect('general-controls', 'language', [
    ['system', 'followSystem'],
    ...LANGUAGES.map((locale) => [locale, LANGUAGE_NAMES[locale], true] as const),
  ]);
  addSelect('general-controls', 'theme', [['system', 'followSystem'], ['light', 'light'], ['dark', 'dark']]);
  const cameraSelector = createCameraSelector({
    labelKey: 'cameraPreset',
    onChange: (preset) => change('cameraPreset', preset),
  });
  const cameraRow = document.createElement('details');
  cameraRow.className = 'settings-row settings-camera-row';
  const summary = document.createElement('summary');
  summary.append(cameraSelector.element.querySelector('.cam-selector-head')!);
  cameraRow.append(summary, cameraSelector.element);
  document.getElementById('appearance-controls')!.append(cameraRow);
  renderControls.push((settings) => {
    cameraSelector.setTranslator(translate);
    cameraSelector.setValue(settings.cameraPreset);
  });
  addSelect('appearance-controls', 'posture', [['standing', 'standing'], ['sitting', 'sitting'], ['auto', 'auto']]);
  addSelect('layout-controls', 'keyboardLayout', [['65', 'layout65'], ['75', 'layout75'], ['108', 'layout108']]);
  addToggle('layout-controls', 'keyboardHorizontal', 'keyboardHorizontal', 'keyboardHorizontalHint');

  let accessRevision = 0;
  const syncCollection = async () => {
    if (!isTauriRuntime) return;
    const revision = ++accessRevision;
    try {
      const [, ids, member] = await readRewards();
      if (revision !== accessRevision) return;
      collected = wearAccess(ids, member);
      render();
    } catch (error) {
      console.error(error);
    }
  };

  const skin = document.querySelector<HTMLSelectElement>('#skin-preset')!;
  const skinOptions = BUILTIN_PRESETS.map((preset) => {
    const option = new Option('', preset.presetId);
    skin.add(option);
    return [preset, option] as const;
  });
  renderControls.push((settings) => {
    for (const [preset, option] of skinOptions) {
      const locked = Boolean(lockedPresetPart(preset, collected, isTauriRuntime));
      option.text = translate(locked ? 'skinLocked' : preset.presetId);
      option.disabled = locked;
      option.hidden = locked && settings.activePreset !== preset.presetId;
    }
  });
  const applySkinPreset = async (preset: (typeof BUILTIN_PRESETS)[number]) => {
    if (!preset || lockedPresetPart(preset, collected, isTauriRuntime)) return;
    skin.disabled = true;
    skinPreview.setBusy(true);
    // Optimistically update the live preview before IPC completes
    skinPreview.update({
      ...saved,
      ...inFlight,
      ...pending,
      ...presetAppearance(saved, preset),
    });
    const revision = settingsRevision;
    try {
      const next = await applyBuiltinPreset(preset);
      if (revision === settingsRevision) saved = next;
    } catch (error) {
      showError('skinError', error);
    } finally {
      skin.disabled = false;
      skinPreview.setBusy(false);
      render();
    }
  };
  renderControls.push(bindMyTaenggeu(key => translate(key), () => collected, applySkinPreset, async run => {
    const revision = settingsRevision;
    try {
      const next = await run();
      if (revision === settingsRevision) saved = next;
    } catch (error) {
      showError('skinError', error);
    } finally {
      render();
    }
  }));
  const skinPreview = createSkinPreview({
    previewHost: document.getElementById('skin-preview-host')!,
    cardsHost: document.getElementById('skin-cards-host')!,
    selectElement: skin,
    onSelectPreset: applySkinPreset,
    onChangePosture: (posture) => change('posture', posture),
  });
  window.addEventListener('pagehide', event => {
    if (!event.persisted) skinPreview.dispose();
  });
  onAppearanceVisibility = (visible) => skinPreview.setVisible(visible);
  renderControls.push((settings) => {
    skin.value = BUILTIN_PRESETS.some(({ presetId }) => presetId === settings.activePreset)
      ? settings.activePreset : '';
    skinPreview.setTranslator(translate);
    skinPreview.update(settings);
  });
  skin.addEventListener('change', () => {
    const preset = BUILTIN_PRESETS.find(({ presetId }) => presetId === skin.value);
    if (preset) void applySkinPreset(preset);
  });
  if (isTauriRuntime) {
    void listen('wear-access-changed', () => void syncCollection());
    window.addEventListener('taenggeu:collection-changed', () => void syncCollection());
    window.addEventListener('focus', () => void syncCollection());
    void syncCollection();
  }

  document.getElementById('replay-welcome')!.onclick = () => {
    // A completed tour replays on the settings transition. Send only one trigger.
    if (saved.onboardingCompleted) change('onboardingCompleted', false);
    else localStorage.setItem('taenggeu.replayWelcome', String(Date.now()));
  };

  bindSettingsReset();
  addToggle('update-panel', 'autoUpdateCheck', 'autoUpdateCheck', 'autoUpdateHint');
  addSelect('update-panel', 'updateCheckHours', [
    [0, 'updateAtStartup'], [1, 'updateHourly'], [6, 'updateSixHours'], [24, 'updateDaily'],
  ]);
  const frequency = document.querySelector<HTMLSelectElement>('#updateCheckHours')!;
  renderControls.push(settings => { frequency.disabled = !settings.autoUpdateCheck; });
  if (windowsRendering) renderControls.push(bindRenderSettings(key => translate(key)));
  if (isTauriRuntime) {
    bindMaintenance();
    if (CURSOR_AVAILABLE) bindCursorControls();
    document.getElementById('skin-directory-details')!.hidden = false;
    renderControls.push(bindSkinDirectory(document.getElementById('skin-advanced-directory')!, translate, showError));
    addToggle('display-controls', 'alwaysOnTop', 'alwaysOnTop', 'alwaysOnTopHint');
    addToggle('display-controls', 'positionLocked', 'lockPosition', 'lockPositionHint');
    addToggle('display-controls', 'clickThrough', 'clickThrough', 'clickThroughHint');
    addToggle(windowsRendering ? 'render-controls' : 'system-advanced-controls', 'powerSaveFullscreen', 'powerSaveFullscreen', 'powerSaveFullscreenHint');
    addToggle('system-advanced-controls', 'hideOnFullscreen', 'hideOnFullscreen', 'hideOnFullscreenHint');
    addToggle('privacy-controls', 'globalInputEnabled', 'globalInputEnabled', 'globalInputEnabledHint');
    addToggle('privacy-controls', 'privacyPasswordGuard', 'privacyPasswordGuard', 'privacyPasswordGuardHint');
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-permission]')) {
      button.addEventListener('click', async () => {
        try {
          button.disabled = true;
          renderPermissions(await requestInputPermission(button.dataset.permission!));
        } catch (error) {
          showError('permissionOpenError', error);
        } finally {
          button.disabled = false;
        }
      });
    }
    window.addEventListener('focus', () => void refreshPermissions());
    void refreshPermissions();
  } else {
    document.getElementById('privacy-controls')!.parentElement!.hidden = true;
  }
  addSelect(windowsRendering ? 'render-controls' : 'display-controls', 'fpsCap', [[30, '30 FPS', true], [60, '60 FPS', true]]);
  addToggle('feedback-controls', 'showMouseClickHints', 'showMouseClickHints', 'showMouseClickHintsHint');
  addToggle('feedback-controls', 'showMouseWheelHints', 'showMouseWheelHints', 'showMouseWheelHintsHint');
  addToggle('feedback-controls', 'showKeyBubbles', 'showKeyBubbles', 'showKeyBubblesHint');
  const notice = document.createElement('label');
  notice.className = 'settings-row settings-toggle';
  notice.innerHTML = '<span data-i18n="albumNotice"></span><input type="checkbox" role="switch">';
  const toggle = notice.querySelector('input')!;
  const syncNotice = () => { toggle.checked = effectOn('albumNotice'); };
  syncNotice();
  window.addEventListener('taenggeu:preferences-restored', syncNotice);
  toggle.onchange = () => {
    localStorage.setItem('taenggeu.albumNotice', toggle.checked ? 'on' : 'off');
    window.dispatchEvent(new Event('taenggeu:option-edit'));
  };
  document.getElementById('feedback-controls')!.append(notice);
  addToggle('sound-controls', 'soundEnabled', 'sound', 'soundEnabledHint');
  addSelect('sound-controls', 'soundProfile', [['cream', 'creamSound'], ['walnut', 'walnutSound'], ['thock', 'thockSound']]);
  addRange('keyboardVolume', 0, 100, 'sound-controls');
  addRange('interactionVolume', 0, 100, 'sound-controls');
  const sample = document.createElement('div');
  sample.className = 'settings-row sound-samples';
  sample.innerHTML = '<span data-i18n="testSound"></span><button type="button" data-i18n="tryKey"></button><button type="button" data-i18n="tryPet"></button>';
  let preview: SoundFx | undefined;
  sample.querySelectorAll('button').forEach((button, index) => {
    button.onclick = () => {
      preview ??= new SoundFx(true);
      preview.configure({ ...saved, ...inFlight, ...pending });
      preview.setEnabled(true);
      preview.play(index ? 'pet' : 'key');
    };
  });
  window.addEventListener('pagehide', () => { preview?.dispose(); preview = undefined; });
  document.getElementById('sound-controls')!.append(sample);
  const soundDetails = document.querySelectorAll<HTMLElement>('#sound-controls > :not(:first-child)');
  renderControls.push(settings => {
    for (const row of soundDetails) row.hidden = !settings.soundEnabled;
  });
  if (isTauriRuntime) {
    document.getElementById('music-experimental-section')!.hidden = false;
    addToggle('experimental-controls', 'musicHeadphones', 'musicHeadphones', 'musicHeadphonesHint');
    addToggle('experimental-controls', 'audioBeat', 'audioBeat', 'audioBeatHint');
    const status = document.createElement('small');
    status.setAttribute('role', 'status');
    document.getElementById('audioBeat-hint')!.after(status);
    let current = 'idle';
    renderControls.push(settings => {
      status.hidden = !settings.audioBeat || current === 'idle';
      status.textContent = status.hidden ? '' : translate(`beat_${current}`);
    });
    void listen<string>('taeng-beat-status', ({ payload }) => {
      current = payload;
      render();
    }).then(async () => {
      const initial = await invoke<string>('audio_beat_status');
      if (current === 'idle') current = initial;
      render();
    }).catch(console.error);
  }

  bindSettingsSearch();
  bindSettingsWinter();
  translatePage();
  window.addEventListener('languagechange', render);
  await subscribeRuntimeEvents({
    onSettings: (settings) => {
      settingsRevision++;
      saved = settings;
      render();
    },
    onPermissionStatus: renderPermissions,
  });
  const revision = settingsRevision;
  const settings = await getSettings();
  if (revision === settingsRevision) saved = settings;
  render();
  controls.removeAttribute('inert');

  function navigate() {
    let target = location.hash.slice(1);
    const raw = isTauriRuntime && localStorage.getItem(settingsDestination);
    if (raw) {
      localStorage.removeItem(settingsDestination);
      const request = JSON.parse(raw);
      if (Date.now() - request.at > 30000) return;
      target = request.target;
    }
    if (passport.navigate(target)) return;
    if (['my', 'myTaenggeu', 'panel-myTaenggeu', 'tab-myTaenggeu', 'my-achievements'].includes(target)) {
      document.getElementById('tab-myTaenggeu')!.click();
      const section = document.getElementById(target);
      if (section?.matches('.settings-section:not([hidden])')) section.scrollIntoView({ block: 'start' });
      else window.scrollTo(0, 0);
    } else if (['usage', 'usage-section', 'usage-enabled', 'usage-clear', 'system/usage'].includes(target)) {
      document.getElementById('tab-usage')!.click();
      document.getElementById('usage-section')!.scrollIntoView({ block: 'start' });
    } else if (target === 'appearance') {
      document.getElementById('tab-appearance')!.click();
      document.getElementById('skin-cards-host')!.scrollIntoView({ block: 'nearest' });
    } else if (target === 'focus') {
      document.getElementById('tab-interaction')!.click();
      const panel = document.getElementById('focus-settings')!;
      panel.querySelector<HTMLInputElement>('input[type="number"]')!.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'center' });
    } else if (target === 'music' && isTauriRuntime) {
      document.getElementById('tab-interaction')!.click();
      document.getElementById('musicHeadphones')!.focus({ preventScroll: true });
      document.getElementById('music-experimental-section')!.scrollIntoView({ block: 'center' });
    }
  }
  window.addEventListener('storage', event => {
    if (event.key === settingsDestination) navigate();
    if (event.key === 'taenggeu.collectionChanged') void syncCollection();
  });
  window.addEventListener('hashchange', navigate);
  navigate();
}

void bootstrap().catch((error) => showError('settingsReadError', error));
