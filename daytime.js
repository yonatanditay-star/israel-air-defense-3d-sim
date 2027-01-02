// Режимы видимости: день, закат, ночь.
// Солнце одно на весь мир и стоит там, где оно было бы над Израилем 23 сентября в выбранную минуту. В каждой точке карты
// его высота своя: карта плоская, но «вверх» считается как на круглой Земле, поэтому при закате в Тель-Авиве
// над Ираном уже ночь, а над Европой ещё светло. Днём ни одна из этих формул картинку не меняет.
(function () {
  const RAD = Math.PI / 180;
  const R_UNITS = 6371 * (window.KM_TO_UNITS || 0.25);
  const CFG = {
    date: { y: 2026, m: 9, d: 23 },
    sunsetElDeg: 0.75,   // «Закат»: диск только что коснулся бы моря, видно его целиком
    nightElDeg: -27,     // «Ночь»: около девяти вечера, в Израиле и Иране совсем темно
    storageKey: 'pvoDayMode',
    changeSec: 2.6,      // сколько секунд солнце едет от одного режима к другому
    // до какого расстояния пламя двигателя заметно освещает землю, м
    fireM: { tamir: 34, stunner: 60, arrow2: 110, arrow3: 110, ghadr: 170, ballistic: 170, rocket: 26, cruise: 22, uav: 3 },
    // плитки NASA Black Marble, из которых собраны карты огней (tools/bake_night_lights.py): зум, x0, y0, x1, y1
    lights: { wide: [6, 32, 19, 48, 32], levant: [8, 149, 98, 157, 109], coast: [10, 608, 407, 615, 426] }
  };

  // ── Положение солнца и луны (формулы NOAA, точность около 0,01° для солнца) ──
  function equatorial(jd, addLon) {
    const T = (jd - 2451545) / 36525, g = (357.52911 + 35999.05029 * T) * RAD;
    const L = 280.46646 + 36000.76983 * T + (1.914602 - 0.004817 * T) * Math.sin(g) + 0.019993 * Math.sin(2 * g) - 0.00569;
    const lam = (L + (addLon || 0)) * RAD, eps = (23.439291 - 0.0130042 * T) * RAD;
    return { ra: Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec: Math.asin(Math.sin(eps) * Math.sin(lam)) };
  }
  function julian(y, m, d, utcH) {
    return Date.UTC(y, m - 1, d) / 86400000 + 2440587.5 + utcH / 24;
  }
  // Направление на светило в осях карты: x — восток, y — вверх, z — юг
  function direction(utcH, lat, lon, addLon) {
    const jd = julian(CFG.date.y, CFG.date.m, CFG.date.d, utcH), q = equatorial(jd, addLon);
    const H = (280.46061837 + 360.98564736629 * (jd - 2451545) + lon) * RAD - q.ra, p = lat * RAD;
    const east = -Math.cos(q.dec) * Math.sin(H);
    const north = Math.sin(q.dec) * Math.cos(p) - Math.cos(q.dec) * Math.cos(H) * Math.sin(p);
    const up = Math.sin(p) * Math.sin(q.dec) + Math.cos(p) * Math.cos(q.dec) * Math.cos(H);
    return new THREE.Vector3(east, up, -north);
  }
  // Вечерний час (UTC), когда солнце над центром карты опускается до нужной высоты
  function eveningHour(elDeg) {
    let a = 10, b = 21;
    for (let i = 0; i < 40; i++) {
      const c = (a + b) / 2, up = direction(c, window.MAP_CENTER.lat, window.MAP_CENTER.lon).y;
      if (Math.asin(up) / RAD > elDeg) a = c; else b = c;
    }
    return a;
  }

  const U = {
    uTodOn: { value: 0 },                          // 0 — обычный день, шейдеры работают как раньше
    uTodSun: { value: new THREE.Vector3(0, 1, 0) }, // солнце в осях Тель-Авива; местная высота считается в точке
    uTodMoon: { value: new THREE.Vector3(0, -1, 0) },
    uTodFire: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) }, // пламя двигателей у земли: место и радиус света
    uTodCity: { value: 0 },                        // насколько ярок город под камерой, 0..1
    uTodDip: { value: 0 },                         // насколько ниже из-за высоты камеры лежит край Земли, градусы
    uSunView: { value: new THREE.Vector3(0, 1, 0) }, // где солнце видно с высоты камеры; uHazeSunDir — то же солнце для земли под ней
    uZoneDim: { value: 0 },                        // насколько приглушены зоны обороны: 0 днём, 1 ночью
    uNlOn: { value: 0 },
    uNlNear: { value: 0 },                         // радиус отдельных фонарей вокруг камеры: внутри него россыпь из шейдера гаснет
    uTodPath: { value: 1 },                        // дорожка солнца на воде: 0, если солнце над водой закрыто горами
    uNlWide: { value: null },
    uNlLev: { value: null },
    uNlWideR: { value: new THREE.Vector4() },
    uNlLevR: { value: new THREE.Vector4() }
  };
  window.DAYTIME_UNIFORMS = U; // свет вспышек на земле (sky-flash.js)

  // Куда светит луна ночью: в шейдерах дыма и облаков хватает одного направления на всю карту
  const MOON = direction(eveningHour(CFG.nightElDeg), window.MAP_CENTER.lat, window.MAP_CENTER.lon, 90).normalize();
  const f4 = (v) => v.toFixed(4);

  // ── Общие функции шейдеров. Всё следует из направления солнца, поэтому отдельных настроек им не нужно ──
  const GLSL = `
uniform float uTodDip;
// 0 — обычный день (картинка прежняя), 1 — низкое солнце, сумерки, ночь
float todK(vec3 sun) { return 1.0 - smoothstep(0.10, 0.30, sun.y); }
float todDeg(float s) { return degrees(asin(clamp(s, -1.0, 1.0))); }
// Цвет неба: rd — луч, e — синус угла над горизонтом, km — высота камеры
vec3 todSky(vec3 rd, float e, vec3 sun, float km) {
  float az = clamp(dot(rd.xz, sun.xz) / max(length(rd.xz) * length(sun.xz), 1e-5), -1.0, 1.0) * smoothstep(0.0, 0.45, length(rd.xz)); // в зените и прямо под камерой сторон света нет
  // С высоты край Земли далеко: в стороне солнца там ещё светло, в обратной уже ночь
  float el = todDeg(sun.y) + uTodDip * az, low = max(-el, 0.0);
  float a = 0.5 + 0.5 * az;
  float k = pow(a, 5.0), w = pow(a, 60.0), sp = smoothstep(8.0, 60.0, km);
  // Рыжая полоса тоньше с каждым градусом под горизонтом
  float x = max(e, 0.0) * mix(1.0, 3.4, sp) * (1.0 + 0.09 * low);
  vec3 lo = mix(mix(vec3(0.20, 0.22, 0.36), vec3(1.05, 0.50, 0.17), k), vec3(1.20, 0.66, 0.25), w * 0.6 * exp(-low * 0.5));
  vec3 mid = mix(vec3(0.13, 0.17, 0.34), vec3(0.62, 0.30, 0.30), k);
  float noon = smoothstep(3.0, 16.0, el) * sp; // с орбиты под высоким солнцем воздух у края голубой, а не рыжий
  lo = mix(lo, vec3(0.62, 0.66, 0.74), noon * 0.75);
  mid = mix(mid, vec3(0.20, 0.36, 0.66), noon * 0.75);
  vec3 hi = mix(vec3(0.060, 0.112, 0.255), vec3(0.11, 0.17, 0.345), k);
  vec3 top = mix(vec3(0.030, 0.070, 0.175), vec3(0.002, 0.004, 0.013), sp);
  vec3 c = mix(lo, mid, smoothstep(0.0, 0.075, x));
  c = mix(c, hi, smoothstep(0.04, 0.20, x));
  c = mix(c, top, smoothstep(0.14, 0.62, x));
  // Напротив солнца: розовый пояс, под ним сизая тень Земли; она поднимается, пока солнце уходит вниз
  float belt = radians(1.5 + low) + 0.075, anti = pow(1.0 - a, 2.0) * exp(-low * 0.35) * (1.0 - sp);
  c += vec3(0.17, 0.075, 0.075) * anti * exp(-pow((e - belt) / 0.075, 2.0));
  c *= 1.0 - 0.30 * anti * smoothstep(belt, belt - 0.08, e);
  float t = clamp(1.0 - low / 18.0, 0.0, 1.0), dim = mix(t * t * t * t, t * t * t, k);
  vec3 night = mix(vec3(0.066, 0.094, 0.158), vec3(0.022, 0.038, 0.086), smoothstep(0.0, 0.55, x)) * (1.0 - 0.95 * sp);
  return c * dim + night * (1.0 - dim);
}
// Плёночное сжатие: яркое уходит в тон, а не в плоский жёлтый
vec3 todSoft(vec3 c) { return mix(c, 1.0 - exp(-c * 1.25), smoothstep(0.35, 1.1, max(c.r, max(c.g, c.b)))); }
// Теплое сияние вокруг солнца
vec3 todGlow(float deg, float el) {
  return vec3(1.0, 0.60, 0.28) * (0.70 * exp(-deg / 1.1) + 0.32 * exp(-deg / 5.0) + 0.13 * exp(-deg / 16.0)) * smoothstep(-5.0, 0.5, el);
}
// То же сияние для неба: a — доля. Оно замещает синеву, а не складывается с ней, иначе вокруг солнца розовое кольцо
vec4 todAura(float deg, float el) {
  float a = 0.62 * exp(-deg / 1.6) + 0.42 * exp(-deg / 5.5) + 0.20 * exp(-deg / 15.0);
  a = (1.0 - exp(-a * 1.25)) * smoothstep(-5.0, 0.5, el);
  vec3 c = mix(vec3(1.0, 0.50, 0.20), vec3(1.0, 0.72, 0.36), smoothstep(0.12, 0.45, a));
  return vec4(mix(c, vec3(1.0, 0.88, 0.62), smoothstep(0.45, 0.78, a)), a);
}
// Свет на белом дыме или облаке: n — нормаль, ray — от камеры до точки, km — высота точки.
// Наверху солнце видно дольше: внизу уже темно, а след на большой высоте ещё горит
vec3 todIllum(vec3 n, vec3 sun, vec3 ray, float km) {
  float el = todDeg(dot(normalize(vec3(ray.x, ${R_UNITS.toFixed(2)}, ray.z)), sun));
  float see = el + degrees(acos(6371.0 / (6371.0 + max(km, 0.0))));
  vec3 s = mix(vec3(1.0, 0.36, 0.13), vec3(1.0, 0.76, 0.54), smoothstep(-0.3, 4.0, see));
  s = mix(s, vec3(1.0, 0.97, 0.92), smoothstep(4.0, 14.0, see)) * smoothstep(-0.9, 1.2, see);
  float t = clamp(1.0 + min(el, 0.0) / 16.0, 0.0, 1.0);
  float moon = clamp(dot(n, vec3(${f4(MOON.x)}, ${f4(MOON.y)}, ${f4(MOON.z)})) * 0.6 + 0.4, 0.0, 1.0);
  vec3 sky = mix(vec3(0.074, 0.092, 0.142) + vec3(0.110, 0.130, 0.175) * moon, mix(vec3(0.30, 0.34, 0.50), vec3(0.62, 0.70, 0.84), smoothstep(0.0, 14.0, el)), t * t * t);
  return min(sky + s * (0.20 + 0.62 * clamp(dot(n, sun) * 0.6 + 0.4, 0.0, 1.0)), vec3(1.0));
}`;

  // ── Земля, море и огни городов: только для шейдера карты ──
  const GROUND = `
uniform float uTodOn, uNlOn, uNlNear, uTodPath;
uniform vec3 uTodSun, uTodMoon, uSunView;
uniform sampler2D uNlWide, uNlLev;
uniform vec4 uNlWideR, uNlLevR;
uniform vec4 uTodFire[4];
float nlHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float todLocal(vec3 p) { return todDeg(dot(normalize(vec3(p.x, ${R_UNITS.toFixed(2)}, p.z)), uTodSun)); }
vec3 todLand(vec3 c, vec3 p, vec3 ray, float el) {
  float a = 0.5 + 0.5 * dot(ray.xz, uHazeSunDir.xz) / max(length(ray) * length(uHazeSunDir.xz), 1e-5); // прямо под камерой сторон света нет: оттенок там средний, иначе под ней ехало бы пятно
  vec3 g = pow(max(c, 0.0), vec3(1.35));
  float t = clamp(1.0 + min(el, 0.0) / 14.0, 0.0, 1.0);
  g = mix(vec3(dot(g, vec3(0.30, 0.59, 0.11))), g, mix(0.38, 0.82, t)); // при луне глаз почти не различает цвета
  vec3 lit = mix(vec3(0.30, 0.36, 0.62), vec3(0.95, 0.62, 0.46), a * a) * mix(0.62, 1.15, smoothstep(0.0, 9.0, el)) * t * t;
  vec3 moon = vec3(0.205, 0.240, 0.330) * (0.55 + 0.9 * max(uTodMoon.y, 0.0));
  return mix(c, g * (lit + moon), 1.0 - smoothstep(3.0, 17.0, el));
}
float nlAt(vec2 p, float blur) {
  vec2 a = p * uNlLevR.zw + uNlLevR.xy, b = p * uNlWideR.zw + uNlWideR.xy;
  float in1 = step(0.0, min(min(a.x, a.y), min(1.0 - a.x, 1.0 - a.y))), in2 = step(0.0, min(min(b.x, b.y), min(1.0 - b.x, 1.0 - b.y)));
  float v1 = texture2D(uNlLev, a, blur).r, v2 = texture2D(uNlWide, b, blur).r;
  return mix(v2 * in2, v1, in1);
}
// Россыпь огней: по одному на ячейку земли, на экране каждый круглый и не мельче пикселя
vec3 nlGrid(vec2 p, mat2 inv, float cell, float E) {
  vec2 q = p / cell, i = floor(q);
  float h = nlHash(mod(i, 4096.0) + 0.5), h2 = nlHash(mod(i, 4096.0) + 17.5);
  if (h > E * 1.25) return vec3(0.0);
  vec2 o = (i + 0.16 + 0.68 * vec2(fract(h * 97.0), h2) - q) * cell;
  vec2 s = inv * o;
  float d = dot(s, s);
  vec3 col = h2 < 0.62 ? vec3(1.0, 0.60, 0.26) : (h2 < 0.88 ? vec3(1.0, 0.82, 0.56) : vec3(0.82, 0.92, 1.0));
  return col * exp(-d * 0.75) * (0.35 + 0.9 * fract(h2 * 31.0));
}
// Три редкие решётки, повёрнутые друг к другу: рядов не видно. Районы разной яркости, между ними тёмные пятна
vec3 nlDots(vec2 p, mat2 inv, float cell, float E) {
  float v = texture2D(uSeaNoise, p * 0.31 + 0.17).r * 0.6 + texture2D(uSeaNoise, p.yx * 1.13).r * 0.4;
  float e = E * mix(0.12, 0.75, smoothstep(0.36, 0.62, v));
  const mat2 A = mat2(0.829, 0.559, -0.559, 0.829), B = mat2(0.423, -0.906, 0.906, 0.423);
  // точка экрана поворачивается вместе с решёткой, поэтому огни остаются круглыми
  return nlGrid(p, inv, cell, e) + nlGrid(A * p + 5.1, inv * mat2(0.829, -0.559, 0.559, 0.829), cell * 1.13, e) + nlGrid(B * p + 9.7, inv * mat2(0.423, 0.906, -0.906, 0.423), cell * 0.91, e);
}
vec3 todLights(vec3 p, float el, float land) {
  float on = smoothstep(3.0, -6.0, el) * uNlOn;
  vec2 dx = dFdx(p.xz), dy = dFdy(p.xz);
  float f0 = max(length(dx), length(dy));
  float E = nlAt(p.xz, 0.0) * land;
  float halo = f0 > 0.02 ? nlAt(p.xz, 2.5) : 0.0; // издали вокруг города видно сияние, над водой тоже
  float onW = smoothstep(5.0, -4.0, el) * uNlOn; // издали города зажигаются раньше и плавно, без границы «горит — не горит»
  if (onW * max(E, halo) < 0.004) return vec3(0.0);
  float det = dx.x * dy.y - dx.y * dy.x;
  float f = max(sqrt(abs(det)), max(length(dx), length(dy)) * 0.25) + 1e-6;
  mat2 inv = mat2(dy.y, -dx.y, -dy.x, dx.x) / (abs(det) < 1e-14 ? 1e-14 : det);
  // Вблизи горят отдельные огни, издали город светится пятном
  float far = smoothstep(0.004, 0.12, f);
  float near = uNlNear > 0.0 ? smoothstep(0.55 * uNlNear, uNlNear, distance(p, uHazeCamPos)) : 1.0;
  // Издали в сумерках первыми загораются самые яркие кварталы, а не весь город бледным пятном
  float Ef = clamp((E - (1.0 - onW) * 0.55) / (0.45 + 0.55 * onW), 0.0, 1.0), hf = clamp((halo - (1.0 - onW) * 0.40) / (0.60 + 0.40 * onW), 0.0, 1.0);
  float onF = onW * (1.6 - 0.6 * onW);
  vec3 c = mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.80, 0.56), E * E) * pow(E, 1.35) * mix(0.09, 0.24, near) * (1.0 - far) * on;
  c += mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.80, 0.56), Ef * Ef) * (pow(Ef, 2.4) * 1.05 + 0.06 * Ef) * far * onF;
  c += (vec3(1.0, 0.50, 0.17) * hf * hf * 0.26 + vec3(1.0, 0.80, 0.52) * smoothstep(0.70, 1.0, Ef) * 0.22) * far * smoothstep(0.02, 0.2, f) * onF;
  float l = log2(max(f * 5.0, 0.011) / 0.011), n = floor(l), b = smoothstep(0.0, 1.0, l - n);
  if (far < 1.0 && near > 0.0) c += near * (nlDots(p.xz + 3.7 * n, inv, 0.011 * exp2(n), E) * (1.0 - b) + nlDots(p.xz + 3.7 * (n + 1.0), inv, 0.011 * exp2(n + 1.0), E) * b) * (1.0 - far) * 1.15 * on;
  return c;
}
// Свет пламени на земле и воде
vec3 todFires(vec3 c, vec3 p) {
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    float R = uTodFire[i].w;
    if (R <= 0.0) continue;
    vec3 d = uTodFire[i].xyz - p;
    float r2 = dot(d, d);
    s += R * R * (max(d.y, 0.0) + 0.12 * R) / (sqrt(r2) * (r2 + 0.10 * R * R) + 0.03 * R * R * R);
  }
  return (c * 0.85 + 0.03) * vec3(1.0, 0.60, 0.30) * (1.0 - exp(-s * 0.55)) * 1.3;
}
// Рябь: слой шума всегда такого размера, чтобы его повтор занимал сотни точек экрана. Прежние слои с постоянным шагом
// вдали повторялись каждые 13 точек и складывались в плетёный узор с горизонтальными линиями
float todRip(vec2 p, float f) {
  const mat2 A = mat2(0.829, 0.559, -0.559, 0.829), B = mat2(0.276, -0.961, 0.961, 0.276);
  return (texture2D(uSeaNoise, A * p * f + 0.13).r + texture2D(uSeaNoise, B * p * f * 1.37 + 0.71).r) * 0.5;
}
float todWaves(vec2 p) {
  float px = max(length(dFdx(p)), 1e-6);
  float l = clamp(-log2(px * 420.0), -6.0, 5.5), n = floor(l), b = smoothstep(0.0, 1.0, l - n);
  float fine = mix(todRip(p + 3.7 * n, exp2(n)), todRip(p + 3.7 * (n + 1.0), exp2(n + 1.0)), b);
  float big = mix(0.5, todRip(p + 9.1, 0.37), smoothstep(150.0, 500.0, 1.0 / (0.37 * px)));
  return (fine * 1.5 + big) / 1.25 - 1.0;
}
vec3 todSea(vec3 c, vec3 ray, vec3 v, vec3 n, float fr, float a0, float calm, vec2 sp) {
  float el = todLocal(vHazeWorld), t = clamp(1.0 + min(el, 0.0) / 14.0, 0.0, 1.0);
  vec3 r = reflect(-v, n);
  vec3 sea = c * (vec3(0.16, 0.20, 0.32) * t * t + vec3(0.085, 0.115, 0.175)) + todSky(r, max(r.y, 0.0), uHazeSunDir, 0.0) * (0.10 + 0.72 * fr) + vec3(0.018, 0.030, 0.056) * (1.0 - t); // ночью вода отражает и небо над головой
  // Волны: чем дальше, тем ровнее (мип-уровни шума сами сходятся к среднему)
  float wv = todWaves(sp);
  wv /= 1.0 + 0.10 * length(ray); // с высоты рябь сливается, иначе виден повтор рисунка
  sea *= 1.0 + 0.5 * wv;
  // Дорожка света под солнцем
  float az = acos(clamp(dot(normalize(ray.xz), normalize(uSunView.xz)), -1.0, 1.0)); // ровно под видимым солнцем
  // С высоты дорожка шире и мягче и лежит там, где вода отражает солнце к камере, а не тянется под неё столбом
  float hi = smoothstep(8.0, 60.0, uHazeCamAltKm), wd = 1.0 + 1.6 * hi;
  float band = exp(-pow(az / (0.05 * wd), 2.0)) * mix(0.95, 0.22, hi) + exp(-pow(az / (0.15 * wd), 2.0)) * mix(0.42, 0.34, hi) + exp(-pow(az / 0.45, 2.0)) * 0.10;
  band *= mix(1.0, exp(-pow((todDeg(-normalize(ray).y) - max(el, 0.0)) / 15.0, 2.0)), hi);
  float up = smoothstep(-2.0, 0.6, el) * (1.0 - smoothstep(0.05, 1.1, -normalize(ray).y));
  sea += vec3(1.0, 0.50, 0.20) * up * uTodPath * band * (0.40 * (1.0 + 0.9 * wv) + 1.1 * smoothstep(0.15, 1.3, 1.5 * wv + band * 0.8));
  // Лунная дорожка: слабая, холодная
  if (uTodMoon.y > 0.0) {
    float hn = max(dot(normalize(v + uTodMoon), n), 1e-3), q = (1.0 - hn * hn) / (hn * hn);
    sea += vec3(0.55, 0.64, 0.85) * exp(-q / mix(0.020, 0.045, calm)) * 0.16 * (1.0 + 1.4 * wv) * (1.0 - t);
  }
  // Огни берега тянутся по воде дорожками
  float ln = smoothstep(2.0, -7.0, el) * uNlOn * smoothstep(0.02, 0.30, fr);
  if (ln > 0.01) {
    vec2 d = normalize(ray.xz);
    float s = nlAt(vHazeWorld.xz + d * 0.15, 0.0) + nlAt(vHazeWorld.xz + d * 0.45, 0.0) * 0.7 + nlAt(vHazeWorld.xz + d * 1.0, 0.0) * 0.4;
    // Полосы разной ширины и яркости; рябь сдвигает и рвёт каждую по-своему
    float km = length(ray), up2 = log2(max(-normalize(ray).y, 1e-3)) * 9.0; // шаг ряби по высоте кадра, а не по земле
    float w1 = texture2D(uSeaNoise, vec2(atan(d.x, d.y) * 17.0, up2 * 0.61) + uHazeCamPos.xz * 0.07).r - 0.5;
    float az = atan(d.x, d.y) * 95.0 + w1 * 1.1, az2 = az * 2.7 + 5.0 + w1;
    float h1 = nlHash(vec2(floor(az), 3.0)), h2 = nlHash(vec2(floor(az2), 8.0));
    float st = pow(h1, 3.0) * pow(1.0 - abs(fract(az) * 2.0 - 1.0), 1.5) + 0.6 * pow(h2, 4.0) * (1.0 - abs(fract(az2) * 2.0 - 1.0));
    float brk = texture2D(uSeaNoise, vec2(az * 0.045, up2 * 1.7)).r * 0.6 + texture2D(uSeaNoise, vec2(az * 0.021, up2 * 4.1)).r * 0.4;
    float chop = 0.25 + 0.75 * smoothstep(0.32, 0.68, brk + 0.25 * wv);
    vec3 hue = mix(vec3(1.0, 0.58, 0.26), vec3(1.0, 0.86, 0.66), nlHash(vec2(floor(az), 11.0)));
    sea += (vec3(1.0, 0.64, 0.33) * 0.055 + hue * st * chop * 0.75) * s * ln;
  }
  return todSoft(max(sea, 0.0));
}`;

  // Звёзды и луна: купол вокруг камеры сразу после неба, до карты
  const SKY_FRAG = `
    precision highp float;
    uniform vec3 uSun, uMoon, uSunView;
    uniform float uCamAltKm, uInCloud, uCity, uPx;
    varying vec3 vRd;
    float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    void main() {
      vec3 rd = normalize(vRd);
      float e = rd.y + hazeHorizon(uCamAltKm), el = todDeg(uSun.y);
      if (e < 0.0) discard;
      float space = smoothstep(12.0, 60.0, uCamAltKm);
      float dark = max(smoothstep(-3.0, -13.0, el), space * smoothstep(0.02, 0.20, e));
      // рядом с солнцем звёзды тонут в его сиянии
      dark *= mix(1.0, smoothstep(3.0, 20.0, degrees(acos(clamp(dot(rd, uSunView), -1.0, 1.0)))), smoothstep(-0.03, 0.02, uSunView.y + hazeHorizon(uCamAltKm)));
      vec3 c = vec3(0.062, 0.040, 0.026) * uCity * smoothstep(0.0, 0.07, e) * exp(-e * 5.0) * smoothstep(2.0, -10.0, el); // зарево над городом
      vec3 p = rd * 230.0, i = floor(p);
      // из Израиля из-за городского света видна лишь горстка ярких звёзд, над большим городом ещё меньше; в космосе — вся россыпь
      float r = h3(i), first = mix(mix(0.9965, 0.9986, uCity), mix(0.968, 0.992, uCity), space);
      if (r > first) {
        vec3 o = vec3(h3(i + 3.0), h3(i + 7.0), h3(i + 11.0)) * 0.6 + 0.2;
        float m = (r - first) / (1.0 - first), tint = h3(i + 19.0);
        vec3 col = tint < 0.2 ? vec3(1.0, 0.82, 0.62) : (tint < 0.7 ? vec3(0.95, 0.96, 1.0) : vec3(0.74, 0.84, 1.0));
        c += col * smoothstep(max(0.17, uPx * 1.45), 0.02, length(fract(p) - o)) * (0.26 + 1.25 * pow(m, 3.5)) * dark * mix(1.3 * smoothstep(0.06, 0.50, e), 1.0, space); // у горизонта их гасит засветка
      }
      // Луна: первая четверть, освещён бок, обращённый к солнцу
      float md = degrees(acos(clamp(dot(rd, uMoon), -1.0, 1.0)));
      if (uMoon.y > -0.05 && md < 14.0) {
        float mr = 0.36, vis = smoothstep(-0.01, 0.02, e) * smoothstep(3.0, -6.0, el);
        if (md < mr) {
          vec3 x = normalize(rd - uMoon * dot(rd, uMoon) + 1e-6), nn = normalize(x * md / mr - uMoon * sqrt(max(1.0 - md * md / (mr * mr), 0.0)));
          float day = smoothstep(-0.03, 0.22, dot(nn, uSun));
          float sea = 0.82 + 0.18 * sin(nn.x * 9.0 + 2.0) * sin(nn.y * 7.0) * sin(nn.z * 8.0 + 1.0);
          c = mix(c, vec3(1.0, 0.97, 0.88) * day * sea + 0.012, smoothstep(mr, mr * 0.93, md) * vis);
        }
        c += vec3(0.62, 0.72, 0.95) * (0.24 * exp(-md / 0.8) + 0.060 * exp(-md / 4.5)) * vis * (1.0 - space) * smoothstep(14.0, 9.0, md);
      }
      gl_FragColor = vec4(c * (1.0 - uInCloud), 1.0);
    }`;

  // Отдельные фонари вокруг камеры: точки вдоль улиц, густота по карте огней, берег по маске воды.
  // Земля поделена на клетки 4 × 4 км; за кадр собирается несколько, вдали в клетке рисуется только часть точек
  class StreetLights {
    constructor(engine) {
      this.e = engine;
      this.size = 1;
      this.radius = engine.touchUi ? 4 : 7;
      this.perCell = engine.touchUi ? 60 : 105; // огней на самый яркий квадрат 500 × 500 м
      this.cells = new Map();
      this.u = { uPx: { value: 1 }, uGain: { value: 0 }, uR: { value: this.radius } };
      this.group = new THREE.Group();
      this.group.visible = false;
      engine.scene.add(this.group);
      this.mat = new THREE.ShaderMaterial({
        uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          attribute vec3 kol;
          uniform float uPx, uGain, uR;
          varying vec3 vK;
          void main() {
            vec4 v = modelViewMatrix * vec4(position, 1.0);
            vec4 g = projectionMatrix * v;
            float d = length(v.xyz), km = d * 4.0, s = uPx * 13.0 / max(km, 0.05);
            gl_PointSize = clamp(s, 3.0 * uPx, 6.5 * uPx);
            vK = kol * kol * uGain * min(1.0, 0.50 + s * 0.3) * exp(-km / 40.0) * smoothstep(0.1, 0.5, km) * (1.0 - smoothstep(0.62 * uR, uR, d));
            // глубина чуть ближе к камере: плитки карты местами лежат выше фонаря
            gl_Position = projectionMatrix * vec4(v.xyz * 0.965, 1.0);
            #include <logdepthbuf_vertex>
            gl_Position = g;
          }`,
        fragmentShader: `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          varying vec3 vK;
          void main() {
            #include <logdepthbuf_fragment>
            vec2 p = gl_PointCoord * 2.0 - 1.0;
            float d = dot(p, p);
            if (d > 1.0) discard;
            gl_FragColor = vec4(vK * exp(-d * 3.5) * (1.0 - d) * 2.4, 1.0);
          }`
      });
    }

    // Карты огней и воды на процессоре, только область Израиля и соседей в полном размере
    load(U) {
      const read = (tex, w, h) => {
        const c = document.createElement('canvas'), g = c.getContext('2d');
        c.width = w; c.height = h;
        g.drawImage(tex, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h);
        for (let i = 0; i < out.length; i++) out[i] = d[i * 4];
        return { d: out, w, h };
      };
      const near = U.uNlLev.value.image, wide = U.uNlWide.value.image;
      this.maps = [[read(near, near.width, near.height), U.uNlLevR.value], [read(wide, wide.width / 2, wide.height / 2), U.uNlWideR.value]];
      const img = new Image();
      img.onload = () => { this.coast = [read(img, img.width, img.height), coastRect()]; this._clear(); };
      img.src = 'tiles/night-coast.png?v=1';
    }

    _at([m, r], x, z) {
      const u = (x * r.z + r.x) * m.w - 0.5, v = (z * r.w + r.y) * m.h - 0.5, i = Math.floor(u), j = Math.floor(v);
      if (i < 0 || j < 0 || i >= m.w - 1 || j >= m.h - 1) return -1;
      const a = u - i, b = v - j, o = j * m.w + i, d = m.d;
      return ((d[o] * (1 - a) + d[o + 1] * a) * (1 - b) + (d[o + m.w] * (1 - a) + d[o + m.w + 1] * a) * b) / 255;
    }

    _build(ix, iz) {
      const S = this.size, N = 8, step = S / N, M = 0.25 / 1000, x0 = ix * S, z0 = iz * S;
      let seed = ((ix * 73856093) ^ (iz * 19349663)) >>> 0;
      const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const light = (x, z) => { const v = this._at(this.maps[0], x, z); return v < 0 ? Math.max(0, this._at(this.maps[1], x, z)) : v; };
      const pos = [], col = [];
      // высота земли по сетке 9 × 9, между узлами плавно
      let H = null;
      const ground = (x, z) => {
        if (!H) { H = []; for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) H.push(Math.max(0, this.e.getTerrainY(x0 + i * step, z0 + j * step))); }
        const u = Math.min(N - 1e-6, Math.max(0, (x - x0) / step)), v = Math.min(N - 1e-6, Math.max(0, (z - z0) / step)), i = u | 0, j = v | 0, a = u - i, b = v - j, o = j * (N + 1) + i;
        return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + N + 1] * (1 - a) + H[o + N + 2] * a) * b;
      };
      const town = [0, 1, 2, 3].map(() => { const t = rnd() * 1.57; return [Math.cos(t), Math.sin(t)]; }); // свой поворот улиц у каждого района
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const E = light(x0 + (i + 0.5) * step, z0 + (j + 0.5) * step);
        if (E < 0.03) continue;
        const [c, s] = town[(j >= N / 2 ? 2 : 0) + (i >= N / 2 ? 1 : 0)], n = Math.round(this.perCell * Math.pow(E, 0.85) + rnd() * 0.8);
        for (let k = 0; k < n; k++) {
          let x = x0 + (i + rnd()) * step, z = z0 + (j + rnd()) * step;
          if (rnd() < 0.74) { // вдоль улиц
            const main = rnd() < 0.3, w = main ? 0.075 : 0.026;
            let u = x * c + z * s, v = -x * s + z * c;
            if (rnd() < 0.5) u = Math.round(u / w) * w; else v = Math.round(v / w) * w;
            x = u * c - v * s; z = u * s + v * c;
          }
          if (light(x, z) < 0.05 + 0.10 * rnd()) continue;
          if (this.coast) { const w = this._at(this.coast, x, z); if (w > 0.45) continue; }
          pos.push(x - x0, ground(x, z) + (4 + rnd() * 14) * M, z - z0);
          const t = rnd(), b = Math.sqrt(0.25 + 0.75 * rnd() ** 3), q = t < 0.60 ? [1, 0.78, 0.52] : t < 0.88 ? [1, 0.91, 0.77] : [0.89, 0.96, 1];
          col.push(q[0] * b * 255, q[1] * b * 255, q[2] * b * 255);
        }
      }
      if (!pos.length) return null;
      // вперемешку: вдали рисуется только начало списка
      const total = pos.length / 3, P = new Float32Array(pos.length), K = new Uint8Array(pos.length), idx = Array.from({ length: total }, (_, i) => i);
      for (let i = total - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0, t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
      idx.forEach((a, b) => { for (let k = 0; k < 3; k++) { P[b * 3 + k] = pos[a * 3 + k]; K[b * 3 + k] = col[a * 3 + k]; } });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      g.setAttribute('kol', new THREE.BufferAttribute(K, 3, true));
      const m = new THREE.Points(g, this.mat);
      m.position.set(x0, 0, z0);
      m.renderOrder = 13.95; // после карты и линий, до облаков, дыма и техники
      m.raycast = () => {};
      m.userData.total = total;
      return m;
    }

    _drop(key) {
      const m = this.cells.get(key);
      if (m) { this.group.remove(m); m.geometry.dispose(); }
      this.cells.delete(key);
    }
    _clear() { for (const k of [...this.cells.keys()]) this._drop(k); }

    update(on, cam) {
      const e = this.e, agl = cam.y, high = 1 - Math.min(1, Math.max(0, (agl - 2.2) / 1.6)); // выше ~9–15 км хватает россыпи из шейдера
      on = on && high > 0 && !!this.maps;
      this.group.visible = on;
      U.uNlNear.value = on ? this.radius * high : 0;
      if (!on) { if (U.uTodOn.value < 0.5) this.ready = 0; if (this.cells.size && (!this.maps || agl > 8 || U.uTodOn.value < 0.5)) this._clear(); return; }
      const el = Math.asin(e.atmosphereUniforms.uSunDir.value.y) / RAD;
      this.u.uGain.value = Math.min(1, Math.max(0, (3 - el) / 8)) * high * U.uNlOn.value * this.ready;
      this.u.uPx.value = Math.max(0.6, e.canvas.height / 1080);
      const S = this.size, R = this.radius, cx = Math.floor(cam.x / S), cz = Math.floor(cam.z / S), r = Math.ceil(R / S);
      const todo = [];
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        const ix = cx + i, iz = cz + j, d = Math.hypot((ix + 0.5) * S - cam.x, (iz + 0.5) * S - cam.z);
        if (d > R + 0.7 * S) continue;
        const key = ix + ',' + iz, m = this.cells.get(key);
        if (m === undefined) todo.push([d, ix, iz, key]);
        else if (m) m.geometry.setDrawRange(0, Math.ceil(m.userData.total * Math.min(1, 2.6 / Math.max(d, 0.1))));
      }
      const near = todo.some((q) => q[0] < 0.5 * R); // пока соседние клетки не готовы, фонари не показываются кусками
      this.ready = Math.min(1, Math.max(0, (this.ready || 0) + (near && !(this.ready > 0.99) ? 0 : 0.012)));
      if (todo.length) { // ближние клетки первыми, не дольше 3 мс за кадр
        todo.sort((a, b) => a[0] - b[0]);
        const t0 = performance.now();
        for (const [, ix, iz, key] of todo) {
          const m = this._build(ix, iz);
          this.cells.set(key, m);
          if (m) this.group.add(m);
          if (performance.now() - t0 > 3) break;
        }
      }
      if (this.cells.size > 4 * (R + 2) * (R + 2)) {
        for (const k of [...this.cells.keys()]) { const [x, z] = k.split(',').map(Number); if (Math.hypot(x + 0.5 - cam.x / S, z + 0.5 - cam.z / S) > R / S + 2) this._drop(k); }
      }
    }
  }
  function coastRect() {
    const [z, x0, y0, x1, y1] = CFG.lights.coast, a = window.tileToLatLonBounds(z, x0, y0), b = window.tileToLatLonBounds(z, x1 - 1, y1 - 1);
    const p = window.latLonToXZ(a.latTop, a.lonLeft), q = window.latLonToXZ(b.latBottom, b.lonRight);
    return new THREE.Vector4(-p.x / (q.x - p.x), -p.z / (q.z - p.z), 1 / (q.x - p.x), 1 / (q.z - p.z));
  }

  class DayTime {
    constructor(engine, haze, colorGlsl) {
      this.e = engine;
      this.haze = haze;
      this.mode = 'day';
      this.daySun = haze.uHazeSunDir.value.clone(); // дневное солнце стоит где стояло
      this.world = new THREE.Vector3();
      this.moon = new THREE.Vector3();
      this.go = null; // идёт смена времени суток: солнце едет от старого места к новому
      this.bend = 0; // доля поправки на круглую Землю: у дневного солнца её нет
      this.up = new THREE.Vector3();
      this.look = new THREE.Vector3(); this.q = new THREE.Quaternion();
      this.lamps = null;
      this.streets = new StreetLights(engine);
      this.cpu = null; // огни широкой карты для процессора: засветка неба над городом
      const mat = new THREE.ShaderMaterial({
        uniforms: { uSun: haze.uHazeSunDir, uMoon: { value: new THREE.Vector3(0, -1, 0) }, uCamAltKm: haze.uHazeCamAltKm, uInCloud: haze.uHazeInCloud, uCity: U.uTodCity, uPx: { value: 0.1 }, uTodDip: U.uTodDip, uSunView: U.uSunView },
        vertexShader: 'varying vec3 vRd; void main() { vRd = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 100.0, 1.0); }',
        fragmentShader: SKY_FRAG.replace('varying vec3 vRd;', 'varying vec3 vRd;\n' + colorGlsl),
        side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
      });
      const m = (this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat));
      m.frustumCulled = false;
      m.renderOrder = -9.44; // после неба и солнца, до карты
      m.visible = false;
      engine.scene.add(m);
      if (!engine.touchUi) { // один источник на всё время: число огней не меняется, шейдеры моделей не пересобираются
        this.lamp = new THREE.PointLight(0xffa050, 0, 1, 1.6);
        engine.scene.add(this.lamp);
      }
    }

    // Насколько темно у камеры: 0 — день или закат, 1 — ночь. По нему ярче вспышки перехватов
    night() {
      if (U.uTodOn.value < 0.5) return 0;
      const x = Math.min(1, Math.max(0, (0.06 - this.haze.uHazeSunDir.value.y) / 0.20));
      return x * x * (3 - 2 * x);
    }

    // Закрыто ли солнце горами для воды под камерой: из Эйлата оно уходит за хребет, а не в залив
    _path(cam) {
      const s = this.haze.uHazeSunDir.value, h = Math.hypot(s.x, s.z) || 1, K = window.KM_TO_UNITS || 0.25;
      // Загораживают ли солнце горы, смотрим от самой камеры. Раньше считали от земли под ней: с высоты в 20 км холм внизу
      // гасил всю дорожку, и при каждом движении она то пропадала, то появлялась
      let block = -90;
      const up = Math.max(0, cam.y / K);
      for (let km = 1; km < 45; km *= 1.22) {
        const y = this.e.getTerrainY(cam.x + (s.x / h) * km * K, cam.z + (s.z / h) * km * K) / K;
        block = Math.max(block, Math.atan2(y - up - (km * km) / 12742, km) / RAD);
      }
      const el = Math.asin(s.y) / RAD + U.uTodDip.value;
      this.pathTo = Math.min(1, Math.max(0, (el - block + 0.35) / 0.7));
    }

    // mode: 'day' | 'sunset' | 'night'
    set(mode, now) {
      if (!['day', 'sunset', 'night'].includes(mode)) mode = 'day';
      if (mode === this.mode) return mode;
      const was = this.go || this.mode !== 'day', c = window.MAP_CENTER;
      if (!was) { this.world.copy(this.daySun).normalize(); this.moon.copy(MOON); this.bend = 1; }
      const to = this.daySun.clone().normalize(), moon = this.moon.clone();
      if (mode !== 'day') {
        const h = eveningHour(mode === 'sunset' ? CFG.sunsetElDeg : CFG.nightElDeg);
        to.copy(direction(h, c.lat, c.lon));
        moon.copy(direction(h, c.lat, c.lon, 90)); // первая четверть: луна на 90° восточнее солнца
        this._loadLights();
      }
      this.mode = mode;
      this.go = { t: 0, sec: CFG.changeSec, a: this.world.clone(), b: to, m0: this.moon.clone(), m1: moon, k0: this.bend, k1: 1 };
      if (now) this._step(1e3); // при загрузке страницы ждать нечего
      this.update();
      return mode;
    }
    // Солнце идёт по дуге, всё остальное следует из его положения
    _step(sec) {
      const g = this.go;
      if (!g) return;
      g.t += sec;
      const x = Math.min(1, g.t / g.sec), k = x * x * (3 - 2 * x), q = this.q;
      const arc = (a, b, out) => { q.setFromUnitVectors(a, b); out.copy(a).applyQuaternion(new THREE.Quaternion().slerp(q, k)).normalize(); };
      arc(g.a, g.b, this.world);
      arc(g.m0, g.m1, this.moon);
      this.bend = g.k0 + (g.k1 - g.k0) * k;
      if (x >= 1) this.go = null;
    }

    _film() { return !!(this.e.powerRunning || this.e.trailerRunning || (this.e.power4 && this.e.power4.active)); }
    // Солнце над точкой под камерой. Дневное не опускается ниже 22°: в режиме «День» день на всей карте
    _local(from) {
      const v = (this.tmp || (this.tmp = new THREE.Vector3())).copy(from).applyQuaternion(this.q).normalize();
      const w = Math.min(1, Math.max(0, (Math.asin(from.y) / RAD - 18) / 18)), el = Math.asin(v.y) / RAD, d = (Math.max(el, 22) - el) * w;
      if (d > 0) { const h = Math.hypot(v.x, v.z) || 1, c = Math.cos((el + d) * RAD) / h; v.set(v.x * c, Math.sin((el + d) * RAD), v.z * c); }
      return v;
    }

    // Раз в кадр: солнце и луна над той точкой, где сейчас камера, и свет для моделей
    update() {
      const now0 = performance.now(), dt = Math.min(0.1, Math.max(0, (now0 - (this.at || now0)) / 1000));
      this.at = now0;
      this._step(dt);
      if (this.lights) U.uNlOn.value = Math.min(1, U.uNlOn.value + dt / 1.2); // огни разгораются, а не вспыхивают разом
      const on = (this.mode !== 'day' || this.go) && !this._film(); // все ролики поставлены под дневной свет
      U.uTodOn.value = on ? 1 : 0;
      const sun = this.haze.uHazeSunDir.value, cam = this.e.camera.position;
      if (on) {
        this.up.set(cam.x, R_UNITS, cam.z).normalize();
        this.up.lerp(THREE.Object3D.DefaultUp, 1 - this.bend).normalize();
        this.q.setFromUnitVectors(this.up, THREE.Object3D.DefaultUp);
        sun.copy(this._local(this.world));
        U.uTodSun.value.copy(this.world);
        U.uTodMoon.value.copy(this.moon).applyQuaternion(this.q).normalize();
        this._rise(cam);
        const du = this.dome.material.uniforms, now = performance.now();
        U.uTodCity.value += (this._cityAt(cam) - U.uTodCity.value) * 0.05; // плавно, без скачков по клеткам карты
        du.uPx.value = (230 * 2 * Math.tan((this.e.camera.fov * RAD) / 2)) / Math.max(1, this.e.canvas.height);
        if (!(now - this.pathAt < 400)) { this.pathAt = now; this._path(cam); }
        U.uTodPath.value += (this.pathTo - U.uTodPath.value) * 0.06; // гаснет и загорается плавно
      } else {
        // Днём солнце тоже своё для каждого места; ролики поставлены под прежнее, неподвижное
        if (this._film()) sun.copy(this.daySun);
        else { this.q.setFromUnitVectors(this.up.set(cam.x, R_UNITS, cam.z).normalize(), THREE.Object3D.DefaultUp); sun.copy(this._local(this.daySun)); }
        U.uSunView.value.copy(sun);
        if (this._film()) this.far = null; else this._far(cam, -1);
        U.uTodDip.value = 0;
      }
      U.uZoneDim.value = on ? Math.min(1, Math.max(0, (4 - Math.asin(sun.y) / RAD) / 10)) : 0;
      this._fires(on, sun, cam);
      this.dome.visible = on && this.e.showAtmosphere;
      this.streets.update(on && U.uNlOn.value > 0, cam);
      this._light(on, sun, cam);
    }

    // Подъём камеры открывает то, что с земли уже за горизонтом: солнце и луна стоят выше над краем Земли.
    // Край на экране проведён ближе настоящего (hazeHorizon), поэтому светило сдвигается на разницу
    _rise(cam) {
      const km = Math.max(0, cam.y / (window.KM_TO_UNITS || 0.25)), ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      const dip = (Math.acos(6371 / (6371 + km)) / RAD) * ss(1, 12, km), dist = Math.min(1.6 * Math.sqrt(12742 * km + km * km), 4300);
      const seen = km > 0 ? Math.asin((ss(10, 55, km) * km) / Math.hypot(km, dist)) / RAD : 0;
      // «Закат»: камера отъезжает от Израиля на тысячи километров к востоку, где уже ночь, но с высоты солнце
      // всё равно остаётся над краем Земли, а не пропадает посреди подъёма
      const home = Math.asin(this.world.y) / RAD, keep = ss(15, 120, km) * ss(-12, -2, home), sit = ss(6, 35, km) * ss(-12, -2, home), low = 1 - ss(10, 34, home); // к дню поправка сходит на нет
      const lift = (from, to, k) => {
        const el = Math.asin(Math.min(1, Math.max(-1, from.y))) / RAD, h = Math.hypot(from.x, from.z) || 1;
        // выше 6° над краем светило поднимается всё медленнее: с орбиты оно остаётся в кадре рядом с Землёй
        const real = el + dip, edge = 0.75 + 0.5 * Math.log(1 + Math.exp((real - 0.75) / 0.5)), over = real + (edge - real) * Math.max(k, 0), soft = (a, b) => (over > a ? a + b * (1 - Math.exp((a - over) / b)) : over), near = soft(6, 7) + (soft(1.2, 1.5) - soft(6, 7)) * (k < 0 ? 0 : sit); // на закате солнце и с орбиты стоит у самого края Земли
        const up = (el + (near - seen - el) * ss(0, 1, dip) * (1 - ss(12, 30, el)) * low) * RAD, c = Math.cos(up) / h;
        to.set(from.x * c, Math.sin(up), from.z * c);
        return over - el;
      };
      const drop = lift(this.haze.uHazeSunDir.value, U.uSunView.value, keep);
      U.uTodDip.value = drop * this.bend;
      this._far(cam, Math.sin((0.75 - seen) * RAD));
      lift(U.uTodMoon.value, this.dome.material.uniforms.uMoon.value, -1);
    }

    // Солнце бесконечно далеко: при отъезде и наезде камеры оно стоит на экране на месте, а Земля под ним уходит.
    // Положение для нового места набирается, только пока солнце за кадром: при щипке пальцы всегда чуть поворачивают камеру,
    // и солнце на глазах ползло вверх
    // low — ниже этого видимое солнце не опускается, если по расчёту оно над краем Земли
    _far(cam, low) {
      const S = U.uSunView.value, F = this.far, c = this.e.camera, km = Math.max(0, cam.y / (window.KM_TO_UNITS || 0.25));
      const turnQ = c.quaternion;
      if (!F || F.mode !== this.mode || this.go) { this.far = { mode: this.mode, v: S.clone(), p: cam.clone(), q: turnQ.clone() }; return; }
      const dx = cam.x - F.p.x, dz = cam.z - F.p.z, dy = Math.abs(cam.y - F.p.y), side = Math.hypot(dx, dz), h = Math.max(cam.y, 0.5);
      const turn = F.q.angleTo(turnQ) / RAD, slide = Math.max(0, side - 4 * dy) / h / RAD;
      if (side + dy > 40 + 3 * h) F.v.copy(S); // другое место, а не движение
      F.p.copy(cam); F.q.copy(turnQ);
      const half = Math.tan((c.fov * RAD) / 2), seenIn = this.look.set(0, 0, -1).applyQuaternion(turnQ).angleTo(F.v) < Math.atan(half * Math.hypot(1, c.aspect)) + 3 * RAD;
      if (!seenIn) F.v.lerp(S, 1 - Math.exp(-0.05 * (turn + Math.min(slide, 30)))).normalize();
      const t = Math.min(1, Math.max(0, (km - 15) / 105)), lim = 6 * t * t * (3 - 2 * t) * RAD, off = F.v.angleTo(S); // у земли солнце точно там, где свет
      if (off > lim) F.v.lerp(S, 1 - lim / off).normalize();
      const fl = Math.min(low, S.y);
      if (F.v.y < fl) { const n = Math.hypot(F.v.x, F.v.z) || 1, k = Math.sqrt(1 - fl * fl) / n; F.v.set(F.v.x * k, fl, F.v.z * k); }
      S.copy(F.v);
    }

    // Четыре самых заметных с этой точки двигателя освещают землю, ближайший ещё и установку рядом
    _fires(on, sun, cam) {
      const F = U.uTodFire.value, list = (on && this.e.solidPlume.fires) || [], M = (window.KM_TO_UNITS || 0.25) / 1000;
      const dark = Math.min(1, Math.max(0, (0.12 - sun.y) / 0.22));
      for (const f of list) {
        f.R = (CFG.fireM[f.kind] || 30) * M * Math.sqrt(f.k) * (0.45 + 0.55 * dark);
        f.d = Math.hypot(f.x - cam.x, f.y - cam.y, f.z - cam.z);
      }
      if (list.length > 4) list.sort((a, b) => b.R / (b.d + b.R) - a.R / (a.d + a.R));
      for (let i = 0; i < 4; i++) {
        const f = list[i];
        if (f && f.d < 60) F[i].set(f.x, f.y, f.z, f.R); else F[i].w = 0;
      }
      if (!this.lamp) return;
      const f = list[0];
      if (!f || f.d > 2) { this.lamp.intensity = 0; return; }
      const j = 0.9 + 0.2 * Math.random();
      this.lamp.position.set(f.x, f.y, f.z);
      this.lamp.distance = f.R * 6;
      this.lamp.intensity = 3.2 * dark * j;
    }

    // Тёмные площадки под установками рисуются без света: ночью их цвет приглушается вручную
    _pads(on) {
      if (!this.pads) this.pads = new Map();
      if (on && !(performance.now() - this.padsAt < 1000)) {
        this.padsAt = performance.now();
        this.e.scene.traverse((o) => {
          const m = o.material;
          if (m && m.isMeshBasicMaterial && !this.pads.has(m) && m.color.getHex() === 0x0f172a) this.pads.set(m, [m.color.clone(), m.opacity]);
        });
      }
      const k = on ? 0.12 + 0.5 * Math.max(0, this.shade - 0.07) : 1;
      for (const [m, [c, o]] of this.pads) {
        m.color.copy(c).multiplyScalar(k);
        m.opacity = on ? o * 0.45 : o; // площадка не должна прятать свет пламени на земле
      }
      if (!on) { this.pads.clear(); this.padsAt = NaN; }
    }

    _light(on, sun, cam) {
      const e = this.e, L = this.lamps || (this.lamps = [e.hemiLight, e.sunLight, e.rimLight].map((l) => ({
        l, i: l.intensity, c: l.color.clone(), g: l.groundColor && l.groundColor.clone(), p: l.position.clone()
      })));
      if (!on) {
        if (!this._film()) L[1].l.position.copy(sun).multiplyScalar(400); else if (!this.lit) L[1].l.position.copy(L[1].p);
        if (!this.lit) return;
        this.lit = false;
        for (const { l, i, c, g, p } of L) { l.intensity = i; l.color.copy(c); if (g) l.groundColor.copy(g); if (l !== L[1].l || this._film()) l.position.copy(p); }
        this.shade = 1;
        this._pads(false);
        return;
      }
      this.lit = true;
      const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      const mix = (a, b, k) => a + (b - a) * k;
      const el = Math.asin(sun.y) / RAD, km = Math.max(0, cam.y / (window.KM_TO_UNITS || 0.25));
      const see = el + Math.acos(6371 / (6371 + km)) / RAD; // с высоты солнце видно дольше
      const t = Math.min(1, Math.max(0, 1 + Math.min(el, 0) / 14)), tw = t * t, day = ss(3, 17, el);
      const [hemi, key, rim] = L;
      hemi.l.intensity = mix(mix(0.26, 0.50, tw), hemi.i, day);
      hemi.l.color.setRGB(mix(0.62, hemi.c.r, day), mix(0.72, hemi.c.g, day), mix(1, hemi.c.b, day));
      hemi.l.groundColor.setRGB(mix(0.10, hemi.g.r, day), mix(0.10, hemi.g.g, day), mix(0.13, hemi.g.b, day));
      const s = ss(-0.9, 1.2, see), warm = ss(0, 9, see), moon = U.uTodMoon.value;
      if (s > 0.02 || moon.y < 0.02) {
        key.l.position.copy(U.uSunView.value).multiplyScalar(400);
        key.l.intensity = key.i * mix(0.85, 1, warm) * s;
        key.l.color.setRGB(1, mix(0.52, key.c.g, warm), mix(0.24, key.c.b, warm));
      } else { // ночью ключевой свет даёт луна
        key.l.position.copy(moon).multiplyScalar(400);
        key.l.intensity = 0.42 * ss(0.02, 0.25, moon.y);
        key.l.color.setRGB(0.70, 0.80, 1);
      }
      rim.l.position.copy(rim.p);
      rim.l.intensity = rim.i * mix(0.10, 0.45, tw);
      this.shade = Math.max(0.12, mix(0.48 * tw, 1, day)); // яркость пыли и дыма простых спрайтов
      this._pads(true);
    }

    // ── Карты огней: грузятся только при первом включении заката или ночи ──
    _loadLights() {
      if (this.loading) return;
      this.loading = true;
      const rect = ([z, x0, y0, x1, y1], out) => {
        const a = window.tileToLatLonBounds(z, x0, y0), b = window.tileToLatLonBounds(z, x1 - 1, y1 - 1);
        const p = window.latLonToXZ(a.latTop, a.lonLeft), q = window.latLonToXZ(b.latBottom, b.lonRight);
        out.set(-p.x / (q.x - p.x), -p.z / (q.z - p.z), 1 / (q.x - p.x), 1 / (q.z - p.z));
      };
      rect(CFG.lights.wide, U.uNlWideR.value);
      rect(CFG.lights.levant, U.uNlLevR.value);
      const load = (name, slot) => new Promise((done, fail) => new THREE.TextureLoader().load(`tiles/night-lights-${name}.png?v=1`, (tex) => {
        tex.flipY = false;
        tex.format = THREE.LuminanceFormat;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = 4;
        slot.value = tex;
        done(tex);
      }, undefined, fail));
      Promise.all([load('wide', U.uNlWide), load('levant', U.uNlLev)]).then(([wide]) => {
        const c = document.createElement('canvas'), g = c.getContext('2d');
        c.width = 1024; c.height = 832;
        g.drawImage(wide.image, 0, 0, c.width, c.height);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        this.cpu = new Uint8Array(c.width * c.height);
        for (let i = 0; i < this.cpu.length; i++) this.cpu[i] = d[i * 4];
        this.streets.load(U);
        this.lights = true;
      }).catch(() => { this.loading = false; }); // нет сети: режим работает без огней, следующая попытка при новом включении
    }

    _cityAt(p) {
      if (!this.cpu) return 0;
      const r = U.uNlWideR.value, x = Math.floor((p.x * r.z + r.x) * 1024), y = Math.floor((p.z * r.w + r.y) * 832);
      if (x < 0 || y < 0 || x > 1023 || y > 831) return 0;
      const km = p.y / (window.KM_TO_UNITS || 0.25);
      return Math.min(1, this.cpu[y * 1024 + x] / 160) * Math.max(0, 1 - km / 12);
    }
  }

  window.DayTime = Object.assign(DayTime, { CONFIG: CFG, UNIFORMS: U, MOON_GLSL: `vec3(${f4(MOON.x)}, ${f4(MOON.y)}, ${f4(MOON.z)})`, GLSL, GROUND, direction, eveningHour });
})();
