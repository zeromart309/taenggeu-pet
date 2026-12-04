import '../settings.css';
import {
  applyBuiltinPreset,
  checkForUpdates,
  defaultSettings,
  getPermissionStatus,
  getSettings,
  getWindowsAutostart,
  isTauriRuntime,
  openReleasePage,
  requestInputPermission,
  resetPetPosition,
  setWindowsAutostart,
  subscribeRuntimeEvents,
  updatePreferences,
  type PreferencesPatch,
} from '../platform/bridge';
import type { AppSettings, PermissionStatus } from '../state/types';
import { BUILTIN_PRESETS } from '../workshop/catalog';

type SettingKey = keyof PreferencesPatch;
type ScaleKey = 'scale' | 'petScale' | 'keyboardScale' | 'mouseScale' | 'opacity';
type ToggleKey = 'clickThrough' | 'alwaysOnTop' | 'soundEnabled' | 'globalInputEnabled'
  | 'privacyPasswordGuard' | 'powerSaveFullscreen';

const defaults = defaultSettings();
const controls = document.getElementById('settings-controls')!;
const errorMessage = document.getElementById('settings-error')!;
const renderControls: Array<(settings: AppSettings) => void> = [];
let saved = defaults;
let pending: PreferencesPatch = {};
let inFlight: PreferencesPatch | null = null;
let settingsRevision = 0;

function render(): void {
  const settings = { ...saved, ...inFlight, ...pending };
  document.documentElement.dataset.theme = settings.theme;
  for (const update of renderControls) update(settings);
}

function showError(message: string, error: unknown): void {
  console.error(error);
  errorMessage.textContent = message;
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
    showError('修改未保存，请重试。', error);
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

function addRange(key: ScaleKey, name: string, min: number, max: number): void {
  const row = document.createElement('div');
  row.className = 'settings-row settings-range';
  const label = document.createElement('label');
  label.htmlFor = key;
  label.textContent = name;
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
  reset.textContent = '重置';
  reset.setAttribute('aria-label', `重置${name}`);
  input.addEventListener('input', () => change(key, input.valueAsNumber / 100));
  reset.addEventListener('click', () => change(key, defaults[key]));
  renderControls.push((settings) => {
    const percent = Math.round(settings[key] * 100);
    input.value = String(percent);
    value.textContent = `${percent}%`;
    input.setAttribute('aria-valuetext', `${percent}%`);
  });
  row.append(label, value, input, reset);
  document.getElementById('size-controls')!.append(row);
}

function addSelect<K extends SettingKey>(
  key: K, name: string, options: Array<[AppSettings[K], string]>,
): void {
  const row = document.createElement('div');
  row.className = 'settings-row';
  const label = document.createElement('label');
  label.htmlFor = key;
  label.textContent = name;
  const select = document.createElement('select');
  select.id = key;
  for (const [value, text] of options) select.add(new Option(text, String(value)));
  select.addEventListener('change', () => {
    const value = options[select.selectedIndex]?.[0];
    if (value !== undefined) change(key, value);
  });
  renderControls.push((settings) => { select.value = String(settings[key]); });
  row.append(label, select);
  document.getElementById('appearance-controls')!.append(row);
}

function addToggle(panel: string, key: ToggleKey, name: string, description: string): void {
  const row = document.createElement('label');
  row.className = 'settings-row settings-toggle';
  const copy = document.createElement('span');
  const title = document.createElement('span');
  const hint = document.createElement('small');
  hint.id = `${key}-hint`;
  hint.textContent = description;
  title.id = `${key}-label`;
  title.textContent = name;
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
  const target = document.getElementById(panel)!;
  target.insertBefore(row, target.querySelector('.settings-permissions'));
}

function renderPermissions(status: PermissionStatus): void {
  document.getElementById('permission-actions')!.hidden = status.platform !== 'macos';
  if (status.platform === 'windows') void loadAutostart();
  const permissions = [
    ['input-monitoring-status', status.inputMonitoring],
    ['accessibility-status', status.accessibility],
  ] as const;
  for (const [id, granted] of permissions) {
    document.getElementById(id)!.textContent = granted ? '已授权' : '未授权';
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
    label.textContent = '开机启动';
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
        showError('无法修改开机启动，请重试。', error);
      } finally {
        input.disabled = false;
      }
    });
    row.append(label, input);
    document.getElementById('maintenance-controls')!.prepend(row);
  } catch (error) {
    autostartLoaded = false;
    showError('无法读取开机启动状态。', error);
  }
}

function bindMaintenance(): void {
  document.getElementById('maintenance-section')!.hidden = false;
  const reset = document.querySelector<HTMLButtonElement>('#reset-position')!;
  const check = document.querySelector<HTMLButtonElement>('#check-update')!;
  const release = document.querySelector<HTMLButtonElement>('#open-release')!;
  const status = document.getElementById('update-status')!;
  reset.addEventListener('click', async () => {
    reset.disabled = true;
    try {
      await resetPetPosition();
    } catch (error) {
      showError('无法重置位置，请重试。', error);
    } finally {
      reset.disabled = false;
    }
  });
  check.addEventListener('click', async () => {
    check.disabled = true;
    release.hidden = true;
    status.textContent = '正在检查…';
    try {
      const update = await checkForUpdates();
      status.textContent = update.hasUpdate
        ? `发现 v${update.latestVersion}` : `当前已是最新版本 v${update.currentVersion}`;
      release.hidden = !update.hasUpdate;
    } catch (error) {
      status.textContent = '无法检查更新，请稍后重试。';
      console.error(error);
    } finally {
      check.disabled = false;
    }
  });
  release.addEventListener('click', () => {
    void openReleasePage().catch((error) => showError('无法打开下载页，请重试。', error));
  });
}

async function refreshPermissions(): Promise<void> {
  try {
    renderPermissions(await getPermissionStatus());
  } catch (error) {
    showError('无法读取输入权限，请重新打开设置。', error);
  }
}

async function bootstrap(): Promise<void> {
  addRange('petScale', '泰蛋大小', 65, 145);
  addRange('keyboardScale', '键盘大小', 65, 145);
  addRange('mouseScale', '鼠标大小', 65, 145);
  addRange('scale', '窗口整体大小', 40, 160);
  addRange('opacity', '不透明度', 30, 100);

  addSelect('theme', '界面主题', [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']]);
  addSelect('renderMode', '渲染模式', [['2.5d', '2.5D 轻量'], ['3d', '3D 立体']]);
  addSelect('cameraPreset', '视角', [
    ['classic-desk', '经典桌面'], ['front-closeup', '正面特写'],
    ['top-down', '俯视'], ['corner-peek', '侧角'],
  ]);
  addSelect('posture', '姿态', [['standing', '站姿'], ['sitting', '坐姿'], ['auto', '自动']]);
  addSelect('keyboardLayout', '键盘布局', [['65', '65% 紧凑'], ['75', '75% 实用'], ['108', '108 全尺寸']]);
  addSelect('fpsCap', '帧率上限', [[30, '30 FPS'], [60, '60 FPS']]);

  const skin = document.querySelector<HTMLSelectElement>('#skin-preset')!;
  for (const preset of BUILTIN_PRESETS) skin.add(new Option(preset.name, preset.presetId));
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
      showError('无法切换皮肤，请重试。', error);
    } finally {
      skin.disabled = false;
      render();
    }
  });

  if (isTauriRuntime) {
    bindMaintenance();
    addToggle('window-controls', 'alwaysOnTop', '窗口置顶', '让泰蛋保持在其他窗口上方。');
    addToggle('window-controls', 'clickThrough', '鼠标穿透', '让点击传到下方窗口，可从托盘菜单关闭。');
    addToggle('window-controls', 'powerSaveFullscreen', '全屏节能', '其他应用全屏时降低渲染频率。');
    document.getElementById('privacy-section')!.hidden = false;
    addToggle('privacy-controls', 'globalInputEnabled', '全局输入联动', '在其他应用中打字或点击时，泰蛋也会回应。');
    addToggle('privacy-controls', 'privacyPasswordGuard', '密码防护', '识别到密码输入时，泰蛋捂眼并暂停输入联动。');
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-permission]')) {
      button.addEventListener('click', async () => {
        try {
          renderPermissions(await requestInputPermission(button.dataset.permission!));
        } catch (error) {
          showError('无法打开系统权限设置，请重试。', error);
        }
      });
    }
    window.addEventListener('focus', () => void refreshPermissions());
    void refreshPermissions();
  } else {
    document.getElementById('window-title')!.textContent = '音效';
  }
  addToggle('window-controls', 'soundEnabled', '音效', '为按键、鼠标点击和摸摸播放音效。');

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

void bootstrap().catch((error) => showError('无法读取设置，请重新打开此窗口。', error));
