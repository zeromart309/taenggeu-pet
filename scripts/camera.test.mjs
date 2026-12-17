import test from 'node:test';
import assert from 'node:assert/strict';
import { MiddleOrbitGesture, normalizeOrbit } from '../src/engine/cameraPresets.ts';

const initial = { yaw: 0, pitch: .5 };

test('five pixels still clicks, a nearby second release resets only once', () => {
  const gesture = new MiddleOrbitGesture();
  gesture.down(10, 10, initial);
  assert.equal(gesture.move(13, 14), null);
  assert.equal(gesture.up(13, 14, 100), 'click');
  gesture.down(13, 14, initial);
  assert.equal(gesture.up(13, 14, 300), 'reset');
  gesture.down(13, 14, initial);
  assert.equal(gesture.up(13, 14, 400), 'click');
  gesture.down(13, 14, initial);
  assert.equal(gesture.up(13, 14, 800), 'click');
});

test('drag stays latched after returning and cancels double click', () => {
  const gesture = new MiddleOrbitGesture();
  gesture.down(0, 0, initial);
  gesture.up(0, 0, 50);
  gesture.down(0, 0, initial);
  assert.equal(gesture.move(6, 0).yaw, -6 * .012);
  assert.deepEqual(gesture.up(0, 0, 100), initial);
  gesture.down(0, 0, initial);
  assert.equal(gesture.up(0, 0, 120), 'click');
  gesture.down(0, 0, initial);
  gesture.cancel();
  assert.equal(gesture.up(55, 0, 140), null);
});

test('release alone can cross threshold and saved angles round trip safely', () => {
  const gesture = new MiddleOrbitGesture();
  gesture.down(0, 0, initial);
  const orbit = gesture.up(1000, 1000, 100);
  assert.equal(orbit.pitch, 1.45);
  assert.equal(orbit.yaw, -12 % (2 * Math.PI));
  assert.deepEqual(normalizeOrbit(JSON.parse(JSON.stringify(orbit))), orbit);
  assert.equal(normalizeOrbit({ yaw: 2, pitch: -10 }).pitch, .04);
  assert.equal(normalizeOrbit({ yaw: NaN, pitch: 0 }), null);
  assert.equal(normalizeOrbit(undefined), null);
});
