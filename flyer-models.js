// БПЛА Shahed-136 на белом пикапе и крылатая ракета «Сумар» на трёхосном грузовике (по фотографиям и чертежам).
// Здесь внешний вид, посадка на направляющие и сброс стартового ускорителя; полёт считает engine3d.js.
// Подключается после shahab3-model.js (берёт у него сборщик геометрии) и до engine3d.js. Все размеры в метрах.
(function () {
  'use strict';
  const T = window.THREE, kit = window.Shahab3Model && window.Shahab3Model.kit;
  if (!T || !kit) return;
  const { Builder, canvas, blotches, random, smooth, clamp01 } = kit;
  const TAU = Math.PI * 2, V = (x, y, z) => new T.Vector3(x, y, z), both = (fn) => [-1, 1].forEach(fn);
  const lerp = (a, b, k) => a + (b - a) * k;

  // Метров в единице модели: threatScale и масштаб установки в engine3d.js, 1 ед. сцены = 4000 м
  const UNIT_M = { uav: 0.00027 * 4000, cruise: 0.00046 * 4000 }, RIG_M = 0.00036 * 4000;
  // s — расстояние от носа; середина модели (начало координат) в MID
  const MID = { uav: 1.75, cruise: 3.6 };
  const LEN = { uav: 3.5, cruise: 6.04 };

  // Гладкая поверхность по сетке точек: нормали усредняются, ref — точка внутри тела (inward — смотреть к ней)
  function surf(b, nu, nv, P, uv, ref, inward) {
    const g = [], N = [];
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) g.push(P(i, j));
    const at = (i, j) => g[i * (nv + 1) + j];
    let sum = 0;
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const wrapU = at(0, j).distanceTo(at(nu, j)) < 1e-6;
      const a = wrapU && (i === 0 || i === nu) ? at(1, j).clone().sub(at(nu - 1, j)) : at(Math.min(nu, i + 1), j).clone().sub(at(Math.max(0, i - 1), j));
      const c = at(i, Math.min(nv, j + 1)).clone().sub(at(i, Math.max(0, j - 1)));
      const n = a.cross(c);
      if (n.lengthSq() < 1e-16) n.set(0, 0, 0); else n.normalize();
      N.push(n);
      sum += Math.sign(n.dot(at(i, j).clone().sub(ref)));
    }
    const flip = inward ? sum > 0 : sum < 0;
    N.forEach((n, k) => { // схлопнутые точки (кончик носа) берут нормаль соседей
      if (n.lengthSq() > 0) return;
      const j = k % (nv + 1), q = N[k + (j < nv ? 1 : -1)];
      n.copy(q && q.lengthSq() ? q : V(0, 1, 0));
    });
    const put = (i, j) => { const k = i * (nv + 1) + j; b.vertex(g[k], flip ? N[k].clone().negate() : N[k], ...(uv ? uv(g[k], i / nu, j / nv) : [0, 0])); };
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      if (flip) { put(i, j); put(i, j + 1); put(i + 1, j + 1); put(i, j); put(i + 1, j + 1); put(i + 1, j); }
      else { put(i, j); put(i + 1, j + 1); put(i, j + 1); put(i, j); put(i + 1, j); put(i + 1, j + 1); }
    }
  }
  // Пластина (киль, перо) в плоскости YZ со скошенными кромками; poly — [z, y] по кругу, выпуклая
  function plate(b, poly, t, inset, uv, x = 0) {
    const c = poly.reduce((a, p) => [a[0] + p[0] / poly.length, a[1] + p[1] / poly.length], [0, 0]), O = V(x, c[1], c[0]);
    const inn = poly.map(([z, y]) => { const l = Math.hypot(z - c[0], y - c[1]) || 1, k = Math.max(0, 1 - inset / l); return [c[0] + (z - c[0]) * k, c[1] + (y - c[1]) * k]; });
    both((s) => {
      const w = uv && ((p) => uv(p, s));
      b.face(inn.map(([z, y]) => V(x + (s * t) / 2, y, z)), O, w);
      poly.forEach((p, i) => { const j = (i + 1) % poly.length; b.face([V(x, p[1], p[0]), V(x, poly[j][1], poly[j][0]), V(x + (s * t) / 2, inn[j][1], inn[j][0]), V(x + (s * t) / 2, inn[i][1], inn[i][0])], O, w); });
    });
  }
  const naca = (u) => 2.969 * Math.sqrt(u) - 1.26 * u - 3.516 * u * u + 2.843 * u * u * u - 1.015 * u * u * u * u;
  // Крыло по сечениям: sec(k) → { x, y, le, te, t, back } (z передней и задней кромки, толщина, толщина у задней кромки)
  function wing(b, nSpan, nChord, sec, uv) {
    const pt = (k, i, side) => { const q = sec(k), u = Math.pow(i / nChord, 1.7), h = (q.t / 2) * naca(u) + (u * q.back) / 2; return V(q.x, q.y + side * h, lerp(q.le, q.te, u)); };
    const m = sec(0.5), O = V(m.x, m.y, (m.le + m.te) / 2);
    both((side) => surf(b, nSpan, nChord, (i, j) => pt(i / nSpan, j, side), uv && ((p) => uv(p, side)), O));
    for (let i = 0; i < nSpan; i++) b.face([pt(i / nSpan, nChord, 1), pt((i + 1) / nSpan, nChord, 1), pt((i + 1) / nSpan, nChord, -1), pt(i / nSpan, nChord, -1)], O, uv && ((p) => uv(p, 1)));
    for (const k of [0, 1]) for (let j = 0; j < nChord; j++) { const q = [pt(k, j, 1), pt(k, j + 1, 1), pt(k, j + 1, -1), pt(k, j, -1)]; b.face(j ? q : [q[0], q[1], q[2]], O, uv && ((p) => uv(p, 1))); }
  }

  // Общая «кисть» для атласов: швы, заклёпки, лючки
  function brush(g, dark, light) {
    const o = {
      line(x0, y0, x1, y1, a = 0.4, w = 1.6) { for (const [c, d] of [[`rgba(${light},${a * 0.7})`, 1.3], [`rgba(${dark},${a})`, 0]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(x0 + d, y0 + d); g.lineTo(x1 + d, y1 + d); g.stroke(); } },
      dot(x, y, r = 1.5, a = 0.5) { g.fillStyle = `rgba(${dark},${a})`; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.fillStyle = `rgba(${light},${a})`; g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.4, 0, TAU); g.fill(); },
      // Крышка по точкам, винты через step
      hatch(pts, step = 22, a = 0.42) {
        g.fillStyle = `rgba(${dark},0.045)`; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.fill();
        const c = pts.reduce((q, p) => [q[0] + p[0] / pts.length, q[1] + p[1] / pts.length], [0, 0]);
        pts.forEach((p, i) => {
          const q = pts[(i + 1) % pts.length]; o.line(...p, ...q, a);
          const inn = (r) => { const l = Math.hypot(r[0] - c[0], r[1] - c[1]) || 1; return [r[0] + ((c[0] - r[0]) / l) * 7, r[1] + ((c[1] - r[1]) / l) * 7]; }, A = inn(p), B = inn(q), n = Math.max(1, Math.round(Math.hypot(B[0] - A[0], B[1] - A[1]) / step));
          for (let k = 0; k < n; k++) o.dot(lerp(A[0], B[0], k / n), lerp(A[1], B[1], k / n), 1.5, 0.55);
        });
      },
      rect(x, y, w, h, step, a) { o.hatch([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], step, a); },
      grain(w, h, amp, rnd) { const im = g.getImageData(0, 0, w, h), d = im.data; for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * amp; d[i] += n; d[i + 1] += n; d[i + 2] += n; } g.putImageData(im, 0, 0); },
      streak(x, y, h, w, a, col = dark) { const q = g.createLinearGradient(0, y, 0, y + h); q.addColorStop(0, `rgba(${col},${a})`); q.addColorStop(1, `rgba(${col},0)`); g.fillStyle = q; g.fillRect(x, y, w, h); }
    };
    return o;
  }

  // ================= Shahed-136: длина 3,5 м, размах 2,5 м, фюзеляж 0,33 м =================
  // Атлас 2048²: крыло сверху, крыло снизу, развёртка фюзеляжа, кили, чистая краска
  const UA = { px: 330, w: 858, fus: 1716, finY: 1185, finPx: 700, plain: [800, 1190, 1200, 840] };
  const UR = 0.165, WING = { root: 0.98, k: 1.5, tip: 1.27, hinge: 3.115, te: 3.275, cut: 0.245 };
  const uS = (z) => MID.uav - z, uZ = (s) => MID.uav - s, uvPx = (x, y) => [x / 2048, 1 - y / 2048];
  const uWingUv = (p, side) => uvPx(side > 0 ? (1.3 - p.x) * UA.px : UA.w + (p.x + 1.3) * UA.px, uS(p.z) * UA.px + 2);
  const uFusUv = (a, z) => uvPx(UA.fus + 4 + a * 324, uS(z) * UA.px + 2);
  const uFinUv = (p, side) => uvPx((side < 0 ? 380 : 10) + (uS(p.z) - 2.88) * UA.finPx, UA.finY + (0.25 - p.y) * UA.finPx);
  const uPlain = (p) => uvPx(UA.plain[0] + 20 + (((p.x + 5) * 0.37 + (p.y + 5) * 0.21) % 1) * 1100, UA.plain[1] + 20 + (((p.z + 5) * 0.23) % 1) * 800);
  const leS = (x) => WING.root + Math.max(0, x - 0.15) * WING.k;

  function paintUav() {
    const c = canvas(2048, 2048), g = c.getContext('2d'), rnd = random(1361), P = UA.px, B = brush(g, '38,40,40', '255,255,250');
    g.fillStyle = '#d3d1c6'; g.fillRect(0, 0, 2048, 2048);
    blotches(g, 0, 0, 2048, 2048, 36, 36, 0.07, [120, 116, 100], [250, 250, 244], rnd);
    blotches(g, 0, 0, 2048, 2048, 240, 240, 0.045, [104, 100, 88], [255, 255, 250], rnd);
    for (let i = 0; i < 240; i++) B.streak(rnd() * 2048, rnd() * 1120, 30 + rnd() * 160, 1 + rnd() * 4, 0.03 + rnd() * 0.05, '84,78,64');
    for (const [ox, top] of [[0, 1], [UA.w, 0]]) {
      const X = (x) => ox + (1.3 + (top ? -x : x)) * P, Y = (s) => s * P + 2;
      both((s) => {
        B.line(X(s * 0.77), Y(leS(0.77)), X(s * 0.77), Y(WING.te), 0.45); // стык съёмной консоли
        for (let y = leS(0.77) + 0.08; y < 3.1; y += 0.11) { B.dot(X(s * 0.752), Y(y)); B.dot(X(s * 0.788), Y(y)); }
        B.line(X(s * 0.2), Y(1.3), X(s * 1.22), Y(leS(1.22) + 0.05), 0.2); // накладка передней кромки
        B.line(X(s * 0.25), Y(3.02), X(s * 1.26), Y(3.02), 0.22);
        const tri = (x0, x1, a, z) => B.hatch([[X(s * x0), Y(a)], [X(s * x0), Y(z)], [X(s * x1), Y(z)], [X(s * x1), Y(leS(x1) + 0.13)]], 20);
        tri(0.46, 0.7, leS(0.46) + 0.13, 2.02); tri(0.84, 1.08, leS(0.84) + 0.16, 2.62);
        const box = (x0, x1, a, z) => B.rect(Math.min(X(s * x0), X(s * x1)), Y(a), Math.abs(x1 - x0) * P, (z - a) * P, 20);
        if (top) { box(0.46, 0.7, 2.14, 2.6); box(0.25, 0.68, 2.76, 2.98); box(0.86, 1.14, 2.74, 2.98); }
        else { box(0.3, 0.7, 2.2, 2.5); box(0.88, 1.12, 2.78, 2.96); }
        const q = g.createLinearGradient(X(s * 0.24), 0, X(s * 0.75), 0); // копоть от мотора
        q.addColorStop(0, `rgba(40,34,28,${top ? 0.16 : 0.3})`); q.addColorStop(1, 'rgba(40,34,28,0)');
        g.fillStyle = q; g.fillRect(Math.min(X(s * 0.24), X(s * 0.75)), Y(2.95), 0.51 * P, 0.36 * P);
      });
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(30,32,34,0.75)'; g.font = 'bold 13px Arial, sans-serif';
      both((s) => { g.fillText('NO STEP', X(s * 0.5), Y(3.2)); g.fillText('NO STEP', X(s * 1.0), Y(3.2)); });
    }
    // Фюзеляж: шов у низа, верх посередине полосы
    const F = (a) => UA.fus + 4 + a * 324, Y = (s) => s * P + 2;
    g.fillStyle = '#17191b'; g.fillRect(UA.fus, Y(0.8), 332, 0.055 * P); // чёрный поясок за боевой частью
    [0.3, 1.02, 1.6, 2.28, 2.9].forEach((s, i) => { B.line(UA.fus, Y(s), 2048, Y(s), i ? 0.4 : 0.2); if (i) for (let a = 0.02; a < 1; a += 0.05) B.dot(F(a), Y(s) + 6); });
    B.rect(F(0.38), Y(1.08), 78, 0.42 * P, 18); B.rect(F(0.39), Y(1.68), 71, 0.5 * P, 18); B.rect(F(0.38), Y(2.36), 78, 0.42 * P, 18);
    both((s) => { for (const y of [0.28, 0.6]) B.dot(F(0.5 + s * 0.17), Y(y), 3.2, 0.7); B.rect(F(0.5 + s * 0.3) - 16, Y(1.9), 32, 60, 14); });
    { const q = g.createLinearGradient(0, Y(2.5), 0, Y(3.15)); q.addColorStop(0, 'rgba(40,34,28,0)'); q.addColorStop(1, 'rgba(40,34,28,0.32)'); g.fillStyle = q; g.fillRect(UA.fus, Y(2.5), 332, 0.65 * P); }
    // Кили: бортовой номер снаружи и внутри
    for (const [ox, m] of [[10, 1], [380, -1]]) {
      g.save(); g.translate(ox + 245, UA.finY + 95); g.scale(m, 1); g.fillStyle = 'rgba(28,30,32,0.88)'; g.font = 'bold 76px Arial, sans-serif'; g.fillText('A136', 0, 0); g.font = 'bold 20px Arial, sans-serif'; g.fillText('LOT 7', 40, -60); g.restore();
      B.line(ox + 200, UA.finY, ox + 230, UA.finY + 350, 0.16);
    }
    B.grain(2048, 2048, 7, rnd);
    return c;
  }

  const fusR = (s) => { // нос — вытянутый купол, за крылом талия, у мотора капот
    if (s < 0.62) return UR * Math.sqrt(Math.max(0, 1 - Math.pow(1 - s / 0.62, 2.2)));
    if (s < 1.35) return UR;
    if (s < 2.55) return lerp(UR, 0.13, smooth((s - 1.35) / 1.2));
    return lerp(0.13, 0.142, smooth((s - 2.55) / 0.3));
  };

  function buildUavBody() {
    const b = new Builder();
    b.use('paint');
    const prof = [];
    for (let i = 0; i <= 16; i++) { const s = 0.62 * Math.pow(i / 16, 2); prof.push([fusR(s), uZ(s)]); }
    for (let s = 0.7; s < 3.06; s += 0.12) prof.push([fusR(s), uZ(s)]);
    prof.push([0.142, uZ(3.09)], [0.13, uZ(3.1)]);
    b.lathe(prof.reverse(), 36, uFusUv, true, -Math.PI / 2, 1.5 * Math.PI);
    b.lathe([[UR + 0.0025, uZ(0.862)], [UR + 0.0025, uZ(0.795)]], 36, uFusUv, false, -Math.PI / 2, 1.5 * Math.PI);
    both((s) => {
      // Консоль: корень в фюзеляже, у мотора вырез под задней кромкой
      wing(b, 14, 14, (k) => { const x = lerp(0.08, WING.tip, k); return { x: s * x, y: 0, le: uZ(leS(x)), te: uZ(x < WING.cut ? 3.06 : WING.hinge), t: lerp(0.185, 0.045, Math.pow(k, 0.8)), back: 0.03 }; }, uWingUv);
      // Элевоны: внутренний и внешний, со щелями
      for (const [x0, x1] of [[0.262, 0.762], [0.778, 1.255]]) {
        const z0 = uZ(WING.hinge + 0.007), z1 = uZ(WING.te), h = 0.015, O = V(s * (x0 + x1) / 2, 0, (z0 + z1) / 2), q = (x, y, z) => V(s * x, y, z), up = (p) => uWingUv(p, 1), dn = (p) => uWingUv(p, -1);
        b.face([q(x0, h, z0), q(x1, h, z0), q(x1, 0.002, z1), q(x0, 0.002, z1)], O, up); b.face([q(x0, -h, z0), q(x1, -h, z0), q(x1, -0.002, z1), q(x0, -0.002, z1)], O, dn);
        b.face([q(x0, h, z0), q(x1, h, z0), q(x1, -h, z0), q(x0, -h, z0)], O, up); b.face([q(x0, 0.002, z1), q(x1, 0.002, z1), q(x1, -0.002, z1), q(x0, -0.002, z1)], O, up);
        for (const x of [x0, x1]) b.face([q(x, h, z0), q(x, 0.002, z1), q(x, -0.002, z1), q(x, -h, z0)], O, up);
      }
      // Киль-шайба вверх и вниз, снаружи обтекатель узла крепления
      plate(b, [[3.39, 0.225], [3.12, 0.225], [2.9, 0.0], [3.08, -0.215], [3.36, -0.225]].map(([a, y]) => [uZ(a), y]), 0.024, 0.045, uFinUv, s * (WING.tip + 0.014));
      surf(b, 10, 10, (i, j) => { const a = (i / 10) * TAU, k = j / 10, r = 0.024 * Math.sin(Math.PI * Math.pow(k, 0.7)); return V(s * (WING.tip + 0.026) + Math.cos(a) * r * 0.8, Math.sin(a) * r, uZ(lerp(2.93, 3.3, k))); }, uPlain, V(s * (WING.tip + 0.026), 0, uZ(3.1)));
      // Тяги элевонов, приёмник воздушного давления, шлица антенны
      b.use('dark');
      for (const x of [0.5, 0.98]) { b.box(0.012, 0.05, 0.035, s * x, 0.035, uZ(3.13), 0.003); b.rod([s * x, 0.055, uZ(3.13)], [s * x, 0.03, uZ(2.99)], 0.0045, 6); b.box(0.035, 0.014, 0.06, s * x, 0.028, uZ(2.98), 0.004); }
      b.use('metal');
      b.rod([s * 0.76, 0, uZ(leS(0.76) + 0.04)], [s * 0.76, 0, uZ(leS(0.76) - (s < 0 ? 0.34 : 0.09))], 0.009, 8, 0.006);
      b.use('paint');
    });
    // Верх: антенна спутниковой навигации, замок подвески, заправочная горловина; низ: штыри антенн
    b.use('dark');
    b.box(0.075, 0.02, 0.05, 0, 0.152, uZ(2.18), 0.004);
    b.at(0.55, 0.0615, uZ(2.4), 0, 0, 0, () => { b.box(0.14, 0.012, 0.14, 0, 0, 0, 0.004); b.use('paint'); for (const i of [-1, 1]) for (const j of [-1, 1]) b.rod([i * 0.034, 0.004, j * 0.034], [i * 0.034, 0.013, j * 0.034], 0.024, 14); });
    b.use('metal');
    b.rod([0, 0.15, uZ(1.32)], [0, 0.172, uZ(1.32)], 0.024, 14); both((s) => b.box(0.012, 0.035, 0.05, s * 0.03, 0.172, uZ(1.05), 0.003)); b.rod([-0.034, 0.182, uZ(1.05)], [0.034, 0.182, uZ(1.05)], 0.006, 8);
    b.use('dark'); [1.5, 2.45].forEach((s) => plate(b, [[uZ(s), -0.12], [uZ(s + 0.07), -0.12], [uZ(s + 0.06), -0.215], [uZ(s + 0.035), -0.215]], 0.008, 0.006));

    // Мотор МД-550: картер, четыре оппозитных цилиндра с рёбрами, карбюраторы, выхлоп, фланец винта
    b.use('dark'); b.lathe([[0.13, uZ(3.1)], [0, uZ(3.101)]].reverse(), 24);
    b.use('metal');
    b.box(0.13, 0.13, 0.27, 0, 0, uZ(3.24), 0.02); b.rod([0, 0, uZ(3.36)], [0, 0, uZ(3.405)], 0.046, 20); b.rod([0, 0, uZ(3.385)], [0, 0, uZ(3.4)], 0.068, 24);
    b.box(0.2, 0.19, 0.012, 0, 0, uZ(3.115), 0.004);
    both((s) => [3.18, 3.295].forEach((sz, i) => {
      b.rod([s * 0.06, 0, uZ(sz)], [s * 0.2, 0, uZ(sz)], 0.037, 14);
      for (let k = 0; k < 9; k++) b.at(s * (0.082 + k * 0.0135), 0, uZ(sz), 0, 0, 0, () => b.box(0.0045, 0.115, 0.1, 0, 0, 0, 0.0015)); // рёбра охлаждения
      b.box(0.016, 0.085, 0.075, s * 0.21, 0, uZ(sz), 0.005);
      b.use('dark'); b.rod([s * 0.215, 0, uZ(sz)], [s * 0.235, 0, uZ(sz)], 0.01, 8);
      b.path([[s * 0.232, 0, uZ(sz)], [s * 0.225, 0.05, uZ(sz - 0.02)], [s * 0.13, 0.095, uZ(3.17)], [s * 0.03, 0.085, uZ(3.14)]], 0.0045, 6);
      b.use('exhaust'); b.path([[s * 0.11, -0.055, uZ(sz)], [s * 0.125, -0.1, uZ(sz + 0.01)], [s * 0.13, -0.15, uZ(sz + 0.05 - i * 0.02)]], 0.017, 10);
      b.use('metal');
    }));
    b.use('dark'); both((s) => { b.box(0.045, 0.05, 0.055, s * 0.045, 0.092, uZ(3.21), 0.006); b.rod([s * 0.045, 0.1, uZ(3.18)], [s * 0.045, 0.1, uZ(3.15)], 0.02, 12); });
    b.box(0.07, 0.03, 0.07, 0, 0.078, uZ(3.3), 0.005);
    return b;
  }

  const PROP_R = 0.345;
  function buildProp() {
    const b = new Builder();
    b.use('blade');
    // Две лопасти с круткой; ось Z — ось винта
    for (const s of [0, 1]) b.at(0, 0, 0, 0, 0, s * Math.PI, () => surf(b, 12, 10, (i, j) => {
      const k = j / 10, r = lerp(0.0, PROP_R, k), ch = 0.062 * (k < 0.25 ? lerp(0.75, 0.85, k * 4) : 1.12 - 0.62 * Math.pow(k, 2.2)) * (j === 10 ? 0.4 : 1), th = lerp(0.036, 0.007, Math.pow(k, 0.6)), tw = lerp(0.95, 0.3, Math.pow(k, 0.7)), a = (i / 12) * TAU;
      const u = (Math.cos(a) * ch) / 2, w = (Math.sin(a) * th) / 2;
      return V(r, u * Math.cos(tw) - w * Math.sin(tw), u * Math.sin(tw) + w * Math.cos(tw));
    }, null, V(PROP_R / 2, 0, 0)));
    b.use('metal');
    b.rod([0, 0, 0.032], [0, 0, 0.02], 0.045, 20); b.rod([0, 0, -0.02], [0, 0, -0.032], 0.045, 20);
    for (let i = 0; i < 6; i++) b.at(0, 0, 0, 0, 0, (i * TAU) / 6, () => b.rod([0.031, 0, -0.031], [0.031, 0, -0.042], 0.006, 6));
    return b;
  }

  function buildUavBooster() { // пороховой ускоритель под фюзеляжем, сбрасывается после разгона
    const b = new Builder(), y = -0.235, r = 0.055;
    b.use('paint');
    b.at(0, y, 0, 0, 0, 0, () => {
      b.lathe([[0, uZ(2.68)], [r * 0.8, uZ(2.68)], [r, uZ(2.65)], [r, uZ(2.06)], [r * 0.8, uZ(2.02)], [0.018, uZ(2.0)], [0, uZ(1.99)]], 24, (a, z) => uPlain(V(a, 0, z)), false);
      b.use('metal'); [2.1, 2.36, 2.61].forEach((s) => b.lathe([[r, uZ(s + 0.014)], [r + 0.005, uZ(s + 0.012)], [r + 0.005, uZ(s - 0.012)], [r, uZ(s - 0.014)]], 24));
      b.at(0, 0, uZ(2.68), -0.42, 0, 0, () => { b.lathe([[0.045, -0.11], [0.022, -0.03], [0.034, 0.03]], 18, null, true); b.use('dark'); b.lathe([[0.02, -0.03], [0.043, -0.11]], 18, null, true); });
    });
    b.use('metal'); [2.12, 2.6].forEach((s) => both((k) => b.rod([k * 0.03, y + 0.045, uZ(s)], [k * 0.05, -0.11, uZ(s)], 0.008, 6)));
    return b;
  }

  // ================= «Сумар»: корпус 6,04 м без ускорителя, диаметр 0,514 м, размах 3,1 м =================
  const CR = 0.257, CA = { px: 338, w: 548 };
  const cS = (z) => MID.cruise - z, cZ = (s) => MID.cruise - s, cUvPx = (x, y) => [x / 1024, 1 - y / 2048];
  const cBodyUv = (a, z) => cUvPx(4 + a * (CA.w - 8), cS(z) * CA.px + 2);
  const cPlain = (p) => cUvPx(580 + (((p.x + 7) * 0.31 + (p.y + 7) * 0.4) % 1) * 420, 30 + (((p.z + 9) * 0.27) % 1) * 1900);
  const cruR = (s) => {
    if (s < 0.78) return CR * Math.sqrt(Math.max(0, 1 - Math.pow(1 - s / 0.78, 2.15)));
    if (s < 4.31) return CR;
    const k = (s - 4.31) / (6.04 - 4.31);
    return lerp(CR, 0.105, k * k * (1.55 - 0.55 * k));
  };

  function paintCruise() {
    const c = canvas(1024, 2048), g = c.getContext('2d'), rnd = random(2015), P = CA.px, Y = (s) => s * P + 2, B = brush(g, '42,48,54', '255,255,255'), A = (a) => 4 + a * (CA.w - 8);
    g.fillStyle = '#e6e8e8'; g.fillRect(0, 0, 1024, 2048);
    g.fillStyle = '#767c83'; g.fillRect(0, 0, CA.w + 6, Y(0.7));
    blotches(g, 0, 0, 1024, 2048, 20, 40, 0.06, [128, 134, 138], [255, 255, 255], rnd);
    blotches(g, 0, 0, 1024, 2048, 130, 260, 0.04, [110, 116, 120], [255, 255, 255], rnd);
    for (let i = 0; i < 130; i++) B.streak(rnd() * CA.w, rnd() * 2000, 40 + rnd() * 200, 1 + rnd() * 3, 0.02 + rnd() * 0.045, '88,90,88');
    [1.32, 2.72, 3.45, 4.95, 5.5].forEach((s) => { B.line(0, Y(s), CA.w, Y(s), 0.36); for (let a = 0.0125; a < 1; a += 0.025) { B.dot(A(a), Y(s) - 6, 1.4, 0.45); B.dot(A(a), Y(s) + 7, 1.4, 0.45); } });
    [0.13, 0.37, 0.63, 0.87].forEach((a) => B.line(A(a), Y(2.05), A(a), Y(4.25), 0.14));
    both((s) => {
      const m = 0.5 + s * 0.25; // борта: 0,25 и 0,75, верх посередине
      B.rect(A(m + s * 0.09) - 20, Y(1.05), 40, 60, 14); B.rect(A(m - s * 0.1) - 24, Y(3.62), 48, 90, 16); B.rect(A(m) - 18, Y(4.42), 36, 60, 14); B.dot(A(m), Y(0.4), 3.4, 0.7);
      g.fillStyle = 'rgba(30,34,38,0.55)'; g.fillRect(A(m) - 7, Y(2.62), 14, 0.72 * P); // щель крыла
      g.save(); g.translate(A(m), Y(1.52)); g.rotate((-s * Math.PI) / 2); // надпись читается с каждого борта
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#c3201d'; g.font = 'bold 88px Tahoma, Arial, "DejaVu Sans", sans-serif'; g.fillText('سومار', 0, -6);
      g.translate(s * 215, 0); g.fillStyle = '#1c3f9e'; // синяя эмблема ближе к носу
      const wingPath = (k) => { g.beginPath(); g.moveTo(0, -34); g.quadraticCurveTo(k * 7, 0, k * 32, 14); g.lineTo(k * 24, 26); g.quadraticCurveTo(k * 8, 14, 0, 10); g.closePath(); g.fill(); };
      wingPath(1); wingPath(-1); g.fillRect(-26, 32, 52, 4); g.fillRect(-18, 39, 36, 3);
      g.restore();
      g.save(); g.translate(A(m), Y(5.1)); g.rotate((-s * Math.PI) / 2); g.fillStyle = 'rgba(30,34,38,0.7)'; g.font = 'bold 20px Arial, sans-serif'; g.textAlign = 'center'; g.fillText('№ 93-1105', 0, 0); g.restore();
    });
    B.rect(A(0.44), Y(2.3), 0.12 * CA.w, 0.3 * P, 18); B.rect(A(0.45), Y(4.45), 0.1 * CA.w, 0.36 * P, 18);
    { const q = g.createLinearGradient(0, Y(5.3), 0, Y(6.04)); q.addColorStop(0, 'rgba(48,40,32,0)'); q.addColorStop(1, 'rgba(48,40,32,0.3)'); g.fillStyle = q; g.fillRect(0, Y(5.3), CA.w, Y(0.8)); }
    B.grain(1024, 2048, 6, rnd);
    return c;
  }

  function buildCruiseBody() {
    const b = new Builder(), S = 44, plainL = (a, z) => cPlain(V(a, 0, z));
    b.use('paint');
    const prof = [];
    for (let i = 0; i <= 16; i++) { const s = 0.78 * Math.pow(i / 16, 2); prof.push([cruR(s), cZ(s)]); }
    for (let s = 1.0; s < 4.3; s += 0.5) prof.push([CR, cZ(s)]);
    for (let i = 0; i <= 14; i++) { const s = lerp(4.31, 6.04, i / 14); prof.push([cruR(s), cZ(s)]); }
    b.lathe(prof.reverse(), S, cBodyUv, true, -Math.PI / 2, 1.5 * Math.PI);
    // Чёрные стяжные кольца с замками сверху
    b.use('black');
    const ring = (s, w, h) => b.lathe([[CR, cZ(s + w + 0.004)], [CR + h, cZ(s + w)], [CR + h, cZ(s - w)], [CR, cZ(s - w - 0.004)]], S);
    ring(0.715, 0.022, 0.003); ring(2.03, 0.034, 0.007); ring(4.27, 0.034, 0.007);
    [2.03, 4.27].forEach((s) => both((k) => { b.box(0.03, 0.03, 0.07, k * 0.05, CR + 0.014, cZ(s), 0.005); b.use('metal'); b.rod([k * 0.05, CR + 0.02, cZ(s)], [0, CR + 0.02, cZ(s)], 0.007, 8); b.use('black'); }));
    b.use('paint');
    both((s) => {
      // Крыло: прямое, с небольшой стреловидностью; у корня накладка
      wing(b, 10, 12, (k) => ({ x: s * lerp(CR - 0.04, 1.55, k), y: 0.0, le: cZ(lerp(2.7, 3.06, k)), te: cZ(lerp(3.14, 3.34, k)), t: lerp(0.052, 0.024, k), back: 0.004 }), (p) => cPlain(p));
      b.use('dark'); b.at(s * (CR + 0.002), 0, cZ(2.96), 0, 0, 0, () => b.box(0.02, 0.085, 0.56, 0, 0, 0, 0.008)); b.use('paint');
      // Горизонтальное оперение с отрицательным V, у корня вал привода
      b.at(s * 0.13, 0.0, 0, 0, 0, -s * 0.2, () => wing(b, 6, 10, (k) => ({ x: s * lerp(0, 0.62, k), y: 0, le: cZ(lerp(5.36, 5.63, Math.pow(k, 1.15))), te: cZ(lerp(5.78, 5.85, k)), t: lerp(0.04, 0.018, k), back: 0.004 }), (p) => cPlain(p)));
      b.use('metal'); b.rod([s * 0.1, 0.0, cZ(5.6)], [s * 0.225, -0.02, cZ(5.6)], 0.034, 14); b.use('paint');
    });
    // Киль со скруглённой законцовкой
    b.at(0, 0.12, 0, 0, 0, Math.PI / 2, () => wing(b, 9, 10, (k) => ({ x: lerp(0, 0.57, k), y: 0, le: cZ(lerp(5.26, 5.6, k) + (k > 0.85 ? (k - 0.85) * 0.5 : 0)), te: cZ(lerp(5.84, 5.86, k)), t: lerp(0.05, 0.02, k), back: 0.004 }), (p) => cPlain(p)));
    // Подвесной ТРД: гондола, воздухозаборник с компрессором, сопло, пилон
    b.at(0, -0.425, 0, 0, 0, 0, () => {
      b.lathe([[0.118, cZ(5.45)], [0.14, cZ(5.32)], [0.158, cZ(5.1)], [0.16, cZ(4.85)], [0.152, cZ(4.7)], [0.136, cZ(4.635)], [0.124, cZ(4.625)]], 32, plainL, true);
      b.lathe([[0.124, cZ(4.625)], [0.112, cZ(4.65)], [0.11, cZ(4.78)]], 32, plainL, true);
      b.use('metal'); [4.86, 5.16].forEach((s) => b.lathe([[0.16, cZ(s + 0.008)], [0.1625, cZ(s + 0.006)], [0.1625, cZ(s - 0.006)], [0.16, cZ(s - 0.008)]].map(([r, z]) => [r - (s > 5 ? 0.004 : 0), z]), 32));
      b.use('dark'); b.lathe([[0.11, cZ(4.78)], [0, cZ(4.781)]], 32); b.lathe([[0.03, cZ(5.3)], [0.11, cZ(5.449)]], 28, null, true); b.lathe([[0, cZ(5.3)], [0.03, cZ(5.3)]].reverse(), 20); b.lathe([[0.11, cZ(5.449)], [0.118, cZ(5.45)]], 32);
      b.use('metal'); b.lathe([[0.036, cZ(4.78)], [0.026, cZ(4.725)], [0, cZ(4.7)]], 18, null, true);
      for (let i = 0; i < 14; i++) b.at(0, 0, cZ(4.765), 0, 0, (i / 14) * TAU, () => b.at(0.07, 0, 0, 0.7, 0, 0, () => b.box(0.076, 0.022, 0.003, 0, 0, 0, 0)));
    });
    b.use('paint');
    { const poly = [[4.72, -0.2], [4.8, -0.3], [5.24, -0.3], [5.42, -0.14], [4.72, -0.14]].map(([s, y]) => [cZ(s), y]); plate(b, poly, 0.085, 0.03, (p) => cPlain(p)); }
    // Приёмники давления на носу
    b.use('metal'); both((s) => b.rod([s * 0.1, -0.1, cZ(0.17)], [s * 0.13, -0.13, cZ(0.02)], 0.007, 8, 0.004));
    b.use('dark'); b.lathe([[0.104, cZ(6.04)], [0, cZ(6.0)]].reverse(), 24); // хвостовой срез после сброса ускорителя
    return b;
  }

  const FIN_S = 6.86, FIN_R = 0.262;
  // Бугель, которым ракета лежит на направляющей: k — борт (−1 или 1), s — место по длине
  const SHOES = [[-1, 2.03], [1, 2.03], [-1, 4.27], [1, 4.27]];
  function buildShoe(k, s) {
    const b = new Builder();
    b.use('metal');
    b.at(k * 0.235, -0.205, cZ(s), 0, 0, k * 0.72, () => b.box(0.1, 0.05, 0.09, 0, 0, 0, 0.008)); b.box(0.12, 0.05, 0.13, k * RAIL.cruise.x, -0.275, cZ(s), 0.008); b.at(k * 0.31, -0.25, cZ(s), 0, 0, -k * 0.5, () => b.box(0.12, 0.03, 0.07, 0, 0, 0, 0.006));
    return b;
  }
  function buildCruiseBooster() {
    const b = new Builder(), S = 40, uv = (a, z) => cPlain(V(a, 0, z));
    b.use('paint');
    b.lathe([[0.2, cZ(6.93)], [0.25, cZ(6.88)], [0.25, cZ(6.22)], [0.236, cZ(6.17)], [0.15, cZ(6.1)], [0.15, cZ(5.98)], [0.125, cZ(5.96)]], S, uv);
    b.lathe([[0.125, cZ(7.2)], [0.105, cZ(7.1)], [0.08, cZ(7.02)], [0.1, cZ(6.99)], [0.17, cZ(6.95)], [0.2, cZ(6.93)]], S, uv, true);
    b.use('metal');
    [6.26, 6.55, 6.83].forEach((s) => b.lathe([[0.25, cZ(s + 0.012)], [0.254, cZ(s + 0.01)], [0.254, cZ(s - 0.01)], [0.25, cZ(s - 0.012)]], S));
    for (let i = 0; i < 12; i++) b.at(0, 0, 0, 0, 0, (i / 12) * TAU, () => b.rod([0.158, 0, cZ(6.02)], [0.168, 0, cZ(6.02)], 0.012, 6)); // болты стыка
    b.use('dark'); b.lathe([[0.05, cZ(7.03)], [0.125, cZ(7.2)]], 28, null, true); b.lathe([[0, cZ(7.04)], [0.05, cZ(7.03)]].reverse(), 20);
    b.use('paint');
    for (let i = 0; i < 4; i++) b.at(0, 0, 0, 0, 0, Math.PI / 4 + (i * Math.PI) / 2, () => both((q) => b.box(0.045, 0.028, 0.08, FIN_R - 0.005, q * 0.085, cZ(FIN_S), 0.005))); // кронштейны решёток
    b.box(0.07, 0.03, 0.1, 0, 0.26, cZ(6.35), 0.006);
    // Башмаки: ракета стоит ими на двух балках направляющей и уносит их с собой вместе с ускорителем
    b.use('black');
    return b;
  }
  // Решётчатый стабилизатор: ось шарнира в нуле, полотно вдоль +X, сложенным лежит вперёд вдоль корпуса
  function buildGridFin() {
    const b = new Builder(), L = 0.46, W = 0.19, D = 0.036, t = 0.006;
    b.use('paint');
    b.rod([0, -0.075, 0], [0, 0.075, 0], 0.014, 10); b.box(0.04, 0.12, 0.03, 0.02, 0, 0, 0.005);
    const x0 = 0.04, top = (y) => L - 0.1 * ((y + W / 2) / W); // законцовка скошена
    const bar = (p, q, d = D) => { const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy); b.at((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 0, 0, 0, Math.atan2(dy, dx), () => b.box(l, t, d, 0, 0, 0, 0)); };
    bar([x0, -W / 2], [top(-W / 2), -W / 2]); bar([x0, W / 2], [top(W / 2), W / 2]); bar([x0, -W / 2], [x0, W / 2]); bar([top(-W / 2), -W / 2], [top(W / 2), W / 2]);
    for (let k = 1; k < 4; k++) { const y = -W / 2 + (W * k) / 4; bar([x0, y], [top(y), y], D * 0.9); }
    for (let x = x0 + 0.05; x < L - 0.02; x += 0.05) { const y1 = Math.min(W / 2, -W / 2 + ((L - x) / 0.1) * W); bar([x, -W / 2], [x, y1], D * 0.9); }
    return b;
  }

  // ================= Пусковые =================
  // Направляющие: угол, где стоит середина изделия (метры, нос машины в +Z), на каком расстоянии от оси балки
  const RAIL = { uav: { x: 0.41, elev: 0.384, y: 2.17, z: -1.15 }, cruise: { x: 0.36, elev: 0.524, y: 3.8, z: -1.44 } };
  const WHITE = 0xf3f7fd, STEEL = 0x34363a, BLACK = 0x17181a, RUBBER = 0x1d1c1b, KHAKI = 0xa89468, KHAKI2 = 0x8f7d57, OLIVE = 0x4c5140, CHROME = 0xa9adb0;

  // Сборщик с цветом вершин, пылью у земли и развёрткой краски по трём плоскостям
  function vehicleBuilder(dirtTop, dirtK) {
    const dust = new T.Color(0x9c8763), out = { r: 0, g: 0, b: 0, u: 0, v: 0 };
    return new Builder((c, p, n) => {
      const low = 1 - smooth((p.y - 0.1) / dirtTop), sh = (1 - 0.22 * low) * (0.84 + 0.16 * smooth(n.y * 0.5 + 0.75)), k = dirtK * low;
      out.r = lerp(c.r, dust.r, k) * sh; out.g = lerp(c.g, dust.g, k) * sh; out.b = lerp(c.b, dust.b, k) * sh;
      const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
      if (ay >= ax && ay >= az) { out.u = p.x / 2.6; out.v = p.z / 2.6; } else if (ax >= az) { out.u = p.z / 2.6; out.v = p.y / 2.6; } else { out.u = p.x / 2.6; out.v = p.y / 2.6; }
      return out;
    });
  }
  // Кабина: два прямоугольных пояса со скруглёнными углами и крышей; pt(грань, a, v) — точка на плоской грани
  function cabin(b, lo, hi, r, dome) {
    const ring = (q, rr, y) => { const pts = []; for (const [sx, sz, a0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) for (let i = 0; i <= 5; i++) { const a = ((a0 + i / 5) * Math.PI) / 2, cx = sx * (q.w - rr), cz = sz > 0 ? q.z1 - rr : q.z0 + rr; pts.push(V(cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr)); } pts.push(pts[0].clone()); return pts; };
    const mix = (k) => ({ w: lerp(lo.w, hi.w, k), z0: lerp(lo.z0, hi.z0, k), z1: lerp(lo.z1, hi.z1, k) }), ins = (d) => ({ w: hi.w - d, z0: hi.z0 + d, z1: hi.z1 - d });
    const rows = [...[0, 0.03, 0.96, 1].map((k) => ring(mix(k), r, lerp(lo.y, hi.y, k)))];
    [[0.25, 0.6], [0.6, 0.88], [1, 1]].forEach(([d, h]) => rows.push(ring(ins(dome * 1.3 * d), r, hi.y + dome * h)));
    const rim = ins(dome * 1.3), mid = rows[rows.length - 1];
    rows.push(mid.map((p) => V(p.x * 0.6, hi.y + dome * 1.15, lerp((rim.z0 + rim.z1) / 2, p.z, 0.6))), mid.map(() => V(0, hi.y + dome * 1.2, (rim.z0 + rim.z1) / 2)));
    surf(b, rows[0].length - 1, rows.length - 1, (i, j) => rows[j][i], null, V(0, (lo.y + hi.y) / 2, (lo.z0 + lo.z1) / 2));
    const pt = (f, a, v) => {
      const q = mix(v), y = lerp(lo.y, hi.y, v);
      return f === 'front' ? V(lerp(-q.w, q.w, a), y, q.z1) : f === 'back' ? V(lerp(-q.w, q.w, a), y, q.z0) : V((f === 'left' ? -1 : 1) * q.w, y, lerp(q.z0, q.z1, a));
    };
    const O = V(0, (lo.y + hi.y) / 2, (lo.z0 + lo.z1) / 2);
    // Плоская накладка (стекло, уплотнитель) на грани: многоугольник (a, v), отступ наружу
    const panel = (f, poly, off) => { const p = poly.map(([a, v]) => pt(f, a, v)), n = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).normalize(); if (n.dot(p[0].clone().sub(O)) < 0) n.negate(); b.face(p.map((q) => q.addScaledVector(n, off)), O); };
    const window_ = (f, poly, grow = 0.02, gv = 0.045) => {
      const c = poly.reduce((q, p) => [q[0] + p[0] / poly.length, q[1] + p[1] / poly.length], [0, 0]);
      b.use('metal', BLACK); panel(f, poly.map(([a, v]) => [a + Math.sign(a - c[0]) * grow, v + Math.sign(v - c[1]) * gv]), 0.004);
      b.use('glass', 0x1d262b); panel(f, poly, 0.008);
    };
    return { pt, panel, window: window_ };
  }
  // Колесо: протектор, боковина, диск со спицами или стальной; s — сторона, наружу
  function wheel(b, x, y, z, s, r, w, steel) {
    b.at(x, y, z, 0, (s * Math.PI) / 2, 0, () => {
      const h = w / 2, rim = steel ? 0.56 : 0.66;
      b.use('rubber', RUBBER);
      b.lathe([[r * rim, -h * 0.8], [r * 0.82, -h], [r * 0.94, -h * 0.9], [r * 0.985, -h * 0.68], [r * 0.985, h * 0.68], [r * 0.94, h * 0.9], [r * 0.82, h], [r * rim, h * 0.8]], 32, null, true);
      const n = steel ? 24 : 30;
      for (let i = 0; i < n; i++) b.at(0, 0, 0, 0, 0, (i / n) * TAU, () => { b.at(r * 0.984, 0, h * 0.42, 0.3, 0, 0, () => b.box(r * 0.045, r * 0.11, w * 0.42, 0, 0, 0, 0)); b.at(r * 0.984, r * 0.1, -h * 0.42, -0.3, 0, 0, () => b.box(r * 0.045, r * 0.11, w * 0.42, 0, 0, 0, 0)); });
      if (steel) {
        b.use('paint', steel);
        b.lathe([[r * 0.57, h * 0.7], [r * 0.57, h * 0.88], [r * 0.51, h * 0.84], [r * 0.46, h * 0.36], [r * 0.3, h * 0.3], [0, h * 0.3]], 26);
        b.lathe([[r * 0.2, h * 0.3], [r * 0.19, h * 0.84], [r * 0.12, h * 0.96], [0, h * 0.96]], 18);
        b.use('metal', 0x6d6a62); for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; b.rod([Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36, h * 0.3], [Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36, h * 0.48], r * 0.032, 6); }
      } else {
        b.use('metal', 0x3c4046); b.lathe([[r * 0.67, h * 0.6], [r * 0.67, h * 0.86], [r * 0.6, h * 0.82], [r * 0.58, h * 0.1]], 32); b.use('metal', 0x121315); b.lathe([[r * 0.58, h * 0.1], [0, h * 0.1]], 28);
        b.use('metal', 0x565b62); for (let i = 0; i < 6; i++) b.at(0, 0, 0, 0, 0, (i / 6) * TAU, () => { b.at(r * 0.36, 0, h * 0.6, 0, 0.12, 0, () => b.box(r * 0.5, r * 0.13, h * 0.34, 0, 0, 0, r * 0.02)); });
        b.lathe([[r * 0.17, h * 0.4], [r * 0.16, h * 0.84], [r * 0.09, h * 0.9], [0, h * 0.9]], 18); b.use('metal', CHROME); for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + 0.3; b.rod([Math.cos(a) * r * 0.125, Math.sin(a) * r * 0.125, h * 0.8], [Math.cos(a) * r * 0.125, Math.sin(a) * r * 0.125, h * 0.93], r * 0.018, 6); }
      }
    });
  }

  // ---------- Белый пикап: 5,8 × 2,03 × 1,94 м, двойная кабина, кузов 2 м ----------
  const PK = { fa: 1.95, ra: -1.75, wr: 0.41, tw: 0.84, front: 2.86, rear: -2.88 };
  function buildPickup() {
    const b = vehicleBuilder(0.8, 0.2);
    const arch = (z) => { let y = 0.5; for (const a of [PK.fa, PK.ra]) { const d = Math.abs(z - a); if (d < 0.5) y = Math.max(y, 0.42 + Math.sqrt(0.25 - d * d)); } return y; };
    const halfW = (z) => (z > 2.2 ? lerp(1.0, 0.86, Math.pow((z - 2.2) / 0.66, 2)) : 1.0);
    const stations = (z0, z1) => { const o = []; for (let z = z0; z < z1 - 1e-6; z += 0.05) o.push(z); o.push(z1); return o; };
    // Борт от порога до пояса и дальше внутрь; top(z) → точки поперёк [x, y]
    const hull = (z0, z1, belt, top) => {
      const st = stations(z0, z1), rows = st.map((z) => { const w = halfW(z), y0 = arch(z), y1 = belt(z); return [[w * 0.975, y0], [w * 0.99, lerp(y0, y1, 0.12)], [w, lerp(y0, y1, 0.3)], [w, lerp(y0, y1, 0.62)], [w * 0.993, y1 - 0.09], [w * 0.98, y1 - 0.035], [w * 0.95, y1], ...top(z, w, y1)]; });
      both((s) => surf(b, st.length - 1, rows[0].length - 1, (i, j) => V(s * rows[i][j][0], rows[i][j][1], st[i]), null, V(0, 0.75, (z0 + z1) / 2)));
      return rows;
    };
    b.use('paint', WHITE);
    const hoodY = (z) => (z < 2.45 ? lerp(1.235, 1.15, (z - 0.95) / 1.5) : lerp(1.15, 0.98, Math.pow((z - 2.45) / 0.41, 2)));
    hull(0.95, PK.front, (z) => hoodY(z) - 0.03, (z, w) => [[w * 0.8, hoodY(z)], [w * 0.62, hoodY(z) + 0.035], [w * 0.55, hoodY(z) + 0.02], [w * 0.28, hoodY(z) + 0.028], [0.03, hoodY(z) + 0.03], [0, hoodY(z) + 0.03]]);
    hull(-0.79, 0.95, () => 1.205, () => [[0.9, 1.225], [0, 1.225]]);
    // Щели капота по бокам и чёрная решётка воздухозабора под лобовым стеклом
    b.use('metal', 0x1d1f22);
    both((s) => { const o = []; for (let z = 1.16; z <= 2.78; z += 0.09) o.push([s * halfW(z) * 0.8, hoodY(z) - 0.001, z]); b.path(o, 0.005, 6); });
    b.at(0, 1.262, 1.075, 0.05, 0, 0, () => { b.box(1.5, 0.05, 0.13, 0, 0, 0, 0.012); for (let i = -9; i <= 9; i++) b.box(0.045, 0.006, 0.08, i * 0.075, 0.026, 0.01, 0); });
    b.use('paint', WHITE);
    // Кузов: борт, полка, внутренняя стенка, пол
    hull(PK.rear, -0.81, () => 1.24, () => [[0.93, 1.245], [0.845, 1.245], [0.835, 1.23]]);
    b.use('metal', 0x232528);
    both((s) => { b.box(0.02, 0.5, 2.0, s * 0.832, 0.985, -1.84, 0); b.box(0.34, 0.2, 0.96, s * 0.66, 0.85, PK.ra, 0.03); });
    b.box(1.66, 0.03, 2.04, 0, 0.75, -1.84, 0); b.box(1.66, 0.48, 0.03, 0, 0.99, -0.83, 0);
    for (let i = -7; i <= 7; i++) b.box(0.05, 0.012, 2.0, i * 0.11, 0.771, -1.84, 0.003);
    // Морда и корма
    b.use('paint', WHITE);
    b.face([V(-0.84, 0.5, PK.front), V(0.84, 0.5, PK.front), V(0.84, 0.95, PK.front), V(-0.84, 0.95, PK.front)], V(0, 0.7, 0));
    b.box(1.72, 0.52, 0.07, 0, 0.985, PK.rear + 0.02, 0.02); both((s) => b.box(0.14, 0.72, 0.05, s * 0.905, 0.87, PK.rear + 0.005, 0.015));
    b.use('metal', 0x26282b); both((s) => b.box(0.006, 0.52, 0.012, s * 0.835, 0.985, PK.rear - 0.017, 0)); b.box(0.24, 0.06, 0.014, 0, 1.12, PK.rear - 0.016, 0.004);
    b.use('glass', 0xa3130f); both((s) => b.box(0.115, 0.3, 0.05, s * 0.905, 1.02, PK.rear - 0.018, 0.012)); b.use('glass', 0xdcdcd6); both((s) => b.box(0.1, 0.06, 0.054, s * 0.905, 0.95, PK.rear - 0.02, 0.008));
    b.use('metal', CHROME); b.box(1.9, 0.17, 0.16, 0, 0.6, PK.rear - 0.03, 0.04); b.use('metal', BLACK); b.box(0.6, 0.02, 0.17, 0, 0.69, PK.rear - 0.03, 0.004);
    b.use('paint', 0xe9e7de); b.box(0.5, 0.11, 0.012, 0, 0.6, PK.rear - 0.115, 0.004); b.use('paint', 0x1c3f9e); b.box(0.05, 0.11, 0.014, 0.225, 0.6, PK.rear - 0.115, 0.002);
    // Решётка, фары, бампер
    const F = PK.front;
    b.use('metal', BLACK); b.box(1.06, 0.34, 0.05, 0, 0.8, F + 0.005, 0.03);
    b.use('metal', CHROME); b.box(1.12, 0.035, 0.06, 0, 0.97, F + 0.012, 0.012); b.box(1.12, 0.03, 0.06, 0, 0.625, F + 0.012, 0.01); both((s) => b.box(0.035, 0.36, 0.06, s * 0.55, 0.8, F + 0.012, 0.01));
    b.use('metal', 0x4a4e53); for (let i = 0; i < 4; i++) b.box(1.04, 0.022, 0.05, 0, 0.685 + i * 0.07, F + 0.022, 0.006); for (let i = -4; i <= 4; i++) b.box(0.012, 0.32, 0.04, i * 0.115, 0.8, F + 0.018, 0.003);
    both((s) => {
      b.use('metal', BLACK); b.box(0.3, 0.25, 0.07, s * 0.715, 0.83, F - 0.008, 0.03);
      b.use('glass', 0xdfe6ea); b.box(0.27, 0.2, 0.04, s * 0.715, 0.84, F + 0.018, 0.025); b.use('metal', CHROME); [-0.06, 0.07].forEach((d) => b.rod([s * (0.715 + d), 0.845, F + 0.03], [s * (0.715 + d), 0.845, F + 0.043], 0.048, 18));
      b.use('glass', 0xc8701e); b.box(0.05, 0.12, 0.06, s * 0.862, 0.83, F - 0.03, 0.012);
      b.use('metal', BLACK); b.box(0.2, 0.09, 0.03, s * 0.62, 0.475, F + 0.075, 0.015); b.use('glass', 0xe8e4d0); b.rod([s * 0.62, 0.475, F + 0.08], [s * 0.62, 0.475, F + 0.098], 0.036, 14);
      b.use('metal', 0x26282b); b.rod([s * 0.3, 0.4, F + 0.02], [s * 0.3, 0.4, F + 0.13], 0.022, 10);
    });
    b.use('paint', WHITE); b.box(1.82, 0.2, 0.2, 0, 0.5, F - 0.01, 0.06); b.use('metal', 0x26282b); b.box(1.5, 0.1, 0.16, 0, 0.36, F - 0.03, 0.03); b.box(0.9, 0.08, 0.02, 0, 0.5, F + 0.092, 0.01);
    b.use('paint', 0xe9e7de); b.box(0.5, 0.11, 0.012, 0, 0.5, F + 0.105, 0.004);
    // Кабина и стёкла
    b.use('paint', WHITE);
    const C = cabin(b, { w: 0.925, z0: -0.8, z1: 1.12, y: 1.2 }, { w: 0.74, z0: -0.62, z1: 0.36, y: 1.86 }, 0.07, 0.07);
    C.window('front', [[0.07, 0.07], [0.93, 0.07], [0.9, 0.93], [0.1, 0.93]]); C.window('back', [[0.1, 0.12], [0.9, 0.12], [0.88, 0.88], [0.12, 0.88]]);
    ['left', 'right'].forEach((f) => { C.window(f, [[0.5, 0.06], [0.87, 0.06], [0.9, 0.3], [0.85, 0.9], [0.5, 0.9]], 0.012); C.window(f, [[0.12, 0.06], [0.44, 0.06], [0.44, 0.9], [0.14, 0.9]], 0.012); });
    both((s) => {
      b.use('metal', 0x1d1f22); // щели дверей, ручки
      [[0.96, 0.53, 1.2], [0.1, 0.52, 1.2], [-0.72, 0.62, 1.2]].forEach(([z, y0, y1]) => b.box(0.006, y1 - y0, 0.01, s * 1.0, (y0 + y1) / 2, z, 0)); b.box(0.006, 0.01, 1.68, s * 0.992, 0.545, 0.12, 0); b.box(0.006, 0.7, 0.012, s * 0.996, 0.86, -0.8, 0);
      b.use('metal', CHROME); [0.24, -0.58].forEach((z) => b.box(0.03, 0.032, 0.19, s * 1.008, 1.06, z, 0.01));
      b.use('metal', BLACK); b.rod([s * 0.9, 1.27, 0.86], [s * 1.08, 1.3, 0.86], 0.02, 8); b.use('paint', WHITE); b.box(0.2, 0.22, 0.1, s * 1.13, 1.34, 0.86, 0.035); b.use('glass', 0x9fb0ba); b.box(0.16, 0.17, 0.012, s * 1.13, 1.34, 0.805, 0.004);
      b.use('metal', 0x26282b); b.rod([s * 1.0, 0.44, -0.95], [s * 1.0, 0.44, 1.35], 0.05, 12); [-0.7, 0.3, 1.2].forEach((z) => b.rod([s * 0.7, 0.46, z], [s * 1.0, 0.44, z], 0.025, 8));
      b.box(0.018, 0.045, 1.6, s * 1.002, 0.66, 0.1, 0.006); // молдинг
      for (const z of [PK.fa, PK.ra]) {
        b.use('metal', 0x1b1c1e); // чёрные расширители арок и подкрылки
        surf(b, 20, 3, (i, j) => { const a = lerp(0.02, 0.98, i / 20) * Math.PI, q = [[0.497, 0.95], [0.5, 1.018], [0.54, 1.018], [0.552, 0.985]][j]; return V(s * q[1] * Math.min(1, halfW(z + Math.cos(a) * 0.5) + 0.0), 0.42 + Math.sin(a) * q[0], z + Math.cos(a) * q[0]); }, null, V(s * 0.9, 0.42, z));
        surf(b, 16, 1, (i, j) => { const a = (i / 16) * Math.PI; return V(s * (j ? 0.985 : 0.6), 0.4 + Math.sin(a) * 0.51, z + Math.cos(a) * 0.51); }, null, V(s * 0.8, 0.4, z), true);
        b.box(0.02, 0.62, 1.02, s * 0.6, 0.7, z, 0);
        wheel(b, s * PK.tw, PK.wr, z, s, PK.wr, 0.275);
        b.use('rubber', 0x202020); b.box(0.24, 0.24, 0.012, s * 0.86, 0.42, z - 0.53, 0.003);
      }
    });
    // Низ: рама, мосты, кардан, глушитель, запаска
    b.use('metal', 0x202224);
    both((s) => b.box(0.09, 0.14, 5.3, s * 0.45, 0.43, 0, 0.01)); b.box(1.18, 0.06, 5.4, 0, 0.52, 0, 0); b.box(1.9, 0.05, 1.85, 0, 0.51, 0.1, 0); b.box(1.1, 0.4, 0.9, 0, 0.72, 1.95, 0);
    b.rod([-0.76, PK.wr, PK.ra], [0.76, PK.wr, PK.ra], 0.05, 12); b.at(0, PK.wr, PK.ra, 0, 0, 0, () => b.lathe([[0, -0.16], [0.12, -0.12], [0.16, 0], [0.12, 0.12], [0, 0.16]], 16, null, true)); b.rod([-0.76, PK.wr, PK.fa], [0.76, PK.wr, PK.fa], 0.04, 10); b.rod([0, 0.42, PK.ra], [0, 0.46, 1.2], 0.035, 10);
    b.rod([0.35, 0.38, -1.0], [0.35, 0.38, -0.3], 0.09, 14); b.path([[0.35, 0.38, -1.0], [0.62, 0.42, -1.3], [0.62, 0.36, -2.7], [0.7, 0.34, -2.9]], 0.03, 10); b.at(0, 0.36, -2.4, Math.PI / 2, 0, 0, () => b.lathe([[0, -0.08], [0.32, -0.08], [0.36, 0], [0.32, 0.08], [0, 0.08]], 20, null, true));
    // Дворники, антенна
    b.use('metal', BLACK); both((s) => b.rod([s * 0.12, 1.255, 1.12], [s * 0.12 + 0.52, 1.36, 1.005], 0.007, 5)); b.rod([-0.84, 1.2, 1.2], [-0.86, 1.95, 1.05], 0.004, 5);

    buildUavRack(b);
    return b;
  }

  // Рама с двумя наклонными балками: БПЛА лежит на них нижней стороной крыла, винт и мотор свисают сзади между ними
  function buildUavRack(b) {
    const R = RAIL.uav, c = Math.cos(R.elev), sn = Math.sin(R.elev), W = (s, y) => [R.y + (MID.uav - s) * sn + y * c, R.z + (MID.uav - s) * c - y * sn]; // точка изделия → [y, z] машины
    b.use('metal', STEEL);
    both((s) => { b.box(0.07, 0.07, 1.9, s * 0.56, 0.81, -1.82, 0.008); });
    [-0.95, -1.82, -2.7].forEach((z) => b.box(1.5, 0.07, 0.07, 0, 0.81, z, 0.008));
    const yb = -0.155; // низ балки
    b.at(0, R.y, R.z, -R.elev, 0, 0, () => {
      both((s) => { b.box(0.05, 0.075, 2.02, s * R.x, yb + 0.0, uZ(2.2), 0.006); b.use('rubber', 0x2a2a2a); b.box(0.045, 0.012, 1.9, s * R.x, yb + 0.043, uZ(2.2), 0.003); b.use('metal', STEEL); });
      [1.24, 3.12].forEach((s) => { b.box(0.87, 0.05, 0.05, 0, -0.47, uZ(s), 0.006); both((k) => b.box(0.05, 0.32, 0.05, k * R.x, -0.33, uZ(s), 0.006)); });
      b.use('metal', 0xb8731f); both((s) => b.box(0.03, 0.13, 0.06, s * (R.x + 0.045), yb + 0.02, uZ(1.95), 0.006)); // замки
    });
    b.use('metal', STEEL);
    both((s) => {
      const f = W(1.24, -0.18), m = W(2.2, -0.18), r = W(3.12, -0.18), x = s * R.x, d = s * 0.56;
      b.rod([d, 0.84, -0.95], [x, f[0], f[1]], 0.028, 10); b.rod([d, 0.84, -1.82], [x, m[0], m[1]], 0.028, 10); b.rod([d, 0.84, -2.68], [x, r[0], r[1]], 0.028, 10); b.rod([d, 0.84, -1.82], [x, f[0], f[1]], 0.02, 8); b.rod([d, 0.84, -2.68], [x, m[0], m[1]], 0.02, 8);
    });
    { const f = W(1.24, -0.47); b.rod([-0.56, 0.84, -0.95], [R.x, f[0], f[1]], 0.016, 8); b.rod([0.56, 0.84, -0.95], [-R.x, f[0], f[1]], 0.016, 8); }
    b.use('paint', OLIVE); b.box(0.42, 0.26, 0.3, -0.5, 0.92, -1.35, 0.02); b.use('metal', CHROME); both((q) => b.box(0.04, 0.05, 0.012, -0.5 + q * 0.13, 0.98, -1.507, 0.003));
    b.use('rubber', 0x1a1a1a); { const m = W(2.2, -0.2); b.path([[-0.4, 1.0, -1.35], [-0.38, 1.25, -1.5], [-R.x, m[0], m[1]]], 0.011, 6); }
  }

  // ---------- Трёхосный грузовик «Сумара»: 9,6 × 2,5 м, белая кабина, кунг с аппаратурой, подъёмная направляющая ----------
  function buildTruck() {
    const b = vehicleBuilder(1.6, 0.3), wr = 0.53, AX = [3.55, -1.65, -3.02];
    b.use('metal', STEEL);
    both((s) => b.box(0.1, 0.28, 9.0, s * 0.42, 0.95, -0.05, 0.01)); [4.2, 2.4, 1.2, 0, -1, -2.33, -3.7, -4.5].forEach((z) => b.box(0.8, 0.2, 0.1, 0, 0.95, z, 0.01));
    AX.forEach((z, i) => {
      b.use('metal', STEEL); b.rod([-0.95, wr, z], [0.95, wr, z], 0.085, 12); b.at(0, wr, z, 0, 0, 0, () => b.lathe([[0, -0.24], [0.17, -0.18], [0.23, 0], [0.17, 0.18], [0, 0.24]], 16, null, true));
      both((s) => { for (let k = 0; k < 4; k++) b.box(0.09, 0.022, 1.15 - k * 0.2, s * 0.45, wr + 0.13 + k * 0.024, z, 0.004); wheel(b, s * 1.04, wr, z, s, wr, 0.38, i ? KHAKI2 : 0xd9d9d4); });
    });
    b.use('metal', STEEL); b.rod([0, 0.6, -3.0], [0, 0.85, 2.6], 0.045, 10);

    // Кабина над двигателем
    b.use('paint', WHITE);
    const lo = { w: 1.24, z0: 2.78, z1: 4.72, y: 1.02 }, hi = { w: 1.22, z0: 2.8, z1: 4.72, y: 1.92 };
    cabin(b, lo, hi, 0.1, 0.02);
    const C = cabin(b, { w: 1.225, z0: 2.8, z1: 4.72, y: 1.9 }, { w: 1.13, z0: 2.86, z1: 4.4, y: 2.86 }, 0.1, 0.1);
    C.window('front', [[0.07, 0.06], [0.93, 0.06], [0.91, 0.84], [0.09, 0.84]]); C.window('back', [[0.3, 0.3], [0.7, 0.3], [0.7, 0.75], [0.3, 0.75]]);
    ['left', 'right'].forEach((f) => C.window(f, [[0.4, 0.06], [0.9, 0.0], [0.92, 0.25], [0.86, 0.82], [0.4, 0.82]], 0.014));
    b.box(2.1, 0.07, 0.34, 0, 2.86, 4.5, 0.03); // козырёк
    b.use('metal', BLACK); b.box(1.7, 0.5, 0.03, 0, 1.55, 4.725, 0.02); b.use('metal', 0x4a4e53); for (let i = 0; i < 5; i++) b.box(1.62, 0.03, 0.04, 0, 1.38 + i * 0.085, 4.74, 0.008);
    b.use('metal', 0x2c2f33); b.box(2.5, 0.38, 0.26, 0, 0.82, 4.72, 0.06); b.box(2.2, 0.12, 0.16, 0, 0.58, 4.72, 0.03); both((s) => b.rod([s * 0.42, 0.72, 4.84], [s * 0.42, 0.72, 4.95], 0.035, 10));
    b.use('paint', 0xe9e7de); b.box(0.5, 0.11, 0.012, 0, 0.82, 4.856, 0.004);
    both((s) => {
      b.use('glass', 0xdfe6ea); b.box(0.42, 0.18, 0.03, s * 0.92, 0.88, 4.845, 0.02); b.use('metal', CHROME); [-0.1, 0.09].forEach((d) => b.rod([s * (0.92 + d), 0.88, 4.855], [s * (0.92 + d), 0.88, 4.868], 0.062, 18)); b.use('glass', 0xc8701e); b.box(0.06, 0.15, 0.05, s * 1.18, 0.88, 4.83, 0.01); b.box(0.12, 0.05, 0.05, s * 0.8, 2.92, 4.66, 0.01);
      b.use('metal', 0x1d1f22); [[4.46, 1.1, 1.95], [3.22, 1.1, 2.7]].forEach(([z, y0, y1]) => b.box(0.006, y1 - y0, 0.014, s * (y1 > 2 ? 1.232 : 1.236), (y0 + Math.min(y1, 1.95)) / 2, z, 0)); b.box(0.006, 0.014, 1.24, s * 1.24, 1.1, 3.84, 0);
      b.use('metal', BLACK); b.box(0.035, 0.04, 0.2, s * 1.24, 1.78, 3.4, 0.01); b.rod([s * 1.2, 2.62, 4.42], [s * 1.46, 2.6, 4.62], 0.016, 8); b.rod([s * 1.22, 2.02, 4.62], [s * 1.46, 2.08, 4.62], 0.016, 8); b.box(0.2, 0.52, 0.08, s * 1.48, 2.34, 4.62, 0.03); b.use('glass', 0x9fb0ba); b.box(0.16, 0.44, 0.01, s * 1.48, 2.34, 4.576, 0.003);
      b.use('metal', STEEL); [0.48, 0.78].forEach((y) => b.box(0.24, 0.035, 0.44, s * 1.1, y, 4.38, 0.008)); both((q) => b.box(0.03, 0.5, 0.03, s * 1.2, 0.72, 4.38 + q * 0.2, 0.004));
      // Арка переднего колеса, грязевые щитки задних
      const fender = (z, r, x, w, col, a0 = 0.03, a1 = 0.97) => { b.use('metal', col); for (let i = 0; i < 11; i++) { const a = lerp(a0, a1, (i + 0.5) / 11) * Math.PI; b.at(x, wr + Math.sin(a) * r, z + Math.cos(a) * r, -(a - Math.PI / 2), 0, 0, () => b.box(w, 0.025, ((a1 - a0) * r * Math.PI) / 11 + 0.012, 0, 0, 0, 0.004)); } };
      b.use('metal', 0x0e0f10); { const pts = [V(s * 1.246, 1.0, AX[0] + 0.45), V(s * 1.246, 1.0, AX[0] - 0.45)]; for (let i = 0; i <= 10; i++) { const a = lerp(0.74, 0.26, i / 10) * Math.PI; pts.push(V(s * 1.246, wr + Math.sin(a) * 0.65, AX[0] + Math.cos(a) * 0.65)); } b.face(pts, V(0, 1.1, AX[0])); }
      fender(AX[0], 0.66, s * 1.05, 0.42, 0x26282b); fender(AX[1], 0.64, s * 1.04, 0.5, 0x2b2c2a, 0.16, 0.97); fender(AX[2], 0.64, s * 1.04, 0.5, 0x2b2c2a, 0.03, 0.84);
      b.use('rubber', 0x202020); b.box(0.5, 0.45, 0.014, s * 1.04, 0.62, -3.72, 0.003); b.box(0.42, 0.4, 0.014, s * 1.05, 0.6, 2.86, 0.003);
      b.use('metal', BLACK); both((q) => b.rod([s * 0.55 + q * 0.02, 1.95, 4.75], [s * 0.55 + 0.45, 2.5 + q * 0.01, 4.56], 0.009, 5));
    });
    // Бак, ресиверы, аккумуляторы
    b.use('metal', 0x8b8f91); b.rod([-0.98, 0.84, 0.55], [-0.98, 0.84, 1.75], 0.29, 24); b.use('metal', STEEL); [0.75, 1.55].forEach((z) => b.rod([-0.98, 0.84, z - 0.03], [-0.98, 0.84, z + 0.03], 0.303, 24));
    b.use('paint', KHAKI2); b.box(0.52, 0.5, 0.75, 0.98, 0.84, 1.4, 0.03); b.use('metal', 0x2b2d2f); [0.25, 0.62].forEach((z) => b.rod([0.98, 0.78, z - 0.13], [0.98, 0.78, z + 0.13], 0.13, 16));
    b.rod([1.02, 1.0, 2.62], [1.02, 3.05, 2.62], 0.07, 14); b.use('metal', 0x7b7f82); b.rod([1.02, 1.6, 2.62], [1.02, 2.6, 2.62], 0.105, 16);
    // Палуба и кунг управления за кабиной
    b.use('paint', KHAKI2); b.box(2.46, 0.1, 7.0, 0, 1.2, -1.1, 0.015);
    b.use('metal', 0x5f553d); for (let z = -4.4; z < 0.9; z += 0.5) b.box(2.3, 0.012, 0.04, 0, 1.256, z, 0.003);
    b.use('paint', KHAKI); b.box(2.36, 1.55, 1.35, 0, 2.03, 1.7, 0.04);
    both((s) => {
      b.use('paint', KHAKI2); b.box(0.025, 1.25, 0.6, s * 1.185, 1.98, 1.36, 0.01); b.box(0.025, 0.62, 0.5, s * 1.185, 2.3, 2.03, 0.01);
      b.use('metal', 0x3b3830); both((q) => b.box(0.03, 0.09, 0.04, s * 1.2, 1.98 + q * 0.4, 1.09, 0.006)); b.box(0.035, 0.16, 0.035, s * 1.205, 1.95, 1.6, 0.008);
      for (let i = 0; i < 8; i++) b.at(s * 1.2, 2.06 + i * 0.068, 2.03, 0, 0, s * 0.5, () => b.box(0.045, 0.012, 0.42, 0, 0, 0, 0.002));
      b.use('paint', KHAKI2); [-1.17, 1.17].forEach((x) => b.box(0.05, 1.55, 0.05, x, 2.03, 1.7 + s * 0.665, 0.01));
    });
    b.use('paint', KHAKI2); b.box(0.9, 0.24, 0.62, 0.45, 2.92, 1.7, 0.03); b.use('metal', 0x2b2d2f); b.rod([0.45, 3.03, 1.7], [0.45, 3.06, 1.7], 0.23, 22); b.rod([-0.95, 2.8, 2.2], [-0.95, 4.3, 2.2], 0.011, 6, 0.005); b.rod([-0.95, 2.8, 2.2], [-0.95, 2.95, 2.2], 0.03, 10);
    // Откидные борта, поручни, лестница
    both((s) => {
      b.use('paint', KHAKI); for (let i = 0; i < 3; i++) { const z = 0.05 - i * 1.56; b.box(0.05, 0.36, 1.5, s * 1.225, 1.08, z, 0.012); b.use('metal', 0x3b3830); both((q) => b.box(0.03, 0.09, 0.05, s * 1.255, 1.2, z + q * 0.5, 0.005)); b.use('paint', KHAKI); }
      b.use('glass', 0xc8701e); [0.05, -1.5, -3.05].forEach((z) => b.box(0.014, 0.045, 0.1, s * 1.254, 0.98, z, 0.003));
      // Четыре гидроопоры
      [[0.35, 1.32], [-4.35, 1.32]].forEach(([z, x]) => { b.use('paint', KHAKI2); b.box(0.9, 0.17, 0.2, s * 0.95, 0.99, z, 0.02); b.box(0.2, 0.62, 0.2, s * x, 0.88, z, 0.02); b.use('metal', CHROME); b.rod([s * x, 0.1, z], [s * x, 0.6, z], 0.055, 14); b.use('metal', STEEL); b.at(s * x, 0, z, -Math.PI / 2, 0, 0, () => b.lathe([[0.25, 0], [0.24, 0.05], [0.09, 0.1], [0, 0.1]], 20)); });
      b.use('glass', 0xa3130f); b.box(0.32, 0.11, 0.04, s * 0.92, 1.03, -4.63, 0.01);
    });
    b.use('metal', STEEL); b.box(2.4, 0.16, 0.1, 0, 0.78, -4.58, 0.02); b.box(2.46, 0.2, 0.06, 0, 1.05, -4.6, 0.01);
    wheel(b, -0.62, 1.8, 0.72, -1, wr, 0.38, KHAKI2); b.use('metal', STEEL); b.box(0.5, 0.06, 0.6, -0.62, 1.28, 0.72, 0.01); b.rod([-0.62, 1.8, 0.72], [-0.1, 1.8, 0.72], 0.04, 10); b.box(0.06, 0.9, 0.12, -0.12, 1.7, 0.72, 0.01);
    buildCruiseRail(b);
    return b;
  }

  function buildCruiseRail(b) {
    const R = RAIL.cruise, c = Math.cos(R.elev), sn = Math.sin(R.elev), W = (s, y) => [R.y + (MID.cruise - s) * sn + y * c, R.z + (MID.cruise - s) * c - y * sn];
    b.at(0, R.y, R.z, -R.elev, 0, 0, () => {
      // Две балки, между ними свободно проходит гондола двигателя; ниже ферма и поперечины
      both((s) => {
        b.use('paint', OLIVE); b.box(0.09, 0.13, 5.3, s * R.x, -0.367, cZ(3.95), 0.01); b.box(0.08, 0.1, 5.3, s * R.x, -0.86, cZ(3.95), 0.01);
        b.use('metal', 0x9b9d98); b.box(0.06, 0.004, 5.28, s * R.x, -0.301, cZ(3.95), 0);
        b.use('paint', OLIVE);
        for (let i = 0; i <= 10; i++) { const z = cZ(1.35 + i * 0.52); b.box(0.05, 0.4, 0.05, s * R.x, -0.62, z, 0.005); if (i < 10) b.rod([s * R.x, i % 2 ? -0.43 : -0.81, z], [s * R.x, i % 2 ? -0.81 : -0.43, z - 0.52], 0.02, 6); }
        b.use('metal', 0xb8731f); [2.4, 4.6].forEach((s2) => b.box(0.03, 0.16, 0.12, s * (R.x + 0.062), -0.33, cZ(s2), 0.008));
      });
      b.use('paint', OLIVE); for (let i = 0; i <= 5; i++) b.box(0.72, 0.09, 0.08, 0, -0.86, cZ(1.35 + i * 1.04), 0.008);
      for (let i = 0; i < 5; i++) b.rod([(i % 2 ? 1 : -1) * R.x, -0.86, cZ(1.35 + i * 1.04)], [(i % 2 ? -1 : 1) * R.x, -0.86, cZ(1.35 + (i + 1) * 1.04)], 0.02, 6);
      b.use('metal', STEEL); b.box(0.5, 0.05, 0.05, 0, -0.77, cZ(6.55), 0.006); // упор
      b.use('rubber', 0x1a1a1a); b.path([[-0.44, -0.4, cZ(1.6)], [-0.45, -0.42, cZ(4)], [-0.45, -0.5, cZ(6.4)]], 0.014, 6);
      b.use('paint', KHAKI2); b.box(0.12, 0.3, 0.5, -0.47, -0.62, cZ(4.7), 0.015);
    });
    // Шарнир на корме, гидроцилиндры, газоотбойный щит
    const h = W(6.35, -0.86), m = W(3.6, -0.86);
    b.use('metal', STEEL); both((s) => { plate(b, [[h[1] - 0.32, 1.24], [h[1] + 0.32, 1.24], [h[1] + 0.09, h[0] + 0.09], [h[1] - 0.09, h[0] + 0.09]], 0.05, 0.02, null, s * 0.5); }); b.use('metal', CHROME); b.rod([-0.56, h[0], h[1]], [0.56, h[0], h[1]], 0.05, 16);
    both((s) => {
      const a = [s * 0.22, 1.36, 0.42], t = [s * 0.22, m[0], m[1]], q = a.map((v, i) => lerp(v, t[i], 0.58));
      b.use('paint', KHAKI2); b.rod(a, q, 0.085, 16); b.use('metal', 0xc9ccce); b.rod(q, t, 0.05, 14); b.use('metal', STEEL); b.rod(q, a.map((v, i) => lerp(v, t[i], 0.61)), 0.1, 16); b.box(0.14, 0.24, 0.26, s * 0.22, 1.34, 0.42, 0.02);
    });
    b.rod([-0.36, m[0], m[1]], [0.36, m[0], m[1]], 0.04, 12);
    b.use('metal', 0x3a3a38); b.at(0, 1.5, -4.42, -0.75, 0, 0, () => { b.box(1.7, 0.03, 0.85, 0, 0, 0, 0.005); [-0.6, 0, 0.6].forEach((x) => b.box(0.04, 0.09, 0.8, x, -0.05, 0, 0.004)); });
  }

  // ================= Сборка мешей =================
  const cache = {}, geo = (b, k) => Object.keys(b.sets).filter((n) => b.sets[n].p.length).map((n) => [n, b.geometry(n).scale(k, k, k)]);
  const tex = (engine, c) => { const t = new T.CanvasTexture(c); t.anisotropy = engine.maxAnisotropy || 8; return t; };
  const std = (o) => new T.MeshStandardMaterial({ transparent: true, opacity: 1, ...o });
  let discTex = null;
  function propDisc() { // размытый круг винта: темнее у втулки, с мягкой кромкой и парой бликов
    if (discTex) return discTex;
    const c = canvas(256, 256), g = c.getContext('2d'), im = g.createImageData(256, 256);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const dx = (x - 127.5) / 127.5, dy = (y - 127.5) / 127.5, r = Math.hypot(dx, dy), i = (y * 256 + x) * 4, a = Math.atan2(dy, dx);
      const f = r > 1 ? 0 : (0.62 - 0.36 * r) * (1 - smooth((r - 0.93) / 0.07)) * (0.8 + 0.35 * Math.pow(Math.abs(Math.cos(a - 0.5)), 6));
      im.data.set([58, 58, 60, f * 255], i);
    }
    g.putImageData(im, 0, 0);
    return (discTex = new T.CanvasTexture(c));
  }

  // Свет игры яркий и без тонмаппинга: белая краска взята темнее, иначе на солнце пропадают швы и объём
  function parts(engine, type) {
    if (cache[type]) return cache[type];
    const k = 1 / UNIT_M[type];
    return (cache[type] = type === 'uav'
      ? { map: tex(engine, paintUav()), body: geo(buildUavBody(), k), booster: geo(buildUavBooster(), k), prop: geo(buildProp(), k) }
      : { map: tex(engine, paintCruise()), body: geo(buildCruiseBody(), k), booster: geo(buildCruiseBooster(), k), shoes: SHOES.map((q) => geo(buildShoe(...q), k)), fin: geo(buildGridFin(), k) });
  }

  // Наполняет группу модели: корпус, винт (userData.propeller), ускоритель (userData.launchBooster)
  function addVehicle(engine, group, type) {
    const p = parts(engine, type), k = 1 / UNIT_M[type], uav = type === 'uav';
    const mats = {
      paint: std({ color: uav ? 0x969696 : 0x9c9c9c, map: p.map, emissive: 0x0c0c0a, metalness: 0.08, roughness: uav ? 0.5 : 0.36 }),
      metal: std({ color: 0x9a9c9c, emissive: 0x101010, metalness: 0.62, roughness: 0.38 }),
      dark: std({ color: 0x26282a, emissive: 0x080808, metalness: 0.3, roughness: 0.62 }),
      black: std({ color: 0x17191b, metalness: 0.2, roughness: 0.5 }),
      exhaust: std({ color: 0x5c4b3e, metalness: 0.5, roughness: 0.6 }),
      blade: std({ color: 0x1c1b1a, metalness: 0.1, roughness: 0.45 })
    };
    const add = (list, to) => list.forEach(([n, g]) => to.add(new T.Mesh(g, mats[n])));
    add(p.body, group);
    const booster = new T.Group();
    add(p.booster, booster);
    group.add(booster);
    const ud = group.userData;
    ud.launchBooster = booster;
    booster.visible = false; // в полёте ускоритель есть только у стартовавших с пусковой, см. launch()
    if (uav) {
      const prop = new T.Group();
      prop.position.z = uZ(3.44) * k;
      add(p.prop, prop);
      const disc = new T.Mesh(new T.CircleGeometry(PROP_R * k, 40), new T.MeshBasicMaterial({ map: propDisc(), transparent: true, opacity: 0.85, side: T.DoubleSide, depthWrite: false }));
      disc.renderOrder = 1;
      prop.add(disc);
      group.add(prop);
      ud.propeller = prop;
      ud.propDisc = disc;
      ud.propBlade = mats.blade;
      spin(group, true);
    } else {
      ud.shoes = p.shoes.map((q) => { const h = new T.Group(); add(q, h); booster.add(h); return h; });
      ud.gridFins = [0, 1, 2, 3].map((i) => {
        const h = new T.Group(), f = new T.Group();
        h.rotation.z = Math.PI / 4 + (i * Math.PI) / 2;
        f.position.set(FIN_R * k, 0, cZ(FIN_S) * k);
        add(p.fin, f);
        h.add(f);
        booster.add(h);
        return f;
      });
      deploy(group, 1);
    }
    ud.flyer = type;
  }
  // Винт: на пусковой видны лопасти, в полёте размытый круг и чуть заметные лопасти
  function spin(mesh, on) { const u = mesh.userData; u.propDisc.visible = on; u.propBlade.opacity = on ? 0.28 : 1; u.propBlade.depthWrite = !on; }
  // Решётки: 0 — сложены вперёд вдоль ускорителя, 1 — раскрыты и чуть отогнуты назад
  function deploy(mesh, k) { (mesh.userData.gridFins || []).forEach((f) => (f.rotation.y = lerp(-Math.PI / 2 + 0.02, 0.28, k))); }

  // Краска машин: чистая эмаль с лёгкой пылью и редкими потёками; плитка без швов, цвет задают вершины
  function paintVehicle() {
    const S = 512, c = canvas(S, S), g = c.getContext('2d'), rnd = random(733);
    g.fillStyle = '#eeeeec'; g.fillRect(0, 0, S, S);
    const wrap = (fn) => { for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) { g.save(); g.translate(dx, dy); fn(); g.restore(); } };
    for (let i = 0; i < 40; i++) { const x = rnd() * S, y = rnd() * S, r = 40 + rnd() * 90, col = rnd() < 0.6 ? '120,106,84' : '255,255,255', a = 0.03 + rnd() * 0.045; wrap(() => { const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, `rgba(${col},${a})`); q.addColorStop(1, `rgba(${col},0)`); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); }); }
    for (let i = 0; i < 34; i++) { const x = rnd() * S, y = rnd() * S, h = 30 + rnd() * 120, w = 1 + rnd() * 2, a = 0.03 + rnd() * 0.05; wrap(() => { const q = g.createLinearGradient(0, y, 0, y + h); q.addColorStop(0, `rgba(90,76,54,${a})`); q.addColorStop(1, 'rgba(90,76,54,0)'); g.fillStyle = q; g.fillRect(x, y, w, h); }); }
    const im = g.getImageData(0, 0, S, S), d = im.data; for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 7; d[i] += n; d[i + 1] += n; d[i + 2] += n; } g.putImageData(im, 0, 0);
    return c;
  }

  let paintTile = null;
  function addLauncher(engine, rig, type) {
    const key = 'pad-' + type;
    if (!cache[key]) {
      if (!paintTile) { paintTile = tex(engine, paintVehicle()); paintTile.wrapS = paintTile.wrapT = T.RepeatWrapping; }
      const map = paintTile, v = (o) => std({ vertexColors: true, ...o });
      cache[key] = { mats: { paint: v({ map, color: type === 'uav' ? 0xa2a2a2 : 0x9c9c9c, roughness: 0.42, metalness: 0.08 }), metal: v({ map, color: 0xb0b0b0, roughness: 0.5, metalness: 0.4 }), rubber: v({ map, roughness: 0.94, metalness: 0.02 }), glass: v({ roughness: 0.08, metalness: 0.35 }) }, geo: geo(type === 'uav' ? buildPickup() : buildTruck(), 1 / RIG_M) };
    }
    const c = cache[key];
    c.geo.forEach(([n, g]) => rig.add(new T.Mesh(g, c.mats[n])));
    rig.add(contactShadow(type));
  }

  // Мягкая тень под машиной: без неё кажется, что пусковая висит над землёй
  const SHADOW = { uav: [2.7, 6.7, 0.1], cruise: [3.4, 10.2, 0.1] }; // ширина, длина, сдвиг вперёд, м
  function contactShadow(type) {
    const [w, l, z] = SHADOW[type], c = canvas(64, 128), g = c.getContext('2d'), im = g.createImageData(64, 128);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x++) {
      const ex = (1 - Math.abs((x - 31.5) / 32)) * w, ey = (1 - Math.abs((y - 63.5) / 64)) * l; // метров до края
      im.data[(y * 64 + x) * 4 + 3] = 205 * smooth(ex / 0.95) * smooth(ey / 1.1);
    }
    g.putImageData(im, 0, 0);
    const m = new T.Mesh(new T.PlaneGeometry(w / RIG_M, l / RIG_M).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false }));
    m.position.set(0, 0.022 / RIG_M, z / RIG_M);
    return m;
  }

  // Машина стоит колёсами на земле и повторяет её уклон. Крупные плитки карты лежат на 6,4 м выше рельефа (0.0016)
  const PLUME = { uav: [2.4, 5.8, 2.1], cruise: [2.8, 9.4, 3.4] };
  const TILE_LIFT = 0.0016, up = V(0, 1, 0);
  function settle(engine, l) {
    const r = l.root.position, key = l.rig.rotation.y + ',' + r.x + ',' + r.y + ',' + r.z + ',' + engine.getTerrainY(r.x, r.z);
    if (l.settled === key) return;
    l.settled = key;
    const a = 3.2 / 4000, h = (x, z) => engine.getTerrainY(r.x + x, r.z + z);
    const n = V(h(-a, 0) - h(a, 0), 2 * a, h(0, -a) - h(0, a)).normalize();
    if (n.y < Math.cos(0.26)) n.set(n.x, 0, n.z).setLength(Math.sin(0.26)).setY(Math.cos(0.26)); // круче 15° машина не встаёт
    l.ground.quaternion.setFromUnitVectors(up, n);
    l.ground.position.y = (h(-a, 0) + h(a, 0) + h(0, -a) + h(0, a)) / 4 + TILE_LIFT + 0.02 / 4000 - r.y;
    l.root.updateMatrixWorld(true);
    // Габарит для стартового дыма (solid-plume.js): только кузов, без антенн и ракеты. Клуб у земли тает снизу,
    // поэтому основание взято ниже колёс, иначе машина стояла бы резкой под облаком
    const [w, len, top] = PLUME[typeOf(l.kind)], yaw = l.rig.rotation.y, si = Math.abs(Math.sin(yaw)), co = Math.abs(Math.cos(yaw));
    const hx = (w * co + len * si) / 8000, hz = (w * si + len * co) / 8000, y = r.y + l.ground.position.y;
    l.root.userData.plumeBox = new T.Box3(V(r.x - hx, y - 0.9 / 4000, r.z - hz), V(r.x + hx, y + top / 4000, r.z + hz));
  }

  // ================= Пуск =================
  const typeOf = (kind) => (kind === 'drone' ? 'uav' : 'cruise');
  const launchLocal = (kind) => { const r = RAIL[typeOf(kind)]; return V(0, r.y / RIG_M, r.z / RIG_M); };
  const nozzleLocal = (kind) => { // срез сопла ускорителя, координаты пусковой
    const type = typeOf(kind), R = RAIL[type], c = Math.cos(R.elev), sn = Math.sin(R.elev), y = type === 'uav' ? -0.28 : 0, z = type === 'uav' ? uZ(2.78) : cZ(7.17);
    return V(0, (R.y + z * sn + y * c) / RIG_M, (R.z + z * c - y * sn) / RIG_M);
  };
  const launchDir = (kind, yaw) => { const e = RAIL[typeOf(kind)].elev; return V(Math.sin(yaw) * Math.cos(e), Math.sin(e), Math.cos(yaw) * Math.cos(e)); };
  const RELOAD_SEC = 1.2;

  function park(engine, launcher) {
    const type = typeOf(launcher.kind), m = new T.Group();
    addVehicle(engine, m, type);
    m.userData.launchBooster.visible = true;
    if (type === 'uav') { spin(m, false); m.userData.propeller.rotation.z = 0.5; } else deploy(m, 0);
    m.scale.setScalar(UNIT_M[type] / RIG_M);
    m.position.copy(launchLocal(launcher.kind));
    m.rotation.x = -RAIL[type].elev;
    const mats = new Set();
    m.traverse((o) => { o.renderOrder = 22; if (o.isMesh && o !== m.userData.propDisc) mats.add(o.material); });
    launcher.parked = { mesh: m, mats: [...mats], shown: 1 };
    launcher.rig.add(m);
    if (launcher.ground) settle(engine, launcher);
  }

  // Изделие сходит с направляющих: дальше его ведёт engine3d.js по пути с подъёмом rail (см. lift)
  function launch(launcher, threat) {
    const p = launcher.parked;
    if (p) { launcher.rig.remove(p.mesh); p.shown = 0; }
    launcher.flight = threat;
    const type = threat.modelType, u = threat.mesh.userData;
    // Точка попадания с разбросом, а машина стоит по уклону: сход идёт строго вдоль настоящих направляющих
    const dx = threat.target.x - threat.origin.x, dz = threat.target.z - threat.origin.z, len = Math.hypot(dx, dz) || 1, U = window.KM_TO_UNITS;
    const q = launcher.rig.getWorldQuaternion(new T.Quaternion()).multiply(new T.Quaternion().setFromAxisAngle(V(1, 0, 0), -RAIL[type].elev));
    const d = V(0, 0, 1).applyQuaternion(q), ahead = Math.max(0.3, (d.x * dx + d.z * dz) / len);
    // Крен машины: разница между позой на направляющих и той же линией без крена, в полёте быстро уходит
    const level = new T.Object3D(); level.lookAt(d);
    const e = new T.Euler().setFromQuaternion(level.quaternion.invert().multiply(q), 'ZYX');
    threat.rail = { tan: d.y / ahead, side: (d.z * dx - d.x * dz) / len / ahead, roll: e.z, len: type === 'uav' ? 0.09 : 0.32, fade: type === 'uav' ? 2.2 : 6, eps: (0.002 * U) / len }; // км
    threat.boosterSec = type === 'uav' ? 1.4 : 5.5;
    if (u.launchBooster) u.launchBooster.visible = true;
    if (type === 'cruise') deploy(threat.mesh, 0);
    threat.flame = flame(threat.mesh, type);
  }
  // Отклонение от расчётного пути на старте, км на единицу наклона: ноль в начале, но с наклоном 1, и плавно гаснет
  const roll = (t) => t.rail.roll * Math.exp((-t.t * Math.hypot(t.target.x - t.origin.x, t.target.z - t.origin.z)) / window.KM_TO_UNITS / 0.06);
  const lift = (r, km) => r.len * (1 - Math.exp(-km / r.len)) * Math.exp(-km / r.fade);

  // Место и размер струи ускорителя. Само пламя с искрами, ядром и дымом рисует solid-plume.js, как у остальных ракет
  // игры; этот конус камера не видит (слой 31), он только задаёт срез сопла и направление
  const JET = { uav: { h: 2.1, r: 0.15, at: [0, -0.28, uZ(2.78)], tilt: -0.42 }, cruise: { h: 5.6, r: 0.33, at: [0, 0, cZ(7.17)], tilt: 0 } };
  function flame(mesh, type) {
    const k = 1 / UNIT_M[type], J = JET[type], g = new T.Group();
    const o = new T.Mesh(new T.ConeGeometry(J.r * k, J.h * k, 6, 1, true), new T.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    o.rotation.x = -Math.PI / 2; o.position.z = (-J.h / 2) * k; o.layers.set(31);
    g.add(o);
    g.position.set(J.at[0] * k, J.at[1] * k, J.at[2] * k); g.rotation.x = J.tilt;
    mesh.add(g);
    mesh.userData.solidMotors = [{ o, h: J.h * k, r: J.r * k, op: 1 }];
    return g;
  }
  // Громкость маршевого мотора: на пуске его заглушает ускоритель, мотор проступает, когда тот догорает
  const motorLevel = (t) => smooth((t.elapsedSim - t.boosterSec + 0.7) / (t.modelType === 'uav' ? 2.4 : 2));

  // Каждый кадр: раскрытие решёток, конец работы ускорителя, его падение, новая ракета на пусковой
  const drops = [];
  function update(engine, dt, simDt) {
    for (const t of engine.threats) {
      if (!t.rail || !t.alive) continue;
      const u = t.mesh.userData, on = t.elapsedSim < t.boosterSec;
      if (u.gridFins && t.elapsedSim < 2) deploy(t.mesh, smooth((t.elapsedSim - 0.45) / 0.5));
      if (u.shoes && t.t * Math.hypot(t.target.x - t.origin.x, t.target.z - t.origin.z) * 4000 > 6.5) { // сошла с направляющих: бугели отлетают
        u.shoes.forEach((o, i) => detach(engine, t, o, V(SHOES[i][0] * 0.33, -0.26, cZ(SHOES[i][1])), V(SHOES[i][0] * 2.4, -1.6 - 0.5 * (i % 3), 0), 0.9, 5 + i * 1.3));
        u.shoes = null;
      }
      if (!on && u.launchBooster && u.launchBooster.visible) dropBooster(engine, t);
    }
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.age += simDt;
      d.vel.y -= 9.81 * simDt; // м/с
      d.vel.multiplyScalar(Math.exp(-simDt * 0.12));
      d.obj.position.addScaledVector(d.vel, simDt / 4000);
      d.obj.rotateX(d.spin * simDt); d.obj.rotateY(d.spin * 0.31 * simDt);
      if (d.age > 40 || d.obj.position.y < engine.getTerrainY(d.obj.position.x, d.obj.position.z)) { engine.simGroup.remove(d.obj); drops.splice(i, 1); }
    }
    for (const key of ['drone', 'cruise']) for (const l of (engine.padLaunchers && engine.padLaunchers[key]) || []) {
      settle(engine, l);
      const p = l.parked;
      if (!p || p.shown >= 1 || (l.flight && l.flight.alive && engine.threats.includes(l.flight))) continue;
      l.flight = null;
      if (!p.mesh.parent) l.rig.add(p.mesh);
      p.shown = Math.min(1, p.shown + dt / RELOAD_SEC);
      p.mats.forEach((m) => (m.opacity = p.shown));
    }
  }
  function dropBooster(engine, t) {
    const u = t.mesh.userData, uav = t.modelType === 'uav';
    if (t.flame) { t.mesh.remove(t.flame); t.flame.children.forEach((o) => { o.geometry.dispose(); o.material.dispose(); }); t.flame = null; u.solidMotors = null; }
    detach(engine, t, u.launchBooster, uav ? V(0, -0.235, uZ(2.35)) : V(0, 0, cZ(6.55)), V(0, -2.5, 0), 0.93, uav ? 2.6 : 1.1);
    u.launchBooster = null;
  }
  // Отделяет часть модели: дальше она летит сама и крутится вокруг своей середины c (метры модели)
  function detach(engine, t, part, c, push, keep, spinRate) {
    const m = t.mesh, k = 1 / UNIT_M[t.modelType], holder = new T.Group();
    m.updateMatrixWorld(true);
    part.parent.remove(part);
    if (!m.visible) return; // издалека не видно, падать нечему
    part.children.forEach((o) => o.position.addScaledVector(c, -k));
    holder.position.copy(c.multiplyScalar(k).applyMatrix4(m.matrixWorld));
    holder.quaternion.copy(m.quaternion); holder.scale.copy(m.scale);
    holder.add(part);
    engine.simGroup.add(holder);
    const v = V(0, 0, 1).applyQuaternion(m.quaternion).multiplyScalar((t.currentSpeedKmS || 0.05) * 1000 * keep).add(push.applyQuaternion(m.quaternion));
    drops.push({ obj: holder, vel: v, spin: spinRate, age: 0 });
  }
  function clear(engine) { drops.forEach((d) => engine.simGroup.remove(d.obj)); drops.length = 0; }

  window.FlyerModels = { addVehicle, addLauncher, park, settle, launch, lift, roll, update, clear, launchLocal, nozzleLocal, launchDir, spin, deploy, flame, motorLevel, RAIL, UNIT_M, RIG_M, MID, LEN };
})();
