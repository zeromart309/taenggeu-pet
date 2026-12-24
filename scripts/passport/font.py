"""Extract packed font masks for the Workers renderer. Run from root with Pillow.
Source: https://github.com/notofonts/noto-cjk/blob/main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Medium.otf
SHA256 ca094f6b0001fb048ca39ddd797a0cdb0179e1e55c6561e111c49c3e6a61d7b7
The atlas is redistributed under the SIL OFL in site/public/passport-art.
"""
from pathlib import Path
from PIL import ImageFont
import sys
import zlib

font = ImageFont.truetype(sys.argv[1], 26, layout_engine=ImageFont.Layout.BASIC)
for page in [0, 4, *range(6, 28), 31]:
    data = bytearray()
    for code in range(page * 2048, (page + 1) * 2048):
        text = chr(code)
        mask, (left, top) = font.getmask2(text, mode='L', anchor='ls')
        pixels = bytearray(28 * 32)
        for y in range(mask.size[1]):
            start = (y + top + 24) * 28
            if start < 0 or start >= len(pixels):
                continue
            for x in range(mask.size[0]):
                if 0 <= x + left + 1 < 28:
                    pixels[start + x + left + 1] = mask[y * mask.size[0] + x] >> 4
        data.append(min(28, round(font.getlength(text))))
        data.extend((a << 4) | b for a, b in zip(pixels[::2], pixels[1::2]))
    Path(f'site/public/passport-art/font-{page}.bin').write_bytes(zlib.compress(data, 9))
