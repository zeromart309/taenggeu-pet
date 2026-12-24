// Predecode the official WebP portraits for Workers, which have no DOM canvas.
import { execFileSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { writeFileSync, readdirSync } from 'node:fs';

for (const file of readdirSync('site/public/passport-portraits').filter((f) => f.endsWith('.webp'))) {
  const pixels = execFileSync('magick', [
    'site/public/passport-portraits/' + file,
    '-resize',
    '384x384!',
    '-depth',
    '8',
    'rgba:-',
  ]);
  writeFileSync('site/public/passport-art/' + file.replace('.webp', '.bin'), deflateSync(pixels));
}
