import test from 'node:test';
import assert from 'node:assert/strict';
import { PetStateMachine } from '../src/state/petStateMachine.ts';

test('mixed taps keep their reactions and share the four-tap limit', () => {
  const pet = new PetStateMachine();
  for (const [zone, mood] of [['head', 'happy'], ['cheek', 'shy'], ['belly', 'happy']]) {
    assert.ok(pet.onDirectPet(zone));
    const snap = pet.step(.1);
    assert.equal(snap.moodOverride, mood);
    assert.notEqual(snap.roll, 0);
  }
  assert.equal(pet.onDirectPet('head'), false);
  assert.ok(pet.step(.01).justTriggeredGrumpy);
  assert.equal(pet.step(.1).moodOverride, 'grumpy');
});

test('idle gestures yield to input and never defer sleep', () => {
  const pet = new PetStateMachine();
  for (let i = 0; i < 167; i++) assert.equal(pet.step(.25).state, 'idle');
  assert.equal(pet.step(.25).state, 'sleep');
  pet.onKeyDown(1);
  assert.equal(pet.step(.01).state, 'typing');
  pet.step(12);
  pet.onPointerMove(.3, .2);
  assert.equal(pet.step(.01).roll, 0);
  pet.setDragging(true, 800, 10);
  assert.ok(pet.step(.1).dragTiltZ < 0);
  pet.setDragging(false);
  pet.setPrivacy(true);
  assert.equal(pet.onDirectPet('cheek'), false);
  assert.equal(pet.step(.1).state, 'privacy');
});

test('head taps progress through affection, grumpy, teary and broken heart', () => {
  const pet = new PetStateMachine();
  for (const mood of ['happy', 'happy', 'heart', 'grumpy', 'sad', 'broken-heart', 'broken-heart']) {
    pet.onDirectPet('head');
    const snap = pet.step(.3);
    assert.equal(snap.moodOverride, mood);
    assert.equal(snap.justTriggeredGrumpy, mood === 'grumpy');
  }
  assert.equal(pet.step(3).moodOverride, null);
  pet.onDirectPet();
  assert.equal(pet.step(.1).moodOverride, 'happy');
});

test('preview and long pauses clear affection streaks', () => {
  const pet = new PetStateMachine();
  pet.onDirectPet();
  pet.onDirectPet();
  pet.setExpressionPreview(true);
  assert.equal(pet.onDirectPet(), false);
  pet.setExpressionPreview(false);
  pet.onDirectPet();
  assert.equal(pet.step(.1).moodOverride, 'happy');
  pet.onDirectPet();
  pet.step(3);
  pet.onDirectPet();
  assert.equal(pet.step(.1).moodOverride, 'happy');
});
