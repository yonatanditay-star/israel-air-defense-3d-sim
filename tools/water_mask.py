#!/usr/bin/env python3
"""Маска открытой воды (tiles/eox-water-mask.png).

В мозаике EOxCloudless вдоль берегов лежит тёмная кайма (на воде читается как линии морских границ),
а в открытом море остались тёмные квадраты и следы облаков. Скрипт по локальным тайлам Z7 (≈ 20–59° в. д., 19–45° с. ш.) отмечает воду
(мелкие «островки» площадью меньше ~2 км² считаются мусором снимка), чуть отступает от берега и размывает край.
Шейдер карты красит отмеченное в один ровный цвет моря. Запуск: python3 tools/water_mask.py, затем tools/kinneret_contour.js (контур Кинерета)
"""
import os
import numpy as np, cv2

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
Z, X0, X1, Y0, Y1 = 7, 71, 84, 46, 56

W = (X1 - X0 + 1) * 256
H = (Y1 - Y0 + 1) * 256
m = np.zeros((H, W, 3), np.uint8)
have = np.zeros((H, W), np.uint8)
for x in range(X0, X1 + 1):
    for y in range(Y0, Y1 + 1):
        p = os.path.join(ROOT, 'tiles', 'eox-s2cloudless-2024', str(Z), str(y), f'{x}.jpg')
        if os.path.exists(p):
            m[(y - Y0) * 256:(y - Y0 + 1) * 256, (x - X0) * 256:(x - X0 + 1) * 256] = cv2.imread(p)
            have[(y - Y0) * 256:(y - Y0 + 1) * 256, (x - X0) * 256:(x - X0 + 1) * 256] = 1

f = m.astype(np.float32) / 255
b, g, r = f[..., 0], f[..., 1], f[..., 2]
mx = f.max(2)
water = (((b - r) > 0.05) & ((b - g) > 0.015)) | ((mx < 0.2) & (b > r)) | (mx < 0.05)
water = cv2.morphologyEx((water & (have > 0)).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
n, lab, st, _ = cv2.connectedComponentsWithStats(1 - water, 8)
small = st[:, cv2.CC_STAT_AREA] < 8
small[0] = False
water[small[lab]] = 1
water = cv2.erode(water, np.ones((3, 3), np.uint8))
out = water * 255
out = cv2.GaussianBlur(out, (0, 0), 0.8)
cv2.imwrite(os.path.join(ROOT, 'tiles', 'eox-water-mask.png'), out)
print(out.shape, os.path.getsize(os.path.join(ROOT, 'tiles', 'eox-water-mask.png')))
