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
  assert.equal(clock.duration, 25 * minute);
  assert.equal(clock.pending(105 * minute - 1501), undefined);
  assert.equal(clock.pending(105 * minute - 1500), 'complete');
  clock.command('custom', 3, 0);
  assert.equal(clock.duration, 3 * minute);
  assert.equal(clock.deadline, 3 * minute);
  clock.command('45', 3, 0);
  assert.equal(clock.deadline, 45 * minute);
  clock.command('stop', 3, 1);
  assert.equal(clock.duration, 0);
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
  assert.equal(pet.step(.1).moodOverride, 'happy');
});

test('focus breathes through typing and every motion settles without changing tap history', () => {
  const pet = new PetStateMachine();
  pet.focused = true;
  const entry = pet.step(.15);
  assert.equal(entry.focusMotion, 'enter');
  assert.ok(entry.lift > 0 && entry.idleTiltX < 0);
  assert.ok(pet.step(.4).idleTiltX > 0);
  const first = pet.step(.3);
  assert.equal(first.moodOverride, 'focused');
  assert.ok(first.idleTiltX > 0);
  assert.notEqual(pet.step(.4).idleTiltX, first.idleTiltX);
  pet.onKeyDown(1);
  assert.equal(pet.step(.1).state, 'typing');
  assert.ok(pet.step(.1).gazeTargetY < 0);
  for (const [motion, face] of [
    ['water', 'thirsty'], ['water-done', 'gulp'], ['stretch', 'cozy'],
    ['stretch-done', 'happy'], ['eyes', 'closed'], ['eyes-done', 'cozy'], ['complete', 'happy'],
  ]) {
    pet.playFocusMotion(motion);
    const snap = pet.step(.3);
    assert.equal(snap.focusMotion, motion);
    assert.equal(snap.moodOverride, face);
    if (motion === 'stretch-done' || motion === 'complete') assert.ok(snap.lift > .05);
    if (motion === 'stretch') assert.ok(snap.idleTiltX < 0);
    if (motion === 'water') assert.ok(snap.idleTiltX > 0);
    if (motion === 'water-done') assert.notEqual(snap.roll, 0);
    const settled = pet.step(motion === 'water' ? 12 : 3);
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

test('thought holds a tilt, yields to typing and cancels on pause', () => {
  const pet = new PetStateMachine();
  pet.focused = true;
  pet.step(1);
  assert.equal(pet.step(32).focusMotion, 'think');
  const tilted = pet.step(.75);
  assert.ok(tilted.roll < -.1);
  pet.onKeyDown(1);
  const typing = pet.step(.1);
  assert.equal(typing.state, 'typing');
  assert.equal(typing.moodOverride, 'focused');
  assert.equal(typing.roll, tilted.roll);
  assert.equal(pet.step(1).roll, 0);
  pet.playFocusMotion('think');
  pet.focused = false;
  assert.equal(pet.step(.1).focusMotion, null);
});

test('two celebration peaks and two sips lead to distinct smiles', () => {
  const pet = new PetStateMachine();
  pet.playFocusMotion('complete');
  const first = pet.step(.45);
  assert.ok(first.lift > .1);
  assert.equal(first.moodOverride, 'happy');
  assert.ok(pet.step(.45).lift < .001);
  const second = pet.step(.45);
  assert.equal(second.moodOverride, 'heart');
  assert.ok(second.lift > .1 && second.lift < first.lift);
  pet.playFocusMotion('water');
  assert.equal(pet.step(0).moodOverride, 'thirsty');
  assert.equal(pet.step(8).moodOverride, 'thirsty');
  pet.playFocusMotion('water-done');
  const sip = pet.step(.288);
  const middle = pet.step(.288);
  const again = pet.step(.288);
  for (const beat of [sip, again]) {
    assert.equal(beat.moodOverride, 'gulp');
    assert.ok(beat.lift > .015);
  }
  assert.equal(middle.moodOverride, 'gulp');
  assert.ok(middle.lift < .001);
  assert.ok(sip.idleTiltX < middle.idleTiltX && again.idleTiltX < middle.idleTiltX);
  assert.equal(pet.step(.4).moodOverride, 'cozy');
  assert.equal(pet.step(.9).moodOverride, 'cozy');
  assert.equal(pet.step(.6).focusMotion, null);
});
