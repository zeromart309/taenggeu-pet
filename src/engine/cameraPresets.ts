import type { CameraPresetId } from '../state/types';

type Vector = readonly [number, number, number];

type CameraPreset = {
  id: CameraPresetId;
  label: string;
  position: Vector;
  target: Vector;
  radarX: number;
  radarY: number;
  elevation: 'normal' | 'top' | 'low';
};

export const CAMERA_PRESETS: readonly CameraPreset[] = [
  { id: 'classic-desk', label: 'classicDesk', position: [1.9, 1.9, 4.05], target: [-0.13, 0.53, 0.24], radarX: 66, radarY: 74, elevation: 'normal' },
  { id: 'front-closeup', label: 'frontCloseup', position: [0, 1.24, 3.92], target: [-0.06, 0.56, 0.19], radarX: 50, radarY: 78, elevation: 'normal' },
  { id: 'front-left', label: 'cameraFrontLeft', position: [-2.85, 1.75, 3.45], target: [-0.07, 0.50, 0.23], radarX: 19, radarY: 70, elevation: 'normal' },
  { id: 'front-right', label: 'cameraFrontRight', position: [3.1, 1.65, 3.3], target: [-0.07, 0.50, 0.23], radarX: 81, radarY: 70, elevation: 'normal' },
  { id: 'side-left', label: 'cameraSideLeft', position: [-4.15, 1.65, 0.85], target: [-0.04, 0.50, 0.23], radarX: 9, radarY: 49, elevation: 'normal' },
  { id: 'side-right', label: 'cameraSideRight', position: [4.15, 1.65, 0.85], target: [-0.04, 0.50, 0.23], radarX: 91, radarY: 49, elevation: 'normal' },
  { id: 'back-view', label: 'cameraBack', position: [0.05, 2.15, -4.15], target: [-0.06, 0.50, 0.23], radarX: 50, radarY: 12, elevation: 'normal' },
  { id: 'top-down', label: 'topDown', position: [0.08, 3.85, -2.18], target: [-0.06, 0.41, 0.26], radarX: 50, radarY: 32, elevation: 'top' },
  { id: 'low-angle', label: 'cameraDeskLevel', position: [0.45, 0.75, 4.35], target: [-0.06, 0.48, 0.26], radarX: 50, radarY: 94, elevation: 'low' },
  { id: 'corner-peek', label: 'cornerPeek', position: [-1.25, 1.56, 3.85], target: [-0.06, 0.54, 0.22], radarX: 34, radarY: 74, elevation: 'normal' },
];

export function getCameraPresetSpec(value: unknown): CameraPreset {
  return CAMERA_PRESETS.find(({ id }) => id === value) ?? CAMERA_PRESETS[0];
}

export function normalizeCameraPreset(value: unknown): CameraPresetId {
  return getCameraPresetSpec(value).id;
}

// Absolute angles in radians about the selected preset's target.
export type CameraOrbit = { yaw: number; pitch: number };

export function normalizeOrbit(value?: CameraOrbit | null): CameraOrbit | null {
  if (!value || !Number.isFinite(value.yaw) || !Number.isFinite(value.pitch)) return null;
  return {
    yaw: value.yaw % (2 * Math.PI),
    pitch: Math.max(.04, Math.min(1.45, value.pitch)),
  };
}

export class MiddleOrbitGesture {
  private click?: { x: number; y: number; time: number };
  private start?: { x: number; y: number; orbit: CameraOrbit };
  private dragged = false;

  down(x: number, y: number, orbit: CameraOrbit) {
    this.start = { x, y, orbit };
    this.dragged = false;
  }

  move(x: number, y: number) {
    if (!this.start) return null;
    const dx = x - this.start.x;
    const dy = y - this.start.y;
    if (!this.dragged && Math.hypot(dx, dy) <= 5) return null;
    this.dragged = true;
    this.click = undefined;
    return normalizeOrbit({
      yaw: this.start.orbit.yaw - dx * .012,
      pitch: this.start.orbit.pitch + dy * .009,
    });
  }

  up(x: number, y: number, time: number) {
    if (!this.start) return null;
    const orbit = this.move(x, y);
    this.start = undefined;
    if (orbit) return orbit;
    if (this.click && time - this.click.time <= 350 && Math.hypot(x - this.click.x, y - this.click.y) <= 5) {
      this.click = undefined;
      return 'reset' as const;
    }
    this.click = { x, y, time };
    return 'click' as const;
  }

  cancel() {
    this.start = this.click = undefined;
  }
}
