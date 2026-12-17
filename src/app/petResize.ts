import { invoke } from '@tauri-apps/api/core';
import type { AppSettings } from '../state/types';

export const sizePresets = [50, 75, 100, 125, 150];

export function mountPetResize(
  settings: () => AppSettings,
  busy: () => boolean,
  run: (action: () => Promise<void>) => Promise<void>,
) {
  const grip = document.createElement('button');
  grip.className = 'pet-resize';
  const badge = document.createElement('output');
  badge.className = 'pet-size-value';
  badge.hidden = true;
  document.body.append(grip, badge);

  let drag: { id: number; x: number; y: number; width: number; height: number; scale: number; layout: string; dpi: number } | undefined;
  let pending: number | undefined;
  let moved = false;
  let sending = false;
  let finishing = false;
  let armed = false;
  const show = (scale: number) => {
    badge.value = Math.round(scale * 100) + '%';
    badge.hidden = false;
  };
  function disarm() {
    armed = false;
    grip.classList.remove('active');
    badge.hidden = true;
  }
  const resize = (mode: 'preview' | 'commit' | 'restore' | 'preset', scale: number) =>
    invoke<number>('size_pet', { mode, scale });

  // Keep only the latest sample while the platform applies a frame. Always
  // sequence the final save/rollback after the last outstanding preview.
  let preview = Promise.resolve();
  function schedule() {
    if (sending || pending === undefined) return;
    const scale = pending;
    pending = undefined;
    sending = true;
    preview = run(async () => {
      const actual = await resize('preview', scale);
      if (drag) show(actual);
    }).finally(() => {
      sending = false;
      schedule();
    });
  }
  function finish(scale?: number) {
    if (!drag) return;
    const { id } = drag;
    drag = undefined;
    if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);

    pending = undefined;
    disarm();
    if (!moved) return;
    finishing = true;
    void run(async () => {
      try {
        await preview;
        await resize(scale === undefined ? 'restore' : 'commit', scale ?? settings().scale);
      } finally {
        finishing = false;
      }
    });
  }
  const preset = async (scale: number) => {
    if (drag || finishing || busy()) return;
    disarm();
    finishing = true;
    try {
      await resize('preset', scale);
    } finally {
      finishing = false;
    }
  };
  function arm() {
    if (grip.hidden || busy() || finishing) return;
    armed = true;
    grip.classList.add('active');
    show(settings().scale);
    grip.focus({ preventScroll: true });
  }
  function sample(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    const { width, height, x, y, scale } = drag;
    // Project logical screen displacement onto the original window diagonal.
    const delta = ((e.screenX - x) * width + (e.screenY - y) * height) / (width ** 2 + height ** 2);
    return Math.round(scale * (1 + delta) * 100) / 100;
  }
  grip.onpointerdown = e => {
    if (e.button !== 0 || drag || finishing || busy()) return;
    moved = false;
    grip.setPointerCapture(e.pointerId);
    arm();
    drag = { id: e.pointerId, x: e.screenX, y: e.screenY, width: innerWidth, height: innerHeight,
      scale: settings().scale, layout: settings().keyboardLayout, dpi: devicePixelRatio };
  };
  grip.onpointermove = e => {
    const scale = sample(e);
    if (scale === undefined) return;
    if (drag?.dpi !== devicePixelRatio) return finish();
    if ((!moved && scale === drag?.scale) || pending === scale) return;
    moved = true;
    pending = scale;
    schedule();
  };
  grip.onpointerup = e => {
    const scale = sample(e);
    if (scale === undefined) return;
    moved ||= scale !== drag?.scale;
    finish(drag?.dpi === devicePixelRatio ? scale : undefined);
  };
  grip.onlostpointercapture = grip.onpointercancel = e => {
    if (e.pointerId === drag?.id) finish();
  };
  grip.ondblclick = () => void run(() => preset(1));
  grip.onkeydown = e => {
    if (drag || e.isComposing) return;
    const dir = ['ArrowUp', 'ArrowRight'].includes(e.key) ? 1 : ['ArrowDown', 'ArrowLeft'].includes(e.key) ? -1 : 0;
    if (dir || e.key === 'Home') {
      e.preventDefault();
      void run(() => preset(dir ? settings().scale + dir * .05 : 1));
    } else if (e.key === 'Enter' || e.key === ' ') arm();
  };
  function cancel() {
    finish();
    disarm();
  }
  window.addEventListener('keydown', e => {
    if (armed && e.key === 'Escape' && !e.isComposing) cancel();
  });
  grip.addEventListener('blur', () => { if (!drag) disarm(); });
  window.addEventListener('blur', cancel);
  window.addEventListener('pointerdown', e => {
    if (e.target !== grip && armed && !drag) disarm();
  }, true);
  return {
    arm, preset, cancel,
    get available() { return !grip.hidden; },
    get active() { return !!drag || finishing; },
    sync(label: string, blocked: boolean) {
      grip.setAttribute('aria-label', label);
      grip.title = label;
      grip.hidden = blocked || settings().clickThrough;
      if (grip.hidden || (drag && (settings().scale !== drag.scale || settings().keyboardLayout !== drag.layout))) cancel();
    },
  };
}
