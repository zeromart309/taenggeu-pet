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
  assert.equal(pet.cheer(), false);
  pet.setPrivacy(false);
  pet.setPowerSave(true);
  assert.equal(pet.step(.1).state, 'sleep');
  assert.equal(pet.cheer(), false);
  pet.setPowerSave(false);
  assert.equal(pet.cheer(), true);
  assert.equal(pet.step(.1).moodOverride, 'happy');
});
