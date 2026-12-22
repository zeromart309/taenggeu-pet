import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, pendingIntent, systemKeys } from '../src/sync/deviceIntent.ts';

function device() {
  const values = new Map(),
    writes = [];
  const storage = { getItem: (key) => values.get(key), setItem: (k, v) => values.set(k, v) };
  let actual = false;
  const adapter = {
    read: async () => actual,
    write: async (key, v) => {
      writes.push([key, v]);
      return (actual = v);
    },
  };
  return { adapter, storage, writes };
}
const intent = { owner: 'alpha', deviceId: 'device1', key: 'autostart', enabled: true, revision: 1000 };
for (const key of systemKeys)
  test(key + ' is inert until confirmation, no repeated prompts after declining', async () => {
    const d = device(),
      i = { ...intent, key };
    const show = (value) => pendingIntent(value, d.adapter, d.storage);
    assert.equal(await show(i), true);
    assert.deepEqual(d.writes, []);
    await decide(i, false, async () => i, d.adapter, d.storage);
    assert.equal(await show({ ...i }), false);
    assert.equal(await show({ ...i, owner: 'beta' }), true);
    assert.equal(await show({ ...i, deviceId: 'device2' }), true);
    const revised = { ...i, revision: 2000 };
    assert.equal(await show(revised), true);
    assert.deepEqual(d.writes, []);
    await decide(revised, true, async () => revised, d.adapter, d.storage);
    await decide(revised, true, async () => revised, d.adapter, d.storage);
    assert.equal(await show(revised), false);
    assert.deepEqual(d.writes, [[key, true]]);
  });
test('unsupported, stale and failed operations do not forge a receipt', async () => {
  const { adapter, storage, writes } = device();
  assert.equal(await pendingIntent(intent, { ...adapter, read: async () => undefined }, storage), false);
  for (const changed of [
    undefined,
    { ...intent, owner: 'beta' },
    { ...intent, revision: 2000 },
    { ...intent, enabled: false },
  ])
    await assert.rejects(
      decide(intent, true, async () => changed, adapter, storage),
      /Stale/,
    );
  await assert.rejects(
    decide(intent, true, async () => intent, { ...adapter, write: async () => false }, storage),
    /not applied/,
  );
  assert.equal(await pendingIntent(intent, adapter, storage), true);
  assert.deepEqual(writes, []);
});
