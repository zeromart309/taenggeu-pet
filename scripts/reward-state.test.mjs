import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimBatch, pendingParts } from '../src/app/rewardState.ts';
import catalog from '../src/workshop/rewards.json' with { type: 'json' };

const before = {
  collection: { 'pingu-shell': 0, 'winter-collar': 123 },
  achievements: [
    { id: 'keyboard-1000', unlockedOn: '2026-12-18' },
    { id: 'album-letter-to-myself', unlockedOn: null },
  ],
};
const after = { ...before, collection: { ...before.collection, 'pingu-hood': 456, 'pingu-desk': 456 } };
test('partial and historical items never enter the claim list', () => {
  assert.deepEqual(pendingParts(before, catalog), ['pingu-hood', 'pingu-desk']);
  assert.deepEqual(pendingParts(after, catalog), []);
});
test('lost write response is reconciled before retry, without another write', async () => {
  let current = before;
  let writes = 0;
  const request = () =>
    claimBatch(
      before,
      catalog,
      async () => current,
      async () => {
        writes++;
        current = after;
        throw new Error('timeout');
      },
    );
  assert.deepEqual((await request()).added, ['pingu-hood', 'pingu-desk']);
  assert.equal((await request()).result.collection['pingu-shell'], 0);
  assert.equal(writes, 1);
});
test('changed inventory requires fresh confirmation', async () => {
  const newer = {
    ...before,
    achievements: [...before.achievements, { id: 'mouse-500', unlockedOn: '2026-12-18' }],
  };
  let writes = 0;
  const result = await claimBatch(
    before,
    catalog,
    async () => newer,
    async () => {
      writes++;
      return after;
    },
  );
  assert.equal(result.changed, true);
  assert.equal(writes, 0);
});
test('failure with unchanged snapshot can be retried', async () => {
  const read = async () => before;
  const result = await claimBatch(before, catalog, read, async () => {
    throw new Error('failed');
  });
  assert.deepEqual(result.added, []);
  assert.equal((await claimBatch(before, catalog, read, async () => after)).added.length, 2);
});

test('native conflict after the preflight read refreshes the batch without auto-retrying', async () => {
  let current = before;
  const calls = [];
  const run = () => claimBatch(current, catalog, async () => current, async (ids) => {
    calls.push(ids);
    if (calls.length === 1) {
      current = { ...before, achievements: [...before.achievements, { id: 'mouse-500', unlockedOn: '2026-12-20' }] };
      throw 'reward_list_changed';
    }
    return { ...current, collection: { ...current.collection, ...Object.fromEntries(ids.map(id => [id, 999])) } };
  });
  const conflict = await run();
  assert.equal(conflict.changed, true);
  assert.deepEqual(conflict.added, []);
  assert.deepEqual(calls, [['pingu-hood', 'pingu-desk']]);
  assert.equal(pendingParts(conflict.result, catalog).length, 5);
  const confirmed = await run();
  assert.deepEqual(confirmed.added, calls[1]);
  assert.equal(confirmed.added.length, 5);
  assert.equal(confirmed.result.collection['pingu-shell'], 0);
});

test('partial concurrent claim is not presented as a successful reveal', async () => {
  const partial = { ...before, collection: { ...before.collection, 'pingu-hood': 999 } };
  const result = await claimBatch(before, catalog, async () => partial, async () => assert.fail('unexpected claim'));
  assert.equal(result.changed, true);
  assert.deepEqual(result.added, []);
});
