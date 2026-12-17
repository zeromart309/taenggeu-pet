import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { mountPetResize, sizePresets } from '../src/app/petResize.ts';

function setup() {
  const calls = [];
  let grip, badge, release;
  const settings = { scale: 1, clickThrough: false };
  globalThis.window = new EventTarget();
  Object.assign(globalThis, {
    innerWidth: 420, innerHeight: 440, devicePixelRatio: 2,
    document: {
      body: { append(...elements) { [grip, badge] = elements; } },
      createElement: () => Object.assign(new EventTarget(), {
        classList: { add() {}, remove() {} },
        focus() {}, setAttribute() {}, setPointerCapture() {}, hasPointerCapture: () => false,
      }),
    },
  });
  window.__TAURI_INTERNALS__ = {
    async invoke(cmd, { mode, scale }) {
      assert.equal(cmd, 'size_pet');
      calls.push([mode, scale]);
      if (mode === 'preview') await new Promise(resolve => { release = resolve; });
      return scale;
    },
  };
  const control = mountPetResize(() => settings, () => false, async fn => fn());
  control.sync('Resize', false);
  const event = (screenX, screenY) => ({ pointerId: 1, button: 0, screenX, screenY });
  grip.onpointerdown(event(405, 425));
  return { control, settings, calls, grip, badge, event, release: () => release() };
}

test('preview coalesces and release saves the final diagonal projection only once', async () => {
  const { calls, grip, event, release, badge } = setup();
  grip.onpointermove(event(300, 315));
  grip.onpointermove(event(321, 337));
  grip.onpointerup(event(510, 535));
  assert.deepEqual(calls, [['preview', .75]]);
  release();
  await tick();
  assert.deepEqual(calls, [['preview', .75], ['commit', 1.25]]);
  assert.equal(badge.hidden, true);
});

for (const reason of ['escape', 'dpi', 'capture', 'pass-through', 'blur']) {
  test(reason + ' restores after pending preview without saving', async () => {
    const { control, settings, calls, grip, event, release } = setup();
    grip.onpointermove(event(300, 315));
    if (reason === 'escape') window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    if (reason === 'dpi') devicePixelRatio = 1;
    if (reason === 'capture') grip.onlostpointercapture(event(300, 315));
    if (reason === 'pass-through') {
      settings.clickThrough = true;
      control.sync('Resize', false);
      assert.equal(control.available, false);
    }
    if (reason === 'blur') window.dispatchEvent(new Event('blur'));
    grip.onpointerup(event(300, 315));
    release();
    await tick();
    assert.deepEqual(calls, [['preview', .75], ['restore', 1]]);
  });
}

test('stationary click does not save, double click resets and a tour hides the grip', async () => {
  const { calls, grip, event, control } = setup();
  grip.onpointerup(event(405, 425));
  grip.ondblclick();
  await tick();
  assert.deepEqual(calls, [['preset', 1]]);
  assert.deepEqual(sizePresets, [50, 75, 100, 125, 150]);
  control.sync('Resize', true);
  assert.equal(control.available, false);
});
