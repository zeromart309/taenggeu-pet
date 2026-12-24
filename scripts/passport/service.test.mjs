import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createLab } from './service.mjs';
import fs from 'node:fs';
import { integrate } from './plugin.mjs';
function fixture() {
  const start = Date.parse('2026-12-24T15:55:00Z');
  let time = start;
  const run = createLab(null, () => time);
  function client() {
    const device = randomUUID();
    let token;
    const call = (op, data = {}) => {
      const result = run(op, { device, ...data }, token);
      if (result.token) token = result.token;
      return result;
    };
    function otp(kind, email) {
      call('send', { kind, email });
      return call('mail').mail[0].otp;
    }
    function join(email = 'test@example.test') {
      return call('join', {
        name: '雪',
        zone: 'Asia/Singapore',
        avatar: 'gingham-wrap',
        email,
        otp: otp('join', email),
      });
    }
    return { call, otp, join };
  }
  return { a: client(), b: client(), advance: (h) => (time += h * 3600000), start };
}
test('verification, public card, recovery revokes every older session and code', () => {
  const { a, b } = fixture();
  const email = 'test@example.test';
  assert.throws(() => a.call('join', { email, name: '雪', zone: 'Asia/Singapore' }), /otp/);
  const first = a.join();
  assert.deepEqual(first.fresh, [1]);
  const { mail } = a.call('mail');
  assert.deepEqual(mail[0].card, {
    avatar: 'gingham-wrap',
    name: '雪',
    id: first.profile.id,
    issued: '2026-12-24',
  });
  assert(!JSON.stringify(mail).includes(first.code));
  b.call('login', { code: first.code });
  const otp = a.otp('recover', email);
  const next = a.call('recover', { email, otp });
  assert.notEqual(next.code, first.code);
  assert.deepEqual(next.fresh, []);
  assert.throws(() => a.call('recover', { email, otp }), /otp/);
  assert.throws(() => b.call('visit'), /expired/);
  assert.throws(() => b.call('login', { code: first.code }), /badCode/);
  assert.deepEqual(b.call('login', { code: next.code }).fresh, []);
});
test('dual verification and logged-in lost-mail change with 48 hour deadline', () => {
  const { a, b, advance } = fixture();
  const { code } = a.join();
  let email = 'next@example.test';
  const otp = a.otp('new', email);
  assert.throws(() => a.call('change', { email, otp }), /otp/);
  a.call('change', { email, otp, old: a.otp('old') });
  email = 'last@example.test';
  const data = { email, lost: true, otp: a.otp('new', email) };
  assert.throws(() => b.call('change', { ...data, code }), /expired/);
  assert.throws(() => a.call('change', data), /badCode/);
  a.call('change', { ...data, code });
  assert.equal(a.call('mail').mail[0].to, 'next@example.test');
  advance(47);
  assert.equal(a.call('visit').profile.email, 'next@example.test');
  advance(1);
  assert.equal(a.call('visit').profile.email, email);
});
test('fixed timezone, no sleep backfill, combined offline grants, idempotent retries and two devices', () => {
  const { a, b, advance, start } = fixture();
  const first = a.join();
  b.call('login', { code: first.code });
  advance(1);
  assert.equal(b.call('visit').profile.dates.length, 2);
  advance(24 * 45);
  const visits = Array.from({ length: 28 }, (_, i) => start + (i + 1) * 86400000);
  const combined = a.call('visit', { visits });
  assert.equal(combined.profile.dates.length, 30);
  assert.deepEqual(combined.fresh, [3, 7, 30]);
  assert.deepEqual(a.call('visit', { visits }).fresh, []);
  assert.deepEqual(b.call('visit', { visits }).fresh, []);
  assert.equal(b.call('visit').profile.dates.length, 30);
  a.call('logout');
  assert.deepEqual(a.call('login', { code: first.code }).fresh, []);
});
test('optional details and preferences, permanent rewards and distinct identities', () => {
  const { a, b } = fixture();
  const {
    code,
    profile: { id },
  } = a.join();
  b.call('login', { code });
  const details = { '2026-12-24': { seconds: 600, albumMs: [10, 0, 0] } };
  const preferences = { activePreset: 'test' };
  a.call('sync', { id, rewards: { pin: 1 }, details, preferences });
  const other = b.call('sync', { id });
  assert.equal(other.details, undefined);
  assert.equal(other.preferences, undefined);
  assert.deepEqual(other.profile.rewards, { pin: 1 });
  assert.deepEqual(b.call('sync', { id, share: true, pull: true }).details, details);
  assert.deepEqual(b.call('sync', { id, pull: true }).preferences, preferences);
  assert.deepEqual(a.call('sync', { id, share: true }).details, {});
  b.call('logout');
  assert.deepEqual(b.join('b@example.test').profile.rewards, {});
  assert.throws(() => b.call('sync', { id }), /expired/);
});
test('isolated Vite hooks still match the application', () => {
  for (const path of fs.globSync('src/**/*.ts')) integrate(fs.readFileSync(path, 'utf8'), path);
});
