export interface DeskPointerOffset {
  x: number;
  y: number;
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
}

/**
 * Maps screen-normalized pointer coordinates `(0..1, 0..1)` into the pet's
 * 180-degree-rotated desk frame `(-1..1, -1..1)`.
 *
 * Facing Taenggeu across the desk reverses both lateral motion (moving the
 * user's cursor right shifts Taenggeu's mouse screen-left) and depth motion
 * (pushing the user's cursor up shifts the mouse toward its front/wheel end).
 */
export function mapDeskPointerToStage(nx: number, ny: number): DeskPointerOffset {
  return {
    x: 1 - clamp01(nx) * 2,
    y: 1 - clamp01(ny) * 2,
  };
}
