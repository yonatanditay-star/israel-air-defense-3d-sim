// Ракета «Шахаб-3» и её самоходная пусковая установка (по фотографиям).
// Здесь только внешний вид: полёт, отделение ступени, факел и звук остаются в engine3d.js, staging3d.js и solid-plume.js.
// Подключается до engine3d.js. Геометрия и текстуры строятся один раз и общие для всех ракет и установок.
(function () {
  'use strict';
  const T = window.THREE;
  if (!T) return;
  const TAU = Math.PI * 2;

  // Ракета, единицы модели (1 ед. = 3,56 м), нос смотрит в +Z. Длина 16,4 м, диаметр 1,25 м.
  // Плоскость разделения SEP и срез сопла NOZ связаны с факелом и отделением ступени: их не двигать
  const R = 0.176;
  const Z = { noz: -2.02, fin: -1.93, tail: -1.9, engine: -1.3, tank: 0.31, bay: 1.02, sep: 1.3, cone: 1.66, tip: 2.58 };

  // Пусковая, метры: нос тягача в +Z, ракета стоит на столе у кормы
  const TEL_M = 1.68; // метров в единице модели установки
  const TABLE_Z = -4.45 * TEL_M;
  const TABLE_Y = 1.14; // верх опор, на них стоят стабилизаторы
  const MISSILE_M = 3.56;

  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const smooth = (x) => { const k = clamp01(x); return k * k * (3 - 2 * k); };
  const random = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // ---------- Сборщик геометрии: всё с одним материалом сливается в один меш ----------
  class Builder {
    constructor(paintVertex) {
      this.sets = {};
      this.stack = [new T.Matrix4()];
      this.paintVertex = paintVertex || null; // (цвет, точка, нормаль) → цвет и развёртка для установки
      this.color = new T.Color(1, 1, 1);
      this.use('paint');
    }
    use(key, hex) {
      this.set = this.sets[key] || (this.sets[key] = { p: [], n: [], uv: [], c: [] });
      if (hex !== undefined) this.color.setHex(hex);
      return this;
    }
    at(x, y, z, rx = 0, ry = 0, rz = 0, fn) {
      const m = new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz)).setPosition(x, y, z);
      this.stack.push(this.top().clone().multiply(m));
      fn();
      this.stack.pop();
      return this;
    }
    top() { return this.stack[this.stack.length - 1]; }
    vertex(p, n, u = 0, v = 0) {
      const m = this.top();
      const P = p.clone().applyMatrix4(m), N = n.clone().transformDirection(m), s = this.set;
      s.p.push(P.x, P.y, P.z);
      s.n.push(N.x, N.y, N.z);
      if (this.paintVertex) {
        const r = this.paintVertex(this.color, P, N);
        s.c.push(r.r, r.g, r.b);
        s.uv.push(r.u, r.v);
      } else s.uv.push(u, v);
    }
    // Плоская выпуклая грань; центр тела out задаёт, куда смотрит нормаль
    face(pts, out, uv) {
      const n = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0])).normalize();
      const mid = pts.reduce((a, p) => a.add(p), new T.Vector3()).divideScalar(pts.length).sub(out);
      const flip = n.dot(mid) < 0;
      if (flip) n.negate();
      for (let i = 1; i < pts.length - 1; i++) {
        const tri = flip ? [0, i + 1, i] : [0, i, i + 1];
        for (const k of tri) this.vertex(pts[k], n, ...(uv ? uv(pts[k]) : [0, 0]));
      }
    }
    // Коробка со снятыми фасками; c = 0 — простая, для мелочи
    box(w, h, d, x, y, z, c = 0.02) {
      const H = [w / 2, h / 2, d / 2], O = new T.Vector3();
      c = Math.min(c, H[0] * 0.6, H[1] * 0.6, H[2] * 0.6);
      const pt = (s, a) => new T.Vector3(...[0, 1, 2].map((i) => s[i] * (i === a ? H[i] : H[i] - c)));
      this.at(x, y, z, 0, 0, 0, () => {
        for (let a = 0; a < 3; a++) {
          const b = (a + 1) % 3, e = (a + 2) % 3;
          for (const s of [-1, 1]) {
            const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => { const v = []; v[a] = s; v[b] = i; v[e] = j; return pt(v, a); });
            this.face(q, O);
            if (c) for (const t of [-1, 1]) {
              const g = (k) => { const v = []; v[a] = s; v[b] = t; v[e] = k; return v; };
              this.face([pt(g(-1), a), pt(g(1), a), pt(g(1), b), pt(g(-1), b)], O);
            }
          }
        }
        if (c) for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [-1, 1]) this.face([0, 1, 2].map((a) => pt([i, j, k], a)), O);
      });
      return this;
    }
    // Выпуклый профиль [z, y], вытянутый поперёк машины
    prism(profile, w, x = 0) {
      const mid = profile.reduce((a, p) => [a[0] + p[0] / profile.length, a[1] + p[1] / profile.length], [0, 0]);
      const O = new T.Vector3(x, mid[1], mid[0]);
      const side = (s) => profile.map(([z, y]) => new T.Vector3(x + (s * w) / 2, y, z));
      const a = side(-1), b = side(1);
      this.face(a, O);
      this.face(b, O);
      a.forEach((p, i) => { const j = (i + 1) % a.length; this.face([p, a[j], b[j], b[i]], O); });
      return this;
    }
    // Тело вращения вокруг Z: профиль [радиус, z] идёт снизу вверх снаружи; round — сглаживать стыки
    lathe(profile, seg = 24, uv = null, round = false, a0 = 0, a1 = TAU) {
      const nrm = profile.slice(1).map((p, i) => { const dr = p[0] - profile[i][0], dz = p[1] - profile[i][1], l = Math.hypot(dr, dz) || 1; return [dz / l, -dr / l]; });
      const N = (i, end) => {
        if (!round) return nrm[i];
        const o = nrm[Math.max(0, Math.min(nrm.length - 1, end ? i + 1 : i - 1))], x = nrm[i][0] + o[0], y = nrm[i][1] + o[1], l = Math.hypot(x, y) || 1;
        return [x / l, y / l];
      };
      const put = (k, p, n) => {
        const a = a0 + ((a1 - a0) * k) / seg;
        this.vertex(new T.Vector3(Math.cos(a) * p[0], Math.sin(a) * p[0], p[1]), new T.Vector3(Math.cos(a) * n[0], Math.sin(a) * n[0], n[1]), ...(uv ? uv(k / seg, p[1], p[0]) : [0, 0]));
      };
      nrm.forEach((_, i) => {
        const p = profile[i], q = profile[i + 1], n = N(i, 0), m = N(i, 1);
        for (let k = 0; k < seg; k++) {
          if (p[0] > 1e-6) { put(k, p, n); put(k + 1, p, n); put(k + 1, q, m); }
          if (q[0] > 1e-6) { put(k, p, n); put(k + 1, q, m); put(k, q, m); }
        }
      });
      return this;
    }
    // Круглый стержень между двумя точками, с торцами
    rod(a, b, r, seg = 8, r2 = r) {
      const p = new T.Vector3(...a), d = new T.Vector3(...b).sub(p), l = d.length();
      const m = new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), d.normalize())).setPosition(p);
      this.stack.push(this.top().clone().multiply(m));
      this.lathe([[0, 0], [r, 0], [r2, l], [0, l]], seg);
      this.stack.pop();
      return this;
    }
    path(pts, r, seg = 6) { for (let i = 1; i < pts.length; i++) this.rod(pts[i - 1], pts[i], r, seg); return this; }
    geometry(key) {
      const s = this.sets[key], g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(s.p, 3));
      g.setAttribute('normal', new T.Float32BufferAttribute(s.n, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(s.uv, 2));
      if (s.c.length) g.setAttribute('color', new T.Float32BufferAttribute(s.c, 3));
      return g;
    }
  }

  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  // Крупные мягкие пятна: маленький шум, растянутый на всю площадь
  const blotches = (ctx, x, y, w, h, nx, ny, alpha, dark, light, rnd) => {
    const c = canvas(nx, ny), k = c.getContext('2d'), im = k.createImageData(nx, ny);
    for (let i = 0; i < nx * ny; i++) {
      const v = rnd() * 2 - 1, col = v < 0 ? dark : light;
      im.data.set([col[0], col[1], col[2], Math.abs(v) * alpha * 255], i * 4);
    }
    k.putImageData(im, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(c, x, y, w, h);
  };

  // ---------- Ракета ----------
  // Атлас 2048×2048: слева корпус, справа вверху конус и стабилизатор, справа внизу чистая краска
  const ATLAS = 2048, BODY = { x: 8, w: 1000, z0: Z.tail - 0.02, z1: Z.cone }, NOSE = { x: 1048, w: 480, y: 8, h: 1000 }, FIN = { x: 1560, w: 480, y: 8, h: 1000 }, PLAIN = { x: 1048, y: 1048, s: 980 };
  const toUv = (x, y) => [x / ATLAS, 1 - y / ATLAS];
  const bodyY = (z) => (1 - (z - BODY.z0) / (BODY.z1 - BODY.z0)) * ATLAS;
  const bodyUv = (a, z) => toUv(BODY.x + a * BODY.w, bodyY(z));
  const noseUv = (a, z) => toUv(NOSE.x + a * NOSE.w, NOSE.y + (1 - (z - Z.cone) / (Z.tip - Z.cone)) * NOSE.h);
  const plainUv = (a, z) => toUv(PLAIN.x + 20 + a * 500, PLAIN.y + 20 + (((z + 3) * 0.17) % 1) * (PLAIN.s - 40));

  function paintAtlas() {
    const c = canvas(ATLAS, ATLAS), g = c.getContext('2d'), rnd = random(4211);
    const GOLD = '#b4964a', BUFF = '#b0935a';
    g.fillStyle = GOLD;
    g.fillRect(0, 0, ATLAS, ATLAS);
    g.fillStyle = BUFF; // носовой конус на фото матовее и бледнее корпуса
    g.fillRect(NOSE.x - 24, 0, NOSE.w + 40, 1028);
    blotches(g, 0, 0, ATLAS, ATLAS, 40, 26, 0.10, [96, 74, 30], [240, 222, 160], rnd);
    blotches(g, 0, 0, ATLAS, ATLAS, 300, 60, 0.07, [80, 62, 28], [236, 220, 164], rnd);
    // Потёки вдоль корпуса
    for (let i = 0; i < 210; i++) {
      const x = rnd() * 1016, y = rnd() * ATLAS, h = 60 + rnd() * 340, w = 1 + rnd() * 5;
      const gr = g.createLinearGradient(0, y, 0, y + h);
      const col = rnd() < 0.6 ? '84,64,28' : '244,228,176', a = 0.05 + rnd() * 0.09;
      gr.addColorStop(0, `rgba(${col},${a})`);
      gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr;
      g.fillRect(x, y, w, h);
    }
    const seamX = (x, y, w, a = 0.5) => {
      g.fillStyle = `rgba(52,38,14,${a})`; g.fillRect(x, y - 1.5, w, 3);
      g.fillStyle = `rgba(255,242,196,${a * 0.5})`; g.fillRect(x, y + 1.5, w, 2);
      const gr = g.createLinearGradient(0, y, 0, y + 26); // грязь собирается под швом
      gr.addColorStop(0, `rgba(80,60,24,${a * 0.34})`); gr.addColorStop(1, 'rgba(80,60,24,0)');
      g.fillStyle = gr; g.fillRect(x, y + 3, w, 26);
    };
    const seamY = (x, y0, y1, a = 0.3) => { g.fillStyle = `rgba(52,38,14,${a})`; g.fillRect(x, y0, 2, y1 - y0); g.fillStyle = `rgba(255,242,196,${a * 0.5})`; g.fillRect(x + 2, y0, 1.5, y1 - y0); };
    const rivets = (y, step = 15.625, x0 = BODY.x, w = BODY.w) => {
      for (let x = x0 + step / 2; x < x0 + w; x += step) {
        g.fillStyle = 'rgba(56,42,16,0.5)'; g.beginPath(); g.arc(x, y + 0.8, 2.3, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,244,204,0.45)'; g.beginPath(); g.arc(x - 0.6, y - 0.4, 1.2, 0, TAU); g.fill();
      }
    };
    const hatch = (a, z, w, h, bolts = true) => {
      const x = BODY.x + a * BODY.w - w / 2, y = bodyY(z) - h / 2;
      g.fillStyle = 'rgba(70,52,20,0.08)'; g.fillRect(x, y, w, h);
      g.strokeStyle = 'rgba(48,35,12,0.62)'; g.lineWidth = 2.4; g.strokeRect(x, y, w, h);
      g.strokeStyle = 'rgba(255,244,204,0.32)'; g.lineWidth = 1.4; g.strokeRect(x + 2.4, y + 2.4, w, h);
      if (!bolts) return;
      g.fillStyle = 'rgba(48,35,12,0.6)';
      for (let i = 0; i <= 4; i++) for (const s of [0, 1]) {
        g.fillRect(x + 5 + ((w - 12) * i) / 4, y + 5 + s * (h - 12), 2.6, 2.6);
        g.fillRect(x + 5 + s * (w - 12), y + 5 + ((h - 12) * i) / 4, 2.6, 2.6);
      }
    };
    // Стыки отсеков, сварные швы баков, продольные швы обечаек
    [Z.engine, Z.tank, Z.bay, Z.sep].forEach((z) => { seamX(0, bodyY(z), 1024, z === Z.sep ? 0.85 : 0.6); rivets(bodyY(z) - 12); rivets(bodyY(z) + 13); });
    [-0.9, -0.5, -0.1, 0.55, 0.79].forEach((z) => seamX(0, bodyY(z), 1024, 0.2));
    [-1.62, 1.16, 1.5].forEach((z) => { seamX(0, bodyY(z), 1024, 0.26); rivets(bodyY(z) - 9, 31.25); });
    [[-1.3, -0.9, 0.12], [-0.9, -0.5, 0.62], [-0.5, -0.1, 0.12], [-0.1, 0.31, 0.62], [0.31, 0.79, 0.12], [0.79, 1.02, 0.62], [1.02, 1.3, 0.87]].forEach(([a, b, u]) => seamY(BODY.x + u * BODY.w, bodyY(b), bodyY(a), 0.2));
    // Лючки: приборный отсек, двигательный отсек, горловины баков
    hatch(0.13, 1.09, 84, 50); hatch(0.38, 1.1, 60, 60); hatch(0.63, 1.09, 84, 50); hatch(0.88, 1.1, 60, 60);
    hatch(0.125, -1.46, 96, 74); hatch(0.375, -1.46, 96, 74); hatch(0.625, -1.46, 96, 74); hatch(0.875, -1.46, 96, 74);
    hatch(0.17, 0.4, 44, 40); hatch(0.67, -1.12, 44, 40); hatch(0.3, 1.43, 46, 34); hatch(0.8, 1.43, 46, 34);
    // Белая надпись «Шахаб-3» вдоль корпуса и служебные метки
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const a of [0.145, 0.645]) {
      g.save();
      g.translate(BODY.x + a * BODY.w, bodyY(0.62));
      g.rotate(Math.PI / 2);
      g.fillStyle = 'rgba(244,240,222,0.86)';
      g.font = 'bold 84px Tahoma, Arial, "DejaVu Sans", sans-serif';
      g.fillText('شهاب ۳', 0, 0);
      g.restore();
      g.fillStyle = 'rgba(244,240,222,0.8)';
      for (let i = 0; i < 3; i++) g.fillRect(BODY.x + a * BODY.w - 42, bodyY(-0.98) + i * 15, 84, 4);
      g.fillStyle = 'rgba(170,34,24,0.85)';
      g.beginPath(); g.arc(BODY.x + (a + 0.09) * BODY.w, bodyY(-1.12), 7, 0, TAU); g.fill();
      g.beginPath(); g.arc(BODY.x + (a + 0.07) * BODY.w, bodyY(1.24), 6, 0, TAU); g.fill();
    }
    // Потёртости от захватов стрелы
    [1.42, -1.02].forEach((z) => blotches(g, 0, bodyY(z) - 34, 1024, 68, 46, 4, 0.13, [92, 72, 34], [196, 176, 120], rnd));
    // Нагар у сопла
    let gr = g.createLinearGradient(0, bodyY(-1.5), 0, ATLAS);
    gr.addColorStop(0, 'rgba(38,28,16,0)'); gr.addColorStop(0.6, 'rgba(38,28,16,0.10)'); gr.addColorStop(1, 'rgba(30,22,14,0.55)');
    g.fillStyle = gr; g.fillRect(0, bodyY(-1.5), 1024, ATLAS - bodyY(-1.5));
    // Конус: шов обечайки, кольцевые стыки, тёплое потемнение к носку
    const nY = (z) => NOSE.y + (1 - (z - Z.cone) / (Z.tip - Z.cone)) * NOSE.h, nx = NOSE.x - 24, nw = NOSE.w + 40;
    seamX(nx, nY(1.69), nw, 0.6); rivets(nY(1.71), 15, NOSE.x, NOSE.w); seamX(nx, nY(2.05), nw, 0.3); seamX(nx, nY(2.36), nw, 0.45);
    seamY(NOSE.x + NOSE.w * 0.3, nY(2.36), nY(1.69), 0.18); seamY(NOSE.x + NOSE.w * 0.8, nY(2.36), nY(1.69), 0.18);
    gr = g.createLinearGradient(0, 0, 0, nY(2.2));
    gr.addColorStop(0, 'rgba(66,50,30,0.6)'); gr.addColorStop(0.4, 'rgba(76,58,34,0.2)'); gr.addColorStop(1, 'rgba(76,58,34,0)');
    g.fillStyle = gr; g.fillRect(nx, 0, nw, nY(2.2));
    // Стабилизатор: рёбра набора, заклёпки, нагар по нижней кромке
    [0.3, 0.55, 0.8].forEach((k) => { seamX(FIN.x - 16, FIN.y + FIN.h * k, FIN.w + 30, 0.22); rivets(FIN.y + FIN.h * k - 8, 20, FIN.x, FIN.w); });
    seamY(FIN.x + FIN.w * 0.52, FIN.y + 260, FIN.y + FIN.h, 0.26);
    gr = g.createLinearGradient(0, FIN.y + FIN.h * 0.55, 0, FIN.y + FIN.h);
    gr.addColorStop(0, 'rgba(38,28,16,0)'); gr.addColorStop(1, 'rgba(34,25,15,0.42)');
    g.fillStyle = gr; g.fillRect(FIN.x - 16, FIN.y + FIN.h * 0.55, FIN.w + 40, FIN.h * 0.45 + 16);
    // Мелкое зерно краски
    const im = g.getImageData(0, 0, ATLAS, ATLAS), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 11; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(im, 0, 0);
    return c;
  }

  function buildStage() {
    const b = new Builder(), S = 40;
    const band = (z, h = 0.004, w = 0.011) => b.lathe([[R, z - w - 0.004], [R + h, z - w], [R + h, z + w], [R, z + w + 0.004]], S, bodyUv);
    b.use('paint');
    b.lathe([[R, Z.tail], [R, Z.sep]], S, bodyUv);
    band(Z.engine); band(Z.tank); band(Z.bay); band(-1.615, 0.0025, 0.006); band(Z.tail + 0.02, 0.004, 0.014);

    // Стабилизаторы: трапеции с заострённой передней кромкой, толще у корпуса
    const span = 0.222, rootZ = -1.26, tipZ = -1.655;
    const finUv = (p) => toUv(FIN.x + clamp01((Math.hypot(p.x, 0) - R) / span) * FIN.w, FIN.y + clamp01((rootZ - p.z) / (rootZ - Z.fin)) * FIN.h);
    for (let i = 0; i < 4; i++) b.at(0, 0, 0, 0, 0, (i * Math.PI) / 2, () => {
      const sec = (x, le, t) => { const e = le - 0.05 - t * 0.6; return { le: new T.Vector3(x, 0, le), a: new T.Vector3(x, t, e), b: new T.Vector3(x, -t, e), c: new T.Vector3(x, t, Z.fin), d: new T.Vector3(x, -t, Z.fin) }; };
      const r = sec(R - 0.012, rootZ, 0.026), t = sec(R + span, tipZ, 0.011), O = new T.Vector3(R + span * 0.4, 0, -1.72);
      b.face([r.le, t.le, t.a, r.a], O, finUv); b.face([r.le, t.le, t.b, r.b], O, finUv);
      b.face([r.a, t.a, t.c, r.c], O, finUv); b.face([r.b, t.b, t.d, r.d], O, finUv);
      b.face([r.c, t.c, t.d, r.d], O, finUv); b.face([t.le, t.a, t.b], O, finUv); b.face([t.a, t.c, t.d, t.b], O, finUv);
      // Кабельные каналы идут по корпусу и упираются в два противоположных стабилизатора
      if (i % 2 === 0) {
        const w = 0.023, h = 0.02, z0 = rootZ - 0.03, z1 = Z.bay + 0.12, x0 = R - 0.004;
        const cs = [[x0, -w], [R + h * 0.7, -w], [R + h, -w * 0.55], [R + h, w * 0.55], [R + h * 0.7, w], [x0, w]];
        const uv = (p) => plainUv(clamp01(p.y * 8 + 0.5), p.z), O2 = new T.Vector3(R, 0, (z0 + z1) / 2);
        const V = (c, z) => new T.Vector3(c[0], c[1], z), end = [x0, 0];
        for (let k = 0; k < cs.length - 1; k++) { b.face([V(cs[k], z0), V(cs[k + 1], z0), V(cs[k + 1], z1), V(cs[k], z1)], O2, uv); b.face([V(cs[k], z1), V(cs[k + 1], z1), V(end, z1 + 0.06)], O2, uv); }
        b.use('metal');
        for (let z = z0 + 0.14; z < z1; z += 0.19) b.box(h * 0.6, w * 2.7, 0.012, R + h * 0.76, 0, z, 0.002);
        b.use('paint');
      }
    });

    // Горловины баков и разъёмы
    b.use('metal');
    [[0.17, 0.4], [0.67, -1.12], [0.2, -0.18], [0.42, 1.2]].forEach(([a, z]) => b.at(0, 0, z, 0, 0, a * TAU, () => b.rod([R - 0.004, 0, 0], [R + 0.007, 0, 0], 0.0125, 14).rod([R, 0, 0], [R + 0.012, 0, 0], 0.005, 8)));
    // Корма: днище, сопло с внутренней стенкой, газовые рули, выхлоп турбонасоса, крепёж
    b.lathe([[R - 0.004, Z.tail - 0.004], [R, Z.tail]], S);
    b.lathe([[0.118, Z.tail + 0.03], [0.16, Z.tail + 0.012], [R - 0.004, Z.tail - 0.004]], S);
    b.lathe([[0.112, Z.noz], [0.106, -1.965], [0.094, -1.91], [0.078, -1.85]], 32, null, true);
    b.use('dark');
    b.lathe([[0.03, -1.8], [0.072, -1.86], [0.092, -1.93], [0.106, Z.noz]], 32, null, true);
    b.lathe([[0.04, -1.8], [0, -1.8]], 24);
    b.lathe([[0.106, Z.noz], [0.112, Z.noz]], 32);
    for (let i = 0; i < 4; i++) b.at(0, 0, 0, 0, 0, (i * Math.PI) / 2, () => { b.box(0.062, 0.012, 0.05, 0.078, 0, Z.noz - 0.004, 0.004); b.use('metal'); b.rod([0.105, 0, Z.noz + 0.008], [0.158, 0, Z.tail + 0.005], 0.009, 8); b.use('dark'); });
    b.at(0, 0, 0, 0, 0, 0.8, () => b.rod([0.14, 0, Z.tail + 0.02], [0.144, 0, -1.955], 0.013, 10));
    // Верх ступени открывается после отделения: шпангоут, стенка, купол бака, толкатели
    b.lathe([[R, Z.sep], [0.158, Z.sep]], S);
    b.lathe([[0.158, Z.sep], [0.158, 1.19]], S);
    b.use('metal');
    b.lathe(Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * (Math.PI / 2); return [0.158 * Math.cos(a), 1.19 + 0.085 * Math.sin(a)]; }), S, null, true);
    for (let i = 0; i < 6; i++) b.at(0, 0, 0, 0, 0, (i + 0.5) * (TAU / 6), () => b.rod([0.146, 0, 1.2], [0.146, 0, 1.294], 0.008, 8));
    return b;
  }

  function buildWarhead() {
    const b = new Builder(), S = 40;
    b.use('paint');
    b.lathe([[R, Z.sep + 0.002], [R, Z.cone]], S, bodyUv);
    b.lathe([[R, Z.cone - 0.02], [R + 0.004, Z.cone - 0.014], [R + 0.004, Z.cone - 0.002], [R, Z.cone + 0.004]], S, bodyUv);
    b.lathe([[R, Z.cone], [0.122, 1.935], [0.066, 2.215], [0.0092, 2.518]], S, noseUv, true);
    b.use('dark');
    b.lathe([[0.0092, 2.518], [0.0084, 2.545], [0.005, 2.568], [0, Z.tip]], 20, null, true);
    // Днище боевой части: теплозащита в углублении, шпангоут, разъём
    b.lathe([[0.16, Z.sep + 0.002], [R, Z.sep + 0.002]], S);
    b.lathe([[0.152, 1.35], [0.16, Z.sep + 0.002]], S);
    b.lathe([[0, 1.332], [0.09, 1.338], [0.152, 1.35]], S, null, true);
    b.use('metal');
    b.lathe([[0.034, 1.336], [0.034, 1.312], [0.05, 1.312], [0.05, 1.34]], 20);
    for (let i = 0; i < 6; i++) b.at(0, 0, 0, 0, 0, (i + 0.5) * (TAU / 6), () => b.rod([0.146, 0, 1.345], [0.146, 0, 1.306], 0.01, 8));
    return b;
  }

  let missileCache = null;
  function missileParts(engine) {
    if (missileCache) return missileCache;
    const map = new T.CanvasTexture(paintAtlas());
    map.anisotropy = engine.maxAnisotropy || 8;
    const s = buildStage(), w = buildWarhead(), pick = (b) => Object.keys(b.sets).filter((k) => b.sets[k].p.length).map((k) => [k, b.geometry(k)]);
    return (missileCache = { map, stage: pick(s), warhead: pick(w) });
  }

  // Добавляет корпус в ступень и боевую часть. Материалы у каждой ракеты свои: ступень раскаляется отдельно
  function addMissile(engine, stageGroup, warheadGroup) {
    const c = missileParts(engine);
    const std = (o) => new T.MeshStandardMaterial({ transparent: true, opacity: 1, ...o });
    const mats = {
      paint: std({ color: 0xffffff, map: c.map, emissive: 0x1d1a12, metalness: 0.18, roughness: 0.44 }),
      metal: std({ color: 0x8b8574, emissive: 0x15140f, metalness: 0.6, roughness: 0.38 }),
      dark: std({ color: 0x2b2825, emissive: 0x0b0a09, metalness: 0.4, roughness: 0.6 })
    };
    c.stage.forEach(([k, g]) => stageGroup.add(new T.Mesh(g, mats[k])));
    c.warhead.forEach(([k, g]) => warheadGroup.add(new T.Mesh(g, mats[k])));
  }

  // ---------- Пусковая установка ----------
  const SAND = 0xb0965f, SAND2 = 0x99814f, STEEL = 0x34332f, RUBBER = 0x1d1c1b;

  function buildTel() {
    const dust = new T.Color(0x9c8763), out = { r: 0, g: 0, b: 0, u: 0, v: 0 };
    const b = new Builder((c, p, n) => {
      // Пыль и тень у земли, светлее сверху; развёртка по трём плоскостям, 1 повтор = 2,6 м
      const low = 1 - smooth((p.y - 0.15) / 1.7), sh = (1 - 0.3 * low) * (0.82 + 0.18 * smooth(n.y * 0.5 + 0.75)), k = 0.3 * low;
      out.r = (c.r + (dust.r - c.r) * k) * sh; out.g = (c.g + (dust.g - c.g) * k) * sh; out.b = (c.b + (dust.b - c.b) * k) * sh;
      const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
      if (ay >= ax && ay >= az) { out.u = p.x / 2.6; out.v = p.z / 2.6; } else if (ax >= az) { out.u = p.z / 2.6; out.v = p.y / 2.6; } else { out.u = p.x / 2.6; out.v = p.y / 2.6; }
      return out;
    });
    const both = (fn) => [-1, 1].forEach(fn);

    // Колесо: шина с грунтозацепами, диск, ступица, болты
    const wheel = (x, y, z, s, w = 0.42, r = 0.6, inner = false) => b.at(x, y, z, 0, (s * Math.PI) / 2, 0, () => {
      const h = w / 2;
      b.use('rubber', RUBBER);
      b.lathe([[r * 0.56, -h * 0.8], [r * 0.8, -h], [r * 0.93, -h * 0.92], [r * 0.975, -h * 0.7], [r * 0.975, h * 0.7], [r * 0.93, h * 0.92], [r * 0.8, h], [r * 0.56, h * 0.8]], 28, null, true);
      for (let i = 0; i < 22; i++) b.at(0, 0, 0, 0, 0, (i / 22) * TAU, () => { b.at(r * 0.982, 0, h * 0.42, 0.35, 0, 0, () => b.box(0.045, 0.075, w * 0.44, 0, 0, 0, 0)); b.at(r * 0.982, r * 0.13, -h * 0.42, -0.35, 0, 0, () => b.box(0.045, 0.075, w * 0.44, 0, 0, 0, 0)); });
      if (inner) return; // внутреннее колесо пары: диск закрыт наружным
      b.use('paint', SAND2);
      b.lathe([[r * 0.3, h * 0.3], [r * 0.46, h * 0.38], [r * 0.5, h * 0.84], [r * 0.57, h * 0.86], [r * 0.57, h * 0.7]].reverse(), 24);
      b.lathe([[r * 0.3, h * 0.3], [0, h * 0.3]], 24);
      b.lathe([[r * 0.2, h * 0.3], [r * 0.19, h * 0.86], [r * 0.12, h * 0.98], [0, h * 0.98]], 16);
      b.use('metal', 0x6d675a);
      for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; b.rod([Math.cos(a) * r * 0.37, Math.sin(a) * r * 0.37, h * 0.3], [Math.cos(a) * r * 0.37, Math.sin(a) * r * 0.37, h * 0.5], 0.018, 6); }
    });
    const axle = (z, tw, r, dual) => {
      both((s) => { wheel(s * tw, r, z, s, 0.4, r); if (dual) wheel(s * (tw - 0.44), r, z, s, 0.4, r, true); });
      b.use('metal', STEEL);
      b.rod([-tw, r, z], [tw, r, z], 0.09, 10);
      b.at(0, r, z, 0, 0, 0, () => b.lathe([[0, -0.24], [0.17, -0.18], [0.24, 0], [0.17, 0.18], [0, 0.24]], 14, null, true));
      both((s) => { for (let i = 0; i < 4; i++) b.box(0.09, 0.022, 1.1 - i * 0.2, s * 0.5, r + 0.13 + i * 0.024, z, 0.004); });
    };

    // --- Тягач ---
    b.use('metal', STEEL);
    both((s) => b.box(0.1, 0.28, 6.9, s * 0.43, 0.95, 8.35));
    [5.1, 6.0, 7.2, 8.4, 9.6].forEach((z) => b.box(0.8, 0.16, 0.1, 0, 0.95, z));
    axle(10.55, 1.06, 0.58, false); axle(7.05, 1.08, 0.58, true); axle(5.72, 1.08, 0.58, true);
    // Кабина: скошенное лобовое стекло
    b.use('paint', SAND);
    const X = 2.46, cab = [[9.35, 1.16], [11.62, 1.16], [11.72, 1.3], [11.7, 1.98], [11.3, 2.92], [11.12, 3.02], [9.45, 3.02], [9.35, 2.92]];
    b.prism(cab, X);
    b.box(2.5, 0.05, 1.5, 0, 3.05, 10.3); b.box(0.7, 0.07, 0.7, 0.1, 3.1, 10.2);
    const slope = Math.atan2(0.4, 0.94);
    b.use('metal', 0x23211d); // уплотнитель стёкол
    b.at(0, 2.45, 11.515, -slope, 0, 0, () => b.box(2.24, 0.84, 0.03, 0, 0, 0));
    b.use('glass', 0x2c3a40);
    b.at(0, 2.45, 11.525, -slope, 0, 0, () => both((s) => b.box(1.05, 0.74, 0.03, s * 0.545, 0, 0.004)));
    both((s) => {
      const side = [[10.02, 2.08], [11.38, 2.08], [11.1, 2.78], [10.02, 2.78]];
      b.use('metal', 0x23211d); b.prism(side.map(([z, y]) => [z + (z > 10.5 ? 0.05 : -0.05), y + (y > 2.4 ? 0.05 : -0.05)]), 0.02, s * 1.235);
      b.use('glass', 0x2c3a40); b.prism(side, 0.02, s * 1.243);
      b.use('metal', 0x5d5340);
      [[9.92, 1.24, 2.86], [11.44, 1.24, 1.98]].forEach(([z, y0, y1]) => b.box(0.012, y1 - y0, 0.022, s * 1.234, (y0 + y1) / 2, z, 0.003)); // щели двери
      b.box(0.012, 0.022, 1.52, s * 1.234, 1.25, 10.68, 0.003);
      b.box(0.04, 0.035, 0.17, s * 1.25, 1.88, 10.12, 0.008);
      b.rod([s * 1.22, 2.7, 11.25], [s * 1.52, 2.74, 11.5], 0.016); b.rod([s * 1.22, 2.1, 11.55], [s * 1.52, 2.2, 11.5], 0.016);
      b.box(0.2, 0.5, 0.07, s * 1.54, 2.46, 11.5, 0.03);
      b.use('metal', STEEL);
      b.box(0.34, 0.05, 0.42, s * 1.07, 0.62, 11.42); b.box(0.3, 0.05, 0.4, s * 1.1, 0.95, 11.42);
      // Крылья: полукруглая арка над колёсами
      b.use('paint', SAND2);
      const arch = (z, r, x, w) => { for (let i = 0; i < 9; i++) { const a = (0.04 + (i + 0.5) / 9 * 0.92) * Math.PI; b.at(x, 0.58 + Math.sin(a) * r, z + Math.cos(a) * r, -(a - Math.PI / 2), 0, 0, () => b.box(w, 0.03, (r * Math.PI) / 9 * 1.0, 0, 0, 0, 0.005)); } };
      arch(10.55, 0.72, s * 1.06, 0.5); arch(7.05, 0.7, s * 0.86, 0.92); arch(5.72, 0.7, s * 0.86, 0.92);
      // Фары, габариты
      b.use('metal', 0x23211d); b.box(0.46, 0.24, 0.06, s * 0.88, 1.0, 11.87);
      b.use('glass', 0xe2dcc4); b.rod([s * 0.78, 1.0, 11.88], [s * 0.78, 1.0, 11.92], 0.088, 16); b.rod([s * 1.0, 1.0, 11.88], [s * 1.0, 1.0, 11.92], 0.07, 14);
      b.use('glass', 0xc06a1c); b.box(0.12, 0.07, 0.04, s * 1.12, 1.42, 11.7, 0.01); b.box(0.12, 0.06, 0.06, s * 0.95, 3.1, 11.08, 0.01);
      // Топливный бак и воздушные баллоны
      b.use('metal', 0x6a6352); b.rod([s * 0.98, 0.86, 8.1], [s * 0.98, 0.86, 9.55], 0.31, 20);
      b.use('metal', STEEL); [8.35, 9.3].forEach((z) => b.rod([s * 0.98, 0.86, z - 0.03], [s * 0.98, 0.86, z + 0.03], 0.325, 20));
    });
    b.use('paint', SAND2); b.box(2.5, 0.34, 0.24, 0, 0.98, 11.76, 0.05);
    b.use('metal', 0x2a2823); b.box(1.5, 0.42, 0.04, 0, 1.5, 11.72);
    for (let i = 0; i < 6; i++) b.box(1.42, 0.022, 0.05, 0, 1.34 + i * 0.065, 11.735, 0.005);
    both((s) => { b.rod([s * 0.3, 0.98, 11.86], [s * 0.3, 0.98, 12.0], 0.035); both((q) => b.rod([s * 0.55 + q * 0.03, 2.12, 11.69], [s * 0.55 + 0.32, 2.62 + q * 0.01, 11.48], 0.008, 5)); });
    // За кабиной: запасное колесо в раме, выхлоп, воздухозаборник, ящики
    wheel(0.62, 2.0, 8.98, 1, 0.42, 0.6);
    b.use('metal', STEEL);
    b.box(1.3, 0.08, 0.6, 0.5, 1.33, 8.95); both((s) => b.rod([0.62 + s * 0.05, 1.3, 9.26], [0.62 + s * 0.05, 2.75, 9.26], 0.03)); b.rod([0.62, 2.72, 9.26], [0.62, 2.62, 8.7], 0.03);
    b.rod([-1.05, 1.1, 9.15], [-1.05, 3.25, 9.15], 0.075, 14); b.use('metal', 0x7d7462); b.rod([-1.05, 1.7, 9.15], [-1.05, 2.75, 9.15], 0.11, 16);
    b.use('paint', SAND2); b.box(0.7, 0.75, 0.6, -0.42, 1.65, 8.9, 0.03); b.use('metal', 0x3a372f); b.rod([-0.42, 2.0, 8.9], [-0.42, 2.7, 8.9], 0.12, 14); b.rod([-0.42, 2.7, 8.9], [-0.42, 2.82, 8.9], 0.2, 14);
    b.use('metal', STEEL); b.box(1.0, 0.1, 1.1, 0, 1.2, 6.4); // седло
    b.use('metal', 0x23211d); [[-0.2, 0.05], [0, 0.1], [0.2, 0.05]].forEach(([x, d]) => b.path([[x, 1.9, 8.6], [x, 1.45 - d, 8.15], [x, 1.6, 7.75]], 0.02));

    // --- Полуприцеп: рама, отсеки по бортам, жёлоб под стрелу посередине ---
    b.use('metal', STEEL);
    both((s) => { b.box(0.14, 0.36, 9.2, s * 0.5, 1.2, -1.45); b.box(0.14, 0.24, 4.6, s * 0.5, 1.44, 5.2); });
    for (let z = -5.8; z < 7; z += 1.15) b.box(1.0, 0.18, 0.12, 0, z > 3 ? 1.44 : 1.22, z);
    [-0.75, -2.1, -3.45, -4.8].forEach((z) => axle(z, 1.12, 0.6, true));
    b.use('paint', SAND2); b.box(1.2, 0.05, 11.6, 0, 1.6, 0.4, 0.01); // дно жёлоба
    both((s) => {
      // Отсеки с дверцами: петли, ручки, замки, решётки
      const y0 = 1.32, y1 = 2.5, xo = 1.42;
      const bays = [[-6.05, -4.55, 0], [-4.5, -3.0, 1], [-2.95, -1.45, 0], [-1.4, 0.1, 1], [0.15, 1.65, 0], [1.7, 3.2, 2], [3.25, 4.75, 0]];
      bays.forEach(([a, z, kind]) => {
        const c = (a + z) / 2, w = z - a, low = c > 0.4 ? 0.86 : y0;
        b.use('paint', kind === 1 ? 0xa68d58 : SAND);
        b.box(0.84, y1 - low, w, s * 1.0, (y1 + low) / 2, c, 0.03);
        b.use('paint', SAND2); b.box(0.03, y1 - low - 0.18, w - 0.16, s * (xo + 0.005), (y1 + low) / 2, c, 0.012);
        b.use('metal', 0x4b4537);
        [-0.3, 0.3].forEach((k) => b.box(0.035, 0.05, 0.14, s * (xo + 0.025), y1 - 0.12, c + k * w, 0.008));
        b.box(0.04, 0.05, 0.2, s * (xo + 0.03), low + 0.24, c, 0.01);
        if (kind === 2) for (let i = 0; i < 9; i++) b.at(s * (xo + 0.025), 1.4 + i * 0.09, c, 0, 0, s * 0.5, () => b.box(0.05, 0.015, w * 0.62, 0, 0, 0, 0.003));
        else if (kind === 1) { b.use('paint', 0xe6dfc6); b.box(0.01, 0.13, 0.2, s * (xo + 0.022), y1 - 0.36, c + 0.4, 0.002); b.use('paint', 0x9c2a1e); b.box(0.012, 0.04, 0.2, s * (xo + 0.024), y1 - 0.27, c + 0.4, 0.002); }
      });
      // Передний аппаратный отсек над седлом
      b.use('paint', SAND); b.box(0.86, 1.0, 2.55, s * 0.99, 2.06, 6.08, 0.03);
      b.use('paint', SAND2); both((q) => b.box(0.03, 0.8, 1.1, s * 1.425, 2.06, 6.08 + q * 0.62, 0.012));
      b.use('metal', 0x4b4537); both((q) => b.box(0.045, 0.18, 0.05, s * 1.445, 2.06, 6.08 + q * 0.12, 0.01));
      // Поручни, брызговики, отражатели, подножки
      b.use('metal', 0x5d5647);
      b.path([[s * 1.36, 2.5, -5.8], [s * 1.36, 2.78, -5.7], [s * 1.36, 2.78, 6.9], [s * 1.36, 2.5, 7.1]], 0.018);
      for (let z = -4.4; z < 6.6; z += 1.5) b.rod([s * 1.36, 2.48, z], [s * 1.36, 2.78, z], 0.014);
      b.use('rubber', 0x24221f); b.box(0.8, 0.5, 0.02, s * 1.0, 0.72, -5.55, 0.004); b.box(0.8, 0.5, 0.02, s * 1.0, 0.72, 0.08, 0.004);
      b.use('glass', 0xc4631a); [-4.0, -0.6, 2.4, 5.2].forEach((z) => b.box(0.02, 0.05, 0.1, s * 1.44, 1.36, z, 0.004));
      b.use('metal', STEEL); [0.55, 0.82, 1.09].forEach((y) => b.box(0.05, 0.03, 0.5, s * 1.46, y, 2.45, 0.006)); both((q) => b.box(0.03, 0.72, 0.03, s * 1.46, 0.9, 2.45 + q * 0.25, 0.005));
      // Гидроопоры, выдвинуты на грунт
      [[-6.35, 1.5], [3.95, 1.5]].forEach(([z, x]) => {
        b.use('paint', SAND2); b.box(1.3, 0.24, 0.26, s * 1.02, 1.12, z, 0.03); b.box(0.28, 0.95, 0.3, s * x, 1.0, z, 0.03);
        b.use('metal', 0xa9a598); b.rod([s * x, 0.12, z], [s * x, 0.6, z], 0.075, 14);
        b.use('metal', STEEL); b.at(s * x, 0.0, z, -Math.PI / 2, 0, 0, () => b.lathe([[0.36, 0.0], [0.34, 0.07], [0.12, 0.14], [0, 0.14]], 18));
        b.use('metal', 0x23211d); b.path([[s * x, 1.45, z + 0.1], [s * (x - 0.1), 1.62, z + 0.3], [s * (x - 0.3), 1.4, z + 0.5]], 0.018);
      });
    });
    b.use('paint', SAND); b.box(1.14, 0.8, 0.9, 0, 1.98, 6.85, 0.03);
    b.use('metal', 0x5d5647); b.path([[1.3, 2.5, 6.4], [1.3, 5.2, 6.4]], 0.012, 5); // антенна
    b.use('metal', STEEL); both((s) => { b.box(0.14, 1.0, 0.7, s * 0.5, 1.72, -5.95, 0.03); }); // кронштейны шарнира
    b.use('metal', 0x9a9484); b.rod([-0.66, 1.92, -5.95], [0.66, 1.92, -5.95], 0.09, 16);

    // --- Стрела: перед пуском опущена на полуприцеп, ракета стоит на столе свободно ---
    const tilt = 1.0;
    b.at(0, 1.92, -5.95, tilt, 0, 0, () => {
      // Местные оси: Y вдоль стрелы, −Z к ракете
      b.use('paint', SAND2);
      both((s) => {
        b.at(s * 0.36, 0, 0, 0, 0, 0, () => b.prism([[-0.16, -0.25], [0.3, -0.25], [0.46, 1.2], [0.42, 5.4], [0.18, 7.0], [-0.16, 7.0]], 0.07));
        b.box(0.09, 5.6, 0.2, s * 0.33, 9.75, -0.05);
        b.box(0.07, 5.6, 0.07, s * 0.33, 9.75, 0.3);
      });
      b.box(0.68, 6.9, 0.05, 0, 3.4, -0.1, 0.01);
      b.use('metal', STEEL);
      for (let i = 0; i < 12; i++) { const y = 7.0 + i * 0.46; b.box(0.62, 0.05, 0.07, 0, y, -0.05, 0.008); both((s) => b.rod([s * 0.33, y, i % 2 ? 0.28 : -0.03], [s * 0.33, y + 0.46, i % 2 ? -0.03 : 0.28], 0.022, 6)); }
      for (let y = 0.8; y < 7; y += 0.9) b.box(0.7, 0.07, 0.07, 0, y, 0.3, 0.008);
      // Лестница на правом борту
      b.use('metal', 0x2c2a25);
      both((q) => b.box(0.035, 11.2, 0.05, 0.52, 6.7, 0.1 + q * 0.2, 0.006));
      for (let y = 1.3; y < 12.2; y += 0.36) b.rod([0.52, y, -0.1], [0.52, y, 0.3], 0.016, 6);
      for (let y = 1.6; y < 12.2; y += 2.1) b.box(0.18, 0.05, 0.05, 0.44, y, 0.1, 0.006);
      // Электрический ящик и кабель-трасса по левому борту
      b.use('paint', SAND); b.box(0.32, 1.7, 0.62, -0.56, 5.6, 0.1, 0.04);
      b.use('metal', 0x23211d); both((q) => b.path([[-0.44, 0.3, 0.1 + q * 0.05], [-0.42, 4.7, 0.1 + q * 0.05]], 0.022)); b.path([[-0.44, 6.5, 0.1], [-0.42, 12.0, 0.1], [-0.5, 12.6, -0.1]], 0.024);
      // Захваты: полукольца с раскрытыми губками; радиус под корпус 1,25 м. Ось ракеты в 1,53 м от шарнира
      const axis = -1.0, ring = R * MISSILE_M + 0.06;
      const clampRing = (y, h, big) => b.at(0, y, axis, -Math.PI / 2, 0, 0, () => {
        b.use('metal', 0x2a2d2c);
        const from = -Math.PI, to = 0; // открыт в сторону ракеты
        for (const z of big ? [-h, h] : [0]) {
          b.lathe([[ring, z - 0.07], [ring + 0.11, z - 0.07], [ring + 0.11, z + 0.07], [ring, z + 0.07], [ring, z - 0.07]], 18, null, false, from, to);
          both((s) => b.at(s * (ring + 0.05), 0, z, 0, 0, -s * 0.5, () => { b.box(0.11, 0.62, 0.13, 0, 0.3, 0, 0.02); b.use('rubber', 0x191817); b.box(0.05, 0.4, 0.11, -s * 0.07, 0.34, 0, 0.01); b.use('metal', 0x2a2d2c); }));
        }
        if (big) { b.box(0.95, 0.24, h * 2.2, 0, -ring - 0.18, 0, 0.03); both((s) => { b.box(0.16, 0.5, h * 2.1, s * (ring + 0.12), -0.16, 0, 0.03); b.rod([s * 0.4, -ring - 0.2, 0], [s * (ring + 0.2), -0.1, 0], 0.045, 10); }); }
        else b.box(0.7, 0.32, 0.26, 0, -ring - 0.14, 0, 0.03);
      });
      clampRing(11.35, 0.42, true); clampRing(3.1, 0, false);
      // Дуга над носом ракеты с кабелем к боевой части
      b.use('metal', 0x4a4538);
      const hoop = [[0, 12.5, 0], [0, 14.6, 0.05], [0, 15.6, -0.12], [0, 16.0, -0.45], [0, 15.85, -0.8], [0, 15.4, -0.98]];
      both((s) => b.path(hoop.map(([, y, z], i) => [s * [0.3, 0.13, 0.08, 0.06, 0.05, 0.03][i], y, z]), 0.03, 8));
      [13.2, 13.9, 14.6].forEach((y, i) => b.rod([-0.22 + i * 0.045, y, 0.03], [0.22 - i * 0.045, y, 0.03], 0.018, 6));
    });
    // Гидроцилиндры подъёма
    const boom = (y, z) => [1.92 + Math.cos(tilt) * y - Math.sin(tilt) * z, -5.95 + Math.sin(tilt) * y + Math.cos(tilt) * z];
    both((s) => {
      const [hy, hz] = boom(4.9, 0.25), a = [s * 0.2, 1.75, 2.6], c = [s * 0.2, hy, hz], mid = a.map((v, i) => v + (c[i] - v) * 0.62);
      b.use('paint', SAND2); b.rod(a, mid, 0.115, 16);
      b.use('metal', 0xc9c6bb); b.rod(mid, c, 0.068, 14);
      b.use('metal', STEEL); b.rod([mid[0], mid[1] - 0.03, mid[2] + 0.03], [mid[0], mid[1] + 0.03, mid[2] - 0.03], 0.135, 16);
    });
    b.use('metal', STEEL); b.box(0.9, 0.3, 0.3, 0, 1.72, 2.65, 0.03); { const [y, z] = boom(4.9, 0.25); b.rod([-0.38, y, z], [0.38, y, z], 0.06, 12); }
    // Ложемент, на который стрела ложится в походе
    b.use('metal', STEEL); both((s) => b.rod([s * 0.4, 1.6, 4.6], [s * 0.3, 2.62, 4.6], 0.05, 8)); b.box(0.8, 0.12, 0.2, 0, 2.66, 4.6, 0.03);

    // --- Пусковой стол ---
    b.at(0, 0, TABLE_Z, 0, 0, 0, () => {
      b.use('metal', STEEL);
      both((s) => { b.box(0.14, 0.18, 1.7, s * 0.52, 0.72, 1.15); });
      b.at(0, 0, 0, -Math.PI / 2, 0, 0, () => {
        b.use('metal', 0x3b3830);
        b.lathe([[0.86, 0.6], [1.02, 0.6], [1.02, 0.78], [0.86, 0.78], [0.86, 0.6]], 36);
        b.use('metal', 0x57503f); b.lathe([[0.88, 0.78], [0.98, 0.78], [0.98, 0.86], [0.88, 0.86], [0.88, 0.78]], 36);
        b.use('metal', 0x2a2521); b.lathe([[0.8, 0.1], [0.42, 0.2], [0.16, 0.36], [0, 0.48]], 28, null, true); // газоотбойный конус
        b.lathe([[0.95, 0.0], [0.95, 0.06], [0.8, 0.1]], 28);
      });
      for (let i = 0; i < 4; i++) b.at(0, 0, 0, 0, (i * Math.PI) / 2, 0, () => {
        // Стойка под стабилизатор, поворотный зажим, винтовой домкрат
        b.use('metal', 0x3b3830); b.box(0.2, TABLE_Y - 0.86, 0.22, 0.93, (TABLE_Y + 0.86) / 2, 0, 0.02); b.box(0.36, 0.06, 0.3, 0.93, TABLE_Y - 0.02, 0, 0.015);
        b.use('metal', 0x8d8778); b.rod([1.16, TABLE_Y - 0.1, 0], [1.16, TABLE_Y + 0.02, 0], 0.03, 8);
        b.at(0, 0, 0, 0, Math.PI / 4, 0, () => {
          b.use('metal', STEEL); b.box(0.5, 0.16, 0.2, 1.12, 0.68, 0, 0.03); b.rod([1.3, 0.1, 0], [1.3, 0.8, 0], 0.07, 12);
          b.use('metal', 0xa9a598); b.rod([1.3, 0.78, 0], [1.3, 0.96, 0], 0.035, 10);
          b.use('metal', STEEL); b.at(1.3, 0, 0, -Math.PI / 2, 0, 0, () => b.lathe([[0.27, 0], [0.26, 0.06], [0.09, 0.12], [0, 0.12]], 16)); b.rod([1.3, 0.3, 0], [0.92, 0.66, 0], 0.035, 8);
        });
      });
      b.use('metal', 0x23211d); // кабели от прицепа к столу
      [[-0.3, 0.02], [-0.22, 0.06], [0.28, 0.0]].forEach(([x, d]) => b.path([[x, 1.35, 1.5], [x * 1.2, 0.5 - d, 1.35], [x * 1.4, 0.06, 1.2 + d], [x * 1.8, 0.05, 1.05], [x * 1.6, 0.62, 0.95]], 0.022));
    });
    return b;
  }

  // Краска установки: пыль, потёки, сколы. Плитка без швов, нейтральная: цвет задают вершины
  function paintTelTile() {
    const S = 512, c = canvas(S, S), g = c.getContext('2d'), rnd = random(977);
    g.fillStyle = '#e9e6df';
    g.fillRect(0, 0, S, S);
    const wrap = (fn) => { for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) { g.save(); g.translate(dx, dy); fn(); g.restore(); } };
    for (let i = 0; i < 46; i++) {
      const x = rnd() * S, y = rnd() * S, r = 30 + rnd() * 90, dark = rnd() < 0.6, a = 0.05 + rnd() * 0.07;
      wrap(() => { const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, dark ? `rgba(96,80,56,${a})` : `rgba(255,252,240,${a})`); q.addColorStop(1, dark ? 'rgba(96,80,56,0)' : 'rgba(255,252,240,0)'); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); });
    }
    for (let i = 0; i < 70; i++) {
      const x = rnd() * S, y = rnd() * S, h = 30 + rnd() * 150, w = 1 + rnd() * 3, a = 0.05 + rnd() * 0.1;
      wrap(() => { const q = g.createLinearGradient(0, y, 0, y + h); q.addColorStop(0, `rgba(74,58,36,${a})`); q.addColorStop(1, 'rgba(74,58,36,0)'); g.fillStyle = q; g.fillRect(x, y, w, h); });
    }
    for (let i = 0; i < 90; i++) { const x = rnd() * S, y = rnd() * S, w = 1 + rnd() * 4, h = 1 + rnd() * 3; g.fillStyle = `rgba(58,48,36,${0.2 + rnd() * 0.35})`; g.fillRect(x, y, w, h); }
    const im = g.getImageData(0, 0, S, S), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(im, 0, 0);
    return c;
  }

  let telCache = null;
  function addLauncher(engine, rig) {
    if (!telCache) {
      const map = new T.CanvasTexture(paintTelTile());
      map.wrapS = map.wrapT = T.RepeatWrapping;
      map.anisotropy = engine.maxAnisotropy || 8;
      const std = (o) => new T.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 1, ...o });
      const mats = {
        paint: std({ map, roughness: 0.74, metalness: 0.1 }),
        metal: std({ map, roughness: 0.52, metalness: 0.35 }),
        rubber: std({ map, roughness: 0.94, metalness: 0.02 }),
        glass: std({ roughness: 0.12, metalness: 0.45 })
      };
      const b = buildTel();
      telCache = Object.keys(b.sets).filter((k) => b.sets[k].p.length).map((k) => [b.geometry(k).scale(1 / TEL_M, 1 / TEL_M, 1 / TEL_M), mats[k]]);
    }
    telCache.forEach(([g, m]) => rig.add(new T.Mesh(g, m)));
  }

  // ---------- Ракета на столе ----------
  // Стоит ровно там, откуда стартует настоящая: launchThreat снимает её и в том же кадре ставит цель.
  // Из сцены именно убираем, а не прячем: по габариту установки считается стартовый дым
  const VEHICLE_SCALE = { ballistic: 0.00089, ghadr: 0.0007 }; // как threatScale в engine3d.js
  const RELOAD_SEC = 1.2; // за сколько проявляется новая ракета

  function park(engine, launcher, modelType) {
    const m = engine._createVehicleMesh(modelType, 0xffffff), ud = m.userData;
    ud.plumeGroup.visible = false;
    m.scale.setScalar(VEHICLE_SCALE[modelType] / launcher.rig.scale.x);
    m.position.set(0, api.launchY(launcher.kind), api.tableZ);
    m.rotation.x = -Math.PI / 2;
    const mats = new Set();
    [ud.boosterGroup, ud.warheadGroup].forEach((g) => g.children.forEach((o) => o.isMesh && mats.add(o.material)));
    launcher.parked = { mesh: m, mats: [...mats], shown: 1 };
    launcher.rig.add(m);
  }
  function release(launcher) {
    const p = launcher.parked;
    if (!p) return;
    launcher.rig.remove(p.mesh);
    p.shown = 0;
  }
  // Новая ракета появляется, когда прежняя долетела, сбита или симуляция сброшена
  function reload(engine, dt) {
    for (const key in engine.shahabLaunchers) for (const l of engine.shahabLaunchers[key]) {
      const p = l.parked;
      if (!p || p.shown >= 1) continue;
      if (l.flight && l.flight.alive && engine.threats.includes(l.flight)) continue;
      l.flight = null;
      if (!p.mesh.parent) l.rig.add(p.mesh);
      p.shown = Math.min(1, p.shown + dt / RELOAD_SEC);
      p.mats.forEach((m) => (m.opacity = p.shown));
    }
  }

  const api = (window.Shahab3Model = {
    kit: { Builder, canvas, blotches, random, smooth, clamp01 }, // общие инструменты для flyer-models.js
    addMissile,
    addLauncher,
    park,
    release,
    reload,
    noseZ: Z.tip,
    baseZ: Z.sep,
    radius: R,
    // Центр ракеты над столом в единицах установки: стабилизаторы стоят на опорах
    // («Гадр», ballisticMid, — по размерам из ghadr-model.js)
    launchY: (kind) => (TABLE_Y + (kind === 'ballisticMid' ? -window.GhadrModel.finZ * window.GhadrModel.unitM : -Z.fin * MISSILE_M)) / TEL_M,
    tableZ: TABLE_Z / TEL_M
  });
})();
