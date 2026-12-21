#!/usr/bin/env python3
"""Поле выравнивания сезонного шва Голаны/Иордания — Сирия (tiles/eox-border-correction.png).

В мозаике EOX снимки разных сезонов стыкуются по границе: с одной стороны зимняя зелень, с другой летняя бурая
земля. Скрипт берёт линию границы (Natural Earth, tools/border_seams.json) и мозаику Z9, измеряет скачок цвета
вдоль линии (медианы по обе стороны), находит точное место стыка возле линии динамическим программированием и
решает экранированное уравнение Пуассона: поле в лог-RGB гасит скачок ровно на стыке и плавно сходит на нет
за ~45 км. Применяется в шейдере карты поверх tiles/eox-seam-correction.png.
Запуск: python3 tools/border_correction.py  (нужны numpy, scipy, opencv-python-headless; ~1 минута)
"""
import os, math, json
import numpy as np, cv2
from scipy.fft import dctn, idctn
from scipy.spatial import cKDTree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
Z, K = 9, 4                                  # K — пикселей Z9 в пикселе Z7
RX, RY, RW, RH = 19526, 13076, 360, 320      # область в глобальных пикселях Z7
RANGE = 0.7
DECAY, WALK = 45 * K, 100                    # дальность затухания (px Z9); длина линии (px Z7), дальше шва нет


def tiles(z, x0, y0, w, h):
    m = np.zeros((h, w, 3), np.uint8)
    for tx in range(x0 // 256, (x0 + w - 1) // 256 + 1):
        for ty in range(y0 // 256, (y0 + h - 1) // 256 + 1):
            im = cv2.imread(os.path.join(ROOT, 'tiles', 'eox-s2cloudless-2024', str(z), str(ty), f'{tx}.jpg'))
            if im is None:
                raise SystemExit(f'нет тайла {z}/{ty}/{tx}')
            ax, ay = tx * 256 - x0, ty * 256 - y0
            sx, sy = max(0, -ax), max(0, -ay); ex, ey = min(256, w - ax), min(256, h - ay)
            m[ay + sy:ay + ey, ax + sx:ax + ex] = im[sy:ey, sx:ex]
    return m.astype(np.float64) / 255


def chain():
    ls = [p for _, p in json.load(open(os.path.join(ROOT, 'tools', 'border_seams.json'), encoding='utf-8'))]
    cur, rest = list(ls[0]), ls[1:]
    while rest:
        e = cur[-1]
        d, i = min((min(math.dist(e, p[0]), math.dist(e, p[-1])), i) for i, p in enumerate(rest))
        if d > 0.05:
            break
        p = rest.pop(i)
        cur += (p if math.dist(e, p[0]) <= math.dist(e, p[-1]) else p[::-1])[1:]
    N = 256 * 2 ** Z
    out = []
    for la, lo in cur:
        s = math.sin(math.radians(la))
        out.append(((lo + 180) / 360 * N - RX * K - .5, (.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * N - RY * K - .5))
    P = [out[0]]
    for (ax, ay), (bx, by) in zip(out, out[1:]):
        n = max(1, round(math.hypot(bx - ax, by - ay)))
        P += [(ax + (bx - ax) * k / n, ay + (by - ay) * k / n) for k in range(1, n + 1)]
    return np.array(P)[:WALK * 2 * K]


def smooth(a, k):
    k |= 1
    return np.stack([np.convolve(np.pad(a[:, c], k // 2, mode='edge'), np.ones(k) / k, 'valid') for c in range(a.shape[1])], 1)


def normals(P, k):
    T = np.gradient(smooth(P, k), axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-9
    return np.stack([-T[:, 1], T[:, 0]], 1)


def main():
    w, h = RW * K, RH * K
    img = tiles(Z, RX * K, RY * K, w, h)
    old = cv2.imread(os.path.join(ROOT, 'tiles', 'eox-seam-correction.png')).astype(np.float64)
    ox, oy = RX - (71 * 256 + 1150), RY - (46 * 256 + 800)
    C0 = cv2.resize((old[oy:oy + RH, ox:ox + RW] - 128) * .6 / 127, (w, h), interpolation=cv2.INTER_LINEAR)
    L = np.log(np.clip((img + .03) * np.exp(C0) - .03, 0, 1) + .03).astype(np.float32)
    P = chain(); E = normals(P, 25); n = len(P)
    at = lambda I, Q: cv2.remap(I, Q[:, 0].astype(np.float32)[None], Q[:, 1].astype(np.float32)[None], cv2.INTER_LINEAR)[0]
    Lw, Le = cv2.GaussianBlur(L, (0, 0), 3), cv2.GaussianBlur(L, (0, 0), 1.2)
    side = lambda s: np.mean([at(Lw, P + E * o * s) for o in range(4 * K, 9 * K, 2)], 0)
    med = lambda a, k: np.stack([[np.median(a[max(0, i - k):i + k + 1, c]) for i in range(n)] for c in range(3)], 1)
    st = smooth(med(side(1), 14 * K // 2), 81) - smooth(med(side(-1), 14 * K // 2), 81)
    # точное место стыка
    sh = np.arange(-5 * K, 5 * K + 1)
    d = st / (np.linalg.norm(st, axis=1, keepdims=True) + 1e-6)
    sc = np.stack([np.clip(((at(Le, P + E * (o + 2)) - at(Le, P + E * (o - 2))) * d).sum(1), -.3, 1.2) for o in sh], 1)
    sc = cv2.blur(sc, (1, 5)) - 0.004 * np.abs(sh)[None]
    D, bk = sc.copy(), np.zeros(sc.shape, int)
    pen = .06 * np.abs(sh[:, None] - sh[None])
    for i in range(1, n):
        q = D[i - 1][None] - pen; bk[i] = q.argmax(1); D[i] += q.max(1)
    j = D[-1].argmax(); path = np.zeros(n)
    for i in range(n - 1, -1, -1):
        path[i] = sh[j]; j = bk[i][j]
    Q = P + E * path[:, None]
    # сгущаем и сглаживаем найденную линию
    t = np.r_[0, np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=1))]; tt = np.arange(0, t[-1], .5)
    Q = smooth(np.stack([np.interp(tt, t, Q[:, c]) for c in (0, 1)], 1), 5)
    st = np.stack([np.interp(tt, t, st[:, c]) for c in range(3)], 1)
    V = normals(Q, 13)
    tap = np.clip(np.minimum(tt, tt[-1] - tt) / (16 * K), 0, 1); tap = tap * tap * (3 - 2 * tap)
    st = smooth(st * tap[:, None], 121)
    tr = cKDTree(Q); m = np.zeros((h, w), np.uint8)
    for x, y in Q.astype(int):
        if 5 < x < w - 6 and 5 < y < h - 6: m[y - 4:y + 6, x - 4:x + 6] = 1
    ys, xs = np.nonzero(m)

    def frac(dx, dy):
        p = np.stack([xs + float(dx), ys + float(dy)], 1); r, i = tr.query(p)
        return np.clip(np.sign(((p - Q[i]) * V[i]).sum(1)) * r / 2.0 + .5, 0, 1), i
    f0, i0 = frac(0, 0)
    dv = np.zeros((h, w, 3))
    for dx, dy in ((1, 0), (0, 1)):
        F = -((frac(dx, dy)[0] - f0))[:, None] * st[i0]
        np.add.at(dv, (ys, xs), F); np.add.at(dv, (ys + dy, xs + dx), -F)
    den = (2 * np.cos(np.pi * np.arange(w) / w) - 2)[None] + (2 * np.cos(np.pi * np.arange(h) / h) - 2)[:, None] - 1 / DECAY ** 2
    C = np.stack([idctn(dctn(dv[..., c], norm='ortho') / den, norm='ortho') for c in range(3)], 2)
    g = lambda n: np.clip(np.minimum(np.arange(n), n - 1 - np.arange(n)) / (25. * K), 0, 1)
    fe = np.minimum(g(h)[:, None], g(w)[None]); C *= (fe * fe * (3 - 2 * fe))[..., None]
    print('скачок max', np.abs(st).max(0), 'поле', C.min(), C.max())
    enc = np.clip(np.round(128 + np.clip(C, -RANGE, RANGE) * 127 / RANGE), 0, 255).astype(np.uint8)
    cv2.imwrite(os.path.join(ROOT, 'tiles', 'eox-border-correction.png'), enc, [cv2.IMWRITE_PNG_COMPRESSION, 9])
    return img, C0, C


if __name__ == '__main__':
    main()
