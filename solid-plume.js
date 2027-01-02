// Факел и дым твердотопливных двигателей: РСЗО, «Тамир», «Станнер», «Хец-2», «Хец-3».
// Модуль только читает положение ракет и время работы двигателя, на полёт не влияет.
// Дым хранится в двух кольцевых буферах (лента и клубы); его рост, ветер и растворение считает видеокарта.
(function () {
  const THREE = window.THREE;
  const M = 0.00025; // метр в единицах сцены
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const rnd = (a, b) => a + Math.random() * (b - a);

  // r0/r1 — радиус следа у сопла и у старого дыма, м; seg — длина отрезка ленты, м; gap — шаг клубов, м;
  // tail — где кончается сопло (в единицах модели); burn — время работы двигателя, с (0 — конец разгона из расчёта, -1 — до отделения)
  const KINDS = {
    // РСЗО: тот же закон, что у «Тамира», но след чуть толще. Диаметр 1 м у сопла, ~7 м через 5 с, ~11 м через 10 с,
    // ~20 м через минуту; плотность плавно падает до fadeTo, поэтому залп не сливается в белую стену
    rocket: { r0: 0.40, r1: 4.8, growSec: 13, fadeSec: 14, fadeTo: 0.14, puffGapR: 1.0, seg: 30, gap: 8, puffMaxM: 45, life: [55, 60], alpha: 0.88, rag: 0.6, small: 1, tail: 1.5, burn: 2.2, foot: 0.35 },
    // «Тамир»: тонкий след. Диаметр 0,7 м у сопла, ~5 м через 5 с, ~8 м через 10 с, ~16 м через минуту (2·r1);
    // growSec — скорость расширения; плотность падает за ~fadeSec до доли fadeTo, поэтому свежий след ярче старого
    // puffGapR — радиус, по которому считается шаг клубов у площадки, м
    // flameSec — видимое пламя двигателя с дымным следом после пуска, с (только картинка: разгон в расчёте не меняется)
    tamir: { r0: 0.55, r1: 5.2, growSec: 14, fadeSec: 16, fadeTo: 0.28, puffGapR: 0.45, seg: 14, gap: 6, puffMaxM: 12, life: [55, 60], alpha: 0.84, rag: 0.45, small: 1, tail: 1.9, burn: 0, flameSec: [10, 12], foot: 0.22 },
    stunner: { r0: 0.7, r0Hi: 1.4, r1: 7.5, lump: 1, seg: 55, segLow: 12, puffGapR: 2.2, puffTaper: 1, gap: 15, puffMaxM: 450, long: 1, life: [75, 95], alpha: 0.85, rag: 0.85, small: 0, tail: 2, burn: 0 },
    // «Хец»: след соразмерен ПУ: у сопла ~1,5 м, потом до ~10 м. lump — клубящийся неровный край;
    // segLow — короткие отрезки у земли, чтобы край не был ломаной; flame — [длина, ширина] пламени у земли
    arrow2: { r0: 1.15, r1: 8.8, lump: 1, seg: 80, segLow: 8, puffGapR: 2.2, puffTaper: 1, flame: [1.1, 1.5], gap: 24, puffMaxM: 650, life: [48, 60], alpha: 0.88, rag: 0.9, small: 0, tail: 2.3, burn: 0 },
    arrow3: { r0: 0.95, r1: 7.2, lump: 1, seg: 80, segLow: 8, puffGapR: 2.0, puffTaper: 1, flame: [1.1, 1.5], gap: 26, puffMaxM: 650, life: [48, 60], alpha: 0.9, rag: 0.9, small: 0, tail: 2.2, burn: -1 },
    // Жидкостные: у земли густо, с высотой след быстро редеет и расходится, живёт меньше твердотопливного
    ghadr: { r0: 2.2, r1: 16, seg: 60, gap: 13, puffMaxM: 260, life: [13, 18], alpha: 0.84, rag: 0.95, small: 0, tail: 2.4, burn: -1, liquid: 1 },
    ballistic: { r0: 2.6, r1: 20, seg: 65, gap: 15, puffMaxM: 300, life: [14, 20], alpha: 0.86, rag: 0.95, small: 0, tail: 2.1, burn: -1, liquid: 1 }
  };
  // Стартовые ускорители БПЛА и крылатой ракеты: то же живое пламя и дым, что у остальных твердотопливных.
  // Время работы двигателя задаёт пуск (threat.boosterSec), riseSec/fallSec — розжиг и догорание
  const RATO = {
    uav: { r0: 0.38, r1: 5, growSec: 13, fadeSec: 10, fadeTo: 0.12, puffGapR: 0.7, seg: 8, gap: 5, puffMaxM: 14, life: [34, 40], alpha: 0.9, rag: 0.6, small: 1, tail: 1.15, burn: 0, foot: 0.3, riseSec: 0.07, fallSec: 0.45 },
    cruise: { r0: 0.45, r1: 9, growSec: 13, fadeSec: 13, fadeTo: 0.14, puffGapR: 1.1, seg: 16, gap: 8, puffMaxM: 26, life: [46, 54], alpha: 0.94, rag: 0.6, small: 1, tail: 2.35, burn: 0, foot: 0.32, riseSec: 0.09, fallSec: 0.6 }
  };
  window.SOLID_PLUME_RATO = RATO;
  // Ромбы видны только в плотном воздухе: с 3 км слабеют, к 12 км их нет
  const diamonds = (y) => 1 - clamp01((y / 0.25 - 3) / 9);
  window.SOLID_PLUME_KINDS = KINDS; // сценарий Power 4 временно меняет вид следа
  const SYS = { 'iron-dome': 'tamir', 'davids-sling': 'stunner', 'arrow-2': 'arrow2', 'arrow-3': 'arrow3' };

  // Общий ветер для дыма следов, стартовых клубов и облака перехвата (м/с; растёт с высотой до 14 км)
  // shearMs — боковой сдвиг ветра, меняющий направление по высоте (период shearKm); waveM — широкие волны турбулентности, м
  const WIND = { baseMs: 4, perKmMs: 0.35, rampSec: 6, shearMs: 3, shearKm: 7, waveM: 22 };
  // Обычная игра: три разнонаправленных слоя ветра по высоте — [скорость м/с, период км, фаза X, фаза Z].
  // Смещение растёт с возрастом дыма и плавно насыщается (satSec). В «Power» ветер прежний.
  const SHEAR = { delaySec: 2.5, easeSec: 8, satSec: 60, layers: [[6, 2.8, 0.7, 2.1], [2.5, 1.5, 2.0, 3.9]], waveM: 28, turbM: 4, kinkM: [5, 1] };
  WIND.shear = SHEAR;
  window.SMOKE_WIND_CONFIG = WIND;
  const F = (v) => v.toFixed(3);

  // Общая для ленты и клубов часть: ветер, дымка, облака
  const COMMON = `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform float uClock, uPx, uPass, uHazeOn, uOnePass, uPush;
    varying float vHaze; varying vec3 vRay;
    // Глубина стартового дыма. Обычный тест глубины вырезал его по силуэту своей ПУ: почти все клубы стоят дальше
    // её передней стенки. Поэтому дым проверяется так, будто он у передней грани СВОЕЙ ПУ (unit: центр, радиус):
    // саму установку и всё за ней он закрывает, а то, что стоит ближе к камере, по-прежнему закрывает его
    float launchDepth(float w, vec4 unit, float k) {
      if (unit.w <= 0.0) return 1.0 + w;
      float front = -(viewMatrix * vec4(unit.xyz, 1.0)).z - unit.w;
      return 1.0 + mix(w, min(w, max(front, 0.12 * w)), k);
    }
    // calm 1 — тонкий след «Тамира»: только длинные плавные волны (сотни метров), мелкая рябь дала бы изломы
    uniform float uFilm;
    float kinkOn = 1.0; // выключается, когда по drift() считается касательная ленты
    vec3 drift(vec3 p, float age, float calm) {
      float a = max(age, 0.0), km = p.y * 4.0;
      // Дым повисает там, где вышел: первые секунды почти стоит, потом его плавно сносит ветер (WIND)
      float w = (${F(WIND.baseMs)} + min(km, 14.0) * ${F(WIND.perKmMs)}) * ${M};
      vec3 f = p * mix(1.0, 0.16, calm);
      vec3 q = vec3(sin(f.y * 210.0 + f.x * 90.0), 0.35 * sin(f.x * 170.0 + f.z * 130.0), cos(f.y * 170.0 + f.z * 80.0));
      float gone = a - ${F(WIND.rampSec)} * (1.0 - exp(-a / ${F(WIND.rampSec)}));
      // Сдвиг ветра: в каждом слое высоты он дует чуть в свою сторону, и старый след изгибается широкой дугой
      float layer = km * ${F(6.2832 / WIND.shearKm)};
      vec2 shear = vec2(sin(layer + 0.7), cos(layer * 0.63 + 2.1)) * ${F(WIND.shearMs)} * smoothstep(0.3, 3.0, km) * ${M};
      // Мягкая турбулентность: волны в сотни метров, растут с возрастом; мелких зубцов нет
      vec3 wave = vec3(sin(p.y * 17.0 + p.x * 9.0) + 0.5 * sin(p.y * 9.0 - p.z * 13.0), 0.0, cos(p.y * 14.0 + p.z * 10.0) + 0.5 * cos(p.y * 7.0 + p.x * 12.0));
      wave *= (1.0 - exp(-a / 18.0)) * (1.0 + min(a / 40.0, 1.2)) * ${F(WIND.waveM)} * smoothstep(0.4, 4.0, km) * ${M};
      // обычная игра: первые секунды дым на месте, потом снос включается плавно
      float late = max(a - ${F(SHEAR.delaySec)}, 0.0);
      float goneSim = late * late / (late + ${F(SHEAR.easeSec)});
      wave = mix(wave * ${F(SHEAR.waveM / WIND.waveM)} * smoothstep(${F(SHEAR.delaySec)}, 14.0, a), wave, uFilm);
      vec2 lay = ${SHEAR.layers.map(([v, per, fx, fz]) => `vec2(sin(km * ${F(6.2832 / per)} + ${F(fx)}), cos(km * ${F(6.2832 / per)} + ${F(fz)})) * ${F(v)}`).join(' + ')};
      float sat = ${F(SHEAR.satSec)} * (1.0 - exp(-goneSim / ${F(SHEAR.satSec)}));
      float run = mix(goneSim, gone, uFilm);
      vec2 side2 = mix(lay * smoothstep(0.15, 1.2, km) * ${M} * sat, shear * gone, uFilm);
      // неровные изломы: две октавы по 160 и 75 м с искажением фазы; первые 2 с след ровный, потом «сминается»
      vec3 kink = vec3(0.0);
      if (calm > 0.5 && uFilm < 0.5 && kinkOn > 0.5) {
        float grow = smoothstep(2.0, 12.0, a) * (1.0 + min(a / 30.0, 1.0));
        kink = vec3(sin(p.y * 157.0 + p.z * 61.0 + 2.0 * sin(p.x * 83.0)), 0.4 * sin(p.x * 131.0 - p.y * 71.0), cos(p.y * 149.0 - p.x * 57.0 + 2.0 * sin(p.z * 97.0))) * ${F(SHEAR.kinkM[0])};
        kink += vec3(sin(p.y * 331.0 - p.x * 173.0 + 1.5 * sin(p.z * 211.0)), 0.4 * sin(p.z * 293.0 + p.y * 101.0), cos(p.y * 353.0 + p.z * 167.0 + 1.5 * sin(p.x * 197.0))) * ${F(SHEAR.kinkM[1])};
        kink *= grow * ${M};
      }
      return kink + vec3(w * run + side2.x, 0.0, w * 0.25 * run + side2.y) + wave + q * (1.0 - exp(-a / 25.0)) * mix(${F(SHEAR.turbM)} * smoothstep(${F(SHEAR.delaySec)}, 10.0, a), 8.0, uFilm) * ${M};
    }
    // С высоты низкий дым рисуется до облаков (они его закрывают), остальной — после них; снизу наоборот
    float passWeight(float y) {
      if (uOnePass > 0.5) return 1.0; // стартовый дым: один проход строго после моделей ПУ
      float km = y * 4.0, cam = cameraPosition.y * 4.0;
      float under = max((1.0 - smoothstep(4.5, 8.0, km)) * smoothstep(6.0, 10.0, cam), smoothstep(6.0, 9.0, km) * (1.0 - smoothstep(1.5, 3.0, cam)));
      return mix(1.0 - under, under, uPass);
    }
    float airFade(vec3 c) {
      vec3 to = cameraPosition - c;
      vRay = -to;
      float dist = length(to), d = dist * 4.0;
      float h0 = max(c.y, 0.0) * 4.0, h1 = max(cameraPosition.y, 0.0) * 4.0, dh = h1 - h0;
      float mie = abs(dh) < 0.05 ? exp(-h0 / 2.5) : 2.5 * (exp(-h0 / 2.5) - exp(-h1 / 2.5)) / dh;
      float ray = abs(dh) < 0.05 ? exp(-h0 / 8.0) : 8.0 * (exp(-h0 / 8.0) - exp(-h1 / 8.0)) / dh;
      float el = max(to.y, 0.0) / dist;
      vHaze = (1.0 - exp(-d * (mie * 0.0147 + ray * 0.0041) * (1.0 - 0.65 * hazeOrbit(h1))) * (1.0 - hazeLimit(d * 0.7, h1, el))) * hazeNear(d) * uHazeOn;
      return 1.0 - smoothstep(0.8, 1.0, vHaze) * (1.0 - smoothstep(5.0, 20.0, h1));
    }`;
  const FRAG = `
    #include <common>
    #include <logdepthbuf_pars_fragment>
    uniform sampler2D uNoise; uniform vec3 uHazeSunDir;
    varying float vHaze; varying vec3 vRay;
    // Дым белый с серо-голубой тенью, у самого сопла чуть подсвечен факелом
    // shade — насколько светлая теневая сторона: 0 — прежняя серо-голубая (клубы у земли), 1 — светлая молочная
    // (лента следа днём: на светлом небе она не уходит в тёмный шифер, тень лишь деликатно прохладнее)
    vec3 smokeColorS(vec3 n, float tex, float glow, float dust, float shade) {
      float lit = clamp(dot(n, uHazeSunDir) * 0.55 + 0.52, 0.0, 1.0) * (0.72 + 0.42 * tex);
      vec3 sh = mix(vec3(0.56, 0.61, 0.70), vec3(0.80, 0.83, 0.88), shade);
      vec3 c = mix(sh, vec3(1.0, 0.99, 0.965), smoothstep(0.12, 0.82, lit));
      c = mix(c, c * vec3(0.80, 0.68, 0.53), dust);
      float tk = todK(uHazeSunDir);
      if (tk > 0.0) c *= mix(vec3(1.0), todIllum(n, uHazeSunDir, vRay, max(cameraPosition.y + vRay.y, 0.0) * 4.0), tk);
      c += vec3(1.0, 0.52, 0.16) * glow * mix(0.3, mix(0.55, 1.0, 1.0 - smoothstep(-0.2, 0.0, uHazeSunDir.y)), tk) * (0.6 + 0.6 * tex);
      return mix(c, hazeAirColor(vRay, uHazeSunDir), vHaze);
    }
    vec3 smokeColor(vec3 n, float tex, float glow, float dust) { return smokeColorS(n, tex, glow, dust, 0.0); }`;

  // Когда «Тамир» проходит d метров от трубы (замер полёта: 9 м за 0,25 с, 84 м за 0,81 с): дым выше ракеты раньше неё не появляется
  const TAMIR_UP = [[0, 0], [2, 0.08], [9, 0.25], [24, 0.45], [51, 0.65], [84, 0.81]];
  const tamirUpSec = (d) => {
    for (let i = 1; i < TAMIR_UP.length; i++) {
      const a = TAMIR_UP[i - 1], b = TAMIR_UP[i];
      if (d <= b[0]) return a[1] + ((b[1] - a[1]) * Math.max(0, d - a[0])) / (b[0] - a[0]);
    }
    return 0.81 + (d - 84) / 220;
  };

  class SolidPlumeManager {
    constructor(engine, haze) {
      this.e = engine;
      this.haze = haze;
      this.clock = 0;
      this.lastDeath = 0;
      this.tracked = [];
      this.units = []; // последние пуски: габарит ПУ и точка пуска
      this.unitNow = null;
      const small = !!engine.touchUi;
      const HT = window.HIGH_TRAIL_VFX_CONFIG || {};
      this.maxSegs = small ? HT.segPoolMobile || 3500 : HT.segPool || 9000;
      this.long = HT.stunner || null; // долгий высотный шлейф «Пращи Давида»
      this.maxPuffs = small ? 4000 : 14000; // тонкому следу «Тамира» на верхушке дуги нужно больше мелких клубов
      const L = window.LAUNCH_PLUME_VFX_CONFIG || {};
      this.maxLaunchPuffs = small ? L.poolSizeMobile || 600 : L.poolSize || 1500; // стартовые облака: свой пул, следы в полёте не вытесняют
      this.maxGlows = L.glowPoolSize || 16;
      this.maxFlames = 64;
      this.u = {
        uClock: { value: 0 },
        uCut: { value: -1000 },
        uFilm: { value: 0 },
        uPx: { value: 1000 },
        uH: { value: 1000 },
        uNoise: { value: this._noise() },
        uHazeOn: haze.U.uHazeOn,
        uHazeSunDir: haze.U.uHazeSunDir,
        uTodDip: haze.U.uTodDip
      };
      const T = this.long;
      if (T) {
        this.u.uTrA = { value: new THREE.Vector4(T.lowFrac, T.altLowKm, T.altFullKm, T.fadeFrom) };
        this.u.uTrB = { value: new THREE.Vector4(T.opacityLate, T.widenLate, T.skyMix, T.expandSec) };
        this.u.uTrC = { value: T.turbKm / 4 };
      }
      this._p = new THREE.Vector3();
      this._d = new THREE.Vector3();
      this._t = new THREE.Vector3();
      this._box = new THREE.Box3();
      this._buildRibbon();
      this._buildPuffs();
      this._buildGlows();
      this._buildFlames();
      this.warm = 3; // первые кадры собирают шейдеры заранее, а не в миг пуска
    }

    // Бесшовная карта клубов: четыре слоя плавного шума
    _noise() {
      const N = 128;
      const out = new Float32Array(N * N);
      const s = (v) => v * v * (3 - 2 * v);
      let amp = 1;
      let sum = 0;
      for (const cells of [4, 8, 16, 32]) {
        const g = Array.from({ length: cells * cells }, () => Math.random());
        for (let y = 0; y < N; y++) {
          for (let x = 0; x < N; x++) {
            const fx = (x / N) * cells;
            const fy = (y / N) * cells;
            const x0 = fx | 0;
            const y0 = fy | 0;
            const kx = s(fx - x0);
            const ky = s(fy - y0);
            const at = (i, j) => g[((j + y0) % cells) * cells + ((i + x0) % cells)];
            out[y * N + x] += amp * ((at(0, 0) * (1 - kx) + at(1, 0) * kx) * (1 - ky) + (at(0, 1) * (1 - kx) + at(1, 1) * kx) * ky);
          }
        }
        sum += amp;
        amp *= 0.55;
      }
      const data = new Uint8Array(N * N * 4);
      for (let i = 0; i < N * N; i++) {
        const v = clamp01((out[i] / sum - 0.5) * 1.7 + 0.5) * 255;
        data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
        data[i * 4 + 3] = 255;
      }
      const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.needsUpdate = true;
      return t;
    }
    _ring(max, names) {
      const g = new THREE.InstancedBufferGeometry();
      const a = {};
      for (const n of names) {
        a[n] = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
        a[n].setUsage(THREE.DynamicDrawUsage);
        g.setAttribute(n, a[n]);
      }
      g.instanceCount = 0;
      return { g, a, max, head: 0, used: 0, lo: Infinity, hi: -1 };
    }
    _meshes(geo, vertexShader, fragmentShader, orders) {
      return orders.map((order, i) => {
        const mat = new THREE.ShaderMaterial({
          uniforms: { ...this.u, uPass: { value: orders.length > 1 && i === 0 ? 1 : 0 }, uOnePass: { value: 0 }, uPush: { value: 0 }, uNear: { value: 0 } },
          vertexShader,
          fragmentShader,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = order;
        mesh.visible = false;
        mesh.raycast = () => {};
        this.e.scene.add(mesh);
        return mesh;
      });
    }
    _buildRibbon() {
      this.rib = this._ring(this.maxSegs, ['iA', 'iB', 'iTA', 'iTB', 'iP', 'iU', 'iK']);
      const g = this.rib.g;
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      this.ribMeshes = this._meshes(
        g,
        `${this.haze.GLSL}
        ${COMMON}
        attribute vec4 iA, iB;   // концы отрезка и время рождения
        attribute vec4 iTA, iTB; // направление пути, расстояние вдоль следа (м)
        attribute vec4 iP;       // r0, r1 (м), срок жизни (со знаком минус — малая ракета), плотность + рваность
        attribute vec4 iU;       // своя ПУ: центр, радиус (0 — нет)
        attribute vec4 iK;       // густота дыма в начале и в конце отрезка (по режиму двигателя)
        uniform float uH;
        uniform float uNear;     // 1 — проход первых ~95 м следа поверх ПУ
        uniform float uCut;      // буфер почти полон: отрезки старше этого времени плавно тают до перезаписи
        uniform vec4 uTrA, uTrB; uniform float uTrC;
        float longLife(float y) { return mix(uTrA.x, 1.0, smoothstep(uTrA.y, uTrA.z, y * 4.0)); }
        varying vec2 vOld;       // долгий шлейф: возраст в долях срока, 1 — это он
        varying vec3 vSide, vView; varying vec4 vS; varying float vA, vRag, vSd, vAge, vW, vPx;
        varying float vTip;     // до кончика у подрыва, в долях зоны растворения
        // Обычная игра: отрезок рисуется мягким «мазком» по прямой между своими концами. Соседние мазки перекрываются, их доли
        // в сумме дают ровно один слой, поэтому на изгибах и вдоль взгляда нет ни перекрутов, ни зубьев, ни стыков
        varying vec4 vC;        // вдоль и поперёк отрезка, его длина на экране, доля «круглости» (1 — смотрим вдоль следа)
        varying vec3 vE;        // полуширина в начале и в конце, вклад сжатого взглядом отрезка
        vec3 sway(vec3 p, float age, float k) {
          return k * uTrC * (1.0 - exp(-max(age, 0.0) / 40.0)) * vec3(sin(p.y * 19.0 + p.z * 7.0) + 0.4 * sin(p.y * 47.0), 0.25 * sin(p.x * 23.0 + p.z * 11.0), cos(p.y * 16.0 + p.x * 9.0) + 0.4 * cos(p.y * 41.0));
        }
        // «Хец»: ось следа не прямая, клубы смещают её на долю радиуса; s — путь вдоль следа, м
        vec3 lumpy(float s, float age, float on) {
          float a = max(age, 0.0), rr = mix(iP.x, iP.y, 1.0 - exp(-a / 5.0));
          on *= 1.0 - smoothstep(500.0, 1800.0, s); // высоко след ровный: издалека клубы рвали бы тонкую линию
          return on * rr * (1.0 - exp(-a / 1.5)) * ${M} * vec3(
            0.2 * sin(s * 0.105 + iK.z * 9.0) + 0.3 * sin(s * 0.041) + 0.45 * sin(s * 0.0137 + 1.0), 0.0,
            0.2 * cos(s * 0.093) + 0.3 * sin(s * 0.047 + 2.0) + 0.45 * cos(s * 0.0119 + iK.z * 5.0));
        }
        void main() {
          vSd = iK.z;
          float lump = step(0.5, -iK.z) * (1.0 - uFilm);
          float dome = step(0.5, iK.z); // тонкий след: «Тамир» и РСЗО
          float rk = step(2.5, iK.z); // РСЗО
          vec4 P = mix(iA, iB, position.x);
          vec4 T = mix(iTA, iTB, position.x);
          float lng = step(400.0, iP.w), code = mod(iP.w, 400.0), q = mix(iK.x, iK.y, position.x);
          float life = abs(iP.z) * mix(1.0, longLife(P.y), lng), age = uClock - P.w, t = clamp(age / life, 0.0, 1.0);
          vOld = vec2(t * lng, lng);
          vec3 d0 = drift(P.xyz, age, dome);
          vec3 c = P.xyz + d0;
          // касательная уже снесённого ветром следа: иначе лента на изгибах «пережимается»
          vec3 Tn = T.xyz / max(length(T.xyz), 1e-6);
          kinkOn = 0.0;
          vec3 Td = Tn + (drift(P.xyz + Tn * 0.01, age, dome) - drift(P.xyz - Tn * 0.01, age, dome)) * 50.0;
          kinkOn = 1.0;
          Td /= max(length(Td), 1e-6);
          // Старая полоса медленно изгибается широкими волнами (сотни метров), а не висит проволокой
          c += sway(P.xyz, age, lng) + lumpy(T.w, age, lump);
          float km = P.y * 4.0;
          float nearK = iU.w > 0.0 ? 1.0 - smoothstep(50.0, 95.0, T.w) : 0.0;
          vec3 to = cameraPosition - c;
          float dist = length(to);
          float liquid = step(200.0, code);
          float fade = mix(1.0 - smoothstep(0.42, 1.0, t), mix(1.0, uTrB.x, smoothstep(0.1, uTrA.w, t)) * (1.0 - smoothstep(uTrA.w, 1.0, t)), lng);
          vAge = max(age, 0.0);
          fade = mix(fade, mix(mix(${KINDS.tamir.fadeTo.toFixed(3)}, ${KINDS.rocket.fadeTo.toFixed(3)}, rk), 1.0, exp(-pow(vAge / mix(${KINDS.tamir.fadeSec.toFixed(1)}, ${KINDS.rocket.fadeSec.toFixed(1)}, rk), 1.5))) * (1.0 - smoothstep(0.93, 1.0, t)), dome);
          float a = mod(floor(code), 200.0) * 0.01 * fade * q * passWeight(c.y);
          // У самого сопла видно пламя, дым густеет за ним: считаем по расстоянию до ракеты, а не по времени
          float behind = max(age, 0.0) * abs(iTB.w - iTA.w) / max(iB.w - iA.w, 1e-3);
          a *= smoothstep(iP.x * 1.2, iP.x * 4.5, behind + age * 12.0);
          float solidK = mix(1.0, 0.45, smoothstep(18.0, 32.0, km)) * (1.0 - smoothstep(32.0, 45.0, km));
          // У жидкостных дым густой только в первые километры, выше полупрозрачный, за 35 км — едва заметная дымка
          // Без провала у горизонта: плотность снижается плавно и неглубоко (было ×0,42 уже к 9 км)
          float liquidK = mix(1.0, 0.7, smoothstep(2.0, 14.0, km)) * mix(1.0, 0.45, smoothstep(14.0, 38.0, km)) * (1.0 - smoothstep(60.0, 90.0, km));
          a *= mix(solidK, liquidK, liquid);
          a *= mix(1.0 - nearK, nearK, uNear);
          if (iP.z < 0.0) a *= 1.0 - smoothstep(80.0, 125.0, dist);
          float r = mix(iP.x, iP.y, 1.0 - exp(-max(age, 0.0) / mix(mix(5.0, mix(${KINDS.tamir.growSec.toFixed(1)}, ${KINDS.rocket.growSec.toFixed(1)}, rk), dome), uTrB.w, lng))) * mix(1.0, (0.6 + 0.4 * q) * (1.0 + uTrB.y * t), lng) * (1.0 + 0.9 * liquid * (1.0 - smoothstep(0.1, 1.6, km))) * (1.0 + mix(1.4, 4.5, liquid) * smoothstep(16.0, mix(45.0, 70.0, liquid), km)) * (1.0 + 0.4 * t * (1.0 - lng) * (1.0 - dome)) * ${M};
          r *= mix(mix(0.22, 1.0, dome), 1.0, 1.0 - exp(-(behind + age * 12.0) / (iP.x * 7.0)));
          vec3 side = cross(Td, to / dist);
          float across = length(side); // синус угла между следом и взглядом
          // Без перекрутов: оба конца отрезка смотрят боком в одну сторону (по хорде отрезка); если взгляд идёт
          // вдоль касательной и бок не определён, берётся он же
          vec3 midTo = cameraPosition - (0.5 * (iA.xyz + iB.xyz) + d0);
          vec3 ref = cross(iB.xyz - iA.xyz, midTo);
          float refL = length(ref);
          ref = refL > 1e-9 ? ref / refL : vec3(1.0, 0.0, 0.0);
          side = across > 0.03 ? side / across : ref;
          if (dot(side, ref) < 0.0) side = -side;
          // Концы отрезка там, где они сейчас висят; второй конец считается так же, как первый
          vec4 O = mix(iB, iA, position.x);
          vec3 cO = O.xyz + drift(O.xyz, uClock - O.w, dome) + sway(O.xyz, uClock - O.w, lng) + lumpy(mix(iTB.w, iTA.w, position.x), uClock - O.w, lump);
          vec3 chord = (c - cO) * (position.x * 2.0 - 1.0), vw = to / dist;
          float chL = length(chord);
          vec3 flat2 = chord - vw * dot(chord, vw);
          float chP = length(flat2);
          if (uFilm < 0.5) {
            // чистый взгляд вдоль отрезка: направление на экране не определено, и мазок круглый, поэтому годится любое
            vec3 e1 = chP > 1e-4 * chL && chP > 1e-9 ? flat2 / chP : vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
            side = normalize(cross(vw, e1));
            flat2 = normalize(cross(side, vw));
            across = chL > 1e-9 ? chP / chL : 1.0;
          }
          float px = uPx / max(dist, 1e-6);
          // старый дым заметно расширяется и чуть неровен по толщине
          r *= 1.0 + (0.65 * smoothstep(6.0, 28.0, max(age, 0.0)) + 0.18 * smoothstep(8.0, 40.0, max(age, 0.0)) * sin(P.y * 31.0 + P.x * 19.0 + P.z * 14.0)) * (1.0 - uFilm) * dome;
          r = max(r, mix(0.0, 0.55, dome) * ${M} * (1.0 - uFilm)); // свежий след не тоньше ~1,1 м
          float farK = smoothstep(20.0, 150.0, dist * 4.0) * (1.0 - uFilm); // с большой дальности след тоньше и бледнее
          float floorPx = mix(mix(max(1.3, uH / 1400.0), 0.6, farK), max(1.15, uH / 1500.0), uFilm);
          r = mix(r, min(r, 11.0 * ${M}), dome * (1.0 - uFilm));
          float w = max(r, mix(0.75, floorPx, dome) / px);
          // старый дым местами шире и жиже (волны в сотни метров, без «бусин»)
          float oldK = smoothstep(8.0, 40.0, max(age, 0.0)) * (1.0 - uFilm) * dome;
          a *= 1.0 - 0.4 * smoothstep(5.0, 25.0, max(age, 0.0)) * (1.0 - uFilm) * dome;
          vW = w / ${M}; vPx = r * px;
          a *= pow(r / w, mix(0.5, mix(mix(0.3, 0.55, farK), 0.2, uFilm), dome)) * airFade(c) * (1.0 - 0.4 * smoothstep(80.0, 260.0, dist * 4.0) * (1.0 - uFilm)); // тонкий свежий след «Тамира» читается и издалека
          // Где «Тамир» летит вдоль взгляда, лента складывается в острые «перья»: там её сменяют круглые клубы (_bendPuffs)
          // Пока след тоньше нескольких пикселей, клубов ещё не видно и «перьев» нет: лента остаётся, иначе в дуге дыра
          if (vSd > 0.5 && uFilm > 0.5) a *= mix(1.0, smoothstep(0.16, 0.45, across), smoothstep(2.0, 6.0, r * px * 1080.0 / max(uH, 1080.0)));
          a *= mix(smoothstep(w * 1.0, w * 5.0, dist), 1.0, uFilm); // вплотную к камере лента мягко тает
          vS = vec4(T.w, position.y, max(iP.y, 4.0), exp(-max(age, 0.0) / 0.11));
          vTip = iK.w > 0.0 ? (iK.w - T.w) / max(150.0, iP.x * 100.0) : 100.0;
          vSide = side * position.y; vView = to / dist;
          vA = a * smoothstep(uCut - 3.0, uCut, P.w); vRag = fract(iP.w) * smoothstep(0.7, 3.0, r * px);
          vec3 at = c + side * position.y * w;
          vC = vec4(0.0); vE = vec3(1.0);
          if (uFilm < 0.5) {
            float ext = 0.75 * w * (position.x * 2.0 - 1.0);
            at += flat2 * ext;
            vS.x += ext / ${M};
            if (iK.w > 0.0) vTip = (iK.w - vS.x) / max(150.0, iP.x * 100.0);
            vC = vec4(position.x * chP + ext, position.y * w, max(chP, 1e-3 * w), 1.0 - smoothstep(0.25, 0.7, across));
            vE = vec3(w, position.x, chL);
          }
          vec4 mvPosition = viewMatrix * vec4(at, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #ifdef USE_LOGDEPTHBUF_EXT
            if (uNear > 0.5) vFragDepth = launchDepth(gl_Position.w, iU, smoothstep(0.2, 0.7, age)); // только что вышедшую ракету дым не закрывает
          #endif
          float lifeMax = abs(iP.z) * mix(1.0, max(longLife(iA.y), longLife(iB.y)), lng);
          if (uClock - max(iA.w, iB.w) > lifeMax || (uNear > 0.5 && (iU.w <= 0.0 || iTA.w > 95.0))) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
        `${this.haze.GLSL}
        ${FRAG}
        uniform vec4 uTrB;
        uniform float uFilm;
        varying vec2 vOld;
        varying vec3 vSide, vView; varying vec4 vS; varying float vA, vRag, vSd, vAge, vW, vPx;
        varying float vTip;
        varying vec4 vC; varying vec3 vE;
        void main() {
          #include <logdepthbuf_fragment>
          float v = vS.y;
          vec2 q = vec2(vS.x / (vS.z * 4.6), v * 0.2);
          float n = texture2D(uNoise, q).r * 0.55 + texture2D(uNoise, q * 3.1 + 0.37).r * 0.45;
          if (vSd > 0.5) {
            // «Тамир»: клубы трёх размеров (~65, 22 и 8 м), одинаковые вдоль и поперёк — без смазанных полос.
            // Масштабы и сдвиги не кратны друг другу, поэтому рисунок не повторяется «бусинами»
            vec2 m = vec2(vS.x, v * mix(min(vW, vS.z * 6.0), vS.z, uFilm)) * 2.0;
            float n1 = texture2D(uNoise, m / 520.0 + vec2(vSd * 0.37, vSd * 0.71 + vS.x / 4300.0)).r;
            float n2 = texture2D(uNoise, vec2(m.x * 0.94 - m.y * 0.34, m.x * 0.34 + m.y * 0.94) / 183.0 + vSd * 1.3 + 0.12 * n1).r;
            float n3 = texture2D(uNoise, vec2(m.x * 0.82 + m.y * 0.57, m.y * 0.82 - m.x * 0.57) / 69.0 + vSd * 2.1 + 0.1 * n2).r;
            n = clamp((n1 * 0.36 + n2 * 0.38 + n3 * 0.26 - 0.5) * 1.3 + 0.5, 0.0, 1.0);
          }
          // Рваный только край: шум сдвигает кромку не дальше 40% полуширины, сердцевина остаётся сплошной —
          // раньше шум (×1,05) пробивал ленту насквозь и она распадалась на комки с просветами
          float rag = vRag * (1.0 + 0.15 * vOld.x);
          float edge = 1.0 - abs(v) - rag * 0.4 * (1.0 - n);
          // Широкий мягкий край с шумом: вблизи лента не режет небо прямой линией; плотность «дышит» ±20%, без дыр
          float soft = vSd > 0.5 ? mix(mix(0.8, 0.4, uFilm), mix(1.0, 0.95, uFilm), clamp(vAge / 8.0, 0.0, 1.0)) : 0.85; // у «Тамира» свежий край чёткий, старый мягкий
          float a = vA * smoothstep(0.0, soft, edge + 0.2 * (n - 0.5)) * mix(1.0, mix(0.8 + 0.4 * n, 0.9 + 0.2 * n, smoothstep(3.0, 12.0, vAge) * (1.0 - uFilm)), min(1.0, vRag * 1.6));
          // У трубы лента проявляется по пути (~20 м, рваный край): прямого торца и угла над ПУ нет
          a *= mix(smoothstep(2.0, 24.0, vS.x + 14.0 * (n - 0.5)), smoothstep(0.5, 6.0, vS.x + 2.0 * (n - 0.5)), step(0.5, vSd));
          a *= mix(1.0, 0.75 + 0.5 * n, vOld.x); // старый дым рыхлый
          // Обычная игра: сплошное ядро и рваный только край. Шум двигает границу и чуть меняет плотность (±18%),
          // но никогда не проедает ленту, поэтому она не распадается на пунктир. «Power» рисуется по-прежнему
          float cl = 0.0;
          float puffK = smoothstep(2.0, 16.0, vAge) * (1.0 - uFilm) * smoothstep(2.0, 7.0, vPx);
          if (uFilm < 0.5) {
            vec2 pm = vec2(vS.x, v * vW) / (14.0 * clamp(vS.z * 2.5, 30.0, 90.0));
            vec2 off = vec2(fract(vSd * 7.31), fract(vSd * 3.7));
            // искажение координат перед выборкой: вместо круглых пятен вытянутые закрученные волокна
            vec2 warp = vec2(texture2D(uNoise, pm * 0.45 + off).r, texture2D(uNoise, pm * 0.45 + off.yx + 0.37).r) - 0.5;
            vec2 qq = pm * vec2(0.55, 1.5) + warp * 0.55;
            float f = texture2D(uNoise, qq + off).r * 0.65 + texture2D(uNoise, qq * 2.37 + off.yx + 0.21).r * 0.35 - 0.5;
            float wide = smoothstep(0.0, 14.0, vAge);
            float lump = step(0.5, -vSd) * (1.0 - smoothstep(700.0, 2200.0, vS.x)) * smoothstep(3.0, 12.0, vPx);
            if (lump > 0.0) { // клубы 3–15 м, одинаковые вдоль и поперёк
              vec2 lm = vec2(vS.x, v * vW) + warp * 14.0;
              f = mix(f, texture2D(uNoise, lm / 95.0 + off).r * 0.62 + texture2D(uNoise, lm / 37.0 + off.yx).r * 0.38 - 0.5, lump);
              wide = max(wide, 0.75 * lump);
            }
            cl = f * smoothstep(1.5, 6.0, vPx);
            float border = clamp(mix(0.84, 0.74, lump) + cl * mix(0.75, 1.5, lump) * (0.35 + 0.65 * wide), mix(0.55, 0.35, lump), 1.0);
            float shape = 1.0 - smoothstep(border * mix(0.35, 0.1, wide), border, abs(v));
            a = vA * shape * (1.0 + clamp(cl, -0.36, 0.36) * 0.5) * mix(smoothstep(2.0, 24.0, vS.x), smoothstep(0.5, 6.0, vS.x), step(0.5, vSd)) * mix(1.0, 0.85 + 0.3 * n, vOld.x);
          }
          if (vTip < 2.6) { // кончик у подрыва: мягкое продольное затухание с рваной, не прямой границей
            float tn = texture2D(uNoise, vec2(vTip * 0.31 + vSd * 0.53, v * 0.37 + 0.19)).r * 0.65
                     + texture2D(uNoise, vec2(vTip * 0.83 + 0.41, v * 0.91 + vSd)).r * 0.35;
            a *= smoothstep(0.0, 1.0, vTip + (tn - 0.5) * 1.7 - v * v * 0.3) * smoothstep(0.0, 0.3, vTip);
          }
          if (uFilm < 0.5) {
            // Доля этого мазка в общем слое дыма: у стыка один плавно сменяет другой, на свободном конце следа — мягкое затухание
            float h = 0.75 * vE.x, x = vC.x;
            float part = (smoothstep(-h, h, x) - smoothstep(-h, h, x - vC.z)) / vC.z * mix(vC.z, 0.55 * vE.z, vC.w);
            a = 1.0 - pow(1.0 - min(a, 0.96), max(part, 0.0));
          }
          if (a < mix(0.0012, 0.008, uFilm)) discard;
          vec3 nrm = normalize(vSide + vView * sqrt(max(0.0, 1.0 - v * v)) + (n - 0.5) * vec3(0.8, 1.9, 0.6) * uFilm);
          a = min(a, 0.96);
          vec3 col = smokeColorS(nrm, mix(0.5 + cl * 0.6, n, uFilm), vS.w, 0.0, 1.0);
          // Объём: освещённый солнцем бок и верх клубов белее, теневая сторона чуть голубовато-серая
          float sunK = dot(vSide, uHazeSunDir) * 0.9 + cl * 1.1;
          col *= mix(vec3(1.0), mix(vec3(0.80, 0.84, 0.92), vec3(1.03, 1.02, 1.0), smoothstep(-0.6, 0.6, sunK)), (1.0 - uFilm) * smoothstep(1.5, 5.0, vPx) * (1.0 - vHaze));
          // Долгий шлейф с возрастом подмешивается к небу, а в сумерках и ночью гаснет вместе с ним
          float day = smoothstep(-0.12, 0.18, uHazeSunDir.y);
          col = mix(col, hazeAirColor(vRay, uHazeSunDir), uTrB.z * smoothstep(0.08, 0.95, vOld.x));
          col *= mix(1.0, mix(0.1, 1.0, day), vOld.y);
          a *= mix(1.0, mix(0.45, 1.0, day), vOld.y);
          gl_FragColor = vec4(col * a, a);
        }`,
        [13.9, 23, 23.05]
      );
      // Третий проход: начало следа у площадки, рисуется в группе стартового дыма после моделей ПУ
      this.ribMeshes[2].material.uniforms.uNear.value = 1;
      this.ribMeshes[2].material.uniforms.uOnePass.value = 1;
    }
    _buildPuffs() {
      this.puf = this._ring(this.maxPuffs, ['iA', 'iV', 'iP', 'iG', 'iU', 'iS']);
      this.pufMeshes = this._puffMeshes(this.puf.g);
      // Стартовые облака: те же клубы в отдельном кольце, при залпе переиспользуются самые старые
      this.lpuf = this._ring(this.maxLaunchPuffs, ['iA', 'iV', 'iP', 'iG', 'iU', 'iS']);
      this.lpufMeshes = this._puffMeshes(this.lpuf.g);
      // Стартовый дым рисуется одним проходом ПОСЛЕ моделей ПУ, глубина — по передней грани своей ПУ (launchDepth)
      for (const m of this.lpufMeshes) {
        m.material.uniforms.uOnePass.value = 1;
        m.material.uniforms.uPush.value = 0.85;
      }
      // three.js r128 сортирует прозрачное сначала по renderOrder РОДИТЕЛЬСКОЙ группы (groupOrder), потом по своему.
      // Модели ПУ сидят в группах с renderOrder 18–20, поэтому дым из сцены (groupOrder 0) рисовался ДО них
      // и кузов ложился поверх. Своя группа с renderOrder 30 ставит стартовый дым строго после моделей
      this.lpufGroup = new THREE.Group();
      this.lpufGroup.renderOrder = 30;
      this.e.scene.add(this.lpufGroup);
      for (const m of this.lpufMeshes) this.lpufGroup.add(m);
      this.lpufGroup.add(this.ribMeshes[2]);
    }
    _puffMeshes(g) {
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      return this._meshes(
        g,
        `${this.haze.GLSL}
        ${COMMON}
        attribute vec4 iA; // место, время рождения
        attribute vec4 iV; // скорость, срок жизни
        attribute vec4 iP; // r0, r1 (м), плотность, вид: дробь — случайное число, целая часть — флаги
        // Флаги: 1 — пыль, 2 — приплюснутый вал у земли, 4 — подсвечен факелом снизу, 8 — дальнее пятно старта,
        // 16 — плоское пятно, лежащее на земле (закрывает поверхность, прямой линии среза не бывает)
        attribute vec4 iG; // высота земли под клубом, 1 — гасить у земли, время подсветки факелом (с)
        attribute vec4 iU; // своя ПУ: центр, радиус (0 — нет)
        attribute vec4 iS; // откуда вырвался клуб (срез ствола или газоотбойник), время пути до своего места, с (0 — рождается на месте)
        uniform float uH;
        varying vec2 vQ; varying vec4 vR; varying vec3 vX, vY, vZ; varying float vGlow, vDust, vHot, vGY, vGH, vGOn, vLie, vShade, vWarm;
        void main() {
          float age = uClock - iA.w, t = age / iV.w;
          if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float fl = floor(iP.w);
          float dust = mod(fl, 2.0), squash = mod(floor(fl / 2.0), 2.0), hot = mod(floor(fl / 4.0), 2.0), far = mod(floor(fl / 8.0), 2.0), lie = mod(floor(fl / 16.0), 2.0);
          // 32 — клуб обволакивания, прижатый к ПУ: почти не сносится ветром; 64 — клуб начала следа (светлая тень, как у ленты)
          float hug = mod(floor(fl / 32.0), 2.0), trail = mod(floor(fl / 64.0), 2.0);
          vec3 c = iA.xyz + (iV.xyz * 1.6 * (1.0 - exp(-age / 1.6)) + drift(iA.xyz, age, step(128.0, floor(iP.w)))) * (1.0 - 0.7 * hug);
          // Стартовый клуб вырывается из источника газа, тормозит и расширяется по пути, а не проявляется вокруг ПУ
          float fly = iS.w > 0.0 ? 1.0 - pow(1.0 - clamp(age / iS.w, 0.0, 1.0), 2.5) : 1.0;
          c += (iS.xyz - iA.xyz) * (1.0 - fly);
          vec3 to = cameraPosition - c;
          float dist = length(to), seed = fract(iP.w), km = c.y * 4.0;
          float r = mix(iP.x, iP.y, 1.0 - exp(-age / 5.0)) * (1.0 + 0.3 * t) * mix(0.2, 1.0, fly) * ${M};
          // Издалека старт читается одним мягким пятном: не меньше ~5 пикселей и не больше 0,6% дистанции камеры
          r = mix(r, min(max(r, dist * 0.0035), dist * 0.006), far);
          float px = r * uPx / max(dist, 1e-6);
          // Опираемся на землю: центр клуба не ниже трети его высоты над грунтом
          float hy = r * (1.0 - 0.6 * squash);
          c.y = mix(c.y, max(c.y, iG.x + hy * 0.35), iG.y);
          // Плотность растёт плавно (0 → пик за ~0,15 с), рассеивается к концу жизни
          // Плотность: рост за ~0,15 с → плато (iG.w — доля жизни) → долгий редеющий хвост до 0 (дым висит в воздухе)
          float x = clamp((t - iG.w) / max(1.0 - iG.w, 1e-3), 0.0, 1.0);
          // Хвост 1 → 0 без ступеньки: ~65% плотности на середине хвоста, ~20% на 80%, ноль только в самом конце
          float tail = iG.w > 0.0 ? pow(max(1.0 - x * x, 0.0), 1.6) : 1.0 - smoothstep(0.35, 1.0, t);
          float a = iP.z * smoothstep(0.0, iS.w > 0.0 ? 0.04 : iG.w > 0.0 ? 0.2 : 0.15, age) * tail * passWeight(c.y) * airFade(c);
          a *= mix(smoothstep(1.0, 4.0, px), smoothstep(1.2, 6.0, dist), far) * (1.0 - smoothstep(0.3, 0.9, px / uH)) * (1.0 - smoothstep(20.0, 40.0, km));
          if (a < 0.006) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float an = seed * 40.0 + (seed - 0.5) * age * 0.12;
          vQ = mat2(cos(an), sin(an), -sin(an), cos(an)) * position.xy;
          vX = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vY = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vZ = to / dist;
          vR = vec4(position.xy, seed, a);
          vDust = dust;
          vLie = lie;
          vShade = max(1.0 - uOnePass, trail); // клубы следа в полёте — светлая тень; стартовые облака у земли — прежний цвет
          vGlow = 0.5 * exp(-age / 0.1) * (1.0 - vDust);
          vWarm = step(iG.z, -0.01) * (1.0 + hot * exp(-age / 0.6)); // свыше 1 — огонь у газоотбойника в первую секунду
          vHot = hot * exp(-age / max(abs(iG.z), 0.2)); // подсветка факелом снизу, время — по классу ПУ
          vec3 off = (vX * position.x + vY * position.y) * r;
          off.y *= 1.0 - 0.6 * squash; // вал у земли приплюснут: сверху круглый, сбоку низкий
          // Широкое рваное затухание у земли (шум добавляется во фрагменте): ровной ступеньки нет
          vGY = c.y + off.y - iG.x; vGH = max(hy * 0.9, r * 0.6); vGOn = iG.y;
          if (lie > 0.5) {
            // Пятно на земле: горизонтальный квад чуть выше опоры, повернут случайно; освещается сверху
            vec2 q = vQ * r;
            c.y = iG.x + 0.25 * ${M};
            off = vec3(q.x, 0.0, q.y);
            vX = vec3(1.0, 0.0, 0.0); vY = vec3(0.0, 0.0, 1.0); vZ = vec3(0.0, 1.0, 0.0);
            vR.xy = vQ;
            vGOn = 0.0;
            // Ребром к камере пятно не показываем: с низкого ракурса его плоскость дала бы линию по низу колёс
            vR.w *= smoothstep(0.1, 0.5, abs(to.y) / dist) * mix(1.0, 0.55, smoothstep(0.6, 0.95, abs(to.y) / dist)); // сверху — не плоский белый блин
          }
          vec4 mvPosition = viewMatrix * vec4(c + off, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #ifdef USE_LOGDEPTHBUF_EXT
            // Пятна на земле остаются под ПУ; у клуба глубина — по его передней стороне
            if (uPush > 0.0 && lie < 0.5) vFragDepth = launchDepth(max(gl_Position.w - r * uPush, gl_Position.w * 0.5), iU, mix(1.0, smoothstep(0.2, 0.7, age), trail));
          #endif
        }`,
        `${this.haze.GLSL}
        ${FRAG}
        varying vec2 vQ; varying vec4 vR; varying vec3 vX, vY, vZ; varying float vGlow, vDust, vHot, vGY, vGH, vGOn, vLie, vShade, vWarm;
        void main() {
          #include <logdepthbuf_fragment>
          float d = length(vR.xy);
          if (d > 1.0) discard;
          float n = texture2D(uNoise, vQ * 0.17 + vR.z * 7.3).r * 0.65 + texture2D(uNoise, vQ * 0.42 + vR.z * 3.1).r * 0.35;
          float a = vR.w * smoothstep(0.0, 0.5, 1.0 - d - 0.55 * (1.0 - n));
          // У самой земли клуб мягко тает, поэтому карта не режет его прямой линией
          a *= mix(1.0, smoothstep(0.0, vGH, vGY + vGH * 0.6 * (n - 0.5)), vGOn);
          if (a < 0.01) discard;
          // Нормаль ближе к «вверх» и к краю клуба: центр не темнеет против Солнца (без «бубликов»)
          vec3 nrm = normalize(vX * vR.x * 0.7 + vY * vR.y * 0.7 + vZ * 0.35 * sqrt(1.0 - d * d) + vec3(0.0, 0.55, 0.0) + (n - 0.5) * vec3(0.5, 1.1, 0.4));
          float glow = vGlow + vHot * (0.55 - 0.45 * vR.y) * (0.7 + 0.6 * n); // снизу теплее
          vec3 col = smokeColorS(nrm, n, glow * (1.0 - 0.7 * min(vWarm, 1.0)), vDust, vShade);
          // свет факела окрашивает дым в янтарный, а не выбеливает его; к верху и в тени клуба он слабее
          col *= mix(vec3(1.0), vec3(1.0, 0.74, 0.47), clamp(vHot * min(vWarm, 1.0) * (0.95 - 0.55 * vR.y) * (0.1 + 1.5 * n), 0.0, 0.9));
          col *= mix(1.0, 0.72 + 0.42 * n + 0.08 * vR.y, min(vWarm, 1.0)); // объём клубов виден и в густом облаке
          // Как на съёмке пуска 2019 года: под установкой ослепительный огонь, выше он быстро сходит на янтарный дым
          float fire = max(vWarm - 1.0, 0.0) * exp(-max(vGY, 0.0) / ${F(5)} / ${M}) * (0.6 + 4.0 * n) * (1.0 - 0.5 * d);
          col = mix(col, mix(vec3(1.0, 0.55, 0.16), vec3(1.0, 0.85, 0.5), clamp(fire * 1.1 - 0.2, 0.0, 1.0)), clamp(fire * 1.5, 0.0, 1.0));
          if (vLie > 0.5) {
            // Пятно на земле: не белая «лужа», а тёплый пыльно-серо-охристый слой, рваный по шуму; отсвет факела сильнее
            a *= 0.6 + 0.55 * n;
            col = mix(col, col * vec3(0.86, 0.8, 0.7), 0.6 + 0.4 * vDust) + vec3(1.0, 0.5, 0.15) * vHot * (1.0 - d) * 0.45;
          }
          gl_FragColor = vec4(col * a, a);
        }`,
        [13.95, 23.1]
      );
    }
    _buildFlames() {
      this.flm = this._ring(this.maxFlames, ['iA', 'iB', 'iP']);
      const g = this.flm.g;
      // Первая грань вытянута вдоль струи, вторая — ослепительное пятно у сопла, всегда лицом к камере
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1], 3));
      g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
      this.flmMeshes = this._meshes(
        g,
        `#include <common>
        #include <logdepthbuf_pars_vertex>
        uniform float uPx; uniform vec3 uHazeSunDir;
        attribute vec4 iA; // срез сопла, яркость
        attribute vec4 iB; // куда бьёт струя, случайное число
        attribute vec4 iP; // длина, радиус, разрежённость воздуха
        varying vec3 vQ; varying vec4 vF; varying float vL; varying vec3 vN;
        void main() {
          vL = iP.w;
          vec3 to = cameraPosition - iA.xyz;
          float dist = length(to), px = uPx / max(dist, 1e-6);
          to /= dist;
          vec3 p;
          float dim = 1.0;
          // Радиус сопла в долях ширины грани, вытянутость струи и скруглённый заход внутрь сопла: в разрежённом воздухе
          // грань в несколько раз шире сопла, и без этого струя начиналась бы ровным срезом во всю ширину
          float noz = 0.36 / (1.0 + mix(2.2, 7.0, step(0.5, iP.w)) * iP.z);
          float asp = iP.x / iP.y;
          float cap = 0.9 * noz / asp;
          vN = vec3(noz, asp, cap);
          vQ = position;
          if (position.z < 0.5) {
            vQ.x = mix(-cap, 1.0, position.x);
            vec3 side = cross(iB.xyz, to);
            side /= max(length(side), 1e-4);
            p = iA.xyz + iB.xyz * vQ.x * iP.x + side * position.y * max(iP.y, 0.7 / px);
          } else {
            // Издалека факел остаётся яркой точкой, а за сотни километров плавно гаснет
            // У жидкостной струи раздувается только облако газа, само яркое пятно остаётся размером с сопло
            float spot = iP.y / (1.0 + 5.5 * iP.z * step(0.5, iP.w));
            // Огонёк уменьшается с расстоянием вместе со шлейфом: дальше ~2 км пиксельный минимум тает
            float r = spot * 1.5, w = max(r, mix(2.6, 0.9, smoothstep(2.0, 24.0, dist * 4.0)) / px);
            float nk = 1.0 - smoothstep(-0.12, 0.10, uHazeSunDir.y); // в темноте вокруг пламени сияние, и видно его дальше
            vF.w = nk;
            dim = mix(1.0, 0.8, step(r, w)) * (1.0 - 0.75 * smoothstep(60.0, 160.0, dist));
            vec3 X = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
            vec3 Y = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
            // Вблизи (пятно крупнее нескольких пикселей) свет вытянут вдоль струи; y, z — куда она идёт на экране
            vN = vec3(smoothstep(4.0, 22.0, r * px), dot(iB.xyz, X), dot(iB.xyz, Y));
            w *= mix(1.0, 16.0, nk);
            p = iA.xyz + iB.xyz * spot * 0.7 + (X * position.x + Y * position.y) * w + to * r;
          }
          // Твердотопливные («Град», перехватчики) с ~50 км почти не видны; жидкостные баллистические не меняются
          if (iP.w < 0.5) dim *= 1.0 - mix(0.96, 0.55, position.z < 0.5 ? 0.0 : vF.w) * smoothstep(8.0, 50.0, dist * 4.0);
          vF = vec4(iA.w * dim, iB.w, iP.z, position.z < 0.5 ? 0.0 : vF.w);
          vec4 mvPosition = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }`,
        `#include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uNoise; uniform float uClock;
        varying vec3 vQ; varying vec4 vF; varying float vL; varying vec3 vN;
        void main() {
          #include <logdepthbuf_fragment>
          vec3 c; float a;
          if (vQ.z > 0.5) {
            float d = length(vQ.xy);
            if (d > 1.0) discard;
            float k = pow(max(1.0 - d * mix(1.0, 16.0, vF.w), 0.0), 2.2);
            c = mix(vec3(1.0, 0.62, 0.2), vec3(1.0, 0.97, 0.86), smoothstep(0.1, 0.55, k));
            a = min(1.0, k * mix(1.9, 1.2, min(vL, 1.0))) * (1.0 - 0.3 * min(vL, 1.0) * vF.z);
            if (vF.w > 0.0) { // ночь: то же пятно в середине и широкое сияние вокруг
              float ko = pow(max(1.0 - d * 11.0, 0.0), 1.1), ha = 0.62 * exp(-d * 9.0) + 0.14 * pow(1.0 - d, 2.0);
              ha *= smoothstep(1.0, 0.6, d);
              float an = min(1.0, ko * 1.9 + ha);
              // Вблизи вместо ровного диска: небольшое ядро у среза сопла и ореол, который плавно сходит на нет
              float fs = length(vN.yz), al = fs > 1e-3 ? dot(vQ.xy, vN.yz) / fs : 0.0, ac = sqrt(max(d * d - al * al, 0.0));
              float rr = 24.0 * length(vec2(ac, (al - 0.03 * fs) / (1.0 + 1.3 * fs)));
              float cn = exp(-rr * rr / 0.55), hn = (0.40 / (1.0 + rr * rr / 2.6) + 0.13 * exp(-d * 4.5)) * pow(1.0 - d, 2.0);
              an = mix(an, min(1.0, 0.95 * cn + hn), vN.x);
              ko = mix(ko, cn * 0.8 + 0.10 * hn, vN.x);
              c = mix(c, mix(vec3(1.0, 0.50, 0.16), vec3(1.0, 0.95, 0.82), clamp(ko * 1.6 + 0.3 * exp(-d * 9.0), 0.0, 1.0)), vF.w);
              a = mix(a, an, vF.w);
            }
          } else if (vL > 0.5) {
            // Жидкостный. У земли узкая полупрозрачная струя с ромбами; выше ромбы быстро исчезают, и в разрежённом
            // воздухе газ расширяется: крохотное яркое ядро у сопла и большое прозрачное облако без чётких краёв
            float u = max(vQ.x, 0.0), vac = vF.z, dia = vL - 1.0;
            float flow = fract(uClock * 0.37) * 10.0;
            float n = texture2D(uNoise, vec2(u * 0.8 - fract(uClock * 3.7) + vF.y, vQ.y * 0.2 + vF.y * 3.0)).r;
            float n2 = texture2D(uNoise, vec2(u * 0.42 - flow * 0.3 + vF.y, vQ.y * 0.31 + flow * 0.1)).r;
            float n3 = texture2D(uNoise, vec2(u * 1.3 - flow * 0.7, vQ.y * 0.9 + vF.y * 5.0)).r;
            float v = abs(vQ.y + ((n2 - 0.48) * 0.75 + (n3 - 0.48) * 0.3) * u * vac);
            float low = mix(0.40, 0.62, smoothstep(0.0, 0.22, u)) * mix(1.0, 0.5, u);
            float body = mix(low, 0.05 + 0.62 * pow(u, 0.6), vac);
            float e = 1.0 - v / body;
            float jet = smoothstep(0.0, 0.55, e) * pow(1.0 - u, 1.1) * (0.82 + 0.3 * n);
            float cloud = exp(-1.9 * v * v / (body * body)) * (0.10 + exp(-u * 4.2)) * (1.0 - smoothstep(0.45, 1.0, u + (n2 - 0.48) * 0.7));
            cloud *= (0.55 + 0.95 * mix(n2, n3, 0.45)) * (1.0 - smoothstep(0.7, 1.0, abs(vQ.y)));
            // Ромбы: цепочка сужений и узлов, каждый следующий слабее
            float ph = u * 7.5, cell = fract(ph), w = 0.30 * (1.0 - abs(cell * 2.0 - 1.0)) * exp(-u * 1.6);
            float diamond = smoothstep(0.0, 0.10, w - v * 0.95) * exp(-u * 2.6) * step(ph, 6.0) * dia;
            float coreLow = smoothstep(0.0, 0.7, 1.0 - v / (body * 0.55)) * exp(-u * 3.4);
            float cw = 0.03 + 0.30 * u;
            float coreHigh = exp(-v * v / (cw * cw)) * exp(-u * 15.0) * 1.4;
            float core = mix(coreLow, coreHigh, vac);
            vec3 cl = mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.76, 0.34), clamp(core * 1.3 + (1.0 - u) * 0.35, 0.0, 1.0));
            cl = mix(cl, vec3(1.0, 0.95, 0.80), clamp(diamond + core * 0.35, 0.0, 1.0));
            vec3 ch = mix(vec3(1.0, 0.74, 0.50), vec3(0.72, 0.82, 1.0), smoothstep(0.04, 0.42, u + 0.22 * v / body));
            ch = mix(ch, vec3(1.0, 0.97, 0.84), clamp(core * 1.3, 0.0, 1.0));
            c = mix(cl, ch, smoothstep(0.1, 0.75, vac));
            float flick = 1.0 + 0.10 * (texture2D(uNoise, vec2(uClock * 1.9 + vF.y, 0.3)).r - 0.5);
            a = clamp((mix(jet * 0.62, cloud * 1.0, vac) + core * mix(0.5, 1.0, vac)) * flick + diamond * 0.8, 0.0, 1.0);
          } else {
            float u = max(vQ.x, 0.0), v = abs(vQ.y);
            float n = texture2D(uNoise, vec2(u * 0.55 - fract(uClock * 5.3) + vF.y, vQ.y * 0.22 + vF.y * 3.0)).r;
            float n2 = texture2D(uNoise, vec2(u * 1.7 - fract(uClock * 9.1), vQ.y * 0.7 + vF.y)).r;
            float body = mix(0.42, 0.95, smoothstep(0.0, 0.3, u)) * mix(1.0, 0.35, u * u);
            float e = 1.0 - v / body - 0.55 * u * (1.0 - n);
            float mantle = smoothstep(0.0, 0.5, e) * (1.0 - smoothstep(0.45, 1.0, u + 0.35 * (n - 0.5)));
            float core = smoothstep(0.0, 0.5, 1.0 - v / (body * 0.5)) * exp(-u * 4.2) * (0.86 + 0.24 * cos(u * 46.0));
            float spark = smoothstep(0.72, 0.9, n2) * mantle;
            c = mix(vec3(1.0, 0.36, 0.06), vec3(1.0, 0.72, 0.28), clamp(1.0 - u * 1.4 + 0.5 * (n - 0.5), 0.0, 1.0));
            c = mix(c, vec3(1.0, 0.98, 0.88), clamp(core * 1.5 + spark * 0.8, 0.0, 1.0));
            a = clamp(mantle * (0.72 + 0.4 * n) + core, 0.0, 1.0);
          }
          if (vQ.z < 0.5) {
            // Струя выходит из сопла по его размеру и плавно раскрывается колоколом
            float w = vQ.x < 0.0 ? vN.x * sqrt(max(0.0, 1.0 - vQ.x * vQ.x / (vN.z * vN.z))) : vN.x + 1.6 * (1.0 - exp(-vQ.x * vN.y * 0.55));
            a *= 1.0 - smoothstep(0.35, 1.0, abs(vQ.y) / max(w, 1e-4));
          }
          a *= vF.x;
          if (a < 0.006) discard;
          gl_FragColor = vec4(c * a * 1.15, a * mix(0.8, 0.35, vF.z) * mix(1.0, 0.72, min(vL, 1.0)));
        }`,
        [23.5]
      );
    }

    // Старые конусы факела остаются в модели (на них опирается логика ступеней), но камера их больше не рисует
    prepare(modelType, mesh) {
      if (!KINDS[modelType]) return;
      const motors = [];
      const liquid = KINDS[modelType].liquid;
      (liquid ? mesh.userData.plumeGroup : mesh).traverse((o) => {
        if (!o.isMesh || !o.material.isMeshBasicMaterial || o.material.depthWrite || !o.material.transparent) return;
        o.layers.set(31);
        if (o.geometry.type !== 'ConeGeometry') return;
        // У каждого двигателя берём внешний конус: он задаёт место сопла и размер струи
        const p = o.geometry.parameters;
        const c = { o, liquid, h: p.height, r: p.radius, op: o.material.opacity };
        const i = motors.findIndex((x) => x.o.parent === o.parent);
        if (i < 0) motors.push(c);
        else if (c.h > motors[i].h) motors[i] = c;
      });
      mesh.userData.solidMotors = motors;
    }

    _put(ring, i, name, x, y, z, w) {
      const a = ring.a[name].array;
      const k = i * 4;
      a[k] = x;
      a[k + 1] = y;
      a[k + 2] = z;
      a[k + 3] = w;
      if (i < ring.lo) ring.lo = i;
      if (i > ring.hi) ring.hi = i;
    }
    // Ничего живого не стирается за один кадр: пока до перезаписи остаётся запас, самые старые отрезки тают за ~2,5 с симуляции
    _retireOldest(ring) {
      const dt = Math.max(0, this.clock - (this.cutClock || 0));
      this.cutClock = this.clock;
      const k = ring.head + Math.floor(ring.max * 0.2);
      if (ring.used < ring.max && k < ring.max) return;
      const birth = ring.a.iA.array;
      const target = birth[(k % ring.max) * 4 + 3];
      const oldest = birth[(ring.used < ring.max ? 0 : ring.head) * 4 + 3];
      const from = Math.max(this.u.uCut.value, oldest);
      if (target > from) this.u.uCut.value = Math.min(target, from + dt * (1.2 + 0.15 * (target - from)));
    }
    _next(ring) {
      const i = ring.head;
      ring.head = (i + 1) % ring.max;
      ring.used = Math.max(ring.used, i + 1);
      return i;
    }
    // Кольцо стартовых облаков: если слот у головы ещё виден, среди ближайших 48 берётся самый поблёкший
    // (наибольшая доля прожитой жизни) — при переполнении живая середина облака не исчезает
    _nextLaunch(ring) {
      const i0 = this._next(ring);
      if (ring.used < ring.max) return i0;
      const A = ring.a.iA.array;
      const V = ring.a.iV.array;
      const now = this.clock;
      let best = i0;
      let bestF = (now - A[i0 * 4 + 3]) / Math.max(1e-3, V[i0 * 4 + 3]);
      for (let s = 1; s < 48 && bestF < 0.9; s++) {
        const j = (i0 + s) % ring.max;
        const f = (now - A[j * 4 + 3]) / Math.max(1e-3, V[j * 4 + 3]);
        if (f > bestF) {
          bestF = f;
          best = j;
        }
      }
      return best;
    }
    // flags: 1 — пыль, 2 — вал у земли, 4 — подсвечен факелом, 8 — дальнее пятно (см. шейдер клубов)
    // ground — { y, hot }: высота опоры и время подсветки факелом; без него клуб висит свободно
    // plateau — доля жизни с полной плотностью, потом медленный хвост рассеивания (0 — старый профиль следа)
    _puff(p, v, birth, life, r0, r1, alpha, flags, ring = this.puf, ground = null, plateau = 0, unit = null, src = null) {
      const i = ring === this.lpuf ? this._nextLaunch(ring) : this._next(ring);
      this._put(ring, i, 'iA', p.x, p.y, p.z, birth);
      this._put(ring, i, 'iV', v.x, v.y, v.z, life);
      this._put(ring, i, 'iP', r0, r1, alpha, (+flags || 0) + rnd(0.01, 0.98));
      this._put(ring, i, 'iG', ground ? ground.y : 0, ground ? 1 : 0, ground ? ground.hot : 0.45, plateau);
      this._put(ring, i, 'iS', src ? src.x : 0, src ? src.y : 0, src ? src.z : 0, src ? src.sec : 0);
      const w = unit || (ring === this.lpuf ? this.unitNow : null);
      this._put(ring, i, 'iU', w ? w.x : 0, w ? w.y : 0, w ? w.z : 0, w ? w.r : 0);
      this.lastDeath = Math.max(this.lastDeath, birth + life);
    }
    // Тёплое пятно света от факела на земле под точкой пуска: плоский квад, без источников света
    _buildGlows() {
      this.glw = this._ring(this.maxGlows, ['iA', 'iP']);
      const g = this.glw.g;
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uClock: this.u.uClock },
        vertexShader: `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          uniform float uClock;
          attribute vec4 iA; // место, время рождения
          attribute vec4 iP; // радиус (м), время свечения (с), яркость
          varying vec2 vQ; varying float vK;
          void main() {
            float age = uClock - iA.w;
            vK = iP.z * smoothstep(0.0, 0.05, age) * exp(-max(age, 0.0) / iP.y) * step(age, iP.y * 5.0);
            if (vK < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
            float r = iP.x * (1.0 + 0.35 * (1.0 - exp(-age / 0.6))) * ${M};
            vQ = position.xy;
            vec4 mvPosition = viewMatrix * vec4(iA.xyz + vec3(position.x, 0.0, position.y) * r, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          varying vec2 vQ; varying float vK;
          void main() {
            #include <logdepthbuf_fragment>
            float d = dot(vQ, vQ);
            float k = vK * exp(-d * 3.2) * (1.0 - smoothstep(0.7, 1.0, d));
            if (k < 0.002) discard;
            gl_FragColor = vec4(mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.82, 0.52), exp(-d * 9.0)) * k, 0.0);
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor
      });
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 13.9;
      mesh.visible = false;
      mesh.raycast = () => {};
      this.e.scene.add(mesh);
      this.glwMesh = mesh;
    }
    _segment(i, a, b, st) {
      const K = st.K;
      this._put(this.rib, i, 'iA', a.x, a.y, a.z, a.t);
      this._put(this.rib, i, 'iB', b.x, b.y, b.z, b.t);
      this._put(this.rib, i, 'iTA', a.dx, a.dy, a.dz, a.s);
      this._put(this.rib, i, 'iTB', b.dx, b.dy, b.dz, b.s);
      this._put(this.rib, i, 'iP', K.r0Hi ? K.r0 + (K.r0Hi - K.r0) * clamp01((a.s - 1200) / 2800) : K.r0, K.r1, st.life * (K.small ? -1 : 1), Math.round(K.alpha * 100) + (K.liquid ? 200 : 0) + (K.long && this.long ? 400 : 0) + K.rag * 0.95);
      this._put(this.rib, i, 'iK', a.q, b.q, st.kind === 'tamir' ? 1 + (st.seed % 1) : st.kind === 'rocket' ? 3 + (st.seed % 1) : K.lump ? -1 - (st.seed % 1) : 0, 0);
      const w = st.unit;
      this._put(this.rib, i, 'iU', w ? w.x : 0, w ? w.y : 0, w ? w.z : 0, w ? w.r : 0);
      this.lastDeath = Math.max(this.lastDeath, b.t + st.life);
    }

    // Габарит модели ПУ: опора облаков (низ модели — видимая земля) и место для обволакивания. Считается один раз
    _unitBox(unit, origin) {
      const ud = unit && unit.userData;
      if (ud && ud.plumeBox) return ud.plumeBox;
      const b = new THREE.Box3();
      if (unit) {
        unit.updateMatrixWorld(true);
        unit.traverse((o) => {
          if (!o.isMesh || !o.visible || !o.geometry || o.geometry.type === 'CircleGeometry') return; // площадка под ПУ не в счёт
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          b.union(this._box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
        });
      }
      if (b.isEmpty()) {
        const g = this.e.getTerrainY(origin.x, origin.z);
        b.min.set(origin.x - 0.002, g, origin.z - 0.002);
        b.max.set(origin.x + 0.002, Math.max(origin.y, g + 0.002), origin.z + 0.002);
      }
      if (ud) ud.plumeBox = b;
      return b;
    }

    // Габарит пускового блока на момент пуска (он может быть повёрнут); общий Box3, без аллокаций
    _blockBox(block) {
      const b = (this._blk = this._blk || new THREE.Box3()).makeEmpty();
      block.updateMatrixWorld(true);
      block.traverse((o) => {
        if (!o.isMesh || !o.visible || !o.geometry) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        b.union(this._box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
      });
      return b;
    }

    // Старт по слоям LAUNCH_PLUME_VFX_CONFIG (engine3d.js), все размеры в км. Опора — низ модели ПУ (unit):
    // струя по −launchDir до земли и веер вдоль неё, вал газа, облако вокруг всего габарита ПУ, столб к следу,
    // кольцо пыли, тёплое пятно на земле и одно мягкое пятно для дальнего вида
    launch(kind, origin, dir, unit = null, block = null) {
      const C = window.LAUNCH_PLUME_VFX_CONFIG;
      const P = C && C.profiles[kind];
      if (!P) return;
      // Три независимых таймера: подсветка (glow.sec), плотное обволакивание (engulf.sec), остаточный дым и пыль
      const T = P.timers || { smokeLifeSec: P.roll.lifeSec, dustLifeSec: P.dust.lifeSec };
      const U = window.KM_TO_UNITS / 1000; // единиц сцены на метр
      const R = this.lpuf;
      const now = this.clock;
      const box = this._unitBox(unit, origin);
      const ground = box.min.y + C.groundLiftKm * 1000 * U;
      // Своя ПУ для глубины дыма: центр и радиус габарита вместе с мачтой и рамой; начало следа находит её по точке пуска
      const ux = (box.max.x - box.min.x) / 2, uy = (box.max.y - box.min.y) / 2, uz = (box.max.z - box.min.z) / 2;
      this.unitNow = { x: box.min.x + ux, y: box.min.y + uy, z: box.min.z + uz, r: Math.hypot(ux, uy * 0.5, uz), ox: origin.x, oy: origin.y, oz: origin.z, at: now, gy: ground };
      this.units.push(this.unitNow);
      if (this.units.length > 32) this.units.shift();
      const G = { y: ground, hot: rnd(P.glow.sec[0], P.glow.sec[1]) * (P.wings ? -0.6 : 0.6) }; // минус — тёплый оттенок («Хец»)
      const rr = (a) => rnd(a[0], a[1]);
      // Четыре независимых таймера: glow.sec — подсветка, engulf.sec — плотная фаза (плато дыма вокруг неё),
      // smokeLifeSec / dustLifeSec — полное время видимости дыма и пыли (пыль дольше и ниже)
      const peakS = rr(P.engulf.sec);
      const plat = (life, k = 1) => Math.min(0.3, (peakS * k) / life);
      // Обволакивание — вокруг пускового блока (у ПВО — контейнер, а не мачты и радар узла)
      const bb = block ? this._blockBox(block) : box;
      if (block) {
        // Плюс рама, опоры, кабина и низ мачты рядом с блоком — но не дальше половины его размера
        const gx = (bb.max.x - bb.min.x) / 2, gy = (bb.max.y - bb.min.y) / 2, gz = (bb.max.z - bb.min.z) / 2;
        bb.min.set(Math.max(box.min.x, bb.min.x - gx), bb.min.y, Math.max(box.min.z, bb.min.z - gz));
        bb.max.set(Math.min(box.max.x, bb.max.x + gx), Math.min(box.max.y, bb.max.y + gy * 0.4), Math.min(box.max.z, bb.max.z + gz));
      }
      const cx = (bb.min.x + bb.max.x) / 2;
      const cz = (bb.min.z + bb.max.z) / 2;
      const hx = Math.max(2 * U, (bb.max.x - bb.min.x) / 2);
      const hz = Math.max(2 * U, (bb.max.z - bb.min.z) / 2);
      const top = Math.max(bb.max.y, ground + 3 * U);
      const m = (km) => km * 1000; // км → м
      // Куда уходит струя у земли: назад по −launchDir; у вертикальных ПУ — во все стороны
      const bx = -dir.x;
      const bz = -dir.z;
      const tilt = Math.hypot(bx, bz);
      const inclined = tilt > 0.25;
      const fan = (spread) => {
        const an = inclined ? Math.atan2(bz, bx) + rnd(-spread, spread) : Math.random() * Math.PI * 2;
        return this._d.set(Math.cos(an), 0, Math.sin(an));
      };
      const v = this._t;
      const p = this._p;
      // 1. Струя: от сопла по −launchDir до земли, дальше веером вдоль поверхности
      const J = P.jet;
      const down = Math.max(0, origin.y - ground) / Math.max(0.05, dir.y); // путь струи по −launchDir до земли
      for (let i = 0; i < J.count; i++) {
        const k = (i + Math.random()) / J.count;
        const len = m(rr(J.lengthKm)) * U;
        let s = k * len;
        const w = m(rr(J.widthKm)) * U * (0.35 + 0.65 * k);
        if (s <= down) {
          p.copy(origin).addScaledVector(dir, -s);
        } else {
          const f = fan(0.55);
          p.copy(origin).addScaledVector(dir, -down);
          p.x += f.x * (s - down);
          p.z += f.z * (s - down);
        }
        p.y = Math.max(p.y, ground);
        const f = fan(0.8);
        v.set(f.x, 0.1, f.z).multiplyScalar(w * 0.6);
        const lj = rr(T.smokeLifeSec);
        const jd = P.engulf.dome ? 2 : 1; // у «Тамира» струя у земли шире и мягче: не яркий шарик
        this._puff(p, v, now + k * 0.08, lj, w * 0.35 * jd, w * jd, J.alpha / jd, 4 | (Math.random() < P.dustShare ? 1 : 0), R, G, plat(lj));
        // Хвост струи у земли — плоское пятно на грунте
        const ld = rr(T.dustLifeSec);
        if (k > 0.5 && s > down) this._puff(p, v, now + k * 0.08, ld, w * 0.6, w * 1.6, Math.max(J.alpha, 0.85), 16 | 4 | (Math.random() < P.dustShare ? 1 : 0), R, G, plat(ld, 0.8));
      }
      // 2. Вал газа по земле: приплюснутый, растекается и тормозит (путь проходит за ~1,6 с), сносится ветром
      // Центр вала — там, где струя касается земли (или где она кончается, если не достаёт)
      const reach = Math.min(down, m(J.lengthKm[1]) * U);
      const jx = origin.x + bx * reach;
      const jz = origin.z + bz * reach;
      for (let i = 0; i < P.roll.count; i++) {
        const f = fan(1.1);
        const dist = m(rr(P.roll.radiusKm)) * Math.sqrt(rnd(0.15, 1)) * U;
        const r1 = m(rr(P.roll.puffKm));
        v.set(f.x, 0, f.z).multiplyScalar(dist / 1.6);
        p.set(jx, ground, jz);
        const fl = 4 | (Math.random() < P.dustShare ? 1 : 0);
        const late = now + rnd(0, P.roll.lateSec || 0.2);
        // Плотное пятно на земле: закрывает текстуру поверхности, край рваный и мягкий
        const ld = rr(T.dustLifeSec);
        this._puff(p, v, late, ld, r1 * 0.9, r1 * 1.8, 0.78, 16 | fl, R, G, plat(ld, 0.8));
        // Объём над ним: круглый клуб, опирается на землю с мягким рваным затуханием (стена вала, а не плоская подложка)
        const ls = rr(T.smokeLifeSec);
        this._puff(p, v, late, ls, r1 * 0.55, r1, P.roll.alpha, 4, R, G, plat(ls)); // объём белёсый: пыль — в пятнах и ободе, без песочных «блинов»
      }
      // 5. Кольцо пыли: тонкий быстрый песчаный обод по краю вала, рваный от шума клубов. Идёт раньше обволакивания: порядок в кольце — порядок рисования, пыль на земле не ложится поверх белых клубов
      for (let i = 0; i < P.dust.count; i++) {
        const an = (i / P.dust.count) * Math.PI * 2 + rnd(-0.2, 0.2);
        const dist = m(rr(P.dust.radiusKm)) * U;
        const f = inclined && Math.random() < 0.5 ? fan(1.2) : this._d.set(Math.cos(an), 0, Math.sin(an));
        v.set(f.x, 0, f.z).multiplyScalar(dist / 1.6);
        p.set(jx, ground, jz);
        const r1 = m(rr(P.dust.puffKm));
        const ld = rr(T.dustLifeSec);
        this._puff(p, v, now + rnd(0.05, 0.2), ld, r1 * 0.5, r1 * 1.6, P.dust.alpha * rnd(0.6, 1), 1 | 16, R, G, plat(ld, 0.6));
      }
      // Откуда летит клуб обволакивания: низ — из-под ствола (газоотбойник), верх у контейнерных ПУ — из среза ствола,
      // когда ракета его освободила. Возвращает источник; wait — задержка рождения
      const src = { x: 0, y: 0, z: 0, sec: 0, wait: 0 };
      const from = (q) => {
        const up = P.engulf.skirt && q.y > ground + 0.55 * (top - ground);
        src.x = up ? origin.x : jx;
        src.y = up ? top : ground + 0.5 * U;
        src.z = up ? origin.z : jz;
        const d = Math.hypot(q.x - src.x, q.y - src.y, q.z - src.z) / U;
        src.sec = Math.min(0.7, 0.14 + d / 32);
        // первыми вылетают те, кому дальше лететь; ближние заполняют облако следом
        src.wait = (up ? 0.06 : 0) + rnd(0, 0.22) * (1 - Math.min(0.7, d / 14));
        return src;
      };
      // Пятно под самой ПУ: земля под машиной и вокруг колёс тонет в дыму
      for (let i = 0; i < 4; i++) {
        p.set(cx + rnd(-0.6, 0.6) * hx, ground, cz + rnd(-0.6, 0.6) * hz);
        v.set(rnd(-1, 1), 0, rnd(-1, 1)).multiplyScalar(hx * 0.2);
        const r1 = Math.max(hx, hz) * rnd(1.0, 1.3) / U;
        const lifeU = rr(T.dustLifeSec);
        from(p);
        this._puff(p, v, now + src.wait, lifeU, r1 * 0.6, r1, 0.8, 16 | 4, R, G, Math.min(0.6, peakS / lifeU), null, src);
      }
      // 3. Обволакивание: клубы по всему габариту ПУ — спереди, сзади, по бокам и над крышей; густо, затем рассеиваются
      const E = P.engulf;
      const pad = m(E.padKm) * U;
      const back = inclined ? 0.35 : 0; // у наклонных ПУ дым гуще у кормы (по −launchDir)
      const aN = Math.random() * Math.PI * 2;
      for (let i = 0; i < E.count; i++) {
        // Оболочка вокруг блока: спереди, по бокам, сзади, у колёс и над контейнером (не только внутри корпуса)
        // Равномерно по кругу и высоте (золотой угол): со случайными углами перед контейнером оставались дыры
        const an = i * 2.39996 + aN + rnd(-0.25, 0.25);
        const sh = 0.2 + 0.9 * Math.sqrt(((i * 0.618034) % 1)); // по всему объёму: и над серединой контейнера, не только кольцом
        p.set(
          cx + Math.cos(an) * (hx + pad) * sh + bx * back * hx,
          ground + Math.pow((i + Math.random()) / E.count, 0.8) * (top - ground + pad * 0.6),
          cz + Math.sin(an) * (hz + pad) * sh + bz * back * hz
        );
        if (E.dome) { // купол: кверху клубы сходятся к середине, углов у облака нет
          const h = Math.min(1, (p.y - ground) / Math.max(top - ground, 1e-6));
          const k = 1.15 - 0.6 * h * h;
          p.x = cx + (p.x - cx) * k;
          p.z = cz + (p.z - cz) * k;
        }
        const ox = p.x - cx;
        const oz = p.z - cz;
        const ol = Math.hypot(ox, oz) || 1;
        const sw = m(E.swirlKm) * U;
        v.set((ox / ol) * sw - (oz / ol) * sw * 0.6, m(E.riseKm) * U * rnd(0.4, 1), (oz / ol) * sw + (ox / ol) * sw * 0.6).multiplyScalar(1 / 1.6);
        // Клуб не меньше заданной доли габарита ПУ, иначе крупную установку он не прикроет
        const r1 = Math.max(m(rr(E.puffKm)), (E.boxFrac || 0) * ((hx + hz) / 2 / U) * rnd(0.9, 1.3));
        // Плотная фаза длится E.sec, потом клубы тают: alpha начинает падать с 35% жизни
        // Плотная фаза — engulfPeak (E.sec), затем ядро расширяется, сносится и долго редеет (smokeLifeSec): ПУ проступает
        // Плотно E.sec, затем ПУ проступает revealSec: клуб прижат к ней (флаг 32) и редеет до нуля
        const peakE = rr(E.sec);
        const lifeE = peakE + rr(E.revealSec || [2, 4]);
        // Купол: у середины густо (прячет ПУ), к краю клубы больше и прозрачнее — ровной кромки у облака нет
        const rim = E.dome ? Math.min(1, sh / 1.1) : 0;
        from(p);
        this._puff(p, v, now + src.wait + (E.dome && p.y > origin.y ? tamirUpSec((p.y - origin.y) / U) + 0.05 : 0), lifeE * (1 + 0.5 * rim), r1 * (0.95 + 0.15 * rim), r1 * (1.45 + 0.7 * rim), E.alpha * (1 - 0.6 * rim * rim * rim), 4 | 32, R, G, peakE / lifeE * (1 - 0.5 * rim), null, src);
      }
      // 3в. «Хец»: низкие клубы по всей раме, вплоть до генератора: из-под дыма не торчат колёса и опоры
      if (E.skirt) {
        const GL = { y: ground - 2.2 * U, hot: G.hot }; // тает ниже земли, поэтому у самых колёс дым ещё плотный
        const nz = 6, nx = 5;
        for (let i = 0; i < nz * nx; i++) {
          p.set(
            box.min.x - 1.5 * U + (box.max.x - box.min.x + 3 * U) * (((i % nx) + rnd(0.2, 0.8)) / nx),
            ground + rnd(0.3, 2.6) * U,
            box.min.z - 1.5 * U + (box.max.z - box.min.z + 3 * U) * ((Math.floor(i / nx) + rnd(0.2, 0.8)) / nz)
          );
          v.set(rnd(-1, 1), rnd(0, 0.6), rnd(-1, 1)).multiplyScalar(0.8 * U);
          const pe = rr(E.sec), le = pe + rr(E.revealSec), r1 = rnd(1.9, 2.7);
          from(p);
          this._puff(p, v, now + src.wait, le, r1 * 0.8, r1 * 1.5, E.alpha, 4 | 32, R, GL, pe / le, null, src);
        }
      }
      // 3а. Редкая дымка у корпуса на всё время остаточного дыма: ПУ не стоит резкой посреди дымящегося пятна
      for (let i = 0; i < 10; i++) {
        const an = i * 2.39996 + aN;
        const sh = Math.sqrt((i + 0.5) / 10);
        p.set(cx + Math.cos(an) * hx * sh, ground + rnd(0.1, 0.9) * (top - ground), cz + Math.sin(an) * hz * sh);
        v.set(rnd(-1, 1), rnd(0.2, 0.8), rnd(-1, 1)).multiplyScalar(m(E.swirlKm) * U / 1.6);
        const r1 = Math.max(m(rr(E.puffKm)), (E.boxFrac || 0.35) * ((hx + hz) / 2 / U) * rnd(1.1, 1.5));
        const lh = rr(T.smokeLifeSec);
        from(p);
        this._puff(p, v, now + 0.1 + src.wait, lh, r1 * 0.8, r1 * 1.6, 0.34, 4 | 32, R, G, plat(lh), null, src);
      }
      // 3б. Шапка над крышей: клубы по площади габарита на 1–3,5 м выше Box3.max.y — ПУ укрыта и с верхнего ракурса
      const capN = E.dome ? 24 : Math.max(8, Math.round(E.count * 0.5));
      for (let i = 0; i < capN; i++) {
        p.set(
          cx + rnd(-1, 1) * hx + bx * back * hx * 0.4,
          top + rnd(0.4, 2.5) * U,
          cz + rnd(-1, 1) * hz + bz * back * hz * 0.4
        );
        if (E.dome) {
          // Компактная шапка у самого блока ТПК (до 9 м): плавно соединяет облако старта со сплошной лентой следа без разрозненных «кружков»
          const k = (i + Math.random()) / capN, an = i * 2.39996 + aN;
          const wide = (1 - k) * (1 - k), off = Math.sqrt(Math.random()) * (0.55 * wide + 0.05) * Math.min(hx, hz);
          p.copy(origin).addScaledVector(dir, (0.8 + 8.2 * k) * U);
          p.x += Math.cos(an) * off; p.z += Math.sin(an) * off;
          v.set(rnd(-1, 1), rnd(0.15, 0.6), rnd(-1, 1)).multiplyScalar(m(E.swirlKm) * U / 2.0);
          const rf = ((hx + hz) / 2 / U) * (0.32 + 0.45 * wide) * rnd(0.8, 1.15), lf = rr(T.smokeLifeSec);
          this._puff(p, v, now + 0.04 + 0.14 * k, lf, rf * 0.7, rf * 1.5, 0.55 * (1 - 0.75 * k), 4, R, G, plat(lf, 0.55));
          continue;
        }
        v.set(rnd(-1, 1), rnd(0.4, 1.2), rnd(-1, 1)).multiplyScalar(m(E.swirlKm) * U / 1.6);
        const r1 = Math.max(m(rr(E.puffKm)), (E.boxFrac || 0.35) * ((hx + hz) / 2 / U) * rnd(1.0, 1.4));
        const peakC = rr(E.sec);
        const lifeC = peakC + rr(E.revealSec || [2, 4]);
        from(p);
        this._puff(p, v, now + src.wait, lifeC, r1 * 0.95, r1 * 1.5, E.alpha, 4 | 32, R, G, peakC / lifeC, null, src);
      }
      // 3в. Рваные клубы по бокам, разной величины и густоты: ломают ровный край облака
      if (E.dome) {
        for (let i = 0; i < 22; i++) {
          const an = i * 2.39996 + aN * 1.7;
          const w = Math.max(hx, hz) * rnd(1.0, 2.1);
          const r1 = ((hx + hz) / 2 / U) * rnd(0.4, 1.0);
          p.set(cx + Math.cos(an) * w, ground + rnd(0.05, 0.6) * (top - ground) * (1.5 - w / (2.1 * Math.max(hx, hz))), cz + Math.sin(an) * w);
          v.set(Math.cos(an), rnd(0.1, 0.5), Math.sin(an)).multiplyScalar(m(E.swirlKm) * U * rnd(0.8, 2));
          const ls = rr(T.smokeLifeSec);
          from(p);
          this._puff(p, v, now + rnd(0, 0.4) + src.wait, ls, r1 * 0.6, r1 * rnd(1.4, 2.2), rnd(0.3, 0.65), 4, R, G, plat(ls), null, src);
        }
      }
      // 4. Столб над площадкой вдоль оси пуска: компактный, связывает облако со следом
      const col = P.column;
      for (let i = 0; i < col.count; i++) {
        const k = (i + rnd(0, 1)) / col.count;
        p.copy(origin).addScaledVector(dir, k * m(col.heightKm) * U);
        p.y = Math.max(p.y, ground);
        const r1 = m(col.puffKm[0] + (col.puffKm[1] - col.puffKm[0]) * k) * rnd(0.85, 1.15);
        v.set(rnd(-1, 1), rnd(-0.2, 0.4), rnd(-1, 1)).multiplyScalar(r1 * 0.25 * U);
        // Клуб на высоте h появляется, когда ракета туда поднялась (h = a·t²/2): столб не обгоняет нос ракеты
        const h = k * m(col.heightKm);
        const tUp = E.dome ? tamirUpSec(h) : Math.sqrt((2 * h) / (col.accel || 30));
        const lc = rr(T.smokeLifeSec);
        this._puff(p, v, now + tUp + 0.05, lc, r1 * 0.5, r1 * 1.3, col.alpha * (1 - 0.35 * k), k < 0.35 ? 4 : 0, R, k < 0.35 ? G : null, plat(lc));
      }
      // 4а. «Хец»: два высоких вала по сторонам от газоотбойника, растут вверх и в стороны, снизу подсвечены факелом
      const W = P.wings;
      if (W) {
        for (let i = 0; i < W.count; i++) {
          const an = (i % 2 ? 0 : Math.PI) + rnd(-0.85, 0.85);
          const k = Math.sqrt(rnd(0.05, 1));
          const d = m(W.radiusKm[0] + (W.radiusKm[1] - W.radiusKm[0]) * k) * U;
          const h = m(rr(W.heightKm)) * U * (1.15 - 0.55 * k);
          p.set(jx + Math.cos(an) * d * 0.15, ground + h * 0.15, jz + Math.sin(an) * d * 0.15);
          v.set(Math.cos(an) * d * 0.85, h * 0.85, Math.sin(an) * d * 0.85).multiplyScalar(1 / 1.6);
          const r1 = m(rr(W.puffKm)) * (0.8 + 0.45 * k), lw = rr(T.smokeLifeSec);
          this._puff(p, v, now + rnd(0, W.lateSec), lw, r1 * 0.35, r1, W.alpha, 4, R, G, plat(lw));
        }
      }
      // 4б. Бурый клуб пороховых газов, который выбрасывает из ствола раньше ракеты: держится сбоку от неё
      const H = P.cough;
      if (H) {
        const ca = Math.random() * Math.PI * 2;
        for (let i = 0; i < H.count; i++) {
          const k = (i + Math.random()) / H.count, h = m(H.heightKm[0] + (H.heightKm[1] - H.heightKm[0]) * k) * U;
          const off = (0.5 + 2.2 * k + rnd(-0.5, 0.5)) * U;
          p.set(origin.x, top, origin.z);
          v.set(Math.cos(ca) * off + rnd(-0.6, 0.6) * U, h, Math.sin(ca) * off + rnd(-0.6, 0.6) * U).multiplyScalar(1 / 1.6);
          const r1 = m(H.puffKm[0] + (H.puffKm[1] - H.puffKm[0]) * k) * rnd(0.8, 1.25), lc = rnd(5, 9);
          this._puff(p, v, now + rnd(0, 0.12), lc, r1 * 0.6, r1 * 1.6, H.alpha * (0.3 + 0.7 * k), k > 0.45 ? 5 : 4, R, G, 0.1);
        }
      }
      // 5а. «Power»: вал у ПУ после рывка не поджимается, а тормозит, медленно растёт вверх и в стороны и редеет
      if (this.billow && kind === 'ballistic') {
        for (let i = 0; i < 22; i++) {
          const an = i * 2.39996;
          const d = m(rnd(8, 42)) * U;
          p.set(cx + Math.cos(an) * d, ground + m(rnd(3, 16)) * U, cz + Math.sin(an) * d);
          v.set(Math.cos(an) * m(rnd(6, 16)) * U, m(rnd(3, 8)) * U, Math.sin(an) * m(rnd(6, 16)) * U);
          const lb = rr(T.smokeLifeSec);
          this._puff(p, v, now + rnd(0.6, 2.4), lb, m(rnd(8, 13)), m(rnd(22, 36)), 0.5, 4, R, G, plat(lb));
        }
      }
      // 6. Дальний вид: одно мягкое пятно, проявляется только издалека
      p.set(cx, ground, cz);
      // Дальнее пятно живёт столько же, сколько дым (раньше было короче — издалека облако исчезало первым)
      const lf = Math.max(P.far.lifeSec, (T.smokeLifeSec[0] + T.smokeLifeSec[1]) / 2);
      this._puff(p, v.set(0, 0, 0), now, lf, m(P.far.radiusKm) * 0.3, m(P.far.radiusKm), P.far.alpha, 8 | 2, R, G, plat(lf));
      // 7. Тёплое пятно света на земле под струёй
      const gi = this._next(this.glw);
      const gs = rnd(P.glow.sec[0], P.glow.sec[1]);
      this._put(this.glw, gi, 'iA', jx, ground + 0.3 * U, jz, now);
      this._put(this.glw, gi, 'iP', m(P.glow.radiusKm), gs / 2.3, P.glow.intensity, 0);
      this.lastDeath = Math.max(this.lastDeath, now + gs * 3);
    }

    _state(o, kind, isThreat) {
      const K = RATO[kind] || KINDS[kind];
      return { o, kind, K, isThreat, life: rnd(...(K.long && this.long ? this.long.trailLifetimeSec : K.life)) * (K.liquid && this.e._simFxOn() ? 2.4 : 1), q: 1, emit: true, flame: K.flameSec ? rnd(...K.flameSec) : 0, el: 0, on: false, open: -1, a: null, last: null, gap: 0, seed: Math.random() * 10, ignT: 0, motor: null, unit: null, ...this._birth(o, isThreat) };
    }
    // След начинается у самой трубы, даже если первый кадр после пуска длился секунды
    _birth(o, isThreat) {
      const p = isThreat ? this.e._threatPosAt(o, 0) : o.launchPos;
      const d = isThreat ? this.e._threatPosAt(o, 0.002).sub(p).normalize() : this._d.copy(o.launchDir).normalize();
      const near = (w) => Math.hypot(w.ox - p.x, w.oy - p.y, w.oz - p.z);
      let unit = null;
      for (const w of this.units) if (near(w) < 0.01 && (!unit || near(w) <= near(unit))) unit = w; // не дальше 40 м от точки пуска
      return { unit, on: true, last: { x: p.x, y: p.y, z: p.z, dx: d.x, dy: d.y, dz: d.z, t: this.clock - (o.elapsedSim || 0), s: 0, q: 1 } };
    }
    _where(st) {
      // сбитая ракета: след доводим ровно до точки подрыва
      return (!st.o.alive && st.o.burst) || (st.isThreat ? st.o.currentPos : st.o.pos);
    }
    _heading(st, pos) {
      const o = st.o;
      if (!st.isThreat) return this._d.copy(o.velDir).normalize();
      return this._d.copy(this.e._threatPosAt(o, Math.min(1, o.t + 0.002))).sub(pos).normalize();
    }
    // Двигатель «Станнера»: разгон, пауза и финальный импульс до самой встречи, без среднего импульса.
    // Расписание общее со скоростью ракеты (_makeStunnerPlan в engine3d.js)
    _pulse(st, el) {
      st.pulses = st.o.burnPlan.pulses;
      return st.pulses.find((p) => el >= p.from && el < p.to) || null;
    }
    // Горит ли двигатель и какой: { m — его конус, k — яркость } или null
    _motor(st) {
      const { o, K } = st;
      const ud = o.mesh && o.mesh.userData;
      const motors = ud && ud.solidMotors;
      if (K.riseSec) { // ускоритель: разгорается, работает и догорает, пламя при этом растёт и укорачивается
        const t = o.elapsedSim, left = o.boosterSec - t;
        if (!motors || left <= 0) return null;
        const k = clamp01(t / K.riseSec) * clamp01(left / K.fallSec);
        return { m: motors[0], k: Math.min(1, 0.42 + 0.7 * k), len: 0.35 + 0.65 * k };
      }
      if (!motors || !motors.length) return null;
      if (K.liquid) return o.stageSeparated || !ud.boosterGroup || !ud.boosterGroup.visible || !ud.plumeGroup.visible ? null : { m: motors[0], k: 1, liquid: 1 };
      if (st.kind === 'rocket') return o.elapsedSim < K.burn ? { m: motors[0], k: 1 } : null;
      const stages = ud.arrow2Stages || ud.arrow3Stages;
      if (st.kind === 'stunner') {
        const p = this._pulse(st, o.elapsedSim);
        const s = ud.stunnerStages;
        const second = !!o.stage1Sep && !s.stage1Plume.visible;
        const plume = second ? s.stage2Plume : s.stage1Plume;
        if (!p || !plume.visible) return null; // пауза между импульсами или между ускорителем и верхней ступенью
        if (second && !st.ignT) st.ignT = o.elapsedSim;
        const m = motors.find((x) => x.o.parent === plume);
        // Финальный участок разгорается плавно за 1,5 с, без вспышки повторного зажигания посреди полёта
        const soft = p.n ? clamp01((o.elapsedSim - p.from) / 1.5) : 1;
        return { m, n: p.n, k: clamp01(m.o.material.opacity / m.op) * soft * soft, flash: second && !p.n ? Math.exp(-(o.elapsedSim - st.ignT) / 0.22) : 0 };
      }
      if (!stages) return o.elapsedSim < Math.max(o.boostSec, st.flame) ? { m: motors[0], k: 1 } : null;
      const second = !!o.stage1Sep && stages.stage2Plume.visible;
      const plume = second ? stages.stage2Plume : stages.stage1Plume;
      const m = motors.find((x) => x.o.parent === plume);
      if (!m || !plume.visible || !plume.parent.visible) return null;
      if (second) {
        if (!st.ignT) st.ignT = o.elapsedSim;
        if (K.burn === 0 && o.elapsedSim > Math.max(st.ignT + 12, Math.min(o.boostSec, st.ignT + 15))) return null;
      }
      return { m, k: clamp01(m.o.material.opacity / m.op) };
    }

    update(simDt) {
      if (!(simDt > 0)) return;
      this.clock += simDt;
      const e = this.e;
      for (const t of e.threats) {
        const K = t.rail ? RATO[t.modelType] : KINDS[t.modelType];
        if (t._solid || t.noSmoke || !K || !(K.liquid || K.riseSec || t.modelType === 'rocket')) continue;
        const st = (t._solid = this._state(t, t.modelType, true));
        if (K.liquid && t.elapsedSim > 12) st.last = null; // цель появилась уже в полёте: следа до этого места нет
        this.tracked.push(st);
      }
      for (const i of e.interceptors) {
        const kind = i.system && SYS[i.system.typeId || i.system.id];
        if (kind && !i._solid) this.tracked.push((i._solid = this._state(i, kind, false)));
      }
      this.tracked = this.tracked.filter((st) => {
        this._step(st);
        return st.o.alive;
      });
    }
    _step(st) {
      const { o, K } = st;
      const pos = this._where(st);
      if (!pos) return;
      const el = o.elapsedSim || 0;
      const motor = this._motor(st);
      st.motor = o.alive ? motor : null;
      if (motor) { st.offM = motor.m; st.offK = motor.k; st.offAt = o.elapsedSim || 0; }
      const d = this._heading(st, pos);
      const hit = !o.alive && !!o.burst;
      const tail = hit ? 0 : K.tail * (o.mesh ? o.mesh.scale.x : 0.0002);
      const now = { x: pos.x - d.x * tail, y: pos.y - d.y * tail, z: pos.z - d.z * tail, dx: d.x, dy: d.y, dz: d.z, t: this.clock, s: 0, q: 1 };
      if (K.riseSec && o.alive && motor) { // ускоритель стоит под корпусом и под углом: дым рождается там, где кончается его пламя
        const c = motor.m.o;
        c.updateWorldMatrix(true, false);
        const w = this._p.set(0, motor.m.h * (0.82 * motor.len - 0.5), 0).applyMatrix4(c.matrixWorld);
        now.x = w.x; now.y = w.y; now.z = w.z;
      }
      const was = st.last;
      const dt = hit ? Math.max(el - st.el, 1e-3) : el - st.el;
      st.last = now;
      st.el = el;
      const wasOn = st.on;
      st.on = !!motor && motor.k > 0.4;
      if (!was || dt <= 0) return;
      const L = Math.hypot(now.x - was.x, now.y - was.y, now.z - was.z);
      now.s = was.s + L / M;
      // «Праща Давида»: густота дыма плавно следует за режимом двигателя (ускоритель → марш → инерция),
      // поэтому на разделении ступеней полоса не рвётся, а после выгорания сходит на нет
      const T = K.long && this.long;
      const wasEmit = T ? st.emit : wasOn;
      if (T) {
        const ph = st.on ? (motor.n ? T.phases.terminal : o.stage1Sep ? T.phases.sustain : T.phases.booster) : 0;
        st.q += (ph - st.q) * (1 - Math.exp(-dt / (ph > st.q ? T.riseSec : T.coastSec)));
        now.q = st.q;
        st.emit = st.q > 0.03;
      }
      const emit = T ? st.emit : st.on;
      if (!wasEmit && !emit) {
        st.open = -1;
        return;
      }
      // Двигатель погас внутри шага: дым только до этого мгновения
      let end = 1;
      if (!emit && !T && K.burn >= 0) {
        const ended = st.pulses && st.pulses.find((p) => p.to > el - dt && p.to < el);
        const stop = st.pulses ? (ended ? ended.to : -1) : K.riseSec ? o.boosterSec : st.kind === 'rocket' ? K.burn : Math.max(o.boostSec, st.flame || 0);
        if (stop > el - dt && stop < el) end = (stop - (el - dt)) / dt;
      }
      if (L < 1e-9) return;
      const thin = 1 + now.y / 0.25 / 9;
      const low = K.segLow ? clamp01(((was.s || 0) - 1500) / 5000) : 1;
      const seg = (K.segLow ? K.segLow + (K.seg - K.segLow) * low : K.seg) * thin * M;
      const bend = Math.acos(Math.max(-1, Math.min(1, was.dx * now.dx + was.dy * now.dy + was.dz * now.dz)));
      const n = Math.min(60, Math.max(1, Math.ceil(Math.max((L * end) / seg, bend / 0.07))));
      let prev = was;
      for (let i = 1; i <= n; i++) {
        const cur = i === n && end === 1 ? now : this._curve(was, now, L, (i / n) * end, dt);
        this._extend(st, prev, cur, seg);
        prev = cur;
      }
      this._puffsAlong(st, was, now, L, end, dt, thin);
      if ((st.kind === 'tamir' || st.kind === 'rocket') && now.s > 80) this._bendPuffs(st, was, now, L, end, dt);
      if (!emit) st.open = -1;
      if (hit && this.e._simFxOn()) this._markTip(st, prev); // prev — где дым реально кончился
    }
    // След дошёл до подрыва: последние отрезки получают расстояние кончика (iK.w), шейдер растворяет его рваным краем.
    // Проход по кольцу один раз на подрыв, без аллокаций
    _markTip(st, tip) {
      const r0 = st.K.r0, zone = Math.max(150, r0 * 100) * 2.6; // с запасом на рваный край
      const A = this.rib.a.iA.array, B = this.rib.a.iB.array, TB = this.rib.a.iTB.array, P = this.rib.a.iP.array, Kk = this.rib.a.iK.array;
      for (let i = 0, k = 0; i < this.rib.used; i++, k += 4) {
        const back = tip.s - TB[k + 3];
        if (back < -1 || back > zone + st.K.seg * 3 || P[k] !== r0 || this.clock - B[k + 3] > 30) continue;
        // свой след, а не соседний: конец отрезка не дальше от точки подрыва, чем по пути
        if (Math.hypot(B[k] - tip.x, B[k + 1] - tip.y, B[k + 2] - tip.z) > (Math.max(back, 0) + 5) * 1.05 * M) continue;
        this._put(this.rib, i, 'iK', Kk[k], Kk[k + 1], Kk[k + 2], tip.s); // на последнем ребре расстояние до кончика ровно 0
      }
    }
    // Плавная кривая между двумя кадрами: на ×100 след не превращается в ломаную
    _curve(a, b, L, k, dt) {
      const k2 = k * k;
      const k3 = k2 * k;
      const h0 = 2 * k3 - 3 * k2 + 1;
      const h1 = k3 - 2 * k2 + k;
      const h2 = -2 * k3 + 3 * k2;
      const h3 = k3 - k2;
      const f = (n, d) => h0 * a[n] + h1 * L * a[d] + h2 * b[n] + h3 * L * b[d];
      const dx = a.dx + (b.dx - a.dx) * k;
      const dy = a.dy + (b.dy - a.dy) * k;
      const dz = a.dz + (b.dz - a.dz) * k;
      const q = Math.hypot(dx, dy, dz) || 1;
      return { x: f('x', 'dx'), y: f('y', 'dy'), z: f('z', 'dz'), dx: dx / q, dy: dy / q, dz: dz / q, t: b.t - dt * (1 - k), s: a.s + (b.s - a.s) * k, q: a.q + (b.q - a.q) * k };
    }
    // Последний отрезок тянется за соплом и закрывается, когда стал длинным или путь повернул
    _extend(st, from, to, seg) {
      if (st.open < 0) {
        st.open = this._next(this.rib);
        st.a = from;
      }
      const a = st.a;
      this._segment(st.open, a, to, st);
      if (to.s - a.s > seg / M || a.dx * to.dx + a.dy * to.dy + a.dz * to.dz < 0.9975) {
        st.open = this._next(this.rib);
        st.a = to;
        this._segment(st.open, to, to, st);
      }
    }
    // Дым там, где ракета летит почти вдоль взгляда (верх дуги): круглые клубы вместо сложенной ленты
    _bendPuffs(st, was, now, L, end, dt) {
      const cam = this.e.camera.position;
      const dist = cam.distanceTo(this._p.set(now.x, now.y, now.z));
      if (dist > 8) return;
      const K = st.K;
      const dot = ((now.x - cam.x) * now.dx + (now.y - cam.y) * now.dy + (now.z - cam.z) * now.dz) / Math.max(dist, 1e-6);
      const sin = Math.sqrt(Math.max(0, 1 - dot * dot));
      const k = 1 - clamp01((sin - 0.2) / 0.32);
      if (k <= 0.02) return;
      // Шаг считается на экране: вдоль взгляда клубы и так накладываются друг на друга
      const gap = Math.min(4.5, (K.r1 * 0.15) / Math.max(sin, 0.05)) * M;
      st.bend = (st.bend || 0) + L * end;
      let n = Math.floor(st.bend / gap);
      st.bend -= n * gap;
      n = Math.min(n, 160);
      for (let i = 0; i < n; i++) {
        const c = this._curve(was, now, L, ((i + Math.random()) / n) * end, dt);
        const j = K.r0 * 1.5 * M;
        this._p.set(c.x + rnd(-j, j), c.y + rnd(-j, j), c.z + rnd(-j, j));
        this._t.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(K.r0 * M);
        this._puff(this._p, this._t, c.t, st.life * rnd(0.44, 0.56), K.r0 * rnd(2.4, 3.2), K.r1 * rnd(0.55, 0.7), 0.22 * K.alpha * k, 128);
      }
    }
    // Тот же снос, что drift() в шейдере следа (обычная игра): им двигается облачко перехвата,
    // поэтому оно и конец следа остаются вместе. calm 1 — тонкий след, long 1 — долгий след «Пращи». Пишет в out
    driftAt(x, y, z, age, calm, long, out) {
      const a = Math.max(age, 0), km = y * 4;
      const sstep = (e0, e1, v) => { const k = Math.max(0, Math.min(1, (v - e0) / (e1 - e0))); return k * k * (3 - 2 * k); };
      const late = Math.max(a - SHEAR.delaySec, 0), goneSim = late * late / (late + SHEAR.easeSec);
      const w = (WIND.baseMs + Math.min(km, 14) * WIND.perKmMs) * M * goneSim;
      const f = calm ? 0.16 : 1, fx = x * f, fy = y * f, fz = z * f;
      const wk = (1 - Math.exp(-a / 18)) * (1 + Math.min(a / 40, 1.2)) * SHEAR.waveM * sstep(0.4, 4, km) * sstep(SHEAR.delaySec, 14, a) * M;
      const qk = (1 - Math.exp(-a / 25)) * SHEAR.turbM * sstep(SHEAR.delaySec, 10, a) * M;
      const sk = sstep(0.15, 1.2, km) * M * SHEAR.satSec * (1 - Math.exp(-goneSim / SHEAR.satSec));
      let sx = 0, sz = 0;
      for (let n = 0; n < SHEAR.layers.length; n++) {
        const L = SHEAR.layers[n], p = (km * 6.2832) / L[1];
        sx += Math.sin(p + L[2]) * L[0] * sk; sz += Math.cos(p + L[3]) * L[0] * sk;
      }
      out.x = w + sx + (Math.sin(y * 17 + x * 9) + 0.5 * Math.sin(y * 9 - z * 13)) * wk + Math.sin(fy * 210 + fx * 90) * qk;
      out.y = 0.35 * Math.sin(fx * 170 + fz * 130) * qk;
      out.z = w * 0.25 + sz + (Math.cos(y * 14 + z * 10) + 0.5 * Math.cos(y * 7 + x * 12)) * wk + Math.cos(fy * 170 + fz * 80) * qk;
      if (calm) {
        const g = sstep(2, 12, a) * (1 + Math.min(a / 30, 1)) * M, A0 = SHEAR.kinkM[0] * g, A1 = SHEAR.kinkM[1] * g;
        out.x += A0 * Math.sin(y * 157 + z * 61 + 2 * Math.sin(x * 83)) + A1 * Math.sin(y * 331 - x * 173 + 1.5 * Math.sin(z * 211));
        out.y += 0.4 * (A0 * Math.sin(x * 131 - y * 71) + A1 * Math.sin(z * 293 + y * 101));
        out.z += A0 * Math.cos(y * 149 - x * 57 + 2 * Math.sin(z * 97)) + A1 * Math.cos(y * 353 + z * 167 + 1.5 * Math.sin(x * 197));
      }
      if (long && this.long) { // у «Пращи» след гнётся ещё и широкими волнами
        const k = (this.long.turbKm / 4) * (1 - Math.exp(-a / 40));
        out.x += k * (Math.sin(y * 19 + z * 7) + 0.4 * Math.sin(y * 47));
        out.y += k * 0.25 * Math.sin(x * 23 + z * 11);
        out.z += k * (Math.cos(y * 16 + x * 9) + 0.4 * Math.cos(y * 41));
      }
      return out;
    }
    // Закрывает ли точку (клуб перехвата радиуса R) более близкий к камере дымный след
    covers(p, R) {
      const A = this.rib.a.iA.array, B = this.rib.a.iB.array, P = this.rib.a.iP.array;
      const cam = this.e.camera.position;
      const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z;
      const D = Math.hypot(dx, dy, dz) || 1e-6;
      const ux = dx / D, uy = dy / D, uz = dz / D;
      for (let k = 0, end = this.rib.used * 4; k < end; k += 4) {
        const age = this.clock - A[k + 3];
        if (age < 0 || age > Math.abs(P[k + 2]) * 0.9) continue;
        const km = A[k + 1] * 4, gone = age - WIND.rampSec * (1 - Math.exp(-age / WIND.rampSec));
        const late = Math.max(age - SHEAR.delaySec, 0), goneSim = late * late / (late + SHEAR.easeSec);
        const w = (WIND.baseMs + Math.min(km, 14) * WIND.perKmMs) * M * (this.e.powerRunning ? gone : goneSim);
        let sx = 0, sz = 0;
        if (this.e.powerRunning) {
          const layer = (km * 6.2832) / WIND.shearKm, t = Math.max(0, Math.min(1, (km - 0.3) / 2.7));
          const sh = WIND.shearMs * t * t * (3 - 2 * t) * M * gone;
          sx = Math.sin(layer + 0.7) * sh; sz = Math.cos(layer * 0.63 + 2.1) * sh;
        } else {
          const t = Math.max(0, Math.min(1, (km - 0.15) / 1.05));
          const sh = t * t * (3 - 2 * t) * M * SHEAR.satSec * (1 - Math.exp(-goneSim / SHEAR.satSec));
          for (let n = 0; n < SHEAR.layers.length; n++) {
            const L = SHEAR.layers[n], a = (km * 6.2832) / L[1];
            sx += Math.sin(a + L[2]) * L[0] * sh; sz += Math.cos(a + L[3]) * L[0] * sh;
          }
        }
        const ax = A[k] + w + sx - cam.x, ay = A[k + 1] - cam.y, az = A[k + 2] + w * 0.25 + sz - cam.z;
        const bx = B[k] - A[k], by = B[k + 1] - A[k + 1], bz = B[k + 2] - A[k + 2];
        const reach = P[k + 1] * 2.2 * M + R;
        // ближайшие точки луча взгляда и отрезка следа
        const bu = bx * ux + by * uy + bz * uz, au = ax * ux + ay * uy + az * uz;
        const px = ax - au * ux, py = ay - au * uy, pz = az - au * uz;
        const qx = bx - bu * ux, qy = by - bu * uy, qz = bz - bu * uz;
        const s = clamp01(-(px * qx + py * qy + pz * qz) / Math.max(qx * qx + qy * qy + qz * qz, 1e-14));
        const z = au + bu * s;
        if (z < 0 || z > D - R - 60 * M) continue;
        const gx = px + qx * s, gy = py + qy * s, gz = pz + qz * s;
        const g = reach - R * (1 - z / D); // радиус клуба на глубине следа меньше
        if (gx * gx + gy * gy + gz * gz < g * g) return true;
      }
      return false;
    }
    _puffsAlong(st, was, now, L, end, dt, thin) {
      if (this.e.camera.position.distanceTo(this._p.set(now.x, now.y, now.z)) > 8 || now.y > (st.K.liquid ? 3 : 9)) return;
      const K = st.K;
      // Клубы только у самой площадки (стык с валом), шаг не больше радиуса — без «бус» по трассе; дальше одна лента
      if ((was.s || 0) > (K.puffMaxM || 60)) return;
      // Шаг по длине дуги — треть радиуса ядра клуба (непрозрачная середина ~60% квада): клубы перекрываются
      // в 3+ слоя и сливаются в столб, а не в цепочку «бус»
      const gap = Math.min(K.gap * thin, (K.puffGapR || K.r0) * 0.33) * M * (K.puffTaper ? ((was.s || 0) < 250 ? 0.55 : 1) * (this.maxPuffs < 5000 ? 2 : 1) : 1);
      st.gap += L * end;
      let n = Math.floor(st.gap / gap);
      st.gap -= n * gap;
      n = Math.min(n, 240);
      const v = this._t;
      for (let i = 0; i < n; i++) {
        const c = this._curve(was, now, L, ((i + Math.random()) / n) * end, dt);
        v.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(K.r0 * 1.1 * M);
        v.x -= c.dx * 9 * M;
        v.y -= c.dy * 9 * M;
        v.z -= c.dz * 9 * M;
        // Лёгкий боковой разброс и разный размер — столб неровный и турбулентный; плотность на клуб ниже, т.к. их втрое больше
        // foot — у «Тамира» клубы низа следа легче, меньше и тают раньше самого следа, кверху сходят на нет:
        // иначе 80 клубов по 20 м сливались в сплошной белый брусок у пусковой
        const f = K.foot ? K.foot * (1 - 0.8 * Math.min(1, c.s / K.puffMaxM)) : K.puffTaper ? 1 - clamp01((c.s / K.puffMaxM - 0.35) / 0.65) : 1;
        const g = K.foot ? rnd(0.35, 0.8) : 1;
        // низ следа «Хец» стоит внутри подсвеченного облака и светится вместе с ним
        const warm = K.flame && st.unit && c.s < 60 * Math.random();
        if (st.unit && !st.warmG) {
          // низ следа мягко тает у земли, иначе карта режет клубы ровной линией
          st.warmG = { y: st.unit.gy, hot: -1.2 };
          st.coldG = { y: st.unit.gy, hot: 0.45 };
        }
        const j = K.r0 * 0.35 * M;
        this._p.set(c.x + rnd(-j, j), c.y + rnd(-j, j), c.z + rnd(-j, j));
        this._puff(this._p, v, c.t, K.long && this.long ? st.life * this.long.lowFrac * rnd(0.75, 1.05) : st.life * rnd(0.55, 0.9) * (K.foot ? g : 1), K.r0 * rnd(0.7, 1.3), K.r1 * rnd(0.7, 1.35) * g, 0.4 * K.alpha * f, (st.unit ? 64 : 0) + (warm ? 4 : 0), st.unit ? this.lpuf : this.puf, warm ? st.warmG : st.unit && c.s < 80 ? st.coldG : null, 0, st.unit);
      }
    }

    _upload(ring) {
      if (ring.hi < 0) return;
      const count = (ring.hi - ring.lo + 1) * 4;
      for (const a of Object.values(ring.a)) {
        // Прошлая порция ещё не ушла на видеокарту (кадр без отрисовки) — диапазоны объединяются, клубы не теряются
        const ur = a.updateRange;
        const from = ur.count > 0 ? Math.min(ur.offset, ring.lo * 4) : ring.lo * 4;
        const to = ur.count > 0 ? Math.max(ur.offset + ur.count, ring.lo * 4 + count) : ring.lo * 4 + count;
        ur.offset = from;
        ur.count = to - from;
        a.needsUpdate = true;
      }
      ring.lo = Infinity;
      ring.hi = -1;
    }
    // Вызывается после установки камеры
    draw() {
      const e = this.e;
      const cam = e.camera;
      const h = e.renderer.domElement.height;
      this.u.uClock.value = this.clock;
      this.u.uFilm.value = e.powerRunning ? 1 : 0;
      this.u.uH.value = h;
      this.u.uPx.value = h / (2 * Math.tan((cam.fov * Math.PI) / 360));

      const F = this.flm;
      const fires = (this.fires = this.fires || []); // какие двигатели сейчас светят и насколько: ночью от них светло на земле (daytime.js)
      fires.length = 0;
      let n = 0;
      const dark = e.dayTime ? e.dayTime.night() : 0;
      for (const st of this.tracked) {
        let mo = st.motor;
        // Ночью раскалённое сопло «Тамира» видно огоньком до самого перехвата
        const ember = !mo && st.K.flameSec && dark > 0.05 && st.on === false && st.el > 1 && st.o.mesh.userData.solidMotors;
        if (ember && ember[0]) mo = st.ember || (st.ember = { m: ember[0], k: 0, len: 0.4 });
        if (ember && mo) mo.k = 0.7 * dark;
        // Перехватчики: после выключения давление падает за доли секунды, факел укорачивается и гаснет, сопло ещё тлеет
        // («Тамир» — ночью до самого перехвата, у «Пращи» и «Хецов» — несколько секунд)
        if ((!mo || mo === st.ember) && st.offM && (st.kind === 'stunner' || st.kind === 'tamir' || st.kind === 'arrow2' || st.kind === 'arrow3')) {
          const ud = st.o.mesh.userData, stages = ud.stunnerStages || ud.arrow2Stages || ud.arrow3Stages;
          const t = st.el - st.offAt, g = Math.exp(-t / 0.35), s2 = st.o.stage1Sep && stages && stages.stage2Plume;
          const m = s2 ? ud.solidMotors.find((x) => x.o.parent === s2) : st.offM;
          if (m && t >= 0) {
            const tail = st.K.flameSec ? 0.7 * dark : 0.28 * dark * Math.exp(-t / 5);
            mo = st.ember || (st.ember = { m, k: 0, len: 0.4 });
            mo.m = m; mo.k = Math.max(st.offK * g, tail); mo.len = 0.3 + 0.7 * g;
          }
        }
        if (!mo || !st.o.alive || n >= this.maxFlames || mo.k < 0.02) continue;
        const pos = this._where(st);
        if (cam.position.distanceTo(pos) > 170) continue;
        const o = mo.m.o;
        o.updateWorldMatrix(true, false);
        const s = st.o.mesh.scale.x;
        const p = this._p.set(0, -mo.m.h / 2, 0).applyMatrix4(o.matrixWorld);
        const d = this._d.set(0, 1, 0).transformDirection(o.matrixWorld);
        const vac = clamp01((pos.y / 0.25 - 12) / 50);
        const fl = mo.flash || 0; // вспышка повторного запуска
        const own = st.o.liquidPlume ? 1 - e._liquidPlumeShare(pos.y) : 1; // выше 22–34 км факел «Гадр» и «Шахаб-3» рисует engine3d.js
        if (own < 0.01) continue;
        this._put(F, n, 'iA', p.x, p.y, p.z, own * mo.k * (st.o.flameMul ?? 1) * (1 - 0.45 * vac) * (1 + 0.6 * fl));
        this._put(F, n, 'iB', d.x, d.y, d.z, st.seed);
        if (p.y < 1.5 && mo !== st.ember) fires.push({ x: p.x, y: p.y, z: p.z, kind: st.kind, k: Math.min(1.2, own * mo.k) });
        const fk = st.K.flame && !st.o.stage1Sep ? 1 - vac : 0;
        // пока хвост в стволе, факела снаружи нет; дальше он вытягивается от среза трубы
        const out = st.K.flame && st.o.launchPos ? clamp01((pos.distanceTo(st.o.launchPos) / M - 6.5) / 11) : 1;
        if (out <= 0) continue;
        const fL = fk ? 1 + (st.K.flame[0] - 1) * fk : 1, fW = fk ? 1 + (st.K.flame[1] - 1) * fk : 1;
        this._put(F, n, 'iP', (0.15 + 0.85 * out) * fL * mo.m.h * s * 1.35 * (mo.len || 1) * (1 + (mo.liquid ? 1.6 : 0.5) * vac) * (1 + 0.3 * fl), fW * mo.m.r * s * 1.5 * (1 + (mo.liquid ? 7 : 2.2) * vac) * (1 + 1.6 * fl), vac, mo.liquid ? 1 + diamonds(p.y) : 0);
        n++;
      }
      // Двигатель отделившейся ступени догорает на ней самой (яркость и время ведёт staging3d.js)
      for (const b of e.spentStages.boosters) {
        const g = b.m.plumeGroup;
        if (b.free || !g || !g.visible || !b.m.mesh.visible || n >= this.maxFlames || !(KINDS[b.kind] || {}).liquid) continue;
        if (b.worldPlume && e._liquidPlumeShare(b.pos.y) > 0.99) continue; // гаснет в engine3d.js
        const o = b.m.cone || (b.m.cone = g.children.find((c) => c.geometry.type === 'ConeGeometry'));
        const P = o.geometry.parameters;
        o.updateWorldMatrix(true, false);
        const s = b.m.mesh.scale.x;
        const p = this._p.set(0, -P.height / 2, 0).applyMatrix4(o.matrixWorld);
        const d = this._d.set(0, 1, 0).transformDirection(o.matrixWorld);
        const k = o.material.opacity / b.m.plume.find((x) => x.mat === o.material).op;
        const vac = clamp01((p.y / 0.25 - 12) / 50);
        this._put(F, n, 'iA', p.x, p.y, p.z, k * (1 - 0.45 * vac));
        this._put(F, n, 'iB', d.x, d.y, d.z, 3.3);
        this._put(F, n, 'iP', P.height * s * 1.35 * (1 + 1.6 * vac) * (0.4 + 0.6 * k), P.radius * s * 1.5 * (1 + 7 * vac), vac, 1 + diamonds(p.y));
        n++;
      }
      F.g.instanceCount = n;
      this._upload(F);
      this._retireOldest(this.rib);
      this._upload(this.rib);
      this._upload(this.puf);
      this._upload(this.lpuf);
      this._upload(this.glw);
      const warm = this.warm > 0;
      if (warm) this.warm--;
      this.flmMeshes[0].visible = n > 0 || warm;
      const alive = this.clock < this.lastDeath;
      const camKm = cam.position.y / 0.25;
      const early = camKm > 6 || camKm < 3;
      this.glw.g.instanceCount = this.glw.used;
      this.glwMesh.visible = (alive && this.glw.used > 0) || warm;
      for (const [ring, list] of [[this.rib, this.ribMeshes], [this.puf, this.pufMeshes], [this.lpuf, this.lpufMeshes]]) {
        ring.g.instanceCount = ring.used;
        const on = alive && ring.used > 0;
        list[0].visible = ((on && early) || warm) && list !== this.lpufMeshes;
        list[1].visible = on || warm;
        if (list[2]) list[2].visible = on || warm;
      }
      if (!alive && !this.tracked.length && this.clock > 300) this.clear(); // счётчик не растёт без конца: точности float хватает всегда
    }
    clear() {
      this.tracked = [];
      this.cutClock = 0;
      this.u.uCut.value = -1000;
      this.units.length = 0;
      this.unitNow = null;
      this.clock = 0;
      this.lastDeath = 0;
      for (const r of [this.rib, this.puf, this.lpuf, this.glw, this.flm]) {
        r.head = r.used = 0;
        r.lo = Infinity;
        r.hi = -1;
        r.g.instanceCount = 0;
      }
      [...this.ribMeshes, ...this.pufMeshes, ...this.lpufMeshes, ...this.flmMeshes, this.glwMesh].forEach((m) => (m.visible = false));
    }
  }

  window.SolidPlumeManager = SolidPlumeManager;
})();
