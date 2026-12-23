import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { AppSettings } from '../state/types';

export const sizePresets = [50, 75, 100, 125, 150];

export function mountPetResize(
  settings: () => AppSettings,
  busy: () => boolean,
  run: (action: () => Promise<void>) => Promise<void>,
  onActive: (active: boolean) => void,
) {
  const grips = ['se', 's', 'sw', 'w', 'nw', 'n', 'ne', 'e'].map(direction => {
    const grip = document.createElement('button');
    grip.className = 'pet-resize';
    grip.dataset.direction = direction;
    grip.style.cursor = direction + '-resize';
    grip.style.left = direction.includes('w') ? '0' : direction.includes('e') ? '100%' : '50%';
    grip.style.top = direction.includes('n') ? '0' : direction.includes('s') ? '100%' : '50%';
    grip.tabIndex = direction === 'se' ? 0 : -1;
    return grip;
  });
  const badge = document.createElement('output');
  badge.className = 'pet-size-value';
  const done = document.createElement('button');
  done.className = 'pet-size-done';
  const tools = document.createElement('div');
  tools.className = 'pet-size-tools';
  tools.append(badge, done);
  const frame = document.createElement('div');
  frame.className = 'pet-size-frame';
  frame.hidden = true;
  frame.append(...grips, tools);
  document.body.append(frame);

  type Point = [number, number];
  let origin: Point | undefined;
  let drag: { grip: HTMLButtonElement; anchor: Point; id: number; x: number; y: number; width: number; height: number; scale: number; dpi: number } | undefined;
  let original: AppSettings | undefined;
  let available = false;
  let finishing = false;
  let scale = 1;
  let applied = 1;
  let pending: { value: number; anchor?: Point } | undefined;
  let preview: Promise<void> | undefined;
  const resize = (mode: 'preview' | 'commit' | 'restore' | 'preset', value: number, anchor?: Point) =>
    invoke<number>('size_pet', { mode, scale: value, anchor, restorePosition: mode === 'restore' ? origin : undefined });

  function show(value: number) {
    scale = value;
    badge.value = Math.round(value * 100) + '%';
  }

  // Coalesce samples, including across successive drags. The native work area
  // can impose a smaller maximum than the configured 160%.
  function update(value: number, anchor?: Point) {
    if (!original || finishing) return;
    const next = Math.max(.4, Math.min(1.6, Math.round(value * 100) / 100));
    if (next === scale) return;
    show(next);
    pending = { value: next, anchor };
    if (preview) return;
    preview = (async () => {
      while (pending !== undefined) {
        const request = pending;
        pending = undefined;
        await run(async () => { applied = await resize('preview', request.value, request.anchor); });
        if (pending === undefined) show(applied);
      }
      preview = undefined;
    })();
  }

  function release() {
    if (!drag) return;
    const { grip, id } = drag;
    drag = undefined;
    if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
  }

  function finish(save: boolean) {
    if (!original || finishing) return;
    finishing = true;
    release();
    if (!save) pending = undefined;
    done.disabled = true;
    void run(async () => {
      try {
        await preview;
        await resize(save ? 'commit' : 'restore', applied);
      } finally {
        original = undefined;
        finishing = false;
        done.disabled = false;
        frame.hidden = true;
        onActive(false);
      }
    });
  }

  async function preset(value: number) {
    if (drag || finishing || busy()) return;
    if (original) update(value);
    else await resize('preset', value);
  }

  async function arm() {
    if (!available || busy() || finishing) return;
    await getCurrentWindow().setFocus();
    if (!available || busy() || finishing) return;
    if (!original) {
      const position = await getCurrentWindow().outerPosition();
      if (original || !available || busy() || finishing) return;
      origin = [position.x, position.y];
      original = settings();
      applied = original.scale;
      show(applied);
      frame.hidden = false;
      onActive(true);
    }
    grips[0].focus({ preventScroll: true });
  }

  for (const grip of grips) {
    grip.onpointerdown = e => {
      if (e.button !== 0 || drag || finishing || !original) return;
      grip.setPointerCapture(e.pointerId);
      const rect = frame.getBoundingClientRect();
      const direction = grip.dataset.direction!;
      const dx = direction.includes('w') ? -1 : direction.includes('e') ? 1 : 0;
      const dy = direction.includes('n') ? -1 : direction.includes('s') ? 1 : 0;
      const anchor: Point = [
        (rect.left + rect.width * (1 - dx) / 2) / innerWidth,
        (rect.top + rect.height * (1 - dy) / 2) / innerHeight,
      ];
      drag = { grip, anchor, id: e.pointerId, x: e.screenX, y: e.screenY,
        width: dx * rect.width, height: dy * rect.height,
        scale, dpi: devicePixelRatio };
    };
    grip.onpointermove = grip.onpointerup = e => {
      if (!drag || drag.grip !== grip || e.pointerId !== drag.id) return;
      if (drag.dpi !== devicePixelRatio || (e.type === 'pointermove' && !(e.buttons & 1))) return release();
      const { width, height, x, y } = drag;
      const delta = ((e.screenX - x) * width + (e.screenY - y) * height) / (width ** 2 + height ** 2);
      update(drag.scale * (1 + delta), drag.anchor);
      if (e.type === 'pointerup') release();
    };
    grip.onlostpointercapture = grip.onpointercancel = e => {
      if (drag?.grip === grip && e.pointerId === drag.id) release();
    };
    grip.ondblclick = () => update(1);
    grip.onkeydown = e => {
      if (drag || e.isComposing) return;
      const dir = ['ArrowUp', 'ArrowRight'].includes(e.key) ? 1 : ['ArrowDown', 'ArrowLeft'].includes(e.key) ? -1 : 0;
      if (dir || e.key === 'Home') {
        e.preventDefault();
        update(dir ? scale + dir * .05 : 1);
      }
    };
  }
  done.onclick = () => finish(true);
  window.addEventListener('keydown', e => {
    if (original && e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      finish(false);
    }
  });
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  return {
    arm, preset, cancel: () => finish(false),
    get available() { return available; },
    get active() { return !!original || finishing; },
    sync(label: string, complete: string, blocked: boolean) {
      for (const grip of grips) {
        grip.setAttribute('aria-label', label);
        grip.title = label;
      }
      done.textContent = complete;
      available = !blocked && !settings().clickThrough;
      if (original && (!available || settings().scale !== original.scale ||
        settings().keyboardLayout !== original.keyboardLayout)) finish(false);
    },
  };
}
