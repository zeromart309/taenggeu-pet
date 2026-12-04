import './site.css';
import { createStage } from '../../src/engine/createStage';
import type { TaenggeuStage } from '../../src/engine/stage';
import { defaultSettings } from '../../src/platform/bridge';
import type { AppSettings, RenderModeId } from '../../src/state/types';
import { BUILTIN_PRESETS } from '../../src/workshop/catalog';
import { desktopPlatform } from './platform';

const platform = desktopPlatform();
const download = document.querySelector<HTMLAnchorElement>('#hero-download')!;
if (platform) {
  download.textContent = platform === 'macos' ? '下载 macOS 版' : '下载 Windows 版';
  download.href = `/download.html#${platform}`;
}

const host = document.querySelector<HTMLElement>('#hero-stage')!;
const status = document.querySelector<HTMLElement>('#stage-status')!;
const controls = document.querySelector<HTMLFieldSetElement>('#stage-controls')!;
const modeButtons = document.querySelectorAll<HTMLButtonElement>('[data-mode]');
const preset = document.querySelector<HTMLSelectElement>('#demo-preset')!;
const keyboard = document.querySelector<HTMLSelectElement>('#demo-keyboard')!;
const posture = document.querySelector<HTMLSelectElement>('#demo-posture')!;
const settings = defaultSettings();
const keys = new Set<number>();
let preview: { scene: TaenggeuStage; layer: HTMLElement; mode: RenderModeId } | undefined;
let switching = false;
let demoTimer: number | undefined;

function previewSettings(mode: RenderModeId): AppSettings {
  const selected = BUILTIN_PRESETS.find(({ presetId }) => presetId === preset.value)!;
  return {
    ...settings,
    renderMode: mode,
    activePreset: selected.presetId,
    bodyVariant: selected.bodyVariant,
    slots: { ...selected.slots, keyboard: keyboard.value },
    posture: posture.value === 'sitting' ? 'sitting' : 'standing',
  };
}

function releaseKeys() {
  keys.forEach((key) => preview?.scene.triggerKeyUp(key));
  keys.clear();
}

async function switchMode(mode: RenderModeId) {
  if (switching || preview?.mode === mode) return;
  switching = true;
  controls.disabled = true;
  modeButtons.forEach((button) => button.setAttribute('aria-disabled', 'true'));
  status.textContent = mode === '3d' ? '正在加载 3D…' : '正在加载 2.5D…';

  const layer = document.createElement('div');
  layer.style.visibility = 'hidden';
  host.append(layer);
  let scene: TaenggeuStage | undefined;
  try {
    scene = await createStage(mode, layer, { orbit: mode === '3d' });
    scene.getDomElement().setAttribute('aria-label', `泰蛋 ${mode === '3d' ? '3D' : '2.5D'} 预览`);
    await scene.applySettings(previewSettings(mode));
    releaseKeys();
    window.clearTimeout(demoTimer);
    demoTimer = undefined;
    preview?.scene.dispose();
    preview?.layer.remove();
    preview = { scene, layer, mode };
    layer.style.visibility = '';
    status.textContent = '';
  } catch {
    scene?.dispose();
    layer.remove();
    status.textContent = mode === '3d' ? '3D 暂时无法加载，可切换到 2.5D。' : '2.5D 暂时无法加载，请重试。';
  } finally {
    switching = false;
    controls.disabled = !preview;
    modeButtons.forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.mode === preview?.mode));
      button.removeAttribute('aria-disabled');
    });
  }
}

modeButtons.forEach((button) => {
  button.addEventListener('click', () => void switchMode(button.dataset.mode === '3d' ? '3d' : '2.5d'));
});

controls.addEventListener('change', async () => {
  const active = preview;
  if (!active || switching) return;
  status.textContent = '';
  try {
    await active.scene.applySettings(previewSettings(active.mode));
  } catch {
    if (preview === active && !switching) status.textContent = '预设加载失败，请重试。';
  }
});

window.addEventListener('keydown', (event) => {
  if (!preview || event.isComposing || event.metaKey || event.ctrlKey || event.altKey ||
    (event.target instanceof Element &&
      event.target.closest('input, textarea, select, button, [contenteditable]'))) return;
  const key = event.keyCode;
  if (!key) return;
  keys.add(key);
  preview.scene.triggerKeyDown(key, event.repeat);
});
window.addEventListener('keyup', (event) => {
  if (keys.delete(event.keyCode)) preview?.scene.triggerKeyUp(event.keyCode);
});
window.addEventListener('blur', releaseKeys);

host.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !preview) return;
  preview.scene.triggerMouseClick();
  preview.scene.triggerDirectPet();
});

document.querySelector('#demo-type')!.addEventListener('click', () => {
  if (!preview || demoTimer !== undefined) return;
  const { scene } = preview;
  scene.triggerKeyDown(0x41);
  demoTimer = window.setTimeout(() => {
    scene.triggerKeyUp(0x41);
    demoTimer = undefined;
  }, 140);
});

void switchMode('2.5d');
