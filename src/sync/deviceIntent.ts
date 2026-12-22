// Only explicit local actions may call a system adapter. Receipts never leave
// the device, even when the same passport is used on several machines.
export const systemKeys = [
  'autostart',
  'clickThrough',
  'cursorEnabled',
  'cursorRestoreOnQuit',
  'musicHeadphones',
  'audioBeat',
] as const;
export type SystemKey = (typeof systemKeys)[number];
export type Intent = { owner: string; deviceId: string; key: SystemKey; enabled: boolean; revision: number };
export type Adapter = {
  read: (key: SystemKey) => Promise<boolean | undefined>;
  write: (key: SystemKey, enabled: boolean) => Promise<boolean>;
};
type Receipts = Pick<Storage, 'getItem' | 'setItem'>;
function receipt(i: Intent) {
  return 'taenggeu.decision.' + [i.owner, i.deviceId, i.key].join('.');
}
function version(i: Intent) {
  return JSON.stringify([i.enabled, i.revision]);
}

export async function pendingIntent(i: Intent, adapter: Adapter, storage: Receipts) {
  if (storage.getItem(receipt(i)) === version(i)) return false;
  const actual = await adapter.read(i.key);
  if (actual === undefined) return false; // e.g. Windows-only startup on macOS
  if (actual === i.enabled) {
    storage.setItem(receipt(i), version(i));
    return false;
  }
  return true;
}

export async function decide(
  i: Intent,
  allow: boolean,
  current: () => Promise<Intent | undefined>,
  adapter: Adapter,
  storage: Receipts,
) {
  const latest = await current();
  if (!latest || receipt(i) !== receipt(latest) || version(i) !== version(latest))
    throw Error('Stale choice');
  if (storage.getItem(receipt(i)) === version(i)) return;
  if (allow) {
    const actual = await adapter.read(i.key);
    if (actual === undefined) throw Error('Unsupported');
    if (actual !== i.enabled && (await adapter.write(i.key, i.enabled)) !== i.enabled)
      throw Error('System setting not applied');
  }
  storage.setItem(receipt(i), version(i));
}
