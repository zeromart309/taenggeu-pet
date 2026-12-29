import { cardName } from '../../site/functions/api/_lib/cardName.js';
import { badgeIds, badgeView } from '../app/badges';
import { cloudText } from './copy';
import type { PassportCardOptions } from './passportCard';

const captions = {
  title: ['陪伴纪念卡', 'Companion Card', '記念カード', '동행 기념 카드'],
  since: ['领证日期', 'Issued on', '発行日', '발급일'],
  together: ['领证至今', 'Days together', '発行から', '발급 후'],
  badges: ['纪念徽章', 'Badges', '記念バッジ', '기념 배지'],
};

const sans = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const ink = '#402b23';
const bronze = '#89522c';

export async function paintKeepsake(
  ctx: CanvasRenderingContext2D,
  options: Extract<PassportCardOptions, { kind: 'display' }>,
) {
  const language = document.documentElement.lang;
  const locale = ['zh-CN', 'en', 'ja', 'ko'].indexOf(language);
  const caption = (key: keyof typeof captions) => captions[key][locale < 0 ? 1 : locale];
  const earned = [...new Set(options.badges)].filter(id => badgeIds.includes(id));
  const pins = await Promise.all(earned.slice(0, 5).map(async id => {
    const image = new Image();
    image.src = badgeView(id, true).src;
    return image.decode().then(() => image, () => null);
  }));

  function spectrum(left: number, top: number, right: number, bottom: number, colors: string[]) {
    const gradient = ctx.createLinearGradient(left, top, right, bottom);
    colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
    return gradient;
  }
  function label(value: string, left: number, baseline: number, width: number, font: string, color = bronze) {
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.fillText(value, left, baseline, width);
  }
  function star(left: number, top: number, size: number, color: string | CanvasGradient) {
    ctx.save();
    ctx.translate(left, top);
    ctx.beginPath();
    ctx.moveTo(0, -size);
    for (let quarter = 0; quarter < 4; quarter++) {
      ctx.quadraticCurveTo(size * .12, -size * .12, size, 0);
      ctx.rotate(Math.PI / 2);
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  const foil = spectrum(0, 0, 1272, 680, [
    '#ae7135', '#ffeaaa', '#fffce6', '#e8a287', '#fbd8f4', '#b1ceee', '#b0e5ce',
    '#fff8bc', '#d3994d', '#fff5c9', '#f4aac0', '#d4c5ff', '#acf2e4', '#ffedaa', '#ae7135',
  ]);
  ctx.fillStyle = foil;
  ctx.fillRect(0, 0, 1272, 800);
  ctx.beginPath();
  ctx.roundRect(16, 16, 1240, 768, 46);
  ctx.fillStyle = spectrum(0, 0, 1150, 800, ['#fff3d9', '#fffdf8', '#fff9ee', '#ffefdf']);
  ctx.fill();
  ctx.strokeStyle = '#ba8343';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(28, 28, 1216, 744, 36);
  ctx.strokeStyle = foil;
  ctx.lineWidth = 4;
  ctx.stroke();

  const small = '600 26px ' + sans;
  const valueFont = 'bold 44px ' + sans;
  star(110, 99, 38, '#cd8440');
  star(138, 79, 12, '#edb750');
  label('Taenggeu', 162, 115, 350, '800 48px ' + sans, ink);
  ctx.textAlign = 'right';
  label(caption('title'), 962, 109, 400, 'bold 30px ' + sans, ink);
  label('/    P A S S P O R T', 1194, 108, 215, small);
  ctx.textAlign = 'left';

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(78, 165, 444, 440, [220, 220, 45, 45]);
  ctx.fillStyle = spectrum(95, 189, 452, 624, ['#ffc5ae', '#ffedab', '#fff9dc', '#c4ece5', '#e3ccfa', '#ffcba2']);
  ctx.fill();
  ctx.strokeStyle = foil;
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.clip();
  ctx.strokeStyle = '#ffffff87';
  ctx.lineWidth = 1.6;
  for (let ring = 0; ring < 34; ring++) {
    ctx.beginPath();
    ctx.ellipse(300, 394, 155 + ring * 4, 234, ring * .083, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.shadowColor = '#87522450';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 16;
  ctx.drawImage(options.portrait, 92, 178, 416, 416);
  ctx.restore();
  star(147, 324, 33, '#fff');
  star(178, 282, 12, '#fff');
  star(447, 487, 29, '#fff');
  star(472, 449, 11, '#fff');

  const name = cardName(options.nickname);
  ctx.font = '800 88px ' + sans;
  const nameSize = Math.max(44, Math.min(88, Math.floor(612 * 88 / ctx.measureText(name).width)));
  label(name, 580, 292, 612, '800 ' + nameSize + 'px ' + sans, ink);
  label(options.serial, 582, 368, 612, '600 36px ui-monospace, Menlo, Consolas, monospace');
  ctx.fillStyle = foil;
  ctx.fillRect(580, 412, 612, 4);
  star(885, 414, 17, '#d8a45d');

  const now = Date.now();
  const first = (options.createdAt ?? 0) * 1000;
  const hasDate = first > 0 && first <= now;
  const date = new Date(hasDate ? first : now).toISOString().slice(0, 10).replaceAll('-', '.');
  label(hasDate ? caption('since') : cloudText('cardDate'), 580, 486, 295, small);
  label(date, 580, 551, 295, valueFont, ink);
  if (hasDate) {
    const days = Math.floor(now / 86400000) - Math.floor(first / 86400000) + 1;
    const duration = new Intl.NumberFormat(language || 'en', { style: 'unit', unit: 'day', unitDisplay: 'long' });
    label(caption('together'), 918, 486, 275, small);
    label(duration.format(days), 918, 551, 275, valueFont, ink);
  }

  ctx.fillStyle = foil;
  ctx.fillRect(78, 644, 1116, 3);
  if (earned.length) {
    label(caption('badges'), 80, 717, 145, small);
    pins.forEach((pin, index) => {
      if (pin) ctx.drawImage(pin, 239 + index * 99, 659, 96, 96);
    });
    if (earned.length > pins.length) label('+' + (earned.length - pins.length), 744, 717, 75, small);
  } else {
    label(cloudText('displayLabel'), 80, 717, 650, small);
  }
  ctx.textAlign = 'right';
  label('Our days together', 1192, 719, 355, 'italic 600 40px Georgia, serif');
  ctx.canvas.setAttribute('role', 'img');
  ctx.canvas.setAttribute('aria-label', [caption('title'), name, cloudText('serial'), options.serial,
    hasDate ? caption('since') : cloudText('cardDate'), date, caption('badges'), earned.length].join(' · '));
}
