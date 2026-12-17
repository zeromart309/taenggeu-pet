import assert from 'node:assert/strict';
import test from 'node:test';
import { permissionView } from '../src/app/macPermissions.ts';

const initial = {
  platform: 'macos', bundled: true, inputMonitoring: false, accessibility: false, ready: false,
};
const input = (patch, enabled = true) => permissionView({ ...initial, ...patch }, 'input_monitoring', enabled);

test('requesting and opening settings are not grants', () => {
  assert.equal(input({}).button, 'grant');
  const retry = input({ askedInput: true });
  assert.equal(retry.allowed, false);
  assert.equal(retry.button, 'openSystem');
  assert.equal(retry.message, 'permissionRetry');
  assert.equal(permissionView({ ...initial, askedInput: true }, 'accessibility', true).button, 'grant');
});

test('effective listening does not claim the input switch or AX is on', () => {
  assert.equal(input({ ready: true, accessibility: true, hookActive: true }).message, 'listenAvailable');
  assert.equal(permissionView({ ...initial, ready: true, inputMonitoring: true }, 'accessibility', true).allowed, false);
  assert.equal(input({ ready: true, hookActive: false }).message, 'permissionRestart');
  assert.equal(input({ ready: true }, false).message, 'listenAvailable');
  assert.equal(input({ hookActive: true }).allowed, false);
});

test('unbundled development does not advertise terminal permissions as app grants', () => {
  assert.equal(input({ bundled: false, ready: true, hookActive: true }).message, 'permissionBundle');
});
