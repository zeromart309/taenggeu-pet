import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/bridge';
import { cloudText as t } from './copy';

export interface PassportCardOptions {
  portrait: HTMLImageElement;
  nickname: string;
  passportCode: string;
  issuedDate?: string;
  progress?: string;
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

export async function renderPassportCardCanvas(
  options: PassportCardOptions,
): Promise<HTMLCanvasElement> {
  const { portrait } = options;
  await portrait.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1520;
  canvas.height = 880;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  const sans = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke: string) => {
    drawRoundedRect(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  };
  ctx.fillStyle = '#fff8e9';
  ctx.fillRect(0, 0, 760, 440);
  box(14, 14, 732, 412, 28, '#fffdfa', '#edce96');
  box(30, 30, 700, 164, 19, '#ffedbd', '#f6d795');
  ctx.beginPath();
  ctx.arc(116,112,66,0,Math.PI*2);
  ctx.fillStyle='#ffd987';
  ctx.fill();
  ctx.strokeStyle='#fffaf2';
  ctx.lineWidth=5;
  ctx.stroke();
  ctx.drawImage(portrait, 50, 46, 132, 132);
  ctx.fillStyle = '#945022';
  ctx.font = '700 15px ' + sans;
  ctx.fillText('TAENG-GEU  ·  PASSPORT', 206, 79);
  ctx.font = 'bold 32px ' + sans;
  ctx.fillStyle = '#402c22';
  ctx.fillText(options.nickname || 'Taenggeu', 206, 126, 352);
  ctx.font = '500 16px ' + sans;
  ctx.fillStyle = '#805332';
  ctx.fillText(
    t('issued') + '  ·  ' + (options.issuedDate || new Date().toISOString().slice(0, 10)),
    206,
    161,
    355,
  );
  ctx.save();
  ctx.strokeStyle = '#c58543';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 6]);
  ctx.beginPath();
  ctx.moveTo(584, 45);
  ctx.lineTo(584, 180);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.translate(656, 112);
  ctx.rotate(0.17);
  for (const radius of [43, 38]) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.scale(1.5, 1.5);
  ctx.translate(-20, -20);
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D('M12 29a7 7 0 0 1-1-14 10 10 0 0 1 19 2 6 6 0 0 1-1 12Z M16 22l3 3 6-7'));
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.font = '600 19px ' + sans;
  ctx.fillStyle = '#83522c';
  ctx.fillText(t('code'), 380, 240);
  box(62, 258, 636, 76, 15, '#fff9ea', '#eed6ad');
  ctx.fillStyle = '#402c22';
  ctx.font = '700 39px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(options.passportCode, 380, 310, 598);
  ctx.font = '600 18px ' + sans;
  ctx.fillStyle = '#884719';
  if (options.progress) ctx.fillText(options.progress, 380, 366, 636);
  ctx.fillText(t('confidential'), 380, 399, 636);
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
