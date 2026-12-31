"""Карта ночных огней для режимов «Закат» и «Ночь»: tiles/night-lights-wide.png и tiles/night-lights-levant.png.

Источник: NASA Black Marble 2016 (Suomi NPP / VIIRS), слой VIIRS_Black_Marble сервиса NASA GIBS, сетка EPSG:3857.
Из цветного снимка остаются только огни: слабый синий фон суши и моря вычитается.
Запуск из корня репозитория: python tools/bake_night_lights.py [папка для скачанных плиток]
"""
import concurrent.futures as cf
import os
import struct
import sys
import urllib.request
import zlib

import numpy as np

URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png'
CACHE = sys.argv[1] if len(sys.argv) > 1 else 'night-tiles'
# имя: зум, x0, y0, x1, y1 (плитки, последние не входят). Те же числа стоят в night-sky.js
RECTS = {
    'wide': (6, 32, 19, 48, 32),
    'levant': (8, 149, 98, 157, 109),
}


def read_png(data):
    """8-битный PNG без чересстрочности (RGB, RGBA или с палитрой) в массив RGB."""
    pos, idat, pal = 8, b'', None
    while pos < len(data):
        n, kind = struct.unpack('>I4s', data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + n]
        pos += 12 + n
        if kind == b'IHDR':
            w, h, depth, ctype, _, _, lace = struct.unpack('>IIBBBBB', body)
            assert depth == 8 and not lace, (depth, lace)
        elif kind == b'PLTE':
            pal = np.frombuffer(body, np.uint8).reshape(-1, 3)
        elif kind == b'IDAT':
            idat += body
    ch = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ctype]
    raw = np.frombuffer(zlib.decompress(idat), np.uint8).reshape(h, 1 + w * ch)
    out = np.zeros((h, w * ch), np.uint8)
    up = np.zeros(w * ch, np.uint8)
    for y in range(h):
        f, line = raw[y, 0], raw[y, 1:]
        if f == 0:
            row = line.copy()
        elif f == 1:
            row = np.cumsum(line.reshape(w, ch), axis=0, dtype=np.uint8).reshape(-1)
        elif f == 2:
            row = line + up
        else:
            r, u, ln = [0] * (w * ch), up.tolist(), line.tolist()
            for i in range(w * ch):
                a = r[i - ch] if i >= ch else 0
                b = u[i]
                if f == 3:
                    p = (a + b) >> 1
                else:
                    c = u[i - ch] if i >= ch else 0
                    e = a + b - c
                    pa, pb, pc = abs(e - a), abs(e - b), abs(e - c)
                    p = a if pa <= pb and pa <= pc else b if pb <= pc else c
                r[i] = (ln[i] + p) & 255
            row = np.array(r, np.uint8)
        out[y] = up = row
    px = out.reshape(h, w, ch)
    if pal is not None:
        return pal[px[..., 0]]
    return px[..., :3] if ch >= 3 else np.repeat(px[..., :1], 3, 2)


def write_png(path, img):
    h, w = img.shape
    diff = np.diff(img, axis=0, prepend=np.zeros((1, w), np.uint8)).astype(np.uint8)
    raw = np.concatenate([np.full((h, 1), 2, np.uint8), diff], 1).tobytes()
    chunk = lambda k, b: struct.pack('>I', len(b)) + k + b + struct.pack('>I', zlib.crc32(k + b))
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def tile(z, x, y):
    path = os.path.join(CACHE, f'{z}_{x}_{y}.png')
    if not os.path.exists(path):
        with urllib.request.urlopen(URL.format(z=z, x=x, y=y), timeout=60) as r:
            data = r.read()
        with open(path, 'wb') as f:
            f.write(data)
    with open(path, 'rb') as f:
        return read_png(f.read()).astype(np.float32) / 255


if __name__ == '__main__':
    os.makedirs(CACHE, exist_ok=True)
    for name, (z, x0, y0, x1, y1) in RECTS.items():
        out = np.zeros(((y1 - y0) * 256, (x1 - x0) * 256, 3), np.float32)
        jobs = [(x, y) for y in range(y0, y1) for x in range(x0, x1)]
        with cf.ThreadPoolExecutor(6) as ex:
            for (x, y), t in zip(jobs, ex.map(lambda q: tile(z, *q), jobs)):
                out[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = t
        r, g, b = out[..., 0], out[..., 1], out[..., 2]
        # Огни жёлто-белые, фон синий: красный канал без доли синего и без светлого песка пустынь
        lum = 0.6 * r + 0.4 * g
        v = np.clip((np.minimum(r, g) - 0.55 * np.minimum(b, 0.5) - 0.13) / 0.62, 0, 1)
        print(name, out.shape, 'median rgb', np.median(out, (0, 1)), 'p99', np.percentile(lum, 99), 'lit', (v > 0.02).mean())
        path = f'tiles/night-lights-{name}.png'
        write_png(path, (v * 63 + 0.5).astype(np.uint8) * 4)  # 64 ступени: на глаз без разницы, файл втрое меньше
        print(path, v.shape, os.path.getsize(path))
