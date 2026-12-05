import freshAtlas from './art/fresh.png?url';
import bakedAtlas from './art/baked.png?url';
import type { ResolvedCursorAppearance } from './catalog';

// Atlases use a three-by-three grid of 128 px cells. Hotspots are in cell pixels.
const TILE = 128;
const hotSpots = {
  arrow: [16, 16],
  hand: [52, 16],
  text: [58, 64],
  wait: [64, 64],
  progress: [16, 16],
} as const;

type Role = keyof typeof hotSpots;

const rows: Record<Role, readonly number[]> = {
  arrow: [0],
  hand: [1],
  text: [2],
  wait: [3, 4, 5],
  progress: [6, 7, 8],
};

const atlases = new Map<string, Promise<HTMLImageElement>>();

export function loadCursorAtlas(appearance: ResolvedCursorAppearance): Promise<HTMLImageElement> {
  const url = appearance.slots.bodyFinish === 'baked-caramel' ? bakedAtlas : freshAtlas;
  const existing = atlases.get(url);
  if (existing) return existing;
  const image = new Image();
  image.src = url;
  const loaded = image.decode().then(() => image).catch((error) => {
    atlases.delete(url);
    throw error;
  });
  atlases.set(url, loaded);
  return loaded;
}

export function drawAuthoredCursor(
  ctx: CanvasRenderingContext2D, atlas: HTMLImageElement, role: Role, size: number, frame = 0,
): [number, number] {
  const index = rows[role][frame];
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(atlas, (index % 3) * TILE, Math.floor(index / 3) * TILE, TILE, TILE, 0, 0, size, size);
  const [x, y] = hotSpots[role];
  return [Math.round(x * size / TILE), Math.round(y * size / TILE)];
}
