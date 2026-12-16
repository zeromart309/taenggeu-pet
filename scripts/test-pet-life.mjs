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

function stroke(pet, zone, start = 0, points = [0, 12, 24, 17, 4]) {
  return points.filter((x, i) => pet.onStroke(zone, x, 0, start + i * 100)).length;
}

test('strokes distinguish head nods from cheek and belly sways', () => {
  for (const [zone, mood] of [['head', 'happy'], ['cheek', 'shy'], ['belly', 'cozy']]) {
    const pet = new PetStateMachine();
    assert.equal(stroke(pet, zone), 1);
    const snap = pet.step(.15);
    assert.equal(snap.state, 'petting');
    assert.equal(snap.moodOverride, mood);
    assert.notEqual(snap.roll, 0);
    assert.equal(snap.idleTiltX > 0, zone === 'head');
  }
});

test('passing through, jitter, rapid returns and broken contact do not count', () => {
  const pet = new PetStateMachine();
  assert.equal(stroke(pet, 'head', 0, [0, 15, 30, 45, 60]), 0);
  pet.cancelStroke();
  assert.equal(stroke(pet, 'head', 500, [0, 24, 0]), 0);
  pet.cancelStroke();
  assert.equal(stroke(pet, 'head', 800, [0, 3, 0, 3, 0, 3, 0]), 0);
  assert.equal(stroke(pet, 'head', 2000, [0, 12, 24]), 0);
  pet.cancelStroke();
  assert.equal(stroke(pet, 'head', 2300, [22, 10, 0]), 0);
});

test('drag, privacy and surprised reactions suppress strokes', () => {
  const pet = new PetStateMachine();
  pet.setDragging(true);
  assert.equal(stroke(pet, 'head'), 0);
  pet.setDragging(false);
  pet.setPrivacy(true);
  assert.equal(stroke(pet, 'head', 500), 0);
  pet.setPrivacy(false);
  for (const x of [.2, .8, .2, .8]) pet.onPointerMove(x, .5);
  assert.equal(pet.step(.1).moodOverride, 'surprised');
  assert.equal(stroke(pet, 'head', 1000), 0);
});

test('sustained head strokes are throttled and reach heart without tap overload', () => {
  const pet = new PetStateMachine();
  const events = [];
  for (let i = 0; i < 38; i++) {
    if (pet.onStroke('head', 0, [0, 12, 24, 12][i % 4], i * 100)) {
      events.push([i, pet.step(0).moodOverride]);
    }
    pet.step(.1);
  }
  assert.deepEqual(events.map(([, mood]) => mood), ['happy', 'happy', 'heart', 'heart', 'heart']);
  for (let i = 1; i < events.length; i++) assert.ok(events[i][0] - events[i - 1][0] >= 7);
  pet.cancelStroke();
  assert.equal(stroke(pet, 'head', 4000), 1);
  assert.equal(pet.step(.1).moodOverride, 'happy');
});

test('foot taps and strokes alternate kicks and settle', () => {
  for (const tap of [true, false]) {
    const pet = new PetStateMachine();
    if (tap) assert.ok(pet.onDirectPet('feet'));
    else assert.equal(stroke(pet, 'feet'), 1);
    const snap = pet.step(.08);
    assert.equal(snap.lastZone, 'feet');
    assert.equal(snap.moodOverride, 'happy');
    assert.ok(snap.footKick > 0 && snap.roll < 0);
    assert.ok(pet.step(.14).footKick < 0);
    assert.equal(pet.step(.7).footKick, 0);
  }
});

test('tickling bridges toe gaps but requires reversal and respects cooldown and drag', () => {
  const pet = new PetStateMachine();
  assert.equal(stroke(pet, 'feet', 0, [0, 10, 20]), 0);
  assert.equal(pet.onStroke(null, 14, 0, 260), false);
  assert.equal(pet.onStroke('feet', 2, 0, 350), true);
  assert.equal(stroke(pet, 'feet', 400), 0);
  pet.setDragging(true);
  assert.equal(pet.onDirectPet('feet'), false);
  assert.equal(stroke(pet, 'feet', 1500), 0);
});

test('music nods every beat and sways over two beats through typing and tempo changes', () => {
  const pet = new PetStateMachine();
  assert.equal(pet.step(0).musicBeat, null);
  pet.setMusic('normal', 120);
  const dip = pet.step(0).musicNod;
  assert.ok(dip > 0);
  const left = pet.step(.25);
  assert.ok(left.musicSway > 0 && left.musicNod < .001);
  assert.equal(left.musicExpression, null);
  pet.onKeyDown(1);
  const typing = pet.step(.25);
  assert.equal(typing.state, 'typing');
  assert.equal(typing.musicNod, dip);
  pet.setMusic('normal', 60);
  assert.equal(pet.step(.5).musicSway, -left.musicSway);
});

test('Taeyeon keeps a cozy expression and rhythm freezes during privacy and sleep', () => {
  const pet = new PetStateMachine();
  pet.setMusic('taeyeon', 120);
  assert.equal(pet.step(.25).musicExpression, 'cozy');
  assert.equal(pet.step(.5).musicExpression, 'cozy');
  for (const setter of ['setPrivacy', 'setPowerSave']) {
    pet[setter](true);
    const paused = pet.step(1);
    assert.equal(paused.musicBeat, null);
    assert.equal(paused.musicExpression, null);
    assert.equal(paused.musicSway, 0);
    assert.equal(paused.musicNod, 0);
    pet[setter](false);
    assert.equal(pet.step(0).musicBeat, 1.5);
  }
  assert.equal(pet.step(2).musicExpression, 'cozy');
  assert.equal(pet.step(42).musicBeat, null);
  pet.onKeyDown(1);
  assert.equal(pet.step(.1).musicMode, 'taeyeon');
  pet.setMusic('off');
  assert.equal(pet.step(.1).musicBeat, null);
});
