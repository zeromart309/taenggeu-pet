import '../settings.css';
import { getVersion } from '@tauri-apps/api/app';
import { version as buildVersion } from '../../package.json';
import { applyTranslations, LANGUAGE_NAMES, LANGUAGES, resolveLanguage } from '../i18n';
import { createDesktopTranslator } from '../i18n/desktop';
import {
  applyBuiltinPreset,
  checkForUpdates,
  defaultSettings,
  exportMacosCape,
  restoreSystemCursors,
  getCachedUpdateInfo,
  getPermissionStatus,
  getSettings,
  getWindowsAutostart,
  installAvailableUpdate,
  isTauriRuntime,
  openOfficialWebsite,
  openReleasePage,
  requestInputPermission,
  resetPetPosition,
  setWindowsAutostart,
  subscribeRuntimeEvents,
  subscribeUpdateProgress,
  updatePreferences,
  type PreferencesPatch,
  type UpdateInfo,
} from '../platform/bridge';
import type { AppSettings, PermissionStatus } from '../state/types';
import { bakeCursorPack, CURSOR_FRAME_MS, CURSOR_ROLES, drawCursorPreviewCanvas, type CursorRole } from '../cursor/baker';
import { BUILTIN_CURSOR_PRESETS } from '../cursor/catalog';
import { BUILTIN_PRESETS } from '../workshop/catalog';

type SettingKey = keyof PreferencesPatch;
type ScaleKey = 'scale' | 'petScale' | 'keyboardScale' | 'mouseScale' | 'opacity';
type ToggleKey = 'clickThrough' | 'alwaysOnTop' | 'soundEnabled' | 'globalInputEnabled'
  | 'privacyPasswordGuard' | 'powerSaveFullscreen' | 'cursorEnabled' | 'cursorRestoreOnQuit' | 'cursorKeepTextBeam';

const defaults = defaultSettings();
const appVersion = isTauriRuntime ? getVersion().catch((error) => {
  console.error(error);
  return buildVersion;
}) : Promise.resolve(buildVersion);
const controls = document.getElementById('settings-controls')!;
const errorMessage = document.getElementById('settings-error')!;
const renderControls: Array<(settings: AppSettings) => void> = [];
let saved = defaults;
let pending: PreferencesPatch = {};
let inFlight: PreferencesPatch | null = null;
let settingsRevision = 0;
let language = resolveLanguage(defaults.language);
let translate = createDesktopTranslator(language);
let errorKey = '';
let permissions: PermissionStatus | undefined;
let renderUpdates = () => {};

function bindTabs(): void {
  const tabs = [...controls.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const select = (selected: HTMLButtonElement) => {
    for (const tab of tabs) {
      const active = tab === selected;
      tab.tabIndex = active ? 0 : -1;
      tab.setAttribute('aria-selected', String(active));
      document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = !active;
    }
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      const next = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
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
  applyTranslations(document, translate);
  if (errorKey) errorMessage.textContent = translate(errorKey);
  if (permissions) translatePermissionStatus(permissions);
  renderUpdates();
}

function showError(key: string, error: unknown): void {
  console.error(error);
  errorKey = key;
  errorMessage.textContent = translate(key);
  errorMessage.hidden = false;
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
  errorMessage.hidden = true;
  pending[key] = value;
  render();
  void savePending();
}

function addRange(key: ScaleKey, min: number, max: number): void {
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
    value.textContent = `${percent}%`;
    input.setAttribute('aria-valuetext', `${percent}%`);
  });
  row.append(label, value, input, reset);
  document.getElementById('size-controls')!.append(row);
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
  renderControls.push((settings) => { select.value = String(settings[key]); });
  row.append(label, select);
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
  const panel = document.createElement('div');
  panel.id = 'cursor-controls';
  panel.className = 'settings-panel';
  const section = document.createElement('section');
  section.className = 'settings-section';
  const title = document.createElement('h2');
  title.id = 'section-cursor';
  title.dataset.i18n = 'cursorEnabled';
  section.setAttribute('aria-labelledby', title.id);
  section.hidden = true;
  section.append(title, panel);
  document.getElementById('appearance-controls')!.parentElement!.after(section);
  addToggle(panel.id, 'cursorEnabled', 'cursorEnabled', 'cursorEnabledHint');
  addSelect(panel.id, 'cursorSkinMode', [['follow-pet', 'cursorFollowPet'], ['preset', 'cursorPreset']]);
  addSelect(panel.id, 'cursorPresetId', BUILTIN_CURSOR_PRESETS.map(({ id, i18nKey }) => [id, i18nKey]));
  addSelect(panel.id, 'cursorSize', [24, 32, 40, 48, 56, 64].map((size) => [size, `${size} px`, true]));
  addToggle(panel.id, 'cursorKeepTextBeam', 'cursorKeepTextBeam', 'cursorKeepTextBeamHint');
  addToggle(panel.id, 'cursorRestoreOnQuit', 'cursorRestoreOnQuit', 'cursorRestoreOnQuitHint');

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
  panel.append(previewRow);
  let previewSettings = saved;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let previewStart = performance.now();
  let previewTimer: number | undefined;
  const renderPreview = () => {
    if (section.hidden || document.hidden) return;
    const role = roleSelect.value as CursorRole;
    drawCursorPreviewCanvas(preview, previewSettings, role, reducedMotion.matches ? 0 : performance.now() - previewStart);
  };
  roleSelect.addEventListener('change', () => {
    previewStart = performance.now();
    renderPreview();
  });
  new IntersectionObserver(([entry]) => {
    clearInterval(previewTimer);
    if (!entry.isIntersecting) return;
    renderPreview();
    previewTimer = window.setInterval(() => {
      if (!reducedMotion.matches) renderPreview();
    }, CURSOR_FRAME_MS);
  }).observe(preview);
  reducedMotion.addEventListener('change', renderPreview);
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.dataset.i18n = 'cursorRestore';
  const cape = document.createElement('button');
  cape.type = 'button';
  cape.dataset.i18n = 'cursorExportCape';
  const actions = document.createElement('div');
  actions.className = 'settings-row cursor-actions';
  actions.append(preview, reset, cape);
  panel.append(actions);

  const run = (button: HTMLButtonElement, action: () => Promise<void>) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      errorMessage.hidden = true;
      try {
        await action();
      } catch (error) {
        showError('cursorError', error);
      } finally {
        button.disabled = false;
      }
    });
  };
  run(reset, restoreSystemCursors);
  const exportStatus = document.createElement('p');
  exportStatus.className = 'cursor-export-status';
  exportStatus.setAttribute('role', 'status');
  exportStatus.hidden = true;
  panel.append(exportStatus);
  let exportedFilename: string | undefined;
  run(cape, async () => {
    exportStatus.hidden = true;
    exportedFilename = undefined;
    exportedFilename = await exportMacosCape(await bakeCursorPack(saved, 'cape'));
    render();
  });
  renderControls.push((settings) => {
    const platform = permissions?.platform;
    section.hidden = platform !== 'windows' && platform !== 'macos';
    exportStatus.hidden = !exportedFilename;
    if (exportedFilename) exportStatus.textContent = translate('cursorExportedCape', { filename: exportedFilename });
    cape.hidden = platform !== 'macos';
    document.getElementById('cursorRestoreOnQuit')!.closest('label')!.hidden = platform !== 'windows';
    (document.getElementById('cursorPresetId') as HTMLSelectElement).disabled = settings.cursorSkinMode !== 'preset';
    previewSettings = settings;
    renderPreview();
  });
}

function renderPermissions(status: PermissionStatus): void {
  permissions = status;
  document.getElementById('permissions-section')!.hidden = status.platform !== 'macos';
  if (status.platform === 'windows') void loadAutostart();
  render();
  translatePermissionStatus(status);
  renderUpdates();
}

function translatePermissionStatus(status: PermissionStatus): void {
  const permissions = [
    ['input-monitoring-status', status.inputMonitoring],
    ['accessibility-status', status.accessibility],
  ] as const;
  for (const [id, granted] of permissions) {
    document.getElementById(id)!.textContent = translate(granted ? 'granted' : 'notGranted');
  }
}

let autostartLoaded = false;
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
}

function bindMaintenance(): void {
  document.getElementById('maintenance-section')!.hidden = false;
  const reset = document.querySelector<HTMLButtonElement>('#reset-position')!;
  reset.addEventListener('click', async () => {
    reset.disabled = true;
    try {
      await resetPetPosition();
    } catch (error) {
      showError('resetPositionError', error);
    } finally {
      reset.disabled = false;
    }
  });
  void bindUpdates();
}

async function bindUpdates(): Promise<void> {
  const check = document.querySelector<HTMLButtonElement>('#check-update')!;
  const install = document.querySelector<HTMLButtonElement>('#install-update')!;
  const release = document.querySelector<HTMLButtonElement>('#open-release')!;
  const confirm = document.querySelector<HTMLDialogElement>('#confirm-update')!;
  const confirmTitle = document.getElementById('confirm-update-title')!;
  const confirmInstall = confirm.querySelector<HTMLButtonElement>('button[value="install"]')!;
  const confirmMessage = document.getElementById('confirm-update-message')!;
  const current = document.getElementById('update-current')!;
  const latest = document.getElementById('update-latest')!;
  const status = document.getElementById('update-status')!;
  const notes = document.getElementById('update-notes')!;
  const notesText = document.getElementById('update-notes-text')!;
  const installStages = new Map([
    ['downloading', 'updateDownloading'],
    ['verifying', 'updateVerifying'],
    ['installing', 'updateInstalling'],
    ['restarting', 'updateRestarting'],
  ]);
  let info: UpdateInfo | null = null;
  let currentVersion = buildVersion;
  let statusKey = 'updateUnchecked';
  let checking = false;
  let installing = false;
  let confirmedVersion = '';
  let revision = 0;

  const isMac = () => permissions?.platform === 'macos';
  const installable = () => info?.hasUpdate && info.canInstall === true
    && (isMac() || permissions?.platform === 'windows');

  renderUpdates = () => {
    current.textContent = `v${info?.currentVersion ?? currentVersion}`;
    latest.textContent = info ? `v${info.latestVersion}` : '—';
    status.textContent = translate(statusKey, { version: info?.latestVersion ?? '' });
    const preferredNotes = language === 'zh-CN' ? info?.notesZh : info?.notesEn;
    const fallbackNotes = language === 'zh-CN' ? info?.notesEn : info?.notesZh;
    notesText.textContent = preferredNotes?.trim() || fallbackNotes?.trim() || info?.notesSummary?.trim() || '';
    notes.hidden = !notesText.textContent;
    const installLabel = translate(isMac() ? 'installUpdateAndRestart' : 'installUpdate');
    install.textContent = installLabel;
    confirmTitle.textContent = installLabel;
    confirmInstall.textContent = installLabel;
    check.disabled = checking || installing;
    install.hidden = !installable();
    install.disabled = check.disabled;
    release.hidden = !info?.hasUpdate;
    confirmMessage.textContent = translate(isMac() ? 'confirmMacUpdate' : 'confirmUpdate', {
      version: confirmedVersion,
    });
  };

  const showResult = (result: UpdateInfo) => {
    revision++;
    info = result;
    statusKey = result.hasUpdate ? 'updateAvailable' : 'upToDate';
    renderUpdates();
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
      statusKey = 'updateError';
      console.error(error);
    } finally {
      checking = false;
      renderUpdates();
    }
  });
  release.addEventListener('click', () => {
    void openReleasePage().catch((error) => showError('releaseError', error));
  });
  install.addEventListener('click', () => {
    if (checking || installing || confirm.open || !installable() || !info) return;
    confirmedVersion = info.latestVersion;
    confirm.returnValue = '';
    renderUpdates();
    confirm.showModal();
  });
  confirm.addEventListener('close', async () => {
    if (confirm.returnValue !== 'install' || checking || installing
      || !installable() || info?.latestVersion !== confirmedVersion) return;
    installing = true;
    statusKey = 'updatePreparing';
    renderUpdates();
    try {
      await installAvailableUpdate(confirmedVersion);
      statusKey = isMac() ? 'updateRestarting' : 'updateInstalling';
    } catch (error) {
      console.error(error);
      installing = false;
      statusKey = 'updateInstallError';
    }
    renderUpdates();
  });

  renderUpdates();
  void appVersion.then((version) => {
    currentVersion = version;
    renderUpdates();
  });

  const cacheRevision = revision;
  try {
    await subscribeUpdateProgress(({ stage, message, info: result }) => {
      if (installing) {
        const progressKey = installStages.get(stage);
        if (stage === 'error') {
          console.error(message);
          statusKey = 'updateInstallError';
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
  bindTabs();
  addRange('scale', 40, 160);
  addRange('petScale', 65, 145);
  addRange('keyboardScale', 65, 145);
  addRange('mouseScale', 65, 145);
  addRange('opacity', 30, 100);

  addSelect('general-controls', 'language', [
    ['system', 'followSystem'],
    ...LANGUAGES.map((locale) => [locale, LANGUAGE_NAMES[locale], true] as const),
  ]);
  addSelect('appearance-controls', 'theme', [['system', 'followSystem'], ['light', 'light'], ['dark', 'dark']]);
  addSelect('display-controls', 'renderMode', [['2.5d', 'renderLite'], ['3d', 'render3d']]);
  addSelect('appearance-controls', 'cameraPreset', [
    ['classic-desk', 'classicDesk'], ['front-closeup', 'frontCloseup'],
    ['top-down', 'topDown'], ['corner-peek', 'cornerPeek'],
  ]);
  addSelect('appearance-controls', 'posture', [['standing', 'standing'], ['sitting', 'sitting'], ['auto', 'auto']]);
  addSelect('privacy-controls', 'keyboardLayout', [['65', 'layout65'], ['75', 'layout75'], ['108', 'layout108']]);
  addSelect('display-controls', 'fpsCap', [[30, '30 FPS', true], [60, '60 FPS', true]]);

  const skin = document.querySelector<HTMLSelectElement>('#skin-preset')!;
  for (const preset of BUILTIN_PRESETS) {
    const option = new Option('', preset.presetId);
    option.dataset.i18n = preset.presetId;
    skin.add(option);
  }
  renderControls.push((settings) => {
    skin.value = BUILTIN_PRESETS.some(({ presetId }) => presetId === settings.activePreset)
      ? settings.activePreset : '';
  });
  skin.addEventListener('change', async () => {
    const preset = BUILTIN_PRESETS.find(({ presetId }) => presetId === skin.value);
    if (!preset) return;
    skin.disabled = true;
    errorMessage.hidden = true;
    const revision = settingsRevision;
    try {
      const next = await applyBuiltinPreset(preset);
      if (revision === settingsRevision) saved = next;
    } catch (error) {
      showError('skinError', error);
    } finally {
      skin.disabled = false;
      render();
    }
  });

  if (isTauriRuntime) {
    bindMaintenance();
    bindCursorControls();
    addToggle('general-controls', 'alwaysOnTop', 'alwaysOnTop', 'alwaysOnTopHint');
    addToggle('privacy-controls', 'clickThrough', 'clickThrough', 'clickThroughHint');
    addToggle('display-controls', 'powerSaveFullscreen', 'powerSaveFullscreen', 'powerSaveFullscreenHint');
    addToggle('privacy-controls', 'globalInputEnabled', 'globalInputEnabled', 'globalInputEnabledHint');
    addToggle('privacy-controls', 'privacyPasswordGuard', 'privacyPasswordGuard', 'privacyPasswordGuardHint');
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-permission]')) {
      button.addEventListener('click', async () => {
        try {
          renderPermissions(await requestInputPermission(button.dataset.permission!));
        } catch (error) {
          showError('permissionOpenError', error);
        }
      });
    }
    window.addEventListener('focus', () => void refreshPermissions());
    void refreshPermissions();
  } else {
    document.getElementById('interaction-help')!.dataset.i18n = 'previewInteractionHelp';
  }
  addToggle('sound-controls', 'soundEnabled', 'sound', 'soundEnabledHint');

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
}

void bootstrap().catch((error) => showError('settingsReadError', error));
