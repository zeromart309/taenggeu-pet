import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimReward, pendingParts } from '../src/app/rewardState.ts';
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
    claimReward(
      'keyboard-1000',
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
test('unrelated unlock neither blocks nor expands the confirmed card', async () => {
  const newer = {
    ...before,
    achievements: [...before.achievements, { id: 'mouse-500', unlockedOn: '2026-12-18' }],
  };
  let writes = 0;
  const result = await claimReward(
    'keyboard-1000',
    before,
    catalog,
    async () => newer,
    async () => {
      writes++;
      return after;
    },
  );
  assert.equal(result.changed, false);
  assert.equal(writes, 1);
  assert.deepEqual(result.added, ['pingu-hood', 'pingu-desk']);
});
test('failure with unchanged snapshot can be retried', async () => {
  const read = async () => before;
  const result = await claimReward('keyboard-1000', before, catalog, read, async () => {
    throw new Error('failed');
  });
  assert.deepEqual(result.added, []);
  assert.equal(
    (await claimReward('keyboard-1000', before, catalog, read, async () => after)).added.length,
    2,
  );
});

test('native conflict after the preflight read refreshes the batch without auto-retrying', async () => {
  let current = before;
  const calls = [];
  const run = () =>
    claimReward(
      'keyboard-1000',
      current,
      catalog,
      async () => current,
      async (ids) => {
        calls.push(ids);
        if (calls.length === 1) {
          current = { ...before, collection: { ...before.collection, 'pingu-hood': 123 } };
          throw 'reward_list_changed';
        }
        return {
          ...current,
          collection: { ...current.collection, ...Object.fromEntries(ids.map((id) => [id, 999])) },
        };
      },
    );
  const conflict = await run();
  assert.equal(conflict.changed, true);
  assert.deepEqual(conflict.added, []);
  assert.deepEqual(calls, [['pingu-hood', 'pingu-desk']]);
  assert.equal(pendingParts(conflict.result, catalog).length, 1);
  const confirmed = await run();
  assert.deepEqual(confirmed.added, calls[1]);
  assert.equal(confirmed.added.length, 1);
  assert.equal(confirmed.result.collection['pingu-shell'], 0);
});

test('partial concurrent claim is not presented as a successful reveal', async () => {
  const partial = { ...before, collection: { ...before.collection, 'pingu-hood': 999 } };
  const result = await claimReward(
    'keyboard-1000',
    before,
    catalog,
    async () => partial,
    async () => assert.fail('unexpected claim'),
  );
  assert.equal(result.changed, true);
  assert.deepEqual(result.added, []);
});

test('two eligible cards stay independent, including a partial set and a duplicate', async () => {
  let current = {
    ...before,
    achievements: [...before.achievements, { id: 'album-weekend', unlockedOn: '2026-12-18' }],
  };
  const run = (goal) =>
    claimReward(
      goal,
      current,
      catalog,
      async () => current,
      async (ids) => {
        assert.ok(ids.every((id) => catalog[id] === goal));
        current = {
          ...current,
          collection: { ...current.collection, ...Object.fromEntries(ids.map((id) => [id, 456])) },
        };
        return current;
      },
    );
  assert.deepEqual((await run('keyboard-1000')).added, ['pingu-hood', 'pingu-desk']);
  assert.deepEqual((await run('keyboard-1000')).added, []);
  assert.equal(pendingParts(current, catalog, 'album-weekend').length, 4);
  assert.equal((await run('album-weekend')).added.length, 4);
  assert.equal(current.collection['pingu-shell'], 0);
});
