import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { mountPetResize, sizePresets } from '../src/app/petResize.ts';

async function setup() {
  const calls = [], active = [];
  let release;
  const settings = { scale: 1, clickThrough: false };
  const element = () => Object.assign(new EventTarget(), {
    dataset: {}, style: {}, children: [],
    append(...children) { this.children.push(...children); },
    getBoundingClientRect: () => ({ left: 40, top: 30, width: 420, height: 440 }),
    focus() {}, setAttribute() {},
    setPointerCapture(id) { this.capture = id; },
    hasPointerCapture(id) { return this.capture === id; },
    releasePointerCapture() { this.capture = undefined; },
  });
  Object.assign(globalThis, {
    window: new EventTarget(), innerWidth: 500, innerHeight: 500, devicePixelRatio: 2,
    document: Object.assign(new EventTarget(), { body: element(), createElement: element }),
  });
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'pet' } },
    async invoke(cmd, args) {
      if (cmd === 'plugin:window|set_focus') return;
      if (cmd === 'plugin:window|outer_position') return { x: -100, y: 200 };
      assert.equal(cmd, 'size_pet');
      calls.push(args);
      if (args.mode === 'preview') await new Promise(resolve => { release = resolve; });
      return args.scale;
    },
  };
  const control = mountPetResize(() => settings, () => false, async fn => fn(), value => active.push(value));
  control.sync('Resize', 'Done', false);
  await control.arm();
  const [frame] = document.body.children;
  const grips = Object.fromEntries(frame.children.slice(0, 8).map(g => [g.dataset.direction, g]));
  const [badge, done] = frame.children.at(-1).children;
  assert.equal(frame.hidden, false);
  assert.deepEqual(active, [true]);
  return { control, settings, calls, grips, badge, done, frame, active, release: () => release() };
}

function pointer(grip, type, screenX = 0, screenY = 0) {
  grip['on' + type]({ type, pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, screenX, screenY });
}

test('preview coalesces across release and Done commits the final projection once', async () => {
  const { calls, grips: { se }, release, badge, done, frame, active } = await setup();
  pointer(se, 'pointerdown');
  pointer(se, 'pointermove', -105, -110);
  pointer(se, 'pointermove', -84, -88);
  pointer(se, 'pointerup', 105, 110);
  assert.equal(badge.value, '125%');
  assert.equal(se.capture, undefined);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].scale, .75);
  done.onclick();
  done.onclick();
  release();
  await tick();
  assert.deepEqual(calls.map(c => c.mode), ['preview', 'preview']);
  release();
  await tick();
  assert.deepEqual(calls.map(c => [c.mode, c.scale]), [['preview', .75], ['preview', 1.25], ['commit', 1.25]]);
  assert.equal(frame.hidden, true);
  assert.deepEqual(active, [true, false]);
});

for (const reason of ['escape', 'dpi', 'capture', 'pass-through', 'blur']) {
  test(reason + ' never saves a pending preview without confirmation', async () => {
    const { control, settings, calls, grips: { se }, release, frame } = await setup();
    pointer(se, 'pointerdown');
    pointer(se, 'pointermove', -105, -110);
    if (reason === 'escape') window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    if (reason === 'dpi') devicePixelRatio = 1;
    if (reason === 'capture') pointer(se, 'lostpointercapture');
    if (reason === 'pass-through') {
      settings.clickThrough = true;
      control.sync('Resize', 'Done', false);
      assert.equal(control.available, false);
    }
    if (reason === 'blur') window.dispatchEvent(new Event('blur'));
    pointer(se, 'pointerup', 105, 110);
    release();
    await tick();
    // Losing a drag keeps the preview open for another drag or cancellation.
    if (['dpi', 'capture', 'blur'].includes(reason)) {
      assert.equal(frame.hidden, false);
      assert.deepEqual(calls.map(c => c.mode), ['preview']);
      control.cancel();
      await tick();
    }
    assert.deepEqual(calls.map(c => c.mode), ['preview', 'restore']);
    assert.deepEqual(calls[1].restorePosition, [-100, 200]);
    assert.equal(frame.hidden, true);
  });
}

test('stationary click does not save, double click previews reset and a tour hides the frame', async () => {
  const { calls, grips: { se }, control, release, frame } = await setup();
  pointer(se, 'pointerdown');
  pointer(se, 'pointerup');
  assert.equal(calls.length, 0);
  await control.preset(1.25);
  release();
  await tick();
  se.ondblclick();
  release();
  await tick();
  assert.deepEqual(calls.map(c => [c.mode, c.scale]), [['preview', 1.25], ['preview', 1]]);
  assert.deepEqual(sizePresets, [50, 75, 100, 125, 150]);
  control.sync('Resize', 'Done', true);
  await tick();
  assert.equal(control.available, false);
  assert.equal(frame.hidden, true);
  assert.equal(calls.at(-1).mode, 'restore');
});

test('eight outward drags grow the preview around the opposite edge or corner', async () => {
  for (const [direction, dx, dy] of [
    ['se', 1, 1], ['s', 0, 1], ['sw', -1, 1], ['w', -1, 0],
    ['nw', -1, -1], ['n', 0, -1], ['ne', 1, -1], ['e', 1, 0],
  ]) {
    const { calls, grips, control, release } = await setup();
    pointer(grips[direction], 'pointerdown');
    pointer(grips[direction], 'pointerup', dx * 105, dy * 110);
    assert.equal(calls[0].scale, 1.25, direction);
    assert.deepEqual(calls[0].anchor, [(250 - dx * 210) / 500, (250 - dy * 220) / 500], direction);
    release();
    control.cancel();
    await tick();
  }
});
