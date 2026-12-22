import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/bridge';
import { cloudText as t } from './copy';

export interface PassportCardOptions {
  nickname: string;
  passportCode: string;
  issuedDate?: string;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawTaenggeuEmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.save();
  ctx.translate(cx, cy);

  // Soft badge circle
  ctx.fillStyle = '#fff3cf';
  ctx.beginPath();
  ctx.arc(0, 0, 74, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e7cf9c';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Egg silhouette
  ctx.fillStyle = '#fffaf0';
  ctx.strokeStyle = '#603a32';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(0, -48);
  ctx.bezierCurveTo(38, -48, 50, 44, 0, 44);
  ctx.bezierCurveTo(-50, 44, -38, -48, 0, -48);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Yellow jagged bottom shell
  ctx.fillStyle = '#ffcb54';
  ctx.beginPath();
  ctx.moveTo(-36, 12);
  ctx.lineTo(-20, 20);
  ctx.lineTo(-8, 12);
  ctx.lineTo(6, 22);
  ctx.lineTo(20, 12);
  ctx.lineTo(36, 18);
  ctx.bezierCurveTo(34, 48, -34, 48, -36, 12);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Cheeks
  ctx.fillStyle = '#ffb5a7';
  ctx.beginPath();
  ctx.ellipse(-20, 1, 6, 3.5, 0, 0, Math.PI * 2);
  ctx.ellipse(20, 1, 6, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Eyes
  ctx.fillStyle = '#603a32';
  ctx.beginPath();
  ctx.arc(-13, -10, 4.2, 0, Math.PI * 2);
  ctx.arc(13, -10, 4.2, 0, Math.PI * 2);
  ctx.fill();

  // Omega smile
  ctx.strokeStyle = '#603a32';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-8, -3);
  ctx.quadraticCurveTo(-4, 4, 0, -1);
  ctx.quadraticCurveTo(4, 4, 8, -3);
  ctx.stroke();

  ctx.restore();
}

export function renderPassportCardCanvas(options: PassportCardOptions): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 760;
  canvas.height = 440;
  const ctx = canvas.getContext('2d')!;

  // Background
  drawRoundedRect(ctx, 12, 12, 736, 416, 28);
  ctx.fillStyle = '#fff9ec';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#704337';
  ctx.stroke();

  // Top warm banner
  drawRoundedRect(ctx, 28, 28, 704, 72, 18);
  ctx.fillStyle = '#ffdf8a';
  ctx.fill();

  ctx.fillStyle = '#603a32';
  ctx.font = '700 26px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText('TAENG-GEU PASSPORT', 52, 73);

  // Emblem
  drawTaenggeuEmblem(ctx, 134, 240);

  // User details
  ctx.fillStyle = '#8d6c5f';
  ctx.font = '600 16px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(t('name'), 244, 156);

  ctx.fillStyle = '#53322a';
  ctx.font = '700 30px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(options.nickname || 'Taenggeu', 244, 196);

  ctx.fillStyle = '#8d6c5f';
  ctx.font = '600 16px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(t('code'), 244, 246);

  // Sync code box
  drawRoundedRect(ctx, 244, 260, 460, 68, 16);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#e6cda0';
  ctx.stroke();

  ctx.fillStyle = '#603a32';
  ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(options.passportCode, 272, 305, 404);

  // Footer metadata
  const dateText = options.issuedDate || new Date().toISOString().slice(0, 10);
  ctx.fillStyle = '#8d6c5f';
  ctx.font = '500 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText(dateText, 244, 366);
  ctx.fillText(t('private'), 244, 396, 462);

  return canvas;
}

export async function savePrivateFile(format: 'json' | 'png', content: string): Promise<void> {
  if (isTauriRuntime) return invoke('save_passport_file', { format, content });
  const link = document.createElement('a');
  link.download = 'taenggeu-private.' + format;
  link.href =
    format === 'png'
      ? 'data:image/png;base64,' + content
      : URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  link.click();
  if (format === 'json') setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
