// Commemorative passport card for the "领证纪念卡" email.
// Runs inside a Cloudflare Pages Function (Workers runtime; no canvas, no filesystem):
//   - the card artwork is a plain-string SVG template (palette from src/sync/passportCard.ts:
//     #fff8e9 background, #ffedbd header, #945022 labels, #402c22 text);
//   - the portrait is the real WebP from src/sync/portraits/<name>.webp, copied to
//     site/public/passport-portraits/ so the Pages static bundle serves it; it is sent as
//     an inline attachment (cid:portrait) and referenced by the SVG;
//   - a raster PNG of the same card is also produced with the bundled pure-JS encoder
//     (zlib via CompressionStream('deflate'), stored-block fallback) and sent as the
//     primary inline image (cid:passportCard): most mail clients strip SVG images.
//     If encoding fails, the email still carries the SVG + HTML card text.
// The card deliberately carries NO passport code / password: it is only a keepsake.

const WIDTH = 760;
const HEIGHT = 440;
const DEFAULT_PORTRAIT = 'classic-fresh-taenggeu';
const PORTRAITS = [
  'baked-egg-official',
  'classic-fresh-taenggeu',
  'gingham-wrap',
  'patchwork-egg',
  'pingu-hood',
  'sauna-yangmeori',
  'weekend-scarf',
  'winter-collar',
];

function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function truncate(text, max) {
  const chars = [...String(text || 'Taenggeu')];
  return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join('');
}

function issuedDate(now) {
  return new Date(Number(now) || Date.now()).toISOString().slice(0, 10);
}

export function portraitName(raw) {
  return PORTRAITS.includes(raw) ? raw : DEFAULT_PORTRAIT;
}

/**
 * Build the SVG card. `portraitCid` is the cid: reference of the inline portrait image;
 * pass null to skip the avatar (used when the raster fallback draws without it).
 */
export function buildCardSvg({ nickname, issued, serial, portraitCid = 'portrait' }) {
  const name = truncate(nickname, 18);
  const date = issuedDate(issued);
  const code = truncate(serial || 'TAENGGEU', 16);
  const avatar = portraitCid
    ? `<image xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="cid:${xmlEscape(portraitCid)}" x="50" y="46" width="132" height="132" preserveAspectRatio="xMidYMid slice" clip-path="url(#avatarClip)"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="泰蛋通行证纪念卡">
  <defs>
    <clipPath id="avatarClip"><circle cx="116" cy="112" r="66"/></clipPath>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#fff8e9"/>
  <rect x="14" y="14" width="732" height="412" rx="28" fill="#fffdfa" stroke="#edce96" stroke-width="2"/>
  <rect x="30" y="30" width="700" height="164" rx="19" fill="#ffedbd" stroke="#f6d795" stroke-width="2"/>
  <circle cx="116" cy="112" r="66" fill="#ffd987" stroke="#fffaf2" stroke-width="5"/>
  ${avatar}
  <text x="206" y="84" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="15" font-weight="700" fill="#945022">TAENG-GEU · PASSPORT</text>
  <text x="206" y="132" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="32" font-weight="700" fill="#402c22">${xmlEscape(name)}</text>
  <text x="206" y="164" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="16" font-weight="500" fill="#805332">领证日 · ${xmlEscape(date)}</text>
  <line x1="584" y1="45" x2="584" y2="180" stroke="#c58543" stroke-width="2" stroke-dasharray="5 6"/>
  <g transform="translate(656 112) rotate(9.7)" fill="none" stroke="#945022" stroke-width="1.6">
    <circle r="43"/><circle r="38"/>
    <path d="M12 29a7 7 0 0 1-1-14 10 10 0 0 1 19 2 6 6 0 0 1-1 12Z M16 22l3 3 6-7" transform="translate(-20 -20) scale(1.5)" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <text x="380" y="244" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="19" font-weight="600" fill="#83522c">纪念编号</text>
  <rect x="62" y="258" width="636" height="76" rx="15" fill="#fff9ea" stroke="#eed6ad" stroke-width="2"/>
  <text x="380" y="312" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="39" font-weight="700" fill="#402c22">#${xmlEscape(code)}</text>
  <text x="380" y="366" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="18" font-weight="600" fill="#884719">纪念卡 · 不能用于登录</text>
  <text x="380" y="399" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="16" font-weight="500" fill="#945022">请妥善保存私密口令，切勿分享</text>
</svg>`;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

const encoder = new TextEncoder();

// ---------------------------------------------------------------------------
// Minimal pure-JS PNG encoder (no dependencies, runs in Workers + Node).
// PNG = signature + IHDR + IDAT(deflate of filtered scanlines) + IEND.
// The zlib stream is stored in "stored" (uncompressed) blocks: zero external
// code and 100% deterministic; CompressionStream is not required to create it.
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function zlibStore(raw) {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const out = new Uint8Array(2 + blocks * 5 + raw.length + 4);
  let o = 0;
  out[o++] = 0x78;
  out[o++] = 0x01;
  for (let b = 0; b < blocks; b++) {
    const start = b * 65535;
    const len = Math.min(65535, raw.length - start);
    out[o++] = b === blocks - 1 ? 1 : 0;
    out[o++] = len & 0xff;
    out[o++] = len >>> 8;
    out[o++] = ~len & 0xff;
    out[o++] = (~len >>> 8) & 0xff;
    out.set(raw.subarray(start, start + len), o);
    o += len;
  }
  const view = new DataView(out.buffer);
  view.setUint32(o, adler32(raw));
  return out;
}

async function pngFromRgba(rgba, width, height) {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  let idat;
  try {
    // Workers and Node both ship CompressionStream('deflate'); its output is the zlib
    // wrapper PNG expects. Fall back to stored blocks if unavailable.
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    await writer.write(raw);
    await writer.close();
    idat = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  } catch {
    idat = zlibStore(raw);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const png = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    png.set(p, o);
    o += p.length;
  }
  return png;
}

// Rasterise the card at half resolution (380x220) so the inline PNG stays tiny.
// Rounded rectangles, circles, simple rectangles and a tiny 5x7 bitmap font for
// the Latin/number text; CJK text is omitted in the raster (the SVG + HTML keep it).
const PIXEL_FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '#': ['01010', '01010', '11111', '01010', '11111', '01010', '01010'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '·': ['00000', '00000', '00100', '00000', '00000', '00000', '00000'],
};

function parseHex(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function makeCanvas(width, height) {
  const px = new Uint8Array(width * height * 4);
  const set = (x, y, rgb, alpha = 255) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = (y * width + x) * 4;
    const a = alpha / 255;
    px[o] = Math.round(px[o] * (1 - a) + rgb[0] * a);
    px[o + 1] = Math.round(px[o + 1] * (1 - a) + rgb[1] * a);
    px[o + 2] = Math.round(px[o + 2] * (1 - a) + rgb[2] * a);
    px[o + 3] = 255;
  };
  const rect = (x, y, w, h, hex, radius = 0) => {
    const rgb = parseHex(hex);
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (radius) {
          const dx = Math.max(x + radius - xx, 0, xx - (x + w - 1 - radius));
          const dy = Math.max(y + radius - yy, 0, yy - (y + h - 1 - radius));
          if (dx * dx + dy * dy > radius * radius) continue;
        }
        set(xx, yy, rgb);
      }
    }
  };
  const circle = (cx, cy, r, hex) => {
    const rgb = parseHex(hex);
    for (let yy = cy - r; yy <= cy + r; yy++)
      for (let xx = cx - r; xx <= cx + r; xx++)
        if ((xx - cx) ** 2 + (yy - cy) ** 2 <= r * r) set(xx, yy, rgb);
  };
  const ring = (cx, cy, r, hex, thickness = 1) => {
    const rgb = parseHex(hex);
    for (let yy = cy - r; yy <= cy + r; yy++)
      for (let xx = cx - r; xx <= cx + r; xx++) {
        const d = Math.hypot(xx - cx, yy - cy);
        if (d <= r && d >= r - thickness) set(xx, yy, rgb);
      }
  };
  const text = (value, x, y, scale, hex) => {
    const rgb = parseHex(hex);
    let cursor = x;
    for (const ch of String(value).toUpperCase()) {
      const glyph = PIXEL_FONT[ch] ?? PIXEL_FONT[' '];
      for (let row = 0; row < 7; row++)
        for (let col = 0; col < 5; col++)
          if (glyph[row][col] === '1')
            for (let sy = 0; sy < scale; sy++)
              for (let sx = 0; sx < scale; sx++) set(cursor + col * scale + sx, y + row * scale + sy, rgb);
      cursor += 6 * scale;
    }
  };
  return { px, set, rect, circle, ring, text };
}

/**
 * Render the card as a PNG (half-resolution, no CJK glyphs). Returns null when the
 * runtime lacks the pieces we rely on (kept defensive: the SVG inline image remains).
 */
export async function buildCardPng({ nickname, issued, serial }) {
  try {
    const width = WIDTH / 2;
    const height = HEIGHT / 2;
    const c = makeCanvas(width, height);
    c.rect(0, 0, width, height, '#fff8e9');
    c.rect(7, 7, 366, 206, '#fffdfa', 14);
    c.rect(15, 15, 350, 82, '#ffedbd', 9);
    c.circle(58, 56, 33, '#ffd987');
    c.ring(58, 56, 33, '#fffaf2', 3);
    c.text(truncate(nickname, 16), 103, 38, 2, '#402c22');
    c.text(issuedDate(issued), 103, 62, 1, '#805332');
    c.text('TAENG-GEU PASSPORT', 103, 24, 1, '#945022');
    c.text('#' + truncate(serial || 'TAENGGEU', 16), 190 - 8 * 3, 160, 2, '#402c22');
    c.text('KEEPSAKE ONLY', 170, 190, 1, '#945022');
    return await pngFromRgba(c.px, width, height);
  } catch {
    return null;
  }
}

/**
 * Load a portrait WebP as base64 for inline (cid) embedding.
 * The portraits are published with the site from `site/public/passport-portraits/`
 * (copied from src/sync/portraits so the Functions runtime can serve them):
 *   - Cloudflare Pages: `env.ASSETS.fetch` reads the deployed static bundle;
 *   - Node tests / local dev: `env.PORTRAIT_LOADER(file)` (tests pass a sync reader);
 *   - otherwise a same-origin fetch of the public URL is attempted.
 * Returns null if unavailable so sendCard can still send the HTML card.
 */
export async function loadPortraitBase64(env, name) {
  const file = portraitName(name);
  try {
    if (typeof env?.PORTRAIT_LOADER === 'function') {
      const value = await env.PORTRAIT_LOADER(`${file}.webp`);
      if (value) return value;
    }
  } catch {
    return null;
  }
  const origin = env?.PORTRAIT_ORIGIN || 'https://taenggeu.zeromart.cc.cd';
  const url = `${origin}/passport-portraits/${file}.webp`;
  try {
    const response = await (env?.ASSETS?.fetch ? env.ASSETS.fetch(url) : fetch(url));
    if (!response?.ok) return null;
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.length ? bytesToBase64(buf) : null;
  } catch {
    return null;
  }
}

export async function cardAssets({ nickname, issued, serial, avatarBase64, portrait }) {
  const attachments = [];
  if (avatarBase64) {
    attachments.push({
      filename: `${portraitName(portrait)}.webp`,
      content: avatarBase64,
      contentType: 'image/webp',
      contentId: 'portrait',
    });
  }
  // Best-effort PNG raster of the same card; dropped silently if encoding is unavailable.
  const png = await buildCardPng({ nickname, issued, serial });
  const svg = buildCardSvg({ nickname, issued, serial, portraitCid: avatarBase64 ? 'portrait' : null });
  if (png) {
    attachments.push({
      filename: 'taenggeu-passport-card.png',
      content: bytesToBase64(png),
      contentType: 'image/png',
      contentId: 'passportCard',
    });
  }
  return { svg, pngBase64: png ? bytesToBase64(png) : null, attachments };
}

export const CARD_SUBJECT = '泰蛋通行证 · 领证纪念卡';
