import { drawTaenggeu25D, type ArtRenderParams } from '../engine/scene25d/TaenggeuArt25D';
import type {
  AppSettings,
  BakedCursorPack,
  CursorRgbaFrame,
  ExpressionId,
} from '../state/types';
import { drawAuthoredCursor, loadCursorAtlas } from './authored';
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
  const atlas = await loadCursorAtlas(appearance);
  const render = (role: Parameters<typeof drawAuthoredCursor>[2], size: number, frame = 0) => {
    const canvas = makeCanvas(size, size);
    const hotspot = drawAuthoredCursor(canvas.getContext('2d')!, atlas, role, size, frame);
    return canvasToRgbaFrame(canvas, ...hotspot);
  };
  const arrowFrames = cursorSizes.map((px) => render('arrow', px));
  const handFrames = cursorSizes.map((px) => render('hand', px));
  const waitFrames = [0, 1, 2].map((frame) => render('wait', winPx, frame));
  const appStartingFrames = [0, 1, 2].map((frame) => render('progress', winPx, frame));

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
    textFrames: settings.cursorKeepTextBeam ? [] : cursorSizes.map((px) => render('text', px)),
  };
}

export async function drawCursorPreviewCanvas(
  canvas: HTMLCanvasElement,
  settings: Pick<AppSettings, 'cursorSkinMode' | 'cursorPresetId' | 'activePreset' | 'slots' | 'tints'>,
): Promise<void> {
  const appearance = resolveCursorAppearance(settings);
  const revision = String(Number(canvas.dataset.cursorPreviewRevision ?? 0) + 1);
  canvas.dataset.cursorPreviewRevision = revision;
  const atlas = await loadCursorAtlas(appearance);
  if (canvas.dataset.cursorPreviewRevision !== revision) return;
  const ctx = canvas.getContext('2d');
  if (ctx) drawAuthoredCursor(ctx, atlas, 'arrow', canvas.width);
}
