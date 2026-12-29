// Worker-safe keepsake renderer. Receives only public card fields.
export const CARD_SUBJECT = '泰蛋通行证 · 展示卡';
const WIDTH = 1272;
const HEIGHT = 800;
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
  const chars = [...display];
  const name = chars.length > 14
    ? [chars.slice(0,12).join(''), chars.slice(12).join('')]
    : [display];
  const lines = [
    ['泰蛋通行证', 180, 74, 54, '#462e21'],
    ['T A E N G G E U    /    P A S S P O R T', 786, 96, 22, '#94613b'],
    ['宠物名', 568, 230, 27, '#97613a'],
    ...name.map((line,i) => [line,568,284+i*59,name.length === 1 ? 64 : 46,'#382821']),
    ['公开编号',568,452,26,'#97613a'],
    [serial,568,498,27,'#382821',394],
    ['签发日期',990,452,26,'#97613a'],
    [issued,990,498,30,'#382821'],
    ['展示卡 · 可分享',568,627,24,'#97613a'],
  ];
  const pages = new Map();
  const portraitData = asset(env, portraitName(portrait), 384 * 384 * 4);
  for (const [text] of lines) {
    for (const char of text) {
      const page = char.codePointAt(0) >> 11;
      if (!pages.has(page)) pages.set(page, asset(env, 'font-' + page, 449 * 2048));
    }
  }
  const [avatar, ...fonts] = await Promise.all([portraitData, ...pages.values()]);
  [...pages.keys()].forEach((key, i) => pages.set(key, fonts[i]));
  const c = makeCanvas(WIDTH, HEIGHT);
  c.rect(0, 0, WIDTH, HEIGHT, '#f8e7c5');
  const frame = (x,y,w,h,r,stroke,fill,weight=2) => {
    c.rect(x,y,w,h,stroke,r);
    c.rect(x+weight,y+weight,w-2*weight,h-2*weight,fill,r-weight);
  };
  frame(20,20,1232,760,40,'#b87b40','#fffbf2',3);
  frame(32,32,1208,736,31,'#e4c494','#fffbf2');
  c.rect(82,177,1108,2,'#dbb782');
  // A small egg seal and paired engraving lines use only static brand art.
  c.circle(118,108,38,'#e9a64b');
  c.circle(118,108,34,'#fff3d6');
  c.circle(118,113,21,'#f7bc55');
  c.circle(118,103,18,'#f7bc55');
  for (const x of [110,126]) c.circle(x,111,3,'#5a361e');
  frame(82,222,422,442,30,'#dfb36c','#fff4da');
  frame(94,234,398,418,22,'#ebc98e','#ffebbe');
  for (let y = 0; y < 384; y++) {
    for (let x = 0; x < 384; x++) {
      const offset = (y * 384 + x) * 4;
      c.set(101+x,251+y,avatar.subarray(offset,offset+3),avatar[offset+3]);
    }
  }
  c.rect(568,419,620,2,'#e7cdab');
  c.rect(568,596,620,2,'#e7cdab');
  for (let x=0;x<1108;x++) {
    const wave = Math.sin(x/39)*Math.sin(x/352.4);
    for(let i=-6;i<=6;i++){
      const y=714+Math.round(i*2.6+wave*19*Math.cos(i/3));
      c.set(82+x,y,[199,136,53],125);
    }
  }
  for(let i=0;i<3;i++) c.circle(1140+20*i,642,5,'#d49d54');
  for (const [text, x, y, size, hex, maxWidth] of lines) {
    const glyphs = [...text].map((char) => {
      const cp = char.codePointAt(0);
      const start = (cp % 2048) * 449;
      return pages.get(cp >> 11).subarray(start, start + 449);
    });
    const width = glyphs.reduce((total, g) => total + g[0], 0);
    const scale = Math.min(size / 26, (maxWidth ?? (x === 568 ? 620 : WIDTH - x - 80)) / width);
    let cursor = x;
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
