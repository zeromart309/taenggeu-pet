import assert from 'node:assert/strict';
import test from 'node:test';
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
