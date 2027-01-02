// Падение отработавших ступеней «Шахаб-3», «Гадр» и перехватчиков «Хец-2», «Хец-3», «Станнер»: вход в атмосферу с торможением, нагрев и обугливание,
// недолёт, решение ПВО, удар о землю и обломок, который остаётся на карте.
// Работает только в обычной игре. В роликах Power и трейлере ступень ведёт прежний код staging3d.js.
(function () {
  const PLASMA_MIN = 0.004; // с этой силы светятся и кокон, и лента
  const CFG = {
    plasmaFarKm: [260, 60], // на этой дальности плазма ослабевает втрое: ночью и днём
    // Наибольшая скорость кувыркающейся пустой трубы на высоте: [км, м/с]. Между точками — плавно по логарифму
    speed: [[105, 4300], [90, 4000], [80, 3850], [60, 3500], [50, 2650], [40, 1750], [30, 960], [20, 500], [15, 320], [12, 245], [8, 228], [4, 210], [0, 195]],
    freeFallKm: [105, 33],    // выше ступень летит по дуге ракеты, ниже — сама, по силе тяжести и торможению. У «Гадр» дуга пологая: он сходит с неё позже
    undershootKm: [16, 38],   // недолёт до цели боеголовки
    shiftKm: [-9, 2.5],         // насколько раньше или позже начинается торможение: так подбирается недолёт
    yawDeg: 2.2,              // увод в сторону
    sampleSec: 0.25,
    tumbleKm: 60,             // ниже начинается хаотичное кувыркание
    heatMs: [1550, 2600],     // видимое аэродинамическое накаливание металла только на гиперзвуковом спуске (Мах ~5–8.5+)
    plasmaMs: [1950, 3000],   // ионизация и плазменный кокон только на реальных скоростях входа в атмосферу (Мах ~6.5–10+)
    fluxHeat: 9.0e7, fluxPlasma: 7.5e7, // ρ·v³ полного нагрева металла и полной плазмы
    dotColor: 0xb5bdc4, dotOpacity: 0.85, dotSize: 0.9, // светло-серая точка, доля размера белой
    smokeFromKm: 24, smokeSec: 6, smokeAlpha: 0.09, // едва заметный светло-серый след: топлива в ступени давно нет
    fragHazeSec: 1.6, fragHazeAlpha: 0.1,            // слабая дымка у кусков сразу после разрыва, дальше они падают без дыма
    wrecks: 18, wreckLifeSec: 180, wreckFadeSec: 4, // обломки лежат не больше 3 минут времени симуляции, последние 4 с тают
    emberSec: 15, wreckSmokeSec: [65, 88],
    // ПВО: купол бьёт ниже domeAltKm, праща — если купола нет, он пуст или занят
    domeAltKm: [2.5, 9], slingAltKm: [3, 14], domeBusy: 6, reserveAmmo: 3,
    camHoldSec: 5
  };
  // Защищаемые зоны: города и важные объекты, над которыми ПВО сбивает и ступени. [название, широта, долгота, радиус, км]
  const CITIES = [
    ['Аэропорт Бен-Гурион', 32.0055, 34.8854, 7], ['Порт и заводы Хайфы', 32.81, 35.04, 5], ['Порт Ашдода', 31.83, 34.645, 3.5], ['Электростанция Хадеры', 32.47, 34.885, 3],
    ['Ядерный центр в Димоне', 31.001, 35.145, 5], ['База Неватим', 31.208, 35.012, 5], ['База Хацерим', 31.233, 34.663, 4], ['База Тель-Ноф', 31.839, 34.822, 4], ['База Пальмахим', 31.897, 34.69, 4], ['База Рамат-Давид', 32.665, 35.18, 4],
    ['Холон', 32.015, 34.77, 5], ['Рамат-Ган', 32.07, 34.825, 4.5], ['Рамла', 31.93, 34.87, 4], ['Шохам', 31.998, 34.945, 3], ['Эльад', 32.05, 34.95, 3], ['Раанана', 32.185, 34.87, 4.5], ['Явне', 31.877, 34.74, 3], ['Нешер', 32.77, 35.04, 3.5],
    ['Тель-Авив', 32.075, 34.795, 8], ['Герцлия', 32.165, 34.835, 5], ['Петах-Тиква', 32.09, 34.885, 5], ['Ришон-ле-Цион', 31.965, 34.79, 6],
    ['Кфар-Саба', 32.18, 34.91, 5], ['Рош-ха-Аин', 32.095, 34.955, 3], ['Реховот', 31.893, 34.811, 4.5], ['Лод', 31.945, 34.885, 5], ['Модиин', 31.9, 35.008, 4.5],
    ['Нетания', 32.322, 34.86, 5], ['Хадера', 32.437, 34.92, 4.5], ['Иерусалим', 31.775, 35.21, 8], ['Бейт-Шемеш', 31.74, 34.988, 3.5],
    ['Ашдод', 31.8, 34.65, 5], ['Ашкелон', 31.667, 34.572, 4.5], ['Кирьят-Гат', 31.61, 34.77, 3], ['Сдерот', 31.525, 34.597, 2.5],
    ['Хайфа', 32.795, 35.0, 7], ['Крайот', 32.835, 35.08, 5], ['Акко', 32.927, 35.085, 3], ['Нагария', 33.006, 35.098, 3], ['Кармиэль', 32.917, 35.3, 3.5],
    ['Йокнеам', 32.655, 35.1, 3], ['Назарет', 32.702, 35.3, 4.5], ['Афула', 32.608, 35.29, 3.5], ['Тверия', 32.79, 35.53, 3], ['Цфат', 32.965, 35.497, 3],
    ['Кирьят-Шмона', 33.207, 35.571, 2.5], ['Бейт-Шеан', 32.497, 35.498, 2.5], ['Беэр-Шева', 31.25, 34.79, 6.5], ['Димона', 31.069, 35.033, 3.5], ['Арад', 31.26, 35.213, 3], ['Эйлат', 29.557, 34.95, 4]
  ];
  // Города, которые ПВО здесь не защищает: нужны только для подписи места. [название, широта, долгота, радиус застройки, км]
  const TOWNS = [
    ['Маалот-Таршиха', 33.017, 35.272, 2.5], ['Кацрин (Голаны)', 32.993, 35.691, 2], ['Мицпе-Рамон', 30.61, 34.801, 2], ['Дженин', 32.46, 35.3, 3],
    ['Тулькарм', 32.311, 35.028, 3], ['Шхем', 32.222, 35.262, 4], ['Рамалла', 31.903, 35.203, 4], ['Хеврон', 31.532, 35.099, 5]
  ];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const ss = (a, b, x) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };
  const KM = () => window.KM_TO_UNITS;
  const SHARDS = 480; // листов обшивки одновременно, лишние самые старые исчезают
  const TILE_LIFT = 0.0001; // 40 см над картой

  function capAt(altKm, shift) {
    const P = CFG.speed;
    const h = altKm - shift * ss(12, 26, altKm) * (1 - ss(62, 85, altKm));
    if (h >= P[0][0]) return P[0][1];
    for (let i = 1; i < P.length; i++) {
      if (h < P[i][0]) continue;
      const k = (h - P[i][0]) / (P[i - 1][0] - P[i][0]);
      return P[i][1] * Math.pow(P[i - 1][1] / P[i][1], k);
    }
    return P[P.length - 1][1];
  }

  // Рассчитанный путь: точки через равные промежутки, между ними — кубическая кривая
  class Path {
    constructor(dt, pts, dur) {
      this.dt = dt; this.dur = dur; this.n = pts.length / 3; this.p = Float64Array.from(pts);
      const v = (this.v = new Float64Array(pts.length)), n = this.n;
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
        v[i * 3 + k] = (pts[b * 3 + k] - pts[a * 3 + k]) / ((b - a) * dt);
      }
    }
    pos(sec, out) {
      const f = Math.max(0, Math.min(this.dur, sec)) / this.dt, i = Math.min(this.n - 2, Math.floor(f)), u = f - i, u2 = u * u, u3 = u2 * u;
      const a = 2 * u3 - 3 * u2 + 1, b = (u3 - 2 * u2 + u) * this.dt, c = 3 * u2 - 2 * u3, d = (u3 - u2) * this.dt, P = this.p, V = this.v, q = i * 3;
      return out.set(a * P[q] + b * V[q] + c * P[q + 3] + d * V[q + 3], a * P[q + 1] + b * V[q + 1] + c * P[q + 4] + d * V[q + 4], a * P[q + 2] + b * V[q + 2] + c * P[q + 5] + d * V[q + 5]);
    }
    vel(sec, out) {
      const f = Math.max(0, Math.min(this.dur, sec)) / this.dt, i = Math.min(this.n - 2, Math.floor(f)), u = f - i, V = this.v, q = i * 3;
      return out.set(V[q] + (V[q + 3] - V[q]) * u, V[q + 1] + (V[q + 4] - V[q + 1]) * u, V[q + 2] + (V[q + 5] - V[q + 2]) * u);
    }
  }

  // Поперечный рисунок лент: мягкие края; у самого корпуса лента не гаснет, как у общих текстур следа боеголовки
  function ribbonTex(edge, tail, head) {
    const w = 256, h = 64, c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d'), img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const d = Math.abs((y + 0.5) / h - 0.5) * 2, u = x / (w - 1);
      const a = Math.exp(-d * d * edge) * (1 - d * d) * Math.pow(u, tail) * (u > 1 - head ? Math.sin(((1 - u) / head) * Math.PI * 0.5) : 1);
      img.data.set([255, 255, 255, Math.round(255 * a)], (y * w + x) * 4);
    }
    g.putImageData(img, 0, 0);
    return new THREE.CanvasTexture(c);
  }

  // ---------- Обугленный и раскалённый металл ----------
  // aStage — точка корпуса в осях ступени: по ней ложатся копоть и жар, по ней же режутся куски
  // aTex — место на родной окраске ступени (u, v, есть ли она здесь); есть только у обломков
  const BURN_VERT_HEAD = 'attribute vec3 aStage;\nvarying vec3 vStage;\n#ifdef STAGE_WRECK\nattribute vec3 aTex;\nvarying vec3 vTex;\n#endif\n';
  const BURN_FRAG_HEAD = `
    varying vec3 vStage;
    #ifdef STAGE_WRECK
    varying vec3 vTex;
    uniform sampler2D uPaint;
    uniform vec4 uTorn, uFin; // какие из 4 крыльев сорваны; uFin: угол первого, верх крыла по оси, радиус отрыва у самого крыла, —
    uniform vec4 uWreck; // лежит на земле 0…1, конец удара по оси, случайный сдвиг дыр и царапин, сколько копоти на лежащей
    #endif
    float sBare = 0.0;
    uniform float uHeat, uChar, uEmber, uRad, uSunY, uSeed, uPlain; // uPlain: 1 — ступень перехватчика, её окраска гладкая, без нарисованных швов и потёртостей
    uniform vec2 uEnds;   // концы корпуса по оси
    uniform vec4 uCut;    // какой кусок виден: от, до, рваность, —
    uniform vec3 uFlow;   // откуда набегает воздух, в осях камеры
    float sHash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.1, 0.17, 0.13)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float sNoise(vec3 x) {
      vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(sHash(i), sHash(i + vec3(1,0,0)), f.x), mix(sHash(i + vec3(0,1,0)), sHash(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(sHash(i + vec3(0,0,1)), sHash(i + vec3(1,0,1)), f.x), mix(sHash(i + vec3(0,1,1)), sHash(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    float sFbm(vec3 p) { return 0.55 * sNoise(p) + 0.29 * sNoise(p * 2.3 + 7.1) + 0.16 * sNoise(p * 5.1 + 3.7); }
    vec3 sGlow(float t) { // умеренное свечение: тёмно-оранжевый, у самых горячих кромок жёлто-оранжевый
      vec3 c = mix(vec3(0.0), vec3(0.13, 0.030, 0.004), smoothstep(0.06, 0.34, t));
      c = mix(c, vec3(0.38, 0.120, 0.016), smoothstep(0.30, 0.64, t));
      return mix(c, vec3(0.54, 0.250, 0.055), smoothstep(0.64, 1.05, t));
    }
    float sEdge() { // торцы и кромки стабилизаторов
      float r = length(vStage.xy);
      float ends = max(1.0 - smoothstep(0.0, 0.20, vStage.z - uEnds.x), 1.0 - smoothstep(0.0, 0.16, uEnds.y - vStage.z));
      return max(ends, smoothstep(uRad * 1.12, uRad * 1.75, r));
    }
  `;
  const BURN_COLOR = `
    float sN = sFbm(vStage * vec3(7.0, 7.0, 3.2));
    float sTear = 0.0;
    #ifdef STAGE_WRECK
    if (uFin.w > 0.0) { // листы обшивки вырваны взрывом: рваные дыры
      float h = sFbm(vec3(normalize(vStage.xy + 1e-5) * 1.7, vStage.z * 2.6) + uWreck.z) + (sNoise(vStage * 26.0) - 0.5) * 0.09 - (1.0 - uFin.w);
      if (h > 0.0) discard;
      sTear = 1.0 - smoothstep(0.0, 0.07, -h);
    }
    {
      float r = length(vStage.xy), jag = (sNoise(vec3(vStage.z * 17.0, uWreck.z, 1.0)) - 0.5) * 0.30 + (sNoise(vec3(vStage.z * 47.0, uWreck.z, 4.0)) - 0.5) * 0.12;
      if (uFin.z > 0.0) { float d = r - uRad * (1.16 + jag); if (d < 0.0) discard; sTear = 1.0 - smoothstep(0.0, 0.05, d); }
      else if (vStage.z < uFin.y && r > uRad * 1.03) { // на корпусе от сорванного крыла остаётся рваный корень
        float q = floor(mod((atan(vStage.y, vStage.x) - uFin.x) / 1.5707963 + 0.5, 4.0));
        float torn = q < 0.5 ? uTorn.x : q < 1.5 ? uTorn.y : q < 2.5 ? uTorn.z : uTorn.w;
        if (torn > 0.5) { float d = uRad * (1.16 + jag) - r; if (d < 0.0) discard; sTear = 1.0 - smoothstep(0.0, 0.04, d); }
      }
    }
    #endif
    float sJag = (sNoise(vec3(vStage.xy * 11.0, uCut.x * 5.0)) - 0.5) * uCut.z + (sNoise(vec3(vStage.xy * 31.0, 2.0)) - 0.5) * uCut.z * 0.45;
    if (vStage.z + sJag < uCut.x || vStage.z + sJag > uCut.y) discard;
    float sCut = uCut.z * (1.0 - smoothstep(0.0, 0.22, min(vStage.z + sJag - uCut.x, uCut.y - vStage.z - sJag)));
    float sEd = sEdge();
    float sFine = sNoise(vStage * vec3(38.0, 38.0, 13.0));
    float sLie = 0.0, sHit = 99.0, sMax = 1.0; // лежит ли на земле и где конец удара
    #ifdef STAGE_WRECK
    if (vTex.z > 0.5) diffuseColor.rgb *= texture2D(uPaint, vTex.xy).rgb;
    sLie = uWreck.x; sMax = uWreck.w; sHit = abs(vStage.z - uWreck.y);
    #endif
    // Обгоревшая ступень одинакова в полёте и на земле: родная краска, швы и надписи видны, копоть лежит пятнами и разводами —
    // гуще у сопла, кромок и разлома. Нагрев (uChar) проявляет её постепенно
    float sGrow = max(uChar, sLie * sMax), sAge = smoothstep(0.0, 0.8, sGrow);
    vec3 sP = vStage + uSeed;
    float sAlong = vStage.z - uEnds.x, sBlot = sFbm(sP * vec3(4.2, 4.2, 1.5)), sRun = sFbm(sP * vec3(15.0, 15.0, 1.1) + 5.0);
    float sFromCut = min(vStage.z + sJag - uCut.x, uCut.y - vStage.z - sJag);
    float sNear = max(max(1.0 - smoothstep(0.05, 0.75 + 1.8 * (1.0 - sGrow), sAlong), 0.8 * sTear), max(uCut.z * 4.0 * (1.0 - smoothstep(0.0, 0.55, sFromCut)), 0.75 * (1.0 - smoothstep(0.0, 0.3, sHit)))); // у подгоревшей копоть тянется от сопла вверх
    float sDirt = smoothstep(0.34, 0.86, sNear * 0.62 + (sBlot - 0.5) * 1.25 + (sRun - 0.5) * (0.85 - 0.6 * uPlain) + 0.35 - 0.2 * (1.0 - sGrow)) * (0.8 + 0.2 * sFine);
    float sSoot = mix(clamp(sCut, 0.0, 1.0) * step(0.001, uChar), min(sDirt, 0.93 - 0.35 * uPlain), sAge);
    #ifdef STAGE_WRECK
    // Царапины до металла: тонкие, вдоль и наискось
    float sScr = smoothstep(0.735, 0.80, sNoise(vec3(atan(vStage.y, vStage.x) * 26.0 + vStage.z * 3.0, vStage.z * 2.3, uWreck.z))) + smoothstep(0.76, 0.82, sNoise(vec3(vStage.z * 34.0 + vStage.x * 20.0, vStage.y * 5.0, uWreck.z + 9.0)));
    sBare = clamp(sScr * smoothstep(0.42, 0.62, sFbm(sP * 3.1 + 2.0)) + step(0.55, sTear), 0.0, 1.0) * (1.0 - 0.75 * sSoot) * uWreck.x;
    #endif
    vec3 sPaint = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), 0.34) * vec3(0.50, 0.52, 0.52) * (0.84 + 0.32 * sFine); // выгоревшая и пыльная, примерно на 30% темнее
    sPaint = mix(sPaint, sPaint * vec3(0.80, 0.66, 0.52), 0.55 * smoothstep(0.12, 0.45, sDirt) * (1.0 - smoothstep(0.45, 0.8, sDirt))); // побуревшая кайма вокруг пятен
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(sPaint, vec3(0.33, 0.33, 0.32), sBare), sAge);
    float sMatte = uPlain * min(1.0, sAge * 1.25);
    if (sMatte > 0.001) { // гладкая краска выгорает: тёмно-коричневая «Хец-3» светлеет до пепельно-бронзовой, появляются потёки, пузыри и пятна голого металла
      float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)), mott = sFbm(sP * vec3(4.5, 4.5, 4.0) + 21.0), grit = sNoise(sP * vec3(64.0, 64.0, 40.0));
      vec3 ash = mix(vec3(0.285, 0.255, 0.225), vec3(0.42, 0.39, 0.35), smoothstep(0.3, 0.72, mott)) * (0.82 + 0.36 * grit);
      diffuseColor.rgb = mix(diffuseColor.rgb, ash, sMatte * (1.0 - smoothstep(0.12, 0.30, lum)));
      diffuseColor.rgb *= mix(1.0, (0.84 + 0.32 * mott) * (0.92 + 0.16 * grit), sMatte);
      float worn = smoothstep(0.60, 0.72, sFbm(sP * vec3(4.0, 4.0, 3.6) + 41.0)) * smoothstep(0.35, 0.6, grit + 0.25 * mott);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.255, 0.235) * (0.8 + 0.4 * sFine), 0.6 * worn * sMatte);
    }
    vec3 sBurnt = mix(vec3(0.050, 0.045, 0.042), vec3(0.17, 0.150, 0.135), sN * sN * 1.5) * (0.65 + 0.7 * sFine);
    sBurnt = mix(sBurnt, vec3(0.30, 0.28, 0.265), smoothstep(0.62, 0.84, sFbm(vStage * vec3(4.0, 4.0, 9.0) + 11.0)) * 0.55); // пепельно-серые потёки окалины
    diffuseColor.rgb = mix(diffuseColor.rgb, sBurnt, sSoot);
    diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.12, 0.7, uHeat); // раскалённый металл виден своим светом, а не краской на солнце
    if (!gl_FrontFacing) diffuseColor.rgb *= 0.3;
  `;
  const BURN_EMIT = `
    totalEmissiveRadiance *= 1.0 - sSoot;
    if (uHeat > 0.01) {
      float wind = max(dot(normalize(normal), uFlow), 0.0);
      totalEmissiveRadiance += vec3(1.0, 0.52, 0.22) * uHeat * (0.15 * wind * wind + 0.03 * sEd * sN);
    }
    if (uHeat > 0.01) { // плазма рядом с корпусом подсвечивает его тёплым светом
      float lit = 0.35 + 0.65 * max(dot(normalize(normal), uFlow), 0.0);
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.34) * uHeat * 1.3 * lit;
    }
    float sNight = 1.0 - smoothstep(-0.14, 0.06, uSunY);
    if (uHeat > 0.01 && sNight > 0.0) { // в темноте видно, что сам металл раскалён: тёмно-красный, с наветренной стороны оранжевый
      float hot = uHeat * (0.45 + 0.75 * max(dot(normalize(normal), uFlow), 0.0)) * (0.75 + 0.5 * sN);
      totalEmissiveRadiance += mix(vec3(0.55, 0.06, 0.01), vec3(1.0, 0.40, 0.10), smoothstep(0.1, 0.75, hot)) * smoothstep(0.04, 0.70, hot) * 0.85 * sNight;
    }
    float sFill = (0.12 + 0.06 * uPlain) * sAge; // рассеянный свет неба в тени
    totalEmissiveRadiance += diffuseColor.rgb * sFill * smoothstep(-0.12, 0.2, uSunY);
    if (uEmber > 0.004) { // тление на кромках обломка
      #ifndef STAGE_WRECK
      sEd = 1.0 - smoothstep(0.0, 0.22, vStage.z - uEnds.x); // в полёте тлеет только сопло
      #endif
      float e = max(sEd * 0.7, sCut * 1.4) * smoothstep(0.42, 0.75, sFbm(vStage * 9.0 + 3.0));
      #ifndef STAGE_WRECK
      e = sEd * (1.0 - 0.78 * smoothstep(0.25, 0.9, length(vStage.xy) / uRad)) * (0.4 + 0.6 * sN); // жар в глубине сопла, край почти тёмный
      #endif
      totalEmissiveRadiance += sGlow(0.95 * uEmber * e + 0.16 * uEmber * step(0.15, e)) * 2.6;
    }
  `;
  function burnify(mat, u) {
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = BURN_VERT_HEAD + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vStage = aStage;\n#ifdef STAGE_WRECK\n vTex = aTex;\n#endif');
      s.fragmentShader = s.fragmentShader
        .replace('void main() {', BURN_FRAG_HEAD + '\nvoid main() {')
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + BURN_COLOR)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, mix(mix(0.58, 0.95, sSoot), 0.36, sBare), sAge);\n roughnessFactor = mix(roughnessFactor, 0.72, 0.75 * uPlain * sAge);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = mix(metalnessFactor, mix(mix(0.3, 0.05, sSoot), 0.55, sBare), sAge);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + BURN_EMIT);
    };
    if (u.uPaint) mat.defines = Object.assign(mat.defines || {}, { STAGE_WRECK: 1 });
    mat.customProgramCacheKey = () => (u.uPaint ? 'stage-wreck-5' : 'stage-burn-7');
    mat.needsUpdate = true;
  }
  const SUN = { value: 1 }; // высота Солнца, общая для всех кусков
  const burnUniforms = (info) => ({
    uSunY: SUN, uSeed: { value: 0 }, uPlain: { value: info.plain ? 1 : 0 }, uHeat: { value: 0 }, uChar: { value: 0 }, uEmber: { value: 0 }, uRad: { value: info.rad }, uEnds: { value: new THREE.Vector2(info.z0, info.z1) },
    uCut: { value: new THREE.Vector4(-99, 99, 0, 0) }, uFlow: { value: new THREE.Vector3(0, 1, 0) }
  });

  class StageFall {
    constructor(manager) {
      this.m = manager;
      this.e = manager.e;
      this.info = {};      // размеры и геометрия ступени каждого типа
      this.frags = [];     // куски перехваченной ступени в воздухе
      this.wrecks = [];
      this.shards = [];    // мелкие листы обшивки перехваченной ступени
      this.tails = [];     // дым, который ещё висит после падения
      this.ribbons = [];
      this.landed = [];    // места падений для камеры
      this.clock = 0;
      this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._d = new THREE.Vector3(); this._v = new THREE.Vector3(); this._n = new THREE.Vector3(); this._o = new THREE.Vector3(); this._org = new THREE.Vector3(); this._q = new THREE.Quaternion();
      this.smokeTex = ribbonTex(2.6, 0.75, 0.012);
      this.plasmaTex = ribbonTex(4.2, 1.7, 0.05);
      this._mat = new THREE.Matrix4(); this._col = new THREE.Color();
      this.pts = Array.from({ length: 72 }, () => new THREE.Vector3());
    }

    // ---------- Путь ----------
    _makePath(threat, b) {
      const e = this.e, m = this.m, km = KM(), dt = CFG.sampleSec, U = km / 1000;
      const p = m._makePath(threat), pts = [b.pos.x, b.pos.y, b.pos.z];
      const base = b.pos.clone(), off = new THREE.Vector3(), cur = b.pos.clone(), prev = b.pos.clone();
      let peak = b.pos.y, from = 0; // from — точка, с которой ступень падает сама
      for (let i = 0; i < 8000; i++) {
        prev.copy(cur);
        for (let k = 0; k < 5; k++) { p.elapsedSim += dt / 5; p.t += (m._pathRate(p, base) * dt) / 5; base.copy(e._threatPosAt(p, Math.min(1, p.t))); }
        off.addScaledVector(b.rel, dt);
        cur.copy(base).add(off);
        pts.push(cur.x, cur.y, cur.z);
        peak = Math.max(peak, cur.y);
        if (cur.y < prev.y && !from && cur.y / km < Math.min(CFG.freeFallKm[0], (peak / km) * 0.97)) from = pts.length / 3 - 1;
        if ((cur.y < prev.y && cur.y / km < CFG.freeFallKm[1]) || p.t >= 0.99) break;
      }
      const v0 = new THREE.Vector3(), start = new THREE.Vector3();
      let at = from;
      const yaw = (rnd(-1, 1) * CFG.yawDeg * Math.PI) / 180, tx = threat.target.x, tz = threat.target.z;
      const total = Math.hypot(tx - threat.origin.x, tz - threat.origin.z) / km;
      const dx = (tx - threat.origin.x) / (total * km), dz = (tz - threat.origin.z) / (total * km);
      const fall = (shift, out) => {
        start.fromArray(pts, at * 3);
        v0.fromArray(pts, at * 3 - 3).sub(start).divideScalar(-dt);
        const x = start.clone(), v = v0.clone(), h = 0.05;
        let t = 0, n = 0;
        const px = this._a.copy(x);
        for (; t < 900; ) {
          const alt = x.y / km, turn = (yaw * h) / 60 * ss(70, 45, alt) * ss(12, 20, alt) * 1.4; // уводит в сторону, пока держится скорость
          const cs = Math.cos(turn), sn = Math.sin(turn), vx = v.x * cs - v.z * sn;
          v.z = v.x * sn + v.z * cs; v.x = vx;
          v.y -= 9.81 * U * h;
          const s = v.length(), cap = capAt(alt, shift) * U;
          if (s > cap) v.multiplyScalar((cap + (s - cap) * Math.exp(-2.2 * h * Math.min(1, t / 7))) / s);
          px.copy(x);
          x.addScaledVector(v, h);
          t += h; n++;
          if (out && n % 5 === 0) out.push(x.x, x.y, x.z);
          if (x.y < 1.2 * km) {
            const g = e.getTerrainY(x.x, x.z) + TILE_LIFT;
            if (x.y <= g) {
              const g0 = e.getTerrainY(px.x, px.z) + TILE_LIFT, k = clamp01((px.y - g0) / Math.max(1e-9, px.y - g0 - (x.y - g)));
              if (out) { // хвост кривой за точкой удара, чтобы последний отрезок не загибался
                const T = t - h + k * h;
                while (n % 5) { x.addScaledVector(v, h); n++; if (n % 5 === 0) out.push(x.x, x.y, x.z); }
                for (let i = 0; i < 2; i++) { x.addScaledVector(v, dt); out.push(x.x, x.y, x.z); }
                return T;
              }
              x.lerpVectors(px, x, k);
              break;
            }
          }
        }
        return ((tx - x.x) * dx + (tz - x.z) * dz) / km; // недолёт, км
      };
      const want = Math.min(rnd(...CFG.undershootKm), total * 0.25);
      let lo = CFG.shiftKm[0], hi = CFG.shiftKm[1];
      for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (fall(mid, null) < want) lo = mid; else hi = mid; }
      let shift = (lo + hi) / 2;
      if (fall(shift, null) > want + 4) { // даже позднее торможение не спасает: ступень дольше держится дуги
        shift = -2;
        let a = from, c = pts.length / 3 - 1;
        while (c - a > 1) { at = (a + c) >> 1; if (fall(shift, null) > want) a = at; else c = at; }
        at = c;
      }
      const own = pts.slice(0, (at + 1) * 3), T = fall(shift, own);
      const path = new Path(dt, own, at * dt + T);
      path.entrySec = at * dt;
      path.shift = shift;
      path.yaw = yaw;
      path.end = path.pos(path.dur, new THREE.Vector3());
      path.undershootKm = ((tx - path.end.x) * dx + (tz - path.end.z) * dz) / km;
      return path;
    }

    // Ступень перехватчика: та же механика, но готовой дуги нет — путь считается от скорости отделения, силы тяжести и сопротивления
    // кувыркающейся пустой трубы. Недолёта и стрельбы по ней нет: ПВО по своим ступеням не работает
    _freePath(b) {
      const e = this.e, km = KM(), U = km / 1000, P = b.part, dt = CFG.sampleSec, x = b.pos.clone(), v = b.vel.clone(), pts = [x.x, x.y, x.z];
      const age0 = b.age0 || 0;
      let t = 0, T = 0, tumble = 0;
      while (t < 6000 && !T) {
        const alt = x.y / km, n = alt > 110 ? 1 : 5, h = dt / n; // в пустоте достаточно крупного шага
        for (let k = 0; k < n; k++) {
          const px = this._a.copy(x), ms = v.length() / U, rho = this.m._rho(x.y / km);
          // Стабилизированная оперением 1-я ступень на сверхзвуковом подъёме держит обтекаемое положение (beta),
          // а в хаотичное кувыркание боком (loose) переходит по мере замедления / после апогея
          const wantTumble = P.loose ? ((v.y < 0 || ms < 550) ? 1 : 0.15 * ss(1200, 550, ms)) : 0;
          tumble += (wantTumble - tumble) * (1 - Math.exp(-h * 0.45));
          const beta = P.beta + ((P.loose || P.beta) - P.beta) * tumble;
          v.multiplyScalar(1 / (1 + (0.5 * rho * ms * h) / beta));
          x.addScaledVector(v, h); x.y -= 0.5 * 9.81 * U * h * h;
          v.y -= 9.81 * U * h;
          t += h;
          if (T || x.y > 9 * km) continue;
          const g = e.getTerrainY(x.x, x.z) + TILE_LIFT;
          if (x.y > g) continue;
          const g0 = e.getTerrainY(px.x, px.z) + TILE_LIFT;
          T = Math.max(h, t - h + h * clamp01((px.y - g0) / Math.max(1e-9, px.y - g0 - (x.y - g)))); // дальше ещё пара точек, чтобы кривая у земли не загибалась
        }
        pts.push(x.x, x.y, x.z);
      }
      for (let i = 0; i < 2; i++) { x.addScaledVector(v, dt); pts.push(x.x, x.y, x.z); }
      const path = new Path(dt, pts, T || t);
      path.v[0] = b.vel.x; path.v[1] = b.vel.y; path.v[2] = b.vel.z; // в первой точке — точная скорость отделения
      path.end = path.pos(path.dur, new THREE.Vector3());
      return path;
    }
    startFree(ic, b) {
      const info = this.info[b.kind], path = this._freePath(b);
      const f = (b.fall = {
        own: true, path, dot: this.makeDot(ic.dot, b.pos), cocoon: null, near: 0, sec: 0, seen: 0, plasma: 0, char: 0, shed: 0, spark: 0, phase: rnd(0, 50), seed: rnd(0, 40), w: new THREE.Vector3(), wild: 0,
        size: Math.min(1, ((info.z1 - info.z0) * b.scale * 4000) / 6), alive: true, id: b.id, loud: 0 // size — во сколько раз ступень меньше, чем у «Гадр»
      });
      f.tgt = { id: b.id, isStage: true, body: b, alive: true, t: 0, elapsedSim: 0, currentPos: b.pos.clone(), currentAltKm: b.pos.y / KM(), currentSpeedKmS: b.vel.length() / KM(), path };
      this._aim(f);
      const s = b.m.burn;
      s.uHeat.value = s.uChar.value = s.uEmber.value = 0;
      s.uCut.value.set(-99, 99, 0, 0);
    }
    _aim(f) {
      const p = f.path.end;
      f.zone = this._zone(p);
      f.place = this._place(p);
    }
    // Струя следующей ступени толкнула пустую: путь считается заново от этого места
    rebase(b) {
      const f = b.fall;
      b.age0 = (b.age0 || 0) + f.sec;
      f.path = f.tgt.path = this._freePath(b);
      f.sec = f.seen = f.tgt.elapsedSim = f.tgt.t = 0;
      this._aim(f);
    }
    // Начало осей модели: у ступени перехватчика b.pos — её середина, у баллистической — точка ракеты
    _origin(b, out) {
      return b.free ? out.copy(b.pos).sub(this._o.set(0, 0, b.pivot).applyQuaternion(b.m.mesh.quaternion)) : out.copy(b.pos);
    }

    start(threat, b) {
      const e = this.e, path = this._makePath(threat, b), U = KM();
      const dot = this.makeDot(threat.dot, b.pos);
      b.color = '#B5BDC4';
      const vol = e.uavExplosion && e.uavExplosion.vol, cocoon = window.StagePlasma && vol && e.renderer.capabilities.isWebGL2 ? new window.StagePlasma(e.simGroup, vol) : null;
      const zone = this._zone(path.end);
      const f = (b.fall = {
        path, dot, cocoon, near: 0, sec: 0, seen: 0, plasma: 0, char: 0, shed: 0, spark: 0, phase: rnd(0, 50), seed: rnd(0, 40), w: new THREE.Vector3(), zone,
        place: this._place(path.end), alive: true, id: b.id, told: false, nextCheck: 0
      });
      // Для перехватчиков ступень — обычная цель с известной траекторией. В список угроз она не входит
      b.tgt = f.tgt = {
        id: b.id, isStage: true, body: b, label: b.label, modelType: 'stage', isCruise: false, alive: true, t: 0, elapsedSim: 0, boostSec: 0, durationSec: path.dur,
        path, currentPos: b.pos.clone(), currentSpeedKmS: 0, maxSpeedKmS: 4.4, peakY: 15 * U, color: b.color, colorHex: CFG.dotColor, pts: [b.pos.clone()],
        origin: { x: threat.origin.x, y: threat.origin.y, z: threat.origin.z }, target: { x: path.end.x, y: path.end.y, z: path.end.z },
        impactArea: f.place, interceptorLaunched: false, assignedSystem: null, interceptT: 1, liquidPlume: null
      };
      const s = b.m.burn;
      s.uHeat.value = s.uChar.value = s.uEmber.value = 0;
      s.uCut.value.set(-99, 99, 0, 0);
    }

    // Светло-серая точка ступени: одна для ракет и для перехватчиков
    makeDot(src, pos) {
      const dot = new THREE.Points(new THREE.BufferGeometry(), src.material.clone());
      dot.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      dot.material.color.setHex(CFG.dotColor);
      dot.material.opacity = CFG.dotOpacity;
      dot.material.size = src.material.size * CFG.dotSize;
      dot.renderOrder = 21.9; // белая точка боеголовки рисуется поверх
      dot.frustumCulled = false;
      dot.visible = false;
      dot.position.copy(pos);
      this.e.simGroup.add(dot);
      return dot;
    }

    // Название места для журнала. Общий определитель называет город и за 10–14 км от него, а ступень там падает в поле:
    // за чертой города пишем расстояние до него
    _place(p) {
      const zone = this._zone(p);
      if (zone) return zone;
      const ll = window.xzToLatLon(p.x, p.z), name = this.e._guessLocationName(ll.lat, ll.lon);
      const c = CITIES.find((q) => q[0] === name) || TOWNS.find((q) => q[0] === name);
      const km = c ? Math.hypot((ll.lat - c[1]) * 111, (ll.lon - c[2]) * 111 * Math.cos((ll.lat * Math.PI) / 180)) : 0;
      return c && km > c[3] ? `${Math.round(km)} км от города ${name}` : name;
    }

    // Защищаемая зона (город, поселение, военная база ЦАХАЛ) или батарея в точке падения; null — открытая местность
    _zone(p) {
      if (this.e && typeof this.e.resolveDefenseZoneAt === 'function') {
        const dz = this.e.resolveDefenseZoneAt(p.x, p.z);
        if (dz) return dz.name || dz.nameHe || dz.id;
      }
      const U = KM();
      for (const s of this.e.systems) {
        const q = s.launcherPos || s.centerXZ;
        if (q && this.e.visibleLayers[s.id] && Math.hypot(q.x - p.x, q.z - p.z) / U < 1.5) return `батарея ${s.name}`;
      }
      return null;
    }

    // ---------- Физика: вызывается в каждом подшаге вместе с целями и перехватчиками ----------
    physStep(dt) {
      if (!(dt > 0)) return;
      for (const b of this.m.boosters) {
        const f = b.fall;
        if (!f || !f.alive) continue;
        const g = f.tgt;
        f.sec += dt;
        g.elapsedSim = f.sec;
        g.t = Math.min(1, f.sec / f.path.dur);
        f.path.pos(f.sec, g.currentPos);
        f.path.vel(f.sec, b.vel);
        g.currentSpeedKmS = b.vel.length() / KM();
        g.currentAltKm = g.currentPos.y / KM();
        if (g.t >= 1 || (g.currentAltKm < 3 && b.vel.y < 0 && g.currentPos.y <= this.e.getTerrainY(g.currentPos.x, g.currentPos.z))) { f.alive = false; f.hit = true; continue; }
        if (!f.own && f.sec >= f.nextCheck && b.vel.y < 0 && g.currentAltKm < 60) { f.nextCheck = f.sec + 0.5; this._bmc(b); }
      }
    }

    // Прогноз точки падения по нынешним высоте и скорости: то же торможение кувыркающейся трубы, а не формула обтекаемой боеголовки.
    // Пока ступень идёт по дуге в разреженном воздухе, берётся расчёт, сделанный при отделении: сопротивление в нём то же
    _forecast(b) {
      const e = this.e, f = b.fall, U = KM(), out = this._pip || (this._pip = new THREE.Vector3());
      if (f.sec < f.path.entrySec || f.tgt.currentAltKm > 32) return out.copy(f.path.end);
      const x = this._a.copy(f.tgt.currentPos), v = this._b.copy(b.vel), h = 0.1;
      for (let t = 0; t < 400; t += h) {
        const alt = x.y / U, turn = (f.path.yaw * h) / 60 * ss(70, 45, alt) * ss(12, 20, alt) * 1.4, cs = Math.cos(turn), sn = Math.sin(turn), vx = v.x * cs - v.z * sn;
        v.z = v.x * sn + v.z * cs; v.x = vx;
        v.y -= 9.81 * (U / 1000) * h;
        const s = v.length(), cap = (capAt(alt, f.path.shift) * U) / 1000;
        if (s > cap) v.multiplyScalar((cap + (s - cap) * Math.exp(-2.2 * h)) / s);
        x.addScaledVector(v, h);
        if (x.y < 1.2 * U && x.y <= e.getTerrainY(x.x, x.z) + TILE_LIFT) break;
      }
      return out.copy(x);
    }

    // Решение ПВО: стрелять ли по ступени
    _bmc(b) {
      const e = this.e, f = b.fall, g = f.tgt, U = KM();
      const pip = this._forecast(b), was = f.zone;
      f.pip = (f.pip || new THREE.Vector3()).copy(pip);
      f.zone = this._zone(f.pip);
      if (f.zone !== was) {
        f.place = g.impactArea = this._place(f.pip);
        if (f.zone) f.told = false; // прогноз вошёл в защищаемую зону: сразу целеуказание
      }
      const cover = (s, km) => { const q = s.launcherPos || s.centerXZ; return Math.hypot(q.x - f.pip.x, q.z - f.pip.z) / U < km; };
      const type = (s) => s.typeId || s.id;
      const dz = e.resolveDefenseZoneAt ? e.resolveDefenseZoneAt(f.pip.x, f.pip.z) : null;
      const allowDs = !dz || dz.preset !== 'blue';
      const live = e.systems.filter((s) => e.visibleLayers[s.id] && ((type(s) === 'iron-dome' && cover(s, 70)) || (allowDs && type(s) === 'davids-sling' && cover(s, 200))));
      if (!f.told) {
        f.told = true;
        if (!live.length) return;
        const at = `Точка падения: ${f.place}`;
        if (f.zone) e._log(`СТУПЕНЬ НА СОПРОВОЖДЕНИИ [${b.label}]`, `${at} · защищаемая зона, пуск разрешён`, '#fbbf24');
        else e._log(`СТУПЕНЬ ПРОПУЩЕНА [${b.label}]`, `${at} · открытая местность, ракеты сбережены`, '#94a3b8');
      }
      if (!f.zone || g.interceptorLaunched || (g.missCount || 0) > 1 || g.noReengage || // после промаха — ещё один пуск, если хватает высоты
         !live.length) return;
      if (g.currentAltKm > 45) return;
      // Боеголовки и другие угрозы всегда впереди: батарея, которая ждёт пуска по ним, ступенью не занимается
      const wanted = new Set();
      for (const t of e.threats) if (t.alive && t.assignedSystem && !t.interceptorLaunched && !t.openArea && (e._estimateTimeToGround(t) || 0) < 90) wanted.add(t.assignedSystem.id);
      const enemy = e.threats.some((t) => t.alive && !t.openArea);
      const load = (s) => e.interceptors.reduce((n, i) => n + (i.alive && i.system === s ? 1 : 0), 0);
      const ready = (s) => !wanted.has(s.id) && !(Number.isFinite(s.ammoRemaining) && s.ammoRemaining <= (enemy ? CFG.reserveAmmo : 0)) && load(s) < CFG.domeBusy;
      const solve = (s) => {
        const pos = s.launcherPos || new THREE.Vector3(s.centerXZ.x, 0, s.centerXZ.z), pr = e._getInterceptorProfile(s, g, false);
        const r = e._solveExactIntercept(pos, 0, type(s) === 'davids-sling' ? 'stunner' : pr.boostSec, pr.icSpeedKmS, g);
        return { s, r, alt: r.point.y / U, dist: Math.hypot(r.point.x - pos.x, r.point.z - pos.z) / U };
      };
      const domes = live.filter((s) => type(s) === 'iron-dome' && ready(s)).map(solve).filter((q) => q.dist < 45 && q.r.hitT < 0.985 && q.alt >= CFG.domeAltKm[0]).sort((a, c) => a.dist - c.dist);
      let pick = null;
      if (domes.length) { if (domes[0].alt <= CFG.domeAltKm[1]) pick = domes[0]; } // купол достаёт: ждём, пока встреча опустится в его зону
      else {
        const slings = live.filter((s) => type(s) === 'davids-sling' && ready(s)).map(solve).filter((q) => q.r.hitT < 0.985 && q.alt >= CFG.slingAltKm[0] && q.alt <= CFG.slingAltKm[1]).sort((a, c) => a.dist - c.dist);
        pick = slings[0] || null;
      }
      if (!pick) return;
      g.assignedSystem = pick.s;
      g.interceptT = pick.r.hitT;
      g.interceptorLaunched = true;
      f.shots = (f.shots || 0) + 1;
      f.shotAltKm = g.currentAltKm;
      e._spawnIntercept(g);
    }

    // ---------- Кадр: положение, вращение, жар, искры ----------
    update(simDt) {
      this.clock += simDt;
      let gone = false;
      for (const b of this.m.boosters) {
        const f = b.fall;
        if (!f) continue;
        if (f.alive || f.hit) this._animate(b, f, Math.min(simDt, Math.max(0, f.sec - f.seen) || simDt));
        f.seen = f.sec;
        if (f.hit) this._land(b, f);
        if (!f.alive) { b.dead = gone = true; }
      }
      if (gone) {
        this.m.boosters.forEach((b) => b.dead && this.m._release(b));
        this.m.boosters = this.m.boosters.filter((b) => !b.dead);
      }
      this._stepFrags(simDt);
      this._stepShards(simDt);
      this._stepWrecks(simDt);
      for (const t of this.tails) t.age += simDt;
      this.tails = this.tails.filter((t) => t.age < CFG.smokeSec);
      while (this.landed.length > 8) this.landed.shift();
    }

    _animate(b, f, dt) {
      const m = this.m, km = KM(), alt = f.tgt.currentAltKm || b.pos.y / km;
      b.age += dt;
      b.pos.copy(f.tgt.currentPos);
      const ms = (b.vel.length() / km) * 1000, rho = m._rho(alt), flux = rho * ms * ms * ms, down = b.vel.y < 0;
      // Металл накаливается и образует плазму ТОЛЬКО на гиперзвуковом спуске в атмосфере (Мах 5+ для свечения, Мах 6.5–10+ для плазмы).
      // На подъёме после отделения ступень уходит в более разреженный воздух и тормозит — никакого «мгновенного горения» нет.
      // 1-я ступень «Хец-2» (~0.4–0.5 км/с на спуске) и 1-я ступень «Хец-3» (~1.2–1.5 км/с на спуске) не набирают скорости для плазмы и сгорания;
      // реальная плазма возникает только у 2-й ступени «Хец-3» и ступеней БР («Шахаб-3» / «Гадр»), входящих на 2.5–4 км/с.
      const heatGate = down ? ss(CFG.heatMs[0], CFG.heatMs[1], ms) * ss(15, 27, alt) : 0;
      const want = Math.pow(clamp01(flux / CFG.fluxHeat), 0.6) * heatGate;
      b.heat += (want - b.heat) * (1 - Math.exp(-dt * (want > b.heat ? 0.35 : 0.32 + 0.35 * (1 - ss(14, 24, alt)))));
      const plasmaGate = down ? ss(CFG.plasmaMs[0], CFG.plasmaMs[1], ms) : 0;
      f.plasma += (Math.pow(clamp01(flux / CFG.fluxPlasma), 0.8) * plasmaGate - f.plasma) * (1 - Math.exp(-dt * 2));
      // Копоть появляется только от реального аэродинамического нагрева (или высокоскоростного входа ступени БР)
      f.char = Math.max(f.char, f.own ? clamp01(b.heat * 1.8) : down ? (1 - ss(50, 82, alt)) * ss(1400, 2200, ms) : 0);
      if (b.smokeSec) m._residualSmoke(b, dt);
      if (b.part && b.part.burnSec) this._afterburn(b, f, dt);

      // Вращение: в пустоте медленное и ровное, ниже 60 км — беспорядочное по всем трём осям
      let wild = down ? 1 - ss(CFG.tumbleKm - 14, CFG.tumbleKm + 3, alt) : 0;
      if (f.own) { // раскручивает напор воздуха: и на подъёме, и на спуске, без рывка в верхней точке
        const q = 0.5 * rho * ms * ms;
        wild = f.wild += ((1 - ss(CFG.tumbleKm - 14, CFG.tumbleKm + 3, alt)) * clamp01(q / 900) - f.wild) * (1 - Math.exp(-dt * 0.7));
        f.loud = 0.6 * Math.min(1, Math.sqrt(q / 1500)); // лёгкая и медленная шумит тише
      }
      const calm = wild * (1 - 0.35 * (1 - ss(8, 30, alt))); // у земли воздух плотный, раскрутка слабее
      f.phase += dt * (0.35 + 0.65 * wild);
      const s = f.phase, w = this._a;
      w.set(1.9 * Math.sin(s * 0.83) + 1.0 * Math.sin(s * 2.07 + 1.3), 1.7 * Math.sin(s * 0.71 + 2.1) + 0.9 * Math.sin(s * 1.63 + 4.0), 1.3 * Math.sin(s * 0.57 + 0.7) + 0.8 * Math.sin(s * 1.91 + 2.6));
      f.w.lerp(w, 1 - Math.exp(-dt * 0.8));
      const q = b.m.mesh.quaternion, view = m.spinView || 1;
      if (wild < 1) q.premultiply(this._q.setFromAxisAngle(b.axis, b.spin * dt * view * (1 - wild)));
      const len = f.w.length();
      if (wild > 0 && len > 1e-4) q.multiply(this._q.setFromAxisAngle(this._b.copy(f.w).divideScalar(len), len * calm * dt * view));
      q.normalize();

      if (b.heat > 0.12 && dt > 0) this._shed(b, f, dt);
    }

    // Короткое догорание остатков РДТТ в сопле (~1.5–2 с) после выключения и отделения ступени
    _afterburn(b, f, dt) {
      const left = 1 - b.age / b.part.burnSec;
      f.ember = Math.max(0, left > 0 ? 0.35 + 0.65 * left : (f.ember || 0) - dt / 5); // сопло остывает чуть дольше
      f.fire = left > 0 ? 0.45 * Math.pow(left, 1.4) * (0.72 + 0.28 * Math.sin(b.age * 9.1 + b.wob) * Math.sin(b.age * 23)) : 0;
    }

    // Язык пламени у сопла: мягкие светящиеся пятна, снос по ветру. Живёт в осях ступени, поэтому не отстаёт от неё
    _flame(b, f) {
      const m = b.m, fire = f.fire || 0, n = 10;
      if (!m.flame) {
        m.flame = new THREE.Group();
        for (let i = 0; i < n; i++) {
          const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.e.glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
          s.renderOrder = 22;
          m.flame.add(s);
        }
        m.mesh.add(m.flame);
      }
      m.flame.visible = fire > 0.02;
      if (!m.flame.visible) return;
      const info = this.info[b.kind], R = info.rad, wind = this._v.copy(b.vel).normalize().negate().applyQuaternion(this._q.copy(m.mesh.quaternion).invert());
      wind.z = Math.min(wind.z, 0.25); // внутрь корпуса пламя не затягивает
      wind.multiplyScalar(0.75);
      const L = R * (1.6 + 3.2 * fire), t = b.age * 17;
      m.flame.children.forEach((s, i) => {
        const k = i / (n - 1), w = L * k, wob = 0.16 * R * k;
        s.position.set(wind.x * w * k + wob * Math.sin(t + i * 1.3), wind.y * w * k + wob * Math.sin(t * 0.83 + i * 1.7), info.z0 - 0.02 - w * (1 - 0.35 * k) + wind.z * w * k);
        s.scale.setScalar(R * (2.1 - 1.3 * k) * (0.6 + 0.4 * fire) * (1 + 0.12 * Math.sin(t * 1.7 + i * 2.1)));
        s.material.color.setRGB(1, 0.62 - 0.36 * k, 0.24 - 0.2 * k);
        s.material.opacity = 0.62 * Math.pow(fire, 0.8) * Math.pow(1 - k, 0.8) + 0.02;
      });
    }

    // Искры и мелкие оплавленные куски
    _shed(b, f, dt) {
      const m = this.m, u = KM() / 1000, near = this.e.camera.position.distanceTo(b.pos) < 1.2;
      f.spark += dt * 120 * b.heat * (near ? 1 : 0.15);
      const n = Math.min(14, Math.floor(f.spark));
      f.spark -= Math.floor(f.spark);
      const c = m._c, L = b.scale, long = this._d.set(0, 0, 1).applyQuaternion(b.m.mesh.quaternion), info = this.info[b.kind];
      const org = this._origin(b, this._org);
      const wind = this._v.copy(b.vel).normalize().addScaledVector(long, -this._v.dot(long)); // наветренная сторона поперёк оси
      if (wind.lengthSq() < 1e-4) wind.set(long.y, -long.x, 0.01);
      wind.normalize();
      const side = this._n.crossVectors(long, wind);
      const skin = (out) => { const q = rnd(-1.8, 1.8); return out.copy(org).addScaledVector(long, rnd(info.z0, info.z1) * L).addScaledVector(wind, Math.cos(q) * info.rad * L).addScaledVector(side, Math.sin(q) * info.rad * L); };
      for (let i = 0; i < n; i++) {
        const age = Math.random() * dt, p = skin(this._a).addScaledVector(b.vel, -age); // сорвалась age секунд назад: к этому кадру уже чуть отстала от корпуса
        const v = this._b.copy(b.vel).multiplyScalar(1 - rnd(0.02, 0.12));
        v.x += rnd(-14, 14) * u; v.y += rnd(-14, 14) * u; v.z += rnd(-14, 14) * u;
        const k = Math.random();
        c.setRGB(1, 0.42 + 0.3 * k, 0.1 + 0.16 * k);
        m._emit(p, v, rnd(0.15, 0.7), rnd(0.00007, 0.0002), 0.00004, c.r, c.g, c.b, 0.95 * Math.min(1, b.heat * 1.6), 0, 0.9, age);
      }
      f.shed += dt * 1.7 * b.heat;
      while (f.shed > 1) {
        f.shed -= 1;
        if (m.debris.length > 60) break;
        m.debris.push({
          pos: skin(new THREE.Vector3()), vel: b.vel.clone().add(this._a.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(22 * u)),
          beta: rnd(500, 1600), size: rnd(0.00004, 0.00013), axis: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(),
          spin: rnd(3, 9), ang: 0, age: 0, life: rnd(1.2, 2.8), emit: 0, small: true
        });
      }
    }

    // ---------- Попадание перехватчика ----------
    // Взрывается только сам перехватчик; ступень ломается на 2–4 куска
    onHit(tgt, pos, colorStr, colorHex, systemName, impulse, ic) {
      const e = this.e, b = tgt.body, f = b.fall;
      if (!f || !f.alive) return;
      tgt.alive = f.alive = false;
      tgt.burst = pos;
      if (ic) ic.burst = pos;
      b.pos.copy(tgt.currentPos);
      e._spawnExplosionFX(pos, colorHex, false, 'stage', impulse, tgt, ic);
      // Взрыв рвёт корпус сразу на несколько неравных секций и десятки листов обшивки; крупные секции потом ломаются ещё
      const info = this.info[b.kind], n = 3 + Math.floor(Math.random() * 2), u = KM() / 1000, w = Array.from({ length: n }, () => rnd(0.45, 1.6)), sum = w.reduce((a, c) => a + c, 0), cuts = [info.z0 - 1];
      for (let i = 0, k = 0; i < n - 1; i++) cuts.push(info.z0 + ((info.z1 - info.z0) * (k += w[i])) / sum);
      cuts.push(info.z1 + 1);
      const long = new THREE.Vector3(0, 0, 1).applyQuaternion(b.m.mesh.quaternion), group = { id: b.id, born: this.clock };
      let main = null;
      for (let i = 0; i < n; i++) {
        const q = this._section(b.kind, cuts[i], cuts[i + 1], b.scale, f.char, group, 0);
        q.burn.uSeed.value = f.seed; // пятна копоти те же, что были в полёте
        const away = this._a.set(rnd(-1, 1), rnd(-0.4, 1), rnd(-1, 1)).normalize();
        q.mesh.quaternion.copy(b.m.mesh.quaternion);
        q.pos = b.pos.clone().addScaledVector(long, q.zc * b.scale);
        q.vel = b.vel.clone().multiplyScalar(rnd(0.55, 0.8)).addScaledVector(away, rnd(12, 38) * u).addScaledVector(long, Math.sign(q.zc || 1) * rnd(4, 16) * u);
        if (!main || q.span > main.span) main = q;
        this.frags.push(q);
      }
      main.main = true;
      main.stage = b;
      const small = 85 + Math.floor(Math.random() * 30);
      this._burst(b.pos, long, info.z0 * b.scale, info.z1 * b.scale, info.rad * b.scale, b.vel, small, 1, group);
      const altKm = (pos.y / KM()).toFixed(1);
      e._log(`СТУПЕНЬ РАЗРУШЕНА [${systemName}]`, `${b.label} (${altKm} км) · обломки: ${n + small}`, colorStr);
      e._emitThreats();
    }

    // Секция корпуса в воздухе: рваные дыры в обшивке, большие потом ломаются пополам
    _section(kind, z0, z1, scale, char, group, depth) {
      const q = this._piece(kind, z0, z1, scale, char, 0.8);
      q.burn.uFin.value.w = rnd(0.3, 0.43);
      q.burn.uWreck.value.x = 0.5; // краска местами уцелела
      q.span = q.z1 - q.z0;
      return Object.assign(q, { group, main: false, depth, brk: q.span > 0.6 && depth < 2 ? rnd(0.3, 2.4) * (1 + depth) : 0, vt: rnd(95, 135) * (0.72 + 0.28 * Math.min(1, q.span)), axis: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(), spin: rnd(2.5, 6.5), age: 0, hist: [], gap: 0 });
    }
    _breakUp(q, out) {
      const u = KM() / 1000, cut = q.z0 + q.span * rnd(0.32, 0.68), info = this.info[q.kind], lo = q.z0 <= info.z0 ? info.z0 - 1 : q.z0, hi = q.z1 >= info.z1 ? info.z1 + 1 : q.z1;
      const long = new THREE.Vector3(0, 0, 1).applyQuaternion(q.mesh.quaternion), kids = [[lo, cut], [cut, hi]].map(([a, c], i) => {
        const k = this._section(q.kind, a, c, q.scale, q.burn.uChar.value, q.group, q.depth + 1);
        k.mesh.quaternion.copy(q.mesh.quaternion);
        k.burn.uSeed.value = q.burn.uSeed.value;
        k.burn.uWreck.value.z = q.burn.uWreck.value.z; // дыры остаются на своих местах
        k.burn.uFin.value.w = Math.min(0.47, q.burn.uFin.value.w + 0.03);
        k.pos = q.pos.clone().addScaledVector(long, (k.zc - q.zc) * q.scale);
        k.vel = q.vel.clone().addScaledVector(long, (i ? 1 : -1) * rnd(3, 9) * u).add(this._a.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(5 * u));
        k.age = q.age;
        out.push(k);
        return k;
      });
      if (q.main) { const m = kids[0].span > kids[1].span ? kids[0] : kids[1]; m.main = true; m.stage = q.stage; }
      this._burst(q.pos, long, (q.z0 - q.zc) * q.scale, (q.z1 - q.zc) * q.scale, q.rad * q.scale, q.vel, 14 + Math.floor(Math.random() * 9), 0.3, q.group);
      this._freePiece(q);
      q.dead = q.split = true;
    }

    // ---------- Листы и клочья обшивки ----------
    _shardMeshes() {
      if (this.shardMesh) return this.shardMesh;
      const seeded = (k) => { let s = 71 + k * 977; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.35, roughness: 0.68, side: THREE.DoubleSide, transparent: true, opacity: 1 }); // прозрачный проход, как у карты и неба: иначе они ложатся поверх
      return (this.shardMesh = [0, 1, 2, 3, 4].map((k) => {
        const r = seeded(k), n = 11, P = [0, 0, 0], C = [1, 1, 1], I = [], curl = 0.25 + 0.5 * r(), fold = (r() - 0.5) * 0.9;
        for (const [ring, shade] of [[0.55, 0.95], [1, 0.42]]) for (let i = 0; i < n; i++) {
          const a = (i / n) * 6.283 + r() * 0.3, d = 0.5 * ring * (0.55 + 0.6 * r()), x = Math.cos(a) * d, z = Math.sin(a) * d;
          P.push(x, 0, z); C.push(shade, shade, shade);
        }
        for (let i = 0; i < P.length; i += 3) P[i + 1] = curl * P[i] * P[i] * 1.6 + fold * Math.max(0, P[i + 2]) * 0.8 + (r() - 0.5) * 0.1;
        for (let i = 0; i < n; i++) { const j = (i + 1) % n; I.push(0, 1 + j, 1 + i, 1 + i, 1 + j, 1 + n + i, 1 + j, 1 + n + j, 1 + n + i); }
        let g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
        g.setIndex(I); g = g.toNonIndexed(); g.computeVertexNormals(); // гранёный мятый лист
        const m = new THREE.InstancedMesh(g, mat, SHARDS);
        m.setColorAt(0, new THREE.Color(1, 1, 1));
        m.count = 0; m.visible = false; m.frustumCulled = false; m.renderOrder = 19;
        this.e.scene.add(m);
        return m;
      }));
    }
    _burst(pos, long, a, c, rad, vel, n, power, group) {
      const u = KM() / 1000;
      for (let i = 0; i < n; i++) {
        const size = 0.34 / Math.pow(1 - 0.94 * Math.random(), 0.72), dir = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(), t = Math.random(), dark = rnd(0.55, 1.1); // много мелочи, редкие листы до 2 м
        const col = t < 0.58 ? [0.115 * dark, 0.103 * dark, 0.092 * dark] : t < 0.86 ? [0.36 * dark, 0.335 * dark, 0.2 * dark] : [0.4 * dark, 0.4 * dark, 0.39 * dark];
        this.shards.push({
          k: Math.floor(Math.random() * 5), size, sx: rnd(0.45, 1.1), sz: rnd(0.8, 1.5), col, group, age: 0, down: -1, rest: false,
          pos: pos.clone().addScaledVector(long, rnd(a, c)).addScaledVector(dir, rad), vel: vel.clone().multiplyScalar(rnd(0.5, 0.85)).addScaledVector(dir, (rnd(5, 24) + 34 * Math.random() * Math.random() / Math.sqrt(size)) * (0.35 + 0.65 * power) * u),
          vt: rnd(0.8, 1.2) * (46 + 40 * Math.sqrt(size)), q: new THREE.Quaternion().setFromAxisAngle(dir, rnd(0, 6.283)), axis: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(), spin: rnd(4, 15) / (0.6 + size)
        });
      }
      if (this.shards.length > SHARDS) this.shards.splice(0, this.shards.length - SHARDS);
    }
    _stepShards(dt) {
      if (!this.shards.length || !(dt > 0)) return;
      const km = KM(), u = km / 1000, steps = Math.min(40, Math.ceil(dt / 0.1)), h = dt / steps;
      let gone = false;
      for (const s of this.shards) {
        s.age += dt;
        if (s.rest) { if (s.age - s.down > CFG.wreckLifeSec) gone = s.dead = true; continue; }
        const vt = s.vt * Math.exp(s.pos.y / km / 18);
        for (let k = 0; k < steps; k++) {
          const ms = s.vel.length() / u;
          s.vel.multiplyScalar(1 / (1 + (9.81 * h * ms) / (vt * vt)));
          s.vel.y -= 9.81 * u * h;
          s.pos.addScaledVector(s.vel, h);
        }
        s.q.premultiply(this._q.setFromAxisAngle(s.axis, s.spin * dt));
        if (s.pos.y > 1.2 * km) continue;
        const y = this.e.getTerrainY(s.pos.x, s.pos.z) + TILE_LIFT;
        if (s.pos.y > y) continue;
        if (s.size < 0.55) { gone = s.dead = true; continue; } // мелочь на земле уже не видна
        const g = this._ground(s.pos.x, s.pos.z);
        if ((s.hops = (s.hops || 0) + 1) < 3 && dt < 1) { // лист обшивки отскакивает раз-другой, прежде чем лечь
          s.pos.y = y; s.vel.y = Math.abs(s.vel.y) * rnd(0.13, 0.26); s.vel.x = s.vel.x * 0.45 + rnd(-3, 3) * u; s.vel.z = s.vel.z * 0.45 + rnd(-3, 3) * u; s.spin *= 0.7;
          continue;
        }
        s.pos.y = g.y + 0.04 * s.size * u;
        s.q.setFromUnitVectors(this._a.set(0, 1, 0), this._b.set(-g.sx + rnd(-0.25, 0.25), 1, -g.sz + rnd(-0.25, 0.25)).normalize()).multiply(this._q.setFromAxisAngle(this._a, rnd(0, 6.283)));
        s.rest = true; s.down = s.age;
      }
      if (gone) this.shards = this.shards.filter((s) => !s.dead);
    }
    _drawShards(cam) {
      if (!this.shardMesh && !this.shards.length) return;
      const M = this._shardMeshes(), u = KM() / 1000;
      for (const m of M) m.count = 0;
      for (const s of this.shards) {
        if (cam.distanceTo(s.pos) > 0.6) continue;
        const m = M[s.k], i = m.count++, k = s.size * u * (s.rest ? 1 - ss(CFG.wreckLifeSec - CFG.wreckFadeSec, CFG.wreckLifeSec, s.age - s.down) : 1);
        m.setMatrixAt(i, this._mat.compose(s.pos, s.q, this._v.set(k * s.sx, k, k * s.sz)));
        m.setColorAt(i, this._col.setRGB(s.col[0], s.col[1], s.col[2]));
      }
      for (const m of M) { m.visible = m.count > 0; if (m.visible) m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true; }
    }

    // Шейдеры ступени, обломков и осколков собираются заранее, иначе первый показ и каждое падение дают рывок
    warm() {
      const made = [], extra = [];
      for (const kind of ['ballistic', 'ghadr']) {
        const v = this.e._createVehicleMesh(kind, 0xffffff), ud = v.userData;
        if (!ud.boosterGroup) continue;
        const m = this.m._acquire(kind, ud.boosterGroup, ud.plumeGroup);
        this.e.simGroup.add(m.mesh);
        made.push([kind, m]);
      }
      // Ступени перехватчиков: их развёртка для обломков и шейдеры тоже готовятся заранее
      for (const [type, name, parts] of [['stunner', 'stunnerStages', [['st-1', 'stage1Group', 'stage1Plume']]], ['arrow2', 'arrow2Stages', [['a2-1', 'stage1Group', 'stage1Plume']]],
        ['arrow3', 'arrow3Stages', [['a3-1', 'stage1Group', 'stage1Plume'], ['a3-2', 'stage2Group', 'stage2Plume']]]]) {
        const st = this.e._createVehicleMesh(type, 0xffffff).userData[name];
        if (st && this.e._simFxOn()) for (const [kind, g, p] of parts) { const m = this.m._acquire(kind, st[g], st[p]); this.e.simGroup.add(m.mesh); extra.push(m); }
      }
      this._shardMeshes();
      [20.6, 21, 21.2].forEach((o) => this._plasmaRibbon(o));
      if (made.length && !this.keep) { // этот кусок остаётся навсегда: пока он есть, программа обломка не выгружается
        this.keep = this._piece(made[0][0], -99, 99, 1e-7, 1, 1);
        this.keep.mesh.visible = false;
      }
      for (const [kind] of made) for (let i = 0; i < 3; i++) {
        const p = this._piece(kind, -99, i ? 0 : 99, 1e-7, 1, 1), w = { pieces: [] }, torn = this._breakFins(p);
        p.pos = new THREE.Vector3();
        this._strewFins(p, torn, w);
        [p, ...w.pieces].forEach((q) => this._freePiece(q));
      }
      return () => [...made.map(([, m]) => m), ...extra].forEach((m) => { this.e.simGroup.remove(m.mesh); this.m.pool[m.key].push(m); });
    }

    _stepFrags(dt) {
      if (!this.frags.length || !(dt > 0)) return;
      const km = KM(), u = km / 1000, steps = Math.min(60, Math.ceil(dt / 0.05)), h = dt / steps;
      let gone = false;
      const born = [];
      for (const q of this.frags) {
        if (q.brk && q.age > q.brk) { this._breakUp(q, born); gone = true; continue; }
        for (let k = 0; k < steps && !q.dead; k++) {
          const ms = q.vel.length() / u, vt = q.vt * Math.exp(q.pos.y / km / 18); // выше воздух реже, установившаяся скорость больше
          q.vel.multiplyScalar(Math.max(0.5, 1 - (9.81 * h * ms) / (vt * vt)));
          q.vel.y -= 9.81 * u * h;
          q.pos.addScaledVector(q.vel, h);
          q.age += h; q.gap += h;
          q.mesh.quaternion.premultiply(this._q.setFromAxisAngle(q.axis, q.spin * h));
          if (q.gap >= 0.2) { q.gap = 0; q.hist.push({ x: q.pos.x, y: q.pos.y, z: q.pos.z, age: q.age }); if (q.hist.length > 40) q.hist.shift(); }
          if (q.pos.y < 1.2 * km && q.pos.y <= this.e.getTerrainY(q.pos.x, q.pos.z) + TILE_LIFT) { q.dead = true; gone = true; }
        }
        if (q.dead) this._fragDown(q);
      }
      if (gone) this.frags = this.frags.filter((q) => !q.dead).concat(born);
    }
    _fragDown(q) {
      const g = this._ground(q.pos.x, q.pos.z);
      this._impactFx(q.pos.x, g.y, q.pos.z, q.vel, g, 0.14 + 0.16 * Math.min(1, q.span || 1), 0.16 + 0.16 * Math.min(1, q.span || 1)); // обломок легче: пыли меньше, удар тише
      let w = this.wrecks.find((x) => x.group === q.group);
      if (!w) w = this._newWreck(q.pos, q.group, 0.35);
      const torn = this._breakFins(q);
      const at = q.pos.clone(), was = q.mesh.quaternion.clone(), way = Math.atan2(q.vel.z, q.vel.x) + rnd(-0.6, 0.6), go = rnd(5, 16) / 4000, first = w.pieces.length;
      this._rest(q, at.x + Math.cos(way) * go, at.z + Math.sin(way) * go, 0.5);
      w.pieces.push(q);
      this._strewFins(q, torn, w);
      for (const p of w.pieces.slice(first)) this._toss(p, at, was, rnd(1.6, 4.5), 1 + Math.floor(Math.random() * 3));
    }

    // ---------- Удар о землю ----------
    _ground(x, z) {
      const e = this.e, h = (a, c) => (e.showTerrain3D ? e.getTerrainY(a, c) : 0), s = 0.0022;
      return { y: h(x, z) + TILE_LIFT, sx: (h(x + s, z) - h(x - s, z)) / (2 * s), sz: (h(x, z + s) - h(x, z - s)) / (2 * s), h };
    }
    _impactFx(x, y, z, vel, g, scale, loud) {
      const e = this.e, km = KM();
      if (e.stageImpact) e.stageImpact.spawn(x, y, z, vel.x, vel.z, g.sx, g.sz, g.h, scale);
      if (e.soundEnabled && e.stageImpactAudio) e.stageImpactAudio.emit(x, y, z, (e.camera.position.distanceTo(this._a.set(x, y, z)) / km) * 1000, loud);
    }
    _land(b, f) {
      const e = this.e, km = KM(), end = f.tgt.currentPos, g = this._ground(end.x, end.z);
      f.hit = false;
      f.tgt.alive = false;
      const pos = new THREE.Vector3(end.x, g.y, end.z), ms = Math.round((b.vel.length() / km) * 1000);
      f.impactMs = ms;
      const own = f.own, k = own ? f.size : 1; // ступень перехватчика в разы легче: пыли меньше, удар тише
      this._impactFx(pos.x, pos.y, pos.z, b.vel, g, own ? 0.3 : 1, own ? 0.3 : 1);
      this.landed.push({ id: b.id, pos });
      this.tails.push({ path: f.path, age: 0, size: k });

      const info = this.info[b.kind], w = this._newWreck(pos, null, own ? 0.5 : 1), yaw = rnd(0, Math.PI * 2);
      const split = Math.random() < 0.6 ? info.z0 + (info.z1 - info.z0) * rnd(0.36, 0.62) : null; // раскололась надвое или осталась целой
      const parts = split === null ? [[info.z0 - 1, info.z1 + 1]] : [[info.z0 - 1, split], [split, info.z1 + 1]];
      // Удар подбрасывает ступень: части летят вперёд по ходу падения, кувыркаются, ударяются ещё раз-другой и лишь потом ложатся
      const head = Math.hypot(b.vel.x, b.vel.z) > 1e-7 ? Math.atan2(b.vel.z, b.vel.x) : yaw, hop = own ? rnd(3, 5.5) : rnd(8, 13), far = own ? rnd(9, 17) : rnd(24, 42);
      const soot = own ? Math.max(f.char, 0.35) : 1; // первые ступени перехватчиков только подгорели — такими и лежат
      parts.forEach(([a, c], i) => {
        const p = this._piece(b.kind, a, c, b.scale, soot, 1);
        p.burn.uSeed.value = f.seed; // те же пятна копоти, что в полёте
        p.burn.uWreck.value.w = soot;
        const turn = yaw + (i ? rnd(0.35, 1.1) * (Math.random() < 0.5 ? -1 : 1) : 0), r = i ? (rnd(7, 11) * k) / 4000 : 0;
        p.axisYaw = turn;
        const torn = this._breakFins(p);
        const way = head + rnd(-0.35, 0.35), go = (far * (i ? rnd(0.55, 1.25) : 1)) / 4000, first = w.pieces.length;
        this._rest(p, pos.x + Math.cos(way) * go + Math.cos(yaw + 0.4) * r, pos.z + Math.sin(way) * go + Math.sin(yaw + 0.4) * r, 1);
        w.pieces.push(p);
        this._strewFins(p, torn, w, 1.6 * k);
        for (const q of w.pieces.slice(first)) this._toss(q, pos, b.m.mesh.quaternion, hop * (q.fin ? rnd(0.8, 1.7) : i ? rnd(0.6, 1.2) : 1), q.fin ? rnd(2, 5) : 1 + Math.round(Math.random()));
        if (!i) this.landed[this.landed.length - 1].pos = p.pos; // камера идёт за главной частью
      });
      e._log(`ПАДЕНИЕ СТУПЕНИ [${b.label}]`, `${f.zone || this._place(pos)} · ${ms} м/с${own ? '' : ` · недолёт ${Math.round(f.path.undershootKm)} км`}`, f.zone ? '#f59e0b' : '#94a3b8');
      e._emitThreats();
    }

    // ---------- Обломки ----------
    _newWreck(pos, group, size) {
      const w = { pos: pos.clone(), group, size, age: 0, smokeSec: rnd(...CFG.wreckSmokeSec) * (size < 1 ? 0.35 : 1), pieces: [], out: -1, seed: rnd(0, 100), char: 1 };
      this.wrecks.push(w);
      let live = this.wrecks.filter((x) => x.out < 0).length;
      for (const x of this.wrecks) if (live > CFG.wrecks && x.out < 0) { x.out = 0; live--; } // лишние — самые старые — плавно уходят
      return w;
    }
    // Кусок лежит на склоне: ось вдоль земли, чуть наклонён и утоплен
    _rest(p, x, z, sink) {
      const g = this._ground(x, z), up = new THREE.Vector3(-g.sx, 1, -g.sz).normalize(), yaw = p.axisYaw === undefined ? rnd(0, 6.283) : p.axisYaw;
      const fwd = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
      fwd.addScaledVector(up, -fwd.dot(up)).normalize().addScaledVector(up, rnd(-0.13, 0.13)).normalize();
      const side = new THREE.Vector3().crossVectors(up, fwd).normalize(), top = new THREE.Vector3().crossVectors(fwd, side);
      p.mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, top, fwd)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), p.roll === undefined ? rnd(0, 6.283) : p.roll));
      p.burn.uWreck.value.x = 1;
      const half = p.rad * p.scale;
      p.pos = new THREE.Vector3(x, g.y, z).addScaledVector(up, half * (0.62 - 0.2 * sink * Math.random()));
      p.resting = true;
    }
    // Отлёт куска после удара: он уже знает, где и как ляжет (_rest), и прилетает туда тремя затухающими прыжками.
    // hop — высота первого прыжка, м; turns — сколько оборотов сделает по дороге
    _toss(p, from, q0, hop, turns) {
      const u = KM() / 1000, to = p.pos.clone(), hops = [hop, hop * 0.2, hop * 0.035].map((h) => ({ h: h * u, T: 2 * Math.sqrt((2 * h) / 9.81) }));
      let way = 0;
      hops.forEach((q, i) => { q.s0 = way; way += q.T * Math.pow(0.72, i); q.s1 = way; });
      hops.forEach((q) => { q.s0 /= way; q.s1 /= way; });
      const dx = to.x - from.x, dz = to.z - from.z, l = Math.hypot(dx, dz) || 1;
      p.fly = {
        t: 0, k: 0, hops, from: from.clone(), to, q0: q0.clone(), q1: p.mesh.quaternion.clone(), turns: Math.round(turns) * Math.PI * 2, rise: to.y - this._ground(to.x, to.z).y,
        axis: new THREE.Vector3(dz / l + rnd(-0.3, 0.3), rnd(-0.3, 0.3), -dx / l + rnd(-0.3, 0.3)).normalize(), half: p.fin ? 0.2 * p.scale : ((p.z1 - p.z0) / 2) * p.scale, r: p.fin ? 0.03 * p.scale : p.rad * p.scale * 0.8
      };
      this._fly(p, 0);
    }
    _fly(p, dt) {
      const f = p.fly;
      f.t += dt;
      let t = f.t, k = 0;
      while (k < f.hops.length && t >= f.hops[k].T) t -= f.hops[k++].T;
      if (k > f.k) { if (!p.fin && dt < 1) this._thump(p, f.hops[f.k].h); f.k = k; }
      if (k >= f.hops.length) { p.pos.copy(f.to); p.mesh.quaternion.copy(f.q1); p.fly = null; return; }
      const q = f.hops[k], v = t / q.T, s = q.s0 + (q.s1 - q.s0) * v, x = f.from.x + (f.to.x - f.from.x) * s, z = f.from.z + (f.to.z - f.from.z) * s;
      p.mesh.quaternion.copy(f.q0).slerp(f.q1, s).premultiply(this._q.setFromAxisAngle(f.axis, f.turns * s));
      const lean = Math.abs(this._n.set(0, 0, 1).applyQuaternion(p.mesh.quaternion).y), end = ss(0.85, 1, s); // торчащий конец не уходит под землю
      p.pos.set(x, this._ground(x, z).y + ((lean * f.half + f.r) * (1 - end) + f.rise * end) * ss(0, 0.12, f.t) + 4 * q.h * v * (1 - v), z);
    }
    // Повторный удар о землю: только пыль, без вспышки и звука
    _thump(p, h) {
      const u = KM() / 1000, near = this.e.camera.position.distanceTo(p.pos);
      if (near > 0.5) return;
      const size = Math.min(1, Math.sqrt(h / u / 8)), g = this._ground(p.pos.x, p.pos.z).y;
      for (let i = 0; i < 16; i++) {
        const a = rnd(0, 6.283), c = rnd(0.8, 1.1), v = this._b.set(Math.cos(a) * rnd(1, 5), rnd(0.6, 3.2), Math.sin(a) * rnd(1, 5)).multiplyScalar(size * u);
        this.m._emit(this._a.set(p.pos.x + Math.cos(a) * u, g + 0.3 * u, p.pos.z + Math.sin(a) * u), v, rnd(1.6, 3.6), 0.8 * size * u, rnd(4, 8) * size * u, 0.50 * c, 0.43 * c, 0.34 * c, 0.34, 1, 0.8);
      }
    }
    _stepWrecks(dt) {
      if (dt > 0) for (const w of this.wrecks) for (const p of w.pieces) if (p.fly) this._fly(p, dt);
      for (const w of this.wrecks) { w.age += dt; if (w.out < 0 && w.age > CFG.wreckLifeSec - CFG.wreckFadeSec) w.out = 0; if (w.out >= 0) w.out += dt; else if (dt > 0) this._wreckSmoke(w, dt); }
      const dead = this.wrecks.filter((w) => w.out > CFG.wreckFadeSec);
      if (!dead.length) return;
      dead.forEach((w) => w.pieces.forEach((p) => this._freePiece(p)));
      this.wrecks = this.wrecks.filter((w) => w.out <= CFG.wreckFadeSec);
    }
    _freePiece(p) {
      this.e.simGroup.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
    }

    // По шву развёртки вершины раздвоены: нормали у них должны быть общими, иначе на трубе видна складка
    _weldNormals(n, weld) {
      const sum = new Float32Array(n.length);
      for (let i = 0; i < weld.length; i++) for (let k = 0; k < 3; k++) sum[weld[i] * 3 + k] += n[i * 3 + k];
      for (let i = 0; i < weld.length; i++) {
        const j = weld[i] * 3, l = Math.hypot(sum[j], sum[j + 1], sum[j + 2]) || 1;
        for (let k = 0; k < 3; k++) n[i * 3 + k] = sum[j + k] / l;
      }
    }
    // Мятый кусок корпуса между двумя сечениями: вмятины, изгиб, рваный край
    _piece(kind, z0, z1, scale, char, crush) {
      const info = this.info[kind], src = info.solid, a = Math.max(z0, info.z0), c = Math.min(z1, info.z1), zc = (a + c) / 2, R = info.rad;
      const idx = [], P = src.pos, keep = 0.12;
      for (let i = 0; i < src.index.length; i += 3) {
        const A = src.index[i], B = src.index[i + 1], C = src.index[i + 2], lo = Math.min(P[A * 3 + 2], P[B * 3 + 2], P[C * 3 + 2]), hi = Math.max(P[A * 3 + 2], P[B * 3 + 2], P[C * 3 + 2]);
        if (hi > z0 - keep && lo < z1 + keep) idx.push(A, B, C);
      }
      // Труба остаётся жёсткой: вмятины и смятие только у разлома и у того конца, которым ударилась о грунт
      const near = new Int32Array(P.length / 3).fill(-1), own = [];
      for (let i = 0; i < idx.length; i++) { const v = idx[i]; if (near[v] < 0) { near[v] = own.length; own.push(v); } idx[i] = near[v]; }
      const pick = (from) => { const a = new Float32Array(own.length * 3); for (let i = 0; i < own.length; i++) for (let k = 0; k < 3; k++) a[i * 3 + k] = from[own[i] * 3 + k]; return a; };
      const rep = new Map(), weld = own.map((v, i) => { const w = src.weld[v]; if (!rep.has(w)) rep.set(w, i); return rep.get(w); });
      const S = pick(P), part = { stage: S, weld, of: src.fins ? own.map((v) => src.fins.of[v]) : null };
      const pos = new Float32Array(S.length), dents = [], cutLo = z0 > info.z0, cutHi = z1 < info.z1;
      const hitEnd = cutLo && !cutHi ? c : cutHi && !cutLo ? a : Math.random() < 0.5 ? a : c, zone = Math.min(0.3, (c - a) * 0.22), ends = [];
      if (cutLo) ends.push(a);
      if (cutHi) ends.push(c);
      if (!ends.includes(hitEnd)) ends.push(hitEnd);
      const local = (z) => { let q = 0; for (const t of ends) q = Math.max(q, Math.exp(-Math.pow((z - t) / zone, 2) * 2.2)); return q; };
      for (const t of ends) for (let i = 0; i < 3; i++) { const q = rnd(0, 6.283); dents.push([Math.cos(q) * R, Math.sin(q) * R, t + (t === a ? 1 : -1) * rnd(0, zone * 0.7), rnd(0.09, 0.17), rnd(0.25, 0.6) * R * crush]); }
      for (let i = 0; i < 2; i++) { const q = rnd(0, 6.283); dents.push([Math.cos(q) * R, Math.sin(q) * R, rnd(a, c), rnd(0.08, 0.16), rnd(0.06, 0.16) * R * crush]); } // пара неглубоких вмятин на корпусе
      const bend = rnd(-1, 1) * 0.02 * crush, flat = rnd(0.16, 0.34) * crush, sa = rnd(0, 3.14), cs = Math.cos(sa), sn = Math.sin(sa), twist = rnd(-0.05, 0.05) * crush, ph = rnd(0, 30);
      for (let i = 0; i < S.length; i += 3) {
        let x = S[i], y = S[i + 1], z = S[i + 2];
        const r = Math.sqrt(x * x + y * y) || 1e-6;
        let pull = 0;
        for (const d of dents) { const q = Math.sqrt((x - d[0]) * (x - d[0]) + (y - d[1]) * (y - d[1]) + (z - d[2]) * (z - d[2])) / d[3]; if (q < 1) pull += d[4] * (1 - q * q) * (1 - q * q); }
        const mash = local(z), squash = 1 - flat * mash;
        pull += crush * (0.004 + 0.045 * mash * mash) * R * (Math.sin(z * 23 + x * 31 + ph) + Math.sin(y * 37 - z * 17 + ph * 2)); // рябь металла только у смятых концов
        const k = Math.max(0.15, 1 - pull / Math.max(r, R * 0.6));
        x *= k; y *= k;
        const u = (x * cs + y * sn) * squash, v = (-x * sn + y * cs) * (2 - squash), t = twist * (z - zc);
        x = u * cs - v * sn; y = u * sn + v * cs;
        const X = x * Math.cos(t) - y * Math.sin(t);
        y = x * Math.sin(t) + y * Math.cos(t);
        pos[i] = X + bend * (z - zc) * (z - zc); pos[i + 1] = y; pos[i + 2] = z - zc;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aStage', new THREE.BufferAttribute(S, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(pick(src.color.array), 3));
      geo.setAttribute('aTex', new THREE.BufferAttribute(pick(src.tex.array), 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      this._weldNormals(geo.attributes.normal.array, weld);
      const burn = burnUniforms(info);
      burn.uPaint = { value: src.paint };
      burn.uWreck = { value: new THREE.Vector4(0, hitEnd, rnd(0, 40), 1) };
      burn.uTorn = { value: new THREE.Vector4() };
      burn.uFin = { value: new THREE.Vector4(src.fins ? src.fins.a0 : 0, src.fins ? src.fins.top : -99, 0, 0) };
      burn.uCut.value.set(z0, z1, 0.16, 0);
      burn.uChar.value = char;
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.35, roughness: 0.6, side: THREE.DoubleSide, transparent: true, opacity: 1 });
      burnify(mat, burn);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(scale);
      mesh.renderOrder = 19;
      mesh.frustumCulled = false;
      this.e.simGroup.add(mesh);
      return { mesh, burn, zc, rad: R, scale, kind, part, z0: a, z1: c, tail: z0 < info.z0 && !!src.fins };
    }

    // ---------- Крылья при ударе ----------
    // Одно-два крыла срывает, остальные гнёт у корня. Возвращает номера сорванных
    _breakFins(p) {
      if (!p.tail) return [];
      const fins = this.info[p.kind].solid.fins, { stage: S, weld, of } = p.part, R = p.rad, down = Math.floor(Math.random() * 4), torn = [down];
      if (Math.random() < 0.6) torn.push((down + (Math.random() < 0.5 ? 1 : 3)) % 4);
      torn.forEach((i) => p.burn.uTorn.value.setComponent(i, 1));
      p.roll = -Math.PI / 2 - (fins.a0 + (down * Math.PI) / 2) + rnd(-0.3, 0.3); // корпус лежит той стороной, где крыло сорвало
      const geo = p.mesh.geometry, P = geo.attributes.position.array;
      const bend = [0, 1, 2, 3].map((i) => (torn.includes(i) ? 0 : (Math.random() < 0.5 ? -1 : 1) * rnd(0.25, 1.05))), lean = [0, 1, 2, 3].map(() => rnd(-0.5, 0.5));
      for (let v = 0; v < of.length; v++) {
        const i = of[v];
        if (i < 0 || !bend[i]) continue;
        const a = fins.a0 + (i * Math.PI) / 2, ca = Math.cos(a), sa = Math.sin(a), k = Math.max(0, Math.min(1, (Math.hypot(S[v * 3], S[v * 3 + 1]) - R) / fins.span));
        const t = bend[i] * Math.sqrt(k) * (1 + lean[i] * (S[v * 3 + 2] - fins.zc) / fins.len), x = P[v * 3] - ca * R, y = P[v * 3 + 1] - sa * R, c = Math.cos(t), n = Math.sin(t);
        P[v * 3] = ca * R + x * c - y * n;
        P[v * 3 + 1] = sa * R + x * n + y * c;
      }
      geo.computeVertexNormals();
      this._weldNormals(geo.attributes.normal.array, weld);
      return torn;
    }
    // Сорванные крылья лежат плашмя в нескольких метрах от хвоста
    _strewFins(p, torn, w, k = 1) {
      const info = this.info[p.kind], src = info.solid, F = src.fins, tail = this._d.set(0, 0, -1).applyQuaternion(p.mesh.quaternion), dir = Math.atan2(tail.z, tail.x), first = Math.random() < 0.5 ? 1 : -1;
      torn.forEach((i, n) => {
        const f = this._finPiece(p, i), a = dir + (n ? -first : first) * rnd(0.5, 1.5), r = (rnd(6, 12) * k) / 4000;
        const x = p.pos.x + Math.cos(a) * r + tail.x * 0.8 * p.scale, z = p.pos.z + Math.sin(a) * r + tail.z * 0.8 * p.scale, g = this._ground(x, z);
        const up = new THREE.Vector3(-g.sx + rnd(-0.16, 0.16), 1, -g.sz + rnd(-0.16, 0.16)).normalize(), yaw = rnd(0, 6.283), fwd = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
        fwd.addScaledVector(up, -fwd.dot(up)).normalize();
        f.mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, fwd), up, fwd));
        f.pos = new THREE.Vector3(x, g.y, z).addScaledVector(up, (f.low * 0.6 + 0.01) * f.scale);
        f.resting = true;
        w.pieces.push(f);
      });
    }
    _finPiece(p, i) {
      const info = this.info[p.kind], src = info.solid, F = src.fins, S = src.pos, pos = new Float32Array(S.length), idx = [], a = F.a0 + (i * Math.PI) / 2, ca = Math.cos(a), sa = Math.sin(a), mid = info.rad + F.span * 0.5;
      for (let k = 0; k < src.index.length; k += 3) if (F.of[src.index[k]] === i) idx.push(src.index[k], src.index[k + 1], src.index[k + 2]);
      const curl = rnd(0.5, 1.6) * (Math.random() < 0.5 ? -1 : 1), warp = rnd(-0.5, 0.5), ph = rnd(0, 6);
      let low = 0;
      for (const v of idx) {
        const x = S[v * 3] * ca + S[v * 3 + 1] * sa - mid, z = S[v * 3 + 2] - F.zc, y = -S[v * 3] * sa + S[v * 3 + 1] * ca;
        const q = y + curl * x * x + warp * x * z + 0.35 * curl * z * z * 0.4 + 0.006 * Math.sin(z * 21 + x * 17 + ph);
        pos[v * 3] = x; pos[v * 3 + 1] = q; pos[v * 3 + 2] = z;
        low = Math.max(low, -q);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aStage', src.stage); geo.setAttribute('color', src.color); geo.setAttribute('aTex', src.tex);
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const burn = burnUniforms(info);
      burn.uPaint = { value: src.paint };
      burn.uSeed.value = p.burn.uSeed.value;
      burn.uWreck = { value: new THREE.Vector4(1, -99, p.burn.uWreck.value.z, p.burn.uWreck.value.w) };
      burn.uTorn = { value: new THREE.Vector4() };
      burn.uFin = { value: new THREE.Vector4(F.a0, F.top, 1, 0) };
      burn.uChar.value = p.burn.uWreck.value.w;
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.35, roughness: 0.6, side: THREE.DoubleSide, transparent: true, opacity: 1 });
      burnify(mat, burn);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(p.scale);
      mesh.renderOrder = 19;
      mesh.frustumCulled = false;
      this.e.simGroup.add(mesh);
      return { mesh, burn, zc: 0, rad: info.rad, scale: p.scale, fin: true, low };
    }
    // Находит в общей сетке 4 крыла: отдельные куски поверхности, которые далеко выступают за корпус
    _findFins(pos, index, weld, rad, z0, z1) {
      const n = weld.length, up = Array.from({ length: n }, (_, i) => i), find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
      for (let i = 0; i < n; i++) up[find(i)] = find(weld[i]);
      for (let k = 0; k < index.length; k += 3) { up[find(index[k])] = find(index[k + 1]); up[find(index[k + 1])] = find(index[k + 2]); }
      const part = new Map();
      for (let i = 0; i < n; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], r = Math.hypot(x, y), j = find(i), q = part.get(j) || { out: 0, inn: 9, lo: 9, hi: -9, x: 0, y: 0 };
        q.out = Math.max(q.out, r); q.inn = Math.min(q.inn, r); q.lo = Math.min(q.lo, z); q.hi = Math.max(q.hi, z); q.x += x; q.y += y;
        part.set(j, q);
      }
      const list = [...part].filter(([, q]) => q.out > rad * 1.5 && q.inn > rad * 0.6 && q.hi < z0 + (z1 - z0) * 0.5);
      if (!list.length) return null;
      const a0 = Math.atan2(list[0][1].y, list[0][1].x), num = new Map(), hit = new Set();
      for (const [j, q] of list) { const t = (Math.atan2(q.y, q.x) - a0) / (Math.PI / 2), i = ((Math.round(t) % 4) + 4) % 4; if (Math.abs(t - Math.round(t)) > 0.1) return null; num.set(j, i); hit.add(i); }
      if (hit.size !== 4) return null;
      const of = new Int8Array(n), lo = Math.min(...list.map(([, q]) => q.lo)), hi = Math.max(...list.map(([, q]) => q.hi));
      for (let i = 0; i < n; i++) { const f = num.get(find(i)); of[i] = f === undefined ? -1 : f; }
      return { a0, of, top: hi + 0.01, zc: (lo + hi) / 2, len: hi - lo, span: Math.max(...list.map(([, q]) => q.out)) - rad };
    }

    // ---------- Модель ступени: вызывается из _acquire в staging3d.js ----------
    dress(kind, m) {
      const info = this.info[kind] || (this.info[kind] = Object.assign(this._measure(m, kind !== 'ballistic' && kind !== 'ghadr'), { plain: kind !== 'ballistic' && kind !== 'ghadr' }));
      const u = (m.burn = burnUniforms(info));
      m.mesh.updateMatrixWorld(true);
      const inv = m.mesh.matrixWorld.clone().invert(), M = new THREE.Matrix4(), v = this._a, seen = new Set();
      m.mesh.traverse((o) => {
        if (!o.isMesh || (m.plumeGroup && this._under(o, m.plumeGroup))) return;
        o.geometry = o.geometry.clone(); // у стабилизаторов геометрия общая, а место на корпусе у каждого своё
        M.multiplyMatrices(inv, o.matrixWorld);
        const p = o.geometry.attributes.position, a = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(M).toArray(a, i * 3);
        o.geometry.setAttribute('aStage', new THREE.BufferAttribute(a, 3));
        if (!seen.has(o.material)) { seen.add(o.material); burnify(o.material, u); }
      });
    }
    _under(o, g) { for (; o; o = o.parent) if (o === g) return true; return false; }

    // Размеры и одна общая сетка корпуса, разбитая на мелкие грани: её потом мнут и ломают
    _measure(m, plain) {
      m.mesh.updateMatrixWorld(true);
      const inv = m.mesh.matrixWorld.clone().invert(), M = new THREE.Matrix4(), v = new THREE.Vector3(), tri = [];
      let paint = null;
      const mean = new Map(); // средний цвет остальных картинок корпуса
      if (plain) { // на обломок попадает одна картинка: берём с самой крупной детали, там надписи и швы
        let big = 0;
        m.mesh.traverse((o) => {
          if (!o.isMesh || !o.material.map || !o.geometry.attributes.uv || (m.plumeGroup && this._under(o, m.plumeGroup))) return;
          if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
          if (o.geometry.boundingSphere.radius > big) { big = o.geometry.boundingSphere.radius; paint = o.material.map; }
          if (mean.has(o.material.map)) return;
          const c = document.createElement('canvas'), g = c.getContext('2d');
          c.width = c.height = 1;
          g.drawImage(o.material.map.image, 0, 0, 1, 1);
          mean.set(o.material.map, Array.from(g.getImageData(0, 0, 1, 1).data).slice(0, 3).map((q) => q / 255));
        });
      }
      m.mesh.traverse((o) => {
        if (!o.isMesh || (m.plumeGroup && this._under(o, m.plumeGroup))) return;
        M.multiplyMatrices(inv, o.matrixWorld);
        const g = o.geometry, p = g.attributes.position, t = g.attributes.uv, own = !!(o.material.map && t && (!paint || paint === o.material.map)), c = o.material.map && !own ? (mean.get(o.material.map) || [0.50, 0.49, 0.38]).slice() : o.material.color.toArray();
        const dye = own && o.material.vertexColors && g.attributes.color, tint = (k, i) => (dye ? k.map((q, j) => (j < 3 ? q * [dye.getX(i), dye.getY(i), dye.getZ(i)][j] : q)) : k);
        const at = (i) => [...v.fromBufferAttribute(p, i).applyMatrix4(M).toArray(), own ? t.getX(i) : 0, own ? t.getY(i) : 0];
        if (own) paint = o.material.map;
        c.push(own ? 1 : 0);
        const n = g.index ? g.index.count : p.count, id = (i) => (g.index ? g.index.getX(i) : i);
        for (let i = 0; i < n; i += 3) tri.push([at(id(i)), at(id(i + 1)), at(id(i + 2)), tint(c, id(i))]);
      });
      // Деление длинных рёбер: правило зависит только от самого ребра, поэтому щелей между гранями нет
      const max = 0.17, long = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > max, mid = (a, b) => a.map((q, i) => (q + b[i]) / 2);
      let work = tri;
      const done = [];
      for (let pass = 0; pass < 7 && work.length; pass++) {
        const next = [];
        for (const [a, b, c, k] of work) {
          const x = long(a, b), y = long(b, c), z = long(c, a);
          if (!x && !y && !z) { done.push([a, b, c, k]); continue; }
          const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
          if (x && y && z) next.push([a, ab, ca, k], [ab, b, bc, k], [ca, bc, c, k], [ab, bc, ca, k]);
          else if (x && y) next.push([ab, b, bc, k], [a, ab, bc, k], [a, bc, c, k]);
          else if (y && z) next.push([bc, c, ca, k], [b, bc, ca, k], [b, ca, a, k]);
          else if (z && x) next.push([ca, a, ab, k], [c, ca, ab, k], [c, ab, b, k]);
          else if (x) next.push([a, ab, c, k], [ab, b, c, k]);
          else if (y) next.push([b, bc, a, k], [bc, c, a, k]);
          else next.push([c, ca, b, k], [ca, a, b, k]);
        }
        work = next;
      }
      done.push(...work);
      const pos = [], col = [], tex = [], weld = [], index = [], map = new Map(), place = new Map();
      let z0 = Infinity, z1 = -Infinity;
      const vert = (p, c) => {
        const spot = p.slice(0, 3).map((q) => Math.round(q * 2000)).join(), key = spot + '/' + Math.round(p[3] * 4096) + ',' + Math.round(p[4] * 4096) + '/' + c[3];
        let i = map.get(key);
        if (i === undefined) { i = pos.length / 3; map.set(key, i); if (!place.has(spot)) place.set(spot, i); weld.push(place.get(spot)); pos.push(p[0], p[1], p[2]); tex.push(p[3], p[4], c[3]); col.push(c[0], c[1], c[2]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
        return i;
      };
      for (const [a, b, c, k] of done) { const i = vert(a, k), j = vert(b, k), l = vert(c, k); if (i !== j && j !== l && l !== i) index.push(i, j, l); }
      // Радиус корпуса — по середине, где нет стабилизаторов
      const rs = [];
      for (let i = 0; i < pos.length; i += 3) if (pos[i + 2] > z0 + (z1 - z0) * 0.5 && pos[i + 2] < z0 + (z1 - z0) * 0.9) rs.push(Math.hypot(pos[i], pos[i + 1]));
      rs.sort((a, b) => a - b);
      const f32 = Float32Array.from(pos), rad = rs[Math.floor(rs.length * 0.6)] || 0.19;
      return { z0, z1, rad, solid: { fins: this._findFins(pos, index, weld, rad, z0, z1), pos: f32, index, stage: new THREE.BufferAttribute(f32, 3), color: new THREE.BufferAttribute(Float32Array.from(col), 3), tex: new THREE.BufferAttribute(Float32Array.from(tex), 3), weld, paint } };
    }

    // ---------- Рисование ----------
    // Сила плазмы: одна и та же для ближнего кокона и дальней ленты, чтобы на стыке не было скачка
    _power(b) {
      const k = b.fall.plasma;
      return k > PLASMA_MIN ? Math.pow(k, 0.65) * ss(PLASMA_MIN, PLASMA_MIN * 3, k) * ss(21, 29, b.pos.y / KM()) : 0;
    }
    // Доля кокона: 1 вблизи, 0 — всё рисует лента. Считается по положению этого кадра, до рисования ленты
    _nearness(b) {
      const f = b.fall;
      if (!f.cocoon && !f.own) return 0;
      const N = window.StagePlasma.CONFIG.nearU, d = this.e.camera.position.distanceTo(b.pos), near = this.e.focusedThreatId === b.id || d < 0.45 ? 1 - ss(N[0], N[1], d) : 0;
      if (!f.cocoon && near > 0 && f.plasma > PLASMA_MIN) { // у перехватчиков в залпе десятки ступеней: кокон создаётся, только когда его видно
        const e = this.e, vol = e.uavExplosion && e.uavExplosion.vol;
        if (vol && e.renderer.capabilities.isWebGL2) f.cocoon = new window.StagePlasma(e.simGroup, vol);
      }
      return f.cocoon ? near : 0;
    }
    drawBody(b) {
      const e = this.e, f = b.fall, cam = e.camera, mesh = b.m.mesh, d = cam.position.distanceTo(b.pos), focus = e.focusedThreatId === b.id;
      const org = this._origin(b, mesh.position);
      mesh.visible = focus || d < 0.45;
      f.dot.position.copy(b.pos);
      f.dot.visible = e.showDebris && !mesh.visible;
      f.near = this._nearness(b);
      if (f.cocoon) {
        const power = this._power(b);
        f.cocoon.mesh.visible = false;
        if (f.near * power > 0.01) {
          const info = this.info[b.kind], long = this._d.set(0, 0, 1).applyQuaternion(mesh.quaternion), r = info.rad * b.scale;
          this._a.copy(org).addScaledVector(long, info.z0 * b.scale + r);
          this._b.copy(org).addScaledVector(long, info.z1 * b.scale - r);
          f.cocoon.set(this._a, this._b, this._v.copy(b.vel).normalize(), r, f.near * power * (0.94 + 0.06 * Math.sin(f.phase * 29)), this.clock % 1000, cam.position);
        }
      }
      if (!mesh.visible) return;
      const plume = b.free ? 0 : Math.max(0, 1 - b.age / 0.4); // у перехватчика факел погас ещё до отделения
      if (b.m.plumeGroup) b.m.plumeGroup.visible = plume > 0.01;
      b.m.plume.forEach((p) => (p.mat.opacity = p.op * plume));
      if (b.free && (f.fire > 0 || b.m.flame)) this._flame(b, f);
      const u = b.m.burn;
      u.uHeat.value = b.heat;
      u.uChar.value = f.char;
      u.uSeed.value = f.seed;
      u.uEmber.value = (f.ember || 0) * (0.85 + 0.15 * Math.sin(b.age * 11));
      u.uFlow.value.copy(b.vel).normalize().transformDirection(cam.matrixWorldInverse);
    }

    _ribbon(n, tex, blend, order) {
      const key = n + '/' + order, pool = this.ribbons[key] || (this.ribbons[key] = { list: [], used: 0 });
      const i = pool.used++;
      return pool.list[i] || (pool.list[i] = this.e._makeRibbonLayer(n, tex, blend, order));
    }
    drawTrails() {
      const e = this.e, m = this.m, km = KM(), cam = e.camera.position;
      SUN.value = e.atmosphereUniforms.uSunDir.value.y;
      for (const k in this.ribbons) this.ribbons[k].used = 0;
      for (const b of m.boosters) {
        const f = b.fall;
        if (!f) continue;
        f.near = this._nearness(b);
        if (f.plasma > PLASMA_MIN && f.near < 0.99) this._plasma(b, f); // издали: корпуса не видно, хвост рисует лента
        const alt = b.pos.y / km;
        if (b.vel.y < 0 && alt < CFG.smokeFromKm + 8) this._smoke(f.path, f.sec, 0, 1 - ss(CFG.smokeFromKm - 4, CFG.smokeFromKm + 6, alt), f.phase, f.size);
      }
      for (const t of this.tails) this._smoke(t.path, t.path.dur, t.age, 1, 0, t.size);
      for (const q of this.frags) if (q.hist.length > 2 && q.age < CFG.fragHazeSec) this._fragSmoke(q);
      for (const k in this.ribbons) { const p = this.ribbons[k]; for (let i = p.used; i < p.list.length; i++) p.list[i].mesh.visible = false; }

      for (const q of this.frags) { q.mesh.position.copy(q.pos); q.mesh.visible = cam.distanceTo(q.pos) < 0.6; }
      this._drawShards(cam);
      for (const w of this.wrecks) {
        const near = cam.distanceTo(w.pos) < 1.2, k = w.out < 0 ? ss(0, 0.05, w.age) : 1 - ss(0, CFG.wreckFadeSec, w.out), ember = w.size >= 1 ? Math.pow(clamp01(1 - w.age / CFG.emberSec), 0.7) : 0;
        for (const p of w.pieces) {
          p.mesh.visible = near && k > 0.01;
          if (!p.mesh.visible) continue;
          p.mesh.position.copy(p.pos);
          p.mesh.material.opacity = k;
          p.burn.uEmber.value = ember * (0.85 + 0.15 * Math.sin(this.clock * 2.1 + w.seed));
        }
      }
    }

    _plasmaRibbon(order) {
      const s = this._ribbon(28, this.plasmaTex, THREE.AdditiveBlending, order);
      if (s.mat.fog) { s.mat.fog = false; s.mat.needsUpdate = true; } // светится сама: воздушная дымка её не красит, дальность гасит её в _plasma
      return s;
    }

    // Плазма издали: широкий красный хвост, оранжевый у корпуса и светлое ядро. Размеры настоящие, поэтому лента уменьшается вместе
    // со ступенью. Тоньше пикселя её не нарисовать, и вместо толщины падает яркость; короче нескольких пикселей она гаснет совсем
    _plasma(b, f) {
      const e = this.e, power = this._power(b);
      if (power < 0.01) return;
      const P = 1 - Math.exp(-2.6 * power), ms = Math.max(300, (b.vel.length() / KM()) * 1000), flick = 0.9 + 0.1 * Math.sin(f.phase * 23) * Math.sin(f.phase * 37 + 1);
      const cam = e.camera, d = cam.position.distanceTo(b.pos), perPx = (2 * Math.tan((cam.fov * Math.PI) / 360) * d) / Math.max(1, e.renderer.domElement.height);
      const day = ss(-0.1, 0.25, SUN.value), far = Math.exp(-Math.pow(d / KM() / (CFG.plasmaFarKm[0] + (CFG.plasmaFarKm[1] - CFG.plasmaFarKm[0]) * day), 1.5));
      const thin = 0.3 + 0.7 * day, k = P * flick * far * Math.pow(1 - f.near, 0.75), lead = 4 / ms;
      if (k < 0.004) return;
      const size = f.size || 1;
      const layer = (half, lenM, op, head, tail, order) => {
        half *= size; lenM *= Math.sqrt(size); // у меньшей ступени и свечение меньше
        const w = Math.max(half, perPx * 0.5), a = Math.min(1, op * k) * Math.pow(half / w, thin) * ss(1 + day, 5 + 7 * day, (lenM * KM()) / 1000 / perPx);
        if (a < 0.004) return;
        const s = this._plasmaRibbon(order), sec = lenM / ms, pts = this.pts.slice(0, 28);
        for (let i = 0; i < 28; i++) f.path.pos(f.sec + lead - sec * Math.pow(1 - i / 27, 1.9), pts[i]);
        const nose = (u) => 0.35 + 0.65 * Math.sqrt(clamp01((lenM * Math.pow(1 - u, 1.9)) / 14)); // нос скруглён, но не в ноль: иначе _ribbonFrame сужает всю переднюю часть
        e._fillSmoothRibbon(s, pts, cam.position, (u) => w * nose(u) * (0.2 + 1.05 * Math.pow(Math.sin(Math.min(1, u * 0.985) * Math.PI * 0.82), 0.7)),
          (u) => { const q = Math.pow(u, 1.35); return [tail[0] + (head[0] - tail[0]) * q, tail[1] + (head[1] - tail[1]) * q, tail[2] + (head[2] - tail[2]) * q]; });
        s.mat.opacity = a;
        s.mesh.visible = true;
      };
      layer(0.0015, 420, 0.6, [0.98, 0.36, 0.11], [0.40, 0.07, 0.03], 20.6);
      layer(0.00072, 170, 0.9, [1.0, 0.64, 0.24], [0.85, 0.22, 0.05], 21);
      layer(0.00055, 65, 0.95, [1.0, 0.86, 0.50], [1.0, 0.52, 0.16], 21.2);
    }

    // Почти прозрачный светло-серый след вдоль пройденного пути; before — сколько секунд он висит после падения
    _smoke(path, sec, before, k, phase, size = 1) {
      const e = this.e, n = 72, life = CFG.smokeSec, pts = this.pts;
      if (size < 1) k *= 1 - ss(1.5, 2.5, e.camera.position.distanceTo(path.pos(sec, this._a))); // тонкий след лёгкой ступени дальше 10 км не виден
      if (k <= 0.01 || before >= life) return;
      for (let i = 0; i < n; i++) {
        const age = (life - before) * Math.pow(1 - i / (n - 1), 1.35), old = age + before;
        path.pos(sec - age, pts[i]);
        const wob = 0.0011 * Math.min(1, old / 10), s = sec - age;
        pts[i].x += wob * Math.sin(s * 1.7) + 0.0007 * old * 0.35; pts[i].z += wob * Math.cos(s * 1.3 + 2);
      }
      const fit = this.m._fitWidth(0.0005 * size, pts[n - 1]), s = this._ribbon(n, this.smokeTex, THREE.NormalBlending, 19.5), young = 1 - before / life;
      e._fillSmoothRibbon(s, pts, e.camera.position, (u) => { const q = sec - (life - before) * Math.pow(1 - u, 1.35); return fit.w * (0.55 + 5.5 * Math.pow(1 - u * young, 0.9)) * (1 + 0.22 * Math.sin(q * 5.3) + 0.16 * Math.sin(q * 11.9 + 1)); }, (u) => { const c = 0.14 + 0.52 * ss(-0.1, 0.25, SUN.value); return [c, c, c * 1.02]; });
      s.mat.opacity = CFG.smokeAlpha * k * young * Math.max(0.35, fit.dim);
      s.mesh.visible = true;
    }
    _fragSmoke(q) {
      const e = this.e, n = q.hist.length + 1, pts = this.pts.slice(0, 41);
      for (let i = 0; i < 41; i++) { const h = q.hist[Math.max(0, n - 41 + i)] || q.pos; pts[i].set(h.x, h.y, h.z); }
      pts[40].copy(q.pos);
      const fit = this.m._fitWidth(0.0003, q.pos), s = this._ribbon(41, this.smokeTex, THREE.NormalBlending, 19.4);
      e._fillSmoothRibbon(s, pts, e.camera.position, (u) => fit.w * (0.6 + 4 * (1 - u)), () => { const c = 0.14 + 0.5 * ss(-0.1, 0.25, SUN.value); return [c, c, c]; });
      s.mat.opacity = CFG.fragHazeAlpha * (1 - q.age / CFG.fragHazeSec) * Math.max(0.35, fit.dim);
      s.mesh.visible = true;
    }
    // Струйка серого дыма над обломком: мягкие клубы поднимаются, растут и сносятся ветром
    _wreckSmoke(w, dt) {
      const k = ss(0.6, 6, w.age) * (1 - ss(w.smokeSec * 0.4, w.smokeSec, w.age));
      if (k <= 0.01 || w.out >= 0) return;
      const d = this.e.camera.position.distanceTo(w.pos);
      if (d > 1.5) return;
      const m = this.m, u = KM() / 1000, wind = window.SMOKE_WIND_CONFIG ? window.SMOKE_WIND_CONFIG.baseMs : 3;
      w.puff = Math.min(6, (w.puff || 0) + dt * (d < 0.4 ? 9 : 4));
      for (; w.puff >= 1; w.puff--) {
        const body = w.pieces.filter((q) => !q.fin), p = body[Math.random() < 0.7 ? 0 : body.length - 1], long = this._d.set(0, 0, 1).applyQuaternion(p.mesh.quaternion), g = rnd(0.36, 0.5);
        const at = this._a.copy(p.pos).addScaledVector(long, (0.35 * Math.sin(w.seed + this.clock * 0.05) + rnd(-0.12, 0.12)) * p.scale);
        at.y += p.rad * p.scale * 0.6;
        const gust = 0.5 + 0.35 * Math.sin(this.clock * 0.7 + w.seed);
        const v = this._b.set(wind * 0.28 * gust + rnd(-0.25, 0.25), rnd(2.1, 3.3), wind * 0.07 * gust + rnd(-0.25, 0.25)).multiplyScalar(u);
        m._emit(at, v, rnd(6, 10) * (0.5 + 0.5 * w.size), 0.5 * u * w.size + 0.3 * u, rnd(5, 9) * u * w.size + 1.2 * u, g, g, g * 1.02, 0.34 * k, 1, 0.8, Math.random() * dt);
      }
    }

    // ---------- Для камеры, списка и клика ----------
    pickables() {
      const cam = this.e.camera, out = [];
      for (const b of this.m.boosters) {
        if ((b.free && !b.fall) || b.dead || !b.threatId || (b.fall && !b.fall.alive)) continue;
        const d = cam.position.distanceTo(b.pos), info = this.info[b.kind];
        out.push({ id: b.id, alive: true, dot: { position: b.pos }, faint: !(b.fall && b.fall.dot.visible),
          bodyPx: (h) => Math.min(h * 0.4, (0.35 * (info ? (info.z1 - info.z0) * b.scale : 0) / Math.max(1e-6, d) / (2 * Math.tan((cam.fov * Math.PI) / 360))) * h) });
      }
      return out;
    }
    fragmentOf(id) { const q = this.frags.find((x) => x.main && x.group.id === id); return q && q.age < CFG.camHoldSec ? q : null; }
    landedAt(id) { const l = this.landed.find((x) => x.id === id); return l ? l.pos : null; }
    stateLabel(b) {
      const f = b.fall, alt = b.pos.y / KM();
      if (b.vel.y >= 0 || alt > 100) return 'Летит по инерции';
      if (f.tgt.interceptorLaunched) return 'По ступени выпущен перехватчик';
      if (alt > 62) return 'Входит в атмосферу';
      if (b.heat > 0.12) return 'Кувыркается и раскаляется';
      return f.zone ? `Падает · ${f.place}` : 'Падает · открытая местность';
    }

    drop(b) { // ступень убрана: точка на карте вместе с ней
      const f = b.fall;
      f.alive = false;
      f.tgt.alive = false;
      this.e.simGroup.remove(f.dot);
      f.dot.geometry.dispose();
      f.dot.material.dispose();
      if (f.cocoon) f.cocoon.dispose();
      b.fall = null;
    }
    clear() {
      this.frags.forEach((q) => this._freePiece(q));
      this.wrecks.forEach((w) => w.pieces.forEach((p) => this._freePiece(p)));
      this.frags = []; this.wrecks = []; this.shards = []; this.tails = []; this.landed = [];
      for (const k in this.ribbons) this.ribbons[k].list.forEach((r) => (r.mesh.visible = false));
    }
  }
  StageFall.CONFIG = CFG;
  window.StageFall = StageFall;
})();
