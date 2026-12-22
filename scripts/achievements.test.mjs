import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { badgeIds, badgeView } from '../src/app/badges.ts';
import { FocusClock, minute } from '../src/state/focus.ts';
import rewards from '../src/workshop/rewards.json' with { type: 'json' };

test('14 unique collectible badges, with three indistinguishable hidden albums', () => {
  assert.equal(badgeIds.length, 14);
  assert.equal(new Set(badgeIds.map(id => badgeView(id, true).src)).size, 14);
  const hidden = badgeIds.filter(id => badgeView(id, false).secret);
  assert.equal(hidden.length, 3);
  assert.equal(new Set(hidden.map(id => badgeView(id, false).src)).size, 1);
  for (const id of hidden) {
    assert.equal(badgeView(id, false).label, '???');
    assert.equal(badgeView(id, true).label, 'achievement.' + id);
    assert.equal(badgeView(id, true).secret, false);
  }
});

test('each badge and both locked states resolve to a transparent 256px WebP', () => {
  const images = badgeIds.map(id => badgeView(id, true).src);
  images.push(badgeView('first-day', false).src, badgeView('album-weekend', false).src);
  assert.equal(new Set(images).size, 16);
  for (const src of images) {
    const bytes = readFileSync(new URL(src));
    assert.equal(bytes.toString('ascii', 8, 16), 'WEBPVP8X', src);
    assert.ok(bytes[20] & 0x10, src);
    assert.equal(bytes.readUIntLE(24, 3) + 1, 256, src);
    assert.equal(bytes.readUIntLE(27, 3) + 1, 256, src);
  }
});

test('old collectible part IDs stay intact under the new album goals', () => {
  for (const [prefix, album, count] of [['winter-', 'letter-to-myself', 3], ['weekend-', 'weekend', 4], ['patchwork-', 'unspecial', 2]]) {
    const parts = Object.keys(rewards).filter(id => id.startsWith(prefix));
    assert.equal(parts.length, count);
    for (const id of parts) assert.equal(rewards[id], 'album-' + album);
  }
  assert.ok(Object.values(rewards).every(id => badgeIds.includes(id)));
});

test('one count per completed timer even when presentation is deferred', () => {
  const clock = new FocusClock();
  clock.command('25', 0, 0);
  clock.command('stop', 0, minute);
  assert.equal(clock.takeCompletion(26 * minute), false);
  let total = 0;
  for (let i = 1; i <= 10; i++) {
    const start = i * 60 * minute;
    clock.command('custom', 3, start);
    assert.equal(clock.takeCompletion(start + 3 * minute - 1), false);
    for (const offset of [3, 4, 5]) total += Number(clock.takeCompletion(start + offset * minute));
    assert.equal(total, i);
    assert.equal(clock.pending(start + 5 * minute), 'complete');
  }
});
