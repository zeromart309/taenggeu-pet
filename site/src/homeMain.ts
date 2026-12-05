import './site.css';
import { createStage } from '../../src/engine/createStage';
import type { TaenggeuStage } from '../../src/engine/stage';
import { defaultSettings } from '../../src/platform/bridge';
import type { AppSettings } from '../../src/state/types';
import { BUILTIN_PRESETS } from '../../src/workshop/catalog';
import { initSiteLanguage, t } from './i18n';
import { desktopPlatform } from './platform';

const platform = desktopPlatform();
const download = document.querySelector<HTMLAnchorElement>('#hero-download')!;
if (platform) download.href = `/download.html#${platform}`;

const host = document.querySelector<HTMLElement>('#hero-stage')!;
const status = document.querySelector<HTMLElement>('#stage-status')!;
const controls = document.querySelector<HTMLFieldSetElement>('#stage-controls')!;
const preset = document.querySelector<HTMLSelectElement>('#demo-preset')!;
const keyboard = document.querySelector<HTMLSelectElement>('#demo-keyboard')!;
const posture = document.querySelector<HTMLSelectElement>('#demo-posture')!;
const settings = defaultSettings();
const keys = new Set<number>();
let preview: TaenggeuStage | undefined;
let demoTimer: number | undefined;
let statusMessage = '';

function renderStatus() {
  status.textContent = statusMessage ? t(statusMessage) : '';
}

function setStatus(id = '') {
  statusMessage = id;
  renderStatus();
}

function labelPreview() {
  preview?.getDomElement().setAttribute('aria-label', t('canvas'));
}

function previewSettings(): AppSettings {
  const selected = BUILTIN_PRESETS.find(({ presetId }) => presetId === preset.value)!;
  return {
    ...settings,
    activePreset: selected.presetId,
    bodyVariant: selected.bodyVariant,
    slots: { ...selected.slots, keyboard: keyboard.value },
    posture: posture.value === 'sitting' ? 'sitting' : 'standing',
  };
}

function releaseKeys() {
  keys.forEach((key) => preview?.triggerKeyUp(key));
  keys.clear();
}

async function loadPreview() {
  setStatus('loadingMode');
  let scene: TaenggeuStage | undefined;
  try {
    scene = await createStage(host, { orbit: true });
    await scene.applySettings(previewSettings());
    preview = scene;
    controls.disabled = false;
    labelPreview();
    setStatus();
  } catch {
    scene?.dispose();
    setStatus('failed3D');
  }
}

controls.addEventListener('change', async () => {
  if (!preview) return;
  setStatus();
  try {
    await preview.applySettings(previewSettings());
  } catch {
    setStatus('failedPreset');
  }
});

window.addEventListener('keydown', (event) => {
  if (!preview || event.isComposing || event.metaKey || event.ctrlKey || event.altKey ||
    (event.target instanceof Element &&
      event.target.closest('input, textarea, select, button, [contenteditable]'))) return;
  const key = event.keyCode;
  if (!key) return;
  keys.add(key);
  preview.triggerKeyDown(key, event.repeat);
});
window.addEventListener('keyup', (event) => {
  if (keys.delete(event.keyCode)) preview?.triggerKeyUp(event.keyCode);
});
window.addEventListener('blur', releaseKeys);

host.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !preview) return;
  preview.triggerMouseClick();
  preview.triggerDirectPet();
});

document.querySelector('#demo-type')!.addEventListener('click', () => {
  if (!preview || demoTimer !== undefined) return;
  const scene = preview;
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
void loadPreview();
