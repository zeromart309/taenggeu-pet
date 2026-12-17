import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, identify, parsePreferences, resolvePolicy } from '../src/engine/renderPolicy.ts';

test('WebGL software markers take priority, masked or ambiguous means unknown', () => {
  for (const name of ['ANGLE (Google, Vulkan SwiftShader Device (Subzero))', 'Microsoft Basic Render Driver Direct3D11', 'WARP', 'llvmpipe (LLVM 17)', 'NVIDIA GeForce SwiftShader']) {
    assert.equal(classify(name), 'software');
  }
  for (const name of ['ANGLE', 'Microsoft', 'Google Inc.', 'WebKit WebGL', 'WarpDrive', '', 'Direct3D11']) {
    assert.equal(classify(name), 'unknown');
  }
  for (const name of ['NVIDIA GeForce GTX', 'AMD Radeon RX', 'Intel(R) Iris(R) Xe', 'Intel UHD Graphics']) {
    assert.equal(classify(name), 'hardware');
  }
  for (const getExtension of [() => null, () => { throw Error(); }]) {
    assert.equal(identify({ getExtension }).kind, 'unknown');
  }
});

test('legacy or corrupt settings preserve the original hardware and unknown path', () => {
  for (const raw of [null, 'bad', '{"fpsCap":30}', '{"mode":"bad","active":24,"aa":false}']) {
    for (const kind of ['hardware', 'unknown']) {
      const p = resolvePolicy(parsePreferences(raw), kind, [true, true, true]);
      assert.deepEqual(p, { mode: 'original', reason: kind, active: 60, idle: 24, sleep: 20, dpr: 2,
        aa: true, shadows: 'live', particles: 16, mouse: true });
    }
  }
});

test('software, explicit overrides and temporary auto rules are reversible', () => {
  const prefs = parsePreferences(null);
  const soft = resolvePolicy(prefs, 'software');
  assert.equal(soft.mode, 'saver');
  assert.equal(soft.mouse, false);
  for (const [mode, targets] of Object.entries({ balanced: [45,15,10], saver: [30,10,5], minimal: [24,5,2], original: [60,24,20] })) {
    const p = resolvePolicy({ ...prefs, mode }, 'software');
    assert.deepEqual([p.active,p.idle,p.sleep], targets);
  }
  const p = { ...prefs, battery: 'on', remote: 'on', apps: 'game.exe', aa: 'on' };
  for (const [index, reason] of ['battery','remote','apps'].entries()) {
    const triggered = resolvePolicy(p, 'hardware', [0,1,2].map(i => i === index));
    assert.equal(triggered.reason, reason);
    assert.equal(triggered.aa, true);
    assert.equal(triggered.mode, 'saver');
    assert.equal(resolvePolicy(p, 'hardware').mode, 'original');
  }
  assert.deepEqual(resolvePolicy(prefs, 'software'), soft);
});
