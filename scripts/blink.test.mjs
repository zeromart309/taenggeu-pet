import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { Box3, Group, MeshBasicMaterial, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createEyePivots } from '../src/engine/scene/eyePivots.ts';
import { eyePose } from '../src/engine/scene/eyePose.ts';
import { PetStateMachine } from '../src/state/petStateMachine.ts';

for (const aa of [true, false]) {
  test(`155 ms blink stays on the gaze pivots and retains coverage (AA ${aa})`, () => {
    const pet = new PetStateMachine();
    pet.nextBlink = .01;
    let previous = 0;
    for (let i = 0; i <= 32; i++) {
      const snap = pet.step(i ? .155 / 32 : .01, false);
      const { expression, squish } = eyePose(snap, 'auto', aa);
      assert.equal(expression, 'idle');
      assert.ok(Math.abs(squish - previous) < .08);
      assert.ok(1 - squish >= (aa ? .30 : .44));
      if (i === 16) assert.ok(squish > .5);
      if (i === 32) assert.ok(squish < .001);
      assert.deepEqual(eyePose(snap, 'focused', aa), { expression: 'focused', squish });
      previous = squish;
    }
  });
}

test('blink does not replace other expressions or override intentional closed lids', () => {
  const pet = new PetStateMachine();
  const snap = { ...pet.step(.01, false), blinkClose: 1 };
  for (const [patch, expected] of [
    [{ moodOverride: 'happy' }, 'happy'],
    [{ musicExpression: 'cozy' }, 'cozy'],
    [{ state: 'typing', typingHeat: .9 }, 'cozy'],
    [{ state: 'sleep' }, 'closed'],
    [{ state: 'privacy' }, 'closed'],
  ]) {
    assert.deepEqual(eyePose({ ...snap, ...patch }, 'auto', true), { expression: expected, squish: 0 });
  }
  pet.setPowerSave(true);
  assert.equal(eyePose(pet.step(.01, false), 'auto', true).expression, 'closed');
});

test('fresh GLB blink stays centered before the first render and after a scale change', async () => {
  const bytes = await readFile(new URL('../assets/models/taenggeu-fresh.glb', import.meta.url));
  const loader = new GLTFLoader().register(() => ({
    name: 'geometry-only',
    loadMaterial: async () => new MeshBasicMaterial(),
  }));
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const center = object => new Box3().setFromObject(object).getCenter(new Vector3());

  for (const scale of [1, .65, 1.45]) {
    const slot = new Group();
    if (scale !== 1) {
      slot.scale.setScalar(.64);
      slot.updateMatrixWorld();
    }
    slot.position.z = -.18;
    slot.scale.setScalar(.64 * scale);
    const root = scene.clone();
    slot.add(root);
    // No render between slot setup and model load.
    const pivots = createEyePivots(root);
    assert.equal(pivots.length, 6);
    slot.updateMatrixWorld();
    for (const { pivot } of pivots) {
      const open = center(pivot);
      assert.ok(open.distanceTo(pivot.getWorldPosition(new Vector3())) < 1e-6, pivot.name);
      for (const t of [0, .25, .5, .75, 1]) {
        const squish = .7 * Math.sin(Math.PI * t);
        pivot.scale.set(1 + .1 * squish, 1 - squish, 1);
        assert.ok(center(pivot).distanceTo(open) < 1e-6, pivot.name);
      }
    }
  }
});
