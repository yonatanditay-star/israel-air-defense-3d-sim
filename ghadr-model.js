// Ракета «Гадр» по фотографиям с пусков, парадов и выставок: «бутылочная» боевая часть, длинный корпус, четыре стабилизатора.
// Здесь только внешний вид: полёт, отделение ступени, факел и звук остаются в engine3d.js, staging3d.js и solid-plume.js.
// Подключается после shahab3-model.js (берёт у него сборщик геометрии) и до engine3d.js. Геометрия и текстура общие для всех «Гадров».
(function () {
  'use strict';
  const T = window.THREE, kit = window.Shahab3Model && window.Shahab3Model.kit;
  if (!T || !kit) return;
  const { Builder, canvas, blotches, random, clamp01 } = kit;
  const TAU = Math.PI * 2;

  // Единицы модели: 1 ед. = 2,8 м, нос смотрит в +Z. Длина 15,9 м, диаметр 1,25 м, боевая часть 3,1 м.
  // Срез сопла noz и кончик носа tip связаны с факелом и огнём входа в атмосферу: их не двигать
  const R = 0.2232;
  const Z = { noz: -2.33, fin: -2.2, tail: -2.17, engine: -1.42, tankLow: -1.24, tankMid: 0.3, tankTop: 1.62, sep: 2.16, base: 2.233, ring: 2.47, neck: 2.636, cone: 2.958, cap: 3.14, dark: 3.275, tip: 3.34 };
  // Обводы боевой части снизу вверх [радиус, z]: юбка, раструб с переломом на кольце, почти ровный цилиндр, острый конус
  const NOSE = [[R, Z.base], [0.154, Z.ring], [0.124, Z.neck], [0.113, Z.cone], [0.074, Z.cap], [0.031, Z.dark]];

  // ---------- Краска ----------
  // Атлас 2048×2048: слева корпус, справа вверху боевая часть и стабилизатор, справа внизу чистая краска
  const ATLAS = 2048, BODY = { x: 8, w: 1000, z0: Z.tail - 0.02, z1: Z.base }, HEAD = { x: 1048, w: 480, y: 8, h: 1000 }, FIN = { x: 1560, w: 480, y: 8, h: 1000 }, PLAIN = { x: 1048, y: 1048, s: 980 };
  const toUv = (x, y) => [x / ATLAS, 1 - y / ATLAS];
  const bodyY = (z) => (1 - (z - BODY.z0) / (BODY.z1 - BODY.z0)) * ATLAS;
  const headY = (z) => HEAD.y + (1 - (z - Z.base) / (Z.dark - Z.base)) * HEAD.h;
  const bodyUv = (a, z) => toUv(BODY.x + a * BODY.w, bodyY(z));
  const headUv = (a, z) => toUv(HEAD.x + a * HEAD.w, headY(z));
  const plainUv = (a, z) => toUv(PLAIN.x + 20 + a * 500, PLAIN.y + 20 + (((z + 3) * 0.16) % 1) * (PLAIN.s - 40));

  function paintAtlas() {
    const c = canvas(ATLAS, ATLAS), g = c.getContext('2d'), rnd = random(7717);
    const ink = (a) => `rgba(50,42,20,${a})`, shine = (a) => `rgba(250,240,200,${a})`;
    g.fillStyle = '#b09658';
    g.fillRect(0, 0, ATLAS, ATLAS);
    g.fillStyle = '#b2985f'; // боевая часть чуть светлее и матовее корпуса
    g.fillRect(HEAD.x - 24, 0, HEAD.w + 40, 1028);
    blotches(g, 0, 0, ATLAS, ATLAS, 40, 26, 0.1, [88, 76, 40], [226, 214, 160], rnd);
    blotches(g, 0, 0, ATLAS, ATLAS, 300, 60, 0.07, [74, 64, 34], [226, 216, 168], rnd);
    for (let i = 0; i < 230; i++) { // потёки вдоль корпуса
      const x = rnd() * 1016, y = rnd() * ATLAS, h = 60 + rnd() * 320, a = 0.05 + rnd() * 0.09, col = rnd() < 0.6 ? '78,66,34' : '236,226,180';
      const gr = g.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, `rgba(${col},${a})`);
      gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr;
      g.fillRect(x, y, 1 + rnd() * 5, h);
    }
    const seamX = (x, y, w, a = 0.5) => {
      g.fillStyle = ink(a); g.fillRect(x, y - 1.5, w, 3);
      g.fillStyle = shine(a * 0.5); g.fillRect(x, y + 1.5, w, 2);
      const gr = g.createLinearGradient(0, y, 0, y + 24);
      gr.addColorStop(0, `rgba(76,62,30,${a * 0.34})`); gr.addColorStop(1, 'rgba(76,62,30,0)');
      g.fillStyle = gr; g.fillRect(x, y + 3, w, 24);
    };
    const seamY = (x, y0, y1, a = 0.2) => { g.fillStyle = ink(a); g.fillRect(x, y0, 2, y1 - y0); g.fillStyle = shine(a * 0.5); g.fillRect(x + 2, y0, 1.5, y1 - y0); };
    const rivets = (y, step = 15.625, x0 = BODY.x, w = BODY.w) => {
      for (let x = x0 + step / 2; x < x0 + w; x += step) {
        g.fillStyle = ink(0.5); g.beginPath(); g.arc(x, y + 0.8, 2.3, 0, TAU); g.fill();
        g.fillStyle = shine(0.45); g.beginPath(); g.arc(x - 0.6, y - 0.4, 1.2, 0, TAU); g.fill();
      }
    };
    const hatch = (a, z, w, h) => {
      const x = BODY.x + a * BODY.w - w / 2, y = bodyY(z) - h / 2;
      g.fillStyle = 'rgba(66,54,24,0.08)'; g.fillRect(x, y, w, h);
      g.strokeStyle = ink(0.62); g.lineWidth = 2.4; g.strokeRect(x, y, w, h);
      g.strokeStyle = shine(0.32); g.lineWidth = 1.4; g.strokeRect(x + 2.4, y + 2.4, w, h);
      g.fillStyle = ink(0.6);
      for (let i = 0; i <= 4; i++) for (const s of [0, 1]) {
        g.fillRect(x + 5 + ((w - 12) * i) / 4, y + 5 + s * (h - 12), 2.6, 2.6);
        g.fillRect(x + 5 + s * (w - 12), y + 5 + ((h - 12) * i) / 4, 2.6, 2.6);
      }
    };
    // Стыки отсеков, сварные швы баков, продольные швы обечаек
    [Z.engine, Z.tankLow, Z.tankMid, Z.tankTop, Z.sep].forEach((z) => { seamX(0, bodyY(z), 1024, z === Z.sep ? 0.85 : 0.55); rivets(bodyY(z) - 11); rivets(bodyY(z) + 12); });
    const welds = [Z.tankLow, -0.86, -0.47, -0.08, Z.tankMid, 0.74, 1.18, Z.tankTop];
    welds.slice(1, -1).forEach((z) => z !== Z.tankMid && seamX(0, bodyY(z), 1024, 0.2));
    welds.slice(1).forEach((z, i) => seamY(BODY.x + (i % 2 ? 0.63 : 0.13) * BODY.w, bodyY(z), bodyY(welds[i])));
    [-1.86, 1.9].forEach((z) => { seamX(0, bodyY(z), 1024, 0.26); rivets(bodyY(z) - 9, 31.25); });
    // Лючки приборного и двигательного отсеков, горловины баков
    [0.13, 0.38, 0.63, 0.88].forEach((a, i) => { hatch(a, 1.78, i % 2 ? 60 : 84, i % 2 ? 58 : 48); hatch(a, -1.62, 92, 70); });
    hatch(0.17, 0.42, 44, 38); hatch(0.67, -1.08, 44, 38); hatch(0.3, 2.03, 44, 32); hatch(0.8, 2.03, 44, 32);
    // Белая надпись «Гадр» вдоль корпуса и служебные метки
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const a of [0.145, 0.645]) {
      g.save();
      g.translate(BODY.x + a * BODY.w, bodyY(0.96));
      g.rotate(Math.PI / 2);
      g.scale(1.25, 1); // пиксель вдоль корпуса длиннее, чем поперёк
      g.fillStyle = 'rgba(242,239,224,0.86)';
      g.font = 'bold 96px Tahoma, Arial, "DejaVu Sans", sans-serif';
      g.fillText('قدر', 0, 0);
      g.restore();
      g.fillStyle = 'rgba(242,239,224,0.8)';
      for (let i = 0; i < 3; i++) g.fillRect(BODY.x + a * BODY.w - 42, bodyY(-0.98) + i * 14, 84, 4);
      g.fillStyle = 'rgba(166,36,26,0.85)';
      [[0.09, -1.1], [0.07, 1.98]].forEach(([d, z]) => { g.beginPath(); g.arc(BODY.x + (a + d) * BODY.w, bodyY(z), 6.5, 0, TAU); g.fill(); });
    }
    // Потёртости от захватов стрелы
    [1.7, -1.33].forEach((z) => blotches(g, 0, bodyY(z) - 32, 1024, 64, 46, 4, 0.12, [84, 72, 38], [190, 178, 126], rnd));
    // Нагар у сопла
    let gr = g.createLinearGradient(0, bodyY(-1.75), 0, ATLAS);
    gr.addColorStop(0, 'rgba(36,29,18,0)'); gr.addColorStop(0.6, 'rgba(36,29,18,0.10)'); gr.addColorStop(1, 'rgba(28,23,15,0.55)');
    g.fillStyle = gr; g.fillRect(0, bodyY(-1.75), 1024, ATLAS - bodyY(-1.75));
    // Боевая часть: кольца на изломах, продольные швы, потемнение к носку
    const hx = HEAD.x - 24, hw = HEAD.w + 40;
    [[Z.base + 0.02, 0.6, 1], [Z.ring, 0.62, 1], [Z.neck, 0.4, 0], [2.8, 0.16, 0], [Z.cone, 0.34, 0], [Z.cap, 0.62, 1]].forEach(([z, a, riv]) => { seamX(hx, headY(z), hw, a); if (riv) rivets(headY(z) + 12, 20, HEAD.x, HEAD.w); });
    [0.3, 0.8].forEach((a) => seamY(HEAD.x + HEAD.w * a, headY(Z.cap), headY(Z.base), 0.16));
    gr = g.createLinearGradient(0, 0, 0, headY(Z.cone));
    gr.addColorStop(0, 'rgba(48,40,26,0.62)'); gr.addColorStop(0.45, 'rgba(64,54,34,0.2)'); gr.addColorStop(1, 'rgba(64,54,34,0)');
    g.fillStyle = gr; g.fillRect(hx, 0, hw, headY(Z.cone));
    // Стабилизатор: рёбра набора, заклёпки, нагар по нижней кромке
    [0.3, 0.55, 0.8].forEach((k) => { seamX(FIN.x - 16, FIN.y + FIN.h * k, FIN.w + 30, 0.22); rivets(FIN.y + FIN.h * k - 8, 20, FIN.x, FIN.w); });
    seamY(FIN.x + FIN.w * 0.52, FIN.y + 260, FIN.y + FIN.h, 0.26);
    gr = g.createLinearGradient(0, FIN.y + FIN.h * 0.55, 0, FIN.y + FIN.h);
    gr.addColorStop(0, 'rgba(36,29,18,0)'); gr.addColorStop(1, 'rgba(32,26,16,0.42)');
    g.fillStyle = gr; g.fillRect(FIN.x - 16, FIN.y + FIN.h * 0.55, FIN.w + 40, FIN.h * 0.45 + 16);
    // Мелкое зерно краски
    const im = g.getImageData(0, 0, ATLAS, ATLAS), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 11; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(im, 0, 0);
    return c;
  }

  // ---------- Геометрия ----------
  const S = 40;
  const spin = (b, n, phase, fn) => { for (let i = 0; i < n; i++) b.at(0, 0, 0, 0, 0, ((i + phase) * TAU) / n, () => fn(i)); };

  function buildStage() {
    const b = new Builder();
    const band = (z, h = 0.004, w = 0.012) => b.lathe([[R, z - w - 0.005], [R + h, z - w], [R + h, z + w], [R, z + w + 0.005]], S, bodyUv);
    b.use('paint');
    b.lathe([[R, Z.tail], [R, Z.sep]], S, bodyUv);
    [Z.engine, Z.tankLow, Z.tankMid, Z.tankTop].forEach((z) => band(z));
    band(-1.86, 0.003, 0.007); band(Z.tail + 0.022, 0.005, 0.016);

    // Стабилизаторы: трапеции с заострённой передней кромкой, толще у корпуса
    const span = 0.272, rootZ = -1.4, tipZ = -1.86;
    const finUv = (p) => toUv(FIN.x + clamp01((p.x - R) / span) * FIN.w, FIN.y + clamp01((rootZ - p.z) / (rootZ - Z.fin)) * FIN.h);
    spin(b, 4, 0, (i) => {
      const sec = (x, le, t) => { const e = le - 0.06 - t * 0.6; return { le: new T.Vector3(x, 0, le), a: new T.Vector3(x, t, e), b: new T.Vector3(x, -t, e), c: new T.Vector3(x, t, Z.fin), d: new T.Vector3(x, -t, Z.fin) }; };
      const r = sec(R - 0.014, rootZ, 0.032), t = sec(R + span, tipZ, 0.013), O = new T.Vector3(R + span * 0.4, 0, -1.95);
      [[r.le, t.le, t.a, r.a], [r.le, t.le, t.b, r.b], [r.a, t.a, t.c, r.c], [r.b, t.b, t.d, r.d], [r.c, t.c, t.d, r.d], [t.le, t.a, t.b], [t.a, t.c, t.d, t.b]].forEach((f) => b.face(f, O, finUv));
      if (i % 2) return;
      // Кабельный канал: от стабилизатора до самого раструба боевой части
      const w = 0.028, h = 0.026, z0 = rootZ - 0.03, z1 = Z.sep - 0.08, x0 = R - 0.005;
      const cs = [[x0, -w], [R + h * 0.7, -w], [R + h, -w * 0.55], [R + h, w * 0.55], [R + h * 0.7, w], [x0, w]];
      const uv = (p) => plainUv(clamp01(p.y * 7 + 0.5), p.z), mid = new T.Vector3(R, 0, (z0 + z1) / 2), V = (q, z) => new T.Vector3(q[0], q[1], z);
      for (let k = 0; k < cs.length - 1; k++) { b.face([V(cs[k], z0), V(cs[k + 1], z0), V(cs[k + 1], z1), V(cs[k], z1)], mid, uv); b.face([V(cs[k], z1), V(cs[k + 1], z1), V([x0, 0], z1 + 0.07)], mid, uv); }
      b.use('metal');
      for (let z = z0 + 0.16; z < z1; z += 0.235) b.box(h * 0.6, w * 2.7, 0.014, R + h * 0.76, 0, z, 0.002);
      b.use('paint');
    });

    // Горловины баков и разъёмы
    b.use('metal');
    [[0.17, 0.42], [0.67, -1.08], [0.2, -0.3], [0.42, 1.93]].forEach(([a, z]) => b.at(0, 0, z, 0, 0, a * TAU, () => b.rod([R - 0.005, 0, 0], [R + 0.009, 0, 0], 0.016, 14).rod([R, 0, 0], [R + 0.015, 0, 0], 0.0064, 8)));
    // Корма: днище, сопло с внутренней стенкой, газовые рули, выхлоп турбонасоса, крепёж
    b.lathe([[0.09, Z.tail + 0.045], [0.15, Z.tail + 0.038], [0.203, Z.tail + 0.015], [R - 0.005, Z.tail - 0.005], [R, Z.tail]], S);
    b.lathe([[0.142, Z.noz], [0.135, -2.26], [0.119, -2.19], [0.099, -2.11]], 32, null, true);
    b.use('dark');
    b.lathe([[0.038, -2.05], [0.092, -2.126], [0.117, -2.215], [0.135, Z.noz]], 32, null, true);
    b.lathe([[0.05, -2.05], [0, -2.05]], 24);
    b.lathe([[0.135, Z.noz], [0.142, Z.noz]], 32);
    spin(b, 4, 0, () => { b.box(0.079, 0.015, 0.064, 0.099, 0, Z.noz - 0.005, 0.005); b.use('metal'); b.rod([0.134, 0, Z.noz + 0.01], [0.2, 0, Z.tail + 0.006], 0.0115, 8); b.use('dark'); });
    b.at(0, 0, 0, 0, 0, 0.8, () => b.rod([0.178, 0, Z.tail + 0.025], [0.183, 0, Z.tail - 0.07], 0.0165, 10));
    // Верх ступени открывается после отделения: шпангоут, стенка, купол бака, толкатели
    const bay = Z.sep - 0.14, inner = 0.2;
    b.lathe([[R, Z.sep], [inner, Z.sep]], S);
    b.lathe([[inner, Z.sep], [inner, bay]], S);
    b.use('metal');
    b.lathe(Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * (Math.PI / 2); return [inner * Math.cos(a), bay + 0.1 * Math.sin(a)]; }), S, null, true);
    spin(b, 6, 0.5, () => b.rod([0.185, 0, bay + 0.01], [0.185, 0, Z.sep - 0.008], 0.01, 8));
    return b;
  }

  function buildWarhead() {
    const b = new Builder(), lip = Z.sep + 0.002;
    // Кольцо на стыке: стоит на конической стенке, k — её радиус в этом месте
    const ring = (z, r0, r1, h, w) => b.lathe([[r0, z - w], [r0 + h, z - w * 0.8], [r1 + h, z + w * 0.8], [r1, z + w]], S, headUv);
    b.use('paint');
    b.lathe([[R, lip], [R, Z.base]], S, bodyUv);
    b.lathe([[R, Z.base - 0.022], [R + 0.005, Z.base - 0.016], [R + 0.005, Z.base - 0.002], [R, Z.base + 0.005]], S, bodyUv);
    // Раструб и цилиндр с чёткими изломами, как на фото; сам носок скруглён плавно
    b.lathe(NOSE.slice(0, 4), S, headUv);
    b.lathe(NOSE.slice(3), S, headUv, true);
    ring(Z.ring, 0.1572, 0.1508, 0.004, 0.011); ring(Z.neck, 0.1258, 0.1236, 0.003, 0.009); ring(Z.cap, 0.0765, 0.0715, 0.0025, 0.008);
    b.use('dark');
    b.lathe([[0.031, Z.dark], [0.024, Z.dark + 0.03], [0.012, Z.dark + 0.055], [0, Z.tip]], 24, null, true);
    // Днище: теплозащита в углублении, шпангоут, разъём
    b.lathe([[0.203, lip], [R, lip]], S);
    b.lathe([[0.193, lip + 0.06], [0.203, lip]], S);
    b.lathe([[0, lip + 0.04], [0.114, lip + 0.047], [0.193, lip + 0.06]], S, null, true);
    b.use('metal');
    b.lathe([[0.043, lip + 0.046], [0.043, lip + 0.014], [0.063, lip + 0.014], [0.063, lip + 0.05]], 20);
    spin(b, 6, 0.5, () => b.rod([0.185, 0, lip + 0.056], [0.185, 0, lip + 0.007], 0.0125, 8));
    return b;
  }

  let cache = null;
  function parts(engine) {
    if (cache) return cache;
    const map = new T.CanvasTexture(paintAtlas());
    map.anisotropy = engine.maxAnisotropy || 8;
    const pick = (b) => Object.keys(b.sets).filter((k) => b.sets[k].p.length).map((k) => [k, b.geometry(k)]);
    return (cache = { map, stage: pick(buildStage()), warhead: pick(buildWarhead()) });
  }

  // Добавляет корпус в ступень и боевую часть. Материалы у каждой ракеты свои: ступень раскаляется отдельно
  function addMissile(engine, stageGroup, warheadGroup) {
    const c = parts(engine);
    const std = (o) => new T.MeshStandardMaterial({ transparent: true, opacity: 1, ...o });
    const mats = {
      paint: std({ color: 0xffffff, map: c.map, emissive: 0x1d1a12, metalness: 0.16, roughness: 0.48 }),
      metal: std({ color: 0x878372, emissive: 0x15140f, metalness: 0.6, roughness: 0.38 }),
      dark: std({ color: 0x292724, emissive: 0x0b0a09, metalness: 0.4, roughness: 0.6 })
    };
    c.stage.forEach(([k, g]) => stageGroup.add(new T.Mesh(g, mats[k])));
    c.warhead.forEach(([k, g]) => warheadGroup.add(new T.Mesh(g, mats[k])));
  }

  window.GhadrModel = { addMissile, baseZ: Z.sep, finZ: Z.fin, unitM: 2.8 };
})();
