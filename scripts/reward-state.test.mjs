import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fullSets, highlights } from '../src/app/rewardState.ts';
import rewards from '../src/workshop/rewards.json' with { type: 'json' };

test('passport counts complete sets only', () => {
  const parts = new Set(Object.keys(rewards));
  assert.equal(parts.size, 17);
  assert.equal(fullSets(rewards, parts).length, 6);
  parts.delete('pingu-desk');
  assert.equal(fullSets(rewards, parts).length, 5);
  assert.ok(!fullSets(rewards, parts).includes('keyboard-1000'));
});
test('pinned first, recent fills gaps, locked excluded', () => {
  const items = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, unlockedOn: i ? '2026-12-0' + i : null }));
  assert.deepEqual(
    highlights(items, ['a', 'b']).map((a) => a.id),
    ['b', 'e', 'd'],
  );
  assert.deepEqual(
    highlights(items, ['e', 'd', 'b', 'c']).map((a) => a.id),
    ['e', 'd', 'b'],
  );
});
