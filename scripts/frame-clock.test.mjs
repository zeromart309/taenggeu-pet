import assert from 'node:assert/strict';
import test from 'node:test';
import { FrameClock } from '../src/engine/scene/FrameClock.ts';
import { PetStateMachine } from '../src/state/petStateMachine.ts';

// One virtual display per test. A delayed timer gets the next vsync, never
// its own draw. Count every pending handle to catch duplicate wake loops.
function display(t, hz, target, cap = 60) {
  let now = 0, id = 0, callbacks = 0;
  const queue = new Map(), frames = [];
  const add = (fn, at) => { queue.set(++id, { fn, at }); return id; };
  const globals = {
    window: globalThis,
    performance: { now: () => now },
    setTimeout: (fn, ms) => add(fn, now + ms),
    clearTimeout: key => queue.delete(key),
    requestAnimationFrame: fn => add(fn),
    cancelAnimationFrame: key => queue.delete(key),
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const clock = new FrameClock(() => cap, (time, dt) => {
    frames.push({time, dt});
    return target;
  });
  clock.start();
  function tick(rate = hz) {
    const end = now + 1000 / rate;
    assert.ok(queue.size <= 1);
    for (const [key, {fn, at}] of queue) {
      if (at < end) { queue.delete(key); now = at; fn(); }
    }
    now = end;
    for (const [key, {fn, at}] of [...queue]) {
      if (at === undefined) { queue.delete(key); callbacks++; fn(now); }
    }
  }
  return {clock, tick, frames, queue, get callbacks() {return callbacks;}};
}

for (const [hz, target, cap, expected] of [
  [60, 20, 60, 20], [60, 15, 60, 15], [144, 24, 60, 24], [144, 20, 60, 18],
  [80, 60, 60, 40], [90, 60, 60, 45], [120, 60, 60, 60], [120, 60, 30, 30],
  [144, 60, 60, 60], [144, 60, 30, 30], [60, 60, 30, 30],
]) test(`${hz} Hz target ${target} cap ${cap} -> ${expected} fps`, t => {
  const d = display(t, hz, target, cap);
  for (let i = 0; i < hz; i++) d.tick();
  d.frames.length = 0;
  const before = d.callbacks;
  for (let i = 0; i < hz * 4; i++) {
    if (target === 60) d.clock.wake();
    d.tick();
  }
  assert.equal(d.frames.length, expected * 4);
  assert.equal(d.callbacks - before, d.frames.length);
  const gaps = d.frames.map(({dt}) => Math.round(dt * hz));
  assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1);
  assert.ok(Math.abs(d.frames.reduce((s, f) => s + f.dt, 0) - 4) < .01);
});

test('wake cancels a sleep timer and repeated resume retains one loop', t => {
  const d = display(t, 144, 15);
  for (let i = 0; i < 144; i++) d.tick();
  while (d.frames.at(-1).time < 1000) d.tick();
  for (let i = 0; i < 2; i++) d.tick();
  const count = d.frames.length;
  for (let i = 0; i < 20; i++) d.clock.wake();
  d.tick();
  assert.equal(d.frames.length, count + 1);
  for (let i = 0; i < 100; i++) {
    d.clock.stop(); d.clock.wake(); d.tick();
    assert.equal(d.queue.size, 0);
    d.clock.start(); d.clock.start(); d.tick(60);
    assert.equal(d.queue.size, 1);
  }
  assert.equal(d.frames.length, count + 101);
});

test('resume ages inactivity, clears stale input and retains privacy', () => {
  const pet = new PetStateMachine();
  pet.onKeyDown(1);
  pet.setDragging(true, 400, 400);
  pet.suspend(); pet.resume(50);
  assert.equal(pet.step(.01).state, 'sleep');
  pet.onKeyDown(1);
  assert.equal(pet.step(.01).state, 'typing');
  pet.setPrivacy(true);
  pet.suspend(); pet.resume(50);
  assert.equal(pet.step(.01).state, 'privacy');
});

test('fullscreen park holds no callbacks and one wake resumes', t => {
  const d = display(t, 60, 0, 30);
  d.tick();
  assert.equal(d.queue.size, 0);
  for (let i = 0; i < 300; i++) d.tick();
  d.clock.wake(true);
  d.clock.wake(true);
  d.tick();
  assert.equal(d.frames.length, 2);
  assert.ok(d.frames.at(-1).dt < .05);
  assert.equal(d.queue.size, 0);
});

for (const cap of [24, 45]) test('fractional display cadence ' + cap, t => {
  const d = display(t, 60, 60, cap);
  for (let i = 0; i < 240; i++) {
    d.clock.wake();
    d.tick();
  }
  assert.ok(Math.abs(d.frames.length - 4 * cap) <= 1);
});
