import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/bridge';
import { cloudText as t } from './copy';

export interface PassportCardOptions {
  portrait: HTMLImageElement;
  nickname: string;
  passportCode: string;
  issuedDate?: string;
}

export async function renderPassportCardCanvas(
  options: PassportCardOptions,
): Promise<HTMLCanvasElement> {
  const { portrait } = options;
  await portrait.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1520;
  canvas.height = 560;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  const sans = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, 760, 280);
  ctx.beginPath();
  ctx.arc(101, 90, 58, 0, Math.PI * 2);
  ctx.fillStyle = '#ffe6af';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.drawImage(portrait, 43, 32, 116, 116);
  ctx.restore();
  ctx.fillStyle = '#402c22';
  ctx.font = 'bold 34px ' + sans;
  ctx.fillText(options.nickname, 186, 88, 530);
  ctx.font = '500 19px ' + sans;
  ctx.fillStyle = '#805332';
  ctx.fillText(options.issuedDate || new Date().toISOString().slice(0, 10), 186, 122);
  ctx.fillRect(44, 170, 672, 1);
  ctx.fillText(t('confidential'), 44, 204, 670);
  ctx.fillStyle = '#402c22';
  ctx.font = '700 36px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(options.passportCode, 44, 248, 670);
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
