import { cardName } from '../../site/functions/api/_lib/cardName.js';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/bridge';
import { cloudText as t } from './copy';

export type PassportCardOptions = {
  portrait: HTMLImageElement;
  nickname: string;
} & (
  | { kind: 'display'; serial: string; passportCode?: never }
  | { kind: 'private'; passportCode: string }
);

export async function renderPassportCardCanvas(options: PassportCardOptions): Promise<HTMLCanvasElement> {
  const { portrait } = options;
  await portrait.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1272;
  canvas.height = 800;
  const ctx = canvas.getContext('2d')!;
  const sans = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const ink = '#382821';
  const accent = options.kind === 'private' ? '#993f2c' : '#97613a';
  function frame(x: number, y: number, w: number, h: number, radius: number, color: string, fill: string) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  function dot(x: number, y: number, r: number, color: string) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function label(text: string, x: number, y: number, size: number, width: number, color = accent) {
    ctx.fillStyle = color;
    ctx.font = (size > 32 ? 'bold ' : '500 ') + size + 'px ' + sans;
    ctx.fillText(text, x, y, width);
  }
  ctx.fillStyle = '#f8e7c5';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  frame(20, 20, 1232, 760, 40, '#b87b40', '#fffbf2');
  frame(32, 32, 1208, 736, 31, '#e4c494', '#fffbf2');
  dot(118, 108, 38, '#e9a64b');
  dot(118, 108, 34, '#fff3d6');
  dot(118, 113, 21, '#f7bc55');
  dot(118, 103, 18, '#f7bc55');
  for (const x of [110, 126]) dot(x, 111, 3, '#5a361e');
  label(t('idTitle'), 180, 127, 54, 560, ink);
  label('T A E N G G E U    /    P A S S P O R T', 782, 118, 22, 405);
  ctx.fillStyle = '#dbb782';
  ctx.fillRect(82, 177, 1108, 2);
  for (const y of [419, 596]) ctx.fillRect(568, y, 620, 2);
  frame(82, 222, 422, 442, 30, '#dfb36c', '#fff4da');
  frame(94, 234, 398, 418, 22, '#ebc98e', '#ffebbe');
  ctx.drawImage(portrait, 101, 251, 384, 384);
  label(t('name'), 568, 260, 27, 600);
  const name = [...cardName(options.nickname)];
  const lines = name.length > 14 ? [name.slice(0, 12), name.slice(12)] : [name];
  lines.forEach((line, i) => label(line.join(''), 568, 340 + i * 58, lines.length === 1 ? 64 : 46, 620, ink));
  if (options.kind === 'private') {
    label(t('code'), 568, 475, 27, 620);
    ctx.fillStyle = ink;
    ctx.font = '700 46px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(options.passportCode, 568, 548, 620);
    label(t('confidential'), 568, 654, 26, 610);
  } else {
    label(t('serial'), 568, 475, 27, 280);
    label(options.serial, 568, 545, 42, 280, ink);
    label(t('cardDate'), 870, 475, 27, 310);
    label(new Date().toISOString().slice(0, 10), 870, 545, 39, 310, ink);
    label(t('displayLabel'), 568, 654, 26, 550);
    for (const x of [1140, 1160, 1180]) dot(x, 642, 5, '#d49d54');
  }
  ctx.strokeStyle = '#dfb36c';
  ctx.lineWidth = 1;
  for (let i = -6; i <= 6; i++) {
    ctx.beginPath();
    for (let x = 0; x < 1108; x++) {
      const wave = Math.sin(x / 39) * Math.sin(x / 352.4);
      ctx.lineTo(82 + x, 714 + i * 2.6 + wave * 19 * Math.cos(i / 3));
    }
    ctx.stroke();
  }
  return canvas;
}

export async function savePassportFile(format: 'json' | 'png', content: string, display = false): Promise<void> {
  if (isTauriRuntime) return invoke('save_passport_file', { format, content, display });
  const link = document.createElement('a');
  link.download = display ? 'taenggeu-display.png' : 'taenggeu-private.' + format;
  const blob = format === 'png'
    ? new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))], { type: 'image/png' })
    : new Blob([content], { type: 'application/json' });
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
