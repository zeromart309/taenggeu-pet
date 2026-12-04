import './site.css';
import { Taenggeu25DScene } from '../../src/engine/scene25d/Taenggeu25DScene';
import { defaultSettings } from '../../src/platform/bridge';
import { BUILTIN_PRESETS } from '../../src/workshop/catalog';
import { desktopPlatform } from './platform';

const platform = desktopPlatform();
const download = document.querySelector<HTMLAnchorElement>('#hero-download')!;
if (platform) {
  download.textContent = platform === 'macos' ? '立即下载 macOS 版' : '立即下载 Windows 版';
  download.href = `/download.html#${platform}`;
}

const host = document.querySelector<HTMLElement>('#hero-stage')!;
const canvas = host.querySelector('canvas')!;
const status = document.querySelector<HTMLElement>('#stage-status')!;
const controls = document.querySelector<HTMLFieldSetElement>('#stage-controls')!;

function startPreview() {
  const scene = new Taenggeu25DScene(host, { canvas });
  const settings = defaultSettings();
  const preset = document.querySelector<HTMLSelectElement>('#demo-preset')!;
  const keyboard = document.querySelector<HTMLSelectElement>('#demo-keyboard')!;
  const posture = document.querySelector<HTMLSelectElement>('#demo-posture')!;

  function refresh() {
    const selected = BUILTIN_PRESETS.find(({ presetId }) => presetId === preset.value)!;
    void scene.applySettings({
      ...settings,
      activePreset: selected.presetId,
      bodyVariant: selected.bodyVariant,
      slots: { ...selected.slots, keyboard: keyboard.value },
      posture: posture.value === 'sitting' ? 'sitting' : 'standing',
    });
  }

  controls.addEventListener('change', refresh);
  const keys = new Set<number>();
  window.addEventListener('keydown', (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey ||
      (event.target instanceof Element &&
        event.target.closest('input, textarea, select, button, [contenteditable]'))) return;
    const key = event.keyCode;
    if (!key) return;
    keys.add(key);
    scene.triggerKeyDown(key, event.repeat);
  });
  window.addEventListener('keyup', (event) => {
    if (keys.delete(event.keyCode)) scene.triggerKeyUp(event.keyCode);
  });
  window.addEventListener('blur', () => {
    keys.forEach((key) => scene.triggerKeyUp(key));
    keys.clear();
  });

  // The scene handles pointer tracking and the wheel on its own canvas.
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    scene.triggerMouseClick();
    scene.triggerDirectPet();
  });

  let demoTimer: number | undefined;
  document.querySelector('#demo-type')!.addEventListener('click', () => {
    if (demoTimer !== undefined) return;
    scene.triggerKeyDown(0x41);
    demoTimer = window.setTimeout(() => {
      scene.triggerKeyUp(0x41);
      demoTimer = undefined;
    }, 140);
  });

  refresh();
  controls.disabled = false;
  status.textContent = '敲键盘、移动鼠标，或点点泰蛋。';
}

if (canvas.getContext('2d')) startPreview();
else status.textContent = '当前浏览器无法预览 2.5D 展台。';
