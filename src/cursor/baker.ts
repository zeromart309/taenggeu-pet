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
  wobble = 0,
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
    eyeLookX: 0,
    eyeLookY: 0,
    bodyLookX: 0,
    bodyLookY: 0,
    breath: 0,
    squash: 0,
    leanX: 0,
    leanZ: wobble * 0.25,
    dragTiltX: 0,
    dragTiltZ: wobble,
    wobble,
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

function drawSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    const outerX = Math.cos(angle) * r;
    const outerY = Math.sin(angle) * r;
    const innerAngle = angle + Math.PI / 4;
    const innerX = Math.cos(innerAngle) * (r * 0.34);
    const innerY = Math.sin(innerAngle) * (r * 0.34);
    if (i === 0) ctx.moveTo(outerX, outerY);
    else ctx.lineTo(outerX, outerY);
    ctx.lineTo(innerX, innerY);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawArrowTip(
  ctx: CanvasRenderingContext2D,
  size: number,
  fillHex: string,
  outlineHex: string,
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
  ctx.lineWidth = Math.max(2, 2.8 * s);
  ctx.strokeStyle = outlineHex;
  ctx.stroke();
  ctx.fillStyle = fillHex;
  ctx.fill();
  ctx.restore();
}

function drawHandBadge(
  ctx: CanvasRenderingContext2D,
  size: number,
  fillHex: string,
  outlineHex: string,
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
  ctx.lineWidth = Math.max(2, 2.6 * s);
  ctx.strokeStyle = outlineHex;
  ctx.stroke();
  ctx.fillStyle = fillHex;
  ctx.fill();
  ctx.restore();
}

function drawLeaningPet(
  ctx: CanvasRenderingContext2D,
  appearance: ResolvedCursorAppearance,
  x: number,
  y: number,
  radius: number,
  tilt: number,
  expression: Exclude<ExpressionId, 'auto'>,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  drawTaenggeu25D(ctx, createArtParams(0, 0, radius, appearance, expression));
  ctx.restore();
}

function renderCompanionFrameToCtx(
  ctx: CanvasRenderingContext2D,
  size: number,
  appearance: ResolvedCursorAppearance,
  mode: 'idle' | 'pressed' | 'typing',
): void {
  ctx.clearRect(0, 0, size, size);
  // Align press travel with the arrow's diagonal while keeping the egg outline intact.
  const pose = {
    idle: { x: 0.47, y: 0.49, tilt: -0.46, expression: 'idle' },
    pressed: { x: 0.43, y: 0.45, tilt: -0.54, expression: 'happy' },
    typing: { x: 0.46, y: 0.49, tilt: -0.29, expression: 'cozy' },
  } as const;
  const { x, y, tilt, expression } = pose[mode];
  drawLeaningPet(ctx, appearance, size * x, size * y, size * 0.34, tilt, expression);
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

function renderWindowsArrowFrame(
  appearance: ResolvedCursorAppearance,
  pxSize: number,
  wobble = 0,
  expression: Exclude<ExpressionId, 'auto'> = 'idle',
  progress?: number,
): CursorRgbaFrame {
  const canvas = makeCanvas(pxSize, pxSize);
  const ctx = canvas.getContext('2d')!;
  const radius = pxSize * 0.25;
  const cx = pxSize * 0.41;
  const cy = pxSize * 0.48;

  // Soft white halo helps the mini egg separate cleanly over dark terminals and IDEs.
  ctx.save();
  ctx.shadowColor = 'rgba(255, 255, 255, 0.72)';
  ctx.shadowBlur = Math.max(1.5, pxSize * 0.045);
  drawLeaningPet(ctx, appearance, cx, cy, radius, -0.45 + wobble, expression);
  ctx.restore();

  drawArrowTip(ctx, pxSize, appearance.pointerFillHex, appearance.pointerOutlineHex);
  if (progress !== undefined) drawBusyArc(ctx, pxSize, 0.76, 0.77, 0.11, progress, appearance);
  return canvasToRgbaFrame(canvas, Math.round((2 * pxSize) / 48), Math.round((2 * pxSize) / 48));
}

function renderWindowsHandFrame(
  appearance: ResolvedCursorAppearance,
  pxSize: number,
): CursorRgbaFrame {
  const canvas = makeCanvas(pxSize, pxSize);
  const ctx = canvas.getContext('2d')!;
  ctx.save();
  ctx.shadowColor = 'rgba(255, 255, 255, 0.72)';
  ctx.shadowBlur = Math.max(1.5, pxSize * 0.045);
  drawLeaningPet(ctx, appearance, pxSize * 0.37, pxSize * 0.60, pxSize * 0.24, -0.23, 'happy');
  ctx.restore();
  drawHandBadge(ctx, pxSize, appearance.pointerFillHex, appearance.pointerOutlineHex);
  return canvasToRgbaFrame(canvas, Math.round((9 * pxSize) / 48), Math.round((2 * pxSize) / 48));
}

function drawBusyArc(
  ctx: CanvasRenderingContext2D, size: number, x: number, y: number, radius: number,
  phase: number, appearance: ResolvedCursorAppearance,
): void {
  const angle = (phase - 0.25) * Math.PI * 2;
  ctx.beginPath();
  ctx.arc(x * size, y * size, radius * size, angle, angle + Math.PI * 1.45);
  ctx.lineCap = 'round';
  ctx.strokeStyle = appearance.pointerOutlineHex;
  ctx.lineWidth = Math.max(3, size * 0.074);
  ctx.stroke();
  ctx.strokeStyle = appearance.pointerFillHex;
  ctx.lineWidth = Math.max(1.5, size * 0.038);
  ctx.stroke();
}

function renderWindowsWaitFrame(
  appearance: ResolvedCursorAppearance,
  pxSize: number,
  phase: number,
): CursorRgbaFrame {
  const canvas = makeCanvas(pxSize, pxSize);
  const ctx = canvas.getContext('2d')!;
  const wobble = Math.sin(phase * Math.PI * 2) * 0.16;
  const expression: Exclude<ExpressionId, 'auto'> = phase > 0.45 && phase < 0.7 ? 'closed' : 'cozy';
  drawTaenggeu25D(
    ctx,
    createArtParams(pxSize * 0.5, pxSize * 0.54, pxSize * 0.31, appearance, expression, wobble),
  );
  drawBusyArc(ctx, pxSize, 0.5, 0.5, 0.43, phase, appearance);
  return canvasToRgbaFrame(canvas, Math.round(pxSize / 2), Math.round(pxSize / 2));
}

function renderWindowsTextFrame(appearance: ResolvedCursorAppearance, size: number): CursorRgbaFrame {
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d')!;
  const middle = Math.floor(size / 2);
  const arm = size * 0.13;
  const halfHeight = size * 0.29;
  ctx.beginPath();
  ctx.moveTo(middle, middle - halfHeight);
  ctx.lineTo(middle, middle + halfHeight);
  for (const y of [middle - halfHeight, middle + halfHeight]) {
    ctx.moveTo(middle - arm, y);
    ctx.lineTo(middle + arm, y);
  }
  ctx.lineCap = 'round';
  ctx.strokeStyle = appearance.pointerOutlineHex;
  ctx.lineWidth = Math.max(3, size * 0.073);
  ctx.stroke();
  ctx.strokeStyle = appearance.pointerFillHex;
  ctx.lineWidth = Math.max(1, size * 0.035);
  ctx.stroke();
  drawSparkle(ctx, middle + size * 0.23, middle, size * 0.08, appearance.accentHex);
  return canvasToRgbaFrame(canvas, middle, middle);
}

export function buildCursorPackSignature(settings: AppSettings): string {
  const appearance = resolveCursorAppearance(settings);
  return JSON.stringify({
    mode: settings.cursorSkinMode,
    preset: appearance.id,
    size: settings.cursorSize,
    keepTextBeam: settings.cursorKeepTextBeam,
    slots: appearance.slots,
    tints: appearance.tints,
  });
}

export async function bakeCursorPack(settings: AppSettings): Promise<BakedCursorPack> {
  const appearance = resolveCursorAppearance(settings);
  const signature = buildCursorPackSignature(settings);
  const logicalSize = Math.min(64, Math.max(24, Math.round(settings.cursorSize || 40)));
  // Render Retina 2x companion bitmaps so macOS AppKit NSImage stays crisp.
  const companionPx = Math.min(144, Math.max(64, logicalSize * 2));
  const winPx = Math.min(64, Math.max(32, Math.round(logicalSize * 1.15)));

  const companionCanvas = makeCanvas(companionPx, companionPx);
  const companionCtx = companionCanvas.getContext('2d')!;

  renderCompanionFrameToCtx(companionCtx, companionPx, appearance, 'idle');
  const companionIdlePng = await canvasToPngBytes(companionCanvas);

  renderCompanionFrameToCtx(companionCtx, companionPx, appearance, 'pressed');
  const companionPressedPng = await canvasToPngBytes(companionCanvas);

  renderCompanionFrameToCtx(companionCtx, companionPx, appearance, 'typing');
  const companionTypingPng = await canvasToPngBytes(companionCanvas);

  const cursorSizes = [winPx, Math.round(winPx * 1.5), winPx * 2];
  const arrowFrames = cursorSizes.map((px) => renderWindowsArrowFrame(appearance, px));
  const handFrames = cursorSizes.map((px) => renderWindowsHandFrame(appearance, px));
  const waitFrames = [0, 0.25, 0.5, 0.75].map((phase) =>
    renderWindowsWaitFrame(appearance, winPx, phase),
  );
  const appStartingFrames = [0, 0.25, 0.5, 0.75].map((phase) => {
    const wobble = Math.sin(phase * Math.PI * 2) * 0.1;
    return renderWindowsArrowFrame(appearance, winPx, wobble, 'cozy', phase);
  });

  return {
    signature,
    name: appearance.name,
    size: logicalSize,
    companionIdlePng,
    companionPressedPng,
    companionTypingPng,
    arrowFrames,
    handFrames,
    waitFrames,
    appStartingFrames,
    textFrames: settings.cursorKeepTextBeam ? [] : cursorSizes.map((px) => renderWindowsTextFrame(appearance, px)),
  };
}

export function drawCursorPreviewCanvas(
  canvas: HTMLCanvasElement,
  settings: Pick<
    AppSettings,
    'cursorSkinMode' | 'cursorPresetId' | 'activePreset' | 'slots' | 'tints'
  >,
  companion: boolean,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const appearance = resolveCursorAppearance(settings);
  const size = Math.min(canvas.width, canvas.height);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (companion) {
    const scale = size / 64;
    ctx.save();
    ctx.translate((14 + 7 - 48 * 0.27) * scale, (11 + 11 - 48 * 0.18) * scale);
    renderCompanionFrameToCtx(ctx, 48 * scale, appearance, 'idle');
    ctx.restore();
    ctx.save();
    ctx.translate((14 - 34 * 2 / 48) * scale, (11 - 34 * 2 / 48) * scale);
    drawArrowTip(ctx, 34 * scale, '#1b1715', '#ffffff');
    ctx.restore();
    return;
  }
  const frame = renderWindowsArrowFrame(appearance, size);
  ctx.putImageData(new ImageData(Uint8ClampedArray.from(frame.rgba), size, size), 0, 0);
}
