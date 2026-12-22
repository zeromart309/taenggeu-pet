export type Achievement = { id: string; current: number; target: number; unlockedOn: string | null };
export type Snapshot = { achievements: Achievement[]; collection: Record<string, number> };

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

export function fullSets(catalog: Record<string, string>, owned: ReadonlySet<string>) {
  const goals = [...new Set(Object.values(catalog))];
  return goals.filter((goal) => Object.entries(catalog).every(([key, id]) => id !== goal || owned.has(key)));
}

export function highlights(items: Achievement[], pins: string[]) {
  const earned = items.filter((a) => a.unlockedOn).sort((a, b) => b.unlockedOn!.localeCompare(a.unlockedOn!));
  const pinned = earned
    .filter((a) => pins.includes(a.id))
    .sort((a, b) => pins.indexOf(a.id) - pins.indexOf(b.id));
  return [...pinned, ...earned.filter((a) => !pins.includes(a.id))].slice(0, 3);
}
