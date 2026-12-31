#!/usr/bin/env python3
"""Берег для ночных фонарей (tiles/night-coast.png): 255 — вода, 0 — суша.

Вход: снимок EOX Z10, плитки x 608..614, y 407..425, склеенные в один PNG 1792 x 4864
(склеить можно любой программой или холстом в браузере). Водой считается только то, что связано с морем,
Кинеретом, Мёртвым и Красным морем: тёмные поля и тени гор ею не становятся.
Запуск: python tools/bake_night_coast.py склейка.png
"""
import os
import sys
from collections import deque
import numpy as np
from bake_night_lights import read_png, write_png

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEEDS = [(400, 1200), (1339, 1546), (1270, 2600), (780, 4660)]  # x, y внутри каждого водоёма

f = read_png(open(sys.argv[1], 'rb').read())[..., :3].astype(np.float32) / 255
r, g, b = f[..., 0], f[..., 1], f[..., 2]
mx = f.max(2)
# Открытое море синее, у берега вода почти чёрная, и красного в ней нет совсем: этим она отличается от лесов и полей
water = ((b - r > 0.05) & (b > g)) | ((r < 0.042) & (mx < 0.18)) | ((mx < 0.2) & (b > r + 0.012) & (b > g))
H, W = water.shape
out = np.zeros((H, W), np.uint8)
for x, y in SEEDS:
    near = [(x + i, y + j) for j in range(-12, 13) for i in range(-12, 13) if water[y + j, x + i]]
    if not near:
        print('нет воды у', x, y)
        continue
    q = deque(near[:1])
    out[near[0][1], near[0][0]] = 1
    while q:
        a, c = q.popleft()
        for u, v in ((a + 1, c), (a - 1, c), (a, c + 1), (a, c - 1)):
            if 0 <= u < W and 0 <= v < H and water[v, u] and not out[v, u]:
                out[v, u] = 1
                q.append((u, v))
path = os.path.join(ROOT, 'tiles', 'night-coast.png')
out = out.reshape(H // 2, 2, W // 2, 2).mean((1, 3))  # вдвое меньше, на берегу полутона
write_png(path, (out * 255).astype(np.uint8))
print(out.shape, round(float(out.mean()), 3), os.path.getsize(path))
