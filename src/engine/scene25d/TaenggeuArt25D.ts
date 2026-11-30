import type { ExpressionId, WorkshopSlotSelection } from '../../state/types';
import { BUILTIN_PARTS } from '../../workshop/catalog';
import eggProfile from './eggProfile.json';

const INK = '#3b2a24';
const BODY_HALF_HEIGHT = 1.1394;
const STANDING_FLOOR = 1.3206;

export interface ArtRenderParams {
  cx: number;
  cy: number;
  radius: number;
  slots: WorkshopSlotSelection;
  tints: Record<string, Record<string, string>>;
  expression: Exclude<ExpressionId, 'auto'>;
  blinkSquish: number;
  blush: number;
  postureBlend: number;
  eyeLookX: number;
  eyeLookY: number;
  bodyLookX: number;
  bodyLookY: number;
  breath: number;
  squash: number;
  leanX: number;
  leanZ: number;
  dragTiltX: number;
  dragTiltZ: number;
  wobble: number;
  isPrivacy: boolean;
  isSleep: boolean;
  previewYaw: number;
  previewPitch: number;
}

function getTintHex(
  tints: Record<string, Record<string, string>>,
  partId: string | null,
  channelId: string,
  fallback: string,
): string {
  if (!partId) return fallback;
  const custom = tints[partId]?.[channelId];
  if (custom) return custom;
  const meta = BUILTIN_PARTS.find((p) => p.partId === partId);
  const ch = meta?.tintChannels?.find((c) => c.id === channelId);
  return ch?.defaultHex ?? meta?.previewHex ?? fallback;
}

function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `rgb(${r}, ${g}, ${b})`;
}

// The shared meridian runs from crown to body base. Squared-radius
// interpolation keeps the same rounded poles as the Blender latitude mesh.
const eggSide = Array.from({ length: 45 }, (_, index) => {
  const depth = (1 - Math.cos(Math.PI * index / 44)) / 2;
  const next = eggProfile.findIndex(([at]) => at >= depth);
  if (next === 0) return { x: 0, y: -BODY_HALF_HEIGHT };
  const [start, narrow] = eggProfile[next - 1];
  const [end, wide] = eggProfile[next];
  const ratio = (depth - start) / (end - start);
  return {
    x: Math.sqrt(narrow ** 2 * (1 - ratio) + wide ** 2 * ratio),
    y: (2 * depth - 1) * BODY_HALF_HEIGHT,
  };
});
const mirror = ({ x, y }: { x: number; y: number }) => ({ x: -x, y });
const eggOutline = [...eggSide, ...eggSide.slice(1, -1).reverse().map(mirror)];

function traceCalibratedEgg(ctx: CanvasRenderingContext2D, u: number): void {
  const first = eggOutline[0];
  const last = eggOutline[eggOutline.length - 1];
  ctx.beginPath();
  ctx.moveTo((first.x + last.x) * u / 2, (first.y + last.y) * u / 2);
  for (let i = 0; i < eggOutline.length; i++) {
    const point = eggOutline[i];
    const next = eggOutline[(i + 1) % eggOutline.length];
    ctx.quadraticCurveTo(point.x * u, point.y * u,
      (point.x + next.x) * u / 2, (point.y + next.y) * u / 2);
  }
  ctx.closePath();
}

// Draw the upright egg with Kakao line art and tintable Workshop slots.
export function drawTaenggeu25D(
  ctx: CanvasRenderingContext2D,
  p: ArtRenderParams,
): { crownX: number; crownY: number } {
  const r = p.radius;
  const u = r * 0.78;
  const isBaked = p.slots.bodyFinish === 'baked-caramel';
  const outlineW = Math.max(1.5, u * 0.054);
  const scaleX = 1 + p.breath * 0.35 + p.squash * 0.45;
  const scaleY = 1 - p.breath * 0.45 - p.squash * 0.55;
  const rotZ = p.leanZ - p.bodyLookX * 0.06 + p.dragTiltZ + p.wobble + p.previewYaw * 0.14;
  const pitchY = p.leanX * 0.45 - p.bodyLookY * 0.09 + p.dragTiltX * 0.6 + p.previewPitch * 0.35;

  const anchorX = p.cx + p.bodyLookX * u * 0.07;
  const groundY = p.cy + STANDING_FLOOR * u;
  const pivotY = u * (BODY_HALF_HEIGHT + 0.09 * p.postureBlend);
  const footY = groundY - u * (0.125 + p.postureBlend * 0.02);

  // Soft floor contact shadow
  ctx.fillStyle = 'rgba(42, 30, 20, 0.15)';
  ctx.beginPath();
  ctx.ellipse(anchorX, groundY, 0.96 * u, 0.145 * u, 0, 0, Math.PI * 2);
  ctx.fill();

  const drawFeet = () => {
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = outlineW;
    ctx.lineJoin = 'round';
    for (const side of [-1, 1] as const) {
      const fx = anchorX + side * u * (0.345 + p.postureBlend * 0.13);
      ctx.fillStyle = isBaked ? '#ffe5bf' : '#fffdf8';
      ctx.beginPath();
      ctx.ellipse(
        fx,
        footY,
        u * (0.305 - p.postureBlend * 0.015),
        u * (0.125 + p.postureBlend * 0.02),
        side * (0.06 + p.postureBlend * 0.16),
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  };

  if (p.postureBlend < 0.5) drawFeet();

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.translate(anchorX, p.cy + pivotY);
  ctx.rotate(rotZ);
  ctx.scale(scaleX, scaleY);
  ctx.translate(0, -BODY_HALF_HEIGHT * u);

  // 1. Egg Body Base
  traceCalibratedEgg(ctx, u);
  if (isBaked) {
    const baked = ctx.createLinearGradient(-0.55 * u, -u, 0.65 * u, 0.9 * u);
    baked.addColorStop(0, '#ffdbac');
    baked.addColorStop(0.49, '#edb477');
    baked.addColorStop(1, '#cd834f');
    ctx.fillStyle = baked;
  } else {
    ctx.fillStyle = '#ffffff';
  }
  ctx.fill();

  // Clip inner shading + highlight arc + facial features cleanly inside egg contour
  ctx.save();
  traceCalibratedEgg(ctx, u);
  ctx.clip();

  // Subtle right-side cel shadow crescent
  ctx.fillStyle = isBaked ? 'rgba(156, 78, 37, 0.12)' : '#fff5df';
  ctx.beginPath();
  ctx.moveTo(0.78 * u, -0.78 * u);
  ctx.bezierCurveTo(1.20 * u, -0.18 * u, 1.22 * u, 0.92 * u, 0.12 * u, 1.13 * u);
  ctx.bezierCurveTo(0.84 * u, 0.88 * u, 1.04 * u, 0.24 * u, 0.78 * u, -0.78 * u);
  ctx.fill();

  // The reference highlight follows the narrower upper-right shoulder.
  ctx.save();
  ctx.scale(u, u);
  ctx.strokeStyle = isBaked ? '#ffdf9c' : '#f8de89';
  ctx.lineWidth = 0.044;
  ctx.beginPath();
  ctx.moveTo(0.44, -0.91);
  ctx.quadraticCurveTo(0.58, -0.79, 0.66, -0.61);
  ctx.stroke();
  ctx.fillStyle = '#f6d677';
  ctx.beginPath();
  ctx.moveTo(0.705, -0.59);
  ctx.quadraticCurveTo(0.716, -0.536, 0.755, -0.53);
  ctx.quadraticCurveTo(0.716, -0.524, 0.705, -0.47);
  ctx.quadraticCurveTo(0.694, -0.524, 0.655, -0.53);
  ctx.quadraticCurveTo(0.694, -0.536, 0.705, -0.59);
  ctx.fill();
  ctx.restore();

  // Face aligned 1:1 to taenggeu-fresh-front.png eye & mouth landmarks.
  const yaw = Math.max(-0.55, Math.min(0.55, p.eyeLookX * 0.32 + p.previewYaw * 0.5));
  const pitch = Math.max(-0.42, Math.min(0.42, p.eyeLookY * 0.24 + p.previewPitch * 0.4));
  const faceX = Math.sin(yaw) * 0.57 * u;
  const faceY = -0.135 * u - Math.sin(pitch) * 0.34 * u + pitchY * 0.22 * u;
  const faceScaleX = Math.cos(yaw * 0.62);

  ctx.save();
  ctx.translate(faceX, faceY);
  ctx.scale(faceScaleX * u, u);
  drawCheeks(ctx, p.expression, p.blush);
  drawExpression25D(ctx, p.expression, p.blinkSquish);
  ctx.restore();

  ctx.restore(); // end inner body clip

  // Outer crisp silhouette stroke around egg body
  traceCalibratedEgg(ctx, u);
  ctx.strokeStyle = INK;
  ctx.lineWidth = outlineW;
  ctx.stroke();

  // 2. The lower eggshell sits cleanly in the bottom 22% of the silhouette.
  const shellId = p.slots.shell;
  const shellColor = shellId
    ? p.tints[shellId]?.shell ??
      (shellId === 'yellow-jagged-shell'
        ? '#fce79c'
        : getTintHex(p.tints, shellId, 'shell', '#a36434'))
    : null;
  if (shellColor) {
    drawFrontEggshell25D(ctx, u, shellColor, outlineW);
  }

  // 3. Headwear pinned strictly to crown/calibrated hood
  const crownLocalX = Math.sin(yaw) * 0.26 * u;
  const crownLocalY = -1.09 * u - Math.sin(pitch) * 0.1 * u;
  if (p.slots.headwear === 'polka-dot-cap') {
    const capColor = getTintHex(p.tints, 'polka-dot-cap', 'cap', '#f3dfb4');
    drawPolkaDotCap25D(ctx, faceX, u, capColor, outlineW);
  } else if (p.slots.headwear === 'sauna-yangmeori') {
    const towelColor = getTintHex(p.tints, 'sauna-yangmeori', 'towel', '#f7f1e3');
    drawYangmeori25D(ctx, crownLocalX, crownLocalY, u, towelColor, outlineW);
  }

  // 4. Eyewear perched on the brow/scarf matching taenggeu-baked-egg-front.png.
  if (p.slots.eyewear === 'round-sunglasses') {
    const frameColor = getTintHex(p.tints, 'round-sunglasses', 'frame', '#1b1a1c');
    ctx.save();
    ctx.translate(faceX, faceY - 0.65 * u);
    ctx.scale(faceScaleX, 1);
    drawRoundSunglasses25D(ctx, u, frameColor, outlineW);
    ctx.restore();
  }

  ctx.restore();

  if (p.postureBlend >= 0.5) drawFeet();

  // Compute world crown position for ParticleFx25D
  const cosR = Math.cos(rotZ);
  const sinR = Math.sin(rotZ);
  const wx = crownLocalX * scaleX;
  const wy = (crownLocalY - u * (BODY_HALF_HEIGHT + (p.slots.headwear ? 0.16 : 0.08))) * scaleY;
  const crownWorldX = anchorX + wx * cosR - wy * sinR;
  const crownWorldY = p.cy + pivotY + wx * sinR + wy * cosR;

  return { crownX: crownWorldX, crownY: crownWorldY };
}

function drawCheeks(
  ctx: CanvasRenderingContext2D,
  expression: Exclude<ExpressionId, 'auto'>,
  blush: number,
): void {
  if (blush < 0.01) return;
  const shy = expression === 'shy';
  ctx.save();
  ctx.globalAlpha *= blush * (expression === 'cozy' ? 0.62 : 0.92);
  for (const side of [-1, 1] as const) {
    const x = side * 0.42;
    const y = 0.21;
    const width = shy ? 0.15 : 0.125;
    const height = shy ? 0.092 : 0.068;
    ctx.fillStyle = '#f69aa9';
    ctx.beginPath();
    ctx.ellipse(x, y, width, height, 0, 0, Math.PI * 2);
    ctx.fill();
    if (shy) {
      ctx.strokeStyle = '#d6627a';
      ctx.lineWidth = 0.022;
      ctx.beginPath();
      for (const offset of [-0.07, -0.015, 0.04]) {
        ctx.moveTo(x + offset - 0.024, y + 0.032);
        ctx.lineTo(x + offset + 0.03, y - 0.032);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawExpression25D(
  ctx: CanvasRenderingContext2D,
  expression: Exclude<ExpressionId, 'auto'>,
  blinkSquish: number,
): void {
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 0.042;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate(side * 0.29, 0);
    ctx.scale(side, 1);
    ctx.beginPath();
    switch (expression) {
      case 'idle':
        ctx.scale(1, 1 - blinkSquish * 0.87);
        ctx.arc(0, 0, 0.066, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(0.038, -0.03);
        ctx.lineTo(0.086, -0.076);
        ctx.stroke();
        break;
      case 'surprised':
        ctx.arc(0, 0, 0.088, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(-0.024, -0.028, 0.034, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0.032, 0.034, 0.017, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'happy':
        ctx.moveTo(0.07, -0.062);
        ctx.lineTo(-0.054, -0.002);
        ctx.lineTo(0.052, 0.056);
        ctx.stroke();
        break;
      case 'grumpy':
        ctx.lineWidth = 0.052;
        ctx.moveTo(-0.058, 0.036);
        ctx.quadraticCurveTo(0.006, 0.008, 0.072, -0.042);
        ctx.stroke();
        break;
      case 'shy':
        ctx.moveTo(-0.068, -0.044);
        ctx.quadraticCurveTo(-0.018, -0.008, 0.07, 0.032);
        ctx.stroke();
        break;
      case 'cozy':
        ctx.moveTo(-0.068, 0.03);
        ctx.quadraticCurveTo(-0.015, -0.076, 0.06, 0.006);
        ctx.lineTo(0.082, -0.025);
        ctx.stroke();
        break;
      case 'closed':
        ctx.moveTo(-0.065, -0.022);
        ctx.quadraticCurveTo(-0.018, 0.068, 0.056, 0.016);
        ctx.lineTo(0.078, 0.042);
        ctx.stroke();
        break;
    }
    ctx.restore();
  }

  // SignatureMole below viewer-right eye
  ctx.fillStyle = '#251916';
  ctx.beginPath();
  ctx.arc(0.405, 0.12, 0.019, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  if (expression === 'happy') {
    ctx.moveTo(-0.095, 0.15);
    ctx.quadraticCurveTo(-0.052, 0.09, 0, 0.15);
    ctx.quadraticCurveTo(0.062, 0.086, 0.096, 0.15);
    ctx.bezierCurveTo(0.094, 0.32, -0.088, 0.32, -0.095, 0.15);
    ctx.closePath();
    ctx.fillStyle = '#f68e89';
    ctx.fill();
  } else if (expression === 'surprised') {
    ctx.ellipse(0, 0.195, 0.054, 0.062, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f7a49a';
    ctx.fill();
  } else if (expression === 'shy') {
    ctx.moveTo(-0.086, 0.168);
    ctx.quadraticCurveTo(-0.044, 0.122, 0, 0.17);
    ctx.quadraticCurveTo(0.045, 0.21, 0.086, 0.156);
  } else if (expression === 'grumpy') {
    ctx.moveTo(-0.10, 0.194);
    ctx.lineTo(-0.046, 0.13);
    ctx.lineTo(0.008, 0.182);
    ctx.lineTo(0.058, 0.132);
    ctx.lineTo(0.104, 0.192);
  } else {
    ctx.lineWidth = 0.052;
    ctx.moveTo(-0.145, 0.136);
    ctx.bezierCurveTo(-0.088, 0.232, -0.052, 0.19, 0, 0.138);
    ctx.bezierCurveTo(0.058, 0.192, 0.09, 0.226, 0.145, 0.136);
  }
  ctx.stroke();
}

const shellSide = eggSide.filter(({ y }) => y > 0.46)
  .map(({ x, y }) => ({ x: 1.014 * x, y: y + 0.015 }));
const shellEdge = shellSide[0];
const shellOutline = [...shellSide, ...shellSide.slice(0, -1).reverse().map(mirror)];

function traceShellTopSeam(ctx: CanvasRenderingContext2D, u: number): void {
  const { x, y } = shellEdge;
  ctx.beginPath();
  ctx.moveTo(-x * u, y * u);
  ctx.lineTo(-0.89 * u, 0.48 * u);
  ctx.lineTo(-0.66 * u, 0.625 * u);
  ctx.lineTo(-0.39 * u, 0.53 * u);
  ctx.lineTo(-0.17 * u, 0.66 * u);
  ctx.lineTo(0, 0.605 * u);
  ctx.lineTo(0.17 * u, 0.66 * u);
  ctx.lineTo(0.39 * u, 0.53 * u);
  ctx.lineTo(0.66 * u, 0.625 * u);
  ctx.lineTo(0.89 * u, 0.48 * u);
  ctx.lineTo(x * u, y * u);
}

function drawFrontEggshell25D(
  ctx: CanvasRenderingContext2D,
  u: number,
  shellColor: string,
  outlineW: number,
): void {
  ctx.save();
  const h = (BODY_HALF_HEIGHT + 0.012) * u;
  const shell = ctx.createLinearGradient(0, 0.50 * u, 0, h);
  shell.addColorStop(0, shellColor);
  shell.addColorStop(0.72, shellColor);
  shell.addColorStop(1, shadeHex(shellColor, 0.92));

  // Sleek cup hugs 1.012*u along the calibrated lower egg curve
  ctx.fillStyle = shell;
  ctx.strokeStyle = INK;
  ctx.lineWidth = outlineW;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  traceShellTopSeam(ctx, u);
  for (let i = 0; i < shellOutline.length - 1; i++) {
    const point = shellOutline[i];
    const next = shellOutline[i + 1];
    ctx.quadraticCurveTo(point.x * u, point.y * u,
      (point.x + next.x) * u / 2, (point.y + next.y) * u / 2);
  }
  ctx.lineTo(-shellEdge.x * u, shellEdge.y * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPolkaDotCap25D(
  ctx: CanvasRenderingContext2D,
  faceX: number,
  u: number,
  capColor: string,
  outlineW: number,
): void {
  ctx.save();
  ctx.scale(u, u);
  ctx.lineWidth = outlineW / u;
  ctx.strokeStyle = INK;
  const center = (faceX / u) * 0.67;
  const cloth = ctx.createLinearGradient(-0.55, -1.14, 0.65, 0.55);
  cloth.addColorStop(0, shadeHex(capColor, 1.08));
  cloth.addColorStop(0.55, capColor);
  cloth.addColorStop(1, shadeHex(capColor, 0.84));
  ctx.fillStyle = cloth;

  const hood = new Path2D();
  const crown = eggSide.filter(({ y }) => y < 0.48)
    .map(({ x, y }) => ({ x: x * 1.036, y: y - 0.036 }));
  const hoodCrown = [...crown.slice(1).reverse().map(mirror), ...crown];
  hood.moveTo(hoodCrown[0].x, hoodCrown[0].y);
  for (let i = 1; i < hoodCrown.length - 1; i++) {
    const point = hoodCrown[i];
    const next = hoodCrown[i + 1];
    hood.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
  }
  const edge = crown[crown.length - 1];
  hood.lineTo(edge.x, edge.y);
  hood.bezierCurveTo(0.68, 0.54, 0.25, 0.635, 0, 0.61);
  hood.bezierCurveTo(-0.25, 0.635, -0.68, 0.54, -edge.x, edge.y);
  hood.closePath();

  // Generous rounded face window matching taenggeu-baked-egg-front.png
  hood.moveTo(center + 0.54, -0.105);
  hood.ellipse(center, -0.105, 0.54, 0.525, 0, 0, Math.PI * 2);
  ctx.fill(hood, 'evenodd');
  ctx.stroke(hood);

  ctx.save();
  ctx.clip(hood, 'evenodd');
  ctx.fillStyle = 'rgba(255, 252, 239, 0.7)';
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 7; col++) {
      const x = (col - 3) * 0.28 + (row % 2) * 0.13;
      const y = -0.98 + row * 0.275;
      ctx.beginPath();
      ctx.ellipse(x, y, 0.048 - Math.abs(x) * 0.018, 0.046, x * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Chin tie knot kissing the central shell seam
  ctx.fillStyle = cloth;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.ellipse(center - 0.075, 0.60, 0.11, 0.046, -0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(center + 0.075, 0.60, 0.11, 0.046, 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = shadeHex(capColor, 1.03);
  ctx.beginPath();
  ctx.ellipse(center, 0.595, 0.062, 0.056, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawYangmeori25D(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  u: number,
  towelColor: string,
  outlineW: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = INK;
  ctx.lineWidth = outlineW;

  const fold = ctx.createLinearGradient(0, -0.26 * u, 0, 0.42 * u);
  fold.addColorStop(0, shadeHex(towelColor, 1.08));
  fold.addColorStop(0.7, towelColor);
  fold.addColorStop(1, shadeHex(towelColor, 0.82));
  ctx.fillStyle = fold;

  ctx.beginPath();
  ctx.moveTo(-0.74 * u, 0.18 * u);
  ctx.bezierCurveTo(-0.52 * u, -0.34 * u, 0.52 * u, -0.34 * u, 0.74 * u, 0.18 * u);
  ctx.lineTo(0.66 * u, 0.40 * u);
  ctx.quadraticCurveTo(0, 0.12 * u, -0.66 * u, 0.40 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = 'rgba(59, 42, 36, 0.65)';
  ctx.beginPath();
  ctx.moveTo(-0.68 * u, 0.27 * u);
  ctx.quadraticCurveTo(-0.28 * u, 0.19 * u, 0, 0.10 * u);
  ctx.quadraticCurveTo(0.32 * u, 0.20 * u, 0.69 * u, 0.30 * u);
  ctx.stroke();

  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate(side * 0.70 * u, 0.36 * u);
    ctx.scale(side, 1);
    ctx.fillStyle = fold;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.205 * u, 0.24 * u, 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(59, 42, 36, 0.65)';
    ctx.lineWidth = 0.028 * u;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-0.12 * u, 0.13 * u);
    ctx.bezierCurveTo(0.05 * u, 0.28 * u, 0.215 * u, 0.032 * u, 0.145 * u, -0.10 * u);
    ctx.bezierCurveTo(0.05 * u, -0.25 * u, -0.12 * u, -0.095 * u, -0.08 * u, 0.02 * u);
    ctx.bezierCurveTo(-0.038 * u, 0.105 * u, 0.11 * u, 0.032 * u, 0.044 * u, -0.032 * u);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function drawRoundSunglasses25D(
  ctx: CanvasRenderingContext2D,
  u: number,
  frameColor: string,
  outlineW: number,
): void {
  const eyeX = 0.30 * u;
  const eyeY = 0;
  const lensR = 0.232 * u;
  ctx.save();

  ctx.strokeStyle = frameColor;
  ctx.lineWidth = Math.max(2, outlineW * 1.35);
  ctx.beginPath();
  ctx.moveTo(-eyeX + lensR * 0.86, eyeY - 0.015 * u);
  ctx.quadraticCurveTo(0, eyeY - 0.075 * u, eyeX - lensR * 0.86, eyeY - 0.015 * u);
  ctx.moveTo(-eyeX - lensR * 0.92, eyeY - 0.02 * u);
  ctx.lineTo(-0.60 * u, eyeY + 0.03 * u);
  ctx.moveTo(eyeX + lensR * 0.92, eyeY - 0.02 * u);
  ctx.lineTo(0.60 * u, eyeY + 0.03 * u);
  ctx.stroke();

  for (const side of [-1, 1] as const) {
    const lx = side * eyeX;
    const lensGrad = ctx.createLinearGradient(lx - lensR, eyeY - lensR, lx + lensR, eyeY + lensR);
    lensGrad.addColorStop(0, 'rgba(34, 32, 38, 0.90)');
    lensGrad.addColorStop(1, 'rgba(16, 15, 20, 0.80)');
    ctx.fillStyle = lensGrad;
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = outlineW * 1.75;
    ctx.beginPath();
    ctx.arc(lx, eyeY, lensR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = outlineW * 0.55;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.arc(lx, eyeY, lensR * 0.82, 0, Math.PI * 2);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.63)';
    ctx.lineWidth = Math.max(1.5, 0.05 * u);
    ctx.beginPath();
    ctx.moveTo(lx - lensR * 0.65, eyeY - lensR * 0.1);
    ctx.lineTo(lx - lensR * 0.1, eyeY - lensR * 0.65);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}
