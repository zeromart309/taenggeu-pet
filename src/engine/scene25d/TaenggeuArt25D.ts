import type { ExpressionId, WorkshopSlotSelection } from '../../state/types';
import { BUILTIN_PARTS } from '../../workshop/catalog';
import eggProfile from './eggProfile.json';

const GLASSES_CENTER = 0.30;
const GLASSES_RADIUS = 0.264;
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

function fillEllipse(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, rx: number, ry: number,
  rotation: number, fill: string | CanvasGradient,
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.fill();
}

function drawContactShadow(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, rx: number, ry: number, opacity: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shadow.addColorStop(0, `rgba(55, 34, 21, ${opacity})`);
  shadow.addColorStop(0.45, `rgba(55, 34, 21, ${opacity * 0.65})`);
  shadow.addColorStop(1, 'rgba(55, 34, 21, 0)');
  fillEllipse(ctx, 0, 0, 1, 1, 0, shadow);
  ctx.restore();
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

// Draw the calibrated plush egg and its tintable Workshop slots.
export function drawTaenggeu25D(
  ctx: CanvasRenderingContext2D,
  p: ArtRenderParams,
): { crownX: number; crownY: number } {
  const r = p.radius;
  const u = r * 0.78;
  const isBaked = p.slots.bodyFinish === 'baked-caramel';
  const rotZ = p.leanZ - p.bodyLookX * 0.06 + p.dragTiltZ + p.wobble + p.previewYaw * 0.14;
  const pitchY = p.leanX * 0.45 - p.bodyLookY * 0.09 + p.dragTiltX * 0.6 + p.previewPitch * 0.35;

  const anchorX = p.cx + p.bodyLookX * u * 0.07;
  const groundY = p.cy + STANDING_FLOOR * u;
  const pivotY = u * (BODY_HALF_HEIGHT + 0.09 * p.postureBlend);
  const footY = groundY - u * (0.125 + p.postureBlend * 0.02);

  drawContactShadow(ctx, anchorX, groundY, 1.04 * u, 0.16 * u, 0.24);
  const footSeparation = u * (0.345 + p.postureBlend * 0.13);
  for (const side of [-1, 1] as const) {
    drawContactShadow(ctx, anchorX + side * footSeparation, groundY, 0.33 * u, 0.075 * u, 0.26);
  }

  const drawFeet = () => {
    for (const side of [-1, 1] as const) {
      const fx = anchorX + side * footSeparation;
      const foot = ctx.createRadialGradient(fx - 0.10 * u, footY + 0.016 * u, 0,
        fx, footY, 0.32 * u);
      foot.addColorStop(0, isBaked ? '#ffdbb9' : '#fffefd');
      foot.addColorStop(0.56, isBaked ? '#ecc29c' : '#f1eae0');
      foot.addColorStop(1, isBaked ? '#c58960' : '#c8b9a6');
      ctx.save();
      fillEllipse(ctx, fx, footY, u * (0.305 - p.postureBlend * 0.015),
        u * (0.125 + p.postureBlend * 0.02), side * (0.06 + p.postureBlend * 0.16), foot);
      ctx.clip();
      drawContactShadow(ctx, fx - side * 0.08 * u, footY - 0.105 * u,
        0.25 * u, 0.16 * u, 0.26);
      ctx.restore();
    }
  };

  if (p.postureBlend < 0.5) drawFeet();

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.translate(anchorX, p.cy + pivotY);
  ctx.rotate(rotZ);
  // Pose changes the rigid body's placement while the calibrated profile keeps its proportions.
  ctx.translate(0, -BODY_HALF_HEIGHT * u);

  ctx.save();
  traceCalibratedEgg(ctx, u);
  ctx.clip();
  const body = ctx.createRadialGradient(-0.44 * u, -0.52 * u, 0.07 * u,
    -0.15 * u, -0.22 * u, 1.32 * u);
  body.addColorStop(0, isBaked ? '#f5c69b' : '#ffffff');
  body.addColorStop(0.43, isBaked ? '#edb486' : '#fdfcf9');
  body.addColorStop(0.76, isBaked ? '#d9965d' : '#f2ede4');
  body.addColorStop(1, isBaked ? '#c8824c' : '#eae3d8');
  ctx.fillStyle = body;
  ctx.fillRect(-u, -1.15 * u, 2 * u, 2.3 * u);

  // A broad reflected light lifts the shadow-side edge within the contour.
  const bounce = ctx.createLinearGradient(0.55 * u, -0.25 * u, 1.04 * u, -0.10 * u);
  bounce.addColorStop(0, 'rgba(255, 244, 222, 0)');
  bounce.addColorStop(1, isBaked ? 'rgba(255, 219, 173, 0.28)' : 'rgba(255, 255, 255, 0.48)');
  ctx.fillStyle = bounce;
  ctx.fillRect(0, -1.15 * u, u, 2.3 * u);

  // Face aligned 1:1 to taenggeu-fresh-front.png eye & mouth landmarks.
  const yaw = Math.max(-0.55, Math.min(0.55, p.eyeLookX * 0.32 + p.previewYaw * 0.5));
  const pitch = Math.max(-0.42, Math.min(0.42, p.eyeLookY * 0.24 + p.previewPitch * 0.4));
  const faceX = Math.sin(yaw) * 0.57 * u;
  const faceY = -0.135 * u - Math.sin(pitch) * 0.34 * u + pitchY * 0.22 * u;
  const faceScaleX = Math.cos(yaw * 0.62);

  const browY = faceY - 0.65 * u;
  if (isBaked) {
    ctx.save();
    ctx.translate(faceX, browY);
    ctx.scale(faceScaleX * u, u);
    drawTanline(ctx);
    ctx.restore();
  }

  ctx.save();
  ctx.translate(faceX, faceY);
  ctx.scale(faceScaleX * u, u);
  drawCheeks(ctx, p.expression, p.blush);
  drawExpression25D(ctx, p.expression, p.blinkSquish, isBaked ? '#522a17' : '#181412');
  ctx.restore();

  ctx.restore(); // end inner body clip

  // 2. The lower eggshell sits cleanly in the bottom 22% of the silhouette.
  const shellId = p.slots.shell;
  const shellColor = shellId
    ? p.tints[shellId]?.shell ??
      (shellId === 'yellow-jagged-shell'
        ? '#fde8b4'
        : getTintHex(p.tints, shellId, 'shell', '#a36434'))
    : null;
  if (shellColor) {
    drawFrontEggshell25D(ctx, u, shellColor);
  }

  // 3. Headwear pinned strictly to crown/calibrated hood
  const crownLocalX = Math.sin(yaw) * 0.26 * u;
  const crownLocalY = -1.09 * u - Math.sin(pitch) * 0.1 * u;
  if (p.slots.headwear === 'polka-dot-cap') {
    const capColor = getTintHex(p.tints, 'polka-dot-cap', 'cap', '#f3dfb4');
    drawPolkaDotCap25D(ctx, faceX, u, capColor);
  } else if (p.slots.headwear === 'sauna-yangmeori') {
    const towelColor = getTintHex(p.tints, 'sauna-yangmeori', 'towel', '#f7f1e3');
    drawYangmeori25D(ctx, crownLocalX, crownLocalY, u, towelColor);
  }

  // 4. Eyewear perched on the brow/scarf matching taenggeu-baked-egg-front.png.
  if (p.slots.eyewear === 'round-sunglasses') {
    const frameColor = getTintHex(p.tints, 'round-sunglasses', 'frame', '#1b1a1c');
    ctx.save();
    ctx.translate(faceX, browY);
    ctx.scale(faceScaleX, 1);
    drawRoundSunglasses25D(ctx, u, frameColor);
    ctx.restore();
  }

  ctx.restore();

  if (p.postureBlend >= 0.5) drawFeet();

  // Compute world crown position for ParticleFx25D
  const cosR = Math.cos(rotZ);
  const sinR = Math.sin(rotZ);
  const wx = crownLocalX;
  const wy = crownLocalY - u * (BODY_HALF_HEIGHT + (p.slots.headwear ? 0.16 : 0.08));
  const crownWorldX = anchorX + wx * cosR - wy * sinR;
  const crownWorldY = p.cy + pivotY + wx * sinR + wy * cosR;

  return { crownX: crownWorldX, crownY: crownWorldY };
}

function drawTanline(ctx: CanvasRenderingContext2D): void {
  drawTanlinePatch(ctx, 0, -0.02, 0.146, 0.066);
  for (const side of [-1, 1] as const) {
    drawTanlinePatch(ctx, side * GLASSES_CENTER, 0, 0.224, 0.215);
  }
}

function drawTanlinePatch(
  ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number,
): void {
  const imprint = ctx.createRadialGradient(x, y, 0, x, y, rx);
  imprint.addColorStop(0, 'rgba(255, 233, 192, 0.50)');
  imprint.addColorStop(0.84, 'rgba(255, 233, 192, 0.42)');
  imprint.addColorStop(1, 'rgba(255, 233, 192, 0)');
  fillEllipse(ctx, x, y, rx, ry, 0, imprint);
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
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(width, height);
    const cheek = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    cheek.addColorStop(0, '#f4889e');
    cheek.addColorStop(0.52, 'rgba(244, 136, 158, 0.66)');
    cheek.addColorStop(1, 'rgba(244, 136, 158, 0)');
    fillEllipse(ctx, 0, 0, 1, 1, 0, cheek);
    ctx.restore();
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
  embroidery: string,
): void {
  ctx.strokeStyle = embroidery;
  ctx.fillStyle = embroidery;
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
  ctx.fillStyle = embroidery;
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
    ctx.fillStyle = '#f6a39e';
    ctx.fill();
  } else if (expression === 'surprised') {
    ctx.ellipse(0, 0.195, 0.054, 0.062, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f6a39e';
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
): void {
  // Cast a feathered seam shadow onto the body just behind the rim.
  ctx.save();
  traceCalibratedEgg(ctx, u);
  ctx.clip();
  traceShellTopSeam(ctx, u);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(103, 61, 32, 0.07)';
  ctx.lineWidth = 0.084 * u;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(103, 61, 32, 0.15)';
  ctx.lineWidth = 0.040 * u;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  const shell = ctx.createRadialGradient(-0.33 * u, 0.53 * u, 0.03 * u,
    -0.12 * u, 0.49 * u, 1.25 * u);
  shell.addColorStop(0, shadeHex(shellColor, 1.07));
  shell.addColorStop(0.46, shellColor);
  shell.addColorStop(0.78, shadeHex(shellColor, 0.88));
  shell.addColorStop(1, shadeHex(shellColor, 0.74));
  ctx.fillStyle = shell;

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
  ctx.clip();

  traceShellTopSeam(ctx, u);
  const lip = ctx.createLinearGradient(-0.9 * u, 0, 0.9 * u, 0);
  lip.addColorStop(0, 'rgba(255, 252, 238, 0.28)');
  lip.addColorStop(0.4, 'rgba(255, 252, 238, 0.62)');
  lip.addColorStop(1, 'rgba(255, 252, 238, 0.21)');
  ctx.strokeStyle = lip;
  ctx.lineWidth = 0.031 * u;
  ctx.stroke();
  ctx.restore();
}

function drawPolkaDotCap25D(
  ctx: CanvasRenderingContext2D,
  faceX: number,
  u: number,
  capColor: string,
): void {
  ctx.save();
  ctx.scale(u, u);
  const center = (faceX / u) * 0.67;
  const cloth = ctx.createRadialGradient(-0.35, -0.79, 0.08, -0.12, -0.43, 1.28);
  cloth.addColorStop(0, shadeHex(capColor, 1.09));
  cloth.addColorStop(0.51, capColor);
  cloth.addColorStop(0.8, shadeHex(capColor, 0.90));
  cloth.addColorStop(1, shadeHex(capColor, 0.78));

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

  const opening = new Path2D();
  opening.ellipse(center, -0.105, 0.54, 0.525, 0, 0, Math.PI * 2);

  // Face-side ambient shadow underneath the turned fabric edge.
  ctx.save();
  ctx.clip(opening);
  ctx.strokeStyle = 'rgba(90, 53, 27, 0.09)';
  ctx.lineWidth = 0.112;
  ctx.stroke(opening);
  ctx.strokeStyle = 'rgba(90, 53, 27, 0.14)';
  ctx.lineWidth = 0.051;
  ctx.stroke(opening);
  ctx.restore();

  hood.addPath(opening);
  ctx.fillStyle = cloth;
  ctx.fill(hood, 'evenodd');
  ctx.save();
  ctx.clip(hood, 'evenodd');
  const dots = ctx.createLinearGradient(-0.52, -1, 0.62, 0.56);
  dots.addColorStop(0, 'rgba(255, 253, 241, 0.86)');
  dots.addColorStop(1, 'rgba(255, 246, 220, 0.51)');
  ctx.fillStyle = dots;
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 7; col++) {
      const x = (col - 3) * 0.28 + (row % 2) * 0.13;
      const y = -0.98 + row * 0.275;
      ctx.beginPath();
      ctx.ellipse(x, y, 0.048 - Math.abs(x) * 0.018, 0.046, x * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const binding = ctx.createLinearGradient(-0.28, -0.62, 0.33, 0.45);
  binding.addColorStop(0, 'rgba(255, 253, 236, 0.76)');
  binding.addColorStop(0.52, 'rgba(255, 253, 236, 0.39)');
  binding.addColorStop(1, 'rgba(109, 71, 32, 0.17)');
  ctx.strokeStyle = binding;
  ctx.lineWidth = 0.038;
  ctx.stroke(opening);
  ctx.restore();

  // Two padded folds meet under a raised center knot.
  drawContactShadow(ctx, center + 0.013, 0.613, 0.21, 0.071, 0.33);
  for (const side of [-1, 1] as const) {
    const x = center + side * 0.079;
    const loop = ctx.createRadialGradient(x - 0.025, 0.572, 0, x, 0.598, 0.115);
    loop.addColorStop(0, shadeHex(capColor, 1.10));
    loop.addColorStop(0.47, capColor);
    loop.addColorStop(1, shadeHex(capColor, 0.73));
    fillEllipse(ctx, x, 0.596, 0.114, 0.052, side * 0.30, loop);
  }
  drawContactShadow(ctx, center + 0.012, 0.608, 0.092, 0.056, 0.28);
  const knot = ctx.createRadialGradient(center - 0.020, 0.571, 0, center, 0.593, 0.071);
  knot.addColorStop(0, shadeHex(capColor, 1.12));
  knot.addColorStop(0.47, capColor);
  knot.addColorStop(1, shadeHex(capColor, 0.80));
  fillEllipse(ctx, center, 0.590, 0.060, 0.055, 0.16, knot);
  ctx.restore();
}

function drawYangmeori25D(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  u: number,
  towelColor: string,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(u, u);
  drawContactShadow(ctx, 0.02, 0.34, 0.89, 0.18, 0.25);

  const cloth = ctx.createRadialGradient(-0.24, -0.13, 0, 0, 0.10, 0.78);
  cloth.addColorStop(0, shadeHex(towelColor, 1.09));
  cloth.addColorStop(0.52, towelColor);
  cloth.addColorStop(1, shadeHex(towelColor, 0.85));
  ctx.fillStyle = cloth;
  ctx.beginPath();
  ctx.moveTo(-0.74, 0.18);
  ctx.bezierCurveTo(-0.55, -0.24, 0.55, -0.24, 0.74, 0.18);
  ctx.lineTo(0.66, 0.40);
  ctx.quadraticCurveTo(0, 0.15, -0.66, 0.40);
  ctx.closePath();
  ctx.fill();

  // Two overlapping rolls cross over the forehead.
  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.scale(side, 1);
    const fold = ctx.createLinearGradient(-0.12, 0.08, 0.02, 0.34);
    fold.addColorStop(0, shadeHex(towelColor, 1.06));
    fold.addColorStop(0.38, towelColor);
    fold.addColorStop(0.76, shadeHex(towelColor, 0.94));
    fold.addColorStop(1, shadeHex(towelColor, 0.85));
    ctx.beginPath();
    ctx.moveTo(-0.73, 0.24);
    ctx.bezierCurveTo(-0.54, 0.23, -0.24, 0.015, 0.08, 0.055);
    ctx.quadraticCurveTo(0.49, 0.13, 0.73, 0.32);
    ctx.lineTo(0.63, 0.39);
    ctx.bezierCurveTo(0.34, 0.26, 0.05, 0.13, -0.20, 0.21);
    ctx.quadraticCurveTo(-0.52, 0.34, -0.72, 0.36);
    ctx.closePath();
    ctx.fillStyle = fold;
    ctx.fill();
    ctx.restore();
  }

  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate(side * 0.70, 0.27);
    ctx.rotate(side * 0.20);
    drawContactShadow(ctx, -side * 0.026, 0.084, 0.242, 0.213, 0.29);
    const roll = ctx.createRadialGradient(-0.055, -0.10, 0.015, 0.005, 0.002, 0.237);
    roll.addColorStop(0, shadeHex(towelColor, 1.10));
    roll.addColorStop(0.56, towelColor);
    roll.addColorStop(0.85, shadeHex(towelColor, 0.90));
    roll.addColorStop(1, shadeHex(towelColor, 0.80));
    fillEllipse(ctx, 0, 0, 0.213, 0.225, 0, roll);

    const spiral = new Path2D();
    spiral.moveTo(-0.125, 0.121);
    spiral.bezierCurveTo(0.044, 0.249, 0.206, 0.038, 0.133, -0.108);
    spiral.bezierCurveTo(0.062, -0.221, -0.116, -0.119, -0.087, -0.003);
    spiral.bezierCurveTo(-0.071, 0.086, 0.087, 0.070, 0.048, -0.027);
    ctx.lineWidth = 0.052;
    ctx.strokeStyle = 'rgba(112, 85, 57, 0.12)';
    ctx.stroke(spiral);
    ctx.lineWidth = 0.024;
    ctx.strokeStyle = 'rgba(112, 85, 57, 0.19)';
    ctx.stroke(spiral);
    ctx.translate(-0.012, -0.019);
    ctx.lineWidth = 0.028;
    ctx.strokeStyle = 'rgba(255, 254, 243, 0.49)';
    ctx.stroke(spiral);
    ctx.restore();
  }
  ctx.restore();
}

function drawRoundSunglasses25D(
  ctx: CanvasRenderingContext2D,
  u: number,
  frameColor: string,
): void {
  ctx.save();
  ctx.scale(u, u);

  for (const side of [-1, 1] as const) {
    drawContactShadow(ctx, side * GLASSES_CENTER + 0.013, 0.06, 0.32, 0.30, 0.40);
  }

  const acetate = ctx.createLinearGradient(-0.34, -0.23, 0.12, 0.24);
  acetate.addColorStop(0, shadeHex(frameColor, 2.15));
  acetate.addColorStop(0.22, shadeHex(frameColor, 1.30));
  acetate.addColorStop(0.57, frameColor);
  acetate.addColorStop(1, shadeHex(frameColor, 0.58));

  ctx.fillStyle = acetate;
  ctx.beginPath();
  ctx.moveTo(-0.107, -0.063);
  ctx.quadraticCurveTo(0, -0.122, 0.107, -0.063);
  ctx.lineTo(0.102, -0.015);
  ctx.quadraticCurveTo(0, -0.069, -0.102, -0.015);
  ctx.closePath();
  ctx.fill();

  const lensRadius = 0.218;
  for (const side of [-1, 1] as const) {
    const x = side * GLASSES_CENTER;
    fillEllipse(ctx, side * 0.552, -0.031, 0.048, 0.029, side * 0.19, acetate);
    fillEllipse(ctx, side * 0.571, -0.033, 0.012, 0.007, side * 0.19, '#b3a89b');

    const rim = new Path2D();
    rim.arc(x, 0, GLASSES_RADIUS, 0, Math.PI * 2);
    rim.moveTo(x + lensRadius, 0);
    rim.arc(x, 0, lensRadius, 0, Math.PI * 2);
    ctx.fillStyle = acetate;
    ctx.fill(rim, 'evenodd');

    const specular = ctx.createLinearGradient(x - 0.14, -0.19, x + 0.12, 0.17);
    specular.addColorStop(0, 'rgba(255, 246, 232, 0.51)');
    specular.addColorStop(0.48, 'rgba(255, 246, 232, 0.10)');
    specular.addColorStop(1, 'rgba(255, 246, 232, 0)');
    ctx.save();
    ctx.clip(rim, 'evenodd');
    ctx.beginPath();
    ctx.arc(x, 0, GLASSES_RADIUS - 0.010, 0, Math.PI * 2);
    ctx.lineWidth = 0.012;
    ctx.strokeStyle = specular;
    ctx.stroke();
    ctx.restore();

    const lens = ctx.createLinearGradient(x - 0.12, -0.21, x + 0.10, 0.22);
    lens.addColorStop(0, 'rgba(61, 42, 31, 0.91)');
    lens.addColorStop(0.48, 'rgba(36, 25, 18, 0.86)');
    lens.addColorStop(1, 'rgba(32, 22, 16, 0.78)');
    fillEllipse(ctx, x, 0, lensRadius + 0.003, lensRadius + 0.003, 0, lens);

    const reflection = ctx.createLinearGradient(x - 0.09, -0.17, x - 0.03, -0.025);
    reflection.addColorStop(0, 'rgba(255, 246, 232, 0.22)');
    reflection.addColorStop(1, 'rgba(255, 246, 232, 0)');
    ctx.fillStyle = reflection;
    ctx.beginPath();
    ctx.moveTo(x - 0.166, -0.091);
    ctx.bezierCurveTo(x - 0.11, -0.20, x + 0.049, -0.214, x + 0.15, -0.116);
    ctx.bezierCurveTo(x + 0.02, -0.16, x - 0.12, -0.076, x - 0.179, 0.026);
    ctx.quadraticCurveTo(x - 0.194, -0.026, x - 0.166, -0.091);
    ctx.fill();
  }
  ctx.restore();
}
