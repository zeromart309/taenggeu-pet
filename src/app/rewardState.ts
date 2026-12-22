export type Achievement = { id: string; current: number; target: number; unlockedOn: string | null };
export type Snapshot = { achievements: Achievement[]; collection: Record<string, number> };

export function pendingParts(data: Snapshot, catalog: Record<string, string>) {
  const earned = new Set(data.achievements.filter((a) => a.unlockedOn).map((a) => a.id));
  return Object.keys(catalog).filter((id) => earned.has(catalog[id]) && !Object.hasOwn(data.collection, id));
}

export async function bounded<T>(request: Promise<T>, ms = 8000): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('Usage request timed out')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// A lost response can follow a successful write. Keep the original baseline
// through retries and never resend a claim without a fresh read.
export async function claimBatch<T extends Snapshot>(
  before: T,
  catalog: Record<string, string>,
  read: () => Promise<T>,
  write: () => Promise<T>,
) {
  const expected = pendingParts(before, catalog);
  let result = await read();
  const pending = pendingParts(result, catalog);
  if (pending.length && pending.join() === expected.join()) {
    try {
      result = await write();
    } catch {
      result = await read();
    }
  }
  const added = expected.filter((id) => Object.hasOwn(result.collection, id));
  return { result, added, changed: pending.join() !== expected.join() };
}
