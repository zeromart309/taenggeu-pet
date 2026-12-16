import test from 'node:test';
import assert from 'node:assert/strict';
import { FocusClock, minute } from '../src/state/focus.ts';
import { PetStateMachine } from '../src/state/petStateMachine.ts';

test('focus preserves exact remainder across pause and clock jumps', () => {
  const clock = new FocusClock();
  clock.command('25', 3, 0);
  clock.command('toggle', 3, 1500);
  assert.equal(clock.paused, 25 * minute - 1500);
  assert.equal(clock.pending(80 * minute), undefined);
  clock.command('toggle', 3, 80 * minute);
  assert.equal(clock.pending(105 * minute - 1501), undefined);
  assert.equal(clock.pending(105 * minute - 1500), 'complete');
  clock.command('custom', 3, 0);
  assert.equal(clock.deadline, 3 * minute);
  clock.command('45', 3, 0);
  assert.equal(clock.deadline, 45 * minute);
  clock.command('stop', 3, 1);
  assert.equal(clock.pending(50 * minute), undefined);
});

test('pending reminders survive quiet periods, snooze independently and respect disable', () => {
  const clock = new FocusClock();
  clock.schedule('water', 45, 0);
  clock.schedule('eyes', 30, 0);
  assert.equal(clock.pending(60 * minute), 'eyes');
  assert.equal(clock.pending(61 * minute), 'eyes');
  clock.schedule('eyes', 10, 61 * minute);
  assert.equal(clock.pending(61 * minute), 'water');
  clock.schedule('water', 0, 61 * minute);
  assert.equal(clock.pending(71 * minute - 1), undefined);
  assert.equal(clock.pending(71 * minute), 'eyes');
});

test('focus stays awake but yields to privacy and power guards', () => {
  const pet = new PetStateMachine();
  pet.focused = true;
  assert.equal(pet.step(50).state, 'idle');
  pet.setPrivacy(true);
  assert.equal(pet.step(.1).state, 'privacy');
  assert.equal(pet.playFocusMotion('complete'), false);
  pet.setPrivacy(false);
  pet.setPowerSave(true);
  assert.equal(pet.step(.1).state, 'sleep');
  assert.equal(pet.playFocusMotion('complete'), false);
  pet.setPowerSave(false);
  assert.equal(pet.playFocusMotion('complete'), true);
  assert.equal(pet.step(.1).moodOverride, 'heart');
});

test('focus breathes through typing and every motion settles without changing tap history', () => {
  const pet = new PetStateMachine();
  pet.focused = true;
  const first = pet.step(.1);
  assert.ok(first.idleTiltX > 0);
  assert.notEqual(pet.step(.4).idleTiltX, first.idleTiltX);
  pet.onKeyDown(1);
  assert.equal(pet.step(.1).state, 'typing');
  assert.ok(pet.step(.1).gazeTargetY < 0);
  for (const [motion, face] of [
    ['water', null], ['water-done', 'heart'], ['stretch', 'cozy'],
    ['stretch-done', 'happy'], ['eyes', 'closed'], ['eyes-done', 'cozy'], ['complete', 'heart'],
  ]) {
    pet.playFocusMotion(motion);
    const snap = pet.step(.3);
    assert.equal(snap.focusMotion, motion);
    assert.equal(snap.moodOverride, face);
    if (motion === 'stretch-done' || motion === 'complete') assert.ok(snap.lift > .05);
    if (motion === 'stretch') assert.ok(snap.idleTiltX < 0);
    if (motion === 'water') assert.ok(snap.idleTiltX > 0);
    if (motion === 'water-done') assert.notEqual(snap.roll, 0);
    const settled = pet.step(3);
    assert.equal(settled.focusMotion, null);
    assert.equal(settled.lift, 0);
  }
  pet.onDirectPet('head');
  assert.equal(pet.step(.1).moodOverride, 'happy');
  pet.playFocusMotion('complete');
  assert.ok(pet.step(.3).lift > 0);
  pet.setPrivacy(true);
  assert.equal(pet.step(.1).lift, 0);
  pet.setPrivacy(false);
  assert.equal(pet.step(.1).focusMotion, null);
});
