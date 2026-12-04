import './site.css';
import { createStage } from '../../src/engine/createStage';
import type { TaenggeuStage } from '../../src/engine/stage';
import { defaultSettings } from '../../src/platform/bridge';
import type { AppSettings, RenderModeId } from '../../src/state/types';
import { BUILTIN_PRESETS } from '../../src/workshop/catalog';
import { initSiteLanguage, t } from './i18n';
import { desktopPlatform } from './platform';

const platform = desktopPlatform();
const download = document.querySelector<HTMLAnchorElement>('#hero-download')!;
if (platform) download.href = `/download.html#${platform}`;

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
let statusMessage: { id: string; mode?: RenderModeId } | undefined;

function modeLabel(mode: RenderModeId) {
  return mode === '3d' ? '3D' : '2.5D';
}

function renderStatus() {
  status.textContent = statusMessage
    ? t(statusMessage.id, { mode: statusMessage.mode ? modeLabel(statusMessage.mode) : '' })
    : '';
}

function setStatus(id?: string, mode?: RenderModeId) {
  statusMessage = id ? { id, mode } : undefined;
  renderStatus();
}

function labelPreview() {
  if (preview) {
    preview.scene.getDomElement().setAttribute('aria-label', t('canvas', { mode: modeLabel(preview.mode) }));
  }
}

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
  setStatus('loadingMode', mode);

  const layer = document.createElement('div');
  layer.style.visibility = 'hidden';
  host.append(layer);
  let scene: TaenggeuStage | undefined;
  try {
    scene = await createStage(mode, layer, { orbit: mode === '3d' });
    await scene.applySettings(previewSettings(mode));
    releaseKeys();
    window.clearTimeout(demoTimer);
    demoTimer = undefined;
    preview?.scene.dispose();
    preview?.layer.remove();
    preview = { scene, layer, mode };
    layer.style.visibility = '';
    labelPreview();
    setStatus();
  } catch {
    scene?.dispose();
    layer.remove();
    setStatus(mode === '3d' ? 'failed3D' : 'failed25D');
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
  setStatus();
  try {
    await active.scene.applySettings(previewSettings(active.mode));
  } catch {
    if (preview === active && !switching) setStatus('failedPreset');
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

initSiteLanguage(() => {
  if (platform) download.textContent = t('downloadPlatform', { platform: platform === 'macos' ? 'macOS' : 'Windows' });
  renderStatus();
  labelPreview();
});
void switchMode('2.5d');
