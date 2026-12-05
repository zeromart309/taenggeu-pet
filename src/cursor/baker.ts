import { drawTaenggeu25D, type ArtRenderParams } from '../engine/scene25d/TaenggeuArt25D';
import type {
  AppSettings,
  BakedCursorPack,
  CursorRgbaFrame,
  ExpressionId,
} from '../state/types';
import { resolveCursorAppearance, type ResolvedCursorAppearance } from './catalog';

function createArtParams(
  cx: number,
  cy: number,
  radius: number,
  appearance: ResolvedCursorAppearance,
  expression: Exclude<ExpressionId, 'auto'>,
  eyeLookX: number,
  eyeLookY: number,
): ArtRenderParams {
  return {
    cx,
    cy,
    radius,
    slots: appearance.slots,
    tints: appearance.tints,
    expression,
    blinkSquish: expression === 'closed' ? 1 : 0,
    blush: expression === 'happy' || expression === 'shy' ? 1 : 0.45,
    postureBlend: 0,
    eyeLookX,
    eyeLookY,
    bodyLookX: 0,
    bodyLookY: 0,
    breath: 0,
    squash: 0,
    leanX: 0,
    leanZ: 0,
    dragTiltX: 0,
    dragTiltZ: 0,
    wobble: 0,
    isPrivacy: false,
    isSleep: expression === 'closed',
    previewYaw: 0,
    previewPitch: 0,
  };
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function strokePointer(
  ctx: CanvasRenderingContext2D,
  appearance: ResolvedCursorAppearance,
  width: number,
  stroke: () => void,
): void {
  ctx.lineWidth = width;
  ctx.strokeStyle = appearance.pointerOutlineHex;
  stroke();
  ctx.lineWidth = width * 0.67;
  ctx.strokeStyle = appearance.pointerEdgeHex;
  stroke();
}

function drawArrowTip(
  ctx: CanvasRenderingContext2D,
  size: number,
  appearance: ResolvedCursorAppearance,
): void {
  const s = size / 48;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(2 * s, 2 * s);
  ctx.lineTo(2 * s, 22 * s);
  ctx.lineTo(7.4 * s, 16.8 * s);
  ctx.lineTo(12.2 * s, 24.4 * s);
  ctx.lineTo(15.6 * s, 22.4 * s);
  ctx.lineTo(10.8 * s, 14.8 * s);
  ctx.lineTo(17.8 * s, 14.2 * s);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  strokePointer(ctx, appearance, size * 0.075, () => ctx.stroke());
  ctx.fillStyle = appearance.pointerFillHex;
  ctx.fill();
  ctx.restore();
}

function drawHandBadge(
  ctx: CanvasRenderingContext2D,
  size: number,
  appearance: ResolvedCursorAppearance,
): void {
  const s = size / 48;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(9 * s, 2 * s);
  ctx.quadraticCurveTo(12 * s, 2 * s, 12 * s, 5 * s);
  ctx.lineTo(12 * s, 11 * s);
  ctx.quadraticCurveTo(20 * s, 9 * s, 21 * s, 15 * s);
  ctx.quadraticCurveTo(21 * s, 20 * s, 18 * s, 24 * s);
  ctx.lineTo(10 * s, 24 * s);
  ctx.lineTo(4 * s, 16 * s);
  ctx.quadraticCurveTo(3 * s, 12 * s, 6 * s, 13 * s);
  ctx.lineTo(8 * s, 15 * s);
  ctx.lineTo(8 * s, 4 * s);
  ctx.quadraticCurveTo(8 * s, 2 * s, 9 * s, 2 * s);
  ctx.closePath();
  ctx.lineJoin = 'round';
  strokePointer(ctx, appearance, size * 0.075, () => ctx.stroke());
  ctx.fillStyle = appearance.pointerFillHex;
  ctx.fill();
  ctx.restore();
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<number[]> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    throw new Error('Failed to encode cursor canvas as PNG');
  }
  const buffer = await blob.arrayBuffer();
  return Array.from(new Uint8Array(buffer));
}

function canvasToRgbaFrame(
  canvas: HTMLCanvasElement,
  hotspotX: number,
  hotspotY: number,
): CursorRgbaFrame {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable');
  }
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return {
    width: canvas.width,
    height: canvas.height,
    hotspotX,
    hotspotY,
    rgba: Array.from(image.data),
  };
}

export const CURSOR_ROLES = [
  'Arrow', 'Help', 'AppStarting', 'Wait', 'Cross', 'IBeam', 'NWPen', 'No',
  'SizeNS', 'SizeWE', 'SizeNWSE', 'SizeNESW', 'SizeAll', 'UpArrow', 'Hand', 'Pin', 'Person',
] as const;

export type CursorRole = typeof CURSOR_ROLES[number];
type CompanionMood = 'idle' | 'pressed' | 'dragging' | 'typing' | 'sleep';
type Pose = CursorRole | CompanionMood;
const companionMoods: CompanionMood[] = ['idle', 'pressed', 'dragging', 'typing', 'sleep'];
export const CURSOR_FRAME_MS = 1000 / 6;

const resizeDirections = {
  SizeNS: [0, 1], SizeWE: [1, 0], SizeNWSE: [1, 1], SizeNESW: [1, -1],
} as const;
const gazeVectors: Partial<Record<Pose, [number, number]>> = {
  Help: [-0.7, -0.7], AppStarting: [0.7, 0], Cross: [-0.15, -0.15],
  IBeam: [0.8, 0.25], typing: [0.8, 0.25], NWPen: [0.7, 0.7],
  SizeNS: [0, 1], SizeWE: [1, 0], SizeNWSE: [0.75, 0.75], SizeNESW: [0.75, -0.75],
  SizeAll: [0.8, 0.65], dragging: [0.8, 0.65], UpArrow: [0, -0.95], Pin: [0.7, -0.7],
};
const expressions: Partial<Record<Pose, Exclude<ExpressionId, 'auto'>>> = {
  Help: 'surprised', AppStarting: 'cozy', Wait: 'grumpy', Cross: 'cozy',
  IBeam: 'cozy', typing: 'cozy', NWPen: 'cozy', No: 'grumpy', dragging: 'cozy',
  Hand: 'happy', pressed: 'happy', Pin: 'surprised', Person: 'happy', sleep: 'closed',
};

function frameCount(pose: Pose): number {
  if (pose === 'idle' || pose === 'Arrow') return 24;
  if (pose === 'pressed' || pose === 'sleep') return 1;
  return 8;
}

function drawPet(
  ctx: CanvasRenderingContext2D, appearance: ResolvedCursorAppearance,
  pose: Pose, frame: number, x: number, y: number, radius: number,
): void {
  const phase = frame * Math.PI * 2 / frameCount(pose);
  const blink = pose !== 'sleep' && pose !== 'pressed' && frame === frameCount(pose) - 2;
  const [gazeX, gazeY] = gazeVectors[pose] ?? [0, 0];
  const pulse = Math.sin(phase);
  const gaze = pose === 'SizeAll' || pose === 'dragging'
    ? [gazeX * pulse, gazeY * Math.cos(phase)]
    : [gazeX * pulse, gazeY * ((pose === 'UpArrow' || pose === 'Help') ? 0.7 + 0.3 * pulse : pulse)];
  const expression = blink ? 'closed' : expressions[pose] ?? 'idle';
  const params = createArtParams(x, y, radius, appearance, expression, gaze[0], gaze[1]);
  // Closed eyelids alone convey sleep. The standing outline and rotation stay fixed.
  params.isSleep = false;
  drawTaenggeu25D(ctx, params);
}

function drawRoleGlyph(
  ctx: CanvasRenderingContext2D, appearance: ResolvedCursorAppearance,
  role: CursorRole, size: number, frame: number,
): [number, number] {
  if (role === 'Arrow' || role === 'Help' || role === 'AppStarting') {
    drawArrowTip(ctx, size, appearance);
    if (role === 'Help') {
      ctx.fillStyle = appearance.pointerFillHex;
      ctx.font = `bold ${size * 0.23}px sans-serif`;
      strokePointer(ctx, appearance, size * 0.059, () => ctx.strokeText('?', size * 0.34, size * 0.23));
      ctx.fillText('?', size * 0.34, size * 0.23);
    }
    if (role !== 'AppStarting') return [2 / 48, 2 / 48];
  }
  if (role === 'Hand') {
    drawHandBadge(ctx, size, appearance);
    return [9 / 48, 2 / 48];
  }

  ctx.save();
  ctx.scale(size, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const line = (x: number, y: number, endX: number, endY: number) => {
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
  };
  const arrow = (x: number, y: number, dx: number, dy: number) => {
    line(x - dx * 0.32, y - dy * 0.32, x, y);
    line(x - dx * 0.07 + dy * 0.07, y - dy * 0.07 - dx * 0.07, x, y);
    ctx.lineTo(x - dx * 0.07 - dy * 0.07, y - dy * 0.07 + dx * 0.07);
  };
  const cx = 0.23;
  const cy = 0.25;
  let hotspot: [number, number] = [cx, cy];
  ctx.beginPath();
  switch (role) {
    case 'AppStarting':
      hotspot = [2 / 48, 2 / 48];
      ctx.arc(0.78, 0.26, 0.14, frame * Math.PI / 4, frame * Math.PI / 4 + Math.PI * 1.4);
      break;
    case 'Wait':
      hotspot = [0.5, 0.5];
      ctx.arc(0.5, 0.5, 0.41, frame * Math.PI / 4, frame * Math.PI / 4 + Math.PI * 1.4);
      break;
    case 'Cross':
      line(cx - 0.15, cy, cx + 0.15, cy);
      line(cx, cy - 0.15, cx, cy + 0.15);
      break;
    case 'IBeam':
      line(cx, cy - 0.17, cx, cy + 0.17);
      line(cx - 0.09, cy - 0.17, cx + 0.09, cy - 0.17);
      line(cx - 0.09, cy + 0.17, cx + 0.09, cy + 0.17);
      break;
    case 'NWPen':
      hotspot = [0.09, 0.42];
      line(0.09, 0.42, 0.38, 0.1);
      line(0.14, 0.42, 0.42, 0.12);
      break;
    case 'No':
      ctx.arc(cx, cy, 0.16, 0, Math.PI * 2);
      line(cx - 0.11, cy - 0.11, cx + 0.11, cy + 0.11);
      break;
    case 'SizeNS': case 'SizeWE': case 'SizeNWSE': case 'SizeNESW': {
      const [dx, dy] = resizeDirections[role];
      arrow(cx + dx * 0.16, cy + dy * 0.16, dx, dy);
      arrow(cx - dx * 0.16, cy - dy * 0.16, -dx, -dy);
      break;
    }
    case 'SizeAll':
      for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
        arrow(cx + dx * 0.16, cy + dy * 0.16, dx, dy);
      }
      break;
    case 'UpArrow':
      hotspot = [cx, 0.08];
      arrow(cx, 0.08, 0, -1);
      break;
    case 'Pin':
      hotspot = [cx, 0.42];
      ctx.moveTo(cx, 0.42);
      ctx.quadraticCurveTo(0.00, 0.17, 0.15, 0.10);
      ctx.quadraticCurveTo(cx, 0.035, 0.31, 0.10);
      ctx.quadraticCurveTo(0.46, 0.17, cx, 0.42);
      ctx.moveTo(cx + 0.04, 0.18);
      ctx.arc(cx, 0.18, 0.04, 0, Math.PI * 2);
      break;
    case 'Person':
      ctx.arc(cx, 0.13, 0.07, 0, Math.PI * 2);
      ctx.moveTo(0.10, 0.40);
      ctx.lineTo(0.10, 0.34);
      ctx.bezierCurveTo(0.10, 0.225, 0.36, 0.225, 0.36, 0.34);
      ctx.lineTo(0.36, 0.40);
      ctx.closePath();
      break;
  }
  strokePointer(ctx, appearance, 0.103, () => ctx.stroke());
  ctx.strokeStyle = appearance.pointerFillHex;
  ctx.lineWidth = 0.036;
  ctx.stroke();
  ctx.restore();
  return hotspot;
}

function drawRole(
  ctx: CanvasRenderingContext2D, appearance: ResolvedCursorAppearance,
  role: CursorRole, size: number, frame: number,
): [number, number] {
  ctx.clearRect(0, 0, size, size);
  const busy = role === 'Wait';
  const text = role === 'IBeam';
  drawPet(ctx, appearance, role, frame, size * (busy ? 0.5 : 0.64), size * (busy ? 0.52 : 0.62),
    size * (text ? 0.20 : 0.26));
  const [x, y] = drawRoleGlyph(ctx, appearance, role, size, frame);
  return [Math.round(x * size), Math.round(y * size)];
}

export function buildCursorPackSignature(settings: AppSettings): string {
  const appearance = resolveCursorAppearance(settings);
  return JSON.stringify({
    preset: appearance.id, size: settings.cursorSize, keepTextBeam: settings.cursorKeepTextBeam,
    pointerFill: appearance.pointerFillHex, pointerOutline: appearance.pointerOutlineHex, pointerEdge: appearance.pointerEdgeHex,
    slots: appearance.slots, tints: appearance.tints,
  });
}

export async function bakeCursorPack(
  settings: AppSettings, target: 'windows' | 'companion' | 'cape' = 'windows',
): Promise<BakedCursorPack> {
  const appearance = resolveCursorAppearance(settings);
  const logicalSize = Math.min(64, Math.max(24, Math.round(settings.cursorSize || 40)));
  const companionFrames: BakedCursorPack['companionFrames'] = {};
  if (target === 'companion') {
    const size = logicalSize * 2;
    const canvas = makeCanvas(size, size);
    const ctx = canvas.getContext('2d')!;
    for (const mood of companionMoods) {
      const frames = [];
      for (let frame = 0; frame < frameCount(mood); frame++) {
        ctx.clearRect(0, 0, size, size);
        drawPet(ctx, appearance, mood, frame, size * 0.48, size * 0.53, size * 0.34);
        frames.push(await canvasToPngBytes(canvas));
      }
      companionFrames[mood] = frames;
    }
  }

  const size = Math.max(32, logicalSize);
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d')!;
  const bake = (role: CursorRole): CursorRgbaFrame[] => {
    if (target === 'companion' || (role === 'IBeam' && settings.cursorKeepTextBeam)) return [];
    return Array.from({length: frameCount(role)}, (_, frame) => {
      const hotspot = drawRole(ctx, appearance, role, size, frame);
      return canvasToRgbaFrame(canvas, ...hotspot);
    });
  };
  const extraRoleFrames: BakedCursorPack['extraRoleFrames'] = {};
  if (target === 'windows') {
    for (const role of CURSOR_ROLES) {
      if (!['Arrow', 'Hand', 'Wait', 'AppStarting', 'IBeam'].includes(role)) extraRoleFrames[role] = bake(role);
    }
  }

  return {
    signature: buildCursorPackSignature(settings),
    name: appearance.name,
    size: logicalSize,
    companionFrames,
    arrowFrames: bake('Arrow'),
    handFrames: bake('Hand'),
    waitFrames: bake('Wait'),
    appStartingFrames: bake('AppStarting'),
    textFrames: bake('IBeam'),
    extraRoleFrames,
  };
}

export function drawCursorPreviewCanvas(
  canvas: HTMLCanvasElement,
  settings: AppSettings,
  role: CursorRole,
  elapsedMs: number,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const frame = Math.floor(elapsedMs / CURSOR_FRAME_MS) % frameCount(role);
  drawRole(ctx, resolveCursorAppearance(settings), role, canvas.width, frame);
}
