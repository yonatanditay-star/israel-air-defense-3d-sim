#!/usr/bin/env python3
"""Скачивает тайлы EOxCloudless (Sentinel-2 cloudless 2024) для Израиля и региона в tiles/eox-s2cloudless-2024/{z}/{y}/{x}.jpg.

Эти тайлы раздаются самим сайтом (Netlify CDN), поэтому карта появляется сразу, без ожидания сервера EOX.
Диапазоны должны совпадать с LOCAL_TILE_RANGES в engine3d.js.
Лицензия данных: CC BY-NC-SA 4.0 (некоммерческое использование, с атрибуцией EOX) — см. ASSETS.md.

Запуск из корня репозитория:  python3 tools/bake_eox_tiles.py
"""
import concurrent.futures
import os
import time
import urllib.request

LAYER = 's2cloudless-2024_3857'
URL = 'https://tiles.maps.eox.at/wmts/1.0.0/' + LAYER + '/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg'
OUT = os.path.join('tiles', 'eox-s2cloudless-2024')

# z: (x0, x1, y0, y1) включительно — те же значения, что LOCAL_TILE_RANGES в engine3d.js
RANGES = {
    4: (6, 12, 3, 8),
    5: (17, 21, 11, 14),
    6: (35, 43, 22, 29),
    7: (71, 84, 46, 56),
    8: (146, 163, 95, 110),
    9: (295, 317, 197, 216),
    10: (598, 627, 398, 430),
    11: (1210, 1235, 816, 852),
    12: (2433, 2459, 1641, 1700),
}


def fetch(job):
    z, x, y = job
    path = os.path.join(OUT, str(z), str(y), f'{x}.jpg')
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return 0
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(5):
        try:
            with urllib.request.urlopen(URL.format(z=z, x=x, y=y), timeout=30) as r:
                data = r.read()
            with open(path + '.part', 'wb') as f:
                f.write(data)
            os.replace(path + '.part', path)
            return len(data)
        except Exception:
            time.sleep(1 + attempt * 2)
    raise RuntimeError(f'не удалось скачать {z}/{y}/{x}')


def main():
    jobs = [(z, x, y) for z, (x0, x1, y0, y1) in RANGES.items() for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    total = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        for i, n in enumerate(pool.map(fetch, jobs), 1):
            total += n
            if i % 500 == 0:
                print(f'{i}/{len(jobs)} тайлов')
    print(f'готово: {len(jobs)} тайлов, скачано {total / 1e6:.1f} МБ')


if __name__ == '__main__':
    main()
