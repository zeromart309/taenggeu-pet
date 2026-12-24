// Worker-safe keepsake renderer. Receives only public card fields.
export const CARD_SUBJECT = '泰蛋通行证 · 领证纪念卡';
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

export function portraitName(raw) {
  return PORTRAITS.includes(raw) ? raw : DEFAULT_PORTRAIT;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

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
    const compressed = new Response(cs.readable).arrayBuffer();
    const writer = cs.writable.getWriter();
    await writer.write(raw);
    await writer.close();
    idat = new Uint8Array(await compressed);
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

function parseHex(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function makeCanvas(width, height) {
  const px = new Uint8Array(width * height * 4);
  const set = (x, y, rgb, alpha = 255) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = (y * width + x) * 4;
    if (alpha === 255) {
      px[o] = rgb[0];
      px[o + 1] = rgb[1];
      px[o + 2] = rgb[2];
      px[o + 3] = 255;
      return;
    }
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
  return { px, set, rect, circle };
}

// Static assets contain no user data. Each page packs 2048 glyphs (advance,
// then 28×32 coverage at four bits per pixel). Only needed pages are read.
async function asset(env, name, size) {
  const path = '/passport-art/' + name + '.bin';
  const response = await env.ASSETS.fetch(new Request('https://taenggeu.zeromart.cc.cd' + path));
  if (!response.ok) throw Error('Missing card art');
  const data = new Uint8Array(
    await new Response(response.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(),
  );
  if (data.length !== size) throw Error('Invalid card art');
  return data;
}

export async function buildCardPng(env, { nickname, issued, serial, portrait }) {
  // Unsupported supplementary glyphs keep a visible placeholder in the PNG.
  // The HTML and text alternatives always preserve the original nickname.
  const display = [...nickname.normalize('NFC')]
    .map((char) => {
      const page = char.codePointAt(0) >> 11;
      return [0, 4, 31].includes(page) || (page >= 6 && page <= 27) ? char : '?';
    })
    .join('');
  const lines = [
    ['TAENGGEU   /   PASSPORT', 230, 56, 18, '#905229'],
    [display, 230, 95, 36, '#402c22'],
    ['领证日   ' + issued, 230, 157, 19, '#80441f'],
    ['纪念编号', 380, 235, 19, '#975523', true],
    ['# ' + serial, 380, 276, 40, '#402c22', true],
    ['泰蛋通行证   ·   纪念卡不能用于登录', 380, 367, 21, '#905229', true],
  ];
  const pages = new Map();
  const portraitData = asset(env, portraitName(portrait), 152 * 152 * 4);
  for (const [text] of lines) {
    for (const char of text) {
      const page = char.codePointAt(0) >> 11;
      if (!pages.has(page)) pages.set(page, asset(env, 'font-' + page, 449 * 2048));
    }
  }
  const [avatar, ...fonts] = await Promise.all([portraitData, ...pages.values()]);
  [...pages.keys()].forEach((key, i) => pages.set(key, fonts[i]));
  const c = makeCanvas(WIDTH, HEIGHT);
  c.rect(0, 0, WIDTH, HEIGHT, '#fff4d9');
  c.rect(13, 13, 734, 414, '#e3b874', 28);
  c.rect(15, 15, 730, 410, '#fffdf7', 26);
  c.rect(30, 30, 700, 185, '#ffedbd', 19);
  c.circle(125, 122, 80, '#fffdf7');
  c.circle(125, 122, 76, '#ffd886');
  for (let y = 0; y < 152; y++)
    for (let x = 0; x < 152; x++) {
      const offset = (y * 152 + x) * 4;
      if ((x - 76) ** 2 + (y - 76) ** 2 <= 76 ** 2)
        c.set(49 + x, 46 + y, avatar.subarray(offset, offset + 3), avatar[offset + 3]);
    }
  c.rect(74, 268, 612, 70, '#fff5da', 16);
  for (let x = 54; x < 710; x += 13) c.rect(x, 351, 7, 2, '#edc991');
  for (const [text, x, y, size, hex, center] of lines) {
    const glyphs = [...text].map((char) => {
      const cp = char.codePointAt(0);
      const start = (cp % 2048) * 449;
      return pages.get(cp >> 11).subarray(start, start + 449);
    });
    const width = glyphs.reduce((total, g) => total + g[0], 0);
    const scale = Math.min(size / 26, 470 / width);
    let cursor = center ? x - (width * scale) / 2 : x;
    const top = Math.round(y + (size / 26 - scale) * 16);
    const color = parseHex(hex);
    for (const glyph of glyphs) {
      const sample = (x, y) => {
        if (x < 0 || y < 0 || x >= 28 || y >= 32) return 0;
        const index = y * 28 + x,
          byte = glyph[1 + (index >> 1)];
        return index % 2 ? byte & 15 : byte >> 4;
      };
      for (let row = 0; row < Math.round(32 * scale); row++) {
        for (let col = 0; col < Math.round(28 * scale); col++) {
          const u = (col + 0.5) / scale - 0.5,
            v = (row + 0.5) / scale - 0.5;
          const ix = Math.floor(u),
            iy = Math.floor(v),
            dx = u - ix,
            dy = v - iy;
          const alpha =
            (1 - dy) * ((1 - dx) * sample(ix, iy) + dx * sample(ix + 1, iy)) +
            dy * ((1 - dx) * sample(ix, iy + 1) + dx * sample(ix + 1, iy + 1));
          if (alpha) c.set(Math.round(cursor) + col, top + row, color, alpha * 17);
        }
      }
      cursor += glyph[0] * scale;
    }
  }
  return bytesToBase64(await pngFromRgba(c.px, WIDTH, HEIGHT));
}
