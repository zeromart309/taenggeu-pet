import test from 'node:test';
import assert from 'node:assert/strict';
import { mountPetHit } from '../src/app/petHit.ts';

test('resize handles enter and leave the native mask before the next animation frame', () => {
  let visible = false;
  const grip = {
    getBoundingClientRect: () => ({
      left: 10, top: 20, right: 36, bottom: 46, width: visible ? 26 : 0, height: visible ? 26 : 0,
    }),
  };
  const frames = new Map();
  const masks = [];
  let id = 0;
  class Observer { observe() {} }
  Object.assign(globalThis, {
    innerWidth: 100, innerHeight: 100,
    document: {
      documentElement: { style: { setProperty() {} } },
      querySelectorAll: selector => selector.includes('.pet-resize') ? [grip] : [],
    },
    window: {
      addEventListener() {},
      __TAURI_INTERNALS__: {
        invoke(command, { regions }) {
          assert.equal(command, 'pet_regions');
          masks.push(regions);
        },
      },
    },
    getComputedStyle: () => ({ pointerEvents: 'auto' }),
    MutationObserver: Observer, ResizeObserver: Observer,
    requestAnimationFrame: callback => { frames.set(++id, callback); return id; },
    cancelAnimationFrame: handle => frames.delete(handle),
  });
  const scene = {};
  const toggle = mountPetHit(scene);
  const outline = [[[40, 40], [80, 40], [60, 70]]];
  for (const active of [true, false, true]) {
    scene.onOutlines(outline);
    scene.onOutlines(outline);
    assert.equal(frames.size, 1);
    visible = active;
    toggle(active);
    assert.equal(frames.size, 0);
    assert.equal(masks.at(-1).length, active ? 2 : 1);
    if (active) assert.deepEqual(masks.at(-1)[1], [[.1, .2], [.36, .2], [.36, .46], [.1, .46]]);
  }
  assert.equal(masks.length, 3);
});
